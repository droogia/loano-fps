#!/usr/bin/env python3
"""Downloads the CC0 Poly Haven textures and sky used by Loano FPS and writes them into
../textures/ under the names the game loads, plus textures/credits.json.

    python3 tools/import_polyhaven.py            # needs api.polyhaven.com + dl.polyhaven.org

Run tools/gen_textures.py first: this script overwrites the generated ground/roof textures
with the photographic ones and builds the lane-marked road texture from the real asphalt.
"""
import json, os, urllib.request
import numpy as np
import cv2

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'textures')
CACHE = os.path.join(HERE, '.cache')
os.makedirs(CACHE, exist_ok=True)
UA = {'User-Agent': 'loano-fps-texture-import/0.1 (personal project)'}

# poly haven id -> (output base name, used for)
TEX = {
    'asphalt_04': ('asphalt', 'Roads'),
    'cobblestone_pavement': ('paving_stone', 'Pedestrian streets, steps'),
    'stone_tiles_02': ('sidewalk', 'Footways, squares, town ground'),
    'concrete_pavement': ('concrete', 'Piers'),
    'coast_sand_03': ('sand', 'Beach'),
    'leafy_grass': ('grass', 'Parks, gardens'),
    'aerial_grass_rock': ('forest', 'Hills'),
    'rock_face_03': ('rock', 'Steep slopes'),
    'clay_roof_tiles_03': ('roof_tiles', 'Tiled roofs'),
    'roof_slates_02': ('roof_slate', 'Slate roofs'),
    'gravel_concrete': ('roof_flat', 'Flat roofs / terraces'),
    'white_stucco_02': ('stucco', 'Facade plaster'),
    'stone_tile_wall': ('wall_stone', 'Retaining walls, breakwaters'),
    'sandy_gravel': ('dirt', 'Paths, tracks'),
    'bark_brown_02': ('bark', 'Tree trunks'),
    'weathered_planks': ('planks', 'Beach boardwalks, beach club entrances'),
    # Doom mode: creatures and weapons
    'metal_plate_02': ('doom_gunmetal', 'Weapons: steel'),
    'rosewood_veneer1': ('doom_gunwood', 'Weapons: wooden stock'),
    'green_metal_rust': ('doom_olive', 'Weapons: RPG tube'),
    'fabric_leather_02': ('doom_grip', 'Weapons: grips'),
    'leather_white': ('doom_skin', 'Creatures: ghoul skin, gull feathers'),
    'denim_fabric': ('doom_cloth', 'Creatures: ghoul clothes'),
    'leather_red_02': ('doom_shell', 'Creatures: crab shell'),
    'brown_mud_02': ('doom_slime', 'Creatures: spitter hide'),
    'japanese_cedar_bark': ('doom_sinew', 'Creatures: wraith'),
    'mossy_rock': ('doom_stone', 'Creatures: stone brute'),
}
HDRI = ('kloofendal_48d_partly_cloudy_puresky', 'sky.hdr')


def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120).read()


def fetch(url, name):
    p = os.path.join(CACHE, name)
    if not os.path.exists(p):
        open(p, 'wb').write(get(url))
    return p


def save_jpg(img, name, q=86):
    cv2.imwrite(os.path.join(OUT, name), img, [cv2.IMWRITE_JPEG_QUALITY, q])
    print('wrote', name, img.shape)


credits = {'textures': [], 'sky': None}
files = {}
for pid, (base, use) in TEX.items():
    f = json.loads(get(f'https://api.polyhaven.com/files/{pid}'))
    info = json.loads(get(f'https://api.polyhaven.com/info/{pid}'))
    got = {}
    for key, suf in (('Diffuse', ''), ('nor_gl', '_n')):
        if key not in f: key = 'coll1'                   # some leathers only ship colour variants
        d = f[key]['1k']
        fmt = 'jpg' if 'jpg' in d else 'png'
        p = fetch(d[fmt]['url'], f'{pid}{suf}.{fmt}')
        img = cv2.imread(p, cv2.IMREAD_COLOR)
        save_jpg(img, f'{base}{suf}.jpg', 86 if suf == '' else 90)
        got[suf] = img
    files[base] = got
    dims = info.get('dimensions') or [2000, 2000]
    credits['textures'].append({'id': pid, 'name': info.get('name'), 'authors': list(info.get('authors', {}).keys()),
                                'file': base + '.jpg', 'size_m': round(dims[0] / 1000, 2), 'use': use,
                                'license': 'CC0-1.0', 'url': f'https://polyhaven.com/a/{pid}'})

# lane-marked road (u across ~8 m, v along 12 m: 3 asphalt tiles of 4.04 m)
asp, aspn = files['asphalt'][''], files['asphalt']['_n']
def road(img, paint):
    t = np.tile(img, (3, 2, 1))                              # 3 along (rows), 2 across
    t = cv2.resize(t, (1024, 2048), interpolation=cv2.INTER_AREA)
    if paint is None:
        return t
    h, w = t.shape[:2]
    x = np.arange(w)[None, :] / w
    yy = np.arange(h)[:, None] / h
    rng = np.random.default_rng(3)
    wear = cv2.GaussianBlur(rng.random((h, w)).astype(np.float32), (0, 0), 3)
    wear = np.clip((wear - wear.mean()) * 8 + 0.85, 0, 1)
    edge = (np.abs(x - 0.045) < 0.0095) | (np.abs(x - 0.955) < 0.0095)
    centre = (np.abs(x - 0.5) < 0.0095) & ((yy % 1.0) > 1 - 4.5 / 12)
    m = ((edge | centre) * wear)[..., None]
    lum = t.mean(-1, keepdims=True) / 128.0
    paintc = np.array(paint, np.float32)[None, None, :] * np.clip(lum, 0.7, 1.15)
    return (t * (1 - m * 0.92) + paintc * m * 0.92).astype(np.uint8)
save_jpg(road(asp, (214, 218, 220)), 'road_marked.jpg')
save_jpg(road(aspn, None), 'road_marked_n.jpg', 90)

# sky
f = json.loads(get(f'https://api.polyhaven.com/files/{HDRI[0]}'))
p = fetch(f['hdri']['2k']['hdr']['url'], HDRI[0] + '_2k.hdr')
open(os.path.join(OUT, HDRI[1]), 'wb').write(open(p, 'rb').read())
info = json.loads(get(f'https://api.polyhaven.com/info/{HDRI[0]}'))
im = cv2.imread(p, cv2.IMREAD_UNCHANGED)[..., ::-1].astype(np.float32)
H, W, _ = im.shape
lum = im.mean(-1)
y, x = np.unravel_index(np.argmax(lum), lum.shape)
med = lambda a, b: [round(float(v), 4) for v in np.median(im[int(H * a):int(H * b)].reshape(-1, 3), 0)]
credits['sky'] = {'id': HDRI[0], 'name': info.get('name'), 'authors': list(info.get('authors', {}).keys()), 'license': 'CC0-1.0',
                  'url': f'https://polyhaven.com/a/{HDRI[0]}', 'file': HDRI[1],
                  'sun_u': round((x + 0.5) / W, 4), 'sun_elev': round((0.5 - (y + 0.5) / H) * 180, 2),
                  'horizon': med(0.46, 0.5), 'zenith': med(0.03, 0.15)}
print('sky', credits['sky'])
json.dump(credits, open(os.path.join(OUT, 'credits.json'), 'w'), indent=1)
