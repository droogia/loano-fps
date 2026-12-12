#!/usr/bin/env python3
"""Builds data/dem.png + data/dem.json from TINITALY 1.1 (INGV, 10 m DEM, CC BY 4.0).

    python3 tools/make_dem.py            # downloads tile w48540 (~60 MB) into tools/.cache

The output grid is in the game's local projection (metres east/north of the map centre,
see js/geo.js), 5 m cells (bilinear from the 10 m DEM), covering the map area plus the
terrain margin. Heights are stored terrarium-style in RGB: h = R*256 + G + B/256 - 32768.
Needs: pip install tifffile numpy pillow
"""
import json, math, os, urllib.request, zipfile
import numpy as np
import tifffile
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, '.cache'); os.makedirs(CACHE, exist_ok=True)
DATA = os.path.join(HERE, '..', 'data'); os.makedirs(DATA, exist_ok=True)
TILE = 'w48540_s10'
BBOX = dict(s=44.1135, w=8.2340, n=44.1445, e=8.2810)   # keep in sync with js/config.js
MARGIN = 1500
CELL = 5.0

zp = os.path.join(CACHE, TILE + '.zip')
if not os.path.exists(zp):
    print('downloading', TILE)
    urllib.request.urlretrieve(f'https://tinitaly.pi.ingv.it/data_1.1/{TILE}/{TILE}.zip', zp)
tp = os.path.join(CACHE, TILE + '.tif')
if not os.path.exists(tp):
    with zipfile.ZipFile(zp) as z:
        open(tp, 'wb').write(z.read(f'{TILE}/{TILE}.tif'))
tif = tifffile.TiffFile(tp)
page = tif.pages[0]
dem = page.asarray().astype(np.float32)
sx, sy = page.tags['ModelPixelScaleTag'].value[:2]
tie = page.tags['ModelTiepointTag'].value
E0, N0 = tie[3], tie[4]                      # top-left corner of the top-left pixel
nod = float(page.tags['GDAL_NODATA'].value) if 'GDAL_NODATA' in page.tags else -9999
dem[dem <= nod + 1] = np.nan

# same local projection as js/geo.js
LAT0 = (BBOX['s'] + BBOX['n']) / 2; LON0 = (BBOX['w'] + BBOX['e']) / 2
MX = 111320 * math.cos(math.radians(LAT0)); MY = 110574
def proj(lat, lon): return (lon - LON0) * MX, (lat - LAT0) * MY
xmin, ymin = proj(BBOX['s'], BBOX['w']); xmax, ymax = proj(BBOX['n'], BBOX['e'])
x0, y0 = xmin - MARGIN, ymin - MARGIN
nx = int(math.ceil((xmax - xmin + 2 * MARGIN) / CELL)) + 1
ny = int(math.ceil((ymax - ymin + 2 * MARGIN) / CELL)) + 1

def utm32(lat, lon):
    a = 6378137.0; f = 1 / 298.257223563; e2 = f * (2 - f); k0 = 0.9996; ep2 = e2 / (1 - e2)
    phi = np.radians(lat); lam = np.radians(lon); lam0 = math.radians(9)
    N = a / np.sqrt(1 - e2 * np.sin(phi) ** 2); T = np.tan(phi) ** 2; C = ep2 * np.cos(phi) ** 2
    A = np.cos(phi) * (lam - lam0)
    M = a * ((1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256) * phi - (3 * e2 / 8 + 3 * e2 ** 2 / 32 + 45 * e2 ** 3 / 1024) * np.sin(2 * phi)
             + (15 * e2 ** 2 / 256 + 45 * e2 ** 3 / 1024) * np.sin(4 * phi) - (35 * e2 ** 3 / 3072) * np.sin(6 * phi))
    E = k0 * N * (A + (1 - T + C) * A ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5 / 120) + 500000
    Nn = k0 * (M + N * np.tan(phi) * (A ** 2 / 2 + (5 - T + 9 * C + 4 * C * C) * A ** 4 / 24 + (61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6 / 720))
    return E, Nn

jj, ii = np.mgrid[0:ny, 0:nx].astype(np.float64)
X = x0 + ii * CELL; Y = y0 + jj * CELL
lat = LAT0 + Y / MY; lon = LON0 + X / MX
E, Nn = utm32(lat, lon)
fx = (E - E0) / sx - 0.5; fy = (N0 - Nn) / sy - 0.5
ix = np.clip(np.floor(fx).astype(int), 0, dem.shape[1] - 2); iy = np.clip(np.floor(fy).astype(int), 0, dem.shape[0] - 2)
ax = np.clip(fx - ix, 0, 1); ay = np.clip(fy - iy, 0, 1)
h = (dem[iy, ix] * (1 - ax) + dem[iy, ix + 1] * ax) * (1 - ay) + (dem[iy + 1, ix] * (1 - ax) + dem[iy + 1, ix + 1] * ax) * ay
h = np.where(np.isnan(h), -5.0, h)          # no data = sea
print('grid', nx, 'x', ny, 'heights', float(np.nanmin(h)), '..', float(np.nanmax(h)))
# row 0 = south (j = 0) -> flip so the image is north-up
v = np.flipud(h) + 32768.0
R = np.floor(v / 256); G = np.floor(v - R * 256); B = np.round((v - R * 256 - G) * 256)
over = B > 255; G[over] += 1; B[over] = 0
img = np.stack([R, G, B], -1).clip(0, 255).astype(np.uint8)
Image.fromarray(img).save(os.path.join(DATA, 'dem.png'))
json.dump({'source': 'TINITALY 1.1, INGV (CC BY 4.0), tile ' + TILE, 'x0': x0, 'y0': y0, 'cell': CELL, 'nx': nx, 'ny': ny,
           'encoding': 'terrarium, row 0 = north'}, open(os.path.join(DATA, 'dem.json'), 'w'), indent=1)
print('wrote data/dem.png, data/dem.json')
