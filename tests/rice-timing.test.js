'use strict';
// Variety and establishment timing for rice (dataset 0.23.1): stage and task dates shift with the cycle's variety and method.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { load } = require('./helpers');

const root = path.join(__dirname, '..');
// farm-knowledge-data.js is generated and git-ignored, so a clean checkout (and CI) has no copy when `npm test` runs: build it here.
require('../scripts/build-knowledge-runtime.js')();
const sandbox = { console, setTimeout: () => 0, addEventListener() {}, navigator: { onLine: false } };
sandbox.window = sandbox;
vm.createContext(sandbox);
for (const file of ['farm-knowledge-data.js', 'farm-knowledge.js']) vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), sandbox, { filename: file });
const KB = sandbox.FARM_KB;
assert.ok(KB && KB.cycleTiming, 'FARM_KB.cycleTiming is missing; run npm run build');

const rice = cycle => Object.assign({ cropId: 'rice', crop: 'Rice' }, cycle);
const kb = KB.get('rice');

test('a cycle without a variety or method keeps the reference calendar', () => {
  const timing = KB.cycleTiming(rice({}));
  assert.equal(timing.shift, 0);
  assert.equal(timing.offset, 0);
  assert.deepEqual(KB.cycleTasks(rice({}), kb).map(t => [t.from, t.to]), kb.tasks.map(t => [t.from, t.to]));
});

test('a short variety pulls the late stages and tasks earlier, within the clamp', () => {
  const kisan = KB.cycleTiming(rice({ variety: 'Kisan Basmati' }));
  assert.equal(kisan.maturity, 94);
  assert.equal(kisan.shift, -20);
  assert.equal(KB.timedDay(kisan, 18), 18, 'early stages are not shifted');
  assert.equal(KB.timedDay(kisan, 76), 56);
  const r2 = KB.cycleTasks(rice({ variety: 'Kisan Basmati' }), kb).find(t => t.id === 'rice-f02');
  assert.deepEqual([r2.from, r2.to], [25, 30]);
});

test('a long variety pushes the late stages later', () => {
  const longer = KB.cycleTiming(rice({ variety: 'PK-1121 Aromatic' }));
  assert.equal(longer.maturity, 126);
  assert.equal(longer.shift, 11);
});

test('direct-seeded cycles count from sowing and use their own early tasks', () => {
  const cycle = rice({ establishment: 'direct' });
  const timing = KB.cycleTiming(cycle);
  assert.equal(timing.offset, 20);
  assert.equal(KB.timedDay(timing, 0), 0, 'establishment still starts at sowing');
  assert.equal(KB.timedDay(timing, 18), 38);
  const tasks = KB.cycleTasks(cycle, kb);
  assert.ok(tasks.some(t => t.id === 'rd-i1' && t.from === 4));
  assert.ok(!tasks.some(t => t.id === 'rice-i01' || t.id === 'rice-f01'), 'standing-water and transplant tasks are dropped');
  assert.ok(tasks.some(t => t.id === 'rice-s01' && t.from === 40), 'scouting carries over, shifted');
  assert.ok(!tasks.some(t => t.id === 'rice-f02'), 'transplant-only nitrogen split is dropped');
  assert.ok(tasks.some(t => t.id === 'rd-w1' && t.from === 1), 'pre-emergence window comes from the direct-seeded list');
  assert.ok(tasks.some(t => t.id === 'rd-z1' && t.from === 30), 'first top-dress at 30-35 days after sowing');
});

test('moments honour the establishment method', () => {
  const ids = method => KB.matchFieldMoments({ cropId: 'rice', stageId: 'establish', soil: {}, region: { id: 'PK-PB-SP' }, establishment: method }).map(m => m.id);
  assert.ok(ids('transplant').includes('rice-transplant-age-and-spacing'));
  assert.ok(!ids('direct').includes('rice-transplant-age-and-spacing'));
  assert.ok(ids('direct').includes('rice-dsr-water-after-sowing'));
  assert.ok(!ids('transplant').includes('rice-dsr-water-after-sowing'));
  assert.ok(!ids('direct').includes('rice-early-weed-window'), 'transplant weed card is not shown to direct-seeded crops');
});

