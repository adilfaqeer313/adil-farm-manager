/* ================================================================
   PRICE BOOK  (manual, no AI, no internet)
   You type each crop and input price yourself and update it when the market moves.
   Every price keeps a dated history, so you can see the trend and how old it is.
   Stored in the farm data (S.priceBook), so it is backed up and synced with everything else.
   Quotes are isolated by market country, region, knowledge region, and currency.
   This module keeps the name MARKET_INTEL and the same hooks the rest of the app uses
   (activity-form hints, plan costs, mandi analytics, dashboard strip).
   ================================================================ */

const MARKET_INTEL = (() => {

  const STALE_DAYS = 14;
  const ESC = s => (typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c])));

  function settings() { return typeof FARM_SETTINGS !== 'undefined' ? FARM_SETTINGS.get() : {}; }
  function currency() { return String(settings().currency || 'PKR').trim(); }
  function defaultFreshnessDays(kind,def) {
    if(kind==='commodity') return 7;
    const category=String(def?.category||'').toLowerCase();
    if(category==='running cost') return 7;
    if(category==='fertilizer'||category==='micronutrient'||category==='seed & treatment') return 30;
    if(category==='pesticide') return 14;
    return STALE_DAYS;
  }
  function profileKey() {
    const s=settings();
    const norm=v=>String(v||'').trim().toLocaleLowerCase().replace(/\s+/g,' ');
    return [norm(s.marketCountry||'Pakistan'),norm(s.marketRegion||s.knowledgeRegionId||s.locationName||'unspecified market'),norm(s.knowledgeRegionId||''),norm(currency())].map(encodeURIComponent).join('|');
  }
  function retainLegacyMandiOverrides(root) {
    if(root.legacyMandiOverridesMigrated) return false;
    const globalOverrides=S.mandiOverrides && typeof S.mandiOverrides==='object' ? S.mandiOverrides : {};
    const profileOverrides=S.mandiOverridesByProfile && typeof S.mandiOverridesByProfile==='object' ? S.mandiOverridesByProfile : {};
    const hasGlobal=Object.keys(globalOverrides).length>0, hasProfiles=Object.keys(profileOverrides).length>0;
    if(hasGlobal || hasProfiles) {
      const legacy=root.profiles.__legacy_unscoped__ || (root.profiles.__legacy_unscoped__={items:{},region:'unknown',currency:'unknown',retainedAt:todayS()});
      legacy.mandiOverrides={global:JSON.parse(JSON.stringify(globalOverrides)),byProfile:JSON.parse(JSON.stringify(profileOverrides))};
      S.mandiOverrides={}; S.mandiOverridesByProfile={};
    }
    root.legacyMandiOverridesMigrated=true;
    return hasGlobal || hasProfiles;
  }
  function isPakistanMarket() { return (settings().marketCountry || 'Pakistan') === 'Pakistan'; }
  function marketArea() { const s = settings(); return String(s.marketRegion || s.locationName || (s.agronomyRegion === 'south-punjab' ? 'South Punjab' : '')).trim(); }
  function isSouthPunjabMarket() {
    const area = marketArea().toLowerCase();
    const region=String(settings().knowledgeRegionId||'');
    const selectedSouthPunjab=region?region.startsWith('PK-PB-SP'):settings().agronomyRegion!=='other';
    return isPakistanMarket() && selectedSouthPunjab && (!area || /south\s*punjab|taunsa|d\.?\s*g\.?\s*khan|layyah|multan|rajanpur|bahawalpur/.test(area));
  }

  // cropKey = the crop name the analytics screens use for the same commodity
  const COMMODITY_DEFS = [
    {id: 'basmati_1509', label: 'Basmati 1509 (paddy)', emoji: '🌾', unit: 'per maund', cropKey: 'Rice'},
    {id: 'basmati_pb07', label: 'PB-07 paddy', emoji: '🌾', unit: 'per maund', cropKey: null},
    {id: 'wheat', label: 'Wheat', emoji: '🌿', unit: 'per maund', cropKey: 'Wheat'},
    {id: 'mung', label: 'Mung bean (moong)', emoji: '🫘', unit: 'per maund', cropKey: 'Mung Bean'},
    {id: 'cotton', label: 'Cotton (phutti)', emoji: '🪴', unit: 'per maund', cropKey: 'Cotton'},
    {id: 'maize', label: 'Maize', emoji: '🌽', unit: 'per maund', cropKey: 'Maize'},
    {id: 'canola', label: 'Canola', emoji: '🌼', unit: 'per maund', cropKey: 'Canola'},
    {id: 'mustard', label: 'Mustard / raya / toria', emoji: '🌼', unit: 'per maund', cropKey: 'Mustard'},
    {id: 'onion', label: 'Onion', emoji: '🧅', unit: 'per maund', cropKey: 'Onion'},
    {id: 'linseed', label: 'Linseed', emoji: '🌱', unit: 'per maund', cropKey: 'Linseed'},
    {id: 'chilli', label: 'Red chilli (dry)', emoji: '🌶️', unit: 'per maund', cropKey: 'Chilli'},
    {id: 'turmeric', label: 'Turmeric (haldi, dry)', emoji: '🟡', unit: 'per maund', cropKey: 'Turmeric'},
    {id: 'cabbage', label: 'Cabbage', emoji: '🥬', unit: 'per maund', cropKey: 'Cabbage'},
    {id: 'cauliflower', label: 'Cauliflower', emoji: '🥦', unit: 'per maund', cropKey: 'Cauliflower'},
    {id: 'carrot', label: 'Carrot', emoji: '🥕', unit: 'per maund', cropKey: 'Carrot'},
    {id: 'beetroot', label: 'Beetroot', emoji: '🫜', unit: 'per maund', cropKey: 'Beetroot'},
    {id: 'lettuce', label: 'Lettuce', emoji: '🥗', unit: 'per maund', cropKey: 'Lettuce'},
    {id: 'tomato', label: 'Tomato', emoji: '🍅', unit: 'per maund', cropKey: 'Tomato'},
    {id: 'brinjal', label: 'Brinjal', emoji: '🍆', unit: 'per maund', cropKey: 'Brinjal'},
    {id: 'cucumber', label: 'Cucumber', emoji: '🥒', unit: 'per maund', cropKey: 'Cucumber'},
    {id: 'melon', label: 'Melon (kharbooza)', emoji: '🍈', unit: 'per maund', cropKey: 'Melon'},
    {id: 'bitter_gourd', label: 'Bitter gourd (karela)', emoji: '🥒', unit: 'per maund', cropKey: 'Bitter Gourd'},
    {id: 'pumpkin', label: 'Pumpkin / ghia kaddu', emoji: '🎃', unit: 'per maund', cropKey: 'Pumpkin'},
  ];
  const INPUT_DEFS = [
    {id: 'dap', label: 'DAP', emoji: '🧪', unit: 'per 50kg bag', category: 'Fertilizer', planItemMatch: ['dap', 'di-ammonium', 'diammonium']},
    {id: 'urea', label: 'Urea', emoji: '🧪', unit: 'per 50kg bag', category: 'Fertilizer', planItemMatch: ['urea']},
    {id: 'sop', label: 'SOP (sulphate of potash)', emoji: '🧪', unit: 'per 50kg bag', category: 'Fertilizer', planItemMatch: ['sop', 'sulphate of potash', 'potassium sulphate', 'potassium sulfate']},
    {id: 'mop', label: 'MOP (muriate of potash)', emoji: '🧪', unit: 'per 50kg bag', category: 'Fertilizer', planItemMatch: ['mop', 'muriate of potash', 'kcl']},
    {id: 'np_16_20', label: 'NP 16-20', emoji: '🧪', unit: 'per 50kg bag', category: 'Fertilizer', planItemMatch: ['np 16', 'np16', '16-20']},
    {id: 'nitrophos', label: 'Nitrophos', emoji: '🧪', unit: 'per 50kg bag', category: 'Fertilizer', planItemMatch: ['nitrophos']},
    {id: 'can', label: 'CAN', emoji: '🧪', unit: 'per 50kg bag', category: 'Fertilizer', planItemMatch: ['calcium ammonium', ' can']},
    {id: 'zinc_sulphate', label: 'Zinc sulphate', emoji: '🧪', unit: 'per kg', category: 'Micronutrient', planItemMatch: ['zinc', 'zn']},
    {id: 'boron', label: 'Boron', emoji: '🧪', unit: 'per kg', category: 'Micronutrient', planItemMatch: ['boron', 'solubor']},
    {id: 'rhizobium', label: 'Rhizobium culture (mung)', emoji: '🫙', unit: 'per packet', category: 'Seed & treatment', planItemMatch: ['rhizobium']},
    {id: 'vitavax', label: 'Seed treatment fungicide', emoji: '🫙', unit: 'per pack', category: 'Seed & treatment', planItemMatch: ['vitavax', 'seed treatment']},
    {id: 'chlorpyrifos', label: 'Chlorpyrifos 40EC', emoji: '🫙', unit: 'per litre', category: 'Pesticide', planItemMatch: ['chlorpyrifos']},
    {id: 'imidacloprid', label: 'Imidacloprid 200SL', emoji: '🫙', unit: 'per litre', category: 'Pesticide', planItemMatch: ['imidacloprid']},
    {id: 'lambda', label: 'Lambda-cyhalothrin 2.5EC', emoji: '🫙', unit: 'per litre', category: 'Pesticide', planItemMatch: ['lambda']},
    {id: 'tricyclazole', label: 'Tricyclazole 75WP (blast)', emoji: '🫙', unit: 'per pack', category: 'Pesticide', planItemMatch: ['tricyclazole']},
    {id: 'fipronil', label: 'Fipronil 5SC', emoji: '🫙', unit: 'per litre', category: 'Pesticide', planItemMatch: ['fipronil']},
    {id: 'propiconazole', label: 'Propiconazole 25EC (rust)', emoji: '🫙', unit: 'per litre', category: 'Pesticide', planItemMatch: ['propiconazole']},
    {id: 'nominee', label: 'Weedicide (Nominee / Pretilachlor)', emoji: '🫙', unit: 'per pack', category: 'Pesticide', planItemMatch: ['nominee', 'pretilachlor']},
    {id: 'diesel', label: 'Diesel (HSD)', emoji: '⛽', unit: 'per litre', category: 'Running cost', planItemMatch: ['diesel']},
    {id: 'tractor_hour', label: 'Tractor hire', emoji: '🚜', unit: 'per hour', category: 'Running cost', planItemMatch: ['tractor']},
    {id: 'labour_day', label: 'Daily labour', emoji: '👷', unit: 'per day', category: 'Running cost', planItemMatch: ['labour', 'labor']},
  ];

  // ---------------------------------------------------------- storage
  function book() {
    if(!S.priceBook || typeof S.priceBook !== 'object' || Array.isArray(S.priceBook)) S.priceBook = {};
    const root=S.priceBook;
    if(!Array.isArray(root.custom)) root.custom=[];
    if(!root.profiles || typeof root.profiles!=='object' || Array.isArray(root.profiles)) {
      const oldItems=root.items && typeof root.items==='object' && !Array.isArray(root.items) ? root.items : {};
      root.profiles={};
      if(Object.keys(oldItems).length) root.profiles.__legacy_unscoped__={items:oldItems,region:'unknown',currency:'unknown',retainedAt:todayS()};
      root.profileSchemaVersion=1;
      delete root.items;
    }
    const key=profileKey();
    if(!root.profiles[key] || typeof root.profiles[key]!=='object' || Array.isArray(root.profiles[key])) root.profiles[key]={items:{}};
    if(!root.profiles[key].items || typeof root.profiles[key].items!=='object' || Array.isArray(root.profiles[key].items)) root.profiles[key].items={};
    const view={};
    Object.defineProperties(view,{
      items:{get:()=>root.profiles[key].items,set:value=>{root.profiles[key].items=value;}},
      custom:{get:()=>root.custom,set:value=>{root.custom=value;}},
      legacy:{get:()=>root.profiles.__legacy_unscoped__||null},
      profileKey:{get:()=>key}
    });
    const legacyMoved=retainLegacyMandiOverrides(root);
    if(legacyMoved && typeof save==='function') save();
    return view;
  }
  function allDefs() {
    const custom = book().custom;
    return {
      commodities: COMMODITY_DEFS.concat(custom.filter(c => c.kind === 'commodity')),
      inputs: INPUT_DEFS.concat(custom.filter(c => c.kind === 'input')),
    };
  }
  const todayS = () => (typeof todayStr === 'function' ? todayStr() : new Date().toISOString().slice(0, 10));
  const ageDays = d => (d ? Math.max(0, Math.round((new Date(todayS() + 'T00:00:00') - new Date(d + 'T00:00:00')) / 86400000)) : null);
  function ageText(d) { const a = ageDays(d); return a === null ? 'never' : a === 0 ? 'today' : a === 1 ? 'yesterday' : a + ' days ago'; }
  function marketContext() {
    const s=settings();
    return {currency:currency(),marketCountry:s.marketCountry||'Pakistan',marketRegion:s.marketRegion||s.knowledgeRegionId||'',knowledgeRegionId:s.knowledgeRegionId||'',marketProfileKey:profileKey()};
  }
  function entry(id) { return book().items[id] || null; }
  function trend(e) {
    const h = (e && e.history) || [];
    if(h.length < 2) return {dir: 'flat', delta: 0};
    const a = h[h.length - 1].price, b = h[h.length - 2].price;
    return {dir: a > b ? 'up' : a < b ? 'down' : 'flat', delta: a - b};
  }
  function pack(id, defs, kind='input') {
    const e = entry(id); if(!e || !(e.price > 0)) return null;
    const def = defs.find(d => d.id === id) || {};
    const t = trend(e);
    const age = ageDays(e.date);
    const savedCurrency = e.currency || currency();
    const currentContext=marketContext();
    const freshnessDays=Math.max(1,Number(S.priceItemFreshness?.[id])||defaultFreshnessDays(kind,def));
    const history=e.history||[];
    const latestDate=e.date||'';
    const recent=history.filter(h=>h.date&&latestDate&&Math.abs(ageDays(h.date)-ageDays(latestDate))<=7&&Number(h.price)>0);
    const min=recent.length?Math.min(...recent.map(h=>Number(h.price))):0, max=recent.length?Math.max(...recent.map(h=>Number(h.price))):0;
    const conflict=recent.length>1&&min>0&&((max-min)/min)>0.15;
    const unit=e.unit||def.unit||'';
    const unitKey=v=>String(v||'').trim().toLocaleLowerCase().replace(/^per\s+/,'').replace(/\s+/g,' ');
    const recentQuotes=history.filter(h=>Number(h.price)>0&&unitKey(h.unit||unit)===unitKey(unit)&&(h.currency||savedCurrency)===savedCurrency)
      .slice().sort((a,b)=>(b.date||'').localeCompare(a.date||'')).slice(0,3).map(h=>({price:Number(h.price),date:h.date||'',source:h.source||'manual',currency:h.currency||savedCurrency,unit:h.unit||unit,supplierName:h.supplierName||''}));
    return {price: e.price, unit, currency:savedCurrency, marketCountry:e.marketCountry||currentContext.marketCountry, marketRegion:e.marketRegion||currentContext.marketRegion, knowledgeRegionId:e.knowledgeRegionId||currentContext.knowledgeRegionId, marketProfileKey:e.marketProfileKey||currentContext.marketProfileKey, currencyMismatch:savedCurrency!==currency(), trend: t.dir, delta: t.delta, note: e.note || '', date: e.date, ageDays: age, freshnessDays, stale: age === null || age >= freshnessDays, source:e.source||history[history.length-1]?.source||'manual', supplierName:e.supplierName||'', conflict, competingQuotes:conflict?recent.slice().sort((a,b)=>Number(a.price)-Number(b.price)):[],recentQuotes};
  }

  // ---------------------------------------------------------- public data API (same shape as before)
  function getPrice(id) { return pack(id, allDefs().commodities, 'commodity'); }
  function getInput(id) { return pack(id, allDefs().inputs, 'input'); }
  function quoteForItem(kind, id) {
    const isCommodity=kind==='commodity';
    const resolvedKind=isCommodity?'commodity':'input';
    const defs=allDefs()[isCommodity?'commodities':'inputs'];
    const def=defs.find(d=>String(d.id)===String(id));
    if(!def) return null;
    const p=pack(def.id,defs,resolvedKind);
    if(!p) return {...marketContext(),price:null,unit:def.unit||'',date:null,ageDays:null,stale:true,status:'missing',itemId:def.id,kind,label:def.label};
    const status=p.currencyMismatch?'currency_mismatch':p.stale?'stale':'current';
    return {...p,price:p.currencyMismatch?null:p.price,status,previousCurrency:p.currencyMismatch?p.currency:undefined,itemId:def.id,kind,label:def.label};
  }
  function listPriceItems(kind) {
    const isCommodity=kind==='commodity';
    const resolvedKind=isCommodity?'commodity':'input';
    const defs=allDefs()[isCommodity?'commodities':'inputs'];
    return defs.map(def=>({id:def.id,kind:resolvedKind,label:def.label,emoji:def.emoji||'',unit:def.unit||'',quote:quoteForItem(resolvedKind,def.id)}));
  }
  function getMandiPrices() {
    const out = {};
    allDefs().commodities.forEach(d => { const p = d.cropKey ? getPrice(d.id) : null; if(p) out[d.cropKey] = p.price; });
    return out;
  }
  function knowledgePriceDefinition(priceKeyId) {
    const key=typeof FARM_KB!=='undefined'&&FARM_KB.getPriceKey?FARM_KB.getPriceKey(priceKeyId):null;
    if(!key) return null;
    const kind=key.kind==='commodity_output'?'commodity':'input';
    const custom=book().custom.find(d=>d.knowledgePriceKey===key.id&&d.kind===kind);
    if(custom) return {key,kind,id:custom.id,def:custom};
    const binding=key.app_binding||{};
    if(binding.mode==='built_in') {
      const id=binding.item_id||key.app_item_id;
      const def=allDefs()[kind==='commodity'?'commodities':'inputs'].find(d=>d.id===id);
      if(def) return {key,kind,id,def};
    }
    return {key,kind,id:null,def:null};
  }
  function getKnowledgeQuote(priceKeyId) {
    const resolved=knowledgePriceDefinition(priceKeyId);
    if(!resolved) return null;
    if(!resolved.id) return {...marketContext(),price:null,unit:'',date:null,ageDays:null,stale:true,status:'missing',priceKeyId:resolved.key.id};
    const defs=allDefs()[resolved.kind==='commodity'?'commodities':'inputs'];
    const p=pack(resolved.id,defs);
    if(!p) return {...marketContext(),price:null,unit:resolved.def.unit||'',date:null,ageDays:null,stale:true,status:'missing',priceKeyId:resolved.key.id,itemId:resolved.id};
    if(p.currencyMismatch) return {...p,price:null,status:'currency_mismatch',previousCurrency:p.currency,priceKeyId:resolved.key.id,itemId:resolved.id};
    return {...p,status:p.stale?'stale':'current',priceKeyId:resolved.key.id,itemId:resolved.id};
  }
  function openKnowledgePrice(priceKeyId) {
    const resolved=knowledgePriceDefinition(priceKeyId);
    if(!resolved) { toast('This price key is not in the in-house catalog.'); return; }
    let {kind,id,def,key}=resolved;
    if(!id) {
      const slug=String(key.id).toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'');
      id=`knowledge_${slug}`;
      const collision=book().custom.find(d=>d.id===id);
      if(collision&&collision.knowledgePriceKey!==key.id) id+=`_${Math.random().toString(36).slice(2,5)}`;
      def={id,kind,label:key.title||key.id,emoji:kind==='commodity'?'🌾':'🧪',unit:key.price_unit||(kind==='commodity'?'per local sale unit':'per local purchase unit'),category:String(key.id).split('.')[1]||'Other',cropKey:kind==='commodity'?key.crop_id||key.domain_id||null:null,knowledgePriceKey:key.id};
      book().custom.push(def);
      save();
    }
    if(!def) def=allDefs()[kind==='commodity'?'commodities':'inputs'].find(d=>d.id===id);
    if(!def) { toast('Could not open this price item.'); return; }
    openPrice(kind,id);
  }
  function enrichPlanRow() { return null; } // No fuzzy name-to-price mapping; use exact knowledge price keys.
  function newestDate() {
    const ds = Object.values(book().items).map(e => e.date).filter(Boolean).sort();
    return ds.length ? ds[ds.length - 1] : null;
  }
  function priceCount() { return Object.values(book().items).filter(e => e.price > 0).length; }

  function profileAt(key) {
    const root=book();
    const rootBook=S.priceBook;
    const profileKeyValue=key||root.profileKey;
    if(!rootBook.profiles[profileKeyValue]||typeof rootBook.profiles[profileKeyValue]!=='object') rootBook.profiles[profileKeyValue]={items:{}};
    if(!rootBook.profiles[profileKeyValue].items||typeof rootBook.profiles[profileKeyValue].items!=='object') rootBook.profiles[profileKeyValue].items={};
    return rootBook.profiles[profileKeyValue];
  }
  function rebuildHistoryItem(kind,id,profile) {
    const list=profile?.items?.[id]?.history||[];
    const priority=source=>kind==='commodity'?({realized_sale:3,manual:2,price_round:1}[source]||0):({price_round:3,own_purchase:2,manual:1}[source]||0);
    list.sort((a,b)=>(a.date||'').localeCompare(b.date||'')||priority(a.source)-priority(b.source)||(a.createdAt||'').localeCompare(b.createdAt||''));
    if(!list.length) { delete profile.items[id]; return; }
    const last=list[list.length-1];
    const def=allDefs()[kind==='commodity'?'commodities':'inputs'].find(d=>String(d.id)===String(id))||{};
    profile.items[id]={...last,price:last.price,date:last.date,note:last.note||'',currency:last.currency||currency(),unit:last.unit||def.unit||'',marketCountry:last.marketCountry||settings().marketCountry||'Pakistan',marketRegion:last.marketRegion||settings().marketRegion||'',knowledgeRegionId:last.knowledgeRegionId||settings().knowledgeRegionId||'',marketProfileKey:profile.profileKey||profileKey(),history:list.slice(-100)};
  }
  function recordSourceQuote(kind,id,quote) {
    const profile=profileAt(quote.marketProfileKey);
    profile.profileKey=quote.marketProfileKey||profileKey();
    const prev=profile.items[id]||{history:[]};
    const history=(prev.history||[]).filter(h=>h.sourceRecordId!==quote.sourceRecordId);
    history.push({...quote,kind,itemId:id,createdAt:quote.createdAt||new Date().toISOString()});
    profile.items[id]={...prev,history};
    rebuildHistoryItem(kind,id,profile);
  }
  function recordInputPurchaseQuote(id,purchase) {
    const def=allDefs().inputs.find(d=>String(d.id)===String(id)); if(!def||!(Number(purchase.marketUnitRate)>0)) return false;
    const s=settings();
    recordSourceQuote('input',id,{date:purchase.date,price:Number(purchase.marketUnitRate),currency:purchase.currency||currency(),unit:def.unit||`per ${purchase.marketUnit||purchase.baseUnit}`,
      source:'own_purchase',sourceRecordId:purchase.id,supplierId:purchase.supplierId||'',supplierName:purchase.supplierName||'',quantity:purchase.quantity??null,purchaseUnit:purchase.unitLabel||'',baseQuantity:purchase.baseQuantity??null,baseUnit:purchase.baseUnit||'',
      marketCountry:purchase.marketCountry||s.marketCountry||'Pakistan',marketRegion:purchase.marketRegion||s.marketRegion||'',knowledgeRegionId:purchase.knowledgeRegionId||s.knowledgeRegionId||'',marketProfileKey:purchase.marketProfileKey||profileKey(),note:'Own purchase'});
    return true;
  }
  function recordRoundQuote(id,quote) {
    const def=allDefs().inputs.find(d=>String(d.id)===String(id));
    if(!def||!(Number(quote.price)>0)) return false;
    const s=settings();
    recordSourceQuote('input',id,{date:quote.date||todayS(),price:Number(quote.price),currency:currency(),unit:quote.unit||def.unit||'',source:'price_round',sourceRecordId:quote.sourceRecordId||`round-${id}-${quote.date||todayS()}`,
      supplierId:quote.supplierId||'',supplierName:quote.supplierName||'',marketCountry:s.marketCountry||'Pakistan',marketRegion:s.marketRegion||'',knowledgeRegionId:s.knowledgeRegionId||'',marketProfileKey:profileKey(),note:quote.note||'Weekly local price round'});
    return true;
  }
  function recordHarvestSaleQuote(sale) {
    const crop=String(sale.crop||'').trim().toLocaleLowerCase();
    const matches=COMMODITY_DEFS.filter(d=>String(d.cropKey||'').trim().toLocaleLowerCase()===crop||String(d.label||'').trim().toLocaleLowerCase()===crop);
    if(matches.length!==1||!(Number(sale.rate)>0)) return false;
    const def=matches[0];
    const s=settings();
    recordSourceQuote('commodity',def.id,{date:sale.date,price:Number(sale.rate),currency:currency(),unit:def.unit||'per Maund',source:'realized_sale',sourceRecordId:sale.sourceRecordId||sale.id,
      quantity:Number(sale.quantity)||null,purchaseUnit:'Maund',marketCountry:s.marketCountry||'Pakistan',marketRegion:s.marketRegion||'',knowledgeRegionId:s.knowledgeRegionId||'',marketProfileKey:profileKey(),note:'Realized farm sale'});
    return true;
  }
  function removeSourceQuote(sourceRecordId) {
    if(!S.priceBook?.profiles) return false;
    let removed=false;
    Object.values(S.priceBook.profiles).forEach(profile=>{
      if(!profile?.items) return;
      Object.keys(profile.items).forEach(id=>{
        const entry=profile.items[id]; const before=(entry.history||[]).length;
        entry.history=(entry.history||[]).filter(h=>h.sourceRecordId!==sourceRecordId);
        if(entry.history.length!==before) { removed=true; rebuildHistoryItem(entry.kind||((allDefs().commodities.some(d=>d.id===id))?'commodity':'input'),id,profile); }
      });
    });
    return removed;
  }
  function ensureInputItem(item) {
    const b=book();
    if(b.custom.some(x=>x.kind==='input'&&String(x.id)===String(item.id))) return item.id;
    const id=String(item.id||('custom_input_'+Math.random().toString(36).slice(2,9)));
    const collision=b.custom.find(x=>x.id===id);
    if(collision) return collision.id;
    b.custom.push({id,kind:'input',label:String(item.label||id),unit:String(item.unit||'per local purchase unit'),emoji:item.emoji||'🧪',category:item.category||'Other',inputCatalogId:item.inputCatalogId||'',planItemMatch:[]});
    return id;
  }
  function setFreshnessDays(id,days) {
    const n=Number(days); if(!Number.isFinite(n)||n<1||n>365) return false;
    if(!S.priceItemFreshness||typeof S.priceItemFreshness!=='object') S.priceItemFreshness={};
    S.priceItemFreshness[String(id)]=Math.round(n); save(); afterChange(); return true;
  }

  // ---------------------------------------------------------- activity form hint
  function enrichActivityModal(type) {
    const el = document.getElementById('market-price-hint');
    if(!el) return;
    const hints = [];
    const cur = currency();
    const add = (label, p, per) => { if(p) hints.push(`${label}: ${cur} ${Number(p.price).toLocaleString('en-US')}${per}${p.stale ? ' (old)' : ''}`); };
    if(type === 'Fertilizer') { add('DAP', getInput('dap'), '/bag'); add('Urea', getInput('urea'), '/bag'); add('SOP', getInput('sop'), '/bag'); add('Zinc', getInput('zinc_sulphate'), '/kg'); }
    if(type === 'Spray') { ['chlorpyrifos', 'imidacloprid', 'lambda', 'tricyclazole', 'fipronil', 'propiconazole'].forEach(id => add(INPUT_DEFS.find(d => d.id === id).label, getInput(id), '')); }
    if(type === 'Irrigation') { add('Diesel', getInput('diesel'), '/L'); add('Tractor hire', getInput('tractor_hour'), '/hr'); }
    if(type && type.indexOf('Labor') === 0) { add('Farm hand', getInput('labour_day'), '/day'); add('Tractor hire', getInput('tractor_hour'), '/hr'); }
    if(type === 'Seed') { add('DAP (basal)', getInput('dap'), '/bag'); add('Rhizobium', getInput('rhizobium'), ''); }
    if(type === 'Sale' || type === 'Harvest') allDefs().commodities.forEach(d => add(`${d.emoji} ${d.label}`, getPrice(d.id), '/mnd'));
    if(!hints.length) { el.innerHTML = ''; el.style.display = 'none'; return; }
    el.style.display = 'block';
    el.innerHTML = `<div style="background:var(--bll,#e3f2fd);border-radius:8px;padding:9px 12px;margin-bottom:8px;border:1px solid #90caf9">
      <div style="font-size:12px;font-weight:700;color:#1565c0;margin-bottom:4px">📒 Your price book</div>
      <div style="font-size:12px;color:var(--g7);line-height:1.7">${hints.map(ESC).join('<br>')}</div></div>`;
  }

  // ---------------------------------------------------------- editing
  let _edit = null;
  function openPrice(kind, id) {
    const defs = allDefs()[kind === 'commodity' ? 'commodities' : 'inputs'];
    const def = defs.find(d => d.id === id); if(!def) return;
    const e = entry(id) || {};
    const currencyChanged=!!(e.currency&&e.currency!==currency());
    const customDef=book().custom.find(d=>d.id===id);
    _edit = {kind, id};
    document.getElementById('generic-modal-title').textContent = `${def.label}: set price`;
    document.getElementById('generic-modal-body').innerHTML = `
      <div style="font-size:12px;color:var(--g4);margin-bottom:8px">${currencyChanged?`The saved quote is in ${ESC(e.currency)}. Enter a fresh ${ESC(currency())} quote; the old amount will stay in its dated history.`:e.price ? `Last price ${currency()} ${Number(e.price).toLocaleString('en-US')} (${ageText(e.date)}).` : 'No price yet.'} Enter a current local quote and keep the market, product grade and unit in the note.${def.knowledgePriceKey && typeof FARM_KB!=='undefined' ? '<br>'+ESC(FARM_KB.getPriceKey(def.knowledgePriceKey)?.product_specification||'') : ''}</div>
      <div class="fg"><label class="fl">Exact unit for this market price</label><input class="fi" id="pb-unit" value="${ESC(e.unit||(isPakistanMarket()?def.unit:''))}" placeholder="e.g. per maund, per 40 kg bag, per crate, per kg"></div>
      <div class="frow">
        <div class="fg"><label class="fl">Price (${ESC(currency())} per entered unit)</label><input class="fi" type="number" inputmode="decimal" id="pb-price" value="${currencyChanged?'':e.price||''}" placeholder="0" onkeydown="if(event.key==='Enter')MARKET_INTEL.savePrice()"></div>
        <div class="fg"><label class="fl">Date</label><input class="fi" type="date" id="pb-date" value="${todayS()}"></div>
      </div>
      <div class="fg"><label class="fl">Note (market, buyer, grade)</label><input class="fi" id="pb-note" value="${ESC(e.note || '')}" placeholder="e.g. district market, product grade, moisture"></div>
      <button class="btn-p mt8" onclick="MARKET_INTEL.savePrice()">Save price</button>
      ${e.price ? '<button class="btn-s u-danger"  onclick="MARKET_INTEL.clearPrice()">Remove this price</button>' : ''}
      <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
    document.getElementById('generic-modal').classList.remove('hidden');
    setTimeout(() => { const i = document.getElementById('pb-price'); if(i) { i.focus(); i.select(); } }, 60);
  }
  function savePrice() {
    if(!_edit) return;
    const price = parseFloat((document.getElementById('pb-price') || {}).value);
    if(!(price > 0)) { toast('Enter the price'); return; }
    const date = (document.getElementById('pb-date') || {}).value || todayS();
    const note = ((document.getElementById('pb-note') || {}).value || '').trim();
    const s=settings();
    const unit=(document.getElementById('pb-unit')?.value||'').trim();
    const customDef=book().custom.find(d=>d.id===_edit.id);
    const priceDef=allDefs()[_edit.kind==='commodity'?'commodities':'inputs'].find(d=>d.id===_edit.id)||{};
    const exactUnit=unit||customDef?.unit||(isPakistanMarket()?priceDef.unit:'');
    if(!exactUnit) { toast('Enter the exact sale or purchase unit for this market price.'); return; }
    if(customDef&&unit) customDef.unit=unit;
    const b = book(), prev = b.items[_edit.id] || {history: []};
    const hist = (prev.history || []).filter(h => h.date !== date || (h.currency && h.currency !== currency()) || (h.source && h.source !== 'manual'));
    hist.push({date, price, currency:currency(),unit:exactUnit,source:'manual',marketCountry:s.marketCountry||'Pakistan',marketRegion:s.marketRegion||'',knowledgeRegionId:s.knowledgeRegionId||''}); hist.sort((x, y) => x.date.localeCompare(y.date));
    const last = hist[hist.length - 1];
    b.items[_edit.id] = {price: last.price, date: last.date, note, currency:currency(), source:'manual', marketCountry:s.marketCountry||'Pakistan',marketRegion:s.marketRegion||'',knowledgeRegionId:s.knowledgeRegionId||'',marketProfileKey:b.profileKey,unit:exactUnit, history: hist.slice(-100)};
    _edit = null; save(); closeGenericModal(); afterChange(); toast('Price saved');
  }
  function clearPrice() {
    if(!_edit) return;
    delete book().items[_edit.id]; _edit = null; save(); closeGenericModal(); afterChange(); toast('Price removed');
  }
  function openAddItem(defaultKind) {
    document.getElementById('generic-modal-title').textContent = 'Add an item to the price book';
    document.getElementById('generic-modal-body').innerHTML = `
      <div class="fg"><label class="fl">Type</label><select class="fsel" id="pbn-kind"><option value="commodity" ${defaultKind==='commodity'?'selected':''}>Crop or by-product I sell</option><option value="input" ${defaultKind==='input'?'selected':''}>Input I buy</option></select></div>
      <div class="fg"><label class="fl">Name</label><input class="fi" id="pbn-name" placeholder="e.g. Sesame, Pesticide X"></div>
      <div class="fg"><label class="fl">Unit</label><input class="fi" id="pbn-unit" placeholder="per maund, per litre, per bag ..."></div>
      <button class="btn-p mt8" onclick="MARKET_INTEL.saveItem()">Add</button><button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
    document.getElementById('generic-modal').classList.remove('hidden');
  }
  function saveItem() {
    const name = ((document.getElementById('pbn-name') || {}).value || '').trim();
    if(!name) { toast('Enter a name'); return; }
    const kind = (document.getElementById('pbn-kind') || {}).value || 'commodity';
    const unit = ((document.getElementById('pbn-unit') || {}).value || '').trim() || (kind === 'commodity' ? 'per local sale unit' : 'per local purchase unit');
    const id = 'c_' + name.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 24) + '_' + Math.random().toString(36).slice(2, 5);
    book().custom.push({id, kind, label: name, unit, emoji: kind === 'commodity' ? '🌾' : '🧪', category: 'Other', cropKey: kind === 'commodity' ? name : null, planItemMatch: [name.toLowerCase()]});
    save(); closeGenericModal(); afterChange();
    openPrice(kind, id);
  }
  function removeItem(id) {
    if(!confirm('Remove this item and its price history?')) return;
    const b = book(); b.custom = b.custom.filter(c => c.id !== id);
    Object.values(S.priceBook.profiles||{}).forEach(p=>{ if(p&&p.items) delete p.items[id]; });
    save(); afterChange();
  }
  function afterChange() {
    try { if(typeof renderMandiPricesLive === 'function') window.renderMandiPricesLive(); } catch(e) { typeof afmLogHandled === 'function' && afmLogHandled('price-book:afterChange', e); }
    try { if(typeof cspRefreshMarketRates === 'function') cspRefreshMarketRates(true); } catch(e) { typeof afmLogHandled === 'function' && afmLogHandled('price-book:afterChange', e); }
    const page = document.getElementById('page-market');
    if(page && page.classList.contains('active')) renderFullPage('market-page-body');
    renderDashStrip('market-dash-strip');
    if(typeof FARM_ADVISOR !== 'undefined') FARM_ADVISOR.renderDashStrip();
  }

  // ---------------------------------------------------------- rendering
  function priceCard(def, kind) {
    const e = entry(def.id), p = kind === 'commodity' ? getPrice(def.id) : getInput(def.id);
    const arrow = p ? (p.trend === 'up' ? '▲' : p.trend === 'down' ? '▼' : '•') : '';
    const col = p ? (p.trend === 'up' ? '#2e7d32' : p.trend === 'down' ? '#c62828' : 'var(--g4)') : 'var(--g4)';
    const hist = e && e.history && e.history.length > 1 ? e.history.slice(-5).map(h => `${short(h.date)} ${Number(h.price).toLocaleString('en-US')}`).join(' · ') : '';
    const competing=p?.conflict?`<div style="font-size:12px;color:#9a6700;margin-top:3px"><b>Price spread over 15% in 7 days:</b> ${p.competingQuotes.map(q=>`${ESC(q.currency||currency())} ${Number(q.price).toLocaleString()} · ${ESC(q.source==='own_purchase'?'own purchase':q.source==='realized_sale'?'realized sale':q.source||'manual')}${q.supplierName?' · '+ESC(q.supplierName):''} · ${ESC(q.date)}`).join(' | ')}</div>`:'';
    const sourceLine=p?`<br>Source: ${ESC(p.source==='own_purchase'?'own purchase':p.source==='realized_sale'?'realized sale':p.source||'manual')}${p.supplierName?' · '+ESC(p.supplierName):''}`:'';
    return `<div class="hf-card" style="border-left-color:${p ? (p.stale ? '#f9a825' : '#2e7d32') : 'var(--g2)'}">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
        <div style="min-width:0"><h4>${def.emoji || ''} ${ESC(def.label)}</h4><div class="sub">${p ? `Updated ${ageText(p.date)}${p.stale ? ' <b style="color:#e65100">- update it, the market has moved on</b>' : ''}${p.note ? '<br>' + ESC(p.note) : ''}${sourceLine}` : 'No price yet'}${hist ? '<br><span style="opacity:.7">' + ESC(hist) + '</span>' : ''}${competing}</div></div>
        <div style="text-align:right;flex-shrink:0">${p ? `<div style="font-size:20px;font-weight:900;color:var(--g7)">${ESC(p.currency||currency())} ${Number(p.price).toLocaleString('en-US')}</div><div  class="u-meta">${ESC(p.unit)}</div>${p.currencyMismatch?`<div style="font-size:12px;color:#b45309">Saved in ${ESC(p.currency)} · update before using</div>`:''}<div style="font-size:12px;font-weight:800;color:${col}">${arrow} ${p.delta ? (p.delta > 0 ? '+' : '') + Number(p.delta).toLocaleString('en-US') : ''}</div>` : ''}</div>
      </div>
      <div class="btns"><button class="edit-btn" onclick="MARKET_INTEL.openPrice(${jsq(kind)},${jsq(def.id)})">${p ? 'Update price' : 'Set price'}</button>${String(def.id).indexOf('c_') === 0 ? `<button class="del-btn" onclick="MARKET_INTEL.removeItem(${jsq(def.id)})">Remove</button>` : ''}</div>${kind==='input'?`<div style="font-size:12px;color:var(--g4);margin-top:6px">Quote freshness limit <select class="fsel" style="display:inline-block;width:auto;padding:3px 6px;font-size:12px" onchange="MARKET_INTEL.setFreshnessDays(${jsq(def.id)},this.value)">${[7,14,30,60,90].map(n=>`<option value="${n}" ${(p?.freshnessDays||defaultFreshnessDays(kind,def))===n?'selected':''}>${n} days</option>`).join('')}</select></div>`:''}</div>`;
  }
  function short(d) { return new Date(d + 'T00:00:00').toLocaleDateString('en-GB', {day: 'numeric', month: 'short'}); }

  function renderFullPage(elId) {
    const el = document.getElementById(elId || 'market-page-body'); if(!el) return;
    const defs = allDefs();
    const activeBook=book();
    const stale = defs.commodities.filter(d=>activeBook.items[d.id]&&quoteForItem('commodity',d.id)?.stale).length + defs.inputs.filter(d=>activeBook.items[d.id]&&quoteForItem('input',d.id)?.stale).length;
    const legacyCount=Object.keys(activeBook.legacy?.items||{}).length+Object.keys(activeBook.legacy?.mandiOverrides?.global||{}).length+Object.values(activeBook.legacy?.mandiOverrides?.byProfile||{}).reduce((n,v)=>n+(v&&typeof v==='object'?Object.keys(v).length:0),0);
    const s=settings();
    const scope=[s.marketCountry||'Pakistan',s.marketRegion||s.knowledgeRegionId||'Unspecified market',currency()].join(' · ');
    const cats = {};
    defs.inputs.forEach(d => { (cats[d.category || 'Other'] = cats[d.category || 'Other'] || []).push(d); });
    el.innerHTML = `<div style="padding:0 12px 24px">
      <div class="hf-owe" style="background:var(--gp);border-color:var(--gl);color:var(--gm)">📒 Prices here are the ones <b>you</b> type. Nothing is fetched. Active price scope: <b>${ESC(scope)}</b>. Quotes are kept separate by market and currency; the advisor and Season Planner use only this selected profile.${stale ? `<br><b style="color:#e65100">${stale} price(s) are older than their item freshness limits.</b>` : ''}${legacyCount ? `<br><b style="color:#9a6700">${legacyCount} old price item(s) had no saved market region. They remain in your backup history and are not used in this profile; enter a current local quote before using them.</b>` : ''}</div>
      <button class="btn-s" onclick="MARKET_INTEL.openAddItem()">+ Add a crop or input</button>
      ${typeof INPUT_PURCHASES!=='undefined'?INPUT_PURCHASES.renderPriceRound()+INPUT_PURCHASES.renderLegacyBackfill()+INPUT_PURCHASES.renderPurchaseLedger():''}
      <div class="hf-sect">Crop sale prices</div>
      ${defs.commodities.map(d => priceCard(d, 'commodity')).join('')}
      ${Object.keys(cats).map(c => `<div class="hf-sect">${ESC(c)}</div>${cats[c].map(d => priceCard(d, 'input')).join('')}`).join('')}
    </div>`;
  }
  function renderDashStrip(elId) {
    const el = document.getElementById(elId || 'market-dash-strip'); if(!el) return;
    const defs = allDefs().commodities;
    const rows = defs.map(d => ({d, p: getPrice(d.id)})).filter(x => x.p).slice(0, 4);
    if(!rows.length) { el.innerHTML = '<div class="hf-owe" style="margin:0">No prices yet. <b style="cursor:pointer;text-decoration:underline" onclick="showPage(\'market\')">Add your crop prices</b> so the app can value your harvest.</div>'; return; }
    el.innerHTML = rows.map(({d, p}) => `<div style="display:flex;justify-content:space-between;align-items:center;padding:7px 0;border-bottom:1px solid var(--g1)"><span style="font-size:13px">${d.emoji} ${ESC(d.label)}</span><span style="font-size:14px;font-weight:800">${ESC(currency())} ${Number(p.price).toLocaleString('en-US')} <span style="font-size:12px;color:${p.trend === 'up' ? '#2e7d32' : p.trend === 'down' ? '#c62828' : 'var(--g4)'}">${p.trend === 'up' ? '▲' : p.trend === 'down' ? '▼' : ''}</span> <span style="font-size:12px;font-weight:500;color:${p.stale ? '#e65100' : 'var(--g4)'}">${ageText(p.date)}</span></span></div>`).join('');
  }

  return {
    getPrice, getInput, getPriceItemQuote:quoteForItem, listPriceItems, getMandiPrices, enrichPlanRow, enrichActivityModal, getKnowledgeQuote, openKnowledgePrice,
    currency, getMarketContext:marketContext, ensureInputItem, recordInputPurchaseQuote, recordRoundQuote, recordHarvestSaleQuote, removeSourceQuote, setFreshnessDays, defaultFreshnessDays,
    renderDashStrip, renderFullPage,
    forceRefresh: async function(elId) { renderFullPage(elId || 'market-page-body'); return true; },   // nothing to fetch: just redraw
    refresh: async function() { return true; },
    invalidateCache() {}, getCacheAge: () => { const d = newestDate(); return d ? 'last price ' + ageText(d) : 'no prices yet'; },
    isCacheStale: () => priceCount() === 0,
    openPrice, savePrice, clearPrice, openAddItem, saveItem, removeItem,
    isPakistanMarket, canUsePakistanFeeds: () => false, isSouthPunjabMarket,
    COMMODITY_DEFS, INPUT_DEFS,
  };
})();

