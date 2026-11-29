# Stage 6 引擎迁移计划（Stage 6A 步骤 0–1 已批准）

> 状态：**原设计 PROPOSED 已通过外部架构审查**。用户于 2026-11-29 正式批准原计划**步骤 0（等价性锁）与步骤 1（Adapter + Registry 骨架）**；Stage 6A 有条件通过，6A.1 补充验证无阻塞；**步骤 2–6 未批准**，不得提前实施视觉模块参数化或开发第二栋真实建筑。Stage 6B.1（Matrix Effect）与 Stage 6B.2（Dissolve）已另行批准并实施；Stage 6B.3 Particle System、ModeController/AppShell/WorldShell 与第二栋真实建筑仍未授权。
> 日期：2026-11-29
> 目标：在不破坏 Stage 1–5 与冻结基线的前提下，渐进建立可容纳多建筑的通用引擎。
> 前置：`ENGINE_REUSABILITY_AUDIT.md`、`BUILDING_API_PROPOSAL.md`、`WORLD_ENGINE_ARCHITECTURE.md`。

## 1A. 批准时纳入的补充架构约束（不重生成既有文档）

- **坐标空间**：明确 Geometry Local、Building Local、World 三种空间。建筑级 Matrix / Dissolve / Particle 效果以 Building Local 为基础；世界级扫描、城市布局、相机、光照使用 World。不得仅靠“减去建筑中心”完成全部转换；必须明确 `matrixWorld`、`instanceMatrix`、建筑逆矩阵与法线变换规则。第一版只支持平移与绕 Y 轴旋转，暂不支持非均匀缩放。
- **建筑接口**：区分核心必需能力与可选扩展能力；不得要求所有建筑有楼层、幕墙、退台、Y 形截面或尖塔；缺失可选能力必须明确降级，不得用哈利法塔专用算法作为通用回退。区分 `typeId` 与 `instanceId`；Registry 管类型与工厂，World 管实例；明确 `generate` / `dispose` / 重复初始化 / 资源所有权 / 返回对象可变性。
- **状态所有权**：WorldShell 唯一拥有 Renderer、Scene、Camera 与主循环；世界环境控制器管理全局天空、曝光、环境反射与光照；单建筑视觉模块不得直接改全局环境。明确共享材质、字符图集、几何与实例 uniforms 所有权。未来阴影优先单建筑控制，必要时用幂等令牌管理全局阴影禁用请求。
- **粒子与性能**：稳定粒子 ID 不得因建筑数字前缀造成 Float32 精度冲突；建筑 ID、随机 seed、局部粒子 ID 必须区分。未来 LOD 考虑屏幕投影尺寸、选择状态与演出状态，演出期间锁定相关 LOD 与粒子目标。全局预算预留几何、实例、粒子、纹理、阴影、Draw Calls、CPU/GPU 帧时间；**本阶段只定义契约，不实现这些后续系统**。

## 0. 硬约束（每步都必须满足）

1. `baseline/stage2-accepted/` 与 git 标签 `stage2-baseline`（`bfdb2d3`）**永久只读**。
2. `src/burj-generator-stage2-final.js` **一行不改**；Stage 1–5 入口（5 个 HTML + `main*.js`）不删、不改行为。
3. 不得提前实现第二栋建筑；不得引入新第三方依赖；不得大规模重构。
4. 所有新增能力放在**新目录/新文件**（建议 `src/world/`），通过组合接入；旧模块只在必要时做小签名扩展，且保持向后兼容。
5. 每一步都能独立回滚；每步完成后先跑自动化测试，再做浏览器等价性验证；最终结果由用户人工验收。

## 1. 全局策略

**先契约、再适配、后参数化、最后世界化。**

- 先用测试把“Stage 5 行为零变化”固定下来（等价性锁）。
- 再加 Adapter/Registry 包装层，Generator 保持原样。
- 再把通用模块的建筑常量/世界原点假设改为由 Adapter 提供，但给旧入口传入与当前完全相同的默认值。
- 最后建立世界入口与全局控制器；单建筑世界必须先与 Stage 5 等价。

## 2. 分步计划

### 步骤 0：等价性锁（S，已实施，独立提交）

