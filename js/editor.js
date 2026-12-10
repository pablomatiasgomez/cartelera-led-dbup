/*
 * Screen editor: a 2800 x 16 LED canvas with the tools of the original program
 * (Dibujador.cs): point, line, filled rectangle, frame, erase area, invert area,
 * copy/cut/paste, text with the bitmap fonts, clear, undo/redo.
 */
(function (root) {
  'use strict';
  const W = 2800, H = 16;

  const TOOLS = {
    pencil: 'Clic: prender/apagar un LED. Arrastrar: dibujar. Clic derecho: apagar.',
    line: 'Arrastrá para trazar una línea.',
    rect: 'Arrastrá para dibujar un rectángulo relleno.',
    frame: 'Arrastrá para dibujar un marco.',
    erase: 'Arrastrá para borrar un área.',
    invert: 'Arrastrá para invertir un área.',
    select: 'Arrastrá para seleccionar un área (luego Copiar o Cortar).',
    text: 'Escribí el texto arriba y hacé clic donde quieras ubicarlo.',
    paste: 'Hacé clic donde quieras pegar.',
  };

  class ScreenEditor {
    constructor(opts) {
      this.scroll = opts.scroll;       // scrollable container
      this.sizer = opts.sizer;         // element giving the full scroll width
      this.stage = opts.stage;         // sticky, viewport-sized stage holding the canvases
      this.ruler = opts.ruler;         // canvas
      this.canvas = opts.canvas;       // LED canvas
      this.overlay = opts.overlay;     // overlay canvas
      this.onChange = opts.onChange || (() => {});
      this.onStatus = opts.onStatus || (() => {});
      this.onHistory = opts.onHistory || (() => {});
      this.zoom = 9;
      this.tool = 'pencil';
      this.signWidth = 105;
      this.signHeight = 16;
      this.colors = { on: '#ffd400', off: '#1a1a1a' };
      this.text = { glyphs: null, spacing: 1, value: '' };
      this.clipboard = null;
      this.selection = null;
      this.history = new WeakMap();
      this.screen = null;
      this.hover = null;
      this.drag = null;
      this._bind();
      this._resize();
      this.scroll.addEventListener('scroll', () => this.redraw(), { passive: true });
      if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => { this._resize(); this.redraw(); }).observe(this.scroll);
    }

    // ---------- configuration ----------
    setSign(width, height) { this.signWidth = width; this.signHeight = height; this.redraw(); }
    setColors(on, off) { this.colors = { on, off }; this._sprites = null; this.redraw(); }
    setZoom(z) {
      const center = (this.scroll.scrollLeft + this.scroll.clientWidth / 2) / (this.zoom);
      this.zoom = z; this._sprites = null; this._resize();
      this.scroll.scrollLeft = center * z - this.scroll.clientWidth / 2;
      this.redraw();
    }
    setTool(t) {
      this.tool = t;
      if (t !== 'select') this.selection = null;
      this.onStatus({ help: TOOLS[t] });
      this._drawOverlay();
    }
    setText(opts) { Object.assign(this.text, opts); this._ghost = null; this._drawOverlay(); }
    setScreen(screen) {
      this.screen = screen;
      this.selection = null;
      if (screen && !this.history.has(screen)) this.history.set(screen, { undo: [], redo: [] });
      this._resize();
      this.redraw();
      this._emitHistory();
    }

    // ---------- history ----------
    _hist() { return this.screen && this.history.get(this.screen); }
    _snapshot() {
      const h = this._hist();
      if (!h) return;
      h.undo.push(this.screen.pixels.slice());
      if (h.undo.length > 200) h.undo.shift();
      h.redo = [];
      this._emitHistory();
    }
    _emitHistory() {
      const h = this._hist();
      this.onHistory({ canUndo: !!(h && h.undo.length), canRedo: !!(h && h.redo.length) });
    }
    undo() {
      const h = this._hist();
      if (!h || !h.undo.length) return;
      h.redo.push(this.screen.pixels.slice());
      this.screen.pixels.set(h.undo.pop());
      this._changed(); this._emitHistory();
    }
    redo() {
      const h = this._hist();
      if (!h || !h.redo.length) return;
      h.undo.push(this.screen.pixels.slice());
      this.screen.pixels.set(h.redo.pop());
      this._changed(); this._emitHistory();
    }
    _changed() { this.redraw(); this.onChange(this.screen); }

    // ---------- operations ----------
    clearAll() { if (!this.screen) return; this._snapshot(); this.screen.pixels.fill(0); this._changed(); }
    shift(dx) {
      if (!this.screen) return;
      this._snapshot();
      const src = this.screen.pixels.slice(), px = this.screen.pixels;
      px.fill(0);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const nx = x + dx;
        if (nx >= 0 && nx < W) px[y * W + nx] = src[y * W + x];
      }
      this._changed();
    }
    shiftVertical(dy) {
      if (!this.screen) return;
      this._snapshot();
      const src = this.screen.pixels.slice(), px = this.screen.pixels;
      px.fill(0);
      for (let y = 0; y < H; y++) {
        const ny = y + dy;
        if (ny >= 0 && ny < H) px.set(src.subarray(y * W, y * W + W), ny * W);
      }
      this._changed();
    }
    copy(cut = false) {
      if (!this.screen || !this.selection) return false;
      const { x0, y0, x1, y1 } = this.selection;
      const w = x1 - x0 + 1, h = y1 - y0 + 1, pixels = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) pixels[y * w + x] = this.screen.pixels[(y0 + y) * W + x0 + x];
      this.clipboard = { w, h, pixels };
      if (cut) { this._snapshot(); this._fill(this.selection, 0); this._changed(); }
      return true;
    }
    /** Stamps a {w,h,pixels} block (opaque, like the original) at x,y. */
    stamp(block, x, y) {
      this._snapshot();
      for (let j = 0; j < block.h; j++) for (let i = 0; i < block.w; i++) {
        const X = x + i, Y = y + j;
        if (X >= 0 && X < W && Y >= 0 && Y < H) this.screen.pixels[Y * W + X] = block.pixels[j * block.w + i];
      }
      this._changed();
    }
    importBlock(block) { this.stamp(block, 0, 0); }

    _fill(r, v) {
      for (let y = r.y0; y <= r.y1; y++) for (let x = r.x0; x <= r.x1; x++) this.screen.pixels[y * W + x] = v;
    }
    _invert(r) {
      for (let y = r.y0; y <= r.y1; y++) for (let x = r.x0; x <= r.x1; x++) this.screen.pixels[y * W + x] ^= 1;
    }
    _frame(r) {
      for (let x = r.x0; x <= r.x1; x++) { this.screen.pixels[r.y0 * W + x] = 1; this.screen.pixels[r.y1 * W + x] = 1; }
      for (let y = r.y0; y <= r.y1; y++) { this.screen.pixels[y * W + r.x0] = 1; this.screen.pixels[y * W + r.x1] = 1; }
    }
    static linePoints(a, b) {
      const pts = [];
      let x0 = a.x, y0 = a.y;
      const dx = Math.abs(b.x - x0), dy = -Math.abs(b.y - y0), sx = x0 < b.x ? 1 : -1, sy = y0 < b.y ? 1 : -1;
      let err = dx + dy;
      for (;;) {
        pts.push({ x: x0, y: y0 });
        if (x0 === b.x && y0 === b.y) break;
        const e2 = 2 * err;
        if (e2 >= dy) { err += dy; x0 += sx; }
        if (e2 <= dx) { err += dx; y0 += sy; }
      }
      return pts;
    }
    _rect(a, b) {
      return { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) };
    }

    // ---------- rendering ----------
    // The canvases are only as wide as the visible area (a 2800-column canvas at a useful
    // zoom exceeds GPU limits and becomes extremely slow); we draw the visible columns.
    _resize() {
      const p = this.zoom;
      const viewW = Math.max(100, this.scroll.clientWidth || 800);
      this.sizer.style.width = W * p + 'px';
      this.stage.style.width = viewW + 'px';
      for (const c of [this.canvas, this.overlay]) {
        if (c.width !== viewW) c.width = viewW;
        if (c.height !== H * p) c.height = H * p;
      }
      if (this.ruler.width !== viewW) this.ruler.width = viewW;
      this.ruler.height = 18;
    }
    get _sx() { return this.scroll.scrollLeft; }
    _visibleCols() {
      const p = this.zoom;
      const first = Math.max(0, Math.floor(this._sx / p));
      const last = Math.min(W - 1, Math.ceil((this._sx + this.canvas.width) / p));
      return [first, last];
    }
    _getSprites() {
      if (!this._sprites) this._sprites = DbupPreview.makeLedSprites(this.zoom, this.colors.on, this.colors.off);
      return this._sprites;
    }
    redraw() {
      const ctx = this.canvas.getContext('2d');
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
      if (this.screen) {
        const s = this._getSprites(), p = this.zoom, sx = this._sx;
        const [a, b] = this._visibleCols();
        for (let y = 0; y < H; y++) for (let x = a; x <= b; x++)
          ctx.drawImage(this.screen.pixels[y * W + x] ? s.on : s.off, x * p - sx, y * p);
      }
      this._drawOverlay();
      this._drawRuler();
    }
    _drawCell(x, y) {
      const s = this._getSprites();
      this.canvas.getContext('2d').drawImage(this.screen.pixels[y * W + x] ? s.on : s.off, x * s.pitch - this._sx, y * s.pitch);
    }
    _drawRuler() {
      const g = this.ruler.getContext('2d'), p = this.zoom;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, this.ruler.width, this.ruler.height);
      g.setTransform(1, 0, 0, 1, -this._sx, 0);
      g.font = '10px system-ui, sans-serif';
      g.textBaseline = 'top';
      const [a, b] = this._visibleCols();
      for (let x = Math.max(0, a - 5); x <= b; x++) {
        const col = x + 1;
        if (col === 1 || col % 10 === 0) {
          g.fillStyle = '#8a93a6';
          g.fillRect(x * p + p / 2, 12, 1, 6);
          if (p >= 6 || col % 50 === 0) g.fillText(String(col), x * p + p / 2 + 2, 1);
        }
      }
      g.fillStyle = '#ffb020';
      g.fillRect(this.signWidth * p - 1, 0, 2, 18);
      g.setTransform(1, 0, 0, 1, 0, 0);
    }
    _drawOverlay() {
      const g = this.overlay.getContext('2d'), p = this.zoom;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, this.overlay.width, this.overlay.height);
      g.setTransform(1, 0, 0, 1, -this._sx, 0);
      // outside the visible sign: dim it
      g.fillStyle = 'rgba(8,10,16,0.45)';
      g.fillRect(this.signWidth * p, 0, (W - this.signWidth) * p, H * p);
      if (this.signHeight < H) g.fillRect(0, this.signHeight * p, this.signWidth * p, (H - this.signHeight) * p);
      g.fillStyle = '#ffb020';
      g.fillRect(this.signWidth * p - 1, 0, 2, H * p);
      if (!this.screen) return;

      const rectPath = r => g.strokeRect(r.x0 * p + 0.5, r.y0 * p + 0.5, (r.x1 - r.x0 + 1) * p - 1, (r.y1 - r.y0 + 1) * p - 1);
      if (this.selection) {
        g.setLineDash([4, 3]); g.strokeStyle = '#4fc3ff'; g.lineWidth = 1; rectPath(this.selection); g.setLineDash([]);
      }
      if (this.drag && this.drag.end && this.tool !== 'pencil') {
        const a = this.drag.start, b = this.drag.end;
        g.fillStyle = 'rgba(79,195,255,0.45)';
        if (this.tool === 'line') {
          for (const pt of ScreenEditor.linePoints(a, b)) g.fillRect(pt.x * p, pt.y * p, p, p);
        } else {
          const r = this._rect(a, b);
          if (this.tool === 'frame') {
            g.strokeStyle = 'rgba(79,195,255,0.9)'; g.lineWidth = Math.max(1, p - 2);
            g.strokeRect((r.x0 + 0.5) * p, (r.y0 + 0.5) * p, (r.x1 - r.x0) * p, (r.y1 - r.y0) * p);
          } else {
            g.fillStyle = { rect: 'rgba(255,212,0,0.35)', erase: 'rgba(255,80,80,0.3)', invert: 'rgba(180,120,255,0.35)', select: 'rgba(79,195,255,0.15)' }[this.tool];
            g.fillRect(r.x0 * p, r.y0 * p, (r.x1 - r.x0 + 1) * p, (r.y1 - r.y0 + 1) * p);
            g.strokeStyle = '#4fc3ff'; g.lineWidth = 1; rectPath(r);
          }
        }
      }
      const ghost = this._currentGhost();
      if (ghost && this.hover) {
        const { x, y } = this.hover;
        for (let j = 0; j < ghost.h; j++) for (let i = 0; i < ghost.w; i++) {
          g.fillStyle = ghost.pixels[j * ghost.w + i] ? 'rgba(79,195,255,0.9)' : 'rgba(79,195,255,0.12)';
          g.fillRect((x + i) * p, (y + j) * p, p, p);
        }
      } else if (this.hover) {
        g.strokeStyle = 'rgba(255,255,255,0.7)'; g.lineWidth = 1;
        g.strokeRect(this.hover.x * p + 0.5, this.hover.y * p + 0.5, p - 1, p - 1);
      }
      g.setTransform(1, 0, 0, 1, 0, 0);
    }
    _currentGhost() {
      if (this.tool === 'paste') return this.clipboard;
      if (this.tool === 'text') {
        if (!this.text.glyphs || !this.text.value) return null;
        const key = this.text.value + '\u0000' + this.text.spacing + '\u0000' + this.text.fontName;
        if (!this._ghost || this._ghost.key !== key) {
          this._ghost = { key, block: DbupFonts.renderText(this.text.value, this.text.glyphs, this.text.spacing) };
        }
        return this._ghost.block;
      }
      return null;
    }
    textSize() { const b = this.tool === 'text' && this._currentGhost(); return b ? { w: b.w, h: b.h } : null; }

    // ---------- input ----------
    _cell(e) {
      const r = this.canvas.getBoundingClientRect();
      const x = Math.floor((e.clientX - r.left + this._sx) / this.zoom);
      const y = Math.floor((e.clientY - r.top) / this.zoom);
      return { x: Math.max(0, Math.min(W - 1, x)), y: Math.max(0, Math.min(H - 1, y)) };
    }
    _bind() {
      const el = this.overlay;
      el.addEventListener('contextmenu', e => e.preventDefault());
      el.addEventListener('pointerdown', e => {
        if (!this.screen) return;
        el.setPointerCapture(e.pointerId);
        const c = this._cell(e);
        if (this.tool === 'pencil') {
          this._snapshot();
          const v = e.button === 2 ? 0 : (this.screen.pixels[c.y * W + c.x] ? 0 : 1);
          this.drag = { start: c, last: c, value: v };
          this.screen.pixels[c.y * W + c.x] = v;
          this._drawCell(c.x, c.y);
        } else if (this.tool === 'text' || this.tool === 'paste') {
          const b = this._currentGhost();
          if (b) this.stamp(b, c.x, c.y);
        } else {
          this.drag = { start: c, end: c };
          if (this.tool === 'select') this.selection = null;
        }
        this._drawOverlay();
      });
      el.addEventListener('pointermove', e => {
        if (!this.screen) return;
        const c = this._cell(e);
        this.hover = c;
        this.onStatus({ col: c.x + 1, row: c.y + 1 });
        if (this.drag && this.tool === 'pencil') {
          for (const pt of ScreenEditor.linePoints(this.drag.last, c)) {
            this.screen.pixels[pt.y * W + pt.x] = this.drag.value;
            this._drawCell(pt.x, pt.y);
          }
          this.drag.last = c;
        } else if (this.drag) this.drag.end = c;
        this._drawOverlay();
      });
      el.addEventListener('pointerleave', () => { this.hover = null; this._drawOverlay(); this.onStatus({ col: null }); });
      const finish = () => {
        if (!this.drag) return;
        const d = this.drag;
        this.drag = null;
        if (this.tool === 'pencil') { this.onChange(this.screen); this._drawOverlay(); return; }
        const r = this._rect(d.start, d.end || d.start);
        if (this.tool === 'select') { this.selection = r; this._drawOverlay(); return; }
        this._snapshot();
        if (this.tool === 'line') for (const pt of ScreenEditor.linePoints(d.start, d.end)) this.screen.pixels[pt.y * W + pt.x] = 1;
        else if (this.tool === 'rect') this._fill(r, 1);
        else if (this.tool === 'erase') this._fill(r, 0);
        else if (this.tool === 'invert') this._invert(r);
        else if (this.tool === 'frame') this._frame(r);
        this._changed();
      };
      el.addEventListener('pointerup', finish);
      el.addEventListener('pointercancel', finish);
    }
  }

  root.DbupEditor = { ScreenEditor, TOOLS };
})(typeof self !== 'undefined' ? self : this);
