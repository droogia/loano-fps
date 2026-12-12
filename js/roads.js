// Loano FPS - roads, footpaths, railway and harbour structures.
// Roads are real geometry, level across their width, with a height profile smoothed along the
// road and shared at junctions. The terrain is cut and filled to meet them (see terrain.js).
import * as THREE from 'three';
import { ChunkedBuckets, triangulate } from './util.js';

// width (m), bucket (material), rank (draw/stamp priority), window (profile smoothing, m), stamp
const CLASSES = {
  motorway: [11, 'marked', 7, 40, 1], trunk: [10, 'marked', 7, 40, 1], primary: [9.5, 'marked', 6, 35, 1],
  secondary: [8.5, 'marked', 5, 30, 1], tertiary: [7.5, 'marked', 4, 25, 1],
  motorway_link: [6, 'asphalt', 4, 20, 1], trunk_link: [6, 'asphalt', 4, 20, 1], primary_link: [6, 'asphalt', 4, 20, 1],
  secondary_link: [6, 'asphalt', 4, 20, 1], tertiary_link: [6, 'asphalt', 4, 20, 1],
  unclassified: [6, 'asphalt', 3, 20, 1], residential: [6, 'asphalt', 3, 20, 1], road: [6, 'asphalt', 3, 20, 1],
  living_street: [5, 'paving', 3, 15, 1], service: [4, 'asphalt', 2, 12, 1], pedestrian: [6, 'paving', 2, 12, 1],
  // footpaths are not stamped into the terrain: they become small walled terraces (crêuze)
  footway: [2.5, 'sidewalk', 1, 6, 0], cycleway: [2.5, 'asphalt', 1, 6, 0], path: [1.8, 'dirt', 1, 5, 0],
  bridleway: [2, 'dirt', 1, 5, 0], track: [3, 'dirt', 1, 6, 0], steps: [2.2, 'paving', 1, 3, 0],
};

const parseW = (v) => { const f = parseFloat(String(v || '').replace(',', '.')); return isFinite(f) && f > 0.5 && f < 40 ? f : 0; };

export function buildRoads(osm, T) {
  const ways = [];
  const nodeUse = new Map();
  for (const l of osm.lines) {
    const t = l.tags;
    let cl = null, rail = false;
    if (t.highway && CLASSES[t.highway]) cl = CLASSES[t.highway];
    else if (t.railway && /^(rail|light_rail|narrow_gauge)$/.test(t.railway)) { cl = [3.6, 'rail', 2, 40, 1]; rail = true; }
    if (!cl) continue;
    if (t.tunnel && t.tunnel !== 'no') continue;
    if (t.highway === 'footway' && t.footway === 'sidewalk') continue;   // drawn as part of the town paving
    if (t.area === 'yes') continue;
    let w = parseW(t.width) || cl[0];
    if (cl[1] === 'marked' && t.lanes) w = Math.max(w, parseInt(t.lanes) * 3.3 || w);
    if (t.service === 'parking_aisle') w = 4;
    const way = { l, w, bucket: cl[1], rank: cl[2], win: cl[3], stamp: !!cl[4], rail,
      bridge: !!(t.bridge && t.bridge !== 'no'), name: t.name || t.ref || '' };
    ways.push(way);
    for (const id of l.ids) nodeUse.set(id, (nodeUse.get(id) || 0) + 1);
  }

  // ---- junction heights: one height per shared node, from the smoothed natural terrain
  const nodeH = new Map();
  const H = (id, x, y) => {
    let h = nodeH.get(id);
    if (h === undefined) {
      let s = 0, n = 0;
      for (const [dx, dy] of [[0, 0], [9, 0], [-9, 0], [0, 9], [0, -9], [6, 6], [-6, -6], [6, -6], [-6, 6]]) { s += T.baseAt(x + dx, y + dy); n++; }
      h = s / n;
      if (T.distSeaAt(x, y) > -2) h = Math.max(h, 0.4);
      nodeH.set(id, h);
    }
    return h;
  };

  // ---- profiles
  for (const way of ways) {
    const { pts, ids } = way.l;
    const S = [];   // samples {x, y, s, pin}
    let s = 0;
    for (let i = 0; i < pts.length; i++) {
      const [x, y] = pts[i];
      const pinned = i === 0 || i === pts.length - 1 || (nodeUse.get(ids[i]) || 0) > 1;
      if (i > 0) {
        const [px, py] = pts[i - 1];
        const L = Math.hypot(x - px, y - py);
        const n = Math.max(1, Math.ceil(L / 4));
        for (let k = 1; k < n; k++) S.push({ x: px + (x - px) * k / n, y: py + (y - py) * k / n, s: s + L * k / n, pin: null });
        s += L;
      }
      S.push({ x, y, s, pin: pinned ? H(ids[i], x, y) : null });
    }
    if (S.length < 2) { way.S = null; continue; }
    // raw height: natural terrain; for footpaths the highest point across the path
    const half = way.w / 2;
    const raw = S.map((p, i) => {
      if (way.stamp) return T.baseAt(p.x, p.y);
      const q = S[Math.min(i + 1, S.length - 1)], o = S[Math.max(i - 1, 0)];
      let dx = q.x - o.x, dy = q.y - o.y; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
      return Math.max(T.baseAt(p.x, p.y), T.baseAt(p.x - dy * half, p.y + dx * half), T.baseAt(p.x + dy * half, p.y - dx * half));
    });
    // moving average along the arc length
    const ma = new Float32Array(S.length);
    let a = 0, b = 0, sum = 0;
    for (let i = 0; i < S.length; i++) {
      while (b < S.length && S[b].s <= S[i].s + way.win) sum += raw[b++];
      while (S[a].s < S[i].s - way.win) sum -= raw[a++];
      ma[i] = sum / (b - a);
    }
    // pin to junction heights, interpolating the correction between pins
    const pins = S.map((p, i) => p.pin !== null ? i : -1).filter(i => i >= 0);
    const h = new Float32Array(S.length);
    for (let k = 0; k < pins.length - 1; k++) {
      const i0 = pins[k], i1 = pins[k + 1];
      const r0 = S[i0].pin - ma[i0], r1 = S[i1].pin - ma[i1];
      for (let i = i0; i <= i1; i++) {
        const t = (S[i].s - S[i0].s) / ((S[i1].s - S[i0].s) || 1);
        h[i] = way.bridge ? S[i0].pin + (S[i1].pin - S[i0].pin) * t : ma[i] + r0 + (r1 - r0) * t;
      }
    }
    if (!way.stamp) for (let i = 0; i < S.length; i++) if (S[i].pin === null) h[i] = Math.max(h[i], raw[i] - 0.05);
    way.S = S; way.h = h;
  }

  // ---- cut & fill (low rank first so main roads win)
  ways.filter(w => w.S && w.stamp && !w.bridge).sort((a, b) => a.rank - b.rank).forEach(way => {
    const { S, h } = way;
    for (let i = 0; i < S.length - 1; i++)
      T.stampSegment(S[i].x, S[i].y, h[i], S[i + 1].x, S[i + 1].y, h[i + 1], way.w / 2, way.rank);
  });
  return { ways, build: () => buildRoadMeshes(ways, osm, T) };
}

