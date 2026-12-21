import { readFile, writeFile, appendFile, stat, rename } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const CONFIG_PATH = path.join(SCRIPT_DIR, 'config.json')
const STATE_PATH = path.join(SCRIPT_DIR, 'state.json')
const LOG_PATH = path.join(SCRIPT_DIR, 'monitor.log')
const TEST_NOTIFY = process.argv.includes('--test-notify')
const CLOSE_MODE = process.argv.includes('--close')
const DRY_RUN = process.argv.includes('--dry-run')
const CLOSE_LATEST = process.argv.includes('--latest-close')
const DESK_NO_NOTIFY = process.env.DESK_NO_NOTIFY === '1'
const FORCE_PREFILTER = process.argv.includes('--prefilter')
const DATE_ARG_INDEX = process.argv.indexOf('--date')
const DATE_ARG =
  DATE_ARG_INDEX >= 0 && /^\d{4}-\d{2}-\d{2}$/.test(String(process.argv[DATE_ARG_INDEX + 1] || ''))
    ? process.argv[DATE_ARG_INDEX + 1]
    : null
const MODE = TEST_NOTIFY
  ? 'test'
  : CLOSE_MODE
    ? DRY_RUN
      ? 'close-dry'
      : 'close'
    : DRY_RUN
      ? 'dry'
      : 'run'

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'

const TENCENT_HEADERS = {
  'User-Agent': USER_AGENT,
  Referer: 'https://gu.qq.com/',
  Accept: '*/*',
}

const SINA_HEADERS = {
  'User-Agent': USER_AGENT,
  Referer: 'https://finance.sina.com.cn/',
  Accept: '*/*',
}

const EASTMONEY_HEADERS = {
  'User-Agent': USER_AGENT,
  Referer: 'https://data.eastmoney.com/xuangu/',
  Accept: 'application/json,text/plain,*/*',
}

const EASTMONEY_NEWS_HEADERS = {
  ...EASTMONEY_HEADERS,
  Referer: 'https://so.eastmoney.com/',
}

const SCREEN_FIELDS = [
  'SECURITY_CODE',
  'SECURITY_NAME_ABBR',
  'NEW_PRICE',
  'CHANGE_RATE',
  'INDUSTRY',
  'PE9',
  'PBNEWMRQ',
  'ROE_WEIGHT',
  'TOI_YOY_RATIO',
  'NETPROFIT_YOY_RATIO',
  'TOTAL_MARKET_CAP',
  'MAX_TRADE_DATE',
]

const SCREEN_FILTER = '(MARKET in ("上交所主板","深交所主板"))(NEW_PRICE>0)'
const SCREEN_PAGE_SIZE = 200
const QUOTE_BATCH_SIZE = 50
const MIN_BARS = 60

const DEFAULT_CONFIG = {
  enabled: true,
  wechatNotify: {
    port: 47832,
    tokenFile: 'C:\\Users\\Yukino\\.dsh\\weixin\\notify.json',
    timeoutMs: 30000,
  },
  focusTop: 20,
  quality: {
    marketSwitchMa: 60,
  },
  etf: {
    enabled: true,
    poolMax: 20,
    rebalanceTradingDays: 10,
    minAvgAmount20: 50000000,
    minBars: 250,
    prefilterAmount: 20000000,
    marketSwitchMa: 20,
  },
  manualWatchCodes: [],
  signals: {
    pullbackBandPct: 1.5,
    breakoutVolumeMultiple: 1.5,
    marketDropPct: -2,
    minMomentum60Pct: 0,
    requireDayOpen: true,
  },
  breakout: {
    enabled: true,
    poolMax: 10,
    minFreeCapYi: 20,
    maxFreeCapYi: 200,
    minTurnoverPct: 3,
    minVolumeRatio: 1.5,
    minAdx: 20,
    maxAdx: 25,
    minChange10Pct: 0,
    maxChange10Pct: 20,
    minLastChangePct: 0,
    minBars: 120,
    macdPersistenceLookback: 120,
    maxMacdSwitches120: 10,
    minStyleConfirmations: 2,
    ignitionConfirmations: 2,
    removeBelowMa20: true,
    removeMacdDeadCross: true,
    redCandleExitEnabled: true,
    redCandleVolumeLookback: 20,
    redCandleVolumeMultiple: 2,
    badNewsRemoval: true,
    manualAddCodes: [],
    manualRemoveCodes: [],
    scoreWeights: {
      volume: 0.3,
      strength: 0.3,
      trend: 0.2,
      position: 0.2,
    },
  },
}

function cleanText(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
}

function toNumber(value) {
  if (value === null || value === undefined) return null
  const text = String(value).trim()
  if (text === '') return null
  const number = Number(text)
  return Number.isFinite(number) ? number : null
}

function round(value, digits = 2) {
  if (!Number.isFinite(value)) return null
  return Number(value.toFixed(digits))
}

function normalizeCode(value) {
  const text = String(value === null || value === undefined ? '' : value).trim()
  if (!/^\d{1,6}$/.test(text)) return ''
  return text.padStart(6, '0')
}

function isAShareCode(code) {
  return /^[036]\d{5}$/.test(String(code))
}

function isMainBoardCode(code) {
  return /^(60|00)\d{4}$/.test(String(code))
}

function isHoldingCode(code) {
  return /^[01356]\d{5}$/.test(String(code))
}

function isRiskName(name) {
  const text = cleanText(name).replace(/\s+/g, '')
  return /ST|退/.test(text.toUpperCase())
}

function mapLimit(items, limit, fn) {
  const results = new Array(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    while (true) {
      const index = next
      next += 1
      if (index >= items.length) break
      results[index] = await fn(items[index], index)
    }
  })
  return Promise.all(workers).then(() => results)
}

function dateUtcMs(text) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(text || ''))
  if (!match) return null
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
}

function shiftDate(date, days) {
  const ms = dateUtcMs(date)
  if (ms === null) return null
  return new Date(ms + days * 86400000).toISOString().slice(0, 10)
}

function tencentSymbol(code) {
  return `${code.startsWith('6') || code.startsWith('5') ? 'sh' : 'sz'}${code}`
}

function formatInZone(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const values = {}
  for (const part of parts) {
    if (part.type !== 'literal') values[part.type] = part.value
  }
  return `${values.year}-${values.month}-${values.day} ${values.hour}:${values.minute}:${values.second}`
}

function shanghaiParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const values = {}
  for (const part of parts) {
    if (part.type !== 'literal') values[part.type] = part.value
  }
  return {
    date: `${values.year}-${values.month}-${values.day}`,
    weekday: values.weekday,
    minutes: Number(values.hour) * 60 + Number(values.minute),
    time: formatInZone(date, 'Asia/Shanghai'),
  }
}

function isTradingSession(parts) {
  if (!['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].includes(parts.weekday)) return false
  return (
    (parts.minutes >= 9 * 60 + 30 && parts.minutes <= 11 * 60 + 30) ||
    (parts.minutes >= 13 * 60 && parts.minutes <= 15 * 60)
  )
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function fetchResponse(url, headers, timeoutMs = 12000) {
  let lastError
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetch(url, {
        headers,
        signal: controller.signal,
        redirect: 'follow',
      })
      if (response.ok) return response
      const error = new Error(`HTTP ${response.status}`)
      error.status = response.status
      if (response.status < 500) throw error
      lastError = error
    } catch (error) {
      lastError = error
      if (error && typeof error.status === 'number' && error.status < 500) throw error
    } finally {
      clearTimeout(timer)
    }
    if (attempt === 0) await sleep(250)
  }
  throw lastError || new Error('request failed')
}

async function fetchText(url, headers) {
  const response = await fetchResponse(url, headers)
  return await response.text()
}

async function fetchJson(url, headers) {
  const text = await fetchText(url, headers)
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new Error('Invalid JSON response')
  }
}

async function fetchGbk(url, headers) {
  const response = await fetchResponse(url, headers)
  const buffer = await response.arrayBuffer()
  try {
    return new TextDecoder('gbk').decode(buffer)
  } catch (error) {
    return new TextDecoder().decode(buffer)
  }
}

function normalizeTencentTime(raw) {
  if (!raw) return null
  const text = String(raw).trim()
  if (/^\d{14}$/.test(text)) {
    return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)} ${text.slice(8, 10)}:${text.slice(10, 12)}:${text.slice(12, 14)}`
  }
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/.test(text)) {
    return text.replace('T', ' ')
  }
  return null
}

function parseTencentQuotes(text) {
  const result = {}
  const pattern = /v_([A-Za-z0-9_.$]+)="([^"]*)";?/g
  let match
  while ((match = pattern.exec(text)) !== null) {
    result[match[1]] = match[2].split('~')
  }
  return result
}

async function fetchTencentFields(symbols) {
  const unique = [...new Set(symbols)].sort()
  if (unique.length === 0) return {}
  const text = await fetchGbk(`https://qt.gtimg.cn/q=${unique.join(',')}`, TENCENT_HEADERS)
  return parseTencentQuotes(text)
}

function parseTencentStock(code, fields) {
  const price = toNumber(fields[3])
  if (price === null || price <= 0) return null
  const quoteTime = normalizeTencentTime(fields[30])
  return {
    code,
    name: cleanText(fields[1]) || code,
    price,
    previousClose: toNumber(fields[4]),
    open: toNumber(fields[5]),
    volume: toNumber(fields[6]),
    change: toNumber(fields[31]),
    changePct: toNumber(fields[32]),
    momentum60: toNumber(fields[71]),
    quoteTime,
    quoteDate: quoteTime ? quoteTime.slice(0, 10) : null,
    zone: 'cn',
  }
}

function chunk(items, size) {
  const chunks = []
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size))
  }
  return chunks
}

async function fetchStockQuotes(codes) {
  const clean = [...new Set((codes || []).map(String).filter(isAShareCode))]
  const quotes = {}
  await Promise.all(
    chunk(clean, QUOTE_BATCH_SIZE).map(async (batch) => {
      const fieldsBySymbol = await fetchTencentFields(batch.map(tencentSymbol))
      for (const code of batch) {
        const fields = fieldsBySymbol[tencentSymbol(code)]
        if (!fields) continue
        const quote = parseTencentStock(code, fields)
        if (quote) quotes[code] = quote
      }
    }),
  )
  return quotes
}

async function fetchIndexQuote(symbol) {
  const fieldsBySymbol = await fetchTencentFields([symbol])
  const fields = fieldsBySymbol[symbol]
  if (!fields) return null
  const price = toNumber(fields[3])
  if (price === null) return null
  const quoteTime = normalizeTencentTime(fields[30])
  return {
    symbol,
    price,
    changePct: toNumber(fields[32]),
    quoteTime,
    quoteDate: quoteTime ? quoteTime.slice(0, 10) : null,
  }
}

async function fetchDailyBars(code) {
  const symbol = tencentSymbol(code)
  const json = await fetchJson(
    `https://web.ifzq.gtimg.cn/appstock/app/kline/kline?param=${symbol},day,,,70`,
    TENCENT_HEADERS,
  )
  const data = json && json.data && json.data[symbol]
  const rows = data && (Array.isArray(data.day) ? data.day : Array.isArray(data.qfqday) ? data.qfqday : null)
  if (!rows) return []
  return rows
    .map((row) => {
      if (!Array.isArray(row) || row.length < 6) return null
      const date = String(row[0]).slice(0, 10)
      const open = toNumber(row[1])
      const close = toNumber(row[2])
      const high = toNumber(row[3])
      const low = toNumber(row[4])
      const volume = toNumber(row[5])
      if (!date || close === null || volume === null) return null
      return { date, open, close, high, low, volume }
    })
    .filter(Boolean)
}

async function fetchQfqDailyBars(code, count = 160) {
  const symbol = tencentSymbol(code)
  try {
    const json = await fetchJson(
      `https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketData.getKLineData?symbol=${symbol}&scale=240&ma=no&datalen=${count}`,
      SINA_HEADERS,
    )
    if (Array.isArray(json) && json.length > 0) {
      return json
        .map((row) => {
          const date = String(row.day || '').slice(0, 10)
          const open = toNumber(row.open)
          const close = toNumber(row.close)
          const high = toNumber(row.high)
          const low = toNumber(row.low)
          const volumeShares = toNumber(row.volume)
          if (!date || close === null || volumeShares === null) return null
          // Sina 的成交量单位是“股”；和腾讯行情/日线的“手”保持一致。
          return { date, open, close, high, low, volume: volumeShares / 100 }
        })
        .filter(Boolean)
    }
  } catch (error) {
    // Fall through to Tencent as a best-effort backup.
  }
  try {
    const json = await fetchJson(
      `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${symbol},day,,,${count},qfq`,
      TENCENT_HEADERS,
    )
    const data = json && json.data && json.data[symbol]
    const rows = data && (Array.isArray(data.qfqday) ? data.qfqday : Array.isArray(data.day) ? data.day : null)
    if (!rows) return []
    return rows
      .map((row) => {
        if (!Array.isArray(row) || row.length < 6) return null
        const date = String(row[0]).slice(0, 10)
        const open = toNumber(row[1])
        const close = toNumber(row[2])
        const high = toNumber(row[3])
        const low = toNumber(row[4])
        const volume = toNumber(row[5])
        if (!date || close === null || volume === null) return null
        return { date, open, close, high, low, volume }
      })
      .filter(Boolean)
  } catch (error) {
    return []
  }
}

async function fetchIndexDailyBars(symbol = 'sh000300', count = 160) {
  try {
    const json = await fetchJson(
      `https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketData.getKLineData?symbol=${symbol}&scale=240&ma=no&datalen=${count}`,
      SINA_HEADERS,
    )
    if (!Array.isArray(json)) return []
    return json
      .map((row) => ({
        date: String(row.day || '').slice(0, 10),
        open: toNumber(row.open),
        high: toNumber(row.high),
        low: toNumber(row.low),
        close: toNumber(row.close),
        volume: toNumber(row.volume),
      }))
      .filter((row) => row.date && Number.isFinite(row.close))
  } catch (error) {
    return []
  }
}

function buildMarketSwitch(bars, dataDate, maPeriod) {
  const period = Math.max(2, Math.trunc(Number(maPeriod) || 60))
  const recent = (bars || []).filter((bar) => bar.date <= dataDate && Number.isFinite(bar.close))
  const last = recent[recent.length - 1]
  if (!last) return { available: false, on: false, date: null, close: null, ma: null, maPeriod: period }
  const ma = smaAt(recent.map((bar) => bar.close), period)
  const available = Number.isFinite(ma) && last.date === dataDate
  return {
    available,
    on: available && last.close > ma,
    date: last.date,
    close: round(last.close, 2),
    ma: round(ma, 2),
    maPeriod: period,
  }
}

async function getIndexMarketSwitch(dataDate, maPeriod) {
  const period = Math.max(2, Math.trunc(Number(maPeriod) || 60))
  const bars = await fetchIndexDailyBars('sh000300', Math.max(160, period + 80))
  return buildMarketSwitch(bars, dataDate, period)
}

const ETF_MONEY_NAME = /日利|添益|货币|短融|现金管理/

async function fetchEtfListRows() {
  const rows = []
  for (let page = 1; page <= 30; page += 1) {
    const url = `https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page=${page}&num=100&sort=symbol&asc=1&node=etf_hq_fund`
    let json
    try {
      json = await fetchJson(url, SINA_HEADERS)
    } catch (error) {
      if (rows.length === 0) throw error
      break
    }
    if (!Array.isArray(json) || json.length === 0) break
    rows.push(...json)
    if (json.length < 100) break
  }
  return rows
}

