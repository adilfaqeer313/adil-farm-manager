/* ================================================================
   HARVEST FLOW
   scale entry (sacs / cotton)  ->  push  ->  Harvest Ledger
   -> assign (You / partner / store) | sell (buyer cut, proceeds split) | lot (fixed kg)
   -> Settlement (who took what, who owes whom)

   Loaded after app.js and khata.js. It replaces the sac / cotton entry screens,
   the Harvest Ledger and the grain part of Settlement, and plugs a grain
   position engine into calcPartnerBalance (see hfGrainPairBalance).
   ================================================================ */

const HF_KG_PER_MND = 40;

// ---------------------------------------------------------------- parties
function hfParties() {
  return [{id: 'owner', name: 'You'}].concat((S.partners || []).map(p => ({id: String(p.id), name: p.name || 'Partner'})));
}
function hfPartyName(id) {
  id = String(id == null ? '' : id);
  if(!id || id === 'owner') return 'You';
  const p = (S.partners || []).find(x => String(x.id) === id);
  return p ? (p.name || 'Partner') : 'Partner';
}
function hfIsPartner(id) { return (S.partners || []).some(p => String(p.id) === String(id)); }

// ---------------------------------------------------------------- activity helpers
let _hfAm = null;
function hfActMap(reset) {
  if(reset || !_hfAm) { _hfAm = new Map(); (S.activities || []).forEach(a => _hfAm.set(a.id, a)); }
  return _hfAm;
}
function hfKgOf(a) {
  const k = Number(a && a.kg);
  if(k > 0) return k;
  return Math.round((Number(a && a.amount) || 0) * HF_KG_PER_MND * 1000) / 1000;
}
// Kg of this entry still in the heap: the scale weight minus seed handed back and grain expenses (see seed-grain.js)
function hfNetKgOf(a) { return afmNetKg(a); }
function hfHolderOf(a) {
  const al = (a && a.allocation) || 'Unassigned';
  if(al === 'Owner/Home' || al === 'Send Home Pending') return 'owner';
  if(al === 'Partner') return String(a.holderId || afmPrimaryPartnerId() || '');
  if(al === 'Store') return 'store';
  if(al === 'Sale') return 'sale';
  return '';
}
function hfLocked(a) { return !!(a && (a.lotId || a.saleId || Number(a.soldQty) > 0)); }
function hfStatus(a) {
  if(a.lotId) return 'lot';
  if(a.saleId || Number(a.soldQty) > 0) return 'sold';
  const al = a.allocation || 'Unassigned';
  if(al === 'Store') return 'store';
  if(al === 'Owner/Home' || al === 'Send Home Pending') return 'h:owner';
  if(al === 'Partner') return 'h:' + hfHolderOf(a);
  return 'open';
}
function hfStatusLabel(st, a) {
  if(st === 'open') return 'Unassigned';
  if(st === 'store') return 'Combined store';
  if(st === 'sold') return 'Sold';
  if(st === 'lot') { const l = (S.harvestLots || []).find(x => x.id === (a && a.lotId)); return 'Lot' + (l ? ': ' + l.name : ''); }
  if(st.indexOf('h:') === 0) return hfPartyName(st.slice(2));
  return st;
}
function hfStatusClass(st) {
  if(st === 'open') return 'hr-badge-warn';
  if(st === 'sold') return 'hr-badge-paid';
  if(st === 'lot') return 'hr-badge-ledger';
  if(st === 'store') return 'hr-badge-home';
  return 'hr-badge-partner';
}

function hfSetHolder(act, holder) {
  if(holder === 'owner') { act.allocation = 'Owner/Home'; act.holderId = 'owner'; }
  else if(holder === 'store') { act.allocation = 'Store'; act.holderId = ''; }
  else if(holder === 'open' || !holder) { act.allocation = 'Unassigned'; act.holderId = ''; }
  else { act.allocation = 'Partner'; act.holderId = String(holder); }
  hfMirror(act);
}
// keep the register entry (sac / picking) in step with its ledger row
function hfMirror(act) {
  const list = act.source === 'harvestSac' ? S.harvestSacLogs : act.source === 'cottonPicking' ? S.cottonPickings : null;
  if(!list) return;
  const l = list.find(x => x.id === act.sourceId);
  if(!l) return;
  l.allocation = act.allocation || 'Unassigned';
  l.holderId = act.holderId || '';
  l.saleId = act.saleId || '';
  l.lotId = act.lotId || '';
}

// Called by deleteSacHarvest / deleteCottonPicking in app.js
function hfDeleteBlocked(rec) {
  const a = rec && rec.ledgerActivityId ? (S.activities || []).find(x => x.id === rec.ledgerActivityId) : null;
  if(a && a.saleId) { toast('This entry is part of a sale. Delete or edit that sale first.'); return true; }
  if(a && a.lotId) { toast('This entry is part of a lot split. Dissolve the lot first.'); return true; }
  return false;
}

// ---------------------------------------------------------------- register entry -> ledger activity
function hfUpsertActivity(log, kind) {
  if(log.pushed === false) return;                       // still at the scale
  const sac = kind === 'sac';
  const crop = log.crop || (sac ? '' : defaultCottonCrop());
  const existing = (S.activities || []).find(a => a.id === log.ledgerActivityId);
  const explicitCycle = log.cycleAuto ? '' : (log.cycleId || '');
  const fieldIds = afmFieldIdsFor(log);
  const cycleId = inferCycleId(log.fields, crop, log.date, explicitCycle, fieldIds);
  const op = arrangementOwnerPct(cycleId, log.fields, crop, log.date, fieldIds);
  const id = log.ledgerActivityId || uid();
  const keep = existing
    ? {allocation: existing.allocation || 'Unassigned', holderId: existing.holderId || '', soldQty: existing.soldQty || 0, saleId: existing.saleId || '', lotId: existing.lotId || '', attachments: existing.attachments}
    : {allocation: log.allocation || 'Unassigned', holderId: log.holderId || '', soldQty: 0, saleId: '', lotId: ''};
  const act = Object.assign({
    id, type: 'Harvest', fieldIds, fields: log.fields || [], crop, cropId:afmCropIdFor(log), cycleId,
    amount: roundMaund(log.weightKg), kg: Number(log.weightKg) || 0, unit: 'Maund',
    date: log.date || todayStr(),
    note: sac ? `Sac ${log.seq} - ${round1(log.weightKg)} kg${log.destination ? ' - to ' + log.destination : ''}`
              : `Cotton picking - ${log.picker || 'Picker'} - ${round1(log.weightKg)} kg`,
    ownerPct: op, partnerPct: 100 - op, laborPartnerOnly: false, laborOwnerOnly: false,
    source: sac ? 'harvestSac' : 'cottonPicking', sourceId: log.id,
  }, keep);
  syncCycleFromActivity(act);
  if(existing) S.activities = S.activities.map(a => a.id === id ? Object.assign({}, a, act) : a);
  else S.activities.unshift(act);
  log.ledgerActivityId = id;
  log.cycleAuto = !explicitCycle;
  log.cycleId = cycleId;
  _hfAm = null;
}
function upsertHarvestActivityForSac(log) { hfUpsertActivity(log, 'sac'); }
function upsertHarvestActivityForCotton(log) { hfUpsertActivity(log, 'cotton'); }

// ---------------------------------------------------------------- entitlement + positions
// Share of one harvest row owed to each party, in % (sums to 100)
function hfEntitleInfo(a) {
  const cyc = findCycleForActivity(a);
  const op = afmClampPct(a.ownerPct, 50);   // not pctVal: Number(null)/Number('') is 0, which would give the partner 100%
  const rows = afmPartnerShareRows({partnerPct: 100 - op, ownerPct: op, fieldIds: (cyc && cyc.fieldIds) || a.fieldIds, fields: (cyc && cyc.fields) || a.fields}, S);
  const out = {owner: op};
  rows.forEach(r => { const k = String(r.partnerId); out[k] = (out[k] || 0) + (Number(r.pct) || 0); });
  // The owner has a partner arrangement (op < 100) but no partner row could be resolved (ambiguous field assignment).
  // Normalising below would hand the partner's share to the owner, so flag it and let the caller refuse to value it.
  const unresolved = op < 100 && (S.partners || []).length > 0 && rows.length === 0;
  const sum = Object.keys(out).reduce((n, k) => n + out[k], 0) || 100;
  Object.keys(out).forEach(k => { out[k] = out[k] * 100 / sum; });
  return {ent: out, unresolved};
}
function hfEntitle(a) { return hfEntitleInfo(a).ent; }

// Physical grain handed to You / partners versus what each is entitled to.
//   pool = distributed, unsold grain of one crop cycle, entitled by the cycle arrangement,
//          plus seed physically returned to its contributor
//   lot  = a lot where one party took everything and the others get a fixed kg
// excessKg > 0 means the party holds more than its share (it owes); < 0 means it is owed.
function hfPositions() {
  const items = [];
  const pools = {};
  const stock = {};
  grainStockRows().forEach(r => { stock[r.key] = r; });
  const dists = (S.harvestDist || []).filter(d => d.offsetBalance);
  (S.activities || []).forEach(a => {
    if(a.type !== 'Harvest' || a.unit !== 'Maund' || !(Number(a.amount) > 0)) return;
    const seedReturns = afmSeedReturns(a);
    const locked = hfLocked(a);
    if(locked && !seedReturns.length) return;
    const h = hfHolderOf(a);
    const hasHolder = h === 'owner' || hfIsPartner(h);
    const kg = !locked && hasHolder ? hfNetKgOf(a) : 0;
    if(!(kg > 0) && !seedReturns.length) return;             // nothing held by a partner and no seed returned
    const {cyc, cropId, key} = afmGrainKeyOf(a);
    const p = pools[key] || (pools[key] = {
      kind: 'pool', key, cycle: cyc || null, crop: cyc ? cyc.crop : (a.crop || 'Unknown'), cropId:cyc?afmCropIdFor(cyc):cropId, fieldIds:[],
      label: cyc ? `${cyc.emoji || ''} ${cyc.crop} - ${(cyc.fields || []).join('+')}`.trim() : (a.crop || 'Unknown'),
      totalKg: 0, held: {}, ent: {}, unresolved: false,
    });
    if(kg > 0) {
      p.fieldIds.push(...afmFieldIdsFor(a));
      p.totalKg += kg;
      p.held[h] = (p.held[h] || 0) + kg;
      const info = hfEntitleInfo(a), e = info.ent;
      if(info.unresolved) p.unresolved = true;
      Object.keys(e).forEach(k => { p.ent[k] = (p.ent[k] || 0) + kg * e[k] / 100; });
    }
    seedReturns.forEach(r => {
      p.totalKg += r.kg;
      p.held[r.partyId] = (p.held[r.partyId] || 0) + r.kg;
      p.seedEnt = p.seedEnt || {};
      p.seedEnt[r.partyId] = (p.seedEnt[r.partyId] || 0) + r.kg;
    });
  });
  Object.keys(pools).forEach(key => {
    const p = pools[key];
    const rr = grainRateFor({key, cycle: p.cycle, sold: (stock[key] && stock[key].sold) || 0});
    p.rate = rr.rate; p.rateSrc = rr.src;
    const targetFieldIds=[...new Set(p.cycle?afmFieldIdsFor(p.cycle):p.fieldIds)];
    p.covered = dists.some(d => afmPartnerSplitCovers(d, p.cropId, targetFieldIds, p.cycle));
    // Seed that could not be given back in grain (harvest too small) and was agreed to be settled in money:
    // the contributor is owed those kg by everyone in proportion to their shares.
    p.shortfalls = typeof sgShortfallsFor === 'function' ? sgShortfallsFor(key) : [];
    p.shortfalls.forEach(f => {
      const total = Object.keys(p.ent).reduce((n, k) => n + p.ent[k], 0);
      if(!(total > 0)) return;
      Object.keys(p.ent).forEach(k => { p.ent[k] -= f.kg * p.ent[k] / total; });
      p.ent[f.partyId] = (p.ent[f.partyId] || 0) + f.kg;
    });
    Object.keys(p.seedEnt || {}).forEach(k => { p.ent[k] = (p.ent[k] || 0) + p.seedEnt[k]; });
    p.parties = hfPartyValues(p.held, p.ent, (p.covered || p.unresolved) ? 0 : p.rate);
    items.push(p);
  });
  (S.harvestLots || []).forEach(l => {
    const acts = (S.activities || []).filter(a => a.lotId === l.id);
    const totalKg = acts.reduce((n, a) => n + hfNetKgOf(a), 0) || Number(l.totalKg) || 0;
    const fixed = (l.fixed || []).filter(f => Number(f.kg) > 0);
    const sumFixed = fixed.reduce((n, f) => n + Number(f.kg), 0);
    const sumDel = fixed.reduce((n, f) => n + (Number(f.deliveredKg) || 0), 0);
    const taker = String(l.takerId || 'owner');
    const ent = {}, held = {};
    ent[taker] = Math.max(0, totalKg - sumFixed);
    held[taker] = Math.max(0, totalKg - sumDel);
    fixed.forEach(f => { const id = String(f.partyId); ent[id] = (ent[id] || 0) + Number(f.kg); held[id] = (held[id] || 0) + (Number(f.deliveredKg) || 0); });
    const rate = Number(l.rate) || 0;
    items.push({kind: 'lot', key: 'lot:' + l.id, lot: l, label: 'Lot: ' + l.name, crop: l.crop || '', totalKg, rate, rateSrc: rate ? 'set on the lot' : 'none',
      covered: false, held, ent, parties: hfPartyValues(held, ent, rate)});
  });
  return items;
}
function hfPartyValues(held, ent, rate) {
  const ids = new Set(Object.keys(held).concat(Object.keys(ent)));
  const out = {};
  ids.forEach(id => {
    const h = held[id] || 0, e = ent[id] || 0, ex = h - e;
    out[id] = {heldKg: h, entKg: e, excessKg: ex, value: rate > 0 ? afmRoundMoney(ex / HF_KG_PER_MND * rate) : 0};
  });
  return out;
}
// Reference-value comparison only; these estimates are not money settlements.
function hfNetTransfers(items) {
  const factor = 10 ** afmCurrencyFractionDigits();   // work in whole currency units (paisa) so nothing is lost to float dust
  const net = {};
  items.forEach(it => Object.keys(it.parties).forEach(id => { net[id] = (net[id] || 0) + it.parties[id].value; }));
  const debt = [], cred = [];
  Object.keys(net).sort().forEach(id => { const v = Math.round(net[id] * factor); if(v > 0) debt.push({id, v}); else if(v < 0) cred.push({id, v: -v}); });
  debt.sort((a, b) => b.v - a.v); cred.sort((a, b) => b.v - a.v);
  const out = []; let i = 0, j = 0;
  while(i < debt.length && j < cred.length) {
    const m = Math.min(debt[i].v, cred[j].v);
    if(m > 0) out.push({from: debt[i].id, to: cred[j].id, amount: m / factor});
    debt[i].v -= m; cred[j].v -= m;
    if(debt[i].v <= 0) i++;
    if(cred[j].v <= 0) j++;
  }
  return out;
}
function hfNetKgTransfers(items) {
  const out = [];
  (items || []).forEach(item => {
    const debtors = [], creditors = [];
    Object.keys(item.parties || {}).sort().forEach(id => {
      const kg = Math.round((Number(item.parties[id].excessKg) || 0) * 1000) / 1000;
      if(kg > 0.0005) debtors.push({id, kg});
      else if(kg < -0.0005) creditors.push({id, kg:-kg});
    });
    debtors.sort((a,b) => b.kg - a.kg);
    creditors.sort((a,b) => b.kg - a.kg);
    let i = 0, j = 0;
    while(i < debtors.length && j < creditors.length) {
      const kg = Math.round(Math.min(debtors[i].kg, creditors[j].kg) * 1000) / 1000;
      if(kg > 0) out.push({key:item.key, label:item.label, from:debtors[i].id, to:creditors[j].id, kg});
      debtors[i].kg = Math.round((debtors[i].kg - kg) * 1000) / 1000;
      creditors[j].kg = Math.round((creditors[j].kg - kg) * 1000) / 1000;
      if(debtors[i].kg < 0.0005) i++;
      if(creditors[j].kg < 0.0005) j++;
    }
  });
  return out;
}
// Legacy reference-value helper: positive = estimated grain value owed by this partner.
function hfGrainPairBalance(pid) {
  pid = String(pid);
  let bal = 0;
  hfNetTransfers(hfPositions()).forEach(t => {
    if(t.from === pid && t.to === 'owner') bal += t.amount;
    else if(t.from === 'owner' && t.to === pid) bal -= t.amount;
  });
  return bal;
}
// Money side of sales, for the statement: whoever collected the cash owes everyone else their share
function hfSaleTransfers() {
  const rows = [];
  (S.harvestSales || []).forEach(s => {
    const r = String(s.receivedBy || 'owner');
    const shares = s.shares || [];
    const parts = afmSplitMoney(Number(s.amount) || 0, shares.map(sh => sh.pct));   // the shares add up to the sale to the paisa
    shares.forEach((sh, i) => {
      if(String(sh.partyId) === r) return;
      if(parts[i] > 0) rows.push({sale: s, from: r, to: String(sh.partyId), amount: parts[i]});
    });
  });
  return rows;
}

