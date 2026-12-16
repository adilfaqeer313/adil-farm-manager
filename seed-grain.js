/* ================================================================
   SEED & GRAIN IN KG
   Seed that a partner (or You) puts in from his own stock is never priced. It is recorded in kg,
   and at harvest the same kg are taken back from the heap BEFORE the rest is divided by shares.
   Grain expenses (thresher, pickers, transport paid in grain) work the same way, and every
   partner bears them through the crop shares because they come off the heap first.

     S.grainEntries   [{id, kind:'seed'|'expense', date, cropId, crop, cycleId, fieldIds, fields,
                        partnerId (seed: who gave it, or 'owner'), payee (expense: who was paid), kg, note,
                        settleInMoney (seed only: the part not covered by the harvest is paid in money)}]
     activity.grainDeductions   [{entryId, kg}] on a Harvest entry = kg of THAT entry used for the record.

   Nothing here is stored twice. "Taken back" is always counted from the harvest entries, so deleting
   a harvest entry or a record can never leave a stale number behind. The kg math itself
   (afmDeductedKg / afmNetKg / afmGrainKeyOf) lives in app.js, and harvest-flow.js uses the net kg
   for sales, lots and settlement.
   ================================================================ */

function sgRound(n) { return Math.round((Number(n) || 0) * 1000) / 1000; }
function sgKg(n) { return (Math.round((Number(n) || 0) * 10) / 10).toLocaleString('en-US'); }
function sgEntries(kind) { return (S.grainEntries || []).filter(e => !kind || e.kind === kind); }
function sgFindEntry(id) { return (S.grainEntries || []).find(e => e.id === id) || null; }

// The heap (crop cycle, or crop when there is no cycle) an entry belongs to; same keys as the grain stock rows
function sgKeyOfEntry(e) {
  const cyc = e && e.cycleId ? (S.cycles || []).find(c => String(c.id) === String(e.cycleId)) : null;
  if(cyc) return 'c:' + cyc.id;
  return e && e.cropId ? 'k:id:' + e.cropId : 'k:label:' + ((e && e.crop) || 'Unknown');
}
function sgHarvestActs() {
  return (S.activities || []).filter(a => a.type === 'Harvest' && a.unit === 'Maund' && Number(a.amount) > 0);
}
function sgTakenKg(entryId) {
  let n = 0;
  (S.activities || []).forEach(a => afmDeductionList(a).forEach(d => { if(d.entryId === entryId) n += Number(d.kg); }));
  return sgRound(n);
}
function sgStatus(e) {
  const taken = sgTakenKg(e.id);
  const left = sgRound(Math.max(0, (Number(e.kg) || 0) - taken));
  return {taken, left, complete: left <= 0.0005};
}
// Seed that the harvest could not cover and was agreed to be paid in money (used by hfPositions)
function sgShortfallsFor(key) {
  return sgEntries('seed').filter(e => e.settleInMoney && sgKeyOfEntry(e) === key)
    .map(e => ({entryId: e.id, partyId: String(e.partnerId || 'owner'), kg: sgStatus(e).left}))
    .filter(f => f.kg > 0.0005);
}
function sgPendingSeedFor(key) {
  return sgEntries('seed').filter(e => sgKeyOfEntry(e) === key && !e.settleInMoney && sgStatus(e).left > 0.0005);
}

