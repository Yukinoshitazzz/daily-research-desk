/**
 * 指数估值温度计数据。
 *
 * 数据源：蛋卷基金（雪球）指数估值列表，包含 PE/PB、历史分位、股息率。
 * 页面沿用用户参考帖的 24 个指数分组与指标选择：
 * - 宽基、红利、消费医疗科技等主要看 PE 分位；
 * - 金融、周期、白酒、医疗、新能源车看 PB 分位（避免盈利波动导致 PE 失真）。
 *
 * 每个指数只保留一个“温度”分位（0–100%）：<30% 机会区，30–70% 估值适中，>70% 偏高区。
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

/**
 * 抓取并整理 24 个指数。抓取失败时抛错，由调用方保留旧数据。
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

  const dates = allItems.map((item) => item.date).filter(Boolean).sort()
  return {
    updatedAt: new Date().toISOString(),
    asOf: dates.length ? dates[dates.length - 1] : null,
    referenceDate: referenceDate || null,
    source: '蛋卷基金（雪球）',
    sourceUrl: THERMOMETER_API,
    rule: 'PE/PB 历史分位：<30% 机会区，30–70% 估值适中，>70% 偏高区',
    groups,
  }
}
