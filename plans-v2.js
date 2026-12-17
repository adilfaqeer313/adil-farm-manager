// ================================================================
// VILLICUS — UNIFIED CROP SEASON PLANNER v1.0
// plans-v2.js — Drop-in replacement for the Plans page logic
//
// Features:
//   • Multi-field selector with live total-acres calculation
//   • 10 crops: Cotton, Wheat, Rice, Maize, Sesame, Sunflower,
//     Canola, Mustard, Onion, Mung Bean
//   • Every crop fully staged from land prep → harvest
//   • Each stage row: input, dose/ac (editable), rate/ac (editable),
//     total quantity, total cost — all auto-calculated
//   • "0 qty" checkbox to skip an application
//   • Running per-acre and total cost summaries
//   • Save plans to localStorage via S.cropSeasonPlans
//   • Backward compatible — old Fertilizer/Irrigation/Pest tabs kept
// ================================================================

// ----------------------------------------------------------------
// MASTER CROP STAGE DEFINITIONS
// Each stage entry:
//   stage      : crop growth stage label
//   activity   : type of operation (Land Prep, Seed, Fertilizer,
//                Irrigation, Spray/Pesticide, Weedicide, Labor, Harvest)
//   item       : product / operation name
//   unit       : unit of dose (bag, kg, ml, litre, count, hr, -)
//   dosePerAc  : default dose / qty per acre (number)
//   ratePerUnit: default price per unit in Rs (number)
//   note       : agronomic tip
//   critical   : boolean — highlight as must-not-skip
// ----------------------------------------------------------------
const CROP_SEASON_DATA = Object.fromEntries(FARM_KB.cropCatalog().map(c => {
  const knowledge=FARM_KB.get(c.knowledgeId), schedule=FARM_KB.scheduleFor(c.knowledgeId);
  const guide=FARM_KB.getGuide(c.knowledgeId);
  const locallyApplicable=!!(schedule&&schedule.locallyApplicable);
  const operation=FARM_KB.operationTemplate(c.knowledgeId);
  const costPriceKeys=FARM_KB.getPriceKeys(guide).filter(k=>k.kind!=='commodity_output');
  const stages=FARM_OPERATIONS.budgetRows({
    cropId:c.knowledgeId,
    schedule,
    record:operation,
    guide,
    priceKeys:costPriceKeys,
    regionLabel:FARM_KB.regionContext().label,
  });
  const windowRows=locallyApplicable?Object.values(schedule.sowing||{}).flat():[];
  const archiveWarning=operation?.budget_lines?.length?'Archived quantities are editable budget estimates, not application rates; verify crop, region, field soil and current soil/water tests. All old prices were removed.':`Planning scaffold only. Enter farm-specific quantities and current Market Prices quotes; no input rate is prescribed.`;
  const hasCalendarDuration=locallyApplicable&&schedule.duration&&schedule.duration.min!==null&&schedule.duration.min!==''&&schedule.duration.max!==null&&schedule.duration.max!==''&&Number.isFinite(Number(schedule.duration.min))&&Number.isFinite(Number(schedule.duration.max));
  const durationDays=hasCalendarDuration?Math.round((Number(schedule.duration.min)+Number(schedule.duration.max))/2):(Number(operation?.legacy_duration_days)||null);
  const durationLabel=hasCalendarDuration?'calendar reference':durationDays?'legacy estimate':'not established';
  return [c.name,{emoji:c.emoji||'🌱',season:locallyApplicable?(schedule.season||''): '',days:durationDays,durationLabel,
    sowWindow:windowRows.map(w=>`${w.from}–${w.to}`).join(' · '),stages,locallyApplicable,knowledgeId:c.knowledgeId,
    outputPriceKey:`output.crop.${c.knowledgeId}`,
    costPriceKeys,
    budgetSourceStatus:operation?.status||'reference_only',
    reviewNote:[schedule?.review_note,archiveWarning].filter(Boolean).join(' '),
    sourceIds:schedule?.source_ids||knowledge?.sources||[]}];
}));

// ---- State for the active season plan ----
let _csp = {
  selectedFields: {},    // fid → true
  crop: 'Cotton',
  sowDate: '',
  expectedYieldPerAc: '',
  outputPriceOverride: '', // plan-only override; blank follows Market Prices
  rows: [],             // working copy of stages with edits
  revenueRows: [],      // optional by-product and secondary revenue streams
  savedPlans: [],
};

function _cspQuantityUnit(priceUnit) {
  const unit=String(priceUnit||'').toLowerCase();
  if(/maund|mnd/.test(unit)) return 'maund';
  if(/\bkg\b|kilogram/.test(unit)) return 'kg';
  if(/\bton(ne)?\b/.test(unit)) return 'tonne';
  if(/\b(l|litre|liter)\b/.test(unit)) return 'L';
  if(/\b(bag|sack)\b/.test(unit)) return 'bag';
  if(/\b(packet|pack|bottle|can|unit|hour|day)\b/.test(unit)) return unit.match(/\b(packet|pack|bottle|can|unit|hour|day)\b/)[0];
  return 'unit';
}

function _cspUnitsMatch(quoteUnit, planUnit) {
  const normalize = value => {
    const raw=String(value||'').toLowerCase().trim().replace(/\s+/g,' ');
    if(!raw||/local unit|required|unknown/.test(raw)) return '';
    const bagSize=raw.match(/(\d+(?:\.\d+)?)\s*(kg|kilogram)s?\s*(?:bag|sack)/);
    if(bagSize) return `bag-${bagSize[1]}kg`;
    if(/maund|mnd/.test(raw)) return 'maund';
    if(/\bkg\b|kilogram/.test(raw)) return 'kg';
    if(/\b(g|gram)s?\b/.test(raw)) return 'g';
    if(/\b(ml|milliliter|millilitre)s?\b/.test(raw)) return 'ml';
    if(/\b(l|litre|liter)s?\b/.test(raw)) return 'l';
    if(/\bton(ne)?s?\b/.test(raw)) return 'tonne';
    if(/\b(ac|acre)s?\b/.test(raw)) return 'acre';
    if(/\b(day|days|labou?r day)s?\b/.test(raw)) return 'day';
    if(/\b(hour|hours|hr|hrs)s?\b/.test(raw)) return 'hour';
    if(/\b(bag|sack)s?\b/.test(raw)) return 'bag';
    if(/\b(packet|pack|bottle|can|application|operation|service|trip|visit|transaction|unit)s?\b/.test(raw)) return raw.replace(/s$/,'');
    return raw.replace(/s$/,'');
  };
  const quote=normalize(quoteUnit), plan=normalize(planUnit);
  return !!quote && quote===plan;
}

function _cspQuote(key) {
  try { return typeof MARKET_INTEL!=='undefined'&&MARKET_INTEL.getKnowledgeQuote?MARKET_INTEL.getKnowledgeQuote(key):null; }
  catch(_) { return null; }
}

function _cspInputQuote(itemId) {
  try { return itemId&&typeof MARKET_INTEL!=='undefined'&&MARKET_INTEL.getPriceItemQuote?MARKET_INTEL.getPriceItemQuote('input',itemId):null; }
  catch(_) { return null; }
}

function _cspCostRowQuote(row) {
  return row?.marketItemId ? _cspInputQuote(row.marketItemId) : row?.knowledgePriceKey ? _cspQuote(row.knowledgePriceKey) : null;
}

function _cspCostCoverage(rows) {
  const active=(rows||[]).filter(r=>!r.skip&&(Number(r._dosePerAc??r.dosePerAc)||0)>0);
  if(!active.length) return {ratio:0,percent:0,pricedValue:0,estimatedValue:0,knownCost:0,notEnough:true};
  const usable=active.filter(r=>['current','manual'].includes(r._priceStatus)&&Number(r._ratePerUnit)>0);
  const knownCost=usable.reduce((sum,r)=>sum+(Number(r._dosePerAc??r.dosePerAc)||0)*(Number(r._ratePerUnit)||0),0);
  const referenceRates=active.map(r=>{
    const saved=Number(r._priceSnapshot?.price);
    const current=Number(r._ratePerUnit);
    if(['current','manual'].includes(r._priceStatus)&&current>0) return {row:r,rate:current};
    if(saved>0) return {row:r,rate:saved};
    return {row:r,rate:null};
  });
  const fallbackRates=referenceRates.filter(x=>x.rate>0).map(x=>x.rate).sort((a,b)=>a-b);
  const median=fallbackRates.length?fallbackRates[Math.floor(fallbackRates.length/2)]:0;
  let estimatedValue=0,pricedValue=0,unvalued=false;
  active.forEach(r=>{
    const entry=referenceRates.find(x=>x.row===r);
    const rate=entry?.rate||median;
    const value=(Number(r._dosePerAc??r.dosePerAc)||0)*rate;
    if(!(rate>0)){unvalued=true;return;}
    estimatedValue+=value;
    if(['current','manual'].includes(r._priceStatus)&&Number(r._ratePerUnit)>0) pricedValue+=value;
  });
  const ratio=unvalued||!(estimatedValue>0)?0:Math.min(1,pricedValue/estimatedValue);
  return {ratio,percent:Math.round(ratio*100),pricedValue,estimatedValue,knownCost,notEnough:ratio<0.6,estimateApproximate:referenceRates.some(x=>!(x.rate>0))};
}

