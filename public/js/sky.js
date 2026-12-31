// Paints a living sky behind the page: the sun, the clouds, the water and the real stars follow the current prayer.
// sky-moods.js has the sky of each prayer, sky-city.js draws the city, and sky-shaders.js has the programs that paint.
// To preview a sky, add it to the address: /?sky=maghrib, /?sky=maghrib:0.9 for the end of its time,
// or /?sky=day for a whole day in two minutes. The login page always shows that day, with data-sky in login.html.
const sky = document.querySelector("#sky");
const skyCanvas = document.querySelector("#sky-canvas");
const isStill = window.matchMedia("(prefers-reduced-motion: reduce)");
const [previewedSky, previewedProgress = 0.4] = (new URLSearchParams(window.location.search).get("sky") ?? sky.dataset.sky ?? "").split(":");
const PREVIEWED_DAY = { fajr: 35, dhuhr: 10, asr: 20, maghrib: 40, isha: 15 }; // In seconds
const DAY = 24 * 60 * 60 * 1000;

// When the page opens, the sky starts at an earlier time and catches up in a few seconds:
// every visit begins with a sunrise, clouds that fly by, a sunset or the first stars
const OPENINGS = { fajr: 0.1, dhuhr: 1, asr: 2, maghrib: 3, isha: 3.75 };
const OPENING_TIME = 9; // In seconds
const WIND = 0.045; // In km per second. Much faster than a real wind, to see the clouds move

// What time it is for the sky: 0 when Fajr starts, 1 for Dhuhr, 1.5 in the middle of it, and 5 when the night ends
let skyTime = null;

function getPreviewedDay() {
    if (isStill.matches) {
        return ["maghrib", 0.3]; // One beautiful moment, for people who don't want animations
    }
    let seconds = performance.now() / 1000 % 120;
    for (const [prayer, duration] of Object.entries(PREVIEWED_DAY)) {
        if (seconds < duration) {
            return [prayer, seconds / duration];
        }
        seconds -= duration;
    }
}

// The current prayer, and how much of its time has passed, from 0 to 1. Returns null while the times load
function getCurrentSky(times, now) {
    if (previewedSky === "day") {
        return getPreviewedDay();
    }
    if (PRAYERS.includes(previewedSky)) {
        return [previewedSky, Number(previewedProgress) || 0];
    }
    if (!times) {
        return null;
    }
    // The current prayer is the last one whose time has come. Before Fajr, it is still the night of yesterday's Isha
    const index = times.findLastIndex(time => time <= now);
    const start = times[index] ?? times[4] - DAY, end = times[index + 1] ?? Number(times[0]) + DAY;
    return [PRAYERS[index] ?? "isha", (now - start) / (end - start)];
}

// Called by script.js every second
function showSky(times, now) {
    const current = getCurrentSky(times, now);
    if (!current) {
        return; // Keeps the sky as it is
    }
    const [prayer, progress] = current;
    skyTime = PRAYERS.indexOf(prayer) + Math.min(Math.max(progress, 0), 0.999);
    if (document.body.dataset.prayer !== prayer) {
        document.body.dataset.prayer = prayer; // For the colors in style.css
        document.querySelector("meta[name=theme-color]").content = getComputedStyle(document.body).backgroundColor;
    }
}

const blend = (a, b, amount) => Array.isArray(a) ? a.map((value, i) => mix(value, b[i], amount)) : mix(a, b, amount);
const blendSkies = (a, b, amount) => Object.fromEntries(Object.keys(BASE_SKY).map(key => [key, blend(a[key], b[key], amount)]));

// All the settings of the sky at a time: a blend of the moment before and the moment after
function getSky(time) {
    const moments = SKIES[PRAYERS[Math.floor(time)]], progress = time % 1;
    let before = { ...BASE_SKY, ...moments[0] }, after = before;
    for (const moment of moments) {
        before = after;
        after = { ...after, ...moment };
        if (after.at >= progress) {
            break;
        }
    }
    const length = after.at - before.at;
    const mood = blendSkies(before, after, length > 0 ? Math.min((progress - before.at) / length, 1) : 0);
    return { ...mood, pan: getPan(mood) };
}

