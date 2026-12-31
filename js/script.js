const TIME_ZONE = "America/Toronto"; // Montreal's time zone
const PRAYERS = ["Fajr", "Dhuhr", "Asr", "Maghrib", "Isha"];
const RETRY_DELAY = 60 * 1000;

const dateElement = document.querySelector("#current-date");
const clockElement = document.querySelector("#current-time");

const dateFormat = new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric"
});

const clockFormat = new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit"
});

let currentDay = null;
let loadedDay = null; // The day the displayed prayer times belong to
let lastAttempt = 0;

// Today's date in Montreal, as DD-MM-YYYY (the format the API expects)
function getMontrealDay(now) {
    return new Intl.DateTimeFormat("en-GB", {
        timeZone: TIME_ZONE,
        day: "2-digit",
        month: "2-digit",
        year: "numeric"
    }).format(now).replaceAll("/", "-");
}

// "14:01" becomes "02:01 PM"
function to12Hour(time) {
    const [hours, minutes] = time.split(":");
    const period = hours >= 12 ? "PM" : "AM";
    const hour = String(hours % 12 || 12).padStart(2, "0");
    return `${hour}:${minutes} ${period}`;
}

function showPrayerTimes(timings) {
    for (const prayer of PRAYERS) {
        const element = document.querySelector(`#${prayer.toLowerCase()}-time`);
        element.textContent = timings ? to12Hour(timings[prayer]) : "--:--";
        element.dateTime = timings ? timings[prayer] : "";
    }
}

async function loadPrayerTimes(day) {
    // method=2 is ISNA, the usual calculation method in North America
    const url = `https://api.aladhan.com/v1/timings/${day}?latitude=45.5017&longitude=-73.5673&method=2&timezonestring=${TIME_ZONE}`;

    try {
        const response = await fetch(url);
        if (!response.ok) {
            throw new Error(`API answered with status ${response.status}`);
        }
        const { data } = await response.json();
        showPrayerTimes(data.timings);
        loadedDay = day;
    } catch (error) {
        console.error("Could not load the prayer times:", error);
        showPrayerTimes(null); // Better no time than a wrong one
    }
}

function update() {
    const now = new Date();
    dateElement.textContent = dateFormat.format(now);
    clockElement.textContent = clockFormat.format(now);
    clockElement.dateTime = now.toISOString();

    const day = getMontrealDay(now);
    if (day !== currentDay) {
        currentDay = day;
        startDay(day.split("-").reverse().join("-")); // In calendar.js, uses YYYY-MM-DD
    }

    // Runs on page load, after midnight, and again every minute if the API failed
    if (day !== loadedDay && now - lastAttempt >= RETRY_DELAY) {
        lastAttempt = now.getTime();
        loadPrayerTimes(day);
    }
}

update();
setInterval(update, 1000);
