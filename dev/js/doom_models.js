// Loano FPS - Doom mode models: creatures and weapons, built from primitives but skinned with
// CC0 photo textures from Poly Haven (leather, denim, shell, slime, bark, mossy rock, steel, walnut…).
import * as THREE from 'three';
import { ROOT } from './config.js';
import { IKLimb } from './ik.js';

// ---------------------------------------------------------------- textures
// size = real-world metres covered by one texture tile (from textures/credits.json)
const TEX = {
  skin: 0.3, cloth: 0.1, shell: 0.6, slime: 1.3, sinew: 1.0, stone: 3.0,
  gunmetal: 2.0, gunwood: 2.43, olive: 1.0, grip: 0.5,
};
const loader = new THREE.TextureLoader();
const cache = {};
function tx(name) {
  if (cache[name]) return cache[name];
  const map = loader.load(`${ROOT}textures/doom_${name}.jpg`); map.colorSpace = THREE.SRGBColorSpace;
  const nrm = loader.load(`${ROOT}textures/doom_${name}_n.jpg`);
  for (const t of [map, nrm]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; }
  return (cache[name] = { map, nrm, size: TEX[name] });
}
// textured material; `tint` multiplies the photo colour
export function mat(name, tint = 0xffffff, extra = {}) {
  const t = tx(name);
  const M = extra.physical ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
  delete extra.physical;
  return new M({ map: t.map, normalMap: t.nrm, normalScale: new THREE.Vector2(1, 1), color: tint, roughness: 0.75, ...extra });
}
export const glow = (c, i = 2.2) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: i, roughness: 0.4 });
const plain = (c, extra = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.6, ...extra });

// ragged alpha map for torn cloth / wing membranes
let ragged = null;
function raggedMap() {
  if (ragged) return ragged;
  const cv = document.createElement('canvas'); cv.width = cv.height = 256;
  const c = cv.getContext('2d');
  c.fillStyle = '#fff'; c.fillRect(0, 0, 256, 256);
  c.fillStyle = '#000';
  for (let i = 0; i < 70; i++) {                              // holes
    const x = Math.random() * 256, y = 40 + Math.random() * 216, r = 2 + Math.random() * 9 * (y / 256);
    c.beginPath(); c.ellipse(x, y, r, r * (1 + Math.random() * 2), Math.random() * 3, 0, 7); c.fill();
  }
  c.beginPath(); c.moveTo(0, 256);                            // torn lower edge (v = 1 at the bottom)
  for (let x = 0; x <= 256; x += 8) c.lineTo(x, 256 - 8 - Math.random() * 46);
  c.lineTo(256, 256); c.fill();
  ragged = new THREE.CanvasTexture(cv); ragged.wrapS = ragged.wrapT = THREE.RepeatWrapping;
  return ragged;
}

// procedural emissive maps: lava cracks, glowing veins, bioluminescent spots
const emCache = {};
export function emissiveMap(kind) {
  if (emCache[kind]) return emCache[kind];
  const cv = document.createElement('canvas'); cv.width = cv.height = 256;
  const c = cv.getContext('2d'); c.fillStyle = '#000'; c.fillRect(0, 0, 256, 256);
  c.lineCap = 'round';
  if (kind === 'spots') {
    for (let i = 0; i < 60; i++) { const x = Math.random() * 256, y = Math.random() * 256, r = 2 + Math.random() * 6;
      const g = c.createRadialGradient(x, y, 0, x, y, r * 2); g.addColorStop(0, '#fff'); g.addColorStop(0.5, 'rgba(255,255,255,0.5)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g; c.fillRect(x - r * 2, y - r * 2, r * 4, r * 4); }
  } else {
    // branching cracks (lava) or veins: random walks that fork
    const walk = (x, y, a, len, w, depth) => {
      c.lineWidth = w; c.strokeStyle = '#fff'; c.beginPath(); c.moveTo(x, y);
      for (let i = 0; i < len; i++) {
        a += (Math.random() - 0.5) * 0.9; x += Math.cos(a) * 6; y += Math.sin(a) * 6; c.lineTo(x, y);
        if (depth < 3 && Math.random() < 0.08) { c.stroke(); walk(x, y, a + (Math.random() < 0.5 ? 1 : -1) * 0.9, len * 0.5, w * 0.6, depth + 1); c.beginPath(); c.moveTo(x, y); }
      }
      c.stroke();
    };
    const n = kind === 'lava' ? 9 : 14;
    c.filter = kind === 'lava' ? 'blur(1.5px)' : 'blur(0.8px)';
    for (let i = 0; i < n; i++) walk(Math.random() * 256, Math.random() * 256, Math.random() * 6.3, 30, kind === 'lava' ? 5 : 2.2, 0);
  }
  const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return (emCache[kind] = t);
}

// ---------------------------------------------------------------- geometry helpers
function h3(x, y, z) { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); }
function vnoise(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), xf = x - xi, yf = y - yi, zf = z - zi;
  const s = (t) => t * t * (3 - 2 * t), u = s(xf), v = s(yf), w = s(zf);
  const L = (a, b, t) => a + (b - a) * t;
  const c = (dx, dy, dz) => h3(xi + dx, yi + dy, zi + dz);
  return L(L(L(c(0, 0, 0), c(1, 0, 0), u), L(c(0, 1, 0), c(1, 1, 0), u), v), L(L(c(0, 0, 1), c(1, 0, 1), u), L(c(0, 1, 1), c(1, 1, 1), u), v), w);
}
// displace a sphere-like geometry radially with value noise: lumpy flesh, boulders
function lumpy(geo, amp, freq = 3, seed = 0) {
  const p = geo.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = vnoise(v.x * freq + seed, v.y * freq + seed * 1.7, v.z * freq - seed) * 0.65 + vnoise(v.x * freq * 2.7, v.y * freq * 2.7 + seed, v.z * freq * 2.7) * 0.35;
    const len = v.length() || 1;
    v.multiplyScalar(1 + (n - 0.5) * amp / len * 2);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}
