// Loano FPS - weather simulation: a slow automatic cycle of clear sky, clouds, rain, thunderstorms
// and Ligurian sea fog ("caligo"). It drives shared shader uniforms (wetness, rain, wind, night),
// the sun and sky light, a procedural cloud dome, GPU rain, lightning bolts and the sounds.
import * as THREE from 'three';
import { SFX } from './audio.js';

// shared uniforms: every material patched by wetify() / windify() reads these
export const WX = {
  uTime: { value: 0 },
  uWet: { value: 0 },          // 0 dry .. 1 soaked (puddles grow with it)
  uRain: { value: 0 },         // current rain intensity (ripples)
  uWind: { value: new THREE.Vector3(1, 0, 2) },   // world wind (x, z) and speed in m/s (z component = speed)
  uNight: { value: 0 },        // 0 day .. 1 night (lit windows, signs, lamps)
  uDark: { value: 0 },         // storm gloom: people switch on the lights
  uFlash: { value: 0 },        // lightning
};

export const STATES = {
  clear:  { name: 'Clear',        cloud: 0.05, rain: 0,    haze: 1.0, low: 0.0,  wind: 3,   storm: 0 },
  cloudy: { name: 'Cloudy',       cloud: 0.65, rain: 0,    haze: 1.6, low: 0.05, wind: 6,   storm: 0 },
  rain:   { name: 'Rain',         cloud: 0.88, rain: 0.55, haze: 3.5, low: 0.15, wind: 7,   storm: 0 },
  storm:  { name: 'Thunderstorm', cloud: 1.0,  rain: 1.0,  haze: 5.0, low: 0.25, wind: 14,  storm: 1 },
  fog:    { name: 'Sea fog',      cloud: 0.35, rain: 0,    haze: 2.0, low: 1.0,  wind: 1.5, storm: 0 },
};
// automatic sequence; every step lasts 1.5 - 3.5 minutes
const NEXT = { clear: ['cloudy', 'cloudy', 'fog'], cloudy: ['rain', 'storm', 'clear'], rain: ['cloudy', 'storm'], storm: ['rain', 'cloudy'], fog: ['clear', 'cloudy'] };

// ------------------------------------------------------------------ GLSL shared by wet surfaces and the post pass
export const WET_GLSL = `
float wxh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float wxn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(wxh(i), wxh(i+vec2(1,0)), f.x), mix(wxh(i+vec2(0,1)), wxh(i+vec2(1,1)), f.x), f.y); }
// puddle field: low-frequency blobs, 0..1
float wxPuddle(vec2 p){ return wxn(p * 0.23) * 0.62 + wxn(p * 0.71 + 7.3) * 0.28 + wxn(p * 2.3) * 0.1; }
// rain ripples: expanding rings in a jittered grid, returns a normal offset (xz)
vec2 wxRipples(vec2 p, float t){
  vec2 acc = vec2(0.0);
  for (int k = 0; k < 2; k++) {
    vec2 q = p * (k == 0 ? 3.1 : 4.7) + float(k) * 13.7;
    vec2 i = floor(q), f = fract(q) - 0.5;
    float h = wxh(i + float(k) * 3.1);
    vec2 c = vec2(wxh(i + 1.7), wxh(i + 4.3)) - 0.5;
    float ph = fract(t * (0.9 + h * 0.5) + h);
    vec2 d = f - c * 0.6; float r = length(d);
    float ring = sin((r - ph * 0.55) * 60.0) * smoothstep(0.55 * ph + 0.05, 0.55 * ph - 0.02, r) * smoothstep(0.0, 0.15, r) * (1.0 - ph);
    acc += d / max(r, 1e-3) * ring;
  }
  return acc * 0.35;
}`;

