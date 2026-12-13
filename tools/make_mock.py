#!/usr/bin/env python3
"""Synthetic Overpass-style test map (data/mock-osm.json), used with loano-fps.html?mock
to test the renderer without network access. It is NOT Loano: just a coast, a grid town,
a hill road with hairpins, a beach, a marina and a railway."""
import json, math, os, random

random.seed(7)
LAT0, LON0 = (44.1135 + 44.1445) / 2, (8.2340 + 8.2810) / 2
MX = 111320 * math.cos(math.radians(LAT0)); MY = 110574
els, nid, wid = [], [1], [1]


def node(x, y, tags=None):
    i = nid[0]; nid[0] += 1
    e = {'type': 'node', 'id': i, 'lat': LAT0 + y / MY, 'lon': LON0 + x / MX}
    if tags: e['tags'] = tags
    els.append(e); return i


def way(ids, tags):
    i = wid[0]; wid[0] += 1
    els.append({'type': 'way', 'id': i, 'nodes': ids, 'tags': tags}); return i


def coast_y(x):
    return -700 + x * 0.18 + 25 * math.sin(x / 260)


# coastline W -> E (land on the left = north)
cn = [node(x, coast_y(x)) for x in range(-2200, 2201, 40)]
way(cn, {'natural': 'coastline'})
# beach polygon between the coast and the promenade
top = [node(x, coast_y(x) + 55) for x in range(-1500, 1501, 50)]
bot = [node(x, coast_y(x) + 3) for x in range(1500, -1501, -50)]
ring = top + bot
way(ring + [ring[0]], {'natural': 'beach'})
# beach clubs (stabilimenti balneari) with gaps of free beach, plus one mapped only as a node
for k, (x0, x1, nm) in enumerate([(-1400, -1250, 'Bagni Marina'), (-1180, -1020, 'Bagni Lido'), (-700, -560, 'Bagni Aurora'),
                                   (-480, -330, 'Bagni Gabbiano'), (100, 260, 'Bagni Miramare'), (600, 760, 'Bagni Sole e Mare')]):
    pts = [(x0, coast_y(x0) + 8), (x1, coast_y(x1) + 8), (x1, coast_y(x1) + 54), (x0, coast_y(x0) + 54)]
    ids = [node(*p) for p in pts]
    way(ids + [ids[0]], {'leisure': 'beach_resort', 'name': nm})
node(1050, coast_y(1050) + 40, {'leisure': 'beach_resort', 'name': 'Bagni Sirena'})
# promenade + seafront road
prom = [node(x, coast_y(x) + 62) for x in range(-1600, 1601, 40)]
way(prom, {'highway': 'pedestrian', 'name': 'Passeggiata a mare'})
sea_rd = [node(x, coast_y(x) + 78) for x in range(-1600, 1601, 40)]
way(sea_rd, {'highway': 'secondary', 'name': 'Lungomare'})
# grid town: streets parallel and perpendicular to the coast (shared nodes at junctions)
grid = {}
for i in range(-12, 13):
    for j in range(1, 9):
        x = i * 120; y = coast_y(x) + 78 + j * 95
        grid[i, j] = node(x, y)
for j in range(1, 9):
    way([grid[i, j] for i in range(-12, 13)], {'highway': 'tertiary' if j == 3 else 'residential', 'name': 'Via %d' % j})
