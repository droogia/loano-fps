// Loano FPS - sky, sun, image-based lighting, fog and the sea
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { LAT0, LON0 } from './geo.js';

// Sun position for Loano on a mid-July day; t = local clock time (CEST, hours).
export function sunDirection(t, day = 196) {
  const rad = Math.PI / 180;
  const dec = 23.44 * Math.sin(2 * Math.PI * (284 + day) / 365) * rad;
  const solar = t - 2 + LON0 / 15;                       // CEST = UTC+2
  const H = (solar - 12) * 15 * rad;
  const lat = LAT0 * rad;
  const sinEl = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(H);
  const el = Math.asin(sinEl);
  const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(lat) - Math.tan(dec) * Math.cos(lat)) + Math.PI; // from north
  return { dir: new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), -Math.cos(el) * Math.cos(az)).normalize(), el: el / rad };
}

export class Environment {
  constructor(renderer, scene, quality) {
    this.renderer = renderer; this.scene = scene; this.q = quality;
    this.sky = new Sky(); this.sky.scale.setScalar(18000);
    this.sky.material.uniforms.turbidity.value = 3.2;
    this.sky.material.uniforms.rayleigh.value = 1.4;
    this.sky.material.uniforms.mieCoefficient.value = 0.004;
    this.sky.material.uniforms.mieDirectionalG.value = 0.82;
    scene.add(this.sky);
    // second sky for the environment map (no other objects)
    this.envScene = new THREE.Scene();
    this.envSky = new Sky(); this.envSky.scale.setScalar(1000);
    for (const k of ['turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG']) this.envSky.material.uniforms[k].value = this.sky.material.uniforms[k].value;
    this.envScene.add(this.envSky);
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envRT = null;

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = quality.shadows;
    this.sun.shadow.mapSize.set(quality.shadowSize, quality.shadowSize);
    const S = 140;
    Object.assign(this.sun.shadow.camera, { left: -S, right: S, top: S, bottom: -S, near: 10, far: 1800 });
    this.sun.shadow.camera.updateProjectionMatrix();
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.12;               // no acne stripes on long flat walls
    scene.add(this.sun, this.sun.target);
    this.hemi = new THREE.HemisphereLight(0xbfd6ff, 0x8a7a60, 0.25);
    scene.add(this.hemi);
    scene.fog = null;                                 // fog is volumetric now (atmosphere.js)
    this.fogColor = new THREE.Color(0xc8d6e2);
    this.horizon = new THREE.Color(); this.zenith = new THREE.Color(); this.sunColor = new THREE.Color();
    this.time = 18.0;
  }

  // Photographic sky (Poly Haven HDRI). The HDRI is rotated so its sun sits where the real sun is,
  // on a July afternoon, at the HDRI's own sun elevation.
  async loadPhotoSky(url, meta) {
    try {
      const tex = await new RGBELoader().setDataType(THREE.FloatType).loadAsync(url);
      tex.mapping = THREE.EquirectangularReflectionMapping;
      // copy with the sun disk clamped for image-based lighting (the DirectionalLight is the sun)
      const d = tex.image.data, c = new Float32Array(d.length);
      for (let i = 0; i < d.length; i++) c[i] = Math.min(d[i], 12);
      const envTex = new THREE.DataTexture(c, tex.image.width, tex.image.height, tex.format, THREE.FloatType);
      envTex.mapping = THREE.EquirectangularReflectionMapping; envTex.needsUpdate = true;
      envTex.colorSpace = tex.colorSpace;
      this.photo = { tex, env: this.pmrem.fromEquirectangular(envTex).texture, meta };
      envTex.dispose();
      const el0 = meta.sun_elev, phi0 = (meta.sun_u - 0.5) * Math.PI * 2;
      let best = 16, bd = 1e9;
      for (let t = 12.5; t < 20.5; t += 0.02) { const s = sunDirection(t); const d2 = Math.abs(s.el - el0); if (d2 < bd) { bd = d2; best = t; } }
      const want = sunDirection(best).dir;
      this.photo.time = best;
      this.photo.rot = phi0 - Math.atan2(want.z, want.x);
      const r = this.photo.rot, ce = Math.cos(el0 * Math.PI / 180);
      // HDRI sun direction rotated about Y by r
      const hx = ce * Math.cos(phi0), hz = ce * Math.sin(phi0);
      this.photo.sunDir = new THREE.Vector3(hx * Math.cos(r) + hz * Math.sin(r), Math.sin(el0 * Math.PI / 180), -hx * Math.sin(r) + hz * Math.cos(r)).normalize();
    } catch (e) { console.warn('photo sky unavailable', e); this.photo = null; }
  }

