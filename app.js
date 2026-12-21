(() => {
  'use strict'

  const CACHE_KEY = 'daily-desk-dashboard-v1'
  const DISCOVERY_CACHE_KEY = 'daily-desk-discoveries-v1'
  const TAB_KEY = 'daily-desk-tab-v1'
  const THERMO_GROUP_KEY = 'daily-desk-thermo-group-v2'
  const QUOTE_INTERVAL_MS = 30 * 1000
  const DASHBOARD_INTERVAL_MS = 5 * 60 * 1000

  const CN_INDEXES = [
    { symbol: 'sh000001', name: '上证指数' },
    { symbol: 'sz399001', name: '深证成指' },
    { symbol: 'sz399006', name: '创业板指' },
    { symbol: 'sh000300', name: '沪深300' },
  ]
  const US_INDEXES = [
    { symbol: 'usINX', name: '标普500' },
    { symbol: 'usIXIC', name: '纳斯达克' },
    { symbol: 'usDJI', name: '道琼斯工业平均' },
    { symbol: 'usVIX', name: 'VIX 波动率指数' },
  ]
  const INDEX_SYMBOLS = [...CN_INDEXES, ...US_INDEXES].map((item) => item.symbol)

  const state = {
    dashboard: null,
    discoveries: { updatedAt: null, date: null, entries: [] },
    quotes: {},
    loadingDashboard: false,
    loadingQuotes: false,
    loadingDiscoveries: false,
    dashboardError: null,
    quotesError: null,
    discoveriesError: null,
    lastQuotesAt: null,
  }

  let activeTab = 'desk'
  try {
    const storedTab = localStorage.getItem(TAB_KEY)
    if (storedTab === 'desk' || storedTab === 'thermometer' || storedTab === 'dividend') {
      activeTab = storedTab
    }
  } catch {
    /* storage may be unavailable */
  }
  let thermoGroup = 0
  try {
    const storedGroup = Number(localStorage.getItem(THERMO_GROUP_KEY))
    if (Number.isInteger(storedGroup) && storedGroup >= 0) thermoGroup = storedGroup
  } catch {
    /* storage may be unavailable */
  }

  const content = document.getElementById('content')
  const updatedLabel = document.getElementById('updated')
  const refreshButton = document.getElementById('refresh')
  const tabs = [...document.querySelectorAll('#tabs .tab')]

  const escapeHtml = (value) =>
    String(value === null || value === undefined ? '' : value).replace(/[&<>"']/g, (character) => {
      const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
      return map[character]
    })

  const num = (value) => {
    if (value === null || value === undefined || value === '') return null
    const number = Number(value)
    return Number.isFinite(number) ? number : null
  }

  const formatNumber = (value, digits = 2) => {
    const number = num(value)
    if (number === null) return '—'
    return number.toLocaleString('zh-CN', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    })
  }

  const formatPercent = (value, digits = 2) => {
    const number = num(value)
    if (number === null) return '—'
    return `${number > 0 ? '+' : ''}${number.toFixed(digits)}%`
  }

  const formatPrice = (value, code) => {
    const number = num(value)
    if (number === null) return '—'
    return formatNumber(number, /^[15]/.test(String(code || '')) ? 3 : 2)
  }

  const trendClass = (value) => {
    const number = num(value)
    if (number === null || number === 0) return 'flat'
    return number > 0 ? 'up' : 'down'
  }

  const quoteSymbol = (code) => `${/^[56]/.test(String(code)) ? 'sh' : 'sz'}${code}`

  const quoteFor = (code) => state.quotes[quoteSymbol(code)] || null

  function normalizeTime(raw) {
    const text = String(raw || '').trim()
    if (/^\d{14}$/.test(text)) {
      return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)} ${text.slice(8, 10)}:${text.slice(10, 12)}`
    }
    if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(text)) return text.replace('T', ' ').slice(0, 16)
    return ''
  }

  function formatClock(date) {
    if (!date) return ''
    return date.toLocaleTimeString('zh-CN', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      timeZone: 'Asia/Shanghai',
    })
  }

  async function loadDashboard() {
    if (state.loadingDashboard) return
    state.loadingDashboard = true
    try {
      const response = await fetch(`./data/dashboard.json?t=${Date.now()}`, { cache: 'no-store' })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const data = await response.json()
      if (!data || !data.monitor) throw new Error('数据格式不正确')
      state.dashboard = data
      state.dashboardError = null
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify(data))
      } catch {
        /* storage may be unavailable */
      }
    } catch (error) {
      state.dashboardError = error && error.message ? error.message : '加载失败'
    } finally {
      state.loadingDashboard = false
      render()
    }
  }

  async function loadDiscoveries() {
    if (state.loadingDiscoveries) return
    state.loadingDiscoveries = true
    try {
      const response = await fetch(`./data/discoveries.json?t=${Date.now()}`, { cache: 'no-store' })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const data = await response.json()
      state.discoveries = {
        updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : null,
        date: typeof data.date === 'string' ? data.date : null,
        entries: Array.isArray(data.entries) ? data.entries : [],
      }
      state.discoveriesError = null
      try {
        localStorage.setItem(DISCOVERY_CACHE_KEY, JSON.stringify(state.discoveries))
      } catch {
        /* storage may be unavailable */
      }
    } catch (error) {
      state.discoveriesError = error && error.message ? error.message : '加载失败'
    } finally {
      state.loadingDiscoveries = false
      render()
    }
  }

  function collectQuoteSymbols() {
    const symbols = new Set(INDEX_SYMBOLS)
    const monitor = state.dashboard && state.dashboard.monitor ? state.dashboard.monitor : null
    if (monitor) {
      const groups = [
        monitor.focus && Array.isArray(monitor.focus.picks) ? monitor.focus.picks : [],
        monitor.breakout && Array.isArray(monitor.breakout.entries) ? monitor.breakout.entries : [],
        monitor.etf && Array.isArray(monitor.etf.entries) ? monitor.etf.entries : [],
        Array.isArray(monitor.holdings) ? monitor.holdings : [],
      ]
      for (const group of groups) {
        for (const entry of group) {
          if (entry && /^[01356]\d{5}$/.test(String(entry.code))) symbols.add(quoteSymbol(entry.code))
        }
      }
    }
    for (const entry of state.discoveries.entries || []) {
      if (entry && /^[01356]\d{5}$/.test(String(entry.code))) symbols.add(quoteSymbol(entry.code))
    }
    return [...symbols]
  }

  async function loadQuotes() {
    if (state.loadingQuotes) return
    state.loadingQuotes = true
    try {
      const symbols = collectQuoteSymbols()
      const response = await fetch(`https://qt.gtimg.cn/q=${symbols.join(',')}`, {
        cache: 'no-store',
        credentials: 'omit',
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const buffer = await response.arrayBuffer()
      let text
      try {
        text = new TextDecoder('gbk').decode(buffer)
      } catch {
        text = new TextDecoder().decode(buffer)
      }
      const parsed = {}
      const pattern = /v_([A-Za-z0-9_.$]+)="([^"]*)";?/g
      let match
      while ((match = pattern.exec(text)) !== null) {
        const fields = match[2].split('~')
        const price = num(fields[3])
        if (price === null) continue
        parsed[match[1]] = {
          name: fields[1] || '',
          price,
          change: num(fields[31]),
          changePct: num(fields[32]),
          time: normalizeTime(fields[30]),
        }
      }
      if (Object.keys(parsed).length === 0) throw new Error('行情数据为空')
      state.quotes = parsed
      state.quotesError = null
      state.lastQuotesAt = new Date()
    } catch (error) {
      state.quotesError = error && error.message ? error.message : '行情加载失败'
    } finally {
      state.loadingQuotes = false
      if (activeTab === 'desk') render()
      else header()
    }
  }

  async function refreshAll() {
    await Promise.allSettled([loadDashboard(), loadDiscoveries()])
    await loadQuotes()
  }

  function updateTabButtons() {
    for (const tab of tabs) {
      const selected = tab.dataset.tab === activeTab
      tab.classList.toggle('is-active', selected)
      tab.setAttribute('aria-selected', selected ? 'true' : 'false')
    }
  }

  function setActiveTab(tab) {
    activeTab = tab === 'thermometer' || tab === 'dividend' ? tab : 'desk'
    try {
      localStorage.setItem(TAB_KEY, activeTab)
    } catch {
      /* storage may be unavailable */
    }
    updateTabButtons()
    render()
    window.scrollTo({ top: 0, behavior: 'auto' })
  }

  function header() {
    if (activeTab === 'thermometer') {
      const thermo = state.dashboard && state.dashboard.thermometer
      updatedLabel.textContent =
        thermo && thermo.asOf
          ? `估值数据 ${thermo.asOf}`
          : state.dashboard
            ? '温度计数据暂无'
            : '正在载入…'
      return
    }
    if (activeTab === 'dividend') {
      const dividend = state.dashboard && state.dashboard.dividend
      updatedLabel.textContent =
        dividend && dividend.asOf
          ? `红利数据 ${dividend.asOf}`
          : state.dashboard
            ? '红利数据暂无'
            : '正在载入…'
      return
    }
    const parts = []
    if (state.lastQuotesAt) parts.push(`更新于 ${formatClock(state.lastQuotesAt)}`)
    const today =
      (state.dashboard && (state.dashboard.dataDate || state.dashboard.today)) || null
    if (today) parts.push(`数据日 ${today}`)
    updatedLabel.textContent = parts.length > 0 ? parts.join(' · ') : '正在载入…'
  }

  function switchBadge(switchInfo) {
    if (!switchInfo || switchInfo.available !== true) {
      return '<span class="badge">市场开关 未就绪</span>'
    }
    return `<span class="badge ${switchInfo.on ? 'on' : 'off'}">市场开关 ${switchInfo.on ? '开' : '关'}</span>`
  }

  function switchCaption(switchInfo) {
    if (!switchInfo || switchInfo.available !== true) return ''
    const close = formatNumber(switchInfo.close, 2)
    const ma = formatNumber(switchInfo.ma, 2)
    const period = switchInfo.maPeriod !== null && switchInfo.maPeriod !== undefined ? switchInfo.maPeriod : ''
    return `沪深300 ${close} / MA${period} ${ma}`
  }

  function indexCard(item) {
    const quote = state.quotes[item.symbol]
    const pct = quote ? quote.changePct : null
    return `<div class="index-card">
      <div class="name">${escapeHtml(item.name)}</div>
      <div class="value">${quote ? formatNumber(quote.price, 2) : '—'}</div>
      <div class="pct ${trendClass(pct)}">${quote ? formatPercent(pct) : '—'}</div>
      <div class="time">${quote && quote.time ? escapeHtml(quote.time.slice(5)) : ''}</div>
    </div>`
  }

  function indexSection() {
    const group = (label, items) =>
      `<div class="group-label">${label}</div><div class="index-grid">${items.map(indexCard).join('')}</div>`
    return `<section class="card">
      <div class="section-head"><h2>主要指数</h2></div>
      <div class="index-groups">${group('A 股', CN_INDEXES)}${group('美股', US_INDEXES)}</div>
    </section>`
  }

  const FOCUS_HINTS = {
    valuationLow: '估值低位',
    valuationHigh: '估值高位',
    peLowPbHigh: 'PE低、PB高（周期高位）',
    rise60: '60日涨幅大',
    nearHigh: '接近一年高点',
    extendedMa20: '偏离MA20较远',
  }

  function valuationPositionText(kind, value) {
    const number = num(value)
    if (number === null) return null
    if (number <= 50) {
      const lower = Math.max(0, Math.min(99, Math.round(100 - number)))
      return `${kind} 低于过去5年 ${lower}% 的交易日`
    }
    const higher = Math.min(99.9, Math.round(number * 10) / 10)
    const pctText = Number.isInteger(higher) ? String(higher) : higher.toFixed(1)
    return `${kind} 高于过去5年 ${pctText}% 的交易日`
  }

  function formatGrowth(value) {
    if (num(value) === null) return '—'
    return formatPercent(value, 1)
  }

  function focusTriggerText(trigger, context = {}) {
    if (!trigger || !trigger.status) return { status: '暂无触发数据', maLine: '', ruleLine: '' }
    let status = '暂无触发数据'
    if (trigger.status === 'triggered') {
      if (context.marketOn === false) status = '已触发（开关关闭）'
      else if (context.marketDropPause === true) status = '已触发（大跌暂停）'
      else status = trigger.breakoutPass ? '已触发（突破）' : trigger.pullbackPass ? '已触发（回踩）' : '已触发'
    } else if (trigger.status === 'waiting') {
      status = '未触发（趋势成立）'
    } else if (trigger.status === 'trend') {
      status = '未触发（趋势不成立）'
    } else if (trigger.status === 'momentum') {
      status = '未触发（60日动量弱）'
    } else if (trigger.status === 'insufficient') {
      status = '历史数据不足'
    } else if (trigger.status === 'noquote') {
      status = '无行情'
    }
    const maLine =
      num(trigger.ma20) !== null && num(trigger.ma60) !== null
        ? `MA20 ${formatNumber(trigger.ma20, 2)}，MA60 ${formatNumber(trigger.ma60, 2)}`
        : ''
    let ruleLine = ''
    if (
      num(trigger.ma20) !== null &&
      num(trigger.ma60) !== null &&
      num(trigger.pullbackLow) !== null &&
      num(trigger.pullbackHigh) !== null &&
      num(trigger.high20) !== null
    ) {
      const ma20 = num(trigger.ma20)
      const ma60 = num(trigger.ma60)
      const above = ma20 > ma60
      const relation = above ? 'MA20 大于 MA60' : ma20 < ma60 ? 'MA20 小于 MA60' : 'MA20 等于 MA60'
      const low = formatNumber(trigger.pullbackLow, 2)
      const high = formatNumber(trigger.pullbackHigh, 2)
      const breakout = formatNumber(trigger.high20, 2)
      const volume = formatNumber(trigger.breakoutVolumeThreshold, 1)
      const open = formatNumber(trigger.open, 2)
      if (above) {
        ruleLine = `买入触发：${relation}；趋势条件还要求现价高于 MA60、60日涨幅为正。回踩到 ${low} 至 ${high} 之间并且现价不低于当日开盘价 ${open}，或者突破 ${breakout} 并且成交量达到 20 日均量的 ${volume} 倍时触发。`
      } else {
        ruleLine = `买入触发：${relation}，趋势条件还不满足。还要等 MA20 站上 MA60，并且现价高于 MA60、60日涨幅为正；之后回踩到 ${low} 至 ${high} 之间并且现价不低于当日开盘价 ${open}，或者突破 ${breakout} 并且成交量达到 20 日均量的 ${volume} 倍时才会触发。`
      }
    }
    return { status, maLine, ruleLine }
  }

  function poolRow(entry, index, mode, context) {
    const code = String(entry.code || '')
    const quote = quoteFor(code)
    const price = quote ? quote.price : num(entry.close) !== null ? num(entry.close) : num(entry.price)
    const pct = quote ? quote.changePct : null
    const rank = num(entry.rank) !== null ? num(entry.rank) : index + 1
    const subParts = []
    if (mode === 'focus' && num(entry.composite) !== null) {
      subParts.push(`综合分 ${formatNumber(entry.composite, 1)}`)
    }
    if (mode === 'focus' && entry.addedDate) {
      subParts.push(`入池 ${entry.addedDate}`)
    }
    if (mode === 'breakout') {
      subParts.push(`起爆分 ${formatNumber(entry.score, 1)}`)
      if (entry.addedDate) subParts.push(`加入 ${entry.addedDate}`)
    }
    if (mode === 'etf') {
      subParts.push(`趋势分 ${formatNumber(entry.score, 1)}`)
      if (num(entry.ret20) !== null) subParts.push(`20日 ${formatPercent(entry.ret20, 1)}`)
      if (num(entry.ret60) !== null) subParts.push(`60日 ${formatPercent(entry.ret60, 1)}`)
    }
    const extraLines = []
    const tags = []
    if (mode === 'focus') {
      const valuation = entry.valuation5y
      const valParts = []
      const peText = valuationPositionText('PE', valuation ? valuation.pePct5y : null)
      const pbText = valuationPositionText('PB', valuation ? valuation.pbPct5y : null)
      if (peText) valParts.push(peText)
      if (pbText) valParts.push(pbText)
      const positionParts = []
      if (num(entry.fromHigh250Pct) !== null) {
        positionParts.push(`距一年高点 ${formatPercent(entry.fromHigh250Pct, 1)}`)
      }
      if (num(entry.change60Pct) !== null) {
        positionParts.push(`60日 ${formatPercent(entry.change60Pct, 1)}`)
      }
      const lineParts = []
      if (valParts.length > 0) lineParts.push(valParts.join(' · '))
      if (positionParts.length > 0) lineParts.push(positionParts.join(' · '))
      if (lineParts.length > 0) extraLines.push(lineParts.join(' · '))
      const triggerText = focusTriggerText(entry.trigger, context)
      if (triggerText.maLine) extraLines.push(triggerText.maLine)
      if (triggerText.ruleLine) extraLines.push(triggerText.ruleLine)
      tags.push({
        label: triggerText.status,
        className: `signal${entry.trigger && entry.trigger.status === 'triggered' ? ' ok' : ''}`,
      })
      if (Array.isArray(entry.hints)) {
        for (const hint of entry.hints) {
          if (!FOCUS_HINTS[hint]) continue
          const className =
            hint === 'valuationLow' ? 'tag good' : hint === 'valuationHigh' ? 'tag bad' : 'tag'
          tags.push({ label: FOCUS_HINTS[hint], className })
        }
      }
      if (entry.industry) tags.push({ label: `行业 ${entry.industry}`, className: 'tag' })
      const pePbParts = []
      if (num(entry.pe) !== null) pePbParts.push(`PE ${formatNumber(entry.pe, 1)}`)
      if (num(entry.pb) !== null) pePbParts.push(`PB ${formatNumber(entry.pb, 2)}`)
      if (pePbParts.length > 0) tags.push({ label: pePbParts.join(', '), className: 'tag' })
      if (num(entry.roe) !== null) tags.push({ label: `ROE ${formatNumber(entry.roe, 1)}%`, className: 'tag' })
      if (num(entry.revenueGrowth) !== null) {
        tags.push({ label: `营收 ${formatGrowth(entry.revenueGrowth)}`, className: 'tag' })
      }
      if (num(entry.profitGrowth) !== null) {
        tags.push({ label: `净利 ${formatGrowth(entry.profitGrowth)}`, className: 'tag' })
      }
      if (entry.trigger && num(entry.trigger.volumeMultiple) !== null) {
        tags.push({
          label: `成交量 ${formatNumber(entry.trigger.volumeMultiple, 2)}×20日均量`,
          className: 'tag',
        })
      }
    }
    const newTag = mode === 'focus' && entry.isNew ? '<span class="tag new">新进</span>' : ''
    const extraHtml = extraLines
      .map((line) => `<div class="row-sub wrap">${escapeHtml(line)}</div>`)
      .join('')
    const tagsHtml =
      tags.length > 0
        ? `<div class="row-tags">${tags
            .map((tag) => `<span class="${tag.className}">${escapeHtml(tag.label)}</span>`)
            .join('')}</div>`
        : ''
    return `<div class="row">
      <div class="rank${rank <= 3 ? ' top' : ''}">${rank}</div>
      <div class="row-main">
        <div class="row-name">${escapeHtml(entry.name || code)}<span class="row-native">${escapeHtml(code)}</span>${newTag}</div>
        <div class="row-sub">${subParts.map(escapeHtml).join(' · ')}</div>
        ${extraHtml}
        ${tagsHtml}
      </div>
      <div class="row-right">
        <div class="row-price">${formatPrice(price, code)}</div>
        <div class="row-pct ${trendClass(pct)}">${pct === null ? '—' : formatPercent(pct)}</div>
      </div>
    </div>`
  }

  function poolSection(options) {
    const entries = Array.isArray(options.entries) ? options.entries : []
    const rows = entries
      .map((entry, index) => poolRow(entry, index, options.mode, options.context))
      .join('')
    const meta = options.meta.filter(Boolean)
    return `<section class="card">
      <div class="section-head">
        <h2>${escapeHtml(options.title)}</h2>
        <span class="count">${entries.length} 只</span>
      </div>
      <p class="desc">${escapeHtml(options.desc)}</p>
      <div class="caption">${meta.map((item) => (item.startsWith('<span') ? item : `<span>${escapeHtml(item)}</span>`)).join('')}</div>
      ${rows ? `<div class="rows">${rows}</div>` : `<div class="empty">${escapeHtml(options.empty)}</div>`}
    </section>`
  }

  function holdingsSection(holdings) {
    const entries = Array.isArray(holdings) ? holdings : []
    const rows = entries
      .map((entry) => {
        const code = String(entry.code || '')
        const quote = quoteFor(code)
        const current = quote ? quote.price : num(entry.lastClose)
        const entryPrice = num(entry.entryPrice)
        const floatPct =
          current !== null && entryPrice !== null && entryPrice > 0 ? (current / entryPrice - 1) * 100 : null
        const signals = Array.isArray(entry.exitSignals) ? entry.exitSignals : []
        const signalHtml = signals.length
          ? signals.map((signal) => `<span class="signal">${escapeHtml(signal)}</span>`).join('')
          : '<span class="signal ok">暂无退出信号</span>'
        const notes = []
        if (entry.entryDate) notes.push(`买入 ${escapeHtml(entry.entryDate)}`)
        if (entry.lastReviewDate) notes.push(`最近复核 ${escapeHtml(entry.lastReviewDate)}`)
        if (entry.stale) notes.push('今日无行情或停牌')
        return `<div class="row">
          <div class="row-main">
            <div class="row-name">${escapeHtml(entry.name || code)}<span class="row-native">${escapeHtml(code)}</span></div>
            <div class="row-sub">买入价 ${formatPrice(entryPrice, code)}${notes.length ? ' · ' + notes.join(' · ') : ''}</div>
            <div class="row-tags">${signalHtml}</div>
          </div>
          <div class="row-right">
            <div class="row-price">${current === null ? '—' : formatPrice(current, code)}</div>
            <div class="row-pct ${trendClass(floatPct)}">${floatPct === null ? '—' : formatPercent(floatPct)}</div>
          </div>
        </div>`
      })
      .join('')
    return `<section class="card">
      <div class="section-head">
        <h2>持仓观察区</h2>
        <span class="count">${entries.length} 只</span>
      </div>
      <p class="desc">买入后由助手登记；每天收盘用价格类和负面消息规则提示，不自动清仓；起爆池的筛选复核不作用于持仓区。</p>
      ${rows ? `<div class="rows">${rows}</div>` : '<div class="empty">还没有持仓。买入后告诉我代码、日期和价格，我会登记。</div>'}
    </section>`
  }

  function discoverySection() {
    const allEntries = Array.isArray(state.discoveries.entries) ? state.discoveries.entries : []
    const entries = allEntries.filter(
      (entry) => !/^(30|68)\d{4}$/.test(String(entry.code || '').padStart(6, '0')),
    )
    const rows = entries
      .map((entry) => {
        const tags = Array.isArray(entry.tags) ? entry.tags.filter(Boolean) : []
        const tagHtml = tags.length
          ? `<div class="row-tags">${tags.map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join('')}</div>`
          : ''
        const reason = entry.reason ? `<p class="discovery-reason">${escapeHtml(entry.reason)}</p>` : ''
        return `<div class="discovery">
          <div class="discovery-head">
            <span class="discovery-name">${escapeHtml(entry.name || entry.code || '')}</span>
            <span class="discovery-code">${escapeHtml(entry.code || '')}</span>
          </div>
          ${tagHtml}${reason}
        </div>`
      })
      .join('')
    const caption = state.discoveries.updatedAt
      ? `更新时间 ${state.discoveries.updatedAt}`
      : state.discoveries.date
        ? `日期 ${state.discoveries.date}`
        : '每个交易日盘后更新'
    return `<section class="card">
      <div class="section-head">
        <h2>发现</h2>
        <span class="count">${entries.length} 条</span>
      </div>
      <p class="desc">每一条都是一只具体的股票或 ETF，写明代码、名称和推荐理由。股票只限沪深主板（不含创业板、科创板），ETF 可以。</p>
      <div class="caption"><span>${escapeHtml(caption)}</span></div>
      ${rows || '<div class="empty">暂时没有发现。</div>'}
    </section>`
  }

  function thermoZone(percentile) {
    const value = num(percentile)
    if (value === null) return { key: 'none', label: '暂无数据' }
    if (value < 30) return { key: 'low', label: '机会区' }
    if (value <= 70) return { key: 'mid', label: '估值适中' }
    return { key: 'high', label: '偏高区' }
  }

  function gaugeSvg(percentile) {
    const value = Math.max(0, Math.min(100, num(percentile) ?? 0))
    const zone = thermoZone(value)
    const cx = 110
    const cy = 112
    const r = 84
    const degree = Math.PI / 180
    const point = (radius, angle) => ({
      x: cx + radius * Math.cos(angle * degree),
      y: cy - radius * Math.sin(angle * degree),
    })
    const arc = (start, end) => {
      const from = point(r, start)
      const to = point(r, end)
      return `M ${from.x.toFixed(2)} ${from.y.toFixed(2)} A ${r} ${r} 0 0 1 ${to.x.toFixed(2)} ${to.y.toFixed(2)}`
    }
    const angle = 180 - value * 1.8
    const lineStart = point(48, angle)
    const lineEnd = point(72, angle)
    const tip = point(82, angle)
    const base = point(72, angle)
    const out = { x: Math.cos(angle * degree), y: -Math.sin(angle * degree) }
    const perpendicular = { x: -out.y * 5, y: out.x * 5 }
    const left = { x: base.x + perpendicular.x, y: base.y + perpendicular.y }
    const right = { x: base.x - perpendicular.x, y: base.y - perpendicular.y }
    return `<svg class="thermo-gauge" viewBox="0 0 220 140" role="img" aria-label="估值分位 ${value.toFixed(2)}%">
      <path d="${arc(178, 128)}" class="gauge-seg gauge-seg-low" />
      <path d="${arc(122, 58)}" class="gauge-seg gauge-seg-mid" />
      <path d="${arc(52, 2)}" class="gauge-seg gauge-seg-high" />
      <line x1="${lineStart.x.toFixed(2)}" y1="${lineStart.y.toFixed(2)}" x2="${lineEnd.x.toFixed(2)}" y2="${lineEnd.y.toFixed(2)}" class="gauge-needle" />
      <polygon points="${tip.x.toFixed(2)},${tip.y.toFixed(2)} ${left.x.toFixed(2)},${left.y.toFixed(2)} ${right.x.toFixed(2)},${right.y.toFixed(2)}" class="gauge-needle" />
      <text x="110" y="93" text-anchor="middle" class="gauge-value">${value.toFixed(2)}%</text>
      <text x="110" y="126" text-anchor="middle" class="gauge-status gauge-text-${zone.key}">${zone.label}</text>
    </svg>`
  }

  function thermoCard(item) {
    const name = escapeHtml(item.name || item.code || '')
    const metric = item.metric === 'pb' ? 'PB' : 'PE'
    const missing = item.missing === true || num(item.percentile) === null
    const zone = missing ? { key: 'none', label: '暂无数据' } : thermoZone(item.percentile)
    const peText = num(item.pe) !== null && num(item.pe) > 0 ? formatNumber(item.pe, 2) : '—'
    const pbText = num(item.pb) !== null && num(item.pb) > 0 ? formatNumber(item.pb, 2) : '—'
    const yieldText =
      num(item.dividendYieldPct) !== null ? `${formatNumber(item.dividendYieldPct, 2)}%` : '—'
    const metricParts = []
    if (item.metric === 'pb') {
      if (pbText !== '—') metricParts.push(`PB ${pbText}`)
      if (peText !== '—') metricParts.push(`PE ${peText}`)
    } else {
      if (peText !== '—') metricParts.push(`PE ${peText}`)
      if (pbText !== '—') metricParts.push(`PB ${pbText}`)
    }
    const footer = missing
      ? `<div class="thermo-card-foot"><span>—</span></div>`
      : `<div class="thermo-card-foot"><span>${escapeHtml(metricParts.join(' | '))}</span>${
          yieldText !== '—' ? `<span class="thermo-foot-yield">股息 ${escapeHtml(yieldText)}</span>` : ''
        }</div>`
    return `<article class="thermo-card">
      <div class="thermo-card-head">
        <span class="thermo-name">${name}</span>
        <span class="thermo-metric thermo-metric-${item.metric}">${metric}</span>
      </div>
      ${missing ? '<div class="thermo-missing">暂无数据</div>' : gaugeSvg(item.percentile)}
      ${footer}
    </article>`
  }

  function thermoOverviewCard(item) {
    const name = escapeHtml(item.name || item.code || '')
    const metric = item.metric === 'pb' ? 'PB' : 'PE'
    const missing = item.missing === true || num(item.percentile) === null
    const zone = missing ? { key: 'none', label: '暂无数据' } : thermoZone(item.percentile)
    const score = missing ? '—' : `${formatNumber(item.percentile, 1)}%`
    const source = item.source === 'csindex' ? '中证' : item.source === 'danjuan' ? '蛋卷' : '东财'
    const proxy = item.proxy ? ' *' : ''
    return `<article class="thermo-ov-card thermo-ov-${zone.key}" title="${escapeHtml(`${source} · ${metric}`)}">
      <div class="thermo-ov-head">
        <span class="thermo-ov-name">${name}${proxy}</span>
        <span class="thermo-ov-metric">${metric}</span>
      </div>
      <div class="thermo-ov-score">${score}</div>
      <div class="thermo-ov-zone">${zone.label}</div>
    </article>`
  }

  function thermoOverviewSections(group) {
    const sections =
      Array.isArray(group.sections) && group.sections.length > 0
        ? group.sections
        : [{ title: '', items: Array.isArray(group.items) ? group.items : [] }]
    return sections
      .map((section) => {
        const items = [...(section.items || [])].sort((left, right) => {
          const leftValue = left.missing === true || num(left.percentile) === null ? Infinity : num(left.percentile)
          const rightValue = right.missing === true || num(right.percentile) === null ? Infinity : num(right.percentile)
          return leftValue - rightValue
        })
        return `<div class="thermo-ov-section">
          <div class="thermo-ov-section-head">
            <h4>${escapeHtml(section.title || '')}</h4>
            <span>${items.length} 个</span>
          </div>
          <div class="thermo-ov-grid">${items.map((item) => thermoOverviewCard(item)).join('')}</div>
        </div>`
      })
      .join('')
  }

  function thermometerSection() {
    const thermo = state.dashboard && state.dashboard.thermometer
    if (!thermo || !Array.isArray(thermo.groups) || thermo.groups.length === 0) {
      return `<section class="card thermo-intro">
        <div class="thermo-kicker">每周估值温度计</div>
        <h2>估值温度计</h2>
        <p class="desc">估值温度计数据暂时不可用，稍后刷新。</p>
      </section>`
    }
    const groups = thermo.groups
    if (!Number.isInteger(thermoGroup) || thermoGroup < 0 || thermoGroup >= groups.length) {
      thermoGroup = 0
    }
    const allItems = []
    for (let groupIndex = 0; groupIndex < groups.length; groupIndex += 1) {
      for (const item of groups[groupIndex].items || []) {
        allItems.push({ ...item, groupIndex })
      }
    }
    const validItems = allItems.filter((item) => item.missing !== true && num(item.percentile) !== null)
    const summaryItems = validItems.filter((item) => groups[item.groupIndex].overview !== true)
    const zoneCounts = { low: 0, mid: 0, high: 0 }
    for (const item of summaryItems) {
      const zone = thermoZone(item.percentile)
      if (zoneCounts[zone.key] !== undefined) zoneCounts[zone.key] += 1
    }
    const lowItems = summaryItems
      .filter((item) => thermoZone(item.percentile).key === 'low')
      .sort((a, b) => num(a.percentile) - num(b.percentile))
    const overviewItemCount = validItems.filter((item) => groups[item.groupIndex].overview === true).length
    const detailItemCount = summaryItems.length
    const activeGroup = groups[thermoGroup]
    const groupCounts = { low: 0, mid: 0, high: 0 }
    for (const item of activeGroup.items || []) {
      if (item.missing === true || num(item.percentile) === null) continue
      const zone = thermoZone(item.percentile)
      if (groupCounts[zone.key] !== undefined) groupCounts[zone.key] += 1
    }
    const groupTabs = groups
      .map(
        (group, index) =>
          `<button type="button" class="thermo-group-tab${index === thermoGroup ? ' is-active' : ''}" data-thermo-group="${index}" aria-selected="${index === thermoGroup ? 'true' : 'false'}">${escapeHtml(group.short || group.title || '')}</button>`,
      )
      .join('')
    const lowChips = lowItems
      .slice(0, 12)
      .map(
        (item) =>
          `<span class="thermo-low-chip">${escapeHtml(item.name)} <b>${formatNumber(item.percentile, 2)}%</b></span>`,
      )
      .join('')
    const lowMore =
      lowItems.length > 12 ? `<span class="thermo-low-chip">… 共 ${lowItems.length} 个</span>` : ''
    const cards = (activeGroup.items || []).map((item) => thermoCard(item)).join('')
    const groupContent =
      activeGroup.overview === true
        ? thermoOverviewSections(activeGroup)
        : `<div class="thermo-grid">${cards}</div>`
    return `<div class="thermo-page">
      <section class="card thermo-intro">
        <div class="thermo-kicker">每周估值温度计</div>
        <h2>估值温度计</h2>
        <p class="desc">${detailItemCount} 个重点指数 + 全览 ${overviewItemCount} 个板块 · PE/PB 估值分位 · 来源：${escapeHtml(thermo.source || '蛋卷基金（雪球）/ 中证指数 / 东方财富')} · 数据截至 ${escapeHtml(thermo.asOf || '—')} 收盘</p>
        <div class="thermo-summary">
          <span class="thermo-zone thermo-zone-low">机会区 ${zoneCounts.low}</span>
          <span class="thermo-zone thermo-zone-mid">估值适中 ${zoneCounts.mid}</span>
          <span class="thermo-zone thermo-zone-high">偏高区 ${zoneCounts.high}</span>
        </div>
        ${lowItems.length > 0 ? `<div class="thermo-low-list"><span class="thermo-low-label">重点指数机会区</span>${lowChips}${lowMore}</div>` : ''}
        <p class="desc">分界线：&lt;30% 机会区 · 30–70% 估值适中 · &gt;70% 偏高区。</p>
      </section>
      <nav class="thermo-group-nav" aria-label="指数分组">${groupTabs}</nav>
      <section class="card thermo-group-card">
        <div class="thermo-group-head">
          <h3>${escapeHtml(activeGroup.title || activeGroup.short || '')}</h3>
          <span class="thermo-group-index">${thermoGroup + 1} / ${groups.length}</span>
        </div>
        <p class="desc">数据截至 ${escapeHtml(activeGroup.date || thermo.asOf || '—')} · 本页：机会区 ${groupCounts.low} · 估值适中 ${groupCounts.mid} · 偏高区 ${groupCounts.high}</p>
        ${activeGroup.note ? `<p class="desc thermo-group-note">${escapeHtml(activeGroup.note)}</p>` : ''}
        ${groupContent}
      </section>
      <p class="thermo-source">数据来源：蛋卷基金（雪球）/ 中证指数 / 东方财富 · 仅作数据整理，不构成投资建议。</p>
    </div>`
  }

  function dividendStatusLabel(status) {
    if (status === 'buy') return '可买入'
    if (status === 'near') return '接近'
    return '等待'
  }

  function dividendSection() {
    const data = state.dashboard && state.dashboard.dividend
    if (!data || !Array.isArray(data.items) || data.items.length === 0) {
      return `<section class="card div-intro">
        <div class="thermo-kicker">红利研究</div>
        <h2>红利观察池</h2>
        <p class="desc">红利数据暂时不可用，稍后刷新。</p>
      </section>`
    }
    const items = data.items
    const counts = { buy: 0, near: 0, wait: 0 }
    for (const item of items) {
      if (counts[item.status] !== undefined) counts[item.status] += 1
    }
    const tenYear = data.tenYearYield && num(data.tenYearYield.value) !== null
      ? formatNumber(data.tenYearYield.value, 2) + '%'
      : '—'
    const targetStable = data.targets && num(data.targets.stable) !== null
      ? formatNumber(data.targets.stable, 1) + '%'
      : '—'
    const targetRisk = data.targets && num(data.targets.risk) !== null
      ? formatNumber(data.targets.risk, 1) + '%'
      : '—'
    const renderRow = (item) => {
      const spread = num(item.yieldSpread)
      const spreadText =
        spread === null ? '—' : `${spread > 0 ? '+' : ''}${formatNumber(spread, 2)}pct`
      const tierLabel = item.riskLabel || (item.riskTier === 'stable' ? '稳健红利' : '周期·成长')
      const statusLabel = dividendStatusLabel(item.status)
      const tierClass = item.riskTier === 'stable' ? 'stable' : 'risk'
      return `<article class="div-row">
          <div class="div-rank">${escapeHtml(item.rank)}</div>
          <div class="div-main">
            <div class="div-head">
              <div class="div-name-wrap">
                <span class="div-name">${escapeHtml(item.name)}</span>
                <span class="div-code">${escapeHtml(item.code)}</span>
                <span class="div-tier ${tierClass}">${escapeHtml(tierLabel)}</span>
              </div>
              <span class="div-status-chip ${escapeHtml(item.status)}">${statusLabel}</span>
            </div>
            <div class="div-yield-line">
              <span class="div-yield">${formatNumber(item.currentYield, 2)}%</span>
              <span class="div-target">买入点 ${formatNumber(item.targetYield, 1)}%</span>
              <span class="div-buyprice">买入价上限 ${formatNumber(item.buyPrice, 2)}</span>
            </div>
            <div class="div-sub">现价 ${formatNumber(item.price, 2)} · ${escapeHtml(item.industry)} · 市值 ${formatNumber(item.marketCapYi, 0)}亿 · 比10年国债 ${spreadText}</div>
            <div class="div-quality">ROE ${formatNumber(item.roe, 1)}% · 分红率 ${formatNumber(item.payout, 1)}% · PE ${formatNumber(item.pe, 1)} · PB ${formatNumber(item.pb, 2)}</div>
          </div>
        </article>`
    }
    const rows = items.map(renderRow).join('')
    const coreDividend = Array.isArray(data.coreDividend) ? data.coreDividend : []
    const coreRows = coreDividend.map(renderRow).join('')
    return `<div class="div-page">
      <section class="card div-intro">
        <div class="thermo-kicker">红利研究</div>
        <h2>红利观察池</h2>
        <p class="desc">按当前股息率从高到低排名；买入目标 = 10年国债 + 风险补偿，10年国债每次更新时目标线一起重算。数据来自东方财富，截至 ${escapeHtml(data.asOf || '—')}。</p>
        <div class="div-targets">
          <span class="div-target-chip">10年国债 ${tenYear}</span>
          <span class="div-target-chip">稳健红利 ≥ ${targetStable}</span>
          <span class="div-target-chip">周期·成长 ≥ ${targetRisk}</span>
        </div>
        <div class="div-summary">
          <span class="div-status-chip buy">可买入 ${counts.buy}</span>
          <span class="div-status-chip near">接近 ${counts.near}</span>
          <span class="div-status-chip wait">等待 ${counts.wait}</span>
        </div>
        <p class="desc">${formatNumber(data.candidateCount, 0)} 只通过质量过滤，展示股息率前 ${items.length} 只；另有核心红利补充（大型银行 + 知名红利蓝筹，通过质量过滤但未进前20的自动纳入）。筛选：沪深主板、非ST、市值≥300亿、ROE≥6%、PE≤25、PB≤5、分红率25–90%、营收增速≥-20%、净利增速≥-30%。</p>
        <p class="desc">买点只看股息率，不看 PE/PB 历史分位；PE/PB 只用于筛选公司。当前股息率≥目标=可买入，差0.5个百分点内=接近，其余=等待。分红率≈当前股息率×动态PE；买入价上限假设分红不变。</p>
      </section>
      <div class="div-list">${rows}</div>
      ${coreDividend.length > 0 ? `<div class="div-bank-section">
        <div class="div-bank-head">
          <h3>核心红利补充</h3>
          <span>${coreDividend.length} 只 · 按股息率排序</span>
        </div>
        <p class="desc">大型银行（市值≥5000亿）和知名红利蓝筹（神华、长电、移动、海油、石油、陕煤、五粮液、平安、美的、格力等）通过质量过滤但因当前股息率未进前20的自动放在这里；知名蓝筹是关注名单，数据和状态仍实时重算。</p>
        <div class="div-list">${coreRows}</div>
      </div>` : ''}
      <p class="thermo-source">数据来源：东方财富；10年国债收益率来自东方财富。仅作数据整理，不构成投资建议。</p>
    </div>`
  }

  function banner(text) {
    return `<div class="banner">${escapeHtml(text)}</div>`
  }

  function render() {
    header()
    const dashboard = state.dashboard
    if (!dashboard || !dashboard.monitor) {
      content.innerHTML = `<div class="loading">${state.dashboardError ? '暂时无法读取投研数据，请稍后刷新。' : '正在载入…'}</div>`
      return
    }
    if (activeTab === 'thermometer') {
      content.innerHTML =
        (state.dashboardError ? banner('投研数据刷新失败，当前显示的是上一次缓存。') : '') +
        thermometerSection()
      return
    }
    if (activeTab === 'dividend') {
      content.innerHTML =
        (state.dashboardError ? banner('投研数据刷新失败，当前显示的是上一次缓存。') : '') +
        dividendSection()
      return
    }
    const monitor = dashboard.monitor
    const focus = monitor.focus && typeof monitor.focus === 'object' ? monitor.focus : {}
    const breakout = monitor.breakout && typeof monitor.breakout === 'object' ? monitor.breakout : {}
    const etf = monitor.etf && typeof monitor.etf === 'object' ? monitor.etf : {}
    const holdings = Array.isArray(monitor.holdings) ? monitor.holdings : []

    const banners = []
    if (state.dashboardError) banners.push('投研数据刷新失败，当前显示的是上一次缓存。')
    if (state.discoveriesError) banners.push('发现栏目刷新失败，当前显示的是上一次缓存。')
    if (state.quotesError) {
      banners.push(
        Object.keys(state.quotes).length > 0
          ? '实时行情暂时不可用，当前显示上一次行情。'
          : '实时行情暂时不可用。',
      )
    }
    if (Array.isArray(dashboard.warnings) && dashboard.warnings.includes('focus-update-failed')) {
      banners.push('优质股票池今日更新失败，名单可能还是之前的。')
    }
    if (Array.isArray(dashboard.warnings) && dashboard.warnings.includes('close-review-failed')) {
      banners.push('今日收盘复核未完成，股票池数据可能还是之前的。')
    }
    if (Array.isArray(dashboard.warnings) && dashboard.warnings.includes('dividend-update-failed')) {
      banners.push('红利数据今日更新失败，当前显示的是上一次数据。')
    }
    const focusPicks = Array.isArray(focus.picks) ? focus.picks : []
    const focusNewCount = focusPicks.filter((entry) => entry && entry.isNew === true).length
    const focusRemoved = Array.isArray(focus.removed) ? focus.removed : []
    const focusChangeText =
      `本次新进 ${focusNewCount}，剔除 ${focusRemoved.length}` +
      (focusRemoved.length > 0
        ? `：${focusRemoved.map((entry) => `${entry.name || entry.code}（${entry.code}）`).join('、')}`
        : '')

    content.innerHTML = [
      ...banners.map(banner),
      indexSection(),
      poolSection({
        title: '优质股票池',
        desc: '沪深主板原多因子筛选，最多 20 只，按综合分排序；只在沪深300站上 MA60 时发出买入提醒。页面显示买点条件、估值分位和距一年高点，仅作研究参考。',
        meta: [
          focus.tradeDate ? `最新选股日 ${focus.tradeDate}` : null,
          switchBadge(focus.marketSwitch),
          switchCaption(focus.marketSwitch),
          focus.marketDropPause ? '沪深300跌幅超2%，今日提醒暂停' : null,
          focusChangeText,
        ],
        mode: 'focus',
        entries: focusPicks,
        empty: '当前空池',
        context: {
          marketOn: Boolean(focus.marketSwitch && focus.marketSwitch.on === true),
          marketDropPause: focus.marketDropPause === true,
        },
      }),
      poolSection({
        title: '起爆观察池',
        desc: '底部反转结构仍在的可保留，再与当天完整通过入场筛选的新股按起爆分严格排序取前10；重大负面新闻或行业风险会剔除。',
        meta: [
          breakout.tradeDate ? `最新选股日 ${breakout.tradeDate}` : null,
          breakout.updatedAt ? `更新 ${breakout.updatedAt}` : null,
        ],
        mode: 'breakout',
        entries: breakout.entries,
        empty: '当前空池',
      }),
      poolSection({
        title: 'ETF 趋势池',
        desc: '场内 ETF 趋势轮动，每 10 个交易日复核，最多 20 只；沪深300站上 MA20 为市场开关。',
        meta: [
          etf.rebalanceDate ? `复核日 ${etf.rebalanceDate}` : null,
          switchBadge(etf.marketSwitch),
          etf.checkedDate ? `检查日 ${etf.checkedDate}` : null,
        ],
        mode: 'etf',
        entries: etf.entries,
        empty: '当前空池',
      }),
      holdingsSection(holdings),
      discoverySection(),
    ].join('')
  }

  function restoreCache() {
    try {
      const cachedDashboard = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null')
      if (cachedDashboard && cachedDashboard.monitor) state.dashboard = cachedDashboard
      const cachedDiscoveries = JSON.parse(localStorage.getItem(DISCOVERY_CACHE_KEY) || 'null')
      if (cachedDiscoveries && typeof cachedDiscoveries === 'object') {
        state.discoveries = {
          updatedAt: cachedDiscoveries.updatedAt || null,
          date: cachedDiscoveries.date || null,
          entries: Array.isArray(cachedDiscoveries.entries) ? cachedDiscoveries.entries : [],
        }
      }
    } catch {
      /* ignore broken cache */
    }
  }

  refreshButton.addEventListener('click', async () => {
    refreshButton.disabled = true
    refreshButton.textContent = '刷新中'
    try {
      await refreshAll()
    } finally {
      refreshButton.disabled = false
      refreshButton.textContent = '刷新'
    }
  })

  for (const tab of tabs) {
    tab.addEventListener('click', () => setActiveTab(tab.dataset.tab))
  }

  content.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null
    const button = target ? target.closest('[data-thermo-group]') : null
    if (!button) return
    const nextGroup = Number(button.dataset.thermoGroup)
    if (!Number.isInteger(nextGroup)) return
    thermoGroup = nextGroup
    try {
      localStorage.setItem(THERMO_GROUP_KEY, String(nextGroup))
    } catch {
      /* storage may be unavailable */
    }
    render()
  })

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refreshAll()
  })

  setInterval(() => {
    if (!document.hidden) loadQuotes()
  }, QUOTE_INTERVAL_MS)

  setInterval(() => {
    if (document.hidden) return
    loadDashboard()
    loadDiscoveries()
  }, DASHBOARD_INTERVAL_MS)

  restoreCache()
  updateTabButtons()
  render()
  refreshAll()
})()
