// Shows a recovery code, on the login page and in the account window. The server never shows it again.
function showRecoveryCode(element, code) {
    const copyButton = element.querySelector(".copy-button");
    element.querySelector(".recovery-code").textContent = code;
    copyButton.textContent = "Copy";
    copyButton.onclick = async () => {
        try {
            await navigator.clipboard.writeText(code);
            copyButton.textContent = "Copied";
        } catch {
            copyButton.textContent = "Select it and copy it by hand";
        }
    };
    element.hidden = false;
    element.querySelector("h2").focus(); // So screen readers read it
}
