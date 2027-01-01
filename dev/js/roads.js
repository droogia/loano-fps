// Loano FPS - roads, footpaths, railway and harbour structures.
// Roads are real geometry, level across their width, with a height profile smoothed along the
// road and shared at junctions (junctions are flat plateaus). The terrain is cut and filled to
// meet them (terrain.js) and then carved so it can never rise above a road surface.
import * as THREE from 'three';
import { wetify } from './weather.js';
import { ChunkedBuckets, triangulate } from './util.js';
import { pointInPoly, polyBounds } from './geo.js';

// width (m), bucket (material), rank (draw/stamp priority), window (profile smoothing, m), stamp
const CLASSES = {
  motorway: [11, 'marked', 7, 40, 1], trunk: [10, 'marked', 7, 40, 1], primary: [9.5, 'marked', 6, 35, 1],
  secondary: [8.5, 'marked', 5, 30, 1], tertiary: [7.5, 'marked', 4, 25, 1],
  motorway_link: [6, 'asphalt', 4, 20, 1], trunk_link: [6, 'asphalt', 4, 20, 1], primary_link: [6, 'asphalt', 4, 20, 1],
  secondary_link: [6, 'asphalt', 4, 20, 1], tertiary_link: [6, 'asphalt', 4, 20, 1],
  unclassified: [6, 'asphalt', 3, 20, 1], residential: [6, 'asphalt', 3, 20, 1], road: [6, 'asphalt', 3, 20, 1],
  living_street: [5, 'paving', 3, 15, 1], service: [4, 'asphalt', 2, 12, 1], pedestrian: [5, 'paving', 2, 12, 1],
  // footpaths are not stamped into the terrain: they become small walled terraces (crêuze)
  footway: [2.5, 'sidewalk', 1, 6, 0], cycleway: [2.5, 'asphalt', 1, 6, 0], path: [1.8, 'dirt', 1, 5, 0],
  bridleway: [2, 'dirt', 1, 5, 0], track: [3, 'dirt', 1, 6, 0], steps: [2.2, 'paving', 1, 3, 0], corridor: [2.2, 'paving', 1, 3, 0],
};
const FOOT = /^(footway|path|steps|cycleway|pedestrian|bridleway|corridor)$/;
const parseW = (v) => { const f = parseFloat(String(v || '').replace(',', '.')); return isFinite(f) && f > 0.5 && f < 40 ? f : 0; };
const segX = (a, b, c, d) => {   // proper 2D segment intersection
  const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b);
};

