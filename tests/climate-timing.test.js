const test = require('node:test');
const assert = require('node:assert/strict');
const CLIMATE = require('../climate-timing.js');

function archivePayload(start, end, valueForDate = () => 20) {
  const time = [];
  const startDate = new Date(start + 'T00:00:00Z'), endDate = new Date(end + 'T00:00:00Z');
  for (let day = new Date(startDate); day <= endDate; day.setUTCDate(day.getUTCDate() + 1)) time.push(day.toISOString().slice(0, 10));
  return {
    latitude: 29.4, longitude: 71.7, timezone: 'Asia/Karachi',
    daily: {
      time,
      temperature_2m_max: time.map(date => valueForDate(date).max),
      temperature_2m_min: time.map(date => valueForDate(date).min),
      precipitation_sum: time.map(date => valueForDate(date).rain)
    }
  };
}

test('archive range excludes the recent archive update lag and retains spare seasons', () => {
  assert.deepEqual(CLIMATE.archiveRange(10, '2026-11-26'), { start: '2014-11-20', end: '2026-11-20' });
});

test('archive URL uses ERA5-Land daily fields and validates farm coordinates', () => {
  const url = new URL(CLIMATE.archiveUrl(29.4, 71.7, 10, '2026-11-26'));
  assert.equal(url.origin, 'https://archive-api.open-meteo.com');
  assert.equal(url.searchParams.get('models'), 'era5_land');
  assert.equal(url.searchParams.get('timezone'), 'auto');
  assert.equal(url.searchParams.get('daily'), 'temperature_2m_max,temperature_2m_min,precipitation_sum');
  assert.equal(CLIMATE.validCoordinates(null, null), false);
  assert.throws(() => CLIMATE.archiveUrl(95, 0, 10, '2026-11-26'), /valid farm coordinates/i);
});

test('historical archive parser rejects misaligned, invalid, duplicate, and unordered daily rows', () => {
  assert.equal(CLIMATE.normalizeArchive(archivePayload('2024-01-01', '2024-01-02')).rows.length, 2);
  const mismatch = archivePayload('2024-01-01', '2024-01-02');
  mismatch.daily.precipitation_sum.pop();
  assert.throws(() => CLIMATE.normalizeArchive(mismatch), /incomplete precipitation_sum/i);
  const unordered = archivePayload('2024-01-01', '2024-01-02');
  unordered.daily.time.reverse();
  assert.throws(() => CLIMATE.normalizeArchive(unordered), /out of order/i);
  const invalid = archivePayload('2024-01-01', '2024-01-01');
  invalid.daily.temperature_2m_max[0] = 'not-a-number';
  assert.throws(() => CLIMATE.normalizeArchive(invalid), /invalid value/i);
});

test('explicit archive request stores reusable daily data by rounded coordinates and period', async () => {
  const values = new Map(), storage = { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value) };
  let requested = '';
  const record = await CLIMATE.fetchArchive({
    latitude: 29.4001, longitude: 71.7001, years: 10, today: '2026-11-26', storage,
    now: new Date('2026-11-26T00:00:00Z'),
    fetchImpl: async url => { requested = url; return { ok: true, json: async () => archivePayload('2024-01-01', '2024-01-02') }; }
  });
  assert.match(requested, /models=era5_land/);
  assert.equal(record.rows.length, 2);
  assert.equal(record.requestedLatitude, '29.400');
  assert.equal(CLIMATE.readCache(29.4002, 71.7002, 10, storage).endDate, '2024-01-02');
  assert.equal(CLIMATE.cacheAgeDays(record, new Date('2026-11-27T00:00:00Z')), 1);
  await assert.rejects(CLIMATE.fetchArchive({ latitude: 1, longitude: 2, years: 15, fetchImpl: async () => { throw new Error('must not be called'); } }), /10, 20, or 30/);
});

