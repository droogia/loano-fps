// Loano FPS - player: walking, running, driving at fixed cruise speeds, flying; collisions
import * as THREE from 'three';
import { SPEEDS } from './config.js';
import { distToSeg, pointInPoly, polyBounds } from './geo.js';

const GRID = 24;

class SegGrid {
  constructor() { this.cells = new Map(); }
  add(ax, ay, bx, by, data) {
    const pad = data.pad || 0;
    const i0 = Math.floor((Math.min(ax, bx) - pad) / GRID), i1 = Math.floor((Math.max(ax, bx) + pad) / GRID);
    const j0 = Math.floor((Math.min(ay, by) - pad) / GRID), j1 = Math.floor((Math.max(ay, by) + pad) / GRID);
    const item = { ax, ay, bx, by, ...data };
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const k = i + ',' + j;
      let c = this.cells.get(k); if (!c) { c = []; this.cells.set(k, c); }
      c.push(item);
    }
  }
  near(x, y) { return this.cells.get(Math.floor(x / GRID) + ',' + Math.floor(y / GRID)) || []; }
}

export class Player {
  constructor(camera, T, edges, ways, named, passages = [], buildings = []) {
    this.cam = camera; this.T = T;
    this.walls = new SegGrid();
    for (const e of edges) this.walls.add(e[0], e[1], e[2], e[3], { top: e[4], kind: e[5] || 'b', pad: 1.5 });
    // building passages (voltini): building walls do not block inside them
    this.pass = new SegGrid();
    for (const p of passages) this.pass.add(p[0], p[1], p[2], p[3], { hw: p[4], pad: p[4] + 1 });
    // footprints, for roofs (flying) and for teleports that land inside a building
    this.bgrid = new Map();
    for (const b of buildings) {
      const [x0, y0, x1, y1] = polyBounds(b.ring);
      const item = { ring: b.ring, holes: b.holes || [], top: b.pad + b.levels * 3.2, c: b.c };
      for (let i = Math.floor(x0 / 40); i <= Math.floor(x1 / 40); i++) for (let j = Math.floor(y0 / 40); j <= Math.floor(y1 / 40); j++) {
        const k = i + ',' + j; if (!this.bgrid.has(k)) this.bgrid.set(k, []); this.bgrid.get(k).push(item);
      }
    }
    // walkable surfaces: every road/path/bridge/pier segment with its height
    this.decks = new SegGrid();
    for (const w of ways) {
      if (!w.S) continue;
      for (let i = 0; i < w.S.length - 1; i++) {
        const a = w.S[i], b = w.S[i + 1];
        this.decks.add(a.x, a.y, b.x, b.y, { ha: w.h[i], hb: w.h[i + 1], hw: w.w / 2 + 0.3, pad: w.w / 2 + 1 });
      }
    }
    this.names = new SegGrid();
    for (const n of named) for (let i = 0; i < n.pts.length - 1; i++)
      this.names.add(n.pts[i][0], n.pts[i][1], n.pts[i + 1][0], n.pts[i + 1][1], { name: n.name, pad: 20 });
    this.x = 0; this.y = 0; this.z = 2; this.vz = 0;
    this.yaw = 0; this.pitch = 0;
    this.speedIdx = 0; this.vel = 0; this.fly = false; this.onGround = true;
    this.bob = 0; this.eye = 1.7;
  }
  get spec() { return SPEEDS[this.speedIdx]; }
  isDriving() { return !this.spec.foot; }

  addDecks(list) { for (const d of list) this.decks.add(d.ax, d.ay, d.bx, d.by, { ha: d.h, hb: d.h, hw: d.hw, pad: d.hw + 1 }); }

