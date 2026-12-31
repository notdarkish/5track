const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, before, beforeEach, after } = require("node:test");

// A temporary database, never the real one. The accent checks that folders like "Collège" work.
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "5track-é "));
process.env.DATA_DIR = folder;
delete process.env.TURSO_DATABASE_URL;
const { openDatabase } = require("../accounts.js");

// Never asks the real service during the tests: only this password is "leaked"
const LEAKED = "leaked password";
const realFetch = globalThis.fetch;
globalThis.fetch = async (address, options) => {
    if (!String(address).startsWith("https://api.pwnedpasswords.com/")) {
        return realFetch(address, options);
    }
    const hash = crypto.createHash("sha1").update(LEAKED).digest("hex").toUpperCase();
    return new Response(`${"0".repeat(35)}:0\r\n${String(address).endsWith(hash.slice(0, 5)) ? hash.slice(5) : "1".repeat(35)}:42`);
};

let server;
let url;
let db; // To look inside, like someone who stole the database

before(async () => {
    // Starts from a database made before cities and encryption existed, to check that it gets upgraded
    db = openDatabase();
    const salt = crypto.randomBytes(16);
    const hash = crypto.scryptSync("old password", salt, 32, { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 });
    await db.batch([
        "CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, password_hash TEXT NOT NULL)",
        "CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires_at INTEGER NOT NULL)",
        "CREATE TABLE completed_prayers (user_id INTEGER NOT NULL, day TEXT NOT NULL, prayer TEXT NOT NULL, PRIMARY KEY (user_id, day, prayer))",
        "CREATE TABLE qada (user_id INTEGER NOT NULL, prayer TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (user_id, prayer))",
        { sql: "INSERT INTO users (id, username, password_hash) VALUES (7, 'old', ?)", args: [`${salt.toString("hex")}:${hash.toString("hex")}`] },
        "INSERT INTO users (id, username, password_hash) VALUES (8, 'other', 'x')",
        "INSERT INTO completed_prayers VALUES (7, '2026-12-01', 'fajr'), (7, '2026-12-01', 'isha'), (7, '2026-12-02', 'asr'), (8, '2026-12-01', 'fajr')",
        "INSERT INTO qada VALUES (7, 'fajr', 31), (8, 'fajr', 5)",
        { sql: "INSERT INTO sessions VALUES (?, 7, ?)", args: [crypto.createHash("sha256").update("a".repeat(64)).digest("hex"), Date.now() + 1e9] }
    ], "write");

    server = require("../server.js").listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    url = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
    server.close();
    db.close();
});

// The tests make more accounts than one visitor is allowed to
beforeEach(async () => {
    await db.execute("DELETE FROM attempts").catch(() => {}); // Not created yet before the first test
});

async function signUp(username, more = {}) {
    const { status, cookie, data } = await send("POST", "/api/signup", { username, password: "long password", ...more });
    assert.equal(status, 201);
    return { cookie, recoveryCode: data.recoveryCode };
}

const getAccount = async cookie => (await send("GET", "/api/me", null, cookie)).data;

async function send(method, path, body, cookie = "", headers = {}) {
    const response = await fetch(url + path, {
        method,
        headers: { "Content-Type": "application/json", cookie, ...headers },
        body: body && JSON.stringify(body)
    });
    const text = await response.text();
    return {
        status: response.status,
        cookie: response.headers.get("set-cookie")?.split(";")[0],
        rawCookie: response.headers.get("set-cookie"),
        data: text.startsWith("{") ? JSON.parse(text) : text
    };
}

test("sign up imports valid prayers, log in finds them again", async () => {
    const history = { "2026-12-29": ["fajr", "asr", "lunch"], "2026-02-31": ["fajr"], "bad": ["isha"] };
    const signup = await send("POST", "/api/signup", { username: "Amina", password: "long password", history });
    assert.equal(signup.status, 201);
    assert.match(signup.rawCookie, /HttpOnly/);
    assert.match(signup.rawCookie, /SameSite=Lax/);

    const login = await send("POST", "/api/login", { username: "amina", password: "long password" });
    assert.equal(login.status, 200);
    const me = await send("GET", "/api/me", null, login.cookie);
    assert.equal(me.data.username, "Amina");
    assert.deepEqual(me.data.history, { "2026-12-29": ["fajr", "asr"] });
});

test("rejects bad sign ups and wrong passwords", async () => {
    const good = { username: "yusuf", password: "long password" };
    assert.equal((await send("POST", "/api/signup", good)).status, 201);
    assert.equal((await send("POST", "/api/signup", { ...good, username: "YUSUF" })).status, 409);
    assert.equal((await send("POST", "/api/signup", { username: "short", password: "1234567" })).status, 400);
    assert.equal((await send("POST", "/api/signup", { username: "a b", password: "long password" })).status, 400);
    assert.equal((await send("POST", "/api/signup")).status, 400);
    assert.equal((await send("POST", "/api/login", { ...good, password: "wrong password" })).status, 401);
    assert.equal((await send("POST", "/api/login", { ...good, username: "nobody" })).status, 401);
});

