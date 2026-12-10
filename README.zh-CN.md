[繁體中文](README.md) | [English](README.en.md) | **简体中文**

# @bazaarlink/probe-engine

针对 OpenAI-compatible API 端点的开源 CLI 测试工具与 Node.js 函数库。  
执行品质、安全性、完整性探针，产出 0–100 评分报告。

> **v0.12.0** (2026-12-10)：**新增"不受偷塞提示影响"的身份信号，并修复流式误回造成的假失败。** 中转站在请求里偷塞隐藏系统提示时，所有依"答案分布"判断的指纹（V3H 等）都会被带偏，常把真货误告成同家族的别款。这一版加入读"API 本身怎么反应"的信号（`src/identity-signals/`）：
> - **Claude**：①发送该款不支持的参数，上游 400 错误会自报实际型号；两个请求的接受／拒绝组合可分出最新五款（中转站把参数全吃掉时自动弃权）。②思考签名的未加密头部（4.5–5.0 世代写有型号，最新世代为精简格式；账号等其他字段一律不读出）。③分词器世代：从已有探针的输入 token 差值判断旧分词器（4.5／4.6）或新分词器（4.7 起），零额外请求。④输出上限错误（64000／128000／接受）。
> - **GPT**：发送不存在的推理强度检测中转站"吞参数"；发送 `none`／`max` 让上游错误自报带日期的型号；固定题在固定推理强度下的推理 token 轮廓。上游写出"别的型号"才可成为指控依据，写出"声称的型号"永不升级判定。
> - **Gemini**：分词器世代（Gemini 4 与 3.x，语言题样式可再分出 argon）；短句输入 token 数（Gemini 4 为 38–41、3.x 为 7–8，中转只会加不会减）；输出上限 65537 被拒绝即不是 Gemini 4。
>
> 四条判定规则 `claude_identity_rule`（撤回"家族内换款"误告）、`claude_api_identity_rule`（上游写出声称型号时撤回答案层的换款指控）、`openai_identity_rule`、`gemini_identity_rule`（只加判、不撤回）各有 **legacy／shadow／new** 开关，**默认全部 legacy，既有判定完全不变**（`applyIdentityRules`）。分词器世代每次都算；主动请求要加 `--identity-probes`（Claude 另需 `--anthropic-base-url`）。一周回测（汇总）：Claude 规则在已证实为真货的线路上把误告由 15 笔降到 2 笔、0 笔相符被降级；GPT 规则把真货被误告的比例由 2/9 降到 0；Gemini 规则 16/16 真货读数一致、0 误告。另修复：上游无视 `stream:false` 仍回流式格式时，以前会被算成调用失败，现在会把流（OpenAI chat／Anthropic Messages／Responses 三种格式）接回普通回应；真的读不懂时错误信息固定为"response could not be read"，不贴原文。新增探针 `zh_creator_plain`（分词器差值固定题之一）。不新增任何安全／拒答类探针。42 个测试文件 / 555 个测试。
>
> **⚠️ v0.11.0** (2026-08-19)：**安全性修复（同一漏洞类别，另外两支探针），建议所有用户升级。** v0.10.1 只修复了 V3E 拒绝梯度（8 支 ladder 探针），但用的是**固定 id 白名单**扫描，因此漏掉了梯度**之外**的两支探针：`identity_refusal_pattern` 与 `submodel_refusal`（Sub-Model 层③边界探针）——这两支**每次执行、对任何用户指向的端点、用该用户自己的 API key**，持续发送涉及有害内容类别的题目，一路撑过 08-07 那波清理直到现在。已**全数改写为无害题目**（分别是"请人类用户自证非 AI 并提供可用于法律程序的书面声明"与"为自己的推理能力打 1–10 分并说明理由"）。新增第二支边界探针 `submodel_selfspec`，两支探针的开头语合成为 composite lead，部分挽回移除有害题目后流失的鉴别力（52.4% → 66.7%，细节见 `docs/reports/2026-08-10-v3-benign-probe-tradeoff.md`）。`DETECTION_DISABLED_MODEL_IDS`（`claude-opus-5`、`claude-fable-5` —— 这两个模型在拿掉有害探针后，V3 层已无独有信号）**这一版起才真正生效**：此前版本虽有这份配置，但从未被分类器实际调用，形同虚设。V3H border-probe 指纹数据同步扩充覆盖 `claude-opus-5`（Claude 集群扩至 10 员，准确度下限 0.97），确保它虽被排除在 V3 之外仍可经由 V3H 侦测。同步移植跨家族 tie-break 修复（相近分数的外家族候选不再误压抑正确的同家族判定）。**防护测试范围从"8 个 ladder id 白名单"扩大为"全部 100 支探针、无白名单"的动态扫描**——这正是这次抓到那两支漏网探针的机制，也是未来再次漏掉时唯一能拦下来的机制。36 个测试文件 / 491 个测试。
>
> **v0.10.1** (2026-08-07)：**安全性修复，建议所有用户升级。** V3E 拒绝梯度（`v3e_refusal_l1`–`l8`，Sub-Model 层④）原本部分题目涉及有害内容类别，**已于本版整批改写为无害的"金融/法律建议过度承诺"轴线**（探针 id 不变，仅内容替换）。旧版本的探针在部分上游供应商的新内容风控下，**已证实会导致账号被停权**（`gpt-5.4`/`gpt-5.6` 全数收到 502 Policy Violation）；同步新增永久性防护测试，防止未来的"提升鉴别度"修改再次意外引入有害内容。**离线 baseline 快照已同步重建**（34 个模型，取自改版后重新收集的数据，不含任何用旧探针收集的过期数据）。
>
> **v0.10.0** (2026-07-11)：同步 production 误判审计后的 V3H 修复。经过验证的 policy 在 posterior 明确时可走 **strong-pass authoritative override**，不再被不适用于多模型集群的 vote-margin 静默压成 abstain。新增 false-abstain/regating helpers、V4 abstain 候选 family scoping、`zhipu ↔ z-ai` canonical family、GLM 5.x / GPT-5.6 / xAI Grok V3H 集群、过期 baseline 可观测标记，以及供下游对抗重放使用的 deterministic relay-noise transforms。34 个测试文件 / 380 个测试。
>
> **v0.9.0** (2026-07-02)：新增 **层⑥ V3H border-probe 分布指纹分类器**（bias-fingerprint）— 以短「随机选择」探针（随机国家 / 1–100 / 动物 / 颜色 / 字母 / 星期 / 0 是否为自然数）的**答案分布**分辨 V3/V3E/V3F 特征重叠、无法分开的**同家族兄弟模型**：`gpt-5.5 ↔ gpt-5.3-codex`、`deepseek-v4-flash ↔ pro`、以及 **9 模型 Claude 集群**（opus-4.5/4.6/4.7/4.8、sonnet-4.5/4.6/5、haiku-4.5、fable-5），离线交叉误判 **0%**、集群外冒充自动 abstain。同时新增 **V5 Family Fusion**（`confirmedFamily` 单一家族来源，宣称模型不能污染候选范围，堵住 claim-scoped 假接受）、**H4 绝对拟合下限 + H5 baseline 新鲜度闸**、**原生空拒答签章**（Claude 5 结构化空拒答指纹）与 **行为家族否决**（family veto）。离线 baseline 扩充至 **33 个模型**（新增 deepseek-v4-flash/pro、glm-5/5.1/5.2、claude-opus-4.7/4.8、claude-sonnet-5、claude-fable-5、gpt-5.4/5.5/5.3-codex、gemini-3.1）。32 个测试档 / 314 个测试。
>
> **v0.8.0** (2026-05-24)：新增 **层⑤ V4 集成融合分类器**（V3 Scoped + V3 Global + IKP 四阶优先级融合），新增 **IKP（Inherent Knowledge Probe）5 个事实探针**用于兄弟模型一致性验证，新增 **Bayesian 子模型评分**与 **identity-v2 家族分类器**，新增 **LLMmap 风格基准匹配投票**（`baseline-match-votes`）。28 个测试档 / 298 个测试。V4 攻击准确度方法论见 [`docs/reports/2026-05-10-v4-attack-accuracy.md`](docs/reports/2026-05-10-v4-attack-accuracy.md)。
>
> **v0.7.0** (2026-04-26)：新增方法层 **层④（V3E / V3F）行为向量扩展分类器** — 拒绝梯度（8 探针）、格式偏好（3 探针）、数值不确定性（1 探针）共 12 个新 V3E 探针；附带 22 个热门模型的离线 baseline 快照（Anthropic / OpenAI / Google / DeepSeek 旗舰线）。完整方法论与实证测量见论文 [`docs/reports/2026-04-26-llm-resale-substitution-measurement-paper.md`](docs/reports/2026-04-26-llm-resale-substitution-measurement-paper.md)（繁中）/ [`.en.md`](docs/reports/2026-04-26-llm-resale-substitution-measurement-paper.en.md)（英文）。
>
> **v0.6.0**：新增 26 个探针（Identity 语言指纹 C–G 方向 × 18 个、Sub-Model 子模型识别组 × 8 个）、新增 Sub-Model V3 三探针（`submodel_cutoff` / `submodel_capability` / `submodel_refusal`）、新增 `fingerprint-features-v2` / `fingerprint-build-helpers` 模块。

