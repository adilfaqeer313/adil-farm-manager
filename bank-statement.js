// Bank register. Bank movements are cash records; linked farm and Khata entries
// are references to the same payment, not duplicate bank movements.
function bankCanViewPrivateFinance() {
  return typeof AFM_CLOUD === 'undefined' || AFM_CLOUD.canViewPrivateFinance();
}

function bankPersonalExpenseFields(tx) {
  const record = tx && typeof personalExpenseForBankTransaction === 'function'
    ? personalExpenseForBankTransaction(tx.id)
    : null;
  const category = record?.category || 'Other';
  const categories = typeof personalExpenseCategoryList === 'function'
    ? personalExpenseCategoryList()
    : typeof PERSONAL_EXPENSE_CATEGORIES !== 'undefined'
      ? PERSONAL_EXPENSE_CATEGORIES
    : ['Food','Household','Transport','Health','Education','Clothing','Entertainment','Other'];
  return `<div class="fg"><label class="fl">Personal expense category</label><select class="fsel" id="bank-tx-personal-category">${categories.map(value => `<option ${value === category ? 'selected' : ''}>${esc(value)}</option>`).join('')}</select></div>
    <div class="fg"><label class="fl">Tags (comma-separated, optional)</label><input class="fi" id="bank-tx-personal-tags" value="${esc((record?.tags || []).join(', '))}" placeholder="e.g. monthly, family"></div>
    <div class="settlement-detail-muted">This creates a private personal-expense entry matched to the bank payment, outside farm costs and partner balances.</div>`;
}

function bankEnsure() {
  if(!Array.isArray(S.bankAccounts)) S.bankAccounts = [];
  if(!Array.isArray(S.bankTransactions)) S.bankTransactions = [];
  if(!Array.isArray(S.bankReconciliations)) S.bankReconciliations = [];
  if(!Array.isArray(S.khataParties)) S.khataParties = [];
  if(!Array.isArray(S.khataEntries)) S.khataEntries = [];
}

function bankMoney(value) {
  return typeof afmRoundMoney === 'function'
    ? afmRoundMoney(value)
    : Math.round((Number(value) || 0) * 100) / 100;
}

function bankAccount(id) {
  return (S.bankAccounts || []).find(account => String(account.id) === String(id)) || null;
}

function bankTransaction(id) {
  return (S.bankTransactions || []).find(tx => String(tx.id) === String(id)) || null;
}

function bankTransactionEffect(tx) {
  const amount = Math.abs(Number(tx.amount) || 0);
  if(tx.kind === 'opening') return tx.direction === 'out' ? -amount : amount;
  return ['income', 'transfer-in'].includes(tx.kind) ? amount : -amount;
}

function bankAccountBalance(accountId, uptoDate) {
  return bankMoney((S.bankTransactions || [])
    .filter(tx => String(tx.accountId) === String(accountId) && (!uptoDate || String(tx.date || '') <= uptoDate))
    .reduce((balance, tx) => balance + bankTransactionEffect(tx), 0));
}

function bankTotalBalance() {
  return bankMoney((S.bankAccounts || []).reduce((total, account) => total + bankAccountBalance(account.id), 0));
}

function bankRenderDashboardBalance() {
  const root = document.getElementById('dash-bank-balance');
  if(!root) return;
  if(!bankCanViewPrivateFinance()) { root.innerHTML = ''; return; }
  const accounts = S.bankAccounts || [];
  root.innerHTML = accounts.length ? `<button type="button" class="bank-dashboard-card" onclick="showPage('bank-statement')">
    <span class="bank-dashboard-main"><span><small>Combined balance · ${accounts.length} account${accounts.length === 1 ? '' : 's'}</small><b>${fmtRs(bankTotalBalance())}</b></span><span class="bank-dashboard-link">View statements →</span></span>
    <span class="bank-dashboard-accounts">${accounts.map(account => `<span>${esc(account.name)} <b>${fmtRs(bankAccountBalance(account.id))}</b></span>`).join('')}</span>
  </button>` : `<button type="button" class="bank-dashboard-card bank-dashboard-empty" onclick="showPage('bank-statement')"><span><small>Bank balances</small><b>Add an account to see combined balance</b></span><span class="bank-dashboard-link">Set up →</span></button>`;
}

function bankAccountReconciledThrough(accountId) {
  return (S.bankReconciliations || []).filter(r => String(r.accountId) === String(accountId) && r.status === 'reconciled')
    .map(r => r.date).sort().pop() || '';
}

function bankInvalidateReconciliations(accountId, dates) {
  const changedDates = (Array.isArray(dates) ? dates : [dates]).filter(Boolean).map(String);
  if(!changedDates.length) return;
  const earliest = changedDates.sort()[0];
  const affected = (S.bankReconciliations || []).filter(r => String(r.accountId) === String(accountId)
    && r.status === 'reconciled' && String(r.date || '') >= earliest);
  affected.forEach(record => {
    record.calculatedBalance = bankAccountBalance(accountId, record.date);
    record.difference = bankMoney(record.statementBalance - record.calculatedBalance);
    record.status = 'needs-review';
    (S.bankTransactions || []).forEach(tx => {
      if(String(tx.accountId) === String(accountId) && String(tx.date || '') <= String(record.date || '')) tx.reconciled = false;
    });
  });
}

function bankRenderPage() {
  bankEnsure();
  const root = document.getElementById('bank-statement-root');
  if(!root) return;
  if(!bankCanViewPrivateFinance()) { root.innerHTML = ''; return; }
  const selectedId = String(root.dataset.accountId || '');
  const accounts = S.bankAccounts || [];
  const selected = bankAccount(selectedId) || accounts[0] || null;
  if(selected && selected.id !== selectedId) root.dataset.accountId = selected.id;
  const cards = accounts.map(account => {
    const balance = bankAccountBalance(account.id);
    return `<button type="button" class="bank-account-card ${selected && String(selected.id) === String(account.id) ? 'active' : ''}" onclick="bankSelectAccount(${jsq(account.id)})">
      <span><b>${esc(account.name)}</b><small>${esc(account.bankName || 'Bank account')}${account.accountNumber ? ' · ' + esc(account.accountNumber) : ''}</small></span>
      <strong>${fmtRs(balance)}</strong></button>`;
  }).join('');
  const txs = selected ? (S.bankTransactions || []).filter(tx => String(tx.accountId) === String(selected.id))
    .slice().sort((a,b) => String(b.date || '').localeCompare(String(a.date || '')) || String(b.createdAt || '').localeCompare(String(a.createdAt || ''))) : [];
  let running = selected ? bankAccountBalance(selected.id) : 0;
  const rowBalances = new Map();
  txs.forEach(tx => {
    rowBalances.set(tx.id, running);
    running = bankMoney(running - bankTransactionEffect(tx));
  });
  const reconciledThrough = selected ? bankAccountReconciledThrough(selected.id) : '';
  const reconciliationRows = selected ? (S.bankReconciliations || []).filter(r => String(r.accountId) === String(selected.id))
    .slice().sort((a,b) => String(b.date || '').localeCompare(String(a.date || ''))) : [];
  root.innerHTML = `
    <div class="ph"><div><div class="pt">Bank Statement</div><div class="erp-subtitle">Running bank balance, payments, linked records, and reconciliation.</div></div></div>
    <div class="bank-actions"><button class="btn-s" onclick="bankOpenAccount()">＋ Add account</button>${selected ? `<button class="btn-s" onclick="bankOpenTransaction()">＋ Record transaction</button><button class="btn-s" onclick="bankOpenReconciliation()">Reconcile</button><button class="btn-s" onclick="bankOpenAccount(${jsq(selected.id)})">Edit account</button>` : ''}</div>
    ${accounts.length ? `<div class="bank-account-list">${cards}</div>` : `<div class="bank-empty">Add a bank account and enter its opening balance to start the statement.</div>`}
    ${selected ? `<div class="bank-summary">
      <div><small>Current balance</small><b>${fmtRs(bankAccountBalance(selected.id))}</b></div>
      <div><small>Reconciled through</small><b>${reconciledThrough ? fmtDate(reconciledThrough) : 'Not reconciled'}</b></div>
      <div><small>Transactions</small><b>${txs.length}</b></div>
    </div>
    <div class="bank-table-wrap"><table class="bank-table"><thead><tr><th>Date</th><th>Description</th><th>Category</th><th>Money out</th><th>Money in</th><th>Balance</th><th>Status</th></tr></thead><tbody>
      ${txs.length ? txs.map(tx => {
        const effect = bankTransactionEffect(tx);
        const link = bankLinkedLabel(tx);
        const status = tx.kind === 'opening' ? 'Opening balance'
          : tx.kind.startsWith('transfer-') ? 'Account transfer'
            : tx.reconciled ? 'Reconciled' : link ? 'Linked' : 'Unreconciled';
        return `<tr><td>${esc(fmtDate(tx.date))}</td><td><button class="bank-row-link" onclick="bankOpenTransaction(${jsq(tx.id)})">${esc(tx.description || bankKindLabel(tx))}</button></td>
          <td>${esc(bankCategoryLabel(tx))}${link ? `<small>${esc(link)}</small>` : ''}</td>
          <td class="bank-out">${effect < 0 ? fmtRs(-effect) : ''}</td><td class="bank-in">${effect > 0 ? fmtRs(effect) : ''}</td><td><b>${fmtRs(rowBalances.get(tx.id) || 0)}</b></td><td>${esc(status)}</td></tr>`;
      }).join('') : `<tr><td colspan="7" class="bank-empty">No transactions recorded for this account yet.</td></tr>`}
    </tbody></table></div>
    <div class="bank-mobile-list">${txs.map(tx => {
      const effect = bankTransactionEffect(tx), link = bankLinkedLabel(tx);
      return `<button class="bank-mobile-row" onclick="bankOpenTransaction(${jsq(tx.id)})"><span><b>${esc(tx.description || bankKindLabel(tx))}</b><small>${esc(fmtDate(tx.date))} · ${esc(bankCategoryLabel(tx))}${link ? ' · ' + esc(link) : ''}</small></span><span class="${effect < 0 ? 'bank-out' : 'bank-in'}">${effect < 0 ? '−' : '+'}${fmtRs(Math.abs(effect))}<small>Balance ${fmtRs(rowBalances.get(tx.id) || 0)}</small></span></button>`;
    }).join('') || '<div class="bank-empty">No transactions recorded for this account yet.</div>'}</div>
    ${reconciliationRows.length ? `<div class="bank-section-title">Reconciliation history</div>${reconciliationRows.map(r => `<div class="bank-reconciliation-row"><span><b>${esc(fmtDate(r.date))}</b><small>Statement ${fmtRs(r.statementBalance)} · Book ${fmtRs(r.calculatedBalance)}</small></span><b class="${r.status === 'reconciled' ? 'bank-in' : 'bank-out'}">${r.status === 'reconciled' ? 'Reconciled' : 'Difference ' + fmtRs(r.difference)}</b></div>`).join('')}` : ''}` : ''}`;
}

function bankKindLabel(tx) {
  return ({opening:'Opening balance',income:'Deposit',expense:'Payment',personal:'Personal expense','transfer-in':'Transfer in','transfer-out':'Transfer out'})[tx.kind] || 'Bank transaction';
}

function bankCategoryLabel(tx) {
  if(tx.kind === 'opening') return 'Opening balance';
  if(tx.kind === 'income') return tx.category === 'khata' ? 'Khata receipt' : tx.category === 'partner' ? 'Partner receipt' : tx.category === 'farm' ? 'Farm income' : 'Other deposit';
  if(tx.kind === 'expense') return tx.category === 'farm' ? 'Farm expense' : tx.category === 'khata' ? 'Khata payment' : tx.category === 'partner' ? 'Partner payment' : tx.category === 'stock' ? 'Stock purchase' : 'Other payment';
  if(tx.kind === 'personal') return 'Personal expense · owner draw';
  return tx.kind.startsWith('transfer') ? 'Between own accounts' : '';
}

