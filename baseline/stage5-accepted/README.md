# Stage 5 人工验收基线（指针说明）

本目录遵循 `AGENTS.md` 的基线约定：**不存放源码副本**，验收内容由不可移动的 git 标签承载。

| 项 | 值 |
|---|---|
| 标签名 | `stage5-accepted`（附注标签） |
| 指向提交 | 以 `git rev-parse stage5-accepted^{commit}` 为准；当前为修复后提交（键位冲突、Night 灯光淡出均已目视通过） |
| 标签说明 | Stage 5 accepted baseline after post-acceptance visual fixes (moved by explicit user authorization on 2026-11-29) |
| 包含内容 | Stage 1–5 全部入口、共享壳层、四模式/粒子/Matrix、24 项 Node 测试、CI 配置，以及 Stage 6 六份设计文档 |
| 基线性质 | 用户人工验收通过；Stage 7+ 通用引擎迁移的 diff / 回退基准 |

## 查看与比对

```powershell
git show stage5-accepted:src/main-stage5.js
git diff stage5-accepted -- src/matrix-effect.js
git diff stage5-accepted --stat
```

## 约束

- 标签一旦建立**不得移动、删除或覆盖**；不得用新实现替换该标签指向的内容。
- 本目录只保留本 README；不要把源码复制进来，也不要修改 `baseline/stage2-accepted/`。
- 若 Stage 7 迁移出现问题，以本标签为回退基准；回退后应重新运行 24 项 Node 测试与浏览器回归（Stage 5 Day 应为 27 draw calls / 752,402 三角形）。