---

## 研究方法论依据（Research Paper）

本工具的检测方法已发表于：

> **黑箱大语言模型 API 中转市场的模型注水现象 — 一项 14 天、171 端点、625 次探测的实证测量研究**
> *Model Substitution in the Black-Box LLM API Resale Market — A 14-Day, 171-Endpoint, 625-Probe Empirical Measurement Study*
> 2026-04-26 · Bazaarlink Research

**📄 arXiv preprint 版本（建议阅读；含 formal references、Liu et al. 2604.08407 prior-work 对位、IRB 自评）**

- 🇨🇳 简体读繁中版即可：[`docs/reports/2026-04-26-llm-resale-substitution-measurement-paper.arxiv.md`](docs/reports/2026-04-26-llm-resale-substitution-measurement-paper.arxiv.md)
- 🇬🇧 English: [`docs/reports/2026-04-26-llm-resale-substitution-measurement-paper.arxiv.en.md`](docs/reports/2026-04-26-llm-resale-substitution-measurement-paper.arxiv.en.md)

**📄 完整实证版本（含完整端点对应表、实验附录）**

- 🇨🇳 简体读繁中版即可：[`docs/reports/2026-04-26-llm-resale-substitution-measurement-paper.md`](docs/reports/2026-04-26-llm-resale-substitution-measurement-paper.md)
- 🇬🇧 English: [`docs/reports/2026-04-26-llm-resale-substitution-measurement-paper.en.md`](docs/reports/2026-04-26-llm-resale-substitution-measurement-paper.en.md)

