// Loano FPS - vegetation (palms, pines, broadleaf, olives), beach umbrellas, boats
import * as THREE from 'three';
import { windify, wetify } from './weather.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { pointInPoly, polyBounds, centroid, AREA } from './geo.js';
import { hash } from './util.js';

let seed = 12345;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

// ---------------------------------------------------------------- geometries
function colorize(g, c) {
  const col = new THREE.Color(c), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = col.r; a[i * 3 + 1] = col.g; a[i * 3 + 2] = col.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}
function lumpy(g, amt) {
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 1 + amt * (Math.sin(x * 3.1 + y * 1.7) * 0.5 + Math.sin(z * 2.3 - y * 2.9) * 0.5);
    p.setXYZ(i, x * k, y * k, z * k);
  }
  g.computeVertexNormals();
  return g;
}
function clean(g) { const n = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(n.attributes)) if (!['position', 'normal', 'color', 'uv'].includes(k)) n.deleteAttribute(k); if (!n.attributes.uv) n.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n.attributes.position.count * 2), 2)); return n; }

// Realistic trees: a branched trunk plus a crown of alpha-tested foliage cards whose normals
// point away from the crown centre (soft, volumetric shading).
const TREE_SPEC = {
  pine:  { trunkH: 9, trunkR: 0.3, crown: [0, 9.8, 0], radii: [5.2, 1.9, 5.2], cards: 46, size: 3.0, branches: 4 },
  broad: { trunkH: 4, trunkR: 0.3, crown: [0, 5.6, 0], radii: [3.4, 3.0, 3.4], cards: 42, size: 2.6, branches: 3 },
  olive: { trunkH: 2.0, trunkR: 0.25, crown: [0, 3.1, 0], radii: [2.4, 1.7, 2.4], cards: 30, size: 2.0, branches: 3 },
};
function treeGeometry(kind) {
  const sp = TREE_SPEC[kind];
  let s = kind.length * 977;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const parts = [];
  const t = new THREE.CylinderGeometry(sp.trunkR * 0.6, sp.trunkR, sp.trunkH + 0.5, 7); t.translate(0, (sp.trunkH + 0.5) / 2, 0); parts.push(clean(t));
  for (let i = 0; i < sp.branches; i++) {
    const L = sp.radii[0] * 0.8;
    const b = new THREE.CylinderGeometry(sp.trunkR * 0.25, sp.trunkR * 0.45, L, 5); b.translate(0, L / 2, 0);
    b.rotateZ(0.9 + r() * 0.4); b.rotateY(i / sp.branches * Math.PI * 2 + r());
    b.translate(0, sp.trunkH * 0.92, 0); parts.push(clean(b));
  }
  const trunk = mergeGeometries(parts);
  // crown cards
  const pos = [], nor = [], uv = [], idx = [];
  const C = new THREE.Vector3(...sp.crown);
  for (let i = 0; i < sp.cards; i++) {
    // point inside the ellipsoid, biased to the surface
    const u = r() * 2 - 1, th = r() * Math.PI * 2, rad = 0.55 + 0.45 * Math.cbrt(r());
    const d = new THREE.Vector3(Math.sqrt(1 - u * u) * Math.cos(th), u, Math.sqrt(1 - u * u) * Math.sin(th));
    const p = C.clone().add(new THREE.Vector3(d.x * sp.radii[0], d.y * sp.radii[1], d.z * sp.radii[2]).multiplyScalar(rad));
    // card plane: roughly facing outwards with random twist
    const n = d.clone().add(new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(0.9)).normalize();
    const a = new THREE.Vector3(0, 1, 0).cross(n); if (a.lengthSq() < 1e-4) a.set(1, 0, 0); a.normalize();
    const bvec = n.clone().cross(a).normalize();
    const tw = r() * Math.PI * 2;
    const ax = a.clone().multiplyScalar(Math.cos(tw)).addScaledVector(bvec, Math.sin(tw)).multiplyScalar(sp.size / 2);
    const bx = bvec.clone().multiplyScalar(Math.cos(tw)).addScaledVector(a, -Math.sin(tw)).multiplyScalar(sp.size / 2);
    const base = pos.length / 3;
    for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const q = p.clone().addScaledVector(ax, su).addScaledVector(bx, sv);
      pos.push(q.x, q.y, q.z);
      const nn = q.clone().sub(C); nn.y *= 0.6; nn.y += sp.radii[1] * 0.4; nn.normalize();
      nor.push(nn.x, nn.y, nn.z);
      uv.push((su + 1) / 2, (sv + 1) / 2);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const crown = new THREE.BufferGeometry();
  crown.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  crown.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  crown.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  crown.setIndex(idx);
  return { trunk, crown };
}

function palmGeometries() {
  // trunk: slightly curved, tapered, 10 m
  const trunk = new THREE.CylinderGeometry(0.28, 0.42, 10, 8, 8, true);
  const p = trunk.attributes.position, uv = trunk.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i) + 5; const t = y / 10;
    p.setXYZ(i, p.getX(i) + 0.6 * t * t, y, p.getZ(i));
    uv.setXY(i, uv.getX(i) * 2, t * 6);
  }
  trunk.computeVertexNormals();
  // crown: 18 drooping fronds as textured strips
  const pos = [], uvs = [], idx = [];
  const top = new THREE.Vector3(0.6, 10, 0);
  const NF = 18, SEG = 6, LEN = 4.6, WID = 1.9;
  for (let f = 0; f < NF; f++) {
    const ang = f / NF * Math.PI * 2 + (f % 2) * 0.17;
    const up = f % 3 === 0 ? 0.75 : f % 3 === 1 ? 0.35 : 0.05;
    const dir = new THREE.Vector3(Math.cos(ang), 0, Math.sin(ang));
    const side = new THREE.Vector3(-dir.z, 0, dir.x);
    const base = pos.length / 3;
    for (let s = 0; s <= SEG; s++) {
      const t = s / SEG;
      const hor = LEN * t * (1 - 0.15 * t);
      const vert = LEN * (up * t - 0.75 * t * t);
      const c = top.clone().addScaledVector(dir, hor + 0.2).add(new THREE.Vector3(0, vert, 0));
      const w = WID / 2 * (0.5 + 0.5 * Math.sin(Math.min(1, t * 1.2) * Math.PI * 0.9 + 0.3));
      const tilt = 0.35;
      const l = c.clone().addScaledVector(side, w).add(new THREE.Vector3(0, w * tilt, 0));
      const r = c.clone().addScaledVector(side, -w).add(new THREE.Vector3(0, w * tilt, 0));
      pos.push(l.x, l.y, l.z, r.x, r.y, r.z);
      uvs.push(t * 0.96 + 0.02, 0.98, t * 0.96 + 0.02, 0.02);
      if (s > 0) { const a = base + (s - 1) * 2; idx.push(a, a + 1, a + 3, a, a + 3, a + 2); }
    }
  }
  const crown = new THREE.BufferGeometry();
  crown.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  crown.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  crown.setIndex(idx);
  crown.computeVertexNormals();
  return { trunk, crown };
}

