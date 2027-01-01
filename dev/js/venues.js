// Loano FPS - beach clubs (stabilimenti balneari) from OpenStreetMap: one entrance gate with the
// club's name sign, plus a wooden boardwalk down to the sea. The club colour is shared with its
// umbrellas (see props.js).
import * as THREE from 'three';
import { pointInPoly, centroid, distToSeg } from './geo.js';
import { hash, Bucket } from './util.js';

export const CLUB_COLORS = ['#1f5fa8', '#e8762b', '#2e8b57', '#c8343a', '#e2b02a', '#0f8a9a', '#7b4fa0', '#1b3d6e', '#d0587e', '#3b7d3b'];

export function collectVenues(osm) {
  const out = [];
  const nameOf = (t) => t.name || t['name:it'] || t.operator || '';
  for (const a of osm.areas) if (a.tags.leisure === 'beach_resort')
    out.push({ id: a.id, kind: 'club', name: nameOf(a.tags), ring: a.outer, c: centroid(a.outer), tags: a.tags });
  // named beaches that are not tagged as clubs: free beaches, or clubs mapped only as natural=beach
  for (const a of osm.areas) {
    if (a.tags.leisure === 'beach_resort' || a.tags.natural !== 'beach' || !a.tags.name) continue;
    const c = centroid(a.outer);
    if (out.some(v => v.ring && pointInPoly(c[0], c[1], v.ring))) continue;
    const free = /spiaggia libera|free beach|spiaggia pubblica/i.test(a.tags.name);
    out.push({ id: a.id, kind: free ? 'free' : 'club', name: a.tags.name, ring: a.outer, c, tags: a.tags });
  }
  for (const n of osm.venueNodes || []) if (n.p) {
    // a node inside an already mapped club polygon is the same club
    if (out.some(v => v.ring && pointInPoly(n.p[0], n.p[1], v.ring))) continue;
    out.push({ id: n.id, kind: 'club', name: nameOf(n.tags), ring: null, c: n.p, tags: n.tags });
  }
  for (const v of out) v.color = v.kind === 'free' ? '#2b6f8f' : CLUB_COLORS[Math.floor(hash('club' + (v.name || v.id)) * CLUB_COLORS.length)];
  return out;
}

