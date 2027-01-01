// Loano FPS - geography: projection, OSM parsing, polygon helpers, coastline
import { BBOX } from './config.js';

// ---------------------------------------------------------------- projection
// Local tangent plane in metres. x = east, y = north (2D). In three.js: X = x, Z = -y.
export const LAT0 = (BBOX.s + BBOX.n) / 2;
export const LON0 = (BBOX.w + BBOX.e) / 2;
const MX = 111320 * Math.cos(LAT0 * Math.PI / 180);
const MY = 110574;
export const project = (lat, lon) => [(lon - LON0) * MX, (lat - LAT0) * MY];
export const unproject = (x, y) => [LAT0 + y / MY, LON0 + x / MX];
export const AREA = (() => {
  const [x0, y0] = project(BBOX.s, BBOX.w);
  const [x1, y1] = project(BBOX.n, BBOX.e);
  return { xmin: x0, ymin: y0, xmax: x1, ymax: y1 };
})();

// ---------------------------------------------------------------- polygon helpers
export function signedArea(p) {
  let a = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += (p[j][0] - p[i][0]) * (p[j][1] + p[i][1]);
  return a / 2; // > 0 = counter-clockwise
}
export function pointInPoly(x, y, p) {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const xi = p[i][0], yi = p[i][1], xj = p[j][0], yj = p[j][1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export function polyBounds(p) {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const [x, y] of p) { if (x < a) a = x; if (y < b) b = y; if (x > c) c = x; if (y > d) d = y; }
  return [a, b, c, d];
}
export function centroid(p) {
  let x = 0, y = 0;
  for (const q of p) { x += q[0]; y += q[1]; }
  return [x / p.length, y / p.length];
}
export function distToSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const l = dx * dx + dy * dy;
  let t = l ? ((px - ax) * dx + (py - ay) * dy) / l : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx - px, cy = ay + t * dy - py;
  return Math.sqrt(cx * cx + cy * cy);
}
// remove duplicate closing point and near-duplicate points
export function cleanRing(p) {
  const out = [];
  for (const q of p) {
    const l = out[out.length - 1];
    if (!l || Math.abs(l[0] - q[0]) > 0.05 || Math.abs(l[1] - q[1]) > 0.05) out.push(q);
  }
  if (out.length > 1) {
    const a = out[0], b = out[out.length - 1];
    if (Math.abs(a[0] - b[0]) < 0.05 && Math.abs(a[1] - b[1]) < 0.05) out.pop();
  }
  return out;
}
// Join way node lists end-to-end into rings (or open chains).
export function joinWays(lists, allowReverse = true) {
  const pending = lists.map(l => l.slice());
  const out = [];
  while (pending.length) {
    let cur = pending.shift();
    let grew = true;
    while (grew && cur[0] !== cur[cur.length - 1]) {
      grew = false;
      for (let i = 0; i < pending.length; i++) {
        const w = pending[i];
        const a = cur[0], b = cur[cur.length - 1];
        if (w[0] === b) cur = cur.concat(w.slice(1));
        else if (w[w.length - 1] === a) cur = w.concat(cur.slice(1));
        else if (allowReverse && w[w.length - 1] === b) cur = cur.concat(w.slice(0, -1).reverse());
        else if (allowReverse && w[0] === a) cur = w.slice(1).reverse().concat(cur);
        else continue;
        pending.splice(i, 1); grew = true; break;
      }
    }
    out.push(cur);
  }
  return out;
}

