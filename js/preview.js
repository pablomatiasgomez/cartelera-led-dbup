/*
 * LED drawing + sequence simulation, ported from Render.cs.
 */
(function (root) {
  'use strict';
  const W = 2800;

  // Render.AvanzarSimulacion: delay per column for each speed
  const SPEED_MS = { 1: 200, 2: 160, 3: 120, 4: 80, 5: 40, 6: 30, 7: 20 };

  /** Pre-rendered LED sprites for a given pitch and colors. */
  function makeLedSprites(pitch, onColor, offColor) {
    const mk = color => {
      const c = document.createElement('canvas');
      c.width = c.height = pitch;
      const g = c.getContext('2d');
      g.fillStyle = '#000';
      g.fillRect(0, 0, pitch, pitch);
      g.fillStyle = color;
      g.beginPath();
      const r = Math.max(1, pitch * 0.4);
      g.arc(pitch / 2, pitch / 2, r, 0, Math.PI * 2);
      g.fill();
      return c;
    };
    return { on: mk(onColor), off: mk(offColor), pitch };
  }

  /** Draws a w x h frame (Uint8Array, index y*stride+x) onto ctx. */
  function drawFrame(ctx, sprites, frame, w, h, stride = w, x0 = 0) {
    const p = sprites.pitch;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        ctx.drawImage(frame[y * stride + x0 + x] ? sprites.on : sprites.off, x * p, y * p);
  }

  function rowsFor(rotation, height) {
    const rc = DbupModel.rotationConfig(height);
    switch (rotation) {
      case DbupModel.ROT.TOP: return [0, rc.top];
      case DbupModel.ROT.BOTTOM: return [rc.top, rc.top + rc.bottom];
      default: return [0, height];
    }
  }

  /**
   * Simulates what the sign shows for a sequence.
   * opts: {width, height, spacing, getPixels(screenName) -> Uint8Array, onFrame(frame, itemIndex)}
   */
  class Simulator {
    constructor(opts) {
      Object.assign(this, opts);
      this.frame = new Uint8Array(this.width * this.height);
      this.raf = 0;
      this.running = false;
    }

    /** Static view of one item (no animation), like the "C" mode in Render. */
    showItem(item) {
      this.stop();
      const px = this.getPixels(item.screen);
      this._load(px);
      this.onFrame(this.frame, -1);
    }

    _load(px) {
      for (let y = 0; y < this.height; y++)
        for (let x = 0; x < this.width; x++) this.frame[y * this.width + x] = px ? px[y * W + x] : 0;
    }

    play(items) {
      this.stop();
      if (!items.length) return;
      this.items = items;
      this.index = -1;
      this.spacingCount = 0;
      this.running = true;
      this._next(performance.now());
      const loop = now => {
        if (!this.running) return;
        this._update(now);
        this.raf = requestAnimationFrame(loop);
      };
      this.raf = requestAnimationFrame(loop);
    }

    stop() {
      this.running = false;
      cancelAnimationFrame(this.raf);
    }

    _next(now) {
      this.index = (this.index + 1) % this.items.length;
      const it = this.items[this.index];
      this.cfg = it;
      this.px = this.getPixels(it.screen);
      this._load(this.px);
      this.x0 = Math.min(Math.max(it.column - 1, 0), this.width - 1);
      [this.y0, this.y1] = rowsFor(it.rotation, this.height);
      this.colActual = this.width - 1;
      // LimiteSimulacion: last lit column inside the rotating rows, at least the sign width
      let last = 0;
      if (this.px) for (let x = 0; x < W; x++)
        for (let y = this.y0; y < this.y1; y++) if (this.px[y * W + x]) last = x;
      this.limit = Math.max(last, this.width);
      this.itemStart = now;
      this.lastStep = now;
      const t = DbupBin.effectiveTime(it.time);
      this.duration = t === 0 ? Infinity : t * 1000;
      this.onFrame(this.frame, this.index);
    }

    _update(now) {
      const it = this.cfg;
      let changed = false;
      if (it.speed && it.rotation !== DbupModel.ROT.NONE && this.px) {
        const ms = SPEED_MS[it.speed] || 200;
        let steps = 0;
        while (now - this.lastStep >= ms && steps < 50) { this._step(); this.lastStep += ms; steps++; }
        if (steps === 50) this.lastStep = now;
        changed = steps > 0;
      }
      if (now - this.itemStart >= this.duration) { this._next(this.itemStart + this.duration); return; }
      if (changed) this.onFrame(this.frame, this.index);
    }

    _step() {
      const { width: w, frame: f, x0, y0, y1 } = this;
      for (let y = y0; y < y1; y++) {
        const r = y * w;
        for (let x = x0; x < w - 1; x++) f[r + x] = f[r + x + 1];
      }
      this.colActual++;
      if (this.colActual > this.limit && this.spacingCount < this.spacing) {
        this.spacingCount++;
        for (let y = y0; y < y1; y++) f[y * w + w - 1] = 0;
      } else {
        this.spacingCount = 0;
        if (this.colActual > this.limit) this.colActual = x0;
      }
      if (this.colActual <= this.limit) {
        for (let y = y0; y < y1; y++) f[y * w + w - 1] = this.px[y * W + this.colActual];
      }
    }
  }

  root.DbupPreview = { makeLedSprites, drawFrame, rowsFor, Simulator, SPEED_MS };
})(typeof self !== 'undefined' ? self : this);
