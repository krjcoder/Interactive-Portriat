/* ASCII Soul
   Sections: 1 Setup · 2 Upload · 3 Build grid · 4 Face landmarks
             5 Render loop · 6 Eyes · 7 Particles · 8 Input & export */

// ---------- 1. Setup ----------
const $ = (id) => document.getElementById(id);
const v = (id) => +$(id).value;       // read a slider
const on = (id) => $(id).checked;     // read a checkbox

const canvas = $("asciiCanvas");
const ctx = canvas.getContext("2d");
const placeholder = $("placeholder");

// Ordered from sparse to dense: bright pixels get dense characters on a dark screen.
const CHARSETS = { classic: " .:-=+*#%@", blocks: " ░▒▓█", binary: " 01" };
const NOISE = "01<>/\\|{}+*#";   // used for the "being generated" flicker
const BG = "#04060a";
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

let img = null;          // the uploaded image
let cells = [];          // one object per character: color, brightness, reveal time
let cols = 0, rows = 0, cw = 0, chh = 0;   // grid size and cell size in pixels
let face = null;         // eye positions (0–1 coordinates of the photo)
let startTime = 0;
let glitch = null, ripples = [], particles = [];
const mouse = { x: 0, y: 0, active: false };
let base, bctx, work, wctx, small, sctx, workW = 0, workH = 0;  // untouched photo, editable photo, grid-sized photo
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const blink = { start: -1, next: 0 };

// Stable pseudo-random number per cell index, so rebuilding the grid keeps the same reveal pattern.
const hash = (i, salt) => (((i + salt) * 2654435761) >>> 0) / 4294967296;

// ---------- 2. Upload ----------
$("photoInput").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const url = URL.createObjectURL(file);
    const image = new Image();

    image.onload = async () => {
        img = image;
        $("preview").src = url;
        $("preview").hidden = false;
        placeholder.style.display = "none";

        $("status").textContent = "Finding facial landmarks…";
        face = await detectFace();
        $("status").textContent = face.eyes.length
            ? "Eyes found. The pupils in your photo will follow your cursor."
            : face.reason === "noface"
                ? "No face found, so the eyes stay still. Try a front-facing, well-lit portrait."
                : "The face model couldn't load (check your connection), so the eyes stay still.";

        buildGrid();
        replay();
    };
    image.src = url;
});

// ---------- 3. Build the character grid ----------
// The photo is kept in two hi-res canvases: an untouched copy and an editable copy.
// The eyes are edited inside the editable copy, then each character samples it.
function makeCanvas(w, h) {
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const x = c.getContext("2d", { willReadFrequently: true });
    x.imageSmoothingQuality = "high";
    return [c, x];
}

// Turns one pixel color into brightness and a character index, with contrast/brightness applied.
function shade(c, r, g, b, contrast, bright, len) {
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    c.r = r; c.g = g; c.b = b;
    c.l = clamp(((lum - 128) * contrast + 128 + bright) / 255, 0, 1);
    c.ci = Math.round(c.l * (len - 1));   // index into the character set
}

function buildGrid() {
    if (!img) return;

    const size = v("size");
    cw = size * 0.6;           // monospace glyphs are narrower than tall
    chh = size;
    cols = v("density");
    rows = Math.round(cols * (img.naturalHeight / img.naturalWidth) * (cw / chh));
    canvas.width = Math.round(cols * cw);
    canvas.height = Math.round(rows * chh);

    workW = cols * 4;
    workH = Math.round(workW * img.naturalHeight / img.naturalWidth);
    [base, bctx] = makeCanvas(workW, workH);
    bctx.drawImage(img, 0, 0, workW, workH);
    [work, wctx] = makeCanvas(workW, workH);
    wctx.drawImage(base, 0, 0);
    [small, sctx] = makeCanvas(cols, rows);       // one pixel per character
    sctx.drawImage(base, 0, 0, cols, rows);
    const data = sctx.getImageData(0, 0, cols, rows).data;

    const len = CHARSETS[$("charset").value].length;
    const contrast = v("contrast"), bright = v("brightness");

    cells = new Array(cols * rows);
    for (let i = 0; i < cells.length; i++) {
        // The portrait is revealed top to bottom, with random jitter.
        cells[i] = { at: (Math.floor(i / cols) / rows) * 0.55 + hash(i, 1) * 0.45, rnd: hash(i, 2) };
        shade(cells[i], data[i * 4], data[i * 4 + 1], data[i * 4 + 2], contrast, bright, len);
    }
    prepareEyes();
}

