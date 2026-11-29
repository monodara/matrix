/**
 * src/main-stage3.js
 * 第三阶段入口：在共享 AppShell 之上叠加 Matrix 表面字符流，按 M 切换 Day / Matrix。
 *
 * 共享壳层：./app-shell.js（渲染器、场景、光照、场地、相机、HUD、动画循环、释放）
 * 阶段模块：./matrix-effect.js（叠加层与生命周期）
 * 引用 DOM：viewport / loader / hud-* / error（均在 index-stage3.html 中定义）
 */

import * as THREE from 'three';
import { CONFIG } from './config.js';
import { createMatrixEffect } from './matrix-effect.js';
import { AppShell, setText, boot } from './app-shell.js';

const MATRIX_BACKGROUND = new THREE.Color(0x020806);

/**
 * Day / Matrix 切换。
 * Matrix 下隐藏整个幕墙组，让字符流直接附着在主体表面，避免玻璃反射与金属构件遮挡；
 * Day 下恢复幕墙。只改 Group.visible，不改任何建筑几何、材质或部件可见性。
 */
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
      // 字符 Shader 不含 tonemapping，压暗曝光只会让建筑/地面变暗，字符保持明亮
      app.renderer.toneMappingExposure = 0.18;
      app.scene.background = MATRIX_BACKGROUND;
      app.scene.environment = null;
      if (v.sky) v.sky.visible = false;
      // 黑夜不应有日光的投影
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
  setText(app.hud.mode, `STAGE 3 · ${app.matrixMode ? 'MATRIX' : 'DAY'}`);
}

boot((container) => new AppShell(container, {
  setup(app) {
    app.matrixMode = false;
    app._dayVisuals = null;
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
  },

  keyDown(app, e) {
    if (e.key === 'm' || e.key === 'M') toggleMatrix(app);
  },

  update(app, delta) {
    if (app.matrix) app.matrix.update(delta);
  },

  hudMode(app) {
    return `STAGE 3 · ${app.matrixMode ? 'MATRIX' : 'DAY'}`;
  },

  dispose(app) {
    if (app.matrix) {
      app.matrix.dispose();
      app.matrix = null;
    }
  }
}));
