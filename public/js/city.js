// The city used for the prayer times and the clock, and the window to change it.
// It is saved in the browser, and also in the account when logged in.
const CITY_KEY = "city";
const DEFAULT_CITY = { name: "Montreal, Canada", latitude: 45.5017, longitude: -73.5673, timeZone: "America/Toronto" };

const cityDialog = document.querySelector("#city-dialog");
const cityForm = document.querySelector("#city-form");
const cityResults = document.querySelector("#city-results");
const cityStatus = document.querySelector("#city-status");
const cityButton = document.querySelector("#city-button");

let city = readSavedCity();
let lastSearch = 0;

function isValidCity(value) {
    try {
        new Intl.DateTimeFormat("en-US", { timeZone: value.timeZone });
        return Boolean(value.timeZone) && typeof value.name === "string"
            && Number.isFinite(value.latitude) && Number.isFinite(value.longitude);
    } catch {
        return false;
    }
}

function readSavedCity() {
    try {
        const saved = JSON.parse(localStorage.getItem(CITY_KEY));
        return isValidCity(saved) ? saved : DEFAULT_CITY;
    } catch {
        return DEFAULT_CITY;
    }
}

function showCityName() {
    cityButton.textContent = city.name;
    cityButton.setAttribute("aria-label", `${city.name}, change city`);
}

// Also called by account.js with the city saved in the account
function useCity(newCity) {
    if (!isValidCity(newCity) || JSON.stringify(newCity) === JSON.stringify(city)) {
        return;
    }
    city = newCity;
    localStorage.setItem(CITY_KEY, JSON.stringify(city));
    showCityName();
    changeCity(); // In script.js
}

async function chooseCity(newCity) {
    try {
        if (isUsingAccount()) {
            await saveCity(newCity); // In account.js
        }
        useCity(newCity);
        cityDialog.close();
    } catch (error) {
        console.error("Could not save the city:", error);
        cityStatus.textContent = "Could not save the city. Try again.";
    }
}

function createResult(result) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "city-result";
    button.textContent = [result.name, result.admin1, result.country].filter(Boolean).join(", ");
    button.addEventListener("click", () => chooseCity({
        name: [result.name, result.country].filter(Boolean).join(", "),
        latitude: result.latitude,
        longitude: result.longitude,
        timeZone: result.timezone
    }));

    const item = document.createElement("li");
    item.append(button);
    return item;
}

async function searchCity(event) {
    event.preventDefault();
    const search = ++lastSearch;
    cityResults.replaceChildren();
    cityStatus.textContent = "Searching...";

    try {
        const name = encodeURIComponent(cityForm.elements["city-name"].value.trim());
        const response = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${name}&count=6&language=en&format=json`);
        if (!response.ok) {
            throw new Error(`API answered with status ${response.status}`);
        }
        const { results = [] } = await response.json();
        if (search !== lastSearch) {
            return; // A newer search has started
        }
        const cities = results.filter(result => result.timezone);
        cityStatus.textContent = cities.length > 0 ? "Choose your city:" : "No city found. Check the spelling.";
        cityResults.replaceChildren(...cities.map(createResult));
    } catch (error) {
        console.error("Could not search the city:", error);
        if (search === lastSearch) {
            cityStatus.textContent = "Could not search. Check your connection and try again.";
        }
    }
}

cityButton.addEventListener("click", () => {
    lastSearch++;
    cityForm.reset();
    cityResults.replaceChildren();
    cityStatus.textContent = "";
    cityDialog.showModal();
});
document.querySelector("#city-close").addEventListener("click", () => cityDialog.close());
cityForm.addEventListener("submit", searchCity);
showCityName();
