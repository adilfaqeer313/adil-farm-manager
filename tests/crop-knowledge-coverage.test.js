'use strict';
// Coverage and regression checks for dataset 0.32.0 and open-ended crop-cycle stages.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const db = JSON.parse(fs.readFileSync(path.join(root, 'knowledge/crop-intelligence-database/villicus-crop-knowledge.json'), 'utf8'));
require('../scripts/build-knowledge-runtime.js')();
const sandbox = { console, setTimeout: () => 0, addEventListener() {}, navigator: { onLine: false } };
sandbox.window = sandbox;
vm.createContext(sandbox);
for (const file of ['farm-knowledge-data.js', 'farm-knowledge.js']) {
  vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), sandbox, { filename: file });
}
const KB = sandbox.FARM_KB;
const namedCrops = db.crops.filter(c => c.type !== 'other' && c.id !== 'oilseed-unspecified');
const guides = new Map(db.field_guides.filter(g => Array.isArray(g.stages) && g.crop_id).map(g => [g.crop_id, g]));
const allSources = new Set([
  ...db.external_sources.map(s => s.id),
  ...db.source_documents.map(s => s.source_id),
  ...db.local_sources.map(s => s[0]),
]);

test('every named crop has an ordered, actionable stage guide', () => {
  assert.equal(namedCrops.length, 33);
  for (const crop of namedCrops) {
    const guide = guides.get(crop.id);
    assert.ok(guide, `${crop.id}: missing field guide`);
    assert.ok(guide.stages.length >= 6, `${crop.id}: too few stages`);
    const days = guide.stages.map(s => s.start_day);
    assert.deepEqual(days, [...days].sort((a, b) => a - b), `${crop.id}: stage anchors must be ordered`);
    for (const stage of guide.stages) {
      assert.ok(Array.isArray(stage.tasks) && stage.tasks.length >= 2, `${crop.id}/${stage.id}: missing field actions`);
      for (const task of stage.tasks) assert.ok(task.title && task.action && task.check, `${crop.id}/${stage.id}: incomplete task`);
    }
  }
});

test('every crop without a local calendar receives a reference-only cycle timeline, not a zero-day cycle', () => {
  const catalog = new Map(KB.cropCatalog().map(c => [c.knowledgeId, c]));
  for (const crop of namedCrops) {
    const schedule = KB.scheduleFor(crop.id);
    const stages = KB.engineStagesFor(crop.id);
    assert.ok(stages.length > 0, `${crop.id}: cycle engine has no stages`);
    const usesGuideFallback = !schedule || !schedule.locallyApplicable;
    if (usesGuideFallback) {
      assert.ok(stages.every(s => s.referenceOnly && s.fieldGuideReference), `${crop.id}: guide fallback must be labelled reference-only`);
      assert.equal(stages.at(-1).end, null, `${crop.id}: the last stage stays open until crop close is recorded`);
    }
    const duration = crop.calendar_template?.duration;
    const hasReferenceDuration = duration && duration.min !== null && duration.min !== '' && duration.max !== null && duration.max !== '' && Number.isFinite(Number(duration.min)) && Number.isFinite(Number(duration.max));
    if (!hasReferenceDuration) assert.equal(catalog.get(crop.id).days, null, `${crop.id}: unknown duration must not become zero or a fabricated estimate`);
  }
});