function adjustEtfBars(rawBars) {
  const bars = rawBars.map((bar) => ({ ...bar }))
  const events = []
  for (let index = 1; index < rawBars.length; index += 1) {
    const ratio = rawBars[index].close / rawBars[index - 1].close
    if (Number.isFinite(ratio) && (ratio > 1.22 || ratio < 0.78)) events.push({ index, ratio })
  }
  for (const event of events) {
    for (let index = 0; index < event.index; index += 1) {
      bars[index].open *= event.ratio
      bars[index].high *= event.ratio
      bars[index].low *= event.ratio
      bars[index].close *= event.ratio
      bars[index].volume /= event.ratio
    }
  }
  return bars
}

async function evaluateEtfTrendPool(config, dataDate) {
  const cfg = config.etf || {}
  const minBars = Math.max(120, Math.trunc(Number(cfg.minBars) || 250))
  const poolMax = Math.max(1, Math.min(50, Math.trunc(Number(cfg.poolMax) || 20)))
  const prefilterAmount = Number(cfg.prefilterAmount) || 0
  const minAvgAmount20 = Number(cfg.minAvgAmount20) || 50000000

  const rawRows = await fetchEtfListRows()
  const candidateRows = rawRows
    .map((row) => ({
      code: normalizeCode(row.code),
      name: cleanText(row.name) || String(row.code || ''),
      amount: toNumber(row.amount) || 0,
    }))
    .filter(
      (row) =>
        row.code &&
        /ETF/i.test(row.name) &&
        !ETF_MONEY_NAME.test(row.name) &&
        !isRiskName(row.name) &&
        row.amount >= prefilterAmount,
    )

  const fetched = await mapLimit(candidateRows, 16, async (row) => {
    let bars = []
    try {
      bars = await fetchQfqDailyBars(row.code, Math.max(300, minBars + 80))
    } catch (error) {
      bars = []
    }
    return { ...row, bars: bars.filter((bar) => bar.date <= dataDate) }
  })
  const freshCount = fetched.filter((row) => {
    const bars = row.bars
    return bars.length > 0 && bars[bars.length - 1].date === dataDate
  }).length
  if (fetched.length > 0 && freshCount === 0) {
    throw new Error(`ETF 日线尚未更新到 ${dataDate}`)
  }

  const marketSwitch = await getIndexMarketSwitch(dataDate, Number(cfg.marketSwitchMa) || 20)
  const passing = []
  let evaluatedCount = 0
  for (const row of fetched) {
    if (row.bars.length < minBars) continue
    const bars = adjustEtfBars(row.bars)
    if (bars[bars.length - 1].date !== dataDate) continue
    const closes = bars.map((bar) => bar.close)
    const count = closes.length
    const close = closes[count - 1]
    const ma20 = smaAt(closes, 20)
    const ma60 = smaAt(closes, 60)
    const ma120 = smaAt(closes, 120)
    if (![close, ma20, ma60, ma120].every(Number.isFinite)) continue
    if (!(close > ma20 && ma20 > ma60 && ma60 > ma120)) continue
    const ret20 = closes[count - 1 - 20] > 0 ? (close / closes[count - 1 - 20] - 1) * 100 : null
    const ret60 = closes[count - 1 - 60] > 0 ? (close / closes[count - 1 - 60] - 1) * 100 : null
    if (!Number.isFinite(ret20) || !Number.isFinite(ret60) || !(ret60 > 0)) continue
    const recent20 = bars.slice(-20)
    const avgAmount20 = average(
      recent20.map((bar) => (Number.isFinite(bar.close) && Number.isFinite(bar.volume) ? bar.close * bar.volume * 100 : null)),
    )
    if (!(avgAmount20 >= minAvgAmount20)) continue
    evaluatedCount += 1
    passing.push({
      code: row.code,
      name: row.name,
      close: round(close, 3),
      ma20: round(ma20, 3),
      ma60: round(ma60, 3),
      ma120: round(ma120, 3),
      ret20: round(ret20, 2),
      ret60: round(ret60, 2),
      avgAmount20: round(avgAmount20, 0),
      score: round(0.5 * ret20 + 0.5 * ret60, 1),
    })
  }
  passing.sort((left, right) => {
    if (right.score !== left.score) return right.score - left.score
    return left.code.localeCompare(right.code)
  })
  const entries = passing.slice(0, poolMax).map((item, index) => ({ ...item, rank: index + 1 }))

  return {
    tradeDate: dataDate,
    updatedAt: formatInZone(new Date(), 'Asia/Shanghai'),
    rebalanceDate: dataDate,
    marketSwitch,
    universeCount: rawRows.length,
    candidateCount: candidateRows.length,
    evaluatedCount,
    passingCount: passing.length,
    entries,
  }
}

async function etfRebalanceDue(stateEtf, config, dataDate) {
  const cfg = config.etf || {}
  if (cfg.enabled === false) return { due: false, reason: 'disabled', tradingDays: 0 }
  const lastDate = stateEtf && stateEtf.rebalanceDate ? stateEtf.rebalanceDate : null
  if (!lastDate) return { due: true, reason: 'first', tradingDays: null }
  const period = Math.max(1, Math.trunc(Number(cfg.rebalanceTradingDays) || 10))
  const bars = await fetchIndexDailyBars('sh000300', Math.max(120, period * 12))
  const dates = new Set(
    bars
      .map((bar) => bar.date)
      .filter((date) => date > lastDate && date <= dataDate),
  )
  return { due: dates.size >= period, reason: 'schedule', tradingDays: dates.size }
}

function percentileMap(items, getValue, higherBetter) {
  const values = []
  for (const item of items) {
    const value = getValue(item)
    if (Number.isFinite(value)) values.push({ code: item.code, value })
  }
  values.sort((a, b) => a.value - b.value)
  const map = new Map()
  if (values.length === 0) return map
  let index = 0
  while (index < values.length) {
    let end = index
    while (end + 1 < values.length && values[end + 1].value === values[index].value) end += 1
    const averageRank = (index + end) / 2
    const percentile = values.length === 1 ? 50 : (averageRank / (values.length - 1)) * 100
    const score = higherBetter ? percentile : 100 - percentile
    for (let cursor = index; cursor <= end; cursor += 1) map.set(values[cursor].code, score)
    index = end + 1
  }
  return map
}

function historicalPercentile(values, current, minSamples = 120) {
  const samples = values.filter((value) => Number.isFinite(value) && value > 0)
  if (!Number.isFinite(current) || current <= 0 || samples.length < minSamples) return null
  let below = 0
  for (const value of samples) if (value <= current) below += 1
  return round((below / samples.length) * 100, 1)
}

async function fetchValuationHistory(code) {
  const filter = `(SECURITY_CODE%3D%22${code}%22)`
  const url = `https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_VALUEANALYSIS_DET&columns=TRADE_DATE,PE_TTM,PB_MRQ&filter=${filter}&pageNumber=1&pageSize=1250&sortColumns=TRADE_DATE&sortTypes=-1`
  const json = await fetchJson(url, { ...EASTMONEY_HEADERS, Referer: 'https://emweb.securities.eastmoney.com/' })
  const rows = json && json.result && json.result.data
  if (!Array.isArray(rows) || rows.length === 0) return null
  const latest = rows[0] || {}
  const peTtm = toNumber(latest.PE_TTM)
  const pbMrq = toNumber(latest.PB_MRQ)
  const peValues = rows.map((row) => toNumber(row.PE_TTM))
  const pbValues = rows.map((row) => toNumber(row.PB_MRQ))
  return {
    date: String(latest.TRADE_DATE || '').slice(0, 10) || null,
    samples: rows.length,
    peTtm,
    pbMrq,
    pePct5y: historicalPercentile(peValues, peTtm),
    pbPct5y: historicalPercentile(pbValues, pbMrq),
  }
}

function computeQualityTrigger({ quote, bars, dataDate, config }) {
  const price = quote && quote.price
  if (!Number.isFinite(price)) return { status: 'noquote', dataDate: dataDate || null }
  const prior = (bars || []).filter((bar) => bar.date < dataDate).slice(-60)
  if (prior.length < 60) {
    return { status: 'insufficient', dataDate: dataDate || null, price: round(price, 2) }
  }
  const recent20 = prior.slice(-20)
  const ma20 = average(recent20.map((bar) => bar.close))
  const ma60 = average(prior.map((bar) => bar.close))
  const high20 = Math.max(...recent20.map((bar) => bar.high).filter(Number.isFinite))
  const avgVolume20 = average(recent20.map((bar) => bar.volume))
  const momentum60 =
    Number.isFinite(quote.momentum60)
      ? quote.momentum60
      : Number.isFinite(prior[0] && prior[0].close) && prior[0].close > 0
        ? (price / prior[0].close - 1) * 100
        : null
  const band = Math.abs(Number(config.signals.pullbackBandPct)) / 100
  const distanceMa20Pct = (price / ma20 - 1) * 100
  const distanceMa60Pct = (price / ma60 - 1) * 100
  const trendPass = price > ma60 && ma20 > ma60
  const momentumPass = Number.isFinite(momentum60) && momentum60 > Number(config.signals.minMomentum60Pct)
  const dayOpenOk = !config.signals.requireDayOpen || !Number.isFinite(quote.open) || price >= quote.open
  const pullback =
    trendPass && momentumPass && price >= ma20 * (1 - band) && price <= ma20 * (1 + band) && dayOpenOk
  const todayBar = (bars || []).find((bar) => bar.date === dataDate) || null
  const todayVolume = todayBar && Number.isFinite(todayBar.volume) ? todayBar.volume : quote.volume
  const volumeMultiple =
    Number.isFinite(todayVolume) && Number.isFinite(avgVolume20) && avgVolume20 > 0
      ? todayVolume / avgVolume20
      : null
  const breakout =
    trendPass &&
    momentumPass &&
    price > high20 &&
    volumeMultiple !== null &&
    volumeMultiple >= Number(config.signals.breakoutVolumeMultiple)
  let status = 'waiting'
  if (pullback || breakout) status = 'triggered'
  else if (!trendPass) status = 'trend'
  else if (!momentumPass) status = 'momentum'
  return {
    status,
    dataDate: dataDate || null,
    price: round(price, 2),
    open: Number.isFinite(quote.open) ? round(quote.open, 2) : null,
    ma20: round(ma20, 2),
    ma60: round(ma60, 2),
    high20: round(high20, 2),
    avgVolume20: round(avgVolume20, 0),
    volumeMultiple: volumeMultiple === null ? null : round(volumeMultiple, 2),
    distanceMa20Pct: round(distanceMa20Pct, 2),
    distanceMa60Pct: round(distanceMa60Pct, 2),
    momentum60: Number.isFinite(momentum60) ? round(momentum60, 2) : null,
    trendPass,
    momentumPass,
    pullbackPass: pullback,
    breakoutPass: breakout,
    pullbackLow: round(ma20 * (1 - band), 2),
    pullbackHigh: round(ma20 * (1 + band), 2),
    bandPct: Number(config.signals.pullbackBandPct),
    breakoutVolumeThreshold: Number(config.signals.breakoutVolumeMultiple),
  }
}

function computeQualityHints(pick) {
  const hints = []
  const valuation = pick.valuation5y
  if (valuation && Number.isFinite(valuation.pePct5y) && Number.isFinite(valuation.pbPct5y)) {
    if (valuation.pePct5y <= 30 && valuation.pbPct5y <= 30) hints.push('valuationLow')
    else if (valuation.pePct5y >= 70 && valuation.pbPct5y >= 70) hints.push('valuationHigh')
    if (valuation.pePct5y <= 30 && valuation.pbPct5y >= 70) hints.push('peLowPbHigh')
  }
  if (Number.isFinite(pick.change60Pct) && pick.change60Pct >= 30) hints.push('rise60')
  if (Number.isFinite(pick.fromHigh250Pct) && pick.fromHigh250Pct > -5) hints.push('nearHigh')
  if (pick.trigger && Number.isFinite(pick.trigger.distanceMa20Pct) && pick.trigger.distanceMa20Pct >= 10) {
    hints.push('extendedMa20')
  }
  return hints
}

function applyFocusTransition(previous, next) {
  const tradeDate = next.tradeDate
  const sameDay = Boolean(previous && previous.tradeDate === tradeDate)
  const base =
    sameDay && previous.dayBase && Array.isArray(previous.dayBase.picks)
      ? previous.dayBase
      : {
          tradeDate: previous && previous.tradeDate ? previous.tradeDate : tradeDate,
          picks: (previous && Array.isArray(previous.picks) ? previous.picks : []).map((pick) => ({
            code: pick.code,
            name: pick.name,
            rank: pick.rank ?? null,
            addedDate: pick.addedDate || null,
          })),
        }
  const baseByCode = new Map(base.picks.map((pick) => [pick.code, pick]))
  const previousByCode = new Map(
    (previous && Array.isArray(previous.picks) ? previous.picks : []).map((pick) => [pick.code, pick]),
  )
  const picks = next.picks.map((pick) => {
    const before = previousByCode.get(pick.code)
    const basePick = baseByCode.get(pick.code)
    const addedDate =
      (before && before.addedDate) ||
      (basePick && basePick.addedDate) ||
      (basePick ? base.tradeDate : tradeDate)
    return { ...pick, addedDate, isNew: !basePick }
  })
  const nextCodes = new Set(picks.map((pick) => pick.code))
  const removed = base.picks
    .filter((pick) => !nextCodes.has(pick.code))
    .map((pick) => ({
      code: pick.code,
      name: pick.name || pick.code,
      rank: pick.rank ?? null,
      removedDate: tradeDate,
    }))
  return {
    ...next,
    picks,
    removed,
    changeBaseDate: base.tradeDate,
    dayBase: base,
  }
}

