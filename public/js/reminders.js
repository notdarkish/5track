// One reminder about prayer per day, the same for everyone on that day.
// The APIs can't filter by topic reliably, so this list picks verses and hadiths that are about prayer.
// The texts come from Al Quran Cloud (Saheeh International) and the hadith-api project (Sahih al-Bukhari).
const REMINDERS = [
    "quran 4:103", "bukhari 528", "quran 2:45", "quran 20:14", "bukhari 756",
    "quran 19:59-60", "quran 29:45", "bukhari 645", "quran 2:238", "quran 14:40",
    "bukhari 597", "quran 107:4-5", "quran 2:153", "bukhari 723", "quran 11:114",
    "quran 24:37", "bukhari 552", "quran 23:1-2", "quran 31:17", "bukhari 636",
    "quran 63:9", "quran 2:277", "bukhari 1130", "quran 20:132", "quran 7:170",
    "bukhari 751", "quran 22:77", "quran 17:78", "bukhari 580", "quran 87:14-15",
    "quran 2:43", "bukhari 662", "quran 24:56", "quran 35:29", "bukhari 8",
    "quran 98:5", "quran 2:110", "bukhari 651", "quran 14:31"
];

// Shown instead when an API doesn't answer
const BACKUP_REMINDERS = [
    { text: "But there came after them successors who neglected prayer and pursued desires; so they are going to meet evil.", source: "Quran 19:59" },
    { text: "Except those who repent, believe and do righteousness; for those will enter Paradise and will not be wronged at all.", source: "Quran 19:60" },
    { text: "So woe to those who pray [but] who are heedless of their prayer.", source: "Quran 107:4-5" },
    { text: "Indeed, prayer has been decreed upon the believers a decree of specified times.", source: "Quran 4:103" },
    { text: "Maintain with care the [obligatory] prayers and [in particular] the middle prayer and stand before Allah, devoutly obedient.", source: "Quran 2:238" },
    { text: "O you who have believed, let not your wealth and your children divert you from remembrance of Allah. And whoever does that - then those are the losers.", source: "Quran 63:9" },
    { text: "Between man and polytheism and unbelief is the abandonment of salat.", source: "Sahih Muslim 82" },
    { text: "Whoever misses the Asr prayer (intentionally) then it is as if he lost his family and property.", source: "Sahih al-Bukhari 552" },
    { text: "Whoever leaves the Asr prayer, all his (good) deeds will be annulled.", source: "Sahih al-Bukhari 553" },
    { text: "If anyone forgets a prayer he should pray that prayer when he remembers it. There is no expiation except to pray the same.", source: "Sahih al-Bukhari 597" },
    { text: "If there was a river at the door of anyone of you and he took a bath in it five times a day would you notice any dirt on him? [...] That is the example of the five prayers with which Allah blots out (annuls) evil deeds.", source: "Sahih al-Bukhari 528" }
];

const reminderText = document.querySelector("#reminder-text");
const reminderSource = document.querySelector("#reminder-source");
let reminderDay = null;

async function fetchJson(url) {
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) {
        throw new Error(`API answered with status ${response.status}`);
    }
    return response.json();
}

async function fetchVerses(reference) {
    const [surah, verses] = reference.split(":");
    const [first, last = first] = verses.split("-").map(Number);
    const numbers = Array.from({ length: last - first + 1 }, (_, index) => first + index);
    const answers = await Promise.all(numbers.map(number =>
        fetchJson(`https://api.alquran.cloud/v1/ayah/${surah}:${number}/en.sahih`)));
    const text = answers.map(({ data }) => data.text.trim()).join(" ");
    return { text: text.replace(/\s*[-,]$/, ""), source: `Quran ${reference}` }; // Some verses end mid-sentence
}

async function fetchHadith(number) {
    const { hadiths } = await fetchJson(`https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions/eng-bukhari/${number}.json`);
    let text = hadiths[0].text.trim().replaceAll("`", "'").replace(/^(Narrated [^:]+):\s*/, "$1: ");
    // This API leaves out the end of the last sentence
    if (!/[.?!]"?$/.test(text)) {
        text += ".";
    }
    if (text.split('"').length % 2 === 0) {
        text += '"';
    }
    return { text, source: `Sahih al-Bukhari ${number}` };
}

// Called by calendar.js when a new day starts
async function showReminder(day) {
    if (day === reminderDay) {
        return;
    }
    reminderDay = day;
    const dayNumber = Date.parse(`${day}T00:00:00Z`) / (24 * 60 * 60 * 1000);
    const [collection, reference] = REMINDERS[dayNumber % REMINDERS.length].split(" ");

    let reminder;
    try {
        reminder = await (collection === "quran" ? fetchVerses(reference) : fetchHadith(reference));
    } catch (error) {
        console.error("Could not load the reminder:", error);
        reminder = BACKUP_REMINDERS[dayNumber % BACKUP_REMINDERS.length];
    }
    if (day === reminderDay) { // The day may have changed while loading
        reminderText.textContent = reminder.text;
        reminderSource.textContent = reminder.source;
    }
}