function bankLinkedLabel(tx) {
  if(tx.linkType === 'activity') {
    const activity = (S.activities || []).find(a => String(a.id) === String(tx.linkId));
    return activity ? `Farm ledger · ${activity.type}` : 'Farm ledger link missing';
  }
  if(tx.linkType === 'khata') {
    const entry = (S.khataEntries || []).find(e => String(e.id) === String(tx.linkId));
    const party = entry && (S.khataParties || []).find(p => String(p.id) === String(entry.partyId));
    return entry ? `Khata · ${party?.name || 'Party'}` : 'Khata link missing';
  }
  if(tx.linkType === 'settlement') {
    const settlement = (S.settlements || []).find(s => String(s.id) === String(tx.linkId));
    const partner = settlement && (S.partners || []).find(p => String(p.id) === String(settlement.partnerId));
    return settlement ? `Partner settlement · ${partner?.name || 'Partner'}` : 'Partner settlement link missing';
  }
  if(tx.linkType === 'inputPurchase') {
    const purchase = (S.inputPurchases || []).find(p => String(p.id) === String(tx.linkId));
    return purchase ? `Stock · ${purchase.itemName || 'Input purchase'}` : 'Stock purchase link missing';
  }
  if(tx.linkType === 'personalExpense') {
    const expense = (S.personalExpenses || []).find(row => String(row.id) === String(tx.linkId));
    return expense ? `Personal expense · ${expense.category || 'Other'}` : 'Personal expense link missing';
  }
  if(tx.transferId) return 'Own-account transfer';
  return '';
}

function bankSelectAccount(accountId) {
  const root = document.getElementById('bank-statement-root');
  if(root) root.dataset.accountId = String(accountId || '');
  bankRenderPage();
}

