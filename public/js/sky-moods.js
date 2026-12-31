// The sky of each prayer, used by sky.js.
// A sky is made of a few moments: "at" goes from 0, when the prayer starts, to 1, when the next one does.
// What a moment doesn't say stays as in the moment before, and the first one starts from BASE_SKY.
//
// The sun      sunAround and sunHeight, in degrees: 0 is straight ahead, and on the horizon. sunSize, sunPower, sunGlow
// The air      airSun: how high the sun is for the colors of the sky. Lower than the sun we see, so they are stronger
//              dust: how hazy the air is. tint: red, green and blue
// Round clouds cover: how many. clear: no clouds nearer than this. low, high: where they start and stop, in km
//              scale: small numbers make big clouds. bright: how much light they catch
// Thin clouds  wisps: how many. shine: how much light they catch. pink: how pink. gap: how much they open around the sun
// Their light  cloudSun: the height of the sun for the clouds, which still see it when we don't. below: lights them from below
// The place    mist, haze (far and near), lamps, spotlights (on the mosques), daylight, waves, deep (color of the water), birds
// The night    night, stars, moon
// The photo    exposure, glow, rays, purity, saturation, contrast. pan: where narrow screens look, from left to right
//              aim: 1 to have the sun between two columns of the page on wide screens
const BASE_SKY = {
    sunAround: 0, sunHeight: 0, sunSize: 0.06, sunPower: 0, sunGlow: 0.05, sunAir: 1,
    airSun: 0, dust: 0.7, tint: [1, 1, 1],
    cover: 0, clear: 20, low: 1.3, high: 7.5, scale: 0.05, bright: 1,
    wisps: 0, shine: 1, pink: 0, gap: 0, cloudSun: 0, below: 0,
    mist: 0, haze: [0.5, 0.08], lamps: 0, spotlights: 0, daylight: 0, waves: 1, deep: [0.05, 0.2, 0.25], birds: 0,
    night: 0, stars: 0, moon: 0,
    exposure: 10, glow: 0.05, rays: 0, purity: 1.2, saturation: 1.25, contrast: 1.3, pan: 0.3, aim: 1
};