let rebuildTimer;
["density", "size", "contrast", "brightness", "charset"].forEach((id) =>
    $(id).addEventListener("input", () => {
        clearTimeout(rebuildTimer);
        rebuildTimer = setTimeout(buildGrid, 60);
    })
);

function replay() { startTime = performance.now(); blink.next = 0; }

// ---------- 4. Face landmarks (MediaPipe) ----------
let landmarkerPromise = null;

function getLandmarker() {
    // Loaded lazily, so the page works even if the CDN is unreachable.
    landmarkerPromise ||= (async () => {
        const base = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";
        const { FaceLandmarker, FilesetResolver } = await import(base + "/vision_bundle.mjs");
        const files = await FilesetResolver.forVisionTasks(base + "/wasm");
        return FaceLandmarker.createFromOptions(files, {
            baseOptions: {
                modelAssetPath: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
            },
            runningMode: "IMAGE",
            numFaces: 1,
        });
    })();
    return landmarkerPromise;
}

// Returns, for each eye, the landmarks we need: corners, eyelids and the iris (0–1 photo coordinates).
async function detectFace() {
    try {
        const landmarker = await getLandmarker();
        const pts = landmarker.detect(img).faceLandmarks[0];
        if (!pts) return { eyes: [], reason: "noface" };
        const p = (i) => ({ x: pts[i].x, y: pts[i].y });
        // outer corner, inner corner, upper lid, lower lid, iris center, a point on the iris edge
        const eye = (a, b, up, lo, iris, ring) => ({ a: p(a), b: p(b), up: p(up), lo: p(lo), iris: p(iris), ring: p(ring) });
        return { eyes: [eye(33, 133, 159, 145, 468, 469), eye(263, 362, 386, 374, 473, 474)] };
    } catch (err) {
        landmarkerPromise = null;   // allow a retry on the next upload
        return { eyes: [], reason: "load" };
    }
}

