// Loano FPS - inverse kinematics: an analytic two-bone solver, IK limbs, and a procedural gait
// that plants feet on the terrain and steps when the body has moved too far from them.
import * as THREE from 'three';

const DOWN = new THREE.Vector3(0, -1, 0);
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3();

// Two-bone IK. root, target, pole in the same space; writes the joint (knee/elbow) and the
// reached end (target clamped to the limb's reach). Returns the reach ratio.
export function solveTwoBone(root, target, l1, l2, pole, outJoint, outEnd) {
  const dir = _a.subVectors(target, root);
  let d = dir.length();
  const maxR = (l1 + l2) * 0.999, minR = Math.abs(l1 - l2) + 1e-3;
  const dc = Math.min(maxR, Math.max(minR, d));
  if (d < 1e-6) dir.set(0, -1, 0); else dir.divideScalar(d);
  outEnd.copy(root).addScaledVector(dir, dc);
  // law of cosines: distance along dir to the joint's foot point, and the joint's height off the line
  const a = (l1 * l1 - l2 * l2 + dc * dc) / (2 * dc);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  // bend direction: the pole projected perpendicular to dir
  const bend = _b.subVectors(pole, root);
  bend.addScaledVector(dir, -bend.dot(dir));
  if (bend.lengthSq() < 1e-8) bend.set(0, 0, 1).addScaledVector(dir, -dir.z);
  bend.normalize();
  outJoint.copy(root).addScaledVector(dir, a).addScaledVector(bend, h);
  return d / (l1 + l2);
}

// point a bone object (whose geometry hangs along its local -Y from the origin) from p to q
export function aim(obj, p, q, twistRef) {
  obj.position.copy(p);
  _c.subVectors(q, p).normalize();
  obj.quaternion.setFromUnitVectors(DOWN, _c);
}

// A two-segment limb living in `parent` space. upper / lower: Object3D bones (-Y along the bone).
export class IKLimb {
  constructor(parent, upper, lower, l1, l2, end = null) {
    this.parent = parent; this.upper = upper; this.lower = lower; this.l1 = l1; this.l2 = l2; this.end = end;
    parent.add(upper, lower); if (end) parent.add(end);
    this.joint = new THREE.Vector3(); this.tip = new THREE.Vector3();
  }
  // root, target, pole in parent space
  solve(root, target, pole) {
    const r = solveTwoBone(root, target, this.l1, this.l2, pole, this.joint, this.tip);
    aim(this.upper, root, this.joint);
    aim(this.lower, this.joint, this.tip);
    if (this.end) this.end.position.copy(this.tip);
    return r;
  }
}

// Procedural gait. Each leg: { limb, hip (local), rest (local foot spot on the ground), group, pole (local) }.
// Feet stay planted in the world; a leg steps (with an arc) once its foot is further than `stride`
// from where it would rest, and only while the legs of the other group are down.
export class Gait {
  constructor(root, legs, { stride = 0.4, stepTime = 0.28, lift = 0.15, lead = 0.35 } = {}) {
    this.root = root; this.legs = legs; this.stride = stride; this.stepTime = stepTime; this.lift = lift; this.lead = lead;
    for (const L of legs) { L.foot = new THREE.Vector3(); L.from = new THREE.Vector3(); L.to = new THREE.Vector3(); L.t = 1; L.init = false; }
    this.prev = new THREE.Vector3(); this.vel = new THREE.Vector3(); this.first = true;
  }
  // groundAt(x, z) -> world y (three.js coordinates)
  update(dt, groundAt, scale = 1) {
    const R = this.root;
    R.updateMatrixWorld();
    _d.setFromMatrixPosition(R.matrixWorld);
    if (this.first) { this.prev.copy(_d); this.first = false; }
    this.vel.subVectors(_d, this.prev).divideScalar(Math.max(dt, 1e-3)); this.vel.y = 0;
    this.prev.copy(_d);
    const speed = this.vel.length();
    const stepT = this.stepTime / Math.min(2.2, Math.max(1, speed / (2.2 * scale)));
    const busy = [false, false];
    for (const L of this.legs) if (L.t < 1) busy[L.group] = true;
    for (const L of this.legs) {
      const want = _a.copy(L.rest); R.localToWorld(want);
      want.addScaledVector(this.vel, this.lead * this.stepTime * 2);
      want.y = groundAt(want.x, want.z);
      if (!L.init) { L.foot.copy(want); L.init = true; L.t = 1; }
      if (L.t >= 1) {
        const far = Math.hypot(L.foot.x - want.x, L.foot.z - want.z) > this.stride * scale || Math.abs(L.foot.y - want.y) > 0.6 * scale;
        if (far && !busy[1 - L.group]) { L.from.copy(L.foot); L.to.copy(want); L.t = 0; busy[L.group] = true; }
      }
      if (L.t < 1) {
        L.t = Math.min(1, L.t + dt / stepT);
        const s = L.t * L.t * (3 - 2 * L.t);
        L.to.x = want.x; L.to.z = want.z; L.to.y = want.y;            // retarget while moving
        L.foot.lerpVectors(L.from, L.to, s);
        L.foot.y += Math.sin(Math.PI * L.t) * this.lift * scale;
      }
      // solve in root space
      const tgt = _b.copy(L.foot); R.worldToLocal(tgt);
      L.limb.solve(L.hip, tgt, L.pole);
    }
    return speed;
  }
  // how much the body should bob (0..1): high when a leg is mid-stride
  get bob() { let b = 0; for (const L of this.legs) if (L.t < 1) b = Math.max(b, Math.sin(Math.PI * L.t)); return b; }
}
