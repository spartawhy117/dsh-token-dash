# CI 流水线：PR 门禁、主干验证、夜间宿主与 tag 发布

> 状态：待验收（2026-12-21 实施完成、本地验证通过；待提交推送后观察 GitHub Actions）<br>
> 创建时间：2026-12-21<br>
> 更新时间：2026-12-21（实施完成并在本地验证：`npm test` 300 项、`check:pack`、桌面宿主与 npm 宿主两条集成测试；待提交推送后观察 GitHub Actions）<br>
> 关联逻辑根：`dsh-token-dash`（`.github/workflows/`、`scripts/`、`package.json`、`docs/`）<br>
> 关联资料：[`reference/README.md`](../../reference/README.md)（5 个本地参考仓库）、[`docs/release.md`](../../release.md)、[`docs/design.md`](../../design.md)、CE `local-to-ci-testing-and-packaging-guide.md`

## 〇、前置依赖 / 代码探查事实

### 已明确

- 现有 `.github/workflows/ci.yml` 只监听 `pull_request`、`workflow_dispatch`、`workflow_call`；无 `push: main`；job 为 Node 20 / 24 的 `test`（`npm test`）与 `check:pack`。本地 `npm test` 299 项全过，约 5.1 秒；28 个单测文件，不需要 `node_modules`。
- 现有 `publish.yml` 与 `release.yml` 都监听 tag `v*` + `workflow_dispatch`，都先 `uses: ./ci.yml` 做 verify，但两者各自独立：同一次 tag 会跑两遍 CI；`publish.yml` 有 tag 与版本校验，`release.yml` 没有；`workflow_dispatch` 可以绕过 tag 校验直接发布；发布 job 之间可能一边成功一边失败。
- `scripts/e2e.mjs`（2172 行）覆盖真实宿主 HTTP API 断言与 Playwright UI 断言；当前宿主定位写死 `LOCALAPPDATA\Programs\DeepSeek Harness\DeepSeek Harness.exe` 与 `resources\app.asar` 内的 `dsh-desktop-host/lib/cli.js`，`startWeb` 以 `exe --expose-internals cli.js` 启动；本地 `npm run e2e` 实测 45.7 秒通过；它尚未进入 CI。
- 本地探针验证了 npm 版宿主可替代桌面版：安装 `@deepseek-ai/dsh@0.3.0-rc.4` 共 663 个包、59 秒；其 `engines` 为 `^24.22.3 || >=26.13.1`；`node lib/bin.js --profile web --port 0 --no-open` 能启动并响应；`dsh plugin --profile web add link:<repo>` 能装本插件；只把宿主启动改为 `process.execPath + lib/bin.js` 的临时副本，在 Node 24.22.3 下 43.2 秒通过全部断言。该探针未入库。
- 仓库为公开仓库，`main` 当前无分支保护、无 ruleset；最近提交以直接推 `main` 为主；`pnpm-lock.yaml` 存在（pnpm 10.32.1），`package.json` 无 `packageManager` 字段，无 lint / typecheck 脚本；devDependencies 只有 `playwright@1.64.1`。
- 发布工作流文件名的约束（2026-12-21 实施前核对）：npm Trusted Publishing 的 Workflow filename 字段是必填，v2.8.2 的 `publish.yml` 发布运行证实当前信任的是 `publish.yml`；npm 文档说明 `workflow_call` 时校验调用方的 workflow 名。因此单发布流水线必须保留文件名 `publish.yml`，且 `npm publish` 必须直接写在该文件内；不能改名 `release.yml`，也不能把非发布 job 放到被调用的 workflow 里代为发布。
- 参考结论：cc-switch 的 `ci-gate` 以 `if: always()` 汇总 `success|skipped`，并由分支保护只设一个必需检查；PR 与 main 共用一份 `ci.yml`；cc-switch 没有 `workflow_call`，而 dsh-computer-use-win 的 `release.yml` 复用 `ci.yml`、Argus 的 `check.yml` 也可被 `workflow_call` 复用；irori 用路径过滤决定 PR 跑哪些平台，但把额外平台与长尾检查放在 nightly。

### 待对齐

- `main` 是否开启分支保护：本方案默认**不开启**（保留直接提交 `main`），开启后把 `ci-gate` 设为必需检查会阻止直接 push，必须改走 PR（见 §八 D-01）。

## 一、需求