// ---------------------------------------------------------------- meshes (after the terrain is final)
function buildRoadMeshes(ways, osm, T) {
  const B = new ChunkedBuckets({});
  const named = [];
  for (const way of ways) {
    if (!way.S) continue;
    const { S, h } = way;
    const bucket = B.get(S[0].x, S[0].y, way.bucket);
    const wall = B.get(S[0].x, S[0].y, 'wall');
    const half = way.w / 2;
    const lift = 0.03 + way.rank * 0.012;
    const n = S.length;
    let prevL = -1, prevR = -1, prevWL = -1, prevWR = -1;
    for (let i = 0; i < n; i++) {
      // miter direction
      const p = S[i], q = S[Math.min(i + 1, n - 1)], o = S[Math.max(i - 1, 0)];
      let d1x = p.x - o.x, d1y = p.y - o.y, d2x = q.x - p.x, d2y = q.y - p.y;
      let l1 = Math.hypot(d1x, d1y), l2 = Math.hypot(d2x, d2y);
      if (!l1) { d1x = d2x; d1y = d2y; l1 = l2; } if (!l2) { d2x = d1x; d2y = d1y; l2 = l1; }
      d1x /= l1; d1y /= l1; d2x /= l2; d2y /= l2;
      let tx = d1x + d2x, ty = d1y + d2y; const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
      const nxv = -ty, nyv = tx;                       // left normal
      const miter = Math.min(2, 1 / Math.max(0.3, nxv * -d2y + nyv * d2x));
      const lx = p.x + nxv * half * miter, ly = p.y + nyv * half * miter;
      const rx = p.x - nxv * half * miter, ry = p.y - nyv * half * miter;
      const y3 = h[i] + lift;
      let u0, u1, v;
      switch (way.bucket) {
        case 'marked': case 'rail': u0 = 0; u1 = 1; v = p.s / (way.bucket === 'rail' ? 2.4 : 12); break;
        default: u0 = 0; u1 = way.w; v = p.s;
      }
      const L = bucket.vert(lx, y3, -ly, u0, v), R = bucket.vert(rx, y3, -ry, u1, v);
      // side walls / curbs, down to below the terrain
      const bl = Math.min(T.heightAt(lx, ly), y3 - 0.25) - 0.4, br = Math.min(T.heightAt(rx, ry), y3 - 0.25) - 0.4;
      const wl0 = wall.vert(lx, y3, -ly, p.s, y3), wl1 = wall.vert(lx, bl, -ly, p.s, bl);
      const wr0 = wall.vert(rx, y3, -ry, p.s, y3), wr1 = wall.vert(rx, br, -ry, p.s, br);
      if (i > 0) {
        bucket.quad(prevL, prevR, R, L);
        wall.quad(prevWL + 1, prevWL, wl0, wl1);       // left wall faces outwards (left)
        wall.quad(prevWR, prevWR + 1, wr1, wr0);
      }
      prevL = L; prevR = R; prevWL = wl0; prevWR = wr0;
    }
    if (way.name && !way.rail) named.push({ name: way.name, pts: S.map((s, i) => [s.x, s.y, h[i]]), w: way.w });
  }
  buildHarbour(osm, T, B);
  return { B, named };
}

