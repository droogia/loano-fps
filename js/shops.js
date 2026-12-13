// Loano FPS - shops, bars, restaurants, hotels from OpenStreetMap points: a shopfront on the
// nearest building wall with the real name on the sign, a lit window display, an awning,
// projecting signs (pharmacy cross, tobacconist "T"), outdoor tables, hotel signs.
import * as THREE from 'three';
import { Bucket, hash } from './util.js';
import { project, pointInPoly, polyBounds } from './geo.js';
import { STOREY } from './config.js';

const CAT = {
  bar:         { color: '#7a1f1f', word: 'BAR', disp: 1, awn: '#7a1f1f', tables: 2 },
  cafe:        { color: '#5a3a22', word: 'CAFFÈ', disp: 1, awn: '#3e5f3a', tables: 2 },
  restaurant:  { color: '#2f4f3a', word: 'RISTORANTE', disp: 1, awn: '#8a2a20', tables: 3, parasol: true },
  pizzeria:    { color: '#9a2a1e', word: 'PIZZERIA', disp: 1, awn: '#2f6a3a', tables: 2 },
  gelato:      { color: '#d97aa0', word: 'GELATERIA', disp: 5, awn: '#e9a3bf', tables: 1 },
  pharmacy:    { color: '#1e8a3c', word: 'FARMACIA', disp: 2, awn: null, cross: true },
  bank:        { color: '#1f3f7a', word: 'BANCA', disp: 6, awn: null },
  hotel:       { color: '#1b2a44', word: 'HOTEL', disp: 7, awn: '#1b2a44', hotel: true },
  tobacco:     { color: '#1e3c8a', word: 'TABACCHI', disp: 0, awn: '#1e3c8a', tsign: true },
  supermarket: { color: '#c8322a', word: 'MARKET', disp: 0, awn: '#c8322a' },
  bakery:      { color: '#a8742e', word: 'PANETTERIA', disp: 4, awn: '#c9a24a' },
  clothes:     { color: '#2b2b2b', word: 'ABBIGLIAMENTO', disp: 3, awn: '#444444' },
  beauty:      { color: '#8a4a7a', word: 'PARRUCCHIERE', disp: 3, awn: '#b07aa6' },
  post:        { color: '#f2c300', word: 'POSTE ITALIANE', disp: 6, awn: null, ink: '#1f3f7a' },
  shop:        { color: '#3d5a6a', word: 'NEGOZIO', disp: 0, awn: '#3d6a7a' },
};

function classify(t) {
  const a = t.amenity, s = t.shop, tu = t.tourism, cu = (t.cuisine || '').toLowerCase();
  if (a === 'bar' || a === 'pub' || a === 'biergarten') return 'bar';
  if (a === 'cafe') return 'cafe';
  if (a === 'ice_cream' || s === 'ice_cream' || /gelat/.test(cu)) return 'gelato';
  if ((a === 'restaurant' || a === 'fast_food') && /pizza/.test(cu)) return 'pizzeria';
  if (a === 'restaurant' || a === 'fast_food') return 'restaurant';
  if (a === 'pharmacy' || s === 'chemist' && /farmac/i.test(t.name || '')) return 'pharmacy';
  if (a === 'bank') return 'bank';
  if (a === 'post_office') return 'post';
  if (tu) return 'hotel';
  if (s === 'tobacco') return 'tobacco';
  if (/^(supermarket|convenience|greengrocer|butcher|deli|wine|alcohol)$/.test(s || '')) return 'supermarket';
  if (/^(bakery|pastry|confectionery)$/.test(s || '')) return 'bakery';
  if (/^(clothes|shoes|boutique|fashion|bag|jewelry|swimwear|sports)$/.test(s || '')) return 'clothes';
  if (/^(hairdresser|beauty|cosmetics|perfumery)$/.test(s || '')) return 'beauty';
  if (s) return 'shop';
  return null;
}

export function collectPOIs(osm, poiElements) {
  const out = [], seen = new Set();
  const push = (lat, lon, tags, id) => {
    if (!tags || seen.has(id)) return;
    const kind = classify(tags);
    if (!kind) return;
    seen.add(id);
    const [x, y] = project(lat, lon);
    out.push({ x, y, kind, tags, name: tags.name || tags.brand || '', id });
  };
  for (const e of poiElements || []) {
    if (e.type === 'node') push(e.lat, e.lon, e.tags, 'n' + e.id);
    else if (e.center) push(e.center.lat, e.center.lon, e.tags, e.type[0] + e.id);
  }
  for (const e of osm.poiNodes || []) push(e.lat, e.lon, e.tags, 'n' + e.id);
  return out;
}