export function buildRoads(osm, T) {
  const ways = [];
  const nodeUse = new Map(), nodeHalfW = new Map(), nodeRoad = new Set();
  for (const l of osm.lines) {
    const t = l.tags;
    let cl = null, rail = false;
    if (t.highway && CLASSES[t.highway]) cl = CLASSES[t.highway];
    else if (t.railway && /^(rail|light_rail|narrow_gauge)$/.test(t.railway)) { cl = [3.6, 'rail', 2, 40, 1]; rail = true; }
    if (!cl) continue;
    if (t.highway === 'footway' && t.footway === 'sidewalk') continue;   // part of the town paving
    if (t.area === 'yes') continue;
    let tunnel = null;
    if (t.tunnel && t.tunnel !== 'no') {
      let L = 0; for (let i = 1; i < l.pts.length; i++) L += Math.hypot(l.pts[i][0] - l.pts[i - 1][0], l.pts[i][1] - l.pts[i - 1][1]);
      if (t.tunnel === 'building_passage' || (t.covered === 'yes' && L < 60)) tunnel = 'passage';
      else if (!rail && L < 120) tunnel = 'under';                       // short underpass
      else continue;                                                      // real tunnels are not drawn
    }
    let w = parseW(t.width) || cl[0];
    if (cl[1] === 'marked' && t.lanes) w = Math.max(w, parseInt(t.lanes) * 3.3 || w);
    if (t.service === 'parking_aisle') w = 4;
    if (tunnel === 'passage') w = Math.min(w, 3.2);
    const way = { l, w, bucket: cl[1], rank: cl[2], win: cl[3], stamp: !!cl[4] && !tunnel, rail, tunnel,
      foot: FOOT.test(t.highway || ''), bridge: !!(t.bridge && t.bridge !== 'no'), name: t.name || t.ref || '' };
    ways.push(way);
    for (const id of l.ids) {
      nodeUse.set(id, (nodeUse.get(id) || 0) + 1);
      nodeHalfW.set(id, Math.max(nodeHalfW.get(id) || 0, w / 2));
      if (!rail) nodeRoad.add(id);
    }
  }
  const railWays = ways.filter(w => w.rail);
  // level crossings: a road and a railway sharing a node
  const levelCrossings = [];
  for (const w of railWays) w.l.ids.forEach((id, i) => { if (nodeRoad.has(id)) levelCrossings.push(w.l.pts[i]); });

  // underpasses dip below the railway they cross (the adjacent ways become the ramps)
  for (const w of ways) {
    if (w.tunnel !== 'under') continue;
    const p = w.l.pts;
    let crossesRail = false;
    for (const r of railWays) {
      const q = r.l.pts;
      for (let i = 0; i < p.length - 1 && !crossesRail; i++)
        for (let j = 0; j < q.length - 1; j++) if (segX(p[i], p[i + 1], q[j], q[j + 1])) { crossesRail = true; break; }
      if (crossesRail) break;
    }
    w.dip = crossesRail ? (w.foot ? 3.0 : 4.6) : 0;
  }

  // ---- junction heights: graph relaxation of node heights (smooth network following the terrain)
  const isPin = (id, i, n) => i === 0 || i === n - 1 || (nodeUse.get(id) || 0) > 1;
  const H0 = new Map(), nbr = new Map();
  for (const w of ways) {
    const { pts, ids } = w.l;
    let prev = -1, acc = 0;
    for (let i = 0; i < pts.length; i++) {
      if (i > 0) acc += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      if (!isPin(ids[i], i, pts.length)) continue;
      const id = ids[i];
      if (!H0.has(id)) {
        let h = T.baseAt(pts[i][0], pts[i][1]);
        if (T.distSeaAt(pts[i][0], pts[i][1]) > -2) h = Math.max(h, 0.4);
        H0.set(id, h);
      }
      if (prev >= 0 && !w.bridge) {
        const a = ids[prev], wgt = 1 / Math.max(4, acc);
        if (!nbr.has(a)) nbr.set(a, []);
        if (!nbr.has(id)) nbr.set(id, []);
        nbr.get(a).push([id, wgt]); nbr.get(id).push([a, wgt]);
      }
      prev = i; acc = 0;
    }
  }
  let NH = new Map(H0);
  for (let it = 0; it < 30; it++) {
    const nx = new Map();
    for (const [id, h0] of H0) {
      const nb = nbr.get(id);
      if (!nb) { nx.set(id, h0); continue; }
      let s = 0, ws = 0;
      for (const [m, wgt] of nb) { s += NH.get(m) * wgt; ws += wgt; }
      nx.set(id, 0.5 * h0 + 0.5 * s / ws);
    }
    NH = nx;
  }
  for (const w of ways) if (w.dip) {
    const ids = w.l.ids;
    for (const id of [ids[0], ids[ids.length - 1]]) NH.set(id, NH.get(id) - w.dip);
  }

  // ---- profiles
  const profile = (way, groundAt, step) => {
    const { pts, ids } = way.l;
    const S = [];
    let s = 0;
    for (let i = 0; i < pts.length; i++) {
      const [x, y] = pts[i];
      if (i > 0) {
        const [px, py] = pts[i - 1];
        const L = Math.hypot(x - px, y - py);
        const n = Math.max(1, Math.ceil(L / step));
        for (let k = 1; k < n; k++) S.push({ x: px + (x - px) * k / n, y: py + (y - py) * k / n, s: s + L * k / n, pin: null });
        s += L;
      }
      const pin = isPin(ids[i], i, pts.length);
      S.push({ x, y, s, pin: pin ? NH.get(ids[i]) : null, id: ids[i], junction: (nodeUse.get(ids[i]) || 0) > 1 });
    }
    if (S.length < 2) return null;
    const half = way.w / 2;
    const raw = S.map((p, i) => {
      if (way.stamp) return groundAt(p.x, p.y);
      const q = S[Math.min(i + 1, S.length - 1)], o = S[Math.max(i - 1, 0)];
      let dx = q.x - o.x, dy = q.y - o.y; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
      let m = -Infinity;
      for (const f of [-1, -0.5, 0, 0.5, 1]) m = Math.max(m, groundAt(p.x - dy * half * f, p.y + dx * half * f));
      return m;
    });
    const ma = new Float32Array(S.length);
    let a = 0, b = 0, sum = 0;
    for (let i = 0; i < S.length; i++) {
      while (b < S.length && S[b].s <= S[i].s + way.win) sum += raw[b++];
      while (S[a].s < S[i].s - way.win) sum -= raw[a++];
      ma[i] = sum / (b - a);
    }
    const pins = S.map((p, i) => p.pin !== null ? i : -1).filter(i => i >= 0);
    const h = new Float32Array(S.length);
    const flat = way.bridge || way.tunnel;
    for (let k = 0; k < pins.length - 1; k++) {
      const i0 = pins[k], i1 = pins[k + 1];
      const r0 = S[i0].pin - ma[i0], r1 = S[i1].pin - ma[i1];
      for (let i = i0; i <= i1; i++) {
        const t = (S[i].s - S[i0].s) / ((S[i1].s - S[i0].s) || 1);
        h[i] = flat ? S[i0].pin + (S[i1].pin - S[i0].pin) * t : ma[i] + r0 + (r1 - r0) * t;
      }
    }
    // flat plateau around every junction, blending back over 10 m
    if (!flat) for (const i0 of pins) {
      if (!S[i0].junction) continue;
      const R = (nodeHalfW.get(S[i0].id) || half) + 1.5;
      for (let i = 0; i < S.length; i++) {
        const d = Math.abs(S[i].s - S[i0].s);
        if (d > R + 10) continue;
        const t = d <= R ? 1 : 1 - (d - R) / 10;
        h[i] = h[i] * (1 - t) + S[i0].pin * t;
      }
    }
    if (!way.stamp && !flat) for (let i = 0; i < S.length; i++) if (S[i].pin === null) h[i] = Math.max(h[i], raw[i] + 0.04);
    way.S = S; way.h = h;
    return way;
  };
  for (const way of ways) if (way.stamp || way.tunnel || way.bridge) profile(way, (x, y) => T.baseAt(x, y), 4);

  // ---- cut & fill (low rank first so main roads win; underpasses beat the railway above them)
  const sp = (w) => w.tunnel === 'under' ? w.rank + 4 : w.rank;
  ways.filter(w => w.S && (w.stamp || w.tunnel === 'under') && !w.bridge).sort((a, b) => sp(a) - sp(b)).forEach(way => {
    const { S, h } = way;
    for (let i = 0; i < S.length - 1; i++)
      T.stampSegment(S[i].x, S[i].y, h[i], S[i + 1].x, S[i + 1].y, h[i + 1], way.w / 2, sp(way));
  });

  // After T.applyStamps(): footpaths follow the final ground (as walled terraces, never under it),
  // then the terrain is carved below every road, bridge, underpass and passage.
  const finalize = () => {
    for (const way of ways) if (!way.S) profile(way, (x, y) => T.heightAt(x, y), 2);
    for (const way of ways) {
      if (!way.S || (!way.stamp && !way.tunnel && !way.bridge)) continue;
      const { S, h } = way;
      const reach = way.tunnel ? 0.6 : 1.45;           // underpasses and passages: narrow cut only
      for (let i = 0; i < S.length - 1; i++) T.carveSegment(S[i].x, S[i].y, h[i], S[i + 1].x, S[i + 1].y, h[i + 1], way.w / 2, 0.15, reach);
    }
  };
  return { ways, levelCrossings, finalize, build: (blds) => buildRoadMeshes(ways, osm, T, blds, levelCrossings) };
}

