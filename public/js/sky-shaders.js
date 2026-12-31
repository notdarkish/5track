// The programs that run on the graphics card to paint the sky, in the order they run. They are written in GLSL,
// and sky.js gives them their settings, the variables that start with "u".
// Colors are light, not paint: they can be brighter than white, and the last program develops them like a photo.

const GLSL_START = `#version 300 es
precision highp float;
precision highp sampler3D;
const float PI = 3.14159265;
`;

// One big triangle that covers everything
const COVER_VERTEX = `#version 300 es
void main() {
    gl_Position = vec4(vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2.0 - 1.0, 0.0, 1.0);
}`;

// ---------- The air ----------
// Blue skies and red sunsets come from the way air, dust and ozone scatter sunlight.
// This follows "A Scalable and Production Ready Sky and Atmosphere Rendering Technique" (S. Hillaire, 2020).
// Distances are in thousands of km.
const AIR = `
const float GROUND = 6.360, SPACE = 6.460;

void air(float radius, float dust, out vec3 blue, out float white, out vec3 lost) {
    float height = (radius - GROUND) * 1000.0; // km
    blue = vec3(5.802, 13.558, 33.1) * exp(-height / 8.0);
    float particles = exp(-height / 1.2) * dust;
    white = 3.996 * particles;
    lost = blue + white + 4.4 * particles + vec3(0.65, 1.881, 0.085) * max(0.0, 1.0 - abs(height - 25.0) / 15.0);
}

float hitSphere(vec3 from, vec3 dir, float radius) {
    float b = dot(from, dir), c = dot(from, from) - radius * radius;
    if (c > 0.0 && b > 0.0) return -1.0;
    float d = b * b - c;
    if (d < 0.0) return -1.0;
    return d > b * b ? sqrt(d) - b : -b - sqrt(d);
}

vec2 airUv(vec3 position, vec3 sun) {
    float radius = length(position);
    return vec2(dot(sun, position / radius) * 0.5 + 0.5, (radius - GROUND) / (SPACE - GROUND));
}
`;

// How much sunlight is left after crossing the air, for each height and angle of the sun
const SUNLIGHT_SHADER = GLSL_START + AIR + `
uniform vec2 uSize; uniform float uDust; out vec4 color;
void main() {
    vec2 uv = gl_FragCoord.xy / uSize;
    float up = uv.x * 2.0 - 1.0;
    vec3 from = vec3(0.0, mix(GROUND + 0.00001, SPACE, uv.y), 0.0), dir = vec3(0.0, up, sqrt(1.0 - up * up));
    if (hitSphere(from, dir, GROUND) > 0.0) { color = vec4(0.0); return; }
    float step = hitSphere(from, dir, SPACE) / 40.0;
    vec3 sum = vec3(0.0), blue, lost; float white;
    for (float i = 0.5; i < 40.0; i++) {
        air(length(from + dir * i * step), uDust, blue, white, lost);
        sum += lost * step;
    }
    color = vec4(exp(-sum), 1.0);
}`;

// Light that bounced many times in the air
const BOUNCES_SHADER = GLSL_START + AIR + `
uniform vec2 uSize; uniform float uDust; uniform sampler2D uSunlight; out vec4 color;
void main() {
    vec2 uv = gl_FragCoord.xy / uSize;
    float up = uv.x * 2.0 - 1.0;
    vec3 sun = vec3(0.0, up, -sqrt(1.0 - up * up));
    vec3 from = vec3(0.0, mix(GROUND + 0.00002, SPACE, uv.y), 0.0);
    vec3 total = vec3(0.0), again = vec3(0.0), blue, lost; float white;
    for (float i = 0.5; i < 8.0; i++) for (float j = 0.5; j < 8.0; j++) {
        float a = PI * i / 8.0, c = 1.0 - 2.0 * j / 8.0, s = sqrt(1.0 - c * c);
        vec3 dir = vec3(s * sin(a), c, s * cos(a));
        float ground = hitSphere(from, dir, GROUND), end = ground > 0.0 ? ground : hitSphere(from, dir, SPACE);
        vec3 light = vec3(0.0), factor = vec3(0.0), left = vec3(1.0);
        float step = end / 20.0;
        for (float k = 0.5; k < 20.0; k++) {
            vec3 p = from + dir * k * step;
            air(length(p), uDust, blue, white, lost);
            vec3 kept = exp(-step * lost), scattered = blue + white;
            factor += left * (scattered - scattered * kept) / lost;
            vec3 inside = scattered * texture(uSunlight, airUv(p, sun)).rgb / (4.0 * PI);
            light += left * (inside - inside * kept) / lost;
            left *= kept;
        }
        if (ground > 0.0) {
            vec3 p = normalize(from + dir * end) * (GROUND + 0.00001);
            light += left * 0.3 * texture(uSunlight, airUv(p, sun)).rgb * max(0.0, dot(normalize(p), sun)) / PI;
        }
        total += light / 64.0; again += factor / 64.0;
    }
    color = vec4(total / (1.0 - again), 1.0);
}`;