function umbrellaGeometries() {
  const pole = new THREE.CylinderGeometry(0.03, 0.03, 2.5, 5); pole.translate(0, 1.25, 0);
  const canopy = new THREE.ConeGeometry(1.15, 0.45, 10, 1, true); canopy.translate(0, 2.35, 0);
  const lounger = new THREE.BoxGeometry(0.62, 0.32, 1.9); lounger.translate(0, 0.16, 0);
  const back = new THREE.BoxGeometry(0.62, 0.05, 0.6); back.rotateX(-0.9); back.translate(0, 0.45, -0.75);
  return { pole, canopy, lounger: mergeGeometries([clean(lounger), clean(back)]) };
}

function boatGeometries() {
  // hull: a box with a pointed bow, 9 m long
  const hull = new THREE.BoxGeometry(2.8, 1.4, 9, 2, 1, 4);
  const p = hull.attributes.position;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const t = (z + 4.5) / 9;            // 0 stern .. 1 bow
    const k = t > 0.6 ? 1 - (t - 0.6) / 0.4 * 0.95 : 1;
    x *= k * (y < 0 ? 0.75 : 1);
    if (y < 0) y -= 0.2 * (1 - Math.abs(x) / 1.4);
    p.setXYZ(i, x, y + 0.3, z);
  }
  hull.computeVertexNormals();
  const cabin = new THREE.BoxGeometry(1.8, 0.7, 3); cabin.translate(0, 1.35, -0.8);
  const body = mergeGeometries([colorize(clean(hull), 0xf4f4f2), colorize(clean(cabin), 0xdfe6ea)]);
  const mast = new THREE.CylinderGeometry(0.06, 0.08, 12, 5); mast.translate(0, 7, 0.6);
  return { body, mast };
}