function _cspCostPriceSummary(rows) {
  const active=(rows||[]).filter(r=>!r.skip);
  const priced=active.filter(r=>(Number(r._dosePerAc??r.dosePerAc)||0)>0&&Number(r._ratePerUnit)>0&&['current','manual'].includes(r._priceStatus));
  const stale=active.filter(r=>{
    const quote=_cspCostRowQuote(r);
    return quote?.status==='stale'||r._priceStatus==='stale';
  }).length;
  let low=0,high=0,rangeItems=0;
  active.forEach(r=>{
    const dose=Number(r._dosePerAc??r.dosePerAc)||0; if(!(dose>0)) return;
    const quote=_cspCostRowQuote(r);
    const history=(quote?.recentQuotes||[]).filter(q=>Number(q.price)>0&&_cspUnitsMatch(q.unit||quote.unit,r.unit));
    let rates=history.map(q=>Number(q.price));
    if(!rates.length&&Number(r._ratePerUnit)>0) rates=[Number(r._ratePerUnit)];
    if(!rates.length) return;
    rates=rates.slice(0,3);
    low+=dose*Math.min(...rates); high+=dose*Math.max(...rates);
    if(history.length>1) rangeItems++;
  });
  return {priced:priced.length,total:active.length,stale,low,high,rangeItems,hasRange:rangeItems>0};
}

function _cspCostPriceSummaryHtml(summary) {
  const range=summary.hasRange?` · last 1–3 comparable quotes: ${fmtRs(summary.low)}–${fmtRs(summary.high)} / ac`:'';
  return `${summary.priced} of ${summary.total} active cost lines priced${summary.stale?` · ${summary.stale} linked quote(s) stale`:''}${range}`;
}

function _cspPriceItemQuote(itemId) {
  try { return itemId&&typeof MARKET_INTEL!=='undefined'&&MARKET_INTEL.getPriceItemQuote?MARKET_INTEL.getPriceItemQuote('commodity',itemId):null; }
  catch(_) { return null; }
}

function _cspQuoteSnapshot(q) {
  if(!q) return null;
  return {price:q.price??null,currency:q.currency||'',unit:q.unit||'',marketCountry:q.marketCountry||'',marketRegion:q.marketRegion||'',knowledgeRegionId:q.knowledgeRegionId||'',marketProfileKey:q.marketProfileKey||'',date:q.date||null,ageDays:q.ageDays??null,stale:!!q.stale,status:q.status||'unknown',priceKeyId:q.priceKeyId||'',itemId:q.itemId||'',note:q.note||''};
}

function _cspOutputEconomics(costPerAc) {
  const crop=CROP_SEASON_DATA[_csp.crop]||{};
  const key=FARM_KB.getPriceKey(crop.outputPriceKey);
  const quote=_cspQuote(crop.outputPriceKey);
  const yieldPerAc=Number(_csp.expectedYieldPerAc)||0;
  const overrideText=String(_csp.outputPriceOverride??'').trim();
  const overrideValue=overrideText===''?null:Number(overrideText);
  const hasOverride=overrideValue!==null&&Number.isFinite(overrideValue)&&overrideValue>=0;
  const marketUsable=quote?.status==='current'&&Number(quote.price)>0;
  const price=hasOverride?overrideValue:marketUsable?Number(quote.price):null;
  const usable=price!==null;
  const revenue=usable&&yieldPerAc>0?yieldPerAc*price:null;
  return {key,quote,yieldPerAc,usable,revenue,price,hasOverride,source:hasOverride?'plan_override':marketUsable?'market':'unavailable',margin:revenue===null?null:revenue-(Number(costPerAc)||0),unit:quote?.unit||key?.price_unit||'same unit as Market Prices quote'};
}

function _cspRevenueEconomics(costPerAc) {
  const output=_cspOutputEconomics(costPerAc);
  const rows=(_csp.revenueRows||[]).map((row,index)=>{
    const quantity=Number(row.quantityPerAc)||0, rate=Number(row._ratePerUnit);
    const hasRate=String(row._ratePerUnit??'').trim()!==''&&Number.isFinite(rate)&&rate>=0&&['current','manual'].includes(row._priceStatus);
    const revenue=!row.skip&&quantity>0&&hasRate?quantity*rate:null;
    return {row,index,quantity,rate,revenue,quote:_cspPriceItemQuote(row.marketItemId)};
  });
  const secondary=rows.reduce((n,x)=>n+(x.revenue===null?0:x.revenue),0);
  const available=output.revenue!==null||rows.some(x=>x.revenue!==null);
  const revenue=available?(output.revenue||0)+secondary:null;
  return {output,rows,secondary,revenue,margin:revenue===null?null:revenue-(Number(costPerAc)||0),unpriced:rows.filter(x=>!x.row.skip&&x.quantity>0&&x.revenue===null)};
}

function cspRefreshRevenueEstimate() {
  const rows=_csp.rows.filter(r=>!r.skip);
  const costPerAc=rows.reduce((s,r)=>s+(parseFloat(r._dosePerAc)||0)*(parseFloat(r._ratePerUnit)||0),0);
  const e=_cspRevenueEconomics(costPerAc), output=e.output, q=output.quote;
  if(_cspCostCoverage(rows).ratio<0.6) e.margin=null;
  const status=document.getElementById('csp-output-price-status');
  const marketStatus=q?.status==='current'?`Market Prices quote: ${q.currency||afmCurrencyLabel()} ${Number(q.price).toLocaleString('en-US')} / ${q.unit} · ${q.date||'date not recorded'}`:q?.status==='stale'?`Market Prices quote is stale (${q.date||'date unknown'}); update it or enter a plan-only override.`:q?.status==='currency_mismatch'?`Saved quote is in ${q.previousCurrency}; update it in ${afmCurrencyLabel()} or enter a plan-only override.`:'No current linked sale quote. Add one in Market Prices or enter a plan-only override.';
  if(status) status.textContent=output.hasOverride?`Plan-only override: ${afmCurrencyLabel()} ${Number(output.price).toLocaleString('en-US')} / ${output.unit}. ${marketStatus}`:marketStatus;
  const rev=document.getElementById('csp-output-revenue-ac');
  const margin=document.getElementById('csp-output-margin-ac');
  const totalRev=document.getElementById('csp-output-revenue-total');
  const totalMargin=document.getElementById('csp-output-margin-total');
  const primaryRev=document.getElementById('csp-output-main-revenue-ac');
  const byproductRev=document.getElementById('csp-output-byproduct-revenue-ac');
  const acres=_cspTotalAcres();
  if(primaryRev) primaryRev.textContent=output.revenue===null?'—':fmtRs(output.revenue);
  if(byproductRev) byproductRev.textContent=e.secondary>0?fmtRs(e.secondary):'—';
  if(rev) rev.textContent=e.revenue===null?'—':fmtRs(e.revenue);
  if(margin) margin.textContent=e.margin===null?'—':fmtRs(e.margin);
  if(totalRev) totalRev.textContent=e.revenue===null||!acres?'—':fmtRs(e.revenue*acres);
  if(totalMargin) totalMargin.textContent=e.margin===null||!acres?'—':fmtRs(e.margin*acres);
  e.rows.forEach(x=>{
    const out=document.getElementById('csp-revenue-total-'+x.index);
    if(out) out.textContent=x.revenue===null?'—':fmtRs(x.revenue);
    const info=document.getElementById('csp-revenue-status-'+x.index);
    if(info) info.textContent=x.row._priceStatus==='current'?`Market Prices: ${x.quote?.currency||afmCurrencyLabel()} ${Number(x.quote?.price||0).toLocaleString('en-US')} / ${x.quote?.unit||x.row.unit} · ${x.quote?.date||'date unknown'}`:x.row._priceStatus==='manual'?`Plan-only rate override${x.row.marketItemId?' · linked Market Prices item retained':''}${x.quote?.status==='current'?` · latest quote ${x.quote.currency} ${Number(x.quote.price).toLocaleString('en-US')} on ${x.quote.date}`:''}`:x.quote?.status==='stale'?`Market quote stale (${x.quote.date||'date unknown'}); enter an override if this is your current price.`:x.quote?.status==='currency_mismatch'?`Market quote saved in ${x.quote.previousCurrency}; update it before use or enter an override.`:'No usable quote. Enter a plan-only rate or add a current quote in Market Prices.';
  });
}

