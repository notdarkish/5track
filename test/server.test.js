const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { test, before, after } = require("node:test");
const { createApp, openDatabase } = require("../server.js");

let server;
let url;

before(async () => {
    server = createApp(openDatabase(":memory:")).listen(0, "127.0.0.1");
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

test("upgrades a database made before cities existed", () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "5track-"));
    const file = path.join(folder, "old.db");
    const old = new DatabaseSync(file);
    old.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, password_hash TEXT NOT NULL)");
    old.exec("INSERT INTO users (username, password_hash) VALUES ('old', 'x')");
    old.close();

    const db = openDatabase(file);
    assert.deepEqual({ ...db.prepare("SELECT username, city FROM users").get() }, { username: "old", city: null });
    db.close();
    openDatabase(file).close(); // Opening it again is fine
    fs.rmSync(folder, { recursive: true });
});

test("log out ends the session on the server", async () => {
    const { cookie } = await send("POST", "/api/signup", { username: "leaving", password: "long password" });
    assert.equal((await send("POST", "/api/logout", null, cookie)).status, 204);
    assert.equal((await send("GET", "/api/me", null, cookie)).status, 401);
});

test("private files are not served", async () => {
    assert.equal((await send("GET", "/")).status, 200);
    for (const path of ["/server.js", "/package.json", "/data/5track.db", "/js/../server.js", "/js/%2e%2e/server.js", "/.git/config"]) {
        assert.notEqual((await send("GET", path)).status, 200, path);
    }
});

test("blocks password guessing", async () => {
    const guesses = Array.from({ length: 12 }, () => send("POST", "/api/login", { username: "yusuf", password: "guess guess" }));
    const statuses = (await Promise.all(guesses)).map(({ status }) => status);
    assert.ok(statuses.includes(429));
    assert.equal((await send("POST", "/api/login", { username: "yusuf", password: "long password" })).status, 429);
});
