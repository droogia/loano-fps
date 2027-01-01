# Loano FPS

First-person 3D walk (and drive) through **Loano** (SV, Liguria) in the browser: real streets, buildings, beach, harbour and hills, built live from OpenStreetMap and terrain elevation data.

**Live:** https://droogia.github.io/loano-fps/

Version **v0.4**: rendering, navigation and a first game mode (Doom mode).

**Dev version (v0.5-dev):** https://droogia.github.io/loano-fps/dev/loano-fps.html — the work in progress, in `dev/`. It shares `textures/` and `data/` with the stable version, which stays as it is at the Live link above.

## Dev version (v0.5-dev)

The game rethought around seven techniques:

| Technique | What it does in Loano |
|---|---|
| Weather simulation | A slow automatic cycle (about 1.5–3.5 minutes per step) of clear sky, clouds, rain, thunderstorms and Ligurian sea fog. Fronts take ~20 s to roll in; rain soaks the streets, which then dry in the sun and wind. Wind veers and gusts; clouds drift; storms bring lightning bolts, flashes and thunder that arrives late with distance; rain and wind are heard. Settings ⚙ → Weather fixes one state. |
| Inverse kinematics | Two-bone IK with a procedural gait: ghouls, crabs, slugs and brutes keep their feet planted on the ground (slopes and steps included) and step when the body has moved on; arms reach and strike towards you. In Doom mode your own arms hold the weapon: both hands follow the grip and fore-end through recoil and bobbing. |
| Cloth simulation | Verlet cloth moved by the weather's wind: flags at the beach club gates, laundry hanging under the windows of the old blocks, the ghouls' torn shirts and the wraith's shroud. Only the cloths nearest to you are simulated. |
| Procedural geometry | Cast-iron street lamps along the roads, eave cornices and drainpipes on the old buildings, antennas on flat roofs, benches on the seafront, flagpoles, laundry racks, lightning bolts, rain. |
| Emissive maps | Windows light up one by one at night and in storms (warm or TV-blue), lamps glow with light pools and fog halos, lava cracks on the brutes, veins on the wraith, glowing spots on the slugs. Night needs the Dynamic sky in Settings. |
| Volumetric fog | Haze plus low sea fog ray-marched through the sun's shadow map: light shafts between buildings, glow towards the sun, fog that drifts with the wind and clears uphill. |
| Wet reflections | Rain darkens and polishes every surface, puddles spread as it keeps raining, raindrop ripples; puddles and soaked asphalt mirror buildings and lamps (screen-space reflections). |

Quality scales the heavy parts: **Low** uses analytic fog and no screen-space reflections (the wet look is kept), **Medium** 12 fog steps and 20 reflection steps, **High** 24 and 40 steps and more rain and cloth.

## What you get

