<p align="center">
  <img src="https://raw.githubusercontent.com/spartawhy117/dsh-token-dash/main/docs/pic/icon.png" alt="dsh-token-dash" width="96" height="96" />
</p>

<h1 align="center">dsh-token-dash</h1>

<p align="center">
  <a href="./README.md">简体中文</a> | English
</p>

<p align="center">
  See today's model spend, monthly budget headroom, plus usage and subscription windows for 9 providers right next to the DSH input box.<br />
  Paste a key and the billing mode is detected automatically; cost, Tokens and cache hits are estimated locally, and the current month can be exported.
</p>

<p align="center">
  <a href="https://github.com/spartawhy117/dsh-token-dash/releases">Latest release</a> ·
  <a href="./CHANGELOG.md">Changelog</a> ·
  <a href="https://github.com/spartawhy117/dsh-token-dash/issues">Feedback</a>
</p>

<p align="center">
  <img src="https://img.shields.io/github/v/tag/spartawhy117/dsh-token-dash?label=version&sort=semver" alt="version" />
  <img src="https://img.shields.io/npm/dt/dsh-token-dash?logo=npm&label=npm%20downloads" alt="npm downloads" />
  <img src="https://img.shields.io/npm/v/@deepseek-ai/dsh?label=DSH%20latest&color=4c8bf5" alt="DSH latest version" />
  <img src="https://img.shields.io/github/license/spartawhy117/dsh-token-dash?label=license" alt="license" />
  <a href="https://awesome-dsh-plugin.com/p/spartawhy117/dsh-token-dash"><img src="https://img.shields.io/badge/awesome--dsh--plugin-listed-6ea8ff" alt="awesome-dsh-plugin" /></a>
</p>

## Four entry points (P1–P4)

- **P1 · Pill (right of the composer footer)**
  One line shows the current model's budget ring, today's spend and real balance, or one ring per subscription window.
- **P2 · Panel (opens upward from the Pill)**
  Budget, balance and the usage table, or 2–3 subscription windows with remaining percentage and countdown; the footer opens the full dashboard.
- **P3 · Full dashboard ("Token dashboard" entry in the left sidebar)**
  Cards for configured providers, a four-cell summary (Tokens / cost / cache hit rate / requests), a metric-switchable trend chart (dual-currency, dual-axis for cost), the model breakdown and the settings capsule.
- **P4 · Sidebar subscription block (bottom of the left sidebar above the user avatar / settings entry)**
  - **Subscription rows**: short name (OpenCode Go / Command Code / OpenRouter shortened to OC / CC / OR) + 1–3 window rings with used %.
  - **API rows**: today's spend and balance; "Balance —" when there is none, "Balance Query failed" on a failed query.
  - **Display controls**: click to open the popover — switch content (All / Subscriptions only / API only), toggle Pill and the sidebar block, or open the full dashboard; hidden when the sidebar is collapsed or both entries are off.
  - **Multi-agent**: stays in the sidebar, so you can watch each provider's quota while subagents run without switching to the dashboard or opening the panel.

Providers without a key get no card. A failed query keeps the last value and marks it "Data may be stale", or shows "Query failed" when there is none; rate-limited cards keep their last values with a "Rate limited" note.

## Subscription & API support (at a glance)

**Subscription quotas**

| Provider | Windows fetched | Recognized route host |
|---|---|---|
| GLM Coding | 5h + weekly | `open.bigmodel.cn`, `api.z.ai` |
| Kimi Coding | 5h + weekly / monthly | `api.kimi.com`, `api.kimi.ai` |
| OpenCode Go | 5h / weekly / monthly | `opencode.ai`, path includes `/go/` |
| Command Code | 5h + weekly | `api.commandcode.ai` |
| MiniMax | 5h + weekly | `api.minimax.cn`, `api.minimax.io` |

**Multiple accounts per provider**: In DSH Models, add and enable another route for the subscription provider. Point its `baseURL` at a host above, assign a separate `apiKeyEnv`, and save that key in DSH credentials. The plugin discovers active routes and displays each account after valid quota windows are returned; no dashboard setting is needed.