// The color of the clear sky, for each direction around the sun
const CLEAR_SKY_SHADER = GLSL_START + AIR + `
uniform vec2 uSize; uniform float uDust, uSunHeight; uniform sampler2D uSunlight, uBounces; out vec4 color;
void main() {
    vec2 uv = gl_FragCoord.xy / uSize;
    float around = PI * uv.x * uv.x, up = PI * 0.5 * uv.y * uv.y;
    vec3 dir = vec3(sin(around) * cos(up), sin(up), cos(around) * cos(up));
    vec3 sun = vec3(0.0, sin(uSunHeight), cos(uSunHeight)), from = vec3(0.0, GROUND + 0.0003, 0.0);
    float c = dot(dir, sun), g = 0.78;
    float airPhase = 3.0 / (16.0 * PI) * (1.0 + c * c);
    float dustPhase = 3.0 / (8.0 * PI) * (1.0 - g * g) * (1.0 + c * c) / ((2.0 + g * g) * pow(1.0 + g * g - 2.0 * g * c, 1.5));
    float end = hitSphere(from, dir, SPACE), t = 0.0, white;
    vec3 light = vec3(0.0), left = vec3(1.0), blue, lost;
    for (float i = 0.0; i < 40.0; i++) {
        float next = end * pow((i + 1.0) / 40.0, 1.6), step = next - t;
        vec3 p = from + dir * (t + step * 0.4);
        t = next;
        air(length(p), uDust, blue, white, lost);
        vec2 at = airUv(p, sun);
        vec3 direct = texture(uSunlight, at).rgb, bounced = texture(uBounces, at).rgb, kept = exp(-step * lost);
        vec3 inside = blue * (airPhase * direct + bounced) + white * (dustPhase * direct + bounced);
        light += left * (inside - inside * kept) / lost;
        left *= kept;
    }
    color = vec4(light, 1.0);
}`;

// ---------- The noise ----------
// Clouds are carved out of 3D noise that repeats without a seam. Painted once, slice by slice
const NOISE_SHADER = GLSL_START + `
uniform float uSlice, uSize; uniform int uDetail; out vec4 color;

vec3 random(ivec3 cell, int repeat) {
    uvec3 v = uvec3((cell % repeat + repeat) % repeat) * 1664525u + 1013904223u + uint(repeat) * 7919u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    v ^= v >> 16u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    return vec3(v >> 8u) / float(1 << 24);
}

// Round bubbles: 1 in the middle of each, 0 between them
float bubbles(vec3 p, int repeat) {
    p *= float(repeat);
    ivec3 cell = ivec3(floor(p)); vec3 f = fract(p);
    float nearest = 1.0;
    for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
        ivec3 o = ivec3(x, y, z);
        vec3 d = vec3(o) + random(cell + o, repeat) - f;
        nearest = min(nearest, dot(d, d));
    }
    return 1.0 - sqrt(nearest);
}

// Soft waves, between -1 and 1
float waves(vec3 p, int repeat) {
    p *= float(repeat);
    ivec3 cell = ivec3(floor(p)); vec3 f = fract(p), s = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    float corner[8];
    for (int i = 0; i < 8; i++) {
        ivec3 o = ivec3(i & 1, (i >> 1) & 1, i >> 2);
        corner[i] = dot(random(cell + o, repeat) * 2.0 - 1.0, f - vec3(o));
    }
    return mix(mix(mix(corner[0], corner[1], s.x), mix(corner[2], corner[3], s.x), s.y),
               mix(mix(corner[4], corner[5], s.x), mix(corner[6], corner[7], s.x), s.y), s.z);
}

void main() {
    vec3 p = vec3(gl_FragCoord.xy, uSlice + 0.5) / uSize;
    if (uDetail == 1) {
        color = vec4(bubbles(p, 4) * 0.5 + bubbles(p, 8) * 0.3 + bubbles(p, 15) * 0.2);
        return;
    }
    float soft = 0.0, size = 1.0, sum = 0.0;
    for (int f = 4; f <= 32; f *= 2) { soft += waves(p, f) * size; sum += size; size *= 0.55; }
    soft = clamp(soft / sum * 1.25 + 0.5, 0.0, 1.0);
    float a = bubbles(p, 5), b = bubbles(p, 10), c = bubbles(p, 20), d = bubbles(p, 36);
    float puffy = a * 0.625 + b * 0.25 + c * 0.125;
    color = vec4(clamp((soft - (1.0 - puffy)) / puffy * 0.6 + puffy * 0.45, 0.0, 1.0), puffy, b * 0.625 + c * 0.25 + d * 0.125, soft);
}`;

// ---------- The place ----------
// Shared by everything that needs to know where each pixel looks.
// The screen is 1 high, the horizon is at uHorizon, and the camera looks straight ahead
const VIEW = `
uniform vec2 uSize;
uniform float uHorizon, uPan, uTime, uFrame;
uniform vec3 uSun; // Its direction

vec2 screenPoint(vec2 pixel) { return vec2((pixel.x - uSize.x * 0.5) / uSize.y, pixel.y / uSize.y); }
vec3 direction(vec2 q) { return normalize(vec3(q.x + uPan, q.y - uHorizon, 1.0)); }
// How far a point of the screen is from the sun
vec2 fromSun(vec2 q) { return uSun.z > 0.05 ? q - vec2(uSun.x / uSun.z - uPan, uSun.y / uSun.z + uHorizon) : vec2(9.0); }

uniform sampler2D uClearSky;
vec3 clearSky(vec3 dir) {
    vec2 a = normalize(dir.xz), b = normalize(uSun.xz);
    float around = acos(clamp(dot(a, b), -1.0, 1.0)), up = asin(clamp(dir.y, 0.0, 1.0));
    return texture(uClearSky, vec2(sqrt(around / PI), sqrt(up / (PI * 0.5)))).rgb;
}

// Spreads the noise of few samples so that the eye doesn't see it
float dither(vec2 pixel) { return fract(52.9829189 * fract(dot(pixel, vec2(0.06711056, 0.00583715)))); }
`;