- **Real map.** Every street, footpath, building, beach, park, wood, pier and the railway comes from OpenStreetMap, projected in metres, so all proportions are true.
- **Roads never sink into the ground.** After the cut and fill, the terrain is carved so that it can never rise above a road surface. A logarithmic depth buffer keeps road and ground apart at any distance, so roads no longer break up or flicker when you fly.
- **Real terrain.** The elevation model is INGV's TINITALY 10 m DEM, bundled in `data/dem.png` (the free 30 m AWS terrain tiles are the fallback). It is cut and filled where roads and buildings sit. Roads are level across their width and smoothed along their length, junctions share one height, and embankments blend back into the hillside. Footpaths become small walled terraces, like Ligurian *crêuze*. Junction heights are smoothed across the whole street network, and every junction is a flat plateau. Building plots are levelled pads. Covered passages through buildings (*voltini*) get an arched opening and a vaulted passage you can walk through. Short underpasses dip under the railway, and long tunnels are left out.
- **Buildings.** Footprints are extruded to the mapped height or number of floors. Where neither is mapped, a plausible height is chosen by building type. Facades use eight Ligurian palettes (ochre, salmon, Ligurian red, pale yellow, orange, pastel pink with trompe-l'oeil frames, plus two modern apartment blocks). They have shutters, cornices, balconies, shop fronts with awnings and arched doors, all with normal and roughness maps over real plaster. Roofs are hipped terracotta or slate, or flat terraces.
- **Seafront.** Palms along the promenade and boats moored stern-to along the marina piers. Every beach club mapped in OpenStreetMap (`leisure=beach_resort`) gets an entrance gate with its name on a sign, a wooden boardwalk down to the sea, and umbrellas and loungers in the club's colour. Beach outside the clubs is left free, and beaches mapped as *Spiaggia libera* get their own sign.
- **Realistic rendering.** Physically based materials, a photographic sky with real clouds (HDRI) and image-based lighting, soft sun shadows, filmic tone mapping and bloom. On High quality there is also ambient occlusion. The sea is turquoise in the shallows, with foam at the shoreline. A Dynamic sky mode adds a time-of-day slider instead of the photo sky.
- **Shops, bars, restaurants, hotels.** Every one mapped in OpenStreetMap gets a shopfront on its building: the real name on the sign, a lit window display matching the trade, an awning, outdoor tables for bars and restaurants, the green cross for pharmacies, the blue "T" for tobacconists, and tall signs for hotels. The points are downloaded on the first run (or read from `data/loano-poi.json`).
- **Facade variety.** Eight Ligurian palettes, each with four upper-floor layouts (flower pots on the sills, long balconies, laundry hung out to dry, loggias, roller shutters) and four ground-floor types (shops, cafés, doors with iron-barred windows, garages). Every building also gets its own plaster tint.
- **Railway.** Fenced on both sides (you can't cross it except at level crossings and underpasses), with catenary masts and the contact wire.
- **Roofs as seen from above.** Almost all roofs are hipped terracotta, including irregular footprints. Flat terraces are kept for sheds, shops, big boxes and some modern blocks. Gardens between the houses have trees.
- **Doom mode** (<kbd>G</kbd> or the ☠ button). Creatures invade Loano: ghouls, giant crabs from the beach, dive-bombing seagulls, acid-spitting sea slugs, stone brutes with molten cores and, once in a while, a **wraith**: a flying boss with torn bat wings that hurls fireballs. Creatures are skinned with CC0 photo textures, approach at walking pace, mostly from where you can see them, wind up before they strike, and red arrows round the crosshair show the ones close behind you (purple for the wraith). Five textured weapons (Pistol, Rifle, Machine gun, Minigun, RPG), a score, a best score and 3 lives with a health bar. Defeated creatures drop health and ammo, and you can also run them over at driving speed. Sounds are synthesized live, with no audio files.
- **Moving around.** Walk, Run, or drive at 25, 50, 75, 100, 125 or 150 km/h. There is also a fly mode, and you collide with buildings.
- **Two sets of on-screen sticks** (move and look), working with touch or a mouse. You can also use keyboard and mouse (pointer lock) or a gamepad (two sticks).
- **Map.** A minimap (heading-up or north-up, with zoom) shows the street name you are on. The full map lets you click to teleport.

## Controls

| Input | Action |
|---|---|
| Right-click | mouse look on / off (off by default: keyboard only) |
| W A S D, ↑ ↓ | move / strafe; driving: A D steer, S brakes |
| ← →, Q E | turn left / right |
| PgUp PgDn, R V | look up / down (Home levels the view) |
| Left on-screen stick | move |
| Right on-screen stick | look around |
| 1 … 8 | Walk, Run, 25, 50, 75, 100, 125, 150 km/h |
| Mouse wheel, + − | next / previous speed |
| Shift | run while walking |
| Space | jump (flying: up) |
| F | fly mode (Space / C up / down) |
| M | full map, click to teleport |
| N | minimap north-up / heading-up |
| U | unstuck: back to the nearest street |
| G | Doom mode on / off |
| Doom mode: 1 … 5, wheel | Pistol, Rifle, Machine gun, Minigun, RPG |
| Doom mode: left click, Ctrl, Enter, gamepad RT | fire |
| H | help |
| Gamepad | left stick move, right stick look, LB/RB speed, Y fly, Start map, triggers throttle/brake |

The settings panel (⚙) has sky mode, time of day, quality (Low / Medium / High), field of view, look sensitivity, invert Y, on-screen sticks, map data export and credits.

## Map data

The OpenStreetMap data for Loano is bundled in `data/loano-osm.json` (exported 2026-12-13), so the game loads it directly. If that file is missing, the page downloads the data for the area from an Overpass server, then caches it in the browser. To refresh the bundled file with newer OpenStreetMap edits:

1. Open the game and wait for it to load.
2. Open ⚙, then **Export map data**. This saves `loano-osm.json` and `loano-poi.json` (shops, bars, hotels).
3. Put both files in `data/` and commit them. From then on the game loads `data/loano-osm.json` first.

URL options: `?q=low|medium|high` sets quality, `?refresh` re-downloads the map, `?flat` turns off elevation, and `?mock` loads a synthetic test map (not Loano) for offline testing.

## Files

| Path | What |
|---|---|
| `loano-fps.html` | the game page (UI, styles, import map for three.js) |
| `index.html` | helper that opens `loano-fps.html` (GitHub Pages entry point) |
| `js/` | game modules: `main`, `config`, `geo` (projection, OSM parsing, coastline), `data` (OSM, elevation), `terrain` (heightfield, cut & fill, splat), `roads`, `buildings`, `props` (trees, palms, umbrellas, boats), `venues` (beach club gates, signs, boardwalks), `environment` (sky, sun, sea), `player` (movement, collisions, input), `minimap`, `shops` (shopfronts and signs), `doom` (Doom mode game logic), `doom_models` (creatures and weapons), `audio` (synthesized sounds), `assets`, `util` |
| `textures/` | all textures; `credits.json` lists the photo ones and their real-world size |
| `tools/gen_textures.py` | generates facades, foliage, water and the fallback textures (`python3 tools/gen_textures.py`) |
| `dev/` | the dev version: `dev/loano-fps.html` and its `dev/js/` modules, including `weather`, `atmosphere` (fog + wet reflections pass), `cloth`, `ik`, `arms`, `procgen` |
| `tools/import_polyhaven.py` | downloads the CC0 Poly Haven textures and sky into `textures/` |
| `tools/make_dem.py` | builds `data/dem.png` / `data/dem.json` from TINITALY tile w48540 |
| `tools/make_mock.py` | writes `data/mock-osm.json`, the offline test map |

Any texture can be replaced by your own photo with the same file name (for example a facade shot in Loano). Photo textures need their size in metres in `textures/credits.json`.

Run it locally through a web server, not as `file://`, for example `python -m http.server`, then open http://localhost:8000/.

## Credits

- Map data © OpenStreetMap contributors, ODbL 1.0
- Elevation: Tarquini S., Isola I., Favalli M., Battistini A., Dotta G. (2023). TINITALY 1.1, INGV, https://doi.org/10.13127/tinitaly/1.1, CC BY 4.0 (fallback: AWS Terrain Tiles)
- Textures and sky: Poly Haven, CC0 (full list in the in-game Credits and `textures/credits.json`)
- three.js (MIT)

## Version history

- **v0.5-dev** (in `dev/`): weather simulation, inverse kinematics, cloth simulation, procedural town furniture, emissive maps, volumetric fog, wet reflections.
- **v0.4**: facades no longer shimmer with a dotted pattern when you move; Doom mode: slower creatures spawning farther away and mostly in view, melee wind-up, threat arrows, fewer seagulls, the new wraith boss, creatures and weapons rebuilt with Poly Haven textures.
- **v0.3**: Doom mode; shopfronts with real names from OpenStreetMap; 64-cell facade atlas with per-building tint; no more getting trapped inside buildings (archway-only crossing in passages, automatic eject, stuck detector, U key).
- **v0.2**: roads never hidden by the terrain (carving + logarithmic depth); building passages; smoothed junctions; fenced railway with underpasses, masts and wire; collisions in every mode (also flying), never landing inside a building; right-click mouse look; sharper minimap; terracotta hipped roofs on most buildings; garden trees; rock groynes.
- **v0.1**: base structure, which covers rendering of terrain, roads, buildings, beach, harbour and vegetation, plus navigation (walk, run, six driving speeds, fly), twin sticks, gamepad, minimap and full map; TINITALY 10 m elevation bundled; beach club entrances with name signs.
