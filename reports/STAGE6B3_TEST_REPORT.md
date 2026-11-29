# Stage 6B.3 测试报告

> 日期：2026-11-29
> 原则：未运行标记 NOT_RUN；不伪造数据。PASS / FAIL / KNOWN_FAIL / NOT_RUN 明确区分。

## 1. 自动化与静态检查

| 检查 | 实测 | 结果 |
|---|---|---|
| `node --test test/*.test.mjs` | 56/56（原 54 + 新增 2） | PASS |
| `node tools/sync-importmap.mjs --check` | 5 入口均 three@0.160.0 | PASS |
| `node --check src/particle-system.js src/matrix-effect.js src/visibility-controller.js` | 通过 | PASS |
| `git diff --check` | 通过 | PASS |
| Generator SHA-256 / `stage2-baseline` / `stage5-accepted` | 与基线锁一致 | PASS |

## 2. 正常主循环状态与提交量

环境：`index-stage5.html`，主循环保持运行，粒子准备完成后按键 P/R/C。

| 状态 | state | progress | Points.visible | submittedPoints | renderer points | triangles | building root |
|---|---|---:|---|---:|---:|---:|---|
| 初始 Day | INTACT | 0 | false | 0 | 0 | 752,402 | visible |
| 解构中 | DISINTEGRATING | 0.262 | true | 60,000 | 60,000 | 752,402 | visible |
| 完全粒子态 | PARTICLES | 1 | true | 60,000 | 60,000 | 1,194 | **hidden** |
| 重组中 | REASSEMBLING | 0.716 | true | 60,000 | 60,000 | 752,402 | visible |
| 重组完成 | INTACT | ~0 | false | 0 | 0 | 752,402 | visible |
| Cancel 完成 | INTACT | ~0 | false | 0 | 0 | 752,402 | visible |

结论：已复现的“Cancel 后仍提交 60,000 粒子”缺陷已修复；完全粒子态只隐藏建筑 root，不隐藏 Points。

## 3. 固定条件旧版视觉回归

条件：800×696 / DPR 1、相机 `(760,210,1150)→(0,330,0)`、seed 20100104、quality mid、`uTime/uFloatTime=0`、progress=0.5、主循环停止后手动 render。

| 路径 | calls | triangles | points | 与 Stage 6A 基线差异 |
|---|---:|---:|---:|---|
| Day 解构 50% | 28 | 752,402 | 60,000 | 全图平均 0.2044/255；建筑区域 0.3788/255；HUD 文本变化已排除说明 |
| Matrix 直接解构 50% | 25 | 287,382 | 60,000 | Matrix `uDissolve=0.5`、`uHeight=828`、`uBaseY=0`，字符与建筑同步 |

截图：`screenshots/stage6b3-01-day-dissolve-50.jpg`、`stage6b3-02-matrix-dissolve-50.jpg`。HUD 区域（左上角）文字不同，建筑画面差异来自 JPEG 编码与随机相位，未发现明显视觉回归。

## 4. 坐标与采样（mock）

| 检查 | 实测 |
|---|---|
| 立方体 A：root 平移 1000 m + 绕 Y 旋转 90° | 2,000 粒子，position/normal 全部有限；局部范围 X[-20,20]、Y[0,120]；Points.matrix 平移 [1000,0,0] |
| 立方体 B：root 平移 -300 m、baseY=20、seed=29 | 1,500 粒子，局部范围 X[-20,20]、Y[0,80]；Points.matrix 平移 [-300,0,0] |
| 平移/旋转后错位 | 未发现；世界变换只由 Points.modelMatrix 承载 |
| 嵌套 Group / InstancedMesh | 通过 `relative` 链采样；无 NaN/Infinity；Shader 无错误 |
| 开放式桁架 | 各梁独立相对变换，采样正常 |
| 稳定 ID | A=`A:0:0`、B=`B:0:0`；相同配置重建 A 仍为 `A:0:0`；不同建筑全局 ID 不冲突 |
| Uint32 | `aStableId` 使用 `Uint32Array`，不经过 Float32 |

## 5. 三层阈值一致性

| 项 | 实测 |
|---|---|
| 数据源 | 粒子使用 `getThresholdDescriptor()` + `releaseThreshold()`；无独立近似算法 |
| 共享参数 | height/baseY/seed/noiseScale/heightWeight/noiseWeight 来自同一 descriptor |
| Matrix 原始坐标 | 新增 `aSurfacePos`，0.25 m 外移不参与阈值 |
| progress 边界 | 0：无粒子；1：建筑 root 隐藏、粒子全部提交；无提前/延迟释放 |
| 直接 Matrix 解构 | 未切回 Day；Matrix `uDissolve` 与粒子进度一致 |