// scale UVs so the photo keeps its real size on the part
export function fit(geo, su, sv = su) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  return geo;
}
// tapered limb hanging down from the joint (y = 0) to y = -len, with rounded ends
export function limbGeo(r0, r1, len, seg = 10) {
  const pts = [];
  for (let i = 0; i <= 4; i++) { const a = i / 4 * Math.PI / 2; pts.push(new THREE.Vector2(Math.sin(a) * r1, -len - Math.cos(a) * r1)); }
  for (let i = 1; i < 6; i++) { const t = i / 6, r = r1 + (r0 - r1) * t; pts.push(new THREE.Vector2(r * (1 + 0.08 * Math.sin(t * Math.PI)), -len * (1 - t))); }
  for (let i = 0; i <= 4; i++) { const a = i / 4 * Math.PI / 2; pts.push(new THREE.Vector2(Math.cos(a) * r0, Math.sin(a) * r0)); }
  return new THREE.LatheGeometry(pts, seg);
}
const put = (parent, o) => { parent.add(o); return o; };
function M(g, m, x = 0, y = 0, z = 0) { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.castShadow = true; return o; }
function limb(m, r0, r1, len, size) {
  const g = fit(limbGeo(r0, r1, len), (2 * Math.PI * r0) / size, (len + r0 + r1) / size);
  return M(g, m);
}
function blob(m, r, sx, sy, sz, size, amp = 0.12, seed = 0, seg = 18) {
  const g = fit(lumpy(new THREE.SphereGeometry(r, seg, Math.round(seg * 0.75)), r * amp, 3 / r, seed), (2 * Math.PI * r) / size, (Math.PI * r) / size);
  const o = M(g, m); o.scale.set(sx, sy, sz); return o;
}
// a two-segment jointed limb: returns { root, lower, tip }
function jointed(mUp, mLo, r0, r1, l1, r2, l2, size) {
  const root = new THREE.Group(), lower = new THREE.Group(), tip = new THREE.Group();
  put(root, limb(mUp, r0, r1, l1, size)); lower.position.y = -l1; root.add(lower);
  put(lower, limb(mLo, r1 * 0.95, r2, l2, size)); tip.position.y = -l2; lower.add(tip);
  return { root, lower, tip };
}
function claws(m, n, len, r, spread) {
  const g = new THREE.Group();
  for (let i = 0; i < n; i++) {
    const c = M(new THREE.ConeGeometry(r, len, 6), m);
    c.position.set((i - (n - 1) / 2) * spread, -len * 0.5, len * 0.15); c.rotation.x = 0.5; g.add(c);
  }
  return g;
}

