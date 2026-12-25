# 订阅多账号：现状与目标流程

> 配套 `feature_subscription_multi_account.md`（active plan）。本稿原记录多账号目标流程；实现已于 2026-12-26 落地，下面的目标流程现为当前实现说明。<br>
> 全文用 text 流程图（`→` 顺序、`◇` 判断、`├` / `└` 分支）；每张图后只写图上放不下的约束。<br>
> 端点依据与功能验收见 active feature 的 §〇 / §五；此处只保留运行链路与安全边界。

## 1. 一句话

同一家的额外订阅路由按显式 route-host 声明识别为独立账号，并用该路由自己的 Key 查询同主机额度端点；有效窗口出现后进入 VM 与四个入口，不增加用户配置。派生账号缺少额度证据时不产生新订阅快照。

## 2. 现状

```text
启动探测
  ├ 固定 9 家源 → 每家第一把 Key 查配额 → opencode-go 订阅卡
  └ ◇ 其余活跃路由有 baseURL ？
      ├ 是 → GET {baseURL}/v1/usage
      │      ├ 200 + 余额签名 → API 余额卡
      │      └ 404 / 401 / 非余额接口 → 无卡片      ← opencode-go2 在这里
      └ 否 → 不处理

发消息记账
  → opencode-go2 → registry 查不到 → api + CNY 计价
```

读法：探测只有两条路，额外订阅路由落在右边那条（自定义余额），拿不到配额；记账不认识它，按量计价。

## 3. 当前实现

```text
账号发现（一次）
  → 遍历活跃路由的 baseURL
  → 只匹配 PROVIDER_SOURCES 显式 routeHosts（与 quota URL 分开）
  → 生成并冻结本轮 AccountRegistry：accounts / byId / derivedIds / skips
  → 不匹配的路由不进入订阅 registry，继续保留现有自定义余额路径

本轮探测（所有消费者捕获同一 registry 引用）
  ├ 固定 9 家主账号（保持现有凭据和端点）
  └ 派生账号 → 只解析该路由自己的 Key → GET 同主机官方配额端点
      ├ 有可解析窗口 → 订阅快照，账号 id 独立展示 / 缓存 / 预算
      └ 缺凭据 / 无窗口 / 请求失败 → 不出新快照、不走自定义余额探测
           └ 同进程已有成功窗口 → 沿用并标 stale；无成功证据 → 按 api

记账判定（按账号）
  → 显式 billingModes（账号优先、family 次之）
  → 当前快照 mode（探测失败时，同进程 stale 快照仍携带上次成功证据）
  → 派生账号无快照证据：api（不读取持久化 providerKinds）
  → 主账号沿用原 providerKinds / registry 兜底
```

读法：routeHosts 是路由归属声明，quota URL 是实际额度请求地址，两者分别维护。派生账号的 primary / fallback quota URL 都按实际 URL 校验，只有与 routeHost 同主机的端点可请求；账号级区域覆盖也只能在同主机候选中生效。清单外路由继续走原自定义余额；派生账号只查对应官方额度端点，失败不转查 Sub2API。重启后没有配额快照时，旧 `providerKinds` 不足以把派生账号认成订阅；同进程内旧快照标 stale 时则沿用上次已确认形态。

## 4. 三处差异

| 环节 | 现状 | 目标 |
|---|---|---|
| 归属 | 路由不参与 provider family 判断 | source 显式声明 routeHosts；与配额 URL 分开，不从 quota host 反推 route host |
| 探测 | 9 家固定源 + 其余路由探 `/v1/usage` | 清单外路由保持 `/v1/usage`；registry 内账号只查对应官方配额 |
| 记账 | 未知路由 → api + CNY | 显式 billingModes → 当前快照（可 stale）→ 派生无快照证据落 api；忽略派生账号持久化 providerKinds |
| 展示 | 一家一张卡 | 每个账号一张卡，同家相邻，短名带序号（OC / OC2） |

## 5. 安全网

| 情形 | 结果 |
|---|---|
| 主机不在清单 / 非 https / `opencode.ai` 非 `/go/` 路径 | 不派生，保留原自定义余额路径 |
| 主机识别为订阅候选，但凭据解析不到 | 不请求端点、不走自定义余额、不建空卡；无现存快照证据时记账按 api |
| 订阅候选的同主机官方端点 401 / 403 / 404 / 无窗口 / 解析失败 | 不出新快照、不走自定义余额；同进程旧成功快照标 stale 后沿用；冷启动无快照时记账按 api |
| 同一把 Key 配了两条路由 | 两行各显示一次，额度相同 |
| 路由改名或消失 | 账号随之消失，旧账本不自动迁移 |

## 6. 实施边界与验收

- GLM / Kimi / OpenCode Go / Command Code / MiniMax 的 route host 与 quota path 对照、source URL 过滤及响应 fixture 已在 active feature §〇 / §五 留证；测试不使用真实 Key 探测厂商端点。
- **派生表是进程内状态**：每次探测重建，不落盘、不进备份。
- **消费者共享一个 registry 版本**：一次 provider 探测事务构建候选 registry，探测结果齐备后原子发布 registry 与快照；summary / usage / refresh / billing 捕获同一只读引用，避免跨轮次混配。
- **派生账号上限**：施工方案沿用 `CUSTOM_MAX = 5`，超出按稳定顺序截断并记一次日志；变更须先回写 feature。
