# 后端抓取增强 Checklist（归档压缩）

> 依据 plan：`../../plan/archived/feature_provider_quota_alignment.md`<br>
> P4 CL：待随本次提交落库；`2.7.1-local.1` 已交付<br>
> 状态：已归档（2026-12-18；实施、测试与本地安装完成）<br>
> 归档去向：`docs/checklist/archived/backend-provider-fetch-enhancement-checklist.md`

## 结果总览

| 阶段 | 一句话 | 状态 |
|---|---|---|
| 一 · 规划 | 压缩 checklist、新建 feature plan | ✅ |
| 二 · 解析 | GLM v3 / Command Code USD+used-cap / OpenRouter 双路 | ✅ |
| 三 · 展示与文档 | API 卡 Key 明细；README / design / AGENTS | ✅ |
| 四 · 验证与本地包 | L1 + E2E；local CHANGELOG；pack；安装 desktop | ✅ |

## 验证

| 用例 | 结果 | 证据 |
|---|---|---|
| 基线 L1 | ✅ | 252 tests / 251 pass / 1 skipped（local release-notes）/ 0 fail |
| GLM CREDIT/TIME/乱序 | ✅ | adapters.test.mjs 新增断言 |
| Command Code USD/used-cap/三池 | ✅ | adapters.test.mjs 新增断言 |
| OpenRouter 普通/管理/403/负余额 | ✅ | adapters.test.mjs 新增断言 |
| E2E | ✅ | `[e2e] UI assertions passed` |
| 本地包安装 | ✅ | desktop list → `2.7.1-local.1`；安装源码哈希与仓库一致 |

## 遗留

| # | 内容 | 去向 |
|---|---|---|
| L1 | Command Code credits 解析后未在订阅卡展示 | README / design 已注明；如需上屏另开 plan |
| L2 | Command Code `limited` 不参与判定 | 归档 plan §五 |
| L3 | 真实账号 smoke（OpenRouter 普通/管理 key、Command Code 响应） | 用户在 DSH 手工验证 |
| L4 | 缓存身份绑定与 429/stale 强化未做 | 归档 plan §五 |

## plan 回写候选

- 已回写：CHG-01~07 完成、L1 252 例、E2E passed、本地包已装 desktop。
- 本轮无 Issue 编号；实施中未发现阻塞性缺陷。

## 执行日志

| 轮次 | 结果 |
|---|---|
| 1 | 同步 origin/main 到 eaa24f9；基线 L1 247 pass；新建 plan、压缩 checklist |
| 2 | 解析 / 双路 / UI / 文档实现；252 例（1 skip）+ E2E passed；pack 并装 desktop；回写 plan |
| 3 | 安装后日志复核：无 error；缺失凭据 3 条为未配置 Key；11 月损坏月档已删除（运营清理） |
| 4 | 收口：plan / checklist 压缩归档；README 与 design 后端口径按实际实现校准 |
