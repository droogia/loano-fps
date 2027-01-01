// Loano FPS - Doom mode: creatures invade Loano. Five weapons, score, health and lives.
import * as THREE from 'three';
import { SFX, audioInit } from './audio.js';
import { makeCreature, makeWeapon, glow, auraTexture } from './doom_models.js';
import { Gait } from './ik.js';
import { Cloth } from './cloth.js';
import { makeArms } from './arms.js';

const WEAPONS = [
  { id: 'pistol',  name: 'Pistol',      dmg: 30,  rate: 3.5, auto: false, spread: 0.010, start: Infinity, max: Infinity, kick: 0.05, sfx: 'pistol' },
  { id: 'rifle',   name: 'Rifle',       dmg: 85,  rate: 1.4, auto: false, spread: 0.002, start: 20, max: 60, kick: 0.09, sfx: 'rifle' },
  { id: 'mg',      name: 'Machine gun', dmg: 18,  rate: 11,  auto: true,  spread: 0.028, start: 150, max: 400, kick: 0.025, sfx: 'mg', tracer: true },
  { id: 'minigun', name: 'Minigun',     dmg: 14,  rate: 26,  auto: true,  spread: 0.05,  start: 300, max: 900, kick: 0.012, sfx: 'minigun', tracer: true, spin: 0.7 },
  { id: 'rpg',     name: 'RPG',         dmg: 240, rate: 0.9, auto: false, spread: 0.004, start: 6,  max: 20, kick: 0.14, sfx: 'rpg', rocket: true, radius: 7 },
];
// speeds in m/s (a brisk human walk is 1.5): they come at you, but you have time to aim
const TYPES = {
  ghoul:   { hp: 60,  speed: 1.7,  dmg: 10, reach: 1.5, score: 100,  r: 0.45, h: 1.05, weight: 5, windup: 0.55 },
  crab:    { hp: 75,  speed: 2.3,  dmg: 12, reach: 1.9, score: 120,  r: 0.9,  h: 0.55, weight: 4, beach: true, windup: 0.5 },
  gull:    { hp: 25,  speed: 7,    dmg: 6,  reach: 1.4, score: 150,  r: 0.55, h: 0,    weight: 1.2, fly: true, max: 2 },
  spitter: { hp: 90,  speed: 1.5,  dmg: 14, reach: 1.6, score: 250,  r: 0.7,  h: 0.7,  weight: 2, ranged: true, from: 4 },
  brute:   { hp: 340, speed: 1.25, dmg: 28, reach: 2.4, score: 450,  r: 1.1,  h: 1.6,  weight: 1, from: 8, windup: 0.85, max: 2 },
  // the wraith: rare flying boss, at most one at a time and one a minute
  wraith:  { hp: 450, speed: 6,    dmg: 25, reach: 2.2, score: 1000, r: 1.1,  h: 0.5,  weight: 0.4, fly: true, from: 10, max: 1, boss: true },
};

const std = (c, extra = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.75, ...extra });

function flashTexture() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const c = cv.getContext('2d'), gr = c.createRadialGradient(32, 32, 2, 32, 32, 30);
  gr.addColorStop(0, 'rgba(255,255,230,1)'); gr.addColorStop(0.3, 'rgba(255,200,80,0.9)'); gr.addColorStop(1, 'rgba(255,120,0,0)');
  c.fillStyle = gr; c.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// ---------------------------------------------------------------- particles
class Particles {
  constructor(scene, n = 600) {
    this.n = n; this.pos = new Float32Array(n * 3); this.col = new Float32Array(n * 3); this.vel = new Float32Array(n * 3); this.life = new Float32Array(n);
    this.g = new THREE.BufferGeometry();
    this.g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    const cv = document.createElement('canvas'); cv.width = cv.height = 32;
    const cx = cv.getContext('2d'), gr = cx.createRadialGradient(16, 16, 1, 16, 16, 15);
    gr.addColorStop(0, '#fff'); gr.addColorStop(0.6, 'rgba(255,255,255,0.8)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    cx.fillStyle = gr; cx.fillRect(0, 0, 32, 32);
    this.pts = new THREE.Points(this.g, new THREE.PointsMaterial({ size: 0.12, vertexColors: true, sizeAttenuation: true, map: new THREE.CanvasTexture(cv), alphaTest: 0.3, transparent: true, depthWrite: false }));
    this.pts.frustumCulled = false; scene.add(this.pts); this.i = 0;
    for (let k = 0; k < n; k++) this.pos[k * 3 + 1] = -9999;
  }
  burst(p, color, count, speed, up = 2) {
    const c = new THREE.Color(color);
    for (let k = 0; k < count; k++) {
      const i = this.i = (this.i + 1) % this.n;
      this.pos.set([p.x, p.y, p.z], i * 3);
      this.vel.set([(Math.random() - 0.5) * speed, Math.random() * speed * 0.6 + up * Math.random(), (Math.random() - 0.5) * speed], i * 3);
      const f = 0.7 + Math.random() * 0.5; this.col.set([c.r * f, c.g * f, c.b * f], i * 3);
      this.life[i] = 0.5 + Math.random() * 0.6;
    }
  }
  update(dt) {
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      if (this.life[i] <= 0) { this.pos[i * 3 + 1] = -9999; continue; }
      this.vel[i * 3 + 1] -= 9.8 * dt;
      for (let k = 0; k < 3; k++) this.pos[i * 3 + k] += this.vel[i * 3 + k] * dt;
    }
    this.g.attributes.position.needsUpdate = true; this.g.attributes.color.needsUpdate = true;
  }
}

