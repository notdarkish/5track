// Animates the person praying in the streak box: standing, ruku, standing, sujud.
// Each position is a list of points. Between two positions, the points move from one to the other.
const figure = document.querySelector("#streak-figure");
const figureButton = document.querySelector("#figure-button");
const bubble = document.querySelector("#bubble");

const HOLD_TIME = 2400; // Milliseconds in each position
const BUBBLE_TIME = 2600;
const HEAD_RADIUS = 32;

// "hip" and "angle" place the upper body: 0 is leaning forward flat, -90 is upright.
// The body, arm, hand and head follow the hip and the angle, the legs and the foot don't.
const POSITIONS = {
    sujud: {
        hip: [150, 135], angle: 14,
        body: [[126, 106], [154, 82], [196, 88], [236, 108], [272, 126], [302, 148], [320, 174], [314, 185], [302, 188], [288, 185], [258, 196], [226, 186], [202, 166]],
        legs: [[108, 236], [94, 192], [96, 134], [208, 192], [206, 218], [200, 236]],
        foot: [[101, 236], [65, 236], [53, 236], [47, 226], [51, 216], [55, 206], [65, 204], [75, 206], [82, 207], [88, 207], [95, 208], [97, 217], [99, 227], [101, 236]],
        arm: [[284, 158], [250, 202], [312, 222]],
        hand: [[306, 226], [330, 226]],
        head: [350, 204], headAngle: 0
    },
    kneeling: {
        hip: [140, 160], angle: -84,
        body: [[100, 158], [98, 120], [98, 92], [103, 70], [107, 52], [124, 42], [144, 40], [160, 42], [170, 52], [174, 68], [180, 100], [180, 130], [180, 160]],
        legs: [[100, 236], [96, 212], [98, 186], [192, 180], [202, 212], [202, 236]],
        foot: [[101, 236], [65, 236], [53, 236], [47, 226], [51, 216], [55, 206], [65, 204], [75, 206], [82, 207], [88, 207], [95, 208], [97, 217], [99, 227], [101, 236]],
        arm: [[138, 72], [132, 122], [180, 146]],
        hand: [[184, 150], [194, 156]],
        head: [150, 14], headAngle: -70
    },
    standing: {
        hip: [104, 122], angle: -90,
        body: [[66, 118], [63, 80], [62, 52], [66, 28], [70, 10], [88, -2], [106, -4], [122, -2], [132, 8], [135, 24], [141, 58], [142, 90], [141, 118]],
        legs: [[62, 220], [62, 190], [66, 150], [141, 150], [146, 190], [148, 220]],
        foot: [[150, 236], [100, 236], [84, 236], [74, 234], [74, 224], [74, 214], [82, 210], [92, 210], [110, 210], [130, 210], [145, 213], [162, 217], [168, 236], [150, 236]],
        arm: [[100, 32], [94, 86], [140, 72]],
        hand: [[140, 71], [152, 68]],
        head: [110, -30], headAngle: -72
    },
    ruku: {
        hip: [104, 124], angle: 0,
        body: [[74, 98], [92, 78], [122, 78], [156, 80], [190, 81], [226, 84], [246, 100], [252, 116], [246, 136], [230, 144], [196, 156], [166, 160], [144, 164]],
        legs: [[62, 220], [60, 180], [58, 122], [144, 180], [148, 200], [148, 220]],
        foot: [[150, 236], [100, 236], [84, 236], [74, 234], [74, 224], [74, 214], [82, 210], [92, 210], [110, 210], [130, 210], [145, 213], [162, 217], [168, 236], [150, 236]],
        arm: [[214, 118], [188, 152], [156, 180]],
        hand: [[152, 184], [144, 191]],
        head: [282, 124], headAngle: 4
    }
};

// One rak'ah. "through" is a position passed on the way.
// Rising from ruku has its own words, all the other changes are "Allahu Akbar".
const STEPS = [
    { to: "standing", through: "kneeling", time: 1900, words: ["Allahu Akbar"] },
    { to: "ruku", time: 1200, words: ["Allahu Akbar"] },
    { to: "standing", time: 1200, words: ["Sami'a Allahu", "liman hamidah"] },
    { to: "sujud", through: "kneeling", time: 1900, words: ["Allahu Akbar"] }
];

const find = part => figure.querySelector(`[data-part="${part}"]`);
const mix = (a, b, amount) => a + (b - a) * amount;
const mixPoints = (a, b, amount) => a.map((point, i) => point.map((value, j) => mix(value, b[i][j], amount)));

function turn([x, y], degrees) {
    const angle = degrees * Math.PI / 180;
    return [x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle)];
}

// Points as seen from the hip, so that the back turns instead of shrinking halfway
function fromHip({ hip, angle }, points) {
    return points.map(([x, y]) => turn([x - hip[0], y - hip[1]], -angle));
}

function mixPositions(a, b, amount) {
    const [hip] = mixPoints([a.hip], [b.hip], amount);
    const angle = mix(a.angle, b.angle, amount);
    const follow = (pointsA, pointsB) => mixPoints(fromHip(a, pointsA), fromHip(b, pointsB), amount)
        .map(point => turn(point, angle))
        .map(([x, y]) => [x + hip[0], y + hip[1]]);
    return {
        hip, angle,
        body: follow(a.body, b.body),
        arm: follow(a.arm, b.arm),
        hand: follow(a.hand, b.hand),
        head: follow([a.head], [b.head])[0],
        headAngle: mix(a.headAngle, b.headAngle, amount),
        legs: mixPoints(a.legs, b.legs, amount),
        foot: mixPoints(a.foot, b.foot, amount)
    };
}

