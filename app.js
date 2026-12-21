(() => {
  'use strict'

  const CACHE_KEY = 'daily-desk-dashboard-v1'
  const DISCOVERY_CACHE_KEY = 'daily-desk-discoveries-v1'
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

  const content = document.getElementById('content')
  const updatedLabel = document.getElementById('updated')
  const refreshButton = document.getElementById('refresh')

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
      render()
    }
  }

  async function refreshAll() {
    await Promise.allSettled([loadDashboard(), loadDiscoveries()])
    await loadQuotes()
  }

  function header() {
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
  render()
  refreshAll()
})()