test('climate cache keeps one archive and leaves unrelated local settings intact', () => {
  const entries = new Map([
    ['villicus_climate_archive_v1:old', 'large old archive'],
    ['afm_settings', '{"farmName":"Farm"}']
  ]);
  const storage = {
    get length() { return entries.size; },
    key(index) { return [...entries.keys()][index] || null; },
    getItem(key) { return entries.get(key) || null; },
    setItem(key, value) { entries.set(key, String(value)); },
    removeItem(key) { entries.delete(key); }
  };
  const record = CLIMATE.normalizeArchive(archivePayload('2024-01-01', '2024-01-01'));
  CLIMATE.writeCache(29.4, 71.7, 10, record, storage, new Date('2026-11-26T00:00:00Z'));
  assert.equal(entries.has('villicus_climate_archive_v1:old'), false);
  assert.equal(entries.has('afm_settings'), true);
  assert.ok(CLIMATE.readCache(29.4, 71.7, 10, storage));
});

test('stage overlays use the chosen crop guide anchors and summarize matched past seasons', () => {
  const data = CLIMATE.normalizeArchive(archivePayload('2021-01-01', '2026-12-31', date => {
    const year = Number(date.slice(0, 4));
    return { max: year - 2000, min: year - 2010, rain: 1 };
  }));
  const guide = { stages: [
    { id: 'establishment', name: 'Establishment', start_day: 0 },
    { id: 'flowering', name: 'Flowering', start_day: 2 },
    { id: 'harvest', name: 'Harvest', start_day: 5 }
  ] };
  const rows = CLIMATE.getStageHistory(data, guide, '2024-04-10', 3);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].startDay, 0);
  assert.equal(rows[0].endDay, 1);
  assert.equal(rows[0].seasonCount, 3);
  assert.equal(rows[0].medianTmax, 25);
  assert.equal(rows[0].medianTmin, 15);
  assert.equal(rows[0].medianRain, 2);
  assert.equal(rows[2].checkpointOnly, true);
  assert.equal(rows[2].startDay, 5);
});

test('GDD requires a supported, source-selected model and obeys its ceiling rule', () => {
  const rows = [
    { date: '2026-01-01', tmax: 20, tmin: 10 }, // 15 mean - base 4 = 11
    { date: '2026-01-02', tmax: 34, tmin: 20 }, // daily max over ceiling = 0
    { date: '2026-01-03', tmax: 2, tmin: -2 }   // below base = 0
  ];
  const result = CLIMATE.calculateGdd(rows, { base_c: 4, ceiling_c: 32.7, method: 'daily_mean_minus_base_zero_if_max_above_ceiling' }, '2026-01-01', '2026-01-03');
  assert.deepEqual(result, { total: 11, days: 3, method: 'daily_mean_minus_base_zero_if_max_above_ceiling', baseC: 4, ceilingC: 32.7 });
  assert.throws(() => CLIMATE.calculateGdd(rows, { base_c: 4, ceiling_c: 32.7, method: 'guess-a-threshold' }, '2026-01-01', '2026-01-03'), /not supported/i);
  assert.throws(() => CLIMATE.calculateGdd(rows.slice(0, 1), { base_c: 4, ceiling_c: 32.7, method: 'daily_mean_minus_base_zero_if_max_above_ceiling' }, '2026-01-01', '2026-01-03'), /covers 1 of 3/i);
});

test('CMIP6 projection request is bounded, requests all models, and parser keeps model arrays separate', () => {
  const url = new URL(CLIMATE.projectionUrl(29.4, 71.7, 1991, 2036));
  assert.equal(url.origin, 'https://climate-api.open-meteo.com');
  assert.equal(url.pathname, '/v1/climate');
  assert.equal(url.searchParams.get('models').split(',').length, 7);
  assert.equal(url.searchParams.get('daily'), 'temperature_2m_max');
  assert.throws(() => CLIMATE.projectionUrl(29.4, 71.7, 1991, 2051), /1950–2050/);
  const daily = { time: ['2026-01-01', '2026-01-02'] };
  CLIMATE.CLIMATE_MODELS.forEach((model, index) => { daily[`temperature_2m_max_${model}`] = [30 + index, 31 + index]; });
  const parsed = CLIMATE.normalizeProjection({ latitude: 29.4, longitude: 71.7, timezone: 'Asia/Karachi', daily });
  assert.equal(parsed.modelCount, 7);
  assert.deepEqual(parsed.models[2].rows.map(row => row.tmax), [32, 33]);
  daily.temperature_2m_max_CMCC_CM2_VHR4 = [30];
  assert.equal(CLIMATE.normalizeProjection({ daily }).modelCount, 6, 'one incomplete model is omitted while the remaining model spread remains usable');
});

