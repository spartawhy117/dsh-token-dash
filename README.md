<p align="center">
  <img src="https://raw.githubusercontent.com/spartawhy117/dsh-token-dash/main/docs/pic/icon.png" alt="dsh-token-dash" width="96" height="96" />
</p>

<h1 align="center">dsh-token-dash</h1>

<p align="center">
  简体中文 | <a href="./README.en.md">English</a>
</p>

<p align="center">
  在 DSH 输入框旁看清今天的模型消耗、本月预算余量和 9 家供应商的用量与订阅窗口。<br />
  填 Key 自动识别订阅或 API 用量；费用、Tokens 与缓存命中全部在本地估算，当月数据可导出备份。
</p>

<p align="center">
  <a href="https://github.com/spartawhy117/dsh-token-dash/releases">最新版本</a> ·
  <a href="./CHANGELOG.md">更新日志</a> ·
  <a href="https://github.com/spartawhy117/dsh-token-dash/issues">问题反馈</a>
</p>

<p align="center">
  <img src="https://img.shields.io/github/v/tag/spartawhy117/dsh-token-dash?label=version&sort=semver" alt="version" />
  <img src="https://img.shields.io/npm/dt/dsh-token-dash?logo=npm&label=npm%20downloads" alt="npm downloads" />
  <img src="https://img.shields.io/npm/v/@deepseek-ai/dsh?label=DSH%20latest&color=4c8bf5" alt="DSH latest version" />
  <img src="https://img.shields.io/github/license/spartawhy117/dsh-token-dash?label=license" alt="license" />
  <a href="https://awesome-dsh-plugin.com/zh/p/spartawhy117/dsh-token-dash"><img src="https://img.shields.io/badge/awesome--dsh--plugin-listed-6ea8ff" alt="awesome-dsh-plugin" /></a>
</p>

## 四个入口（P1–P4）

- **P1 · Pill（输入框底栏右侧）**
  一行看当前模型的预算环、今日花费与真实余额；订阅模型显示各窗口的用量环。
- **P2 · 浮层（点 Pill 向上展开）**
  API 态看预算、余额与用量表，订阅态看 2–3 个窗口的剩余百分比与倒计时；底部可进全量看板。
- **P3 · 整页看板（左侧栏「Token 看板」入口）**
  已配置供应商的卡片、四格摘要（Tokens / 费用 / 缓存命中率 / 请求）、可切指标的趋势图（费用支持双币种双轴）、模型明细与底部设置胶囊。
- **P4 · 侧栏订阅块（左侧栏底部、用户头像 / 设置入口上方）**
  - **订阅行**：短名（OpenCode Go / Command Code / OpenRouter 缩为 OC / CC / OR）＋ 1–3 个窗口环与已用 %。
  - **按量行**：今日消耗与余额；无余额显示「余额 —」，查询失败显示「余额 查询失败」。
  - **显示控制**：点一下向上展开，可切内容（全部 / 仅订阅 / 仅 API）、开关 Pill 与侧栏块、跳「全量看板」；侧栏收起或两块都关时不显示。
  - **多 agent**：常驻侧栏，边跑子代理边看各家额度变化，不用切看板或打开浮层。

未配置的供应商不出卡；查询失败时保留上一次结果并标「数据待更新」，没有旧数据则显示「查询失败」；限流时保留数值并标「限流中」。

## 订阅与 API 支持（速览）

**订阅配额**

| 供应商 | 抓取到的窗口 | 可识别路由 host |
|---|---|---|
| GLM Coding | 5h + 周 | `open.bigmodel.cn`、`api.z.ai` |
| Kimi Coding | 5h + 周 / 月 | `api.kimi.com`、`api.kimi.ai` |
| OpenCode Go | 5h / 周 / 月 | `opencode.ai`，路径含 `/go/` |
| Command Code | 5h + 周 | `api.commandcode.ai` |
| MiniMax | 5h + 周 | `api.minimax.cn`、`api.minimax.io` |