test('stage resolution follows variety and method (real advisor function)', () => {
  const ctx = load('farm-advisor.js', ['stageForCycle'], { globals: { FARM_KB: KB, diffDays: (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000) } });
  const start = '2026-07-01';
  const at = (cycle, days) => ctx.stageForCycle(Object.assign({ start }, rice(cycle)), new Date(Date.parse(start) + days * 86400000).toISOString().slice(0, 10)).id;
  assert.equal(at({}, 60), 'panicle-initiation');
  assert.equal(at({ variety: 'Kisan Basmati' }, 60), 'heading', 'short variety reaches heading sooner');
  assert.equal(at({ establishment: 'direct' }, 50), 'tillering', 'direct-seeded day 50 is still tillering');
  assert.equal(at({ establishment: 'direct' }, 10), 'establish');
});

test('engine stages, guide and schedule all follow the cycle (AI engine, climate timing, operations, planner use these)', () => {
  const direct = rice({ establishment: 'direct', variety: 'PK-1121 Aromatic' });
  const reference = KB.engineStagesFor('rice');
  const timed = KB.timedEngineStages(direct, reference);
  const labels = timed.map(s => s.label);
  assert.ok(!labels.includes('Nursery'), 'no nursery stage for a direct-seeded crop');
  assert.ok(labels.includes('Sowing and establishment') && !labels.includes('Transplant'));
  for (let i = 1; i < timed.length; i += 1) assert.ok(timed[i].start >= timed[i - 1].start || timed[i].label === 'Land Prep', `${timed[i].label} starts after ${timed[i - 1].label}`);
  const harvest = timed.find(s => s.label === 'Harvest');
  assert.ok(harvest.start > reference.find(s => s.label === 'Harvest').start, 'PK-1121 direct seeded harvests later than the reference');
  const guide = KB.timedGuide(direct, KB.fieldGuide('rice'));
  const ref = KB.fieldGuide('rice');
  assert.equal(guide.stages.find(s => s.id === 'tillering').start_day, 38);
  assert.equal(ref.stages.find(s => s.id === 'tillering').start_day, 18, 'the shared guide is not mutated');
  assert.equal(KB.timedGuide(rice({}), ref), ref, 'no variety or method: same object');
  const sched = KB.timedSchedule(direct, KB.scheduleFor('rice'));
  assert.equal(sched.duration.min, 126 + 20);
  assert.equal(sched.duration.max, 126 + 20 + 10);
  assert.ok(sched.tasks.some(t => t.id === 'rd-w1'));
  const transplanted = KB.timedSchedule(rice({ variety: 'Kisan Basmati' }), KB.scheduleFor('rice'));
  assert.equal(transplanted.duration.min, 94);
  assert.equal(KB.scheduleFor('rice').duration.min, 94, 'reference duration untouched');
});

test('operations builder uses the shifted schedule for a direct-seeded cycle', () => {
  const ops = { FARM_KB: KB };
  const sb = { console, FARM_KB: KB, window: ops, global: ops };
  sb.globalThis = sb; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(root, 'farm-operations.js'), 'utf8'), sb);
  const api = sb.FARM_OPERATIONS || ops.FARM_OPERATIONS;
  const build = cycle => api.buildTaskSpecs({ cropId: 'rice', cropName: 'Rice', cycle, schedule: KB.scheduleFor('rice'), record: KB.operationTemplate('rice'), guide: KB.getGuide('rice'), fieldGuide: KB.fieldGuide('rice'), soilProfiles: [], regionLabel: 'South Punjab' });
  const titles = specs => specs.map(t => `${t.title}`).join(' | ');
  assert.match(titles(build(rice({ establishment: 'direct', fields: [] }))), /Pre-emergence weed control/);
  assert.doesNotMatch(titles(build(rice({ fields: [] }))), /Pre-emergence weed control/);
});
