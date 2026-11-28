# Burj Khalifa · Procedural Digital Twin

程序化生成的哈利法塔 Three.js 实时三维作品。建筑几何、幕墙构件、天空与纹理均由代码生成，不使用外部模型、照片贴图、字体图集或预渲染特效。

## 当前状态（2026-11-28）

- **Stage 1**：主体几何（Y 形平面、退台、塔冠、尖塔、裙楼）——已归档，可通过 `index-stage1.html` 运行。
- **Stage 2**：玻璃幕墙、金属翼片/百叶、实例化与采样接口——已人工验收并冻结。
- **Stage 2.1**：热修复（`ebdacc9`）——修复 `sampleSurface` 缓存冲突、恢复 `getFloorLevels()`、补齐 `getStats()` 兼容字段、`getTiers()` 拷贝 `ringYs`；随后更新文档与文案、健壮性修正。
- **Stage 3**：Matrix 表面字符流——核心已实现并实测，视觉效果待人工验收；入口 `index-stage3.html`，报告见 `documentation/STAGE3_REPORT.md`。
- **Stage 4A**：粒子基础引擎——已实现并实测，等待人工视觉验收；入口 `index-stage4.html`（`?quality=low|mid|high`），报告见 `documentation/STAGE4A_REPORT.md` 与 `reports/STAGE4A_TEST_REPORT.md`。
- **Stage 4B**：空间解构与重组——已实现并人工验收通过；报告见 `documentation/STAGE4B_REPORT.md`。
- **Stage 4C**：Matrix 融合——已实现并人工验收通过；报告见 `documentation/STAGE4C_REPORT.md`。
- **Stage 5**：四模式整合（Day / Night / Geometry / Matrix）——已实现并实测，等待人工视觉验收；入口 `index-stage5.html`（`1`–`4` 切换，`P` 解构），报告见 `documentation/STAGE5_REPORT.md`。

## 运行

ES Modules + CDN importmap 需要本地 HTTP 服务，不能用 `file://` 直接打开。

```powershell
python -m http.server 8080
```

然后访问：

- Stage 3（Day / Matrix，按 M 切换）：<http://localhost:8080/index-stage3.html>
- Stage 2（Day 回归基线）：<http://localhost:8080/index-stage2-test.html>
- Stage 1（归档入口）：<http://localhost:8080/index-stage1.html>

依赖：Three.js `0.160.0`，由 `index-*.html` 的 importmap 指向 jsDelivr；首次加载需要网络访问 CDN。

## 操作

- 左键拖动：旋转
- 滚轮 / 双指：缩放
- 右键拖动 / 双指拖动：平移
- Stage 3 中按 `M`：切换 Day / Matrix 表面字符流（只有 0 和 1；Matrix 模式隐藏幕墙、关闭阴影、环境与建筑压暗至近黑，字符保持明亮；切回 Day 自动恢复）
- HUD 显示高度、退台数、模型三角形数、绘制三角形数、FPS 与相机位置

## 目录

| 路径 | 说明 |
|---|---|
| `index-stage3.html` | Stage 3 入口（Day / Matrix） |
| `index-stage2-test.html` | Stage 2 入口（Day 回归基线） |
| `index-stage1.html` | Stage 1 入口 |
| `src/main-stage3.js` | Stage 3 主程序：Stage 2 主程序 + 模式切换 |
| `src/matrix-atlas.js` | 程序化字符图集 |
| `src/matrix-effect.js` | Matrix 叠加层、Shader 与生命周期 |
| `src/main-stage2-test.js` | Stage 2 主程序：渲染器、程序化天空、光照、阴影、场地、控制器、HUD |
| `src/main.js` | Stage 1 主程序 |
| `src/burj-generator-stage2-final.js` | Stage 2 生成器：主体、裙楼、尖塔、入口、幕墙、采样 |
| `src/burj-generator.js` | Stage 1 生成器 |
| `src/config.js` | 参数与 828 m 总高 |
| `documentation/` | API 合同、架构审计、基线报告、基线说明 |
| `baseline/stage2-accepted/` | 冻结基线指针（源码在 git 标签 `stage2-baseline`） |
| `test/` | 与渲染无关的遗留 Python 测试 |

## 常用接口

在浏览器控制台中，当前应用实例为 `window.__burjApp`，生成器为 `window.__burjApp.generator`。

```js
const g = window.__burjApp.generator;
g.generate();                       // 生成几何（App 启动时已调用）
g.getStats();                       // 统计：triangles / vertices / instances / ...
g.getSurfaceGeometries();           // [tower, spire, podium] 的几何描述
g.getTiers();                       // tier 数组（ringYs 为拷贝）
g.getSetbackSchedule();             // 退台计划
g.getProfileAt(300);                // 指定高度的截面
g.sampleSurface(1000);              // 按面积加权采样表面点（需已 generate）
g.sampleFacade(1000);               // 采样幕墙实例
g.getFacadeMeshes();                // glass / podiumGlass / louvres / fins / trim
g.setFacadeVisible(false, 'fins');  // 隐藏指定幕墙部件
g.dispose();                        // 释放生成器资源

// Stage 3（在 index-stage3.html 中）
const app = window.__burjApp;
app._toggleMatrix();                 // 切换 Day / Matrix
app.matrix.setOptions({              // 运行时调整字符流
  speed: 20, columnCount: 112, tailLength: 180, intensity: 1.7
});
```

完整接口与语义见 `documentation/API_CONTRACT.md`；Stage 3 参数与验收结果见 `documentation/STAGE3_REPORT.md`。

## 实测数据（2026-11-28，桌面档 N=360）

| 项 | 值 |
|---|---|
| 总高 / 主体顶 | 828 m / 586.8 m |
| 楼层 / 退台 / tier | 163 / 27 / 31 |
| 三角形 / 顶点 | 751,208 / 1,149,369 |
| 实例 / 估算 drawCalls | 51,440 / 21 |
| 生成耗时 | 约 100 ms（历史记录 97.6 ms；依赖设备） |
| 观察帧率 | 约 32 FPS（无头 Chromium 1000×700；非性能承诺） |

## 已知限制

- 尖塔、裙楼与入口雨棚现在从 `config.js` 的 `BURJ_PARAMS.spire` / `podium` / `podium.entrance` 读取尺寸；默认数值与已验收基线完全一致，修改这些字段会改变外观，需要重新验收。
- 相机防穿模采用“高度 → 水平安全半径”的保守圆柱包围：贴近建筑时相机沿径向推出，Y 形三翼之间的凹槽也会被推出；顶部上方仍可自由俯视。
- `sampleSurface` 首次调用会构建约 40 MB 的三角形面积表，高频采样前应评估。
- WebGL 上下文丢失后需刷新页面；未实现 `webglcontextrestored` 恢复。
- 未标准化测试 Firefox / Safari 与移动设备。
- `test/` 目录中的 Python 文件与本项目渲染无关。

## 基线回退

冻结版本保存在 git 标签 `stage2-baseline`（提交 `bfdb2d33a7d07ce0e40be0ac7c21ffe0bbe64ccb`）：

```powershell
git show stage2-baseline:src/burj-generator-stage2-final.js
git diff stage2-baseline -- src/burj-generator-stage2-final.js
```

不得修改该标签指向的内容。