**同厂商多账号**：在 DSH「Models」中为该订阅商新增并启用一条路由，令 `baseURL` 命中上表 host，并为路由设置独立 `apiKeyEnv`、在 DSH 凭据中保存对应 Key。插件按活跃路由自动识别；返回有效配额窗口后分别显示账号和预算，无需增加看板设置。

**API 余额与用量**

| 供应商 | 抓取内容 |
|---|---|
| DeepSeek | 余额、本月已花 |
| OpenRouter | Credits（USD）、Key 级消费上限 |
| Qwen | 无余额（仅本地用量） |
| Ollama Cloud | 套餐剩余、购买余额、30 天渠道用量 |

其余 provider 仍可按本地用量记账，但不抓余额；DSH 自定义 API 可自动读取 Sub2API 的 USD 余额。

## 页面预览

<p align="center">
  <a href="https://raw.githubusercontent.com/spartawhy117/dsh-token-dash/main/docs/pic/readme-p1.png"><img src="https://raw.githubusercontent.com/spartawhy117/dsh-token-dash/main/docs/pic/readme-p1.png" alt="P1 输入框 Pill" width="60%" /></a>
</p>

<p align="center"><sub><b>P1 输入框 Pill</b>：常驻输入框底栏右侧；API 态看预算环、今日花费与真实余额，订阅态看 1–3 个窗口的环与已用 %，点一下展开浮层。</sub></p>

<p align="center">
  <a href="https://raw.githubusercontent.com/spartawhy117/dsh-token-dash/main/docs/pic/readme-p2.png"><img src="https://raw.githubusercontent.com/spartawhy117/dsh-token-dash/main/docs/pic/readme-p2.png" alt="P2 浮层" width="60%" /></a>
</p>

<p align="center"><sub><b>P2 浮层</b>：点 Pill 向上展开；API 态看预算、余额与用量表，订阅态看 2–3 个窗口的剩余百分比与倒计时，底部可进全量看板。</sub></p>

<p align="center">
  <a href="https://raw.githubusercontent.com/spartawhy117/dsh-token-dash/main/docs/pic/settings.png"><img src="https://raw.githubusercontent.com/spartawhy117/dsh-token-dash/main/docs/pic/settings.png" alt="P3 整页看板" width="60%" /></a>
</p>

<p align="center"><sub><b>P3 整页看板</b>：从左侧栏「Token 看板」入口打开；供应商卡片、四格摘要、可切指标趋势图（费用双币种双轴）、模型明细与底部设置胶囊。</sub></p>

<p align="center">
  <a href="https://raw.githubusercontent.com/spartawhy117/dsh-token-dash/main/docs/pic/readme-p4.png"><img src="https://raw.githubusercontent.com/spartawhy117/dsh-token-dash/main/docs/pic/readme-p4.png" alt="P4 侧栏额度块与显示控制浮层" width="32%" /></a>
</p>

<p align="center"><sub><b>P4 侧栏订阅块</b>：常驻左侧栏底部、用户头像 / 设置入口上方，多 agent 用不同模型跑子代理时也能快速观察各家额度变化；点一下打开「显示控制」浮层。</sub></p>

## 支持的订阅与 API Key

9 家里 5 家能读订阅窗口（GLM / Kimi / OpenCode Go / Command Code / MiniMax），4 家读余额或只统计用量（DeepSeek / OpenRouter / Qwen / Ollama）；GLM / Kimi 的 Key 探测不到订阅窗口时，按 API 用量记账。GLM / Kimi / Qwen / MiniMax 支持中国 / 海外区切换；切换后卡片金额、明细与四格合计只统计该区币种的账，切回即恢复。任意其它 provider 仍可记账，但没有余额卡。

