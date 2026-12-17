// Analytics insights: season analysis built ONLY from recorded sales, expenses and harvest logs.
// Nothing here reads hand-typed per-field figures (field.profitPerAcre etc.), so every number can be traced to the ledger.
// Pure builder (afmInsightsBuild) + renderers. Uses app.js globals: farmFinancialSummary, afmFieldPLData, afmFieldIdsFor,
// afmSeasonDateRange, afmIsMoneyActivity, costCategoryForActivity, harvestTotalKg, AFM_KG_PER_MAUND, fmtRs, afmFmtK, esc.

function afmInsPrevSeason(season) {
  const m = String(season || '').match(/^(Kharif|Rabi)\s+(\d{4})$/i);
  return m ? `${m[1]} ${Number(m[2]) - 1}` : '';
}

// Money activities, harvest logs and fin summary for one season (or 'all').
function afmInsPeriod(state, season) {
  const range = !season || season === 'all' ? null : afmSeasonDateRange(season);
  const inRange = d => !range || (String(d || '') >= range.start && String(d || '') <= range.end);
  const acts = (state.activities || []).filter(a => a && !a.voidedAt && afmIsMoneyActivity(a) && inRange(a.date));
  const harvests = (state.harvestLogs || []).filter(l => l && !l.voidedAt && inRange(l.date));
  const fin = farmFinancialSummary(acts);
  const kg = harvests.reduce((t, l) => t + (Number(harvestTotalKg(l)) || 0), 0);
  return {acts, harvests, fin, mnd: kg / AFM_KG_PER_MAUND};
}

const afmInsPct = (a, b) => (b ? a / b * 100 : 0);