| 项 | 内容 |
|---|---|
| 文件 | 新增 `test/stage6a-baseline.test.mjs`、`reports/stage6a-baseline-conditions.json`、8 张 `screenshots/stage6a-*.jpg`；新增/更新 `documentation/STAGE6A_REPORT.md`、`reports/STAGE6A_TEST_REPORT.md` |
| 内容 | 锁定：Git 标签、Generator SHA-256、Day 27 calls / 752,402 三角形、四模式统计、固定条件、演出/反向/取消状态、已验收模块零改动 |
| 浏览器 | 固定 800×696 / DPR 1 / Three 0.160.0、相机 `(760,210,1150)→(0,330,0)`、seed 20100104、quality mid、uTime=0；停止主循环后逐状态手动渲染并更新 HUD |
| 结果 | 24 项原有测试全过；Day 实测 27 calls / 752,402 三角形，与计划一致；未为匹配数字修改渲染 |
| 风险 | 低 |
| 回滚 | `git revert <步骤0提交>`；不触碰基线标签 |

### 步骤 1：Adapter + Registry 骨架（S，已实施，独立提交）

| 项 | 内容 |
|---|---|
| 新增 | `src/world/legacy-adapter.js`（`wrapLegacyGenerator`）、`src/world/building-registry.js`（类型注册/查询/创建/重复注册保护）、契约测试 |
| 不改 | Generator、Stage 1–5 入口、Matrix/Dissolve/Particle/ModeController/AppShell 等现有实现 |
| 合同 | 按 `BUILDING_API_PROPOSAL.md` §3–§7 与 §9 补充合同；只做适配、元数据、能力声明、坐标与资源契约，不复制生成逻辑 |
| 验证 | 真实 Burj + mock 几何；有幕墙/无幕墙/无楼层数据/多实例/平移旋转/缺能力/重复 dispose/资源共享与独立状态 |
| 风险 | 低（纯新增） |
| 回滚 | `git revert <步骤1提交>`；删除 `src/world/` |

### 步骤 2：坐标与常量参数化（M，风险最高）

| 模块 | 改动 | 旧入口兼容方式 |
|---|---|---|
| `matrix-effect.js` | 周向改局部坐标（或 `uBuildingCenter`）；`uTotalHeight/uSpan/tail/columnCount` 来自 options；atlas 可注入 | 默认 options 保持当前 `828/860/180/112/4.8` 等，Stage 3/4/5 数值不变 |
| `dissolve-material.js` | `releaseThreshold(localPos, height, baseY)`；GLSL 同源；世界级阴影引用计数留出接口 | 默认 `baseY=0, height=828`，当前行为不变 |
| `particle-system.js` | `sampleInstanced` 乘 `matrixWorld`；包围球来自 bounds；类别/权重/上升高度来自 Adapter；ID 加 building 前缀（可选字段） | 默认使用当前 9 类/权重/828/480，Stage 4/5 不变 |
| `mode-controller.js` | Night 用 `getNightProfile()` 可选数据，Geometry 用 `getWireframe()` 可选数据；删除 `_facadeGroup` 私有读取改为 public getter | 无数据时回退到当前 Burj 推导逻辑，Stage 5 逐像素不变 |
| `app-shell.js` | bounds 聚合驱动阴影焦点/范围、相机约束、高度回退；场地配置注入 | 单建筑时聚合结果等于当前 414/828/3.6 行为 |
| `visibility-controller.js` | 无需改，按实例创建 | 不变 |

| 验证 | 18 项测试 + 浏览器：Stage 2/3/4/5 入口统计与截图与步骤 0 基线一致；Stage 5 四模式 + 演出 + 中断回归 |
| 风险 | **高**（坐标改错会导致字符错位/粒子偏移） |
| 回滚 | `git revert` 单个模块提交；每模块单独提交、单独验证 |

### 步骤 3：WorldShell 与单建筑世界入口（M）

| 项 | 内容 |
|---|---|
| 新增 | `src/world/world-shell.js`（从 `app-shell.js` 组合而非复制）、`index-world.html`、`src/main-world.js` |
| 行为 | 世界入口只放一栋哈利法塔（通过 Adapter），初始视角可调；四模式与演出与 Stage 5 完全一致 |
| 不改 | `index-stage5.html` 仍是主交付入口 |
| 验证 | 同机位截图与 Stage 5 对比；地形/天空/曝光一致；100 轮生命周期压测 |
| 风险 | 中（组合层错误） |
| 回滚 | 不加载 `index-world.html` 即回到 Stage 5 |

