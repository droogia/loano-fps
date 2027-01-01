// Loano FPS - terrain: heightfield (DEM + coastline), road/building cut-and-fill, landcover, mesh
import * as THREE from 'three';
import { wetify } from './weather.js';
import { AREA, unproject, pointInPoly, polyBounds, distToSeg, buildLandPolygons } from './geo.js';
import { TERRAIN_MARGIN } from './config.js';

export class Terrain {
  constructor(cell) {
    this.c = cell;
    this.x0 = AREA.xmin - TERRAIN_MARGIN; this.y0 = AREA.ymin - TERRAIN_MARGIN;
    this.x1 = AREA.xmax + TERRAIN_MARGIN; this.y1 = AREA.ymax + TERRAIN_MARGIN;
    this.nx = Math.ceil((this.x1 - this.x0) / cell) + 1;
    this.ny = Math.ceil((this.y1 - this.y0) / cell) + 1;
    this.x1 = this.x0 + (this.nx - 1) * cell; this.y1 = this.y0 + (this.ny - 1) * cell;
    const n = this.nx * this.ny;
    this.land = new Uint8Array(n);
    this.base = new Float32Array(n);   // natural terrain
    this.h = new Float32Array(n);      // after cut & fill
    this.wgt = new Float32Array(n);    // stamp weight
    this.tgt = new Float32Array(n);    // stamp target height
    this.distSea = new Float32Array(n); // metres from the shore (+ on land, - in the sea)
  }
  idx(i, j) { return j * this.nx + i; }
  gx(i) { return this.x0 + i * this.c; }
  gy(j) { return this.y0 + j * this.c; }

