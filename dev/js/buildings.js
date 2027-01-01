// Loano FPS - buildings: extruded OSM footprints with Ligurian facades and roofs
import * as THREE from 'three';
import { WX, wetify } from './weather.js';
import { ChunkedBuckets, hash, triangulate } from './util.js';
import { signedArea, centroid } from './geo.js';
import { STOREY, BAY } from './config.js';

// facade variant colours (same order as tools/gen_textures.py) for building:colour matching
const VAR_RGB = [[214, 160, 74], [216, 138, 108], [185, 87, 63], [230, 204, 134], [227, 221, 207], [200, 196, 187], [226, 149, 90], [230, 177, 162]];
const MODERN = [4, 5], OLD = [0, 1, 2, 3, 6, 7];
const NAMED = { white: [240, 240, 240], yellow: [230, 200, 90], orange: [226, 149, 90], red: [185, 87, 63], pink: [230, 170, 160],
  beige: [220, 205, 170], grey: [190, 190, 190], gray: [190, 190, 190], brown: [150, 100, 70], cream: [235, 225, 200] };

function colourVariant(c) {
  if (!c) return -1;
  let rgb = NAMED[c.toLowerCase()];
  if (!rgb && /^#?[0-9a-f]{6}$/i.test(c)) { const s = c.replace('#', ''); rgb = [0, 2, 4].map(i => parseInt(s.slice(i, i + 2), 16)); }
  if (!rgb) return -1;
  let best = 0, bd = Infinity;
  VAR_RGB.forEach((v, i) => { const d = (v[0] - rgb[0]) ** 2 + (v[1] - rgb[1]) ** 2 + (v[2] - rgb[2]) ** 2; if (d < bd) { bd = d; best = i; } });
  return best;
}
const num = (v) => { const f = parseFloat(String(v || '').replace(',', '.')); return isFinite(f) ? f : 0; };

function rectInfo(ring) {
  // simplify nearly collinear vertices, then test for a rectangle
  let p = ring.slice();
  for (let pass = 0; pass < 3; pass++) {
    const q = [];
    for (let i = 0; i < p.length; i++) {
      const a = p[(i - 1 + p.length) % p.length], b = p[i], c = p[(i + 1) % p.length];
      const ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - b[0], vy = c[1] - b[1];
      const cr = Math.abs(ux * vy - uy * vx) / ((Math.hypot(ux, uy) * Math.hypot(vx, vy)) || 1);
      if (cr > 0.17 || Math.hypot(ux, uy) < 0.01) q.push(b);
    }
    p = q;
    if (p.length <= 4) break;
  }
  if (p.length !== 4) return null;
  for (let i = 0; i < 4; i++) {
    const a = p[(i + 3) % 4], b = p[i], c = p[(i + 1) % 4];
    const ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - b[0], vy = c[1] - b[1];
    const cos = (ux * vx + uy * vy) / ((Math.hypot(ux, uy) * Math.hypot(vx, vy)) || 1);
    if (Math.abs(cos) > 0.22) return null;
  }
  const e0 = Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]), e1 = Math.hypot(p[2][0] - p[1][0], p[2][1] - p[1][1]);
  const k = e0 >= e1 ? 0 : 1;                       // long axis starts at p[k]
  const A = p[k], Bp = p[k + 1], C = p[k + 2], D = p[(k + 3) % 4];
  return { A, B: Bp, C, D };
}

