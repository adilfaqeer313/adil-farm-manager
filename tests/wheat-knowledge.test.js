'use strict';
// Integrity checks for the wheat knowledge added in dataset 0.21.x. They read the canonical JSON directly
// so they fail fast when a source, price key, stage or timing reference is broken.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const db = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'knowledge', 'crop-intelligence-database', 'villicus-crop-knowledge.json'), 'utf8'));
const wheat = db.crops.find(c => c.id === 'wheat');
const template = wheat.calendar_template;
const guide = db.field_guides.find(g => g.id === 'wheat');
const moments = db.field_moments.filter(m => m.crop_id === 'wheat');
const sourceIds = new Set([...db.external_sources.map(s => s.id), ...db.source_documents.map(s => s.source_id), ...db.local_sources.map(r => r[0])]);
const priceKeys = new Set(db.price_key_catalog.map(k => k.id));
const regionIds = new Set(db.regions.map(r => r.id));
const stageIds = new Set(guide.stages.map(s => s.id));

test('wheat moments reference real sources, price keys, regions, stages and stories', () => {
  const storyIds = new Set(db.farmer_stories.map(s => s.id));
  assert.ok(moments.length >= 30, 'expected the expanded wheat moment set');
  for (const m of moments) {
    for (const id of m.source_ids) assert.ok(sourceIds.has(id), `${m.id}: unknown source ${id}`);
    for (const id of m.price_keys || []) assert.ok(priceKeys.has(id), `${m.id}: unknown price key ${id}`);
    for (const id of m.region_ids) assert.ok(id === 'global' || id === '*' || regionIds.has(id), `${m.id}: unknown region ${id}`);
    for (const id of m.stage_ids) assert.ok(id === '*' || stageIds.has(id), `${m.id}: unknown stage ${id}`);
    if (m.story_id) assert.ok(storyIds.has(m.story_id), `${m.id}: unknown story ${m.story_id}`);
    assert.deepEqual(Object.keys(m.quality_screen).sort(), ['cost_saving', 'real_or_actual', 'relevant', 'reliable'], m.id);
  }
});

test('every wheat stage has at least one prompt for a Pakistan South Punjab field', () => {
  for (const stage of guide.stages) {
    const covered = moments.some(m => m.stage_ids.includes('*') || m.stage_ids.includes(stage.id));
    assert.ok(covered, `no wheat prompt for stage ${stage.id}`);
  }
});

test('decisions that end when sowing starts are scoped to pre-sow only', () => {
  for (const id of ['wheat-sowing-date-south-punjab-trials', 'wheat-late-cotton-picking-trade-off', 'wheat-seed-health-smut-and-certified-seed']) {
    assert.deepEqual(moments.find(m => m.id === id).stage_ids, ['pre-sow'], id);
  }
});

test('guide stage anchors fit the template duration and the 2026 Multan trial maturity', () => {
  const start = id => guide.stages.find(s => s.id === id).start_day;
  assert.ok(start('harvest') >= template.duration.min, 'harvest stage must not start before the template minimum duration');
  assert.ok(start('harvest') <= template.duration.max);
  assert.ok(start('harvest') - start('grain-fill') >= 30, 'grain fill should last at least 30 days');
  assert.ok(start('postharvest') > start('harvest'));
  const sorted = guide.stages.map(s => s.start_day);
  assert.deepEqual(sorted, [...sorted].sort((a, b) => a - b), 'stage anchors must increase');
  for (const stage of guide.stages) for (const task of stage.tasks) {
    assert.ok(task.day >= stage.start_day - 1 || stage.id === 'pre-sow', `${stage.id}: task "${task.title}" day ${task.day} before stage start ${stage.start_day}`);
  }
});

test('fallback engine stage bands are continuous and end inside the template duration', () => {
  const stages = template.engine_stages;
  for (let i = 1; i < stages.length; i++) assert.equal(stages[i].start, stages[i - 1].end, `gap before ${stages[i].label}`);
  assert.ok(stages[stages.length - 1].end <= template.duration.max);
  assert.ok(Array.isArray(template.legacy_engine_stages) && template.legacy_engine_stages.length === stages.length);
});

test('wheat harvest moisture target is a storage level, not the mould-risk level', () => {
  assert.ok(template.harvest.moisturePct <= 12);
  assert.equal(template.harvest.legacy_moisturePct, 14);
  assert.ok(template.harvest.rules.every(rule => !/to 14% moisture before bagging/.test(rule)));
});

test('sowing-window heat screen rules point at bands that exist in the guide and the Multan trial is stored', () => {
  const profile = db.climate_profiles.find(p => p.id === 'wheat-south-punjab-bahawalpur-trial');
  const rules = profile.sowing_windows[0].hazard_rules;
  assert.ok(rules.length >= 1);
  for (const rule of rules) {
    assert.ok(stageIds.has(rule.stage_id), rule.id);
    for (const id of rule.source_ids) assert.ok(sourceIds.has(id), `${rule.id}: ${id}`);
  }
  assert.equal(profile.sowing_trials.length, 2);
});

test('cross-check records cite real sources and every cited id exists', () => {
  for (const item of template.cross_check_2026_12) {
    assert.ok(item.finding && item.action_taken, item.id);
    for (const id of item.sources) assert.ok(sourceIds.has(id), `${item.id}: ${id}`);
  }
  for (const note of template.variety_rust_notes) for (const r of note.reports) assert.ok(sourceIds.has(r.source_id), note.name);
});

test('new wheat text carries no pesticide product names or foliar and spray rates (dataset safety rule)', () => {
  const newText = JSON.stringify(moments.filter(m => m.evidence_grade !== undefined && /^wheat-(?!heat-grainfill-watch)/.test(m.id)).map(m => [m.title, m.do, m.avoid, m.why, m.economic_check]));
  assert.ok(!/imidacloprid|glyphosate|fenoxaprop|clodinafop|propiconazole|tebuconazole|mancozeb/i.test(newText));
  assert.ok(!/\d+\s*(ml|litres?|liters?)\s*(\/|per)\s*(acre|ha|l)/i.test(newText));
});

test('wheat knowledge sources are graded and carry limits', () => {
  const added = db.external_sources.filter(s => s.related_crops && s.related_crops.length === 1 && s.related_crops[0] === 'wheat' && s.accessed === '2026-12-08');
  assert.ok(added.length >= 30);
  for (const s of added) {
    assert.ok(['A1', 'A2', 'A3', 'B1', 'C1'].includes(s.evidence), s.id);
    assert.ok(s.limit && s.limit.length > 20, `${s.id} needs a limit`);
    assert.ok(/^https?:\/\//.test(s.url), s.id);
  }
});
