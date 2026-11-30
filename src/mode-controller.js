/**
 * src/mode-controller.js
 * Stage 5：Day / Night / Geometry / Matrix 四模式统一控制器
 *
 * 共享建筑几何与相机；切换不重建建筑、不重置视角。
 * 环境参数平滑插值，可中断；覆盖层（窗格灯光 / 技术线框 / Matrix 字符流）按模式显隐。
 */

import * as THREE from 'three';
import { showVisibilityScale } from './particle-utils.js';
import { relativeMatrix, mat4Identity } from './world/legacy-adapter.js';

export const MODE = Object.freeze({
  DAY: 'DAY',
  NIGHT: 'NIGHT',
  GEOMETRY: 'GEOMETRY',
  MATRIX: 'MATRIX'
});

export const MODE_LABEL = Object.freeze({
  [MODE.DAY]: 'STAGE 5 · DAY',
  [MODE.NIGHT]: 'STAGE 5 · NIGHT',
  [MODE.GEOMETRY]: 'STAGE 5 · GEOMETRY',
  [MODE.MATRIX]: 'STAGE 5 · MATRIX'
});

/** 简单确定性 hash */
function hash01(n) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/** Night：退台平台边缘向上洗墙的暖色光带 */
function createWallWash(generator) {
  const positions = [];
  const colors = [];
  const schedule = generator?.getSetbackSchedule?.() || [];
  const heights = schedule.map((s) => s.floor * 3.6).filter((y) => y > 10 && y < 800);
  for (const f of [17, 40, 73, 109, 136, 154]) heights.push(f * 3.6);
  // 多级柔和渐变：平台边缘渐亮，向上平滑衰减到 0，避免硬边亮块
  const washHeight = 26;
  const levels = [0, 0.12, 0.4, 1];
  const intensities = [0.42, 0.68, 0.26, 0.0];
  const baseColor = [1.0, 0.86, 0.62];

  for (const y of heights) {
    const profiles = levels.map((t) => generator?.getProfileAt?.(y + t * washHeight));
    if (profiles.some((p) => !p || !p.points)) continue;
    const stride = Math.max(1, Math.floor(profiles[0].points.length / 2 / 140));
    for (let l = 0; l < levels.length - 1; l++) {
      const a = profiles[l].points, b = profiles[l + 1].points;
      const na = a.length / 2, nb = b.length / 2;
      const ca = baseColor.map((v) => v * intensities[l]);
      const cb = baseColor.map((v) => v * intensities[l + 1]);
      const ya = y + levels[l] * washHeight;
      const yb = y + levels[l + 1] * washHeight;
      for (let i = 0; i < na; i += stride) {
        const j = (i + stride) % na;
        const ka = Math.min(i, nb - 1), kb = Math.min(j, nb - 1);
        const v0 = [a[i * 2], ya, a[i * 2 + 1]];
        const v1 = [a[j * 2], ya, a[j * 2 + 1]];
        const v2 = [b[ka * 2], yb, b[ka * 2 + 1]];
        const v3 = [b[kb * 2], yb, b[kb * 2 + 1]];
        positions.push(...v0, ...v1, ...v2, ...v1, ...v3, ...v2);
        colors.push(...ca, ...ca, ...cb, ...ca, ...cb, ...cb);
      }
    }
  }
  if (!positions.length) return null;

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 414, 0), 1000);
  const material = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return { mesh, geometry, material };
}

