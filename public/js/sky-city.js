// Draws the city on the other side of the water: mosques, houses and trees, in meters.
// Only shapes: the light and the colors come from the sky, in sky-shaders.js.
const CITY_WIDTH = 1075; // meters, for the whole image
const CITY_HEIGHT = 88;

// Returns two images:
// - shapes: red for what is far, green for what is near, blue for the lamps and windows
// - relief: red for what the spotlights catch at night, green for what the daylight catches,
//   and blue for the material, compared to the green
function drawCity() {
    const width = 4096, scale = width / CITY_WIDTH, height = Math.round(CITY_HEIGHT * scale);
    let seed = 7;
    const random = (from = 0, to = 1) => { // Always the same city
        seed = (seed * 16807) % 2147483647;
        return from + (to - from) * (seed / 2147483647);
    };

    function createLayer(color = "#000") {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const layer = canvas.getContext("2d");
        layer.setTransform(scale, 0, 0, -scale, width / 2, height); // 0 is the middle, on the water, and up is positive
        layer.fillStyle = layer.strokeStyle = color;
        return layer;
    }
    const far = createLayer("#f00"), middle = createLayer("#0f0"), near = createLayer("#0f0"), lamps = createLayer("#00f");
    const night = createLayer(), day = createLayer();
    let c = near;       // The layer we draw on
    let tone = 1;       // How light the walls are
    let spotlight = 0;  // Only the mosques are lit at night
    let withLamps = true;
    const STONE = 0, LEAVES = 0.33, TILES = 0.66, LEAD = 1;
    let material = STONE;

    // Fills a shape, then paints its light and shadow: from below at night, from above by day
    function fill(path, x, y, w, h, isRound) {
        c.fill(path);
        if (c === far) return;
        for (const [layer, power, color, sides, bottom, top] of [
            [night, spotlight, "255, 0, 0", [0.3, 1, 0.12], 0, 0.8],
            [day, tone, `0, 255, ${Math.round(material * 255)}`, [0.45, 1, 0.3], 0.5, 0]
        ]) {
            layer.fillStyle = "#000";
            layer.fill(path);
            if (!power) continue;
            const across = layer.createLinearGradient(x, 0, x + w, 0), along = layer.createLinearGradient(0, y, 0, y + h);
            [0, 0.35, 1].forEach((at, i) => across.addColorStop(at, `rgba(${color}, ${power * (isRound ? sides[i] : 0.72)})`));
            along.addColorStop(0, `rgba(0, 0, 0, ${bottom})`);
            along.addColorStop(1, `rgba(0, 0, 0, ${top})`);
            layer.fillStyle = across;
            layer.fill(path);
            layer.fillStyle = along;
            layer.fill(path);
        }
    }

    function shape(points, isRound = false) {
        const path = new Path2D(), xs = points.map(point => point[0]), ys = points.map(point => point[1]);
        points.forEach(([x, y]) => path.lineTo(x, y));
        const x = Math.min(...xs), y = Math.min(...ys);
        fill(path, x, y, Math.max(...xs) - x, Math.max(...ys) - y, isRound);
    }
    const box = (x, y, w, h) => shape([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);
    const taper = (x, y, w, y2, w2) => shape([[x - w / 2, y], [x + w / 2, y], [x + w2 / 2, y2], [x - w2 / 2, y2]], true);
    function disc(x, y, r) {
        const path = new Path2D();
        path.arc(x, y, r, 0, 7);
        fill(path, x - r, y - r, r * 2, r * 2, true);
    }

    // The metal top of domes and minarets, with its crescent
    function finial(x, y, h) {
        box(x - h * 0.035, y - 0.2, h * 0.07, h * 0.75);
        disc(x, y + h * 0.2, h * 0.1);
        disc(x, y + h * 0.42, h * 0.075);
        c.lineWidth = h * 0.075;
        c.beginPath();
        c.arc(x, y + h * 0.82, h * 0.15, Math.PI * 0.72, Math.PI * 2.28);
        c.stroke();
    }

    function dome(x, y, r, tall = 0.94, top = r * 0.42) {
        material = LEAD;
        const path = new Path2D();
        path.moveTo(x - r, y);
        path.bezierCurveTo(x - r, y + r * tall * 0.62, x - r * 0.52, y + r * tall, x, y + r * tall * 1.03);
        path.bezierCurveTo(x + r * 0.52, y + r * tall, x + r, y + r * tall * 0.62, x + r, y);
        fill(path, x - r, y, r * 2, r * tall, true);
        if (top) finial(x, y + r * tall, top);
        material = STONE;
    }

    function lamp(x, y, w, h, power) {
        if (!withLamps) return;
        lamps.globalAlpha = power;
        lamps.fillRect(x - w / 2, y, w, h);
    }

    // Slender and pointed, with one to three balconies
    function minaret(x, h, balconies, w = 3.3) {
        box(x - w * 0.86, 0, w * 1.72, h * 0.19);
        taper(x, h * 0.19, w * 1.72, h * 0.245, w);
        let from = h * 0.24;
        const top = h * 0.835;
        for (let i = 0; i < balconies; i++) {
            const y = h * (balconies === 1 ? 0.64 : 0.43 + i * 0.3 / (balconies - 1));
            taper(x, from, w, y, w * 0.97);
            taper(x, y - 2.1, w, y, w * 1.72);
            box(x - w * 0.92, y - 0.1, w * 1.84, 1.25);
            for (const side of [-0.55, 0, 0.55]) lamp(x + w * side, y + 1.2, 0.6, 0.6, 1);
            w *= 0.87;
            from = y;
        }
        taper(x, from, w, top, w);
        box(x - w * 0.64, top, w * 1.28, 0.6);
        material = LEAD;
        shape([[x - w * 0.6, top + 0.6], [x + w * 0.6, top + 0.6], [x + w * 0.2, h * 0.94], [x + 0.12, h], [x - 0.12, h], [x - w * 0.2, h * 0.94]], true);
        finial(x, h - 0.4, h * 0.062);
        material = STONE;
    }

    // After the great Ottoman mosques: a cascade of domes that climbs to the main one
    function greatMosque() {
        spotlight = 0.55;
        for (const [x, h] of [[-72, 50], [-22, 59.5], [35, 59.5]]) minaret(x, h, h > 55 ? 3 : 2, 3); // Behind
        spotlight = 1;
        dome(0, 32.2, 12.1, 0.96, 5.6);
        box(-12.6, 28, 25.2, 4);
        for (let x = -12.2; x < 12.5; x += 2.2) box(x - 0.4, 31.8, 0.8, 1.5);
        for (const x of [-14.2, 14.2]) {
            box(x - 1.9, 20, 3.8, 11.6);
            box(x - 2.2, 31.4, 4.4, 0.5);
            dome(x, 31.8, 2, 1.25);
        }
        for (let i = 5; i >= 0; i--) box(-16.5 + i * 0.75, 19 + i * 1.75, 33 - i * 1.5, 2);
        dome(0, 19, 10.6, 0.8, 0);
        dome(-16.8, 18.6, 10.4, 0.98, 0);
        dome(16.8, 18.6, 10.4, 0.98, 0);
        box(-23, 19, 46, 0.6);
        box(-22.5, 14, 45, 5.2);
        dome(-24, 14, 3.6);
        dome(24, 14, 3.6);
        box(-27.7, 13.3, 55.4, 0.8);
        box(-27, 0, 54, 13.5);
        // The courtyard, with its row of small domes
        for (let x = -73.6; x < -29; x += 6.1) dome(x, 8.7, 2.5, 0.9, 1.3);
        dome(-51.8, 13.2, 3.3, 1);
        box(-55.4, 8, 7.2, 5.2);
        box(-77.4, 8.2, 50.8, 0.6);
        box(-77, 0, 50, 8.4);
        minaret(-78.5, 53, 2);
        minaret(-29, 64, 3);
        minaret(29, 64, 3);
        for (let x = -24; x <= 24; x += 4) {
            lamp(x, 3.4, 1.3, 2.3, 0.75);
            lamp(x, 8.6, 1, 1.7, 0.6);
        }
        for (let x = -18; x <= 18; x += 3) lamp(x, 15.6, 0.8, 1.4, 0.5);
        for (let x = -11; x <= 11; x += 2.2) lamp(x, 29.4, 0.7, 1.3, 0.85);
        for (let x = -73.6; x < -29; x += 6.1) lamp(x, 3, 1.6, 2.8, 0.45);
        spotlight = 0;
    }

    function smallMosque() {
        spotlight = 0.75;
        dome(0, 13, 8.8, 0.95, 4);
        box(-9.8, 9.5, 19.6, 3.6);
        for (const x of [-11, 11]) dome(x, 9.7, 2.1, 1, 1.2);
        for (const x of [-20.6, -15.4]) dome(x, 5.6, 2.3, 0.9, 1);
        box(-23, 0, 10.5, 5.6);
        box(-13.5, 9.2, 27, 0.6);
        box(-13, 0, 26, 9.4);
        minaret(-14.6, 41, 1, 2.6);
        minaret(14.6, 41, 1, 2.6);
        for (let x = -10; x <= 10; x += 4) lamp(x, 3, 1.2, 2.2, 0.7);
        for (let x = -7.5; x <= 7.5; x += 2.5) lamp(x, 10.6, 0.7, 1.2, 0.8);
        spotlight = 0;
    }

    function cypress(x, h) {
        tone = random(0.45, 0.7);
        material = LEAVES;
        const leaves = new Path2D();
        for (let y = 0; y < 1; y += 0.035) { // Many small leaves around a tall flame
            const w = h * 0.135 * Math.sqrt(Math.min(1, y * 5 + 0.3)) * Math.pow(1 - y, 0.62), cx = x + random(-0.35, 0.35) * w, size = w * random(0.75, 1) + 0.15;
            leaves.moveTo(cx + size, y * h);
            leaves.arc(cx, y * h, size, 0, 7);
        }
        fill(leaves, x - h * 0.16, 0, h * 0.32, h, true);
        material = STONE;
    }

    function tree(x, h) {
        tone = random(0.4, 0.75);
        material = LEAVES;
        const lean = random(-0.06, 0.06) * h, wide = random(0.3, 0.46) * h;
        shape([[x - 0.45, 0], [x + 0.45, 0], [x + lean + 0.2, h * 0.6], [x + lean - 0.2, h * 0.6]]);
        for (const leaves of [55, 14]) { // A crown made of leaves, bigger in the middle, then the ones in the light
            const crown = new Path2D(), isLight = leaves < 50;
            for (let i = 0; i < leaves; i++) {
                const a = random(0, 6.283), r = Math.sqrt(random()) * (isLight ? 0.75 : 1), up = Math.sin(a);
                const cx = x + lean + Math.cos(a) * r * wide * (1.12 - 0.5 * Math.max(0, up) * r), cy = h * (0.6 + up * r * 0.36 * (up < 0 ? 0.75 : 1));
                const size = h * random(0.025, 0.05) + (isLight ? 0 : h * 0.075 * (1 - r));
                crown.moveTo(cx + size, cy);
                crown.arc(cx, cy, size, 0, 7);
            }
            if (isLight) tone = Math.min(1, tone * 1.4);
            fill(crown, x + lean - wide, h * 0.33, wide * 2, h * 0.63, true);
        }
        material = STONE;
    }

    function house(x, w, h, base = 0) {
        tone = random(0.35, 0.95);
        const roof = random(), up = w * random(0.12, 0.2);
        box(x, base, w, h - base);
        if (random() < 0.3) box(x + w * 0.12, h * 0.42, w * 0.5, h * 0.4); // A bay window
        const wall = tone;
        tone = random(0.55, 1);
        if (roof < 0.75) material = TILES;
        if (roof < 0.62) { // Hip roof, with wide edges
            shape([[x - 0.7, h], [x + w + 0.7, h], [x + w * 0.74, h + up], [x + w * 0.26, h + up]]);
            for (let i = random(0, 1.6); i < 2; i++) box(x + w * random(0.2, 0.75), h, 0.7, up + random(0.6, 1.5));
        } else if (roof < 0.75) {
            shape([[x - 0.5, h], [x + w + 0.5, h], [x + w / 2, h + w * 0.24]]);
        } else { // Terrace
            box(x - 0.2, h, w + 0.4, 0.7);
            box(x + w * random(0.1, 0.6), h, w * 0.24, random(1.8, 2.8));
            box(x + w * 0.5, h, 0.14, random(2.5, 5));
        }
        tone = wall;
        material = STONE;
        if (c === far) return;
        for (let y = base + 2.2; y < h - 1.6; y += 3.1) {
            for (let k = x + 1.6; k < x + w - 1; k += 2.7) {
                day.fillStyle = "rgba(0, 0, 0, 0.45)";
                day.fillRect(k - 0.4, y, 0.8, 1.3);
                if (random() < 0.2) lamp(k, y, 0.8, 1.2, random(0.2, 0.8) * (c === near ? 1 : 0.6));
            }
        }
    }

    // Draws something somewhere else, on every layer
    function at(x, y, size, draw) {
        const layers = [c, lamps, night, day];
        layers.forEach(layer => { layer.save(); layer.translate(x, y); layer.scale(size, size); });
        draw();
        layers.forEach(layer => layer.restore());
    }

    // The hills behind, with a city on them
    c = far;
    const hill = x => 13 + 15 * Math.exp(-(((x + 420) / 170) ** 2)) + 21 * Math.exp(-(((x - 20) / 150) ** 2))
        + 17 * Math.exp(-(((x - 430) / 140) ** 2)) + Math.sin(x * 0.031) * 1.6 + Math.sin(x * 0.083 + 2) * 0.8;
    c.beginPath();
    c.moveTo(-600, 0);
    for (let x = -600; x <= 600; x += 3) c.lineTo(x, hill(x));
    c.lineTo(600, 0);
    c.fill();
    withLamps = false;
    for (let x = -545; x < 545; x += random(2, 5)) {
        at(x, hill(x) - 1.5, 0.5, () => random() < 0.4 ? tree(0, random(8, 14)) : house(0, random(7, 14), random(4, 10)));
    }
    at(8, hill(8) - 3, 0.44, greatMosque);
    withLamps = true;
    for (let i = 0; i < 260; i++) { // A few lights far away
        const x = random(-540, 540);
        lamp(x, random(3, Math.max(4, hill(x) - 1)), 0.5, 0.5, random(0.12, 0.45));
    }

    // Houses and gardens that climb from the shore
    c = middle;
    for (const [low, tall] of [[8, 0.8], [3, 0.95]]) {
        for (let x = -548; x < 548; x += random(3, 8)) {
            const y = low + 3.5 * Math.sin(x * 0.017 + low) + random(-1, 1);
            at(x, 0, tall, () => {
                if (random() < 0.42) { for (let i = 0; i < 2; i++) tree(random(-5, 5), y + random(6, 11)); }
                else if (random() < 0.12) cypress(0, y + random(9, 14));
                else house(0, random(7, 13), y + random(4, 8.5));
            });
        }
    }

    // The shore
    c = near;
    const isFree = (x, w) => (x + w < 62 || x > 194) && (x + w < -160 || x > -102);
    for (let x = -545; x < 545;) {
        const w = random(8, 15);
        if (isFree(x, w)) {
            const kind = random();
            if (kind < 0.3) { for (let i = 0; i < 3; i++) tree(x + w * random(0, 1), random(7, 13)); }
            else if (kind < 0.4) { cypress(x + w * 0.3, random(12, 18)); tree(x + w * 0.7, random(7, 10)); }
            else house(x, w, random(5.5, 12.5));
        }
        x += w * random(0.82, 1);
    }
    for (const [x, h] of [[63, 16], [69, 13], [187, 18], [192, 14], [-157, 14], [-101, 16], [-96, 12]]) cypress(x, h);
    for (const [x, h] of [[73, 11], [181, 12], [-151, 10], [-107, 11]]) tree(x, h);
    tone = 0.8;
    at(145, 0, 1, greatMosque);
    at(-128, 0, 1, smallMosque);
    for (const [x, h] of [[88, 7], [96, 6], [104, 7.5], [113, 6], [174, 7], [-116, 6.5], [-141, 6]]) tree(x, h); // In front of them
    tone = 0.5;
    box(-600, 0, 1200, 1.7);
    for (let x = -540; x < 540; x += 13) lamp(x + random(-2, 2), 2.6, 0.6, 0.6, random(0.6, 1)); // Lamps along the water

    function combine(layers) {
        const image = createLayer();
        image.setTransform(1, 0, 0, 1, 0, 0);
        image.fillRect(0, 0, width, height);
        image.globalCompositeOperation = "lighten";
        for (const [layer, power] of layers) {
            image.globalAlpha = power;
            image.drawImage(layer.canvas, 0, 0);
        }
        return image.canvas;
    }
    return { shapes: combine([[far, 1], [middle, 0.55], [near, 1], [lamps, 1]]), relief: combine([[night, 1], [day, 1]]) };
}

// A wooden boat with two sails, 26 meters wide: green for the shape, blue for its lantern
function drawBoat() {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 512;
    const c = canvas.getContext("2d");
    c.fillRect(0, 0, 512, 512);
    c.setTransform(512 / 26, 0, 0, -512 / 26, 256, 512);
    c.lineCap = "round";
    function line(width, ...points) {
        c.lineWidth = width;
        c.beginPath();
        points.forEach(([x, y]) => c.lineTo(x, y));
        c.stroke();
    }
    c.fillStyle = c.strokeStyle = "#0f0";
    c.beginPath(); // Hull, with a high stern and a long bow
    c.moveTo(-9.6, 3.1);
    c.lineTo(-7.4, 2.9);
    c.quadraticCurveTo(-2, 1.35, 4, 1.7);
    c.quadraticCurveTo(8, 2.1, 11.6, 4);
    c.quadraticCurveTo(9.4, 1.2, 6.6, 0);
    c.lineTo(-7.2, 0);
    c.quadraticCurveTo(-8.9, 1, -9.6, 3.1);
    c.fill();
    line(0.2, [11.2, 3.8], [12.6, 4.7]);
    line(0.3, [2.2, 1], [3, 15.4]);    // Masts
    line(0.24, [-5.4, 2], [-5, 10.6]);
    line(0.22, [10.6, 4.6], [-3.6, 22.6]); // The long yards that hold the sails
    line(0.18, [-0.6, 3.6], [-8.9, 14.6]);
    line(0.07, [3, 15.4], [11.4, 4]);  // Ropes
    line(0.07, [3, 15.4], [-7.6, 3]);
    c.fillStyle = "#ff0";
    const sails = new Path2D(); // Full of wind
    sails.moveTo(10.2, 5);
    sails.quadraticCurveTo(4.4, 14.6, -3.5, 22.3);
    sails.quadraticCurveTo(-4.2, 12.6, -2.2, 4.6);
    sails.quadraticCurveTo(4.6, 2.9, 10.2, 5);
    sails.moveTo(-1.1, 4.2);
    sails.quadraticCurveTo(-4.4, 9.8, -8.8, 14.3);
    sails.quadraticCurveTo(-9.7, 8.6, -8.4, 4.2);
    sails.quadraticCurveTo(-4.6, 3.2, -1.1, 4.2);
    c.fill(sails);
    c.fillStyle = "#0f0";
    for (const [x, y] of [[-6.6, 3.9], [5.2, 2.9]]) { // The crew
        c.beginPath();
        c.arc(x, y + 0.35, 0.34, 0, 7);
        c.fill();
        c.fillRect(x - 0.38, y - 2, 0.76, 2.1);
    }
    c.globalCompositeOperation = "lighter";
    c.fillStyle = "#00f"; // The lantern, and its light on the sails
    c.fillRect(-9.5, 3.5, 0.6, 0.75);
    const light = c.createRadialGradient(-9.2, 3.9, 0, -9.2, 3.9, 13);
    light.addColorStop(0, "#00003c");
    light.addColorStop(0.3, "#000010");
    light.addColorStop(1, "#000000");
    c.fillStyle = light;
    c.fill(sails);
    return canvas;
}
