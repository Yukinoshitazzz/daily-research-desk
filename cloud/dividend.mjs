/**
 * 红利（高股息）观察池。
 *
 * 买入判断不采用 PE/PB 历史分位，而以当前股息率为主：
 *   目标股息率 = 10 年期国债收益率 + 风险补偿
 *   - 稳健红利（银行、公用事业、通信运营、消费等）：+3.0%
 *   - 周期/成长红利（煤炭、有色、钢铁、化工、航运、汽车、科技等）：+4.5%
 * 当前股息率 >= 目标股息率标“可买入”，距目标 0.5 个百分点内标“接近”，其余“等待”。
 *
 * 质量过滤（防止只有股息率的价值陷阱）：
 *   沪深主板、非ST、市值>=300亿、ROE>=6%、PE 0~25、PB 0~5、
 *   分红率约25~90%（约等于最新股息率×动态PE）、营收同比>=-20%、净利同比>=-30%。
 * 质量过滤后按当前股息率从高到低取前20；PE/PB只用于筛选，不参与买点判断。
 */

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'

const SCREENER_URL = 'https://data.eastmoney.com/dataapi/xuangu/list'
const TREASURY_URL =
  'https://datacenter.eastmoney.com/api/data/get?type=RPTA_WEB_TREASURYYIELD&sty=ALL&st=SOLAR_DATE&sr=-1&token=894050c76af8597a853f5b408b759f5d&p=1&ps=3&pageNo=1&pageNum=1'

const SCREEN_FIELDS = [
  'SECURITY_CODE',
  'SECURITY_NAME_ABBR',
  'NEW_PRICE',
  'ZXGXL',
  'INDUSTRY',
  'ROE_WEIGHT',
  'TOI_YOY_RATIO',
  'NETPROFIT_YOY_RATIO',
  'PE9',
  'PBNEWMRQ',
  'TOTAL_MARKET_CAP',
  'MAX_TRADE_DATE',
]

const FILTERS = {
  minMarketCapYi: 300,
  minRoe: 6,
  maxPe: 25,
  maxPb: 5,
  payoutMin: 25,
  payoutMax: 90,
  revenueGrowthMin: -20,
  profitGrowthMin: -30,
  top: 20,
}

const STABLE_INDUSTRIES = new Set([
  '银行',
  '电力',
  '水务',
  '燃气',
  '通信运营',
  '公路铁路',
  '白色家电',
  '饮料',
  '食品',
  '食品加工',
  '中药生产',
  '医药商业',
  '服装家纺',
  '其他电气设备',
  '环保',
  '文娱用品',
])

// 主排名之外、市场认知度高的红利蓝筹观察名单（数据和质量过滤仍是动态的）。
// 名单只负责“别让这些公司从页面上消失”，是否展示仍取决于它们当天是否能通过质量过滤。
const CORE_DIVIDEND_WATCHLIST = new Set([
  '601088', // 中国神华
  '600900', // 长江电力
  '600941', // 中国移动
  '600938', // 中国海油
  '601857', // 中国石油
  '601225', // 陕西煤业
  '000858', // 五粮液
  '601318', // 中国平安
  '000333', // 美的集团
  '000651', // 格力电器
])

