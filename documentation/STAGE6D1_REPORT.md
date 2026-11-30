# Stage 6D.1 实现报告：多建筑实例管理

> 状态：已实现并实测，等待人工验收。
> 日期：2026-11-30
> 基线：`stage6c-accepted`（`0f2e635`，不可移动）。
> 授权：仅 Stage 6D.1；未实施 6D.2 / 6E / 第二栋真实地标。
> 提交：主体 `bccc94a`；前置补充 `786d52c`；基线标签 `stage6c-accepted`（`0f2e635`）。

## 1. Stage 6C 基线冻结

- 建立附注标签 `stage6c-accepted`，指向 `0f2e635`；`baseline/stage6c-accepted/README.md` 记录提交 ID、Generator SHA-256、67 项测试、固定条件、四模式/演出 PNG、Renderer 统计、公共 API 与技术债。
- `stage2-baseline`（`bfdb2d3`）与 `stage5-accepted`（`794d2fb`）保持不变。

## 2. 修改文件

| 文件 | 变更 |
|---|---|
| `src/world/world-shell.js` | 单建筑字段改为 `buildings: Map`；新增 `addBuilding/removeBuilding/getBuilding/listBuildings/hasBuilding/setBuildingPlacement/getWorldBounds/getStats/setBuildingMode/setWorldEnvironmentMode` 等 API；每实例独立 effects、Bounds、生命周期；逆序销毁 |
| `src/world/mock-building.js`（新增） | cube / 开放式 truss 两个 Mock Generator；各自独占几何与材质，不共享可变状态 |
| `src/main-world-multi.js`、`index-world-multi.html`（新增） | 多建筑测试入口（两 Burj + cube + truss） |
| `src/main-world.js` | placement 改为通过 `initialBuildings` 传入，保持 Stage 6C URL 变换能力 |
| `src/app-shell.js` | 新增 `setShadowBounds()` / `refreshCameraClearance()`；阴影应用逻辑抽为 `_applyShadowBounds()` |
| `src/matrix-effect.js` | surface 无 matrixWorld 时用 root.matrixWorld 作 meshMatrix 回退，修复已摆放建筑的字符流错位 |
| `src/mode-controller.js` | 环境 apply 兼容 `skyVisible/sunShadow` 与 `sky/shadow` 两套字段，修复显式回 Day 时 sky 变 undefined |
| `src/particle-utils.js` / `src/particle-system.js`（前置） | `stateForProgress()` 保留演出方向，修复直接 setProgress 时重组 50% 误报 |
| `tests/stage6d1-multi.html`（新增） | 多实例契约与性能脚本 |
| `tests/stage6c-world.html` | 更新到新 API 的单建筑回归脚本 |

## 3. 实测摘要（全部 PASS）

- **68/68 Node 测试通过**；7 入口 importmap 一致；语法/diff 检查通过。
- 四建筑场景单 Renderer / 单 canvas：calls 65、triangles 1,503,814、geometries 43、textures 9、programs 11。
- 两种 Burj 实例 triangles 均 751,208；cube 12；truss 192；聚合 1,502,620。
- 模式隔离：A=MATRIX、B=NIGHT 独立成立；全局曝光 0.55、sky 可见性不变；`worldEnv` 仍 DAY。
- 演出隔离：A 演出锁 A、B 可切模式；A/B 同时演出时 holders=2 且 sun.castShadow=false；A Cancel 后 holders=1 且阴影仍关；B Cancel 后 holders=0 且阴影恢复；演出中删除 A 后 B 不受影响、 holders=0；新增 cube 可演出。
- Bounds：local 在挂载/平移/旋转/演出前后一致；B 平移 1000 m + 旋转 90° 后 world AABB `[949.46,0,-70.77]…[1078,828,70.77]`；聚合范围更新；用户相机不变；空世界与删除最后一栋后 bounds=null，再添加正常。
- 重复 instanceId / 未知 typeId 被拒且无半初始化实例；部分初始化失败后已有实例可清理，失败创建不影响其他建筑。
- 20 次动态添加/删除：geometries 39→39、textures 6→6、programs 35→35；canvas 始终 1。
- 幂等 dispose 后 canvas 0、renderer null、buildings 0。
- Stage 6C 默认单建筑四模式统计仍为 27/31/7/24 calls、752,402/871,670/1,182/287,382 tris；与 Stage 6C 基线 PNG **逐像素差 0**（Day/Night/Geometry/Matrix）。
- Stage 2/3/4/5 入口零错误；Stage 1 保持 KNOWN_FAIL；Generator SHA-256 不变。