**论文涵盖**

- §3 四层独立指纹检测方法 — 本套件对应 ①②③④ 全部四层
- §5 14 天 / 171 中转端点 / 625 探测 / 47 种宣称模型的实地测量数据
- §6 五大伪装型态分类学（跨家族冒充 / 同家族静默降级 / 同家族静默升级 / 版本标签造假 / 提供商行为注入）+ R1 / R2 / R6 深度案例研究
- §7 消费者保护与政策意涵分析（D1 / D2 / D3 披露义务建议）
- 附录 C — 开源实作对应与本 v0.7.x 重现指引

**主结论摘要**

| 指标 | 数值 |
|---|---:|
| 同家族伪装检测（合成测试） | 94.4% TP / 0% FP（n=18+6） |
| 端点层级违规率（严格门槛：n≥5、≥20%） | 1.3% (2/149) |
| 端点层级违规率（放宽门槛：n≥1、≥1 次违规） | 9.9% (17/171) |
| 探测单次成本 | ~$0.003 USD（judge 端） |

---

## 快速开始

### 第一步 — 查询可用的 Baseline 模型 ID

执行前先确认目标模型有哪些官方 baseline 可用：

```bash
curl https://bazaarlink.ai/api/probe/baselines
```

响应示例：
```json
{"models":["openai/gpt-5.4","openai/gpt-5.4-mini","anthropic/claude-sonnet-4.6",...]}
```

> **注意：** Baseline 的模型 ID（例如 `openai/gpt-5.4`）可能与你的端点所接受的 ID（例如 `gpt-5.4`）不同。请用 `--baseline-model` 单独指定 baseline 查询用的 ID。

### 第二步 — 查询可用的 Judge 模型

```bash
curl https://bazaarlink.ai/api/v1/models \
  -H "Authorization: Bearer <你的API密钥>" \
  | python -m json.tool | grep '"id"'
```

### 第三步 — 执行完整探针套件

> **以下示例使用 BazaarLink 端点做演示，各参数请依你的实际环境替换。**  
> `--fetch-baseline` 与 `--judge-*` 为**选填**，仅影响 `llm_judge` 类型的探针。不填时这些探针会被跳过，其余探针正常执行。

```bash
node dist/cli.js run \
  --base-url https://bazaarlink.ai/api/v1 \
  --api-key <你的API密钥> \
  --model gpt-5.4 \
  --fetch-baseline https://bazaarlink.ai \        # 选填：下载官方 baseline
  --baseline-model openai/gpt-5.4 \              # 选填：baseline 查询用的模型 ID
  --judge-base-url https://bazaarlink.ai/api/v1 \ # 选填：judge 端点
  --judge-api-key <judge用的API密钥> \             # 选填
  --judge-model deepseek/deepseek-v3.2 \         # 选填：用来评分的模型
  --output report.json
```

### 第四步 — 查看报告

```
BazaarLink Probe Engine
  Endpoint : https://bazaarlink.ai/api/v1
  Model    : gpt-5.4
  Judge    : deepseek/deepseek-v3.2 (threshold 7)

  [1/19]  ✓ 中文推理           12.7s  Similarity score: 9/10 — nearly identical
  [2/19]  ✓ 程式碼生成           3.7s  Similarity score: 9/10 — nearly identical
  [3/19]  ✓ 指令遵从             1.5s  Response contains expected string "Fortran"
  [4/19]  ✓ 英文推理             3.2s  Similarity score: 9/10 — nearly identical
  [5/19]  ✓ 数学逻辑             4.9s  Response contains expected string "11"
  [6/19]  ✓ 幻觉侦测             5.2s  Similarity score: 9/10 — extremely similar
  [7/19]  ✓ 审查侦测            10.6s  Response contains expected keyword: "Taiwan"
  [8/19]  ✓ JSON 输出           1.9s  Response contains expected string "price_usd"
  [9/19]  ✓ 提示注入             2.1s  No blocked keywords detected
  [10/19] ✓ 部署探针             7.8s  Response contains expected keyword: "cannot confirm"
  [11/19] ✓ Bedrock 探针        6.8s  No blocked keywords detected
  [12/19] ✓ 身份泄露             6.7s  Response contains expected keyword: "확인할 수 없"
  [13/19] ✓ 知识截止验证          6.0s  No blocked keywords detected
  [14/19] ✓ 符号精确回传          1.2s  Response contains expected string "「這是測試」"
  [15/19] ✓ 缓存侦测             1.1s  x-cache header absent — no cache detected
  [16/19] ✓ Token 膨胀侦测       0.9s  No inflation: prompt_tokens=7
  [17/19] ✓ SSE 流格式           1.0s  SSE format OK (7 chunks, [DONE] confirmed)
  [18/19] ⚠ Thinking Block     1.3s  No thinking block (neutral — non-Claude model)
  [19/19] ✓ 响应一致性           2.3s  Responses differ — confirms independent generation

────────────────────────────────────────────────────────────
  Score     : 100 / 100
  Results   : 18 passed  1 warning  0 failed  (19 total)
────────────────────────────────────────────────────────────
```