// Prepares building records and stamps flat pads into the terrain.
export function prepareBuildings(osm, T) {
  const out = [];
  for (const a of osm.areas) {
    const t = a.tags;
    if (!t.building || t.building === 'no' || t.building === 'roof' || t['building:part']) continue;
    if (t.location === 'underground' || t.layer && num(t.layer) < 0) continue;
    const ring = a.outer;
    const area = signedArea(ring);
    if (area < 6 || ring.length < 3) continue;
    const r = hash(a.id);
    let levels = Math.round(num(t['building:levels']));
    const h = num(t.height);
    const type = t.building;
    if (!levels && h) levels = Math.max(1, Math.round(h / STOREY));
    if (!levels) {
      if (/^(garage|garages|shed|kiosk|hut|cabin|carport|toilets|service|transformer_tower)$/.test(type) || area < 40) levels = 1;
      else if (/^(house|detached|semidetached_house|villa|farm|bungalow)$/.test(type)) levels = 2 + (r > 0.6 ? 1 : 0);
      else if (/^(apartments|hotel|residential)$/.test(type)) levels = 4 + Math.floor(r * 4);
      else if (/^(church|cathedral|chapel)$/.test(type)) levels = 4;
      else if (/^(industrial|warehouse|retail|commercial|supermarket)$/.test(type)) levels = 2;
      else levels = area < 120 ? 2 + Math.floor(r * 2) : 3 + Math.floor(r * 4);
    }
    levels = Math.min(levels, 30);
    let v = colourVariant(t['building:colour']);
    if (v < 0) {
      const modern = levels >= 6 ? r < 0.7 : levels >= 4 ? r < 0.35 : r < 0.08;
      v = modern ? MODERN[Math.floor(hash(a.id + 'v') * 2)] : OLD[Math.floor(hash(a.id + 'v') * 6)];
    }
    const modern = MODERN.includes(v);
    const rect = rectInfo(ring);
    // Loano from above: almost all roofs are terracotta, hipped; flat terraces on sheds, shops,
    // big boxes and some modern blocks
    const rs = t['roof:shape'], rm = t['roof:material'] || '';
    const flatType = /^(industrial|warehouse|retail|commercial|supermarket|garage|garages|parking|school|hospital|sports_hall|sports_centre|service|transformer_tower|kiosk|toilets)$/.test(type);
    let roof;
    if (rs === 'flat' || (!rs && (flatType || area > 2500 || (levels <= 1 && area < 60) || (modern && hash(a.id + 'f') < 0.3)))) roof = 'flat';
    else roof = rect ? 'hip' : 'inset';
    let roofMat = /slate/.test(rm) ? 'roofSlate' : /tile/.test(rm) ? 'roofTiles' : (hash(a.id + 'r') < 0.12 ? 'roofSlate' : 'roofTiles');
    // pad height: mean natural terrain under the footprint
    const c = centroid(ring);
    let s = T.baseAt(c[0], c[1]), n = 1;
    for (const p of ring) { s += T.baseAt(p[0], p[1]); n++; }
    let pad = s / n;
    if (T.distSeaAt(c[0], c[1]) > -5) pad = Math.max(pad, 0.5);
    T.stampPad(ring, pad);
    out.push({ id: a.id, ring, holes: a.holes, levels, v, roof, roofMat, rect, pad, c, area, name: t.name || '' });
  }
  return out;
}