// ---- Computed total acres ----
function _cspTotalAcres() {
  return S.fields
    .filter(f => _csp.selectedFields[f.id])
    .reduce((s, f) => s + (parseFloat(f.acres) || 0), 0);
}

// ---- Build rows from crop master data ----
// Rates are seeded only from current, exact knowledge-price-key quotes.
// Stale or missing quotes stay blank; farmers can enter a plan-only override.
// User can still edit any rate manually after render.
function _cspLoadCrop(cropName) {
  const data=CROP_SEASON_DATA[cropName]; if(!data) return [];
  return (data.stages||[]).map((s,i)=>{
    const quote=s.marketItemId?_cspInputQuote(s.marketItemId):(s.knowledgePriceKey?_cspQuote(s.knowledgePriceKey):null);
    const current=quote?.status==='current'&&_cspUnitsMatch(quote.unit,s.unit);
    const status=quote?.status==='current'&&!current?'unit_mismatch':quote?.status||'missing';
    return {...s,id:s.id||uid(),skip:!!s.skipByDefault,_dosePerAc:Number(s.dosePerAc)||0,_ratePerUnit:current?Number(quote.price)||0:'',_rateIsLive:current,_priceStatus:status,_priceSnapshot:_cspQuoteSnapshot(quote),_priceUnit:quote?.unit||s.unit||'unit'};
  });
}