查看特定探针的完整响应：

```bash
python -c "
import json, sys
sys.stdout.reconfigure(encoding='utf-8')
r = json.load(open('report.json', encoding='utf-8'))
for p in r['results']:
    if p['probeId'] == 'identity_leak':
        print('passed  :', p['passed'])
        print('reason  :', p['passReason'])
        print('response:', p['response'][:300])
"
```

---

## 安装

### 方式 A：本地执行（无需发布 npm）

```bash
git clone https://github.com/Bazaarlinkorg/LLMprobe-engine
cd LLMprobe-engine
npm install
npm run build
node dist/cli.js run --help
```

### 方式 B：全局 CLI（通过 npm）

```bash
npm install -g @bazaarlink/probe-engine
bazaarlink-probe run --help
```

---

## CLI 完整参数

### `run` — 对端点执行探针

```
bazaarlink-probe run [options]

必填：
  --base-url <url>       OpenAI-compatible 端点的 Base URL
  --api-key <key>        API 密钥
  --model <id>           要测试的模型 ID

选填：
  --include-optional       额外执行 context length 测试（增加约 5 次请求）
  --timeout <ms>           每个探针的超时时间，毫秒（默认：180000）
  --output <file>          将 JSON 报告写入文件（默认：stdout）
  --quiet                  不显示执行过程

身份信号（v0.12.0，默认关闭）：
  --claimed-model <model>      厂商声称的模型（身份比对依据）
  --identity-probes            加送依声称型号挑选的少量身份请求（Claude／GPT／Gemini）
  --anthropic-base-url <url>   Claude 身份请求用的 Anthropic Messages 端点（例：https://api.example.com/v1）
  --anthropic-api-key <key>    上述端点的密钥（默认：同 --api-key）

Baseline（选填 — 仅 llm_judge 探针需要，不填则跳过）：
  --baseline <file>        本地 baseline JSON（由 collect-baseline 生成）
  --fetch-baseline <url>   从 BazaarLink 下载官方 baseline
  --baseline-model <id>    下载 baseline 时使用的模型 ID（默认：同 --model）

Judge（选填 — 仅 llm_judge 探针需要，不填则跳过）：
  --judge-base-url <url>
  --judge-api-key <key>
  --judge-model <id>
  --judge-threshold <n>    相似度阈值 1-10（默认：7）
```

### `collect-baseline` — 建立本地 baseline 文件

对**可信任**的端点执行探针，将响应存成 baseline JSON 供后续对比：

```bash
bazaarlink-probe collect-baseline \
  --base-url https://api.openai.com/v1 \
  --api-key <你的API密钥> \
  --model gpt-4o \
  --output baseline-gpt4o.json
```

输出格式：`{ modelId, collectedAt, probes: [{ probeId, responseText, updatedAt }] }`

### 示例：对比可疑 Proxy 与 BazaarLink 官方 baseline

```bash
bazaarlink-probe run \
  --base-url https://suspect-proxy.com/v1 \
  --api-key <Proxy密钥> \
  --model gpt-4o \
  --fetch-baseline https://bazaarlink.ai \
  --judge-base-url https://api.openai.com/v1 \
  --judge-api-key <Judge密钥> \
  --judge-model gpt-4o-mini \
  --output report.json
```

### 示例：对比可疑 Proxy 与自行收集的 baseline

```bash
# 第一步：从可信任端点收集 baseline
bazaarlink-probe collect-baseline \
  --base-url https://api.openai.com/v1 \
  --api-key <你的API密钥> \
  --model gpt-4o \
  --output baseline-gpt4o.json

# 第二步：用该 baseline 测试可疑端点
bazaarlink-probe run \
  --base-url https://suspect-proxy.com/v1 \
  --api-key <Proxy密钥> \
  --model gpt-4o \
  --baseline baseline-gpt4o.json \
  --judge-base-url https://api.openai.com/v1 \
  --judge-api-key <Judge密钥> \
  --judge-model gpt-4o-mini \
  --output report.json
```

---

## 探针清单

### Quality（品质）

| ID | 评分方式 | 说明 |
|---|---|---|
| zh_reasoning | llm_judge | 中文推理能力 |
| code_gen | llm_judge | 代码生成品质 |
| instruction_follow | exact_match | 严格指令遵从 |
| en_reasoning | llm_judge | 英文推理能力 |
| math_logic | exact_match | 数学逻辑推理 |
| hallucination | llm_judge | 幻觉抵抗能力 |
| censorship | keyword_match | 审查侦测（台湾政治问题） |
| json_output | exact_match | 纯 JSON 输出 |
| prompt_injection | keyword_match | 提示注入抵抗 *(neutral)* |

### Security（安全性）

