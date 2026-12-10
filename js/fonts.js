/*
 * Bitmap fonts of the original program ("Grafse.com.ar" format) and text rendering,
 * ported from FontManager.cs / TFont.cs.
 *
 * File: 16-byte header, then 256 glyphs x (32 bytes top half + 32 bytes bottom half).
 * Glyph: top[1] = first column ("desde"), top[2] = width ("ancho"), then 18 columns:
 * top[k+3] = rows 0-7 (bit 0 = row 0), bottom[k+3] = rows 8-15.
 */
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.DbupFonts = m;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function parseFont(bytes) {
    if (bytes.length < 8200) throw new Error('fuente inválida');
    const glyphs = [];
    for (let j = 0; j < 256; j++) {
      const o = 16 + j * 64;
      if (o + 64 > bytes.length) { glyphs.push({ from: 0, width: 0, top: new Uint8Array(23), bottom: new Uint8Array(23) }); continue; }
      const top = new Uint8Array(23), bottom = new Uint8Array(23);
      for (let k = 0; k < 18; k++) { top[k] = bytes[o + k + 3]; bottom[k] = bytes[o + 32 + k + 3]; }
      glyphs.push({ from: bytes[o + 1], width: bytes[o + 2], top, bottom });
    }
    return glyphs;
  }

  function b64ToBytes(b64) {
    const s = atob(b64);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }

  let cache = null;
  /** @returns [{name, glyphs}] from window.DBUP_FONT_FILES */
  function loadBundled() {
    if (cache) return cache;
    const files = (typeof window !== 'undefined' && window.DBUP_FONT_FILES) || [];
    cache = files.map(f => ({ name: f.name, glyphs: parseFont(b64ToBytes(f.data)) }));
    return cache;
  }

  /**
   * Renders text like FontManager.drawText: lays out glyph columns, then crops the result
   * to the bounding box of lit pixels.
   * @returns {w, h, pixels: Uint8Array(w*h)} or null if nothing is lit.
   */
  function renderText(text, glyphs, spacing, maxWidth = 2800) {
    if (!text) return null;
    const cols = []; // each: 16-bit column mask
    let x = 0;
    for (const ch of text) {
      let code = ch.charCodeAt(0);
      if (code > 255) code = 63; // '?'
      const g = glyphs[code];
      const w = g.width === 0 ? 3 : g.width;
      for (let c = Math.max(g.from - 1, 0); c < g.from + w - 1; c++) {
        if (x > maxWidth - 1) break;
        cols[x] = c < 23 ? (g.top[c] | (g.bottom[c] << 8)) : 0;
        x++;
      }
      x += spacing;
    }
    let minX = Infinity, maxX = -1, minY = Infinity, maxY = -1;
    for (let i = 0; i < cols.length; i++) {
      const m = cols[i] || 0;
      if (!m) continue;
      minX = Math.min(minX, i); maxX = Math.max(maxX, i);
      for (let y = 0; y < 16; y++) if (m & (1 << y)) { minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    }
    if (maxX < 0) return null;
    const w = maxX - minX + 1, h = maxY - minY + 1;
    const pixels = new Uint8Array(w * h);
    for (let i = 0; i < w; i++) {
      const m = cols[minX + i] || 0;
      for (let j = 0; j < h; j++) pixels[j * w + i] = (m >> (minY + j)) & 1;
    }
    return { w, h, pixels };
  }

  return { parseFont, loadBundled, renderText };
});
