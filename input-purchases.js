/*
 * Villicus input purchase ledger.
 *
 * Purchases into stock are recorded here and flow to inventory. They do not
 * become crop costs until stock is used. Purchases applied immediately create
 * one linked field activity and do not add stock. Legacy activities are never
 * rewritten by the migration; an explicit backfill adds details alongside.
 */
const INPUT_PURCHASES = (() => {
  const CATEGORIES = ['Seed', 'Fertilizer', 'Spray', 'Other input'];
  const inputTypes = new Set(['Seed', 'Fertilizer', 'Spray']);
  const WEEKDAYS = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  let _historicalEntryForm = false;
  let _catalogReturnDestination='field_now';
  let _bankContext = null;
  const num = v => { const n = Number(v); return Number.isFinite(n) && String(v ?? '').trim() !== '' ? n : null; };
  const round = (n, d = 4) => Math.round((Number(n) || 0) * Math.pow(10, d)) / Math.pow(10, d);
  const norm = s => String(s || '').toLocaleLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
  const normUnit = s => norm(s).replace(/^per\s+/, '');
  const makeId = () => typeof uid === 'function' ? uid() : `ip-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const dateToday = () => typeof todayStr === 'function' ? todayStr() : new Date().toISOString().slice(0, 10);

  function ensureState(s = S) {
    if (!s) return null;
    ['inputCatalog', 'inputPurchases', 'priceRounds'].forEach(k => { if (!Array.isArray(s[k])) s[k] = []; });
    if (typeof MARKET_INTEL !== 'undefined' && Array.isArray(MARKET_INTEL.INPUT_DEFS)) {
      MARKET_INTEL.INPUT_DEFS.forEach(def => {
        const id = `input-${def.id}`;
        if (s.inputCatalog.some(x => x.id === id)) return;
        const shape = baseShape(def);
        s.inputCatalog.push({ id, marketItemId: def.id, kind: 'built_in', name: def.label, category: def.category || 'Other input', aliases: (def.planItemMatch || []).slice(), ...shape, active: true, lastPurchasedAt: '', lastSupplierId: '' });
      });
    }
    return s;
  }

  function baseShape(def) {
    const id = String(def.id || '').toLowerCase();
    let baseUnit = 'unit', units = [{ id: 'unit', label: 'unit', factor: 1 }];
    if (['dap','urea','sop','mop','np_16_20','nitrophos','can','zinc_sulphate','boron'].includes(id)) {
      baseUnit = 'kg'; units = [{id:'kg',label:'kg',factor:1},{id:'bag50',label:'50 kg bag',factor:50}];
    } else if (['chlorpyrifos','imidacloprid','lambda','fipronil','propiconazole','diesel'].includes(id)) {
      baseUnit = 'litre'; units = [{id:'litre',label:'litre',factor:1},{id:'bottle1l',label:'1 litre bottle',factor:1},{id:'ml',label:'ml',factor:0.001},{id:'bottle500ml',label:'500 ml bottle',factor:0.5}];
    } else if (id === 'tractor_hour') { baseUnit = 'hour'; units = [{id:'hour',label:'hour',factor:1}]; }
    else if (id === 'labour_day') { baseUnit = 'day'; units = [{id:'day',label:'worker-day',factor:1}]; }
    else if (id === 'rhizobium') { baseUnit = 'packet'; units = [{id:'packet',label:'packet',factor:1}]; }
    else if (id === 'vitavax' || id === 'tricyclazole' || id === 'nominee') { baseUnit = 'pack'; units = [{id:'pack',label:'pack',factor:1}]; }
    else if (/per\s*kg/i.test(def.unit || '')) { baseUnit = 'kg'; units = [{id:'kg',label:'kg',factor:1},{id:'bag50',label:'50 kg bag',factor:50}]; }
    let marketUnitFactor = 1;
    const u = String(def.unit || '').toLowerCase();
    if (/50\s*kg/.test(u)) marketUnitFactor = 50;
    else if (/40\s*kg|maund/.test(u)) marketUnitFactor = 40;
    else if (/25\s*kg/.test(u)) marketUnitFactor = 25;
    const quoteUnit = String(def.unit || `per ${baseUnit}`).replace(/^per\s*/i, '').trim() || baseUnit;
    return { baseUnit, units, marketUnitFactor, quoteUnit };
  }

  function item(id, s = S) { ensureState(s); return s.inputCatalog.find(x => String(x.id) === String(id)) || null; }
  // The item's own units plus farm-wide units of the same type (Settings > Units & conversions).
  function unitsOf(it) { return typeof UNITS !== 'undefined' ? UNITS.mergeItemUnits(it?.units, it?.baseUnit, S, it?.allowedUnits) : (it?.units || []); }
  function unitFor(it, unitId) { return unitsOf(it).find(u => String(u.id) === String(unitId)) || null; }
  function fundingRowsHtml(prefix, rows = []) {
    const partners = (S.partners || []).slice().sort((a,b) => a.name.localeCompare(b.name));
    const values = rows.length ? rows : [{partnerId:partners[0]?.id || '', amount:''}];
    if (!partners.length) return '<div class="sub">No farm partners are set up. The full bill will be assigned to you.</div>';
    return `<div id="${prefix}-partner-funding-rows">${values.map((row,index) => `<div class="frow" data-partner-row="${index}">
      <div class="fg"><label class="fl">Partner contributor</label><select class="fsel" id="${prefix}-partner-id-${index}" onchange="INPUT_PURCHASES.markFundingEdited(${jsq(prefix)},'partner');INPUT_PURCHASES.updateFundingCheck(${jsq(prefix)})"><option value="">Choose partner</option>${partners.map(p=>`<option value="${esc(p.id)}" ${String(p.id)===String(row.partnerId||'')?'selected':''}>${esc(p.name)}</option>`).join('')}</select></div>
      <div class="fg"><label class="fl">Partner amount (${esc(afmCurrencyLabel())})</label><input class="fi" type="number" min="0" step="any" id="${prefix}-partner-amount-${index}" value="${esc(row.amount??'')}" oninput="INPUT_PURCHASES.markFundingEdited(${jsq(prefix)},'partner');INPUT_PURCHASES.autoOwnerFunding(${jsq(prefix)});INPUT_PURCHASES.updateFundingCheck(${jsq(prefix)})"></div>
      ${index>0?`<button class="del-btn" type="button" aria-label="Remove partner contributor" onclick="INPUT_PURCHASES.removeFundingPartnerRow(${jsq(prefix)},${index})">×</button>`:''}
    </div>`).join('')}</div><button class="btn-s" type="button" onclick="INPUT_PURCHASES.addFundingPartnerRow(${jsq(prefix)})">＋ Add partner contributor</button>`;
  }
  function readPartnerFunding(prefix) {
    const host=document.getElementById(`${prefix}-partner-funding-rows`); if(!host) return undefined;
    return [...host.querySelectorAll('[data-partner-row]')].map(row=>{
      const index=row.getAttribute('data-partner-row');
      return {partnerId:document.getElementById(`${prefix}-partner-id-${index}`)?.value||'',amount:document.getElementById(`${prefix}-partner-amount-${index}`)?.value||''};
    }).filter(row=>row.partnerId||num(row.amount)>0);
  }
  function addFundingPartnerRow(prefix) {
    const host=document.getElementById(`${prefix}-partner-funding-rows`); if(!host) return;
    const rows=readPartnerFunding(prefix)||[]; rows.push({partnerId:'',amount:''}); host.outerHTML=fundingRowsHtml(prefix,rows);
    markFundingEdited(prefix,'partner'); updateFundingCheck(prefix);
  }
  function removeFundingPartnerRow(prefix,index) {
    const rows=(readPartnerFunding(prefix)||[]).filter((_,i)=>i!==index); if(!rows.length) rows.push({partnerId:(S.partners||[])[0]?.id||'',amount:''});
    const host=document.getElementById(`${prefix}-partner-funding-rows`); if(host) host.outerHTML=fundingRowsHtml(prefix,rows);
    autoOwnerFunding(prefix);
  }
  // Owner paid / Partner paid / Jointly paid. Owner and partner modes work the amounts out from the bill total;
  // in joint mode you type one person's amount and the other is filled in as the rest.
  function payerMode(prefix) { return document.getElementById(`${prefix}-payer-mode`)?.value || 'joint'; }
  function payerAmountsFor(prefix) {
    const owner=document.getElementById(`${prefix}-owner-paid`), credit=document.getElementById(`${prefix}-owner-credit`);
    const total=num(document.getElementById(`${prefix}-total`)?.value) ?? ((num(document.getElementById(`${prefix}-qty`)?.value)||0)*(num(document.getElementById(`${prefix}-rate`)?.value)||0));
    return {owner,credit,total:total||0,rows:readPartnerFunding(prefix)||[]};
  }
  function setPartnerAmount(prefix, index, value) { const el=document.getElementById(`${prefix}-partner-amount-${index}`); if(el) el.value=value; }
  function autoOwnerFunding(prefix) {
    const {owner,credit,total,rows}=payerAmountsFor(prefix);
    if(!owner||document.getElementById(`${prefix}-preserve-legacy-funding`)?.value==='1') return;
    const mode=payerMode(prefix), cr=mode==='partner'?0:(num(credit?.value)||0);
    const partnerSum=rows.reduce((sum,row)=>sum+(num(row.amount)||0),0);
    if(mode==='owner') {
      owner.value=Math.max(0,round(total-cr,2));
      rows.forEach((_,i)=>setPartnerAmount(prefix,i,''));
      return;
    }
    if(mode==='partner') {
      owner.value='0'; if(credit) credit.value='';
      const others=rows.slice(1).reduce((sum,row)=>sum+(num(row.amount)||0),0);
      setPartnerAmount(prefix,0,total>0?String(Math.max(0,round(total-others,2))):'');
      return;
    }
    if(owner.dataset.anchor==='owner'&&owner.dataset.manual==='1') {
      // You typed the owner's amount: with one partner the partner's amount is the rest.
      if(rows.length<=1&&total>0) setPartnerAmount(prefix,0,String(Math.max(0,round(total-cr-(num(owner.value)||0),2))));
      return;
    }
    owner.value=Math.max(0,round(total-cr-partnerSum,2));
  }
  function setPayerMode(prefix, mode, opts = {}) {
    const hidden=document.getElementById(`${prefix}-payer-mode`); if(!hidden) return;
    hidden.value=mode;
    document.querySelectorAll(`#${prefix}-payer-row .ip-payer-btn`).forEach(btn=>btn.classList.toggle('selected',btn.dataset.val===mode));
    const show=(id,on)=>document.getElementById(`${prefix}-${id}`)?.classList.toggle('hidden',!on);
    show('owner-paid-wrap',mode!=='partner'); show('owner-credit-wrap',mode!=='partner'); show('due-wrap',mode!=='partner'); show('partner-wrap',mode!=='owner');
    const owner=document.getElementById(`${prefix}-owner-paid`);
    if(owner) { owner.readOnly=mode==='owner'; if(!opts.keep) { owner.dataset.manual=''; owner.dataset.anchor='partner'; } }
    document.querySelectorAll(`#${prefix}-partner-wrap .btn-s, #${prefix}-partner-wrap .del-btn`).forEach(el=>el.classList.toggle('hidden',mode==='partner'));
    if(!opts.keep) {
      const preserve=document.getElementById(`${prefix}-preserve-legacy-funding`); if(preserve) preserve.value='0';
      if(mode==='joint') document.querySelectorAll(`#${prefix}-partner-wrap [id^="${prefix}-partner-amount-"]`).forEach(el=>{ el.value=''; });   // start the split fresh: owner = whole bill
      if(mode!=='owner') {   // a partner row needs someone selected
        const rows=readPartnerFunding(prefix)||[], first=(S.partners||[]).slice().sort((a,b)=>a.name.localeCompare(b.name))[0];
        const host=document.getElementById(`${prefix}-partner-funding-rows`);
        if(host&&(!rows.length||(mode==='partner'&&rows.length>1))) host.outerHTML=fundingRowsHtml(prefix,[{partnerId:rows[0]?.partnerId||first?.id||'',amount:''}]);
      }
    }
    const partnerAmount=document.getElementById(`${prefix}-partner-amount-0`); if(partnerAmount) partnerAmount.readOnly=mode==='partner';
    const hint=document.getElementById(`${prefix}-payer-hint`);
    if(hint) hint.textContent={owner:'The full bill is recorded as paid by you. Your supplier credit, if any, goes to your Khata.',
      partner:'The full bill is recorded as paid by the partner you choose. Nothing goes to your Khata supplier debt.',
      joint:'Type how much one person paid; the other amount fills in from the bill total.'}[mode];
    autoOwnerFunding(prefix); updateFundingCheck(prefix);
  }
  function inferPayerMode(prefix) {
    const owner=num(document.getElementById(`${prefix}-owner-paid`)?.value)||0, credit=num(document.getElementById(`${prefix}-owner-credit`)?.value)||0;
    const partners=(readPartnerFunding(prefix)||[]).reduce((sum,row)=>sum+(num(row.amount)||0),0);
    return partners>0&&owner===0&&credit===0?'partner':partners>0?'joint':'owner';
  }
  function markFundingEdited(prefix, field) {
    const preserve=document.getElementById(`${prefix}-preserve-legacy-funding`); if(preserve) preserve.value='0';
    const owner=document.getElementById(`${prefix}-owner-paid`); if(!owner) return;
    if(field==='owner') { owner.dataset.manual='1'; owner.dataset.anchor='owner'; }
    if(field==='partner') { owner.dataset.manual=''; owner.dataset.anchor='partner'; }
  }
  function updateFundingCheck(prefix) {
    const message=document.getElementById(`${prefix}-funding-check`); if(!message) return;
    if(document.getElementById(`${prefix}-preserve-legacy-funding`)?.value==='1') {
      message.textContent='Existing payer and contribution details stay as saved. Edit these amounts only if you intend to replace the old funding record.';
      message.style.color='var(--bl)'; refreshOwnerBankField(prefix); return;
    }
    const total=num(document.getElementById(`${prefix}-total`)?.value)||0;
    const ownerPaid=num(document.getElementById(`${prefix}-owner-paid`)?.value)||0;
    const ownerCredit=num(document.getElementById(`${prefix}-owner-credit`)?.value)||0;
    const partnerPaid=(readPartnerFunding(prefix)||[]).reduce((sum,row)=>sum+(num(row.amount)||0),0);
    const funded=round(ownerPaid+ownerCredit+partnerPaid,2), difference=round(total-funded,2);
    if(!(total>0)) { message.textContent='Enter the bill total to check the funding amounts.'; message.style.color='var(--g4)'; return; }
    message.textContent=Math.abs(difference)<=Math.max(0.02,total*0.00001)
      ? `Funding matches the bill · ${esc(afmCurrencyLabel())} ${funded.toLocaleString()} · Your Khata credit: ${esc(afmCurrencyLabel())} ${ownerCredit.toLocaleString()}`
      : `${esc(afmCurrencyLabel())} ${Math.abs(difference).toLocaleString()} ${difference>0?'still needs a funding source':'over the bill total'} · Your Khata credit: ${esc(afmCurrencyLabel())} ${ownerCredit.toLocaleString()}`;
    message.style.color=Math.abs(difference)<=Math.max(0.02,total*0.00001)?'var(--gm)':'var(--rd)';
    refreshOwnerBankField(prefix);
  }
  function refreshOwnerBankField(prefix) {
    const wrap=document.getElementById(`${prefix}-bank-account-wrap`);
    if(!wrap || typeof bankOwnerMovementField!=='function') return;
    const ownerAmount=num(document.getElementById(`${prefix}-owner-paid`)?.value)||0;
    const linked=wrap.dataset.linked==='1';
    const select=document.getElementById(`${prefix}-bank-account`);
    const current=select?select.value:wrap.dataset.accountId||'';
    wrap.innerHTML=ownerAmount>0||linked
      ? bankOwnerMovementField(`${prefix}-bank-account`,'Paid from',current)
      : '';
  }
  function legacyFundingDetails(record,state=S) {
    if(!record) return {available:false,ownerPaidAmount:0,ownerCreditAmount:0,partnerContributions:[]};
    if(record.fundingModelV1) return {available:true,ownerPaidAmount:Number(record.ownerPaidAmount)||0,ownerCreditAmount:Number(record.ownerCreditAmount)||0,partnerContributions:(record.partnerContributions||[]).map(row=>({...row}))};
    const activity=(state.activities||[]).find(a=>a.id===record.activityId || a.inputPurchaseId===record.id) || null;
    const source=activity||record;
    const savedRows=[record.fundingContributions,record.payerContributions,source.payerContributions].find(rows=>Array.isArray(rows)&&rows.length)||[];
    if(Array.isArray(savedRows)&&savedRows.length) {
      const owner= savedRows.filter(row=>row.type==='owner'||row.contributorType==='owner').reduce((n,row)=>n+(Number(row.amount)||0),0);
      const partners=savedRows.filter(row=>(row.type==='partner'||row.contributorType==='partner')&&row.partnerId).map(row=>({partnerId:String(row.partnerId),partnerName:row.partnerName||(state.partners||[]).find(p=>String(p.id)===String(row.partnerId))?.name||'Partner',amount:Number(row.amount)||0}));
      const ownerCredit=Number(record.ownerCreditAmount??record.ownerCredit??0)||0;
      const ownerPaid=Math.max(0,owner-ownerCredit);
      if(owner>0||partners.length) return {available:true,ownerPaidAmount:ownerPaid,ownerCreditAmount:ownerCredit,partnerContributions:partners,fundingContributions:savedRows.map(row=>({...row})),legacy:true};
    }
    const explicitPartners=record.partnerContributions||source.partnerContributions||[];
    if(Object.prototype.hasOwnProperty.call(record,'ownerPaidAmount')||Object.prototype.hasOwnProperty.call(record,'ownerCreditAmount')||explicitPartners.length) {
      const ownerCredit=Math.max(0,Number(record.ownerCreditAmount)||0), ownerPaid=Math.max(0,Number(record.ownerPaidAmount)||0);
      const partners=explicitPartners.map(row=>({partnerId:String(row.partnerId||''),partnerName:row.partnerName||(state.partners||[]).find(p=>String(p.id)===String(row.partnerId))?.name||'Partner',amount:Number(row.amount)||0})).filter(row=>row.partnerId&&row.amount>0);
      return {available:true,ownerPaidAmount:ownerPaid,ownerCreditAmount:ownerCredit,partnerContributions:partners,legacy:true};
    }
    const payer=source.paidBy||record.paidBy;
    if(!payer) return {available:false,ownerPaidAmount:0,ownerCreditAmount:0,partnerContributions:[]};
    const total=Math.max(0,Number(record.total)||Number(activity?.amount)||Number(record.amount)||0), mode=record.paidHow||'cash';
    const paid=mode==='credit'?0:mode==='cash'?total:Math.min(total,Math.max(0,Number(record.paidAmount)||0));
    const partnerPaid=payer==='partner'?paid:0;
    const ownerPaid=payer==='owner'?paid:0;
    const ownerCredit=payer==='owner'&&mode!=='cash'?Math.max(0,round(total-paid,2)):0;
    let partnerContributions=[];
    if(partnerPaid>0) {
      const partnerId=String(source.paidByPartnerId||source.partnerId||record.paidByPartnerId||((state.partners||[]).length===1?state.partners[0].id:''));
      if(partnerId && (state.partners||[]).some(p=>String(p.id)===partnerId)) {
        const partner=(state.partners||[]).find(p=>String(p.id)===partnerId);
        partnerContributions=[{partnerId,partnerName:partner.name,amount:partnerPaid}];
      } else {
        const shares=Array.isArray(source.partnerShares)?source.partnerShares:[];
        if(shares.length===1 && shares[0].partnerId && (state.partners||[]).some(p=>String(p.id)===String(shares[0].partnerId))) {
          const partner=(state.partners||[]).find(p=>String(p.id)===String(shares[0].partnerId));
          partnerContributions=[{partnerId:String(partner.id),partnerName:partner.name,amount:partnerPaid}];
        }
      }
    }
    return {available:true,ownerPaidAmount:round(ownerPaid,2),ownerCreditAmount:ownerCredit,partnerContributions,
      fundingContributions:[...(ownerPaid+ownerCredit>0?[{type:'owner',amount:round(ownerPaid+ownerCredit,2)}]:[]),...partnerContributions.map(row=>({type:'partner',...row}))],paidAmount:round(ownerPaid+partnerPaid,2),legacy:true,
      legacyPayer:payer,legacyPaidAmount:paid,legacyPartnerId:String(source.paidByPartnerId||source.partnerId||record.paidByPartnerId||'')};
  }
  function normalizeFunding(state,input,total) {
    if(input.ownSeed) return {ok:true,legacy:true,ownerPaidAmount:0,ownerCreditAmount:0,partnerContributions:[],fundingContributions:[],paidAmount:0,paidHow:'cash'};
    const explicit=!input.preserveLegacyFunding && (input.ownerPaidAmount!==undefined || input.ownerCreditAmount!==undefined || Array.isArray(input.partnerContributions));
    if(!explicit) {
      const paidHow=input.paidHow||'cash';
      const oldPaid=paidHow==='cash'?total:paidHow==='credit'?0:Math.min(total,Math.max(0,num(input.paidAmount)||0));
      const ownerPaid=oldPaid, ownerCredit=Math.max(0,total-oldPaid);
      return {ok:true,legacy:true,ownerPaidAmount:ownerPaid,ownerCreditAmount:ownerCredit,partnerContributions:[],fundingContributions:[],paidAmount:round(oldPaid,2),paidHow};
    }
    const ownerPaid=Math.max(0,num(input.ownerPaidAmount)||0), ownerCredit=Math.max(0,num(input.ownerCreditAmount)||0), seen=new Set(), partnerContributions=[];
    for(const raw of Array.isArray(input.partnerContributions)?input.partnerContributions:[]) {
      const partnerId=String(raw?.partnerId||''), amount=Math.max(0,num(raw?.amount)||0);
      if(!partnerId && amount<=0) continue;
      const partner=(state.partners||[]).find(p=>String(p.id)===partnerId);
      if(!partner) return {ok:false,error:'Choose a valid partner for each partner contribution.'};
      if(seen.has(partnerId)) return {ok:false,error:'Choose each partner once; combine their contribution into one row.'};
      seen.add(partnerId);
      if(amount>0) partnerContributions.push({partnerId,partnerName:partner.name,amount:round(amount,2)});
    }
    const partnerTotal=partnerContributions.reduce((n,row)=>n+row.amount,0), funded=ownerPaid+ownerCredit+partnerTotal;
    if(total>0 && Math.abs(funded-total)>Math.max(0.02,total*0.00001)) return {ok:false,error:'Your cash, your supplier credit, and partner contributions must add up to the bill total.'};
    const ownerContribution=ownerPaid+ownerCredit;
    return {ok:true,legacy:false,ownerPaidAmount:round(ownerPaid,2),ownerCreditAmount:round(ownerCredit,2),partnerContributions,
      fundingContributions:[...(ownerContribution>0?[{type:'owner',amount:round(ownerContribution,2)}]:[]),...partnerContributions.map(row=>({type:'partner',partnerId:row.partnerId,partnerName:row.partnerName,amount:row.amount}))],
      paidAmount:round(ownerPaid+partnerTotal,2),paidHow:ownerCredit>0?(ownerPaid>0||partnerTotal>0?'part':'credit'):'cash'};
  }
  function itemForType(it, type) {
    const c = norm(it.category);
    if (type === 'All inputs') return true;
    if (type === 'Seed') return c === 'seed' || c === 'seed treatment' || c === 'seed & treatment';
    if (type === 'Fertilizer') return c === 'fertilizer' || c === 'micronutrient';
    if (type === 'Spray') return c === 'pesticide' || c === 'spray';
    if (type === 'Other input') return c === 'other input' || c === 'other';
    return true;
  }
  function visibleCatalog(type, s = S) {
    ensureState(s);
    return s.inputCatalog.filter(x => x.active !== false && itemForType(x, type))
      .sort((a,b) => (b.lastPurchasedAt || '').localeCompare(a.lastPurchasedAt || '') || a.name.localeCompare(b.name));
  }

  function computeAmounts(input, it) {
    const q = num(input.quantity), r = num(input.rate), t = num(input.total);
    const factor = Number(input.unitFactor ?? unitFor(it, input.unitId)?.factor);
    if (!(factor > 0)) return {ok:false, error:'Choose a valid unit for this item.'};
    const given = [q !== null, r !== null, t !== null].filter(Boolean).length;
    if (given < 2) return {ok:false, incomplete:true, quantity:q, rate:r, total:t, baseQuantity:q === null ? null : round(q * factor), baseUnit:it.baseUnit, unitFactor:factor};
    let quantity = q, rate = r, total = t;
    if (quantity !== null && rate !== null && total === null) total = quantity * rate;
    else if (quantity !== null && total !== null && rate === null) rate = total / quantity;
    else if (rate !== null && total !== null && quantity === null) quantity = total / rate;
    if (!(quantity > 0) || !(rate > 0) || !(total > 0)) return {ok:false, error:'Quantity, rate and total must be positive.'};
    const expected = quantity * rate;
    const mismatch = q !== null && r !== null && t !== null && Math.abs(expected - total) > Math.max(1, total * 0.02);
    const baseQuantity = round(quantity * factor);
    const baseUnitRate = baseQuantity > 0 ? round(total / baseQuantity, 6) : null;
    const quoteUnitFactor = Number(it.marketUnitFactor) > 0 ? Number(it.marketUnitFactor) : 1;
    return {ok:true, quantity:round(quantity), rate:round(rate, 6), total:round(total, 2), expectedTotal:round(expected,2), mismatch, unitFactor:factor,
      baseQuantity, baseUnit:it.baseUnit, baseUnitRate, marketUnitRate:round(baseUnitRate * quoteUnitFactor, 6), marketUnitFactor:quoteUnitFactor,
      marketUnit:it.quoteUnit || it.baseUnit};
  }

  function warningList(input, it, calc, s = S, lastQuote = null) {
    const out = [];
    if (calc?.mismatch) out.push({code:'math_mismatch', message:'Quantity × rate does not match the entered total.'});
    const q = num(input.quantity), unit = unitFor(it, input.unitId);
    if (q !== null && ((unit?.factor >= 10 && q > 100) || (unit?.factor < 10 && ['litre','ml'].includes(norm(unit?.label)) && q > 1000))) {
      out.push({code:'implausible_quantity', message:`${q} ${unit?.label || 'units'} is an unusually large purchase quantity.`});
    }
    const supplierId = String(input.supplierId || '');
    const date = String(input.date || dateToday());
    const total = calc?.total ?? num(input.total);
    if (total > 0) {
      const duplicate = (s.inputPurchases || []).find(p => p.id !== input.id && p.status !== 'deleted' && p.itemId === it.id && p.date === date && Number(p.total) === Number(total) && String(p.supplierId || '') === supplierId);
      if (duplicate) out.push({code:'possible_duplicate', message:`A ${it.name} purchase for this supplier, date and amount is already recorded.`});
    }
    const quote = lastQuote || (it.marketItemId && typeof MARKET_INTEL !== 'undefined' ? MARKET_INTEL.getInput(it.marketItemId) : null);
    if (calc?.ok && quote?.price > 0 && !quote.currencyMismatch && quote.unit && normUnit(quote.unit) === normUnit(calc.marketUnit)) {
      const diff = Math.abs(calc.marketUnitRate - Number(quote.price)) / Number(quote.price);
      if (diff > 0.3) out.push({code:'price_outlier', message:`This rate is ${Math.round(diff * 100)}% away from the latest saved quote (${quote.currency || ''} ${Number(quote.price).toLocaleString()} / ${quote.unit}).`});
    }
    return out;
  }

  function normalizeDraft(state, input, opts = {}) {
    ensureState(state);
    const it = item(input.itemId, state);
    if (!it) return {ok:false, error:'Choose an input from the catalogue.'};
    let u = unitFor(it, input.unitId);
    if (!u) return {ok:false, error:'Choose a unit valid for this item.'};
    // Editing a saved purchase in the same unit keeps the size it was saved with, so resizing a unit later never changes old purchases.
    const prior = opts.id ? (state.inputPurchases || []).find(p => p.id === opts.id) : null;
    if (prior && prior.unitId === u.id && Number(prior.unitFactor) > 0) u = {...u, factor:Number(prior.unitFactor)};
    const quantityUnknown = !!input.quantityUnknown;
    const calc = computeAmounts({...input, unitFactor:u.factor}, it);
    if (calc.error) return {ok:false, error:calc.error};
    if (!calc.ok && !quantityUnknown) return {ok:false, error:'Enter any two of quantity, rate and total, or choose “Quantity unknown for now” to save this as incomplete.'};
    const warnings = warningList({...input, id:opts.id || input.id}, it, calc, state, opts.lastQuote);
    const incomplete = quantityUnknown || !calc.ok;
    const total = calc.total ?? num(input.total) ?? 0;
    const funding = normalizeFunding(state,input,total);
    if(!funding.ok) return funding;
    const supplierId = String(input.supplierId || '');
    const supplier = (state.khataParties || []).find(p => String(p.id) === supplierId);
    if (supplierId && !supplier) return {ok:false, error:'Choose a supplier already listed in Khata.'};
    if (!input.ownSeed && funding.ownerCreditAmount>0 && !supplierId) return {ok:false, error:'Choose a Khata supplier for the part of this purchase that you owe on credit.'};
    if (input.destination === 'store' && input.ownSeed) return {ok:false, error:'Farm-saved seed is valued when applied to a field; it is not a cash purchase into store.'};
    if (input.destination === 'store' && !incomplete && !calc.ok) return {ok:false, error:'Enter quantity and price details or mark quantity unknown.'};
    if (input.destination === 'field_now' && !incomplete && !(total > 0)) return {ok:false, error:'Enter the total or mark quantity unknown.'};
    if (input.destination === 'store' && !incomplete && !input.ownSeed) { const conflict=stockUnitConflict(state,it,input); if(conflict) return {ok:false, error:conflict}; }
    return {ok:true, item:it, unit:u, calc, warnings, status:incomplete?'incomplete':'complete', total:round(total,2), ...funding, supplier,
      destination:input.destination === 'store' ? 'store' : 'field_now', quantityUnknown, ownSeed:!!input.ownSeed};
  }

  // One product = one stock line. A purchase must land on the stock line the product already has, whether that line was linked
  // through the catalogue, restocked before, or typed in by hand as an opening balance. Only when none exists is a new one created.
  function stockKey(text) { return String(text||'').toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]+/g,' ').trim(); }
  function inventoryCategoryFor(it, input = {}) {
    return input.inventoryCategory||it.inventoryCategory||(input.category==='Spray'?'Pesticide':(input.category||(it.category==='Other input'?'Other':it.category)));
  }
  function findStockLine(state, it, inventoryCategory) {
    const lines=(state.inventory||[]).filter(x=>x&&x.category!=='Equipment');
    let hit=lines.find(x=>x.inputItemId===it.id);
    if(!hit&&it.legacyInventoryId) hit=lines.find(x=>String(x.id)===String(it.legacyInventoryId));
    if(hit) return hit;
    const key=stockKey(it.name); if(!key) return null;
    const same=lines.filter(x=>stockKey(x.name)===key&&(!x.category||!inventoryCategory||x.category===inventoryCategory||x.category==='Other'||inventoryCategory==='Other'));
    return same.find(x=>x.status!=='finished')||same[0]||null;
  }
  function stockUnitConflict(state, it, input) {
    const line=findStockLine(state,it,inventoryCategoryFor(it,input));
    const lineUnit=String(line?.unit||'').trim().toLowerCase(), itemUnit=String(it.baseUnit||'').trim().toLowerCase();
    if(!line||!lineUnit||!itemUnit||lineUnit===itemUnit) return '';
    return `Your stock already lists “${line.name}” in ${line.unit}, but this item is counted in ${it.baseUnit}. Restock it from the Inventory page so the quantity is added to the same stock line instead of creating a second one.`;
  }

  function applyStock(state, record, idFactory = makeId) {
    if (record.destination !== 'store' || record.status !== 'complete' || record.ownSeed) return null;
    const catalogueItem = item(record.itemId, state);
    let inv = catalogueItem ? findStockLine(state, catalogueItem, record.inventoryCategory) : state.inventory.find(x => x.inputItemId === record.itemId);
    if (inv && !inv.inputItemId) inv.inputItemId = record.itemId;   // remember the link so later purchases and edits find this line directly
    if (!inv) {
      inv = {id:idFactory(), inputItemId:record.itemId, name:record.itemName, category:record.inventoryCategory, status:'active', qty:0, unit:record.baseUnit, minQty:null, costPerUnit:null, purchaseDate:record.date, expiry:null, supplier:record.supplierName||'', notes:'', moves:[]};
      state.inventory.push(inv);
    }
    const oldQty = Math.max(0, Number(inv.qty) || 0), addQty = Number(record.baseQuantity) || 0;
    const oldCost = Number(inv.costPerUnit) || 0, addCost = Number(record.baseUnitRate) || 0;
    record.inventoryFundingBefore = Array.isArray(inv.fundingMix) ? inv.fundingMix.map(row=>({...row})) : null;
    const nextQty = oldQty + addQty;
    inv.costPerUnit = nextQty > 0 ? round(((oldQty * oldCost) + (addQty * addCost)) / nextQty, 6) : addCost;
    inv.qty = round((Number(inv.qty) || 0) + addQty, 4);
    inv.status = inv.qty > 0 ? 'active' : inv.status;
    inv.purchaseDate = record.date;
    if (record.supplierName) inv.supplier = record.supplierName;
    inv.moves = Array.isArray(inv.moves) ? inv.moves : [];
    const mix=Array.isArray(inv.fundingMix)?inv.fundingMix.map(row=>({...row})):[];
    if(oldQty>0&&!Array.isArray(inv.fundingMix)) mix.push({type:'unknown',partnerId:'',partnerName:'Not captured',amount:round(oldQty*oldCost,2)});
    const legacy=record.fundingModelV1?null:legacyFundingDetails(record,state);
    const incoming=record.fundingModelV1?record.fundingContributions:(legacy?.fundingContributions||[{type:'legacy',partnerId:'',partnerName:'Original payer details retained',amount:record.total}]);
    incoming.forEach(row=>{
      const key=`${row.type}:${row.partnerId||''}`; const found=mix.find(x=>`${x.type}:${x.partnerId||''}`===key);
      if(found) found.amount=round((Number(found.amount)||0)+(Number(row.amount)||0),2);
      else mix.push({...row,amount:round(Number(row.amount)||0,2)});
    });
    inv.fundingMix=mix.filter(row=>Number(row.amount)>0);
    inv.moves.push({id:idFactory(),date:record.date,type:'purchase',qty:addQty,enteredQuantity:record.quantity,enteredUnit:record.unitLabel,unitFactor:record.unitFactor,unitCost:addCost,total:record.total,
      ownerPaidAmount:record.ownerPaidAmount,ownerCreditAmount:record.ownerCreditAmount,partnerContributions:record.partnerContributions.map(row=>({...row})),fundingContributions:record.fundingContributions.map(row=>({...row})),fundingModelV1:record.fundingModelV1,inputPurchaseId:record.id,note:record.supplierName||'Input purchase'});
    record.inventoryItemId = inv.id;
    record.inventoryDelta = addQty;
    record.inventoryCostBefore = oldCost;
    return inv;
  }

  function makeRecord(state, input, normalized, opts = {}) {
    const it = normalized.item, calc = normalized.calc;
    const payerRows=(normalized.fundingContributions||[]).filter(row=>Number(row.amount)>0);
    const onlyPartner=payerRows.length===1&&payerRows[0].type==='partner'?payerRows[0].partnerId:'';
    const activityPaidBy=normalized.legacy?String(input.paidBy||'owner'):payerRows.length>1?'split':onlyPartner?'partner':'owner';
    const rec = {
      id:opts.id || input.id || makeId(), itemId:it.id, marketItemId:it.marketItemId || '', itemName:it.name, category:it.category,
      cropId:String(input.cropId || ''), crop:String(input.crop || ''), fieldIds:(input.fieldIds || []).map(String), fields:(input.fields || []).slice(), cycleId:String(input.cycleId || ''),
      activityType:String(input.activityType || input.category || ''), inventoryCategory:inventoryCategoryFor(it,input),
      quantity:calc.quantity ?? null, unitId:normalized.unit.id, unitLabel:normalized.unit.label, unitFactor:normalized.unit.factor,
      baseQuantity:calc.baseQuantity ?? null, baseUnit:it.baseUnit, rate:calc.rate ?? null, total:normalized.total,
      baseUnitRate:calc.baseUnitRate ?? null, marketUnitRate:calc.marketUnitRate ?? null, marketUnit:calc.marketUnit || it.quoteUnit || it.baseUnit,
      currency:input.currency||(typeof MARKET_INTEL !== 'undefined' && MARKET_INTEL.currency ? MARKET_INTEL.currency() : (typeof FARM_SETTINGS!=='undefined'?FARM_SETTINGS.get().currency:'PKR')),
      date:String(input.date || dateToday()), supplierId:normalized.supplier?.id || '', supplierName:normalized.supplier?.name || '', paidHow:normalized.paidHow,
      paidAmount:normalized.paidAmount, ownerPaidAmount:normalized.ownerPaidAmount, ownerCreditAmount:normalized.ownerCreditAmount,
      partnerContributions:normalized.partnerContributions.map(row=>({...row})), fundingContributions:normalized.fundingContributions.map(row=>({...row})), fundingModelV1:!normalized.legacy,
      supplierDue:normalized.ownerCreditAmount, dueDate:String(input.dueDate || ''), destination:normalized.destination, status:normalized.status,
      quantityUnknown:normalized.quantityUnknown, ownSeed:normalized.ownSeed, flags:normalized.warnings.map(w=>w.code), note:String(input.note || ''),
      legacyBackfill:!!input.legacyBackfill, activityId:String(input.activityId || ''), inventoryItemId:'', inventoryDelta:0, inventoryCostBefore:null,
      marketProfileKey:input.marketProfileKey||(typeof MARKET_INTEL !== 'undefined' && MARKET_INTEL.getMarketContext ? MARKET_INTEL.getMarketContext().marketProfileKey : ''),
      marketCountry:input.marketCountry||(typeof MARKET_INTEL!=='undefined'&&MARKET_INTEL.getMarketContext?MARKET_INTEL.getMarketContext().marketCountry:''),
      marketRegion:input.marketRegion||(typeof MARKET_INTEL!=='undefined'&&MARKET_INTEL.getMarketContext?MARKET_INTEL.getMarketContext().marketRegion:''),
      knowledgeRegionId:input.knowledgeRegionId||(typeof MARKET_INTEL!=='undefined'&&MARKET_INTEL.getMarketContext?MARKET_INTEL.getMarketContext().knowledgeRegionId:''),
      khataEntryIds:[], createdAt:opts.createdAt || new Date().toISOString(), updatedAt:new Date().toISOString(),
      ownerPct:Number(input.ownerPct ?? 50), partnerPct:Number(input.partnerPct ?? 50), paidBy:activityPaidBy, paidByPartnerId:String(onlyPartner||input.paidByPartnerId||''),
    };
    if (normalized.status === 'complete' && !normalized.ownSeed) applyStock(state, rec, opts.idFactory || makeId);
    if (it.lastPurchasedAt < rec.date) it.lastPurchasedAt = rec.date;
    if (rec.supplierId) it.lastSupplierId = rec.supplierId;
    return rec;
  }

  function applyPurchase(state, input, opts = {}) {
    const normalized = opts.normalized || normalizeDraft(state, input, opts);
    if (!normalized.ok) return normalized;
    if (normalized.warnings.length && !opts.confirmWarnings) return {ok:false, needsConfirmation:true, warnings:normalized.warnings, normalized};
    const rec = makeRecord(state, input, normalized, opts);
    state.inputPurchases.unshift(rec);
    return {ok:true, record:rec, normalized};
  }

  function reverseStock(state, rec) {
    if (!rec?.inventoryItemId || !(Number(rec.inventoryDelta) > 0)) return {ok:true};
    const inv = state.inventory.find(x => x.id === rec.inventoryItemId);
    if (!inv) return {ok:true};
    const moves=Array.isArray(inv.moves)?inv.moves:[];
    const sourceIndex=moves.findIndex(m=>m.inputPurchaseId===rec.id);
    const laterUse=sourceIndex>=0&&moves.slice(sourceIndex+1).some(m=>m.type==='use'||(m.type==='adjust'&&Number(m.qty)<0));
    if(laterUse) return {ok:false,error:'This stock has already been used. Keep the purchase record so the field-use cost and remaining stock stay consistent; correct it with a stock adjustment instead.'};
    const beforeQty = Number(inv.qty) || 0, delta = Number(rec.inventoryDelta) || 0;
    if(beforeQty+1e-8<delta) return {ok:false,error:'The remaining stock is lower than this purchase quantity. Reconcile the stock movements before changing this purchase.'};
    const oldAvg = Number(inv.costPerUnit) || 0, oldCost = Number(rec.baseUnitRate) || 0;
    const afterQty = round(beforeQty - delta, 4);
    const remainingValue = beforeQty * oldAvg - delta * oldCost;
    inv.qty = afterQty;
    inv.costPerUnit = afterQty > 0 ? round(remainingValue / afterQty, 6) : (rec.inventoryCostBefore ?? null);
    if(rec.inventoryFundingBefore) inv.fundingMix=rec.inventoryFundingBefore.map(row=>({...row}));
    else if(Array.isArray(inv.fundingMix)) inv.fundingMix=inv.fundingMix.map(row=>({...row,amount:round((Number(row.amount)||0)*(afterQty/Math.max(beforeQty,0.0001)),2)})).filter(row=>row.amount>0);
    inv.moves = (inv.moves || []).filter(m => m.inputPurchaseId !== rec.id);
    if (inv.qty <= 0) inv.status = 'finished';
    if (!state.inputPurchases.some(p => p.id !== rec.id && p.inventoryItemId === inv.id && p.status === 'complete')) inv.supplier = '';
    return {ok:true};
  }

  function removePurchase(state, id) {
    ensureState(state);
    const rec = state.inputPurchases.find(p => p.id === id);
    if (!rec) return null;
    const reversed=reverseStock(state, rec);
    if(reversed?.ok===false) return reversed;
    state.inputPurchases = state.inputPurchases.filter(p => p.id !== id);
    return rec;
  }

  function updatePurchase(state, id, input, opts = {}) {
    const old = state.inputPurchases.find(p => p.id === id);
    if (!old) return {ok:false,error:'Purchase record not found.'};
    const normalized = normalizeDraft(state, {...input,id}, {id, lastQuote:opts.lastQuote});
    if (!normalized.ok) return normalized;
    if (normalized.warnings.length && !opts.confirmWarnings) return {ok:false,needsConfirmation:true,warnings:normalized.warnings,normalized};
    const carry = {id:old.id, activityId:old.activityId, legacyBackfill:old.legacyBackfill, createdAt:old.createdAt, ownerPct:old.ownerPct, partnerPct:old.partnerPct, paidBy:old.paidBy, paidByPartnerId:old.paidByPartnerId,
      bankTransactionId:old.bankTransactionId,bankAccountId:old.bankAccountId,
      fundingModelV1:old.fundingModelV1,ownerPaidAmount:old.ownerPaidAmount,ownerCreditAmount:old.ownerCreditAmount,partnerContributions:old.partnerContributions,fundingContributions:old.fundingContributions,supplierDue:old.supplierDue,
      fieldIds:old.fieldIds,fields:old.fields,crop:old.crop,cropId:old.cropId,cycleId:old.cycleId,activityType:old.activityType,note:old.note,marketProfileKey:old.marketProfileKey,currency:old.currency,marketCountry:old.marketCountry,marketRegion:old.marketRegion,knowledgeRegionId:old.knowledgeRegionId};
    const reversed=reverseStock(state, old);
    if(reversed?.ok===false) return reversed;
    state.inputPurchases = state.inputPurchases.filter(p => p.id !== id);
    const rec = makeRecord(state,{...input,...carry},normalized,{...opts,id,createdAt:old.createdAt});
    if(normalized.legacy) {
      rec.fundingModelV1=!!old.fundingModelV1;
      ['ownerPaidAmount','ownerCreditAmount','partnerContributions','fundingContributions','supplierDue'].forEach(key=>{
        if(Object.prototype.hasOwnProperty.call(old,key)) rec[key]=old[key]; else delete rec[key];
      });
    }
    state.inputPurchases.unshift(rec);
    return {ok:true,record:rec,previous:old,normalized};
  }

  function activityDraft(type = actType) {
    if (!inputTypes.has(type)) return null;
    const wrap = document.getElementById('activity-input-purchase-fields');
    const mode = document.getElementById('apf-mode')?.value || 'purchase';
    if (mode !== 'purchase' || wrap?.classList.contains('hidden')) return null;
    return readForm('apf', type);
  }

  function formHtml(prefix, type, destination = 'field_now', inventoryId = '') {
    const rows = visibleCatalog(type);
    const itemOptions = rows.map(x => `<option value="${esc(x.id)}">${esc(x.name)}${x.variety?` · ${esc(x.variety)}`:''}</option>`).join('');
      const suppliers = (S.khataParties || []).slice().sort((a,b)=>a.name.localeCompare(b.name));
    const supplierOptions = suppliers.map(p => `<option value="${esc(p.id)}">${esc(p.name)}${p.type?` · ${esc(p.type)}`:''}</option>`).join('');
    const seed = type === 'Seed';
    return `<div class="ip-form">
      <section class="ip-section"><div class="ip-section-head"><span>01</span><div><b>Purchase details</b><small>Item, quantity, unit and bill amount</small></div></div>
      ${prefix==='apf'?`<div class="fg" id="${prefix}-mode-wrap"><label class="fl">Entry</label><select class="fsel" id="${prefix}-mode" onchange="INPUT_PURCHASES.setActivityMode(this.value)"><option value="purchase">New purchase details</option><option value="other">Existing stock or other field cost</option></select></div>`:''}
      <div class="fg"><label class="fl">Destination</label><select class="fsel" id="${prefix}-destination" onchange="INPUT_PURCHASES.setDestination(${jsq(prefix)},this.value)"><option value="field_now" ${destination==='field_now'?'selected':''}>Used on field now</option><option value="store" ${destination==='store'?'selected':''}>Into store</option></select><div style="font-size:12px;color:var(--g4);margin-top:3px">Stock purchases are charged to a crop only when stock is used.</div></div>
      <div class="fg"><label class="fl">Input item</label><select class="fsel" id="${prefix}-item" onchange="INPUT_PURCHASES.onItemChange(${jsq(prefix)})"><option value="">Choose from catalogue…</option>${itemOptions}</select><button class="btn-s" style="margin-top:5px" onclick="INPUT_PURCHASES.openCatalogModal(${jsq(type)},${jsq(prefix)})">＋ Add a catalogue item</button></div>
      <div class="frow"><div class="fg"><label class="fl">Quantity</label><input class="fi" type="number" inputmode="decimal" min="0" step="any" id="${prefix}-qty" oninput="INPUT_PURCHASES.recalculate(${jsq(prefix)})" placeholder="e.g. 2"></div><div class="fg"><label class="fl">Unit</label><select class="fsel" id="${prefix}-unit" onchange="INPUT_PURCHASES.recalculate(${jsq(prefix)})"><option value="">Choose item first</option></select></div></div>
      <div class="frow"><div class="fg"><label class="fl">Rate per selected unit (${esc(afmCurrencyLabel())})</label><input class="fi" type="number" inputmode="decimal" min="0" step="any" id="${prefix}-rate" oninput="INPUT_PURCHASES.recalculate(${jsq(prefix)},'rate')"></div><div class="fg"><label class="fl">Bill total (${esc(afmCurrencyLabel())})</label><input class="fi" type="number" inputmode="decimal" min="0" step="any" id="${prefix}-total" oninput="INPUT_PURCHASES.recalculate(${jsq(prefix)},'total')"></div></div>
      <div class="fg"><label style="display:flex;align-items:center;gap:7px;font-size:12px"><input type="checkbox" id="${prefix}-unknown" onchange="INPUT_PURCHASES.onUnknown(${jsq(prefix)})"> Quantity unknown for now — save as incomplete</label></div>
      <div class="frow"><div class="fg"><label class="fl">Date</label><input class="fi" type="date" id="${prefix}-date" value="${dateToday()}"></div><div class="fg"><label class="fl">Supplier / dealer in Khata</label><select class="fsel" id="${prefix}-supplier"><option value="">No supplier account</option>${supplierOptions}</select></div></div>
      </section>
      ${!_bankContext&&typeof bankOwnerMovementField==='function'?`<div id="${prefix}-bank-account-wrap" data-account-id=""></div>`:''}
      <section class="ip-section ip-funding-section"><div class="ip-section-head"><span>02</span><div><b>Who paid?</b><small>Enter actual amounts for this purchase</small></div></div>
      <div class="ip-funding-panel">
        <div class="ip-payer-row" id="${prefix}-payer-row" role="group" aria-label="Who paid">
          <button type="button" class="ip-payer-btn selected" data-val="owner" onclick="INPUT_PURCHASES.setPayerMode(${jsq(prefix)},'owner')">🧑 Owner paid</button>
          <button type="button" class="ip-payer-btn" data-val="partner" onclick="INPUT_PURCHASES.setPayerMode(${jsq(prefix)},'partner')">🤝 Partner paid</button>
          <button type="button" class="ip-payer-btn" data-val="joint" onclick="INPUT_PURCHASES.setPayerMode(${jsq(prefix)},'joint')">⚖️ Jointly paid</button>
        </div><input type="hidden" id="${prefix}-payer-mode" value="owner">
        <div class="ip-funding-note" id="${prefix}-payer-hint">The full bill is recorded as paid by you. Partner payments are recorded by person and stay separate from your supplier debt.</div>
        <div class="frow"><div class="fg" id="${prefix}-owner-paid-wrap"><label class="fl">You paid now (${esc(afmCurrencyLabel())})</label><input class="fi" type="number" inputmode="decimal" min="0" step="any" id="${prefix}-owner-paid" readonly oninput="INPUT_PURCHASES.markFundingEdited(${jsq(prefix)},'owner');INPUT_PURCHASES.autoOwnerFunding(${jsq(prefix)});INPUT_PURCHASES.updateFundingCheck(${jsq(prefix)})"></div><div class="fg" id="${prefix}-owner-credit-wrap"><label class="fl">Your supplier credit (${esc(afmCurrencyLabel())})</label><input class="fi" type="number" inputmode="decimal" min="0" step="any" id="${prefix}-owner-credit" oninput="INPUT_PURCHASES.markFundingEdited(${jsq(prefix)},'credit');INPUT_PURCHASES.autoOwnerFunding(${jsq(prefix)});INPUT_PURCHASES.updateFundingCheck(${jsq(prefix)})"></div></div>
        <div class="fg hidden" id="${prefix}-partner-wrap"><label class="fl">Partner contributions · amount only</label>${fundingRowsHtml(prefix)}</div><div class="fg" id="${prefix}-due-wrap"><label class="fl">Your credit due date</label><input class="fi" type="date" id="${prefix}-due"></div>
        <input type="hidden" id="${prefix}-preserve-legacy-funding" value="0"><div id="${prefix}-funding-check" class="sub" style="margin-top:4px"></div>
      </div></section>
      ${seed?`<label class="ip-own-seed"><input type="checkbox" id="${prefix}-own-seed" onchange="INPUT_PURCHASES.onOwnSeed(${jsq(prefix)})"><span><b>Farm-saved seed, valued in money</b><small>Priced at the market rate when sown. Use it only where seed is not taken back in grain (e.g. cotton). For wheat, rice etc. use Seed / grain (kg) instead.</small></span></label>`:''}
      <div id="${prefix}-status" class="ip-entry-status"></div>
    </div>`;
  }

  function renderActivityFields(type) {
    const host = document.getElementById('activity-input-purchase-fields');
    if (!host) return;
    const active = inputTypes.has(type);
    host.classList.toggle('hidden', !active);
    host.innerHTML = active ? formHtml('apf', type, 'field_now') : '';
    if (active) {
      const by = {Seed:'Seed',Fertilizer:'Fertilizer',Spray:'Spray'}[type];
      const amount = document.getElementById('amount-only-cost-row'); if (amount) amount.style.display='none';
      const paid = document.getElementById('paid-by-section'); if (paid) paid.classList.add('hidden');
      document.getElementById('stock-use-section')?.classList.add('hidden');
      applyDestinationUI('apf','field_now');
      if (_bankContext) {
        document.getElementById('apf-mode-wrap')?.classList.add('hidden');
        host.querySelector('.ip-funding-section')?.classList.add('hidden');
        const date = document.getElementById('apf-date'); if (date && _bankContext.date) date.value = _bankContext.date;
        const total = document.getElementById('apf-total'); if (total && _bankContext.amount && !total.value) total.value = _bankContext.amount;
      }
    } else {
      const amount = document.getElementById('amount-only-cost-row'); if (amount) amount.style.display='';
      document.getElementById('paid-by-section')?.classList.remove('hidden');
      applyDestinationUI('apf','field_now',true);
    }
  }

  function applyDestinationUI(prefix, destination, reset = false) {
    if (prefix !== 'apf') return;
    const store = !reset && destination === 'store';
    ['activity-field-context','activity-share-override','act-note-wrap'].forEach(id => document.getElementById(id)?.classList.toggle('hidden',store));
    ['stock-use-section','amount-only-cost-row'].forEach(id => { const el=document.getElementById(id); if(el) el.classList.toggle('hidden',store); });
    const payer=document.getElementById('paid-by-section');
    if(payer) payer.classList.toggle('hidden',store || (inputTypes.has(actType) && document.getElementById('apf-mode')?.value!=='other'));
    const stepTitle=document.getElementById('step2-title');
    if(stepTitle && inputTypes.has(actType)) stepTitle.textContent = store ? `${actType} purchase · Into store` : `${actType} · Select Fields`;
  }

  function setDestination(prefix, destination) {
    if (prefix === 'apf') applyDestinationUI(prefix,destination);
    if (prefix === 'ap') { const x=document.getElementById('ap-destination'); if(x) x.value=destination; }
    recalculate(prefix);
  }
  function setActivityMode(mode) {
    const isPurchase = mode === 'purchase';
    const host=document.getElementById('activity-input-purchase-fields');
    // Hide every purchase control except the Entry selector itself, otherwise there is no way back to "New purchase details".
    const modeWrap=document.getElementById('apf-mode-wrap');
    host?.querySelectorAll('.ip-form .fg, .ip-form .ip-funding-section, .ip-form .ip-own-seed, .ip-form .ip-entry-status').forEach(el=>{
      if(el===modeWrap||el.contains(modeWrap)) return;
      el.classList.toggle('hidden',!isPurchase);
    });
    const amount=document.getElementById('amount-only-cost-row'); if(amount) amount.style.display=isPurchase?'none':'';
    const stock=document.getElementById('stock-use-section'); if(stock) stock.classList.toggle('hidden',isPurchase);
    const wrap=document.getElementById('apf-destination')?.closest('.fg'); if(wrap) wrap.classList.toggle('hidden',!isPurchase);
    if(isPurchase) applyDestinationUI('apf',document.getElementById('apf-destination')?.value||'field_now');
    else applyDestinationUI('apf','field_now',true);
  }

  function onItemChange(prefix) {
    const it=item(document.getElementById(`${prefix}-item`)?.value);
    const unit=document.getElementById(`${prefix}-unit`); if(!unit) return;
    unit.innerHTML=it?unitsOf(it).map(u=>`<option value="${esc(u.id)}">${esc(u.label)}</option>`).join(''):'<option value="">Choose item first</option>';
    if(it) {
      const choices=unitsOf(it), pref=choices.find(u=>u.factor===it.marketUnitFactor) || choices[0];
      unit.value=pref?.id||choices[0]?.id||'';
      const supplier=document.getElementById(`${prefix}-supplier`); if(supplier && it.lastSupplierId) supplier.value=it.lastSupplierId;
      const quote=!(_historicalEntryForm&&prefix==='ap')&&it.marketItemId&&MARKET_INTEL.getInput(it.marketItemId);
      const rate=document.getElementById(`${prefix}-rate`);
      if(rate && quote?.price && !quote.currencyMismatch && quote.unit && normUnit(quote.unit)===normUnit(it.quoteUnit)) {
        const selected=unitFor(it,unit.value);
        const marketToSelected=Number(selected?.factor||1)/Number(it.marketUnitFactor||1);
        rate.value=round(Number(quote.price)*marketToSelected,4);
      }
    }
    recalculate(prefix);
  }

  function readForm(prefix, type = '') {
    const itemId=document.getElementById(`${prefix}-item`)?.value||'';
    const it=item(itemId);
    const unit=unitFor(it,document.getElementById(`${prefix}-unit`)?.value||'');
    const typeCategory={Seed:'Seed',Fertilizer:'Fertilizer',Spray:'Spray'}[type]||'';
    const input = {itemId,quantity:document.getElementById(`${prefix}-qty`)?.value||'',unitId:unit?.id||'',unitFactor:unit?.factor,
      rate:document.getElementById(`${prefix}-rate`)?.value||'',total:document.getElementById(`${prefix}-total`)?.value||'',quantityUnknown:document.getElementById(`${prefix}-unknown`)?.checked||false,
      destination:document.getElementById(`${prefix}-destination`)?.value||'field_now',date:document.getElementById(`${prefix}-date`)?.value||dateToday(),
      supplierId:document.getElementById(`${prefix}-supplier`)?.value||'',paidHow:document.getElementById(`${prefix}-paid-how`)?.value||'cash',paidAmount:document.getElementById(`${prefix}-paid`)?.value||'',
      ownerPaidAmount:document.getElementById(`${prefix}-owner-paid`)?.value,ownerCreditAmount:document.getElementById(`${prefix}-owner-credit`)?.value,
      partnerContributions:readPartnerFunding(prefix),dueDate:document.getElementById(`${prefix}-due`)?.value||'',
      preserveLegacyFunding:document.getElementById(`${prefix}-preserve-legacy-funding`)?.value==='1',
      bankAccountId:document.getElementById(`${prefix}-bank-account`)?.value||'',
      ownSeed:document.getElementById(`${prefix}-own-seed`)?.checked||false,category:typeCategory};
    if((prefix === 'ap' || prefix === 'apf') && _bankContext) {
      if(prefix === 'ap') input.destination = 'store';
      input.date = document.getElementById(`${prefix}-date`)?.value || _bankContext.date || dateToday();
      input.paidHow = 'cash';
      input.paidAmount = input.total;
      input.ownerPaidAmount = input.total;
      input.ownerCreditAmount = '0';
      input.partnerContributions = [];
      input.preserveLegacyFunding = false;
      input.ownSeed = false;
    }
    return input;
  }

  function recalculate(prefix, changed = '') {
    const input=readForm(prefix, prefix==='apf'?actType:''); const it=item(input.itemId);
    const status=document.getElementById(`${prefix}-status`); if(!it) { if(status) status.textContent='Select a catalog item first.'; updateFundingCheck(prefix); return; }
    const result=computeAmounts(input,it);
    const qty=document.getElementById(`${prefix}-qty`), rate=document.getElementById(`${prefix}-rate`), total=document.getElementById(`${prefix}-total`);
    const unknown=document.getElementById(`${prefix}-unknown`);
    if(changed!=='unknown'&&unknown&&[qty?.value,rate?.value,total?.value].filter(v=>num(v)!==null).length>=2) unknown.checked=false;
    if(result.ok) {
      if(changed==='rate' && total && num(qty?.value)>0) total.value=round((num(qty.value)||0)*result.rate,2);
      else if(changed==='total' && rate && num(qty?.value)>0) rate.value=round(result.total/num(qty.value),6);
      else { if(qty&&result.quantity!==null) qty.value=result.quantity; if(rate&&result.rate!==null) rate.value=result.rate; if(total&&result.total!==null) total.value=result.total; }
      if(prefix==='apf') { const money=document.getElementById('total-cost'); if(money) money.value=result.total; try{calcDistribution();}catch(_){ typeof afmLogHandled === 'function' && afmLogHandled('input-purchases:recalculate', _); } }
      if(status) status.textContent=`${round(result.baseQuantity,3)} ${it.baseUnit} · ${afmCurrencyLabel()} ${Number(result.baseUnitRate).toLocaleString()} per ${it.baseUnit}${result.mismatch?' · check: entered values do not multiply out':''}`;
    } else if (status) status.textContent=input.quantityUnknown?'Saved as incomplete; no stock or quote is created until details are added.':'Enter any two of quantity, rate and total, or mark quantity unknown.';
    autoOwnerFunding(prefix); updateFundingCheck(prefix);
  }

  function onUnknown(prefix) { recalculate(prefix,'unknown'); }
  function paymentModeChanged(prefix) {
    const mode=document.getElementById(`${prefix}-paid-how`)?.value;
    const wrap=document.getElementById(`${prefix}-paid-wrap`); if(wrap) wrap.style.display=mode==='part'?'':'none';
  }
  function onOwnSeed(prefix) {
    const checked=document.getElementById(`${prefix}-own-seed`)?.checked;
    const supplier=document.getElementById(`${prefix}-supplier`), dest=document.getElementById(`${prefix}-destination`), ownerPaid=document.getElementById(`${prefix}-owner-paid`), ownerCredit=document.getElementById(`${prefix}-owner-credit`);
    if(checked) { if(supplier) supplier.value=''; if(ownerPaid) ownerPaid.value='0'; if(ownerCredit) ownerCredit.value='0'; if(dest) dest.value='field_now'; setDestination(prefix,'field_now'); }
    recalculate(prefix);
  }

  function collectContext(prefix, type) {
    const draft=readForm(prefix,type);
    if(prefix==='apf') {
      const fields=Object.keys(selFields||{});
      draft.fieldIds=fields.map(String); draft.fields=fields.map(fid=>selFields[fid]?.name||fid);
      draft.crop=document.getElementById('act-crop-select')?.value||'';
      draft.activityType=type;
      draft.cropId=typeof afmCropIdFor==='function'?afmCropIdFor({crop:draft.crop}):'';
      draft.cycleId=document.getElementById('act-cycle-select')?.value||'';
      draft.ownerPct=afmClampPct(document.getElementById('act-owner-pct')?.value, 50);
      draft.partnerPct=afmClampPct(document.getElementById('act-partner-pct')?.value, 100-draft.ownerPct);
      draft.paidBy=actPaidBy;
      draft.paidByPartnerId=document.getElementById('act-paid-partner')?.value||'';
      draft.note=document.getElementById('act-note')?.value||'';
    }
    return draft;
  }

  function latestQuoteFor(it) { return it?.marketItemId&&typeof MARKET_INTEL!=='undefined'?MARKET_INTEL.getInput(it.marketItemId):null; }
  function setLinkedActivity(rec, input) {
    if(rec.destination!=='field_now' || rec.legacyBackfill || !(rec.total>0)) return;
    let act=rec.activityId&&S.activities.find(a=>a.id===rec.activityId);
    // A purchase that points to a ledger entry which no longer exists had that entry deleted on purpose. Editing the purchase must never bring the cost back.
    if(!act&&rec.activityId) return;
    const autoNote=()=>rec.ownSeed?`Own seed · market-valued at sowing${rec.quantity>0?` · ${rec.quantity} ${rec.unitLabel}`:''}`:(rec.quantity>0?`${rec.itemName} · ${rec.quantity} ${rec.unitLabel}`:rec.itemName);
    if(!act) {
      act={id:makeId(),type:rec.activityType||'Expense',fieldIds:rec.fieldIds||[],fields:rec.fields||[],crop:rec.crop||'',cropId:rec.cropId||'',cycleId:rec.cycleId||'',amount:rec.total,unit:'money',qty:rec.quantity,itemUnit:rec.unitLabel,itemId:rec.itemId,supplier:rec.supplierName||'',date:rec.date,note:rec.note||autoNote(),noteAuto:!rec.note,ownerPct:rec.ownerPct??50,partnerPct:rec.partnerPct??50,paidBy:rec.paidBy||'owner',paidByPartnerId:rec.paidByPartnerId||'',inputPurchaseId:rec.id,inputPurchaseDetails:{itemId:rec.itemId,quantity:rec.quantity,unit:rec.unitLabel,rate:rec.rate,total:rec.total,supplierId:rec.supplierId,status:rec.status,ownSeed:rec.ownSeed}};
      if(typeof syncCycleFromActivity==='function') syncCycleFromActivity(act);
      S.activities.unshift(act); rec.activityId=act.id;
    } else if(!rec.legacyBackfill) {
      act.amount=rec.total; act.date=rec.date; act.qty=rec.quantity; act.itemUnit=rec.unitLabel; act.itemId=rec.itemId; act.supplier=rec.supplierName||''; act.inputPurchaseId=rec.id;
      // keep the generated note in step with the purchase; a note the person wrote themselves is left alone
      if(act.noteAuto||!act.note||act.note.startsWith(`${rec.itemName} · `)) { act.note=rec.note||autoNote(); act.noteAuto=!rec.note; }
      act.inputPurchaseDetails={itemId:rec.itemId,quantity:rec.quantity,unit:rec.unitLabel,rate:rec.rate,total:rec.total,supplierId:rec.supplierId,status:rec.status,ownSeed:rec.ownSeed};
    }
    if(rec.fundingModelV1) {
      act.payerContributions=(rec.fundingContributions||[]).map(row=>({...row}));
      act.payerContributionsSnapshotV1=true;
      act.paidBy=rec.paidBy; act.paidByPartnerId=rec.paidByPartnerId||'';
      act.partnerSettlementBasisAmount=rec.total;
      act.partnerShares=typeof afmPartnerShareRows==='function'?afmPartnerShareRows(act,S):[];
      act.partnerSharesSnapshotV1=true;
    }
  }

  function syncSideEffects(rec, old = null) {
    if(old?.activityId && !old.legacyBackfill && old.destination==='field_now' && rec.destination==='store') {
      S.activities=S.activities.filter(a=>a.id!==old.activityId);
      if(typeof refreshCycleHarvestState==='function') refreshCycleHarvestState();
      rec.activityId='';
    }
    if(typeof MARKET_INTEL!=='undefined') {
      if(old) MARKET_INTEL.removeSourceQuote(old.id);
      if(rec.status==='complete'&&!rec.ownSeed&&rec.marketItemId) MARKET_INTEL.recordInputPurchaseQuote(rec.marketItemId,rec);
    }
    if(typeof khSyncInputPurchase==='function') {
      if(old) khSyncInputPurchase(null,old.id);
      if(rec.status==='complete'&&!rec.ownSeed) {
        const entryIds=khSyncInputPurchase(rec)||[];
        rec.khataEntryIds=entryIds;
      }
    }
    if(rec.destination==='field_now'&&rec.total>0) setLinkedActivity(rec,rec);
  }

  function commitDraft(input, opts = {}) {
    ensureState();
    const it=item(input.itemId);
    const normalized=normalizeDraft(S,input,{id:opts.id,lastQuote:latestQuoteFor(it)});
    if(!normalized.ok) return normalized;
    if(normalized.warnings.length&&!opts.confirmWarnings) return {ok:false,needsConfirmation:true,warnings:normalized.warnings,normalized};
    const prior=opts.id?(S.inputPurchases||[]).find(p=>String(p.id)===String(opts.id)):null;
    if(_bankContext) {
      if(typeof bankValidateInputPurchaseContext!=='function' || typeof bankCreateInputPurchaseTransaction!=='function') {
        return {ok:false,error:'Bank payment support is unavailable; the stock purchase was not recorded.'};
      }
      const bankCheck=bankValidateInputPurchaseContext(_bankContext,{...normalized,date:normalized.date||input.date});
      if(!bankCheck.ok) return bankCheck;
    }
    const bankAccountId=String(input.bankAccountId||'');
    const ownerBankAmount=input.ownSeed?0:Number(normalized.ownerPaidAmount)||0;
    const shouldSyncOwnerBank=!_bankContext
      && typeof bankApplyOwnerMovement==='function'
      && (prior?.bankTransactionId || (bankAccountId && ownerBankAmount>0));
    if(prior?.bankTransactionId&&!_bankContext&&!shouldSyncOwnerBank) {
      return {ok:false,error:'The linked bank payment cannot be updated; the purchase was not changed.'};
    }
    if(shouldSyncOwnerBank) {
      const bankCheck=bankApplyOwnerMovement(prior||{id:'pending-input-purchase'}, {
        linkType:'inputPurchase',accountId:ownerBankAmount>0?bankAccountId:'',amount:ownerBankAmount,
        date:normalized.date,description:`${normalized.itemName} purchase`,dryRun:true,
      });
      if(!bankCheck.ok) return bankCheck;
    }
    if(opts.id) {
      const result=updatePurchase(S,opts.id,input,{confirmWarnings:true,normalized,lastQuote:latestQuoteFor(it)});
      if(result.ok) {
        syncSideEffects(result.record,result.previous);
        if(shouldSyncOwnerBank) {
          const bankResult=bankApplyOwnerMovement(result.record,{
            linkType:'inputPurchase',accountId:ownerBankAmount>0?bankAccountId:'',amount:ownerBankAmount,
            date:result.record.date,description:`${result.record.itemName} purchase`,confirmed:true,
          });
          if(!bankResult.ok) return bankResult;
        } else if(result.record.bankTransactionId&&typeof bankSyncLinkedInputPurchase==='function'&&!bankSyncLinkedInputPurchase(result.record)) {
          return {ok:false,error:'The linked bank transaction could not be synchronized with this purchase.'};
        }
      }
      return result;
    }
    const result=applyPurchase(S,input,{confirmWarnings:true,normalized});
    if(!result.ok) return result;
    if(result.record.destination==='field_now'&&result.normalized.total>0) setLinkedActivity(result.record,input);
    syncSideEffects(result.record);
    if(_bankContext) {
      const bankResult=bankCreateInputPurchaseTransaction(result.record,_bankContext);
      if(!bankResult.ok) {
        const rollback=dropPurchase(result.record.id,{keepLedger:false});
        if(rollback?.ok===false) return {ok:false,error:`${bankResult.error} The incomplete purchase could not be removed: ${rollback.error}`};
        return bankResult;
      }
    } else if(shouldSyncOwnerBank) {
      const bankResult=bankApplyOwnerMovement(result.record,{
        linkType:'inputPurchase',accountId:ownerBankAmount>0?bankAccountId:'',amount:ownerBankAmount,
        date:result.record.date,description:`${result.record.itemName} purchase`,confirmed:true,
      });
      if(!bankResult.ok) {
        const rollback=dropPurchase(result.record.id,{keepLedger:false});
        if(rollback?.ok===false) return {ok:false,error:`${bankResult.error} The incomplete purchase could not be removed: ${rollback.error}`};
        return bankResult;
      }
    }
    return result;
  }

  function confirmAndCommit(input, opts = {}) {
    let result=commitDraft(input,opts);
    if(result.needsConfirmation) {
      const msgs=result.warnings.map(w=>`• ${w.message}`).join('\n');
      if(!confirm(`Please check this purchase:\n\n${msgs}\n\nSave it anyway?`)) return {ok:false,cancelled:true};
      result=commitDraft(input,{...opts,confirmWarnings:true});
    }
    return result;
  }

  // A second tap on Save a moment after the first must not record the same purchase (and add its stock) twice.
  let lastSubmit={sig:'',at:0};
  function repeatedSubmit(input) {
    const sig=JSON.stringify([input.itemId,input.date,input.quantity,input.rate,input.total,input.destination,input.supplierId,input.fieldIds,input.ownerPaidAmount,input.partnerContributions]);
    const now=Date.now(), repeated=sig===lastSubmit.sig&&now-lastSubmit.at<2500;
    lastSubmit={sig,at:now};
    return repeated;
  }
  function saveActivityPurchase() {
    const input=collectContext('apf',actType);
    if(repeatedSubmit(input)) return {ok:false,duplicate:true};
    if(!input.itemId) { toast('Choose an input from the catalogue.'); return {ok:false}; }
    if(input.destination==='field_now' && !input.fieldIds.length) { toast('Select at least one field for an input used now.'); return {ok:false}; }
    if(input.destination==='field_now' && typeof confirmActivityCycleLink==='function' && !confirmActivityCycleLink(input.fieldIds,input.crop,input.date,input.cycleId)) return {ok:false,cancelled:true};
    const bankContext=_bankContext;
    const result=confirmAndCommit(input);
    if(result.ok) {
      save(); closeModalAct();
      if(bankContext) {
        refreshViews(); showPage('bank-statement');
        if(typeof bankSelectAccount==='function') bankSelectAccount(bankContext.accountId);
        if(typeof bankRenderDashboardBalance==='function') bankRenderDashboardBalance();
        toast(input.destination==='store'?'Stock purchase and bank payment recorded; crop expense will be recorded when the item is used.':'Input use and bank payment recorded.');
      } else if(input.destination==='store') { refreshViews(); toast(result.record.status==='incomplete'?'Saved as incomplete; no stock or quote added.':'Purchase added to store. Crop costs are recorded when used.'); showPage('inventory'); }
      else { renderLedger(); renderDash(); toast(result.record.status==='incomplete'?'Field cost saved with incomplete purchase details.':'Input use and purchase details saved.'); }
    } else if(result.error) toast(`⚠️ ${result.error}`);
    return result;
  }

  function openModal(options = {}) {
    _historicalEntryForm=!!options.backfill;
    const old=options.id?S.inputPurchases.find(p=>p.id===options.id):null;
    _bankContext=options.bankContext || null;
    ensureState();
    const oldType=old?.activityType||({Seed:'Seed',Fertilizer:'Fertilizer',Micronutrient:'Fertilizer',Pesticide:'Spray',Other:'Other input'}[old?.category]||'All inputs');
    const type=old?oldType:(options.type || 'All inputs');
    document.getElementById('generic-modal-title').textContent=options.id?'Edit input purchase':'Record input purchase';
    const host=document.getElementById('generic-modal-body');
    host.innerHTML=formHtml('ap',type,options.destination||old?.destination||'store');
    document.getElementById('generic-modal-body').insertAdjacentHTML('beforeend',`<div class="ip-form-actions"><button class="btn-p" onclick="INPUT_PURCHASES.saveModal(${jsq(options.id||'')})">${options.id?'Save changes':'Save purchase'}</button><button class="btn-s" onclick="${_bankContext?'INPUT_PURCHASES.cancelBankPurchase()':'closeGenericModal()'}">Cancel</button></div>`);
    if(_bankContext) {
      const bank=typeof bankAccount==='function'?bankAccount(_bankContext.accountId):null;
      const destination=document.getElementById('ap-destination')?.closest('.fg');
      if(destination) destination.style.display='none';
      const funding=document.querySelector('#generic-modal-body .ip-funding-section');
      if(funding) funding.style.display='none';
      const info=document.createElement('div');
      info.className='settlement-detail-muted';
      info.textContent=`Payment from ${bank?.name || 'selected bank account'} · ${fmtDate(_bankContext.date || dateToday())}. This adds stock now; the farm expense is recorded when the item is used.`;
      host.insertBefore(info,host.firstChild);
      const date=document.getElementById('ap-date'); if(date) date.value=_bankContext.date||dateToday();
      const total=document.getElementById('ap-total'); if(total&&_bankContext.suggestedTotal) total.value=_bankContext.suggestedTotal;
    }
    if(old) {
      const set=(id,v)=>{const x=document.getElementById(`ap-${id}`);if(x&&v!==undefined&&v!==null)x.value=v;};
      set('item',old.itemId); onItemChange('ap'); set('qty',old.quantity); set('unit',old.unitId); set('rate',old.rate); set('total',old.total); set('date',old.date); set('supplier',old.supplierId); set('paid-how',old.paidHow); set('paid',old.paidAmount); set('destination',old.destination);
      set('due',old.dueDate);
      const preserve=document.getElementById('ap-preserve-legacy-funding');
      if(old.fundingModelV1) {
        set('owner-paid',old.ownerPaidAmount); set('owner-credit',old.ownerCreditAmount);
        const host=document.getElementById('ap-partner-funding-rows'); if(host) host.outerHTML=fundingRowsHtml('ap',old.partnerContributions||[]);
      } else {
        const details=legacyFundingDetails(old);
        if(details.available) {
          set('owner-paid',details.ownerPaidAmount); set('owner-credit',details.ownerCreditAmount);
          const host=document.getElementById('ap-partner-funding-rows'); if(host) host.outerHTML=fundingRowsHtml('ap',details.partnerContributions||[]);
        }
        if(preserve) preserve.value='1';
      }
      if(document.getElementById('ap-owner-paid')) { const o=document.getElementById('ap-owner-paid'); o.dataset.manual=old.fundingModelV1?'1':''; if(old.fundingModelV1) o.dataset.anchor='owner'; }
      setPayerMode('ap',inferPayerMode('ap'),{keep:true});
      if(old.quantityUnknown) document.getElementById('ap-unknown').checked=true;
      if(old.ownSeed && document.getElementById('ap-own-seed')) document.getElementById('ap-own-seed').checked=true;
      const bankWrap=document.getElementById('ap-bank-account-wrap');
      if(bankWrap) {
        const linkedAccount=old.bankAccountId || S.bankTransactions?.find(tx=>String(tx.id)===String(old.bankTransactionId))?.accountId || '';
        bankWrap.dataset.linked=old.bankTransactionId?'1':'0';
        bankWrap.dataset.accountId=linkedAccount;
      }
      recalculate('ap'); updateFundingCheck('ap');
    } else if(options.itemId) {
      const sel=document.getElementById('ap-item'); if(sel){sel.value=options.itemId;onItemChange('ap');}
    }
    document.getElementById('generic-modal').classList.remove('hidden');
  }

  function openAddChoice() {
    document.getElementById('generic-modal-title').textContent='Add to Inventory';
    document.getElementById('generic-modal-body').innerHTML=`<div style="font-size:12px;color:var(--g4);line-height:1.5;margin-bottom:10px">Record all bought consumable stock through the shared purchase form so units, funders and your supplier credit stay linked. Use the inventory form for equipment or stock already on hand when you started.</div><button class="btn-p" onclick="INPUT_PURCHASES.openModal({destination:'store'})">Record a stock purchase</button><button class="btn-s" onclick="closeGenericModal();INPUT_PURCHASES.openModal({destination:'store',type:'Other input'})">Other stock purchase</button><button class="btn-s" onclick="openInventoryModal()">Equipment or opening stock</button><button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
    document.getElementById('generic-modal').classList.remove('hidden');
  }

  function ensureInventoryCatalogLink(inv) {
    if(!inv) return null;
    if(inv.inputItemId) {
      const linked=item(inv.inputItemId);
      if(linked) {
        const packLabel=String(inv.purchaseUnitLabel||inv.packLabel||'').trim(), packFactor=Number(inv.purchaseUnitFactor||inv.packFactor)||0;
        if(packLabel&&packFactor>0) {
          linked.baseUnit=String(inv.unit||linked.baseUnit||'unit').trim()||'unit';
          linked.units=[{id:'base',label:linked.baseUnit,factor:1},...(linked.units||[]).filter(unit=>!['base','unit','pack'].includes(unit.id)),{id:'pack',label:packLabel,factor:packFactor}];
        }
        return syncAllowedUnits(linked,inv);
      }
    }
    const categories={Seed:'Seed',Fertilizer:'Fertilizer',Pesticide:'Spray',Other:'Other input'};
    const type=categories[inv.category]||(inv.category==='Equipment'?null:'Other input'); if(!type) return null;
    ensureState();
    const id=`input-legacy-inventory-${String(inv.id).replace(/[^a-zA-Z0-9_-]/g,'_')}`;
    const existing=S.inputCatalog.find(x=>x.id===id);
    if(existing) { inv.inputItemId=existing.id; return syncAllowedUnits(existing,inv); }
    const baseUnit=String(inv.unit||'unit').trim()||'unit';
    const category=type==='Spray'?'Pesticide':type;
    const packLabel=String(inv.purchaseUnitLabel||inv.packLabel||'').trim();
    const packFactor=Number(inv.purchaseUnitFactor||inv.packFactor)||0;
    const units=[{id:'base',label:baseUnit,factor:1}];
    if(packLabel&&packFactor>0) units.push({id:'pack',label:packLabel,factor:packFactor});
    let marketItemId=`legacy_inventory_${String(inv.id).replace(/[^a-zA-Z0-9_-]/g,'_')}`;
    if(typeof MARKET_INTEL!=='undefined'&&MARKET_INTEL.ensureInputItem) marketItemId=MARKET_INTEL.ensureInputItem({id:marketItemId,label:inv.name,unit:`per ${baseUnit}`,category,emoji:type==='Seed'?'🌱':'🧪',inputCatalogId:id});
    const linked={id,marketItemId,kind:'legacy_inventory',legacyInventoryId:String(inv.id),inventoryCategory:inv.category,name:String(inv.name||'Inventory input'),category,aliases:[],baseUnit,units,marketUnitFactor:1,quoteUnit:baseUnit,active:true,lastPurchasedAt:'',lastSupplierId:''};
    syncAllowedUnits(linked,inv);
    S.inputCatalog.push(linked); inv.inputItemId=id; save();
    return linked;
  }
  // The inventory item's own choice of farm units carries over to its purchase-catalogue twin.
  function syncAllowedUnits(linked,inv) {
    if(Array.isArray(inv.allowedUnits)) linked.allowedUnits=inv.allowedUnits.slice(); else delete linked.allowedUnits;
    return linked;
  }

  function openRestock(inventoryId) {
    const inv=(S.inventory||[]).find(x=>String(x.id)===String(inventoryId)); if(!inv) return false;
    if(inv.category!=='Equipment') {
      const linked=ensureInventoryCatalogLink(inv);
      if(!linked) { toast('Could not link this stock item to the input catalogue.'); return false; }
      const type=inv.category==='Pesticide'?'Spray':inv.category==='Seed'||inv.category==='Fertilizer'?inv.category:'Other input';
      openModal({destination:'store',itemId:linked.id,type});
      return true;
    }
    return false;
  }

  function saveModal(id = '') {
    const old=id&&S.inputPurchases.find(p=>p.id===id);
    const selectedItem=item(document.getElementById('ap-item')?.value);
    const input=readForm('ap',old?.activityType||selectedItem?.category||'');
    if(old?.legacyBackfill&&input.destination!=='field_now') { toast('Backfilled historical field costs must stay linked to their original field activity.'); return {ok:false}; }
    if(!id&&repeatedSubmit(input)) return {ok:false,duplicate:true};
    const bankContext=_bankContext;
    const result=confirmAndCommit(input,id?{id}:{});
    if(result.ok) {
      _bankContext=null;
      save(); closeGenericModal(); refreshViews();
      if(bankContext&&typeof bankSelectAccount==='function') { bankSelectAccount(bankContext.accountId); if(typeof bankRenderDashboardBalance==='function') bankRenderDashboardBalance(); }
      if(typeof afmHistoryReturnIfAny==='function') afmHistoryReturnIfAny(result.record.id);
      toast(bankContext?'Stock purchase and bank payment recorded; crop expense will be recorded when the item is used.':result.record.status==='incomplete'?'Saved as incomplete; no stock or quote added.':'Purchase saved.');
    }
    else if(result.error) toast(`⚠️ ${result.error}`);
    return result;
  }

  function cancelBankPurchase() { _bankContext=null; closeGenericModal(); }
  function setBankContext(context) { _bankContext=context||null; }

  function openCatalogModal(type = 'Other input', prefix = 'ap') {
    _catalogReturnDestination=prefix==='apf'?(document.getElementById('apf-destination')?.value||'field_now'):'store';
    const cats = type==='Seed'?['Seed']:type==='Fertilizer'?['Fertilizer','Micronutrient']:type==='Spray'?['Pesticide']:CATEGORIES;
    document.getElementById('generic-modal-title').textContent='Add a catalogue item';
    document.getElementById('generic-modal-body').innerHTML=`<div class="fg"><label class="fl">Category</label><select class="fsel" id="ipc-category">${cats.map(c=>`<option>${esc(c)}</option>`).join('')}</select></div>
      ${type==='Seed'?`<div class="fg"><label class="fl">Crop</label><select class="fsel" id="ipc-crop"><option value="">Choose crop…</option>${(S.crops||[]).map(c=>`<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select></div><div class="fg"><label class="fl">Variety / local name</label><input class="fi" id="ipc-variety" placeholder="e.g. variety or farmer-saved"></div><div class="frow"><div class="fg"><label class="fl">Pack label</label><input class="fi" id="ipc-pack-label" value="50 kg bag"></div><div class="fg"><label class="fl">Pack weight (kg)</label><input class="fi" id="ipc-pack-factor" type="number" min="0.001" step="any" value="50"></div></div><div class="fg"><label style="display:flex;align-items:center;gap:7px;font-size:12px"><input type="checkbox" id="ipc-treated"> Treated seed</label></div>`:`<div class="fg"><label class="fl">Item name and formulation</label><input class="fi" id="ipc-name" placeholder="Exact product/formulation"></div><div class="frow"><div class="fg"><label class="fl">Base unit</label><select class="fsel" id="ipc-base"><option>kg</option><option>litre</option><option>pack</option><option>unit</option><option>hour</option><option>day</option></select></div><div class="fg"><label class="fl">Purchase pack label</label><input class="fi" id="ipc-pack-label" placeholder="e.g. 10 kg bag"></div><div class="fg"><label class="fl">Pack size in base units</label><input class="fi" id="ipc-pack-factor" type="number" min="0.001" step="any" value="1"></div></div>`}
      <button class="btn-p mt8" onclick="INPUT_PURCHASES.saveCatalogItem(${jsq(type)},${jsq(prefix)})">Add item</button><button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
    document.getElementById('generic-modal').classList.remove('hidden');
  }

  function saveCatalogItem(type, prefix = 'ap') {
    const bankContext=prefix==='ap'?_bankContext:null;
    const category=document.getElementById('ipc-category')?.value||type;
    let name='', variety='', cropId='', baseUnit='kg', unitLabel='', factor=1, treated=false;
    if(type==='Seed') {
      cropId=document.getElementById('ipc-crop')?.value||''; const crop=(S.crops||[]).find(c=>String(c.id)===String(cropId));
      variety=document.getElementById('ipc-variety')?.value.trim()||''; unitLabel=document.getElementById('ipc-pack-label')?.value.trim()||'50 kg bag'; factor=Number(document.getElementById('ipc-pack-factor')?.value)||50; treated=!!document.getElementById('ipc-treated')?.checked; baseUnit='kg';
      if(!crop) { toast('Choose a crop for this seed.'); return; }
      name=`${crop.name} seed${variety?` · ${variety}`:''} · ${unitLabel}${treated?' · treated':' · untreated'}`;
    } else {
      name=document.getElementById('ipc-name')?.value.trim()||''; baseUnit=document.getElementById('ipc-base')?.value||'unit'; unitLabel=document.getElementById('ipc-pack-label')?.value.trim()||baseUnit; factor=Number(document.getElementById('ipc-pack-factor')?.value)||1;
    }
    if(!name||!(factor>0)) { toast('Enter the item name and a valid pack size.'); return; }
    ensureState();
    const normalizedName=norm(name);
    const duplicate=S.inputCatalog.find(x=>x.active!==false&&[x.name,...(x.aliases||[])].some(n=>{const a=norm(n);return a===normalizedName||(a.length>=3&&normalizedName.includes(a))||(normalizedName.length>=3&&a.includes(normalizedName));}));
    if(duplicate) {
      if(!confirm(`A similar catalogue item already exists: ${duplicate.name}. Use that item instead?`)) return;
      if(prefix==='apf') { closeGenericModal(); renderActivityFields(type); setDestination('apf',_catalogReturnDestination); const sel=document.getElementById('apf-item'); if(sel){sel.value=duplicate.id;onItemChange('apf');} }
      else openModal({destination:'store',type,itemId:duplicate.id,...(bankContext?{bankContext}:{})});
      return;
    }
    const id=`input-custom-${makeId()}`;
    let marketItemId=id.replace(/[^a-zA-Z0-9_-]/g,'_');
    if(typeof MARKET_INTEL!=='undefined'&&MARKET_INTEL.ensureInputItem) marketItemId=MARKET_INTEL.ensureInputItem({id:marketItemId,label:name,unit:`per ${baseUnit}`,category,emoji:category==='Seed'?'🌱':'🧪',inputCatalogId:id});
    const it={id,marketItemId,kind:'custom',name,category,aliases:[],baseUnit,units:[{id:baseUnit,label:baseUnit,factor:1},{id:'pack',label:unitLabel,factor}],marketUnitFactor:1,quoteUnit:baseUnit,cropId,variety,packLabel:unitLabel,packFactor:factor,treated,active:true,lastPurchasedAt:'',lastSupplierId:''};
    S.inputCatalog.push(it); save(); closeGenericModal();
    if(prefix==='apf') { closeGenericModal(); renderActivityFields(type); setDestination('apf',_catalogReturnDestination); const sel=document.getElementById('apf-item'); if(sel){sel.value=id;onItemChange('apf');} }
    else { openModal({destination:'store',type:category,...(bankContext?{bankContext}:{})}); const sel=document.getElementById('ap-item'); if(sel){sel.value=id;onItemChange('ap');} }
    if(typeof MARKET_INTEL!=='undefined') MARKET_INTEL.renderFullPage('market-page-body');
  }

  function listIncomplete() {
    ensureState();
    return S.inputPurchases.filter(p=>p.status==='incomplete').length;
  }
  function renderLegacyBackfill() {
    ensureState();
    const legacy=(S.activities||[]).filter(a=>['Seed','Fertilizer','Spray'].includes(a.type)&&!a.inputPurchaseId&&!a.inputPurchaseDetails&&String(a.date||'')>=`${new Date().getFullYear()-2}-01-01`);
    const pending=legacy.slice().sort((a,b)=>(b.date||'').localeCompare(a.date||''));
    return `<div class="hf-sect">Input purchase details & history</div>
      ${listIncomplete()?`<div class="hf-owe">${listIncomplete()} incomplete input purchase(s). They are excluded from price history and stock until you add details.</div>`:''}
      <div style="font-size:12px;color:var(--g4);margin:4px 0 8px">Older amount-only entries are left unchanged. Add details using the original date; backfill creates no second crop cost.</div>
      ${pending.map(a=>`<div class="hf-card"><div style="display:flex;justify-content:space-between;gap:8px"><b>${esc(a.type)} · ${esc((a.fields||[]).join(', ')||'Field activity')}</b><span>${esc(a.date||'')}</span></div><div class="sub">${esc(a.crop||'')} · ${esc(afmCurrencyLabel())} ${Number(a.amount||0).toLocaleString()}</div><button class="edit-btn" onclick="INPUT_PURCHASES.beginBackfill(${jsq(a.id)})">＋ Add details</button></div>`).join('')||'<div class="cpl-empty">No recent amount-only Seed, Fertilizer or Spray entries.</div>'}`;
  }

  async function beginBackfill(activityId) {
    S.dataMeta=S.dataMeta&&typeof S.dataMeta==='object'?S.dataMeta:{};
    if(!S.dataMeta.inputBackfillBackupDone) {
      if(typeof exportData!=='function') { toast('Export a farm backup before adding historical input details.'); return; }
      const ok=await exportData();
      if(ok) { S.dataMeta.inputBackfillBackupDone=true; save(); }
      else if(!confirm('A backup could not be saved on this device. Continue adding details without a fresh backup?')) { toast('Backfill was not opened. Save a backup, then try again.'); return; }
    }
    openBackfill(activityId);
  }

  function openBackfill(activityId) {
    const act=S.activities.find(a=>a.id===activityId); if(!act) return;
    const type=act.type;
    openModal({destination:'field_now',type,backfill:true});
    document.getElementById('ap-date').value=act.date||dateToday();
    document.getElementById('ap-total').value=Number(act.amount)||'';
    document.getElementById('ap-unknown').checked=true;
    document.getElementById('ap-destination').value='field_now';
    document.getElementById('generic-modal-title').textContent='Add details to existing field cost';
    const btn=document.querySelector('#generic-modal-body button[onclick^="INPUT_PURCHASES.saveModal"]');
    if(btn) btn.setAttribute('onclick',`INPUT_PURCHASES.saveBackfill('${activityId}')`);
  }
  function openActivityDetails(activityId) {
    const act=S.activities.find(a=>a.id===activityId); if(!act) return;
    if(act.inputPurchaseId) return editPurchase(act.inputPurchaseId);
    return beginBackfill(activityId);
  }
  function saveBackfill(activityId) {
    const act=S.activities.find(a=>a.id===activityId); if(!act) return;
    if(act.inputPurchaseId&&S.inputPurchases.some(p=>p.id===act.inputPurchaseId)) { toast('This entry already has purchase details.'); return; }   // never attach a second purchase to one cost
    const input=readForm('ap',act.type); input.legacyBackfill=true; input.activityId=act.id; input.fieldIds=act.fieldIds||[]; input.fields=act.fields||[]; input.crop=act.crop||''; input.cropId=act.cropId||''; input.cycleId=act.cycleId||''; input.total=act.amount;
    const result=confirmAndCommit(input);
    if(result.ok) { result.record.legacyBackfill=true; result.record.activityId=act.id; act.inputPurchaseId=result.record.id; act.inputPurchaseDetails={itemId:result.record.itemId,quantity:result.record.quantity,unit:result.record.unitLabel,rate:result.record.rate,total:result.record.total,supplierId:result.record.supplierId,status:result.record.status}; save(); closeGenericModal(); MARKET_INTEL.renderFullPage('market-page-body'); toast('Details attached; original field cost was preserved.'); }
    else if(result.error) toast(`⚠️ ${result.error}`);
  }

  function refreshViews() { if(typeof afmRefreshInventoryViews==='function') afmRefreshInventoryViews(); else { renderInventory(); if(typeof MARKET_INTEL!=='undefined') MARKET_INTEL.renderFullPage('market-page-body'); } }
  function editPurchase(id) { const old=S.inputPurchases.find(p=>p.id===id); openModal({id,backfill:!!old?.legacyBackfill,type:old?.activityType||'Other input'}); }
  // The one place a purchase is taken apart: stock, quote, Khata entries and every ledger link go together, so nothing is left behind.
  // keepLedger:true leaves the linked ledger entry as a plain amount-only cost; false removes it as well (used when that entry is what the person deleted).
  function dropPurchase(id, { keepLedger = true } = {}) {
    const rec=S.inputPurchases.find(p=>p.id===id); if(!rec) return {ok:true,record:null};
    const removed=removePurchase(S,id);
    if(removed?.ok===false) return removed;
    if(typeof MARKET_INTEL!=='undefined') MARKET_INTEL.removeSourceQuote(id);
    if(typeof khSyncInputPurchase==='function') khSyncInputPurchase(null,id);
    if(keepLedger) S.activities.filter(a=>a.inputPurchaseId===id).forEach(a=>{delete a.inputPurchaseId;delete a.inputPurchaseDetails;});
    else { S.activities=S.activities.filter(a=>a.inputPurchaseId!==id); if(typeof refreshCycleHarvestState==='function') refreshCycleHarvestState(); }
    return {ok:true,record:rec};
  }
  function deletePurchase(id) {
    const rec=S.inputPurchases.find(p=>p.id===id); if(!rec) return;
    if(rec.bankTransactionId) { toast('Delete this stock purchase from its linked bank transaction so the bank and inventory records stay together.'); return; }
    if(!confirm(`Delete ${rec.itemName} purchase from ${rec.date}?${rec.destination==='store'?' Stock will be adjusted.':''} Any linked field activity remains as its original amount-only cost.`)) return;
    const removed=dropPurchase(id);
    if(removed?.ok===false) { toast(`⚠️ ${removed.error}`); return; }
    save(); refreshViews(); if(typeof afmHistoryReturnIfAny==='function') afmHistoryReturnIfAny(id); toast('Purchase removed; linked legacy cost retained.');
  }

  function purchaseReportRows() {
    ensureState();
    if(typeof afmEnsureMoveIds==='function') afmEnsureMoveIds();
    const rows=[];
    (S.inputPurchases||[]).filter(p=>p.status!=='deleted').forEach(p=>{
      const details=legacyFundingDetails(p,S), currency=p.currency||afmCurrencyLabel();
      const payer=details.legacyPayer||p.paidBy||'';
      let funding='';
      if(p.fundingModelV1) funding=[`You paid ${currency} ${Number(p.ownerPaidAmount||0).toLocaleString()}`,`Your supplier credit ${currency} ${Number(p.ownerCreditAmount||0).toLocaleString()}`,...(p.partnerContributions||[]).map(x=>`${x.partnerName||((S.partners||[]).find(v=>String(v.id)===String(x.partnerId))?.name)||'Partner'} paid ${currency} ${Number(x.amount||0).toLocaleString()}`)].filter((x,i)=>i>1||Number(i===0?p.ownerPaidAmount:p.ownerCreditAmount)>0).join(' · ');
      else if(details.available) funding=[details.ownerPaidAmount?`You paid ${currency} ${Number(details.ownerPaidAmount).toLocaleString()}`:'',details.ownerCreditAmount?`Your credit ${currency} ${Number(details.ownerCreditAmount).toLocaleString()}`:'',...(details.partnerContributions||[]).map(x=>`${x.partnerName||'Partner'} paid ${currency} ${Number(x.amount||0).toLocaleString()}`)].filter(Boolean).join(' · ');
      if(!funding) {
        const partnerName=(S.partners||[]).find(x=>String(x.id)===String(details.legacyPartnerId||p.paidByPartnerId||''))?.name||'Partner';
        funding=payer?`${payer==='owner'?'You paid':payer==='partner'?`${partnerName} paid`:'Split payer (saved)'}${details.legacyPaidAmount?` · ${currency} ${Number(details.legacyPaidAmount).toLocaleString()}`:''}`:'Original payment detail retained';
      }
      const costShare=`Owner ${Number(p.ownerPct??50)}% · Partner ${Number(p.partnerPct??50)}%`;
      rows.push({id:`ip:${p.id}`,source:'Input purchase',purchaseId:p.id,date:p.date||'',item:p.itemName||'Input item',enteredQuantity:p.quantity??'',enteredUnit:p.unitLabel||'',baseQuantity:p.baseQuantity??'',baseUnit:p.baseUnit||'',total:Number(p.total)||0,currency,unitCost:Number(p.baseUnitRate)||0,supplier:p.supplierName||'',whoPaid:funding,costShare,location:p.destination==='store'?'Inventory':'Field',fields:(p.fields||[]).join(', '),crop:p.crop||'',status:p.status||'complete',legacy:!p.fundingModelV1});
    });
    (S.inventory||[]).forEach(inv=>(inv.moves||[]).filter(m=>m.type==='purchase'&&!m.inputPurchaseId).forEach(m=>{
      const isOpening=/opening stock/i.test(String(m.note||''))||!!inv.openingBalance;
      const total=isOpening?0:(Number(m.total)||((Number(m.qty)||0)*(Number(m.unitCost)||0)));
      const currency=m.currency||afmCurrencyLabel();
      const partners=(m.partnerContributions||[]).map(x=>`${x.partnerName||((S.partners||[]).find(p=>String(p.id)===String(x.partnerId))?.name)||'Partner'} paid ${currency} ${Number(x.amount||0).toLocaleString()}`);
      const whoPaid=isOpening?'Opening-stock valuation; no cash payment recorded':m.fundingModelV1?[m.ownerPaidAmount?`You paid ${currency} ${Number(m.ownerPaidAmount).toLocaleString()}`:'',m.ownerCreditAmount?`Your supplier credit ${currency} ${Number(m.ownerCreditAmount).toLocaleString()}`:'',...partners].filter(Boolean).join(' · '):m.paidBy?`${m.paidBy==='owner'?'You paid':m.paidBy==='partner'?'Partner paid':'Split payer (saved)'}`:'Original payer details retained';
      rows.push({id:`move:${inv.id}:${m.id||m.date}`,invId:inv.id,moveId:m.id||'',source:isOpening?'Opening balance':'Inventory movement',purchaseId:'',date:m.date||'',item:inv.name||'Inventory item',enteredQuantity:m.enteredQuantity??m.qty??'',enteredUnit:m.enteredUnit||inv.unit||'',baseQuantity:Number(m.qty)||0,baseUnit:inv.unit||'',total,currency,unitCost:Number(m.unitCost)||0,supplier:m.supplier||inv.supplier||'',whoPaid:whoPaid||'Original payer details retained',costShare:'',location:isOpening?'Opening balance':'Inventory',fields:'',crop:'',status:isOpening?'opening':'complete',legacy:!m.fundingModelV1});
    }));
    (S.activities||[]).filter(a=>!a.inputPurchaseId&&!a.inputPurchaseDetails&&!a.inventoryUse&&afmIsMoneyActivityCompat(a)&&(['Seed','Fertilizer','Spray','Expense','Other input'].includes(a.type)||a.itemId||a.itemName||a.qty||a.itemUnit)).forEach(a=>{
      const details=legacyFundingDetails(a,S), currency=a.currency||afmCurrencyLabel(), payer=details.legacyPayer||a.paidBy||'';
      const legacyPartner=(S.partners||[]).find(x=>String(x.id)===String(details.legacyPartnerId||a.paidByPartnerId||''))?.name||'Partner';
      const savedFunding=details.available?[
        details.ownerPaidAmount?`You paid ${currency} ${Number(details.ownerPaidAmount).toLocaleString()}`:'',
        details.ownerCreditAmount?`Your supplier credit ${currency} ${Number(details.ownerCreditAmount).toLocaleString()}`:'',
        ...(details.partnerContributions||[]).map(x=>`${x.partnerName||'Partner'} paid ${currency} ${Number(x.amount||0).toLocaleString()}`)
      ].filter(Boolean).join(' · '):'';
      const whoPaid=savedFunding|| (payer?`${payer==='owner'?'You paid':payer==='partner'?`${legacyPartner} paid`:'Split payer (saved)'}${details.legacyPaidAmount?` · ${currency} ${Number(details.legacyPaidAmount).toLocaleString()}`:''}`:'Original payment detail retained');
      const farmWide=a.allocationScope==='farm'||a.farmWide===true;
      rows.push({id:`act:${a.id}`,source:farmWide?'Farm-wide expense':'Field expense',purchaseId:'',date:a.date||'',item:a.itemName||a.item||a.note||a.type||'Expense',enteredQuantity:a.qty??a.quantity??'',enteredUnit:a.itemUnit||a.unitLabel||'',baseQuantity:a.baseQuantity??'',baseUnit:a.baseUnit||'',total:Number(a.amount)||0,currency,unitCost:Number(a.baseUnitRate)||0,supplier:a.supplier||a.supplierName||'',whoPaid,costShare:`Owner ${Number(a.ownerPct??50)}% · Partner ${Number(a.partnerPct??50)}%`,location:farmWide?'Farm-wide overhead':'Field',fields:farmWide?'':(a.fields||[]).join(', '),crop:a.crop||'',status:'legacy',legacy:true,category:a.expenseCategory||''});
    });
    return rows.sort((a,b)=>(b.date||'').localeCompare(a.date||'')||a.item.localeCompare(b.item));
  }

  function afmIsMoneyActivityCompat(activity) { return !!(activity&&(activity.isMoney===true||activity.unit==='money')); }
  function filteredPurchaseReportRows() {
    const rows=purchaseReportRows(), itemFilter=document.getElementById('pr-item')?.value||'', from=document.getElementById('pr-from')?.value||'', to=document.getElementById('pr-to')?.value||'';
    return rows.filter(row=>(!itemFilter||row.item===itemFilter)&&(!from||row.date>=from)&&(!to||row.date<=to));
  }
  function refreshPurchaseReport() {
    const host=document.getElementById('inv-purchase-report');
    if(host) host.innerHTML=renderPurchaseLedger();
  }
  function renderPurchaseLedger() {
    const rows=purchaseReportRows(), itemFilter=document.getElementById('pr-item')?.value||'', from=document.getElementById('pr-from')?.value||'', to=document.getElementById('pr-to')?.value||'';
    const names=[...new Set(rows.map(row=>row.item))].sort((a,b)=>a.localeCompare(b));
    const selected=rows.filter(row=>(!itemFilter||row.item===itemFilter)&&(!from||row.date>=from)&&(!to||row.date<=to));
    const sums=new Map(); selected.filter(row=>row.status!=='opening').forEach(row=>sums.set(row.currency,(sums.get(row.currency)||0)+row.total));
    const totalLabel=[...sums].map(([code,value])=>`${code} ${value.toLocaleString()}`).join(' · ')||`${afmCurrencyLabel()} 0`;
    const cards=selected.map(row=>{
      const entered=row.enteredQuantity!==''?`${Number(row.enteredQuantity).toLocaleString()} ${row.enteredUnit}`:'—';
      const stock=row.baseQuantity!==''?`${Number(row.baseQuantity).toLocaleString()} ${row.baseUnit}`:'—';
      const total=row.status==='opening'?'Opening value only':`${esc(row.currency)} ${Number(row.total).toLocaleString()}`;
      const unitCost=row.unitCost?`${esc(row.currency)} ${Number(row.unitCost).toLocaleString()} / ${esc(row.baseUnit||'unit')}`:'—';
      return `<article class="pr-card"><div class="pr-card-top"><div class="pr-title-block"><time>${esc(row.date||'Date not set')}</time><h4>${esc(row.item)}</h4><p>${esc(row.source)}${row.crop?` · ${esc(row.crop)}`:''}${row.fields?` · ${esc(row.fields)}`:''}</p></div><div class="pr-total">${total}</div></div>
        <div class="pr-facts"><div><small>Bought</small><b>${esc(entered)}</b></div><div><small>Stock equivalent</small><b>${esc(stock)}</b></div><div><small>Cost per unit</small><b>${unitCost}</b></div></div>
        <div class="pr-funding"><small>Funding recorded</small><p>${esc(row.whoPaid||'Original payment detail retained')}</p>${row.costShare?`<span>${esc(row.costShare)}</span>`:''}</div>
        <div class="pr-card-foot"><span>${esc(row.location)}${row.status==='incomplete'?' · Incomplete':''}</span><span>${esc(row.supplier||'No supplier')}</span>${row.purchaseId?`<button class="pr-edit" onclick="INPUT_PURCHASES.editPurchase(${jsq(row.purchaseId)})">Edit</button><button class="pr-edit pr-del" onclick="INPUT_PURCHASES.deletePurchase(${jsq(row.purchaseId)})">Delete</button>`:row.moveId?`<button class="pr-edit" onclick="openEditInventoryMove(${jsq(row.invId)},${jsq(row.moveId)},'ledger')">Edit</button><button class="pr-edit pr-del" onclick="deleteInventoryMove(${jsq(row.invId)},${jsq(row.moveId)},'ledger')">Delete</button>`:''}</div></article>`;
    }).join('');
    return `<section class="pr-wrap" aria-label="Purchase by item report"><header class="pr-summary"><div><span>TRANSACTION HISTORY</span><h3>Purchases by item</h3><p>${selected.length} matching record${selected.length===1?'':'s'}</p></div><strong>${esc(totalLabel)}</strong></header>
      <div class="pr-filters"><label class="pr-filter-field">Item<select class="fsel" id="pr-item" onchange="INPUT_PURCHASES.refreshPurchaseReport()"><option value="">All items</option>${names.map(name=>`<option value="${esc(name)}" ${name===itemFilter?'selected':''}>${esc(name)}</option>`).join('')}</select></label><div class="pr-date-filters"><label class="pr-filter-field">From<input class="fi" type="date" id="pr-from" value="${esc(from)}" onchange="INPUT_PURCHASES.refreshPurchaseReport()"></label><label class="pr-filter-field">To<input class="fi" type="date" id="pr-to" value="${esc(to)}" onchange="INPUT_PURCHASES.refreshPurchaseReport()"></label></div></div>
      <div class="pr-export"><button type="button" onclick="INPUT_PURCHASES.exportPurchaseReport('pdf')"><span>▤</span>PDF</button><button type="button" onclick="INPUT_PURCHASES.exportPurchaseReport('xlsx')"><span>▦</span>Excel</button><button type="button" onclick="INPUT_PURCHASES.exportPurchaseReport('jpg')"><span>▧</span>Image</button><p>Save to your phone or share the report, including through WhatsApp.</p></div>
      <div class="pr-report" id="purchase-report-sheet"><div class="pr-report-head"><b>Villicus · Purchase history</b><span>${selected.length} records · ${esc(totalLabel)}</span></div><div class="pr-list" aria-live="polite">${cards||'<div class="pr-empty"><b>No matching records</b><span>Change the item or date filters to see purchases.</span></div>'}</div></div></section>`;
  }

  async function exportPurchaseReport(format) {
    const rows=filteredPurchaseReportRows();
    if(!rows.length) { toast('No purchase records match the selected filter.'); return false; }
    const host=document.getElementById('purchase-report-sheet');
    try {
      if(window.afmLoadLib) await window.afmLoadLib(format==='xlsx'?'xlsx':format==='pdf'?'pdf':'canvas');
      const filename=`villicus-purchases-${dateToday()}.${format}`;
      if(format==='xlsx') {
        if(typeof XLSX==='undefined') throw new Error('Excel export library is unavailable.');
        const data=rows.map(({id,purchaseId,legacy,...row})=>row), wb=XLSX.utils.book_new(), ws=XLSX.utils.json_to_sheet(data);
        XLSX.utils.book_append_sheet(wb,ws,'Purchases by item');
        const blob=new Blob([XLSX.write(wb,{bookType:'xlsx',type:'array'})],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
        return await saveFileToDevice(blob,filename,'Purchase report saved. Share it from the system share sheet.');
      }
      if(format==='pdf') {
        if(!window.jspdf?.jsPDF) throw new Error('PDF export library is unavailable.');
        const doc=new window.jspdf.jsPDF({orientation:'landscape',unit:'mm',format:'a4'}), widths=[20,43,27,32,24,27,30,74], headers=['Date','Item','Bought qty/unit','Stock qty/unit','Bill total','Cost/base unit','Supplier','Funding · cost share'];
        const drawHead=()=>{doc.setFillColor(26,58,26);doc.rect(0,0,297,16,'F');doc.setTextColor(255,255,255);doc.setFontSize(12);doc.text('Villicus · Purchase by Item',10,10);doc.setFontSize(7);let x=10,y=23;doc.setFillColor(46,125,50);doc.rect(10,18,277,7,'F');headers.forEach((h,i)=>{doc.text(h,x+1,y);x+=widths[i];});doc.setTextColor(25,35,25);return 28;};
        let y=drawHead(); doc.setFontSize(6.5); doc.setFont('helvetica','normal');
        rows.forEach(row=>{
          const vals=[row.date,row.item,`${row.enteredQuantity} ${row.enteredUnit}`,`${row.baseQuantity} ${row.baseUnit}`,row.status==='opening'?'Opening value only':`${row.currency} ${Number(row.total).toLocaleString()}`,row.unitCost?`${row.currency} ${row.unitCost} / ${row.baseUnit}`:'',row.supplier,row.whoPaid+(row.costShare?` · ${row.costShare}`:'')];
          const lines=vals.map((value,i)=>doc.splitTextToSize(String(value||''),widths[i]-2)), height=Math.max(6,...lines.map(x=>x.length*3.1));
          if(y+height>198){doc.addPage();y=drawHead();}
          let x=10; lines.forEach((line,i)=>{doc.text(line,x+1,y);x+=widths[i];}); doc.setDrawColor(220,226,220);doc.line(10,y+height-2,287,y+height-2); y+=height;
        });
        return await saveFileToDevice(doc.output('blob'),filename,'Purchase report saved. Share it from the system share sheet.');
      }
      if(format==='jpg') {
        if(typeof html2canvas==='undefined'||!host) throw new Error('Image export library or report view is unavailable.');
        const oldMaxHeight=host.style.maxHeight, oldOverflow=host.style.overflow;
        const list=host.querySelector('.pr-list'), oldListMaxHeight=list?.style.maxHeight||'', oldListOverflow=list?.style.overflow||'';
        const actionCells=[...host.querySelectorAll('th:last-child,td:last-child')], oldDisplays=actionCells.map(cell=>cell.style.display);
        host.style.maxHeight='none'; host.style.overflow='visible';
        if(list) { list.style.maxHeight='none'; list.style.overflow='visible'; }
        actionCells.forEach(cell=>cell.style.display='none');
        let canvas;
        try { canvas=await html2canvas(host,{backgroundColor:'#ffffff',scale:1.5,useCORS:true}); }
        finally { host.style.maxHeight=oldMaxHeight; host.style.overflow=oldOverflow; if(list){list.style.maxHeight=oldListMaxHeight;list.style.overflow=oldListOverflow;} actionCells.forEach((cell,index)=>cell.style.display=oldDisplays[index]); }
        const blob=await (await fetch(canvas.toDataURL('image/jpeg',0.92))).blob();
        return await saveFileToDevice(blob,filename,'Purchase report image saved. Share it from the system share sheet.');
      }
      throw new Error('Unsupported export format.');
    } catch(error) { toast(`⚠️ Purchase report export failed: ${error?.message||error}`); return false; }
  }

  function addDays(date, days) { const d=new Date(`${date}T00:00:00`); d.setDate(d.getDate()+days); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; }
  function nextWeekday(from, weekday, includeToday = true) {
    const base=new Date(`${from}T00:00:00`), target=Number(weekday);
    if(!Number.isInteger(target)||target<0||target>6) return from;
    let delta=(target-base.getDay()+7)%7;
    if(!includeToday&&delta===0) delta=7;
    return addDays(from,delta);
  }
  function priceRoundReminder() { return (S.reminders||[]).find(r=>r.priceRoundReminder) || null; }
  function setPriceReminderDate(dueDate) {
    if(!Array.isArray(S.reminders)) S.reminders=[];
    const meta=S.priceRoundMeta||{};
    let rem=priceRoundReminder();
    if(!rem) {
      rem={id:makeId(),priceRoundReminder:true,title:'Weekly Market Price Round',dueDate,priority:'Normal',note:'Verify local prices for planned inputs in Market Prices.',done:false,ts:Date.now()};
      S.reminders.unshift(rem);
    } else {
      rem.title='Weekly Market Price Round'; rem.dueDate=dueDate; rem.priority='Normal'; rem.note='Verify local prices for planned inputs in Market Prices.'; rem.done=false;
    }
    meta.nextDueDate=dueDate;
    S.priceRoundMeta=meta;
    return rem;
  }
  function advancePriceReminder() {
    const meta=S.priceRoundMeta||{};
    if(!meta.enabled) return '';
    const current=priceRoundReminder()?.dueDate||'';
    const base=current>dateToday()?current:dateToday();
    const next=nextWeekday(base,Number(meta.weekday),false);
    setPriceReminderDate(next);
    return next;
  }
  function onPriceReminderDone(reminderId) {
    const rem=priceRoundReminder();
    if(!rem||String(rem.id)!==String(reminderId)) return false;
    advancePriceReminder();
    save();
    return true;
  }
  function disablePriceRounds() {
    if(S.priceRoundMeta) S.priceRoundMeta.enabled=false;
    const rem=priceRoundReminder();
    if(rem) S.reminders=S.reminders.filter(r=>r.id!==rem.id);
    save();
  }
  function marketRoundStatus() {
    ensureState(); const meta=S.priceRoundMeta||{};
    if(!meta.enabled||!meta.startedAt) return {enabled:false,missed:0,stale:false};
    const today=dateToday(), step=7; let missed=0;
    for(let due=meta.startedAt; due<=today; due=addDays(due,step)) {
      const round=S.priceRounds.find(r=>r.scheduledDate===due);
      if(round?.status==='completed') continue;
      if(round?.status==='skipped'||due<today) missed++;
    }
    const fallbackWeekday=Number.isInteger(Number(meta.weekday))?Number(meta.weekday):new Date(`${meta.startedAt}T00:00:00`).getDay();
    return {enabled:true,missed,stale:missed>=2,startedAt:meta.startedAt,weekday:fallbackWeekday,nextDueDate:meta.nextDueDate||meta.startedAt};
  }
  function priceRoundCandidates() {
    ensureState(); const today=dateToday(), end=addDays(today,60), ids=new Set();
    (S.cropSeasonPlans||[]).forEach(plan=>{
      if(!plan.sowDate||plan.sowDate<today||plan.sowDate>end) return;
      (plan.rows||[]).filter(r=>!r.skip).forEach(r=>{
        let id=r.marketItemId||'';
        if(!id&&r.knowledgePriceKey&&typeof MARKET_INTEL!=='undefined') id=MARKET_INTEL.getKnowledgeQuote(r.knowledgePriceKey)?.itemId||'';
        const def=typeof MARKET_INTEL!=='undefined'&&MARKET_INTEL.listPriceItems?MARKET_INTEL.listPriceItems('input').find(x=>String(x.id)===String(id)):null;
        if(def) ids.add(String(def.id));
      });
    });
    (S.inventory||[]).filter(inv=>inv.minQty!==null&&inv.minQty!==undefined&&Number(inv.qty)<=Number(inv.minQty)&&inv.inputItemId).forEach(inv=>{
      const it=item(inv.inputItemId); if(it?.marketItemId) ids.add(String(it.marketItemId));
    });
    return [...ids].map(id=>{
      const listed=MARKET_INTEL.listPriceItems('input').find(x=>String(x.id)===String(id));
      const it=S.inputCatalog.find(x=>String(x.marketItemId)===String(id));
      return listed?{id,label:listed.label,unit:listed.unit,quote:listed.quote,catalogItem:it||null}:null;
    }).filter(Boolean).sort((a,b)=>a.label.localeCompare(b.label));
  }
  function scheduledRoundDate() {
    const meta=S.priceRoundMeta||{}; if(!meta.startedAt) return dateToday();
    const today=dateToday();
    if(today<meta.startedAt) return meta.startedAt;
    const elapsed=Math.max(0,Math.floor((new Date(`${today}T00:00:00`)-new Date(`${meta.startedAt}T00:00:00`))/86400000));
    return addDays(meta.startedAt,Math.floor(elapsed/7)*7);
  }
  function currentPriceRound(create = true) {
    const meta=S.priceRoundMeta||{};
    if(meta.enabled) {
      if(!Number.isInteger(Number(meta.weekday))||Number(meta.weekday)<0||Number(meta.weekday)>6) meta.weekday=new Date(`${meta.startedAt||dateToday()}T00:00:00`).getDay();
      if(!priceRoundReminder()) setPriceReminderDate(meta.nextDueDate||scheduledRoundDate());
    }
    ensureState(); const date=scheduledRoundDate(); let round=S.priceRounds.find(x=>x.scheduledDate===date);
    if(!round&&create&&S.priceRoundMeta?.enabled) {
      const candidateItemIds=priceRoundCandidates().map(x=>x.id);
      round={id:makeId(),scheduledDate:date,dueDate:date,status:'open',candidateItemIds,responses:[],createdAt:new Date().toISOString()};
      if(!candidateItemIds.length&&date<=dateToday()) { round.status='completed'; round.completedAt=new Date().toISOString(); }
      S.priceRounds.unshift(round); save();
    }
    if(round&&round.status==='open'&&!(round.responses||[]).length) {
      const next=priceRoundCandidates().map(x=>x.id);
      if(JSON.stringify(next.slice().sort())!==JSON.stringify((round.candidateItemIds||[]).slice().sort())) round.candidateItemIds=next;
      if(!next.length&&date<=dateToday()) { round.status='completed'; round.completedAt=new Date().toISOString(); advancePriceReminder(); save(); }
    }
    return round||null;
  }
  function enablePriceRounds(weekday) {
    ensureState();
    const day=Number.isInteger(Number(weekday))?Number(weekday):new Date(`${dateToday()}T00:00:00`).getDay();
    const start=nextWeekday(dateToday(),day,true);
    S.priceRoundMeta={...(S.priceRoundMeta||{}),enabled:true,startedAt:start,frequencyDays:7,weekday:day};
    setPriceReminderDate(start);
    currentPriceRound(true); save(); MARKET_INTEL.renderFullPage('market-page-body'); toast(`Weekly Price Round set for ${WEEKDAYS[day]}.`);
  }
  function setPriceRoundWeekday(weekday) {
    const day=Number(weekday); if(!Number.isInteger(day)||day<0||day>6) return false;
    const start=nextWeekday(dateToday(),day,true);
    S.priceRoundMeta={...(S.priceRoundMeta||{}),enabled:true,startedAt:start,frequencyDays:7,weekday:day,nextDueDate:start};
    setPriceReminderDate(start); currentPriceRound(true); save();
    MARKET_INTEL.renderFullPage('market-page-body'); toast(`Price Round schedule restarted for ${WEEKDAYS[day]}; prior rounds remain in history.`);
    return true;
  }
  function saveRoundItem(itemId) {
    const round=currentPriceRound(true); if(!round) return;
    const listed=MARKET_INTEL.listPriceItems('input').find(x=>String(x.id)===String(itemId)); if(!listed) return;
    const action=document.getElementById(`pr-action-${itemId}`)?.value||'same';
    const supplierId=document.getElementById(`pr-supplier-${itemId}`)?.value||'';
    const supplier=(S.khataParties||[]).find(p=>String(p.id)===supplierId);
    const source=document.getElementById(`pr-source-${itemId}`)?.value.trim()||'Local price check';
    const date=document.getElementById(`pr-date-${itemId}`)?.value||dateToday();
    let price=Number(listed.quote?.price)||0;
    if(action==='new') price=Number(document.getElementById(`pr-price-${itemId}`)?.value)||0;
    if(action==='same'&&(!(price>0)||listed.quote?.currencyMismatch)) { toast('No usable current quote to carry forward; enter a new price.'); return; }
    if(action==='new'&&!(price>0)) { toast('Enter the new verified price.'); return; }
    const response={itemId:String(itemId),answer:action,date,source,supplierId,supplierName:supplier?.name||'',price:action==='not_available'?null:price,unit:listed.quote?.unit||listed.unit||'',recordedAt:new Date().toISOString()};
    if(action!=='not_available') {
      MARKET_INTEL.recordRoundQuote(itemId,{price,date,unit:response.unit,supplierId,supplierName:response.supplierName,note:source,sourceRecordId:`${round.id}:${itemId}`});
      const it=S.inputCatalog.find(x=>String(x.marketItemId)===String(itemId)); if(it&&supplierId) it.lastSupplierId=supplierId;
    }
    round.responses=(round.responses||[]).filter(x=>String(x.itemId)!==String(itemId)); round.responses.push(response);
    const required=round.candidateItemIds||[];
    round.status=required.every(id=>round.responses.some(x=>String(x.itemId)===String(id)))?'completed':'open';
    if(round.status==='completed') { round.completedAt=new Date().toISOString(); advancePriceReminder(); }
    save(); MARKET_INTEL.renderFullPage('market-page-body'); toast(action==='not_available'?'Availability recorded.':'Price round answer saved.');
  }
  function skipPriceRound() {
    const round=currentPriceRound(true); if(!round) return;
    if(!confirm('Mark this week’s round skipped? Forecasts will show the missed-round count.')) return;
    round.status='skipped'; round.skippedAt=new Date().toISOString(); advancePriceReminder(); save(); MARKET_INTEL.renderFullPage('market-page-body');
  }
  function renderPriceRound() {
    ensureState(); const meta=S.priceRoundMeta||{}, status=marketRoundStatus();
    const stale=status.stale?`<div class="hf-owe" style="border-color:#f59e0b;background:#fffbeb;color:#92400e"><b>${status.missed} weekly Price Rounds missed.</b> Market-dependent forecasts are marked stale until verified prices are entered.</div>`:'';
    if(!meta.enabled) return `<div class="hf-sect">Weekly Price Round</div>${stale}<div style="font-size:12px;color:var(--g4);margin-bottom:7px">Manual local checks only. Price-source automation is paused pending source audit.</div><div class="fg"><label class="fl">Fixed weekly check day</label><select class="fsel" id="pr-weekday">${WEEKDAYS.map((d,i)=>`<option value="${i}" ${i===new Date(`${dateToday()}T00:00:00`).getDay()?'selected':''}>${d}</option>`).join('')}</select></div><button class="btn-s" onclick="INPUT_PURCHASES.enablePriceRounds(document.getElementById('pr-weekday').value)">Enable weekly Price Round and reminder</button>`;
    const round=currentPriceRound(true); if(!round) return '';
    const candidates=priceRoundCandidates().filter(x=>(round.candidateItemIds||[]).includes(x.id));
    const parties=(S.khataParties||[]).slice().sort((a,b)=>a.name.localeCompare(b.name));
    const rows=candidates.map(x=>{
      const saved=(round.responses||[]).find(r=>r.itemId===x.id); const supplier=saved?.supplierId||x.catalogItem?.lastSupplierId||'';
      const actions=[['same','Same price verified'],['new','New price'],['not_available','Not available']];
      return `<div class="hf-card"><div style="display:flex;justify-content:space-between;gap:8px"><b>${esc(x.label)}</b><span>${esc(x.unit||'')}</span></div><div class="sub">Last quote: ${x.quote?.price?`${esc(x.quote.currency||afmCurrencyLabel())} ${Number(x.quote.price).toLocaleString()} · ${esc(x.quote.date||'')} · ${esc(x.quote.source||'manual')}`:'none'}</div>
        <div class="frow"><div class="fg"><label class="fl">This round</label><select class="fsel" id="pr-action-${esc(x.id)}" onchange="document.getElementById(${jsq('pr-price-wrap-' + x.id)}).style.display=this.value==='new'?'':'none'">${actions.map(([v,l])=>`<option value="${v}" ${saved?.answer===v?'selected':''}>${l}</option>`).join('')}</select></div><div class="fg" id="pr-price-wrap-${esc(x.id)}" style="display:${saved?.answer==='new'?'':'none'}"><label class="fl">Price (${esc(afmCurrencyLabel())})</label><input class="fi" type="number" min="0" step="any" id="pr-price-${esc(x.id)}" value="${saved?.answer==='new'?saved.price:''}"></div></div>
        <div class="frow"><div class="fg"><label class="fl">Source / dealer</label><input class="fi" id="pr-source-${esc(x.id)}" value="${esc(saved?.source||'Local dealer / shop')}"></div><div class="fg"><label class="fl">Khata supplier (optional)</label><select class="fsel" id="pr-supplier-${esc(x.id)}"><option value="">Not linked</option>${parties.map(p=>`<option value="${esc(p.id)}" ${String(p.id)===String(supplier)?'selected':''}>${esc(p.name)}</option>`).join('')}</select></div><div class="fg"><label class="fl">Checked on</label><input class="fi" type="date" id="pr-date-${esc(x.id)}" value="${esc(saved?.date||dateToday())}"></div></div>
        <button class="edit-btn" onclick="INPUT_PURCHASES.saveRoundItem(${jsq(x.id)})">Save answer</button>${saved?`<span style="font-size:12px;color:var(--gm);margin-left:6px">Saved: ${esc(saved.answer.replace('_',' '))}</span>`:''}</div>`;
    }).join('');
    return `<div class="hf-sect">Weekly Price Round · ${esc(WEEKDAYS[Number(meta.weekday)]||'')}</div>${stale}<div class="fg"><label class="fl">Fixed check day · reminder next due ${esc(S.priceRoundMeta.nextDueDate||round.scheduledDate)}</label><select class="fsel" onchange="INPUT_PURCHASES.setPriceRoundWeekday(this.value)">${WEEKDAYS.map((d,i)=>`<option value="${i}" ${i===Number(meta.weekday)?'selected':''}>${d}</option>`).join('')}</select></div><div style="font-size:12px;color:var(--g4);margin:4px 0 8px">Only inputs linked to a plan starting within 60 days or a below-minimum linked stock item appear here. Answers are manual and no prices are fetched.</div>${rows||'<div class="cpl-empty">No linked inputs are planned in the next 60 days and no linked stock is below minimum.</div>'}<div class="btns"><button class="btn-s" onclick="INPUT_PURCHASES.skipPriceRound()">Skip this round</button><button class="del-btn" onclick="if(confirm('Pause weekly price checks?'))INPUT_PURCHASES.disablePriceRounds()">Pause weekly checks</button></div>`;
  }

  return {ensureState,item,visibleCatalog,computeAmounts,warningList,normalizeDraft,applyPurchase,updatePurchase,removePurchase,reverseStock,isInputType:type=>inputTypes.has(type),
    renderActivityFields,activityDraft,readForm,collectContext,recalculate,onItemChange,onUnknown,paymentModeChanged,onOwnSeed,setDestination,setActivityMode,
    setPayerMode,inferPayerMode,markFundingEdited,autoOwnerFunding,updateFundingCheck,addFundingPartnerRow,removeFundingPartnerRow,readPartnerFunding,saveActivityPurchase,openModal,openAddChoice,openRestock,ensureInventoryCatalogLink,saveModal,openCatalogModal,saveCatalogItem,listIncomplete,renderLegacyBackfill,beginBackfill,openBackfill,saveBackfill,
    editPurchase,deletePurchase,dropPurchase,findStockLine,openActivityDetails,purchaseReportRows,renderPurchaseLedger,refreshPurchaseReport,exportPurchaseReport,renderPriceRound,marketRoundStatus,priceRoundCandidates,enablePriceRounds,setPriceRoundWeekday,disablePriceRounds,onPriceReminderDone,saveRoundItem,skipPriceRound,confirmAndCommit,commitDraft,cancelBankPurchase,setBankContext};
})();
