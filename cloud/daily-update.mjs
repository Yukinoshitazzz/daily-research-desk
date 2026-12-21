/**
 * 云端（GitHub Actions）每日任务。
 *
 * 1. 工作日 15:10 之后运行 `monitor.mjs --close`（跳过微信通知），按现有规则
 *    复核起爆池、ETF 趋势池与持仓。
 * 2. 计算当天的优质股票池（本机盘中任务平时会在开盘后做这件事）。
 * 3. 把结果整理成 PWA 读取的 data/dashboard.json。
 *
 * 用法：
 *   node cloud/daily-update.mjs               # 正常每日运行
 *   node cloud/daily-update.mjs --build-only  # 只根据现有 state.json 生成页面数据
 */

import { readFile, writeFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyFocusTransition, computeDailyFocus, readConfig } from './monitor.mjs'
import { fetchThermometer } from './thermometer.mjs'
import { fetchDividend } from './dividend.mjs'

const DIR = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(DIR, '..')
const STATE_PATH = path.join(DIR, 'state.json')
const DASHBOARD_PATH = path.join(ROOT, 'data', 'dashboard.json')
const BUILD_ONLY = process.argv.includes('--build-only')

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
  for (const part of parts) if (part.type !== 'literal') values[part.type] = part.value
  return `${values.year}-${values.month}-${values.day} ${values.hour}:${values.minute}:${values.second}`
}