// ---------- The clouds ----------
// Light is followed through real 3D clouds: from the eye, and from each point to the sun
const CLOUDS_SHADER = GLSL_START + VIEW + `
uniform sampler3D uShapes, uDetails;
uniform sampler2D uSunlight;
uniform float uCover, uClear, uLow, uHigh, uScale, uBright, uWisps, uShine, uPink, uGap, uCloudSun, uBelow; // See sky-moods.js
uniform vec2 uWind, uOffset; uniform vec3 uNight;
out vec4 color; // The light of the clouds, and how much of the sky is still visible
const float EARTH = 6360.0, DENSITY = 25.0; // In km, and per km

float remap(float v, float a, float b) { return clamp((v - a) / (b - a), 0.0, 1.0); }

// Distance until a height, on the round Earth
float reach(float up, float height) {
    float a = EARTH * up, h = 2.0 * EARTH * height + height * height;
    return h / (sqrt(a * a + h) + a);
}
float heightAt(vec3 p) { return (p.y + dot(p.xz, p.xz) / (2.0 * EARTH) - uLow) / (uHigh - uLow); }

float cloudAt(vec3 p, float blur, bool isRough) {
    float height = heightAt(p);
    if (height <= 0.0 || height >= 1.0) return 0.0;
    p.xz += uWind;
    // Where the clouds gather
    float weather = textureLod(uShapes, vec3(p.xz * 0.011, 0.37), 0.0).a * 0.6 + textureLod(uShapes, vec3(p.zx * 0.027, 0.81), 0.0).a * 0.4;
    float cover = clamp(uCover + (weather - 0.5) * 1.6, 0.0, 0.95) * smoothstep(uClear * 0.25, uClear, length(p.xz - uWind)); // Not over our head
    if (cover <= 0.02) return 0.0;
    // Flat below, round above, and taller where there are many
    float profile = smoothstep(0.0, 0.09, height) * smoothstep(1.0, 0.25, height / mix(0.45, 1.0, cover));
    vec4 n = textureLod(uShapes, p * uScale, blur);
    float d = remap(n.r * profile, 1.0 - cover, 1.0);
    if (d <= 0.0) return 0.0;
    float edge = n.b;
    if (!isRough) edge = edge * 0.45 + textureLod(uDetails, p * 0.9 + vec3(0.0, uTime * 0.002, 0.0), blur).r * 0.55;
    edge = mix(1.0 - edge, edge, clamp(height * 5.0, 0.0, 1.0)); // Torn below, puffy above
    return remap(d, edge * 0.65, 1.0);
}

float phase(float c, float g) { float k = 1.0 + g * g - 2.0 * g * c; return (1.0 - g * g) / (4.0 * PI * k * sqrt(k)); }

void main() {
    vec2 pixel = floor(gl_FragCoord.xy) * 2.0 + uOffset + 0.5; // One pixel out of four each time
    vec2 q = screenPoint(pixel);
    vec3 dir = direction(q);
    color = vec4(0.0, 0.0, 0.0, 1.0);
    if (dir.y < 0.004) return;
    // High clouds still see a sun that is already under our horizon, and get its light from below
    vec3 toSun = normalize(vec3(uSun.x, (sin(uCloudSun) - uBelow) * length(uSun.xz), uSun.z));
    float c = dot(dir, uSun);
    vec3 above = clearSky(vec3(0.0, 1.0, 0.0)), near = clearSky(normalize(vec3(uSun.x, 0.12, uSun.z)));
    vec3 aside = clearSky(normalize(vec3(-uSun.z, 0.2, uSun.x)));

    float start = reach(dir.y, uLow), end = min(reach(dir.y, uHigh), start + 30.0);
    if (uCover > 0.0 && start < 120.0) {
        vec3 light = texture(uSunlight, vec2(sin(uCloudSun) * 0.5 + 0.5, uHigh / 100.0)).rgb, sum = vec3(0.0);
        vec3 low = mix(aside, near, 0.4) * 0.55;
        float jitter = fract(dither(pixel) + uFrame * 0.61803398875), left = 1.0, far = 0.0;
        // Long steps in the empty air, short ones inside the clouds
        float longStep = max((end - start) / 36.0, 0.12), shortStep = longStep * 0.2, t = start + longStep * jitter, empty = 9.0;
        for (int i = 0; i < 90; i++) {
            if (t > end) break;
            vec3 p = dir * t;
            float blur = clamp(log2(t * uScale * 0.3), 0.0, 3.0);
            if (empty > 5.0) { // Nothing near
                if (cloudAt(p, blur, true) > 0.0) { t -= longStep * 0.8; empty = 0.0; }
                else t += longStep;
                continue;
            }
            float deep = cloudAt(p, blur, false), d = min(deep * 5.0, 1.0);
            t += shortStep;
            if (d < 0.01) { empty++; continue; }
            empty = 0.0;
            float shade = 0.0, before = 0.0, height = clamp(heightAt(p), 0.0, 1.0);
            for (float j = 1.0; j <= 6.0; j++) {
                float s = 0.03 * j * j;
                shade += min(cloudAt(p + toSun * mix(before, s, 0.6), blur, j > 2.0) * 5.0, 1.0) * (s - before);
                before = s;
            }
            // Light that bounces inside the cloud: weaker, but it goes further and in all directions
            float lit = 0.0, a = 1.0, b = 1.0, g = 1.0;
            for (int k = 0; k < 5; k++) {
                lit += a * exp(-shade * DENSITY * b) * mix(min(phase(c, 0.8 * g), 0.4), phase(c, -0.3 * g), 0.4);
                a *= 0.62; b *= 0.4; g *= 0.6;
            }
            float open = sqrt(1.0 - min(deep * 1.6, 0.92)); // The sky doesn't reach the inside
            vec3 glow = light * lit * 1.25 * uBright + (mix(low, above, height) * (0.35 + 0.75 * height) + uNight * (0.35 + height)) * open;
            float kept = exp(-d * shortStep * DENSITY);
            sum += left * (1.0 - kept) * glow;
            far += t * left * (1.0 - kept);
            left *= kept;
            if (left < 0.01) { left = 0.0; break; }
        }
        if (left < 1.0) {
            float mist = 1.0 - exp(-far / (1.0 - left) / 55.0); // Far clouds melt into the sky
            color = vec4(sum * (1.0 - mist), mix(left, 1.0, mist));
        }
    }

    // Thin ice clouds, much higher, combed by the wind
    if (uWisps > 0.0) {
        float t = reach(dir.y, 9.0), blur = clamp(log2(t / 30.0), 0.0, 3.0);
        vec2 p = dir.xz * t + uWind * 1.6;
        p += (textureLod(uShapes, vec3(p * 0.012, 0.15), 0.0).ag - 0.5) * 9.0;
        float streaks = textureLod(uShapes, vec3(p.x * 0.014, p.y * 0.05, 0.6), blur).a * 0.6 + textureLod(uShapes, vec3(p.x * 0.035, p.y * 0.14, 0.2), blur).a * 0.4;
        float zones = smoothstep(0.38, 0.72, textureLod(uShapes, vec3(p * 0.006, 0.5), 0.0).a);
        float d = smoothstep(0.42, 0.78, streaks) * zones * uWisps * smoothstep(0.01, 0.09, dir.y);
        d *= 1.0 - 0.75 * uGap * smoothstep(0.16, 0.05, length(fromSun(q)));
        vec3 light = texture(uSunlight, vec2(sin(uCloudSun + 0.012) * 0.5 + 0.5, 0.09)).rgb;
        light = mix(light, light.r * vec3(1.0, 0.50, 0.56), uPink);
        vec3 glow = light * (phase(c, 0.7) * 1.2 + 0.09) * 1.7 * uShine + above * 0.5 + uNight;
        glow = mix(glow, clearSky(dir), 1.0 - exp(-t / 160.0));
        color.rgb += color.a * glow * d;
        color.a *= 1.0 - d;
    }
}`;

