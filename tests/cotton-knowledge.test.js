'use strict';
// Integrity checks for the cotton knowledge added in dataset 0.23.2. They read the canonical JSON and the
// operation library directly so they fail fast when a source, price key, stage, timing or safety rule is broken.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const dir = path.join(__dirname, '..', 'knowledge', 'crop-intelligence-database');
const db = JSON.parse(fs.readFileSync(path.join(dir, 'villicus-crop-knowledge.json'), 'utf8'));
const lib = JSON.parse(fs.readFileSync(path.join(dir, 'crop-operation-library.json'), 'utf8'));
const cotton = db.crops.find(c => c.id === 'cotton');
const template = cotton.calendar_template;
const guide = db.field_guides.find(g => g.id === 'cotton');
const moments = db.field_moments.filter(m => m.crop_id === 'cotton');
const claims = db.source_claims.filter(c => c.crop_id === 'cotton');
const sourceIds = new Set([...db.external_sources.map(s => s.id), ...db.source_documents.map(s => s.source_id), ...db.local_sources.map(r => r[0])]);
const priceKeys = new Set(db.price_key_catalog.map(k => k.id));
const regionIds = new Set(db.regions.map(r => r.id));
const stageIds = new Set(guide.stages.map(s => s.id));
const added = db.external_sources.filter(s => s.accessed >= '2026-12-11' && s.related_crops && s.related_crops.length === 1 && s.related_crops[0] === 'cotton');

test('dataset version is bumped so installed apps accept the cotton update', () => {
  const [maj, min, pat] = db.dataset.version.split('.').map(Number);
  assert.ok(maj > 0 || min > 23 || (min === 23 && pat >= 7), `version ${db.dataset.version}`);
  assert.equal(db.dataset.published_at, '2026-12-17');
  assert.equal(db.dataset.updated_at, '2026-12-17');
});

test('cotton moments reference real sources, price keys, regions, stages and stories', () => {
  const storyIds = new Set(db.farmer_stories.map(s => s.id));
  assert.ok(moments.length >= 33, 'expected the expanded cotton moment set');
  for (const m of moments) {
    for (const id of m.source_ids) assert.ok(sourceIds.has(id), `${m.id}: unknown source ${id}`);
    for (const id of m.price_keys || []) assert.ok(priceKeys.has(id), `${m.id}: unknown price key ${id}`);
    for (const id of m.region_ids) assert.ok(id === 'global' || id === '*' || regionIds.has(id), `${m.id}: unknown region ${id}`);
    for (const id of m.stage_ids) assert.ok(id === '*' || stageIds.has(id), `${m.id}: unknown stage ${id}`);
    if (m.story_id) assert.ok(storyIds.has(m.story_id), `${m.id}: unknown story ${m.story_id}`);
    assert.deepEqual(Object.keys(m.quality_screen).sort(), ['cost_saving', 'real_or_actual', 'relevant', 'reliable'], m.id);
  }
});

test('every cotton stage keeps at least four prompts so the Today rotation never runs thin', () => {
  for (const stage of guide.stages) {
    const covered = moments.filter(m => m.stage_ids.includes('*') || m.stage_ids.includes(stage.id));
    assert.ok(covered.length >= 4, `only ${covered.length} cotton prompts for stage ${stage.id}`);
  }
});

test('decisions that end when sowing starts are scoped to pre-sow only', () => {
  for (const id of ['cotton-sowing-window-by-division-2026', 'cotton-seed-identity-triple-gene-and-refuge', 'cotton-variety-choice-compare-strips', 'cotton-seed-germination-and-age-check', 'cotton-seed-rate-and-spacing-conflict', 'cotton-nursery-transplant-option-after-wheat', 'cotton-bed-ridge-layout-and-water', 'cotton-micronutrient-soil-test-first']) {
    const m = moments.find(x => x.id === id);
    assert.ok(m, id);
    assert.deepEqual(m.stage_ids, ['pre-sow'], id);
  }
});

test('post-harvest and picking prompts are scoped to the picking stages', () => {
  for (const id of ['cotton-rain-and-wet-seed-cotton-handling', 'cotton-seed-cotton-storage-and-lot-labelling', 'cotton-picking-versus-wheat-start', 'cotton-stalk-removal-or-incorporation-before-wheat']) {
    const m = moments.find(x => x.id === id);
    for (const s of m.stage_ids) assert.ok(['pick', 'peak-pick', 'crop-close'].includes(s), `${id}: ${s}`);
  }
});