| ID | 优先级 | 需求 / 边界 / 风险 | 成功信号 |
|---|---|---|---|
| REQ-01 | P0 | PR 一律运行完整检查：Node 20 / 24 单测、`check:pack`、集成测试（Windows + 固定 DSH 宿主），并用 `ci-gate` 汇总为唯一必需检查 | PR 上四个检查的真实状态都出现；任一失败或取消时 `ci-gate` 失败；全部成功或按规则跳过时通过 |
| REQ-02 | P0 | `push: main` 运行同一套完整检查；非 PR 运行保留全部提交，每个提交的 CI 记录都可查 | 连续两次 push main 各自有独立运行，旧运行不被取消 |
| REQ-03 | P0 | 集成测试可在 GitHub 托管 runner 上无桌面安装运行：用 npm 版 DSH、Windows runner、固定版本；本地仍可回退桌面版 | `windows-latest` 上 `npm run test:integration` 通过；本地 `DSH_CLI_JS` 与 `DSH_APP_ROOT` 两条宿主路径都能跑 |
| REQ-04 | P0 | 发布只由 tag 触发：一个 `publish.yml`（保留文件名以匹配 npm Trusted Publishing）先复用 `ci.yml` 验证，再校验 tag 与 `package.json` 版本、打包、生成 notes、发布 npm 与 GitHub Release；手动触发只做干跑 | 推 tag 后只出现一个发布 workflow；任一 verify 失败不发布；版本不一致 / `-local` 立即失败；manual dispatch 只上传 artifact |
| REQ-05 | P1 | 新增 nightly：每日 03:00（北京时间）与手动触发的 latest DSH 宿主兼容检查 + 依赖审计；不进入发布门禁 | nightly 失败不阻止 tag 发布，但能在 Actions 与通知里看见 |
| REQ-06 | P1 | 术语与命令统一为“集成测试”：脚本改名 `scripts/integration.mjs`，主命令 `npm run test:integration`，保留 `npm run e2e` 兼容别名 | `rg` 不再把主文档写成“e2e 端到端”；旧别名仍可用 |
| REQ-07 | P1 | 文档记录固定流程：新增 `docs/ci.md`；同步 README、发布文档 / skill、AGENTS 与设计文档的路径和命令 | 新人只看 `docs/ci.md` 能复述触发、检查、本地等价命令与发布步骤 |
| REQ-08 | P0 | 权限与安全：PR 工作流只读；`id-token: write` 与 `contents: write` 只给发布 job；不引入 secrets，不跑真实 API 采样 | workflow 权限声明与 job 权限可逐项核对；PR 运行无发布权限 |
| BND-01 | 边界 | 不改插件运行行为：不改 `client.js` / `index.js` / `src/` 的逻辑，只允许测试脚本、脚本注释与文档改动 | 单测与集成测试继续通过，`package.json#files` 内容不变 |
| BND-02 | 边界 | 不引入 lint / typecheck / format 工具；不加多平台单测矩阵、路径过滤或分片 | CI 里不出现新 lint 命令；PR 运行固定为三个检查 job |
| BND-03 | 边界 | 不增加 npm / GitHub Release 之外的发布目标（不做签名、SBOM、winget、官网、R2 镜像） | 发布 workflow 只产出 tarball 与 GitHub Release |
| BND-04 | 边界 | 不在 CI 运行 L4 真实 API 采样；`TOKEN_DASH_E2E_LIVE` 保持默认关闭，不使用真实 Key | 集成测试默认只走 npm registry 的更新检查与宿主 API |
| BND-05 | 边界 | 不把分支保护写进仓库文件；是否保护 `main` 由 GitHub 仓库设置人工决定（见 §八 D-01） | 仓库内没有保护配置提交；文档写清两种模式的影响 |
| BND-06 | 边界 | 实施 CI 与文档；不改版本号、不打包、不打 tag、不执行正式发布 | 工作区无版本号 / CHANGELOG / tarball / tag 变更；发布只在下次人工发版推 tag 时由流水线触发 |
| BND-07 | 边界 | 本次不把 action 固定到 commit SHA；使用当前主版本标签（`checkout@v7` / `setup-node@v7` / `upload-artifact@v7` / `download-artifact@v8` / `pnpm/action-setup@v6`） | workflow 不新增 SHA 引用；后续可单独做供应链加固 |
| RSK-01 | 风险 | npm 版 DSH 在 `windows-latest` 上的首次实跑仍可能因 pnpm / 原生依赖 / Node 版本失败；本地探针不是 CI 证明 | 实施后首次 PR / main 运行通过；失败时记录命令、Node 版本与宿主版本；先修环境再改断言 |
| RSK-02 | 风险 | 公开仓库标准 runner 免费，但 artifact / cache 有额度；集成失败日志与 tarball 可能累积 | 诊断 artifact 与 release artifact 都设 `retention-days: 7`；只上传必要文件 |
| RSK-03 | 风险 | `workflow_call` 的 `inputs` 与 gate 语义容易写错（默认值、取消、跳过） | 用一次真实 PR 与一次故意失败的测试验证 gate；本地 `yaml.safe_load` 检查语法 |
| RSK-04 | 风险 | 发布 job 重跑时 npm 版本已存在或 GitHub Release 已存在，导致二次失败或重复 | 发布前查询版本 / Release；存在则跳过并记录 notice，允许部分失败后重跑补齐 |
| RSK-05 | 风险 | 宿主版本升级（nightly latest）破坏集成测试，但不影响已固定版本的 PR / 发布 | nightly 只告警；固定版在 `inputs.dsh_version` 默认值与 `scripts/install-host.mjs` 一处升级 |