// ---- Render ----
function renderCropSeasonPlan() {
  const el = document.getElementById('csp-page-content');
  if (!el) return;

  const cropData = CROP_SEASON_DATA[_csp.crop] || {};
  const regionNotice = cropData.locallyApplicable ? '' : `<div class="card" style="border-left:4px solid #1570a6;font-size:12px;margin:12px">No dated crop schedule is validated for ${esc(FARM_KB.regionContext().label)}. The budget lines are editable planning categories; enter local quantities and current prices.</div>`;
  const reviewNotice = cropData.reviewNote ? `<div class="card" style="border-left:4px solid #e6a700;font-size:12px;margin:12px">${esc(cropData.reviewNote)}</div>` : '';
  const roundStatus=typeof INPUT_PURCHASES!=='undefined'?INPUT_PURCHASES.marketRoundStatus():{stale:false,missed:0};
  const roundNotice=roundStatus.stale?`<div class="card" style="border-left:4px solid #e6a700;font-size:12px;margin:12px">Price Round missed ${roundStatus.missed} times. Market-dependent forecast inputs are marked stale; verify local prices in Market Prices before relying on totals.</div>`:'';
  const scheduleWarning = `${regionNotice}${reviewNotice}${roundNotice}`;

  const totalAcres = _cspTotalAcres();
  const selectedSoils=S.fields.filter(f=>_csp.selectedFields[f.id]).map(f=>({field:f,profile:FARM_KB.soilProfile(f)}));
  const soilGroups=new Map();
  selectedSoils.forEach(x=>{const key=`${x.profile.texture}|${[...x.profile.constraints].sort().join(',')}`;if(!soilGroups.has(key))soilGroups.set(key,[]);soilGroups.get(key).push(x.field.name);});
  const mixedSoilWarning=soilGroups.size>1?`<div class="card" style="border-left:4px solid #b45309;font-size:12px;margin:12px">Selected fields have different recorded soil profiles (${[...soilGroups.values()].map(names=>esc(names.join(', '))).join(' · ')}). This plan applies one per-acre recipe across all selected fields. Review soil-specific guidance and use separate plans where rates or precautions differ; do not apply a shared amendment rate without field tests.</div>`:'';

  // Field chips
  const fieldChips = S.fields.map(f => {
    const sel = _csp.selectedFields[f.id];
    return `<div class="fchip${sel ? ' selected' : ''}" onclick="cspToggleField(${jsq(f.id)})"  class="u-mb-5">
      <span class="fchn">${esc(f.name)}</span>
      <span class="fchm">${f.acres}ac · ${esc(f.location)}</span>
    </div>`;
  }).join('');

  // Crop selector
  const cropOpts = Object.keys(CROP_SEASON_DATA).map(c =>
    `<option value="${c}" ${c === _csp.crop ? 'selected' : ''}>${CROP_SEASON_DATA[c].emoji} ${c}</option>`
  ).join('');

  // Group rows by stage
  const stageGroups = {};
  _csp.rows.forEach(r => {
    if (!stageGroups[r.stage]) stageGroups[r.stage] = [];
    stageGroups[r.stage].push(r);
  });

  // Build stage sections
  const ACTIVITY_COLORS = {
    'Land Prep':  '#8d6e63',
    'Seed':       '#2e7d32',
    'Fertilizer': '#1565c0',
    'Irrigation': '#0277bd',
    'Spray':      '#c62828',
    'Weedicide':  '#6a1b9a',
    'Weed Management':'#6a1b9a',
    'IPM':        '#00838f',
    'Labor':      '#ef6c00',
    'Harvest':    '#1b5e20',
    'Market Fees':'#455a64',
    'Crop Protection':'#c62828',
  };

  // Build mobile card list grouped by stage
  let cardRows = '';
  let prevStage = '';
  _csp.rows.forEach((r, i) => {
    const isNewStage = r.stage !== prevStage;
    const dose = parseFloat(r._dosePerAc) || 0;
    const rate = parseFloat(r._ratePerUnit) || 0;
    const costPerAc = dose * rate;
    const totalCost = costPerAc * totalAcres;
    const totalQty = dose * totalAcres;
    const actColor = ACTIVITY_COLORS[r.activity] || '#555';

    if (isNewStage) {
      if (prevStage !== '') cardRows += `</div>`; // close prev stage group
      cardRows += `
        <div class="csp-stage-label">
          <span>${esc(r.stage)}</span>
        </div>
        <div class="csp-stage-group">`;
      prevStage = r.stage;
    }

    cardRows += `
      <div class="csp-card${r.skip ? ' csp-card-skip' : ''}${r.critical ? ' csp-card-critical' : ''}">

        <!-- TOP ROW: activity badge + item name + skip toggle -->
        <div class="csp-card-top">
          <div class="csp-card-meta">
            <span class="csp-act-badge" style="background:${actColor}22;color:${actColor}">${esc(r.activity)}</span>
            ${r.critical ? `<span class="csp-critical-dot">●</span>` : ''}
          </div>
          <!-- Skip toggle -->
          <label class="csp-skip-toggle" title="Skip this input">
            <input type="checkbox" ${r.skip ? 'checked' : ''} onchange="cspToggleSkip(${i},this.checked)">
            <span class="csp-skip-track"><span class="csp-skip-thumb"></span></span>
            <span class="csp-skip-label">${r.skip ? 'Skipped' : 'Skip'}</span>
          </label>
        </div>

      <input class="csp-card-item${r.skip ? ' csp-item-muted' : ''}" style="width:100%;border:0;background:transparent;padding:4px 0;font-family:inherit;font-size:16px;font-weight:700;color:inherit" value="${esc(r.item)}" oninput="cspUpdateRow(${i},'item',this.value)" ${r.skip ? 'disabled' : ''}>
        <div class="csp-card-note">${esc(r.note)}${r.requiresReview?` <b style="color:#a16207">· Review before use</b>`:''}${r.referenceDosePerAc?` <span>Archived amount: ${esc(r.referenceDosePerAc)} ${esc(r.unit)} / acre</span>`:''}</div>
        <label class="csp-edit-label" style="display:block;margin:6px 0 3px">In-house advisory price key</label>
        <select class="fsel" style="font-size:12px;padding:7px" onchange="cspLinkRowPrice(${i},this.value)" ${r.skip ? 'disabled' : ''}>
          <option value="">No linked price key · enter rate manually</option>
          ${(CROP_SEASON_DATA[_csp.crop]?.costPriceKeys||[]).map(k=>`<option value="${esc(k.id)}" ${r.knowledgePriceKey===k.id?'selected':''}>${esc(k.title)}</option>`).join('')}
        </select>
        <label class="csp-edit-label" style="display:block;margin:7px 0 3px">Exact Market Prices input ID</label>
        <select class="fsel" style="font-size:12px;padding:7px" onchange="cspLinkRowInput(${i},this.value)" ${r.skip ? 'disabled' : ''}>
          <option value="">No catalog input ID · use advisory key or plan override</option>
          ${(typeof MARKET_INTEL!=='undefined'?MARKET_INTEL.listPriceItems('input'):[]).map(x=>`<option value="${esc(x.id)}" ${String(r.marketItemId||'')===String(x.id)?'selected':''}>${esc(x.label)} · ${esc(x.unit||'')}</option>`).join('')}
        </select>
        ${r.marketItemId?`<div style="font-size:12px;color:${r._priceStatus==='current'?'var(--gm)':r._priceStatus==='unit_mismatch'||r._priceStatus==='stale'?'#b45309':'var(--g4)'};margin-top:3px">Catalog ID ${esc(r.marketItemId)} · ${r._priceStatus==='unit_mismatch'?`Quote unit (${esc(r._priceUnit||'unknown')}) does not match this quantity unit (${esc(r.unit||'unknown')}); no quote applied.`:r._priceStatus==='current'?`Current exact-ID quote · ${esc(r._priceUnit||'')}`:r._priceStatus==='stale'?'Saved catalog quote is stale.':'No current catalog quote.'}</div>`:''}
        ${r.knowledgePriceKey?`<div style="font-size:12px;color:${r._priceStatus==='current'?'var(--gm)':r._priceStatus==='unit_mismatch'||r._priceStatus==='stale'?'#b45309':'var(--g4)'};margin-top:3px">${r._priceStatus==='current'?`Current ${esc(afmCurrencyLabel())} quote · ${esc(r._priceUnit||'')}`:r._priceStatus==='manual'?'Using a manually entered rate; the exact price-key link is retained.':r._priceStatus==='unit_mismatch'?`Quote unit (${esc(r._priceUnit||'unknown')}) does not match this line (${esc(r.unit||'unknown')}); quote not used.`:r._priceStatus==='stale'?'Saved quote is stale; update it before using this cost estimate.':`No current quote · enter a rate or update it in Local Market.`}</div>`:''}

        <!-- EDIT ROW: dose + rate inputs side by side -->
        <div class="csp-edit-row${r.skip ? ' csp-edit-disabled' : ''}">
          <div class="csp-edit-field">
            <label class="csp-edit-label">Quantity / Ac</label>
            <div class="csp-edit-input-wrap">
              <input type="number" inputmode="decimal" class="csp-num-input"
                value="${r._dosePerAc}" min="0" step="0.01"
                oninput="cspUpdateRow(${i},'_dosePerAc',this.value)"
                ${r.skip ? 'disabled' : ''}>
              <input class="csp-edit-unit" style="width:68px;border:0;background:transparent;font:inherit" value="${esc(r.unit)}" oninput="cspUpdateRow(${i},'unit',this.value)" ${r.skip ? 'disabled' : ''}>
            </div>
          </div>
          <div class="csp-edit-sep">×</div>
          <div class="csp-edit-field">
            <label class="csp-edit-label">Rate / ${esc(r._priceUnit||r.unit||'unit')} (${esc(afmCurrencyLabel())}) ${r._rateIsLive ? '<span style="font-size:12px;background:#e3f2fd;color:#1565c0;padding:1px 5px;border-radius:8px;font-weight:700;vertical-align:middle">Current quote</span>' : ''}</label>
            <div class="csp-edit-input-wrap">
              <input type="number" inputmode="decimal" class="csp-num-input"
                value="${esc(r._ratePerUnit)}" min="0" step="0.01"
                oninput="cspUpdateRow(${i},'_ratePerUnit',this.value)"
                ${r.skip ? 'disabled' : ''}>
            </div>
          </div>
        </div>

        <!-- COST ROW: computed outputs -->
        ${r.skip ? `
          <div class="csp-cost-row csp-cost-skipped">— skipped —</div>
        ` : `
          <div class="csp-cost-row">
            <div class="csp-cost-cell">
              <span class="csp-cost-label">Cost/Ac</span>
              <span class="csp-cost-val" id="csp-cpa-${i}">${fmtRs(costPerAc)}</span>
            </div>
            <div class="csp-cost-divider"></div>
            <div class="csp-cost-cell">
              <span class="csp-cost-label">Total Qty</span>
              <span class="csp-cost-val csp-qty" id="csp-qty-${i}">${totalQty > 0 ? totalQty.toFixed(1) + ' ' + r.unit : '—'}</span>
            </div>
            <div class="csp-cost-divider"></div>
            <div class="csp-cost-cell">
              <span class="csp-cost-label">Total Cost</span>
              <span class="csp-cost-val csp-total" id="csp-tot-${i}">${fmtRs(totalCost)}</span>
            </div>
          </div>
        `}
      </div>`;
  });
  if (prevStage !== '') cardRows += `</div>`; // close last stage group

  // Summary
  const activeRows = _csp.rows.filter(r => !r.skip);
  const totalCostPerAc = activeRows.reduce((s, r) => s + (parseFloat(r._dosePerAc) || 0) * (parseFloat(r._ratePerUnit) || 0), 0);
  const costCoverage=_cspCostCoverage(activeRows), enoughPriceCoverage=costCoverage.ratio>=0.6;
  const costPriceSummary=_cspCostPriceSummary(_csp.rows);
  const grandTotal = enoughPriceCoverage ? totalCostPerAc * totalAcres : null;
  const revenueEconomics=_cspRevenueEconomics(totalCostPerAc);
  if(!enoughPriceCoverage) revenueEconomics.margin=null;
  const outputEconomics=revenueEconomics.output;
  const incompleteRows=activeRows.filter(r=>!r.skip&&(!r.conditional&&!(Number(r._dosePerAc)>0)||!(Number(r._ratePerUnit)>0)||r.knowledgePriceKey&&!['current','manual'].includes(r._priceStatus)));
  const marketCommodityItems=typeof MARKET_INTEL!=='undefined'&&MARKET_INTEL.listPriceItems?MARKET_INTEL.listPriceItems('commodity'):[];
  const revenueCards=(_csp.revenueRows||[]).map((r,i)=>{
    const quote=r.marketItemId?_cspPriceItemQuote(r.marketItemId):null;
    const status=r._priceStatus==='current'?`Market Prices: ${esc(quote?.currency||afmCurrencyLabel())} ${Number(quote?.price||0).toLocaleString('en-US')} / ${esc(quote?.unit||r._priceUnit||'unit')} · ${esc(quote?.date||'date unknown')}`:r._priceStatus==='manual'?`Plan-only rate override${r.marketItemId?' · linked Market Prices item retained':''}`:quote?.status==='stale'?`Market quote is stale (${esc(quote.date||'date unknown')}); enter a plan-only override if verified.`:quote?.status==='currency_mismatch'?`Market quote is saved in ${esc(quote.previousCurrency)}; update it or enter an override.`:'No usable Market Prices quote. Enter an override or add a current quote.';
    const total=revenueEconomics.rows[i]?.revenue;
    return `<div class="hf-card" style="border-left-color:#21845a;margin:8px 0">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><b>Secondary revenue ${i+1}</b><button class="btn-s" onclick="cspRemoveRevenueRow(${i})">Remove</button></div>
      <div class="fg"><label class="fl">Revenue stream name</label><input class="fi" value="${esc(r.name)}" oninput="cspUpdateRevenueRow(${i},'name',this.value)"></div>
      <div class="fg"><label class="fl">Link to a Market Prices crop / by-product quote</label><select class="fsel" onchange="cspLinkRevenuePrice(${i},this.value)"><option value="">No linked quote · plan-only rate</option>${marketCommodityItems.map(x=>`<option value="${esc(x.id)}" ${String(x.id)===String(r.marketItemId)?'selected':''}>${esc(x.emoji)} ${esc(x.label)} · ${esc(x.unit||'unit')}</option>`).join('')}</select></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
        <div class="fg"><label class="fl">Quantity per acre (${esc(r.unit||'unit')})</label><input type="number" class="fi" min="0" step="0.01" value="${esc(r.quantityPerAc)}" oninput="cspUpdateRevenueRow(${i},'quantityPerAc',this.value)"></div>
        <div class="fg"><label class="fl">Price per ${esc(r._priceUnit||r.unit||'unit')} (${esc(afmCurrencyLabel())})</label><input type="number" class="fi" min="0" step="0.01" value="${esc(r._ratePerUnit)}" oninput="cspUpdateRevenueRow(${i},'_ratePerUnit',this.value)"></div>
      </div>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><small id="csp-revenue-status-${i}">${status}</small>${r.marketItemId?`<button class="btn-s" onclick="cspUseRevenueQuote(${i})">Use current quote</button>`:''}</div>
      <div style="font-size:12px;margin-top:6px">Estimated revenue / acre: <b id="csp-revenue-total-${i}">${total===null||total===undefined?'—':fmtRs(total)}</b></div>
    </div>`;
  }).join('');

  // By category summary
  const byCat = {};
  activeRows.forEach(r => {
    const cat = r.activity;
    const cost = (parseFloat(r._dosePerAc) || 0) * (parseFloat(r._ratePerUnit) || 0);
    byCat[cat] = (byCat[cat] || 0) + cost;
  });
  const catSummary = Object.entries(byCat)
    .sort((a, b) => b[1] - a[1])
    .map(([cat, cost]) => {
      const pct = totalCostPerAc > 0 ? Math.round(cost / totalCostPerAc * 100) : 0;
      const color = ACTIVITY_COLORS[cat] || '#555';
      return `<div style="display:flex;align-items:center;gap:6px;margin-bottom:5px">
        <div style="width:10px;height:10px;border-radius:50%;background:${color};flex-shrink:0"></div>
        <div style="flex:1;font-size:12px;color:var(--gl)">${esc(cat)}</div>
        <div style="font-size:12px;font-weight:700;color:var(--gl)">${fmtRs(cost)}/ac</div>
        <div style="font-size:12px;color:var(--g4);width:32px;text-align:right">${pct}%</div>
      </div>`;
    }).join('');

  el.innerHTML = `
    <div style="padding:0 12px 24px">
      ${scheduleWarning}
      ${mixedSoilWarning}

      <!-- CROP SELECTOR -->
      <div style="background:var(--g1);border-radius:12px;padding:12px;margin-bottom:10px">
        <div style="font-size:12px;font-weight:800;color:var(--g4);text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px">Step 1 · Select Crop</div>
        <select class="fsel" id="csp-crop" onchange="cspChangeCrop(this.value)" style="font-size:15px;font-weight:700">${cropOpts}</select>
        <div style="font-size:12px;color:var(--g4);margin-top:6px">
          ${cropData.emoji || ''} <strong>${esc(_csp.crop)}</strong> · ${cropData.season || ''} · ${cropData.days?`${cropData.days} days · ${cropData.durationLabel}`:'duration not established'} · Sow: ${cropData.sowWindow || '—'}
        </div>
      </div>

      <!-- FIELD SELECTOR -->
      <div style="background:var(--g1);border-radius:12px;padding:12px;margin-bottom:10px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <div style="font-size:12px;font-weight:800;color:var(--g4);text-transform:uppercase;letter-spacing:.5px">Step 2 · Select Fields</div>
          <div style="font-size:13px;font-weight:800;color:var(--gm)">
            ${totalAcres > 0 ? totalAcres.toFixed(2) + ' acres selected' : 'No fields selected'}
          </div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px">${fieldChips}</div>
        ${totalAcres > 0 ? `<div style="margin-top:8px;padding:8px 10px;background:var(--gll);border-radius:8px;font-size:12px;color:var(--gm);font-weight:700">
          ✓ ${totalAcres.toFixed(2)} acres · All costs calculated for this total area
        </div>` : ''}
      </div>

      <!-- SOW DATE -->
      <div style="display:flex;gap:8px;margin-bottom:10px">
        <div class="fg u-flex-1" >
          <label class="fl">Sow / Start Date</label>
          <input class="fi" type="date" id="csp-sow-date" value="${_csp.sowDate}" oninput="_csp.sowDate=this.value">
        </div>
      </div>

      <!-- CARD LIST -->
      <div style="font-size:12px;font-weight:800;color:var(--g4);text-transform:uppercase;letter-spacing:.5px;margin-bottom:6px">Step 3 · Review & Adjust Stage-wise Plan</div>
      <div style="font-size:12px;color:var(--g4);margin-bottom:10px;line-height:1.5">
      Enter actual quantities and current local prices. Template rows are reference tasks, not prescriptions. Toggle <strong>Skip</strong> to exclude.
      </div>
      <div style="background:#e3f2fd;border-radius:9px;padding:9px 12px;margin-bottom:10px;font-size:12px;color:#1565c0">📒 Linked rates are read from Market Prices. You can change any rate for this plan only; that override does not change the saved market quote. <button class="btn-s" onclick="showPage('market')">Open Market Prices</button> · <button class="btn-s" onclick="cspRefreshMarketRates(false)">↻ Refresh linked quotes</button></div>
      <button class="btn-s u-mb-8"  onclick="cspAddRow()">＋ Add a local cost line</button>

      <div id="csp-tbody">${cardRows}</div>

      <!-- SUMMARY CARDS -->
      <div class="hf-owe u-mt-8" id="csp-price-coverage" >${esc(_cspCostPriceSummaryHtml(costPriceSummary))}</div>
      ${!enoughPriceCoverage?`<div class="hf-owe u-mt-8" >Not enough prices for a reliable season total: about ${costCoverage.percent}% of estimated input cost value has a current Market Prices quote or plan override. Add or verify prices until coverage reaches 60%.</div>`:''}
      <div style="margin-top:14px;display:grid;grid-template-columns:1fr 1fr;gap:8px">
        <div style="background:var(--g1);border-radius:12px;padding:14px">
          <div style="font-size:12px;color:var(--g4);font-weight:700;text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px">Cost per Acre</div>
          <div style="font-size:22px;font-weight:800;color:var(--gm)" id="csp-val-cpa">${enoughPriceCoverage?fmtRs(totalCostPerAc):'Not enough prices'}</div>
          <div  class="u-meta-mt-2">${activeRows.length} active inputs / ${_csp.rows.length} total</div>
        </div>
        <div style="background:var(--gll);border-radius:12px;padding:14px;border:1.5px solid var(--gm)">
          <div style="font-size:12px;color:var(--gm);font-weight:700;text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px">Total Season Cost</div>
          <div style="font-size:22px;font-weight:800;color:var(--gm)" id="csp-val-gt">${enoughPriceCoverage?fmtRs(grandTotal):'Not enough prices'}</div>
          <div style="font-size:12px;color:var(--gm);margin-top:2px">${totalAcres.toFixed(2)} acres</div>
        </div>
      </div>

      <!-- CATEGORY BREAKDOWN -->
      ${catSummary ? `<div style="background:var(--g1);border-radius:12px;padding:14px;margin-top:8px">
        <div style="font-size:12px;font-weight:800;color:var(--g4);text-transform:uppercase;letter-spacing:.5px;margin-bottom:10px">Cost Breakdown by Category</div>
        ${catSummary}
      </div>` : ''}

      ${incompleteRows.length?`<div class="hf-owe u-mt-8" >Forecast incomplete: ${incompleteRows.length} active line(s) still need a quantity, a matching current Market Prices quote, or a plan-only rate. Totals include only lines with both quantity and usable rate.</div>`:''}

      <div style="background:#f3f8f4;border:1px solid #b7d9c0;border-radius:12px;padding:14px;margin-top:10px">
        <div style="font-size:12px;font-weight:800;color:var(--gm);text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px">Market-linked feasibility · plan-editable prices</div>
        <div style="display:grid;grid-template-columns:1fr auto;gap:8px;align-items:center">
          <div><b>Main crop sale · ${esc(outputEconomics.key?.title||_csp.crop+' sale price')}</b><div id="csp-output-price-status"  class="u-meta-mt-3"></div></div>
          <button class="btn-s" onclick="MARKET_INTEL.openKnowledgePrice(${jsq(CROP_SEASON_DATA[_csp.crop]?.outputPriceKey||'')})">${outputEconomics.quote?.price?'Update quote':'Add quote'} in Market Prices</button>
        </div>
        <div class="fg" style="margin:10px 0 4px"><label class="fl">Price used per ${esc(outputEconomics.unit)} (${esc(afmCurrencyLabel())}) · editable for this plan</label><input class="fi" id="csp-output-price" type="number" inputmode="decimal" min="0" step="0.01" value="${esc(outputEconomics.hasOverride?_csp.outputPriceOverride:(outputEconomics.quote?.status==='current'?outputEconomics.quote.price:''))}" placeholder="Uses current Market Prices quote when left blank" oninput="_csp.outputPriceOverride=this.value;cspRefreshRevenueEstimate()"><button class="btn-s u-mt-5"  onclick="cspUseMarketOutputPrice()">Use current Market Prices quote</button></div>
        <div class="fg" style="margin:10px 0 4px"><label class="fl">Expected main-harvest saleable yield per acre (${esc(outputEconomics.unit)})</label><input class="fi" type="number" inputmode="decimal" min="0" step="0.1" value="${esc(_csp.expectedYieldPerAc)}" placeholder="Enter your expected yield" oninput="_csp.expectedYieldPerAc=this.value;cspRefreshRevenueEstimate()"></div>
        <div class="hf-sect">Additional revenue streams</div>
        <div style="font-size:12px;color:var(--g4);margin-bottom:7px">Add straw, stalks, seed, manure or another by-product. Link its rate to a crop/by-product quote in Market Prices, then override the rate here if needed for this plan.</div>
        <button class="btn-s" style="margin-bottom:4px" onclick="cspAddRevenueRow()">＋ Add a revenue line</button>
        ${revenueCards||'<div style="font-size:12px;color:var(--g4);padding:6px 0">No secondary revenue lines yet.</div>'}
        ${revenueEconomics.unpriced.length?`<div class="hf-owe">${revenueEconomics.unpriced.length} revenue line(s) have a quantity but no usable Market Prices quote or plan rate. They are excluded until priced.</div>`:''}
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px">
          <div style="background:#fff;border-radius:9px;padding:10px"><div  class="u-meta">Main harvest revenue / acre</div><b id="csp-output-main-revenue-ac">${outputEconomics.revenue===null?'—':fmtRs(outputEconomics.revenue)}</b></div>
          <div style="background:#fff;border-radius:9px;padding:10px"><div  class="u-meta">Additional revenue / acre</div><b id="csp-output-byproduct-revenue-ac">${revenueEconomics.secondary>0?fmtRs(revenueEconomics.secondary):'—'}</b></div>
          <div style="background:#fff;border-radius:9px;padding:10px"><div  class="u-meta">Total expected revenue / acre</div><b id="csp-output-revenue-ac">${revenueEconomics.revenue===null?'—':fmtRs(revenueEconomics.revenue)}</b></div>
          <div style="background:#fff;border-radius:9px;padding:10px"><div  class="u-meta">Partial margin / acre</div><b id="csp-output-margin-ac">${revenueEconomics.margin===null?'—':fmtRs(revenueEconomics.margin)}</b></div>
          <div style="background:#fff;border-radius:9px;padding:10px"><div  class="u-meta">Total revenue · selected fields</div><b id="csp-output-revenue-total">${revenueEconomics.revenue===null||!totalAcres?'—':fmtRs(revenueEconomics.revenue*totalAcres)}</b></div>
          <div style="background:#fff;border-radius:9px;padding:10px"><div  class="u-meta">Partial margin · selected fields</div><b id="csp-output-margin-total">${revenueEconomics.margin===null||!totalAcres?'—':fmtRs(revenueEconomics.margin*totalAcres)}</b></div>
        </div>
        <div style="font-size:12px;color:var(--g4);line-height:1.45;margin-top:8px">Revenue uses your yield estimates and current linked Market Prices quotes unless you enter a plan-only override. The estimate excludes omitted labor, rent, finance, machinery, losses and selling deductions; this is a partial budget, not a guaranteed profit.</div>
      </div>

      <!-- ACTIONS -->
      <div style="display:flex;gap:8px;margin-top:14px">
        <button class="btn-p u-flex-1"  onclick="cspSavePlan()">💾 Save Plan</button>
        <button class="btn-s u-flex-1"  onclick="cspShareWhatsApp()">📤 WhatsApp</button>
      </div>

    </div>`;
  cspRefreshRevenueEstimate();
}