function afmInsightsBuild(state, season) {
  const p = afmInsPeriod(state, season);
  const {acts, harvests, fin} = p;
  const fields = state.fields || [];
  const out = {season: season || 'all', fin, mnd: p.mnd, fields: [], categories: [], months: [], insights: [], previous: null, partner: null, empty: !acts.length && !harvests.length};
  if(out.empty) return out;

  // ---- per field (ledger + harvest logs) ----
  const pl = afmFieldPLData({fields, activities: acts});
  const yieldKg = new Map(fields.map(f => [String(f.id), 0]));
  harvests.forEach(l => {
    const ids = afmFieldIdsFor(l, state).filter(id => yieldKg.has(id));
    if(!ids.length) return;
    const kg = Number(harvestTotalKg(l)) || 0;
    const w = ids.map(id => Number(fields.find(f => String(f.id) === id)?.acres) || 0);
    const tw = w.reduce((a, b) => a + b, 0);
    ids.forEach((id, i) => yieldKg.set(id, yieldKg.get(id) + kg * (tw > 0 ? w[i] / tw : 1 / ids.length)));
  });
  let rows = fields.map(f => {
    const id = String(f.id), v = pl.byField.get(id) || {rev: 0, exp: 0};
    const acres = Number(f.acres) || 0, mnd = (yieldKg.get(id) || 0) / AFM_KG_PER_MAUND, net = v.rev - v.exp;
    return {id, name: String(f.name || 'Field'), acres, rev: v.rev, exp: v.exp, net, mnd,
      ppa: acres > 0 ? net / acres : null, cpa: acres > 0 ? v.exp / acres : null, ypa: acres > 0 && mnd > 0 ? mnd / acres : null,
      cpm: mnd > 0 ? v.exp / mnd : null, rpm: mnd > 0 && v.rev > 0 ? v.rev / mnd : null, active: v.rev !== 0 || v.exp !== 0 || mnd > 0};
  }).filter(r => r.active);
  const names = {};
  rows.forEach(r => { const k = r.name.toLowerCase(); names[k] = (names[k] || 0) + 1; });
  rows.forEach(r => { r.label = names[r.name.toLowerCase()] > 1 && r.acres ? `${r.name} · ${r.acres}ac` : r.name; });
  const seen = {};
  rows.forEach(r => { const k = r.label.toLowerCase(); seen[k] = (seen[k] || 0) + 1; if(seen[k] > 1) r.label += ` #${seen[k]}`; });

  const sized = rows.filter(r => r.acres > 0);
  const acres = sized.reduce((t, r) => t + r.acres, 0);
  const avg = {
    ppa: acres ? sized.reduce((t, r) => t + r.net, 0) / acres : null,
    cpa: acres ? sized.reduce((t, r) => t + r.exp, 0) / acres : null,
    ypa: (() => { const y = sized.filter(r => r.mnd > 0); const a = y.reduce((t, r) => t + r.acres, 0); return a ? y.reduce((t, r) => t + r.mnd, 0) / a : null; })(),
    rpm: (() => { const y = rows.filter(r => r.rpm); const m = y.reduce((t, r) => t + r.mnd, 0); return m ? y.reduce((t, r) => t + r.rev, 0) / m : null; })()
  };
  rows.forEach(r => {
    r.tier = 'na'; r.vsAvg = null; r.cause = '';
    if(r.ppa == null || avg.ppa == null) return;
    const base = Math.max(Math.abs(avg.ppa), 1);
    r.vsAvg = (r.ppa - avg.ppa) / base * 100;
    r.tier = r.ppa < 0 || r.ppa < avg.ppa - 0.4 * base ? 'poor' : r.ppa >= avg.ppa + 0.1 * base ? 'good' : 'mid';
    if(r.tier === 'poor') {
      r.cause = r.ypa != null && avg.ypa && r.ypa < avg.ypa * 0.8 ? 'low yield'
        : r.cpa != null && avg.cpa && r.cpa > avg.cpa * 1.2 ? 'high cost'
        : r.rpm && avg.rpm && r.rpm < avg.rpm * 0.9 ? 'low sale price'
        : r.mnd <= 0 && r.rev <= 0 ? 'no sales or harvest recorded yet' : 'several small factors';
    }
  });
  rows.sort((a, b) => (b.ppa == null ? -Infinity : b.ppa) - (a.ppa == null ? -Infinity : a.ppa));
  out.fields = rows; out.avg = avg; out.acres = acres; out.unallocated = pl.unallocated;

  // ---- expenses by category (matches fin.totalExp) ----
  const cats = {};
  acts.forEach(a => {
    if(a.type === 'Sale') return;
    const c = a.type === 'Expense' && a.expenseCategory && a.expenseCategory !== 'Other' ? a.expenseCategory : costCategoryForActivity(a);
    cats[c] = (cats[c] || 0) + (Number(a.amount) || 0);
  });
  out.categories = Object.entries(cats).map(([name, v]) => ({name, v, share: afmInsPct(v, fin.totalExp), perAcre: acres ? v / acres : null})).sort((a, b) => b.v - a.v);

  // ---- monthly cash flow ----
  const mm = {};
  acts.forEach(a => {
    const k = String(a.date || '').slice(0, 7); if(!/^\d{4}-\d{2}$/.test(k)) return;
    const m = mm[k] || (mm[k] = {inc: 0, exp: 0});
    if(a.type === 'Sale') m.inc += Number(a.amount) || 0; else m.exp += Number(a.amount) || 0;
  });
  let run = 0;
  out.months = Object.keys(mm).sort().map(k => { run += mm[k].inc - mm[k].exp; return {month: k, inc: mm[k].inc, exp: mm[k].exp, cum: run}; });

  // ---- partner ----
  out.partner = {
    pct: fin.rev > 0 ? afmInsPct(fin.partnerRev, fin.rev) : 50,
    produce: fin.partnerRev, expense: fin.partnerExp - fin.pLab, labor: fin.pLab, net: fin.partnerNet,
    keep: afmInsPct(fin.partnerNet, fin.partnerRev), costShare: afmInsPct(fin.partnerExp, fin.partnerRev)
  };

  // ---- previous same-type season ----
  const prevName = afmInsPrevSeason(season);
  if(prevName) {
    const q = afmInsPeriod(state, prevName);
    if(q.acts.length) out.previous = {season: prevName, rev: q.fin.rev, exp: q.fin.totalExp, net: q.fin.net, mnd: q.mnd};
  }

  // ---- written insights ----
  const I = out.insights, add = (tone, text) => I.push({tone, text});
  const margin = afmInsPct(fin.net, fin.rev), top = out.categories[0];
  if(fin.rev <= 0 && fin.totalExp > 0) add('info', `No sales recorded yet. ${fmtRs(fin.totalExp)} has been spent so far, so profit will appear once harvest sales are entered.`);
  else add(fin.net >= 0 ? 'good' : 'bad', `${fin.net >= 0 ? 'Profit' : 'Loss'} of ${fmtRs(Math.abs(fin.net))} on ${fmtRs(fin.rev)} sales: a ${margin.toFixed(1)}% margin${avg.ppa != null ? `, ${fmtRs(avg.ppa)} per acre` : ''}.`);
  if(top && fin.totalExp > 0) add('info', `${top.name} is your biggest cost at ${top.share.toFixed(0)}% of spending (${fmtRs(top.v)}).`);
  const ranked = rows.filter(r => r.ppa != null);
  if(ranked.length > 1) {
    const best = ranked[0], worst = ranked[ranked.length - 1];
    add('good', `${best.label} did best: ${fmtRs(best.ppa)} profit per acre.`);
    add(worst.tier === 'poor' ? 'bad' : 'info', `${worst.label} earned ${fmtRs(worst.ppa)} per acre${worst.vsAvg != null ? `, ${Math.abs(worst.vsAvg).toFixed(0)}% ${worst.vsAvg < 0 ? 'below' : 'above'} the farm average` : ''}${worst.cause ? `. Likely reason: ${worst.cause}` : ''}.`);
  }
  if(out.partner.produce > 0) {
    const pn = out.partner;
    add(pn.net < 0 ? 'bad' : pn.keep < 15 ? 'warn' : 'good', pn.net < 0
      ? `Partner is at a loss of ${fmtRs(Math.abs(pn.net))}: expenses (${fmtRs(fin.partnerExp)}) exceed their produce share (${fmtRs(pn.produce)}).`
      : `Partner keeps ${pn.keep.toFixed(1)}% of their produce share; costs take ${pn.costShare.toFixed(0)}%.`);
  }
  if(p.mnd > 0 && fin.totalExp > 0) add('info', `Cost to produce one maund harvested: ${fmtRs(fin.totalExp / p.mnd)}${fin.rev > 0 ? `; sales brought in ${fmtRs(fin.rev / p.mnd)} per maund harvested` : ''}.`);
  const low = out.months.reduce((m, c) => (c.cum < m.cum ? c : m), out.months[0] || {cum: 0});
  if(low && low.cum < 0) add('warn', `Cash was lowest in ${low.month} (${fmtRs(low.cum)} cumulative). Plan finance before that stage next season.`);
  const un = pl.unallocated;
  if(fin.totalExp > 0 && un.exp / fin.totalExp > 0.1) add('warn', `${afmInsPct(un.exp, fin.totalExp).toFixed(0)}% of spending (${fmtRs(un.exp)}) is not linked to a field, so per-field costs look lower than they really are. Link entries to fields for accurate field profit.`);
  const noAcres = rows.filter(r => !(r.acres > 0));
  if(noAcres.length) add('warn', `${noAcres.map(r => r.name).join(', ')} ${noAcres.length === 1 ? 'has' : 'have'} no acreage, so per-acre figures skip ${noAcres.length === 1 ? 'it' : 'them'}.`);
  const noYield = rows.filter(r => r.rev > 0 && r.mnd <= 0);
  if(noYield.length) add('info', `No harvest weight logged for ${noYield.map(r => r.name).slice(0, 3).join(', ')}${noYield.length > 3 ? ' and more' : ''}, so yield and cost per maund cannot be shown there.`);
  if(out.previous) {
    const d = out.previous.net ? (fin.net - out.previous.net) / Math.abs(out.previous.net) * 100 : null;
    if(d != null) add(d >= 0 ? 'good' : 'bad', `Profit is ${Math.abs(d).toFixed(0)}% ${d >= 0 ? 'higher' : 'lower'} than ${out.previous.season} (${fmtRs(out.previous.net)}).`);
  }
  return out;
}