// ---------------------------------------------------------------- textures
const SLOT_W = 512, SLOT_H = 96, PAGE = 2048, COLS = PAGE / SLOT_W, ROWS = Math.floor(PAGE / SLOT_H);
class SignAtlas {
  constructor() { this.pages = []; this.n = 0; }
  slot() {
    const per = COLS * ROWS, p = Math.floor(this.n / per), i = this.n % per;
    if (!this.pages[p]) {
      const cv = document.createElement('canvas'); cv.width = PAGE; cv.height = PAGE;
      this.pages[p] = { cv, ctx: cv.getContext('2d') };
    }
    this.n++;
    const cx = (i % COLS) * SLOT_W, cy = Math.floor(i / COLS) * SLOT_H;
    // UV rectangle (texture flipY: v grows upwards)
    return { page: p, ctx: this.pages[p].ctx, x: cx, y: cy, u0: cx / PAGE, u1: (cx + SLOT_W) / PAGE, v0: 1 - (cy + SLOT_H) / PAGE, v1: 1 - cy / PAGE };
  }
  textures() {
    return this.pages.map(p => { const t = new THREE.CanvasTexture(p.cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; });
  }
}
function fitText(c, text, maxW, size, weight, family) {
  do { c.font = `${weight} ${size}px ${family}`; size -= 2; } while (c.measureText(text).width > maxW && size > 14);
}
function drawSign(sl, cat, name, sub, stars) {
  const c = sl.ctx, x = sl.x, y = sl.y, W = SLOT_W, H = SLOT_H;
  c.save(); c.beginPath(); c.rect(x, y, W, H); c.clip();
  c.fillStyle = cat.color; c.fillRect(x, y, W, H);
  const g = c.createLinearGradient(0, y, 0, y + H);
  g.addColorStop(0, 'rgba(255,255,255,0.18)'); g.addColorStop(1, 'rgba(0,0,0,0.25)');
  c.fillStyle = g; c.fillRect(x, y, W, H);
  c.strokeStyle = 'rgba(255,255,255,0.75)'; c.lineWidth = 4; c.strokeRect(x + 6, y + 6, W - 12, H - 12);
  c.fillStyle = cat.ink || '#fbf6ea'; c.textAlign = 'center'; c.textBaseline = 'middle';
  const serif = /bar|cafe|restaurant|pizzeria|hotel|bakery/.test(cat.key) ? 'Georgia, "Times New Roman", serif' : '"Trebuchet MS", "Segoe UI", sans-serif';
  fitText(c, name, W - 40, sub ? 52 : 60, 700, serif);
  c.fillText(name, x + W / 2, y + (sub ? H * 0.42 : H / 2));
  if (sub) { fitText(c, sub, W - 60, 20, 600, '"Trebuchet MS", sans-serif'); c.globalAlpha = 0.85; c.fillText(sub + (stars ? '  ' + '★'.repeat(stars) : ''), x + W / 2, y + H * 0.8); c.globalAlpha = 1; }
  c.restore();
}
function drawIcon(sl, kind) {
  const c = sl.ctx, x = sl.x, y = sl.y, W = SLOT_W, H = SLOT_H;
  c.save(); c.beginPath(); c.rect(x, y, W, H); c.clip();
  if (kind === 'cross') {
    c.fillStyle = '#0b2a14'; c.fillRect(x, y, W, H);
    c.fillStyle = '#35e06a'; c.shadowColor = '#35e06a'; c.shadowBlur = 16;
    const cx = x + W / 2, cy = y + H / 2, a = H * 0.36, b = H * 0.12;
    c.fillRect(cx - a, cy - b, 2 * a, 2 * b); c.fillRect(cx - b, cy - a, 2 * b, 2 * a);
  } else if (kind === 'T') {
    c.fillStyle = '#1b2f7a'; c.fillRect(x, y, W, H);
    c.fillStyle = '#ffffff'; c.font = '900 76px Georgia, serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('T', x + W / 2, y + H / 2 + 4);
  }
  c.restore();
}
// window displays: 8 interiors in one canvas (2 x 4 tiles of 512 x 256)
function displayTexture() {
  const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 1024;
  const c = cv.getContext('2d');
  let s = 7; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let k = 0; k < 8; k++) {
    const x = (k % 2) * 512, y = Math.floor(k / 2) * 256;
    const warm = [0.85, 1, 0.95, 0.9, 1, 0.95, 0.8, 1][k];
    const g = c.createRadialGradient(x + 256, y + 90, 20, x + 256, y + 120, 340);
    g.addColorStop(0, `rgb(${255 * warm | 0},${220 * warm | 0},${170 * warm | 0})`); g.addColorStop(1, '#2a221a');
    c.fillStyle = g; c.fillRect(x, y, 512, 256);
    if (k === 0 || k === 2 || k === 4) {            // shelves with goods
      for (let row = 0; row < 4; row++) {
        c.fillStyle = k === 2 ? '#e8eef0' : '#5a4632'; c.fillRect(x + 20, y + 40 + row * 52, 472, 6);
        for (let i = 0; i < 18; i++) {
          c.fillStyle = k === 2 ? `hsl(${120 + r() * 60},40%,${60 + r() * 30}%)` : k === 4 ? `hsl(${30 + r() * 15},60%,${45 + r() * 20}%)` : `hsl(${r() * 360},55%,${40 + r() * 25}%)`;
          const h = 18 + r() * 24;
          if (k === 4) { c.beginPath(); c.ellipse(x + 34 + i * 25, y + 40 + row * 52 - 9, 11, 8, 0, 0, 7); c.fill(); }
          else c.fillRect(x + 26 + i * 25, y + 40 + row * 52 - h, 18, h);
        }
      }
      if (k === 2) { c.fillStyle = '#2dbb5a'; c.fillRect(x + 236, y + 6, 40, 12); c.fillRect(x + 250, y - 8 + 6, 12, 40); }
    } else if (k === 1 || k === 7) {                 // café / lobby: tables, chairs, lamps
      for (let i = 0; i < 4; i++) {
        const tx = x + 60 + i * 115;
        c.fillStyle = '#1e140c'; c.fillRect(tx, y + 170, 60, 6); c.fillRect(tx + 27, y + 170, 6, 70);
        c.fillRect(tx - 18, y + 185, 5, 55); c.fillRect(tx + 72, y + 185, 5, 55);
        c.fillStyle = 'rgba(255,220,150,0.9)'; c.beginPath(); c.arc(tx + 30, y + 40, 12, 0, 7); c.fill();
      }
      c.fillStyle = '#3a2618'; c.fillRect(x, y + 120, 140, 136);        // counter
      if (k === 7) { c.fillStyle = '#2f5a2f'; c.beginPath(); c.arc(x + 460, y + 170, 40, 0, 7); c.fill(); }
    } else if (k === 3) {                            // clothes racks
      c.fillStyle = '#ccc'; c.fillRect(x + 30, y + 50, 452, 4);
      for (let i = 0; i < 14; i++) { c.fillStyle = `hsl(${r() * 360},35%,${35 + r() * 35}%)`; c.fillRect(x + 40 + i * 32, y + 56, 26, 90 + r() * 40); }
      c.fillStyle = '#ddd'; c.beginPath(); c.arc(x + 420, y + 120, 22, 0, 7); c.fill(); c.fillRect(x + 404, y + 140, 32, 90);
    } else if (k === 5) {                            // gelato counter
      c.fillStyle = '#eef3f5'; c.fillRect(x + 20, y + 150, 472, 106);
      for (let i = 0; i < 10; i++) { c.fillStyle = `hsl(${r() * 360},65%,${70 + r() * 15}%)`; c.fillRect(x + 32 + i * 46, y + 160, 40, 34); }
    } else if (k === 6) {                            // bank / office
      c.fillStyle = '#8b9097'; c.fillRect(x, y + 150, 512, 106);
      c.fillStyle = '#d8dde2'; for (let i = 0; i < 4; i++) c.fillRect(x + 40 + i * 120, y + 60, 80, 70);
    }
    // glass reflection
    const rg = c.createLinearGradient(x, y, x + 512, y + 256);
    rg.addColorStop(0, 'rgba(180,205,225,0.35)'); rg.addColorStop(0.4, 'rgba(255,255,255,0.05)'); rg.addColorStop(1, 'rgba(120,150,170,0.25)');
    c.fillStyle = rg; c.fillRect(x, y, 512, 256);
  }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
function stripeTexture() {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 64;
  const c = cv.getContext('2d');
  for (let i = 0; i < 8; i++) { c.fillStyle = i % 2 ? '#ffffff' : '#f3efe6'; c.fillRect(i * 32, 0, 32, 64); }
  for (let i = 0; i < 8; i += 2) { c.fillStyle = '#ffffff'; c.fillRect(i * 32, 0, 32, 64); }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping;
  return t;
}

// ---------------------------------------------------------------- build
export function buildShops(pois, blds, T) {
  const group = new THREE.Group();
  if (!pois.length) return { group, count: 0 };
  // building lookup
  const G = 40, grid = new Map();
  for (const b of blds) {
    const [x0, y0, x1, y1] = polyBounds(b.ring);
    for (let i = Math.floor(x0 / G); i <= Math.floor(x1 / G); i++) for (let j = Math.floor(y0 / G); j <= Math.floor(y1 / G); j++) {
      const k = i + ',' + j; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(b);
    }
  }
  const near = (x, y) => { const s = new Set(); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const b of grid.get((Math.floor(x / G) + i) + ',' + (Math.floor(y / G) + j)) || []) s.add(b); return s; };
  const inBuilding = (x, y) => [...near(x, y)].some(b => pointInPoly(x, y, b.ring));
  const atlas = new SignAtlas();
  const signB = [], disp = new Bucket(), awn = new Bucket({ color: 3 }), furn = new Bucket(), dark = new Bucket();
  const sb = (p) => signB[p] || (signB[p] = new Bucket());
  const used = new Map();     // wall usage, to keep neighbouring shopfronts apart
  let count = 0;