// ---------- 5. Render loop ----------
function frame(now) {
    requestAnimationFrame(frame);
    if (!cells.length) return;

    const W = canvas.width, H = canvas.height;
    const t = (now - startTime) / 1000;
    const speed = v("speed"), k = v("intensity");
    const rv = calm ? 2 : (t * speed / 4) * 1.3;    // reveal progress: ~1.3 means fully revealed
    const set = CHARSETS[$("charset").value], n = set.length;
    const color = on("color"), scanOn = on("scan");
    const mode = $("mode").value;
    const live = mode !== "off" && mouse.active;
    const R = Math.max(70, W * 0.1);                // cursor effect radius in pixels
    const scanY = ((now / 1000 * speed * 0.12) % 1.3 - 0.15) * rows;

    updateEyes(now, t, on("eyes") && rv > 1);   // edit the eyes in the photo before drawing characters

    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, W, H);

    // Soft glow under the cursor
    if (live && mode === "glow" && k > 0) {
        const g = ctx.createRadialGradient(mouse.x, mouse.y, 0, mouse.x, mouse.y, R * 1.3);
        g.addColorStop(0, `rgba(168,255,53,${0.14 * k})`);
        g.addColorStop(1, "rgba(168,255,53,0)");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
    }

    // Occasional glitch: a few rows slide sideways for a moment.
    if (on("glitch") && !calm) {
        if (glitch && --glitch.n <= 0) glitch = null;
        if (!glitch && Math.random() < 0.015 * k) {
            glitch = {
                y: (Math.random() * rows) | 0, h: 2 + ((Math.random() * 4) | 0),
                dx: (Math.random() < 0.5 ? -1 : 1) * (2 + ((Math.random() * 5) | 0)), n: 4,
            };
        }
    } else glitch = null;

    ripples = ripples.filter((r) => now - r.t0 < 1800);
    ctx.font = `${chh}px "JetBrains Mono", monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    for (let y = 0; y < rows; y++) {
        const gx = glitch && y >= glitch.y && y < glitch.y + glitch.h ? glitch.dx : 0;

        for (let x = 0; x < cols; x++) {
            const c = cells[y * cols + x];
            const local = rv - c.at;          // < 0: not revealed yet
            let px = (x + 0.5 + gx) * cw, py = (y + 0.5) * chh;
            let r, g, b, a = 1, glyph = null, boost = 0, lift = 0;

            if (local < 0) {
                // Before the reveal: a few scattered characters flicker on and off.
                if (((c.rnd * 97 + Math.floor(t * 10)) % 1) > 0.035) continue;
                glyph = NOISE[(Math.random() * NOISE.length) | 0];
                r = 168; g = 255; b = 53; a = 0.45;
            } else {
                if (color) { r = Math.min(255, c.r * 1.2); g = Math.min(255, c.g * 1.2); b = Math.min(255, c.b * 1.2); }
                else { const m = 0.35 + 0.65 * c.l; r = 168 * m; g = 255 * m; b = 53 * m; }

                // The freshly revealed edge flickers with random white glyphs.
                if (local < 0.08) { glyph = NOISE[(Math.random() * NOISE.length) | 0]; r = g = b = 255; }

                if (scanOn) { const d = Math.abs(y - scanY); if (d < 3) boost += (1 - d / 3) * 0.7; }

                // Mouse interaction
                if (live && k > 0) {
                    const dx = px - mouse.x, dy = py - mouse.y, d = Math.hypot(dx, dy);
                    if (d < R) {
                        const f = 1 - d / R;
                        if (mode === "glow") {
                            boost += f * f * 0.9 * k; lift += Math.round(f * 3 * k);
                            r += (94 - r) * f * 0.6; g += (242 - g) * f * 0.6; b += (255 - b) * f * 0.6;
                        } else if (d > 0) {           // repel: push characters away
                            px += (dx / d) * f * f * R * 0.4 * k; py += (dy / d) * f * f * R * 0.4 * k;
                            boost += f * 0.3 * k;
                        }
                    }
                }

                // Click ripples: a ring that travels outward and fades.
                for (const rp of ripples) {
                    const age = (now - rp.t0) / 1000;
                    const dx = px - rp.x, dy = py - rp.y, d = Math.hypot(dx, dy) || 1;
                    const w = Math.max(0, 1 - Math.abs(d - age * 380) / 36) * Math.max(0, 1 - age / 1.8) * k;
                    if (w > 0) { boost += w; lift += Math.round(w * 2); px += (dx / d) * w * 8; py += (dy / d) * w * 8; }
                }

                if (boost > 0) {
                    const bo = Math.min(1, boost);
                    r += (255 - r) * bo; g += (255 - g) * bo; b += (255 - b) * bo;
                }
                glyph ||= set[Math.min(n - 1, c.ci + lift)];
                if (glyph === " ") continue;
            }

            ctx.globalAlpha = a;
            ctx.fillStyle = `rgb(${r | 0},${g | 0},${b | 0})`;
            ctx.fillText(glyph, px, py);
        }
    }
    ctx.globalAlpha = 1;

    if (on("particles") && !calm) {
        if (rv < 1.1 && Math.random() < 0.6) spawn(Math.random() * W, Math.min(1, rv / 0.55) * H, 1);
        drawParticles();
    }
}

// ---------- 6. Eyes ----------
// The eyes are animated inside your photo. For each eye we paint over the real iris with the
// eye-white color, paste the iris back shifted toward the cursor, and slide skin-colored lids
// over it for blinks. The edited photo is then converted to characters again.

// Average color of a small patch of the untouched photo.
function sample(x, y) {
    x = clamp(Math.round(x), 1, workW - 2);
    y = clamp(Math.round(y), 1, workH - 2);
    const d = bctx.getImageData(x - 1, y - 1, 3, 3).data;
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < 36; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
    return [r / 9, g / 9, b / 9];
}
const css = (c) => `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;
const lumOf = (c) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];