// ---------------------------------------------------------------- meshes (after the terrain is final)
function addBox(B, cx, cy, cz, sx, sy, sz, rot) {
  // box rotated about Y (three.js coordinates)
  const c = Math.cos(rot), s = Math.sin(rot);
  const P = (x, y, z) => [cx + x * c + z * s, cy + y, cz - x * s + z * c];
  const hx = sx / 2, hy = sy / 2, hz = sz / 2;
  const faces = [
    [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]], [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]],
    [[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]], [[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]],
    [[-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]], [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]],
  ];
  for (const f of faces) {
    const ids = f.map(([x, y, z], k) => { const p = P(x, y, z); return B.vert(p[0], p[1], p[2], k === 1 || k === 2 ? 1 : 0, k >= 2 ? 1 : 0); });
    B.quad(ids[0], ids[1], ids[2], ids[3]);
  }
}

function buildRoadMeshes(ways, osm, T, blds, levelCrossings) {
  const B = new ChunkedBuckets({});
  const named = [], edges = [], passages = [], wires = [];
  // spatial lookup of building footprints (for building passages)
  const BG = 40, bgrid = new Map();
  for (const b of blds || []) {
    const [x0, y0, x1, y1] = polyBounds(b.ring);
    for (let i = Math.floor(x0 / BG); i <= Math.floor(x1 / BG); i++) for (let j = Math.floor(y0 / BG); j <= Math.floor(y1 / BG); j++) {
      const k = i + ',' + j; if (!bgrid.has(k)) bgrid.set(k, []); bgrid.get(k).push(b);
    }
  }
  const bAt = (x, y) => (bgrid.get(Math.floor(x / BG) + ',' + Math.floor(y / BG)) || []).find(b => pointInPoly(x, y, b.ring));
  const rails = ways.filter(w => w.rail && w.S);
  const nearOtherRail = (x, y, self, d) => rails.some(r => r !== self && r.S.some(p => Math.abs(p.x - x) < d && Math.abs(p.y - y) < d &&
    Math.hypot(p.x - x, p.y - y) < d));

  for (const way of ways) {
    if (!way.S) continue;
    const { S, h } = way;
    const bucket = B.get(S[0].x, S[0].y, way.bucket);
    const wall = B.get(S[0].x, S[0].y, 'wall');
    const half = way.w / 2;
    const lift = 0.04 + way.rank * 0.015;
    const n = S.length;
    const frame = [];
    let prevL = -1, prevR = -1, prevWL = -1, prevWR = -1;
    for (let i = 0; i < n; i++) {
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
      frame.push({ x: p.x, y: p.y, s: p.s, h: y3, nx: nxv, ny: nyv, tx, ty });
      let u0, u1, v;
      switch (way.bucket) {
        case 'marked': case 'rail': u0 = 0; u1 = 1; v = p.s / (way.bucket === 'rail' ? 2.4 : 12); break;
        default: u0 = 0; u1 = way.w; v = p.s;
      }
      const L = bucket.vert(lx, y3, -ly, u0, v), R = bucket.vert(rx, y3, -ry, u1, v);
      // side walls: curbs / retaining walls down into the ground, or a deck edge over a gap
      const gl = T.heightAt(lx, ly), gr = T.heightAt(rx, ry);
      const deck = way.bridge || y3 - Math.min(gl, gr) > 2.5;
      const bl = deck ? y3 - 0.9 : Math.min(gl, y3 - 0.25) - 0.4, br = deck ? y3 - 0.9 : Math.min(gr, y3 - 0.25) - 0.4;
      const wl0 = wall.vert(lx, y3, -ly, p.s, y3), wl1 = wall.vert(lx, bl, -ly, p.s, bl);
      const wr0 = wall.vert(rx, y3, -ry, p.s, y3), wr1 = wall.vert(rx, br, -ry, p.s, br);
      if (i > 0) {
        bucket.quad(prevL, prevR, R, L);
        wall.quad(prevWL + 1, prevWL, wl0, wl1);
        wall.quad(prevWR, prevWR + 1, wr1, wr0);
        if (deck) wall.quad(prevWL + 1, wl1, wr1, prevWR + 1);   // underside of the deck
      }
      prevL = L; prevR = R; prevWL = wl0; prevWR = wr0;
    }
    if (way.name && !way.rail) named.push({ name: way.name, pts: S.map((s, i) => [s.x, s.y, h[i]]), w: way.w });
    if (way.rail) railFurniture(way, frame, B, T, edges, wires, nearOtherRail, levelCrossings);
    if (way.tunnel === 'passage') buildPassage(way, frame, B, bAt, edges, passages);
  }
  buildHarbour(osm, T, B);
  return { B, named, edges, passages, wires };
}