function cspChangeCrop(crop) {
  _csp.crop = crop;
  _csp.expectedYieldPerAc = '';
  _csp.outputPriceOverride = '';
  _csp.revenueRows = [];
  _csp.rows = _cspLoadCrop(crop);
  renderCropSeasonPlan();
}

function cspAddRow() {
  _csp.rows.push({id:uid(),stage:'Farm-entered cost',activity:'Other',item:'Enter item or operation',unit:'unit',dosePerAc:0,ratePerUnit:0,note:'Enter the farm-specific quantity and current local price.',critical:false,skip:false,_dosePerAc:0,_ratePerUnit:'',_rateIsLive:false,_priceStatus:'missing'});
  renderCropSeasonPlan();
}

function cspAddRevenueRow() {
  if(!Array.isArray(_csp.revenueRows)) _csp.revenueRows=[];
  _csp.revenueRows.push({id:uid(),name:'By-product or other sale',marketItemId:'',quantityPerAc:'',unit:'unit',_priceUnit:'unit',_ratePerUnit:'',_rateIsLive:false,_priceStatus:'missing',_priceSnapshot:null,skip:false});
  renderCropSeasonPlan();
}

function cspRemoveRevenueRow(index) {
  _csp.revenueRows.splice(index,1);
  renderCropSeasonPlan();
}

