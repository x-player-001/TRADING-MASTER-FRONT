# 因子研究前端接口

统一前缀 `/api/factor-research`，已挂到原 API 路由。也可用 `npm run research:api` 单独启动本地只读服务（默认 `127.0.0.1:3320`），不启动数据库、采集器或交易服务。

环境变量：`FACTOR_RESEARCH_ROOT` 指向研究批次父目录（默认 `factor_research_results`）；`FACTOR_RESEARCH_DATA_ROOT` 指向衍生品数据集父目录（默认 `data_exports/fundamental_data/datasets`）。单独服务可配置 `FACTOR_RESEARCH_PORT`、`FACTOR_RESEARCH_HOST` 和 `FACTOR_RESEARCH_CORS_ORIGIN`（单个前端 origin；默认不开跨域）。这些接口不会查询 Binance。

## 接口

| GET 路径 | 用途及参数 |
| --- | --- |
| `/catalog` | 20 个探索性定义、公式、版本、数据源和延迟约定；定义存在不代表已验证有效 |
| `/runs` | 已生成结果和协议的研究批次 |
| `/runs/:id` | 协议和汇总结果 |
| `/runs/:id/summary` | 原始汇总结果，含质量、分层覆盖、统计约定 |
| `/runs/:id/factors?horizon=12` | 因子对比表：IC、IC 波动、正值比例、五组收益、组间差 |
| `/runs/:id/factors/:factor?horizon=12` | 单因子详情、逐月表现、绝对贡献最大的 20 个币种 |
| `/runs/:id/timeseries?factor=OI_CHANGE_12&horizon=12` | 每日平均 IC 和截面数，用于 IC 曲线 |
| `/runs/:id/snapshot?factor=OI_CHANGE_12&time=1790812800000` | 某根历史 5m K 线的币种、因子值、信号时冻结的组号；不返回未来收益 |
| `/datasets` | 已规范化并发布的数据集 |
| `/datasets/:id` | 覆盖范围、币种、来源、哈希、发布时间假设、缺失策略 |
| `/datasets/:id/quality` | 按月份、数据类型汇总归档数、观测数、预期点数、缺失点数与覆盖率；资金费率的预期结算数未知，覆盖率为空 |
| `/datasets/:id/coverage?symbol=BTCUSDT&kind=metrics&period=2026-10` | 逐币逐日覆盖、缺失、无效行、字段非空数；funding 按月 |
| `/datasets/:id/series?symbol=BTCUSDT&kind=metrics&from=1790812800000&to=1790898900000` | 单币 OI、多空比曲线；`kind=funding` 为已结算资金费率 |
| `/summary` | 兼容原接口：设了 `FACTOR_RESEARCH_RESULTS_DIR` 时读取该目录，否则读取批次 ID 倒序的首个结果 |

列表支持 `offset`（默认 0）、`limit`（默认 100，最大 1000）。统一分页对象：

```json
{"items":[],"total":0,"offset":0,"limit":100,"next_offset":null}
```

预测周期 `horizon` 只允许 3、12、48 根 5m K 线。单币曲线必须传 UTC 毫秒 `from/to`，范围最长 7 天，包含端点；按 `next_offset` 继续取点。币种支持中文交易符号。`time` 是 K 线开盘时间，`known_at` 才是这根 K 线收盘后的信号可知时间。每日 IC 的 `day=YYYYMMDD` 按北京时间统计；衍生品文件日期和曲线时间按 UTC。

曲线数据示例：

```json
{"source_time":1790812800000,"available_at":1790813100000,"symbol":"BTCUSDT","values":{"oi":100,"oi_value":10000,"top_account_ratio":1.2,"top_position_ratio":1.4,"global_account_ratio":1.1,"taker_ratio":0.9}}
```

`oi` 是交易所报告的未平仓数量，不同币种原始数量不可直接比较；`oi_value` 为名义持仓价值。`top_account_ratio` 是大户账户多空比，`top_position_ratio` 是大户持仓多空比，`global_account_ratio` 是全体账户多空比，`taker_ratio` 是主动买卖成交量比。原有 K 线 `volume` 为成交量，旧八因子继续使用原始 OHLCV 数据。

资金费率行包含 `source_time/available_at/rate/interval_hours`；`rate=0.0001` 即 0.01%。这是已经结算的费率，不能作为当时对下一期的预测。不同币种可能采用不同结算间隔，不能统一假定 8 小时。

缺失值返回 `null`，图表应断线；归档 404 表示无可用归档，不能展示成“当时尚未上线”。`available_at` 采用历史发布时间延后 5 分钟的假设，不是事后观测到的真实到达时刻。OI/比值最多保留 10 分钟，跨缺口的 OI 变化因子为空。资金费率在当前结算间隔加延迟后过期。

错误为 `{ "error": "..." }`：400 参数错误、404 无数据/未计算、409 数据集未发布、413 请求对应文件过大、429 同时读取截面过多、503 读取超时、500 文件损坏等内部问题。前端按 HTTP 状态展示，勿把 404 渲染为 0。

## 推荐页面流程

先取 `/catalog`、`/runs`、`/datasets` 构建筛选框；数据覆盖页用 coverage，单币详情用 series。研究页从 factors 对比表进入单因子详情，展示分层收益、逐月稳定性和每日 IC；从日期时间进入 snapshot 看历史截面。只有批次中实际存在的因子才能查询统计，catalog 中的新定义不会自动拥有研究结果。

所有结果是历史探索研究。收益从下一根 K 线开盘计算，未计手续费、滑点、真实执行延迟和资金费现金流；五组是按因子值由小到大，组号 0..4，不代表实时买入优先级。资金费率和 OI 数据接入不等于已经完成自动因子挖掘、样本外筛选或实时选出 10 币。

## 离线构建

`research:fundamentals:plan` 生成固定日历计划，服务器运行 `scripts/dev/maintenance/backfill_fundamental_archives.py --plan PLAN --out JOB`，同步 `JOB/data`、`requests.jsonl`、`report.json` 后，在本地运行：

```bash
npm run research:fundamentals:normalize -- JOB PLAN NEW_DATASET_DIR
npm run research:factors -- --cache=NORMALIZED_KLINES --out=NEW_RUN_DIR --from=20261001 --warmup-from=20260930 --signal-to=20261028 --to=20261029 --universe=UNIVERSE_JSON --derivatives=NEW_DATASET_DIR
```

研究运行生成每日 IC 文件；旧的合并批次用 `npm run research:export-daily-ic -- RUN_DIR` 一次性离线导出。HTTP 请求不会加载巨大的 checkpoint。数据和研究产物默认忽略 Git，部署时需额外复制选定的数据集和结果；只部署代码不会自动带来历史数据。

当前本地数据集为 `october_20261102_v1`，包括 2026-10 全月和 9 月预热归档；研究批次为 `derivatives_october_20261102_v1`，信号日期 2026-10-01～28（北京时间），10-29 用于完成未来收益标签。K 线截至 10-29，所以当前研究不覆盖 10-30、31 的信号。共 20 因子 × 3 周期、8,064 截面。独立校验文件 `derivatives_validation.json` 记录原始 CSV 因子值复核、独立 IC 复算和原八因子对比；`source_snapshot` 保留匹配 checkpoint 哈希的源码。

仅一个月的新因子结果属于探索样本，不能据此确定稳定因子或立即选币。研究协议保留数据覆盖和发布时间假设；真实执行延迟、费用以及样本外验证需在后续研究中单独处理。
