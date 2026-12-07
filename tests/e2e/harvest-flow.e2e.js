const { JSDOM, VirtualConsole } = require('jsdom');
const { IDBFactory } = require('fake-indexeddb');
const errors = [], toasts = [];
const vc = new VirtualConsole(); vc.on('jsdomError', e => errors.push(String(e.message).split('\n')[0]));
JSDOM.fromFile(require('path').join(__dirname, '..', '..', process.argv[2] || '', 'index.html'), { runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) { w.indexedDB = new IDBFactory();
    w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
    { const m = new Map(); Object.defineProperty(w, 'localStorage', { value: { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), key: i => [...m.keys()][i], get length() { return m.size; } } }); }
    w.fetch = () => Promise.reject(new Error('offline')); w.HTMLCanvasElement.prototype.getContext = () => null; w.scrollTo = () => {}; w.confirm = () => true; w.alert = () => {};
  } }).then(dom => setTimeout(async () => {
  const w = dom.window, ev = c => w.eval(c), res = [], d = w.document;
  const check = (n, ok, x) => res.push((ok ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  -> ' + x : ''));
  const startedAt=Date.now(); let ready=false;
  while(!ready&&Date.now()-startedAt<20000) {
    try { ready=ev(`typeof S==='object' && typeof showPage==='function' && typeof openSacHarvestModal==='function' && typeof FARM_SETTINGS==='object' && typeof _afmStorageReady!=='undefined' && _afmStorageReady===true`); } catch(_) {}
    if(!ready) await new Promise(r=>setTimeout(r,100));
  }
  if(!ready) { console.log('startup/runtime errors:',JSON.stringify([...new Set(errors)])); throw new Error('App and local storage did not finish loading'); }
  const setv = (id, v) => { const e = d.getElementById(id); if(!e) { console.log(res.join('\n')); console.log('LAST TOAST:', d.getElementById('toast') && d.getElementById('toast').textContent); throw new Error('missing #' + id); } e.value = v; };
  ev(`S.fields=[{id:'f1',name:'Bans Wala',acres:5},{id:'f2',name:'Kikar',acres:4}]; S.partners=[{id:'pa',name:'Ali',share:50},{id:'pb',name:'Bilal',share:50}]; S.activities=[]; S.crops=[{id:'crop-cotton',knowledgeId:'cotton',name:'Cotton',emoji:'🌿'}];`);
  const cropOpt = ev(`(function(){const h=cropOptions('Cotton');return /Cotton/.test(h)})()`);
  check('Cotton crop is selectable', cropOpt);

  // 1. scale entry: five sacs, Enter-style save-and-next, nothing reaches the ledger yet
  ev(`showPage('harvest-register'); openSacHarvestModal()`);
  d.querySelector('#hs-field-chips .hf-chip').click();
  setv('hs-crop', 'Cotton');
  for(let i = 0; i < 5; i++) { setv('hs-weight', '100'); ev(`saveSacHarvest(true)`); }
  check('5 sacs saved without closing the modal', ev(`S.harvestSacLogs.length`) === 5 && !d.getElementById('generic-modal').classList.contains('hidden'));
  check('sac numbers advance', ev(`S.harvestSacSeq.nextNo`) === 6);
  check('nothing in the Harvest Ledger before the push', ev(`S.activities.filter(a=>a.type==='Harvest').length`) === 0);
  ev(`hsDone()`);

  // 2. manual push
  ev(`hrOpenPush('sac'); hrDoPush()`);
  check('push creates 5 ledger rows, all unassigned', ev(`S.activities.filter(a=>a.type==='Harvest'&&a.allocation==='Unassigned').length`) === 5);
  check('weights kept exactly in kg', ev(`S.activities.every(a=>a.kg===100)`));

  // 3. assign: 2 sacs to You, 1 to Ali (multi-select, bulk)
  ev(`showPage('harvest-ledger'); renderHarvestLedger()`);
  const ids = JSON.parse(ev(`JSON.stringify(S.activities.filter(a=>a.type==='Harvest').map(a=>a.id))`));
  ev(`hlSel=new Set(${JSON.stringify(ids.slice(0, 2))}); hlAssign('owner')`);
  ev(`hlSel=new Set(${JSON.stringify(ids.slice(2, 3))}); hlAssign('pa')`);
  check('assignment mirrors back to the register', ev(`S.harvestSacLogs.filter(l=>l.allocation==='Owner/Home').length`) === 2 && ev(`S.harvestSacLogs.filter(l=>l.holderId==='pa').length`) === 1);

  // 4. sell the last 2 sacs: buyer cuts 1 kg per maund, proceeds 70% Ali / 30% You, Ali collects the cash
  ev(`hlSel=new Set(${JSON.stringify(ids.slice(3, 5))}); hlOpenSale()`);
  setv('hsale-buyer', 'Rana Traders'); setv('hsale-cut', '1'); setv('hsale-cutmode', 'kgpm'); setv('hsale-rate', '4000'); setv('hsale-recv', '5000'); setv('hsale-by', 'pa');
  ev(`hsaleCalc()`);
  const names = ev(`JSON.stringify(_hsale.parties.map(p=>p.id))`); // owner, pa, pb
  setv('hsale-s-0', '30'); setv('hsale-s-1', '70'); setv('hsale-s-2', '0'); ev(`hsaleCalc()`);
  ev(`hsaleSave()`);
  const sale = JSON.parse(ev(`JSON.stringify(S.harvestSales[0]||null)`));
  check('buyer cut reduces sold weight and money', sale && sale.cutKg === 5 && sale.netKg === 195 && sale.amount === 19500, sale && [sale.cutKg, sale.netKg, sale.amount].join('/'));
  check('both sacs marked sold at full gross weight', ev(`S.activities.filter(a=>a.saleId&&a.soldQty===a.amount).length`) === 2);
  const sact = JSON.parse(ev(`JSON.stringify(S.activities.find(a=>a.source==='harvestSale')||null)`));
  check('revenue activity carries the 30/70 split and the collector', sact && sact.ownerPct === 30 && sact.paidBy === 'partner' && sact.paidByPartnerId === 'pa' && sact.partnerShares.length === 1 && sact.partnerShares[0].partnerId === 'pa');
  check('buyer sale + part payment recorded in Khata', ev(`S.khataEntries.filter(e=>e.harvestSaleId==='${sale.id}').length`) === 2);
  // Ali collected 19500 but is entitled to 70%: he owes You 30% = 5850
  check('sale proceeds affect the PKR partner balance independently of grain positions', Math.round(ev(`calcPartnerBalance('pa')`)) === 5850 && Math.round(ev(`calcPartnerBalance('pb')`)) === 0, ev(`calcPartnerBalance('pa')`));

  // 5. locked rows
  ev(`openSacHarvestModal(S.harvestSacLogs.find(l=>l.saleId).id)`); setv('hs-weight', '90'); ev(`saveSacHarvest(false)`);
  check('cannot change the weight of a sold sac', ev(`S.activities.filter(a=>a.saleId).every(a=>a.kg===100)`));
  ev(`closeGenericModal()`);

  // 6. lot split: Ali takes all 4 new sacs (400 kg), Bilal gets a fixed 150 kg, You get a fixed 100 kg, Ali keeps 150 kg
  ev(`openSacHarvestModal()`); { const c = d.querySelector('#hs-field-chips .hf-chip'); check('last field is remembered for the next sac', c.classList.contains('on')); } setv('hs-crop', 'Cotton');
  for(let i = 0; i < 4; i++) { setv('hs-weight', '100'); ev(`saveSacHarvest(true)`); }
  ev(`hsDone(); hrOpenPush('sac'); hrDoPush()`);
  const lotIds = JSON.parse(ev(`JSON.stringify(S.activities.filter(a=>a.type==='Harvest'&&a.allocation==='Unassigned').map(a=>a.id))`));
  check('4 new rows ready for the lot', lotIds.length === 4, lotIds.length + ' logs=' + ev('S.harvestSacLogs.length') + ' unpushed=' + ev('S.harvestSacLogs.filter(l=>l.pushed===false).length') + ' acts=' + ev('S.activities.filter(a=>a.type===\'Harvest\').length'));
  ev(`hlSel=new Set(${JSON.stringify(lotIds)}); hlOpenLot()`);
  setv('hlot-taker', 'pa'); ev(`hlotRows()`);
  const ps = JSON.parse(ev(`JSON.stringify(_hlot.parties.map(p=>p.id))`)); // owner,pa,pb
  setv('hlot-k-0', '100'); setv('hlot-k-2', '150'); setv('hlot-rate', '4000'); ev(`hlotCalc()`);
  ev(`hlotSave()`);
  const lot = JSON.parse(ev(`JSON.stringify(S.harvestLots[0]||null)`));
  check('lot saved with taker and fixed weights', lot && lot.takerId === 'pa' && lot.fixed.length === 2);
  check('every lot sac is held by the taker and locked', ev(`S.activities.filter(a=>a.lotId).every(a=>a.holderId==='pa'&&a.allocation==='Partner')`) && ev(`S.activities.filter(a=>a.lotId).length`) === 4);
  const tr = JSON.parse(ev(`JSON.stringify(hfNetTransfers(hfPositions()))`));
  const owner = tr.find(t => t.from === 'pa' && t.to === 'owner'), bil = tr.find(t => t.from === 'pa' && t.to === 'pb');
  check('taker owes You 100 kg and Bilal 150 kg at the lot rate', owner && owner.amount === 10000 && bil && bil.amount === 15000, JSON.stringify(tr));
  // Ali also holds 1 sac (100 kg) assigned earlier in the default pool: 50/50/0.. entitlement is checked, not asserted here
  check('grain positions stay in kg and do not alter the PKR balance', ev(`hfNetKgTransfers(hfPositions()).some(t=>t.from==='pa'&&t.to==='owner'&&t.kg>=100) && Math.round(calcPartnerBalance('pa'))===5850`));
  // delivering part of Bilal's weight in kind reduces what is owed
  ev(`hlOpenLot('${lot.id}')`); setv('hlot-d-2', '50'); ev(`hlotSave()`);
  const tr2 = JSON.parse(ev(`JSON.stringify(hfNetTransfers(hfPositions()))`));
  check('grain already handed over is deducted', tr2.find(t => t.from === 'pa' && t.to === 'pb').amount === 10000, JSON.stringify(tr2));

  // 7. screens render, and the sale can be deleted cleanly
  ev(`showPage('harvest-ledger'); renderHarvestLedger()`);
  check('ledger shows lot and sale sections', /Lots \(fixed-weight/.test(d.getElementById('hl-extra').textContent) && /Rana Traders/.test(d.getElementById('hl-extra').textContent));
  ev(`showPage('settlement'); renderSettlementPage()`);
  check('settlement statement separates kg owed from PKR sale proceeds', /Grain to return \(kg/.test(d.getElementById('settlement-grain-list').textContent) && /Sale proceeds to settle \(PKR\)/.test(d.getElementById('settlement-grain-list').textContent) && /kg/.test(d.getElementById('settlement-grain-list').textContent) && /Bilal/.test(d.getElementById('settlement-grain-list').textContent));
  check('grain quantities and sale money use separate per-party tables',
    /Grain position by party \(kg\)/.test(d.getElementById('settlement-grain-list').textContent) && /Sale proceeds by party \(PKR\)/.test(d.getElementById('settlement-grain-list').textContent));
  ev(`hlDeleteSale('${sale.id}')`);
  check('deleting the sale restores sacs and removes revenue + Khata entries', ev(`S.harvestSales.length`) === 0 && ev(`S.activities.some(a=>a.source==='harvestSale')`) === false && ev(`S.khataEntries.filter(e=>e.harvestSaleId).length`) === 0 && ev(`S.activities.filter(a=>a.type==='Harvest'&&a.allocation==='Unassigned').length`) === 2);
  ev(`dissolveAll=0; hlotDissolve('${lot.id}')`);
  check('dissolving a lot frees its sacs', ev(`S.harvestLots.length`) === 0 && ev(`S.activities.filter(a=>a.lotId).length`) === 0);

  // 8. cotton picking: chips, same push flow
  ev(`openCottonPickingModal()`); { const c = d.querySelector('#cp-field-chips .hf-chip'); if(!c.classList.contains('on')) c.click(); } setv('cp-crop', 'Cotton'); setv('cp-picker', 'Rukhsana'); setv('cp-weight', '23.5'); setv('cp-rate', '30');
  ev(`saveCottonPicking(true)`); ev(`cpDone()`);
  check('cotton picking waits at the scale', ev(`S.cottonPickings.length`) === 1 && ev(`S.activities.filter(a=>a.source==='cottonPicking').length`) === 0);
  ev(`hrOpenPush('cotton'); hrDoPush()`);
  check('cotton push creates a ledger row', ev(`S.activities.filter(a=>a.source==='cottonPicking').length`) === 1);
  ev(`showPage('harvest-register'); renderHarvestRegister()`);

  // 9. Add activity > Sale: sell from harvest stock (crop -> store -> quantity -> rate)
  ev(`S.activities=S.activities.filter(a=>a.type!=='Harvest'); S.harvestSales=[]; S.harvestSacLogs=[]; S.cottonPickings=[]; _hfAm=null;`);
  ev(`[1,2,3,4,5,6].forEach(function(i){S.activities.push({id:'st'+i,type:'Harvest',crop:'Rice',cropId:'crop-rice',date:'2026-11-1'+i,unit:'Maund',amount:1.25,kg:50,fields:['Bans Wala'],fieldIds:['f1'],allocation:i<5?'Store':'Owner/Home',holderId:i<5?'':'owner',ownerPct:50,partnerPct:50})});`);
  ev(`openAddActivity('Sale')`);
  const ban = d.getElementById('sale-stock-banner');
  check('Sale form shows the Sell from harvest stock banner', !!ban && !ban.classList.contains('hidden'));
  ev(`hsfOpen()`);
  check('stock sale sheet lists the crop and stores', ev(`document.getElementById('hsf-crop').value`) === 'Rice' && /Combined store \(200 kg/.test(d.getElementById('hsf-store').innerHTML) && /You \(home\) \(100 kg/.test(d.getElementById('hsf-store').innerHTML));
  setv('hsf-store', 'store'); ev(`hsfStoreChange('store')`);
  setv('hsf-qty', '3.75'); setv('hsf-unit', 'mnd'); ev(`hsfAutoPick()`);
  check('auto-pick selects 3 sacs for 150 kg from the combined store', ev(`_hsf.picked.size`) === 3 && Math.round(ev(`hsfPickedKg()`)) === 150);
  setv('hsf-rate', '3800'); ev(`hsfCalc(); hsfContinue()`);
  check('sale sheet opens with the picked entries and the rate', ev(`_hsale.actIds.length`) === 3 && d.getElementById('hsale-rate').value === '3800');
  ev(`hsaleSave()`);
  const ss = JSON.parse(ev(`JSON.stringify(S.harvestSales[0]||null)`));
  check('stock sale books 150 kg at 3800/mnd = 14250 and reduces stock', ss && ss.netKg === 150 && ss.amount === 14250 && ev(`S.activities.filter(a=>a.saleId).length`) === 3 && ev(`hsfEligible().length`) === 3, ss && [ss.netKg, ss.amount].join('/'));

  // 10. a manual entry still flagged as sold, with no sale behind it, can be unlocked and deleted
  ev(`S.activities.push({id:'orph1',type:'Harvest',crop:'Rice',cropId:'crop-rice',date:'2026-11-18',unit:'Maund',amount:61.75,fields:['Bans Wala'],fieldIds:['f1'],allocation:'Sale',soldQty:61.75,ownerPct:50,partnerPct:50}); _hfAm=null;`);
  ev(`deleteAct('orph1')`);
  check('orphan sold-flag entry can be deleted after its sale is gone', !ev(`S.activities.some(a=>a.id==='orph1')`));
  ev(`S.activities.push({id:'orph2',type:'Harvest',crop:'Rice',cropId:'crop-rice',date:'2026-11-18',unit:'Maund',amount:10,fields:['Bans Wala'],fieldIds:['f1'],allocation:'Sale',soldQty:10,ownerPct:50,partnerPct:50}); S.activities.push({id:'sale2',type:'Sale',crop:'Rice',amount:1,isMoney:true,unit:'money',sourceHarvestActivityId:'orph2',fields:['Bans Wala'],date:'2026-11-18'}); _hfAm=null;`);
  ev(`deleteAct('orph2')`);
  check('entry with a live linked sale stays locked', ev(`S.activities.some(a=>a.id==='orph2')&&S.activities.find(a=>a.id==='orph2').soldQty`) === 10);

  console.log(res.join('\n'));
  console.log('\nJS errors:', errors.length ? errors.slice(0, 5) : 'none');
  process.exit(res.some(r => r.startsWith('FAIL')) || errors.length ? 1 : 0);
}, 0));
