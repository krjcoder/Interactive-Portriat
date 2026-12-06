# ASCII Soul

Turn your photo into a living piece of art.

ASCII Soul converts an uploaded portrait into a colored, animated ASCII artwork. The portrait is generated on screen like a computer is drawing it, reacts to your mouse, and the eyes in your photo follow your cursor and blink.

Built with plain HTML, CSS and JavaScript. No frameworks, no paid APIs, no server.

## Privacy

Your photo is processed entirely in your browser. It is never uploaded or stored anywhere.

The only network requests are for the face-detection library and model, which are downloaded from public CDNs the first time you upload a photo (see "Requirements").

## Files

| File | Purpose |
| --- | --- |
| `index.html` | Page structure, upload button and controls panel |
| `style.css` | Dark theme with neon green, cyan and purple accents; responsive layout |
| `script.js` | Everything else: ASCII conversion, animation, interaction, eyes, export |

## How to run

1. Put the three files in the same folder.
2. Open `index.html` in a modern browser (Chrome, Edge, Firefox or Safari).
3. Click **Upload your photo** and choose a JPG, PNG or WebP image.

If your browser blocks anything when opening the file directly, serve the folder instead:

```
python3 -m http.server 8000
```

Then visit `http://localhost:8000`.

## Requirements

- A modern browser with Canvas and WebAssembly support.
- An internet connection on first use, to load:
  - MediaPipe Tasks Vision from `cdn.jsdelivr.net`
  - The Face Landmarker model from `storage.googleapis.com`
  - The JetBrains Mono font from Google Fonts (optional, falls back to any monospace font)

Without the face model the portrait still works, but the eyes stay still.

## Features

**Photo to ASCII.** Each character represents a small block of the photo. Brighter areas get denser characters (`@`, `%`, `#`), darker areas get lighter ones, and characters keep the photo's colors if you want.

**Cinematic reveal.** The portrait starts as scattered flickering characters and is generated from top to bottom. Optional scan line, glitch rows and drifting particles add to the effect. Press **Replay** to watch it again.

**Mouse interaction.**
- *Glow*: characters near the cursor brighten, shift toward cyan and become denser.
- *Repel*: characters are pushed away from the cursor.
- *Off*: no cursor effects.
- Clicking or tapping sends a ripple across the portrait (not in Off mode).

**Animated eyes in your photo.** MediaPipe Face Landmarker finds each eye's corners, eyelids and iris. The real iris from your photo is moved toward the cursor inside the eye opening, and skin-colored eyelids close for natural blinks. When the cursor is away, the eyes drift slowly.

**Export.** **Download PNG** saves the current frame. **Reset** clears everything so you can upload another photo.

## Controls

| Control | What it does |
| --- | --- |
| Character density | Number of characters across the portrait (more = more detail, slower) |
| Character size | Size of each character |
| Contrast / Brightness | Adjust how the photo maps to characters |
| Character set | Classic, Blocks or Binary |
| Use photo colors | Color from the photo, or neon green only |
| Animation speed | Speed of the reveal, scan line and glitch |
| Interaction intensity | Strength of glow, repel and ripple effects |
| Mouse mode | Glow, Repel or Off |
| Animated eyes, Scan line, Glitch, Particles | Turn each effect on or off |

## Tips for best results

- Use a front-facing, well-lit portrait where both eyes are clearly visible.
- Try a density of 130 or more to make the eye movement easier to see.
- If it feels slow, especially on a phone, lower the density.
- Raise contrast a little for photos that look washed out.

## How it works

`script.js` is split into numbered sections:

1. **Setup**: shared variables and helpers.
2. **Upload**: loads the image and runs face detection.
3. **Build the character grid**: shrinks the photo to one pixel per character and stores each character's color, brightness and reveal time.
4. **Face landmarks**: loads MediaPipe and returns each eye's landmarks.
5. **Render loop**: draws every character each frame using `requestAnimationFrame`, applying the reveal, scan line, glitch, mouse effects and ripples.
6. **Eyes**: edits the iris and eyelids in a hi-res copy of the photo, then updates the characters around each eye.
7. **Particles**: small drifting characters.
8. **Input and export**: pointer events, PNG download and reset.

## Accessibility

- Controls are keyboard accessible with visible focus outlines.
- If your system is set to reduce motion, the portrait appears immediately and glitch and particle effects are turned off.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| "The face model couldn't load" | Check your internet connection and reload the page, then upload again |
| "No face found" | Use a clearer, front-facing photo with the eyes visible |
| Eyes look slightly off | Try a higher density or a sharper, more evenly lit photo |
| Animation is slow | Lower character density or size |
| Font looks different | The Google Font did not load; the page falls back to a system monospace font |

## Possible next steps

- Drag and drop upload
- Webcam mode for live portraits
- Animated GIF or video export
- More character sets and color themes
