/* Villicus Farm Knowledge adapter.
   Runtime data is generated from knowledge/crop-intelligence-database/villicus-crop-knowledge.json.
   This is the one crop/enterprise catalog used by the advisor, calendar, tracker and planners. */
(function (global) {
  'use strict';
  const DATA_CACHE_KEY = 'villicus_knowledge_cache_v1';
  const DATA_UPDATE_URL = 'https://raw.githubusercontent.com/adilfaqeer313/adil-farm-manager/main/knowledge/crop-intelligence-database/villicus-crop-knowledge.json';
  const OPERATION_UPDATE_URL = 'https://raw.githubusercontent.com/adilfaqeer313/adil-farm-manager/main/knowledge/crop-intelligence-database/crop-operation-library.json';
  const updateState = {origin:'packaged',lastChecked:'',lastUpdated:'',error:'',cacheSaved:false};

  function createKnowledgeApi(DATA) {
  if (!DATA || !Array.isArray(DATA.crops)) throw new Error('Villicus knowledge data is missing. Run npm run build.');

  const DISPLAY_NAMES = { mungbean: 'Mung Bean', eggplant: 'Brinjal', muskmelon: 'Melon' };
  const EMOJI = {
    wheat:'🌾', rice:'🍚', mungbean:'🫘', maize:'🌽', cotton:'🪴', canola:'🌼', mustard:'🌼', linseed:'🌱', sunflower:'🌻',
    onion:'🧅', cabbage:'🥬', cauliflower:'🥦', carrot:'🥕', beetroot:'🫜', lettuce:'🥗', 'chilli-pepper':'🌶️', turmeric:'🟡',
    eggplant:'🍆', cucumber:'🥒', muskmelon:'🍈', 'bitter-gourd':'🥒', pumpkin:'🎃', tomato:'🍅', mango:'🥭', citrus:'🍊',
    garlic:'🧄', sugarcane:'🎋', chickpea:'🫘', potato:'🥔', lucerne:'🌿', blackgram:'🫘', sesame:'🌱', sorghum:'🌾',
    'oilseed-unspecified':'🌼'
  };
  const CROP_BY_ID = new Map(DATA.crops.map(c => [String(c.id), c]));
  const REGION_BY_ID = new Map((DATA.regions || []).map(r => [r.id, r]));
  const GUIDE_BY_CROP = new Map();
  const GUIDE_BY_DOMAIN = new Map();
  (DATA.guides || []).forEach(g => {
    const map = g.scope_type === 'production_domain' ? GUIDE_BY_DOMAIN : GUIDE_BY_CROP;
    const key = g.scope_type === 'production_domain' ? g.domain_id : g.crop_id;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(g);
  });
  const FIELD_GUIDE_BY_CROP = new Map();
  const FIELD_GUIDE_BY_DOMAIN = new Map();
  (DATA.fieldGuides || []).forEach(g => {
    const map = g.scope === 'production_domain' ? FIELD_GUIDE_BY_DOMAIN : FIELD_GUIDE_BY_CROP;
    const key = g.scope === 'production_domain' ? g.domain_id : g.crop_id;
    if (key) map.set(String(key), g);
  });
  const SOURCES = new Map();
  (DATA.externalSources || []).forEach(s => SOURCES.set(s.id, Object.assign({kind:'web'}, s)));
  (DATA.sourceDocuments || []).forEach(s => SOURCES.set(s.source_id, Object.assign({kind:'local'}, s)));
  (DATA.localSources || []).forEach(s => SOURCES.set(s.source_id, Object.assign({kind:'local'}, s)));

  const NORMALIZE = v => String(v == null ? '' : v).normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
  const CROP_INDEX = new Map();
  DATA.crops.forEach(c => {
    const name = DISPLAY_NAMES[c.id] || c.name;
    [c.id, `crop-${c.id}`, c.name, name, ...(c.aliases || []), ...((c.calendar_template && c.calendar_template.aliases) || [])]
      .forEach(alias => { const key = NORMALIZE(alias); if (key && !CROP_INDEX.has(key)) CROP_INDEX.set(key, c.id); });
  });
  [
    ['Mung','mungbean'], ['Moong','mungbean'], ['Mung Bean','mungbean'], ['Corn','maize'], ['Makai','maize'],
    ['Rapeseed','canola'], ['Flax','linseed'], ['AlsI','linseed'], ['Mirch','chilli-pepper'], ['Chili','chilli-pepper'],
    ['Kharbooza','muskmelon'], ['Baingan','eggplant'], ['Karela','bitter-gourd'], ['Chukandar','beetroot']
  ].forEach(([alias,id]) => { const key=NORMALIZE(alias); if(!CROP_INDEX.has(key)) CROP_INDEX.set(key,id); });

  const CROP_DISPLAY = {};
  const RAW_CROPS = {};
  DATA.crops.forEach(c => {
    const name = DISPLAY_NAMES[c.id] || c.name;
    const tpl = c.calendar_template || {};
    CROP_DISPLAY[c.id] = name;
    RAW_CROPS[c.id] = c;
    const engineStages = Array.isArray(tpl.engine_stages) ? tpl.engine_stages : [];
    const stages = Array.isArray(tpl.stages) ? tpl.stages : [];
    CROP_DISPLAY[c.id] = name;
  });

  const CROP_LIST = DATA.crops.map(c => {
    const tpl = c.calendar_template || {};
    return {
      id: `crop-${c.id}`, knowledgeId: c.id, name: DISPLAY_NAMES[c.id] || c.name,
      emoji: EMOJI[c.id] || '🌱', season: tpl.season || '',
      days: tpl.duration && tpl.duration.min !== null && tpl.duration.min !== '' && tpl.duration.max !== null && tpl.duration.max !== '' && Number.isFinite(Number(tpl.duration.min)) && Number.isFinite(Number(tpl.duration.max))
        ? Math.round((Number(tpl.duration.min) + Number(tpl.duration.max)) / 2) : null,
      scientific: c.scientific || '', type: c.type || '', aliases: c.aliases || [], coverage: c.coverage || '',
    };
  });
  const CROPS = {};
  DATA.crops.forEach(c => {
    const name = DISPLAY_NAMES[c.id] || c.name;
    const tpl = c.calendar_template || {};
    CROPS[name] = {
      id: c.id, knowledgeId: c.id, name, emoji: EMOJI[c.id] || '🌱', season: tpl.season || 'Season not classified',
      sources: tpl.source_codes || c.sources || [], sourceIds: tpl.source_ids || c.sources || [], match: [c.name, ...(c.aliases || [])],
      anchor: tpl.anchor || 'sowing', sowing: tpl.sowing || {}, soilNote: tpl.soil_note || '',
      varietyTable: tpl.variety_table || [], varietyNote: tpl.variety_note || '', npk: tpl.npk || null,
      npkDefault: tpl.npk_default || null, fertNote: tpl.fert_note || '', duration: tpl.duration || null,
      stages: tpl.stages || [], engineStages: tpl.engine_stages || [], tasks: tpl.tasks || [], directTasks: tpl.direct_seeded_tasks || [],
      irrigationProfiles: tpl.irrigation_profiles || [], harvest: tpl.harvest || {},
      noGo: tpl.no_go || [], stopWater: tpl.stop_water || '', calendarTemplate: tpl,
      databaseCrop: c, emojiOnly: EMOJI[c.id] || '🌱'
    };
  });

  const SOIL = { loamy:'Good loamy soil', clay:'Clay soil', unknown:'Soil texture not tested' };
  const MONTH_FOCUS = Object.fromEntries(Array.from({length:12}, (_,i) => [i+1, 'Review actual crop stages, field observations, locally valid guidance and current input/output prices.']));
  const EMPTY_LOCAL_RULES = [];
  const cropId = value => { const key=NORMALIZE(value); return CROP_INDEX.get(key) || ''; };
  const canonical = value => { const id=cropId(value); return id ? (DISPLAY_NAMES[id] || (CROP_BY_ID.get(id) || {}).name || '') : String(value == null ? '' : value).trim(); };
  const crop = value => { const id=cropId(value); return id ? CROP_BY_ID.get(id) || null : null; };
  const get = value => { const key=canonical(value); return CROPS[key] ? Object.assign({}, CROPS[key]) : null; };
  const operationTemplate = value => {
    const id=cropId(value), record=(DATA.operationLibrary?.crops || {})[id];
    return record ? JSON.parse(JSON.stringify(record)) : null;
  };
  const fieldGuide = value => {
    const id = cropId(value);
    return id ? FIELD_GUIDE_BY_CROP.get(id) || null : null;
  };
  const fieldGuideForDomain = value => FIELD_GUIDE_BY_DOMAIN.get(String(value || '')) || null;
  function cycleAnchor(value) {
    const id=cropId(value), record=CROP_BY_ID.get(id), guide=fieldGuide(value);
    const templateAnchor=String(record?.calendar_template?.anchor||'').toLowerCase();
    const key=guide?.cycle_anchor || (templateAnchor.includes('transplant')?'transplant':templateAnchor.includes('plant')?'planting':'sowing');
    const labels={sowing:'Sowing date',nursery_sowing:'Nursery sowing date',transplant:'Transplant date',planting:'Planting date',orchard_season:'Orchard season start'};
    return {key,label:labels[key]||'Crop cycle start date',dayOffset:Number(guide?.cycle_day_offset)||0};
  }

  // Variety maturity and establishment method shift a crop's reference calendar. The model lives in the field guide (timing_model).
  // A crop's timing model may define sowing-window profiles (cotton: early, main, late). The profile comes from the cycle's
  // own choice, else from its sowing date. Rice has no profiles, so its timing is unchanged.
  function cycleProfileOf(cycle) {
    const id=cropId((cycle&&(cycle.cropId||cycle.crop))||''),guide=id?fieldGuide(id):null,list=(guide&&guide.timing_model&&guide.timing_model.profiles)||[];
    if(!list.length||!cycle)return null;
    const chosen=list.find(profile=>profile.id===cycle.profile);
    if(chosen)return chosen;
    const md=String(cycle.start||'').slice(5,10);
    if(!/^\d{2}-\d{2}$/.test(md))return null;
    return list.find(profile=>inWindow(md,profile.sowing_from,profile.sowing_to))||null;
  }
  function cycleTiming(cycle) {
    const none={method:'default',maturity:null,shift:0,offset:0,fromDay:Infinity,active:false,profile:'',profileLabel:'',shifts:[]};
    const id=cropId((cycle&&(cycle.cropId||cycle.crop))||''),guide=id?fieldGuide(id):null,model=guide&&guide.timing_model;
    if(!model||!cycle)return none;
    const table=(CROP_BY_ID.get(id)?.calendar_template?.variety_table)||[],variety=table.find(row=>row.name===cycle.variety);
    const range=variety&&String(variety.daysToRipen||'').match(/(\d+)\D+(\d+)/);
    const maturity=variety?(Number(variety.official_table&&variety.official_table.daysToRipen)||(range?(Number(range[1])+Number(range[2]))/2:null)):null;
    const shift=maturity?Math.max(Number(model.min_shift_days),Math.min(Number(model.max_shift_days),Math.round(maturity-Number(model.reference_maturity_days)))):0;
    const direct=!!(model.direct_seeded&&cycle.establishment==='direct'),nursery=!!(model.nursery_transplant&&cycle.establishment==='nursery');
    const profile=cycleProfileOf(cycle);
    return {method:direct?'direct':nursery?'nursery':'default',maturity,shift,offset:direct?Number(model.direct_seeded.offset_days)||0:nursery?Number(model.nursery_transplant.offset_days)||0:0,fromDay:Number(model.shift_from_day),active:true,profile:profile?profile.id:'',profileLabel:profile?profile.label:'',shifts:profile&&Array.isArray(profile.stage_shifts)?profile.stage_shifts:[]};
  }
  function timedDay(timing,day) {
    let value=Number(day);
    if(!timing||!timing.active||!Number.isFinite(value))return value;
    if(value>=timing.fromDay)value+=timing.shift;
    if(value>0)value+=timing.offset;
    if(timing.shifts&&timing.shifts.length){const original=Number(day);timing.shifts.forEach(step=>{if(original>=Number(step.from_day))value+=Number(step.days)||0;});}
    return value;
  }
  function cycleTasks(cycle,kb) {
    const timing=cycleTiming(cycle),base=(kb&&kb.tasks)||[];
    if(!timing.active)return base;
    const kept=timing.method==='direct'?base.filter(task=>!task.transplant_only&&(Number(task.from)>=timing.fromDay||task.direct_ok)):timing.method==='nursery'?base.filter(task=>!task.direct_only):base,own=timing.method==='direct'?(kb.directTasks||kb.direct_seeded_tasks||[]):timing.method==='nursery'?(kb.nurseryTasks||kb.nursery_transplant_tasks||[]):[];
    return own.concat(kept.map(task=>Object.assign({},task,{from:timedDay(timing,task.from),to:timedDay(timing,task.to)})));
  }
  // True when a cycle's variety, establishment method or sowing-window profile changes a date or the task list.
  function hasTimingChange(timing) {
    return !!(timing.shift||timing.offset||(timing.shifts&&timing.shifts.length)||timing.method!=='default');
  }
  function timedEngineStages(cycle,stages) {
    const timing=cycleTiming(cycle),list=Array.isArray(stages)?stages:[];
    if(!timing.active||!hasTimingChange(timing))return list;
    const id=cropId((cycle&&(cycle.cropId||cycle.crop))||''),model=(fieldGuide(id)||{}).timing_model||{},direct=timing.method==='direct';
    const drop=direct?((model.direct_seeded&&model.direct_seeded.engine_drop)||[]):[],rename=direct?((model.direct_seeded&&model.direct_seeded.engine_rename)||{}):{};
    return list.filter(stage=>!drop.includes(stage.label)).map(stage=>Object.assign({},stage,{label:rename[stage.label]||stage.label,start:timedDay(timing,stage.start),end:stage.end!==null&&stage.end!==''&&Number.isFinite(Number(stage.end))?timedDay(timing,stage.end):stage.end}));
  }
  function timedGuide(cycle,guide) {
    const timing=cycleTiming(cycle);
    if(!timing.active||!hasTimingChange(timing)||!guide||!Array.isArray(guide.stages))return guide;
    return Object.assign({},guide,{stages:guide.stages.map(stage=>Object.assign({},stage,{start_day:timedDay(timing,stage.start_day)}))});
  }
  function timedSchedule(cycle,schedule) {
    const timing=cycleTiming(cycle);
    if(!timing.active||!hasTimingChange(timing)||!schedule)return schedule;
    const out=Object.assign({},schedule);
    out.tasks=cycleTasks(cycle,schedule);
    if(Array.isArray(schedule.engineStages))out.engineStages=timedEngineStages(cycle,schedule.engineStages);
    if(Array.isArray(schedule.engine_stages))out.engine_stages=timedEngineStages(cycle,schedule.engine_stages);
    if(Array.isArray(schedule.stages))out.stages=schedule.stages.map(stage=>Object.assign({},stage,{from:timedDay(timing,stage.from),to:timedDay(timing,stage.to)}));
    if(schedule.duration&&Number.isFinite(Number(schedule.duration.min))){
      const from=timing.maturity?timing.maturity+timing.offset:timedDay(timing,schedule.duration.min),to=timing.maturity?from+10:timedDay(timing,schedule.duration.max);
      out.duration=Object.assign({},schedule.duration,{min:from,max:to});
    }
    return out;
  }

  function cycleOptions(value) {
    const id=cropId(value),guide=id?fieldGuide(id):null,model=guide&&guide.timing_model;
    if(!model)return null;
    return {varieties:((CROP_BY_ID.get(id)?.calendar_template?.variety_table)||[]).map(row=>row.name),direct:!!model.direct_seeded,nursery:!!model.nursery_transplant,varietyShifts:!!model.reference_maturity_days,profiles:(model.profiles||[]).map(profile=>({id:profile.id,label:profile.label,short:profile.short||profile.label,from:profile.sowing_from,to:profile.sowing_to}))};
  }

  function settings() { try { return global.FARM_SETTINGS ? global.FARM_SETTINGS.get() : {}; } catch (_) { return {}; } }
  function regionContext(input) {
    const s = input || settings();
    const selected=String(s.knowledgeRegionId||'');
    const selectedRecord=REGION_BY_ID.get(selected);
    if(selectedRecord) return {id:selectedRecord.id,label:selectedRecord.name||selectedRecord.id,southPunjab:selectedRecord.id.startsWith('PK-PB-SP'),country:selectedRecord.country||'',status:selectedRecord.status||'reference_only',operationalAdvice:!!selectedRecord.operational_advice};
    if ((s.agronomyRegion || 'south-punjab') !== 'other') return {id:'PK-PB-SP', label:'South Punjab, Pakistan', southPunjab:true, country:'Pakistan'};
    const country = String(s.marketCountry || 'Other');
    const area = String(s.marketRegion || s.locationName || '').toLowerCase();
    if (country === 'Pakistan') {
      if (/south\s*punjab|taunsa|dera ghazi khan|d\.?\s*g\.?\s*khan|multan|rajanpur|layyah|bahawalpur/.test(area)) return {id:'PK-PB-SP',label:s.marketRegion || 'South Punjab, Pakistan',southPunjab:true,country};
      return {id:'PK',label:area || 'Pakistan',southPunjab:false,country};
    }
    if (country === 'India') return {id:/punjab/.test(area) ? 'IN-PB' : 'IN',label:area || country,southPunjab:false,country};
    const codes = {'United States':'US',Canada:'CA',Australia:'AU','United Arab Emirates':'AE','United Kingdom':'GB'};
    return {id:codes[country] || 'global',label:area || country,southPunjab:false,country};
  }
  function regionMatches(recordRegion, context) {
    const selected = typeof context === 'string' ? context : (context && context.id) || regionContext().id;
    if (!recordRegion || recordRegion === 'global') return true;
    if (recordRegion === selected) return true;
    let parent=REGION_BY_ID.get(selected)?.parent||'';
    while(parent) {
      if(parent===recordRegion) return true;
      parent=REGION_BY_ID.get(parent)?.parent||'';
    }
    return false;
  }
  function regionsRelated(firstId, secondId) {
    if (!firstId || !secondId) return false;
    if (firstId === secondId || firstId === 'global' || secondId === 'global') return true;
    const walksUp = id => {
      const chain = [];
      let current = REGION_BY_ID.get(id)?.parent || '';
      while (current) { chain.push(current); current = REGION_BY_ID.get(current)?.parent || ''; }
      return chain;
    };
    return walksUp(firstId).includes(secondId) || walksUp(secondId).includes(firstId);
  }
  function momentRegionEvidence(moment, context) {
    const ids = (moment.region_ids || []).filter(id => id && id !== '*');
    if (!ids.length) return { regionFit: 'global', regionEvidenceLabel: 'Broad or global reference; confirm local fit.' };
    const selected = typeof context === 'string' ? context : context?.id || regionContext().id;
    const names = ids.map(id => REGION_BY_ID.get(id)?.name || id);
    if (ids.some(id => regionsRelated(id, selected))) {
      return { regionFit: 'regional', regionEvidenceLabel: `Evidence from ${names.join(', ')}` };
    }
    const countryName = value => ({PK:'Pakistan',IN:'India',US:'United States',CA:'Canada',AU:'Australia',GB:'United Kingdom',AE:'United Arab Emirates',BD:'Bangladesh',LK:'Sri Lanka'})[String(value||'').toUpperCase()] || String(value||'');
    const countryFor = id => countryName(REGION_BY_ID.get(id)?.country || String(id).match(/^([A-Z]{2})(?:-|$)/)?.[1] || '');
    const selectedCountry = countryFor(selected) || countryName(typeof context === 'object' ? context?.country : '');
    const sourceCountries = ids.map(countryFor).filter(Boolean);
    if (selectedCountry && sourceCountries.includes(selectedCountry)) {
      return { regionFit: 'same-country', regionEvidenceLabel: `Other region in the same country: ${names.join(', ')}` };
    }
    return { regionFit: 'international', regionEvidenceLabel: `International comparison: ${names.join(', ')}` };
  }
  function scheduleFor(value, context) {
    const c = crop(value), tpl = c && c.calendar_template;
    if (!tpl) return null;
    const ctx = context || regionContext();
    // A calendar belongs to the selected region only when its declared region matches
    // that region or one of its parents. South Punjab is the default, not a global gate.
    const local = !!regionMatches(tpl.region, ctx);
    return Object.assign({}, tpl, {locallyApplicable:local, displayOnly:!local});
  }
  function guidesForCrop(value) { const c=crop(value); return c ? (GUIDE_BY_CROP.get(c.id) || []).slice() : []; }
  function guidesForDomain(value) { return (GUIDE_BY_DOMAIN.get(String(value)) || []).slice(); }
  function chooseGuide(list, context) {
    if (!list || !list.length) return null;
    const ctx=context || regionContext();
    return list.slice().sort((a,b) => Number(regionMatches(b.region,ctx))-Number(regionMatches(a.region,ctx)))[0];
  }
  function guideForCrop(value, context) { return chooseGuide(guidesForCrop(value),context); }
  function guideForDomain(value, context) { return chooseGuide(guidesForDomain(value),context); }
  function getSources(ids) { return (ids || []).map(id => SOURCES.get(id)).filter(Boolean); }
  function getPlaybooks(context) {
    const ctx=context || {};
    const id=ctx.cropId || cropId(ctx.crop);
    const domain=ctx.domainId || '';
    return (DATA.playbooks || []).filter(p => {
      const direct = (p.crop_ids || []).includes(id) || (p.domain_ids || []).includes(domain);
      const generic = p.scope === 'cross_crop' || p.scope === 'all_crops' || (!(p.crop_ids || []).length && !(p.domain_ids || []).length);
      return (direct || generic) && regionMatches(p.region, ctx.region || regionContext());
    });
  }
  function getThresholds(value) {
    const id = typeof value === 'object' ? value.cropId || cropId(value.crop) : cropId(value);
    return (DATA.thresholds || []).filter(t => t.crop_id === id);
  }
  function getClimateProfiles(value, context) {
    const id = typeof value === 'object' ? value.cropId || cropId(value.crop) : cropId(value);
    const region = context || regionContext();
    return (DATA.climateProfiles || []).filter(profile => profile.crop_id === id && regionMatches(profile.region_id, region));
  }
  function getPractices(context) {
    const ctx=context || {}, id=ctx.cropId || cropId(ctx.crop), profile=ctx.soil || {};
    return (DATA.practiceCards || []).filter(p => {
      const cropFit = p.crop === '*' || p.crop === id;
      const regionFit = regionMatches(p.region, ctx.region || regionContext());
      const textureSelectors=[profile.texture,profile.textureClassId,profile.textureGroup,profile.textureGroup==='loamy'?'loamy':profile.textureGroup==='clayey'?'clay':profile.textureGroup==='sandy'?'sandy':''].filter(Boolean);
      const textureFit = !profile.texture || !(p.textures || []).length || (p.textures||[]).some(value=>textureSelectors.includes(value)) || p.textures.includes('unknown');
      const constraints = new Set(profile.constraints || []);
      const constraintFit = !constraints.size || !(p.constraints || []).length || p.constraints.some(x => constraints.has(x) || x === 'unknown');
      return cropFit && regionFit && textureFit && constraintFit;
    });
  }
  function localToday() { const d=new Date(); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); }
  function getEntries(context, today) {
    const ctx=context || {}, id=ctx.cropId || cropId(ctx.crop), date=today || localToday();
    return (DATA.entries || []).filter(e => e.status === 'active' && e.valid_from && e.valid_until && e.valid_from <= date && e.valid_until >= date
      && (!e.crop || e.crop === id) && regionMatches(e.region, ctx.region || regionContext()));
  }
  function getPriceKey(id) { return (DATA.priceKeys || []).find(x => x.id === id) || null; }
  function getCalendarRules() { return (DATA.calendarRules || []).slice(); }
  function getPriceKeys(guide) { return ((guide && guide.market_price_keys) || []).map(getPriceKey).filter(Boolean); }
  function sourceFor(id) { return SOURCES.get(id) || null; }
  const SOIL_TAXONOMY=DATA.soilTaxonomy||{};
  const SOIL_TEXTURES=new Map((SOIL_TAXONOMY.texture_classes||[]).map(x=>[String(x.id),x]));
  const SOIL_SALINITY=new Map((SOIL_TAXONOMY.salinity_classes||[]).map(x=>[String(x.id),x]));
  const SOIL_SODICITY=new Map((SOIL_TAXONOMY.sodicity_classes||[]).map(x=>[String(x.id),x]));
  const TEXTURE_ALIASES={loamy:'loam','good loamy':'loam',loam:'loam','silty loam':'silt_loam','sandy loam':'sandy_loam','loamy sand':'loamy_sand','sandy clay loam':'sandy_clay_loam','clay loam':'clay_loam','silty clay loam':'silty_clay_loam','sandy clay':'sandy_clay','silty clay':'silty_clay',clay:'clay',sand:'sand'};
  function soilTextureId(raw) {
    const value=String(raw||'').toLowerCase().replace(/[_-]+/g,' ').replace(/\s+/g,' ').trim();
    const direct=value.replace(/\s+/g,'_');
    if(SOIL_TEXTURES.has(direct))return direct;
    if(TEXTURE_ALIASES[value])return TEXTURE_ALIASES[value];
    const candidates=Object.keys(TEXTURE_ALIASES).sort((a,b)=>b.length-a.length);
    const hit=candidates.find(name=>value.includes(name));
    return hit?TEXTURE_ALIASES[hit]:'unknown';
  }
  function soilProfile(field) {
    if (!field) return {texture:'unknown',textureGroup:'unknown',salinityClass:'unknown',sodicityClass:'unknown',constraints:['unknown'],label:'No field selected'};
    const raw = [field.textureClassId,field.soilTextureClass,field.soilProfile,field.soilType,field.soil,field.soilTexture].filter(Boolean).join(' ').toLowerCase();
    const texture=soilTextureId(raw);
    const textureRecord=SOIL_TEXTURES.get(texture)||{};
    const salRaw=String(field.salinityClass||field.soilSalinityClass||'').toLowerCase();
    const salinityClass=SOIL_SALINITY.has(salRaw)?salRaw:(field.saline||/salin|salt/.test(raw)||/salin|salt/.test(String(field.salinityProfile||''))?'concern_ungraded':'unknown');
    const sodicRaw=String(field.sodicityClass||field.soilSodicityClass||'').toLowerCase();
    const sodicityClass=SOIL_SODICITY.has(sodicRaw)?sodicRaw:(field.sodicity===true?'suspected':'unknown');
    const constraints=[];
    if (salinityClass==='concern_ungraded'||['slight_tested','moderate_tested','strong_tested'].includes(salinityClass)) constraints.push('salinity');
    if (['suspected','confirmed_tested'].includes(sodicityClass)) constraints.push('sodicity');
    if (/waterlog|poor drainage/.test(raw) || field.poorDrainage === true) constraints.push('poor_drainage');
    if (field.waterlogging === true) constraints.push('waterlogging');
    if (field.compaction === true) constraints.push('compaction');
    if (!constraints.length) constraints.push('unknown');
    const salinityLabel=(SOIL_SALINITY.get(salinityClass)||{}).label;
    const sodicityLabel=(SOIL_SODICITY.get(sodicityClass)||{}).label;
    const labels=[textureRecord.label||'Soil texture not tested'];
    if(salinityClass!=='unknown'&&salinityClass!=='none_reported')labels.push(salinityLabel||'Salinity concern');
    if(['suspected','confirmed_tested'].includes(sodicityClass))labels.push(sodicityLabel||'Sodicity concern');
    if(constraints.includes('poor_drainage'))labels.push('Poor drainage');
    if(constraints.includes('waterlogging'))labels.push('Waterlogging');
    return {texture,textureClassId:texture,textureGroup:textureRecord.group||'unknown',salinityClass,sodicityClass,constraints,label:labels.join(' · '),tests:field.soilTests||{}};
  }
  function matchFieldMoments(context) {
    const ctx=context||{},cropId=String(ctx.cropId||cropIdFrom(ctx.crop)||''),domainId=String(ctx.domainId||'');
    const profile=ctx.soil||{},region=ctx.region||regionContext(),stageId=String(ctx.stageId||'');
    return (DATA.fieldMoments||[]).filter(moment=>{
      if(moment.status==='quarantined'||moment.status==='pending_local_review')return false;
      if(moment.scope==='production_domain'?(moment.domain_id!==domainId&&!(moment.related_domain_ids||[]).includes(domainId)):moment.crop_id!==cropId)return false;
      if(!(moment.stage_ids||[]).includes('*')&&stageId&&!(moment.stage_ids||[]).includes(stageId))return false;
      if(!(moment.stage_ids||[]).includes('*')&&!stageId)return false;
      if((moment.establishment_methods||[]).length&&!moment.establishment_methods.includes(String(ctx.establishment||'transplant')))return false;
      if((moment.cycle_profiles||[]).length&&!moment.cycle_profiles.includes(String(ctx.profile||'')))return false;
      if((moment.soil_texture_ids||[]).length&&!moment.soil_texture_ids.includes('*')&&!(moment.soil_texture_ids||[]).some(value=>value===profile.texture||value===profile.textureGroup))return false;
      if((moment.salinity_class_ids||[]).length&&!moment.salinity_class_ids.includes('*')&&!(moment.salinity_class_ids||[]).includes(profile.salinityClass||'unknown'))return false;
      if((moment.sodicity_class_ids||[]).length&&!moment.sodicity_class_ids.includes('*')&&!(moment.sodicity_class_ids||[]).includes(profile.sodicityClass||'unknown'))return false;
      return true;
    }).map(moment=>Object.assign({},moment,momentRegionEvidence(moment,region)));
  }
  function cropIdFrom(value){const key=NORMALIZE(value);return CROP_INDEX.get(key)||'';}
  function storyForMoment(id){return (DATA.farmerStories||[]).find(story=>story.id===id)||null;}
  function isCalendarLocal(value, context) { const tpl=scheduleFor(value,context); return !!(tpl && tpl.locallyApplicable); }
  function monthDay(dateStr) { return String(dateStr || '').slice(5,10); }
  function inWindow(mdStr, from, to) { return from <= to ? mdStr >= from && mdStr <= to : mdStr >= from || mdStr <= to; }
  function sowingStatus(value,dateStr,mode) {
    const c=get(value); if(!c) return null;
    const tpl=scheduleFor(value);
    const windows=(tpl && tpl.locallyApplicable && tpl.sowing[mode]) || [];
    const md=monthDay(dateStr);
    const hit=windows.filter(w=>inWindow(md,w.from,w.to));
    if(hit.length) return Object.assign({open:true},hit.find(w=>w.grade==='best') || hit[0]);
    return {open:false,windows,regionUnavailable:!tpl || !tpl.locallyApplicable,modeUnavailable:!!(tpl&&tpl.locallyApplicable&&!tpl.sowing[mode]),mode};
  }
  function nextWindow(value,dateStr,mode) {
    const tpl=scheduleFor(value); if(!tpl || !tpl.locallyApplicable) return null;
    const windows=tpl.sowing[mode] || [];
    if(!windows.length) return null;
    const y=new Date(dateStr+'T00:00:00').getFullYear(); let best=null;
    windows.forEach(w=>[y,y+1].forEach(yy=>{
      const start=new Date(`${yy}-${w.from}T00:00:00`),d=Math.ceil((start-new Date(dateStr+'T00:00:00'))/86400000);
      if(d>0&&(!best||d<best.inDays)) best={inDays:d,window:w};
    }));
    return best;
  }
  function fertilizerPlan(value,soil,variety) {
    const c=get(value); if(!c||!c.npk) return null;
    const tpl=scheduleFor(c.id);
    const evidence={status:tpl?.status||'reference_only',region:tpl?.region||'global',locallyApplicable:!!tpl?.locallyApplicable,requiresLocalReview:tpl?.status!=='active',sourceIds:tpl?.source_ids||[]};
    if(c.fixedFert) return {...evidence,fixed:c.fixedFert,note:c.fertNote};
    const table=c.npk; let v=table[soil]||table[c.npkDefault]||table[Object.keys(table)[0]]||null;
    if(variety&&table[variety])v=table[variety];
    if(!Array.isArray(v))return null;
    const bags=bagsFromNPK(v[0],v[1],v[2]);
    return {...evidence,npk:v,bags,note:c.fertNote||'',zinc:c.zinc||''};
  }
  function bagsFromNPK(n,p,k) {
    const dap=p/23,nFromDap=dap*9,urea=Math.max(0,(n-nFromDap)/23),sop=k/25,q=x=>Math.round(x*4)/4;
    return {dap:q(dap),urea:q(urea),sop:q(sop)};
  }
  function varietiesFor(value,dateStr) {
    const c=get(value); if(!c||!c.varietyTable)return [];
    const md=dateStr?monthDay(dateStr):null;
    return c.varietyTable.filter(v=>!v.sow||!md||inWindow(md,v.sow[0],v.sow[1])).slice();
  }
  function engineStagesFor(value) {
    const c=get(value); if(!c)return [];
    const tpl=scheduleFor(value);
    if(tpl && tpl.locallyApplicable) {
      if(tpl.engine_stages && tpl.engine_stages.length)return tpl.engine_stages.slice();
      if(tpl.stages && tpl.stages.length)return tpl.stages.map(s=>({label:s.label,start:Number(s.from),end:Number(s.to),icon:'🌱',color:'var(--gm)'}));
    }
    // Every named crop has a field guide. Use its stage anchors as a reference
    // timeline when no region-matched calendar exists; never invent a maturity
    // date for the final stage. Farm Intelligence labels these as estimates.
    const guide=fieldGuide(value),guideStages=guide&&Array.isArray(guide.stages)?guide.stages:[];
    return guideStages.map((stage,index)=>({
      label:stage.name||stage.id,
      start:Number(stage.start_day),
      end:index+1<guideStages.length?Number(guideStages[index+1].start_day):null,
      icon:'🌱',color:'var(--gm)',referenceOnly:true,fieldGuideReference:true,
    })).filter(stage=>Number.isFinite(stage.start));
  }
  function irrigationIntervalsFor(value) {
    const c=get(value),tpl=scheduleFor(value);
    if(!c || !tpl || !tpl.locallyApplicable || tpl.status !== 'active')return null;
    const result={};
    (tpl.irrigation_profiles || []).forEach(x=>{
      const stage=x.stage || x.label || x.name;
      const days=Number(x.every || x.interval || x.days);
      if(stage && days>0)result[stage]=days;
      else if(days>0)result.default=days;
    });
    return Object.keys(result).length ? result : null;
  }
  function fertilizerTimelineFor(value) {
    const c=get(value),tpl=scheduleFor(value);
    if(!c || !tpl || !tpl.locallyApplicable || tpl.status !== 'active')return [];
    return (tpl.tasks || []).filter(t=>t.kind==='fertilizer').map(t=>({day:Number(t.from)||0,item:t.title,category:'Fertilizer',critical:!!t.critical,detail:t.detail||'',sourceIds:tpl.source_ids||[]}));
  }
  let fullDataPromise=null;
  async function loadFullData() {
    if (!fullDataPromise) fullDataPromise = Promise.resolve().then(()=>{
      try { const cached=JSON.parse(global.localStorage.getItem('villicus_knowledge_full_cache_v1')||'null');if(cached&&String(cached.dataset?.version)===String(DATA.dataset?.version))return cached; } catch(_) { /* non-critical: ignored */ }
      const urls=[DATA.fullTextUrl,DATA.bundledFullTextUrl].filter((value,index,list)=>value&&list.indexOf(value)===index);
      return urls.reduce((promise,url)=>promise.catch(()=>fetch(url,{cache:'force-cache'}).then(r=>{if(!r.ok)throw new Error('Knowledge source file could not be opened.');return r.json();}).then(db=>{if(String(db.dataset?.version)!==String(DATA.dataset?.version))throw new Error('Full-text source version does not match the active knowledge data.');return db;})),Promise.reject(new Error('Knowledge source file could not be opened.')));
    });
    return fullDataPromise;
  }
  function searchRegionContext(regionId) {
    const record=REGION_BY_ID.get(String(regionId||''));
    if(!record) return regionContext();
    return {id:record.id,label:record.name||record.id,southPunjab:record.id.startsWith('PK-PB-SP'),country:record.country||'',status:record.status||'reference_only',operationalAdvice:!!record.operational_advice};
  }
  function searchRegionMatch(row, source, context) {
    const declared=[row.region_id,row.region,source?.region_id,source?.region].filter(Boolean);
    if(declared.length) {
      const matched=declared.some(value=>regionMatches(value,context));
      if(matched)return {match:true,regionFit:'regional',regionEvidenceLabel:`Evidence tagged to ${declared.join(', ')}`};
      const names=declared.map(value=>REGION_BY_ID.get(value)?.name||value).join(', ');
      const countryFor=id=>{
        const record=REGION_BY_ID.get(String(id));
        if(record?.country)return String(record.country);
        const code=String(id).match(/^([A-Z]{2})(?:-|$)/)?.[1];
        return ({PK:'Pakistan',IN:'India',US:'United States',CA:'Canada',AU:'Australia',GB:'United Kingdom',AE:'United Arab Emirates',BD:'Bangladesh',LK:'Sri Lanka'})[code]||'';
      };
      const selected=typeof context==='string'?context:context?.id||'';
      const selectedCountry=countryFor(selected)||(typeof context==='object'?String(context?.country||''):'');
      if(selectedCountry&&declared.some(value=>countryFor(value)===selectedCountry))
        return {match:true,regionFit:'same-country',regionEvidenceLabel:`Other ${selectedCountry} region: ${names}`};
      return {match:true,regionFit:'international',regionEvidenceLabel:`International comparison tagged to ${names}`};
    }
    const geo=String(row.geography||row.geographic_scope||source?.geography||'').trim();
    if(!geo) return {match:true,regionFit:'global',uncertain:true,regionEvidenceLabel:'The source does not identify its geography.'};
    if(context.id==='global') return {match:true,regionFit:'regional',uncertain:false,regionEvidenceLabel:geo};
    const text=geo.toLowerCase();
    const countryMatches=[
      ['Pakistan',/pakistan|pakistani|\bpk\b/],['India',/india|indian/],['United States',/united states|\busa\b|\bus\b/],
      ['Canada',/canada|canadian/],['Australia',/australia|australian/],['United Kingdom',/united kingdom|\buk\b|britain|england/],
      ['United Arab Emirates',/united arab emirates|\buae\b/],['Bangladesh',/bangladesh/],['Sri Lanka',/sri lanka/]
    ].filter(([,re])=>re.test(text)).map(([country])=>country);
    const countryName=({PK:'Pakistan',IN:'India',US:'United States',CA:'Canada',AU:'Australia',GB:'United Kingdom',AE:'United Arab Emirates',BD:'Bangladesh',LK:'Sri Lanka'})[String(context.country||'').toUpperCase()]||context.country;
    if(countryName && countryMatches.length && !countryMatches.includes(countryName)) return {match:true,regionFit:'international',uncertain:false,regionEvidenceLabel:geo};
    if(context.id.startsWith('PK-PB-SP')) {
      if(/south\s*punjab|taunsa|dera ghazi khan|d\.?\s*g\.?\s*khan|multan|rajanpur|layyah|bahawalpur/.test(text)) return {match:true,regionFit:'regional',uncertain:false,regionEvidenceLabel:geo};
      if(countryMatches.includes('Pakistan')) return {match:true,regionFit:'same-country',uncertain:false,regionEvidenceLabel:geo};
      return {match:true,regionFit:'global',uncertain:true,regionEvidenceLabel:geo};
    }
    if(context.id==='PK-PB' && /punjab/.test(text) && (!countryMatches.length||countryMatches.includes('Pakistan'))) return {match:true,regionFit:'regional',uncertain:false,regionEvidenceLabel:geo};
    if(context.id==='IN-PB' && /punjab/.test(text) && (!countryMatches.length||countryMatches.includes('India'))) return {match:true,regionFit:'regional',uncertain:false,regionEvidenceLabel:geo};
    if(countryName && countryMatches.length) return {match:true,regionFit:countryMatches.includes(countryName)?'same-country':'international',uncertain:false,regionEvidenceLabel:geo};
    return {match:true,regionFit:'global',uncertain:true,regionEvidenceLabel:geo};
  }
  async function searchKnowledge(query,limit,scope) {
    const terms=NORMALIZE(query).split(' ').filter(Boolean);
    if (!terms.length) return [];
    const cropIds=new Set((scope?.cropIds||[]).map(String)), domainIds=new Set((scope?.domainIds||[]).map(String));
    const scoped=cropIds.size>0||domainIds.size>0;
    const region=searchRegionContext(scope?.regionId);
    const matchesScope=row=>{
      if(!scoped) return true;
      const crops=[...(row.related_crops||[]),...(row.crop_ids||[])].map(String);
      if(row.crop_id) crops.push(String(row.crop_id));
      const domains=[...(row.related_domains||[]),...(row.domain_ids||[])].map(String);
      if(row.domain_id) domains.push(String(row.domain_id));
      return crops.some(id=>cropIds.has(id))||domains.some(id=>domainIds.has(id));
    };
    const db=await loadFullData(), rows=[];
    (db.source_documents || []).forEach(doc=>{
      if(!matchesScope(doc)) return;
      const source=sourceFor(doc.source_id), regionResult=searchRegionMatch(doc,source,region);
      if(regionResult===false) return;
      const text=[doc.title,doc.summary,doc.content_text].filter(Boolean).join('\n'), hay=NORMALIZE(text);
      if (!terms.every(t=>hay.includes(t))) return;
      const lower=text.toLowerCase(), at=lower.indexOf(terms[0]), start=Math.max(0,at-110), excerpt=text.slice(start,start+260).replace(/\s+/g,' ').trim();
      const scopeNotice=regionResult?.regionFit==='regional'?'':regionResult?.regionFit==='same-country'?`Same-country comparison from ${regionResult.regionEvidenceLabel}; check its source limits before adapting it.`:regionResult?.regionFit==='international'?`International comparison from ${regionResult.regionEvidenceLabel}; check its source limits before adapting it.`:`Geographic scope is not tagged precisely for ${region.label}; verify before transferring this information.`;
      rows.push({id:doc.source_id,title:doc.title,summary:doc.summary||'',excerpt,source,regionFit:regionResult?.regionFit||'global',scopeNotice});
    });
    (db.source_claims || []).forEach(claim=>{
      if(!matchesScope(claim)) return;
      const source=sourceFor(claim.source_id), regionResult=searchRegionMatch(claim,source,region);
      if(regionResult===false) return;
      const text=[claim.statement,claim.period,claim.geography].filter(Boolean).join(' '),hay=NORMALIZE(text);
      if (!terms.every(t=>hay.includes(t))) return;
      const scopeNotice=regionResult?.regionFit==='regional'?'':regionResult?.regionFit==='same-country'?`Same-country comparison from ${regionResult.regionEvidenceLabel}; check its source limits before adapting it.`:regionResult?.regionFit==='international'?`International comparison from ${regionResult.regionEvidenceLabel}; check its source limits before adapting it.`:`Geographic scope is not tagged precisely for ${region.label}; verify before transferring this information.`;
      rows.push({id:claim.id,title:`Source claim · ${claim.status}`,summary:text,excerpt:text,source,regionFit:regionResult?.regionFit||'global',scopeNotice});
    });
    const relevance={regional:0,'same-country':1,global:2,international:3};
    return rows.sort((a,b)=>(relevance[a.regionFit]??4)-(relevance[b.regionFit]??4)).slice(0,Math.max(1,Number(limit)||20));
  }

  const API={
    DATA,CROPS,SOIL,MONTH_FOCUS,LOCAL_RULES:EMPTY_LOCAL_RULES,canonical,get,crop,getCropRecord:crop,cropId,cropCatalog:()=>CROP_LIST.map(x=>({...x})),
    operationTemplate,operationLibrary:()=>DATA.operationLibrary||null,fieldGuide,fieldGuideForDomain,cycleAnchor,cycleTiming,cycleProfileOf,timedDay,cycleTasks,cycleOptions,timedEngineStages,timedGuide,timedSchedule,getClimateProfiles,
    getGuide:guideForCrop,getGuidesForCrop:guidesForCrop,getGuideForDomain:guideForDomain,getGuidesForDomain:guidesForDomain,
    getSources,sourceFor,getPlaybooks,getThresholds,getPractices,getEntries,getPriceKey,getPriceKeys,getCalendarRules,regionContext,regionMatches,soilProfile,matchFieldMoments,storyForMoment,
    scheduleFor,isCalendarLocal,engineStagesFor,irrigationIntervalsFor,fertilizerTimelineFor,sowingStatus,nextWindow,monthDay,inWindow,
    fertilizerPlan,bagsFromNPK,varietiesFor,searchKnowledge,loadFullData,
    md:monthDay,
    getDataUpdateStatus:()=>Object.assign({},updateState,{datasetVersion:DATA.dataset?.version||'unknown'}),
  };
  return API;
  }

  const initialData=global.VILLICUS_KNOWLEDGE_DATA;
  let API=createKnowledgeApi(initialData);
  const bundledVersion=String(initialData?.dataset?.version||'0.0.0');
  const schemaMajor=String(initialData?.schemaVersion||'1').split('.')[0];

  function compareVersions(a,b) {
    const pa=String(a||'0').split('.').map(x=>parseInt(x,10)||0),pb=String(b||'0').split('.').map(x=>parseInt(x,10)||0);
    for(let i=0;i<3;i++){if((pa[i]||0)!==(pb[i]||0))return (pa[i]||0)>(pb[i]||0)?1:-1;}
    return 0;
  }
  function runtimeFromCanonical(db,operationLibrary) {
    const updateUrl=String(API?.DATA?.knowledgeUpdateUrl||DATA_UPDATE_URL);
    return {
      schemaVersion:db.schema_version,dataset:db.dataset,ontology:db.ontology,regions:db.regions||[],crops:db.crops||[],
      productionDomains:db.production_domains||[],guides:db.farm_intelligence_guides||[],fieldGuides:db.field_guides||[],
      soilTaxonomy:db.soil_taxonomy||{},fieldMoments:db.field_moments||[],farmerStories:db.farmer_stories||[],
      livestockSchedules:db.livestock_lifecycle_templates||[],
      playbooks:db.decision_playbooks||[],thresholds:db.economic_thresholds||[],planLessons:db.plan_lessons||[],climateProfiles:db.climate_profiles||[],
      operationLibrary:operationLibrary||API?.DATA?.operationLibrary||{},priceKeys:db.price_key_catalog||[],
      priceContract:db.market_price_contract||{},retrievalContract:db.retrieval_contract||{},thresholdModel:db.economic_threshold_model||{},
      entries:db.entries||[],calendarRules:db.calendar_rules||[],practiceCards:db.practice_cards||[],
      sourceDocuments:(db.source_documents||[]).map(({content_text,...doc})=>doc),
      localSources:(db.local_sources||[]).map(row=>Object.assign({kind:'local'},Object.fromEntries((db.local_source_columns||[]).map((column,index)=>[column,row[index]])))).map(source=>Object.assign({title:source.file_name||source.source_id},source)),
      externalSources:db.external_sources||[],
      knownGaps:db.known_gaps||[],fullTextUrl:updateUrl,bundledFullTextUrl:'knowledge/crop-intelligence-database/villicus-crop-knowledge.json',
      knowledgeUpdateUrl:updateUrl,operationLibraryUpdateUrl:OPERATION_UPDATE_URL,
    };
  }
  function validateCanonical(db) {
    if(!db||!db.dataset||!/^\d+\.\d+\.\d+$/.test(String(db.dataset.version||''))) throw new Error('Knowledge file has no valid dataset version.');
    if(String(db.schema_version||'').split('.')[0]!==schemaMajor) throw new Error('Knowledge schema major version is not compatible with this app.');
    for(const key of ['crops','regions','production_domains','field_guides','field_moments','farmer_stories','external_sources','source_documents','local_sources','local_source_columns','price_key_catalog']) if(!Array.isArray(db[key])) throw new Error(`Knowledge file is missing ${key}.`);
    if(!db.soil_taxonomy||!Array.isArray(db.soil_taxonomy.texture_classes)||!Array.isArray(db.soil_taxonomy.salinity_classes)||!Array.isArray(db.soil_taxonomy.sodicity_classes)) throw new Error('Knowledge file has an incomplete soil taxonomy.');
    const ids=items=>{const set=new Set();for(const row of items){if(!row?.id||set.has(row.id))throw new Error('Knowledge file has a missing or duplicate record ID.');set.add(row.id);}return set;};
    const crops=ids(db.crops),domains=ids(db.production_domains),regions=ids(db.regions),guideIds=ids(db.field_guides),momentIds=ids(db.field_moments),storyIds=ids(db.farmer_stories),priceIds=ids(db.price_key_catalog);
    const textures=ids(db.soil_taxonomy.texture_classes),salinity=ids(db.soil_taxonomy.salinity_classes),sodicity=ids(db.soil_taxonomy.sodicity_classes);
    const sourceIds=new Set([...(db.external_sources||[]).map(row=>row.id),...(db.source_documents||[]).map(row=>row.source_id)]);
    const localSourceIndex=(db.local_source_columns||[]).indexOf('source_id');
    if(localSourceIndex>=0)(db.local_sources||[]).forEach(row=>sourceIds.add(row[localSourceIndex]));
    if(sourceIds.size!==new Set(sourceIds).size)throw new Error('Knowledge file contains duplicate source IDs.');
    const stageIndex=new Map();
    for(const guide of db.field_guides){
      const isCrop=guide.scope==='crop',entity=isCrop?guide.crop_id:guide.domain_id;
      if((isCrop&&!crops.has(entity))||(!isCrop&&!domains.has(entity)))throw new Error(`Field guide ${guide.id} references an unknown crop or production domain.`);
      const stageRows=guide.scope==='crop'?(guide.stages||[]):(guide.management_stages||[]);
      const stages=new Set(stageRows.map(stage=>stage.id));stageIndex.set(`${guide.scope}:${entity}`,stages);
      for(const source of guide.sources||[])if(!sourceIds.has(source))throw new Error(`Field guide ${guide.id} references unknown source ${source}.`);
      for(const region of guide.region_ids||[])if(!regions.has(region))throw new Error(`Field guide ${guide.id} references unknown region ${region}.`);
    }
    for(const story of db.farmer_stories){
      const unscopedCulture=story.story_type==='documented_cultural_record'&&!story.crop_id&&!story.domain_id&&(story.stage_ids||[]).includes('*')&&(story.region_ids||[]).length>0;
      if(!unscopedCulture&&(story.crop_id?!crops.has(story.crop_id):!domains.has(story.domain_id)))throw new Error(`Farmer story ${story.id} has an invalid crop/domain link.`);
      for(const source of story.source_ids||[])if(!sourceIds.has(source))throw new Error(`Farmer story ${story.id} references unknown source ${source}.`);
      for(const region of story.region_ids||[])if(region!=='*'&&!regions.has(region))throw new Error(`Farmer story ${story.id} references unknown region ${region}.`);
    }
    for(const moment of db.field_moments){
      const isCrop=moment.scope==='crop',entity=isCrop?moment.crop_id:moment.domain_id;
      if((isCrop&&!crops.has(entity))||(!isCrop&&!domains.has(entity)))throw new Error(`Field moment ${moment.id} has an invalid crop/domain link.`);
      if(moment.story_id&&!storyIds.has(moment.story_id))throw new Error(`Field moment ${moment.id} references an unknown story.`);
      for(const source of moment.source_ids||[])if(!sourceIds.has(source))throw new Error(`Field moment ${moment.id} references unknown source ${source}.`);
      for(const region of moment.region_ids||[])if(region!=='*'&&!regions.has(region))throw new Error(`Field moment ${moment.id} references unknown region ${region}.`);
      for(const texture of moment.soil_texture_ids||[])if(texture!=='*'&&!textures.has(texture)&&!new Set((db.soil_taxonomy.texture_classes||[]).map(row=>row.group)).has(texture))throw new Error(`Field moment ${moment.id} references unknown texture ${texture}.`);
      for(const id of moment.salinity_class_ids||[])if(id!=='*'&&!salinity.has(id))throw new Error(`Field moment ${moment.id} references unknown salinity class ${id}.`);
      for(const id of moment.sodicity_class_ids||[])if(id!=='*'&&!sodicity.has(id))throw new Error(`Field moment ${moment.id} references unknown sodicity class ${id}.`);
      for(const id of moment.price_keys||[])if(!priceIds.has(id))throw new Error(`Field moment ${moment.id} references unknown Market Prices key ${id}.`);
      const knownStages=new Set(stageIndex.get(`${moment.scope}:${entity}`)||[]);
      for(const relatedDomainId of moment.related_domain_ids||[]){
        if(!domains.has(relatedDomainId))throw new Error(`Field moment ${moment.id} references unknown related production domain ${relatedDomainId}.`);
        (stageIndex.get(`production_domain:${relatedDomainId}`)||new Set()).forEach(stage=>knownStages.add(stage));
      }
      for(const stage of moment.stage_ids||[])if(stage!=='*'&&knownStages.size&&!knownStages.has(stage))throw new Error(`Field moment ${moment.id} references unknown crop stage ${stage}.`);
      const quality=moment.quality_screen||{};
      for(const key of ['reliable','relevant','cost_saving','real_or_actual'])if(!quality[key]?.status||!quality[key]?.note)throw new Error(`Field moment ${moment.id} is missing its ${key} quality check.`);
    }
    if(db.livestock_lifecycle_templates!==undefined&&!Array.isArray(db.livestock_lifecycle_templates))throw new Error('Livestock lifecycle templates must be a list.');
    ids(db.livestock_lifecycle_templates||[]);
    const livestockClasses=new Set(['goat','sheep','calf','dairy','poultry']);
    const livestockEvents=new Set(['arrival','birth','breed','weigh','feed','health','pregcheck','dryoff','milk','eggs','sale','mortality']);
    for(const template of db.livestock_lifecycle_templates||[]){
      if(!['event','rolling','confirmed_pregnancy'].includes(template.schedule_type))throw new Error(`Livestock schedule ${template.id} has an unknown schedule type.`);
      if(!Array.isArray(template.class_ids)||!template.class_ids.length||template.class_ids.some(id=>!livestockClasses.has(id)))throw new Error(`Livestock schedule ${template.id} has an unknown livestock class.`);
      if(template.anchor_animal_role&&!['mother','offspring'].includes(template.anchor_animal_role))throw new Error(`Livestock schedule ${template.id} has an unknown animal anchor role.`);
      if(template.anchor_animal_role&&template.anchor_event_type!=='birth')throw new Error(`Livestock schedule ${template.id} uses an animal role without a birth anchor.`);
      for(const domain of [...(template.domain_ids||[]),...(template.related_domain_ids||[])])if(!domains.has(domain))throw new Error(`Livestock schedule ${template.id} references unknown production domain ${domain}.`);
      if(template.schedule_type==='event'&&!livestockEvents.has(template.anchor_event_type))throw new Error(`Livestock schedule ${template.id} has an unknown event anchor.`);
      const tasks=template.tasks||[];ids(tasks);
      if(!tasks.length)throw new Error(`Livestock schedule ${template.id} has no tasks.`);
      for(const task of tasks){
        if(template.schedule_type==='event'&&!Number.isInteger(Number(task.offset_days)))throw new Error(`Livestock task ${template.id}/${task.id} has no integer event offset.`);
        if(template.schedule_type==='confirmed_pregnancy'&&!Number.isInteger(Number(task.days_before_window_start)))throw new Error(`Livestock task ${template.id}/${task.id} has no pregnancy-window offset.`);
        if(template.schedule_type==='rolling'&&(!Number.isInteger(Number(task.offset_days))||!Number.isInteger(Number(task.repeat_every_days))||Number(task.repeat_every_days)<1||!Number.isInteger(Number(task.repeat_count))||Number(task.repeat_count)<1))throw new Error(`Livestock task ${template.id}/${task.id} has an invalid recurrence.`);
        for(const source of task.source_ids||[])if(!sourceIds.has(source))throw new Error(`Livestock task ${template.id}/${task.id} references unknown source ${source}.`);
        for(const key of ['title','action','check','avoid','small_win'])if(!String(task[key]||'').trim())throw new Error(`Livestock task ${template.id}/${task.id} is missing ${key}.`);
      }
    }
    if(compareVersions(db.dataset.version,'0.16.0')>=0&&!Array.isArray(db.climate_profiles))throw new Error('This knowledge version must include its climate_profiles collection.');
    if(db.climate_profiles!==undefined&&!Array.isArray(db.climate_profiles))throw new Error('Climate profiles must be a list.');
    const climateProfiles=db.climate_profiles||[];
    ids(climateProfiles);
    for(const profile of climateProfiles){
      if(!crops.has(profile.crop_id))throw new Error(`Climate profile ${profile.id} references an unknown crop.`);
      if(!regions.has(profile.region_id))throw new Error(`Climate profile ${profile.id} references an unknown region.`);
      for(const source of profile.source_ids||[])if(!sourceIds.has(source))throw new Error(`Climate profile ${profile.id} references unknown source ${source}.`);
      const trials=profile.sowing_trials||[];ids(trials);
      for(const trial of trials){
        for(const field of ['title','finding','context','transfer_limit'])if(!String(trial[field]||'').trim())throw new Error(`Climate sowing trial ${profile.id}/${trial.id} is missing ${field}.`);
        for(const source of trial.source_ids||[])if(!sourceIds.has(source))throw new Error(`Climate sowing trial ${profile.id}/${trial.id} references unknown source ${source}.`);
      }
      const models=profile.thermal_models||[];ids(models);
      for(const model of models){
        if(!String(model.name||'').trim()||!Number.isFinite(Number(model.base_c))||!Number.isFinite(Number(model.ceiling_c))||Number(model.ceiling_c)<=Number(model.base_c))throw new Error(`Climate thermal model ${profile.id}/${model.id} has invalid temperatures.`);
        if(!['daily_mean_minus_base_zero_if_max_above_ceiling','daily_mean_clamped_to_base_ceiling'].includes(model.method))throw new Error(`Climate thermal model ${profile.id}/${model.id} has an unsupported method.`);
        for(const source of model.source_ids||[])if(!sourceIds.has(source))throw new Error(`Climate thermal model ${profile.id}/${model.id} references unknown source ${source}.`);
      }
      const windows=profile.sowing_windows||[];ids(windows);
      const guide=db.field_guides.find(row=>row.scope==='crop'&&row.crop_id===profile.crop_id);
      const guideStages=new Set((guide?.stages||[]).map(stage=>stage.id));
      for(const window of windows){
        for(const field of ['title','transfer_limit'])if(!String(window[field]||'').trim())throw new Error(`Climate sowing window ${profile.id}/${window.id} is missing ${field}.`);
        const candidates=window.candidate_month_days||[],preferred=window.preferred_month_days||[];
        if(!candidates.length||new Set(candidates).size!==candidates.length)throw new Error(`Climate sowing window ${profile.id}/${window.id} needs unique candidate dates.`);
        const validMonthDay=value=>/^\d{2}-\d{2}$/.test(String(value||''))&&(()=>{const [month,day]=value.split('-').map(Number),d=new Date(Date.UTC(2000,month-1,day));return d.getUTCMonth()+1===month&&d.getUTCDate()===day;})();
        if(candidates.some(value=>!validMonthDay(value))||preferred.some(value=>!candidates.includes(value)))throw new Error(`Climate sowing window ${profile.id}/${window.id} has an invalid or unsupported preferred date.`);
        for(const source of window.source_ids||[])if(!sourceIds.has(source))throw new Error(`Climate sowing window ${profile.id}/${window.id} references unknown source ${source}.`);
        const projection=window.projection||{};
        if(!Number.isInteger(Number(projection.baseline_start_year))||!Number.isInteger(Number(projection.baseline_end_year))||Number(projection.baseline_end_year)<Number(projection.baseline_start_year)||!Number.isInteger(Number(projection.future_years))||Number(projection.future_years)<1)throw new Error(`Climate sowing window ${profile.id}/${window.id} has an invalid projection period.`);
        for(const source of projection.source_ids||[])if(!sourceIds.has(source))throw new Error(`Climate projection ${profile.id}/${window.id} references unknown source ${source}.`);
        const hazards=window.hazard_rules||[];ids(hazards);
        const explicitlyUnclassified=profile.status==='regional_calendar_no_validated_temperature_threshold'&&String(window.transfer_limit||'').includes('No source-reviewed crop-stage temperature threshold');
        if(!hazards.length&&!explicitlyUnclassified)throw new Error(`Climate sowing window ${profile.id}/${window.id} has no sourced hazard rule or explicit no-threshold status.`);
        for(const hazard of hazards){
          if(!guideStages.has(hazard.stage_id)||hazard.metric!=='tmax_c'||hazard.operator!=='gte'||hazard.event!=='any_day'||!Number.isFinite(Number(hazard.threshold_c))||!String(hazard.label||'').trim()||!String(hazard.interpretation||'').trim())throw new Error(`Climate hazard ${profile.id}/${window.id}/${hazard.id} is incomplete or unsupported.`);
          for(const source of hazard.source_ids||[])if(!sourceIds.has(source))throw new Error(`Climate hazard ${profile.id}/${window.id}/${hazard.id} references unknown source ${source}.`);
        }
      }
    }
    return true;
  }
  function persistDataPackage(data) {
    try {
      const json=JSON.stringify(data);
      global.localStorage.setItem(DATA_CACHE_KEY,json);
      updateState.cacheSaved=true;
      return true;
    } catch(_) { updateState.cacheSaved=false; return false; }
  }
  function persistFullDatabase(db) {
    try { global.localStorage.setItem('villicus_knowledge_full_cache_v1',JSON.stringify(db));return true; }
    catch(_) { updateState.cacheSaved=false;return false; }
  }
  function installDataPackage(data,origin,allowSameVersion) {
    const next=createKnowledgeApi(data);
    const currentVersion=String(API.DATA?.dataset?.version||bundledVersion),nextVersion=String(data.dataset?.version||'0.0.0');
    const comparison=compareVersions(nextVersion,currentVersion);
    if(comparison<0||(!allowSameVersion&&comparison===0)) throw new Error(comparison<0?'Older knowledge package rejected.':'Knowledge package version is unchanged; increment dataset.version before publishing new data.');
    Object.assign(API,next);
    global.FARM_KB=API;
    updateState.origin=origin;updateState.error='';updateState.lastUpdated=new Date().toISOString();
    try {
      const advisor=global.FARM_ADVISOR||(typeof FARM_ADVISOR!=='undefined'?FARM_ADVISOR:null);
      if(advisor){advisor.renderIntelligencePage();advisor.renderDashStrip();}
    } catch(_) { typeof afmLogHandled === 'function' && afmLogHandled('farm-knowledge:installDataPackage', _); }
    return {updated:true,version:nextVersion,origin};
  }
  function restoreCachedPackage() {
    try {
      const raw=global.localStorage.getItem(DATA_CACHE_KEY);if(!raw)return false;
      const data=JSON.parse(raw);
      if(compareVersions(data.dataset?.version,bundledVersion)<=0)return false;
      installDataPackage(data,'cached',true);return true;
    } catch(_) { return false; }
  }
  async function readJson(url) {
    const controller=global.AbortController?new global.AbortController():null;
    const timeout=controller?global.setTimeout(()=>controller.abort(),10000):null;
    try {
      const response=await global.fetch(url,{cache:'no-store',credentials:'omit',signal:controller?.signal});
      if(!response.ok)throw new Error(`Knowledge server returned ${response.status}.`);
      return await response.json();
    } finally { if(timeout)global.clearTimeout(timeout); }
  }
  async function refreshLatest() {
    updateState.lastChecked=new Date().toISOString();updateState.error='';
    try {
      const [db,opLib]=await Promise.all([readJson(DATA_UPDATE_URL),readJson(OPERATION_UPDATE_URL).catch(()=>null)]);
      validateCanonical(db);
      const payload=runtimeFromCanonical(db,opLib||API.DATA.operationLibrary);
      const comparison=compareVersions(payload.dataset?.version,API.DATA.dataset?.version);
      if(comparison<0)throw new Error('Remote knowledge file is older than the installed data; update ignored.');
      if(comparison===0){updateState.origin=updateState.origin==='packaged'?'current':'cached/current';return {updated:false,version:payload.dataset?.version,origin:updateState.origin};}
      const result=installDataPackage(payload,'online',false);
      const fullSaved=persistFullDatabase(db);
      persistDataPackage(payload);
      updateState.cacheSaved=fullSaved&&updateState.cacheSaved;
      return result;
    } catch(error) {
      updateState.error=String(error?.message||error);
      return {updated:false,version:API.DATA.dataset?.version||'unknown',origin:updateState.origin,error:updateState.error};
    }
  }
  async function importDatabaseText(text) {
    let db;try{db=JSON.parse(String(text||''));}catch(_){throw new Error('That file is not valid JSON.');}
    validateCanonical(db);
    const payload=runtimeFromCanonical(db,API.DATA.operationLibrary);
    const result=installDataPackage(payload,'imported',false);
    const fullSaved=persistFullDatabase(db);
    persistDataPackage(payload);
    updateState.cacheSaved=fullSaved&&updateState.cacheSaved;
    return result;
  }
  API.refreshLatest=refreshLatest;
  API.importDatabaseText=importDatabaseText;
  API.getDataUpdateStatus=()=>Object.assign({},updateState,{datasetVersion:API.DATA.dataset?.version||'unknown'});
  restoreCachedPackage();
  global.FARM_KB=API;
  function scheduleKnowledgeRefresh(){
    if(global.__villicusKnowledgeRefreshScheduled)return;
    global.__villicusKnowledgeRefreshScheduled=true;
    global.setTimeout(()=>{if(global.navigator?.onLine!==false)refreshLatest();},1800);
  }
  if(global.document?.readyState==='complete')scheduleKnowledgeRefresh();
  else global.addEventListener?.('load',scheduleKnowledgeRefresh,{once:true});
})(typeof window !== 'undefined' ? window : globalThis);