function cspUpdateRevenueRow(index,key,value) {
  const row=_csp.revenueRows[index]; if(!row) return;
  if(key==='name'||key==='unit') row[key]=String(value||'');
  else row[key]=value===''?'':(Number.isFinite(Number(value))?Number(value):'');
  if(key==='_ratePerUnit') { row._rateIsLive=false; row._priceStatus=String(value).trim()===''?'missing':'manual'; }
  cspRecalcTotals();
}

function cspLinkRevenuePrice(index,itemId) {
  const row=_csp.revenueRows[index]; if(!row) return;
  if(!itemId) {
    row.marketItemId='';
    row._rateIsLive=false;
    row._priceStatus=String(row._ratePerUnit??'').trim()===''?'missing':'manual';
    cspRefreshRevenueEstimate(); return;
  }
  const items=typeof MARKET_INTEL!=='undefined'&&MARKET_INTEL.listPriceItems?MARKET_INTEL.listPriceItems('commodity'):[];
  const item=items.find(x=>String(x.id)===String(itemId)); if(!item) return;
  const quote=item.quote||_cspPriceItemQuote(item.id);
  row.marketItemId=item.id; row.name=item.label||row.name;
  row._priceUnit=quote?.unit||item.unit||'unit'; row.unit=_cspQuantityUnit(row._priceUnit);
  row._priceStatus=quote?.status||'missing'; row._rateIsLive=quote?.status==='current';
  row._ratePerUnit=row._rateIsLive?Number(quote.price)||0:'';
  row._priceSnapshot=_cspQuoteSnapshot(quote);
  renderCropSeasonPlan();
}

function cspUseRevenueQuote(index) {
  const row=_csp.revenueRows[index]; if(!row?.marketItemId) return;
  const quote=_cspPriceItemQuote(row.marketItemId);
  row._priceStatus=quote?.status||'missing'; row._priceSnapshot=_cspQuoteSnapshot(quote);
  row._rateIsLive=quote?.status==='current'; row._ratePerUnit=row._rateIsLive?Number(quote.price)||0:'';
  row._priceUnit=quote?.unit||row._priceUnit||row.unit;
  cspRefreshRevenueEstimate();
}

function cspUseMarketOutputPrice() {
  _csp.outputPriceOverride='';
  cspRefreshRevenueEstimate();
}

function cspLinkRowPrice(index, priceKeyId) {
  const row=_csp.rows[index]; if(!row) return;
  row.marketItemId='';
  if(!priceKeyId) {
    row.knowledgePriceKey=''; row._priceStatus=String(row._ratePerUnit??'').trim()===''?'missing':'manual'; row._priceUnit=''; row._rateIsLive=false;
    renderCropSeasonPlan(); return;
  }
  const key=FARM_KB.getPriceKey(priceKeyId); if(!key) return;
  const quote=_cspQuote(priceKeyId);
  row.knowledgePriceKey=priceKeyId;
  row._priceUnit=quote?.unit||key.price_unit||'local unit';
  if((!row.unit||['unit','local unit'].includes(String(row.unit).toLowerCase()))&&quote?.status==='current'&&quote.unit) row.unit=String(quote.unit);
  const unitMatch=_cspUnitsMatch(quote?.unit,row.unit);
  row._priceStatus=quote?.status==='current'&&!unitMatch?'unit_mismatch':quote?.status||'missing';
  row._ratePerUnit=quote?.status==='current'&&unitMatch?Number(quote.price)||0:'';
  row._rateIsLive=quote?.status==='current'&&unitMatch&&!!quote.price;
  row._priceSnapshot=_cspQuoteSnapshot(quote);
  renderCropSeasonPlan();
}

function cspLinkRowInput(index,itemId) {
  const row=_csp.rows[index]; if(!row) return;
  if(!itemId) {
    row.marketItemId=''; row._priceStatus=String(row._ratePerUnit??'').trim()===''?'missing':'manual'; row._rateIsLive=false;
    renderCropSeasonPlan(); return;
  }
  const quote=_cspInputQuote(itemId);
  row.marketItemId=String(itemId); row.knowledgePriceKey='';
  row._priceUnit=quote?.unit||'unit';
  const target=String(quote?.unit||'').replace(/^per\s+/i,'').trim();
  let unitMatch=_cspUnitsMatch(quote?.unit,row.unit);
  if(quote?.status==='current'&&!unitMatch&&target&&(['unit','local unit',''].includes(String(row.unit||'').toLowerCase())||confirm(`This item is quoted ${quote.unit}. Change this line's quantity unit from ${row.unit||'unit'} to ${target}? The numeric dose stays the same; review it before saving.`))) {
    row.unit=target; unitMatch=_cspUnitsMatch(quote.unit,row.unit);
  }
  const current=quote?.status==='current'&&unitMatch&&Number(quote.price)>0;
  const manual=String(row._ratePerUnit??'').trim()!==''&&row._priceStatus==='manual';
  row._priceStatus=manual?'manual':quote?.status==='current'&&!unitMatch?'unit_mismatch':quote?.status||'missing';
  if(!manual) row._ratePerUnit=current?Number(quote.price):'';
  row._rateIsLive=!manual&&current; row._priceSnapshot=_cspQuoteSnapshot(quote);
  renderCropSeasonPlan();
}

