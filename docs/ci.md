# CI 与 CD 操作指南

本地和远程运行相同脚本，各自判断结果。`git commit` 不触发 GitHub Actions；每次推送 `main` 都检查最新提交，合并 PR 不会自动升版或创建 tag。

## 触发与检查

| 入口 | 实际执行 |
|---|---|
| PR、push main（含纯文档） | `ci.yml` 的 `ci-gate`：Ubuntu、Node 24，依次执行 `npm test`、`npm run check:pack`。其他作业可能显示 skipped，不启动 Windows。 |
| Actions → ci → Run workflow | 选择要验证的分支，除快速检查外运行 Node 20 单测、固定版 DSH 的 Windows 集成。涉及 UI 或宿主时合并前补跑，核对提交 SHA。 |
| Actions → release → Run workflow | 校验版本、完整验证、生成包和说明，停在 `prepare`。不向 npm 或 GitHub 发布。 |
| 推送 `v*` tag | `publish.yml` 检查版本匹配且非 local，完整验证通过后准备资产并发布。详见[发布规程](release.md)。 |
| 每日北京时间 03:00 或手动 nightly | `nightly.yml` 调用 `integration.yml` 测 latest 宿主，并行执行 `pnpm audit --audit-level=high`。结果独立，不阻塞发布。 |

完整验证要求三项全部成功，不能只看快速检查。集成作业共享 `integration.yml`，在 Windows 上安装锁定的项目依赖、Chromium 和指定宿主。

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
- CI 使用 Node 24.22.3 + `@deepseek-ai/dsh@0.3.0-rc.4`；固定版本由 `ci.yml` 传给 `integration.yml`。
- DSH 宿主要求 Node `^24.22.3 || >=26.13.1`；不要用更早的 24.x 推断可运行。
- 集成测试默认不启用真实 API 采样（`TOKEN_DASH_E2E_LIVE` 仅本地 opt-in）。

## 失败诊断

- 集成测试失败时下载 Actions 的 `integration-diagnostics` artifact：`.tmp/integration/host.log`（宿主输出）、`p2-current.png`、`p2-subscription.png`、`p3-board.png`、`p3-dark.png`。
- 本地复跑同一场景：`npm run test:integration`；临时文件在 `.tmp/integration*`，`--keep` 可保留 DSH_HOME。
- 发布失败：先看 `guard`（版本 / tag）与 `verify`；`publish` job 仅在 `push` tag 且 `ref_type == tag` 时运行，已存在的 npm 版本或 Release 会自动跳过。

## 选项（仓库设置，不在仓库文件）

- 直接推送 `main` 是否允许由仓库设置决定，自动检查发生在推送之后，不会自动回滚提交。
- 若要“合并前必须全绿”：用分支保护 / ruleset 要求 PR，必需检查只选 `ci-gate`（被跳过的 job 不能被设为必需）。开启后直接 push `main` 会被 GitHub 拒绝。

## 相关文档

- 设计：[docs/design.md](design.md)「CI 与 CD：验证和发布分开」
- 发布：[docs/release.md](release.md)、[`.agents/skills/dsh-token-dash-release/SKILL.md`](../.agents/skills/dsh-token-dash-release/SKILL.md)
- 参考仓库：[reference/README.md](../reference/README.md)