const SKIES = {
    // Cool and quiet: blue, then pink, then a golden sun in the mist
    fajr: [
        {
            at: 0, sunAround: -16.4, sunHeight: -5, sunSize: 0.066, sunPower: 0.03, airSun: -7, dust: 0.3, tint: [0.85, 0.95, 1.25],
            wisps: 0.4, shine: 0.07, pink: 1, gap: 0.6, cloudSun: -3, below: 0.1,
            mist: 0.6, haze: [0.55, 0.1], lamps: 0.7, spotlights: 0.5, waves: 0.4, deep: [0.1, 0.2, 0.28],
            night: 0.3, stars: 0.6, exposure: 420, purity: 1.25, saturation: 1.2, contrast: 1.4, pan: -0.33
        },
        { at: 0.13, sunHeight: -3, airSun: -4, shine: 0.25, cloudSun: -2.2, mist: 0.85, lamps: 0.3, spotlights: 0.15, birds: 0.4, night: 0.1, stars: 0, exposure: 230, saturation: 1.3, contrast: 1.3 },
        { at: 0.22, sunHeight: 0.5, sunPower: 0.14, airSun: -2.2, tint: [0.95, 0.96, 1.2], shine: 0.7, cloudSun: -1.7, lamps: 0, spotlights: 0, birds: 1, night: 0, exposure: 140, purity: 1.3, saturation: 1.35, contrast: 1.25 }, // Sunrise
        { at: 0.4, sunHeight: 5, sunPower: 0.22, sunAir: 1.3, airSun: -1.7, shine: 1, cloudSun: -1.4, exposure: 115 },
        { at: 0.65, sunHeight: 7.5, sunSize: 0.06, sunPower: 0.9, sunAir: 2.2, airSun: 0.6, tint: [0.92, 0.98, 1.18], pink: 0.75, cloudSun: -0.4, mist: 0.7, exposure: 46 },
        { at: 0.8, sunAround: -18, sunHeight: 12, sunSize: 0.052, sunPower: 7, sunAir: 5, airSun: 4.5, tint: [0.95, 1, 1.1], pink: 0.35, cloudSun: 3, mist: 0.35, haze: [0.5, 0.1], daylight: 0.03, exposure: 16 },
        {
            at: 1, sunAround: -34, aim: 0, sunHeight: 27, sunSize: 0.045, sunPower: 24, sunGlow: 0.04, sunAir: 22, airSun: 22, dust: 0.5, tint: [1, 1, 1],
            cover: 0.5, bright: 1.6, wisps: 0.28, pink: 0, gap: 0.5, cloudSun: 22, mist: 0, haze: [0.45, 0.08], daylight: 0.12, waves: 0.8, deep: [0.05, 0.3, 0.34],
            exposure: 11, glow: 0.04, purity: 1.2, saturation: 1.25
        }
    ],
    // Bright blue, with big white clouds
    dhuhr: [
        {
            at: 0, sunAround: -20, sunHeight: 52, sunSize: 0.045, sunPower: 30, sunAir: 52, airSun: 52, dust: 0.4,
            cover: 0.62, bright: 1.7, wisps: 0.22, cloudSun: 52,
            haze: [0.45, 0.08], daylight: 0.13, deep: [0.05, 0.32, 0.36], birds: 0.7,
            exposure: 11, glow: 0.03, purity: 1.15, saturation: 1.2, contrast: 1.28, aim: 0
        },
        { at: 1, sunAround: 50, sunHeight: 36, sunAir: 34, airSun: 34, cloudSun: 34 }
    ],
    // The sun comes down and turns to gold
    asr: [
        {
            at: 0, sunAround: 58, sunHeight: 30, sunSize: 0.045, sunPower: 25, sunGlow: 0.04, sunAir: 24, airSun: 24, dust: 0.8,
            cover: 0.6, bright: 1.6, wisps: 0.3, gap: 0.5, cloudSun: 24,
            daylight: 0.12, deep: [0.05, 0.26, 0.28], birds: 0.8, exposure: 11, contrast: 1.28, aim: 0
        },
        { at: 0.45, sunAround: 40, sunHeight: 20, sunPower: 22, sunAir: 12, airSun: 12, dust: 1.2, tint: [1.04, 1, 0.95], cloudSun: 12, daylight: 0.09, exposure: 12 },
        { at: 0.78, sunAround: 20, sunHeight: 12, sunSize: 0.055, sunPower: 9, sunAir: 5, airSun: 4.5, dust: 1.3, tint: [1.08, 1, 0.92], wisps: 0.5, cloudSun: 4, haze: [0.6, 0.08], daylight: 0.03, exposure: 13, rays: 0.02 }, // Golden hour
        { at: 1, sunAround: 12, sunHeight: 6.8, sunSize: 0.072, sunPower: 1.6, sunAir: 2.2, airSun: 1.2, dust: 0.9, tint: [1.03, 1, 0.98], cover: 0.42, clear: 26, wisps: 0.8, cloudSun: 0.6, haze: [0.6, 0.05], daylight: 0, exposure: 19, contrast: 1.38, pan: 0.25, aim: 1 }
    ],
    // The sun sets behind the minarets, then the clouds burn until the night
    maghrib: [
        {
            at: 0, sunAround: 12, sunHeight: 5.6, sunSize: 0.075, sunPower: 0.5, sunAir: 1.3, airSun: -1.2, dust: 0.9,
            wisps: 1, gap: 0.8, cloudSun: -1.7, below: 0.12,
            haze: [0.6, 0.04], waves: 0.8, deep: [0.1, 0.09, 0.16], birds: 1,
            exposure: 44, rays: 0.035, purity: 1.25, saturation: 1.3, contrast: 1.42, pan: 0.25
        },
        { at: 0.45, sunHeight: 0.8, sunPower: 0.25, sunAir: 0.9, airSun: -2.4, cloudSun: -2.1, lamps: 0.2, exposure: 85 },
        { at: 0.62, sunHeight: -3.5, airSun: -4, pink: 0.12, cloudSun: -2.5, lamps: 0.6, spotlights: 0.3, birds: 0.5, exposure: 140, rays: 0 },
        { at: 0.8, sunHeight: -6, airSun: -6.5, wisps: 0.7, shine: 0.45, pink: 0.45, cloudSun: -2.95, lamps: 0.8, spotlights: 0.6, birds: 0, night: 0.4, stars: 0.5, exposure: 160 },
        { at: 1, sunHeight: -10, airSun: -11, wisps: 0.25, shine: 0.15, pink: 0.8, cloudSun: -3.5, lamps: 0.9, spotlights: 0.8, waves: 0.6, night: 0.9, stars: 1, exposure: 55 }
    ],
    // Really dark: only the stars, the moon and the lights of the city
    isha: [
        {
            at: 0, sunAround: 12, sunHeight: -20, sunGlow: 0, airSun: -18, wisps: 0.05, cloudSun: -10,
            haze: [0.3, 0.04], lamps: 0.9, spotlights: 0.8, waves: 0.6, deep: [0.05, 0.07, 0.12],
            night: 1, stars: 1, moon: 1, exposure: 26, saturation: 1.15, contrast: 1.35
        }
    ]
};
