// The prayers to make up (qada): one counter per prayer, changed only by the user.
// Saved in the browser, or in the account when logged in. Looks like: { fajr: 12, asr: 3 }
const QADA_KEY = "qada";
const MAX_QADA = 99999;

const qadaDialog = document.querySelector("#qada-dialog");
const qadaButton = document.querySelector("#qada-button");
const qadaTotal = document.querySelector("#qada-total");
const qadaRows = [...document.querySelectorAll("#qada-list li")];

// The counters shown on the page
function readQada() {
    return account ? account.qada : readSaved(QADA_KEY, {}); // In calendar.js
}

// Keeps whole numbers between 0 and the maximum
function limitQada(count) {
    return Math.min(MAX_QADA, Math.max(0, Math.trunc(count) || 0));
}

function showQada() {
    const counts = readQada();
    let total = 0;
    for (const row of qadaRows) {
        const count = limitQada(counts[row.dataset.prayer]);
        total += count;
        row.querySelector("input").value = count;
        row.querySelector(".qada-less").disabled = count === 0;
        row.querySelector(".qada-more").disabled = count === MAX_QADA;
    }
    qadaTotal.textContent = total;
}

// Called by account.js when the counters come from the server
function showSavedQada() {
    // Don't replace a number while it is being typed
    if (!document.activeElement.matches("#qada-list input")) {
        showQada();
    }
}

// The update is { change: -1 } for the buttons, or { count: 12 } for a typed number.
// Sending the change lets two devices count at the same time.
function updateQada(prayer, update) {
    const counts = readQada();
    counts[prayer] = limitQada(update.count ?? limitQada(counts[prayer]) + update.change);
    if (account) {
        saveChange(`/api/qada/${prayer}`, update); // In account.js
    } else {
        localStorage.setItem(QADA_KEY, JSON.stringify(counts));
    }
    showQada();
}

for (const row of qadaRows) {
    const { prayer } = row.dataset;
    const input = row.querySelector("input");
    row.querySelector(".qada-less").addEventListener("click", () => updateQada(prayer, { change: -1 }));
    row.querySelector(".qada-more").addEventListener("click", () => updateQada(prayer, { change: 1 }));
    input.addEventListener("focus", () => input.select());
    input.addEventListener("change", () => updateQada(prayer, { count: limitQada(Number(input.value)) }));
}

qadaButton.addEventListener("click", () => qadaDialog.showModal());
document.querySelector("#qada-close").addEventListener("click", () => qadaDialog.close());
showQada();
