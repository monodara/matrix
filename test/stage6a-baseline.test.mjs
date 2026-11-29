/**
 * Stage 6A 步骤 0：等价性锁。
 * 运行：node --test test/stage6a-baseline.test.mjs
 * 不依赖浏览器；锁定基线条件文件、Git 标签、Generator 哈希与已验收模块零改动。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const conditions = JSON.parse(readFileSync(join(ROOT, 'reports/stage6a-baseline-conditions.json'), 'utf8'));

function git(...args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
}
function sha256(file) {
  return createHash('sha256').update(readFileSync(join(ROOT, file))).digest('hex').toUpperCase();
}

test('冻结基线与 Stage 5 验收基线标签未移动', () => {
  assert.equal(git('rev-parse', 'stage2-baseline^{commit}'), conditions.baselineTags['stage2-baseline']);
  assert.equal(git('rev-parse', 'stage5-accepted^{commit}'), conditions.baselineTags['stage5-accepted']);
});

test('Generator 哈希与基线条件文件一致', () => {
  assert.equal(sha256('src/burj-generator-stage2-final.js'), conditions.generatorSha256);
  assert.equal(git('diff', '--quiet', 'stage5-accepted', '--', 'src/burj-generator-stage2-final.js'), '');
  assert.equal(git('diff', '--quiet', 'stage5-accepted', '--', 'src/config.js'), '');
});

test('Stage 6A 未改动任何已验收视觉模块或 Stage 5 入口', () => {
  // Stage 6B.1 授权 matrix-effect.js，Stage 6B.2 授权 dissolve-material.js；其余视觉模块仍锁定
  const locked = [
    'src/matrix-atlas.js',
    'src/particle-system.js', 'src/particle-utils.js', 'src/mode-controller.js',
    'src/app-shell.js', 'src/visibility-controller.js', 'src/main-stage5.js',
    'index-stage5.html'
  ];
  for (const file of locked) {
    assert.equal(git('diff', '--quiet', 'stage5-accepted', '--', file), '', `${file} 相对 stage5-accepted 不得改动`);
  }
});

test('Day 基线统计与计划中的 27 calls / 752402 三角形一致', () => {
  assert.deepEqual(conditions.expectedDay, { drawCalls: 27, triangles: 752402, points: 0 });
  assert.equal(conditions.modeStats.DAY.drawCalls, 27);
  assert.equal(conditions.modeStats.DAY.triangles, 752402);
  assert.equal(conditions.modeStats.DAY.points, 0);
});

test('可复现条件覆盖四种模式、固定时间与演出状态', () => {
  assert.deepEqual(Object.keys(conditions.modeStats).sort(), ['DAY', 'GEOMETRY', 'MATRIX', 'NIGHT']);
  assert.deepEqual(Object.keys(conditions.showStats).sort(), ['cancel', 'dissolve-50', 'mid-reverse', 'particles']);
  assert.deepEqual(conditions.fixedUniforms, { matrixUTime: 0, particleUTime: 0, particleUFloatTime: 0 });
  assert.deepEqual(conditions.camera.position, [760, 210, 1150]);
  assert.deepEqual(conditions.camera.target, [0, 330, 0]);
  assert.equal(conditions.seed, 20100104);
  assert.equal(conditions.quality, 'mid');
  assert.equal(conditions.viewport.width, 800);
  assert.equal(conditions.viewport.height, 696);
  assert.equal(conditions.viewport.dpr, 1);
  assert.equal(conditions.threeVersion, '0.160.0');
});

test('八张基线截图全部存在', () => {
  assert.equal(conditions.screenshots.length, 8);
  for (const file of conditions.screenshots) {
    assert.ok(existsSync(join(ROOT, file)), `缺少基线截图 ${file}`);
  }
});

test('演出中途反向与取消状态有记录', () => {
  assert.equal(conditions.showStats['dissolve-50'].state, 'DISINTEGRATING');
  assert.equal(conditions.showStats.particles.state, 'PARTICLES');
  assert.equal(conditions.showStats['mid-reverse'].state, 'REASSEMBLING');
  assert.equal(conditions.showStats.cancel.state, 'INTACT');
  assert.equal(conditions.showStats.cancel.progress, 0);
});