test('guide stages are ordered, tasks sit inside their stage and the old crop-close day is kept', () => {
  const days = guide.stages.map(s => s.start_day);
  assert.deepEqual(days, [...days].sort((a, b) => a - b));
  assert.equal(new Set(guide.stages.map(s => s.id)).size, guide.stages.length);
  const pick = guide.stages.find(s => s.id === 'pick'), peak = guide.stages.find(s => s.id === 'peak-pick'), close = guide.stages.find(s => s.id === 'crop-close');
  assert.equal(pick.start_day, 105);
  assert.equal(peak.start_day, 140);
  assert.equal(close.start_day, 170);
  assert.equal(close.legacy_start_day, 130, 'the legacy crop-close day must stay on record');
  guide.stages.forEach((stage, i) => {
    const next = guide.stages[i + 1] ? guide.stages[i + 1].start_day : Infinity;
    assert.ok(stage.tasks.length >= 2, stage.id);
    for (const t of stage.tasks) assert.ok(t.day >= stage.start_day - 1 && t.day < next + 1, `${stage.id} task day ${t.day}`);
  });
});

test('template stage bands follow the field guide and the legacy bands are kept untouched', () => {
  const engine = template.engine_stages;
  assert.equal(engine.length, 9);
  for (let i = 1; i < engine.length; i++) assert.equal(engine[i].start, engine[i - 1].end, `band ${engine[i].label} must follow the previous band`);
  const start = label => engine.find(b => b.label === label).start;
  const guideStart = id => guide.stages.find(s => s.id === id).start_day;
  assert.equal(start('Squaring'), guideStart('squaring'));
  assert.equal(start('Flowering'), guideStart('flowering'));
  assert.equal(start('Boll Dev'), guideStart('boll-set'));
  assert.equal(start('Boll Opening'), guideStart('pick'));
  assert.equal(start('Harvest'), guideStart('peak-pick'));
  assert.equal(engine[engine.length - 1].end, template.duration.max);
  assert.ok(template.duration.min >= guideStart('pick') - 5 && template.duration.max > template.duration.min);
  const legacy = template.legacy_engine_stages;
  assert.equal(legacy.length, 9);
  assert.deepEqual(legacy.map(b => [b.label, b.start, b.end]), [['Land Prep', -14, 0], ['Sowing', 0, 7], ['Emergence', 7, 20], ['Vegetative', 20, 60], ['Squaring', 60, 90], ['Flowering', 90, 110], ['Boll Dev', 110, 140], ['Boll Opening', 140, 165], ['Harvest', 165, 175]]);
});

test('template tasks are reference-only, cite sources, sit inside the duration and carry no rates', () => {
  const tasks = template.tasks;
  assert.ok(tasks.length >= 14);
  const ids = new Set();
  for (const t of tasks) {
    assert.ok(!ids.has(t.id), `duplicate task ${t.id}`); ids.add(t.id);
    assert.ok(['irrigation', 'fertilizer', 'labor', 'harvest'].includes(t.kind), t.id);
    assert.ok(Number.isFinite(t.from) && t.to >= t.from && t.to <= template.duration.max, `${t.id} window`);
    assert.equal(t.status, 'reference_only');
    assert.equal(t.requires_local_review, true);
    assert.ok(t.sources.length > 0 && t.detail.length > 60, t.id);
    for (const id of t.sources) assert.ok(sourceIds.has(id), `${t.id}: ${id}`);
    assert.ok(!/\d+\s*(kg|bag|bags)\s*(\/|per)\s*(acre|ha)/i.test(t.detail), `${t.id} must not store a fertilizer rate`);
  }
  const critical = tasks.filter(t => t.kind === 'irrigation' && t.critical).map(t => [t.from, t.to]);
  assert.deepEqual(critical, [[45, 50], [75, 85], [95, 105], [115, 125]], 'GROWTECH critical irrigation windows');
  assert.ok(tasks.some(t => t.kind === 'harvest' && t.from === 105), 'first picking window');
  assert.ok(tasks.filter(t => t.kind === 'fertilizer').length >= 4);
  const stageNames = new Set(guide.stages.map(x => x.name));
  for (const t of tasks) assert.ok(stageNames.has(t.stage), `${t.id}: stage label ${t.stage} must match a guide stage`);
  const cc = template.cross_check_2026_12.find(i => i.id === 'cc-cycle-and-tasks');
  assert.ok(cc && /legacy_engine_stages/.test(cc.action_taken));
});