  setMode(mode, t) {
    this.mode = this.photo && mode === 'photo' ? 'photo' : 'dynamic';
    if (this.mode === 'photo') {
      const P = this.photo, m = P.meta;
      this.sky.visible = false;
      this.scene.background = P.tex;
      this.scene.backgroundRotation.set(0, P.rot, 0);
      this.scene.environment = P.env;
      this.scene.environmentRotation.set(0, P.rot, 0);
      this.scene.environmentIntensity = 0.9;
      this.scene.backgroundIntensity = 1.0;
      this.sunDir = P.sunDir.clone(); this.elev = m.sun_elev;
      this.sunColor.setRGB(1, 0.95, 0.88);
      this.sun.color.copy(this.sunColor); this.sun.intensity = 3.4;
      this.hemi.intensity = 0.0;
      this.horizon.setRGB(...m.horizon).multiplyScalar(1.9);
      this.zenith.setRGB(...m.zenith).multiplyScalar(1.4);
      this.fogColor.copy(this.horizon);
      this.renderer.toneMappingExposure = 0.85;
      this.time = P.time;
      this.keepBase();
    } else {
      this.sky.visible = true;
      this.scene.background = null;
      this.scene.backgroundRotation.set(0, 0, 0); this.scene.environmentRotation.set(0, 0, 0);
      this.setTime(t);
    }
  }

  setTime(t) {
    if (this.mode === 'photo') return;
    this.time = t;
    const { dir, el } = sunDirection(t);
    this.sunDir = dir; this.elev = el;
    const pos = dir.clone().multiplyScalar(1000);
    this.sky.material.uniforms.sunPosition.value.copy(pos);
    this.envSky.material.uniforms.sunPosition.value.copy(pos);
    // sun colour/intensity: warmer and weaker near the horizon
    const e = Math.max(0, el);
    const warm = 1 - Math.min(1, e / 25);
    this.sunColor.setRGB(1, 0.96 - 0.28 * warm, 0.9 - 0.5 * warm);
    this.sun.color.copy(this.sunColor);
    this.sun.intensity = el < -2 ? 0 : 4.2 * Math.min(1, (el + 2) / 10);
    this.hemi.intensity = 0.08 + 0.12 * Math.min(1, e / 30);
    // fog / horizon colour
    this.horizon.setRGB(0.76, 0.83, 0.9).lerp(new THREE.Color(0.98, 0.76, 0.56), warm * 0.85);
    if (el < 3) this.horizon.lerp(new THREE.Color(0.45, 0.42, 0.5), Math.min(1, (3 - el) / 8));
    this.zenith.setRGB(0.22, 0.42, 0.72).lerp(new THREE.Color(0.25, 0.32, 0.5), warm * 0.5);
    this.fogColor.copy(this.horizon);
    this.renderer.toneMappingExposure = 0.42 + 0.18 * warm;
    // environment map (image based lighting) from the sky
    if (this.envRT) this.envRT.dispose();
    this.envRT = this.pmrem.fromScene(this.envScene, 0, 0.1, 2000);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.32 + 0.1 * Math.min(1, e / 30);
    this.keepBase();
  }
  keepBase() {
    this.base = { sun: this.sun.intensity, envI: this.scene.environmentIntensity, hemi: this.hemi.intensity,
      bgI: this.scene.backgroundIntensity, fog: this.fogColor.clone(), sunCol: this.sunColor.clone() };
  }
  // clouds dim the sun and soften shadows; a storm greys everything; lightning flashes
  applyWeather(c, flash) {
    const B = this.base; if (!B) return;
    const cl = c.cloud;
    this.sun.intensity = B.sun * (1 - 0.9 * Math.pow(cl, 1.4));
    this.sun.shadow.intensity = 1 - 0.75 * Math.pow(cl, 1.2);
    this.scene.environmentIntensity = B.envI * (1 - 0.4 * cl) * (1 - 0.35 * c.storm);
    this.scene.backgroundIntensity = B.bgI * (1 - 0.55 * cl) * (1 - 0.3 * c.storm);
    const day = Math.max(0, Math.min(1, (this.elev + 4) / 14));
    this.hemi.color.setRGB(0.75, 0.8, 0.88);
    this.hemi.intensity = B.hemi + (0.45 * cl * (1 - 0.4 * c.storm)) * day + flash * 3.0;
    const grey = new THREE.Color(0.55, 0.58, 0.62).multiplyScalar(0.35 + 0.65 * day * (1 - 0.5 * c.storm));
    this.fogColor.copy(B.fog).lerp(grey, Math.min(1, cl * 0.9 + c.low * 0.3));
    this.horizonW = this.fogColor;
  }

  follow(cam) {
    // shadow frustum centred on the player, snapped to texels to avoid shimmering
    const S = 140, size = this.q.shadowSize;
    const step = (2 * S) / size;
    const t = cam.position.clone();
    this.sky.position.copy(cam.position);
    const lightRot = new THREE.Matrix4().lookAt(this.sunDir, new THREE.Vector3(), new THREE.Vector3(0, 1, 0));
    const inv = lightRot.clone().invert();
    t.applyMatrix4(inv); t.x = Math.round(t.x / step) * step; t.y = Math.round(t.y / step) * step; t.applyMatrix4(lightRot);
    this.sun.target.position.copy(t);
    this.sun.position.copy(t).addScaledVector(this.sunDir, 900);
    this.sun.target.updateMatrixWorld();
  }
}