test('sowing-window assessment reports historical exposure frequency and multi-model shift separately', () => {
  const archive = CLIMATE.normalizeArchive(archivePayload('2019-01-01', '2026-12-31', date => {
    const year = Number(date.slice(0, 4));
    return { max: year === 2020 || year === 2022 || year === 2023 ? 32 : 31, min: 10, rain: 0 };
  }));
  const guide = { stages: [
    { id: 'reproductive', name: 'Reproductive stage', start_day: 0 },
    { id: 'harvest', name: 'Harvest', start_day: 3 }
  ] };
  const times = [], first = new Date('1991-01-01T00:00:00Z'), last = new Date('2036-12-31T00:00:00Z');
  for (let day = new Date(first); day <= last; day.setUTCDate(day.getUTCDate() + 1)) times.push(day.toISOString().slice(0, 10));
  const models = CLIMATE.CLIMATE_MODELS.map(id => ({ id, rows: times.map(date => ({
    date,
    tmax: Number(date.slice(0, 4)) >= 2024 && date >= `${date.slice(0, 4)}-11-01` && date <= `${date.slice(0, 4)}-11-04` ? 33 : 31
  })) }));
  const projection = { models, modelCount: models.length };
  const window = {
    id: 'test-window', candidate_month_days: ['11-01', '11-16'], preferred_month_days: ['11-01', '11-16'],
    hazard_rules: [{ id: 'hot', stage_id: 'reproductive', metric: 'tmax_c', operator: 'gte', threshold_c: 32, event: 'any_day', label: 'Hot exposure' }],
    projection: { baseline_start_year: 2000, baseline_end_year: 2002, future_years: 3 }
  };
  const result = CLIMATE.buildSowingWindowAssessment(archive, projection, guide, window, { currentYear: 2024, futureStartYear: 2024 });
  assert.equal(result.candidates[0].hazards[0].historical.eventSeasons, 3);
  assert.equal(result.candidates[0].hazards[0].historical.seasons, 8);
  assert.equal(result.candidates[0].hazards[0].projection.baselineFrequency, 0);
  assert.equal(result.candidates[0].hazards[0].projection.futureFrequency, 1);
  assert.equal(result.candidates[0].hazards[0].projection.modelsIncreasing, 7);
  assert.equal(result.rankBasis, 'cmip6_near_future');
  assert.equal(result.candidates[0].rank, 2, 'the higher near-future modeled hazard date ranks lower');
  assert.equal(result.candidates[1].rank, 1, 'the lower near-future modeled hazard date ranks first');
  assert.equal(result.candidates[1].historicalRank, result.candidates[0].historicalRank, 'the historical comparison remains separately visible');
});

test('a crop without a sourced stage threshold gets no safe/risky weather score or sow-date rank', () => {
  const archive = CLIMATE.normalizeArchive(archivePayload('2019-01-01', '2026-12-31', () => ({ max: 48, min: 25, rain: 0 })));
  const guide = { stages: [{ id: 'flowering', name: 'Flowering', start_day: 0 }, { id: 'harvest', name: 'Harvest', start_day: 8 }] };
  const window = {
    id: 'unclassified-window', candidate_month_days: ['03-01', '03-15'], preferred_month_days: ['03-01'],
    hazard_rules: [], projection: { baseline_start_year: 2000, baseline_end_year: 2002, future_years: 3 },
    transfer_limit: 'No source-reviewed crop-stage temperature threshold is available for this crop/region.'
  };
  const result = CLIMATE.buildSowingWindowAssessment(archive, null, guide, window, { currentYear: 2026, futureStartYear: 2026 });
  assert.deepEqual(result.candidates.map(row => row.hazards), [[], []]);
  assert.ok(result.candidates.every(row => row.historicalScore === null && row.futureScore === null && row.rank === null));
  const profile = { id: 'unclassified-crop', region_id: 'PK-PB-SP', status: 'regional_calendar_no_validated_temperature_threshold', source_ids: [], sowing_windows: [window] };
  const decision = CLIMATE.buildDecisionSupport(archive, guide, '2026-03-01', '2026-03-05', profile, null, 3);
  assert.deepEqual(decision.hazards, []);
  assert.equal(decision.localCandidate, null);
});