// One account per heap: harvested, seed back, grain expenses, what is left to divide
function sgAccounts() {
  const map = {};
  const labels = {};
  if(typeof grainStockRows === 'function') grainStockRows().forEach(r => { labels[r.key] = r.label; });
  const get = (key, label) => map[key] || (map[key] = {key, label: labels[key] || label || key, grossKg: 0, deductedKg: 0, seed: [], expenses: []});
  sgHarvestActs().forEach(a => {
    const k = afmGrainKeyOf(a).key;
    const acc = get(k, a.crop || 'Unknown');
    acc.grossKg += afmGrossKg(a);
    acc.deductedKg += afmDeductedKg(a);
  });
  sgEntries().forEach(e => {
    const acc = get(sgKeyOfEntry(e), `${e.crop || 'Crop'} - ${(e.fields || []).join('+')}`);
    (e.kind === 'seed' ? acc.seed : acc.expenses).push({entry: e, status: sgStatus(e)});
  });
  return Object.values(map).map(a => Object.assign(a, {
    grossKg: sgRound(a.grossKg), deductedKg: sgRound(a.deductedKg), divisibleKg: sgRound(a.grossKg - a.deductedKg),
    seedKg: sgRound(a.seed.reduce((n, x) => n + Number(x.entry.kg), 0)),
    seedLeftKg: sgRound(a.seed.reduce((n, x) => n + x.status.left, 0)),
    expenseKg: sgRound(a.expenses.reduce((n, x) => n + Number(x.entry.kg), 0)),
    expenseLeftKg: sgRound(a.expenses.reduce((n, x) => n + x.status.left, 0)),
  })).filter(a => a.seed.length || a.expenses.length || a.deductedKg > 0).sort((x, y) => x.label.localeCompare(y.label));
}
function sgTotals() {
  const t = {seedKg: 0, seedTaken: 0, seedLeft: 0, expKg: 0, expTaken: 0, expLeft: 0, byParty: {}};
  sgEntries().forEach(e => {
    const st = sgStatus(e), kg = Number(e.kg) || 0;
    if(e.kind === 'seed') {
      t.seedKg += kg; t.seedTaken += st.taken; t.seedLeft += st.left;
      const id = String(e.partnerId || 'owner');
      const p = t.byParty[id] || (t.byParty[id] = {given: 0, taken: 0, left: 0});
      p.given += kg; p.taken += st.taken; p.left += st.left;
    } else { t.expKg += kg; t.expTaken += st.taken; t.expLeft += st.left; }
  });
  return t;
}

// ---------------------------------------------------------------- small helpers for the screens
function sgActTitle(a) {
  if(a.source === 'harvestSac') { const l = (S.harvestSacLogs || []).find(x => x.id === a.sourceId); return (l && l.seq) || 'Sac'; }
  if(a.source === 'cottonPicking') { const l = (S.cottonPickings || []).find(x => x.id === a.sourceId); return (l && l.picker) || 'Picker'; }
  return 'Manual harvest';
}
function sgEntryLabel(e) {
  return e.kind === 'seed' ? `${hfPartyName(e.partnerId || 'owner')}'s seed` : (e.payee || 'Grain expense');
}
// Note under a row of the Harvest Ledger
function sgRowNote(a) {
  const list = afmDeductionList(a);
  if(!list.length) return '';
  const parts = list.map(d => { const e = sgFindEntry(d.entryId); return e ? `${sgKg(d.kg)} kg ${e.kind === 'seed' ? 'seed back to ' + esc(hfPartyName(e.partnerId || 'owner')) : 'for ' + esc(e.payee || 'grain expense')}` : ''; }).filter(Boolean);
  return parts.length ? `<small style="color:#2e7d32;font-weight:700">🌱 ${parts.join(' · ')} · ${sgKg(afmNetKg(a))} kg left in the heap</small>` : '';
}
function sgRefresh() {
  _hfAm = null;
  if(typeof sgRenderLedgerSection === 'function') sgRenderLedgerSection();
  if(typeof hfRefreshViews === 'function') hfRefreshViews();
  if(typeof renderSettlementPage === 'function' && document.getElementById('page-settlement')?.classList.contains('active')) renderSettlementPage();
}