// ---------------------------------------------------------------- railway: fences, masts, wires
function railFurniture(way, F, B, T, edges, wires, nearOtherRail, levelCrossings) {
  const half = way.w / 2;
  const fence = B.get(F[0].x, F[0].y, 'fence');
  const metal = B.get(F[0].x, F[0].y, 'metal');
  const nearCrossing = (x, y) => levelCrossings.some(p => Math.hypot(p[0] - x, p[1] - y) < 7);
  for (const side of [1, -1]) {
    const off = half + 1.4;
    let prev = null, lastMast = -1e9;
    for (let i = 0; i < F.length; i++) {
      const f = F[i];
      const x = f.x + f.nx * off * side, y = f.y + f.ny * off * side;
      const skip = nearOtherRail(x, y, way, 3.4) || nearCrossing(x, y) || f.h - T.heightAt(x, y) > 2.5;
      const g = skip ? 0 : Math.max(T.heightAt(x, y), f.h - 0.6);
      const cur = skip ? null : { x, y, g, s: f.s };
      if (prev && cur) {
        const a = fence.vert(prev.x, prev.g, -prev.y, prev.s / 2.5, 0), b = fence.vert(x, g, -y, f.s / 2.5, 0);
        const c = fence.vert(x, g + 1.9, -y, f.s / 2.5, 1), d = fence.vert(prev.x, prev.g + 1.9, -prev.y, prev.s / 2.5, 1);
        fence.quad(a, b, c, d);
        edges.push([prev.x, prev.y, x, y, g + 1.9, 'fence']);
      }
      prev = cur;
      // catenary mast on the outer side, every ~55 m
      if (!skip && f.s - lastMast > 55 && !nearOtherRail(f.x + f.nx * (half + 4.5) * side, f.y + f.ny * (half + 4.5) * side, way, 4.5)) {
        lastMast = f.s;
        const mx = f.x + f.nx * (half + 0.9) * side, my = f.y + f.ny * (half + 0.9) * side;
        addBox(metal, mx, f.h + 3.6, -my, 0.28, 7.2, 0.28, Math.atan2(f.tx, -f.ty));
        const ax = f.x + f.nx * (half - 0.7) * side, ay = f.y + f.ny * (half - 0.7) * side;
        addBox(metal, ax, f.h + 6.3, -ay, 0.1, 0.1, 3.3, Math.atan2(f.nx, -f.ny));
      }
    }
  }
  for (let i = 0; i < F.length - 1; i++) wires.push(F[i].x, F[i].h + 5.6, -F[i].y, F[i + 1].x, F[i + 1].h + 5.6, -F[i + 1].y);
}