// Converts landmarks to pixel geometry and picks the repaint colors. Runs after every grid build.
function prepareEyes() {
    if (!face) return;
    const X = (p) => p.x * workW, Y = (p) => p.y * workH;
    for (const e of face.eyes) {
        e.ex = (X(e.a) + X(e.b)) / 2;                                    // eye center
        e.ey = ((Y(e.a) + Y(e.b)) / 2 + (Y(e.up) + Y(e.lo)) / 2) / 2;
        e.rot = Math.atan2(Y(e.b) - Y(e.a), X(e.b) - X(e.a));            // head tilt
        e.rx = Math.hypot(X(e.b) - X(e.a), Y(e.b) - Y(e.a)) / 2 * 0.95;  // eye opening: half width / half height
        e.ry = Math.max(Math.abs(Y(e.up) - Y(e.lo)) / 2 * 1.05, e.rx * 0.18);
        e.ix = X(e.iris); e.iy = Y(e.iris);
        e.ir = Math.hypot(X(e.ring) - e.ix, Y(e.ring) - e.iy);           // iris radius

        const gap = (e.ir + e.rx) / 2;                                   // eye white: the brighter side of the iris
        const l = sample(e.ix - gap, e.iy), r = sample(e.ix + gap, e.iy);
        e.white = lumOf(l) > lumOf(r) ? l : r;
        const up = sample(e.ex, e.ey - e.ry * 1.7), dn = sample(e.ex, e.ey + e.ry * 1.7);
        e.skin = [(up[0] + dn[0]) / 2, (up[1] + dn[1]) / 2, (up[2] + dn[2]) / 2];

        // The block of characters around the eye that needs updating
        const hw = e.rx * 1.1, hh = e.ry * 1.2 + e.rx * Math.abs(Math.sin(e.rot));
        e.gx0 = Math.max(0, Math.floor((e.ex - hw) / workW * cols));
        e.gx1 = Math.min(cols, Math.ceil((e.ex + hw) / workW * cols));
        e.gy0 = Math.max(0, Math.floor((e.ey - hh) / workH * rows));
        e.gy1 = Math.min(rows, Math.ceil((e.ey + hh) / workH * rows));
        e.look = { x: 0, y: 0 };
        e.key = "";
    }
}

// Redraws one eye in the editable photo (iris offset + eyelid), then refreshes its characters.
function renderEye(e, open) {
    const gw = e.gx1 - e.gx0, gh = e.gy1 - e.gy0;
    const bx = e.gx0 / cols * workW, by = e.gy0 / rows * workH;
    const bw = gw / cols * workW, bh = gh / rows * workH;
    wctx.drawImage(base, bx, by, bw, bh, bx, by, bw, bh);               // start from the original pixels

    const TAU = Math.PI * 2;
    const clipToEye = () => { wctx.beginPath(); wctx.ellipse(e.ex, e.ey, e.rx, e.ry, e.rot, 0, TAU); wctx.clip(); };

    if (Math.abs(e.look.x) + Math.abs(e.look.y) > 0.3) {
        const s = e.ir * 1.12, nx = e.ix + e.look.x, ny = e.iy + e.look.y;
        wctx.save();
        clipToEye();                                                    // nothing may leave the eye opening
        wctx.fillStyle = css(e.white);
        wctx.beginPath(); wctx.arc(e.ix, e.iy, s, 0, TAU); wctx.fill(); // erase the iris where it was
        wctx.beginPath(); wctx.arc(nx, ny, s, 0, TAU); wctx.clip();
        wctx.drawImage(base, e.ix - s, e.iy - s, 2 * s, 2 * s, nx - s, ny - s, 2 * s, 2 * s);  // paste it shifted
        wctx.restore();
    }

    if (open < 1) {
        const lid = 1 - open;
        wctx.save();
        wctx.translate(e.ex, e.ey); wctx.rotate(e.rot);
        wctx.beginPath(); wctx.ellipse(0, 0, e.rx, e.ry, 0, 0, TAU); wctx.clip();
        wctx.fillStyle = css(e.skin);
        wctx.fillRect(-e.rx, -e.ry, e.rx * 2, e.ry * lid * 1.4);                    // upper lid comes down
        wctx.fillRect(-e.rx, e.ry - e.ry * lid * 0.6, e.rx * 2, e.ry * lid * 0.6 + 1); // lower lid rises
        if (lid > 0.75) {                                                           // lash line when shut
            wctx.globalAlpha = (lid - 0.75) * 4;
            wctx.strokeStyle = css(e.skin.map((c) => c * 0.4));
            wctx.lineWidth = Math.max(1, e.ry * 0.3);
            wctx.beginPath(); wctx.moveTo(-e.rx, e.ry * 0.4); wctx.lineTo(e.rx, e.ry * 0.4); wctx.stroke();
        }
        wctx.restore();
    }

    // Shrink the edited region back to one pixel per character and update those cells.
    sctx.drawImage(work, bx, by, bw, bh, e.gx0, e.gy0, gw, gh);
    const d = sctx.getImageData(e.gx0, e.gy0, gw, gh).data;
    const len = CHARSETS[$("charset").value].length, contrast = v("contrast"), bright = v("brightness");
    for (let yy = 0; yy < gh; yy++) {
        for (let xx = 0; xx < gw; xx++) {
            const i = (yy * gw + xx) * 4;
            shade(cells[(e.gy0 + yy) * cols + e.gx0 + xx], d[i], d[i + 1], d[i + 2], contrast, bright, len);
        }
    }
}

