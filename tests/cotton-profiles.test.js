'use strict';
// Dataset 0.24.0: cotton cycle profiles (early, main, late), the sourced variety table, and profile-scoped prompts.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
require('../scripts/build-knowledge-runtime.js')(); // the generated runtime is gitignored; build it so a clean checkout (CI) can load it
const sandbox = { console, setTimeout: () => 0, addEventListener() {}, navigator: { onLine: false } };
sandbox.window = sandbox;
vm.createContext(sandbox);
for (const file of ['farm-knowledge-data.js', 'farm-knowledge.js']) vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), sandbox, { filename: file });
const KB = sandbox.FARM_KB;
const db = JSON.parse(fs.readFileSync(path.join(root, 'knowledge/crop-intelligence-database/villicus-crop-knowledge.json'), 'utf8'));
const cotton = db.crops.find(c => c.id === 'cotton').calendar_template;
const guide = db.field_guides.find(g => g.crop_id === 'cotton');
const sourceIds = new Set(db.external_sources.map(s => s.id));
const stageIds = new Set(guide.stages.map(s => s.id));
const cyc = (start, extra) => Object.assign({ cropId: 'cotton', crop: 'Cotton', start }, extra);
const profileOf = (start, extra) => KB.cycleTiming(cyc(start, extra)).profile;

test('the profile follows the sowing date and the boundaries are exact', () => {
  assert.equal(profileOf('2027-02-14'), '', 'before 15 February: no profile');
  assert.equal(profileOf('2027-02-15'), 'early');
  assert.equal(profileOf('2027-03-31'), 'early');
  assert.equal(profileOf('2027-04-01'), 'main');
  assert.equal(profileOf('2027-05-15'), 'main');
  assert.equal(profileOf('2027-05-16'), 'late');
  assert.equal(profileOf('2027-06-30'), 'late');
  assert.equal(profileOf('2027-07-01'), '', 'after June: no profile');
  assert.equal(profileOf(''), '', 'no sowing date: no profile');
});

test('an explicit cycle type wins over the date, and an unknown one falls back to the date', () => {
  assert.equal(profileOf('2027-05-20', { profile: 'main' }), 'main');
  assert.equal(profileOf('2027-03-01', { profile: 'late' }), 'late');
  assert.equal(profileOf('2027-03-01', { profile: 'nonsense' }), 'early');
  assert.equal(KB.cycleProfileOf(cyc('2027-03-10')).short, 'Early');
});

test('profiles do not move stage or task dates until a source supports shifts', () => {
  for (const start of ['2027-02-20', '2027-04-20', '2027-06-01']) {
    const timing = KB.cycleTiming(cyc(start));
    assert.equal(timing.shift, 0); assert.equal(timing.offset, 0); assert.equal(timing.shifts.length, 0);
    assert.equal(JSON.stringify(KB.cycleTasks(cyc(start), KB.get('cotton')).map(t => [t.from, t.to])), JSON.stringify(KB.get('cotton').tasks.map(t => [t.from, t.to])));
  }
  guide.timing_model.profiles.forEach(p => (p.stage_shifts || []).forEach(s => assert.ok((s.source_ids || []).length, `${p.id}: a stage shift needs a source`)));
});

test('a sourced profile shift reaches the guide, engine stages, schedule and tasks (main\'s rice helpers must not skip it)', () => {
  const g = KB.fieldGuide('cotton'), early = g.timing_model.profiles.find(p => p.id === 'early');
  early.stage_shifts = [{ from_day: 10, days: 5, source_ids: ['abbas-multan-early-late-planting-pjar-2021'] }];
  try {
    const c = cyc('2027-03-05');
    assert.equal(KB.cycleTiming(c).shifts.length, 1);
    const stages = [{ label: 'a', start: 0, end: 9 }, { label: 'b', start: 10, end: 30 }];
    const out = KB.timedEngineStages(c, stages);
    assert.equal(out[0].start, 0); assert.equal(out[1].start, 15); assert.equal(out[1].end, 35);
    const tg = KB.timedGuide(c, { stages: [{ start_day: 4 }, { start_day: 12 }] });
    assert.equal(tg.stages[0].start_day, 4); assert.equal(tg.stages[1].start_day, 17);
    const sched = KB.timedSchedule(c, { tasks: [{ from: 3, to: 4 }, { from: 20, to: 22 }], stages: [{ from: 0, to: 9 }, { from: 10, to: 40 }] });
    assert.equal(sched.stages[1].from, 15); assert.equal(sched.tasks[1].from, 25); assert.equal(sched.tasks[0].from, 3);
    assert.equal(KB.timedGuide(cyc('2027-04-20'), { stages: [{ start_day: 12 }] }).stages[0].start_day, 12, 'main profile has no shift');
  } finally { early.stage_shifts = []; }
});