// Fetch fresh market prices then re-apply to current plan rows
async function cspRefreshMarketRates(silent) {
  if (typeof MARKET_INTEL === 'undefined') { toast('⚠️ Market intelligence not loaded'); return; }
  if(!silent) toast('Reloading your price book…');
  try {
    // Re-apply only explicit knowledge-price links; this app's price book is farmer-entered.
    _csp.rows = _csp.rows.map(r => {
      let liveRate = null;
      const manualRate=r._priceStatus==='manual'&&String(r._ratePerUnit??'').trim()!==''&&Number.isFinite(Number(r._ratePerUnit))&&Number(r._ratePerUnit)>=0;
      try {
        const q=r.marketItemId?MARKET_INTEL.getPriceItemQuote('input',r.marketItemId):(r.knowledgePriceKey?MARKET_INTEL.getKnowledgeQuote(r.knowledgePriceKey):null);
        const unitMatch=!!(q?.status==='current'&&_cspUnitsMatch(q.unit,r.unit));
        liveRate=unitMatch?q.price:null;
        r._priceStatus=manualRate?'manual':q?.status==='current'&&!unitMatch?'unit_mismatch':liveRate!==null?'current':q?.status||'missing';
        r._priceUnit=q?.unit||r._priceUnit||'';
        if(q) r._priceSnapshot=_cspQuoteSnapshot(q);
      } catch(e) { typeof afmLogHandled === 'function' && afmLogHandled('plans-v2:cspRefreshMarketRates', e); }
      return {
        ...r,
      _ratePerUnit: (r.knowledgePriceKey||r.marketItemId) ? (manualRate?r._ratePerUnit:liveRate!==null?liveRate:'') : r._ratePerUnit,
        _rateIsLive: !manualRate&&liveRate !== null,
      };
    });
    _csp.revenueRows=(_csp.revenueRows||[]).map(r=>{
      if(!r.marketItemId) return r;
      const q=_cspPriceItemQuote(r.marketItemId);
      const manualRate=r._priceStatus==='manual'&&String(r._ratePerUnit??'').trim()!==''&&Number.isFinite(Number(r._ratePerUnit))&&Number(r._ratePerUnit)>=0;
      const current=q?.status==='current';
      return {...r,_priceStatus:manualRate?'manual':q?.status||'missing',_priceUnit:q?.unit||r._priceUnit||r.unit,_priceSnapshot:q?_cspQuoteSnapshot(q):r._priceSnapshot,
        _ratePerUnit:manualRate?r._ratePerUnit:current?Number(q.price)||0:'',_rateIsLive:!manualRate&&current};
    });
    renderCropSeasonPlan();
    // Also update mandi prices in analytics
    if (typeof window.renderMandiPricesLive === 'function') window.renderMandiPricesLive();
    if(!silent) toast('✅ Plan rates updated from current Local Market quotes');
  } catch(err) {
    toast('⚠️ Market fetch failed: ' + err.message);
  }
}

function cspToggleField(fid) {
  if (_csp.selectedFields[fid]) delete _csp.selectedFields[fid];
  else _csp.selectedFields[fid] = true;
  renderCropSeasonPlan();
}

function cspUpdateRow(i, key, val) {
  // Preserve empty string during typing; compute numerics from stored value safely
  if(['item','unit','stage','activity','note'].includes(key)) _csp.rows[i][key]=String(val||'');
  else _csp.rows[i][key] = (val === '' || val === null || val === undefined) ? '' : (isNaN(parseFloat(val)) ? 0 : parseFloat(val));
  if(key==='_ratePerUnit') { _csp.rows[i]._rateIsLive=false; _csp.rows[i]._priceStatus='manual'; }
  cspRecalcTotals();
}

function cspRecalcTotals() {
  const totalAcres = _cspTotalAcres();
  const activeRows = _csp.rows.filter(r => !r.skip);
  const totalCostPerAc = activeRows.reduce((s, r) => s + (parseFloat(r._dosePerAc) || 0) * (parseFloat(r._ratePerUnit) || 0), 0);
  const coverage=_cspCostCoverage(activeRows), enough=coverage.ratio>=0.6;
  const grandTotal = enough ? totalCostPerAc * totalAcres : null;

  // Update summary card values
  const elCpa = document.getElementById('csp-val-cpa');
  const elGt  = document.getElementById('csp-val-gt');
  const coverageEl=document.getElementById('csp-price-coverage');
  if (elCpa) elCpa.textContent = enough ? fmtRs(totalCostPerAc) : 'Not enough prices';
  if (elGt)  elGt.textContent  = enough ? fmtRs(grandTotal) : 'Not enough prices';
  if(coverageEl) coverageEl.textContent=_cspCostPriceSummaryHtml(_cspCostPriceSummary(_csp.rows));

  // Update per-row card cost cells (avoid full re-render on every keystroke)
  _csp.rows.forEach((r, i) => {
    if (r.skip) return;
    const dose      = parseFloat(r._dosePerAc)   || 0;
    const rate      = parseFloat(r._ratePerUnit)  || 0;
    const costPerAc = dose * rate;
    const totalCost = costPerAc * totalAcres;
    const totalQty  = dose * totalAcres;
    const elC = document.getElementById('csp-cpa-' + i);
    const elQ = document.getElementById('csp-qty-' + i);
    const elT = document.getElementById('csp-tot-' + i);
    if (elC) elC.textContent = fmtRs(costPerAc);
    if (elQ) elQ.textContent = totalQty > 0 ? totalQty.toFixed(1) + ' ' + r.unit : '—';
    if (elT) elT.textContent = fmtRs(totalCost);
  });
  cspRefreshRevenueEstimate();
}

function cspToggleSkip(i, val) {
  _csp.rows[i].skip = val;
  renderCropSeasonPlan();
}

function cspSavePlan() {
  const fields = Object.keys(_csp.selectedFields);
  if (!fields.length) { toast('⚠️ Select at least one field'); return; }
  if (!S.cropSeasonPlans) S.cropSeasonPlans = [];
  const fieldIds = fields.map(String);
  const fieldNames = fieldIds.map(fid => S.fields.find(f => String(f.id) === fid)?.name || fid);
  const totalAcres = _cspTotalAcres();
  const activeRows = _csp.rows.filter(r => !r.skip);
  const costPerAc = activeRows.reduce((s, r) => s + (parseFloat(r._dosePerAc) || 0) * (parseFloat(r._ratePerUnit) || 0), 0);
  const economics=_cspRevenueEconomics(costPerAc), output=economics.output;
  const costCoverage=_cspCostCoverage(activeRows), enoughPriceCoverage=costCoverage.ratio>=0.6;
  if(!enoughPriceCoverage) economics.margin=null;
  const plan = {
    id: uid(),
    crop: _csp.crop,
    knowledgeId:CROP_SEASON_DATA[_csp.crop]?.knowledgeId||'',
    emoji: CROP_SEASON_DATA[_csp.crop]?.emoji || '🌱',
    fields: fieldNames,
    fieldIds,
    totalAcres,
    sowDate: _csp.sowDate,
    expectedYieldPerAc:output.yieldPerAc,
    outputPriceKey:CROP_SEASON_DATA[_csp.crop]?.outputPriceKey||'',
    outputPriceSnapshot:_cspQuoteSnapshot(output.quote),
    outputPriceUsed:output.price,
    outputPriceSource:output.source,
    outputPriceOverride:output.hasOverride?Number(_csp.outputPriceOverride):null,
    mainRevenuePerAc:output.revenue,
    revenueRows:(_csp.revenueRows||[]).map(r=>({...r,marketQuoteSnapshot:r.marketItemId?_cspQuoteSnapshot(_cspPriceItemQuote(r.marketItemId)):null})),
    secondaryRevenuePerAc:economics.secondary,
    estimatedRevenuePerAc:economics.revenue,
    partialMarginPerAc:economics.margin,
    estimatedRevenueTotal:economics.revenue===null?null:economics.revenue*totalAcres,
    partialMarginTotal:economics.margin===null?null:economics.margin*totalAcres,
    rows: _csp.rows.map(r => ({ ...r })),
    costCoverage:{ratio:costCoverage.ratio,percent:costCoverage.percent,estimatedValue:costCoverage.estimatedValue,pricedValue:costCoverage.pricedValue},
    costPerAc:enoughPriceCoverage?costPerAc:null,
    grandTotal:enoughPriceCoverage?costPerAc * totalAcres:null,
    marketPriceRoundStatus:typeof INPUT_PURCHASES!=='undefined'?INPUT_PURCHASES.marketRoundStatus():null,
    date: todayStr(),
  };
  S.cropSeasonPlans.push(plan);
  save();
  // Link to any active tracker for this crop
  if (typeof CROP_TRACKER !== 'undefined') CROP_TRACKER.linkPlanToTracker(plan);
  toast('✅ Season plan saved');
  renderSavedCspPlans();
}