// ---------------------------------------------------------------- rendering
const AFM_INS_TONE = {good: '✅', bad: '🔻', warn: '⚠️', info: '💡'};
const AFM_INS_TIER = {good: 'var(--gm)', mid: 'var(--am)', poor: 'var(--rd)', na: 'var(--g4)'};

function afmInsKpi(label, value, cls) { return `<div class="ins-kpi"><div class="ins-kl">${esc(label)}</div><div class="ins-kv ${cls || ''}">${value}</div></div>`; }

function afmInsFieldBarsHtml(rep) {
  const rows = (rep?.fields || []).filter(r => r.ppa != null);
  if(!rows.length) return '<div class="ins-empty">No field has both acreage and recorded sales or expenses in this season.</div>';
  const max = Math.max(...rows.map(r => Math.abs(r.ppa)), 1);
  return rows.map(r => `<div class="ins-hrow"><div class="ins-hl"><span class="ins-hn">${esc(r.label)}</span><span class="ins-hv" style="color:${AFM_INS_TIER[r.tier]}">${r.ppa < 0 ? '−' : ''}${afmFmtK(Math.abs(r.ppa))}${r.vsAvg != null ? ` <small>${r.vsAvg >= 0 ? '+' : '−'}${Math.abs(r.vsAvg).toFixed(0)}% vs avg</small>` : ''}</span></div><div class="ins-track"><i style="width:${Math.max(2, Math.abs(r.ppa) / max * 100)}%;background:${AFM_INS_TIER[r.tier]}"></i></div></div>`).join('');
}