// ---------------------------------------------------------------- Doom mode
export class DoomMode {
  constructor({ scene, camera, player, T, ui, cloths }) {
    this.cloths = cloths;
    this.scene = scene; this.cam = camera; this.player = player; this.T = T; this.ui = ui;
    this.active = false;
    this.root = new THREE.Group(); scene.add(this.root);
    this.particles = new Particles(scene);
    this.views = WEAPONS.map(w => makeWeapon(w.id));
    // real-size weapons scaled to 45 % and held close: they never poke through a wall you stand against
    this.viewRoot = new THREE.Group(); this.viewRoot.position.set(0.11, -0.105, -0.2); this.viewRoot.scale.setScalar(0.45); this.viewRoot.visible = false;
    for (const v of this.views) { v.visible = false; this.viewRoot.add(v); }
    camera.add(this.viewRoot);
    this.arms = makeArms(this.viewRoot);              // IK arms holding the weapon
    this.flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: flashTexture(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    this.flash.scale.setScalar(0.12); this.flash.visible = false; this.viewRoot.add(this.flash);
    this.light = new THREE.PointLight(0xffc070, 0, 14, 2); this.viewRoot.add(this.light);
    this.tracers = []; this.rockets = []; this.acid = []; this.pickups = []; this.fx = [];
    this.hi = +(localStorage.getItem('loano-fps-hiscore') || 0);
  }
  toggle(on = !this.active) {
    this.active = on;
    audioInit();
    this.ui.root.classList.toggle('on', on);
    this.viewRoot.visible = on;
    if (on) this.reset(); else this.clear();
  }
  reset() {
    this.clear();
    this.hp = 100; this.lives = 3; this.score = 0; this.kills = 0;
    this.ammo = WEAPONS.map(w => w.start);
    this.cur = 0; this.cool = 0; this.spin = 0; this.spawnT = 4; this.bossT = 0; this.kick = 0; this.hurtT = 0; this.dead = 0; this.over = false;
    this.select(0); this.hud();
    this.ui.over.classList.remove('on');
    this.msg('Creatures are coming. Survive!', 2.5);
  }
  clear() {
    for (const c of this.creatures || []) this.removeCreature(c);
    for (const r of [...this.rockets, ...this.acid, ...this.pickups, ...this.fx]) this.scene.remove(r.obj);
    for (const t of this.tracers) this.scene.remove(t.obj);
    for (const el of this.arrows || []) el.style.opacity = 0;
    this.creatures = []; this.rockets = []; this.acid = []; this.pickups = []; this.fx = []; this.tracers = [];
  }
  select(i) {
    if (i < 0 || i >= WEAPONS.length) return;
    this.cur = i; this.spin = 0;
    this.views.forEach((v, k) => v.visible = k === i);
    this.kick = -0.25;                                      // raise animation
    this.hud();
  }
  cycle(d) {
    for (let k = 1; k <= WEAPONS.length; k++) {
      const i = (this.cur + (d === '+' ? k : -k) + WEAPONS.length * 2) % WEAPONS.length;
      if (this.ammo[i] > 0) { this.select(i); return; }
    }
  }

  // ---- helpers
  forward() { const v = new THREE.Vector3(0, 0, -1).applyQuaternion(this.cam.quaternion); return v; }
  blocked(a, b) {                                           // line of sight against buildings and terrain
    const d = a.distanceTo(b), n = Math.ceil(d / 1.5);
    for (let i = 1; i < n; i++) {
      const t = i / n, x = a.x + (b.x - a.x) * t, y3 = a.y + (b.y - a.y) * t, z = a.z + (b.z - a.z) * t;
      const bd = this.player.buildingAt(x, -z);
      if (bd && y3 < bd.top) return true;
      if (y3 < this.T.heightAt(x, -z) - 0.2) return true;
    }
    return false;
  }
  groundAt(x, y) { return this.player.ground(x, y); }

  // ---- spawning
  spawn() {
    const p = this.player, f = this.forward();
    const maxN = Math.min(18, 4 + Math.floor(this.kills / 5));
    if (this.creatures.length >= maxN) return;
    const alive = {}; for (const c of this.creatures) if (!c.dying) alive[c.kind] = (alive[c.kind] || 0) + 1;
    const nearSea = this.T.distSeaAt(p.x, p.y) < 160;
    const ok = (k, t) => (!t.from || this.kills >= t.from) && !(t.beach && !nearSea) && !(t.max && (alive[k] || 0) >= t.max) && !(t.boss && this.bossT > 0);
    const pool = Object.entries(TYPES).filter(([k, t]) => ok(k, t));
    let total = 0; for (const [, t] of pool) total += t.weight;
    let r = Math.random() * total, kind = 'ghoul';
    for (const [k, t] of pool) if ((r -= t.weight) < 0) { kind = k; break; }
    const T = TYPES[kind];
    const fwdA = Math.atan2(f.x, f.z);                      // map heading of the view (x = sin, y = -cos)
    for (let tries = 0; tries < 20; tries++) {
      // half of them in front of you, a quarter on the sides, a quarter behind; 45-80 m away
      const q = Math.random(), side = Math.random() < 0.5 ? -1 : 1;
      const off = q < 0.5 ? (Math.random() - 0.5) * 2.4 : q < 0.75 ? side * (1.2 + Math.random() * 0.9) : Math.PI + (Math.random() - 0.5) * 2;
      const ang = fwdA + off;
      const dist = T.boss ? 80 + Math.random() * 30 : 45 + Math.random() * 35;
      const x = p.x + Math.sin(ang) * dist, y = p.y - Math.cos(ang) * dist;
      const ds = this.T.distSeaAt(x, y);
      if (T.beach ? (ds < 2 || ds > 45) : ds < 3) continue;
      if (p.buildingAt(x, y)) continue;
      const g = this.groundAt(x, y);
      if (!T.fly && Math.abs(g - p.z) > 14) continue;
      this.addCreature(kind, x, y, T.fly ? Math.max(g, p.z) + (T.boss ? 22 : 12) + Math.random() * 8 : g);
      if (T.boss) { this.bossT = 60; this.msg('⚠ A WRAITH IS COMING', 3); SFX.growl('wraith', 10); }
      return;
    }
  }
  addCreature(kind, x, y, z) {
    const obj = makeCreature(kind), T = TYPES[kind];
    const scale = kind === 'gull' ? 1.2 : kind === 'wraith' ? 1.25 : 0.95 + Math.random() * 0.15;
    obj.root.scale.setScalar(scale);
    // clone materials per creature so that hit flashes do not affect the others
    const map = new Map();
    obj.root.traverse(o => { if (o.isMesh) { if (!map.has(o.material)) map.set(o.material, o.material.clone()); o.material = map.get(o.material); } });
    obj.mats = [...map.values()];
    this.root.add(obj.root);
    obj.root.position.set(x, z, -y); obj.root.updateMatrixWorld(true);
    const P = obj.parts;
    // procedural walk: IK legs with planted feet
    const GA = { ghoul: { stride: 0.42, stepTime: 0.34, lift: 0.14 }, crab: { stride: 0.45, stepTime: 0.2, lift: 0.2, lead: 0.5 },
      spitter: { stride: 0.22, stepTime: 0.16, lift: 0.08 }, brute: { stride: 0.65, stepTime: 0.5, lift: 0.22 } }[kind];
    if (P.ik.legs.length) P.gait = new Gait(obj.root, P.ik.legs, GA);
    // cloth: torn shirts, the wraith's shroud
    const cl = [];
    if (this.cloths) for (const d of P.cloth) {
      const c = new Cloth(0, d.h, d.nx, d.ny, d.mat, { anchor: d.anchor, pins: 'top', wrap: d.wrap, taper: d.taper, moving: true, colliders: d.colliders, drag: 0.7, always: true, iters: 3 });
      c.mesh.castShadow = false; this.cloths.add(c); cl.push(c);
    }
    this.creatures.push({ kind, T, obj, x, y, z, cloths: cl, hp: T.hp * (kind === 'brute' ? 1 : 1), t: Math.random() * 10, cool: 1, hitT: 0, dying: 0,
      side: 0, sideT: 0, lastX: x, lastY: y, stuckT: 0, state: 'chase', stateT: 3 + Math.random() * 3, scale, growlT: 2 + Math.random() * 6, windup: 0, fireT: 3 });
  }

  removeCreature(c) {
    this.root.remove(c.obj.root);
    for (const cl of c.cloths || []) this.cloths.remove(cl);
    c.cloths = [];
  }

  // ---- damage
  damage(c, dmg, at) {
    if (c.dying) return;
    c.hp -= dmg; c.hitT = 0.12;
    const blood = { crab: 0x2a8a3a, spitter: 0x8aff40, brute: 0xff7a20, gull: 0xddddcc, ghoul: 0x6a1010, wraith: 0xa050ff }[c.kind];
    this.particles.burst(at || new THREE.Vector3(c.x, c.z + c.T.h, -c.y), blood, 10, 4);
    if (c.hp <= 0) this.kill(c);
    else SFX.hit();
  }
  kill(c, bonus = 1) {
    c.dying = 0.001;
    this.kills++; const pts = Math.round(c.T.score * bonus);
    this.score += pts; this.float('+' + pts);
    SFX.death(c.kind, this.distTo(c));
    if (Math.random() < 0.32 || c.T.boss) this.drop(c);
    if (c.T.boss) { this.drop(c); this.msg('Wraith destroyed!', 2); this.shake = 0.4; }
    if (this.score > this.hi) { this.hi = this.score; localStorage.setItem('loano-fps-hiscore', this.hi); }
    this.hud();
  }
  hurt(d) {
    if (this.dead || this.over) return;
    this.hp -= d; this.hurtT = 0.35; SFX.hurt();
    if (this.hp <= 0) {
      this.hp = 0; this.lives--; this.dead = 2.5;
      this.msg(this.lives > 0 ? `You died. ${this.lives} ${this.lives === 1 ? 'life' : 'lives'} left` : 'GAME OVER', 2.5);
    }
    this.hud();
  }
  distTo(c) { return Math.hypot(c.x - this.player.x, c.y - this.player.y); }

  drop(c) {
    const health = Math.random() < 0.45;
    const g = new THREE.Group();
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.35, 0.5), std(health ? 0xeeeeee : 0x4b5320));
    g.add(box);
    if (health) { const m = std(0xd01010, { emissive: 0x600000 }); g.add(new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.36, 0.1), m)); g.add(new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.36, 0.32), m)); }
    else { g.add(new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.05, 0.12), std(0xc8a83a, { emissive: 0x3a2a00 }))); }
    const z = this.groundAt(c.x, c.y);
    g.position.set(c.x, z + 0.4, -c.y); this.scene.add(g);
    this.pickups.push({ obj: g, x: c.x, y: c.y, z, health, t: 0, life: 40 });
  }

  // ---- firing
  fire(inp, dt) {
    const w = WEAPONS[this.cur];
    this.cool -= dt;
    if (w.spin) {
      this.spin = inp.fire ? Math.min(1, this.spin + dt / w.spin) : Math.max(0, this.spin - dt / w.spin);
      if (this.views[3].userData.barrels) this.views[3].userData.barrels.rotation.z += this.spin * dt * 40;
      if (inp.fire && Math.random() < 0.3) SFX.spin(this.spin);
      if (this.spin < 0.95) { this.prevFire = inp.fire; return; }
    }
    const want = inp.fire && (w.auto || !this.prevFire);
    this.prevFire = inp.fire;
    if (!want || this.cool > 0) return;
    if (this.ammo[this.cur] <= 0) { if (!w.auto || Math.random() < 0.1) SFX.empty(); this.cool = 0.3; return; }
    this.cool = 1 / w.rate;
    if (this.ammo[this.cur] !== Infinity) this.ammo[this.cur]--;
    SFX[w.sfx](); this.kick = w.kick;
    this.flash.visible = true; this.flashT = 0.05; this.light.intensity = 25;
    this.flash.position.copy(this.views[this.cur].userData.muzzle).add(this.views[this.cur].position);
    const origin = this.cam.getWorldPosition(new THREE.Vector3());
    const dir = this.forward();
    dir.x += (Math.random() - 0.5) * w.spread * 2; dir.y += (Math.random() - 0.5) * w.spread * 2; dir.z += (Math.random() - 0.5) * w.spread * 2; dir.normalize();
    const muzzleW = this.flash.getWorldPosition(new THREE.Vector3());
    if (w.rocket) {
      const obj = new THREE.Group();
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.5, 8), std(0x3d4a2a)); body.rotation.x = Math.PI / 2; obj.add(body);
      const fl = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.flash.material.map, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
      fl.scale.setScalar(0.6); fl.position.z = 0.35; obj.add(fl);
      obj.position.copy(muzzleW); obj.lookAt(muzzleW.clone().add(dir)); obj.rotateY(Math.PI);
      this.scene.add(obj);
      this.rockets.push({ obj, p: muzzleW.clone(), v: dir.clone().multiplyScalar(45), life: 4 });
      this.hud(); return;
    }
    // hitscan, with a little aim assist for keyboard players
    let best = null, bd = 400;
    const tmp = new THREE.Vector3();
    for (const c of this.creatures) {
      if (c.dying) continue;
      const centre = tmp.set(c.x, c.z + c.T.h * c.scale, -c.y);
      const to = centre.clone().sub(origin), along = to.dot(dir);
      if (along < 0.5 || along > 300) continue;
      const off = to.clone().sub(dir.clone().multiplyScalar(along)).length();
      const r = c.T.r * c.scale * 1.15 + along * 0.02;             // generous at range (aim assist)
      if (off < r && along < bd) { bd = along; best = { c, at: origin.clone().add(dir.clone().multiplyScalar(along)) }; }
    }
    let impact = origin.clone().add(dir.clone().multiplyScalar(120));
    if (best && !this.blocked(origin, best.at)) {
      const falloff = this.cur === 1 ? 1 : Math.max(0.4, 1 - bd / 150);
      this.damage(best.c, w.dmg * falloff, best.at); impact = best.at;
    } else {
      for (let d = 1; d < 120; d += 0.8) {                         // bullet puff where it lands
        const q = origin.clone().add(dir.clone().multiplyScalar(d));
        const b = this.player.buildingAt(q.x, -q.z);
        if ((b && q.y < b.top) || q.y < this.T.heightAt(q.x, -q.z)) { impact = q; this.particles.burst(q, 0x9a9184, 5, 2, 0.5); break; }
      }
    }
    if (w.tracer && Math.random() < 0.6) {
      const g = new THREE.BufferGeometry().setFromPoints([muzzleW, impact]);
      const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.8 }));
      this.scene.add(l); this.tracers.push({ obj: l, life: 0.06 });
    }
    this.hud();
  }
  explode(p) {
    SFX.explosion(Math.hypot(p.x - this.player.x, -p.z - this.player.y));
    this.particles.burst(p, 0xffa030, 60, 14, 6); this.particles.burst(p, 0x333333, 40, 8, 4);
    const ball = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffb040, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
    ball.position.copy(p); this.scene.add(ball);
    const light = new THREE.PointLight(0xffa040, 80, 40, 2); ball.add(light);
    this.fx.push({ obj: ball, life: 0.45, t: 0 });
    const R = WEAPONS[4].radius;
    for (const c of this.creatures) {
      if (c.dying) continue;
      const d = Math.hypot(c.x - p.x, c.y + p.z, c.z + c.T.h - p.y) - (c.T.boss ? 1 : 0);
      if (d < R) this.damage(c, WEAPONS[4].dmg * (1 - d / R * 0.7));
    }
    const dp = Math.hypot(this.player.x - p.x, this.player.y + p.z);
    if (dp < R * 0.6) this.hurt(40 * (1 - dp / (R * 0.6)));
    this.shake = 0.5;
  }

  // ---- per frame
  update(dt, inp) {
    if (!this.active) return;
    const p = this.player;
    if (this.over) { if (inp.fire && !this.prevFire) this.reset(); this.prevFire = inp.fire; return; }
    if (this.dead > 0) {
      this.dead -= dt;
      this.cam.position.y -= Math.min(1.2, (2.5 - this.dead)) * 0.9;     // fall down
      this.cam.rotation.z = Math.min(1.2, (2.5 - this.dead)) * 0.5;
      if (this.dead <= 0) {
        if (this.lives <= 0) { this.over = true; this.ui.over.classList.add('on'); this.ui.overScore.textContent = `Score ${this.score} · best ${this.hi}`; return; }
        this.hp = 100; this.cam.rotation.z = 0;
        for (const c of this.creatures) this.root.remove(c.obj.root);
        this.creatures = []; p.unstick(); this.spawnT = 5; this.hud();
      }
      return;
    }
    // weapons
    this.fire(inp, dt);
    this.kick += (0 - this.kick) * Math.min(1, dt * 12);
    const bob = p.vel > 0.5 ? Math.sin(p.bob) * 0.006 : 0;
    this.views[this.cur].position.set(0, bob - Math.max(0, -this.kick) * 0.4, Math.max(0, this.kick) * 0.8);
    this.views[this.cur].rotation.x = Math.max(0, this.kick) * 2.5;
    this.arms.update(this.views[this.cur]);
    if (this.flashT > 0) { this.flashT -= dt; if (this.flashT <= 0) this.flash.visible = false; }
    this.light.intensity *= Math.pow(0.0001, dt);
    if (this.shake > 0) { this.shake -= dt; this.cam.position.x += (Math.random() - 0.5) * this.shake * 0.3; this.cam.position.y += (Math.random() - 0.5) * this.shake * 0.3; }
    // spawning
    this.spawnT -= dt;
    if (this.spawnT <= 0) { this.spawn(); this.spawnT = Math.max(1.0, 3.2 - this.kills * 0.03) * (0.6 + Math.random() * 0.8); }
    if (!this.creatures.some(c => c.T.boss && !c.dying)) this.bossT = Math.max(0, this.bossT - dt);
    this.threats();
    // creatures
    const eye = new THREE.Vector3(p.x, p.z + 1.6, -p.y);
    for (const c of this.creatures) this.think(c, dt, eye);
    this.creatures = this.creatures.filter(c => {
      if (c.dying > 1.6) { this.removeCreature(c); return false; }
      if (this.distTo(c) > 260) { this.removeCreature(c); return false; }
      return true;
    });
    // rockets
    for (const r of this.rockets) {
      r.life -= dt;
      const step = r.v.clone().multiplyScalar(dt);
      const next = r.p.clone().add(step);
      let boom = r.life <= 0;
      const b = p.buildingAt(next.x, -next.z);
      if ((b && next.y < b.top) || next.y < this.T.heightAt(next.x, -next.z)) boom = true;
      for (const c of this.creatures) if (!c.dying && Math.hypot(c.x - next.x, c.y + next.z, c.z + c.T.h - next.y) < c.T.r * c.scale + 0.4) boom = true;
      r.p.copy(next); r.obj.position.copy(next);
      if (Math.random() < 0.7) this.particles.burst(next, 0x888888, 1, 0.4, 0.2);
      if (boom) { this.explode(next); this.scene.remove(r.obj); r.dead = true; }
    }
    this.rockets = this.rockets.filter(r => !r.dead);
    // acid balls
    for (const a of this.acid) {
      a.life -= dt; if (!a.straight) a.v.y -= 4 * dt;
      a.p.add(a.v.clone().multiplyScalar(dt)); a.obj.position.copy(a.p);
      if (a.p.distanceTo(eye) < (a.straight ? 1.1 : 0.8)) { this.hurt(a.dmg); a.dead = true; SFX.splat(0); this.particles.burst(a.p, a.col, 14, 4); }
      else if (a.life <= 0 || a.p.y < this.T.heightAt(a.p.x, -a.p.z)) { a.dead = true; this.particles.burst(a.p, a.col, 8, 3); }
      if (a.dead) this.scene.remove(a.obj);
    }
    this.acid = this.acid.filter(a => !a.dead);
    // pickups
    for (const k of this.pickups) {
      k.t += dt; k.life -= dt;
      k.obj.rotation.y += dt * 1.5; k.obj.position.y = k.z + 0.45 + Math.sin(k.t * 3) * 0.1;
      if (Math.hypot(k.x - p.x, k.y - p.y) < 1.6 && Math.abs(k.z - p.z) < 2) {
        if (k.health) { if (this.hp >= 100) continue; this.hp = Math.min(100, this.hp + 30); this.float('+30 health'); }
        else { const i = 1 + Math.floor(Math.random() * 4); const w = WEAPONS[i]; this.ammo[i] = Math.min(w.max, this.ammo[i] + Math.round(w.start * 0.6)); this.float(`+ammo ${w.name}`); }
        SFX.pickup(); k.dead = true;
      } else if (k.life <= 0) k.dead = true;
      if (k.dead) this.scene.remove(k.obj);
    }
    this.pickups = this.pickups.filter(k => !k.dead);
    // effects
    for (const f of this.fx) { f.life -= dt; f.t += dt; f.obj.scale.setScalar(1 + f.t * 16); f.obj.material.opacity = Math.max(0, f.life / 0.45); if (f.life <= 0) { this.scene.remove(f.obj); f.dead = true; } }
    this.fx = this.fx.filter(f => !f.dead);
    for (const t of this.tracers) { t.life -= dt; if (t.life <= 0) { this.scene.remove(t.obj); t.dead = true; } }
    this.tracers = this.tracers.filter(t => !t.dead);
    this.particles.update(dt);
    // ramming when driving fast
    if (!p.spec.foot && Math.abs(p.vel) > 7) for (const c of this.creatures) if (!c.dying && !c.T.fly && this.distTo(c) < c.T.r * c.scale + 1.6) {
      this.particles.burst(new THREE.Vector3(c.x, c.z + 0.8, -c.y), 0x6a1010, 25, 8);
      if (c.kind === 'brute') { this.hurt(15); p.vel *= 0.3; this.damage(c, 120); } else this.kill(c, 1.5);
    }
    // hud fx
    this.hurtT = Math.max(0, this.hurtT - dt);
    this.ui.vignette.style.opacity = (this.hurtT * 2 + (this.hp < 30 ? 0.25 + 0.1 * Math.sin(performance.now() / 150) : 0)).toFixed(2);
    if (this.msgT > 0) { this.msgT -= dt; if (this.msgT <= 0) this.ui.msg.classList.remove('on'); }
    for (const f of this.floats || []) { f.t += dt; f.el.style.transform = `translate(-50%, ${-40 - f.t * 60}px)`; f.el.style.opacity = 1 - f.t; if (f.t > 1) f.el.remove(); }
    this.floats = (this.floats || []).filter(f => f.t <= 1);
  }

  think(c, dt, eye) {
    const p = this.player, o = c.obj, T = c.T, P = o.parts;
    c.t += dt;
    if (c.dying) {                                          // topple, then sink
      c.dying += dt;
      o.root.rotation.z = Math.min(1.5, c.dying * 3) * (c.kind === 'gull' ? 0 : 1);
      if (T.fly) c.z = Math.max(this.groundAt(c.x, c.y), c.z - dt * 12);
      else if (c.dying > 0.8) c.z -= dt * 1.2;
      o.root.position.set(c.x, c.z, -c.y);
      if (P.aura) P.aura.material.opacity = Math.max(0, 0.5 - c.dying * 0.5);
      return;
    }
    if (c.hitT > 0) c.hitT -= dt;
    for (const m of c.obj.mats) {                           // red flash when hit (glowing parts excepted)
      if (m.userData.e0 === undefined) { m.userData.e0 = m.emissive.getHex(); m.userData.glow = m.emissiveIntensity > 1.5; }
      if (!m.userData.glow) m.emissive.setHex(c.hitT > 0 ? 0x880000 : m.userData.e0);
    }
    const dx = p.x - c.x, dy = p.y - c.y, dist = Math.hypot(dx, dy) || 1;
    const ux = dx / dist, uy = dy / dist;
    c.growlT -= dt;
    if (c.growlT <= 0 && dist < 50) { SFX.growl(c.kind, dist); c.growlT = 4 + Math.random() * 6; }
    c.cool -= dt;
    for (const s of P.pulse) if (s.material.emissiveIntensity !== undefined) s.material.emissiveIntensity = (c.kind === 'brute' ? 2.6 : 1.0) + Math.sin(c.t * 5) * 0.6;
    if (T.fly) {                                            // gulls and the wraith: circle, then dive at your head
      c.stateT -= dt;
      let tx, ty, tz;
      const R = T.boss ? 22 : 14, H = T.boss ? 12 : 11;
      if (c.state === 'chase') {
        const a = c.t * (T.boss ? 0.35 : 0.7) + c.scale * 10;
        tx = p.x + Math.cos(a) * R; ty = p.y + Math.sin(a) * R; tz = p.z + H + Math.sin(c.t * 1.3) * 1.5;
        if (c.stateT <= 0) { c.state = 'dive'; c.stateT = T.boss ? 5 : 4; SFX.growl(c.kind, dist); }   // the scream warns you
        if (T.boss) {                                       // fireballs while circling
          c.fireT -= dt;
          if (c.fireT <= 0) {
            c.fireT = 3.5;
            const from = new THREE.Vector3(c.x, c.z + 1.2, -c.y);
            if (!this.blocked(from, eye)) {
              const v = eye.clone().sub(from).normalize().multiplyScalar(16);
              const ball = new THREE.Mesh(new THREE.SphereGeometry(0.35, 14, 10), glow(0xc060ff, 4));
              const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: auraTexture(), color: 0xb040ff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
              halo.scale.setScalar(2.2); ball.add(halo);
              ball.position.copy(from); this.scene.add(ball);
              this.acid.push({ obj: ball, p: from, v, life: 5, dmg: 15, col: 0xb060ff, straight: true }); SFX.fireball(dist);
            }
          }
        }
      } else { tx = p.x; ty = p.y; tz = p.z + 1.6; if (c.stateT <= 0) { c.state = 'chase'; c.stateT = (T.boss ? 7 : 5) + Math.random() * 4; } }
      const vx = tx - c.x, vy = ty - c.y, vz = tz - c.z, vl = Math.hypot(vx, vy, vz) || 1;
      const sp = T.speed * (c.state === 'dive' ? 1.25 : 0.8);
      c.x += vx / vl * sp * dt; c.y += vy / vl * sp * dt; c.z += vz / vl * sp * dt;
      c.z = Math.max(c.z, this.groundAt(c.x, c.y) + 1);
      if (c.state === 'dive' && Math.hypot(c.x - p.x, c.y - p.y, c.z - p.z - 1.6) < T.reach && c.cool <= 0) {
        this.hurt(T.dmg); c.cool = 1.5; c.state = 'chase'; c.stateT = 3 + Math.random() * 3;
      }
      o.root.position.set(c.x, c.z, -c.y);
      if (T.boss) {
        o.root.rotation.y = Math.atan2(ux, -uy);           // always faces you
        const fl = Math.sin(c.t * 4);
        P.wings.forEach((w, i) => { w.rotation.y = (i ? 1 : -1) * (0.35 + fl * 0.55); w.rotation.x = -0.2; });
        if (P.jaw) P.jaw.rotation.x = 0.25 + Math.sin(c.t * 7) * 0.2;
        P.arms.forEach((a, i) => { a.rotation.x = c.state === 'dive' ? -1.6 : -0.9 + Math.sin(c.t * 2 + i) * 0.2; });
        if (P.body) P.body.rotation.y = Math.sin(c.t * 1.7) * 0.2;
        if (P.aura) P.aura.material.opacity = 0.4 + Math.sin(c.t * 3) * 0.15;
      } else {
        o.root.rotation.y = Math.atan2(vx, -vy);          // model faces +Z
        const fl = Math.sin(c.t * (c.state === 'dive' ? 6 : 12));
        P.wings.forEach((w, i) => { w.rotation.z = fl * 0.6 * (i ? -1 : 1); });
        P.knees.forEach((w, i) => { w.rotation.z = Math.sin(c.t * 12 - 0.8) * 0.4 * (i ? -1 : 1); });
      }
      return;
    }
    // ground creatures: chase, keep distance if ranged, avoid walls and each other
    let mx = ux, my = uy, speed = T.speed;
    if (T.ranged) {
      if (dist < 12) { mx = -ux; my = -uy; }
      else if (dist < 22) { mx = -uy * (c.side || 1); my = ux * (c.side || 1); speed *= 0.6; }
      if (dist < 30 && c.cool <= 0) {
        const from = new THREE.Vector3(c.x, c.z + 1.0 * c.scale, -c.y);
        if (!this.blocked(from, eye)) {
          const v = eye.clone().sub(from); const flight = v.length() / 15;
          v.normalize().multiplyScalar(15); v.y += 2 * flight;                 // lob a little
          const ball = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 8), glow(0x7cff2a));
          ball.position.copy(from); this.scene.add(ball);
          this.acid.push({ obj: ball, p: from, v, life: 4, dmg: TYPES.spitter.dmg, col: 0x8aff40 }); SFX.spit(dist);
          c.cool = 2.6 + Math.random();
        }
      }
    }
    if (c.sideT > 0) { c.sideT -= dt; mx += -uy * c.side * 1.5; my += ux * c.side * 1.5; }
    for (const q of this.creatures) {                       // separation
      if (q === c || q.dying || q.T.fly) continue;
      const ex = c.x - q.x, ey = c.y - q.y, ed = Math.hypot(ex, ey);
      const R = (c.T.r * c.scale + q.T.r * q.scale);
      if (ed < R && ed > 0.01) { mx += ex / ed * (R - ed) * 2; my += ey / ed * (R - ed) * 2; }
    }
    const ml = Math.hypot(mx, my) || 1;
    const moving = (dist > T.reach * 0.8 || T.ranged) && c.windup <= 0;
    if (moving) {
      let nx = c.x + mx / ml * speed * dt, ny = c.y + my / ml * speed * dt;
      for (const e of p.walls.near(nx, ny)) {               // walls: circle-vs-segment push, like the player
        if (c.z > e.top) continue;
        const ex = e.bx - e.ax, ey = e.by - e.ay, L2 = ex * ex + ey * ey || 1;
        let t = ((nx - e.ax) * ex + (ny - e.ay) * ey) / L2; t = Math.max(0, Math.min(1, t));
        const qx = e.ax + ex * t, qy = e.ay + ey * t, d = Math.hypot(nx - qx, ny - qy), r = T.r * c.scale;
        if (d < r && d > 1e-4) { nx = qx + (nx - qx) / d * r; ny = qy + (ny - qy) / d * r; }
      }
      const g = this.groundAt(nx, ny);
      if (this.T.heightAt(nx, ny) > -0.4 || T.beach) { if (Math.abs(g - c.z) < 1.6 || g < c.z) { c.x = nx; c.y = ny; c.z = g; } }
    }
    c.stuckT += dt;                                         // stuck: try sidestepping for a while
    if (c.stuckT > 1) {
      if (Math.hypot(c.x - c.lastX, c.y - c.lastY) < 0.4 && dist > T.reach) { c.side = Math.random() < 0.5 ? -1 : 1; c.sideT = 1.5; }
      c.lastX = c.x; c.lastY = c.y; c.stuckT = 0;
    }
    if (!c.side) c.side = Math.random() < 0.5 ? -1 : 1;
    // melee: a visible, audible wind-up first, then the blow lands only if you are still in reach
    const inReach = dist < T.reach + 0.4 && Math.abs(c.z - p.z) < 2;
    if (!T.ranged) {
      if (c.windup > 0) {
        c.windup -= dt;
        if (c.windup <= 0) {
          if (dist < T.reach + 0.9 && Math.abs(c.z - p.z) < 2) this.hurt(T.dmg);
          c.cool = c.kind === 'brute' ? 1.8 : 1.2; c.strikeT = 0.25;
        }
      } else if (inReach && c.cool <= 0) { c.windup = T.windup || 0.5; SFX.windup(dist); }
    }
    if (c.strikeT > 0) c.strikeT -= dt;
    // pose & animation
    o.root.position.set(c.x, c.z, -c.y);
    o.root.rotation.y = Math.atan2(ux, -uy);              // face the player (models face +Z)
    const ph = c.t * speed * 3.4, sw = moving ? Math.sin(ph) * 0.55 : 0;
    const raise = c.windup > 0 ? 1 - c.windup / (T.windup || 0.5) : 0;   // 0 -> 1 during the wind-up
    const strike = c.strikeT > 0 ? c.strikeT / 0.25 : 0;
    // glowing veins / lava cracks breathe
    for (const m of c.obj.mats) if (m.userData.pulse) m.emissiveIntensity = m.userData.pulse * (0.7 + 0.35 * Math.sin(c.t * 4 + c.scale * 9));
    // IK: feet planted on the ground, arms reaching for the player
    if (P.gait) P.gait.update(dt, (x, z) => this.groundAt(x, -z) , c.scale);
    if (P.ik.arms.length) {
      const chest = this.tmpV || (this.tmpV = new THREE.Vector3());
      chest.set(p.x, p.z + 1.3, -p.y); o.root.worldToLocal(chest);
      for (const A of P.ik.arms) {
        const sd = A.side, brute = c.kind === 'brute';
        const idle = brute ? new THREE.Vector3(sd * 1.15, 1.25 + Math.sin(c.t * 2 + sd) * 0.05, 0.35 + sw * sd * 0.3)
          : new THREE.Vector3(sd * 0.22, 1.25 + Math.sin(c.t * 3 + sd) * 0.05, 0.62 + Math.sin(c.t * 2.2 + sd * 2) * 0.06);
        const raised = brute ? new THREE.Vector3(sd * 0.9, 3.3, 0.1) : new THREE.Vector3(sd * 0.3, 1.95, 0.25);
        const tgt = idle.lerp(raised, raise);
        if (strike > 0) tgt.lerp(chest, strike);                            // the blow lands towards you
        else if (dist < 4 && !brute) tgt.lerp(chest, 0.35 * (1 - dist / 4)); // grabbing at you
        A.limb.solve(A.shoulder, tgt, A.pole);
      }
    }
    if (c.kind === 'ghoul') {
      if (P.jaw) P.jaw.rotation.x = 0.15 + (Math.sin(c.t * 6) * 0.5 + 0.5) * 0.25 + raise * 0.3;
      if (P.head) P.head.rotation.z = Math.sin(c.t * 1.3) * 0.15;
      o.root.position.y += P.gait ? P.gait.bob * 0.04 : 0;
    } else if (c.kind === 'crab') {
      P.arms.forEach((a, i) => { a.rotation.x = -raise * 0.8 + strike * 0.6 + Math.sin(c.t * 2 + i) * 0.08; });
      P.pincers.forEach((d, i) => { d.rotation.x = -0.15 - (dist < 6 ? (Math.sin(c.t * 9 + i) * 0.5 + 0.5) * 0.4 : 0) - raise * 0.4; });
    } else if (c.kind === 'spitter') {
      if (P.body) { const b = 1 + Math.sin(c.t * 3) * 0.04; P.body.scale.set(b, 1 / b, 0.8 * b); }
      P.pincers.forEach((m, i) => { m.rotation.z = (i ? 0.5 : -0.5) + Math.sin(c.t * 8 + i) * 0.25; });
      if (P.head) P.head.rotation.x = Math.sin(c.t * 1.7) * 0.15;
    } else {                                                // brute
      if (P.head) P.head.rotation.y = Math.sin(c.t * 0.9) * 0.3;
      o.root.position.y += P.gait ? P.gait.bob * 0.08 : 0;
    }
  }

  // ---- arrows round the crosshair for nearby creatures you can't see
  threats() {
    if (!this.arrows) {
      this.arrows = [];
      for (let i = 0; i < 6; i++) { const el = document.createElement('div'); el.className = 'dthreat'; this.ui.root.appendChild(el); this.arrows.push(el); }
    }
    const p = this.player, f = this.forward(), fx = f.x, fy = -f.z, fl = Math.hypot(fx, fy) || 1;
    const half = THREE.MathUtils.degToRad(this.cam.fov) * 0.5 * this.cam.aspect * 0.8;
    const list = [];
    for (const c of this.creatures) {
      if (c.dying) continue;
      const dx = c.x - p.x, dy = c.y - p.y, d = Math.hypot(dx, dy);
      const lim = c.T.boss ? 70 : c.T.fly ? 25 : 18;
      if (d > lim) continue;
      const a = Math.atan2((fx * dy - fy * dx) / fl, (fx * dx + fy * dy) / fl);   // + = to the left
      if (Math.abs(a) < half && !c.T.fly) continue;
      if (Math.abs(a) < half * 0.9) continue;
      list.push({ a, d, lim, boss: c.T.boss });
    }
    list.sort((u, v) => u.d - v.d);
    this.arrows.forEach((el, i) => {
      const t = list[i];
      if (!t) { el.style.opacity = 0; return; }
      el.style.opacity = (0.45 + 0.55 * (1 - t.d / t.lim)).toFixed(2);
      el.style.transform = `rotate(${(-t.a * 180 / Math.PI).toFixed(1)}deg) translateY(-190px)`;
      el.classList.toggle('boss', !!t.boss);
    });
  }

  // ---- HUD
  hud() {
    const u = this.ui, w = WEAPONS[this.cur];
    u.hp.style.width = Math.max(0, this.hp) + '%';
    u.hp.style.background = this.hp > 50 ? '#4cd964' : this.hp > 25 ? '#ffcc00' : '#ff3b30';
    u.hpText.textContent = Math.ceil(Math.max(0, this.hp));
    u.lives.textContent = '♥'.repeat(Math.max(0, this.lives)) + '♡'.repeat(Math.max(0, 3 - this.lives));
    u.score.textContent = this.score; u.kills.textContent = this.kills; u.hi.textContent = this.hi;
    u.weapon.textContent = w.name;
    u.ammo.textContent = this.ammo[this.cur] === Infinity ? '∞' : this.ammo[this.cur];
    u.slots.innerHTML = WEAPONS.map((x, i) => `<span class="${i === this.cur ? 'on' : ''} ${this.ammo[i] > 0 ? '' : 'empty'}">${i + 1} ${x.name}</span>`).join('');
  }
  msg(text, t) { this.ui.msg.textContent = text; this.ui.msg.classList.add('on'); this.msgT = t; }
  float(text) {
    const el = document.createElement('div'); el.className = 'dfloat'; el.textContent = text;
    this.ui.root.appendChild(el); (this.floats || (this.floats = [])).push({ el, t: 0 });
  }
}
