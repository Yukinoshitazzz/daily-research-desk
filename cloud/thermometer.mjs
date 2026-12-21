/**
 * 指数估值温度计数据。
 *
 * 数据源：蛋卷基金（雪球）指数估值列表，包含 PE/PB、历史分位、股息率。
 * 页面先沿用用户参考帖的 24 个指数分组与指标选择，再新增第 7 组「科技与AI」：
 * - 宽基、红利、消费医疗科技等主要看 PE 分位；
 * - 金融、周期、白酒、医疗、新能源车看 PB 分位（避免盈利波动导致 PE 失真）。
 *
 * 每个指数只保留一个“温度”分位（0–100%）：<30% 机会区，30–70% 估值适中，>70% 偏高区。
 * 科技组使用中证指数官方 PE 历史自行计算近 5 年分位；其余 24 个使用蛋卷的 PE/PB 分位。
 */

export const THERMOMETER_API = 'https://danjuanfunds.com/djapi/index_eva/dj'

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'

export const THERMOMETER_GROUPS = [
  {
    key: 'a-core',
    title: '一、A股核心宽基',
    short: 'A股核心宽基',
    items: [
      { code: 'SH000300', name: '沪深300', metric: 'pe' },
      { code: 'SH000905', name: '中证500', metric: 'pe' },
      { code: 'SH000852', name: '中证1000', metric: 'pe' },
      { code: 'SZ399006', name: '创业板指', metric: 'pe' },
    ],
  },
  {
    key: 'a-double',
    title: '二、大盘与双创宽基',
    short: '大盘与双创',
    items: [
      { code: 'SH000016', name: '上证50', metric: 'pe' },
      { code: 'SH000903', name: '中证100', metric: 'pe' },
      { code: 'SZ399330', name: '深证100', metric: 'pe' },
      { code: 'SH000688', name: '科创50', metric: 'pe' },
    ],
  },
  {
    key: 'hk-us',
    title: '三、港美核心宽基',
    short: '港美核心',
    items: [
      { code: 'SP500', name: '标普500', metric: 'pe' },
      { code: 'NDX', name: '纳指100', metric: 'pe' },
      { code: 'HKHSI', name: '恒生指数', metric: 'pe' },
      { code: 'HKHSTECH', name: '恒生科技', metric: 'pe' },
    ],
  },
  {
    key: 'dividend',
    title: '四、红利与低波策略',
    short: '红利低波',
    items: [
      { code: 'SH000922', name: '中证红利', metric: 'pe' },
      { code: 'CSIH30269', name: '红利低波', metric: 'pe' },
      { code: 'SH000015', name: '上证红利', metric: 'pe' },
      { code: 'CSIH30094', name: '消费红利', metric: 'pe' },
    ],
  },
  {
    key: 'finance-cycle',
    title: '五、金融与周期（PB）',
    short: '金融与周期',
    items: [
      { code: 'SZ399986', name: '中证银行', metric: 'pb' },
      { code: 'SZ399975', name: '证券公司', metric: 'pb' },
      { code: 'SZ399393', name: '国证地产', metric: 'pb' },
      { code: 'SZ399998', name: '中证煤炭', metric: 'pb' },
    ],
  },
  {
    key: 'consumer-tech',
    title: '六、消费医疗与科技',
    short: '消费医疗科技',
    items: [
      { code: 'SZ399997', name: '中证白酒', metric: 'pb' },
      { code: 'SZ399989', name: '中证医疗', metric: 'pb' },
      { code: 'SZ399417', name: '新能源车', metric: 'pb' },
      { code: 'CSIH30533', name: '中概互联50', metric: 'pe' },
    ],
  },
]

export const CSI_INDEX_PERF_API = 'https://www.csindex.com.cn/csindex-home/perf/index-perf'
const CSI_HEADERS = {
  'User-Agent': UA,
  Referer: 'https://www.csindex.com.cn/',
}

/**
 * 科技/AI 主题组。蛋卷的 63 个指数里没有 AI硬件、AI软件、机器人、云计算等主题，
 * 这里改用中证指数官方行情接口里的 PE(TTM) 历史，自行计算近 5 年分位。
 * 科技主题用 PE 而不是 PB：这些板块盈利波动大，PB/股息率也不一定有稳定口径；
 * 该组数据源与其余 6 组不同，卡片上会注明。
 */
