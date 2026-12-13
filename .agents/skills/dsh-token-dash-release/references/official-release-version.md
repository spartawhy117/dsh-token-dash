# 正式发布记录

> 唯一版本基准。只在正式发布成功后更新；候选包、本地 tarball、本地安装不写入。

- 最新已发布版本：`2.7.0`
- tag：`v2.7.0`
- 发布确认日期：2026-12-14
- GitHub Release：https://github.com/spartawhy117/dsh-token-dash/releases/tag/v2.7.0
- npm：`dsh-token-dash@2.7.0`（`dist-tags.latest`）
- 发布 workflow：release `49150181273` / publish `49150181357`（均 success）
- 备注：新增 DSH 自定义 API 自动读取 Sub2API `/v1/usage` USD 余额；P1/P2/P3 布局不变，CNY 本地计价的 provider 卡上 USD 余额按 `balance.currency` 显示。npm `latest` 在轮询约 90 秒后命中；两个 workflow 仍带 Node.js 20 弃用告警，不影响产物
- 上一版本：`2.6.2`（2026-12-08，release `47906138864` / publish `47906138456`）
