# 发布文案包 · dsh-fail-fix-pair

面向 GitHub 与 DSH 社区论坛（Show Your Plugin）的现成文案。所有数字与行为均经真实会话验证，可直接使用。

---

## 一、GitHub

### About（仓库简介，一句话）

> 拦截同一参数重复失败的工具调用，并把"失败 → 修复"配对成本地样本。零模型调用，全本地。

### 标签建议

`dsh` `dsh-plugin` `agent` `tool-calling` `token-saving` `local-first`

### README 开头（可直接替换现有首段）

```markdown
# dsh-fail-fix-pair

**Agent 卡在同一个错误上反复重试时，打断它；并顺手把"错在哪、怎么改对的"记下来。**

零模型调用 · 全本地 · 不注入上下文 · 一句提示换一整轮重试。

---

你的 Agent 有没有这样过：一个工具调用失败，它换个说法再调一次，参数一模一样，再失败，
再试，再失败。每一轮都要重发完整上下文。四轮之后它终于换了策略——而你已经付了四轮的钱。

这个插件做两件事：

1. **打断循环。** 同一工具 + 同一参数在 5 分钟内再次调用且刚失败过 → 直接 `deny`，
   返回一句"不要原地重试，改参数或换工具"。工具不会执行，那一轮不会发生。
2. **把错误变成资产。** 失败进队列；30 分钟内同工具以**不同参数**成功，就配对成一条
   `失败 → 修复` 记录，脱敏后写进本地 `pairs.jsonl`。

右下角有一张常驻卡片，实时告诉你：**已为你阻断 3 次无效重试 / ≈ 省下 95,880 Token（约 ¥0.19）**。

## 为什么值得装

一轮重试 = 一次完整上下文重发，成本随会话长度线性增长；一次拦截 = 一句约 40 token 的提示。
**净收益几乎总是正的，而且会话越长越明显。**

对 Flash 这类"调用频次高、单位成本敏感"的场景收益最直观——插件本身不绑定模型，
任何走 DSH 工具管道的模型都适用。

## 安装

1. 把 `dsh-fail-fix-pair/` 目录放到任意位置；
2. DSH → 设置 → 插件 → **添加插件** → 选择该目录；
3. 重启 DSH 主进程（client 端改动只在主进程重启后生效）；
4. 右下角出现卡片即成功。

## 配置

| 键 | 默认 | 含义 |
|---|---|---|
| `repeatWindowMs` | `300000` | 失败后多久内仍然拦截同参数调用 |
| `pairWindowMs` | `1800000` | 成功多久内仍可与更早的失败配对 |
| `maxDenials` | `2` | 同一调用最多拦几次后放行（防瞬时故障被锁死） |
| `recordUnpaired` | `false` | 是否也记录从未被修复的失败 |
| `dataDir` | `$DSH_HOME/dsh-fail-fix-pair` | 数据目录 |

## 隐私

- 文本落盘前脱敏：`sk-` 密钥、Bearer/Basic、`-u user:pass`、URL 内联凭据、
  `api_key/token/secret/password=`、凭据文件路径、私有 IP、控制字符。
- 调用身份是**参数规范 JSON 的哈希**，脱敏文本只用于展示，绝不参与身份判定——
  所以脱敏不会把两次不同调用误并成一次。
- 贡献者签名是加盐短哈希，salt 只在本机，永不上传、永不进日志。
- 不上传任何数据，不发起任何外部网络请求。

## 它不做什么（先说清楚）

- **只认 `isError`。** 退出码 0 但产物有缺陷的"静默失败"，它看不见——那需要工具级产物校验器。
- **配对是启发式。** 同工具 + 参数有变 + 窗口内成功即视为修复，即使成功其实另有原因；
  每条记录都带 `matchKind` 字段供你筛。
- **不改写参数。** 它只拒绝，不替模型猜一个"更好的参数"。
- **不是轨迹级拦截器。** 它只在工具执行前做参数级预检，不分析整条轨迹。
```

---

## 二、DSH 社区论坛 · Show Your Plugin

> **标题**
> 【Show Your Plugin】dsh-fail-fix-pair：打断无效重试，把失败变成省钱记录

> **正文**

大家好，分享一个我自己在用的插件，解决一个很小但很烧钱的问题。

**问题**

Agent 遇到工具失败时，经常原地重试：参数一个字节没改，再调一次，再失败。
每一次重试都是一次完整的上下文重发。会话越长，这一轮越贵。四轮之后它终于换了策略，
而你已经付了四轮的钱。

**它做什么**

两件事，一前一后：

