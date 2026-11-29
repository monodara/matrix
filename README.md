# Burj Khalifa · Procedural Digital Twin

程序化生成的哈利法塔 Three.js 实时三维作品。建筑几何、幕墙构件、天空与纹理均由代码生成，不使用外部模型、照片贴图、字体图集或预渲染特效。

## 当前状态（2026-11-29）

路线图各阶段均已完成并通过人工验收。

| 阶段 | 内容 | 状态 / 入口 |
|---|---|---|
| Stage 1 | 主体几何（Y 形、退台、塔冠、尖塔、裙楼） | 归档；`index-stage1.html` 当前因旧生成器错误无法启动，见“已知限制” |
| Stage 2 | 玻璃幕墙、金属翼片/百叶、实例化与采样接口 | 人工验收并冻结；`index-stage2-test.html` |
| Stage 2.1 | 热修复 `ebdacc9` | 已完成 |
| Stage 3 | Matrix 表面字符流（只有 `0` 和 `1`） | 已验收；`index-stage3.html`，报告 `documentation/STAGE3_REPORT.md` |
| Stage 4A | 粒子基础引擎 | 已验收；`index-stage4.html`（`?quality=low|mid|high`） |
| Stage 4B | 空间解构与重组 | 已验收；报告 `documentation/STAGE4B_REPORT.md` |
| Stage 4C | Matrix 下直接解构与重组 | 已验收；报告 `documentation/STAGE4C_REPORT.md` |
| Stage 5 | Day / Night / Geometry / Matrix 四模式 | 已验收；**主入口 `index-stage5.html`**，报告 `documentation/STAGE5_REPORT.md` |

> 2026-11-29 架构收敛：Stage 3/4/5 已改为复用共享壳层 `src/app-shell.js`，不再复制整套渲染/HUD/生命周期代码；Stage 1/2 历史入口保持原样。

## 运行

ES Modules + CDN importmap 需要本地 HTTP 服务，不能用 `file://` 直接打开。

```powershell
python -m http.server 8080
```

访问 <http://localhost:8080/index-stage5.html>（最终交付）；回归入口：`index-stage2-test.html`（Day 基线）、`index-stage3.html`、`index-stage4.html`。

依赖：Three.js `0.160.0`，由 HTML 的 importmap 指向 jsDelivr；首次加载需要网络访问 CDN。版本号唯一来源是 `src/config.js` 的 `THREE_VERSION`，可用 `node tools/sync-importmap.mjs --check` 校验全部入口、`node tools/sync-importmap.mjs` 同步。

## 操作（Stage 5）

| 输入 | 功能 |
|---|---|
| 拖动 / 滚轮 / 双指 | 旋转 / 缩放 / 平移 |
| `1` / `2` / `3` / `4` | Day / Night / Geometry / Matrix |
| `M` | Day 与 Matrix 之间切换 |
| `P` / `R` / `C` | 解构 / 重组 / 取消（演出期间锁定模式切换） |
| `V` | 调试视图：building → particles → both → scattered |
| `0` / `5`–`8` / `9` | 按类别过滤粒子 / 取消过滤 |
| `Shift` + `1`–`4` | 过滤尖塔 / 裙楼 / 玻璃 / 裙楼玻璃（与模式键分离） |
| `X` | 切换粒子类别配色 |

HUD 显示模式、高度、退台数、模型三角形数、绘制三角形数、FPS、相机位置与粒子状态。Stage 3/4 入口用 `M` 切换 Day/Matrix，Stage 4 另支持 `P/R/C` 与调试键。

## 目录

| 路径 | 说明 |
|---|---|
| `index-stage1.html` … `index-stage5.html` | 五个阶段入口（主入口为 `index-stage5.html`） |
| `src/app-shell.js` | 共享应用壳：渲染器/场景/天空/光照/场地/建筑/相机/控制/HUD/循环/释放 |
| `src/main-stage3.js` / `4` / `5` | 阶段专属组合（Matrix、粒子、四模式），通过 hooks 注入壳层 |
| `src/mode-controller.js` | 四模式状态机、Night 灯光、Geometry 线框、视觉状态与阴影失效 |
| `src/matrix-atlas.js` / `src/matrix-effect.js` | 程序化字符图集与 Matrix 叠加层 |
| `src/dissolve-material.js` / `src/particle-utils.js` / `src/particle-system.js` | 溶解材质、状态机纯函数、GPU 粒子引擎 |
| `src/burj-generator-stage2-final.js` | Stage 2 生成器（主体、幕墙、采样），已冻结 |
| `src/burj-generator.js` / `src/main.js` | Stage 1 历史文件（归档） |
| `src/config.js` | 参数、Three.js 版本与确定性随机数 |
| `documentation/` / `reports/` | 各阶段计划、报告与测试记录 |
| `screenshots/` | 人工验收截图 |
| `baseline/stage2-accepted/` | 冻结基线指针（源码在 git 标签 `stage2-baseline`） |
| `tools/sync-importmap.mjs` | importmap 版本同步/校验 |
| `test/` | Node 自动化测试（`stage4a-utils`、`project-structure`） |
| `.github/workflows/ci.yml` | Node 静态检查、单测与 importmap 一致性 |

