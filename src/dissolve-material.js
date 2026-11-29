/**
 * src/dissolve-material.js
 * Stage 4B/6B.2：建筑空间溶解控制器。
 *
 * 克隆建筑材质（含 InstancedMesh / 多材质组），用 onBeforeCompile 注入
 * Building Local 的 Dissolve 阈值；原材质引用保存，结束时原样恢复。
 * 不修改 Generator、不 dispose 任何建筑自有资源。
 */

import * as THREE from 'three';
import { mat4Identity, mat4Invert, mat4Multiply } from './world/legacy-adapter.js';
import {
  hash31,
  noise3D,
  releaseThreshold as releaseThresholdCPU,
  resolveDissolveOptions,
  DISSOLVE_DEFAULTS
} from './world/dissolve-options.js';

export { hash31, noise3D, releaseThresholdCPU as releaseThreshold, DISSOLVE_DEFAULTS };
export { resolveDissolveOptions } from './world/dissolve-options.js';

export const NOISE_GLSL = /* glsl */ `
  float s4b_hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }
  float s4b_noise3D(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float n000 = s4b_hash31(i + vec3(0.0, 0.0, 0.0));
    float n100 = s4b_hash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = s4b_hash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = s4b_hash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = s4b_hash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = s4b_hash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = s4b_hash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = s4b_hash31(i + vec3(1.0, 1.0, 1.0));
    return mix(
      mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
      mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
      f.z
    );
  }
  // 统一阈值：localY 相对 baseY 归一化后从上往下释放；seed 映射到噪声坐标偏移。
  float s4b_release_ex(vec3 localPos, float baseY, float height,
                       float noiseScale, float heightWeight, float noiseWeight, float seedOffset) {
    float n = s4b_noise3D(vec3(localPos.x + seedOffset, localPos.y - baseY + seedOffset * 0.7,
                              localPos.z - seedOffset * 0.3) * noiseScale);
    float h = max(height, 0.0001);
    float normalized = clamp((localPos.y - baseY) / h, 0.0, 1.0);
    return clamp((1.0 - normalized) * heightWeight + n * noiseWeight, 0.0, 1.0);
  }
  // 兼容旧调用（Building Local、baseY=0、默认权重）
  float s4b_release(vec3 localPos, float height) {
    return s4b_release_ex(localPos, 0.0, height, 0.03, 0.75, 0.25, 0.0);
  }
`;

function isIdentity(m) {
  const I = mat4Identity();
  return m.every((v, i) => Math.abs(v - I[i]) < 1e-9);
}

/**
 * 创建建筑溶解控制器。
 * @param {object} ctx {generator, building?, renderer, options?}
 */
