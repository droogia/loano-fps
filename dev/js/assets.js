// Loano FPS - texture loading. Every file in textures/ can be replaced by a real photo texture.
import * as THREE from 'three';
import { ROOT } from './config.js';

const loader = new THREE.TextureLoader();
const cache = new Map();
let maxAniso = 8;
export function setAnisotropy(a) { maxAniso = a; }

export function loadTexture(name, { srgb = true, repeat = true } = {}) {
  const key = name + srgb;
  if (cache.has(key)) return cache.get(key);
  const p = new Promise((res) => {
    loader.load(ROOT + 'textures/' + name, (t) => {
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = maxAniso;
      t.generateMipmaps = true;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      res(t);
    }, undefined, () => {
      console.warn('missing texture', name);
      const d = new THREE.DataTexture(new Uint8Array([200, 200, 200, 255]), 1, 1);
      d.needsUpdate = true; res(d);
    });
  });
  cache.set(key, p);
  return p;
}

export async function loadAll(list, status) {
  const out = {};
  let done = 0;
  await Promise.all(list.map(async ([key, file, opts]) => {
    out[key] = await loadTexture(file, opts);
    status && status(`Loading textures ${++done}/${list.length}…`);
  }));
  return out;
}

export const TEXTURES = [
  ['facades', 'facades.jpg'], ['facadesNR', 'facades_nr.jpg', { srgb: false }],
  ['stuccoN', 'stucco_n.jpg', { srgb: false }],
  ['roofTiles', 'roof_tiles.jpg'], ['roofTilesN', 'roof_tiles_n.jpg', { srgb: false }],
  ['roofSlate', 'roof_slate.jpg'], ['roofSlateN', 'roof_slate_n.jpg', { srgb: false }],
  ['roofFlat', 'roof_flat.jpg'], ['roofFlatN', 'roof_flat_n.jpg', { srgb: false }],
  ['asphalt', 'asphalt.jpg'], ['asphaltN', 'asphalt_n.jpg', { srgb: false }],
  ['roadMarked', 'road_marked.jpg'], ['roadMarkedN', 'road_marked_n.jpg', { srgb: false }],
  ['paving', 'paving_stone.jpg'], ['pavingN', 'paving_stone_n.jpg', { srgb: false }],
  ['sidewalk', 'sidewalk.jpg'], ['sidewalkN', 'sidewalk_n.jpg', { srgb: false }],
  ['concrete', 'concrete.jpg'], ['concreteN', 'concrete_n.jpg', { srgb: false }],
  ['wall', 'wall_stone.jpg'], ['wallN', 'wall_stone_n.jpg', { srgb: false }],
  ['dirt', 'dirt.jpg'], ['dirtN', 'dirt_n.jpg', { srgb: false }],
  ['sand', 'sand.jpg'], ['sandN', 'sand_n.jpg', { srgb: false }],
  ['grass', 'grass.jpg'], ['grassN', 'grass_n.jpg', { srgb: false }],
  ['forest', 'forest.jpg'], ['forestN', 'forest_n.jpg', { srgb: false }],
  ['rock', 'rock.jpg'], ['rockN', 'rock_n.jpg', { srgb: false }],
  ['bark', 'bark.jpg'],
  ['planks', 'planks.jpg'], ['planksN', 'planks_n.jpg', { srgb: false }],
  ['rail', 'rail.jpg'],
  ['waterNormals', 'water_normals.jpg', { srgb: false }],
  ['palmFrond', 'palm_frond.png'], ['palmBark', 'palm_bark.jpg'],
  ['leafBroad', 'leaf_broad.png'], ['leafOlive', 'leaf_olive.png'], ['leafPine', 'leaf_pine.png'],
];

// Real-world size of one texture tile (metres). Photo textures report their size in
// textures/credits.json; these defaults match the generated fallbacks.
export const SCALE = { asphalt: 8, paving: 4, sidewalk: 4, concrete: 4, wall: 4, dirt: 8, sand: 6, grass: 5, forest: 8, rock: 8,
  roofTiles: 4, roofSlate: 4, roofFlat: 6, stucco: 1.8, planks: 2 };
const FILE_KEY = { 'asphalt.jpg': 'asphalt', 'paving_stone.jpg': 'paving', 'sidewalk.jpg': 'sidewalk', 'concrete.jpg': 'concrete',
  'wall_stone.jpg': 'wall', 'dirt.jpg': 'dirt', 'sand.jpg': 'sand', 'grass.jpg': 'grass', 'forest.jpg': 'forest', 'rock.jpg': 'rock',
  'roof_tiles.jpg': 'roofTiles', 'roof_slate.jpg': 'roofSlate', 'roof_flat.jpg': 'roofFlat', 'stucco.jpg': 'stucco', 'planks.jpg': 'planks' };
export let CREDITS = null;
export async function loadCredits() {
  try {
    const r = await fetch(ROOT + 'textures/credits.json', { cache: 'no-cache' });
    if (!r.ok) return null;
    CREDITS = await r.json();
    for (const t of CREDITS.textures) if (FILE_KEY[t.file]) SCALE[FILE_KEY[t.file]] = t.size_m;
  } catch { }
  return CREDITS;
}
// UVs of roads, walls and roofs are in metres: the texture repeat converts them.
export function applyScales(TX) {
  for (const k in SCALE) for (const key of [k, k + 'N']) if (TX[key]) TX[key].repeat.set(1 / SCALE[k], 1 / SCALE[k]);
}
