/**
 * src/main-stage5.js
 * 第五阶段入口（最终交付）：共享 AppShell + 四模式控制器 + Matrix 叠加层 + 粒子引擎。
 * 按 1/2/3/4 切换 Day / Night / Geometry / Matrix，M 在 Day 与 Matrix 间切换；
 * 按 P/R/C 解构 / 重组 / 取消；V 切换调试视图，0–9 过滤粒子类别，X 切换类别配色。
 *
 * 共享壳层：./app-shell.js
 * 阶段模块：./matrix-effect.js、./particle-system.js、./mode-controller.js
 * 引用 DOM：viewport / loader / hud-* / error（均在 index-stage5.html 中定义）
 */

import { CONFIG } from './config.js';
import { createMatrixEffect } from './matrix-effect.js';
import { createParticleSystem } from './particle-system.js';
import { createVisibilityController } from './visibility-controller.js';
import { createModeController, MODE_LABEL, MODE } from './mode-controller.js';
import { modeFromKeyEvent, categoryFilterFromKeyEvent } from './key-bindings.js';
import { AppShell, setText, formatInt, boot } from './app-shell.js';

const DEBUG_VIEWS = ['building', 'particles', 'both', 'scattered'];

/** 阶段专属 HUD：粒子统计（MODE 由壳层从 modeController 读取） */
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
    app._particleStarted = false;
    app._debugView = 'both';
    app._colorByCategory = false;

    app.matrix = createMatrixEffect({
      scene: app.scene,
      generator: app.generator,
      options: { seed: CONFIG.seed }
    });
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

    // 四模式视觉状态的唯一所有者；Day 快照与阴影失效均由 mode-controller 管理
    app.modeController = createModeController({
      scene: app.scene,
      generator: app.generator,
      renderer: app.renderer,
      matrix: app.matrix,
      visibility: app.visibility
    });
    window.__burjModes = app.modeController;
  },

  keyDown(app, e) {
    const k = e.key.toLowerCase();
    // 演出期间锁定模式切换，避免与溶解/粒子争抢材质与可见性
    const modeKey = modeFromKeyEvent(e);
    if (modeKey && app.particles?.state === 'INTACT') app.modeController?.setMode(modeKey);
    if (k === 'm' && app.particles?.state === 'INTACT') {
      const next = app.modeController?.mode === MODE.MATRIX ? MODE.DAY : MODE.MATRIX;
      app.modeController?.setMode(next);
    }
    if (k === 'p') app.particles?.toggle();
    if (k === 'r') app.particles?.reassemble();
    if (k === 'c') app.particles?.cancel();
    if (k === 'v') {
      const i = DEBUG_VIEWS.indexOf(app._debugView);
      app._debugView = DEBUG_VIEWS[(i + 1) % DEBUG_VIEWS.length];
      app.particles?.setDebugView(app._debugView);
    }
    const filter = categoryFilterFromKeyEvent(e);
    if (filter.active) app.particles?.setCategoryFilter(filter.value);
    if (k === 'x') {
      app._colorByCategory = !app._colorByCategory;
      app.particles?.setColorByCategory(app._colorByCategory);
    }
  },

  update(app, delta) {
    if (app.modeController) app.modeController.update(delta);
    if (app.matrix) app.matrix.update(delta);
    // 首帧后再启动粒子采样，避免阻塞建筑首次渲染
    if (app.particles && !app._particleStarted) {
      app._particleStarted = true;
      app.particles.prepare();
    }
    if (app.particles) app.particles.update(delta);
    // 演出状态驱动模式锁；灯光/线框覆盖层随解构进度淡出
    if (app.modeController && app.particles) {
      app.modeController.setShowLock(app.particles.state !== 'INTACT');
      app.modeController.setShowProgress(app.particles.progress);
    }
  },

  hudMode(app) {
    return app.modeController ? MODE_LABEL[app.modeController.mode] : 'STAGE 5 · DAY';
  },

  hudStage,

  dispose(app) {
    if (app.particles) {
      app.particles.dispose();
      app.particles = null;
      if (window.__burjParticles) window.__burjParticles = null;
    }
    if (app.modeController) {
      app.modeController.dispose();
      app.modeController = null;
      if (window.__burjModes) window.__burjModes = null;
    }
    if (app.matrix) {
      app.matrix.dispose();
      app.matrix = null;
    }
  }
}));