export function createDissolveController({ generator, building = null, renderer, options = {} }) {
  const root = building?.root || generator?.group || null;
  const cfg = resolveDissolveOptions(options, {
    height: building?.height ?? building?.totalHeight ?? generator?.data?.totalHeight,
    baseY: building?.baseY ?? 0
  });
  const dissolveUniform = { value: 0 };
  const thresholdUniforms = {
    uDissolveHeight: { value: cfg.height },
    uDissolveBaseY: { value: cfg.baseY },
    uDissolveNoiseScale: { value: cfg.noiseScale },
    uDissolveHeightWeight: { value: cfg.heightWeight },
    uDissolveNoiseWeight: { value: cfg.noiseWeight },
    uDissolveSeedOffset: { value: cfg.seedOffset }
  };
  const originals = [];
  const clones = [];
  const cloneByKey = new Map();
  let applied = false;
  let disposed = false;

  // 旧入口保持原有全局阴影行为；新 building 实例默认不写全局环境，改用注入的令牌控制器。
  const legacyShadow = options.legacyShadow !== undefined ? !!options.legacyShadow : !building;
  const shadowController = options.shadowController || null;
  const shadowToken = { id: `dissolve-${Math.random().toString(36).slice(2)}` };
  const sun = legacyShadow ? (sceneLookupSun(generator)) : null;
  const saved = { sunShadow: null, needsUpdate: false, tokenHeld: false };

  function sceneLookupSun(g) {
    const scene = g?.group?.parent;
    return scene?.getObjectByName?.('sun') || null;
  }

  function relativeFor(obj) {
    if (!building || !root) return mat4Identity();
    root.updateWorldMatrix?.(true, false);
    obj.updateWorldMatrix?.(true, false);
    const inv = mat4Invert(root.matrixWorld.elements);
    if (!inv) return mat4Identity();
    return mat4Multiply(inv, obj.matrixWorld.elements);
  }

  function setupMaterial(mat, relative) {
    if (!mat) return mat;
    const key = `${mat.uuid}|${isIdentity(relative) ? 'id' : relative.join(',')}`;
    if (cloneByKey.has(key)) return cloneByKey.get(key);
    const clone = mat.clone();
    const relativeUniform = { value: new THREE.Matrix4().fromArray(relative) };
    const localUniforms = {
      uDissolve: dissolveUniform,
      ...thresholdUniforms,
      uS4bRelative: relativeUniform
    };
    clone.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, localUniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          varying vec3 vS4bLocal;
          uniform mat4 uS4bRelative;`)
        .replace(
          '#include <project_vertex>',
          `#include <project_vertex>
           #ifdef USE_INSTANCING
             vS4bLocal = (uS4bRelative * instanceMatrix * vec4(transformed, 1.0)).xyz;
           #else
             vS4bLocal = (uS4bRelative * vec4(transformed, 1.0)).xyz;
           #endif`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           varying vec3 vS4bLocal;
           uniform float uDissolve;
           uniform float uDissolveHeight;
           uniform float uDissolveBaseY;
           uniform float uDissolveNoiseScale;
           uniform float uDissolveHeightWeight;
           uniform float uDissolveNoiseWeight;
           uniform float uDissolveSeedOffset;
           ${NOISE_GLSL}`
        )
        .replace(
          '#include <clipping_planes_fragment>',
          `#include <clipping_planes_fragment>
           if (uDissolve > s4b_release_ex(vS4bLocal, uDissolveBaseY, uDissolveHeight,
             uDissolveNoiseScale, uDissolveHeightWeight, uDissolveNoiseWeight, uDissolveSeedOffset)) discard;`
        );
    };
    clone.customProgramCacheKey = () => 'stage4b-dissolve-v2';
    clones.push(clone);
    cloneByKey.set(key, clone);
    return clone;
  }

  function apply() {
    if (applied || disposed || !root) return;
    root.traverse((obj) => {
      if (!obj.isMesh || !obj.material) return;
      const relative = relativeFor(obj);
      const before = obj.material;
      const after = Array.isArray(before)
        ? before.map((m) => setupMaterial(m, relative))
        : setupMaterial(before, relative);
      originals.push({ obj, material: before });
      obj.material = after;
    });
    applied = true;
  }

  function restore() {
    if (!applied) return;
    for (const item of originals) item.obj.material = item.material;
    originals.length = 0;
    applied = false;
    dissolveUniform.value = 0;
  }

  return {
    get applied() { return applied; },
    get config() { return { ...cfg }; },
    /** 只读 uniform 引用，供测试/同建筑矩阵效果核对阈值状态 */
    getUniforms() {
      return {
        uDissolve: dissolveUniform,
        uDissolveHeight: thresholdUniforms.uDissolveHeight,
        uDissolveBaseY: thresholdUniforms.uDissolveBaseY,
        uDissolveNoiseScale: thresholdUniforms.uDissolveNoiseScale,
        uDissolveHeightWeight: thresholdUniforms.uDissolveHeightWeight,
        uDissolveNoiseWeight: thresholdUniforms.uDissolveNoiseWeight,
        uDissolveSeedOffset: thresholdUniforms.uDissolveSeedOffset
      };
    },

    /** 供未来 Particle System 复用同一阈值的只读描述 */
    getThresholdDescriptor() { return { ...cfg, noise: noise3D, threshold: releaseThresholdCPU }; },

    setDissolve(value) {
      const v = Math.max(0, Math.min(1, Number(value) || 0));
      dissolveUniform.value = v;
      if (v > 0 && !applied) apply();
    },

    beginShadowless() {
      if (saved.tokenHeld) return;
      if (shadowController && typeof shadowController.acquire === 'function') {
        shadowController.acquire(shadowToken);
        saved.tokenHeld = true;
      } else if (legacyShadow && sun) {
        saved.sunShadow = sun.castShadow;
        sun.castShadow = false;
        saved.needsUpdate = true;
        saved.tokenHeld = true;
      }
    },

    endShadowless() {
      if (!saved.tokenHeld) return;
      if (shadowController && typeof shadowController.release === 'function') {
        shadowController.release(shadowToken);
      } else if (legacyShadow && sun) {
        sun.castShadow = saved.sunShadow;
        if (renderer && saved.needsUpdate) renderer.shadowMap.needsUpdate = true;
        saved.sunShadow = null;
      }
      saved.tokenHeld = false;
    },

    reset() {
      restore();
      this.endShadowless();
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      restore();
      this.endShadowless();
      for (const m of clones) m.dispose();
      clones.length = 0;
      cloneByKey.clear();
    }
  };
}
