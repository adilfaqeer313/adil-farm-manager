/* ================================================================
   VILLICUS LIVESTOCK UI
   Screens: group list -> group (overview / animals / records / close-out)
   All reads and writes go through LIVESTOCK_CORE; this file only draws
   and collects input. Needs: S, save, uid, esc, toast, fmtRs, fmtDate,
   afmCurrencyLabel, closeGenericModal, recordAuditTrail (from app.js).
   ================================================================ */
const LIVESTOCK_UI = (() => {
  'use strict';
  const C = LIVESTOCK_CORE;
  C.setIdGenerator(() => uid());
  let view = { groupId: null, tab: 'overview', list: 'active', recFilter: '' };

  const $ = id => document.getElementById(id);
  const cur = () => afmCurrencyLabel();
  const money = n => (n == null ? '–' : fmtRs(n));
  const today = () => C.todayISO();
  const num = (n, d) => (n == null || Number.isNaN(n) ? '–' : Number(n).toFixed(d == null ? 1 : d).replace(/\.0+$/, ''));
  const E = s => esc(String(s == null ? '' : s));
  const FEED_PRICE_ITEMS = [
    { id: 'input.livestock.feed.concentrate', label: 'Concentrate feed' },
    { id: 'input.livestock.feed.green_fodder', label: 'Green fodder' },
    { id: 'input.livestock.feed.silage', label: 'Silage' },
    { id: 'input.livestock.feed.roughage', label: 'Roughage / straw' },
    { id: 'input.livestock.feed', label: 'Other feed ingredient' }
  ];
  const OUTPUT_PRICE_KEYS = { calf: 'output.domain.calf-fattening', goat: 'output.domain.goat-farming', sheep: 'output.domain.sheep-farming' };
  const PURCHASE_PRICE_KEYS = { calf: 'input.livestock.purchase.calf', goat: 'input.livestock.purchase.goat', sheep: 'input.livestock.purchase.sheep' };

  function fmtAge(days) {
    if (days == null) return 'age unknown';
    if (days < 60) return `${days} day${days === 1 ? '' : 's'}`;
    if (days < 730) return `${Math.round(days / 30.4)} months`;
    return `${(days / 365).toFixed(1).replace(/\.0$/, '')} years`;
  }
  function openModal(title, html) {
    $('generic-modal-title').textContent = title;
    $('generic-modal-body').innerHTML = html;
    $('generic-modal').classList.remove('hidden');
  }
  const closeModal = () => closeGenericModal();
  function showErr(errors) {
    const el = $('ls-err'); if (!el) { toast(errors[0]); return; }
    el.innerHTML = errors.map(e => `<div>• ${E(e)}</div>`).join('');
    el.style.display = 'block';
    if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
  }
  const errBox = () => '<div id="ls-err" class="ls-err" role="alert" style="display:none"></div>';
  function persist() { save(); }
  function partnerShareInputs(prefix, shares) {
    const partners = Array.isArray(S.partners) ? S.partners : [];
    if (!partners.length) return `<div class="fg"><div class="ls-muted">Ownership: you 100% (owner-only default). Add a partner in Master Data first if this group is shared.</div></div>`;
    const current = Array.isArray(shares) ? shares : [];
    return `<div class="fg"><div class="fl">Group ownership · optional partner shares</div><div class="ls-muted" style="margin-bottom:6px">Enter each partner's percent. Leave blank for owner-only. Partner shares may total up to 100%; you retain the remainder. New money entries save the current split; earlier entries keep the split they already have. Shares do not create a cash settlement.</div>${partners.map(partner => {
      const row = current.find(item => String(item.partnerId) === String(partner.id));
      return `<label class="frow" style="align-items:center"><span  class="u-flex-1">${E(partner.name)}</span><input class="fi" style="max-width:125px" id="${prefix}-share-${E(partner.id)}" type="number" min="0" max="100" step="0.01" inputmode="decimal" placeholder="%" value="${row ? E(row.pct) : ''}"></label>`;
    }).join('')}</div>`;
  }
  function readPartnerShares(prefix) {
    return (Array.isArray(S.partners) ? S.partners : []).map(partner => ({ partnerId: String(partner.id), pct: $(`${prefix}-share-${partner.id}`)?.value })).filter(row => row.pct !== '' && row.pct != null && Number(row.pct) > 0).map(row => ({ partnerId: row.partnerId, pct: Number(row.pct) }));
  }

  // ----------------------------------------------------------- list page
  function renderPage() {
    C.ensure(S);
    if (view.groupId && !C.getGroup(S, view.groupId)) view.groupId = null;
    render();
  }
  function render() {
    const root = $('ls-root'); if (!root) return;
    root.innerHTML = view.groupId ? groupView(C.getGroup(S, view.groupId)) : listView();
  }
  function chips(phases) {
    return phases.map(p => p.kind === 'arrival'
      ? `<span class="ls-chip warn">${E(p.name)} · day ${p.day} of ${p.of}</span>`
      : `<span class="ls-chip">${E(p.name)}${p.ageDays != null ? ' · ' + fmtAge(p.ageDays) : ''}</span>`).join('');
  }
  function alertsHtml(list) {
    if (!list.length) return '';
    return `<div class="ls-alerts">${list.slice(0, 8).map(a => `<div class="ls-alert ${a.level}"><b>${a.groupName ? E(a.groupName) + ': ' : ''}</b>${E(a.text)}</div>`).join('')}</div>`;
  }
  function herdLine(g) {
    if (g.mode !== 'individual') return '';
    const cls = C.CLASSES[g.classId]; let lact = 0, preg = 0;
    C.activeAnimals(S, g.id).forEach(a => {
      const r = C.reproStatus(S, a.id, today()); if (!r) return;
      if (r.lactation && r.lactation.state === 'lactating') lact++;
      if (r.pregnancy && r.pregnancy.status !== 'open') preg++;
    });
    const bits = [];
    if (cls.milk && lact) bits.push(`${lact} milking`);
    if (cls.repro && preg) bits.push(`${preg} pregnant / bred`);
    return bits.join(' · ');
  }
  function keyKpi(g) {
    const k = C.groupKPIs(S, g.id), cls = C.CLASSES[g.classId];
    if (cls.eggs && k.eggs && k.eggs.layRatePct != null) return `Lay rate ${num(k.eggs.layRatePct)}%`;
    if (cls.milk && k.milk && k.milk.avgLitresPerAnimalDay != null) return `${num(k.milk.avgLitresPerAnimalDay)} L per animal per day`;
    if (k.adg) return `Growth ${Math.round(k.adg.kgPerDay * 1000)} g/day`;
    return '';
  }
  function groupCard(g) {
    const cls = C.CLASSES[g.classId], p = C.groupPnL(S, g.id);
    const phases = g.mode === 'individual' ? [] : C.phasesFor(S, g.id, null, today());
    const resultTxt = p.resultBasis == null
      ? `<span class="ls-muted">Cost so far ${money(p.totalCost)}</span>`
      : `<span class="${p.resultBasis >= 0 ? 'ls-pos' : 'ls-neg'}">${p.resultBasis >= 0 ? 'Result +' : 'Result '}${money(p.resultBasis)}</span>`;
    return `<button class="ls-gcard" onclick="LIVESTOCK_UI.openGroup(${jsq(g.id)})">
      <div class="ls-gtop"><span class="ls-emoji">${cls.emoji}</span>
        <div class="ls-gmain"><div class="ls-gname">${E(g.name)}</div>
          <div class="ls-gsub">${E(cls.name)} · ${E(C.MODES[g.mode].name)}</div></div>
        <div class="ls-gcount"><b>${p.count}</b><small>head</small></div></div>
      ${phases.length ? `<div class="ls-chips">${chips(phases)}</div>` : ''}
      ${herdLine(g) ? `<div class="ls-gline">${E(herdLine(g))}</div>` : ''}
      <div class="ls-gfoot"><span>${E(keyKpi(g))}</span>${resultTxt}</div></button>`;
  }
  function listView() {
    const ls = C.ensure(S), f = C.farmSummary(S, today());
    const list = ls.groups.filter(g => view.list === 'closed' ? g.status === 'closed' : g.status === 'active');
    const cards = list.sort((a, b) => b.openedOn.localeCompare(a.openedOn)).map(groupCard).join('');
    const empty = view.list === 'closed' ? 'No closed groups yet.' : `<div class="ls-empty"><div class="ls-big">🐐🐄🐔</div>
      <p><b>Start with a group.</b> A group is one batch, herd or flock that you buy, feed and sell together.</p>
      <p class="ls-muted">Milking cows and breeding does can be tracked animal by animal inside a group. Poultry and fattening batches are tracked by head count.</p></div>`;
    return `<div class="ph ls-page-head"><div class="ls-heading"><div class="pt">Livestock</div><div class="erp-subtitle">Groups, animal care and farm results</div></div>
        <button class="ls-add" onclick="LIVESTOCK_UI.openGroupForm()">＋ Group</button></div>
      <div class="stat-row ls-summary"><div class="stat-card ls-summary-card"><div class="stat-label">On the farm</div><div class="stat-val">${f.head} head</div><div class="stat-sub">${f.activeGroups} active group${f.activeGroups === 1 ? '' : 's'}</div></div>
        <div class="stat-card ls-summary-card"><div class="stat-label">Spent so far</div><div class="stat-val">${money(f.totalCost)}</div><div class="stat-sub">active groups, all costs</div></div></div>
      <div class="ls-wrap">${alertsHtml(C.farmAlerts(S, today()))}
        <div class="ls-tabs"><button class="section-tab ${view.list === 'active' ? 'active' : ''}" onclick="LIVESTOCK_UI.setList('active')">Active</button>
          <button class="section-tab ${view.list === 'closed' ? 'active' : ''}" onclick="LIVESTOCK_UI.setList('closed')">Closed</button></div>
        ${cards || empty}</div>`;
  }

  // ---------------------------------------------------------- group page
  function kpiTile(label, value, sub) {
    return `<div class="ls-kpi"><div class="ls-kv">${value}</div><div class="ls-kl">${E(label)}</div>${sub ? `<div class="ls-ks">${E(sub)}</div>` : ''}</div>`;
  }
  function groupView(g) {
    const cls = C.CLASSES[g.classId], active = g.status === 'active';
    const tabs = [['overview', 'Overview']]; if (g.mode === 'individual') tabs.push(['animals', 'Animals']);
    tabs.push(['records', 'Records'], ['closeout', 'Close-out']);
    if (!tabs.some(t => t[0] === view.tab)) view.tab = 'overview';
    const body = view.tab === 'overview' ? overviewTab(g) : view.tab === 'animals' ? animalsTab(g) : view.tab === 'records' ? recordsTab(g) : closeoutTab(g);
    return `<div class="ph ls-page-head ls-detail-head"><div class="ls-detail-heading"><button class="ls-back" onclick="LIVESTOCK_UI.back()" aria-label="Back to groups">‹</button>
        <div class="ls-heading"><div class="pt">${cls.emoji} ${E(g.name)}</div><div class="erp-subtitle">${E(cls.name)} · ${E(g.species)} · ${E(C.MODES[g.mode].name)}${active ? '' : ' · closed ' + fmtDate(g.closedOn)}</div></div></div>
        <button class="ls-add ghost" onclick="LIVESTOCK_UI.openGroupEdit(${jsq(g.id)})">Edit</button></div>
      <div class="ls-wrap"><div class="ls-tabs">${tabs.map(t => `<button class="section-tab ${view.tab === t[0] ? 'active' : ''}" onclick="LIVESTOCK_UI.setTab(${jsq(t[0])})">${t[1]}</button>`).join('')}</div>${body}</div>`;
  }
  function quickTypes(g) {
    const cls = C.CLASSES[g.classId];
    const available = C.allowedTypes(g).filter(t => t !== 'transfer' && t !== 'note');
    const preferred = cls.milk ? ['milk', 'feed', 'health', 'weigh', 'sale']
      : cls.eggs ? ['eggs', 'feed', 'health', 'weigh', 'sale']
        : ['feed', 'weigh', 'health', 'sale', 'arrival'];
    return preferred.filter(t => available.includes(t)).slice(0, g.mode === 'individual' ? 2 : 3);
  }
  function quickActions(g) {
    if (g.status !== 'active') return '';
    const visible = quickTypes(g);
    const btns = [];
    if (g.mode === 'individual') btns.push(`<button class="ls-act primary" onclick="LIVESTOCK_UI.openAnimalForm(${jsq(g.id)})"><span>＋</span><b>Add animal</b></button>`);
    visible.forEach(t => {
      const spec = C.EVENT_TYPES[t];
      const fn = t === 'sale' && g.mode === 'individual' ? `LIVESTOCK_UI.openBulkSale('${g.id}')` : `LIVESTOCK_UI.openEvent('${g.id}','${t}')`;
      btns.push(`<button class="ls-act" onclick="${fn}"><span>${spec.icon}</span><b>${E(t === 'sale' && g.mode === 'individual' ? 'Sell animals' : spec.label)}</b></button>`);
    });
    btns.push(`<button class="ls-act ls-more" onclick="LIVESTOCK_UI.openEventMenu(${jsq(g.id)})"><span>•••</span><b>More records</b></button>`);
    return `<section class="ls-action-section" aria-label="Common livestock actions"><div class="ls-action-head"><b>Quick records</b><span>Common entries</span></div><div class="ls-acts">${btns.join('')}</div></section>`;
  }
  function openEventMenu(groupId) {
    const g = C.getGroup(S, groupId); if (!g || g.status !== 'active') return;
    const visible = quickTypes(g);
    const items = C.allowedTypes(g).filter(t => t !== 'transfer' && t !== 'note' && !visible.includes(t));
    const options = items.map(t => {
      const spec = C.EVENT_TYPES[t];
      const fn = t === 'sale' && g.mode === 'individual' ? `LIVESTOCK_UI.openBulkSale('${g.id}')` : `LIVESTOCK_UI.openEvent('${g.id}','${t}')`;
      return `<button class="ls-menu-option" onclick="${fn}"><span>${spec.icon}</span><b>${E(spec.label)}</b><i>›</i></button>`;
    });
    options.push(`<button class="ls-menu-option" onclick="LIVESTOCK_UI.openEvent(${jsq(g.id)},'note')"><span>📝</span><b>Note</b><i>›</i></button>`);
    openModal('More livestock records', `<p class="ls-menu-intro">Choose a record to add to <b>${E(g.name)}</b>.</p><div class="ls-event-menu">${options.join('')}</div>`);
  }
  function guidanceCard(g) {
    if (g.status !== 'active' || C.countOn(S, g.id, today()) <= 0) return '';
    const LI = typeof LIVESTOCK_INTELLIGENCE !== 'undefined' ? LIVESTOCK_INTELLIGENCE : null;
    if (!LI) return '';
    const data = typeof FARM_KB !== 'undefined' ? FARM_KB.DATA : null;
    const planned = LI.buildTasks(S, g.id, today(), data);
    const fresh = LI.newTasks(S, g.id, today(), data);
    const next = planned.filter(t => t.dueDate >= today()).slice(0, 3);
    const preview = next.length ? `<ul style="margin:7px 0 0;padding-left:18px;color:var(--g6);font-size:12px;line-height:1.5">${next.map(t => `<li><b>${E(fmtDate(t.dueDate))}:</b> ${E(t.title)}</li>`).join('')}</ul>` : '';
    const status = fresh.length
      ? `${fresh.length} source-linked reminder${fresh.length === 1 ? '' : 's'} can be added from the records and stage data in your knowledge base.`
      : planned.length ? 'All currently eligible reminders are already in Tasks.' : 'Record an arrival, birth, or confirmed pregnancy to unlock event-based guidance. Weekly checks start automatically for active groups.';
    return `<div class="card" style="border-left:3px solid var(--gm)"><div class="st" style="margin-bottom:4px">Care reminders</div><div class="ls-muted">${E(status)}</div>${preview}
      <button class="btn-s" style="margin-top:9px" onclick="LIVESTOCK_UI.generateGuidance(${jsq(g.id)})">${fresh.length ? `📋 Add ${fresh.length} dated reminder${fresh.length === 1 ? '' : 's'} to Tasks` : 'Open livestock tasks'}</button></div>`;
  }
  function weatherCard(g) {
    const advisor = globalThis.FARM_ADVISOR || (typeof FARM_ADVISOR !== 'undefined' ? FARM_ADVISOR : null);
    if (g.status !== 'active' || C.countOn(S, g.id, today()) <= 0 || typeof advisor?.weatherSnapshot !== 'function') return '';
    const wx = advisor.weatherSnapshot(); if (!wx?.ok) return '';
    const recentBirth = C.groupEvents(S, g.id, today()).some(e => e.type === 'birth' && C.diffDays(e.date, today()) >= 0 && C.diffDays(e.date, today()) <= 21);
    const risks = LIVESTOCK_INTELLIGENCE.weatherRisks(g, wx, recentBirth);
    if (!risks.length) return '';
    const notes = [];
    if (risks.some(r => r.type === 'dairy-thi')) {
      const thi = risks.find(r => r.type === 'dairy-thi').value;
      notes.push(`<div><b>Current cow heat screen: THI ${num(thi, 1)}.</b> Penn State cites THI 68 for productive US dairy cows; this is not locally calibrated and misses sun, shade, airflow and individual condition. Check calm-animal breathing, shade and clean water; start with handling time and existing airflow before considering new equipment.</div>`);
    }
    if (risks.some(r => r.type === 'high-heat-forecast')) notes.push(`<div><b>High air temperature forecast:</b> next-three-day maximum near ${num(wx.maxNext3, 0)}°C. Check reliable clean water, usable shade and air movement; handle in cooler hours. Watch breathing/panting, saliva, feed intake and milk trend. Heat signs matter especially for buffalo; this app does not apply a cow THI cutoff to buffalo.</div>`);
    if (risks.some(r => r.type === 'cold-newborn-check')) notes.push(`<div><b>Cold-night check for recent births:</b> the forecast reaches ${num(wx.minNext3, 0)}°C. The app’s 4°C frost flag is a weather cue, not an animal comfort threshold. Check each newborn is dry, sheltered from drafts, alert and suckling; contact a veterinarian for a weak or cold animal.</div>`);
    if (risks.some(r => r.type === 'wet-housing-check')) notes.push(`<div><b>Rain and housing check:</b> ${num(wx.rainNext3, 1)} mm is forecast over three days. Check bedding, drainage, mud and standing water; dry and clean what you can before buying equipment. This forecast does not diagnose parasites or infection.</div>`);
    const sources = FARM_KB.getSources(['journal-dairy-science-thi-formula', 'penn-state-dairy-heat-stress-2025', 'nddb-buffalo-heat-comfort']);
    const sourceLinks = sources.map(src => src.url ? `<a href="${E(src.url)}" target="_blank" rel="noopener"  class="u-info-text">${E(src.title || src.id)}</a>` : E(src.title || src.id)).join(' · ');
    return `<div class="card" style="border-left:3px solid var(--am)"><div class="st" style="margin-bottom:6px">Weather checks · current forecast</div><div class="ls-muted" style="display:grid;gap:7px">${notes.join('')}${sourceLinks ? `<div  class="u-text-sm">Evidence: ${sourceLinks}</div>` : ''}<div  class="u-text-sm">Forecast is a prompt to inspect animals and housing; it is not a diagnosis or treatment instruction.</div></div></div>`;
  }
  function salePlanningCard(g) {
    const key = { calf: 'output.domain.calf-fattening', goat: 'output.domain.goat-farming', sheep: 'output.domain.sheep-farming' }[g.classId];
    if (!key || g.status !== 'active' || C.countOn(S, g.id, today()) <= 0 || typeof MARKET_INTEL === 'undefined') return '';
    const quote = MARKET_INTEL.getKnowledgeQuote(key);
    let latest = null, currentKg = null, weightAge = null;
    if (g.mode === 'individual') {
      const readings = C.activeAnimals(S, g.id).map(animal => {
        const points = C.animalWeightSeries(S, animal.id, today());
        return points.length ? points[points.length - 1] : null;
      });
      if (readings.length && readings.every(Boolean)) {
        const ages = readings.map(row => C.diffDays(row.date, today()));
        weightAge = Math.max(...ages);
        latest = { date: readings.map(row => row.date).sort()[0], kg: readings.reduce((sum, row) => sum + row.kg, 0) / readings.length };
      }
    } else {
      const series = C.groupWeightSeries(S, g.id, today());
      latest = series.length ? series[series.length - 1] : null;
      weightAge = latest ? C.diffDays(latest.date, today()) : null;
    }
    currentKg = latest && weightAge <= 30 ? latest.kg : null;
    const days = g.targetSaleDate ? C.diffDays(today(), g.targetSaleDate) : null;
    const metrics = C.groupKPIs(S, g.id, today());
    const plan = g.targetWeightKg && g.targetSaleDate ? LIVESTOCK_INTELLIGENCE.weightTargetPlan({
      currentKg, targetKg: g.targetWeightKg, days, observedAdg: metrics.adg?.kgPerDay, quote,
    }) : null;
    const quoteText = quote?.status === 'current'
      ? `${money(quote.price)} ${quote.unit || 'local unit'} · entered ${fmtDate(quote.date)}`
      : quote?.status === 'stale'
        ? `Last quote is ${quote.ageDays == null ? 'undated' : `${quote.ageDays} days old`}; it is not used in this estimate.`
        : quote?.status === 'currency_mismatch'
          ? 'Saved quote uses another currency and is not used.'
          : 'No current quote is entered for this market yet.';
    let targetText = '';
    if (g.targetWeightKg && g.targetSaleDate) {
      if (days <= 0) targetText = 'The target date has passed. Update the target date and record a current weight.';
      else if (!plan.ok) targetText = latest && weightAge > 30 ? `The latest group weight is ${weightAge} days old. Reweigh the same sample before using this target.` : 'Record a measured group weight within the last 30 days to calculate the pace needed for this target.';
      else {
        const pace = plan.requiredAdg < 0 ? 'Target weight is below the latest measured average; verify the entry.' : `Required average gain: ${num(plan.requiredAdg, 3)} kg/head/day for ${plan.days} days from the latest ${num(plan.currentKg, 1)} kg group sample.`;
        const observed = plan.observedAdg == null ? '' : ` Recent measured-period gain: ${num(plan.observedAdg, 3)} kg/day${plan.paceMet ? ' (at or above the requested pace in that period)' : ' (below the requested pace in that period)'}.`;
        const gross = plan.grossAtTarget == null ? '' : ` At the current per-kg quote, target-weight gross is about ${money(plan.grossAtTarget)} per head before future feed, transport, commission, shrink, health costs or mortality.`;
        targetText = `${pace}${observed}${gross} This is a scenario, not a weight or profit promise.`;
      }
    } else if (g.targetWeightKg || g.targetSaleDate) targetText = 'Set both a target date and target weight to calculate the required gain pace.';
    return `<div class="card" style="border-left:3px solid var(--bl)"><div class="st u-mb-5" >Local sale quote · ${E(g.classId === 'calf' ? 'calf / liveweight' : g.classId === 'goat' ? 'goat' : 'sheep')}</div><div class="ls-muted">${E(quoteText)}</div>${targetText ? `<div class="ls-muted u-mt-7" >${E(targetText)}</div>` : ''}<button class="ls-link u-mt-7"  onclick="MARKET_INTEL.openKnowledgePrice(${jsq(key)})">Open this quote in Market Prices</button><div class="ls-muted" style="font-size:12px;margin-top:6px">Only a fresh quote explicitly entered per kg is used for the target gross estimate. Price changes are made in Market Prices. Keep weigh sample, grade and buyer deductions comparable.</div></div>`;
  }
  function recentGroupWeight(g) {
    let latest = null, age = null;
    if (g.mode === 'individual') {
      const points = C.activeAnimals(S, g.id).map(animal => C.animalWeightSeries(S, animal.id, today()).slice(-1)[0] || null);
      if (points.length && points.every(Boolean)) { age = Math.max(...points.map(row => C.diffDays(row.date, today()))); latest = { kg: points.reduce((sum, row) => sum + row.kg, 0) / points.length, date: points.map(row => row.date).sort()[0] }; }
    } else {
      latest = C.groupWeightSeries(S, g.id, today()).slice(-1)[0] || null;
      age = latest ? C.diffDays(latest.date, today()) : null;
    }
    return { kg: latest && age <= 30 ? latest.kg : null, date: latest?.date || null, age };
  }
  function currentFeedQuotes() {
    const out = {};
    if (typeof MARKET_INTEL !== 'undefined') FEED_PRICE_ITEMS.forEach(item => { out[item.id] = MARKET_INTEL.getKnowledgeQuote(item.id); });
    return out;
  }
  function quoteDescription(quote) {
    if (!quote) return 'Not entered';
    if (quote.status === 'current') return `${money(quote.price)} ${quote.unit || ''}${quote.date ? ` · ${fmtDate(quote.date)}` : ''}`;
    if (quote.status === 'stale') return 'Stale quote; update in Market Prices';
    if (quote.status === 'currency_mismatch') return 'Different currency; update the Market Price';
    return 'No current quote in Market Prices';
  }
  function livestockFinanceCard(g) {
    const saleKey = OUTPUT_PRICE_KEYS[g.classId];
    if (!saleKey || g.status !== 'active') return '';
    const plan = g.financialPlan, count = C.countOn(S, g.id, today()), measured = recentGroupWeight(g), metrics = C.groupKPIs(S, g.id, today());
    const purchaseKey = PURCHASE_PRICE_KEYS[g.classId];
    const saleQuote = typeof MARKET_INTEL !== 'undefined' ? MARKET_INTEL.getKnowledgeQuote(saleKey) : null,
      purchaseQuote = typeof MARKET_INTEL !== 'undefined' ? MARKET_INTEL.getKnowledgeQuote(purchaseKey) : null, feedQuotes = currentFeedQuotes();
    const feedItems = (plan?.feedItems || FEED_PRICE_ITEMS.map(item => ({ priceKeyId: item.id, kgPerHeadDay: null, priceOverridePerKg: null })));
    let buy = null, keep = null;
    if (plan) {
      buy = LIVESTOCK_INTELLIGENCE.buildBuyBudgetPlan({ ...plan, entryWeightKg: plan.entryWeightKg || measured.kg, observedAdg: metrics.adg?.kgPerDay, feedItems, feedQuotes, saleQuote, purchaseQuote, asOf: today() });
      if (count > 0) keep = LIVESTOCK_INTELLIGENCE.sellVsKeep({ ...plan, days: plan.holdDays, heads: count, currentWeightKg: measured.kg, observedAdg: metrics.adg?.kgPerDay, feedItems, feedQuotes, saleQuote });
    }
    const buyHtml = !buy ? `<div class="ls-muted">Set a target weight and date, head count, expected daily gain, and actual feed quantities to calculate a reverse buy date and budget.</div>` : !buy.ok
      ? `<div class="ls-alert info">Buy plan needs: ${E(buy.errors.join(' '))}</div>`
      : `<div class="ls-plan-result"><b>Reverse plan:</b> buy by ${fmtDate(buy.buyDate)} · ${buy.days} feeding days to ${fmtDate(buy.targetDate)} at ${num(buy.adg, 3)} kg gain/head/day.<br>${buy.purchaseBudget == null ? 'Purchase budget unavailable until purchase price/head is entered.' : `Purchase budget: ${money(buy.purchaseBudget)}.`} ${buy.feedBudget == null ? 'Feed budget unavailable until every used feed has a current Market Price or plan-only override.' : `Feed budget: ${money(buy.feedBudget)} (${money(buy.feedDailyCostPerHead)} per head/day).`} ${buy.totalBudget == null ? '' : `Planned purchase, feed and other running costs: ${money(buy.totalBudget)}.`}${buy.grossAtTarget == null ? '' : ` Target gross: ${money(buy.grossAtTarget)}; scenario net after listed costs: ${buy.netScenario == null ? 'incomplete' : money(buy.netScenario)}.`}${buy.breakEvenPricePerKg == null ? '' : ` Break-even target price: ${money(buy.breakEvenPricePerKg)}/kg.`}${buy.missing.length ? `<div class="ls-muted u-mt-4" >Still needed: ${E(buy.missing.join('; '))}.</div>` : ''}</div>`;
    const keepHtml = count <= 0 ? `<div class="ls-muted">Record animals and a recent group weight to compare selling now with holding.</div>` : !keep || !keep.ok
      ? `<div class="ls-muted">Sell-or-keep not calculated: ${E((keep?.errors || ['record a current sample weight and complete feed plan']).join('; '))}.</div>`
      : `<div class="ls-plan-result">Sell now net scenario: ${money(keep.sellNowNet)} · keep ${keep.days} days net scenario: ${money(keep.keepNet)} · difference: <b>${keep.incremental >= 0 ? '+' : '−'}${money(Math.abs(keep.incremental))}</b>. ${keep.scenario === 'keep_scenario_higher' ? 'Under these inputs, keeping is the higher scenario.' : keep.scenario === 'sell_scenario_higher' ? 'Under these inputs, selling now is the higher scenario.' : 'The scenarios are approximately even.'}<div class="ls-muted u-mt-4" >${keep.futurePriceAssumesCurrent ? 'Future price assumes today’s quote holds.' : 'Future price uses your plan-only override.'} This is a scenario comparison, not a command to sell or keep.</div></div>`;
    const feedQuotesHtml = FEED_PRICE_ITEMS.map(item => `<div class="ls-muted" style="display:flex;justify-content:space-between;gap:8px;padding:4px 0;border-top:1px solid var(--g1)"><span>${E(item.label)} · ${E(quoteDescription(feedQuotes[item.id]))}</span><button class="ls-link" onclick="MARKET_INTEL.openKnowledgePrice(${jsq(item.id)})">Market Price</button></div>`).join('');
    return `<div class="card" style="border-left:3px solid var(--gn)"><div class="st" style="margin-bottom:6px">Buy, feed budget and sell-or-keep planner</div><div class="ls-muted">For calf, goat and sheep liveweight groups. Purchase, feed and sale quotes are fetched from Market Prices; clearly labeled overrides affect only this scenario. Feed quantities are farmer-entered as-fed kg/head/day; this tool does not prescribe a ration.</div><div class="ls-muted u-mt-7" >Purchase price quote · ${E(quoteDescription(purchaseQuote))} <button class="ls-link" onclick="MARKET_INTEL.openKnowledgePrice(${jsq(purchaseKey)})">Market Price</button></div><div  class="u-mt-8">${buyHtml}</div><div  class="u-mt-8">${keepHtml}</div><div class="ls-muted u-mt-7" ><b>Feed price keys</b> · local quotes per kg as-fed</div>${feedQuotesHtml}<button class="btn-p u-mt-8"  onclick="LIVESTOCK_UI.openFinancePlan(${jsq(g.id)})">${plan ? 'Edit assumptions and feed plan' : 'Set up buy and feed plan'}</button><button class="ls-link" style="margin:8px" onclick="MARKET_INTEL.openKnowledgePrice(${jsq(saleKey)})">Open liveweight sale quote in Market Prices</button><div class="ls-muted" style="font-size:12px;margin-top:5px">A blank optional loss estimate models 0% loss; it is not a mortality prediction. Blank optional daily and sale costs are excluded. Sell-or-keep excludes sunk purchase cost, financing, price volatility, and health or grade changes. Missing feed prices never count as zero.</div></div>`;
  }
  function overviewTab(g) {
    const cls = C.CLASSES[g.classId], p = C.groupPnL(S, g.id), k = C.groupKPIs(S, g.id), active = g.status === 'active';
    const phases = g.mode === 'individual' ? [] : C.phasesFor(S, g.id, null, today());
    const tiles = [kpiTile('Head now', p.count, `of ${k.entered} that entered`)];
    if (k.mortalityPct != null) tiles.push(kpiTile('Deaths / losses', `${k.deaths} (${num(k.mortalityPct)}%)`));
    if (k.adg) tiles.push(kpiTile('Daily growth', `${Math.round(k.adg.kgPerDay * 1000)} g`, k.adg.points ? `from ${k.adg.points} weighings` : `${k.adg.animals} animals`));
    if (k.fcr) tiles.push(kpiTile('Feed per kg gain', `${num(k.fcr, 2)} kg`, 'as-fed, approximate'));
    if (k.feedCostPerKgGain) tiles.push(kpiTile('Feed cost per kg gain', money(k.feedCostPerKgGain)));
    if (k.milk) {
      tiles.push(kpiTile('Milk recorded', `${num(k.milk.litres)} L`, `${k.milk.records} records`));
      if (k.milk.avgLitresPerAnimalDay != null) tiles.push(kpiTile('Per animal per day', `${num(k.milk.avgLitresPerAnimalDay)} L`));
      if (k.milk.runningCostPerLitre) tiles.push(kpiTile('Running cost per litre', money(k.milk.runningCostPerLitre)));
    }
    if (k.eggs) {
      tiles.push(kpiTile('Eggs recorded', k.eggs.total, `${k.eggs.broken} broken`));
      if (k.eggs.layRatePct != null) tiles.push(kpiTile('Lay rate', `${num(k.eggs.layRatePct)}%`, 'on recorded days'));
      if (k.eggs.runningCostPerEgg) tiles.push(kpiTile('Cost per egg', money(k.eggs.runningCostPerEgg)));
    }
    const rows = [], costRows = [['purchase', 'Purchase'], ['feed', 'Feed'], ['health', 'Health'], ['labour', 'Labour'], ['transport', 'Transport'], ['shelter', 'Shelter / bedding'], ['utilities', 'Water / electricity'], ['other', 'Other costs'], ['transferIn', 'Moved in (internal)']];
    const revRows = [['animals', 'Animal sales'], ['milk', 'Milk'], ['eggs', 'Eggs'], ['manure', 'Manure'], ['otherProducts', 'Other products'], ['transferOut', 'Moved out (internal)']];
    costRows.forEach(([key, label]) => { if (p.costs[key]) rows.push(`<tr><td>${label}</td><td class="r neg">− ${money(p.costs[key])}</td></tr>`); });
    revRows.forEach(([key, label]) => { if (p.revenue[key]) rows.push(`<tr><td>${label}</td><td class="r pos">+ ${money(p.revenue[key])}</td></tr>`); });
    const stockLine = p.count > 0 && active
      ? (p.stock.known
        ? `<tr><td>Remaining ${p.count} head, estimated at ${money(p.stock.perHead)} each${p.stock.date ? ' (' + fmtDate(p.stock.date) + ')' : ''}</td><td class="r pos">+ ${money(p.stock.value)}</td></tr>`
        : `<tr><td class="ls-muted">Remaining ${p.count} head are not valued yet</td><td class="r"><button class="ls-link" onclick="LIVESTOCK_UI.openStockValue(${jsq(g.id)})">Set value</button></td></tr>`)
      : '';
    const result = p.resultBasis == null ? '' : `<tr class="tot"><td>${p.stock.known && p.count > 0 ? 'Result including estimated stock' : 'Result'}</td><td class="r ${p.resultBasis >= 0 ? 'pos' : 'neg'}">${p.resultBasis >= 0 ? '+ ' : '− '}${money(Math.abs(p.resultBasis))}</td></tr>`;
    const warn = p.missingCostRecords ? `<div class="ls-alert info">${p.missingCostRecords} feed or health record${p.missingCostRecords === 1 ? ' has' : 's have'} no cost, so the costs above are understated.</div>` : '';
    const be = p.breakEvenPerHead != null && p.count > 0
      ? `<div class="ls-be"><b>Break-even:</b> each of the ${p.count} remaining head must sell for at least <b>${money(Math.max(0, p.breakEvenPerHead))}</b>${p.breakEvenPerKg ? ` (about ${money(Math.max(0, p.breakEvenPerKg))} per kg at the last weight)` : ''} for this group to cover its costs.</div>` : '';
    const split = p.allocations?.realized;
    const signed = amount => `${amount >= 0 ? '+' : '−'} ${money(Math.abs(amount))}`;
    const allocationHtml = split ? `<div class="ls-be u-mt-8" ><b>Economic ownership allocation · realized entries</b><div style="display:grid;gap:3px;margin-top:5px"><div>You: ${signed(split.owner)}</div>${split.partners.map(row => `<div>${E(row.name)}: ${signed(row.amount)}</div>`).join('')}</div><div class="ls-muted u-mt-5" >Groups default to owner-only. Each financial event keeps the ownership split active when it was entered; older unsplit events stay owner-only. This is accounting attribution, not a payment or settlement.</div></div>` : '';
    const target = (g.targetSaleDate || g.targetWeightKg) ? `<div class="ls-muted u-mt-6" >Target: ${g.targetSaleDate ? 'sell by ' + fmtDate(g.targetSaleDate) : ''}${g.targetSaleDate && g.targetWeightKg ? ' · ' : ''}${g.targetWeightKg ? 'at ' + g.targetWeightKg + ' kg' : ''}</div>` : '';
    const first = !C.groupEvents(S, g.id).length ? `<div class="ls-alert info">${g.mode === 'individual' ? 'Add your first animals to start tracking this group.' : 'Record the arrival of your animals to start tracking this group.'}</div>` : '';
    return `${first}${quickActions(g)}${alertsHtml(C.groupAlerts(S, g.id, today()))}${weatherCard(g)}${guidanceCard(g)}${salePlanningCard(g)}${livestockFinanceCard(g)}
      <div class="card"><div class="ls-chips">${chips(phases)}</div>${g.mode === 'individual' ? `<div class="ls-gline">${E(herdLine(g))}</div>` : ''}
        <div class="ls-kpis">${tiles.join('')}</div>${target}${g.notes ? `<div class="ls-note">${E(g.notes)}</div>` : ''}</div>
      <div class="card"><div class="st u-mb-8" >Profit and loss</div>${warn}
        <table class="ls-tbl">${rows.join('') || '<tr><td class="ls-muted">No money recorded yet.</td><td></td></tr>'}${stockLine}${result}</table>${be}${allocationHtml}
        <div class="ls-muted u-mt-6" >Livestock books stay separate from crop books. Optional ownership shares are assigned per livestock group.</div></div>`;
  }

  function animalLine(a) {
    const r = C.reproStatus(S, a.id, today()), bits = [];
    if (a.status === 'active') {
      if (r && r.lactation) bits.push(r.lactation.state === 'lactating' ? `Milking · day ${r.lactation.dim}` : `Dry ${r.lactation.days} d`);
      if (r && r.pregnancy) bits.push(r.pregnancy.status === 'open' ? 'Not pregnant' : `${r.pregnancy.status === 'confirmed' ? 'Pregnant' : 'Bred'} · day ${r.pregnancy.daysPregnant}${r.pregnancy.expectedDueStart ? ` · expected ${fmtDate(r.pregnancy.expectedDueStart)}–${fmtDate(r.pregnancy.expectedDueEnd)}` : ''}`);
    } else bits.push(`${E(a.exitType)} ${fmtDate(a.exitDate)}`);
    return bits.join(' · ');
  }
  function animalsTab(g) {
    const animals = C.groupAnimals(S, g.id).slice().sort((x, y) => (x.status === y.status ? 0 : x.status === 'active' ? -1 : 1) || x.tag.localeCompare(y.tag, undefined, { numeric: true }));
    const rows = animals.map(a => {
      const w = C.animalWeightSeries(S, a.id, today()), last = w.length ? w[w.length - 1] : null;
      return `<button class="ls-arow${a.status !== 'active' ? ' gone' : ''}" onclick="LIVESTOCK_UI.openAnimal(${jsq(a.id)})">
        <div class="ls-asex">${a.sex === 'F' ? '♀' : a.sex === 'M' ? '♂' : '·'}</div>
        <div class="ls-amain"><div class="ls-aname">${E(a.tag)}${a.breed ? ' <span class="ls-muted">' + E(a.breed) + '</span>' : ''}</div>
          <div class="ls-gsub">${fmtAge(C.animalAgeDays(a, a.exitDate || today()))}${a.birthDateEstimated ? ' (estimated)' : ''}${animalLine(a) ? ' · ' + animalLine(a) : ''}</div></div>
        <div class="ls-aw">${last ? num(last.kg) + ' kg' : ''}</div></button>`;
    }).join('');
    return `${g.status === 'active' ? quickActions(g) : ''}${rows || '<div class="ls-empty"><p>No animals yet. Tap “Add animal”.</p></div>'}`;
  }
  function recordsTab(g) {
    const evs = C.groupEvents(S, g.id).slice().reverse().filter(e => !view.recFilter || e.type === view.recFilter || (view.recFilter === 'transfer' && e.pairId));
    const typeSet = [...new Set(C.groupEvents(S, g.id).map(e => e.pairId ? 'transfer' : e.type))];
    const opts = `<option value="">All records</option>` + typeSet.map(t => `<option value="${t}" ${view.recFilter === t ? 'selected' : ''}>${E(t === 'transfer' ? 'Moves' : C.EVENT_TYPES[t].label)}</option>`).join('');
    const rows = evs.slice(0, 300).map(e => {
      const d = C.describeEvent(S, e), amt = d.amount == null ? (d.flow ? '<span class="ls-muted">no amount</span>' : '') : `<span class="${d.flow === 'revenue' ? 'ls-pos' : 'ls-neg'}">${d.flow === 'revenue' ? '+' : '−'} ${money(d.amount)}</span>`;
      return `<div class="ls-rec"><div class="ls-ricon">${d.icon}</div><div class="ls-rmain"><div class="ls-rtxt"><b>${E(d.label)}</b> ${E(d.text)}</div><div class="ls-gsub">${fmtDate(e.date)}${e.note && e.type !== 'note' ? ' · ' + E(e.note) : ''}</div></div>
        <div class="ls-ramt">${amt}${g.status === 'active' ? `<div><button class="ls-link" onclick="LIVESTOCK_UI.openEvent(${jsq(g.id)},${jsq(e.type)},null,${jsq(e.id)})">Edit</button> <button class="ls-link danger" onclick="LIVESTOCK_UI.removeEvent(${jsq(e.id)})">Delete</button></div>` : ''}</div></div>`;
    }).join('');
    return `${typeSet.length ? `<div class="fg"><select class="fi" aria-label="Filter records" onchange="LIVESTOCK_UI.setFilter(this.value)">${opts}</select></div>` : ''}${rows || '<div class="ls-empty"><p>No records yet.</p></div>'}${evs.length > 300 ? '<div class="ls-muted">Showing the latest 300 records.</div>' : ''}`;
  }
  function closeoutTab(g) {
    const p = C.groupPnL(S, g.id), active = g.status === 'active';
    const sellFn = g.mode === 'individual' ? `LIVESTOCK_UI.openBulkSale('${g.id}')` : `LIVESTOCK_UI.openEvent('${g.id}','sale')`;
    let h = `<div class="card"><div class="st">Remaining in this group</div><div class="ls-big" style="margin:6px 0">${p.count} head</div>`;
    if (active && p.count > 0) h += `<p class="ls-muted">Record what happened to each animal. When none are left you can close the group and keep its final result.</p>
      <div class="ls-acts"><button class="ls-act primary" onclick="${sellFn}"><span>💰</span>Record sale</button>
      <button class="ls-act" onclick="LIVESTOCK_UI.openEvent(${jsq(g.id)},'mortality')"><span>✝️</span>Death / loss</button></div>`;
    if (active && p.count === 0) h += `<button class="btn-p" onclick="LIVESTOCK_UI.closeThis(${jsq(g.id)})">Close group</button>`;
    if (!active) h += `<p class="ls-muted">Closed on ${fmtDate(g.closedOn)}. Records are locked.</p><button class="btn-s" onclick="LIVESTOCK_UI.reopen(${jsq(g.id)})">Reopen group</button>`;
    h += '</div>';
    if (p.count === 0 || !active) {
      const days = p.days, perHead = p.headDays ? p.net / (p.headDays / 30.4) : null;
      h += `<div class="card"><div class="st u-mb-8" >Final result</div><table class="ls-tbl">
        <tr><td>Total costs</td><td class="r neg">− ${money(p.totalCost)}</td></tr><tr><td>Total received</td><td class="r pos">+ ${money(p.totalRevenue)}</td></tr>
        <tr class="tot"><td>Result</td><td class="r ${p.net >= 0 ? 'pos' : 'neg'}">${p.net >= 0 ? '+ ' : '− '}${money(Math.abs(p.net))}</td></tr>
        <tr><td class="ls-muted">Open for ${days} days</td><td class="r ls-muted">${perHead != null ? money(perHead) + ' per head per month' : ''}</td></tr></table></div>`;
    }
    if (active && C.groupEvents(S, g.id).length === 0) h += `<button class="btn-s u-danger"  onclick="LIVESTOCK_UI.deleteThis(${jsq(g.id)})">Delete this empty group</button>`;
    return h;
  }

  // -------------------------------------------------------------- forms
  function selectHtml(id, opts, val, blank) {
    return `<select class="fi" id="${id}">${blank != null ? `<option value="">${E(blank)}</option>` : ''}${opts.map(o => { const v = Array.isArray(o) ? o[0] : o, l = Array.isArray(o) ? o[1] : o; return `<option value="${E(v)}" ${String(val) === String(v) ? 'selected' : ''}>${E(l)}</option>`; }).join('')}</select>`;
  }
  const FEMALE_ONLY = new Set(['breed', 'pregcheck', 'dryoff', 'birth']);
  function fieldHtml(f, g, type, val, presetAnimal) {
    const id = 'ls-f-' + f.k, label = f.l + (f.money ? ` (${cur()})` : '');
    let inp;
    if (f.t === 'animal') {
      let animals = C.activeAnimals(S, g.id); if (FEMALE_ONLY.has(type)) animals = animals.filter(a => a.sex === 'F');
      const sel = val || presetAnimal || '';
      inp = selectHtml(id, animals.map(a => [a.id, `${a.tag} ${a.sex === 'F' ? '♀' : a.sex === 'M' ? '♂' : ''}`]), sel, f.req ? 'Choose…' : '— none —');
    } else if (f.t === 'select') inp = selectHtml(id, f.opts.map(o => [o, type === 'cost' ? (C.COST_CAT_LABEL[o] || o) : type === 'productsale' ? (C.PRODUCT_LABEL[o] || o) : o]), val, f.req ? 'Choose…' : '— optional —');
    else if (f.t === 'date') inp = `<input class="fi" id="${id}" type="date" value="${E(val || '')}">`;
    else if (f.t === 'age') inp = `<div class="frow"><input class="fi" id="ls-f-age" type="number" inputmode="decimal" min="0" step="any" placeholder="e.g. 8" value="${val == null || val === '' ? '' : E(val)}"><select class="fi" id="ls-f-ageu">${['months', 'days', 'weeks', 'years'].map(u => `<option value="${u}" ${val != null && val !== '' && u === 'days' ? 'selected' : ''}>${u}</option>`).join('')}</select></div>`;
    else if (f.t === 'int' || f.t === 'num') inp = `<input class="fi" id="${id}" type="number" inputmode="${f.t === 'int' ? 'numeric' : 'decimal'}" ${f.min != null ? `min="${f.min}"` : ''} step="${f.t === 'int' ? 1 : 'any'}" value="${E(val == null ? '' : val)}">`;
    else inp = `<input class="fi" id="${id}" type="text" maxlength="${f.max || 300}" value="${E(val || '')}">`;
    return `<div class="fg"><label class="fl" for="${id}">${E(label)}${f.req ? ' *' : ''}</label>${inp}</div>`;
  }
  function openEvent(groupId, type, animalId, editId) {
    const g = C.getGroup(S, groupId); if (!g) return;
    const spec = C.EVENT_TYPES[type], ev = editId ? C.getEvent(S, editId) : null;
    if (editId && !ev) return;
    if (!editId && g.status !== 'active') { toast('This group is closed. Reopen it first.'); return; }
    const structural = ev && (ev.type === 'transferin' || ev.type === 'transferout' || (ev.animalId && ev.type === 'arrival') || (ev.type === 'birth' && (ev.offspringIds || []).length));
    let fields = type === 'transferin' || type === 'transferout' ? [{ k: 'amount', l: 'Transfer value', t: 'num', min: 0, money: true }, { k: 'note', l: 'Note', t: 'text' }] : C.fieldsFor(type, g);
    if (structural) fields = fields.filter(f => f.k === 'note' || f.k === 'amount');
    if (structural && !fields.some(f => f.k === 'amount') && spec.flow) fields.unshift({ k: 'amount', l: 'Amount', t: 'num', min: 0, money: true });
    const html = (structural ? '<div class="ls-alert info">This record created or moved an animal, so only its note and amount can be changed. To fix anything else, delete it and add it again.</div>' : '')
      + (type === 'purchasecheck' ? '<div class="ls-alert info">Check claims in person: weigh or use a repeatable tape method, inspect teeth/age clues, gait, breathing, dung and condition. Watch consecutive milkings when buying a milker. A pregnancy claim needs an independent veterinary check. Keep uncertain arrivals separate under a local vet plan; this form does not prescribe medicines.</div>' : '')
      + errBox()
      + (structural ? '' : `<div class="fg"><label class="fl" for="ls-date">Date</label><input class="fi" id="ls-date" type="date" max="${today()}" value="${E(ev ? ev.date : today())}"></div>`)
      + fields.map(f => fieldHtml(f, g, type, ev ? (f.k === 'amount' || f.k === 'note' ? ev[f.k] : ev[f.k]) : '', animalId)).join('')
      + (spec.flow === 'revenue' && type === 'sale' ? '<div class="ls-muted u-mb-8" >Enter the total received for all animals in this sale.</div>' : '')
      + `<button class="btn-p" onclick="LIVESTOCK_UI.saveEvent(${jsq(g.id)},${jsq(type)},${editId ? jsq(editId) : 'null'},${structural ? 'true' : 'false'})">${editId ? 'Save changes' : 'Save record'}</button>`;
    openModal(`${spec.icon} ${editId ? 'Edit' : ''} ${spec.label}`.replace('  ', ' '), html);
  }
  function saveEvent(groupId, type, editId, structural) {
    const g = C.getGroup(S, groupId); if (!g) return;
    let res;
    if (structural) {
      const patch = {}; ['note', 'amount'].forEach(k => { const el = $('ls-f-' + k); if (el) patch[k] = el.value; });
      res = C.updateEvent(S, editId, patch);
    } else {
      const payload = { type, groupId: g.id, date: $('ls-date').value };
      C.fieldsFor(type, g).forEach(f => {
        if (f.t === 'age') { const v = $('ls-f-age').value; payload.ageDays = v === '' ? null : C.ageToDays(v, $('ls-f-ageu').value); return; }
        const el = $('ls-f-' + f.k); payload[f.k] = el ? el.value : '';
      });
      res = editId ? C.updateEvent(S, editId, payload) : C.addEvent(S, payload);
    }
    if (!res.ok) return showErr(res.errors);
    persist(); closeModal(); render();
    toast(editId ? 'Record updated' : (res.created && res.created.length ? `Saved. ${res.created.length} animal${res.created.length === 1 ? '' : 's'} added to the group.` : 'Record saved'));
  }
  function removeEvent(id) {
    const ev = C.getEvent(S, id); if (!ev) return;
    const d = C.describeEvent(S, ev);
    if (!confirm(`Delete this record?\n${d.label} ${d.text}\n${fmtDate(ev.date)}`)) return;
    const before = JSON.parse(JSON.stringify(ev)), res = C.deleteEvent(S, id);
    if (!res.ok) { toast(res.errors[0]); return; }
    recordAuditTrail('livestock-record', id, 'delete', before, null);
    persist(); render(); toast('Record deleted');
  }

  function openAnimalForm(groupId) {
    const g = C.getGroup(S, groupId); if (!g || g.status !== 'active') return;
    const prefix = { goat: 'G', sheep: 'S', calf: 'C', dairy: 'D', poultry: 'P' }[g.classId] || 'A';
    openModal('＋ Add animal', errBox()
      + `<div class="fg"><label class="fl" for="ls-a-tag">Tag or name *</label><input class="fi" id="ls-a-tag" value="${E(C.suggestTag(S, prefix))}" maxlength="30"></div>`
      + `<div class="frow"><div class="fg"><label class="fl" for="ls-a-sex">Sex *</label>${selectHtml('ls-a-sex', [['F', 'Female'], ['M', 'Male']], '', 'Choose…')}</div>
          <div class="fg"><label class="fl" for="ls-a-breed">Breed</label><input class="fi" id="ls-a-breed" maxlength="60"></div></div>`
      + `<div class="fg"><label class="fl" for="ls-a-type">How did it come to you?</label>${selectHtml('ls-a-type', [['purchase', 'Bought'], ['existing', 'Already mine (starting records)']], 'purchase')}</div>`
      + `<div class="frow"><div class="fg"><label class="fl" for="ls-a-date">Date *</label><input class="fi" id="ls-a-date" type="date" max="${today()}" value="${today()}"></div>
          <div class="fg"><label class="fl" for="ls-a-amount">Price paid or value (${E(cur())}) *</label><input class="fi" id="ls-a-amount" type="number" inputmode="decimal" min="0" step="any"></div></div>`
      + `<div class="fg"><label class="fl" for="ls-a-birth">Birth date, if known</label><input class="fi" id="ls-a-birth" type="date" max="${today()}"></div>`
      + `<div class="fg"><label class="fl">Or estimated age today</label><div class="frow"><input class="fi" id="ls-a-age" type="number" inputmode="decimal" min="0" step="any" placeholder="e.g. 8"><select class="fi" id="ls-a-ageu"><option value="months">months</option><option value="days">days</option><option value="weeks">weeks</option><option value="years">years</option></select></div></div>`
      + `<div class="frow"><div class="fg"><label class="fl" for="ls-a-weight">Weight (kg)</label><input class="fi" id="ls-a-weight" type="number" inputmode="decimal" min="0" step="any"></div>
          <div class="fg"><label class="fl" for="ls-a-origin">Bought from</label>${selectHtml('ls-a-origin', C.EVENT_TYPES.arrival.fields.find(f => f.k === 'origin').opts, '', '—')}</div></div>`
      + `<div class="fg"><label class="fl" for="ls-a-seller">Seller name / place</label><input class="fi" id="ls-a-seller" maxlength="120"></div>`
      + `<button class="btn-p" onclick="LIVESTOCK_UI.saveAnimal(${jsq(g.id)})">Save animal</button>`);
  }
  function saveAnimal(groupId) {
    const g = C.getGroup(S, groupId), v = id => $(id).value;
    const date = v('ls-a-date'), ageVal = v('ls-a-age');
    let ageDays = null;
    if (ageVal !== '') {
      // estimated age is "today", so convert it to the age at the entry date
      const ageToday = C.ageToDays(ageVal, v('ls-a-ageu'));
      ageDays = ageToday == null ? NaN : Math.max(0, ageToday - Math.max(0, C.diffDays(date, today())));
    }
    const res = C.addAnimal(S, { groupId: g.id, tag: v('ls-a-tag'), sex: v('ls-a-sex'), breed: v('ls-a-breed'), entryType: v('ls-a-type'), entryDate: date,
      amount: v('ls-a-amount'), birthDate: v('ls-a-birth'), ageDays, avgWeightKg: v('ls-a-weight'), origin: v('ls-a-origin'), seller: v('ls-a-seller') });
    if (!res.ok) return showErr(res.errors);
    persist(); closeModal(); render(); toast(`${res.animal.tag} added`);
  }
  function openBulkSale(groupId) {
    const g = C.getGroup(S, groupId); if (!g || g.status !== 'active') return;
    const animals = C.activeAnimals(S, g.id).slice().sort((a, b) => a.tag.localeCompare(b.tag, undefined, { numeric: true }));
    if (!animals.length) { toast('No animals left in this group.'); return; }
    openModal('💰 Sell animals', errBox()
      + `<div class="fg"><label class="fl">Animals sold</label><div class="ls-picks">${animals.map(a => `<label class="ls-pick"><input type="checkbox" class="ls-sale-pick" value="${a.id}"> ${E(a.tag)} ${a.sex === 'F' ? '♀' : a.sex === 'M' ? '♂' : ''}</label>`).join('')}</div></div>`
      + `<div class="frow"><div class="fg"><label class="fl" for="ls-s-date">Date</label><input class="fi" id="ls-s-date" type="date" max="${today()}" value="${today()}"></div>
          <div class="fg"><label class="fl" for="ls-s-amount">Total received (${E(cur())}) *</label><input class="fi" id="ls-s-amount" type="number" inputmode="decimal" min="0" step="any"></div></div>`
      + `<div class="fg"><label class="fl" for="ls-s-buyer">Buyer</label><input class="fi" id="ls-s-buyer" maxlength="120"></div>`
      + `<div class="ls-muted u-mb-8" >The total is split equally between the selected animals for their individual results.</div>`
      + `<button class="btn-p" onclick="LIVESTOCK_UI.saveBulkSale(${jsq(g.id)})">Save sale</button>`);
  }
  function saveBulkSale(groupId) {
    const g = C.getGroup(S, groupId), ids = [...document.querySelectorAll('.ls-sale-pick:checked')].map(x => x.value);
    if (!ids.length) return showErr(['Tick at least one animal.']);
    const total = $('ls-s-amount').value;
    if (total === '' || !(Number(total) >= 0)) return showErr(['Enter the total received (0 if nothing).']);
    const each = Math.floor(Number(total) / ids.length * 100) / 100, snapshot = JSON.stringify(S.livestock);
    let used = 0;
    for (let i = 0; i < ids.length; i++) {
      const amount = i === ids.length - 1 ? C.round2(Number(total) - used) : each; used += each;
      const r = C.addEvent(S, { type: 'sale', groupId: g.id, date: $('ls-s-date').value, animalId: ids[i], amount, buyer: $('ls-s-buyer').value });
      if (!r.ok) { S.livestock = JSON.parse(snapshot); C.rebuild(S); return showErr(r.errors); }
    }
    persist(); closeModal(); render(); toast(`${ids.length} animal${ids.length === 1 ? '' : 's'} sold`);
  }

  // ----------------------------------------------------- animal detail
  function openAnimal(id) {
    const a = C.getAnimal(S, id); if (!a) return;
    const g = C.getGroup(S, a.groupId), cls = C.CLASSES[g.classId], s = C.animalSummary(S, id, today()), active = a.status === 'active' && g.status === 'active';
    const bits = [];
    bits.push(`<div class="ls-chips">${chips(s.phases)}</div>`);
    const facts = [['Age', fmtAge(s.ageDays) + (a.birthDateEstimated ? ' (estimated)' : '')], ['Sex', a.sex === 'F' ? 'Female' : a.sex === 'M' ? 'Male' : '–'], ['Breed', a.breed || '–'],
      ['Came', `${a.entryType === 'born' ? 'Born on farm' : a.entryType === 'existing' ? 'Already on farm' : 'Bought'} · ${fmtDate(a.entryDate)}`]];
    if (a.damId) { const d = C.getAnimal(S, a.damId); if (d) facts.push(['Mother', d.tag]); }
    if (s.lastWeight) facts.push(['Last weight', `${num(s.lastWeight.kg)} kg · ${fmtDate(s.lastWeight.date)}`]);
    if (s.adg) facts.push(['Daily growth', `${Math.round(s.adg.kgPerDay * 1000)} g/day over ${s.adg.days} days`]);
    if (s.repro) {
      const r = s.repro;
      if (r.lactation) facts.push(['Lactation', r.lactation.state === 'lactating' ? `Milking, day ${r.lactation.dim}` : `Dry since ${fmtDate(r.lactation.since)}`]);
      if (r.pregnancy && r.pregnancy.status !== 'open') facts.push(['Pregnancy', `${r.pregnancy.status === 'confirmed' ? 'Confirmed' : 'Bred, not confirmed'} · bred ${fmtDate(r.pregnancy.bredOn)}${r.pregnancy.expectedDueStart ? ` · expected window ${fmtDate(r.pregnancy.expectedDueStart)}–${fmtDate(r.pregnancy.expectedDueEnd)}` : ''}`]);
      else if (r.pregnancy) facts.push(['Pregnancy', `Not pregnant (checked ${fmtDate(r.pregnancy.checkedOn)})`]);
    }
    if (s.milk) facts.push(['Milk', `${num(s.milk.lastLitres)} L last record${s.milk.avg7 != null ? ` · ${num(s.milk.avg7)} L/day over the last week` : ''}`]);
    if (a.status !== 'active') facts.push(['Left', `${a.exitType} · ${fmtDate(a.exitDate)}`]);
    const p = s.pnl;
    const acts = [];
    if (active) {
      const add = (t, lbl) => acts.push(`<button class="ls-act" onclick="LIVESTOCK_UI.openEvent(${jsq(g.id)},${jsq(t)},${jsq(a.id)})"><span>${C.EVENT_TYPES[t].icon}</span>${lbl || C.EVENT_TYPES[t].label}</button>`);
      add('weigh'); add('health'); if (cls.milk) add('milk');
      if (cls.repro && a.sex === 'F') { add('breed'); add('pregcheck'); add('birth'); if (cls.milk) add('dryoff'); }
      add('sale', 'Sell'); add('mortality', 'Death / loss');
      acts.push(`<button class="ls-act" onclick="LIVESTOCK_UI.openMove(${jsq(a.id)})"><span>📤</span>Move group</button>`);
    }
    const hist = C.sortedEvents(S, e => e.animalId === a.id).slice(-12).reverse().map(e => { const d = C.describeEvent(S, e); return `<div class="ls-rec"><div class="ls-ricon">${d.icon}</div><div class="ls-rmain"><div class="ls-rtxt"><b>${E(d.label)}</b> ${E(d.text)}</div><div class="ls-gsub">${fmtDate(e.date)}</div></div></div>`; }).join('');
    openModal(`${a.sex === 'F' ? '♀' : a.sex === 'M' ? '♂' : ''} ${a.tag}`, `${bits.join('')}
      <table class="ls-tbl" style="margin:8px 0">${facts.map(f => `<tr><td class="ls-muted">${E(f[0])}</td><td class="r">${E(f[1])}</td></tr>`).join('')}</table>
      <div class="st" style="margin:10px 0 6px">Estimated result for this animal</div>
      <table class="ls-tbl"><tr><td>Cost (price, health, share of group costs)</td><td class="r neg">− ${money(p.totalCost)}</td></tr><tr><td>Received (sale, share of milk sales)</td><td class="r pos">+ ${money(p.totalRevenue)}</td></tr>
        <tr class="tot"><td>So far</td><td class="r ${p.net >= 0 ? 'pos' : 'neg'}">${p.net >= 0 ? '+ ' : '− '}${money(Math.abs(p.net))}</td></tr></table>
      <div class="ls-muted" style="margin:4px 0 8px">Shared costs are split by animal and day, so treat this as an estimate.</div>
      ${acts.length ? `<div class="st" style="margin:10px 0 6px">Record</div><div class="ls-acts">${acts.join('')}</div>` : ''}
      <div class="st" style="margin:12px 0 6px">History</div>${hist || '<div class="ls-muted">Nothing recorded yet.</div>'}
      <div style="display:flex;gap:8px;margin-top:10px"><button class="btn-s" onclick="LIVESTOCK_UI.openAnimalEdit(${jsq(a.id)})">Edit details</button></div>`);
  }
  function openAnimalEdit(id) {
    const a = C.getAnimal(S, id); if (!a) return;
    openModal(`Edit ${a.tag}`, errBox()
      + `<div class="fg"><label class="fl" for="ls-e-tag">Tag or name</label><input class="fi" id="ls-e-tag" value="${E(a.tag)}" maxlength="30"></div>`
      + `<div class="frow"><div class="fg"><label class="fl" for="ls-e-sex">Sex</label>${selectHtml('ls-e-sex', [['F', 'Female'], ['M', 'Male']], a.sex)}</div><div class="fg"><label class="fl" for="ls-e-breed">Breed</label><input class="fi" id="ls-e-breed" value="${E(a.breed)}" maxlength="60"></div></div>`
      + `<div class="fg"><label class="fl" for="ls-e-birth">Birth date</label><input class="fi" id="ls-e-birth" type="date" max="${today()}" value="${E(a.birthDate || '')}"></div>`
      + `<div class="fg"><label class="fl" for="ls-e-est"><input type="checkbox" id="ls-e-est" ${a.birthDateEstimated ? 'checked' : ''}> Birth date is an estimate</label></div>`
      + `<div class="fg"><label class="fl" for="ls-e-notes">Notes</label><input class="fi" id="ls-e-notes" value="${E(a.notes)}" maxlength="300"></div>`
      + `<button class="btn-p" onclick="LIVESTOCK_UI.saveAnimalEdit(${jsq(a.id)})">Save</button>`);
  }
  function saveAnimalEdit(id) {
    const res = C.updateAnimal(S, id, { tag: $('ls-e-tag').value, sex: $('ls-e-sex').value, breed: $('ls-e-breed').value, birthDate: $('ls-e-birth').value, birthDateEstimated: $('ls-e-est').checked, notes: $('ls-e-notes').value });
    if (!res.ok) return showErr(res.errors);
    persist(); closeModal(); render(); toast('Animal updated');
  }
  function openMove(id) {
    const a = C.getAnimal(S, id); if (!a) return;
    const targets = C.ensure(S).groups.filter(x => x.status === 'active' && x.mode === 'individual' && x.id !== a.groupId && x.species === a.species && (C.CLASSES[x.classId]?.species || []).some(row => row[0] === a.species));
    if (!targets.length) { toast(`Create another individual group for ${a.species} first.`); return; }
    openModal(`Move ${a.tag}`, errBox()
      + `<div class="fg"><label class="fl" for="ls-m-to">Move to *</label>${selectHtml('ls-m-to', targets.map(t => [t.id, `${C.CLASSES[t.classId].emoji} ${t.name}`]), '', 'Choose…')}</div>`
      + `<div class="frow"><div class="fg"><label class="fl" for="ls-m-date">Date</label><input class="fi" id="ls-m-date" type="date" max="${today()}" value="${today()}"></div>
          <div class="fg"><label class="fl" for="ls-m-val">Value (${E(cur())})</label><input class="fi" id="ls-m-val" type="number" inputmode="decimal" min="0" step="any" placeholder="0"></div></div>`
      + `<div class="ls-muted u-mb-8" >The value is counted as income in the old group and a cost in the new one, so the farm total does not change. Leave it at 0 to ignore it.</div>`
      + `<button class="btn-p" onclick="LIVESTOCK_UI.saveMove(${jsq(a.id)})">Move animal</button>`);
  }
  function saveMove(id) {
    const a = C.getAnimal(S, id);
    const res = C.transferAnimal(S, { groupId: a.groupId, toGroupId: $('ls-m-to').value, animalId: id, date: $('ls-m-date').value, value: $('ls-m-val').value });
    if (!res.ok) return showErr(res.errors);
    persist(); closeModal(); render(); toast(`${a.tag} moved`);
  }

  // ------------------------------------------------------------- groups
  function openGroupForm() {
    const classes = Object.values(C.CLASSES);
    openModal('＋ New group', errBox()
      + `<div class="fg"><label class="fl" for="ls-g-class">Animal class *</label>${selectHtml('ls-g-class', classes.map(c => [c.id, `${c.emoji} ${c.name}`]), 'calf').replace('<select ', '<select onchange="LIVESTOCK_UI.groupClassChanged()" ')}</div>`
      + `<div class="fg"><label class="fl" for="ls-g-name">Group name *</label><input class="fi" id="ls-g-name" maxlength="60" placeholder="e.g. Eid calves 2027"></div>`
      + `<div class="frow"><div class="fg"><label class="fl" for="ls-g-species">Species</label><select class="fi" id="ls-g-species"></select></div>
          <div class="fg"><label class="fl" for="ls-g-date">Started on</label><input class="fi" id="ls-g-date" type="date" max="${today()}" value="${today()}"></div></div>`
      + `<div class="fg"><label class="fl" for="ls-g-mode">How to track *</label><select class="fi" id="ls-g-mode" onchange="LIVESTOCK_UI.groupModeNote()"></select><div class="ls-muted u-mt-4" id="ls-g-modenote" ></div></div>`
      + `<div class="frow"><div class="fg"><label class="fl" for="ls-g-tdate">Target sale date</label><input class="fi" id="ls-g-tdate" type="date"></div>
          <div class="fg"><label class="fl" for="ls-g-tw">Target weight (kg)</label><input class="fi" id="ls-g-tw" type="number" inputmode="decimal" min="0" step="any"></div></div>`
      + partnerShareInputs('ls-g', [])
      + `<div class="fg"><label class="fl" for="ls-g-notes">Notes</label><input class="fi" id="ls-g-notes" maxlength="600"></div>`
      + `<button class="btn-p" onclick="LIVESTOCK_UI.saveGroup()">Create group</button>`);
    groupClassChanged();
  }
  function groupClassChanged() {
    const cls = C.CLASSES[$('ls-g-class').value];
    $('ls-g-species').innerHTML = cls.species.map(s => `<option value="${s[0]}">${E(s[1])}</option>`).join('');
    $('ls-g-mode').innerHTML = cls.modes.map(m => `<option value="${m}" ${m === cls.defaultMode ? 'selected' : ''}>${E(C.MODES[m].name)}</option>`).join('');
    groupModeNote();
  }
  function groupModeNote() { const m = $('ls-g-mode').value; $('ls-g-modenote').textContent = C.MODES[m].note; }
  function saveGroup() {
    const res = C.addGroup(S, { classId: $('ls-g-class').value, name: $('ls-g-name').value, species: $('ls-g-species').value, mode: $('ls-g-mode').value,
      openedOn: $('ls-g-date').value, targetSaleDate: $('ls-g-tdate').value, targetWeightKg: $('ls-g-tw').value, partnerShares: readPartnerShares('ls-g'), notes: $('ls-g-notes').value });
    if (!res.ok) return showErr(res.errors);
    persist(); view.groupId = res.group.id; view.tab = 'overview'; closeModal(); render();
    if (res.group.mode === 'individual') openAnimalForm(res.group.id); else openEvent(res.group.id, 'arrival');
  }
  function openGroupEdit(id) {
    const g = C.getGroup(S, id); if (!g) return;
    openModal('Edit group', errBox()
      + `<div class="fg"><label class="fl" for="ls-ge-name">Group name</label><input class="fi" id="ls-ge-name" maxlength="60" value="${E(g.name)}"></div>`
      + `<div class="frow"><div class="fg"><label class="fl" for="ls-ge-tdate">Target sale date</label><input class="fi" id="ls-ge-tdate" type="date" value="${E(g.targetSaleDate || '')}"></div>
          <div class="fg"><label class="fl" for="ls-ge-tw">Target weight (kg)</label><input class="fi" id="ls-ge-tw" type="number" inputmode="decimal" min="0" step="any" value="${g.targetWeightKg == null ? '' : g.targetWeightKg}"></div></div>`
      + partnerShareInputs('ls-ge', g.partnerShares)
      + `<div class="fg"><label class="fl" for="ls-ge-notes">Notes</label><input class="fi" id="ls-ge-notes" maxlength="600" value="${E(g.notes)}"></div>`
      + `<button class="btn-p" onclick="LIVESTOCK_UI.saveGroupEdit(${jsq(g.id)})">Save</button>`);
  }
  function saveGroupEdit(id) {
    const res = C.updateGroup(S, id, { name: $('ls-ge-name').value, targetSaleDate: $('ls-ge-tdate').value, targetWeightKg: $('ls-ge-tw').value, partnerShares: readPartnerShares('ls-ge'), notes: $('ls-ge-notes').value });
    if (!res.ok) return showErr(res.errors);
    persist(); closeModal(); render(); toast('Group updated');
  }
  function openFinancePlan(id) {
    const g = C.getGroup(S, id); if (!g || !OUTPUT_PRICE_KEYS[g.classId]) return;
    const plan = g.financialPlan || {}, measured = recentGroupWeight(g), metrics = C.groupKPIs(S, g.id, today());
    const purchaseQuote = typeof MARKET_INTEL !== 'undefined' ? MARKET_INTEL.getKnowledgeQuote(PURCHASE_PRICE_KEYS[g.classId]) : null;
    const feedRows = FEED_PRICE_ITEMS.map(item => {
      const saved = (plan.feedItems || []).find(row => row.priceKeyId === item.id) || {};
      const quote = currentFeedQuotes()[item.id];
      return `<div class="card" style="padding:9px;margin:7px 0"><b>${E(item.label)}</b><div class="ls-muted">Market Prices: ${E(quoteDescription(quote))}</div><div class="frow"><div class="fg"><label class="fl" for="ls-fp-qty-${FEED_PRICE_ITEMS.indexOf(item)}">Planned kg/head/day, as-fed</label><input class="fi" id="ls-fp-qty-${FEED_PRICE_ITEMS.indexOf(item)}" type="number" min="0" step="any" inputmode="decimal" value="${saved.kgPerHeadDay == null ? '' : E(saved.kgPerHeadDay)}"></div><div class="fg"><label class="fl" for="ls-fp-feedprice-${FEED_PRICE_ITEMS.indexOf(item)}">Plan-only price override per kg (optional)</label><input class="fi" id="ls-fp-feedprice-${FEED_PRICE_ITEMS.indexOf(item)}" type="number" min="0" step="any" inputmode="decimal" value="${saved.priceOverridePerKg == null ? '' : E(saved.priceOverridePerKg)}"></div></div></div>`;
    }).join('');
    openModal('Livestock buy and feed plan', errBox()
      + `<div class="ls-muted">Set your own target and planned feed quantities. Current Market Prices are fetched automatically. Overrides below apply only to this scenario and never change the Market Prices book.</div>`
      + `<div class="ls-muted u-mt-6" >Purchase Market Price: ${E(quoteDescription(purchaseQuote))}. Set or refresh the quote from the planner card after saving this form.</div>`
      + `<div class="frow"><div class="fg"><label class="fl" for="ls-fp-heads">Planned head count</label><input class="fi" id="ls-fp-heads" type="number" min="1" step="1" value="${plan.heads == null ? '' : E(plan.heads)}"></div><div class="fg"><label class="fl" for="ls-fp-entry">Entry weight per head (kg)</label><input class="fi" id="ls-fp-entry" type="number" min="0.1" step="any" value="${plan.entryWeightKg == null ? measured.kg == null ? '' : E(num(measured.kg, 2)) : E(plan.entryWeightKg)}"></div></div>`
      + `<div class="frow"><div class="fg"><label class="fl" for="ls-fp-target">Target sale weight per head (kg)</label><input class="fi" id="ls-fp-target" type="number" min="0.1" step="any" value="${plan.targetWeightKg == null ? g.targetWeightKg == null ? '' : E(g.targetWeightKg) : E(plan.targetWeightKg)}"></div><div class="fg"><label class="fl" for="ls-fp-date">Target sale date</label><input class="fi" id="ls-fp-date" type="date" value="${E(plan.targetDate || g.targetSaleDate || '')}"></div></div>`
      + `<div class="frow"><div class="fg"><label class="fl" for="ls-fp-adg">Expected gain (kg/head/day)</label><input class="fi" id="ls-fp-adg" type="number" min="0.001" step="any" value="${plan.expectedAdg == null ? metrics.adg?.kgPerDay == null ? '' : E(num(metrics.adg.kgPerDay, 3)) : E(plan.expectedAdg)}"><div class="ls-muted">Use measured group gain where available; otherwise enter a realistic scenario from your own records or local adviser.</div></div><div class="fg"><label class="fl" for="ls-fp-purchase">Plan-only purchase price override per head (${E(cur())})</label><input class="fi" id="ls-fp-purchase" type="number" min="0" step="any" value="${plan.purchasePricePerHead == null ? '' : E(plan.purchasePricePerHead)}"><div class="ls-muted">Leave blank to use the current purchase quote from Market Prices.</div></div></div>`
      + `<div class="frow"><div class="fg"><label class="fl" for="ls-fp-saleprice">Plan-only current sale price per kg (optional)</label><input class="fi" id="ls-fp-saleprice" type="number" min="0" step="any" value="${plan.salePriceOverridePerKg == null ? '' : E(plan.salePriceOverridePerKg)}"></div><div class="fg"><label class="fl" for="ls-fp-futureprice">Plan-only future sale price per kg (optional)</label><input class="fi" id="ls-fp-futureprice" type="number" min="0" step="any" value="${plan.futureSalePriceOverridePerKg == null ? '' : E(plan.futureSalePriceOverridePerKg)}"></div></div>`
      + `<div class="frow"><div class="fg"><label class="fl" for="ls-fp-hold">Sell-or-keep period (days)</label><input class="fi" id="ls-fp-hold" type="number" min="1" step="1" value="${plan.holdDays == null ? '30' : E(plan.holdDays)}"></div><div class="fg"><label class="fl" for="ls-fp-loss">Scenario loss percentage (optional)</label><input class="fi" id="ls-fp-loss" type="number" min="0" max="100" step="0.1" value="${plan.expectedLossPct == null ? '' : E(plan.expectedLossPct)}"></div></div>`
      + `<div class="frow"><div class="fg"><label class="fl" for="ls-fp-other">Other running cost per head per day (${E(cur())}, optional)</label><input class="fi" id="ls-fp-other" type="number" min="0" step="any" value="${plan.otherCostPerHeadDay == null ? '' : E(plan.otherCostPerHeadDay)}"></div><div class="fg"><label class="fl" for="ls-fp-selling">Sale costs per head (${E(cur())}, optional)</label><input class="fi" id="ls-fp-selling" type="number" min="0" step="any" value="${plan.sellingCostPerHead == null ? '' : E(plan.sellingCostPerHead)}"></div></div>`
      + `<div class="st" style="margin:8px 0">Planned feed ingredients · do not treat blanks as a ration</div>${feedRows}`
      + `<div class="ls-muted">Set missing feed quotes in the planner card's Market Prices links. Enter quantities from the actual ration you intend to use; the calculator only prices those quantities.</div><button class="btn-p" onclick="LIVESTOCK_UI.saveFinancePlan(${jsq(g.id)})">Save plan and calculate</button>`);
  }
  function saveFinancePlan(id) {
    const read = selector => { const value = $(selector)?.value; return value == null || value === '' ? null : Number(value); };
    const plan = {
      heads: read('ls-fp-heads'), entryWeightKg: read('ls-fp-entry'), targetWeightKg: read('ls-fp-target'), targetDate: $('ls-fp-date')?.value || '',
      expectedAdg: read('ls-fp-adg'), purchasePricePerHead: read('ls-fp-purchase'), salePriceOverridePerKg: read('ls-fp-saleprice'), futureSalePriceOverridePerKg: read('ls-fp-futureprice'),
      holdDays: read('ls-fp-hold'), expectedLossPct: read('ls-fp-loss'), otherCostPerHeadDay: read('ls-fp-other'), sellingCostPerHead: read('ls-fp-selling'),
      feedItems: FEED_PRICE_ITEMS.map((item, index) => ({ priceKeyId: item.id, kgPerHeadDay: read(`ls-fp-qty-${index}`), priceOverridePerKg: read(`ls-fp-feedprice-${index}`) }))
    };
    const res = C.updateGroup(S, id, { financialPlan: plan });
    if (!res.ok) return showErr(res.errors);
    persist(); closeModal(); render(); toast('Livestock finance plan saved');
  }
  function openStockValue(id) {
    const g = C.getGroup(S, id); if (!g) return;
    openModal('Value of remaining animals', errBox()
      + `<div class="fg"><label class="fl" for="ls-sv">What would one animal sell for today? (${E(cur())})</label><input class="fi" id="ls-sv" type="number" inputmode="decimal" min="0" step="any" value="${g.stockValuePerHead == null ? '' : g.stockValuePerHead}"></div>`
      + `<div class="ls-muted u-mb-8" >This is your own estimate, for example from a recent local price. It lets the group show a result before everything is sold. Leave blank to remove it.</div>`
      + `<button class="btn-p" onclick="LIVESTOCK_UI.saveStockValue(${jsq(g.id)})">Save</button>`);
  }
  function saveStockValue(id) {
    const res = C.setStockValue(S, id, $('ls-sv').value, today());
    if (!res.ok) return showErr(res.errors);
    persist(); closeModal(); render();
  }
  function closeThis(id) {
    const res = C.closeGroup(S, id, today());
    if (!res.ok) { toast(res.errors[0]); return; }
    (S.tasks || []).forEach(t => { if (t.livestockGroupId === id && t.status === 'pending') { t.status = 'skipped'; t.statusReason = 'group-closed'; t.groupClosedOn = today(); } });
    persist(); render(); toast('Group closed');
  }
  function reopen(id) {
    const res = C.reopenGroup(S, id);
    if (!res.ok) { toast(res.errors[0]); return; }
    (S.tasks || []).forEach(t => { if (t.livestockGroupId === id && t.statusReason === 'group-closed') { t.status = 'pending'; delete t.statusReason; delete t.groupClosedOn; } });
    persist(); render(); toast('Group reopened');
  }
  function generateGuidance(id) {
    const LI = typeof LIVESTOCK_INTELLIGENCE !== 'undefined' ? LIVESTOCK_INTELLIGENCE : null;
    const g = C.getGroup(S, id); if (!LI || !g) return;
    const fresh = LI.newTasks(S, id, today(), typeof FARM_KB !== 'undefined' ? FARM_KB.DATA : null);
    if (fresh.length) { if (!Array.isArray(S.tasks)) S.tasks = []; S.tasks.push(...fresh); persist(); toast(`${fresh.length} livestock reminders added to Tasks`); }
    else toast('No new dated reminders to add.');
    if (typeof taskCycleFilter !== 'undefined') taskCycleFilter = 'livestock:' + id;
    if (typeof showPage === 'function') showPage('tasks');
  }
  function deleteThis(id) {
    if (!confirm('Delete this empty group?')) return;
    const g = C.getGroup(S, id), before = g ? JSON.parse(JSON.stringify(g)) : null, res = C.deleteGroup(S, id);
    if (!res.ok) { toast(res.errors[0]); return; }
    recordAuditTrail('livestock-group', id, 'delete', before, null);
    view.groupId = null; persist(); render(); toast('Group deleted');
  }

  // --------------------------------------------------------- navigation
  function openGroup(id) { view.groupId = id; view.tab = 'overview'; view.recFilter = ''; render(); window.scrollTo(0, 0); }
  function back() { view.groupId = null; render(); }
  function setTab(t) { view.tab = t; render(); }
  function setList(l) { view.list = l; render(); }
  function setFilter(v) { view.recFilter = v; render(); }

  return { renderPage, openGroup, back, setTab, setList, setFilter, openGroupForm, groupClassChanged, groupModeNote, saveGroup, openGroupEdit, saveGroupEdit, openFinancePlan, saveFinancePlan, generateGuidance, openEventMenu,
    openStockValue, saveStockValue, openEvent, saveEvent, removeEvent, openAnimalForm, saveAnimal, openBulkSale, saveBulkSale, openAnimal, openAnimalEdit, saveAnimalEdit,
    openMove, saveMove, closeThis, reopen, deleteThis };
})();
