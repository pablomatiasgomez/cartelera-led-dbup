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

## Loading the sign
Tested on a DBUP Serie 16, model 16105 (105 × 16 LEDs). The same steps are shown in the app
(welcome screen and the *Cartel* page).

1. **Card:** SD / MicroSD up to 1 GB, formatted FAT (FAT16). A card that already worked in the sign can be reused as is.
2. **File:** generate the `.bin` and copy it to the root of the card. Use a short name without spaces or
   accents (e.g. `BASE.BIN`); several `.bin` files can live on the same card.
3. With the sign **off**, insert the card.
4. **Power on:** a green screen shows the name of the first `.bin`. The button moves to the next one; after
   a few seconds the sign loads the one on screen.
5. A hex counter runs from `0x000000` to about `0x008000` + the file size, in 128-byte steps
   (a 3025-byte file ends at `0x008C00`). When the first screen appears, it is done.
6. Power off, remove the card, power on again.

The `.bin` cannot be opened again for editing: keep the project too (*Guardar proyecto*, a `.zip`).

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

## Display time precision
The sign stores the time in tenths of a second only below 1 s. From 1 s to 99.9 s it keeps whole
seconds (1.5 s plays as 1 s, 12.5 s as 12 s), and from 100 s up it keeps whole tens of seconds. This
matches the original program; a test `.bin` made by it (0.7, 0.9, 0.3, 1.5, 0, 5 and 12.5 s, all
rotation types) is byte-identical to what this app writes.

## Disclaimer
Independent, unofficial project, not affiliated with DBUP Electrónica or Binaryst.
The file format and behaviour were reimplemented to keep using a sign the author owns.
