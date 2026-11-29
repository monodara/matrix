/**
 * src/main-stage4.js
 * 第四阶段入口：共享 AppShell + Matrix 叠加层 + 4A 粒子引擎（含 4B/4C 演出）。
 * 按 M 切换 Day / Matrix；按 P/R/C 解构 / 重组 / 取消；调试快捷键见 __burjParticles API。
 *
 * 共享壳层：./app-shell.js
 * 阶段模块：./matrix-effect.js、./particle-system.js、./particle-utils.js
 * 引用 DOM：viewport / loader / hud-* / error（均在 index-stage4.html 中定义）
 */

import * as THREE from 'three';
import { CONFIG } from './config.js';
import { createMatrixEffect } from './matrix-effect.js';
import { createParticleSystem } from './particle-system.js';
import { createVisibilityController } from './visibility-controller.js';
import { AppShell, setText, formatInt, boot } from './app-shell.js';

const MATRIX_BACKGROUND = new THREE.Color(0x020806);
const DEBUG_VIEWS = ['building', 'particles', 'both', 'scattered'];

/** Day / Matrix 切换（4C：演出期间由按键处理锁定） */
function toggleMatrix(app) {
  if (!app.matrix || app.disposed) return;
  app.matrixMode = !app.matrixMode;

  // A2/A3：进入 Matrix 前重新采样真实状态，而不是使用 init() 时的旧快照
  if (app.matrixMode) {
    const sky = app.scene.getObjectByName('sky') || null;
    app._dayVisuals = {
      exposure: app.renderer.toneMappingExposure,
      background: app.scene.background,
      environment: app.scene.environment,
      sky,
      skyVisible: sky ? sky.visible : true,
      sunShadow: app.sunLight ? app.sunLight.castShadow : true,
      facadeVisible: app.generator?._facadeGroup?.visible ?? true
    };
  }

  app.matrix.setActive(app.matrixMode);
  const v = app._dayVisuals;
  if (v) {
    if (app.matrixMode) {
      app.renderer.toneMappingExposure = 0.18;
      app.scene.background = MATRIX_BACKGROUND;
      app.scene.environment = null;
      if (v.sky) v.sky.visible = false;
      if (app.sunLight) app.sunLight.castShadow = false;
      if (app.generator && typeof app.generator.setFacadeVisible === 'function') {
        app.generator.setFacadeVisible(false);
      }
    } else {
      app.renderer.toneMappingExposure = v.exposure;
      app.scene.background = v.background;
      app.scene.environment = v.environment;
      if (v.sky) v.sky.visible = v.skyVisible;
      if (app.sunLight) {
        app.sunLight.castShadow = v.sunShadow;
        app.renderer.shadowMap.needsUpdate = true;
      }
      if (app.generator && typeof app.generator.setFacadeVisible === 'function') {
        app.generator.setFacadeVisible(v.facadeVisible ?? true);
      }
    }
  }
  setText(app.hud.mode, `STAGE 4 · ${app.matrixMode ? 'MATRIX' : 'DAY'}`);
}

/** 阶段专属 HUD：粒子统计 */
function hudStage(app) {
  if (!app.hud.particles || !app.particles) return;
  const s = app.particles.getStats();
  let text = '—';
  if (s.ready) {
    text = `${formatInt(s.total)} · ${s.state} · ${Math.round(s.progress * 100)}% · ${s.sampleMs}ms · DC ${app.renderer.info.render.calls}`;
  } else if (s.preparing) {
    text = 'PREPARING…';
  }
  setText(app.hud.particles, text);
}

boot((container) => new AppShell(container, {
  setup(app) {
    app.matrixMode = false;
    app._dayVisuals = null;
    app._particleStarted = false;
    app._debugView = 'both';
    app._colorByCategory = false;

    app.matrix = createMatrixEffect({
      scene: app.scene,
      generator: app.generator,
      options: { seed: CONFIG.seed }
    });
    // 保存 Day 视觉状态，Matrix 下压暗环境，切回时精确恢复
    const sky = app.scene.getObjectByName('sky') || null;
    app._dayVisuals = {
      exposure: app.renderer.toneMappingExposure,
      background: app.scene.background,
      environment: app.scene.environment,
      sky,
      skyVisible: sky ? sky.visible : true,
      sunShadow: app.sunLight ? app.sunLight.castShadow : true
    };

    const quality = new URLSearchParams(location.search).get('quality') || 'mid';
    app.visibility = createVisibilityController(app.generator);
    app.particles = createParticleSystem({
      scene: app.scene,
      generator: app.generator,
      renderer: app.renderer,
      matrix: app.matrix,
      visibility: app.visibility,
      options: { quality, seed: CONFIG.seed }
    });
    window.__burjParticles = app.particles;
  },

  keyDown(app, e) {
    const k = e.key.toLowerCase();
    // 4C：演出期间锁定模式切换，避免与溶解/粒子争抢材质与可见性
    if (k === 'm' && app.particles?.state === 'INTACT') toggleMatrix(app);
    if (k === 'p') app.particles?.toggle();
    if (k === 'r') app.particles?.reassemble();
    if (k === 'c') app.particles?.cancel();
    if (k === 'v') {
      const i = DEBUG_VIEWS.indexOf(app._debugView);
      app._debugView = DEBUG_VIEWS[(i + 1) % DEBUG_VIEWS.length];
      app.particles?.setDebugView(app._debugView);
    }
    if (k >= '0' && k <= '8') app.particles?.setCategoryFilter(Number(k));
    if (k === '9') app.particles?.setCategoryFilter(null);
    if (k === 'x') {
      app._colorByCategory = !app._colorByCategory;
      app.particles?.setColorByCategory(app._colorByCategory);
    }
  },

  update(app, delta) {
    if (app.matrix) app.matrix.update(delta);
    // 首帧后再启动粒子采样，避免阻塞建筑首次渲染
    if (app.particles && !app._particleStarted) {
      app._particleStarted = true;
      app.particles.prepare();
    }
    if (app.particles) app.particles.update(delta);
  },

  hudMode(app) {
    return `STAGE 4 · ${app.matrixMode ? 'MATRIX' : 'DAY'}`;
  },

  hudStage,

  dispose(app) {
    if (app.particles) {
      app.particles.dispose();
      app.particles = null;
      if (window.__burjParticles) window.__burjParticles = null;
    }
    if (app.matrix) {
      app.matrix.dispose();
      app.matrix = null;
    }
  }
}));
