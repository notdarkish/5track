// The clock, the prayer times and the next prayer. Days are written as YYYY-MM-DD.
const PRAYERS = ["fajr", "dhuhr", "asr", "maghrib", "isha"];
const RETRY_DELAY = 60 * 1000;

const dateElement = document.querySelector("#current-date");
const clockElement = document.querySelector("#current-time");

let dateFormat;
let clockFormat;
let timeFormat;
let dayFormat;
let currentDay = null;
let prayerTimes = new Map(); // day -> { times, lastAttempt }, times is null until loaded

// The formats depend on the city's time zone
function createFormats() {
    const { timeZone } = city; // In city.js
    dateFormat = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "long", year: "numeric", month: "long", day: "numeric" });
    clockFormat = new Intl.DateTimeFormat("en-US", { timeZone, hour: "2-digit", minute: "2-digit", second: "2-digit" });
    timeFormat = new Intl.DateTimeFormat("en-US", { timeZone, hour: "2-digit", minute: "2-digit" });
    dayFormat = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
}

// The city's date, as YYYY-MM-DD
function getCityDay(now) {
    const parts = Object.fromEntries(dayFormat.formatToParts(now).map(({ type, value }) => [type, value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
}

function getNextDay(day) {
    const date = new Date(`${day}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + 1);
    return date.toISOString().slice(0, 10);
}

async function loadPrayerTimes(day, entry) {
    // Without a calculation method, the API uses the one of the closest authority (ISNA in North America)
    const apiDay = day.split("-").reverse().join("-");
    const url = `https://api.aladhan.com/v1/timings/${apiDay}?latitude=${city.latitude}&longitude=${city.longitude}`
        + `&timezonestring=${encodeURIComponent(city.timeZone)}&iso8601=true`;

    try {
        const response = await fetch(url);
        if (!response.ok) {
            throw new Error(`API answered with status ${response.status}`);
        }
        const { data } = await response.json();
        const { Fajr, Dhuhr, Asr, Maghrib, Isha } = data.timings;
        entry.times = [Fajr, Dhuhr, Asr, Maghrib, Isha].map(time => new Date(time));
        update();
    } catch (error) {
        console.error("Could not load the prayer times:", error);
    }
}

// Returns null while the times load, and tries again every minute if the API failed
function getPrayerTimes(day, now) {
    let entry = prayerTimes.get(day);
    if (!entry) {
        entry = { times: null, lastAttempt: 0 };
        prayerTimes.set(day, entry);
    }
    if (!entry.times && now - entry.lastAttempt >= RETRY_DELAY) {
        entry.lastAttempt = now.getTime();
        loadPrayerTimes(day, entry);
    }
    return entry.times;
}

function getNextPrayer(now) {
    const todayTimes = getPrayerTimes(currentDay, now);
    if (!todayTimes) {
        return null;
    }
    const index = todayTimes.findIndex(time => time > now);
    if (index !== -1) {
        return { index, time: todayTimes[index], isTomorrow: false };
    }
    // After Isha, the next prayer is tomorrow's Fajr
    const tomorrowTimes = getPrayerTimes(getNextDay(currentDay), now);
    return tomorrowTimes && { index: 0, time: tomorrowTimes[0], isTomorrow: true };
}

function formatCountdown(milliseconds) {
    const minutes = Math.ceil(milliseconds / 60000);
    const hours = Math.floor(minutes / 60);
    return hours > 0 ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}

function showPrayerTimes(now) {
    const times = getPrayerTimes(selectedDay, now); // In calendar.js
    const next = selectedDay === currentDay ? getNextPrayer(now) : null;

    PRAYERS.forEach((prayer, index) => {
        const timeElement = document.querySelector(`#${prayer}-time`);
        timeElement.textContent = times ? timeFormat.format(times[index]) : "--:--";
        timeElement.dateTime = times ? times[index].toISOString() : "";

        const isNext = next?.index === index;
        timeElement.closest("li").classList.toggle("is-next", isNext);
        document.querySelector(`#${prayer}-countdown`).textContent = isNext
            ? `${next.isTomorrow ? "Tomorrow, in" : "In"} ${formatCountdown(next.time - now)}`
            : "";
    });
}

function update() {
    const now = new Date();
    dateElement.textContent = dateFormat.format(now);
    clockElement.textContent = clockFormat.format(now);
    clockElement.dateTime = now.toISOString();

    const day = getCityDay(now);
    if (day !== currentDay) {
        currentDay = day;
        startDay(day); // In calendar.js
    }
    showPrayerTimes(now);
    showSky(getPrayerTimes(currentDay, now), now); // In sky.js
}

// Called by city.js, everything depends on the city
function changeCity() {
    prayerTimes = new Map();
    currentDay = null;
    createFormats();
    update();
}

// Runs right when the second changes, so the clock never skips one
function tick() {
    update();
    setTimeout(tick, 1000 - Date.now() % 1000);
}

changeCity();
tick();
