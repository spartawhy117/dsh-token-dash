# 自定义 API 余额自动接入（DSH 自定义 Provider → Sub2API）

> 状态：已实施<br>
> 完成时间：2026-12-15<br>
> 关联逻辑根：dsh-token-dash（index.js / src/adapters.js / src/quota-sources.js / src/store.js / src/core.js）<br>
> 关联资料：[design.md](../../design.md)（§第三方接入与扩展边界）、[feature_third_party_provider_pricing.md](../archived/feature_third_party_provider_pricing.md)（BND-12 不读 baseURL）、[feature_ollama_subscription.md](../archived/feature_ollama_subscription.md)（余额快照形态）

## 一、最终需求与范围

| ID | 最终处置 | 需求 / 边界 | 最终结论 |
|---|---|---|---|
| REQ-01 | 完成 | 复用 DSH 配置 | 2.7.0 支持 `llm-pi-ai` 的 `providers` 字典，2.7.1 补齐 `llm-pi-ai/provider` 独立行 |
| REQ-02 / REQ-07 | 完成 | 只解析有效 USD 余额 | 按 `balance`、`quota.remaining`、`remaining` 取值，负数、失效或非 USD 时隐藏 |
| REQ-03 / REQ-04 | 完成 | 复用 API 卡 | 官方源继续独立取数，余额币种与本地计价币种分开 |
| REQ-05 / REQ-06 | 完成 | 失败退避 | 保持本地用量与费用口径 |

## 二、最终实现

### 3.0 最终改动总览

| ID | 类型 | 文件 | 开发改动说明 |
|---|---|---|---|
| CHG-01 | 新增 | src/custom-balance.js | usageUrl / parseSub2ApiBalance / isSub2ApiShape / deriveKeyRef 纯函数 |
| CHG-02 | 修改 | src/adapters.js | discoverCustomRoutes / readCustomBalances / 负缓存 / 合并；readProviders 增加第二阶段 |
| CHG-03 | 修改 | index.js | 传入自定义余额缓存；刷新/设置变化时失效；日志与 slow 归因 |
| CHG-04 | 测试 | test/unit/custom-balance.test.mjs、test/unit/adapters.test.mjs | URL/签名/三 mode/负缓存/官方跳过/无凭据/非 USD |
| CHG-05 | 测试 | scripts/e2e.mjs | 适配 API 鉴权和 DSH 0.3 工作区，自定义路由由单测与桌面实测覆盖 |
| CHG-06 | 文档 | README.md / docs/design.md | 更新第三方接入边界、零配置说明、隐私与限制 |
| CHG-07 | 修改 | client.js | balanceText 余额金额改用 balance.currency ?? provider.currency（一行，已确认；不改布局） |
| Issue #1 | 修复 | src/adapters.js、test/unit/adapters.test.mjs | readCustomProfiles 按生效目录定位配置，覆盖独立行、同名覆盖、ID 冲突和非活跃路由 |

### 2.1 最终结构

**现状（自定义 provider 只有本地记账）**

~~~mermaid
sequenceDiagram
  participant DSH as DSH 宿主
  participant TD as token-dash Host
  participant SRC as 固定 9 家源
  participant UI as 看板

  DSH->>TD: session/event（provider=acme-gateway）
  TD->>TD: ingest → daily.json
  TD->>SRC: readProviders()
  SRC-->>TD: 官方余额/窗口（不含 acme-gateway）
  TD->>TD: buildSummary()
  TD-->>UI: acme-gateway 卡（仅本地 Tokens/费用）
~~~

~~~mermaid
flowchart TD
  A["provider 事件 / 已配置路由"] --> B{"是官方 9 家？"}
  B -->|是| C["固定源查询余额/窗口"]
  B -->|否| D["按模型名本地计价"]
  C --> E["provider 卡"]
  D --> E
  E --> F["无余额位（—）"]
~~~

**目标（零配置读取自定义 provider 的 Sub2API 余额）**

~~~mermaid
sequenceDiagram
  participant TD as token-dash Host
  participant SET as DSH settings
  participant LLM as DSH llm
  participant CR as DSH credentials
  participant S2 as 自定义 Provider / Sub2API

  TD->>LLM: listProviders()
  LLM-->>TD: 活跃路由（id/name）
  TD->>LLM: listConfigurableProviders()（可用时）
  LLM-->>TD: 生效路由的 settingsNs / settingsPath
  TD->>SET: describe({redactSecrets:true})
  SET-->>TD: 字典或独立行（baseURL/apiKeyEnv）
  TD->>CR: resolve(apiKeyEnv 或派生名)
  CR-->>TD: Key
  TD->>S2: GET {baseURL}/v1/usage（Bearer）
  S2-->>TD: {mode, remaining/quota/balance, unit}
  TD->>TD: parse → balance 快照 + 缓存
  TD-->>TD: buildSummary() 合并同 id
  Note over TD: 现有 provider 卡显示余额；不新增表
~~~