// ---------------------------------------------------------------- creatures (original designs)
// Every model faces +Z, feet at y = 0. parts: legs[] (rotation.x swings), arms[], wings[], plus extras.
export function makeCreature(kind) {
  const root = new THREE.Group(), parts = { legs: [], arms: [], wings: [], knees: [], elbows: [], jaw: null, pincers: [], pulse: [], ik: { legs: [], arms: [] }, cloth: [] };
  const eye = glow(0xff2a10, 3);

  if (kind === 'ghoul') {
    // a hunched, half-rotten beach-goer: torn denim, grey-green skin, open jaw
    const skin = mat('skin', [0x9aa88a, 0x8f9c86, 0xa3a08a][Math.random() * 3 | 0], { roughness: 0.8 });
    const shirt = mat('cloth', [0x8a5a4a, 0x7a8aa0, 0x9a9a7a, 0x9a4a4a][Math.random() * 4 | 0], { roughness: 0.95, side: THREE.DoubleSide, alphaMap: raggedMap(), alphaTest: 0.5 });
    const jeans = mat('cloth', 0x8a96b0, { roughness: 0.95 });
    const gore = plain(0x5a0e0a, { roughness: 0.35 }), bone = plain(0xd8cfb0, { roughness: 0.5 });
    for (const s of [-1, 1]) {
      // legs and arms are IK limbs: feet planted on the ground, hands reaching for you
      const foot = new THREE.Group(); put(foot, blob(skin, 0.07, 1, 0.6, 1.8, TEX.skin, 0.2, s, 10)).position.set(0, 0.03, 0.06);
      const leg = new IKLimb(root, limb(jeans, 0.095, 0.075, 0.45, TEX.cloth * 3), limb(skin, 0.071, 0.055, 0.43, TEX.skin), 0.45, 0.43, foot);
      parts.ik.legs.push({ limb: leg, hip: new THREE.Vector3(s * 0.12, 0.93, 0), rest: new THREE.Vector3(s * 0.15, 0, 0.06), group: s < 0 ? 0 : 1, pole: new THREE.Vector3(s * 0.15, 0.9, 1.6) });
      const hand = new THREE.Group();
      put(hand, blob(skin, 0.055, 1, 1.2, 0.6, TEX.skin, 0.2, s * 2, 10)).position.y = -0.04;
      const cl = claws(bone, 4, 0.09, 0.012, 0.025); cl.position.y = -0.08; hand.add(cl);
      const upper = limb(skin, 0.065, 0.05, 0.36, TEX.skin);
      upper.add(M(fit(new THREE.CylinderGeometry(0.085, 0.1, 0.22, 12, 1, true), 3, 1), shirt, 0, -0.08, 0));   // sleeve
      const arm = new IKLimb(root, upper, limb(skin, 0.048, 0.04, 0.34, TEX.skin), 0.36, 0.34, hand);
      parts.ik.arms.push({ limb: arm, shoulder: new THREE.Vector3(s * 0.27, 1.42, 0.12), pole: new THREE.Vector3(s * 1.2, 0.9, -0.5), side: s, hand });
    }
    put(root, blob(jeans, 0.17, 1.15, 0.75, 0.8, TEX.cloth * 3, 0.1, 1, 14)).position.set(0, 0.95, 0);
    const torso = new THREE.Group(); torso.position.set(0, 1.0, 0); torso.rotation.x = 0.32; root.add(torso);
    put(torso, blob(skin, 0.2, 1.05, 1.5, 0.75, TEX.skin, 0.15, 3, 16)).position.set(0, 0.28, 0);
    const shirtM = M(fit(new THREE.CylinderGeometry(0.23, 0.215, 0.34, 16, 1, true), 4, 1), shirt, 0, 0.38, 0); shirtM.scale.z = 0.8; torso.add(shirtM);
    // the torn lower half of the shirt is simulated cloth, pinned round the waist
    const waist = new THREE.Object3D(); waist.position.set(0, 0.22, 0); waist.scale.set(1, 1, 0.8); torso.add(waist);
    parts.cloth.push({ anchor: waist, w: 0, h: 0.3, nx: 14, ny: 4, mat: shirt.clone(), wrap: 0.215, taper: 0.24, colliders: [{ obj: root, offset: new THREE.Vector3(0, 0.95, 0), r: 0.21 }] });
    put(torso, blob(gore, 0.07, 1, 1.3, 0.5, 1, 0.4, 7, 10)).position.set(0.07, 0.25, 0.15);     // wound
    for (let i = 0; i < 3; i++) { const r = M(new THREE.TorusGeometry(0.06, 0.008, 5, 10, Math.PI), bone, 0.07, 0.2 + i * 0.04, 0.155); r.rotation.y = Math.PI / 2; torso.add(r); }
    const head = new THREE.Group(); head.position.set(0, 0.62, 0.05); torso.add(head); parts.head = head;
    put(head, limb(skin, 0.05, 0.055, 0.1, TEX.skin)).rotation.x = Math.PI;
    const skull = blob(skin, 0.13, 0.95, 1.12, 1.05, TEX.skin, 0.22, 5, 16); skull.position.set(0, 0.12, 0); head.add(skull);
    const jaw = new THREE.Group(); jaw.position.set(0, 0.06, 0.02); head.add(jaw); parts.jaw = jaw;
    put(jaw, blob(skin, 0.08, 1, 0.45, 1.1, TEX.skin, 0.2, 9, 12)).position.set(0, -0.03, 0.05);
    for (let i = 0; i < 6; i++) jaw.add(M(new THREE.ConeGeometry(0.008, 0.03, 4), bone, -0.04 + i * 0.016, 0.0, 0.12));
    for (let i = 0; i < 6; i++) { const t = M(new THREE.ConeGeometry(0.008, 0.03, 4), bone, -0.04 + i * 0.016, 0.07, 0.125); t.rotation.x = Math.PI; head.add(t); }
    head.add(M(new THREE.SphereGeometry(0.06, 10, 8), gore, 0, 0.07, 0.07));                  // mouth cavity
    for (const s of [-1, 1]) {
      head.add(M(new THREE.SphereGeometry(0.03, 8, 6), plain(0x150505), s * 0.05, 0.15, 0.1));
      head.add(M(new THREE.SphereGeometry(0.016, 8, 6), eye, s * 0.05, 0.15, 0.122));
    }
  } else if (kind === 'crab') {
    // a pony-sized shore crab with a spiked, lacquered shell
    const shell = mat('shell', 0xff8a5a, { roughness: 0.35, physical: true, clearcoat: 0.8, clearcoatRoughness: 0.3 });
    const leg = mat('shell', 0xd07050, { roughness: 0.5 }), belly = mat('shell', 0xf0d0a0, { roughness: 0.6 });
    const tipM = plain(0x2a1a14, { roughness: 0.3 });
    const body = blob(shell, 0.75, 1.3, 0.42, 0.95, TEX.shell, 0.08, 2, 24); body.position.y = 0.65; root.add(body);
    put(root, blob(belly, 0.68, 1.25, 0.25, 0.9, TEX.shell, 0.05, 4, 16)).position.set(0, 0.52, 0);
    for (let i = 0; i < 7; i++) {                                                               // front spikes
      const a = -0.9 + i * 0.3, sp = M(new THREE.ConeGeometry(0.05, 0.22, 6), shell, Math.sin(a) * 0.95, 0.68, Math.cos(a) * 0.68);
      sp.rotation.set(Math.PI / 2 * Math.cos(a), 0, -Math.PI / 2 * Math.sin(a)); root.add(sp);
    }
    for (const s of [-1, 1]) for (let i = 0; i < 4; i++) {
      const tip = new THREE.Group(); tip.add(M(new THREE.ConeGeometry(0.025, 0.12, 5), tipM, 0, 0.04, 0));
      const L = new IKLimb(root, limb(leg, 0.06, 0.05, 0.55, TEX.shell), limb(leg, 0.048, 0.02, 0.62, TEX.shell), 0.55, 0.62, tip);
      const z = -0.45 + i * 0.28;
      parts.ik.legs.push({ limb: L, hip: new THREE.Vector3(s * 0.8, 0.62, z), rest: new THREE.Vector3(s * 1.45, 0, z * 1.35), group: (i + (s > 0 ? 1 : 0)) % 2, pole: new THREE.Vector3(s * 1.6, 2.2, z) });
    }
    for (const s of [-1, 1]) {
      const arm = new THREE.Group(); arm.position.set(s * 0.6, 0.65, 0.62); root.add(arm); parts.arms.push(arm);
      const up = limb(leg, 0.08, 0.07, 0.4, TEX.shell); up.rotation.x = -Math.PI / 2 - 0.2; arm.add(up);
      const palm = blob(shell, 0.2, 0.8, 0.7, 1.3, TEX.shell, 0.1, s * 3, 14); palm.position.set(0, 0.08, 0.5); arm.add(palm);
      const fixed = M(new THREE.ConeGeometry(0.07, 0.42, 8), shell, 0, 0.05, 0.85); fixed.rotation.x = Math.PI / 2; arm.add(fixed);
      const dac = new THREE.Group(); dac.position.set(0, 0.17, 0.65); arm.add(dac); parts.pincers.push(dac);
      const d = M(new THREE.ConeGeometry(0.06, 0.4, 8), shell, 0, 0, 0.2); d.rotation.x = Math.PI / 2; dac.add(d);
      for (let k = 0; k < 4; k++) arm.add(M(new THREE.ConeGeometry(0.015, 0.05, 4), tipM, 0, 0.1, 0.7 + k * 0.06));
      const stalk = M(new THREE.CylinderGeometry(0.025, 0.03, 0.3, 6), leg, s * 0.2, 0.95, 0.55); root.add(stalk);
      root.add(M(new THREE.SphereGeometry(0.065, 10, 8), plain(0x050505, { roughness: 0.1, metalness: 0.2 }), s * 0.2, 1.12, 0.57));
      root.add(M(new THREE.SphereGeometry(0.02, 6, 6), glow(0xff3010), s * 0.2, 1.13, 0.63));
    }
  } else if (kind === 'gull') {
    // a bloodthirsty herring gull, wings 2 m across
    const white = mat('skin', 0xffffff, { roughness: 0.9 }), grey = mat('skin', 0x9aa6b0, { roughness: 0.9, side: THREE.DoubleSide });
    const black = plain(0x202022, { side: THREE.DoubleSide }), beak = plain(0xe8b020, { roughness: 0.4 });
    const body = blob(white, 0.24, 0.85, 0.8, 1.7, TEX.skin, 0.06, 1, 16); root.add(body);
    put(root, blob(white, 0.14, 1, 1, 1.1, TEX.skin, 0.05, 2, 12)).position.set(0, 0.12, 0.38);
    const b = M(new THREE.ConeGeometry(0.045, 0.2, 8), beak, 0, 0.1, 0.56); b.rotation.x = Math.PI / 2; root.add(b);
    root.add(M(new THREE.SphereGeometry(0.03, 8, 6), plain(0xd02010), 0, 0.085, 0.62));
    const tail = new THREE.Shape(); tail.moveTo(-0.08, 0); tail.lineTo(0.08, 0); tail.lineTo(0.16, -0.28); tail.lineTo(-0.16, -0.28); tail.lineTo(-0.08, 0);
    const tm = M(new THREE.ShapeGeometry(tail), grey, 0, 0.02, -0.32); tm.rotation.x = -Math.PI / 2; root.add(tm);
    for (const s of [-1, 1]) {
      const wing = new THREE.Group(); wing.position.set(s * 0.14, 0.08, 0.05); root.add(wing); parts.wings.push(wing);
      const sh = new THREE.Shape();                               // inner wing, feathered trailing edge
      sh.moveTo(0, 0.12); sh.lineTo(0.5, 0.1);
      for (let k = 0; k <= 6; k++) sh.lineTo(0.5 - k * 0.083, -0.22 + (k % 2) * 0.04);
      sh.lineTo(0, -0.18); sh.lineTo(0, 0.12);
      const inner = M(fit(new THREE.ShapeGeometry(sh), 1 / TEX.skin), grey); inner.rotation.x = -Math.PI / 2; inner.scale.x = s; wing.add(inner);
      const outerG = new THREE.Group(); outerG.position.x = s * 0.5; wing.add(outerG); parts.knees.push(outerG);
      const so = new THREE.Shape(); so.moveTo(0, 0.1); so.lineTo(0.45, 0.02);
      for (let k = 0; k <= 5; k++) so.lineTo(0.45 - k * 0.09, -0.12 + (k % 2) * 0.05);
      so.lineTo(0, -0.22); so.lineTo(0, 0.1);
      const outer = M(new THREE.ShapeGeometry(so), black); outer.rotation.x = -Math.PI / 2; outer.scale.x = s; outerG.add(outer);
      root.add(M(new THREE.SphereGeometry(0.022, 6, 6), glow(0xff3300, 3), s * 0.075, 0.16, 0.48));
    }
  } else if (kind === 'spitter') {
    // a fat, glistening sea slug that lobs acid from the glowing sac on its back
    const slime = mat('slime', 0x9ab060, { roughness: 0.25, physical: true, clearcoat: 1, clearcoatRoughness: 0.15, emissive: 0x60ff30, emissiveMap: emissiveMap('spots'), emissiveIntensity: 1.2 });
    slime.userData.pulse = 1.2;
    const belly = mat('slime', 0xc0a070, { roughness: 0.5 });
    const pts = [];
    for (let i = 0; i <= 24; i++) { const t = i / 24; const r = Math.sin(t * Math.PI) ** 0.6 * (0.42 + 0.05 * Math.sin(t * Math.PI * 9)) * (1 - 0.25 * t); pts.push(new THREE.Vector2(Math.max(0.001, r), t * 1.9 - 0.95)); }
    const body = M(fit(new THREE.LatheGeometry(pts, 20), 2.6 / TEX.slime, 1.9 / TEX.slime), slime, 0, 0.5, 0);
    body.rotation.x = -Math.PI / 2; body.scale.set(1, 1, 0.8); root.add(body); parts.body = body;
    put(root, blob(belly, 0.4, 1, 0.35, 2.2, TEX.slime, 0.06, 2, 14)).position.set(0, 0.18, 0);
    const sac = M(new THREE.SphereGeometry(0.33, 18, 14), new THREE.MeshPhysicalMaterial({ color: 0x6cff2a, emissive: 0x4cff10, emissiveIntensity: 1.2, roughness: 0.1, transparent: true, opacity: 0.85, clearcoat: 1 }), 0, 0.92, -0.25);
    root.add(sac); parts.pulse.push(sac);
    for (let i = 0; i < 9; i++) root.add(M(new THREE.SphereGeometry(0.04 + Math.random() * 0.04, 8, 6), slime, (Math.random() - 0.5) * 0.5, 0.75 + Math.random() * 0.15, -0.6 + Math.random() * 1.0));
    const head = new THREE.Group(); head.position.set(0, 0.6, 0.85); root.add(head); parts.head = head;
    put(head, blob(slime, 0.26, 1, 0.9, 1.1, TEX.slime, 0.1, 5, 14));
    for (const s of [-1, 1]) {
      const md = M(new THREE.ConeGeometry(0.04, 0.3, 6), plain(0x302010, { roughness: 0.3 }), s * 0.1, -0.08, 0.26); md.rotation.set(Math.PI / 2 + 0.3, 0, -s * 0.5); head.add(md); parts.pincers.push(md);
      const st = M(new THREE.CylinderGeometry(0.02, 0.03, 0.28, 6), slime, s * 0.12, 0.25, 0.08); st.rotation.z = -s * 0.3; head.add(st);
      head.add(M(new THREE.SphereGeometry(0.045, 8, 6), glow(0xffee00, 2.5), s * 0.16, 0.39, 0.08));
    }
    head.add(M(new THREE.SphereGeometry(0.05, 8, 6), glow(0xffee00, 2.5), 0, 0.2, 0.22));
    [-0.5, 0, 0.45].forEach((z, i) => { for (const s of [-1, 1]) {
      const L = new IKLimb(root, limb(belly, 0.07, 0.055, 0.18, TEX.slime), limb(belly, 0.052, 0.03, 0.22, TEX.slime), 0.18, 0.22);
      parts.ik.legs.push({ limb: L, hip: new THREE.Vector3(s * 0.33, 0.35, z), rest: new THREE.Vector3(s * 0.62, 0, z), group: (i + (s > 0 ? 1 : 0)) % 2, pole: new THREE.Vector3(s * 0.9, 1.0, z) });
    } });
  } else if (kind === 'brute') {
    // a walking heap of mossy boulders held together by molten rock (gaps glow)
    const stone = mat('stone', 0xb0b0a8, { roughness: 0.95, emissive: 0xff5010, emissiveMap: emissiveMap('lava'), emissiveIntensity: 1.6 });
    stone.userData.pulse = 1.6;
    const lava = glow(0xff5a10, 3.2);
    const B = (r, x, y, z, sx = 1, sy = 1, sz = 1, parent = root) => { const o = blob(stone, r, sx, sy, sz, TEX.stone, 0.3, x * 7 + y * 3, 14); o.position.set(x, y, z); parent.add(o); return o; };
    const core = M(new THREE.SphereGeometry(0.62, 16, 12), lava, 0, 1.95, 0); core.scale.set(1.1, 1.05, 0.65); root.add(core); parts.pulse.push(core);
    B(0.55, -0.3, 2.15, 0.05, 1, 0.9, 0.85); B(0.5, 0.35, 2.2, 0, 1, 0.95, 0.85); B(0.45, 0, 1.6, 0.05, 1.3, 0.8, 0.8); B(0.4, 0.05, 2.6, -0.1, 1.4, 0.6, 0.8);
    const head = new THREE.Group(); head.position.set(0, 2.85, 0.15); root.add(head); parts.head = head;
    B(0.3, 0, 0, 0, 1.1, 0.85, 1, head);
    head.add(M(new THREE.BoxGeometry(0.34, 0.05, 0.05), lava, 0, 0.02, 0.29));
    const bone = (parts_) => { const g = new THREE.Group(); for (const [r, y, sx, sy] of parts_) B(r, 0, y, 0, sx, sy, 1, g); return g; };
    for (const s of [-1, 1]) {
      const thigh = bone([[0.3, -0.3, 1, 1.2]]), shin = bone([[0.27, -0.3, 1, 1.1]]);
      shin.add(M(new THREE.SphereGeometry(0.16, 8, 6), lava, 0, 0, 0));
      const foot = new THREE.Group(); B(0.3, 0, 0.1, 0.12, 1.1, 0.5, 1.4, foot);
      const L = new IKLimb(root, thigh, shin, 0.6, 0.62, foot);
      parts.ik.legs.push({ limb: L, hip: new THREE.Vector3(s * 0.42, 1.3, 0), rest: new THREE.Vector3(s * 0.5, 0, 0.12), group: s < 0 ? 0 : 1, pole: new THREE.Vector3(s * 0.4, 1.2, 1.8) });
      const up = bone([[0.3, -0.28, 1, 1.25]]), lo = bone([[0.27, -0.3, 1, 1.2]]);
      up.add(M(new THREE.SphereGeometry(0.2, 8, 6), lava, 0, 0, 0)); lo.add(M(new THREE.SphereGeometry(0.17, 8, 6), lava, 0, 0, 0));
      const fist = new THREE.Group(); B(0.38, 0, -0.1, 0.05, 1.1, 1, 1.1, fist);
      const A = new IKLimb(root, up, lo, 0.6, 0.6, fist);
      parts.ik.arms.push({ limb: A, shoulder: new THREE.Vector3(s * 1.0, 2.35, 0), pole: new THREE.Vector3(s * 2.2, 1.6, -1.2), side: s, hand: fist });
    }
  } else {
    // wraith: a skeletal flying ghoul in a torn shroud with 6 m bat wings, spits fire
    const bone = mat('sinew', 0xe0d0b8, { roughness: 0.6 }), sinew = mat('sinew', 0x8a3a30, { roughness: 0.5, emissive: 0xb040ff, emissiveMap: emissiveMap('veins'), emissiveIntensity: 1.8 });
    sinew.userData.pulse = 1.8;
    const shroud = mat('cloth', 0x2a2830, { roughness: 1, side: THREE.DoubleSide, alphaMap: raggedMap(), alphaTest: 0.5 });
    const memb = mat('skin', 0x5a3a40, { roughness: 0.7, side: THREE.DoubleSide, alphaMap: raggedMap(), alphaTest: 0.5, transparent: false });
    const fire = glow(0xb040ff, 4);
    // shroud hanging from the shoulders
    const sh = M(fit(new THREE.CylinderGeometry(0.26, 0.31, 0.4, 18, 1, true), 6, 1), shroud, 0, 0.55, 0); root.add(sh); parts.body = sh;
    // the rest of the shroud is simulated cloth streaming in the wind of its flight
    const hem = new THREE.Object3D(); hem.position.set(0, 0.37, 0); root.add(hem);
    parts.cloth.push({ anchor: hem, w: 0, h: 1.8, nx: 18, ny: 8, mat: shroud.clone(), wrap: 0.31, taper: 0.8, colliders: [{ obj: root, offset: new THREE.Vector3(0, 0.15, 0), r: 0.3 }] });
    for (let i = 0; i < 5; i++) { const v = limb(bone, 0.05, 0.045, 0.12, TEX.sinew); v.position.set(0, 0.7 - i * 0.12, -0.12); root.add(v); }   // spine
    for (let i = 0; i < 4; i++) { const r = M(new THREE.TorusGeometry(0.2 - i * 0.02, 0.018, 5, 14, Math.PI * 1.4), bone, 0, 0.62 - i * 0.12, -0.02); r.rotation.set(Math.PI / 2, 0, Math.PI * 0.8); root.add(r); }
    const head = new THREE.Group(); head.position.set(0, 1.0, 0.05); root.add(head); parts.head = head;
    put(head, blob(bone, 0.17, 0.95, 1.15, 1.05, TEX.sinew, 0.15, 11, 16));
    const hood = M(fit(new THREE.SphereGeometry(0.27, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62), 3, 2), shroud, 0, 0.04, -0.06); hood.rotation.x = -0.35; head.add(hood);
    const jaw = new THREE.Group(); jaw.position.set(0, -0.08, 0.04); head.add(jaw); parts.jaw = jaw;
    put(jaw, blob(bone, 0.1, 1, 0.45, 1.1, TEX.sinew, 0.15, 13, 10)).position.set(0, -0.03, 0.05);
    for (let i = 0; i < 8; i++) jaw.add(M(new THREE.ConeGeometry(0.01, 0.05, 4), bone, -0.06 + i * 0.017, 0.01, 0.14));
    for (const s of [-1, 1]) {
      head.add(M(new THREE.SphereGeometry(0.045, 8, 6), plain(0x050005), s * 0.065, 0.03, 0.13));
      head.add(M(new THREE.SphereGeometry(0.028, 8, 6), fire, s * 0.065, 0.03, 0.16));
      const arm = jointed(bone, bone, 0.05, 0.04, 0.5, 0.03, 0.5, TEX.sinew);
      arm.root.position.set(s * 0.3, 0.75, 0.05); arm.root.rotation.set(-0.9, 0, s * 0.25); arm.lower.rotation.x = -0.6;
      const cl = claws(bone, 4, 0.18, 0.015, 0.035); cl.position.y = -0.02; arm.tip.add(cl);
      root.add(arm.root); parts.arms.push(arm.root); parts.elbows.push(arm.lower);
      // wing: arm bone + three finger bones with a torn membrane between them
      const wing = new THREE.Group(); wing.position.set(s * 0.2, 0.75, -0.18); root.add(wing); parts.wings.push(wing);
      const wb = limb(sinew, 0.06, 0.04, 1.1, TEX.sinew); wb.rotation.z = s * Math.PI / 2 * 1.1; wing.add(wb);
      const tipX = s * 1.1, tipY = 0.1;
      const fingers = [[2.9, 0.9], [3.1, -0.3], [2.4, -1.3], [1.2, -1.7]];
      const shape = new THREE.Shape(); shape.moveTo(0, 0.05); shape.lineTo(1.1, tipY);
      for (const [fx, fy] of fingers) {
        const len = Math.hypot(fx - 1.1, fy - tipY), f = limb(sinew, 0.03, 0.012, len, TEX.sinew);
        f.position.set(tipX, tipY, 0); f.rotation.z = Math.atan2(fy - tipY, (fx - 1.1)) * s + (s > 0 ? Math.PI / 2 : -Math.PI / 2); wing.add(f);
        shape.lineTo(fx, fy); shape.lineTo((fx + 1.1) / 2 * 0.95, (fy + tipY) / 2 - 0.25);
      }
      shape.lineTo(0, -1.3); shape.lineTo(0, 0.05);
      const mg = new THREE.ShapeGeometry(shape);
      const p = mg.attributes.position, uv = mg.attributes.uv;
      for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / 3.1, (p.getY(i) + 1.8) / 2.8);   // ragged edge at the trailing side
      const mm = M(mg, memb); mm.scale.x = s; wing.add(mm);
    }
    const aura = new THREE.Sprite(new THREE.SpriteMaterial({ map: auraTexture(), color: 0x9040ff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.5 }));
    aura.scale.setScalar(3.5); aura.position.y = 0.5; root.add(aura); parts.aura = aura;
  }
  root.traverse(o => { if (o.isMesh) o.receiveShadow = false; });
  return { root, parts };
}
let auraTex = null;
export function auraTexture() {
  if (auraTex) return auraTex;
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const c = cv.getContext('2d'), gr = c.createRadialGradient(32, 32, 1, 32, 32, 31);
  gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(0.4, 'rgba(255,255,255,0.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = gr; c.fillRect(0, 0, 64, 64);
  return (auraTex = new THREE.CanvasTexture(cv));
}

// ---------------------------------------------------------------- weapon view models (real size, metres; muzzle towards -Z)
export function makeWeapon(id) {
  const g = new THREE.Group();
  const steel = mat('gunmetal', 0xc8ccd2, { metalness: 0.55, roughness: 0.4 });
  const blued = mat('gunmetal', 0x8a909c, { metalness: 0.5, roughness: 0.36 });
  const wood = mat('gunwood', 0xd0a080, { roughness: 0.55 });
  const olive = mat('olive', 0xd8e0c8, { roughness: 0.65, metalness: 0.15 });
  const grip = mat('grip', 0x7a6a5a, { roughness: 0.85 });
  const brass = plain(0xc8a040, { metalness: 0.9, roughness: 0.3 });
  const B = (sx, sy, sz, m, x, y, z, size = 0.3) => {
    const geo = fit(new THREE.BoxGeometry(sx, sy, sz), Math.max(sx, sz) / size, Math.max(sy, sz) / size);
    const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); g.add(o); return o;
  };
  const C = (r, l, m, x, y, z, seg = 14, r2 = r) => {
    const o = new THREE.Mesh(fit(new THREE.CylinderGeometry(r2, r, l, seg), 2 * Math.PI * r / 0.3, l / 0.3), m);
    o.rotation.x = Math.PI / 2; o.position.set(x, y, z); g.add(o); return o;
  };
  const guard = (x, y, z, r = 0.025) => { const t = new THREE.Mesh(new THREE.TorusGeometry(r, 0.004, 6, 14, Math.PI), blued); t.rotation.set(0, Math.PI / 2, Math.PI); t.position.set(x, y, z); g.add(t); };
  let muzzle = -0.2;
  if (id === 'pistol') {
    B(0.032, 0.034, 0.2, steel, 0, 0.012, -0.06);                                   // slide
    for (let i = 0; i < 6; i++) B(0.034, 0.024, 0.003, blued, 0, 0.012, 0.015 + i * 0.007);    // serrations
    B(0.03, 0.022, 0.18, blued, 0, -0.016, -0.05);                                  // frame
    B(0.03, 0.1, 0.045, grip, 0, -0.07, 0.025).rotation.x = -0.25;                  // grip
    guard(0, -0.03, -0.035, 0.02); B(0.005, 0.02, 0.006, blued, 0, -0.03, -0.03);  // trigger
    B(0.006, 0.008, 0.01, blued, 0, 0.032, -0.15); B(0.02, 0.008, 0.01, blued, 0, 0.032, 0.03);   // sights
    C(0.007, 0.012, blued, 0, 0.012, -0.161);
    muzzle = -0.17;
  } else if (id === 'rifle') {
    C(0.011, 0.62, blued, 0, 0.012, -0.36); C(0.016, 0.05, blued, 0, 0.012, -0.66);  // barrel + muzzle brake
    B(0.05, 0.05, 0.36, wood, 0, -0.008, -0.08, 0.6);                               // fore-end
    B(0.04, 0.04, 0.2, steel, 0, 0.018, 0.04);                                      // receiver
    const stock = B(0.042, 0.08, 0.26, wood, 0, -0.03, 0.24, 0.6); stock.rotation.x = 0.12;
    B(0.044, 0.1, 0.02, grip, 0, -0.04, 0.37);                                      // butt pad
    C(0.02, 0.3, blued, 0, 0.068, 0.0); C(0.026, 0.05, blued, 0, 0.068, -0.15, 14, 0.02); C(0.024, 0.05, blued, 0, 0.068, 0.15, 14, 0.02);   // scope
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.022, 16), new THREE.MeshPhysicalMaterial({ color: 0x203050, roughness: 0.05, metalness: 0.5, clearcoat: 1 })); lens.position.set(0, 0.068, -0.176); lens.rotation.y = Math.PI; g.add(lens);
    B(0.012, 0.03, 0.012, blued, 0, 0.045, -0.06); B(0.012, 0.03, 0.012, blued, 0, 0.045, 0.06);   // scope rings
    const bolt = C(0.006, 0.05, steel, 0.03, 0.02, 0.08); bolt.rotation.set(0, Math.PI / 2, 0); C(0.01, 0.012, steel, 0.055, 0.02, 0.08).rotation.set(0, Math.PI / 2, 0);
    B(0.022, 0.05, 0.035, blued, 0, -0.04, 0.0);                                     // magazine
    guard(0, -0.03, 0.08, 0.022);
    muzzle = -0.69;
  } else if (id === 'mg') {
    C(0.013, 0.5, blued, 0, 0.0, -0.33); C(0.02, 0.06, steel, 0, 0.0, -0.6);
    const hg = C(0.03, 0.3, olive, 0, 0.0, -0.17, 10);                                // handguard, cooling holes
    for (let i = 0; i < 6; i++) for (const s of [-1, 1]) { const h = new THREE.Mesh(new THREE.CircleGeometry(0.007, 8), plain(0x080808)); h.position.set(s * 0.0305, 0.0, -0.06 - i * 0.045); h.rotation.y = s * Math.PI / 2; g.add(h); }
    B(0.06, 0.075, 0.3, blued, 0, 0.0, 0.07); B(0.065, 0.02, 0.28, steel, 0, 0.045, 0.06);   // receiver + top cover
    const mag = B(0.03, 0.15, 0.06, steel, 0, -0.1, -0.02); mag.rotation.x = 0.25;   // curved magazine
    B(0.035, 0.09, 0.04, grip, 0, -0.07, 0.15).rotation.x = -0.3; guard(0, -0.045, 0.12, 0.022);
    B(0.04, 0.06, 0.2, olive, 0, -0.01, 0.31);                                        // stock
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.035, 0.007, 6, 12, Math.PI), steel); handle.rotation.y = Math.PI / 2; handle.position.set(0, 0.055, 0.04); g.add(handle);
    muzzle = -0.63;
  } else if (id === 'minigun') {
    const barrels = new THREE.Group(); barrels.position.set(0, 0, -0.3); g.add(barrels);
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * Math.PI * 2;
      const o = new THREE.Mesh(fit(new THREE.CylinderGeometry(0.011, 0.011, 0.6, 8), 0.3, 2), blued); o.rotation.x = Math.PI / 2; o.position.set(Math.cos(a) * 0.035, Math.sin(a) * 0.035, 0); barrels.add(o);
    }
    for (const z of [-0.25, 0, 0.2]) { const cl = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.025, 16), steel); cl.rotation.x = Math.PI / 2; cl.position.z = z; barrels.add(cl); }
    C(0.065, 0.2, olive, 0, 0, 0.08, 16); C(0.05, 0.08, blued, 0, 0, 0.21);           // motor housing
    const hd = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.008, 6, 12, Math.PI), steel); hd.rotation.y = Math.PI / 2; hd.position.set(0, 0.06, 0.08); g.add(hd);   // carry handle
    B(0.08, 0.1, 0.1, olive, 0.1, -0.03, 0.12);                                       // ammo box
    for (let i = 0; i < 8; i++) { const r = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.03, 6), brass); r.rotation.z = Math.PI / 2; r.position.set(0.05 - i * 0.004, 0.02 - i * 0.01, 0.1 + i * 0.002); g.add(r); }
    B(0.035, 0.09, 0.04, grip, 0, -0.08, 0.2).rotation.x = -0.2;
    g.userData.barrels = barrels; muzzle = -0.6;
  } else {
    C(0.052, 0.9, olive, 0, 0.02, -0.1, 18);                                           // launch tube
    C(0.06, 0.06, blued, 0, 0.02, 0.36, 18, 0.052); C(0.058, 0.04, blued, 0, 0.02, -0.53);
    B(0.035, 0.1, 0.045, grip, 0, -0.07, 0.02).rotation.x = -0.25; B(0.035, 0.09, 0.04, grip, 0, -0.065, -0.2).rotation.x = -0.15;
    guard(0, -0.045, -0.01, 0.022);
    B(0.02, 0.06, 0.06, blued, -0.06, 0.06, -0.05); C(0.012, 0.06, plain(0x203050, { roughness: 0.1 }), -0.06, 0.08, -0.05);   // optic
    const wh = new THREE.Group(); wh.position.set(0, 0.02, -0.56); g.add(wh);
    const pts = [new THREE.Vector2(0.001, 0.32), new THREE.Vector2(0.03, 0.27), new THREE.Vector2(0.065, 0.14), new THREE.Vector2(0.07, 0.06), new THREE.Vector2(0.03, 0.0), new THREE.Vector2(0.03, -0.04)];
    const whm = new THREE.Mesh(new THREE.LatheGeometry(pts, 16), olive); whm.rotation.x = -Math.PI / 2; wh.add(whm);
    g.userData.warhead = wh; muzzle = -0.7;
  }
  g.userData.muzzle = new THREE.Vector3(0, 0.02, muzzle);
  // where the hands hold it (IK targets): right hand on the grip, left hand on the fore-end
  const H = { pistol: [[0, -0.065, 0.03], [-0.012, -0.085, 0.045], 'grip'], rifle: [[0, -0.05, 0.11], [0, -0.03, -0.2], 'fore'],
    mg: [[0, -0.075, 0.155], [0, -0.035, -0.13], 'fore'], minigun: [[0, -0.085, 0.2], [0, 0.105, 0.08], 'handle'], rpg: [[0, -0.075, 0.025], [0, -0.07, -0.2], 'grip'] }[id];
  g.userData.grip = new THREE.Vector3(...H[0]); g.userData.fore = new THREE.Vector3(...H[1]); g.userData.foreKind = H[2];
  g.traverse(o => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; } });
  return g;
}
