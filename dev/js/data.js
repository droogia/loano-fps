// Loano FPS - data loading: OSM (local file / IndexedDB cache / Overpass) and elevation tiles
import { project } from './geo.js';
import { BBOX, OVERPASS_MIRRORS, overpassQuery, poiQuery, DEM_URL, DEM_ZOOM, ROOT } from './config.js';

const DB = 'loano-fps', STORE = 'cache', KEY = 'osm-' + [BBOX.s, BBOX.w, BBOX.n, BBOX.e].join(',');

function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function idbGet(k) {
  try {
    const db = await idb();
    return await new Promise((res) => {
      const q = db.transaction(STORE).objectStore(STORE).get(k);
      q.onsuccess = () => res(q.result); q.onerror = () => res(null);
    });
  } catch { return null; }
}
async function idbSet(k, v) {
  try {
    const db = await idb();
    await new Promise((res) => {
      const t = db.transaction(STORE, 'readwrite');
      t.objectStore(STORE).put(v, k); t.oncomplete = res; t.onerror = res;
    });
  } catch { /* storage unavailable: fine */ }
}
export async function clearCache() {
  try { const db = await idb(); db.transaction(STORE, 'readwrite').objectStore(STORE).delete(KEY); } catch { }
}

let rawOSM = null;
export let demSource = 'flat';
export const getRawOSM = () => rawOSM;

// status(msg) reports progress. Order: ?mock -> data/loano-osm.json -> cache -> Overpass mirrors.
export async function loadOSM(status) {
  const params = new URLSearchParams(location.search);
  if (params.has('mock')) {
    status('Loading test map…');
    rawOSM = await (await fetch(ROOT + 'data/mock-osm.json')).json();
    return { json: rawOSM, source: 'mock data' };
  }
  try {
    status('Looking for bundled map data…');
    const r = await fetch(ROOT + 'data/loano-osm.json', { cache: 'no-cache' });
    if (r.ok) { rawOSM = await r.json(); return { json: rawOSM, source: 'bundled file' }; }
  } catch { }
  if (!params.has('refresh')) {
    status('Looking for cached map data…');
    const c = await idbGet(KEY);
    if (c && c.elements) { rawOSM = c; return { json: c, source: 'browser cache' }; }
  }
  const q = overpassQuery(BBOX);
  let lastErr = null;
  for (const url of OVERPASS_MIRRORS) {
    const host = new URL(url).host;
    try {
      status(`Downloading OpenStreetMap data from ${host}… (first run only, can take a minute)`);
      const ctl = new AbortController();
      const to = setTimeout(() => ctl.abort(), 150000);
      const r = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(q), signal: ctl.signal,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
      clearTimeout(to);
      if (!r.ok) throw new Error(host + ' HTTP ' + r.status);
      const j = await r.json();
      if (!j.elements || j.elements.length < 100) throw new Error(host + ' returned too little data');
      rawOSM = j;
      idbSet(KEY, j);
      return { json: j, source: host };
    } catch (e) { lastErr = e; console.warn('Overpass failed', url, e); }
  }
  throw new Error('Could not download the map from any Overpass server (' + (lastErr && lastErr.message) + ')');
}

// ---------------------------------------------------------------- shops, bars, hotels (optional)
let rawPOI = null;
export const getRawPOI = () => rawPOI;
const POI_KEY = 'poi-' + [BBOX.s, BBOX.w, BBOX.n, BBOX.e].join(',');
export async function loadPOI(status) {
  if (new URLSearchParams(location.search).has('mock')) return [];
  try {
    const r = await fetch(ROOT + 'data/loano-poi.json', { cache: 'no-cache' });
    if (r.ok) { rawPOI = await r.json(); return rawPOI.elements || []; }
  } catch { }
  const c = await idbGet(POI_KEY);
  if (c && c.elements) { rawPOI = c; return c.elements; }
  for (const url of OVERPASS_MIRRORS) {
    try {
      status && status('Downloading shops, bars and hotels…');
      const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 60000);
      const r = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(poiQuery(BBOX)), signal: ctl.signal,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
      clearTimeout(to);
      if (!r.ok) continue;
      const j = await r.json();
      if (!j.elements) continue;
      rawPOI = j; idbSet(POI_KEY, j);
      return j.elements;
    } catch (e) { console.warn('POI download failed', url, e); }
  }
  return [];
}