test('source-reviewed additions keep their source, story, crop and stage links intact', () => {
  const added = new Set([
    'mustard-yazman-center-pivot-case',
    'beetroot-soan-valley-sowing-trial-2000-01',
    'bitter-gourd-alvi-farmer-profile',
    'cauliflower-soone-valley-season-survey-2009',
    'cauliflower-punjab-micronutrient-farmer-trials-2020-25',
    'chilli-lodhran-contract-farmer-case-2024',
    'cnfa-usaid-agricultural-market-development-2019',
    'muskmelon-chakwal-farmer-weather-pest-case-2024',
    'mango-multan-windstorm-farmer-loss-2025',
    'punjab-turmeric-kasur-cluster-consultation',
    'sorghum-fodder-multan-okara-pk-trial-2015-16',
    'fao-pakistan-hay-kadbi-traditional-practices',
    'blackgram-bari-chakwal-rainfed-genepool-2015-16',
    'lucerne-farooqabad-accession-trial-2025-26',
    'linseed-faisalabad-sowing-mulch-trial-2023-25',
    'sunflower-sargodha-faisalabad-window-trial-2021',
    'sunflower-lower-sindh-farmer-seed-quality-report-2021',
    'sfac-brinjal-winter-nursery-case-ludhiana',
    'cotton-ryk-farmer-experience-failed-sprays-2024',
    'vehari-chaman-bibi-smallholder-vegetable-garden-2019',
    'punjab-pumpkin-final-estimate-2025-26',
    'mughal-lodhran-bikrami-season-proverbs-2014',
    'aciar-svvcp-pakistan-vegetable-value-chain-final-2023',
    'kinnow-sargodha-harvest-injury-farmer-survey-2016',
    'chickpea-thal-ascochyta-disease-survey-2024',
    'aip-cimmyt-sheikhupura-dsr-farm-case-2017',
    'irri-csisa-muhammad-asif-dsr-case-2012',
    'dgk-chickpea-spate-tillage-local-practice-trial-2023',
    'aciar-thal-chickpea-lifesaving-irrigation-sprinkler-2019',
  ]);
  assert.equal(added.size, 29);
  const sourceIds = new Set(db.external_sources.map(s => s.id));
  for (const id of added) assert.ok(sourceIds.has(id), `${id}: missing source record`);
  for (const id of added) assert.ok(db.source_documents.some(d => d.source_id === id), `${id}: missing source summary`);
  const newClaims = db.source_claims.filter(c => added.has(c.source_id));
  const newStories = db.farmer_stories.filter(s => s.source_ids?.some(id => added.has(id)));
  const newMoments = db.field_moments.filter(m => m.source_ids?.some(id => added.has(id)));
  assert.equal(newClaims.length, 35);
  assert.equal(newStories.length, 33);
  assert.equal(newMoments.length, 33);
  for (const claim of newClaims) assert.ok(allSources.has(claim.source_id), `${claim.id}: unknown source`);
  for (const story of newStories) {
    assert.ok(story.source_ids.length > 0, `${story.id}: story must cite a source`);
    for (const id of story.source_ids) assert.ok(allSources.has(id), `${story.id}: unknown source ${id}`);
  }
  for (const moment of newMoments) {
    const guide = guides.get(moment.crop_id);
    assert.ok(guide, `${moment.id}: missing crop guide`);
    assert.ok(moment.stage_ids.every(id => guide.stages.some(s => s.id === id)), `${moment.id}: stage mismatch`);
    if (moment.id === 'chickpea-irrigation-blight-watch') {
      assert.equal(moment.story_id, null, 'a disease-survey prompt must not be presented as a farmer story');
      assert.ok(moment.review_note && moment.source_ids.includes('chickpea-thal-ascochyta-disease-survey-2024'));
    } else {
      assert.ok(moment.story_id && db.farmer_stories.some(s => s.id === moment.story_id), `${moment.id}: missing story`);
    }
    assert.deepEqual(Object.keys(moment.quality_screen).sort(), ['cost_saving', 'real_or_actual', 'relevant', 'reliable'], `${moment.id}: missing quality checks`);
  }
  assert.ok(db.farmer_stories.some(s => s.id === 'garlic-case-planter-clove-calibration' && s.source_ids.includes('punjab-garlic-mechanization-study-2022')));
  assert.ok(db.field_moments.some(m => m.id === 'garlic-planter-test-row-before-field-pass' && m.source_ids.includes('punjab-garlic-mechanization-study-2022')));
  assert.ok(db.farmer_stories.some(s => s.id === 'chickpea-case-dgk-two-cultivator-passes-local-cultivar' && s.region_ids.includes('PK-PB-SP-DGK')));
  assert.ok(db.farmer_stories.some(s => s.id === 'chickpea-case-thal-sprinkler-drought-project-2019' && s.region_ids.includes('PK-PB-THAL')));
});

