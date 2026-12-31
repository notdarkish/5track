// The sky of the login page: the same one as the homepage, but a whole day passes in two minutes, from Fajr to Isha.
// It doesn't need the prayer times. This gives sky.js what it takes from the other scripts on the homepage.
const PRAYERS = ["fajr", "dhuhr", "asr", "maghrib", "isha"]; // Same as in script.js
const mix = (a, b, amount) => a + (b - a) * amount;          // Same as in figure.js
const city = readSkyCity();

// The stars are the ones above the city saved by city.js, or above Montreal
function readSkyCity() {
    try {
        const { latitude, longitude } = JSON.parse(localStorage.getItem("city"));
        if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
            return { latitude, longitude };
        }
    } catch {
        // Nothing was saved
    }
    return { latitude: 45.5017, longitude: -73.5673 };
}

// The scripts after this one are ready when the page is
document.addEventListener("DOMContentLoaded", updateSky);

// For each image, not each second like on the homepage: the day is so fast that the moon would move in jumps
function updateSky() {
    showSky(null, Date.now()); // In sky.js
    requestAnimationFrame(updateSky);
}