// piers and breakwaters
function buildHarbour(osm, T, B) {
  const deckH = 1.3;
  for (const l of osm.lines) {
    const mm = l.tags.man_made;
    if (!mm || !/pier|breakwater|groyne/.test(mm)) continue;
    const w = parseW(l.tags.width) || (mm === 'pier' ? 3 : 7);
    const top = mm === 'pier' ? deckH : 1.8;
    const deck = B.get(l.pts[0][0], l.pts[0][1], mm === 'pier' ? 'concrete' : 'wall');
    const wall = B.get(l.pts[0][0], l.pts[0][1], 'wall');
    let s = 0, prev = null;
    for (let i = 0; i < l.pts.length; i++) {
      const p = l.pts[i], q = l.pts[Math.min(i + 1, l.pts.length - 1)], o = l.pts[Math.max(i - 1, 0)];
      let tx = q[0] - o[0], ty = q[1] - o[1]; const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
      if (i > 0) s += Math.hypot(p[0] - o[0], p[1] - o[1]);
      const lx = p[0] - ty * w / 2, ly = p[1] + tx * w / 2, rx = p[0] + ty * w / 2, ry = p[1] - tx * w / 2;
      const yt = Math.max(top, T.heightAt(p[0], p[1]) + 0.3);
      const L = deck.vert(lx, yt, -ly, 0, s), R = deck.vert(rx, yt, -ry, w, s);
      const a = wall.vert(lx, yt, -ly, s, yt), b = wall.vert(lx, -4, -ly, s, -4);
      const c = wall.vert(rx, yt, -ry, s, yt), d = wall.vert(rx, -4, -ry, s, -4);
      if (prev) {
        deck.quad(prev[0], prev[1], R, L);
        wall.quad(prev[2] + 1, prev[2], a, b);
        wall.quad(prev[3], prev[3] + 1, d, c);
      }
      prev = [L, R, a, c];
    }
  }
  for (const a of osm.areas) {
    const mm = a.tags.man_made;
    if (!mm || !/pier|breakwater|quay/.test(mm)) continue;
    const ring = a.outer;
    const top = mm === 'pier' ? deckH : 1.8;
    const c0 = ring[0];
    const deck = B.get(c0[0], c0[1], mm === 'pier' ? 'concrete' : 'wall');
    const wall = B.get(c0[0], c0[1], 'wall');
    const tri = triangulate(ring);
    const yt = Math.max(top, ...ring.map(p => T.heightAt(p[0], p[1]) + 0.2));
    const base = deck.n;
    for (const p of ring) deck.vert(p[0], yt, -p[1], p[0], p[1]);
    for (const t of tri) deck.tri(base + t[0], base + t[1], base + t[2]);
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length];
      const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const v0 = wall.vert(p[0], -4, -p[1], 0, -4), v1 = wall.vert(q[0], -4, -q[1], L, -4);
      const v2 = wall.vert(q[0], yt, -q[1], L, yt), v3 = wall.vert(p[0], yt, -p[1], 0, yt);
      wall.quad(v0, v1, v2, v3);
    }
  }
}

export function roadMaterials(T) {
  // polygonOffset keeps the road surface above the (coplanar) cut terrain at any distance
  const std = (map, normalMap, rank, extra = {}) => new THREE.MeshStandardMaterial({ map, normalMap: normalMap || null, roughness: 0.9, metalness: 0,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 - rank, ...extra });
  return {
    marked: std(T.roadMarked, T.roadMarkedN, 4, { roughness: 0.8 }),
    asphalt: std(T.asphalt, T.asphaltN, 3, { roughness: 0.82 }),
    paving: std(T.paving, T.pavingN, 2, { roughness: 0.85 }),
    sidewalk: std(T.sidewalk, T.sidewalkN, 1, { roughness: 0.85 }),
    concrete: std(T.concrete, T.concreteN, 1),
    dirt: std(T.dirt, T.dirtN, 0, { roughness: 0.95 }),
    rail: std(T.rail, null, 2, { roughness: 0.8 }),
    wall: new THREE.MeshStandardMaterial({ map: T.wall, normalMap: T.wallN, roughness: 0.9 }),
  };
}
