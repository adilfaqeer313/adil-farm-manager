'use strict';
// Reports hub: readable farm summaries with matching, mobile-friendly exports.
(function () {
  const GROUPS = {
    'Summaries': {fieldPL:'Field profit and loss',khataBalances:'Khata party balances',bankBalances:'Bank balances'},
    'Operations': {activities:'Activity ledger',tasks:'Tasks',reminders:'Reminders',notes:'Notebook',wxActionLog:'Weather actions'},
    'Crops & fields': {cycles:'Crop cycles',fields:'Fields',crops:'Crops',cycleCostLog:'Crop cost log',cropSeasonPlans:'Season plans',fertPlans:'Fertiliser plans',irrPlans:'Irrigation plans',pestPlans:'Pest plans',fieldObservations:'Field observations',cropCalendarEvents:'Crop calendar'},
    'Harvest': {harvestLogs:'Harvest log',harvestDist:'Harvest distribution',harvestSacLogs:'Sack weighing',harvestLots:'Harvest lots',harvestSales:'Harvest sales',cottonPickings:'Cotton pickings',cottonPickerPayments:'Picker payments',grainEntries:'Seed and grain'},
    'Finance': {khataParties:'Khata parties',khataEntries:'Khata entries',loans:'Loans',repayments:'Loan repayments',receivables:'Receivables',receivablePayments:'Receipts',bankAccounts:'Bank accounts',bankTransactions:'Bank transactions',bankReconciliations:'Bank reconciliations',personalExpenses:'Personal expenses'},
    'Partners': {partners:'Partners',settlements:'Settlements',partnerAdjustments:'Adjustments',partnerClosures:'Closures'},
    'Stock & water': {inventory:'Inventory',inputPurchases:'Input purchases',inputCatalog:'Input catalogue',priceRounds:'Price rounds',tubewells:'Tubewells',tubewellLogs:'Tubewell log'},
    'Livestock & audit': {livestockEvents:'Livestock events',auditTrail:'Audit trail'}
  };
  const INFO = {
    fieldPL:'Recorded sales and costs assigned to fields, with net per acre and linked harvest yield. Farm-wide or unlinked amounts are kept in their own row.',
    khataBalances:'A party position is signed: positive means they owe the farm; negative means the farm owes them. The end date sets the balance snapshot.',
    bankBalances:'Balances include opening entries and recorded bank movements through the selected end date. The start date does not change a balance snapshot.',
    activities:'The farm activity ledger. Money sales and money costs are summarized separately; physical quantities stay in their own records.',
    cycles:'Crop cycle records, including their crop, field, sowing and season details.',
    harvestLogs:'Recorded harvest weights converted to kilograms and maunds where the entry includes a supported weight or unit.',
    harvestSales:'Recorded produce sales and their sale details. Compare sale dates and recorded quantities with the harvest register.',
    cottonPickings:'Cotton picked by date, field and picker. Kilograms are summarized separately from picker payments.',
    cottonPickerPayments:'Picker payments and the linked cotton weights included in each payment.',
    khataEntries:'Individual party-ledger entries. The sign, mode and date show what was given, received or adjusted.',
    bankTransactions:'Recorded money movements, including opening balances. Review account, movement type, date and description together.',
    inventory:'Current stock records. This is a snapshot; the date filter does not change current quantities.',
    fields:'Field master records. This list is a current setup snapshot, not a dated activity report.',
    crops:'Crop master records. This list is a current setup snapshot, not a dated activity report.',
    partners:'Partner master records. This list is a current setup snapshot, not a dated activity report.',
    khataParties:'Party master records. Use Party balances for dated balances and positions.',
    bankAccounts:'Bank account master records. Use Bank balances for dated account positions.',
    inputCatalog:'Input catalogue setup records; this is not a purchase history.',
    tubewells:'Tubewell setup records; use the tubewell log for dated activity.',
    tubewellLogs:'Recorded tubewell operations, readings and usage notes by date.',
    inputPurchases:'Recorded input purchases. Compare the item, quantity, unit and paid amount before evaluating cost.',
    cycleCostLog:'Crop-cycle cost entries. Review the amount and unit together because entries may include different types of costs.',
    cropSeasonPlans:'Saved crop-season plans and their planned dates, fields and assumptions.',
    fertPlans:'Saved fertiliser plans and their crop, stage and application details.',
    irrPlans:'Saved irrigation plans and their timing and field details.',
    pestPlans:'Saved pest plans and their target, timing and treatment details.',
    fieldObservations:'Farmer-recorded field observations, notes and dates.',
    cropCalendarEvents:'Crop calendar events saved for crop cycles and fields.',
    wxActionLog:'Weather-related actions recorded by the farm. This is a log of actions, not an automatic weather assessment.',
    harvestDist:'Harvest distribution records. Review the crop, weights and parties together.',
    harvestSacLogs:'Sack-weighing records. Compare sack counts, average weight and total weight.',
    harvestLots:'Harvest lots and their recorded weights and distribution details.',
    grainEntries:'Seed and grain records with their recorded quantities and dates.',
    settlements:'Partner settlements recorded by date and method; grain transfers may have no cash value.',
    partnerAdjustments:'Manual partner balance adjustments. Check the note and date for the reason.',
    partnerClosures:'Partner balance closure records and their final amounts.',
    loans:'Loan records and terms. Repayments are listed in a separate report.',
    repayments:'Recorded loan repayments by date and amount.',
    receivables:'Amounts recorded as due to the farm. Receipts are listed separately.',
    receivablePayments:'Receipts recorded against receivables.',
    bankReconciliations:'Bank reconciliation records and their statement dates and status.',
    personalExpenses:'Private personal expense records, separate from farm operating costs.',
    reminders:'Farm reminders and due dates.',
    tasks:'Farm tasks, their status, owner and due dates.',
    notes:'Farm notebook records and their dates.',
    livestockEvents:'Livestock events and recorded costs, treatments or notes.',
    auditTrail:'Record change history for review and traceability.',
    priceRounds:'Saved market price checks and the dates they were recorded.'
  };
  const KEY_BY_TITLE = new Map(Object.values(GROUPS).flatMap(group=>Object.entries(group).map(([key,title])=>[title,key])));
  const infoForTitle = title => INFO[KEY_BY_TITLE.get(title)] || 'Review the saved farm records and their dates and details.';
  const DATELESS = new Set(['fields','crops','partners','khataParties','bankAccounts','inventory','inputCatalog','tubewells']);
  const GROUP_TOTALS = {
    fieldPL:['revenueAmount','expenseAmount','netAmount','yieldMaunds'],
    khataBalances:['netAmount'],
    bankBalances:['closingAmount'],
    harvestLogs:['totalKg','totalMaunds'],
    harvestSacLogs:['weightKg'],
    cottonPickings:['weightKg'],
    cottonPickerPayments:['amount','totalKg'],
    grainEntries:['kg']
  };
  const ROW_NOUN = {fieldPL:['field','fields'],khataBalances:['party balance','party balances'],bankBalances:['bank account','bank accounts'],fields:['field','fields'],crops:['crop','crops'],partners:['partner','partners'],khataParties:['party','parties'],bankAccounts:['bank account','bank accounts'],activities:['activity entry','activity entries']};
  const st = {group:'Summaries',key:'fieldPL',from:'',to:'',q:'',by:'',limit:60,view:'builder'};
  const num = n => Math.round((Number(n) || 0) * 100) / 100;
  const dateOf = r => String(r.date || r.startDate || r.sowingDate || r.dueDate || r.start || r.createdAt || '').slice(0, 10);
  const isDate = d => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
  const inRange = r => {
    const d = dateOf(r);
    if(!st.from && !st.to) return true;
    return isDate(d) && (!st.from || d >= st.from) && (!st.to || d <= st.to);
  };
  const invalidRange = () => !!(st.from && st.to && st.from > st.to);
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
    khataBalances() {
      return (S.khataParties || []).map(p => {
        let balance;
        if(!st.to) balance = khBalance(p.id);
        else {
          const opening = !p.openingDate || p.openingDate <= st.to ? Number(p.openingBalance) || 0 : 0;
          balance = opening + (S.khataEntries || []).filter(e => String(e.partyId) === String(p.id) && isDate(e.date) && e.date <= st.to).reduce((sum, e) => sum + khSigned(e), 0);
        }
        return {party:p.name, netAmount:num(balance), position:khBalanceText(balance)};
      });
    },
    bankBalances: () => (S.bankAccounts || []).map(a => {
      const transactions = (S.bankTransactions || []).filter(tx => String(tx.accountId) === String(a.id));
      const balance = st.to
        ? transactions.filter(tx => isDate(tx.date) && tx.date <= st.to).reduce((sum,tx) => sum + bankTransactionEffect(tx),0)
        : bankAccountBalance(a.id);
      return {account:a.name || a.bankName || a.title, asOf:st.to || 'Current', closingAmount:num(balance)};
    })
  };
  const rowsOf = k => COMPUTED[k] ? COMPUTED[k]() : ((k === 'livestockEvents' ? S.livestock?.events : S[k]) || []).filter(r => r && typeof r === 'object' && !r.voidedAt);
  const label = k => ({field:'Field',fieldPL:'Field profit and loss',netAmount:'Net amount',revenueAmount:'Revenue',expenseAmount:'Expenses',netPerAcre:'Net per acre',yieldMaunds:'Yield (maunds)',closingAmount:'Closing balance',totalKg:'Total (kg)',totalMaunds:'Total (maunds)',asOf:'Balance as of',party:'Party',account:'Account',records:'Records'})[k] || k.replace(/Ids?$/, '').replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase());
  function names() {
    const map = new Map();
    for (const k of ['fields','partners','crops','cycles','tubewells','khataParties','bankAccounts','inventory'])
      for (const r of S[k] || []) if (r?.id != null) map.set(String(r.id), r.name || r.title || [r.crop, r.season, r.year].filter(Boolean).join(' '));
    return map;
  }
  function table(key) {
    const source = rowsOf(key), nameMap = names();
    const name = v => (v && typeof v === 'object') ? (v.name || v.item || Object.entries(v).filter(([, x]) => typeof x !== 'object').map(([k, x]) => label(k) + ': ' + x).join(', ')) : (nameMap.get(String(v)) || v);
    const sourceCols = [...new Set(source.flatMap(Object.keys))].filter(c => c !== 'id' && !c.startsWith('_'));
    let cols = sourceCols.slice();
    if(key === 'harvestLogs') cols = [...cols.filter(c => !['totalKg','totalMaunds'].includes(c)), 'totalKg', 'totalMaunds'];
    const mapped = source.map(r => {
      const row = Object.fromEntries(sourceCols.map(c => {
        const v = r[c]; return [c, v == null ? '' : Array.isArray(v) ? v.map(name).join(', ') : name(v)];
      }));
      if(key === 'harvestLogs') { const kg = harvestTotalKg(r); row.totalKg = num(kg); row.totalMaunds = num(kg / AFM_KG_PER_MAUND); }
      return {source:r, row};
    });
    const filtered = mapped.filter(({source:r}) => DATELESS.has(key) || COMPUTED[key] || inRange(r)).filter(({row}) => !st.q || Object.values(row).join(' ').toLowerCase().includes(st.q.toLowerCase()));
    const dataRows = filtered.map(x => x.row);
    let data = dataRows;
    let totals = {};
    if(st.by && cols.includes(st.by)) {
      const groups = new Map();
      for(const r of dataRows) { const k = r[st.by] || '(blank)'; if(!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
      const sums = (GROUP_TOTALS[key] || []).filter(c=>cols.includes(c));
      const activitySums = key === 'activities' ? ['moneySales','moneyCosts','moneyNet'] : [];
      data = [...groups].map(([group, rows]) => {
        const out = {[st.by]:group,records:rows.length};
        sums.forEach(c=>out[c]=num(rows.reduce((sum,r)=>sum+(Number(r[c])||0),0)));
        if(key === 'activities') {
          const original = filtered.filter(x => String(x.row[st.by] || '(blank)') === String(group)).map(x=>x.source).filter(a=>typeof afmIsMoneyActivity==='function'&&afmIsMoneyActivity(a));
          out.moneySales=num(original.filter(a=>a.type==='Sale').reduce((sum,a)=>sum+(Number(a.amount)||0),0));
          out.moneyCosts=num(original.filter(a=>a.type!=='Sale').reduce((sum,a)=>sum+(Number(a.amount)||0),0));
          out.moneyNet=num(out.moneySales-out.moneyCosts);
        }
        return out;
      });
      cols = [st.by,'records',...sums,...activitySums];
      totals.records=data.reduce((sum,r)=>sum+(Number(r.records)||0),0);
      sums.concat(activitySums).forEach(c=>totals[c]=num(data.reduce((sum,r)=>sum+(Number(r[c])||0),0)));
    } else data.sort((a,b) => dateOf(b).localeCompare(dateOf(a)));
    if(key === 'fieldPL' && !st.by) for(const c of ['revenueAmount','expenseAmount','netAmount','yieldMaunds']) totals[c] = num(dataRows.reduce((s,r) => s + (Number(r[c]) || 0), 0));
    if(key === 'khataBalances' && !st.by) totals.netAmount = num(dataRows.reduce((s,r) => s + (Number(r.netAmount) || 0), 0));
    if(key === 'bankBalances' && !st.by) totals.closingAmount = num(dataRows.reduce((s,r) => s + (Number(r.closingAmount) || 0), 0));
    const moneyActivities = key === 'activities' ? filtered.map(x => x.source).filter(a => typeof afmIsMoneyActivity === 'function' && afmIsMoneyActivity(a)) : [];
    const noun = ROW_NOUN[key] || ['record','records'];
    const metrics = [{label:st.by?'Matching source records':key==='fieldPL'?'Field rows (includes unlinked costs)':key==='khataBalances'?'Party balances':key==='bankBalances'?'Bank accounts':key==='activities'?'Activity entries':'Matching records', value:String(filtered.length)}];
    if(key === 'fieldPL' && !st.by) {
      metrics.push({label:'Revenue recorded',value:money(num(totals.revenueAmount))},{label:'Expenses recorded',value:money(num(totals.expenseAmount))},{label:'Net recorded',value:money(num(totals.netAmount))},{label:'Harvest yield',value:`${num(totals.yieldMaunds).toLocaleString()} maunds`});
    } else if(key === 'khataBalances' && !st.by) metrics.push({label:'Combined net position',value:money(totals.netAmount)});
    else if(key === 'bankBalances' && !st.by) metrics.push({label:'Combined closing balance',value:money(totals.closingAmount)});
    else if(key === 'activities' && moneyActivities.length) {
      const revenue = moneyActivities.filter(a => a.type === 'Sale').reduce((s,a) => s + (Number(a.amount) || 0), 0);
      const expenses = moneyActivities.filter(a => a.type !== 'Sale').reduce((s,a) => s + (Number(a.amount) || 0), 0);
      metrics.push({label:'Money sales',value:money(revenue)},{label:'Money costs',value:money(expenses)},{label:'Money net',value:money(revenue-expenses)});
    } else if(key === 'harvestLogs') {
      const kg = filtered.reduce((s,x) => s + harvestTotalKg(x.source), 0);
      metrics.push({label:'Recorded harvest',value:`${num(kg).toLocaleString()} kg · ${num(kg/AFM_KG_PER_MAUND).toLocaleString()} maunds`});
    } else if(key === 'cottonPickings') {
      const kg = filtered.reduce((s,x) => s + (Number(x.source.weightKg) || 0), 0);
      metrics.push({label:'Cotton picked',value:`${num(kg).toLocaleString()} kg`});
    } else if(key === 'cottonPickerPayments') {
      const amount = filtered.reduce((s,x) => s + (Number(x.source.amount) || 0), 0);
      metrics.push({label:'Picker payments recorded',value:money(amount)});
    } else if(key === 'harvestSales') {
      const kg=filtered.reduce((sum,x)=>sum+(Number(x.source.netKg)||0),0);
      const amount=filtered.reduce((sum,x)=>sum+(Number(x.source.amount)||0),0);
      const due=filtered.reduce((sum,x)=>sum+Math.max(0,(Number(x.source.amount)||0)-(Number(x.source.received)||0)),0);
      metrics.push({label:'Produce sold',value:`${num(kg).toLocaleString()} kg`},{label:'Sales recorded',value:money(amount)},{label:'Balance not marked received',value:money(due)});
    } else if(key === 'cycles') {
      const active=filtered.filter(x=>x.source.status!=='completed').length, complete=filtered.length-active;
      metrics.push({label:'Active cycles',value:String(active)},{label:'Completed cycles',value:String(complete)});
    } else if(key === 'tasks') {
      const today=typeof todayStr==='function'?todayStr():new Date().toISOString().slice(0,10), pending=filtered.filter(x=>x.source.status==='pending').length;
      const done=filtered.filter(x=>x.source.status==='done').length;
      const overdue=filtered.filter(x=>x.source.status==='pending'&&isDate(dateOf(x.source))&&dateOf(x.source)<today).length;
      metrics.push({label:'Pending tasks',value:String(pending)},{label:'Completed tasks',value:String(done)},{label:'Past due',value:String(overdue)});
    } else if(key === 'reminders') {
      const today=typeof todayStr==='function'?todayStr():new Date().toISOString().slice(0,10), open=filtered.filter(x=>!x.source.done).length;
      const overdue=filtered.filter(x=>!x.source.done&&isDate(dateOf(x.source))&&dateOf(x.source)<today).length;
      metrics.push({label:'Open reminders',value:String(open)},{label:'Past due',value:String(overdue)});
    } else if(key === 'inventory') {
      const low=filtered.filter(x=>Number(x.source.minQty)>0&&Number(x.source.qty)<=Number(x.source.minQty)).length;
      metrics.push({label:'Current stock lines',value:String(filtered.length)},{label:'At/below reorder level',value:String(low)});
    }
    let undatedExcluded = !DATELESS.has(key) && !COMPUTED[key] && (st.from || st.to) ? mapped.filter(x => !isDate(dateOf(x.source))).length : 0;
    if(key === 'khataBalances' && st.to) undatedExcluded = (S.khataEntries || []).filter(e => !isDate(e.date)).length;
    if(key === 'bankBalances' && st.to) undatedExcluded = (S.bankTransactions || []).filter(tx => !isDate(tx.date)).length;
    return {cols, all:sourceCols, totals, data, count:data.length, matchedCount:filtered.length, grouped:!!(st.by && sourceCols.includes(st.by)), metrics, undatedExcluded, noun};
  }
  function money(value) {
    const currency = typeof afmCurrencyLabel === 'function' ? afmCurrencyLabel() : 'Rs';
    return `${currency} ${Number(value || 0).toLocaleString('en-US',{minimumFractionDigits:0,maximumFractionDigits:2})}`;
  }
  const cell = v => { let s = String(v ?? ''); if (/^[=+\-@]/.test(s) && !Number.isFinite(Number(s))) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  const csvOf = t => [t.cols.map(label), ...t.data.map(r => t.cols.map(c => r[c]))].map(r => r.map(cell).join(',')).join('\r\n');
  const row = html => `<div class="reports-chip-row">${html}</div>`;
  const chip = (attr, val, text, on) => `<button type="button" class="reports-chip${on ? ' is-active' : ''}" aria-pressed="${on}" data-${attr}="${esc(val)}">${text}</button>`;

  function render() {
    const root = document.getElementById('reports-root'); if(!root) return;
    const t = table(st.key), title = GROUPS[st.group]?.[st.key] || 'Farm report', info = INFO[st.key] || 'Review the recorded rows and their details for the selected date period.';
    const invalid = invalidRange(), max = st.limit;
    const options = t.all.map(c => `<option value="${esc(c)}"${st.by === c ? ' selected' : ''}>${esc(label(c))}</option>`).join('');
    const metrics = t.metrics.map((m,i) => `<div class="reports-metric${i===0?' reports-metric-count':''}"><span>${esc(m.label)}</span><b>${esc(m.value)}</b></div>`).join('');
    const totalsHtml = Object.keys(t.totals).length ? `<tfoot><tr>${t.cols.map((c,i)=>`<th${i===0?' class="reports-sticky-col"':''}>${i===0?'Total':c in t.totals?esc(String(t.totals[c])):''}</th>`).join('')}</tr></tfoot>` : '';
    const tableHtml = t.data.length ? `<div class="reports-table-wrap" role="region" aria-label="${esc(title)} table. Scroll sideways to see more columns." tabindex="0"><table class="reports-table"><thead><tr>${t.cols.map((c,i) => `<th${i===0?' class="reports-sticky-col"':''}>${esc(label(c))}</th>`).join('')}</tr></thead><tbody>${t.data.slice(0,max).map(r => `<tr>${t.cols.map((c,i) => `<td${i===0?' class="reports-sticky-col"':''}>${esc(String(r[c] ?? ''))}</td>`).join('')}</tr>`).join('')}</tbody>${totalsHtml}</table></div>` : `<div class="reports-empty" role="status"><b>${invalid?'Check the date range':'No matching records'}</b><span>${invalid?'The start date must be before or the same as the end date.':'Try another report or clear some filters. This report shows saved farm records only.'}</span></div>`;
    root.innerHTML = `<div class="reports-wrap">
      ${row(Object.keys(GROUPS).map(g => chip('g',g,esc(g),g===st.group)).join(''))}
      ${row(Object.entries(GROUPS[st.group] || {}).map(([k,n]) => chip('k',k,esc(n),k===st.key)).join(''))}
      <section class="reports-summary" aria-labelledby="reports-selected-title">
        <div class="reports-selected-copy"><span class="reports-eyebrow">${esc(st.group)}</span><h2 id="reports-selected-title">${esc(title)}</h2><p>${esc(info)}</p></div>
        <div class="reports-metrics">${metrics}</div>
      </section>
      <section class="reports-controls" aria-label="Report filters">
        <label class="reports-field"><span>From</span><input type="date" class="fi" data-f="from" value="${esc(st.from)}" aria-label="Filter report from date"></label>
        <label class="reports-field"><span>To</span><input type="date" class="fi" data-f="to" value="${esc(st.to)}" aria-label="Filter report to date"></label>
        <label class="reports-field reports-search"><span>Search this report</span><input type="search" class="fi" data-f="q" value="${esc(st.q)}" placeholder="Field, crop, note…" aria-label="Search this report"></label>
        <label class="reports-field"><span>Group rows by</span><select class="fsel" data-f="by" aria-label="Group report rows by"><option value="">No grouping</option>${options}</select></label>
        <button type="button" class="reports-reset" data-reset="1">Clear filters</button>
      </section>
      <div class="reports-period-note">${DATELESS.has(st.key)?'This is a current setup snapshot; dates do not change it.':st.key==='khataBalances'||st.key==='bankBalances'?'Balance reports use the selected end date as a snapshot date.':'Exports follow the selected date range, search and grouping.'}${t.undatedExcluded?` ${t.undatedExcluded} undated record${t.undatedExcluded===1?' was':'s were'} left out of this period.`:''}</div>
      ${invalid?'<div class="reports-error" role="alert">The start date must be before or the same as the end date.</div>':''}
      <section class="reports-data" aria-label="Report records">
        <div class="reports-data-head"><b aria-live="polite">${invalid?'Date range needs attention':t.grouped?`${t.count.toLocaleString()} groups · ${t.matchedCount.toLocaleString()} matching records`:`${t.count.toLocaleString()} ${t.noun[t.count===1?0:1]} in report`}</b><span>${st.by?`Grouped by ${esc(label(st.by))}`:'Use the table horizontally on a phone to see every column.'}</span></div>
        ${tableHtml}
        ${t.data.length>max?`<div class="reports-period-note">Totals include all ${t.data.length.toLocaleString()} matching rows; the table currently shows ${max}.</div>`:''}
        ${t.data.length>max?`<button type="button" class="reports-more" data-more="1">Show next ${Math.min(60,t.data.length-max)} rows <span>(${max} of ${t.data.length.toLocaleString()} shown)</span></button>`:''}
      </section>
      <section class="reports-export" aria-label="Export selected report">
        <div><b>Export this report</b><span>Includes the visible filters and the complete matching record set.</span></div>
        <div class="reports-export-buttons">${[['xlsx','Excel'],['pdf','PDF'],['jpg','JPEG'],['csv','CSV']].map(([f,n])=>`<button type="button" data-x="${f}" ${invalid?'disabled':''}><span aria-hidden="true">${f==='xlsx'?'▦':f==='pdf'?'▤':f==='jpg'?'▧':'≡'}</span>${n}</button>`).join('')}</div>
      </section>
      <section class="reports-export reports-export-all" aria-label="Export all reports">
        <div><b>Export all reports</b><span>One workbook or a multi-page PDF. JPEG is available for the selected report above.</span></div>
        <div class="reports-export-buttons">${[['xlsx-all','Excel'],['pdf-all','PDF']].map(([f,n])=>`<button type="button" data-x="${f}" ${invalid?'disabled':''}><span aria-hidden="true">${f.startsWith('xlsx')?'▦':'▤'}</span>${n}</button>`).join('')}</div>
      </section>
    </div>`;
    setView(st.view);
  }
  function setView(view) {
    st.view = view === 'overview' ? 'overview' : 'builder';
    const overview = document.getElementById('reports-overview'), builder = document.getElementById('reports-builder');
    const tabs = document.querySelectorAll('[data-report-view]');
    if(overview) overview.hidden = st.view !== 'overview';
    if(builder) builder.hidden = st.view !== 'builder';
    tabs.forEach(tab => { const active = tab.dataset.reportView === st.view; tab.setAttribute('aria-selected',String(active)); tab.classList.toggle('is-active',active); });
  }
  function collect(all) {
    if(!all) return [[GROUPS[st.group][st.key], table(st.key)]];
    const by = st.by, q = st.q; st.by = st.q = '';
    const out = Object.values(GROUPS).flatMap(g => Object.entries(g)).map(([k,n]) => [n,table(k)]).filter(([,t])=>t.count);
    st.by = by; st.q = q;
    return out;
  }
  const period = () => st.from&&st.to?`${st.from} through ${st.to}`:st.from?`From ${st.from} onward`:st.to?`Through ${st.to}`:'All dates (no date filter)';
  const filterDescription = all => `${period()}${all?' · all matching reports':st.q?` · search: ${st.q}`:''}${!all&&st.by?` · grouped by ${label(st.by)}`:''}`;
  const totalRow = t => t.cols.map((c,i) => c in t.totals ? t.totals[c] : i ? '' : 'Total');
  function safeSheetName(value,used) {
    let base = value.replace(/[\[\]:*?/\\]/g,'').slice(0,31) || 'Report', name = base, n = 2;
    while(used.has(name.toLowerCase())) { const suffix = ` ${n++}`; name = base.slice(0,31-suffix.length) + suffix; }
    used.add(name.toLowerCase()); return name;
  }
  async function toExcel(list, all) {
    await afmLoadLib(['xlsx']);
    const wb = XLSX.utils.book_new(), used = new Set();
    const overview = [['Farm report export'],['Date period',period()],['Filters',filterDescription(all)],['Generated',new Date().toISOString()],[],['Report', 'Rows in report','Summary']];
    list.forEach(([n,t]) => overview.push([n,t.count,t.metrics.map(m=>`${m.label}: ${m.value}`).join(' · ')]));
    const overviewSheet = XLSX.utils.aoa_to_sheet(overview);
    overviewSheet['!cols'] = [{wch:32},{wch:20},{wch:74}];
    XLSX.utils.book_append_sheet(wb,overviewSheet,safeSheetName('Overview',used));
    list.forEach(([n,t]) => {
      const body = t.data.map(r => t.cols.map(c => typeof r[c] === 'number' ? r[c] : r[c]));
      const header = [['Report',n],['Purpose',infoForTitle(n)],['Date period',period()],['Filters',filterDescription(all)],['Rows in report',t.count],['Summary',t.metrics.map(m=>`${m.label}: ${m.value}`).join(' · ')],[],t.cols.map(label)];
      const ws = XLSX.utils.aoa_to_sheet([...header,...body,...(Object.keys(t.totals).length?[[],totalRow(t)]:[])]);
      ws['!cols'] = t.cols.map(c => ({wch:Math.min(36,Math.max(14,label(c).length+4))}));
      XLSX.utils.book_append_sheet(wb,ws,safeSheetName(n,used));
    });
    return new Blob([XLSX.write(wb,{type:'array',bookType:'xlsx'})],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  }
  function draw(list,maxH,all=false) {
    const W=1754,M=40,LH=24,ctx=document.createElement('canvas').getContext('2d');
    const font=bold=>`${bold?'bold ':''}18px sans-serif`;
    const wrap=(v,w)=>{ const lines=['']; for(const ch of String(v??'')){const i=lines.length-1;if(lines[i]&&ctx.measureText(lines[i]+ch).width>w){const cut=lines[i].lastIndexOf(' ')+1;if(cut){lines.push(lines[i].slice(cut)+ch);lines[i]=lines[i].slice(0,cut);}else lines.push(ch);}else lines[i]+=ch;}return lines; };
    const pages=[[]];let y=M;
    const line=(cells,bold)=>{ctx.font=font(bold);const w=(W-2*M)/Math.max(cells.length,1),text=cells.map(v=>wrap(v,w-12));return {text,w,bold,h:Math.max(1,...text.map(a=>a.length))*LH+8};};
    const add=(block,repeat)=>{if(y+block.h>maxH-M&&y>M){pages.push([]);y=M;(repeat||[]).forEach(b=>{pages[pages.length-1].push({...b,y});y+=b.h;});}pages[pages.length-1].push({...block,y});y+=block.h;};
    if(!list.length) add(line(['No reports have matching records for this date range.'],false));
    list.forEach(([n,t])=>{
      const tableWidth=Math.max(t.cols.length,1), chunks=[];
      for(let i=0;i===0||i<tableWidth-1;i+=6) chunks.push(i);
      if(!chunks.length) chunks.push(0);
      chunks.forEach(i=>{
        const pick=row=>row.length?[row[0],...row.slice(i+1,i+7)]:['No matching records'];
        const head=line(pick(t.cols.map(label)),true), title=line([`${n} · ${t.grouped?`${t.count} groups · ${t.matchedCount} records`:`${t.count} ${t.noun[t.count===1?0:1]}`}`],true), sub=line([infoForTitle(n),filterDescription(all)],false);
        const summary=line([t.metrics.map(m=>`${m.label}: ${m.value}`).join(' · ')],true), repeat=[title,summary,head];
        add(title);add(sub);add(summary);add(head);
        t.data.forEach(r=>add(line(pick(t.cols.map(c=>r[c])),false),repeat));
        if(Object.keys(t.totals).length)add(line(pick(totalRow(t)),true),repeat);
        y+=24;
      });
    });
    const height=maxH===Infinity?y+M:maxH;
    if(height>16000) throw new Error('This report is too long for one JPEG image. Narrow the dates or export it as PDF or Excel.');
    return pages.map(blocks=>{const c=document.createElement('canvas');c.width=W;c.height=height;const g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,W,height);g.fillStyle='#111';g.textBaseline='top';blocks.forEach(b=>{g.font=font(b.bold);b.text.forEach((a,i)=>a.forEach((s,j)=>g.fillText(s,M+i*b.w,b.y+j*LH)));g.fillRect(M,b.y+b.h-5,W-2*M,.5);});return c;});
  }
  async function run(format,all) {
    if(invalidRange()) return;
    try {
      const list=collect(all), name='farm-'+(all?'all-reports':st.key);
      if(format==='csv') {
        const preamble=[['Report export',all?'All reports':list[0]?.[0]||'Farm report'],['Date period',period()],['Filters',filterDescription(all)],['Generated',new Date().toISOString()],[]].map(r=>r.map(cell).join(',')).join('\r\n');
        return saveFileToDevice(new Blob(['\ufeff'+preamble+'\r\n\r\n'+list.map(([n,t])=>cell(n)+'\r\n'+t.metrics.map(m=>[cell(m.label),cell(m.value)].join(',')).join('\r\n')+'\r\n'+csvOf(t)).join('\r\n\r\n')],{type:'text/csv'}),name+'.csv','Report exported');
      }
      let blob;
      if(format==='xlsx') blob=await toExcel(list,all);
      else if(format==='jpg') blob=await new Promise((resolve,reject)=>{try{const canvas=draw(list,Infinity,false)[0];canvas.toBlob(b=>b?resolve(b):reject(new Error('The image could not be created.')), 'image/jpeg',.92);}catch(e){reject(e);}});
      else {
        await afmLoadLib(['pdf']);
        const doc=new window.jspdf.jsPDF({orientation:'landscape',unit:'px',format:[1754,1240],compress:true});
        draw(list,1240,all).forEach((c,i)=>{if(i)doc.addPage();doc.addImage(c.toDataURL('image/jpeg',.9),'JPEG',0,0,1754,1240);});
        blob=doc.output('blob');
      }
      await saveFileToDevice(blob,`${name}.${format}`,'Report exported');
    } catch(err) { alert('Export failed: '+err.message); }
  }
  document.addEventListener('click',e=>{
    const tab=e.target.closest?.('[data-report-view]'); if(tab){setView(tab.dataset.reportView);return;}
    const b=e.target.closest?.('#reports-root button');if(!b)return;
    if(b.dataset.x)return run(b.dataset.x.split('-')[0],b.dataset.x.endsWith('-all'));
    if(b.dataset.reset){st.from=st.to=st.q=st.by='';st.limit=60;render();return;}
    if(b.dataset.more){st.limit+=60;render();return;}
    if(b.dataset.g){st.group=b.dataset.g;st.key=Object.keys(GROUPS[st.group])[0];}
    else if(b.dataset.k)st.key=b.dataset.k;
    st.by=st.q='';st.limit=60;render();
  });
  document.addEventListener('input',e=>{
    const f=e.target.closest?.('#reports-root [data-f="q"]');if(!f)return;
    st.q=f.value;const cursor=f.selectionStart;render();const next=document.querySelector('#reports-root [data-f="q"]');if(next){next.focus();next.setSelectionRange(cursor,cursor);}
  });
  document.addEventListener('change',e=>{
    const f=e.target.closest?.('#reports-root [data-f]');if(!f||f.dataset.f==='q')return;
    st[f.dataset.f]=f.value;st.limit=60;render();
  });
  document.addEventListener('keydown',e=>{
    const tabs=[...document.querySelectorAll('[data-report-view]')], current=e.target.closest?.('[data-report-view]');
    if(!current||!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
    e.preventDefault();
    const index=tabs.indexOf(current), next=e.key==='Home'?tabs[0]:e.key==='End'?tabs[tabs.length-1]:tabs[(index+(e.key==='ArrowRight'?1:tabs.length-1))%tabs.length];
    next.focus();setView(next.dataset.reportView);
  });
  window.afmReports={render,showView:setView};
})();
