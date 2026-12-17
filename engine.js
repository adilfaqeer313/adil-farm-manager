// ================================================================
// VILLICUS — FARM INTELLIGENCE ENGINE
// engine.js — Event-driven propagation layer
//
// DESIGN RULES:
//   • Pure computation — reads S, never writes S (except observation logs)
//   • Attaches to existing save() via ENGINE.recompute()
//   • Zero schema changes to existing S structure
//   • Offline-first: all logic runs locally, weather is enhancement
//
// The public API (recompute, getState, onWeatherUpdate, renderEngineDashStrip,
// renderEnginePage, switchEngineTab and the ops-log helpers) is attached to
// this object by the implementation below.
// ================================================================

const ENGINE = {};

// ================================================================
// FARM INTELLIGENCE ENGINE v2
// Crop-specific, field-result driven, tick/log UX.
// This block defines the public ENGINE methods with a crop-specific,
// synchronized implementation without changing the existing app storage model.
// ================================================================
(function enhanceFarmEngineV2() {
  if (typeof ENGINE === 'undefined') return;

  const FALLBACK_CROPS = FARM_KB.cropCatalog();
  const ALIASES = Object.create(null);
  const CROP_PROFILES = Object.create(null);

  const TYPE_META = {
    IRRIGATION:{icon:'💧', label:'Irrigation'},
    FERTILIZER:{icon:'🌿', label:'Fertilizer'},
    STAGE:{icon:'📍', label:'Stage'},
    SCOUTING:{icon:'🔎', label:'Scouting'},
    DISEASE:{icon:'🧫', label:'Disease'},
    SPRAY:{icon:'🧴', label:'Spray'},
    CLIMATE:{icon:'🌦️', label:'Climate'},
    WEED:{icon:'🌾', label:'Weed'},
    HARVEST:{icon:'🌾', label:'Harvest'},
    PHI:{icon:'⚠️', label:'PHI'},
    RESISTANCE:{icon:'🔄', label:'Resistance'},
    FINANCE:{icon:'💰', label:'Money'},
  };

  const stateBox = { state:null, eventIndex:{} };
  let opsCropFilter = [];
  let opsCycleFilter = [];

  function today() { return todayStr(); }
  function parseDate(d) { return d ? new Date(d + 'T00:00:00') : null; }
  function addDays(d, n) {
    const dt = parseDate(d);
    if(!dt) return '';
    dt.setDate(dt.getDate() + n);
    return localDateStr(dt);
  }
  function daysBetween(a, b) {
    const da = parseDate(a), db = parseDate(b);
    if(!da || !db) return null;
    return Math.round((db - da) / 86400000);
  }
  function fmtDateShort(d) {
    if(!d) return '-';
    return parseDate(d).toLocaleDateString('en-PK', { day:'numeric', month:'short' });
  }
  function escHtml(v) {
    if(typeof esc === 'function') return esc(v);
    return String(v ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  }
  function slug(v) {
    return String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 54) || 'event';
  }
  function canonicalCrop(name) {
    return typeof FARM_KB !== 'undefined' ? (FARM_KB.canonical(name) || String(name || '').trim()) : String(name || '').trim();
  }
  function supportedCrops() {
    return (typeof window !== 'undefined' && window.AFM_SUPPORTED_CROPS) ? window.AFM_SUPPORTED_CROPS : FALLBACK_CROPS;
  }
  function isSupportedCrop(name) {
    const c = canonicalCrop(name);
    return supportedCrops().some(x => x.name === c);
  }
  function cropEmoji(name) {
    const c = supportedCrops().find(x => x.name === canonicalCrop(name));
    return c?.emoji || '🌱';
  }
  function profile(name) {
    const g = FARM_KB.getGuide(canonicalCrop(name));
    return { scout:7, focus:g?.decision_focus || 'Field scouting', sensitivities:g?.localization_gaps || ['Use field observations and current local guidance'], weedWindow:null, sprayRule:'Scout, verify the diagnosis and apply a region-valid threshold before considering treatment.' };
  }
  function getStageTemplates(crop) {
    const c = canonicalCrop(crop);
    const schedule=FARM_KB.scheduleFor(c);
    const referenceOnly=!schedule || !schedule.locallyApplicable || schedule.status !== 'active';
    return (FARM_KB.engineStagesFor(c) || []).map(stage=>({...stage,referenceOnly}));
  }
  function getIrrIntervals(crop) {
    const c = canonicalCrop(crop);
    return FARM_KB.irrigationIntervalsFor(c) || null;
  }
  function getFertTimeline(crop) {
    const c = canonicalCrop(crop);
    return FARM_KB.fertilizerTimelineFor(c) || [];
  }
  function getPestCalendar(crop) {
    const c = canonicalCrop(crop);
    return FARM_KB.getThresholds(c).filter(t=>t.status==='active' && FARM_KB.regionMatches(t.region,FARM_KB.regionContext())).map(t=>({pest:t.pest_name,threshold:t.criteria,region:t.source_region,status:t.status,sources:t.sources,transferability:t.transferability,action:t.action_policy}));
  }
  function weatherPack() {
    const data = (typeof _wxCache !== 'undefined' && _wxCache) ? _wxCache : null;
    const c = data?.current || null;
    const d = data?.daily || null;
    const rain7 = d?.precipitation_sum ? d.precipitation_sum.reduce((s, v) => s + (Number(v) || 0), 0) : (c && c.precipitation != null ? Number(c.precipitation) : null);
    const rain3 = d?.precipitation_sum ? d.precipitation_sum.slice(0, 3).reduce((s, v) => s + (Number(v) || 0), 0) : (c && c.precipitation != null ? Number(c.precipitation) : null);
    return {
      raw:data, current:c, daily:d,
      temp:c?.temperature_2m != null ? Number(c.temperature_2m) : null,
      humid:c?.relative_humidity_2m != null ? Number(c.relative_humidity_2m) : null,
      wind:c?.wind_speed_10m != null ? Number(c.wind_speed_10m) : null,
      rain7, rain3,
    };
  }
  function ledgerActivityMatchesCycle(activity, cycle) {
    if(typeof cycleMatchesActivity === 'function') return cycleMatchesActivity(cycle, activity, false);
    const activityFields=typeof afmFieldIdsFor==='function'?afmFieldIdsFor(activity):activity?.fieldIds||[];
    const cycleFields=typeof afmFieldIdsFor==='function'?afmFieldIdsFor(cycle):cycle?.fieldIds||[];
    if(!activityFields.length||!cycleFields.length||!activityFields.some(id=>cycleFields.includes(id))) return false;
    const activityCrop=typeof afmCropIdFor==='function'?afmCropIdFor(activity):activity?.cropId||'';
    const cycleCrop=typeof afmCropIdFor==='function'?afmCropIdFor(cycle):cycle?.cropId||'';
    if(activityCrop&&cycleCrop) return activityCrop===cycleCrop;
    if(activity?.cropReferenceUnresolved||cycle?.cropReferenceUnresolved) return false;
    return !activity?.crop||!cycle?.crop||String(activity.crop).toLowerCase()===String(cycle.crop).toLowerCase();
  }
  function cycleFields(cycle) { return cycle?.fields || []; }
  function activityForCycle(a, cycle) {
    if(!a || !cycle) return false;
    if(a.cycleId) return a.cycleId === cycle.id;
    if(!ledgerActivityMatchesCycle(a,cycle)) return false;
    if(cycle.start && a.date && a.date < addDays(cycle.start, -30)) return false;
    if(cycle.harvest && a.date && a.date > addDays(cycle.harvest, 30)) return false;
    return true;
  }
  function activitiesForCycle(cycle, type) {
    return (S.activities || [])
      .filter(a => activityForCycle(a, cycle) && (!type || a.type === type))
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }
  function observationsForCycle(cycle) {
    return (S.fieldObservations || [])
      .filter(o => o.cycleId ? o.cycleId === cycle.id : ledgerActivityMatchesCycle(o,cycle))
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }
  function latestObs(cycle, predicate) {
    return observationsForCycle(cycle).find(predicate || (() => true));
  }
  function eventKey(seed) {
    return [seed.type, seed.cycle || 'farm', seed.date || today(), slug(seed.title)].join('__');
  }
  function isLogged(key) {
    return (S.fieldObservations || []).some(o => o.eventKey === key) || (S.activities || []).some(a => a.engineEventKey === key);
  }
  function makeEvent(seed) {
    const cycleRecord=seed.cycle?(S.cycles||[]).find(c=>String(c.id)===String(seed.cycle)):null;
    const fieldIds=seed.fieldIds||cycleRecord?.fieldIds||(typeof afmFieldIdsFor==='function'?afmFieldIdsFor({fields:seed.fields||[]}):[]);
    const cropId=seed.cropId||cycleRecord?.cropId||(typeof afmCropIdFor==='function'?afmCropIdFor({crop:seed.crop||''}):'');
    const ev = {
      date:seed.date || today(),
      dateSort:seed.date || today(),
      type:seed.type,
      severity:seed.severity || 'INFO',
      cycle:seed.cycle || '',
      crop:canonicalCrop(seed.crop || ''),
      cropId,
      fieldIds,
      fields:seed.fields || [],
      title:seed.title || '',
      detail:seed.detail || '',
      actionHint:seed.actionHint || '',
      pest:seed.pest || '',
      threshold:seed.threshold || '',
      source:seed.source || 'engine',
      operation:seed.operation || '',
      pid:seed.pid || '',
    };
    ev.key = eventKey(ev);
    ev.logged = isLogged(ev.key);
    stateBox.eventIndex[ev.key] = ev;
    return ev;
  }

  function computeStages(cycle) {
    const start = cycle.start;
    const stages = getStageTemplates(cycle.crop);
    const tod = today();
    if(!start) return { currentStage:'Not scheduled', daysSinceSow:null, daysToHarvest:null, stageTimeline:[], stageProgress:null, totalDays:null };
    const dss = daysBetween(start, tod);
    const schedule=FARM_KB.scheduleFor(cycle.crop),guideFallback=stages.some(stage=>stage.fieldGuideReference);
    const scheduledDuration=schedule?.locallyApplicable&&schedule.duration&&Number(schedule.duration.max)>0?Number(schedule.duration.max):null;
    const harvestOffset=cycle.harvest?daysBetween(start,cycle.harvest):null;
    const cycleDuration=Number(cycle.days)>0?Number(cycle.days):null;
    const total=harvestOffset>0?harvestOffset:(cycleDuration||scheduledDuration||(!guideFallback?stages[stages.length-1]?.end:null));
    const timeline = stages.map((s,index) => {
      const openEnded=s.end===null||s.end===''||!Number.isFinite(Number(s.end));
      const endOffset=openEnded&&harvestOffset>Number(s.start)?harvestOffset:Number(s.end);
      const hasEnd=Number.isFinite(endOffset);
      return {
        ...s,
        startDate:addDays(start, s.start),
        endDate:hasEnd?addDays(start,endOffset):null,
        isActive:dss !== null && dss >= s.start && (!hasEnd||dss < endOffset),
        isPast:dss !== null && hasEnd && dss >= endOffset,
      };
    });
    const active = timeline.find(s => s.isActive);
    return {
      currentStage:active?.label || (dss < 0 ? 'Pre-sowing' : 'Mature / Ready'),
      daysSinceSow:dss,
      daysToHarvest:cycle.harvest ? daysBetween(tod, cycle.harvest) : null,
      stageTimeline:timeline,
      activeStage:active,
      totalDays:total,
      referenceOnly:stages.some(s=>s.referenceOnly),
      stageProgress:total > 0 && dss !== null ? Math.max(0, Math.min(100, Math.round(dss / total * 100))) : null,
    };
  }

  function computeIrrigation(cycle, stages, wx) {
    if(!cycle.start) return null;
    const intervals = getIrrIntervals(cycle.crop);
    const base = intervals ? (intervals[stages.currentStage] || intervals.default || null) : null;
    if(!Number.isFinite(Number(base)) || Number(base) <= 0) return null;
    const fields = cycleFields(cycle);
    const heatAdjust = 0, rainAdjust = 0;
    const interval = Number(base);
    const last = activitiesForCycle(cycle, 'Irrigation')[0];
    const lastDate = last?.date || cycle.start;
    const nextDate = addDays(lastDate, interval);
    const daysUntil = daysBetween(today(), nextDate);
    const level = daysUntil < 0 ? 'HIGH' : daysUntil <= 1 ? 'HIGH' : daysUntil <= 3 ? 'MEDIUM' : 'OK';
    const event = level === 'OK' ? null : makeEvent({
      type:'IRRIGATION', severity:level, cycle:cycle.id, crop:cycle.crop, fields,
      date:nextDate, operation:'Irrigation',
      title:daysUntil < 0 ? `Irrigation overdue by ${Math.abs(daysUntil)}d` : `Irrigation due in ${Math.max(0, daysUntil)}d`,
      detail:`${canonicalCrop(cycle.crop)} on ${fields.join(', ')}. Last irrigation ${fmtDateShort(lastDate)}; cited interval ${interval}d.`,
      actionHint:'Check crop stage, root-zone moisture, water availability and local guidance before irrigating.',
    });
    return { base, interval, lastDate, nextDate, daysUntil, rainAdjust, heatAdjust, event };
  }

  function computeFertilizer(cycle) {
    if(!cycle.start) return [];
    const template = getFertTimeline(cycle.crop);
    return template.map(item => {
      const target = addDays(cycle.start, item.day);
      const already = activitiesForCycle(cycle, 'Fertilizer').some(a => Math.abs(daysBetween(target, a.date)) <= 7);
      const days = daysBetween(today(), target);
      const urgency = already ? 'DONE' : days < -3 ? 'OVERDUE' : days <= 2 ? 'DUE_NOW' : days <= 7 ? 'DUE_SOON' : 'UPCOMING';
      const event = already || days > 14 ? null : makeEvent({
        type:'FERTILIZER', severity:urgency === 'OVERDUE' || urgency === 'DUE_NOW' ? 'HIGH' : urgency === 'DUE_SOON' ? 'MEDIUM' : 'INFO',
        cycle:cycle.id, crop:cycle.crop, fields:cycle.fields, date:target, operation:'Fertilizer',
        title:`${item.item}`,
        detail:`${item.category || 'Fertilizer'} for ${canonicalCrop(cycle.crop)}. Target ${fmtDateShort(target)} (${days < 0 ? Math.abs(days) + 'd overdue' : days + 'd away'}).`,
        actionHint:'Log actual application date and cost so future splits recalculate from field reality.',
      });
      return {...item, targetDate:target, daysUntil:days, alreadyApplied:already, urgency, event};
    });
  }

  function riskForPest(entry, stages, wx, cycle) {
    const dss = stages.daysSinceSow;
    const window = Array.isArray(entry.stageDays) && entry.stageDays.length === 2 ? entry.stageDays : null;
    if(!window && typeof entry.weatherTrigger !== 'function') return 'LOW';
    const inStage = !!window && dss !== null && dss >= window[0] - 5 && dss <= window[1] + 5;
    let weatherHit = false;
    try { weatherHit = !!entry.weatherTrigger({ temp:wx.temp, humid:wx.humid, wind:wx.wind, rain7:wx.rain7, rain3:wx.rain3 }); } catch(e) { typeof afmLogHandled === 'function' && afmLogHandled('engine:riskForPest', e); }
    const recentClear = latestObs(cycle, o =>
      o.kind === 'Scouting' &&
      (!entry.pest || !o.pest || o.pest === entry.pest) &&
      o.thresholdExceeded === false &&
      daysBetween(o.date, today()) <= 5
    );
    if(recentClear && !weatherHit) return 'CLEARED';
    if(inStage && weatherHit) return 'HIGH';
    if(inStage || weatherHit) return 'MEDIUM';
    return 'LOW';
  }

  function computeScouting(cycle, stages, wx) {
    const prof = profile(cycle.crop);
    const entries = getPestCalendar(cycle.crop);
    const events = [];
    const risks = [];
    entries.forEach(entry => {
      const risk = riskForPest(entry, stages, wx, cycle);
      if(risk === 'HIGH' || risk === 'MEDIUM') {
        risks.push({ entry, risk });
        events.push(makeEvent({
          type:entry.type === 'fungal' || entry.type === 'bacterial' ? 'DISEASE' : 'SCOUTING',
          severity:risk === 'HIGH' ? 'HIGH' : 'MEDIUM',
          cycle:cycle.id, crop:cycle.crop, fields:cycle.fields, date:today(),
          operation:entry.type === 'fungal' || entry.type === 'bacterial' ? 'Disease Check' : 'Scouting',
          pest:entry.pest, threshold:entry.threshold,
          title:`Scout ${entry.pest}`,
          detail:`${entry.stage}. ${entry.weatherNote || ''} Threshold: ${entry.threshold || 'field threshold'}.`,
          actionHint:`No blind spray. ${entry.action || prof.sprayRule}`,
        }));
      }
    });

    return { risks, events };
  }

  function computeSprayDecisions(cycle) {
    const obs = observationsForCycle(cycle).filter(o => o.thresholdExceeded === true && daysBetween(o.date, today()) <= 7);
    const events = [];
    obs.forEach(o => {
      const already = activitiesForCycle(cycle, 'Spray').some(a => a.date >= o.date && (!o.pest || (a.note || '').toLowerCase().includes(o.pest.toLowerCase().split(' ')[0])));
      if(already) return;
      events.push(makeEvent({
        type:'SPRAY', severity:'HIGH', cycle:cycle.id, crop:cycle.crop, fields:o.fields || cycle.fields, date:today(),
        operation:'Spray', pest:o.pest || '', threshold:o.threshold || '',
        title:`Spray decision unlocked: ${o.pest || 'threshold crossed'}`,
        detail:`Field observation on ${fmtDateShort(o.date)} crossed threshold. Choose chemistry by IRAC/FRAC rotation and record dose/cost.`,
        actionHint:'Spray only affected fields/patches if possible. Log active ingredient for resistance memory.',
      }));
    });
    return events;
  }

  function computeWeed(cycle, stages, wx) {
    const window=profile(cycle.crop).weedWindow;
    if(!Array.isArray(window) || window.length !== 2) return [];
    const [start, end] = window;
    const dss = stages.daysSinceSow;
    if(dss === null || dss < start || dss > end) return [];
    const last = latestObs(cycle, o => o.kind === 'Weed Check');
    if(last && daysBetween(last.date, today()) <= 7) return [];
    const severity = Number(wx.rain7) > 8 ? 'MEDIUM' : 'INFO';
    return [makeEvent({
      type:'WEED', severity, cycle:cycle.id, crop:cycle.crop, fields:cycle.fields, date:today(),
      operation:'Weed Check', title:'Weed competition check',
      detail:`Crop-specific weed reference window, day ${dss}. ${Number(wx.rain7) > 8 ? 'Recent rainfall may warrant an additional field check.' : 'Inspect the crop and record weeds before choosing control.'}`,
      actionHint:'Prefer mechanical/spot control first; herbicide only at correct crop stage and weed size.',
    })];
  }

  function computeHarvest(cycle, stages, wx) {
    const events = [];
    const dth = stages.daysToHarvest;
    if(dth !== null && dth <= 14 && dth >= 0) {
      events.push(makeEvent({
        type:'HARVEST', severity:dth <= 5 ? 'HIGH' : 'MEDIUM', cycle:cycle.id, crop:cycle.crop, fields:cycle.fields, date:cycle.harvest,
        operation:'Harvest', title:`Harvest window in ${dth}d`,
        detail:`Plan labor, bags, transport and mandi timing. Record actual yield by field.`,
      }));
    }
    if(dth !== null && dth < 0) {
      events.push(makeEvent({
        type:'HARVEST', severity:'HIGH', cycle:cycle.id, crop:cycle.crop, fields:cycle.fields, date:today(),
        operation:'Harvest', title:`Harvest overdue by ${Math.abs(dth)}d`,
        detail:`Planned harvest was ${fmtDateShort(cycle.harvest)}. Check crop maturity and log actual harvest.`,
      }));
    }
    return { events, forecastDate:cycle.harvest || null, climateShift:0 };
  }

  function computeClimate(activeCycles, wx) {
    // Weather stays visible as a forecast in the Weather page. It does not
    // create crop actions without a crop-, stage- and region-matched rule.
    return [];
  }

  function parseChemical(note) {
    const n = String(note || '').toLowerCase();
    const names = ['imidacloprid','acetamiprid','thiamethoxam','chlorpyrifos','dimethoate','lambda-cyhalothrin','cypermethrin','emamectin','spinosad','chlorantraniliprole','spiromesifen','buprofezin','abamectin','indoxacarb','mancozeb','propiconazole','tebuconazole','carbendazim','hexaconazole','azoxystrobin','metalaxyl'];
    return names.find(x => n.includes(x)) || '';
  }

  function computeResistance() {
    const groupMap = {imidacloprid:'IRAC 4A',acetamiprid:'IRAC 4A',thiamethoxam:'IRAC 4A',chlorpyrifos:'IRAC 1B',dimethoate:'IRAC 1B','lambda-cyhalothrin':'IRAC 3A',cypermethrin:'IRAC 3A',emamectin:'IRAC 6',spinosad:'IRAC 5',chlorantraniliprole:'IRAC 28',spiromesifen:'IRAC 23',buprofezin:'IRAC 16',abamectin:'IRAC 6',indoxacarb:'IRAC 22A',mancozeb:'FRAC M3',propiconazole:'FRAC 3',tebuconazole:'FRAC 3',carbendazim:'FRAC 1',hexaconazole:'FRAC 3',azoxystrobin:'FRAC 11',metalaxyl:'FRAC 4'};
    const memory = {};
    const warnings = [];
    (S.activities || []).filter(a => a.type === 'Spray').forEach(a => {
      if(a.cropReferenceUnresolved) return;
      const chem = parseChemical(a.note);
      const group = groupMap[chem] || '';
      const fieldIds=typeof afmFieldIdsFor==='function'?afmFieldIdsFor(a):a.fieldIds||[];
      const cropId=typeof afmCropIdFor==='function'?afmCropIdFor(a):a.cropId||'';
      const crop=a.crop||'Unknown';
      fieldIds.forEach(fieldId => {
        const fieldRecord=(S.fields||[]).find(f=>String(f.id)===String(fieldId));
        const field=fieldRecord?.name||String(fieldId);
        const key = `${fieldId}__${cropId||`label:${crop}`}`;
        if(!memory[key]) memory[key] = { fieldId:String(fieldId), cropId:String(cropId||''), field, crop:canonicalCrop(crop), groups:{}, chemicals:[], sprayCount:0, lastSprayDate:'' };
        const rec = memory[key];
        rec.sprayCount++;
        if(chem && !rec.chemicals.includes(chem)) rec.chemicals.push(chem);
        if(group) rec.groups[group] = (rec.groups[group] || 0) + 1;
        if(!rec.lastSprayDate || a.date > rec.lastSprayDate) rec.lastSprayDate = a.date;
      });
    });
    Object.values(memory).forEach(rec => {
      Object.entries(rec.groups).forEach(([group, count]) => {
        if(count >= 3) warnings.push({ field:rec.field, crop:rec.crop, group, count, severity:'INFO', message:`The ledger records ${count} uses in ${group} on ${rec.field} (${rec.crop}). Confirm the product's current mode-of-action group and review crop- and region-specific resistance guidance before the next treatment.` });
      });
    });
    return { memory, warnings };
  }

  function computePhi(cycles) {
    const events = [];
    cycles.forEach(cycle => {
      if(!cycle.harvest || cycle.status === 'completed') return;
      const dth = daysBetween(today(), cycle.harvest);
      if(dth === null || dth > 45) return;
      activitiesForCycle(cycle, 'Spray').forEach(a => {
        const chem = parseChemical(a.note);
        const phi = Number(a.labelPhiDays ?? a.phiDays);
        if(!Number.isFinite(phi) || phi <= 0) return;
        const since = daysBetween(a.date, today());
        const remaining = phi - since;
        if(remaining > 0 && dth <= phi) {
          events.push(makeEvent({
            type:'PHI', severity:remaining > 7 ? 'HIGH' : 'MEDIUM', cycle:cycle.id, crop:cycle.crop, fields:cycle.fields, date:today(),
            title:`Recorded PHI: ${chem}`,
            detail:`${remaining}d remain from the PHI entered for this activity. Verify the exact product label, crop, formulation and harvest interval before acting.`,
          }));
        }
      });
    });
    return events;
  }

  function buildStageEvents(cycle, stages) {
    const events = [];
    (stages.stageTimeline || []).forEach(s => {
      const d = daysBetween(today(), s.startDate);
      if(d !== null && d >= 0 && d <= 5) {
        events.push(makeEvent({
          type:'STAGE', severity:'INFO', cycle:cycle.id, crop:cycle.crop, fields:cycle.fields, date:s.startDate,
          operation:'Stage Check', title:`${s.referenceOnly ? 'Reference stage window: ' : ''}${s.label} begins in ${d}d`,
          detail:s.referenceOnly ? `${s.fieldGuideReference?'Crop-guide planning estimate':'Reference calendar estimate'} from ${fmtDateShort(cycle.start)}. Confirm the crop stage in the field.` : `Biological timeline from actual sowing date ${fmtDateShort(cycle.start)}.`,
        }));
      }
    });
    return events;
  }

  function recomputeV2() {
    if(typeof S === 'undefined') return null;
    if(typeof window !== 'undefined' && typeof window.afmNormalizeSupportedCrops === 'function') window.afmNormalizeSupportedCrops();
    stateBox.eventIndex = {};
    const wx = weatherPack();
    const cycles = (S.cycles || []).filter(c => c.status !== 'completed' && isSupportedCrop(c.crop));
    const cycleComputations = cycles.map(cycle => {
      cycle.crop = canonicalCrop(cycle.crop);
      cycle.emoji = cycle.emoji || cropEmoji(cycle.crop);
      const stages = computeStages(cycle);
      const irrigation = computeIrrigation(cycle, stages, wx);
      const fertSchedule = computeFertilizer(cycle);
      const scouting = computeScouting(cycle, stages, wx);
      const sprayEvents = computeSprayDecisions(cycle);
      const weedEvents = computeWeed(cycle, stages, wx);
      const harvest = computeHarvest(cycle, stages, wx);
      const stageEvents = buildStageEvents(cycle, stages);
      const actual = {
        lastIrrigation:activitiesForCycle(cycle, 'Irrigation')[0]?.date || '',
        lastSpray:activitiesForCycle(cycle, 'Spray')[0]?.date || '',
        lastFertilizer:activitiesForCycle(cycle, 'Fertilizer')[0]?.date || '',
        lastObservation:observationsForCycle(cycle)[0] || null,
        observations:observationsForCycle(cycle).slice(0, 5),
      };
      return { cycle, stages, irrigation, fertSchedule, scouting, sprayEvents, weedEvents, harvest, stageEvents, actual };
    });

    const climateEvents = computeClimate(cycles, wx);
    const resistanceData = computeResistance();
    const resistanceEvents = resistanceData.warnings.slice(0, 3).map(w => makeEvent({ type:'RESISTANCE', severity:w.severity, crop:w.crop, fields:[w.field], date:today(), title:`Repeated recorded use: ${w.group}`, detail:w.message }));
    const phiEvents = computePhi(cycles);

    const timeline = [];
    cycleComputations.forEach(cc => {
      if(cc.irrigation?.event) timeline.push(cc.irrigation.event);
      cc.fertSchedule.forEach(f => { if(f.event) timeline.push(f.event); });
      timeline.push(...cc.scouting.events, ...cc.sprayEvents, ...cc.weedEvents, ...cc.harvest.events, ...cc.stageEvents);
    });
    timeline.push(...climateEvents, ...resistanceEvents, ...phiEvents);
    // Money: overdue collections, EMIs, missed promises and cash gaps from the Khata
    try { if(typeof khEngineEvents === 'function') khEngineEvents().forEach(seed => timeline.push(makeEvent(seed))); } catch(err) { console.warn('Khata events skipped', err); }

    const severityOrder = { HIGH:0, MEDIUM:1, INFO:2, OK:3 };
    timeline.sort((a, b) => {
      const at = a.dateSort <= today() ? 0 : 1;
      const bt = b.dateSort <= today() ? 0 : 1;
      if(at !== bt) return at - bt;
      if(a.dateSort !== b.dateSort) return a.dateSort.localeCompare(b.dateSort);
      return (severityOrder[a.severity] ?? 3) - (severityOrder[b.severity] ?? 3);
    });

    const multiCalendar = buildMultiCalendar(cycleComputations, climateEvents, phiEvents, resistanceEvents);
    stateBox.state = {
      timestamp:Date.now(),
      wx,
      activeCycleCount:cycles.length,
      cycleComputations,
      dailyTimeline:timeline,
      multiCalendar,
      climateAlerts:climateEvents,
      resistanceData,
      phiAlerts:phiEvents,
      urgentCount:timeline.filter(e => e.severity === 'HIGH' && !e.logged).length,
      fieldObservations:S.fieldObservations || [],
    };
    return stateBox.state;
  }

  function buildMultiCalendar(comps, climateEvents, phiEvents, resistanceEvents) {
    const cal = { stageCal:[], irrigationCal:[], fertilizerCal:[], sprayCal:[], scoutingCal:[], diseaseCal:[], climateCal:[], weedCal:[], harvestCal:[] };
    comps.forEach(cc => {
      const cycle = cc.cycle;
      (cc.stages.stageTimeline || []).filter(s => !s.isPast).forEach(s => cal.stageCal.push({ date:s.startDate, crop:cycle.crop, fields:cycle.fields, label:`${s.referenceOnly?'Reference stage · ':''}${cycle.crop}: ${s.label}`, detail:`${fmtDateShort(s.startDate)}${s.endDate?` to ${fmtDateShort(s.endDate)}`:' · open until the farmer records crop close'}${s.referenceOnly?' · verify against observed crop stage':''}`, eventKey:'' }));
      if(cc.irrigation) {
        let d = cc.irrigation.nextDate;
        for(let i = 0; i < 3; i++) {
          cal.irrigationCal.push({ date:d, crop:cycle.crop, fields:cycle.fields, label:`Irrigation ${i ? 'forecast' : 'next'}`, detail:`${cc.irrigation.interval}d interval`, eventKey:cc.irrigation.event?.key || '' });
          d = addDays(d, cc.irrigation.interval);
        }
      }
      cc.fertSchedule.forEach(f => cal.fertilizerCal.push({ date:f.targetDate, crop:cycle.crop, fields:cycle.fields, label:f.item, detail:f.urgency, eventKey:f.event?.key || '' }));
      cc.scouting.events.forEach(e => (e.type === 'DISEASE' ? cal.diseaseCal : cal.scoutingCal).push({ date:e.date, crop:e.crop, fields:e.fields, label:e.title, detail:e.threshold || e.detail, eventKey:e.key, logged:e.logged }));
      cc.sprayEvents.forEach(e => cal.sprayCal.push({ date:e.date, crop:e.crop, fields:e.fields, label:e.title, detail:e.actionHint, eventKey:e.key, logged:e.logged }));
      cc.weedEvents.forEach(e => cal.weedCal.push({ date:e.date, crop:e.crop, fields:e.fields, label:e.title, detail:e.detail, eventKey:e.key, logged:e.logged }));
      cc.harvest.events.forEach(e => cal.harvestCal.push({ date:e.date, crop:e.crop, fields:e.fields, label:e.title, detail:e.detail, eventKey:e.key, logged:e.logged }));
    });
    climateEvents.forEach(e => cal.climateCal.push({ date:e.date, crop:'', fields:[], label:e.title, detail:e.detail, eventKey:e.key, logged:e.logged }));
    phiEvents.forEach(e => cal.sprayCal.push({ date:e.date, crop:e.crop, fields:e.fields, label:e.title, detail:e.detail, eventKey:e.key, logged:e.logged }));
    resistanceEvents.forEach(e => cal.sprayCal.push({ date:e.date, crop:e.crop, fields:e.fields, label:e.title, detail:e.detail, eventKey:e.key, logged:e.logged }));
    Object.values(cal).forEach(list => list.sort((a, b) => (a.date || '').localeCompare(b.date || '')));
    return cal;
  }

  function getStateV2() {
    if(!stateBox.state) recomputeV2();
    return stateBox.state;
  }

  const SEV = {
    HIGH:{bg:'var(--rl)', border:'var(--rd)', text:'var(--rd)'},
    MEDIUM:{bg:'var(--al)', border:'#d4a017', text:'#856404'},
    INFO:{bg:'var(--bll)', border:'var(--bl)', text:'var(--bl)'},
  };

  function ensureEngineTabs() {
    const tabs = document.getElementById('engine-tabs');
    if(!tabs) return;
    if(!tabs.querySelector('[data-tab="fieldlog"]')) {
      const tab = document.createElement('div');
      tab.className = 'section-tab';
      tab.dataset.tab = 'fieldlog';
      tab.textContent = '✓ Field Log';
      tab.onclick = () => switchEngineTabV2('fieldlog');
      tabs.appendChild(tab);
    }
    const banner = document.getElementById('engine-status-banner');
    if(banner) banner.innerHTML = `Farm Intelligence for ${escHtml(FARM_KB.regionContext().label)}. Crop guidance and evidence are filtered by their stated region and validation status; field records and current local prices drive farm decisions.`;
  }

  function renderEngineDashStripV2() {
    const el = document.getElementById('engine-dash-strip');
    if(!el) return;
    const s = getStateV2();
    const items = s.dailyTimeline.filter(e => !e.logged).slice(0, 4);
    if(!items.length) {
      el.innerHTML = '<div  class="u-meta-block">No region-validated automatic field actions are available for these records yet. Review source-linked guidance and log field observations.</div>';
      return;
    }
    el.innerHTML = items.map(e => {
      const st = SEV[e.severity] || SEV.INFO;
      const meta = TYPE_META[e.type] || {icon:'•'};
      return `<div style="background:${st.bg};border-left:3px solid ${st.border};border-radius:8px;padding:8px 10px;margin-bottom:6px;cursor:pointer" onclick="showPage('engine')">
        <div style="font-size:12px;font-weight:700;color:${st.text}">${meta.icon} ${escHtml(e.title)}</div>
        <div style="font-size:12px;color:var(--g4);margin-top:2px;line-height:1.4">${escHtml(e.crop || 'Farm')}${e.fields.length ? ' · ' + escHtml(e.fields.join(', ')) : ''}</div>
      </div>`;
    }).join('');
  }

  function renderEnginePageV2() {
    ensureEngineTabs();
    const el = document.getElementById('engine-page-content');
    if(!el) return;
    const region=FARM_KB.regionContext();
    const banner=document.getElementById('engine-status-banner');
    if(banner) banner.textContent=`Farm Intelligence for ${region.label}. Crop guidance, calendars and thresholds display only within their stated source region and validation status.`;
    const s = getStateV2();
    const active = [...document.querySelectorAll('#engine-tabs .section-tab')].find(t => t.classList.contains('active'))?.dataset.tab || 'ops';
    if(active === 'ops') renderOps(el, s);
    else if(active === 'cycles') renderCyclesTab(el, s);
    else if(active === 'calendars') renderCalendars(el, s);
    else if(active === 'resistance') renderResistance(el, s);
    else if(active === 'fieldlog') renderFieldLog(el, s);
  }

  function activeOpsCycles(s) {
    const cropSet = new Set(opsCropFilter);
    const cycleSet = new Set(opsCycleFilter);
    return (s.cycleComputations || []).filter(cc => {
      const c = cc.cycle;
      if(cropSet.size && !cropSet.has(c.crop)) return false;
      if(cycleSet.size && !cycleSet.has(c.id)) return false;
      return true;
    });
  }

  function eventMatchesOpsFilter(e) {
    const cropSet = new Set(opsCropFilter);
    const cycleSet = new Set(opsCycleFilter);
    if(cycleSet.size) return !!e.cycle && cycleSet.has(e.cycle);
    if(cropSet.size) return !!e.crop && cropSet.has(e.crop);
    return true;
  }

  function filteredObservationCount() {
    const cropSet = new Set(opsCropFilter);
    const cycleSet = new Set(opsCycleFilter);
    return (S.fieldObservations || []).filter(o => {
      if(cycleSet.size) return !!o.cycleId && cycleSet.has(o.cycleId);
      if(cropSet.size) return !!o.crop && cropSet.has(canonicalCrop(o.crop));
      return true;
    }).length;
  }

  function renderOpsFilterBar(s, totalOpen, filteredOpen) {
    const crops = [...new Set((s.cycleComputations || []).map(cc => cc.cycle.crop).filter(Boolean))].sort();
    const cropSet = new Set(opsCropFilter);
    const cycleSet = new Set(opsCycleFilter);
    const cycleOptions = (s.cycleComputations || []).filter(cc => !cropSet.size || cropSet.has(cc.cycle.crop));
    const hasFilter = cropSet.size || cycleSet.size;
    const chipStyle = active => `border:1px solid ${active ? 'var(--gl)' : 'var(--g2)'};background:${active ? 'var(--gp)' : '#fff'};color:${active ? 'var(--gm)' : 'var(--g7)'};border-radius:18px;padding:6px 10px;font-size:12px;font-weight:800;font-family:var(--fn);cursor:pointer;white-space:nowrap`;
    return `<div style="background:#fff;border:1px solid var(--g2);border-radius:12px;margin:10px 12px 8px;padding:10px 11px">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;margin-bottom:8px">
        <div style="font-size:12px;font-weight:900;color:var(--g7)">Operations Filter</div>
        <div style="display:flex;gap:6px;align-items:center">
          <span style="font-size:12px;color:var(--g4);font-weight:800">${filteredOpen}/${totalOpen} open</span>
          ${hasFilter ? `<button onclick="ENGINE.clearOpsFilters()" style="border:none;background:var(--rl);color:var(--rd);border-radius:14px;padding:5px 9px;font-size:12px;font-weight:800;font-family:var(--fn);cursor:pointer">Clear</button>` : ''}
        </div>
      </div>
      <div style="font-size:12px;color:var(--g4);text-transform:uppercase;font-weight:900;margin-bottom:5px">Crops</div>
      <div style="display:flex;gap:6px;overflow-x:auto;padding-bottom:6px;scrollbar-width:none">
        <button onclick="ENGINE.clearOpsCropFilter()" style="${chipStyle(!cropSet.size)}">All Crops</button>
        ${crops.map(c => `<button onclick="ENGINE.toggleOpsCrop(${jsq(encodeURIComponent(c))})" style="${chipStyle(cropSet.has(c))}">${cropEmoji(c)} ${escHtml(c)}</button>`).join('')}
      </div>
      <div style="font-size:12px;color:var(--g4);text-transform:uppercase;font-weight:900;margin:3px 0 5px">Crop Cycles</div>
      <div style="display:flex;gap:6px;overflow-x:auto;padding-bottom:2px;scrollbar-width:none">
        <button onclick="ENGINE.clearOpsCycleFilter()" style="${chipStyle(!cycleSet.size)}">All Cycles</button>
        ${cycleOptions.map(cc => {
          const c = cc.cycle;
          const label = `${cropEmoji(c.crop)} ${c.crop} - ${(c.fields || []).join('+')}`;
          return `<button onclick="ENGINE.toggleOpsCycle(${jsq(encodeURIComponent(c.id))})" style="${chipStyle(cycleSet.has(c.id))}">${escHtml(label)}</button>`;
        }).join('')}
      </div>
    </div>`;
  }

  function renderOps(el, s) {
    const allPending = s.dailyTimeline.filter(e => !e.logged);
    const pending = allPending.filter(eventMatchesOpsFilter);
    const filterHtml = renderOpsFilterBar(s, allPending.length, pending.length);
    if(!allPending.length) {
      el.innerHTML = '<div style="padding:34px 16px;text-align:center;color:var(--g4)"><div style="font-size:34px">✓</div><div style="font-size:14px;margin-top:8px;font-weight:700">No open field actions</div><div style="font-size:12px;margin-top:4px">Use Field Log after scouting, irrigation, fertilizer and spray decisions.</div></div>';
      return;
    }
    if(!pending.length) {
      el.innerHTML = filterHtml + '<div style="padding:30px 16px;text-align:center;color:var(--g4)"><div style="font-size:28px">🔎</div><div style="font-size:14px;margin-top:8px;font-weight:800;color:var(--g7)">No operations match this filter</div><div style="font-size:12px;margin-top:4px">Tap another crop/cycle or Clear to show all engine actions.</div></div>';
      return;
    }
    const todayItems = pending.filter(e => e.dateSort <= today());
    const upcoming = pending.filter(e => e.dateSort > today());
    const urgentFiltered = pending.filter(e => e.severity === 'HIGH').length;
    const cycleCount = activeOpsCycles(s).length;
    let html = filterHtml + `<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:10px 12px">
      <div style="background:#fff;border:1px solid var(--g2);border-radius:9px;padding:8px;text-align:center"><div style="font-size:16px;font-weight:800;color:var(--rd)">${urgentFiltered}</div><div  class="u-meta">Urgent</div></div>
      <div style="background:#fff;border:1px solid var(--g2);border-radius:9px;padding:8px;text-align:center"><div style="font-size:16px;font-weight:800;color:var(--gm)">${cycleCount}</div><div  class="u-meta">Cycles</div></div>
      <div style="background:#fff;border:1px solid var(--g2);border-radius:9px;padding:8px;text-align:center"><div style="font-size:16px;font-weight:800;color:var(--bl)">${filteredObservationCount()}</div><div  class="u-meta">Field Logs</div></div>
    </div>`;
    if(todayItems.length) html += '<div style="font-size:12px;font-weight:800;color:var(--rd);text-transform:uppercase;padding:10px 16px 6px">Today / Overdue</div>' + todayItems.map(renderEventCard).join('');
    if(upcoming.length) html += '<div style="font-size:12px;font-weight:800;color:var(--g4);text-transform:uppercase;padding:10px 16px 6px">Upcoming</div>' + upcoming.slice(0, 20).map(renderEventCard).join('');
    el.innerHTML = html;
  }

  function renderEventCard(e) {
    const st = SEV[e.severity] || SEV.INFO;
    const meta = TYPE_META[e.type] || {icon:'•', label:e.type};
    return `<div style="background:${st.bg};border-left:3px solid ${st.border};border-radius:10px;padding:11px 12px;margin:0 12px 7px">
      <div style="display:flex;gap:8px;align-items:flex-start">
        <div  class="u-flex-1-min-0">
          <div style="font-size:12px;font-weight:800;color:${st.text}">${meta.icon} ${escHtml(e.title)}</div>
          <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:4px">
            ${e.crop ? `<span style="font-size:12px;background:var(--gp);color:var(--gm);border-radius:9px;padding:2px 7px">${escHtml(e.crop)}</span>` : ''}
            ${e.fields.length ? `<span  class="u-meta">${escHtml(e.fields.join(', '))}</span>` : ''}
            ${e.logged ? '<span style="font-size:12px;background:var(--gp);color:var(--gm);border-radius:9px;padding:2px 7px">logged</span>' : ''}
          </div>
          <div style="font-size:12px;color:var(--g7);margin-top:4px;line-height:1.5">${escHtml(e.detail)}</div>
          ${e.actionHint ? `<div style="font-size:12px;color:var(--g4);margin-top:4px;line-height:1.45">${escHtml(e.actionHint)}</div>` : ''}
          ${renderEventButtons(e)}
        </div>
        <div style="font-size:12px;color:var(--g4);font-weight:700;white-space:nowrap">${fmtDateShort(e.date)}</div>
      </div>
    </div>`;
  }

  function renderEventButtons(e) {
    if(e.logged) return '';
    if(e.type === 'FINANCE') return `<div style="display:flex;gap:6px;margin-top:8px"><button onclick="${e.pid ? `khOpenPartyPage(${jsq(e.pid)})` : 'khOpenForecast()'}" style="border:1px solid var(--bl);background:var(--bll);color:var(--bl);border-radius:8px;padding:6px 9px;font-size:12px;font-weight:800;font-family:var(--fn);cursor:pointer">${e.pid ? 'Open in Khata' : 'Open forecast'}</button></div>`;
    const quickLabel = e.type === 'IRRIGATION' ? '✓ Done' : (e.type === 'SCOUTING' || e.type === 'DISEASE' || e.type === 'WEED') ? '✓ Clear' : '';
    return `<div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap">
      ${quickLabel ? `<button onclick="ENGINE.quickTick(${jsq(e.key)})" style="border:1px solid var(--gl);background:var(--gp);color:var(--gm);border-radius:8px;padding:6px 9px;font-size:12px;font-weight:800;font-family:var(--fn);cursor:pointer">${quickLabel}</button>` : ''}
      <button onclick="ENGINE.openEventLog(${jsq(e.key)})" style="border:1px solid var(--bl);background:var(--bll);color:var(--bl);border-radius:8px;padding:6px 9px;font-size:12px;font-weight:800;font-family:var(--fn);cursor:pointer">Log Result</button>
    </div>`;
  }

  function renderCalendars(el, s) {
    const sections = [
      ['stageCal','Crop Stage Calendar','#388e3c'],
      ['irrigationCal','Irrigation Calendar','#1565c0'],
      ['fertilizerCal','Fertilizer Calendar','#2e7d32'],
      ['sprayCal','Spray / PHI / Resistance Calendar','#880e4f'],
      ['scoutingCal','Pest Scouting Calendar','#6a1b9a'],
      ['diseaseCal','Disease Risk Calendar','#8d6e63'],
      ['climateCal','Climate Risk Calendar','#1976d2'],
      ['weedCal','Weed Management Calendar','#5d4037'],
      ['harvestCal','Harvest Calendar','#1b5e20'],
    ];
    el.innerHTML = sections.map(([key, title, color]) => {
      const list = s.multiCalendar[key] || [];
      if(!list.length) {
        return `<div  class="u-mb-8">
          <div style="font-size:12px;font-weight:800;text-transform:uppercase;padding:12px 16px 6px;color:var(--g4)">${title}</div>
          <div style="background:#fff;border-left:3px solid ${color};border-radius:8px;padding:9px 12px;margin:0 12px 5px">
            <div style="font-size:12px;font-weight:700;color:var(--g4)">No active events</div>
            <div  class="u-meta-mt-2">This calendar will populate from crop cycles, field logs, weather, and ledger activity.</div>
          </div>
        </div>`;
      }
      return `<div  class="u-mb-8">
        <div style="font-size:12px;font-weight:800;text-transform:uppercase;padding:12px 16px 6px;color:var(--g4)">${title}</div>
        ${list.slice(0, 8).map(item => `<div style="background:#fff;border-left:3px solid ${color};border-radius:8px;padding:9px 12px;margin:0 12px 5px">
          <div  class="u-row-between">
            <div  class="u-flex-1-min-0">
              <div style="font-size:12px;font-weight:800;color:var(--g7)">${escHtml(item.label)}${item.logged ? ' <span style="font-size:12px;color:var(--gm)">logged</span>' : ''}</div>
              <div  class="u-meta-mt-2">${escHtml(item.detail || '')}</div>
              ${item.fields?.length ? `<div style="font-size:12px;color:var(--gl);margin-top:2px">${escHtml(item.fields.join(', '))}</div>` : ''}
            </div>
            <div style="font-size:12px;font-weight:800;color:${color};white-space:nowrap">${fmtDateShort(item.date)}</div>
          </div>
        </div>`).join('')}
      </div>`;
    }).join('') || '<div style="padding:32px;text-align:center;color:var(--g4)">No calendar events yet.</div>';
  }

  function renderCyclesTab(el, s) {
    if(!s.cycleComputations.length) {
      el.innerHTML = '<div style="padding:32px;text-align:center;color:var(--g4)">No supported active cycles. Add one of the nine supported crops.</div>';
      return;
    }
    el.innerHTML = s.cycleComputations.map(cc => {
      const c = cc.cycle, st = cc.stages, prof = profile(c.crop), obs = cc.actual.lastObservation;
      return `<div class="card" style="margin:0 12px 10px">
        <div style="display:flex;justify-content:space-between;gap:10px">
          <div><div style="font-size:15px;font-weight:800">${cropEmoji(c.crop)} ${escHtml(c.crop)}</div><div  class="u-meta">${escHtml(c.fields.join(', '))}</div></div>
          <div  class="u-text-right"><div style="font-size:12px;font-weight:800;color:var(--bl)">${escHtml(st.currentStage)}</div><div  class="u-meta">${st.referenceOnly?'Reference stage · verify in field<br>':''}Day ${st.daysSinceSow ?? '-'}</div></div>
        </div>
          ${Number.isFinite(st.stageProgress)?`<div style="height:6px;background:var(--g2);border-radius:4px;margin:9px 0 4px;overflow:hidden"><div style="height:100%;width:${st.stageProgress}%;background:var(--gl)"></div></div><div style="display:flex;justify-content:space-between;font-size:12px;color:var(--g4)"><span>${st.stageProgress}% complete${st.referenceOnly?' · reference estimate':''}</span><span>${st.daysToHarvest !== null ? st.daysToHarvest + 'd to harvest' : 'Harvest not set'}</span></div>`:`<div class="u-meta">Stage timing is a planning estimate; crop duration is not established. Confirm the phase in the field.</div>`}
        <div style="font-size:12px;color:var(--g7);line-height:1.5;margin-top:8px"><b>Crop focus:</b> ${escHtml(prof.focus)}<br><b>Rule:</b> ${escHtml(prof.sprayRule)}</div>
        <div style="font-size:12px;color:var(--g4);line-height:1.5;margin-top:5px">${prof.sensitivities.map(escHtml).join(' · ')}</div>
        <div style="font-size:12px;margin-top:8px;background:var(--g1);border-radius:8px;padding:7px 8px;color:var(--g7)">
          Actuals: Irr ${cc.actual.lastIrrigation ? fmtDateShort(cc.actual.lastIrrigation) : '-'} · Fert ${cc.actual.lastFertilizer ? fmtDateShort(cc.actual.lastFertilizer) : '-'} · Spray ${cc.actual.lastSpray ? fmtDateShort(cc.actual.lastSpray) : '-'}<br>
          Last field log: ${obs ? `${escHtml(obs.kind)} ${obs.pest ? '(' + escHtml(obs.pest) + ')' : ''} on ${fmtDateShort(obs.date)}` : 'none'}
        </div>
      </div>`;
    }).join('');
  }

  function renderResistance(el, s) {
    const recs = Object.values(s.resistanceData.memory || {});
    if(!recs.length) {
      el.innerHTML = '<div style="padding:32px;text-align:center;color:var(--g4)">No spray history yet. Log active ingredient after every spray.</div>';
      return;
    }
    const warnHtml = s.resistanceData.warnings.length ? '<div style="font-size:12px;font-weight:800;color:var(--rd);text-transform:uppercase;padding:12px 16px 6px">Warnings</div>' + s.resistanceData.warnings.map(w => `<div style="background:var(--rl);border-left:3px solid var(--rd);border-radius:8px;padding:10px 12px;margin:0 12px 6px"><div style="font-size:12px;font-weight:800;color:var(--rd)">${escHtml(w.group)} x${w.count}</div><div style="font-size:12px;color:var(--g7)">${escHtml(w.message)}</div></div>`).join('') : '';
    el.innerHTML = warnHtml + '<div style="font-size:12px;font-weight:800;color:var(--g4);text-transform:uppercase;padding:12px 16px 6px">Chemistry Memory</div>' + recs.map(r => `<div class="card-sm" style="margin:0 12px 6px"><div style="font-size:12px;font-weight:800">${escHtml(r.field)} · ${escHtml(r.crop)}</div><div  class="u-meta-mt-2">${r.sprayCount} sprays · Last ${r.lastSprayDate ? fmtDateShort(r.lastSprayDate) : '-'}</div><div style="font-size:12px;color:var(--g7);margin-top:4px">${escHtml(r.chemicals.join(', ') || 'No chemical parsed')}</div><div  class="u-meta-mt-2">${escHtml(Object.entries(r.groups).map(([g,c]) => `${g} x${c}`).join(', '))}</div></div>`).join('');
  }

  function renderFieldLog(el, s) {
    const logs = [...(S.fieldObservations || [])].sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 60);
    if(!logs.length) {
      el.innerHTML = '<div style="padding:32px;text-align:center;color:var(--g4)"><div style="font-size:32px">✓</div><div style="font-size:13px;margin-top:8px">No field results logged yet.<br>Use Log Result on engine actions after scouting or field work.</div></div>';
      return;
    }
    el.innerHTML = logs.map(o => `<div class="card-sm" style="margin:0 12px 6px;border-left:3px solid ${o.thresholdExceeded ? 'var(--rd)' : 'var(--gl)'}">
      <div  class="u-row-between">
        <div  class="u-flex-1-min-0">
          <div style="font-size:12px;font-weight:800">${escHtml(o.kind || 'Field Log')}${o.pest ? ' · ' + escHtml(o.pest) : ''}</div>
          <div  class="u-meta-mt-2">${escHtml(o.crop || '')}${o.fields?.length ? ' · ' + escHtml(o.fields.join(', ')) : ''}</div>
          ${o.note ? `<div style="font-size:12px;color:var(--g7);line-height:1.45;margin-top:4px">${escHtml(o.note)}</div>` : ''}
          <div style="font-size:12px;color:${o.thresholdExceeded ? 'var(--rd)' : 'var(--gm)'};font-weight:800;margin-top:3px">${o.thresholdExceeded ? 'Threshold exceeded' : 'Below threshold / checked'}</div>
        </div>
        <div style="text-align:right;flex-shrink:0"><div style="font-size:12px;color:var(--g4);font-weight:800">${fmtDateShort(o.date)}</div><button onclick="ENGINE.deleteObservation(${jsq(o.id)})" style="margin-top:4px;background:none;border:none;color:var(--rd);font-size:12px;cursor:pointer">Del</button></div>
      </div>
    </div>`).join('');
  }

  function switchEngineTabV2(tab) {
    ensureEngineTabs();
    document.querySelectorAll('#engine-tabs .section-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
    renderEnginePageV2();
  }

  function pruneOpsCycleFilter() {
    const cropSet = new Set(opsCropFilter);
    if(!cropSet.size) return;
    const s = getStateV2();
    const allowed = new Set((s.cycleComputations || []).filter(cc => cropSet.has(cc.cycle.crop)).map(cc => cc.cycle.id));
    opsCycleFilter = opsCycleFilter.filter(id => allowed.has(id));
  }

  function toggleOpsCrop(encodedCrop) {
    const crop = decodeURIComponent(encodedCrop || '');
    if(!crop) return;
    opsCropFilter = opsCropFilter.includes(crop)
      ? opsCropFilter.filter(c => c !== crop)
      : [...opsCropFilter, crop];
    pruneOpsCycleFilter();
    renderEnginePageV2();
  }

  function clearOpsCropFilter() {
    opsCropFilter = [];
    renderEnginePageV2();
  }

  function toggleOpsCycle(encodedId) {
    const id = decodeURIComponent(encodedId || '');
    if(!id) return;
    opsCycleFilter = opsCycleFilter.includes(id)
      ? opsCycleFilter.filter(x => x !== id)
      : [...opsCycleFilter, id];
    renderEnginePageV2();
  }

  function clearOpsCycleFilter() {
    opsCycleFilter = [];
    renderEnginePageV2();
  }

  function clearOpsFilters() {
    opsCropFilter = [];
    opsCycleFilter = [];
    renderEnginePageV2();
  }

  function resolveEvent(key) {
    return stateBox.eventIndex[key] || getStateV2().dailyTimeline.find(e => e.key === key) || null;
  }

  function openEventLog(key) {
    const e = resolveEvent(key);
    if(!e) { if(typeof toast === 'function') toast('Event no longer active'); return; }
    const defaultKind = e.operation || (e.type === 'IRRIGATION' ? 'Irrigation' : e.type === 'FERTILIZER' ? 'Fertilizer' : e.type === 'SPRAY' ? 'Spray' : e.type === 'WEED' ? 'Weed Check' : e.type === 'DISEASE' ? 'Disease Check' : 'Scouting');
    const kinds = ['Scouting','Disease Check','Weed Check','Irrigation','Fertilizer','Spray','Weather Action','Stage Check','Harvest'];
    document.getElementById('generic-modal-title').textContent = 'Log Field Result';
    document.getElementById('generic-modal-body').innerHTML = `
      <div style="background:var(--g1);border-radius:10px;padding:10px 12px;margin-bottom:10px">
        <div style="font-size:12px;font-weight:800;color:var(--g7)">${escHtml(e.title)}</div>
        <div style="font-size:12px;color:var(--g4);margin-top:3px;line-height:1.45">${escHtml(e.crop || 'Farm')} ${e.fields.length ? '· ' + escHtml(e.fields.join(', ')) : ''}</div>
      </div>
      <div class="frow">
        <div class="fg"><label class="fl">Date</label><input class="fi" type="date" id="eng-log-date" value="${today()}"></div>
        <div class="fg"><label class="fl">Result Type</label><select class="fsel" id="eng-log-kind">${kinds.map(k => `<option ${k === defaultKind ? 'selected' : ''}>${k}</option>`).join('')}</select></div>
      </div>
      <div class="fg"><label class="fl">Pest / Disease / Issue</label><input class="fi" id="eng-log-pest" value="${escHtml(e.pest || '')}" placeholder="optional"></div>
      <div class="frow">
        <div class="fg"><label class="fl">Count / Severity</label><input class="fi" id="eng-log-count" placeholder="e.g. 3/leaf, 5%, low"></div>
        <div class="fg"><label class="fl">Cost (Rs)</label><input class="fi" type="number" id="eng-log-cost" placeholder="0"></div>
      </div>
      <label style="display:flex;gap:8px;align-items:center;background:var(--bll);border-radius:9px;padding:9px 10px;color:var(--bl);font-size:12px;font-weight:800;margin-bottom:10px">
        <input type="checkbox" id="eng-log-threshold" style="width:18px;height:18px;accent-color:var(--bl)"> Threshold exceeded / action needed
      </label>
      <div class="fg"><label class="fl">Field Result / Notes</label><textarea class="fi" id="eng-log-note" rows="3" style="resize:none" placeholder="What did you see or do?">${escHtml(e.actionHint || '')}</textarea></div>
      <button class="btn-p mt8" onclick="ENGINE.saveEventLog(${jsq(key)})">✓ Save Result</button>
      <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
    document.getElementById('generic-modal').classList.remove('hidden');
  }

  function saveEventLog(key) {
    const e = resolveEvent(key);
    if(!e) return;
    const kind = document.getElementById('eng-log-kind')?.value || 'Scouting';
    const date = document.getElementById('eng-log-date')?.value || today();
    const pest = document.getElementById('eng-log-pest')?.value.trim() || e.pest || '';
    const count = document.getElementById('eng-log-count')?.value.trim() || '';
    const cost = parseFloat(document.getElementById('eng-log-cost')?.value) || 0;
    const thresholdExceeded = !!document.getElementById('eng-log-threshold')?.checked;
    const note = document.getElementById('eng-log-note')?.value.trim() || '';
    if(!S.fieldObservations) S.fieldObservations = [];
    const obs = { id:typeof uid === 'function' ? uid() : 'obs' + Date.now(), eventKey:key, kind, date, crop:e.crop, cropId:e.cropId||'', cycleId:e.cycle || '', fieldIds:e.fieldIds||[], fields:e.fields || [], pest, count, threshold:e.threshold || '', thresholdExceeded, note, source:'engine', ts:Date.now() };
    S.fieldObservations.unshift(obs);

    const createsActivity = ['Irrigation','Fertilizer','Spray','Weather Action','Harvest'].includes(kind);
    if(createsActivity) {
      const type = kind === 'Weather Action' ? 'Weather Action' : kind;
      const ownerPct = typeof arrangementOwnerPct === 'function' ? arrangementOwnerPct(e.cycle || '', e.fields || [], e.crop || '', date, e.fieldIds||[]) : 50;
      const act = {
        id:typeof uid === 'function' ? uid() : 'act' + Date.now(),
        engineEventKey:key,
        fieldObservationId:obs.id,
        type,
        fieldIds:e.fieldIds||[],
        fields:e.fields || [],
        crop:e.crop || '',
        cropId:e.cropId||'',
        cycleId:e.cycle || '',
        amount:cost,
        unit:type === 'Harvest' ? 'Maund' : 'money',
        date,
        note:[e.title, pest, count, note].filter(Boolean).join(' - '),
        ownerPct,
        partnerPct:100 - ownerPct,
        laborPartnerOnly:false, laborOwnerOnly:false,
        paidBy:'owner',
        weatherTrigger:e.type === 'CLIMATE' ? e.title : '',
        weatherActionType:kind,
        weatherConditions:(typeof getCurrentWeatherSnapshot === 'function' ? getCurrentWeatherSnapshot() : ''),
        weatherOutcome:note,
      };
      if(typeof syncCycleFromActivity === 'function') syncCycleFromActivity(act);
      S.activities.unshift(act);
    }
    if(typeof save === 'function') save();
    if(typeof closeGenericModal === 'function') closeGenericModal();
    recomputeV2();
    renderEngineDashStripV2();
    renderEnginePageV2();
    if(typeof renderDash === 'function') renderDash();
    if(typeof toast === 'function') toast('✓ Field result logged');
  }

  function quickTick(key) {
    const e = resolveEvent(key);
    if(!e) return;
    if(e.type === 'FERTILIZER' || e.type === 'SPRAY' || e.type === 'PHI') {
      openEventLog(key);
      return;
    }
    if(!S.fieldObservations) S.fieldObservations = [];
    const kind = e.type === 'IRRIGATION' ? 'Irrigation' : e.type === 'WEED' ? 'Weed Check' : e.type === 'DISEASE' ? 'Disease Check' : e.type === 'STAGE' ? 'Stage Check' : 'Scouting';
    const obs = { id:typeof uid === 'function' ? uid() : 'obs' + Date.now(), eventKey:key, kind, date:today(), crop:e.crop, cropId:e.cropId||'', cycleId:e.cycle || '', fieldIds:e.fieldIds||[], fields:e.fields || [], pest:e.pest || '', count:'clear', threshold:e.threshold || '', thresholdExceeded:false, note:'Ticked clear/done from Farm Intelligence.', source:'engine', ts:Date.now() };
    S.fieldObservations.unshift(obs);
    if(kind === 'Irrigation') {
      const date = today();
      const ownerPct = typeof arrangementOwnerPct === 'function' ? arrangementOwnerPct(e.cycle || '', e.fields || [], e.crop || '', date, e.fieldIds||[]) : 50;
      const act = { id:typeof uid === 'function' ? uid() : 'act' + Date.now(), engineEventKey:key, fieldObservationId:obs.id, type:'Irrigation', fieldIds:e.fieldIds||[], fields:e.fields || [], crop:e.crop || '', cropId:e.cropId||'', cycleId:e.cycle || '', amount:0, unit:'money', isMoney:true, date, note:e.title + ' - ticked done from Farm Intelligence', ownerPct, partnerPct:100 - ownerPct, laborPartnerOnly:false, laborOwnerOnly:false, paidBy:'owner' };
      if(typeof syncCycleFromActivity === 'function') syncCycleFromActivity(act);
      S.activities.unshift(act);
    }
    if(typeof save === 'function') save();
    recomputeV2();
    renderEngineDashStripV2();
    renderEnginePageV2();
    if(typeof renderDash === 'function') renderDash();
    if(typeof toast === 'function') toast('✓ Logged');
  }

  function deleteObservation(id) {
    if(!confirm('Delete this field log?')) return;
    S.fieldObservations = (S.fieldObservations || []).filter(o => o.id !== id);
    if(typeof save === 'function') save();
    recomputeV2();
    renderEnginePageV2();
    if(typeof toast === 'function') toast('Field log deleted');
  }

  function onWeatherUpdateV2() {
    recomputeV2();
    renderEngineDashStripV2();
    if(document.getElementById('page-engine')?.classList.contains('active')) renderEnginePageV2();
  }

  Object.assign(ENGINE, {
    recompute:recomputeV2,
    getState:getStateV2,
    onWeatherUpdate:onWeatherUpdateV2,
    renderEngineDashStrip:renderEngineDashStripV2,
    renderEnginePage:renderEnginePageV2,
    switchEngineTab:switchEngineTabV2,
    toggleOpsCrop,
    clearOpsCropFilter,
    toggleOpsCycle,
    clearOpsCycleFilter,
    clearOpsFilters,
    openEventLog,
    saveEventLog,
    quickTick,
    deleteObservation,
  });
})();