test('international crop cases stay visible in South Punjab with the result and transfer limits attached', () => {
  const cases = [
    ['mungbean', 'pre-sow', 'mungbean-sonipat-compare-net-gain-before-package', 'mungbean-case-sonipat-cfld-cost-versus-yield-2018-20', 'mungbean-clfd-sonipat-2018-20'],
    ['blackgram', 'sowing', 'blackgram-nellore-test-seed-and-package-separately', 'blackgram-case-nellore-tbg104-cfld-2020-23', 'blackgram-clfd-nellore-2020-23'],
    ['mustard', 'pre-sow', 'mustard-bharatpur-test-residue-and-rotation-system', 'mustard-case-bharatpur-residue-bed-system-trial-2019-21', 'mustard-ca-bharatpur-2019-21'],
    ['mustard', 'harvest', 'mustard-cssri-track-yield-and-soil-ec-under-saline-water', 'mustard-case-cssri-saline-groundwater-farmer-comparisons-2018-19', 'cssri-saline-water-farmer-field-cases-2018-19'],
    ['beetroot', 'harvest', 'beetroot-cssri-pair-harvest-margin-with-soil-ec', 'beetroot-case-cssri-saline-groundwater-field-2018-19', 'cssri-saline-water-farmer-field-cases-2018-19'],
    ['cauliflower', 'harvest', 'cauliflower-cssri-record-grade-margin-and-ec', 'cauliflower-case-cssri-saline-groundwater-field-2018-19', 'cssri-saline-water-farmer-field-cases-2018-19'],
    ['onion', 'maturity-cure', 'onion-cssri-record-saleable-yield-and-ec-change', 'onion-case-cssri-saline-groundwater-field-2018-19', 'cssri-saline-water-farmer-field-cases-2018-19'],
    ['sorghum', 'grain-fill', 'sorghum-cssri-measure-fodder-per-water-and-cost', 'sorghum-case-cssri-saline-groundwater-fodder-pairs-2018-19', 'cssri-saline-water-farmer-field-cases-2018-19'],
  ];
  const sourceIds = new Set(db.external_sources.map(source => source.id));
  for (const [cropId, stageId, momentId, storyId, sourceId] of cases) {
    const source = db.external_sources.find(item => item.id === sourceId);
    const story = db.farmer_stories.find(item => item.id === storyId);
    const moment = db.field_moments.find(item => item.id === momentId);
    assert.ok(sourceIds.has(sourceId) && source, `${sourceId}: source missing`);
    assert.ok(db.source_documents.some(item => item.source_id === sourceId), `${sourceId}: searchable source summary missing`);
    assert.ok(db.source_claims.some(item => item.source_id === sourceId && item.operational_recommendation === false), `${sourceId}: qualified source claim missing`);
    assert.ok(source.geography.includes('India'), `${sourceId}: source region must remain explicit`);
    assert.ok(source.limit && source.limit.length > 40, `${sourceId}: transfer limits missing`);
    assert.ok(story && story.source_ids.includes(sourceId), `${storyId}: source link missing`);
    assert.ok(story.stage_ids.includes(stageId) && story.region_ids.includes('IN'), `${storyId}: crop stage or evidence region missing`);
    assert.ok(story.measured_effects.length && story.measured_effects.every(effect => effect.not_a_forecast && effect.comparison), `${storyId}: comparison or forecast caveat missing`);
    assert.ok(moment && moment.source_ids.includes(sourceId) && moment.story_id === storyId, `${momentId}: source/story links missing`);
    assert.ok(moment.stage_ids.includes(stageId), `${momentId}: crop stage mismatch`);
    const visible = KB.matchFieldMoments({ cropId, stageId, soil: {}, region: { id: 'PK-PB-SP' } }).find(item => item.id === momentId);
    assert.ok(visible, `${momentId}: international evidence was hidden from South Punjab`);
    assert.equal(visible.regionFit, 'international', `${momentId}: transfer scope is not labelled`);
  }
  const mungbean = db.farmer_stories.find(item => item.id === 'mungbean-case-sonipat-cfld-cost-versus-yield-2018-20');
  assert.match(mungbean.measured_effects[1].value, /₹788\/ha effective gain/);
  const salineVegetables = ['beetroot', 'cauliflower', 'onion'].map(crop => db.farmer_stories.find(item => item.id === `${crop}-case-cssri-saline-groundwater-field-2018-19`).story).join(' ');
  assert.match(salineVegetables, /ECe rose/);
  assert.match(salineVegetables, /No control/);
});

