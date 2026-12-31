// Starts the website: the pages in public/, and the accounts API.
// On your computer: "npm start", then open http://localhost:3000
// Online: Vercel serves public/ itself, and runs this file for the API.
const path = require("node:path");
const express = require("express");
const { createAccounts, openDatabase } = require("./accounts.js");

const app = express();
app.disable("x-powered-by");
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
