// Shows who is logged in, and loads their prayers from the server.
// Without an account, calendar.js keeps saving in the browser.
const loginLink = document.querySelector("#login-link");
const accountInfo = document.querySelector("#account-info");
const accountName = document.querySelector("#account-name");
const accountMessage = document.querySelector("#account-message");

async function loadAccount() {
    const response = await fetch("/api/me");
    if (response.status === 401) {
        return null;
    }
    if (!response.ok) {
        throw new Error(`Server answered with status ${response.status}`);
    }
    return response.json();
}

async function showAccount() {
    // Wait to know where to save before accepting changes
    checkboxes.forEach(box => box.disabled = true);
    qadaButton.disabled = true;
    try {
        const account = await loadAccount();
        if (account) {
            accountName.textContent = account.username;
            accountName.title = account.username;
            useAccountHistory(account.history);
            useAccountQada(account.qada); // In qada.js
            useCity(account.city); // In city.js, does nothing if the account has no city yet
        }
        accountInfo.hidden = !account;
        loginLink.hidden = Boolean(account);
    } catch (error) {
        console.error("Could not load the account:", error);
        loginLink.hidden = false;
        accountMessage.textContent = "Accounts are unavailable. Prayers are saved in this browser only.";
    } finally {
        checkboxes.forEach(box => box.disabled = false);
        qadaButton.disabled = false;
    }
}

// Called by calendar.js when a prayer is checked or unchecked
async function savePrayer(day, prayer, completed) {
    const response = await fetch(`/api/prayers/${day}/${prayer}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ completed }),
        keepalive: true // Finishes even if the page is closed
    });
    if (response.status === 401) {
        location.href = "/login"; // The session expired
    }
    if (!response.ok) {
        throw new Error(`Server answered with status ${response.status}`);
    }
}

// Called by qada.js when a counter changes, returns the new count
async function saveQada(prayer, update) {
    const response = await fetch(`/api/qada/${prayer}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(update),
        keepalive: true
    });
    if (response.status === 401) {
        location.href = "/login"; // The session expired
    }
    if (!response.ok) {
        throw new Error(`Server answered with status ${response.status}`);
    }
    return (await response.json()).count;
}

// Called by city.js when another city is chosen
async function saveCity(newCity) {
    const response = await fetch("/api/city", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newCity)
    });
    if (response.status === 401) {
        location.href = "/login"; // The session expired
    }
    if (!response.ok) {
        throw new Error(`Server answered with status ${response.status}`);
    }
}

document.querySelector("#logout-button").addEventListener("click", async () => {
    try {
        const response = await fetch("/api/logout", { method: "POST" });
        if (!response.ok) {
            throw new Error(`Server answered with status ${response.status}`);
        }
        location.reload();
    } catch {
        accountMessage.textContent = "Could not log out. Try again.";
    }
});

// Coming back to the page shows what was checked on another device
document.addEventListener("visibilitychange", async () => {
    if (document.hidden || !isUsingAccount() || pendingSaves > 0) {
        return;
    }
    try {
        const account = await loadAccount();
        if (!account || account.username !== accountName.textContent) {
            location.reload(); // Logged out, or changed account, in another tab
        } else if (pendingSaves === 0) {
            useAccountHistory(account.history);
            useAccountQada(account.qada); // In qada.js
            useCity(account.city);
        }
    } catch (error) {
        console.error("Could not refresh the prayers:", error);
    }
});

showAccount();
