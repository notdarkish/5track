// Shows who is logged in, and keeps the page and the server in sync.
// Without an account, calendar.js and qada.js keep saving in the browser.
//
// When logged in, the browser keeps a copy of the account, so the page also works offline.
// Every change goes in a list first, and leaves it once the server has saved it.
const ACCOUNT_KEY = "account";
const CHANGES_KEY = "unsavedChanges"; // [{ id, username, path, body }]
const RETRY_CHANGES = 30 * 1000;

const loginLink = document.querySelector("#login-link");
const accountInfo = document.querySelector("#account-info");
const accountName = document.querySelector("#account-name");
const accountMessage = document.querySelector("#account-message");

function readChanges() {
    return readSaved(CHANGES_KEY, []); // In calendar.js
}

function writeChanges(changes) {
    localStorage.setItem(CHANGES_KEY, JSON.stringify(changes));
}

function callServer(path, method = "GET", body) {
    return fetch(path, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body && JSON.stringify(body),
        keepalive: method === "PUT", // Finishes even if the page is closed
        signal: AbortSignal.timeout(10000)
    });
}

// Returns null when logged out
async function loadAccount() {
    const response = await callServer("/api/me");
    if (response.status === 401) {
        return null;
    }
    if (!response.ok) {
        throw new Error(`Server answered with status ${response.status}`);
    }
    return response.json();
}

function showAccount() {
    accountInfo.hidden = !account;
    loginLink.hidden = Boolean(account);
    accountName.textContent = account?.username ?? "";
    accountName.title = account ? `${account.username}, account options` : "";
}

function useAccount(newAccount) {
    if (JSON.stringify(newAccount) === JSON.stringify(account)) {
        return; // Nothing to redraw, so animations aren't cut
    }
    account = newAccount; // In calendar.js
    localStorage.setItem(ACCOUNT_KEY, JSON.stringify(account));
    showAccount();
    showSavedPrayers();
    showSavedQada(); // In qada.js
    useCity(account.city); // In city.js, does nothing if the account has no city yet
}

function showSaveError(error) {
    console.error("Could not reach the server:", error);
    const isOffline = !navigator.onLine || error.name === "TypeError" || error.name === "TimeoutError";
    if (account) {
        accountMessage.textContent = `${isOffline ? "You're offline" : "The server has a problem"}. `
            + "Your changes are kept on this device and will be saved later.";
    } else {
        accountMessage.textContent = `${isOffline ? "You're offline" : "Accounts are unavailable"}. `
            + "Prayers are saved in this browser only.";
    }
}

// Sends the changes in order. Only one tab does it at a time, so an old change can't arrive after a new one
function sendChanges() {
    return navigator.locks.request("unsaved changes", async () => {
        let wasRefused = false;
        let change;
        while ((change = readChanges()[0])) {
            const response = await callServer(change.path, "PUT", change.body);
            if (response.status === 401) {
                location.href = "/login"; // The session expired. The changes stay in the list until the next login
                throw new Error("The session expired");
            }
            if (response.status >= 500) {
                throw new Error(`Server answered with status ${response.status}`);
            }
            wasRefused ||= !response.ok;
            writeChanges(readChanges().filter(({ id }) => id !== change.id));
        }
        return wasRefused;
    });
}

// Called by calendar.js and qada.js, after changing the account object
async function saveChange(path, body) {
    const id = crypto.randomUUID().slice(0, 8);
    localStorage.setItem(ACCOUNT_KEY, JSON.stringify(account));
    // The server uses the id to not count the same change twice
    writeChanges([...readChanges(), { id, username: account.username, path, body: { ...body, id } }]);
    try {
        if (await sendChanges()) {
            await refreshAccount(); // Shows what the server really has
        }
        accountMessage.textContent = "";
    } catch (error) {
        showSaveError(error);
    }
}

