// Passwords, recovery codes, and the encryption of what each account saves.
//
// Every account has its own random data key, and its prayers, counters and city are encrypted with it.
// The database never holds that key in the open, only copies of it locked with things it doesn't know:
// the password, the recovery code, and the cookie of each device that is logged in.
// So someone who steals the database can't read what is in the accounts.
const crypto = require("node:crypto");
const { promisify } = require("node:util");

const SCRYPT_OPTIONS = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
const CODE_LETTERS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // Without I, L, O and U, too easy to misread
const CODE_LENGTH = 20; // 100 bits, impossible to guess

// Each hash needs 128 MB of memory, so they run one at a time to not fill the server
let lastHash = Promise.resolve();
function scrypt(password, salt) {
    const hash = lastHash.then(() => promisify(crypto.scrypt)(password, salt, 64, SCRYPT_OPTIONS));
    lastHash = hash.catch(() => {});
    return hash;
}

// The first half is saved to check the password, the second half is never saved and locks the data key
async function splitPassword(password, salt) {
    const result = await scrypt(password, salt);
    return { hash: result.subarray(0, 32), key: result.subarray(32) };
}

// Passwords are never stored, only a salted hash that can't be reversed
async function hashPassword(password) {
    const salt = crypto.randomBytes(16);
    const { hash, key } = await splitPassword(password, salt);
    return { stored: `${salt.toString("hex")}:${hash.toString("hex")}`, key };
}

async function checkPassword(password, stored) {
    const [salt, savedHash] = stored.split(":").map(part => Buffer.from(part, "hex"));
    const { hash, key } = await splitPassword(password, salt);
    return { isCorrect: crypto.timingSafeEqual(savedHash, hash), key };
}

function sha256(text) {
    return crypto.createHash("sha256").update(text).digest("hex");
}

// Turns a long random secret (a session token, a recovery code) into a key, a different one for each use
function deriveKey(secret, use) {
    return Buffer.from(crypto.hkdfSync("sha256", secret, "", `5track ${use}`, 32));
}

function createRecoveryCode() {
    const letters = Array.from({ length: CODE_LENGTH }, () => CODE_LETTERS[crypto.randomInt(CODE_LETTERS.length)]);
    return letters.join("").replace(/.{5}(?=.)/g, "$&-"); // XXXXX-XXXXX-XXXXX-XXXXX
}

// Accepts small letters, spaces, and the letters that look like a number
function getRecoveryKey(code) {
    const letters = code.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
    return deriveKey(letters, "recovery code");
}

// The label is not secret, but the text only decrypts with the same one.
// It stops someone who can edit the database from moving a text to another place.
function encrypt(key, text, label) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(Buffer.from(label));
    const encrypted = Buffer.concat([cipher.update(text), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64");
}

// Throws if the key or the label is wrong, or if the text was changed
function decrypt(key, encrypted, label) {
    const bytes = Buffer.from(encrypted, "base64");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12), { authTagLength: 16 });
    decipher.setAAD(Buffer.from(label));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
}

function createDataKey() {
    return crypto.randomBytes(32);
}

function lockDataKey(dataKey, key) {
    return encrypt(key, dataKey, "data key");
}

function unlockDataKey(locked, key) {
    return decrypt(key, locked, "data key");
}

// Finds a record without saying in the database which day or counter it is
function getRecordId(dataKey, name) {
    return crypto.createHmac("sha256", deriveKey(dataKey, "record names")).update(name).digest("base64");
}

module.exports = {
    checkPassword, createDataKey, createRecoveryCode, decrypt, deriveKey, encrypt,
    getRecordId, getRecoveryKey, hashPassword, lockDataKey, sha256, unlockDataKey
};