~~~mermaid
flowchart TD
  A["活跃自定义路由"] --> B{"官方/别名？"}
  B -->|是| X["跳过，走固定源"]
  B -->|否| C{"settings 可读？"}
  C -->|否| X2["跳过（日志一次）"]
  C -->|是| D{"profile 有 baseURL 且 Key 可取？"}
  D -->|否| X3["跳过（不显示错误）"]
  D -->|是| E["GET {base}/v1/usage"]
  E --> F{"200 + Sub2API 签名？"}
  F -->|否| G["负缓存 24h / 按错误退避"]
  F -->|是| H["解析余额"]
  H --> I{"amount 有效？"}
  I -->|否| G
  I -->|是| J["balance 快照"]
  J --> K["按 id 合并进 provider 卡"]
~~~

读法：目标链路只增加“发现 → 探测 → 解析 → 合并”一段；本地 ingest / buildSummary 的用量口径不变。P1/P2/P3 无新分支：P3 API 卡始终消费 provider.balance，P1/P2 只在自定义 provider 成为当前 provider 时显示；showBalance 默认 true。

### 2.3 关键陷阱

- 同一 ID 的地址和凭据引用必须来自同一生效配置。旧宿主没有目录方法时沿用字典读取。
- 成功缓存 60 秒，鉴权失败 1 小时，不支持 24 小时，瞬时错误 5 分钟。地址或凭据引用变更时失效，缓存只在内存中。

## 三、不改动 / 边界

只经宿主服务读取配置和解析凭据，禁止重定向，不记录密钥。沿用现有布局与设置。P1/P2 受当前路由和 `showBalance` 控制，P3 API 卡独立显示。远端用量、请求明细和订阅窗口不在范围内。

## 四、最终验收

| 项 | 来源 | 环境与方式 | 结果 |
|---|---|---|---|
| 字典路由 | REQ-01 | 2.7.0 临时 profile | `/v1/usage` 和摘要均返回 200，P3 显示 USD 余额 |
| 独立路由 | Issue #1 | 桌面实测 | 非缓存查询成功，界面显示余额，随后确认正式版启动 |
| 发布 | 2.7.1 | 单测与 E2E | 247/247，UI 通过，自动真实采样未开启 |
| 分发 | `798f319` | release `49345561089` / publish `49345561061` | GitHub 正文和附件核验通过，npm latest 为 2.7.1 |

## 六、诊断锚点

查看 `[TD:adapter.balance]` 的 `provider`、`cached`、`errorKind` 和 `httpStatus`。当前路由有用量却没有探测记录时，先核对目录映射。

## 九、Issue 记录（已压缩）

### Issue #1 [已修复] 2026-12-15 独立注册的第三方 API 缺少余额

> 关闭口径：用户反馈｜Token Dash｜2026-12-15 桌面端实测通过｜TAPD 不适用

**根因**：2.7.0 只枚举字典。首个补丁又要求设置表单含固定字段 `provider`，宿主只投影可变字段。

```text
活跃路由 → 生效目录 → settingsNs 定位设置
  ├─ settingsPath 为 providers/<同 ID> → 读取字典项
  └─ settingsPath 为空 → 读取独立行，显式 ID 冲突时跳过
有效配置 → 复用余额查询 → 摘要和卡片
```

**处理**：`src/adapters.js` 的 `readCustomProfiles` 采用目录 ID，保留活跃过滤和已有解析规则。`2.7.1-local.2` 首次实测得到 `ok=true`、`cached=false`、`mode=unrestricted`。
CL：N/A（git 仓，commit 99a7c68）

**遗留**：无

### Issue #2 [已修复] 2026-12-31 本机删除自定义供应商后，看板仍展示其今日消耗与余额

**根因**：`buildSummary` 的 `providerMap` 同时由本轮快照与 `daily.json` 历史桶构成；删除自定义路由只让快照和自定义余额探测消失，历史桶仍调用 `providerEmpty` 建卡。

```text
【第 1 步】llm-pi-ai 独立行 / providers 字典接入 toto；记账写入 daily.json 的 toto 桶
【第 2 步：★问题根源】buildSummary 遍历历史 days 的 providers 桶 → providerMap 为只存在于账本的 toto 建卡
【第 3 步】readActiveProviders / discoverCustomRoutes 不再列出已删 toto → 快照与 custom:toto 清空，但历史桶仍在 → providers[] 仍含 toto，今日 ¥0.00、余额 —
【对比】prefs.billingModes[toto] === hide 时 isHidden 会过滤；配置删除没有自动隐藏路径
【修复】registry 附本轮活跃自定义 provider id 集合；buildSummary / buildUsage 对非内置 provider 做存在性门卫，历史行不再独自撑卡
```

**处理**：`src/adapters.js · discoverAccounts` 增加冻结 `activeIds`（旧宿主为 null）；`src/core.js · isVisibleProvider` 在 `buildSummary` 与 `buildUsage` 统一门卫，`index.js` 沿用同一 registry；`daily.json` 历史桶不删、不迁移。
CL：未提交（本地修复；`2.9.1-local.1` 已打包）

**遗留**：旧宿主缺 `llm.listProviders` 时降级保持现状；`tencent` 这类无快照的活跃路由依赖 `activeIds` 判定，已有单测覆盖。
