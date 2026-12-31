// Serves the website and the accounts API.
// Start it with "npm start", then open http://localhost:3000
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { promisify } = require("node:util");
const { DatabaseSync } = require("node:sqlite");
const express = require("express");

// Railway is the host, it sets its own environment variables
const IS_ON_RAILWAY = Boolean(process.env.RAILWAY_ENVIRONMENT_ID);
const IS_ONLINE = IS_ON_RAILWAY || process.env.NODE_ENV === "production";

const SCRYPT_OPTIONS = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };

const PRAYERS = ["fajr", "dhuhr", "asr", "maghrib", "isha"];
const SESSION_COOKIE = "session";
const SESSION_LENGTH = 30 * 24 * 60 * 60 * 1000; // 30 days
const ATTEMPTS_WINDOW = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10; // Failed logins, or new accounts, per window

function openDatabase(file) {
    const db = new DatabaseSync(file);
    db.exec(`
        PRAGMA foreign_keys = ON;
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY,
            username TEXT NOT NULL UNIQUE COLLATE NOCASE,
            password_hash TEXT NOT NULL,
            city TEXT
        );
        CREATE TABLE IF NOT EXISTS sessions (
            token_hash TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            expires_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS completed_prayers (
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            day TEXT NOT NULL,
            prayer TEXT NOT NULL,
            PRIMARY KEY (user_id, day, prayer)
        );
    `);
    // Databases created before cities existed don't have this column
    if (!db.prepare("PRAGMA table_info(users)").all().some(column => column.name === "city")) {
        db.exec("ALTER TABLE users ADD COLUMN city TEXT");
    }
    return db;
}

// Each hash needs 128 MB of memory, so they run one at a time to not fill the server
let lastHash = Promise.resolve();
function scrypt(password, salt) {
    const hash = lastHash.then(() => promisify(crypto.scrypt)(password, salt, 32, SCRYPT_OPTIONS));
    lastHash = hash.catch(() => {});
    return hash;
}

// Passwords are never stored, only a salted hash that can't be reversed
async function hashPassword(password) {
    const salt = crypto.randomBytes(16);
    const hash = await scrypt(password, salt);
    return `${salt.toString("hex")}:${hash.toString("hex")}`;
}

async function checkPassword(password, stored) {
    const [salt, hash] = stored.split(":").map(part => Buffer.from(part, "hex"));
    return crypto.timingSafeEqual(hash, await scrypt(password, salt));
}

function hashToken(token) {
    return crypto.createHash("sha256").update(token).digest("hex");
}