// ---------------------------------------------------------------- building passages (voltini)
function buildPassage(way, F0, B, bAt, edges, passages) {
  const half = way.w / 2, top = 3.1;
  // a passage way often stops just inside the building: extend it to the wall at both ends
  const F = F0.slice();
  const extend = (end, prev, atStart) => {
    if (!bAt(end.x, end.y)) return;
    let dx = end.x - prev.x, dy = end.y - prev.y; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
    for (let d = 0.5; d <= 12; d += 0.5) {
      const x = end.x + dx * d, y = end.y + dy * d;
      if (!bAt(x, y)) {
        const f = { ...end, x: x + dx * 0.3, y: y + dy * 0.3, s: end.s + (atStart ? -(d + 0.3) : d + 0.3) };
        if (atStart) F.unshift(f); else F.push(f);
        return;
      }
    }
  };
  if (F.length >= 2) { extend(F0[0], F0[1], true); extend(F0[F0.length - 1], F0[F0.length - 2], false); }
  const vault = B.get(F[0].x, F[0].y, 'vault');
  const portal = B.get(F[0].x, F[0].y, 'portal');
  for (let i = 0; i < F.length - 1; i++) {
    const a = F[i], b = F[i + 1];
    passages.push([a.x, a.y, b.x, b.y, half]);
    const ba = bAt(a.x, a.y), bb = bAt(b.x, b.y), bm = bAt((a.x + b.x) / 2, (a.y + b.y) / 2);
    if (!bm && !ba && !bb) continue;
    // side walls (facing inwards) and ceiling
    for (const side of [1, -1]) {
      const ax = a.x + a.nx * half * side, ay = a.y + a.ny * half * side, bx = b.x + b.nx * half * side, by = b.y + b.ny * half * side;
      const v0 = vault.vert(ax, a.h - 0.1, -ay, a.s, 0), v1 = vault.vert(bx, b.h - 0.1, -by, b.s, 0);
      const v2 = vault.vert(bx, b.h + top, -by, b.s, top), v3 = vault.vert(ax, a.h + top, -ay, a.s, top);
      if (side === 1) vault.quad(v0, v1, v2, v3); else vault.quad(v1, v0, v3, v2);   // facing inwards
      edges.push([ax, ay, bx, by, a.h + top, 'corr']);
    }
    const c0 = vault.vert(a.x + a.nx * half, a.h + top, -(a.y + a.ny * half), 0, a.s), c1 = vault.vert(b.x + b.nx * half, b.h + top, -(b.y + b.ny * half), 0, b.s);
    const c2 = vault.vert(b.x - b.nx * half, b.h + top, -(b.y - b.ny * half), way.w, b.s), c3 = vault.vert(a.x - a.nx * half, a.h + top, -(a.y - a.ny * half), way.w, a.s);
    vault.quad(c0, c1, c2, c3);
    // arch portal where the passage enters or leaves a building
    if (!!ba !== !!bb) {
      const outside = ba ? b : a, inside = ba ? a : b;
      let lo = 0, hi = 1, px = inside.x, py = inside.y;
      for (let k = 0; k < 14; k++) {
        const t = (lo + hi) / 2; px = inside.x + (outside.x - inside.x) * t; py = inside.y + (outside.y - inside.y) * t;
        if (bAt(px, py)) lo = t; else hi = t;
      }
      let ox = outside.x - inside.x, oy = outside.y - inside.y; const ol = Math.hypot(ox, oy) || 1; ox /= ol; oy /= ol;
      px += ox * 0.06; py += oy * 0.06;
      const ex = -oy, ey = ox, w2 = half + 0.35, hh = inside.h + 3.4, base = inside.h - 0.05;
      const p0 = portal.vert(px - ex * w2, base, -(py - ey * w2), 0, 0), p1 = portal.vert(px + ex * w2, base, -(py + ey * w2), 1, 0);
      const p2 = portal.vert(px + ex * w2, hh, -(py + ey * w2), 1, 1), p3 = portal.vert(px - ex * w2, hh, -(py - ey * w2), 0, 1);
      portal.quad(p0, p1, p2, p3);                     // e = left of o, so this faces the outside
    }
  }
}

