# 后端额度解析对齐与 OpenRouter 双路请求

> 状态：已实施（2026-12-18 归档）<br>
> 逻辑根：dsh-token-dash（src/adapters.js / src/quota-sources.js / src/providers.js / client.js）<br>
> 交付：本地包 2.7.1-local.1（已安装 desktop）；local 交付，未发布<br>
> 关联：[design.md](../../design.md)、[checklist](../../checklist/archived/backend-provider-fetch-enhancement-checklist.md)

## 一、最终需求与结果

| ID | 最终结果 | 结论 |
|---|---|---|
| REQ-01 | 完成 | GLM 收 `TOKENS_LIMIT` / `CREDIT_LIMIT`；`unit` + `number` 判 5h / 周；credit 用 `max(usage - remaining, currentValue) / usage`，`percentage` 兜底；同 key 去重，`TIME_LIMIT` 忽略 |
| REQ-02 | 完成 | Command Code 改 USD；`windowLimits`（顶层或 credits 内嵌）支持 `{ used, cap, resetAt }`（秒 / 毫秒 / ISO）；`limited` 不参与判定；`balance.amount` = monthly + purchased + free 三池 |
| REQ-03 | 完成 | OpenRouter 并行 `GET /api/v1/key`（primary）与 `GET /api/v1/credits`（`OPENROUTER_MANAGEMENT_API_KEY` 优先，否则 primary）；普通 Key 的 credits 403 仅隐藏余额；余额不钳 0 |
| REQ-04 | 完成 | P3 API 卡说明行追加 Key 剩余 / 上限或月消费；README / design / AGENTS / CHANGELOG 已校准 |
| BND-01~04 | 已遵守 | 只读宿主凭据 API key；不改布局；不新增 provider / activity；不改 MiniMax / Kimi / OpenCode |
| RSK-01~03 | 已处置 | 管理 key 只发 `/credits`；两路失败互不覆盖；错误只留 kind / status |

## 二、最终结构（OpenRouter key + credits 两路互不阻断）

```mermaid
sequenceDiagram
  participant TD as token-dash host
  participant CR as DSH credentials
  participant OR as OpenRouter
  participant VM as SummaryVM
  TD->>CR: resolve(OPENROUTER_API_KEY)
  CR-->>TD: primary key
  TD->>CR: resolve(OPENROUTER_MANAGEMENT_API_KEY)（可选）
  CR-->>TD: management key / none
  par 两路互不阻断
    TD->>OR: GET /api/v1/key（primary）
    OR-->>TD: limit / limit_remaining / usage_*
  and
    TD->>OR: GET /api/v1/credits（management ?? primary）
    OR-->>TD: total_credits / total_usage，或 403
  end
  TD->>VM: balance + key 附属字段；credits 失败仅余额不可用
```

```mermaid
flowchart TD
  A["readProviders(openrouter)"] --> B{"OPENROUTER_API_KEY 存在 ?"}
  B -->|"否"| X["跳过 provider"]
  B -->|"是"| K["并行 /api/v1/key（primary）与 /api/v1/credits（management ?? primary）"]
  K --> C{"credits 2xx ?"}
  C -->|"是"| D["balance = total_credits - total_usage（允许负数）"]
  C -->|"否"| E["balance 不可用；保留 /key 结果（403 → status=unsupported）"]
  K --> F{"key 2xx ?"}
  F -->|"是"| G["keyLimit / keyRemaining / keyReset / keyUsageMonthly / keyUsageDaily / keyUsageWeekly 写入 balance"]
  F -->|"否"| H["无 key 明细；/credits 结果仍可用"]
  D --> I["ProviderSnapshot"]
  E --> I
  G --> I
  H --> I
```

读法：GLM / Command Code 只改解析，不改调用顺序；key 明细与账户 credits 分开，`/key` 读 primary，`/credits` 可用 management key。

## 三、最终改动总览

| ID | 类型 | 文件 | 落点 |
|---|---|---|---|
| CHG-01 | 修改 | `src/adapters.js` | GLM CREDIT_LIMIT / credit 算术 / unit+number 归窗去重；OpenRouter 去钳制、新增 `parseOpenRouterKey`、双请求并行；/key 失败只丢明细 |
| CHG-02 | 修改 | `src/quota-sources.js` | Command Code 源改 USD；used/cap 窗口、resetAt、三池余额与旧形状兼容 |
| CHG-03 | 修改 | `src/providers.js` | Command Code registry currency 改 USD |
| CHG-04 | 修改 | `client.js` / `locale/*.json` | `apiCardCaption` 追加 Key 剩余/上限或月消费；3 条中英文字典 |
| CHG-05 | 测试 | `test/unit/adapters.test.mjs` / `providers.test.mjs` | GLM、Command Code、OpenRouter 普通/管理/403/负余额；Command Code currency 断言改 USD |
| CHG-06 | 文档 | `README.md` / `README.en.md` / `AGENTS.md` / `docs/design.md` | 币种、管理 key、Key 明细与余额口径 |
| CHG-07 | 发布 | `package.json` / `CHANGELOG.md` | `2.7.1-local.1` 与 local CHANGELOG 块 |

交付验证：`npm test` 252 例（251 pass / 1 local skip / 0 fail）；`npm run e2e` 通过；`build/dsh-token-dash-2.7.1-local.1.tgz` 已装入 desktop profile。

## 四、验收结果

| 项 | 验证 | 结果 |
|---|---|---|
| GLM CREDIT_LIMIT / credit / 乱序 | adapters 单测 | ✅ |
| Command Code USD / used-cap / 三池 / resetAt | adapters 单测 | ✅ |
| OpenRouter 双路 / 403 / 管理 key / 负余额 | adapters 单测 | ✅ |
| API 卡说明行 + 中英文字典 | npm test + e2e | ✅ |
| 本地包与安装 | pack + desktop list | ✅ 2.7.1-local.1 |

## 五、遗留与取舍

- Command Code 的 `limited` 不参与判定：参考实现有分歧，本轮采用「lane 有效就画」。
- Command Code 的 credits 三池已解析进 snapshot / VM，但订阅卡不渲染 `balance`，所以 Credits 暂未上屏；README / design 已按实际口径写明，若要上屏需另开 UI plan。
- OpenRouter 负余额只保证不改数；`fmtMoney` 仍渲染为 `$-x.xx`，金额格式未改。
- Command Code 订阅行不写 `row.currency`，历史 token 行继续按当前币种（USD）归集；只有用户手动改过 API 计费留下的旧 CNY 费用行才会按币种视图隐藏，未迁移。
- 未改 `readCachedSource` 的缓存身份；60s TTL 内切换 key 的行为保持原样。
- 原 checklist 的 A1（缓存身份绑定）与 429 / stale 基础强化本轮未做。
