// Loano FPS - procedural geometry for the town: street lamps (with emissive lanterns, light pools
// and fog halos at night), eave cornices and drainpipes on old buildings, roof antennas, seafront
// benches, and the cloth pieces: flags at the beach clubs and laundry hanging under the windows.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Bucket, hash } from './util.js';
import { signedArea } from './geo.js';
import { STOREY, BAY } from './config.js';
import { WX, wetify } from './weather.js';
import { Cloth } from './cloth.js';

// ---------------------------------------------------------------- spatial test: inside a building?
function buildingGrid(blds) {
  const G = new Map(), C = 25;
  for (const b of blds) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of b.ring) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
    for (let i = Math.floor(x0 / C); i <= Math.floor(x1 / C); i++) for (let j = Math.floor(y0 / C); j <= Math.floor(y1 / C); j++) {
      const k = i + ',' + j; if (!G.has(k)) G.set(k, []); G.get(k).push(b);
    }
  }
  const inPoly = (x, y, r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i], b = r[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
  return (x, y, pad = 0) => {
    for (const dx of pad ? [-pad, 0, pad] : [0]) for (const dy of pad ? [-pad, 0, pad] : [0]) {
      const L = G.get(Math.floor((x + dx) / C) + ',' + Math.floor((y + dy) / C));
      if (L) for (const b of L) if (inPoly(x + dx, y + dy, b.ring)) return true;
    }
    return false;
  };
}

// ---------------------------------------------------------------- lamp model (merged, instanced)
function lampGeometry() {
  // classic Ligurian seafront lamp: fluted cast-iron pole, curved arm, lantern
  const pole = new THREE.LatheGeometry([[0.001, 0], [0.16, 0], [0.16, 0.12], [0.11, 0.2], [0.09, 0.5], [0.07, 0.55], [0.065, 3.9], [0.05, 4.0], [0.045, 4.6], [0.001, 4.62]].map(p => new THREE.Vector2(p[0], p[1])), 10);
  const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, 4.35, 0), new THREE.Vector3(0, 4.95, 0.45), new THREE.Vector3(0, 4.85, 1.15));
  const arm = new THREE.TubeGeometry(curve, 10, 0.035, 6);
  const hood = new THREE.ConeGeometry(0.28, 0.22, 10); hood.translate(0, 4.78, 1.15);
  const cap = new THREE.SphereGeometry(0.05, 8, 6); cap.translate(0, 4.9, 1.15);
  const frame = new THREE.CylinderGeometry(0.2, 0.13, 0.34, 8, 1, true); frame.translate(0, 4.5, 1.15);
  for (const g of [pole, arm, hood, cap, frame]) g.deleteAttribute('uv');
  const metal = mergeGeometries([pole, arm, hood, cap].map(g => g.toNonIndexed()));
  const glass = new THREE.CylinderGeometry(0.17, 0.11, 0.3, 8); glass.translate(0, 4.5, 1.15);
  return { metal, glass, head: new THREE.Vector3(0, 4.45, 1.15) };
}

function radialTexture(stops) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const c = cv.getContext('2d'), g = c.createRadialGradient(64, 64, 0, 64, 64, 63);
  for (const [t, a] of stops) g.addColorStop(t, `rgba(255,255,255,${a})`);
  c.fillStyle = g; c.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(cv);
}

