// Loano FPS - main
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import { VERSION, QUALITY, SPEEDS, SPAWN, BBOX, TERRAIN_MARGIN, ROOT } from './config.js';
import { parseOSM, project, unproject, AREA } from './geo.js';
import { loadOSM, loadDEM, loadPOI, getRawOSM, getRawPOI, clearCache, demSource } from './data.js';
import { collectPOIs, buildShops } from './shops.js';
import { loadAll, TEXTURES, setAnisotropy, loadCredits, applyScales, SCALE } from './assets.js';
import { Terrain, terrainMaterial } from './terrain.js';
import { prepareBuildings, buildBuildingMeshes, buildingMaterials, collisionEdges } from './buildings.js';
import { buildRoads, roadMaterials } from './roads.js';
import { buildProps } from './props.js';
import { collectVenues, buildVenues } from './venues.js';
import { Environment, createSea } from './environment.js';
import { Player, Input } from './player.js';
import { Minimap } from './minimap.js';
import { DoomMode } from './doom.js';
import { Weather, WX } from './weather.js';
import { AtmospherePass } from './atmosphere.js';
import { audioInit } from './audio.js';
import { ClothSystem } from './cloth.js';
import { buildProcgen } from './procgen.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const settings = Object.assign({ quality: 'medium', time: 18.0, sky: 'photo', sticks: true, sens: 1, invertY: false, fov: 70 },
  JSON.parse(localStorage.getItem('loano-fps-settings') || '{}'));
if (params.get('q') && QUALITY[params.get('q')]) settings.quality = params.get('q');
const save = () => localStorage.setItem('loano-fps-settings', JSON.stringify(settings));
const Q = QUALITY[settings.quality];

const status = (msg, frac) => {
  $('load-status').textContent = msg;
  if (frac !== undefined) $('load-bar').style.width = Math.round(frac * 100) + '%';
};
const tick = () => new Promise(r => setTimeout(r, 0));
$('version').textContent = VERSION;

