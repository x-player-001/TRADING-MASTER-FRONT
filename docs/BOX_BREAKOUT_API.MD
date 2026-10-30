# 箱体突破信号 API

**分工：信号由服务器 pm2 `leaders` 进程每根 15m 收盘后计算（与龙头榜同一进程、同一份行情），API 只读，前端负责展示。**
新信号触发时推送企业微信（`BOX_BREAKOUT_PUSH=false` 关闭；企业微信本身受 `WECOM_ENABLED` 控制）。

前缀 `/api/box-breakout`。所有响应形如 `{ success: true, data }`；出错返回 `{ success: false, error }`。
时间均为毫秒时间戳（UTC），前端显示时自行转北京时间。

## 来源

口径由第三方「追龙信号」推送反推（IRYS / DOOD / IOST 三张卡片的箱体、突破幅度、入场 / 止损 / 止盈价位逐位对上）。
它和龙头榜抓的是同一类事件（冷门币长期横盘后突然放量），三个样例的触发时刻与龙头榜进榜 / 共振相差不到 15 分钟；
区别是多了「吸筹箱体」前提，并给出回踩箱顶的入场价。

## 口径

| 项 | 规则 |
|---|---|
| 吸筹箱体 | 从信号当日前一天的日线（UTC 日，北京时间 08:00 起）往回扩，箱宽（最高 ÷ 最低 − 1）超过 45% 即停；至少 7 天、最多 120 天；遇缺日即停 |
| 触发 | 15m 收盘价 > 箱顶，且量比 ≥ 10、滚动 24h 成交额 ≥ 20M；先突破、量能后达标的在量能达标那根触发 |
| 量比 `vol_ratio` | 滚动 24h 成交额 ÷ 前 7 个完整日的日均成交额（原版是当日累计量，会受日内时段影响，这里改为滚动 24h） |
| 冷却 | 同币 3 天内只出一次 |
| 上方空间 `upside_pct` | 信号当日之前 90 天最高价 ÷ 箱顶 − 1；没有高于箱顶的前高为 null（原版把当日已涨出的高点也算进去，这里排除） |
| 前 30 日 `trend30` | 箱体最后一天收盘 ÷ 30 天前收盘 − 1 |
| 参考入场 | 箱顶 × 0.97 ~ × 1.03（回踩箱顶） |
| 止损 | 箱顶 × 0.96 |
| 止盈 | 与原版一致：TP1 = 现价 + 2 × (现价 − 止损)，TP2 = 现价 + 3 × (现价 − 止损)；注意是按**触发价**算的，回踩成交后的实际盈亏比更大 |

## 事后评估

信号触发后每根 15m 推进，按回踩挂单模拟：

| status | 含义 |
|---|---|
| `waiting` | 等回踩：15m 最低价 ≤ 入场上沿即按上沿成交；触发收盘已在入场区间内（突破 <3%）则按收盘价立即成交 |
| `holding` | 已成交持仓：同一根K线先判止损；触及 TP1 平一半，触及 TP2 平剩余 |
| `closed` | 已结束，见 `result` |

| result | 含义 | `r_multiple` |
|---|---|---|
| `missed` | 5 天未回踩到入场区间 | null |
| `stop` | 未到 TP1 即止损 | -1 |
| `tp1_stop` | TP1 后剩余仓位止损 | (TP1 的 R − 1) / 2 |
| `tp2` | TP1、TP2 都到 | (TP1 的 R + TP2 的 R) / 2 |
| `timeout` / `tp1_timeout` | 成交后 10 天未结束，按收盘价离场（是否到过 TP1） | 同上按各半仓 |

R 以实际成交价计：1R = 成交价 − 止损价。成交那根K线只判止损、不判止盈（不利优先）。

## GET /api/box-breakout/signals

| 参数 | 说明 |
|---|---|
| `status` | 逗号分隔 `waiting,holding,closed`，默认全部 |
| `result` | 逗号分隔 `missed,stop,tp1_stop,tp2,timeout,tp1_timeout` |
| `symbol` | 单币，如 `IRYSUSDT` |
| `days` | 按触发时间回看天数，默认 30 |
| `limit` | 默认 500，最大 5000 |

按触发时间倒序。每条字段：

| 字段 | 含义 |
|---|---|
| `id` `symbol` `signal_time` | 触发 15m 的收盘时间 |
| `price` `breakout_pct` | 触发收盘价、相对箱顶的突破幅度 |
| `box_top` `box_bottom` `box_days` `box_start_time` `box_width` | 吸筹箱体 |
| `vol_ratio` `rolling_qv_24h` `avg_daily_qv` | 量比、滚动 24h 成交额、前 7 日日均成交额（USDT） |
| `resistance` `upside_pct` `trend30` | 90 日前高、上方空间、前 30 日涨跌 |
| `entry_low` `entry_high` `stop_price` `tp1` `tp2` | 参考价位 |
| `tags` | 触发时的共振标签：`龙头榜24h` / `龙头榜4h`（该窗口在榜）、`观察列表 15m/1h`（趋势跟随观察列表） |
| `status` `result` `fill_price` `fill_time` `tp1_time` `exit_price` `exit_time` `r_multiple` | 事后评估 |
| `max_high` `min_low` `last_price` `last_time` | 信号后最高 / 最低 / 最新价，`last_time` 为已评估到的K线收盘时间（结束后停止更新） |
| `notified_at` | 推送时间（未推送为 null：推送关闭或进程重启回补出的历史信号） |
| `change_since_signal` `max_gain_pct` `max_drawdown_pct` | 接口附加：相对触发价的最新涨跌、最大涨幅、最大回撤 |

## GET /api/box-breakout/stats

| 参数 | 说明 |
|---|---|
| `days` | 按触发时间回看天数，默认 60 |

```json
{ "total": 120, "waiting": 3, "holding": 5, "closed": 112,
  "by_result": { "missed": 10, "stop": 60, "tp1_stop": 12, "tp2": 15, "timeout": 15 },
  "fill_rate": 0.91, "win_rate": 0.35, "avg_r": 0.12 }
```

`fill_rate` = 已结束信号中回踩成交的比例；`win_rate` / `avg_r` 只统计成交的。

## 推送文案（企业微信）

```
【箱体突破】IRYS  10-21 23:15
吸筹 22 天，区间 0.01692 / 0.01168（宽 45%）
突破 +20.4%，量能 55.0x（24h 额 60M ÷ 前7日均）
上方空间 +32%（90日前高 0.02237），前30日 +29%
现价 0.02037
参考入场 0.01641 ~ 0.01743（回踩箱顶）
止损 0.01624  TP1 0.02862 / TP2 0.03275
共振：龙头榜4h、观察列表 1h
```

## 运维

- 代码：纯计算 `src/services/box_breakout/box_breakout_core.ts`，服务 `box_breakout_service.ts`（由龙头榜服务驱动），表 `box_breakout_signals`
- 日线读 `kline_1d_agg`（每小时重读）；前一日尚未回填时（08:00~08:10）用内存里的 15m 合成
- 进程重启：恢复未结束信号与冷却，龙头榜回补的 15m 会补算评估；回补期间新触发的信号只落库不推送
- 单测 `tests/box_breakout/`；离线回测 `scripts/dev/backtest/backtest_box_breakout.ts`（服务器跑，读 `/root/kline_cache/5m`）