/** Night：程序化窗格灯光 + 退台/机电层水平光带 */
function createNightLights(generator) {
  const group = new THREE.Group();
  group.name = 'stage5-night-lights';
  group.visible = false; // 透明度归零时完全不提交绘制
  const sample = generator?.sampleFacade?.(12000, { seed: 91017 });
  let pointsGeometry = null;
  let pointsMaterial = null;
  let pointsMesh = null;

  if (sample && sample.count > 0) {
    // 用贴合幕墙法线的小平面表示窗户：近看是窗格，远看是灯光点
    pointsGeometry = new THREE.PlaneGeometry(1.5, 3.0);
    pointsMaterial = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending
    });
    pointsMesh = new THREE.InstancedMesh(pointsGeometry, pointsMaterial, sample.count);
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    for (let i = 0; i < sample.count; i++) {
      const o = i * 3;
      const px = sample.positions[o], py = sample.positions[o + 1], pz = sample.positions[o + 2];
      dummy.position.set(px, py, pz);
      dummy.lookAt(px + sample.normals[o], py + sample.normals[o + 1], pz + sample.normals[o + 2]);
      dummy.updateMatrix();
      pointsMesh.setMatrixAt(i, dummy.matrix);
      const h = hash01(i + 1);
      const lit = h > 0.42;
      const warm = hash01(i * 3 + 7) > 0.3;
      const brightness = lit ? 0.9 + hash01(i * 5 + 3) * 0.5 : 0.02;
      color.setRGB(
        (warm ? 1.0 : 0.78) * brightness,
        (warm ? 0.82 : 0.9) * brightness,
        (warm ? 0.45 : 1.0) * brightness
      );
      pointsMesh.setColorAt(i, color);
    }
    pointsMesh.instanceMatrix.needsUpdate = true;
    if (pointsMesh.instanceColor) pointsMesh.instanceColor.needsUpdate = true;
    pointsMesh.frustumCulled = false;
    group.add(pointsMesh);
  }

  // 水平光带：退台高度 + 机电层高度，沿真实截面生成暖黄环线
  const ribbonPositions = [];
  const schedule = generator?.getSetbackSchedule?.() || [];
  const heights = schedule.map((s) => s.floor * 3.6).filter((y) => y > 10 && y < 828);
  for (const f of [17, 40, 73, 109, 136, 154]) heights.push(f * 3.6);
  for (const y of heights) {
    const profile = generator?.getProfileAt?.(y);
    if (!profile || !profile.points) continue;
    const pts = profile.points;
    const n = pts.length / 2;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      ribbonPositions.push(pts[i * 2], y, pts[i * 2 + 1], pts[j * 2], y, pts[j * 2 + 1]);
    }
  }
  let ribbonGeometry = null;
  let ribbonMaterial = null;
  if (ribbonPositions.length) {
    ribbonGeometry = new THREE.BufferGeometry();
    ribbonGeometry.setAttribute('position', new THREE.Float32BufferAttribute(ribbonPositions, 3));
    ribbonGeometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 414, 0), 1000);
    ribbonMaterial = new THREE.LineBasicMaterial({
      color: 0xffe4ba,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const ribbon = new THREE.LineSegments(ribbonGeometry, ribbonMaterial);
    ribbon.frustumCulled = false;
    group.add(ribbon);
  }

  const wash = createWallWash(generator);
  if (wash) group.add(wash.mesh);

  return {
    group,
    getOpacity() {
      return pointsMaterial ? pointsMaterial.opacity : (ribbonMaterial ? ribbonMaterial.opacity : 0);
    },
    setOpacity(v) {
      const o = Math.max(0, Math.min(1, v));
      group.visible = o > 1e-3;
      if (pointsMaterial) pointsMaterial.opacity = o;
      if (ribbonMaterial) ribbonMaterial.opacity = o;
      if (wash) wash.material.opacity = o * 0.6;
    },
    dispose() {
      if (pointsMesh) pointsMesh.dispose();
      if (pointsGeometry) pointsGeometry.dispose();
      if (pointsMaterial) pointsMaterial.dispose();
      if (ribbonGeometry) ribbonGeometry.dispose();
      if (ribbonMaterial) ribbonMaterial.dispose();
      if (wash) {
        wash.geometry.dispose();
        wash.material.dispose();
      }
    }
  };
}