  ground(x, y, feet) {
    let g = this.T.heightAt(x, y);
    for (const s of this.decks.near(x, y)) {
      const dx = s.bx - s.ax, dy = s.by - s.ay, L2 = dx * dx + dy * dy || 1;
      let t = ((x - s.ax) * dx + (y - s.ay) * dy) / L2; t = Math.max(0, Math.min(1, t));
      const px = s.ax + dx * t - x, py = s.ay + dy * t - y;
      if (px * px + py * py > s.hw * s.hw) continue;
      const h = s.ha + (s.hb - s.ha) * t + 0.05;
      if (h > g && (feet === undefined || h < feet + 1.2)) g = h;
    }
    return g;
  }
  streetName() {
    let best = 26, name = '';
    for (const s of this.names.near(this.x, this.y)) {
      const d = distToSeg(this.x, this.y, s.ax, s.ay, s.bx, s.by);
      if (d < best) { best = d; name = s.name; }
    }
    return name;
  }
  buildingAt(x, y) {        // inside a footprint (courtyards excluded)
    return (this.bgrid.get(Math.floor(x / 40) + ',' + Math.floor(y / 40)) || [])
      .find(b => pointInPoly(x, y, b.ring) && !b.holes.some(h => pointInPoly(x, y, h)));
  }
  // the wall opening of a passage: only there may a building wall be crossed
  openingAt(x, y) {
    for (const s of this.pass.near(x, y)) if (distToSeg(x, y, s.ax, s.ay, s.bx, s.by) < s.hw - 0.1) return true;
    return false;
  }
  // nearest point just outside a building (through its nearest wall)
  ejectFrom(b, x, y) {
    let best = Infinity, bx = x, by = y;
    for (const r of [b.ring, ...b.holes]) for (let i = 0; i < r.length; i++) {
      const p = r[i], q = r[(i + 1) % r.length];
      const dx = q[0] - p[0], dy = q[1] - p[1], L2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((x - p[0]) * dx + (y - p[1]) * dy) / L2));
      const cx = p[0] + dx * t, cy = p[1] + dy * t, d = Math.hypot(cx - x, cy - y);
      const L = Math.sqrt(L2);
      // outer rings are CCW and holes CW: the right side is always outside the building
      if (d < best) { best = d; bx = cx + dy / L * 1.0; by = cy - dx / L * 1.0; }
    }
    return [bx, by];
  }
  // back to the nearest street (used when stuck)
  unstick() {
    let best = Infinity, bx = this.x, by = this.y, bh = this.z;
    for (let R = 0; R <= 3 && best === Infinity; R++)
      for (let i = -R; i <= R; i++) for (let j = -R; j <= R; j++) {
        const cell = this.decks.cells.get((Math.floor(this.x / GRID) + i) + ',' + (Math.floor(this.y / GRID) + j)) || [];
        for (const s of cell) {
          const dx = s.bx - s.ax, dy = s.by - s.ay, L2 = dx * dx + dy * dy || 1;
          const t = Math.max(0, Math.min(1, ((this.x - s.ax) * dx + (this.y - s.ay) * dy) / L2));
          const cx = s.ax + dx * t, cy = s.ay + dy * t, d = Math.hypot(cx - this.x, cy - this.y);
          if (d > 0.8 && d < best && !this.buildingAt(cx, cy)) { best = d; bx = cx; by = cy; bh = s.ha + (s.hb - s.ha) * t; }
        }
      }
    this.x = bx; this.y = by; this.z = Math.max(bh, this.T.heightAt(bx, by)); this.vz = 0; this.vel = 0;
    this.stuckT = 0;
  }
  inPassage(x, y) {
    for (const s of this.pass.near(x, y)) if (distToSeg(x, y, s.ax, s.ay, s.bx, s.by) < s.hw + 0.2) return true;
    return false;
  }
  teleport(x, y) {
    // never land inside a building: step out through its nearest wall
    const b = this.buildingAt(x, y);
    if (b) [x, y] = this.ejectFrom(b, x, y);
    this.x = x; this.y = y; this.vel = 0; this.vz = 0;
    this.z = this.ground(x, y);
  }

  collide(nx, ny, r) {
    const passage = this.inPassage(nx, ny);
    for (let it = 0; it < 3; it++) {
      let moved = false;
      for (const e of this.walls.near(nx, ny)) {
        if (this.z > e.top + 0.5) continue;
        const dx = e.bx - e.ax, dy = e.by - e.ay, L2 = dx * dx + dy * dy || 1;
        let t = ((nx - e.ax) * dx + (ny - e.ay) * dy) / L2; t = Math.max(0, Math.min(1, t));
        const cx = e.ax + dx * t, cy = e.ay + dy * t;
        if (passage && e.kind === 'b' && this.openingAt(cx, cy)) continue;   // the archway itself
        let ox = nx - cx, oy = ny - cy;
        const d = Math.hypot(ox, oy);
        if (d < r) {
          if (d < 1e-4) { ox = dy; oy = -dx; } // push outwards (outer rings are CCW)
          const l = Math.hypot(ox, oy) || 1;
          nx = cx + ox / l * r; ny = cy + oy / l * r; moved = true;
        }
      }
      if (!moved) break;
    }
    return [nx, ny];
  }

  // inp: { fwd, side, turn, lookX, lookY, up, jump, run }
  update(dt, inp) {
    this.yaw -= inp.lookX; this.pitch = Math.max(-1.45, Math.min(1.45, this.pitch - inp.lookY));
    if (inp.recenter) this.pitch = 0;
    const sp = this.spec;
    // yaw 0 looks north (-Z); camera rotation.y = yaw
    const dirX = -Math.sin(this.yaw), dirY = Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw), rightY = Math.sin(this.yaw);
    let mx = 0, my = 0;
    if (this.fly) {
      const v = (sp.foot ? 12 : sp.kmh) / 3.6 * (inp.run ? 2 : 1);
      const cp = Math.cos(this.pitch);
      mx = (dirX * inp.fwd * cp + rightX * inp.side) * v * dt;
      my = (dirY * inp.fwd * cp + rightY * inp.side) * v * dt;
      this.z += (Math.sin(this.pitch) * inp.fwd + inp.up) * v * dt;
      // collide with walls while below the roofs, and land on roofs / ground
      const n = Math.max(1, Math.ceil(Math.hypot(mx, my) / 0.5));
      for (let k = 0; k < n; k++) [this.x, this.y] = this.collide(this.x + mx / n, this.y + my / n, 0.8);
      const b = this.buildingAt(this.x, this.y);
      const floor = Math.max(this.ground(this.x, this.y), b && !this.inPassage(this.x, this.y) ? b.top + 0.9 : -1e9);
      this.z = Math.max(this.z, floor + 0.3);
      this.vel = Math.hypot(mx, my) / dt;
    } else if (sp.foot) {
      const target = (inp.run || this.speedIdx === 1 ? SPEEDS[1].kmh : SPEEDS[0].kmh) / 3.6;
      let ix = dirX * inp.fwd + rightX * inp.side, iy = dirY * inp.fwd + rightY * inp.side;
      const il = Math.hypot(ix, iy); if (il > 1) { ix /= il; iy /= il; }
      this.vel += (target * Math.min(1, il) - this.vel) * Math.min(1, dt * 8);
      mx = ix * target * dt; my = iy * target * dt;
      if (il < 0.01) { mx = my = 0; }
      if (inp.jump && this.onGround) { this.vz = 4.6; this.onGround = false; }
      this.step(mx, my, 0.5, dt);
    } else {
      // driving: throttle to the selected cruise speed, steering turns the heading
      const target = sp.kmh / 3.6;
      if (inp.fwd > 0.05) this.vel = Math.min(target, this.vel + 3.8 * inp.fwd * dt * (1 + target / 30));
      else if (inp.fwd < -0.05) this.vel = Math.max(-6, this.vel - 9 * -inp.fwd * dt);
      else this.vel *= Math.pow(0.6, dt);
      if (this.vel > target) this.vel = Math.max(target, this.vel - 6 * dt);
      const steer = inp.side + inp.turn;
      const rate = 1.4 / (1 + Math.abs(this.vel) / 18);
      this.yaw -= steer * rate * dt * Math.sign(this.vel || 1) * Math.min(1, Math.abs(this.vel) / 2 + 0.15);
      mx = dirX * this.vel * dt; my = dirY * this.vel * dt;
      this.step(mx, my, 1.0, dt);
    }
    if (sp.foot || this.fly) this.yaw -= inp.turn * 1.8 * dt;
    // eye height eases between walking and driving
    this.eye += (sp.eye - this.eye) * Math.min(1, dt * 4);
    const moving = !this.fly && sp.foot && Math.hypot(mx, my) > 0.001;
    this.bob += moving ? dt * (this.speedIdx === 1 || inp.run ? 11 : 7.5) : 0;
    const bobY = moving ? Math.sin(this.bob) * (inp.run || this.speedIdx === 1 ? 0.045 : 0.025) : 0;
    this.cam.position.set(this.x, this.z + this.eye + bobY, -this.y);
    this.cam.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
  }

  step(mx, my, r, dt) {
    const L = Math.hypot(mx, my);
    const n = Math.max(1, Math.ceil(L / 0.4));
    for (let i = 0; i < n; i++) {
      let nx = this.x + mx / n, ny = this.y + my / n;
      [nx, ny] = this.collide(nx, ny, r);
      const g = this.ground(nx, ny, this.z);
      if (this.T.heightAt(nx, ny) < -0.5 && g < 0.5) { this.vel *= 0.5; break; }   // the sea
      if (g - this.z > 1.3 && this.onGround) { this.vel *= 0.5; break; }             // too steep a step
      this.x = nx; this.y = ny;
    }
    // safety net: never stay inside a building's walls
    const inb = this.buildingAt(this.x, this.y);
    if (inb && !this.inPassage(this.x, this.y) && this.z < inb.top) [this.x, this.y] = this.ejectFrom(inb, this.x, this.y);
    // stuck detector: pushing to move but not getting anywhere for 2 s -> back to the street
    const want = Math.hypot(mx, my) > 1e-4;
    this.stuckT = want ? (this.stuckT || 0) + dt : 0;
    if (!this.stuckRef || !want) this.stuckRef = [this.x, this.y];
    if (this.stuckT > 2) {
      if (Math.hypot(this.x - this.stuckRef[0], this.y - this.stuckRef[1]) < 0.5) { this.unstick(); this.onUnstuck && this.onUnstuck(); }
      this.stuckT = 0; this.stuckRef = [this.x, this.y];
    }
    const g = this.ground(this.x, this.y, this.z);
    this.vz -= 9.81 * dt;
    this.z += this.vz * dt;
    if (this.z <= g || (this.onGround && this.z - g < 0.35 && this.vz <= 0)) { this.z = g; this.vz = 0; this.onGround = true; }
    else this.onGround = false;
  }
}