**API balance & usage**

| Provider | What is fetched |
|---|---|
| DeepSeek | Balance, month-to-date spend |
| OpenRouter | Credits (USD), key-level spend cap |
| Qwen | No balance (local usage only) |
| Ollama Cloud | Plan + purchased credits, 30-day channel usage |

Other providers still get local usage/cost accounting but no balance lookup; DSH custom APIs can read a Sub2API USD balance automatically.

## Preview

<p align="center">
  <a href="https://raw.githubusercontent.com/spartawhy117/dsh-token-dash/main/docs/pic/en/pill-api.png"><img src="https://raw.githubusercontent.com/spartawhy117/dsh-token-dash/main/docs/pic/en/pill-api.png" alt="P1 Pill - API usage" width="49%" /></a>
  <a href="https://raw.githubusercontent.com/spartawhy117/dsh-token-dash/main/docs/pic/en/pill-sub.png"><img src="https://raw.githubusercontent.com/spartawhy117/dsh-token-dash/main/docs/pic/en/pill-sub.png" alt="P1 Pill - subscription" width="49%" /></a>
</p>

<p align="center"><sub><b>P1 composer Pill</b>: always at the right of the composer footer; the API state shows the budget ring, today's spend and real balance, the subscription state shows up to three windows with rings and used %; click to open the panel.</sub></p>

<p align="center">
  <a href="https://raw.githubusercontent.com/spartawhy117/dsh-token-dash/main/docs/pic/en/panel-api.png"><img src="https://raw.githubusercontent.com/spartawhy117/dsh-token-dash/main/docs/pic/en/panel-api.png" alt="P2 panel - API usage" width="49%" /></a>
  <a href="https://raw.githubusercontent.com/spartawhy117/dsh-token-dash/main/docs/pic/en/panel-sub-3.png"><img src="https://raw.githubusercontent.com/spartawhy117/dsh-token-dash/main/docs/pic/en/panel-sub-3.png" alt="P2 panel - subscription" width="49%" /></a>
</p>

<p align="center"><sub><b>P2 panel</b>: opens upward from the Pill; the API state shows budget, balance and the usage table, the subscription state shows 2–3 windows with remaining percentage and countdown; the footer opens the full dashboard.</sub></p>

<p align="center">
  <a href="https://raw.githubusercontent.com/spartawhy117/dsh-token-dash/main/docs/pic/en/settings.png"><img src="https://raw.githubusercontent.com/spartawhy117/dsh-token-dash/main/docs/pic/en/settings.png" alt="P3 full dashboard" width="60%" /></a>
</p>

<p align="center"><sub><b>P3 full dashboard</b>: opened from the "Token dashboard" entry in the left sidebar; provider cards, the four-cell summary, the metric-switchable trend chart (dual-currency, dual-axis cost), the model breakdown and the settings capsule.</sub></p>

<p align="center">
  <a href="https://raw.githubusercontent.com/spartawhy117/dsh-token-dash/main/docs/pic/en/readme-p4.png"><img src="https://raw.githubusercontent.com/spartawhy117/dsh-token-dash/main/docs/pic/en/readme-p4.png" alt="P4 sidebar quota block and display controls" width="32%" /></a>
</p>

<p align="center"><sub><b>P4 sidebar subscription block</b>: always at the bottom of the left sidebar above the user avatar / settings entry, so you can watch quota change while multiple agents run subagents on different models; click it for the display controls.</sub></p>

## Supported subscriptions & API keys

Five of the nine providers expose subscription windows (GLM / Kimi / OpenCode Go / Command Code / MiniMax); the other four expose balance or usage only (DeepSeek / OpenRouter / Qwen / Ollama). GLM and Kimi fall back to API usage when their key returns no subscription windows. GLM / Kimi / Qwen / MiniMax support a China / global switch; after switching, card amounts, the detail table and the four summary cells count only rows in that region's currency, and switch back restores the rest. Any other provider is still recorded, but gets no balance card.

