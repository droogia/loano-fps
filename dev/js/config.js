// Loano FPS - configuration
export const VERSION = 'v0.5-dev';

// Map area: Loano (SV), Liguria. From Borghetto border to Pietra Ligure border,
// beach to the first hills.
export const BBOX = { s: 44.1135, w: 8.2340, n: 44.1445, e: 8.2810 };

// Terrain extends beyond the OSM area so the hills and the coast do not end abruptly.
export const TERRAIN_MARGIN = 1500;          // metres around BBOX
export const DEM_ZOOM = 14;                  // AWS terrain tiles (terrarium) zoom
export const DEM_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

export const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

export function overpassQuery(b) {
  const bb = `${b.s},${b.w},${b.n},${b.e}`;
  return `[out:json][timeout:180];
(
  way["building"](${bb});
  relation["building"](${bb});
  way["highway"](${bb});
  way["railway"~"^(rail|light_rail|narrow_gauge|platform)$"](${bb});
  way["natural"](${bb});
  relation["natural"](${bb});
  way["landuse"](${bb});
  relation["landuse"](${bb});
  way["leisure"](${bb});
  relation["leisure"](${bb});
  way["man_made"~"^(pier|breakwater|groyne|quay)$"](${bb});
  way["amenity"~"^(parking|school|place_of_worship|marketplace)$"](${bb});
  way["place"="square"](${bb});
  way["area:highway"](${bb});
  way["waterway"](${bb});
  node["natural"="tree"](${bb});
  node["leisure"="beach_resort"](${bb});
);
out body;
>;
out skel qt;`;
}

// Shops, bars, restaurants, hotels... (signs and shopfronts). Ways get their centre point.
export function poiQuery(b) {
  const bb = `${b.s},${b.w},${b.n},${b.e}`;
  return `[out:json][timeout:120];
(
  nwr["shop"](${bb});
  nwr["amenity"~"^(bar|cafe|restaurant|pub|fast_food|ice_cream|pharmacy|bank|biergarten|post_office)$"](${bb});
  nwr["tourism"~"^(hotel|guest_house|hostel|motel|apartment)$"](${bb});
  node["leisure"="beach_resort"](${bb});
);
out center tags;`;
}

// Quality presets. Low is meant for integrated graphics.
export const QUALITY = {
  low:    { pixelRatio: 0.75, shadows: false, shadowSize: 1024, terrainCell: 12, treeDensity: 0.4, antialias: false },
  medium: { pixelRatio: 1.0,  shadows: true,  shadowSize: 2048, terrainCell: 8,  treeDensity: 0.7, antialias: true },
  high:   { pixelRatio: 1.5,  shadows: true,  shadowSize: 4096, terrainCell: 6,  treeDensity: 1.0, antialias: true },
};

// Speeds in km/h. Walk and run are on foot, the rest is driving.
export const SPEEDS = [
  { id: 'walk', label: 'Walk', kmh: 5,   eye: 1.70, foot: true },
  { id: 'run',  label: 'Run',  kmh: 14,  eye: 1.70, foot: true },
  { id: 'd25',  label: '25',   kmh: 25,  eye: 1.25 },
  { id: 'd50',  label: '50',   kmh: 50,  eye: 1.25 },
  { id: 'd75',  label: '75',   kmh: 75,  eye: 1.25 },
  { id: 'd100', label: '100',  kmh: 100, eye: 1.25 },
  { id: 'd125', label: '125',  kmh: 125, eye: 1.25 },
  { id: 'd150', label: '150',  kmh: 150, eye: 1.25 },
];

export const STOREY = 3.2;     // metres per floor
export const BAY = 3.0;        // metres per window bay
export const CHUNK = 500;      // geometry chunk size (frustum culling)

// Approximate start: the seafront promenade in the town centre.
export const SPAWN = { lat: 44.1268, lon: 8.2600 };
export const ROOT = '../';              // dev build lives in dev/ and shares textures/ and data/