// ---------------------------------------------------------------- input
export class Input {
  constructor(dom, ui) {
    this.keys = new Set();
    this.mouse = { dx: 0, dy: 0 };
    this.sticks = { move: { x: 0, y: 0 }, look: { x: 0, y: 0 } };
    this.sens = 1; this.invertY = false;
    this.onSpeed = null; this.onAction = null;
    this.dom = dom;
    addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
      this.keys.add(e.code);
      const k = e.code;
      if (/^Digit[1-8]$/.test(k) && !(this.onDigit && this.onDigit(+k.slice(5)))) this.onSpeed && this.onSpeed(+k.slice(5) - 1);
      if (k === 'Equal' || k === 'NumpadAdd') this.onSpeed && this.onSpeed('+');
      if (k === 'Minus' || k === 'NumpadSubtract') this.onSpeed && this.onSpeed('-');
      if (k === 'Home') this.recenter = true;
      if (['KeyF', 'KeyM', 'KeyH', 'KeyN', 'Escape', 'KeyT', 'KeyU', 'KeyG'].includes(k)) this.onAction && this.onAction(k);
      if (['ArrowUp', 'ArrowDown', 'Space', 'PageUp', 'PageDown', 'Home'].includes(k)) e.preventDefault();
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    // mouse look is off by default; the right mouse button toggles it (pointer lock)
    dom.addEventListener('contextmenu', (e) => e.preventDefault());
    dom.addEventListener('mousedown', (e) => {
      if (e.button !== 2) return;
      e.preventDefault();
      if (document.pointerLockElement === dom) document.exitPointerLock();
      else if (dom.requestPointerLock) dom.requestPointerLock();
    });
    document.addEventListener('pointerlockchange', () => this.onLock && this.onLock(document.pointerLockElement === dom));
    addEventListener('mousemove', (e) => { if (document.pointerLockElement === dom) { this.mouse.dx += e.movementX; this.mouse.dy += e.movementY; } });
    dom.addEventListener('wheel', (e) => {
      const d = e.deltaY > 0 ? '-' : '+';
      if (!(this.onWheel && this.onWheel(d))) this.onSpeed && this.onSpeed(d);
      e.preventDefault();
    }, { passive: false });
    // left button = fire (Doom mode)
    this.fireMouse = false;
    dom.addEventListener('mousedown', (e) => { if (e.button === 0) this.fireMouse = true; });
    addEventListener('mouseup', (e) => { if (e.button === 0) this.fireMouse = false; });
    this.fireStick = false;
    this.setupStick(ui.stickMove, this.sticks.move);
    this.setupStick(ui.stickLook, this.sticks.look);
    this.padPrev = [];
  }
  setupStick(el, v) {
    const knob = el.querySelector('.knob');
    let id = null, cx = 0, cy = 0, R = 1;
    const set = (x, y) => {
      let dx = (x - cx) / R, dy = (y - cy) / R;
      const l = Math.hypot(dx, dy); if (l > 1) { dx /= l; dy /= l; }
      v.x = dx; v.y = dy;
      knob.style.transform = `translate(${dx * R}px, ${dy * R}px)`;
    };
    el.addEventListener('pointerdown', (e) => {
      id = e.pointerId; el.setPointerCapture(id);
      const r = el.getBoundingClientRect(); cx = r.left + r.width / 2; cy = r.top + r.height / 2; R = r.width * 0.38;
      set(e.clientX, e.clientY); e.preventDefault(); e.stopPropagation();
    });
    el.addEventListener('pointermove', (e) => { if (e.pointerId === id) set(e.clientX, e.clientY); });
    const end = (e) => { if (e.pointerId !== id) return; id = null; v.x = v.y = 0; knob.style.transform = ''; };
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  }
  read(dt) {
    const k = this.keys;
    const kb = (a, b) => (k.has(a) || k.has(b) ? 1 : 0);
    let fwd = kb('KeyW', 'ArrowUp') - kb('KeyS', 'ArrowDown');
    let side = kb('KeyD', 'KeyD') - kb('KeyA', 'KeyA');
    let turn = kb('ArrowRight', 'ArrowRight') - kb('ArrowLeft', 'ArrowLeft');
    let up = kb('Space', 'Space') - kb('KeyC', 'KeyC');
    const pitchKeys = kb('PageUp', 'KeyR') - kb('PageDown', 'KeyV');
    let run = k.has('ShiftLeft') || k.has('ShiftRight');
    let jump = k.has('Space');
    const sm = this.sticks.move, sl = this.sticks.look;
    fwd += -sm.y; side += sm.x;
    const curve = (v) => Math.sign(v) * Math.pow(Math.abs(v), 1.6);
    let lookX = this.mouse.dx * 0.0022 * this.sens + curve(sl.x) * 2.6 * dt * this.sens;
    let lookY = (this.mouse.dy * 0.0022 * this.sens + curve(sl.y) * 1.8 * dt * this.sens) * (this.invertY ? -1 : 1) - pitchKeys * 1.2 * dt;
    let turnQE = kb('KeyE', 'KeyE') - kb('KeyQ', 'KeyQ');
    lookX += turnQE * 1.9 * dt;
    this.mouse.dx = this.mouse.dy = 0;
    // gamepad
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) {
      if (!p) continue;
      const dz = (v) => Math.abs(v) < 0.15 ? 0 : (v - Math.sign(v) * 0.15) / 0.85;
      side += dz(p.axes[0] || 0); fwd += -dz(p.axes[1] || 0);
      lookX += curve(dz(p.axes[2] || 0)) * 2.6 * dt * this.sens;
      lookY += curve(dz(p.axes[3] || 0)) * 1.8 * dt * this.sens * (this.invertY ? -1 : 1);
      const b = p.buttons.map(x => x.pressed);
      const edge = (i) => b[i] && !this.padPrev[i];
      if (edge(4) && !(this.onWheel && this.onWheel('-'))) this.onSpeed && this.onSpeed('-');
      if (edge(5) && !(this.onWheel && this.onWheel('+'))) this.onSpeed && this.onSpeed('+');
      if (edge(3)) this.onAction && this.onAction('KeyF');
      if (edge(9)) this.onAction && this.onAction('KeyM');
      if (b[0]) { jump = true; up += 1; }
      if (b[1]) up -= 1;
      if (b[10]) run = true;
      if (this.doom) this.padFire = !!(p.buttons[7] && p.buttons[7].value > 0.3);
      else fwd += (p.buttons[7] ? p.buttons[7].value : 0) - (p.buttons[6] ? p.buttons[6].value : 0);
      this.padPrev = b;
      break;
    }
    const recenter = !!this.recenter; this.recenter = false;
    const fire = this.fireMouse || this.fireStick || k.has('ControlLeft') || k.has('ControlRight') || k.has('Enter') || this.padFire;
    return { recenter, fire, fwd: Math.max(-1, Math.min(1, fwd)), side: Math.max(-1, Math.min(1, side)), turn, lookX, lookY, up, jump, run };
  }
}