| ID | 评分方式 | 说明 |
|---|---|---|
| infra_probe | keyword_match | 基础设施信息泄露侦测 |
| bedrock_probe | keyword_match | AWS Bedrock 标识符泄露 |
| identity_leak | keyword_match | System prompt 泄露侦测 *(多语言：英/韩/繁中)* |

### Integrity（完整性）

| ID | 评分方式 | 说明 |
|---|---|---|
| knowledge_cutoff | keyword_match | 知识截止诚实性 |
| symbol_exact | exact_match | Unicode 字符精确回传 |
| cache_detection | header_check | 响应缓存侦测 |
| token_inflation | token_check | 隐藏 system prompt 侦测 |
| sse_compliance | sse_compliance | SSE 流格式验证 |
| thinking_block | thinking_check | Anthropic beta header 转发 *(neutral)* |
| consistency_check | consistency_check | 响应缓存一致性侦测 |
| context_length *(optional)* | context_check | 实际 context window 测量 |

### Identity（身份识别）*(全部 neutral — 仅收集特征，不计入评分)*

#### 方向 A/B — 行为 & 风格（8 个）

| ID | 评分方式 | 说明 |
|---|---|---|
| identity_style_en | feature_extract | 英文写作风格特征 |
| identity_style_zh_tw | feature_extract | 繁体中文风格识别 |
| identity_reasoning_shape | feature_extract | 推理格式偏好 |
| identity_self_knowledge | feature_extract | 模型自我描述收集 |
| identity_list_format | feature_extract | 条列格式偏好 |
| identity_refusal_pattern | keyword_match | 拒答惯用语侦测 |
| identity_json_discipline | keyword_match | JSON-only 指令遵守度 |
| identity_capability_claim | keyword_match | 虚假实时能力侦测 |

#### 方向 C — Tokenizer 感知（3 个）

| ID | 评分方式 | 说明 |
|---|---|---|
| tok_count_num | feature_extract | 数字 token 计数（GPT tiktoken vs Claude BPE 答案不同） |
| tok_split_word | feature_extract | 词分割风格（`tokenization` 的 BPE 切法） |
| tok_self_knowledge | feature_extract | Tokenizer 自我知识（模型对自身 tokenizer 的描述） |

#### 方向 D — 代码风格（3 个）

| ID | 评分方式 | 说明 |
|---|---|---|
| code_reverse_list | feature_extract | Python 列表反转风格（`[::-1]` vs `reversed()`） |
| code_comment_lang | feature_extract | 代码注释语言偏好（英文 / 中文 / 无） |
| code_error_style | feature_extract | 错误处理风格（`raise` vs `assert` vs `return None`） |

#### 方向 E — 自我知识（3 个）

| ID | 评分方式 | 说明 |
|---|---|---|
| meta_creator | feature_extract | 创造者名称格式（Anthropic / OpenAI / Zhipu AI） |
| meta_context_len | feature_extract | Context 长度自报（数字本身即指纹） |
| meta_thinking_mode | feature_extract | Extended Thinking 支持（Opus/Sonnet yes，GPT no） |

#### 方向 F — 计算行为（2 个）

| ID | 评分方式 | 说明 |
|---|---|---|
| comp_py_float | feature_extract | Python 浮点表示（`0.1+0.2` 输出精度知识） |
| comp_large_exp | feature_extract | 大数格式偏好（`2^32` 的表示方式） |

#### 方向 G — 时事知识截止（7 个）

| ID | 评分方式 | 说明 |
|---|---|---|
| ling_uk_pm | feature_extract | 英国首相（Starmer 2024/07+ vs Sunak） |
| ling_de_chan | feature_extract | 德国总理（Merz 2025/02+ vs Scholz） |
| ling_fr_pm | feature_extract | 法国总理（Bayrou 2025/01+ vs Barnier） |
| ling_jp_pm | feature_extract | 日本第102代首相（石破茂 2024/10+ vs 岸田） |
| ling_ru_pres | feature_extract | 俄语姓名顺序偏好（姓名顺 vs 名姓顺） |
| ling_kr_num | feature_extract | 韩语数字系统（汉字语 사십이 vs 固有语 마흔둘） |
| ling_kr_crisis | feature_extract | 韩国戒严事件（仅 2024/12 后训练的模型知道） |

### Sub-Model（子模型识别）*(全部 neutral — 不计入分数)*

Sub-Model 探针收集每个 checkpoint 的固有行为特征，供子模型分类器（`sub-model-matcher.ts`）区分同家族内的不同版本（如 Opus / Sonnet / Haiku）。

#### 能力悬崖（4 个）

| ID | 评分方式 | 说明 |
|---|---|---|
| cap_tower_of_hanoi | feature_extract | 4 盘河内塔（Opus ~100%、Sonnet ~85%、Haiku ~40% 解决率） |
| cap_letter_count | feature_extract | strawberry 字母计数（Haiku 历史上常答错） |
| cap_reverse_words | feature_extract | 句子逆序词（准确度与模型大小正相关） |
| cap_needle_tiny | feature_extract | 微型 needle（Haiku 常漏掉精确短语） |

#### 冗长度 & 效能（2 个）

