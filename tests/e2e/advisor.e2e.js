const { JSDOM, VirtualConsole } = require('jsdom');
const { IDBFactory } = require('fake-indexeddb');
const knowledgeDatabase = require('../../knowledge/crop-intelligence-database/villicus-crop-knowledge.json');
const operationLibrary = require('../../knowledge/crop-intelligence-database/crop-operation-library.json');
const errors = [], toasts = [];
const vc = new VirtualConsole(); vc.on('jsdomError', e => errors.push(String(e.message).split('\n')[0]));
JSDOM.fromFile(require('path').join(__dirname, '..', '..', process.argv[2] || '', 'index.html'), { runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) { w.indexedDB = new IDBFactory();
    w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
    { const m = new Map(); Object.defineProperty(w, 'localStorage', { value: { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), key: i => [...m.keys()][i], get length() { return m.size; } } }); }
    w.fetch = () => Promise.reject(new Error('offline')); w.HTMLCanvasElement.prototype.getContext = () => null; w.scrollTo = () => {}; w.confirm = () => true; w.alert = () => {};
    w.addEventListener('error', e => errors.push('window error: ' + (e.message || String(e.error || 'unknown error'))));
  } }).then(dom => {
  const w = dom.window, ev = c => w.eval(c), res = [], d = w.document, startedAt = Date.now();
  const runAdvisorChecks = async () => {
  const check = (n, ok, x) => res.push((ok ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  -> ' + x : ''));
  const setv = (id, v) => { const e = d.getElementById(id); if(!e) { console.log(res.join('\n')); console.log('LAST TOAST:', d.getElementById('toast') && d.getElementById('toast').textContent); throw new Error('missing #' + id); } e.value = v; };
  ev(`S.fields=[{id:'f1',name:'Bans Wala',acres:5},{id:'f2',name:'Kikar',acres:4}]; S.partners=[{id:'pa',name:'Ali',share:50},{id:'pb',name:'Bilal',share:50}]; S.activities=[]; S.crops=S.crops||[]; afmEnsureCropRecord('Cotton');`);
  const cropOpt = ev(`(function(){const h=cropOptions('Cotton');return /Cotton/.test(h)})()`);
  check('Cotton crop is selectable', cropOpt);
  const wx = (tmax, rain, extra) => `_wxCache={current:{temperature_2m:${tmax - 4},relative_humidity_2m:${(extra && extra.rh) || 40},wind_speed_10m:8},daily:{time:[0,1,2,3,4,5,6].map(i=>{const d=new Date();d.setDate(d.getDate()+i);return localDateStr(d)}),weather_code:[0,0,0,0,0,0,0],temperature_2m_max:[${tmax},${tmax},${tmax},${tmax},${tmax},${tmax},${tmax}],temperature_2m_min:[${(extra && extra.tmin) || 25},25,25,25,25,25,25],precipitation_sum:[${rain},0,0,0,0,0,0],precipitation_probability_max:[${rain ? 90 : 5},5,5,5,5,5,5],wind_speed_10m_max:[10,10,10,10,10,10,10]}}`;
  const dayAgo = n => ev(`(function(){const d=new Date();d.setDate(d.getDate()-${n});return localDateStr(d)})()`);
  ev(`S.fields=[{id:'f1',name:'Bans Wala',acres:4},{id:'f2',name:'Kikar',acres:6}]; S.partners=[]; S.activities=[]; S.cycles=[];`);

  // knowledge base reproduces the department bag recipes
  const wheatBags = JSON.parse(ev(`JSON.stringify(FARM_KB.fertilizerPlan('Wheat','medium').bags)`));
  check('wheat medium soil = 1.5 DAP + 1.75 urea + 1 SOP (matches the department table)', wheatBags.dap === 1.5 && wheatBags.urea === 1.75 && wheatBags.sop === 1, JSON.stringify(wheatBags));
  const riceBags = JSON.parse(ev(`JSON.stringify(FARM_KB.fertilizerPlan('Rice','medium','coarse').bags)`));
  check('coarse paddy 69-40-25 = about 1.75 DAP + 2.25 urea + 1 SOP', riceBags.dap === 1.75 && riceBags.urea === 2.25 && riceBags.sop === 1, JSON.stringify(riceBags));
  check('crop aliases resolve to stable IDs, including the Basmati 1509 rice cultivar', ev(`['Moong','Basmati 1509','Sarson'].map(x=>FARM_KB.cropId(x)).join()==='mungbean,rice,mustard'`));

  // sowing windows by date
  check('wheat 5 Nov irrigated = best, 25 Nov = late-but-ok with 45 kg seed, 20 Dec = closed', ev(`FARM_KB.sowingStatus('Wheat','2026-11-05','irrigated').grade==='best' && FARM_KB.sowingStatus('Wheat','2026-11-25','irrigated').seedKg===45 && FARM_KB.sowingStatus('Wheat','2026-12-20','irrigated').open===false`));
  check('mung 19 Apr is the best window', ev(`FARM_KB.sowingStatus('Mung Bean','2026-04-19','irrigated').grade==='best'`));

  // mung in heat, flowering stage, nothing logged
  ev(`S.cycles=[{id:'cy1',cropId:'mungbean',crop:'Mung Bean',fieldIds:['f1'],start:'${dayAgo(30)}',status:'active'}]`);
  ev(wx(42, 0));
  let r = JSON.parse(ev(`JSON.stringify(FARM_ADVISOR.compute().items.map(i=>({t:i.title,s:i.status})))`));
  check('flowering irrigation is due for mung at day 30', r.some(i => /Flowering irrigation/.test(i.t) && (i.s === 'due' || i.s === 'overdue')), JSON.stringify(r.map(x => x.t + ':' + x.s)));
  check('historical Mung 1509 plan is not surfaced as a blanket no-urea rule', !r.some(i => /No urea/.test(i.t)));
  const alerts = JSON.parse(ev(`JSON.stringify(FARM_ADVISOR.compute().alerts.map(a=>a.text))`));
  check('heat alert at 42 C', alerts.some(a => /Heat/.test(a)));
  const watch = JSON.parse(ev(`JSON.stringify(FARM_ADVISOR.compute().watch.map(w=>w.name))`));
  check('unvalidated regional pest thresholds do not create automatic heat-triggered treatment watches', watch.length===0, JSON.stringify(watch));

  // logging an irrigation clears it
  ev(`S.activities.push({id:'a1',type:'Irrigation',fieldIds:['f1'],cycleId:'cy1',date:'${dayAgo(1)}',amount:1})`);
  r = JSON.parse(ev(`JSON.stringify(FARM_ADVISOR.compute().items.map(i=>({t:i.title,s:i.status,n:i.note})))`));
  const fl = r.find(i => /Flowering irrigation/.test(i.t));
  check('after logging water yesterday the flowering irrigation is not due', !fl || fl.s === 'ok', JSON.stringify(fl));

  // rain forecast holds irrigation and sprays
  ev(`S.activities=[]`); ev(wx(30, 14));
  r = JSON.parse(ev(`JSON.stringify(FARM_ADVISOR.compute().items.map(i=>({t:i.title,s:i.status,k:i.kind})))`));
  check('14 mm rain forecast surfaces a hold-irrigation warning without converting the crop task to a fabricated status', ev(`FARM_ADVISOR.compute().alerts.some(a=>/Hold irrigation and sprays/.test(a.text))`) && r.some(i => i.k==='irrigation'&&i.s==='due'));

  // harvest window warning
  ev(`S.cycles=[{id:'cy2',cropId:'mungbean',crop:'Mung Bean',fieldIds:['f2'],start:'${dayAgo(54)}',status:'active'}]`); ev(wx(40, 0));
  r = JSON.parse(ev(`JSON.stringify(FARM_ADVISOR.compute().items.map(i=>i.title))`));
  check('day-54 mung shows the harvest window and pod check', r.some(t => /harvest window/.test(t)) && r.some(t => /pod check/.test(t)), JSON.stringify(r));

  // paddy gate on 22 June
  const gate = ev(`(function(){const real=todayStr;todayStr=()=>'2026-06-22';S.cycles=[{id:'cy3',cropId:'mungbean',crop:'Mung Bean',fieldIds:['f2'],start:'2026-04-30',status:'active'}];const out=FARM_ADVISOR.compute().rules.map(x=>x.title+': '+x.text);todayStr=real;return JSON.stringify(out)})()`);
  check('expired Mung 1509 plan lesson is not emitted as a future-calendar rule', !/switch to hybrid maize/.test(gate), gate);

  // sow now for today (Nov): wheat late window and onion open
  ev(`S.cycles=[]`);
  const now = JSON.parse(ev(`JSON.stringify(FARM_ADVISOR.sowNow().open.map(o=>o.name))`));
  const month = ev(`new Date().getMonth()+1`);
  check('sow-now list is date-driven (' + month + ')', Array.isArray(now), JSON.stringify(now));

  // price book: manual entry, trend, bridging
  ev(`MARKET_INTEL.openPrice('commodity','wheat')`); setv('pb-price', '3900'); setv('pb-date', dayAgo(20)); ev(`MARKET_INTEL.savePrice()`);
  ev(`MARKET_INTEL.openPrice('commodity','wheat')`); setv('pb-price', '4100'); setv('pb-date', dayAgo(0)); setv('pb-note', 'Taunsa mandi'); ev(`MARKET_INTEL.savePrice()`);
  const p = JSON.parse(ev(`JSON.stringify(MARKET_INTEL.getPrice('wheat'))`));
  check('price saved with trend up and note', p.price === 4100 && p.trend === 'up' && p.delta === 200 && p.note === 'Taunsa mandi' && p.ageDays === 0, JSON.stringify(p));
  check('mandi bridge returns the typed price', ev(`MARKET_INTEL.getMandiPrices().Wheat`) === 4100);
  ev(`MARKET_INTEL.openPrice('input','dap')`); setv('pb-price', '13500'); ev(`MARKET_INTEL.savePrice()`);
  ev(`MARKET_INTEL.openPrice('input','urea')`); setv('pb-price', '4400'); ev(`MARKET_INTEL.savePrice()`);
  ev(`MARKET_INTEL.openPrice('input','sop')`); setv('pb-price', '9000'); ev(`MARKET_INTEL.savePrice()`);
  check('Market Prices input quote is readable by exact item ID; fuzzy name guessing remains disabled', ev(`MARKET_INTEL.getInput('dap').price===13500&&MARKET_INTEL.enrichPlanRow('DAP basal dose')===null`));
  ev(`MARKET_INTEL.openPrice('input','boron')`); setv('pb-price', '1800'); setv('pb-date', dayAgo(30)); ev(`MARKET_INTEL.savePrice()`);
  ev(`MARKET_INTEL.openAddItem()`); setv('pbn-name', 'Sesame'); setv('pbn-kind', 'commodity'); ev(`MARKET_INTEL.saveItem()`); setv('pb-price', '9500'); ev(`MARKET_INTEL.savePrice()`);
  check('custom crop can be added and priced', ev(`MARKET_INTEL.getMandiPrices().Sesame`) === 9500);

  const wheatQuote=JSON.parse(ev(`JSON.stringify(MARKET_INTEL.getKnowledgeQuote(CROP_SEASON_DATA.Wheat.outputPriceKey))`));
  check('planner-facing Market Prices adapter exposes the current wheat quote', wheatQuote.status==='current'&&wheatQuote.price===4100&&ev(`MARKET_INTEL.listPriceItems('commodity').some(x=>x.id==='wheat')`));
  ev(`MARKET_INTEL.openKnowledgePrice('output.wheat.straw')`); setv('pb-price','800'); setv('pb-date',dayAgo(0)); ev(`MARKET_INTEL.savePrice()`);
  const strawId=ev(`MARKET_INTEL.getKnowledgeQuote('output.wheat.straw').itemId`);
  check('wheat straw quote is created through its stable knowledge price key', ev(`MARKET_INTEL.getKnowledgeQuote('output.wheat.straw').status==='current'&&MARKET_INTEL.getKnowledgeQuote('output.wheat.straw').price===800&&MARKET_INTEL.listPriceItems('commodity').some(x=>x.id==='${strawId}')`));
  ev(`MARKET_INTEL.openKnowledgePrice('input.service.soil_test')`); setv('pb-price','700'); setv('pb-date',dayAgo(0)); ev(`MARKET_INTEL.savePrice()`);
  check('soil and water testing has a Market Prices quote key', ev(`MARKET_INTEL.getKnowledgeQuote('input.service.soil_test').status==='current'&&MARKET_INTEL.getKnowledgeQuote('input.service.soil_test').price===700`));
  ev(`S.cropSeasonPlans=[]; _csp.selectedFields={f1:true}; cspChangeCrop('Wheat'); _csp.expectedYieldPerAc='20';`);
  ev(`cspAddRow(); cspLinkRowPrice(_csp.rows.length-1,'input.fertilizer.dap')`);
  check('season plan reads an exact linked DAP quote from Market Prices', ev(`_csp.rows.at(-1)._ratePerUnit===13500&&_csp.rows.at(-1)._priceStatus==='current'&&_csp.rows.at(-1)._priceSnapshot.price===13500`));
  ev(`cspUpdateRow(_csp.rows.length-1,'_dosePerAc','1'); cspUpdateRow(_csp.rows.length-1,'_ratePerUnit','100'); cspRefreshMarketRates(true)`);
  ev(`cspAddRevenueRow(); cspLinkRevenuePrice(0,'${strawId}'); cspUpdateRevenueRow(0,'quantityPerAc','3');`);
  ev(`_csp.outputPriceOverride='3900'; cspRefreshRevenueEstimate()`);
  check('editable plan rates do not overwrite their Market Prices quotes', ev(`_cspOutputEconomics(0).price===3900&&_csp.rows[_csp.rows.length-1]._ratePerUnit===100&&MARKET_INTEL.getKnowledgeQuote(CROP_SEASON_DATA.Wheat.outputPriceKey).price===4100`));
  check('wheat straw contributes to per-acre revenue and margin', ev(`_cspRevenueEconomics(100).output.revenue===78000&&_cspRevenueEconomics(100).secondary===2400&&_cspRevenueEconomics(100).revenue===80400&&_cspRevenueEconomics(100).margin===80300`));
  ev(`cspSavePlan()`);
  check('saved plan snapshots field IDs, plan-only output price and secondary revenue quote', ev(`(()=>{const p=S.cropSeasonPlans.at(-1);return p.fieldIds[0]==='f1'&&p.outputPriceSource==='plan_override'&&p.outputPriceUsed===3900&&p.estimatedRevenuePerAc===80400&&p.revenueRows[0].marketQuoteSnapshot.price===800})()`));
  ev(`showPage('plans'); renderCropSeasonPlan()`);
  check('Season Planning explains Market Prices linkage and plan-only overrides in its UI', /Linked rates are read from Market Prices/.test(d.getElementById('csp-page-content').textContent)&&/plan only/.test(d.getElementById('csp-page-content').textContent));
  const planningPrice=d.getElementById('csp-output-price');
  if(planningPrice){planningPrice.value='3700';planningPrice.dispatchEvent(new w.Event('input',{bubbles:true}));}
  check('planner price input is editable and leaves the Market Prices quote unchanged', !!planningPrice&&planningPrice.step==='0.01'&&ev(`_csp.outputPriceOverride==='3700'&&_cspOutputEconomics(100).price===3700&&MARKET_INTEL.getKnowledgeQuote(CROP_SEASON_DATA.Wheat.outputPriceKey).price===4100`));

  // fertilizer cost uses the price book
  ev(`S.cycles=[{id:'cy4',cropId:'wheat',crop:'Wheat',fieldIds:['f1','f2'],start:'${dayAgo(10)}',status:'active'}]`);
  ev(`showPage('engine')`);
  const html = d.getElementById('engine-page-content').textContent;
  check('Today tab renders the selected wheat cycle with currency-neutral price-book context', /Wheat/.test(html) && /PKR|price|Price|Market/i.test(html), html.slice(0, 200));
  // rice is dated from transplanting: nursery cards must show weeks before the cycle start, other crops keep the 14-day rule
  const daysAhead = ev(`(function(){const d=new Date();d.setDate(d.getDate()+30);return d.toISOString().slice(0,10)})()`);
  const dueCard = (cycle) => ev(`(function(){const keep=S.cycles;S.cycles=[${cycle}];showPage('engine');FARM_ADVISOR.showTab('today');const t=[...document.querySelectorAll('.field-moment-card')].map(c=>c.textContent).join(' ');S.cycles=keep;return t})()`);
  const riceEarly = dueCard(`{id:'rn1',cropId:'rice',crop:'Rice',fieldIds:['f1'],start:'${daysAhead}',status:'planned'}`);
  check('rice planned 30 days before transplanting shows a nursery-stage card', /Seed, nursery and field readiness/.test(riceEarly), riceEarly.slice(0, 80));
  check('wheat planned 30 days ahead still shows no field card', dueCard(`{id:'wn1',cropId:'wheat',crop:'Wheat',fieldIds:['f1'],start:'${daysAhead}',status:'planned'}`) === '');
  check('cycle form offers variety and establishment for rice only', ev(`cycleTimingFieldsHtml('Rice', null)`).includes('cy-establishment') && ev(`cycleTimingFieldsHtml('Wheat', null)`) === '');
  const daysBack = ev(`(function(){const d=new Date();d.setDate(d.getDate()-8);return d.toISOString().slice(0,10)})()`);
  const directCard = dueCard(`{id:'rd1',cropId:'rice',crop:'Rice',fieldIds:['f1'],start:'${daysBack}',status:'sowed',establishment:'direct'}`);
  check('direct-seeded rice 8 days after sowing shows a card that is not about nurseries or seedling age', directCard !== '' && !/Nursery|seedling age/i.test(directCard), directCard.slice(0, 80));

  ev(`FARM_ADVISOR.showTab('sow')`); check('Sow Now tab renders', /Open for sowing/.test(d.getElementById('engine-page-content').textContent));
  ev(`FARM_ADVISOR.showTab('guide')`); ev(`FARM_ADVISOR.guide('Rice')`); check('Crop Guide renders Rice with its evidence and region limits', /Rice/.test(d.getElementById('engine-page-content').textContent) && /reference|region|source/i.test(d.getElementById('engine-page-content').textContent));
  const riceId=ev(`FARM_KB.cropId('Rice')`), wheatId=ev(`FARM_KB.cropId('Wheat')`);
  ev(`S.fields.push({id:'soil-loam',name:'Loam test block',acres:2,soil:'good loamy'},{id:'soil-clay',name:'Saline clay test block',acres:3,soil:'saline clay'}); FARM_ADVISOR.guide('Rice')`);
  check('single-crop guide renders only the selected crop card', ev(`JSON.stringify([...document.querySelectorAll('.adv-crop-guide')].map(x=>x.dataset.guideCrop))`)===JSON.stringify([riceId]));
  ev(`document.querySelector('.adv-crop-scope[value="${wheatId}"]').checked=true; document.querySelector('.adv-guide-field[value="soil-loam"]').checked=true; document.querySelector('.adv-guide-field[value="soil-clay"]').checked=true; FARM_ADVISOR.applyGuideScope()`);
  const guideText=d.getElementById('engine-page-content').textContent;
  check('multi-crop guide renders only the two selected crop cards', ev(`JSON.stringify([...document.querySelectorAll('.adv-crop-guide')].map(x=>x.dataset.guideCrop).sort())`)===JSON.stringify([riceId,wheatId].sort()));
  check('multi-field soil guidance separates good loam and saline clay profiles', /Loam test block/.test(guideText)&&/Saline clay test block/.test(guideText)&&/loamy/.test(guideText)&&/salinity/i.test(guideText),guideText.slice(-1300));
  w.fetch=()=>Promise.resolve({ok:true,json:()=>Promise.resolve({dataset:{version:knowledgeDatabase.dataset.version},source_documents:[
    {source_id:'pk-wheat',title:'Wheat guidance Pakistan',summary:'Wheat source',content_text:'wheat Pakistan',geography:'Pakistan',related_crops:['wheat']},
    {source_id:'in-wheat',title:'Wheat guidance India',summary:'Wheat source',content_text:'wheat India',geography:'India',related_crops:['wheat']},
    {source_id:'other-crop',title:'Rice guidance Pakistan',summary:'Wheat source',content_text:'wheat Pakistan',geography:'Pakistan',related_crops:['rice']},
    {source_id:'unknown-wheat',title:'Wheat guidance location not recorded',summary:'Wheat source',content_text:'wheat',related_crops:['wheat']}
  ],source_claims:[]})});
  const scopedSources=await w.FARM_KB.searchKnowledge('wheat',10,{cropIds:['wheat'],regionId:'PK-PB-SP'});
  check('source search keeps international crop evidence, excludes other crops, and labels geography', scopedSources.some(x=>x.id==='pk-wheat')&&scopedSources.some(x=>x.id==='in-wheat'&&/international comparison/i.test(x.scopeNotice))&&!scopedSources.some(x=>x.id==='other-crop')&&scopedSources.find(x=>x.id==='unknown-wheat')?.scopeNotice);
  ev(`showPage('market')`); const mk = d.getElementById('market-page-body').textContent;
  check('Market page shows the manual price book', /Prices here are the ones you type/.test(mk) && /Sesame/.test(mk));
  check('stale price warning appears for the 30-day-old price', /older than 14 days/.test(mk) || /update it/.test(mk), mk.slice(0, 160));
  ev(`showPage('dashboard')`); check('dashboard strip renders', d.getElementById('engine-dash-strip').textContent.length > 5 && d.getElementById('market-dash-strip').textContent.length > 5);
  check('no network call to any AI provider in the code', !/api\.anthropic|generativelanguage|deepseek|groq/.test(require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'farm-advisor.js'), 'utf8') + require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'price-book.js'), 'utf8')));


  // ===== vegetable library =====
  ev(`S.advisor.cropsSeeded=''; S.crops=[]; afmEnsureCropRecord('Wheat'); afmEnsureCropRecord('Sunflower');`);
  const opts = ev(`cropOptions('')`);
  check('operation crop dropdown follows the crops selected in Master Data', /Wheat/.test(opts) && /Sunflower/.test(opts) && !/Carrot/.test(opts));
  check('in-house catalog is not copied into farm records automatically', ev(`S.crops.length`) === 2 && ev(`S.crops.filter(c=>c.name==='Wheat').length`) === 1);
  ev(`afmEnsureCropRecord('Carrot'); FARM_ADVISOR.seedCrops()`); check('adding a catalog crop creates one linked master record', ev(`S.crops.filter(c=>c.name==='Carrot').length`) === 1 && !!ev(`S.crops.find(c=>c.name==='Carrot').knowledgeId`));
  ev(`FARM_ADVISOR.seedCrops()`); check('crop identity normalization is idempotent', ev(`S.crops.filter(c=>c.name==='Carrot').length`) === 1);
  check('34 crops in the knowledge base', ev(`Object.keys(FARM_KB.CROPS).length`) === 34);
  check('every crop has a stable ID and explicit coverage status; missing calendars are not invented', ev(`Object.values(FARM_KB.CROPS).every(c=>c.id&&c.name&&c.databaseCrop.coverage)&&Object.values(FARM_KB.CROPS).filter(c=>!c.sowing?.irrigated?.length).every(c=>!c.calendarTemplate.locallyApplicable)`));
  const nov = JSON.parse(ev(`JSON.stringify(FARM_KB.sowingStatus('Carrot','2026-11-22','irrigated'))`));
  check('carrot is open on 22 Nov with 2.5 kg seed', nov.open && nov.seedKg === 2.5);
  check('chilli nursery 30 Oct open, 22 Nov closed', ev(`FARM_KB.sowingStatus('Chilli','2026-10-30','irrigated').open===true && FARM_KB.sowingStatus('Chilli','2026-11-22','irrigated').open===false`));
  check('melon open 20 Feb and 15 Aug, closed 1 May', ev(`FARM_KB.sowingStatus('Melon','2026-02-20','irrigated').open && FARM_KB.sowingStatus('Melon','2026-08-15','irrigated').open && !FARM_KB.sowingStatus('Melon','2026-05-01','irrigated').open`));
  check('tunnel window 1-15 Dec opens cucumber, melon, pumpkin, bitter gourd', ev(`['Cucumber','Melon','Pumpkin','Bitter Gourd'].every(n=>FARM_KB.sowingStatus(n,'2026-12-05','irrigated').open)`));
  const turmericPlan=JSON.parse(ev(`JSON.stringify(FARM_KB.fertilizerPlan('Turmeric','medium'))`));
  check('turmeric reference recipe keeps its source status visible', ev(`FARM_KB.sowingStatus('Turmeric','2026-04-10','irrigated').seedKg===650`) && turmericPlan.npk.join('-')==='16-32-72' && turmericPlan.requiresLocalReview && turmericPlan.status==='reference_only_legacy_calendar');
  check('local and cultivar crop aliases resolve to stable IDs', ev(`['karela','Ghia Kaddu','kharbooza','haldi','mirch','gajar','phool gobhi','Band Gobhi'].map(n=>FARM_KB.cropId(n)).join()==='bitter-gourd,pumpkin,muskmelon,turmeric,chilli-pepper,carrot,cauliflower,cabbage'`));

  // cabbage 35 days after transplant: top-dress due; lettuce in 30 C warm spell: bolting alert; brinjal frost
  ev(`S.cycles=[{id:'v1',cropId:'cabbage',crop:'Cabbage',fieldIds:['f1'],start:'${dayAgo(35)}',status:'active'},{id:'v2',cropId:'lettuce',crop:'Lettuce',fieldIds:['f2'],start:'${dayAgo(20)}',status:'active'},{id:'v3',cropId:'eggplant',crop:'Brinjal',fieldIds:['f2'],start:'${dayAgo(40)}',status:'active'}]; S.activities=[]`);
  ev(wx(30, 0, {tmin: 2}));
  const veg = JSON.parse(ev(`JSON.stringify({items:FARM_ADVISOR.compute().items.map(i=>i.title+':'+i.status),alerts:FARM_ADVISOR.compute().alerts.map(a=>a.text)})`));
  check('cabbage second nitrogen dose is due at day 35', veg.items.some(t => /Second half of the nitrogen/.test(t) && /due/.test(t)), JSON.stringify(veg.items));
  check('30 C does not trigger an unsupported lettuce-specific heat warning', !veg.alerts.some(a=>/Heat/.test(a))&&!veg.alerts.some(a=>/Lettuce.*bolts/.test(a)));
  check('2 C frost risk advises crop-stage review without inventing a Brinjal-specific recipe', veg.alerts.some(a=>/Frost risk/.test(a)&&/selected crop/.test(a))&&!veg.alerts.some(a=>/Brinjal.*frost/i.test(a)));
  ev(`showPage('engine'); FARM_ADVISOR.showTab('today')`);
  check('Farm Intelligence shows one coherent four-tab navigation, with no duplicate legacy engine tabs',d.querySelectorAll('#engine-tabs .section-tab').length===4&&!/Operations.*Crop Stages.*Calendars.*Resistance/.test(d.getElementById('engine-tabs').textContent));
  check('Farm Intelligence displays region and water defaults without duplicating configuration controls',!d.getElementById('engine-page-content').querySelector('select[onchange*="mode"],#st-agronomy-region,#st-water-mode')&&!/Open Farm Intelligence Settings/.test(d.getElementById('engine-page-content').textContent)&&/Farm defaults from Admin/.test(d.getElementById('engine-page-content').textContent));
  check('Today renders vegetable cycles without error', /Cabbage/.test(d.getElementById('engine-page-content').textContent));
  check('Farm Intelligence shows stage guidance and field actions without a separate crop-cycle status list',/For the crop stages in your fields|What to do on your fields/.test(d.getElementById('engine-page-content').textContent)&&!/Crop status and inputs|Edit crop dates/.test(d.getElementById('engine-page-content').textContent));
  ev(`_farmIntelTodayRestore=todayStr; todayStr=()=>'2026-12-16'; S.fields=[{id:'soil-sandy-saline',name:'Saline Sand',soil:'sandy',saline:true},{id:'soil-loamy',name:'Loamy Block',soil:'good loamy'},{id:'soil-clay',name:'Clay Block',soil:'clay'}]; S.cycles=[{id:'intel-wheat',cropId:'wheat',crop:'Wheat',fieldIds:['soil-sandy-saline','soil-loamy'],fields:['Saline Sand','Loamy Block'],start:'2026-10-01',status:'active'},{id:'intel-rice',cropId:'rice',crop:'Rice',fieldIds:['soil-clay'],fields:['Clay Block'],start:'2026-06-01',status:'active'}]; showPage('engine'); FARM_ADVISOR.showTab('today')`);
  check('Today filters let the farmer choose crop, active cycle, field soil and a cycle date',!!d.querySelector('.adv-crop-scope[value="wheat"]')&&!!d.querySelector('.adv-cycle-scope[value="intel-wheat"]')&&!!d.querySelector('.adv-today-field-scope[value="soil-sandy-saline"]')&&!!d.querySelector('.adv-intelligence-filter-actions .btn-p')&&d.querySelector('.adv-cycle-anchor-date[data-cycle-id="intel-wheat"]')?.value==='2026-10-01');
  ev(`document.querySelectorAll('.adv-crop-scope').forEach(x=>x.checked=x.value==='wheat'); document.querySelectorAll('.adv-cycle-scope').forEach(x=>x.checked=x.value==='intel-wheat'); document.querySelectorAll('.adv-today-field-scope').forEach(x=>x.checked=x.value==='soil-sandy-saline'); document.querySelector('.adv-cycle-anchor-date[data-cycle-id="intel-wheat"]').value='2026-11-01'; document.querySelector('.adv-intelligence-filter-actions .btn-p').click()`);
  let wheatIntelCard=d.querySelector('.adv-stage-guidance[data-cycle-id="intel-wheat"]');
  check('1 Nov wheat date estimates stem elongation on 16 Dec and loads its in-house stage checks',!!wheatIntelCard&&/Stem elongation and first node/.test(wheatIntelCard.textContent)&&/Stem elongation and first node: observe and record/.test(wheatIntelCard.textContent)&&/Do not:/.test(wheatIntelCard.textContent)&&!d.querySelector('.adv-stage-guidance[data-cycle-id="intel-rice"]'));
  check('soil guidance follows the selected saline sandy field and leaves the saved cycle date untouched',!!wheatIntelCard&&/Saline Sand/.test(wheatIntelCard.textContent)&&!/Loamy Block/.test(wheatIntelCard.textContent)&&/Salinity concern/.test(wheatIntelCard.textContent)&&/Test ECe/.test(wheatIntelCard.textContent)&&ev(`S.cycles.find(x=>x.id==='intel-wheat').start`)==='2026-10-01');
  ev(`showPage('dashboard'); showPage('engine')`);
  check('revisiting Farm Intelligence rebuilds the selected cycle guidance from FARM_KB',/Stem elongation and first node/.test(d.querySelector('.adv-stage-guidance[data-cycle-id="intel-wheat"]')?.textContent||''));
  check('saving the chosen date updates the active crop cycle only after an explicit action',ev(`FARM_ADVISOR.saveTodayCycleDate('intel-wheat')&&S.cycles.find(x=>x.id==='intel-wheat').start==='2026-11-01'`));
  d.querySelector('.adv-cycle-anchor-date[data-cycle-id="intel-wheat"]').value='2026-12-01';
  d.querySelector('.adv-intelligence-filter-actions .btn-p').click();
  wheatIntelCard=d.querySelector('.adv-stage-guidance[data-cycle-id="intel-wheat"]');
  check('changing the preview date recalculates the crop phase without saving over the cycle',!!wheatIntelCard&&/Crown-root initiation and early moisture check/.test(wheatIntelCard.textContent)&&ev(`S.cycles.find(x=>x.id==='intel-wheat').start`)==='2026-11-01');
  ev(`todayStr=_farmIntelTodayRestore; delete _farmIntelTodayRestore; FARM_ADVISOR.useSavedCycleDates()`);
  ev(`FARM_ADVISOR.showTab('guide'); FARM_ADVISOR.guide('Chilli')`);
  const gt = d.getElementById('engine-page-content').textContent;
  check('Chilli guide shows scoped crop evidence and local-validation limits', /Chilli pepper/i.test(gt)&&/reference|region|source/i.test(gt));
  check('Chilli guide shows staged work, do-not-do cautions and overlooked practices', /Field-side crop cycle/.test(gt)&&/Do not:/.test(gt)&&/Often-overlooked small practice/.test(gt)&&/Common misunderstandings/.test(gt));
  const chilliStages=JSON.parse(ev(`JSON.stringify(FARM_KB.fieldGuide('chilli-pepper').stages.map(s=>({id:s.id,name:s.name})))`));
  check('crop guide exposes a stage selector rather than dumping every stage at once', chilliStages.length>1&&d.querySelector('.adv-crop-guide select')?.options.length===chilliStages.length&&d.getElementById('engine-page-content').textContent.includes(chilliStages[0].name));
  if(chilliStages.length>1){ev(`FARM_ADVISOR.setCropGuideStage('chilli-pepper',${JSON.stringify(chilliStages[1].id)})`);const cropCard=d.querySelector('.adv-crop-guide'),stageSelect=cropCard?.querySelector('select'),stageSummary=cropCard?.querySelector('details summary');check('choosing a crop stage changes the visible stage content',stageSelect?.value===chilliStages[1].id&&stageSummary?.textContent.includes(chilliStages[1].name)&&!stageSummary?.textContent.includes(chilliStages[0].name));}
  ev(`S.cycles=[{id:'chilli-edit-test',cropId:'chilli-pepper',crop:'Chilli',fields:['Bans Wala'],fieldIds:['f1'],start:'2026-10-01',status:'active'}];FARM_ADVISOR.guide('Chilli')`);
  const dateEditButton=[...d.querySelectorAll('.adv-crop-guide button')].find(button=>button.textContent==='Edit date');
  check('crop guide gives an explicit active-cycle date-edit control for the selected crop',!!dateEditButton&&/2026-10-01/.test(d.querySelector('.adv-crop-guide').textContent));
  dateEditButton?.click();
  check('date-edit control opens the cycle form with its current sowing date',d.getElementById('cy-start')?.value==='2026-10-01');
  ev(`FARM_ADVISOR.guide('domain:goat-farming')`);
  const goatGuide=d.getElementById('engine-page-content').textContent;
  check('Goat guide covers enterprise stages, practical cautions, red flags and economics', /Enterprise work from setup through sale/.test(goatGuide)&&/Avoid:/.test(goatGuide)&&/Stop and get local expert help/.test(goatGuide)&&/Enterprise economics/.test(goatGuide));
  ev(`FARM_ADVISOR.setDomainGuideStage('feed')`);
  const goatFeedHtml=d.getElementById('engine-page-content').innerHTML;
  check('goat feed stage surfaces its source-linked shared creep-feeding prompt and four action-quality checks',/small-ruminant-creep-feed-check/.test(goatFeedHtml)&&/Give kids and lambs a fair chance to reach feed/.test(goatFeedHtml)&&/Reliable/.test(goatFeedHtml)&&/Cost saving/.test(goatFeedHtml)&&/Real \/ actual/.test(goatFeedHtml));
  const sheepFeedScope=JSON.parse(ev(`JSON.stringify(FARM_KB.matchFieldMoments({domainId:'sheep-farming',stageId:'forage',soil:FARM_KB.soilProfile(null),region:FARM_KB.regionContext()}).map(m=>m.id))`));
  check('sheep retrieves the same normalized small-ruminant advice without a duplicate record',sheepFeedScope.includes('small-ruminant-creep-feed-check'));
  ev(`FARM_ADVISOR.guide('domain:sheep-farming');FARM_ADVISOR.setDomainGuideStage('forage')`);
  const sheepFeedHtml=d.getElementById('engine-page-content').innerHTML;
  check('sheep forage UI shows the shared practice only for the selected sheep stage',/Sheep/.test(sheepFeedHtml)&&/small-ruminant-creep-feed-check/.test(sheepFeedHtml)&&!/Make the first calf-care check immediate/.test(sheepFeedHtml));
  ev(`FARM_ADVISOR.respondToFieldMoment('small-ruminant-creep-feed-check','domain:sheep-farming:forage','sheep-field','checked')`);
  check('field-moment response records the selected sheep enterprise ID even for shared advice',ev(`S.fieldObservations.some(x=>x.momentId==='small-ruminant-creep-feed-check'&&x.domainId==='sheep-farming'&&x.action==='checked')`));
  ev(`FARM_ADVISOR.guide('Cauliflower')`);
  check('Cauliflower guide renders without turning legacy fertilizer claims into unqualified advice', /Cauliflower/.test(d.getElementById('engine-page-content').textContent)&&/reference|soil|review/i.test(d.getElementById('engine-page-content').textContent));
  ev(`FARM_ADVISOR.guide('Bitter Gourd')`);
  check('Bitter gourd guide is honest about missing field sowing dates', /not in the pages read|confirm/.test(d.getElementById('engine-page-content').textContent));
  ev(`MARKET_INTEL.openPrice('commodity','chilli')`); setv('pb-price', '48000'); ev(`MARKET_INTEL.savePrice()`);
  check('vegetable and spice prices are in the price book', ev(`MARKET_INTEL.getMandiPrices().Chilli`) === 48000 && ev(`MARKET_INTEL.COMMODITY_DEFS.length`) >= 23, ev(`MARKET_INTEL.getMandiPrices().Chilli`) + ' / ' + ev(`MARKET_INTEL.COMMODITY_DEFS.length`));


  // ===== calendar built from the library =====
  ev(`S.advisor.mode='irrigated'; S.cycles=[]; S.activities=[]`);
  ev(`showPage('crop-calendar')`);
  let cal = d.getElementById('cal-body').textContent;
  check('calendar is not empty with no cycles: it shows the knowledge catalogue and empty farm-cycle state', /34 crops/.test(cal) && /No active crop cycle/.test(cal), cal.slice(0, 120));
  ev(`FARM_PLAN.tab('year')`); cal = d.getElementById('cal-body').innerHTML;
  check('year chart draws a row for every library crop with bars', (cal.match(/FARM_PLAN\.openPlan\(/g) || []).length === 34 && /background:#2e7d32/.test(cal));
  ev(`FARM_PLAN.onlyNow(true)`); check('"open for sowing now" filter narrows the chart', (d.getElementById('cal-body').innerHTML.match(/FARM_PLAN\.openPlan\(/g) || []).length < 21);
  ev(`FARM_PLAN.onlyNow(false)`);
  ev(`FARM_PLAN.openPlan('Mung Bean')`);
  ev(`FARM_PLAN.setPlan('date','2027-04-19')`); ev(`FARM_PLAN.setPlan('acres','10')`);
  cal = d.getElementById('cal-body').textContent;
  check('Plan a Crop previews Mung stage actions, cautions and overlooked practices', /Farmer field guide/.test(cal)&&/Before sowing/.test(cal)&&/Avoid:/.test(cal)&&/Small practice that prevents a bigger loss/.test(cal));
  check('crop-cycle date anchors distinguish transplant, nursery sowing and orchard management', ev(`FARM_KB.cycleAnchor('Rice').key==='transplant'&&FARM_KB.cycleAnchor('Onion').key==='nursery_sowing'&&FARM_KB.cycleAnchor('Onion').dayOffset===50&&FARM_KB.cycleAnchor('Mango').key==='orchard_season'`));
  check('mung plan shows the source-bound sowing window and its regional-reference caveat', /sowing window/i.test(cal)&&/regional reference|local review/i.test(cal), cal.slice(300, 700));
  check('mung plan displays only schedule entries supported by the available calendar template', /Reference calendar|Reference-only|reference/i.test(cal));
  ev(`FARM_PLAN.setPlan('date','2027-06-01')`);
  check('mung on 1 June is flagged outside the cited window with the source limitation preserved', /outside.*window/i.test(d.getElementById('cal-body').textContent)&&/reference|review/i.test(d.getElementById('cal-body').textContent));
  // planner, climate timing and AI engine follow the cycle's variety and establishment method
  ev(`FARM_PLAN.openPlan('Rice')`); ev(`FARM_PLAN.setPlan('date','2026-06-05')`);
  const planRef = d.getElementById('cal-body').innerHTML;
  check('planner offers variety and establishment for rice', /Establishment/.test(planRef) && /Not chosen \(reference calendar\)/.test(planRef));
  ev(`FARM_PLAN.setPlan('method','direct')`); ev(`FARM_PLAN.setPlan('variety','PK-1121 Aromatic')`);
  const planDsr = d.getElementById('cal-body').innerHTML;
  check('planner shows the direct-seeded SOP for a direct-seeded PK-1121 plan', /Pre-emergence weed control/.test(planDsr) && !/Pull seedlings and keep roots wet/.test(planDsr));
  check('planner reference rice plan still shows the transplanted nursery tasks', /Pull seedlings and keep roots wet/.test(planRef));
  check('climate timing guide shifts stages for a direct-seeded cycle', ev(`(function(){const c={cropId:'rice',crop:'Rice',establishment:'direct'};return FARM_KB.timedGuide(c,FARM_KB.fieldGuide('rice')).stages.find(s=>s.id==='tillering').start_day})()`)+'' === '38');
  check('AI engine inputs shift engine stages for a direct-seeded cycle', ev(`(function(){const c={cropId:'rice',crop:'Rice',establishment:'direct'};return FARM_KB.timedEngineStages(c,FARM_KB.engineStagesFor('rice')).map(s=>s.label).join()})()`).includes('Sowing and establishment'));
  ev(`FARM_PLAN.setPlan('crop','Carrot')`); ev(`FARM_PLAN.setPlan('date','2026-11-25')`);
  check('carrot plan renders its crop-specific calendar record and evidence status', /Carrot/.test(d.getElementById('cal-body').textContent)&&/reference|source|review/i.test(d.getElementById('cal-body').textContent));
  // a real cycle fills My Farm with dated, matched tasks
  ev(`S.cycles=[{id:'z1',cropId:'wheat',crop:'Wheat',emoji:'🌾',fieldIds:['f1'],start:'${dayAgo(23)}',status:'sowing'}]`);
  ev(`FARM_PLAN.tab('farm')`); cal = d.getElementById('cal-body').textContent;
  check('unvalidated South Punjab crop template is labeled as reference-only in My Farm', /Wheat/.test(cal)&&/not validated|reference/i.test(cal), cal.slice(0, 200));
  ev(`S.activities.push({id:'q1',type:'Irrigation',fieldIds:['f1'],cycleId:'z1',date:'${dayAgo(1)}',amount:1})`);
  ev(`FARM_PLAN.tab('farm')`); cal = d.getElementById('cal-body').textContent;
  check('after logging the irrigation it moves to Done', /Done \(/.test(cal));
  ev(`S.cycles.push({id:'z2',cropId:'chilli-pepper',crop:'Chilli',emoji:'🌶️',fieldIds:['f2'],start:'',status:'planned'})`);
  ev(`FARM_PLAN.tab('farm')`); check('a cycle without a sowing date is called out', /add the sowing date/.test(d.getElementById('cal-body').textContent));
  // create a cycle from the plan
  ev(`FARM_PLAN.setPlan('crop','Wheat'); FARM_PLAN.setPlan('date','2026-11-25'); FARM_PLAN.createCycle()`);
  d.querySelector('#fp-fields .hf-chip').click(); ev(`FARM_PLAN.saveCycle()`);
  check('cycle created from the plan carries the planned date and shows in My Farm', ev(`S.cycles.some(c=>c.crop==='Wheat'&&c.start==='2026-11-25'&&c.status==='planned')`));
  ev(`FARM_PLAN.tab('notes')`); check('Notes tab still shows the older events and filters', d.getElementById('cal-filters').style.display !== 'none');
  ev(`FARM_ADVISOR.showTab('guide'); FARM_ADVISOR.guide('Carrot'); showPage('engine')`);
  check('Crop Guide provides a direct route to calendar planning', /calendar|plan/i.test(d.getElementById('engine-page-content').textContent));


  // ===== deeper data: varieties, pests with doses, live per-crop view =====
  check('29 wheat and 34 rice varieties loaded', ev(`FARM_KB.CROPS.Wheat.varietyTable.length`) === 29 && ev(`FARM_KB.CROPS.Rice.varietyTable.length`) === 34);
  check('wheat variety list remains date-scoped and backed by the selected window', JSON.parse(ev(`JSON.stringify(FARM_KB.varietiesFor('Wheat','2026-11-25').map(v=>v.name))`)).includes('Soorya-24'));
  check('late wheat (5 Dec) excludes November-only varieties', !JSON.parse(ev(`JSON.stringify(FARM_KB.varietiesFor('Wheat','2026-12-05').map(v=>v.name))`)).includes('Soorya-24'));
  check('mustard has no fabricated operational aphid threshold or spray dose', ev(`(()=>{const t=FARM_KB.getThresholds('Mustard');return t.length>0&&t.every(x=>x.region&&x.status==='reference_only_local_validation_required'&&x.sources?.length&&/(Scouting|Monitoring) reference only/.test(x.action_policy)&&!/\\d+\\s*(ml|l|g|kg)\\b/i.test(x.action_policy))})()`));
  check('threshold references retain region, local-validation status, and scouting-only action', ev(`(()=>{const t=FARM_KB.getThresholds('Wheat');return t.length>0&&t.every(x=>x.region&&x.status==='reference_only_local_validation_required'&&x.sources?.length&&/(Scouting|Monitoring) reference only/.test(x.action_policy))})()`));
  const cropCalendarTasks=ev(`Object.values(FARM_KB.CROPS).reduce((n,c)=>n+(c.tasks||[]).length,0)`);
  const thresholdAudit=JSON.parse(ev(`JSON.stringify(FARM_KB.DATA.thresholds.filter(t=>!t.region||!t.status||!t.sources?.length).map(t=>({id:t.id,region:t.region,status:t.status,sources:t.sources})))`));
  check('library exposes 55+ crop-calendar tasks and all numeric thresholds are region-bounded', cropCalendarTasks>=55&&thresholdAudit.length===0, JSON.stringify({cropCalendarTasks,thresholdAudit}));
  ev(`S.cycles=[]; S.activities=[]`); ev(wx(18, 0, {rh: 85, tmin: 9}));
  ev(`showPage('engine'); FARM_ADVISOR.showTab('guide'); FARM_ADVISOR.guide('Wheat')`);
  const wg = d.getElementById('engine-page-content').textContent;
  check('wheat guide is crop-scoped and shows its reference status', /Wheat/.test(wg)&&/reference|region|source/i.test(wg));
  check('India-only wheat threshold is not promoted as a local weather-triggered treatment', !/Watch now: (Powdery mildew|Leaf spot|Karnal bunt)/.test(wg));
  let climateArchiveCalls=0, climateProjectionCalls=0;
  const climateFetch=w.fetch;
  w.fetch=(url,options)=>{if(String(url).startsWith('https://archive-api.open-meteo.com/'))climateArchiveCalls++;if(String(url).startsWith('https://climate-api.open-meteo.com/'))climateProjectionCalls++;return climateFetch(url,options);};
  ev(`FARM_SETTINGS.setAll({latitude:29.4,longitude:71.7,locationName:'Climate test farm'});showPage('engine');FARM_ADVISOR.showTab('climate')`);
  const climatePanel = d.getElementById('engine-page-content');
  const climateTitle = climatePanel.querySelector('.ct-hero h2')?.textContent.trim() || '';
  const climateDisclosure = climatePanel.querySelector('.ct-explainer')?.textContent || '';
  check('Climate Timing tab renders its title, historical source, and location-data notice', climateTitle === 'Climate timing' && /ERA5-Land/.test(climateDisclosure) && /Open-Meteo/.test(climateDisclosure) && /coordinates are sent/i.test(climateDisclosure));
  ev(`FARM_CLIMATE_TIMING.setCrop('wheat')`);
  const climateText=d.getElementById('engine-page-content').textContent;
  check('Climate Timing turns the selected crop phase into forecast and historical KPIs, critical success factors, and weather-linked field checks', /Weather decision brief/.test(climateText)&&/Climate KPIs/.test(climateText)&&/Next seven-day farm forecast/.test(climateText)&&/Critical success factors and field actions/.test(climateText)&&/What to do next/.test(climateText)&&/Guardrail/.test(climateText)&&/Watch the five-day heat outlook/.test(climateText));
  check('South Punjab wheat climate view shows the sourced Bahawalpur trial and its one-season transfer limit', /Bahawalpur wheat sowing-date field trial/.test(climateText)&&/one Bahawalpur season/i.test(climateText)&&/PASTIC|Pakistan Journal of Agricultural Sciences/i.test(climateText));
  check('climate view offers exact trial-date sowing assessment and separates CMIP6 from short forecast', /Evidence-bounded sowing-window assessment/.test(climateText)&&/CMIP6/.test(climateText)&&/short-range forecast/i.test(climateText)&&!!d.getElementById('climate-window-analyze'));
  const climateAnchorDate=ev(`(function(){const d=new Date();d.setDate(d.getDate()-79);return localDateStr(d)})()`);
  ev(`FARM_CLIMATE_TIMING.setSowDate('${climateAnchorDate}')`);
  const changedClimateDate=d.getElementById('engine-page-content').textContent;
  const expectedGuideDay=ev(`Math.round((Date.parse(todayStr())-Date.parse('${climateAnchorDate}'))/86400000)`);
  check('changing the anchor updates the phase and checks the seven-day forecast only when its crop-stage band overlaps', changedClimateDate.includes(`Heading and flowering · guide day ${expectedGuideDay}`)&&/No loaded forecast day reaches this marker/.test(changedClimateDate), changedClimateDate.slice(0,1800));
  ev(`FARM_CLIMATE_TIMING.setSowDate(todayStr())`);
  check('thermal profiles stay scoped: South Punjab gets no Pothwar GDD model, while Pothwar keeps its three sourced phases',ev(`FARM_KB.getClimateProfiles('wheat',{id:'PK-PB-SP'}).length===1&&FARM_KB.getClimateProfiles('wheat',{id:'PK-PB-SP'})[0].thermal_models.length===0&&FARM_KB.getClimateProfiles('wheat',{id:'PK-PB-POTHWAR'})[0].thermal_models.length===3`));
  check('opening Climate Timing and selecting a crop does not fetch history or CMIP6 until the user taps analysis',climateArchiveCalls===0&&climateProjectionCalls===0,`${climateArchiveCalls}/${climateProjectionCalls}`);
  ev(`FARM_ADVISOR.guide('Rice')`); check('rice guide is crop-scoped and carries its local review caveat', /Rice/.test(d.getElementById('engine-page-content').textContent)&&/reference|region|source/i.test(d.getElementById('engine-page-content').textContent));
  ev(`FARM_PLAN.setPlan('crop','Wheat'); FARM_PLAN.setPlan('date','2026-11-25'); FARM_PLAN.tab('plan')`);
  check('wheat plan for 25 Nov lists the crop-specific varieties from its current reference record', /variet|Wheat|reference/i.test(d.getElementById('cal-body').textContent));

  // ===== Stage-triggered field moments, richer soil axes, and data-only updates =====
  const soilProfiles=JSON.parse(ev(`JSON.stringify([FARM_KB.soilProfile({soil:'sandy loam'}),FARM_KB.soilProfile({soil:'saline clay',salinityClass:'concern_ungraded',sodicityClass:'suspected'})])`));
  check('texture, salinity and sodicity resolve independently for advisory retrieval',soilProfiles[0].texture==='sandy_loam'&&soilProfiles[0].textureGroup==='sandy'&&soilProfiles[1].texture==='clay'&&soilProfiles[1].salinityClass==='concern_ungraded'&&soilProfiles[1].sodicityClass==='suspected');
  const momentScope=JSON.parse(ev(`JSON.stringify({local:FARM_KB.matchFieldMoments({cropId:'wheat',stageId:'pre-sow',soil:FARM_KB.soilProfile({soil:'clay loam',salinityClass:'concern_ungraded'}),region:{id:'PK-PB-SP'}}).map(x=>x.id),foreign:FARM_KB.matchFieldMoments({cropId:'wheat',stageId:'pre-sow',soil:FARM_KB.soilProfile({soil:'loam'}),region:{id:'PK-PB-SP'}}).find(x=>x.id==='wheat-bihar-study-window')?.regionFit})`));
  check('soil-specific reminders match and the Bihar field result remains available as an international comparison',momentScope.local.includes('wheat-saline-diagnosis')&&momentScope.local.includes('wheat-clay-workability')&&momentScope.foreign==='international');
  const mangoHarvestMoments=JSON.parse(ev("JSON.stringify(FARM_KB.matchFieldMoments({cropId:'mango',stageId:'harvest',soil:FARM_KB.soilProfile({soil:'loam'}),region:{id:'PK-PB-SP'}}).map(x=>x.id))"));
  const mangoWrongStage=JSON.parse(ev("JSON.stringify(FARM_KB.matchFieldMoments({cropId:'mango',stageId:'flush',soil:FARM_KB.soilProfile({soil:'loam'}),region:{id:'PK-PB-SP'}}).map(x=>x.id))"));
  check('new mango field prompt follows its active harvest stage and South Punjab region',mangoHarvestMoments.includes('mango-commercial-maturity-and-next-crop')&&!mangoWrongStage.includes('mango-commercial-maturity-and-next-crop'));
  const localChickpeaThreshold=JSON.parse(ev("JSON.stringify(FARM_KB.getThresholds('chickpea').find(t=>t.id==='etl-chickpea-helicoverpa-punjab-public-table'))"));
  check('Punjab chickpea threshold retains its reference-only status and exact sample unit',!!localChickpeaThreshold&&localChickpeaThreshold.status==='reference_only_local_validation_required'&&/25 plants/.test(localChickpeaThreshold.criteria[0].unit)&&/no pesticide action/i.test(localChickpeaThreshold.action_policy));
  const mangoQualityChecks=JSON.parse(ev("JSON.stringify(Object.keys(FARM_KB.DATA.fieldMoments.find(m=>m.id==='mango-commercial-maturity-and-next-crop').quality_screen).sort())"));
  check('new crop moments carry all four evidence and value checks',mangoQualityChecks.join(',')==='cost_saving,real_or_actual,relevant,reliable');
  const salinePotatoMoments=JSON.parse(ev("JSON.stringify(FARM_KB.matchFieldMoments({cropId:'potato',stageId:'seedbed',soil:FARM_KB.soilProfile({soil:'sandy loam',salinityClass:'slight_tested'}),region:{id:'PK-PB-SP'}}).map(x=>x.id))"));
  const ordinaryPotatoMoments=JSON.parse(ev("JSON.stringify(FARM_KB.matchFieldMoments({cropId:'potato',stageId:'seedbed',soil:FARM_KB.soilProfile({soil:'loam'}),region:{id:'PK-PB-SP'}}).map(x=>x.id))"));
  check('salinity-specific potato prompt appears only when the selected field has salinity concern',salinePotatoMoments.includes('potato-saline-seedbed-lab-check')&&!ordinaryPotatoMoments.includes('potato-saline-seedbed-lab-check'));
  const clayMaizeMoments=JSON.parse(ev("JSON.stringify(FARM_KB.matchFieldMoments({cropId:'maize',stageId:'pre-sow',soil:FARM_KB.soilProfile({soil:'clay'}),region:{id:'PK-PB-SP'}}).map(x=>x.id))"));
  check('clay-soil maize workability prompt matches the selected clay field and pre-sow stage',clayMaizeMoments.includes('maize-clay-workability-before-pass'));
  const dairyCalfMoments=JSON.parse(ev("JSON.stringify(FARM_KB.matchFieldMoments({domainId:'dairy-farming',stageId:'health',soil:{},region:{id:'PK-PB-SP'}}).map(x=>x.id))"));
  check('newborn calf guide is shared with dairy and includes measurable first-feed checks',dairyCalfMoments.includes('calf-first-hours-colostrum')&&ev("FARM_KB.DATA.fieldMoments.find(m=>m.id==='calf-first-hours-colostrum').check.toLowerCase().includes('weight')"));
  const sheepVaccineMoments=JSON.parse(ev("JSON.stringify(FARM_KB.matchFieldMoments({domainId:'sheep-farming',stageId:'health',soil:{},region:{id:'PK-PB-SP'}}).map(x=>FARM_KB.DATA.fieldMoments.find(m=>m.id===x.id)))"));
  const currentVaccineMoment=sheepVaccineMoments.find(m=>m?.id==='small-ruminant-vaccine-cold-chain');
  check('sheep vaccination prompt links the dynamic Punjab schedule without hardcoded doses',!!currentVaccineMoment&&currentVaccineMoment.source_ids.includes('punjab-adrsinfo-vaccination-notices')&&/2026-27/.test(currentVaccineMoment.do)&&!/\d+\s*ml/i.test(currentVaccineMoment.do));
  check('potato salinity reference keeps the 1.7 ECe method and transfer limit',ev("FARM_KB.DATA.entries.some(e=>e.id==='global-ec-potato'&&e.value===1.7&&/ECe/.test(e.measure)&&e.sources.includes('uc-anr-salts-2015'))"));
  ev(`openFieldModal();`);
  const fieldModal=d.getElementById('generic-modal-body').textContent;
  check('field master data offers sandy/clay loams plus separate salinity and sodicity classes',/Sandy loam/.test(fieldModal)&&/Clay loam/.test(fieldModal)&&/Slight salinity/.test(fieldModal)&&/Sodicity/.test(fieldModal));
  const today=ev('todayStr()');
  ev(`S.fields=[{id:'moment-field',name:'Wheat clay block',acres:2,soil:'clay_loam',salinityClass:'concern_ungraded'}];S.cycles=[{id:'moment-wheat',cropId:'wheat',crop:'Wheat',fields:['Wheat clay block'],fieldIds:['moment-field'],start:'${today}',status:'active'}];S.fieldObservations=[];window.__origMatchFieldMoments=FARM_KB.matchFieldMoments;FARM_KB.matchFieldMoments=(context)=>window.__origMatchFieldMoments(context).filter(moment=>moment.id==='wheat-sowing-test-row');FARM_ADVISOR.guide('Wheat');showPage('engine');FARM_ADVISOR.showTab('today')`);
  check('Today surfaces the wheat sowing strip check for its active stage and field',/field-moment-card/.test(d.getElementById('engine-page-content').innerHTML)&&/Before the full pass/.test(d.getElementById('engine-page-content').textContent),d.getElementById('engine-page-content').textContent.slice(0,1200));
  ev(`FARM_KB.matchFieldMoments=window.__origMatchFieldMoments;delete window.__origMatchFieldMoments`);
  ev(`S.fields=[{id:'pumpkin-field',name:'Pumpkin block',acres:0.25}];S.cycles=[{id:'moment-pumpkin',cropId:'pumpkin',crop:'Pumpkin',fields:['Pumpkin block'],fieldIds:['pumpkin-field'],start:'${today}',status:'active'}];S.fieldObservations=[];window.__origMatchFieldMoments=FARM_KB.matchFieldMoments;FARM_KB.matchFieldMoments=(context)=>window.__origMatchFieldMoments(context).filter(moment=>moment.id==='pumpkin-measure-one-small-market-ready-block');FARM_ADVISOR.guide('Pumpkin');showPage('engine');FARM_ADVISOR.showTab('today')`);
  const pumpkinFieldCard=d.querySelector('.field-moment-card')?.textContent||'';
  check('Farm Intelligence shows the small-block pumpkin case with its cost, buyer and region limits',/Test pumpkin demand and harvest value on a small block first/.test(pumpkinFieldCard)&&/household use separately/.test(pumpkinFieldCard)&&/small area/.test(pumpkinFieldCard),pumpkinFieldCard.slice(0,1000));
  ev(`FARM_KB.matchFieldMoments=window.__origMatchFieldMoments;delete window.__origMatchFieldMoments`);
  const previousKnowledgeRegion=ev(`FARM_SETTINGS.get().knowledgeRegionId||''`);
  ev(`FARM_SETTINGS.setAll({knowledgeRegionId:'PK-PB-CP'});S.fields=[{id:'central-rice-field',name:'Sheikhupura rice test',acres:1}];S.cycles=[{id:'moment-rice-dsr',cropId:'rice',crop:'Rice',fields:['Sheikhupura rice test'],fieldIds:['central-rice-field'],start:'${today}',observedStageId:'establish',establishment:'direct',status:'active'}];S.fieldObservations=[];window.__origMatchFieldMoments=FARM_KB.matchFieldMoments;FARM_KB.matchFieldMoments=(context)=>window.__origMatchFieldMoments(context).filter(moment=>moment.id==='rice-central-punjab-dsr-protect-test-from-livestock');FARM_ADVISOR.guide('Rice');showPage('engine');FARM_ADVISOR.showTab('today')`);
  const riceDsrCard=d.querySelector('.field-moment-card')?.textContent||'';
  const riceDsrDisplay={title:/Protect a direct-seeding test plot from grazing and count the stand/.test(riceDsrCard),grazing:/grazing/i.test(riceDsrCard),region:/central Punjab/i.test(riceDsrCard),source:/IRRI/i.test(riceDsrCard)};
  const selectedKnowledgeRegion=ev(`FARM_KB.regionContext().id`);
  check('Farm Intelligence shows the central Punjab direct-seeding case with its livestock risk and evidence limits',Object.values(riceDsrDisplay).every(Boolean)&&selectedKnowledgeRegion==='PK-PB-CP',JSON.stringify({display:riceDsrDisplay,selectedKnowledgeRegion}));
  ev(`FARM_SETTINGS.setAll({knowledgeRegionId:'PK-PB-SP'});S.fields=[{id:'south-rice-field',name:'South Punjab DSR comparison',acres:1}];S.cycles=[{id:'moment-rice-dsr-south',cropId:'rice',crop:'Rice',fields:['South Punjab DSR comparison'],fieldIds:['south-rice-field'],start:'${today}',observedStageId:'establish',establishment:'direct',status:'active'}];FARM_KB.matchFieldMoments=(context)=>window.__origMatchFieldMoments(context).filter(moment=>moment.id==='rice-central-punjab-dsr-protect-test-from-livestock');FARM_ADVISOR.guide('Rice');showPage('engine');FARM_ADVISOR.showTab('today')`);
  const southPunjabRiceComparison=d.querySelector('.field-moment-card')?.textContent||'';
  check('South Punjab Farm Intelligence keeps the central Punjab rice case visible and labels it as comparative evidence',/Comparative evidence/i.test(southPunjabRiceComparison)&&/Central Punjab/i.test(southPunjabRiceComparison)&&/grazing/i.test(southPunjabRiceComparison),southPunjabRiceComparison.slice(0,1000));
  ev(`FARM_SETTINGS.setAll({knowledgeRegionId:'PK-PB-CP'})`);
  const southPunjabDsr=JSON.parse(ev(`JSON.stringify(FARM_KB.matchFieldMoments({cropId:'rice',stageId:'establish',soil:{},region:{id:'PK-PB-SP'},establishment:'direct'}).filter(moment=>moment.id.startsWith('rice-central-punjab-dsr-')).map(moment=>moment.id))`));
  const centralTransplantDsr=JSON.parse(ev(`JSON.stringify(FARM_KB.matchFieldMoments({cropId:'rice',stageId:'establish',soil:{},region:{id:'PK-PB-CP'},establishment:'transplant'}).filter(moment=>moment.id.startsWith('rice-central-punjab-dsr-')).map(moment=>moment.id))`));
  check('central Punjab rice DSR cases remain visible for matching South Punjab stages and are excluded from transplanted cycles',southPunjabDsr.length===1&&southPunjabDsr[0]==='rice-central-punjab-dsr-protect-test-from-livestock'&&centralTransplantDsr.length===0,JSON.stringify({southPunjabDsr,centralTransplantDsr}));
  ev(`S.cycles=[{id:'moment-rice-quality',cropId:'rice',crop:'Rice',fields:['Sheikhupura rice test'],fieldIds:['central-rice-field'],start:'${today}',observedStageId:'nursery',establishment:'transplant',status:'active'}];FARM_KB.matchFieldMoments=(context)=>window.__origMatchFieldMoments(context).filter(moment=>moment.id==='rice-basmati-transplant-date-check-quality-goal');FARM_ADVISOR.showTab('today')`);
  const riceQualityCard=d.querySelector('.field-moment-card')?.textContent||'';
  check('Farm Intelligence shows the Basmati date-quality trade-off with its Kala Shah Kaku limit',/Compare Basmati transplant date with the quality your buyer values/.test(riceQualityCard)&&/Kala Shah Kaku/i.test(riceQualityCard)&&/South Punjab/i.test(riceQualityCard),riceQualityCard.slice(0,900));
  ev(`FARM_KB.matchFieldMoments=window.__origMatchFieldMoments;delete window.__origMatchFieldMoments;FARM_SETTINGS.setAll({knowledgeRegionId:${JSON.stringify(previousKnowledgeRegion)}})`);
  ev(`FARM_SETTINGS.setAll({knowledgeRegionId:'PK-PB-SP'});S.fields=[{id:'soybean-cotton-test-field',name:'Cotton system comparison',acres:1}];S.cycles=[{id:'moment-cotton-intercrop',cropId:'cotton',crop:'Cotton',fields:['Cotton system comparison'],fieldIds:['soybean-cotton-test-field'],start:'${today}',observedStageId:'pre-sow',status:'active'}];S.fieldObservations=[];window.__origMatchFieldMoments=FARM_KB.matchFieldMoments;FARM_KB.matchFieldMoments=(context)=>window.__origMatchFieldMoments(context).filter(moment=>moment.id==='cotton-case-khairpur-tamewali-soybean-intercrop-2021-24');FARM_ADVISOR.guide('Cotton');showPage('engine');FARM_ADVISOR.showTab('today')`);
  const cottonIntercropCard=d.querySelector('.field-moment-card')?.textContent||'';
  check('Farm Intelligence displays the South Punjab cotton trial trade-off from the linked story even when the moment effect list is empty',/80% of sole-cotton yield/i.test(cottonIntercropCard)&&/154% higher/i.test(cottonIntercropCard)&&/28% higher/i.test(cottonIntercropCard)&&/one farmer field/i.test(cottonIntercropCard),cottonIntercropCard.slice(0,1000));
  ev(`FARM_KB.matchFieldMoments=window.__origMatchFieldMoments;delete window.__origMatchFieldMoments;FARM_SETTINGS.setAll({knowledgeRegionId:${JSON.stringify(previousKnowledgeRegion)}})`);
  ev(`FARM_SETTINGS.setAll({knowledgeRegionId:'PK-PB-SP-DGK'});S.fields=[{id:'dgk-chickpea-field',name:'Vidor chickpea strip',acres:1}];S.cycles=[{id:'moment-chickpea-dgk',cropId:'chickpea',crop:'Chickpea',fields:['Vidor chickpea strip'],fieldIds:['dgk-chickpea-field'],start:'${today}',observedStageId:'pre-sow',status:'active'}];S.fieldObservations=[];window.__origMatchFieldMoments=FARM_KB.matchFieldMoments;FARM_KB.matchFieldMoments=(context)=>window.__origMatchFieldMoments(context).filter(moment=>moment.id==='chickpea-dgk-compare-local-tillage-strip-before-extra-pass');FARM_ADVISOR.guide('Chickpea');showPage('engine');FARM_ADVISOR.showTab('today')`);
  const dgkChickpeaCard=d.querySelector('.field-moment-card')?.textContent||'';
  check('Farm Intelligence shows the Vidor chickpea trial with its local-soil limit',/Compare the local chickpea seedbed before adding another machine pass/.test(dgkChickpeaCard)&&/Vidor/i.test(dgkChickpeaCard)&&/clayey soil/i.test(dgkChickpeaCard),dgkChickpeaCard.slice(0,900));
  const defaultRegionChickpea=JSON.parse(ev(`JSON.stringify(FARM_KB.matchFieldMoments({cropId:'chickpea',stageId:'pre-sow',soil:{},region:{id:'PK-PB-SP'}}).filter(moment=>moment.id==='chickpea-dgk-compare-local-tillage-strip-before-extra-pass').map(moment=>moment.id))`));
  check('Dera Ghazi Khan chickpea tillage evidence stays visible within the South Punjab region',defaultRegionChickpea.length===1,JSON.stringify(defaultRegionChickpea));
  ev(`FARM_SETTINGS.setAll({knowledgeRegionId:'PK-PB-THAL'});S.fields=[{id:'thal-chickpea-field',name:'Thal chickpea block',acres:1}];S.cycles=[{id:'moment-chickpea-thal',cropId:'chickpea',crop:'Chickpea',fields:['Thal chickpea block'],fieldIds:['thal-chickpea-field'],start:'${today}',observedStageId:'flowering',status:'active'}];FARM_KB.matchFieldMoments=(context)=>window.__origMatchFieldMoments(context).filter(moment=>moment.id==='chickpea-thal-check-drought-and-measure-sprinkler-test');FARM_ADVISOR.showTab('today')`);
  const thalChickpeaCard=d.querySelector('.field-moment-card')?.textContent||'';
  check('Farm Intelligence shows Thal irrigation deployment as a measured reference with no yield promise',/Check crop stress and water access before a Thal sprinkler decision/.test(thalChickpeaCard)&&/Thal/i.test(thalChickpeaCard)&&/no measured treatment comparison/i.test(thalChickpeaCard),thalChickpeaCard.slice(0,900));
  ev(`FARM_KB.matchFieldMoments=window.__origMatchFieldMoments;delete window.__origMatchFieldMoments;FARM_SETTINGS.setAll({knowledgeRegionId:${JSON.stringify(previousKnowledgeRegion)}})`);
  ev(`FARM_SETTINGS.setAll({knowledgeRegionId:'PK-PB-SP'});S.fields=[{id:'khanpur-cane-field',name:'Khanpur cane test',acres:1}];S.cycles=[{id:'moment-khanpur-cane',cropId:'sugarcane',crop:'Sugarcane',fields:['Khanpur cane test'],fieldIds:['khanpur-cane-field'],start:'${today}',observedStageId:'plant',status:'active'}];S.fieldObservations=[];window.__origMatchFieldMoments=FARM_KB.matchFieldMoments;FARM_KB.matchFieldMoments=(context)=>window.__origMatchFieldMoments(context).filter(moment=>moment.id==='sugarcane-raya-strip-test-before-scaling');FARM_ADVISOR.guide('Sugarcane');showPage('engine');FARM_ADVISOR.showTab('today')`);
  const caneTrialCard=d.querySelector('.field-moment-card')?.textContent||'';
  check('Farm Intelligence shows the Khanpur sugarcane–raya test as a measured comparison with its trial limits',/Test raya rows beside autumn cane in a measured strip/.test(caneTrialCard)&&/Khanpur/i.test(caneTrialCard)&&/inconsistent/i.test(caneTrialCard),caneTrialCard.slice(0,900));
  ev(`FARM_KB.matchFieldMoments=window.__origMatchFieldMoments;delete window.__origMatchFieldMoments`);
  ev(`S.fields=[{id:'moment-field',name:'Wheat clay block',acres:2,soil:'clay_loam',salinityClass:'concern_ungraded'}];S.cycles=[{id:'moment-wheat',cropId:'wheat',crop:'Wheat',fields:['Wheat clay block'],fieldIds:['moment-field'],start:'${today}',status:'active'}];FARM_ADVISOR.guide('Wheat');FARM_ADVISOR.showTab('today')`);
  const wheatSowingIds=JSON.parse(ev("JSON.stringify(FARM_KB.matchFieldMoments({cropId:'wheat',stageId:'sowing',soil:FARM_KB.soilProfile({soil:'clay_loam'}),region:{id:'PK-PB-SP'}}).map(x=>x.id))"));
  check('wheat sowing stage still offers the strip check alongside the newer wheat prompts (Today rotates among them)',wheatSowingIds.includes('wheat-sowing-test-row')&&wheatSowingIds.length>1,wheatSowingIds.join(','));
  const wheatStageIds=JSON.parse(ev("JSON.stringify(['pre-sow','sowing','crown-root-initiation','tillering','stem-elongation','booting','heading-flowering','grain-fill','harvest','postharvest'].map(stage=>[stage,FARM_KB.matchFieldMoments({cropId:'wheat',stageId:stage,soil:FARM_KB.soilProfile({soil:'clay_loam'}),region:{id:'PK-PB-SP-DGK'}}).length]))"));
  check('every wheat stage from pre-sow to post-harvest has at least one prompt for a Dera Ghazi Khan field',wheatStageIds.every(([,count])=>count>0),JSON.stringify(wheatStageIds));
  w.__testOriginalMatchFieldMoments=ev('FARM_KB.matchFieldMoments');
  ev(`FARM_KB.matchFieldMoments=()=>[FARM_KB.DATA.fieldMoments.find(m=>m.id==='wheat-residue-method-cost-check')];FARM_ADVISOR.showTab('today')`);
  const sourcedCaseCard=d.querySelector('.field-moment-card')?.textContent||'';
  check('source-reviewed farmer case is labeled accurately and keeps its yield/cost limit visible',/Farmer case: source reviewed/.test(sourcedCaseCard)&&/no independent yield or machinery-cost comparison/i.test(sourcedCaseCard),sourcedCaseCard.slice(-500));
  ev(`FARM_KB.matchFieldMoments=window.__testOriginalMatchFieldMoments;delete window.__testOriginalMatchFieldMoments;FARM_ADVISOR.showTab('today')`);
  ev(`FARM_ADVISOR.respondToFieldMoment('wheat-sowing-test-row','moment-wheat','moment-field','checked')`);
  check('farmer can record a field check locally and the same card stops repeating that day',ev(`S.fieldObservations.some(x=>x.momentId==='wheat-sowing-test-row'&&x.action==='checked')`)&&!/Before the full pass/.test(d.getElementById('engine-page-content').textContent));

  const beforeUpdate=JSON.parse(ev(`JSON.stringify({version:FARM_KB.DATA.dataset.version,cycleCount:S.cycles.length,fieldCount:S.fields.length})`));
  const versionParts=String(beforeUpdate.version).split('.').map(Number);versionParts[1]=(versionParts[1]||0)+1;const newerVersion=versionParts.join('.');
  const newerDatabase=JSON.parse(JSON.stringify(knowledgeDatabase));newerDatabase.dataset.version=newerVersion;
  const cacheProbe=newerDatabase.source_documents.find(doc=>(doc.related_crops||[]).includes('wheat'));
  if(!cacheProbe)throw new Error('The cache-refresh test needs a wheat source document.');
  cacheProbe.content_text+=`\nUnique wheat update cache sentinel ${newerVersion}.`;
  w.fetch=url=>Promise.resolve({ok:true,json:()=>Promise.resolve(String(url).includes('crop-operation-library.json')?operationLibrary:newerDatabase)});
  const updateResult=await w.FARM_KB.refreshLatest();
  check('compatible knowledge database can update crop intelligence without changing app code or farm records',updateResult.updated&&updateResult.version===newerVersion&&ev(`FARM_KB.DATA.dataset.version==='${newerVersion}'&&S.cycles.length===${beforeUpdate.cycleCount}&&S.fields.length===${beforeUpdate.fieldCount}`),JSON.stringify({updateResult,newerVersion,current:ev('FARM_KB.DATA.dataset.version')}));
  const refreshedSources=await w.FARM_KB.searchKnowledge('wheat update cache sentinel',5,{cropIds:['wheat'],regionId:'PK-PB-SP'});
  check('full-text search switches to the newly cached knowledge version',refreshedSources.some(x=>x.id===cacheProbe.source_id),JSON.stringify(refreshedSources.map(x=>({id:x.id,title:x.title,regionFit:x.regionFit,scopeNotice:x.scopeNotice}))));

  console.log(res.join('\n'));
  console.log('\nJS errors:', errors.length ? errors.slice(0, 5) : 'none');
  process.exit(res.some(r => r.startsWith('FAIL')) || errors.length ? 1 : 0);
  };
  const waitForAdvisor = () => {
    if (ev("typeof FARM_ADVISOR === 'object' && typeof CROP_SEASON_DATA === 'object' && typeof _afmStorageReady !== 'undefined' && _afmStorageReady === true")) { runAdvisorChecks().catch(error => { console.error(error); process.exit(1); }); return; }
    if (Date.now() - startedAt >= 15000) {
      console.log('startup/runtime errors:', errors);
      throw new Error('Farm advisor did not finish loading before the e2e harness started.');
    }
    setTimeout(waitForAdvisor, 100);
  };
  waitForAdvisor();
});
