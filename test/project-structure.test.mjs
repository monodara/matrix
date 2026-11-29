/**
 * 项目结构/依赖一致性回归测试（无需浏览器、无需安装依赖）。
 * 运行：node --test test/project-structure.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SRC = join(ROOT, 'src');
const read = (p) => readFileSync(p, 'utf8');
const htmlFiles = readdirSync(ROOT).filter((n) => /^index-.*\.html$/.test(n)).sort();
const jsFiles = readdirSync(SRC).filter((n) => n.endsWith('.js')).sort();

function configVersion() {
  const m = read(join(SRC, 'config.js')).match(/export\s+const\s+THREE_VERSION\s*=\s*['"]([^'"]+)['"]/);
  assert.ok(m, 'config.js 必须导出 THREE_VERSION');
  return m[1];
}

test('每个 HTML 入口的 importmap 版本与 config.js 一致', () => {
  const version = configVersion();
  assert.ok(htmlFiles.length >= 5, '至少应有 5 个阶段入口');
  for (const name of htmlFiles) {
    const html = read(join(ROOT, name));
    const m = html.match(/<script\s+type="importmap">([\s\S]*?)<\/script>/);
    assert.ok(m, `${name} 缺少 importmap`);
    const map = JSON.parse(m[1]);
    assert.match(map.imports.three, new RegExp(`three@${version.replace(/\./g, '\\.')}/`));
    assert.match(map.imports['three/addons/'], new RegExp(`three@${version.replace(/\./g, '\\.')}/`));
  }
});

test('每个 HTML 入口的模块脚本存在', () => {
  for (const name of htmlFiles) {
    const html = read(join(ROOT, name));
    const m = html.match(/<script\s+type="module"\s+src="\.\/([^"]+)"/);
    assert.ok(m, `${name} 缺少 type=module 的入口脚本`);
    assert.ok(existsSync(join(ROOT, m[1])), `${name} 引用了不存在的 ${m[1]}`);
  }
});

test('src 内所有相对 import 都能解析到真实文件', () => {
  for (const name of jsFiles) {
    const source = read(join(SRC, name));
    const re = /(?:^|\n)\s*import\s+(?:[\s\S]*?\s+from\s+)?['"](\.[^'"]+)['"]/g;
    let m;
    while ((m = re.exec(source)) !== null) {
      const target = join(SRC, m[1]);
      assert.ok(existsSync(target), `${name} 引用了不存在的 ${m[1]}`);
    }
  }
});

test('src 内所有 bare import 都属于 importmap 覆盖范围', () => {
  for (const name of jsFiles) {
    const source = read(join(SRC, name));
    const re = /(?:^|\n)\s*import\s+(?:[\s\S]*?\s+from\s+)?['"]([^.'"][^'"]*)['"]/g;
    let m;
    while ((m = re.exec(source)) !== null) {
      const spec = m[1];
      assert.ok(
        spec === 'three' || spec.startsWith('three/addons/'),
        `${name} 的 bare import "${spec}" 不在 importmap 中`
      );
    }
  }
});

test('模式覆盖层透明度参与快照与插值（防止中断切换跳变）', () => {
  const source = read(join(SRC, 'mode-controller.js'));
  assert.doesNotMatch(source, /fromNight|fromGeometry/, '不应再用布尔标记反相覆盖层透明度');
  assert.match(source, /night: nightLights\.getOpacity\(\)/, '快照必须包含当前 Night 透明度');
  assert.match(source, /from\.night \+ \(p\.night - from\.night\) \* t/, 'Night 透明度必须按当前值插值');
  assert.match(source, /from\.geometry \+ \(p\.geometry - from\.geometry\) \* t/, 'Geometry 透明度必须按当前值插值');
  for (const mode of ['DAY', 'NIGHT', 'GEOMETRY', 'MATRIX']) {
    const preset = source.match(new RegExp(`\\[MODE\\.${mode}\\]: \\{[^}]*\\}`));
    assert.ok(preset, `缺少 ${mode} 预设`);
    assert.match(preset[0], /night:/, `${mode} 预设缺少 night`);
    assert.match(preset[0], /geometry:/, `${mode} 预设缺少 geometry`);
  }
});

test('建筑可见性由单一控制器写入', () => {
  const visibility = read(join(SRC, 'visibility-controller.js'));
  assert.match(visibility, /modeVisible && debugVisible/);
  const modes = read(join(SRC, 'mode-controller.js'));
  const particles = read(join(SRC, 'particle-system.js'));
  assert.match(modes, /visibility\.setModeVisible\(/, '模式控制器必须委托给可见性控制器');
  assert.match(particles, /visibility\.setDebugVisible\(/, '调试视图必须委托给可见性控制器');
  for (const stage of ['main-stage4.js', 'main-stage5.js']) {
    const source = read(join(SRC, stage));
    assert.match(source, /createVisibilityController\(/, `${stage} 必须创建可见性控制器`);
    assert.match(source, /visibility: app\.visibility/, `${stage} 必须把控制器注入两个模块`);
  }
});

test('调试进度不会产生不可表示状态', () => {
  const source = read(join(SRC, 'particle-system.js'));
  assert.match(source, /progress <= 1e-6 \? STATE\.INTACT[\s\S]{0,40}STATE\.DISINTEGRATING/);
});

test('零透明度覆盖层不参与绘制', () => {
  const source = read(join(SRC, 'mode-controller.js'));
  assert.ok((source.match(/group\.visible = o > 1e-3/g) || []).length >= 2);
  assert.ok((source.match(/group\.visible = false/g) || []).length >= 2);
});

test('溶解材质按原材质去重，HUD 统计与背景色复用缓存', () => {
  const dissolve = read(join(SRC, 'dissolve-material.js'));
  assert.match(dissolve, /cloneByKey/);
  assert.doesNotMatch(dissolve, /clones\.includes\(mat\)/);
  assert.match(dissolve, /s4b_release_ex\(/);
  const modes = read(join(SRC, 'mode-controller.js'));
  assert.match(modes, /scratchBackground\.copy\(fromEnv\.background\)/);
  assert.doesNotMatch(modes, /from\.background\.clone\(\)\.lerp/);
  const particles = read(join(SRC, 'particle-system.js'));
  assert.match(particles, /countsSnapshot \|\| \(countsSnapshot = categoryCounts\.slice\(\)\)/);
  assert.match(particles, /categoryNames: CATEGORY_NAMES_FROZEN/);
});

test('测试目录与行尾配置保持整洁', () => {
  const files = readdirSync(join(ROOT, 'test'));
  assert.deepEqual(files.filter((n) => n.endsWith('.py')), [], '不应残留无关 Python 文件');
  const attrs = read(join(ROOT, '.gitattributes'));
  assert.match(attrs, /\* text=auto eol=lf/);
});

test('Night/Geometry 覆盖层随演出进度淡出', () => {
  const modes = read(join(SRC, 'mode-controller.js'));
  assert.match(modes, /setShowProgress\(value\)/, '模式控制器必须暴露演出进度接口');
  assert.match(modes, /showVisibilityScale\(showProgress\)/, '覆盖层透明度必须按演出进度缩放');
  const stage5 = read(join(SRC, 'main-stage5.js'));
  assert.match(stage5, /setShowProgress\(app\.particles\.progress\)/, 'Stage 5 必须把粒子进度传给模式控制器');
});

test('Stage 6B.3：粒子使用共享阈值、命名空间与演出可见性', () => {
  const p = read(join(SRC, 'particle-system.js'));
  assert.match(p, /getThresholdDescriptor\(\)/, '必须使用共享阈值描述');
  assert.match(p, /releaseThreshold\(/, '不得另写近似溶解算法');
  assert.match(p, /setShowVisible\(/, '完全粒子态必须只隐藏建筑 root');
  assert.match(p, /setDrawRange\(0, show \? sink\.cursor : 0\)/, 'INTACT 不得提交粒子');
  assert.match(p, /aStableId.*BufferAttribute\(sink\.id\.slice/, '稳定 ID 必须保持 Uint32');
  assert.match(p, /getGlobalId\(index\)/, '必须提供建筑命名空间 ID');
  assert.doesNotMatch(p, /new THREE\.Sphere\(new THREE\.Vector3\(0, 414, 0\)/, '不得保留 Burj 固定包围球');
});

test('Stage 3/4/5 复用共享 AppShell，不再复制应用壳层', () => {
  for (const stage of ['main-stage3.js', 'main-stage4.js', 'main-stage5.js']) {
    const source = read(join(SRC, stage));
    assert.match(source, /from '\.\/app-shell\.js'/, `${stage} 必须导入 app-shell.js`);
    assert.doesNotMatch(source, /class\s+App\b/, `${stage} 不应再定义完整 App 类`);
  }
});
