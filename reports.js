'use strict';
// Reports hub: read-only registers and grouped summaries built from the farm state (S).
(function () {
  const GROUPS = {
    'Summaries': {fieldPL:'Field profit and loss',khataBalances:'Khata party balances (current)',bankBalances:'Bank balances'},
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
  const st = {group:'Summaries',key:'fieldPL',from:'',to:'',q:'',by:''};
  const inRange = r => { const d = dateOf(r); return !d || ((!st.from || d >= st.from) && (!st.to || d <= st.to)); };
  const COMPUTED = {
    fieldPL() {
      const state = {...S, activities:(S.activities || []).filter(a => !a.voidedAt && inRange(a))};
      const pl = afmFieldPLData(state);
      const out = (S.fields || []).map(f => {
        const {rev, exp} = pl.byField.get(String(f.id)) || {rev:0, exp:0}, acres = Number(f.acres) || 0;
        const kg = (S.harvestLogs || []).filter(l => !l.voidedAt && inRange(l) && afmFieldIdsFor(l).includes(String(f.id))).reduce((t, l) => t + harvestTotalKg(l), 0);
        return {field:f.name, acres, revenueAmount:rev, expenseAmount:exp, netAmount:num(rev - exp), netPerAcre:acres ? num((rev - exp) / acres) : '', yieldMaunds:num(kg / AFM_KG_PER_MAUND)};
      });
      const u = pl.unallocated;
      if (u.count) out.push({field:'Farm-wide and unlinked', acres:'', revenueAmount:u.rev, expenseAmount:u.exp, netAmount:num(u.rev - u.exp), netPerAcre:'', yieldMaunds:''});
      return out;
    },
    khataBalances: () => (S.khataParties || []).map(p => { const b = khBalance(p.id); return {party:p.name, netAmount:num(b), position:khBalanceText(b)}; }),
    bankBalances: () => (S.bankAccounts || []).map(a => ({account:a.name || a.bankName || a.title, asOf:st.to || 'today', closingAmount:num(bankAccountBalance(a.id, st.to || undefined))}))
  };
  const rowsOf = k => COMPUTED[k] ? COMPUTED[k]() : ((k === 'livestockEvents' ? S.livestock?.events : S[k]) || []).filter(r => r && typeof r === 'object' && !r.voidedAt);
  const label = k => k.replace(/Ids?$/, '').replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase());
  const dateOf = r => String(r.date || r.startDate || r.createdAt || '').slice(0, 10);
  const num = n => Math.round(n * 100) / 100;

  function table(key) {
    const names = new Map();
    for (const k of ['fields','partners','crops','cycles','tubewells','khataParties','bankAccounts','inventory'])
      for (const r of S[k] || []) if (r?.id != null) names.set(String(r.id), r.name || r.title || [r.crop, r.season, r.year].filter(Boolean).join(' '));
    const name = v => (v && typeof v === 'object') ? (v.name || v.item || Object.entries(v).filter(([, x]) => typeof x !== 'object').map(([k, x]) => label(k) + ': ' + x).join(', ')) : (names.get(String(v)) || v);
    const rows = rowsOf(key).filter(r => COMPUTED[key] || inRange(r));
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
      ${row('<b>This report</b>' + ['xlsx:Excel','pdf:PDF','jpg:JPEG','csv:CSV'].map(f => chip('x', f.split(':')[0], f.split(':')[1], true)).join(''))}
      ${row('<b>All reports</b>' + chip('x', 'xlsx-all', 'Excel', false) + chip('x', 'pdf-all', 'PDF', false))}
    </div>`;
  }

  // One report, or every non-empty one with its full detail.
  function collect(all) {
    if (!all) return [[GROUPS[st.group][st.key], table(st.key)]];
    const by = st.by, q = st.q; st.by = st.q = '';
    const out = Object.values(GROUPS).flatMap(g => Object.entries(g)).map(([k, n]) => [n, table(k)]).filter(([, t]) => t.count);
    st.by = by; st.q = q;
    return out;
  }
  const period = () => `${st.from || 'Start'} to ${st.to || 'today'}`;
  const totalRow = t => t.cols.map((c, i) => c in t.totals ? t.totals[c] : i ? '' : 'Total');

  async function toExcel(list) {
    await afmLoadLib(['xlsx']);
    const wb = XLSX.utils.book_new();
    list.forEach(([n, t]) => {
      const body = t.data.map(r => t.cols.map(c => c in t.totals && r[c] !== '' ? Number(r[c]) : r[c]));
      const ws = XLSX.utils.aoa_to_sheet([t.cols.map(label), ...body, ...(Object.keys(t.totals).length ? [totalRow(t)] : [])]);
      ws['!cols'] = t.cols.map(() => ({wch:18}));
      XLSX.utils.book_append_sheet(wb, ws, n.replace(/[\[\]:*?/\\]/g, '').slice(0, 31));
    });
    return new Blob([XLSX.write(wb, {type:'array', bookType:'xlsx'})], {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  }

  // Draws the tables on canvases (so Urdu text renders). Wide reports are split into column sets.
  function draw(list, maxH) {
    const W = 1754, M = 40, LH = 24, ctx = document.createElement('canvas').getContext('2d');
    const font = bold => `${bold ? 'bold ' : ''}18px sans-serif`;
    const wrap = (v, w) => {
      const lines = [''];
      for (const ch of String(v ?? '')) {
        const i = lines.length - 1;
        if (lines[i] && ctx.measureText(lines[i] + ch).width > w) {
          const cut = lines[i].lastIndexOf(' ') + 1;
          if (cut) { lines.push(lines[i].slice(cut) + ch); lines[i] = lines[i].slice(0, cut); } else lines.push(ch);
        } else lines[i] += ch;
      }
      return lines;
    };
    const pages = [[]]; let y = M;
    const add = (b, head) => {
      if (y + b.h > maxH - M && y > M) { pages.push([]); y = M; if (head) add(head); }
      pages[pages.length - 1].push({...b, y}); y += b.h;
    };
    const line = (cells, bold) => {
      ctx.font = font(bold);
      const w = (W - 2 * M) / Math.max(cells.length, 1), text = cells.map(v => wrap(v, w - 12));
      return {text, w, bold, h:Math.max(1, ...text.map(t => t.length)) * LH + 8};
    };
    list.forEach(([n, t]) => {
      for (let i = 0; i === 0 || i < t.cols.length - 1; i += 6) {
        const pick = row => [row[0], ...row.slice(i + 1, i + 7)];
        const head = line(pick(t.cols.map(label)), true);
        add({...line([`${n} (${period()}), ${t.count} records`], true), h:48});
        add(head);
        t.data.forEach(r => add(line(pick(t.cols.map(c => r[c]))), head));
        if (Object.keys(t.totals).length) add(line(pick(totalRow(t)), true), head);
        y += 24;
      }
    });
    const height = maxH === Infinity ? y + M : maxH;
    if (height > 16000) throw new Error('Too long for one image. Use PDF, or narrow the dates.');
    return pages.map(blocks => {
      const c = document.createElement('canvas'); c.width = W; c.height = height;
      const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, W, height); g.fillStyle = '#111'; g.textBaseline = 'top';
      blocks.forEach(b => {
        g.font = font(b.bold);
        b.text.forEach((t, i) => t.forEach((s, j) => g.fillText(s, M + i * b.w, b.y + j * LH)));
        g.fillRect(M, b.y + b.h - 5, W - 2 * M, 0.5);
      });
      return c;
    });
  }

  async function run(format, all) {
    try {
      const list = collect(all), name = 'farm-' + (all ? 'all-reports' : st.key);
      if (format === 'csv') return save(list.map(([n, t]) => cell(n) + '\r\n' + csvOf(t)).join('\r\n\r\n'), name);
      let blob;
      if (format === 'xlsx') blob = await toExcel(list);
      else if (format === 'jpg') blob = await new Promise(done => draw(list, Infinity)[0].toBlob(done, 'image/jpeg', 0.92));
      else {
        await afmLoadLib(['pdf']);
        const doc = new window.jspdf.jsPDF({orientation:'landscape', unit:'px', format:[1754, 1240], compress:true});
        draw(list, 1240).forEach((c, i) => { if (i) doc.addPage(); doc.addImage(c.toDataURL('image/jpeg', 0.9), 'JPEG', 0, 0, 1754, 1240); });
        blob = doc.output('blob');
      }
      await saveFileToDevice(blob, `${name}.${format}`, 'Report exported');
    } catch (err) { alert('Export failed: ' + err.message); }
  }

  document.addEventListener('click', e => {
    const b = e.target.closest?.('#reports-root button'); if (!b) return;
    const {g, k, x} = b.dataset;
    if (x) return run(x.split('-')[0], x.endsWith('-all'));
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
