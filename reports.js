'use strict';
// Reports hub: read-only registers and grouped summaries built from the farm state (S).
(function () {
  const GROUPS = {
    'Operations': {activities:'Activity ledger',tasks:'Tasks',reminders:'Reminders',notes:'Notebook',wxActionLog:'Weather actions'},
    'Crops & fields': {cycles:'Crop cycles',fields:'Fields',crops:'Crops',cycleCostLog:'Crop cost log',cropSeasonPlans:'Season plans',fertPlans:'Fertiliser plans',irrPlans:'Irrigation plans',pestPlans:'Pest plans',fieldObservations:'Field observations',cropCalendarEvents:'Crop calendar'},
    'Harvest': {harvestLogs:'Harvest log',harvestDist:'Harvest distribution',harvestSacLogs:'Sack weighing',harvestLots:'Harvest lots',harvestSales:'Harvest sales',cottonPickings:'Cotton pickings',cottonPickerPayments:'Picker payments',grainEntries:'Seed and grain'},
    'Finance': {khataParties:'Khata parties',khataEntries:'Khata entries',loans:'Loans',repayments:'Loan repayments',receivables:'Receivables',receivablePayments:'Receipts',bankAccounts:'Bank accounts',bankTransactions:'Bank transactions',bankReconciliations:'Bank reconciliations',personalExpenses:'Personal expenses'},
    'Partners': {partners:'Partners',settlements:'Settlements',partnerAdjustments:'Adjustments',partnerClosures:'Closures'},
    'Stock & water': {inventory:'Inventory',inputPurchases:'Input purchases',inputCatalog:'Input catalogue',priceRounds:'Price rounds',tubewells:'Tubewells',tubewellLogs:'Tubewell log'},
    'Livestock & audit': {livestockEvents:'Livestock events',auditTrail:'Audit trail'}
  };
  const SUM = /amount|total|cost|expense|revenue|paid|qty|quantity|weight|kg$|sacs|maunds|hours/i;
  const SKIP = /rate|price|per|balance|opening|date|id$|at$|pct|percent/i;
  const st = {group:'Operations',key:'activities',from:'',to:'',q:'',by:''};
  const rowsOf = k => ((k === 'livestockEvents' ? S.livestock?.events : S[k]) || []).filter(r => r && typeof r === 'object' && !r.voidedAt);
  const label = k => k.replace(/Ids?$/, '').replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase());
  const dateOf = r => String(r.date || r.startDate || r.createdAt || '').slice(0, 10);
  const num = n => Math.round(n * 100) / 100;

  function table(key) {
    const names = new Map();
    for (const k of ['fields','partners','crops','cycles','tubewells','khataParties','bankAccounts','inventory'])
      for (const r of S[k] || []) if (r?.id != null) names.set(String(r.id), r.name || r.title || [r.crop, r.season, r.year].filter(Boolean).join(' '));
    const name = v => (v && typeof v === 'object') ? (v.name || v.item || Object.values(v).filter(x => typeof x !== 'object').join(' ')) : (names.get(String(v)) || v);
    let rows = rowsOf(key).filter(r => {
      const d = dateOf(r);
      return !d || ((!st.from || d >= st.from) && (!st.to || d <= st.to));
    });
    const cols = [...new Set(rows.flatMap(Object.keys))].filter(c => c !== 'id' && !c.startsWith('_'));
    let data = rows.map(r => Object.fromEntries(cols.map(c => {
      const v = r[c];
      return [c, v == null ? '' : Array.isArray(v) ? v.map(name).join(', ') : name(v)];
    })));
    const q = st.q.toLowerCase();
    if (q) data = data.filter(r => Object.values(r).join(' ').toLowerCase().includes(q));
    const sums = cols.filter(c => SUM.test(c) && !SKIP.test(c) && data.some(r => r[c] !== '') && data.every(r => r[c] === '' || Number.isFinite(Number(r[c]))));
    const add = (list, c) => num(list.reduce((t, r) => t + Number(r[c] || 0), 0));
    const totals = Object.fromEntries(sums.map(c => [c, add(data, c)]));
    if (st.by && cols.includes(st.by)) {
      const g = new Map();
      for (const r of data) { const k = r[st.by] || '(blank)'; if (!g.has(k)) g.set(k, []); g.get(k).push(r); }
      return {cols:[st.by,'records',...sums], all:cols, totals, count:data.length,
        data:[...g].map(([k, list]) => ({[st.by]:k, records:list.length, ...Object.fromEntries(sums.map(c => [c, add(list, c)]))}))};
    }
    data.sort((a, b) => dateOf(b).localeCompare(dateOf(a)));
    return {cols, all:cols, totals, data, count:data.length};
  }

  const cell = v => { let s = String(v ?? ''); if (/^[=+\-@]/.test(s) && !Number.isFinite(Number(s))) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  const csvOf = t => [t.cols.map(label), ...t.data.map(r => t.cols.map(c => r[c]))].map(r => r.map(cell).join(',')).join('\r\n');
  const save = (text, name) => saveFileToDevice(new Blob(['\ufeff' + text], {type:'text/csv'}), name + '.csv', 'Report exported');
  const chip = (attr, val, text, on) => `<button type="button" class="${on ? 'btn-p' : 'btn-s'}" aria-pressed="${on}" data-${attr}="${val}" style="width:auto;margin:0;padding:8px 14px;flex:0 0 auto">${text}</button>`;
  const row = html => `<div style="display:flex;gap:6px;overflow-x:auto;padding:4px 0">${html}</div>`;

  function render() {
    const root = document.getElementById('reports-root');
    if (!root) return;
    const t = table(st.key), max = 200;
    const opt = c => `<option value="${esc(c)}"${st.by === c ? ' selected' : ''}>${esc(label(c))}</option>`;
    const td = v => `<td style="padding:6px 10px;border-bottom:1px solid var(--line);white-space:nowrap;max-width:260px;overflow:hidden;text-overflow:ellipsis">${esc(String(v ?? ''))}</td>`;
    root.innerHTML = `<div class="chart-card">
      ${row(Object.keys(GROUPS).map(g => chip('g', g, esc(g), g === st.group)).join(''))}
      ${row(Object.entries(GROUPS[st.group]).map(([k, n]) => chip('k', k, `${n} (${rowsOf(k).length})`, k === st.key)).join(''))}
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin:8px 0">
        <label class="fl">From<input type="date" class="fi" data-f="from" value="${st.from}"></label>
        <label class="fl">To<input type="date" class="fi" data-f="to" value="${st.to}"></label>
        <label class="fl">Search<input class="fi" data-f="q" value="${esc(st.q)}"></label>
        <label class="fl">Summarise by<select class="fsel" data-f="by"><option value="">All records</option>${t.all.map(opt).join('')}</select></label>
      </div>
      <p><b>${t.count} records</b>${Object.entries(t.totals).map(([c, v]) => ` · ${esc(label(c))}: <b>${v.toLocaleString()}</b>`).join('')}</p>
      ${t.data.length ? `<div style="overflow:auto;max-height:60vh"><table style="border-collapse:collapse;width:100%;font-size:12px"><thead><tr>${t.cols.map(c => `<th style="text-align:left;padding:6px 10px;position:sticky;top:0;background:var(--bg);white-space:nowrap">${esc(label(c))}</th>`).join('')}</tr></thead><tbody>${t.data.slice(0, max).map(r => `<tr>${t.cols.map(c => td(r[c])).join('')}</tr>`).join('')}</tbody></table></div>` : '<p>No records for this report and period.</p>'}
      ${t.data.length > max ? `<p>Showing ${max} of ${t.data.length}. The export has all rows.</p>` : ''}
      ${row(chip('x', 'one', 'Export this report', true) + chip('x', 'all', 'Export all reports', false))}
    </div>`;
  }

  function exportAll() {
    const by = st.by, q = st.q; st.by = st.q = '';
    const parts = Object.values(GROUPS).flatMap(g => Object.entries(g)).filter(([k]) => rowsOf(k).length)
      .map(([k, n]) => cell(n) + '\r\n' + csvOf(table(k)));
    st.by = by; st.q = q;
    save(parts.join('\r\n\r\n'), 'farm-all-reports');
  }

  document.addEventListener('click', e => {
    const b = e.target.closest?.('#reports-root button'); if (!b) return;
    const {g, k, x} = b.dataset;
    if (x === 'all') return exportAll();
    if (x) return save(csvOf(table(st.key)), 'farm-' + st.key);
    if (g) { st.group = g; st.key = Object.keys(GROUPS[g])[0]; } else st.key = k;
    st.by = st.q = '';
    render();
  });
  document.addEventListener('change', e => {
    const f = e.target.closest?.('#reports-root [data-f]'); if (!f) return;
    st[f.dataset.f] = f.value; render();
  });
  window.afmReports = {render};
})();