test('collected wheat, cotton and rice evidence is linked to matching crop-stage decisions', () => {
  const linked = [
    ['wheat', 'tillering', 'wheat-nitrogen-split-and-lodging', 'wheat-case-punjab-farmer-field-npk-economics-2019-23', 'punjab-npk-economics-wheat-agrivet'],
    ['wheat', 'early-growth', 'wheat-weed-resistance-rotation', 'wheat-case-pakistan-farmer-survey-herbicide-resistance-signals', 'hashim-herbicide-resistant-weeds-pakistan-2019'],
    ['wheat', 'pre-sow', 'wheat-relay-cotton-strip-before-wheat-date-slips', 'wheat-case-punjab-cotton-relay-wheat-system-trial', 'agris-relay-wheat-cotton-2018'],
    ['wheat', 'postharvest', 'wheat-storage-moisture-and-khapra', 'wheat-case-pakistan-storage-moisture-and-covered-loss-review', 'fao-pakistan-wheat-storage-review'],
    ['cotton', 'pre-sow', 'cotton-bahawalpur-saline-sowing-strip', 'cotton-case-parc-bahawalpur-saline-sowing-methods', 'parc-cotton-saline-sowing-2023-24'],
    ['rice', 'establish', 'rice-dsr-water-after-sowing', 'rice-case-pakistan-direct-seeding-mixed-field-results', 'rri-dsr-demonstrations-sja-2020'],
    ['rice', 'tillering', 'rice-safe-awd-small-strip', 'rice-case-kala-shah-kaku-awd-depth-yield-tradeoff', 'rri-ksk-awd-basmati-sja-2025'],
    ['rice', 'tillering', 'rice-zinc-and-salinity-check', 'rice-case-multan-zinc-response-farmer-field', 'shah-multan-zinc-rice-plos-2023'],
    ['rice', 'ripening', 'rice-harvest-by-grain-not-date', 'rice-case-southeast-asia-harvest-date-and-head-rice', 'harvest-timing-head-rice-2019'],
    ['rice', 'booting', 'rice-false-smut-and-sheath-blight-watch', 'rice-case-pakistan-false-smut-and-bacterial-blight-surveys', 'false-smut-pakistan-surveys'],
  ];
  const southPunjab = { id: 'PK-PB-SP' };
  for (const [cropId, stageId, momentId, storyId, sourceId] of linked) {
    const story = db.farmer_stories.find(item => item.id === storyId);
    const moment = db.field_moments.find(item => item.id === momentId);
    assert.ok(story?.source_ids.includes(sourceId), `${storyId}: existing source not attached`);
    assert.ok(story.stage_ids.includes(stageId), `${storyId}: stage mismatch`);
    assert.ok(story.measured_effects.length && story.measured_effects.every(effect => effect.not_a_forecast && effect.comparison), `${storyId}: missing measured context/limits`);
    assert.ok(moment?.source_ids.includes(sourceId) && moment.story_id === storyId, `${momentId}: source/story link missing`);
    assert.ok(KB.matchFieldMoments({ cropId, stageId, soil: {}, region: southPunjab, establishment: cropId === 'rice' ? (moment.establishment_methods?.[0] || 'transplant') : undefined }).some(item => item.id === momentId), `${momentId}: not available in South Punjab at its stage`);
  }
  const dsr = db.farmer_stories.find(item => item.id === 'rice-case-pakistan-direct-seeding-mixed-field-results');
  assert.match(dsr.story, /two sites/);
  assert.match(dsr.story, /separate Pakistan trial/);
  assert.match(dsr.measured_effects.map(effect => effect.value).join(' '), /weak stand|dropped paddy/i);
  const cotton = db.farmer_stories.find(item => item.id === 'cotton-case-parc-bahawalpur-saline-sowing-methods');
  assert.match(cotton.measured_effects[0].comparison, /incomplete design information/);
  assert.match(cotton.story, /cannot show statistical certainty, profitability/);
});

test('profiles without crop-stage temperature evidence stay visibly unclassified instead of manufacturing a risk score', () => {
  const unclassified = db.climate_profiles.filter(profile => profile.status === 'regional_calendar_no_validated_temperature_threshold');
  assert.ok(unclassified.length >= 15, 'the current source audit should mark the unsupported composite heat profiles');
  for (const profile of unclassified) {
    for (const window of profile.sowing_windows || []) {
      assert.equal((window.hazard_rules || []).length, 0, `${profile.crop_id}: no unsupported hazard cutoff`);
      assert.match(window.transfer_limit || '', /No source-reviewed crop-stage temperature threshold/);
    }
  }
  const screened = db.climate_profiles.filter(profile => profile.sowing_windows?.some(window => window.hazard_rules?.length));
  for (const profile of screened) for (const window of profile.sowing_windows || []) for (const rule of window.hazard_rules || []) {
    assert.ok(rule.source_ids.length, `${profile.crop_id}/${rule.id}: source required`);
    assert.ok(rule.source_ids.every(id => allSources.has(id)), `${profile.crop_id}/${rule.id}: only current sources`);
  }
});

test('the source register lists every current external knowledge source exactly once', () => {
  const register = fs.readFileSync(path.join(root, 'knowledge/crop-intelligence-database/SOURCE_REGISTER.md'), 'utf8');
  const webSection = register.slice(0, register.indexOf('## Local files'));
  const registered = webSection.split(/\r?\n/)
    .filter(line => /^\| [^|]+ \|/.test(line))
    .map(line => line.split('|')[1].trim())
    .filter(id => id !== 'Source ID');
  assert.equal(new Set(registered).size, registered.length, 'duplicate source rows');
  assert.deepEqual(registered.sort(), db.external_sources.map(source => source.id).sort());
});