function hfRefreshViews() {
  _hfAm = null;
  const on = id => { const el = document.getElementById('page-' + id); return !!(el && el.classList.contains('active')); };
  try { refreshCycleHarvestState(); } catch(e) { typeof afmLogHandled === 'function' && afmLogHandled('harvest-flow:hfRefreshViews', e); }
  if(on('harvest-ledger')) renderHarvestLedger();
  if(on('harvest-register')) renderHarvestRegister();
  if(on('settlement')) renderSettlementPage();
  if(typeof renderDashIfActive === 'function') renderDashIfActive();
  if(typeof renderLedgerDerivedViewsIfActive === 'function') { const l = document.getElementById('page-harvest-ledger'); if(!(l && l.classList.contains('active'))) renderLedgerDerivedViewsIfActive(); }
}

// ================================================================
// REGISTER: badges, push banner, push / withdraw
// ================================================================
function hfLogBadge(l) {
  if(l.pushed === false) return '<span class="hr-badge hr-badge-warn">At scale - not pushed</span>';
  const a = hfActMap().get(l.ledgerActivityId);
  if(!a) return '<span class="hr-badge hr-badge-ledger">Harvest ledger</span>';
  const st = hfStatus(a);
  return `<span class="hr-badge hr-badge-ledger">In ledger</span><span class="hr-badge ${hfStatusClass(st)}">${esc(hfStatusLabel(st, a))}</span>`;
}
function hfUnpushed(kind) {
  return (kind === 'sac' ? (S.harvestSacLogs || []) : (S.cottonPickings || [])).filter(l => l.pushed === false);
}
function hrPushBanner(kind) {
  const un = hfUnpushed(kind);
  const word = kind === 'sac' ? 'sacs' : 'pickings';
  if(!un.length) return `<div class="hf-banner ok">All ${word} are in the Harvest Ledger.</div>`;
  const kg = un.reduce((n, l) => n + (Number(l.weightKg) || 0), 0);
  return `<div class="hf-banner warn"><div><b>${un.length} ${word} not pushed</b><br>${Math.round(kg).toLocaleString()} kg waiting at the scale</div><button class="btn-p" onclick="hrOpenPush(${jsq(kind)})">Push to Harvest Ledger</button></div>`;
}