## 测试

```powershell
node --test test/*.test.mjs
node tools/sync-importmap.mjs --check
```

当前 24 项测试通过（状态机/稳定 ID/配额 + 项目结构、importmap 一致性、模式插值、可见性单一所有者、覆盖层剔除与演出淡出、资源缓存、工程卫生与键位映射守卫）。浏览器实测、性能采样与 100 轮生命周期压测见 `reports/AUDIT_VERIFICATION.md`；各阶段人工验收见 `reports/STAGE*_TEST_REPORT.md`。本机 headless 环境存在约 32 FPS 上限，不能据此判断 60 FPS 目标。Firefox / Safari / 真机与 Playwright 自动化尚未运行（见“已知限制”）。

## 常用接口

浏览器控制台中当前应用实例为 `window.__burjApp`，生成器为 `window.__burjApp.generator`。

```js
const g = window.__burjApp.generator;
g.getStats();                       // triangles / vertices / instances / ...
g.getSurfaceGeometries();           // [tower, spire, podium] 的几何描述
g.getTiers();                       // tier 数组（ringYs 为拷贝）
g.getSetbackSchedule();             // 退台计划
g.getProfileAt(300);                // 指定高度的截面
g.sampleSurface(1000);              // 按面积加权采样表面点
g.sampleFacade(1000);               // 采样幕墙实例
g.getFacadeMeshes();                // glass / podiumGlass / louvres / fins / trim
g.setFacadeVisible(false, 'fins');  // 隐藏指定幕墙部件

// Stage 3 / 4：按 M 或直接调用
window.__burjApp._toggleMatrix();
window.__burjApp.matrix.setOptions({ speed: 20, columnCount: 112, tailLength: 180 });

// Stage 5：四模式与粒子的权威入口
window.__burjModes.setMode('NIGHT');          // DAY / NIGHT / GEOMETRY / MATRIX
window.__burjModes.mode;                       // 当前模式
window.__burjParticles.getStats();             // state / progress / counts
```

完整接口与语义见 `documentation/API_CONTRACT.md`。

## 实测数据（桌面档 N=360）

| 项 | 值 |
|---|---|
| 总高 / 主体顶 | 828 m / 586.8 m |
| 楼层 / 退台 / tier | 163 / 27 / 31 |
| 三角形 / 顶点 | 751,208 / 1,149,369 |
| 实例 / 估算 drawCalls | 51,440 / 21 |
| 生成耗时 | 约 100–300 ms（依赖设备） |
| 观察帧率 | 约 32 FPS（无头 Chromium 1000×700；非性能承诺） |
| Geometry 线框 | 46,137 段，最高 y = 828 m |

## 已知限制

- 首次加载依赖 jsDelivr CDN；离线不可用。Three.js 未 vendor 到仓库（需要批准后才引入本地依赖文件）。
- WebGL 2.0 必需；Firefox / Safari / 真实移动设备未标准化测试。
- WebGL 上下文丢失后需刷新页面；未实现 `webglcontextrestored`。
- 阴影贴图 `autoUpdate=false`：模式切换与溶解会主动失效；其他几何变化需手动设置 `shadowMap.needsUpdate`。
- `sampleSurface` 首次调用会构建约 40 MB 的面积表。
- `index-stage1.html` 当前启动失败：`src/burj-generator.js` 的 `_buildPodiumGeometry` 报 `pp.tiers is not iterable`（归档阶段，未在本轮范围内修复）。
- 未接入 Playwright 浏览器自动化（跨浏览器/真机未测）。
- 尖塔、裙楼与入口尺寸读取 `BURJ_PARAMS`；修改会改变已验收外观，需重新验收。

## 基线回退

冻结版本保存在 git 标签 `stage2-baseline`（提交 `bfdb2d33a7d07ce0e40be0ac7c21ffe0bbe64ccb`）：

```powershell
git show stage2-baseline:src/burj-generator-stage2-final.js
git diff stage2-baseline -- src/burj-generator-stage2-final.js
```

不得修改该标签指向的内容。