// ------------------------------------------------------------------ material patches
// k = how much the surface can get wet/shiny (asphalt 1, stone 0.8, plaster 0.3, grass 0.15)
// opts.encode: write the reflectivity into alpha for the screen-space reflection pass
// opts.kFn: GLSL expression overriding k per pixel (terrain: from the landcover)
export function wetify(mat, k = 1, opts = {}) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    if (prev) prev.call(mat, sh, r);
    Object.assign(sh.uniforms, { uWet: WX.uWet, uRain: WX.uRain, uTime: WX.uTime });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWxPos; varying vec3 vWxN;')
      .replace('#include <project_vertex>', `#include <project_vertex>
{ vec4 wxp = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
  wxp = instanceMatrix * wxp;
  #endif
  vWxPos = (modelMatrix * wxp).xyz; vWxN = inverseTransformDirection(transformedNormal, viewMatrix); }`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uWet, uRain, uTime; varying vec3 vWxPos; varying vec3 vWxN;\n${WET_GLSL}\nfloat wxRefl = 0.0;`)
      .replace('#include <lights_physical_fragment>', `
{
  float wk = ${opts.kFn || k.toFixed(3)};
  float up = clamp(normalize(vWxN).y, 0.0, 1.0);
  float flatS = smoothstep(0.8, 0.97, up);
  float wet = clamp(uWet * wk * (0.45 + 0.55 * smoothstep(0.2, 0.9, up)), 0.0, 1.0);
  float pud = wxPuddle(vWxPos.xz) * flatS;
  float cover = 1.0 - uWet * 0.42;                          // puddles spread as it keeps raining
  float pw = smoothstep(cover, cover + 0.06, pud) * step(0.35, wk) * smoothstep(0.35, 0.7, uWet);
  diffuseColor.rgb *= mix(1.0, 0.55, wet);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.7, pw);
  roughnessFactor = mix(roughnessFactor, 0.25, wet * 0.8);
  roughnessFactor = mix(roughnessFactor, 0.07, pw);      // not lower: the sun's highlight would overflow
  if (uRain > 0.01) {
    vec2 rp = wxRipples(vWxPos.xz, uTime) * uRain * (pw * 1.0 + wet * 0.25) * flatS * (1.0 - smoothstep(6.0, 25.0, length(vViewPosition)));
    normal = normalize(normal + (viewMatrix * vec4(rp.x, 0.0, rp.y, 0.0)).xyz);
  }
  wxRefl = flatS * (wet * 0.35 + pw * 0.9);
}
#include <lights_physical_fragment>`);
    if (opts.encode) sh.fragmentShader = sh.fragmentShader.replace('#include <dithering_fragment>',
      '#include <dithering_fragment>\ngl_FragColor.a = 0.49 * (1.0 - clamp(wxRefl, 0.0, 1.0));');
  };
  mat.customProgramCacheKey = () => (mat.userData.cacheKey || '') + 'wet' + k + (opts.encode ? 'e' : '') + (opts.kFn || '');
  mat.userData.cacheKey = mat.customProgramCacheKey();
  return mat;
}