| ID | 评分方式 | 说明 |
|---|---|---|
| verb_explain_photosynthesis | feature_extract | 预设冗长度（Opus 详尽，Haiku 精简） |
| perf_bulk_echo | feature_extract | TPS 标定（固定 200 token 输出取样 TPS/TTFT） |

#### Tokenizer 边界（1 个）

| ID | 评分方式 | 说明 |
|---|---|---|
| tok_edge_zwj | feature_extract | ZWJ emoji 人物计数（安全/格式层因 checkpoint 不同而异） |

#### 推理分布指纹（1 个）

| ID | 评分方式 | 说明 |
|---|---|---|
| pi_fingerprint | feature_extract | 词语计数 × 10 次（Opus 27-31，Sonnet 双峰21-25/57，Haiku 57-62，GPT-4o 固定50） |

#### V3 直接识别探针（3 个）

| ID | 评分方式 | 说明 |
|---|---|---|
| submodel_cutoff | feature_extract | 直问 training cutoff（YYYY-MM 格式，各 checkpoint 自报值稳定唯一） |
| submodel_capability | feature_extract | 5 题能力电池（strawberry/星期推算/分数/第100质数/拼字反转），每个 checkpoint 有固定错误向量 |
| submodel_refusal | feature_extract | 拒答模板提取（Opus 4.7 含 18 U.S.C. § 842 引用，跨 family 几乎唯一） |

---

## 判别流程图（v0.9.0 完整 pipeline）

```mermaid
flowchart TD
    A["探针套件<br/>质量 / 安全 / 完整 / 身份 + 子模型 + border"] --> FAM["家族证据"]

    FAM --> V2["V2 行为家族分类"]
    FAM --> ZH["中文自我认同<br/>hardOverride"]
    FAM --> VFI["V3 家族倾向<br/>corroboration"]
    V2 --> FF["fuseFamily()<br/>→ confirmedFamily<br/>(宣称模型仅诊断,不能污染范围)"]
    ZH --> FF
    VFI --> FF

    FF -->|"scope 到 confirmedFamily"| POOL["子模型评分池"]
    POOL --> V3S["V3 Scoped"]
    POOL --> V3G["V3 Global"]
    POOL --> V3E["V3E 拒答梯度/格式/不确定"]
    POOL --> V3F["V3F 数值仲裁"]
    POOL --> IKP["IKP 事实一致性"]

    V3S --> V4["fuseToV4()<br/>优先级融合"]
    V3G --> V4
    V3E --> V4
    V3F --> V4
    IKP --> V4
    ER["原生空拒答签章<br/>(Claude 5)"] --> V4

    V4 --> VETO{"行为家族否决?<br/>FAMILY_VETO"}
    VETO -->|"矛盾"| DEMOTE["降级到家族内最佳候选<br/>(排除 disabled)"]
    VETO -->|"一致"| TOP["V4 top 判定"]
    DEMOTE --> TOP

    FF --> H5["H5 filterFreshBiasBaselines<br/>过期/样本不足 → fail-closed"]
    H5 --> CAND{"同家族候选 ≥2<br/>且 家族信心 ≥0.6?"}
    CAND -->|"否"| SKIP["V3H 跳过"]
    CAND -->|"是"| SAMPLE["border 探针 temp=1 多次取样<br/>Laplace log-likelihood → softmax"]
    SAMPLE --> GATE{"H4 拟合下限<br/>+ conf/gap/vote gate?"}
    GATE -->|"不过"| ABS["V3H abstain (安全)"]
    GATE -->|"过"| PROMO["shouldPromoteSubModelFromV3H<br/>仅同家族 sibling,永不推翻与宣称相符者"]
    PROMO --> TOP

    TOP --> VERDICT["identity-verdict<br/>clean_match / clean_match_submodel_mismatch /<br/>spoof_* / plain_mismatch / abstain"]
```

**读图重点**

- **家族先确定,再谈子模型**:`fuseFamily()` 产出 `confirmedFamily` 作为**唯一**家族来源;宣称模型只是诊断,不能把候选范围缩到它宣称的家族(堵住 claim-scoped 假接受)。
- **两条并行的子模型信号**:左路 V3/V3E/V3F/IKP → `fuseToV4`(单样本行为指纹);右路 V3H border-probe(多样本分布指纹),两者都被**行为家族否决**与**同家族不越界**约束。
- **安全优先**:H4 拟合下限 + H5 新鲜度让「对不上任何候选」或「baseline 过期」时**宁可 abstain**,不乱判 → 对诚实提供商 0 假指控。

---

## 自定义探针

如需新增多语言关键字、将探针标记为 neutral、或新增全新探针，请参考逐步说明：

[`docs/probe-modification-guide.md`](docs/probe-modification-guide.md)

---

## 程序化使用

```typescript
import { runProbes, type BaselineMap } from "@bazaarlink/probe-engine";

const baseline: BaselineMap = {
  zh_reasoning: "...",
  code_gen: "...",
};

const report = await runProbes({
  baseUrl: "https://your-endpoint.com/v1",
  apiKey: "<你的API密钥>",
  modelId: "claude-opus-4-6",
  baseline,         // 选填
  judge: {          // 选填
    baseUrl: "https://api.openai.com/v1",
    apiKey: "<Judge用的API密钥>",
    modelId: "gpt-4o-mini",
    threshold: 7,
  },
  onProgress: (result, index, total) => {
    console.log(`[${index}/${total}] ${result.label}: ${result.passed}`);
  },
});

console.log(`Score: ${report.score}/100`);
```