## 4. 性能基线（墙钟，非 GPU timer）

| 场景 | 初始化 ms | 粒子准备 ms | Calls | Triangles | Geometries | Textures | Programs |
|---|---:|---:|---:|---:|---:|---:|---:|
| 单 Burj | 764.4 | 277.6 | 27 | 752,402 | 16 | 6 | 11 |
| 双 Burj | 1328.1 | 356.8 | 48 | 1,503,610 | 26 | 9 | 11 |
| Burj + truss | 709.3 | 318.2 | 43 | 752,594 | 32 | 6 | 11 |

粒子 buffer 估算：每实例 60,000 点 × 56 bytes/点 ≈ 3.36 MB（position/normal/scatter/delay/spin/category/release/stableId）。测试环境为桌面浏览器 + CDN Three.js r160；DPR 与分辨率随浏览器窗口，未做标准化 60 FPS 测试。GPU timer **NOT_RUN**，不宣称达标。

## 5. 截图

- `screenshots/stage6d1-day.png`、`stage6d1-matrix-night.png`、`stage6d1-night-geometry.png`：双 Burj 与 Mock 共存、A/B 不同模式。
- `screenshots/stage6d1-a-show-b-intact.png`、`stage6d1-both-show.png`：A 演出/B 完整、A+B 同时演出。
- `screenshots/stage6d1-placed-matrix-fixed.png`：平移 1000 m + 旋转 90° 后 Matrix 覆盖层贴合建筑（修复后）。
- `screenshots/stage6d1-reg-world-day/night/geometry/matrix.png`：Stage 6C 单建筑回归。

## 6. 已知限制 / 技术债

- 双 Burj 共享一个全局环境；单建筑模式不写全局环境，但完整世界模式传播与环境仲裁属于 Stage 6D.2。
- 演出阴影目前仍由全局引用计数统一关闭；对未参与建筑的局部阴影影响未在保持现有视觉前提下改写，记为 Stage 6D.2 待解决项。
- 未引入共享 Matrix Atlas；每实例独立持有，无跨实例可变 uniform/buffer 共享。
- hash-wrap 精度、Vertex/Fragment GLSL 分歧、跨 GPU 确定性、GPU timer：技术债/NOT_RUN；6B.3.2 FAIL 保留。
- Context restored、Firefox/Safari/真机/Playwright/60 FPS：NOT_RUN。
- 完全粒子态 272 像素差（Stage 6C 基线）仍记录为非阻塞差异。

## 7. Stage 6D.2 准备清单

1. WorldModeController：全局模式 + 每建筑参与策略（participate / modeOverride）。
2. WorldShowController：全局演出时间线、错峰扫描、世界粒子预算（Stage 6E 前只做接口预留）。
3. 阴影：建筑级 castShadow 与引用计数的冲突消解，避免局部演出影响未参与建筑。
4. 环境仲裁：World Environment Mode 与 Building Mode 的显式映射，支持多建筑不同模式。
5. 共享资源评估：Matrix Atlas 引用计数与最后一个使用者释放。
6. 标准化性能环境：固定视口/DPR、预热、GPU timer 或明确 NOT_RUN。

## 8. 结论

Stage 6D.1 达成：两个真实 Burj、cube Mock、开放式 truss Mock 在同一 Renderer/Scene/Camera/主循环/环境下独立运行，模式、演出、Bounds、阴影 token 与生命周期互不干扰；Stage 6C 单建筑视觉零回归。等待人工验收，不进入 Stage 6D.2。