test('decision support turns the selected anchor into phase checkpoints and source-bounded climate KPIs', () => {
  const hotYears = new Set([2020, 2022, 2023]);
  const archive = CLIMATE.normalizeArchive(archivePayload('2017-01-01', '2027-12-31', date => {
    const year = Number(date.slice(0, 4));
    const anchorYear = Number(date.slice(5, 7)) >= 11 ? year : year - 1;
    const day = Math.floor((new Date(date + 'T00:00:00Z') - new Date(`${anchorYear}-11-01T00:00:00Z`)) / 86400000);
    return { max: hotYears.has(anchorYear) && day >= 78 && day <= 95 ? 34 : 25, min: 11, rain: 1 };
  }));
  const guide = { stages: [
    { id: 'pre-sow', name: 'Pre-sowing', start_day: -14, trigger: 'Field is workable.', objective: 'Prepare a level seedbed.', avoid: 'Do not work wet clay.', small_win: 'Test seed germination.', tasks: [{ day: -10, title: 'Test seed', action: 'Count a representative sample.', check: 'Record the germination result.' }] },
    { id: 'sowing', name: 'Sowing and emergence', start_day: 0, tasks: [{ day: 0, title: 'Inspect first pass', action: 'Check seed depth.', check: 'Correct depth before continuing.' }] },
    { id: 'stem', name: 'Stem elongation', start_day: 42, objective: 'Protect an even crop.', trigger: 'Check crop and root-zone moisture.', avoid: 'Do not irrigate by date alone.', small_win: 'Walk three field zones.', tasks: [{ day: 44, title: 'Check moisture', action: 'Inspect root-zone moisture in three zones.', check: 'Record the field variation.' }] },
    { id: 'heading', name: 'Heading and flowering', start_day: 78, tasks: [{ day: 80, title: 'Confirm heading', action: 'Check the crop stage in the field.', check: 'Record the observed date.' }] },
    { id: 'grain-fill', name: 'Grain filling', start_day: 96, tasks: [] }
  ] };
  const rule = { id: 'heat', stage_id: 'heading', metric: 'tmax_c', operator: 'gte', threshold_c: 32, event: 'any_day', label: 'Heading heat marker', interpretation: 'A source exposure marker, not a validated injury threshold.', source_ids: ['local-trial'] };
  const profile = { id: 'local-wheat', region_id: 'PK-PB-SP', source_ids: ['local-trial'], sowing_windows: [{ hazard_rules: [rule] }] };
  const assessment = {
    selectedSowDate: '2026-11-01',
    result: { rankBasis: 'cmip6_near_future', candidates: [{ monthDay: '11-01', supported: true, rank: 1, historicalRank: 1, futureScore: 0.2, historicalScore: 0.2 }] },
    selected: { baselineYears: [1991, 2020], futureYears: [2026, 2035], candidates: [{ monthDay: '11-01', hazards: [{ ruleId: 'heat', projection: { models: 7, modelsIncreasing: 5, baselineFrequency: 0.2, futureFrequency: 0.4, modelChanges: [{ change: 0.2 }, { change: 0.1 }, { change: 0.1 }, { change: 0 }, { change: 0 }, { change: -0.1 }, { change: 0 }] } }] }] }
  };
  const result = CLIMATE.buildDecisionSupport(archive, guide, '2026-11-01', '2026-12-16', profile, assessment, 10);
  assert.equal(result.elapsed, 45);
  assert.equal(result.activeStage.id, 'stem');
  assert.equal(result.nextStage.id, 'heading');
  assert.equal(result.stageHistory.seasonCount, 10);
  assert.equal(result.hazards[0].historical.eventSeasons, 3);
  assert.equal(result.hazards[0].projected.futureFrequency, 0.4);
  assert.match(result.hazards[0].direction, /5 of 7 models increase/);
  assert.equal(result.localCandidate.rank, 1);
  assert.equal(result.upcomingTasks[0].title, 'Confirm heading');
  assert.equal(result.previousTasks[0].title, 'Check moisture');

  const untestedDate = CLIMATE.buildDecisionSupport(archive, guide, '2026-11-02', '2026-12-16', profile, assessment, 10);
  assert.equal(untestedDate.localCandidate, null, 'dates outside the source-listed preferred dates are not given a comparative rank');
  assert.equal(untestedDate.selectedDateAnalyzed, false, 'model results for another sowing date are not reused');

  const priorAdvisor = global.FARM_ADVISOR;
  const forecastDays = Array.from({ length: 7 }, (_, index) => {
    const date = new Date('2026-12-16T00:00:00Z'); date.setUTCDate(date.getUTCDate() + index);
    return { date: date.toISOString().slice(0, 10), tmax: 33, tmin: 12, rain: 1 };
  });
  global.FARM_ADVISOR = { weatherSnapshot: () => ({ ok: true, days: forecastDays }) };
  try {
    const nearTerm = CLIMATE.buildDecisionSupport(archive, guide, '2026-09-29', '2026-12-16', profile, null, 10);
    assert.equal(nearTerm.activeStage.id, 'heading');
    assert.equal(nearTerm.forecastSummary.days, 7);
    assert.equal(nearTerm.forecastSummary.totalRain, 7);
    assert.equal(nearTerm.hazards[0].forecastStageDays, 7);
    assert.equal(nearTerm.hazards[0].forecastExposureDays, 7, 'the source marker is compared to forecast days only when the guide phase overlaps');
  } finally {
    if (priorAdvisor === undefined) delete global.FARM_ADVISOR;
    else global.FARM_ADVISOR = priorAdvisor;
  }
});

