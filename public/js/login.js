// The login page. The same form is used to log in and to sign up (/login#signup).
const STORAGE_KEY = "completedPrayers"; // Same as in calendar.js

const form = document.querySelector("#login-form");
const passwordInput = document.querySelector("#password");
const errorElement = document.querySelector("#form-error");
const submitButton = document.querySelector("#submit-button");

function isSignup() {
    return location.hash === "#signup";
}

function readLocalHistory() {
    try {
        return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
    } catch {
        return {};
    }
}

// Reads what city.js and qada.js saved
function readLocal(key) {
    try {
        return JSON.parse(localStorage.getItem(key));
    } catch {
        return null;
    }
}

function showMode() {
    const signup = isSignup();
    const title = signup ? "Sign up" : "Log in";
    const hasLocalPrayers = Object.values(readLocalHistory()).some(prayers => prayers.length > 0)
        || Object.values(readLocal("qada") ?? {}).some(count => count > 0);

    document.title = `${title} - 5Track`;
    document.querySelector("#form-title").textContent = title;
    submitButton.textContent = title;
    document.querySelector("#switch-text").textContent = signup ? "Already have an account?" : "No account yet?";
    document.querySelector("#switch-button").textContent = signup ? "Log in" : "Sign up";
    document.querySelector("#password-hint").hidden = !signup;
    document.querySelector("#import-hint").hidden = !signup || !hasLocalPrayers;
    passwordInput.autocomplete = signup ? "new-password" : "current-password";
    passwordInput.minLength = signup ? 8 : 0;
    errorElement.textContent = "";
}

async function submitForm(event) {
    event.preventDefault();
    const signup = isSignup();
    const body = { username: form.username.value.trim(), password: form.password.value };
    if (signup) {
        body.history = readLocalHistory();
        body.city = readLocal("city");
        body.qada = readLocal("qada");
    }

    errorElement.textContent = "";
    submitButton.disabled = true;
    try {
        const response = await fetch(signup ? "/api/signup" : "/api/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body)
        });
        if (!response.ok) {
            const { error } = await response.json();
            errorElement.textContent = error;
            return;
        }
        if (signup) {
            localStorage.removeItem(STORAGE_KEY); // Now saved in the account
            localStorage.removeItem("qada");
        }
        location.href = "/";
    } catch {
        errorElement.textContent = "Could not reach the server. Is it running?";
    } finally {
        submitButton.disabled = false;
    }
}

form.addEventListener("submit", submitForm);
document.querySelector("#switch-button").addEventListener("click", () => {
    location.hash = isSignup() ? "login" : "signup";
});
window.addEventListener("hashchange", showMode);
showMode();