// ---------------------------------------------------------------- elevation (AWS terrain tiles, terrarium)
const lon2tile = (lon, z) => (lon + 180) / 360 * 2 ** z;
const lat2tile = (lat, z) => (1 - Math.log(Math.tan(lat * Math.PI / 180) + 1 / Math.cos(lat * Math.PI / 180)) / Math.PI) / 2 * 2 ** z;

function loadImg(url) {
  return new Promise((res, rej) => {
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = () => res(im); im.onerror = () => rej(new Error('img ' + url));
    im.src = url;
  });
}

// Returns a sampler (lat, lon) -> metres, or null when tiles are unreachable.
export async function loadDEM(south, west, north, east, status) {
  const prm = new URLSearchParams(location.search);
  if (prm.has('flat')) return null;
  if (prm.has('mock') && !prm.has('realdem')) {
    // synthetic hills for the test map (see tools/make_mock.py)
    return (lat, lon) => {
      const [x, y] = project(lat, lon);
      const d = y - (-700 + x * 0.18 + 25 * Math.sin(x / 260));
      if (d < 0) return -2 + d * 0.03;
      return 1.5 + d * 0.01 + Math.max(0, d - 750) * 0.22 + 12 * Math.sin(x / 210) * Math.min(1, Math.max(0, d - 700) / 300);
    };
  }
  // 1. bundled high-resolution DEM (TINITALY 10 m, see tools/make_dem.py)
  try {
    const meta = await (await fetch(ROOT + 'data/dem.json', { cache: 'no-cache' })).json();
    const blob = await (await fetch(ROOT + 'data/dem.png', { cache: 'no-cache' })).blob();
    const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    status('Reading the elevation model…');
    const cv = document.createElement('canvas'); cv.width = bmp.width; cv.height = bmp.height;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0);
    const d = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
    const { x0, y0, cell, nx, ny } = meta;
    const hg = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = ((ny - 1 - j) * nx + i) * 4;           // image row 0 = north
      hg[j * nx + i] = d[k] * 256 + d[k + 1] + d[k + 2] / 256 - 32768;
    }
    demSource = meta.source;
    return (lat, lon) => {
      const [x, y] = project(lat, lon);
      const fx = (x - x0) / cell, fy = (y - y0) / cell;
      const i = Math.max(0, Math.min(nx - 2, Math.floor(fx))), j = Math.max(0, Math.min(ny - 2, Math.floor(fy)));
      const ax = Math.min(1, Math.max(0, fx - i)), ay = Math.min(1, Math.max(0, fy - j));
      const k = j * nx + i;
      return (hg[k] * (1 - ax) + hg[k + 1] * ax) * (1 - ay) + (hg[k + nx] * (1 - ax) + hg[k + nx + 1] * ax) * ay;
    };
  } catch (e) { console.info('no bundled DEM, using AWS terrain tiles'); }
  // 2. AWS terrain tiles (~30 m), fetched live
  demSource = 'AWS Terrain Tiles';
  const z = DEM_ZOOM;
  const x0 = Math.floor(lon2tile(west, z)), x1 = Math.floor(lon2tile(east, z));
  const y0 = Math.floor(lat2tile(north, z)), y1 = Math.floor(lat2tile(south, z));
  const nx = x1 - x0 + 1, ny = y1 - y0 + 1;
  const W = nx * 256, H = ny * 256;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  status(`Downloading elevation (${nx * ny} tiles)…`);
  try {
    const jobs = [];
    for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) {
      const url = DEM_URL.replace('{z}', z).replace('{x}', tx).replace('{y}', ty);
      jobs.push(loadImg(url).then(im => ctx.drawImage(im, (tx - x0) * 256, (ty - y0) * 256)));
    }
    await Promise.all(jobs);
  } catch (e) { console.warn('DEM unavailable, using flat terrain', e); return null; }
  const d = ctx.getImageData(0, 0, W, H).data;
  const hgt = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) hgt[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
  return (lat, lon) => {
    const fx = (lon2tile(lon, z) - x0) * 256 - 0.5, fy = (lat2tile(lat, z) - y0) * 256 - 0.5;
    const ix = Math.max(0, Math.min(W - 2, Math.floor(fx))), iy = Math.max(0, Math.min(H - 2, Math.floor(fy)));
    const ax = Math.min(1, Math.max(0, fx - ix)), ay = Math.min(1, Math.max(0, fy - iy));
    const i = iy * W + ix;
    return (hgt[i] * (1 - ax) + hgt[i + 1] * ax) * (1 - ay) + (hgt[i + W] * (1 - ax) + hgt[i + W + 1] * ax) * ay;
  };
}