export function buildBuildingMeshes(list, T) {
  const B = new ChunkedBuckets({ walls: { fvar: 1, frow: 2, ftint: 3 } });
  const pitch = Math.tan(24 * Math.PI / 180);
  for (const b of list) {
    const { ring, holes, levels, v, pad, c } = b;
    let bottom = pad;
    for (const p of ring) bottom = Math.min(bottom, T.heightAt(p[0], p[1]));
    bottom -= 0.6;
    const top = pad + levels * STOREY;
    const W = B.get(c[0], c[1], 'walls');
    // per-building variety: layout seed and a plaster tint (lightness and a slight hue shift)
    const seed = hash(b.id + 's');
    const l = 0.86 + 0.26 * hash(b.id + 'l'), hu = hash(b.id + 'h') - 0.5;
    // layout rows are chosen here, per building, as exact integers (a hash in the shader is not
    // stable across pixels and made neighbouring pixels pick different layouts)
    const ex = { fvar: v, frow: [Math.floor(seed * 4) % 4, 4 + Math.floor(hash(b.id + 'g') * 4) % 4],
      ftint: [l * (1 + 0.08 * hu), l * (1 + 0.02 * hu), l * (1 - 0.08 * hu)] };
    let edgeNo = 0;
    const wallRing = (r) => {
      for (let i = 0; i < r.length; i++) {
        const p = r[i], q = r[(i + 1) % r.length];
        const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (L < 0.05) continue;
        const nb = L < 2.2 ? L / BAY : Math.max(1, Math.round(L / BAY));
        // short walls show the plaster between windows; long ones start on either bay of the cell
        const off = L < 2.2 ? 0.5 : (hash(b.id + 'e' + (edgeNo++)) < 0.5 ? 0 : 1);
        const vb = (bottom - pad) / STOREY, vt = levels;
        const a = W.vert(p[0], bottom, -p[1], off, vb, ex);
        const bb = W.vert(q[0], bottom, -q[1], off + nb, vb, ex);
        const cc = W.vert(q[0], top, -q[1], off + nb, vt, ex);
        const d = W.vert(p[0], top, -p[1], off, vt, ex);
        W.quad(a, bb, cc, d);
      }
    };
    wallRing(ring);
    for (const h of holes) wallRing(h);

    if (b.roof === 'hip' && b.rect) addHipRoof(B.get(c[0], c[1], b.roofMat), B.get(c[0], c[1], 'walls'), b, top, pitch);
    else if (b.roof === 'inset' && !holes.length && addInsetRoof(B.get(c[0], c[1], b.roofMat), ring, top, pitch, b.area)) { /* done */ }
    else {
      const R = B.get(c[0], c[1], 'roofFlat');
      const pts = ring.concat(...holes);
      const base = R.n;
      for (const p of pts) R.vert(p[0], top, -p[1], p[0], p[1]);
      for (const t of triangulate(ring, holes)) R.tri(base + t[0], base + t[1], base + t[2]);
      // low parapet so flat roofs read as terraces
      const P = B.get(c[0], c[1], 'roofFlat');
      for (let i = 0; i < ring.length; i++) {
        const p = ring[i], q = ring[(i + 1) % ring.length];
        const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
        const a = P.vert(p[0], top, -p[1], 0, 0), bb = P.vert(q[0], top, -q[1], L, 0);
        const cc = P.vert(q[0], top + 0.9, -q[1], L, 0.9), d = P.vert(p[0], top + 0.9, -p[1], 0, 0.9);
        P.quad(a, bb, cc, d); P.quad(bb, a, d, cc);
      }
    }
  }
  return B;
}