| Provider | Key / credential | What you get |
|---|---|---|
| DeepSeek | DS account wallet / `DEEPSEEK_API_KEY` | API: balance, month-to-date spend, budget |
| Zhipu GLM Coding | `ZAI_CODING_CN_API_KEY` (China) / `ZAI_API_KEY` (global) / `ZHIPU_API_KEY` / `GLM_API_KEY` | Subscription: 5h + weekly windows; card pill switches China / global |
| Kimi Coding | `KIMI_API_KEY` / `KIMI_CODING_API_KEY`; optional `MOONSHOT_API_KEY` | Subscription: 5h + weekly/monthly windows; balance fallback; card pill switches China / global |
| OpenRouter | `OPENROUTER_API_KEY`; optional `OPENROUTER_MANAGEMENT_API_KEY` | API: credits (USD); the card caption shows the key's spend cap or monthly spend |
| Qwen | `DASHSCOPE_API_KEY` (CNY) / `DASHSCOPE_INTL_API_KEY` (USD) / `QWEN_API_KEY` | API: local usage only; no balance; card pill switches China / global |
| OpenCode Go | `OPENCODE_API_KEY` / `OPENCODE_GO_API_KEY` | Subscription: 5h / weekly / monthly windows (USD) |
| Command Code | `COMMAND_CODE_API_KEY` + `COMMAND_CODE_ORG_ID` | Subscription: 5h + weekly windows (USD) |
| Ollama Cloud | `OLLAMA_API_KEY` | API: plan + purchased credits (USD), 30-day channel usage |
| MiniMax | `MINIMAX_CN_API_KEY` (China) / `MINIMAX_API_KEY` (global) | Subscription: 5h + weekly windows, region auto-detected; `sk-api-` keys show balance |
| Any other provider | None | API: priced by model name; unpriced rows can be backfilled |

- **Custom DSH APIs**: when a provider is configured as a custom route in Models (`llm-pi-ai`), token-dash automatically tries `GET {baseURL}/v1/usage` to read a Sub2API balance, with no need to enter the URL or key again. Only USD balances are accepted; non-Sub2API, non-USD or failed probes stay silent and never affect local usage accounting.
- Save keys under the names above in DSH's credential settings; the plugin reads only host `credentials` (not env vars or login files) and detects them automatically. Subscription providers can be rechecked from the dashboard footer.
- For Ollama, use a custom OpenAI-compatible provider with route id `ollama`; OpenCode Go reuses `OPENCODE_API_KEY` once the LLM route is configured.
- Region (China / global) is a two-segment pill in the card's top-right corner, stored in local settings so it survives restarts. GLM / Kimi / Qwen default from the key name (`ZAI_CODING_CN_API_KEY` → China, `ZAI_API_KEY` → global, `DASHSCOPE_INTL_API_KEY` → global); clicking the other segment switches, and picking the wrong one only changes the currency or fails the query. MiniMax is the exception: a single key is detected automatically, and the other segment is greyed out when only one region is available.
- Subscription models count Tokens but not cost; the billing mode is fixed per key, and a failed balance query never resets today's ledger.
- **Not covered**: no cookies, console scraping or local login state. The plugin reads only active DSH route `baseURL` / `apiKeyEnv` to identify accounts and probe Sub2API, and resolves keys through host credentials; no other host config is read.
- **OpenRouter key details**: `/api/v1/key` reports a key-level spend cap (not the account balance); `/api/v1/credits` needs a Management Key or an org-admin personal key, so a regular key's 403 hides only Credits while key details stay visible.
- **Command Code credits**: the USD credits balance is parsed from the API (monthly / purchased / free pools) but is not shown on the subscription card yet; the card shows only the 5h / weekly windows.
- **Display switches**: the "Display" row in the dashboard's settings capsule has three toggles — composer Pill, sidebar quota block and account balance. At least one of the Pill and the sidebar quota block must stay on: when the other is off, its toggle is disabled with a "keep at least one" hint, and a disabled sidebar quota block can only be turned back on from this row.

## Billing & data sources

