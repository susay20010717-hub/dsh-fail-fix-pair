# 功能地图 · dsh-fail-fix-pair

一份面向使用者的中文功能说明。技术细节见 [README](../README.md)，插件详情页见 [DETAIL](DETAIL.md)。

## 一句话定位

> 在工具执行前**拦住"原地重试"**，在执行后**把"失败 → 修复"配对存档**，并把省下的 token 与钱**显示在悬浮卡片上**。全程不调用模型。

它不是通用错误记录器，而是**参数级的重复失败拦截器 + 失败修复配对器**。三件事各有明确边界、互不依赖：拦截坏了不影响记账，记账坏了不影响拦截。

## 一次请求的完整路径

```
read(_probe_missing_c.txt) 失败
  └─ tools/result 观察到 isError
       ├─ 记录 failure：脱敏消息 → 签名 "read::cannot read ... not found"
       ├─ 压入该 agent 的 pending 队列
       └─ 写入 recent[key]，key = sha256(规范化参数) 的前 16 位

read(_probe_missing_c.txt) 再次调用
  └─ tools/pre-execute 命中 recent[key]（窗口内、拦截次数未超上限）
       ├─ 返回 deny + 一句提示，工具不执行
       ├─ 打上 info.code = FAIL_FIX_REPEAT（供下一层排除）
       └─ 节省 += 实测上下文 − 40 token，写入 savings.json

read(cordis.patch.yml) 成功
  └─ tools/result 成功分支
       ├─ 清除该 key 的拦截状态
       └─ 找到同工具、参数不同、窗口内的 pending → 配对
            └─ 追加一条 pairs.jsonl（failedArgs / fixArgs / elapsedMs / matchKind）
```

## 四层职责

| 层 | 触发点 | 做什么 | 自身失败时 |
|---|---|---|---|
| ① 拦截 | `tools/pre-execute` | 同参数重复失败 → `deny` + 短提示 | 一律放行，绝不阻塞会话 |
| ② 记账 | `tools/result` | 失败入队、成功配对、脱敏落盘 | 异常被吞，不影响工具结果 |
| ③ 计量 | 拦截瞬间 | 三级回退测上下文：`tokenMeter` → 字符估算 → 配置默认值 | 测不到就用 8000 兜底 |
| ④ 展示 | 浏览器 + 命令 | 悬浮卡片（被动）+ `/fail-fix-stats`（主动） | 取不到数据时显示"离线"，卡片仍在 |

### 上下文测量的三级回退

1. `ctx.tokenMeter.measure(session).totalTokens` —— DSH 默认挂载，同步返回"下一次请求会重发多少 token"（含工具 schema），最权威；
2. `session.deriveMessages()` 逐块字符估算 —— 中文 1 字 ≈ 1.5 token，英文 1 词 ≈ 1.3 token；
3. `fallbackContextTokens`（默认 8000）。

`measure()` 每次会遍历整个 surface，因此按 agent 做了 1 秒缓存。

## 四个产出物

1. **悬浮卡片**（`shell.overlay`，右下角，3 秒轮询）
   两行价值横幅 + 计数 + 最近工具 + 记录位置 + 免责声明，可收起成小药丸。
2. **`/fail-fix-stats [N]`**
   本次会话拦截/失败数、配对库总量、节省估算、Top N 错误签名。命令结果渲染在对话里但**不进模型历史**，所以查统计不花 token。
3. **`pairs.jsonl`**
   配对记录，含脱敏后的失败参数与修复参数。默认只写"修好了"的，`recordUnpaired` 才写没修好的。
4. **贡献者签名**
   `c-` + salt 加盐短哈希；salt 只在本机，永不上传、永不进日志。

## 状态与口径

| 计数器 | 口径 | 来源 |
|---|---|---|
| 已为你阻断 N 次 | 累计 | `savings.json` |
| 已观察失败 | 累计，**且不低于配对数** | `savings.json`；启动时用日志配对数为下界兜底 |
| 已配对修复 | 累计 | `pairs.jsonl` 行数 + 本次会话 |
| 节省 token / 金额 | 累计 | `savings.json` |

三者统一为累计口径，因此不会出现"修复数大于失败数"。

## 配置

按用途分三组，共 11 项：

- **节奏**：`repeatWindowMs`（5 分钟）、`pairWindowMs`（30 分钟）、`maxDenials`（2 次）
- **容量与脱敏**：`maxPending`（200）、`maxText`（500）、`recordUnpaired`（false）、`dataDir`
- **计价**：`cnyPerMillionTokens`（2）、`usdPerMillionTokens`（0.28）、`denialTokenCost`（40）、`fallbackContextTokens`（8000）

## 数据文件

默认位于 `$DSH_HOME/dsh-fail-fix-pair/`：

| 文件 | 内容 |
|---|---|
| `pairs.jsonl` | 配对记录，一行一条 JSON |
| `savings.json` | 累计总量（拦截数、节省 token、失败数） |
| `identity.json` | 贡献者签名与首次见到的时间 |
| `salt` | 本地随机盐，用于加盐哈希 |

## 节省估算的原理

### 单次节省

```
单次节省 = max(0, min(上下文, maxContextTokens) − denialTokenCost)
金额     = 累计节省 token × 单价 / 1e6
```

- `denialTokenCost`（默认 40）：拦截提示自身要写进对话，必须扣掉；
- `maxContextTokens`（默认 32000）：上限，防止超长会话把单次估算放大到几十万 token；
- 单价默认 ¥2/百万、$0.28/百万，都可配。

以默认值为例：`(32000 − 40) × 3 次 = 95,880 token`，即 `95,880 × 2 / 1e6 = ¥0.19`。

上下文本身按上一节的三级回退获取：`ctx.tokenMeter.measure(session).totalTokens` → 字符估算 → `fallbackContextTokens`。

### 核心假设

> **一次拦截 ≈ 少一次完整上下文请求。**

依据：不打断时，模型拿到失败结果后会带着它进入下一轮再试一次，那一轮是完整的上下文重发；打断后提示直接要求"别原样重试、换参数或换工具"，模型通常不再重复同一轮。

### 这个假设在哪里会偏

| 偏差来源 | 方向 | 说明 |
|---|---|---|
| 被拦调用所在的请求 | 高估 | 请求已经发出，拦的是执行而非请求 |
| 40 token 提示留在上下文 | 高估 | 它会被后续每轮重发，净节省略小于显示值 |
| `maxContextTokens` 上限 | 低估 | 超长会话的真实节省被截断 |
| `tokenMeter` 的模型化估算 | 不确定 | 仅当内部 baseline 源自 provider usage 时才是实测 |

所以卡片底部标注「基于上下文长度与 API 单价保守估算」——它描述的是这个数字的**性质**：方向可靠、量级合理，但不是账单。

## 边界（先说清楚）

- 只认 `isError`。**退出码 0 但产物有缺陷的静默失败看不见**——那需要工具级产物校验器，是另一个量级的工作。
- 配对是启发式：同工具 + 参数有变 + 窗口内成功即视为修复，因此每条记录都带 `matchKind` 供筛选。
- 只拒绝，不改写参数，不替模型猜"更好的参数"。
- 节省是**净收益估算**，不是账单：一次拦截按"被避免的那一次请求"计，而拦截提示本身会留在上下文中随后的请求重复计入。

## 诊断信息

`/stats` 中的 `clientReports` 与 `/dsh-fail-fix-pair/ping` 是诊断脚手架，用于确认浏览器半边是否成功加载、注册与渲染。它们只在本机回环地址上工作，无需配置，可忽略。