test('hazard frequency rejects unsupported metrics and cache stores a compact summary only', () => {
  const rows = [{ date: '2020-11-01', tmax: 35 }, { date: '2020-11-02', tmax: 25 }];
  const band = { startDay: 0, endDay: 1 };
  assert.equal(CLIMATE.hazardFrequency(rows, '11-01', band, { metric: 'rain', operator: 'gte', event: 'any_day', threshold_c: 32 }, 2020, 2020), null);
  const entries = new Map(), storage = { getItem: key => entries.get(key) || null, setItem: (key, value) => entries.set(key, String(value)) };
  const profile = { id: 'wheat-south-punjab', sowing_windows: [{ id: 'window', candidate_month_days: ['11-01'] }] }, guide = { stages: [{ id: 'reproductive', name: 'Reproductive', start_day: 0 }] };
  const summary = { profileId: profile.id, result: { candidates: [{ monthDay: '11-01', hazards: [{ historical: { frequency: 0.5 } }] }] } };
  CLIMATE.writeWindowCache(29.4, 71.7, profile, guide, 10, 2026, summary, storage);
  const saved = CLIMATE.readWindowCache(29.4, 71.7, profile, guide, 10, 2026, storage);
  assert.equal(saved.result.candidates[0].hazards[0].historical.frequency, 0.5);
  assert.equal(JSON.stringify(saved).includes('temperature_2m_max_CMCC'), false);
});

test('page finds farm settings and active cycles that live in top-level const/let (not on window)', () => {
  // Mirrors the app: FARM_SETTINGS (const) and S (let) are lexical globals, not window properties.
  const vm = require('node:vm'), fs = require('node:fs');
  const code = fs.readFileSync(require.resolve('../climate-timing.js'), 'utf8');
  const context = { console, Date, Math, Number, String, Array, URLSearchParams, JSON, Error, Infinity, isFinite: Number.isFinite };
  context.globalThis = context; vm.createContext(context);
  vm.runInContext(`
    const FARM_SETTINGS = { get: key => { const s = { latitude: 30.7, longitude: 70.65, locationName: 'Taunsa Sharif' }; return key ? s[key] : Object.assign({}, s); } };
    let S = { cycles: [{ id: 'c1', crop: 'Cotton', cropId: 'cotton', start: '2026-10-01', status: 'active' }] };
  `, context);
  vm.runInContext(code.replace(/\(typeof window !== 'undefined' \? window : globalThis\)\);?\s*$/, 'globalThis);'), context);
  const api = context.FARM_CLIMATE_TIMING;
  assert.ok(api, 'module registered');
  const el = { innerHTML: '' };
  context.document = undefined;
  api.renderPage(el);
  assert.ok(!el.innerHTML.includes('Not set. Add coordinates'), 'saved coordinates must be detected');
  assert.ok(el.innerHTML.includes('Taunsa Sharif'), 'saved location name is shown');
  assert.ok(el.innerHTML.includes('Cotton · 2026-10-01'), 'active cycle is offered');
  assert.ok(!/<button[^>]*disabled[^>]*>(Load|Refresh) historical weather/.test(el.innerHTML), 'load button is enabled');
});

