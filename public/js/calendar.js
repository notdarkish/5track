// Saves which prayers were completed each day, and colours the calendar with it.
// Days are written as YYYY-MM-DD. Saved data looks like: { "2026-12-30": ["fajr", "asr"] }
const STORAGE_KEY = "completedPrayers";

const checkboxes = [...document.querySelectorAll('input[type="checkbox"]')];
const calendarElement = document.querySelector("#calendar");
const monthElement = document.querySelector("#calendar-month");
const previousButton = document.querySelector("#previous-month");
const nextButton = document.querySelector("#next-month");

const streakText = document.querySelector("#streak-text");

// Days in a row needed to unlock each streak design
const STREAK_STAGES = [
    { stage: 5, days: 365 },
    { stage: 4, days: 100 },
    { stage: 3, days: 30 },
    { stage: 2, days: 7 },
    { stage: 1, days: 0 }
];

const editingElement = document.querySelector("#editing-day");
const editingText = document.querySelector("#editing-text");

let today = null;
let selectedDay = null; // The day shown in the prayer list, today unless another one is clicked
let shownMonth = null; // YYYY-MM

// Only used when logged in, null means the prayers are saved in the browser
let accountHistory = null; // What the page shows
let confirmedHistory = null; // What the server has saved
let pendingSaves = 0;
let lastSave = Promise.resolve();

function isUsingAccount() {
    return accountHistory !== null;
}

// Called by account.js once the account is loaded
function useAccountHistory(history) {
    accountHistory = history;
    confirmedHistory = structuredClone(history);
    showSavedPrayers();
}

function readHistory() {
    if (isUsingAccount()) {
        return accountHistory;
    }
    try {
        return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
    } catch {
        return {};
    }
}

function setPrayer(history, day, prayer, completed) {
    const others = (history[day] || []).filter(name => name !== prayer);
    history[day] = completed ? [...others, prayer] : others;
}

// Sends the change to the server, one at a time so they arrive in order
function saveToAccount(day, prayer, completed) {
    setPrayer(accountHistory, day, prayer, completed);
    pendingSaves++;
    lastSave = lastSave.then(async () => {
        try {
            await savePrayer(day, prayer, completed); // In account.js
            setPrayer(confirmedHistory, day, prayer, completed);
            setPrayer(accountHistory, day, prayer, completed);
            accountMessage.textContent = "";
        } catch (error) {
            console.error("Could not save the prayer:", error);
            accountHistory[day] = [...(confirmedHistory[day] || [])];
            accountMessage.textContent = "Could not save. Check your connection and try again.";
        }
        pendingSaves--;
        if (pendingSaves === 0) {
            const shown = checkboxes.filter(box => box.checked).map(box => box.id);
            const saved = accountHistory[selectedDay] || [];
            // Redraw only after a failed save, so animations aren't cut
            if (shown.length !== saved.length || shown.some(id => !saved.includes(id))) {
                showSavedPrayers();
            }
        }
    });
}

function saveSelectedDay() {
    const history = readHistory();
    history[selectedDay] = checkboxes.filter(box => box.checked).map(box => box.id);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(history));
}

function createDay(day, completed) {
    const element = document.createElement("button");
    element.type = "button";
    element.className = "day";
    element.dataset.day = day;
    element.textContent = Number(day.slice(-2));
    element.style.setProperty("--day-number", Number(day.slice(-2)));

    if (day === today) {
        element.classList.add("is-today");
        element.setAttribute("aria-current", "date");
    }

    if (day > today) {
        element.classList.add("is-future");
        element.disabled = true;
        return element;
    }

    element.classList.toggle("is-selected", day === selectedDay);
    element.setAttribute("aria-pressed", day === selectedDay);
    element.addEventListener("click", () => selectDay(day));

    if (completed === checkboxes.length) {
        element.classList.add("is-complete");
    } else if (completed > 0) {
        element.classList.add("is-partial");
    }

    // Shown on hover, and read by screen readers
    const summary = `${completed} of ${checkboxes.length} prayers`;
    element.title = `${summary}, click to edit`;
    const hiddenText = document.createElement("span");
    hiddenText.className = "is-sr-only";
    hiddenText.textContent = `, ${summary}`;
    element.append(hiddenText);
    return element;
}

