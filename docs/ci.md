# CI 与测试

本仓的持续集成由 GitHub Actions 执行。规则：PR 与 `main` 跑同一套完整检查（单测、打包校验、集成测试）；发布只由 tag 触发，不复用本地测试结果。

## 触发与检查

| 触发 | 工作流 | 检查 / 行为 |
|---|---|---|
| `pull_request`、`push: main`、`workflow_dispatch` | `.github/workflows/ci.yml` | `unit`（Node 20、24 各跑 `npm test`）、`pack`（`npm run check:pack`）、`integration`（`windows-latest`，固定版 DSH 宿主 + Playwright Chromium，`npm run test:integration`）、`gate`（`ci-gate`：上游全部成功或跳过才通过） |
| `push` tag `v*`；`workflow_dispatch` | `.github/workflows/publish.yml`（workflow 名 `release`） | `guard`（tag 与 `package.json` 版本一致，非 `-local`）→ `verify`（复用 `ci.yml`）→ `prepare`（pack + 按版本提取 Release notes + artifact）→ `publish`（仅 push tag：npm Trusted Publishing + GitHub Release，已存在则跳过）。手动触发停在 `prepare`，只干跑 |
| 每日 03:00（北京时间）+ `workflow_dispatch` | `.github/workflows/nightly.yml` | 用 `latest` DSH 宿主复用 `ci.yml` + `pnpm audit --audit-level=high`；失败只告警，不阻塞发布 |

- `ci.yml` 的并发：PR 同号新运行取消旧运行；`main` / 手动 / 被调用运行每次独立、不取消。
- PR / 普通 job 只有 `contents: read`；`publish` job 单独声明 `contents: write` 与 `id-token: write`。
- `publish.yml` 是 npm Trusted Publishing 的 Workflow filename 信任目标，**不要改名或删除**，`npm publish` 必须留在该文件内。
- 公开仓库标准 runner 免费；诊断与发布 artifact 均 `retention-days: 7`。

## 本地等价命令

```bash
npm test                    # 单元 / 契约测试（约 5 秒，不需要 node_modules）
npm run test:integration    # 集成测试：真实宿主 API + Playwright UI
npm run e2e                 # 同上，兼容别名
npm run check:pack          # 在系统临时目录 npm pack 并校验 tarball 内容（不写 build/）
npm run pack                # 仅本地打包/发布流程使用，生成 build/*.tgz
```

### 集成测试的宿主

- 默认：本机桌面版 DSH（`LOCALAPPDATA\Programs\DeepSeek Harness`，可用 `DSH_APP_ROOT` 指定）。
- npm 宿主（CI 使用）：`DSH_CLI_JS=<dir>/node_modules/@deepseek-ai/dsh/lib/bin.js`，直接由当前 Node 启动，无需桌面安装。
- 安装固定版宿主：`node scripts/install-host.mjs 0.3.0-rc.4 <空目录>`（也可传 `latest`；脚本解析精确版本、校验安装版本）。
- CI 使用 Node 24.22.3 + `@deepseek-ai/dsh@0.3.0-rc.4`（`ci.yml` 的 `workflow_call.inputs.dsh_version` 默认值）。升级固定版只改该默认值。
- DSH 宿主要求 Node `^24.22.3 || >=26.13.1`；不要用更早的 24.x 推断可运行。
- 集成测试默认不启用真实 API 采样（`TOKEN_DASH_E2E_LIVE` 仅本地 opt-in）。

## 失败诊断

- 集成测试失败时下载 Actions 的 `integration-diagnostics` artifact：`.tmp/integration/host.log`（宿主输出）、`p2-current.png`、`p2-subscription.png`、`p3-board.png`、`p3-dark.png`。
- 本地复跑同一场景：`npm run test:integration`；临时文件在 `.tmp/integration*`，`--keep` 可保留 DSH_HOME。
- 发布失败：先看 `guard`（版本 / tag）与 `verify`；`publish` job 仅在 `push` tag 且 `ref_type == tag` 时运行，已存在的 npm 版本或 Release 会自动跳过。

## 选项（仓库设置，不在仓库文件）

- 默认不开启 `main` 分支保护，可直接提交；每次 push 都会自动跑完整 `ci.yml`。
- 若要“合并前必须全绿”：用分支保护 / ruleset 要求 PR，必需检查只选 `ci-gate`（被跳过的 job 不能被设为必需）。开启后直接 push `main` 会被 GitHub 拒绝。

## 相关文档

- 设计：[docs/plan/active/feature_ci_pipeline.md](plan/active/feature_ci_pipeline.md)
- 发布：[docs/release.md](release.md)、[`.agents/skills/dsh-token-dash-release/SKILL.md`](../.agents/skills/dsh-token-dash-release/SKILL.md)
- 参考仓库：[reference/README.md](../reference/README.md)