## 二、设计方案

### 2.1 结构

#### 现状（同一条实例：改代码 → PR → tag → 发布）

```mermaid
sequenceDiagram
  autonumber
  participant D as 开发者
  participant G as GitHub
  participant C as ci.yml
  participant R as release.yml / publish.yml
  participant P as npm / GitHub Release
  D->>G: 日常直接 push main
  G-->>D: 不触发任何检查
  D->>G: 开 PR
  G->>C: pull_request
  C-->>G: Node 20/24 单测 + check:pack
  D->>G: push tag vX.Y.Z
  G->>R: release.yml 与 publish.yml 并行
  R->>C: 各自 workflow_call verify
  C-->>R: Node 20/24 单测 + check:pack
  R->>P: npm publish / 创建 GitHub Release（互不依赖）
  Note over D,R: 集成测试只在本地 npm run e2e 吃过，CI 没有记录
```

```mermaid
flowchart TD
  A["改动完成"] --> B{"提交方式"}
  B -->|"直接 push main"| C["无自动检查"]
  B -->|"开 PR"| D["ci.yml：Node 20/24 单测 + check:pack"]
  D --> E{"检查通过？"}
  E -->|"否"| F["PR 标红，修改后再推"]
  E -->|"是"| G["可合并（无 gate、无必需检查）"]
  C --> H["push tag vX.Y.Z"]
  G --> H
  H --> I["release.yml 与 publish.yml 各自 verify"]
  I --> J{"verify 通过？"}
  J -->|"是"| K["npm publish / GitHub Release"]
  J -->|"否"| L["各自失败；可能一边已发布"]
  M["集成测试 npm run e2e"] -.->|"只在本地，未进 CI"| H
```

读法：现状的问题是主干无检查、PR 只有单测与 pack、发布拆成两条独立流水线、集成测试无 CI 记录。

#### 目标（同一实例）

```mermaid
sequenceDiagram
  autonumber
  participant D as 开发者
  participant G as GitHub
  participant C as ci.yml
  participant N as nightly.yml
  participant R as publish.yml
  participant P as npm / GitHub Release
  D->>G: 开 PR（或 push 分支）
  G->>C: pull_request / push main
  C->>C: unit(Node 20/24) ∥ pack ∥ integration(windows, DSH 0.3.0-rc.4)
  C-->>G: ci-gate（成功或跳过通过；失败或取消拦下）
  G-->>D: 绿灯合并 / 红灯修复
  D->>G: push tag vX.Y.Z
  G->>R: publish.yml
  R->>R: guard：tag 与 package.json 版本一致且非 -local
  R->>C: workflow_call verify
  C-->>R: unit + pack + integration 全部通过
  R->>R: pack + 按版本生成 release notes
  R->>P: 仅 push tag：npm publish（不存在时）+ GitHub Release（不存在时）
  G->>N: 每日 03:00 / 手动
  N->>C: workflow_call（dsh_version=latest）
  N->>N: pnpm audit --audit-level=high
```

```mermaid
flowchart TD
  A["触发事件"] --> B{"事件"}
  B -->|"pull_request"| C["ci.yml"]
  B -->|"push main"| C
  B -->|"tag v*"| S["publish.yml"]
  B -->|"schedule / workflow_dispatch"| N["nightly.yml"]
  C --> U["unit：Node 20 + 24"]
  C --> K["pack：check:pack"]
  C --> I["integration：windows-latest + 固定 DSH"]
  U --> G["ci-gate：全部 upstream 为 success 或 skipped"]
  K --> G
  I --> G
  G -->|"PR 失败或取消"| X["PR 红；修复或重跑"]
  G -->|"PR 全绿"| M["可合并 / 走完评审"]
  G -->|"main"| MM["主干绿灯；失败即修"]
  S --> GD["guard：版本 / tag"]
  GD --> V["verify：workflow_call ci.yml"]
  V --> PREP["prepare：pack + release notes + artifact"]
  PREP --> Q{"push tag 且 verify 全绿？"}
  Q -->|"是"| PUB["publish：npm（不存在时）+ GitHub Release（不存在时）"]
  Q -->|"否：手动干跑"| DRY["只上传 artifact，不发布"]
  Q -->|"否：验证失败"| H["不发布"]
  N --> NC["host-latest：workflow_call ci.yml"]
  N --> AUD["audit：pnpm audit"]
  NC --> NO["只告警，不阻塞 PR / tag"]
```

