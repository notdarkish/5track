// The accounts API: sign up, log in, reset a password, and what is saved in each account.
// What an account saves is encrypted, encryption.js explains how.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const express = require("express");
const {
    checkPassword, createDataKey, createRecoveryCode, decrypt, deriveKey, encrypt,
    getRecordId, getRecoveryKey, hashPassword, lockDataKey, sha256, unlockDataKey
} = require("./encryption.js");

const IS_ON_VERCEL = Boolean(process.env.VERCEL);

const PRAYERS = ["fajr", "dhuhr", "asr", "maghrib", "isha"];
const MAX_QADA = 99999; // Prayers to make up, for each of the five
const SAVED_CHANGES = 10; // How many changes each counter remembers, to not count one twice
const RECORD_LENGTH = 192; // Records are filled with spaces, so their size doesn't tell what is inside
// Browsers only accept "__Host-" cookies from this exact website, over HTTPS
const SESSION_COOKIE = IS_ON_VERCEL ? "__Host-session" : "session";
const SESSION_LENGTH = 30 * 24 * 60 * 60 * 1000; // 30 days
const ATTEMPTS_WINDOW = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10; // Failed logins, or new accounts, per visitor and window
const MAX_ACCOUNT_ATTEMPTS = 50; // Failed logins per account, when they come from many places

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
            city TEXT,
            data_key TEXT,
            recovery_key TEXT
        )`,
        `CREATE TABLE IF NOT EXISTS sessions (
            token_hash TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            expires_at INTEGER NOT NULL,
            data_key TEXT
        )`,
        // Everything an account saves, encrypted: one record per day, and one per counter
        `CREATE TABLE IF NOT EXISTS records (
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            id TEXT NOT NULL,
            data TEXT NOT NULL,
            PRIMARY KEY (user_id, id)
        )`,
        // Before the encryption, accounts were saved in these two. Emptied by encryptAccount()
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

    // Older databases don't have these columns
    const { rows } = await db.execute(`SELECT 'users ' || name AS name FROM pragma_table_info('users')
        UNION ALL SELECT 'sessions ' || name FROM pragma_table_info('sessions')`);
    for (const column of ["users city", "users data_key", "users recovery_key", "sessions data_key"]) {
        if (!rows.some(({ name }) => name === column)) {
            const [table, name] = column.split(" ");
            await db.execute(`ALTER TABLE ${table} ADD COLUMN ${name} TEXT`).catch(error => {
                if (!String(error.message).includes("duplicate column")) { // Another copy of the server just added it
                    throw error;
                }
            });
        }
    }
}

// Asks Have I Been Pwned if a password is in a known data leak, those are the first ones attackers try.
// Only the first 5 letters of its hash are sent, never the password, and it is allowed if there is no answer.
async function isLeaked(password) {
    const hash = crypto.createHash("sha1").update(password).digest("hex").toUpperCase();
    try {
        const response = await fetch(`https://api.pwnedpasswords.com/range/${hash.slice(0, 5)}`, {
            headers: { "Add-Padding": "true" }, // Adds fake results with a count of 0
            signal: AbortSignal.timeout(3000)
        });
        const line = (await response.text()).split("\r\n").find(text => text.startsWith(`${hash.slice(5)}:`));
        return Number(line?.split(":")[1] ?? 0) > 0;
    } catch (error) {
        console.error("Could not check if the password was leaked:", error.message);
        return false;
    }
}