// Puts the new pixels in their place, over the older ones. The average of many images hides the noise
const KEEP_SHADER = GLSL_START + `
uniform sampler2D uNew; uniform vec2 uOffset; out vec4 color;
void main() {
    ivec2 pixel = ivec2(gl_FragCoord.xy);
    if (pixel % 2 != ivec2(uOffset)) discard;
    color = texelFetch(uNew, pixel / 2, 0);
}`;

// ---------- The picture above the water ----------
const CITY = `
uniform sampler2D uCity, uRelief, uBoatImage;
uniform float uBoat, uLamps, uSpotlights, uDaylight;
uniform vec2 uCitySize; // Compared to the height of the screen, like all the sizes
const float BOAT_SIZE = 0.15, BOAT_LOW = 0.047; // It floats in front of the city, under the horizon

vec2 cityUv(vec2 q) { return (q + vec2(uPan, -uHorizon)) / uCitySize + vec2(0.5, 0.0); }
vec4 cityImage(sampler2D image, vec2 q) {
    vec2 uv = cityUv(q);
    vec4 city = texture(image, uv);
    return uv.y < 0.0 || uv.y > 0.998 ? vec4(0.0) : city;
}

// The boat rocks a little. Red for the sails, green for the shape, blue for the lantern
vec3 boatAt(vec2 q) {
    vec2 p = (q - vec2(uBoat - uPan, uHorizon - BOAT_LOW)) / BOAT_SIZE;
    float a = 0.022 * sin(uTime * 0.9) + 0.012 * sin(uTime * 0.53);
    p = mat2(cos(a), sin(a), -sin(a), cos(a)) * p + vec2(0.5, 0.004 * sin(uTime * 1.1));
    vec3 boat = texture(uBoatImage, p).rgb; // Read before the test, or there would be a line around the image
    return p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 ? vec3(0.0) : boat;
}
// Sails let some light through
vec3 paintBoat(vec3 behind, vec3 boat, vec3 dark, vec3 through) {
    vec3 color = mix(behind, dark + through * boat.r, boat.g);
    return color + vec3(1.0, 0.55, 0.2) * boat.b * uLamps * 1.5;
}
`;

