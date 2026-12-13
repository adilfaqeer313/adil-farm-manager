/* Shared crop-cycle and season-budget logic. The data lives in
   knowledge/crop-intelligence-database/crop-operation-library.json. */
(function (global) {
  'use strict';

  const asNumber = value => Number.isFinite(Number(value)) ? Number(value) : null;
  const clean = value => String(value == null ? '' : value).trim();
  const norm = value => clean(value).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

  function operationRecord(cropId, kb = global.FARM_KB) {
    return kb && kb.operationTemplate ? kb.operationTemplate(cropId) : null;
  }

  function stageRanges(schedule) {
    const engine = (schedule && schedule.engineStages) || [];
    const regular = (schedule && schedule.stages) || [];
    const rows = engine.length
      ? engine.map(stage => ({label:stage.label, from:stage.start, to:stage.end}))
      : regular.map(stage => ({label:stage.label, from:stage.from, to:stage.to}));
    return rows.map(stage => ({
      label:clean(stage.label) || 'Field development',
      from:asNumber(stage.from),
      to:asNumber(stage.to),
    })).filter(stage => stage.from !== null && stage.to !== null).sort((a,b) => a.from-b.from);
  }

  function durationDays(schedule, record) {
    const values = [];
    const duration = schedule && schedule.duration;
    if (duration) values.push(asNumber(duration.max), asNumber(duration.min));
    values.push(asNumber(record && record.legacy_duration_days));
    stageRanges(schedule).forEach(stage => values.push(stage.to));
    return Math.max(0, ...values.filter(value => value !== null && value > 0));
  }

  function stageAt(day, ranges) {
    return ranges.filter(stage => day >= stage.from && day <= stage.to).sort((a,b) => b.from-a.from)[0]
      || ranges.filter(stage => stage.from <= day).slice(-1)[0]
      || ranges[0]
      || {label:'Field monitoring'};
  }

  function soilGroups(fieldProfiles) {
    const groups = new Map();
    (fieldProfiles || []).forEach(field => {
      const texture = clean(field.texture) || 'unknown';
      const constraints = [...new Set((field.constraints || []).map(clean).filter(Boolean))].sort();
      const key = `${texture}|${constraints.join(',')}`;
      if (!groups.has(key)) groups.set(key, {texture, constraints, fields:[]});
      groups.get(key).fields.push({id:String(field.id), name:clean(field.name) || 'Field'});
    });
    if (!groups.size) groups.set('unknown|', {texture:'unknown',constraints:[],fields:[]});
    return [...groups.values()].map(group => {
      const tags = group.constraints.join(', ');
      const fieldNames = group.fields.map(field => field.name).join(', ');
      const notes = [];
      if (group.texture === 'clay' || /waterlogging|poor_drainage|compaction/.test(tags)) {
        notes.push('Clay or drainage risk: check infiltration and ponding; avoid tillage or heavy traffic while wet.');
      } else if (group.texture === 'loamy') {
        notes.push('Loam: check moisture at active root depth and protect soil structure; avoid unnecessary tillage and excess irrigation.');
      } else if (group.texture === 'sandy') {
        notes.push('Sandy texture: check moisture more often in the active root zone and watch for rapid drainage or nutrient leaching.');
      } else {
        notes.push('Soil texture is not recorded: confirm the field profile before setting water, amendment or nutrient rates.');
      }
      if (/salinity|sodicity/.test(tags)) {
        notes.push('Salinity/sodicity concern: check soil ECe and irrigation-water quality, drainage and symptoms; do not set gypsum or leaching rates without test results and a drainage plan.');
      }
      return {
        fieldIds:group.fields.map(field => field.id),
        fieldNames,
        texture:group.texture,
        constraints:group.constraints,
        note:[fieldNames ? `Fields ${fieldNames}.` : '', ...notes].filter(Boolean).join(' '),
      };
    });
  }

  function guideAction(guide, stageLabel) {
    const actions = (guide && guide.priority_actions) || [];
    if (!actions.length) return '';
    const label = norm(stageLabel);
    const harvest = /harvest|matur|ripen|postharvest|cure|storage/.test(label);
    const establish = /land|sow|seed|nursery|transplant|establish|emerg/.test(label);
    const preferred = harvest ? actions.find(action => /harvest|season review/i.test(action.stage || ''))
      : establish ? actions.find(action => /before land|establishment/i.test(action.stage || ''))
      : actions.find(action => /in season|establishment/i.test(action.stage || ''));
    const action = preferred || actions[0];
    return [action.stage, action.action, action.measure ? `Measure: ${action.measure}` : ''].filter(Boolean).join(' ');
  }

  function currentScheduleTasks(schedule) {
    if (!schedule || !schedule.locallyApplicable) return [];
    return (schedule.tasks || []).map((task, index) => {
      const kind = clean(task.kind).toLowerCase();
      let title = clean(task.title || task.detail) || 'Review crop operation';
      let category = kind === 'fertilizer' ? 'Fertilizer'
        : kind === 'irrigation' ? 'Irrigation'
        : kind === 'harvest' ? 'Harvest'
        : kind === 'seed' ? 'Seed'
        : kind === 'labor' ? 'Labor' : 'Other';
      let detail = clean(task.detail);
      if (kind === 'spray' || kind === 'pesticide' || kind === 'weedicide') {
        title = 'Scout, identify and record the crop protection concern';
        category = 'Other';
        detail = 'Use the source sampling method and a crop-, stage- and region-matched economic threshold. Record beneficial insects. Take no treatment action unless the threshold and current registered product label support it.';
      } else if (kind === 'fertilizer') {
        detail = [detail, 'Check the soil-test-based nutrient plan and selected field profile before setting the amount.'].filter(Boolean).join(' ');
      } else if (kind === 'irrigation') {
        detail = [detail, 'Check root-zone moisture and drainage; do not irrigate by calendar alone.'].filter(Boolean).join(' ');
      }
      const ranges = stageRanges(schedule);
      const day = asNumber(task.from) ?? 0;
      const stage = clean(task.stage) || stageAt(day, ranges).label;
      return {
        id:clean(task.id) || `kb-${index+1}`,
        daysFromSow:day,
        stage,
        title,
        cat:category,
        assignTo:'Both',
        detail,
        sourceStatus:schedule.status || 'reference_only',
        sourceIds:task.sources || schedule.source_ids || [],
      };
    });
  }

  function guidedCycleTasks(fieldGuide, cropId, soilProfiles) {
    if (!fieldGuide) return [];
    const dayOffset=asNumber(fieldGuide.cycle_day_offset) || 0;
    const groups = soilProfiles && soilProfiles.length ? soilGroups(soilProfiles) : [{fieldIds:[],fieldNames:'',texture:'unknown',constraints:[],note:''}];
    const tasks = [];
    (fieldGuide.stages || []).forEach(stage => {
      (stage.tasks || []).forEach((task, index) => {
        groups.forEach(group => {
          const soilAdvice = fieldGuide.soil && (fieldGuide.soil[group.texture] || (group.constraints.some(c => /salin|sodic/i.test(c)) && fieldGuide.soil.saline));
          const detail = [
            fieldGuide.region_note ? `Regional fit: ${fieldGuide.region_note}` : '',
            soilAdvice ? `Selected-field soil note (${group.texture}): ${soilAdvice}` : '',
            group.note,
            'Use the visible crop stage and field condition as the trigger; these day numbers are prompts, not fixed prescriptions.',
          ].filter(Boolean).join(' ');
          tasks.push({
            id:`field-guide-${cropId}-${stage.id}-${index+1}-${norm(group.fieldNames || 'all-fields').replace(/\s+/g,'-')}`,
            taskType:'field-guide',
            daysFromSow:(asNumber(task.day) ?? asNumber(stage.start_day) ?? 0)+dayOffset,
            stage:stage.name || stage.id,
            stageId:stage.id,
            stageStartDay:(asNumber(stage.start_day) ?? asNumber(task.day) ?? 0)+dayOffset,
            title:task.title || `${stage.name || 'Crop stage'} field check`,
            cat:'Other',
            assignTo:'Both',
            detail,
            action:task.action || '',
            check:task.check || '',
            avoid:stage.avoid || '',
            smallWin:stage.small_win || '',
            window:stage.window || '',
            trigger:stage.trigger || '',
            objective:stage.objective || '',
            sourceStatus:'reference_only',
            sourceIds:fieldGuide.sources || [],
            fields:group.fieldNames ? group.fieldNames.split(', ').filter(Boolean) : [],
            fieldIds:group.fieldIds,
          });
        });
      });
    });
    return tasks;
  }

  function cycleTemplates(record, schedule, fieldGuide) {
    const lib = global.FARM_KB && global.FARM_KB.operationLibrary ? global.FARM_KB.operationLibrary() : null;
    const region = global.FARM_KB && global.FARM_KB.regionContext ? global.FARM_KB.regionContext() : null;
    const archivedRegion = record?.region || lib?.provenance?.region || '';
    const regionMatches = schedule ? !!schedule.locallyApplicable
      : !!(archivedRegion && global.FARM_KB?.regionMatches?.(archivedRegion, region));
    const archived = regionMatches && !fieldGuide ? ((record && record.tasks) || []) : [];
    const sourced = currentScheduleTasks(schedule);
    const merged = [...archived.map((task, index) => ({
      ...task,
      id:task.id || `archive-${index+1}`,
      daysFromSow:asNumber(task.from_day) ?? 0,
      cat:task.category || 'Other',
      assignTo:task.assign_to || 'Both',
      detail:task.detail || '',
      sourceIds:[],
      sourceStatus:task.source_status || 'captured_historical_unverified',
    })), ...sourced];
    const seen = new Set();
    return merged.filter(task => {
      const key = `${task.daysFromSow}|${norm(task.stage)}|${norm(task.title)}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).sort((a,b) => a.daysFromSow-b.daysFromSow);
  }

  function cycleChecklist({cropId, cropName, schedule, record, guide, fieldGroups, regionLabel}) {
    const ranges = stageRanges(schedule);
    const locallyApplicable = !!(schedule && schedule.locallyApplicable);
    const duration = durationDays(schedule, locallyApplicable ? record : null);
    const markers = new Map();
    const addMarker = (day, type, stage) => {
      const at = Math.trunc(Number(day));
      if (!Number.isFinite(at) || at < 0 || at > duration) return;
      const existing = markers.get(at);
      if (!existing || type === 'stage-followup') markers.set(at, {type,stage});
    };
    ranges.forEach((stage,index) => {
      const start = Math.max(0,Math.ceil(stage.from));
      if (start > 0 && index > 0) addMarker(start,'stage-entry',stage);
      if (start > 0 && index > 0) addMarker(start+2,'stage-followup',stage);
    });
    if (ranges.length) addMarker(0,'stage-entry',ranges[0]);
    const offsets = new Set(markers.keys());
    const groups = fieldGroups && fieldGroups.length ? fieldGroups : soilGroups([]);
    const tasks = [];
    [...offsets].sort((a,b)=>a-b).forEach(day => {
      const stage = stageAt(day,ranges);
      const marker = markers.get(day);
      const action = {id:marker.type,title:marker.type==='stage-followup'?'Recheck the new stage after two days':'Confirm crop stage and field condition',detail:marker.type==='stage-followup'
        ? `Recheck the ${marker.stage.label} transition after two days. Record crop response, moisture, symptoms and any operation completed; revise the next task if the crop has not reached this stage.`
        : `Confirm the crop stage in the field, inspect stand and moisture, and record any concern before choosing an operation.`};
      const cropAction = guideAction(guide,stage.label);
      groups.forEach(group => {
        const title = `${day===0?'Start':`Day ${day}`} · ${action.title} · ${stage.label}`;
        const regionNotice = !locallyApplicable
          ? `Calendar evidence is not locally matched for ${regionLabel || 'the selected region'}; the stage dates are reference-only. Use your observed crop stage and confirm timing locally. `
          : schedule.status && schedule.status !== 'active'
            ? `This ${schedule.status.replace(/_/g,' ')} calendar is a reference template; confirm timing with current local guidance and observed crop stage. `
            : '';
        const detail = [
          action.detail,
          cropAction ? `Crop guidance: ${cropAction}` : '',
          group.note,
          regionNotice,
        ].filter(Boolean).join(' ');
        tasks.push({
          id:`monitor-${cropId}-${day}-${action.id}-${norm(group.fieldNames || 'fields').replace(/\s+/g,'-')}`,
          taskType:'monitoring',
          daysFromSow:day,
          stage:stage.label,
          title,
          cat:'Other',
          assignTo:'Both',
          detail,
          sourceStatus:locallyApplicable ? (schedule.status || 'reference_only') : 'reference_only',
          sourceIds:locallyApplicable ? (schedule.source_ids || []) : [],
          fields:group.fieldNames ? group.fieldNames.split(', ').filter(Boolean) : [],
          fieldIds:group.fieldIds,
        });
      });
    });
    return tasks;
  }

  function keyFor(keys, id) { return (keys || []).find(key => key.id === id) || null; }
  function priceKeyFor(keys, cropId, type) {
    const preferred = type === 'seed' ? `input.seed.${cropId}`
      : type === 'water' ? 'input.water.irrigation'
      : type === 'fert-dap' ? 'input.fertilizer.dap'
      : type === 'fert-urea' ? 'input.fertilizer.urea'
      : type === 'crop-protection' ? 'input.crop_protection.legal_product'
      : type === 'harvest' ? 'input.harvest.service'
      : type === 'transport' ? 'input.transport'
      : type === 'fees' ? 'input.market.commission'
      : type === 'labor' ? 'input.labour.day'
      : type === 'operation' ? 'input.custom_hire.operation' : '';
    return keyFor(keys,preferred) ? preferred : '';
  }

  function fallbackBudget(cropId, schedule, guide, priceKeys) {
    const ranges = stageRanges(schedule);
    let stages = ranges.map(stage => stage.label);
    if (!stages.length) {
      const system = clean(guide && guide.production_system).toLowerCase();
      if (/fruit_tree|orchard/.test(system)) stages = ['Pruning and orchard floor','Flowering and pollination','Fruit set and growth','Maturity and picking','Sorting and postharvest'];
      else if (/vegetable|bulb|leafy/.test(system)) stages = ['Seed or nursery preparation','Establishment and stand','Vegetative growth','Flowering or product formation','Harvest and postharvest'];
      else stages = ['Land preparation and planting','Emergence and establishment','Vegetative growth','Reproductive or marketable growth','Maturity and harvest'];
    }
    const rows=[];
    const add=(stage,activity,item,unit,priceType,note,conditional=false)=>rows.push({
      id:`${cropId}-budget-scaffold-${rows.length+1}`,stage,activity,item,unit,dosePerAc:0,ratePerUnit:0,
      knowledgePriceKey:priceKeyFor(priceKeys,cropId,priceType),note,critical:false,requiresReview:true,
      conditional,skipByDefault:conditional,sourceStatus:'reference_only',
    });
    const priorities=(guide && guide.priority_actions)||[];
    stages.forEach((stage,index)=>{
      const action=guideAction(guide,stage);
      const suffix=action?` Crop guide: ${action}`:'';
      if(index===0){
        add(stage,'Land Prep','Field preparation · compare manual, animal and custom-hire options','operation', 'operation',`Planning category only. Compare cost, labor, timeliness, soil condition and residue; no machinery purchase is assumed.${suffix}`);
        add(stage,'Seed','Seed, nursery or planting material · verify locally suitable source','kg','seed',`Enter the crop-specific quantity and current local quote; confirm variety, germination and planting window.${suffix}`);
      }
      add(stage,'Irrigation','Water, pumping or irrigation service · record each operation','hour','water',`Enter actual water/energy or service cost. Decide from root-zone moisture, crop stage, soil texture, water quality and drainage; never from a calendar alone.${suffix}`);
      add(stage,'Fertilizer','Soil-test-based nutrient operation · enter the locally recommended material','bag','fert-dap',`No nutrient rate is prescribed here. Use current soil-test and regional advice; split and price each material that is actually planned.${suffix}`);
      add(stage,'IPM','Crop scouting, diagnosis and threshold decision','day','labor',`Budget scouting labor and records. Identify the cause, use the crop/stage/region-matched threshold and protect beneficial organisms; add a product cost only if justified.${suffix}`);
      add(stage,'Weed Management','Weed identification and low-cost/manual control review','day','labor',`Record species and density. Compare hand or mechanical control and crop competition; any chemical option needs local registration and a verified need.${suffix}`);
    });
    const harvestStage=stages.find(stage=>/harvest|matur|postharvest|ripen|cure/i.test(stage))||stages[stages.length-1]||'Harvest and postharvest';
    add(harvestStage,'Harvest','Harvesting or picking service','service','harvest','Enter the local quote and expected field area/quantity; record losses and marketable output.');
    add(harvestStage,'Labor','Sorting, grading, curing or packing labor','day','labor','Include bags, crates, drying/curing, shrink and rejected produce where relevant.');
    add(harvestStage,'Transport','Transport to buyer, mill, storage or collection point','trip','transport','Enter distance, load size and actual local transport quote.');
    add(harvestStage,'Market Fees','Commission, weighing, handling and deductions','transaction','fees','Enter buyer or market deductions from actual sale evidence.');
    add(harvestStage,'Other','Storage, curing, processing or by-product handling','unit','operation','Add only the cost actually incurred; record straw, stalk, fodder or other sale/use in the separate revenue lines.');
    add(harvestStage,'Crop Protection','Conditional legal treatment cost · only after threshold and label check','application','crop-protection','Optional cost line. Keep excluded until a locally valid threshold and current product label justify a treatment; never infer a product or dose.',true);
    return rows;
  }

  function scheduleBudget(schedule, cropId, priceKeys) {
    if (!schedule || !schedule.locallyApplicable) return [];
    const ranges=stageRanges(schedule);
    return (schedule.tasks || []).map((task,index)=>{
      const kind=clean(task.kind).toLowerCase();
      const activity=kind==='fertilizer'?'Fertilizer':kind==='irrigation'?'Irrigation':kind==='harvest'?'Harvest':kind==='seed'?'Seed':kind==='spray'?'IPM':kind==='weedicide'?'Weed Management':'Other';
      const item=kind==='spray'||kind==='weedicide'?'Scouting and threshold decision · '+(clean(task.title)||'crop protection'):clean(task.title||task.detail)||'Review field operation';
      const priceType=activity==='Seed'?'seed':activity==='Irrigation'?'water':activity==='Fertilizer'?(/dap/i.test(item)?'fert-dap':/urea/i.test(item)?'fert-urea':''):activity==='Harvest'?'harvest':activity==='IPM'||activity==='Weed Management'?'labor':'';
      const day=asNumber(task.from)??0;
      const stage=clean(task.stage)||stageAt(day,ranges).label;
      const detail=kind==='spray'||kind==='weedicide'
        ? 'Scouting/decision checkpoint only. Identify and count the problem, use a valid local threshold and current registered label; no product or dose is preselected.'
        : [clean(task.detail),activity==='Fertilizer'?'Verify the current crop and soil-test recommendation before entering a quantity.':''].filter(Boolean).join(' ');
      return {id:`${cropId}-kb-budget-${task.id||index+1}`,stage,activity,item,unit:activity==='Irrigation'?'hour':activity==='Seed'?'kg':activity==='IPM'||activity==='Weed Management'?'day':'unit',dosePerAc:0,ratePerUnit:0,knowledgePriceKey:priceType?priceKeyFor(priceKeys,cropId,priceType):'',note:detail||'Enter actual quantity and current Market Prices quote.',critical:false,requiresReview:true,conditional:kind==='spray'||kind==='weedicide',skipByDefault:kind==='spray'||kind==='weedicide',sourceStatus:schedule.status||'reference_only',sourceIds:task.sources||schedule.source_ids||[]};
    });
  }

  function budgetRows({cropId, schedule, record, guide, priceKeys, regionLabel}) {
    const local=!!(schedule&&schedule.locallyApplicable);
    const rows=[];
    const seen=new Set();
    const add=row=>{
      const key=`${norm(row.stage)}|${norm(row.activity)}|${norm(row.item)}`;
      if(seen.has(key)) return;
      seen.add(key);
      rows.push(row);
    };
    const archived=(record&&record.budget_lines)||[];
    archived.forEach(row=>{
      const copy={...row,ratePerUnit:0,sourceStatus:row.sourceStatus||'captured_historical_unverified'};
      if(!local){
        copy.dosePerAc=0;
        copy.referenceDosePerAc=null;
        copy.note=`South Punjab archived reference; not validated for ${regionLabel||'the selected region'}. Enter a locally checked quantity. ${copy.note||''}`.trim();
      }
      if(copy.knowledgePriceKey&&!keyFor(priceKeys,copy.knowledgePriceKey))copy.knowledgePriceKey='';
      add(copy);
    });
    scheduleBudget(schedule,cropId,priceKeys).forEach(add);
    if(rows.length < 16) fallbackBudget(cropId,schedule,guide,priceKeys).forEach(add);
    return rows;
  }

  function buildTaskSpecs(args) {
    const {cropId,cropName,cycle,record,guide,soilProfiles,regionLabel}=args,kb=global.FARM_KB;
    // Variety and establishment method shift stages and task days for the recorded cycle.
    const schedule=kb&&kb.timedSchedule?kb.timedSchedule(cycle,args.schedule):args.schedule;
    const fieldGuide=kb&&kb.timedGuide?kb.timedGuide(cycle,args.fieldGuide):args.fieldGuide;
    const groups=soilGroups(soilProfiles);
    const operationTasks=cycleTemplates(record,schedule,fieldGuide);
    const guided=guidedCycleTasks(fieldGuide,cropId,soilProfiles);
    const checks=fieldGuide?[]:cycleChecklist({cropId,cropName,schedule,record,guide,fieldGroups:groups,regionLabel});
    const generalFields=(cycle.fields||[]).map(String);
    const selectedFieldIds=(soilProfiles||[]).map(field=>String(field.id)).filter(Boolean);
    const base=operationTasks.map(task=>({...task,fields:generalFields,fieldIds:selectedFieldIds}));
    const combined=[...guided,...base,...checks];
    const seen=new Set();
    return combined.filter(task=>{
      const key=`${task.daysFromSow}|${norm(task.stage)}|${norm(task.title)}|${(task.fields||[]).join(',')}`;
      if(seen.has(key))return false;
      seen.add(key);return true;
    }).sort((a,b)=>a.daysFromSow-b.daysFromSow);
  }

  const API={
    operationRecord,
    stageRanges,
    durationDays,
    soilGroups,
    cycleTemplates,
    cycleChecklist,
    guidedCycleTasks,
    budgetRows,
    buildTaskSpecs,
  };
  global.FARM_OPERATIONS=API;
  if(typeof module!=='undefined'&&module.exports)module.exports=API;
})(typeof window!=='undefined'?window:globalThis);