// wind sway: foliage, awnings, umbrellas. amp in metres at the top (local +y), stiff at the base
export function windify(mat, amp = 0.15, height = 4) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    if (prev) prev.call(mat, sh, r);
    Object.assign(sh.uniforms, { uWind: WX.uWind, uTime: WX.uTime });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uWind; uniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{ vec3 wo = vec3(0.0);
  #ifdef USE_INSTANCING
  wo = instanceMatrix[3].xyz;
  #endif
  wo += modelMatrix[3].xyz;
  float ph = dot(wo.xz, vec2(0.13, 0.17));
  float sp = uWind.z;
  float gust = 0.55 + 0.45 * sin(uTime * 0.7 + ph * 0.3) * sin(uTime * 0.23 + ph);
  float bend = pow(clamp(transformed.y / ${height.toFixed(2)}, 0.0, 1.5), 1.6) * ${amp.toFixed(3)} * sp * 0.12 * gust;
  float flutter = sin(uTime * (2.0 + sp * 0.35) + ph * 4.0 + transformed.x * 1.7 + transformed.z * 1.3) * 0.25;
  vec2 wd = normalize(uWind.xy + 1e-4);
  transformed.x += wd.x * bend * (1.0 + flutter);
  transformed.z += wd.y * bend * (1.0 + flutter);
  transformed.y += flutter * bend * 0.2; }`);
  };
  mat.customProgramCacheKey = () => (mat.userData.cacheKey || '') + 'wind' + amp + '/' + height;
  mat.userData.cacheKey = mat.customProgramCacheKey();
  return mat;
}

// ------------------------------------------------------------------ the weather system
export class Weather {
  constructor(scene, env, Q, quality, fxScene) {
    this.scene = scene; this.fx = fxScene || scene; this.env = env; this.Q = Q;
    this.mode = 'auto';
    this.state = 'clear'; this.stateT = 60 + Math.random() * 60;
    this.cur = { ...STATES.clear };
    this.wet = 0; this.windA = Math.random() * 6.28; this.gustT = 0;
    this.boltT = 8; this.flash = 0; this.flashSeq = [];
    this.thunders = [];
    this.buildClouds();
    this.buildRain(quality === 'low' ? 3500 : quality === 'medium' ? 9000 : 16000);
    this.buildBolt();
  }

  set(mode) { this.mode = mode; if (mode !== 'auto') { this.state = mode; } else this.stateT = 60 + Math.random() * 90; }
  get label() { return STATES[this.state].name + (this.mode === 'auto' ? '' : ' (fixed)'); }

  // procedural cloud layer: fbm on a plane 2 km up, drifting with the wind
  buildClouds() {
    this.cloudU = { uTime: WX.uTime, uCover: { value: 0 }, uStorm: { value: 0 }, uSun: { value: new THREE.Vector3(0, 1, 0) },
      uSunCol: { value: new THREE.Color(1, 1, 1) }, uDay: { value: 1 }, uFlash: WX.uFlash, uOff: { value: new THREE.Vector2() } };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.cloudU, transparent: true, depthWrite: false, side: THREE.BackSide,
      vertexShader: `#include <common>
        varying vec3 vDir;
        #include <logdepthbuf_pars_vertex>
        void main(){ vDir = position; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: `uniform float uTime, uCover, uStorm, uDay, uFlash; uniform vec3 uSun, uSunCol; uniform vec2 uOff;
        varying vec3 vDir;
        #include <logdepthbuf_pars_fragment>
        float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
          return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
        float fbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 6; i++) { s += n(p) * a; p = p * 2.03 + 11.7; a *= 0.5; } return s; }
        void main(){
          #include <logdepthbuf_fragment>
          vec3 d = normalize(vDir);
          if (d.y < -0.02) discard;
          vec2 p = d.xz / max(d.y + 0.08, 0.02) * 1.6 + uOff;
          float f = fbm(p * 0.9);
          float th = 1.0 - uCover * 1.05;
          float dens = smoothstep(th - 0.08, th + 0.25, f);
          float dens2 = smoothstep(th, th + 0.35, fbm(p * 0.9 + uSun.xz * 0.06));   // a step towards the sun: self-shadow
          float lit = clamp(1.0 - (dens2 - dens * 0.4) * 1.4, 0.15, 1.0);
          float sunF = pow(max(dot(d, uSun), 0.0), 8.0);
          vec3 base = mix(vec3(0.82, 0.84, 0.88), vec3(0.32, 0.34, 0.38), uStorm * 0.9 + uCover * 0.15);
          vec3 col = base * (0.35 + 0.65 * lit) * uSunCol * (0.25 + 0.75 * uDay) + uSunCol * sunF * 0.6 * (1.0 - dens) ;
          col += vec3(0.7, 0.75, 1.0) * uFlash * 2.5 * (0.5 + 0.5 * f);
          float horizon = smoothstep(-0.02, 0.12, d.y);
          float a = dens * horizon * clamp(uCover * 1.6, 0.0, 1.0);
          a = max(a, smoothstep(0.75, 1.0, uCover) * 0.85 * horizon);             // overcast: a full grey ceiling
          gl_FragColor = vec4(col, a);
        }`,
    });
    this.clouds = new THREE.Mesh(new THREE.SphereGeometry(14000, 48, 24), mat);
    this.clouds.frustumCulled = false; this.clouds.renderOrder = -1;
    this.scene.add(this.clouds);
  }

  // GPU rain: streak quads in a box that follows the camera, wrapped in the shader
  buildRain(n) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const seeds = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { seeds[i * 4] = Math.random(); seeds[i * 4 + 1] = Math.random(); seeds[i * 4 + 2] = Math.random(); seeds[i * 4 + 3] = Math.random(); }
    g.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4));
    g.instanceCount = 0; this.rainN = n;
    this.rainU = { uTime: WX.uTime, uWind: WX.uWind, uCam: { value: new THREE.Vector3() }, uBright: { value: 1 }, uFlash: WX.uFlash };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.rainU, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      vertexShader: `#include <common>
        attribute vec4 seed; uniform float uTime; uniform vec3 uWind, uCam;
        varying float vA, vV;
        #include <logdepthbuf_pars_vertex>
        void main(){
          vec3 box = vec3(44.0, 26.0, 44.0);
          float fall = 7.5 + seed.w * 2.0;
          vec3 vel = vec3(uWind.x * 0.4, -fall, uWind.y * 0.4);
          vec3 p = seed.xyz * box + vel * uTime;
          p = mod(p - uCam + box * 0.5, box) + uCam - box * 0.5;
          vec3 dir = normalize(vel);
          vec3 toCam = normalize(cameraPosition - p);
          vec3 side = normalize(cross(dir, toCam));
          float len = 0.45 + seed.w * 0.3;
          float dist = length(p - cameraPosition);
          vec3 w = p + side * position.x * (0.008 + dist * 0.0015) - dir * position.y * len;
          vA = smoothstep(0.6, 2.5, dist) * (1.0 - smoothstep(14.0, 22.0, dist)) / (1.0 + dist * 0.08);
          vV = position.y;
          vec4 mv = viewMatrix * vec4(w, 1.0);
          gl_Position = projectionMatrix * mv;
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: `uniform float uBright, uFlash; varying float vA, vV;
        #include <logdepthbuf_pars_fragment>
        void main(){
          #include <logdepthbuf_fragment>
          float a = vA * (1.0 - vV * 0.7) * 0.38;
          gl_FragColor = vec4(vec3(0.8, 0.85, 0.95) * (0.12 + 1.9 * uBright + uFlash * 4.0), a);
        }`,
    });
    this.rain = new THREE.Mesh(g, mat);
    this.rain.frustumCulled = false; this.rain.renderOrder = 3;
    this.fx.add(this.rain);
  }

  // a jagged lightning bolt (procedural geometry rebuilt at every strike)
  buildBolt() {
    this.bolt = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 3.2, 4.5), transparent: true, depthWrite: false, fog: false }));
    this.bolt.visible = false; this.bolt.frustumCulled = false;
    this.scene.add(this.bolt);
  }
  strike(cam) {
    const a = Math.random() * Math.PI * 2, dist = 500 + Math.random() * 2500;
    const gx = cam.position.x + Math.cos(a) * dist, gz = cam.position.z + Math.sin(a) * dist;
    const pts = [];
    let x = gx + (Math.random() - 0.5) * 200, y = 1100, z = gz + (Math.random() - 0.5) * 200;
    const branch = (x0, y0, z0, y1, w) => {
      let px = x0, py = y0, pz = z0; const out = [[px, py, pz, w]];
      while (py > y1) { py -= 25 + Math.random() * 45; px += (Math.random() - 0.5) * 60; pz += (Math.random() - 0.5) * 60; out.push([px, py, pz, w]); }
      return out;
    };
    const main = branch(x, y, z, 0, 5);
    const lines = [main];
    for (let b = 0; b < 3; b++) { const s = main[2 + (Math.random() * (main.length - 4) | 0)]; lines.push(branch(s[0], s[1], s[2], s[1] - 200 - Math.random() * 300, 2.2)); }
    const pos = [];
    const right = new THREE.Vector3(), tmp = new THREE.Vector3();
    for (const L of lines) for (let i = 0; i < L.length - 1; i++) {
      const p = L[i], q = L[i + 1];
      tmp.set(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
      right.set(cam.position.x - p[0], 0, cam.position.z - p[2]).cross(tmp).normalize().multiplyScalar(p[3]);
      pos.push(p[0] - right.x, p[1] - right.y, p[2] - right.z, p[0] + right.x, p[1] + right.y, p[2] + right.z, q[0] + right.x, q[1] + right.y, q[2] + right.z,
        p[0] - right.x, p[1] - right.y, p[2] - right.z, q[0] + right.x, q[1] + right.y, q[2] + right.z, q[0] - right.x, q[1] - right.y, q[2] - right.z);
    }
    this.bolt.geometry.dispose();
    this.bolt.geometry = new THREE.BufferGeometry(); this.bolt.geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    this.bolt.visible = true; this.boltLife = 0.25;
    this.flashSeq = [0, 0.08, 0.16, 0.3].map((t, i) => ({ t, v: i % 2 ? 0.3 : 1 - i * 0.15 }));
    this.flashT = 0;
    this.thunders.push({ t: dist / 343, d: dist });
    this.strikes = (this.strikes || 0) + 1;
  }

  update(dt, cam, player) {
    WX.uTime.value += dt;
    // ---- state machine
    if (this.mode === 'auto') {
      this.stateT -= dt;
      if (this.stateT <= 0) {
        const opts = NEXT[this.state];
        this.state = opts[Math.random() * opts.length | 0];
        this.stateT = 90 + Math.random() * 120;
      }
    }
    const tgt = STATES[this.state], c = this.cur;
    const k = 1 - Math.exp(-dt / 22);                       // weather fronts take ~20 s to change
    for (const key of ['cloud', 'rain', 'haze', 'low', 'wind', 'storm']) c[key] += (tgt[key] - c[key]) * k * (key === 'rain' && tgt.rain > c.rain ? 0.6 : 1);
    // rain soaks the town, sun and wind dry it
    if (c.rain > 0.05) this.wet = Math.min(1, this.wet + c.rain * dt / 45);
    else this.wet = Math.max(0, this.wet - dt * (0.002 + 0.004 * (1 - c.cloud) + c.wind * 0.0002));
    // wind: slowly veering direction, gusts
    this.windA += dt * 0.01 * Math.sin(WX.uTime.value * 0.01);
    this.gustT += dt;
    const gust = 1 + 0.35 * Math.sin(this.gustT * 0.9) * Math.sin(this.gustT * 0.37 + 1.3);
    const ws = c.wind * gust;
    WX.uWind.value.set(Math.cos(this.windA) * ws, Math.sin(this.windA) * ws, ws);
    WX.uWet.value = this.wet; WX.uRain.value = c.rain;
    // ---- lightning
    if (c.storm > 0.6) {
      this.boltT -= dt;
      if (this.boltT <= 0) { this.strike(cam); this.boltT = 5 + Math.random() * 14; }
    }
    let fl = 0;
    if (this.flashSeq.length) {
      this.flashT += dt;
      for (const f of this.flashSeq) if (this.flashT >= f.t && this.flashT < f.t + 0.07) fl = Math.max(fl, f.v);
      if (this.flashT > 0.5) this.flashSeq = [];
    }
    this.flash += (fl - this.flash) * Math.min(1, dt * 40);
    WX.uFlash.value = this.flash;
    if (this.bolt.visible && (this.boltLife -= dt) <= 0) this.bolt.visible = false;
    this.bolt.material.opacity = Math.min(1, this.flash * 1.5 + 0.2);
    for (const t of this.thunders) if ((t.t -= dt) <= 0) { SFX.thunder(t.d); t.done = true; }
    this.thunders = this.thunders.filter(t => !t.done);
    SFX.rainLevel(c.rain, c.wind);
    // ---- sky and light
    const E = this.env;
    const day = THREE.MathUtils.clamp((E.elev + 4) / 14, 0, 1);
    WX.uNight.value = 1 - day;
    WX.uDark.value = Math.max(0, c.cloud - 0.5) * 0.9 + c.storm * 0.5;
    const cu = this.cloudU;
    cu.uCover.value = c.cloud; cu.uStorm.value = c.storm; cu.uSun.value.copy(E.sunDir); cu.uSunCol.value.copy(E.sunColor); cu.uDay.value = day;
    cu.uOff.value.x += WX.uWind.value.x * dt * 0.0012; cu.uOff.value.y += WX.uWind.value.y * dt * 0.0012;
    this.clouds.position.copy(cam.position);
    E.applyWeather(c, this.flash);
    // ---- rain
    const rc = Math.round(this.rainN * Math.min(1, c.rain * 1.1));
    this.rain.geometry.instanceCount = rc; this.rain.visible = rc > 0;
    this.rainU.uCam.value.copy(cam.position);
    this.rainU.uBright.value = 0.25 + 0.75 * day * (1 - c.storm * 0.5);
  }

  // parameters for the fog / reflection pass
  fogParams() {
    const c = this.cur;
    return { haze: 0.00008 * c.haze, low: 0.02 * c.low, lowH: 30 + 20 * (1 - c.low) };
  }
}