读法：目标里 PR 与 main 走同一套 `ci.yml`（包括集成测试）；`ci-gate` 是唯一门禁汇总；tag 只触发一个 `publish.yml`，先 `guard` 再复用 `ci.yml` verify；手动发布只干跑。nightly 用 `workflow_call` 复用同一套集成测试，但宿主改为 latest 且不设门禁。

### 2.2 关键签名 / 字段

| 文件 / 层 | 触发 / 输入 | Jobs / 输出 | 约束 |
|---|---|---|---|
| `.github/workflows/ci.yml` | `pull_request`、`push`（`branches: [main]`）、`workflow_dispatch`、`workflow_call`（`inputs.dsh_version` 可选，默认 `0.3.0-rc.4`） | `unit`（矩阵 Node 20/24）、`pack`、`integration`（`windows-latest`）、`gate`（`name: ci-gate`，`needs` 前三个，`if: always()`） | 顶层 `permissions: contents: read`；`gate` 的 `permissions: {}`；PR 同组取消旧运行，main/手动/被调用运行每次独立且不取消 |
| `.github/workflows/publish.yml`（`name: release`） | `push` tag `v*`；`workflow_dispatch`（**干跑**） | `guard` → `verify`（`uses: ./ci.yml`）→ `prepare` → `publish`（仅 `event_name == 'push' && ref_type == 'tag'`） | 顶层 `contents: read`；`publish` 单独 `contents: write` + `id-token: write`；`concurrency` 区分事件名与 ref_name；不取消；**文件名保持 `publish.yml` 且 `npm publish` 直接在该文件内执行**（npm Trusted Publishing 信任该文件名） |
| `.github/workflows/nightly.yml` | `schedule`（`0 19 * * *`，即北京时间 03:00）、`workflow_dispatch` | `host-latest`（`uses: ./ci.yml`，`with: dsh_version: latest`）、`audit`（`pnpm audit --audit-level=high`） | 顶层 `contents: read`；失败不阻塞发布 |
| `scripts/install-host.mjs` | `node scripts/install-host.mjs <spec> <dir>`；`spec` 为精确版本或 dist-tag（`latest`） | 在 `<dir>` 写入临时 `package.json` 并 `npm install` 宿主，校验安装版本 | `<dir>` 必须为空 / 不存在；每次新建；不污染用户 profile；`npm install --ignore-scripts --no-audit --no-fund` |
| `scripts/integration.mjs`（由 `e2e.mjs` 改名） | 环境：`DSH_CLI_JS`（npm 宿主 bin）优先；否则 `DSH_APP_ROOT`（桌面宿主目录，默认 `LOCALAPPDATA`） | 启动 web host，跑真实 HTTP API 与 Playwright UI 断言；诊断写 `.tmp/integration/` | npm 宿主用 `process.execPath + lib/bin.js`，不传 `--expose-internals`；桌面宿主保持原参数；`env` 仍设置 `DSH_HOME` 为临时目录 |
| `package.json#scripts` | — | `test` 不变；新增 `test:integration: node scripts/integration.mjs`；`e2e` 保留为同一命令的别名；`pack` / `check:pack` 不变 | 另加 `packageManager: pnpm@10.32.1`，CI 的 `pnpm/action-setup` 不再传 `version`，由该字段读取；`engines.node >= 20` 不变（集成 job 另用 Node 24.22.3） |
| CI 环境变量 | — | `DSH_CLI_JS=<runner.temp>/dsh-host/node_modules/@deepseek-ai/dsh/lib/bin.js`；Node 24.22.3；`pnpm exec playwright install chromium`；`pnpm install --frozen-lockfile` | 仅 `integration` job 安装依赖与浏览器；`unit` / `pack` 不装 `node_modules` |
| 发布权限 / secrets | — | 发布 job 用 GitHub OIDC 进行 npm Trusted Publishing；`GITHUB_TOKEN` 创建 Release、查询已有版本 / Release | 不引入 NPM_TOKEN 或任何新 secret；PR / 普通 job 无发布权限；npm Trusted Publishing 当前信任 `publish.yml`（不删除 / 不改名） |

### 2.3 数据约束与运行不变量