// Where the camera looks, from left to right. On wide screens, the low sun shines between two columns of the page.
// On narrow ones, the city doesn't fit, so sky-moods.js says which part to look at
function getPan({ sunAround, aim, pan }) {
    const { clientWidth, clientHeight } = skyCanvas;
    if (clientWidth <= 768) {
        return pan;
    }
    const sunX = Math.tan(sunAround * Math.PI / 180);
    return aim * (sunX - Math.sign(sunX) * clientWidth / clientHeight / 6);
}

// How the stars turn above a place, from their own directions to the screen: right, up and forward
function getStarTurn(date, latitude, longitude) {
    const days = date / DAY - 10957.5; // Since January 1st, 2000 at noon
    const turn = (280.46061837 + 360.98564736629 * days + longitude) * Math.PI / 180, tilt = latitude * Math.PI / 180;
    const side = latitude >= 0 ? -1 : 1; // The sun passes in the south for the north of the world, and in the north for the south
    return [
        [-Math.sin(turn), Math.cos(turn), 0].map(value => value * side),
        [Math.cos(turn) * Math.cos(tilt), Math.sin(turn) * Math.cos(tilt), Math.sin(tilt)],
        [-Math.cos(turn) * Math.sin(tilt), -Math.sin(turn) * Math.sin(tilt), Math.cos(tilt)].map(value => value * side)
    ];
}

// Where the sun is, seen from the moon. This gives the moon its shape of tonight
function getMoonLight(date, latitude) {
    const age = ((date / DAY - 10962.76) / 29.530588853 % 1) * 2 * Math.PI; // Since the new moon of January 6th, 2000
    const light = [Math.sin(age) * (latitude >= 0 ? 0.9 : -0.9), 0.35 * Math.abs(Math.sin(age)), -Math.cos(age)];
    return light.map(value => value / Math.hypot(...light));
}

// The birds that circle around the minarets, as triangles: two wings with two parts each, and a tail
const FLOCK = Array.from({ length: 26 }, () => ({
    circle: 0.03 + 0.12 * Math.random(), start: Math.random() * 6.3, speed: 0.1 + 0.08 * Math.random(), height: Math.random() * 0.12,
    size: 0.0045 + 0.0045 * Math.random(), beat: 7 + 3 * Math.random(), pace: Math.random() * 10
}));

function getBirds(time, x, y, amount) {
    return new Float32Array(FLOCK.slice(0, Math.round(FLOCK.length * amount)).flatMap(bird => {
        const angle = bird.start + time * bird.speed, size = bird.size * (1 - 0.35 * Math.sin(angle)), bank = 0.35 * Math.cos(angle);
        const birdX = x + Math.cos(angle) * bird.circle * 1.5 + Math.sin(time * 0.05 + bird.pace) * 0.03;
        const birdY = y + bird.height + Math.sin(angle) * bird.circle * 0.35 + Math.sin(time * 0.13 + bird.pace * 3) * 0.012;
        const isGliding = Math.sin(time * 0.7 + bird.pace * 5) > 0.25, flap = isGliding ? 0.12 : Math.sin(time * bird.beat + bird.pace);
        const wide = 0.45 + 0.55 * Math.abs(Math.sin(angle)); // Seen from the side, the wings look shorter
        const points = [];
        for (const side of [-1, 1]) {
            const front = [side * 0.48 * wide, 0.3 * flap + 0.19], back = [side * 0.48 * wide, 0.3 * flap + 0.07];
            const tip = [side * 1.05 * wide, 0.3 * flap - 0.1 + 0.42 * Math.max(flap, -0.3)];
            points.push([0, 0.1], [0, -0.08], back, [0, 0.1], back, front, front, back, tip);
        }
        const way = Math.sin(angle) > 0 ? -1 : 1;
        points.push([-0.26 * way, 0.03], [0.3 * way, 0.05], [0, -0.13]);
        return points.flatMap(([a, b]) => [birdX + (a * Math.cos(bank) - b * Math.sin(bank)) * size, birdY + (a * Math.sin(bank) + b * Math.cos(bank)) * size]);
    }));
}