/** Geometry：从真实 tier/截面生成 Y 形轮廓与竖直棱线 */
function createGeometryLines(generator) {
  const group = new THREE.Group();
  group.name = 'stage5-geometry-lines';
  group.visible = false; // 透明度归零时完全不提交绘制
  const material = new THREE.LineBasicMaterial({
    color: 0x2f9dff,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending
  });
  const glowMaterial = new THREE.LineBasicMaterial({
    color: 0x0d4f8f,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending
  });
  const positions = [];
  const tiers = generator?.getTiers?.() || [];
  const rings = [];

  // 楼层水平线：每一层 ringY 生成一个 Y 形轮廓环（每 2 点取 1）
  for (const tier of tiers) {
    const ys = tier.ringYs && tier.ringYs.length ? tier.ringYs : [tier.y1];
    for (const y of ys) {
      const profile = generator?.getProfileAt?.(y);
      if (!profile || !profile.points) continue;
      const pts = profile.points;
      rings.push({ pts, y });
      const n = pts.length / 2;
      const stride = Math.max(1, Math.floor(n / 180));
      for (let i = 0; i < n; i += stride) {
        const j = (i + stride) % n;
        positions.push(pts[i * 2], y, pts[i * 2 + 1], pts[j * 2], y, pts[j * 2 + 1]);
      }
    }
  }

  // 竖向棱线：每 15° 一根，连接相邻楼层环
  if (rings.length >= 2) {
    const m = Math.min(rings[0].pts.length, rings[rings.length - 1].pts.length) / 2;
    const stride = Math.max(1, Math.floor(m / 24));
    for (let i = 0; i < m; i += stride) {
      for (let r = 0; r < rings.length - 1; r++) {
        const a = rings[r], b = rings[r + 1];
        if (i * 2 + 1 >= a.pts.length || i * 2 + 1 >= b.pts.length) continue;
        positions.push(a.pts[i * 2], a.y, a.pts[i * 2 + 1]);
        positions.push(b.pts[i * 2], b.y, b.pts[i * 2 + 1]);
      }
    }
  }

  // 裙楼水平环线：从 podium 几何按高度分桶
  const podium = (generator?.getSurfaceGeometries?.() || []).find((s) => s.name === 'podium');
  if (podium && podium.geometry) {
    const pa = podium.geometry.attributes.position;
    const buckets = new Map();
    for (let i = 0; i < pa.count; i++) {
      const y = Math.round(pa.getY(i) / 1.2) * 1.2;
      if (!buckets.has(y)) buckets.set(y, []);
      buckets.get(y).push([pa.getX(i), pa.getZ(i)]);
    }
    for (const [y, pts] of buckets) {
      const sorted = pts.sort((a, b) => Math.atan2(a[1], a[0]) - Math.atan2(b[1], b[0]));
      for (let i = 0; i < sorted.length; i += 3) {
        const a = sorted[i], b = sorted[(i + 3) % sorted.length];
        positions.push(a[0], y, a[1], b[0], y, b[1]);
      }
    }
  }

  // 尖塔线框：getProfileAt() 在尖塔区间返回 null，直接从 LatheGeometry 顶点生成。
  // LatheGeometry 顶点按 (轮廓点 i) × (radialSegments + 1) 排列。
  const spire = (generator?.getSurfaceGeometries?.() || []).find((s) => s.name === 'spire');
  if (spire && spire.geometry) {
    const sp = spire.geometry.attributes.position;
    const segments = generator?.params?.spire?.radialSegments || 48;
    const perRing = segments + 1;
    const ringCount = Math.floor(sp.count / perRing);
    if (ringCount > 1) {
      const ringStep = Math.max(1, Math.floor(ringCount / 22));
      for (let i = 0; i < ringCount; i += ringStep) {
        for (let j = 0; j < segments; j++) {
          const a = i * perRing + j;
          const b = i * perRing + j + 1;
          positions.push(sp.getX(a), sp.getY(a), sp.getZ(a), sp.getX(b), sp.getY(b), sp.getZ(b));
        }
      }
      const ribStep = Math.max(1, Math.floor(segments / 24));
      for (let j = 0; j <= segments; j += ribStep) {
        for (let i = 0; i < ringCount - 1; i++) {
          const a = i * perRing + j;
          const b = (i + 1) * perRing + j;
          positions.push(sp.getX(a), sp.getY(a), sp.getZ(a), sp.getX(b), sp.getY(b), sp.getZ(b));
        }
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 414, 0), 1000);
  const lines = new THREE.LineSegments(geometry, material);
  const glow = new THREE.LineSegments(geometry, glowMaterial);
  lines.frustumCulled = false;
  glow.frustumCulled = false;
  group.add(glow, lines);
  return {
    group,
    getOpacity() { return material.opacity / 0.95; },
    setOpacity(v) {
      const o = Math.max(0, Math.min(1, v));
      group.visible = o > 1e-3;
      material.opacity = o * 0.95;
      glowMaterial.opacity = o * 0.35;
    },
    dispose() { geometry.dispose(); material.dispose(); glowMaterial.dispose(); }
  };
}

/** 空覆盖层：缺少可选能力时安全降级，不生成任何 GPU 资源 */
function emptyOverlay(name) {
  const group = new THREE.Group();
  group.name = name;
  group.visible = false;
  return {
    group,
    getOpacity() { return 0; },
    setOpacity() {},
    dispose() {}
  };
}

/**
 * 通用 Night 覆盖层：只消费建筑提供的 nightProfile，不复制 Burj 专用推导。
 */
function createGenericNightLights(building) {
  const profile = building?.nightProfile || building?.adapter?.getNightProfile?.() || null;
  const windows = profile?.windows;
  if (!profile || !windows || !windows.positions || !windows.positions.length) return emptyOverlay('generic-night-lights');

  const group = new THREE.Group();
  group.name = 'generic-night-lights';
  group.visible = false;
  const count = Math.floor(windows.positions.length / 3);
  const geometry = new THREE.PlaneGeometry(windows.width || 1.5, windows.height || 3.0);
  const material = new THREE.MeshBasicMaterial({
    transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending
  });
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const seed = Number.isFinite(windows.seed) ? windows.seed : 0;
  for (let i = 0; i < count; i++) {
    const o = i * 3;
    const x = windows.positions[o], y = windows.positions[o + 1], z = windows.positions[o + 2];
    dummy.position.set(x, y, z);
    if (windows.normals) dummy.lookAt(x + windows.normals[o], y + windows.normals[o + 1], z + windows.normals[o + 2]);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    const h = hash01(i + 1 + seed);
    const b = h > 0.42 ? 1.0 : 0.03;
    color.setRGB(b * (h > 0.7 ? 1.0 : 0.72), b * 0.82, b * (h > 0.7 ? 0.45 : 1.0));
    mesh.setColorAt(i, color);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.frustumCulled = false;
  group.add(mesh);

  const bandPositions = [];
  for (const band of profile.bands || []) {
    if (!band.points) continue;
    const pts = band.points;
    const n = pts.length / 2;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      bandPositions.push(pts[i * 2], band.y, pts[i * 2 + 1], pts[j * 2], band.y, pts[j * 2 + 1]);
    }
  }
  let bandGeometry = null, bandMaterial = null;
  if (bandPositions.length) {
    bandGeometry = new THREE.BufferGeometry();
    bandGeometry.setAttribute('position', new THREE.Float32BufferAttribute(bandPositions, 3));
    bandMaterial = new THREE.LineBasicMaterial({ color: 0xffe4ba, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
    const bands = new THREE.LineSegments(bandGeometry, bandMaterial);
    bands.frustumCulled = false;
    group.add(bands);
  }

  let washGeometry = null, washMaterial = null;
  if (profile.wash?.positions?.length) {
    washGeometry = new THREE.BufferGeometry();
    washGeometry.setAttribute('position', new THREE.Float32BufferAttribute(profile.wash.positions, 3));
    if (profile.wash.colors) washGeometry.setAttribute('color', new THREE.Float32BufferAttribute(profile.wash.colors, 3));
    washMaterial = new THREE.MeshBasicMaterial({
      vertexColors: !!profile.wash.colors, transparent: true, opacity: 0,
      side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending
    });
    const wash = new THREE.Mesh(washGeometry, washMaterial);
    wash.frustumCulled = false;
    group.add(wash);
  }

  return {
    group,
    getOpacity() { return material.opacity; },
    setOpacity(v) {
      const o = Math.max(0, Math.min(1, v));
      group.visible = o > 1e-3;
      material.opacity = o;
      if (bandMaterial) bandMaterial.opacity = o;
      if (washMaterial) washMaterial.opacity = o * 0.6;
    },
    dispose() {
      mesh.dispose(); geometry.dispose(); material.dispose();
      if (bandGeometry) bandGeometry.dispose();
      if (bandMaterial) bandMaterial.dispose();
      if (washGeometry) washGeometry.dispose();
      if (washMaterial) washMaterial.dispose();
    }
  };
}

/** 通用 Geometry 降级：从表面几何包围盒生成少量边线，不假设楼层/退台/尖塔 */
function fallbackWireframe(building) {
  const root = building?.root || null;
  const surfaces = building?.surfaces || building?.adapter?.getSurfaces?.() || [];
  const out = [];
  const buildingMatrix = root?.matrixWorld?.elements ? Array.from(root.matrixWorld.elements) : mat4Identity();
  const mat = new THREE.Matrix4();
  const v = new THREE.Vector3();
  for (const surface of surfaces) {
    const geometry = surface?.geometry;
    if (!geometry) continue;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const bb = geometry.boundingBox;
    if (!bb) continue;
    const raw = surface.matrixWorld?.elements || surface.matrixWorld;
    const rel = relativeMatrix(buildingMatrix, raw ? Array.from(raw) : mat4Identity(), null);
    mat.fromArray(rel);
    const min = bb.min, max = bb.max;
    const corners = [
      [min.x, min.y, min.z], [max.x, min.y, min.z], [max.x, max.y, min.z], [min.x, max.y, min.z],
      [min.x, min.y, max.z], [max.x, min.y, max.z], [max.x, max.y, max.z], [min.x, max.y, max.z]
    ].map((p) => { v.set(p[0], p[1], p[2]).applyMatrix4(mat); return [v.x, v.y, v.z]; });
    const edges = [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
    for (const [a, b] of edges) out.push(...corners[a], ...corners[b]);
    const instances = surface.instanceMatrices || surface.instanceMatrix;
    if (instances && instances.length) {
      const count = Math.min(24, Math.floor(instances.length / 16));
      for (let i = 1; i < count; i++) {
        const im = Array.from(instances.slice(i * 16, i * 16 + 16));
        const relInst = relativeMatrix(buildingMatrix, raw ? Array.from(raw) : mat4Identity(), im);
        mat.fromArray(relInst);
        const shifted = [
          [min.x, min.y, min.z], [max.x, min.y, min.z], [max.x, max.y, min.z], [min.x, max.y, min.z],
          [min.x, min.y, max.z], [max.x, min.y, max.z], [max.x, max.y, max.z], [min.x, max.y, max.z]
        ].map((p) => { v.set(p[0], p[1], p[2]).applyMatrix4(mat); return [v.x, v.y, v.z]; });
        for (const [a, b] of edges) out.push(...shifted[a], ...shifted[b]);
      }
    }
  }
  return out;
}

function createGenericGeometryLines(building) {
  const custom = building?.wireframe || building?.adapter?.getWireframe?.();
  const positions = Array.isArray(custom) && custom.length ? Array.from(custom) : fallbackWireframe(building);
  if (!positions.length) return emptyOverlay('generic-geometry-lines');
  const group = new THREE.Group();
  group.name = 'generic-geometry-lines';
  group.visible = false;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, Number(building?.height || 100) / 2, 0), Math.max(200, Number(building?.height || 100)));
  const material = new THREE.LineBasicMaterial({ color: 0x2f9dff, transparent: true, opacity: 0, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending });
  const glowMaterial = new THREE.LineBasicMaterial({ color: 0x0d4f8f, transparent: true, opacity: 0, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending });
  const lines = new THREE.LineSegments(geometry, material);
  const glow = new THREE.LineSegments(geometry, glowMaterial);
  lines.frustumCulled = false; glow.frustumCulled = false;
  group.add(glow, lines);
  return {
    group,
    getOpacity() { return material.opacity / 0.95; },
    setOpacity(v) {
      const o = Math.max(0, Math.min(1, v));
      group.visible = o > 1e-3;
      material.opacity = o * 0.95;
      glowMaterial.opacity = o * 0.35;
    },
    dispose() { geometry.dispose(); material.dispose(); glowMaterial.dispose(); }
  };
}

/**
 * Stage 5 全局环境适配器：唯一的全局渲染状态写入实现。
 * Legacy 路径内部使用；Stage 6C WorldShell 通过同一工厂获得逐像素一致的全局环境行为，
 * 单建筑 Generic ModeController 只经注入的 environment 接口委托，不直接写全局状态。
 */
export function createLegacyEnvironmentAdapter({ scene, renderer, sky = null, sun = null }) {
  const scratchBackground = new THREE.Color(); // 过渡期每帧复用，避免持续分配
  return {
    snapshot() {
      return {
        exposure: renderer.toneMappingExposure,
        background: scene.background,
        environment: scene.environment,
        skyVisible: sky ? sky.visible : true,
        sunShadow: sun ? sun.castShadow : true
      };
    },
    apply(fromEnv, toEnv, t) {
      renderer.toneMappingExposure = fromEnv.exposure + (toEnv.exposure - fromEnv.exposure) * t;
      if (toEnv.background && fromEnv.background) {
        scene.background = scratchBackground.copy(fromEnv.background).lerp(toEnv.background, t);
      } else if (t >= 0.5) {
        scene.background = toEnv.background;
      }
      const half = t >= 0.5;
      scene.environment = half ? toEnv.environment : fromEnv.environment;
      // DAY 预设来自 snapshot（skyVisible/sunShadow），非 DAY 预设使用 sky/shadow。
      // 两者必须都能被解释，否则显式回到 DAY 时 sky.visible 会被写成 undefined。
      if (sky) {
        sky.visible = half ? (toEnv.sky ?? toEnv.skyVisible) : (fromEnv.skyVisible ?? fromEnv.sky);
      }
      const targetShadow = half ? (toEnv.shadow ?? toEnv.sunShadow) : (fromEnv.sunShadow ?? fromEnv.shadow);
      if (sun && sun.castShadow !== targetShadow) {
        sun.castShadow = targetShadow;
        if (renderer && renderer.shadowMap) renderer.shadowMap.needsUpdate = true;
      }
    }
  };
}

function noopEnvironment() {
  return { snapshot() { return {}; }, apply() {} };
}

/** Legacy Stage 5 的全局环境预设值；仅 Legacy 路径使用，通用路径由注入 presets 提供。 */
function legacyEnvPreset(mode) {
  if (mode === MODE.NIGHT) {
    return { background: new THREE.Color(0x050b18), environment: null, exposure: 0.55, sky: false, shadow: false };
  }
  if (mode === MODE.GEOMETRY) {
    return { background: new THREE.Color(0x0a1016), environment: null, exposure: 0.3, sky: false, shadow: false };
  }
  if (mode === MODE.MATRIX) {
    return { background: new THREE.Color(0x020806), environment: null, exposure: 0.18, sky: false, shadow: false };
  }
  return {};
}

export function createModeController({ scene, generator, renderer, matrix, visibility = null, building = null, environment = null, options = {} }) {
  const generic = !!building;
  const sky = generic ? null : (scene?.getObjectByName?.('sky') || null);
  const sun = generic ? null : (scene?.getObjectByName?.('sun') || null);
  const transitionDuration = Math.max(0.05, Number.isFinite(options.transitionDuration) ? options.transitionDuration : 1.2);

  // 环境所有权：Legacy Stage 5 保持原有全局写入；通用建筑只通过注入接口请求环境变化
  const envAdapter = generic
    ? (environment && typeof environment.snapshot === 'function' && typeof environment.apply === 'function' ? environment : noopEnvironment())
    : createLegacyEnvironmentAdapter({ scene, renderer, sky, sun });
  const base = envAdapter.snapshot();
  const envPresets = generic && environment?.presets ? environment.presets : null;
  const presetEnv = (mode, legacyValues) => (generic ? (envPresets?.[mode] || {}) : legacyValues);
  const initialBuildingVisible = generic && building?.root ? building.root.visible !== false : true;

  // 覆盖层：Legacy 用 Burj 专用推导；通用建筑只消费能力接口，缺能力安全降级
  const overlayParent = generic ? new THREE.Group() : scene;
  if (generic) {
    overlayParent.name = 'generic-mode-overlays';
    overlayParent.matrixAutoUpdate = false;
    scene.add(overlayParent);
  }
  let nightLights = null, geometryLines = null;
  // Burj Visual Provider：通用路径通过公共能力接口消费已验收的 Burj 专用视觉，
  // 不把 Burj 常量带入通用控制器；缺少 provider 时安全降级为能力推导覆盖层。
  const visualProvider = generic
    ? (building?.visualProvider || building?.adapter?.getVisualProvider?.() || null)
    : null;
  try {
    nightLights = generic
      ? (typeof visualProvider?.getNightOverlay === 'function'
          ? visualProvider.getNightOverlay()
          : createGenericNightLights(building))
      : createNightLights(generator);
    geometryLines = generic
      ? (typeof visualProvider?.getGeometryOverlay === 'function'
          ? visualProvider.getGeometryOverlay()
          : createGenericGeometryLines(building))
      : createGeometryLines(generator);
    overlayParent.add(nightLights.group, geometryLines.group);
  } catch (err) {
    nightLights?.dispose?.();
    geometryLines?.dispose?.();
    if (generic) scene.remove(overlayParent);
    throw err;
  }

  const PRESETS = {
    [MODE.DAY]: {
      ...base, ...presetEnv(MODE.DAY, null),
      facade: true, matrix: false, night: 0, geometry: 0
    },
    [MODE.NIGHT]: {
      ...base, ...presetEnv(MODE.NIGHT, legacyEnvPreset(MODE.NIGHT)),
      facade: true, matrix: false, night: 1, geometry: 0
    },
    [MODE.GEOMETRY]: {
      ...base, ...presetEnv(MODE.GEOMETRY, legacyEnvPreset(MODE.GEOMETRY)),
      facade: true, matrix: false, night: 0, geometry: 1
    },
    [MODE.MATRIX]: {
      ...base, ...presetEnv(MODE.MATRIX, legacyEnvPreset(MODE.MATRIX)),
      facade: false, matrix: true, night: 0, geometry: 0
    }
  };

  let current = MODE.DAY;
  let from = {
    ...base,
    background: base.background ? base.background.clone() : null,
    night: nightLights.getOpacity(),
    geometry: geometryLines.getOpacity()
  };
  let to = { ...PRESETS[MODE.DAY] };
  let transition = 1;
  let disposed = false;
  let showLock = false;

  let showProgress = 0;
  let baseNight = nightLights.getOpacity();
  let baseGeometry = geometryLines.getOpacity();

  function refreshOverlays() {
    const scale = showVisibilityScale(showProgress);
    nightLights.setOpacity(baseNight * scale);
    geometryLines.setOpacity(baseGeometry * scale);
  }

  function facadeVisible() {
    return generic
      ? (typeof building.getFacadeVisible === 'function' ? !!building.getFacadeVisible() : true)
      : (generator?._facadeGroup?.visible ?? true);
  }

  function setFacadeVisible(value) {
    if (generic) {
      if (typeof building.setFacadeVisible === 'function') building.setFacadeVisible(value);
    } else if (generator && typeof generator.setFacadeVisible === 'function') {
      generator.setFacadeVisible(value);
    }
  }

  function snapshot() {
    const env = envAdapter.snapshot();
    return {
      ...env,
      background: env.background ? env.background.clone() : null,
      facade: facadeVisible(),
      night: baseNight,
      geometry: baseGeometry
    };
  }

  function apply(p, t) {
    if (generic && building?.root) {
      building.root.updateWorldMatrix?.(true, false);
      overlayParent.matrix.copy(building.root.matrixWorld);
      overlayParent.matrixWorldNeedsUpdate = true;
    }
    envAdapter.apply(from, p, t);
    const half = t >= 0.5;
    setFacadeVisible(half ? p.facade : from.facade);
    const modeVisible = !(half && current === MODE.GEOMETRY);
    if (visibility) visibility.setModeVisible(modeVisible);
    else {
      const root = generic ? building?.root : generator?.group;
      if (root) root.visible = modeVisible;
    }
    if (matrix) {
      matrix.setActive(half ? p.matrix : from.matrix);
      if (half && p.matrix) matrix.setDissolve(0);
    }
    baseNight = from.night + (p.night - from.night) * t;
    baseGeometry = from.geometry + (p.geometry - from.geometry) * t;
    refreshOverlays();
  }

  const api = {
    get mode() { return current; },
    get targetMode() { return current; },
    get transitioning() { return transition < 1; },
    get showLock() { return showLock; },
    get generic() { return generic; },

    setShowLock(value) { showLock = !!value; },

    setMode(next) {
      if (disposed || showLock || !PRESETS[next] || next === current) return false;
      from = snapshot();
      from.matrix = !!(matrix && matrix.active);
      current = next;
      to = PRESETS[next];
      transition = 0;
      return true;
    },

    update(dt) {
      if (disposed || transition >= 1) return;
      transition = Math.min(1, transition + Math.min(Math.max(dt || 0, 0), 0.05) / transitionDuration);
      apply(to, transition);
    },

    setShowProgress(value) {
      if (disposed) return;
      const v = Math.max(0, Math.min(1, Number(value) || 0));
      if (Math.abs(v - showProgress) < 1e-4) return;
      showProgress = v;
      refreshOverlays();
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      if (generic) {
        scene.remove(overlayParent);
        if (visibility) visibility.setModeVisible(true); // 只释放模式标志，不覆盖 debug/show
        else if (building?.root) building.root.visible = initialBuildingVisible;
      } else {
        scene.remove(nightLights.group, geometryLines.group);
      }
      nightLights.dispose();
      geometryLines.dispose();
    }
  };

  return api;
}

/**
 * Stage 6C：Burj 专用视觉能力的公共出口。
 * 这些工厂只消费生成器公共方法，内部 Burj 常量保留在 Legacy 视觉实现中，
 * 通用 ModeController 与 WorldShell 不复制任何 Burj 专用数值。
 */
export {
  createNightLights as createBurjNightOverlay,
  createGeometryLines as createBurjGeometryOverlay
};