| 项 | 约束 |
|---|---|
| 宿主版本 | PR / main / 发布固定 `0.3.0-rc.4`（`ci.yml` 的 `inputs.dsh_version` 默认值也在此处）；nightly 显式传 `latest`；升级固定版只改默认值一处 |
| Node 版本 | unit：20、24；integration：`24.22.3`（满足 `@deepseek-ai/dsh` 的 `^24.22.3 || >=26.13.1`）；不要用本地常见的 24.19 推断 npm 宿主可跑 |
| 包管理器 | 仓库只有 `pnpm-lock.yaml`；integration job 用 `pnpm/action-setup@v4`（不传 `version`，自动读 `package.json#packageManager`）+ `pnpm install --frozen-lockfile`；unit / pack 仍用 `npm` 脚本，无需安装 |
| 并发组 | `ci.yml`：PR 用 `pr-<号码>` 并取消旧运行；其他事件用 `github.run_id` 且不取消。`publish.yml` 用 `publish-<event_name>-<ref_name>` 且不取消，使干跑不会取消正式发布 |
| 版本 / tag | 发布 guard 要求 `GITHUB_REF_TYPE == tag` 时 `GITHUB_REF_NAME == v + package.json.version`；任何事件下都拒绝 `-local` 版本；版本含 `-` 的预发布 npm 发布仍加 `--tag next` |
| 制品与缓存 | 诊断 artifact 仅在失败时上传（`.tmp/integration`，`retention-days: 7`）；release artifact 只含 `build/*.tgz` 与 `build/release-notes.md`，同样 7 天；不缓存 `node_modules` |
| 幂等 | 发布 job 先 `npm view <pkg>@<version>` 与 `gh release view v<version>`；已存在则跳过并输出 notice，支持部分失败后的安全重跑 |
| 安全 | 不在 PR 使用 `pull_request_target`；不 checkout 后再执行不可信 PR 的代码到特权 job；PR 只读；发布 job 才具备写权限 |

### 2.4 关键陷阱

| 项 | 约束 |
|---|---|
| `ci-gate` 不能省 `if: always()` | 上游失败时 gate 会被跳过，而跳过的 job 在 GitHub 看来等于通过；gate 必须始终运行，并对 `needs.*.result` 逐项要求 `success|skipped` |
| `ci-gate` 需被设为分支保护的唯一必需检查 | 各 job 会按事件或后续路径过滤而跳过，不能逐个设为必需；只把 `ci-gate` 设必需，跳过即正常通过 |
| `workflow_call` 的并发组不能包含 `github.workflow` | 被调用时 `github.workflow` 是调用方名字，`publish` / `release` / 其他调用可能互相干扰；只按 PR 号或 `run_id` 分组 |
| PR 取消旧运行与 main 保留旧运行不能共用一套分组 | PR 连推要取消旧运行；main / 手动 / 发布必须每个提交各有一份记录；共用组会挤掉排队或取消正在跑的运行 |
| 不能删除或改名 `publish.yml` | npm Trusted Publishing 的 Workflow filename 指向 `publish.yml`；单发布流水线继续使用该文件名、`npm publish` 留在文件内。手动触发的 `workflow_dispatch` 改为只干跑：`publish` job 仅在 `push` 且 `ref_type == tag` 时运行 |
| 直接 push `main` 与分支保护的冲突 | 一旦把 `ci-gate` 设为 `main` 的必需检查，未通过检查的直接 push 会被拒绝（`GH006`），等于强制改走 PR；本方案默认不开启，是否开启由仓库设置决定 |
| npm 宿主与桌面宿主的参数不同 | npm 宿主用 `process.execPath + lib/bin.js`，不需要 `--expose-internals`；桌面宿主仍用 `exe --expose-internals app.asar/.../cli.js`；不要把两套参数混在一条命令里 |
| `pnpm/action-setup` 的 `version` 与 `packageManager` 冲突 | 两者同时指定且不一致会报错；二者只能取一个。本方案用 `packageManager: pnpm@10.32.1`，workflow 不传 `version`（pnpm/action-setup@v4 直接读取 package.json） |
| `dsh plugin ... add` 内部调用 pnpm | integration runner 必须先装 pnpm；否则宿主能启动但插件装不上，错误出现在 profile 初始化阶段 |
| Playwright 浏览器 | integration job 必须安装 chromium；`resolveChromium()` 依赖 `chromium.executablePath()` 或 `LOCALAPPDATA` 扫描；CI 上先 `pnpm exec playwright install chromium` 再跑脚本 |
| 发布 job 可能部分成功 | npm 已发布但 GitHub Release 失败时，重跑要能继续：先查 `npm view` 与 `gh release view`，已存在则跳过；不要用强制覆盖 |
| 手动干跑的边界 | 手动 `release` 会在当前 ref 上跑完整 verify、pack 与 release notes，并上传 artifact；不会发 npm 或 GitHub Release；若当前版本块在 CHANGELOG 中不存在，干跑会失败（属于预期校验） |
| publish guard 必须先于 verify | 版本不一致 / `-local` 应在花时间装宿主、跑集成测试之前失败；仅把手动干跑作为有意例外 |

