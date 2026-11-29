import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveAppSettings, settingsSnapshot } from '../src/world/app-settings.js';
import { CONFIG } from '../src/config.js';

test('settings 部分覆盖不丢失默认参数，且不修改 CONFIG', () => {
  const before = settingsSnapshot(CONFIG);
  const a = resolveAppSettings({ settings: { camera: { fov: 55 } } }, CONFIG);
  assert.equal(a.camera.fov, 55);
  assert.equal(a.camera.near, CONFIG.camera.near);
  assert.equal(a.camera.position[0], CONFIG.camera.position[0]);
  assert.equal(a.environment.sunElevationDeg, CONFIG.environment.sunElevationDeg);
  assert.equal(a.render.exposure, CONFIG.render.exposure);
  assert.deepEqual(settingsSnapshot(CONFIG), before, '不得修改 CONFIG');
  a.camera.position[0] = -1;
  a.render.exposure = 9;
  assert.deepEqual(settingsSnapshot(CONFIG), before, '实例配置不得与 CONFIG 共享可变引用');
});

test('多个 AppShell 实例得到独立配置，shadow 也从默认值分离', () => {
  const s1 = resolveAppSettings({ settings: { shadow: { extent: 300 } } }, CONFIG);
  const s2 = resolveAppSettings({}, CONFIG);
  s1.shadow.extent = 999;
  s2.shadow = { extent: 1 };
  assert.equal(s1.shadow.extent, 999);
  assert.equal(s2.shadow.extent, 1);
  assert.equal(CONFIG.shadow, undefined);
  assert.equal(s1.seed, CONFIG.seed);
  assert.equal(s2.building, CONFIG.building);
});