// Sends what is waiting, then shows what was changed on other devices
async function refreshAccount() {
    let latest = await loadAccount();
    if (!latest) {
        if (account) {
            localStorage.removeItem(ACCOUNT_KEY);
            location.href = "/login"; // The session expired
        }
        return;
    }
    // Changes made with another account can't go in this one
    const changes = readChanges();
    const mine = changes.filter(({ username }) => username === latest.username);
    if (mine.length < changes.length) {
        writeChanges(mine);
    }
    if (mine.length > 0) {
        await sendChanges();
        latest = await loadAccount();
    }
    // A change made while loading isn't in this answer
    if (latest && (!account || readChanges().length === 0)) {
        useAccount(latest);
    }
}

async function tryRefresh() {
    try {
        await refreshAccount();
        accountMessage.textContent = "";
    } catch (error) {
        showSaveError(error);
    }
}

// Called by city.js when another city is chosen, which needs the internet anyway
async function saveCity(newCity) {
    const response = await callServer("/api/city", "PUT", newCity);
    if (response.status === 401) {
        location.href = "/login"; // The session expired
    }
    if (!response.ok) {
        throw new Error(`Server answered with status ${response.status}`);
    }
    account.city = newCity;
    localStorage.setItem(ACCOUNT_KEY, JSON.stringify(account));
}

async function startAccount() {
    const saved = readSaved(ACCOUNT_KEY, null);
    if (saved) {
        useAccount(saved); // Shown right away, even offline
        await tryRefresh();
        return;
    }
    // Wait to know where to save before accepting changes
    const controls = [...checkboxes, qadaButton, excusedButton];
    controls.forEach(control => control.disabled = true);
    await tryRefresh();
    showAccount();
    controls.forEach(control => control.disabled = false);
}

document.querySelector("#logout-button").addEventListener("click", async () => {
    try {
        await sendChanges();
        const response = await callServer("/api/logout", "POST");
        if (!response.ok) {
            throw new Error(`Server answered with status ${response.status}`);
        }
        localStorage.removeItem(ACCOUNT_KEY); // Nothing of the account stays on this device
        localStorage.removeItem(CHANGES_KEY);
        location.reload();
    } catch {
        accountMessage.textContent = "Could not log out. Check your connection and try again.";
    }
});

// The account window: makes a new recovery code
const accountDialog = document.querySelector("#account-dialog");
const recoveryForm = document.querySelector("#recovery-form");
const recoveryError = document.querySelector("#recovery-error");
const recoveryResult = document.querySelector("#recovery-result");

accountName.addEventListener("click", () => {
    recoveryForm.reset();
    recoveryForm.hidden = false;
    recoveryResult.hidden = true;
    recoveryError.textContent = "";
    accountDialog.showModal();
});
document.querySelector("#account-close").addEventListener("click", () => accountDialog.close());

recoveryForm.addEventListener("submit", async event => {
    event.preventDefault();
    const button = recoveryForm.querySelector("button");
    recoveryError.textContent = "";
    button.disabled = true;
    try {
        const response = await callServer("/api/recovery-code", "POST", { password: recoveryForm.elements.password.value });
        const { error, recoveryCode } = await response.json();
        if (response.ok) {
            recoveryForm.hidden = true;
            showRecoveryCode(recoveryResult, recoveryCode); // In recovery.js
        } else {
            recoveryError.textContent = error;
        }
    } catch {
        recoveryError.textContent = "Could not reach the server. Check your connection and try again.";
    } finally {
        button.disabled = false;
    }
});

// Coming back to the page, or to the internet, brings everything up to date
document.addEventListener("visibilitychange", () => {
    if (!document.hidden && account) {
        tryRefresh();
    }
});
window.addEventListener("online", tryRefresh);
// Firefox doesn't say that the internet is back to a page that was opened without it, so this also looks from time to time
setInterval(() => {
    if (accountMessage.textContent || (account && readChanges().length > 0)) {
        tryRefresh();
    }
}, RETRY_CHANGES);

// Another tab changed something, logged out or logged in
window.addEventListener("storage", event => {
    if (event.key !== ACCOUNT_KEY) {
        return;
    }
    const saved = readSaved(ACCOUNT_KEY, null);
    if (account && saved?.username === account.username) {
        useAccount(saved);
    } else {
        location.reload();
    }
});

startAccount();
