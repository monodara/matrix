/**
 * src/main-world.js
 * Stage 6C 正式入口：WorldShell → Registry → Burj Adapter → Frozen Generator
 * → Generic Building Runtime → Generic ModeController / Matrix / Dissolve / Particle。
 *
 * 不调用 Legacy Stage 5 main；仅复用其已验收的通用效果模块与键位映射。
 */

import { boot } from './app-shell.js';
import { createWorldShell } from './world/world-shell.js';

// 变换测试可通过 URL 参数摆放建筑；默认参数保持 Burj 原始位置/朝向。
const params = new URLSearchParams(location.search);
const num = (key, fallback) => {
  const v = Number(params.get(key));
  return Number.isFinite(v) && params.has(key) ? v : fallback;
};
const placement = {
  position: [num('px', 0), num('py', 0), num('pz', 0)],
  rotationY: num('ry', 0) * Math.PI / 180
};
const world = createWorldShell({
  quality: params.get('quality') || 'mid',
  initialBuildings: [{
    typeId: 'burj-khalifa',
    instanceId: 'burj-main',
    placement
  }]
});
window.__burjWorldShell = world;

boot((container) => world.createApp(container));
