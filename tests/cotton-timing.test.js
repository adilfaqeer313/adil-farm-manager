'use strict';
// Cotton variety and establishment choices on a cycle (dataset 0.23.7), through the shared timing model also used for rice.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
// farm-knowledge-data.js is generated and git-ignored, so build it here for clean checkouts.
require('../scripts/build-knowledge-runtime.js')();
const sandbox = { console, setTimeout: () => 0, addEventListener() {}, navigator: { onLine: false } };
sandbox.window = sandbox;
vm.createContext(sandbox);
for (const file of ['farm-knowledge-data.js', 'farm-knowledge.js']) vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), sandbox, { filename: file });
const KB = sandbox.FARM_KB;
const cotton = cycle => Object.assign({ cropId: 'cotton', crop: 'Cotton' }, cycle);
const schedule = KB.scheduleFor('cotton');

test('cotton offers a variety list and a nursery establishment option, and no direct-seeded alternative', () => {
  const opts = KB.cycleOptions('cotton');
  assert.ok(opts, 'cotton needs a timing model for the shared choices');
  assert.ok(opts.varieties.includes('Cyto-124') && opts.varieties.length >= 18);
  assert.equal(opts.nursery, true);
  assert.equal(opts.direct, false);
  assert.equal(KB.cycleOptions('rice').nursery, false, 'rice must not gain the cotton option');
});

test('a cycle without choices keeps the reference calendar, and a chosen variety shifts nothing', () => {
  const base = KB.cycleTasks(cotton({}), schedule).map(t => [t.id, t.from, t.to]);
  assert.deepEqual(base, schedule.tasks.map(t => [t.id, t.from, t.to]));
  const chosen = KB.cycleTiming(cotton({ variety: 'Cyto-124' }));
  assert.equal(chosen.shift, 0);
  assert.equal(chosen.maturity, null, 'no days to ripen is stored for any cotton variety');
  assert.deepEqual(KB.cycleTasks(cotton({ variety: 'Cyto-124' }), schedule).map(t => [t.id, t.from, t.to]), base);
  const guide = KB.fieldGuide('cotton');
  assert.deepEqual(KB.timedGuide(cotton({ variety: 'Cyto-124' }), guide).stages.map(s => s.start_day), guide.stages.map(s => s.start_day));
});

test('nursery establishment swaps tasks but keeps every day count from the seed date', () => {
  const cycle = cotton({ establishment: 'nursery' });
  const timing = KB.cycleTiming(cycle);
  assert.equal(timing.method, 'nursery');
  assert.equal(timing.offset, 0);
  assert.equal(KB.timedDay(timing, 60), 60);
  const tasks = KB.cycleTasks(cycle, schedule);
  const ids = tasks.map(t => t.id);
  assert.ok(!ids.includes('c-i0') && !ids.includes('c-l2'), 'direct-sowing-only tasks are hidden');
  const transplant = tasks.find(t => t.id === 'c-n1');
  assert.deepEqual([transplant.from, transplant.to], [30, 45]);
  assert.equal(ids.length, schedule.tasks.length - 2 + schedule.nursery_transplant_tasks.length);
  const timed = KB.timedSchedule(cycle, schedule);
  assert.deepEqual(timed.tasks.map(t => t.id), ids, 'the timed schedule carries the nursery task list');
  const bands = x => (x.engineStages || x.engine_stages).map(s => [s.label, s.start, s.end]);
  assert.deepEqual(bands(timed), bands(schedule));
  assert.deepEqual(timed.duration, schedule.duration);
});

test('rice timing is unchanged by the nursery generalisation', () => {
  const rice = KB.get('rice');
  const direct = KB.cycleTiming({ cropId: 'rice', crop: 'Rice', establishment: 'direct' });
  assert.equal(direct.method, 'direct');
  assert.equal(direct.offset, 20);
  assert.equal(KB.cycleTiming({ cropId: 'rice', crop: 'Rice', establishment: 'nursery' }).method, 'default', 'rice has no nursery option');
  assert.deepEqual(KB.cycleTasks({ cropId: 'rice', crop: 'Rice' }, rice).map(t => [t.from, t.to]), rice.tasks.map(t => [t.from, t.to]));
});