test('sowing windows are ordered, cover the sourced range and carry notes', () => {
  const w = template.sowing.irrigated;
  assert.ok(w.length >= 3);
  let prev = '00-00';
  for (const win of w) {
    assert.ok(win.from > prev || prev === '00-00', `${win.from} must follow ${prev}`);
    assert.ok(win.to >= win.from);
    assert.ok(['best', 'ok', 'late'].includes(win.grade));
    assert.ok(win.note && win.note.length > 30);
    prev = win.to;
  }
  assert.equal(w[0].from, '02-15');
  assert.equal(w[w.length - 1].to, '05-31');
  assert.ok(w.some(x => x.grade === 'best'));
});

test('conflicting seed-rate and sowing-date values stay side by side', () => {
  const rate = template.seed_rate_note;
  for (const text of ['2-3 kg', '4-5 kg', '9-11 kg', '2.5 kg']) assert.ok(rate.includes(text), `seed_rate_note should mention ${text}`);
  const sow = template.cross_check_2026_12.find(i => i.id === 'cc-sowing-window').finding;
  for (const text of ['15 February', 'GROWTECH', 'Zartash']) assert.ok(sow.includes(text), text);
});

test('legacy cotton values are kept in the operation library and flagged in the template', () => {
  const op = lib.crops.cotton || lib.crops.find(c => c.id === 'cotton');
  const text = JSON.stringify(op);
  assert.ok(/CIM-573/.test(text), 'legacy variety label must remain');
  assert.equal(op.legacy_duration_days ?? op.legacyDurationDays, 165);
  assert.equal(template.legacy_reference.operation_library.seed_kg_per_acre, 2.5);
  assert.equal(template.legacy_reference.operation_library.legacy_duration_days, 165);
  assert.ok(template.variety_note.includes('CIM-573'));
});

test('cross-check records cite real sources and every cited id exists', () => {
  assert.ok(template.cross_check_2026_12.length >= 10);
  for (const item of template.cross_check_2026_12) {
    assert.ok(item.finding && item.action_taken, item.id);
    assert.ok(item.sources.length > 0, item.id);
    for (const id of item.sources) assert.ok(sourceIds.has(id), `${item.id}: ${id}`);
  }
  for (const note of template.variety_reference_notes) for (const r of note.reports) assert.ok(sourceIds.has(r.source_id), note.name);
  for (const id of template.source_ids) assert.ok(sourceIds.has(id), id);
});

test('no cotton harvest moisture percentage is invented and wrong practices are listed', () => {
  assert.equal(template.harvest.moisturePct, undefined);
  assert.ok(/not a verified standard|no verified/i.test(template.harvest.moisture_note));
  assert.ok(template.no_go.length >= 12);
  assert.ok(template.no_go.some(x => /non-selective herbicide/i.test(x)));
  assert.ok(template.no_go.some(x => /dew/i.test(x)));
});

test('new cotton text carries no pesticide product names, spray or foliar rates, or currency values (dataset safety rule)', () => {
  const newMoments = moments.filter(m => m.evidence_grade !== undefined && !['cotton-squaring-sucking-pest-scout'].includes(m.id));
  const claimsNew = claims.filter(c => c.id.startsWith('claim-cotton-') && added.some(s => c.source_id === s.id));
  const text = JSON.stringify([
    newMoments.map(m => [m.title, m.trigger, m.check, m.do, m.avoid, m.why, m.economic_check]),
    claimsNew.map(c => c.statement),
    added.map(s => [s.title, s.summary, s.limit]),
    db.farmer_stories.filter(s => s.crop_id === 'cotton').map(s => [s.title, s.story, s.lesson]),
    db.known_gaps.filter(g => /^Cotton /.test(g)),
    template.harvest, template.no_go, template.cross_check_2026_12, template.variety_reference_notes, template.seed_rate_note,
    guide.stages.map(s => [s.avoid, s.tasks]), template.tasks
  ]);
  const products = /imidacloprid|acephate|thiamethoxam|pyriproxyfen|buprofezin|flonicamid|bifenthrin|cypermethrin|lambda|abamectin|emamectin|spinosad|pendimethalin|glyphosate|paraquat|chlorpyrifos|profenofos|diafenthiuron|spiromesifen|clothianidin|fipronil|triazophos|dimethoate|mepiquat|pyrethroid/i;
  assert.ok(!products.test(text), 'product or class name found: ' + (text.match(products) || [])[0]);
  assert.ok(!/\d+\s*(ml|litres?|liters?|gm?|grams?)\s*(\/|per)\s*(acre|ha|l\b|100)/i.test(text), 'a per-area dose pattern was found');
  assert.ok(!/\bRs\.?\s*\d|PKR\s*\d|₨|\d\s*rupees?\b/i.test(text), 'a currency value was found');
});

