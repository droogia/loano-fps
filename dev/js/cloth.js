// Loano FPS - cloth simulation: Verlet particles with distance constraints (structural + shear),
// gravity, aerodynamic wind from the weather (with gusts and turbulence), pinned points that follow
// an anchor object, and optional sphere colliders. Only the cloths near the camera are simulated.
import * as THREE from 'three';
import { WX } from './weather.js';

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _n = new THREE.Vector3();

export class Cloth {
  // nx x ny particles on a w x h sheet (local x to the right, local y downwards from the top edge).
  // opts: { pins: [[i, j], ...] or 'top', anchor: Object3D (pins follow it), wrap: cylinder radius (wraps x),
  //         taper: bottom radius for cylinders, mass, drag, stiffness, colliders: [{ obj, offset, r }] }
  constructor(w, h, nx, ny, material, opts = {}) {
    this.nx = nx; this.ny = ny; this.w = w; this.h = h; this.opts = opts;
    this.anchor = opts.anchor || null;
    const n = nx * ny;
    this.p = new Float32Array(n * 3); this.q = new Float32Array(n * 3);   // current, previous (world)
    this.local = new Float32Array(n * 3);                                  // rest pose in anchor space
    this.pinned = new Uint8Array(n);
    const wrap = opts.wrap || 0;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      let x, y, z;
      if (wrap) {
        const a = i / nx * Math.PI * 2, r = wrap + ((opts.taper ?? wrap) - wrap) * j / (ny - 1);
        x = Math.sin(a) * r; z = Math.cos(a) * r; y = -j / (ny - 1) * h;
      } else { x = i / (nx - 1) * w; y = -j / (ny - 1) * h; z = 0; }
      this.local[k * 3] = x; this.local[k * 3 + 1] = y; this.local[k * 3 + 2] = z;
    }
    const pins = opts.pins === 'top' || !opts.pins ? [...Array(nx).keys()].map(i => [i, 0]) : opts.pins;
    for (const [i, j] of pins) this.pinned[j * nx + i] = 1;
    // constraints
    const C = [];
    const add = (a, b) => { const d = Math.hypot(this.local[a * 3] - this.local[b * 3], this.local[a * 3 + 1] - this.local[b * 3 + 1], this.local[a * 3 + 2] - this.local[b * 3 + 2]); C.push(a, b, d); };
    const W = wrap ? nx : nx - 1;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i, r = j * nx + ((i + 1) % nx);
      if (i < W) add(k, r);
      if (j < ny - 1) add(k, k + nx);
      if (j < ny - 1 && i < W) { add(k, r + nx); add(r, k + nx); }            // shear
    }
    this.C = new Float32Array(C);
    // geometry (world space)
    const g = new THREE.BufferGeometry();
    const cols = wrap ? nx + 1 : nx;                          // duplicate the seam for the texture
    this.cols = cols;
    const pos = new Float32Array(cols * ny * 3), uv = new Float32Array(cols * ny * 2), idx = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < cols; i++) { const k = j * cols + i; uv[k * 2] = i / (cols - 1); uv[k * 2 + 1] = 1 - j / (ny - 1); }
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < cols - 1; i++) {
      const a = j * cols + i, b = a + 1, c = a + cols, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.frustumCulled = false; this.mesh.castShadow = true; this.mesh.receiveShadow = true;
    this.mesh.matrixAutoUpdate = false;
    this.seed = Math.random() * 100;
    this.reset();
  }
  pinWorld(k, out) {
    out.set(this.local[k * 3], this.local[k * 3 + 1], this.local[k * 3 + 2]);
    if (this.anchor) this.anchor.localToWorld(out);
    return out;
  }
  reset() {
    if (this.anchor) this.anchor.updateMatrixWorld(true);
    for (let k = 0; k < this.nx * this.ny; k++) {
      this.pinWorld(k, _v);
      this.p[k * 3] = this.q[k * 3] = _v.x; this.p[k * 3 + 1] = this.q[k * 3 + 1] = _v.y; this.p[k * 3 + 2] = this.q[k * 3 + 2] = _v.z;
    }
    this.writeMesh();
  }
  get center() { const k = (this.ny >> 1) * this.nx + (this.nx >> 1); return _w.set(this.p[k * 3], this.p[k * 3 + 1], this.p[k * 3 + 2]); }

  step(dt, t) {
    const { nx, ny, p, q, C } = this, o = this.opts;
    const n = nx * ny;
    if (this.anchor && o.moving) this.anchor.updateMatrixWorld(true);
    const wind = WX.uWind.value, drag = o.drag ?? 1, damp = 0.985;
    const gx = 0, gy = -9.8, gz = 0;
    // normals for the aerodynamic force (per particle, from the grid)
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (this.pinned[k]) {
        this.pinWorld(k, _v);
        p[k * 3] = q[k * 3] = _v.x; p[k * 3 + 1] = q[k * 3 + 1] = _v.y; p[k * 3 + 2] = q[k * 3 + 2] = _v.z;
        continue;
      }
      const iL = o.wrap ? (i + nx - 1) % nx : Math.max(0, i - 1), iR = o.wrap ? (i + 1) % nx : Math.min(nx - 1, i + 1);
      const jU = Math.max(0, j - 1), jD = Math.min(ny - 1, j + 1);
      const a = (j * nx + iR) * 3, b = (j * nx + iL) * 3, c = (jD * nx + i) * 3, d = (jU * nx + i) * 3;
      const ux = p[a] - p[b], uy = p[a + 1] - p[b + 1], uz = p[a + 2] - p[b + 2];
      const vx = p[c] - p[d], vy = p[c + 1] - p[d + 1], vz = p[c + 2] - p[d + 2];
      _n.set(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx).normalize();
      const x = p[k * 3], y = p[k * 3 + 1], z = p[k * 3 + 2];
      // wind with gusts and turbulence that travel across the cloth
      const turb = 0.6 + 0.8 * Math.sin(t * 2.3 + x * 0.9 + this.seed) * Math.sin(t * 1.7 + z * 1.1 + y * 0.7);
      const wx = wind.x * turb, wz = wind.y * turb, wy = wind.z * 0.15 * Math.sin(t * 3.1 + i + this.seed);
      const vxv = (x - q[k * 3]) / dt, vyv = (y - q[k * 3 + 1]) / dt, vzv = (z - q[k * 3 + 2]) / dt;
      const rx = wx - vxv, ry = wy - vyv, rz = wz - vzv;
      const f = (_n.x * rx + _n.y * ry + _n.z * rz) * 0.9 * drag;
      const ax = gx + _n.x * f + rx * 0.08, ay = gy + _n.y * f + ry * 0.08, az = gz + _n.z * f + rz * 0.08;
      const nxp = x + (x - q[k * 3]) * damp + ax * dt * dt;
      const nyp = y + (y - q[k * 3 + 1]) * damp + ay * dt * dt;
      const nzp = z + (z - q[k * 3 + 2]) * damp + az * dt * dt;
      q[k * 3] = x; q[k * 3 + 1] = y; q[k * 3 + 2] = z;
      p[k * 3] = nxp; p[k * 3 + 1] = nyp; p[k * 3 + 2] = nzp;
    }
    // constraints
    const iters = o.iters || 4;
    for (let it = 0; it < iters; it++) {
      for (let c = 0; c < C.length; c += 3) {
        const a = C[c] * 3, b = C[c + 1] * 3, L = C[c + 2];
        const dx = p[b] - p[a], dy = p[b + 1] - p[a + 1], dz = p[b + 2] - p[a + 2];
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
        const diff = (d - L) / d;
        const pa = this.pinned[C[c]], pb = this.pinned[C[c + 1]];
        if (pa && pb) continue;
        const wa = pa ? 0 : pb ? 1 : 0.5, wb = pb ? 0 : pa ? 1 : 0.5;
        p[a] += dx * diff * wa; p[a + 1] += dy * diff * wa; p[a + 2] += dz * diff * wa;
        p[b] -= dx * diff * wb; p[b + 1] -= dy * diff * wb; p[b + 2] -= dz * diff * wb;
      }
      if (o.colliders) for (const col of o.colliders) {
        _v.copy(col.offset); col.obj.localToWorld(_v);
        const r = col.r;
        for (let k = 0; k < n; k++) {
          if (this.pinned[k]) continue;
          const dx = p[k * 3] - _v.x, dy = p[k * 3 + 1] - _v.y, dz = p[k * 3 + 2] - _v.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (d < r && d > 1e-5) { const s = r / d; p[k * 3] = _v.x + dx * s; p[k * 3 + 1] = _v.y + dy * s; p[k * 3 + 2] = _v.z + dz * s; }
        }
      }
      if (o.floor !== undefined) for (let k = 0; k < n; k++) if (p[k * 3 + 1] < o.floor) p[k * 3 + 1] = o.floor;
    }
  }
  writeMesh() {
    const pos = this.mesh.geometry.attributes.position.array, { nx, ny, cols, p } = this;
    for (let j = 0; j < ny; j++) for (let i = 0; i < cols; i++) {
      const k = j * nx + (i % nx), m = (j * cols + i) * 3;
      pos[m] = p[k * 3]; pos[m + 1] = p[k * 3 + 1]; pos[m + 2] = p[k * 3 + 2];
    }
    this.mesh.geometry.attributes.position.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
  }
}