// ---------------------------------------------------------------- add / edit a record
let _sg = null;
function sgOpenEntry(kind, id) {
  const editing = id ? sgFindEntry(id) : null;
  kind = editing ? editing.kind : (kind === 'expense' ? 'expense' : 'seed');
  if(!(S.crops || []).length) { toast('Add your crops in Master Data first'); return; }
  const e = editing || {kind, date: todayStr(), cropId: '', cycleId: '', fieldIds: [], partnerId: 'owner', payee: '', kg: '', note: ''};
  _sg = {id: editing ? editing.id : '', kind};
  const seed = kind === 'seed';
  const cropOpts = (S.crops || []).map(c => `<option value="${esc(c.id)}" ${String(e.cropId) === String(c.id) ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  const fieldChecks = (S.fields || []).map(f => `<label style="display:flex;align-items:center;gap:8px;padding:5px 0;border-bottom:1px solid var(--g1);cursor:pointer"><input type="checkbox" class="sg-fchk u-check" value="${esc(f.id)}" ${(e.fieldIds || []).some(x => String(x) === String(f.id)) ? 'checked' : ''} onchange="sgFillCycles()" ><span style="font-size:13px">${esc(f.name)} <span  class="u-muted">${esc(f.acres)} ac</span></span></label>`).join('');
  document.getElementById('generic-modal-title').textContent = (editing ? 'Edit ' : 'Add ') + (seed ? 'seed (kg)' : 'grain expense (kg)');
  document.getElementById('generic-modal-body').innerHTML = `
    <div style="font-size:12px;color:var(--g4);margin-bottom:8px">${seed
      ? 'Seed from your own stock. <b>No price.</b> The same kg are taken back from the harvest before it is divided.'
      : 'Grain paid out of the heap (thresher, pickers, transport). <b>No price.</b> It comes off the heap first, so everyone bears it in their crop share.'}</div>
    <div class="fg"><label class="fl">Date</label><input class="fi" type="date" id="sg-date" value="${esc(e.date)}"></div>
    <div class="fg"><label class="fl">Crop</label><select class="fsel" id="sg-crop" onchange="sgFillCycles()"><option value="">Choose crop</option>${cropOpts}</select></div>
    <div class="fg"><label class="fl">Fields</label><div style="max-height:150px;overflow:auto;border:1px solid var(--g2);border-radius:9px;padding:2px 10px">${fieldChecks || '<div class="sub" style="padding:8px 0">No fields yet</div>'}</div></div>
    <div class="fg"><label class="fl">Crop cycle</label><select class="fsel" id="sg-cycle"></select></div>
    ${seed
      ? `<div class="fg"><label class="fl">Seed given by</label><select class="fsel" id="sg-party">${hfParties().map(p => `<option value="${esc(p.id)}" ${String(e.partnerId || 'owner') === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>`
      : `<div class="fg"><label class="fl">Paid to</label><input class="fi" id="sg-payee" value="${esc(e.payee || '')}" placeholder="e.g. Thresher, pickers, transport"></div>`}
    <div class="fg"><label class="fl">Quantity (kg)</label><input class="fi" type="number" inputmode="decimal" min="0" step="any" id="sg-kg" value="${e.kg === '' ? '' : esc(e.kg)}" placeholder="kg"></div>
    <div class="fg"><label class="fl">Note</label><input class="fi" id="sg-note" value="${esc(e.note || '')}" placeholder="optional"></div>
    <div id="sg-err" class="hf-calc hf-err hidden"></div>
    <button class="btn-p mt8" onclick="sgSaveEntry()">${editing ? 'Save' : 'Add'}</button>
    ${editing ? `<button class="btn-s u-danger"  onclick="sgDeleteEntry(${jsq(editing.id)})">Delete this record</button>` : ''}
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
  sgFillCycles(e.cycleId);
}
function sgPickedFieldIds() { return [...document.querySelectorAll('.sg-fchk:checked')].map(x => x.value); }
function sgFillCycles(selected) {
  const sel = document.getElementById('sg-cycle');
  if(!sel) return;
  const keep = selected !== undefined ? selected : sel.value;
  const cropId = document.getElementById('sg-crop')?.value || '';
  const fieldIds = sgPickedFieldIds();
  const list = (S.cycles || []).filter(c => (!cropId || String(afmCropIdFor(c)) === String(cropId)) &&
    (!fieldIds.length || afmFieldIdsFor(c).some(f => fieldIds.includes(String(f)))));
  sel.innerHTML = '<option value="">Match automatically from crop, fields and date</option>' +
    list.map(c => `<option value="${esc(c.id)}" ${String(keep) === String(c.id) ? 'selected' : ''}>${esc(typeof cycleOptionText === 'function' ? cycleOptionText(c) : `${c.crop} - ${(c.fields || []).join('+')}`)}</option>`).join('');
}
function sgErr(msg, id) {
  const box = document.getElementById('sg-err');
  if(box) { box.textContent = msg; box.classList.remove('hidden'); }
  const el = id && document.getElementById(id); if(el) el.focus();
  return false;
}
function sgSaveEntry() {
  if(!_sg) return;
  const kind = _sg.kind, seed = kind === 'seed';
  const kg = sgRound(parseFloat(document.getElementById('sg-kg')?.value));
  const cropId = document.getElementById('sg-crop')?.value || '';
  const crop = (S.crops || []).find(c => String(c.id) === String(cropId));
  const fieldIds = sgPickedFieldIds();
  const date = document.getElementById('sg-date')?.value || todayStr();
  if(!crop) return sgErr('Choose the crop.', 'sg-crop');
  if(!fieldIds.length) return sgErr('Choose at least one field.');
  if(!(kg > 0)) return sgErr('Enter the quantity in kg.', 'sg-kg');
  const payee = (document.getElementById('sg-payee')?.value || '').trim();
  if(!seed && !payee) return sgErr('Enter who was paid.', 'sg-payee');
  const old = _sg.id ? sgFindEntry(_sg.id) : null;
  if(old && kg < sgTakenKg(old.id) - 0.0005) return sgErr(`${sgKg(sgTakenKg(old.id))} kg are already taken from the harvest for this record. Lower them first (Take from harvest), then reduce the quantity.`, 'sg-kg');
  const fields = fieldIds.map(id => ((S.fields || []).find(f => String(f.id) === String(id)) || {}).name || id);
  const cycleId = document.getElementById('sg-cycle')?.value || inferCycleId(fields, crop.name, date, '', fieldIds);
  const rec = {
    id: old ? old.id : uid(), kind, date, cropId: String(crop.id), crop: crop.name, cycleId, fieldIds, fields, kg,
    partnerId: seed ? (document.getElementById('sg-party')?.value || 'owner') : '', payee: seed ? '' : payee,
    note: (document.getElementById('sg-note')?.value || '').trim(),
    settleInMoney: old ? !!old.settleInMoney : false, createdAt: old ? old.createdAt : new Date().toISOString(),
  };
  const next = old ? (S.grainEntries || []).map(x => x.id === rec.id ? rec : x) : [rec].concat(S.grainEntries || []);
  const prevKey = old ? sgKeyOfEntry(old) : '';
  S.grainEntries = next;
  // A record moved to another crop / cycle can no longer take grain from the old heap
  if(old && prevKey !== sgKeyOfEntry(rec)) sgStripDeductions(rec.id);
  _sg = null; save(); closeGenericModal(); sgRefresh();
  toast(`${seed ? 'Seed' : 'Grain expense'} saved: ${sgKg(kg)} kg${old && prevKey !== sgKeyOfEntry(rec) ? '. Its harvest deductions were cleared because the crop or cycle changed' : ''}`);
}
function sgStripDeductions(entryId) {
  (S.activities || []).forEach(a => { if(afmDeductionList(a).some(d => d.entryId === entryId)) a.grainDeductions = afmDeductionList(a).filter(d => d.entryId !== entryId); });
}
function sgDeleteEntry(id) {
  const e = sgFindEntry(id); if(!e) return;
  const taken = sgTakenKg(id);
  if(!confirm(`Delete this ${e.kind === 'seed' ? 'seed' : 'grain expense'} record (${sgKg(e.kg)} kg)?${taken > 0 ? `\n\n${sgKg(taken)} kg that were taken from the harvest for it go back into the heap.` : ''}`)) return;
  sgStripDeductions(id);
  S.grainEntries = (S.grainEntries || []).filter(x => x.id !== id);
  save(); closeGenericModal(); sgRefresh(); toast('Record deleted');
}

// ---------------------------------------------------------------- take the kg from chosen harvest entries
function sgCandidates(e) {
  const key = sgKeyOfEntry(e);
  return sgHarvestActs().filter(a => afmGrainKeyOf(a).key === key)
    .filter(a => !hfLocked(a) || afmDeductionList(a).some(d => d.entryId === e.id))
    .sort((x, y) => (x.date || '').localeCompare(y.date || '') || sgActTitle(x).localeCompare(sgActTitle(y), undefined, {numeric: true}));
}
function sgOpenTake(entryId) {
  const e = sgFindEntry(entryId); if(!e) return;
  if(e.kind === 'expense' && sgPendingSeedFor(sgKeyOfEntry(e)).length) {
    toast('Take seed back first, or mark its shortfall to be paid in money.');
    return;
  }
  const rows = sgCandidates(e).map(a => {
    const mine = afmDeductionList(a).filter(d => d.entryId === e.id).reduce((n, d) => n + Number(d.kg), 0);
    return {a, mine, avail: sgRound(afmNetKg(a) + mine), locked: hfLocked(a)};
  });
  _sg = {take: e.id, rows};
  document.getElementById('generic-modal-title').textContent = `Take from harvest: ${sgEntryLabel(e)}`;
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="hf-calc"><b>${esc(e.crop)}</b> - ${esc((e.fields || []).join(', '))}<br>${e.kind === 'seed' ? 'Seed to take back' : 'Grain expense'}: <b>${sgKg(e.kg)} kg</b></div>
    <div style="font-size:12px;color:var(--g4);margin:6px 0">Choose which harvest entries it comes from and how many kg from each. Those kg leave the heap; the rest is divided by shares.</div>
    <div id="sg-take-sum" class="hf-calc"></div>
    <div style="max-height:46vh;overflow:auto">${rows.length ? rows.map((r, i) => `
      <div class="hf-split-row" style="align-items:center;border-bottom:1px solid var(--g1);padding:6px 0">
        <span><b>${esc(sgActTitle(r.a))}</b> <span style="color:var(--g4);font-size:12px">${fmtDate(r.a.date)} - ${sgKg(r.avail)} kg available${r.locked ? ' (sold / in lot)' : ''}</span></span>
        <input class="fi" style="max-width:90px" type="number" inputmode="decimal" min="0" step="any" id="sg-t-${i}" value="${r.mine || ''}" ${r.locked ? 'disabled' : ''} oninput="sgTakeCalc()" placeholder="kg">
        <button class="hf-edit" type="button" ${r.locked ? 'disabled' : ''} onclick="sgTakeAll(${i})" aria-label="Take the whole entry">all</button>
      </div>`).join('') : '<div style="padding:14px;text-align:center;color:var(--g4);font-size:13px">No harvest entries for this crop and cycle yet. Push the Harvest Register to the Harvest Ledger first.</div>'}</div>
    <div id="sg-err" class="hf-calc hf-err hidden"></div>
    <button class="btn-p mt8" onclick="sgSaveTake()" ${rows.length ? '' : 'disabled'}>Save</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
  sgTakeCalc();
}
function sgTakeRead() {
  const e = sgFindEntry(_sg && _sg.take); if(!e) return null;
  const picks = _sg.rows.map((r, i) => ({a: r.a, avail: r.avail, locked: r.locked, kg: r.locked ? r.mine : Math.max(0, sgRound(parseFloat(document.getElementById('sg-t-' + i)?.value) || 0))}));
  const total = sgRound(picks.reduce((n, p) => n + p.kg, 0));
  return {e, picks, total, left: sgRound(e.kg - total)};
}
function sgTakeAll(i) {
  const need = sgTakeRead(); if(!need) return;
  const others = need.picks.reduce((n, p, j) => n + (j === i ? 0 : p.kg), 0);
  const room = Math.max(0, need.e.kg - others);
  const el = document.getElementById('sg-t-' + i);
  if(el) el.value = Math.min(need.picks[i].avail, sgRound(room)) || '';
  sgTakeCalc();
}
function sgTakeCalc() {
  const r = sgTakeRead(), box = document.getElementById('sg-take-sum');
  if(!r || !box) return;
  const over = r.picks.some(p => p.kg > p.avail + 0.0005);
  box.classList.toggle('hf-err', r.left < -0.0005 || over);
  box.innerHTML = over ? 'One entry has less grain than you typed.'
    : r.left < -0.0005 ? `That is ${sgKg(-r.left)} kg more than the ${sgKg(r.e.kg)} kg of this record.`
    : `Taking <b>${sgKg(r.total)} kg</b> of ${sgKg(r.e.kg)} kg${r.left > 0.0005 ? ` - <b>${sgKg(r.left)} kg</b> still to take` : ' - complete'}`;
}
function sgSaveTake() {
  const r = sgTakeRead(); if(!r) return;
  if(r.e.kind === 'expense' && sgPendingSeedFor(sgKeyOfEntry(r.e)).length) {
    toast('Take seed back first, or mark its shortfall to be paid in money.');
    return;
  }
  if(r.picks.some(p => p.kg > p.avail + 0.0005)) return sgErr('One entry has less grain than you typed.');
  if(r.left < -0.0005) return sgErr(`That is more than the ${sgKg(r.e.kg)} kg of this record.`);
  r.picks.forEach(p => {
    if(p.locked) return;
    const rest = afmDeductionList(p.a).filter(d => d.entryId !== r.e.id);
    if(p.kg > 0) rest.push({entryId: r.e.id, kg: p.kg});
    p.a.grainDeductions = rest;
  });
  _sg = null; save(); closeGenericModal(); sgRefresh();
  toast(r.left > 0.0005 ? `${sgKg(r.total)} kg taken. ${sgKg(r.left)} kg still to take` : `${sgKg(r.total)} kg taken from the harvest`);
}
// Seed that the harvest cannot cover is paid in money instead
function sgToggleMoney(id) {
  const e = sgFindEntry(id); if(!e || e.kind !== 'seed') return;
  const left = sgStatus(e).left;
  if(!e.settleInMoney) {
    if(!(left > 0.0005)) { toast('All of this seed is already taken back'); return; }
    if(!confirm(`Pay the remaining ${sgKg(left)} kg of ${hfPartyName(e.partnerId || 'owner')}'s seed in money?\n\nIt is valued at the grain rate set in Settlement and shared by everyone in their crop share.`)) return;
  }
  e.settleInMoney = !e.settleInMoney;
  save(); sgRefresh();
  toast(e.settleInMoney ? 'The remaining seed will be settled in money' : 'Back to taking the remaining seed in grain');
}

// ---------------------------------------------------------------- Ledger: separate kg section
function sgRenderLedgerSection() {
  const el = document.getElementById('sg-ledger-section');
  if(!el) return;
  const list = sgEntries().sort((a, b) => (a.kind === b.kind ? (b.date || '').localeCompare(a.date || '') : a.kind === 'seed' ? -1 : 1));
  const head = `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap"><div><div style="font-weight:800;font-size:14px">🌱 Seed &amp; Grain (kg)</div><div  class="u-meta">Not money. Take seed back first, then grain expenses, before dividing the remainder.</div></div>
      <div style="display:flex;gap:6px"><button class="mini-action" onclick="sgOpenEntry('seed')">＋ Seed</button><button class="mini-action" onclick="sgOpenEntry('expense')">＋ Grain expense</button></div></div>`;
  if(!list.length) { el.innerHTML = `<div class="card-sm" style="margin:8px 12px">${head}</div>`; return; }
  const t = sgTotals();
  const stat = (v, l, warn) => `<div class="hr-stat ${warn ? 'hr-warn' : ''}"><div class="hr-stat-val">${sgKg(v)}</div><div class="hr-stat-lbl">${l}</div></div>`;
  const parties = Object.keys(t.byParty).map(id => `${esc(hfPartyName(id))} ${sgKg(t.byParty[id].given)} kg${t.byParty[id].left > 0.0005 ? ` (${sgKg(t.byParty[id].left)} to take back)` : ''}`).join(' · ');
  el.innerHTML = `<div class="card-sm" style="margin:8px 12px">${head}
    <div class="hr-summary" style="padding:8px 0 4px;grid-template-columns:repeat(2,minmax(0,1fr))">${stat(t.seedKg, 'Seed given kg')}${stat(t.seedLeft, 'Seed to take back kg', t.seedLeft > 0.0005)}${stat(t.expKg, 'Grain expenses kg')}${stat(t.expLeft, 'Expenses to take kg', t.expLeft > 0.0005)}</div>
    ${parties ? `<div style="font-size:12px;color:var(--g7);margin-bottom:6px">${parties}</div>` : ''}
    ${list.map(e => {
      const st = sgStatus(e);
      const seedFirst = e.kind === 'expense' && sgPendingSeedFor(sgKeyOfEntry(e)).length > 0;
      const state = st.complete ? '<span style="color:#2e7d32;font-weight:700">taken from the harvest ✓</span>'
        : `${sgKg(st.taken)} of ${sgKg(e.kg)} kg taken${e.settleInMoney ? ` · <b style="color:#856404">${sgKg(st.left)} kg to be paid in money</b>` : ` · <b style="color:#856404">${sgKg(st.left)} kg still to take</b>`}`;
      return `<div style="border-top:1px solid var(--g1);padding:8px 0">
        <div  class="u-row-between"><div><b>${e.kind === 'seed' ? '🌱 ' + esc(hfPartyName(e.partnerId || 'owner')) + ' gave seed' : '🌾 Grain expense: ' + esc(e.payee)}</b><div  class="u-meta">${fmtDate(e.date)} · ${esc(e.crop)} · ${esc((e.fields || []).join(', '))}${e.note ? ' · ' + esc(e.note) : ''}</div></div><b style="white-space:nowrap">${sgKg(e.kg)} kg</b></div>
        <div style="font-size:12px;margin-top:3px">${state}</div>
        <div style="display:flex;gap:6px;margin-top:6px;flex-wrap:wrap"><button class="mini-action" ${seedFirst ? 'disabled' : ''} onclick="sgOpenTake(${jsq(e.id)})">${seedFirst ? 'Take seed first' : st.taken > 0 ? 'Change what is taken' : 'Take from harvest'}</button>${e.kind === 'seed' && (e.settleInMoney || !st.complete) ? `<button class="mini-action" onclick="sgToggleMoney(${jsq(e.id)})">${e.settleInMoney ? 'Take in grain again' : 'Pay the rest in money'}</button>` : ''}<button class="mini-action" onclick="sgOpenEntry('', ${jsq(e.id)})">Edit</button></div></div>`;
    }).join('')}</div>`;
}

// ---------------------------------------------------------------- Settlement: the grain account per heap
function sgAccountsHtml() {
  const accs = sgAccounts();
  if(!accs.length) return '';
  return '<div class="hf-sect">Seed &amp; grain account (kg)</div>' + accs.map(a => {
    const line = (label, kg, extra, strong) => `<tr><td>${label}</td><td  class="u-text-right">${strong ? '<b>' : ''}${kg}${strong ? '</b>' : ''}</td><td style="color:var(--g4);font-size:12px">${extra || ''}</td></tr>`;
    const seedRows = a.seed.map(x => line(`− Seed back to ${esc(hfPartyName(x.entry.partnerId || 'owner'))}`, sgKg(x.status.taken) + ' kg',
      `${sgKg(x.status.taken)} of ${sgKg(x.entry.kg)} kg taken${x.status.left > 0.0005 ? ` · ${sgKg(x.status.left)} kg ${x.entry.settleInMoney ? 'to pay in money' : 'still to take'}` : ''}`)).join('');
    const expRows = a.expenses.map(x => line(`− ${esc(x.entry.payee || 'Grain expense')}`, sgKg(x.status.taken) + ' kg',
      `${sgKg(x.status.taken)} of ${sgKg(x.entry.kg)} kg taken${x.status.left > 0.0005 ? ` · ${sgKg(x.status.left)} kg still to take` : ''}`)).join('');
    return `<div class="hf-card"><h4>🌾 ${esc(a.label)}</h4>
      <table class="hf-tbl">${line('Harvested', sgKg(a.grossKg) + ' kg')}${seedRows}${expRows}${line('= Divided by shares', sgKg(a.divisibleKg) + ' kg', `${round1(a.divisibleKg / HF_KG_PER_MND)} mnd`, true)}</table>
      ${a.seedLeftKg + a.expenseLeftKg > 0.0005 ? '<div style="font-size:12px;color:#856404;margin-top:4px">Part of the seed or expenses is not yet taken from the harvest, so the divided figure is still higher than it will be. Use Take from harvest in the Ledger.</div>' : ''}</div>`;
  }).join('');
}

// ---------------------------------------------------------------- Reports
function sgReportRows() {
  return sgEntries().sort((a, b) => (a.date || '').localeCompare(b.date || '')).map(e => {
    const st = sgStatus(e);
    return {Date: e.date, Type: e.kind === 'seed' ? 'Seed given' : 'Grain expense', Crop: e.crop || '', Fields: (e.fields || []).join(', '),
      Party: e.kind === 'seed' ? hfPartyName(e.partnerId || 'owner') : (e.payee || ''), 'Kg': sgRound(e.kg), 'Taken from harvest (kg)': st.taken, 'Still to take (kg)': st.left,
      Status: st.complete ? 'Complete' : e.settleInMoney ? 'Remainder paid in money' : 'Open', Note: e.note || ''};
  });
}
function sgAccountRows() {
  return sgAccounts().map(a => ({Heap: a.label, 'Harvested (kg)': a.grossKg, 'Seed given (kg)': a.seedKg, 'Grain expenses (kg)': a.expenseKg,
    'Taken from harvest (kg)': a.deductedKg, 'Divided by shares (kg)': a.divisibleKg, 'Divided by shares (maund)': round1(a.divisibleKg / HF_KG_PER_MND)}));
}
// Section for the PDF reports. box = {x, w, bottom}; returns the new y
function sgPdfSection(doc, y, box) {
  const rows = sgReportRows();
  if(!rows.length) return y;
  y += 8; if(y > box.bottom - 20) { doc.addPage(); y = 15; }
  doc.setTextColor(27, 94, 32); doc.setFontSize(10); doc.setFont('helvetica', 'bold');
  doc.text('Seed & Grain (kg) - not money', box.x, y); y += 6;
  const heads = ['Date', 'Type', 'Crop', 'Party', 'Kg', 'Taken', 'Left'];
  const unit = box.w / 100, cw = [14, 18, 16, 24, 9, 9, 10].map(v => v * unit);
  doc.setFillColor(46, 125, 50); doc.rect(box.x, y - 5, box.w, 7, 'F');
  doc.setTextColor(255, 255, 255); doc.setFontSize(7.5); doc.setFont('helvetica', 'bold');
  let x = box.x; heads.forEach((h, i) => { doc.text(h, x + 1, y); x += cw[i]; }); y += 5;
  doc.setFont('helvetica', 'normal');
  rows.forEach((r, idx) => {
    if(y > box.bottom) { doc.addPage(); y = 15; }
    if(idx % 2 === 0) { doc.setFillColor(248, 255, 248); doc.rect(box.x, y - 4.5, box.w, 6.5, 'F'); }
    doc.setTextColor(40, 40, 40); doc.setFontSize(7);
    x = box.x;
    [r.Date, r.Type, String(r.Crop).substring(0, 12), String(r.Party).substring(0, 16), String(r.Kg), String(r['Taken from harvest (kg)']), String(r['Still to take (kg)'])]
      .forEach((v, i) => { doc.text(String(v || ''), x + 1, y); x += cw[i]; });
    y += 6.5;
  });
  const t = sgTotals();
  doc.setTextColor(27, 94, 32); doc.setFont('helvetica', 'bold'); doc.setFontSize(8);
  doc.text(`Seed given ${sgKg(t.seedKg)} kg (${sgKg(t.seedLeft)} kg still to take)   Grain expenses ${sgKg(t.expKg)} kg (${sgKg(t.expLeft)} kg still to take)`, box.x, y + 2);
  return y + 8;
}
function sgExcelSheets(wb) {
  const rows = sgReportRows();
  if(!rows.length) return;
  const ws = XLSX.utils.json_to_sheet(rows);
  ws['!cols'] = [{wch:12},{wch:14},{wch:14},{wch:22},{wch:18},{wch:8},{wch:20},{wch:18},{wch:22},{wch:28}];
  XLSX.utils.book_append_sheet(wb, ws, 'Seed & Grain (kg)');
  const acc = sgAccountRows();
  if(acc.length) {
    const ws2 = XLSX.utils.json_to_sheet(acc);
    ws2['!cols'] = [{wch:30},{wch:16},{wch:16},{wch:18},{wch:22},{wch:22},{wch:24}];
    XLSX.utils.book_append_sheet(wb, ws2, 'Grain Account (kg)');
  }
}

const SEED_GRAIN = {open: sgOpenEntry, entries: sgEntries, totals: sgTotals, accounts: sgAccounts};