test('cotton knowledge sources are graded, carry limits and funding statements, and have claims', () => {
  assert.ok(added.length >= 70, `only ${added.length} new cotton sources`);
  const ids = new Set();
  for (const s of added) {
    assert.ok(!ids.has(s.id), `duplicate ${s.id}`); ids.add(s.id);
    assert.ok(['A1', 'A2', 'A3', 'B1', 'B2', 'C1'].includes(s.evidence), s.id);
    assert.ok(s.limit && s.limit.length > 20, `${s.id} needs a limit`);
    assert.ok(s.funding_or_conflict_statement, `${s.id} needs a funding or conflict statement`);
    assert.ok(/^https?:\/\//.test(s.url), s.id);
    assert.ok(claims.some(c => c.source_id === s.id), `${s.id} has no claim`);
    assert.ok(db.source_documents.some(d => d.source_id === s.id), `${s.id} has no source document`);
  }
  assert.ok(added.filter(s => ['A1', 'A2', 'A3'].includes(s.evidence)).length >= 25, 'expected a core of local research and official advisories');
});

test('claims never turn into operational recommendations and the CCRI sowing source is directly traceable', () => {
  for (const c of claims) assert.equal(c.operational_recommendation, false, c.id);
  const ccri = db.external_sources.find(s => s.id === 'ccri-multan-cotton-sowing-heat');
  assert.equal(ccri.url, 'https://ccri.gov.pk/tt.html');
  assert.ok(/15 April/.test(ccri.summary) && /pink bollworm/i.test(ccri.summary));
  assert.ok(/undated/i.test(ccri.limit) && /current.*notification/i.test(ccri.limit));
  const zartash = db.external_sources.find(s => s.id === 'zartash-cotton-2026-10');
  assert.ok(/Review 2026-12-11/.test(zartash.limit));
});

test('Punjab pink bollworm threshold is its own region-bound record and Indian figures cannot trigger action', () => {
  const t = db.economic_thresholds.find(x => x.id === 'etl-cotton-pbw-pwqcp-punjab');
  assert.ok(t);
  assert.equal(t.criteria[0].value, 5);
  assert.ok(t.competing_references.includes('etl-cotton-pbw-north-india-2026'));
  assert.ok(/monitoring reference only/i.test(t.action_policy));
  const bollset = db.field_moments.find(m => m.id === 'cotton-bollset-pbw-and-heat-stress');
  assert.ok(/ICAR India/.test(bollset.review_note));
});

test('cotton stories, gaps and climate additions are present and linked', () => {
  const stories = db.farmer_stories.filter(s => s.crop_id === 'cotton');
  assert.ok(stories.length >= 5);
  for (const s of stories) for (const id of s.source_ids) assert.ok(sourceIds.has(id), `${s.id}: ${id}`);
  assert.ok(db.known_gaps.filter(g => /^Cotton /.test(g)).length >= 20);
  const profile = db.climate_profiles.find(p => p.id === 'cotton-south-punjab-climate-profile');
  assert.ok(profile.sowing_trials.length >= 4);
  const stageSet = new Set(guide.stages.map(x => x.id));
  const rules = profile.sowing_windows[0].hazard_rules;
  assert.deepEqual(rules.map(r => r.stage_id), ['flowering', 'boll-set']);
  for (const r of rules) { assert.ok(stageSet.has(r.stage_id)); assert.equal(r.metric, 'tmax_c'); assert.ok(r.source_ids.every(id => sourceIds.has(id))); }
  for (const t of profile.sowing_trials) for (const id of t.source_ids) assert.ok(sourceIds.has(id), t.id);
  for (const o of profile.phenology_observations) for (const id of o.source_ids) assert.ok(sourceIds.has(id), o.id);
});

test('cross-crop evidence improvements stay sourced and no rejected chickpea claim remains active', () => {
  const wheat = db.crops.find(c => c.id === 'wheat');
  assert.ok(wheat.calendar_template.cross_check_2026_12, 'wheat cross-check must remain');
  assert.equal(db.field_guides.find(g => g.id === 'wheat').stages.find(s => s.id === 'harvest').start_day, 135);
  assert.equal(db.field_moments.filter(m => m.crop_id === 'wheat').length >= 33, true);
  const chickpeaProfile = db.climate_profiles.find(p => p.id === 'chickpea-punjab-climate-profile');
  assert.ok(chickpeaProfile.source_ids.includes('punjab-chickpea-sowing-advisory-2026-10'), 'dated advisory stays linked as climate-profile context, not a field trial');
  assert.equal(chickpeaProfile.sowing_trials[0].source_ids.length, 0, 'an advisory must not be mislabeled as an experimental sowing trial');
  assert.ok(chickpeaProfile.sowing_windows[0].hazard_rules[0].source_ids.includes('jhang-chickpea-terminal-heat-field-study-2017-19'));
  assert.ok(!JSON.stringify(chickpeaProfile).includes('rootspress-chickpea-heat-podborer'));
  const caneProfile = db.climate_profiles.find(p => p.id === 'sugarcane-punjab-climate-profile');
  assert.ok(caneProfile.sowing_trials.some(t => t.source_ids.includes('aari-scri-sugarcane-planting-windows')));
  assert.ok(db.field_moments.some(m => m.id === 'sugarcane-raya-strip-test-before-scaling'));
});

test('variety table rows are reports only: sourced, never ranked, and unverified lines stay unverified', () => {
  const list = template.variety_table;
  assert.ok(list.length >= 60);
  for (const v of list) {
    assert.equal(v.ranking, false, `${v.name} must not be ranked`);
    assert.equal(v.daysToRipen, undefined, `${v.name}: no days to ripen is sourced, so none may shift dates`);
    assert.ok(v.approval_status && v.bt_status, v.name);
    assert.ok(v.user_report || v.official_table || (v.reports || []).length || v.traits.length, `${v.name} has nothing behind it`);
    if (v.reports) {
      assert.ok(['A1', 'A2', 'A3', 'B1', 'C1'].includes(v.evidence_grade), v.name);
      for (const r of v.reports) assert.ok(sourceIds.has(r.source_id), `${v.name}: ${r.source_id}`);
    }
    assert.ok(!/\b(best|top|recommended variety)\b/i.test(v.note), `${v.name} note must not rank`);
  }
  const cyto = list.find(v => v.name === 'Cyto-124');
  assert.ok(/conventional/.test(cyto.type) && /2017/.test(cyto.approval_status) && /2016/.test(cyto.approval_status));
  assert.ok(!JSON.stringify(list).match(/Cyto[- ]?2025/i), 'names not found in any source must not be added');
  const farmer = list.find(v => v.name === 'FH-1148');
  assert.ok(farmer.user_report.verified === false && !farmer.reports && !farmer.traits.length, 'FH-1148 is a farmer report only');
  const ss = list.find(v => /^SS-32/.test(v.name));
  assert.ok(ss.evidence_grade === 'C1' && /not officially approved/.test(ss.approval_status));
  const cc = template.cross_check_2026_12.find(i => i.id === 'cc-variety-evidence');
  assert.ok(cc && cc.sources.every(id => sourceIds.has(id)));
});

test('no double entries: one row per variety and one source record per web page', () => {
  const names = template.variety_table.map(v => v.name.toLowerCase().replace(/[^a-z0-9]/g, ''));
  assert.deepEqual(names.filter((n, i) => names.indexOf(n) !== i), [], 'same variety listed twice');
  assert.ok(!template.variety_table.some(v => /^Other /.test(v.name)), 'no grouped row beside the individual ones');
  const page = u => u.toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/\/(amp\/?)?$/, '');
  const seen = new Map();
  for (const x of db.external_sources.filter(x => (x.related_crops || []).includes('cotton') && x.url)) {
    assert.ok(!seen.has(page(x.url)), `${x.id} repeats ${seen.get(page(x.url))}`);
    seen.set(page(x.url), x.id);
  }
});