function cspShareWhatsApp() {
  const fields = Object.keys(_csp.selectedFields);
  const fieldNames = fields.map(fid => S.fields.find(f => f.id === fid)?.name || fid);
  const totalAcres = _cspTotalAcres();
  const activeRows = _csp.rows.filter(r => !r.skip);
  const costPerAc = activeRows.reduce((s, r) => s + (parseFloat(r._dosePerAc) || 0) * (parseFloat(r._ratePerUnit) || 0), 0);
  const costCoverage=_cspCostCoverage(activeRows), enoughPriceCoverage=costCoverage.ratio>=0.6;
  const grandTotal = enoughPriceCoverage ? costPerAc * totalAcres : null;
  const economics=_cspRevenueEconomics(costPerAc);
  if(!enoughPriceCoverage) economics.margin=null;

  let msg = `🌾 *${_csp.crop} Season Plan*\n`;
  msg += `Fields: ${fieldNames.join(', ')} (${totalAcres.toFixed(2)} ac)\n`;
  msg += `Sow date: ${_csp.sowDate || 'TBD'}\n\n`;

  let prevStage = '';
  activeRows.forEach(r => {
    if (r.stage !== prevStage) { msg += `\n*${r.stage}*\n`; prevStage = r.stage; }
    const cost = (parseFloat(r._dosePerAc) || 0) * (parseFloat(r._ratePerUnit) || 0);
    msg += `• ${r.item}: ${r._dosePerAc} ${r.unit}/ac × ${afmCurrencyLabel()} ${r._ratePerUnit} = *${fmtRs(cost)}/ac*\n`;
  });

  msg += `\n──────────────\n`;
  msg += `💰 Total Cost/Acre: *${enoughPriceCoverage?fmtRs(costPerAc):'Not enough prices ('+costCoverage.percent+'% coverage)'}*\n`;
  if(economics.output.revenue!==null) msg += `🌾 Main harvest revenue/Acre: *${fmtRs(economics.output.revenue)}* (${afmCurrencyLabel()} ${economics.output.price}/${economics.output.unit}, ${economics.output.source==='plan_override'?'plan override':'Market Prices'})\n`;
  economics.rows.filter(x=>x.revenue!==null).forEach(x=>{ msg += `↳ ${x.row.name}: ${x.quantity} ${x.row.unit}/ac × ${afmCurrencyLabel()} ${x.rate}/${x.row._priceUnit||x.row.unit} = *${fmtRs(x.revenue)}/ac*\n`; });
  msg += `📈 Total expected revenue/Acre: *${economics.revenue===null?'Not priced':fmtRs(economics.revenue)}*\n`;
  msg += `🌾 Partial margin/Acre: *${economics.margin===null?'Not priced':fmtRs(economics.margin)}*\n`;
  msg += `💰 Cost total (${totalAcres.toFixed(2)} ac): *${enoughPriceCoverage?fmtRs(grandTotal):'Not enough prices'}*`;

  window.open('https://wa.me/?text=' + encodeURIComponent(msg), '_blank');
}

function renderSavedCspPlans() {
  const el = document.getElementById('saved-csp-plans');
  if (!el) return;
  const plans = (S.cropSeasonPlans || []).slice().reverse();
  if (!plans.length) { el.innerHTML = ''; return; }
  el.innerHTML = '<div class="st" style="padding:10px 12px 4px">Saved Season Plans</div>'
    + plans.map(p => `
      <div class="card-sm" style="margin:0 12px 8px">
        <div style="display:flex;justify-content:space-between;align-items:flex-start">
          <div  class="u-flex-1">
            <div style="font-size:14px;font-weight:700">${p.emoji} ${esc(p.crop)} — ${esc((p.fields || []).join(', '))}</div>
            <div  class="u-meta-mt-2">
              ${fmtDate(p.date)} · ${Number(p.totalAcres||0).toFixed(2)} ac · ${(p.rows || []).filter(r => !r.skip).length} cost lines · ${(p.revenueRows||[]).length} revenue lines
            </div>
            <div style="display:flex;gap:10px;margin-top:5px">
              <div  class="u-meta">Per acre: <strong style="color:var(--gl)">${p.costPerAc===null?'Not enough prices':fmtRs(p.costPerAc)}</strong></div>
              <div  class="u-meta">Total: <strong  class="u-primary-text">${p.grandTotal===null?'Not enough prices':fmtRs(p.grandTotal)}</strong></div>
            </div>
            ${p.outputPriceSnapshot&&p.expectedYieldPerAc?`<div style="font-size:12px;color:var(--g4);margin-top:5px">Yield estimate: ${Number(p.expectedYieldPerAc).toLocaleString()} ${esc(p.outputPriceSnapshot.unit)} / ac · Market quote: ${esc(p.outputPriceSnapshot.currency)} ${Number(p.outputPriceSnapshot.price||0).toLocaleString()} on ${esc(p.outputPriceSnapshot.date||'undated')} · Used rate: ${p.outputPriceUsed==null?'—':fmtRs(p.outputPriceUsed)} / ${esc(p.outputPriceSnapshot.unit)}${p.outputPriceSource==='plan_override'?' · plan override':''}</div>`:''}
            ${(p.revenueRows||[]).length?`<div style="font-size:12px;color:var(--g4);margin-top:5px">${(p.revenueRows||[]).map(r=>`${esc(r.name)}: ${Number(r.quantityPerAc||0).toLocaleString()} ${esc(r.unit||'unit')}/ac × ${fmtRs(r._ratePerUnit||0)} = ${fmtRs((Number(r.quantityPerAc)||0)*(Number(r._ratePerUnit)||0))}/ac`).join('<br>')}</div>`:''}
            ${p.estimatedRevenuePerAc!=null?`<div style="font-size:12px;font-weight:700;color:var(--gm);margin-top:5px">Total expected revenue/ac ${fmtRs(p.estimatedRevenuePerAc)} · Partial margin/ac ${fmtRs(p.partialMarginPerAc)}${p.estimatedRevenueTotal!=null?` · Total revenue ${fmtRs(p.estimatedRevenueTotal)}`:''}</div>`:''}
          </div>
          <button onclick="deleteCspPlan(${jsq(p.id)})" style="background:var(--rl);color:var(--rd);border:none;border-radius:6px;padding:5px 9px;font-size:12px;cursor:pointer;font-family:var(--fn);font-weight:600;flex-shrink:0;margin-left:8px">🗑</button>
        </div>
      </div>`).join('');
}

function deleteCspPlan(id) {
  if (!confirm('Delete this season plan?')) return;
  S.cropSeasonPlans = (S.cropSeasonPlans || []).filter(p => p.id !== id);
  save();
  renderSavedCspPlans();
  toast('Plan deleted');
}

// ---- Tab switcher for Plans page ----
function switchPlansTab(el, tab) {
  document.querySelectorAll('[id^="plans-tab-"]').forEach(t => t.classList.remove('active'));
  if (el) el.classList.add('active');
  ['csp', 'fert', 'irr', 'pest'].forEach(t => {
    const s = document.getElementById('plans-section-' + t);
    if (s) s.classList.toggle('hidden', t !== tab);
  });
  if (tab === 'csp') {
    if (_csp.rows.length === 0) {
      _csp.rows = _cspLoadCrop(_csp.crop);
    }
    renderCropSeasonPlan();
    renderSavedCspPlans();
  }
  if (tab === 'fert') { renderFertPage(); renderSavedFertPlans(); }
  if (tab === 'irr')  { renderIrrPage(); renderSavedIrrPlans(); }
  if (tab === 'pest') { renderPestPage(); renderSavedPestPlans(); }
}

// ---- Initialize CSP on plans page open ----
document.addEventListener('DOMContentLoaded', () => {
  if (!S.cropSeasonPlans) S.cropSeasonPlans = [];
  // Pre-load cotton on first open
  _csp.rows = _cspLoadCrop('Cotton');
});
