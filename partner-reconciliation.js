// Partner reconciliation: immutable closeout snapshots, linked settlements and corrections.
let _pcoPendingCorrectionId = '';

function pcoMoney(value) {
  return typeof afmRoundMoney === 'function'
    ? afmRoundMoney(value)
    : Math.round((Number(value) || 0) * 100) / 100;
}

function pcoMoneyBalance(partnerId) {
  return pcoMoney(calcPartnerBalance(partnerId));
}

function pcoKg(value) { return Math.round((Number(value) || 0) * 1000) / 1000; }

function pcoGrainKgBalance(partnerId) {
  const id = String(partnerId || '');
  if(!id || typeof hfPositions !== 'function') return 0;
  const firstPosition = hfPositions().map(item => Number(item.parties?.[id]?.excessKg) || 0)
    .find(value => Math.abs(value) > 0.001);
  return pcoKg(firstPosition || 0);
}

function pcoBalanceLabel(balance, partnerName) {
  if(Math.abs(balance) < 0.01) return 'Settled';
  return balance > 0 ? `${partnerName} owes you ${fmtRs(balance)}` : `You owe ${partnerName} ${fmtRs(Math.abs(balance))}`;
}

function pcoPartyName(id) {
  if(String(id) === 'owner') return 'You';
  if(String(id) === 'store') return 'Combined grain store';
  return (S.partners || []).find(p => String(p.id) === String(id))?.name || 'Partner';
}

function pcoNetPositions() {
  const positions = {owner:0};
  (S.partners || []).forEach(p => {
    const id = String(p.id);
    const financialBalance = pcoMoney(calcPartnerBalance(id));
    positions[id] = -financialBalance;
    positions.owner += financialBalance;
  });
  Object.keys(positions).forEach(id => { positions[id] = pcoMoney(positions[id]); });
  const debtors = Object.keys(positions).filter(id => positions[id] < -0.005).map(id => ({id, amount:-positions[id]})).sort((a,b)=>b.amount-a.amount);
  const creditors = Object.keys(positions).filter(id => positions[id] > 0.005).map(id => ({id, amount:positions[id]})).sort((a,b)=>b.amount-a.amount);
  const transfers = [];
  let i = 0, j = 0;
  while(i < debtors.length && j < creditors.length) {
    const amount = pcoMoney(Math.min(debtors[i].amount, creditors[j].amount));
    if(amount > 0) transfers.push({from:debtors[i].id, to:creditors[j].id, amount});
    debtors[i].amount = pcoMoney(debtors[i].amount - amount);
    creditors[j].amount = pcoMoney(creditors[j].amount - amount);
    if(debtors[i].amount < 0.005) i++;
    if(creditors[j].amount < 0.005) j++;
  }
  return {positions, transfers};
}

function pcoEligibleLots(partnerId, balance, transfer) {
  const payerId = transfer ? String(transfer.fromId) : balance < 0 ? 'owner' : String(partnerId);
  const receiverId = transfer ? String(transfer.toId) : balance < 0 ? String(partnerId) : 'owner';
  return (S.harvestLots || []).filter(l => String(l.takerId || 'owner') === payerId)
    .map(l => {
      const acts = (S.activities || []).filter(a => String(a.lotId) === String(l.id));
      const totalKg = acts.reduce((n, a) => n + (typeof hfNetKgOf === 'function' ? hfNetKgOf(a) : 0), 0) || Number(l.totalKg) || 0;
      const committed = (l.fixed || []).reduce((n, f) => n + (Number(f.kg) || 0), 0);
      const fixedToReceiver = (l.fixed || []).filter(f => String(f.partyId) === receiverId);
      const existingOwedKg = fixedToReceiver.reduce((n, f) => n + Math.max(0, (Number(f.kg) || 0) - (Number(f.deliveredKg) || 0)), 0);
      const availableKg = existingOwedKg + Math.max(0, totalKg - committed);
      return {...l, availableKg:pcoKg(availableKg), existingOwedKg:pcoKg(existingOwedKg)};
    }).filter(l => l.availableKg > 0.001);
}

function pcoCorrectionAppliedAmount(correctionId) {
  return (S.settlements || []).filter(s => !s.reversedBy && !s.reversalOf && String(s.correctionId || '') === String(correctionId))
    .reduce((sum, s) => sum + (Number(s.amount) || 0), 0);
}

function pcoWithoutSettlement(settlementId, callback) {
  const allSettlements = S.settlements || [];
  S.settlements = allSettlements.filter(s => String(s.id) !== String(settlementId));
  try { return callback(); }
  finally { S.settlements = allSettlements; }
}

function pcoSettlementAllocationKey(allocation) {
  return allocation.activityId ? `activity:${allocation.activityId}`
    : allocation.distributionId ? `yield:${allocation.distributionId}`
      : allocation.adjustmentId ? `adjustment:${allocation.adjustmentId}` : '';
}

