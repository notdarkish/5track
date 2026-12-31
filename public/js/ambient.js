// Only the sky, a big clock and the next prayer. The page turns into this when nobody touches it for a while,
// or with the button next to the clock. Any movement brings the page back.
const IDLE_TIME = 2 * 60 * 1000;
const STILL_TIME = 1000; // After a click on the button, the mouse still moves a little

const ambient = document.querySelector("#ambient");
const ambientButton = document.querySelector("#ambient-button");
const ambientTime = document.querySelector("#ambient-time");
let ambientStart = null; // When it was shown, null when it isn't
let lastAction = performance.now();

function setAmbient(isShown) {
    ambientStart = isShown ? performance.now() : null;
    lastAction = performance.now();
    document.body.classList.toggle("is-ambient", isShown);
}

// Called by script.js every second
function updateAmbient(now) {
    const next = getNextPrayer(now); // In script.js
    const [time, half] = shortFormat.format(now).split(/\s/);
    ambientTime.firstChild.data = time;
    ambientTime.lastElementChild.textContent = half;
    document.querySelector("#ambient-date").textContent = dateFormat.format(now);
    document.querySelector("#ambient-next").textContent = next
        ? `${document.querySelector(`label[for="${PRAYERS[next.index]}"]`).textContent} at ${timeFormat.format(next.time)}, in ${formatCountdown(next.time - now)}`
        : "";

    const isIdle = performance.now() - lastAction > IDLE_TIME;
    if (isIdle && ambientStart === null && !document.hidden && !document.querySelector("dialog[open]")) {
        setAmbient(true);
    }
}

function handleAction(event) {
    const isMouse = event.type === "pointermove";
    if (isMouse && (event.pointerType !== "mouse" || !(event.movementX || event.movementY))) {
        return; // Browsers also send this when the page moves under the mouse
    }
    lastAction = performance.now();
    if (ambientStart === null || event.repeat || (isMouse && lastAction - ambientStart < STILL_TIME)) {
        return;
    }
    if (event.type === "keydown" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault(); // This key only brings the page back
    }
    if (event.type !== "pointerdown") { // A tap waits for the click, or it would also press what is under it
        setAmbient(false);
    }
}

for (const type of ["pointermove", "pointerdown", "wheel", "keydown"]) {
    window.addEventListener(type, handleAction, { passive: type !== "keydown" });
}
document.addEventListener("visibilitychange", () => lastAction = performance.now());
ambient.addEventListener("click", () => setAmbient(false));
ambientButton.addEventListener("click", () => setAmbient(true));