// ---------------------------------------------------------------- OSM parsing
// Returns { nodes: Map(id -> [x,y]), ways: [...], areas: [...], trees: [...] }
// Every area has { tags, outer: [[x,y]...], holes: [[...]] , id }
export function parseOSM(json) {
  const nodes = new Map();
  const wayById = new Map();
  const rels = [];
  const treeNodes = [], venueNodes = [], poiNodes = [];
  for (const e of json.elements) {
    if (e.type === 'node') {
      nodes.set(e.id, project(e.lat, e.lon));
      if (e.tags && e.tags.natural === 'tree') treeNodes.push(e);
      if (e.tags && e.tags.leisure === 'beach_resort') venueNodes.push(e);
      if (e.tags && (e.tags.shop || e.tags.amenity || e.tags.tourism)) poiNodes.push(e);
    } else if (e.type === 'way') {
      const prev = wayById.get(e.id);
      if (!prev || (e.tags && !prev.tags)) wayById.set(e.id, e);
    } else if (e.type === 'relation') rels.push(e);
  }
  const pts = ids => { const r = []; for (const id of ids) { const n = nodes.get(id); if (n) r.push(n); } return r; };
  const okIds = ids => ids.filter(id => nodes.has(id));

  const areas = [], lines = [], coast = [];
  const closedWay = w => w.nodes.length > 3 && w.nodes[0] === w.nodes[w.nodes.length - 1];
  const usedAsArea = new Set();
  for (const r of rels) {
    if (!r.tags || (r.tags.type !== 'multipolygon' && r.tags.type !== 'building')) continue;
    const outers = [], inners = [];
    for (const m of r.members || []) {
      if (m.type !== 'way') continue;
      const w = wayById.get(m.ref);
      if (!w || !w.nodes) continue;
      (m.role === 'inner' ? inners : outers).push(w.nodes);
    }
    const holes = joinWays(inners).filter(l => l[0] === l[l.length - 1]).map(l => cleanRing(pts(l)));
    for (const ring of joinWays(outers)) {
      if (ring[0] !== ring[ring.length - 1]) continue;
      const outer = cleanRing(pts(ring));
      if (outer.length < 3) continue;
      const own = holes.filter(h => h.length > 2 && pointInPoly(h[0][0], h[0][1], outer));
      areas.push({ id: 'r' + r.id, tags: r.tags, outer, holes: own });
    }
    // outer ways of a tagged multipolygon are not separate features unless they carry their own tags
    for (const m of r.members || []) if (m.role === 'outer') usedAsArea.add(m.ref);
  }
  for (const w of wayById.values()) {
    if (!w.tags || !w.nodes) continue;
    const t = w.tags;
    if (t.natural === 'coastline') { coast.push(w.nodes); continue; }
    const closed = w.nodes.length > 3 && w.nodes[0] === w.nodes[w.nodes.length - 1];
    const isLine = t.highway || t.railway || t.waterway || t.barrier || t.natural === 'tree_row' ||
      (t.man_made && /pier|breakwater|groyne/.test(t.man_made) && !closedWay(w));
    const forcedArea = t.area === 'yes' || t['area:highway'];
    if (closed && (!isLine || forcedArea || t.building || t.landuse || t.leisure || t.amenity || t.place)) {
      const outer = cleanRing(pts(w.nodes));
      if (outer.length >= 3) areas.push({ id: 'w' + w.id, tags: t, outer, holes: [] });
      if (isLine && !forcedArea && (t.highway || t.railway)) lines.push({ id: w.id, tags: t, pts: pts(w.nodes), ids: okIds(w.nodes) });
    } else if (isLine) {
      const p = pts(w.nodes);
      if (p.length >= 2) lines.push({ id: w.id, tags: t, pts: p, ids: okIds(w.nodes) });
    }
  }
  for (const a of areas) {
    if (signedArea(a.outer) < 0) a.outer.reverse();          // outer CCW
    for (const h of a.holes) if (signedArea(h) > 0) h.reverse(); // holes CW
  }
  const trees = treeNodes.map(e => ({ p: nodes.get(e.id), tags: e.tags }));
  const coastChains = joinWays(coast, false).map(l => ({ closed: l[0] === l[l.length - 1], pts: pts(l) }));
  const venueNodesOut = venueNodes.map(e => ({ id: 'n' + e.id, p: nodes.get(e.id), tags: e.tags }));
  return { areas, lines, trees, coastChains, venueNodes: venueNodesOut, poiNodes };
}

