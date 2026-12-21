# CI 与 CD：运行路径和操作

本地测试和 GitHub CI 调用相同脚本，但各自从自己的环境重新执行。Commit 本身不触发 CI；push `main` 或 PR 会触发快速检查。只有维护者推送匹配版本的正式 tag，发布工作流才会继续发布。

## 1. 触发路径

```mermaid
flowchart TD
  A[本地提交] --> B{推送或创建 PR?}
  B -->|否| C[本地按改动范围验证]
  B -->|是: push main / PR| D[ci.yml: ci-gate]
  D --> E[Node 24 npm test] --> F[npm run check:pack] --> G[快速检查结果]
  H[Actions 手动运行 ci] --> I[快速检查 + Node 20 + Windows 集成]
  J[Actions 手动运行 release] --> K[版本 guard] --> L[完整验证] --> M[prepare: 生成包和说明]
  N[push 正式 v* tag] --> K
  L --> O{三项检查全 success?}
  O -->|否| P[停止，不准备发布]
  O -->|是且手动干跑| M
  O -->|是且正式 tag| M --> Q[npm + GitHub Release]
  R[维护者按需巡检 latest] --> I
```

### 流程说明

- **快速检查**：单个 Ubuntu job，执行 Node 24 单测和 tarball 内容校验。成功不代表 UI / 宿主集成已验证。
- **完整验证**：在快速检查之外，补 Node 20 单测和 Windows 固定版 DSH 集成。三项需全部成功；失败、取消或意外跳过都不能通过发布门禁。
- **正式发布**：tag 必须和 `package.json` 版本一致且不是 local 版本。tag 验证通过才生成发布资产并发布；手动 release 只干跑到 prepare。
- **按需 latest 巡检**：不再配置 nightly。维护者需要确认新 DSH 兼容性时，手动运行完整 CI 并选择 latest 宿主；此操作不发布。
- **普通 push**：每次 push main 都检查，含纯文档变更；默认不自动创建 tag。分支保护是否强制 PR / 检查通过由 GitHub 仓库设置决定。

## 2. CI 时序

### 快速检查：PR 与 main

```mermaid
sequenceDiagram
  participant D as 开发者
  participant G as GitHub
  participant C as ci.yml / Ubuntu
  D->>G: push main 或提交 PR
  G->>C: 启动 ci-gate
  C->>C: Node 24 npm test
  C->>C: npm run check:pack
  C-->>G: ci-gate success / failure
  G-->>D: 显示本次提交检查结果
```

### 完整验证与发布

```mermaid
sequenceDiagram
  participant M as 维护者
  participant P as publish.yml
  participant C as ci.yml
  participant I as integration.yml / Windows
  participant R as npm 与 GitHub Release
  M->>P: 手动干跑，或推送正式版本 tag
  P->>P: guard 校验 tag 与 package.json
  P->>C: verify 请求 full=true
  par Ubuntu 轻量门禁
    C->>C: Node 24 单测 + 包内容校验
  and Node 兼容性
    C->>C: Node 20 单测
  and 宿主集成
    C->>I: 固定 DSH + Chromium + 集成测试
  end
  C->>C: full-gate 检查三项均为 success
  C-->>P: 完整验证结果
  alt 手动干跑
    P->>P: 生成包和 Release notes，停在 prepare
    P-->>M: 返回干跑结果，不发布
  else 正式 tag 且验证成功
    P->>R: 发布 npm 包并创建 GitHub Release
    R-->>P: 发布结果
    P-->>M: 返回发布状态
  else 任一检查失败或未通过
    P-->>M: 停止，不准备或发布资产
  end
```

## 3. 本地与远程命令

两边调用同一测试脚本，本地便于快速迭代，GitHub 在干净 runner 上独立复验。纯文档变更可按项目协作规则跳过本地测试，但 push 后仍会触发快速检查。涉及 UI 或宿主链路时，建议合并前手动跑完整 CI。

```bash
npm test                    # 单元 / 契约测试（不需要 node_modules）
npm run test:integration    # 真实宿主 API + Playwright UI
npm run e2e                 # test:integration 兼容别名
npm run check:pack          # 临时目录打包并校验内容，不写 build/
npm run pack                # 仅显式本地打包时生成 build/*.tgz
```

## 4. 集成环境与诊断

- 默认本地宿主为桌面版 DSH（`LOCALAPPDATA\Programs\DeepSeek Harness`，可用 `DSH_APP_ROOT` 指定）。CI 用 npm 宿主，通过 `DSH_CLI_JS=<dir>/node_modules/@deepseek-ai/dsh/lib/bin.js` 启动。
- CI 当前使用 Node 24.22.3 与 DSH `0.3.0-rc.4`。DSH 要求 Node `^24.22.3 || >=26.13.1`。按需 latest 巡检仅改变宿主版本。
- 集成测试默认不启用真实 API 采样；`TOKEN_DASH_E2E_LIVE` 仅本地 opt-in。
- 集成失败时下载 `integration-diagnostics` artifact，查看 `.tmp/integration/host.log` 和截图。可用 `npm run test:integration` 本地复跑；`--keep` 可保留 DSH_HOME。
- 发布失败先查看 `guard` 和 `verify`。npm 版本或 GitHub Release 已存在时发布步骤按工作流规则跳过。

## 5. 仓库设置与安全边界

- PR 和普通 job 仅需 `contents: read`；发布 job 独立申请 `contents: write` 与 `id-token: write`。
- `publish.yml` 是 npm Trusted Publishing 信任的 workflow 文件名，不能随意改名或删除；`npm publish` 必须留在该文件。
- 如要强制合并前检查全绿，配置 ruleset 要求 PR，并将 `ci-gate` 设为必需检查；该设置不在仓库文件中。
- 相关资料：[设计说明](design.md)「CI 与 CD」；[发布规程](release.md)。
