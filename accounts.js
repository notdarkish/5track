// The accounts API: sign up, log in, and the prayers and city saved in each account.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { promisify } = require("node:util");
const express = require("express");

const IS_ON_VERCEL = Boolean(process.env.VERCEL);
const SCRYPT_OPTIONS = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };

const PRAYERS = ["fajr", "dhuhr", "asr", "maghrib", "isha"];
const MAX_QADA = 99999; // Prayers to make up, for each of the five
const SESSION_COOKIE = "session";
const SESSION_LENGTH = 30 * 24 * 60 * 60 * 1000; // 30 days
const ATTEMPTS_WINDOW = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10; // Failed logins, or new accounts, per window

// Online the database is on Turso, on your computer it is the file data/5track.db
function openDatabase() {
    const url = process.env.TURSO_DATABASE_URL;
    if (url) {
        const { createClient } = require("@libsql/client/web");
        return createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
    }
    if (IS_ON_VERCEL) {
        throw new Error("Add TURSO_DATABASE_URL and TURSO_AUTH_TOKEN to the project's environment variables.");
    }

    const { createClient } = require("@libsql/client");
    const folder = process.env.DATA_DIR ?? path.join(__dirname, "data");
    fs.mkdirSync(folder, { recursive: true });
    return createClient({ url: pathToFileURL(path.join(folder, "5track.db")).href });
}