// ---------------------------------------------------------------- piers, breakwaters, groynes
function buildHarbour(osm, T, B) {
  const deckH = 1.3;
  for (const l of osm.lines) {
    const mm = l.tags.man_made;
    if (!mm || !/pier|breakwater|groyne/.test(mm)) continue;
    const rocky = mm !== 'pier';
    const w = parseW(l.tags.width) || (rocky ? 7 : 3);
    const top = rocky ? 1.6 : deckH;
    const deck = B.get(l.pts[0][0], l.pts[0][1], rocky ? 'rock' : 'concrete');
    const wall = B.get(l.pts[0][0], l.pts[0][1], rocky ? 'rock' : 'wall');
    let s = 0, prev = null;
    for (let i = 0; i < l.pts.length; i++) {
      const p = l.pts[i], q = l.pts[Math.min(i + 1, l.pts.length - 1)], o = l.pts[Math.max(i - 1, 0)];
      let tx = q[0] - o[0], ty = q[1] - o[1]; const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
      if (i > 0) s += Math.hypot(p[0] - o[0], p[1] - o[1]);
      const lx = p[0] - ty * w / 2, ly = p[1] + tx * w / 2, rx = p[0] + ty * w / 2, ry = p[1] - tx * w / 2;
      const yt = Math.max(top, T.heightAt(p[0], p[1]) + 0.3);
      const sp = rocky ? w * 0.45 : 0;                 // rubble mound: sloping sides
      const L = deck.vert(lx, yt, -ly, 0, s), R = deck.vert(rx, yt, -ry, w, s);
      const a = wall.vert(lx, yt, -ly, s, yt), b = wall.vert(lx - ty * sp, -4, -(ly + tx * sp), s, -4 - sp);
      const c = wall.vert(rx, yt, -ry, s, yt), d = wall.vert(rx + ty * sp, -4, -(ry - tx * sp), s, -4 - sp);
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
    if (!mm || !/pier|breakwater|quay|groyne/.test(mm)) continue;
    const rocky = mm === 'breakwater' || mm === 'groyne';
    const ring = a.outer;
    const top = rocky ? 1.6 : deckH;
    const c0 = ring[0];
    const deck = B.get(c0[0], c0[1], rocky ? 'rock' : 'concrete');
    const wall = B.get(c0[0], c0[1], rocky ? 'rock' : 'wall');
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

function archTexture() {
  const W = 256, H = 256, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const c = cv.getContext('2d');
  const r = W / 2 - 14, cy = 14 + r;
  c.beginPath(); c.moveTo(14, H); c.lineTo(14, cy); c.arc(W / 2, cy, r, Math.PI, 0); c.lineTo(W - 14, H); c.closePath();
  const g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#0d0b09'); g.addColorStop(0.7, '#1c1813'); g.addColorStop(1, '#3a3229');
  c.fillStyle = g; c.fill();
  c.lineWidth = 12; c.strokeStyle = '#d8cfbf'; c.stroke();            // stone frame
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
function fenceTexture() {
  // galvanised chain-link mesh with a top rail and a post at the left edge (2.5 m x 1.9 m)
  const W = 512, H = 390, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const c = cv.getContext('2d');
  c.strokeStyle = 'rgba(150,156,160,0.95)'; c.lineWidth = 2.2;
  for (let x = -H; x < W + H; x += 12) {
    c.beginPath(); c.moveTo(x, 0); c.lineTo(x + H, H); c.stroke();
    c.beginPath(); c.moveTo(x, H); c.lineTo(x + H, 0); c.stroke();
  }
  c.fillStyle = '#7d8388'; c.fillRect(0, 0, 14, H); c.fillRect(0, 0, W, 9); c.fillRect(0, H - 6, W, 6);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.anisotropy = 8;
  return t;
}

export function roadMaterials(T) {
  const std = (map, normalMap, extra = {}) => new THREE.MeshStandardMaterial({ map, normalMap: normalMap || null, roughness: 0.9, metalness: 0, ...extra });
  const W = { marked: 1, asphalt: 1, paving: 0.9, sidewalk: 0.85, concrete: 0.8, dirt: 0.4, rail: 0.5, wall: 0.3, rock: 0.45, vault: 0.3 };
  const M = {
    marked: std(T.roadMarked, T.roadMarkedN, { roughness: 0.8 }),
    asphalt: std(T.asphalt, T.asphaltN, { roughness: 0.82 }),
    paving: std(T.paving, T.pavingN, { roughness: 0.85 }),
    sidewalk: std(T.sidewalk, T.sidewalkN, { roughness: 0.85 }),
    concrete: std(T.concrete, T.concreteN),
    dirt: std(T.dirt, T.dirtN, { roughness: 0.95 }),
    rail: std(T.rail, null, { roughness: 0.8 }),
    wall: std(T.wall, T.wallN),
    rock: std(T.rock, T.rockN, { roughness: 0.95 }),
    vault: new THREE.MeshStandardMaterial({ map: T.wall, normalMap: T.wallN, color: 0x9c9284, roughness: 0.95, envMapIntensity: 0.3 }),
    portal: new THREE.MeshBasicMaterial({ map: archTexture(), alphaTest: 0.5 }),
    fence: new THREE.MeshStandardMaterial({ map: fenceTexture(), alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.5, metalness: 0.6 }),
    metal: new THREE.MeshStandardMaterial({ color: 0x6c7176, roughness: 0.55, metalness: 0.7 }),
  };
  for (const [k, v] of Object.entries(W)) wetify(M[k], v, { encode: v >= 0.4 });
  wetify(M.metal, 0.6);
  return M;
}