test('the canola seed-fill prompt is available and Sindh onion evidence remains a visible comparison', () => {
  const canola = KB.matchFieldMoments({ cropId: 'canola', stageId: 'seed-fill', soil: {}, region: { id: 'PK-PB-SP' } });
  assert.ok(canola.some(m => m.id === 'canola-check-pod-fill-before-harvest-plan'));
  const southPunjabOnion = KB.matchFieldMoments({ cropId: 'onion', stageId: 'maturity-cure', soil: {}, region: { id: 'PK-PB-SP' } });
  assert.equal(southPunjabOnion.find(m => m.id === 'onion-compare-storage-lots-kunri')?.regionFit, 'same-country');
  const sindhOnion = KB.matchFieldMoments({ cropId: 'onion', stageId: 'maturity-cure', soil: {}, region: { id: 'PK-SD' } });
  assert.ok(sindhOnion.some(m => m.id === 'onion-compare-storage-lots-kunri'));
});

test('new crop evidence keeps other-region comparisons visible and labels their transfer scope', () => {
  const southPunjab = { id: 'PK-PB-SP' };
  const sindh = { id: 'PK-SD' };
  const indiaPunjab = { id: 'IN-PB' };
  assert.ok(KB.matchFieldMoments({ cropId: 'mustard', stageId: 'pre-sow', soil: {}, region: southPunjab })
    .some(m => m.id === 'mustard-yazman-pivot-measure-before-scale'));
  const southPunjabSunflower = KB.matchFieldMoments({ cropId: 'sunflower', stageId: 'pre-sow', soil: {}, region: southPunjab })
    .find(m => m.id === 'sunflower-sindh-seedlot-check-reference-only');
  assert.equal(southPunjabSunflower?.regionFit, 'same-country');
  assert.ok(KB.matchFieldMoments({ cropId: 'sunflower', stageId: 'pre-sow', soil: {}, region: sindh })
    .some(m => m.id === 'sunflower-sindh-seedlot-check-reference-only'));
  const southPunjabEggplant = KB.matchFieldMoments({ cropId: 'eggplant', stageId: 'nursery', soil: {}, region: southPunjab })
    .find(m => m.id === 'eggplant-ludhiana-nursery-energy-test');
  assert.equal(southPunjabEggplant?.regionFit, 'international');
  assert.ok(KB.matchFieldMoments({ cropId: 'eggplant', stageId: 'nursery', soil: {}, region: indiaPunjab })
    .some(m => m.id === 'eggplant-ludhiana-nursery-energy-test'));
  assert.ok(KB.matchFieldMoments({ cropId: 'pumpkin', stageId: 'sowing', soil: {}, region: southPunjab })
    .some(m => m.id === 'pumpkin-measure-one-small-market-ready-block'));
  assert.equal(KB.matchFieldMoments({ cropId: 'pumpkin', stageId: 'sowing', soil: {}, region: sindh })
    .find(m => m.id === 'pumpkin-measure-one-small-market-ready-block')?.regionFit, 'same-country');
  assert.ok(KB.matchFieldMoments({ cropId: 'wheat', stageId: 'sowing', soil: {}, region: southPunjab })
    .some(m => m.id === 'wheat-pair-local-season-language-with-observed-date'));
  assert.ok(KB.matchFieldMoments({ cropId: 'tomato', stageId: 'nursery', soil: {}, region: southPunjab })
    .some(m => m.id === 'tomato-baili-janobi-nursery-survival-cost-check'));
  assert.equal(KB.matchFieldMoments({ cropId: 'onion', stageId: 'maturity-cure', soil: {}, region: southPunjab })
    .find(m => m.id === 'onion-ibrahim-shah-cure-grade-test')?.regionFit, 'same-country');
  assert.ok(KB.matchFieldMoments({ cropId: 'onion', stageId: 'maturity-cure', soil: {}, region: sindh })
    .some(m => m.id === 'onion-ibrahim-shah-cure-grade-test'));
  assert.ok(KB.matchFieldMoments({ cropId: 'chickpea', stageId: 'flowering', soil: {}, region: southPunjab })
    .some(m => m.id === 'chickpea-thal-scout-after-humid-rainy-spell'));
});

