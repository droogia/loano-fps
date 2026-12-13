#!/usr/bin/env python3
"""Loano FPS - procedural texture generator.

Generates every texture used by the game into ../textures/.
All noise is built in the frequency domain, so every texture tiles seamlessly.
Any output file can be replaced by a real photo texture with the same name and
size ratio: the game simply loads whatever is in textures/.

    python3 tools/gen_textures.py
"""
import math, os, random
import numpy as np
import cairocffi as cairo
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'textures')
os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(1957)
random.seed(1957)


# ---------------------------------------------------------------- helpers
def fnoise(h, w, beta=2.0, lo=1.0, hi=None, aniso=(1.0, 1.0)):
    """Seamless fractal noise in [-1,1] (power spectrum 1/f^beta)."""
    fy = np.fft.fftfreq(h)[:, None] * h * aniso[0]
    fx = np.fft.fftfreq(w)[None, :] * w * aniso[1]
    f = np.sqrt(fx * fx + fy * fy)
    f[0, 0] = 1
    amp = 1.0 / f ** (beta / 2)
    amp[f < lo] = 0
    if hi:
        amp[f > hi] = 0
    ph = rng.random((h, w)) * 2 * np.pi
    n = np.real(np.fft.ifft2(amp * np.exp(1j * ph)))
    n -= n.mean()
    return n / (np.abs(n).max() + 1e-9)


def hexrgb(s):
    s = s.lstrip('#')
    return np.array([int(s[i:i + 2], 16) for i in (0, 2, 4)], np.float32)


# textures imported from Poly Haven (tools/import_polyhaven.py) are never overwritten
PH = set()
try:
    import json as _json
    for _t in _json.load(open(os.path.join(OUT, 'credits.json')))['textures']:
        PH.add(_t['file']); PH.add(_t['file'].replace('.jpg', '_n.jpg'))
    PH.update({'road_marked.jpg', 'road_marked_n.jpg'})
except Exception:
    pass


def save(arr, name, q=90):
    if name in PH:
        print('kept photo texture', name); return
    arr = np.clip(arr, 0, 255).astype(np.uint8)
    im = Image.fromarray(arr)
    p = os.path.join(OUT, name)
    if name.endswith('.jpg'):
        im.save(p, quality=q, subsampling=0)
    else:
        im.save(p)
    print('wrote', name, arr.shape)