### 2.5 观测与诊断

- `ci-gate` 日志打印所有上游 job 的 result，失败时能直接看出被哪个 job 拦住；job 名固定为 `ci-gate`，分支保护引用它。
- 集成测试失败时上传 `.tmp/integration/`（`host.log`、`p3-dark.png` 及后续新增的截图）；`retention-days: 7`，避免占用公开仓库的 artifact 额度。
- `publish.yml` 的 `guard`、`prepare` 都输出清晰的错误 / `::notice::`：版本不一致、缺少 CHANGELOG 版本块、已存在的 npm 版本或 Release 都能在日志里看到。
- nightly 失败只产生 Actions 失败与通知，不修改仓库、不自动建 issue；最新宿主失败与依赖审计结果都留在该 run 里。

### 2.6 对开发者与贡献者的约定

- 日常小改动：可直接提交 `main`（默认无分支保护）；push 后自动跑完整 CI。建议先本地 `npm test`，涉及宿主 API / UI 时再本地跑 `npm run test:integration`。
- 需要合并前证据或外部贡献：开短分支 → PR → 等 `ci-gate` 通过后再合；PR 默认运行集成测试，不加标签/路径过滤。
- 若开启分支保护：所有改动必须走 PR，`ci-gate` 必过，直接推 `main` 会被拒绝；这条属于仓库设置，不在 workflow 文件里。
- 发布：合并代码不等于发布；推 `vX.Y.Z` tag 只触发一个发布 workflow（`publish.yml`），tag 前本地是否跑测试不再决定能否发布，runner 会重跑全套。
- 手动触发 `release`/`publish` workflow（Actions → Run workflow）只干跑：验证 + 打包 + notes + artifact，不发布；它不用于正式发版。

## 三、实现要点

### 3.0 最终改动总览

| ID | 类型 | 文件 | 开发改动说明 |
|---|---|---|---|
| CHG-01 | 修改 | `.github/workflows/ci.yml` | 增加 `push: main` 与 `workflow_call.inputs.dsh_version`；新增 `integration` job（Windows、pnpm、Playwright、npm 宿主）；新增 `gate` job（`ci-gate`）；并发策略改为 PR 取消 / 非 PR 不取消；保留 unit 与 pack |
| CHG-02 | 修改 | `.github/workflows/publish.yml` | 保留文件名（npm Trusted Publishing 信任它）；`guard` 校验版本；`verify` 复用 `ci.yml`；`prepare` 打包 + notes + artifact；`publish`（npm + GitHub Release，幂等）仅在 push tag 运行；`workflow_dispatch` 干跑 |
| CHG-03 | 删除 | `.github/workflows/release.yml` | 职责并入 `publish.yml`；不再保留独立发布入口；修订原计划「删除 publish.yml」以兼容 npm Trusted Publishing |
| CHG-04 | 新增 | `.github/workflows/nightly.yml` | 每日 + 手动；`host-latest` 调用 `ci.yml`（`dsh_version: latest`）+ `audit`（`pnpm audit --audit-level=high`） |
| CHG-05 | 新增 | `scripts/install-host.mjs` | 固定版本 / dist-tag 的 DSH npm 宿主安装到临时目录并校验安装版本 |
| CHG-06 | 修改 / 重命名 | `scripts/e2e.mjs` → `scripts/integration.mjs` | 支持 `DSH_CLI_JS`（npm 宿主）并与桌面宿主分支共存；启动参数按宿主类型选择；写 `.tmp/integration/host.log`；截图写到 `.tmp/integration/`；保留 `--keep` |
| CHG-07 | 修改 | `package.json` | 增加 `test:integration`，`e2e` 保留为别名；增加 `packageManager: pnpm@10.32.1` |
| CHG-08 | 文档 | `docs/ci.md`（新增）、`README.md`、`README.en.md`、`AGENTS.md`、`docs/release.md`、`docs/design.md`、`docs/update-testing.md`、`.agents/skills/dsh-token-dash-release/SKILL.md`、`tools/mock/AGENTS.md`、`tools/preview/README.md` | 记录 CI 触发 / 检查 / 本地命令 / 发布流程；统一“集成测试”术语与 `scripts/integration.mjs` 路径；`e2e` 只作兼容别名 |
| CHG-09 | 配置（人工） | GitHub 仓库设置（不在仓库文件） | 可选：分支保护 / ruleset 只要求 `ci-gate`；是否开启由用户决定（§八 D-01）；不开启则保留直接 push main |

