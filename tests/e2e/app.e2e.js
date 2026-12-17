const { JSDOM, VirtualConsole } = require('jsdom');
const { IDBFactory } = require('fake-indexeddb');
const alerts = [], toasts = [];
const errors = [];
const vc = new VirtualConsole(); vc.on('jsdomError', e => errors.push(String(e.message).split('\n')[0]));
JSDOM.fromFile(require('path').join(__dirname, '..', '..', process.argv[2] || '', 'index.html'), { runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) { w.indexedDB = new IDBFactory();
    w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
    { const m = new Map(); Object.defineProperty(w, 'localStorage', { value: { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), key: i => [...m.keys()][i], get length() { return m.size; } } }); } w.fetch = () => Promise.reject(new Error('offline')); w.HTMLCanvasElement.prototype.getContext = () => null;
    w.scrollTo = () => {}; w.confirm = () => true; w.alert = m => alerts.push(m); }
}).then(dom => setTimeout(async () => {
  const w = dom.window, ev = c => w.eval(c), res = [];
  process.on('unhandledRejection', e => { console.log('UNHANDLED', e && (e.name+': '+e.message)); if(e&&e.stack)console.log(e.stack); console.log(res.join('\n')); process.exit(1); });
  const check = (name, ok, extra) => res.push((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  -> ' + extra : ''));

  const startupAt=Date.now(); let appReady=false;
  while(!appReady&&Date.now()-startupAt<20000) {
    try { appReady=ev(`typeof S==='object' && typeof showPage==='function' && typeof FARM_SETTINGS==='object' && typeof LIVESTOCK_UI==='object' && typeof FARM_ADVISOR==='object' && typeof MARKET_INTEL==='object' && typeof _afmStorageReady!=='undefined' && _afmStorageReady===true`); } catch(_) {}
    if(!appReady) await new Promise(r=>setTimeout(r,100));
  }
  if(!appReady) { console.log('startup/runtime errors:',JSON.stringify([...new Set(errors)])); throw new Error('App or IndexedDB did not finish loading'); }

  check('dashboard has no duplicate all-tools directory and every unique tool remains in its work hub',!w.document.querySelector('#page-dash .dash-tools-disclosure')&&!!w.document.querySelector('#page-operations [onclick*="showPage(\'nb\')"]')&&!!w.document.querySelector('#page-operations [onclick*="openStandaloneMap"]')&&!!w.document.querySelector('#page-finance [onclick*="cycle-cost-log"]'));
  check('dashboard tucks secondary intelligence, price and tracker panels under one collapsed disclosure',!!w.document.querySelector('#page-dash .dash-insights-disclosure > summary')&&w.document.querySelector('#page-dash .dash-insights-disclosure').open===false);
  const dashboardInsights = w.document.querySelector('#page-dash .dash-insights-disclosure');
  dashboardInsights.open = true;
  check('opening dashboard insights displays their summary data and view actions',w.getComputedStyle(w.document.getElementById('engine-dash-strip')).display!=='none'&&w.getComputedStyle(w.document.getElementById('market-dash-strip')).display!=='none'&&w.getComputedStyle(w.document.querySelector('#page-dash .dash-insights-disclosure .sh')).display!=='none');
  dashboardInsights.open = false;
  ev(`showPage('operations')`);
  check('Operations hub uses one crop-season entry point instead of separate tracker and planning cards',/Crop Season Workspace/.test(w.document.getElementById('page-operations').textContent)&&!w.document.getElementById('page-operations').textContent.includes('Crop Execution')&&!w.document.getElementById('page-operations').textContent.includes('Season Planning'));
  ev(`showPage('cycles')`);
  check('crop cycles, planning, field tracking, calendar and intelligence share one tabbed workspace',['cycles','plans','tracker','crop-calendar','engine'].every(route=>w.document.querySelector(`#page-cycles .crop-workspace-nav [data-crop-route="${route}"]`))&&['plans','tracker','crop-calendar','engine'].every(route=>w.document.getElementById(`page-${route}`)?.parentElement?.id==='crop-workspace-panels'&&!w.document.getElementById(`page-${route}`).classList.contains('page')));
  for(const route of ['plans','tracker','crop-calendar','engine']){
    ev(`showPage('${route}')`);
    check(`${route} shows only its selected workspace panel, without the Cycles heading or cycle list`,w.document.getElementById('page-cycles').classList.contains('active')&&!w.document.getElementById(`page-${route}`).classList.contains('hidden')&&w.document.querySelector(`#page-cycles .crop-workspace-nav [data-crop-route="${route}"]`)?.getAttribute('aria-selected')==='true'&&w.document.querySelector('#page-cycles > .ph')?.classList.contains('hidden')&&w.document.getElementById('cycles-list')?.classList.contains('hidden'));
  }
  ev(`showPage('cycles')`);
  check('returning to Cycles restores its heading and cycle list',!w.document.querySelector('#page-cycles > .ph')?.classList.contains('hidden')&&!w.document.getElementById('cycles-list')?.classList.contains('hidden'));
  ev(`showPage('intelligence'); document.querySelector('#page-intelligence .erp-hub-card')?.click()`);
  check('Farm Intelligence opened from the Insight hub has no duplicated Cycles overview',w.document.getElementById('page-cycles').classList.contains('active')&&!w.document.getElementById('page-engine')?.classList.contains('hidden')&&w.document.querySelector('#page-cycles > .ph')?.classList.contains('hidden')&&w.document.getElementById('cycles-list')?.classList.contains('hidden'));

  ev(`showPage('settings')`);
  check('agronomy region and default water access are configured in Admin settings',!!w.document.getElementById('st-agronomy-region')&&!!w.document.getElementById('st-water-mode')&&w.document.getElementById('nav-admin').classList.contains('active'));
  check('appearance controls are in Admin settings with no global header settings shortcut',!w.document.getElementById('theme-toggle')&&!!w.document.querySelector('#page-settings [data-appearance-theme="dark"]')&&!!w.document.querySelector('#page-settings [data-appearance-accent="field"]'));
  check('Settings has a compact, accessible index whose links point to real sections',w.document.querySelectorAll('#page-settings .settings-section-nav a').length===6&&[...w.document.querySelectorAll('#page-settings .settings-section-nav a')].every(link=>w.document.getElementById(link.hash.slice(1))));
  check('work-area cards use the shared vector icon set and keep readable labels',[...w.document.querySelectorAll('.erp-hub-card')].length>0&&[...w.document.querySelectorAll('.erp-hub-card')].every(card=>card.querySelector('.hub-icon use[href^="#icon-"]')&&card.querySelector('.hub-icon')?.getAttribute('aria-hidden')==='true'&&card.querySelector('span')?.textContent.trim()&&card.querySelector('small')?.textContent.trim())&&!w.document.querySelector('.erp-hub-card[data-icon]'));
  check('Farm Intelligence has one in-app knowledge settings card with no external source directory',!!w.document.querySelector('#st-intelligence #farm-knowledge-update-settings')&&!w.document.getElementById('st-knowledge')&&!w.document.querySelector('#st-intelligence a[href]')&&!w.document.querySelector('#page-engine #farm-knowledge-update-settings'));
  check('settings does not repeat navigation cards already available in their work areas',!w.document.querySelector('.settings-navigation-card'));
  check('cloud sign-in settings show only relevant account actions', !w.document.getElementById('afm-cloud-auth-fields')?.hidden && !w.document.getElementById('afm-cloud-sign-in')?.hidden && w.document.getElementById('afm-cloud-sign-out')?.hidden);
  ev(`showPage('datasync')`);
  check('Data Sync reset action is visible and the floating add button does not cover it',
    w.document.getElementById('page-datasync')?.classList.contains('active')
      && !!w.document.querySelector('.datasync-danger-card')
      && w.document.querySelector('.fab')?.style.display === 'none');

  // seed a field + an activity that references it
  ev(`S.fields=[{id:'f1',name:'Bans Wala',location:'Taunsa',acres:5,soil:'normal'}]; S.activities=[{id:'a1',type:'Fertilizer',fields:['Bans Wala'],amount:10000,unit:'money',ownerPct:50,partnerPct:50,paidBy:'owner',date:'2026-11-01'}]; S.partners=[{id:'p',name:'Partner',share:50},{id:'p2',name:'Second Partner',share:50}];`);
  const originalSeasonData = ev(`JSON.stringify({season:S.season,activities:S.activities})`);
  ev(`S.season='Rabi 2026'; S.activities.push({id:'season-sale-in',type:'Sale',amount:500,unit:'money',date:'2026-10-01',ownerPct:50,partnerPct:50},{id:'season-sale-out',type:'Sale',amount:900,unit:'money',date:'2027-04-01',ownerPct:50,partnerPct:50},{id:'kharif-sale',type:'Sale',amount:700,unit:'money',date:'2026-04-01',crop:'Rice',note:'Kharif-only sale',ownerPct:50,partnerPct:50}); renderDash(); renderAnalytics();`);
  check('dashboard and Analytics report financial totals only for the selected season',
    w.document.getElementById('dash-total-rev')?.textContent === ev(`fmtRs(500)`) && w.document.getElementById('an-revenue')?.textContent === ev(`fmtRs(500)`) && w.document.getElementById('an-season-title')?.textContent.includes('Rabi 2026'));
  check('season filters offer recorded seasons and stay in sync across Dashboard and Analytics',
    [...w.document.getElementById('dash-season-filter').options].some(o=>o.value==='Kharif 2026')
      && [...w.document.getElementById('an-season-filter').options].some(o=>o.value==='Kharif 2026'));
  const insHtml = w.document.getElementById('an-insights')?.textContent || '', benchEl = w.document.getElementById('field-bench-chart');
  check('Analytics insights are built from the selected season ledger (insights, scorecard, spending breakdown, cash flow)',
    /Key Insights/.test(insHtml) && /Season Scorecard/.test(insHtml) && /Where the Money Went/.test(insHtml) && /Cash Flow by Month/.test(insHtml) && /Fertilizer/.test(insHtml));
  check('Field Profit/Acre shows ledger profit by field name (a field with only expenses is a loss), not typed-in estimates',
    !!benchEl?.querySelector('.ins-hrow') && /Bans Wala/.test(benchEl.textContent) && /−/.test(benchEl.textContent) && !benchEl.querySelector('.bar'));
  check('partner share labels follow the recorded split instead of a fixed 50%',
    w.document.getElementById('pr-share-pct')?.textContent === '50' && w.document.getElementById('pr-share-pct2')?.textContent === '50');
  ev(`afmSetReportSeason('Kharif 2026')`);
  check('selecting another season updates both small reports and the overview',
    w.document.getElementById('dash-total-rev')?.textContent === ev(`fmtRs(700)`)
      && w.document.getElementById('an-revenue')?.textContent === ev(`fmtRs(700)`)
      && w.document.getElementById('dash-season-filter')?.value === 'Kharif 2026'
      && w.document.getElementById('an-season-filter')?.value === 'Kharif 2026');
  ev(`openSeasonSummaryDetails('revenue')`);
  check('dashboard revenue drilldown shows only selected-season transactions',
    w.document.getElementById('generic-modal-body')?.textContent.includes('Kharif-only sale')
      && !w.document.getElementById('generic-modal-body')?.textContent.includes('season-sale-in'));
  ev(`closeGenericModal(); openSeasonSummaryDetails('owner')`);
  check('Your Share drilldown explains the selected-season net amount',
    w.document.getElementById('generic-modal-body')?.textContent.includes(ev(`fmtRs(350)`))
      && w.document.getElementById('generic-modal-body')?.textContent.includes('Kharif-only sale'));
  ev(`closeGenericModal(); openSeasonSummaryDetails('partner')`);
  check('Partner Share drilldown explains the selected-season net amount',
    w.document.getElementById('generic-modal-body')?.textContent.includes(ev(`fmtRs(350)`))
      && w.document.getElementById('generic-modal-body')?.textContent.includes('Kharif-only sale'));
  ev(`closeGenericModal(); const restored=JSON.parse(${JSON.stringify(originalSeasonData)}); S.season=restored.season; S.activities=restored.activities; afmSetReportSeason(${JSON.stringify(JSON.parse(originalSeasonData).season || 'Rabi 2026')});`);
  const oldWarnings = ev(`JSON.stringify(S.dataMeta?.migrationWarnings || [])`);
  ev(`S.dataMeta=S.dataMeta||{}; S.dataMeta.migrationWarnings=[{reason:'Temporary dismissal test',collection:'legacy'}]; runDataIntegrityCheck(); dismissMigrationWarning(0);`);
  check('migration review warnings can be dismissed without masking actionable integrity checks',
    ev(`!!S.dataMeta.migrationWarnings[0].dismissedAt`) && !w.document.getElementById('generic-modal-body')?.textContent.includes('Temporary dismissal test'));
  ev(`S.dataMeta.migrationWarnings=JSON.parse(${JSON.stringify(oldWarnings)}); save();`);

  // Administration has one field-management entry point; old field links route to the Master Data tab.
  ev(`showPage('admin')`);
  const adminCardLabels = [...w.document.querySelectorAll('#page-admin .erp-hub-card span')].map(el=>el.textContent.trim());
  check('Administration lists Master Data without a duplicate Fields card', adminCardLabels.includes('Master Data') && !adminCardLabels.includes('Fields'));
  ev(`showPage('fields')`);
  check('legacy field links open Master Data Fields', w.document.getElementById('page-mgmt').classList.contains('active') && !w.document.getElementById('page-fields') && w.document.getElementById('mgmt-tab-fields').classList.contains('active'));
  check('Master Data Fields keeps field editing and acreage details', /Add Field/.test(w.document.getElementById('mgmt-content').textContent) && /5 Acres/.test(w.document.getElementById('mgmt-content').textContent));

  // Partner records participate in default shared allocations even without an explicit partnerId.
  ev(`deletePartner('p')`);
  check('partner deletion is blocked when shared financial records depend on it', ev(`S.partners.length`) === 2 && alerts.some(a => /shared allocation rules/.test(a)));

  // 1. deleting a referenced field is blocked
  ev(`deleteField('f1')`);
  check('referenced field cannot be deleted', ev(`S.fields.length`) === 1 && alerts.some(a => /orphan/i.test(a)));

  // 2. deleting an activity writes an audit record
  ev(`deleteAct('a1')`);
  const aud = ev(`JSON.stringify((S.auditTrail||[]).filter(r=>r.action==='delete'))`);
  check('delete of an activity is audited', /a1/.test(aud) && /activities/.test(aud), aud.slice(0, 90));
  check('activity actually removed', ev(`S.activities.length`) === 0);

  // 3. unique field names (modal path)
  ev(`editingId=null; openFieldModal && openFieldModal()`);
  const dom_ = w.document;
  const setv = (id, v) => { const e = dom_.getElementById(id); if (e) e.value = v; return !!e; };
  const have = setv('gm-name', '  bans   wala ') && setv('gm-loc', 'X') && setv('gm-acres', '3');
  if (have) { ev(`saveFieldModal()`); check('duplicate field name (case/space-insensitive) rejected', ev(`S.fields.length`) === 1, 'fields=' + ev('S.fields.length')); }
  else check('field modal reachable', false, 'modal inputs not found');

  // 4. blank performance estimates stay blank (no invented 25000/7/20000)
  ev(`editingId=null; openFieldModal()`);
  setv('gm-name', 'New Plot'); setv('gm-loc', 'Y'); setv('gm-acres', '2'); setv('gm-cost', ''); setv('gm-yield', ''); setv('gm-profit', '');
  ev(`saveFieldModal()`);
  const np = JSON.parse(ev(`JSON.stringify(S.fields.find(f=>f.name==='New Plot')||null)`));
  check('blank per-acre estimates are saved as unknown, not fabricated', np && np.costPerAcre === null && np.yieldPerAcre === null && np.profitPerAcre === null, JSON.stringify(np && [np.costPerAcre, np.yieldPerAcre, np.profitPerAcre]));
  ev(`renderMgmtFields()`);
  check('Master Data field cards render blank estimates as a dash', /—/.test(dom_.body.innerHTML));

  // Engine: an active cycle plus an older activity with no cycle link must not make recompute throw.
  const engineSnap = ev(`JSON.stringify({cycles:S.cycles,activities:S.activities,fields:S.fields})`);
  ev(`S.fields=[{id:'fe1',name:'Engine Plot',acres:5,soil:'normal'}]; S.cycles=[{id:'cyE',crop:'Wheat',fields:['Engine Plot'],fieldIds:['fe1'],start:'2026-11-10',harvest:'2027-04-20',status:'active'}]; S.activities=[{id:'aE',type:'Irrigation',crop:'Wheat',fields:['Engine Plot'],fieldIds:['fe1'],date:'2026-11-20',amount:1,unit:'money',isMoney:true}];`);
  let engineErr = ''; try { ev(`ENGINE.recompute()`); } catch (e) { engineErr = String(e && e.message || e); }
  check('engine recompute copes with an older activity that has no cycle link', engineErr === '', engineErr);
  ev(`(() => { const r = JSON.parse(${JSON.stringify(engineSnap)}); S.cycles = r.cycles; S.activities = r.activities; S.fields = r.fields; })()`);

  // Currency changes update labels without rewriting user-entered text.
  const currencyProbe = dom_.createElement('div');
  currencyProbe.innerHTML = '<label class="fl">Cost (Rs)</label><span>User note: paid Rs 500</span>';
  dom_.body.appendChild(currencyProbe);
  ev(`FARM_SETTINGS.set('currency','AED'); FARM_SETTINGS.applyToDOM()`);
  check('currency labels follow settings and preserve user text', currencyProbe.querySelector('label').textContent.includes('AED') && currencyProbe.querySelector('span').textContent.includes('Rs 500') && ev(`fmtRs(123)`) === 'AED 123');
  const staleCurrencyLabels = [...dom_.querySelectorAll('label,th,.fl,.cdl,.fsl,.hr-stat-lbl,.settings-card-title,.stat-val,.dsr-amt,.hr-badge-cost,[data-currency-label]')].filter(el => /\bRs\b/.test(el.textContent));
  check('rendered money labels contain no fixed Rs label', staleCurrencyLabels.length === 0, staleCurrencyLabels.slice(0,4).map(el=>el.textContent.trim()).join(' | '));
  ev(`CROP_TRACKER.renderTrackerPage()`);
  check('changing currency does not hide the region-aware crop tracker', ev(`CROP_TRACKER.getAllCrops().includes('Wheat')`) && !/Regional crop tracker paused/.test(dom_.getElementById('tracker-page-body').textContent));
  ev(`FARM_SETTINGS.set('currency','PKR'); FARM_SETTINGS.applyToDOM()`);
  const trackerJson = ev(`JSON.stringify(CROP_TRACKER.createTracker(null,'','Wheat',['Bans Wala'],5,'2026-11-21',['f1'],'c2'))`);
  const tracker = JSON.parse(trackerJson);
  check('new crop tracker stores canonical field and crop IDs', tracker && tracker.fieldIds[0] === 'f1' && tracker.cropId === 'c2');
  currencyProbe.remove();

  // 5. settlement: every open item appears without a hidden 30-row cutoff
  const acts = []; for (let i = 0; i < 45; i++) acts.push(`{id:'s${i}',type:'Seed',fields:['Bans Wala'],amount:1000,unit:'money',ownerPct:50,partnerPct:50,paidBy:'owner',date:'2026-10-${String(1 + i % 28).padStart(2,'0')}'}`);
  ev(`S.activities=[${acts.join(',')}]; renderSettlementPage();`);
  check('settlement displays all 45 open items', (dom_.querySelectorAll('#settlement-items-list .settlement-item') || []).length === 45);
  check('partner net report shows who pays whom across all partners',
    ev(`pcoNetPositions().positions.p===-11250 && pcoNetPositions().transfers.some(t=>t.from==='p' && t.to==='owner' && t.amount===11250)`));
  ev(`pcoRenderPartnerNetReport()`);
  check('partner net labels use the farm perspective (partner owes You = receivable)',
    w.document.getElementById('analytics-partner-net')?.textContent.includes('Net receivable'));
  ev(`pcoOpenSettlement('cash')`);
  const settlementChecks = [...dom_.querySelectorAll('#pco-item-list .pco-item-check')];
  const selectedSettlementKey = settlementChecks[0]?.dataset.itemKey || '';
  settlementChecks.forEach(input => { input.checked = false; });
  if (settlementChecks[0]) settlementChecks[0].checked = true;
  ev(`pcoSettlementItemsChanged(); pcoSaveSettlement()`);
  check('settlement selection applies only the chosen transaction and leaves the rest open',
    !!selectedSettlementKey && ev(`S.settlements[0].allocations.length===1 && S.settlements[0].allocations[0].activityId===${JSON.stringify(selectedSettlementKey.replace('activity:', ''))} && S.settlements[0].allocations[0].amount===250 && afmSettlementItemsForPartner('p').filter(i=>i.remainingAmount>.005).length===44`));
  ev(`renderLedger()`);
  check('settled transaction stays in Ledger history with a settlement badge',
    dom_.getElementById('page-ledger').textContent.includes('Settled'));

  const cycleReportState = ev(`JSON.stringify({activities:S.activities,partners:S.partners,cycles:S.cycles,settlements:S.settlements,partnerAdjustments:S.partnerAdjustments,fields:S.fields})`);
  ev(`S.partners=[{id:'p',name:'Partner',share:50}]; S.fields=[]; S.cycles=[{id:'cycle-report',crop:'Rice',emoji:'🌾',fields:[],fieldIds:[],ownerPct:50,partnerPct:50}];
    S.activities=[
      {id:'cycle-expense',type:'Expense',unit:'money',isMoney:true,amount:100000,ownerPct:50,partnerPct:50,paidBy:'split',payerContributionsSnapshotV1:true,payerContributions:[{type:'owner',amount:70000},{type:'partner',partnerId:'p',amount:30000}],cycleId:'cycle-report',date:'2026-01-01'},
      {id:'cycle-sale',type:'Sale',unit:'money',isMoney:true,amount:200000,ownerPct:50,partnerPct:50,paidBy:'owner',payerContributionsSnapshotV1:true,payerContributions:[{type:'owner',amount:200000}],cycleId:'cycle-report',date:'2026-01-02'}
    ]; S.settlements=[]; S.partnerAdjustments=[]; renderCycleProfitability('cycle-report');`);
  check('crop-cycle profitability shows actual net payable separately from profit share',
    /Net payable.*You owe Partner.*80,000/.test(dom_.getElementById('generic-modal-body')?.textContent || ''));
  ev(`closeGenericModal(); const cycleRestore=JSON.parse(${JSON.stringify(cycleReportState)}); Object.assign(S,cycleRestore);`);

  // Partner closeout: move the complete balance to Khata, archive an immutable statement,
  // reopen it with a correction, and settle the correction without changing its snapshot.
  ev(`S.activities[0].note='Original archived note'; setSettlementPartner('p'); pcoOpenSettlement('khata');`);
  check('Khata closeout form opens for the selected partner', dom_.getElementById('pco-method')?.value === 'khata');
  ev(`pcoSaveSettlement()`);
  check('Khata closeout clears the farm balance and creates a linked Khata entry',
    ev(`Math.abs(calcPartnerBalance('p')) < 0.01 && S.khataEntries.some(e=>e.linkedPartnerId==='p' && e.settlementId && khBalance(e.partyId)>0)`));
  ev(`pcoArchiveStatement()`);
  const archivedId = ev(`S.partnerClosures[0]?.id || ''`);
  check('zero-balance statement is archived with a transaction snapshot',
    !!archivedId && ev(`S.partnerClosures[0].snapshot.closingBalance===0 && S.partnerClosures[0].snapshot.activities.length>0`));
  ev(`S.activities[0].note='Edited after archive'; pcoOpenCorrection(${JSON.stringify(archivedId)});`);
  setv('pco-correction-direction', '-1'); setv('pco-correction-amount', '100'); setv('pco-correction-note', 'Missed partner charge');
  ev(`pcoSaveCorrection(${JSON.stringify(archivedId)})`);
  check('correction reopens the archived statement and adds a live balance',
    ev(`S.partnerClosures[0].status==='reopened' && Math.abs(calcPartnerBalance('p')+100)<0.01 && S.partnerClosures[0].snapshot.activities[0].activity.note==='Original archived note'`));
  ev(`pcoRenderPartnerNetReport()`);
  check('partner net payable label agrees with "You owe partner"',
    w.document.getElementById('analytics-partner-net')?.textContent.includes('Net payable') && w.document.getElementById('settlement-balance-card')?.textContent.includes('You owe Partner'));
  const correctionId = ev(`S.partnerAdjustments[0]?.id || ''`);
  ev(`pcoSettleCorrection(${JSON.stringify(correctionId)}); pcoSaveSettlement()`);
  check('correction can be settled by cash and the archived statement is reconciled again',
    ev(`S.partnerClosures[0].status==='archived' && Math.abs(calcPartnerBalance('p'))<0.01 && S.settlements.some(s=>s.method==='Cash / bank' && s.allocations.some(a=>a.adjustmentId===${JSON.stringify(correctionId)} && a.amount===100) && s.correctionId===${JSON.stringify(correctionId)})`));

  ev(`S.activities=[]; S.settlements=[]; S.partnerAdjustments=[{id:'edit-debt',partnerId:'p',amount:1200}]; S.partnerClosures=[]; pcoOpenSettlement('cash');`);
  setv('pco-amount', '1200'); ev(`pcoSaveSettlement()`);
  const editableSettlementId = ev(`S.settlements[0]?.id || ''`);
  ev(`renderSettlementPage(); openSettlementDetails(${JSON.stringify(editableSettlementId)})`);
  check('settlement payment details show method and balance treatment',
    dom_.getElementById('generic-modal-body')?.textContent.includes('Cash / bank') && dom_.getElementById('generic-modal-body')?.textContent.includes('Amount'));
  ev(`pcoOpenSettlementEdit(${JSON.stringify(editableSettlementId)})`);
  setv('pco-edit-amount', '900'); setv('pco-edit-note', 'Corrected cash amount');
  ev(`pcoSaveSettlementEdit(${JSON.stringify(editableSettlementId)})`);
  check('linked settlement payment can be edited without losing its balance link',
    ev(`S.settlements[0].amount===900 && S.settlements[0].allocations.some(a=>a.adjustmentId==='edit-debt' && a.amount===900) && S.settlements[0].note==='Corrected cash amount' && calcPartnerBalance('p')===300`));
  ev(`pcoOpenSettlement('khata')`);
  setv('pco-amount', '300'); ev(`pcoSaveSettlement()`);
  const editableKhataSettlementId = ev(`S.settlements[S.settlements.length-1]?.id || ''`);
  ev(`pcoOpenSettlementEdit(${JSON.stringify(editableKhataSettlementId)})`);
  setv('pco-edit-amount', '200'); ev(`pcoSaveSettlementEdit(${JSON.stringify(editableKhataSettlementId)})`);
  check('editing a Khata settlement keeps the linked entry synchronized',
    ev(`S.settlements[S.settlements.length-1].amount===200 && S.khataEntries.some(e=>e.settlementId===${JSON.stringify(editableKhataSettlementId)} && e.amount===200) && calcPartnerBalance('p')===100`));

  ev(`if(!Array.isArray(S.crops)) S.crops=[]; if(!S.crops.length) S.crops.push({id:'settlement-crop',name:'Wheat'}); S.harvestDist=[{id:'yd1',date:'2026-11-20',cropId:S.crops[0].id,crop:S.crops[0].name,fieldIds:['f1'],fields:['Bans Wala'],mainYield:{total:50,unit:'Maund',ownerTakes:25,partnerTakes:25,agreedPrice:4000,priceDisputed:false},byproducts:[{id:'bp1',name:'Straw',unit:'Bundle',total:10,ownerTakes:5,partnerTakes:5,agreedPrice:200,priceDisputed:false}],offsetBalance:true,notes:'Original note'}]`);
  const yieldId = 'yd1';
  ev(`renderSettlementPage(); openHarvestDistDetails(${JSON.stringify(yieldId)})`);
  check('yield details show main yield, by-products and notes',
    dom_.getElementById('generic-modal-body')?.textContent.includes('Main yield total') && dom_.getElementById('generic-modal-body')?.textContent.includes('Straw') && dom_.getElementById('generic-modal-body')?.textContent.includes('Original note'));
  ev(`openHarvestDistModal(${JSON.stringify(yieldId)})`);
  check('yield edit form preloads existing data',
    dom_.getElementById('hd-total')?.value === '50' && dom_.getElementById('hd-bp-name-1')?.value === 'Straw');
  setv('hd-price', '-1'); ev(`saveHarvestDist()`);
  check('negative reference prices are rejected instead of silently appearing as valid rates',
    ev(`S.harvestDist[0].mainYield.agreedPrice===4000`) && dom_.getElementById('hd-price')?.value === '-1');
  setv('hd-price', '4000');
  setv('hd-total', '55'); setv('hd-notes', 'Updated yield record'); ev(`saveHarvestDist()`);
  check('yield distribution edits preserve the record identity and update the data',
    ev(`S.harvestDist.length===1 && S.harvestDist[0].id==='yd1' && S.harvestDist[0].mainYield.total===55 && S.harvestDist[0].byproducts[0].id==='bp1' && S.harvestDist[0].notes==='Updated yield record'`));
  ev(`S.partnerAdjustments=[{id:'money-separation-probe',partnerId:'p',amount:1234}]; window._grainBalanceBefore=calcPartnerBalance('p'); S.harvestDist[0].mainYield.agreedPrice=9000; S.harvestDist[0].byproducts[0].agreedPrice=8000;`);
  check('yield reference rates do not alter the PKR partner balance',
    ev(`calcPartnerBalance('p')===window._grainBalanceBefore && pcoMoneyBalance('p')===window._grainBalanceBefore`), ev(`JSON.stringify([window._grainBalanceBefore,calcPartnerBalance('p'),pcoMoneyBalance('p')])`));

  ev(`S.activities=[]; S.settlements=[]; S.partnerAdjustments=[{id:'split-debt',partnerId:'p',amount:1000}]; S.partnerClosures=[]; S.harvestDist=[]; S.harvestLots=[{id:'splitlot',name:'Split test lot',takerId:'p',totalKg:1000,rate:4000,fixed:[]}]; setSettlementPartner('p'); pcoOpenSettlement('split');`);
  setv('pco-split-cash', '300'); setv('pco-split-khata', '200'); setv('pco-grain-from', 'partner'); ev(`pcoRefreshSettlementForm()`); setv('pco-lot', 'splitlot'); setv('pco-kg', '1');
  ev(`pcoRefreshSettlementForm(); pcoSaveSettlement()`);
  check('split settlement creates linked cash, Khata and harvest portions with correct remaining balance',
    ev(`S.settlements.length===3 && S.settlements.every(s=>s.batchId===S.settlements[0].batchId) && S.settlements.some(s=>s.method==='Cash / bank' && s.amount===300) && S.settlements.some(s=>s.method==='Khata transfer' && s.amount===200) && S.settlements.some(s=>s.method==='Harvest transfer' && s.amount===0 && s.harvestTransfer.kg===1) && Math.abs(calcPartnerBalance('p')-500)<.01 && Math.abs(pcoMoneyBalance('p')-500)<.01 && afmSettlementItemsForPartner('p')[0].remainingAmount===500`));
  const splitHarvestId = ev(`S.settlements.find(s=>s.method==='Harvest transfer')?.id || ''`);
  ev(`openSettlementDetails(${JSON.stringify(splitHarvestId)})`);
  check('split settlement details show its component methods and allocated correction',
    dom_.getElementById('generic-modal-body')?.textContent.includes('Split settlement') && dom_.getElementById('generic-modal-body')?.textContent.includes('Khata transfer') && dom_.getElementById('generic-modal-body')?.textContent.includes('no PKR value'));

  // Harvest is a physical kg transfer only; it must never move the PKR balance.
  ev(`S.activities=[]; S.settlements=[]; S.partnerAdjustments=[]; S.partnerClosures=[]; S.harvestDist=[]; S.harvestLots=[{id:'lot1',name:'Test grain lot',takerId:'p',totalKg:1000,rate:4000,fixed:[{partyId:'owner',kg:100,deliveredKg:0}]}]; setSettlementPartner('p'); pcoOpenSettlement('harvest');`);
  setv('pco-lot', 'lot1'); setv('pco-kg', '50'); ev(`pcoRefreshSettlementForm(); pcoSaveSettlement()`);
  check('partial harvest settlement records delivered kg and the remaining grain balance',
    ev(`S.harvestLots[0].fixed[0].deliveredKg===50 && Math.abs(calcPartnerBalance('p'))<0.01 && S.settlements[0].amount===0 && S.settlements[0].harvestTransfer.kg===50`));
  ev(`pcoOpenSettlement('harvest')`);
  setv('pco-lot', 'lot1'); setv('pco-kg', '50'); ev(`pcoRefreshSettlementForm(); pcoSaveSettlement()`);
  check('harvest lot settlement can clear the final grain balance',
    ev(`S.harvestLots[0].fixed[0].deliveredKg===100 && Math.abs(pcoGrainKgBalance('p'))<0.01 && Math.abs(calcPartnerBalance('p'))<0.01`));
  const ownerHarvestId = ev(`S.settlements[1]?.id || ''`);
  ev(`pcoReverseHarvestSettlement(${JSON.stringify(ownerHarvestId)})`);
  check('owner-partner harvest reversal restores the owed kg and partner balance',
    ev(`S.harvestLots[0].fixed[0].deliveredKg===50 && Math.abs(pcoGrainKgBalance('p')-50)<0.01 && Math.abs(calcPartnerBalance('p'))<0.01 && S.settlements[1].reversedBy===S.settlements[2].id`));

  // Direct partner transfers update both balances and can be reversed without
  // deleting the original harvest record or lot history.
  ev(`S.activities=[]; S.settlements=[]; S.partnerAdjustments=[{id:'p-debt',partnerId:'p',amount:1000},{id:'p2-credit',partnerId:'p2',amount:-1000}]; S.partnerClosures=[]; S.harvestDist=[]; S.harvestLots=[];`);
  check('net report produces a direct partner-to-partner transfer',
    ev(`pcoNetPositions().transfers.some(t=>t.from==='p' && t.to==='p2' && t.amount===1000)`));
  ev(`pcoRenderSettlementPanels()`);
  check('net settlement panel offers a direct transfer action',
    dom_.getElementById('partner-net-positions')?.innerHTML.includes('Record settlement'));
  ev(`pcoOpenPartnerTransfer('p','p2',400); pcoSavePartnerTransfer('p','p2')`);
  check('cash transfer reduces debtor and creditor balances equally',
    ev(`calcPartnerBalance('p')===600 && calcPartnerBalance('p2')===-600 && S.settlements[0].partnerTransfer.fromId==='p'`));
  ev(`deletePartner('p2')`);
  check('partner deletion is blocked when that partner is a direct transfer recipient',
    ev(`S.partners.some(p=>p.id==='p2')`));
  ev(`pcoOpenPartnerTransfer('p','p2',600); document.getElementById('pco-transfer-method').value='khata'; pcoSavePartnerTransfer('p','p2')`);
  check('Khata partner transfer creates paired linked entries and clears both balances',
    ev(`Math.abs(calcPartnerBalance('p'))<0.01 && Math.abs(calcPartnerBalance('p2'))<0.01 && S.settlements[1].khataEntryIds.length===2 && S.khataEntries.filter(e=>e.partnerTransferId===S.settlements[1].id).length===2`));

  ev(`S.settlements=[]; S.partnerAdjustments=[{id:'p-harvest-debt',partnerId:'p',amount:5000},{id:'p2-harvest-credit',partnerId:'p2',amount:-5000}]; S.harvestLots=[{id:'lot2',name:'Partner transfer lot',takerId:'p',totalKg:100,rate:2000,fixed:[]}]; pcoOpenPartnerTransfer('p','p2',5000); document.getElementById('pco-transfer-method').value='harvest'; pcoRefreshPartnerTransferForm();`);
  setv('pco-transfer-lot', 'lot2'); setv('pco-transfer-kg', '100'); ev(`pcoRefreshPartnerTransferForm(); pcoSavePartnerTransfer('p','p2')`);
  const directHarvestId = ev(`S.settlements[0]?.id || ''`);
  check('direct harvest transfer records a delivered lot allocation',
    ev(`S.harvestLots[0].fixed[0].partyId==='p2' && S.harvestLots[0].fixed[0].deliveredKg===100 && S.settlements[0].amount===0 && calcPartnerBalance('p')===5000 && calcPartnerBalance('p2')===-5000`));
  ev(`renderSettlementPage()`);
  check('harvest settlement history offers its reversal action',
    dom_.getElementById('settlement-payments-list')?.innerHTML.includes('Reverse harvest'));
  ev(`pcoReverseHarvestSettlement(${JSON.stringify(directHarvestId)})`);
  check('harvest reversal restores balances and lot allocation while retaining linked history',
    ev(`S.settlements[0].reversedBy===S.settlements[1].id && S.settlements[1].reversalOf===S.settlements[0].id && S.harvestLots[0].fixed.length===0 && S.harvestLots[0].settlementHistory.length===2 && calcPartnerBalance('p')===5000 && calcPartnerBalance('p2')===-5000`));

  // 6. backup: includes crop tracker + settings WITHOUT API keys; round-trips validation
  w.localStorage.setItem('afm_crop_tracker_v1', JSON.stringify({ plots: [{ id: 'p1' }] }));
  w.localStorage.setItem('afm_settings', JSON.stringify({ farmName: 'T', currency: 'AED', aiApiKey: 'SECRET-KEY', anthropicKey: 'SECRET2' }));
  const loadedLegacySettings = ev(`FARM_SETTINGS.load()`);
  const migratedSettings = JSON.parse(w.localStorage.getItem('afm_settings'));
  check('loading old settings deletes retired AI credentials', !loadedLegacySettings.aiApiKey && !loadedLegacySettings.anthropicKey && !migratedSettings.aiApiKey && !migratedSettings.anthropicKey);
  const backupArtifact = await ev(`buildBackupBlob()`);
  const blobJson = await new Promise(r => { const fr = new w.FileReader(); fr.onload = () => r(fr.result); fr.readAsText(backupArtifact.blob); });
  const bk = JSON.parse(blobJson);
  check('backup contains crop tracker', bk._cropTracker && bk._cropTracker.plots[0].id === 'p1');
  check('backup contains settings', bk._settings && bk._settings.currency === 'AED');
  check('backup does NOT contain API keys', !/SECRET/.test(blobJson));
  check('backup version bumped and valid', bk._backupVersion === 5 && ev(`afmValidateBackup(${JSON.stringify(bk)})`) === '');

  ev(`window.__backupStateBeforeProbe=JSON.parse(JSON.stringify(S)); S.bankAccounts=[{id:'backup-bank',name:'Farm current'}]; S.bankTransactions=[{id:'backup-tx',accountId:'backup-bank',amount:1250}]; S.activities=[{id:'backup-ledger',type:'Fertilizer',amount:400}]; S.khataEntries=[{id:'backup-khata',partyId:'supplier-1',amount:75}]; S.settlements=[{id:'backup-settlement',partnerId:'partner-1',amount:123}]; S.harvestDist=[{id:'backup-yield',mainYield:{total:42,ownerTakes:24,partnerTakes:18}}]; S.livestock={v:1,groups:[{id:'herd-1'}],animals:[{id:'animal-1'}],events:[{id:'event-1'}]}`);
  const recordsBackup = await ev(`buildBackupBlob()`);
  const recordsJson = await new Promise(r => { const fr = new w.FileReader(); fr.onload = () => r(fr.result); fr.readAsText(recordsBackup.blob); });
  const records = JSON.parse(recordsJson);
  check('backup preserves bank, ledger, Khata, settlement, yield, and livestock records',
    records.bankAccounts?.[0]?.id === 'backup-bank' && records.bankTransactions?.[0]?.amount === 1250
      && records.activities?.[0]?.id === 'backup-ledger' && records.khataEntries?.[0]?.id === 'backup-khata'
      && records.settlements?.[0]?.id === 'backup-settlement' && records.harvestDist?.[0]?.mainYield?.partnerTakes === 18
      && records.livestock?.animals?.[0]?.id === 'animal-1');
  ev(`S=window.__backupStateBeforeProbe; delete window.__backupStateBeforeProbe`);

  // 7. pre-import snapshot can be restored
  ev(`S.fields=[{id:'keep',name:'Keep Me',location:'z',acres:1}]`);
  const snapped = await ev(`afmSnapshotBeforeImport()`);
  check('pre-import snapshot stored', snapped === true);
  const rec = await ev(`afmDbGet('pre-import-snapshot')`);
  check('snapshot holds the pre-import data', rec && rec.state.fields[0].name === 'Keep Me');

  // 7b. heavy export libraries load on demand, not at startup
  check('export libraries are NOT loaded at startup', ev(`typeof XLSX`) === 'undefined' && ev(`typeof window.jspdf`) === 'undefined' && ev(`typeof html2canvas`) === 'undefined');
  check('export functions are wrapped to load libraries first', ['exportLedgerExcel','exportLedgerPDF','exportLedgerJPEG','exportSettlementExcel','exportSettlementPDF','exportSettlementJPEG','exportHarvestRegisterPDF','exportHarvestRegisterJPEG'].every(n => ev(`typeof ${n}`) === 'function'));
  await ev(`afmLoadLib(['xlsx','pdf','canvas'])`);
  check('afmLoadLib loads Excel, PDF and image libraries', ev(`typeof XLSX`) === 'object' && ev(`typeof window.jspdf`) === 'object' && ev(`typeof html2canvas`) === 'function');
  check('Excel library works after lazy load', ev(`XLSX.utils.json_to_sheet([{a:1}]) && true`) === true);
  check('PDF library works after lazy load', ev(`typeof new window.jspdf.jsPDF().text`) === 'function');

  // 7c. accessibility: icon-only buttons get names, real names are never overwritten
  const a11yHost = w.document.createElement('div');
  a11yHost.innerHTML = '<button id="t-del" onclick="deleteSettlement(\'x\')">x</button><button id="t-add">\uFF0B</button><button id="t-back">\u2190</button><button id="t-save">Save</button><button id="t-own" aria-label="Mine">x</button>';
  w.document.body.appendChild(a11yHost);
  await new Promise(r => setTimeout(r, 120));
  const lab = id => w.document.getElementById(id).getAttribute('aria-label');
  check('a11y: delete icon button is named from its handler', lab('t-del') === 'Delete settlement', lab('t-del'));
  check('a11y: plus and arrow icons are named Add / Back', lab('t-add') === 'Add' && lab('t-back') === 'Back');
  check('a11y: buttons with text or an aria-label are left alone', lab('t-save') === null && lab('t-own') === 'Mine');
  for (const pg of ['dashboard', 'ledger', 'settlement', 'khata', 'harvest', 'admin', 'settings']) { try { ev(`showPage('${pg}')`); } catch (e) {} await new Promise(r => setTimeout(r, 100)); }
  check('a11y: no unnamed icon-only buttons on main pages', ev(`afmUnlabelledButtons()`) === 0, String(ev(`afmUnlabelledButtons()`)));
  check('a11y: click-only elements are keyboard-focusable and have button semantics', ev(`afmUnkeyboardableClickControls()`) === 0, JSON.stringify(ev(`afmUnkeyboardableClickControlDetails()`)));
  check('a11y: visible form controls all have an accessible name', ev(`afmUnlabelledFormControls()`) === 0, String(ev(`afmUnlabelledFormControls()`)));
  const keyboardHost = w.document.createElement('div');
  keyboardHost.innerHTML = '<div id="a11y-keyboard-test" onclick="window.__afmKeyboardCount=(window.__afmKeyboardCount||0)+1">Keyboard action</div>';
  w.document.body.appendChild(keyboardHost);
  await new Promise(r => setTimeout(r, 35));
  const keyboardAction = w.document.getElementById('a11y-keyboard-test');
  keyboardAction.focus();
  keyboardAction.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  keyboardAction.dispatchEvent(new w.KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
  keyboardAction.dispatchEvent(new w.KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true }));
  check('a11y: generated click-only controls support Enter and Space', keyboardAction.getAttribute('role') === 'button' && keyboardAction.tabIndex === 0 && w.__afmKeyboardCount === 2, `${keyboardAction.getAttribute('role')} / ${keyboardAction.tabIndex} / ${w.__afmKeyboardCount}`);
  keyboardHost.remove();
  const oldTrackerState = ev(`JSON.stringify(CROP_TRACKER.getStateSnapshot())`);
  ev(`CROP_TRACKER.replaceStateSnapshot({schemaVersion:1,trackers:{uiLog:{id:'uiLog',milestones:[{key:'sowing',label:'Sowing'}]}}}); CROP_TRACKER.openLogModal('uiLog','sowing')`);
  const cropLogDialog = w.document.querySelector('#ct-log-modal [role="dialog"]');
  check('crop-tracker log opens as a named, themed dialog with associated form labels',!!cropLogDialog&&cropLogDialog.getAttribute('aria-modal')==='true'&&cropLogDialog.getAttribute('aria-labelledby')==='ct-log-title'&&['ct-log-date','ct-log-item','ct-log-qty','ct-log-rate','ct-log-notes'].every(id=>w.document.getElementById(id)?.labels?.length===1)&&w.document.activeElement===cropLogDialog&&w.document.querySelector('#ct-log-modal').style.display==='flex');
  ev(`CROP_TRACKER.closeLogModal(); CROP_TRACKER.replaceStateSnapshot(JSON.parse(${JSON.stringify(oldTrackerState)}))`);
  check('pinch-zoom is allowed (no user-scalable=no / maximum-scale=1)', !/user-scalable\s*=\s*no|maximum-scale\s*=\s*1(\.0)?\b/.test(w.document.querySelector('meta[name=viewport]').content));

  // 7d. auto-backup: Documents when allowed, app storage when Documents is refused (Android 10 without legacy flag)
  const abCalls = []; let refuseDocs = false;
  w.Capacitor = { isNativePlatform: () => true, Plugins: { Filesystem: { writeFile: async o => { abCalls.push(o.directory); if (refuseDocs && o.directory === 'DOCUMENTS') throw new Error('EACCES'); return { uri: 'x' }; } } } };
  const abOk1 = await ev(`autoBackupIfDue(true)`);
  check('auto-backup writes to Documents/AdilFarm when allowed', abOk1 === true && abCalls.join() === 'DOCUMENTS' && ev(`S.dataMeta.autoBackupWhere`) === 'Documents/AdilFarm');
  refuseDocs = true; abCalls.length = 0;
  const abOk2 = await ev(`autoBackupIfDue(true)`);
  check('auto-backup falls back to app storage when Documents is refused', abOk2 === true && abCalls.join() === 'DOCUMENTS,EXTERNAL' && /app storage/.test(ev(`S.dataMeta.autoBackupWhere`)) && !ev(`S.dataMeta.autoBackupError`));
  abCalls.length = 0;
  const abParallel = await Promise.all([ev(`autoBackupIfDue(true)`), ev(`autoBackupIfDue(true)`)]);
  check('overlapping auto-backups share one fallback write', abParallel.every(Boolean) && abCalls.join() === 'DOCUMENTS,EXTERNAL');
  delete w.Capacitor;

  // Expense records are searchable and preserve actual payer amounts separately from cost shares.
  ev(`S.fields=[{id:'f1',name:'Bans Wala',location:'Taunsa',acres:5,soil:'loamy'}]; S.activities=[]; S.cycles=[]; S.partners=[{id:'p1',name:'Farah',share:50}];`);
  ev(`openAddActivity('Expense')`);
  setv('act-expense-scope','farm'); ev(`toggleExpenseScope('farm')`);
  setv('act-expense-category','Fuel / diesel'); setv('act-expense-item','Tractor diesel');
  setv('act-expense-qty','10'); setv('act-expense-unit','L'); setv('act-expense-rate','50'); ev(`syncExpenseLineTotal()`);
  ev(`actPaidBy='split'; actPayerAmountsDraft={owner:'300',partners:{p1:'200'}}; renderActivityPayerAmounts();`);
  setv('act-payer-owner-amount','300'); setv('act-payer-partner-0','200');
  ev(`saveActivity()`);
  const overhead=JSON.parse(ev(`JSON.stringify(S.activities[0]||null)`));
  const overheadRow=JSON.parse(ev(`JSON.stringify(INPUT_PURCHASES.purchaseReportRows().find(r=>r.id==='act:'+(S.activities[0]?.id||''))||null)`));
  check('farm-wide expense saves without field allocation or a fake field and calculates quantity × rate', overhead&&overhead.allocationScope==='farm'&&overhead.fieldIds.length===0&&overhead.amount===500&&overhead.baseUnitRate===50&&!ev(`S.fields.some(f=>f.migrationPlaceholder&&f.name==='Farm-wide overhead')`),JSON.stringify(overhead&&[overhead.amount,overhead.fieldIds,overhead.baseUnitRate]));
  check('purchase-by-item report shows both actual funders and the cost share', overheadRow&&overheadRow.item==='Tractor diesel'&&overheadRow.location==='Farm-wide overhead'&&/You paid PKR 300/.test(overheadRow.whoPaid)&&/Farah paid PKR 200/.test(overheadRow.whoPaid)&&/Owner 50% · Partner 50%/.test(overheadRow.costShare),overheadRow&&overheadRow.whoPaid);
  const priorUnitState=JSON.parse(ev(`JSON.stringify({unitRenames:S.unitRenames,customUnits:S.customUnits})`));
  ev(`S.unitRenames={...(S.unitRenames||{}),bag:'sack'}; S.customUnits=[...(S.customUnits||[]).filter(u=>u.name!=='ton'),{id:'cu-edit-ton',name:'ton',type:'weight',factor:1000}];`);
  ev(`editAct('${overhead?.id||''}')`);
  const editUnitSelect=dom_.getElementById('ea-expense-unit');
  const editUnitValues=editUnitSelect?[...editUnitSelect.options].map(option=>option.value):[];
  const overheadEdit=dom_.getElementById('ea-expense-item')&&dom_.getElementById('ea-expense-scope')?.value==='farm'&&dom_.getElementById('ea-expense-item').value==='Tractor diesel'&&editUnitValues.includes('sack')&&editUnitValues.includes('ton')&&editUnitSelect.value==='L';
  if(editUnitSelect) editUnitSelect.value='ton';
  ev(`saveEditAct('${overhead?.id||''}')`);
  check('Ledger edit includes renamed/custom Units master options and preserves the saved unit',overheadEdit&&ev(`S.activities[0].itemUnit`)==='ton'&&ev(`S.activities[0].allocationScope`)==='farm'&&ev(`S.activities[0].itemName`)==='Tractor diesel'&&ev(`S.activities.length`)===1);
  ev(`S.unitRenames=${JSON.stringify(priorUnitState.unitRenames||{})}; S.customUnits=${JSON.stringify(priorUnitState.customUnits||[])};`);
  ev(`S.fields.push({id:'legacy-overhead',name:'Farm-wide overhead',migrationPlaceholder:true}); S.activities[0].fieldIds=['legacy-overhead']; S.activities[0].crop='Wheat'; S.activities[0].cropId='wheat'; S.activities[0].cycleId='old-cycle'; save()`);
  check('old farm-wide records drop the fake field link and orphan placeholder safely',ev(`S.activities[0].allocationScope==='farm'&&S.activities[0].fieldIds.length===0&&!S.activities[0].cropId&&!S.activities[0].cycleId&&!S.fields.some(f=>f.id==='legacy-overhead')`));

  // Editing or deleting a water session keeps its linked cost in sync, with an audit entry on deletion.
  ev(`S.fields=[{id:'f1',name:'Bans Wala',location:'Taunsa',acres:5,soil:'loamy'}]; S.activities=[]; S.tubewells=[{id:'tw1',name:'Test Well',dieselPerHr:2,flowRate:10,paidBy:'owner'}]; S.tubewellLogs=[];`);
  ev(`openTubewellLogModal()`); setv('twl-hrs','2'); setv('twl-cost','300'); setv('twl-water','20');
  const twField=dom_.querySelector('.twf-chk'); if(twField) twField.checked=true;
  ev(`saveTwLog()`);
  let twLog=JSON.parse(ev(`JSON.stringify(S.tubewellLogs[0]||null)`));
  const originalLedgerId=twLog&&twLog.ledgerActivityId;
  check('new water session creates one linked ledger cost',twLog&&originalLedgerId&&ev(`S.activities.length`)===1&&ev(`S.activities[0].sourceId`)===twLog.id);
  ev(`openTubewellLogModal('${twLog?.id||''}')`); setv('twl-hrs','2'); setv('twl-cost','360'); setv('twl-water','25'); ev(`saveTwLog()`);
  twLog=JSON.parse(ev(`JSON.stringify(S.tubewellLogs[0]||null)`));
  check('editing a water session updates the same linked cost instead of duplicating it',twLog&&twLog.ledgerActivityId===originalLedgerId&&ev(`S.activities.length`)===1&&ev(`S.activities[0].amount`)===360);
  ev(`deleteTwLog('${twLog?.id||''}')`);
  check('deleting a water session removes its linked ledger cost and records the change',ev(`S.tubewellLogs.length`)===0&&ev(`S.activities.length`)===0&&/tubewellLogs/.test(ev(`JSON.stringify(S.auditTrail)`)));

  // Receipt images live in an IndexedDB side store while backups remain self-contained.
  const proofUrl='data:image/jpeg;base64,ZmFrZVJlY2VpcHQ=';
  ev(`S.activities=[{id:'photo-activity',type:'Expense',attachments:[{id:'photo-1',name:'receipt.jpg',type:'image/jpeg',size:12,dataUrl:'${proofUrl}',createdAt:'2026-11-27T00:00:00.000Z'}]}]`);
  ev(`save()`); await ev(`_afmFlushPendingSave()`);
  const storedPhoto=JSON.parse(ev(`JSON.stringify(S.activities[0].attachments[0])`));
  const photoStoreRecord=await ev(`afmAttachmentDbGet('${storedPhoto.storeKey}')`);
  check('receipt photo moves out of farm state into the attachment store',storedPhoto.storeKey&&!storedPhoto.dataUrl&&photoStoreRecord?.dataUrl===proofUrl);
  check('localStorage farm mirror stays small and references the stored receipt',!w.localStorage.getItem('afm2').includes('ZmFrZVJlY2VpcHQ=')&&w.localStorage.getItem('afm2').includes(storedPhoto.storeKey));
  const photoBackup=await ev(`buildBackupBlob()`);
  const photoBackupJson=await new Promise(r=>{const fr=new w.FileReader();fr.onload=()=>r(fr.result);fr.readAsText(photoBackup.blob);});
  const photoBackupState=JSON.parse(photoBackupJson);
  check('portable backup contains the full receipt image',photoBackupState.activities[0].attachments[0].dataUrl===proofUrl&&!photoBackupState.activities[0].attachments[0].storeKey);
  const photoSnapshot=await ev(`afmSnapshotBeforeImport()`);
  const photoSnapshotRecord=await ev(`afmDbGet('pre-import-snapshot')`);
  check('pre-import recovery copy also retains receipt evidence',photoSnapshot&&photoSnapshotRecord.state.activities[0].attachments[0].dataUrl===proofUrl);
  ev(`S.activities=[]; save()`); await ev(`_afmFlushPendingSave()`);
  check('removed receipt photo is pruned from the attachment store',await ev(`afmAttachmentDbGet('${storedPhoto.storeKey}')`)===null);

  // Legacy inline color combinations receive semantic colors in both appearance modes.
  const themeProbe=dom_.createElement('span'); themeProbe.setAttribute('style','color:#81c784;background:#ffffff'); themeProbe.textContent='Low contrast probe'; dom_.body.appendChild(themeProbe);
  const contrastRatio=(foreground,background)=>{
    const rgb=value=>{const m=String(value).match(/[\d.]+/g);return m&&m.length>=3?m.slice(0,3).map(Number):null;};
    const linear=value=>{const channel=value/255;return channel<=.04045?channel/12.92:((channel+.055)/1.055)**2.4;};
    const luminance=value=>{const c=rgb(value);return c&&c.length===3 ? .2126*linear(c[0])+.7152*linear(c[1])+.0722*linear(c[2]) : 0;};
    const a=luminance(foreground),b=luminance(background);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
  };
  ev(`FARM_SETTINGS.setThemePreference('dark')`); ev(`AFM_THEME_ADAPTER.refresh(document.body)`);
  let themeStyle=w.getComputedStyle(themeProbe), darkContrast=contrastRatio(themeStyle.color,themeStyle.backgroundColor);
  check('dark theme keeps legacy inline text readable',dom_.documentElement.dataset.theme==='dark'&&darkContrast>=4.5,JSON.stringify({theme:dom_.documentElement.dataset.theme,contrast:darkContrast,color:themeStyle.color,background:themeStyle.backgroundColor,tag:themeProbe.dataset.afmLowContrast}));
  ev(`FARM_SETTINGS.setThemePreference('system')`); ev(`AFM_THEME_ADAPTER.refresh(document.body)`);
  check('system appearance resolves to the current system palette',dom_.documentElement.dataset.themePreference==='system'&&dom_.documentElement.dataset.theme==='light');
  themeStyle=w.getComputedStyle(themeProbe); const lightContrast=contrastRatio(themeStyle.color,themeStyle.backgroundColor);
  check('light theme repairs legacy inline text contrast',lightContrast>=4.5,JSON.stringify({contrast:lightContrast,color:themeStyle.color,background:themeStyle.backgroundColor,tag:themeProbe.dataset.afmLowContrast}));
  themeProbe.remove();

  // SPA back closes an open form before leaving its page.
  ev(`showPage('admin'); openAddActivity('Expense')`);
  w.dispatchEvent(new w.PopStateEvent('popstate',{state:{__villicusApp:true,page:'admin'}}));
  check('Back closes an open activity form and keeps the current page',dom_.getElementById('modal-overlay').classList.contains('hidden')&&dom_.getElementById('page-admin').classList.contains('active'));

  // 8. error log captures an uncaught error
  w.dispatchEvent(new w.ErrorEvent('error', { message: 'boom test', filename: 'app.js', lineno: 7 }));
  check('error log records uncaught errors', /boom test/.test(ev(`afmErrorLogText()`)));

  // Bank register: multiple accounts, a separate personal withdrawal, transfers, and reconciliation.
  const bankBackup = ev(`JSON.stringify({bankAccounts:S.bankAccounts,bankTransactions:S.bankTransactions,bankReconciliations:S.bankReconciliations,personalExpenses:S.personalExpenses,activities:S.activities,khataParties:S.khataParties,khataEntries:S.khataEntries,settlements:S.settlements,partners:S.partners,inputCatalog:S.inputCatalog,inputPurchases:S.inputPurchases,inventory:S.inventory})`);
  ev(`S.bankAccounts=[]; S.bankTransactions=[]; S.bankReconciliations=[]; S.personalExpenses=[]; showPage('finance')`);
  [...dom_.querySelectorAll('#page-finance .erp-hub-card')].find(card=>card.querySelector('span')?.textContent.trim()==='Ledger')?.click();
  const financeLedgerHistoryParent=w.history.state?.navParent;
  w.dispatchEvent(new w.PopStateEvent('popstate',{state:w.history.state}));
  check('opening Ledger from Finance keeps Finance selected, including when its route is restored',dom_.getElementById('page-ledger').classList.contains('active')&&dom_.getElementById('nav-finance').classList.contains('active')&&!dom_.getElementById('nav-operations').classList.contains('active')&&financeLedgerHistoryParent==='finance');
  ev(`showPage('operations')`);
  [...dom_.querySelectorAll('#page-operations .erp-hub-card')].find(card=>card.querySelector('span')?.textContent.trim()==='Activity Ledger')?.click();
  check('opening Activity Ledger from Operations keeps Operations selected',dom_.getElementById('page-ledger').classList.contains('active')&&dom_.getElementById('nav-operations').classList.contains('active')&&!dom_.getElementById('nav-finance').classList.contains('active')&&w.history.state?.navParent==='operations');
  ev(`showPage('finance')`);
  check('Finance hub exposes the bank statement workspace',
    [...dom_.querySelectorAll('#page-finance .erp-hub-card span')].some(el=>el.textContent.trim()==='Bank Statement'));
  ev(`showPage('bank-statement'); bankOpenAccount()`);
  setv('bank-account-name','Farm current'); setv('bank-account-bank','Test Bank'); setv('bank-account-opening','1000');
  setv('bank-account-opening-date',ev(`todayStr()`));
  ev(`bankSaveAccount('')`);
  const activityCountBeforeBank = ev(`S.activities.length`);
  ev(`bankOpenTransaction(); document.getElementById('bank-tx-category').value='personal'; bankRefreshTransactionLink()`);
  setv('bank-tx-amount','100'); setv('bank-tx-description','Personal purchase');
  setv('bank-tx-personal-category','Food'); setv('bank-tx-personal-tags','monthly, groceries');
  ev(`bankSaveTransaction('')`);
  check('personal bank spending updates cash without adding a farm ledger expense',
    ev(`S.bankTransactions.length`)===2 && ev(`bankAccountBalance(S.bankAccounts[0].id)`)===900
      && ev(`S.activities.length`)===activityCountBeforeBank
      && ev(`S.personalExpenses[0].category`)==='Food'
      && ev(`JSON.stringify(S.personalExpenses[0].tags)`)==='["monthly","groceries"]');
  ev(`showPage('personal-expenses')`);
  check('Personal Expenses shows the linked payment and its tags',
    dom_.getElementById('personal-expenses-root')?.textContent.includes('Personal purchase')
      && dom_.getElementById('personal-expenses-root')?.textContent.includes('monthly, groceries'));
  ev(`document.getElementById('personal-expense-category').value='Food'; renderPersonalExpenses()`);
  const personalCategoryFilterWorks = dom_.getElementById('personal-expenses-root')?.textContent.includes('Personal purchase');
  ev(`document.getElementById('personal-expense-category').value='Health'; renderPersonalExpenses()`);
  check('Personal Expenses filters entries by category',
    personalCategoryFilterWorks && !dom_.getElementById('personal-expenses-root')?.textContent.includes('Personal purchase'));
  ev(`bankOpenTransaction()`);
  setv('bank-tx-amount','200'); setv('bank-tx-description','Bank-paid fertilizer');
  check('a new farm bank payment shows "Continue to Add Activity" instead of saving an expense directly',
    dom_.getElementById('bank-tx-save')?.textContent==='Continue to Add Activity');
  ev(`bankSaveTransaction('')`);
  check('continuing a farm bank payment opens the Add Activity sheet limited to payable types, with nothing saved yet',
    !dom_.getElementById('modal-overlay').classList.contains('hidden')
      && !dom_.getElementById('step-1').classList.contains('hidden')
      && [...dom_.querySelectorAll('#step-1 .atb:not(.hidden) .atl')].map(el=>el.textContent.trim()).join('|')==='Spray|Fertilizer|Seed (bought)|Labor (Shared)|Expense'
      && /Paid from Farm current/.test(dom_.querySelector('#step-1 .act-bank-banner')?.textContent||'')
      && ev(`S.bankTransactions.length`)===2 && ev(`S.activities.length`)===activityCountBeforeBank);
  ev(`selectActType('Expense'); toggleField(document.querySelector('.fchip'), S.fields[0].id, S.fields[0].acres)`);
  setv('act-expense-category','Fertilizer'); setv('act-expense-item','Bank-paid fertilizer');
  setv('total-cost','150');
  ev(`saveActivity()`);
  check('a bill that differs from the bank payment is refused and nothing is recorded',
    /bank payment is/.test(dom_.getElementById('act-form-error')?.textContent||'')
      && ev(`S.bankTransactions.length`)===2 && ev(`S.activities.length`)===activityCountBeforeBank);
  setv('total-cost','200');
  ev(`saveActivity()`);
  check('an expense saved from Add Activity creates one linked ledger expense and the bank payment',
    ev(`S.activities.length`)===activityCountBeforeBank+1
      && ev(`S.activities[0].source==='bankStatement' && S.activities[0].type==='Expense' && S.activities[0].amount===200 && S.activities[0].bankTransactionId===S.bankTransactions[2].id`)
      && ev(`S.bankTransactions[2].linkType==='activity' && S.bankTransactions[2].linkId===S.activities[0].id && S.bankTransactions[2].amount===200`)
      && ev(`bankAccountBalance(S.bankAccounts[0].id)`)===700
      && dom_.getElementById('modal-overlay').classList.contains('hidden')
      && ev(`_bankActivityContext===null`)
      && [...dom_.querySelectorAll('#step-1 .atb.hidden')].length===0,
    ev(`JSON.stringify({err:document.getElementById('act-form-error')?.textContent,acts:S.activities.length,tx:S.bankTransactions.length})`));
  const khataEntryCountBeforeBank = ev(`S.khataEntries.length`);
  ev(`S.khataParties.push({id:uid(),name:'Bank-flow vendor',type:'Vendor'}); bankOpenTransaction(); document.getElementById('bank-tx-category').value='khata'; bankRefreshTransactionLink()`);
  const bankFlowPartyId = ev(`S.khataParties[S.khataParties.length-1].id`);
  setv('bank-tx-khata-party',bankFlowPartyId); setv('bank-tx-amount','50'); setv('bank-tx-description','Vendor payment');
  ev(`bankSaveTransaction('')`);
  check('a new Khata payment links one bank transfer entry without creating a farm expense',
    ev(`S.khataEntries.length`)===khataEntryCountBeforeBank+1
      && ev(`S.khataEntries[S.khataEntries.length-1].method`)==='Bank transfer'
      && ev(`S.khataEntries[S.khataEntries.length-1].sign`)===1
      && ev(`S.khataEntries[S.khataEntries.length-1].bankTransactionId===S.bankTransactions[3].id`)
      && ev(`S.activities.length`)===activityCountBeforeBank+1
      && ev(`bankAccountBalance(S.bankAccounts[0].id)`)===650);
  ev(`S.partners.push({id:'bank-test-partner',name:'Bank flow partner',share:50}); bankOpenTransaction(); document.getElementById('bank-tx-category').value='partner'; bankRefreshTransactionLink()`);
  setv('bank-tx-partner','bank-test-partner'); setv('bank-tx-amount','30'); setv('bank-tx-description','Partner payment');
  ev(`bankSaveTransaction('')`);
  check('a bank payment creates a linked partner settlement and offsets the balance',
    ev(`S.settlements[S.settlements.length-1].from==='owner' && S.settlements[S.settlements.length-1].balanceOffsetAmount===30 && S.settlements[S.settlements.length-1].bankTransactionId===S.bankTransactions[S.bankTransactions.length-1].id`)
      && ev(`bankAccountBalance(S.bankAccounts[0].id)`)===620,
    ev(`JSON.stringify({error:document.getElementById('bank-tx-error')?.textContent,kind:document.getElementById('bank-tx-kind')?.value,category:document.getElementById('bank-tx-category')?.value,partner:document.getElementById('bank-tx-partner')?.value,amount:document.getElementById('bank-tx-amount')?.value,settlement:S.settlements[S.settlements.length-1],transaction:S.bankTransactions[S.bankTransactions.length-1],balance:bankAccountBalance(S.bankAccounts[0].id)})`));
  ev(`bankOpenTransaction(); document.getElementById('bank-tx-kind').value='income'; bankRefreshTransactionForm(); document.getElementById('bank-tx-category').value='partner'; bankRefreshTransactionLink()`);
  setv('bank-tx-partner','bank-test-partner'); setv('bank-tx-amount','20'); setv('bank-tx-description','Partner deposit');
  ev(`bankSaveTransaction('')`);
  check('a partner deposit creates a settlement that reduces the partner balance',
    ev(`S.settlements[S.settlements.length-1].from==='partner' && S.settlements[S.settlements.length-1].balanceOffsetAmount===20 && S.settlements[S.settlements.length-1].bankTransactionId===S.bankTransactions[S.bankTransactions.length-1].id`)
      && ev(`bankAccountBalance(S.bankAccounts[0].id)`)===640,
    ev(`JSON.stringify({settlement:S.settlements[S.settlements.length-1],transaction:S.bankTransactions[S.bankTransactions.length-1],balance:bankAccountBalance(S.bankAccounts[0].id)})`));
  let stockFlowError='';
  try {
    ev(`bankOpenTransaction(); document.getElementById('bank-tx-category').value='stock'; bankRefreshTransactionLink(); bankOpenInputPurchase(); INPUT_PURCHASES.openCatalogModal('Other input','ap')`);
    setv('ipc-name','Bank flow stock test'); setv('ipc-base','kg'); setv('ipc-pack-label','kg'); setv('ipc-pack-factor','1');
    ev(`INPUT_PURCHASES.saveCatalogItem('Other input','ap')`);
    setv('ap-qty','2'); setv('ap-unit','kg'); setv('ap-rate','25'); setv('ap-total','50');
    ev(`INPUT_PURCHASES.saveModal('')`);
  } catch(error) { stockFlowError=String(error?.message||error); ev(`closeGenericModal()`); }
  check('bank-paid stock purchase adds inventory without creating a crop expense',
    !stockFlowError
      && ev(`S.inputPurchases[0]?.destination==='store' && S.bankTransactions[S.bankTransactions.length-1]?.category==='stock' && S.bankTransactions[S.bankTransactions.length-1]?.linkType==='inputPurchase'`)
      && ev(`S.activities.length`)===activityCountBeforeBank+1
      && ev(`S.inventory.some(item=>item.name==='Bank flow stock test' && item.qty===2)`)
      && ev(`bankAccountBalance(S.bankAccounts[0].id)`)===590,
    stockFlowError || ev(`JSON.stringify({purchase:S.inputPurchases[0],transaction:S.bankTransactions[S.bankTransactions.length-1],inventory:S.inventory.find(item=>item.name==='Bank flow stock test'),balance:bankAccountBalance(S.bankAccounts[0].id)})`));
  ev(`bankOpenAccount()`);
  setv('bank-account-name','Savings'); setv('bank-account-bank','Test Bank'); setv('bank-account-opening','0');
  ev(`bankSaveAccount('')`);
  const bankIds = JSON.parse(ev(`JSON.stringify(S.bankAccounts.map(a=>a.id))`));
  ev(`bankSelectAccount(${JSON.stringify(bankIds[0])}); bankOpenTransaction(); document.getElementById('bank-tx-kind').value='transfer'; bankRefreshTransactionForm()`);
  setv('bank-tx-amount','250'); setv('bank-tx-destination',bankIds[1]);
  ev(`bankSaveTransaction('')`);
  check('transfers create matching entries without changing total across accounts',
    ev(`bankAccountBalance(${JSON.stringify(bankIds[0])})`)===340
      && ev(`bankAccountBalance(${JSON.stringify(bankIds[1])})`)===250);
  ev(`bankSelectAccount(${JSON.stringify(bankIds[0])}); bankOpenReconciliation()`);
  setv('bank-recon-date',ev(`todayStr()`));
  setv('bank-recon-balance','340');
  ev(`bankSaveReconciliation(${JSON.stringify(bankIds[0])})`);
  check('an exact statement closing balance reconciles the account',
    ev(`S.bankReconciliations[0].status`)==='reconciled'
      && ev(`S.bankTransactions.filter(t=>t.accountId===${JSON.stringify(bankIds[0])}).every(t=>t.reconciled)`));
  ev(`showPage('dash')`);
  check('dashboard shows the cumulative balance and each account balance',
    dom_.getElementById('dash-bank-balance')?.textContent.includes(ev(`fmtRs(590)`))
      && dom_.getElementById('dash-bank-balance')?.textContent.includes('Farm current')
      && dom_.getElementById('dash-bank-balance')?.textContent.includes('Savings'));
  ev(`const b=JSON.parse(${JSON.stringify(bankBackup)}); S.bankAccounts=b.bankAccounts||[]; S.bankTransactions=b.bankTransactions||[]; S.bankReconciliations=b.bankReconciliations||[]; S.personalExpenses=b.personalExpenses||[]; S.activities=b.activities||[]; S.khataParties=b.khataParties||[]; S.khataEntries=b.khataEntries||[]; S.settlements=b.settlements||[]; S.partners=b.partners||[]; S.inputCatalog=b.inputCatalog||[]; S.inputPurchases=b.inputPurchases||[]; S.inventory=b.inventory||[]; save(); showPage('admin')`);

  console.log(res.join('\n')); console.log('startup/runtime errors:', JSON.stringify([...new Set(errors)]));
  if(res.some(line=>line.startsWith('FAIL '))||errors.length) process.exitCode=1;
  dom.window.close();
}, 0)).catch(e=>console.log('TEST HARNESS ERROR', e && (e.name+': '+e.message)));