test('the timing model records cotton variety and nursery choices without shifting any dates', () => {
  const model = guide.timing_model;
  assert.equal(model.min_shift_days, 0);
  assert.equal(model.max_shift_days, 0);
  assert.deepEqual(model.nursery_transplant, { offset_days: 0 });
  assert.equal(model.direct_seeded, undefined, 'direct sowing is the reference calendar, not an alternative');
  assert.ok(/shift no dates/.test(model.note));
});

test('nursery-transplant establishment hides the direct-only tasks, adds a transplanting task and keeps day counts', () => {
  const nursery = template.nursery_transplant;
  assert.deepEqual(nursery.transplant_age_days, [30, 45]);
  assert.ok(/no field-day shift/i.test(nursery.note));
  assert.ok(nursery.timeline_reference.length >= 3 && nursery.best_reported && nursery.limits);
  for (const m of [nursery, ...template.nursery_transplant_tasks]) for (const id of (m.source_ids || m.sources)) assert.ok(sourceIds.has(id), m.id);
  assert.ok(template.nursery_transplant_tasks.every(t => t.status === 'reference_only' && t.requires_local_review === true));
  assert.deepEqual(template.tasks.filter(t => t.direct_only).map(t => t.id).sort(), ['c-i0', 'c-l2']);
  assert.ok(/no source gives a field-day shift/i.test(template.establishment_note));
});