const MIST = `
uniform sampler3D uShapes;
uniform float uMist;
// Fog that lies on the water in the morning
float mistAt(vec2 q) {
    if (uMist <= 0.0) return 0.0;
    float height = q.y - uHorizon;
    float x = (q.x + uPan);
    float a = texture(uShapes, vec3(x * 0.55 + uTime * 0.0022, height * 2.6, uTime * 0.0016)).a;
    float b = texture(uShapes, vec3(x * 1.5 - uTime * 0.0035, height * 5.0, uTime * 0.0022 + 0.4)).a;
    float n = smoothstep(0.32, 0.8, a * 0.65 + b * 0.35);
    float band = height > 0.0 ? exp(-height / (0.012 + 0.05 * n)) : exp(height / (0.03 + 0.05 * n));
    return clamp(uMist * band * (0.35 + n), 0.0, 1.0);
}
`;

const SCENE_SHADER = GLSL_START + VIEW + CITY + MIST + `
uniform sampler2D uClouds, uSunlight;
uniform float uSunSize, uSunPower, uSunAir, uSunGlow, uStars; uniform vec2 uHaze; // See sky-moods.js
uniform vec3 uNight, uNightLow, uTint;
uniform vec4 uMoon;    // Position, size and brightness
uniform vec3 uMoonSun; // Where the sun is, seen from the moon
uniform mat3 uSkyTurn; // From the screen to the stars
uniform vec4 uMeteor;  // Position, progress and direction
out vec4 color;        // The alpha says how much of the sky is visible, for the rays

vec3 skyColor(vec3 dir) { return clearSky(dir) * uTint + mix(uNightLow, uNight, smoothstep(0.0, 0.45, dir.y)); }

void main() {
    vec2 q = screenPoint(gl_FragCoord.xy);
    if (q.y < uHorizon - 0.004) { color = vec4(0.0); return; }
    vec3 dir = direction(q), sky = skyColor(dir);
    sky += vec3(1.0, 0.5, 0.2) * uLamps * 0.006 * exp(-dir.y * 13.0); // The light of the city in the air

    // The Milky Way, where it really is: a glow of stars too far to be seen, cut by clouds of dark dust
    if (uStars > 0.0) {
        vec3 s = uSkyTurn * dir;
        float large = textureLod(uShapes, s * 0.8, 0.0).a;
        s += (large - 0.5) * 0.12;
        float medium = textureLod(uShapes, s * 2.3 + 0.3, 0.0).a, small = textureLod(uShapes, s * 6.1 + 0.7, 0.0).a;
        float band = dot(s, vec3(-0.8677, -0.1981, 0.4560)); // The pole of our galaxy
        float core = pow(0.5 + 0.5 * dot(s, vec3(-0.0549, -0.8734, -0.4838)), 2.0);
        float dust = smoothstep(0.46, 0.68, large * 0.35 + medium * 0.4 + small * 0.25 + 0.2 * exp(-band * band * 420.0));
        float glow = (0.35 * exp(-band * band * 14.0) + exp(-band * band * 65.0)) * (0.4 + 1.3 * core) * (0.25 + 1.5 * medium * small * 2.0);
        vec3 hue = mix(vec3(0.72, 0.84, 1.25), vec3(1.2, 0.95, 0.72), core) * mix(vec3(1.0), vec3(1.15, 0.8, 0.62), dust);
        sky += uStars * 0.0034 * glow * (1.0 - 0.88 * dust) * hue * smoothstep(0.0, 0.3, dir.y);
    }

    // The sun: yellow at the top and red at the bottom, because its light crosses more air there
    vec2 toSun = fromSun(q);
    float r = length(toSun) / uSunSize;
    float height = max(uSunAir + toSun.y, 0.006);
    vec3 through = texture(uSunlight, vec2(height * 0.5 + 0.5, 0.004)).rgb;
    float disc = smoothstep(1.0 + 0.0022 / uSunSize, 1.0 - 0.0022 / uSunSize, r);
    float edge = sqrt(max(0.0, 1.0 - r * r));
    vec3 sun = through * uSunPower * disc * (0.45 + 0.55 * edge);
    sun += through * uSunPower * uSunGlow * (0.6 * exp(-max(r - 1.0, 0.0) * 2.4) + 0.3 * exp(-max(r - 1.0, 0.0) * 0.8) + 0.1 * exp(-max(r - 1.0, 0.0) * 0.3)) * (1.0 - disc);
    vec2 uv = gl_FragCoord.xy / uSize, around = 0.75 / vec2(textureSize(uClouds, 0));
    vec4 clouds = (texture(uClouds, uv + around) + texture(uClouds, uv - around)
        + texture(uClouds, uv + vec2(around.x, -around.y)) + texture(uClouds, uv + vec2(-around.x, around.y))) / 4.0;
    sky += sun * clouds.a * clouds.a; // Hidden faster than the rest, or it would seem to be in front of the clouds

    // The moon, with its real phase tonight
    if (uMoon.w > 0.0) {
        vec2 m = (q + vec2(uPan, 0.0) - uMoon.xy) / uMoon.z;
        float d = length(m);
        if (d < 1.03) {
            vec3 n = vec3(m, sqrt(max(0.0, 1.0 - d * d)));
            float seas = smoothstep(0.42, 0.62, textureLod(uShapes, n * 0.19 + vec3(0.43, 0.12, 0.31), 0.0).a);
            float craters = textureLod(uShapes, n * 0.9 + 0.2, 0.0).b;
            float ground = mix(1.0, 0.32, seas) * (0.5 + 0.8 * craters);
            float lit = pow(smoothstep(-0.03, 0.9, dot(n, uMoonSun)), 0.6);
            float cover = smoothstep(1.0, 0.965, d);
            sky = mix(sky, uMoon.w * vec3(1.0, 0.955, 0.87) * ground * (lit + 0.0035), cover);
        }
        float halo = uMoon.w * max(0.0, 0.5 + 0.5 * uMoonSun.z);
        sky += vec3(0.75, 0.86, 1.0) * halo * mix(0.35, 1.0, smoothstep(0.93, 1.02, d)) * (0.012 * exp(-max(d - 1.0, 0.0) * 1.3) + 0.0028 * exp(-max(d - 1.0, 0.0) * 0.26));
    }

    // A shooting star
    if (uMeteor.z > 0.0 && uMeteor.z < 1.0) {
        vec2 way = vec2(cos(uMeteor.w), sin(uMeteor.w)), p = q + vec2(uPan, 0.0) - uMeteor.xy;
        float head = uMeteor.z * 0.42, along = dot(p, way), tail = 0.16 * smoothstep(0.0, 0.25, uMeteor.z);
        float behind = (head - along) / tail, off = abs(dot(p, vec2(-way.y, way.x)));
        if (behind > 0.0 && behind < 1.0) {
            float width = 0.0011 * (1.0 - behind) + 0.0003;
            sky += vec3(0.85, 0.95, 1.0) * exp(-off * off / (width * width)) * pow(1.0 - behind, 2.0) * 1.6 * sin(PI * uMeteor.z);
        }
    }

    sky = sky * clouds.a + clouds.rgb * uTint;

    // The city: the further it is, the more it takes the color of the air
    vec4 city = cityImage(uCity, q), relief = cityImage(uRelief, q);
    vec3 air = skyColor(normalize(vec3(dir.x, 0.035, dir.z)));
    air += through * uSunPower * uSunGlow * 0.4 * exp(-max(r - 1.0, 0.0) * 0.5);
    vec3 above = skyColor(vec3(0.0, 1.0, 0.0));
    float low = 1.0 - clamp((q.y - uHorizon) / 0.12, 0.0, 1.0);
    vec3 daylight = texture(uSunlight, vec2(uSun.y * 0.5 + 0.5, 0.004)).rgb * uDaylight + above * 0.12;
    sky = mix(sky, mix(above * 0.16 + daylight * vec3(0.20, 0.25, 0.13), air, uHaze.x * (0.72 + 0.28 * low)), city.r);
    float kind = relief.b / max(relief.g, 0.02) * 3.0; // Stone, leaves, tiles or lead
    vec3 material = mix(mix(vec3(1.0, 0.94, 0.84), vec3(0.17, 0.25, 0.09), clamp(kind, 0.0, 1.0)),
                        mix(vec3(0.62, 0.27, 0.15), vec3(0.50, 0.56, 0.62), clamp(kind - 2.0, 0.0, 1.0)), smoothstep(1.3, 1.7, kind));
    vec3 walls = above * 0.06 + daylight * material * relief.g * (1.0 - city.b * 0.65);
    walls += vec3(1.0, 0.48, 0.17) * relief.r * uSpotlights * (kind > 2.5 ? 0.6 : 1.0);
    sky = mix(sky, mix(walls, air, uHaze.y * (0.5 + 0.5 * low)), city.g);
    sky += vec3(1.0, 0.55, 0.2) * city.b * uLamps * (0.85 + 0.15 * sin(uTime * 1.7 + floor((q.x + uPan) * 130.0) * 2.4));

    float mist = mistAt(q);
    sky = mix(sky, air * 1.05, mist);
    vec3 boat = boatAt(q);
    sky = paintBoat(sky, boat, above * 0.05 + air * uHaze.y * 0.12, air * 0.10 + daylight * vec3(0.95, 0.88, 0.76));
    color = vec4(sky, clouds.a * (1.0 - max(max(city.r * 0.8, city.g), boat.g)) * (1.0 - mist * 0.6));
}`;

