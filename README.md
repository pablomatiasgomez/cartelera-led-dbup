# Cartel LED DBUP — web editor

A browser replacement for the 2013 Windows program "CartelDbup v7.0" (DBUP Electrónica / Binaryst)
used to program DBUP bus LED signs through a memory card.

**Use it online:** https://carteleraleddbup.pablomatiasgomez.com.ar/ (also at https://pablomatiasgomez.github.io/cartelera-led-dbup/)

Plain HTML + JS + CSS: **no server, no build step, nothing is uploaded**.
Open `index.html` directly (double click), or serve the folder from any static host
(e.g. GitHub Pages).

## What it does
- **Open** a project folder made by the original program (the folder with `<Name>.dbupm` and `Pantallas/`),
  or a `.zip` saved by this app.
- **Edit screens** (2800 × 16 LEDs): point, line, rectangle, frame, erase/invert area, select + copy/cut/paste,
  text with the 57 original bitmap fonts, shift, import an image, undo/redo (Ctrl+Z / Ctrl+Y).
- **Edit sequences**: memory position, advertising flag, screens with display time, rotation
  (none / all / top / bottom), rotation start column and speed (0–7), with an animated preview
  that follows the original simulator (`Render.cs`) and the time rounding the sign applies.
- **Generate `.bin`** for the memory card — byte-for-byte identical to the original program's output.
- **Save project** as a `.zip` with the original folder layout (`Name/Name.dbupm`, `Name/Pantallas/*.bmp`,
  `Name/Temp/`, plus the `.bin`), so it can still be opened by the Windows program.
- Work is autosaved in the browser (localStorage); the welcome screen offers to continue.

## Files
| File | Purpose |
|---|---|
| `js/binEncoder.js` | `.bin` format encoder (port of `Zipper.cs`, format documented at the top) |
| `js/model.js` | `.dbupm` XML read/write, project model |
| `js/fonts.js`, `js/fonts-data.js` | bitmap fonts (`fonts-data.js` bundles, as base64, the font files shipped with the original installer) |
| `js/editor.js` | screen editor canvas |
| `js/preview.js` | LED drawing and sequence simulation |
| `js/zip.js` | minimal zip reader/writer |
| `js/app.js` | UI |
| `test/verify.mjs` | `node test/verify.mjs <project folder>` — re-encodes a project made by the original program and compares with its `.bin` |

## Not ported
- Serial-port (COM) communication with the sign — the card is used instead.
- RGB palette projects (only monochrome, which is what this sign uses).
- Importing `.bus` files from program versions older than 7.0.

## Open questions
- **Sub-second times such as 0.7 s / 0.9 s.** The original converts the display time with
  `(int)(time * 10f)` in single precision. Depending on how .NET evaluated that, it may have written
  6 instead of 7 for 0.7 s. This app assumes 7; `LEGACY_X87_TIME_TRUNCATION` in `js/binEncoder.js`
  switches to the other behaviour. A `.bin` made by the original program with those times
  (checked with `test/verify.mjs`) will settle it.

## Disclaimer
Independent, unofficial project, not affiliated with DBUP Electrónica or Binaryst.
The file format and behaviour were reimplemented to keep using a sign the author owns.