test('timedDay applies profile stage shifts cumulatively from their start day', () => {
  const timing = { active: true, fromDay: Infinity, shift: 0, offset: 0, shifts: [{ from_day: 10, days: 5 }, { from_day: 40, days: -2 }] };
  assert.equal(KB.timedDay(timing, 5), 5);
  assert.equal(KB.timedDay(timing, 10), 15);
  assert.equal(KB.timedDay(timing, 39), 44);
  assert.equal(KB.timedDay(timing, 40), 43);
});

test('cycle options expose the profiles for cotton and leave rice unchanged', () => {
  const c = KB.cycleOptions('Cotton');
  assert.equal(JSON.stringify(c.profiles.map(p => p.id)), JSON.stringify(['early', 'main', 'late']));
  assert.equal(c.varietyShifts, false, 'cotton variety is recorded only');
  assert.ok(c.varieties.includes('FH-938') && c.varieties.length >= 50);
  const r = KB.cycleOptions('Rice');
  assert.equal(r.profiles.length, 0); assert.equal(r.varietyShifts, true); assert.equal(KB.cycleTiming({ cropId: 'rice', crop: 'Rice', start: '2027-06-20' }).profile, '');
});

test('profile windows are contiguous and every profile is sourced', () => {
  const ps = guide.timing_model.profiles;
  assert.deepEqual(ps.map(p => [p.id, p.sowing_from, p.sowing_to]), [['early', '02-15', '03-31'], ['main', '04-01', '05-15'], ['late', '05-16', '06-30']]);
  ps.forEach(p => {
    assert.ok(p.yield_context && p.conditions && p.insect_watch.length >= 2, p.id);
    [...p.source_ids, ...p.insect_watch.flatMap(w => w.source_ids)].forEach(id => assert.ok(sourceIds.has(id), `${p.id} cites unknown source ${id}`));
  });
});

test('profile-scoped prompts reach only their own cycle type', () => {
  const ctx = profile => ({ cropId: 'cotton', stageId: 'emergence', soil: KB.soilProfile(null), region: KB.regionContext({}), profile });
  const ids = profile => KB.matchFieldMoments(ctx(profile)).map(m => m.id);
  assert.ok(ids('early').includes('cotton-early-sown-jassid-thrips-and-vigour'));
  assert.ok(!ids('late').includes('cotton-early-sown-jassid-thrips-and-vigour'));
  assert.ok(ids('late').includes('cotton-late-sown-whitefly-thrips-pressure'));
  assert.ok(!ids('early').includes('cotton-late-sown-whitefly-thrips-pressure'));
  assert.ok(!ids('').includes('cotton-early-sown-jassid-thrips-and-vigour') && !ids('').includes('cotton-late-sown-whitefly-thrips-pressure'));
  const pre = profile => KB.matchFieldMoments(Object.assign(ctx(profile), { stageId: 'pre-sow' })).map(m => m.id);
  ['', 'early', 'main', 'late'].forEach(p => {
    assert.ok(pre(p).includes('cotton-seed-source-check-approval-and-traits'), 'seed check shows for every cycle type: ' + p);
    assert.ok(pre(p).includes('cotton-herbicide-tolerant-trait-verify-before-use'));
  });
  assert.ok(pre('early').includes('cotton-early-sown-soil-warmth-and-leaf-curl-window') && !pre('main').includes('cotton-early-sown-soil-warmth-and-leaf-curl-window'));
});

const newMoments = db.field_moments.filter(m => m.crop_id === 'cotton' && (m.cycle_profiles || /^cotton-(seed-source|herbicide-tolerant|bollworm-)/.test(m.id) || m.id === 'cotton-main-sown-sucking-pest-calendar'));

