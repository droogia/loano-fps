// Loano FPS - atmosphere post pass, right after the scene render, in linear HDR:
//  1. wet reflections: screen-space ray march for wet, flat surfaces (puddles, soaked asphalt),
//     mirrored about the ground plane and wobbled by rain ripples;
//  2. volumetric fog: height fog (haze + low sea fog) ray-marched with the sun's shadow map, so
//     light shafts fall between buildings; noise drifts with the wind. Beyond the march range the
//     fog is integrated analytically.
// Quality: low = analytic fog only; medium = 12 fog steps + 20 reflection steps; high = 24 + 40.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { WX, WET_GLSL } from './weather.js';

export class AtmospherePass extends Pass {
  constructor(camera, env, quality) {
    super();
    this.camera = camera; this.env = env;
    const steps = { low: 0, medium: 12, high: 24 }[quality], ssr = { low: 0, medium: 20, high: 40 }[quality];
    this.uniforms = {
      tColor: { value: null }, tDepth: { value: null },
      tShadow: { value: null }, shadowM: { value: new THREE.Matrix4() }, hasShadow: { value: 0 },
      projM: { value: new THREE.Matrix4() }, projInv: { value: new THREE.Matrix4() }, camW: { value: new THREE.Matrix4() }, viewM: { value: new THREE.Matrix4() },
      camPos: { value: new THREE.Vector3() }, logFar: { value: 1 },
      sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunCol: { value: new THREE.Color() }, fogCol: { value: new THREE.Color() },
      haze: { value: 0.0001 }, low: { value: 0 }, lowH: { value: 40 },
      uTime: WX.uTime, uWind: WX.uWind, uFlash: WX.uFlash, uRain: WX.uRain, uWet: WX.uWet,
      res: { value: new THREE.Vector2(1, 1) }, frame: { value: 0 }, dbg: { value: 0 },
    };
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      defines: { FOG_STEPS: steps, SSR_STEPS: ssr },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `
        #include <packing>
        uniform sampler2D tColor, tDepth, tShadow;
        uniform mat4 shadowM, projM, projInv, camW, viewM;
        uniform vec3 camPos, sunDir, sunCol, fogCol;
        uniform vec3 uWind;
        uniform float logFar, hasShadow, haze, low, lowH, uTime, uFlash, uRain, uWet, frame;
        uniform vec2 res; uniform float dbg;
        varying vec2 vUv;
        ${WET_GLSL}
        float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)) + frame * 0.618)); }
        // logarithmic depth buffer -> view distance along -z
        float viewW(float d){ return exp2(d * logFar) - 1.0; }
        vec3 viewRay(vec2 uv){ vec4 v = projInv * vec4(uv * 2.0 - 1.0, 1.0, 1.0); v.xyz /= v.w; return v.xyz / -v.z; }
        vec3 worldAt(vec2 uv, out float w){ w = viewW(texture2D(tDepth, uv).x); return (camW * vec4(viewRay(uv) * w, 1.0)).xyz; }
        // optical depth of the two exponential layers along a segment (analytic)
        float layerOD(float d0, float H, float y0, float ry, float L){
          float a = d0 * exp(clamp(-y0 / H, -80.0, 4.0));
          if (abs(ry) < 1e-4) return a * L;
          return a * H / ry * (1.0 - exp(clamp(-ry * L / H, -80.0, 80.0)));
        }
        const float hazeH = 700.0;
        float density(vec3 p){
          float n = 1.0;
          #if FOG_STEPS > 0
          vec2 q = p.xz * 0.018 - uWind.xy * uTime * 0.018;
          n = 0.55 + 0.9 * wxn(q) * wxn(q * 2.7 + p.y * 0.04 + 3.1);
          #endif
          return haze * exp(-p.y / hazeH) + low * exp(-max(p.y, 0.0) / lowH) * n;
        }
        float sunVis(vec3 p){
          vec4 sc = shadowM * vec4(p, 1.0);
          if (sc.x < 0.0 || sc.x > 1.0 || sc.y < 0.0 || sc.y > 1.0 || sc.z > 1.0) return 1.0;
          return step(sc.z - 0.002, unpackRGBAToDepth(texture2D(tShadow, sc.xy)));
        }
        float phaseHG(float c, float g){ float g2 = g * g; return (1.0 - g2) / (4.0 * 3.14159 * pow(1.0 + g2 - 2.0 * g * c, 1.5)); }

        // half-float overflow (a tiny, very glossy highlight) or a NaN would be smeared into black or
        // white blocks by the bloom: clean every colour read from the scene
        vec3 safe(vec3 c){ return (all(greaterThanEqual(c, vec3(0.0))) && all(lessThan(c, vec3(60000.0)))) ? min(c, vec3(2000.0)) : vec3(0.0); }
        void main(){
          vec4 src = texture2D(tColor, vUv);
          vec3 col = safe(src.rgb);
          float dRaw = texture2D(tDepth, vUv).x;
          bool sky = dRaw >= 0.99999;
          float w; vec3 P = worldAt(vUv, w);
          vec3 V = P - camPos; float dist = length(V); vec3 rd = V / dist;
          if (sky) { rd = normalize((camW * vec4(viewRay(vUv), 0.0)).xyz); dist = 20000.0; P = camPos + rd * dist; }

          // ---------------- wet reflections
          #if SSR_STEPS > 0
          float refl = src.a < 0.495 ? 1.0 - src.a / 0.49 : 0.0;
          if (refl > 0.02 && !sky && dist < 220.0) {
            vec2 rp = wxRipples(P.xz, uTime) * uRain * (1.0 - smoothstep(6.0, 25.0, dist));
            vec3 N = normalize(vec3(rp.x, 1.0, rp.y));
            vec3 R = reflect(rd, N);
            float fres = 0.04 + 0.96 * pow(1.0 - max(dot(-rd, N), 0.0), 5.0);
            vec3 hitCol = vec3(0.0); float hit = 0.0;
            float stepL = 0.3 + dist * 0.03, jit = ign(gl_FragCoord.xy), grow = SSR_STEPS > 30 ? 1.12 : 1.2;
            vec3 q = P + R * stepL * jit;
            for (int i = 0; i < SSR_STEPS; i++) {
              q += R * stepL; stepL *= grow;
              vec4 cs = projM * viewM * vec4(q, 1.0);
              if (cs.w <= 0.0) break;
              vec2 suv = cs.xy / cs.w * 0.5 + 0.5;
              if (suv.x < 0.0 || suv.x > 1.0 || suv.y < 0.0 || suv.y > 1.0) break;
              float sceneW = viewW(texture2D(tDepth, suv).x);
              float dz = cs.w - sceneW;
              if (dz > 0.0 && dz < stepL * 2.5 + 0.3) {
                hitCol = safe(texture2D(tColor, suv).rgb);
                vec2 e = smoothstep(0.0, 0.08, suv) * smoothstep(1.0, 0.92, suv);
                float fi = float(i) / float(SSR_STEPS); hit = e.x * e.y * (1.0 - fi * fi);
                break;
              }
            }
            col = mix(col, hitCol, clamp(refl * fres * hit * 1.25, 0.0, 0.85));
            if (dbg > 0.5) { gl_FragColor = vec4(refl, hit, fres, 1.0); gl_FragDepth = dRaw; return; }
          }
          #endif

          // ---------------- fog
          float sunI = hasShadow;
          float cosT = dot(rd, sunDir);
          vec3 amb = fogCol;
          vec3 sunS = sunCol * (phaseHG(cosT, 0.72) * 9.0 + 0.25);
          float T = 1.0; vec3 ins = vec3(0.0);
          float marched = 0.0;
          #if FOG_STEPS > 0
          float L = min(dist, 260.0); float visAcc = 0.0;
          float ds = L / float(FOG_STEPS), j = ign(gl_FragCoord.xy + 17.0);
          for (int i = 0; i < FOG_STEPS; i++) {
            vec3 p = camPos + rd * (ds * (float(i) + j));
            float den = density(p);
            float vis = hasShadow > 0.5 ? sunVis(p) : 1.0; visAcc += vis;
            vec3 Li = amb + sunS * vis;
            float a = den * ds;
            ins += T * Li * a;
            T *= exp(-a);
          }
          marched = L;
          if (dbg > 1.5) { gl_FragColor = vec4(vec3(visAcc / float(FOG_STEPS)), 1.0); gl_FragDepth = dRaw; return; }
          #endif
          // analytic remainder
          float rem = dist - marched;
          if (rem > 0.0) {
            vec3 o = camPos + rd * marched;
            float od = layerOD(haze, hazeH, o.y, rd.y, rem) + layerOD(low, lowH, max(o.y, 0.0), rd.y, rem);
            if (sky) od = mix(od, min(od, 2.5), smoothstep(-0.004, 0.03, rd.y));
            float Tr = exp(-od);
            ins += T * (amb + sunS) * (1.0 - Tr);
            T *= Tr;
          }
          col = col * T + ins;
          // lightning lights up everything for an instant
          col += (col * 1.2 + vec3(0.02, 0.025, 0.035)) * uFlash;
          gl_FragColor = vec4(safe(col), 1.0);
          gl_FragDepth = dRaw;                 // keep the depth for the effects drawn after the fog (rain, halos)
        }`,
      depthTest: true, depthWrite: true, depthFunc: THREE.AlwaysDepth,
    });
    this.fsQuad = new FullScreenQuad(this.material);
  }

  setSize(w, h) { this.uniforms.res.value.set(w, h); }

  update(fogParams, renderer) {
    const U = this.uniforms, cam = this.camera, E = this.env;
    U.projM.value.copy(cam.projectionMatrix); U.projInv.value.copy(cam.projectionMatrixInverse);
    U.camW.value.copy(cam.matrixWorld); U.viewM.value.copy(cam.matrixWorldInverse);
    U.camPos.value.copy(cam.position);
    U.logFar.value = Math.log2(cam.far + 1);
    U.sunDir.value.copy(E.sunDir);
    U.sunCol.value.copy(E.sun.color).multiplyScalar(E.sun.intensity * 0.35);
    U.fogCol.value.copy(E.fogColor).multiplyScalar(0.9);
    U.haze.value = fogParams.haze; U.low.value = fogParams.low; U.lowH.value = fogParams.lowH;
    const sh = E.sun.shadow;
    if (E.sun.castShadow && sh.map) { U.tShadow.value = sh.map.texture; U.shadowM.value.copy(sh.matrix); U.hasShadow.value = 1; }
    else U.hasShadow.value = 0;
    U.frame.value = (U.frame.value + 1) % 64;
  }

  render(renderer, writeBuffer, readBuffer) {
    this.uniforms.tColor.value = readBuffer.texture;
    this.uniforms.tDepth.value = readBuffer.depthTexture;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.fsQuad.render(renderer);
  }
}