test('central Punjab rice DSR cases remain visible as labelled direct-seeding comparisons', () => {
  const centralPunjab = { id: 'PK-PB-CP' };
  const southPunjab = { id: 'PK-PB-SP' };
  const ids = (region, establishment, stageId) => KB.matchFieldMoments({
    cropId: 'rice', stageId, soil: {}, region, establishment,
  }).map(moment => moment.id);
  assert.ok(ids(centralPunjab, 'direct', 'nursery').includes('rice-central-punjab-dsr-match-small-block-before-scale'));
  assert.ok(ids(centralPunjab, 'direct', 'establish').includes('rice-central-punjab-dsr-protect-test-from-livestock'));
  assert.ok(!ids(centralPunjab, 'transplant', 'nursery').some(id => id.startsWith('rice-central-punjab-dsr-')));
  assert.ok(!ids(centralPunjab, 'transplant', 'establish').some(id => id.startsWith('rice-central-punjab-dsr-')));
  assert.ok(ids(southPunjab, 'direct', 'nursery').includes('rice-central-punjab-dsr-match-small-block-before-scale'));
  assert.ok(ids(southPunjab, 'direct', 'establish').includes('rice-central-punjab-dsr-protect-test-from-livestock'));
  const comparison = KB.matchFieldMoments({ cropId: 'rice', stageId: 'establish', soil: {}, region: southPunjab, establishment: 'direct' })
    .find(moment => moment.id === 'rice-central-punjab-dsr-protect-test-from-livestock');
  assert.equal(comparison?.regionFit, 'same-country');
  assert.equal(db.regions.find(region => region.id === 'PK-PB-CP')?.operational_advice, false);
});

test('chickpea farmer-practice and irrigation evidence stays visible with regional labels', () => {
  const dgk = { id: 'PK-PB-SP-DGK' };
  const thal = { id: 'PK-PB-THAL' };
  const southPunjab = { id: 'PK-PB-SP' };
  const dgkMoment = 'chickpea-dgk-compare-local-tillage-strip-before-extra-pass';
  const thalMoment = 'chickpea-thal-check-drought-and-measure-sprinkler-test';
  const matching = (region, stage) => KB.matchFieldMoments({ cropId: 'chickpea', stageId: stage, soil: {}, region }).map(moment => moment.id);
  assert.ok(matching(dgk, 'pre-sow').includes(dgkMoment));
  assert.ok(matching(southPunjab, 'pre-sow').includes(dgkMoment));
  assert.ok(matching(thal, 'flowering').includes(thalMoment));
  assert.ok(matching(dgk, 'flowering').includes(thalMoment));
  assert.equal(KB.matchFieldMoments({ cropId: 'chickpea', stageId: 'flowering', soil: {}, region: dgk })
    .find(moment => moment.id === thalMoment)?.regionFit, 'same-country');
  assert.equal(db.regions.find(region => region.id === 'PK-PB-THAL')?.operational_advice, false);
  const trial = db.field_moments.find(moment => moment.id === dgkMoment);
  const irrigation = db.field_moments.find(moment => moment.id === thalMoment);
  for (const moment of [trial, irrigation]) {
    assert.ok(moment.general_practice_steps.length > 0);
    assert.ok(moment.quality_screen.real_or_actual.note.includes(moment.general_practice_steps[0]));
  }
});

test('Kala Shah Kaku rice quality trade-off is a central Punjab transplanted-cycle reference', () => {
  const centralPunjab = { id: 'PK-PB-CP' };
  const southPunjab = { id: 'PK-PB-SP' };
  const ids = (region, establishment) => KB.matchFieldMoments({
    cropId: 'rice', stageId: 'nursery', soil: {}, region, establishment,
  }).map(moment => moment.id);
  const card = 'rice-basmati-transplant-date-check-quality-goal';
  assert.ok(ids(centralPunjab, 'transplant').includes(card));
  assert.ok(!ids(centralPunjab, 'direct').includes(card));
  assert.equal(KB.matchFieldMoments({ cropId: 'rice', stageId: 'nursery', soil: {}, region: southPunjab, establishment: 'transplant' })
    .find(moment => moment.id === card)?.regionFit, 'same-country');
  assert.ok(db.farmer_stories.some(story => story.id === 'rice-case-kala-shah-kaku-basmati-date-quality-tradeoff'));
});