async function computeDailyFocus(config) {
  const params = new URLSearchParams({
    sty: SCREEN_FIELDS.join(','),
    filter: SCREEN_FILTER,
    p: '1',
    ps: String(SCREEN_PAGE_SIZE),
    st: 'TOTAL_MARKET_CAP',
    sr: '-1',
    source: 'SELECT_SECURITIES',
    client: 'WEB',
  })

  const json = await fetchJson(
    `https://data.eastmoney.com/dataapi/xuangu/list?${params.toString()}`,
    EASTMONEY_HEADERS,
  )
  const rows = json && json.result && json.result.data
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('选股数据为空')

  const draft = rows
    .map((row) => {
      const code = normalizeCode(row.SECURITY_CODE)
      if (!isMainBoardCode(code)) return null
      return {
        code,
        name: cleanText(row.SECURITY_NAME_ABBR) || code,
        industry: cleanText(row.INDUSTRY) || null,
        price: toNumber(row.NEW_PRICE),
        pe: toNumber(row.PE9),
        pb: toNumber(row.PBNEWMRQ),
        roe: toNumber(row.ROE_WEIGHT),
        revenueGrowth: toNumber(row.TOI_YOY_RATIO),
        profitGrowth: toNumber(row.NETPROFIT_YOY_RATIO),
        marketCap: toNumber(row.TOTAL_MARKET_CAP),
        tradeDate: cleanText(row.MAX_TRADE_DATE).slice(0, 10) || null,
        momentum60: null,
      }
    })
    .filter(Boolean)

  const quotes = await fetchStockQuotes(draft.map((item) => item.code))
  const stocks = draft
    .map((item) => {
      const quote = quotes[item.code]
      return {
        ...item,
        name: (quote && quote.name) || item.name,
        price: quote && quote.price !== null ? quote.price : item.price,
        changePct: quote && quote.changePct !== null ? quote.changePct : null,
        momentum60: quote ? quote.momentum60 : null,
        quoteTime: quote ? quote.quoteTime : null,
        quoteDate: quote ? quote.quoteDate : null,
      }
    })
    .filter((item) => item.price !== null && item.price > 0)

  const eligible = stocks.filter((stock) => {
    const required = [stock.roe, stock.revenueGrowth, stock.profitGrowth, stock.pe, stock.pb, stock.price]
    if (!required.every(Number.isFinite)) return false
    if (isRiskName(stock.name)) return false
    if (stock.roe < 8) return false
    if (stock.revenueGrowth < 0) return false
    if (stock.profitGrowth < 0) return false
    if (stock.pe <= 0 || stock.pe > 60) return false
    if (stock.pb <= 0 || stock.pb > 10) return false
    return true
  })

  const qualityMap = percentileMap(eligible, (stock) => stock.roe, true)
  const revenueMap = percentileMap(eligible, (stock) => stock.revenueGrowth, true)
  const profitMap = percentileMap(eligible, (stock) => stock.profitGrowth, true)
  const peMap = percentileMap(eligible, (stock) => stock.pe, false)
  const pbMap = percentileMap(eligible, (stock) => stock.pb, false)
  const momentumMap = percentileMap(eligible, (stock) => stock.momentum60, true)

  const scored = eligible
    .map((stock) => {
      const quality = qualityMap.has(stock.code) ? qualityMap.get(stock.code) : null
      const growthParts = [revenueMap.get(stock.code), profitMap.get(stock.code)].filter(Number.isFinite)
      const growth =
        growthParts.length > 0 ? growthParts.reduce((sum, value) => sum + value, 0) / growthParts.length : null
      const valuationParts = [peMap.get(stock.code), pbMap.get(stock.code)].filter(Number.isFinite)
      const valuation =
        valuationParts.length > 0
          ? valuationParts.reduce((sum, value) => sum + value, 0) / valuationParts.length
          : null
      const momentum = momentumMap.has(stock.code) ? momentumMap.get(stock.code) : null
      const factors = [
        { weight: 25, score: quality },
        { weight: 25, score: growth },
        { weight: 25, score: valuation },
        { weight: 25, score: momentum },
      ]
      let numerator = 0
      let denominator = 0
      for (const factor of factors) {
        if (factor.weight > 0 && Number.isFinite(factor.score)) {
          numerator += factor.weight * factor.score
          denominator += factor.weight
        }
      }
      const composite = denominator > 0 ? numerator / denominator : null
      return {
        code: stock.code,
        name: stock.name,
        industry: stock.industry,
        price: stock.price,
        pe: stock.pe,
        pb: stock.pb,
        roe: stock.roe,
        revenueGrowth: stock.revenueGrowth,
        profitGrowth: stock.profitGrowth,
        marketCap: stock.marketCap,
        momentum60: stock.momentum60,
        quoteTime: stock.quoteTime,
        quoteDate: stock.quoteDate,
        tradeDate: stock.tradeDate,
        quality: Number.isFinite(quality) ? round(quality, 1) : null,
        growth: Number.isFinite(growth) ? round(growth, 1) : null,
        valuation: Number.isFinite(valuation) ? round(valuation, 1) : null,
        momentum: Number.isFinite(momentum) ? round(momentum, 1) : null,
        composite: Number.isFinite(composite) ? round(composite, 1) : null,
      }
    })
    .filter((stock) => stock.composite !== null)
    .sort((a, b) => {
      if (b.composite !== a.composite) return b.composite - a.composite
      if ((b.quality || 0) !== (a.quality || 0)) return (b.quality || 0) - (a.quality || 0)
      if ((b.marketCap || 0) !== (a.marketCap || 0)) return (b.marketCap || 0) - (a.marketCap || 0)
      return a.code.localeCompare(b.code)
    })

  const top = Math.max(1, Math.min(50, Math.trunc(Number(config.focusTop) || 20)))
  const tradeDate =
    stocks
      .map((stock) => stock.tradeDate)
      .filter(Boolean)
      .sort()
      .pop() || shanghaiParts().date
  const marketSwitch = await getIndexMarketSwitch(
    tradeDate,
    Number(config.quality && config.quality.marketSwitchMa) || 60,
  )

  const picks = scored.slice(0, top).map((stock, index) => ({ ...stock, rank: index + 1 }))
  const extras = await mapLimit(picks, 5, async (pick) => {
    const quote = quotes[pick.code]
    const dataDate = (quote && quote.quoteDate) || pick.tradeDate
    let bars = []
    try {
      bars = await fetchDailyBars(pick.code)
    } catch (error) {
      bars = []
    }
    let historyBars = []
    try {
      historyBars = await fetchQfqDailyBars(pick.code, 300)
    } catch (error) {
      historyBars = []
    }
    let valuation5y = null
    try {
      valuation5y = await fetchValuationHistory(pick.code)
    } catch (error) {
      valuation5y = null
    }
    const trigger = computeQualityTrigger({ quote, bars, dataDate, config })
    const recent = historyBars
      .filter((bar) => Number.isFinite(bar.high) && Number.isFinite(bar.close))
      .slice(-250)
    let fromHigh250Pct = null
    if (recent.length >= 60) {
      const high = Math.max(...recent.map((bar) => bar.high))
      const last = recent[recent.length - 1].close
      if (high > 0) fromHigh250Pct = round((last / high - 1) * 100, 2)
    }
    const change60Pct = Number.isFinite(pick.momentum60)
      ? round(pick.momentum60, 2)
      : Number.isFinite(trigger.momentum60)
        ? trigger.momentum60
        : null
    return { code: pick.code, dataDate, trigger, fromHigh250Pct, change60Pct, valuation5y }
  })
  const extraByCode = new Map(extras.map((item) => [item.code, item]))
  const enrichedPicks = picks.map((pick) => {
    const extra = extraByCode.get(pick.code)
    if (!extra) return pick
    const merged = { ...pick, ...extra }
    merged.hints = computeQualityHints(merged)
    return merged
  })
  let marketDropPause = false
  let marketChangePct = null
  try {
    const marketQuote = await fetchIndexQuote('sh000300')
    marketChangePct = marketQuote && Number.isFinite(marketQuote.changePct) ? marketQuote.changePct : null
    marketDropPause = marketChangePct !== null && marketChangePct <= Number(config.signals.marketDropPct)
  } catch (error) {
    marketDropPause = false
  }

  return {
    tradeDate,
    computedAt: formatInZone(new Date(), 'Asia/Shanghai'),
    passingCount: eligible.length,
    marketSwitch,
    marketDropPause,
    marketChangePct,
    picks: enrichedPicks,
  }
}

function average(values) {
  const numbers = values.filter((value) => Number.isFinite(value))
  if (numbers.length === 0) return null
  return numbers.reduce((sum, value) => sum + value, 0) / numbers.length
}

function smaAt(values, period, endIndex = values.length - 1) {
  if (!Array.isArray(values) || period <= 0 || endIndex < period - 1 || endIndex >= values.length) {
    return null
  }
  let total = 0
  for (let index = endIndex - period + 1; index <= endIndex; index += 1) {
    const value = values[index]
    if (!Number.isFinite(value)) return null
    total += value
  }
  return total / period
}

function emaSeries(values, period) {
  const result = new Array(values.length)
  if (values.length === 0) return result
  const factor = 2 / (period + 1)
  let previous = values[0]
  result[0] = previous
  for (let index = 1; index < values.length; index += 1) {
    previous = values[index] * factor + previous * (1 - factor)
    result[index] = previous
  }
  return result
}

function computeMacdState(closes) {
  const ema12 = emaSeries(closes, 12)
  const ema26 = emaSeries(closes, 26)
  const dif = ema12.map((value, index) => value - ema26[index])
  const dea = emaSeries(dif, 9)
  const last = dif.length - 1
  if (last < 3) return null
  const goldenCrossAt = (index) =>
    index >= 1 && dif[index - 1] <= dea[index - 1] && dif[index] > dea[index]
  const deadCrossAt = (index) =>
    index >= 1 && dif[index - 1] >= dea[index - 1] && dif[index] < dea[index]
  return {
    dif: dif[last],
    dea: dea[last],
    goldenCrossToday: goldenCrossAt(last),
    goldenCrossPrev: goldenCrossAt(last - 1),
    goldenCross2d: goldenCrossAt(last) || goldenCrossAt(last - 1),
    deadCrossToday: deadCrossAt(last),
    deadCrossPrev: deadCrossAt(last - 1),
    deadCross2d: deadCrossAt(last) || deadCrossAt(last - 1),
  }
}

function computeMacdPersistence(closes, lookback = 120) {
  if (!Array.isArray(closes) || closes.length < 2) return null
  const ema12 = emaSeries(closes, 12)
  const ema26 = emaSeries(closes, 26)
  const dif = ema12.map((value, index) => value - ema26[index])
  const dea = emaSeries(dif, 9)
  const start = Math.max(0, dif.length - lookback)
  let switches = 0
  let maxRun = 1
  let run = 1
  let currentRun = 1
  let previousSign = null
  for (let index = start; index < dif.length; index += 1) {
    const sign = dif[index] >= dea[index] ? 1 : -1
    if (previousSign === null) {
      previousSign = sign
      continue
    }
    if (sign === previousSign) {
      run += 1
      currentRun += 1
    } else {
      switches += 1
      maxRun = Math.max(maxRun, run)
      run = 1
      currentRun = 1
      previousSign = sign
    }
  }
  maxRun = Math.max(maxRun, run)
  const length = dif.length - start
  return {
    lookback: length,
    switches,
    maxRun,
    avgRun: length / (switches + 1),
    currentRun,
  }
}

function computeAdxState(bars, period = 14) {
  const count = bars.length
  if (count < period * 2 + 2) return null
  const trueRanges = []
  const plusMovements = []
  const minusMovements = []
  for (let index = 1; index < count; index += 1) {
    const previous = bars[index - 1]
    const current = bars[index]
    const upMove = current.high - previous.high
    const downMove = previous.low - current.low
    plusMovements.push(upMove > downMove && upMove > 0 ? upMove : 0)
    minusMovements.push(downMove > upMove && downMove > 0 ? downMove : 0)
    trueRanges.push(
      Math.max(
        current.high - current.low,
        Math.abs(current.high - previous.close),
        Math.abs(current.low - previous.close),
      ),
    )
  }
  const length = trueRanges.length
  const smooth = (values) => {
    const result = new Array(length).fill(null)
    let total = 0
    for (let index = 0; index < period; index += 1) total += values[index]
    result[period - 1] = total
    for (let index = period; index < length; index += 1) {
      result[index] = result[index - 1] - result[index - 1] / period + values[index]
    }
    return result
  }
  const smoothTr = smooth(trueRanges)
  const smoothPlus = smooth(plusMovements)
  const smoothMinus = smooth(minusMovements)
  const dx = new Array(length).fill(null)
  const plusDI = new Array(length).fill(null)
  const minusDI = new Array(length).fill(null)
  for (let index = period - 1; index < length; index += 1) {
    if (!(smoothTr[index] > 0)) continue
    plusDI[index] = (100 * smoothPlus[index]) / smoothTr[index]
    minusDI[index] = (100 * smoothMinus[index]) / smoothTr[index]
    const diSum = plusDI[index] + minusDI[index]
    dx[index] = diSum > 0 ? (100 * Math.abs(plusDI[index] - minusDI[index])) / diSum : 0
  }
  const firstAdxIndex = 2 * period - 2
  if (firstAdxIndex >= length) return null
  let total = 0
  let dxCount = 0
  for (let index = period - 1; index <= firstAdxIndex; index += 1) {
    if (dx[index] === null) continue
    total += dx[index]
    dxCount += 1
  }
  if (dxCount < period) return null
  const adx = new Array(length).fill(null)
  let currentAdx = total / period
  adx[firstAdxIndex] = currentAdx
  for (let index = firstAdxIndex + 1; index < length; index += 1) {
    currentAdx = (currentAdx * (period - 1) + (dx[index] ?? currentAdx)) / period
    adx[index] = currentAdx
  }
  const last = length - 1
  if (adx[last] === null || adx[last - 1] === null) return null
  return {
    adx: adx[last],
    adxPrev: adx[last - 1],
    plusDI: plusDI[last],
    minusDI: minusDI[last],
  }
}

function scoreInRange(value, low, high) {
  if (!Number.isFinite(value)) return 0
  if (high === low) return value >= high ? 100 : 0
  return Math.max(0, Math.min(100, ((value - low) / (high - low)) * 100))
}