// ---------------------------------------------------------------- flags and garments (canvas textures)
function flagTexture(kind, color) {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 170;
  const c = cv.getContext('2d');
  if (kind === 'it') { ['#009246', '#f1f2f1', '#ce2b37'].forEach((col, i) => { c.fillStyle = col; c.fillRect(i * 256 / 3, 0, 256 / 3 + 1, 170); }); }
  else if (kind === 'lig') { c.fillStyle = '#fff'; c.fillRect(0, 0, 256, 170); c.fillStyle = '#d2232a'; c.fillRect(106, 0, 44, 170); c.fillRect(0, 63, 256, 44); }
  else {
    c.fillStyle = color; c.fillRect(0, 0, 256, 170);
    c.fillStyle = 'rgba(255,255,255,0.9)'; c.beginPath(); c.moveTo(0, 170); c.lineTo(256, 60); c.lineTo(256, 100); c.lineTo(0, 170); c.fill();
    c.beginPath(); c.arc(70, 60, 30, 0, 7); c.fill();                      // a little sun
  }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
const GARMENT = ['towel', 'shirt', 'trousers', 'sheet', 'sock'];
let garmentAlpha = null;
function garmentAlphas() {
  if (garmentAlpha) return garmentAlpha;
  garmentAlpha = {};
  for (const k of GARMENT) {
    const cv = document.createElement('canvas'); cv.width = cv.height = 64;
    const c = cv.getContext('2d'); c.fillStyle = '#000'; c.fillRect(0, 0, 64, 64); c.fillStyle = '#fff';
    if (k === 'shirt') { c.beginPath(); c.moveTo(0, 0); c.lineTo(64, 0); c.lineTo(64, 22); c.lineTo(50, 22); c.lineTo(50, 64); c.lineTo(14, 64); c.lineTo(14, 22); c.lineTo(0, 22); c.fill(); c.fillStyle = '#000'; c.beginPath(); c.arc(32, 0, 9, 0, 7); c.fill(); }
    else if (k === 'trousers') { c.fillRect(8, 0, 48, 20); c.fillRect(8, 0, 21, 64); c.fillRect(35, 0, 21, 64); }
    else if (k === 'sock') { c.fillRect(20, 0, 24, 50); c.fillRect(20, 40, 38, 24); }
    else c.fillRect(0, 0, 64, 64);
    garmentAlpha[k] = new THREE.CanvasTexture(cv);
  }
  return garmentAlpha;
}
const LAUNDRY_COLS = [0xf2f2f0, 0xe8e0d0, 0x4a6fa5, 0xc0392b, 0xf1c40f, 0x7fb3d5, 0x2e4053, 0xe59866, 0xffffff, 0x76d7c4, 0xd98880];

// ---------------------------------------------------------------- build
export function buildProcgen({ T, roads, blds, venues, TX, Q, cloths, quality }) {
  const group = new THREE.Group(); group.name = 'procgen';
  const inB = buildingGrid(blds);
  const counts = { lamps: 0, cornices: 0, pipes: 0, benches: 0, flags: 0, laundry: 0, antennas: 0 };

  // ---- street lamps along the roads, alternating sides every 30 m
  const lamps = [];
  for (const w of roads.ways) {
    if (!w.S || w.rail || w.tunnel || w.rank < 1 || w.bridge) continue;
    let acc = 14 + hash(w.l.ids[0]) * 14, side = 1;
    for (let i = 0; i < w.S.length - 1; i++) {
      const a = w.S[i], b = w.S[i + 1], L = Math.hypot(b.x - a.x, b.y - a.y);
      if (L < 0.01) continue;
      const ux = (b.x - a.x) / L, uy = (b.y - a.y) / L, nx = -uy, ny = ux;
      let s = acc;
      while (s < L) {
        const off = w.w / 2 + 0.75;
        const x = a.x + ux * s + nx * off * side, y = a.y + uy * s + ny * off * side;
        if (!inB(x, y, 0.5) && T.distSeaAt(x, y) > 3) lamps.push({ x, y, h: T.heightAt(x, y), yaw: Math.atan2(-nx * side, ny * side) });
        side = -side; s += 30;
      }
      acc = s - L;
    }
  }
  // thin out lamps that ended up too close (junctions, parallel ways)
  const keep = [], cell = new Map();
  for (const l of lamps) {
    const k = Math.floor(l.x / 12) + ',' + Math.floor(l.y / 12);
    let ok = true;
    for (let i = -1; i <= 1 && ok; i++) for (let j = -1; j <= 1 && ok; j++) for (const o of cell.get((Math.floor(l.x / 12) + i) + ',' + (Math.floor(l.y / 12) + j)) || []) if (Math.hypot(o.x - l.x, o.y - l.y) < 11) { ok = false; break; }
    if (ok) { keep.push(l); if (!cell.has(k)) cell.set(k, []); cell.get(k).push(l); }
  }
  const LG = lampGeometry();
  const lampMetal = wetify(new THREE.MeshStandardMaterial({ color: 0x2c3530, roughness: 0.45, metalness: 0.7 }), 0.8);
  const lampGlass = new THREE.MeshStandardMaterial({ color: 0xfff1d0, emissive: 0xffc27a, emissiveIntensity: 0, roughness: 0.2, transparent: true, opacity: 0.92 });
  const n = keep.length;
  const lm = new THREE.InstancedMesh(LG.metal, lampMetal, Math.max(1, n)); lm.castShadow = true; lm.receiveShadow = true;
  const lg = new THREE.InstancedMesh(LG.glass, lampGlass, Math.max(1, n));
  const poolMat = new THREE.MeshBasicMaterial({ map: radialTexture([[0, 0.55], [0.35, 0.25], [1, 0]]), color: 0xffb870, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });
  const poolGeo = new THREE.PlaneGeometry(11, 11); poolGeo.rotateX(-Math.PI / 2);
  const pools = new THREE.InstancedMesh(poolGeo, poolMat, Math.max(1, n)); pools.renderOrder = 2;
  const haloPos = new Float32Array(n * 3);
  const M = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), hv = new THREE.Vector3();
  keep.forEach((l, i) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), l.yaw);
    M.compose(new THREE.Vector3(l.x, l.h, -l.y), q, one);
    lm.setMatrixAt(i, M); lg.setMatrixAt(i, M);
    hv.copy(LG.head).applyQuaternion(q).add(new THREE.Vector3(l.x, l.h, -l.y));
    haloPos.set([hv.x, hv.y, hv.z], i * 3);
    const gy = T.heightAt(hv.x, -hv.z);
    M.compose(new THREE.Vector3(hv.x, gy + 0.06, hv.z), new THREE.Quaternion(), one);
    pools.setMatrixAt(i, M);
  });
  lm.count = lg.count = pools.count = n;
  for (const m of [lm, lg, pools]) { m.instanceMatrix.needsUpdate = true; m.computeBoundingSphere(); }
  group.add(lm, lg, pools);
  // halos: soft glows round the lanterns, stronger in fog and rain
  const hg = new THREE.BufferGeometry(); hg.setAttribute('position', new THREE.BufferAttribute(haloPos, 3));
  const haloU = { map: { value: radialTexture([[0, 1], [0.2, 0.45], [1, 0]]) }, uI: { value: 0 }, uScale: { value: 800 } };
  const halos = new THREE.Points(hg, new THREE.ShaderMaterial({
    uniforms: haloU, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `#include <common>
      uniform float uScale; varying float vF;
      #include <logdepthbuf_pars_vertex>
      void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
        gl_PointSize = min(uScale * 1.1 / -mv.z, 160.0); vF = smoothstep(350.0, 60.0, -mv.z);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `uniform sampler2D map; uniform float uI; varying float vF;
      #include <logdepthbuf_pars_fragment>
      void main(){
        #include <logdepthbuf_fragment>
        float t = texture2D(map, gl_PointCoord).r; float a = t * t * uI * vF; gl_FragColor = vec4(vec3(1.0, 0.75, 0.45) * a, a); }`,
  }));
  halos.frustumCulled = false; halos.renderOrder = 4;
  counts.lamps = n;

  // ---- cornices, drainpipes and antennas on the buildings
  const corn = new Bucket(), pipe = new Bucket(), ant = [];
  const PROF = [[0, -0.42], [0.06, -0.38], [0.08, -0.26], [0.16, -0.2], [0.18, -0.1], [0.3, -0.05], [0.32, 0.0]];
  for (const b of blds) {
    const top = b.pad + b.levels * STOREY;
    const ring = b.ring, nr = ring.length;
    if (b.roof !== 'flat' && b.levels >= 2 && nr <= 60) {
      const ccw = signedArea(ring) > 0;
      // outward mitred offsets at every vertex
      const off = ring.map((c, i) => {
        const p = ring[(i - 1 + nr) % nr], qn = ring[(i + 1) % nr];
        const a = [c[0] - p[0], c[1] - p[1]], bb = [qn[0] - c[0], qn[1] - c[1]];
        const la = Math.hypot(...a) || 1, lb = Math.hypot(...bb) || 1;
        const s = ccw ? 1 : -1;
        const n1 = [a[1] / la * s, -a[0] / la * s], n2 = [bb[1] / lb * s, -bb[0] / lb * s];
        let mx = n1[0] + n2[0], my = n1[1] + n2[1]; const ml = Math.hypot(mx, my) || 1; mx /= ml; my /= ml;
        const cos = Math.max(0.4, mx * n2[0] + my * n2[1]);
        return [mx / cos, my / cos];
      });
      for (let i = 0; i < nr; i++) {
        const j = (i + 1) % nr, A = ring[i], B = ring[j], oa = off[i], ob = off[j];
        const L = Math.hypot(B[0] - A[0], B[1] - A[1]); if (L < 0.3) continue;
        let prev = null;
        for (let k = 0; k < PROF.length; k++) {
          const [d, dy] = PROF[k];
          const v0 = corn.vert(A[0] + oa[0] * d, top + dy, -(A[1] + oa[1] * d), 0, k * 0.15);
          const v1 = corn.vert(B[0] + ob[0] * d, top + dy, -(B[1] + ob[1] * d), L, k * 0.15);
          if (prev) { if (ccw) corn.quad(prev[0], prev[1], v1, v0); else corn.quad(prev[1], prev[0], v0, v1); }
          prev = [v0, v1];
        }
      }
      counts.cornices++;
      // drainpipes on some corners
      for (let i = 0; i < nr; i++) {
        if (hash(b.id + 'p' + i) > 0.28) continue;
        const c = ring[i], o = off[i];
        const px = c[0] + o[0] * 0.14, py = c[1] + o[1] * 0.14;
        const y0 = T.heightAt(px, py) - 0.1, y1 = top - 0.1, r = 0.055, seg = 6, base = pipe.n;
        for (let k = 0; k <= seg; k++) {
          const a = k / seg * Math.PI * 2;
          pipe.vert(px + Math.cos(a) * r, y0, -(py + Math.sin(a) * r), k / seg, 0);
          pipe.vert(px + Math.cos(a) * r, y1, -(py + Math.sin(a) * r), k / seg, (y1 - y0));
        }
        for (let k = 0; k < seg; k++) { const a0 = base + k * 2; pipe.quad(a0, a0 + 2, a0 + 3, a0 + 1); }
        counts.pipes++;
      }
    } else if (b.roof === 'flat' && b.levels >= 3 && hash(b.id + 'a') < 0.35) {
      // TV antenna on the terrace
      const c = b.c, y = top;
      const x = c[0] + (hash(b.id + 'ax') - 0.5) * 3, z = -(c[1] + (hash(b.id + 'ay') - 0.5) * 3);
      const H = 2.2 + hash(b.id + 'ah') * 1.5, yaw = hash(b.id + 'ar') * 3;
      ant.push(x, y, z, x, y + H, z);
      for (let k = 0; k < 3; k++) { const hh = y + H - 0.2 - k * 0.35, L = 0.5 - k * 0.1; ant.push(x - Math.cos(yaw) * L, hh, z - Math.sin(yaw) * L, x + Math.cos(yaw) * L, hh, z + Math.sin(yaw) * L); }
      counts.antennas++;
    }
  }
  const cornMat = wetify(new THREE.MeshStandardMaterial({ color: 0xe8dfcc, roughness: 0.85, normalMap: TX.stuccoN }), 0.3);
  const pipeMat = wetify(new THREE.MeshStandardMaterial({ color: 0x7a6452, roughness: 0.5, metalness: 0.6 }), 0.8);
  if (!corn.empty()) { const m = new THREE.Mesh(corn.geometry(), cornMat); m.castShadow = m.receiveShadow = true; group.add(m); }
  if (!pipe.empty()) { const m = new THREE.Mesh(pipe.geometry(), pipeMat); m.castShadow = true; m.receiveShadow = true; group.add(m); }
  if (ant.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(ant, 3)); group.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x3a3c40 }))); }

  // ---- benches along footpaths near the sea, facing the water
  const benches = [];
  for (const w of roads.ways) {
    if (!w.S || !w.foot || w.tunnel) continue;
    let acc = 10;
    for (let i = 0; i < w.S.length - 1; i++) {
      const a = w.S[i], b = w.S[i + 1], L = Math.hypot(b.x - a.x, b.y - a.y);
      if (L < 0.01) continue;
      const ux = (b.x - a.x) / L, uy = (b.y - a.y) / L;
      let s = acc;
      while (s < L) {
        const cx = a.x + ux * s, cy = a.y + uy * s;
        if (T.distSeaAt(cx, cy) < 80 && T.distSeaAt(cx, cy) > 8) {
          // side facing the sea
          const sx = T.distSeaAt(cx - uy * 3, cy + ux * 3) < T.distSeaAt(cx + uy * 3, cy - ux * 3) ? 1 : -1;
          const off = w.w / 2 + 0.6;
          const x = cx - uy * off * -sx, y = cy + ux * off * -sx;
          if (!inB(x, y, 0.8)) benches.push({ x, y, h: T.heightAt(x, y), yaw: Math.atan2(-uy * sx, -ux * sx) });
        }
        s += 35;
      }
      acc = s - L;
    }
  }
  if (benches.length) {
    const slats = [];
    for (let k = 0; k < 4; k++) { const g = new THREE.BoxGeometry(1.8, 0.035, 0.09); g.translate(0, 0.44, -0.2 + k * 0.11); slats.push(g); }
    for (let k = 0; k < 3; k++) { const g = new THREE.BoxGeometry(1.8, 0.09, 0.03); g.rotateX(-0.25); g.translate(0, 0.6 + k * 0.12, -0.27 - k * 0.03); slats.push(g); }
    const legs = [];
    for (const sx of [-0.75, 0.75]) { const g = new THREE.BoxGeometry(0.06, 0.44, 0.5); g.translate(sx, 0.22, -0.05); legs.push(g); const gb = new THREE.BoxGeometry(0.05, 0.5, 0.05); gb.rotateX(-0.25); gb.translate(sx, 0.7, -0.3); legs.push(gb); }
    const wood = wetify(new THREE.MeshStandardMaterial({ map: TX.planks, color: 0xc8a070, roughness: 0.7 }), 0.6);
    const iron = wetify(new THREE.MeshStandardMaterial({ color: 0x2a2f2c, roughness: 0.5, metalness: 0.7 }), 0.8);
    const wi = new THREE.InstancedMesh(mergeGeometries(slats), wood, benches.length), ii = new THREE.InstancedMesh(mergeGeometries(legs), iron, benches.length);
    benches.forEach((bn, i) => { M.compose(new THREE.Vector3(bn.x, bn.h, -bn.y), q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), bn.yaw), one); wi.setMatrixAt(i, M); ii.setMatrixAt(i, M); });
    wi.castShadow = ii.castShadow = true; wi.receiveShadow = ii.receiveShadow = true;
    group.add(wi, ii); counts.benches = benches.length;
  }

  // ---- flags (cloth) at the beach club gates
  const poleMat = wetify(new THREE.MeshStandardMaterial({ color: 0xdedede, roughness: 0.35, metalness: 0.8 }), 0.8);
  const poleGeo = new THREE.CylinderGeometry(0.04, 0.06, 7, 8); poleGeo.translate(0, 3.5, 0);
  for (const v of venues) {
    if (!v.gate) continue;
    const G = v.gate;
    [[-1, 'club'], [1, (counts.flags / 2 | 0) % 3 === 2 ? 'lig' : 'it']].forEach(([s, kind]) => {
      const x = G.x + G.ax * s * (G.half + 1.4), y = G.y + G.ay * s * (G.half + 1.4);
      const h = T.heightAt(x, y);
      const pole = new THREE.Mesh(poleGeo, poleMat); pole.position.set(x, h, -y); pole.castShadow = true; group.add(pole);
      const anchor = new THREE.Object3D(); anchor.position.set(x, h + 6.9, -y); group.add(anchor); anchor.updateMatrixWorld(true);
      const mat = new THREE.MeshStandardMaterial({ map: flagTexture(kind, '#' + new THREE.Color(v.color).getHexString()), side: THREE.DoubleSide, roughness: 0.85 });
      const c = new Cloth(1.5, 1.0, 12, 8, mat, { anchor, pins: [[0, 0], [0, 1], [0, 2], [0, 3], [0, 4], [0, 5], [0, 6], [0, 7]], drag: 1.2 });
      cloths.add(c); counts.flags++;
    });
  }

  // ---- laundry racks under the windows of old residential blocks
  const maxLaundry = quality === 'low' ? 40 : quality === 'medium' ? 120 : 220;
  const GA = garmentAlphas();
  const lineG = [];
  const mats = new Map();
  const garmentMat = (kind, col) => {
    const key = kind + col;
    if (!mats.has(key)) mats.set(key, new THREE.MeshStandardMaterial({ color: col, alphaMap: GA[kind], alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.95 }));
    return mats.get(key);
  };
  outer: for (const b of blds) {
    if (b.levels < 3 || b.levels > 7 || b.area > 900 || hash(b.id + 'L') > 0.35) continue;
    const ring = b.ring, nr = ring.length, ccw = signedArea(ring) > 0;
    for (let i = 0; i < nr; i++) {
      const A = ring[i], B = ring[(i + 1) % nr], L = Math.hypot(B[0] - A[0], B[1] - A[1]);
      if (L < 6) continue;
      const ux = (B[0] - A[0]) / L, uy = (B[1] - A[1]) / L, s = ccw ? 1 : -1, ox = uy * s, oy = -ux * s;   // outward
      // only facades facing a street (something walkable just outside)
      if (inB(A[0] + ux * L / 2 + ox * 4, A[1] + uy * L / 2 + oy * 4)) continue;
      const nb = Math.max(1, Math.round(L / BAY));
      for (let k = 0; k < nb; k++) for (let fl = 1; fl < Math.min(4, b.levels); fl++) {
        if (hash(b.id + 'l' + i + 'k' + k + 'f' + fl) > 0.07) continue;
        if (counts.laundry >= maxLaundry) break outer;
        const t = (k + 0.5) / nb, cx = A[0] + (B[0] - A[0]) * t, cy = A[1] + (B[1] - A[1]) * t;
        const y = b.pad + fl * STOREY + 0.75;
        // two brackets 0.8 m out, two lines along the wall
        const w = 1.3;
        for (const e of [-w / 2, w / 2]) lineG.push(cx + ux * e, y, -(cy + uy * e), cx + ux * e + ox * 0.8, y, -(cy + uy * e + oy * 0.8));
        for (const d of [0.35, 0.7]) lineG.push(cx - ux * w / 2 + ox * d, y, -(cy - uy * w / 2 + oy * d), cx + ux * w / 2 + ox * d, y, -(cy + uy * w / 2 + oy * d));
        // garments on the outer line
        let pos = -w / 2 + 0.05;
        while (pos < w / 2 - 0.25) {
          const r = hash(b.id + 'g' + i + k + fl + pos);
          const kind = GARMENT[Math.floor(r * GARMENT.length)];
          const gw = kind === 'sheet' ? 0.9 : kind === 'sock' ? 0.18 : kind === 'towel' ? 0.5 : 0.45;
          const gh = kind === 'sheet' ? 1.1 : kind === 'sock' ? 0.28 : kind === 'trousers' ? 0.85 : 0.6;
          if (pos + gw > w / 2) break;
          const anchor = new THREE.Object3D();
          const px = cx + ux * pos + ox * 0.7, py = cy + uy * pos + oy * 0.7;
          anchor.position.set(px, y, -py); anchor.rotation.y = Math.atan2(uy, ux); group.add(anchor); anchor.updateMatrixWorld(true);
          const col = LAUNDRY_COLS[Math.floor(hash(b.id + 'c' + pos + fl + k) * LAUNDRY_COLS.length)];
          const gx = kind === 'sock' ? 3 : 5, gy = kind === 'sheet' ? 7 : 5;
          const pins = []; for (let p = 0; p < gx; p++) pins.push([p, 0]);
          const c = new Cloth(gw, gh, gx, gy, garmentMat(kind, col), { anchor, pins, drag: 0.8, iters: 3 });
          c.mesh.castShadow = false;
          cloths.add(c);
          pos += gw + 0.06;
        }
        counts.laundry++;
      }
    }
  }
  if (lineG.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(lineG, 3)); group.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x9a9a96 }))); }

  // ---- night: lanterns, pools and halos follow darkness and fog
  const update = (fogAmount) => {
    const on = Math.max(WX.uNight.value, WX.uDark.value * 0.7);
    const lit = on > 0.15 ? Math.min(1, (on - 0.15) / 0.3) : 0;
    lampGlass.emissiveIntensity = 4.5 * lit;
    poolMat.opacity = 0.85 * lit;
    haloU.uI.value = lit * (0.12 + 0.55 * fogAmount);
    haloU.uScale.value = innerHeight * 0.9;
  };
  group.userData.counts = counts;
  return { group, update, counts, halos };
}