// The clean line between the arm and the robe, along the back of the arm
function getArmGap([shoulder, elbow, wrist]) {
    const side = (from, to) => {
        const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
        return [-(to[1] - from[1]) / length * 22, (to[0] - from[0]) / length * 22];
    };
    const move = (point, offset) => [point[0] + offset[0], point[1] + offset[1]];
    const upper = side(shoulder, elbow);
    const lower = side(elbow, wrist);
    // Where the two sides meet, not too far when the elbow is very bent
    const bend = 1 / Math.max(0.6, 1 + (upper[0] * lower[0] + upper[1] * lower[1]) / (22 * 22));
    const corner = [elbow[0] + (upper[0] + lower[0]) * bend, elbow[1] + (upper[1] + lower[1]) * bend];
    return `M${move(shoulder, upper)} L${move(elbow, upper)} Q${corner} ${move(elbow, lower)} L${move(wrist, lower)}`;
}

function draw(position) {
    const { body, legs, foot, arm, hand, head, headAngle } = position;
    const robe = `M${legs[0]} C${legs[1]} ${legs[2]} ${body[0]} C${body.slice(1, 4).join(" ")} C${body.slice(4, 7).join(" ")}`
        + ` C${body.slice(7, 10).join(" ")} C${body.slice(10).join(" ")} C${legs.slice(3).join(" ")}Z`;
    find("robe").setAttribute("d", robe);
    find("robe-shape").setAttribute("d", robe);
    find("hem").setAttribute("d", `M20 ${legs[0][1] - 10} H260`);
    find("foot").setAttribute("d", `M${foot[0]} L${foot[1]} C${foot.slice(2, 5).join(" ")} C${foot.slice(5, 8).join(" ")}`
        + ` C${foot.slice(8, 11).join(" ")} C${foot.slice(11).join(" ")}Z`);
    find("sleeve").setAttribute("d", `M${arm[0]} L${arm[1]} L${arm[2]}`);
    find("hand").setAttribute("d", `M${hand[0]} L${hand[1]}`);
    find("arm-gap").setAttribute("d", getArmGap(arm));

    const cuffAngle = Math.atan2(arm[2][1] - arm[1][1], arm[2][0] - arm[1][0]) * 180 / Math.PI;
    find("cuff").setAttribute("transform", `translate(${arm[2]}) rotate(${cuffAngle})`);
    find("head").setAttribute("transform", `translate(${head}) rotate(${headAngle})`);
    drawBubbleTail(head);
}

// Points the bubble towards the head, wherever it is
function drawBubbleTail(head) {
    const center = [303, -52]; // The middle of the bubble in index.html
    const target = [head[0] * 0.85 + 30, head[1] * 0.85 + 36]; // Same as the transform of the figure in index.html
    const [x, y] = [target[0] - center[0], target[1] - center[1]];
    const distance = Math.hypot(x, y);
    const edge = Math.min(91 / Math.abs(x), 32 / Math.abs(y)) * distance;
    const length = Math.min(edge + 20, distance - HEAD_RADIUS);
    const [dx, dy] = [x / distance, y / distance];
    find("bubble-tail").setAttribute("d", `M${center[0] - dy * 14} ${center[1] + dx * 14}`
        + ` L${center[0] + dx * length} ${center[1] + dy * length} L${center[0] + dy * 14} ${center[1] - dx * 14}Z`);
}

function say(words) {
    const lines = find("bubble-text").children;
    lines[0].textContent = words[0];
    lines[1].textContent = words[1] ?? "";
    find("bubble-text").setAttribute("y", words.length > 1 ? -57 : -44);
}

const ease = amount => amount * amount * (3 - 2 * amount);

let playing = false;
let stepIndex = 0;
let elapsed = 0; // Time since the start of the step
let lastFrame = null;

function animate(now) {
    if (!playing) {
        return;
    }
    // Hidden tabs stop the frames, so continue from where it was
    elapsed += Math.min(now - (lastFrame ?? now), 100);
    lastFrame = now;

    if (elapsed >= STEPS[stepIndex].time + HOLD_TIME) {
        stepIndex = (stepIndex + 1) % STEPS.length;
        elapsed = 0;
    }
    const { to, through, time, words } = STEPS[stepIndex];
    const from = STEPS.at(stepIndex - 1).to;
    const amount = Math.min(elapsed / time, 1);

    if (elapsed <= time + 100) { // Nothing moves while holding the position
        if (!through) {
            draw(mixPositions(POSITIONS[from], POSITIONS[to], ease(amount)));
        } else if (amount < 0.5) {
            draw(mixPositions(POSITIONS[from], POSITIONS[through], ease(amount * 2)));
        } else {
            draw(mixPositions(POSITIONS[through], POSITIONS[to], ease(amount * 2 - 1)));
        }
        say(words);
    }
    bubble.classList.toggle("is-shown", elapsed < BUBBLE_TIME);
    requestAnimationFrame(animate);
}

function setPlaying(value) {
    playing = value;
    lastFrame = null;
    figureButton.setAttribute("aria-label", playing ? "Pause the animation" : "Play the animation");
    figureButton.title = playing ? "Click to pause" : "Click to play";
    if (playing) {
        requestAnimationFrame(animate);
    }
}

figureButton.addEventListener("click", () => setPlaying(!playing));
draw(POSITIONS.sujud);
// Stays still for people who asked their device for less motion, until they click
if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    setPlaying(false);
} else {
    setTimeout(() => setPlaying(true), 1200);
}