function renderCalendar() {
    const history = readHistory();
    const [year, month] = shownMonth.split("-").map(Number);
    const firstDay = new Date(year, month - 1, 1);
    const numberOfDays = new Date(year, month, 0).getDate();

    monthElement.textContent = firstDay.toLocaleDateString("en-US", { month: "long", year: "numeric" });
    nextButton.disabled = shownMonth >= today.slice(0, 7);

    const cells = ["S", "M", "T", "W", "T", "F", "S"].map(letter => {
        const weekday = document.createElement("span");
        weekday.className = "weekday";
        weekday.textContent = letter;
        return weekday;
    });

    for (let number = 1; number <= numberOfDays; number++) {
        const day = `${shownMonth}-${String(number).padStart(2, "0")}`;
        cells.push(createDay(day, (history[day] || []).length));
    }

    // Place the 1st under the right weekday, the other days follow
    cells[7].style.gridColumnStart = firstDay.getDay() + 1;
    calendarElement.replaceChildren(...cells);
}

function getPreviousDay(day) {
    const date = new Date(`${day}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() - 1);
    return date.toISOString().slice(0, 10);
}

// Counts the days in a row with every prayer completed
function getStreak() {
    const history = readHistory();
    const isComplete = day => (history[day] || []).length === checkboxes.length;

    // Today isn't over yet, so an unfinished today doesn't break the streak
    let day = isComplete(today) ? today : getPreviousDay(today);
    let streak = 0;
    while (isComplete(day)) {
        streak++;
        day = getPreviousDay(day);
    }
    return streak;
}

function renderStreak() {
    const streak = getStreak();
    const { stage } = STREAK_STAGES.find(({ days }) => streak >= days);
    figure.dataset.stage = stage; // In figure.js, style.css shows the parts of each stage
    const text = `Current streak: ${streak} ${streak === 1 ? "day" : "days"}`;
    const hasChanged = streakText.textContent !== text;
    streakText.textContent = text;
    return hasChanged;
}

function changeMonth(offset) {
    const [year, month] = shownMonth.split("-").map(Number);
    const date = new Date(year, month - 1 + offset, 1);
    shownMonth = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    renderCalendar();
}

function showSavedPrayers() {
    const completed = readHistory()[selectedDay] || [];
    for (const box of checkboxes) {
        box.checked = completed.includes(box.id);
    }
    renderCalendar();
    renderStreak();
}

// Shows the prayers of a day in the list, so they can be checked or corrected
function selectDay(day) {
    selectedDay = day;
    shownMonth = day.slice(0, 7);
    editingElement.hidden = day === today;
    editingText.textContent = day === today ? "" : new Date(`${day}T00:00:00Z`)
        .toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" });
    showSavedPrayers();
    update(); // In script.js, shows the prayer times of that day

    // The calendar was redrawn, so give the keyboard focus back to the day
    calendarElement.querySelector(".is-selected").focus({ preventScroll: true });
    // On phones the list is above the calendar, out of view
    if (day !== today && window.matchMedia("(max-width: 768px)").matches) {
        editingElement.scrollIntoView({ block: "start" });
    }
}

// Called by script.js on page load, when a new day starts and when the city changes
function startDay(day) {
    today = day;
    selectedDay = day;
    shownMonth = day.slice(0, 7);
    editingElement.hidden = true;
    showSavedPrayers();
    showReminder(day); // In reminders.js
}

for (const box of checkboxes) {
    box.addEventListener("change", () => {
        if (isUsingAccount()) {
            saveToAccount(selectedDay, box.id, box.checked);
        } else {
            saveSelectedDay();
        }
        renderCalendar();
        if (renderStreak()) {
            streakText.classList.remove("just-updated");
            void streakText.offsetWidth; // Lets the animation start again if it was still playing
            streakText.classList.add("just-updated");
        }
        box.classList.toggle("just-checked", box.checked); // Plays the animation

        if (box.checked && checkboxes.every(checkbox => checkbox.checked)) {
            calendarElement.querySelector(".is-selected")?.classList.add("just-completed");
        }
    });
    box.addEventListener("animationend", () => box.classList.remove("just-checked"));
}

streakText.addEventListener("animationend", () => streakText.classList.remove("just-updated"));
previousButton.addEventListener("click", () => changeMonth(-1));
nextButton.addEventListener("click", () => changeMonth(1));
document.querySelector("#today-button").addEventListener("click", () => selectDay(today));

// Keeps the page in sync if it is open in two tabs
window.addEventListener("storage", showSavedPrayers);