test('new Punjab evidence replaces homepage-only crop claims with bounded sources and decision prompts', () => {
  const source = id => db.external_sources.find(item => item.id === id);
  for (const id of [
    'ccri-multan-cotton-sowing-heat', 'aari-cotton-multistation-sowing-trial-2017-18',
    'mmri-yusafwala-maize-heat-sowing', 'punjab-maize-heis-production-manual',
    'punjab-chickpea-sowing-advisory-2026-10', 'pakistan-chickpea-terminal-heat-review-2024',
    'jhang-chickpea-terminal-heat-field-study-2017-19', 'aari-scri-sugarcane-planting-windows',
    'pakistan-sugarcane-heat-response-pot-study-2008'
  ]) {
    const item = source(id);
    assert.ok(item, `${id}: missing reviewed source`);
    assert.ok(db.source_documents.some(doc => doc.source_id === id), `${id}: missing source document`);
    assert.ok(db.source_claims.some(claim => claim.source_id === id && claim.operational_recommendation === false), `${id}: missing qualified claim`);
    assert.ok(item.limit && item.limit.length > 35, `${id}: missing transfer limit`);
  }
  assert.equal(source('ccri-multan-cotton-sowing-heat').url, 'https://ccri.gov.pk/tt.html');
  assert.ok(source('mmri-yusafwala-maize-heat-sowing').url.includes('downloadPaper'));
  assert.ok(!source('rootspress-chickpea-heat-podborer'));
  assert.ok(db.rejected_claims.some(text => /rootspress\.org homepage-based chickpea claim/.test(text)));
  const canePrompt = db.field_moments.find(moment => moment.id === 'sugarcane-raya-strip-test-before-scaling');
  assert.ok(canePrompt.stage_ids.every(id => guides.get('sugarcane').stages.some(stage => stage.id === id)));
  const cane = KB.matchFieldMoments({ cropId: 'sugarcane', stageId: 'plant', soil: {}, region: { id: 'PK-PB-SP' } });
  assert.ok(cane.some(moment => moment.id === 'sugarcane-raya-strip-test-before-scaling'));
  const chickpeaBlight = db.field_moments.find(moment => moment.id === 'chickpea-irrigation-blight-watch');
  assert.ok(chickpeaBlight.source_ids.includes('chickpea-thal-ascochyta-disease-survey-2024'));
  assert.ok(!/>=30-32 C|30-32 C/.test(chickpeaBlight.check + chickpeaBlight.do + chickpeaBlight.why));
});

test('new South Punjab field cases keep measured trade-offs and sources attached to the active crop stage', () => {
  const added = [
    ['cotton', 'pre-sow', 'cotton-case-khairpur-tamewali-soybean-intercrop-2021-24', 'bahawalpur-soybean-cotton-maize-sugarcane-trial-2021-24'],
    ['maize', 'pre-sow', 'maize-case-khairpur-tamewali-soybean-intercrop-2021-24', 'bahawalpur-soybean-cotton-maize-sugarcane-trial-2021-24'],
    ['sugarcane', 'plant', 'sugarcane-case-khairpur-tamewali-soybean-intercrop-2021-24', 'bahawalpur-soybean-cotton-maize-sugarcane-trial-2021-24'],
    ['tomato', 'transplant', 'tomato-case-muzaffargarh-onion-intercrop-survey-2019-20', 'muzaffargarh-onion-tomato-intercrop-survey-2023'],
    ['onion', 'transplant', 'onion-case-muzaffargarh-onion-tomato-intercrop-survey-2019-20', 'muzaffargarh-onion-tomato-intercrop-survey-2023'],
    ['sesame', 'harvest', 'sesame-case-karor-th6-farmer-field-two-seasons', 'karor-sesame-npk-farmer-field-trial-2021-22'],
  ];
  for (const [cropId, stageId, storyId, sourceId] of added) {
    const story = db.farmer_stories.find(item => item.id === storyId);
    const moment = db.field_moments.find(item => item.id === storyId);
    assert.ok(story, `${storyId}: missing case record`);
    assert.ok(moment, `${storyId}: missing stage prompt`);
    assert.ok(story.source_ids.includes(sourceId) && moment.source_ids.includes(sourceId));
    assert.equal(story.crop_id, cropId);
    assert.ok(story.stage_ids.includes(stageId) && moment.stage_ids.includes(stageId));
    assert.ok(story.measured_effects.length > 0, `${storyId}: reported result is not exposed`);
    assert.ok(KB.matchFieldMoments({ cropId, stageId, soil: {}, region: { id: 'PK-PB-SP' } }).some(item => item.id === storyId));
  }
  const onion = db.farmer_stories.find(item => item.id === 'onion-case-muzaffargarh-onion-tomato-intercrop-survey-2019-20').measured_effects[0].value;
  assert.match(onion, /0\.31/);
  assert.match(onion, /1\.31/);
  const sources = new Set(db.external_sources.map(item => item.id));
  for (const id of ['bahawalpur-soybean-cotton-maize-sugarcane-trial-2021-24','muzaffargarh-onion-tomato-intercrop-survey-2023','karor-sesame-npk-farmer-field-trial-2021-22']) {
    assert.ok(sources.has(id));
    assert.ok(db.source_documents.some(item => item.source_id === id));
  }
});