  // ---------------------------------------------------------- land mask + heights
  buildBase(dem, coastChains, status) {
    const { nx, ny, c } = this;
    status('Tracing the coastline…');
    const { polys, segCount } = buildLandPolygons(coastChains, AREA);
    // DEM land for everything, then the OSM coastline inside the map area
    const demG = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const [lat, lon] = unproject(this.gx(i), this.gy(j));
      demG[this.idx(i, j)] = dem ? dem(lat, lon) : 2;
    }
    const cv = document.createElement('canvas'); cv.width = nx; cv.height = ny;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    const useCoast = segCount > 0 || polys.length > 0;
    if (useCoast) {
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, nx, ny);
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      for (const p of polys) {
        p.forEach(([x, y], k) => { const X = (x - this.x0) / c, Y = (y - this.y0) / c; k ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y); });
        ctx.closePath();
      }
      ctx.fill('nonzero');
    }
    const px = ctx.getImageData(0, 0, nx, ny).data;
    const inArea = (x, y) => x >= AREA.xmin && x <= AREA.xmax && y >= AREA.ymin && y <= AREA.ymax;
    let agree = 0, total = 0;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = this.idx(i, j);
      const demLand = demG[k] > 0.8;
      if (useCoast && inArea(this.gx(i), this.gy(j))) {
        const l = px[k * 4] > 127;
        this.land[k] = l ? 1 : 0;
        if (dem) { total++; if (l === demLand) agree++; }
      } else this.land[k] = dem ? (demLand ? 1 : 0) : 1;
    }
    // if the coastline came out inverted, flip it (sanity check against the DEM)
    if (dem && total > 100 && agree / total < 0.4) {
      console.warn('coastline inverted, flipping');
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++)
        if (inArea(this.gx(i), this.gy(j))) { const k = this.idx(i, j); this.land[k] ^= 1; }
    }
    // distance to the shore (chamfer, metres)
    const dL = chamfer(this.land, nx, ny, 1), dS = chamfer(this.land, nx, ny, 0);
    for (let k = 0; k < nx * ny; k++) this.distSea[k] = this.land[k] ? dL[k] * c : -dS[k] * c;
    // smooth DEM on land
    let sm = demG;
    for (let p = 0; p < 3; p++) sm = blur(sm, nx, ny);
    for (let k = 0; k < nx * ny; k++) {
      const d = this.distSea[k];
      if (this.land[k]) {
        const shore = 0.35 + d * 0.02;
        const t = smooth(25, 140, d);
        this.base[k] = shore * (1 - t) + Math.max(shore, sm[k]) * t;
      } else {
        this.base[k] = -Math.min(30, 0.6 + (-d) * 0.035) + Math.min(0, sm[k] + 2) * 0.0;
      }
    }
    this.h.set(this.base);
    this.landPolys = polys;
  }

  // bilinear on natural terrain (for road profiles)
  baseAt(x, y) { return bilin(this.base, this, x, y); }
  distSeaAt(x, y) { return bilin(this.distSea, this, x, y); }
  // exact height of the rendered mesh (matches the triangulation)
  heightAt(x, y) {
    const fx = (x - this.x0) / this.c, fy = (y - this.y0) / this.c;
    const i = Math.max(0, Math.min(this.nx - 2, Math.floor(fx))), j = Math.max(0, Math.min(this.ny - 2, Math.floor(fy)));
    const ax = Math.min(1, Math.max(0, fx - i)), ay = Math.min(1, Math.max(0, fy - j));
    const k = this.idx(i, j), h = this.h, nx = this.nx;
    const h00 = h[k], h10 = h[k + 1], h01 = h[k + nx], h11 = h[k + nx + 1];
    return ax >= ay ? h00 + (h10 - h00) * ax + (h11 - h10) * ay : h00 + (h11 - h01) * ax + (h01 - h00) * ay;
  }

  // ---------------------------------------------------------- cut & fill
  // Road segment a->b with heights ha, hb and half width hw. Terrain becomes level with the road
  // under it and blends back to the natural slope through an embankment.
  stampSegment(ax, ay, ha, bx, by, hb, hw, prio = 1) {
    const c = this.c, core = hw + 1.6 * c;
    const R = core + 26;
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - R - this.x0) / c)), i1 = Math.min(this.nx - 1, Math.ceil((Math.max(ax, bx) + R - this.x0) / c));
    const j0 = Math.max(0, Math.floor((Math.min(ay, by) - R - this.y0) / c)), j1 = Math.min(this.ny - 1, Math.ceil((Math.max(ay, by) + R - this.y0) / c));
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = this.gx(i), y = this.gy(j);
      let t = ((x - ax) * dx + (y - ay) * dy) / L2; t = t < 0 ? 0 : t > 1 ? 1 : t;
      const px = ax + dx * t - x, py = ay + dy * t - y;
      const d = Math.sqrt(px * px + py * py);
      const k = this.idx(i, j);
      const hr = ha + (hb - ha) * t;
      const dz = Math.abs(this.base[k] - hr);
      const r = core + Math.min(26, 2 + dz * 1.6);   // ~1:1.6 embankment
      if (d >= r) continue;
      const w = d <= core ? 1 + prio * 0.01 : 1 - smooth(core, r, d);
      if (w > this.wgt[k]) { this.wgt[k] = w; this.tgt[k] = d <= core ? hr - 0.15 : hr; }
    }
  }
  // Building pad: flat terrace under the footprint.
  stampPad(poly, hp) {
    const c = this.c, blend = 6;
    const [a, b, cc, d] = polyBounds(poly);
    const i0 = Math.max(0, Math.floor((a - blend - this.x0) / c)), i1 = Math.min(this.nx - 1, Math.ceil((cc + blend - this.x0) / c));
    const j0 = Math.max(0, Math.floor((b - blend - this.y0) / c)), j1 = Math.min(this.ny - 1, Math.ceil((d + blend - this.y0) / c));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = this.gx(i), y = this.gy(j), k = this.idx(i, j);
      let dist = 0;
      if (!pointInPoly(x, y, poly)) {
        dist = Infinity;
        for (let m = 0, n = poly.length - 1; m < poly.length; n = m++)
          dist = Math.min(dist, distToSeg(x, y, poly[n][0], poly[n][1], poly[m][0], poly[m][1]));
      }
      const w = dist <= c ? 0.999 : 1 - smooth(c, c + blend, dist);
      if (w > this.wgt[k]) { this.wgt[k] = w; this.tgt[k] = hp; }
    }
  }
  // Guarantee: no terrain vertex that can shape a triangle under the road strip stays above the
  // road surface. Only lowers terrain (min), so it is safe for bridges and overlapping roads.
  carveSegment(ax, ay, ha, bx, by, hb, hw, below = 0.15, reach = 1.45) {
    const c = this.c, R = hw + reach * c;
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - R - this.x0) / c)), i1 = Math.min(this.nx - 1, Math.ceil((Math.max(ax, bx) + R - this.x0) / c));
    const j0 = Math.max(0, Math.floor((Math.min(ay, by) - R - this.y0) / c)), j1 = Math.min(this.ny - 1, Math.ceil((Math.max(ay, by) + R - this.y0) / c));
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = this.gx(i), y = this.gy(j);
      let t = ((x - ax) * dx + (y - ay) * dy) / L2; t = t < 0 ? 0 : t > 1 ? 1 : t;
      const px = ax + dx * t - x, py = ay + dy * t - y;
      if (px * px + py * py > R * R) continue;
      const k = this.idx(i, j), lim = ha + (hb - ha) * t - below;
      if (this.h[k] > lim) this.h[k] = lim;
    }
  }
  applyStamps() {
    for (let k = 0; k < this.h.length; k++) {
      const w = Math.min(1, this.wgt[k]);
      this.h[k] = w > 0 ? this.base[k] * (1 - w) + this.tgt[k] * w : this.base[k];
    }
  }

  // ---------------------------------------------------------- landcover (splat) map
  // r = sand, g = grass, b = paving, remainder = forest/scrub/rock
  buildSplat(areas, size = 2048) {
    const W = this.x1 - this.x0, H = this.y1 - this.y0;
    const cv = document.createElement('canvas'); cv.width = size; cv.height = size;
    const ctx = cv.getContext('2d');
    // canvas row 0 = north (three.js z minimum)
    const tx = x => (x - this.x0) / W * size, ty = y => (this.y1 - y) / H * size;
    ctx.fillStyle = 'rgb(0,90,0)'; ctx.fillRect(0, 0, size, size);                    // hills: scrub & some grass
    const fill = (a, col) => {
      ctx.fillStyle = col; ctx.beginPath();
      const ring = (p) => p.forEach(([x, y], k) => k ? ctx.lineTo(tx(x), ty(y)) : ctx.moveTo(tx(x), ty(y)));
      ring(a.outer); ctx.closePath();
      for (const h of a.holes) { ring(h); ctx.closePath(); }
      ctx.fill('evenodd');
    };
    const cls = (t) => {
      if (t.building) return null;
      if (t.natural === 'beach' || t.natural === 'sand' || t.leisure === 'beach_resort') return 'sand';
      if (t.landuse === 'forest' || t.natural === 'wood' || t.natural === 'scrub' || t.natural === 'heath') return 'forest';
      if (/^(park|garden|pitch|playground|golf_course|recreation_ground|common|dog_park)$/.test(t.leisure || '')) return 'park';
      if (/^(grass|meadow|village_green|recreation_ground|cemetery|allotments|orchard|vineyard|farmland|farmyard|greenfield|plant_nursery)$/.test(t.landuse || '') || t.natural === 'grassland') return 'grass';
      if (/^(parking|school|marketplace|place_of_worship)$/.test(t.amenity || '') || t.place === 'square' || t['area:highway'] || (t.highway && t.area === 'yes') || /pier|breakwater|quay/.test(t.man_made || '')) return 'plaza';
      if (/^(residential|commercial|retail|industrial|railway|construction|garages|brownfield|religious|education)$/.test(t.landuse || '') || t.leisure === 'marina') return 'urban';
      return null;
    };
    const order = ['forest', 'grass', 'urban', 'park', 'plaza', 'sand'];
    const col = { forest: 'rgb(0,30,0)', grass: 'rgb(0,230,0)', urban: 'rgb(10,80,165)', park: 'rgb(0,240,10)', plaza: 'rgb(0,0,255)', sand: 'rgb(255,0,0)' };
    const by = {}; for (const o of order) by[o] = [];
    for (const a of areas) { const k = cls(a.tags); if (k) by[k].push(a); }
    for (const o of order) for (const a of by[o]) fill(a, col[o]);
    // sea bed = sand, plus a sand strip along the waterline
    const id = ctx.getImageData(0, 0, size, size);
    const d = id.data;
    for (let py = 0; py < size; py++) for (let px = 0; px < size; px++) {
      const x = this.x0 + (px + 0.5) / size * W, y = this.y1 - (py + 0.5) / size * H;
      const ds = this.distSeaAt(x, y);
      const k = (py * size + px) * 4;
      if (ds < 6) { d[k] = 255; d[k + 1] = 0; d[k + 2] = 0; }
      else if (ds < 10) { const t = (ds - 6) / 4; d[k] = d[k] * t + 255 * (1 - t); d[k + 1] *= t; d[k + 2] *= t; }
    }
    ctx.putImageData(id, 0, 0);
    const out = document.createElement('canvas'); out.width = size; out.height = size;
    const o = out.getContext('2d');
    o.filter = 'blur(1.2px)'; o.drawImage(cv, 0, 0);
    this.splatCanvas = out;
    this.splatData = o.getImageData(0, 0, size, size).data; this.splatSize = size;
    const tex = new THREE.CanvasTexture(out);
    tex.flipY = false; tex.colorSpace = THREE.NoColorSpace; tex.anisotropy = 8;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    return tex;
  }

  // landcover at a point: [sand, grass, paving] 0..255 (the rest is woodland / scrub)
  coverAt(x, y) {
    const S = this.splatSize, W = this.x1 - this.x0, H = this.y1 - this.y0;
    const px = Math.max(0, Math.min(S - 1, Math.floor((x - this.x0) / W * S))), py = Math.max(0, Math.min(S - 1, Math.floor((this.y1 - y) / H * S)));
    const k = (py * S + px) * 4, d = this.splatData;
    return [d[k], d[k + 1], d[k + 2]];
  }

  // sea depth texture for the water shader (r = depth/24)
  depthTexture() {
    const { nx, ny } = this;
    const data = new Uint8Array(nx * ny * 4);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = this.idx(i, j), r = (ny - 1 - j) * nx + i;     // row 0 = north
      const dep = Math.max(0, Math.min(24, -this.h[k]));
      data[r * 4] = dep / 24 * 255; data[r * 4 + 1] = this.land[k] * 255; data[r * 4 + 3] = 255;
    }
    const t = new THREE.DataTexture(data, nx, ny);
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
    return t;
  }

  // ---------------------------------------------------------- mesh
  buildMesh(material) {
    const { nx, ny, c } = this;
    const pos = new Float32Array(nx * ny * 3);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = this.idx(i, j);
      pos[k * 3] = this.gx(i); pos[k * 3 + 1] = this.h[k]; pos[k * 3 + 2] = -this.gy(j);
    }
    const idx = new Uint32Array((nx - 1) * (ny - 1) * 6);
    let n = 0;
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const a = this.idx(i, j), b = a + 1, cc = a + nx + 1, d = a + nx;
      idx[n++] = a; idx[n++] = b; idx[n++] = cc;
      idx[n++] = a; idx[n++] = cc; idx[n++] = d;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, material);
    m.receiveShadow = true;
    m.name = 'terrain';
    return m;
  }

  extentUniform() {
    // x0, z0 (north edge), width, depth in three.js coordinates
    return new THREE.Vector4(this.x0, -this.y1, this.x1 - this.x0, this.y1 - this.y0);
  }
}