function isValidDay(day) {
    if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) {
        return false;
    }
    const date = new Date(`${day}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(day);
}

// Returns the city as text for the database, or null if it isn't valid
function serializeCity(city) {
    const { name, latitude, longitude, timeZone } = city ?? {};
    const isValid = typeof name === "string" && name.length > 0 && name.length <= 200
        && Number.isFinite(latitude) && Math.abs(latitude) <= 90
        && Number.isFinite(longitude) && Math.abs(longitude) <= 180
        && typeof timeZone === "string" && timeZone.length > 0;
    if (!isValid) {
        return null;
    }
    try {
        new Intl.DateTimeFormat("en-US", { timeZone }); // Throws if the time zone doesn't exist
    } catch {
        return null;
    }
    return JSON.stringify({ name, latitude, longitude, timeZone });
}

// Limits how often an address can try something, to slow down password guessing
function createLimiter() {
    const attempts = new Map(); // address -> { count, resetAt }
    return {
        isBlocked(address) {
            const entry = attempts.get(address);
            return Boolean(entry) && entry.resetAt > Date.now() && entry.count >= MAX_ATTEMPTS;
        },
        add(address) {
            const now = Date.now();
            for (const [key, entry] of attempts) {
                if (entry.resetAt <= now) {
                    attempts.delete(key);
                }
            }
            const entry = attempts.get(address) ?? { count: 0, resetAt: now + ATTEMPTS_WINDOW };
            entry.count++;
            attempts.set(address, entry);
        },
        undo(address) {
            const entry = attempts.get(address);
            if (entry) {
                entry.count--;
            }
        }
    };
}

function createApp(db) {
    const app = express();
    const loginLimiter = createLimiter();
    const signupLimiter = createLimiter();
    const unusedHash = hashPassword(crypto.randomBytes(16).toString("hex"));

    const cookieOptions = {
        httpOnly: true, // JavaScript on the page can't read it
        sameSite: "lax", // Other websites can't use it to send changes
        secure: IS_ONLINE, // HTTPS only, once online
        path: "/"
    };

    const addPrayer = db.prepare("INSERT OR IGNORE INTO completed_prayers (user_id, day, prayer) VALUES (?, ?, ?)");
    const removePrayer = db.prepare("DELETE FROM completed_prayers WHERE user_id = ? AND day = ? AND prayer = ?");

    // On Railway every request comes from its proxy, which gives the visitor's address in a header
    function getAddress(req) {
        return (IS_ON_RAILWAY && req.get("X-Real-IP")) || req.ip;
    }

    function getToken(req) {
        const cookies = (req.headers.cookie ?? "").split(";").map(cookie => cookie.trim());
        return cookies.find(cookie => cookie.startsWith(`${SESSION_COOKIE}=`))?.slice(SESSION_COOKIE.length + 1);
    }

    function startSession(res, userId) {
        const token = crypto.randomBytes(32).toString("hex");
        db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(Date.now());
        db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
            .run(hashToken(token), userId, Date.now() + SESSION_LENGTH);
        res.cookie(SESSION_COOKIE, token, { ...cookieOptions, maxAge: SESSION_LENGTH });
    }

    function requireUser(req, res, next) {
        const token = getToken(req);
        req.user = token && db.prepare(`
            SELECT users.id, users.username, users.city FROM sessions
            JOIN users ON users.id = sessions.user_id
            WHERE token_hash = ? AND expires_at > ?
        `).get(hashToken(token), Date.now());
        if (!req.user) {
            return res.status(401).json({ error: "You are not logged in." });
        }
        next();
    }

    // Same format as the browser's saved data: { "2026-12-30": ["fajr", "asr"] }
    function getHistory(userId) {
        const history = {};
        for (const { day, prayer } of db.prepare("SELECT day, prayer FROM completed_prayers WHERE user_id = ?").all(userId)) {
            (history[day] ??= []).push(prayer);
        }
        return history;
    }

    // Adds the prayers that were saved in the browser before the account existed
    function importHistory(userId, history) {
        if (!history || typeof history !== "object") {
            return;
        }
        for (const [day, prayers] of Object.entries(history)) {
            if (!isValidDay(day) || !Array.isArray(prayers)) {
                continue;
            }
            for (const prayer of prayers.filter(name => PRAYERS.includes(name))) {
                addPrayer.run(userId, day, prayer);
            }
        }
    }

    app.disable("x-powered-by");
    app.use((req, res, next) => {
        res.set({ "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY" });
        next();
    });

    // Only the website's own files are public, never the database or this file
    app.get(["/", "/index.html"], (req, res) => res.sendFile("index.html", { root: __dirname }));
    app.get("/login.html", (req, res) => res.sendFile("login.html", { root: __dirname }));
    for (const folder of ["css", "js", "images"]) {
        app.use(`/${folder}`, express.static(path.join(__dirname, folder)));
    }

    app.use("/api", express.json({ limit: "1mb" }), (req, res, next) => {
        res.set("Cache-Control", "no-store");
        next();
    });

    app.post("/api/signup", async (req, res) => {
        const { username, password, history, city } = req.body ?? {};
        if (typeof username !== "string" || !/^[A-Za-z0-9_-]{3,30}$/.test(username)) {
            return res.status(400).json({ error: "Usernames need 3 to 30 letters, numbers, - or _." });
        }
        if (typeof password !== "string" || password.length < 8 || password.length > 128) {
            return res.status(400).json({ error: "Passwords need 8 to 128 characters." });
        }
        if (signupLimiter.isBlocked(getAddress(req))) {
            return res.status(429).json({ error: "Too many new accounts. Try again in 15 minutes." });
        }
        signupLimiter.add(getAddress(req));

        const passwordHash = await hashPassword(password);
        db.exec("BEGIN");
        try {
            const { changes, lastInsertRowid } = db
                .prepare("INSERT OR IGNORE INTO users (username, password_hash, city) VALUES (?, ?, ?)")
                .run(username, passwordHash, serializeCity(city));
            if (changes === 0) {
                db.exec("ROLLBACK");
                return res.status(409).json({ error: "This username is already taken." });
            }
            importHistory(lastInsertRowid, history);
            startSession(res, lastInsertRowid);
            db.exec("COMMIT");
        } catch (error) {
            db.exec("ROLLBACK");
            throw error;
        }
        res.status(201).json({ username });
    });

    app.post("/api/login", async (req, res) => {
        const { username, password } = req.body ?? {};
        if (typeof username !== "string" || typeof password !== "string" || password.length > 128) {
            return res.status(400).json({ error: "Enter your username and password." });
        }
        if (loginLimiter.isBlocked(getAddress(req))) {
            return res.status(429).json({ error: "Too many attempts. Try again in 15 minutes." });
        }
        loginLimiter.add(getAddress(req)); // Counted before the slow check, so parallel guesses count too

        const user = db.prepare("SELECT * FROM users WHERE username = ?").get(username);
        // Also checks a password when the user doesn't exist, so the timing doesn't reveal it
        const isCorrect = await checkPassword(password, user?.password_hash ?? await unusedHash);
        if (!user || !isCorrect) {
            return res.status(401).json({ error: "Wrong username or password." });
        }
        loginLimiter.undo(getAddress(req));
        startSession(res, user.id);
        res.json({ username: user.username });
    });

    app.post("/api/logout", (req, res) => {
        const token = getToken(req);
        if (token) {
            db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashToken(token));
        }
        res.clearCookie(SESSION_COOKIE, cookieOptions);
        res.status(204).end();
    });

    app.get("/api/me", requireUser, (req, res) => {
        res.json({
            username: req.user.username,
            city: JSON.parse(req.user.city),
            history: getHistory(req.user.id)
        });
    });

    app.put("/api/city", requireUser, (req, res) => {
        const city = serializeCity(req.body);
        if (!city) {
            return res.status(400).json({ error: "This city is not valid." });
        }
        db.prepare("UPDATE users SET city = ? WHERE id = ?").run(city, req.user.id);
        res.status(204).end();
    });

    // One prayer at a time, so two devices can't erase each other's changes
    app.put("/api/prayers/:day/:prayer", requireUser, (req, res) => {
        const { day, prayer } = req.params;
        const completed = req.body?.completed;
        if (!isValidDay(day) || !PRAYERS.includes(prayer) || typeof completed !== "boolean") {
            return res.status(400).json({ error: "This prayer is not valid." });
        }
        (completed ? addPrayer : removePrayer).run(req.user.id, day, prayer);
        res.status(204).end();
    });

    app.use((req, res) => res.status(404).json({ error: "Not found." }));

    app.use((error, req, res, next) => {
        const status = error.status ?? 500;
        if (status >= 500) {
            console.error(error);
        }
        res.status(status).json({ error: status >= 500 ? "Something went wrong." : "Invalid request." });
    });

    return app;
}

if (require.main === module) {
    const savedFolder = process.env.DATA_DIR ?? process.env.RAILWAY_VOLUME_MOUNT_PATH;
    if (IS_ON_RAILWAY && !savedFolder) {
        throw new Error("Add a volume to this service, or every account would be lost at the next update.");
    }
    const dataFolder = savedFolder ?? path.join(__dirname, "data");
    const port = process.env.PORT ?? 3000;
    const host = process.env.HOST ?? (IS_ONLINE ? "0.0.0.0" : "127.0.0.1"); // Only this computer, unless online

    fs.mkdirSync(dataFolder, { recursive: true });
    createApp(openDatabase(path.join(dataFolder, "5track.db"))).listen(port, host, error => {
        if (error) {
            throw error;
        }
        console.log(`5Track is running on http://localhost:${port}`);
    });
}

module.exports = { createApp, openDatabase };