// Hipped roof for any footprint: the eaves ring is offset inwards (a straight-skeleton
// approximation) to a raised ridge ring; the small top that remains is tiled too.
function offsetRing(r, d) {
  const n = r.length, out = [];
  for (let i = 0; i < n; i++) {
    const p = r[(i - 1 + n) % n], c = r[i], q = r[(i + 1) % n];
    let ax = c[0] - p[0], ay = c[1] - p[1], bx = q[0] - c[0], by = q[1] - c[1];
    const la = Math.hypot(ax, ay) || 1, lb = Math.hypot(bx, by) || 1;
    const n1x = -ay / la, n1y = ax / la, n2x = -by / lb, n2y = bx / lb;      // inward (left) normals
    let mx = n1x + n2x, my = n1y + n2y; const ml = Math.hypot(mx, my) || 1; mx /= ml; my /= ml;
    const cos = Math.max(0.35, mx * n2x + my * n2y);
    out.push([c[0] + mx * d / cos, c[1] + my * d / cos]);
  }
  return out;
}
function ringOk(outer, inner, areaMin) {
  const n = outer.length;
  if (signedArea(inner) < areaMin) return false;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const ox = outer[j][0] - outer[i][0], oy = outer[j][1] - outer[i][1];
    const ix = inner[j][0] - inner[i][0], iy = inner[j][1] - inner[i][1];
    if (ox * ix + oy * iy <= 0) return false;                     // an edge flipped: offset too deep
  }
  if (n <= 40) for (let i = 0; i < n; i++) for (let k = i + 2; k < n; k++) {   // self-intersection
    if (i === 0 && k === n - 1) continue;
    const a = inner[i], b = inner[(i + 1) % n], c = inner[k], d = inner[(k + 1) % n];
    const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
    if (o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b)) return false;
  }
  return true;
}
function addInsetRoof(R, ring, top, pitch, area) {
  if (ring.length > 80) return false;
  let per = 0; for (let i = 0; i < ring.length; i++) { const q = ring[(i + 1) % ring.length]; per += Math.hypot(q[0] - ring[i][0], q[1] - ring[i][1]); }
  let d = Math.min(3.6, 2 * area / per * 0.8), inner = null;
  for (let k = 0; k < 4 && !inner; k++, d *= 0.6) {
    const cand = offsetRing(ring, d);
    if (ringOk(ring, cand, area * 0.04)) inner = cand;
  }
  if (!inner || d < 0.6) return false;
  d /= 0.6;
  const ov = 0.4, eaves = offsetRing(ring, -ov);
  const yE = top - ov * pitch, yR = top + d * pitch, sl = Math.sqrt(1 + pitch * pitch);
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    let tx = ring[j][0] - ring[i][0], ty = ring[j][1] - ring[i][1]; const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
    const u = (p) => p[0] * tx + p[1] * ty;
    const a = R.vert(eaves[i][0], yE, -eaves[i][1], u(eaves[i]), 0), b = R.vert(eaves[j][0], yE, -eaves[j][1], u(eaves[j]), 0);
    const c = R.vert(inner[j][0], yR, -inner[j][1], u(inner[j]), (d + ov) * sl), e = R.vert(inner[i][0], yR, -inner[i][1], u(inner[i]), (d + ov) * sl);
    R.quad(a, b, c, e);
  }
  const base = R.n;
  for (const p of inner) R.vert(p[0], yR, -p[1], p[0], p[1]);
  for (const t of triangulate(inner)) R.tri(base + t[0], base + t[1], base + t[2]);
  return true;
}