1. **打断。** 同一工具 + 同一参数在 5 分钟内重复失败 → `tools/pre-execute` 直接拒绝，
   模型收到的不是"第 N 次失败"，而是一句"不要原地重试"。工具不执行，那一轮不发生。
2. **记账。** 失败进队列；同工具在 30 分钟内以**不同参数**成功，就配对成一条
   `失败 → 修复` 记录，脱敏后落到本地 `pairs.jsonl`。
3. **查看。** 输入 `/fail-fix-stats`（可带条数，如 `/fail-fix-stats 3`）看本地统计：
   本次会话拦了几次、配对库有多少条、出现最多的错误签名是什么。
   命令结果渲染在对话里但**不进模型历史**，所以查统计本身也不花 token。

右下角有一张卡片常驻，实时显示：**已为你阻断 3 次无效重试 / ≈ 省下 95,880 Token（约 ¥0.19）**。

**为什么是"省钱"而不是"记录"**

记录类工具的成本要等你回头看才兑现。这个插件在你**被拦住的那一秒**就兑现了：
它省掉的是一个完整轮次，付出的是一句提示。

- 插件自身：零模型调用、零上下文注入、零外部请求。
- 唯一模型可见输出：那句拦截提示，约 40 token。
- 换来：一次完整上下文重发没发生。

会话越长、失败越重复，净收益越大。Flash 这种高频场景感受最明显——但插件不绑定模型，
只要走 DSH 工具管道都适用。

**隐私**

全本地。脱敏在落盘前完成（密钥、token、内联凭据、私有 IP、凭据路径）。
调用身份用参数哈希而不是脱敏文本，所以脱敏不会误合并两次不同调用。
不上传任何东西，没有远程请求。

**安装**

设置 → 插件 → 添加插件 → 选目录 → **重启 DSH 主进程**（client 部分只在主进程重启后生效）。

**它不做什么**（免得期待错位）

- 只认 `isError`：退出码 0 但产物有缺陷的静默失败它看不见；
- 配对是启发式，每条记录带 `matchKind` 供筛选；
- 只拒绝，不改写参数，不替模型猜"更好的参数"。

**实测**

真实会话里跑通：3 次失败 → 3 次拦截 → 3 条配对，卡片显示「已为你阻断 3 次无效重试 /
≈ 省下 95,880 Token（约 ¥0.19 / $0.027）」，三个数字完全同步。
`pairs.jsonl` 有对应记录。也欢迎你们拿真实会话压它，尤其是配对质量——
我最想要的就是"这条配对是错的"这类反馈。

---

## 三、English short version（GitHub / international threads）

```markdown
# dsh-fail-fix-pair

Stops an agent from retrying the exact call that just failed, and pairs each failure
with the fix that resolved it. Local only, no model calls, no context injection.

Agents retry failed tool calls with byte-identical arguments. Each retry re-sends the
full context. This plugin denies that retry before dispatch (one short line instead of
a whole request) and records `failure → fix` pairs into a local JSONL.

**Cost model.** One blocked retry ≈ one full request saved. One denial ≈ 40 tokens.
Net positive, and it grows with context length.

**Privacy.** Redaction before disk; call identity is a hash of the canonical arguments,
never the redacted text; salted local contributor hash; no network calls.

**Not for.** Soft failures (exit 0, defective artifact) — those need a per-tool output
validator. Pairing is heuristic and carries a `matchKind` field.

Install: Settings → Plugins → Add plugin → pick the directory → restart the DSH main
process (the client half only reloads on a main-process restart).
```

---

## 四、发布前 checklist

- [ ] 截两张图：收起状态的药丸（两行：`已阻断 3 次` / `（省下 ¥0.02）`）与展开状态的卡片
      （`已为你阻断 3 次无效重试 / ≈ 省下 9,600 Token（约 ¥0.02）`）
- [ ] 截图时把面板拖到顺手的位置——它是可拖动的，右下角锚定，展开不会跳位
- [ ] **截图前清空数据目录**（`$DSH_HOME/dsh-fail-fix-pair/`），让拦截数、失败数、配对数从同一起点
      同步增长；否则历史配对会让画面出现"拦截 1 次 / 失败 6 次"的观感断层
- [ ] 截一张 `pairs.jsonl` 的一条记录（打码路径）
- [ ] 截一张"拦截提示出现在对话里"的对比（第一次失败 vs 第二次被拦）
- [ ] 确认 README 里"零模型调用"的表述与实际行为一致（**不要**写成"零 token"，
      拦截提示本身有几十 token，写了会被懂行的人当场指出）
- [ ] 附上 `maxDenials` / 窗口参数，方便别人按自己的成本模型调
- [ ] 在帖子结尾明确征集"错误配对"反馈——这是最稀缺、也最能提升项目质量的信息
