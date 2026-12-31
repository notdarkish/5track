// The animated background: each prayer has its own sky, drawn by style.css.
// To preview one, add it to the address, for example http://localhost:3000/?sky=maghrib
const sky = document.querySelector("#sky");
const previewedSky = new URLSearchParams(window.location.search).get("sky");

// Called by script.js every second. The current prayer is the last one whose time has come
function showSky(times, now) {
    let prayer = previewedSky;
    if (!PRAYERS.includes(prayer)) {
        if (!times) {
            return; // Keeps the sky as it is while the times load
        }
        // Before Fajr, it is still the night of Isha
        prayer = PRAYERS[times.findLastIndex(time => time <= now)] ?? "isha";
    }
    if (sky.dataset.prayer !== prayer) {
        sky.dataset.prayer = prayer;
    }
}