function toNumber(value) {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function round(value, digits = 2) {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

function isStSt(name) {
  return /ST|退/i.test(String(name || ''))
}

async function fetchJson(url) {
  const response = await fetch(url, {
    headers: { 'User-Agent': UA, Referer: 'https://data.eastmoney.com/' },
    signal: AbortSignal.timeout(25000),
  })
  if (!response.ok) throw new Error(`eastmoney HTTP ${response.status}`)
  return response.json()
}

async function fetchTenYearYield() {
  const json = await fetchJson(TREASURY_URL)
  const row = json && json.result && Array.isArray(json.result.data) ? json.result.data[0] : null
  const value = row ? toNumber(row.EMM00166466) : null
  if (value === null) throw new Error('10年期国债收益率不可用')
  return {
    value,
    date: row.SOLAR_DATE ? String(row.SOLAR_DATE).slice(0, 10) : null,
  }
}

async function fetchCandidates() {
  const params = new URLSearchParams({
    sty: SCREEN_FIELDS.join(','),
    filter: '(MARKET in ("上交所主板","深交所主板"))(NEW_PRICE>0)(ZXGXL>0)',
    p: '1',
    ps: '500',
    st: 'TOTAL_MARKET_CAP',
    sr: '-1',
    source: 'SELECT_SECURITIES',
    client: 'WEB',
  })
  const json = await fetchJson(`${SCREENER_URL}?${params.toString()}`)
  const rows = json && json.result && Array.isArray(json.result.data) ? json.result.data : []
  if (rows.length === 0) throw new Error('选股接口没有返回数据')
  return rows
}

function normalizeCandidate(row) {
  const code = String(row.SECURITY_CODE || '').trim()
  const name = String(row.SECURITY_NAME_ABBR || '').trim()
  const industry = String(row.INDUSTRY || '').trim()
  const price = toNumber(row.NEW_PRICE)
  const currentYield = toNumber(row.ZXGXL)
  const roe = toNumber(row.ROE_WEIGHT)
  const pe = toNumber(row.PE9)
  const pb = toNumber(row.PBNEWMRQ)
  const marketCap = toNumber(row.TOTAL_MARKET_CAP)
  const revenueGrowth = toNumber(row.TOI_YOY_RATIO)
  const profitGrowth = toNumber(row.NETPROFIT_YOY_RATIO)
  if (!code || !name || isStSt(name)) return null
  if (![price, currentYield, roe, pe, pb, marketCap, revenueGrowth, profitGrowth].every(Number.isFinite)) {
    return null
  }
  if (price <= 0 || currentYield <= 0) return null
  const payout = currentYield * pe
  return {
    code,
    name,
    industry,
    price,
    currentYield,
    roe,
    pe,
    pb,
    marketCap,
    revenueGrowth,
    profitGrowth,
    payout,
    date: typeof row.MAX_TRADE_DATE === 'string' ? row.MAX_TRADE_DATE.slice(0, 10) : null,
  }
}

export async function fetchDividend({ referenceDate } = {}) {
  const [rows, tenYear] = await Promise.all([fetchCandidates(), fetchTenYearYield()])
  const normalized = rows
    .map(normalizeCandidate)
    .filter(Boolean)
    .filter((item) => {
      if (item.marketCap < FILTERS.minMarketCapYi * 1e8) return false
      if (item.roe < FILTERS.minRoe) return false
      if (!(item.pe > 0 && item.pe <= FILTERS.maxPe)) return false
      if (!(item.pb > 0 && item.pb <= FILTERS.maxPb)) return false
      if (!(item.payout >= FILTERS.payoutMin && item.payout <= FILTERS.payoutMax)) return false
      if (item.revenueGrowth < FILTERS.revenueGrowthMin) return false
      if (item.profitGrowth < FILTERS.profitGrowthMin) return false
      return true
    })
    .sort((left, right) => right.currentYield - left.currentYield)

  if (normalized.length === 0) throw new Error('红利观察池没有符合条件的股票')

  const targetStable = round(tenYear.value + 3.0, 1)
  const targetRisk = round(tenYear.value + 4.5, 1)
  const toDividendItem = (item, rank) => {
    const stable = STABLE_INDUSTRIES.has(item.industry)
    const targetYield = stable ? targetStable : targetRisk
    const status =
      item.currentYield >= targetYield - 1e-9
        ? 'buy'
        : item.currentYield >= targetYield - 0.5 - 1e-9
          ? 'near'
          : 'wait'
    return {
      rank,
      code: item.code,
      name: item.name,
      industry: item.industry || '—',
      price: round(item.price, /^[15]/.test(item.code) ? 3 : 2),
      currentYield: round(item.currentYield, 2),
      targetYield,
      buyPrice: round((item.price * item.currentYield) / targetYield, 2),
      status,
      riskTier: stable ? 'stable' : 'risk',
      riskLabel: stable ? '稳健红利' : '周期·成长',
      payout: round(item.payout, 1),
      roe: round(item.roe, 1),
      pe: round(item.pe, 2),
      pb: round(item.pb, 2),
      marketCapYi: round(item.marketCap / 1e8, 0),
      revenueGrowth: round(item.revenueGrowth, 1),
      profitGrowth: round(item.profitGrowth, 1),
      yieldSpread: round(item.currentYield - tenYear.value, 2),
      date: item.date,
    }
  }
  const selected = normalized.slice(0, FILTERS.top).map((item, index) => toDividendItem(item, index + 1))
  const selectedCodes = new Set(selected.map((item) => item.code))
  const coreDividend = normalized
    .filter(
      (item) =>
        !selectedCodes.has(item.code) &&
        ((item.industry === '银行' && item.marketCap >= 5000e8) ||
          CORE_DIVIDEND_WATCHLIST.has(item.code)),
    )
    .slice(0, 30)
    .map((item, index) => toDividendItem(item, index + 1))

  const dates = [
    ...normalized.map((item) => item.date).filter(Boolean),
    tenYear.date,
  ]
    .filter(Boolean)
    .sort()

  return {
    updatedAt: new Date().toISOString(),
    asOf: dates.length ? dates[dates.length - 1] : referenceDate || null,
    source: '东方财富',
    tenYearYield: tenYear,
    targets: {
      stable: targetStable,
      risk: targetRisk,
      stablePremium: 3.0,
      riskPremium: 4.5,
    },
    filters: FILTERS,
    candidateCount: normalized.length,
    selectedCount: selected.length,
    largeBankMinMarketCapYi: 5000,
    coreWatchlist: [...CORE_DIVIDEND_WATCHLIST],
    rule: '当前股息率是买点主指标；PE/PB只用于质量筛选；目标股息率=10年国债+风险补偿。',
    items: selected,
    coreDividend,
  }
}
