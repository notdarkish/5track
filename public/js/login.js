// The login page. The same form is used to log in, to sign up (/login#signup)
// and to choose a new password with a recovery code (/login#reset).
const STORAGE_KEY = "completedPrayers"; // Same as in calendar.js

const MODES = {
    login: { title: "Log in", path: "/api/login", switchText: "No account yet?", switchButton: "Sign up", switchTo: "signup" },
    signup: { title: "Sign up", path: "/api/signup", switchText: "Already have an account?", switchButton: "Log in", switchTo: "login" },
    reset: { title: "New password", path: "/api/reset", switchText: "Remember it now?", switchButton: "Log in", switchTo: "login" }
};

const form = document.querySelector("#login-form");
const passwordInput = document.querySelector("#password");
const errorElement = document.querySelector("#form-error");
const submitButton = document.querySelector("#submit-button");
const recoveryInput = document.querySelector("#recovery-code");
const recoveryResult = document.querySelector("#recovery-result");

function getMode() {
    const mode = location.hash.slice(1);
    return Object.hasOwn(MODES, mode) ? mode : "login";
}

function readLocalHistory() {
    try {
        return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
    } catch {
        return {};
    }
}

// Reads what city.js, qada.js and calendar.js saved
function readLocal(key) {
    try {
        return JSON.parse(localStorage.getItem(key));
    } catch {
        return null;
    }
}

function showMode() {
    const mode = getMode();
    const { title, switchText, switchButton } = MODES[mode];
    const isNewPassword = mode !== "login";
    const hasLocalPrayers = Object.values(readLocalHistory()).some(prayers => prayers.length > 0)
        || Object.values(readLocal("qada") ?? {}).some(count => count > 0)
        || (readLocal("excusedDays") ?? []).length > 0;

    document.title = `${title} - 5Track`;
    document.querySelector("#form-title").textContent = title;
    submitButton.textContent = mode === "reset" ? "Save new password" : title;
    document.querySelector("#switch-text").textContent = switchText;
    document.querySelector("#switch-button").textContent = switchButton;
    document.querySelector("#forgot-link").hidden = mode !== "login";
    document.querySelector("#recovery-field").hidden = mode !== "reset";
    recoveryInput.required = mode === "reset";
    document.querySelector("#password-label").textContent = mode === "reset" ? "New password" : "Password";
    document.querySelector("#password-hint").hidden = !isNewPassword;
    document.querySelector("#import-hint").hidden = mode !== "signup" || !hasLocalPrayers;
    passwordInput.autocomplete = isNewPassword ? "new-password" : "current-password";
    passwordInput.minLength = isNewPassword ? 8 : 0;
    errorElement.textContent = "";
}

// What this browser kept from another account, after its session expired, doesn't belong to this one
function forgetOtherAccounts(username) {
    const changes = readLocal("unsavedChanges") ?? [];
    localStorage.setItem("unsavedChanges", JSON.stringify(changes.filter(change => change.username === username)));
    localStorage.removeItem("account");
}

async function submitForm(event) {
    event.preventDefault();
    const mode = getMode();
    const body = { username: form.username.value.trim(), password: form.password.value };
    if (mode === "reset") {
        body.recoveryCode = recoveryInput.value;
    }
    if (mode === "signup") {
        body.history = readLocalHistory();
        body.excused = readLocal("excusedDays");
        body.city = readLocal("city");
        body.qada = readLocal("qada");
    }

    errorElement.textContent = "";
    submitButton.disabled = true;
    try {
        const response = await fetch(MODES[mode].path, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body)
        });
        const { error, username, recoveryCode } = await response.json();
        if (!response.ok) {
            errorElement.textContent = error;
            return;
        }
        forgetOtherAccounts(username);
        if (mode === "signup") {
            localStorage.removeItem(STORAGE_KEY); // Now saved in the account
            localStorage.removeItem("qada");
            localStorage.removeItem("excusedDays");
        }
        if (recoveryCode) {
            form.hidden = true;
            showRecoveryCode(recoveryResult, recoveryCode); // In recovery.js
        } else {
            location.href = "/";
        }
    } catch {
        errorElement.textContent = "Could not reach the server. Check your connection and try again.";
    } finally {
        submitButton.disabled = false;
    }
}

form.addEventListener("submit", submitForm);
document.querySelector("#switch-button").addEventListener("click", () => {
    location.hash = MODES[getMode()].switchTo;
});
window.addEventListener("hashchange", showMode);
showMode();