// keeps the cloths, simulates the nearest ones at a fixed 60 Hz
export class ClothSystem {
  constructor(scene, max = 40) { this.scene = scene; this.max = max; this.list = []; this.active = []; this.sortT = 0; this.acc = 0; this.t = 0; }
  add(c) { this.list.push(c); this.scene.add(c.mesh); return c; }
  remove(c) { const i = this.list.indexOf(c); if (i >= 0) this.list.splice(i, 1); this.active = this.active.filter(x => x !== c); this.scene.remove(c.mesh); c.mesh.geometry.dispose(); }
  update(dt, cam) {
    this.sortT -= dt;
    if (this.sortT <= 0) {
      this.sortT = 0.4;
      const cp = cam.position;
      const near = [];
      for (const c of this.list) { const d = c.center.distanceToSquared(cp); if (d < 90 * 90 || c.opts.always) near.push([d - (c.opts.always ? 1e9 : 0), c]); }
      near.sort((a, b) => a[0] - b[0]);
      this.active = near.slice(0, this.max).map(x => x[1]);
    }
    this.acc = Math.min(this.acc + dt, 1 / 30);
    const h = 1 / 60;
    while (this.acc >= h) {
      this.t += h;
      for (const c of this.active) c.step(h, this.t);
      this.acc -= h;
    }
    for (const c of this.active) c.writeMesh();
  }
}