// ---------------------------------------------------------------- coastline -> land polygons
// Land lies on the left of the coastline direction (OSM convention).
export function buildLandPolygons(chains, R) {
  const { xmin, ymin, xmax, ymax } = R;
  const W = xmax - xmin, H = ymax - ymin;
  const inside = (p) => p[0] >= xmin && p[0] <= xmax && p[1] >= ymin && p[1] <= ymax;
  // perimeter parameter, counter-clockwise from the bottom-left corner
  const perim = ([x, y]) => {
    const e = 1e-6;
    if (Math.abs(y - ymin) < e * H + 0.01) return (x - xmin) / W;
    if (Math.abs(x - xmax) < e * W + 0.01) return 1 + (y - ymin) / H;
    if (Math.abs(y - ymax) < e * H + 0.01) return 2 + (xmax - x) / W;
    return 3 + (ymax - y) / H;
  };
  const corner = t => [[xmin, ymin], [xmax, ymin], [xmax, ymax], [xmin, ymax]][t % 4];
  const snap = (p) => {
    // project an interior point to the nearest boundary edge
    const d = [p[1] - ymin, xmax - p[0], ymax - p[1], p[0] - xmin];
    const k = d.indexOf(Math.min(...d));
    return [[p[0], ymin], [xmax, p[1]], [p[0], ymax], [xmin, p[1]]][k];
  };
  const clipSeg = (a, b) => {
    // Liang-Barsky: returns [t0, t1] of segment inside, or null
    let t0 = 0, t1 = 1;
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const P = [-dx, dx, -dy, dy], Q = [a[0] - xmin, xmax - a[0], a[1] - ymin, ymax - a[1]];
    for (let i = 0; i < 4; i++) {
      if (P[i] === 0) { if (Q[i] < 0) return null; continue; }
      const r = Q[i] / P[i];
      if (P[i] < 0) { if (r > t1) return null; if (r > t0) t0 = r; }
      else { if (r < t0) return null; if (r < t1) t1 = r; }
    }
    return [t0, t1];
  };
  const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

  const segs = [], islands = [];
  for (const ch of chains) {
    const p = ch.pts;
    if (p.length < 2) continue;
    if (ch.closed && p.every(inside)) { if (signedArea(p) > 0) islands.push(p.slice(0, -1)); continue; }
    let cur = null;
    for (let i = 0; i < p.length - 1; i++) {
      const a = p[i], b = p[i + 1];
      const c = clipSeg(a, b);
      if (!c) { if (cur) { segs.push(cur); cur = null; } continue; }
      const A = lerp(a, b, c[0]), B = lerp(a, b, c[1]);
      if (!cur) cur = [A];
      cur.push(B);
      if (c[1] < 1) { segs.push(cur); cur = null; }
    }
    if (cur) segs.push(cur);
  }
  const good = [];
  for (let s of segs) {
    if (s.length < 2) continue;
    if (!onEdge(s[0])) s.unshift(snap(s[0]));
    if (!onEdge(s[s.length - 1])) s.push(snap(s[s.length - 1]));
    good.push({ pts: s, tin: perim(s[0]), tout: perim(s[s.length - 1]) });
  }
  function onEdge(p) {
    return Math.abs(p[0] - xmin) < 0.5 || Math.abs(p[0] - xmax) < 0.5 || Math.abs(p[1] - ymin) < 0.5 || Math.abs(p[1] - ymax) < 0.5;
  }
  const polys = [];
  const used = new Set();
  for (let k = 0; k < good.length; k++) {
    if (used.has(k)) continue;
    const poly = [];
    let s = k, guard = 0;
    while (guard++ < 1000) {
      used.add(s);
      poly.push(...good[s].pts);
      const tout = good[s].tout;
      let best = -1, bd = Infinity;
      for (let j = 0; j < good.length; j++) {
        if (used.has(j) && j !== k) continue;
        let d = good[j].tin - tout; if (d < 0) d += 4;
        if (d < bd) { bd = d; best = j; }
      }
      if (best < 0) break;
      // corners passed when walking counter-clockwise from tout to tin
      let t = Math.floor(tout) + 1;
      const end = tout + bd;
      while (t < end) { poly.push(corner(t)); t++; }
      if (best === k) break;
      s = best;
    }
    if (poly.length > 2) polys.push(poly);
  }
  return { polys: polys.concat(islands), segCount: good.length };
}