| 供应商 | 需要的 Key / 凭据 | 你能看到 |
|---|---|---|
| DeepSeek | DS 账号钱包 / `DEEPSEEK_API_KEY` | API：余额、本月已花、预算 |
| Zhipu GLM Coding | `ZAI_CODING_CN_API_KEY`（中国）/ `ZAI_API_KEY`（海外）/ `ZHIPU_API_KEY` / `GLM_API_KEY` | 订阅：5h + 周窗口；卡顶胶囊切中国 / 海外 |
| Kimi Coding | `KIMI_API_KEY` / `KIMI_CODING_API_KEY`；可选 `MOONSHOT_API_KEY` | 订阅：5h + 周/月窗口；可回落余额；卡顶胶囊切中国 / 海外 |
| OpenRouter | `OPENROUTER_API_KEY`；可选 `OPENROUTER_MANAGEMENT_API_KEY` | API：Credits（USD）；卡片说明行显示 Key 级消费上限或月消费 |
| Qwen | `DASHSCOPE_API_KEY`（CNY）/ `DASHSCOPE_INTL_API_KEY`（USD）/ `QWEN_API_KEY` | API：仅本地用量；余额不支持；卡顶胶囊切中国 / 海外 |
| OpenCode Go | `OPENCODE_API_KEY` / `OPENCODE_GO_API_KEY` | 订阅：5h / 周 / 月窗口（USD） |
| Command Code | `COMMAND_CODE_API_KEY` + `COMMAND_CODE_ORG_ID` | 订阅：5h + 周窗口（USD） |
| Ollama Cloud | `OLLAMA_API_KEY` | API：套餐剩余 + 购买余额（USD）、30 天渠道用量 |
| MiniMax | `MINIMAX_CN_API_KEY`（国内）/ `MINIMAX_API_KEY`（国际） | 订阅：5h + 周窗口，自动识别国内/国际站；`sk-api-` 按量 Key 显示余额 |
| 其它任意 provider | 无需凭据 | API：按模型名计价；未定价可补算 |

- **DSH 自定义 API**：如果已在 Models 页把 provider 配成自定义路由（`llm-pi-ai`），token-dash 会自动尝试 `GET {baseURL}/v1/usage` 读取 Sub2API 余额，不需要再填一遍 URL / Key。只认 USD 余额；非 Sub2API、非 USD 或探测失败都静默不显示，不影响本地用量记账。
- 在 DSH 凭据设置里按上表名称保存 Key；插件只读宿主 `credentials`，不读环境变量或登录文件，保存后自动探测，订阅类可在看板底部重新检测。
- Ollama 用「自定义 OpenAI 兼容供应商」接入，route id 必须填 `ollama`；OpenCode Go 配好 LLM 路由即可复用 `OPENCODE_API_KEY`。
- 区域（中国 / 海外）用卡顶右上角的两段胶囊切换，写在本地设置里、重启保持：GLM / Kimi / Qwen 由 Key 名给出默认区（`ZAI_CODING_CN_API_KEY` → 中国、`ZAI_API_KEY` → 海外、`DASHSCOPE_INTL_API_KEY` → 海外），点另一段即可切换、切错只是币种不对或查询失败；MiniMax 例外，只填 Key 就自动识别，单 Key 时另一段置灰。
- 订阅模型只计 Tokens、不计费用；计费形态按 Key 固定，余额查询失败不会清零当天记账。
- **不覆盖**：不读 Cookie、控制台或本机登录态；仅读取 DSH 活跃路由的 `baseURL` / `apiKeyEnv` 以识别账号和探测 Sub2API，并经宿主 credentials 解析 Key；不读取其他宿主配置。
- **OpenRouter Key 明细**：`/api/v1/key` 返回的是 Key 级消费上限（cap，不是账户余额）；`/api/v1/credits` 需要 Management Key 或管理员个人 Key，普通 Key 返回 403 时只隐藏 Credits，仍显示 Key 明细。
- **Command Code Credits**：Credits 余额已从接口解析为 USD（monthly / purchased / free 三池），但当前订阅卡不展示，卡片只有 5h / 周窗口。
- **显示开关**：整页看板底部设置胶囊的「显示」行有三个开关——输入框 Pill、侧栏额度块、账户余额；Pill 与侧栏额度块至少保留一个，另一个已关时当前开关置灰并提示「至少保留一个」，侧栏额度块关闭后只能从这一行重新打开。

## 计费与统计口径