  for (const p of pois) {
    const cat = { ...CAT[p.kind], key: p.kind };
    // nearest wall within 15 m
    let best = null, bd = 15;
    for (const b of near(p.x, p.y)) {
      const r = b.ring;
      for (let i = 0; i < r.length; i++) {
        const a = r[i], q = r[(i + 1) % r.length];
        const dx = q[0] - a[0], dy = q[1] - a[1], L = Math.hypot(dx, dy);
        if (L < 2.5) continue;
        const t = Math.max(0, Math.min(1, ((p.x - a[0]) * dx + (p.y - a[1]) * dy) / (L * L)));
        const d = Math.hypot(a[0] + dx * t - p.x, a[1] + dy * t - p.y);
        if (d < bd) { bd = d; best = { b, a, L, ax: dx / L, ay: dy / L, t: t * L, i }; }
      }
    }
    if (!best) continue;
    const { b, a, L, ax, ay } = best;
    const nx = ay, ny = -ax;                              // outside (rings are CCW)
    const w = Math.min(Math.max(2.4, L - 0.8), cat.hotel ? 6 : 4.2);
    const key = b.id + ':' + best.i;
    const taken = used.get(key) || [];
    let t = Math.max(w / 2 + 0.4, Math.min(L - w / 2 - 0.4, best.t));
    for (const u of taken) if (Math.abs(u - t) < w) t = u + w + 0.3 > L - w / 2 ? u - w - 0.3 : u + w + 0.3;
    if (t < w / 2 || t > L - w / 2) continue;
    taken.push(t); used.set(key, taken);
    const ox = a[0] + ax * t, oy = a[1] + ay * t, base = b.pad;
    // point helper: along (m), up (m), out (m) -> three.js
    const V = (B, al, up, out, u, v) => B.vert(ox + ax * al + nx * out, base + up, -(oy + ay * al + ny * out), u, v);
    const quad = (B, al0, al1, up0, up1, out, u0, u1, v0, v1) => {
      const i0 = V(B, al0, up0, out, u0, v0), i1 = V(B, al1, up0, out, u1, v0), i2 = V(B, al1, up1, out, u1, v1), i3 = V(B, al0, up1, out, u0, v1);
      B.quad(i0, i1, i2, i3);
    };
    // dark recess + window display
    quad(dark, -w / 2 - 0.12, w / 2 + 0.12, 0.05, 2.75, 0.03, 0, 1, 0, 1);
    const d = cat.disp, du = (d % 2) * 0.5, dv = 1 - (Math.floor(d / 2) + 1) * 0.25;
    quad(disp, -w / 2 + 0.08, w / 2 - 0.08, 0.15, 2.55, 0.05, du, du + 0.5, dv, dv + 0.25);
    // fascia sign with the real name
    const sl = atlas.slot();
    const name = (p.name || cat.word).toUpperCase();
    const sub = cat.hotel ? (p.tags.tourism === 'hotel' ? 'HOTEL' : 'OSPITALITÀ') : p.name ? cat.word : '';
    drawSign(sl, cat, name, sub, cat.hotel ? Math.min(5, parseInt(p.tags.stars) || 0) : 0);
    const sh = Math.min(0.85, w * SLOT_H / SLOT_W * 1.6);
    quad(sb(sl.page), -w / 2, w / 2, 2.85, 2.85 + sh, 0.1, sl.u0, sl.u1, sl.v0, sl.v1);
    // awning
    if (cat.awn) {
      const col = new THREE.Color(cat.awn);
      const ex = { color: [col.r, col.g, col.b] };
      const top = 2.78, dep = cat.hotel ? 1.8 : 1.15;
      const i0 = awn.vert(ox - ax * (w / 2 + 0.15) + nx * 0.05, base + top, -(oy - ay * (w / 2 + 0.15) + ny * 0.05), 0, 1, ex);
      const i1 = awn.vert(ox + ax * (w / 2 + 0.15) + nx * 0.05, base + top, -(oy + ay * (w / 2 + 0.15) + ny * 0.05), w / 1.2, 1, ex);
      const i2 = awn.vert(ox + ax * (w / 2 + 0.15) + nx * dep, base + top - 0.45, -(oy + ay * (w / 2 + 0.15) + ny * dep), w / 1.2, 0, ex);
      const i3 = awn.vert(ox - ax * (w / 2 + 0.15) + nx * dep, base + top - 0.45, -(oy - ay * (w / 2 + 0.15) + ny * dep), 0, 0, ex);
      awn.quad(i0, i1, i2, i3);
      const i4 = awn.vert(ox + ax * (w / 2 + 0.15) + nx * dep, base + top - 0.75, -(oy + ay * (w / 2 + 0.15) + ny * dep), w / 1.2, 0.4, ex);
      const i5 = awn.vert(ox - ax * (w / 2 + 0.15) + nx * dep, base + top - 0.75, -(oy - ay * (w / 2 + 0.15) + ny * dep), 0, 0.4, ex);
      awn.quad(i3, i2, i4, i5);                          // valance
    }
    // projecting signs (perpendicular to the wall)
    if (cat.cross || cat.tsign) {
      const s2 = atlas.slot(); drawIcon(s2, cat.cross ? 'cross' : 'T');
      const al = w / 2 + 0.2, B = sb(s2.page);
      const i0 = B.vert(ox + ax * al + nx * 0.15, base + 3.0, -(oy + ay * al + ny * 0.15), s2.u0 + 0.35 * (s2.u1 - s2.u0), s2.v0);
      const i1 = B.vert(ox + ax * al + nx * 0.95, base + 3.0, -(oy + ay * al + ny * 0.95), s2.u0 + 0.65 * (s2.u1 - s2.u0), s2.v0);
      const i2 = B.vert(ox + ax * al + nx * 0.95, base + 3.8, -(oy + ay * al + ny * 0.95), s2.u0 + 0.65 * (s2.u1 - s2.u0), s2.v1);
      const i3 = B.vert(ox + ax * al + nx * 0.15, base + 3.8, -(oy + ay * al + ny * 0.15), s2.u0 + 0.35 * (s2.u1 - s2.u0), s2.v1);
      B.quad(i0, i1, i2, i3); B.quad(i1, i0, i3, i2);
    }
    // hotels: tall sign on the upper floors, reading bottom to top
    if (cat.hotel && b.levels >= 3) {
      const s3 = atlas.slot();
      drawSign(s3, cat, name, '', 0);
      const h0 = STOREY * 1.2, h1 = Math.min(b.levels * STOREY - 0.6, h0 + 7), al = -w / 2 - 0.7;
      const B = sb(s3.page);
      // rotated UVs: the slot's long side runs up the wall
      const i0 = B.vert(ox + ax * (al - 0.45) + nx * 0.12, base + h0, -(oy + ay * (al - 0.45) + ny * 0.12), s3.u0, s3.v1);
      const i1 = B.vert(ox + ax * (al + 0.45) + nx * 0.12, base + h0, -(oy + ay * (al + 0.45) + ny * 0.12), s3.u0, s3.v0);
      const i2 = B.vert(ox + ax * (al + 0.45) + nx * 0.12, base + h1, -(oy + ay * (al + 0.45) + ny * 0.12), s3.u1, s3.v0);
      const i3 = B.vert(ox + ax * (al - 0.45) + nx * 0.12, base + h1, -(oy + ay * (al - 0.45) + ny * 0.12), s3.u1, s3.v1);
      B.quad(i0, i1, i2, i3);
    }
    // outdoor tables for bars, cafés, restaurants, gelaterie
    for (let k = 0; k < (cat.tables || 0); k++) {
      const al = (k - (cat.tables - 1) / 2) * 2.1, out = 2.1;
      const tx = ox + ax * al + nx * out, ty = oy + ay * al + ny * out;
      if (inBuilding(tx, ty) || Math.abs(T.heightAt(tx, ty) - base) > 0.7) continue;
      const kk = T.idx(Math.round((tx - T.x0) / T.c), Math.round((ty - T.y0) / T.c));
      if (T.wgt[kk] > 1.0 && T.wgt[kk] > 1.025) continue;            // middle of a main road
      const g0 = T.heightAt(tx, ty);
      const rot = Math.atan2(ax, -ay);
      box(furn, tx, g0 + 0.74, ty, 0.8, 0.04, 0.8, rot);
      box(furn, tx, g0 + 0.37, ty, 0.07, 0.74, 0.07, rot);
      for (const sd of [-1, 1]) {
        const cx = tx + ax * 0.75 * sd, cy = ty + ay * 0.75 * sd;
        box(furn, cx, g0 + 0.45, cy, 0.45, 0.05, 0.45, rot);
        box(furn, cx + ax * 0.22 * sd, g0 + 0.7, cy + ay * 0.22 * sd, 0.05, 0.5, 0.45, rot);
        box(furn, cx, g0 + 0.22, cy, 0.04, 0.44, 0.04, rot);
      }
      if (cat.parasol) {
        box(furn, tx, g0 + 1.3, ty, 0.05, 2.6, 0.05, rot);
        const pc = new THREE.Color(cat.awn), ex = { color: [pc.r, pc.g, pc.b] };
        const c0 = awn.vert(tx, g0 + 2.65, -ty, 0.5, 1, ex);
        for (let i = 0; i < 8; i++) {
          const a0 = i / 8 * Math.PI * 2, a1 = (i + 1) / 8 * Math.PI * 2;
          const e0 = awn.vert(tx + Math.cos(a0) * 1.3, g0 + 2.25, -(ty + Math.sin(a0) * 1.3), 0, 0, ex);
          const e1 = awn.vert(tx + Math.cos(a1) * 1.3, g0 + 2.25, -(ty + Math.sin(a1) * 1.3), 1, 0, ex);
          awn.tri(c0, e0, e1);
        }
      }
    }
    count++;
  }
  // meshes
  const pages = atlas.textures();
  signB.forEach((B, i) => {
    if (!B || B.empty()) return;
    const m = new THREE.Mesh(B.geometry(), new THREE.MeshStandardMaterial({ map: pages[i], emissiveMap: pages[i], emissive: 0xffffff, emissiveIntensity: 0.22, roughness: 0.5,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    m.castShadow = false; group.add(m);
  });
  const add = (B, mat, cast) => { if (B.empty()) return; const m = new THREE.Mesh(B.geometry(), mat); m.castShadow = !!cast; m.receiveShadow = true; group.add(m); };
  add(dark, new THREE.MeshStandardMaterial({ color: 0x1a1612, roughness: 0.9 }));
  add(disp, new THREE.MeshStandardMaterial({ map: displayTexture(), emissiveMap: null, roughness: 0.15, metalness: 0.0, emissive: 0x2a2015 }));
  add(awn, new THREE.MeshStandardMaterial({ map: stripeTexture(), vertexColors: true, side: THREE.DoubleSide, roughness: 0.9 }), true);
  add(furn, new THREE.MeshStandardMaterial({ color: 0xd9d9d6, roughness: 0.5, metalness: 0.4 }), true);
  return { group, count };
}

function box(B, cx, cy, cyN, sx, sy, sz, rot) {
  // box centred at (cx, cy, y-north = cyN), rotated about the vertical axis
  const c = Math.cos(rot), s = Math.sin(rot);
  const P = (x, y, z) => [cx + x * c + z * s, cy + y, -cyN - x * s + z * c];
  const hx = sx / 2, hy = sy / 2, hz = sz / 2;
  const F = [
    [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]], [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]],
    [[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]], [[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]],
    [[-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]], [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]],
  ];
  for (const f of F) { const ids = f.map(([x, y, z]) => { const p = P(x, y, z); return B.vert(p[0], p[1], p[2], 0, 0); }); B.quad(ids[0], ids[1], ids[2], ids[3]); }
}