function computeBreakoutMetrics(bars, row, config) {
  const cfg = config.breakout
  if (!Array.isArray(bars)) return null
  const cleanBars = bars.filter(
    (bar) =>
      bar &&
      bar.date &&
      bar.date <= row.tradeDate &&
      Number.isFinite(bar.open) &&
      Number.isFinite(bar.close) &&
      Number.isFinite(bar.high) &&
      Number.isFinite(bar.low) &&
      Number.isFinite(bar.volume),
  )
  if (cleanBars.length < Math.max(90, cfg.minBars)) return null
  if (cleanBars[cleanBars.length - 1].date !== row.tradeDate) return null

  const recent = cleanBars.slice(-160)
  const count = recent.length
  const closes = recent.map((bar) => bar.close)
  const highs = recent.map((bar) => bar.high)
  const lows = recent.map((bar) => bar.low)
  const volumes = recent.map((bar) => bar.volume)
  const close = closes[count - 1]
  const ma5 = smaAt(closes, 5)
  const ma10 = smaAt(closes, 10)
  const ma20 = smaAt(closes, 20)
  const ma60 = smaAt(closes, 60)
  const ma20Prev5 = smaAt(closes, 20, count - 6)
  if (![ma5, ma10, ma20, ma60, ma20Prev5].every(Number.isFinite)) return null

  const macd = computeMacdState(closes)
  const adx = computeAdxState(recent, 14)
  if (!macd || !adx) return null
  const macdPersistence = computeMacdPersistence(closes, Number(cfg.macdPersistenceLookback) || 120)

  const midPrev = smaAt(closes, 20, count - 2)
  const midPrev2 = count >= 3 ? smaAt(closes, 20, count - 3) : null
  const midCrossToday = midPrev !== null && closes[count - 2] <= midPrev && close > ma20
  const midCrossPrev =
    midPrev !== null &&
    midPrev2 !== null &&
    closes[count - 3] <= midPrev2 &&
    closes[count - 2] > midPrev

  const prev5Volumes = volumes.slice(count - 6, count - 1)
  const avgVolumePrev20 = average(volumes.slice(count - 21, count - 1))
  const avgVolume5Incl = average(volumes.slice(-5))
  const avgVolume20Incl = average(volumes.slice(-20))
  const todayVolume = volumes[count - 1]
  const avgVolumePrev5 = average(prev5Volumes)
  const volumeRatio = avgVolumePrev5 > 0 ? todayVolume / avgVolumePrev5 : null
  const computedTurnoverPct =
    row.freeCapYuan > 0 && row.price > 0 && Number.isFinite(todayVolume)
      ? (todayVolume * 100 * row.price * 100) / row.freeCapYuan
      : null
  const turnoverPct = Number.isFinite(computedTurnoverPct)
    ? computedTurnoverPct
    : Number.isFinite(row.turnoverRate) && row.turnoverRate > 0
      ? row.turnoverRate
      : null
  const lastChangePct =
    closes[count - 2] > 0
      ? (close / closes[count - 2] - 1) * 100
      : Number.isFinite(row.changePct)
        ? row.changePct
        : null
  const change10Pct = count > 10 && closes[count - 11] > 0 ? (close / closes[count - 11] - 1) * 100 : null
  const change3Pct = count > 3 && closes[count - 4] > 0 ? (close / closes[count - 4] - 1) * 100 : null
  const closePositionPct =
    highs[count - 1] > lows[count - 1]
      ? ((close - lows[count - 1]) / (highs[count - 1] - lows[count - 1])) * 100
      : 50
  const distancePct = ma20 > 0 ? (close / ma20 - 1) * 100 : null

  const rawConditions = {
    mainBoard: isMainBoardCode(row.code),
    nonSt: !isRiskName(row.name),
    freeCap: row.freeCapYi !== null && row.freeCapYi >= cfg.minFreeCapYi && row.freeCapYi <= cfg.maxFreeCapYi,
    macdGoldenCross2d: macd.goldenCross2d && macd.dif > macd.dea,
    bollCrossMid2d: midCrossToday || midCrossPrev,
    closeAboveMa20: close > ma20,
    shortMaTurn: ma5 > ma10,
    ma20Rising: ma20 > ma20Prev5,
    volumeAbove20d: Number.isFinite(todayVolume) && avgVolumePrev20 !== null && todayVolume > avgVolumePrev20,
    volume5Above20: avgVolume5Incl !== null && avgVolume20Incl !== null && avgVolume5Incl > avgVolume20Incl,
    volumeRatio: Number.isFinite(volumeRatio) && volumeRatio > cfg.minVolumeRatio,
    turnover: Number.isFinite(turnoverPct) && turnoverPct > cfg.minTurnoverPct,
    adxRange: adx.adx > cfg.minAdx && adx.adx <= cfg.maxAdx,
    adxRising: adx.adx > adx.adxPrev,
    diPositive: adx.plusDI > adx.minusDI,
    change10: Number.isFinite(change10Pct) && change10Pct > cfg.minChange10Pct && change10Pct < cfg.maxChange10Pct,
    lastChange: Number.isFinite(lastChangePct) && lastChangePct > cfg.minLastChangePct,
    enoughHistory: cleanBars.length >= cfg.minBars,
    closeBelowMa60: close < ma60,
    notLimitUp: !(Number.isFinite(lastChangePct) && lastChangePct >= 9.5),
    macdStable:
      macdPersistence !== null &&
      macdPersistence.switches <= Number(cfg.maxMacdSwitches120 || 10),
  }
  const ignitionParts = [
    Number.isFinite(lastChangePct) && lastChangePct > 5,
    rawConditions.volumeRatio,
    rawConditions.turnover,
  ]
  const ignitionCount = ignitionParts.filter(Boolean).length
  const coreConditions = {
    mainBoard: rawConditions.mainBoard,
    nonSt: rawConditions.nonSt,
    freeCap: rawConditions.freeCap,
    enoughHistory: rawConditions.enoughHistory,
    macdGoldenCross2d: rawConditions.macdGoldenCross2d,
    closeAboveMa20: rawConditions.closeAboveMa20,
    ma20Rising: rawConditions.ma20Rising,
    closeBelowMa60: rawConditions.closeBelowMa60,
    volumeAbove20d: rawConditions.volumeAbove20d,
    notLimitUp: rawConditions.notLimitUp,
    macdStable: rawConditions.macdStable,
  }
  const styleConditions = {
    ignition: ignitionCount >= Number(cfg.ignitionConfirmations || 2),
    maBull: ma5 > ma10 && ma10 > ma20 && ma20 > ma60,
    adxEarly: rawConditions.adxRange && rawConditions.adxRising && rawConditions.diPositive,
    volumeSustained: rawConditions.volume5Above20,
  }
  const styleCount = Object.values(styleConditions).filter(Boolean).length
  const conditions = { ...rawConditions, ...styleConditions }
  const passing = Object.values(coreConditions).every(Boolean)
  const strictPassing = passing
  const structureConditions = {
    mainBoard: rawConditions.mainBoard,
    nonSt: rawConditions.nonSt,
    freeCap: rawConditions.freeCap,
    enoughHistory: rawConditions.enoughHistory,
    closeAboveMa20: rawConditions.closeAboveMa20,
    ma20Rising: rawConditions.ma20Rising,
    closeBelowMa60: rawConditions.closeBelowMa60,
    macdPositive: macd.dif > macd.dea,
    macdStable: rawConditions.macdStable,
  }

  const we = cfg.scoreWeights || {}
  const volumeScore = average([
    scoreInRange(volumeRatio, cfg.minVolumeRatio, 3.5),
    scoreInRange(turnoverPct, cfg.minTurnoverPct, 12),
    scoreInRange(avgVolumePrev20 > 0 ? todayVolume / avgVolumePrev20 : null, 1, 3),
    scoreInRange(
      avgVolume20Incl > 0 && avgVolume5Incl !== null ? avgVolume5Incl / avgVolume20Incl : null,
      1,
      2,
    ),
  ])
  const strengthScore = average([
    scoreInRange(lastChangePct, 0, 10),
    macd.goldenCrossToday ? 100 : macd.goldenCrossPrev ? 60 : 0,
    midCrossToday ? 100 : midCrossPrev ? 60 : 0,
    closePositionPct,
  ])
  const alignmentCount = [
    ma5 > ma10,
    ma10 > ma20,
    ma20 > ma60,
    close > ma60,
  ].filter(Boolean).length
  const trendScore = average([
    (alignmentCount / 4) * 100,
    scoreInRange(adx.adx, cfg.minAdx, cfg.maxAdx),
    scoreInRange(adx.plusDI - adx.minusDI, 0, 25),
  ])
  const positionScore = average([
    100 - scoreInRange(change10Pct, 0, Math.max(1, cfg.maxChange10Pct)),
    100 - scoreInRange(distancePct, 0, 10),
    100 - scoreInRange(change3Pct, 0, 20),
  ])
  const weightTotal =
    (we.volume || 0) + (we.strength || 0) + (we.trend || 0) + (we.position || 0)
  const composite =
    weightTotal > 0
      ? (volumeScore * (we.volume || 0) +
          strengthScore * (we.strength || 0) +
          trendScore * (we.trend || 0) +
          positionScore * (we.position || 0)) /
        weightTotal
      : (volumeScore + strengthScore + trendScore + positionScore) / 4

  return {
    passing,
    strictPassing,
    conditions,
    coreConditions,
    structureConditions,
    styleConditions,
    styleCount,
    ignitionCount,
    score: round(composite, 1),
    metrics: {
      close: round(close, 2),
      ma5: round(ma5, 2),
      ma10: round(ma10, 2),
      ma20: round(ma20, 2),
      ma60: round(ma60, 2),
      ma20Prev5: round(ma20Prev5, 2),
      dif: round(macd.dif, 3),
      dea: round(macd.dea, 3),
      adx: round(adx.adx, 2),
      adxPrev: round(adx.adxPrev, 2),
      plusDI: round(adx.plusDI, 2),
      minusDI: round(adx.minusDI, 2),
      volumeRatio: round(volumeRatio, 2),
      turnoverPct: round(turnoverPct, 2),
      todayVolume: round(todayVolume, 0),
      avgVolume20: round(avgVolume20Incl, 0),
      avgVolume5: round(avgVolume5Incl, 0),
      change10Pct: round(change10Pct, 2),
      change3Pct: round(change3Pct, 2),
      lastChangePct: round(lastChangePct, 2),
      closePositionPct: round(closePositionPct, 1),
      distancePct: round(distancePct, 2),
      macdGoldenCrossToday: macd.goldenCrossToday,
      macdGoldenCrossPrev: macd.goldenCrossPrev,
      midCrossToday,
      midCrossPrev,
      limitUp: Number.isFinite(lastChangePct) && lastChangePct >= 9.5,
      macdSwitches120: macdPersistence ? round(macdPersistence.switches, 0) : null,
      macdMaxRun120: macdPersistence ? round(macdPersistence.maxRun, 0) : null,
      macdAvgRun120: macdPersistence ? round(macdPersistence.avgRun, 2) : null,
    },
    subScores: {
      volume: round(volumeScore, 1),
      strength: round(strengthScore, 1),
      trend: round(trendScore, 1),
      position: round(positionScore, 1),
    },
  }
}

const BREAKOUT_SCREEN_FIELDS = [
  'SECURITY_CODE',
  'SECURITY_NAME_ABBR',
  'NEW_PRICE',
  'CHANGE_RATE',
  'TOTAL_MARKET_CAP',
  'FREE_CAP',
  'TURNOVERRATE',
  'VOLUME_RATIO',
  'INDUSTRY',
  'LISTING_DATE',
  'MAX_TRADE_DATE',
]

const STRONG_NEWS_PATTERN =
  /(立案调查|立案告知|被立案|调查通知书|退市风险警示|终止上市|暂停上市|被实施退市|业绩预亏|预计亏损|首亏|续亏|亏损扩大|大额亏损|资金占用|违规担保|股份被冻结|银行账户被冻结|平仓风险|被留置|留置措施|债务违约|无法清偿|破产重整|破产清算|重大违法违规|市场禁入|可能被终止上市|退市整理)/

const WARNING_NEWS_PATTERN =
  /(减持|问询函|关注函|监管函|警示函|行政处罚|诉讼|仲裁|质押|解禁|业绩预减|业绩下滑|终止重大资产重组|终止收购|商誉减值|监管工作函|监管措施|违规|澄清)/

const INDUSTRY_RISK_PATTERN =
  /(行业.{0,6}(下行|低迷|衰退|萎缩|亏损|产能过剩|价格战|需求下滑|需求疲软|订单下滑|库存高企|库存积压|景气下行|景气度下行|出口受限|出口下滑|监管收紧|政策收紧)|(产能过剩|全行业.{0,4}亏损|行业整体.{0,4}亏损|行业性.{0,4}亏损|价格战.{0,4}(加剧|升级|持续)|需求.{0,4}(下滑|萎缩|疲软)|订单.{0,4}(下滑|萎缩)|库存.{0,4}(高企|积压)|反倾销|出口管制|制裁))/

function normalizeBreakoutRow(row) {
  const code = normalizeCode(row.SECURITY_CODE)
  const name = cleanText(row.SECURITY_NAME_ABBR) || code
  const freeCapYuan = toNumber(row.FREE_CAP)
  return {
    code,
    name,
    industry: cleanText(row.INDUSTRY) || null,
    tradeDate: cleanText(row.MAX_TRADE_DATE).slice(0, 10) || null,
    listingDate: cleanText(row.LISTING_DATE).slice(0, 10) || null,
    price: toNumber(row.NEW_PRICE),
    changePct: toNumber(row.CHANGE_RATE),
    totalCapYuan: toNumber(row.TOTAL_MARKET_CAP),
    freeCapYuan,
    freeCapYi: freeCapYuan === null ? null : freeCapYuan / 1e8,
    turnoverRate: toNumber(row.TURNOVERRATE),
    volumeRatio: toNumber(row.VOLUME_RATIO),
  }
}

async function fetchBreakoutUniverse(options = {}) {
  const prefilter = options.prefilter
    ? '(FREE_CAP>=2000000000)(FREE_CAP<=20000000000)(TURNOVERRATE>1.5)(CHANGE_RATE>-1)'
    : ''
  const buildUrl = (page) => {
    const params = new URLSearchParams({
      sty: BREAKOUT_SCREEN_FIELDS.join(','),
      filter: `(MARKET in ("上交所主板","深交所主板"))(NEW_PRICE>0)${prefilter}`,
      p: String(page),
      ps: '500',
      st: 'TOTAL_MARKET_CAP',
      sr: '-1',
      source: 'SELECT_SECURITIES',
      client: 'WEB',
    })
    return `https://data.eastmoney.com/dataapi/xuangu/list?${params.toString()}`
  }
  const first = await fetchJson(buildUrl(1), EASTMONEY_HEADERS)
  const firstRows = first && first.result && first.result.data
  if (!Array.isArray(firstRows) || firstRows.length === 0) throw new Error('起爆池选股数据为空')
  const count = toNumber(first.result.count) || firstRows.length
  const pages = Math.max(1, Math.ceil(count / 500))
  const pageNumbers = Array.from({ length: pages - 1 }, (_, index) => index + 2)
  const rest = await mapLimit(pageNumbers, 4, async (page) => {
    const json = await fetchJson(buildUrl(page), EASTMONEY_HEADERS)
    return (json && json.result && json.result.data) || []
  })
  const rows = [...firstRows, ...rest.flat()]
    .map(normalizeBreakoutRow)
    .filter((row) => row.code && row.name)
  const tradeDate =
    rows
      .map((row) => row.tradeDate)
      .filter(Boolean)
      .sort()
      .pop() || null
  return { rows, tradeDate }
}

function filterBreakoutUniverse(rows, config, dataDate) {
  const cfg = config.breakout
  const listingCutoff = shiftDate(dataDate, -180)
  const cutoffMs = dateUtcMs(listingCutoff)
  return rows.filter((row) => {
    if (!isMainBoardCode(row.code)) return false
    if (isRiskName(row.name)) return false
    if (row.freeCapYi === null || row.freeCapYi < cfg.minFreeCapYi || row.freeCapYi > cfg.maxFreeCapYi) {
      return false
    }
    if (!(row.price > 0)) return false
    if (row.listingDate && cutoffMs !== null) {
      const listingMs = dateUtcMs(row.listingDate)
      if (listingMs !== null && listingMs > cutoffMs) return false
    }
    return true
  })
}

function prefilterBreakoutRows(rows, config) {
  const cfg = config.breakout
  return rows.filter((row) => {
    if (Number.isFinite(row.changePct) && row.changePct < cfg.minLastChangePct - 2) return false
    if (
      Number.isFinite(row.turnoverRate) &&
      row.turnoverRate > 0 &&
      row.turnoverRate < Math.max(0.5, cfg.minTurnoverPct * 0.5)
    ) {
      return false
    }
    if (
      Number.isFinite(row.volumeRatio) &&
      row.volumeRatio > 0 &&
      row.volumeRatio < Math.max(0.5, cfg.minVolumeRatio * 0.5)
    ) {
      return false
    }
    return true
  })
}

