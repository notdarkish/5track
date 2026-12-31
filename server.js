// Starts the website: the pages in public/, and the accounts API.
// On your computer: "npm start", then open http://localhost:3000
// Online: Vercel serves public/ itself, and runs this file for the API.
const path = require("node:path");
const express = require("express");
const { createAccounts, openDatabase } = require("./accounts.js");

const app = express();
app.disable("x-powered-by");
if (!process.env.VERCEL) {
    // The security headers that Vercel adds online, so both work the same. They only allow the scripts of this
    // website and the services it uses: a new service has to be added there
    const [{ headers }] = require("./vercel.json").headers;
    app.use((req, res, next) => {
        headers.forEach(({ key, value }) => res.set(key, value));
        next();
    });
}
app.use(express.static(path.join(__dirname, "public"), { extensions: ["html"] })); // /login opens login.html
app.use("/api", createAccounts(openDatabase()));

if (require.main === module) {
    const port = process.env.PORT ?? 3000;
    const host = process.env.HOST ?? "127.0.0.1"; // Only this computer, unless changed
    app.listen(port, host, error => {
        if (error) {
            throw error;
        }
        console.log(`5Track is running on http://localhost:${port}`);
    });
}

module.exports = app;
