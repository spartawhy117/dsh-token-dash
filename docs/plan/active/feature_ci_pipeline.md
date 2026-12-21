# CI 轻量化：日常只验源码和包，发布前再验真实宿主

> 状态：待验收<br>
> 创建时间：2026-12-21<br>
> 更新时间：2026-12-21<br>
> 关联逻辑根：`dsh-token-dash`

**把日常 CI 从 5 个 job 减到 1 个。** PR 和 main 只在 Ubuntu 上跑单测与包内容校验。需要确认界面或宿主行为时手动跑完整验证；正式发布必须自动跑完整验证。本地和远程复用同一套脚本；只有维护者决定版本并推送正式 tag 才发布。

## 〇、前置依赖 / 代码探查事实

项目是纯 ESM 插件，源码即产物。`package.json` 声明 Node ≥20；`npm test` 使用 Node 内置测试器，`npm run check:pack` 在临时目录检查实际 tarball。现有 CI 跑这两项都不安装项目依赖。

| 改造前安排 | 为什么值得调整 |
|---|---|
| PR 和 main 都启动 Windows 集成 | 历史运行 `50811060213` 总耗时 3 分 43 秒，集成占 3 分 30 秒。其中安装 DSH 用了 92 秒，下载 Chromium 用了 19 秒。仅这两步就占整轮近一半，改文档也要等。 |
| 两个 Node 单测任务、独立 pack、独立汇总 | 仅 Node 24 单测和 pack 就要分别检出和设置相同环境。汇总还要等另一台 runner；当前统一接受 skipped，无法区分计划跳过和漏跑。 |
| nightly 换成 latest 后复用整套 CI | 要回答的是新宿主是否兼容，重跑与宿主无关的单测和包检查没有额外收益。 |

这是一次成功运行的样本，不能据此认定此前两次长等待都出在安装，也不能把集成任务剩余时间全部算成测试时间。先减少不必要的启动，再看完整验证里哪一步仍慢。

## 一、需求（已对齐）

- REQ-01：每个 PR 和 main 提交都能快速知道源码和发布清单是否正常；同一 PR 连推只等最新一次。
- REQ-02：保留最低 Node 版本、真实 Windows 宿主和浏览器覆盖。发布不能因日常流程精简而少验。
- REQ-03：最新宿主兼容性与依赖审计独立报告，失败不阻塞日常合并。

- REQ-04：本地按影响面验证，远程独立复验。正式发布前保留本地检查，CI 成功不代表已发布。

## 二、设计方案（已确认）

### 2.1 结构

参考 `reference/third-party/cc-switch/.github/workflows/ci.yml`：它先识别受影响的部分，再选择前端、后端或契约检查，最后提供稳定的 `ci-gate`。本项目只有一个包，按触发场景分流就够了。不引入文件分类任务、测试分片或多平台构建矩阵。

#### 改造前：各入口共用同一组重任务

```mermaid
flowchart LR
  A[PR / main / 手动 CI] --> F[固定宿主全量 CI]
  B[tag / 手动干跑] --> G[版本校验] --> F
  C[nightly] --> L[latest 全量 CI]
  C --> D[依赖审计]
```

```mermaid
sequenceDiagram
  participant C as ci.yml
  participant U as Ubuntu
  participant W as Windows
  par 轻量检查
    C->>U: 两版 Node 单测和独立 pack
    U-->>C: 三个任务结果
  and 宿主验证
    C->>W: 安装依赖、浏览器、宿主并运行集成
    W-->>C: 集成结果
  end
  C->>U: 另起 ci-gate 汇总
  U-->>C: 最终结论
```

#### 改造后：日常检查直接给结论，完整验证才启动 Windows

```mermaid
flowchart LR
  A[PR / main] --> Q[快速检查]
  B[手动 CI] --> F[完整验证]
  C[tag / 手动干跑] --> G[版本校验通过] --> F
  F --> Q
  F --> N[Node 20 单测]
  F --> W[固定宿主集成]
  D[nightly] --> L[latest 宿主集成]
  D --> H[依赖审计]
```

