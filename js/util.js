// Loano FPS - small helpers: geometry buckets, hashing
import * as THREE from 'three';
import { CHUNK } from './config.js';

export function hash(n) {
  // deterministic 0..1 from a number or string
  let h = 2166136261;
  const s = String(n);
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}
export const chunkKey = (x, y) => Math.floor(x / CHUNK) + ',' + Math.floor(y / CHUNK);

// A growable set of vertex attributes + indices that becomes a BufferGeometry.
export class Bucket {
  constructor(extra = {}) {   // extra: { name: itemSize }
    this.pos = []; this.uv = []; this.idx = []; this.extra = {};
    for (const k in extra) this.extra[k] = { size: extra[k], data: [] };
    this.n = 0;
  }
  // v: [x, y3d, z3d], uv: [u, v], ex: { name: [..] }
  vert(x, y, z, u, v, ex) {
    this.pos.push(x, y, z); this.uv.push(u, v);
    if (ex) for (const k in ex) { const e = ex[k]; const d = this.extra[k].data; if (e.length) d.push(...e); else d.push(e); }
    return this.n++;
  }
  tri(a, b, c) { this.idx.push(a, b, c); }
  quad(a, b, c, d) { this.idx.push(a, b, c, a, c, d); }
  empty() { return this.idx.length === 0; }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    for (const k in this.extra) g.setAttribute(k, new THREE.Float32BufferAttribute(this.extra[k].data, this.extra[k].size));
    g.setIndex(this.n > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

// Map of chunk -> { bucketName -> Bucket }
export class ChunkedBuckets {
  constructor(spec) { this.spec = spec; this.chunks = new Map(); }
  get(x, y, name) {
    const k = chunkKey(x, y);
    let c = this.chunks.get(k);
    if (!c) { c = {}; this.chunks.set(k, c); }
    if (!c[name]) c[name] = new Bucket(this.spec[name] || {});
    return c[name];
  }
  // materials: { bucketName -> material }
  meshes(materials, { cast = true, receive = true } = {}) {
    const out = [];
    for (const c of this.chunks.values()) for (const name in c) {
      if (c[name].empty() || !materials[name]) continue;
      const m = new THREE.Mesh(c[name].geometry(), materials[name]);
      m.castShadow = cast; m.receiveShadow = receive; m.name = name;
      out.push(m);
    }
    return out;
  }
}

// Triangulate a polygon (outer CCW + holes) in the x/y plane. Returns indices into
// outer.concat(...holes), every triangle counter-clockwise (= facing up in three.js).
export function triangulate(outer, holes = []) {
  const all = outer.concat(...holes);
  let tris;
  try {
    tris = THREE.ShapeUtils.triangulateShape(outer.map(p => new THREE.Vector2(p[0], p[1])), holes.map(h => h.map(p => new THREE.Vector2(p[0], p[1]))));
  } catch { return []; }
  return tris.map(([a, b, c]) => {
    const A = all[a], B = all[b], C = all[c];
    const cr = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
    return cr >= 0 ? [a, b, c] : [a, c, b];
  });
}