async function computeBreakoutScreen(config, options = {}) {
  const cfg = config.breakout
  const universe = await fetchBreakoutUniverse({ prefilter: options.prefilter === true })
  const dataDate = options.dataDate || universe.tradeDate
  if (!dataDate) throw new Error('无法判断起爆选股交易日')
  const basic = filterBreakoutUniverse(universe.rows, config, dataDate)
  // 不用行情列表里的当日换手/量比做预筛：收盘后这些字段可能尚未稳定，
  // 宁可多取一轮日线，也不漏掉本来符合条件的股票。
  const prefiltered = basic
  await log(
    `起爆选股${options.prefilter ? '（行情预筛）' : '（全量）'}：数据日 ${dataDate}，主板 ${universe.rows.length} 只，基础过滤后 ${basic.length} 只，待评估 ${prefiltered.length} 只`,
  )
  const fetched = await mapLimit(prefiltered, 16, async (row) => {
    try {
      return { code: row.code, bars: await fetchQfqDailyBars(row.code, 160) }
    } catch (error) {
      return { code: row.code, bars: [] }
    }
  })
  const barsByCode = new Map(fetched.map((item) => [item.code, item.bars]))
  const passing = []
  const evaluatedByCode = new Map()
  const conditionCounts = {}
  const nearMisses = []
  let evaluatedCount = 0
  for (const row of prefiltered) {
    const bars = barsByCode.get(row.code) || []
    const barsUpToDate = bars.filter((bar) => bar.date <= dataDate)
    if (barsUpToDate.length < cfg.minBars) continue
    if (barsUpToDate[barsUpToDate.length - 1].date !== dataDate) continue
    const metrics = computeBreakoutMetrics(barsUpToDate, { ...row, tradeDate: dataDate }, config)
    if (!metrics) continue
    evaluatedCount += 1
    evaluatedByCode.set(row.code, { row: { ...row, tradeDate: dataDate }, ...metrics })
    for (const [key, value] of Object.entries(metrics.coreConditions)) {
      if (value) conditionCounts[key] = (conditionCounts[key] || 0) + 1
    }
    if (!metrics.passing) {
      const failures = Object.entries(metrics.coreConditions)
        .filter(([, value]) => !value)
        .map(([key]) => key)
      if (failures.length <= 2) {
        nearMisses.push({
          code: row.code,
          name: row.name,
          score: metrics.score,
          macdSwitches120: metrics.metrics.macdSwitches120,
          failures,
          lastChangePct: metrics.metrics.lastChangePct,
          change10Pct: metrics.metrics.change10Pct,
          volumeRatio: metrics.metrics.volumeRatio,
          turnoverPct: metrics.metrics.turnoverPct,
          adx: metrics.metrics.adx,
        })
      }
      continue
    }
    passing.push({ row: { ...row, tradeDate: dataDate }, ...metrics })
  }
  passing.sort((left, right) => {
    if (right.score !== left.score) return right.score - left.score
    if (right.metrics.lastChangePct !== left.metrics.lastChangePct) {
      return right.metrics.lastChangePct - left.metrics.lastChangePct
    }
    return left.row.code.localeCompare(right.row.code)
  })
  return {
    tradeDate: dataDate,
    computedAt: formatInZone(new Date(), 'Asia/Shanghai'),
    universeCount: universe.rows.length,
    basicCount: basic.length,
    prefilteredCount: prefiltered.length,
    evaluatedCount,
    conditionCounts,
    nearMisses: nearMisses.sort((left, right) => {
      if (left.failures.length !== right.failures.length) return left.failures.length - right.failures.length
      return right.score - left.score
    }),
    passingCount: passing.length,
    passing,
    evaluatedByCode,
  }
}

async function fetchAnnouncementTitles(code) {
  const url =
    'https://np-anotice-stock.eastmoney.com/api/security/ann?sr=-1&page_size=20&page_index=1&ann_type=A&client_source=web&stock_list=' +
    encodeURIComponent(code)
  const json = await fetchJson(url, EASTMONEY_HEADERS)
  const list = json && json.data && json.data.list
  if (!Array.isArray(list)) return []
  return list
    .map((item) => ({
      date: cleanText(item.notice_date || item.display_time).slice(0, 10),
      title: cleanText(item.title || item.title_ch),
    }))
    .filter((item) => item.title)
}

async function fetchNewsTitles(name) {
  const keyword = cleanText(name).replace(/\s+/g, '')
  if (!keyword) return []
  const param = JSON.stringify({
    uid: '',
    keyword,
    type: ['cmsArticleWebOld'],
    client: 'web',
    clientType: 'web',
    clientVersion: 'curr',
    param: {
      cmsArticleWebOld: {
        searchScope: 'default',
        sort: 'default',
        pageIndex: 1,
        pageSize: 10,
        preTag: '',
        postTag: '',
      },
    },
  })
  const url = `https://search-api-web.eastmoney.com/search/jsonp?cb=cb&param=${encodeURIComponent(param)}`
  const text = await fetchText(url, EASTMONEY_NEWS_HEADERS)
  const start = text.indexOf('(')
  const end = text.lastIndexOf(')')
  if (start < 0 || end <= start) return []
  const json = JSON.parse(text.slice(start + 1, end))
  const list = json && json.result && json.result.cmsArticleWebOld
  if (!Array.isArray(list)) return []
  return list
    .map((item) => ({
      date: cleanText(item.date).slice(0, 10),
      title: cleanText(item.title),
    }))
    .filter((item) => item.title)
}

async function scanStockNewsRisk(code, name, dataDate) {
  const strong = []
  const warnings = []
  const failed = []
  const results = await Promise.all([
    fetchAnnouncementTitles(code)
      .then((items) => ({ source: '公告', items }))
      .catch(() => {
        failed.push('公告')
        return null
      }),
    fetchNewsTitles(name)
      .then((items) => ({ source: '新闻', items }))
      .catch(() => {
        failed.push('新闻')
        return null
      }),
  ])
  for (const result of results) {
    if (!result) continue
    const cutoff = shiftDate(dataDate, result.source === '公告' ? -7 : -3)
    for (const item of result.items) {
      if (item.date && cutoff && item.date < cutoff) continue
      const title = item.title
      const strongHit = STRONG_NEWS_PATTERN.exec(title)
      if (strongHit) {
        strong.push({ source: result.source, title, date: item.date, keyword: strongHit[0] })
        continue
      }
      const warningHit = WARNING_NEWS_PATTERN.exec(title)
      if (warningHit) {
        warnings.push({ source: result.source, title, date: item.date, keyword: warningHit[0] })
      }
    }
  }
  const dedupe = (items) => {
    const seen = new Set()
    return items.filter((item) => {
      if (seen.has(item.title)) return false
      seen.add(item.title)
      return true
    })
  }
  const strongTitles = new Set(strong.map((item) => item.title))
  return {
    strong: dedupe(strong),
    warnings: dedupe(warnings).filter((item) => !strongTitles.has(item.title)),
    failed,
  }
}

async function scanPoolRisks(items, dataDate) {
  const unique = []
  const seen = new Set()
  for (const item of items) {
    if (!item || !item.code || seen.has(item.code)) continue
    seen.add(item.code)
    unique.push(item)
  }
  const scanned = await mapLimit(unique, 4, async (item) => {
    try {
      const risk = await scanStockNewsRisk(item.code, item.name, dataDate)
      return { ...item, risk }
    } catch (error) {
      return { ...item, risk: { strong: [], warnings: [], failed: ['查询'] } }
    }
  })
  const byIndustry = new Map()
  for (const item of scanned) {
    const industry = cleanText(item.industry)
    if (!industry) continue
    if (!byIndustry.has(industry)) byIndustry.set(industry, [])
    byIndustry.get(industry).push(item)
  }
  const cutoff = shiftDate(dataDate, -3)
  const industryResults = await mapLimit([...byIndustry.keys()], 4, async (industry) => {
    try {
      return { industry, items: await fetchNewsTitles(industry), failed: false }
    } catch {
      return { industry, items: [], failed: true }
    }
  })
  for (const result of industryResults) {
    const targets = byIndustry.get(result.industry) || []
    if (result.failed) {
      for (const target of targets) target.risk.failed.push('行业')
      continue
    }
    for (const article of result.items) {
      if (article.date && cutoff && article.date < cutoff) continue
      const hit = INDUSTRY_RISK_PATTERN.exec(article.title)
      if (!hit) continue
      for (const target of targets) {
        target.risk.strong.push({
          source: '行业',
          title: article.title,
          date: article.date,
          keyword: hit[0],
        })
      }
    }
  }
  const dedupe = (items) => {
    const titles = new Set()
    return items.filter((item) => {
      if (titles.has(item.title)) return false
      titles.add(item.title)
      return true
    })
  }
  return new Map(
    scanned.map((item) => {
      const strong = dedupe(item.risk.strong)
      const strongTitles = new Set(strong.map((entry) => entry.title))
      return [
        item.code,
        {
          ...item.risk,
          strong,
          warnings: dedupe(item.risk.warnings).filter((entry) => !strongTitles.has(entry.title)),
          name: item.name,
        },
      ]
    }),
  )
}

function strongRiskReason(item, companyLabel = '消息面') {
  if (!item) return `${companyLabel}风险`
  return `${item.source === '行业' ? '行业风险' : companyLabel}：${item.keyword || item.title.slice(0, 30)}`
}

function assessPoolEntryHealth(bars, dataDate) {
  if (!Array.isArray(bars) || bars.length < 60) return { stale: true }
  const clean = bars.filter(
    (bar) =>
      bar &&
      bar.date &&
      Number.isFinite(bar.close) &&
      Number.isFinite(bar.high) &&
      Number.isFinite(bar.low) &&
      Number.isFinite(bar.volume),
  )
  const upToDate = clean.filter((bar) => bar.date <= dataDate)
  if (upToDate.length < 60) return { stale: true }
  const last = upToDate[upToDate.length - 1]
  if (last.date !== dataDate) return { stale: true }
  const closes = upToDate.map((bar) => bar.close)
  const ma20 = smaAt(closes, 20)
  const macd = computeMacdState(closes)
  if (!Number.isFinite(ma20) || !macd) return { stale: true }
  return { stale: false, close: last.close, ma20, macd }
}

function findRedCandleStop(bars, dataDate, config) {
  if (!Array.isArray(bars) || bars.length < 2) return null
  const cfg = config.breakout
  const lookback = Math.max(1, Number(cfg.redCandleVolumeLookback) || 20)
  const multiple = Number(cfg.redCandleVolumeMultiple) || 2
  const clean = bars.filter(
    (bar) =>
      bar &&
      bar.date &&
      bar.date <= dataDate &&
      Number.isFinite(bar.open) &&
      Number.isFinite(bar.close) &&
      Number.isFinite(bar.low) &&
      Number.isFinite(bar.volume),
  )
  const last = clean[clean.length - 1]
  if (!last || last.date !== dataDate) return null
  let stop = null
  for (let index = 1; index < clean.length; index += 1) {
    const bar = clean[index]
    if (bar.date >= dataDate) break
    if (!(bar.close > bar.open)) continue
    const start = Math.max(0, index - lookback)
    const previous = clean.slice(start, index).map((item) => item.volume)
    const avg = average(previous)
    if (avg !== null && avg > 0 && bar.volume > avg * multiple) {
      stop = { date: bar.date, low: bar.low }
    }
  }
  return stop
}

function candidateToEntry(candidate, dataDate) {
  const row = candidate.row
  return {
    code: row.code,
    name: row.name,
    industry: row.industry || null,
    addedDate: dataDate,
    addedAt: formatInZone(new Date(), 'Asia/Shanghai'),
    addedPrice: round(row.price, 2),
    score: candidate.score,
    source: 'rule',
    reason: '底部反转 + 量能 + 120日MACD稳定性',
    metrics: candidate.metrics,
    subScores: candidate.subScores,
  }
}

function buildCloseReport({
  dataDate,
  focus,
  etf = null,
  entries,
  added,
  removed,
  holdings = [],
  warnings,
  screen,
  market,
  notes = [],
}) {
  const lines = []
  const switchText = (sw) => {
    if (!sw) return '市场开关：—（待更新）'
    if (sw.available === false) return '市场开关：未就绪（暂停提醒）'
    return `市场开关：${sw.on ? '开' : '关'}（沪深300 ${sw.date} 收盘 ${sw.close}，MA${sw.maPeriod} ${sw.ma}）`
  }
  lines.push(`【每日投研台】收盘复盘 ${dataDate}`)
  lines.push('')
  const picks = focus && Array.isArray(focus.picks) ? focus.picks : []
  lines.push(`**优质股票池（${picks.length}只）**`)
  lines.push(switchText(focus && focus.marketSwitch))
  if (picks.length > 0) {
    picks.forEach((pick, index) => lines.push(`${index + 1}. ${pick.name}（${pick.code}）`))
  } else {
    lines.push('当前空池')
  }
  lines.push('')
  lines.push(`**起爆观察池（${entries.length}只）**`)
  if (added.length > 0) {
    lines.push(
      '新增：' +
        added
          .map((entry) => `${entry.name}（${entry.code}）${Number.isFinite(entry.score) ? ` 起爆分${entry.score}` : ''}`)
          .join('、'),
    )
  }
  if (removed.length > 0) {
    lines.push('剔除：' + removed.map((entry) => `${entry.name || entry.code}（${entry.code}）：${entry.reason}`).join('；'))
  }
  if (added.length === 0 && removed.length === 0) lines.push('今日无新增、无剔除')
  if (entries.length > 0) {
    lines.push('当前：' + entries.map((entry) => `${entry.name}（${entry.code}）`).join('、'))
  } else {
    lines.push('当前：空池')
  }
  if (screen) {
    lines.push(`今日通过综合条件 ${screen.passingCount} 只，已按起爆分排序纳入。`)
  }
  if (notes.length > 0) lines.push(notes.join('；'))
  lines.push('')
  const etfEntries = etf && Array.isArray(etf.entries) ? etf.entries : []
  lines.push(`**ETF 趋势池（${etfEntries.length}只）**`)
  if (etf && (etf.rebalanceDate || etf.marketSwitch)) {
    const parts = []
    if (etf.rebalanceDate) parts.push(`复核日：${etf.rebalanceDate}`)
    if (etf.marketSwitch) parts.push(switchText(etf.marketSwitch))
    lines.push(parts.join('；'))
  } else {
    lines.push('尚未生成名单，首次收盘复核时建立')
  }
  if (etfEntries.length > 0) {
    etfEntries.forEach((entry, index) => lines.push(`${index + 1}. ${entry.name}（${entry.code}）`))
  } else if (etf) {
    lines.push('当前空池')
  }
  lines.push('')
  lines.push(`**持仓观察区（${holdings.length}只）**`)
  if (holdings.length === 0) {
    lines.push('空（还没有持仓）')
  } else {
    const triggered = holdings.filter((holding) => holding.exitSignals.length > 0)
    for (const holding of holdings) {
      const costText = Number.isFinite(holding.entryPrice)
        ? `成本 ${holding.entryPrice.toFixed(2)}`
        : '成本 —'
      const closeText = Number.isFinite(holding.close) ? `现价 ${holding.close.toFixed(2)}` : '现价 —'
      const returnText = Number.isFinite(holding.returnPct)
        ? `，浮动 ${holding.returnPct > 0 ? '+' : ''}${holding.returnPct.toFixed(2)}%`
        : ''
      lines.push(`· ${holding.name}（${holding.code}）${costText}，${closeText}${returnText}`)
      if (holding.exitSignals.length > 0) {
        lines.push(`  退出信号：${holding.exitSignals.join('；')}`)
      } else if (holding.stale) {
        lines.push('  今日无行情或停牌，暂不评估')
      }
    }
    if (triggered.length === 0) lines.push('暂无退出信号。')
    lines.push('持仓区只提示，不自动清仓，由你自主决定。')
  }
  if (warnings.length > 0) {
    lines.push('')
    lines.push('**消息面提醒**')
    for (const warning of warnings.slice(0, 6)) {
      lines.push(
        `· ${warning.name}（${warning.code}）${warning.keyword ? `[${warning.keyword}]` : ''}：${warning.title.slice(0, 46)}${warning.date ? `（${warning.date}）` : ''}`,
      )
    }
    if (warnings.length > 6) lines.push(`· 另有 ${warnings.length - 6} 条`)
  }
  lines.push('')
  if (market && Number.isFinite(market.changePct)) {
  lines.push(`沪深300：${market.changePct > 0 ? '+' : ''}${market.changePct.toFixed(2)}%`)
  }
  lines.push('起爆池规则：底部反转结构仍在（站上20日线、20日线上行、仍在60日线下、MACD多头、120日红绿切换≤10）的成员可保留，再按起爆分严格排序取前10；新入池仍需满足完整入场筛选（含近2日MACD金叉、量能、非涨停）。不按持有天数或价格提前退出；ST/退市、重大负面新闻、行业风险仍会剔除。')
  lines.push('优质股票池：总市值前200 + 基本面硬条件 + 质量/成长/估值/动量各25%排序，前20只；只在沪深300站上MA60时提醒，不足20只空位。')
  lines.push('ETF 趋势池：场内ETF趋势排序前20只，每10个交易日复核；沪深300站上MA20为市场开关。')
  lines.push('仅供研究参考，不构成投资建议。')
  return lines.join('\n')
}

