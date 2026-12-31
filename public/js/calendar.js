// Saves which prayers were completed each day, and colours the calendar with it.
// Days are written as YYYY-MM-DD. Saved data looks like: { "2026-12-30": ["fajr", "asr"] }
const STORAGE_KEY = "completedPrayers";
const EXCUSED_KEY = "excusedDays"; // Days without prayer, that don't end the streak: ["2026-12-31"]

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

// How high the gold is in a day, for each number of prayers. Almost even steps, that never cut the number in the middle
const LEVELS = ["0%", "17%", "34%", "65%", "80%", "100%"];

const editingElement = document.querySelector("#editing-day");
const editingText = document.querySelector("#editing-text");
const excusedButton = document.querySelector("#excused-button");

let today = null;
let selectedDay = null; // The day shown in the prayer list, today unless another one is clicked
let shownMonth = null; // YYYY-MM

// The account when logged in: { username, city, history, excused, qada }, set by account.js.
// Null means everything is saved in the browser
let account = null;

function readSaved(key, fallback) {
    try {
        return JSON.parse(localStorage.getItem(key)) || fallback;
    } catch {
        return fallback;
    }
}

function readHistory() {
    return account ? account.history : readSaved(STORAGE_KEY, {});
}

function readExcused() {
    return account ? account.excused : readSaved(EXCUSED_KEY, []);
}

function savePrayer(day, prayer, completed) {
    const history = readHistory();
    const others = (history[day] || []).filter(name => name !== prayer);
    history[day] = completed ? [...others, prayer] : others;
    if (account) {
        saveChange(`/api/prayers/${day}/${prayer}`, { completed }); // In account.js
    } else {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(history));
    }
}

function saveExcused(day, excused) {
    const others = readExcused().filter(other => other !== day);
    const days = excused ? [...others, day] : others;
    if (account) {
        account.excused = days;
        saveChange(`/api/excused/${day}`, { excused });
    } else {
        localStorage.setItem(EXCUSED_KEY, JSON.stringify(days));
    }
}

function createDay(day, completed, isExcused) {
    const element = document.createElement("button");
    element.type = "button";
    element.className = "day";
    element.dataset.day = day;
    const number = Number(day.slice(-2));
    element.textContent = number;
    element.dataset.number = number; // Written again in dark on the gold, in style.css
    element.style.setProperty("--day-number", number);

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
    } else if (isExcused) {
        element.classList.add("is-excused");
    } else if (completed > 0) {
        element.classList.add("is-partial");
        element.style.setProperty("--filled", LEVELS[completed]);
    }

    // Shown on hover, and read by screen readers
    const summary = `${completed} of ${checkboxes.length} prayers${isExcused ? ", excused" : ""}`;
    element.title = `${summary}, click to edit`;
    element.setAttribute("aria-label", `${number}, ${summary}`);
    return element;
}

function renderCalendar() {
    const history = readHistory();
    const excused = readExcused();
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
        cells.push(createDay(day, (history[day] || []).length, excused.includes(day)));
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

// Counts the days in a row with every prayer completed. Excused days don't count, but don't end it either
function getStreak() {
    const history = readHistory();
    const excused = new Set(readExcused());
    const isComplete = day => (history[day] || []).length === checkboxes.length;

    // Today isn't over yet, so an unfinished today doesn't break the streak
    let day = isComplete(today) ? today : getPreviousDay(today);
    let streak = 0;
    while (isComplete(day) || excused.has(day)) {
        if (isComplete(day)) {
            streak++;
        }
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

// After a change, a new number is filled with gold
function updateStreak() {
    if (renderStreak()) {
        streakText.classList.remove("just-updated");
        void streakText.offsetWidth; // Lets the animation start again if it was still playing
        streakText.classList.add("just-updated");
    }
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
    excusedButton.setAttribute("aria-pressed", readExcused().includes(selectedDay));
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
        const before = (readHistory()[selectedDay] || []).length;
        savePrayer(selectedDay, box.id, box.checked);
        renderCalendar();
        updateStreak();
        box.classList.toggle("just-checked", box.checked); // Plays the animation

        // The gold goes up or down in the calendar, or shines when the day is complete
        const dayElement = calendarElement.querySelector(".is-selected"); // Null when another month is shown
        const completed = checkboxes.filter(checkbox => checkbox.checked).length;
        if (completed === checkboxes.length) {
            dayElement?.classList.add("just-completed");
        } else if (!isStill.matches) { // In sky.js
            dayElement?.animate({ "--filled": [LEVELS[before], LEVELS[completed]] }, { duration: 600, easing: "ease-out" });
        }
    });
    box.addEventListener("animationend", () => box.classList.remove("just-checked"));
}

excusedButton.addEventListener("click", () => {
    const isExcused = excusedButton.getAttribute("aria-pressed") !== "true";
    saveExcused(selectedDay, isExcused);
    excusedButton.setAttribute("aria-pressed", isExcused);
    renderCalendar();
    updateStreak();
});

streakText.addEventListener("animationend", () => streakText.classList.remove("just-updated"));
previousButton.addEventListener("click", () => changeMonth(-1));
nextButton.addEventListener("click", () => changeMonth(1));
document.querySelector("#today-button").addEventListener("click", () => selectDay(today));

// Keeps the page in sync if it is open in two tabs
window.addEventListener("storage", showSavedPrayers);