// Runs every frame: decides where each eye looks and whether it is blinking.
function updateEyes(now, t, active) {
    if (!face || !face.eyes.length) return;

    let open = 1;                                   // 1 = fully open, 0 = shut
    if (active) {
        if (blink.next === 0) blink.next = now + 1500;
        if (now > blink.next) { blink.start = now; blink.next = now + 2500 + Math.random() * 3500; }
        const bt = (now - blink.start) / 180;       // a blink lasts 180 ms
        if (bt >= 0 && bt < 1) open = Math.abs(2 * bt - 1);
    }

    face.eyes.forEach((e, i) => {
        let gx = 0, gy = 0;                         // gaze direction from -1 to 1
        if (active) {
            if (mouse.active) {
                const mx = mouse.x / canvas.width * workW, my = mouse.y / canvas.height * workH;
                gx = clamp((mx - e.ix) / (workW * 0.25), -1, 1);
                gy = clamp((my - e.iy) / (workH * 0.25), -1, 1);
            } else {                                // cursor away: a slow, subtle wander
                gx = Math.sin(t * 0.6 + i * 0.4) * 0.6;
                gy = Math.cos(t * 0.45) * 0.4;
            }
        }
        // The iris can only travel a little inside the eye opening; ease toward the target.
        e.look.x += (gx * e.rx * 0.33 - e.look.x) * 0.15;
        e.look.y += (gy * e.ry * 0.4 - e.look.y) * 0.15;

        const key = `${Math.round(e.look.x * 4)}|${Math.round(e.look.y * 4)}|${Math.round(open * 20)}`;
        if (key !== e.key) { e.key = key; renderEye(e, open); }   // only redraw when something changed
    });
}

// ---------- 7. Particles ----------
function spawn(x, y, count) {
    for (let i = 0; i < count && particles.length < 200; i++) {
        particles.push({
            x, y, vx: (Math.random() - 0.5) * 1.5, vy: -0.5 - Math.random() * 1.5,
            life: 1, ch: NOISE[(Math.random() * NOISE.length) | 0],
        });
    }
}

function drawParticles() {
    ctx.textAlign = "center";
    ctx.font = `${chh}px "JetBrains Mono", monospace`;
    particles = particles.filter((p) => (p.life -= 0.02) > 0);
    for (const p of particles) {
        p.x += p.vx; p.y += p.vy;
        ctx.globalAlpha = p.life;
        ctx.fillStyle = "#8b5cf6";
        ctx.fillText(p.ch, p.x, p.y);
    }
    ctx.globalAlpha = 1;
}

// ---------- 8. Input & export ----------
function setMouse(e) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width) return;
    mouse.x = (e.clientX - rect.left) * canvas.width / rect.width;
    mouse.y = (e.clientY - rect.top) * canvas.height / rect.height;
    mouse.active = true;
}

window.addEventListener("pointermove", setMouse);       // eyes follow the cursor even outside the canvas
document.documentElement.addEventListener("pointerleave", () => (mouse.active = false));

canvas.addEventListener("pointerdown", (e) => {
    setMouse(e);
    if ($("mode").value === "off") return;
    ripples.push({ x: mouse.x, y: mouse.y, t0: performance.now() });
    if (on("particles") && !calm) spawn(mouse.x, mouse.y, 25);
});

$("replay").addEventListener("click", replay);

$("download").addEventListener("click", () => {
    if (!cells.length) return;
    canvas.toBlob((blob) => {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = "ascii-soul.png";
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
});

$("reset").addEventListener("click", () => {
    img = null; cells = []; face = null; particles = []; ripples = [];
    $("photoInput").value = "";
    $("preview").hidden = true;
    canvas.width = canvas.height = 0;
    placeholder.style.display = "";
    $("status").textContent = "Photos are processed in your browser and never uploaded.";
});

requestAnimationFrame(frame);