// Returns what is wrong with a new password, or null
async function getPasswordError(password) {
    if (typeof password !== "string" || password.length < 8 || password.length > 128) {
        return "Passwords need 8 to 128 characters.";
    }
    return await isLeaked(password) ? "This password was found in a data leak. Please choose another one." : null;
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

// Turns { "2026-12-30": ["fajr", "asr"] } and ["2026-12-31"] into one record per day
function listDays(history, excused) {
    const days = new Map();
    for (const [day, saved] of Object.entries(history && typeof history === "object" ? history : {})) {
        const prayers = Array.isArray(saved) ? PRAYERS.filter(prayer => saved.includes(prayer)) : [];
        if (isValidDay(day) && prayers.length > 0) {
            days.set(day, { day, prayers, excused: false });
        }
    }
    for (const day of Array.isArray(excused) ? excused.filter(isValidDay) : []) {
        days.set(day, { day, prayers: days.get(day)?.prayers ?? [], excused: true });
    }
    return [...days.values()];
}

function listQada(qada) {
    return PRAYERS.filter(prayer => isValidQada(qada?.[prayer]))
        .map(prayer => ({ qada: prayer, count: qada[prayer], changes: [] }));
}

function encryptRecord(dataKey, record) {
    const id = getRecordId(dataKey, record.day ?? record.qada);
    return { id, data: encrypt(dataKey, JSON.stringify(record).padEnd(RECORD_LENGTH), id) };
}

function decryptRecord(dataKey, { id, data }) {
    return JSON.parse(decrypt(dataKey, data, id));
}

// The query that adds many records at once to an account
function insertRecords(username, dataKey, records) {
    const encrypted = records.map(record => encryptRecord(dataKey, record));
    return {
        sql: `INSERT INTO records (user_id, id, data)
            SELECT users.id, json_extract(value, '$.id'), json_extract(value, '$.data')
            FROM users, json_each(?) WHERE username = ?`,
        args: [JSON.stringify(encrypted), username]
    };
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
    const unusedHash = hashPassword(crypto.randomBytes(16).toString("hex")).then(({ stored }) => stored);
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

    async function isBlocked(key, maximum = MAX_ATTEMPTS) {
        const now = Date.now();
        const { rows } = await db.execute({
            sql: `INSERT INTO attempts (key, count, reset_at) VALUES (:key, 1, :resetAt)
                ON CONFLICT (key) DO UPDATE SET
                    count = CASE WHEN reset_at <= :now THEN 1 ELSE count + 1 END,
                    reset_at = CASE WHEN reset_at <= :now THEN :resetAt ELSE reset_at END
                RETURNING count`,
            args: { key, now, resetAt: now + ATTEMPTS_WINDOW }
        });
        return rows[0].count > maximum;
    }

    // Before checking a password or a recovery code. Counted first, so parallel guesses count too
    async function startGuess(req, username) {
        const visitorKey = getAttemptsKey("login", req);
        const accountKey = sha256(`account ${username.toLowerCase()}`);
        return {
            isBlocked: await isBlocked(visitorKey) || await isBlocked(accountKey, MAX_ACCOUNT_ATTEMPTS),
            // Only failures count, so this query runs after a success
            forget: { sql: "UPDATE attempts SET count = count - 1 WHERE key IN (?, ?)", args: [visitorKey, accountKey] }
        };
    }

    // The queries that log a user in, to run together with others
    function createSession(username, dataKey) {
        const token = crypto.randomBytes(32).toString("hex");
        const now = Date.now();
        return {
            token,
            queries: [
                { sql: "DELETE FROM sessions WHERE expires_at <= ?", args: [now] },
                { sql: "DELETE FROM attempts WHERE reset_at <= ?", args: [now] },
                {
                    sql: `INSERT INTO sessions (token_hash, user_id, expires_at, data_key)
                        SELECT ?, id, ?, ? FROM users WHERE username = ?`,
                    args: [sha256(token), now + SESSION_LENGTH, lockDataKey(dataKey, deriveKey(token, "session")), username]
                }
            ]
        };
    }

    function setSessionCookie(res, token) {
        res.cookie(SESSION_COOKIE, token, { ...cookieOptions, maxAge: SESSION_LENGTH });
    }

    async function findUser(username) {
        const { rows } = await db.execute({ sql: "SELECT * FROM users WHERE username = ?", args: [username] });
        return rows[0];
    }

    async function requireUser(req, res, next) {
        const token = getToken(req);
        if (token) {
            const { rows } = await db.execute({
                sql: `SELECT users.*, sessions.data_key AS session_key FROM sessions
                    JOIN users ON users.id = sessions.user_id
                    WHERE token_hash = ? AND expires_at > ? AND sessions.data_key IS NOT NULL`,
                args: [sha256(token), Date.now()]
            });
            if (rows[0]) {
                req.user = rows[0];
                req.dataKey = unlockDataKey(rows[0].session_key, deriveKey(token, "session"));
            }
        }
        if (!req.user) {
            return res.status(401).json({ error: "You are not logged in." });
        }
        next();
    }

    // Reads a record, changes it, and saves it. If another device changed it in between, starts again,
    // so two devices can't erase each other's changes
    async function changeRecord(req, name, change) {
        const id = getRecordId(req.dataKey, name);
        for (let attempt = 0; attempt < 20; attempt++) {
            const { rows: [row] } = await db.execute({
                sql: "SELECT id, data FROM records WHERE user_id = ? AND id = ?",
                args: [req.user.id, id]
            });
            const record = change(row && decryptRecord(req.dataKey, row));
            const { data } = encryptRecord(req.dataKey, record);
            const { rowsAffected } = await db.execute(row
                ? { sql: "UPDATE records SET data = ? WHERE user_id = ? AND id = ? AND data = ?", args: [data, req.user.id, id, row.data] }
                : { sql: "INSERT OR IGNORE INTO records (user_id, id, data) VALUES (?, ?, ?)", args: [req.user.id, id, data] });
            if (rowsAffected === 1) {
                return record;
            }
        }
        throw new Error("This record is changing too often.");
    }

    // Accounts made before the encryption: their data is encrypted at the next login, when the password is known.
    // Returns null if another device just did it
    async function encryptAccount(user, passwordKey) {
        const dataKey = createDataKey();
        const recoveryCode = createRecoveryCode();
        const [{ rows }, { rows: qadaRows }] = await db.batch([
            { sql: "SELECT day, prayer FROM completed_prayers WHERE user_id = ?", args: [user.id] },
            { sql: "SELECT prayer, count FROM qada WHERE user_id = ?", args: [user.id] }
        ], "read");
        const history = {};
        for (const { day, prayer } of rows) {
            (history[day] ??= []).push(prayer);
        }
        const qada = Object.fromEntries(qadaRows.map(({ prayer, count }) => [prayer, count]));

        // If two devices log in at the same time, only the first one saves its data key. The other queries check it
        const lockedKey = lockDataKey(dataKey, passwordKey);
        const isMine = "EXISTS (SELECT 1 FROM users WHERE id = ? AND data_key = ?)";
        const { sql, args } = insertRecords(user.username, dataKey, [...listDays(history), ...listQada(qada)]);
        const [{ rowsAffected }] = await db.batch([
            {
                sql: "UPDATE users SET data_key = ?, recovery_key = ?, city = ? WHERE id = ? AND data_key IS NULL",
                args: [lockedKey, lockDataKey(dataKey, getRecoveryKey(recoveryCode)), user.city && encrypt(dataKey, user.city, "city"), user.id]
            },
            { sql: `${sql} AND data_key = ?`, args: [...args, lockedKey] },
            { sql: `DELETE FROM completed_prayers WHERE user_id = ? AND ${isMine}`, args: [user.id, user.id, lockedKey] },
            { sql: `DELETE FROM qada WHERE user_id = ? AND ${isMine}`, args: [user.id, user.id, lockedKey] }
        ], "write");
        return rowsAffected === 1 ? { dataKey, recoveryCode } : null;
    }

    router.use(express.json({ limit: "1mb" }), async (req, res, next) => {
        res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
        // Browsers say which website a request comes from, and only this one can make changes
        const site = req.get("Sec-Fetch-Site");
        if (req.method !== "GET" && site && site !== "same-origin") {
            return res.status(403).json({ error: "This request comes from another website." });
        }
        // Once per start, and again if it failed
        tablesReady ??= createTables(db).catch(error => {
            tablesReady = null;
            throw error;
        });
        await tablesReady;
        next();
    });

    router.post("/signup", async (req, res) => {
        const { username, password, history, excused, city, qada } = req.body ?? {};
        if (typeof username !== "string" || !/^[A-Za-z0-9_-]{3,30}$/.test(username)) {
            return res.status(400).json({ error: "Usernames need 3 to 30 letters, numbers, - or _." });
        }
        if (await isBlocked(getAttemptsKey("signup", req))) {
            return res.status(429).json({ error: "Too many new accounts. Try again in 15 minutes." });
        }
        const passwordError = await getPasswordError(password);
        if (passwordError) {
            return res.status(400).json({ error: passwordError });
        }

        const { stored, key } = await hashPassword(password);
        const dataKey = createDataKey();
        const recoveryCode = createRecoveryCode();
        const savedCity = serializeCity(city);
        const session = createSession(username, dataKey);
        try {
            // Everything is saved, or nothing if one of the queries fails
            await db.batch([
                {
                    sql: "INSERT INTO users (username, password_hash, city, data_key, recovery_key) VALUES (?, ?, ?, ?, ?)",
                    args: [
                        username, stored, savedCity && encrypt(dataKey, savedCity, "city"),
                        lockDataKey(dataKey, key), lockDataKey(dataKey, getRecoveryKey(recoveryCode))
                    ]
                },
                // Adds what was saved in the browser before the account existed
                insertRecords(username, dataKey, [...listDays(history, excused), ...listQada(qada)]),
                ...session.queries
            ], "write");
        } catch (error) {
            if (String(error.message).includes("users.username")) {
                return res.status(409).json({ error: "This username is already taken." });
            }
            throw error;
        }
        setSessionCookie(res, session.token);
        res.status(201).json({ username, recoveryCode }); // The only time the code is shown
    });

    router.post("/login", async (req, res) => {
        const { username, password } = req.body ?? {};
        if (typeof username !== "string" || typeof password !== "string" || password.length > 128) {
            return res.status(400).json({ error: "Enter your username and password." });
        }
        const guess = await startGuess(req, username);
        if (guess.isBlocked) {
            return res.status(429).json({ error: "Too many attempts. Try again in 15 minutes." });
        }

        const user = await findUser(username);
        // Also checks a password when the user doesn't exist, so the timing doesn't reveal it
        const { isCorrect, key } = await checkPassword(password, user?.password_hash ?? await unusedHash);
        if (!user || !isCorrect) {
            return res.status(401).json({ error: "Wrong username or password." });
        }

        const encrypted = user.data_key ? null : await encryptAccount(user, key);
        const dataKey = encrypted?.dataKey ?? unlockDataKey((await findUser(username)).data_key, key);
        const session = createSession(user.username, dataKey);
        await db.batch([guess.forget, ...session.queries], "write");
        setSessionCookie(res, session.token);
        res.json({ username: user.username, recoveryCode: encrypted?.recoveryCode });
    });

    // A forgotten password: the recovery code replaces it. Also gives a new code, and logs out every device
    router.post("/reset", async (req, res) => {
        const { username, recoveryCode, password } = req.body ?? {};
        if (typeof username !== "string" || typeof recoveryCode !== "string" || recoveryCode.length > 100) {
            return res.status(400).json({ error: "Enter your username and recovery code." });
        }
        const guess = await startGuess(req, username);
        if (guess.isBlocked) {
            return res.status(429).json({ error: "Too many attempts. Try again in 15 minutes." });
        }

        const user = await findUser(username);
        let dataKey;
        try {
            dataKey = unlockDataKey(user.recovery_key, getRecoveryKey(recoveryCode));
        } catch {
            return res.status(401).json({ error: "Wrong username or recovery code." });
        }
        const passwordError = await getPasswordError(password);
        if (passwordError) {
            await db.execute(guess.forget); // The code was right
            return res.status(400).json({ error: passwordError });
        }

        const { stored, key } = await hashPassword(password);
        const newCode = createRecoveryCode();
        const session = createSession(user.username, dataKey);
        await db.batch([
            {
                sql: "UPDATE users SET password_hash = ?, data_key = ?, recovery_key = ? WHERE id = ?",
                args: [stored, lockDataKey(dataKey, key), lockDataKey(dataKey, getRecoveryKey(newCode)), user.id]
            },
            { sql: "DELETE FROM sessions WHERE user_id = ?", args: [user.id] },
            guess.forget,
            ...session.queries
        ], "write");
        setSessionCookie(res, session.token);
        res.json({ username: user.username, recoveryCode: newCode });
    });

    // A new recovery code, for someone who lost theirs. The old one stops working
    router.post("/recovery-code", requireUser, async (req, res) => {
        const password = req.body?.password;
        if (typeof password !== "string" || password.length > 128) {
            return res.status(400).json({ error: "Enter your password." });
        }
        const guess = await startGuess(req, req.user.username);
        if (guess.isBlocked) {
            return res.status(429).json({ error: "Too many attempts. Try again in 15 minutes." });
        }
        if (!(await checkPassword(password, req.user.password_hash)).isCorrect) {
            return res.status(400).json({ error: "Wrong password." });
        }
        const recoveryCode = createRecoveryCode();
        await db.batch([
            {
                sql: "UPDATE users SET recovery_key = ? WHERE id = ?",
                args: [lockDataKey(req.dataKey, getRecoveryKey(recoveryCode)), req.user.id]
            },
            guess.forget
        ], "write");
        res.json({ recoveryCode });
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
        const { rows } = await db.execute({ sql: "SELECT id, data FROM records WHERE user_id = ?", args: [req.user.id] });
        const records = rows.map(row => decryptRecord(req.dataKey, row));
        const days = records.filter(({ day }) => day);
        // Same format as the browser's saved data: { "2026-12-30": ["fajr", "asr"] }
        res.json({
            username: req.user.username,
            city: req.user.city && JSON.parse(decrypt(req.dataKey, req.user.city, "city")),
            history: Object.fromEntries(days.filter(({ prayers }) => prayers.length > 0).map(({ day, prayers }) => [day, prayers])),
            excused: days.filter(({ excused }) => excused).map(({ day }) => day),
            qada: Object.fromEntries(records.filter(({ qada }) => qada).map(({ qada, count }) => [qada, count]))
        });
    });

    router.put("/city", requireUser, async (req, res) => {
        const city = serializeCity(req.body);
        if (!city) {
            return res.status(400).json({ error: "This city is not valid." });
        }
        await db.execute({
            sql: "UPDATE users SET city = ? WHERE id = ?",
            args: [encrypt(req.dataKey, city, "city"), req.user.id]
        });
        res.status(204).end();
    });

    // One prayer at a time, so two devices can't erase each other's changes
    router.put("/prayers/:day/:prayer", requireUser, async (req, res) => {
        const { day, prayer } = req.params;
        const completed = req.body?.completed;
        if (!isValidDay(day) || !PRAYERS.includes(prayer) || typeof completed !== "boolean") {
            return res.status(400).json({ error: "This prayer is not valid." });
        }
        await changeRecord(req, day, record => ({
            day,
            prayers: PRAYERS.filter(name => name === prayer ? completed : record?.prayers.includes(name)),
            excused: record?.excused ?? false
        }));
        res.status(204).end();
    });

    // Days when someone is excused from praying, they don't end the streak
    router.put("/excused/:day", requireUser, async (req, res) => {
        const { day } = req.params;
        const excused = req.body?.excused;
        if (!isValidDay(day) || typeof excused !== "boolean") {
            return res.status(400).json({ error: "This day is not valid." });
        }
        await changeRecord(req, day, record => ({ day, prayers: record?.prayers ?? [], excused }));
        res.status(204).end();
    });

    // Sets a counter with { count: 12 }, or adds to it with { change: -1, id: "k3f9x2ab" }.
    // A device that lost the connection sends its change again, the id stops it from counting twice.
    router.put("/qada/:prayer", requireUser, async (req, res) => {
        const { prayer } = req.params;
        const { count, change, id } = req.body ?? {};
        const isValid = change === undefined ? isValidQada(count) : change === 1 || change === -1;
        const isValidId = id === undefined || (typeof id === "string" && /^[a-z0-9]{8}$/.test(id));
        if (!PRAYERS.includes(prayer) || !isValid || !isValidId) {
            return res.status(400).json({ error: "This number is not valid." });
        }
        const record = await changeRecord(req, prayer, saved => {
            const { count: current, changes } = saved ?? { count: 0, changes: [] };
            if (id && changes.includes(id)) {
                return saved;
            }
            return {
                qada: prayer,
                count: change === undefined ? count : Math.min(MAX_QADA, Math.max(0, current + change)),
                changes: id ? [...changes, id].slice(-SAVED_CHANGES) : changes
            };
        });
        res.json({ count: record.count });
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