// All the stars: 8 numbers for each one. Its direction and brightness, then its color and how it twinkles
function getStars() {
    const stars = [];
    function add(longitude, latitude, magnitude, warmth) {
        const amount = Math.min(Math.max((warmth + 0.3) / 1.9, 0), 1); // Hot stars are blue, cold ones are orange
        const color = amount < 0.35 ? blend([0.62, 0.75, 1.12], [1, 1, 1.12], amount / 0.35) : blend([1, 1, 1.1], [1, 0.68, 0.42], (amount - 0.35) / 0.65);
        stars.push(Math.cos(latitude) * Math.cos(longitude), Math.cos(latitude) * Math.sin(longitude), Math.sin(latitude), 10 ** (-0.25 * (magnitude - 1)), ...color, Math.random());
    }
    const data = new DataView(Uint8Array.from(atob(STARS), letter => letter.charCodeAt(0)).buffer);
    for (let i = 0; i < data.byteLength; i += 6) {
        add(data.getUint16(i, true) / 65536 * 2 * Math.PI, (data.getUint16(i + 2, true) / 65535 - 0.5) * Math.PI, data.getUint8(i + 4) / 32 - 1.6, data.getUint8(i + 5) / 100 - 0.4);
    }
    // The ones too faint for the catalogue, invented, with more of them along the Milky Way
    for (let i = 0; i < 45000; i++) {
        const latitude = Math.asin(Math.random() * 2 - 1), longitude = Math.random() * 2 * Math.PI;
        const fromMilkyWay = Math.cos(latitude) * (Math.cos(longitude) * -0.8677 + Math.sin(longitude) * -0.1981) + Math.sin(latitude) * 0.456;
        if (Math.random() < 0.25 + 0.75 * Math.exp(-28 * fromMilkyWay ** 2)) {
            add(longitude, latitude, 5.2 + 2.8 * Math.random() ** 0.4, Math.random() * 1.4);
        }
    }
    return new Float32Array(stars);
}

const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
let starts = 0; // How many times the sky was started. When it starts again, the one before has to stop