function evaluateSignal({ quote, bars, dataDate, config, marketChangePct }) {
  if (!quote || !Number.isFinite(quote.price)) return null
  if (quote.quoteDate !== dataDate) return null
  if (!Number.isFinite(marketChangePct)) return null
  if (marketChangePct <= Number(config.signals.marketDropPct)) return null

  const prior = bars.filter((bar) => bar.date < dataDate).slice(-MIN_BARS)
  if (prior.length < MIN_BARS) return null

  const recent20 = prior.slice(-20)
  const ma20 = recent20.reduce((sum, bar) => sum + bar.close, 0) / recent20.length
  const ma60 = prior.reduce((sum, bar) => sum + bar.close, 0) / prior.length
  const high20 = Math.max(...recent20.map((bar) => bar.high).filter(Number.isFinite))
  const volumes = recent20.map((bar) => bar.volume).filter(Number.isFinite)
  const avgVolume20 = volumes.length === recent20.length
    ? volumes.reduce((sum, value) => sum + value, 0) / volumes.length
    : null

  if (!(quote.price > ma60 && ma20 > ma60)) return null

  const momentum60 =
    Number.isFinite(quote.momentum60)
      ? quote.momentum60
      : Number.isFinite(prior[0]?.close) && prior[0].close > 0
        ? (quote.price / prior[0].close - 1) * 100
        : null
  if (!Number.isFinite(momentum60) || momentum60 <= Number(config.signals.minMomentum60Pct)) {
    return { reason: 'momentum' }
  }

  const band = Math.abs(Number(config.signals.pullbackBandPct)) / 100
  const distancePct = (quote.price / ma20 - 1) * 100
  const isPullback = quote.price >= ma20 * (1 - band) && quote.price <= ma20 * (1 + band)
  const dayOpenOk =
    !config.signals.requireDayOpen || !Number.isFinite(quote.open) || quote.price >= quote.open

  const todayBar = bars.find((bar) => bar.date === dataDate) || null
  const todayVolume = todayBar && Number.isFinite(todayBar.volume) ? todayBar.volume : quote.volume
  const volumeMultiple =
    Number.isFinite(todayVolume) && Number.isFinite(avgVolume20) && avgVolume20 > 0
      ? todayVolume / avgVolume20
      : null
  const isBreakout =
    quote.price > high20 &&
    volumeMultiple !== null &&
    volumeMultiple >= Number(config.signals.breakoutVolumeMultiple)

  const types = []
  if (isPullback && dayOpenOk) types.push('pullback')
  if (isBreakout) types.push('breakout')
  if (types.length === 0) {
    return {
      reason: 'none',
      debug: {
        ma20: round(ma20, 2),
        ma60: round(ma60, 2),
        distancePct: round(distancePct, 2),
        high20: round(high20, 2),
        volumeMultiple: round(volumeMultiple, 2),
      },
    }
  }

  return {
    types,
    price: quote.price,
    ma20: round(ma20, 2),
    ma60: round(ma60, 2),
    distancePct: round(distancePct, 2),
    high20: round(high20, 2),
    avgVolume20: round(avgVolume20, 0),
    todayVolume: round(todayVolume, 0),
    volumeMultiple: round(volumeMultiple, 2),
    momentum60: round(momentum60, 2),
  }
}

function evaluateBreakoutSignal({ quote, bars, dataDate, config, marketChangePct }) {
  if (!quote || !Number.isFinite(quote.price)) return null
  if (quote.quoteDate !== dataDate) return null
  if (!Number.isFinite(marketChangePct)) return null
  if (marketChangePct <= Number(config.signals.marketDropPct)) return null

  const prior = bars.filter((bar) => bar.date < dataDate).slice(-60)
  if (prior.length < 60) return null
  const closes = prior.map((bar) => bar.close)
  const ma20 = average(closes.slice(-20))
  const ma60 = average(closes)
  const ma20Prev5 = average(closes.slice(-25, -5))
  if (!Number.isFinite(ma20) || !Number.isFinite(ma60)) return null
  if (!(quote.price > ma20)) return { reason: 'trend' }
  if (!(ma20 > ma20Prev5)) return { reason: 'trend' }

  const recent20 = prior.slice(-20)
  const high20 = Math.max(...recent20.map((bar) => bar.high).filter(Number.isFinite))
  const avgVolume20 = average(recent20.map((bar) => bar.volume))
  const distancePct = (quote.price / ma20 - 1) * 100
  const band = Math.abs(Number(config.signals.pullbackBandPct)) / 100
  const isPullback = quote.price >= ma20 * (1 - band) && quote.price <= ma20 * (1 + band)
  const dayOpenOk =
    !config.signals.requireDayOpen || !Number.isFinite(quote.open) || quote.price >= quote.open

  const todayBar = bars.find((bar) => bar.date === dataDate) || null
  const todayVolume = todayBar && Number.isFinite(todayBar.volume) ? todayBar.volume : quote.volume
  const volumeMultiple =
    Number.isFinite(todayVolume) && Number.isFinite(avgVolume20) && avgVolume20 > 0
      ? todayVolume / avgVolume20
      : null
  const isBreakout =
    quote.price > high20 &&
    volumeMultiple !== null &&
    volumeMultiple >= Number(config.signals.breakoutVolumeMultiple)

  const types = []
  if (isPullback && dayOpenOk) types.push('pullback')
  if (isBreakout) types.push('breakout')
  if (types.length === 0) {
    return {
      reason: 'none',
      debug: {
        ma20: round(ma20, 2),
        ma60: round(ma60, 2),
        distancePct: round(distancePct, 2),
        high20: round(high20, 2),
        volumeMultiple: round(volumeMultiple, 2),
      },
    }
  }
  const momentum60 = prior[0] && prior[0].close > 0 ? (quote.price / prior[0].close - 1) * 100 : null
  return {
    types,
    price: quote.price,
    ma20: round(ma20, 2),
    ma60: round(ma60, 2),
    distancePct: round(distancePct, 2),
    high20: round(high20, 2),
    avgVolume20: round(avgVolume20, 0),
    todayVolume: round(todayVolume, 0),
    volumeMultiple: round(volumeMultiple, 2),
    momentum60: round(momentum60, 2),
  }
}

function buildAlertMessage({ quote, signal, market, pools = ['old'] }) {
  const isPullback = signal.types.includes('pullback')
  const isBreakout = signal.types.includes('breakout')
  const changeText = Number.isFinite(quote.changePct)
    ? `${quote.changePct > 0 ? '+' : ''}${quote.changePct.toFixed(2)}%`
    : '—'
  const triggerText = [isPullback ? '回踩20日均线附近企稳' : null, isBreakout ? '突破前20日高点并放量' : null]
    .filter(Boolean)
    .join('；')
  const poolLabels = []
  if (pools.includes('old')) poolLabels.push('优质池')
  if (pools.includes('manual')) poolLabels.push('手动观察')
  if (pools.includes('new')) poolLabels.push('起爆池')
  const poolText = poolLabels.join('+') || '观察池'

  const lines = [
    `【每日投研台】${poolText} · 买入观察提醒`,
    `**${quote.name}（${quote.code}）**`,
    `现价：${signal.price.toFixed(2)}（${changeText}）`,
    `触发：${triggerText}`,
  ]

  if (isPullback) {
    const ma60Text = Number.isFinite(signal.ma60) ? `，MA60 ${signal.ma60.toFixed(2)}` : ''
    lines.push(
      `均线：MA20 ${signal.ma20.toFixed(2)}${ma60Text}，现价距MA20 ${signal.distancePct > 0 ? '+' : ''}${signal.distancePct.toFixed(2)}%`,
    )
  }
  if (isBreakout) {
    lines.push(`突破：前20日高点 ${signal.high20.toFixed(2)}，量能为20日均量的 ${signal.volumeMultiple.toFixed(2)} 倍`)
  }
  if (Number.isFinite(signal.momentum60)) {
    lines.push(`强度：60日动量 ${signal.momentum60 > 0 ? '+' : ''}${signal.momentum60.toFixed(2)}%`)
  }
  const riskText =
    pools.includes('new') && !pools.includes('old')
      ? '跌破20日均线、MACD死叉或消息面走坏时从起爆池剔除；沪深300单日跌幅超过2%时暂停提醒。'
      : '跌破60日均线或趋势转弱时规则失效；沪深300单日跌幅超过2%时暂停提醒。'
  lines.push(
    `市场：沪深300 当日 ${Number.isFinite(market.changePct) ? (market.changePct > 0 ? '+' : '') + market.changePct.toFixed(2) + '%' : '—'}`,
    `数据时间：${quote.quoteTime || '—'}（北京时间）`,
    `风险：${riskText}`,
    '仅供研究参考，不构成投资建议。',
  )

  return lines.join('\n')
}

function splitNotifyChunks(content, limit = 3500) {
  const text = String(content ?? '').trim()
  if (!text) throw new Error('微信提醒内容为空')
  const chunks = []
  let rest = text
  while (rest.length > limit) {
    let cut = rest.lastIndexOf('\n', limit)
    if (cut < Math.floor(limit * 0.5)) cut = limit
    chunks.push(rest.slice(0, cut).trimEnd())
    rest = rest.slice(cut).trimStart()
  }
  if (rest) chunks.push(rest)
  return chunks
}

async function readNotifyToken(tokenFile) {
  let raw
  try {
    raw = JSON.parse((await readFile(tokenFile, 'utf8')).replace(/^\uFEFF/, ''))
  } catch (error) {
    throw new Error(`无法读取微信通知令牌（${tokenFile}）：${error.message}`)
  }
  const token = typeof raw?.token === 'string' ? raw.token.trim() : ''
  if (!token) throw new Error(`微信通知令牌为空（${tokenFile}）`)
  return token
}

async function sendWeChat(config, content) {
  if (DESK_NO_NOTIFY) return
  const notify = config.wechatNotify && typeof config.wechatNotify === 'object' ? config.wechatNotify : {}
  const port = Number(notify.port ?? 47832)
  const tokenFile = String(notify.tokenFile || '')
  const timeoutMs = Number(notify.timeoutMs ?? 30000)
  if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new Error('微信通知端口配置无效')
  if (!tokenFile) throw new Error('未配置微信通知令牌文件')
  const token = await readNotifyToken(tokenFile)
  const url = `http://127.0.0.1:${port}/notify`
  for (const chunk of splitNotifyChunks(content)) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8', 'x-notify-token': token },
      body: JSON.stringify({ text: chunk }),
      signal: AbortSignal.timeout(timeoutMs),
    })
    const body = await response.text().catch(() => '')
    if (!response.ok) {
      const detail = body.trim().slice(0, 200)
      throw new Error(`微信通知失败 HTTP ${response.status}${detail ? `：${detail}` : ''}`)
    }
  }
}

async function readConfig() {
  const raw = JSON.parse((await readFile(CONFIG_PATH, 'utf8')).replace(/^\uFEFF/, ''))
  const rawBreakout = raw.breakout && typeof raw.breakout === 'object' ? raw.breakout : {}
  const rawWechatNotify = raw.wechatNotify && typeof raw.wechatNotify === 'object' ? raw.wechatNotify : {}
  return {
    ...DEFAULT_CONFIG,
    ...raw,
    wechatNotify: { ...DEFAULT_CONFIG.wechatNotify, ...rawWechatNotify },
    signals: { ...DEFAULT_CONFIG.signals, ...(raw.signals || {}) },
    quality: { ...DEFAULT_CONFIG.quality, ...(raw.quality || {}) },
    etf: { ...DEFAULT_CONFIG.etf, ...(raw.etf || {}) },
    breakout: {
      ...DEFAULT_CONFIG.breakout,
      ...rawBreakout,
      scoreWeights: {
        ...DEFAULT_CONFIG.breakout.scoreWeights,
        ...(rawBreakout.scoreWeights || {}),
      },
      manualAddCodes: Array.isArray(rawBreakout.manualAddCodes)
        ? [...new Set(rawBreakout.manualAddCodes.map(String).filter(isMainBoardCode))]
        : [],
      manualRemoveCodes: Array.isArray(rawBreakout.manualRemoveCodes)
        ? [...new Set(rawBreakout.manualRemoveCodes.map(String).filter(isMainBoardCode))]
        : [],
    },
    manualWatchCodes: Array.isArray(raw.manualWatchCodes)
      ? [...new Set(raw.manualWatchCodes.map(String).filter(isAShareCode))]
      : [],
  }
}

function normalizeBreakoutEntry(entry) {
  if (!entry || typeof entry !== 'object') return null
  const code = String(entry.code === null || entry.code === undefined ? '' : entry.code)
  if (!isMainBoardCode(code)) return null
  return {
    code,
    name: cleanText(entry.name) || code,
    industry: typeof entry.industry === 'string' ? entry.industry : null,
    addedDate: typeof entry.addedDate === 'string' ? entry.addedDate : null,
    addedAt: typeof entry.addedAt === 'string' ? entry.addedAt : null,
    addedPrice: toNumber(entry.addedPrice),
    score: toNumber(entry.score),
    source: entry.source === 'manual' ? 'manual' : 'rule',
    reason: typeof entry.reason === 'string' ? entry.reason : null,
    metrics: entry.metrics && typeof entry.metrics === 'object' ? entry.metrics : null,
    subScores: entry.subScores && typeof entry.subScores === 'object' ? entry.subScores : null,
  }
}

function normalizeAiRemoved(entry) {
  if (!entry || typeof entry !== 'object') return null
  const code = String(entry.code === null || entry.code === undefined ? '' : entry.code)
  if (!isMainBoardCode(code)) return null
  return {
    code,
    name: cleanText(entry.name) || code,
    removedDate: typeof entry.removedDate === 'string' ? entry.removedDate : null,
    reason: typeof entry.reason === 'string' ? entry.reason : null,
  }
}

function normalizeHolding(entry) {
  if (!entry || typeof entry !== 'object') return null
  const code = String(entry.code === null || entry.code === undefined ? '' : entry.code)
  if (!isHoldingCode(code)) return null
  return {
    code,
    name: cleanText(entry.name) || code,
    entryDate: typeof entry.entryDate === 'string' ? entry.entryDate : null,
    entryPrice: toNumber(entry.entryPrice),
    addedAt: typeof entry.addedAt === 'string' ? entry.addedAt : null,
    notes: typeof entry.notes === 'string' ? entry.notes : null,
    lastClose: toNumber(entry.lastClose),
    lastReviewDate: typeof entry.lastReviewDate === 'string' ? entry.lastReviewDate : null,
    exitSignals: Array.isArray(entry.exitSignals)
      ? entry.exitSignals.filter((item) => typeof item === 'string').slice(0, 20)
      : [],
    stale: entry.stale === true,
  }
}

function normalizeEtfEntry(entry) {
  if (!entry || typeof entry !== 'object') return null
  const code = String(entry.code === null || entry.code === undefined ? '' : entry.code)
  if (!/^\d{6}$/.test(code)) return null
  return {
    rank: toNumber(entry.rank),
    code,
    name: cleanText(entry.name) || code,
    score: toNumber(entry.score),
    close: toNumber(entry.close),
    ret20: toNumber(entry.ret20),
    ret60: toNumber(entry.ret60),
    avgAmount20: toNumber(entry.avgAmount20),
  }
}

