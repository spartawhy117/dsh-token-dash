# bug: provider 生命周期与展示

> 状态：活跃<br>
> 创建时间：2026-12-31<br>
> 关联逻辑根：`dsh-token-dash`（`src/core.js` / `src/adapters.js` / `index.js`）<br>
> 排查日志前缀：`[TD:adapter.balance]` / `[TD:provider]` / `[TD:vm]`<br>
> 关联资料：[`design.md`](../../design.md)（§数据流）、[`feature_custom_api_balance.md`](../archived/feature_custom_api_balance.md)、[`feature_subscription_multi_account.md`](feature_subscription_multi_account.md)

## 一、模块认知（长期沉淀）

- **历史账本的定位**：`daily.json` / `months/YYYY-MM.json` 是只增的本地用量账本；DSH 里删掉或停用一个 provider 只改变「活跃路由」，不会删除账本里的历史桶。
- **VM 展示的两条输入**：`buildSummary` 的 `providerMap` 同时由「本轮 adapter 快照」和「账本历史行」构成；快照消失后历史行仍可独自撑起一张 provider 卡。
- **当前活跃来源**：`src/adapters.js · readActiveProviders` 通过 `llm.listProviders()` 读取宿主当前注册/活跃的路由；`discoverAccounts` / `discoverCustomRoutes` 都以这份列表判定活跃。
- **缓存**：进程内 `providerCache` 只存探测快照，自定义余额按 `custom:<id>` 键保存在同一 Map；删路由后 `pruneCustomCache` 会清掉对应键。
- 短检查项：看到已删 provider 仍展示时，先确认它是「历史账本行」还是「未清理的快照/缓存」，再看 `billingModes['hide']` 是否有旧覆盖。

## 二、Issue 流水

### Issue #1 [已修复] 2026-12-31 本机删除自定义供应商后，看板仍展示其今日消耗与余额

> 关闭口径：用户反馈｜Token Dash｜2026-12-31 本机 desktop `2.9.1-local.1` 实测：启动日志版本正确、`vm build providers` 5→3、`/usage all` 模型行 8→7、toto 不再出现在 providers / usage｜TAPD 不适用

**根因**：`buildSummary` 的 `providerMap` 同时由本轮快照与 `daily.json` 历史桶构成。DSH 删除自定义路由后 `llm.listProviders()` 不再返回它，快照与自定义余额缓存随之清空，但历史桶仍调用 `providerEmpty` 建卡；该路径没有「配置已删除」的自动失效判定。

```text
【第 1 步】DSH 配置：`llm-pi-ai` 独立行 / providers 字典接入 toto；会话记账把用量写进 daily.json 的 toto 桶
【第 2 步：★问题根源】buildSummary 先遍历本轮 snapshots；随后遍历历史 days 的 providers 桶（accumulate）→ providerMap 为只存在于历史账本的 toto 调 providerEmpty 补卡
【第 3 步】删除 DSH 路由后 llm.listProviders() 不再含 toto → readActiveProviders / discoverCustomRoutes 不再列出 toto → 快照不再产生、custom:toto 被剪掉，但 daily.json 历史桶仍在 → 历史行继续撑起 toto 卡与 today/month 用量
【对比】prefs.billingModes['toto'] === 'hide' 时 isHidden 会过滤整个 provider；没有「配置已删除」的自动隐藏路径
【修复】registry 附本轮活跃自定义 provider id 集合 activeIds；buildSummary / buildUsage 对非内置 provider 做存在性门卫，历史行不再独自撑卡
```

**处理**：`src/adapters.js · readRouteCandidates / discoverAccounts` 输出冻结 `activeIds`（`llm.listProviders()` 中非内置路由；缺能力时为 `null`）；`src/core.js · isVisibleProvider` 作用于 `buildSummary`（快照、历史累计、默认模型补行）与 `buildUsage`（模型行、零桶），内置 9 家永远可见，非内置需命中 `activeIds`，`registry.ok === false` 或 `activeIds` 缺失时保持原展示；`index.js` 沿用同一 registry 传入 core，`/providers/refresh` 发布视图同步带 `activeIds`。`daily.json` 历史桶不删、不迁移，重新配置同名路由后历史自动恢复展示。
CL：未提交（本地修复；`2.9.1-local.1` 已打包并安装 desktop）

**遗留**：旧宿主缺 `llm.listProviders` 时无法判定活跃集合，降级保持当前展示；`tencent` 这类无快照的活跃路由依赖 `activeIds` 判定，已有单测覆盖。

## 三、Issue #1 方案细则（归档留档）

### 3.1 复现与验收

- 触发：在 DSH 配置中删除自定义路由 `toto`（独立行 `llm-pi-ai/toto`）后刷新 / 重启看板。
- 当前表现（修复前）：侧栏额度块仍出现 `toto 今日 ¥0.00 余额 —`；`providers[]` 仍含 toto。
- 期望表现：配置中已删除的供应商不再出现在 providers 列表与 `/usage`；`billingModes['hide']` 仅作为显式保留的例外。
- 影响范围：所有曾用过的自定义 / 第三方 provider，以及未来删除的 provider；数据面与 UI 面同时受影响。
- 验收方式：本机 desktop 重启后核对启动版本、`vm build providers`、`/usage` 模型行；`daily.json` 中 toto 历史行仍在（可导出验证）。
- 验收结果：2026-12-31 `2.9.1-local.1` 启动日志 `version:"2.9.1-local.1"`；`vm build providers 3`（tencent / opencode-go / apinode）；`/usage all models 7`；toto 不在 providers 与 usage；tencent 无余额仍显示，apinode 有余额仍显示。

