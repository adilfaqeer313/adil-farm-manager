const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const knowledgePath = path.join(root, 'knowledge', 'crop-intelligence-database', 'villicus-crop-knowledge.json');
const operationsPath = path.join(root, 'knowledge', 'crop-intelligence-database', 'crop-operation-library.json');
const outputPath = path.join(root, 'farm-knowledge-data.js');

function buildKnowledgeRuntime() {
  const db = JSON.parse(fs.readFileSync(knowledgePath, 'utf8'));
  const operationLibrary = JSON.parse(fs.readFileSync(operationsPath, 'utf8'));
  const unique = (items, key, label) => {
    const seen = new Set();
    for (const item of items || []) {
      const value = item && item[key];
      if (!value || seen.has(value)) throw new Error(`Invalid or duplicate ${label} ID: ${value}`);
      seen.add(value);
    }
  };

  unique(db.crops, 'id', 'crop');
  unique(db.production_domains, 'id', 'production domain');
  unique(db.farm_intelligence_guides, 'id', 'guide');
  unique(db.decision_playbooks, 'id', 'playbook');
  unique(db.economic_thresholds, 'id', 'threshold');
  unique(db.price_key_catalog, 'id', 'price key');

  if (!Array.isArray(db.field_guides)) throw new Error('Canonical knowledge database is missing its field_guides collection.');
  const fieldGuides = db.field_guides;
  unique(fieldGuides, 'id', 'field guide');
  const cropGuides = new Map(fieldGuides.filter(guide => guide.scope === 'crop').map(guide => [guide.crop_id, guide]));
  for (const crop of db.crops || []) {
    // This is a catalogue placeholder, not an agronomic species. Require the farmer to select a specific oilseed.
    if (crop.id === 'oilseed-unspecified') continue;
    const guide = cropGuides.get(crop.id);
    if (!guide) throw new Error(`Named crop is missing its staged field guide: ${crop.id}`);
    if (!Array.isArray(guide.stages) || guide.stages.length < 6) throw new Error(`Named crop needs at least six field stages: ${crop.id}`);
    const stageDays = guide.stages.map(stage => stage.start_day);
    if (stageDays.some(day => typeof day !== 'number' || !Number.isFinite(day)) || stageDays.some((day, index) => index > 0 && day < stageDays[index - 1])) {
      throw new Error(`Named crop stages need ordered numeric planning anchors: ${crop.id}`);
    }
  }
  if (!Array.isArray(db.field_moments) || !Array.isArray(db.farmer_stories) || !db.soil_taxonomy) {
    throw new Error('Canonical knowledge database is missing field moments, farmer stories, or soil taxonomy.');
  }
  unique(db.field_moments, 'id', 'field moment');
  for (const moment of db.field_moments) {
    for (const key of ['reliable', 'relevant', 'cost_saving', 'real_or_actual']) {
      if (!moment.quality_screen?.[key]?.status || !moment.quality_screen?.[key]?.note) {
        throw new Error(`Field moment is missing its ${key} quality check: ${moment.id}`);
      }
    }
  }
  unique(db.farmer_stories, 'id', 'farmer story');
  const cropIds = new Set((db.crops || []).map(crop => crop.id));
  const domainIds = new Set((db.production_domains || []).map(domain => domain.id));
  const sourceIds = new Set([
    ...(db.external_sources || []).map(source => source.id),
    ...(db.source_documents || []).map(source => source.source_id),
  ]);
  const regionIds = new Set((db.regions || []).map(region => region.id));
  if (!Array.isArray(db.climate_profiles)) throw new Error('Canonical knowledge database is missing its climate_profiles collection.');
  const climateProfiles = db.climate_profiles;
  unique(climateProfiles, 'id', 'climate profile');
  for (const profile of climateProfiles) {
    if (!cropIds.has(profile.crop_id) || !regionIds.has(profile.region_id)) throw new Error(`Climate profile references an unknown crop or region: ${profile.id}`);
    for (const sourceId of profile.source_ids || []) if (!sourceIds.has(sourceId)) throw new Error(`Climate profile references unknown source: ${profile.id}/${sourceId}`);
    unique(profile.sowing_trials || [], 'id', `${profile.id} sowing trial`);
    for (const trial of profile.sowing_trials || []) {
      for (const field of ['title', 'finding', 'context', 'transfer_limit']) if (!String(trial[field] || '').trim()) throw new Error(`Climate sowing trial is missing ${field}: ${profile.id}/${trial.id}`);
      for (const sourceId of trial.source_ids || []) if (!sourceIds.has(sourceId)) throw new Error(`Climate sowing trial references unknown source: ${profile.id}/${trial.id}/${sourceId}`);
    }
    unique(profile.thermal_models || [], 'id', `${profile.id} thermal model`);
    for (const model of profile.thermal_models || []) {
      if (!String(model.name || '').trim() || !Number.isFinite(Number(model.base_c)) || !Number.isFinite(Number(model.ceiling_c)) || Number(model.ceiling_c) <= Number(model.base_c)) throw new Error(`Climate thermal model has invalid temperatures: ${profile.id}/${model.id}`);
      if (!['daily_mean_minus_base_zero_if_max_above_ceiling', 'daily_mean_clamped_to_base_ceiling'].includes(model.method)) throw new Error(`Climate thermal model has unsupported method: ${profile.id}/${model.id}`);
      for (const sourceId of model.source_ids || []) if (!sourceIds.has(sourceId)) throw new Error(`Climate thermal model references unknown source: ${profile.id}/${model.id}/${sourceId}`);
    }
    unique(profile.sowing_windows || [], 'id', `${profile.id} sowing window`);
    const guide = fieldGuides.find(row => row.scope === 'crop' && row.crop_id === profile.crop_id);
    const stageIds = new Set((guide?.stages || []).map(stage => stage.id));
    for (const window of profile.sowing_windows || []) {
      for (const field of ['title', 'transfer_limit']) if (!String(window[field] || '').trim()) throw new Error(`Climate sowing window is missing ${field}: ${profile.id}/${window.id}`);
      const validMonthDay = value => {
        if (!/^\d{2}-\d{2}$/.test(String(value || ''))) return false;
        const [month, day] = value.split('-').map(Number), date = new Date(Date.UTC(2000, month - 1, day));
        return date.getUTCMonth() + 1 === month && date.getUTCDate() === day;
      };
      const candidates = window.candidate_month_days || [], preferred = window.preferred_month_days || [];
      if (!candidates.length || new Set(candidates).size !== candidates.length || candidates.some(value => !validMonthDay(value)) || preferred.some(value => !candidates.includes(value))) throw new Error(`Climate sowing window has invalid candidate dates: ${profile.id}/${window.id}`);
      for (const sourceId of window.source_ids || []) if (!sourceIds.has(sourceId)) throw new Error(`Climate sowing window references unknown source: ${profile.id}/${window.id}/${sourceId}`);
      const projection = window.projection || {};
      if (!Number.isInteger(Number(projection.baseline_start_year)) || !Number.isInteger(Number(projection.baseline_end_year)) || Number(projection.baseline_end_year) < Number(projection.baseline_start_year) || !Number.isInteger(Number(projection.future_years)) || Number(projection.future_years) < 1) throw new Error(`Climate sowing window has invalid projection years: ${profile.id}/${window.id}`);
      for (const sourceId of projection.source_ids || []) if (!sourceIds.has(sourceId)) throw new Error(`Climate projection references unknown source: ${profile.id}/${window.id}/${sourceId}`);
      unique(window.hazard_rules || [], 'id', `${profile.id}/${window.id} climate hazard`);
      const explicitlyUnclassified = profile.status === 'regional_calendar_no_validated_temperature_threshold' && String(window.transfer_limit || '').includes('No source-reviewed crop-stage temperature threshold');
      if (!(window.hazard_rules || []).length && !explicitlyUnclassified) throw new Error(`Climate sowing window has no sourced hazard rule or explicit no-threshold status: ${profile.id}/${window.id}`);
      for (const hazard of window.hazard_rules || []) {
        if (!stageIds.has(hazard.stage_id) || hazard.metric !== 'tmax_c' || hazard.operator !== 'gte' || hazard.event !== 'any_day' || !Number.isFinite(Number(hazard.threshold_c)) || !String(hazard.label || '').trim() || !String(hazard.interpretation || '').trim()) throw new Error(`Climate hazard rule is incomplete or unsupported: ${profile.id}/${window.id}/${hazard.id}`);
        for (const sourceId of hazard.source_ids || []) if (!sourceIds.has(sourceId)) throw new Error(`Climate hazard references unknown source: ${profile.id}/${window.id}/${hazard.id}/${sourceId}`);
      }
    }
  }
  for (const guide of fieldGuides) {
    const id = guide.id;
    if (!guide || !['crop', 'production_domain'].includes(guide.scope)) throw new Error(`Invalid field guide scope: ${id}`);
    if (guide.scope === 'crop' && (!cropIds.has(id) || guide.crop_id !== id)) throw new Error(`Field guide references unknown crop: ${id}`);
    if (guide.scope === 'production_domain' && (!domainIds.has(id) || guide.domain_id !== id)) throw new Error(`Field guide references unknown production domain: ${id}`);
    if (guide.scope === 'crop' && !['sowing','nursery_sowing','transplant','planting','orchard_season'].includes(guide.cycle_anchor)) throw new Error(`Field guide has an invalid crop-cycle anchor: ${id}/${guide.cycle_anchor}`);
    if (guide.scope === 'crop' && !Number.isFinite(Number(guide.cycle_day_offset))) throw new Error(`Field guide has an invalid cycle-day offset: ${id}`);
    for (const sourceId of guide.sources || []) {
      if (!sourceIds.has(sourceId)) throw new Error(`Field guide references unknown source: ${id}/${sourceId}`);
    }
    const stages = guide.scope === 'crop' ? (guide.stages || []) : (guide.management_stages || []);
    unique(stages, 'id', `${id} stage`);
    for (const stage of stages) {
      if (!stage.id || !stage.name) throw new Error(`Invalid stage in field guide: ${id}`);
      if (guide.scope === 'crop') {
        if (!Array.isArray(stage.tasks)) throw new Error(`Invalid crop stage in field guide: ${id}/${stage.id}`);
        unique(stage.tasks, 'title', `${id}/${stage.id} task title`);
        for (const task of stage.tasks) {
          if (!Number.isFinite(Number(task.day))) throw new Error(`Field guide task is missing its relative day: ${id}/${stage.id}/${task.title}`);
        }
      } else if (!Array.isArray(stage.actions)) throw new Error(`Enterprise stage is missing its actions list: ${id}/${stage.id}`);
    }
  }

  const livestockSchedules = db.livestock_lifecycle_templates || [];
  if (!Array.isArray(livestockSchedules)) throw new Error('Canonical knowledge database livestock_lifecycle_templates must be a list.');
  unique(livestockSchedules, 'id', 'livestock schedule');
  const livestockClasses = new Set(['goat', 'sheep', 'calf', 'dairy', 'poultry']);
  const livestockEvents = new Set(['arrival', 'birth', 'breed', 'weigh', 'feed', 'health', 'pregcheck', 'dryoff', 'milk', 'eggs', 'sale', 'mortality']);
  for (const schedule of livestockSchedules) {
    if (!['event', 'rolling', 'confirmed_pregnancy'].includes(schedule.schedule_type)) throw new Error(`Unknown livestock schedule type: ${schedule.id}/${schedule.schedule_type}`);
    if (!Array.isArray(schedule.class_ids) || !schedule.class_ids.length || schedule.class_ids.some(id => !livestockClasses.has(id))) throw new Error(`Unknown livestock class in schedule: ${schedule.id}`);
    if (schedule.anchor_animal_role && !['mother', 'offspring'].includes(schedule.anchor_animal_role)) throw new Error(`Unknown animal anchor role: ${schedule.id}/${schedule.anchor_animal_role}`);
    if (schedule.anchor_animal_role && schedule.anchor_event_type !== 'birth') throw new Error(`Animal anchor role requires a birth event: ${schedule.id}`);
    for (const domainId of [...(schedule.domain_ids || []), ...(schedule.related_domain_ids || [])]) if (!domainIds.has(domainId)) throw new Error(`Livestock schedule references unknown production domain: ${schedule.id}/${domainId}`);
    if (schedule.schedule_type === 'event' && !livestockEvents.has(schedule.anchor_event_type)) throw new Error(`Unknown livestock event anchor: ${schedule.id}/${schedule.anchor_event_type}`);
    if (!Array.isArray(schedule.tasks) || !schedule.tasks.length) throw new Error(`Livestock schedule has no tasks: ${schedule.id}`);
    unique(schedule.tasks, 'id', `${schedule.id} task`);
    for (const task of schedule.tasks) {
      if (schedule.schedule_type === 'event' && !Number.isInteger(Number(task.offset_days))) throw new Error(`Livestock task has no integer event offset: ${schedule.id}/${task.id}`);
      if (schedule.schedule_type === 'confirmed_pregnancy' && !Number.isInteger(Number(task.days_before_window_start))) throw new Error(`Livestock task has no pregnancy-window offset: ${schedule.id}/${task.id}`);
      if (schedule.schedule_type === 'rolling' && (!Number.isInteger(Number(task.offset_days)) || !Number.isInteger(Number(task.repeat_every_days)) || Number(task.repeat_every_days) < 1 || !Number.isInteger(Number(task.repeat_count)) || Number(task.repeat_count) < 1)) throw new Error(`Invalid livestock task recurrence: ${schedule.id}/${task.id}`);
      for (const sourceId of task.source_ids || []) if (!sourceIds.has(sourceId)) throw new Error(`Livestock task references unknown source: ${schedule.id}/${task.id}/${sourceId}`);
      for (const field of ['title', 'action', 'check', 'avoid', 'small_win']) if (!String(task[field] || '').trim()) throw new Error(`Livestock task is missing ${field}: ${schedule.id}/${task.id}`);
    }
  }

  if (!operationLibrary.schema_version || !operationLibrary.crops || !operationLibrary.monitoring) {
    throw new Error('Crop operation library is missing required schema, crop, or monitoring data.');
  }
  for (const [cropId, record] of Object.entries(operationLibrary.crops)) {
    if (!db.crops.some(crop => crop.id === cropId)) throw new Error(`Operation template references unknown crop: ${cropId}`);
    unique(record.tasks || [], 'id', `${cropId} task`);
    unique(record.budget_lines || [], 'id', `${cropId} budget line`);
    for (const line of record.budget_lines || []) {
      if (Object.prototype.hasOwnProperty.call(line, 'ratePerUnit')) throw new Error(`Archived price must not be bundled: ${cropId}/${line.id}`);
      if (line.knowledgePriceKey && !db.price_key_catalog.some(key => key.id === line.knowledgePriceKey)) {
        throw new Error(`Unknown Market Prices key: ${cropId}/${line.id}/${line.knowledgePriceKey}`);
      }
    }
  }

  const sourceDocs = (db.source_documents || []).map(({ content_text, ...doc }) => doc);
  const localColumns=db.local_source_columns||[];
  const localSources=(db.local_sources||[]).map(row=>Object.fromEntries(localColumns.map((column,index)=>[column,row[index]]))).map(source=>Object.assign({kind:'local',title:source.file_name||source.source_id},source));
  const payload = {
    schemaVersion: db.schema_version,
    dataset: db.dataset,
    ontology: db.ontology,
    regions: db.regions,
    crops: db.crops,
    productionDomains: db.production_domains,
    guides: db.farm_intelligence_guides,
    fieldGuides,
    climateProfiles,
    soilTaxonomy: db.soil_taxonomy,
    fieldMoments: db.field_moments,
    livestockSchedules,
    farmerStories: db.farmer_stories,
    playbooks: db.decision_playbooks,
    thresholds: db.economic_thresholds,
    planLessons: db.plan_lessons,
    operationLibrary,
    priceKeys: db.price_key_catalog,
    priceContract: db.market_price_contract,
    retrievalContract: db.retrieval_contract,
    thresholdModel: db.economic_threshold_model,
    entries: db.entries,
    calendarRules: db.calendar_rules,
    practiceCards: db.practice_cards,
    sourceDocuments: sourceDocs,
    localSources,
    externalSources: db.external_sources,
    knownGaps: db.known_gaps,
    fullTextUrl: 'knowledge/crop-intelligence-database/villicus-crop-knowledge.json',
    knowledgeUpdateUrl: 'https://raw.githubusercontent.com/adilfaqeer313/adil-farm-manager/main/knowledge/crop-intelligence-database/villicus-crop-knowledge.json',
    operationLibraryUpdateUrl: 'https://raw.githubusercontent.com/adilfaqeer313/adil-farm-manager/main/knowledge/crop-intelligence-database/crop-operation-library.json',
  };

  const json = JSON.stringify(payload).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const code = `/* GENERATED from knowledge/crop-intelligence-database/villicus-crop-knowledge.json. Do not edit by hand. */\nwindow.VILLICUS_KNOWLEDGE_DATA = ${json};\n`;
  fs.writeFileSync(outputPath, code, 'utf8');
  return {
    crops: db.crops.length,
    domains: db.production_domains.length,
    guides: db.farm_intelligence_guides.length,
    fieldGuides: fieldGuides.length,
    climateProfiles: climateProfiles.length,
    fieldMoments: db.field_moments.length,
    livestockSchedules: livestockSchedules.length,
    farmerStories: db.farmer_stories.length,
    operationCrops: Object.keys(operationLibrary.crops).length,
    budgetLines: Object.values(operationLibrary.crops).reduce((sum, crop) => sum + (crop.budget_lines || []).length, 0),
    bytes: Buffer.byteLength(code),
  };
}

if (require.main === module) {
  try {
    const result = buildKnowledgeRuntime();
    console.log(`Generated Farm Knowledge runtime: ${result.crops} crops, ${result.domains} domains, ${result.guides} reference guides, ${result.fieldGuides} staged guides, ${result.fieldMoments} field moments, ${result.livestockSchedules} livestock schedules, ${result.farmerStories} stories, ${result.operationCrops} operation templates, ${result.budgetLines} budget lines (${(result.bytes / 1024).toFixed(0)} KB)`);
  } catch (err) {
    console.error('Farm Knowledge generation failed:', err && err.message || err);
    process.exitCode = 1;
  }
}

module.exports = buildKnowledgeRuntime;