function signTexture(name, color, sub) {
  const W = 1024, H = 200;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const c = cv.getContext('2d');
  c.fillStyle = color; c.fillRect(0, 0, W, H);
  // painted metal: subtle vertical gradient and worn edges
  const g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, 'rgba(255,255,255,0.18)'); g.addColorStop(0.5, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(0,0,0,0.22)');
  c.fillStyle = g; c.fillRect(0, 0, W, H);
  c.strokeStyle = '#f4f1ea'; c.lineWidth = 10; c.strokeRect(16, 16, W - 32, H - 32);
  c.fillStyle = '#fbf8f0';
  c.textAlign = 'center'; c.textBaseline = 'middle';
  let size = 104;
  const txt = name.toUpperCase();
  do { c.font = `800 ${size}px "Trebuchet MS", "Segoe UI", system-ui, sans-serif`; size -= 4; } while (c.measureText(txt).width > W - 170 && size > 30);
  c.shadowColor = 'rgba(0,0,0,0.35)'; c.shadowOffsetY = 3; c.shadowBlur = 4;
  c.fillText(txt, W / 2, sub ? H * 0.43 : H / 2);
  if (sub) { c.shadowBlur = 0; c.font = '600 30px "Trebuchet MS", system-ui, sans-serif'; c.fillText(sub, W / 2, H * 0.8); }
  for (let i = 0; i < 400; i++) {             // a little weathering
    c.fillStyle = `rgba(${Math.random() < 0.5 ? '255,255,255' : '0,0,0'},${Math.random() * 0.05})`;
    c.fillRect(Math.random() * W, Math.random() * H, 2 + Math.random() * 10, 1 + Math.random() * 3);
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

export function buildVenues(venues, T, roads, TX) {
  const group = new THREE.Group();
  const edges = [];
  // road segments (no rails, no beach paths) for the entrance search
  const segs = [];
  for (const w of roads.ways) {
    if (!w.S || w.rail) continue;
    for (let i = 0; i < w.S.length - 1; i++) segs.push([w.S[i].x, w.S[i].y, w.S[i + 1].x, w.S[i + 1].y, w.w / 2]);
  }
  const nearestRoad = (x, y, maxD) => {
    let best = null, bd = maxD;
    for (const s of segs) {
      if (Math.abs(s[0] - x) > maxD + 60 && Math.abs(s[2] - x) > maxD + 60) continue;
      const d = distToSeg(x, y, s[0], s[1], s[2], s[3]);
      if (d < bd) {
        const dx = s[2] - s[0], dy = s[3] - s[1], L2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((x - s[0]) * dx + (y - s[1]) * dy) / L2));
        bd = d; best = { x: s[0] + dx * t, y: s[1] + dy * t, d, hw: s[4] };
      }
    }
    return best;
  };
  const pillarMat = new THREE.MeshStandardMaterial({ color: 0xf2efe8, roughness: 0.85, normalMap: TX.stuccoN });
  const pillarGeo = new THREE.BoxGeometry(0.5, 3.4, 0.5); pillarGeo.translate(0, 1.7, 0);
  const capGeo = new THREE.BoxGeometry(0.62, 0.14, 0.62); capGeo.translate(0, 3.47, 0);
  const walk = new Bucket();
  const walkMat = new THREE.MeshStandardMaterial({ map: TX.planks, normalMap: TX.planksN, roughness: 0.9 });
  let signs = 0;

  for (const v of venues) {
    // entrance: the point of the club nearest to a road (landward side)
    let ex, ey, road = null;
    if (v.ring) {
      let best = Infinity;
      const r = v.ring;
      for (let i = 0; i < r.length; i++) {
        const p = r[i], q = r[(i + 1) % r.length];
        const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
        for (let s = 0; s <= L; s += 2) {
          const x = p[0] + (q[0] - p[0]) * s / (L || 1), y = p[1] + (q[1] - p[1]) * s / (L || 1);
          const rd = nearestRoad(x, y, 60);
          const score = rd ? rd.d : 200 - T.distSeaAt(x, y);
          if (score < best) { best = score; ex = x; ey = y; road = rd; }
        }
      }
    } else {
      [ex, ey] = v.c;
      road = nearestRoad(ex, ey, 80);
      if (road && road.d > road.hw + 3) {
        const k = (road.d - road.hw - 2.5) / road.d;
        ex += (road.x - ex) * k; ey += (road.y - ey) * k;
      }
    }
    // facing = towards land (the road), gate axis along the shore
    let fx, fy;
    if (road && Math.hypot(road.x - ex, road.y - ey) > 0.5) { fx = road.x - ex; fy = road.y - ey; }
    else {
      fx = T.distSeaAt(ex + 5, ey) - T.distSeaAt(ex - 5, ey);
      fy = T.distSeaAt(ex, ey + 5) - T.distSeaAt(ex, ey - 5);
    }
    const fl = Math.hypot(fx, fy) || 1; fx /= fl; fy /= fl;
    if (T.distSeaAt(ex, ey) < 4) continue;          // mapped in the water: skip
    const ax = -fy, ay = fx;                          // along the gate
    const h = T.heightAt(ex, ey);
    const rot = Math.atan2(fx, -fy);                  // three.js: local +Z faces the land
    const gate = new THREE.Group();
    gate.position.set(ex, h, -ey); gate.rotation.y = rot;
    const half = 2.7;
    for (const s of [-1, 1]) {
      const p = new THREE.Mesh(pillarGeo, pillarMat); p.position.x = s * half; p.castShadow = p.receiveShadow = true;
      const c = new THREE.Mesh(capGeo, pillarMat); c.position.x = s * half; c.castShadow = true;
      gate.add(p, c);
      const px = ex + ax * s * half, py = ey + ay * s * half, r = 0.3;
      const sq = [[px - r, py - r], [px + r, py - r], [px + r, py + r], [px - r, py + r]];
      for (let k = 0; k < 4; k++) edges.push([...sq[k], ...sq[(k + 1) % 4], h + 3.5]);
    }
    {
      const web = v.tags.website ? v.tags.website.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '') : '';
      const tex = v.kind === 'free' ? signTexture('Spiaggia libera', v.color, 'FREE BEACH · COMUNE DI LOANO')
        : v.name ? signTexture(v.name, v.color, web || 'STABILIMENTO BALNEARE')
        : signTexture('Stabilimento balneare', v.color, '');
      const board = new THREE.Mesh(new THREE.BoxGeometry(2 * half + 0.3, 1.0, 0.1), new THREE.MeshStandardMaterial({ color: v.color, roughness: 0.6 }));
      board.position.y = 3.0; board.castShadow = true;
      const face = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, metalness: 0.05 });
      const front = new THREE.Mesh(new THREE.PlaneGeometry(2 * half + 0.2, 0.92), face);
      front.position.set(0, 3.0, 0.056);
      const back = new THREE.Mesh(new THREE.PlaneGeometry(2 * half + 0.2, 0.92), face);
      back.position.set(0, 3.0, -0.056); back.rotation.y = Math.PI;
      gate.add(board, front, back);
      signs++;
    }
    // striped canvas canopy over the gate
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(2 * half + 0.8, 0.06, 1.8), new THREE.MeshStandardMaterial({ color: v.color, roughness: 0.9 }));
    canopy.position.set(0, 3.62, -0.6); canopy.castShadow = true;
    gate.add(canopy);
    group.add(gate);
    // boardwalk (passerella) from the gate to the sea
    let x = ex - fx * 1.5, y = ey - fy * 1.5, prev = null;
    for (let k = 0; k < 70; k++) {
      const ds = T.distSeaAt(x, y);
      if (ds < 10) break;
      if (v.ring && k > 2 && !pointInPoly(x, y, v.ring) && ds < 25) break;
      const hh = T.heightAt(x, y) + 0.06;
      const L = walk.vert(x + ax * 0.8, hh, -(y + ay * 0.8), 0, k * 2), R = walk.vert(x - ax * 0.8, hh, -(y - ay * 0.8), 1.6, k * 2);
      if (prev) walk.quad(prev[1], prev[0], L, R);
      prev = [L, R];
      x -= fx * 2; y -= fy * 2;
    }
    v.entrance = [ex, ey];
    v.gate = { x: ex, y: ey, h, ax, ay, fx, fy, half };
  }
  if (!walk.empty()) {
    const m = new THREE.Mesh(walk.geometry(), walkMat);
    m.receiveShadow = true; walkMat.polygonOffset = true; walkMat.polygonOffsetFactor = -2; walkMat.polygonOffsetUnits = -4;
    group.add(m);
  }
  group.userData.signs = signs;
  return { group, edges };
}