| 项 | 规则 |
|---|---|
| Tokens | 只读本地会话 `usage`，输入 / 缓存读 / 缓存写 / 输出分开累计；标题生成不计。 |
| 费用 | 按模型名匹配价目表，四段 Tokens 分别乘单价后按百万 Tokens 折算；全程本地估算，界面用 `≈` 标注，不是供应商账单。 |
| 缓存命中率 | `缓存读 ÷（输入 + 缓存写 + 缓存读）`；没有数据时显示 `—`。 |
| 订阅 | 计入 Tokens，不计费用；卡片「本月估算」与总费用里的订阅估算，都是按 API 价折算的参考值。 |

价格来源：社区价目表（[Gitee 镜像](https://gitee.com/oyw125/model-price-table) 优先，[GitHub](https://github.com/LaoYueHanNi/model-price-table) 兜底），取不到时用插件内置快照；美元供应商再参考 [OpenRouter 公开价](https://openrouter.ai/models)。按模型名匹配，匹配不到显示「未定价」。

## 安装

需要 DSH `0.2.1` 或更新版本；徽章显示 npm 上 DSH 的最新版本，不随本插件手动更新。桌面版自带运行时，不用单独安装 Node。

桌面版：打开左侧栏「插件」→「添加插件」，输入 `dsh-token-dash` 安装；同一入口也接受 Git 地址、tarball 或本地路径。

更新：`update` 同名命令，或在插件设置页「价格与版本」右侧的更新按钮内完成——每次启动 DSH 与运行中每 4 小时会自动检查，发现新版本时按钮直接显示版本号。卸载：`remove` 同名命令，数据保留在 `$DSH_HOME/dsh-token-dash/`。

> 升级 DSH 后如果插件从 profile 消失，按原来的方式重装一遍即可（npm / GitHub / tarball 任选）；账本与设置不随插件包删除。

## 兼容与限制

- 界面语言当前仅中文 / English；选择日语、德语、俄语等其他 DSH 语言时，插件文案显示英文回退。
- 美元结算的供应商如果只命中人民币价目表，该模型会显示「未定价」并给出原因，不会把人民币数值当成美元。
- Ollama 的余额与用量接口共享 10 次/分钟限流；触发限流时卡片保留上次数值并标「限流中」，恢复后自动更新。
- 上游接口有速率限制；余额与配额随「刷新间隔」设置（30 秒 / 1 分钟 / 5 分钟）统一更新，并发请求会合并，单次失败保留上次数据、连续失败 3 次才提示「数据获取失败」；安装后首次启动与 DSH 启动时会立即全量刷新一次。

## 数据与隐私

- 数据只在本机处理，不发起任何计费请求。
- 余额只访问官方接口；凭据经宿主解析，不落盘、不写日志。
- 数据默认在 `$DSH_HOME/dsh-token-dash/`：`daily.json`、`months/`、`prefs.json`。
- 导出 / 导入都在本地完成：导出设置 + 当月使用数据，不含配额、余额与日志；导入覆盖前会备份原文件。

## 日志与开发

```bash
npm run logs -- --tail 50   # 日志：$DSH_HOME/logs/dsh-token-dash/，设置页可打开
npm test                    # 单元测试
npm run test:integration    # 集成测试（真实宿主 API + Playwright UI）
npm run e2e                 # 同上，兼容别名
npm run shots               # 重生成实现侧截图
npm run pack                # 生成发布 tarball
```

## 致谢

归属与计费语义参考了以下社区插件：

- [dsh-cost-dashboard](https://github.com/mike-lee0120/dsh-cost-dashboard)
- [dsh-token-usage-lao](https://github.com/LaoYueHanNi/dsh-token-usage)
- [dsh-ui-usage-billing](https://github.com/kenz1117/dsh-ui-usage-billing)
- [dsh-spend](https://github.com/nonewind/dsh-spend)
- [dsh-stats-panel](https://github.com/zhang-jiazhi/dsh-stats-panel)
- [DshCockpit](https://github.com/Lxiayu/DshCockpit)
- [shy3130/dsh-quota](https://github.com/shy3130/dsh-quota)
- [InvisibleSirius/dsh-quota-dashboard](https://github.com/InvisibleSirius/dsh-quota-dashboard)
