# Stage 6B.2 测试报告

> 日期：2026-11-29
> 原则：未运行标记 NOT_RUN；不伪造数据。

## 1. 自动化与静态检查

| 检查 | 实测 | 结果 |
|---|---|---|
| `node --test test/*.test.mjs` | 54/54（原 49 + 新增 5） | PASS |
| `node tools/sync-importmap.mjs --check` | 5 入口均 three@0.160.0 | PASS |
| `node --check src/dissolve-material.js src/matrix-effect.js src/world/*.js` | 通过 | PASS |
| `git diff --check` | 通过 | PASS |
| Generator SHA-256 / `stage2-baseline` / `stage5-accepted` | 与基线锁一致 | PASS |

## 2. 前置契约修正（独立提交 `12d61e8`）

| 项 | 实测 |
|---|---|
| owned Adapter | `dispose()` 释放 Generator 一次；重复 dispose 安全 |
| borrowed Adapter | `dispose()` 不释放外部 Generator；多 Adapter 共享安全 |
| 重复 owned 拥有 | 同一 Generator 第二个 owned Adapter 抛错 |
| Bounds | 80 m 仅 `burj-khalifa`；通用建筑从几何计算；`precise:true` 只覆盖表面顶点 |
| Matrix baseY | 默认 0；非法回退；`normalizeHeight` 钳制 [0,1] |
| 视觉核对 | Stage 6A 与 Stage 6B.1 固定 Matrix 截图数值一致；前置修正后像素差均值 1.0459/255（HUD/编码差异） |

## 3. Stage 5 固定条件溶解回归

条件：800×696 / DPR 1、相机 `(760,210,1150)→(0,330,0)`、seed 20100104、quality mid、`uTime=0`、主循环停止。

| 指标 | 实测 |
|---|---|
| progress | 0.5 |
| state | DISINTEGRATING |
| calls / triangles / points | 28 / 752,402 / 60,000 |
| 与 `stage6a-05-dissolve-50.jpg` 像素差 | 平均 0.0109/255；最大 104；差值>8 的通道 537 / 1,670,400 |
| console error / warning | 0 |

截图：`screenshots/stage6b2-01-burj-dissolve-50.jpg`。结论：固定条件溶解视觉无回归。

## 4. CPU 与 GLSL 阈值一致性

方法：把 `s4b_release_ex` 渲染到 1×1 RGBA8 render target，读取 8-bit 值并与 CPU `releaseThreshold` 对比。

| 配置 | CPU | GLSL | 差值 |
|---|---:|---:|---:|
| height=828, baseY=0, p=(10,500,20) | 0.4764 | 0.4745 | 0.0019 |
| height=120, baseY=40, p=(0,60,0) | 0.7823 | 0.7804 | 0.0019 |
| height=632, seed=7, p=(-35,310,15) | 0.4792 | 0.4784 | 0.0008 |
| height=300, baseY=100, p=(5,900,-20) | 0.0787 | 0.0784 | 0.0003 |

差值均在 8-bit 量化误差（1/255≈0.0039）内。

## 5. 多建筑几何与变换

| 资产 / 检查 | 实测 |
|---|---|
| 立方体 root 平移 1000 m + 绕 Y 旋转 90° | 覆盖层与溶解均挂在 root；无 Shader 错误 |
| 嵌套 Group + 局部变换 Mesh | 相对矩阵参与阈值；`uDissolve` 生效 |
| 开放式桁架（4 横梁） | 各梁独立相对变换；溶解生效 |
| InstancedMesh（3 实例） | `USE_INSTANCING` 分支编译通过；溶解生效 |
| 非零 baseY | `uDissolveBaseY=20`、`uDissolveHeight=40`，阈值按归一化高度 |
| 两栋不同高度/位置/seed | A `uDissolve=0.25`、B `uDissolve=0.75`，互不干扰 |
| 删除一个实例 | 另一个 `applied=true`、`uDissolve` 不变、材质仍为克隆、Matrix 覆盖层 parent 不变 |
| 资源变化 | 删除前 calls=2；删除后 calls=2（测试场景） |

## 6. Matrix 与建筑同步

| 检查 | 实测 |
|---|---|
| 同建筑 dissolve options | Matrix `uDissolveBaseY=20`、`uDissolve=0.25`，与建筑 Controller 一致 |
| 共享 GLSL | 两者均调用 `s4b_release_ex` |
| 同进度 | Matrix 字符与建筑表面在同一 `uDissolve` 下消失/恢复 |
| 截图 | `screenshots/stage6b2-03-matrix-sync.jpg`、`stage6b2-02-dual-dissolve.jpg` |

## 7. 进度、反向、取消与材质恢复

| progress | state | 材质状态 |
|---|---|---|
| 0 | INTACT | 原材质 |
| 0.25 | DISINTEGRATING | 克隆材质 |
| 0.5 | DISINTEGRATING | 克隆材质 |
| 0.75 | DISINTEGRATING | 克隆材质 |
| 1 | PARTICLES | 克隆材质 |

- `reassemble()` 到 0：`state=INTACT`、全部材质 UUID 恢复为原值。
- `setProgress(0.5)` 后 `cancel()`：`state=INTACT`、`progress≈0`。
- console error / warning：0。

## 8. Stage 1–5 入口回归

| 入口 | ready | 三角形 | console 错误/警告 |
|---|---|---|---:|
| index-stage1.html | false | — | 3（KNOWN_FAIL，历史归档缺陷） |
| index-stage2-test.html | true | 751,208 | 0 |
| index-stage3.html | true | 751,208 | 0 |
| index-stage4.html | true | 751,208 | 0 |
| index-stage5.html | true | 751,208 | 0 |

## 9. Git 提交 ID

- Stage 6A.1：`2f50399`
- Stage 6B.1：`9a9e73b`
- 前置契约修正：`12d61e8`
- Stage 6B.2：`f7062b7`（`feat(stage6b2): generalize Dissolve to Building Local coordinates`）。

## 10. 已知风险 / NOT_RUN / 延期

- 未实际执行：Firefox / Safari、真机触摸、Playwright、60 FPS 目标、第二栋真实建筑。
- **不标记 PASS**：Stage 6B.3 Particle System 多建筑同步（未迁移）、粒子 ID 命名空间、Cancel 粒子提交开销、完全粒子态几何提交。
- 延期：完整实例化 Bounds、Matrix 0.25 m 实例缩放误差、Planar/UV 完善、LOD/预算/世界阴影。