let _hrPush = null;
function hrOpenPush(kind) {
  const un = hfUnpushed(kind);
  if(!un.length) { toast('Nothing to push'); return; }
  const groups = {};
  un.forEach(l => { const k = (l.date || '') + '|' + (l.crop || ''); (groups[k] = groups[k] || []).push(l); });
  const keys = Object.keys(groups).sort().reverse();
  _hrPush = {kind, keys, groups};
  document.getElementById('generic-modal-title').textContent = 'Push to Harvest Ledger';
  document.getElementById('generic-modal-body').innerHTML = `
    <div style="font-size:12px;color:var(--g4);margin-bottom:8px">Pushed entries appear in the Harvest Ledger, where you assign them to You, a partner, the combined store, a sale or a lot. Untick a day to keep it at the scale.</div>
    ${keys.map((k, i) => { const g = groups[k]; const kg = g.reduce((n, l) => n + (Number(l.weightKg) || 0), 0);
      return `<label class="hf-row" style="cursor:pointer"><input type="checkbox" id="hr-pg-${i}" checked style="width:20px;height:20px"><div class="hf-main"><b>${fmtDate(g[0].date)} - ${esc(g[0].crop || '')}</b><small>${g.length} ${kind === 'sac' ? 'sacs' : 'pickings'} - ${Math.round(kg).toLocaleString()} kg - ${esc([...new Set(g.flatMap(l => l.fields || []))].join(', '))}</small></div></label>`; }).join('')}
    <button class="btn-p mt8" onclick="hrDoPush()">Push selected</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}
function hrDoPush() {
  if(!_hrPush) return;
  const {kind, keys, groups} = _hrPush;
  let n = 0, kg = 0;
  keys.forEach((k, i) => {
    if(!document.getElementById('hr-pg-' + i)?.checked) return;
    groups[k].forEach(l => {
      l.pushed = true;
      kind === 'sac' ? upsertHarvestActivityForSac(l) : upsertHarvestActivityForCotton(l);
      n++; kg += Number(l.weightKg) || 0;
    });
  });
  _hrPush = null;
  if(!n) { toast('Nothing selected'); return; }
  refreshCycleHarvestState();
  save();
  closeGenericModal();
  hfRefreshViews();
  toast(`Pushed ${n} entries (${Math.round(kg).toLocaleString()} kg) to the Harvest Ledger`);
}
// Take an entry back to the scale if it has not been assigned, sold or lotted
function hrWithdraw(kind, id) {
  const l = (kind === 'sac' ? S.harvestSacLogs : S.cottonPickings).find(x => x.id === id);
  if(!l) return;
  const a = (S.activities || []).find(x => x.id === l.ledgerActivityId);
  if(a && (hfLocked(a) || hfStatus(a) !== 'open')) { toast('Unassign it in the Harvest Ledger first'); return; }
  if(a) S.activities = S.activities.filter(x => x.id !== a.id);
  l.ledgerActivityId = ''; l.pushed = false;
  refreshCycleHarvestState(); save(); hfRefreshViews(); toast('Back at the scale (not in the ledger)');
}

// ================================================================
// SAC REGISTER
// ================================================================
function renderSacRegister() {
  const listEl = document.getElementById('hr-list');
  const summaryEl = document.getElementById('hr-summary');
  const seqEl = document.getElementById('hr-seq-strip');
  if(!listEl) return;
  const am = hfActMap(true);
  const logs = filterByHarvestSelectors(S.harvestSacLogs || []).sort((a, b) => {
    const d = (b.date || '').localeCompare(a.date || ''); if(d) return d;
    return (b.createdAt || '').localeCompare(a.createdAt || '');
  });
  const kgOf = l => Number(l.weightKg) || 0;
  const totalKg = logs.reduce((s, l) => s + kgOf(l), 0);
  const un = logs.filter(l => l.pushed === false);
  const inLedger = logs.filter(l => l.pushed !== false);
  const open = inLedger.filter(l => { const a = am.get(l.ledgerActivityId); return !a || hfStatus(a) === 'open'; });
  summaryEl && (summaryEl.innerHTML = `
    <div class="hr-stat"><div class="hr-stat-val">${logs.length}</div><div class="hr-stat-lbl">Sacs</div></div>
    <div class="hr-stat"><div class="hr-stat-val">${Math.round(totalKg).toLocaleString()}</div><div class="hr-stat-lbl">Kg</div></div>
    <div class="hr-stat"><div class="hr-stat-val">${round1(kgToMaund(totalKg))}</div><div class="hr-stat-lbl">Maund</div></div>
    <div class="hr-stat ${un.length ? 'hr-warn' : ''}"><div class="hr-stat-val">${un.length}</div><div class="hr-stat-lbl">Not pushed</div></div>
    <div class="hr-stat"><div class="hr-stat-val">${inLedger.length}</div><div class="hr-stat-lbl">In ledger</div></div>
    <div class="hr-stat ${open.length ? 'hr-warn' : ''}"><div class="hr-stat-val">${open.length}</div><div class="hr-stat-lbl">Unassigned</div></div>`);
  const seq = S.harvestSacSeq || {prefixA: 'ABCD', prefixB: 'ABCD', nextNo: 1};
  seqEl && (seqEl.innerHTML = hrPushBanner('sac') + `<div class="hr-seq-strip"><div><div class="hr-seq-code">${esc(sacCode(seq.prefixA, seq.prefixB, seq.nextNo))}</div><div class="hr-seq-sub">Next sac number. Weigh, type, Enter.</div></div><button class="btn-p" style="padding:8px 12px;font-size:12px" onclick="openSacHarvestModal()">+ New Sac</button></div>`);
  if(!logs.length) {
    listEl.innerHTML = '<div style="text-align:center;padding:34px 16px;color:var(--g4)"><div style="font-size:15px;font-weight:700;color:var(--g7)">No sac weights yet.</div><div style="font-size:13px;margin-top:6px">Tap + New Sac, type each weight and press Enter. Push to the Harvest Ledger when the day is done.</div></div>';
    return;
  }
  listEl.innerHTML = logs.slice(0, 300).map(l => {
    const kg = kgOf(l);
    const a = am.get(l.ledgerActivityId);
    const cycle = l.cycleId ? (S.cycles || []).find(c => c.id === l.cycleId) : null;
    const canWithdraw = l.pushed !== false && a && !hfLocked(a) && hfStatus(a) === 'open';
    return `<div class="hr-card hr-card-sac">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">
        <div style="min-width:0"><div class="hr-code">${esc(l.seq || sacCode(l.seqPrefixA, l.seqPrefixB, l.seqNo))}</div>
          <div style="font-size:12px;color:var(--g4);margin-top:2px">${fmtDate(l.date)} - ${esc(l.crop || '')} - ${esc((l.fields || []).join(', '))}</div></div>
        <div style="display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end">${hfLogBadge(l)}</div>
      </div>
      <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:8px">
        <span class="hr-badge hr-badge-kg">${round1(kg)} kg - ${round1(kgToMaund(kg))} mnd</span>
        ${cycle ? `<span class="hr-badge">${esc(cycle.crop)} cycle</span>` : ''}
        ${l.destination ? `<span class="hr-badge">to ${esc(l.destination)}</span>` : ''}
      </div>
      ${l.note ? `<div style="font-size:12px;color:var(--g4);margin-top:6px">${esc(l.note)}</div>` : ''}
      <div style="display:flex;gap:6px;margin-top:9px">
        <button class="edit-btn" onclick="openSacHarvestModal(${jsq(l.id)})">Edit</button>
        ${canWithdraw ? `<button class="edit-btn" onclick="hrWithdraw('sac',${jsq(l.id)})">Withdraw</button>` : ''}
        <button class="del-btn" onclick="deleteSacHarvest(${jsq(l.id)})">Del</button>
      </div></div>`;
  }).join('') + (logs.length > 300 ? `<div style="text-align:center;font-size:12px;color:var(--g4);padding:10px">Showing the latest 300 of ${logs.length}. Use the crop / field filters to narrow.</div>` : '');
}

function renderCottonRegister() {
  const listEl = document.getElementById('hr-list');
  const summaryEl = document.getElementById('hr-summary');
  const seqEl = document.getElementById('hr-seq-strip');
  if(!listEl) return;
  const logs = filterByHarvestSelectors(S.cottonPickings || []).sort((a,b) => (b.date || '').localeCompare(a.date || ''));
  const payments = (S.cottonPickerPayments || []).slice().sort((a,b) => (b.date || '').localeCompare(a.date || ''));
  const totalKg = logs.reduce((s,l) => s + (Number(l.weightKg) || 0), 0);
  const unpaid = logs.filter(l => !l.paid);
  const unpaidKg = unpaid.reduce((s,l) => s + (Number(l.weightKg) || 0), 0);
  const unpaidRs = unpaid.reduce((s,l) => s + (Number(l.weightKg) || 0) * (Number(l.rateKg) || 0), 0);
  if(summaryEl) summaryEl.innerHTML = `
    <div class="hr-stat"><div class="hr-stat-val">${logs.length}</div><div class="hr-stat-lbl">Pickings</div></div>
    <div class="hr-stat"><div class="hr-stat-val">${Math.round(totalKg).toLocaleString()}</div><div class="hr-stat-lbl">Kg</div></div>
    <div class="hr-stat"><div class="hr-stat-val">${round1(kgToMaund(totalKg))}</div><div class="hr-stat-lbl">Maund</div></div>
    <div class="hr-stat ${unpaid.length ? 'hr-warn' : ''}"><div class="hr-stat-val">${round1(unpaidKg)}</div><div class="hr-stat-lbl">Unpaid Kg</div></div>
    <div class="hr-stat ${unpaidRs ? 'hr-warn' : ''}"><div class="hr-stat-val">${Math.round(unpaidRs).toLocaleString()}</div><div class="hr-stat-lbl">Unpaid Rs</div></div>
    <div class="hr-stat"><div class="hr-stat-val">${payments.length}</div><div class="hr-stat-lbl">Payments</div></div>`;
  if(seqEl) seqEl.innerHTML = hrPushBanner('cotton') + `<div class="hr-seq-strip"><div><div class="hr-seq-code">Cotton Picking</div><div class="hr-seq-sub">Daily picker weights become crop yield. Payment batches become labor cost.</div></div><button class="btn-p" style="padding:8px 12px;font-size:12px" onclick="openCottonPickingModal()">+ Picking</button></div>`;

  const pickerMap = {};
  unpaid.forEach(l => {
    const key = l.picker || 'Unknown';
    if(!pickerMap[key]) pickerMap[key] = {picker:key, kg:0, rs:0, count:0};
    pickerMap[key].kg += Number(l.weightKg) || 0;
    pickerMap[key].rs += (Number(l.weightKg) || 0) * (Number(l.rateKg) || 0);
    pickerMap[key].count += 1;
  });
  const pickerRows = Object.values(pickerMap).sort((a,b) => b.kg - a.kg).map(p => `
    <div class="hr-picker-row">
      <div><div class="hr-picker-name">${esc(p.picker)}</div><div class="hr-picker-sub">${p.count} unpaid entries - ${round1(p.kg)} kg - approx ${fmtRs(p.rs)}</div></div>
      <button class="btn-p" style="padding:7px 12px;font-size:12px" onclick="openCottonPickerPaymentModal(${jsq(argEnc(p.picker))}, true)">Pay</button>
    </div>`).join('');

  if(!logs.length && !payments.length) {
    listEl.innerHTML = '<div style="text-align:center;padding:34px 16px;color:var(--g4)"><div style="font-size:15px;font-weight:700;color:var(--g7)">No cotton picker weights yet.</div><div style="font-size:13px;margin-top:6px">Tap + Cotton at day end and enter each picker weight.</div></div>';
    return;
  }

  const paymentRows = payments.slice(0, 12).map(p => `
    <div class="hr-card hr-card-pay">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">
        <div><div style="font-size:14px;font-weight:800;color:#856404">${esc(p.picker)} paid ${fmtRs(p.amount || 0)}</div><div style="font-size:12px;color:var(--g4);margin-top:2px">${fmtDate(p.date)} - ${fmtDate(p.fromDate)} to ${fmtDate(p.toDate)}</div></div>
        <span class="hr-badge hr-badge-paid">Paid</span>
      </div>
      <div style="font-size:12px;color:var(--g7);margin-top:6px">${round1(p.totalKg)} kg${p.rateKg ? ' @ ' + esc(afmCurrencyLabel()) + ' ' + p.rateKg + '/kg' : ' mixed rates'} - ${(p.records || []).length} entries</div>
      ${p.note ? `<div style="font-size:12px;color:var(--g4);margin-top:4px">${esc(p.note)}</div>` : ''}
      <div style="display:flex;gap:6px;margin-top:8px"><button class="del-btn" onclick="deleteCottonPickerPayment(${jsq(p.id)})">Delete Payment</button></div>
    </div>`).join('');

  const logRows = logs.map(l => `
    <div class="hr-card hr-card-cotton">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">
        <div><div style="font-size:14px;font-weight:800;color:var(--g7)">${esc(l.picker || 'Picker')} - ${round1(l.weightKg)} kg</div><div style="font-size:12px;color:var(--g4);margin-top:2px">${fmtDate(l.date)} - ${esc((l.fields || []).join(', '))}</div></div>
        <span class="hr-badge ${l.paid ? 'hr-badge-paid' : 'hr-badge-unpaid'}">${l.paid ? 'Paid' : 'Unpaid'}</span>
      </div>
      <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:8px">
        <span class="hr-badge hr-badge-kg">${round1(kgToMaund(l.weightKg))} mnd</span>
        <span class="hr-badge hr-badge-cost">${esc(afmCurrencyLabel())} ${Number(l.rateKg || 0)}/kg</span>
        ${hfLogBadge(l)}
      </div>
      ${l.note ? `<div style="font-size:12px;color:var(--g4);margin-top:6px">${esc(l.note)}</div>` : ''}
      <div style="display:flex;gap:6px;margin-top:9px">
        <button class="edit-btn" onclick="openCottonPickingModal(${jsq(l.id)})">Edit</button>
        <button class="del-btn" onclick="deleteCottonPicking(${jsq(l.id)})">Del</button>
      </div>
    </div>`).join('');

  listEl.innerHTML = `${pickerRows ? `<div style="margin-bottom:10px">${pickerRows}</div>` : ''}${paymentRows ? `<div style="font-size:12px;font-weight:800;color:var(--g4);text-transform:uppercase;margin:4px 0 7px">Recent Payments</div>${paymentRows}` : ''}<div style="font-size:12px;font-weight:800;color:var(--g4);text-transform:uppercase;margin:8px 0 7px">Picking Entries</div>${logRows}`;
}

// ================================================================
// SCALE ENTRY: SAC
// Weigh -> type -> Enter. Crop / fields / label stay put between sacs.
// ================================================================
let _hsSession = {n: 0, kg: 0};
let _hsRefreshT = null;
function hfDebouncedRegister() {
  clearTimeout(_hsRefreshT);
  _hsRefreshT = setTimeout(() => { _hfAm = null; try { renderHarvestRegister(); } catch(e) { typeof afmLogHandled === 'function' && afmLogHandled('harvest-flow:hfDebouncedRegister', e); } }, 500);
}
function hfFieldChips(selected) {
  const selectedIds=new Set((selected||[]).map(String));
  return (S.fields || []).map(f => `<button type="button" class="hf-chip ${selectedIds.has(String(f.id)) ? 'on' : ''}" data-fid="${esc(f.id)}" onclick="hfToggleChip(this)">${esc(f.name)}</button>`).join('');
}
function hfToggleChip(btn) { btn.classList.toggle('on'); if(document.getElementById('hs-weight')) hsPreviewSac(); }
function hfPickedFields(containerId) {
  return [...document.querySelectorAll('#' + containerId + ' .hf-chip.on')].map(b => String(b.dataset.fid||'')).filter(Boolean);
}
function hfFieldNames(fieldIds) {
  return (fieldIds||[]).map(id=>(S.fields||[]).find(f=>String(f.id)===String(id))?.name).filter(Boolean);
}

function openSacHarvestModal(id) {
  harvestEnsureStorage();
  _editSacHarvestId = id || null;
  const l = id ? (S.harvestSacLogs || []).find(x => x.id === id) : null;
  const seq = S.harvestSacSeq || {prefixA: 'ABCD', prefixB: 'ABCD', nextNo: 1};
  const last = S.harvestLast || {};
  const cropDefault = l?.crop || last.crop || defaultSacCrop();
  let pickedFields = l ? afmFieldIdsFor(l) : afmFieldIdsFor({fieldIds:last.fieldIds||[],fields:last.fields||[]});
  if(!l && !pickedFields.length && (S.fields || []).length === 1) pickedFields = [String(S.fields[0].id)];
  const prefixA = l?.seqPrefixA || seq.prefixA || 'ABCD';
  const prefixB = l?.seqPrefixB || seq.prefixB || 'ABCD';
  const seqNo = l?.seqNo || seq.nextNo || 1;
  if(!l) _hsSession = {n: 0, kg: 0};
  document.getElementById('generic-modal-title').textContent = l ? 'Edit Sac Weight' : 'Sac Calculator';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="frow">
      <div class="fg"><label class="fl">Crop</label><select class="fsel" id="hs-crop">${cropOptions(cropDefault)}</select></div>
      <div class="fg"><label class="fl">Date</label><input class="fi" type="date" id="hs-date" value="${l?.date || todayStr()}"></div>
    </div>
    <label class="fl">Field(s) - tap</label>
    <div class="hf-chips" id="hs-field-chips">${hfFieldChips(pickedFields) || '<span style="font-size:12px;color:var(--g4)">Add a field in Master Data first.</span>'}</div>
    <div class="hf-code" id="hs-code-preview"></div>
    <input class="fi hf-weight" type="number" inputmode="decimal" id="hs-weight" value="${l?.weightKg || ''}" placeholder="Scale kg" oninput="hsPreviewSac()" onkeydown="if(event.key==='Enter'){event.preventDefault();saveSacHarvest(true)}">
    <div id="hs-weight-preview" style="font-size:12px;color:var(--gm);margin:4px 0 8px;text-align:center"></div>
    <button class="btn-p" onclick="saveSacHarvest(true)">${l ? 'Save' : 'Save and next sac'}</button>
    <div class="hf-last" id="hs-last">${l ? '' : 'Nothing saved yet in this session.'}</div>
    <details class="hf-more"><summary>Sac label, crop cycle, destination, note</summary>
      <div class="frow">
        <div class="fg"><label class="fl">Label 1 - comes from (4 letters)</label><input class="fi" id="hs-prefix-a" maxlength="4" value="${esc(prefixA)}" oninput="hsPreviewSac()"></div>
        <div class="fg"><label class="fl">Label 2 - goes to (4 letters)</label><input class="fi" id="hs-prefix-b" maxlength="4" value="${esc(prefixB)}" oninput="hsPreviewSac()"></div>
      </div>
      <div class="fg"><label class="fl">Sac number</label><input class="fi" type="number" id="hs-seq-no" min="1" value="${seqNo}" oninput="hsPreviewSac()"></div>
      <div class="fg"><label class="fl">Crop cycle</label><select class="fsel" id="hs-cycle">${cycleOptionsHtml(l?.cycleAuto ? '' : (l?.cycleId || ''))}</select></div>
      <div class="frow">
        <div class="fg"><label class="fl">Destination</label><input class="fi" id="hs-destination" value="${esc(l?.destination || '')}" placeholder="Home / store / mandi"></div>
        <div class="fg"><label class="fl">Received by</label><input class="fi" id="hs-receiver" value="${esc(l?.receiver || '')}"></div>
      </div>
      <div class="fg"><label class="fl">Note</label><input class="fi" id="hs-note" value="${esc(l?.note || '')}" placeholder="slip, vehicle, dispute..."></div>
    </details>
    <button class="btn-s" onclick="hsDone()">Done</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
  hsPreviewSac();
  setTimeout(() => document.getElementById('hs-weight')?.focus(), 60);
}

function hsPreviewSac() {
  const a = cleanSacPart(document.getElementById('hs-prefix-a')?.value || '', '');
  const b = cleanSacPart(document.getElementById('hs-prefix-b')?.value || '', '');
  const n = parseInt(document.getElementById('hs-seq-no')?.value, 10) || 1;
  const weight = parseFloat(document.getElementById('hs-weight')?.value) || 0;
  const codeEl = document.getElementById('hs-code-preview');
  const wtEl = document.getElementById('hs-weight-preview');
  if(codeEl) codeEl.textContent = `${a || '____'}-${b || '____'}-${sacNoText(n)}`;
  if(wtEl) wtEl.textContent = weight ? `${round1(weight)} kg = ${roundMaund(weight)} maund` : '';
  const pa = document.getElementById('hs-prefix-a'); if(pa && pa.value !== a) pa.value = a;
  const pb = document.getElementById('hs-prefix-b'); if(pb && pb.value !== b) pb.value = b;
}
function hsDone() {
  closeGenericModal(); _editSacHarvestId = null;
  hfDebouncedRegister();
  hfRefreshViews();
}

function saveSacHarvest(addAnother) {
  harvestEnsureStorage();
  const fieldIds = hfPickedFields('hs-field-chips');
  const fields = hfFieldNames(fieldIds);
  const crop = document.getElementById('hs-crop')?.value || '';
  const date = document.getElementById('hs-date')?.value || todayStr();
  const prefixA = cleanSacPart(document.getElementById('hs-prefix-a')?.value || '', '');
  const prefixB = cleanSacPart(document.getElementById('hs-prefix-b')?.value || '', '');
  const seqNo = parseInt(document.getElementById('hs-seq-no')?.value, 10) || 0;
  const weightKg = parseFloat(document.getElementById('hs-weight')?.value) || 0;
  if(!fieldIds.length) { toast('Tap at least one field'); return; }
  if(!validSacPart(prefixA) || !validSacPart(prefixB)) { toast('Sac label needs 4 letters in each part (open the label section)'); return; }
  if(seqNo < 1) { toast('Enter the sac number'); return; }
  if(weightKg <= 0) { toast('Enter the scale weight in kg'); document.getElementById('hs-weight')?.focus(); return; }
  const seq = sacCode(prefixA, prefixB, seqNo);
  if((S.harvestSacLogs || []).find(x => x.id !== _editSacHarvestId && x.seq === seq)) { toast('Sac ' + seq + ' already exists'); return; }
  const prev = _editSacHarvestId ? (S.harvestSacLogs || []).find(x => x.id === _editSacHarvestId) : null;
  const prevAct = prev && prev.ledgerActivityId ? (S.activities || []).find(a => a.id === prev.ledgerActivityId) : null;
  if(prevAct && hfLocked(prevAct) && (Math.abs((Number(prev.weightKg) || 0) - weightKg) > 0.0001 || prev.crop !== crop)) {
    toast('This sac is already sold or in a lot. Remove it from that first to change weight or crop.'); return;
  }
  const rec = {
    id: _editSacHarvestId || uid(), date, crop, fieldIds, fields, cropId:afmCropIdFor({crop}),
    ...(prev?.unresolvedFieldRefs?.length?{unresolvedFieldRefs:prev.unresolvedFieldRefs,fieldReferenceUnresolved:true}:{}),
    ...(prev?.cropReferenceUnresolved?{cropReferenceUnresolved:true}:{}),
    cycleId: document.getElementById('hs-cycle')?.value || '',
    cycleAuto: !document.getElementById('hs-cycle')?.value,
    seqPrefixA: prefixA, seqPrefixB: prefixB, seqNo, seq, weightKg,
    allocation: prev?.allocation || 'Unassigned', holderId: prev?.holderId || '', saleId: prev?.saleId || '', lotId: prev?.lotId || '',
    pushed: prev ? prev.pushed : false,
    destination: document.getElementById('hs-destination')?.value.trim() || '',
    receiver: document.getElementById('hs-receiver')?.value.trim() || '',
    note: document.getElementById('hs-note')?.value.trim() || '',
    ledgerActivityId: prev?.ledgerActivityId || '',
    createdAt: prev?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  upsertHarvestActivityForSac(rec);          // no-op while rec.pushed === false
  if(_editSacHarvestId) S.harvestSacLogs = S.harvestSacLogs.map(x => x.id === _editSacHarvestId ? rec : x);
  else S.harvestSacLogs.unshift(rec);
  const wasEdit = !!_editSacHarvestId;
  if(!wasEdit) S.harvestSacSeq = {prefixA, prefixB, nextNo: seqNo + 1};
  S.harvestLast = {crop, fields, fieldIds};
  if(rec.pushed !== false) refreshCycleHarvestState();
  save();
  _hfAm = null;
  if(addAnother && !wasEdit) {
    _hsSession.n += 1; _hsSession.kg += weightKg;
    document.getElementById('hs-seq-no').value = S.harvestSacSeq.nextNo;
    document.getElementById('hs-weight').value = '';
    document.getElementById('hs-note').value = '';
    document.getElementById('hs-receiver').value = '';
    hsPreviewSac();
    const lastEl = document.getElementById('hs-last');
    if(lastEl) lastEl.textContent = `Saved ${seq} - ${round1(weightKg)} kg.  Session: ${_hsSession.n} sacs, ${Math.round(_hsSession.kg).toLocaleString()} kg`;
    document.getElementById('hs-weight').focus();
    hfDebouncedRegister();
  } else {
    closeGenericModal(); _editSacHarvestId = null;
    harvestRegisterTab = 'sacs';
    hfRefreshViews();
    toast('Sac saved');
  }
}

// ================================================================
// SCALE ENTRY: COTTON PICKING
// ================================================================
function hfRecentPickers() {
  const seen = []; (S.cottonPickings || []).forEach(l => { if(l.picker && !seen.includes(l.picker)) seen.push(l.picker); });
  return seen.slice(0, 14);
}
function hfPickerRate(name) {
  const hit = (S.cottonPickings || []).find(x => x.picker === name && Number(x.rateKg) > 0);
  return hit ? hit.rateKg : '';
}
function cpPickPicker(btn) {
  const name = btn.dataset.p;
  document.getElementById('cp-picker').value = name;
  const r = hfPickerRate(name);
  if(r !== '') document.getElementById('cp-rate').value = r;
  document.querySelectorAll('#cp-picker-chips .hf-chip').forEach(b => b.classList.toggle('on', b === btn));
  document.getElementById('cp-weight')?.focus();
}
function openCottonPickingModal(id) {
  harvestEnsureStorage();
  _editCottonPickingId = id || null;
  const l = id ? (S.cottonPickings || []).find(x => x.id === id) : null;
  const last = S.harvestLast || {};
  const cropDefault = l?.crop || defaultCottonCrop();
  let pickedFields = l ? afmFieldIdsFor(l) : afmFieldIdsFor({fieldIds:last.cottonFieldIds||last.fieldIds||[],fields:last.cottonFields||last.fields||[]});
  if(!l && !pickedFields.length && (S.fields || []).length === 1) pickedFields = [String(S.fields[0].id)];
  const lastRate = l?.rateKg || S.harvestLastCottonRate || '';
  const chips = hfRecentPickers().map(p => `<button type="button" class="hf-chip ${l?.picker === p ? 'on' : ''}" data-p="${esc(p)}" onclick="cpPickPicker(this)">${esc(p)}</button>`).join('');
  document.getElementById('generic-modal-title').textContent = l ? 'Edit Cotton Picking' : 'Cotton Picking';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="frow">
      <div class="fg"><label class="fl">Crop</label><select class="fsel" id="cp-crop">${cropOptions(cropDefault)}</select></div>
      <div class="fg"><label class="fl">Date</label><input class="fi" type="date" id="cp-date" value="${l?.date || todayStr()}"></div>
    </div>
    <label class="fl">Field(s) - tap</label>
    <div class="hf-chips" id="cp-field-chips">${hfFieldChips(pickedFields) || '<span style="font-size:12px;color:var(--g4)">Add a field in Master Data first.</span>'}</div>
    <label class="fl">Picker - tap or type</label>
    <div class="hf-chips" id="cp-picker-chips">${chips}</div>
    <input class="fi" id="cp-picker" value="${esc(l?.picker || '')}" placeholder="Picker name" style="margin-bottom:8px">
    <div class="frow">
      <div class="fg"><label class="fl">Weight (kg)</label><input class="fi hf-weight" type="number" inputmode="decimal" id="cp-weight" value="${l?.weightKg || ''}" placeholder="kg" onkeydown="if(event.key==='Enter'){event.preventDefault();saveCottonPicking(true)}"></div>
      <div class="fg"><label class="fl">Rate Rs/kg</label><input class="fi" type="number" inputmode="decimal" id="cp-rate" value="${lastRate}" placeholder="pay rate"></div>
    </div>
    <button class="btn-p mt8" onclick="saveCottonPicking(true)">${l ? 'Save' : 'Save and next picker'}</button>
    <div class="hf-last" id="cp-last">${l ? '' : 'Nothing saved yet in this session.'}</div>
    <details class="hf-more"><summary>Crop cycle, paid status, note</summary>
      <div class="fg"><label class="fl">Crop cycle</label><select class="fsel" id="cp-cycle">${cycleOptionsHtml(l?.cycleAuto ? '' : (l?.cycleId || ''))}</select></div>
      <div class="fg"><label class="fl">Paid?</label><select class="fsel" id="cp-paid"><option value="0" ${!l?.paid ? 'selected' : ''}>Unpaid</option><option value="1" ${l?.paid ? 'selected' : ''}>Paid outside app</option></select></div>
      <div class="fg"><label class="fl">Note</label><input class="fi" id="cp-note" value="${esc(l?.note || '')}" placeholder="quality, field corner, dispute..."></div>
    </details>
    <button class="btn-s" onclick="cpDone()">Done</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
  if(!l) _hsSession = {n: 0, kg: 0};
  setTimeout(() => document.getElementById(l ? 'cp-weight' : (hfRecentPickers().length ? 'cp-weight' : 'cp-picker'))?.focus(), 60);
}
function cpDone() { closeGenericModal(); _editCottonPickingId = null; hfDebouncedRegister(); hfRefreshViews(); }

function saveCottonPicking(addAnother) {
  harvestEnsureStorage();
  const fieldIds = hfPickedFields('cp-field-chips');
  const fields = hfFieldNames(fieldIds);
  const picker = document.getElementById('cp-picker')?.value.trim() || '';
  const weightKg = parseFloat(document.getElementById('cp-weight')?.value) || 0;
  const crop = document.getElementById('cp-crop')?.value || defaultCottonCrop();
  if(!fieldIds.length) { toast('Tap at least one field'); return; }
  if(!picker) { toast('Enter the picker name'); return; }
  if(weightKg <= 0) { toast('Enter the picker weight in kg'); document.getElementById('cp-weight')?.focus(); return; }
  const prev = _editCottonPickingId ? (S.cottonPickings || []).find(x => x.id === _editCottonPickingId) : null;
  const prevAct = prev && prev.ledgerActivityId ? (S.activities || []).find(a => a.id === prev.ledgerActivityId) : null;
  const rateKg = parseFloat(document.getElementById('cp-rate')?.value) || 0;
  if(prev && prev.paymentId && (Number(prev.weightKg) !== weightKg || prev.picker !== picker || Number(prev.rateKg || 0) !== rateKg)) {
    toast('This picking is already paid. Delete the picker payment first, then edit it.'); return;
  }
  if(prevAct && hfLocked(prevAct) && (Math.abs((Number(prev.weightKg) || 0) - weightKg) > 0.0001 || prev.crop !== crop)) {
    toast('This picking is already sold or in a lot. Remove it from that first to change weight or crop.'); return;
  }
  const rec = {
    id: _editCottonPickingId || uid(),
    date: document.getElementById('cp-date')?.value || todayStr(),
    crop, fieldIds, fields, cropId:afmCropIdFor({crop}),
    ...(prev?.unresolvedFieldRefs?.length?{unresolvedFieldRefs:prev.unresolvedFieldRefs,fieldReferenceUnresolved:true}:{}),
    ...(prev?.cropReferenceUnresolved?{cropReferenceUnresolved:true}:{}),
    cycleId: document.getElementById('cp-cycle')?.value || '',
    cycleAuto: !document.getElementById('cp-cycle')?.value,
    picker, weightKg, rateKg,
    paid: document.getElementById('cp-paid')?.value === '1' || !!prev?.paid,
    paymentId: prev?.paymentId || '',
    allocation: prev?.allocation || 'Unassigned', holderId: prev?.holderId || '', saleId: prev?.saleId || '', lotId: prev?.lotId || '',
    pushed: prev ? prev.pushed : false,
    note: document.getElementById('cp-note')?.value.trim() || '',
    ledgerActivityId: prev?.ledgerActivityId || '',
    createdAt: prev?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  upsertHarvestActivityForCotton(rec);       // no-op while rec.pushed === false
  if(_editCottonPickingId) S.cottonPickings = S.cottonPickings.map(x => x.id === _editCottonPickingId ? rec : x);
  else S.cottonPickings.unshift(rec);
  S.harvestLast = Object.assign({}, S.harvestLast || {}, {cottonFields: fields,cottonFieldIds:fieldIds});
  if(rateKg > 0) S.harvestLastCottonRate = rateKg;
  if(rec.pushed !== false) refreshCycleHarvestState();
  save();
  _hfAm = null;
  if(addAnother && !_editCottonPickingId) {
    _hsSession.n += 1; _hsSession.kg += weightKg;
    document.getElementById('cp-picker').value = '';
    document.getElementById('cp-weight').value = '';
    document.getElementById('cp-note').value = '';
    document.querySelectorAll('#cp-picker-chips .hf-chip').forEach(b => b.classList.remove('on'));
    // the new picker joins the quick list
    const box = document.getElementById('cp-picker-chips');
    if(box && !box.querySelector(`[data-p="${CSS.escape ? CSS.escape(picker) : picker}"]`)) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'hf-chip'; b.dataset.p = picker; b.textContent = picker; b.onclick = function() { cpPickPicker(this); };
      box.appendChild(b);
    }
    const lastEl = document.getElementById('cp-last');
    if(lastEl) lastEl.textContent = `Saved ${picker} - ${round1(weightKg)} kg.  Session: ${_hsSession.n} pickings, ${Math.round(_hsSession.kg).toLocaleString()} kg`;
    document.getElementById('cp-picker').focus();
    hfDebouncedRegister();
  } else {
    closeGenericModal(); _editCottonPickingId = null;
    harvestRegisterTab = 'cotton';
    hfRefreshViews();
    toast('Cotton picking saved');
  }
}

// ================================================================
// HARVEST LEDGER: select many -> assign / sell / lot split
// ================================================================
let hlSel = new Set();
let hlFilter = 'all';
let hlShown = 250;
let _hlRowsByDate = {};

function hlSetFilter(f) { hlFilter = f; hlShown = 250; renderHarvestLedger(); }
function hlMore() { hlShown += 250; renderHarvestLedger(); }
function hlClear() { hlSel.clear(); renderHarvestLedger(); }
function hlSelectedActs() { const m = hfActMap(); return [...hlSel].map(id => m.get(id)).filter(Boolean); }
function hlToggle(id) {
  const a = hfActMap().get(id);
  if(!a) return;
  if(hfLocked(a)) { toast(a.lotId ? 'In a lot. Edit or dissolve the lot below.' : 'Sold. Edit or delete the sale below to change it.'); return; }
  hlSel.has(id) ? hlSel.delete(id) : hlSel.add(id);
  const el = document.querySelector(`[data-hl="${id}"]`);
  if(el) { el.classList.toggle('on', hlSel.has(id)); const b = el.querySelector('.hf-box'); if(b) b.textContent = hlSel.has(id) ? '✓' : ''; }
  hlRenderSelBar();
}
function hlSelectDay(date) {
  const ids = (_hlRowsByDate[date] || []).filter(a => !hfLocked(a)).map(a => a.id);
  const all = ids.every(id => hlSel.has(id));
  ids.forEach(id => all ? hlSel.delete(id) : hlSel.add(id));
  renderHarvestLedger();
}
function hlSelectShown(onlyOpen) {
  Object.values(_hlRowsByDate).forEach(rows => rows.forEach(a => { if(!hfLocked(a) && (!onlyOpen || hfStatus(a) === 'open')) hlSel.add(a.id); }));
  renderHarvestLedger();
}
function hlRenderSelBar() {
  const bar = document.getElementById('hl-selbar');
  if(!bar) return;
  if(!hlSel.size) { bar.classList.add('hidden'); bar.innerHTML = ''; return; }
  const acts = hlSelectedActs();
  const kg = acts.reduce((n, a) => n + hfNetKgOf(a), 0);
  bar.classList.remove('hidden');
  bar.innerHTML = `<div class="hf-sel-info">${acts.length} selected - ${Math.round(kg * 10) / 10} kg - ${round1(kg / HF_KG_PER_MND)} mnd</div>
    <div class="hf-sel-btns"><button class="pri" onclick="hlOpenAssign()">Assign</button><button onclick="hlOpenSale()">Sell</button><button onclick="hlOpenLot()">Lot split</button><button class="ghost" onclick="hlClear()">Clear</button></div>`;
}

function renderHarvestLedger() {
  const feed = document.getElementById('hl-feed');
  const sumEl = document.getElementById('hl-summary');
  if(!feed) return;
  const am = hfActMap(true);
  const all = (S.activities || []).filter(a => a.type === 'Harvest');
  const cropSel = document.getElementById('hl-crop-filter');
  if(cropSel) {
    const prev = cropSel.value || 'all';
    const crops = [...new Set(all.map(a => a.crop).filter(Boolean))].sort();
    cropSel.innerHTML = '<option value="all">All crops</option>' + crops.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
    cropSel.value = crops.includes(prev) ? prev : 'all';
  }
  const crop = cropSel?.value || 'all';
  const src = document.getElementById('hl-source-filter')?.value || 'all';
  const base = all.filter(a => (crop === 'all' || a.crop === crop) && (src === 'all' || harvestLedgerSource(a) === src));
  hlSel = new Set([...hlSel].filter(id => am.has(id)));

  const stat = {};
  base.forEach(a => { const st = hfStatus(a); const o = stat[st] || (stat[st] = {n: 0, kg: 0}); o.n++; o.kg += hfKgOf(a); });
  const totKg = base.reduce((n, a) => n + hfKgOf(a), 0);
  const kgOfSt = st => (stat[st] ? stat[st].kg : 0);
  const cutKg = (S.harvestSales || []).filter(s => crop === 'all' || s.crop === crop).reduce((n, s) => n + (Number(s.cutKg) || 0), 0);
  const holders = Object.keys(stat).filter(k => k.indexOf('h:') === 0).sort();
  const chip = (key, label, n) => `<button class="hf-chip ${hlFilter === key ? 'on' : ''}" onclick="hlSetFilter(${jsq(key)})">${esc(label)} (${n})</button>`;
  const chips = [chip('all', 'All', base.length), chip('open', 'Unassigned', stat.open ? stat.open.n : 0)]
    .concat(stat.store ? [chip('store', 'Store', stat.store.n)] : [])
    .concat(stat.sold ? [chip('sold', 'Sold', stat.sold.n)] : [])
    .concat(stat.lot ? [chip('lot', 'Lots', stat.lot.n)] : [])
    .concat(holders.map(k => chip(k, hfPartyName(k.slice(2)), stat[k].n))).join('');
  if(hlFilter !== 'all' && hlFilter !== 'open' && !stat[hlFilter]) hlFilter = 'all';

  // Step 3: the Entries / Kg / Maund cards follow the chip picked in Step 2
  const selRows = base.filter(a => hlFilter === 'all' || hfStatus(a) === hlFilter);
  const selKg = selRows.reduce((n, a) => n + hfKgOf(a), 0);
  const selLabel = hlFilter === 'all' ? '' : ' - ' + (hlFilter === 'open' ? 'Unassigned' : hfStatusLabel(hlFilter));
  const saleRs = (S.activities || []).filter(a => a.type === 'Sale' && (crop === 'all' || a.crop === crop)).reduce((n, a) => n + (Number(a.amount) || 0), 0);
  const brkOrder = ['sold', 'store'].concat(holders, ['lot', 'open']);
  const brkRows = brkOrder.filter(k => stat[k]).map(k => {
    const o = stat[k], pct = totKg > 0 ? o.kg / totKg * 100 : 0;
    const name = k === 'open' ? 'Unassigned' : k === 'h:owner' ? 'You (home)' : hfStatusLabel(k);
    const extra = k === 'sold' && saleRs > 0 ? `<div style="font-size:11px;color:var(--g4)">${fmtRs(saleRs)} recorded</div>` : '';
    return `<tr class="hl-brk-row ${hlFilter === k ? 'on' : ''}" onclick="hlSetFilter(${jsq(k)})" style="border-top:1px solid var(--g1);cursor:pointer">
      <td style="padding:7px 8px;font-weight:600">${esc(name)}${extra}</td>
      <td style="padding:7px 5px;text-align:right">${o.n}</td>
      <td style="padding:7px 5px;text-align:right">${Math.round(o.kg).toLocaleString()}</td>
      <td style="padding:7px 5px;text-align:right">${round1(o.kg / HF_KG_PER_MND)}</td>
      <td style="padding:7px 8px;text-align:right;min-width:64px"><div style="font-weight:700">${round1(pct)}%</div><div style="height:4px;border-radius:2px;background:var(--g1);margin-top:3px"><div style="height:4px;border-radius:2px;background:var(--gm,#2e7d32);width:${Math.min(100, pct)}%"></div></div></td></tr>`;
  }).join('');
  const brkHtml = brkRows ? `<div style="font-size:12px;font-weight:700;color:var(--g7);margin:6px 0">🧭 Where is the grain? (tap a row to filter)</div>
    <div style="overflow-x:auto;border:1px solid var(--g2);border-radius:10px;margin-bottom:10px"><table style="width:100%;border-collapse:collapse;font-size:12px">
      <thead><tr style="background:var(--g1);color:var(--g4)"><th style="padding:6px 8px;text-align:left">Status</th><th style="padding:6px 5px;text-align:right">Entries</th><th style="padding:6px 5px;text-align:right">Kg</th><th style="padding:6px 5px;text-align:right">Maund</th><th style="padding:6px 8px;text-align:right">Share</th></tr></thead>
      <tbody>${brkRows}<tr style="border-top:2px solid var(--g2);font-weight:800"><td style="padding:7px 8px">Total</td><td style="padding:7px 5px;text-align:right">${base.length}</td><td style="padding:7px 5px;text-align:right">${Math.round(totKg).toLocaleString()}</td><td style="padding:7px 5px;text-align:right">${round1(totKg / HF_KG_PER_MND)}</td><td style="padding:7px 8px;text-align:right">100%</td></tr></tbody>
    </table></div>` : '';

  if(sumEl) sumEl.innerHTML = `
    <div class="hr-summary" style="padding:0 0 8px">
      <div class="hr-stat"><div class="hr-stat-val">${selRows.length}</div><div class="hr-stat-lbl">Entries${esc(selLabel)}</div></div>
      <div class="hr-stat"><div class="hr-stat-val">${Math.round(selKg).toLocaleString()}</div><div class="hr-stat-lbl">Kg${esc(selLabel)}</div></div>
      <div class="hr-stat"><div class="hr-stat-val">${round1(selKg / HF_KG_PER_MND)}</div><div class="hr-stat-lbl">Maund${esc(selLabel)}</div></div>
      <div class="hr-stat ${kgOfSt('open') ? 'hr-warn' : ''}"><div class="hr-stat-val">${Math.round(kgOfSt('open')).toLocaleString()}</div><div class="hr-stat-lbl">Unassigned Kg</div></div>
      <div class="hr-stat"><div class="hr-stat-val">${Math.round(kgOfSt('sold')).toLocaleString()}</div><div class="hr-stat-lbl">Sold Kg</div></div>
      <div class="hr-stat"><div class="hr-stat-val">${Math.round(cutKg * 10) / 10}</div><div class="hr-stat-lbl">Buyer cut Kg</div></div>
    </div>
    ${(() => { const un = hfUnpushed('sac').length + hfUnpushed('cotton').length; return un ? `<div class="hf-banner warn"><div><b>${un} entries are still at the scale.</b><br>They are not in this ledger yet.</div><button class="btn-p" onclick="showPage('harvest-register')">Go to register</button></div>` : ''; })()}
    ${brkHtml}
    ${grainStockPanelHtml(crop)}
    <div class="hf-filters">${chips}</div>
    <div style="display:flex;gap:6px;margin-bottom:8px">
      <button class="btn-s" style="margin:0;padding:9px" onclick="hlSelectShown(true)">Select all unassigned</button>
      <button class="btn-s" style="margin:0;padding:9px" onclick="hlSelectShown(false)">Select all shown</button>
    </div>`;

  const rows = selRows.slice().sort((x, y) => (y.date || '').localeCompare(x.date || ''));
  const sacMap = new Map((S.harvestSacLogs || []).map(l => [l.id, l]));
  const cotMap = new Map((S.cottonPickings || []).map(l => [l.id, l]));
  _hlRowsByDate = {};
  if(!rows.length) {
    feed.innerHTML = '<div style="text-align:center;padding:40px 20px;color:var(--g4)"><div style="font-size:40px">🌾</div><div style="font-size:14px;margin-top:8px">Nothing here. Weigh sacs or pickings in the Harvest Register and push them to this ledger.</div></div>';
  } else {
    const shown = rows.slice(0, hlShown);
    shown.forEach(a => { (_hlRowsByDate[a.date] = _hlRowsByDate[a.date] || []).push(a); });
    let html = '';
    Object.keys(_hlRowsByDate).sort((a, b) => b.localeCompare(a)).forEach(date => {
      const grp = _hlRowsByDate[date];
      const dayKg = grp.reduce((n, a) => n + hfKgOf(a), 0);
      html += `<div class="day-label" style="display:flex;justify-content:space-between;align-items:center"><span>${fmtDate(date)} - ${Math.round(dayKg).toLocaleString()} kg</span><button class="hf-edit" style="font-size:12px;font-weight:800;color:var(--gm)" onclick="hlSelectDay(${jsq(date)})">Select day</button></div>`;
      grp.forEach(a => {
        const st = hfStatus(a), locked = hfLocked(a), on = hlSel.has(a.id);
        const log = a.source === 'harvestSac' ? sacMap.get(a.sourceId) : a.source === 'cottonPicking' ? cotMap.get(a.sourceId) : null;
        const title = a.source === 'harvestSac' ? ((log && log.seq) || 'Sac') : a.source === 'cottonPicking' ? ((log && log.picker) || 'Picker') : 'Manual harvest';
        html += `<div class="hf-row ${on ? 'on' : ''} ${locked ? 'dim' : ''}" data-hl="${a.id}" onclick="hlToggle(${jsq(a.id)})">
          <div class="hf-box">${on ? '✓' : ''}</div>
          <div class="hf-main"><b>${esc(title)} - ${round1(hfKgOf(a))} kg</b><small>${esc((a.fields || []).join(', '))}${a.crop ? ' - ' + esc(a.crop) : ''}</small>${typeof sgRowNote === 'function' ? sgRowNote(a) : ''}</div>
          <span class="hr-badge ${hfStatusClass(st)}">${esc(hfStatusLabel(st, a))}</span>
          <button class="hf-edit" aria-label="Edit entry" onclick="event.stopPropagation();openHarvestLedgerEntry(${jsq(a.id)})">✎</button></div>`;
      });
    });
    if(rows.length > hlShown) html += `<button class="btn-s" onclick="hlMore()">Show ${Math.min(250, rows.length - hlShown)} more of ${rows.length - hlShown}</button>`;
    feed.innerHTML = html;
  }
  hlRenderExtra(crop);
  hlRenderSelBar();
}

// ================================================================
// SELL FROM STOCK (opened from Add activity > Sale)
// Pick crop -> store -> quantity -> rate, then the usual sale sheet (buyer cut, commission, shares) takes over.
// It sells real harvest entries, so grain stock goes down and the revenue is booked once.
// ================================================================
let _hsf = {crop: '', store: 'all', picked: new Set()};

function hsfEligible() {
  return (S.activities || []).filter(a => a.type === 'Harvest' && !hfLocked(a) && hfNetKgOf(a) > 0 && hfKgOf(a) > 0);
}
function hsfStoreOf(a) { return hfStatus(a); }   // open | store | h:owner | h:<partnerId>
function hsfStoreName(k) { return k === 'open' ? 'Unassigned' : k === 'store' ? 'Combined store' : k === 'h:owner' ? 'You (home)' : hfStatusLabel(k); }
function hsfTitle(a) {
  if(a.source === 'harvestSac') { const l = (S.harvestSacLogs || []).find(x => x.id === a.sourceId); return (l && l.seq) || 'Sac'; }
  if(a.source === 'cottonPicking') { const l = (S.cottonPickings || []).find(x => x.id === a.sourceId); return (l && l.picker) || 'Picker'; }
  return 'Manual harvest';
}
function hsfRows() {
  return hsfEligible().filter(a => a.crop === _hsf.crop && (_hsf.store === 'all' || hsfStoreOf(a) === _hsf.store))
    .sort((x, y) => (x.date || '').localeCompare(y.date || '') || hfNetKgOf(x) - hfNetKgOf(y));
}
// Shown on the Add activity > Sale form so the person can reach the stock flow
function hsfRenderBanner(type) {
  const body = document.querySelector('#step-2 .mbody');
  if(!body) return;
  let el = document.getElementById('sale-stock-banner');
  const show = type === 'Sale' && !_bankActivityContext && hsfEligible().length > 0;
  if(!show) { if(el) el.classList.add('hidden'); return; }
  if(!el) { el = document.createElement('div'); el.id = 'sale-stock-banner'; el.className = 'hf-banner ok'; body.insertBefore(el, body.firstChild); }
  el.classList.remove('hidden');
  el.innerHTML = `<div><b>Selling harvested grain?</b><br>Choose the crop, the store it comes from, the quantity and the rate. Grain stock goes down and the money is recorded for you.</div><button class="btn-p" type="button" onclick="hsfOpen()">Sell from harvest stock</button>`;
}
function hsfOpen() {
  const el = document.getElementById('modal-overlay');
  if(el && !el.classList.contains('hidden') && typeof closeModalAct === 'function') closeModalAct();
  const rows = hsfEligible();
  if(!rows.length) { toast('No unsold harvest entries to sell'); return; }
  const crops = [...new Set(rows.map(a => a.crop).filter(Boolean))].sort();
  _hsf = {crop: crops.includes(_hsf.crop) ? _hsf.crop : (crops[0] || ''), store: 'all', picked: new Set()};
  document.getElementById('generic-modal-title').textContent = 'Sell from harvest stock';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="fg"><label class="fl">Crop</label><select class="fsel" id="hsf-crop" onchange="hsfCropChange(this.value)">${crops.map(c => `<option value="${esc(c)}" ${c === _hsf.crop ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></div>
    <div class="fg"><label class="fl">Sell from</label><select class="fsel" id="hsf-store" onchange="hsfStoreChange(this.value)"></select></div>
    <div class="frow">
      <div class="fg"><label class="fl">Quantity</label><input class="fi" type="number" inputmode="decimal" id="hsf-qty" placeholder="0"></div>
      <div class="fg"><label class="fl">Unit</label><select class="fsel" id="hsf-unit"><option value="mnd">Maund (40 kg)</option><option value="kg">Kg</option></select></div>
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">Rate Rs / maund</label><input class="fi" type="number" inputmode="decimal" id="hsf-rate" placeholder="0" oninput="hsfCalc()"></div>
      <div class="fg"><label class="fl">&nbsp;</label><button class="btn-s" type="button" style="margin:0" onclick="hsfAutoPick()">Auto-pick sacs</button></div>
    </div>
    <div id="hsf-calc" class="hf-calc"></div>
    <div class="fl" style="margin-top:8px">Entries to sell (tap to tick or untick)</div>
    <div id="hsf-list" style="max-height:34vh;overflow-y:auto"></div>
    <button class="btn-p mt8" type="button" onclick="hsfContinue()">Continue to sale details</button>
    <button class="btn-s" type="button" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
  hsfFillStores(); hsfRender();
}
function hsfFillStores() {
  const sel = document.getElementById('hsf-store'); if(!sel) return;
  const rows = hsfEligible().filter(a => a.crop === _hsf.crop);
  const by = {};
  rows.forEach(a => { const k = hsfStoreOf(a); by[k] = (by[k] || 0) + hfNetKgOf(a); });
  const order = ['store', 'h:owner'].concat(Object.keys(by).filter(k => k.indexOf('h:') === 0 && k !== 'h:owner').sort(), ['open']).filter(k => by[k] > 0);
  const total = rows.reduce((n, a) => n + hfNetKgOf(a), 0);
  sel.innerHTML = `<option value="all">All unsold (${Math.round(total).toLocaleString()} kg / ${round1(total / HF_KG_PER_MND)} mnd)</option>` +
    order.map(k => `<option value="${esc(k)}">${esc(hsfStoreName(k))} (${Math.round(by[k]).toLocaleString()} kg / ${round1(by[k] / HF_KG_PER_MND)} mnd)</option>`).join('');
  sel.value = (_hsf.store === 'all' || by[_hsf.store] > 0) ? _hsf.store : 'all';
  _hsf.store = sel.value;
}
function hsfCropChange(v) { _hsf.crop = v; _hsf.store = 'all'; _hsf.picked = new Set(); hsfFillStores(); hsfRender(); }
function hsfStoreChange(v) { _hsf.store = v; _hsf.picked = new Set(); hsfRender(); }
function hsfToggle(id) { _hsf.picked.has(id) ? _hsf.picked.delete(id) : _hsf.picked.add(id); hsfRender(); }
function hsfPickedKg() {
  const m = hfActMap(true);
  return [..._hsf.picked].reduce((n, id) => n + (m.get(id) ? hfNetKgOf(m.get(id)) : 0), 0);
}
function hsfAutoPick() {
  const qty = parseFloat((document.getElementById('hsf-qty') || {}).value) || 0;
  const unit = (document.getElementById('hsf-unit') || {}).value || 'mnd';
  const target = unit === 'mnd' ? qty * HF_KG_PER_MND : qty;
  if(!(target > 0)) { toast('Enter the quantity first'); return; }
  const rows = hsfRows();
  const avail = rows.reduce((n, a) => n + hfNetKgOf(a), 0);
  if(avail <= 0) { toast('Nothing available in this store'); return; }
  const out = []; let sum = 0;
  for(const a of rows) {
    if(sum >= target) break;
    out.push(a); sum += hfNetKgOf(a);
  }
  // the last entry may overshoot a lot: drop it when stopping one entry earlier is closer to the request
  if(out.length > 1) {
    const last = hfNetKgOf(out[out.length - 1]);
    if(Math.abs(sum - last - target) < Math.abs(sum - target)) { out.pop(); sum -= last; }
  }
  _hsf.picked = new Set(out.map(a => a.id));
  hsfRender();
  if(target > avail + 0.001) toast(`Only ${round1(avail)} kg available here. All of it is selected`);
}
function hsfCalc() {
  const box = document.getElementById('hsf-calc'); if(!box) return;
  const kg = hsfPickedKg(), rate = parseFloat((document.getElementById('hsf-rate') || {}).value) || 0;
  const qty = parseFloat((document.getElementById('hsf-qty') || {}).value) || 0;
  const unit = (document.getElementById('hsf-unit') || {}).value || 'mnd';
  const want = unit === 'mnd' ? qty * HF_KG_PER_MND : qty;
  const diff = want > 0 && _hsf.picked.size ? kg - want : 0;
  box.innerHTML = `Selected <b>${_hsf.picked.size}</b> entries = <b>${round1(kg)} kg</b> (${round1(kg / HF_KG_PER_MND)} mnd)${Math.abs(diff) > 0.5 ? ` - ${diff > 0 ? 'over' : 'under'} your quantity by ${round1(Math.abs(diff))} kg (sacs are sold whole)` : ''}${rate > 0 ? `<br>${round1(kg / HF_KG_PER_MND)} mnd x ${fmtRs(rate)} = <b>${fmtRs(afmRoundMoney(kg / HF_KG_PER_MND * rate))}</b> before any buyer cut` : ''}`;
}
function hsfRender() {
  const list = document.getElementById('hsf-list'); if(!list) return;
  const rows = hsfRows();
  list.innerHTML = rows.length ? rows.map(a => {
    const on = _hsf.picked.has(a.id);
    return `<div class="hf-row ${on ? 'on' : ''}" onclick="hsfToggle(${jsq(a.id)})"><div class="hf-box">${on ? '✓' : ''}</div>
      <div class="hf-main"><b>${esc(hsfTitle(a))} - ${round1(hfNetKgOf(a))} kg</b><small>${esc(fmtDate(a.date))}${(a.fields || []).length ? ' - ' + esc(a.fields.join(', ')) : ''}</small></div>
      <span class="hr-badge ${hfStatusClass(hsfStoreOf(a))}">${esc(hsfStoreName(hsfStoreOf(a)))}</span></div>`;
  }).join('') : '<div style="padding:14px;text-align:center;color:var(--g4);font-size:13px">No unsold entries of this crop in this store.</div>';
  hsfCalc();
}
function hsfContinue() {
  const ids = [..._hsf.picked];
  if(!ids.length) { toast('Pick the entries to sell. Use Auto-pick or tap them'); return; }
  const rate = (document.getElementById('hsf-rate') || {}).value || '';
  hlSel = new Set(ids);
  hlOpenSale();
  const r = document.getElementById('hsale-rate');
  if(r && rate) { r.value = rate; hsaleCalc(); }
}

// ---------------------------------------------------------------- assign
function hlOpenAssign() {
  const acts = hlSelectedActs();
  if(!acts.length) { toast('Select entries first'); return; }
  const kg = acts.reduce((n, a) => n + hfKgOf(a), 0);
  document.getElementById('generic-modal-title').textContent = `Assign ${acts.length} entries (${Math.round(kg * 10) / 10} kg)`;
  document.getElementById('generic-modal-body').innerHTML = `
    <div style="font-size:12px;color:var(--g4)">Who takes this grain? Store means the combined store that nobody has taken yet.</div>
    <div class="hf-bigbtns">
      ${hfParties().map(p => `<button onclick="hlAssign(${jsq(p.id)})">${p.id === 'owner' ? 'You' : esc(p.name)}</button>`).join('')}
      <button onclick="hlAssign('store')">Combined store</button>
      <button onclick="hlAssign('open')">Back to unassigned</button>
    </div>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}
function hlAssign(holder) {
  let n = 0, skipped = 0, kg = 0;
  hlSelectedActs().forEach(a => { if(hfLocked(a)) { skipped++; return; } hfSetHolder(a, holder); n++; kg += hfNetKgOf(a); });
  hlSel.clear();
  save(); closeGenericModal(); hfRefreshViews();
  const who = holder === 'store' ? 'the combined store' : holder === 'open' ? 'unassigned' : hfPartyName(holder);
  toast(`${n} entries (${Math.round(kg * 10) / 10} kg) to ${who}${skipped ? ` - ${skipped} skipped (sold or in a lot)` : ''}`);
}

// ---------------------------------------------------------------- sale
let _hsale = null;
const _v = id => (document.getElementById(id) || {}).value || '';

function hlOpenSale(saleId) {
  const am = hfActMap(true);
  const editing = saleId ? (S.harvestSales || []).find(s => s.id === saleId) : null;
  let acts;
  if(editing) acts = editing.actIds.map(id => am.get(id)).filter(Boolean);
  else acts = hlSelectedActs().filter(a => !hfLocked(a));
  if(!acts.length) { toast(editing ? 'The sale entries could not be found' : 'Select entries that are not already sold or in a lot'); return; }
  const skipped = editing ? 0 : hlSel.size - acts.length;
  const crops = [...new Set(acts.map(a => a.crop || ''))];
  if(crops.length > 1) { toast('Sell one crop at a time. You selected: ' + crops.filter(Boolean).join(', ')); return; }
  const grossKg = Math.round(acts.reduce((n, a) => n + hfNetKgOf(a), 0) * 1000) / 1000;
  const parties = hfParties();
  let defPct = {};
  if(editing) (editing.shares || []).forEach(s => { defPct[s.partyId] = s.pct; });
  else {
    const w = {}; parties.forEach(p => { w[p.id] = 0; });
    acts.forEach(a => { const e = hfEntitle(a); parties.forEach(p => { w[p.id] += hfNetKgOf(a) * (e[p.id] || 0) / 100; }); });
    parties.forEach(p => { defPct[p.id] = grossKg > 0 ? Math.round(w[p.id] * 100 / grossKg * 100) / 100 : 0; });
  }
  _hsale = {editId: editing ? editing.id : '', actIds: acts.map(a => a.id), grossKg, crop: crops[0] || '', parties, mode: 'pct', vals: defPct, rest: 'owner'};
  const e = editing || {};
  document.getElementById('generic-modal-title').textContent = editing ? 'Edit sale' : 'Sell grain';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="hf-calc"><b>${acts.length}</b> entries - gross <b>${round1(grossKg)} kg</b> (${round1(grossKg / HF_KG_PER_MND)} mnd) - ${esc(crops[0] || 'crop not set')}${skipped ? ` - ${skipped} skipped (already sold or in a lot)` : ''}</div>
    <div class="frow">
      <div class="fg"><label class="fl">Sale date</label><input class="fi" type="date" id="hsale-date" value="${e.date || todayStr()}"></div>
      <div class="fg"><label class="fl">Buyer / arhti</label><input class="fi" id="hsale-buyer" list="kh-party-dl" onfocus="khFillPartyDatalist('kh-party-dl')" value="${esc(e.buyer || '')}" placeholder="Empty = cash sale"><datalist id="kh-party-dl"></datalist></div>
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">Buyer's weight cut</label><input class="fi" type="number" inputmode="decimal" id="hsale-cut" value="${e.cutValue || ''}" placeholder="0" oninput="hsaleCalc()"></div>
      <div class="fg"><label class="fl">Cut is in</label><select class="fsel" id="hsale-cutmode" onchange="hsaleCalc()"><option value="kg" ${(e.cutMode || 'kg') === 'kg' ? 'selected' : ''}>kg (total)</option><option value="kgpm" ${e.cutMode === 'kgpm' ? 'selected' : ''}>kg per maund</option><option value="pct" ${e.cutMode === 'pct' ? 'selected' : ''}>% of weight</option></select></div>
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">Rate Rs / maund (40 kg)</label><input class="fi" type="number" inputmode="decimal" id="hsale-rate" value="${e.rate || ''}" placeholder="0" oninput="hsaleCalc()"></div>
      <div class="fg"><label class="fl">Kept by buyer Rs (commission)</label><input class="fi" type="number" inputmode="decimal" id="hsale-ded" value="${e.deductions || ''}" placeholder="arhti commission" oninput="hsaleCalc()"></div>
    </div>
    <div style="font-size:11px;color:var(--g4);margin:-4px 0 6px">Only money the buyer or arhti keeps out of the payment. Labour, transport or any cost you paid yourself belongs in Expenses, so the buyer still owes the full amount.</div>
    <div id="hsale-calc" class="hf-calc"></div>
    <div class="frow">
      <div class="fg"><label class="fl">Received now Rs</label><input class="fi" type="number" inputmode="decimal" id="hsale-recv" value="${e.received || ''}" placeholder="0"></div>
      <div class="fg"><label class="fl">Balance due on</label><input class="fi" type="date" id="hsale-due" value="${e.dueDate || ''}"></div>
    </div>
    <div class="fg"><label class="fl">Money collected by</label><select class="fsel" id="hsale-by">${parties.map(p => `<option value="${esc(p.id)}" ${String(e.receivedBy || 'owner') === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
    <div style="font-weight:800;font-size:13px;margin:10px 0 2px">Sale proceeds go to</div>
    <div class="hf-seg"><button id="hsale-m-pct" class="on" onclick="hsaleMode('pct')">By %</button><button id="hsale-m-kg" onclick="hsaleMode('kg')">By fixed kg</button></div>
    <div id="hsale-split"></div>
    <button class="btn-p mt8" onclick="hsaleSave()">${editing ? 'Save changes' : 'Save sale'}</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
  hsaleRender();
  hsaleCalc();
}
function hsaleRead() {
  const g = _hsale.grossKg;
  const cv = parseFloat(_v('hsale-cut')) || 0, mode = _v('hsale-cutmode') || 'kg';
  let cutKg = mode === 'pct' ? g * cv / 100 : mode === 'kgpm' ? (g / HF_KG_PER_MND) * cv : cv;
  cutKg = Math.round(Math.min(Math.max(0, cutKg), g) * 1000) / 1000;
  const netKg = Math.round((g - cutKg) * 1000) / 1000;
  const rate = parseFloat(_v('hsale-rate')) || 0;
  const ded = Math.max(0, parseFloat(_v('hsale-ded')) || 0);
  const goods = afmRoundMoney(netKg / HF_KG_PER_MND * rate);
  return {g, cutKg, cutValue: cv, cutMode: mode, netKg, rate, ded, goods, amount: Math.max(0, goods - ded)};
}
function hsaleShares(c) {
  const ps = _hsale.parties, rows = [];
  if(_hsale.mode === 'pct') {
    let sum = 0;
    ps.forEach((p, i) => { const v = Math.max(0, parseFloat(_v('hsale-s-' + i)) || 0); sum += v; rows.push({partyId: p.id, pct: v}); });
    if(Math.abs(sum - 100) > 0.05) return {error: `Shares add up to ${round1(sum)}%, they must make 100%`, sum, rows};
    const out = rows.filter(r => r.pct > 0);
    if(out.length && sum !== 100) {   // absorb the (<= 0.05%) slack so the shares add to exactly 100
      const big = out.reduce((m, r) => r.pct > m.pct ? r : m, out[0]);
      big.pct = Math.round((big.pct + 100 - sum) * 10000) / 10000;
    }
    return {rows: out, sum};
  }
  const restId = _v('hsale-rest') || _hsale.rest;
  let used = 0;
  ps.forEach((p, i) => { if(p.id === restId) return; const v = Math.max(0, parseFloat(_v('hsale-s-' + i)) || 0); used += v; rows.push({partyId: p.id, pct: c.netKg > 0 ? v * 100 / c.netKg : 0, kg: v}); });
  const restKg = c.netKg - used;
  if(restKg < -0.01) return {error: `Fixed kg (${round1(used)}) is more than the net weight (${round1(c.netKg)} kg)`, restKg, rows};
  rows.push({partyId: restId, pct: c.netKg > 0 ? Math.max(0, restKg) * 100 / c.netKg : 0, kg: Math.max(0, restKg)});
  return {rows: rows.filter(r => r.pct > 0.0001), restKg};
}
function hsaleRender() {
  const box = document.getElementById('hsale-split');
  if(!box) return;
  const ps = _hsale.parties, kg = _hsale.mode === 'kg';
  document.getElementById('hsale-m-pct').classList.toggle('on', !kg);
  document.getElementById('hsale-m-kg').classList.toggle('on', kg);
  box.innerHTML = `<div class="hf-split">
    ${kg ? `<div class="fg" style="margin-bottom:4px"><label class="fl">Everything else goes to</label><select class="fsel" id="hsale-rest" onchange="_hsale.rest=this.value;hsaleRender();hsaleCalc()">${ps.map(p => `<option value="${esc(p.id)}" ${p.id === _hsale.rest ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>` : ''}
    ${ps.map((p, i) => {
      const isRest = kg && p.id === _hsale.rest;
      const v = _hsale.vals[p.id] == null ? '' : _hsale.vals[p.id];
      return `<div class="hf-split-row"><span><b>${esc(p.name)}</b></span><input class="fi" type="number" inputmode="decimal" id="hsale-s-${i}" value="${v}" ${isRest ? 'disabled' : ''} placeholder="${kg ? 'kg' : '%'}" oninput="hsaleCalc()"><span id="hsale-a-${i}" style="text-align:right;font-size:12px;color:var(--gm)"></span></div>`;
    }).join('')}
    <div id="hsale-sum" style="font-size:12px;margin-top:4px"></div></div>`;
}
function hsaleCalc() {
  if(!_hsale) return;
  const c = hsaleRead(), box = document.getElementById('hsale-calc');
  if(box) box.innerHTML = `Gross <b>${round1(c.g)}</b> kg - cut <b>${round1(c.cutKg)}</b> kg = net <b>${round1(c.netKg)} kg</b> (${round1(c.netKg / HF_KG_PER_MND)} mnd)<br>${round1(c.netKg / HF_KG_PER_MND)} mnd x ${fmtRs(c.rate)} = ${fmtRs(c.goods)}${c.ded ? ` - ${fmtRs(c.ded)} kept by buyer` : ''} = <b>${fmtRs(c.amount)}</b>`;
  const sh = hsaleShares(c);
  const ps = _hsale.parties;
  ps.forEach((p, i) => {
    const out = document.getElementById('hsale-a-' + i); if(!out) return;
    const row = (sh.rows || []).find(r => r.partyId === p.id);
    out.textContent = row ? `${fmtRs(c.amount * row.pct / 100)}${_hsale.mode === 'kg' ? ' - ' + round1(row.kg || 0) + ' kg' : ''}` : '';
    if(_hsale.mode === 'kg' && p.id === (_v('hsale-rest') || _hsale.rest)) { const inp = document.getElementById('hsale-s-' + i); if(inp) inp.value = row ? Math.round(row.kg * 100) / 100 : 0; }
  });
  const sum = document.getElementById('hsale-sum');
  if(sum) { sum.textContent = sh.error ? sh.error : (_hsale.mode === 'pct' ? 'Total 100%' : 'All net kg are assigned'); sum.style.color = sh.error ? 'var(--rd)' : 'var(--gm)'; }
}
function hsaleMode(m) {
  if(!_hsale || _hsale.mode === m) return;
  const c = hsaleRead(), sh = hsaleShares(c);
  const pct = {};
  _hsale.parties.forEach(p => { const r = (sh.rows || []).find(x => x.partyId === p.id); pct[p.id] = r ? r.pct : 0; });
  if(m === 'kg') {
    let best = 'owner', mx = -1; _hsale.parties.forEach(p => { if(pct[p.id] > mx) { mx = pct[p.id]; best = p.id; } });
    _hsale.rest = best;
    const vals = {}; _hsale.parties.forEach(p => { vals[p.id] = Math.round(c.netKg * pct[p.id] / 100 * 100) / 100; });
    _hsale.vals = vals;
  } else {
    const vals = {}; _hsale.parties.forEach(p => { vals[p.id] = Math.round(pct[p.id] * 100) / 100; });
    _hsale.vals = vals;
  }
  _hsale.mode = m;
  hsaleRender(); hsaleCalc();
}
function hfSaleKhata(sale) {
  if(!sale.buyer || typeof khFindOrCreateParty !== 'function') return [];
  const p = khFindOrCreateParty(sale.buyer, 'Arhti / Dealer');
  if(!p) return [];
  const now = new Date().toISOString(), ids = [];
  const r2 = typeof khR2 === 'function' ? khR2 : (x => Math.round(x * 100) / 100);
  const e1 = {id: uid(), partyId: p.id, date: sale.date, sign: 1, mode: 'goods', amount: sale.amount, item: `${sale.crop || 'Harvest'} sale`, qty: round1(sale.netKg / HF_KG_PER_MND), unit: 'Mnd', rate: sale.rate,
    dueDate: sale.dueDate || '', method: '', ref: '', note: `Net ${round1(sale.netKg)} kg${sale.cutKg > 0 ? ' after ' + round1(sale.cutKg) + ' kg cut' : ''}${sale.deductions > 0 ? ' - ' + fmtRs(sale.deductions) + ' kept by buyer' : ''}`, attachments: [], createdAt: now, farm: null, harvestSaleId: sale.id};
  S.khataEntries.push(e1); ids.push(e1.id);
  if(sale.received > 0) {
    const e2 = {id: uid(), partyId: p.id, date: sale.date, sign: -1, mode: 'money', amount: r2(Math.min(sale.received, sale.amount)), method: '', ref: '', dueDate: '', note: 'Received at sale', attachments: [], createdAt: now, harvestSaleId: sale.id};
    S.khataEntries.push(e2); ids.push(e2.id);
  }
  return ids;
}
function hfSaleApply(sale) {
  const am = hfActMap(true);
  const acts = sale.actIds.map(id => am.get(id)).filter(Boolean);
  acts.forEach(a => { a.allocation = 'Sale'; a.holderId = ''; a.soldQty = afmNetKg(a) / HF_KG_PER_MND; a.saleId = sale.id; hfMirror(a); });
  const fields = [...new Set(acts.flatMap(a => a.fields || []))];
  const fieldIds = [...new Set(acts.flatMap(a => afmFieldIdsFor(a)))];
  const cycleId = (acts.find(a => a.cycleId) || {}).cycleId || inferCycleId(fields, sale.crop, sale.date, '', fieldIds);
  sale.fields = fields; sale.fieldIds = fieldIds; sale.cropId = afmCropIdFor(sale); sale.cycleId = cycleId;
  const own = sale.shares.find(s => s.partyId === 'owner');
  const ownerPct = own ? Math.round(own.pct * 10000) / 10000 : 0;
  const partnerShares = sale.shares.filter(s => s.partyId !== 'owner' && hfIsPartner(s.partyId)).map(s => ({partnerId: String(s.partyId), pct: Math.round(s.pct * 10000) / 10000}));
  const act = {
    id: sale.saleActivityId || uid(), type: 'Sale', fieldIds, fields, crop: sale.crop, cropId:afmCropIdFor(sale), cycleId, amount: sale.amount, unit: 'money', isMoney: true, date: sale.date,
    note: `${round1(sale.netKg)} kg net${sale.cutKg > 0 ? ' (after ' + round1(sale.cutKg) + ' kg buyer cut)' : ''} @ ${fmtRs(sale.rate)}/Mnd${sale.deductions > 0 ? ' less ' + fmtRs(sale.deductions) + ' kept by buyer' : ''}${sale.buyer ? ' to ' + sale.buyer : ''}`,
    ownerPct, partnerPct: Math.round((100 - ownerPct) * 10000) / 10000, partnerShares, partnerSharesAuto: false,
    laborPartnerOnly: false, laborOwnerOnly: false,
    paidBy: sale.receivedBy === 'owner' ? 'owner' : 'partner', paidByPartnerId: sale.receivedBy === 'owner' ? '' : String(sale.receivedBy),
    vendor: sale.buyer || '', source: 'harvestSale', sourceId: sale.id,
  };
  syncCycleFromActivity(act);
  S.activities.unshift(act);
  sale.saleActivityId = act.id;
  sale.khataEntryIds = hfSaleKhata(sale);
  _hfAm = null;
}
function hfSaleRevert(sale) {
  const am = hfActMap(true);
  (sale.actIds || []).forEach(id => { const a = am.get(id); if(a && a.saleId === sale.id) { a.allocation = 'Unassigned'; a.holderId = ''; a.soldQty = 0; a.saleId = ''; hfMirror(a); } });
  S.activities = (S.activities || []).filter(a => a.id !== sale.saleActivityId);
  S.khataEntries = (S.khataEntries || []).filter(e => !(sale.khataEntryIds || []).includes(e.id));
  S.harvestSales = (S.harvestSales || []).filter(s => s.id !== sale.id);
  _hfAm = null;
}
function hsaleSave() {
  const c = hsaleRead();
  if(c.rate <= 0) { toast('Enter the rate per maund'); return; }
  if(c.netKg <= 0) { toast('Net weight is zero. Check the buyer cut'); return; }
  if(c.ded > c.goods) { toast('Buyer deduction is more than the sale value. Check the amount'); return; }
  if(c.amount <= 0) { toast('Sale amount is zero'); return; }
  const sh = hsaleShares(c);
  if(sh.error) { toast(sh.error); return; }
  const buyer = _v('hsale-buyer').trim();
  const by = _v('hsale-by') || 'owner';
  let received = Math.max(0, parseFloat(_v('hsale-recv')) || 0);
  if(!buyer) received = c.amount;                 // cash sale
  received = Math.min(received, c.amount);
  const old = _hsale.editId ? (S.harvestSales || []).find(s => s.id === _hsale.editId) : null;
  if(old) hfSaleRevert(old);
  const sale = {
    id: old ? old.id : uid(), date: _v('hsale-date') || todayStr(), buyer, crop: _hsale.crop, actIds: _hsale.actIds,
    grossKg: c.g, cutMode: c.cutMode, cutValue: c.cutValue, cutKg: c.cutKg, netKg: c.netKg, rate: c.rate, deductions: c.ded, amount: c.amount,
    received, dueDate: _v('hsale-due'), receivedBy: by,
    shares: sh.rows.map(r => ({partyId: r.partyId, pct: Math.round(r.pct * 10000) / 10000})),
    saleActivityId: old ? old.saleActivityId : '',   // reuse the id: settlement payments are allocated to it
    createdAt: old ? old.createdAt : new Date().toISOString(),
  };
  hfSaleApply(sale);
  S.harvestSales.unshift(sale);
  hlSel.clear(); _hsale = null;
  refreshCycleHarvestState();
  save(); closeGenericModal(); hfRefreshViews();
  toast(`Sale saved: ${fmtRs(sale.amount)} for ${round1(sale.netKg)} kg net`);
}
function hlDeleteSale(id) {
  const s = (S.harvestSales || []).find(x => x.id === id);
  if(!s) return;
  const paid = (S.settlements || []).some(x => (x.allocations || []).some(al => String(al.activityId) === String(s.saleActivityId)));
  if(!confirm((paid ? 'Settlement payments are already recorded against this sale. Deleting it leaves those payments unmatched and changes the partner balance.\n\n' : '') + 'Delete this sale? The sacs go back to Unassigned and the revenue and buyer entries are removed.')) return;
  if(typeof recordAuditTrail === 'function') { try { recordAuditTrail('harvestSale', id, 'delete', s, null); } catch(e) { typeof afmLogHandled === 'function' && afmLogHandled('harvest-flow:hlDeleteSale', e); } }
  hfSaleRevert(s);
  refreshCycleHarvestState(); save(); hfRefreshViews(); toast('Sale deleted');
}

// ---------------------------------------------------------------- lot split (one party takes all, others get a fixed kg)
let _hlot = null;
function hlOpenLot(lotId) {
  const am = hfActMap(true);
  const editing = lotId ? (S.harvestLots || []).find(l => l.id === lotId) : null;
  if(editing && (editing.settlementHistory || []).length) { toast('This lot has a recorded partner settlement. Correct it through Partner Settlement so the audit trail stays intact.'); return; }
  const acts = editing ? (S.activities || []).filter(a => a.lotId === editing.id) : hlSelectedActs().filter(a => !hfLocked(a));
  if(!acts.length) { toast(editing ? 'The lot has no entries' : 'Select entries that are not already sold or in a lot'); return; }
  const crops = [...new Set(acts.map(a => a.crop || ''))];
  if(crops.length > 1) { toast('A lot is one crop. You selected: ' + crops.filter(Boolean).join(', ')); return; }
  const totalKg = Math.round(acts.reduce((n, a) => n + hfNetKgOf(a), 0) * 1000) / 1000;
  const parties = hfParties();
  const vals = {};
  if(editing) (editing.fixed || []).forEach(f => { vals[f.partyId] = {kg: f.kg, del: f.deliveredKg || 0}; });
  _hlot = {editId: editing ? editing.id : '', actIds: acts.map(a => a.id), totalKg, crop: crops[0] || '', parties, vals};
  const taker = editing ? editing.takerId : 'owner';
  const rate = editing ? editing.rate : ((grainStockRows().find(r => r.crop === (crops[0] || '')) && grainRateFor(grainStockRows().find(r => r.crop === (crops[0] || ''))).rate) || '');
  document.getElementById('generic-modal-title').textContent = editing ? 'Edit lot' : 'Lot split';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="hf-calc"><b>${acts.length}</b> entries - <b>${round1(totalKg)} kg</b> (${round1(totalKg / HF_KG_PER_MND)} mnd) - ${esc(crops[0] || '')}</div>
    <div style="font-size:12px;color:var(--g4);margin-bottom:6px">One party takes all the sacs. The others get a fixed weight, and the rest stays with the taker.</div>
    <div class="fg"><label class="fl">Lot name</label><input class="fi" id="hlot-name" value="${esc(editing ? editing.name : 'Lot ' + fmtDate(todayStr()))}"></div>
    <div class="fg"><label class="fl">Takes all the sacs</label><select class="fsel" id="hlot-taker" onchange="hlotRows()">${parties.map(p => `<option value="${esc(p.id)}" ${p.id === taker ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
    <div id="hlot-rows"></div>
    <div class="fg"><label class="fl">Agreed rate Rs / maund (values the fixed weight)</label><input class="fi" type="number" inputmode="decimal" id="hlot-rate" value="${rate || ''}" oninput="hlotCalc()"></div>
    <div id="hlot-calc" class="hf-calc"></div>
    <button class="btn-p mt8" onclick="hlotSave()">${editing ? 'Save lot' : 'Create lot'}</button>
    ${editing ? `<button class="btn-s" style="color:var(--rd)" onclick="hlotDissolve(${jsq(editing.id)})">Dissolve lot (entries go back to Unassigned)</button>` : ''}
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
  hlotRows();
}
function hlotRows() {
  if(!_hlot) return;
  // remember what was typed before the taker changed
  _hlot.parties.forEach((p, i) => { const k = document.getElementById('hlot-k-' + i), d = document.getElementById('hlot-d-' + i); if(k) _hlot.vals[p.id] = {kg: k.value, del: d ? d.value : ''}; });
  const taker = _v('hlot-taker') || 'owner';
  document.getElementById('hlot-rows').innerHTML = `<div class="hf-split">
    <div class="hf-split-row" style="font-size:12px;color:var(--g4)"><span>Gets a fixed weight</span><span>Fixed kg</span><span>Already handed (kg)</span></div>
    ${_hlot.parties.map((p, i) => {
      if(p.id === taker) return '';
      const v = _hlot.vals[p.id] || {};
      return `<div class="hf-split-row"><span><b>${esc(p.name)}</b></span><input class="fi" type="number" inputmode="decimal" id="hlot-k-${i}" value="${v.kg == null ? '' : v.kg}" oninput="hlotCalc()"><input class="fi" type="number" inputmode="decimal" id="hlot-d-${i}" value="${v.del == null ? '' : v.del}" oninput="hlotCalc()"></div>`;
    }).join('')}</div>`;
  hlotCalc();
}
function hlotRead() {
  const taker = _v('hlot-taker') || 'owner', fixed = [];
  _hlot.parties.forEach((p, i) => {
    if(p.id === taker) return;
    const kg = Math.max(0, parseFloat(_v('hlot-k-' + i)) || 0), del = Math.max(0, parseFloat(_v('hlot-d-' + i)) || 0);
    if(kg > 0) fixed.push({partyId: p.id, kg, deliveredKg: del});
  });
  const sumFixed = fixed.reduce((n, f) => n + f.kg, 0);
  return {taker, fixed, sumFixed, rest: _hlot.totalKg - sumFixed, rate: parseFloat(_v('hlot-rate')) || 0};
}
function hlotCalc() {
  if(!_hlot) return;
  const r = hlotRead(), box = document.getElementById('hlot-calc');
  if(!box) return;
  const lines = r.fixed.map(f => {
    const owed = afmRoundMoney((f.kg - Math.min(f.deliveredKg, f.kg)) / HF_KG_PER_MND * r.rate);
    return `${esc(hfPartyName(f.partyId))}: <b>${round1(f.kg)} kg</b>${f.deliveredKg ? ` (${round1(f.deliveredKg)} kg handed)` : ''}${r.rate && owed ? ` - ${esc(hfPartyName(r.taker))} owes <b>${fmtRs(owed)}</b>` : ''}`;
  });
  box.classList.toggle('hf-err', r.rest < -0.001);
  box.innerHTML = (r.rest < -0.001 ? `Fixed weights (${round1(r.sumFixed)} kg) are more than the lot (${round1(_hlot.totalKg)} kg).` :
    `${esc(hfPartyName(r.taker))} keeps <b>${round1(Math.max(0, r.rest))} kg</b> of ${round1(_hlot.totalKg)} kg`) + (lines.length ? '<br>' + lines.join('<br>') : '<br>Enter the fixed kg for at least one other party.');
}
function hlotSave() {
  const r = hlotRead();
  if(!r.fixed.length) { toast('Enter a fixed kg for at least one party'); return; }
  if(r.rest < -0.001) { toast('Fixed weights are more than the lot weight'); return; }
  if(r.fixed.some(f => f.deliveredKg > f.kg + 0.001)) { toast('Handed kg cannot be more than the fixed kg'); return; }
  const name = _v('hlot-name').trim() || 'Lot';
  const old = _hlot.editId ? (S.harvestLots || []).find(l => l.id === _hlot.editId) : null;
  const lot = {id: old ? old.id : uid(), name, date: old ? old.date : todayStr(), crop: _hlot.crop, takerId: r.taker, fixed: r.fixed, rate: r.rate, totalKg: _hlot.totalKg, actIds: _hlot.actIds, createdAt: old ? old.createdAt : new Date().toISOString()};
  if(old) S.harvestLots = S.harvestLots.map(l => l.id === lot.id ? lot : l); else S.harvestLots.unshift(lot);
  const am = hfActMap(true);
  lot.actIds.forEach(id => { const a = am.get(id); if(!a) return; hfSetHolder(a, r.taker); a.lotId = lot.id; hfMirror(a); });
  hlSel.clear(); _hlot = null;
  save(); closeGenericModal(); hfRefreshViews();
  toast(r.rate ? `Lot saved. Taker keeps ${round1(r.rest)} kg` : 'Lot saved. Add a rate to value the fixed weight in Settlement');
}
function hlotDissolve(id) {
  const lot = (S.harvestLots || []).find(l => l.id === id);
  if(!lot) return;
  if((lot.settlementHistory || []).length) { toast('This lot has a recorded partner settlement and cannot be dissolved. Record a linked correction through Partner Settlement.'); return; }
  if(!confirm('Dissolve this lot? Its entries go back to Unassigned and the fixed split is removed.')) return;
  (S.activities || []).filter(a => a.lotId === id).forEach(a => { a.lotId = ''; hfSetHolder(a, 'open'); });
  S.harvestLots = S.harvestLots.filter(l => l.id !== id);
  _hfAm = null; save(); closeGenericModal(); hfRefreshViews(); toast('Lot dissolved');
}

// ---------------------------------------------------------------- sales + lots lists under the ledger
function hlRenderExtra(crop) {
  const el = document.getElementById('hl-extra');
  if(!el) return;
  const sales = (S.harvestSales || []).filter(s => crop === 'all' || s.crop === crop);
  const lots = (S.harvestLots || []).filter(l => crop === 'all' || l.crop === crop);
  let html = '';
  if(lots.length) {
    html += '<div class="hf-sect">Lots (fixed-weight splits)</div>' + lots.map(l => {
      const acts = (S.activities || []).filter(a => a.lotId === l.id);
      const tot = acts.reduce((n, a) => n + hfNetKgOf(a), 0) || l.totalKg;
      const fx = (l.fixed || []).reduce((n, f) => n + Number(f.kg), 0);
      return `<div class="hf-card lot"><h4>${esc(l.name)} - ${round1(tot)} kg</h4>
        <div class="sub">${esc(hfPartyName(l.takerId))} took all ${acts.length} entries and keeps ${round1(Math.max(0, tot - fx))} kg.<br>${(l.fixed || []).map(f => `${esc(hfPartyName(f.partyId))} gets ${round1(f.kg)} kg${f.deliveredKg ? ' (' + round1(f.deliveredKg) + ' handed)' : ''}`).join(' - ')}${l.rate ? '<br>Valued at ' + fmtRs(l.rate) + '/mnd' : '<br><b style="color:#856404">No rate set: not counted in the balance yet</b>'}</div>
        <div class="btns"><button class="edit-btn" onclick="hlOpenLot(${jsq(l.id)})">Edit</button></div></div>`;
    }).join('');
  }
  if(sales.length) {
    html += '<div class="hf-sect">Sales</div>' + sales.map(s => {
      const split = (s.shares || []).map(sh => `${esc(hfPartyName(sh.partyId))} ${round1(sh.pct)}% = ${fmtRs((s.amount || 0) * sh.pct / 100)}`).join(' - ');
      return `<div class="hf-card"><h4>${fmtDate(s.date)} - ${esc(s.crop || '')} - ${fmtRs(s.amount)}</h4>
        <div class="sub">${s.buyer ? 'Buyer: ' + esc(s.buyer) : 'Cash sale'} - ${(s.actIds || []).length} entries<br>Gross ${round1(s.grossKg)} kg, buyer cut ${round1(s.cutKg)} kg, net ${round1(s.netKg)} kg @ ${fmtRs(s.rate)}/mnd${s.deductions ? ', kept by buyer ' + fmtRs(s.deductions) : ''}<br>Collected by ${esc(hfPartyName(s.receivedBy))}${s.buyer ? ` - received ${fmtRs(s.received)}${s.amount - s.received > 0.5 ? ', balance ' + fmtRs(s.amount - s.received) + ' in Khata' : ''}` : ''}<br>Proceeds: ${split}</div>
        <div class="btns"><button class="edit-btn" onclick="hlOpenSale(${jsq(s.id)})">Edit</button><button class="del-btn" onclick="hlDeleteSale(${jsq(s.id)})">Delete</button></div></div>`;
    }).join('');
  }
  el.innerHTML = html;
}

// ================================================================
// SETTLEMENT: who took what, who owes whom
// ================================================================
function renderSettlementGrain() {
  const el = document.getElementById('settlement-grain-list');
  if(!el) return;
  const items = hfPositions();
  const sales = S.harvestSales || [];
  const sgHtml = typeof sgAccountsHtml === 'function' ? sgAccountsHtml() : '';   // seed & grain expenses in kg, before the split
  if(!items.length && !sales.length) {
    el.innerHTML = sgHtml + '<div style="text-align:center;padding:12px;font-size:13px;color:var(--g4)">Nothing assigned yet. Push the register to the Harvest Ledger, then assign grain to You or a partner, sell it, or split a lot.</div>';
    return;
  }
  const parties = hfParties();
  // per-party summary
  const tot = {};
  parties.forEach(p => { tot[p.id] = {held: 0, ent: 0, share: 0, cash: 0}; });
  items.forEach(it => Object.keys(it.parties).forEach(id => { if(tot[id]) { tot[id].held += it.parties[id].heldKg; tot[id].ent += it.parties[id].entKg; } }));
  sales.forEach(s => {
    (s.shares || []).forEach(sh => { if(tot[sh.partyId]) tot[sh.partyId].share += (s.amount || 0) * sh.pct / 100; });
    if(tot[s.receivedBy || 'owner']) tot[s.receivedBy || 'owner'].cash += s.amount || 0;
  });
  let html = sgHtml + `<div class="hf-card" style="border-left-color:var(--gm)"><h4>Grain position by party (kg)</h4>
    <table class="hf-tbl"><tr><th>Party</th><th>Grain held kg</th><th>Entitled kg</th></tr>
    ${parties.map(p => `<tr><td>${esc(p.name)}</td><td>${Math.round(tot[p.id].held).toLocaleString()}</td><td>${Math.round(tot[p.id].ent).toLocaleString()}</td></tr>`).join('')}</table></div>`;
  if(sales.length) html += `<div class="hf-card" style="border-left-color:var(--bl)"><h4>Sale proceeds by party (PKR)</h4>
    <table class="hf-tbl"><tr><th>Party</th><th>Sale share PKR</th><th>Cash collected PKR</th></tr>
    ${parties.map(p => `<tr><td>${esc(p.name)}</td><td>${Math.round(tot[p.id].share).toLocaleString()}</td><td>${Math.round(tot[p.id].cash).toLocaleString()}</td></tr>`).join('')}</table></div>`;
  // Physical grain remains a kg account; only sale proceeds appear in money here.
  const grainTransfers = hfNetKgTransfers(items);
  const saleTransfers = hfSaleTransfers();
  const grainOwed = grainTransfers.map(t => `<div class="hf-owe"><b>${esc(hfPartyName(t.from))}</b> owes <b>${esc(hfPartyName(t.to))}</b> ${round1(t.kg)} kg <span style="opacity:.7">· ${esc(t.label || 'grain')}</span></div>`);
  const moneyOwed = saleTransfers.map(t => `<div class="hf-owe"><b>${esc(hfPartyName(t.from))}</b> owes <b>${esc(hfPartyName(t.to))}</b> ${fmtRs(t.amount)} <span style="opacity:.7">· sale proceeds</span>${t.from !== 'owner' && t.to !== 'owner' ? ' <i>(between partners, settle directly)</i>' : ''}</div>`);
  html += `<div class="hf-sect">Grain to return (kg · separate from money)</div>${grainOwed.length ? grainOwed.join('') : '<div style="font-size:12px;color:var(--g4)">No grain is currently owed.</div>'}`;
  html += `<div class="hf-sect">Sale proceeds to settle (PKR)</div>${moneyOwed.length ? moneyOwed.join('') : '<div style="font-size:12px;color:var(--g4)">No sale proceeds are currently owed.</div>'}`;
  // grain pools and lots
  html += '<div class="hf-sect">Grain taken</div>';
  html += items.map(it => {
    const rows = Object.keys(it.parties).map(id => { const p = it.parties[id]; return `<tr><td>${esc(hfPartyName(id))}</td><td>${round1(p.heldKg)}</td><td>${round1(p.entKg)}</td><td style="color:${p.excessKg > 0.05 ? 'var(--bl)' : p.excessKg < -0.05 ? 'var(--rd)' : 'inherit'}">${p.excessKg > 0 ? '+' : ''}${round1(p.excessKg)}</td></tr>`; }).join('');
    const note = it.unresolved ? '<div style="font-size:12px;color:#856404;margin-top:4px">The partner share for these fields could not be resolved (check Partners and their assigned fields). This grain is not included in the comparison until that is fixed.</div>'
      : it.covered ? '<div style="font-size:12px;color:#856404;margin-top:4px">A Partner Split already covers this crop, so it is not counted a second time.</div>'
      : '';
    const rateInput = it.kind === 'pool' ? `<div style="display:flex;gap:8px;align-items:center;margin-top:6px"><label style="font-size:12px;color:var(--g4)">Reference rate Rs/Mnd (not in PKR settlement)</label><input class="fi" type="number" style="max-width:110px;padding:6px 8px" value="${it.rate || ''}" placeholder="0" onchange="setGrainRate(${jsq(encodeURIComponent(it.key))}, this.value)">${it.rate && it.rateSrc && it.rateSrc !== 'set by you' ? `<span style="font-size:11px;color:var(--g4)">from ${esc(it.rateSrc)} - type a rate to override</span>` : ''}</div>` : `<div style="font-size:12px;color:var(--g4);margin-top:4px">Reference lot rate ${it.rate ? fmtRs(it.rate) + '/mnd' : 'not set'}; not used in PKR settlement.</div>`;
    return `<div class="hf-card ${it.kind === 'lot' ? 'lot' : ''}"><h4>${it.kind === 'lot' ? '' : '🌾 '}${esc(it.label)}</h4>
      <table class="hf-tbl"><tr><th>Party</th><th>Holds kg</th><th>Entitled kg</th><th>Extra kg</th></tr>${rows}</table>${rateInput}${note}</div>`;
  }).join('') || '<div style="font-size:12px;color:var(--g4)">No grain handed to You or a partner yet.</div>';
  // sales
  if(sales.length) {
    html += '<div class="hf-sect">Sales</div>' + sales.map(s => `<div class="hf-card"><h4>${fmtDate(s.date)} - ${esc(s.crop || '')} - ${fmtRs(s.amount)}</h4>
      <div class="sub">${s.buyer ? esc(s.buyer) : 'Cash sale'}: net ${round1(s.netKg)} kg after ${round1(s.cutKg)} kg cut. Collected by <b>${esc(hfPartyName(s.receivedBy))}</b>.<br>${(s.shares || []).map(sh => `${esc(hfPartyName(sh.partyId))} ${round1(sh.pct)}% = ${fmtRs(s.amount * sh.pct / 100)}`).join(' - ')}</div></div>`).join('');
  }
  el.innerHTML = html;
}

// ================================================================
// Keep the main Activities screen from breaking harvest links
// ================================================================
(function hfGuardActivityScreen() {
  const prevEdit = typeof editAct === 'function' ? editAct : null;
  if(prevEdit) editAct = function(id) {
    const a = (S.activities || []).find(x => x.id === id);
    if(a && a.source === 'harvestSale') { showPage('harvest-ledger'); setTimeout(() => hlOpenSale(a.sourceId), 50); return; }
    return prevEdit.apply(this, arguments);
  };
  const prevDel = typeof deleteAct === 'function' ? deleteAct : null;
  if(prevDel) deleteAct = function(id) {
    const a = (S.activities || []).find(x => x.id === id);
    if(a && a.source === 'harvestSale') { hlDeleteSale(a.sourceId); return; }
    // A manual harvest entry can carry a "sold" flag (soldQty) with no sale record behind it, e.g. after its sale was deleted
    // from the Ledger. Nothing is left to delete first, so let the person remove the entry (and put the flag back if they cancel).
    let restoreSold = null;
    if(a && hfLocked(a)) {
      if(a.lotId) { toast('Part of a lot split. Dissolve the lot first.'); return; }
      const liveSale = a.saleId && (S.harvestSales || []).some(s => s.id === a.saleId);
      const linkedSale = (S.activities || []).some(x => x.type === 'Sale' && x.sourceHarvestActivityId === a.id);
      if(liveSale || linkedSale) { toast('Part of a sale. Delete the sale first.'); return; }
      if(!confirm(`This entry is marked as sold (${round1(Number(a.soldQty) || 0)} mnd) but no sale record is linked to it.\n\nIf its sale is still in your Ledger, delete that sale too, or your revenue will stay without any grain behind it.\n\nUnlock this entry so it can be deleted?`)) return;
      restoreSold = {soldQty: a.soldQty, allocation: a.allocation, saleId: a.saleId};
      a.soldQty = 0; a.saleId = ''; if(a.allocation === 'Sale') a.allocation = 'Unassigned';
    }
    const out = prevDel.apply(this, arguments);
    if(restoreSold && (S.activities || []).some(x => x.id === id)) Object.assign(a, restoreSold);   // delete was cancelled
    if(a && !(S.activities || []).some(x => x.id === id) && (a.source === 'harvestSac' || a.source === 'cottonPicking')) {
      const l = (a.source === 'harvestSac' ? S.harvestSacLogs : S.cottonPickings).find(x => x.id === a.sourceId);
      if(l) { l.pushed = false; l.ledgerActivityId = ''; save(); }   // back at the scale, not silently re-created
    }
    return out;
  };
})();