```mermaid
sequenceDiagram
  participant T as 触发方
  participant C as ci.yml
  participant U as Ubuntu
  participant W as Windows
  T->>C: 日常检查或完整验证
  par 基础检查
    C->>U: ci-gate 内依次执行 Node 24 单测和包校验
    U-->>C: 任一步失败即失败
  and 仅完整验证
    opt 手动 CI 或发布验证
      C->>U: Node 20 单测
      U-->>C: 兼容性结果
      C->>W: 调用共享集成流程，固定 DSH 版本
      W-->>C: 集成结果或失败诊断
    end
  end
  C-->>T: 返回本次要求的全部检查结果
```

| 入口 | 通过条件与后续动作 |
|---|---|
| PR / main，包括纯文档 | `ci-gate` 本身就是唯一运行的 job。保留检查名，不用顶层路径过滤，避免必需检查一直等不到结果。 |
| 手动 CI | 对所选分支做完整验证，不生成发布资产。涉及 UI、宿主启动或集成环境的改动，合并前由维护者对待合并版本补跑。 |
| 手动发布干跑 / 正式 tag | 三项均成功才准备正式包和说明。干跑到此停止；仅正式 tag 可继续发布。 |
| nightly / 手动巡检 | 共享同一套 Windows 步骤，仅将宿主换成 latest；与依赖审计并行，分别查看失败原因。 |

### 2.2 取舍与风险

日常绿灯不再证明真实界面或 Node 20 正常，尤其要防止直接推送 main 后漏验。保留本地相应验证要求，发布对 tag 指向的提交重新验证，不沿用其他提交的绿灯。若频繁漏掉同类回归，再只对该类改动增加自动检查。

## 三、实现要点（已落地）

### 3.0 开发改动总览（已落地）

| ID | 落点 | 目的 |
|---|---|---|
| CHG-01 | `.github/workflows/ci.yml` | 合并日常任务，保留完整验证入口 |
| CHG-02 | `.github/workflows/integration.yml`、`.github/workflows/nightly.yml` | Windows 安装与测试只维护一份 |
| CHG-03 | `.github/workflows/publish.yml`、`docs/design.md`、`docs/ci.md`、`docs/release.md` | 明确发布条件，更新操作说明 |

完整验证由 `ci.yml` 汇总三项结果，只有全部成功才算通过。`publish.yml` 的 `verify` 显式传 `full: true`，不依赖日常默认值。操作入口见 [CI 与 CD 指南](../../ci.md)。

## 四、不改动 / 边界（已确认）

- 本轮仅调整工作流与文档，不改分支保护、业务代码、脚本或测试。禁止自动升版、创建 tag、按周或 PR 合并发布。
- 不改 `publish.yml` 文件名、Trusted Publishing、版本校验和发布权限。包内容检查不等于生成正式发布资产。
- 暂不缓存整套宿主或浏览器，不靠加长超时或自动重试掩盖等待。若完整验证仍慢，分别比较排队、安装和测试耗时，再决定是否缓存。

## 五、验收要点（待验证）

| 来源 | 实施后如何验证 |
|---|---|
| REQ-04 | 核对本地脚本和工作流命令一致，PR、main、夜间和手动入口均不执行发布。 |
| REQ-01 | 各取代码 PR、纯文档 PR 和 main 记录，确认仅一个 Ubuntu 作业实际运行，无 pnpm、DSH 或浏览器安装；单测或包检查失败时检查标红；仅配置必需检查后才阻止合并。 |
| REQ-01 | 对比至少 5 次同类运行的中位耗时，排队单列。日常从 runner 启动到结论以 60 秒内为目标，非实测承诺。 |
| REQ-02 | 手动完整验证核对三个结果；发布干跑核对仅生成资产、不发布。核查失败和跳过路径均不能进入发布准备。 |
| REQ-03 | 巡检只出现 latest 集成和审计两类任务，不重复执行日常检查；失败时能区分环境准备和断言失败。 |

本地：`npm test` 300 项通过，`npm run check:pack` 校验 25 个文件通过。远端场景以 GitHub Actions 对应提交的运行记录为准，尚待验收。实际发布验证留到下一次获授权的正式发布，不为验收创建 tag。

## 九、自测反馈台

暂无。
