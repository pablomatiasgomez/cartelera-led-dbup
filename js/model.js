/*
 * Project model: reading/writing the original ".dbupm" XML (format version 1.1),
 * mirroring ManagerProyecto.cs / Proyecto.cs / Bus.cs / Secuencia.cs / ConfigPantalla.cs.
 */
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.DbupModel = m;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SCREEN_W = 2800;
  const SCREEN_H = 16;

  // TiposRotaciones as stored in the XML
  const ROT = { NONE: 0, ALL: 1, BOTTOM: 2, TOP: 3 };
  const ROT_LABELS = { 0: 'No rota', 1: 'Rota todo', 2: 'Rota abajo', 3: 'Rota arriba' };

  /** ConfiguracionRotacionCartel.GetConfiguracionCartel */
  function rotationConfig(height) {
    const mk = (top, bottom, mask) => ({
      top, bottom,
      allowed: [[1, ROT.NONE], [2, ROT.ALL], [4, ROT.TOP], [8, ROT.BOTTOM]].filter(([b]) => mask & b).map(([, r]) => r),
    });
    switch (height) {
      case 7: return mk(7, 0, 3);
      case 11: return mk(6, 5, 15);
      case 13: return mk(6, 7, 15);
      case 15: return mk(8, 7, 15);
      default: return mk(8, 8, 15);
    }
  }

  // ---------- tiny XML parser (elements + text; enough for .dbupm) ----------
  function decodeEntities(s) {
    return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e) => {
      if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
      return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e];
    });
  }

  function parseXml(text) {
    text = text.replace(/^﻿/, '');
    const rootNode = { name: '#root', children: [], text: '' };
    const stack = [rootNode];
    const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
    let m;
    while ((m = re.exec(text))) {
      const top = stack[stack.length - 1];
      if (m[1] !== undefined) top.text += m[1];
      else if (m[2]) {
        if (top.name !== m[2]) throw new Error(`XML inválido: se esperaba </${top.name}>`);
        stack.pop();
      } else if (m[3]) {
        const node = { name: m[3], children: [], text: '' };
        top.children.push(node);
        if (!m[5]) stack.push(node);
      } else if (m[6] !== undefined) top.text += decodeEntities(m[6]);
    }
    return rootNode.children[0];
  }
  const child = (n, name) => n && n.children.find(c => c.name === name);
  const childText = (n, name) => { const c = child(n, name); return c ? c.text.trim() : null; };
  const num = s => parseFloat(String(s).replace(',', '.'));

  /** @returns project without pixels (screens get pixels: null) */
  function parseDbupm(text) {
    const root = parseXml(text);
    if (!root || root.name !== 'Proyecto') throw new Error('No es un archivo de proyecto .dbupm');
    const version = childText(root, 'Version') || '1.0';
    if (version > '1.1') throw new Error('Versión del proyecto más reciente - ' + version + ' > 1.1');
    const palette = (childText(root, 'Paleta') || 'Monocromo');
    const project = newProject(childText(root, 'Nombre') || 'Proyecto', 105, 16);
    project.version = '1.1';
    project.palette = /^rgb$/i.test(palette) ? 'RGB' : 'Monocromo';
    const pant = child(root, 'Pantallas');
    project.screens = pant ? pant.children.map(p => ({ name: childText(p, 'Nombre'), pixels: null })) : [];
    const bus = child(root, 'Bus');
    if (bus && bus.children.length) {
      project.busName = childText(bus, 'Nombre') || project.name;
      project.adTime = num(childText(bus, 'Tiempo_Publicidad') || 0);
      project.width = parseInt(childText(bus, 'Largo_Cartel'), 10);
      project.height = parseInt(childText(bus, 'Alto_Cartel'), 10);
      project.spacing = parseInt(childText(bus, 'Espaciado'), 10) || 0;
      const ad = childText(bus, 'Secuencia_Publicidad');
      project.adPosition = ad != null ? parseInt(ad, 10) : null;
      const seqs = child(bus, 'Secuencias');
      project.sequences = (seqs ? seqs.children : []).map(s => {
        const cfgs = child(s, 'Configuraciones');
        const items = [];
        for (const c of cfgs ? cfgs.children : []) {
          const item = {
            screen: childText(c, 'Nombre_Pantalla'),
            time: num(childText(c, 'Tiempo_Exposicion')),
            rotation: parseInt(childText(c, 'Tipo_Rotacion'), 10) || 0,
            column: parseInt(childText(c, 'Columna_Rotacion'), 10) || 1,
            speed: parseInt(childText(c, 'Velocidad_Rotacion'), 10) || 0,
          };
          // original uses List.Insert(IdConfig, item)
          const id = parseInt(childText(c, 'IdConfig'), 10);
          items.splice(Number.isFinite(id) ? Math.min(id, items.length) : items.length, 0, item);
        }
        return { name: childText(s, 'Nombre'), position: parseInt(childText(s, 'Posicion_Memoria'), 10), items };
      });
      project.sequences.sort((a, b) => a.position - b.position);
      if (project.adPosition != null && !project.sequences.some(s => s.position === project.adPosition)) project.adPosition = null;
    }
    return project;
  }

  // ---------- serialization ----------
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const el = (name, inner) => inner === '' ? `<${name} />` : `<${name}>${inner}</${name}>`;
  const fmtNum = n => String(Math.round(n * 10) / 10);

  function serializeDbupm(p) {
    const pantallas = p.screens.map(s => el('Pantalla', el('Nombre', esc(s.name)))).join('');
    const seqs = [...p.sequences].sort((a, b) => a.position - b.position).map(s => el('Secuencia',
      el('Nombre', esc(s.name)) +
      el('Posicion_Memoria', String(s.position)) +
      el('Configuraciones', s.items.map((it, i) => el('ConfigPantalla',
        el('IdConfig', String(i)) +
        el('Nombre_Pantalla', esc(it.screen)) +
        el('Tiempo_Exposicion', fmtNum(it.time)) +
        el('Tipo_Rotacion', String(it.rotation)) +
        el('Columna_Rotacion', String(it.column)) +
        el('Velocidad_Rotacion', String(it.speed)))).join('')))).join('');
    const bus = el('Bus',
      el('Nombre', esc(p.busName || p.name)) +
      (p.adPosition != null ? el('Secuencia_Publicidad', String(p.adPosition)) : '') +
      el('Tiempo_Publicidad', fmtNum(p.adTime || 0)) +
      el('Largo_Cartel', String(p.width)) +
      el('Alto_Cartel', String(p.height)) +
      el('Espaciado', String(p.spacing)) +
      el('Secuencias', seqs));
    return '﻿<?xml version="1.0" encoding="utf-8"?>' + el('Proyecto',
      el('Nombre', esc(p.name)) + el('Version', '1.1') + el('Paleta', p.palette || 'Monocromo') +
      el('Pantallas', pantallas) + bus);
  }

  // ---------- helpers ----------
  function newProject(name, width, height) {
    return {
      name, busName: name, version: '1.1', palette: 'Monocromo',
      width, height, spacing: 21, adPosition: null, adTime: 0,
      screens: [], sequences: [],
    };
  }

  const blankPixels = () => new Uint8Array(SCREEN_W * SCREEN_H);

  const INVALID_NAME = /[\\/:*?"<>|]/;
  function validateName(name) {
    if (!name || !name.trim()) return 'El nombre no puede estar vacío.';
    if (INVALID_NAME.test(name)) return 'El nombre no puede contener \\ / : * ? " < > |';
    if (name !== name.trim()) return 'El nombre no puede empezar ni terminar con espacios.';
    return null;
  }

  function uniqueName(base, taken) {
    const set = new Set(taken);
    if (!set.has(base)) return base;
    for (let i = 2; ; i++) if (!set.has(`${base} ${i}`)) return `${base} ${i}`;
  }

  // compact pixel storage for autosave
  function packPixels(px) {
    const out = new Uint8Array(px.length >> 3);
    for (let i = 0; i < px.length; i++) if (px[i]) out[i >> 3] |= 1 << (i & 7);
    let s = '';
    for (let i = 0; i < out.length; i += 0x8000) s += String.fromCharCode.apply(null, out.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function unpackPixels(b64) {
    const s = atob(b64);
    const px = blankPixels();
    for (let i = 0; i < px.length; i++) px[i] = (s.charCodeAt(i >> 3) >> (i & 7)) & 1;
    return px;
  }

  function toJSON(p) {
    return JSON.stringify({ ...p, screens: p.screens.map(s => ({ name: s.name, pixels: packPixels(s.pixels) })) });
  }
  function fromJSON(text) {
    const p = JSON.parse(text);
    p.screens = p.screens.map(s => ({ name: s.name, pixels: unpackPixels(s.pixels) }));
    return p;
  }

  return {
    SCREEN_W, SCREEN_H, ROT, ROT_LABELS, rotationConfig,
    parseXml, parseDbupm, serializeDbupm, newProject, blankPixels,
    validateName, uniqueName, packPixels, unpackPixels, toJSON, fromJSON,
  };
});