// ---------- The stars ----------
// One point for each star, turning with the Earth
const STARS_VERTEX = `#version 300 es
precision highp float;
layout(location = 0) in vec4 aStar;  // Direction, brightness
layout(location = 1) in vec4 aColor; // Color, and a number to twinkle at its own pace
uniform mat3 uTurn; uniform vec2 uSize, uCitySize; uniform float uHorizon, uPan, uTime, uStars; uniform vec4 uMoon; uniform sampler2D uCity;
out vec3 vColor; out vec2 vScreen;
void main() {
    vec3 dir = uTurn * aStar.xyz;
    vec2 q = dir.xy / dir.z; // From the horizon and the middle
    vec2 city = textureLod(uCity, q / uCitySize + vec2(0.5, 0.0), 1.0).rg;
    bool isHidden = dir.z < 0.05 || dir.y < 0.0 || (q.y < uCitySize.y && city.r + city.g > 0.1) || distance(q, uMoon.xy - vec2(0.0, uHorizon)) < uMoon.z;
    vScreen = vec2((q.x - uPan) * uSize.y / uSize.x + 0.5, q.y + uHorizon);
    gl_Position = isHidden ? vec4(2.0, 2.0, 2.0, 1.0) : vec4(vScreen * 2.0 - 1.0, 0.0, 1.0);
    float low = exp(-dir.y * 5.0); // More air near the horizon: dimmer, redder, and it twinkles more
    float twinkle = 1.0 + (0.22 + 0.75 * low) * sin(uTime * (2.0 + aColor.w * 5.0) + aColor.w * 90.0) * sin(uTime * (1.3 + aColor.w * 2.0) + aColor.w * 40.0);
    gl_PointSize = clamp(1.7 + sqrt(aStar.w) * 2.6, 1.7, 9.0) * max(uSize.y / 1000.0, 1.0);
    vColor = mix(aColor.rgb, vec3(1.0, 0.75, 0.5), low * 0.5) * aStar.w * uStars * max(twinkle, 0.1) * (1.0 - 0.75 * low);
}`;