实施结果（2026-12-21）：CHG-01~08 已落地；新增 `test/unit/install-host.test.mjs`（1 例）。本地验证：`npm test` 300 项全过、`npm run check:pack` 通过（25 文件 / 267445 字节）、桌面宿主与 npm 宿主（Node 24.22.3 + DSH 0.3.0-rc.4）的集成测试均通过。GitHub Actions 实际运行待提交推送后核对。`CHG-02/03` 相对原计划修订：发布 workflow 保留文件名 `publish.yml`、删除 `release.yml`。

## 四、不改动 / 边界

- `BND-01`：插件运行逻辑不动；不改 `client.js`、`index.js`、`src/` 的逻辑（仅允许 CHG-06 涉及的 `index.js` 注释中测试脚本路径同步）。
- `BND-02`：不引入 lint / typecheck / format，不做多平台单测矩阵、PR 路径过滤、测试分片；PR 固定跑 unit（2 个 Node）/ pack / integration。
- `BND-03`：不发布 npm 与 GitHub Release 以外的产物；不做签名、公证、SBOM、winget、官网、R2 镜像。
- `BND-04`：CI 不启用 `TOKEN_DASH_E2E_LIVE`，不读取、不注入真实 API Key。
- `BND-05`：不提交 GitHub 分支保护 / ruleset 配置；仅在文档写清可选设置与影响。
- `BND-06`：本轮实施 CI / workflow 与相关脚本、文档；不改版本号、不打包、不打 tag、不发布。
- `BND-07`：不把 action 固定到 commit SHA；不重构 `scripts/release-notes.mjs` 与 `check-pack.mjs`。

## 五、验收要点

| 项 | 来源 | 验证方式 | 结果 |
|---|---|---|---|
| PR 触发 unit（Node 20、24）+ pack + integration，四个 job 全部出现；`ci-gate` 只在三者成功或跳过时通过 | REQ-01 | 实施后开测试 PR；先故意让一条单测失败，确认 gate 红；再让一条集成断言失败，确认 gate 红；恢复后 gate 绿 | 待实施 |
| PR 连推取消旧运行；`push main` 的两次连续提交各自保留运行记录 | REQ-02 | 观察 Actions 中同 PR 的旧运行被取消、main 的两次运行均存在 | 待实施 |
| 集成测试在 `windows-latest` 上通过：使用 npm DSH 固定版、Node 24.22.3、Playwright chromium；不依赖桌面安装 | REQ-03 / RSK-01 | 首次 CI 运行日志；本地用 `DSH_CLI_JS` 与桌面默认两条路径各跑一次 | 本地探针通过；CI 待实施后实跑 |
| tag 只触发一个 `publish.yml`；`guard` 校验版本与 tag；`verify` 通过后才 `publish`；版本不一致 / `-local` 失败 | REQ-04 / RSK-04 | 临时分支用不一致版本测试 guard；用真实 tag 的下一步发布验收；dry-run dispatch 检查 artifact 且无 npm / Release 变更 | 待实施 |
| 手动 `workflow_dispatch` 只上传 artifact，不执行 npm publish 与 GitHub Release | REQ-04 | 手动触发后检查 npm 版本列表、Releases 与 artifact | 待实施 |
| nightly 可手动触发，`host-latest` 使用 `latest`，audit 运行；失败不阻塞发布 | REQ-05 / RSK-05 | 手动触发 nightly；检查 `ci.yml` 的 `dsh_version=latest` 与失败通知 | 待实施 |
| `npm run test:integration` 与 `npm run e2e` 都指向 `scripts/integration.mjs`；旧路径在活跃文档中不再作为主命令出现 | REQ-06 | `rg` 搜索 + `npm test` 300 项通过（含新增 install-host 1 例）；旧路径仅留在历史 plan 与兼容别名 | 待实施 |
| `docs/ci.md` 与 README / 发布文档 / skill / AGENTS / 设计文档一致 | REQ-07 | 人工逐项对照触发、job、命令、单 release workflow | 待实施 |
| PR / 普通 job 无写权限；发布 job 只在运行期声明 `id-token: write` 与 `contents: write`；无新增 secrets | REQ-08 | `yq`/文本检查 workflow 权限；检查仓库 Secrets 无新增 | 待实施 |
| 现有单测与 `check:pack` 在方案实施后仍通过 | 全局质量门槛 | `npm test`（299 项）、`npm run check:pack` | ✅ 本地通过（300 项 / 25 files） |
| action 主版本为当前可用版本（checkout v7、setup-node v7、upload-artifact v7、download-artifact v8、pnpm/action-setup v6） | RSK-03 | 已用 `gh api repos/<owner>/<repo>/tags` 核对（2026-12-21）；workflow 使用主版本标签，不固定 SHA | ✅ 已核对 |
| 插件运行行为不变：`client.js` / `index.js` / `src/` 逻辑未改，`package.json#files` 未变 | BND-01 | 实施后核对 diff；`npm test`（300 项）/ `npm run test:integration`（两条宿主）通过；`index.js` 仅改注释 | ✅ 本地通过 |
| CI 未引入 lint / typecheck / format，未加多平台矩阵、路径过滤、分片；PR 固定为 unit（2 个 Node）/ pack / integration | BND-02 | 检查 workflow 文件；PR 运行列表 | 待实施 |
| 发布只产出 tarball 与 GitHub Release，无签名 / SBOM / winget / 官网 / R2 | BND-03 | 检查 `publish.yml` 步骤与产物 | 待实施 |
| CI 不启用真实 API 采样，未引用真实 Key / 新 secret | BND-04 | 检查 workflow 与环境变量 / Secrets；`TOKEN_DASH_E2E_LIVE` 仅本地 opt-in | 待实施 |
| 分支保护 / ruleset 配置未进入仓库文件；是否开启由用户决定 | BND-05 | 检查仓库只有文档方案，无保护配置文件 | 待实施 |
| 未改版本号、未打 tag、未执行正式发布 | BND-06 | `git status` 与改动文件列表核对；`npm run check:pack` 只在系统临时目录打包；无 `build/*.tgz` 进入提交 | 待提交核对 |
| action 主版本标签保留，未固定到 SHA；未重构 `release-notes.mjs` / `check-pack.mjs` | BND-07 | 检查 workflow 与脚本 diff | 待实施 |
| 方案文档结构符合 plan-workflow 模板 | 全局质量门槛 | `python validate_plan.py docs/plan/active/feature_ci_pipeline.md` | 文档迭代时校验 |