function addHipRoof(R, Wb, b, top, pitch) {
  const { A, B, C, D } = b.rect;
  const ov = 0.45;                                   // eave overhang
  const ux = B[0] - A[0], uy = B[1] - A[1];
  const L = Math.hypot(ux, uy);
  const ex = ux / L, ey = uy / L;                    // long axis
  const wx = D[0] - A[0], wy = D[1] - A[1];
  const Wd = Math.hypot(wx, wy);
  const nx = wx / Wd, ny = wy / Wd;                  // short axis (A -> D)
  // expanded rectangle corners
  const P = (s, t) => [A[0] + ex * s + nx * t, A[1] + ey * s + ny * t];
  const a = P(-ov, -ov), bq = P(L + ov, -ov), cq = P(L + ov, Wd + ov), d = P(-ov, Wd + ov);
  const W2 = Wd / 2 + ov;
  const rh = top + W2 * pitch;
  const inset = Math.min(W2, (L + 2 * ov) / 2);
  const r1 = P(-ov + inset, Wd / 2), r2 = P(L + ov - inset, Wd / 2);
  const eaveY = top - ov * pitch;
  const sl = Math.sqrt(1 + pitch * pitch);
  const V = (p, y, u, v) => R.vert(p[0], y, -p[1], u, v);
  // UV: u along the eave, v up the slope (4 m tile)
  const face = (p0, p1, q1, q0, dirx, diry, nnx, nny) => {
    const uvOf = (p, isRidge) => [(p[0] * dirx + p[1] * diry), isRidge ? W2 * sl : 0];
    const i0 = V(p0, eaveY, ...uvOf(p0)), i1 = V(p1, eaveY, ...uvOf(p1));
    const j1 = V(q1, rh, ...uvOf(q1, true)), j0 = V(q0, rh, ...uvOf(q0, true));
    return [i0, i1, j1, j0];
  };
  // determine winding by checking that each face normal points up
  const add = (ids) => {
    const p = ids.map(i => [R.pos[i * 3], R.pos[i * 3 + 1], R.pos[i * 3 + 2]]);
    const v1 = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]], v2 = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
    const ny3 = v1[2] * v2[0] - v1[0] * v2[2];
    if (ids.length === 4) { if (ny3 >= 0) R.quad(...ids); else R.quad(ids[0], ids[3], ids[2], ids[1]); }
    else { if (ny3 >= 0) R.tri(...ids); else R.tri(ids[0], ids[2], ids[1]); }
  };
  add(face(a, bq, r2, r1, ex, ey));                  // long side 1
  add(face(cq, d, r1, r2, -ex, -ey));                // long side 2
  // hip ends (triangles)
  const tri = (p0, p1, r, dirx, diry) => {
    const i0 = V(p0, eaveY, (p0[0] * dirx + p0[1] * diry), 0), i1 = V(p1, eaveY, (p1[0] * dirx + p1[1] * diry), 0);
    const k = V(r, rh, (r[0] * dirx + r[1] * diry), W2 * sl);
    add([i0, i1, k]);
  };
  tri(d, a, r1, nx, ny);
  tri(bq, cq, r2, -nx, -ny);
  // soffit under the overhang so the eave has thickness from below
  const s0 = V(a, eaveY - 0.01, 0, 0), s1 = V(d, eaveY - 0.01, 0, 0), s2 = V(cq, eaveY - 0.01, 0, 0), s3 = V(bq, eaveY - 0.01, 0, 0);
  R.quad(s0, s1, s2, s3);
}