// ---------------------------------------------------------------- placement
export function buildProps(osm, T, roads, buildings, TX, quality, venues = []) {
  seed = 4242;
  const group = new THREE.Group();
  const lists = { palm: [], pine: [], broad: [], olive: [] };
  const dens = quality.treeDensity;
  // 2 m mask of building footprints: no tree grows inside a house
  const MX0 = AREA.xmin - 50, MY0 = AREA.ymin - 50, MC = 2;
  const MW = Math.ceil((AREA.xmax - AREA.xmin + 100) / MC), MH = Math.ceil((AREA.ymax - AREA.ymin + 100) / MC);
  const bmask = new Uint8Array(MW * MH);
  for (const b of buildings) {
    const [x0, y0, x1, y1] = polyBounds(b.ring);
    for (let j = Math.max(0, Math.floor((y0 - MY0) / MC) - 1); j <= Math.min(MH - 1, Math.ceil((y1 - MY0) / MC) + 1); j++)
      for (let i = Math.max(0, Math.floor((x0 - MX0) / MC) - 1); i <= Math.min(MW - 1, Math.ceil((x1 - MX0) / MC) + 1); i++) {
        const x = MX0 + i * MC, y = MY0 + j * MC;
        // footprint plus a 2 m margin (the cell centre test, dilated by one cell)
        if (pointInPoly(x, y, b.ring)) for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
          const ii = i + di, jj = j + dj; if (ii >= 0 && jj >= 0 && ii < MW && jj < MH) bmask[jj * MW + ii] = 1;
        }
      }
  }
  const inBuilding = (x, y) => {
    const i = Math.round((x - MX0) / MC), j = Math.round((y - MY0) / MC);
    return i >= 0 && j >= 0 && i < MW && j < MH && bmask[j * MW + i] === 1;
  };
  const blocked = (x, y) => {
    if (inBuilding(x, y)) return true;
    const k = T.idx(Math.round((x - T.x0) / T.c), Math.round((y - T.y0) / T.c));
    return T.wgt[k] > 1.0 || !T.land[k];             // road cores (weight > 1) and the sea
  };
  const add = (kind, x, y, s = 1) => {
    lists[kind].push([x, y, T.heightAt(x, y), rnd() * Math.PI * 2, s * (0.8 + rnd() * 0.45)]);
  };
  // 1. mapped trees
  const near = new Set();
  for (const tr of osm.trees) {
    if (!tr.p) continue;
    const [x, y] = tr.p;
    const tg = tr.tags;
    const txt = ((tg.genus || '') + (tg.species || '') + (tg.taxon || '') + (tg['species:en'] || '')).toLowerCase();
    let kind = /phoenix|washingtonia|trachycarpus|palm|chamaerops|arecaceae/.test(txt) ? 'palm'
      : /pinus|pine/.test(txt) || tg.leaf_type === 'needleleaved' ? 'pine'
      : /olea|olive/.test(txt) ? 'olive'
      : T.distSeaAt(x, y) < 200 ? 'palm' : 'broad';
    add(kind, x, y);
    near.add(Math.round(x / 10) + ',' + Math.round(y / 10));
  }
  // 2. palms along the seafront promenade (where none are mapped)
  for (const w of roads.ways) {
    if (!w.S || w.rail || w.rank > 5) continue;
    const S = w.S;
    if (T.distSeaAt(S[0].x, S[0].y) > 90 || T.distSeaAt(S[S.length - 1].x, S[S.length - 1].y) > 90) continue;
    let acc = 0;
    for (let i = 1; i < S.length; i++) {
      acc += S[i].s - S[i - 1].s;
      if (acc < 14) continue;
      acc = 0;
      const dx = S[i].x - S[i - 1].x, dy = S[i].y - S[i - 1].y, l = Math.hypot(dx, dy) || 1;
      // seaward side
      let nx = -dy / l, ny = dx / l;
      if (T.distSeaAt(S[i].x + nx * 5, S[i].y + ny * 5) > T.distSeaAt(S[i].x, S[i].y)) { nx = -nx; ny = -ny; }
      const x = S[i].x + nx * (w.w / 2 + 1.8), y = S[i].y + ny * (w.w / 2 + 1.8);
      if (T.distSeaAt(x, y) < 6 || near.has(Math.round(x / 10) + ',' + Math.round(y / 10))) continue;
      add('palm', x, y, 1.05);
    }
  }
  // 3. areas: woods, orchards, parks
  const scatter = (a, kinds, per) => {
    const [x0, y0, x1, y1] = polyBounds(a.outer);
    const n = Math.min(20000, Math.floor((x1 - x0) * (y1 - y0) / per * dens));
    for (let i = 0; i < n; i++) {
      const x = x0 + rnd() * (x1 - x0), y = y0 + rnd() * (y1 - y0);
      if (!pointInPoly(x, y, a.outer) || blocked(x, y)) continue;
      add(kinds[Math.floor(rnd() * kinds.length)], x, y);
    }
  };
  for (const a of osm.areas) {
    const t = a.tags;
    if (t.landuse === 'forest' || t.natural === 'wood') scatter(a, ['pine', 'broad', 'broad'], 90);
    else if (t.natural === 'scrub') scatter(a, ['broad', 'olive'], 260);
    else if (t.landuse === 'orchard' || t.landuse === 'farmland' || t.landuse === 'meadow') scatter(a, ['olive'], t.landuse === 'orchard' ? 45 : 400);
    else if (/^(park|garden)$/.test(t.leisure || '')) scatter(a, ['broad', 'palm', 'pine'], 220);
    // private gardens between the houses (the satellite view of Loano is full of them)
    else if (t.landuse === 'residential') scatter(a, ['broad', 'broad', 'palm', 'olive', 'pine'], 420);
  }
  // 4. wooded hills (macchia, pines, olive terraces) wherever the land is not town, beach or field
  const nh = Math.floor(70000 * dens);
  for (let i = 0; i < nh; i++) {
    const x = T.x0 + rnd() * (T.x1 - T.x0), y = T.y0 + rnd() * (T.y1 - T.y0);
    const cv = T.coverAt(x, y);
    if (cv[2] > 60 || cv[0] > 60 || cv[1] > 150) continue;   // town paving, sand, open grass
    if (blocked(x, y)) continue;
    const h = T.heightAt(x, y);
    if (h < 8) continue;
    add(rnd() < 0.4 ? 'pine' : rnd() < 0.5 ? 'olive' : 'broad', x, y);
  }

  const dummy = new THREE.Object3D();
  const fill = (mesh, arr, tint) => {
    arr.forEach(([x, y, h, r, s], i) => {
      dummy.position.set(x, h - 0.1, -y); dummy.rotation.set(0, r, 0); dummy.scale.setScalar(s);
      dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix);
      if (tint) { const c = new THREE.Color().setHSL(tint[0] + (rnd() - 0.5) * tint[1], 0.3, 0.55 + (rnd() - 0.5) * 0.2); mesh.setColorAt(i, c.lerp(new THREE.Color(1, 1, 1), 0.7)); }
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  };
  const barkMat = new THREE.MeshStandardMaterial({ map: TX.bark, roughness: 0.95 });
  for (const k of ['pine', 'broad', 'olive']) {
    if (!lists[k].length) continue;
    const g = treeGeometry(k);
    const leafTex = TX[k === 'pine' ? 'leafPine' : k === 'olive' ? 'leafOlive' : 'leafBroad'];
    const leafMat = windify(new THREE.MeshStandardMaterial({ map: leafTex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.85 }), 0.45, 8);
    const cm = new THREE.InstancedMesh(g.crown, leafMat, lists[k].length);
    cm.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: leafTex, alphaTest: 0.5 });
    fill(new THREE.InstancedMesh(g.trunk, barkMat, lists[k].length), lists[k]);
    fill(cm, lists[k], [0.25, 0.06]);
  }
  if (lists.palm.length) {
    const pg = palmGeometries();
    const bark = new THREE.MeshStandardMaterial({ map: TX.palmBark, roughness: 0.95 });
    const frondMat = windify(new THREE.MeshStandardMaterial({ map: TX.palmFrond, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.8 }), 0.9, 9);
    const tm = new THREE.InstancedMesh(pg.trunk, bark, lists.palm.length);
    const cm = new THREE.InstancedMesh(pg.crown, frondMat, lists.palm.length);
    cm.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: TX.palmFrond, alphaTest: 0.45 });
    fill(tm, lists.palm); fill(cm, lists.palm);
  }

  // ---------------------------------------------------------- beach clubs (stabilimenti balneari)
  const umbrellas = [], loungers = [];
  const venueRings = venues.filter(v => v.ring && v.kind === 'club');
  const CLUB = [0x1f5fa8, 0xe8762b, 0x2e8b57, 0xd8343a, 0xf2c230, 0x0f8a9a, 0xf6f1e6, 0x7b4fa0, 0x1b3d6e];
  for (const a of osm.areas) {
    const t = a.tags;
    if (t.natural !== 'beach' && t.natural !== 'sand') continue;
    const c = centroid(a.outer);
    // coast direction from the gradient of the distance to the sea
    const gx = T.distSeaAt(c[0] + 10, c[1]) - T.distSeaAt(c[0] - 10, c[1]);
    const gy = T.distSeaAt(c[0], c[1] + 10) - T.distSeaAt(c[0], c[1] - 10);
    const gl = Math.hypot(gx, gy) || 1;
    const nx = gx / gl, ny = gy / gl;            // inland
    const ax = -ny, ay = nx;                     // along the shore
    const [x0, y0, x1, y1] = polyBounds(a.outer);
    const R = Math.hypot(x1 - x0, y1 - y0) / 2 + 5;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    for (let s = -R; s <= R; s += 4.6) for (let r = -R; r <= R; r += 5.2) {
      const x = cx + ax * s + nx * r, y = cy + ay * s + ny * r;
      if (!pointInPoly(x, y, a.outer)) continue;
      const ds = T.distSeaAt(x, y);
      if (ds < 14) continue;
      const k = T.idx(Math.round((x - T.x0) / T.c), Math.round((y - T.y0) / T.c));
      if (T.wgt[k] > 0.2) continue;
      // umbrellas belong to the mapped beach club they stand in (its colour); outside every club
      // it is free beach. With no clubs mapped at all, every ~90 m of shore is an imaginary club.
      let col;
      if (venueRings.length) {
        const v = venueRings.find(v => pointInPoly(x, y, v.ring));
        if (!v) continue;
        col = v.color;
      } else {
        const club = Math.floor((x * ax + y * ay) / 90);
        const hc = hash('club' + club);
        if (hc < 0.15) continue;
        col = CLUB[Math.floor(hc * 997) % CLUB.length];
      }
      const h = T.heightAt(x, y);
      const rot = Math.atan2(ax, ay);
      umbrellas.push([x, y, h, rot, col]);
      loungers.push([x + ax * 0.75, y + ay * 0.75, h, rot]);
      loungers.push([x - ax * 0.75, y - ay * 0.75, h, rot]);
    }
  }
  if (umbrellas.length) {
    const ug = umbrellaGeometries();
    const pole = new THREE.InstancedMesh(ug.pole, new THREE.MeshStandardMaterial({ color: 0xeeeeee, roughness: 0.5 }), umbrellas.length);
    const can = new THREE.InstancedMesh(ug.canopy, windify(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, side: THREE.DoubleSide }), 0.06, 2.4), umbrellas.length);
    const lou = new THREE.InstancedMesh(ug.lounger, new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.6 }), loungers.length);
    umbrellas.forEach(([x, y, h, r, c], i) => {
      dummy.position.set(x, h, -y); dummy.rotation.set(0, r, 0); dummy.scale.setScalar(1); dummy.updateMatrix();
      pole.setMatrixAt(i, dummy.matrix); can.setMatrixAt(i, dummy.matrix); can.setColorAt(i, new THREE.Color(c));
    });
    loungers.forEach(([x, y, h, r], i) => {
      dummy.position.set(x, h, -y); dummy.rotation.set(0, r, 0); dummy.updateMatrix(); lou.setMatrixAt(i, dummy.matrix);
    });
    for (const m of [pole, can, lou]) { m.castShadow = true; m.receiveShadow = true; m.instanceMatrix.needsUpdate = true; m.computeBoundingSphere(); group.add(m); }
    can.instanceColor.needsUpdate = true;
  }

  // ---------------------------------------------------------- boats in the marina
  // boats are moored stern-to along the piers, perpendicular to them, on both sides
  const boats = [];
  const piers = osm.lines.filter(l => l.tags.man_made === 'pier');
  for (const l of piers) {
    const pw = (parseFloat(l.tags.width) || 3) / 2;
    for (let i = 0; i < l.pts.length - 1; i++) {
      const [ax, ay] = l.pts[i], [bx, by] = l.pts[i + 1];
      const L = Math.hypot(bx - ax, by - ay); if (L < 5) continue;
      const tx = (bx - ax) / L, ty = (by - ay) / L, nx = -ty, ny = tx;
      for (let s = 3; s < L - 2; s += 4.4) for (const side of [1, -1]) {
        if (rnd() < 0.2) continue;
        const len = 7 + rnd() * 6;                    // boat length
        const off = pw + 0.8 + len / 2;
        const x = ax + tx * s + nx * off * side, y = ay + ty * s + ny * off * side;
        if (T.heightAt(x, y) > -1.2 || T.distSeaAt(x, y) > -3) continue;
        const rot = Math.atan2(nx * side, -ny * side);  // bow pointing away from the pier
        boats.push([x, y, rot, len / 9, rnd() < 0.45]);
      }
    }
  }
  if (boats.length) {
    const bg = boatGeometries();
    const body = new THREE.InstancedMesh(bg.body, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35 }), boats.length);
    const sail = boats.filter(b => b[4]);
    const mast = new THREE.InstancedMesh(bg.mast, new THREE.MeshStandardMaterial({ color: 0xdddddd, roughness: 0.4, metalness: 0.5 }), Math.max(1, sail.length));
    let mi = 0;
    boats.forEach(([x, y, r, s, sl], i) => {
      dummy.position.set(x, 0, -y); dummy.rotation.set(0, r, 0); dummy.scale.setScalar(s); dummy.updateMatrix();
      body.setMatrixAt(i, dummy.matrix);
      if (sl) mast.setMatrixAt(mi++, dummy.matrix);
    });
    mast.count = mi;
    for (const m of [body, mast]) { m.castShadow = true; m.instanceMatrix.needsUpdate = true; m.computeBoundingSphere(); group.add(m); }
    group.userData.boats = body;
  }
  group.userData.counts = { palms: lists.palm.length, trees: lists.pine.length + lists.broad.length + lists.olive.length, umbrellas: umbrellas.length, boats: boats.length };
  return group;
}