| Item | Rule |
|---|---|
| Tokens | Read from the local session `usage`; input / cache read / cache write / output are accumulated separately; title generation is excluded. |
| Cost | Prices are matched by model name; each of the four token buckets is multiplied by its price and divided by one million. Estimates are local and marked `≈`, never provider invoices. |
| Cache hit rate | `cache read ÷ (input + cache write + cache read)`; shows `—` when there is no data. |
| Subscription | Counts toward Tokens, not cost; the card's "estimated this month" and the subscription estimate in total cost are reference values at API prices. |

Prices come from the community model-price-table ([Gitee mirror](https://gitee.com/oyw125/model-price-table) first, [GitHub](https://github.com/LaoYueHanNi/model-price-table) fallback), with a bundled snapshot when neither is reachable; USD providers also use [OpenRouter](https://openrouter.ai/models) public prices. Matching is by model name; unmatched models show "Unpriced".

## Install

Requires DSH `0.2.1` or newer; the badge shows the latest DSH version on npm and needs no manual updates with this plugin. The desktop app bundles its own runtime, so no separate Node install is needed.

Desktop: open **Plugins** in the left sidebar, choose **Add plugin**, and enter `dsh-token-dash`. The same dialog accepts a Git address, tarball, or local path.

Update: run `update` with the same name, or use the update button on the right of "Pricing & version" in settings. The plugin checks once at every DSH start and every 4 hours while running; when a new version exists the button shows the version number directly. Remove: run `remove` with the same name; data stays in `$DSH_HOME/dsh-token-dash/`.

> If the plugin disappears from the profile after a DSH upgrade, reinstall it the same way you installed it (npm / GitHub / tarball). The ledger and settings are not deleted with the plugin package.

## Compatibility & limitations

- The UI currently ships Chinese / English only. Other DSH languages (Japanese, German, Russian, etc.) fall back to English.
- A USD-billed provider that only matches the CNY price table shows "Unpriced" with a reason instead of rendering CNY numbers as USD.
- Ollama's balance and usage endpoints share a 10 requests/minute limit; when rate limited the card keeps the last values with a "Rate limited" note and recovers automatically.
- Upstream APIs are rate-limited; balance and quota refresh on the "refresh interval" setting (30 seconds / 1 minute / 5 minutes), concurrent requests are coalesced, a single failure keeps the last data, and only three consecutive failures show "Failed to fetch data"; the first launch after install and every DSH start trigger one full refresh.

## Data & privacy

- Everything runs locally; no billing requests are made.
- Balances come from official endpoints only; credentials are resolved by the host and are never written to disk or logs.
- Data lives in `$DSH_HOME/dsh-token-dash/`: `daily.json`, `months/`, `prefs.json`.
- Export/import is local: settings + current-month usage, without quotas, balances or logs; the existing files are backed up before an import overwrites them.

## Logs & development

```bash
npm run logs -- --tail 50   # $DSH_HOME/logs/dsh-token-dash/; the settings page opens the folder
npm test                    # unit tests
npm run test:integration    # integration (real host API + Playwright UI)
npm run e2e                 # alias
npm run shots               # regenerate implementation screenshots
npm run pack                # build the release tarball
```

## Acknowledgements

Attribution and billing semantics learned from these community plugins:

- [dsh-cost-dashboard](https://github.com/mike-lee0120/dsh-cost-dashboard)
- [dsh-token-usage-lao](https://github.com/LaoYueHanNi/dsh-token-usage)
- [dsh-ui-usage-billing](https://github.com/kenz1117/dsh-ui-usage-billing)
- [dsh-spend](https://github.com/nonewind/dsh-spend)
- [dsh-stats-panel](https://github.com/zhang-jiazhi/dsh-stats-panel)
- [DshCockpit](https://github.com/Lxiayu/DshCockpit)
- [shy3130/dsh-quota](https://github.com/shy3130/dsh-quota)
- [InvisibleSirius/dsh-quota-dashboard](https://github.com/InvisibleSirius/dsh-quota-dashboard)
