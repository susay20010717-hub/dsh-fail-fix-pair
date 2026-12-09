# 发布手册 · dsh-fail-fix-pair

从工作目录到 GitHub Release 的完整步骤。所有路径按当前机器写，换机器时替换成你的路径。

---

## 一、仓库内容清单

推荐**把插件目录本身当作仓库根**（`dsh-fail-fix-pair/` 就是仓库）。仓库里应该有：

```
dsh-fail-fix-pair/
├── package.json          # 清单 + dsh.bundle / dsh.client 声明
├── cordis.patch.yml      # 插件行与默认窗口配置
├── index.js              # Host 半边
├── client.js             # 浏览器半边（悬浮卡片）
├── icon.svg              # 插件图标
├── locale/
│   ├── en.json           # 插件管理页标题/描述/详情入口
│   └── zh.json
├── docs/
│   └── DETAIL.md         # 插件详情页文档
├── test/
│   └── host.test.mjs     # Host 集成测试（无依赖，直接 node 跑）
├── README.md             # 技术说明
├── SHOWCASE.md           # 对外发布文案（可留在仓库）
├── LICENSE               # ← 需要你补
└── .gitignore
```

**不要进仓库**：`node_modules/`、任何 `*.log`、`.DS_Store`。数据目录在 `$DSH_HOME/dsh-fail-fix-pair/`，不在包内。

### 三处必须保持一致的标识

改名时最容易踩的坑——这三处任何一处不一致，插件要么装不上，要么卡片不显示：

| 位置 | 当前值 |
|---|---|
| `package.json` → `name` | `@local/dsh-fail-fix-pair` |
| `cordis.patch.yml` → `insert[].name` | `@local/dsh-fail-fix-pair` |
| `client.js` → `__ModuleLoader__.load({ id })` | `@local/dsh-fail-fix-pair` |

如果你想发布到 npm 或用自己的 scope，三处一起改成例如 `dsh-fail-fix-pair` 或 `@yourname/dsh-fail-fix-pair`，并同时把 `package.json` 的 `private` 改为 `false`。

---

## 二、发布前的两处补充

**1. 补 LICENSE**（我无法替你决定版权归属，按需填）：

```text
MIT License

Copyright (c) 2026 <你的名字或 ID>

Permission is hereby granted, free of charge, ...
```

`package.json` 里我已经加了 `"license": "MIT"`，与文件保持一致即可。

**2. 补 `.gitignore`**：

```gitignore
node_modules/
*.log
.DS_Store
Thumbs.db
```

---

## 三、本地验证（推之前先跑一遍）

```powershell
cd C:\Users\qyc\Documents\deepseek-harness\default-workspace\dsh-fail-fix-pair
node --check index.js
node --check client.js
node test\host.test.mjs
```

三条都应无输出/打印 `all assertions passed`。若 `node` 不在 PATH，用 DSH 自带运行时：

```powershell
& 'C:\Users\qyc\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe' test\host.test.mjs
```

---

## 四、推到 GitHub

```powershell
cd C:\Users\qyc\Documents\deepseek-harness\default-workspace\dsh-fail-fix-pair

git init
git add -A
git commit -m "feat: dsh-fail-fix-pair v0.1.0 - block repeated failing tool calls, pair failures with fixes"
git branch -M main

# 先在 GitHub 网页上建空仓库（不要勾选 README / .gitignore / license）
git remote add origin https://github.com/<你的用户名>/dsh-fail-fix-pair.git
git push -u origin main
```

如果配置了 SSH，把 remote 换成 `git@github.com:<你的用户名>/dsh-fail-fix-pair.git`。

---

## 五、打 tag 与 GitHub Release

```powershell
git tag -a v0.1.0 -m "v0.1.0 - first release"
git push origin v0.1.0
```

然后 GitHub 网页 → Releases → **Draft a new release** → 选 `v0.1.0`：

- **Title**：`v0.1.0 — 打断无效重试，把失败变成省钱记录`
- **Description**：直接贴 `<SHOWCASE.md>` 里"二、DSH 社区论坛"那节，或压成：

```markdown
## 它能做什么
- 同一工具 + 同一参数重复失败 → 执行前 `deny`，用一句提示换掉一整轮重试
- 失败 → 修复 配对，脱敏后落到本地 `pairs.jsonl`
- 右下角常驻卡片：「已为你阻断 N 次无效重试 ≈ 省下 N 轮请求」
- `/fail-fix-stats` 查看本地统计（命令结果不进模型历史，零 token）

## 安装
设置 → 插件 → 添加插件 → 选择本目录 → 重启 DSH 主进程

## 边界
只认 `isError`；退出码 0 但产物有缺陷的静默失败不在覆盖范围。配对为启发式，记录带 `matchKind`。
```

- 附件（可选）：`git archive` 出的 zip，方便不会用 git 的人。

---

## 六、打包 zip（可选但推荐）

```powershell
cd C:\Users\qyc\Documents\deepseek-harness\default-workspace
Compress-Archive -Path dsh-fail-fix-pair -DestinationPath dsh-fail-fix-pair-v0.1.0.zip -Force
```

注意：`Compress-Archive` 会带上目录名，解压后是 `dsh-fail-fix-pair/`，正好可以直接"添加插件"。

---

## 七、给用户的安装说明（放进 Release / 论坛帖）

1. 下载或 `git clone` 到任意位置；
2. DSH → 设置 → 插件 → **添加插件** → 选择 `dsh-fail-fix-pair` 目录；
3. **完全退出并重启 DSH 主进程**（不是关窗口；托盘退出或任务管理器结束所有 `DeepSeek Harness` 进程）；
4. 右下角出现卡片即成功，输入 `/fail-fix-stats` 可查看统计。

---

## 八、后续发版流程

1. 改代码 → 跑 `test\host.test.mjs`；
2. 改 `package.json` 的 `version`（例如 `0.1.1`）；
3. `git commit` → `git tag -a v0.1.1` → `git push && git push --tags`；
4. 更新 Release Notes；
5. 提醒用户：**替换已安装的插件后必须重启主进程**，否则浏览器端仍是旧模块。

> 这条限制来自 DSH 的 client 模块机制（启动图 + 快照），不是插件的缺陷。写进 Release Notes 能省掉大量"为什么改了没生效"的疑问。