// ---------------------------------------------------------- terrain material
// Splat-mapped photo textures (sand, grass, town paving, hillside, rock on steep slopes),
// each at its real-world scale, with anti-tiling and normal maps.
export function terrainMaterial(T, splat, ext, S) {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
  const f = (v) => v.toFixed(3);
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, {
      splatMap: { value: splat }, ext: { value: ext },
      tSand: { value: T.sand }, tGrass: { value: T.grass }, tPave: { value: T.sidewalk }, tForest: { value: T.forest }, tRock: { value: T.rock },
      nSand: { value: T.sandN }, nGrass: { value: T.grassN }, nPave: { value: T.sidewalkN }, nForest: { value: T.forestN }, nRock: { value: T.rockN },
    });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos; varying float vUp;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWPos = (modelMatrix * vec4(transformed,1.0)).xyz; vUp = normal.y;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vWPos; varying float vUp;
uniform sampler2D splatMap, tSand, tGrass, tPave, tForest, tRock, nSand, nGrass, nPave, nForest, nRock; uniform vec4 ext;
vec3 tri(sampler2D t, vec2 p, float s){ return mix(texture2D(t, p/s).rgb, texture2D(t, p/(s*3.7)+0.31).rgb, 0.3); }
vec2 trn(sampler2D t, vec2 p, float s){ return texture2D(t, p/s).xy * 2.0 - 1.0; }
vec4 W; float wR;`)
      .replace('#include <map_fragment>', `