test("saves prayers separately for each account", async () => {
    const one = await send("POST", "/api/signup", { username: "one", password: "long password" });
    const two = await send("POST", "/api/signup", { username: "two", password: "long password" });
    const path = "/api/prayers/2026-12-30/fajr";

    assert.equal((await send("PUT", path, { completed: true })).status, 401);
    assert.equal((await send("PUT", path, { completed: true }, one.cookie)).status, 204);
    assert.equal((await send("PUT", "/api/prayers/2026-13-01/fajr", { completed: true }, one.cookie)).status, 400);
    assert.deepEqual((await send("GET", "/api/me", null, one.cookie)).data.history, { "2026-12-30": ["fajr"] });
    assert.deepEqual((await send("GET", "/api/me", null, two.cookie)).data.history, {});

    await send("PUT", path, { completed: false }, one.cookie);
    assert.deepEqual((await send("GET", "/api/me", null, one.cookie)).data.history, {});
});

test("saves the city in the account", async () => {
    const city = { name: "Cairo, Egypt", latitude: 30.06, longitude: 31.25, timeZone: "Africa/Cairo" };
    const { cookie } = await send("POST", "/api/signup", { username: "traveler", password: "long password", city });
    assert.deepEqual((await send("GET", "/api/me", null, cookie)).data.city, city);

    const paris = { name: "Paris, France", latitude: 48.85, longitude: 2.35, timeZone: "Europe/Paris" };
    assert.equal((await send("PUT", "/api/city", paris)).status, 401);
    assert.equal((await send("PUT", "/api/city", { ...paris, timeZone: "Mars/Base" }, cookie)).status, 400);
    assert.equal((await send("PUT", "/api/city", { ...paris, latitude: 200 }, cookie)).status, 400);
    assert.equal((await send("PUT", "/api/city", paris, cookie)).status, 204);
    assert.deepEqual((await send("GET", "/api/me", null, cookie)).data.city, paris);
});

test("counts the prayers to make up", async () => {
    const qada = { fajr: 12, asr: -3, isha: 1.5, lunch: 4 };
    const { cookie } = await send("POST", "/api/signup", { username: "counter", password: "long password", qada });
    const put = (prayer, body) => send("PUT", `/api/qada/${prayer}`, body, cookie);
    assert.deepEqual((await send("GET", "/api/me", null, cookie)).data.qada, { fajr: 12 });

    // Changes sent at the same time are all counted
    await Promise.all([1, 2, 3].map(() => put("fajr", { change: -1 })));
    assert.deepEqual((await put("fajr", { change: 1 })).data, { count: 10 });
    assert.deepEqual((await put("asr", { change: -1 })).data, { count: 0 });
    assert.deepEqual((await put("asr", { change: 1 })).data, { count: 1 });
    assert.deepEqual((await put("isha", { count: 99999 })).data, { count: 99999 });
    assert.deepEqual((await put("isha", { change: 1 })).data, { count: 99999 });
    assert.deepEqual((await put("isha", { count: 0 })).data, { count: 0 });

    for (const body of [{ count: -1 }, { count: 1.5 }, { count: "5" }, { count: 100000 }, { change: 50 }, {}]) {
        assert.equal((await put("fajr", body)).status, 400, JSON.stringify(body));
    }
    assert.equal((await put("lunch", { count: 1 })).status, 400);
    assert.equal((await send("PUT", "/api/qada/fajr", { count: 1 })).status, 401);
});

test("encrypts the accounts of an older database at the next login", async () => {
    assert.equal((await send("POST", "/api/signup", { username: "OLD", password: "long password" })).status, 409);
    assert.equal((await send("GET", "/api/me", null, `session=${"a".repeat(64)}`)).status, 401); // Has to log in again

    // Two devices at the same time: one data key, and nothing is lost
    const logins = await Promise.all([1, 2].map(() => send("POST", "/api/login", { username: "old", password: "old password" })));
    assert.deepEqual(logins.map(({ status }) => status), [200, 200]);
    assert.equal(logins.filter(({ data }) => data.recoveryCode).length, 1);
    for (const { cookie } of logins) {
        const account = await getAccount(cookie);
        assert.deepEqual(account.history, { "2026-12-01": ["fajr", "isha"], "2026-12-02": ["asr"] });
        assert.deepEqual(account.qada, { fajr: 31 });
    }

    // The readable copies are gone, and only for this account
    const { rows } = await db.execute("SELECT user_id FROM completed_prayers UNION ALL SELECT user_id FROM qada");
    assert.deepEqual(rows.map(row => row.user_id), [8, 8]);

    const { recoveryCode } = logins.find(({ data }) => data.recoveryCode).data;
    const reset = await send("POST", "/api/reset", { username: "old", recoveryCode, password: "newer password" });
    assert.deepEqual((await getAccount(reset.cookie)).qada, { fajr: 31 });
    const again = await send("POST", "/api/login", { username: "old", password: "newer password" });
    assert.equal(again.data.recoveryCode, undefined);
});