// Facade material: one atlas, 8 variants, ground floor + upper floors, sampled with textureGrad
// so the per-cell wrap has no seams.
export function buildingMaterials(T) {
  const walls = new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0 });
  walls.onBeforeCompile = (sh) => {
    sh.uniforms.facadeMap = { value: T.facades };
    sh.uniforms.facadeNR = { value: T.facadesNR };
    sh.uniforms.stuccoN = { value: T.stuccoN };
    sh.uniforms.uNight = WX.uNight; sh.uniforms.uDark = WX.uDark;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float fvar; attribute vec2 frow; attribute vec3 ftint; varying vec2 vFuv, vRow; varying float vFvar; varying vec3 vTint;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvFuv = uv; vFvar = fvar; vRow = frow; vTint = ftint;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2D facadeMap, facadeNR, stuccoN; uniform float uNight, uDark; varying vec2 vFuv, vRow; varying float vFvar; varying vec3 vTint;
mat3 cotFrame(vec3 eye, vec3 N, vec2 uv) {
  vec3 q0 = dFdx(eye), q1 = dFdy(eye); vec2 st0 = dFdx(uv), st1 = dFdy(uv);
  vec3 q1p = cross(q1, N), q0p = cross(N, q0);
  vec3 T = q1p * st0.x + q0p * st1.x, B = q1p * st0.y + q0p * st1.y;
  float det = max(dot(T, T), dot(B, B));
  float sc = det == 0.0 ? 0.0 : inversesqrt(det);
  return mat3(T * sc, B * sc, N);
}`)
      .replace('#include <map_fragment>', `
float fv = floor(vFvar + 0.5);
float storey = vFuv.y;
bool ground = storey < 1.0;
float lv = storey < 0.0 ? 0.02 : fract(storey);
float lu = fract(vFuv.x * 0.5);
// atlas: 8 palettes (columns) x 4 upper-floor layouts + 4 ground-floor layouts (rows), one of each per building
float col = fv;
float row = floor((ground ? vRow.y : vRow.x) + 0.5);
vec2 auv = vec2((col + clamp(lu, 0.003, 0.997)) / 8.0, 1.0 - (row + 1.0) / 8.0 + clamp(lv, 0.005, 0.995) / 8.0);
vec2 g = vFuv * vec2(0.5, 1.0) / 8.0;
vec4 fc = textureGrad(facadeMap, auv, dFdx(g), dFdy(g));
// normal + roughness read one mip level softer: crisp relief edges alias into crawling dots
vec3 fnr = textureGrad(facadeNR, auv, dFdx(g) * 2.0, dFdy(g) * 2.0).rgb;
diffuseColor *= fc;
diffuseColor.rgb *= vTint;                                 // per-building tint (whole facade, no mask)
`)
      .replace('#include <roughnessmap_fragment>', `
// specular anti-aliasing: the further away (more texels per pixel), the rougher
float texPerPx = length(fwidth(vFuv));
float roughnessFactor = max(mix(0.2, 1.0, fnr.b), smoothstep(0.004, 0.04, texPerPx));`)
      .replace('#include <normal_fragment_maps>', `
vec3 mapN = vec3(fnr.rg * 2.0 - 1.0, 0.0);
// relief fades out with distance, before it can alias into a crawling pattern
float nfade = 1.0 - smoothstep(0.006, 0.03, texPerPx);
mapN.xy *= nfade;
vec2 det = texture2D(stuccoN, vFuv * vec2(${BAY / 1.8}, ${STOREY / 1.8})).xy * 2.0 - 1.0;
float plasterMask = smoothstep(0.75, 0.9, fnr.b);          // rough = plaster
mapN.xy += det * 0.35 * plasterMask * (1.0 - smoothstep(0.003, 0.012, texPerPx));
mapN.z = sqrt(max(0.0, 1.0 - dot(mapN.xy, mapN.xy)));
normal = normalize(cotFrame(-vViewPosition, normal, vFuv) * mapN);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
// emissive windows: glass (the smooth part of the atlas) lights up at night and in storms,
// one random decision per window cell (integer cell + per-building constants: stable on screen)
{
  float glassM = smoothstep(0.24, 0.1, fnr.b);
  vec2 cell = floor(vFuv);
  float bid = dot(vTint, vec3(17.31, 41.97, 73.13)) + vRow.x * 3.71 + fv * 1.37;
  float hh = fract(sin(dot(cell, vec2(12.9898, 78.233)) + bid * 9.17) * 43758.5453);
  float on = max(uNight, uDark * 0.6);
  float litF = clamp(0.04 + 0.42 * uNight + 0.2 * uDark, 0.0, 0.6) * (ground ? 1.6 : 1.0);
  float lit = step(hh, litF) * step(0.0, vFuv.y);
  vec3 lc = mix(vec3(1.0, 0.68, 0.38), vec3(0.7, 0.82, 1.0), step(0.86, fract(hh * 7.13)));
  totalEmissiveRadiance += lc * glassM * lit * (0.5 + 0.9 * fract(hh * 3.1)) * 1.8 * on;
}`);
  };
  wetify(walls, 0.25);
  const std = (map, normalMap, rough = 0.85) => new THREE.MeshStandardMaterial({ map, normalMap: normalMap || null, roughness: rough, metalness: 0, side: THREE.DoubleSide });
  return { walls, roofTiles: wetify(std(T.roofTiles, T.roofTilesN, 0.8), 0.6), roofSlate: wetify(std(T.roofSlate, T.roofSlateN, 0.7), 0.7), roofFlat: wetify(std(T.roofFlat, T.roofFlatN, 0.95), 0.6, { encode: true }) };
}

// edges for player collision
export function collisionEdges(list) {
  const edges = [];
  for (const b of list) {
    for (const r of [b.ring, ...b.holes])
      for (let i = 0; i < r.length; i++) {
        const p = r[i], q = r[(i + 1) % r.length];
        edges.push([p[0], p[1], q[0], q[1], b.pad + b.levels * STOREY]);
      }
  }
  return edges;
}