vec2 suv = (vWPos.xz - ext.xy) / ext.zw;
vec4 sp = texture2D(splatMap, suv);
W = vec4(sp.r, sp.g, sp.b, max(0.0, 1.0 - sp.r - sp.g - sp.b));
float steep = smoothstep(0.86, 0.6, vUp);
wR = steep * (1.0 - W.x * 0.8);
W *= 1.0 - wR;
float tot = max(0.001, W.x + W.y + W.z + W.w + wR);
W /= tot; wR /= tot;
float under = smoothstep(0.3, -1.5, vWPos.y);
vec3 cS = tri(tSand, vWPos.xz, ${f(S.sand)}), cG = tri(tGrass, vWPos.xz, ${f(S.grass)}) * vec3(0.78, 0.96, 0.7), cP = tri(tPave, vWPos.xz, ${f(S.sidewalk)});
vec3 cF = tri(tForest, vWPos.xz, ${f(S.forest)}) * vec3(0.56, 0.74, 0.5), cR = tri(tRock, vWPos.xz, ${f(S.rock)});
// height-based blending: surfaces meet with crisp, natural borders instead of a muddy mix
vec3 L3 = vec3(0.333);
float hS = W.x + dot(cS, L3) * 0.5, hG = W.y + dot(cG, L3) * 0.5, hP = W.z + dot(cP, L3) * 0.5, hF = W.w + dot(cF, L3) * 0.5, hR = wR + dot(cR, L3) * 0.5;
float hm = max(max(max(hS, hG), max(hP, hF)), hR) - 0.12;
W = max(vec4(hS, hG, hP, hF) - hm, 0.0) * step(0.001, vec4(W)); wR = max(hR - hm, 0.0) * step(0.001, wR);
float t2 = max(0.0001, W.x + W.y + W.z + W.w + wR); W /= t2; wR /= t2;
vec3 c = cS * W.x + cG * W.y + cP * W.z + cF * W.w + cR * wR;
float macro = texture2D(tForest, vWPos.xz / 410.0).g;
c *= 0.88 + 0.28 * macro;
c = mix(c, c * vec3(0.6, 0.75, 0.8), under);
diffuseColor.rgb *= c;`)
      .replace('#include <normal_fragment_maps>', `