export const CSI_TECH_GROUP = {
  key: 'tech-ai',
  title: '七、科技与AI',
  short: '科技与AI',
  note: '中证指数官方 PE，近 5 年分位；只显示 PE，不含 PB/股息。算力/CPO/半导体偏 AI 硬件，软件服务偏 AI 软件；CPO 用中证光通信主题指数代理。',
  items: [
    { code: '930713', name: '人工智能' },
    { code: '931688', name: '算力' },
    { code: '931723', name: 'CPO' },
    { code: 'H30184', name: '半导体' },
    { code: '930601', name: '软件服务' },
    { code: 'H30535', name: '互联网' },
    { code: 'H30590', name: '机器人' },
    { code: '930851', name: '云计算' },
  ],
}

function toNumber(value) {
  if (value === null || value === undefined) return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function round2(value) {
  return Math.round(value * 100) / 100
}

function percent(value) {
  const number = toNumber(value)
  return number === null ? null : round2(number * 100)
}

function resolveDate(mmdd, referenceDate) {
  const match = /^(\d{1,2})-(\d{1,2})$/.exec(String(mmdd || '').trim())
  if (!match) return null
  const month = Number(match[1])
  const day = Number(match[2])
  const refYear = Number(String(referenceDate || '').slice(0, 4)) || new Date().getFullYear()
  const refMonth = Number(String(referenceDate || '').slice(5, 7)) || month
  const year = month > refMonth + 1 ? refYear - 1 : refYear
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function csiDate(value) {
  const match = /^(\d{4})(\d{2})(\d{2})$/.exec(String(value || '').trim())
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null
}

function missingCsiTechGroup(windowYears) {
  return {
    key: CSI_TECH_GROUP.key,
    title: CSI_TECH_GROUP.title,
    short: CSI_TECH_GROUP.short,
    note: CSI_TECH_GROUP.note.replace('近 5 年', `近 ${windowYears} 年`),
    date: null,
    items: CSI_TECH_GROUP.items.map((spec) => ({
      code: spec.code,
      name: spec.name,
      metric: 'pe',
      missing: true,
      source: 'csindex',
      windowYears,
    })),
  }
}

async function fetchCsiTechGroup({ referenceDate, windowYears = 5, timeoutMs = 20000 } = {}) {
  const referenceDateText = /^\d{4}-\d{2}-\d{2}$/.test(String(referenceDate || ''))
    ? referenceDate
    : new Date().toISOString().slice(0, 10)
  const refYear = Number(referenceDateText.slice(0, 4))
  const windowStart = `${refYear - windowYears}${referenceDateText.slice(4)}`
  const fetchStart = `${refYear - windowYears - 1}0101`
  const endDate = referenceDateText.replace(/-/g, '')
  const items = []

  for (const spec of CSI_TECH_GROUP.items) {
    try {
      const url = new URL(CSI_INDEX_PERF_API)
      url.searchParams.set('indexCode', spec.code)
      url.searchParams.set('startDate', fetchStart)
      url.searchParams.set('endDate', endDate)
      const response = await fetch(url, {
        headers: CSI_HEADERS,
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (!response.ok) throw new Error(`csindex HTTP ${response.status}`)
      const payload = await response.json()
      const rows = (Array.isArray(payload.data) ? payload.data : [])
        .map((row) => ({ date: csiDate(row.tradeDate), pe: toNumber(row.peg) }))
        .filter((row) => row.date && row.pe !== null)
        .sort((left, right) => left.date.localeCompare(right.date))
      const latest = rows[rows.length - 1]
      if (!latest || latest.date > referenceDateText || !(latest.pe > 0)) {
        throw new Error('没有最新的有效 PE')
      }
      const history = rows
        .filter((row) => row.date >= windowStart && row.date <= referenceDateText && row.pe > 0)
        .map((row) => row.pe)
      if (history.length < 120) throw new Error(`有效 PE 样本不足（${history.length}）`)
      const percentile = round2((history.filter((value) => value <= latest.pe).length / history.length) * 100)
      items.push({
        code: spec.code,
        name: spec.name,
        metric: 'pe',
        date: latest.date,
        pe: round2(latest.pe),
        pb: null,
        pePct: percentile,
        pbPct: null,
        percentile,
        dividendYieldPct: null,
        roePct: null,
        missing: false,
        source: 'csindex',
        windowYears,
      })
    } catch {
      items.push({
        code: spec.code,
        name: spec.name,
        metric: 'pe',
        missing: true,
        source: 'csindex',
        windowYears,
      })
    }
    await new Promise((resolve) => setTimeout(resolve, 150))
  }

  const dates = items.map((item) => item.date).filter(Boolean).sort()
  return {
    key: CSI_TECH_GROUP.key,
    title: CSI_TECH_GROUP.title,
    short: CSI_TECH_GROUP.short,
    note: CSI_TECH_GROUP.note.replace('近 5 年', `近 ${windowYears} 年`),
    date: dates.length ? dates[dates.length - 1] : null,
    items,
  }
}

/**
 * 抓取并整理 24 个蛋卷指数 + 8 个中证科技主题指数。蛋卷抓取失败时抛错，由调用方保留旧数据。
 */
export async function fetchThermometer({ referenceDate, timeoutMs = 20000 } = {}) {
  const response = await fetch(THERMOMETER_API, {
    headers: { 'User-Agent': UA, Referer: 'https://danjuanfunds.com/' },
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) throw new Error(`danjuan HTTP ${response.status}`)
  const payload = await response.json()
  if (!payload || payload.result_code !== 0 || !payload.data || !Array.isArray(payload.data.items)) {
    throw new Error('danjuan 返回格式异常')
  }
  const byCode = new Map(
    payload.data.items
      .filter((item) => item && typeof item.index_code === 'string')
      .map((item) => [item.index_code, item]),
  )

  const groups = []
  const allItems = []
  for (const group of THERMOMETER_GROUPS) {
    const items = []
    for (const spec of group.items) {
      const raw = byCode.get(spec.code)
      if (!raw) {
        const missing = {
          code: spec.code,
          name: spec.name,
          metric: spec.metric,
          missing: true,
        }
        items.push(missing)
        allItems.push({ ...missing, group: group.key })
        continue
      }
      const pe = toNumber(raw.pe)
      const pb = toNumber(raw.pb)
      const pePct = pe !== null && pe > 0 ? percent(raw.pe_percentile) : null
      const pbPct = pb !== null && pb > 0 ? percent(raw.pb_percentile) : null
      const metric = spec.metric === 'pb' ? 'pb' : 'pe'
      const chosen = metric === 'pb' ? pbPct : pePct
      if (chosen === null) {
        const missing = {
          code: spec.code,
          name: spec.name,
          metric,
          missing: true,
        }
        items.push(missing)
        allItems.push({ ...missing, group: group.key })
        continue
      }
      const item = {
        code: spec.code,
        name: spec.name || String(raw.name || ''),
        metric,
        date: resolveDate(raw.date, referenceDate),
        pe: pe === null ? null : round2(pe),
        pb: pb === null ? null : round2(pb),
        pePct,
        pbPct,
        percentile: chosen,
        dividendYieldPct: percent(raw.yeild),
        roePct: percent(raw.roe),
        missing: false,
      }
      items.push(item)
      allItems.push({ ...item, group: group.key })
    }
    const dates = items.map((item) => item.date).filter(Boolean).sort()
    groups.push({
      key: group.key,
      title: group.title,
      short: group.short || group.title,
      date: dates.length ? dates[dates.length - 1] : null,
      items,
    })
  }

  let techGroup
  try {
    techGroup = await fetchCsiTechGroup({ referenceDate, windowYears: 5, timeoutMs })
  } catch {
    techGroup = missingCsiTechGroup(5)
  }
  groups.push(techGroup)
  for (const item of techGroup.items) allItems.push({ ...item, group: techGroup.key })

  const dates = allItems.map((item) => item.date).filter(Boolean).sort()
  return {
    updatedAt: new Date().toISOString(),
    asOf: dates.length ? dates[dates.length - 1] : null,
    referenceDate: referenceDate || null,
    source: '蛋卷基金（雪球）/ 中证指数',
    sourceUrl: THERMOMETER_API,
    rule: 'PE/PB 历史分位：<30% 机会区，30–70% 估值适中，>70% 偏高区',
    groups,
  }
}