test("a stolen database shows nothing", async () => {
    const city = { name: "Cairo, Egypt", latitude: 30.06, longitude: 31.25, timeZone: "Africa/Cairo" };
    const { cookie, recoveryCode } = await signUp("secret", {
        history: { "2025-03-14": ["maghrib"] }, excused: ["2025-03-15"], qada: { maghrib: 98765 }, city
    });
    await send("PUT", "/api/prayers/2025-03-16/maghrib", { completed: true }, cookie);

    const { rows: [{ id }] } = await db.execute("SELECT id FROM users WHERE username = 'secret'");
    let dump = "";
    for (const [table, column] of [["users", "id"], ["sessions", "user_id"], ["records", "user_id"], ["completed_prayers", "user_id"], ["qada", "user_id"]]) {
        dump += JSON.stringify((await db.execute({ sql: `SELECT * FROM ${table} WHERE ${column} = ?`, args: [id] })).rows);
    }
    // Only long words: the encrypted text is made of random letters, where a short one like "asr" can appear by luck
    for (const secret of ["long password", recoveryCode, recoveryCode.replaceAll("-", ""), cookie.split("=")[1], "Cairo", "31.25", "2025-03", "maghrib", "excused", "98765"]) {
        assert.ok(!dump.includes(secret), secret);
    }

    // Every record has the same size, so it doesn't tell how many prayers were done
    const { rows } = await db.execute({ sql: "SELECT DISTINCT length(data) AS size FROM records WHERE user_id = ?", args: [id] });
    assert.equal(rows.length, 1);
});

test("the recovery code replaces a forgotten password", async () => {
    const { cookie, recoveryCode } = await signUp("forgetful", { history: { "2026-12-29": ["fajr"] } });
    assert.match(recoveryCode, /^([0-9A-HJKMNP-TV-Z]{5}-){3}[0-9A-HJKMNP-TV-Z]{5}$/);
    const reset = body => send("POST", "/api/reset", { username: "forgetful", recoveryCode, password: "brand new password", ...body });

    assert.equal((await reset({ recoveryCode: "00000-00000-00000-00000" })).status, 401);
    assert.equal((await reset({ username: "nobody" })).status, 401);
    assert.equal((await reset({ username: "other" })).status, 401); // Not encrypted yet, so it has no code
    assert.equal((await reset({ password: "short" })).status, 400);
    assert.equal((await reset({ recoveryCode: undefined })).status, 400);

    const done = await reset({ recoveryCode: recoveryCode.toLowerCase().replaceAll("-", " ") });
    assert.equal(done.status, 200);
    assert.deepEqual((await getAccount(done.cookie)).history, { "2026-12-29": ["fajr"] });
    assert.equal((await send("GET", "/api/me", null, cookie)).status, 401); // Other devices are logged out
    assert.equal((await send("POST", "/api/login", { username: "forgetful", password: "long password" })).status, 401);
    const login = await send("POST", "/api/login", { username: "forgetful", password: "brand new password" });
    assert.deepEqual((await getAccount(login.cookie)).history, { "2026-12-29": ["fajr"] });

    assert.equal((await reset()).status, 401); // A code only works once
    assert.equal((await reset({ recoveryCode: done.data.recoveryCode })).status, 200);
});

test("gives a new recovery code to someone who knows the password", async () => {
    const { cookie, recoveryCode } = await signUp("careful");
    assert.equal((await send("POST", "/api/recovery-code", { password: "long password" })).status, 401);
    assert.equal((await send("POST", "/api/recovery-code", { password: "wrong password" }, cookie)).status, 400);
    const { status, data } = await send("POST", "/api/recovery-code", { password: "long password" }, cookie);
    assert.equal(status, 200);

    const reset = code => send("POST", "/api/reset", { username: "careful", recoveryCode: code, password: "brand new password" });
    assert.equal((await reset(recoveryCode)).status, 401);
    assert.equal((await reset(data.recoveryCode)).status, 200);
});