function normalizeEtfState(raw) {
  if (!raw || typeof raw !== 'object') return null
  const rawMarket = raw.marketSwitch && typeof raw.marketSwitch === 'object' ? raw.marketSwitch : null
  return {
    tradeDate: typeof raw.tradeDate === 'string' ? raw.tradeDate : null,
    checkedDate: typeof raw.checkedDate === 'string' ? raw.checkedDate : null,
    rebalanceDate: typeof raw.rebalanceDate === 'string' ? raw.rebalanceDate : null,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
    marketSwitch: rawMarket
      ? {
          available: rawMarket.available === true,
          on: rawMarket.on === true,
          date: typeof rawMarket.date === 'string' ? rawMarket.date : null,
          close: toNumber(rawMarket.close),
          ma: toNumber(rawMarket.ma),
          maPeriod: toNumber(rawMarket.maPeriod),
        }
      : null,
    universeCount: toNumber(raw.universeCount),
    candidateCount: toNumber(raw.candidateCount),
    evaluatedCount: toNumber(raw.evaluatedCount),
    passingCount: toNumber(raw.passingCount),
    entries: Array.isArray(raw.entries)
      ? raw.entries.map(normalizeEtfEntry).filter(Boolean).slice(0, 50)
      : [],
  }
}

async function readState() {
  try {
    const state = JSON.parse((await readFile(STATE_PATH, 'utf8')).replace(/^\uFEFF/, ''))
    const rawBreakout = state.breakout && typeof state.breakout === 'object' ? state.breakout : {}
    return {
      version: 2,
      focus: state.focus && Array.isArray(state.focus.picks) ? state.focus : null,
      breakout: {
        tradeDate: typeof rawBreakout.tradeDate === 'string' ? rawBreakout.tradeDate : null,
        updatedAt: typeof rawBreakout.updatedAt === 'string' ? rawBreakout.updatedAt : null,
        entries: Array.isArray(rawBreakout.entries)
          ? rawBreakout.entries.map(normalizeBreakoutEntry).filter(Boolean).slice(0, 50)
          : [],
        aiRemoved: Array.isArray(rawBreakout.aiRemoved)
          ? rawBreakout.aiRemoved.map(normalizeAiRemoved).filter(Boolean).slice(0, 200)
          : [],
      },
      holdings: Array.isArray(state.holdings)
        ? state.holdings.map(normalizeHolding).filter(Boolean).slice(0, 100)
        : [],
      etf: normalizeEtfState(state.etf),
      alerts: state.alerts && typeof state.alerts === 'object' ? state.alerts : {},
    }
  } catch (error) {
    return {
      version: 2,
      focus: null,
      breakout: { tradeDate: null, updatedAt: null, entries: [], aiRemoved: [] },
      holdings: [],
      etf: null,
      alerts: {},
    }
  }
}

async function saveState(state) {
  const tempPath = `${STATE_PATH}.tmp`
  await writeFile(tempPath, JSON.stringify(state, null, 2), 'utf8')
  await rename(tempPath, STATE_PATH)
}

async function rotateLogIfNeeded() {
  try {
    const info = await stat(LOG_PATH)
    if (info.size > 1024 * 1024) {
      await rename(LOG_PATH, `${LOG_PATH}.1`)
    }
  } catch (error) {
    // No log yet, or rotation is not possible. Logging continues best-effort.
  }
}

async function log(message) {
  const line = `[${formatInZone(new Date(), 'Asia/Shanghai')}] ${message}`
  console.log(line)
  if (MODE !== 'test') {
    try {
      await rotateLogIfNeeded()
      await appendFile(LOG_PATH, line + '\n', 'utf8')
    } catch (error) {
      // A failed log must not block an alert.
    }
  }
}

function pruneAlerts(alerts) {
  const keepDates = new Set(Object.keys(alerts).sort().slice(-30))
  const next = {}
  for (const date of keepDates) next[date] = alerts[date]
  return next
}

async function runTestNotification(config) {
  const content = [
    '【每日投研台】手机提醒测试',
    '',
    '微信通道已接通。A 股盘中盯盘任务已启用后，优质股票池和起爆观察池中的股票触发买入观察条件时，会在这里提醒你；ETF 趋势池在收盘复核报告里更新。',
    '',
    '提醒只按事先约定的规则触发，不替你下单；仅作研究参考，不构成投资建议。',
  ].join('\n')
  await sendWeChat(config, content)
  await log('已发送微信测试消息')
}

async function runMonitor(config) {
  const parts = shanghaiParts()

  if (MODE !== 'dry' && !isTradingSession(parts)) {
    await log('不在 A 股交易时段，跳过检查')
    return
  }

  const market = await fetchIndexQuote('sh000300')
  if (!market) throw new Error('无法获取沪深300行情')

  if (MODE !== 'dry') {
    if (market.quoteDate !== parts.date) {
      await log('沪深300行情不是今天的交易日数据，跳过检查（可能是休市日或盘前）')
      return
    }
  }

  const dataDate = MODE === 'dry' ? market.quoteDate : parts.date
  if (!dataDate) throw new Error('无法判断交易日')

  const state = await readState()
  let focus = state.focus
  let focusChanged = false

  if (MODE === 'dry') {
    focus = await computeDailyFocus(config)
    await log(
      `试运行：最新选股交易日 ${focus.tradeDate}，通过硬性条件 ${focus.passingCount} 只，前 ${focus.picks.length} 名：${focus.picks.map((pick) => `${pick.rank}.${pick.name}(${pick.code}) ${pick.composite}`).join('，')}`,
    )
  } else if (!focus || focus.tradeDate !== parts.date) {
    try {
      const latest = await computeDailyFocus(config)
      if (!focus || latest.tradeDate > focus.tradeDate) {
        focus = latest
        focusChanged = true
        await log(
          `更新每日观察清单（交易日 ${focus.tradeDate}）：${focus.picks.map((pick) => `${pick.rank}.${pick.name}(${pick.code})`).join('，')}`,
        )
      }
    } catch (error) {
      const hasNewPool = state.breakout.entries.length > 0
      if (!focus && !hasNewPool) throw error
      await log('选股数据暂不可用，沿用上一份观察清单')
    }
  }

  const oldPicks = focus && Array.isArray(focus.picks) ? focus.picks : []
  const qualityMarketOn = Boolean(focus && focus.marketSwitch && focus.marketSwitch.on === true)
  const breakoutEntries = state.breakout.entries || []
  const oldCodeSet = new Set(oldPicks.map((pick) => pick.code))
  const manualCodeSet = new Set(config.manualWatchCodes)
  const newCodeSet = new Set(breakoutEntries.map((entry) => entry.code))
  const codes = [...new Set([...oldCodeSet, ...newCodeSet, ...config.manualWatchCodes])]
  if (codes.length === 0) throw new Error('没有可监控的观察标的')

  const quotes = await fetchStockQuotes(codes)
  const barsByCode = {}
  const qfqBarsByCode = {}
  await Promise.all(
    codes.map(async (code) => {
      try {
        barsByCode[code] = await fetchDailyBars(code)
      } catch (error) {
        barsByCode[code] = []
      }
      if (newCodeSet.has(code)) {
        try {
          qfqBarsByCode[code] = await fetchQfqDailyBars(code, 160)
        } catch (error) {
          qfqBarsByCode[code] = []
        }
      }
    }),
  )

  if (MODE === 'dry') {
    if (focus && focus.marketSwitch && focus.marketSwitch.on !== true) {
      await log('优质池市场开关关闭，盘中不触发优质池提醒')
    }
    for (const pick of oldPicks) {
      const quote = quotes[pick.code]
      if (!quote) {
        await log(`${pick.name}(${pick.code}) 无实时行情`)
        continue
      }
      const signal = evaluateSignal({
        quote,
        bars: barsByCode[pick.code] || [],
        dataDate,
        config,
        marketChangePct: market.changePct,
      })
      if (!signal) {
        await log(`${pick.name}(${pick.code}) 趋势条件不满足或历史数据不足`)
      } else if (signal.reason === 'none') {
        await log(
          `${pick.name}(${pick.code}) 未触发（${JSON.stringify(signal.debug)}，60日动量 ${pick.momentum60 ?? '—'}）`,
        )
      } else if (signal.reason === 'momentum') {
        await log(`${pick.name}(${pick.code}) 未触发：60日动量不达标`)
      } else {
        await log(
          `${pick.name}(${pick.code}) 触发 ${signal.types.join('+')}（${JSON.stringify({ ...signal, types: undefined })}）`,
        )
      }
    }
    if (breakoutEntries.length === 0) {
      await log('试运行：起爆池为空（收盘选股尚未生成）')
    } else {
      for (const entry of breakoutEntries) {
        const quote = quotes[entry.code]
        if (!quote) {
          await log(`${entry.name}(${entry.code}) 起爆池无实时行情`)
          continue
        }
        const signal = evaluateBreakoutSignal({
          quote,
          bars: qfqBarsByCode[entry.code] || [],
          dataDate,
          config,
          marketChangePct: market.changePct,
        })
        if (!signal) {
          await log(`${entry.name}(${entry.code}) 起爆池趋势条件不满足或历史数据不足`)
        } else if (signal.reason === 'trend') {
          await log(`${entry.name}(${entry.code}) 起爆池未触发：低于20日线或20日线未向上`)
        } else if (signal.reason === 'none') {
          await log(`${entry.name}(${entry.code}) 起爆池未触发（${JSON.stringify(signal.debug)}）`)
        } else {
          await log(
            `${entry.name}(${entry.code}) 起爆池触发 ${signal.types.join('+')}（${JSON.stringify({ ...signal, types: undefined })}）`,
          )
        }
      }
    }
  }

  if (focusChanged) {
    state.focus = applyFocusTransition(state.focus, focus)
  }

  const alertDay = { ...(state.alerts[dataDate] || {}) }
  let sentCount = 0
  let checkedCount = 0

  for (const code of codes) {
    const quote = quotes[code]
    if (!quote) {
      if (MODE === 'run') await log(`${code} 无实时行情，跳过`)
      continue
    }

    const inOld = oldCodeSet.has(code)
    const inManual = manualCodeSet.has(code)
    const inNew = newCodeSet.has(code)
    let signal = null
    const pools = []
    const oldAllowed = inOld && qualityMarketOn
    if (oldAllowed || inManual) {
      const oldSignal = evaluateSignal({
        quote,
        bars: barsByCode[code] || [],
        dataDate,
        config,
        marketChangePct: market.changePct,
      })
      if (oldSignal && Array.isArray(oldSignal.types)) {
        signal = oldSignal
        if (oldAllowed) pools.push('old')
        if (inManual) pools.push('manual')
      }
    }
    if (inNew) {
      const newSignal = evaluateBreakoutSignal({
        quote,
        bars: qfqBarsByCode[code] || [],
        dataDate,
        config,
        marketChangePct: market.changePct,
      })
      if (newSignal && Array.isArray(newSignal.types)) {
        if (signal) {
          signal = { ...signal, types: [...new Set([...signal.types, ...newSignal.types])] }
        } else {
          signal = newSignal
        }
        pools.push('new')
      }
    }
    checkedCount += 1
    if (!signal || !Array.isArray(signal.types)) continue

    if (alertDay[code]) {
      if (MODE === 'run') await log(`${quote.name}(${code}) 今日已提醒过，跳过`)
      continue
    }

    const message = buildAlertMessage({ quote, signal, market, pools })
    if (MODE === 'dry') {
      await log(`提醒预览：${quote.name}(${code})\n${message}`)
      continue
    }

    try {
      await sendWeChat(config, message)
      alertDay[code] = {
        types: signal.types,
        price: signal.price,
        sentAt: formatInZone(new Date(), 'Asia/Shanghai'),
      }
      sentCount += 1
      await log(
        `已推送 ${quote.name}(${code}) [${pools.join('+')}]：${signal.types.join('+')}，现价 ${signal.price}`,
      )
    } catch (error) {
      await log(`推送失败 ${quote.name}(${code})：${error.message}`)
    }
  }

  state.alerts = pruneAlerts({ ...state.alerts, [dataDate]: alertDay })
  if (MODE !== 'dry' && (focusChanged || sentCount > 0)) {
    await saveState(state)
  }
  if (MODE === 'run') {
    await log(`检查完成：${checkedCount} 只实时行情，${sentCount} 条新提醒，沪深300 ${market.changePct}%`)
  }
}

