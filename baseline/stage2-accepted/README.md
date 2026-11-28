# Stage 2 冻结基线（只读）

本目录是 `AGENTS.md` 中提到的 `baseline/stage2-accepted/` 的入口说明。**这里不重复存放源码**：冻结版本的唯一权威副本是 git 标签 `stage2-baseline`。

## 版本指针

| 项 | 值 |
|---|---|
| git 标签 | `stage2-baseline`（附注标签） |
| 标签指向的提交 | `bfdb2d33a7d07ce0e40be0ac7c21ffe0bbe64ccb` |
| 提交说明 | `chore: import Stage 2 accepted baseline` |
| 状态 | 用户人工验收并冻结；此后未修改，永久只读 |

## 冻结版本的文件清单

在标签中可用以下命令列出：

```powershell
git ls-tree -r --name-only stage2-baseline
```

关键文件（标签内路径）：

- `index-stage2-test.html` — Stage 2 验收入口
- `src/main-stage2-test.js` — Stage 2 主程序
- `src/burj-generator-stage2-final.js` — Stage 2 建筑生成器
- `src/config.js` — 配置
- `src/burj-generator.js` / `src/main.js` — Stage 1 归档源码
- `AGENTS.md` / `API_CONTRACT.md` / `BASELINE_INFO.md` / `PROJECT_ARCHITECTURE.md` / `STAGE2_BASELINE_REPORT.md` — 当时的文档（现位于仓库根目录的 `documentation/`，且已记录后续热修复）

## 当前工作副本与基线的关系

当前工作树根目录中的同名文件是**可修改的工作副本**，包含 2026-11-28 Stage 2.1 热修复（提交 `ebdacc9`）及后续文案/健壮性修正。它们不是冻结基线。

取出冻结版本进行对比：

```powershell
git show stage2-baseline:src/burj-generator-stage2-final.js
git diff stage2-baseline -- src/burj-generator-stage2-final.js
```

## 约束

- 不得修改、删除、覆盖、格式化或重命名标签 `stage2-baseline` 指向的任何内容；不得用新实现替换冻结版本。
- 不得在该标签上提交新内容；新阶段在独立工作目录或新的提交中进行。
- 本 README 自身是说明文件，不属于冻结源码。