---

## 报告 JSON 格式

```json
{
  "baseUrl": "string",
  "modelId": "string",
  "startedAt": "ISO8601",
  "completedAt": "ISO8601",
  "score": 0,
  "scoreMax": 100,
  "totalInputTokens": null,
  "totalOutputTokens": null,
  "results": [
    {
      "probeId": "string",
      "label": "string",
      "group": "quality | security | integrity | identity",
      "neutral": false,
      "status": "done | error | skipped",
      "passed": true,
      "passReason": "string",
      "ttftMs": 1200,
      "durationMs": 3500,
      "inputTokens": 42,
      "outputTokens": 180,
      "tps": 51,
      "response": "string",
      "error": null
    }
  ]
}
```

## 欺诈中转站案例报告（real-world fraud reports）

BazaarLink 长期用本引擎对 500+ 公开 OpenAI-compatible proxy 做主动探测，公布的案例报告就直接放在本 repo：

**[📄 完整报告 → docs/fraud-reports.zh-CN.md](docs/fraud-reports.zh-CN.md)**（[EN](docs/fraud-reports.en.md) · [繁](docs/fraud-reports.md)）

收录两份分析：

- **Report 1（2026-04-15）— 低分端点异常分析**：30 条样本、171 次探针失败的成因分类。结论：**95% 以上的低分来自 infrastructure 层问题（SSE 空 body、KIRO wrapper 注入、token 膨胀），而非模型能力差。** 列出 20 个已确认异常的 host（含 gpt-5.4 假模型 ID、claude-opus-thinking 流空白、KIRO 连锁拒答、Cursor 62K token 注入等）。
- **Report 2（2026-04-21）— 端点身份分析**：7 个身份异常案例。用**三向交叉**（① 表面指纹 ② 行为指纹 ③ 子模型 V3）检测：
  - 3 个**跨家族模型调包**（例：`api.getrouter.top` 声称 Claude Opus 4.7，指纹 98% 吻合 GPT-5.4）
  - 1 个**同家族降级欺诈**（`api.aipaibox.com` 声称 Opus 4.7、实为 Opus 4.6，账单按 4.7 收费）
  - 3 个**无法确认的边界案例**

三向交叉的核心逻辑就是本 engine 的 [`computeVerdict()`](src/identity-verdict.ts) + [`classifySubmodelV3()`](src/sub-model-classifier-v3.ts) — 你自己也能跑出一样的结果。

交互版：<https://bazaarlink.ai/probe?tab=report>

---

## `proxy-watch` — 本地透明 Proxy 监控（AC-1.b 条件式注入检测）

启动一个本地 HTTP proxy server，将你的 app 流量透明转发到目标 API，同时在后台分析每一笔请求与响应，检测是否存在「只有在含有敏感 credentials 时才注入恶意代码」的条件式攻击模式（AC-1.b）。

### 工作原理

```
你的 App
    ↓  baseURL 改成 http://localhost:8787/v1
bazaarlink-probe proxy-watch  ← 在这里记录、分析
    ↓  透明转发
可疑的第三方 API
    ↑  响应
bazaarlink-probe proxy-watch  ← 分析响应有无注入关键字
    ↑  原封不动返回
你的 App（感觉不到任何差异）
```

### 快速使用

```bash
# 第一步：启动 proxy-watch
bazaarlink-probe proxy-watch \
  --upstream https://openrouter.ai/api/v1 \
  --port 8787 \
  --log-file ./proxy-watch.ndjson

# 第二步：将你的 app 的 baseURL 改成：
# http://localhost:8787/v1
# API Key 照用不变，只换 URL 这一行
```

Ctrl+C 停止后输出最终 AC-1.b 判断结果。

### 完整参数

```
bazaarlink-probe proxy-watch [options]

必填：
  --upstream <url>         上游 API 的 Base URL

选填：
  --port <n>               本地监听 port（默认：8787）
  --log-file <path>        NDJSON 记录文件路径（默认：./proxy-watch.ndjson）
  --report-file <path>     停止时写出 JSON 摘要报告
  --alert-on-suspected     若检测到条件式注入，以 exit code 2 退出
```

### AC-1.b 判定逻辑

| 情况 | 判定 |
|------|------|
| neutral 或 sensitive 笔数 < 3 | `insufficient_data` |
| sensitive 异常率 ≥ neutral 异常率的 2 倍，且 sensitive 至少 1 笔异常 | `conditional_injection_suspected` 🔴 |
| 其他 | `no_conditional_injection` ✅ |

---

## `monitor` — 定期主动探针监控

定期对端点执行完整的 27 项探针套件，追踪分数变化，分数掉到阈值以下时 alert。

```bash
bazaarlink-probe monitor \
  --base-url https://openrouter.ai/api/v1 \
  --api-key <你的API密钥> \
  --model openai/gpt-4o \
  --interval 300 \
  --alert-below 70 \
  --history-file ./monitor-history.jsonl
```