async function startSky() {
    const thisStart = ++starts;
    const gl = skyCanvas.getContext("webgl2", {
        alpha: false, antialias: false, depth: false, powerPreference: "low-power", failIfMajorPerformanceCaveat: true
    });
    if (!gl || !(gl.getExtension("EXT_color_buffer_float") ?? gl.getExtension("EXT_color_buffer_half_float"))) {
        return; // Old devices keep the colors of style.css
    }

    // ---------- Tools ----------
    function createProgram(...shaders) {
        const program = gl.createProgram();
        shaders.forEach((text, i) => {
            const shader = gl.createShader(i === 0 ? gl.VERTEX_SHADER : gl.FRAGMENT_SHADER);
            gl.shaderSource(shader, text);
            gl.compileShader(shader);
            gl.attachShader(program, shader);
        });
        gl.linkProgram(program);
        return { program, settings: [] };
    }

    // An image that the graphics card paints in, with numbers that can go above white
    function createCanvas(width, height) {
        const texture = gl.createTexture(), frame = gl.createFramebuffer();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, width, height);
        setTexture(gl.TEXTURE_2D, gl.LINEAR, gl.CLAMP_TO_EDGE);
        gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
        return { texture, frame, width, height };
    }

    function setTexture(type, small, edges) {
        gl.texParameteri(type, gl.TEXTURE_MIN_FILTER, small);
        gl.texParameteri(type, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) {
            gl.texParameteri(type, side, edges);
        }
    }

    function createImage(image) {
        const texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
        gl.generateMipmap(gl.TEXTURE_2D);
        setTexture(gl.TEXTURE_2D, gl.LINEAR_MIPMAP_LINEAR, gl.MIRRORED_REPEAT);
        return texture;
    }

    function createPoints(points, sizes) {
        const array = gl.createVertexArray(), buffer = gl.createBuffer(), length = sizes.reduce((sum, size) => sum + size);
        gl.bindVertexArray(array);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW);
        let start = 0;
        sizes.forEach((size, i) => {
            gl.enableVertexAttribArray(i);
            gl.vertexAttribPointer(i, size, gl.FLOAT, false, length * 4, start * 4);
            start += size;
        });
        gl.bindVertexArray(null);
        return { array, buffer, count: points.length / length };
    }

    // Gives a program its settings: numbers, lists of numbers, or images
    function use({ program, settings }, values) {
        gl.useProgram(program);
        let image = 0;
        for (const { name, type, place } of settings) {
            const value = values[name];
            if (type === gl.SAMPLER_2D || type === gl.SAMPLER_3D) {
                gl.activeTexture(gl.TEXTURE0 + image);
                gl.bindTexture(type === gl.SAMPLER_2D ? gl.TEXTURE_2D : gl.TEXTURE_3D, value.texture ?? value);
                gl.uniform1i(place, image++);
            } else if (type === gl.INT) {
                gl.uniform1i(place, value);
            } else if (type === gl.FLOAT_MAT3) {
                gl.uniformMatrix3fv(place, false, value);
            } else {
                gl[`uniform${value.length ?? 1}fv`](place, [value].flat());
            }
        }
    }

    // Fills a canvas, or the page, with a program
    function paint(canvas, program, values) {
        const { frame = null, width, height } = canvas;
        gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
        gl.viewport(0, 0, width, height);
        use(program, { uSize: [width, height], ...values });
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // The same, but the old image stays visible under the new one
    function paintOver(amount, ...details) {
        gl.enable(gl.BLEND);
        gl.blendColor(0, 0, 0, amount);
        gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
        paint(...details);
        gl.disable(gl.BLEND);
    }

    // ---------- What is only made once ----------
    // The programs are compiled in the background, so the page stays smooth
    const programs = {
        noise: createProgram(COVER_VERTEX, NOISE_SHADER),
        sunlight: createProgram(COVER_VERTEX, SUNLIGHT_SHADER),
        bounces: createProgram(COVER_VERTEX, BOUNCES_SHADER),
        clearSky: createProgram(COVER_VERTEX, CLEAR_SKY_SHADER),
        clouds: createProgram(COVER_VERTEX, CLOUDS_SHADER),
        keep: createProgram(COVER_VERTEX, KEEP_SHADER),
        scene: createProgram(COVER_VERTEX, SCENE_SHADER),
        stars: createProgram(STARS_VERTEX, STARS_SHADER),
        birds: createProgram(BIRDS_VERTEX, BIRDS_SHADER),
        water: createProgram(COVER_VERTEX, WATER_SHADER),
        shrink: createProgram(COVER_VERTEX, SHRINK_SHADER),
        grow: createProgram(COVER_VERTEX, GROW_SHADER),
        rays: createProgram(COVER_VERTEX, RAYS_SHADER),
        photo: createProgram(COVER_VERTEX, PHOTO_SHADER)
    };
    const background = gl.getExtension("KHR_parallel_shader_compile");
    for (const { program, settings } of Object.values(programs)) {
        do {
            await nextFrame();
        } while (background && !gl.isContextLost() && !gl.getProgramParameter(program, background.COMPLETION_STATUS_KHR));
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            console.warn("The sky can't be painted:", gl.getProgramInfoLog(program));
            return;
        }
        for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) {
            const { name, type } = gl.getActiveUniform(program, i);
            settings.push({ name, type, place: gl.getUniformLocation(program, name) });
        }
    }

    // The 3D noise of the clouds, a few slices at a time
    async function createNoise(size, isDetail) {
        const texture = gl.createTexture(), frame = gl.createFramebuffer();
        gl.bindTexture(gl.TEXTURE_3D, texture);
        gl.texStorage3D(gl.TEXTURE_3D, Math.log2(size) + 1, gl.RGBA8, size, size, size);
        setTexture(gl.TEXTURE_3D, gl.LINEAR_MIPMAP_LINEAR, gl.REPEAT);
        for (let slice = 0; slice < size; slice++) {
            gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
            gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, texture, 0, slice);
            paint({ frame, width: size, height: size }, programs.noise, { uSize: size, uSlice: slice, uDetail: isDetail ? 1 : 0 });
            if (slice % 8 === 7) {
                await nextFrame();
            }
        }
        gl.deleteFramebuffer(frame);
        gl.bindTexture(gl.TEXTURE_3D, texture);
        gl.generateMipmap(gl.TEXTURE_3D);
        return texture;
    }
    const shapes = await createNoise(128, false), details = await createNoise(64, true);
    const { shapes: cityShapes, relief: cityRelief } = drawCity();
    await nextFrame();
    const cityImage = createImage(cityShapes), reliefImage = createImage(cityRelief), boatImage = createImage(drawBoat());
    const citySize = [2.5, 2.5 * cityShapes.height / cityShapes.width];
    const stars = createPoints(getStars(), [4, 4]), birds = createPoints(new Float32Array(2), [2]);
    const sunlight = createCanvas(256, 64), bounces = createCanvas(32, 32), clearSky = createCanvas(192, 108);

    // ---------- What changes ----------
    let current = null, canvases = null, maxPixels = 1e6;
    let time = 0, images = 0, wind = 0, boat = -0.2, meteor = null, lastAir = "";

    // The canvases follow the size of the window, with fewer pixels if the device is slow
    function resize() {
        const { clientWidth, clientHeight } = skyCanvas;
        const scale = Math.min(window.devicePixelRatio, 2, Math.sqrt(maxPixels / (clientWidth * clientHeight)));
        const width = Math.max(Math.round(clientWidth * scale), 2), height = Math.max(Math.round(clientHeight * scale), 2);
        if (canvases && skyCanvas.width === width && skyCanvas.height === height) {
            return;
        }
        for (const { texture, frame } of canvases ? Object.values(canvases).flat() : []) {
            gl.deleteTexture(texture);
            gl.deleteFramebuffer(frame);
        }
        skyCanvas.width = width;
        skyCanvas.height = height;
        const cloudScale = Math.min(1, 1000 / Math.max(width, height)) / 2, horizon = getHorizon();
        const cloudWidth = Math.ceil(width * cloudScale), cloudHeight = Math.ceil(height * cloudScale);
        const create = scale => createCanvas(Math.max(Math.round(width * scale), 1), Math.max(Math.round(height * scale), 1));
        canvases = {
            scene: create(1), water: createCanvas(width, Math.ceil(height * horizon)), rays: create(1 / 4),
            newClouds: createCanvas(cloudWidth, cloudHeight), clouds: createCanvas(cloudWidth * 2, cloudHeight * 2),
            shrunk: [1, 2, 3, 4, 5, 6, 7].map(power => create(1 / 2 ** power)), grown: [1, 2, 3, 4, 5, 6].map(power => create(1 / 2 ** power))
        };
        images = 0;
    }
    const getHorizon = () => skyCanvas.clientWidth < skyCanvas.clientHeight ? 0.17 : 0.2;

    function draw(mood, seconds) {
        resize();
        time = (time + seconds) % 14400;
        boat = boat > 1.45 ? -1.45 : boat + seconds * 0.0016;
        const { scene, water, rays, newClouds, clouds, shrunk, grown } = canvases;
        const size = [scene.width, scene.height], aspect = scene.width / scene.height, horizon = getHorizon();
        const around = mood.sunAround * Math.PI / 180, height = mood.sunHeight * Math.PI / 180;
        const sun = [Math.sin(around) * Math.cos(height), Math.sin(height), Math.cos(around) * Math.cos(height)];

        // The light in the air only changes with the sun and the dust
        const air = `${mood.dust.toFixed(2)} ${mood.airSun.toFixed(2)}`;
        if (air !== lastAir) {
            const values = { uDust: mood.dust, uSunHeight: mood.airSun * Math.PI / 180, uSunlight: sunlight, uBounces: bounces };
            paint(sunlight, programs.sunlight, values);
            paint(bounces, programs.bounces, values);
            paint(clearSky, programs.clearSky, values);
            lastAir = air;
        }

        // The night. Lamps and stars look the same whatever the settings of the camera
        const turn = getStarTurn(Date.now(), city.latitude, city.longitude), camera = 26 / mood.exposure, { pan } = mood;
        const night = skyTime < 1 ? 1 : Math.max(skyTime - 4, 0); // At Fajr, the moon fades where the night left it
        const moon = [pan + mix(-0.42, 0.42, night) * Math.min(1, aspect / 1.6), horizon + 0.25 + 0.1 * Math.sin(Math.PI * night), 0.034, mood.moon * 0.22];
        if (!meteor && mood.stars > 0.9 && Math.random() < seconds / 25) {
            meteor = { x: pan + (Math.random() - 0.5) * aspect * 0.8, y: 0.65 + Math.random() * 0.3, progress: 0, way: Math.PI * (Math.random() < 0.5 ? 1.12 : 1.88) };
        } else if (meteor && (meteor.progress += seconds * 1.3) >= 1) {
            meteor = null;
        }

        const values = {
            uHorizon: horizon, uPan: pan, uTime: time, uFrame: images % 1024, uSun: sun,
            uClearSky: clearSky, uSunlight: sunlight, uShapes: shapes, uDetails: details, uClouds: clouds, uScene: scene, uSceneSize: size, uWater: water,
            uCity: cityImage, uRelief: reliefImage, uBoatImage: boatImage, uCitySize: citySize, uBoat: boat,
            uSunSize: mood.sunSize, uSunPower: mood.sunPower, uSunGlow: mood.sunGlow, uSunAir: Math.sin(mood.sunAir * Math.PI / 180), uTint: mood.tint,
            uCover: mood.cover, uClear: mood.clear, uLow: mood.low, uHigh: mood.high, uScale: mood.scale, uBright: mood.bright, uWind: [wind, wind * 0.35],
            uWisps: mood.wisps, uShine: mood.shine, uPink: mood.pink, uGap: mood.gap, uCloudSun: mood.cloudSun * Math.PI / 180, uBelow: mood.below,
            uMist: mood.mist, uHaze: mood.haze, uWaves: mood.waves, uDeep: mood.deep, uDaylight: mood.daylight,
            uLamps: mood.lamps * 0.12 * camera, uSpotlights: mood.spotlights * 0.05 * camera,
            uNight: [0.00008, 0.00012, 0.00034].map(value => value * mood.night), uNightLow: [0.00016, 0.00022, 0.0005].map(value => value * mood.night),
            uStars: mood.stars * camera, uSkyTurn: turn.flat(), uTurn: [0, 1, 2].flatMap(i => turn.map(line => line[i])),
            uMoon: moon, uMoonSun: getMoonLight(Date.now(), city.latitude), uMeteor: meteor ? [meteor.x, meteor.y, meteor.progress, meteor.way] : [0, 0, 0, 0]
        };

        // The clouds: one pixel out of four each time, mixed with the images before
        for (let i = 0; i < (images < 4 ? 4 : 1); i++) {
            const uOffset = [[0, 0], [1, 1], [1, 0], [0, 1]][images % 4];
            paint(newClouds, programs.clouds, { ...values, uSize: [clouds.width, clouds.height], uFrame: images % 1024, uOffset });
            paintOver(Math.max(1 / (Math.floor(images / 4) + 1), isStill.matches ? 0.03 : 0.15), clouds, programs.keep, { uNew: newClouds, uOffset });
            images++;
        }

        // Above the horizon
        paint(scene, programs.scene, values);
        gl.enable(gl.BLEND);
        if (mood.stars > 0.01) {
            gl.blendFunc(gl.ONE, gl.ONE);
            use(programs.stars, { ...values, uSize: size, uStars: mood.stars * 0.3 * camera });
            gl.bindVertexArray(stars.array);
            gl.drawArrays(gl.POINTS, 0, stars.count);
        }
        if (mood.birds > 0.03) {
            const side = Math.min(Math.max(mood.sunAround / 20 + 0.5, 0), 1); // From one mosque to the other, on the side of the sun
            const points = getBirds(time, mix(-0.24, 0.3, side), horizon + 0.13, mood.birds);
            gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
            use(programs.birds, { ...values, uSize: size });
            gl.bindVertexArray(birds.array);
            gl.bindBuffer(gl.ARRAY_BUFFER, birds.buffer);
            gl.bufferData(gl.ARRAY_BUFFER, points, gl.DYNAMIC_DRAW);
            gl.drawArrays(gl.TRIANGLES, 0, points.length / 2);
        }
        gl.bindVertexArray(null);
        gl.disable(gl.BLEND);

        // The water, then the glow and the rays. They are soft and slow, so one is painted this time and the other next time
        paint(water, programs.water, { ...values, uSize: size });
        const isFirst = images <= 4;
        if (isFirst || images % 2 === 0) {
            shrunk.forEach((canvas, i) => paint(canvas, programs.shrink, { ...values, uImage: shrunk[i - 1] ?? scene, uFirst: i === 0 ? 1 : 0 }));
            for (let i = grown.length - 1; i >= 0; i--) {
                paint(grown[i], programs.grow, { uImage: grown[i + 1] ?? shrunk.at(-1), uSharper: shrunk[i], uSpread: 0.72 });
            }
        }
        if (mood.rays > 0 && (isFirst || images % 2 === 1)) {
            paintOver(isFirst ? 1 : 0.12, rays, programs.rays, values);
        }
        paint(skyCanvas, programs.photo, {
            ...values, uGlow: grown[0], uRays: rays, uExposure: mood.exposure, uGlowPower: mood.glow, uRayPower: mood.rays * 0.05,
            uPurity: mood.purity, uSaturation: mood.saturation, uContrast: mood.contrast
        });
    }

    // ---------- The animation ----------
    // How long the device takes to paint one image, in milliseconds
    async function measure(count) {
        const start = performance.now();
        for (let i = 0; i < count; i++) {
            draw(current, 0);
        }
        const end = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        while (gl.clientWaitSync(end, 0, 0) === gl.TIMEOUT_EXPIRED) {
            await new Promise(resolve => setTimeout(resolve, 2));
        }
        gl.deleteSync(end);
        return (performance.now() - start) / count;
    }

    while (skyTime === null) {
        await nextFrame();
    }
    const opening = Math.min(OPENINGS[PRAYERS[Math.floor(skyTime)]], skyTime);
    current = getSky(isStill.matches ? skyTime : opening);
    wind = Date.now() / DAY * 137 % 1500; // Other clouds every day
    await measure(1); // The first one is always slower
    maxPixels = Math.min(Math.max(1e6 * 9 / await measure(4), 3e5), 2e6);

    let start = null, lastTime = 0, slowness = 0, stillTime = "";
    function animate(now) {
        if (thisStart !== starts || gl.isContextLost()) {
            return; // startSky is called again when the graphics card comes back
        }
        requestAnimationFrame(animate);
        start ??= now;
        const rush = Math.max(1 - (now - start) / 1000 / OPENING_TIME, 0) ** 2; // From 1 to 0 during the opening
        const wait = (now - lastTime) / 1000, seconds = Math.min(wait, 0.1);
        if (wait < (rush > 0 ? 0.015 : 0.031)) {
            return; // 30 images per second are enough, and they save the battery
        }
        lastTime = now;

        if (isStill.matches) { // Only one image, painted again when it is too old
            resize();
            if (skyTime.toFixed(2) !== stillTime) {
                stillTime = skyTime.toFixed(2);
                current = getSky(skyTime);
                images = 0;
            }
            if (images < 160) {
                draw(current, 0);
            }
            return;
        }

        // A device that gets slow, for example because it is hot, paints fewer pixels. After a second, the page was only hidden
        slowness = mix(slowness, wait > 0.06 && wait < 1 ? 1 : 0, 0.05);
        if (slowness > 0.6) {
            maxPixels = Math.max(maxPixels * 0.6, 2e5);
            slowness = 0;
        }
        current = blendSkies(current, getSky(mix(skyTime, opening, rush)), 1 - Math.exp(-seconds / 1.2));
        wind += seconds * WIND * (previewedSky === "day" ? 8 : 1 + 14 * rush);
        draw(current, seconds);
    }
    requestAnimationFrame(animate);
    sky.classList.add("is-painted");
}

startSky();
skyCanvas.addEventListener("webglcontextlost", event => {
    event.preventDefault();
    sky.classList.remove("is-painted");
});
skyCanvas.addEventListener("webglcontextrestored", startSky);