function pcoOpenSettlementEdit(settlementId) {
  const settlement = (S.settlements || []).find(s => String(s.id) === String(settlementId));
  if(!settlement || settlement.harvestTransfer || settlement.reversedBy || settlement.reversalOf) {
    toast('This settlement must be reversed or corrected through its linked record');
    return;
  }
  const allocationKeys = new Set((settlement.allocations || []).map(pcoSettlementAllocationKey).filter(Boolean));
  const available = pcoWithoutSettlement(settlement.id, () => {
    if(settlement.partnerTransfer) return pcoNetTransferAmount(settlement.partnerTransfer.fromId, settlement.partnerTransfer.toId);
    const balanceAvailable = Math.abs(pcoMoneyBalance(settlement.partnerId));
    const itemAvailable = afmSettlementItemsForPartner(settlement.partnerId).filter(item =>
      item.settlementFrom === settlement.from && allocationKeys.has(pcoSettlementAllocationKey(item)))
      .reduce((sum, item) => sum + item.remainingAmount, 0);
    return Math.max(balanceAvailable, itemAvailable);
  });
  document.getElementById('generic-modal-title').textContent = 'Edit Settlement Payment';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="settlement-detail-card"><div class="settlement-detail-heading">${settlement.partnerTransfer
      ? `${esc(pcoPartyName(settlement.partnerTransfer.fromId))} → ${esc(pcoPartyName(settlement.partnerTransfer.toId))}`
      : esc(pcoBalanceLabel(settlement.from === 'partner' ? available : -available,
        (S.partners || []).find(p => String(p.id) === String(settlement.partnerId))?.name || 'Partner'))}</div>
      <div class="settlement-detail-muted">Current balance available before this payment: ${fmtRs(available)}. Harvest transfers are reversed and re-recorded to keep lot history correct.</div>
    </div>
    <div class="fg"><label class="fl">Amount (${esc(afmCurrencyLabel())})</label><input class="fi" type="number" min="0.01" step="0.01" id="pco-edit-amount" value="${Number(settlement.amount) || 0}"></div>
    <div class="fg"><label class="fl">Date</label><input class="fi" type="date" id="pco-edit-date" value="${esc(settlement.date || todayStr())}"></div>
    ${!settlement.partnerTransfer && ['owner','partner'].includes(settlement.from) && ['Cash / bank','Bank transfer'].includes(settlement.method) && typeof bankOwnerMovementField === 'function'
      ? bankOwnerMovementField('pco-edit-bank-account',settlement.from === 'owner' ? 'Paid from' : 'Deposited into',settlement.bankAccountId || S.bankTransactions?.find(tx=>String(tx.id)===String(settlement.bankTransactionId))?.accountId || '') : ''}
    <div class="fg"><label class="fl">Note</label><input class="fi" id="pco-edit-note" value="${esc(settlement.note || '')}"></div>
    <div id="pco-edit-warning" class="settlement-detail-muted">The method and transaction links are preserved.</div>
    <button class="btn-p" onclick="pcoSaveSettlementEdit(${jsq(settlement.id)})">Save changes</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function pcoSaveSettlementEdit(settlementId) {
  const settlement = (S.settlements || []).find(s => String(s.id) === String(settlementId));
  if(!settlement || settlement.harvestTransfer || settlement.reversedBy || settlement.reversalOf) {
    toast('This settlement cannot be edited safely');
    return;
  }
  const amount = pcoMoney(Number(document.getElementById('pco-edit-amount')?.value) || 0);
  const date = document.getElementById('pco-edit-date')?.value || todayStr();
  const note = document.getElementById('pco-edit-note')?.value.trim() || '';
  if(!(amount > 0)) { toast('Enter an amount above zero'); return; }
  const stateWithout = pcoWithoutSettlement(settlement.id, () => {
    if(settlement.partnerTransfer) {
      const {fromId,toId} = settlement.partnerTransfer;
      return {max:pcoNetTransferAmount(fromId,toId), balance:0};
    }
    const balance = pcoMoneyBalance(settlement.partnerId);
    const itemRefs = new Set((settlement.allocations || []).map(pcoSettlementAllocationKey).filter(Boolean));
    const itemAvailable = afmSettlementItemsForPartner(settlement.partnerId).filter(item =>
      item.settlementFrom === settlement.from && itemRefs.has(pcoSettlementAllocationKey(item)))
      .reduce((sum, item) => sum + item.remainingAmount, 0);
    return {max:Math.max(Math.abs(balance), itemAvailable), balance};
  });
  if(settlement.partnerTransfer) {
    if(!(stateWithout.max > 0) || amount > stateWithout.max + 0.005) {
      toast('Amount exceeds the current net partner-to-partner balance');
      return;
    }
  } else {
    const expectedSign = settlement.from === 'partner' ? 1 : -1;
    if(Math.sign(stateWithout.balance) !== expectedSign) {
      toast('The partner balance direction has changed; this payment cannot be edited safely');
      return;
    }
    if(amount > stateWithout.max + 0.005) { toast('Amount exceeds the balance available to settle'); return; }
  }
  const khataEntries = (S.khataEntries || []).filter(e => String(e.settlementId || '') === String(settlement.id)
    || (settlement.khataEntryIds || []).some(entryId => String(entryId) === String(e.id)));
  if(settlement.method === 'Khata transfer' && !khataEntries.length) {
    toast('The linked Khata entry is missing; the settlement was not changed');
    return;
  }
  if(settlement.partnerTransfer && settlement.method === 'Khata transfer' && khataEntries.length < 2) {
    toast('A linked partner transfer needs both Khata entries; the settlement was not changed');
    return;
  }
  let ownerBankOptions = null;
  if(!settlement.partnerTransfer && ['owner','partner'].includes(settlement.from)
    && ['Cash / bank','Bank transfer'].includes(settlement.method)
    && typeof bankApplyOwnerMovement === 'function') {
    ownerBankOptions = {
      linkType:'settlement',
      accountId:document.getElementById('pco-edit-bank-account')?.value || '',
      amount,
      date,
      direction:settlement.from === 'owner' ? 'out' : 'in',
      description:settlement.from === 'owner'
        ? `Settlement to ${(S.partners || []).find(p => String(p.id) === String(settlement.partnerId))?.name || 'partner'}`
        : `Settlement from ${(S.partners || []).find(p => String(p.id) === String(settlement.partnerId))?.name || 'partner'}`,
      partnerId:settlement.partnerId,
    };
    const bankCheck = bankApplyOwnerMovement(settlement, {...ownerBankOptions,dryRun:true});
    if(!bankCheck.ok) {
      toast(bankCheck.error || 'This settlement bank movement could not be updated.');
      return;
    }
  } else if(settlement.bankTransactionId && typeof bankSyncLinkedSettlement === 'function') {
    const candidate = {...settlement, amount, date};
    if(!bankSyncLinkedSettlement(candidate)) {
      toast('This linked bank payment cannot be changed. Unreconcile it or edit the payment from the bank statement.');
      return;
    }
  }
  const before = JSON.parse(JSON.stringify(settlement));
  let planned = null;
  if(!settlement.partnerTransfer) {
    const itemRefs = new Set((settlement.allocations || []).map(pcoSettlementAllocationKey).filter(Boolean));
    const selectedItems = afmSettlementItemsForPartner(settlement.partnerId, settlement.id, S).filter(item => itemRefs.has(
      pcoSettlementAllocationKey(item)));
    planned = afmPlanSettlementAllocations(settlement.partnerId, settlement.from, amount, settlement.id, S, selectedItems);
    settlement.allocations = planned.allocations;
    settlement.unallocatedAmount = 0;
    settlement.balanceOffsetAmount = pcoMoney(amount - planned.allocations.reduce((sum, item) => sum + (Number(item.amount) || 0), 0));
    settlement.balanceOffsetPartnerId = String(settlement.partnerId);
  } else {
    settlement.partnerTransfer.balanceEffects = {
      [String(settlement.partnerTransfer.fromId)]:-amount,
      [String(settlement.partnerTransfer.toId)]:amount,
    };
  }
  settlement.amount = amount;
  settlement.date = date;
  settlement.note = note;
  if(ownerBankOptions) {
    const bankResult = bankApplyOwnerMovement(settlement, {...ownerBankOptions,confirmed:true});
    if(!bankResult.ok) {
      toast(bankResult.error || 'This settlement bank movement could not be updated.');
      return;
    }
    if(bankResult.transaction) settlement.method = 'Bank transfer';
    else if(settlement.method === 'Bank transfer') settlement.method = 'Cash / bank';
  }
  const khataBefore = khataEntries.map(e => JSON.parse(JSON.stringify(e)));
  khataEntries.forEach(entry => {
    entry.amount = amount;
    entry.date = date;
    if(settlement.partnerTransfer) {
      entry.note = String(entry.linkedPartnerId) === String(settlement.partnerTransfer.fromId)
        ? `Paid directly to ${pcoPartyName(settlement.partnerTransfer.toId)} from partner balance${note ? ': ' + note : ''}`
        : `Received directly from ${pcoPartyName(settlement.partnerTransfer.fromId)} to partner balance${note ? ': ' + note : ''}`;
    } else {
      entry.note = `Partner settlement transferred from farm balance${note ? ': ' + note : ''}`;
    }
  });
  if(typeof recordAuditTrail === 'function') {
    recordAuditTrail('partnerSettlement', settlement.id, 'edit', before, settlement);
    khataEntries.forEach((entry, index) => recordAuditTrail('khataEntry', entry.id, 'partnerSettlementEdit', khataBefore[index], entry));
  }
  const partnerIds = settlement.partnerTransfer
    ? [settlement.partnerTransfer.fromId, settlement.partnerTransfer.toId]
    : [String(settlement.partnerId)];
  pcoMarkNeedsReconciliation(partnerIds);
  pcoMarkReconciled(partnerIds);
  save(); closeGenericModal(); renderSettlementPage(); renderDash();
  if(settlement.bankTransactionId) {
    if(typeof bankRenderPage === 'function') bankRenderPage();
    if(typeof bankRenderDashboardBalance === 'function') bankRenderDashboardBalance();
  }
  if(typeof khRender === 'function' && document.getElementById('page-khata')?.classList.contains('active')) khRender();
  toast(`Settlement updated · ${fmtRs(amount)}`);
}

function pcoApplyHarvestTransfer(settlement, transfer) {
  const lot = (S.harvestLots || []).find(l => String(l.id) === String(transfer.lotId));
  if(!lot) throw new Error('The selected harvest lot no longer exists.');
  const lotBefore = JSON.parse(JSON.stringify(lot));
  if(!Array.isArray(lot.fixed)) lot.fixed = [];
  const fixed = lot.fixed.find(f => String(f.partyId) === String(transfer.toId));
  const newEntitlementKg = pcoKg(transfer.newEntitlementKg ?? Math.max(0, transfer.kg - transfer.existingOwedKg));
  if(fixed) {
    fixed.deliveredKg = pcoKg((Number(fixed.deliveredKg) || 0) + transfer.kg);
    if(newEntitlementKg > 0) fixed.kg = pcoKg((Number(fixed.kg) || 0) + newEntitlementKg);
  } else {
    lot.fixed.push({partyId:transfer.toId, kg:transfer.kg, deliveredKg:transfer.kg, settlementId:settlement.id});
  }
  transfer.newEntitlementKg = newEntitlementKg;
  lot.settlementHistory = [...(lot.settlementHistory || []), {
    settlementId:settlement.id, fromId:transfer.fromId, toId:transfer.toId, kg:transfer.kg, date:settlement.date,
  }];
  if(typeof recordAuditTrail === 'function') recordAuditTrail('harvestLot', lot.id, 'partnerSettlement', lotBefore, lot);
}

function pcoEnsurePartnerKhataParty(partnerId, type) {
  if(typeof khEnsure === 'function') khEnsure();
  const partner = (S.partners || []).find(p => String(p.id) === String(partnerId));
  if(!partner) throw new Error('Partner not found for Khata transfer.');
  let party = (S.khataParties || []).find(p => String(p.linkedPartnerId || '') === String(partnerId));
  if(!party) {
    party = {id:uid(), name:`${partner.name} (Partner Khata)`, phone:'', type, notes:'Linked partner settlement account. Farm balance transfers recorded here are not counted twice.',
      openingBalance:0, openingDate:'', linkedPartnerId:String(partnerId), createdAt:new Date().toISOString()};
    S.khataParties.push(party);
  }
  return party;
}

function pcoOpenSettlement(method, correctionId) {
  _pcoPendingCorrectionId = correctionId || '';
  const partnerId = _settlePartnerId || afmPrimaryPartnerId();
  if(!partnerId && (S.partners || []).length > 1) { toast('Choose a partner first'); return; }
  const moneyBalance = pcoMoneyBalance(partnerId || undefined);
  const openItems = afmSettlementItemsForPartner(partnerId).filter(item => item.remainingAmount > 0.005);
  const grainBalanceKg = pcoGrainKgBalance(partnerId);
  let grainFrom = grainBalanceKg > 0.001 ? 'partner' : 'owner';
  let grainLots = pcoEligibleLots(partnerId, grainFrom === 'partner' ? 1 : -1);
  if(!grainLots.length) {
    const otherDirection = grainFrom === 'partner' ? 'owner' : 'partner';
    const otherLots = pcoEligibleLots(partnerId, otherDirection === 'partner' ? 1 : -1);
    if(otherLots.length) { grainFrom = otherDirection; grainLots = otherLots; }
  }
  if(method === 'harvest' && !grainLots.length) { toast('No available grain lots to transfer'); return; }
  if(method !== 'harvest' && Math.abs(moneyBalance) < 0.01 && !openItems.length
    && !(method === 'split' && grainLots.length)) { toast('No outstanding money transactions for this partner'); return; }
  const pendingCorrection = _pcoPendingCorrectionId
    ? (S.partnerAdjustments || []).find(c => String(c.id) === String(_pcoPendingCorrectionId)) : null;
  const correctionRemaining = pendingCorrection
    ? Math.max(0, Math.abs(Number(pendingCorrection.amount) || 0) - pcoCorrectionAppliedAmount(pendingCorrection.id)) : 0;
  if(pendingCorrection && (method === 'harvest' || !(correctionRemaining > 0.005) || Math.sign(moneyBalance) !== Math.sign(Number(pendingCorrection.amount) || 0))) {
    _pcoPendingCorrectionId = '';
    toast('This correction cannot be settled against the current net balance direction');
    return;
  }
  const partner = (S.partners || []).find(p => String(p.id) === String(partnerId));
  const name = partner?.name || 'Partner';
  const directionBalance = moneyBalance;
  const defaultFrom = directionBalance > 0 ? 'partner' : directionBalance < 0 ? 'owner' : openItems[0]?.settlementFrom || 'owner';
  const from = pendingCorrection ? (Number(pendingCorrection.amount) > 0 ? 'partner' : 'owner') : defaultFrom;
  const lots = pcoEligibleLots(partnerId, grainFrom === 'partner' ? 1 : -1);
  const eligibleItems = openItems.filter(item => item.settlementFrom === from
    && (!pendingCorrection || String(item.adjustmentId || '') === String(pendingCorrection.id)));
  const eligibleTotal = eligibleItems.reduce((sum, item) => sum + item.remainingAmount, 0);
  const initialAmount = pendingCorrection ? Math.min(Math.abs(moneyBalance), correctionRemaining)
    : eligibleTotal > 0 ? Math.min(Math.abs(moneyBalance) || eligibleTotal, eligibleTotal) : Math.abs(moneyBalance);
  const initialPlan = afmPlanSettlementAllocations(partnerId, from, initialAmount, undefined, S, eligibleItems);
  const selectedKeys = new Set(initialPlan.allocations.map(item => item.activityId ? `activity:${item.activityId}` : item.distributionId ? `yield:${item.distributionId}` : `adjustment:${item.adjustmentId}`));
  const initialSelectedTotal = eligibleItems.filter(item => selectedKeys.has(pcoSettlementAllocationKey(item)))
    .reduce((sum, item) => sum + item.remainingAmount, 0);
  const selectAllInitially = eligibleItems.length > 0 && initialSelectedTotal >= eligibleTotal - 0.005;
  const directionOptions = ['partner','owner'].filter(direction => openItems.some(item => item.settlementFrom === direction) || direction === from);
  const itemRows = eligibleItems.map((item, index) => {
    const key = item.activityId ? `activity:${item.activityId}` : item.distributionId ? `yield:${item.distributionId}` : `adjustment:${item.adjustmentId}`;
    const title = item.itemKind === 'activity'
      ? `${item.type || 'Transaction'} · ${(item.fields || []).join(', ') || item.crop || ''}`
      : item.itemKind === 'yield'
        ? `${item.crop || 'Crop'} yield distribution`
        : `${item.type} · ${item.note || ''}`;
    const description = `${fmtDate(item.date)} · ${from === 'partner' ? `${esc(item.partnerName)} owes you` : `You owe ${esc(item.partnerName)}`} ${fmtRs(item.remainingAmount)}`;
    return `<label class="pco-item-row"><input type="checkbox" class="pco-item-check" data-item-index="${index}" data-item-key="${esc(key)}" ${selectedKeys.has(key)?'checked':''} onchange="pcoSettlementItemsChanged()"><span><b>${esc(title)}</b><small>${description}</small></span><span>${fmtRs(item.remainingAmount)}</span></label>`;
  }).join('');
  document.getElementById('generic-modal-title').textContent = 'Settle Partner Balance';
  document.getElementById('generic-modal-body').innerHTML = `
    <div style="background:var(--bll);border-radius:8px;padding:9px 12px;margin-bottom:12px;font-size:13px;color:var(--bl)">
      Money balance: <b>${esc(pcoBalanceLabel(moneyBalance, name))}</b>
    </div>
    <div class="fg"><label class="fl">Partner</label><select class="fsel" id="pco-partner" onchange="pcoChangeSettlementPartner()">${(S.partners || []).map(p => `<option value="${esc(p.id)}" ${String(p.id)===String(partnerId)?'selected':''}>${esc(p.name)}</option>`).join('')}</select></div>
    <div id="pco-money-section" class="${method==='harvest'?'hidden':''}">
    <div class="fg"><label class="fl">Settle transactions where</label><select class="fsel" id="pco-from" onchange="pcoChangeSettlementDirection()">${directionOptions.map(direction=>`<option value="${direction}" ${direction===from?'selected':''}>${direction==='partner'?`${esc(name)} pays you`:`You pay ${esc(name)}`}</option>`).join('')}</select></div>
    <div class="settlement-detail-label">Money items</div>
    <label class="pco-item-select-all"><input type="checkbox" id="pco-select-all" ${selectAllInitially?'checked':''} onchange="pcoToggleAllSettlementItems(this.checked)"> Select all items in this direction</label>
    <div id="pco-item-list">${itemRows || '<div class="settlement-detail-muted">No itemized money transactions in this direction. Corrections can still be settled from the overall balance.</div>'}</div>
    <div class="settlement-detail-muted" id="pco-selected-total"></div></div>
    <div class="fg"><label class="fl">Settlement method</label><select class="fsel" id="pco-method" onchange="pcoRefreshSettlementForm()">
      <option value="cash" ${(method||'cash')==='cash'?'selected':''}>Cash / bank payment</option>
      <option value="khata" ${method==='khata'?'selected':''}>Move balance to Khata</option>
      <option value="harvest" ${method==='harvest'?'selected':''}>Record grain transfer (kg only)</option>
      <option value="split" ${method==='split'?'selected':''}>Split: money + optional grain transfer</option>
    </select></div>
    <div class="fg" id="pco-cash-fields"><label class="fl">Amount (${esc(afmCurrencyLabel())})</label><input class="fi" type="number" min="0.01" step="0.01" id="pco-amount" value="${initialAmount}" oninput="pcoRefreshSettlementForm()"></div>
    <div id="pco-split-fields" class="hidden">
      <div class="fg"><label class="fl">Cash / bank portion (${esc(afmCurrencyLabel())})</label><input class="fi" type="number" min="0" step="0.01" id="pco-split-cash" value="${initialAmount}" oninput="pcoRefreshSettlementForm()"></div>
      <div class="fg"><label class="fl">Khata portion (${esc(afmCurrencyLabel())})</label><input class="fi" type="number" min="0" step="0.01" id="pco-split-khata" value="0" oninput="pcoRefreshSettlementForm()"></div>
    </div>
    <div id="pco-bank-account-wrap"></div>
    <div id="pco-harvest-fields" class="hidden">
      <div class="settlement-detail-muted">Grain is recorded in kilograms only. It does not settle or change any PKR balance.</div>
      <div class="fg"><label class="fl">Grain comes from</label><select class="fsel" id="pco-grain-from" onchange="pcoRefreshSettlementForm()"><option value="owner" ${grainFrom==='owner'?'selected':''}>You</option><option value="partner" ${grainFrom==='partner'?'selected':''}>${esc(name)}</option></select></div>
      <div class="fg"><label class="fl">Lot currently held by <span id="pco-harvest-payer">${esc(grainFrom === 'owner' ? 'You' : name)}</span></label><select class="fsel" id="pco-lot" onchange="pcoRefreshSettlementForm()">
        <option value="">Choose a lot</option>${lots.map(l => `<option value="${esc(l.id)}" data-available="${l.availableKg}" data-owed="${l.existingOwedKg}">${esc(l.name)} · ${round1(l.availableKg)} kg available</option>`).join('')}
      </select></div>
      <div class="fg"><label class="fl">Harvest transferred to <span id="pco-harvest-receiver">${esc(grainFrom === 'owner' ? name : 'You')}</span> (kg)</label><input class="fi" type="number" min="0.001" step="0.001" id="pco-kg" oninput="pcoRefreshSettlementForm()"></div>
      <div id="pco-harvest-value" style="background:var(--g1);padding:8px 10px;border-radius:8px;font-size:12px;margin-bottom:10px"></div>
    </div>
    <div class="fg"><label class="fl">Settlement date</label><input class="fi" type="date" id="pco-date" value="${todayStr()}"></div>
    <div class="fg"><label class="fl">Note</label><input class="fi" id="pco-note" placeholder="Reason or reference"></div>
    <div id="pco-settlement-warning" style="font-size:12px;color:#856404;margin:4px 0 8px"></div>
    <button class="btn-p mt8" onclick="pcoSaveSettlement()">💾 Record settlement</button>
    <button class="btn-s" onclick="pcoCancelSettlement()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
  pcoRefreshSettlementForm();
  const selectAll = document.getElementById('pco-select-all');
  if(selectAll) selectAll.indeterminate = initialSelectedTotal > 0.005 && !selectAllInitially;
}

function pcoChangeSettlementDirection() {
  const partnerId = document.getElementById('pco-partner')?.value || '';
  const from = document.getElementById('pco-from')?.value || 'owner';
  const items = afmSettlementItemsForPartner(partnerId).filter(item => item.settlementFrom === from && item.remainingAmount > 0.005);
  const amount = Math.min(Math.abs(pcoMoneyBalance(partnerId)) || items.reduce((sum,item)=>sum+item.remainingAmount,0),
    items.reduce((sum,item)=>sum+item.remainingAmount,0));
  const plan = afmPlanSettlementAllocations(partnerId, from, amount, undefined, S, items);
  const selected = new Set(plan.allocations.map(item => item.activityId ? `activity:${item.activityId}` : item.distributionId ? `yield:${item.distributionId}` : `adjustment:${item.adjustmentId}`));
  document.getElementById('pco-item-list').innerHTML = items.map((item,index) => {
    const key = item.activityId ? `activity:${item.activityId}` : item.distributionId ? `yield:${item.distributionId}` : `adjustment:${item.adjustmentId}`;
    const title = item.itemKind === 'activity' ? `${item.type || 'Transaction'} · ${(item.fields || []).join(', ') || item.crop || ''}` : item.itemKind === 'yield' ? `${item.crop || 'Crop'} yield distribution` : `${item.type} · ${item.note || ''}`;
    const description = `${fmtDate(item.date)} · ${from === 'partner' ? `${esc(item.partnerName)} owes you` : `You owe ${esc(item.partnerName)}`} ${fmtRs(item.remainingAmount)}`;
    return `<label class="pco-item-row"><input type="checkbox" class="pco-item-check" data-item-index="${index}" data-item-key="${esc(key)}" ${selected.has(key)?'checked':''} onchange="pcoSettlementItemsChanged()"><span><b>${esc(title)}</b><small>${description}</small></span><span>${fmtRs(item.remainingAmount)}</span></label>`;
  }).join('') || '<div class="settlement-detail-muted">No open items in this direction.</div>';
  const total = document.getElementById(document.getElementById('pco-method')?.value === 'split' ? 'pco-split-cash' : 'pco-amount');
  if(total) total.value = amount;
  const splitKhata = document.getElementById('pco-split-khata');
  if(document.getElementById('pco-method')?.value === 'split' && splitKhata) splitKhata.value = 0;
  pcoRefreshSettlementForm();
}

function pcoChangeSettlementPartner() {
  const partnerId = document.getElementById('pco-partner')?.value || '';
  const method = document.getElementById('pco-method')?.value || 'cash';
  if(_pcoPendingCorrectionId) {
    const correction = (S.partnerAdjustments || []).find(item => String(item.id) === String(_pcoPendingCorrectionId));
    if(correction && String(correction.partnerId) !== String(partnerId)) {
      toast('A correction can only be settled with its linked partner');
      pcoOpenSettlement(method, correction.id);
      return;
    }
  }
  _settlePartnerId = partnerId;
  pcoOpenSettlement(method, _pcoPendingCorrectionId);
}

function pcoToggleAllSettlementItems(checked) {
  document.querySelectorAll('#pco-item-list .pco-item-check').forEach(input => { input.checked = !!checked; });
  pcoSettlementItemsChanged();
}

function pcoSettlementItemsChanged() {
  const partnerId = document.getElementById('pco-partner')?.value || '';
  const from = document.getElementById('pco-from')?.value || 'owner';
  const allItems = afmSettlementItemsForPartner(partnerId).filter(item => item.settlementFrom === from && item.remainingAmount > 0.005);
  const selectedKeys = new Set([...document.querySelectorAll('#pco-item-list .pco-item-check:checked')].map(input => input.dataset.itemKey));
  const selectedTotal = allItems.filter(item => selectedKeys.has(item.activityId ? `activity:${item.activityId}` : item.distributionId ? `yield:${item.distributionId}` : `adjustment:${item.adjustmentId}`))
    .reduce((sum, item) => sum + item.remainingAmount, 0);
  const master = document.getElementById('pco-select-all');
  if(master) {
    master.checked = allItems.length > 0 && selectedTotal >= allItems.reduce((sum, item) => sum + item.remainingAmount, 0) - 0.005;
    master.indeterminate = !master.checked && selectedTotal > 0.005;
  }
  const method = document.getElementById('pco-method')?.value || 'cash';
  if(method === 'split') {
    const cash = document.getElementById('pco-split-cash');
    const khata = document.getElementById('pco-split-khata');
    const cashAmount = pcoMoney(Number(cash?.value) || 0);
    const khataAmount = pcoMoney(Number(khata?.value) || 0);
    const nextCash = Math.min(cashAmount, selectedTotal);
    if(cash) cash.value = nextCash;
    if(khata) khata.value = Math.min(khataAmount, Math.max(0, selectedTotal - nextCash));
  } else {
    const amount = document.getElementById('pco-amount');
    if(amount) amount.value = Math.min(pcoMoney(Number(amount.value) || 0), selectedTotal);
  }
  pcoRefreshSettlementForm();
}

function pcoCancelSettlement() {
  _pcoPendingCorrectionId = '';
  closeGenericModal();
}

function pcoRefreshSettlementForm() {
  const method = document.getElementById('pco-method')?.value || 'cash';
  const partnerId = document.getElementById('pco-partner')?.value || '';
  const from = document.getElementById('pco-from')?.value || (pcoMoneyBalance(partnerId || undefined) > 0 ? 'partner' : 'owner');
  const grainFrom = document.getElementById('pco-grain-from')?.value || 'owner';
  const partnerName = (S.partners || []).find(p => String(p.id) === String(partnerId))?.name || 'Partner';
  const cashFields = document.getElementById('pco-cash-fields');
  const harvestFields = document.getElementById('pco-harvest-fields');
  const splitFields = document.getElementById('pco-split-fields');
  const moneySection = document.getElementById('pco-money-section');
  if(cashFields) cashFields.classList.toggle('hidden', method === 'harvest' || method === 'split');
  if(harvestFields) harvestFields.classList.toggle('hidden', method !== 'harvest' && method !== 'split');
  if(splitFields) splitFields.classList.toggle('hidden', method !== 'split');
  if(moneySection) moneySection.classList.toggle('hidden', method === 'harvest');
  pcoRefreshOwnerBankAccountField(method, from);
  const items = afmSettlementItemsForPartner(partnerId).filter(item => item.settlementFrom === from && item.remainingAmount > 0.005);
  const selectedKeys = new Set([...document.querySelectorAll('#pco-item-list .pco-item-check:checked')].map(input => input.dataset.itemKey));
  const selectedTotal = items.filter(item => {
    const key = item.activityId ? `activity:${item.activityId}` : item.distributionId ? `yield:${item.distributionId}` : `adjustment:${item.adjustmentId}`;
    return selectedKeys.has(key);
  }).reduce((sum,item)=>sum+item.remainingAmount,0);
  const selectedTotalEl = document.getElementById('pco-selected-total');
  if(selectedTotalEl) selectedTotalEl.textContent = `Selected open items: ${fmtRs(selectedTotal)} · Choose a partial amount below or select all.`;
  if(method !== 'harvest' && method !== 'split') return;
  const payerLabel = document.getElementById('pco-harvest-payer');
  const receiverLabel = document.getElementById('pco-harvest-receiver');
  if(payerLabel) payerLabel.textContent = grainFrom === 'owner' ? 'You' : partnerName;
  if(receiverLabel) receiverLabel.textContent = grainFrom === 'owner' ? partnerName : 'You';
  const lotSelect = document.getElementById('pco-lot');
  if(lotSelect) {
    const selected = lotSelect.value;
    const lots = pcoEligibleLots(partnerId, grainFrom === 'partner' ? 1 : -1);
    lotSelect.innerHTML = '<option value="">Choose a lot</option>' + lots.map(l => `<option value="${esc(l.id)}" data-available="${l.availableKg}" data-owed="${l.existingOwedKg}" ${String(l.id)===String(selected)?'selected':''}>${esc(l.name)} · ${round1(l.availableKg)} kg available</option>`).join('');
  }
  const option = lotSelect?.selectedOptions?.[0];
  const kg = Math.max(0, Number(document.getElementById('pco-kg')?.value) || 0);
  const available = Number(option?.dataset.available) || 0;
  const preview = document.getElementById('pco-harvest-value');
  if(preview) preview.textContent = option?.value ? `${round1(kg)} kg · physical transfer only; no money value assigned` : 'Select a lot to record a physical grain transfer.';
  const warning = document.getElementById('pco-settlement-warning');
  if(warning) warning.textContent = kg > available + 0.001 ? 'The requested kg exceeds the available lot balance.' : '';
}

function pcoRefreshOwnerBankAccountField(method, from) {
  const wrap = document.getElementById('pco-bank-account-wrap');
  if(!wrap || typeof bankOwnerMovementField !== 'function') return;
  const current = document.getElementById('pco-bank-account')?.value || '';
  const cashAmount = method === 'split'
    ? Number(document.getElementById('pco-split-cash')?.value) || 0
    : method === 'cash' ? Number(document.getElementById('pco-amount')?.value) || 0 : 0;
  wrap.innerHTML = ['owner','partner'].includes(from) && cashAmount > 0
    ? bankOwnerMovementField('pco-bank-account',from === 'owner' ? 'Paid from' : 'Deposited into',current)
    : '';
}

function pcoSelectedSettlementItems(partnerId, from) {
  const allItems = afmSettlementItemsForPartner(partnerId).filter(item => item.settlementFrom === from && item.remainingAmount > 0.005);
  const selected = new Set([...document.querySelectorAll('#pco-item-list .pco-item-check:checked')].map(input => input.dataset.itemKey));
  return allItems.filter(item => selected.has(item.activityId ? `activity:${item.activityId}` : item.distributionId ? `yield:${item.distributionId}` : `adjustment:${item.adjustmentId}`));
}

function pcoCreateKhataEntry(partnerId, settlement, balance) {
  if(typeof khEnsure === 'function') khEnsure();
  const partner = (S.partners || []).find(p => String(p.id) === String(partnerId));
  if(!partner) throw new Error('Partner not found for Khata transfer.');
  let party = (S.khataParties || []).find(p => String(p.linkedPartnerId || '') === String(partnerId));
  if(!party) {
    party = {id:uid(), name:`${partner.name} (Partner Khata)`, phone:'', type:balance > 0 ? 'Customer' : 'Supplier',
      notes:'Linked partner settlement account. Farm balance transfers recorded here are not counted twice.',
      openingBalance:0, openingDate:'', linkedPartnerId:String(partnerId), createdAt:new Date().toISOString()};
    S.khataParties.push(party);
  }
  const entry = {id:uid(), partyId:party.id, date:settlement.date, sign:balance > 0 ? 1 : -1, mode:'money',
    amount:settlement.amount, note:`Partner settlement transferred from farm balance${settlement.note ? ': ' + settlement.note : ''}`,
    ref:settlement.id, method:'Other', dueDate:'', attachments:[], settlementId:settlement.id, linkedPartnerId:String(partnerId),
    createdAt:new Date().toISOString()};
  S.khataEntries.push(entry);
  settlement.khataPartyId = party.id;
  settlement.khataEntryId = entry.id;
}

function pcoNetTransferAmount(fromId, toId) {
  const transfer = pcoNetPositions().transfers.find(t => String(t.from) === String(fromId) && String(t.to) === String(toId));
  return transfer ? Number(transfer.amount) || 0 : 0;
}

function pcoOpenPartnerTransfer(fromId, toId, suggestedAmount) {
  fromId = String(fromId || '');
  toId = String(toId || '');
  const maxAmount = pcoNetTransferAmount(fromId, toId);
  if(!fromId || !toId || fromId === toId || fromId === 'owner' || toId === 'owner' || !(maxAmount > 0)) {
    toast('That partner-to-partner net transfer is no longer outstanding');
    return;
  }
  const fromName = pcoPartyName(fromId), toName = pcoPartyName(toId);
  document.getElementById('generic-modal-title').textContent = 'Settle Between Partners';
  document.getElementById('generic-modal-body').innerHTML = `
    <div style="background:var(--bll);border-radius:8px;padding:9px 12px;margin-bottom:12px;font-size:13px;color:var(--bl)">
      <b>${esc(fromName)}</b> pays <b>${esc(toName)}</b> · Outstanding net amount: <b>${fmtRs(maxAmount)}</b>
    </div>
    <div class="fg"><label class="fl">Settlement method</label><select class="fsel" id="pco-transfer-method" onchange="pcoRefreshPartnerTransferForm()">
      <option value="cash">Cash / bank payment</option><option value="khata">Move to linked Khata accounts</option><option value="harvest">Record grain transfer in kg only</option>
    </select></div>
    <div class="fg" id="pco-transfer-amount-field"><label class="fl">Amount (${esc(afmCurrencyLabel())})</label><input class="fi" type="number" min="0.01" step="0.01" id="pco-transfer-amount" value="${pcoMoney(Math.min(maxAmount, Number(suggestedAmount) || maxAmount))}" oninput="pcoRefreshPartnerTransferForm()"></div>
    <div id="pco-transfer-harvest-fields" class="hidden">
      <div class="settlement-detail-muted">This records physical grain only. It does not reduce the outstanding PKR transfer shown above.</div>
      <div class="fg"><label class="fl">Lot currently held by ${esc(fromName)}</label><select class="fsel" id="pco-transfer-lot" data-from="${esc(fromId)}" data-to="${esc(toId)}" onchange="pcoRefreshPartnerTransferForm()"><option value="">Choose a lot</option></select></div>
      <div class="fg"><label class="fl">Harvest transferred to ${esc(toName)} (kg)</label><input class="fi" type="number" min="0.001" step="0.001" id="pco-transfer-kg" oninput="pcoRefreshPartnerTransferForm()"></div>
      <div id="pco-transfer-harvest-value" style="background:var(--g1);padding:8px 10px;border-radius:8px;font-size:12px;margin-bottom:10px">Grain transfers do not settle or change money balances.</div>
    </div>
    <div class="fg"><label class="fl">Settlement date</label><input class="fi" type="date" id="pco-transfer-date" value="${todayStr()}"></div>
    <div class="fg"><label class="fl">Note</label><input class="fi" id="pco-transfer-note" placeholder="Reason or reference"></div>
    <div id="pco-transfer-warning" style="font-size:12px;color:#856404;margin:4px 0 8px"></div>
    <button class="btn-p mt8" onclick="pcoSavePartnerTransfer(${jsq(fromId)},${jsq(toId)})">💾 Record transfer</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
  pcoRefreshPartnerTransferForm();
}

function pcoRefreshPartnerTransferForm() {
  const method = document.getElementById('pco-transfer-method')?.value || 'cash';
  const amountField = document.getElementById('pco-transfer-amount-field');
  const harvestFields = document.getElementById('pco-transfer-harvest-fields');
  if(amountField) amountField.classList.toggle('hidden', method === 'harvest');
  if(harvestFields) harvestFields.classList.toggle('hidden', method !== 'harvest');
  if(method !== 'harvest') return;
  const lotSelect = document.getElementById('pco-transfer-lot');
  if(!lotSelect) return;
  const from = lotSelect.dataset.from || '';
  const to = lotSelect.dataset.to || '';
  const selected = lotSelect.value;
  const lots = pcoEligibleLots(from, 1, {fromId:from,toId:to});
  lotSelect.innerHTML = '<option value="">Choose a lot</option>' + lots.map(l =>
    `<option value="${esc(l.id)}" data-available="${l.availableKg}" data-owed="${l.existingOwedKg}" ${String(l.id)===String(selected)?'selected':''}>${esc(l.name)} · ${round1(l.availableKg)} kg available</option>`).join('');
  const option = lotSelect.selectedOptions?.[0];
  const kg = pcoKg(Number(document.getElementById('pco-transfer-kg')?.value) || 0);
  const preview = document.getElementById('pco-transfer-harvest-value');
  if(preview) preview.textContent = option?.value ? `${round1(kg)} kg · physical transfer only; no money value assigned` : 'Select a lot to record a physical grain transfer.';
  const warning = document.getElementById('pco-transfer-warning');
  if(warning) warning.textContent = kg > (Number(option?.dataset.available) || 0) + 0.001 ? 'The requested kg exceeds the available lot balance.' : '';
}

function pcoCreateDirectKhataEntries(fromId, toId, settlement) {
  const fromParty = pcoEnsurePartnerKhataParty(fromId, 'Customer');
  const toParty = pcoEnsurePartnerKhataParty(toId, 'Supplier');
  const now = new Date().toISOString();
  const common = {date:settlement.date, mode:'money', amount:settlement.amount, method:'Other', dueDate:'', attachments:[],
    ref:settlement.id, settlementId:settlement.id, partnerTransferId:settlement.id, createdAt:now};
  const fromEntry = {...common, id:uid(), partyId:fromParty.id, linkedPartnerId:fromId, sign:-1,
    note:`Paid directly to ${pcoPartyName(toId)} from partner balance${settlement.note ? ': ' + settlement.note : ''}`};
  const toEntry = {...common, id:uid(), partyId:toParty.id, linkedPartnerId:toId, sign:1,
    note:`Received directly from ${pcoPartyName(fromId)} to partner balance${settlement.note ? ': ' + settlement.note : ''}`};
  S.khataEntries.push(fromEntry, toEntry);
  settlement.khataEntryIds = [fromEntry.id, toEntry.id];
}

function pcoMarkReconciled(partnerIds) {
  (partnerIds || []).forEach(partnerId => {
    if(Math.abs(pcoMoneyBalance(partnerId)) >= 0.01 || afmSettlementItemsForPartner(partnerId).some(item => item.remainingAmount > 0.005)) return;
    (S.partnerClosures || []).filter(c => String(c.partnerId) === String(partnerId) && c.status === 'reopened')
      .forEach(c => {
        const before = JSON.parse(JSON.stringify(c));
        c.status = 'archived'; c.reconciledAt = new Date().toISOString();
        if(typeof recordAuditTrail === 'function') recordAuditTrail('partnerClosure', c.id, 'reconcile', before, {id:c.id, status:c.status, reconciledAt:c.reconciledAt});
      });
  });
}

function pcoMarkNeedsReconciliation(partnerIds) {
  (partnerIds || []).forEach(partnerId => {
    if(Math.abs(pcoMoneyBalance(partnerId)) < 0.01 && !afmSettlementItemsForPartner(partnerId).some(item => item.remainingAmount > 0.005)) return;
    const closure = (S.partnerClosures || []).find(c => String(c.partnerId) === String(partnerId) && c.status === 'archived');
    if(!closure) return;
    const before = JSON.parse(JSON.stringify(closure));
    closure.status = 'reopened';
    closure.reopenedAt = new Date().toISOString();
    if(typeof recordAuditTrail === 'function') recordAuditTrail('partnerClosure', closure.id, 'reopen', before,
      {id:closure.id, status:closure.status, reopenedAt:closure.reopenedAt, reason:'Harvest settlement reversal'});
  });
}

function pcoReverseHarvestSettlement(settlementId) {
  const original = (S.settlements || []).find(s => String(s.id) === String(settlementId));
  if(!original || !original.harvestTransfer || original.reversedBy || original.reversalOf) {
    toast('This harvest settlement cannot be reversed');
    return;
  }
  const transfer = original.harvestTransfer;
  const lot = (S.harvestLots || []).find(l => String(l.id) === String(transfer.lotId));
  const fixed = lot && (lot.fixed || []).find(f => String(f.partyId) === String(transfer.toId));
  const kg = pcoKg(transfer.kg);
  const existingOwedKg = pcoKg(transfer.existingOwedKg);
  const newEntitlementKg = pcoKg(transfer.newEntitlementKg ?? Math.max(0, kg - existingOwedKg));
  if(!lot || !fixed || Number(fixed.deliveredKg) + 0.001 < kg || Number(fixed.kg) + 0.001 < newEntitlementKg) {
    toast('The lot no longer has the recorded allocation to reverse safely');
    return;
  }
  if(!confirm(`Reverse ${round1(kg)} kg transferred from ${pcoPartyName(transfer.fromId)} to ${pcoPartyName(transfer.toId)}? The original record will remain in history.`)) return;

  const lotBefore = JSON.parse(JSON.stringify(lot));
  const originalBefore = JSON.parse(JSON.stringify(original));
  fixed.deliveredKg = pcoKg(Math.max(0, Number(fixed.deliveredKg) - kg));
  fixed.kg = pcoKg(Math.max(0, Number(fixed.kg) - newEntitlementKg));
  if(fixed.kg < 0.001 && fixed.deliveredKg < 0.001 && String(fixed.settlementId || '') === String(original.id)) {
    lot.fixed = lot.fixed.filter(f => f !== fixed);
  }
  const reversalId = uid();
  const reversal = {id:reversalId, partnerId:original.partnerId, from:original.from, amount:original.amount,
    date:todayStr(), note:`Reversal of harvest settlement ${original.id}`, allocations:[], balanceOffsetAmount:0, unallocatedAmount:0,
    method:'Harvest reversal', reversalOf:String(original.id), harvestTransfer:{...transfer, kg:-kg},
    partnerTransfer:original.partnerTransfer ? {...original.partnerTransfer, balanceEffects:{}} : undefined,
    createdAt:new Date().toISOString()};
  original.reversedBy = reversalId;
  lot.settlementHistory = [...(lot.settlementHistory || []), {settlementId:reversalId, reversalOf:String(original.id),
    fromId:transfer.fromId, toId:transfer.toId, kg:-kg, date:reversal.date, isReversal:true}];
  if(typeof recordAuditTrail === 'function') {
    recordAuditTrail('harvestLot', lot.id, 'reversePartnerSettlement', lotBefore, lot);
    recordAuditTrail('partnerSettlement', original.id, 'reverse', originalBefore, {id:original.id, reversedBy:reversalId});
    recordAuditTrail('partnerSettlement', reversal.id, 'createReversal', null, reversal);
  }
  S.settlements.push(reversal);
  const partnerIds = original.partnerTransfer
    ? [original.partnerTransfer.fromId, original.partnerTransfer.toId]
    : [String(original.partnerId || '')];
  pcoMarkNeedsReconciliation(partnerIds);
  save(); renderSettlementPage(); renderDash();
  toast(`Harvest settlement reversed · ${round1(kg)} kg`);
}

function pcoSavePartnerTransfer(fromId, toId) {
  fromId = String(fromId || '');
  toId = String(toId || '');
  const amountOutstanding = pcoNetTransferAmount(fromId, toId);
  const method = document.getElementById('pco-transfer-method')?.value || 'cash';
  if(method !== 'harvest' && !(amountOutstanding > 0)) { toast('That net transfer is no longer outstanding'); return; }
  let amount = pcoMoney(Number(document.getElementById('pco-transfer-amount')?.value) || 0);
  let harvestTransfer = null;
  if(method === 'harvest') {
    const lotId = document.getElementById('pco-transfer-lot')?.value || '';
    const lot = (S.harvestLots || []).find(l => String(l.id) === lotId);
    const option = document.getElementById('pco-transfer-lot')?.selectedOptions?.[0];
    const kg = pcoKg(Number(document.getElementById('pco-transfer-kg')?.value) || 0);
    const available = Number(option?.dataset.available) || 0;
    const existingOwedKg = Number(option?.dataset.owed) || 0;
    if(!lot || !(kg > 0)) { toast('Choose a lot and enter the kg transferred'); return; }
    if(kg > available + 0.001) { toast('The requested kg exceeds the available lot balance'); return; }
    amount = 0;
    harvestTransfer = {lotId:lot.id, kg, fromId, toId, existingOwedKg:Math.min(kg, existingOwedKg),
      newEntitlementKg:pcoKg(Math.max(0, kg - Math.min(kg, existingOwedKg)))};
  } else if(!(amount > 0)) { toast('Enter an amount above zero'); return; }
  if(method !== 'harvest' && amount > amountOutstanding + 0.005) { toast('Settlement cannot exceed the current net transfer'); return; }

  const id = uid();
  const rec = {id, partnerId:fromId, from:'partner', amount, date:document.getElementById('pco-transfer-date')?.value || todayStr(),
    note:document.getElementById('pco-transfer-note')?.value.trim() || '', allocations:[], balanceOffsetAmount:0,
    balanceOffsetPartnerId:fromId, method:method === 'cash' ? 'Cash / bank' : method === 'khata' ? 'Khata transfer' : 'Grain transfer',
    harvestTransfer, partnerTransfer:{fromId,toId,balanceEffects:{}}, createdAt:new Date().toISOString()};
  if(harvestTransfer) {
    try { pcoApplyHarvestTransfer(rec, harvestTransfer); }
    catch(error) { toast(error.message || 'Could not apply harvest settlement'); return; }
  }
  if(!harvestTransfer) {
    rec.partnerTransfer.balanceEffects = {[fromId]:-amount,[toId]:amount};
  }
  if(!Array.isArray(S.settlements)) S.settlements = [];
  S.settlements.push(rec);
  if(method === 'khata') pcoCreateDirectKhataEntries(fromId, toId, rec);
  if(typeof recordAuditTrail === 'function') recordAuditTrail('partnerSettlement', rec.id, 'create', null, rec);
  if(!harvestTransfer) pcoMarkReconciled([fromId,toId]);
  save(); closeGenericModal(); renderSettlementPage(); renderDash();
  if(typeof khRender === 'function' && document.getElementById('page-khata')?.classList.contains('active')) khRender();
  toast(harvestTransfer ? `Grain transfer recorded · ${round1(harvestTransfer.kg)} kg`
    : `Partner settlement recorded · ${fmtRs(amount)}`);
}

function pcoSaveSettlement() {
  const partnerId = document.getElementById('pco-partner')?.value || '';
  if(!partnerId) { toast('Choose the partner for this settlement'); return; }
  const method = document.getElementById('pco-method')?.value || 'cash';
  const moneyBalance = pcoMoneyBalance(partnerId);
  const grainOnly = method === 'harvest';
  const grainFrom = document.getElementById('pco-grain-from')?.value || 'owner';
  const from = grainOnly ? grainFrom : document.getElementById('pco-from')?.value || (moneyBalance > 0 ? 'partner' : 'owner');
  if(!grainOnly && Math.abs(moneyBalance) < 0.01 && !afmSettlementItemsForPartner(partnerId).some(item => item.remainingAmount > 0.005)) {
    toast('This partner has no outstanding money items'); return;
  }
  const selectedItems = grainOnly ? [] : pcoSelectedSettlementItems(partnerId, from);
  const pendingCorrection = _pcoPendingCorrectionId
    ? (S.partnerAdjustments || []).find(c => String(c.id) === String(_pcoPendingCorrectionId)) : null;
  const correctionRemaining = pendingCorrection
    ? Math.max(0, Math.abs(Number(pendingCorrection.amount) || 0) - pcoCorrectionAppliedAmount(pendingCorrection.id)) : 0;
  const components = [];
  let harvestTransfer = null;
  if(method === 'harvest' || method === 'split') {
    const lotId = document.getElementById('pco-lot')?.value || '';
    const kg = pcoKg(Number(document.getElementById('pco-kg')?.value) || 0);
    if(kg > 0) {
      const lot = (S.harvestLots || []).find(l => String(l.id) === String(lotId));
      const option = document.getElementById('pco-lot')?.selectedOptions?.[0];
      const available = Number(option?.dataset.available) || 0;
      const existingOwedKg = Number(option?.dataset.owed) || 0;
      if(!lot) { toast('Choose a harvest lot'); return; }
      if(kg > available + 0.001) { toast('The requested kg exceeds the available lot balance'); return; }
      const grainPayer = grainOnly ? from : grainFrom;
      const fromId = grainPayer === 'partner' ? String(partnerId) : 'owner';
      const toId = grainPayer === 'partner' ? 'owner' : String(partnerId);
      harvestTransfer = {lotId:lot.id, kg, fromId, toId, existingOwedKg:Math.min(kg, existingOwedKg),
        newEntitlementKg:pcoKg(Math.max(0, kg - Math.min(kg, existingOwedKg)))};
    } else if(method === 'harvest') {
      toast('Choose a lot and enter the kg transferred'); return;
    }
  }
  if(method === 'split') {
    const cashAmount = pcoMoney(Number(document.getElementById('pco-split-cash')?.value) || 0);
    const khataAmount = pcoMoney(Number(document.getElementById('pco-split-khata')?.value) || 0);
    if(cashAmount > 0) components.unshift({amount:cashAmount, method:'Cash / bank'});
    if(khataAmount > 0) components.push({amount:khataAmount, method:'Khata transfer'});
  } else if(method === 'cash' || method === 'khata') {
    const amount = pcoMoney(Number(document.getElementById('pco-amount')?.value) || 0);
    if(!(amount > 0)) { toast('Enter an amount above zero'); return; }
    components.push({amount, method:method === 'cash' ? 'Cash / bank' : 'Khata transfer'});
  }
  const amount = pcoMoney(components.reduce((sum, component) => sum + component.amount, 0));
  if(!(amount > 0) && !harvestTransfer) { toast('Enter at least one settlement portion'); return; }
  const allOpenMoneyItems = afmSettlementItemsForPartner(partnerId).filter(item => item.settlementFrom === from && item.remainingAmount > 0.005);
  const selectedTotal = selectedItems.reduce((sum,item)=>sum+item.remainingAmount,0);
  if(amount > 0 && !grainOnly && (allOpenMoneyItems.length && !(selectedTotal > 0.005) || selectedTotal > 0.005 && amount > selectedTotal + 0.01)) {
    toast('Select open money items that cover the settlement amount');
    return;
  }
  if(pendingCorrection && (!amount || Math.sign(moneyBalance) !== Math.sign(Number(pendingCorrection.amount) || 0) || amount > correctionRemaining + 0.01)) {
    toast('This settlement must match the correction direction and remaining amount'); return;
  }

  const plan = amount > 0 ? afmPlanSettlementAllocations(partnerId, from, amount, undefined, S, selectedItems) : {allocations:[]};
  const records = [];
  let allocationIndex = 0, allocationRemainder = Number(plan.allocations[0]?.amount) || 0;
  const date = document.getElementById('pco-date')?.value || todayStr();
  const note = document.getElementById('pco-note')?.value.trim() || '';
  const batchId = method === 'split' ? uid() : '';
  for(const component of components) {
    let remaining = component.amount;
    const allocations = [];
    while(remaining > 0.005 && allocationIndex < plan.allocations.length) {
      const source = plan.allocations[allocationIndex];
      const applied = Math.min(remaining, allocationRemainder);
      allocations.push({...source, amount:pcoMoney(applied)});
      remaining = pcoMoney(remaining - applied);
      allocationRemainder = pcoMoney(allocationRemainder - applied);
      if(allocationRemainder <= 0.005) {
        allocationIndex++;
        allocationRemainder = Number(plan.allocations[allocationIndex]?.amount) || 0;
      }
    }
    const allocated = allocations.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
    records.push({id:uid(), ...(batchId ? {batchId} : {}), partnerId:String(partnerId), from,
      amount:component.amount, date, note, allocations,
      balanceOffsetAmount:pcoMoney(component.amount - allocated),
      unallocatedAmount:0,
      balanceOffsetPartnerId:String(partnerId), method:component.method,
      correctionId:pendingCorrection?.id || '',
      createdAt:new Date().toISOString()});
  }
  if(harvestTransfer) records.push({id:uid(), ...(batchId ? {batchId} : {}), partnerId:String(partnerId), from:grainOnly ? from : grainFrom,
    amount:0, date, note, allocations:[], balanceOffsetAmount:0, unallocatedAmount:0, balanceOffsetPartnerId:String(partnerId),
    method:'Harvest transfer', harvestTransfer, createdAt:new Date().toISOString()});
  const ownerCashRecord = ['owner','partner'].includes(from) ? records.find(rec => rec.method === 'Cash / bank') : null;
  const ownerBankOptions = ownerCashRecord && typeof bankApplyOwnerMovement === 'function' ? {
    linkType:'settlement',
    accountId:document.getElementById('pco-bank-account')?.value || '',
    amount:ownerCashRecord.amount,
    date:ownerCashRecord.date,
    direction:from === 'owner' ? 'out' : 'in',
    description:from === 'owner'
      ? `Settlement to ${(S.partners || []).find(p => String(p.id) === String(partnerId))?.name || 'partner'}`
      : `Settlement from ${(S.partners || []).find(p => String(p.id) === String(partnerId))?.name || 'partner'}`,
    partnerId,
  } : null;
  if(ownerCashRecord && ownerBankOptions) {
    const bankCheck = bankApplyOwnerMovement(ownerCashRecord,{...ownerBankOptions,dryRun:true});
    if(!bankCheck.ok) { toast(bankCheck.error || 'This settlement bank movement could not be recorded.'); return; }
  }
  for(const rec of records) {
    if(rec.harvestTransfer) {
      try { pcoApplyHarvestTransfer(rec, rec.harvestTransfer); }
      catch(error) { toast(error.message || 'Could not apply harvest settlement'); return; }
    }
  }
  if(ownerCashRecord && ownerBankOptions) {
    const bankResult = bankApplyOwnerMovement(ownerCashRecord,{...ownerBankOptions,confirmed:true});
    if(!bankResult.ok) { toast(bankResult.error || 'This settlement bank movement could not be recorded.'); return; }
  }
  if(!Array.isArray(S.settlements)) S.settlements = [];
  records.forEach(rec => {
    S.settlements.push(rec);
    if(rec.method === 'Khata transfer') pcoCreateKhataEntry(partnerId, rec, moneyBalance);
    if(typeof recordAuditTrail === 'function') recordAuditTrail('partnerSettlement', rec.id, 'create', null, rec);
  });
  if(amount > 0) pcoMarkReconciled([partnerId]);
  save(); closeGenericModal(); renderSettlementPage(); renderDash();
  _pcoPendingCorrectionId = '';
  if(typeof khRender === 'function' && document.getElementById('page-khata')?.classList.contains('active')) khRender();
  toast(harvestTransfer && !amount ? `Grain transfer recorded · ${round1(harvestTransfer.kg)} kg`
    : `Settlement recorded · ${fmtRs(amount)}${harvestTransfer ? ` · ${round1(harvestTransfer.kg)} kg grain (not valued)` : ''}`);
}

function pcoOpenCorrection(closureId) {
  const closure = (S.partnerClosures || []).find(c => String(c.id) === String(closureId));
  if(!closure) return;
  const partner = (S.partners || []).find(p => String(p.id) === String(closure.partnerId));
  if(!partner) { toast('Partner no longer exists'); return; }
  document.getElementById('generic-modal-title').textContent = 'Correct Archived Statement';
  document.getElementById('generic-modal-body').innerHTML = `
    <div style="font-size:13px;color:var(--g4);margin-bottom:10px">The archived snapshot will not be overwritten. Record a linked correction so the history stays auditable. Grain transfers are recorded separately and do not settle PKR corrections.</div>
    <div class="fg"><label class="fl">Balance treatment</label><select class="fsel" id="pco-correction-treatment"><option value="open">Leave correction open — statement needs reconciliation</option><option value="settle">Record the correction, then settle it by cash or Khata</option></select></div>
    <div class="fg"><label class="fl">Correction direction</label><select class="fsel" id="pco-correction-direction"><option value="1">${esc(partner.name)} owes you more</option><option value="-1">You owe ${esc(partner.name)} more</option></select></div>
    <div class="frow"><div class="fg"><label class="fl">Amount (${esc(afmCurrencyLabel())})</label><input class="fi" type="number" min="0.01" step="0.01" id="pco-correction-amount"></div><div class="fg"><label class="fl">Date</label><input class="fi" type="date" id="pco-correction-date" value="${todayStr()}"></div></div>
    <div class="fg"><label class="fl">Reason</label><input class="fi" id="pco-correction-note" placeholder="Describe the mistake and correction"></div>
    <button class="btn-p mt8" onclick="pcoSaveCorrection(${jsq(closure.id)})">Save linked correction</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function pcoSaveCorrection(closureId) {
  const closure = (S.partnerClosures || []).find(c => String(c.id) === String(closureId));
  const amount = pcoMoney(Number(document.getElementById('pco-correction-amount')?.value) || 0);
  const note = document.getElementById('pco-correction-note')?.value.trim() || '';
  if(!closure || !(amount > 0) || !note) { toast('Enter an amount and reason for the correction'); return; }
  const correction = {id:uid(), partnerId:String(closure.partnerId), closureId:String(closureId),
    amount:(Number(document.getElementById('pco-correction-direction')?.value) || 1) * amount,
    date:document.getElementById('pco-correction-date')?.value || todayStr(), note, createdAt:new Date().toISOString()};
  const closureBefore = JSON.parse(JSON.stringify(closure));
  if(!Array.isArray(S.partnerAdjustments)) S.partnerAdjustments = [];
  S.partnerAdjustments.push(correction);
  if(typeof recordAuditTrail === 'function') recordAuditTrail('partnerAdjustment', correction.id, 'create', null, correction);
  closure.status = 'reopened';
  closure.correctionIds = [...(closure.correctionIds || []), correction.id];
  if(typeof recordAuditTrail === 'function') recordAuditTrail('partnerClosure', closure.id, 'reopen', closureBefore, {id:closure.id, status:closure.status, correctionIds:closure.correctionIds});
  const settleNow = document.getElementById('pco-correction-treatment')?.value === 'settle';
  _settlePartnerId = String(closure.partnerId);
  save(); closeGenericModal(); renderSettlementPage(); renderDash();
  if(settleNow) pcoOpenSettlement('cash', correction.id);
  else toast('Correction recorded. The statement is marked for reconciliation.');
}

function pcoStatementSnapshot(partnerId) {
  const copy = value => JSON.parse(JSON.stringify(value));
  const activities = (S.activities || []).map(a => ({activity:copy({
      id:a.id, type:a.type, date:a.date, amount:a.amount, unit:a.unit, crop:a.crop, fields:a.fields, note:a.note,
      paidBy:a.paidBy, payerContributions:a.payerContributions, allocation:a.allocation,
    }), amount:afmActivityBalanceContribution(a, partnerId, S)}))
    .filter(r => Math.abs(r.amount) > 0.005);
  const distributions = (S.harvestDist || []).filter(d => d.offsetBalance).map(d => ({distribution:copy(d)}));
  const positions = typeof hfPositions === 'function' ? hfPositions().map(item => ({label:item.label, crop:item.crop, parties:copy(item.parties?.[String(partnerId)] || null)}))
    .filter(r => r.parties && Math.abs(Number(r.parties.excessKg) || 0) > 0.001) : [];
  const settlements = (S.settlements || []).filter(s => String(afmSettlementPartnerId(s, S) || '') === String(partnerId)
    || [s.partnerTransfer?.fromId, s.partnerTransfer?.toId].some(id => String(id || '') === String(partnerId))).map(copy);
  const corrections = (S.partnerAdjustments || []).filter(a => String(a.partnerId) === String(partnerId)).map(copy);
  return {activities, distributions, positions, settlements, corrections, closingBalance:pcoMoneyBalance(partnerId)};
}

function pcoArchiveStatement() {
  const partnerId = _settlePartnerId || afmPrimaryPartnerId();
  if(!partnerId) { toast('Choose a partner before archiving a statement'); return; }
  const balance = pcoMoneyBalance(partnerId);
  if(Math.abs(balance) >= 0.01) { toast(`Settle the balance first: ${pcoBalanceLabel(balance, (S.partners||[]).find(p=>String(p.id)===String(partnerId))?.name || 'Partner')}`); return; }
  if(afmSettlementItemsForPartner(partnerId).some(item => item.remainingAmount > 0.005)) { toast('Settle all selected money transactions before archiving this statement'); return; }
  const unallocated = (S.settlements || []).some(s => String(afmSettlementPartnerId(s, S) || '') === String(partnerId) && Number(s.unallocatedAmount) > 0.005);
  if(unallocated) { toast("Review this partner's unallocated settlement amounts before archiving"); return; }
  const partner = (S.partners || []).find(p => String(p.id) === String(partnerId));
  if(!partner) return;
  if(!confirm(`Archive the reconciled statement for ${partner.name}? This stores a read-only snapshot; later corrections will be linked separately.`)) return;
  const record = {id:uid(), partnerId:String(partnerId), partnerName:partner.name, date:todayStr(), status:'archived',
    createdAt:new Date().toISOString(), snapshot:pcoStatementSnapshot(partnerId), correctionIds:[]};
  if(!Array.isArray(S.partnerClosures)) S.partnerClosures = [];
  S.partnerClosures.unshift(record);
  if(typeof recordAuditTrail === 'function') recordAuditTrail('partnerClosure', record.id, 'create', null, {id:record.id, partnerId:record.partnerId, date:record.date, status:record.status});
  save(); renderSettlementPage(); renderDash();
  toast('Reconciled statement archived');
}

function pcoSettleCorrection(correctionId) {
  const correction = (S.partnerAdjustments || []).find(c => String(c.id) === String(correctionId));
  if(!correction) return;
  _settlePartnerId = String(correction.partnerId);
  pcoOpenSettlement('cash', correction.id);
}

function pcoNetTransferAction(transfer) {
  if(transfer.from === 'owner' || transfer.to === 'owner') return '';
  return `<button class="btn-s" style="width:auto;margin:2px 0;padding:4px 8px" onclick="event.stopPropagation();pcoOpenPartnerTransfer(${jsq(transfer.from)},${jsq(transfer.to)},${Number(transfer.amount)})">Record settlement</button>`;
}

function pcoRenderPartnerNetReport() {
  const el = document.getElementById('analytics-partner-net');
  if(!el) return;
  const partners = S.partners || [];
  if(!partners.length) { el.innerHTML = '<div  class="u-meta">Add partners to see net payable and receivable positions.</div>'; return; }
  const net = pcoNetPositions();
  const rows = partners.map(p => {
    const balance = pcoMoneyBalance(p.id);
    const label = Math.abs(balance) < 0.01 ? 'Settled' : balance > 0 ? `Net receivable ${fmtRs(balance)}` : `Net payable ${fmtRs(Math.abs(balance))}`;
    const color = balance > 0.01 ? 'var(--bl)' : balance < -0.01 ? 'var(--rd)' : 'var(--gm)';
    const transfers = net.transfers.filter(t => t.from === String(p.id) || t.to === String(p.id))
      .map(t => `${t.from === String(p.id) ? 'Pays' : 'Receives from'} ${esc(pcoPartyName(t.from === String(p.id) ? t.to : t.from))} ${fmtRs(t.amount)}`);
    return `<div class="settlement-item" style="cursor:pointer" onclick="setSettlementPartner(${jsq(p.id)});showPage('settlement')"><div  class="u-row-between"><b>${esc(p.name)}</b><b style="color:${color}">${esc(label)}</b></div><div style="font-size:12px;color:var(--g4);margin-top:4px">${transfers.join(' · ') || 'No net transfers'} · Open reconciliation →</div></div>`;
  });
  const transfers = net.transfers.map(t => `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12px;padding:5px 0;border-bottom:1px solid var(--g1)"><span><b>${esc(pcoPartyName(t.from))}</b> ${t.from === 'owner' ? 'pay' : 'pays'} <b>${esc(pcoPartyName(t.to))}</b> ${fmtRs(t.amount)}</span>${pcoNetTransferAction(t)}</div>`).join('');
  el.innerHTML = `${rows.join('')}<div  class="u-mt-8"><b  class="u-text-sm">Net settlement flow</b>${transfers || '<div style="font-size:12px;color:var(--g4);padding:5px 0">All partner positions are balanced.</div>'}</div>`;
}

function pcoRenderSettlementPanels() {
  const positions = document.getElementById('partner-net-positions');
  const archive = document.getElementById('partner-archive-list');
  if(positions) {
    const net = pcoNetPositions();
    positions.innerHTML = (S.partners || []).map(p => {
      const ownerBalance = pcoMoneyBalance(p.id);
      const label = pcoBalanceLabel(ownerBalance, p.name);
      const color = ownerBalance > 0.01 ? 'var(--bl)' : ownerBalance < -0.01 ? 'var(--rd)' : 'var(--gm)';
      const activeAdjustments = (S.partnerAdjustments || []).filter(a => String(a.partnerId)===String(p.id) && !a.voidedAt);
      return `<div class="settlement-item"><div  class="u-row-between"><b>${esc(p.name)}</b><b style="color:${color}">${esc(label)}</b></div><div  class="u-meta-mt-3">${activeAdjustments.length} linked correction(s) · ${Math.abs(ownerBalance)<0.01?'Owner account ready to archive':`Owner account: ${esc(pcoBalanceLabel(ownerBalance,p.name))}`}</div><div style="display:flex;gap:6px;margin-top:8px"><button class="btn-s" style="margin:0;padding:5px 10px" onclick="setSettlementPartner(${jsq(p.id)});renderSettlementPage()">Select</button><button class="btn-s" style="margin:0;padding:5px 10px" onclick="setSettlementPartner(${jsq(p.id)});pcoOpenSettlement()">Settle with You</button></div></div>`;
    }).join('') || '<div  class="u-meta-block">No partners configured.</div>';
    if(net.transfers.length) positions.innerHTML += `<div class="settlement-item"><b  class="u-text-sm">Net who owes whom</b>${net.transfers.map(t=>`<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12px;padding:5px 0"><span>${esc(pcoPartyName(t.from))} ${t.from==='owner'?'pay':'pays'} ${esc(pcoPartyName(t.to))} ${fmtRs(t.amount)}</span>${pcoNetTransferAction(t)}</div>`).join('')}</div>`;
  }
  if(archive) {
    const rows = (S.partnerClosures || []).slice().sort((a,b)=>(b.createdAt||'').localeCompare(a.createdAt||''));
    archive.innerHTML = rows.length ? rows.map(c => {
      const open = (S.partnerAdjustments || []).filter(a => String(a.closureId)===String(c.id) && !a.voidedAt);
      const status = c.status === 'reopened' ? 'Needs reconciliation' : 'Archived';
      const details = c.snapshot || {};
      const activityRows = (details.activities || []).map(r => `<div style="font-size:12px;padding:4px 0;border-bottom:1px solid var(--g1)">${esc(fmtDate(r.activity?.date))} · ${esc(r.activity?.type || 'Entry')} · ${esc(r.activity?.note || r.activity?.crop || '')} · ${r.amount > 0 ? 'Partner owes you' : 'You owe partner'} ${fmtRs(Math.abs(r.amount))}</div>`).join('');
      const settlementRows = (details.settlements || []).map(s => `<div style="font-size:12px;padding:4px 0;border-bottom:1px solid var(--g1)">${esc(fmtDate(s.date))} · ${esc(s.method || 'Settlement')} · ${s.harvestTransfer ? `${round1(Math.abs(s.harvestTransfer.kg))} kg grain · no PKR value` : fmtRs(s.amount)}${s.note ? ' · ' + esc(s.note) : ''}</div>`).join('');
      const positionRows = (details.positions || []).map(r => `<div style="font-size:12px;padding:4px 0;border-bottom:1px solid var(--g1)">${esc(r.label)} · ${round1(r.parties.heldKg)} kg held / ${round1(r.parties.entKg)} kg entitled · net ${round1(r.parties.excessKg)} kg</div>`).join('');
      return `<details class="settlement-item"><summary style="cursor:pointer"><b>${esc(c.partnerName || (S.partners||[]).find(p=>String(p.id)===String(c.partnerId))?.name || 'Partner')}</b> · ${esc(fmtDate(c.date))} · ${status}</summary><div style="font-size:12px;color:var(--g4);margin-top:6px">Closed balance: ${fmtRs(details.closingBalance || 0)} · ${details.activities?.length || 0} balance transactions · ${details.positions?.length || 0} grain positions · ${open.length} linked correction(s)</div>${activityRows ? `<div  class="u-mt-8"><b  class="u-text-sm">Balance transactions</b>${activityRows}</div>` : ''}${settlementRows ? `<div  class="u-mt-8"><b  class="u-text-sm">Settlements</b>${settlementRows}</div>` : ''}${positionRows ? `<div  class="u-mt-8"><b  class="u-text-sm">Grain positions</b>${positionRows}</div>` : ''}${open.map(a=>{const applied=pcoCorrectionAppliedAmount(a.id);const remaining=Math.max(0,Math.abs(Number(a.amount)||0)-applied);return `<div style="font-size:12px;margin-top:4px;color:${remaining>0.005?'#856404':'var(--gm)'}">Correction ${a.amount>0?'+':''}${fmtRs(a.amount)} · ${esc(fmtDate(a.date))} · ${esc(a.note)} · ${remaining>0.005?`Open ${fmtRs(remaining)} <button class="btn-s" style="width:auto;margin:2px;padding:3px 8px" onclick="pcoSettleCorrection(${jsq(a.id)})">Settle correction</button>`:'Settled'}</div>`;}).join('')}<button class="btn-s u-mt-8"  onclick="pcoOpenCorrection(${jsq(c.id)})">＋ Correct this statement</button></details>`;
    }).join('') : '<div  class="u-meta-block">No archived statements yet. Reconcile a partner balance to close and archive it.</div>';
  }
}
