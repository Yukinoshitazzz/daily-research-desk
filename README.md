# 每日投研台 · iPhone PWA

手机端每日投研台。PWA 托管在 GitHub Pages，选股计算由 GitHub Actions 在工作日盘后自动运行，
**不需要开着家里的电脑或 DeepSeek Harness**。页面里的指数、个股/ETF 现价由手机直接向腾讯公开行情接口获取。

## 页面内容

- 顶部分页：**投研台** / **温度计**，切换时记住上次停留的分页。
- 温度计页：32 个指数分 7 组；原 6 组为 A股核心宽基、大盘与双创、港美核心、红利低波、金融与周期、消费医疗科技（24 个，来自蛋卷基金，PE/PB 分位），新增第 7 组「科技与AI」8 个（人工智能、算力、电子、计算机、软件服务、互联网、机器人、云计算，来自中证指数官方 PE 近 5 年分位；只显示 PE，不含 PB/股息）。用半圆温度计显示分位；<30% 机会区、30–70% 估值适中、>70% 偏高区。金融/周期以及白酒、医疗、新能源车按 PB 分位观察，其余按 PE 分位。
- 主要指数：上证指数、深证成指、创业板指、沪深300、标普500、纳斯达克、道琼斯、VIX（腾讯行情）。
- 优质股票池（沪深主板，综合分）：显示本交易日新进/剔除、每只的买入触发状态和买点区间、MA20/MA60、近 5 年 PE/PB 按 50% 分位写成“低于/高于过去5年 X% 的交易日”、距一年高点、60 日涨幅和提示标签；标签区还显示行业、绝对 PE/PB、ROE、营收/净利同比和成交量相对 20 日均量的倍数。估值低位标签为绿色、估值高位标签为红色。这些字段由 `cloud/monitor.mjs` 在盘后计算，仅作研究参考。另有起爆观察池（起爆分）、ETF 趋势池（趋势分）。
- 持仓观察区。
- 发现（读取 `data/discoveries.json`；只显示沪深主板股票，创业板/科创板股票 30/68 开头会被过滤，ETF 可以）。

三个池子的规则与 `E:\dsh workspace\stock-monitor\monitor.mjs` 一致；云端使用 `cloud/monitor.mjs` 副本。

## 数据流

```
GitHub Actions（工作日 15:13 / 15:43 / 16:13 / 17:13 / 18:13 北京时间）
  └─ node cloud/daily-update.mjs
       ├─ monitor.mjs --close --latest-close   起爆池、ETF 趋势池、持仓复核（跳过微信通知；按最新已完成交易日补跑）
       ├─ computeDailyFocus     优质股票池（跟随最新收盘日）
       ├─ fetchThermometer      蛋卷基金 24 个指数 + 中证指数 8 个科技主题
       └─ 写 data/dashboard.json + cloud/state.json
  └─ 自动提交到 main
GitHub Pages
  └─ index.html / app.js / style.css / data/*.json
iPhone PWA
  ├─ 读 data/dashboard.json（池子名单，盘后更新）
  └─ 直接请求 qt.gtimg.cn（实时指数和价格，打开时每 30 秒刷新）
```

## 首次部署 / 更新页面文件

仓库为公开仓库，GitHub Pages 免费托管。工作区外的发布脚本见
`E:\dsh workspace\.secrets\`（不随仓库提交），使用 GitHub REST API 创建仓库、上传文件并开启 Pages。

发布后在仓库 Actions 里运行一次 `Daily desk update`（或等待工作日 15:13 自动运行）即可生成当天数据。

## 后续修改规则

1. 修改本机 `stock-monitor/monitor.mjs` / `config.json`。
2. 同步复制到本目录的 `cloud/monitor.mjs` / `cloud/config.json`。
3. 把变更提交到 GitHub（不要用本地的 `cloud/state.json` 覆盖线上的 `cloud/state.json`）。

## 在 iPhone 上安装

1. Safari 打开 `https://<你的 GitHub 用户名>.github.io/daily-research-desk/`。
2. 分享 → 添加到主屏幕。
3. 从主屏幕图标打开，即全屏运行；打开或回到前台会自动刷新。

## 已知限制

- 仓库公开：池子名单、持仓（当前为空）、评分数据都会出现在公共仓库和网页中。
- 三个池子按现有规则**盘后**更新，不是盘中实时重算；指数和价格是实时行情。
- 微信提醒仍由本机 DSH 发送，电脑关机时不会送达；「发现」栏目的 AI 每日更新也还没迁到云端。
- GitHub Actions 定时任务可能延迟数分钟，新仓库还可能延迟数小时；如某天 15:13 抓不到当日收盘数据，15:43 / 16:13 / 17:13 / 18:13 会自动重试。云端收盘复核使用最新已完成交易日，延迟到次日也能补跑；如果仍然失败，页面会显示“今日收盘复核未完成”的提示。
- 行情来自腾讯公开接口，可能延迟或限流。
- 温度计数据来自蛋卷基金（雪球）公开指数估值接口，可能晚于股票数据或暂时不可用；失败时页面保留上一次数据。
- 科技主题组来自中证指数官方 PE 历史序列，自行计算近 5 年分位；该组没有 PB 和股息率，分位口径与蛋卷组不完全相同，组内会显示说明。

## 测试

```powershell
# 只根据现有 state.json 生成页面数据
node cloud/daily-update.mjs --build-only

# 干跑一次收盘复核（不写状态）
node cloud/monitor.mjs --close --dry-run
```