async function start() {
  // ---------------------------------------------------------- renderer
  // logarithmic depth: roads 5 cm above the ground stay crisp from 10 cm to 30 km away
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', logarithmicDepthBuffer: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, Q.pixelRatio));
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = Q.shadows;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  $('view').appendChild(renderer.domElement);
  setAnisotropy(Math.min(8, renderer.capabilities.getMaxAnisotropy()));
  const scene = new THREE.Scene();
  const fx = new THREE.Scene();                      // drawn after the fog pass: rain, lamp halos
  const camera = new THREE.PerspectiveCamera(settings.fov, innerWidth / innerHeight, 0.1, 30000);

  // ---------------------------------------------------------- data
  status('Loading textures…', 0.02);
  const texP = loadAll(TEXTURES, (m) => status(m));
  const osmP = loadOSM((m) => status(m, 0.08));
  const [s0, w0] = unproject(AREA.ymin - TERRAIN_MARGIN, AREA.xmin - TERRAIN_MARGIN);
  const [n0, e0] = unproject(AREA.ymax + TERRAIN_MARGIN, AREA.xmax + TERRAIN_MARGIN);
  const demP = loadDEM(s0, w0, n0, e0, (m) => status(m));
  const poiP = loadPOI();
  const [TX, osmRes, dem, credits, poiEls] = await Promise.all([texP, osmP, demP, loadCredits(), poiP]);
  applyScales(TX);
  status(`Building the town (map from ${osmRes.source})…`, 0.3); await tick();
  const osm = parseOSM(osmRes.json);

  // ---------------------------------------------------------- world
  const T = new Terrain(Q.terrainCell);
  T.buildBase(dem, osm.coastChains, (m) => status(m, 0.35)); await tick();
  status('Levelling building plots…', 0.42); await tick();
  const blds = prepareBuildings(osm, T);
  status('Grading roads (cut and fill)…', 0.5); await tick();
  const roads = buildRoads(osm, T);
  T.applyStamps();
  roads.finalize();                                  // footpath terraces + carve the ground under every road
  status('Shaping the terrain…', 0.58); await tick();
  const splat = T.buildSplat(osm.areas);
  const ext = T.extentUniform();
  const terrain = T.buildMesh(terrainMaterial(TX, splat, ext, SCALE));
  scene.add(terrain);
  status('Raising the buildings…', 0.66); await tick();
  const bMats = buildingMaterials(TX);
  const bB = buildBuildingMeshes(blds, T);
  for (const m of bB.meshes(bMats)) scene.add(m);
  status('Paving the streets…', 0.74); await tick();
  const rr = roads.build(blds);
  for (const m of rr.B.meshes(roadMaterials(TX), { cast: false })) {
    if (m.name === 'fence' || m.name === 'metal') m.castShadow = true;
    scene.add(m);
  }
  if (rr.wires.length) {
    const wg = new THREE.BufferGeometry(); wg.setAttribute('position', new THREE.Float32BufferAttribute(rr.wires, 3));
    scene.add(new THREE.LineSegments(wg, new THREE.LineBasicMaterial({ color: 0x2a2d30 })));
  }
  status('Planting palms and opening the beach clubs…', 0.82); await tick();
  const venues = collectVenues(osm);
  const props = buildProps(osm, T, roads, blds, TX, Q, venues);
  scene.add(props);
  const vb = buildVenues(venues, T, roads, TX);
  scene.add(vb.group);
  status('Opening the shops…', 0.86); await tick();
  const pois = collectPOIs(osm, poiEls);
  const shops = buildShops(pois, blds, T);
  scene.add(shops.group);
  status('Hanging out the laundry…', 0.87); await tick();
  const cloths = new ClothSystem(scene, settings.quality === 'low' ? 16 : settings.quality === 'medium' ? 40 : 80);
  const pg = buildProcgen({ T, roads, blds, venues, TX, Q, cloths, quality: settings.quality });
  scene.add(pg.group);
  fx.add(pg.halos);

  const env = new Environment(renderer, scene, Q);
  status('Loading the sky…', 0.88);
  if (credits && credits.sky) await env.loadPhotoSky(ROOT + 'textures/' + credits.sky.file, credits.sky);
  env.setMode(settings.sky, settings.time);
  const sea = createSea(TX, T.depthTexture(), ext, env);
  scene.add(sea);

  // ---------------------------------------------------------- post-processing
  const weather = new Weather(scene, env, Q, settings.quality, fx);
  if (settings.weather && settings.weather !== 'auto') weather.set(settings.weather);
  // the scene target keeps its depth (log depth) for the fog and wet-reflection pass
  const pr = renderer.getPixelRatio();
  const rt = new THREE.WebGLRenderTarget(innerWidth * pr, innerHeight * pr, { type: THREE.HalfFloatType, samples: Q.antialias ? 4 : 0 });
  rt.depthTexture = new THREE.DepthTexture(innerWidth * pr, innerHeight * pr, THREE.FloatType);
  const composer = new EffectComposer(renderer, rt);
  // its second target needs a depth texture of its own (a clone would share the same GL texture)
  composer.renderTarget2.depthTexture = new THREE.DepthTexture(innerWidth * pr, innerHeight * pr, THREE.FloatType);
  composer.setPixelRatio(pr);
  composer.addPass(new RenderPass(scene, camera));
  const atmo = new AtmospherePass(camera, env, settings.quality);
  composer.addPass(atmo);
  const fxPass = new RenderPass(fx, camera); fxPass.clear = false; fxPass.clearDepth = false;
  composer.addPass(fxPass);
  if (settings.quality !== 'low') composer.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.14, 0.5, 0.92));
  composer.addPass(new OutputPass());

  // ---------------------------------------------------------- player
  status('Almost there…', 0.92); await tick();
  const player = new Player(camera, T, collisionEdges(blds).concat(vb.edges, rr.edges), roads.ways, rr.named, rr.passages, blds);
  const ui = { stickMove: $('stick-move'), stickLook: $('stick-look') };
  const input = new Input(renderer.domElement, ui);
  input.sens = settings.sens; input.invertY = settings.invertY;
  input.onLock = (on) => { $('mouselook').classList.toggle('on', on); $('mouselook').textContent = on ? 'Mouse look ON · right-click to release' : 'Mouse look OFF · right-click to look with the mouse'; };
  input.onLock(false);
  // spawn on the main road nearest to the seafront start point
  const [sx, sy] = project(SPAWN.lat, SPAWN.lon);
  let best = null, bd = Infinity;
  for (const w of roads.ways) {
    if (!w.S || w.rail || w.rank < 1) continue;
    for (let i = 0; i < w.S.length - 1; i++) {
      const d = Math.hypot(w.S[i].x - sx, w.S[i].y - sy);
      if (d < bd) { bd = d; best = [w.S[i], w.S[i + 1]]; }
    }
  }
  if (best && params.get('x') === null) {
    player.teleport(best[0].x, best[0].y);
    player.yaw = Math.atan2(-(best[1].x - best[0].x), best[1].y - best[0].y);
  } else player.teleport(+params.get('x') || sx, +params.get('y') || sy);
  if (params.get('yaw')) player.yaw = +params.get('yaw');
  if (params.get('pitch')) player.pitch = +params.get('pitch');

  const mini = new Minimap($('minimap'), $('bigmap-canvas'), T, osm, blds, roads.ways);

  // ---------------------------------------------------------- UI
  const speedBar = $('speeds');
  SPEEDS.forEach((s, i) => {
    const b = document.createElement('button');
    b.textContent = s.label; b.title = s.foot ? s.label + ' (on foot)' : `Drive at ${s.kmh} km/h`;
    b.onclick = (e) => { e.stopPropagation(); setSpeed(i); };
    speedBar.appendChild(b);
  });
  const setSpeed = (i) => {
    if (i === '+') i = Math.min(SPEEDS.length - 1, player.speedIdx + 1);
    else if (i === '-') i = Math.max(0, player.speedIdx - 1);
    if (SPEEDS[player.speedIdx].foot !== SPEEDS[i].foot) player.vel = 0;
    player.speedIdx = i;
    [...speedBar.children].forEach((b, k) => b.classList.toggle('on', k === i));
    $('mode').textContent = player.fly ? 'Flying' : SPEEDS[i].foot ? 'On foot' : 'Driving';
  };
  setSpeed(0);
  input.onSpeed = setSpeed;
  const toggleBig = (open) => {
    mini.bigOpen = open === undefined ? !mini.bigOpen : open;
    $('bigmap').classList.toggle('open', mini.bigOpen);
    if (mini.bigOpen) { document.exitPointerLock && document.exitPointerLock(); mini.drawBig(player.x, player.y, player.yaw); }
  };
  // ---- Doom mode
  scene.add(camera);                                 // the weapon view model hangs from the camera
  const D = (id) => $(id);
  const doom = new DoomMode({ scene, camera, player, T, cloths, ui: { root: D('doom'), hp: D('d-hp'), hpText: D('d-hptext'), lives: D('d-lives'),
    score: D('d-score'), kills: D('d-kills'), hi: D('d-hi'), weapon: D('d-weapon'), ammo: D('d-ammo'), slots: D('d-slots'),
    msg: D('d-msg'), vignette: D('d-vignette'), over: D('d-over'), overScore: D('d-overscore') } });
  const toggleDoom = () => {
    doom.toggle(); input.doom = doom.active;
    if (doom.active) { player.fly = false; setSpeed(0); }
    $('btn-doom').classList.toggle('on', doom.active);
  };
  $('btn-doom').onclick = (e) => { e.stopPropagation(); toggleDoom(); };
  input.onDigit = (n) => { if (!doom.active || n > 5) return false; doom.select(n - 1); return true; };
  input.onWheel = (d) => { if (!doom.active) return false; doom.cycle(d); return true; };
  const fb = $('d-fire');
  fb.addEventListener('pointerdown', (e) => { input.fireStick = true; e.preventDefault(); e.stopPropagation(); });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) fb.addEventListener(ev, () => { input.fireStick = false; });
  $('d-over').addEventListener('click', () => { if (doom.over) doom.reset(); });
  player.onUnstuck = () => { const t = $('street'); t.textContent = 'Unstuck: back to the street'; };

  input.onAction = (k) => {
    if (k === 'KeyF' && !doom.active) { player.fly = !player.fly; if (!player.fly) player.vz = 0; setSpeed(player.speedIdx); }
    if (k === 'KeyG') toggleDoom();
    if (k === 'KeyU') { player.unstick(); player.onUnstuck(); }
    if (k === 'KeyM') toggleBig();
    if (k === 'KeyH') $('help').classList.toggle('open');
    if (k === 'KeyN') mini.northUp = !mini.northUp;
    if (k === 'Escape') { toggleBig(false); $('help').classList.remove('open'); }
  };
  $('minimap').onclick = (e) => { e.stopPropagation(); toggleBig(true); };
  $('bigmap-canvas').onclick = (e) => {
    const [x, y] = mini.bigToWorld(e.clientX, e.clientY);
    player.teleport(x, y); toggleBig(false);
  };
  $('bigmap-close').onclick = () => toggleBig(false);
  $('zoom-in').onclick = (e) => { e.stopPropagation(); mini.zoom = Math.min(2.5, mini.zoom * 1.4); };
  $('zoom-out').onclick = (e) => { e.stopPropagation(); mini.zoom = Math.max(0.12, mini.zoom / 1.4); };
  $('btn-help').onclick = (e) => { e.stopPropagation(); $('help').classList.toggle('open'); };
  $('help').onclick = () => $('help').classList.remove('open');
  $('btn-settings').onclick = (e) => { e.stopPropagation(); $('settings').classList.toggle('open'); document.exitPointerLock && document.exitPointerLock(); };
  // settings panel
  const fmtTime = (t) => `${Math.floor(t)}:${String(Math.round((t % 1) * 60)).padStart(2, '0')}`;
  $('set-time').value = settings.time; $('set-time-v').textContent = fmtTime(settings.time);
  let timeTimer = 0;
  $('set-time').oninput = (e) => {
    settings.time = +e.target.value; $('set-time-v').textContent = fmtTime(settings.time);
    clearTimeout(timeTimer); timeTimer = setTimeout(() => { if (settings.sky !== 'photo') env.setTime(settings.time); save(); }, 60);
  };
  $('set-sky').value = env.photo ? settings.sky : 'dynamic';
  if (!env.photo) $('set-sky').disabled = true;
  const skyUI = () => { $('time-row').style.opacity = settings.sky === 'photo' && env.photo ? 0.4 : 1; $('set-time').disabled = settings.sky === 'photo' && !!env.photo; };
  skyUI();
  $('set-sky').onchange = (e) => { settings.sky = e.target.value; env.setMode(settings.sky, settings.time); skyUI(); save(); };
  // credits
  const cr = [];
  cr.push('<h3>Geography</h3><p>Map: © <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap contributors</a>, ODbL 1.0. Elevation: ' + (demSource.startsWith('TINITALY')
    ? 'Tarquini S., Isola I., Favalli M., Battistini A., Dotta G. (2023). <a href="https://doi.org/10.13127/tinitaly/1.1" target="_blank">TINITALY 1.1</a>, INGV, 10 m DEM, CC BY 4.0. Resampled to the game grid.'
    : '<a href="https://registry.opendata.aws/terrain-tiles/" target="_blank">AWS Terrain Tiles</a> (Mapzen; SRTM, EU-DEM and others).') + '</p>');
  if (credits) {
    cr.push('<h3>Textures and sky</h3>');
    if (credits.sky) cr.push(`<p><a href="${credits.sky.url}" target="_blank">${credits.sky.name}</a> · ${credits.sky.authors.join(', ')} · CC0</p>`);
    for (const t of credits.textures) cr.push(`<p><a href="${t.url}" target="_blank">${t.name}</a> · ${t.authors.join(', ')} · CC0 <span class="dim">(${t.use})</span></p>`);
    cr.push('<p class="dim">All from Poly Haven. Facades, foliage and water are generated by tools/gen_textures.py.</p>');
  } else cr.push('<p>All textures generated procedurally by tools/gen_textures.py.</p>');
  $('credits-body').innerHTML = cr.join('');
  $('btn-credits').onclick = () => $('credits').classList.add('open');
  $('credits-close').onclick = () => $('credits').classList.remove('open');
  $('set-weather').value = settings.weather || 'auto';
  $('set-weather').onchange = (e) => { settings.weather = e.target.value; weather.set(settings.weather); save(); };
  const unlock = () => { audioInit(); removeEventListener('pointerdown', unlock); removeEventListener('keydown', unlock); };
  addEventListener('pointerdown', unlock); addEventListener('keydown', unlock);
  $('set-quality').value = settings.quality;
  $('set-quality').onchange = (e) => { settings.quality = e.target.value; save(); location.reload(); };
  $('set-sticks').checked = settings.sticks;
  const applySticks = () => document.body.classList.toggle('nosticks', !settings.sticks);
  applySticks();
  $('set-sticks').onchange = (e) => { settings.sticks = e.target.checked; applySticks(); save(); };
  $('set-sens').value = settings.sens;
  $('set-sens').oninput = (e) => { settings.sens = input.sens = +e.target.value; save(); };
  $('set-invert').checked = settings.invertY;
  $('set-invert').onchange = (e) => { settings.invertY = input.invertY = e.target.checked; save(); };
  $('set-fov').value = settings.fov;
  $('set-fov').oninput = (e) => { settings.fov = camera.fov = +e.target.value; camera.updateProjectionMatrix(); save(); };
  $('btn-export').onclick = () => {
    const dl = (obj, name) => {
      if (!obj) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(obj)], { type: 'application/json' }));
      a.download = name; a.click();
    };
    dl(getRawOSM(), 'loano-osm.json');
    setTimeout(() => dl(getRawPOI(), 'loano-poi.json'), 400);
  };
  $('btn-refresh').onclick = async () => { await clearCache(); location.search = '?refresh'; };
  $('settings').onclick = (e) => e.stopPropagation();
  $('data-source').textContent = osmRes.source;
  const c = props.userData.counts;
  $('stats').textContent = `${blds.length} buildings · ${roads.ways.length} ways · ${c.trees + c.palms} trees · ${c.umbrellas} umbrellas · ${shops.count} shops & bars · ${venues.length} beach clubs (${vb.group.userData.signs} signs) · ${c.boats} boats · ${pg.counts.lamps} lamps · ${pg.counts.laundry} laundry racks · ${pg.counts.flags} flags`;

  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight);
  });

  $('loading').classList.add('done');
  setTimeout(() => $('loading').remove(), 1200);

  // ---------------------------------------------------------- loop
  const clock = new THREE.Clock();
  let acc = 0, frames = 0, fpsT = 0, nameT = 0;
  const loop = () => {
    const dt = Math.min(0.1, clock.getDelta());
    let inp = input.read(dt);
    if (doom.active && (doom.dead > 0 || doom.over)) inp = { ...inp, fwd: 0, side: 0, turn: 0, lookX: 0, lookY: 0, up: 0, jump: false };
    if (!mini.bigOpen) player.update(dt, inp);
    if (!mini.bigOpen) doom.update(dt, inp);
    env.follow(camera);
    weather.update(dt, camera, player);
    atmo.update(weather.fogParams());
    cloths.update(dt, camera);
    pg.update(Math.min(1, weather.cur.low + weather.cur.rain * 0.5));
    sea.update(dt);
    composer.render(dt);
    mini.draw(player.x, player.y, player.yaw);
    if (mini.bigOpen) { acc += dt; if (acc > 0.25) { acc = 0; mini.drawBig(player.x, player.y, player.yaw); } }
    $('speedo-v').textContent = Math.round(Math.abs(player.vel) * 3.6);
    nameT += dt;
    if (nameT > 0.3) {
      nameT = 0;
      $('street').textContent = player.streetName() || '';
      const [la, lo] = unproject(player.x, player.y);
      $('coords').textContent = `${la.toFixed(5)}, ${lo.toFixed(5)} · ${Math.round(player.z)} m a.s.l.`;
      $('weather').textContent = weather.label + (weather.wet > 0.05 && weather.cur.rain < 0.05 ? ' · wet streets' : '');
    }
    frames++; fpsT += dt;
    if (fpsT > 1) { $('fps').textContent = Math.round(frames / fpsT) + ' fps'; frames = 0; fpsT = 0; }
    requestAnimationFrame(loop);
  };
  window.__game = { weather, WX, atmo, cloths, pg, player, env, renderer, scene, camera, T, composer, venues, roads, rr, doom, shops };   // for debugging
  loop();
}

start().catch((e) => {
  console.error(e);
  status('Error: ' + e.message);
  $('load-status').classList.add('err');
});