// ---------------------------------------------------------------- sea
export function createSea(TX, depthTex, ext, env) {
  const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
    time: { value: 0 }, nmap: { value: null }, depthMap: { value: null }, ext: { value: new THREE.Vector4() },
    sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunColor: { value: new THREE.Color(1, 1, 1) },
    skyH: { value: new THREE.Color() }, skyZ: { value: new THREE.Color() }, sunI: { value: 1 },
  }]);
  uniforms.nmap.value = TX.waterNormals; uniforms.depthMap.value = depthTex; uniforms.ext.value = ext;
  const mat = new THREE.ShaderMaterial({
    uniforms, fog: true, transparent: true,
    vertexShader: `
      #include <common>
      varying vec3 vW;
      #include <fog_pars_vertex>
      #include <logdepthbuf_pars_vertex>
      void main(){
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        vec4 mvPosition = viewMatrix * w;
        gl_Position = projectionMatrix * mvPosition;
        #include <logdepthbuf_vertex>
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform float time, sunI; uniform sampler2D nmap, depthMap; uniform vec4 ext;
      uniform vec3 sunDir, sunColor, skyH, skyZ;
      varying vec3 vW;
      #include <fog_pars_fragment>
      #include <logdepthbuf_pars_fragment>
      vec3 nrm(vec2 p){ return texture2D(nmap, p).xyz * 2.0 - 1.0; }
      void main(){
        #include <logdepthbuf_fragment>
        vec2 p = vW.xz;
        vec3 n = nrm(p / 41.0 + time * vec2(0.010, 0.006)) + nrm(p / 13.0 + time * vec2(-0.008, 0.012)) * 0.6 + nrm(p / 230.0 + time * vec2(0.002, -0.001)) * 0.8;
        float dist = length(cameraPosition - vW);
        float flat_ = smoothstep(150.0, 3000.0, dist);
        vec3 N = normalize(vec3(n.x * 0.32 * (1.0 - flat_ * 0.8), 1.0, n.y * 0.32 * (1.0 - flat_ * 0.8)));
        vec3 V = normalize(cameraPosition - vW);
        vec3 R = reflect(-V, N); R.y = abs(R.y);
        float fres = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
        vec3 sky = mix(skyH, skyZ, pow(R.y, 0.45));
        vec2 suv = (vW.xz - ext.xy) / ext.zw;
        float inside = step(0.0, suv.x) * step(suv.x, 1.0) * step(0.0, suv.y) * step(suv.y, 1.0);
        vec4 dm = texture2D(depthMap, clamp(suv, 0.0, 1.0));
        float depth = mix(24.0, dm.r * 24.0, inside);
        vec3 deep = vec3(0.012, 0.075, 0.12), shallow = vec3(0.07, 0.36, 0.38);
        vec3 water = mix(shallow, deep, smoothstep(0.3, 9.0, depth)) * (0.25 + 0.75 * sunI);
        float sunDot = max(dot(R, sunDir), 0.0);
        vec3 spec = sunColor * (pow(sunDot, 900.0) * 30.0 + pow(sunDot, 90.0) * 0.6) * sunI;
        vec3 col = mix(water, sky, fres) + spec;
        // shore foam: lapping bands near the waterline
        float fn = texture2D(nmap, p / 7.0 + time * 0.02).z;
        float band = smoothstep(0.75, 1.0, sin(depth * 9.0 - time * 1.6 + fn * 3.0) * 0.5 + 0.5);
        float foam = (smoothstep(0.9, 0.05, depth) * 0.7 + band * smoothstep(1.4, 0.2, depth) * 0.6) * inside * smoothstep(0.35, 0.6, fn);
        col = mix(col, vec3(0.92) * (0.4 + 0.6 * sunI), clamp(foam, 0.0, 1.0));
        float alpha = clamp(0.28 + depth * 0.35 + fres * 0.5 + foam, 0.0, 1.0);
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  const g = new THREE.PlaneGeometry(36000, 36000, 1, 1);
  g.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(g, mat);
  m.renderOrder = 1;
  m.name = 'sea';
  m.update = (dt) => {
    uniforms.time.value += dt;
    uniforms.sunDir.value.copy(env.sunDir);
    uniforms.sunColor.value.copy(env.sunColor);
    uniforms.skyH.value.copy(env.horizon);
    uniforms.skyZ.value.copy(env.zenith);
    uniforms.sunI.value = Math.max(0.05, Math.min(1, (env.elev + 3) / 15));
  };
  return m;
}