test("saves excused days without touching the prayers", async () => {
    const { cookie } = await signUp("excused", { excused: ["2026-12-20", "2026-02-31", 5] });
    const put = (day, body) => send("PUT", `/api/excused/${day}`, body, cookie);
    assert.equal((await send("PUT", "/api/excused/2026-12-21", { excused: true })).status, 401);
    assert.equal((await put("2026-13-01", { excused: true })).status, 400);
    assert.equal((await put("2026-12-21", {})).status, 400);

    // At the same time, on the same day
    const answers = await Promise.all([
        put("2026-12-21", { excused: true }),
        ...["fajr", "asr", "isha"].map(prayer => send("PUT", `/api/prayers/2026-12-21/${prayer}`, { completed: true }, cookie))
    ]);
    assert.ok(answers.every(({ status }) => status === 204));
    let account = await getAccount(cookie);
    assert.deepEqual(account.excused.sort(), ["2026-12-20", "2026-12-21"]);
    assert.deepEqual(account.history, { "2026-12-21": ["fajr", "asr", "isha"] });

    await put("2026-12-20", { excused: false });
    account = await getAccount(cookie);
    assert.deepEqual(account.excused, ["2026-12-21"]);
});

test("a change sent twice counts once", async () => {
    const { cookie } = await signUp("offline", { qada: { fajr: 10 } });
    const put = body => send("PUT", "/api/qada/fajr", body, cookie);
    assert.deepEqual((await put({ change: -1, id: "abcd1234" })).data, { count: 9 });
    assert.deepEqual((await put({ change: -1, id: "abcd1234" })).data, { count: 9 });
    assert.deepEqual((await put({ change: -1, id: "abcd1235" })).data, { count: 8 });
    assert.equal((await put({ change: -1, id: "x".repeat(500) })).status, 400);
});

test("refuses leaked passwords, and changes from other websites", async () => {
    assert.equal((await send("POST", "/api/signup", { username: "unlucky", password: LEAKED })).status, 400);
    const { cookie } = await signUp("lucky");
    const put = site => send("PUT", "/api/prayers/2026-12-30/fajr", { completed: true }, cookie, { "Sec-Fetch-Site": site });
    assert.equal((await put("cross-site")).status, 403);
    assert.equal((await put("same-site")).status, 403);
    assert.equal((await put("same-origin")).status, 204);
});

test("log out ends the session on the server", async () => {
    const { cookie } = await send("POST", "/api/signup", { username: "leaving", password: "long password" });
    assert.equal((await send("POST", "/api/logout", null, cookie)).status, 204);
    assert.equal((await send("GET", "/api/me", null, cookie)).status, 401);
});

test("private files are not served", async () => {
    assert.equal((await send("GET", "/")).status, 200);
    for (const path of ["/server.js", "/accounts.js", "/encryption.js", "/vercel.json", "/package.json", "/data/5track.db", "/js/%2e%2e/%2e%2e/server.js", "/.git/config"]) {
        assert.notEqual((await send("GET", path)).status, 200, path);
    }
});

test("the offline copy has every file of the pages", async () => {
    const { data: worker } = await send("GET", "/sw.js");
    const files = JSON.parse(worker.match(/const FILES = (\[[^\]]+\])/)[1]);
    const { data: css } = await send("GET", "/css/style.css");
    for (const [, file] of css.matchAll(/url\("\.\.([^"]+)"\)/g)) {
        assert.ok(files.includes(file), file);
    }
    for (const page of ["/", "/login"]) {
        const { data: html } = await send("GET", page);
        const used = [...html.matchAll(/<(?:script|img|link rel="(?:stylesheet|icon|manifest)")[^>]* (?:src|href)="([^"]+)"/g)]
            .map(([, address]) => address.startsWith("https:") ? address : `/${address}`);
        assert.ok(used.length > 5);
        for (const file of used) {
            assert.ok(files.includes(file), file);
        }
    }
    for (const file of files.filter(name => name.startsWith("/"))) {
        assert.equal((await send("GET", file)).status, 200, file);
    }
});

test("blocks password guessing", async () => {
    const guesses = Array.from({ length: 12 }, () => send("POST", "/api/login", { username: "yusuf", password: "guess guess" }));
    const statuses = (await Promise.all(guesses)).map(({ status }) => status);
    assert.ok(statuses.includes(429));
    assert.equal((await send("POST", "/api/login", { username: "yusuf", password: "long password" })).status, 429);

    // The same account from many places
    await db.execute("DELETE FROM attempts");
    const key = crypto.createHash("sha256").update("account yusuf").digest("hex");
    await db.execute({ sql: "INSERT INTO attempts VALUES (?, 50, ?)", args: [key, Date.now() + 60000] });
    assert.equal((await send("POST", "/api/login", { username: "Yusuf", password: "long password" })).status, 429);
});