### 步骤 4：WorldModeController 与 WorldShowController（M）

| 项 | 内容 |
|---|---|
| 新增 | `src/world/world-mode-controller.js`、`src/world/world-show-controller.js` |
| 行为 | 全局四模式 + 每栋参与标志；单栋演出（focus）与全局演出（stagger）；全局阴影引用计数 |
| 验证 | mock 两栋实例（第二栋用占位几何，**不是真实建筑**）验证：单栋演出不影响另一栋；全局演出两栋同步结束；阴影正确恢复 |
| 风险 | 中（全局状态所有权） |
| 回滚 | 世界入口保持步骤 3 状态 |

### 步骤 5：选择、LOD、预算骨架（M–L）

| 项 | 内容 |
|---|---|
| 新增 | `src/world/selection.js`、`src/world/lod-manager.js`、`src/world/budget.js`；`BuildingAdapter` 增加 `getLodLevels()/getSelectionBounds()` |
| 行为 | 点击/Tab 选择建筑；按距离切档；全局粒子上限分配；覆盖层按距离隐藏 |
| 验证 | mock 多实例下预算不超限；Stage 5 单建筑行为仍等价 |
| 风险 | 中高（性能与视觉需实测） |
| 回滚 | 禁用 LOD/预算，回到固定档位 |

### 步骤 6：第二栋建筑验证（**不在本轮授权范围**）

只有当前面所有步骤通过审查与人工验收后，才进入 Stage 8：以上海中心大厦为第二栋建筑实现真实 Adapter。需单独批准。

## 3. 测试矩阵（每步都要跑）

| 类别 | 检查 |
|---|---|
| 静态 | `node --test test/*.test.mjs`（原有 24 项 + Stage 6A 新增契约/基线测试）；`node --check` 全部 JS；`node tools/sync-importmap.mjs --check` |
| 接口 | Adapter 包装后与旧 Generator 的同名方法结果一致；缺失能力时降级不抛异常 |
| 坐标 | 把建筑 root 平移/旋转后，字符列、溶解顺序、粒子目标仍与建筑一致（用 mock 几何对比） |
| 等价性 | Stage 5 四模式截图 + 27 calls / 752,402 三角形 + HUD 文本一致 |
| 生命周期 | 100 轮模式切换 + 演出；geometries/textures 不增长；`dispose()` 幂等 |
| 性能 | 同环境 5 秒采样；与 Stage 5 基线对比 draw calls / 三角形 / 帧时间；当前环境约 32 FPS 上限，不作为 60 FPS 判断 |
| 未运行 | Firefox / Safari / 真机 / Playwright 仍 NOT_RUN（见 `reports/AUDIT_VERIFICATION.md`） |

## 4. 风险与缓解

| 风险 | 缓解 |
|---|---|
| 坐标改动破坏已验收视觉 | 步骤 2 每模块单独提交、单独浏览器回归；默认值与当前完全一致；等价性锁先建立 |
| Adapter 变成“第二个 Generator” | 包装层只做重命名/补默认值/探测能力，禁止复制几何生成逻辑 |
| 全局阴影/材质所有权冲突 | 引用计数 + 单一写入方；沿用 `visibility-controller.js` 的布尔与模式 |
| 粒子/面积表内存随建筑数线性增长 | 全局预算 + 按需构建 + 低档降采样 + 明确释放顺序 |
| 第二栋建筑过早开发导致接口返工 | 步骤 4–5 只使用 mock 建筑验证接口；真实第二栋需单独授权 |
| 文档与代码漂移 | 每步更新对应报告与 `AGENTS.md` 状态；禁止把 PROPOSED 写成已实现 |

## 5. 授权边界

本计划本身**仅是设计**。下一步开发（步骤 0–5）需要用户明确批准；步骤 6 需要再次批准。未经批准，不开始编码、不安装依赖、不重写 Generator、不触碰冻结基线。

## 6. 交付判断

Stage 6 完成（本轮）的标准是：六份文档齐全、证据来自实际源码、设计明确区分 EXISTS / PROPOSED、迁移顺序可执行且可回滚。当前项目行为与 Stage 5 完全一致，不因本轮工作发生任何视觉或接口变化。