const STARS_SHADER = GLSL_START + `
in vec3 vColor; in vec2 vScreen; uniform sampler2D uClouds; out vec4 color;
void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r = dot(p, p);
    color = vec4(vColor * (exp(-r * 4.5) + 0.06 * max(0.0, 1.0 - r)) * texture(uClouds, vScreen).a, 0.0);
}`;

// ---------- The birds ----------
const BIRDS_VERTEX = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPoint;
uniform vec2 uSize; uniform float uPan;
void main() { gl_Position = vec4((aPoint.x - uPan) * uSize.y / uSize.x * 2.0, aPoint.y * 2.0 - 1.0, 0.0, 1.0); }`;
const BIRDS_SHADER = GLSL_START + `out vec4 color; void main() { color = vec4(0.002, 0.002, 0.003, 0.9); }`;

// ---------- The water ----------
const WATER_SHADER = GLSL_START + VIEW + CITY + MIST + `
uniform sampler2D uScene, uSunlight; uniform vec2 uSceneSize;
uniform vec3 uDeep, uTint, uNight, uNightLow; uniform float uWaves; uniform vec2 uHaze;
out vec4 color;
const float EYE = 7.0; // How high we are, in meters

// How much the surface leans at a point: fourteen waves with sharp tops that cross each other.
// The ones too small to be seen from here are returned as a blur
vec3 lean(vec2 p, float t, float pixel) {
    vec2 sum = vec2(0.0); float blur = 0.0, k = 0.22;
    for (float i = 0.0; i < 14.0; i++) {
        float a = 1.35 + 1.25 * sin(i * 2.399 + 0.6);
        vec2 way = vec2(cos(a), sin(a));
        float at = dot(way, p) * k + sqrt(9.8 * k) * t * 0.8 + i * i * 1.7;
        float seen = exp(-pow(pixel * k * way.y * 0.35, 2.0));
        float power = 0.034 * exp(-i * 0.035);
        sum += way * cos(at) * exp(sin(at) - 1.0) * power * seen;
        blur += power * power * (1.0 - seen) * 0.35;
        k *= 1.41; p += sum * 0.9 / k;
    }
    return vec3(sum, sqrt(blur));
}

