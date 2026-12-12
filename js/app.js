/* Main UI. Plain JS, no build step: works from file:// or any static host. */
(function () {
  'use strict';
  const { SCREEN_W: W, SCREEN_H: H, ROT, ROT_LABELS } = DbupModel;
  const $ = sel => document.querySelector(sel);
  const AUTOSAVE_KEY = 'dbup.autosave.v1';
  const SETTINGS_KEY = 'dbup.settings.v1';

  let project = null;
  let view = { kind: 'empty' };
  let dirty = false; // changes since the last "Guardar proyecto"
  const settings = Object.assign({ on: '#ffd400', off: '#1a1a1a' }, JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'));
  const fonts = DbupFonts.loadBundled();

  // ---------------------------------------------------------------- utilities
  function toast(msg, isError = false, ms = 3500) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.toggle('error', isError);
    t.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => t.classList.remove('show'), ms);
  }
  function h(tag, attrs = {}, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (v === true) el.setAttribute(k, '');
      else if (v !== false && v != null) el.setAttribute(k, v);
    }
    for (const c of children.flat()) if (c != null) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    return el;
  }
  function download(blob, name) {
    const a = h('a', { href: URL.createObjectURL(blob), download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
  const screenByName = name => project.screens.find(s => s.name === name);
  const sortedSeqs = () => [...project.sequences].sort((a, b) => a.position - b.position);

  /**
   * Generic modal. fields: [{name, label, type, value, options, min, max, step}] or a custom build(body) fn.
   * Resolves with values object, or null if cancelled.
   */
  function ask({ title, fields = [], build, validate, okText = 'Aceptar', cancelText = 'Cancelar', hideCancel = false }) {
    const dlg = $('#dialog'), body = $('#dialogBody');
    $('#dialogTitle').textContent = title;
    $('#dialogError').textContent = '';
    $('#dialogOk').textContent = okText;
    $('#dialogCancel').textContent = cancelText;
    $('#dialogCancel').hidden = hideCancel;
    body.replaceChildren();
    const inputs = {};
    for (const f of fields) {
      if (f.type === 'html') { body.append(f.content); continue; }
      let input;
      if (f.type === 'select') {
        input = h('select', { name: f.name }, f.options.map(o => h('option', { value: o.value, selected: String(o.value) === String(f.value) }, o.label)));
      } else if (f.type === 'checkbox') {
        input = h('input', { type: 'checkbox', name: f.name, checked: !!f.value });
        body.append(h('label', { class: 'check' }, input, f.label));
        inputs[f.name] = input;
        continue;
      } else {
        input = h('input', { type: f.type || 'text', name: f.name, min: f.min, max: f.max, step: f.step, autocomplete: 'off' });
        input.value = f.value ?? '';
      }
      inputs[f.name] = input;
      body.append(h('label', {}, f.label, input));
    }
    const ctx = build ? build(body) : null;
    const read = () => {
      const v = {};
      for (const [k, el] of Object.entries(inputs)) v[k] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) : el.value;
      return Object.assign(v, ctx && ctx.values ? ctx.values() : {});
    };
    return new Promise(resolve => {
      const ok = e => {
        e.preventDefault();
        const v = read();
        const err = validate && validate(v);
        if (err) { $('#dialogError').textContent = err; return; }
        cleanup(); dlg.close(); resolve(v);
      };
      const cancel = () => { cleanup(); dlg.close(); resolve(null); };
      const onCancelEvt = e => { e.preventDefault(); cancel(); };
      const cleanup = () => {
        $('#dialogForm').removeEventListener('submit', ok);
        $('#dialogCancel').removeEventListener('click', cancel);
        dlg.removeEventListener('cancel', onCancelEvt);
      };
      $('#dialogForm').addEventListener('submit', ok);
      $('#dialogCancel').addEventListener('click', cancel);
      dlg.addEventListener('cancel', onCancelEvt);
      dlg.showModal();
      const first = body.querySelector('input:not([type=checkbox]), select');
      if (first) { first.focus(); if (first.select) first.select(); }
    });
  }
  const confirmBox = (title, text, okText = 'Aceptar') =>
    ask({ title, okText, fields: [{ type: 'html', content: h('p', {}, text) }] }).then(Boolean);

  // ---------------------------------------------------------------- persistence
  let autosaveTimer = 0;
  function changed() {
    dirty = true;
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(autosave, 600);
  }
  function autosave() {
    if (!project) return;
    try {
      localStorage.setItem(AUTOSAVE_KEY, JSON.stringify({ savedAt: Date.now(), dirty, data: DbupModel.toJSON(project) }));
    } catch (e) {
      toast('No se pudo guardar automáticamente en el navegador (sin espacio). Usá "Guardar proyecto".', true);
    }
  }
  window.addEventListener('beforeunload', autosave);

  function decodeImageToPixels(blob) {
    return createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }).then(bmp => {
      const c = document.createElement('canvas');
      c.width = W; c.height = H;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(bmp, 0, 0);
      const d = g.getImageData(0, 0, W, H).data;
      const px = DbupModel.blankPixels();
      const w = Math.min(bmp.width, W), hh = Math.min(bmp.height, H);
      // LED on = exactly opaque black, as in Zipper.procesarBitmap
      for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) {
        const i = (y * W + x) * 4;
        if (d[i] === 0 && d[i + 1] === 0 && d[i + 2] === 0 && d[i + 3] === 255) px[y * W + x] = 1;
      }
      bmp.close && bmp.close();
      return px;
    });
  }

  function pixelsToPng(px) {
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    const img = g.createImageData(W, H);
    for (let i = 0; i < px.length; i++) {
      const v = px[i] ? 0 : 255;
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
      img.data[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    return new Promise(res => c.toBlob(b => b.arrayBuffer().then(a => res(new Uint8Array(a))), 'image/png'));
  }

  /** files: [{path, blob}] — finds the .dbupm and its Pantallas folder. */
  async function loadFromFiles(files) {
    const dbupms = files.filter(f => /\.dbupm$/i.test(f.path));
    if (!dbupms.length) throw new Error('No se encontró ningún archivo .dbupm. Elegí la carpeta del proyecto (la que contiene el .dbupm y la carpeta Pantallas).');
    let chosen = dbupms[0];
    if (dbupms.length > 1) {
      const r = await ask({
        title: 'Elegí el proyecto',
        fields: [{ name: 'i', label: 'Se encontraron varios proyectos', type: 'select', value: 0, options: dbupms.map((f, i) => ({ value: i, label: f.path })) }],
      });
      if (!r) return null;
      chosen = dbupms[Number(r.i)];
    }
    const base = chosen.path.includes('/') ? chosen.path.slice(0, chosen.path.lastIndexOf('/') + 1) : '';
    const p = DbupModel.parseDbupm(await chosen.blob.text());
    const byPath = new Map(files.map(f => [f.path.toLowerCase(), f]));
    const missing = [];
    for (const s of p.screens) {
      const f = byPath.get((base + 'Pantallas/' + s.name + '.bmp').toLowerCase());
      if (f) {
        try { s.pixels = await decodeImageToPixels(f.blob); }
        catch { s.pixels = DbupModel.blankPixels(); missing.push(s.name); }
      } else { s.pixels = DbupModel.blankPixels(); missing.push(s.name); }
    }
    // references to screens that do not exist
    const names = new Set(p.screens.map(s => s.name));
    for (const seq of p.sequences) for (const it of seq.items) if (!names.has(it.screen)) {
      p.screens.push({ name: it.screen, pixels: DbupModel.blankPixels() });
      names.add(it.screen); missing.push(it.screen);
    }
    if (missing.length) toast('Atención: no se encontraron las imágenes de: ' + missing.join(', ') + ' (quedaron vacías).', true, 8000);
    p.binName = p.name.trim() + '.bin';
    return p;
  }

  async function confirmReplace() {
    if (!project || !dirty) return true;
    return confirmBox('Reemplazar proyecto', `El proyecto "${project.name}" tiene cambios que no guardaste con "Guardar proyecto". Se conserva solo el guardado automático del último proyecto abierto. ¿Continuar?`, 'Continuar');
  }

  function setProject(p, opts = {}) {
    project = p;
    project.binName = project.binName || project.name.trim() + '.bin';
    dirty = !!opts.dirty;
    editor.setSign(p.width, p.height);
    renderAll();
    if (opts.select) select(opts.select);
    else select(p.screens.length ? { kind: 'bus' } : { kind: 'bus' });
    autosave();
  }

  async function saveZip() {
    const name = project.name;
    const entries = [{ path: `${name}/`, data: null }, { path: `${name}/Pantallas/`, data: null }, { path: `${name}/Temp/`, data: null }];
    entries.push({ path: `${name}/${name}.dbupm`, data: DbupModel.serializeDbupm(project) });
    for (const s of project.screens) entries.push({ path: `${name}/Pantallas/${s.name}.bmp`, data: await pixelsToPng(s.pixels) });
    try {
      const { bytes } = DbupBin.encode(project);
      entries.push({ path: `${name}/${project.binName}`, data: bytes });
    } catch { /* project not encodable yet: save without .bin */ }
    download(DbupZip.writeZip(entries), `${name}.zip`);
    dirty = false;
    autosave();
    toast('Proyecto guardado como ' + name + '.zip (compatible con el programa original).');
  }

  function generateBin() {
    if (!project.sequences.some(s => s.items.length)) { toast('No hay ninguna secuencia con pantallas.', true); return; }
    let res;
    try { res = DbupBin.encode(project); }
    catch (e) { toast('No se pudo generar: ' + e.message, true, 8000); return; }
    let name = (project.binName || project.name + '.bin').trim();
    if (!/\.bin$/i.test(name)) name += '.bin';
    download(new Blob([res.bytes], { type: 'application/octet-stream' }), name);
    const msg = `Generado ${name}: ${res.bytes.length} bytes, ${res.stats.sequences} secuencias, ${res.stats.uniqueScreens} pantallas.`;
    $('#binResult').textContent = msg + (res.warnings.length ? ' ⚠ ' + res.warnings.join(' ') : '');
    toast(res.warnings.length ? '⚠ ' + res.warnings.join(' ') : msg, !!res.warnings.length, 6000);
  }

  // ---------------------------------------------------------------- editor
  const editor = new DbupEditor.ScreenEditor({
    scroll: $('#editorScroll'), sizer: $('#editorSizer'), stage: $('#editorStage'), ruler: $('#ruler'), canvas: $('#ledCanvas'), overlay: $('#overlayCanvas'),
    onChange: s => { changed(); scheduleThumb(s); },
    onStatus: st => {
      if ('col' in st) $('#statusPos').textContent = st.col ? `Columna ${st.col}, fila ${st.row}` : '—';
      if (st.help) $('#statusHelp').textContent = st.help;
    },
    onHistory: ({ canUndo, canRedo }) => { $('#btnUndo').disabled = !canUndo; $('#btnRedo').disabled = !canRedo; },
  });
  editor.setColors(settings.on, settings.off);
  editor.setTool('pencil');

  // thumbnails
  const thumbQueue = new Set();
  function scheduleThumb(s) { thumbQueue.add(s); requestAnimationFrame(flushThumbs); }
  function flushThumbs() {
    for (const s of thumbQueue) {
      const c = document.querySelector(`canvas.thumb[data-name="${CSS.escape(s.name)}"]`);
      if (c) drawThumb(c, s);
    }
    thumbQueue.clear();
  }
  function drawThumb(c, s) {
    const w = project.width, hh = project.height;
    c.width = w * 2; c.height = hh * 2;
    const g = c.getContext('2d');
    g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = settings.on;
    for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) if (s.pixels[y * W + x]) g.fillRect(x * 2, y * 2, 2, 2);
  }

  // ---------------------------------------------------------------- rendering
  function renderAll() {
    const has = !!project;
    document.querySelectorAll('.needs-project').forEach(b => { b.disabled = !has; });
    $('.sidebar').classList.toggle('disabled', !has);
    $('#projectName').replaceChildren(...(has ? ['Proyecto: ', h('strong', {}, project.name)] : []));
    renderSidebar();
  }

  function renderSidebar() {
    const seqList = $('#seqList'), scrList = $('#screenList');
    seqList.replaceChildren(); scrList.replaceChildren();
    if (!project) { $('#navBusSub').textContent = ''; return; }
    $('#navBusSub').textContent = `${project.width} × ${project.height} LEDs · ${project.sequences.length} secuencias`;
    $('#navBus').classList.toggle('active', view.kind === 'bus');
    for (const s of sortedSeqs()) {
      const active = view.kind === 'sequence' && view.seq === s;
      seqList.append(h('li', {}, h('button', { type: 'button', class: 'nav-item' + (active ? ' active' : ''), onclick: () => select({ kind: 'sequence', seq: s }) },
        h('span', { class: 'nav-title' }, h('span', { class: 'pos' }, s.position), s.name,
          project.adPosition === s.position ? h('span', { class: 'ad' }, 'publicidad') : null),
        h('span', { class: 'nav-sub' }, s.items.length === 1 ? '1 pantalla' : `${s.items.length} pantallas`))));
    }
    for (const s of project.screens) {
      const active = view.kind === 'screen' && view.screen === s;
      const thumb = h('canvas', { class: 'thumb', 'data-name': s.name });
      drawThumb(thumb, s);
      scrList.append(h('li', {}, h('button', { type: 'button', class: 'nav-item' + (active ? ' active' : ''), onclick: () => select({ kind: 'screen', screen: s }) },
        h('span', { class: 'nav-title' }, s.name), thumb)));
    }
  }

  function select(v) {
    if (v.kind !== 'sequence') sim.stop();
    view = v;
    for (const id of ['viewEmpty', 'viewScreen', 'viewSequence', 'viewBus']) $('#' + id).hidden = true;
    if (!project || v.kind === 'empty') { $('#viewEmpty').hidden = false; renderWelcome(); }
    else if (v.kind === 'screen') { $('#viewScreen').hidden = false; renderScreenView(); }
    else if (v.kind === 'sequence') { $('#viewSequence').hidden = false; renderSequenceView(); }
    else { $('#viewBus').hidden = false; renderBusView(); }
    renderSidebar();
  }

  function renderWelcome() {
    const saved = readAutosave();
    $('#restoreBox').hidden = !saved;
    if (saved) {
      $('#restoreName').textContent = saved.name;
      $('#restoreWhen').textContent = '(guardado ' + new Date(saved.savedAt).toLocaleString() + ')';
    }
  }
  function readAutosave() {
    try {
      const raw = JSON.parse(localStorage.getItem(AUTOSAVE_KEY) || 'null');
      if (!raw) return null;
      return { savedAt: raw.savedAt, dirty: raw.dirty, name: JSON.parse(raw.data).name, data: raw.data };
    } catch { return null; }
  }

  // ----- screen view
  function screenUsage(s) {
    const out = [];
    for (const seq of sortedSeqs()) if (seq.items.some(i => i.screen === s.name)) out.push(seq);
    return out;
  }
  function renderScreenView() {
    const s = view.screen;
    $('#screenTitle').textContent = s.name;
    editor.setScreen(s);
    const used = screenUsage(s);
    const u = $('#screenUsage');
    u.replaceChildren();
    if (used.length) {
      u.append('Usada en: ');
      used.forEach((seq, i) => {
        if (i) u.append(', ');
        u.append(h('a', { onclick: () => select({ kind: 'sequence', seq }) }, `[${seq.position}] ${seq.name}`));
      });
    } else u.append('Esta pantalla no se usa en ninguna secuencia todavía.');
  }

  // ----- sequence view
  const preview = { canvas: $('#previewCanvas'), pitch: 8, sprites: null };
  const sim = new DbupPreview.Simulator({
    width: 1, height: 1, spacing: 0,
    getPixels: name => { const s = screenByName(name); return s ? s.pixels : null; },
    onFrame: (frame, idx) => {
      drawPreview(frame);
      document.querySelectorAll('#itemsBody tr').forEach((tr, i) => tr.classList.toggle('playing', i === idx));
    },
  });
  function setupPreview() {
    sim.width = project.width; sim.height = project.height; sim.spacing = project.spacing;
    sim.frame = new Uint8Array(project.width * project.height);
    const p = project.width > 160 ? 5 : 8;
    preview.pitch = p;
    preview.canvas.width = project.width * p;
    preview.canvas.height = project.height * p;
    preview.sprites = DbupPreview.makeLedSprites(p, settings.on, settings.off);
  }
  function drawPreview(frame, region) {
    const g = preview.canvas.getContext('2d');
    DbupPreview.drawFrame(g, preview.sprites, frame, project.width, project.height);
    if (region) {
      const p = preview.pitch;
      g.strokeStyle = 'rgba(160,160,160,.9)'; g.setLineDash([4, 3]);
      g.strokeRect(region.x0 * p + 0.5, region.y0 * p + 0.5, (project.width - region.x0) * p - 1, (region.y1 - region.y0) * p - 1);
      g.setLineDash([]);
    }
  }
  function showItemStatic(item) {
    sim.showItem(item);
    if (item.rotation !== ROT.NONE) {
      const [y0, y1] = DbupPreview.rowsFor(item.rotation, project.height);
      drawPreview(sim.frame, { x0: Math.max(0, item.column - 1), y0, y1 });
      $('#previewInfo').textContent = 'El recuadro marca la zona que rota. Tocá ▶ para ver la animación.';
    } else $('#previewInfo').textContent = '';
  }

  function renderSequenceView() {
    const seq = view.seq;
    $('#seqTitle').textContent = `[${seq.position}] ${seq.name}`;
    $('#seqPosition').value = seq.position;
    $('#seqPosError').textContent = '';
    $('#seqAd').checked = project.adPosition === seq.position;
    setupPreview();
    renderItems();
    if (seq.items.length) showItemStatic(seq.items[0]);
    else { sim.stop(); drawPreview(new Uint8Array(project.width * project.height)); $('#previewInfo').textContent = 'Agregá pantallas a la secuencia.'; }
  }

  // "How to load the sign" steps: one template, shown on the welcome screen and next to "Generar .bin".
  for (const d of document.querySelectorAll('.load-help')) d.append($('#loadHelpTpl').content.cloneNode(true));

  // Help tooltips (.tip): open to the left when there is no room on the right.
  const flipTip = e => {
    const t = e.target.closest && e.target.closest('.tip');
    if (t) t.classList.toggle('tip-flip', t.getBoundingClientRect().left + 300 > window.innerWidth);
  };
  document.addEventListener('mouseover', flipTip);
  document.addEventListener('focusin', flipTip);

  function timeHint(t) {
    const eff = DbupBin.effectiveTime(t);
    if (t === 0) return 'fija';
    return Math.abs(eff - t) > 1e-6 ? `→ ${eff} s` : '';
  }

  // Hints next to Columna / Velocidad: info (s/col) or a warning for settings that have no effect.
  function speedHint(it) {
    if (it.rotation === DbupModel.ROT.NONE) {
      return it.speed ? { text: '⚠ sin rotación', warn: true, title: 'La velocidad solo se usa si la pantalla rota. Elegí una rotación o poné 0.' } : { text: '' };
    }
    if (!it.speed) return { text: '⚠ no se mueve', warn: true, title: 'Tiene rotación pero velocidad 0: la pantalla queda quieta. Poné una velocidad de 1 a 7.' };
    const ms = DbupPreview.SPEED_MS[it.speed];
    return { text: ms ? `${ms / 1000} s/col` : '', title: 'Segundos que tarda en avanzar una columna' };
  }

  function columnHint(it) {
    return it.rotation === DbupModel.ROT.NONE && it.column > 1
      ? { text: '⚠ sin rotación', warn: true, title: 'La columna solo se usa si la pantalla rota. Elegí una rotación o poné 1.' }
      : { text: '' };
  }

  function setHint(el, hint) {
    el.textContent = hint.text;
    el.title = hint.title || '';
    el.classList.toggle('warn', !!hint.warn);
  }

  function renderItems() {
    const seq = view.seq, body = $('#itemsBody');
    body.replaceChildren();
    const allowed = DbupModel.rotationConfig(project.height).allowed;
    seq.items.forEach((it, i) => {
      const hint = h('span', { class: 'time-hint', title: 'Tiempo que realmente usa el cartel (ver ? en Tiempo)' }, timeHint(it.time));
      const sHint = h('span', { class: 'time-hint wide-hint' });
      const cHint = h('span', { class: 'time-hint wide-hint' });
      const refreshHints = () => { setHint(sHint, speedHint(it)); setHint(cHint, columnHint(it)); };
      refreshHints();
      const update = (fn, rerender = false) => e => {
        fn(e.target); changed(); renderSidebar();
        if (rerender) renderItems();
        if (!sim.running) showItemStatic(it);
      };
      const rotOptions = [...new Set([...allowed, it.rotation])].map(r => h('option', { value: r, selected: r === it.rotation }, ROT_LABELS[r]));
      const tr = h('tr', { onclick: e => { if (e.target.tagName === 'TD' && !sim.running) showItemStatic(it); } },
        h('td', { class: 'num' }, i + 1),
        h('td', {}, h('select', { onchange: update(el => { it.screen = el.value; }) },
          project.screens.map(s => h('option', { value: s.name, selected: s.name === it.screen }, s.name)))),
        h('td', { class: 'time' }, h('input', {
          type: 'number', min: 0, max: 1560, step: 0.1, value: it.time,
          oninput: update(el => { const v = parseFloat(el.value); it.time = Number.isFinite(v) ? Math.min(1560, Math.max(0, Math.round(v * 10) / 10)) : 0; hint.textContent = timeHint(it.time); }),
        }), hint),
        h('td', {}, h('select', { onchange: update(el => { it.rotation = Number(el.value); refreshHints(); }) }, rotOptions)),
        h('td', { class: 'time' }, h('input', {
          type: 'number', min: 1, max: project.width, step: 1, value: it.column,
          oninput: update(el => { const v = parseInt(el.value, 10); it.column = Number.isFinite(v) ? Math.min(project.width, Math.max(1, v)) : 1; refreshHints(); }),
        }), cHint),
        h('td', { class: 'time' }, h('input', {
          type: 'number', min: 0, max: 7, step: 1, value: it.speed,
          oninput: update(el => { const v = parseInt(el.value, 10); it.speed = Number.isFinite(v) ? Math.min(7, Math.max(0, v)) : 0; refreshHints(); }),
        }), sHint),
        h('td', { class: 'acts' },
          h('button', { type: 'button', title: 'Editar la pantalla', onclick: () => select({ kind: 'screen', screen: screenByName(it.screen) }) }, '✎'),
          h('button', { type: 'button', title: 'Subir', disabled: i === 0, onclick: () => { seq.items.splice(i - 1, 0, seq.items.splice(i, 1)[0]); changed(); renderItems(); } }, '↑'),
          h('button', { type: 'button', title: 'Bajar', disabled: i === seq.items.length - 1, onclick: () => { seq.items.splice(i + 1, 0, seq.items.splice(i, 1)[0]); changed(); renderItems(); } }, '↓'),
          h('button', { type: 'button', title: 'Duplicar', onclick: () => { seq.items.splice(i + 1, 0, { ...it }); changed(); renderItems(); renderSidebar(); } }, '⧉'),
          h('button', { type: 'button', title: 'Quitar de la secuencia', class: 'danger', onclick: () => { seq.items.splice(i, 1); changed(); sim.stop(); renderItems(); renderSidebar(); } }, '✕')));
      body.append(tr);
    });
    if (!seq.items.length) body.append(h('tr', {}, h('td', { colspan: 7, class: 'muted' }, 'Sin pantallas.')));
  }

  // ----- bus view
  function renderBusView() {
    $('#busTitle').textContent = project.name;
    $('#busName').value = project.name;
    $('#busSize').value = `${project.width} columnas × ${project.height} filas`;
    $('#busSpacing').value = project.spacing;
    $('#busAdTime').value = project.adTime;
    $('#binName').value = project.binName;
    $('#binResult').textContent = '';
    const body = $('#memBody');
    body.replaceChildren();
    for (const s of sortedSeqs()) {
      body.append(h('tr', {},
        h('td', {}, s.position),
        h('td', {}, h('a', { href: '#', onclick: e => { e.preventDefault(); select({ kind: 'sequence', seq: s }); } }, s.name),
          project.adPosition === s.position ? h('span', { class: 'muted' }, ' (publicidad)') : null),
        h('td', { class: 'muted' }, s.items.map(i => i.screen).join(' → ') || '—'),
        h('td', {}, s.items.length ? '' : h('span', { class: 'muted' }, 'vacía: no se incluye'))));
    }
    if (!project.sequences.length) body.append(h('tr', {}, h('td', { colspan: 4, class: 'muted' }, 'No hay secuencias.')));
  }

  // ---------------------------------------------------------------- actions
  async function newProject() {
    if (!(await confirmReplace())) return;
    const r = await ask({
      title: 'Nuevo proyecto',
      fields: [
        { name: 'name', label: 'Nombre', value: 'MiCartel' },
        { name: 'width', label: 'Columnas (largo del cartel en LEDs)', type: 'number', value: 105, min: 1, max: 255 },
        { name: 'height', label: 'Filas (alto)', type: 'select', value: 16, options: [7, 11, 13, 15, 16].map(v => ({ value: v, label: v + ' filas' })) },
      ],
      validate: v => DbupModel.validateName(v.name) || (!(v.width >= 1 && v.width <= 255) ? 'Las columnas deben estar entre 1 y 255.' : null),
    });
    if (!r) return;
    const p = DbupModel.newProject(r.name.trim(), Math.round(r.width), Number(r.height));
    const s = { name: 'Pantalla 1', pixels: DbupModel.blankPixels() };
    p.screens.push(s);
    p.sequences.push({ name: 'Secuencia 1', position: 0, items: [{ screen: s.name, time: 0, rotation: 0, column: 1, speed: 0 }] });
    setProject(p, { dirty: true });
    select({ kind: 'screen', screen: p.screens[0] });
  }

  async function addScreen() {
    const r = await ask({
      title: 'Nueva pantalla',
      fields: [{ name: 'name', label: 'Nombre', value: DbupModel.uniqueName('Pantalla', project.screens.map(s => s.name)) }],
      validate: v => DbupModel.validateName(v.name) || (screenByName(v.name.trim()) ? 'Ya existe una pantalla con ese nombre.' : null),
    });
    if (!r) return;
    const s = { name: r.name.trim(), pixels: DbupModel.blankPixels() };
    project.screens.push(s);
    changed(); select({ kind: 'screen', screen: s });
  }

  async function renameScreen() {
    const s = view.screen;
    const r = await ask({
      title: 'Renombrar pantalla', fields: [{ name: 'name', label: 'Nombre', value: s.name }],
      validate: v => DbupModel.validateName(v.name) || (v.name.trim() !== s.name && screenByName(v.name.trim()) ? 'Ya existe una pantalla con ese nombre.' : null),
    });
    if (!r) return;
    const old = s.name;
    s.name = r.name.trim();
    for (const seq of project.sequences) for (const it of seq.items) if (it.screen === old) it.screen = s.name;
    changed(); select(view);
  }

  function duplicateScreen() {
    const s = view.screen;
    const copy = { name: DbupModel.uniqueName(s.name + ' copia', project.screens.map(x => x.name)), pixels: s.pixels.slice() };
    project.screens.splice(project.screens.indexOf(s) + 1, 0, copy);
    changed(); select({ kind: 'screen', screen: copy });
  }

  async function deleteScreen() {
    const s = view.screen;
    const used = screenUsage(s);
    const msg = used.length
      ? `La pantalla "${s.name}" se usa en: ${used.map(q => q.name).join(', ')}. Se va a quitar también de esas secuencias. ¿Eliminar?`
      : `¿Eliminar la pantalla "${s.name}"?`;
    if (!(await confirmBox('Eliminar pantalla', msg, 'Eliminar'))) return;
    project.screens.splice(project.screens.indexOf(s), 1);
    for (const seq of project.sequences) seq.items = seq.items.filter(i => i.screen !== s.name);
    changed();
    select(project.screens.length ? { kind: 'screen', screen: project.screens[0] } : { kind: 'bus' });
  }

  function freePosition() {
    const used = new Set(project.sequences.map(s => s.position));
    let p = 0; while (used.has(p)) p++;
    return p;
  }

  async function addSequence() {
    const r = await ask({
      title: 'Nueva secuencia',
      fields: [
        { name: 'name', label: 'Nombre', value: DbupModel.uniqueName('Secuencia', project.sequences.map(s => s.name)) },
        { name: 'position', label: 'Posición de memoria', type: 'number', value: freePosition(), min: 0, max: 2000 },
        ...(project.screens.length ? [{ name: 'screen', label: 'Primera pantalla', type: 'select', value: view.kind === 'screen' ? view.screen.name : project.screens[0].name, options: [{ value: '', label: '(ninguna)' }, ...project.screens.map(s => ({ value: s.name, label: s.name }))] }] : []),
      ],
      validate: v => DbupModel.validateName(v.name) || positionError(v.position, null),
    });
    if (!r) return;
    const seq = { name: r.name.trim(), position: Math.round(r.position), items: [] };
    if (r.screen) seq.items.push({ screen: r.screen, time: 0, rotation: 0, column: 1, speed: 0 });
    project.sequences.push(seq);
    changed(); select({ kind: 'sequence', seq });
  }

  function positionError(pos, except) {
    if (!Number.isInteger(pos) || pos < 0 || pos > 2000) return 'La posición debe ser un número entero entre 0 y 2000.';
    if (project.sequences.some(s => s !== except && s.position === pos)) return 'Esa posición de memoria ya está ocupada.';
    return null;
  }

  async function renameSequence() {
    const seq = view.seq;
    const r = await ask({ title: 'Renombrar secuencia', fields: [{ name: 'name', label: 'Nombre', value: seq.name }], validate: v => DbupModel.validateName(v.name) });
    if (!r) return;
    seq.name = r.name.trim(); changed(); select(view);
  }
  function duplicateSequence() {
    const seq = view.seq;
    const copy = { name: DbupModel.uniqueName(seq.name + ' copia', project.sequences.map(s => s.name)), position: freePosition(), items: seq.items.map(i => ({ ...i })) };
    project.sequences.push(copy);
    changed(); select({ kind: 'sequence', seq: copy });
  }
  async function deleteSequence() {
    const seq = view.seq;
    if (!(await confirmBox('Eliminar secuencia', `¿Eliminar la secuencia "${seq.name}" (posición ${seq.position})? Las pantallas no se borran.`, 'Eliminar'))) return;
    project.sequences.splice(project.sequences.indexOf(seq), 1);
    if (project.adPosition === seq.position) project.adPosition = null;
    changed(); select({ kind: 'bus' });
  }

  async function importImage(file) {
    let bmp;
    try { bmp = await createImageBitmap(file); } catch { toast('No se pudo leer la imagen.', true); return; }
    const state = { threshold: 128, invert: false, rows: project.height, block: null };
    const canvas = h('canvas');
    const info = h('div', { class: 'muted small' });
    const compute = () => {
      const hh = state.rows, w = Math.max(1, Math.min(W, Math.round(bmp.width * hh / bmp.height)));
      const c = document.createElement('canvas'); c.width = w; c.height = hh;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.fillStyle = '#fff'; g.fillRect(0, 0, w, hh);
      g.drawImage(bmp, 0, 0, w, hh);
      const d = g.getImageData(0, 0, w, hh).data, pixels = new Uint8Array(w * hh);
      for (let i = 0; i < w * hh; i++) {
        const lum = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
        pixels[i] = (lum < state.threshold) !== state.invert ? 1 : 0;
      }
      state.block = { w, h: hh, pixels };
      const p = 4; canvas.width = w * p; canvas.height = hh * p;
      const cg = canvas.getContext('2d');
      cg.fillStyle = '#000'; cg.fillRect(0, 0, canvas.width, canvas.height);
      cg.fillStyle = settings.on;
      for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) if (pixels[y * w + x]) cg.fillRect(x * p, y * p, p - 1, p - 1);
      info.textContent = `${w} × ${hh} LEDs`;
    };
    const r = await ask({
      title: 'Importar imagen', okText: 'Usar',
      build: body => {
        const th = h('input', { type: 'range', min: 1, max: 254, value: state.threshold, oninput: e => { state.threshold = Number(e.target.value); compute(); } });
        const inv = h('input', { type: 'checkbox', onchange: e => { state.invert = e.target.checked; compute(); } });
        const rows = h('input', { type: 'number', min: 1, max: H, value: state.rows, oninput: e => { const v = parseInt(e.target.value, 10); if (v >= 1 && v <= H) { state.rows = v; compute(); } } });
        body.append(h('label', {}, 'Umbral (más alto = más LEDs prendidos)', th), h('label', { class: 'check' }, inv, 'Invertir'),
          h('label', {}, 'Alto en filas', rows), canvas, info);
        compute();
        return null;
      },
    });
    bmp.close && bmp.close();
    if (!r || !state.block) return;
    editor.clipboard = state.block;
    $('#toolPaste').disabled = false;
    setTool('paste');
    toast('Hacé clic en la pantalla donde quieras ubicar la imagen.');
  }

  function setTool(t) {
    editor.setTool(t);
    document.querySelectorAll('#toolGroup [data-tool]').forEach(b => b.classList.toggle('active', b.dataset.tool === t));
    $('#textOptions').hidden = t !== 'text';
    if (t === 'text') { $('#textValue').focus(); updateTextSize(); }
  }
  function updateTextSize() {
    const sz = editor.textSize();
    $('#textSize').textContent = sz ? `${sz.w} × ${sz.h} LEDs` : '';
  }

  async function openSettings() {
    const r = await ask({
      title: 'Colores de los LEDs',
      fields: [
        { name: 'on', label: 'LED prendido', type: 'color', value: settings.on },
        { name: 'off', label: 'LED apagado', type: 'color', value: settings.off },
      ],
    });
    if (!r) return;
    Object.assign(settings, r);
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    editor.setColors(settings.on, settings.off);
    if (project) select(view);
  }

  // ---------------------------------------------------------------- wiring
  $('#btnNew').onclick = newProject;
  $('#btnOpenFolder').onclick = async () => { if (await confirmReplace()) $('#inFolder').click(); };
  $('#btnOpenZip').onclick = async () => { if (await confirmReplace()) $('#inZip').click(); };
  $('#btnSaveZip').onclick = () => saveZip().catch(e => toast('Error al guardar: ' + e.message, true));
  $('#btnBin').onclick = generateBin;
  $('#btnBin2').onclick = generateBin;
  $('#btnSettings').onclick = openSettings;
  document.querySelectorAll('.welcome [data-action]').forEach(b => {
    b.onclick = () => ({ new: () => $('#btnNew').click(), 'open-folder': () => $('#btnOpenFolder').click(), 'open-zip': () => $('#btnOpenZip').click() })[b.dataset.action]();
  });
  $('#btnRestore').onclick = () => {
    const saved = readAutosave();
    if (!saved) return;
    try { setProject(DbupModel.fromJSON(saved.data), { dirty: saved.dirty }); }
    catch (e) { toast('No se pudo recuperar: ' + e.message, true); }
  };

  $('#inFolder').onchange = async e => {
    const list = [...e.target.files];
    e.target.value = '';
    if (!list.length) return;
    try {
      const p = await loadFromFiles(list.map(f => ({ path: f.webkitRelativePath || f.name, blob: f })));
      if (p) { setProject(p); toast(`Proyecto "${p.name}" abierto.`); }
    } catch (err) { toast(err.message, true, 8000); }
  };
  $('#inZip').onchange = async e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      const entries = await DbupZip.readZip(await f.arrayBuffer());
      const p = await loadFromFiles(entries.map(en => ({ path: en.path, blob: new Blob([en.data]) })));
      if (p) { setProject(p); toast(`Proyecto "${p.name}" abierto.`); }
    } catch (err) { toast(err.message, true, 8000); }
  };
  $('#inImage').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) importImage(f); };

  $('#navBus').onclick = () => select({ kind: 'bus' });
  $('#btnAddScreen').onclick = addScreen;
  $('#btnAddSeq').onclick = addSequence;

  // screen view
  $('#btnScreenRename').onclick = renameScreen;
  $('#btnScreenDuplicate').onclick = duplicateScreen;
  $('#btnScreenDelete').onclick = deleteScreen;
  document.querySelectorAll('#toolGroup [data-tool]').forEach(b => { b.onclick = () => setTool(b.dataset.tool); });
  $('#btnUndo').onclick = () => editor.undo();
  $('#btnRedo').onclick = () => editor.redo();
  const doCopy = cut => {
    if (!editor.copy(cut)) { toast('Primero seleccioná un área con la herramienta Seleccionar.'); setTool('select'); return; }
    $('#toolPaste').disabled = false;
    toast(cut ? 'Cortado. Usá Pegar para ubicarlo.' : 'Copiado. Usá Pegar para ubicarlo.');
  };
  $('#btnCopy').onclick = () => doCopy(false);
  $('#btnCut').onclick = () => doCopy(true);
  $('#btnShiftLeft').onclick = () => editor.shift(-1);
  $('#btnShiftRight').onclick = () => editor.shift(1);
  $('#btnShiftUp').onclick = () => editor.shiftVertical(-1);
  $('#btnShiftDown').onclick = () => editor.shiftVertical(1);
  $('#btnImportImage').onclick = () => $('#inImage').click();
  $('#btnClear').onclick = async () => { if (await confirmBox('Borrar todo', 'Se apagan todos los LEDs de esta pantalla (se puede deshacer).', 'Borrar')) editor.clearAll(); };
  $('#zoom').oninput = e => editor.setZoom(Number(e.target.value));

  const fontSelect = $('#fontSelect');
  fonts.forEach((f, i) => fontSelect.append(h('option', { value: i }, f.name)));
  const defaultFont = fonts.findIndex(f => f.name === 'Font5x7');
  fontSelect.value = String(defaultFont >= 0 ? defaultFont : 0);
  const applyText = () => {
    const f = fonts[Number(fontSelect.value)];
    editor.setText({ glyphs: f && f.glyphs, fontName: f && f.name, spacing: Math.max(0, parseInt($('#textSpacing').value, 10) || 0), value: $('#textValue').value });
    updateTextSize();
  };
  fontSelect.onchange = applyText;
  $('#textSpacing').oninput = applyText;
  $('#textValue').oninput = applyText;
  applyText();

  // sequence view
  $('#btnSeqRename').onclick = renameSequence;
  $('#btnSeqDuplicate').onclick = duplicateSequence;
  $('#btnSeqDelete').onclick = deleteSequence;
  $('#seqPosition').oninput = e => {
    const seq = view.seq, v = Number(e.target.value);
    const err = positionError(v, seq);
    $('#seqPosError').textContent = err || '';
    if (err) return;
    const wasAd = project.adPosition === seq.position;
    seq.position = v;
    if (wasAd) project.adPosition = v;
    $('#seqTitle').textContent = `[${seq.position}] ${seq.name}`;
    changed(); renderSidebar();
  };
  $('#seqAd').onchange = e => {
    project.adPosition = e.target.checked ? view.seq.position : (project.adPosition === view.seq.position ? null : project.adPosition);
    changed(); renderSidebar();
  };
  $('#btnPlay').onclick = () => { if (view.seq.items.length) { $('#previewInfo').textContent = ''; sim.play(view.seq.items); } };
  $('#btnStop').onclick = () => { sim.stop(); document.querySelectorAll('#itemsBody tr').forEach(tr => tr.classList.remove('playing')); if (view.seq.items.length) showItemStatic(view.seq.items[0]); };
  $('#btnAddItem').onclick = () => {
    if (!project.screens.length) { toast('Primero creá una pantalla.', true); return; }
    const last = view.seq.items[view.seq.items.length - 1];
    view.seq.items.push(last ? { ...last } : { screen: project.screens[0].name, time: 0, rotation: 0, column: 1, speed: 0 });
    changed(); renderItems(); renderSidebar();
  };

  // bus view
  $('#busSpacing').oninput = e => { const v = parseInt(e.target.value, 10); if (v >= 0 && v <= 31) { project.spacing = v; changed(); } };
  $('#busAdTime').oninput = e => { const v = parseFloat(e.target.value); if (v >= 0) { project.adTime = Math.round(v * 10) / 10; changed(); } };
  $('#binName').oninput = e => { project.binName = e.target.value; changed(); };

  // keyboard shortcuts in the screen editor
  document.addEventListener('keydown', e => {
    if (view.kind !== 'screen' || $('#dialog').open) return;
    const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName);
    const mod = e.ctrlKey || e.metaKey;
    if (mod && !typing) {
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); editor.undo(); }
      else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); editor.redo(); }
      else if (k === 'c') { e.preventDefault(); doCopy(false); }
      else if (k === 'x') { e.preventDefault(); doCopy(true); }
      else if (k === 'v' && editor.clipboard) { e.preventDefault(); setTool('paste'); }
    } else if (e.key === 'Escape' && !typing) setTool('pencil');
  });

  // start
  renderAll();
  select({ kind: 'empty' });
  if (!fonts.length) console.warn('No se cargaron las fuentes (js/fonts-data.js).');
})();
