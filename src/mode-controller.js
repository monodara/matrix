/**
 * src/mode-controller.js
 * Stage 5：Day / Night / Geometry / Matrix 四模式统一控制器
 *
 * 共享建筑几何与相机；切换不重建建筑、不重置视角。
 * 环境参数平滑插值，可中断；覆盖层（窗格灯光 / 技术线框 / Matrix 字符流）按模式显隐。
 */

import * as THREE from 'three';
import { showVisibilityScale } from './particle-utils.js';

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

/**
 * 创建四模式控制器。
 * @param {object} ctx {scene, generator, renderer, matrix}
 */
export function createModeController({ scene, generator, renderer, matrix, visibility = null }) {
  const sky = scene?.getObjectByName?.('sky') || null;
  const sun = scene?.getObjectByName?.('sun') || null;
  const base = {
    exposure: renderer.toneMappingExposure,
    background: scene.background,
    environment: scene.environment,
    skyVisible: sky ? sky.visible : true,
    sunShadow: sun ? sun.castShadow : true
  };
  const backgroundColor = new THREE.Color(0x020806);
  const scratchBackground = new THREE.Color(); // 过渡期每帧复用，避免持续分配

  const nightLights = createNightLights(generator);
  const geometryLines = createGeometryLines(generator);
  scene.add(nightLights.group, geometryLines.group);

  // 覆盖层透明度也纳入预设与快照：中途切换时从当前透明度插值，而不是布尔反相（避免跳变）
  const PRESETS = {
    [MODE.DAY]: { exposure: base.exposure, background: base.background, environment: base.environment, sky: base.skyVisible, shadow: base.sunShadow, facade: true, matrix: false, night: 0, geometry: 0 },
    [MODE.NIGHT]: { exposure: 0.55, background: new THREE.Color(0x050b18), environment: null, sky: false, shadow: false, facade: true, matrix: false, night: 1, geometry: 0 },
    [MODE.GEOMETRY]: { exposure: 0.3, background: new THREE.Color(0x0a1016), environment: null, sky: false, shadow: false, facade: true, matrix: false, night: 0, geometry: 1 },
    [MODE.MATRIX]: { exposure: 0.18, background: backgroundColor, environment: null, sky: false, shadow: false, facade: false, matrix: true, night: 0, geometry: 0 }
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

  // 覆盖层有两层控制：模式预设给出“基准透明度”，演出进度（解构/重组）再整体压暗。
  // 这样 Night 窗格灯光不会在建筑溶解后仍留在原地。
  let showProgress = 0;
  let baseNight = nightLights.getOpacity();
  let baseGeometry = geometryLines.getOpacity();

  function refreshOverlays() {
    const visibilityScale = showVisibilityScale(showProgress);
    nightLights.setOpacity(baseNight * visibilityScale);
    geometryLines.setOpacity(baseGeometry * visibilityScale);
  }

  function snapshot() {
    return {
      exposure: renderer.toneMappingExposure,
      background: scene.background ? scene.background.clone() : null,
      environment: scene.environment,
      skyVisible: sky ? sky.visible : true,
      sunShadow: sun ? sun.castShadow : true,
      facade: generator?._facadeGroup?.visible ?? true,
      night: baseNight,
      geometry: baseGeometry
    };
  }

  function apply(p, t) {
    renderer.toneMappingExposure = from.exposure + (p.exposure - from.exposure) * t;
    if (p.background && from.background) {
      scene.background = scratchBackground.copy(from.background).lerp(p.background, t);
    } else if (t >= 0.5) {
      scene.background = p.background;
    }
    const half = t >= 0.5;
    scene.environment = half ? p.environment : from.environment;
    if (sky) sky.visible = half ? p.sky : from.skyVisible;
    if (sun && sun.castShadow !== (half ? p.shadow : from.sunShadow)) {
      sun.castShadow = half ? p.shadow : from.sunShadow;
      // autoUpdate=false：阴影开关变化后必须主动失效，否则沿用旧阴影贴图
      if (renderer && renderer.shadowMap) renderer.shadowMap.needsUpdate = true;
    }
    if (generator && typeof generator.setFacadeVisible === 'function') {
      generator.setFacadeVisible(half ? p.facade : from.facade);
    }
    // Geometry：隐藏不透明建筑主体，只保留全息线框（仍为真实 3D）
    // 写入统一走 visibility 控制器，与调试视图的可见性互不覆盖
    const modeVisible = !(half && current === MODE.GEOMETRY);
    if (visibility) visibility.setModeVisible(modeVisible);
    else if (generator?.group) generator.group.visible = modeVisible;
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
    get transitioning() { return transition < 1; },

    /** 切换模式；中途再次调用会从当前插值状态反向，不跳变 */
    setMode(next) {
      if (disposed || !PRESETS[next] || next === current) return false;
      from = snapshot();
      from.matrix = !!(matrix && matrix.active);
      current = next;
      to = PRESETS[next];
      transition = 0;
      return true;
    },

    update(dt) {
      if (disposed || transition >= 1) return;
      transition = Math.min(1, transition + Math.min(Math.max(dt || 0, 0), 0.05) / 1.2);
      apply(to, transition);
    },

    /** 演出进度 [0,1]：解构时同步淡出 Night/Geometry 覆盖层，重组时恢复 */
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
      scene.remove(nightLights.group, geometryLines.group);
      nightLights.dispose();
      geometryLines.dispose();
    }
  };

  return api;
}
