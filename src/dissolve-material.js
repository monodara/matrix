/**
 * src/dissolve-material.js
 * Stage 4B：建筑空间溶解控制器
 *
 * 克隆建筑材质（含 InstancedMesh / 多材质组），用 onBeforeCompile 注入
 * 与世界坐标一致的 Dissolve 阈值；原材质引用保存，结束时原样恢复。
 * 不修改 Generator、不 dispose 任何建筑自有资源。
 */

import * as THREE from 'three';

/** 与 fragment shader 共用的 3D value noise（CPU 版，逐行对应 GLSL） */
export function hash31(x, y, z) {
  let px = (x * 0.1031) % 1; if (px < 0) px += 1;
  let py = (y * 0.1031) % 1; if (py < 0) py += 1;
  let pz = (z * 0.1031) % 1; if (pz < 0) pz += 1;
  const d = px * (py + 33.33) + py * (pz + 33.33) + pz * (px + 33.33);
  px += d; py += d; pz += d;
  const r = (px + py) * pz;
  return ((r % 1) + 1) % 1;
}

export function noise3D(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  let fx = x - ix, fy = y - iy, fz = z - iz;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  fz = fz * fz * (3 - 2 * fz);
  const mix = (a, b, t) => a + (b - a) * t;
  const n000 = hash31(ix, iy, iz);
  const n100 = hash31(ix + 1, iy, iz);
  const n010 = hash31(ix, iy + 1, iz);
  const n110 = hash31(ix + 1, iy + 1, iz);
  const n001 = hash31(ix, iy, iz + 1);
  const n101 = hash31(ix + 1, iy, iz + 1);
  const n011 = hash31(ix, iy + 1, iz + 1);
  const n111 = hash31(ix + 1, iy + 1, iz + 1);
  return mix(
    mix(mix(n000, n100, fx), mix(n010, n110, fx), fy),
    mix(mix(n001, n101, fx), mix(n011, n111, fx), fy),
    fz
  );
}

/** 粒子与建筑共用的释放阈值函数 */
export function releaseThreshold(worldPos, totalHeight = 828) {
  const x = Array.isArray(worldPos) ? worldPos[0] : worldPos.x;
  const y = Array.isArray(worldPos) ? worldPos[1] : worldPos.y;
  const z = Array.isArray(worldPos) ? worldPos[2] : worldPos.z;
  const n = noise3D(x * 0.03, y * 0.03, z * 0.03);
  // 从上往下解构：高度越高阈值越小，先被 uDissolve 越过
  const v = ((totalHeight - y) / totalHeight) * 0.75 + n * 0.25;
  return Math.max(0, Math.min(1, v));
}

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
  float s4b_release(vec3 worldPos, float totalHeight) {
    float n = s4b_noise3D(worldPos * 0.03);
    // 从上往下解构：高度越高阈值越小
    return clamp(((totalHeight - worldPos.y) / totalHeight) * 0.75 + n * 0.25, 0.0, 1.0);
  }
`;

/**
 * 创建建筑溶解控制器。
 * @param {object} ctx {generator, scene, renderer}
 */
export function createDissolveController({ generator, scene, renderer }) {
  const dissolveUniform = { value: 0 };
  const heightUniform = { value: Number(generator?.data?.totalHeight || 828) };
  const originals = [];
  const clones = [];
  const cloneByOriginal = new Map(); // 共享材质只克隆一次
  let applied = false;
  let disposed = false;

  const sun = scene?.getObjectByName?.('sun') || null;
  const saved = { sunShadow: null, needsUpdate: false };

  function setupMaterial(mat) {
    if (!mat) return mat;
    if (cloneByOriginal.has(mat)) return cloneByOriginal.get(mat);
    const clone = mat.clone();
    clone.onBeforeCompile = (shader) => {
      shader.uniforms.uDissolve = dissolveUniform;
      shader.uniforms.uTotalHeight = heightUniform;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vS4bWorld;')
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
           #ifdef USE_INSTANCING
             vS4bWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
           #else
             vS4bWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
           #endif`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           varying vec3 vS4bWorld;
           uniform float uDissolve;
           uniform float uTotalHeight;
           ${NOISE_GLSL}`
        )
        .replace(
          '#include <clipping_planes_fragment>',
          `#include <clipping_planes_fragment>
           if (uDissolve > s4b_release(vS4bWorld, uTotalHeight)) discard;`
        );
    };
    clone.customProgramCacheKey = () => 'stage4b-dissolve-v1';
    clones.push(clone);
    cloneByOriginal.set(mat, clone);
    return clone;
  }

  function apply() {
    if (applied || disposed) return;
    const root = generator?.group;
    if (!root) return;
    root.traverse((obj) => {
      if (!obj.isMesh || !obj.material) return;
      const before = obj.material;
      const after = Array.isArray(before)
        ? before.map((m) => setupMaterial(m))
        : setupMaterial(before);
      originals.push({ obj, material: before });
      obj.material = after;
    });
    applied = true;
  }

  function restore() {
    if (!applied) return;
    for (const item of originals) {
      item.obj.material = item.material;
    }
    applied = false;
    dissolveUniform.value = 0;
  }

  return {
    get applied() { return applied; },

    /** 设置统一溶解进度 [0,1] */
    setDissolve(value) {
      const v = Math.max(0, Math.min(1, Number(value) || 0));
      dissolveUniform.value = v;
      if (v > 0 && !applied) apply();
    },

    /** 解构期间关闭阴影；返回时恢复（由 controller 自行管理） */
    beginShadowless() {
      if (saved.sunShadow !== null) return;
      saved.sunShadow = sun ? sun.castShadow : null;
      if (sun) sun.castShadow = false;
      saved.needsUpdate = true;
    },

    endShadowless() {
      if (saved.sunShadow === null) return;
      if (sun) sun.castShadow = saved.sunShadow;
      if (renderer && saved.needsUpdate) renderer.shadowMap.needsUpdate = true;
      saved.sunShadow = null;
    },

    /** 恢复原材质（不释放克隆，供重复演出复用） */
    reset() {
      restore();
      this.endShadowless();
    },

    /** 幂等释放：恢复原材质并释放所有克隆 */
    dispose() {
      if (disposed) return;
      disposed = true;
      restore();
      this.endShadowless();
      for (const m of clones) m.dispose();
      clones.length = 0;
      cloneByOriginal.clear();
      originals.length = 0;
    }
  };
}