function shanghaiDate(date = new Date()) {
  return formatInZone(date, 'Asia/Shanghai').slice(0, 10)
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

function normalizeCode(value) {
  const text = String(value === null || value === undefined ? '' : value).trim()
  if (!/^\d{1,6}$/.test(text)) return ''
  return text.padStart(6, '0')
}

function normalizeMarketSwitch(raw) {
  if (!raw || typeof raw !== 'object') return null
  return {
    available: raw.available === true,
    on: raw.on === true,
    date: typeof raw.date === 'string' ? raw.date : null,
    close: toNumber(raw.close),
    ma: toNumber(raw.ma),
    maPeriod: toNumber(raw.maPeriod),
  }
}

function normalizeTrigger(raw) {
  if (!raw || typeof raw !== 'object') return null
  return {
    status: typeof raw.status === 'string' ? raw.status : null,
    dataDate: typeof raw.dataDate === 'string' ? raw.dataDate : null,
    price: toNumber(raw.price),
    open: toNumber(raw.open),
    ma20: toNumber(raw.ma20),
    ma60: toNumber(raw.ma60),
    high20: toNumber(raw.high20),
    avgVolume20: toNumber(raw.avgVolume20),
    volumeMultiple: toNumber(raw.volumeMultiple),
    distanceMa20Pct: toNumber(raw.distanceMa20Pct),
    distanceMa60Pct: toNumber(raw.distanceMa60Pct),
    momentum60: toNumber(raw.momentum60),
    trendPass: raw.trendPass === true,
    momentumPass: raw.momentumPass === true,
    pullbackPass: raw.pullbackPass === true,
    breakoutPass: raw.breakoutPass === true,
    pullbackLow: toNumber(raw.pullbackLow),
    pullbackHigh: toNumber(raw.pullbackHigh),
    bandPct: toNumber(raw.bandPct),
    breakoutVolumeThreshold: toNumber(raw.breakoutVolumeThreshold),
  }
}

function normalizeValuation5y(raw) {
  if (!raw || typeof raw !== 'object') return null
  return {
    date: typeof raw.date === 'string' ? raw.date : null,
    samples: toNumber(raw.samples),
    peTtm: toNumber(raw.peTtm),
    pbMrq: toNumber(raw.pbMrq),
    pePct5y: toNumber(raw.pePct5y),
    pbPct5y: toNumber(raw.pbPct5y),
  }
}

function normalizeHints(raw) {
  const allowed = new Set(['valuationLow', 'valuationHigh', 'peLowPbHigh', 'rise60', 'nearHigh', 'extendedMa20'])
  return (Array.isArray(raw) ? raw : [])
    .filter((item) => typeof item === 'string' && allowed.has(item))
    .slice(0, 8)
}

function normalizeFocus(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  return {
    tradeDate: typeof source.tradeDate === 'string' ? source.tradeDate : null,
    computedAt: typeof source.computedAt === 'string' ? source.computedAt : null,
    passingCount: toNumber(source.passingCount),
    marketSwitch: normalizeMarketSwitch(source.marketSwitch),
    marketDropPause: source.marketDropPause === true,
    marketChangePct: toNumber(source.marketChangePct),
    changeBaseDate: typeof source.changeBaseDate === 'string' ? source.changeBaseDate : null,
    removed: (Array.isArray(source.removed) ? source.removed : [])
      .map((entry) => {
        const code = normalizeCode(entry && entry.code)
        if (!code) return null
        return {
          code,
          name: cleanText(entry.name) || code,
          rank: toNumber(entry.rank),
          removedDate: typeof entry.removedDate === 'string' ? entry.removedDate : null,
        }
      })
      .filter(Boolean)
      .slice(0, 50),
    picks: (Array.isArray(source.picks) ? source.picks : [])
      .map((entry, index) => {
        const code = normalizeCode(entry && entry.code)
        if (!code) return null
        return {
          rank: toNumber(entry.rank) ?? index + 1,
          code,
          name: cleanText(entry.name) || code,
          industry: cleanText(entry.industry) || null,
          composite: toNumber(entry.composite),
          price: toNumber(entry.price),
          pe: toNumber(entry.pe),
          pb: toNumber(entry.pb),
          roe: toNumber(entry.roe),
          revenueGrowth: toNumber(entry.revenueGrowth),
          profitGrowth: toNumber(entry.profitGrowth),
          marketCap: toNumber(entry.marketCap),
          momentum60: toNumber(entry.momentum60),
          quoteTime: typeof entry.quoteTime === 'string' ? entry.quoteTime : null,
          quoteDate: typeof entry.quoteDate === 'string' ? entry.quoteDate : null,
          tradeDate: typeof entry.tradeDate === 'string' ? entry.tradeDate : null,
          quality: toNumber(entry.quality),
          growth: toNumber(entry.growth),
          valuation: toNumber(entry.valuation),
          momentum: toNumber(entry.momentum),
          addedDate: typeof entry.addedDate === 'string' ? entry.addedDate : null,
          isNew: entry.isNew === true,
          trigger: normalizeTrigger(entry.trigger),
          valuation5y: normalizeValuation5y(entry.valuation5y),
          fromHigh250Pct: toNumber(entry.fromHigh250Pct),
          change60Pct: toNumber(entry.change60Pct),
          hints: normalizeHints(entry.hints),
        }
      })
      .filter(Boolean)
      .slice(0, 50),
  }
}

function normalizeEtfState(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  return {
    tradeDate: typeof source.tradeDate === 'string' ? source.tradeDate : null,
    checkedDate: typeof source.checkedDate === 'string' ? source.checkedDate : null,
    rebalanceDate: typeof source.rebalanceDate === 'string' ? source.rebalanceDate : null,
    updatedAt: typeof source.updatedAt === 'string' ? source.updatedAt : null,
    marketSwitch: normalizeMarketSwitch(source.marketSwitch),
    entries: (Array.isArray(source.entries) ? source.entries : [])
      .map((entry, index) => {
        const code = normalizeCode(entry && entry.code)
        if (!code) return null
        return {
          rank: toNumber(entry.rank) ?? index + 1,
          code,
          name: cleanText(entry.name) || code,
          score: toNumber(entry.score),
          close: toNumber(entry.close),
          ret20: toNumber(entry.ret20),
          ret60: toNumber(entry.ret60),
        }
      })
      .filter(Boolean)
      .slice(0, 50),
  }
}

function normalizeBreakout(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  return {
    tradeDate: typeof source.tradeDate === 'string' ? source.tradeDate : null,
    updatedAt: typeof source.updatedAt === 'string' ? source.updatedAt : null,
    entries: (Array.isArray(source.entries) ? source.entries : [])
      .map((entry, index) => {
        const code = normalizeCode(entry && entry.code)
        if (!code) return null
        return {
          rank: toNumber(entry.rank) ?? index + 1,
          code,
          name: cleanText(entry.name) || code,
          score: toNumber(entry.score),
          addedDate: typeof entry.addedDate === 'string' ? entry.addedDate : null,
          addedPrice: toNumber(entry.addedPrice),
          source: typeof entry.source === 'string' ? entry.source : null,
          reason: typeof entry.reason === 'string' ? entry.reason : null,
        }
      })
      .filter(Boolean),
  }
}

function normalizeHoldings(raw) {
  return (Array.isArray(raw) ? raw : [])
    .map((entry) => {
      const code = normalizeCode(entry && entry.code)
      if (!code) return null
      return {
        code,
        name: cleanText(entry.name) || code,
        entryDate: typeof entry.entryDate === 'string' ? entry.entryDate : null,
        entryPrice: toNumber(entry.entryPrice),
        lastClose: toNumber(entry.lastClose),
        lastReviewDate: typeof entry.lastReviewDate === 'string' ? entry.lastReviewDate : null,
        exitSignals: Array.isArray(entry.exitSignals)
          ? entry.exitSignals.filter((item) => typeof item === 'string').slice(0, 20)
          : [],
        stale: entry.stale === true,
      }
    })
    .filter(Boolean)
}

async function readState() {
  const raw = await readFile(STATE_PATH, 'utf8')
  return JSON.parse(raw.replace(/^\uFEFF/, ''))
}

async function writeState(state) {
  await writeFile(STATE_PATH, JSON.stringify(state, null, 2), 'utf8')
}

function buildDashboard(state, today, warnings) {
  const focus = normalizeFocus(state.focus)
  const etf = normalizeEtfState(state.etf)
  const breakout = normalizeBreakout(state.breakout)
  return {
    ok: true,
    asOf: new Date().toISOString(),
    today,
    dataDate: breakout.tradeDate || focus.tradeDate || etf.tradeDate || today,
    warnings,
    monitor: {
      focus,
      etf,
      breakout,
      holdings: normalizeHoldings(state.holdings),
    },
  }
}

async function main() {
  const config = await readConfig()
  const now = new Date()
  const today = shanghaiDate(now)
  const warnings = []
  let state = await readState()

  if (!BUILD_ONLY) {
    try {
      const result = spawnSync(
        process.execPath,
        [path.join(DIR, 'monitor.mjs'), '--close', '--latest-close'],
        {
          cwd: DIR,
          env: { ...process.env, DESK_NO_NOTIFY: '1' },
          stdio: 'inherit',
          timeout: 25 * 60 * 1000,
        },
      )
      if (result.error) throw result.error
      if (result.status !== 0) {
        warnings.push('close-review-failed')
        console.error(`收盘复核失败（exit ${result.status}）`)
      }
    } catch (error) {
      warnings.push('close-review-failed')
      console.error(`收盘复核失败：${error && error.message ? error.message : error}`)
    }
    state = await readState()

    const breakoutDate =
      state.breakout && typeof state.breakout.tradeDate === 'string' ? state.breakout.tradeDate : null
    if (breakoutDate) {
      const focusNow = state.focus
      if (!focusNow || focusNow.tradeDate !== breakoutDate) {
        try {
          const focus = await computeDailyFocus(config)
          if (!focusNow || focus.tradeDate > focusNow.tradeDate) {
            state.focus = applyFocusTransition(state.focus, focus)
            state.focus.closeRefreshedDate = focus.tradeDate || today
            await writeState(state)
            console.log(`优质股票池已更新（交易日 ${focus.tradeDate}，${focus.picks.length} 只）`)
          }
        } catch (error) {
          warnings.push('focus-update-failed')
          console.error(`优质股票池更新失败：${error && error.message ? error.message : error}`)
        }
      }
    }
  }

  const dashboard = buildDashboard(state, today, warnings)
  let previousDashboard = null
  try {
    previousDashboard = JSON.parse((await readFile(DASHBOARD_PATH, 'utf8')).replace(/^\uFEFF/, ''))
  } catch {
    /* no previous dashboard yet */
  }
  try {
    dashboard.thermometer = await fetchThermometer({
      referenceDate: today,
      previousThermometer: previousDashboard && previousDashboard.thermometer,
    })
  } catch (error) {
    warnings.push('thermometer-update-failed')
    console.error(`估值温度计更新失败：${error && error.message ? error.message : error}`)
    if (previousDashboard && previousDashboard.thermometer) {
      dashboard.thermometer = previousDashboard.thermometer
    }
  }
  try {
    dashboard.dividend = await fetchDividend({ referenceDate: today })
  } catch (error) {
    warnings.push('dividend-update-failed')
    console.error(`红利数据更新失败：${error && error.message ? error.message : error}`)
    try {
      const previous = JSON.parse((await readFile(DASHBOARD_PATH, 'utf8')).replace(/^\uFEFF/, ''))
      if (previous && previous.dividend) dashboard.dividend = previous.dividend
    } catch {
      /* keep dashboard without dividend when no previous data is available */
    }
  }
  await writeFile(DASHBOARD_PATH, JSON.stringify(dashboard, null, 2) + '\n', 'utf8')
  console.log(
    `页面数据已生成：优质 ${dashboard.monitor.focus.picks.length} 只，起爆 ${dashboard.monitor.breakout.entries.length} 只，ETF ${dashboard.monitor.etf.entries.length} 只，持仓 ${dashboard.monitor.holdings.length} 只`,
  )
}

await main()