test('source pages flagged for unreliable OCR remain searchable but are not cited as field-moment advice', () => {
  const unreliable = new Set(db.source_documents.filter(doc => (doc.review_flags || []).some(flag => /Extraction too unreliable for advice/i.test(flag))).map(doc => doc.source_id));
  assert.ok(unreliable.size > 0);
  for (const moment of db.field_moments) {
    assert.ok(!(moment.source_ids || []).some(id => unreliable.has(id)), `${moment.id}: cites an OCR-unreliable source as field advice`);
  }
  for (const id of ['local-bitter-gourd','local-eggplant','local-cucumber','local-turmeric','local-muskmelon']) {
    assert.ok(unreliable.has(id));
    assert.ok(db.source_documents.some(doc => doc.source_id === id), `${id}: original searchable source was discarded`);
  }
  assert.ok(!db.field_moments.some(moment => moment.id === 'bitter-gourd-heat-and-water-balance'));
  for (const moment of db.field_moments.filter(item => /mungbean-flowering-heat|onion-heat-and-bolting|tomato-flowering-heat|chilli-flowering-heat|garlic-bulbfill-heat|eggplant-heat-water|turmeric-seed-rhizome|pumpkin-beetle-pollination|blackgram-flowering-heat|lettuce-(nursery-thermodormancy|cool-nursery|bolting-heat)/.test(item.id))) {
    assert.doesNotMatch([moment.title,moment.check,moment.do,moment.why].join(' '), /(?:[<>]=?\s*\d+(?:\.\d+)?\s*°?c|\d+(?:\.\d+)?\s*°?c)/i, `${moment.id}: unsupported temperature cutoff remains`);
  }
});

test('cultural sayings and rituals are not tagged as tested crop treatments', () => {
  const records = db.farmer_stories.filter(s => s.story_type === 'documented_cultural_record');
  assert.ok(records.some(s => s.id === 'sindhi-seed-proverb-cultural-record'));
  assert.ok(records.some(s => s.id === 'punjab-crop-rituals-cultural-record'));
  assert.ok(records.some(s => s.id === 'lodhran-saraiki-calendar-and-crop-sayings'));
  for (const record of records) {
    assert.equal(record.measured_effects.length, 0, record.id);
    assert.ok(record.source_ids.length > 0, record.id);
  }
  assert.ok(!db.field_moments.some(m => m.story_id === 'punjab-crop-rituals-cultural-record'), 'ritual record must not surface as crop efficacy advice');
  const lodhranCalendarPrompt = db.field_moments.find(m => m.id === 'wheat-pair-local-season-language-with-observed-date');
  assert.ok(lodhranCalendarPrompt && /not a .* sowing recommendation|not.*sowing/i.test(lodhranCalendarPrompt.avoid));
  const rejectedNeem = db.rejected_claims.find(x => /neem-leaf pesticide statement/i.test(x));
  assert.ok(rejectedNeem, 'unverified neem claim must stay out of farmer advice');
});

test('international crop thresholds preserve source methods and are labelled as comparisons', () => {
  const findThreshold = id => db.economic_thresholds.find(t => t.id === id);
  const linseed = findThreshold('etl-linseed-budfly-india');
  assert.deepEqual(linseed.sources, ['linseed-budfly-etl-prasad-ranchi-2004-06', 'linseed-budfly-etl-biradar-nagpur-2007-12']);
  assert.match(linseed.sampling_method, /two study results, not a single .* action band/i);
  const lucerne = findThreshold('etl-lucerne-weevil-usu');
  assert.equal(lucerne.region, 'US');
  assert.match(lucerne.sampling_method, /prompt for sweep-net or stem-count sampling; it does not determine whether control is warranted/i);
  const garlic = findThreshold('etl-garlic-purple-blotch-watch');
  assert.deepEqual(garlic.sources, ['garlic-purple-blotch-threshold-nashik-2008-11']);
  assert.deepEqual(garlic.criteria.map(row => row.value), [21.11, 1.73]);
  assert.match(garlic.transferability, /not a validated Pakistan or South Punjab spray threshold/i);
  for (const threshold of [linseed, lucerne, garlic]) for (const source of threshold.sources) {
    assert.ok(db.external_sources.some(row => row.id === source));
    assert.ok(db.source_documents.some(row => row.source_id === source));
    assert.ok(db.source_claims.some(row => row.source_id === source));
  }
  const southPunjabGarlic = KB.matchFieldMoments({ cropId: 'garlic', stageId: 'leaf-canopy', soil: {}, region: { id: 'PK-PB-SP' } })
    .find(moment => moment.id === 'garlic-thrips-and-purple-blotch');
  assert.equal(southPunjabGarlic?.regionFit, 'international');
  assert.match(southPunjabGarlic?.check || '', /affected plant share separately from lesion severity/i);
  assert.match(southPunjabGarlic?.avoid || '', /universal spray trigger/i);
});