test('new prompts reference real stages and sources and carry a profile or are cycle-wide on purpose', () => {
  assert.ok(newMoments.length >= 9, 'found ' + newMoments.length);
  newMoments.forEach(m => {
    m.stage_ids.forEach(s => assert.ok(stageIds.has(s), `${m.id}: stage ${s}`));
    m.source_ids.forEach(s => assert.ok(sourceIds.has(s), `${m.id}: source ${s}`));
    (m.cycle_profiles || []).forEach(p => assert.ok(['early', 'main', 'late'].includes(p), `${m.id}: profile ${p}`));
    ['title', 'trigger', 'check', 'do', 'avoid', 'why'].forEach(k => assert.ok(String(m[k]).length > 20, `${m.id}.${k}`));
  });
});

test('new cotton text gives no product, dose or price, and uses the herbicide trait only as a variety trait', () => {
  const dose = /\b\d+(\.\d+)?\s*(ml|g|kg|l|litres?|liters?|gm)\s*(\/|per)\s*(acre|ha|hectare|kanal|litre|liter|l|100)/i;
  const money = /\b(rs\.?|pkr|rupees?)\s*\d|\d\s*(rs|pkr)\b/i;
  const text = [newMoments.map(m => [m.title, m.trigger, m.check, m.do, m.avoid, m.why].join(' ')).join(' '), JSON.stringify(guide.timing_model)].join(' ');
  assert.ok(!dose.test(text), 'dose-like text'); assert.ok(!money.test(text), 'price-like text');
  assert.ok(!/glyphosate/i.test(text), 'prompts and profiles must not name the herbicide');
});

test('variety table: official rows match the Punjab table, every claim is sourced, unverified lines stay unverified', () => {
  const rows = cotton.variety_table, by = n => rows.find(r => r.name === n);
  assert.equal(new Set(rows.map(r => r.name)).size, rows.length, 'names unique');
  const official = { 'FH-938': [2023, [40, 50], 42.1], 'MNH-1016': [2021, [40, 50], 43.0], 'FH-Anmol': [2021, [40, 50], 42.0], 'FH-Super Cotton-17': [2021, [40, 50], 42.0], 'FH-492': [2021, [40, 50], 42.3], 'FH-142': [2013, [35, 40], 40.0] };
  Object.entries(official).forEach(([n, [y, yl, got]]) => {
    const r = by(n); assert.ok(r, n + ' missing'); assert.equal(r.year, y); assert.deepEqual(r.official_table.yieldMnd, yl); assert.equal(r.official_table.gotPct, got); assert.equal(r.official_table.source_id, 'agripunjab-cotton-variety-table');
  });
  assert.equal(by('FH-938').official_table.sowing, '1st April to 31st May'); assert.equal(by('FH-142').official_table.sowing, '15th April-31st May');
  rows.forEach(r => {
    r.traits.forEach(t => { assert.ok(sourceIds.has(t.source_id), `${r.name}: ${t.source_id}`); assert.ok(t.report.length > 10); });
    if (r.official_table) assert.ok(sourceIds.has(r.official_table.source_id));
    assert.ok(r.approval_status && r.bt_status, r.name);
  });
  ['SS-102', 'Cyto-23', 'Cyto-24', 'Cyto-547', 'FH-888', 'MR-22', 'FH-1148'].forEach(n => {
    const r = by(n); assert.ok(r, n + ' missing');
    assert.equal(r.user_report.verified, false); assert.deepEqual(r.traits, [], 'no invented traits for ' + n); assert.match(r.approval_status, /No record/);
  });
  ['CKC-1', 'CKC-3', 'CKC-5', 'CKC-6', 'CEMB-AAS3'].forEach(n => assert.match(by(n).bt_status, /herbicide tolerance/));
  assert.ok(KB.cycleOptions('Cotton').varieties.includes('SS-102'), 'farmer-reported lines can still be recorded on a cycle');
});

test('release metadata', () => {
  const [a, b, c] = db.dataset.version.split('.').map(Number);
  assert.ok(a > 0 || b > 24 || (b === 24 && c >= 0), db.dataset.version);
  assert.ok(db.known_gaps.some(g => /stage days by sowing date/.test(g)) && db.known_gaps.some(g => /SS-102/.test(g)));
});