for i in range(-12, 13):
    ids = [sea_rd[min(len(sea_rd) - 1, max(0, (i * 120 + 1600) // 40))]] + [grid[i, j] for j in range(1, 9)]
    way(ids, {'highway': 'residential', 'name': 'Via Traversa %d' % (i + 13)})
# buildings in the blocks
for i in range(-12, 12):
    for j in range(1, 8):
        x0 = i * 120 + 12
        ya = coast_y(i * 120) + 78 + j * 95; yb = coast_y((i + 1) * 120) + 78 + j * 95
        road = lambda x: ya + (yb - ya) * (x - i * 120) / 120
        for k in range(3):
            w = 26 + random.random() * 6; d = 18 + random.random() * 10
            bx = x0 + k * 33; by = road(bx) + 10 + random.random() * 4
            sk = (yb - ya) / 120
            pts = [(bx, by), (bx + w, by + w * sk), (bx + w, by + w * sk + d), (bx, by + d)]
            if random.random() < 0.2:
                pts = [(bx, by), (bx + w, by + w * sk), (bx + w, by + w * sk + d), (bx + w / 2, by + w * sk / 2 + d), (bx + w / 2, by + d + 14), (bx, by + d + 14)]
            ids = [node(*p) for p in pts]
            tg = {'building': random.choice(['yes', 'apartments', 'residential', 'house'])}
            if random.random() < 0.3: tg['building:levels'] = str(random.randint(2, 8))
            way(ids + [ids[0]], tg)
# a hill road with hairpins going up north from the town
pts = []
x, y = 300, coast_y(300) + 78 + 8 * 95
for leg in range(6):
    for s in range(12):
        pts.append((x + (s * 25 if leg % 2 == 0 else (11 - s) * 25), y + leg * 45 + s * 3))
hill = [grid[2, 8]] + [node(*p) for p in pts]
way(hill, {'highway': 'tertiary', 'name': 'Strada del Monte'})
# a footpath straight up the hill
path = [node(-500, coast_y(-500) + 78 + 8 * 95 + k * 30) for k in range(20)]
way([grid[-4, 8]] + path, {'highway': 'path'})
# villas along the hill road
for k in range(10):
    p = pts[k * 6]
    bx, by = p[0] + 10, p[1] + 14
    ids = [node(bx, by), node(bx + 16, by), node(bx + 16, by + 12), node(bx, by + 12)]
    way(ids + [ids[0]], {'building': 'house'})
# forest on the hills
f = [node(-2000, 600), node(2000, 600), node(2000, 1600), node(-2000, 1600)]
way(f + [f[0]], {'landuse': 'forest'})
r = [node(-1500, coast_y(-1500) + 80), node(1500, coast_y(1500) + 80), node(1500, coast_y(1500) + 840), node(-1500, coast_y(-1500) + 840)]
way(r + [r[0]], {'landuse': 'residential'})
# park
pk = [node(-360, coast_y(-360) + 280), node(-250, coast_y(-250) + 280), node(-250, coast_y(-250) + 360), node(-360, coast_y(-360) + 360)]
way(pk + [pk[0]], {'leisure': 'park'})
# marina: breakwater + piers in the sea, east side
mx = 1700
m = [node(mx, coast_y(mx) - 5), node(mx + 350, coast_y(mx + 350) - 5), node(mx + 350, coast_y(mx + 350) - 260), node(mx, coast_y(mx) - 260)]
way(m + [m[0]], {'leisure': 'marina'})
bw = [node(mx - 10, coast_y(mx - 10)), node(mx - 10, coast_y(mx) - 280), node(mx + 380, coast_y(mx + 380) - 280)]
way(bw, {'man_made': 'breakwater'})
for k in range(4):
    px = mx + 60 + k * 75
    way([node(px, coast_y(px) + 2), node(px, coast_y(px) - 200)], {'man_made': 'pier'})
# railway behind the town
rl = [node(x, coast_y(x) + 78 + 8 * 95 + 40) for x in range(-2200, 2201, 50)]
way(rl, {'railway': 'rail'})
# shops, bars and a hotel along the seafront road
for k, (nm, tg) in enumerate([('Bar Sport', {'amenity': 'bar'}), ('Farmacia Centrale', {'amenity': 'pharmacy'}),
                               ('Pizzeria da Mario', {'amenity': 'restaurant', 'cuisine': 'pizza'}), ('Tabacchi n. 3', {'shop': 'tobacco'}),
                               ('Gelateria Polo Nord', {'amenity': 'ice_cream'}), ('Hotel Miramare', {'tourism': 'hotel', 'stars': '3'}),
                               ('Boutique Elena', {'shop': 'clothes'}), ('Panificio Rossi', {'shop': 'bakery'}), ('Caffè del Porto', {'amenity': 'cafe'})]):
    x = -1300 + k * 120 + 40
    tags = {'name': nm}; tags.update(tg)
    node(x, coast_y(x) + 78 + 95 + 14, tags)
# mapped palms on the promenade
for x in range(-1500, 1500, 18):
    node(x, coast_y(x) + 70, {'natural': 'tree', 'genus': 'Phoenix'})

os.makedirs(os.path.join(os.path.dirname(__file__), '..', 'data'), exist_ok=True)
with open(os.path.join(os.path.dirname(__file__), '..', 'data', 'mock-osm.json'), 'w') as fh:
    json.dump({'version': 0.6, 'generator': 'make_mock.py', 'elements': els}, fh)
print(len(els), 'elements')