function afmInsightsRender(rep) {
  const el = document.getElementById('an-insights'); if(!el) return;
  if(!rep || rep.empty) { el.innerHTML = '<div class="chart-card"><div class="chart-title">💡 Insights</div><div class="ins-empty">Record sales and expenses for this season to see profit analysis, field comparison and cost breakdown here.</div></div>'; return; }
  const {fin, avg, categories: cats, months, fields, previous: prev} = rep;
  const margin = afmInsPct(fin.net, fin.rev), roi = afmInsPct(fin.net, fin.totalExp);
  const mmax = Math.max(...months.map(m => Math.max(m.inc, m.exp)), 1);
  const cmp = (label, a, b, money) => { const d = b ? (a - b) / Math.abs(b) * 100 : null; return `<div class="ins-line"><span>${esc(label)}</span><span>${money ? fmtRs(a) : a.toFixed(1) + ' Mnd'}${d == null ? '' : ` <small class="${d >= 0 ? 'ins-up' : 'ins-dn'}">${d >= 0 ? '▲' : '▼'}${Math.abs(d).toFixed(0)}%</small>`}</span></div>`; };
  el.innerHTML = `
  <div class="chart-card"><div class="chart-title">💡 Key Insights</div>${rep.insights.map(i => `<div class="ins-item"><span>${AFM_INS_TONE[i.tone]}</span><span>${esc(i.text)}</span></div>`).join('')}</div>
  <div class="chart-card"><div class="chart-title">📊 Season Scorecard</div><div class="ins-kpis">
    ${afmInsKpi('Profit margin', fin.rev > 0 ? margin.toFixed(1) + '%' : '—', fin.net >= 0 ? 'ins-up' : 'ins-dn')}
    ${afmInsKpi('Return on cost', fin.totalExp > 0 ? roi.toFixed(0) + '%' : '—', fin.net >= 0 ? 'ins-up' : 'ins-dn')}
    ${afmInsKpi('Profit / acre', avg.ppa != null ? fmtRs(avg.ppa) : '—')}
    ${afmInsKpi('Cost / acre', avg.cpa != null ? fmtRs(avg.cpa) : '—')}
    ${afmInsKpi('Yield / acre', avg.ypa != null ? avg.ypa.toFixed(1) + ' Mnd' : '—')}
    ${afmInsKpi('Cost / maund', rep.mnd > 0 ? fmtRs(fin.totalExp / rep.mnd) : '—')}
  </div><div class="ins-sub">${rep.acres ? `Based on ${rep.acres.toFixed(1)} acres of fields with activity this season.` : 'Add acreage to fields to see per-acre figures.'}</div></div>
  <div class="chart-card"><div class="chart-title">🔍 Field Performance</div>
    <div style="overflow-x:auto"><table class="ins-table"><thead><tr><th>Field</th><th>Cost/ac</th><th>Yield/ac</th><th>Profit/ac</th><th>Issue</th></tr></thead><tbody>
    ${fields.map(r => `<tr><td>${esc(r.label)}</td><td>${r.cpa != null ? afmFmtK(r.cpa) : '—'}</td><td>${r.ypa != null ? r.ypa.toFixed(1) : '—'}</td><td style="color:${AFM_INS_TIER[r.tier]};font-weight:700">${r.ppa != null ? (r.ppa < 0 ? '−' : '') + afmFmtK(Math.abs(r.ppa)) : '—'}</td><td>${esc(r.cause || '—')}</td></tr>`).join('')}
    </tbody></table></div></div>
  <div class="chart-card"><div class="chart-title">💸 Where the Money Went</div>
    ${cats.map(c => `<div class="ins-hrow"><div class="ins-hl"><span class="ins-hn">${esc(c.name)}</span><span class="ins-hv">${fmtRs(c.v)} · ${c.share.toFixed(0)}%</span></div><div class="ins-track"><i style="width:${Math.max(2, c.share)}%;background:var(--am)"></i></div></div>`).join('')}
    <div class="ins-line"><span>Spending as % of sales</span><b>${fin.rev > 0 ? afmInsPct(fin.totalExp, fin.rev).toFixed(0) + '%' : '—'}</b></div></div>
  <div class="chart-card"><div class="chart-title">📈 Cash Flow by Month</div>
    ${months.map(m => `<div class="ins-cf"><div class="ins-cfm">${esc(m.month)}</div><div class="ins-cfb"><i style="width:${m.inc / mmax * 100}%;background:var(--gm)"></i><i style="width:${m.exp / mmax * 100}%;background:var(--rd)"></i></div><div class="ins-cfv ${m.cum >= 0 ? 'ins-up' : 'ins-dn'}">${m.cum < 0 ? '−' : ''}${afmFmtK(Math.abs(m.cum))}</div></div>`).join('')}
    <div class="ins-sub">Green = sales, red = spending, number = running balance for the season.</div></div>
  ${prev ? `<div class="chart-card"><div class="chart-title">🔁 Versus ${esc(prev.season)}</div>${cmp('Sales', fin.rev, prev.rev, true)}${cmp('Spending', fin.totalExp, prev.exp, true)}${cmp('Net profit', fin.net, prev.net, true)}${prev.mnd > 0 || rep.mnd > 0 ? cmp('Harvest', rep.mnd, prev.mnd, false) : ''}</div>` : ''}`;
}
