# Stage 6B.1 测试报告

> 日期：2026-11-29
> 原则：未运行标记 NOT_RUN；不伪造数据。

## 1. 自动化测试

| 检查 | 实测 | 结果 |
|---|---|---|
| `node --test test/*.test.mjs` | 48/48（原 44 + 新增 4） | PASS |
| `node tools/sync-importmap.mjs --check` | 5 入口均 three@0.160.0 | PASS |
| `node --check src/matrix-effect.js src/world/*.js` | 通过 | PASS |
| `git diff --check` | 通过 | PASS |

新增 4 项：默认参数保持、注入/派生参数、映射模式与非法值兜底、从 source 读取高度。

## 2. Stage 3/4/5 入口回归

| 入口 | ready | 三角形 | console 错误/警告 |
|---|---|---|---:|
| index-stage3.html | true | 751,208 | 0 |
| index-stage4.html | true | 751,208 | 0 |
| index-stage5.html | true | 751,208 | 0 |
| index-stage2-test.html（基线） | true | 751,208 | 0 |
| index-stage1.html（归档） | false | — | 3（历史缺陷，与本阶段无关） |

## 3. Stage 5 固定条件 Matrix 对比

条件：`index-stage5.html`、800×696 / DPR 1、相机 `(760,210,1150)→(0,330,0)`、seed 20100104、quality mid、`uTime=0`、停止主循环、手动 render。

| 指标 | Stage 6A 基线 | Stage 6B.1 | 结果 |
|---|---:|---:|---|
| Draw Calls | 24 | 24 | 一致 |
| 三角形 | 287,382 | 287,382 | 一致 |
| 曝光 | 0.18 | 0.18 | 一致 |
| Matrix 覆盖层 Mesh 数 | 3 | 3 | 一致 |
| HUD MODE | STAGE 5 · MATRIX | STAGE 5 · MATRIX | 一致 |

截图：`screenshots/stage6b1-01-stage5-matrix.jpg`。未做逐像素自动比对；数值与渲染路径等价，视觉由人工验收。

## 4. 非 Burj 几何验证

| 资产 | 实测 |
|---|---|
| 简单立方体 | root 平移 1000 m + 绕 Y 旋转 90°；覆盖层父节点为 root；局部顶点范围仍以建筑根部为中心；`uTotalHeight=60`、`uSpan=92`、`uTail=20`、`uColumnCount=32` |
| 开放式桁架 mock | 4 根横梁（含局部变换）→ 4 个覆盖层 Mesh |
| InstancedMesh mock | 3 实例 → 1 个 `InstancedMesh` 覆盖层，`count=3` |
| 不同高度测试几何 | 90 m 与 50 m 两个实例，分别使用各自派生 span/tail |
| 两个不同位置/旋转实例 | 独立 root、独立 uniforms、独立 `active`/`uTime` |

## 5. 共享 atlas 与删除隔离

| 检查 | 实测 |
|---|---|
| 注入同一 atlas | A/B 的 `uAtlas` 为同一对象 |
| 独立动画进度 | `fxA.update(0.05)` 后 A `uTime=0.05`、B `uTime=0` |
| 删除一个实例 | `fxA.dispose()` 后 B 仍挂在自己 root；atlas 图像仍有效 |
| 资源变化 | 释放前 `calls=13 / triangles=180`；释放后 `calls=12 / triangles=168` |

截图：`screenshots/stage6b1-02-mock-instances.jpg`（仅覆盖层可见）。

## 6. Shader / 控制台

所有浏览器验证页面 console error / warning 数量为 0；未出现 Shader 编译或链接错误。

## 7. 已确认缺陷与风险

- 无新增运行缺陷。
- 风险：0.25 m 外移在实例非均匀缩放下不是恒定世界距离；`planar/uv` 仅为预留映射；建筑 Dissolve 尚未迁移到局部坐标，因此平移后与字符溶解同步需后续阶段验证。

## 8. NOT_RUN

Firefox / Safari / 真机触摸 / Playwright / 60 FPS 目标；第二栋真实地标建筑；Stage 6B.2（Dissolve）、6B.3（Particle）、ModeController/AppShell 迁移。逐像素截图比较未自动化。
