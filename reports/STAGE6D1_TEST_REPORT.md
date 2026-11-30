# Stage 6D.1 测试报告

> 日期：2026-11-30
> 分类：PASS / FAIL / KNOWN_FAIL / NOT_RUN。

## 1. 自动化与静态

| 检查 | 实测 | 结果 |
|---|---|---|
| `node --test test/*.test.mjs` | 68/68 | PASS |
| `node tools/sync-importmap.mjs --check` | 7 入口 three@0.160.0 | PASS |
| `node --check` 新增/修改模块 | 通过 | PASS |
| `git diff --check` | 通过 | PASS |
| Generator SHA-256 / 三个基线标签 | 未变（stage2-baseline、stage5-accepted、stage6c-accepted） | PASS |

## 2. 多实例 API（`tests/stage6d1-multi.html`）

| 检查 | 实测 | 结果 |
|---|---|---|
| 空世界 | bounds=null，buildings=0，addBuilding API 可用 | PASS |
| 添加 2 Burj + cube + truss | ids 正确；重复 instanceId / 未知 typeId 被拒且无残留 | PASS |
| 单 Renderer / 单 canvas | canvases=1；calls 65 / tris 1,503,814（四建筑） | PASS |
| 逐建筑统计 | Burj 751,208×2；cube 12；truss 192；聚合 1,502,620 | PASS |
| 模式隔离 | A=MATRIX、B=NIGHT；全局曝光 0.55、sky 不变；worldEnv=DAY | PASS |
| 显式世界环境 | NIGHT → sky=false；DAY → sky=true（修复 undefined 写入） | PASS |
| 演出锁隔离 | A 演出锁 A、B 不锁；A.setMode 被拒、B.setMode 被接受 | PASS |
| 双实例演出 | holders 2，sun.castShadow=false | PASS |
| A Cancel / B 继续 | holders 1，阴影仍关，B=PARTICLES | PASS |
| B Cancel | holders 0，sun.castShadow=true | PASS |
| 演出中删除 A | B 状态不变，holders 0，A 不存在 | PASS |
| 删除后新增 C | cube C 可演出（DISINTEGRATING） | PASS |
| 动态 placement | localBounds 不变；world AABB `[949.46,0,-70.77]…[1078,828,70.77]`；相机不变 | PASS |
| 20 次添加/删除 | geometries 39→39、textures 6→6、programs 35→35、canvas 1 | PASS |
| 删除全部/再添加 | bounds=null → 新 truss 正常 | PASS |
| 部分初始化失败 | 抛错；buildings=0；dispose 完成 | PASS |
| 幂等 dispose | canvas 0、renderer null、buildings 0 | PASS |

## 3. Stage 6C 单建筑回归

- 四模式 calls/triangles：Day 27/752,402、Night 31/871,670、Geometry 7/1,182、Matrix 24/287,382。
- 与 Stage 6C 基线 PNG 逐像素比较（`stage6c-world-*.png` vs `stage6d1-reg-world-*.png`）：Day/Night/Geometry/Matrix **差 0**（mean=0，max=0）。
- 已摆放建筑 Matrix 覆盖层：修复前位于世界原点，修复后贴合建筑（`stage6d1-placed-matrix-fixed.png`）。
- `tests/stage6c-world.html` 已更新到新 API：四模式、演出锁、20 次循环、placed Bounds 均 PASS，零 console 错误/警告。

## 4. 入口回归

| 入口 | ready | 错误/警告 |
|---|---|---|
| index-stage1.html | false | 3（KNOWN_FAIL，保留） |
| index-stage2-test.html | true | 0 |
| index-stage3.html | true | 0 |
| index-stage4.html | true | 0 |
| index-stage5.html | true | 0 |
| index-world.html | true | 0 |
| index-world-multi.html | true | 0 |

## 5. 性能基线（墙钟）

| 场景 | 初始化 ms | 粒子准备 ms | Calls | Triangles | Geometries | Textures | Programs |
|---|---:|---:|---:|---:|---:|---:|---:|
| 单 Burj | 764.4 | 277.6 | 27 | 752,402 | 16 | 6 | 11 |
| 双 Burj | 1328.1 | 356.8 | 48 | 1,503,610 | 26 | 9 | 11 |
| Burj + truss | 709.3 | 318.2 | 43 | 752,594 | 32 | 6 | 11 |

GPU timer **NOT_RUN**；未宣称 60 FPS 达标。粒子 buffer 估算 60,000×56 bytes ≈ 3.36 MB/实例。

## 6. Git 提交 ID

- Stage 6C 基线标签：`stage6c-accepted` → `0f2e635`。
- 前置补充：`786d52c`。
- Stage 6D.1 主体：`bccc94a`（`feat(stage6d1): manage multiple independent building instances`）。
- 历史：Stage 6C `0096df3` / `17044c5` / `dc0e6de`。

## 7. NOT_RUN / 技术债

- Stage 6D.2 世界模式与演出调度、环境仲裁、建筑选择：未授权。
- Stage 6E LOD/预算、第二栋真实地标：未授权。
- 局部演出对未参与建筑阴影的影响：未在保持现有视觉前提下改写，Stage 6D.2 待解决。
- Firefox/Safari/真机/Playwright/标准化 60 FPS/GPU timer：NOT_RUN。
- hash-wrap 精度、跨 GPU 确定性、Context restored：技术债/NOT_RUN；6B.3.2 FAIL 保留。