## 八、决策记录

| ID | 决策 | 理由 / 影响 |
|---|---|---|
| D-01 | `main` 默认不开启分支保护，允许直接提交；若要强制全绿，改用 PR + 必需检查 `ci-gate` | 单人维护，减少流程摩擦；开启必需检查后直接 push 会被拒绝；开关由用户拍板 |
| D-02 | PR 默认跑集成测试，不设标签门控、不做路径过滤；后续可再加 `paths-ignore` | 单测 + 集成全套在本项目规模下约分钟级；公开仓库标准 runner 免费；先确保证据完整，再优化触发面 |
| D-03 | 合并为单个 `publish.yml`：tag 自动发布；手动触发只干跑；发布 job 幂等 | 消除双 workflow 重复 verify 与部分发布；干跑用于验证打包 / Release notes，不消耗发布凭据；保留 `publish.yml` 文件名以匹配 npm Trusted Publishing |
| D-04 | 集成测试用 npm 版 `@deepseek-ai/dsh` 固定版本，不再要求 Windows 桌面安装；桌面宿主保留本地回退 | 本地探针证明 npm 宿主可跑；固定版本减少漂移；nightly 另行验证 latest |
| D-05 | 文件改名 `scripts/integration.mjs`，保留 `npm run e2e` 兼容别名 | 与真实测试类型一致，同时不破坏旧习惯与外部脚本 |
| D-06 | 不引入 lint / typecheck，不固定 action 到 SHA，不做路径过滤 / 分片 / 多平台矩阵 | 体量小、无此类风险基础；避免为了“像大项目”增加维护成本；后续按痛点单独立项 |
| D-07 | nightly 目前直接调用完整 `ci.yml`（`dsh_version: latest`），不拆独立 integration workflow | 减少文件数；代价是 nightly 重复单测与 pack（各约 5 秒，可接受）；若时长变长再拆 |
| D-08 | 单发布流水线保留 `publish.yml` 文件名（`name: release`），删除 `release.yml`；npm publish 直接在该文件内执行 | npm Trusted Publishing 信任的 Workflow filename 是 `publish.yml`，且 `workflow_call` 时校验调用方文件名；改名或把发布放进被调用 workflow 会导致发布失败。如未来要改名，先在 npmjs.com 新增信任配置（最多 10 个） |

## 九、自测反馈台（活跃期，归档前删除）

- 暂无 Issue。本方案尚未实施；实施后的验证结果、模板问题与环境风险按 plan-workflow §九 Issue 格式追加到此处。