async function runCloseReview(config) {
  const dry = MODE === 'close-dry'
  const parts = shanghaiParts()
  if (!dry && !CLOSE_LATEST) {
    if (!['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].includes(parts.weekday)) {
      await log('非工作日，跳过收盘选股')
      return
    }
    if (parts.minutes < 15 * 60) {
      await log('未到收盘时间，跳过收盘选股')
      return
    }
  }
  const cfg = config.breakout
  if (cfg.enabled === false) {
    await log('起爆池选股已停用（breakout.enabled=false），跳过')
    return
  }
  const market = await fetchIndexQuote('sh000300')
  if (!market) throw new Error('无法获取沪深300行情')
  if (!dry) {
    if (!market.quoteDate) {
      await log('无法判断最新交易日，跳过收盘选股')
      return
    }
    if (CLOSE_LATEST) {
      if (market.quoteDate === parts.date) {
        const isWeekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].includes(parts.weekday)
        if (!isWeekday || parts.minutes < 15 * 60) {
          await log('今日收盘尚未完成，跳过收盘选股（latest-close）')
          return
        }
      } else if (market.quoteDate > parts.date) {
        await log('收盘行情日期异常，跳过收盘选股')
        return
      }
    } else if (market.quoteDate !== parts.date) {
      await log('收盘行情尚未更新为今日，稍后由重试任务再次检查')
      return
    }
  }
  const dataDate = dry
    ? DATE_ARG || market.quoteDate || parts.date
    : CLOSE_LATEST
      ? market.quoteDate
      : parts.date
  const state = await readState()
  if (!dry && state.breakout.tradeDate === dataDate) {
    await log(`起爆池 ${dataDate} 已完成收盘复核，跳过`)
    return
  }
  if (!dry) {
    const probeBars = await fetchQfqDailyBars('600519', 5)
    const probeDate = probeBars.length > 0 ? probeBars[probeBars.length - 1].date : null
    if (probeDate !== dataDate) {
      await log(`日线尚未更新到 ${dataDate}（最新 ${probeDate || '无'}），等待重试`)
      return
    }
  }

  let nextEtf = state.etf || null
  if (config.etf && config.etf.enabled !== false) {
    try {
      if (state.etf && state.etf.checkedDate === dataDate) {
        await log(`ETF 趋势池 ${dataDate} 已检查（复核日 ${state.etf.rebalanceDate || '—'}），跳过`)
      } else {
        const due = await etfRebalanceDue(state.etf, config, dataDate)
        if (due.due) {
          const computed = await evaluateEtfTrendPool(config, dataDate)
          nextEtf = { ...computed, checkedDate: dataDate }
          await log(
            `ETF 趋势池复核（${dataDate}）：候选 ${computed.candidateCount} 只，通过 ${computed.passingCount} 只，入池 ${computed.entries.length} 只，市场开关${computed.marketSwitch.on ? '开' : computed.marketSwitch.available ? '关' : '未就绪'}`,
          )
        } else {
          nextEtf = {
            ...(state.etf || {}),
            tradeDate: dataDate,
            checkedDate: dataDate,
            entries: state.etf && Array.isArray(state.etf.entries) ? state.etf.entries : [],
          }
          await log(
            `ETF 趋势池未到复核日（距上次复核 ${due.tradingDays} 个交易日，需要 ${Number(config.etf.rebalanceTradingDays) || 10} 个），保持原名单`,
          )
        }
      }
    } catch (error) {
      await log(`ETF 趋势池更新失败：${error.message}`)
      nextEtf = state.etf || null
    }
  }

  let screen
  try {
    screen = await computeBreakoutScreen(config, {
      dataDate,
      prefilter: FORCE_PREFILTER,
    })
  } catch (error) {
    await log(`起爆池选股失败：${error.message}`)
    throw error
  }

  const existing = state.breakout.entries || []
  const manualAddCodes = cfg.manualAddCodes || []
  const manualRemoveCodes = cfg.manualRemoveCodes || []
  const extraCodes = [...new Set([...existing.map((entry) => entry.code), ...manualAddCodes, ...manualRemoveCodes])]
  const quotes = extraCodes.length > 0 ? await fetchStockQuotes(extraCodes) : {}
  const existingBars = new Map()
  if (existing.length > 0) {
    const fetched = await mapLimit(existing, 6, async (entry) => {
      try {
        return { code: entry.code, bars: await fetchQfqDailyBars(entry.code, 260) }
      } catch (error) {
        return { code: entry.code, bars: [] }
      }
    })
    for (const item of fetched) existingBars.set(item.code, item.bars)
  }
  const holdings = state.holdings || []
  const holdingBars = new Map()
  if (holdings.length > 0) {
    const fetched = await mapLimit(holdings, 6, async (holding) => {
      try {
        return { code: holding.code, bars: await fetchQfqDailyBars(holding.code, 260) }
      } catch (error) {
        return { code: holding.code, bars: [] }
      }
    })
    for (const item of fetched) holdingBars.set(item.code, item.bars)
  }

  const manualRemoveSet = new Set(manualRemoveCodes)
  const aiRemovedSet = new Set((state.breakout.aiRemoved || []).map((item) => item.code))
  const removed = []
  const existingByCode = new Map(existing.map((entry) => [entry.code, entry]))
  const forcedExisting = []
  const structuralExisting = []
  const manualAddCandidates = []
  const manualAddCodeSet = new Set()

  for (const entry of existing) {
    if (manualRemoveSet.has(entry.code)) {
      removed.push({ ...entry, reason: '手动剔除' })
      continue
    }
    const quote = quotes[entry.code]
    const name = (quote && quote.name) || entry.name
    if (isRiskName(name)) {
      removed.push({ ...entry, name, reason: 'ST/退市风险' })
      continue
    }
    if (aiRemovedSet.has(entry.code)) {
      removed.push({ ...entry, name, reason: 'AI复核剔除' })
      continue
    }
    const bars = existingBars.get(entry.code) || []
    const hasCurrentBar = bars.some((bar) => bar && bar.date === dataDate)
    if (entry.source === 'manual') {
      forcedExisting.push({
        entry: { ...entry, name },
        industry: entry.industry || null,
      })
      continue
    }
    if (!hasCurrentBar) {
      forcedExisting.push({
        entry: { ...entry, name },
        industry: entry.industry || null,
      })
      continue
    }
    const evaluated = screen.evaluatedByCode.get(entry.code)
    if (!evaluated) {
      removed.push({ ...entry, name, reason: '不再符合起爆池基础条件' })
      continue
    }
    if (!evaluated.structureConditions || !Object.values(evaluated.structureConditions).every(Boolean)) {
      removed.push({ ...entry, name, reason: '底部反转结构失效' })
      continue
    }
    structuralExisting.push({
      entry: { ...entry, name, industry: entry.industry || evaluated.row.industry || null },
      data: evaluated,
    })
  }

  for (const code of manualAddCodes) {
    if (existingByCode.has(code) || manualRemoveSet.has(code)) continue
    if (aiRemovedSet.has(code)) {
      await log(`手动加入 ${code} 跳过：AI复核已剔除`)
      continue
    }
    if (!isMainBoardCode(code)) {
      await log(`手动加入 ${code} 跳过：非沪深主板`)
      continue
    }
    const quote = quotes[code]
    if (!quote) {
      await log(`手动加入 ${code} 跳过：没有行情`)
      continue
    }
    if (isRiskName(quote.name)) {
      await log(`手动加入 ${code} 跳过：ST/退市风险`)
      continue
    }
    manualAddCandidates.push({ code, name: quote.name, industry: null })
    manualAddCodeSet.add(code)
  }

  const forcedCodeSet = new Set(forcedExisting.map((item) => item.entry.code))
  const contenderByCode = new Map()
  for (const item of structuralExisting) {
    contenderByCode.set(item.entry.code, {
      code: item.entry.code,
      name: item.entry.name,
      industry: item.industry,
      currentEntry: item.entry,
      data: item.data,
    })
  }
  for (const candidate of screen.passing) {
    const code = candidate.row.code
    if (
      forcedCodeSet.has(code) ||
      manualAddCodeSet.has(code) ||
      manualRemoveSet.has(code) ||
      aiRemovedSet.has(code)
    ) {
      continue
    }
    if (contenderByCode.has(code)) continue
    contenderByCode.set(code, {
      code,
      name: candidate.row.name,
      industry: candidate.row.industry || null,
      currentEntry: null,
      data: candidate,
    })
  }

  const newsTargets = []
  const seenNewsCodes = new Set()
  const addNewsTarget = (target) => {
    if (!target || !target.code || seenNewsCodes.has(target.code)) return
    seenNewsCodes.add(target.code)
    newsTargets.push({ code: target.code, name: target.name, industry: target.industry || null })
  }
  for (const item of forcedExisting) addNewsTarget({ ...item.entry, industry: item.industry })
  for (const item of structuralExisting) addNewsTarget({ ...item.entry, industry: item.industry })
  for (const item of contenderByCode.values()) addNewsTarget(item)
  for (const item of manualAddCandidates) addNewsTarget(item)
  for (const holding of holdings) {
    addNewsTarget({ code: holding.code, name: holding.name, industry: null })
  }
  const risks = await scanPoolRisks(newsTargets, dataDate)
  const warningItems = []
  let scanFailures = 0
  for (const [code, risk] of risks) {
    if (risk.failed && risk.failed.length > 0) scanFailures += 1
    for (const warning of risk.warnings) warningItems.push({ code, name: risk.name, ...warning })
  }

  const holdingStatuses = []
  for (const holding of holdings) {
    const bars = holdingBars.get(holding.code) || []
    const health = assessPoolEntryHealth(bars, dataDate)
    const redStop = cfg.redCandleExitEnabled
      ? findRedCandleStop(bars, dataDate, config)
      : null
    const exitSignals = []
    let close = null
    if (health && health.stale === false) {
      close = health.close
      if (redStop && health.close < redStop.low) {
        exitSignals.push(
          `收盘跌破前一根放量红K低点（${redStop.date}，${redStop.low.toFixed(2)}）`,
        )
      }
      if (cfg.removeBelowMa20 && health.close < health.ma20) {
        exitSignals.push(`收盘跌破20日线（${health.close.toFixed(2)}<${health.ma20.toFixed(2)}）`)
      }
      if (cfg.removeMacdDeadCross && health.macd.deadCross2d && health.macd.dif < health.macd.dea) {
        exitSignals.push('近2日MACD死叉')
      }
    } else {
      const last = bars[bars.length - 1]
      if (last && last.date === dataDate) close = last.close
    }
    const risk = risks.get(holding.code)
    if (risk && risk.strong.length > 0) {
      exitSignals.push(strongRiskReason(risk.strong[0], '负面消息'))
    }
    const returnPct =
      Number.isFinite(holding.entryPrice) && Number.isFinite(close) && holding.entryPrice > 0
        ? (close / holding.entryPrice - 1) * 100
        : null
    holdingStatuses.push({
      ...holding,
      close,
      returnPct,
      exitSignals: [...new Set(exitSignals)],
      stale: !(health && health.stale === false),
    })
  }

  const added = []
  const excluded = []
  const notes = []
  const badNewsRemoval = Boolean(cfg.badNewsRemoval)
  const poolMax = Math.max(1, Number(cfg.poolMax) || 10)
  const keptForced = []

  for (const item of forcedExisting) {
    const risk = risks.get(item.entry.code)
    if (risk && risk.strong.length > 0 && badNewsRemoval) {
      removed.push({ ...item.entry, reason: strongRiskReason(risk.strong[0]) })
    } else {
      keptForced.push(item.entry)
    }
  }

  for (const manual of manualAddCandidates) {
    if (keptForced.length >= poolMax) {
      await log(`手动加入 ${manual.code} 跳过：起爆池已满`)
      continue
    }
    const risk = risks.get(manual.code)
    if (risk && risk.strong.length > 0 && badNewsRemoval) {
      excluded.push({ code: manual.code, name: manual.name, reason: strongRiskReason(risk.strong[0]) })
      continue
    }
    const quote = quotes[manual.code]
    const entry = {
      code: manual.code,
      name: quote.name,
      industry: null,
      addedDate: dataDate,
      addedAt: formatInZone(new Date(), 'Asia/Shanghai'),
      addedPrice: round(quote.price, 2),
      score: null,
      source: 'manual',
      reason: '手动加入',
      metrics: null,
      subScores: null,
    }
    keptForced.push(entry)
    added.push(entry)
  }

  const rankedClean = []
  for (const contender of contenderByCode.values()) {
    const risk = risks.get(contender.code)
    if (risk && risk.strong.length > 0 && badNewsRemoval) {
      if (contender.currentEntry) {
        removed.push({ ...contender.currentEntry, reason: strongRiskReason(risk.strong[0]) })
      } else {
        excluded.push({
          code: contender.code,
          name: contender.name,
          reason: strongRiskReason(risk.strong[0]),
        })
      }
      continue
    }
    rankedClean.push(contender)
  }
  rankedClean.sort((left, right) => {
    if (right.data.score !== left.data.score) return right.data.score - left.data.score
    const leftChange = Number.isFinite(left.data.metrics && left.data.metrics.lastChangePct)
      ? left.data.metrics.lastChangePct
      : -Infinity
    const rightChange = Number.isFinite(right.data.metrics && right.data.metrics.lastChangePct)
      ? right.data.metrics.lastChangePct
      : -Infinity
    if (rightChange !== leftChange) return rightChange - leftChange
    return left.code.localeCompare(right.code)
  })

  const remainingSlots = Math.max(0, poolMax - keptForced.length)
  const selectedRanked = rankedClean.slice(0, remainingSlots)
  const selectedCodes = new Set(selectedRanked.map((item) => item.code))
  const selectedEntries = []
  for (const contender of selectedRanked) {
    if (contender.currentEntry) {
      selectedEntries.push({
        ...contender.currentEntry,
        name: contender.name || contender.currentEntry.name,
        industry: contender.industry || contender.currentEntry.industry || null,
        score: contender.data.score,
        metrics: contender.data.metrics,
        subScores: contender.data.subScores,
      })
    } else {
      const entry = candidateToEntry(contender.data, dataDate)
      selectedEntries.push(entry)
      added.push(entry)
    }
  }
  for (const contender of rankedClean) {
    if (selectedCodes.has(contender.code)) continue
    if (contender.currentEntry) {
      removed.push({
        ...contender.currentEntry,
        reason: `按起爆分排名跌出前${poolMax}`,
      })
    }
  }

  const keptEntries = [...selectedEntries, ...keptForced]
  if (keptEntries.length > poolMax) {
    for (const entry of keptEntries.splice(poolMax)) {
      removed.push({ ...entry, reason: `超出起爆池上限${poolMax}` })
    }
  }

  if (excluded.length > 0) {
    notes.push(
      '因消息面/行业风险未纳入：' +
        excluded
          .slice(0, 5)
          .map((item) => `${item.name}（${item.code}，${item.reason}）`)
          .join('、'),
    )
  }
  if (scanFailures > 0) notes.push(`消息面/行业风险扫描有 ${scanFailures} 只未完成`)

  const nextBreakout = {
    tradeDate: dataDate,
    updatedAt: formatInZone(new Date(), 'Asia/Shanghai'),
    entries: keptEntries,
    aiRemoved: state.breakout.aiRemoved || [],
  }
  const holdingStatusByCode = new Map(holdingStatuses.map((item) => [item.code, item]))
  const nextHoldings = holdings.map((holding) => {
    const status = holdingStatusByCode.get(holding.code)
    if (!status) return holding
    return {
      ...holding,
      lastClose: status.close,
      lastReviewDate: dataDate,
      exitSignals: status.exitSignals,
      stale: status.stale,
    }
  })
  const message = buildCloseReport({
    dataDate,
    focus: state.focus,
    etf: nextEtf,
    entries: keptEntries,
    added,
    removed,
    holdings: holdingStatuses,
    warnings: warningItems,
    screen,
    market,
    notes,
  })

  if (dry) {
    await log(
      `收盘试运行（${dataDate}）：通过综合条件 ${screen.passingCount} 只；将新增 ${added.length} 只，剔除 ${removed.length} 只，起爆池 ${keptEntries.length} 只`,
    )
    const countsText = Object.entries(screen.conditionCounts || {})
      .sort((left, right) => right[1] - left[1])
      .map(([key, value]) => `${key}=${value}`)
      .join('，')
    await log(`条件通过数量（共评估 ${screen.evaluatedCount} 只）：${countsText}`)
    const nearText = (screen.nearMisses || [])
      .slice(0, 12)
      .map(
        (item) =>
          `${item.name}(${item.code}) 分${item.score} 切换${item.macdSwitches120 ?? '—'}次 差[${item.failures.join(',')}] 涨${item.lastChangePct}% 10日${item.change10Pct}% 量比${item.volumeRatio} 换手${item.turnoverPct}% ADX${item.adx}`,
      )
      .join('；')
    if (nearText) await log(`差1-2项的股票：${nearText}`)
    await log(message)
    const topText = screen.passing
      .slice(0, 10)
      .map(
        (candidate) =>
          `${candidate.row.name}(${candidate.row.code}) 分${candidate.score} 切换${candidate.metrics.macdSwitches120 ?? '—'}次 涨${candidate.metrics.lastChangePct}% 10日${candidate.metrics.change10Pct}% 量比${candidate.metrics.volumeRatio} 换手${candidate.metrics.turnoverPct}% ADX${candidate.metrics.adx}`,
      )
      .join('；')
    if (topText) await log(`今日通过条件：${topText}`)
    return
  }

  await sendWeChat(config, message)
  await saveState({ ...state, version: 2, breakout: nextBreakout, holdings: nextHoldings, etf: nextEtf })
  await log(
    `收盘复核完成（${dataDate}）：起爆池 ${keptEntries.length} 只，新增 ${added.length} 只，剔除 ${removed.length} 只`,
  )
}

async function main() {
  if (MODE === 'test') {
    const config = await readConfig()
    await runTestNotification(config)
    return
  }

  const config = await readConfig()
  if (MODE === 'close' || MODE === 'close-dry') {
    if (MODE === 'close' && config.enabled === false) {
      await log('monitor 已停用（config.enabled=false），跳过收盘选股')
      return
    }
    await runCloseReview(config)
    return
  }
  if (MODE !== 'dry' && config.enabled === false) {
    await log('monitor 已停用（config.enabled=false），跳过')
    return
  }
  await runMonitor(config)
}

const isDirectRun =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isDirectRun) {
  main().catch(async (error) => {
    try {
      await log(`错误：${error && error.message ? error.message : '未知错误'}`)
    } catch (logError) {
      console.error('monitor failed:', logError)
    }
    process.exitCode = 1
  })
}

export {
  applyFocusTransition,
  average,
  cleanText,
  computeAdxState,
  computeBreakoutMetrics,
  computeBreakoutScreen,
  computeDailyFocus,
  computeMacdState,
  emaSeries,
  evaluateEtfTrendPool,
  fetchBreakoutUniverse,
  fetchIndexDailyBars,
  fetchJson,
  fetchQfqDailyBars,
  findRedCandleStop,
  formatInZone,
  isMainBoardCode,
  isRiskName,
  mapLimit,
  readConfig,
  round,
  shanghaiParts,
  smaAt,
  toNumber,
}