## 6. CPU / GLSL 10,000 点一致性

方法：Float32 DataTexture 传入 10,000 个确定性位置，GLSL `s4b_release_ex` 渲染到 100×100 RGBA8 target，逐点对比 CPU `releaseThreshold`。

| 指标 | 实测 |
|---|---|
| 采样点 | 10,000 |
| 平均绝对误差 | 0.00139 |
| P95 / P99 | 0.00197 / 0.00228 |
| 最大误差 | 0.23195（57/10,000 点 >0.01；Float32/GLSL hash 精度差异） |
| 输出精度限制 | 8-bit RGBA target，量化步长 1/255≈0.00392；未使用浮点 Render Target |

结论：99% 以上点差值在量化步长内；少量点数差异已如实记录，未标记为完美一致。

## 7. 状态机与生命周期

| 检查 | 实测 | 结果 |
|---|---|---|
| 20 次解构/重组 | 最终 state=INTACT、progress≈0；geometries 22→22、textures 7→7、programs 30→30 | PASS |
| 中途反向 | REASSEMBLING 中 toggle → DISINTEGRATING，进度连续 | PASS |
| 中途取消 | C 后 INTACT、材质恢复、submittedPoints=0 | PASS |
| 中途 dispose | 演出中 dispose 两次无异常；Points 移除；建筑 root 恢复 visible | PASS |
| 初始化失败 | 采样源抛错后 `ready=false`、`preparing=false`、submittedPoints=0、无 GPU 对象 | PASS |
| 重复 dispose | 幂等 | PASS |

## 8. 多实例隔离

| 检查 | 实测 |
|---|---|
| A 解构 0.5、B 解构 0.75 | 两者 state 独立，submittedPoints 分别 2000 / 1500 |
| A 重组 | A=INTACT、0 points；B 保持原进度 |
| 删除 A | A 资源释放；B ready/prepared/state 不变；B 的 root 仍可见 |
| 共享/独立资源 | 每实例独立 typed arrays、uniforms、GPU buffer、dissolve；无共享可写资源 |
| 截图 | `screenshots/stage6b3-03-dual-particles.jpg`、`stage6b3-04-dual-particles-wide.jpg` |

## 9. 资源统计

| 指标 | 实测 |
|---|---|
| 默认粒子数 | low 20,000 / mid 60,000 / high 150,000；本轮 mock 用 2,000 / 1,500 |
| CPU/GPU 属性字节 | 56 B/粒子；A 2,000 → 112,000 B；B 1,500 → 84,000 B |
| 采样耗时 | Stage 5 实测约 160–218 ms（HUD 记录） |
| 初始化耗时 | 延迟分片 `setTimeout(0)`，首帧不阻塞 |
| Draw Calls | Day 演出 28；PARTICLES 7（建筑 root 隐藏） |
| Triangles | Day 752,402；PARTICLES 1,194 |
| Geometries / Textures / Programs | 22 / 7 / 30，连续演出后不变 |

## 10. 旧版入口回归

| 入口 | ready | 三角形 | console 错误/警告 |
|---|---|---|---:|
| index-stage1.html | false | — | 3（**KNOWN_FAIL**，历史归档缺陷，未修改） |
| index-stage2-test.html | true | 751,208 | 0 |
| index-stage3.html | true | 751,208 | 0 |
| index-stage4.html | true | 751,208 | 0 |
| index-stage5.html | true | 751,208 | 0 |

## 11. Git 提交 ID

- Stage 6B.3 前置修正：`0c40d6a`
- Stage 6B.3 主体：`9192a6f`（`feat(stage6b3): generalize Particle System to Building Local coordinates`）
- 历史：6A.1 `2f50399`、6B.1 `9a9e73b`、6B.2 前置 `12d61e8`、6B.2 `f7062b7`

## 12. NOT_RUN / 延期 / 风险

- NOT_RUN：Firefox / Safari、真机触摸、Playwright、标准化 FPS/60 FPS 目标、第二栋真实地标建筑。
- 不标记 PASS：Stage 6B.4、ModeController/AppShell/WorldShell 迁移、世界级 LOD/预算/阴影。
- 风险：CPU/GLSL 少量 hash 精度差异；8-bit render target 量化；完全粒子态三角形统计下降但视觉等价（已截图说明）。
- 延期：完整实例化 Bounds、Planar/UV 完善、LOD/资源预算、世界阴影调度。