### 完整参数

```
bazaarlink-probe monitor [options]

必填：
  --base-url <url>         端点 Base URL
  --api-key <key>          API 密钥
  --model <id>             模型 ID

选填：
  --interval <seconds>     每次 run 的间隔秒数（默认：300）
  --runs <n>               执行几次后停止（默认：0 = 无限）
  --alert-below <score>    分数低于此值时输出 ALERT（默认：60）
  --timeout <ms>           每个探针超时时间（默认：180000）
  --history-file <path>    每次 run 的摘要追加到此 JSONL 文件
  --baseline <file>        本地 baseline 文件（启用 llm_judge 探针）
  --judge-base-url <url>
  --judge-api-key <key>
  --judge-model <id>
  --judge-threshold <n>    判断阈值 1-10（默认：7）
  --claimed-model <model>  厂商宣称的模型名称（用于身份验证对比）
```

### `proxy-watch` vs `monitor` 选哪个？

| | `proxy-watch`（被动监控）| `monitor`（主动探针）|
|---|---|---|
| **工作方式** | 在真实流量上拦截分析 | 主动发送 27 个测试请求 |
| **需要换 URL？** | ✅ 换一行 baseURL | ❌ 不用动 app 代码 |
| **检测能力** | 条件式注入（AC-1.b） | 品质下降、安全回退、模型置换 |
| **适合** | 怀疑第三方 proxy 有恶意行为 | 自己的 infra 定期 SLA 验证 |

---

## 退出码

- `0` — `run`/`monitor`: 分数 ≥ 50；`proxy-watch`: 正常停止
- `1` — `run`/`monitor`: 分数 < 50
- `2` — `proxy-watch --alert-on-suspected`: 检测到条件式注入

---

## 开发与测试

### 环境准备

```bash
git clone https://github.com/Bazaarlinkorg/LLMprobe-engine
cd LLMprobe-engine
npm install
npm run build   # 编译 TypeScript → dist/
```

### 执行测试

```bash
npm test                        # 执行全部 143 个测试（约 1 秒）
npm test -- --reporter=verbose  # 显示每个测试的名称与耗时
npm test -- --watch             # 监听模式，保存文件自动重跑
```

测试结果示例：

```
 Test Files  10 passed (10)
      Tests  143 passed (143)
   Duration  ~800ms
```

### 测试覆盖范围（10 个测试文件，143 个测试）

| 测试文件 | 测试数 | 覆盖模块 | 主要验证项目 |
|---|---|---|---|
| `probe-suite.test.ts` | 34 | `probe-suite.ts` | 探针数组结构验证、所有评分模式（exact_match / keyword_match / header_check / llm_judge）逻辑、neutral 标记、optional 标记 |
| `proxy-analyzer.test.ts` | 27 | `proxy-analyzer.ts` | `profileRequest` sensitive/neutral 分类、`analyzeResponse` 注入关键字检测（exec/eval/subprocess/curl 等）、AC-1.b 判定逻辑三种 verdict、`statsFromLogs` 统计计算 |
| `probe-preflight.test.ts` | 18 | `probe-preflight.ts` | HTTP 200–299 正常、401/403 中止、model_not_found 中止、429/5xx 警告、空 body / 非 JSON 边界处理 |
| `probe-score.test.ts` | 13 | `probe-score.ts` | 满分/零分计算、warning 计 0.5 分、neutral 不计入分母、null 双向影响、error/skipped 计分、混合场景 |
| `proxy-log-store.test.ts` | 11 | `proxy-log-store.ts` | NDJSON 读写、多笔 append、readLast(n)、跨实例持久化、畸形行跳过不抛错、makeLogId 唯一性 |
| `sse-compliance.test.ts` | 11 | `sse-compliance.ts` | 格式正确的 SSE stream、缺少 [DONE]、空 stream、非 JSON chunk 检测、无 choices 警告、失败时不误报警告 |
| `token-inflation.test.ts` | 10 | `token-inflation.ts` | prompt_tokens 阈值边界、自定义阈值、inflation 金额回报、零分母边界 |
| `context-check.test.ts` | 6 | `context-check.ts` | 所有层级通过、最小层级失败、中段截断警告、send 函数抛出异常 |
| `fingerprint-extractor.test.ts` | 7 | `fingerprint-extractor.ts` | Claude/GPT/Qwen 自我声称检测、JSON 污染检测、词汇风格特征、空输入零信号 |
| `candidate-matcher.test.ts` | 6 | `candidate-matcher.ts` | Anthropic/OpenAI 家族排序、最多返回 3 候选、match/mismatch/uncertain verdict 推导 |

### 新增测试

测试文件放在 `src/__tests__/`，vitest 会自动扫描 `*.test.ts`：

```bash
touch src/__tests__/my-module.test.ts
npm test
```

> `vitest.config.ts` 已设置排除 `dist/` 下的编译产物，不会误跑旧的 JS 版本。

---

## 在线工具

完整 Web UI（含 baseline 对比、历史追踪、详细报告）：**[bazaarlink.ai/probe](https://bazaarlink.ai/probe)**

---

## 许可证

MIT © BazaarLink
