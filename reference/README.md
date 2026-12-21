# 第三方参考

仅用于本地研究 provider / 用量 / 计价实现与 CI 工作流写法，不参与构建，不提交源码。

| 目录 | 仓库 | 重点 | 后端设计文档 |
|---|---|---|---|
| `third-party/dsh-ui-usage-billing` | `kenz1117/dsh-ui-usage-billing` | `src/aggregate.ts`：`message.source` 归属；`src/client/pricing.ts`：多供应商目录；订阅/余额一屏闭环 | [docs/reference/dsh-ui-usage-billing.md](docs/reference/dsh-ui-usage-billing.md) |
| `third-party/dsh-token-usage-lao` | `LaoYueHanNi/dsh-token-usage` | `src/provider-label.ts`：provider 展示名与 route key 分离；`src/pricing.ts`：云价格表 + 历史价；Provider quota | [docs/reference/dsh-token-usage-lao.md](docs/reference/dsh-token-usage-lao.md) |
| `third-party/codexbar` | `steipete/CodexBar` | 后端首选：119 家 provider 的凭据 → 端点 → 窗口 → 错误文档，额度/余额/pace/重置 | [docs/reference/codexbar.md](docs/reference/codexbar.md) |
| `third-party/claudebar` | `tddworks/ClaudeBar` | 20+ provider 逐个文档：GLM / Kimi / OpenCode Go / Command Code / DeepSeek / OpenRouter / Alibaba | [docs/reference/claudebar.md](docs/reference/claudebar.md) |
| `third-party/ai-usagebar` | `akitaonrails/ai-usagebar` | 30+ provider；`docs/vendor-endpoints.md` 标注 documented / undocumented 与风险；Windows 可运行 | [docs/reference/ai-usagebar.md](docs/reference/ai-usagebar.md) |

- 每份 `docs/reference/*.md` 是当前保留仓库的后端设计速览：结构图 / 凭据→请求→解析→缓存→降级链路 / 供应商矩阵 / 证据清单（只写对方实现，不写我方改造）。
- 可采纳项见 `docs/checklist/archived/ui-reference-checklist.md`（UI 形态与全量状态）、`docs/checklist/archived/backend-capability-checklist.md`（宿主输出契约）。
- `docs/reference/images/` 只留历史参考图，生成仓库的后端文档不依赖图片。
- 已移除的本地 clone（不再列于上表）：`cc-switch`、`dsh-armory`、`dsh-cockpit`、`dsh-cost-dashboard`、`dsh-quota-dashboard`、`dsh-spend`、`dsh-stats-panel`、`dsh-token-usage-leeman`、`dsh-quota`、`openusage`、`claude-usage-tracker`、`pane`、`ccusage`、`claude-code-usage-monitor`。

## CI 工作流参考（本地）

2026-12-21 以 `git clone --depth 1` 拉取，用于研究 GitHub Actions 的拆分、触发条件与发布前校验，不参与构建：

| 目录 | 仓库 | HEAD | 重点 |
|---|---|---|---|
| `third-party/dsh-computer-use-win` | `Yu-tao-Li/dsh-computer-use-win` | `1c075bb` | `ci.yml` 用 `workflow_call` 供 `release.yml` 复用；windows-latest 真实桌面分片矩阵与宿主版本矩阵；`release.yml` 走 Trusted Publishing |
| `third-party/Argus` | `Ray-lea/Argus` | `ba6eb76` | `check.yml` 只在 PR / 手动 / `workflow_call` 触发；action 固定到 commit SHA；把 `pnpm check` 拆成可定位失败的独立步骤；`release.yml` 串联签名与发布 |
| `third-party/irori` | `irori-app/irori` | `1fc8a4b` | 按路径过滤选测（`ci_changes.py` / `ci_affected.py`）；PR gate 与多平台发布、签名、provenance 链路 |
| `third-party/cc-switch` | `farion1231/cc-switch` | `411687c` | 目前参考中 workflow 管理最成熟：`changes` 按路径算 scope，PR 上结合实时标签与补丁兜底；前后端各自按需跑；`ci-gate` 是分支保护唯一必需检查（成功/跳过算过，失败/取消拦下）；PR 与 main 共用一份 `ci.yml`（无 `workflow_call`）；release 支持手动干跑、签名/公证与 `latest.json` 完整性门 |

## 截图索引（本地）

历史截图（本地、已 gitignore，来源 clone 已移除）在 `docs/reference/images/`，命名统一为 `owner-repo--<名称>.png`；下表为 `shy3130/dsh-quota` 的 12 张实拍图：

| 文件 | 展示内容 | 看点 |
|---|---|---|
| `hero.png` | 头图：GLM / OpenCode Go / DeepSeek 三面板并排 | 整体气质、面板圆角与暗色层次 |
| `glm-pill.png` | 桌面状态栏徽标（GLM） | 徽标字重、进度条位置、与输入框的距离 |
| `deepseek-pill.png` | 桌面徽标（余额 + 今日消耗） | 金额与标签的排布 |
| `opencode-go-pill.png` | 桌面徽标（5h/周/月三窗） | 多窗口并排时的分隔符写法 |
| `glm-panel.png` | GLM 明细面板 | 窗口行结构、绝对量 `696/4000`、工具额度分项、状态行左右分置 |
| `deepseek-panel.png` | DeepSeek 面板（余额 + 估算费用） | 余额拆项、范围 segmented、状态行位置 |
| `opencode-go-panel.png` | OpenCode Go 面板 | 三窗长列表的纵向节奏 |
| `glm-ring.png` | 环状指示器 | 环尺寸与数字的关系 |
| `opencode-go-ring.png` | 环状指示器（多窗） | 多环并排的间距 |
| `mobile-pill.png` | 手机端徽标 | 与宿主统计同行的紧凑写法、短单位标签 |
| `mobile-glm.png` | 手机端 GLM 面板 | 窄屏面板宽度与字号 |
| `mobile-deepseek.png` | 手机端 DeepSeek 面板 | 窄屏下分段控件与数字折行 |

- `2026heshao/dsh-armory` 的 7 张 README 实拍图已复制到 `docs/reference/images/`，前缀 `2026heshao-dsh-armory--`（本地 clone 已移除）。
- 截图来自上游仓库，仅本地参考，不随本仓入库。

源码目录已加入 `.gitignore`，需要重新拉取时：

```powershell
git clone --depth 1 <repo> reference/third-party/<name>
```