def surf_to_np(s):
    """cairo ARGB32 (premultiplied BGRA) -> float RGBA 0..255 (straight)."""
    s.flush()
    h, w = s.get_height(), s.get_width()
    a = np.frombuffer(s.get_data(), np.uint8).reshape(h, s.get_stride() // 4, 4)[:, :w].astype(np.float32)
    rgb = a[..., [2, 1, 0]]
    al = a[..., 3:4]
    rgb = np.where(al > 0, rgb * 255.0 / np.maximum(al, 1), 0)
    return np.concatenate([rgb, al], -1)


def rgbf(c):
    c = hexrgb(c) / 255.0
    return float(c[0]), float(c[1]), float(c[2])


# ---------------------------------------------------------------- facades
# Atlas 4096 x 2048: 4 columns x 4 rows of 1024 x 512 cells.
# A cell = 2 window bays (6.0 m) x 1 storey (3.2 m).
# Rows 0-1: upper-floor cells of variants 0..7, rows 2-3: ground-floor cells.
# Each cell is drawn three times: colour, relief (height) and roughness. The relief gives the
# normal map and is used to bake ambient occlusion and soft shadows into the colour.
import cv2

CW, CH = 1024, 512                    # drawing space of one cell (2 bays x 1 storey)
PXM_X, PXM_Y = CW / 6.0, CH / 3.2
RW, RH = 640, 320                     # stored resolution of one cell in the atlas
SC = RW / CW
NV = 4                                # layouts per palette: 4 upper-floor + 4 ground-floor cells
HSCALE = 0.4            # relief: grey 0..1 -> -0.2 .. +0.2 m

VARIANTS = [
    # plaster,  shutters, frame,    style
    ('#c99a52', '#465f3e', '#e3dac4', 'old'),      # ochre yellow
    ('#c98670', '#47634c', '#e6dccb', 'old'),      # salmon pink
    ('#a95a45', '#3a5340', '#ddd0b6', 'old'),      # Ligurian red
    ('#d8c38e', '#6a4f38', '#ebe2cf', 'old'),      # pale yellow
    ('#d9d3c6', '#7a7a76', '#ecebe6', 'modern'),   # cream apartment block
    ('#bdb9b0', '#5a5f63', '#e2e1dc', 'modern'),   # grey apartment block
    ('#cf8f5e', '#435f45', '#e8d9c0', 'old'),      # orange
    ('#d8ad9f', '#4d6b5c', '#efe5d8', 'painted'),  # pastel pink, trompe-l'oeil
]
AWNINGS = ['#2d5a7e', '#963a30', '#2f6044', '#b88232', '#5e3a5e', '#3a3a58', '#7e3030', '#2b6262']



def plaster(base, h, w, weather=1.0):
    """Weathered lime plaster: mottling, grain, faded patches, damp near the floor line."""
    c = hexrgb(base)
    blot = fnoise(h, w, 2.6, 1, 40)
    mid = fnoise(h, w, 1.6, 6, 120)
    grain = fnoise(h, w, 0.3, 80)
    if STUCCO is not None:
        # real plaster (Poly Haven white_stucco_02, 1.8 m tile) as the fine structure
        grain = STUCCO_TILE(h, w)
    patch = np.clip(fnoise(h, w, 2.8, 1, 18) * 2.2 - 1.1, 0, 1)
    yy = np.linspace(0, 1, h)[:, None]
    lum = 1 + 0.09 * blot * weather + 0.04 * mid + 0.035 * grain
    lum -= 0.06 * weather * np.clip(yy - 0.8, 0, 1) * 5
    img = c[None, None, :] * lum[..., None]
    faded = img * 0.92 + np.array([235, 228, 214]) * 0.08          # sun-bleached
    img = img * (1 - patch[..., None] * 0.6 * weather) + faded * patch[..., None] * 0.6 * weather
    return np.concatenate([img, np.full((h, w, 1), 255, np.float32)], -1)

STUCCO = None
_sp = os.path.join(OUT, 'stucco.jpg')
if os.path.exists(_sp):
    _st = np.asarray(Image.open(_sp).convert('L'), np.float32)
    _st = (_st - _st.mean()) / (_st.std() + 1e-6)
    STUCCO = _st


def STUCCO_TILE(h, w):
    tile = int(round(1.8 * RW / 6.0))
    t = cv2.resize(STUCCO, (tile, tile), interpolation=cv2.INTER_AREA)
    reps = (h // tile + 2, w // tile + 2)
    return np.clip(np.tile(t, reps)[:h, :w] * 0.45, -1.5, 1.5)


MODE = 'c'   # 'c' colour, 'h' height, 'r' roughness


def S(cr, col, h, r=0.85, a=1.0):
    if MODE == 'c':
        if isinstance(col, str):
            col = rgbf(col)
        cr.set_source_rgba(col[0], col[1], col[2], a)
    elif MODE == 'h':
        cr.set_source_rgba(h, h, h, a)
    else:
        cr.set_source_rgba(r, r, r, a)


def shade(c, k):
    if isinstance(c, str):
        c = rgbf(c)
    return (c[0] * k, c[1] * k, c[2] * k)


def shutter_leaf(cr, x, y, w, h, col, slat=11):
    S(cr, shade(col, 0.75), 0.56, 0.6); cr.rectangle(x, y, w, h); cr.fill()
    S(cr, col, 0.58, 0.6); cr.rectangle(x + 5, y + 5, w - 10, h - 10); cr.fill()
    yy = y + 7
    while yy < y + h - 7:
        S(cr, shade(col, 0.55), 0.53, 0.7); cr.rectangle(x + 6, yy + slat * 0.55, w - 12, slat * 0.32); cr.fill()
        S(cr, shade(col, 1.15), 0.59, 0.6); cr.rectangle(x + 6, yy, w - 12, 2); cr.fill()
        yy += slat
    S(cr, shade(col, 0.6), 0.55, 0.7); cr.rectangle(x + 6, y + h * 0.5 - 4, w - 12, 8); cr.fill()


def glass(cr, x, y, w, h, curtain=False, mull=(0.9, 0.88, 0.84)):
    if MODE == 'c':
        g = cairo.LinearGradient(x, y, x + w * 0.5, y + h)
        g.add_color_stop_rgb(0, 0.46, 0.53, 0.60)
        g.add_color_stop_rgb(0.35, 0.22, 0.25, 0.28)
        g.add_color_stop_rgb(1, 0.06, 0.07, 0.08)
        cr.set_source(g)
    else:
        S(cr, None, 0.14, 0.06)
    cr.rectangle(x, y, w, h); cr.fill()
    if curtain:
        S(cr, (0.80, 0.77, 0.70), 0.16, 0.9, 0.85)
        for i in range(2):
            cx = x + (w * 0.2 if i == 0 else w * 0.8)
            cr.move_to(cx - w * 0.17, y); cr.line_to(cx + w * 0.17, y)
            cr.curve_to(cx + w * 0.05, y + h * 0.5, cx + w * 0.12, y + h * 0.8, cx + w * 0.08, y + h)
            cr.line_to(cx - w * 0.08, y + h)
            cr.curve_to(cx - w * 0.12, y + h * 0.8, cx - w * 0.05, y + h * 0.5, cx - w * 0.17, y)
            cr.fill()
    S(cr, mull, 0.2, 0.5)
    cr.set_line_width(6); cr.move_to(x + w / 2, y); cr.line_to(x + w / 2, y + h); cr.stroke()
    cr.set_line_width(4)
    for k in (0.36, 0.68):
        cr.move_to(x, y + h * k); cr.line_to(x + w, y + h * k); cr.stroke()
    cr.set_line_width(7); cr.rectangle(x, y, w, h); cr.stroke()


def draw_upper(cr, v, idx, k=0):
    base, shut, frame, style = v
    fr = rgbf(frame)
    j = idx + k * 5
    S(cr, shade(fr, 0.92), 0.6, 0.8); cr.rectangle(0, CH - 20, CW, 20); cr.fill()      # string course
    for bay in range(2):
        bx = bay * CW / 2
        if style == 'modern':
            ww, wh = 1.7 * PXM_X, 2.3 * PXM_Y
            x = bx + (CW / 2 - ww) / 2
            y = CH - 24 - wh
            S(cr, shade(fr, 0.8), 0.3, 0.8); cr.rectangle(x - 10, y - 30, ww + 20, wh + 30); cr.fill()  # reveal
            S(cr, shade(fr, 0.9), 0.36, 0.7); cr.rectangle(x - 4, y - 28, ww + 8, 26); cr.fill()       # shutter box
            glass(cr, x, y, ww, wh, curtain=(bay + j) % 2 == 0, mull=(0.75, 0.76, 0.76))
            if (bay + j) % 3 == 1 or (k == 3 and bay == 0):
                hh = wh * (0.95 if k == 3 else 0.45)
                S(cr, shut, 0.2, 0.55); cr.rectangle(x, y, ww, hh); cr.fill()
                for kk in range(int(hh // 9)):
                    S(cr, shade(shut, 0.7), 0.18, 0.6); cr.rectangle(x, y + kk * 9 + 6, ww, 2); cr.fill()
            if k == 2:                                   # loggia: recessed, shaded balcony
                S(cr, shade(base, 0.55), 0.25, 0.9); cr.rectangle(bx + 10, CH - 44 - 2.6 * PXM_Y, CW / 2 - 20, 2.6 * PXM_Y - 2); cr.fill()
                glass(cr, x, y, ww, wh, curtain=bay == 1, mull=(0.75, 0.76, 0.76))
            if k == 1:                                   # plants on the balcony
                for q in range(5):
                    S(cr, (0.18 + 0.1 * random.random(), 0.38 + 0.15 * random.random(), 0.14), 0.99, 0.95)
                    cr.arc(bx + 40 + q * (CW / 2 - 80) / 4, CH - 44 - 0.75 * PXM_Y, 26 + 10 * random.random(), 0, 7); cr.fill()
            # balcony slab and railing
            S(cr, shade(fr, 0.97), 0.95, 0.8); cr.rectangle(bx + 8, CH - 44, CW / 2 - 16, 24); cr.fill()
            S(cr, shade(fr, 0.75), 0.9, 0.8); cr.rectangle(bx + 8, CH - 22, CW / 2 - 16, 8); cr.fill()
            top = CH - 44 - 1.0 * PXM_Y
            S(cr, (0.14, 0.15, 0.16), 0.97, 0.35)
            cr.set_line_width(5); cr.move_to(bx + 10, top); cr.line_to(bx + CW / 2 - 10, top); cr.stroke()
            cr.set_line_width(3)
            xx = bx + 13
            while xx < bx + CW / 2 - 10:
                cr.move_to(xx, top); cr.line_to(xx, CH - 44); cr.stroke(); xx += 13
        else:
            ww, wh = 1.15 * PXM_X, 1.75 * PXM_Y
            x = bx + (CW / 2 - ww) / 2
            y = CH - 0.9 * PXM_Y - wh
            fw = 0.2 * PXM_X
            S(cr, fr, 0.6, 0.8)
            cr.rectangle(x - fw, y - fw, ww + 2 * fw, wh + fw * 1.2); cr.fill()
            if style == 'painted' or j % 2 == 0:
                cr.move_to(x - fw * 1.4, y - fw); cr.line_to(x + ww + fw * 1.4, y - fw)
                cr.line_to(x + ww / 2, y - fw - 0.36 * PXM_Y); cr.close_path(); cr.fill()
                S(cr, shade(fr, 0.95), 0.66, 0.8); cr.rectangle(x - fw * 1.5, y - fw - 10, ww + fw * 3, 12); cr.fill()
            if style == 'painted':
                # trompe-l'oeil: painted shading, flat in the relief map
                if MODE == 'c':
                    cr.set_source_rgba(0.45, 0.36, 0.28, 0.35); cr.set_line_width(4)
                    cr.rectangle(x - fw + 7, y - fw + 7, ww + 2 * fw - 14, wh + fw * 1.2 - 14); cr.stroke()
            S(cr, shade(fr, 0.95), 0.68, 0.8)       # sill
            cr.rectangle(x - fw * 1.3, y + wh, ww + fw * 2.6, 15); cr.fill()
            S(cr, shade(base, 0.7), 0.3, 0.9)       # jamb / reveal
            cr.rectangle(x, y, ww, wh); cr.fill()
            glass(cr, x + 10, y + 10, ww - 20, wh - 10, curtain=(bay + j) % 2 == 1)
            closed = (bay + j) % 3 == 0
            if closed:
                shutter_leaf(cr, x + 2, y + 2, ww / 2 - 2, wh - 2, shut)
                shutter_leaf(cr, x + ww / 2, y + 2, ww / 2 - 2, wh - 2, shut)
            else:
                shutter_leaf(cr, x - fw - ww / 2 + 6, y, ww / 2 - 6, wh, shut)
                shutter_leaf(cr, x + ww + fw, y, ww / 2 - 6, wh, shut)
            if k == 1:                                   # flower pots on the sill
                for q in range(3):
                    px = x - fw + 12 + q * (ww + 2 * fw - 24) / 2.6
                    S(cr, (0.62, 0.32, 0.2), 0.75, 0.9); cr.rectangle(px, y + wh - 26, 34, 26); cr.fill()
                    S(cr, (0.2 + 0.6 * random.random() * (q % 2), 0.4 + 0.1 * random.random(), 0.15), 0.8, 0.95)
                    cr.arc(px + 17, y + wh - 34, 22, 0, 7); cr.fill()
            if k == 3 and bay == 1:                      # washing hung out to dry
                S(cr, (0.85, 0.85, 0.82), 0.66, 0.6); cr.set_line_width(2)
                ly = y + wh * 0.62
                cr.move_to(x - fw * 2, ly); cr.line_to(x + ww + fw * 2, ly); cr.stroke()
                for q in range(4):
                    S(cr, random.choice([(0.9, 0.9, 0.88), (0.3, 0.45, 0.7), (0.8, 0.3, 0.3), (0.95, 0.85, 0.4)]), 0.72, 0.95)
                    qx = x - fw * 1.5 + q * (ww + fw * 3) / 4
                    cr.rectangle(qx, ly, (ww + fw * 3) / 4 - 10, 50 + 40 * random.random()); cr.fill()
            if (bay + j) % 4 == 2 or (k == 2 and style != 'modern'):
                S(cr, shade(fr, 0.85), 0.9, 0.8)
                cr.rectangle(x - fw * 1.6, y + wh - 6, ww + fw * 3.2, 18); cr.fill()
                S(cr, (0.07, 0.07, 0.07), 0.97, 0.4); cr.set_line_width(3.5)
                top = y + wh - 6 - 0.95 * PXM_Y
                cr.rectangle(x - fw * 1.5, top, ww + fw * 3, 0.95 * PXM_Y); cr.stroke()
                xx = x - fw * 1.5 + 10
                while xx < x + ww + fw * 1.5:
                    cr.move_to(xx, top); cr.line_to(xx, y + wh - 6); cr.stroke(); xx += 14


GROUND_KINDS = [[0, 1], [4, 2], [2, 5], [3, 0]]


def draw_ground(cr, v, idx, k=0):
    base, shut, frame, style = v
    fr = rgbf(frame)
    ph = 0.75 * PXM_Y
    S(cr, (0.52, 0.50, 0.47), 0.56, 0.85); cr.rectangle(0, CH - ph, CW, ph); cr.fill()        # stone plinth
    S(cr, (0.45, 0.43, 0.40), 0.58, 0.8); cr.rectangle(0, CH - ph - 8, CW, 10); cr.fill()
    for bay in range(2):
        bx = bay * CW / 2
        kind = GROUND_KINDS[k][bay]
        if kind == 4:                                    # bar / café: warm interior, tables
            ww, wh = 2.4 * PXM_X, 2.5 * PXM_Y
            x = bx + (CW / 2 - ww) / 2
            y = CH - 0.2 * PXM_Y - wh
            S(cr, (0.3, 0.22, 0.14), 0.6, 0.6); cr.rectangle(x - 14, y - 14, ww + 28, wh + 14); cr.fill()
            S(cr, (0.62, 0.42, 0.22), 0.25, 0.3); cr.rectangle(x, y, ww, wh); cr.fill()
            if MODE == 'c':
                g = cairo.RadialGradient(x + ww / 2, y + wh * 0.4, 10, x + ww / 2, y + wh * 0.4, ww * 0.7)
                g.add_color_stop_rgb(0, 0.98, 0.78, 0.45); g.add_color_stop_rgb(1, 0.35, 0.22, 0.12)
                cr.set_source(g); cr.rectangle(x + 8, y + 8, ww - 16, wh - 16); cr.fill()
                cr.set_source_rgba(0.12, 0.08, 0.05, 0.9)
                for q in range(3):                       # tables and chairs in silhouette
                    tx = x + 40 + q * (ww - 80) / 2.5
                    cr.rectangle(tx, y + wh * 0.66, 70, 8); cr.fill(); cr.rectangle(tx + 32, y + wh * 0.66, 6, wh * 0.3); cr.fill()
                    cr.rectangle(tx - 26, y + wh * 0.72, 6, wh * 0.24); cr.fill(); cr.rectangle(tx + 90, y + wh * 0.72, 6, wh * 0.24); cr.fill()
                cr.set_source_rgba(0.5, 0.65, 0.75, 0.22); cr.rectangle(x + 8, y + 8, ww * 0.4, wh - 16); cr.fill()   # reflection
            S(cr, (0.22, 0.15, 0.1), 0.22, 0.5); cr.set_line_width(8)
            cr.move_to(x + ww / 2, y + 8); cr.line_to(x + ww / 2, y + wh - 8); cr.stroke()
            ac = (0.45, 0.12, 0.12)
            S(cr, ac, 0.98, 0.95); cr.rectangle(x - 26, y - 0.5 * PXM_Y, ww + 52, 0.5 * PXM_Y); cr.fill()
            S(cr, shade(ac, 0.75), 0.98, 0.95); cr.rectangle(x - 26, y - 14, ww + 52, 14); cr.fill()
        elif kind == 5:                                  # residential window with an iron grille
            ww, wh = 1.1 * PXM_X, 1.5 * PXM_Y
            x = bx + (CW / 2 - ww) / 2
            y = CH - 1.0 * PXM_Y - wh
            S(cr, fr, 0.6, 0.8); cr.rectangle(x - 22, y - 22, ww + 44, wh + 40); cr.fill()
            S(cr, shade(base, 0.7), 0.3, 0.9); cr.rectangle(x, y, ww, wh); cr.fill()
            glass(cr, x + 8, y + 8, ww - 16, wh - 8, curtain=True)
            S(cr, (0.08, 0.08, 0.08), 0.62, 0.4); cr.set_line_width(5)
            for q in range(1, 6):
                cr.move_to(x + q * ww / 6, y - 6); cr.line_to(x + q * ww / 6, y + wh + 6); cr.stroke()
            for q in (0.3, 0.7):
                cr.move_to(x - 6, y + wh * q); cr.line_to(x + ww + 6, y + wh * q); cr.stroke()
        elif kind in (0, 1):
            ww, wh = 2.3 * PXM_X, 2.5 * PXM_Y
            x = bx + (CW / 2 - ww) / 2
            y = CH - 0.25 * PXM_Y - wh
            S(cr, fr, 0.6, 0.8); cr.rectangle(x - 16, y - 16, ww + 32, wh + 16); cr.fill()
            S(cr, (0.25, 0.25, 0.25), 0.3, 0.5); cr.rectangle(x, y, ww, wh); cr.fill()
            if MODE == 'c':
                g = cairo.LinearGradient(x, y, x + ww * 0.6, y + wh)
                g.add_color_stop_rgb(0, 0.40, 0.45, 0.50); g.add_color_stop_rgb(0.5, 0.12, 0.12, 0.12)
                g.add_color_stop_rgb(1, 0.17, 0.15, 0.12)
                cr.set_source(g); cr.rectangle(x + 8, y + 8, ww - 16, wh - 16); cr.fill()
                cr.set_source_rgba(0.95, 0.78, 0.5, 0.14); cr.rectangle(x + 12, y + wh * 0.45, ww - 24, wh * 0.5); cr.fill()
                for kk in range(7):
                    cr.set_source_rgba(0.2 + random.random() * 0.5, 0.2 + random.random() * 0.3, 0.15 + random.random() * 0.3, 0.55)
                    cr.rectangle(x + 22 + kk * (ww - 44) / 7, y + wh * 0.6, (ww - 44) / 7 - 8, wh * 0.28); cr.fill()
            else:
                S(cr, None, 0.16, 0.06); cr.rectangle(x + 8, y + 8, ww - 16, wh - 16); cr.fill()
            S(cr, (0.18, 0.18, 0.18), 0.22, 0.4); cr.set_line_width(7)
            cr.move_to(x + ww * 0.62, y + 8); cr.line_to(x + ww * 0.62, y + wh - 8); cr.stroke()
            ac = rgbf(AWNINGS[(idx + bay + k * 3) % len(AWNINGS)])
            ay = y - 0.55 * PXM_Y
            for kk in range(14):
                S(cr, ac if kk % 2 == 0 else (0.88, 0.86, 0.80), 0.98, 0.95)
                cr.rectangle(x - 22 + kk * (ww + 44) / 14, ay, (ww + 44) / 14 + 1, 0.55 * PXM_Y); cr.fill()
            for kk in range(14):
                S(cr, shade(ac, 0.9), 0.98, 0.95)
                cr.arc(x - 22 + (kk + 0.5) * (ww + 44) / 14, ay + 0.55 * PXM_Y, (ww + 44) / 28, 0, math.pi); cr.fill()
        elif kind == 2:
            ww, wh = 1.3 * PXM_X, 2.5 * PXM_Y
            x = bx + (CW / 2 - ww) / 2
            y = CH - wh
            S(cr, shade(fr, 0.85), 0.62, 0.85)
            cr.rectangle(x - 24, y, ww + 48, wh); cr.fill()
            cr.arc(x + ww / 2, y, ww / 2 + 24, math.pi, 0); cr.fill()
            S(cr, (0.27, 0.16, 0.09), 0.3, 0.6)
            cr.rectangle(x, y, ww, wh); cr.fill()
            cr.arc(x + ww / 2, y, ww / 2, math.pi, 0); cr.fill()
            for kk in range(3):
                for side in (0, 1):
                    S(cr, (0.31, 0.19, 0.11), 0.34, 0.6)
                    cr.rectangle(x + 14 + side * (ww / 2 - 6), y + kk * wh / 3 + 16, ww / 2 - 22, wh / 3 - 28); cr.fill()
            S(cr, (0.7, 0.58, 0.3), 0.4, 0.3)
            cr.arc(x + ww / 2 - 14, y + wh * 0.55, 6, 0, 7); cr.fill()
            cr.arc(x + ww / 2 + 14, y + wh * 0.55, 6, 0, 7); cr.fill()
        else:
            ww, wh = 2.2 * PXM_X, 2.4 * PXM_Y
            x = bx + (CW / 2 - ww) / 2
            y = CH - wh
            S(cr, (0.5, 0.5, 0.5), 0.3, 0.7); cr.rectangle(x - 10, y - 10, ww + 20, wh + 10); cr.fill()
            S(cr, (0.58, 0.59, 0.58), 0.38, 0.5); cr.rectangle(x, y, ww, wh); cr.fill()
            for kk in range(int(wh // 12)):
                S(cr, (0.42, 0.43, 0.42), 0.36, 0.55); cr.rectangle(x, y + kk * 12 + 8, ww, 3); cr.fill()


def render_cell(draw, v, idx, k=0):
    """Returns colour (with baked AO/shadow), and the normal+roughness image."""
    global MODE
    base, shut, frame, style = v
    out = {}
    CH_, CW_ = RH, RW
    for MODE in ('c', 'h', 'r'):
        s = cairo.ImageSurface(cairo.FORMAT_ARGB32, RW, RH)
        cr = cairo.Context(s)
        if MODE == 'h':
            cr.set_source_rgb(0.5, 0.5, 0.5); cr.paint()
        elif MODE == 'r':
            cr.set_source_rgb(0.92, 0.92, 0.92); cr.paint()
        cr.scale(SC, SC)
        random.seed(idx * 7 + k * 101 + (draw is draw_ground))
        draw(cr, v, idx, k)
        out[MODE] = surf_to_np(s)
    MODE = 'c'
    CH, CW = CH_, CW_
    weather = 1.0 if style != 'modern' else 0.5
    pl = plaster(base, CH, CW, weather)[..., :3]
    a = out['c'][..., 3:4] / 255.0
    col = pl * (1 - a) + out['c'][..., :3] * a * (1 + 0.06 * fnoise(CH, CW, 0.5, 40)[..., None])
    # paint fading / dirt on everything
    dirt = 1 - 0.08 * weather * np.clip(fnoise(CH, CW, 2.4, 1, 24), 0, 1)
    col *= dirt[..., None]
    # relief in metres (+ plaster bumps)
    Hm = (out['h'][..., 0] / 255.0 - 0.5) * HSCALE + 0.003 * fnoise(CH, CW, 1.2, 8)
    # ambient occlusion from cavities
    Hb = cv2.GaussianBlur(Hm.astype(np.float32), (0, 0), 9)
    ao = 1 - np.clip((Hb - Hm) * 3.2, 0, 0.45)
    # soft shadow from a high sun (from above, slightly left)
    sh = np.zeros_like(Hm)
    H4 = Hm * 4.0
    for q in range(1, 30):
        src = np.roll(np.roll(H4, q, 0), q // 4, 1)
        sh = np.maximum(sh, np.clip((src - q * 0.019) - H4, 0, 0.04) / 0.04)
    sh = cv2.GaussianBlur(sh.astype(np.float32), (0, 0), 1.6)
    col *= (ao * (1 - 0.38 * sh))[..., None]
    # rain streaks below protruding sills/frames
    lip = np.clip((Hm - np.roll(Hm, 3, 0)) * 25, 0, 1)
    streak = cv2.GaussianBlur(lip.astype(np.float32), (0, 0), sigmaX=2, sigmaY=25)
    streak = np.roll(streak, 38, 0) * np.clip(fnoise(CH, CW, 1.0, 8, 60, aniso=(0.1, 1)) + 0.4, 0, 1)
    col *= (1 - 0.18 * weather * np.clip(streak * 3, 0, 1))[..., None]
    # normal map from the relief
    # gentle, band-limited relief: sharp 1-pixel steps make the normals sparkle and crawl
    # (aliasing) as the camera moves, so the relief is blurred and its slopes are capped
    Hs = cv2.GaussianBlur(Hm.astype(np.float32), (0, 0), 2.4)
    dhdu = np.clip((np.roll(Hs, -1, 1) - np.roll(Hs, 1, 1)) / (2 / (RW / 6.0)) * 0.35, -0.6, 0.6)
    dhdv = np.clip(-(np.roll(Hs, -1, 0) - np.roll(Hs, 1, 0)) / (2 / (RH / 3.2)) * 0.35, -0.6, 0.6)
    n = np.stack([-dhdu, -dhdv, np.ones_like(Hs)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    nr = np.concatenate([(n[..., :2] * 0.5 + 0.5) * 255, out['r'][..., :1]], -1)
    return col, nr


# Atlas 5120 x 2560: column = palette (8), rows 0-3 = upper-floor layouts, rows 4-7 = ground floors
atlas = np.zeros((RH * 8, RW * 8, 3), np.float32)
atlas_nr = np.zeros((RH * 8, RW * 8, 3), np.float32)
for i, v in enumerate(VARIANTS):
    for k in range(NV):
        for row, fn in ((k, draw_upper), (NV + k, draw_ground)):
            col, nr = render_cell(fn, v, i, k)
            atlas[row * RH:(row + 1) * RH, i * RW:(i + 1) * RW] = col
            atlas_nr[row * RH:(row + 1) * RH, i * RW:(i + 1) * RW] = nr
save(atlas, 'facades.jpg', 88)
save(atlas_nr, 'facades_nr.jpg', 92)


def normal_map(H, pxm, name, strength=1.0):
    """Tangent-space normal map from a height field in metres."""
    Hs = cv2.GaussianBlur(H.astype(np.float32), (0, 0), 1.0)
    dhdu = (np.roll(Hs, -1, 1) - np.roll(Hs, 1, 1)) / (2 / pxm) * strength
    dhdv = -(np.roll(Hs, -1, 0) - np.roll(Hs, 1, 0)) / (2 / pxm) * strength
    n = np.stack([-dhdu, -dhdv, np.ones_like(Hs)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    save((n * 0.5 + 0.5) * 255, name, 92)


# ---------------------------------------------------------------- roofs
def roof_tiles(n=1024):
    """Coppi (Ligurian terracotta tiles). 4 m x 4 m."""
    tw, th = 32, 64
    y, x = np.mgrid[0:n, 0:n].astype(np.float32)
    col = (x // tw).astype(int)
    row = ((y + (col % 2) * 0) // th).astype(int)
    fx = (x % tw) / tw
    fy = (y % th) / th
    cyl = np.sin(fx * np.pi) ** 0.6                       # half-cylinder profile
    edge = np.clip((fy - 0.82) / 0.18, 0, 1)              # overlap shadow
    rnd = rng.random((n // th + 1, n // tw + 1)).astype(np.float32)
    var = rnd[row % rnd.shape[0], col % rnd.shape[1]]
    base = np.array([168, 82, 52], np.float32)
    tint = np.stack([1 + 0.16 * (var - 0.5), 1 + 0.25 * (var - 0.5), 1 + 0.3 * (var - 0.5)], -1)
    lum = (0.55 + 0.55 * cyl) * (1 - 0.55 * edge)
    lum *= 1 + 0.08 * fnoise(n, n, 1.8, 2) + 0.05 * fnoise(n, n, 0.5, 80)
    moss = np.clip(fnoise(n, n, 2.5, 1, 20) * 2 - 0.9, 0, 1)[..., None]
    img = base * tint * lum[..., None]
    img = img * (1 - 0.6 * moss) + np.array([70, 72, 50]) * 0.6 * moss
    gap = (np.abs(fx - 0.0) < 0.04) | (np.abs(fx - 1) < 0.04)
    img[gap] *= 0.35
    save(img, 'roof_tiles.jpg')
    H = 0.03 * cyl - 0.025 * edge
    H[gap] -= 0.01
    normal_map(H, 256, 'roof_tiles_n.jpg')


def roof_slate(n=1024):
    """Ardesia (Ligurian slate). 4 m x 4 m."""
    tw, th = 128, 85
    y, x = np.mgrid[0:n, 0:n].astype(np.float32)
    row = (y // th).astype(int)
    xs = x + (row % 2) * tw / 2
    col = (xs // tw).astype(int)
    fx = (xs % tw) / tw
    fy = (y % th) / th
    rnd = rng.random((64, 64)).astype(np.float32)
    var = rnd[row % 64, col % 64]
    base = np.array([82, 88, 94], np.float32)
    lum = (0.8 + 0.3 * var) * (1 - 0.45 * np.clip((fy - 0.85) / 0.15, 0, 1))
    lum *= 1 + 0.1 * fnoise(n, n, 1.2, 4) + 0.06 * fnoise(n, n, 0.3, 60)
    img = base * lum[..., None]
    gap = (fx < 0.015) | (fx > 0.985) | (fy > 0.97)
    img[gap] *= 0.45
    save(img, 'roof_slate.jpg')
    H = -0.012 * np.clip((fy - 0.85) / 0.15, 0, 1) + 0.002 * fnoise(n, n, 1.2, 4) + 0.003 * var
    H[gap] -= 0.008
    normal_map(H, 256, 'roof_slate_n.jpg')


def roof_flat(n=1024):
    """Terrace: light concrete tiles with gravel. 6 m x 6 m."""
    tile = 85
    y, x = np.mgrid[0:n, 0:n].astype(np.float32)
    joint = ((x % tile) < 3) | ((y % tile) < 3)
    base = np.array([176, 168, 156], np.float32)
    lum = 1 + 0.09 * fnoise(n, n, 2.2, 1, 40) + 0.07 * fnoise(n, n, 0.2, 100)
    dirt = np.clip(fnoise(n, n, 2.6, 1, 16), 0, 1)
    img = base * lum[..., None] * (1 - 0.25 * dirt[..., None])
    img[joint] *= 0.7
    save(img, 'roof_flat.jpg')


# ---------------------------------------------------------------- ground
def asphalt_base(h, w):
    base = np.array([66, 67, 69], np.float32)
    lum = 1 + 0.06 * fnoise(h, w, 2.4, 1, 30) + 0.13 * fnoise(h, w, 0.0, 150) + 0.05 * fnoise(h, w, 1.0, 20)
    spots = (fnoise(h, w, 0.0, 200) > 0.55)
    img = base * lum[..., None]
    img[spots] *= 1.35
    patch = np.clip(fnoise(h, w, 3.0, 1, 10) * 3 - 1.6, 0, 1)[..., None]
    img = img * (1 - 0.3 * patch) + np.array([40, 41, 43]) * 0.3 * patch
    return img


def asphalt(n=1024):
    save(asphalt_base(n, n), 'asphalt.jpg')
    normal_map(0.0012 * fnoise(n, n, 0.0, 120) + 0.002 * fnoise(n, n, 2.0, 2, 40), 128, 'asphalt_n.jpg')


def road_marked(w=512, h=1024):
    """u across the road (0..1), v along 12 m: edge lines + 4.5 m dash centre line."""
    img = asphalt_base(h, w)
    paint = np.array([228, 226, 214], np.float32)
    x = np.arange(w)[None, :] / w
    yy = np.arange(h)[:, None] / h
    wear = (0.75 + 0.25 * fnoise(h, w, 1.0, 30)[..., None]).clip(0, 1)
    edge = ((np.abs(x - 0.05) < 0.012) | (np.abs(x - 0.95) < 0.012)) & np.ones((h, 1), bool)
    centre = (np.abs(x - 0.5) < 0.012) & (yy < 4.5 / 12)
    m = (edge | centre)[..., None] * wear
    img = img * (1 - m * 0.9) + paint * m * 0.9
    save(img, 'road_marked.jpg')


def stone_slabs(n=1024):
    """Old-town paving (lastricato): irregular stone slabs. 4 m x 4 m."""
    th = 128
    y, x = np.mgrid[0:n, 0:n].astype(np.float32)
    row = (y // th).astype(int)
    rr = rng.random(64)
    widths = [160, 192, 224, 256]
    # each row has its own offset and slab width
    off = (rr[row % 64] * 256)
    wsel = np.array(widths)[(row * 7) % 4]
    xs = (x + off) % n
    col = (xs // wsel).astype(int)
    fx = (xs % wsel) / wsel
    fy = (y % th) / th
    rnd = rng.random((64, 64)).astype(np.float32)
    var = rnd[row % 64, col % 64]
    base = np.array([150, 141, 128], np.float32)
    tone = np.stack([1 + 0.12 * (var - 0.5), 1 + 0.1 * (var - 0.5), 1 + 0.06 * (var - 0.5)], -1)
    lum = 1 + 0.09 * fnoise(n, n, 1.6, 3) + 0.07 * fnoise(n, n, 0.2, 90)
    img = base * tone * lum[..., None]
    joint = (fx < 0.02) | (fx > 0.98) | (fy < 0.025) | (fy > 0.975)
    img[joint] *= 0.5
    save(img, 'paving_stone.jpg')
    H = 0.004 * var + 0.0015 * fnoise(n, n, 1.6, 3)
    H[joint] -= 0.012
    normal_map(H, 256, 'paving_stone_n.jpg')


def sidewalk(n=1024):
    """Pink-grey porphyry/concrete tiles 40 cm (urban ground). 4 m x 4 m."""
    t = n // 10
    y, x = np.mgrid[0:n, 0:n].astype(np.float32)
    joint = ((x % t) < 3) | ((y % t) < 3)
    rnd = rng.random((10, 10)).astype(np.float32)
    var = rnd[(y // t).astype(int) % 10, (x // t).astype(int) % 10]
    base = np.array([176, 160, 150], np.float32)
    lum = (0.94 + 0.12 * var) * (1 + 0.06 * fnoise(n, n, 2, 1, 30) + 0.08 * fnoise(n, n, 0.1, 120))
    img = base * lum[..., None]
    img[joint] *= 0.72
    save(img, 'sidewalk.jpg')
    H = 0.0015 * var + 0.0005 * fnoise(n, n, 0.5, 60)
    H[joint] -= 0.005
    normal_map(H, 256, 'sidewalk_n.jpg')


def sand(n=1024):
    """Loano beach: fine light grey-beige sand. 6 m x 6 m."""
    base = np.array([206, 190, 160], np.float32)
    ripple = fnoise(n, n, 2.0, 6, 40, aniso=(1.0, 0.25))
    lum = 1 + 0.05 * fnoise(n, n, 2.4, 1, 20) + 0.05 * ripple + 0.09 * fnoise(n, n, 0.0, 200)
    peb = fnoise(n, n, 0.0, 180) > 0.62
    img = base * lum[..., None]
    img[peb] *= 0.82
    save(img, 'sand.jpg')


def grass(n=1024):
    """Mediterranean grass. 5 m x 5 m."""
    g1 = fnoise(n, n, 2.2, 1, 30)
    g2 = fnoise(n, n, 0.2, 100)
    dry = np.clip(fnoise(n, n, 2.8, 1, 12) * 1.5, -1, 1)[..., None]
    green = np.array([78, 108, 46], np.float32)
    straw = np.array([150, 140, 80], np.float32)
    img = green * (1 - 0.35 * (dry + 1) / 2) + straw * 0.35 * (dry + 1) / 2
    img = img * (1 + 0.12 * g1 + 0.18 * g2)[..., None]
    save(img, 'grass.jpg')


def forest(n=1024):
    """Hillside: leaf litter, scrub and rock (macchia mediterranea). 8 m x 8 m."""
    a = fnoise(n, n, 2.3, 1, 40)
    b = fnoise(n, n, 0.3, 80)
    rock = np.clip(fnoise(n, n, 2.6, 2, 30) * 2 - 0.8, 0, 1)[..., None]
    leaf = np.array([72, 82, 42], np.float32)
    soil = np.array([104, 86, 62], np.float32)
    stone = np.array([150, 146, 136], np.float32)
    m = ((a + 1) / 2)[..., None]
    img = leaf * m + soil * (1 - m)
    img = img * (1 - rock) + stone * rock
    img *= (1 + 0.2 * b)[..., None]
    save(img, 'forest.jpg')


def water_normals(n=1024):
    h = fnoise(n, n, 3.2, 2, 120, aniso=(1.0, 0.6)) + 0.25 * fnoise(n, n, 2.0, 30, 300)
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 6
    dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * 6
    nz = np.ones_like(h)
    l = np.sqrt(dx * dx + dy * dy + nz * nz)
    img = np.stack([(-dx / l) * 0.5 + 0.5, (-dy / l) * 0.5 + 0.5, (nz / l) * 0.5 + 0.5], -1) * 255
    save(img, 'water_normals.jpg', 85)


def palm_frond(w=512, h=256):
    """One Canary-palm frond with transparent background (RGBA)."""
    s = cairo.ImageSurface(cairo.FORMAT_ARGB32, w, h)
    cr = cairo.Context(s)
    cy = h / 2
    for i in range(70):
        t = i / 70
        x = 14 + t * (w - 30)
        y = cy + 18 * t * t
        L = ((1 - abs(t - 0.3) * 1.3) * h * 0.40 + 8) * (0.85 + 0.3 * random.random())
        for sgn in (-1, 1):
            g = 0.32 + 0.18 * random.random()
            cr.set_source_rgba(0.18 + 0.1 * random.random(), g, 0.12, 1)
            cr.set_line_width(4.5 - 2.5 * t)
            ang = sgn * (1.05 - 0.4 * t) + 0.25
            cr.move_to(x, y)
            cr.curve_to(x + L * 0.3, y + sgn * L * 0.3, x + L * 0.55 * math.cos(ang) + 20, y + sgn * L * 0.75,
                        x + L * 0.55 * math.cos(ang) + 30, y + sgn * L * 0.95)
            cr.stroke()
    cr.set_source_rgb(0.45, 0.42, 0.22); cr.set_line_width(7)
    cr.move_to(10, cy)
    for i in range(1, 21):
        t = i / 20
        cr.line_to(10 + t * (w - 20), cy + 18 * t * t)
    cr.stroke()
    a = surf_to_np(s)
    save(a, 'palm_frond.png')


def bark(n=256):
    """Palm trunk bark (diamond scars)."""
    y, x = np.mgrid[0:n, 0:n].astype(np.float32)
    d = (np.abs(((x + y) % 64) - 32) + np.abs(((x - y) % 64) - 32)) / 64
    base = np.array([112, 92, 70], np.float32)
    img = base * (0.6 + 0.6 * d)[..., None] * (1 + 0.1 * fnoise(n, n, 0.5, 20))[..., None]
    save(img, 'palm_bark.jpg')


def rail(w=256, h=512):
    """Railway track: u across 3.6 m, v along 2.4 m (4 sleepers)."""
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    u = x / w * 3.6 - 1.8
    vv = (y / h * 2.4) % 0.6
    img = np.array([118, 112, 104], np.float32) * (1 + 0.25 * fnoise(h, w, 0.0, 60))[..., None]
    img *= (1 + 0.1 * fnoise(h, w, 1.5, 2))[..., None]
    sleeper = (np.abs(u) < 1.3) & (vv < 0.24)
    img[sleeper] = np.array([96, 90, 84]) * (1 + 0.08 * fnoise(h, w, 0.5, 30))[sleeper][..., None]
    for rx in (-0.72, 0.72):
        r = np.abs(u - rx) < 0.05
        img[r] = np.array([150, 145, 140])
        img[np.abs(u - rx - 0.05) < 0.02] = np.array([60, 52, 46])
    save(img, 'rail.jpg')


def leaf_card(name, kind, n=512):
    """Foliage card (RGBA): a cluster of leaves / needles seen from outside the crown."""
    s = cairo.ImageSurface(cairo.FORMAT_ARGB32, n, n)
    cr = cairo.Context(s)
    random.seed(sum(map(ord, name)))
    cx = cy = n / 2
    pal = {'broad': ((0.20, 0.30, 0.12), (0.36, 0.46, 0.20)),
           'olive': ((0.34, 0.40, 0.30), (0.55, 0.60, 0.48)),
           'pine': ((0.15, 0.24, 0.10), (0.30, 0.40, 0.18))}[kind]
    # twigs
    cr.set_source_rgba(0.28, 0.22, 0.16, 1); cr.set_line_width(5)
    for k in range(6):
        a = random.random() * 6.28
        cr.move_to(cx, cy); cr.line_to(cx + math.cos(a) * n * 0.35, cy + math.sin(a) * n * 0.35); cr.stroke()
    cnt = {'broad': 1300, 'olive': 1700, 'pine': 340}[kind]
    for k in range(cnt):
        r = (random.random() ** 0.6) * n * 0.44
        a = random.random() * 6.28
        x, y = cx + math.cos(a) * r, cy + math.sin(a) * r
        t = random.random()
        lo, hi = pal
        shade_ = 0.55 + 0.45 * (1 - y / n) * random.random()
        cr.set_source_rgba(*[(lo[i] + (hi[i] - lo[i]) * t) * (0.7 + shade_ * 0.6) for i in range(3)], 1)
        if kind == 'pine':
            # needle tuft
            cr.set_line_width(1.6)
            for j in range(14):
                b = a + (random.random() - 0.5) * 2.2
                L = 18 + random.random() * 22
                cr.move_to(x, y); cr.line_to(x + math.cos(b) * L, y + math.sin(b) * L); cr.stroke()
        else:
            L = (26 if kind == 'broad' else 24) * (0.7 + random.random() * 0.6)
            W = L * (0.45 if kind == 'broad' else 0.2)
            cr.save(); cr.translate(x, y); cr.rotate(random.random() * 6.28)
            cr.move_to(-L / 2, 0); cr.curve_to(-L / 4, -W, L / 4, -W, L / 2, 0)
            cr.curve_to(L / 4, W, -L / 4, W, -L / 2, 0); cr.fill()
            cr.set_source_rgba(1, 1, 1, 0.12); cr.set_line_width(1)
            cr.move_to(-L / 2, 0); cr.line_to(L / 2, 0); cr.stroke()
            cr.restore()
    save(surf_to_np(s), name)


leaf_card('leaf_broad.png', 'broad'); leaf_card('leaf_olive.png', 'olive'); leaf_card('leaf_pine.png', 'pine')
roof_tiles(); roof_slate(); roof_flat(); rail()
asphalt(); road_marked(); stone_slabs(); sidewalk()
sand(); grass(); forest(); water_normals(); palm_frond(); bark()
