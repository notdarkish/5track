// The prayers to make up (qada): one counter per prayer, changed only by the user.
// Saved in the browser, or in the account when logged in. Looks like: { fajr: 12, asr: 3 }
const QADA_KEY = "qada";
const MAX_QADA = 99999;

const qadaDialog = document.querySelector("#qada-dialog");
const qadaButton = document.querySelector("#qada-button");
const qadaTotal = document.querySelector("#qada-total");
const qadaMessage = document.querySelector("#qada-message");
const qadaRows = [...document.querySelectorAll("#qada-list li")];

let qadaCounts = readLocalQada(); // What the page shows
let confirmedQada = null; // What the server has saved, when logged in
let pendingQada = 0;
let lastQadaSave = Promise.resolve();

function readLocalQada() {
    try {
        return JSON.parse(localStorage.getItem(QADA_KEY)) || {};
    } catch {
        return {};
    }
}

// Keeps whole numbers between 0 and the maximum
function limitQada(count) {
    return Math.min(MAX_QADA, Math.max(0, Math.trunc(count) || 0));
}

function showQada() {
    let total = 0;
    for (const row of qadaRows) {
        const count = limitQada(qadaCounts[row.dataset.prayer]);
        total += count;
        row.querySelector("input").value = count;
        row.querySelector(".qada-less").disabled = count === 0;
        row.querySelector(".qada-more").disabled = count === MAX_QADA;
    }
    qadaTotal.textContent = total;
}

// Called by account.js with the counters saved in the account
function useAccountQada(counts) {
    if (pendingQada > 0) {
        return;
    }
    confirmedQada = counts;
    qadaCounts = { ...counts };
    // Don't replace a number while it is being typed
    if (!document.activeElement.matches("#qada-list input")) {
        showQada();
    }
}

// The update is { change: -1 } for the buttons, or { count: 12 } for a typed number.
// Sending the change lets two devices count at the same time.
function updateQada(prayer, update) {
    const current = limitQada(qadaCounts[prayer]);
    qadaCounts[prayer] = limitQada(update.count ?? current + update.change);
    showQada();

    if (!isUsingAccount()) {
        localStorage.setItem(QADA_KEY, JSON.stringify(qadaCounts));
        return;
    }

    pendingQada++;
    lastQadaSave = lastQadaSave.then(async () => {
        try {
            confirmedQada[prayer] = await saveQada(prayer, update); // In account.js
            qadaMessage.textContent = "";
        } catch (error) {
            console.error("Could not save the counter:", error);
            qadaMessage.textContent = "Could not save. Check your connection and try again.";
        }
        pendingQada--;
        if (pendingQada === 0) {
            qadaCounts = { ...confirmedQada };
            showQada();
        }
    });
}

for (const row of qadaRows) {
    const { prayer } = row.dataset;
    const input = row.querySelector("input");
    row.querySelector(".qada-less").addEventListener("click", () => updateQada(prayer, { change: -1 }));
    row.querySelector(".qada-more").addEventListener("click", () => updateQada(prayer, { change: 1 }));
    input.addEventListener("focus", () => input.select());
    input.addEventListener("change", () => updateQada(prayer, { count: limitQada(Number(input.value)) }));
}

qadaButton.addEventListener("click", () => {
    qadaMessage.textContent = "";
    qadaDialog.showModal();
});
document.querySelector("#qada-close").addEventListener("click", () => qadaDialog.close());
showQada();
