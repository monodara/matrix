/**
 * src/main-world-multi.js
 * Stage 6D.1：多建筑实例管理测试入口。
 *
 * 场景：两个独立真实 Burj + 一个立方体 Mock + 一个开放式桁架 Mock。
 * 全局环境不跟随单栋模式；通过 window.__burjWorld 显式设置世界环境模式。
 */

import { boot } from './app-shell.js';
import { createWorldShell } from './world/world-shell.js';

const world = createWorldShell({
  autoFit: true,
  worldEnvironmentSync: false,
  quality: 'mid',
  initialBuildings: [
    { typeId: 'burj-khalifa', instanceId: 'burj-a', placement: { position: [-520, 0, 0], rotationY: 0 } },
    { typeId: 'burj-khalifa', instanceId: 'burj-b', placement: { position: [520, 0, 0], rotationY: Math.PI / 6 } },
    { typeId: 'mock-cube', instanceId: 'cube-1', placement: { position: [0, 0, -420] } },
    { typeId: 'mock-truss', instanceId: 'truss-1', placement: { position: [0, 0, 420] } }
  ]
});
window.__burjWorldShell = world;
window.__burjWorld = world;

boot((container) => world.createApp(container));