### 3.2 方案备选与取舍

| 方案 | 做法 | 结论 |
|---|---|---|
| A 显示层按活跃集合过滤（推荐） | VM 建卡 / 汇总前对非内置 provider 做 `activeIds` 门卫 | 采纳：不删历史账本，删除配置后立即生效，同名重建自动恢复 |
| B 删除配置时清理 `daily.json` 历史桶 | 在宿主配置删除事件里删账本 | 否决：插件无凭据变更钩子、无监听；且删除历史不可逆 |
| C 只用「有快照」判定存在性 | 无快照就不建卡 | 否决：`tencent` 这类无 Sub2API 余额的活跃路由会被误隐藏 |
| D 复用 `billingModes['hide']` 手工隐藏 | 用户手动填 hide | 保留为显式例外；不解决默认预期，且删路由后无自动路径 |

### 3.3 数据流（现状）

```mermaid
sequenceDiagram
  autonumber
  participant DSH as DSH 宿主
  participant AD as adapters
  participant VM as buildSummary
  participant UI as client
  DSH->>AD: llm.listProviders() 返回活跃路由
  AD->>AD: discoverAccounts / discoverCustomRoutes
  AD-->>VM: snapshots（无 toto）
  VM->>VM: 遍历 snapshots + daily.json 历史桶
  Note over VM: toto 仅存在于历史桶 → providerEmpty 建卡
  VM-->>UI: providers 仍含 toto
```

### 3.4 数据流（目标）

```mermaid
sequenceDiagram
  autonumber
  participant DSH as DSH 宿主
  participant AD as adapters
  participant VM as buildSummary
  participant UI as client
  DSH->>AD: llm.listProviders() 返回活跃路由
  AD->>AD: 生成 registry，附活跃 provider id 集合
  AD-->>VM: registry（activeIds）+ snapshots
  VM->>VM: 遍历 snapshots + daily.json 历史桶
  Note over VM: 仅内置 family 或 activeIds 成员可建卡；其余历史行跳过
  VM-->>UI: providers 不再含 toto
```

### 3.5 判定分支

```mermaid
flowchart TD
  A["历史 provider id"] --> B{"内置 family？"}
  B -->|是| C["可见，继续现有逻辑"]
  B -->|否| D{"本轮 activeIds 命中？"}
  D -->|是| E["可见，继续现有逻辑"]
  D -->|否| F{"billingModes[id] === hide？"}
  F -->|是| G["隐藏"]
  F -->|否| H["历史行不建卡、不汇总"]
```

### 3.6 关键约束与不改位置

- 活跃判定只来自 `llm.listProviders()` + 有效 profile 目录（`discoverCustomRoutes` 的输入）；不得用「是否有快照」推断——`apinode` 有快照、`tencent` 无 Sub2API 余额但仍是活跃路由。
- `registry.activeIds` 只装非内置自定义路由，内置 family 不进集合、始终可见；多账号派生 id 也在活跃集合内。
- `buildUsage` 同一门卫：`/usage` 不再列出已删 provider 的模型行，保证与 `/summary` 一致。
- `providerKinds` / prefs 中的旧 id 不删除、不迁移，保留以便同名重建路由时恢复。
- `src/store.js` / `daily.json`：不删历史账本，避免用户删除配置时丢历史；只改 VM 展示口径。
- UI `client.js`：不做 provider 特判，VM 不再下发就不会显示。
- `src/adapters.js` · `readProviders`：快照探测逻辑不变，不做额外网络请求。

### 3.7 实施与验证

| 变更 | 文件 | 说明 |
|---|---|---|
| CHG-01 | src/adapters.js | `readRouteCandidates` 输出 `activeIds`；`discoverAccounts` registry 带冻结 `activeIds`；旧宿主 / 缺能力时 `null` |
| CHG-02 | src/core.js | `isVisibleProvider`；`buildSummary` 快照循环、`accumulate`、默认模型补行与 `buildUsage` 模型行 / 零桶均接入 |
| CHG-03 | test/unit/core.test.mjs、test/unit/adapters.test.mjs | 新增删除隐藏 / 活跃无快照仍显示 / 旧宿主兼容三例；`activeIds` 冻结与缺能力断言 |
| CHG-04 | docs/design.md、CHANGELOG.md、package.json | v3.24 设计条目；`2.9.1-local.1` 本地块与版本号 |

- 单测：`npm test` 347 项（346 通过 / 1 跳过为本地构建预期跳过 / 0 失败）。
- 集成：`npm run test:integration` 通过（web UI assertions passed）。
- 打包：`npm run check:pack` 通过（26 文件）；`npm run pack` 生成 `build/dsh-token-dash-2.9.1-local.1.tgz`。
- 安装：`dsh plugin --profile desktop add build/dsh-token-dash-2.9.1-local.1.tgz` 成功；desktop process 重启后加载 `2.9.1-local.1`。
- 真机数据：`daily.json` 中 toto 12-25 / 12-26 历史行仍在；VM providers 只剩 tencent / opencode-go / apinode。

### 3.8 待用户授权事项

- 当前工作区改动未提交；`build/dsh-token-dash-2.9.1-local.1.tgz` 为本地构建产物，不入库。
- 需要提交时按仓库规范 `git add` → `git commit` → `git push`。