void main() {
    vec2 q = screenPoint(gl_FragCoord.xy);
    float below = max(uHorizon - q.y, 0.0001), far = EYE / below;
    vec2 place = vec2((q.x + uPan) * far, far);
    // Gusts of wind draw calm and rough areas
    float gust = texture(uShapes, vec3(place * vec2(0.0016, 0.0009) + uTime * 0.0012, uTime * 0.002)).a;
    float power = uWaves * mix(0.12, 1.0, smoothstep(0.0, 0.13, below)) * mix(0.35, 1.5, smoothstep(0.3, 0.7, gust));
    vec3 l = lean(place, uTime, far * far / (EYE * uSize.y)) * power;
    vec3 sum = vec3(0.0);
    float noise = dither(gl_FragCoord.xy);
    const int TAPS = 7;
    for (int i = 0; i < TAPS; i++) {
        float k = ((float(i) + noise) / float(TAPS) - 0.5) * 2.0;
        float up = abs(below + 2.0 * (l.y + k * l.z)) + 0.0006, side = 2.0 * l.x * (0.35 + below * 2.0);
        vec2 at = vec2(q.x + side, uHorizon + up);
        sum += min(texture(uScene, vec2(at.x * uSceneSize.y / uSceneSize.x + 0.5, min(at.y, 0.999))).rgb, vec3(60.0));
    }
    vec3 mirror = sum / float(TAPS);
    vec3 above = clearSky(vec3(0.0, 1.0, 0.0)) * uTint + uNight;
    vec3 air = clearSky(normalize(vec3(q.x + uPan, 0.035, 1.0))) * uTint + uNightLow;

    // The boat and its reflection
    vec3 dark = above * 0.05 + air * uHaze.y * 0.12, daylight = texture(uSunlight, vec2(uSun.y * 0.5 + 0.5, 0.004)).rgb * uDaylight;
    float line = uHorizon - BOAT_LOW;
    if (q.y < line) {
        vec3 under = boatAt(vec2(q.x + 2.2 * l.x * (0.3 + 6.0 * (line - q.y)), 2.0 * line - q.y + 2.0 * abs(l.y) * (0.2 + 5.0 * (line - q.y))));
        mirror = paintBoat(mirror, under, dark, air * 0.08 + daylight * vec3(0.95, 0.88, 0.76));
    }

    float facing = clamp(below + l.y * 1.6, 0.0, 1.0);
    float shine = 0.02 + 0.98 * pow(1.0 - facing, 4.0);
    vec3 water = mix(uDeep * above, mirror, shine * 0.95);
    water *= 1.0 - 0.45 * exp(-below * 420.0); // The line where the water meets the city
    water = mix(water, air * 1.05, mistAt(q));
    color = vec4(paintBoat(water, q.y > line ? boatAt(q) : vec3(0.0), dark, air * 0.10 + daylight * vec3(0.95, 0.88, 0.76)), 1.0);
}`;

// ---------- The photo ----------
const BOTH = `
uniform sampler2D uScene, uWater;
vec3 picture(vec2 uv) { return uv.y > uHorizon ? texture(uScene, uv).rgb : texture(uWater, vec2(uv.x, uv.y / uHorizon)).rgb; }
`;

// Bright things glow, like in an eye or a camera: the picture is shrunk many times, then added back
const SHRINK_SHADER = GLSL_START + "uniform float uHorizon;" + BOTH + `
uniform sampler2D uImage; uniform vec2 uSize; uniform int uFirst; out vec4 color;
void main() {
    vec2 uv = gl_FragCoord.xy / uSize, px = 1.0 / uSize;
    vec3 sum = vec3(0.0); float total = 0.0;
    for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) {
        vec2 at = clamp(uv + vec2(x, y) * px * 0.75, 0.001, 0.999);
        vec3 s = uFirst == 1 ? min(picture(at), vec3(80.0)) : texture(uImage, at).rgb;
        float w = (x == 0 ? 2.0 : 1.0) * (y == 0 ? 2.0 : 1.0);
        if (uFirst == 1) w /= 1.0 + max(s.r, max(s.g, s.b)) * 0.25; // Tiny sparkles don't flash
        sum += s * w; total += w;
    }
    color = vec4(sum / total, 1.0);
}`;

const GROW_SHADER = GLSL_START + `
uniform sampler2D uImage, uSharper; uniform vec2 uSize; uniform float uSpread; out vec4 color;
void main() {
    vec2 uv = gl_FragCoord.xy / uSize, px = 1.0 / uSize;
    vec3 sum = vec3(0.0);
    for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++)
        sum += texture(uImage, uv + vec2(x, y) * px * 1.6).rgb * (x == 0 ? 2.0 : 1.0) * (y == 0 ? 2.0 : 1.0) / 16.0;
    color = vec4(mix(texture(uSharper, uv).rgb, sum, uSpread), 1.0);
}`;

// Rays of light: from each pixel, looks how much of the way to the sun is free
const RAYS_SHADER = GLSL_START + VIEW + `
uniform sampler2D uScene; uniform float uSunSize; out vec4 color;
void main() {
    vec2 uv = gl_FragCoord.xy / uSize;
    vec2 sun = vec2((uSun.x / uSun.z - uPan) * uSize.y / uSize.x + 0.5, uHorizon + uSun.y / uSun.z);
    vec2 step = (sun - uv) * 0.92 / 36.0;
    float jitter = fract(dither(gl_FragCoord.xy) + uFrame * 0.618034), sum = 0.0, total = 0.0;
    for (float i = 0.0; i < 36.0; i++) {
        vec2 at = uv + step * (i + jitter);
        vec2 d = (at - sun) * vec2(uSize.x / uSize.y, 1.0);
        float free = at.y < uHorizon ? 0.0 : texture(uScene, at).a;
        float w = exp(-length(d) / (uSunSize * 2.6)), fade = pow(0.975, i);
        sum += free * free * w * fade; total += fade * 0.16;
    }
    color = vec4(vec3(sum / total), 1.0);
}`;

const PHOTO_SHADER = GLSL_START + VIEW + BOTH + `
uniform sampler2D uGlow, uRays;
uniform float uExposure, uGlowPower, uRayPower, uPurity, uSaturation, uContrast;
out vec4 color;

// "AgX", which develops very bright colors like film does, without turning them neon
vec3 develop(vec3 v) {
    v = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051,
             0.0784335999999992, 0.878468636469772, 0.0784336,
             0.0792237451477643, 0.0791661274605434, 0.879142973793104) * v;
    v = clamp((log2(max(v, 1e-10)) + 12.47393) / 16.5, 0.0, 1.0);
    vec3 a = v * v, b = a * a;
    v = 15.5 * b * a - 40.14 * b * v + 31.96 * b - 6.868 * a * v + 0.4298 * a + 0.1191 * v - 0.00232;
    v = pow(max(v, 0.0), vec3(uContrast));
    v = mix(vec3(dot(v, vec3(0.2126, 0.7152, 0.0722))), v, uSaturation);
    return mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438,
                -0.0980208811401368, 1.15190312990417, -0.0980434501171241,
                -0.0990297440797205, -0.0989611768448433, 1.15107367264116) * v;
}

void main() {
    vec2 uv = gl_FragCoord.xy / uSize;
    vec3 light = picture(uv);
    light = mix(light, texture(uGlow, uv).rgb, uGlowPower);
    light += vec3(1.0, 0.55, 0.25) * texture(uRays, uv).r * uRayPower;
    vec2 q = screenPoint(gl_FragCoord.xy);
    light *= uExposure * (1.0 - min(0.22 * dot(q - vec2(0.0, 0.5), q - vec2(0.0, 0.5)), 0.4)); // Darker corners
    light = max(mix(vec3(dot(light, vec3(0.2126, 0.7152, 0.0722))), light, uPurity), 0.0);
    vec3 photo = clamp(develop(light), 0.0, 1.0);
    // A little grain, so that dark skies don't show bands
    float a = dither(gl_FragCoord.xy + fract(uFrame * 0.7548) * 97.0), b = dither(gl_FragCoord.yx * 1.37 + fract(uFrame * 0.5698) * 61.0);
    color = vec4(photo + (a + b - 1.0) / 255.0 * 1.6, 1.0);
}`;