async function createTables(db) {
    await db.batch([
        `CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY,
            username TEXT NOT NULL UNIQUE COLLATE NOCASE,
            password_hash TEXT NOT NULL,
            city TEXT
        )`,
        `CREATE TABLE IF NOT EXISTS sessions (
            token_hash TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            expires_at INTEGER NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS completed_prayers (
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            day TEXT NOT NULL,
            prayer TEXT NOT NULL,
            PRIMARY KEY (user_id, day, prayer)
        )`,
        `CREATE TABLE IF NOT EXISTS qada (
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            prayer TEXT NOT NULL,
            count INTEGER NOT NULL,
            PRIMARY KEY (user_id, prayer)
        )`,
        `CREATE TABLE IF NOT EXISTS attempts (
            key TEXT PRIMARY KEY,
            count INTEGER NOT NULL,
            reset_at INTEGER NOT NULL
        )`
    ], "write");

    // Databases created before cities existed don't have this column
    const { rows } = await db.execute("SELECT name FROM pragma_table_info('users')");
    if (!rows.some(column => column.name === "city")) {
        await db.execute("ALTER TABLE users ADD COLUMN city TEXT");
    }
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

function sha256(text) {
    return crypto.createHash("sha256").update(text).digest("hex");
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

// Turns { "2026-12-30": ["fajr", "asr"] } into [["2026-12-30", "fajr"], ["2026-12-30", "asr"]]
function listPrayers(history) {
    if (!history || typeof history !== "object") {
        return [];
    }
    return Object.entries(history)
        .filter(([day, prayers]) => isValidDay(day) && Array.isArray(prayers))
        .flatMap(([day, prayers]) => PRAYERS.filter(prayer => prayers.includes(prayer)).map(prayer => [day, prayer]));
}

function isValidQada(count) {
    return Number.isInteger(count) && count >= 0 && count <= MAX_QADA;
}

function getToken(req) {
    const cookies = (req.headers.cookie ?? "").split(";").map(cookie => cookie.trim());
    return cookies.find(cookie => cookie.startsWith(`${SESSION_COOKIE}=`))?.slice(SESSION_COOKIE.length + 1);
}

function createAccounts(db) {
    const router = express.Router();
    const unusedHash = hashPassword(crypto.randomBytes(16).toString("hex"));
    let tablesReady = null;

    const cookieOptions = {
        httpOnly: true, // JavaScript on the page can't read it
        sameSite: "lax", // Other websites can't use it to send changes
        secure: IS_ON_VERCEL, // HTTPS only, once online
        path: "/"
    };

    // Limits how often a visitor can try something, to slow down password guessing.
    // Saved in the database, because Vercel can run several copies of this server.
    function getAttemptsKey(action, req) {
        // Vercel puts the visitor's address in this header, and replaces it if a visitor sends one
        const address = (IS_ON_VERCEL && req.get("X-Forwarded-For")) || req.ip;
        return sha256(`${action} ${address}`);
    }

    async function isBlocked(key) {
        const now = Date.now();
        const { rows } = await db.execute({
            sql: `INSERT INTO attempts (key, count, reset_at) VALUES (:key, 1, :resetAt)
                ON CONFLICT (key) DO UPDATE SET
                    count = CASE WHEN reset_at <= :now THEN 1 ELSE count + 1 END,
                    reset_at = CASE WHEN reset_at <= :now THEN :resetAt ELSE reset_at END
                RETURNING count`,
            args: { key, now, resetAt: now + ATTEMPTS_WINDOW }
        });
        return rows[0].count > MAX_ATTEMPTS;
    }

    // The queries that log a user in, to run together with others
    function createSession(username) {
        const token = crypto.randomBytes(32).toString("hex");
        const now = Date.now();
        return {
            token,
            queries: [
                { sql: "DELETE FROM sessions WHERE expires_at <= ?", args: [now] },
                { sql: "DELETE FROM attempts WHERE reset_at <= ?", args: [now] },
                {
                    sql: "INSERT INTO sessions (token_hash, user_id, expires_at) SELECT ?, id, ? FROM users WHERE username = ?",
                    args: [sha256(token), now + SESSION_LENGTH, username]
                }
            ]
        };
    }

    function setSessionCookie(res, token) {
        res.cookie(SESSION_COOKIE, token, { ...cookieOptions, maxAge: SESSION_LENGTH });
    }

    async function requireUser(req, res, next) {
        const token = getToken(req);
        if (token) {
            const { rows } = await db.execute({
                sql: `SELECT users.id, users.username, users.city FROM sessions
                    JOIN users ON users.id = sessions.user_id
                    WHERE token_hash = ? AND expires_at > ?`,
                args: [sha256(token), Date.now()]
            });
            req.user = rows[0];
        }
        if (!req.user) {
            return res.status(401).json({ error: "You are not logged in." });
        }
        next();
    }

    router.use(express.json({ limit: "1mb" }), async (req, res, next) => {
        res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
        // Once per start, and again if it failed
        tablesReady ??= createTables(db).catch(error => {
            tablesReady = null;
            throw error;
        });
        await tablesReady;
        next();
    });

    router.post("/signup", async (req, res) => {
        const { username, password, history, city, qada } = req.body ?? {};
        if (typeof username !== "string" || !/^[A-Za-z0-9_-]{3,30}$/.test(username)) {
            return res.status(400).json({ error: "Usernames need 3 to 30 letters, numbers, - or _." });
        }
        if (typeof password !== "string" || password.length < 8 || password.length > 128) {
            return res.status(400).json({ error: "Passwords need 8 to 128 characters." });
        }
        if (await isBlocked(getAttemptsKey("signup", req))) {
            return res.status(429).json({ error: "Too many new accounts. Try again in 15 minutes." });
        }

        const passwordHash = await hashPassword(password);
        const session = createSession(username);
        try {
            // Everything is saved, or nothing if one of the queries fails
            await db.batch([
                {
                    sql: "INSERT INTO users (username, password_hash, city) VALUES (?, ?, ?)",
                    args: [username, passwordHash, serializeCity(city)]
                },
                {
                    // Adds the prayers that were saved in the browser before the account existed
                    sql: `INSERT INTO completed_prayers (user_id, day, prayer)
                        SELECT users.id, json_extract(value, '$[0]'), json_extract(value, '$[1]')
                        FROM users, json_each(?) WHERE username = ?`,
                    args: [JSON.stringify(listPrayers(history)), username]
                },
                ...PRAYERS.filter(prayer => isValidQada(qada?.[prayer])).map(prayer => ({
                    sql: "INSERT INTO qada (user_id, prayer, count) SELECT id, ?, ? FROM users WHERE username = ?",
                    args: [prayer, qada[prayer], username]
                })),
                ...session.queries
            ], "write");
        } catch (error) {
            if (String(error.message).includes("users.username")) {
                return res.status(409).json({ error: "This username is already taken." });
            }
            throw error;
        }
        setSessionCookie(res, session.token);
        res.status(201).json({ username });
    });

    router.post("/login", async (req, res) => {
        const { username, password } = req.body ?? {};
        if (typeof username !== "string" || typeof password !== "string" || password.length > 128) {
            return res.status(400).json({ error: "Enter your username and password." });
        }
        // Counted before the slow check, so parallel guesses count too
        const attemptsKey = getAttemptsKey("login", req);
        if (await isBlocked(attemptsKey)) {
            return res.status(429).json({ error: "Too many attempts. Try again in 15 minutes." });
        }

        const { rows: [user] } = await db.execute({ sql: "SELECT * FROM users WHERE username = ?", args: [username] });
        // Also checks a password when the user doesn't exist, so the timing doesn't reveal it
        const isCorrect = await checkPassword(password, user?.password_hash ?? await unusedHash);
        if (!user || !isCorrect) {
            return res.status(401).json({ error: "Wrong username or password." });
        }

        const session = createSession(user.username);
        await db.batch([
            { sql: "UPDATE attempts SET count = count - 1 WHERE key = ?", args: [attemptsKey] }, // Only failures count
            ...session.queries
        ], "write");
        setSessionCookie(res, session.token);
        res.json({ username: user.username });
    });

    router.post("/logout", async (req, res) => {
        const token = getToken(req);
        if (token) {
            await db.execute({ sql: "DELETE FROM sessions WHERE token_hash = ?", args: [sha256(token)] });
        }
        res.clearCookie(SESSION_COOKIE, cookieOptions);
        res.status(204).end();
    });

    router.get("/me", requireUser, async (req, res) => {
        const [{ rows }, { rows: qadaRows }] = await db.batch([
            { sql: "SELECT day, prayer FROM completed_prayers WHERE user_id = ?", args: [req.user.id] },
            { sql: "SELECT prayer, count FROM qada WHERE user_id = ?", args: [req.user.id] }
        ], "read");
        // Same format as the browser's saved data: { "2026-12-30": ["fajr", "asr"] }
        const history = {};
        for (const { day, prayer } of rows) {
            (history[day] ??= []).push(prayer);
        }
        res.json({
            username: req.user.username,
            city: JSON.parse(req.user.city),
            history,
            qada: Object.fromEntries(qadaRows.map(({ prayer, count }) => [prayer, count]))
        });
    });

    router.put("/city", requireUser, async (req, res) => {
        const city = serializeCity(req.body);
        if (!city) {
            return res.status(400).json({ error: "This city is not valid." });
        }
        await db.execute({ sql: "UPDATE users SET city = ? WHERE id = ?", args: [city, req.user.id] });
        res.status(204).end();
    });

    // One prayer at a time, so two devices can't erase each other's changes
    router.put("/prayers/:day/:prayer", requireUser, async (req, res) => {
        const { day, prayer } = req.params;
        const completed = req.body?.completed;
        if (!isValidDay(day) || !PRAYERS.includes(prayer) || typeof completed !== "boolean") {
            return res.status(400).json({ error: "This prayer is not valid." });
        }
        await db.execute({
            sql: completed
                ? "INSERT OR IGNORE INTO completed_prayers (user_id, day, prayer) VALUES (?, ?, ?)"
                : "DELETE FROM completed_prayers WHERE user_id = ? AND day = ? AND prayer = ?",
            args: [req.user.id, day, prayer]
        });
        res.status(204).end();
    });

    // Sets a counter with { count: 12 }, or adds to it with { change: -1 }
    router.put("/qada/:prayer", requireUser, async (req, res) => {
        const { prayer } = req.params;
        const { count, change } = req.body ?? {};
        const isValid = change === undefined ? isValidQada(count) : change === 1 || change === -1;
        if (!PRAYERS.includes(prayer) || !isValid) {
            return res.status(400).json({ error: "This number is not valid." });
        }
        const { rows } = await db.execute({
            sql: `INSERT INTO qada (user_id, prayer, count) VALUES (:user, :prayer, MAX(0, :value))
                ON CONFLICT (user_id, prayer) DO UPDATE SET
                    count = CASE WHEN :isChange THEN MIN(:max, MAX(0, count + :value)) ELSE :value END
                RETURNING count`,
            args: { user: req.user.id, prayer, value: change ?? count, isChange: change === undefined ? 0 : 1, max: MAX_QADA }
        });
        res.json({ count: rows[0].count });
    });

    router.use((req, res) => res.status(404).json({ error: "Not found." }));

    router.use((error, req, res, next) => {
        const status = error.status ?? 500;
        if (status >= 500) {
            console.error(error);
        }
        res.status(status).json({ error: status >= 500 ? "Something went wrong." : "Invalid request." });
    });

    return router;
}

module.exports = { createAccounts, openDatabase };