vec2 tn = trn(nSand, vWPos.xz, ${f(S.sand)}) * W.x + trn(nGrass, vWPos.xz, ${f(S.grass)}) * W.y + trn(nPave, vWPos.xz, ${f(S.sidewalk)}) * W.z
        + trn(nForest, vWPos.xz, ${f(S.forest)}) * W.w + trn(nRock, vWPos.xz, ${f(S.rock)}) * wR;
float fade = 1.0 - smoothstep(30.0, 140.0, length(vViewPosition));
vec3 wpert = vec3(tn.x, 0.0, -tn.y) * 0.7 * fade;
normal = normalize(normal + (viewMatrix * vec4(wpert, 0.0)).xyz);`);
  };
  // rain: paving and rock get shiny and hold puddles, grass and sand only darken
  wetify(m, 1, { encode: true, kFn: '(W.x * 0.06 + W.y * 0.14 + W.z * 0.9 + W.w * 0.1 + wR * 0.45)' });
  return m;
}

// ---------------------------------------------------------- helpers
function smooth(a, b, x) { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }
function bilin(arr, T, x, y) {
  const fx = (x - T.x0) / T.c, fy = (y - T.y0) / T.c;
  const i = Math.max(0, Math.min(T.nx - 2, Math.floor(fx))), j = Math.max(0, Math.min(T.ny - 2, Math.floor(fy)));
  const ax = Math.min(1, Math.max(0, fx - i)), ay = Math.min(1, Math.max(0, fy - j));
  const k = j * T.nx + i;
  return (arr[k] * (1 - ax) + arr[k + 1] * ax) * (1 - ay) + (arr[k + T.nx] * (1 - ax) + arr[k + T.nx + 1] * ax) * ay;
}
function blur(a, nx, ny) {
  const o = new Float32Array(a.length);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let s = 0, n = 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const ii = i + di, jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
      s += a[jj * nx + ii]; n++;
    }
    o[j * nx + i] = s / n;
  }
  return o;
}
// distance (in cells) from cells where mask == val to the nearest cell where mask != val
function chamfer(mask, nx, ny, val) {
  const INF = 1e9, d = new Float32Array(nx * ny);
  for (let k = 0; k < d.length; k++) d[k] = mask[k] === val ? INF : 0;
  const s2 = Math.SQRT2;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i; if (!d[k]) continue;
    let v = d[k];
    if (i > 0) v = Math.min(v, d[k - 1] + 1);
    if (j > 0) { v = Math.min(v, d[k - nx] + 1); if (i > 0) v = Math.min(v, d[k - nx - 1] + s2); if (i < nx - 1) v = Math.min(v, d[k - nx + 1] + s2); }
    d[k] = v;
  }
  for (let j = ny - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) {
    const k = j * nx + i; if (!d[k]) continue;
    let v = d[k];
    if (i < nx - 1) v = Math.min(v, d[k + 1] + 1);
    if (j < ny - 1) { v = Math.min(v, d[k + nx] + 1); if (i < nx - 1) v = Math.min(v, d[k + nx + 1] + s2); if (i > 0) v = Math.min(v, d[k + nx - 1] + s2); }
    d[k] = v;
  }
  for (let k = 0; k < d.length; k++) if (d[k] >= INF) d[k] = 0; else if (mask[k] === val) d[k] = Math.max(0.5, d[k] - 0.5);
  return d;
}
