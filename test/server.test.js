const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, before, after } = require("node:test");

// A temporary database, never the real one. The accent checks that folders like "Collège" work.
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "5track-é "));
process.env.DATA_DIR = folder;
delete process.env.TURSO_DATABASE_URL;
const { openDatabase } = require("../accounts.js");

let server;
let url;

before(async () => {
    // Starts from a database made before cities existed, to check that it gets upgraded
    const old = openDatabase();
    await old.execute("CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, password_hash TEXT NOT NULL)");
    await old.execute("INSERT INTO users (username, password_hash) VALUES ('old', 'x')");
    old.close();

    server = require("../server.js").listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    url = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

async function send(method, path, body, cookie = "") {
    const response = await fetch(url + path, {
        method,
        headers: { "Content-Type": "application/json", cookie },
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
    assert.deepEqual(me.data.history, { "2026-12-29": ["asr", "fajr"] });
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

test("keeps the accounts of an older database", async () => {
    const taken = await send("POST", "/api/signup", { username: "OLD", password: "long password" });
    assert.equal(taken.status, 409);
});

test("log out ends the session on the server", async () => {
    const { cookie } = await send("POST", "/api/signup", { username: "leaving", password: "long password" });
    assert.equal((await send("POST", "/api/logout", null, cookie)).status, 204);
    assert.equal((await send("GET", "/api/me", null, cookie)).status, 401);
});

test("private files are not served", async () => {
    assert.equal((await send("GET", "/")).status, 200);
    for (const path of ["/server.js", "/accounts.js", "/package.json", "/data/5track.db", "/js/%2e%2e/%2e%2e/server.js", "/.git/config"]) {
        assert.notEqual((await send("GET", path)).status, 200, path);
    }
});

test("blocks password guessing", async () => {
    const guesses = Array.from({ length: 12 }, () => send("POST", "/api/login", { username: "yusuf", password: "guess guess" }));
    const statuses = (await Promise.all(guesses)).map(({ status }) => status);
    assert.ok(statuses.includes(429));
    assert.equal((await send("POST", "/api/login", { username: "yusuf", password: "long password" })).status, 429);
});