test('Content-Security-Policy allows the Open-Meteo archive and climate hosts', () => {
  const html = require('node:fs').readFileSync(require.resolve('../index.html'), 'utf8');
  const csp = /Content-Security-Policy" content="([^"]+)"/.exec(html)[1];
  const connect = /connect-src ([^;]+)/.exec(csp)[1];
  assert.ok(connect.includes('https://archive-api.open-meteo.com'));
  assert.ok(connect.includes('https://climate-api.open-meteo.com'));
});

function rangeFetch(log, behaviour) {
  return async url => {
    const q = new URL(url).searchParams; log.push([q.get('start_date'), q.get('end_date')]);
    const special = behaviour && behaviour(log.length);
    if (special) return special;
    return { ok: true, status: 200, json: async () => archivePayload(q.get('start_date'), q.get('end_date'), () => ({ max: 30, min: 15, rain: 0 })) };
  };
}
const memoryStorage = () => { const m = new Map(); return { get length() { return m.size; }, key: i => [...m.keys()][i], getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; };

test('long histories are fetched in contiguous chunks and merged into one archive', async () => {
  const log = [], waits = [];
  const record = await CLIMATE.fetchArchive({ latitude: 30.7, longitude: 70.6, years: 30, today: '2026-12-16', storage: memoryStorage(), sleep: async ms => waits.push(ms), fetchImpl: rangeFetch(log) });
  const range = CLIMATE.archiveRange(30, '2026-12-16');
  assert.equal(log.length, 3);
  assert.equal(log[0][0], range.start); assert.equal(log[2][1], range.end);
  for (let i = 1; i < log.length; i++) { const d = new Date(log[i - 1][1] + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); assert.equal(log[i][0], d.toISOString().slice(0, 10)); }
  assert.equal(record.startDate, range.start); assert.equal(record.endDate, range.end);
  assert.equal(waits.length, 2, 'requests are spaced out');
  const single = []; await CLIMATE.fetchArchive({ latitude: 30.7, longitude: 70.6, years: 10, today: '2026-12-16', storage: memoryStorage(), fetchImpl: rangeFetch(single) });
  assert.equal(single.length, 1, '10 years stays one request');
});

test('a per-minute 429 is waited out and retried', async () => {
  const log = [], waits = [], notes = [];
  const record = await CLIMATE.fetchArchive({ latitude: 30.7, longitude: 70.6, years: 10, today: '2026-12-16', storage: memoryStorage(), sleep: async ms => waits.push(ms), onStatus: m => notes.push(m),
    fetchImpl: rangeFetch(log, n => n === 1 ? { ok: false, status: 429, json: async () => ({ error: true, reason: 'Minutely API request limit exceeded. Please try again in one minute.' }) } : null) });
  assert.equal(log.length, 2); assert.equal(waits[0] >= 60000, true); assert.ok(notes.some(m => /slow down/.test(m))); assert.ok(record.rows.length > 0);
});

test('hourly or daily 429 is not retried and explains the limit', async () => {
  const log = [];
  await assert.rejects(CLIMATE.fetchArchive({ latitude: 30.7, longitude: 70.6, years: 30, today: '2026-12-16', storage: memoryStorage(), sleep: async () => {},
    fetchImpl: rangeFetch(log, () => ({ ok: false, status: 429, json: async () => ({ error: true, reason: 'Hourly API request limit exceeded. Please try again in the next hour.' }) })) }),
    /rate-limiting[\s\S]*Hourly API request limit exceeded[\s\S]*10 years/);
  assert.equal(log.length, 1);
});