function bankOpenAccount(accountId) {
  if(!bankCanViewPrivateFinance()) return;
  bankEnsure();
  const account = accountId ? bankAccount(accountId) : null;
  const openingRows = account ? (S.bankTransactions || []).filter(tx => String(tx.accountId) === String(account.id) && tx.kind === 'opening') : [];
  const openingLocked = !!(account && ((S.bankReconciliations || []).some(r => String(r.accountId) === String(account.id))
    || openingRows.some(tx => tx.reconciled)));
  const opening = openingRows.reduce((total, tx) => total + bankTransactionEffect(tx), 0);
  const openingDate = openingRows[0]?.date || todayStr();
  document.getElementById('generic-modal-title').textContent = account ? 'Edit bank account' : 'Add bank account';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="fg"><label class="fl">Account name</label><input class="fi" id="bank-account-name" value="${esc(account?.name || '')}" placeholder="e.g. Farm current account"></div>
    <div class="fg"><label class="fl">Bank name</label><input class="fi" id="bank-account-bank" value="${esc(account?.bankName || '')}" placeholder="Bank or institution"></div>
    <div class="fg"><label class="fl">Account number (optional; last digits are enough)</label><input class="fi" id="bank-account-number" value="${esc(account?.accountNumber || '')}" maxlength="32"></div>
    <div class="fg"><label class="fl">Opening balance</label><input class="fi" type="number" step="0.01" id="bank-account-opening" value="${account ? esc(opening) : '0'}" ${openingLocked ? 'disabled' : ''}></div>
    <div class="fg"><label class="fl">Opening balance date</label><input class="fi" type="date" id="bank-account-opening-date" value="${esc(openingDate)}" ${openingLocked ? 'disabled' : ''}></div>
    <div class="settlement-detail-muted">Enter a negative balance if the account is overdrawn. Opening balances are locked after the account has been reconciled.</div>
    <button class="btn-p" onclick="bankSaveAccount(${jsq(account?.id || '')})">Save account</button>
    ${account ? `<button class="btn-s u-danger"  onclick="bankDeleteAccount(${jsq(account.id)})">Delete empty account</button>` : ''}
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function bankSaveAccount(accountId) {
  if(!bankCanViewPrivateFinance()) return;
  bankEnsure();
  const name = document.getElementById('bank-account-name')?.value.trim() || '';
  if(!name) { toast('Enter an account name'); return; }
  const bankName = document.getElementById('bank-account-bank')?.value.trim() || '';
  const accountNumber = document.getElementById('bank-account-number')?.value.trim() || '';
  let account = accountId ? bankAccount(accountId) : null;
  if(account) {
    const openingRows = (S.bankTransactions || []).filter(tx => String(tx.accountId) === String(account.id) && tx.kind === 'opening');
    const opening = bankMoney(Number(document.getElementById('bank-account-opening')?.value) || 0);
    const openingDate = document.getElementById('bank-account-opening-date')?.value || todayStr();
    const openingTx = openingRows[0];
    const openingChanged = opening !== openingRows.reduce((sum, tx) => sum + bankTransactionEffect(tx), 0)
      || (!!openingTx && openingDate !== openingTx.date);
    if((S.bankReconciliations || []).some(r => String(r.accountId) === String(account.id)) && openingChanged) {
      toast('An opening balance cannot be changed after this account has been reconciled.'); return;
    }
    if(!openingDate) { toast('Enter the opening balance date.'); return; }
    const before = {...account};
    Object.assign(account, {name, bankName, accountNumber});
    if(typeof recordAuditTrail === 'function') recordAuditTrail('bankAccount', account.id, 'edit', before, account);
    if(openingTx) {
      const oldOpening = {...openingTx};
      openingTx.direction = opening < 0 ? 'out' : 'in';
      openingTx.amount = Math.abs(opening);
      openingTx.date = openingDate;
      if(typeof recordAuditTrail === 'function') recordAuditTrail('bankTransaction', openingTx.id, 'editOpeningBalance', oldOpening, openingTx);
    } else if(opening !== 0) {
      S.bankTransactions.push({id:uid(), accountId:account.id, kind:'opening', direction:opening < 0 ? 'out' : 'in',
        amount:Math.abs(opening), date:openingDate, description:'Opening balance', category:'opening', reconciled:false, createdAt:new Date().toISOString()});
    }
  } else {
    account = {id:uid(), name, bankName, accountNumber, createdAt:new Date().toISOString()};
    S.bankAccounts.push(account);
    const opening = bankMoney(Number(document.getElementById('bank-account-opening')?.value) || 0);
    if(opening !== 0) S.bankTransactions.push({id:uid(), accountId:account.id, kind:'opening',
      direction:opening < 0 ? 'out' : 'in', amount:Math.abs(opening),
      date:document.getElementById('bank-account-opening-date')?.value || todayStr(),
      description:'Opening balance', category:'opening', reconciled:false, createdAt:new Date().toISOString()});
    if(typeof recordAuditTrail === 'function') recordAuditTrail('bankAccount', account.id, 'create', null, account);
  }
  const root = document.getElementById('bank-statement-root');
  if(root) root.dataset.accountId = account.id;
  save(); closeGenericModal(); bankRenderPage(); bankRenderDashboardBalance();
}

function bankDeleteAccount(accountId) {
  if(!bankCanViewPrivateFinance()) return;
  const account = bankAccount(accountId);
  if(!account) return;
  const nonOpening = (S.bankTransactions || []).some(tx => String(tx.accountId) === String(accountId) && tx.kind !== 'opening');
  if(nonOpening || (S.bankReconciliations || []).some(r => String(r.accountId) === String(accountId))) {
    toast('This account has statement history and cannot be deleted. Keep it for audit history.');
    return;
  }
  if(!confirm(`Delete bank account "${account.name}" and its opening balance?`)) return;
  S.bankTransactions = (S.bankTransactions || []).filter(tx => String(tx.accountId) !== String(accountId));
  S.bankAccounts = S.bankAccounts.filter(a => String(a.id) !== String(accountId));
  if(typeof recordAuditTrail === 'function') recordAuditTrail('bankAccount', account.id, 'delete', account, null);
  save(); closeGenericModal(); bankRenderPage(); bankRenderDashboardBalance();
}

function bankOpenTransaction(transactionId) {
  if(!bankCanViewPrivateFinance()) return;
  bankEnsure();
  const tx = transactionId ? bankTransaction(transactionId) : null;
  if(tx && tx.kind === 'opening') {
    document.getElementById('generic-modal-title').textContent = 'Opening balance';
    document.getElementById('generic-modal-body').innerHTML = `<div class="settlement-detail-card"><div class="settlement-detail-heading">${esc(bankAccount(tx.accountId)?.name || 'Bank account')}</div><div class="settlement-detail-muted">${esc(fmtDate(tx.date))} · ${tx.direction === 'out' ? 'Opening overdraft' : 'Opening balance'} ${fmtRs(tx.amount)}</div></div><div class="settlement-detail-muted">For a wrong opening balance, delete this empty account and create it again. Opening entries remain protected in the statement history.</div><button class="btn-s" onclick="closeGenericModal()">Close</button>`;
    document.getElementById('generic-modal').classList.remove('hidden');
    return;
  }
  if(tx && tx.transferId) {
    document.getElementById('generic-modal-title').textContent = 'Own-account transfer';
    document.getElementById('generic-modal-body').innerHTML = `<div class="settlement-detail-card"><div class="settlement-detail-heading">${fmtRs(tx.amount)} · ${esc(fmtDate(tx.date))}</div><div class="settlement-detail-muted">${esc(tx.description || 'Transfer between your accounts')} · Paired transfer entries are kept together.</div></div><button class="btn-s u-danger"  onclick="bankDeleteTransaction(${jsq(tx.id)})">Delete both transfer entries</button><button class="btn-s" onclick="closeGenericModal()">Close</button>`;
    document.getElementById('generic-modal').classList.remove('hidden');
    return;
  }
  if(tx && tx.linkType) {
    const activity = tx.linkType === 'activity' && (S.activities || []).find(a => String(a.id) === String(tx.linkId));
    const khata = tx.linkType === 'khata' && (S.khataEntries || []).find(e => String(e.id) === String(tx.linkId));
    const settlement = tx.linkType === 'settlement' && (S.settlements || []).find(s => String(s.id) === String(tx.linkId));
    const purchase = tx.linkType === 'inputPurchase' && (S.inputPurchases || []).find(p => String(p.id) === String(tx.linkId));
    const personalExpense = tx.linkType === 'personalExpense';
    document.getElementById('generic-modal-title').textContent = 'Linked bank transaction';
    document.getElementById('generic-modal-body').innerHTML = `<div class="settlement-detail-card"><div class="settlement-detail-heading">${esc(tx.description || bankKindLabel(tx))} · ${fmtRs(tx.amount)}</div><div class="settlement-detail-muted">${esc(fmtDate(tx.date))} · ${esc(bankAccount(tx.accountId)?.name || 'Bank account')} · ${esc(bankCategoryLabel(tx))}</div></div>
      <div class="settlement-detail-muted">${esc(bankLinkedLabel(tx))}. The linked record is the other side of this bank movement.</div>
      ${activity ? `<button class="btn-s" onclick="closeGenericModal();editAct(${jsq(activity.id)})">Open Farm Ledger entry</button>` : ''}
      ${khata ? `<button class="btn-s" onclick="closeGenericModal();khOpenPartyPage(${jsq(khata.partyId)})">Open Khata party</button>` : ''}
      ${settlement ? `<button class="btn-s" onclick="closeGenericModal();openSettlementDetails(${jsq(settlement.id)})">Open partner settlement</button>` : ''}
      ${purchase ? `<button class="btn-s" onclick="INPUT_PURCHASES.editPurchase(${jsq(purchase.id)})">Open stock purchase</button>` : ''}
      ${personalExpense ? '<div class="settlement-detail-muted">This payment is the bank side of its private Personal Expenses entry.</div>' : ''}
      ${personalExpense && !tx.reconciled ? `<button class="btn-s" onclick="bankOpenTransactionEdit(${jsq(tx.id)})">Edit personal expense</button>` : ''}
      ${personalExpense ? '' : tx.reconciled ? '<div class="settlement-detail-muted">This reconciliation is closed. Linked details cannot be detached.</div>' : `<button class="btn-s" onclick="bankUnlinkTransaction(${jsq(tx.id)})">Unlink record, keep bank movement</button>`}
      <button class="btn-s" onclick="closeGenericModal()">Close</button>`;
    document.getElementById('generic-modal').classList.remove('hidden');
    return;
  }
  if(tx) {
    document.getElementById('generic-modal-title').textContent = 'Bank transaction details';
    document.getElementById('generic-modal-body').innerHTML = `<div class="settlement-detail-card"><div class="settlement-detail-heading">${esc(tx.description || bankKindLabel(tx))}</div><div class="settlement-detail-muted">${esc(fmtDate(tx.date))} · ${esc(bankAccount(tx.accountId)?.name || 'Bank account')} · ${esc(bankCategoryLabel(tx))}</div><div style="font-weight:700;margin-top:8px">${bankTransactionEffect(tx) < 0 ? 'Money out' : 'Money in'} ${fmtRs(Math.abs(bankTransactionEffect(tx)))}</div></div>${tx.reconciled ? '<div class="settlement-detail-muted">This row is reconciled and cannot be changed.</div>' : `<button class="btn-s" onclick="bankOpenTransactionEdit(${jsq(tx.id)})">Edit transaction</button><button class="btn-s u-danger"  onclick="bankDeleteTransaction(${jsq(tx.id)})">Delete transaction</button>`}<button class="btn-s" onclick="closeGenericModal()">Close</button>`;
    document.getElementById('generic-modal').classList.remove('hidden');
    return;
  }
  bankOpenTransactionForm();
}

function bankOpenTransactionEdit(transactionId) {
  if(!bankCanViewPrivateFinance()) return;
  const tx = bankTransaction(transactionId);
  if(!tx || (tx.linkType && tx.linkType !== 'personalExpense') || tx.transferId || tx.kind === 'opening') return;
  if(tx.reconciled) { toast('A reconciled bank transaction cannot be edited.'); return; }
  bankOpenTransactionForm(tx);
}

function bankOpenTransactionForm(existing) {
  if(!bankCanViewPrivateFinance()) return;
  bankEnsure();
  if(!(S.bankAccounts || []).length) { toast('Add a bank account before recording transactions'); return; }
  const tx = existing || null;
  const root = document.getElementById('bank-statement-root');
  const currentAccount = String(root?.dataset.accountId || S.bankAccounts[0].id);
  const kind = tx?.kind || 'expense';
  const direction = ['income','transfer-in'].includes(kind) ? 'in' : 'out';
  const accounts = S.bankAccounts.map(a => `<option value="${esc(a.id)}" ${String(a.id) === String(tx?.accountId || currentAccount) ? 'selected' : ''}>${esc(a.name)}</option>`).join('');
  const canEditKind = !tx;
  document.getElementById('generic-modal-title').textContent = tx ? 'Edit bank transaction' : 'Record bank transaction';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="fg"><label class="fl">Bank account</label><select class="fsel" id="bank-tx-account">${accounts}</select></div>
    ${canEditKind ? `<div class="fg"><label class="fl">Transaction type</label><select class="fsel" id="bank-tx-kind" onchange="bankRefreshTransactionForm()"><option value="expense">Payment from bank</option><option value="income">Deposit to bank</option><option value="transfer">Transfer between my accounts</option></select></div>` : `<div class="settlement-detail-muted">${esc(bankKindLabel(tx))}</div>`}
    <div class="fg"><label class="fl">Date</label><input class="fi" type="date" id="bank-tx-date" value="${esc(tx?.date || todayStr())}" oninput="bankRefreshDuplicateHint()"></div>
    <div class="fg" id="bank-tx-amount-wrap"><label class="fl">Amount</label><input class="fi" type="number" min="0.01" step="0.01" id="bank-tx-amount" value="${tx ? esc(tx.amount) : ''}" oninput="bankRefreshDuplicateHint()"></div>
    <div class="fg"><label class="fl">Description / reference</label><input class="fi" id="bank-tx-description" value="${esc(tx?.description || '')}" placeholder="Cheque no., transfer reference, payee"></div>
    <div id="bank-tx-classification"></div>
    <div id="bank-tx-error" class="settlement-detail-muted u-danger" ></div>
    <button class="btn-p" id="bank-tx-save" onclick="bankSaveTransaction(${jsq(tx?.id || '')})">Save transaction</button><button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
  if(tx) bankRenderEditClassification(tx);
  else bankRefreshTransactionForm();
}

function bankRenderEditClassification(tx) {
  const box = document.getElementById('bank-tx-classification');
  if(!box) return;
  box.innerHTML = tx.kind === 'personal'
    ? bankPersonalExpenseFields(tx)
    : tx.kind === 'income'
      ? `<div class="fg"><label class="fl">Deposit category</label><select class="fsel" id="bank-tx-category"><option value="other" ${tx.category==='other'?'selected':''}>Other deposit</option></select></div>`
      : `<div class="fg"><label class="fl">Payment category</label><select class="fsel" id="bank-tx-category"><option value="other">Other payment</option></select></div>`;
}

function bankRefreshTransactionForm() {
  const kind = document.getElementById('bank-tx-kind')?.value || 'expense';
  const box = document.getElementById('bank-tx-classification');
  if(!box) return;
  if(kind === 'transfer') {
    box.innerHTML = `<div class="fg"><label class="fl">Transfer to</label><select class="fsel" id="bank-tx-destination"><option value="">Choose account</option>${(S.bankAccounts || []).map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select></div>
      <div class="settlement-detail-muted">This creates matching outgoing and incoming statement rows. The transfer does not affect farm profit.</div>`;
    return;
  }
  if(kind === 'expense') {
    box.innerHTML = `<div class="fg"><label class="fl">Payment type</label><select class="fsel" id="bank-tx-category" onchange="bankRefreshTransactionLink()"><option value="farm">Farm expense</option><option value="partner">Farm partner payment</option><option value="khata">Khata party payment</option><option value="stock">Item purchase into store</option><option value="personal">Personal expense</option></select></div><div id="bank-tx-link-fields"></div>`;
    bankRefreshTransactionLink();
  } else {
    box.innerHTML = `<div class="fg"><label class="fl">Deposit type</label><select class="fsel" id="bank-tx-category" onchange="bankRefreshTransactionLink()"><option value="farm">Farm income / sale</option><option value="partner">Farm partner receipt</option><option value="khata">Khata party receipt</option><option value="other">Other deposit</option></select></div><div id="bank-tx-link-fields"></div>`;
    bankRefreshTransactionLink();
  }
}

function bankRefreshTransactionLink() {
  const kind = document.getElementById('bank-tx-kind')?.value || 'expense';
  const category = document.getElementById('bank-tx-category')?.value || '';
  const box = document.getElementById('bank-tx-link-fields');
  if(!box) return;
  const amountWrap = document.getElementById('bank-tx-amount-wrap');
  const saveButton = document.getElementById('bank-tx-save');
  if(amountWrap) amountWrap.style.display = category === 'stock' ? 'none' : '';
  if(saveButton) {
    saveButton.textContent = category === 'stock' ? 'Enter item purchase' : 'Save transaction';
    saveButton.onclick = category === 'stock' ? bankOpenInputPurchase : () => bankSaveTransaction('');
  }
  if(category === 'personal') {
    box.innerHTML = bankPersonalExpenseFields(null);
    return;
  }
  if(category === 'other') { box.innerHTML = ''; return; }
  if(category === 'stock') {
    box.innerHTML = '<div class="settlement-detail-muted">Enter the item, quantity, supplier and bill in the stock purchase form. The bank payment and stock receipt are linked; crop expense is recorded later when the item is used.</div>';
    return;
  }
  if(category === 'partner') {
    bankRenderPartnerTransactionFields(kind, box);
    return;
  }
  const targetKind = category === 'farm' ? 'activity' : 'khata';
  const direction = kind === 'income' ? 'in' : 'out';
  const existing = targetKind === 'activity' ? bankEligibleActivities(kind) : bankEligibleKhataEntries(kind);
  const selector = bankExistingSelector(existing, targetKind === 'activity' ? 'farm ledger transaction' : 'Khata entry');
  if(targetKind === 'khata') {
    const parties = (S.khataParties || []).filter(p => !p.archived);
    box.innerHTML = `${selector}<div id="bank-tx-new-link"><div class="fg"><label class="fl">${direction === 'out' ? 'Post payment to Khata party' : 'Post receipt to Khata party'}</label><select class="fsel" id="bank-tx-khata-party" onchange="bankRefreshDuplicateHint()"><option value="">Choose party ledger</option>${parties.map(p => `<option value="${esc(p.id)}">${esc(p.name)} · ${esc(p.type || 'Party')}</option>`).join('')}</select></div><div class="settlement-detail-muted">Saving creates a matching money entry in this party’s Khata ledger and links it to this bank movement.</div></div><div id="bank-tx-dup-hint" class="settlement-detail-muted u-danger" ></div>`;
    const khataSelect = document.getElementById('bank-tx-existing');
    if(khataSelect) khataSelect.onchange = bankOnExistingChosen;
    bankRefreshDuplicateHint();
    return;
  }
  // A new farm payment or sale deposit is recorded through the normal Add Activity sheet, not a cut-down copy of it.
  box.innerHTML = `${selector}<div id="bank-tx-new-farm" class="settlement-detail-muted">${kind === 'income'
    ? 'Continue to Add Activity to record the sale this deposit was for. Choose the crop or field, the buyer and the revenue share there. The bank deposit is linked to the sale automatically.'
    : 'Continue to Add Activity to record what this payment was for: an expense (spray, fertilizer, labour, other) or a stock purchase (seed, fertilizer, spray). The bank payment is linked to it automatically.'}</div>`;
  const existingSelect = document.getElementById('bank-tx-existing');
  if(existingSelect) existingSelect.onchange = bankSyncFarmExpenseButton;
  bankSyncFarmExpenseButton();
}

function bankSyncFarmExpenseButton() {
  const saveButton = document.getElementById('bank-tx-save');
  const note = document.getElementById('bank-tx-new-farm');
  if(!saveButton) return;
  const linkExisting = !!document.getElementById('bank-tx-existing')?.value;
  if(note) note.style.display = linkExisting ? 'none' : '';
  saveButton.textContent = linkExisting ? 'Save transaction' : 'Continue to Add Activity';
  saveButton.onclick = linkExisting ? () => bankSaveTransaction('') : bankOpenAddActivity;
}

function bankOpenAddActivity() {
  const accountId = document.getElementById('bank-tx-account')?.value || '';
  const amount = bankMoney(Number(document.getElementById('bank-tx-amount')?.value) || 0);
  const date = document.getElementById('bank-tx-date')?.value || '';
  const description = document.getElementById('bank-tx-description')?.value.trim() || '';
  const error = document.getElementById('bank-tx-error');
  const fail = message => { if(error) error.textContent = message; else toast(message); };
  if(!bankAccount(accountId)) return fail('Choose a bank account.');
  if(!(amount > 0) || !date) return fail('Enter the payment amount and date first.');
  const beforeOpening = bankBeforeOpeningError(accountId, date);
  if(beforeOpening) return fail(beforeOpening);
  if(typeof openAddActivity !== 'function') return fail('The Add Activity form is unavailable.');
  closeGenericModal();
  const incoming = (document.getElementById('bank-tx-kind')?.value || 'expense') === 'income';
  // Expense: Add Activity opens on its tiles. Deposit: it opens straight on the real Sale form.
  openAddActivity(incoming ? 'Sale' : '', {bankContext:{accountId, date, description, amount, expectedAmount:amount, expectedDate:date, ...(incoming ? {direction:'in'} : {})}});
}

const BANK_PAYABLE_ACTIVITY_TYPES = ['Spray','Fertilizer','Seed','Expense','Labor (Shared)'];

function bankValidateActivityContext(context, activity) {
  if(!context || !bankAccount(context.accountId)) return {ok:false,error:'Choose a valid bank account for this payment.'};
  const incoming = context.direction === 'in';
  const amount = bankMoney(Number(activity?.amount) || 0);
  if(incoming) {
    if(!activity || !(amount > 0) || !afmIsMoneyActivity(activity) || activity.type !== 'Sale') {
      return {ok:false,error:'Only a sale can be linked to a bank deposit.'};
    }
    if(activity.paidBy === 'partner' || (activity.payerContributions || []).some(row => row.type === 'partner' && Number(row.amount) > 0)) {
      return {ok:false,error:'A bank deposit is money you received. If the partner received the sale money, record it in the ledger instead.'};
    }
    if(context.expectedAmount != null && amount !== bankMoney(context.expectedAmount)) {
      return {ok:false,error:`This sale is ${fmtRs(amount)} but the bank deposit is ${fmtRs(context.expectedAmount)}. Make the two amounts match.`};
    }
    if(context.expectedDate && String(activity.date || '') !== String(context.expectedDate)) {
      return {ok:false,error:`Use the bank deposit date (${fmtDate(context.expectedDate)}) for this sale.`};
    }
    return {ok:true};
  }
  if(!activity || !(amount > 0) || !afmIsMoneyActivity(activity) || !BANK_PAYABLE_ACTIVITY_TYPES.includes(activity.type)) {
    return {ok:false,error:'Only a paid farm expense or stock purchase can be linked to a bank payment.'};
  }
  if(activity.paidBy === 'partner' || (activity.payerContributions || []).some(row => row.type === 'partner' && Number(row.amount) > 0)) {
    return {ok:false,error:'A bank payment is paid by the owner. Record partner-paid costs in the ledger instead.'};
  }
  if(activity.inventoryUse) return {ok:false,error:'Stock already in the store was paid for earlier, so it cannot be linked to a new bank payment.'};
  if(context.expectedAmount != null && amount !== bankMoney(context.expectedAmount)) {
    return {ok:false,error:`This bill is ${fmtRs(amount)} but the bank payment is ${fmtRs(context.expectedAmount)}. Make the two amounts match.`};
  }
  if(context.expectedDate && String(activity.date || '') !== String(context.expectedDate)) {
    return {ok:false,error:`Use the bank payment date (${fmtDate(context.expectedDate)}) for this activity.`};
  }
  return {ok:true};
}

function bankCreateActivityTransaction(activity, context) {
  bankEnsure();
  const validation = bankValidateActivityContext(context, activity);
  if(!validation.ok) return validation;
  const now = new Date().toISOString();
  const next = Object.assign(bankTransactionBase({}), {
    id:uid(), accountId:context.accountId, date:activity.date, amount:bankMoney(activity.amount),
    description:context.description || (context.direction === 'in' ? 'Sale deposit' : `${activity.itemName || activity.type} payment`),
    kind:context.direction === 'in' ? 'income' : 'expense', category:'farm', linkType:'activity', linkId:activity.id, linkMode:'created',
    reconciled:false, createdAt:now, updatedAt:now,
  });
  S.bankTransactions.push(next);
  activity.bankTransactionId = next.id; activity.bankAccountId = context.accountId;
  activity.source = 'bankStatement'; activity.sourceId = next.id;
  bankInvalidateReconciliations(context.accountId, activity.date);
  if(typeof recordAuditTrail === 'function') recordAuditTrail('bankTransaction', next.id, 'create', null, next);
  return {ok:true,transaction:next};
}

function bankRenderPartnerTransactionFields(kind, box) {
  const selectedId = document.getElementById('bank-tx-partner')?.value || '';
  const keepExisting = document.getElementById('bank-tx-existing')?.value || '';
  const selector = bankExistingSelector(bankEligibleSettlements(kind), 'partner settlement');
  const options = (S.partners || []).map(p => `<option value="${esc(p.id)}" ${String(p.id) === String(selectedId) ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
  const heading = kind === 'income' ? 'Partner paying into bank' : 'Partner receiving payment';
  const explanation = kind === 'income'
    ? 'The deposit is recorded in the bank and as a partner settlement, reducing the partner’s balance.'
    : 'The bank payment is recorded in the partner settlement account. Leave it unallocated or choose open items to apply it now.';
  box.innerHTML = `${selector}<div id="bank-tx-new-link"><div class="fg"><label class="fl">${heading}</label><select class="fsel" id="bank-tx-partner" onchange="bankRenderPartnerTransactionFields(${jsq(kind)},document.getElementById('bank-tx-link-fields'))"><option value="">Choose farm partner</option>${options}</select></div>
    <div class="settlement-detail-muted">${explanation}</div>
    ${kind === 'expense' ? `<label class="kh-chk u-mt-8" ><input type="checkbox" id="bank-tx-allocate-partner" onchange="bankRenderPartnerAllocationChoices()">Apply to selected open settlement items now</label><div id="bank-tx-partner-items"></div>` : ''}</div><div id="bank-tx-dup-hint" class="settlement-detail-muted u-danger" ></div>`;
  const existingSelect = document.getElementById('bank-tx-existing');
  if(existingSelect) {
    existingSelect.value = keepExisting;
    existingSelect.onchange = bankOnExistingChosen;
    const wrap = document.getElementById('bank-tx-new-link');
    if(wrap) wrap.style.display = keepExisting ? 'none' : '';
  }
  bankRefreshDuplicateHint();
  if(kind === 'expense' && document.getElementById('bank-tx-allocate-partner')?.checked) bankRenderPartnerAllocationChoices();
}

function bankRenderPartnerAllocationChoices() {
  const host = document.getElementById('bank-tx-partner-items');
  if(!host) return;
  const partnerId = document.getElementById('bank-tx-partner')?.value || '';
  if(!document.getElementById('bank-tx-allocate-partner')?.checked) { host.innerHTML = ''; return; }
  if(!partnerId) { host.innerHTML = '<div class="settlement-detail-muted">Choose a partner first.</div>'; return; }
  const items = typeof afmSettlementItemsForPartner === 'function'
    ? afmSettlementItemsForPartner(partnerId).filter(item => item.settlementFrom === 'owner' && item.remainingAmount > 0.005)
    : [];
  host.innerHTML = items.length ? `<div class="bank-settlement-choices">${items.map(item => {
    const key = item.activityId ? `activity:${item.activityId}` : `adjustment:${item.adjustmentId}`;
    const label = `${fmtDate(item.date)} · ${item.type || 'Balance correction'} · ${item.crop || (item.fields || []).join(', ') || 'Farm'} · ${fmtRs(item.remainingAmount)}`;
    return `<label class="kh-chk"><input type="checkbox" class="bank-settlement-item" value="${esc(key)}"> ${esc(label)}</label>`;
  }).join('')}</div><div class="settlement-detail-muted">Selected items are applied oldest first. Any remainder stays unallocated and can be assigned later in Partner Settlement.</div>`
    : '<div class="settlement-detail-muted">This partner has no open items that you owe. The payment will remain unallocated.</div>';
}

function bankOpenInputPurchase() {
  const accountId = document.getElementById('bank-tx-account')?.value || '';
  if(!bankAccount(accountId)) { toast('Choose a bank account first.'); return; }
  if(typeof INPUT_PURCHASES === 'undefined' || typeof INPUT_PURCHASES.openModal !== 'function') {
    toast('The stock purchase form is unavailable.');
    return;
  }
  INPUT_PURCHASES.openModal({destination:'store', type:'All inputs', bankContext:{
    accountId,
    date:document.getElementById('bank-tx-date')?.value || todayStr(),
    description:document.getElementById('bank-tx-description')?.value.trim() || '',
    suggestedTotal:document.getElementById('bank-tx-amount')?.value || '',
  }});
}

function bankValidateInputPurchaseContext(context, purchase) {
  if(!context || !bankAccount(context.accountId)) return {ok:false,error:'Choose a valid bank account for this stock purchase.'};
  if(!(Number(purchase?.total) > 0) || purchase?.status !== 'complete') return {ok:false,error:'Enter a complete item purchase with a known bill total before recording the bank payment.'};
  if(context.expectedAmount != null && bankMoney(purchase.total) !== bankMoney(context.expectedAmount)) {
    return {ok:false,error:`This purchase is ${fmtRs(purchase.total)} but the bank payment is ${fmtRs(context.expectedAmount)}. Make the two amounts match.`};
  }
  if(context.expectedDate && String(purchase.date || '') !== String(context.expectedDate)) {
    return {ok:false,error:`Use the bank payment date (${fmtDate(context.expectedDate)}) for this purchase.`};
  }
  if(Math.abs(bankMoney(Number(purchase.ownerPaidAmount) + Number(purchase.ownerCreditAmount)) - bankMoney(purchase.total)) > 0.005 || Number(purchase.ownerCreditAmount) > 0) {
    return {ok:false,error:'A bank-paid stock purchase must be fully paid from the selected bank account.'};
  }
  return {ok:true};
}

function bankCreateInputPurchaseTransaction(purchase, context) {
  bankEnsure();
  const validation = bankValidateInputPurchaseContext(context, purchase);
  if(!validation.ok) return validation;
  const tx = purchase.bankTransactionId ? bankTransaction(purchase.bankTransactionId) : null;
  if(purchase.bankTransactionId && !tx) return {ok:false,error:'The linked bank transaction for this purchase is missing.'};
  if(tx && (tx.linkType !== 'inputPurchase' || String(tx.linkId) !== String(purchase.id))) {
    return {ok:false,error:'This stock purchase is linked to a bank row that cannot be changed.'};
  }
  if(tx?.reconciled && (bankMoney(purchase.total) !== bankMoney(tx.amount) || String(purchase.date || '') !== String(tx.date || '')
    || String(context.accountId || '') !== String(tx.accountId || ''))) {
    return {ok:false,error:'This stock purchase is linked to a reconciled bank row and cannot be changed.'};
  }
  const before = tx ? JSON.parse(JSON.stringify(tx)) : null;
  const relatedKhataEntryId = (purchase.khataEntryIds || []).find(id => {
    const entry = (S.khataEntries || []).find(row => String(row.id) === String(id));
    return entry && entry.mode === 'money' && Number(entry.sign) > 0;
  }) || '';
  const khata = (S.khataEntries || []).find(entry => String(entry.id) === String(relatedKhataEntryId));
  if(khata?.bankTransactionId && String(khata.bankTransactionId) !== String(tx?.id || '')) {
    return {ok:false,error:'The supplier Khata payment is already linked to a different bank transaction.'};
  }
  const previousKhataEntry = tx && (S.khataEntries || []).find(entry => String(entry.bankTransactionId || '') === String(tx.id));
  if(previousKhataEntry && String(previousKhataEntry.id) !== String(relatedKhataEntryId)) {
    previousKhataEntry.method = tx.priorKhataMethod || '';
    delete previousKhataEntry.bankTransactionId; delete previousKhataEntry.bankAccountId;
  }
  const priorKhataMethod = String(tx?.relatedKhataEntryId || '') === String(relatedKhataEntryId)
    ? tx?.priorKhataMethod || '' : khata?.method || '';
  const changed = !tx || bankMoney(tx.amount) !== bankMoney(purchase.total) || String(tx.date || '') !== String(purchase.date || '') || String(tx.accountId || '') !== String(context.accountId || '');
  const next = Object.assign(tx || bankTransactionBase({}), {
    id:tx?.id || uid(), accountId:context.accountId, date:purchase.date,
    amount:bankMoney(purchase.total), description:context.description || `${purchase.itemName} purchase`,
    kind:'expense', category:'stock', linkType:'inputPurchase', linkId:purchase.id,
    linkMode:'created', reconciled:!!tx?.reconciled, updatedAt:new Date().toISOString(), relatedKhataEntryId, priorKhataMethod,
  });
  if(tx) Object.assign(tx,next);
  else { next.createdAt = new Date().toISOString(); S.bankTransactions.push(next); }
  purchase.bankTransactionId = next.id;
  purchase.bankAccountId = context.accountId;
  if(khata) { khata.method = 'Bank transfer'; khata.bankTransactionId = next.id; khata.bankAccountId = context.accountId; }
  if(changed) {
    if(before) bankInvalidateReconciliations(before.accountId,before.date);
    bankInvalidateReconciliations(context.accountId,purchase.date);
  }
  if((!before || changed) && typeof recordAuditTrail === 'function') recordAuditTrail('bankTransaction',next.id,before?'edit':'create',before,next);
  return {ok:true,transaction:next};
}

function bankValidateLinkedInputPurchase(purchase, normalized) {
  const tx = bankTransaction(purchase?.bankTransactionId);
  if(!tx || tx.linkType !== 'inputPurchase' || String(tx.linkId) !== String(purchase.id)) return {ok:false,error:'The linked bank transaction for this purchase is missing or inconsistent.'};
  const amount = bankMoney(tx.ownerAmountOnly ? normalized?.ownerPaidAmount : normalized?.total);
  if(tx.reconciled && (amount !== bankMoney(tx.amount) || String(normalized.date || '') !== String(tx.date || ''))) {
    return {ok:false,error:'This stock purchase is linked to a reconciled bank row. Unreconcile it before changing the amount or date.'};
  }
  return {ok:true};
}

function bankSyncLinkedInputPurchase(purchase) {
  const tx = bankTransaction(purchase?.bankTransactionId);
  if(tx?.ownerAmountOnly) {
    return bankApplyOwnerMovement(purchase,{
      linkType:'inputPurchase',
      accountId:purchase?.bankAccountId || tx.accountId,
      amount:Number(purchase?.ownerPaidAmount)||0,
      date:purchase?.date || tx.date,
      description:`${purchase?.itemName || 'Input'} purchase`,
      direction:'out',
    }).ok;
  }
  const context = {accountId:purchase?.bankAccountId || tx?.accountId, date:purchase?.date, description:tx?.description || ''};
  return bankCreateInputPurchaseTransaction(purchase,context).ok;
}

function bankDetachLinkedInputPurchase(purchaseId) {
  const purchase = (S.inputPurchases || []).find(row => String(row.id) === String(purchaseId));
  const tx = purchase?.bankTransactionId
    ? bankTransaction(purchase.bankTransactionId)
    : (S.bankTransactions || []).find(row => row.linkType === 'inputPurchase' && String(row.linkId) === String(purchaseId));
  if(!tx) return;
  if(tx.linkType === 'inputPurchase' && String(tx.linkId) === String(purchaseId)) {
    tx.category = 'other'; tx.linkType = ''; tx.linkId = ''; tx.linkMode = ''; delete tx.relatedKhataEntryId;
  }
  const entry = tx && (S.khataEntries || []).find(row => String(row.bankTransactionId || '') === String(tx.id));
  if(entry) { entry.method = tx.priorKhataMethod || ''; delete entry.bankTransactionId; delete entry.bankAccountId; }
  if(tx) delete tx.priorKhataMethod;
  if(purchase) { delete purchase.bankTransactionId; delete purchase.bankAccountId; }
}

function bankExistingSelector(rows, noun) {
  if(!rows.length) return '';
  return `<div class="fg"><label class="fl">Link to an existing ${esc(noun)} (optional)</label><select class="fsel" id="bank-tx-existing"><option value="">Create a new linked entry</option>${rows.map(row => `<option value="${esc(row.id)}">${esc(row.label)}</option>`).join('')}</select><div class="settlement-detail-muted">Linking adds this bank movement to the existing record. Nothing new is created.</div></div>`;
}

// Khata money entries that can still be matched to a bank movement. Money out = sign +1, money in = sign -1.
// Adjustments, write-offs and waivers are not money movements, so they are never offered.
function bankEligibleKhataEntries(kind) {
  const sign = kind === 'income' ? -1 : 1;
  return (S.khataEntries || []).filter(entry => (entry.mode || 'money') === 'money' && !entry.writeoff
      && Number(entry.sign) === sign && Number(entry.amount) > 0 && !entry.bankTransactionId)
    .map(entry => {
      const party = (S.khataParties || []).find(p => String(p.id) === String(entry.partyId));
      return {id:entry.id, partyId:entry.partyId, amount:bankMoney(Number(entry.amount) || 0), date:entry.date || '',
        label:`${fmtDate(entry.date)} · ${party ? party.name : 'Khata party'} · ${fmtRs(entry.amount)}${entry.note ? ' · ' + entry.note : ''}`};
    })
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

// Partner settlements that can still be matched to a bank movement. Grain transfers have no PKR value and are skipped.
function bankEligibleSettlements(kind) {
  const from = kind === 'income' ? 'partner' : 'owner';
  return (S.settlements || []).filter(row => row.from === from && !row.harvestTransfer
      && Number(row.amount) > 0 && !row.bankTransactionId)
    .map(row => {
      const partner = (S.partners || []).find(p => String(p.id) === String(row.partnerId));
      return {id:row.id, partnerId:row.partnerId, amount:bankMoney(Number(row.amount) || 0), date:row.date || '',
        label:`${fmtDate(row.date)} · ${partner ? partner.name : 'Partner'} · ${fmtRs(row.amount)}${row.note ? ' · ' + row.note : ''}`};
    })
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

function bankExistingRows(kind, category) {
  return category === 'khata' ? bankEligibleKhataEntries(kind) : category === 'partner' ? bankEligibleSettlements(kind) : [];
}

// The opening balance already contains everything that happened up to its date, so linking an older payment
// to the same account would subtract it a second time.
function bankOpeningDate(accountId) {
  const dates = (S.bankTransactions || []).filter(tx => tx.kind === 'opening' && String(tx.accountId) === String(accountId)).map(tx => String(tx.date || ''));
  return dates.length ? dates.sort()[0] : '';
}

function bankBeforeOpeningError(accountId, date) {
  const opening = bankOpeningDate(accountId);
  return opening && String(date) < opening
    ? `This account's opening balance is dated ${fmtDate(opening)} and already includes earlier payments. Choose a different account or date.`
    : '';
}

function bankDayDiff(a, b) {
  const da = Date.parse(`${a}T00:00:00Z`), db = Date.parse(`${b}T00:00:00Z`);
  return Number.isFinite(da) && Number.isFinite(db) ? Math.abs(da - db) / 86400000 : Infinity;
}

// Unlinked records with the same amount, within one day, and (when a party is chosen) the same party.
function bankDuplicateCandidates(kind, category, values) {
  const amount = bankMoney(Number(values.amount) || 0);
  if(!(amount > 0) || !values.date) return [];
  const partyId = category === 'khata' ? values.partyId : values.partnerId;
  return bankExistingRows(kind, category).filter(row => Math.abs(row.amount - amount) < 0.005
    && bankDayDiff(row.date, values.date) <= 1
    && (!partyId || String(row.partyId) === String(partyId)));
}

function bankFormDuplicateValues() {
  return {amount:Number(document.getElementById('bank-tx-amount')?.value) || 0,
    date:document.getElementById('bank-tx-date')?.value || '',
    partyId:document.getElementById('bank-tx-khata-party')?.value || '',
    partnerId:document.getElementById('bank-tx-partner')?.value || ''};
}

function bankRefreshDuplicateHint() {
  const hint = document.getElementById('bank-tx-dup-hint');
  if(!hint) return;
  const kind = document.getElementById('bank-tx-kind')?.value || 'expense';
  const category = document.getElementById('bank-tx-category')?.value || '';
  const chosen = document.getElementById('bank-tx-existing')?.value || '';
  const found = chosen ? [] : bankDuplicateCandidates(kind, category, bankFormDuplicateValues());
  hint.textContent = found.length
    ? `⚠ This already looks recorded: ${found.map(row => row.label).join('; ')}. Choose it in the list above to link it instead of creating a second entry.`
    : '';
}

// Choosing an existing record fills in its amount and date, hides the "create new" fields and checks for duplicates.
function bankOnExistingChosen() {
  const select = document.getElementById('bank-tx-existing');
  if(!select) return;
  const kind = document.getElementById('bank-tx-kind')?.value || 'expense';
  const category = document.getElementById('bank-tx-category')?.value || '';
  const row = select.value ? bankExistingRows(kind, category).find(item => String(item.id) === String(select.value)) : null;
  const wrap = document.getElementById('bank-tx-new-link');
  if(wrap) wrap.style.display = select.value ? 'none' : '';
  if(row) {
    const amountInput = document.getElementById('bank-tx-amount'), dateInput = document.getElementById('bank-tx-date');
    if(amountInput) amountInput.value = row.amount;
    if(dateInput && row.date) dateInput.value = row.date;
  }
  bankRefreshDuplicateHint();
}

function bankEligibleActivities(kind) {
  const expectedType = kind === 'income' ? 'Sale' : '';
  return (S.activities || []).filter(activity => afmIsMoneyActivity(activity)
    && (expectedType ? activity.type === expectedType : activity.type !== 'Sale')
    && activity.paidBy !== 'partner'
    && !(activity.payerContributions || []).some(row => row.type === 'partner' && Number(row.amount) > 0)
    && !activity.bankTransactionId)
    .map(activity => ({id:activity.id, label:`${fmtDate(activity.date)} · ${activity.type} · ${activity.crop || (activity.fields || []).join(', ') || 'Farm'} · ${fmtRs(activity.amount)}`, amount:Number(activity.amount)||0}));
}

function bankSaveTransaction(transactionId) {
  if(!bankCanViewPrivateFinance()) return;
  bankEnsure();
  const amount = bankMoney(Number(document.getElementById('bank-tx-amount')?.value) || 0);
  const date = document.getElementById('bank-tx-date')?.value || '';
  const description = document.getElementById('bank-tx-description')?.value.trim() || '';
  const error = document.getElementById('bank-tx-error');
  const fail = message => { if(error) error.textContent = message; else toast(message); };
  if(document.getElementById('bank-tx-category')?.value === 'personal'
    && typeof personalExpenseUpsertFromBank !== 'function') return fail('Personal Expenses is unavailable in this app build.');
  if(!(amount > 0) || !date) return fail('Enter a valid amount and date.');
  const kind = document.getElementById('bank-tx-kind')?.value || (transactionId ? bankTransaction(transactionId)?.kind : 'expense');
  const accountId = document.getElementById('bank-tx-account')?.value || '';
  if(!bankAccount(accountId)) return fail('Choose a bank account.');
  if(kind === 'transfer') {
    const destinationId = document.getElementById('bank-tx-destination')?.value || '';
    if(!bankAccount(destinationId) || String(destinationId) === String(accountId)) return fail('Choose a different destination account.');
    const transferId = uid(), now = new Date().toISOString();
    const from = bankTransactionBase({accountId, date, amount, description:description || 'Transfer between own accounts'});
    const to = bankTransactionBase({accountId:destinationId, date, amount, description:description || `Transfer from ${bankAccount(accountId).name}`});
    S.bankTransactions.push({...from, id:uid(), kind:'transfer-out', category:'transfer', transferId, destinationAccountId:destinationId, createdAt:now},
      {...to, id:uid(), kind:'transfer-in', category:'transfer', transferId, sourceAccountId:accountId, createdAt:now});
    bankInvalidateReconciliations(accountId, date);
    bankInvalidateReconciliations(destinationId, date);
    if(typeof recordAuditTrail === 'function') recordAuditTrail('bankTransfer', transferId, 'create', null, {from:accountId,to:destinationId,amount,date});
    save(); closeGenericModal(); bankSelectAccount(accountId); return;
  }
  const tx = transactionId ? bankTransaction(transactionId) : null;
  if(transactionId && !tx) return fail('Bank transaction not found.');
  if(tx && tx.reconciled) return fail('A reconciled bank transaction cannot be edited.');
  if(!tx || String(tx.accountId) !== String(accountId) || String(tx.date || '') !== String(date)) {
    const beforeOpening = bankBeforeOpeningError(accountId, date);
    if(beforeOpening) return fail(beforeOpening);
  }
  const category = document.getElementById('bank-tx-category')?.value || (tx && tx.category) || '';
  const direction = kind === 'income' ? 'in' : 'out';
  let linkType = '', linkId = '', linkMode = '', type = kind;
  if(category === 'stock') return fail('Continue through the stock purchase form to record the item and bank payment together.');
  if(kind === 'expense' || kind === 'personal') {
    if(!['farm','partner','khata','personal','other'].includes(category)) return fail('Choose a payment category.');
    type = category === 'personal' ? 'personal' : 'expense';
  } else if(kind === 'income') {
    if(!['farm','partner','khata','other'].includes(category)) return fail('Choose a deposit category.');
    type = 'income';
  } else if(!tx) return fail('Unsupported bank transaction type.');
  const existingId = document.getElementById('bank-tx-existing')?.value || '';
  if(!tx && (kind === 'expense' || kind === 'income') && category === 'farm' && !existingId) return bankOpenAddActivity();
  if(category === 'farm' && existingId) {
    const linked = bankEligibleActivities(kind).find(row => String(row.id) === String(existingId));
    if(!linked) return fail('That farm ledger entry is already linked or no longer available.');
    if(Math.abs(linked.amount - amount) > 0.005) return fail(`Enter the exact ledger amount (${fmtRs(linked.amount)}) to link this transaction.`);
    const beforeOpening = bankBeforeOpeningError(accountId, date);
    if(beforeOpening) return fail(beforeOpening);
    linkType = 'activity'; linkId = existingId; linkMode = 'existing';
  } else if(category === 'khata' && existingId) {
    const linked = bankEligibleKhataEntries(kind).find(row => String(row.id) === String(existingId));
    if(!linked) return fail('That Khata entry is already linked, is not a money entry in this direction, or no longer exists.');
    if(Math.abs(linked.amount - amount) > 0.005) return fail(`Enter the exact Khata amount (${fmtRs(linked.amount)}) to link this transaction.`);
    if(linked.date && bankDayDiff(linked.date, date) > 1) return fail(`The Khata entry is dated ${fmtDate(linked.date)}. Use a date within one day to link it.`);
    if(bankOpeningDate(accountId) && String(date) < bankOpeningDate(accountId)) return fail(`This account's opening balance is dated ${fmtDate(bankOpeningDate(accountId))} and already includes earlier payments. Link it to a different account or leave it unlinked.`);
    linkType = 'khata'; linkId = existingId; linkMode = 'existing';
  } else if(category === 'khata') {
    const partyId = document.getElementById('bank-tx-khata-party')?.value || '';
    if(!partyId || !(S.khataParties || []).some(p => String(p.id) === String(partyId) && !p.archived)) return fail('Choose a Khata party.');
    const similar = bankDuplicateCandidates(kind, 'khata', {amount, date, partyId});
    if(similar.length && !confirm(`This looks like it is already in Khata:\n\n${similar.map(row => row.label).join('\n')}\n\nCreating another entry would count it twice. Press Cancel and choose it from the "link to an existing" list instead, or OK to create a new entry anyway.`)) return;
    linkType = 'khata'; linkMode = 'created';
  } else if(category === 'partner' && existingId) {
    const linked = bankEligibleSettlements(kind).find(row => String(row.id) === String(existingId));
    if(!linked) return fail('That partner settlement is already linked, is in the other direction, or no longer exists.');
    if(Math.abs(linked.amount - amount) > 0.005) return fail(`Enter the exact settlement amount (${fmtRs(linked.amount)}) to link this transaction.`);
    if(linked.date && bankDayDiff(linked.date, date) > 1) return fail(`The settlement is dated ${fmtDate(linked.date)}. Use a date within one day to link it.`);
    if(bankOpeningDate(accountId) && String(date) < bankOpeningDate(accountId)) return fail(`This account's opening balance is dated ${fmtDate(bankOpeningDate(accountId))} and already includes earlier payments. Link it to a different account or leave it unlinked.`);
    linkType = 'settlement'; linkId = existingId; linkMode = 'existing';
  } else if(category === 'partner') {
    const partnerId = document.getElementById('bank-tx-partner')?.value || '';
    if(!partnerId || !(S.partners || []).some(p => String(p.id) === String(partnerId))) return fail('Choose a farm partner.');
    const similar = bankDuplicateCandidates(kind, 'partner', {amount, date, partnerId});
    if(similar.length && !confirm(`This looks like it is already recorded as a partner settlement:\n\n${similar.map(row => row.label).join('\n')}\n\nCreating another would count it twice. Press Cancel and choose it from the "link to an existing" list instead, or OK to create a new settlement anyway.`)) return;
    linkType = 'settlement'; linkMode = 'created';
  } else if(category === 'personal') {
    linkType = 'personalExpense'; linkId = tx?.linkId || ''; linkMode = 'created';
  }
  if(!tx && category === 'farm' && !linkType) return fail('A farm payment or sale is recorded through Add Activity.');

  const before = tx ? JSON.parse(JSON.stringify(tx)) : null;
  const next = Object.assign(tx || bankTransactionBase({}), {
    id:tx ? tx.id : uid(), accountId, date, amount, description:description || (type === 'personal' ? 'Personal expense' : type === 'income' ? 'Deposit' : 'Bank payment'),
    kind:type, category, linkType, linkId, linkMode,
    reconciled:!!(tx && tx.reconciled), updatedAt:new Date().toISOString(),
  });
  if(tx) Object.assign(tx, next);
  else { next.createdAt = new Date().toISOString(); S.bankTransactions.push(next); }
  if(before?.linkType === 'personalExpense' && category !== 'personal') {
    S.personalExpenses = (S.personalExpenses || []).filter(expense =>
      String(expense.bankTransactionId || '') !== String(before.id)
      && String(expense.id || '') !== String(before.linkId || ''));
  }
  if(category === 'personal') {
    const expense = personalExpenseUpsertFromBank(next, {
      date, amount, description:next.description,
      category:document.getElementById('bank-tx-personal-category')?.value || 'Other',
      tags:document.getElementById('bank-tx-personal-tags')?.value || ''
    });
    next.linkType = 'personalExpense'; next.linkId = expense.id; next.linkMode = 'created';
  }
  if(linkMode === 'created' && linkType === 'khata') {
    const partyId = document.getElementById('bank-tx-khata-party')?.value || '';
    const entry = {id:uid(), partyId, date, sign:direction === 'out' ? 1 : -1, mode:'money', amount,
      note:description || (direction === 'out' ? 'Paid from bank' : 'Received in bank'),
      ref:next.id, method:'Bank transfer', dueDate:'', attachments:[], bankTransactionId:next.id,
      createdAt:new Date().toISOString(), updatedAt:new Date().toISOString()};
    S.khataEntries.push(entry); next.linkId = entry.id;
    if(typeof recordAuditTrail === 'function') recordAuditTrail('khataEntry', entry.id, 'createFromBank', null, entry);
  } else if(linkMode === 'created' && linkType === 'settlement') {
    const partnerId = document.getElementById('bank-tx-partner')?.value || '';
    const from = direction === 'out' ? 'owner' : 'partner';
    const selected = direction === 'out' && document.getElementById('bank-tx-allocate-partner')?.checked
      ? [...document.querySelectorAll('.bank-settlement-item:checked')].map(input => input.value)
      : [];
    const candidates = typeof afmSettlementItemsForPartner === 'function'
      ? afmSettlementItemsForPartner(partnerId).filter(item => item.settlementFrom === from && item.remainingAmount > 0.005)
      : [];
    const selectedItems = candidates.filter(item => selected.includes(item.activityId ? `activity:${item.activityId}` : `adjustment:${item.adjustmentId}`));
    const planned = direction === 'out' && selectedItems.length && typeof afmPlanSettlementAllocations === 'function'
      ? afmPlanSettlementAllocations(partnerId, from, amount, '', S, selectedItems)
      : {allocations:[],unallocatedAmount:amount};
    const allocatedAmount = planned.allocations.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
    const settlement = {
      id:uid(), partnerId, from, amount, date, note:description || (direction === 'out' ? 'Paid from bank' : 'Received in bank'),
      method:'Bank transfer', allocations:planned.allocations, unallocatedAmount:0,
      balanceOffsetAmount:bankMoney(amount - allocatedAmount), balanceOffsetPartnerId:partnerId,
      bankTransactionId:next.id, bankAccountId:accountId, source:'bankStatement',
      createdAt:new Date().toISOString(), updatedAt:new Date().toISOString(),
    };
    if(!Array.isArray(S.settlements)) S.settlements = [];
    S.settlements.push(settlement);
    next.linkId = settlement.id; next.partnerId = partnerId;
    if(typeof recordAuditTrail === 'function') recordAuditTrail('settlements',settlement.id,'createFromBank',null,settlement);
  } else if(linkMode === 'existing' && linkType === 'activity') {
    const activity = (S.activities || []).find(a => String(a.id) === String(linkId));
    if(activity) { activity.bankTransactionId = next.id; activity.bankAccountId = accountId; }
  } else if(linkMode === 'existing' && linkType === 'khata') {
    const entry = (S.khataEntries || []).find(e => String(e.id) === String(linkId));
    if(entry) {
      next.priorKhataMethod = entry.method || '';
      entry.method = 'Bank transfer';
      entry.bankTransactionId = next.id;
      entry.bankAccountId = accountId;
      if(!description) next.description = (direction === 'out' ? 'Paid to ' : 'Received from ') + ((S.khataParties || []).find(p => String(p.id) === String(entry.partyId))?.name || 'Khata party');
    }
  } else if(linkMode === 'existing' && linkType === 'settlement') {
    const settlement = (S.settlements || []).find(row => String(row.id) === String(linkId));
    if(settlement) {
      settlement.bankTransactionId = next.id;
      settlement.bankAccountId = accountId;
      next.partnerId = settlement.partnerId;
      if(!description) next.description = (direction === 'out' ? 'Paid to ' : 'Received from ') + ((S.partners || []).find(p => String(p.id) === String(settlement.partnerId))?.name || 'partner');
    }
  }
  if(before) bankInvalidateReconciliations(before.accountId, before.date);
  bankInvalidateReconciliations(accountId, date);
  if(typeof recordAuditTrail === 'function') recordAuditTrail('bankTransaction', next.id, tx ? 'edit' : 'create', before, next);
  save(); closeGenericModal(); bankSelectAccount(accountId);
  bankRenderDashboardBalance();
  if(typeof renderLedger === 'function') renderLedger();
  if(typeof renderSettlementPage === 'function' && document.getElementById('page-settlement')?.classList.contains('active')) renderSettlementPage();
  if(typeof renderDashIfActive === 'function') renderDashIfActive();
  if(typeof khRender === 'function' && document.getElementById('page-khata')?.classList.contains('active')) khRender();
}

function bankTransactionBase(values) {
  return {accountId:values.accountId || '', date:values.date || todayStr(), amount:Math.abs(Number(values.amount) || 0),
    description:values.description || '', category:'', linkType:'', linkId:'', linkMode:'', reconciled:false};
}

function bankOwnerMovementField(id, label, accountId = '') {
  const selected = String(accountId || '');
  const accounts = S.bankAccounts || [];
  const missing = selected && !accounts.some(account => String(account.id) === selected)
    ? `<option value="${esc(selected)}" selected>Unavailable bank account</option>` : '';
  return `<div class="fg"><label class="fl" for="${esc(id)}">${esc(label)}</label><select class="fsel" id="${esc(id)}"><option value="" ${selected ? '' : 'selected'}>Cash (untracked)</option>${missing}${accounts.map(account => `<option value="${esc(account.id)}" ${String(account.id) === selected ? 'selected' : ''}>${esc(account.name)}</option>`).join('')}</select><div class="settlement-detail-muted">Cash is not included in bank balances. Choose an account to record this owner-side movement in its statement.</div></div>`;
}

function bankOwnerAmountForActivity(activity) {
  const total = bankMoney(Number(activity?.amount) || 0);
  if(!activity || !afmIsMoneyActivity(activity)) return 0;
  if(Array.isArray(activity.payerContributions)
    && (activity.payerContributionsSnapshotV1 || activity.payerContributions.length)) {
    return bankMoney(activity.payerContributions
      .filter(row => row.type === 'owner')
      .reduce((sum, row) => sum + (Number(row.amount) || 0), 0));
  }
  return activity.paidBy == null ? total : activity.paidBy === 'owner' ? total : 0;
}

function bankApplyOwnerMovement(record, options) {
  options = options || {};
  bankEnsure();
  if(!record?.id || !['activity','inputPurchase','khata','settlement'].includes(options.linkType)) {
    return {ok:false,error:'The owner-side bank movement could not be linked to this record.'};
  }
  const accountId = String(options.accountId || '');
  const amount = bankMoney(Number(options.amount) || 0);
  const date = String(options.date || '');
  const direction = options.direction === 'in' ? 'income' : options.direction === 'out' ? 'expense' : '';
  if(!direction) return {ok:false,error:'Choose whether this owner-side movement is money in or money out.'};
  if(accountId && !bankAccount(accountId)) return {ok:false,error:'Choose an available bank account.'};
  if(accountId && !(amount > 0)) return {ok:false,error:'The owner-paid or owner-received amount must be above zero to use a bank account.'};
  if(accountId && !date) return {ok:false,error:'Enter a date for the bank movement.'};
  if(accountId) {
    const beforeOpening = bankBeforeOpeningError(accountId, date);
    if(beforeOpening) return {ok:false,error:beforeOpening};
  }

  const transactionId = String(record.bankTransactionId || '');
  const tx = transactionId ? bankTransaction(transactionId) : null;
  if(transactionId && !tx) return {ok:false,error:'The linked bank transaction is missing; nothing was changed.'};
  if(tx && (tx.linkType !== options.linkType || String(tx.linkId) !== String(record.id))) {
    return {ok:false,error:'This record is linked to a different bank transaction; nothing was changed.'};
  }
  const relatedKhata = options.linkType === 'inputPurchase'
    ? (S.khataEntries || []).find(entry => (record.khataEntryIds || []).some(id => String(id) === String(entry.id))
      && entry.mode === 'money' && Number(entry.sign) > 0)
    : null;
  if(relatedKhata?.bankTransactionId && String(relatedKhata.bankTransactionId) !== String(tx?.id || '')) {
    return {ok:false,error:'The supplier Khata payment is already linked to a different bank transaction.'};
  }
  const remove = !accountId || !(amount > 0);
  if(remove) {
    if(!tx) {
      if(options.dryRun) return {ok:true,transaction:null};
      delete record.bankTransactionId;
      delete record.bankAccountId;
      return {ok:true,transaction:null};
    }
    if(tx.reconciled) return {ok:false,error:'This bank transaction is reconciled and cannot be removed. Unreconcile it first.'};
    if(!options.confirmed && (typeof confirm !== 'function' || !confirm('Remove this linked bank transaction? The farm, purchase, Khata or settlement record will remain.'))) {
      return {ok:false,cancelled:true,error:'The bank transaction was kept; no changes were saved.'};
    }
    if(options.dryRun) return {ok:true,transaction:null};
    const relatedKhataId = String(tx.relatedKhataEntryId || '');
    if(options.linkType === 'inputPurchase') {
      const entry = (S.khataEntries || []).find(row => String(row.id) === relatedKhataId
        || String(row.bankTransactionId || '') === String(tx.id));
      if(entry) {
        entry.method = tx.priorKhataMethod || '';
        delete entry.bankTransactionId;
        delete entry.bankAccountId;
      }
    } else if(options.linkType === 'khata' && String(record.bankTransactionId || '') === String(tx.id)
      && record.method === 'Bank transfer') {
      record.method = tx.priorKhataMethod || 'Cash';
    }
    if(record.source === 'bankStatement' && String(record.sourceId || '') === String(tx.id)) {
      delete record.source;
      delete record.sourceId;
    }
    if(tx.linkMode === 'created' || tx.linkMode === 'ownerForm') {
      S.bankTransactions = (S.bankTransactions || []).filter(row => String(row.id) !== String(tx.id));
      bankInvalidateReconciliations(tx.accountId, tx.date);
      if(typeof recordAuditTrail === 'function') recordAuditTrail('bankTransaction', tx.id, 'delete', tx, null);
    } else {
      const before = JSON.parse(JSON.stringify(tx));
      tx.category = 'other';
      tx.linkType = '';
      tx.linkId = '';
      tx.linkMode = '';
      delete tx.relatedKhataEntryId;
      delete tx.priorKhataMethod;
      if(typeof recordAuditTrail === 'function') recordAuditTrail('bankTransaction', tx.id, 'unlink', before, tx);
    }
    delete record.bankTransactionId;
    delete record.bankAccountId;
    return {ok:true,transaction:null};
  }

  const category = options.category || ({activity:'farm',inputPurchase:'stock',khata:'khata',settlement:'partner'}[options.linkType]);
  const changed = !tx || String(tx.accountId || '') !== accountId || String(tx.date || '') !== date
    || bankMoney(tx.amount) !== amount || tx.kind !== direction || tx.category !== category;
  if(tx?.reconciled && changed) return {ok:false,error:'This bank transaction is reconciled. Unreconcile it before changing the account, amount or date.'};
  if(options.dryRun) return {ok:true,transaction:tx || null};
  const before = tx ? JSON.parse(JSON.stringify(tx)) : null;
  const next = Object.assign(tx || bankTransactionBase({}), {
    id:tx?.id || uid(), accountId, date, amount,
    description:options.description || tx?.description || (direction === 'in' ? 'Owner deposit' : 'Owner payment'),
    kind:direction, category, linkType:options.linkType, linkId:String(record.id),
    linkMode:tx ? (tx.linkMode || 'existing') : 'ownerForm', reconciled:!!tx?.reconciled,
    ...(options.partnerId ? {partnerId:String(options.partnerId)} : {}),
    ...(options.linkType === 'inputPurchase' ? {ownerAmountOnly:true} : {}),
    updatedAt:new Date().toISOString(),
  });
  if(tx) Object.assign(tx, next);
  else { next.createdAt = new Date().toISOString(); S.bankTransactions.push(next); }
  record.bankTransactionId = next.id;
  record.bankAccountId = accountId;
  if(options.linkType === 'inputPurchase') {
    if(relatedKhata) {
      if(!before || String(tx?.relatedKhataEntryId || '') !== String(relatedKhata.id)) next.priorKhataMethod = relatedKhata.method || '';
      next.relatedKhataEntryId = relatedKhata.id;
      relatedKhata.method = 'Bank transfer';
      relatedKhata.bankTransactionId = next.id;
      relatedKhata.bankAccountId = accountId;
    } else {
      delete next.relatedKhataEntryId;
      delete next.priorKhataMethod;
    }
  } else if(options.linkType === 'khata') {
    if(!before || !next.priorKhataMethod) next.priorKhataMethod = options.priorKhataMethod || record.method || '';
    record.method = 'Bank transfer';
  }
  if(changed) {
    if(before) bankInvalidateReconciliations(before.accountId, before.date);
    bankInvalidateReconciliations(accountId, date);
    if(typeof recordAuditTrail === 'function') recordAuditTrail('bankTransaction', next.id, before ? 'edit' : 'create', before, next);
  }
  return {ok:true,transaction:next};
}

function bankSyncLinkedActivity(activity) {
  if(!activity?.bankTransactionId) return true;
  const tx = bankTransaction(activity.bankTransactionId);
  if(!tx || tx.linkType !== 'activity' || String(tx.linkId) !== String(activity.id)) return false;
  const isIncome = tx.kind === 'income';
  if(!afmIsMoneyActivity(activity) || (isIncome ? activity.type !== 'Sale' : activity.type === 'Sale')) return false;
  const amount = bankOwnerAmountForActivity(activity);
  if(!(amount > 0)) return false;
  const date = activity.date || tx.date;
  const changed = amount !== bankMoney(tx.amount) || String(date) !== String(tx.date || '');
  if(tx.reconciled && (amount !== bankMoney(tx.amount) || String(activity.date || '') !== String(tx.date || ''))) return false;
  if(!changed) return true;
  const oldDate = tx.date;
  tx.amount = amount;
  tx.date = date;
  bankInvalidateReconciliations(tx.accountId, [oldDate, tx.date]);
  return true;
}

function bankDetachLinkedActivity(activityId) {
  const activity = (S.activities || []).find(a => String(a.id) === String(activityId));
  if(!activity?.bankTransactionId) return;
  const tx = bankTransaction(activity.bankTransactionId);
  if(tx && tx.linkType === 'activity' && String(tx.linkId) === String(activity.id)) {
    tx.category = 'other';
    tx.linkType = '';
    tx.linkId = '';
    tx.linkMode = '';
  }
  delete activity.bankTransactionId;
  delete activity.bankAccountId;
}

function bankSyncLinkedKhataEntry(entry) {
  if(!entry?.bankTransactionId) return true;
  const tx = bankTransaction(entry.bankTransactionId);
  if(!tx || tx.linkType !== 'khata' || String(tx.linkId) !== String(entry.id)
    || (entry.mode || 'money') !== 'money'
    || entry.method !== 'Bank transfer'
    || (tx.kind === 'income' ? Number(entry.sign) >= 0 : Number(entry.sign) <= 0)) return false;
  const amount = bankMoney(Number(entry.amount) || 0);
  if(!(amount > 0)) return false;
  const date = entry.date || tx.date;
  const changed = amount !== bankMoney(tx.amount) || String(date) !== String(tx.date || '');
  if(tx.reconciled && (amount !== bankMoney(tx.amount) || String(entry.date || '') !== String(tx.date || ''))) return false;
  if(!changed) return true;
  const oldDate = tx.date;
  tx.amount = amount;
  tx.date = date;
  bankInvalidateReconciliations(tx.accountId, [oldDate, tx.date]);
  return true;
}

function bankDetachLinkedKhataEntry(entryId) {
  const entry = (S.khataEntries || []).find(e => String(e.id) === String(entryId));
  if(!entry?.bankTransactionId) return;
  const tx = bankTransaction(entry.bankTransactionId);
  if(tx && tx.linkType === 'khata' && String(tx.linkId) === String(entry.id)) {
    tx.category = 'other';
    tx.linkType = '';
    tx.linkId = '';
    tx.linkMode = '';
    delete tx.priorKhataMethod;
  }
  delete entry.bankTransactionId;
  delete entry.bankAccountId;
}

function bankSyncLinkedSettlement(settlement) {
  if(!settlement?.bankTransactionId) return true;
  const tx = bankTransaction(settlement.bankTransactionId);
  if(!tx || tx.linkType !== 'settlement' || String(tx.linkId) !== String(settlement.id)
    || tx.category !== 'partner' || !['owner','partner'].includes(settlement.from)
    || tx.kind !== (settlement.from === 'owner' ? 'expense' : 'income')
    || String(settlement.partnerId || '') !== String(tx.partnerId || '')) return false;
  const amount = bankMoney(Number(settlement.amount) || 0);
  if(!(amount > 0)) return false;
  const date = settlement.date || tx.date;
  const changed = amount !== bankMoney(tx.amount) || String(date) !== String(tx.date || '');
  if(tx.reconciled && changed) return false;
  if(!changed) return true;
  const before = JSON.parse(JSON.stringify(tx));
  const oldDate = tx.date;
  tx.amount = amount; tx.date = date; tx.updatedAt = new Date().toISOString();
  bankInvalidateReconciliations(tx.accountId,[oldDate,tx.date]);
  if(typeof recordAuditTrail === 'function') recordAuditTrail('bankTransaction',tx.id,'edit',before,tx);
  return true;
}

function bankDetachLinkedSettlement(settlementId) {
  const settlement = (S.settlements || []).find(row => String(row.id) === String(settlementId));
  if(!settlement?.bankTransactionId) return;
  const tx = bankTransaction(settlement.bankTransactionId);
  if(tx && tx.linkType === 'settlement' && String(tx.linkId) === String(settlement.id)) {
    tx.category = 'other'; tx.linkType = ''; tx.linkId = ''; tx.linkMode = '';
  }
  delete settlement.bankTransactionId; delete settlement.bankAccountId;
}

function bankUnlinkTransaction(transactionId) {
  const tx = bankTransaction(transactionId);
  if(!tx || !tx.linkType || tx.reconciled) { toast('This bank transaction cannot be unlinked.'); return; }
  if(tx.linkType === 'personalExpense') { toast('A Personal Expenses entry is the other side of this bank payment and cannot be unlinked.'); return; }
  const before = JSON.parse(JSON.stringify(tx));
  if(tx.linkType === 'activity') {
    const activity = (S.activities || []).find(a => String(a.id) === String(tx.linkId));
    if(activity && String(activity.bankTransactionId || '') === String(tx.id)) {
      delete activity.bankTransactionId;
      delete activity.bankAccountId;
    }
  } else if(tx.linkType === 'khata') {
    const entry = (S.khataEntries || []).find(e => String(e.id) === String(tx.linkId));
    if(entry && String(entry.bankTransactionId || '') === String(tx.id)) {
      entry.method = tx.priorKhataMethod || '';
      delete entry.bankTransactionId;
      delete entry.bankAccountId;
    }
    delete tx.priorKhataMethod;
  } else if(tx.linkType === 'settlement') {
    const settlement = (S.settlements || []).find(row => String(row.id) === String(tx.linkId));
    if(settlement && String(settlement.bankTransactionId || '') === String(tx.id)) {
      bankDetachLinkedSettlement(settlement.id);
    }
  } else if(tx.linkType === 'inputPurchase') {
    bankDetachLinkedInputPurchase(tx.linkId);
  }
  tx.category = 'other';
  tx.linkType = '';
  tx.linkId = '';
  tx.linkMode = '';
  tx.updatedAt = new Date().toISOString();
  if(typeof recordAuditTrail === 'function') recordAuditTrail('bankTransaction', tx.id, 'unlink', before, tx);
  save(); closeGenericModal(); bankRenderPage(); bankRenderDashboardBalance();
  if(typeof renderLedger === 'function') renderLedger();
  if(typeof renderSettlementPage === 'function' && document.getElementById('page-settlement')?.classList.contains('active')) renderSettlementPage();
  if(typeof khRender === 'function' && document.getElementById('page-khata')?.classList.contains('active')) khRender();
  if(typeof renderDashIfActive === 'function') renderDashIfActive();
}

function bankOpenReconciliation() {
  if(!bankCanViewPrivateFinance()) return;
  bankEnsure();
  const accountId = String(document.getElementById('bank-statement-root')?.dataset.accountId || S.bankAccounts[0]?.id || '');
  const account = bankAccount(accountId);
  if(!account) { toast('Choose a bank account first'); return; }
  document.getElementById('generic-modal-title').textContent = `Reconcile · ${account.name}`;
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="fg"><label class="fl">Statement closing date</label><input class="fi" type="date" id="bank-recon-date" value="${esc(todayStr())}" onchange="bankUpdateReconciliationPreview(${jsq(account.id)})"></div>
    <div class="fg"><label class="fl">Closing balance shown by bank</label><input class="fi" type="number" step="0.01" id="bank-recon-balance" oninput="bankUpdateReconciliationPreview(${jsq(account.id)})"></div>
    <div id="bank-recon-preview" class="settlement-detail-muted"></div>
    <button class="btn-p" onclick="bankSaveReconciliation(${jsq(account.id)})">Save reconciliation</button><button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
  bankUpdateReconciliationPreview(account.id);
}

function bankUpdateReconciliationPreview(accountId) {
  const date = document.getElementById('bank-recon-date')?.value || todayStr();
  const actual = bankAccountBalance(accountId, date);
  const enteredRaw = document.getElementById('bank-recon-balance')?.value;
  const entered = enteredRaw === undefined || enteredRaw === '' ? null : bankMoney(Number(enteredRaw));
  const difference = entered === null ? null : bankMoney(entered - actual);
  const box = document.getElementById('bank-recon-preview');
  if(box) box.textContent = `Book balance on ${fmtDate(date)}: ${fmtRs(actual)}${difference === null ? '' : ` · Difference: ${fmtRs(difference)}${difference === 0 ? ' · matches' : ' · investigate unreconciled entries'}`}`;
}

function bankSaveReconciliation(accountId) {
  if(!bankCanViewPrivateFinance()) return;
  const date = document.getElementById('bank-recon-date')?.value || '';
  const enteredValue = document.getElementById('bank-recon-balance')?.value;
  if(!date || enteredValue === '' || enteredValue === undefined || !Number.isFinite(Number(enteredValue))) {
    toast('Enter a statement date and closing balance'); return;
  }
  const statementBalance = bankMoney(Number(enteredValue));
  const calculatedBalance = bankAccountBalance(accountId, date);
  const difference = bankMoney(statementBalance - calculatedBalance);
  const record = {id:uid(), accountId:String(accountId), date, statementBalance, calculatedBalance, difference,
    status:Math.abs(difference) < 0.005 ? 'reconciled' : 'needs-review', createdAt:new Date().toISOString()};
  S.bankReconciliations.unshift(record);
  if(record.status === 'reconciled') {
    (S.bankTransactions || []).forEach(tx => {
      if(String(tx.accountId) === String(accountId) && String(tx.date || '') <= date) tx.reconciled = true;
    });
  }
  if(typeof recordAuditTrail === 'function') recordAuditTrail('bankReconciliation', record.id, 'create', null, record);
  save(); closeGenericModal(); bankRenderPage(); bankRenderDashboardBalance();
  toast(record.status === 'reconciled' ? 'Bank statement reconciled' : `Difference ${fmtRs(difference)} · review the statement rows before reconciling`);
}

function bankDeleteTransaction(transactionId) {
  if(!bankCanViewPrivateFinance()) return;
  const tx = bankTransaction(transactionId);
  if(!tx || tx.kind === 'opening') { toast('Opening balances cannot be deleted'); return; }
  const targets = tx.transferId ? (S.bankTransactions || []).filter(row => row.transferId === tx.transferId) : [tx];
  if(targets.some(row => row.reconciled)) { toast('A reconciled bank transaction cannot be deleted.'); return; }
  if(!confirm(`Delete ${targets.length > 1 ? 'both transfer entries' : 'this bank transaction'}?${tx.linkMode === 'created' ? '\n\nIts linked record created by this transaction will also be deleted.' : ''}`)) return;
  const purchase = tx.linkType === 'inputPurchase' && (S.inputPurchases || []).find(row => String(row.id) === String(tx.linkId));
  const settlement = tx.linkType === 'settlement' && (S.settlements || []).find(row => String(row.id) === String(tx.linkId));
  if(purchase?.bankTransactionId && String(purchase.bankTransactionId) !== String(tx.id)) {
    toast('This stock purchase is linked to a different bank transaction; nothing was deleted.');
    return;
  }
  if(settlement?.bankTransactionId && String(settlement.bankTransactionId) !== String(tx.id)) {
    toast('This settlement is linked to a different bank transaction; nothing was deleted.');
    return;
  }
  if(purchase && tx.linkMode === 'created' && (typeof INPUT_PURCHASES === 'undefined' || typeof INPUT_PURCHASES.dropPurchase !== 'function')) {
    toast('The stock purchase cleanup path is unavailable; nothing was deleted.');
    return;
  }
  if(purchase && tx.linkMode === 'created') {
    const removed = INPUT_PURCHASES.dropPurchase(purchase.id,{keepLedger:false});
    if(removed?.ok === false) { toast(`⚠️ ${removed.error}`); return; }
  }
  targets.forEach(row => {
    const rowBefore = JSON.parse(JSON.stringify(row));
    if(row.linkType === 'activity') {
      const activity = (S.activities || []).find(a => String(a.id) === String(row.linkId));
      if(activity && row.linkMode === 'created' && activity.source === 'bankStatement' && String(activity.sourceId) === String(row.id)) {
        S.activities = S.activities.filter(a => String(a.id) !== String(activity.id));
      } else if(activity && String(activity.bankTransactionId || '') === String(row.id)) {
        delete activity.bankTransactionId; delete activity.bankAccountId;
      }
    } else if(row.linkType === 'khata') {
      const entry = (S.khataEntries || []).find(e => String(e.id) === String(row.linkId));
      if(entry && row.linkMode === 'created' && String(entry.bankTransactionId || '') === String(row.id)) {
        S.khataEntries = S.khataEntries.filter(e => String(e.id) !== String(entry.id));
      } else if(entry && String(entry.bankTransactionId || '') === String(row.id)) {
        entry.method = row.priorKhataMethod || '';
        delete entry.bankTransactionId; delete entry.bankAccountId;
      }
    } else if(row.linkType === 'settlement') {
      const settlement = (S.settlements || []).find(item => String(item.id) === String(row.linkId));
      if(settlement && row.linkMode === 'created'
        && (settlement.source === 'bankStatement' || String(settlement.bankTransactionId || '') === String(row.id))) {
        S.settlements = S.settlements.filter(item => String(item.id) !== String(settlement.id));
      } else if(settlement && String(settlement.bankTransactionId || '') === String(row.id)) {
        delete settlement.bankTransactionId; delete settlement.bankAccountId;
      }
    } else if(row.linkType === 'inputPurchase') {
      bankDetachLinkedInputPurchase(row.linkId);
    } else if(row.linkType === 'personalExpense' && row.linkMode === 'created') {
      S.personalExpenses = (S.personalExpenses || []).filter(expense => String(expense.id) !== String(row.linkId));
    }
    if(typeof recordAuditTrail === 'function') recordAuditTrail('bankTransaction', row.id, 'delete', rowBefore, null);
  });
  const removedIds = new Set(targets.map(row => String(row.id)));
  S.bankTransactions = (S.bankTransactions || []).filter(row => !removedIds.has(String(row.id)));
  targets.forEach(row => bankInvalidateReconciliations(row.accountId, row.date));
  if(tx.transferId && typeof recordAuditTrail === 'function') recordAuditTrail('bankTransfer', tx.transferId, 'delete', {transactionIds:[...removedIds]}, null);
  if(typeof refreshCycleHarvestState === 'function') refreshCycleHarvestState();
  save(); closeGenericModal(); bankRenderPage();
  bankRenderDashboardBalance();
  if(typeof renderLedger === 'function') renderLedger();
  if(typeof renderSettlementPage === 'function' && document.getElementById('page-settlement')?.classList.contains('active')) renderSettlementPage();
  if(typeof afmRefreshInventoryViews === 'function') afmRefreshInventoryViews();
  else if(typeof renderInventory === 'function') renderInventory();
  if(typeof renderDashIfActive === 'function') renderDashIfActive();
}

if(typeof document !== 'undefined') bankRenderDashboardBalance();
