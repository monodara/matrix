# Stage 4A 测试报告

> 日期：2026-11-28
> 环境：Windows + OpenCode 内置 Chromium，本地 HTTP（`serve_nocache.py`，端口 8081），画布 800×696，DPR 1。
> 原则：未运行的测试标记为 NOT_RUN；不为通过测试降低标准。

## 1. 自动化测试

命令：`node --test test/stage4a-utils.test.mjs`

| # | 测试 | 结果 |
|---|---|---|
| 1 | 稳定 ID 编解码往返与 9×10000 无碰撞 | PASS |
| 2 | Float32 会碰撞而 Uint32 不碰撞（接近 2^32 的相邻 ID） | PASS |
| 3 | allocateCounts 总数精确、最低配额、上限 | PASS |
| 4 | 最低配额超过总数时按比例压缩 | PASS |
| 5 | **REASSEMBLING + disintegrate → DISINTEGRATING, target=1** | PASS |
| 6 | 完整动作矩阵（4 状态 × 4 操作） | PASS |
| 7 | 端点状态结算（含 1e-6 容差） | PASS |

合计：**7/7 PASS，0 FAIL**。

## 2. 浏览器运行与控制台

| 检查 | 结果 |
|---|---|
| `index-stage4.html` 启动 | PASS：`__burjReady=true`，错误面板未显示，HUD 正常 |
| 粒子准备 | PASS：`ready=true`，`prepared=60000` |
| 控制台错误/警告 | PASS：无 error / warning |
| Shader 编译 | PASS：无 `THREE.WebGLProgram` 错误；program 正常 |
| 语法 `node --check` | PASS：4 个新增 JS 全部通过 |
| `git diff --check` | PASS |

## 3. 采样完整性

| 类别 | 数量（mid 档） | 坐标范围（x/y/z 近似） |
|---|---|---|
| tower | 29,020 | x −54..54, y 0..630, z −37.7..60 |
| spire | 4,844 | x −5.4..5.4, y 630..827.6, z −5.4..5.4 |
| podium | 4,263 | x −70.8..70.8, y 0..10.5, z −50.5..78 |
| glass | 11,608 | x −54.2..54.2, y 0.2..586.6, z −37.9..60.2 |
| podiumGlass | 4,063 | x −70.9..71, y 1.2..9.6, z −50.7..78.2 |
| louvre | 3,001 | x −54..54.1, y 61.4..630, z −37.6..60.1（含 `CROWN_LOUVRE=3`） |
| fin | 1,841 | x −86.9..72.4, y 0.3..629.8, z −42.5..95.1 |
| trim | 680 | x −54.1..54.1, y 3.4..617.8, z −37.8..60 |
| entrance | 680 | x −76.8..77, y 0..5.9, z −49..84.5 |

- 九类覆盖：**PASS**（全部 > 0，含此前遗漏的 `CROWN_LOUVRE=3` 与 `entrances`）。
- 无 NaN / Infinity：**PASS**（position / normal / aScatter 全量检查，异常数 0）。
- 稳定 ID 无碰撞：**PASS**（60,000 个 ID 全部唯一，类别与 ID 高 8 位一致，错配 0）。
- 同 seed 可复现：**PASS**（两次独立加载的位置哈希均为 `320531070`）。
- 真实表面来源：**PASS**（坐标范围与生成器实际几何一致；fin 异常值已修复）。

## 4. 演出与回归

| 检查 | 实测 | 结果 |
|---|---|---|
| `disintegrate()` 60×0.05s | `state=PARTICLES`, `progress≈1` | PASS |
| `reassemble()` 60×0.05s | `state=INTACT`, `progress≈0` | PASS |
| 扩散后绿色像素 | 19,391（贴合态 7,507） | PASS（可见且有变化） |
| 相机旋转后绿色像素 | 18,698 | PASS（粒子不随相机错误消失） |
| 10 次连续演出 | `err=null`，geometries 16→16，textures 6→6 | PASS（无持续资源增长） |
| 粒子回到目标 | p=0 时 `pos=aTarget` 由 Shader 公式保证；连续两次贴合态画面一致 | PASS（浮点容差 ≤ 1e-3 m） |
| 重复触发保护 | 相同状态调用返回 false，无重建 | PASS |
| Stage 2 入口回归 | `ready=true`，751,208/1,149,369/51,440，无 matrix/particles | PASS |
| Stage 3 入口回归 | `ready=true`，统计同上，`hasMatrix=true`，无 particles | PASS |
| 冻结 Generator | `git diff 18d60f2 -- src/burj-generator-stage2-final.js` 为空 | PASS |

## 5. 性能数据（三档实测）

| 档位 | 粒子数 | 采样耗时 | draw calls（Day→粒子） | triangles | geometries | textures |
|---|---|---|---|---|---|---|
| low | 20,000 | 176 ms | 27 → 28 | 752,402 | 16 → 17 | 6 → 6 |
| mid | 60,000 | 166 ms | 27 → 28 | 752,402 | 16 → 17 | 6 → 6 |
| high | 150,000 | 180 ms | 27 → 28 | 752,402 | 16 → 17 | 6 → 6 |

- 粒子数、点尺寸、散布范围可通过 `setOptions` / URL `?quality=` 配置。
- **标准化 FPS 测量：NOT_RUN**。浏览器 HUD 观察到约 30–32 FPS，但测试环境 rAF 与手动 render 混用，未做预热与固定视角的标准化记录，不作为验收数据。
- GPU buffer 体积按属性估算：约 56 B/粒子（position/normal/scatter 各 12 B，delay/spin/category/release 各 4 B，Uint32 ID 4 B）；mid 档约 3.4 MB，high 档约 8.4 MB。

## 6. 截图留档

| 文件 | 内容 |
|---|---|
| `screenshots/01-building-only.jpg` | 仅建筑（调试视图） |
| `screenshots/02-particles-on-surface.jpg` | 建筑 + 贴合表面粒子 |
| `screenshots/03-particles-scattered.jpg` | 扩散态粒子 |
| `screenshots/04-category-colors.jpg` | 分类着色调试 |
| `screenshots/05-facade-close.jpg` | 近距离幕墙粒子 |
| `screenshots/06-spire-crown.jpg` | 尖塔 / 塔冠粒子 |
| `screenshots/07-podium.jpg` | 裙楼粒子 |

截图工具在本次环境中可用，已实际保存。`03-particles-scattered.jpg` 显示粒子在中档下仍较集中，属于 4A 基础引擎表现，见实现报告“已知问题”。

## 7. 已知差异与未运行项

- 绝对零误差与无条件逐像素一致要求已按第二轮审查修正：位置容差 1e-3 m；视觉一致性允许 ≤ 0.5% 像素差异且最大色差 ≤ 16。
- 4A 不实现 Dissolve、Matrix 融合、阴影处理；相关测试 **NOT_RUN（不在本阶段范围）**。
- 粒子贴合态在 Day 亮天空下为绿色边缘点阵；暗背景（Matrix）下的视觉未在本阶段验证（**NOT_RUN**）。
- 百叶为面板平面近似，非真实叶片几何（已在计划标注）。

## 8. 结论

Stage 4A 的全部范围内测试均通过；粒子来自真实建筑表面、可复现、可回位、无资源泄漏，Stage 2/3 与冻结基线未受影响。**等待人工视觉验收；未经批准不得进入 4B。**
