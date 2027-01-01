// Loano FPS - first-person arms: two IK arms from the shoulders to the weapon's grip and
// fore-end, so hands follow the weapon through recoil, raising and bobbing.
import * as THREE from 'three';
import { IKLimb } from './ik.js';
import { mat, limbGeo, fit } from './doom_models.js';

export function makeArms(viewRoot) {
  const jacket = mat('cloth', 0x9a927a, { roughness: 0.95 });          // olive field jacket
  const glove = mat('grip', 0x4a3e34, { roughness: 0.7 });
  const bone = (r0, r1, len, m) => { const o = new THREE.Mesh(fit(limbGeo(r0, r1, len, 12), 2 * Math.PI * r0 / 0.1, len / 0.1), m); return o; };
  const hand = (kind) => {
    const g = new THREE.Group();
    const palm = new THREE.Mesh(new THREE.SphereGeometry(0.04, 12, 10), glove); palm.scale.set(0.9, 1.15, 0.7); g.add(palm);
    // four fingers and a thumb wrapped round the grip (torus arcs round the local axis)
    const wrap = new THREE.Group(); g.add(wrap);
    for (let i = 0; i < 4; i++) {
      const f = new THREE.Mesh(new THREE.TorusGeometry(0.026, 0.0105, 6, 10, Math.PI * 1.25), glove);
      f.position.z = -0.03 + i * 0.02; f.rotation.z = -0.4; wrap.add(f);
    }
    const th = new THREE.Mesh(new THREE.CapsuleGeometry(0.011, 0.04, 4, 6), glove); th.position.set(0.03, 0.02, 0.0); th.rotation.z = 0.9; g.add(th);
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.045, 0.05, 10), glove); cuff.position.y = 0.055; g.add(cuff);
    g.userData.wrap = wrap;
    return g;
  };
  const root = new THREE.Group(); viewRoot.add(root);
  const arms = [
    { side: 1, shoulder: new THREE.Vector3(0.17, -0.36, 0.5), pole: new THREE.Vector3(0.7, -0.9, 0.5), hand: hand('grip') },
    { side: -1, shoulder: new THREE.Vector3(-0.27, -0.34, 0.33), pole: new THREE.Vector3(-0.9, -0.8, 0.2), hand: hand('fore') },
  ];
  for (const A of arms) {
    const up = bone(0.055, 0.047, 0.34, jacket), lo = bone(0.046, 0.038, 0.33, jacket);
    A.limb = new IKLimb(root, up, lo, 0.34, 0.33, A.hand);
  }
  root.traverse(o => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; } });
  const p = new THREE.Vector3(), q = new THREE.Quaternion(), wq = new THREE.Quaternion(), tmp = new THREE.Quaternion();
  const axisY = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));   // torus axis -> local Y (vertical grips)
  return {
    root,
    update(weapon) {
      if (!weapon) return;
      weapon.updateMatrix();
      wq.copy(weapon.quaternion);
      for (const A of arms) {
        const right = A.side > 0;
        p.copy(right ? weapon.userData.grip : weapon.userData.fore).applyMatrix4(weapon.matrix);   // weapon space -> viewRoot
        A.limb.solve(A.shoulder, p, A.pole);
        // hand orientation: follows the weapon; fingers wrap a vertical grip or the horizontal fore-end
        const vertical = right || weapon.userData.foreKind === 'grip';
        A.hand.quaternion.copy(wq);
        if (vertical) A.hand.quaternion.multiply(axisY);
        if (weapon.userData.foreKind === 'handle' && !right) A.hand.quaternion.multiply(tmp.setFromEuler(new THREE.Euler(0, 0, Math.PI)));
        A.hand.userData.wrap.rotation.y = vertical ? 0 : 0;
      }
    },
  };
}
