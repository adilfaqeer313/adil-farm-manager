/* Climate timing: user-requested historical weather analysis, cached for offline use.
   Climate values are descriptive unless a region- and crop-matched profile says more. */
(function (global) {
  'use strict';

  const CACHE_KEY = 'villicus_climate_archive_v1';
  const WINDOW_CACHE_KEY = 'villicus_climate_window_v1';
  const CLIMATE_MODELS = ['CMCC_CM2_VHR4', 'FGOALS_f3_H', 'HiRAM_SIT_HR', 'MRI_AGCM3_2_S', 'EC_Earth3P_HR', 'MPI_ESM1_2_XR', 'NICAM16_8S'];
  const CACHE_MAX_AGE_DAYS = 30;
  const state = { cropId: '', cycleId: '', sowDate: '', years: 10, gddResult: null, windowResult: null, scenarios: [] };

  function todayDate() {
    try { if (typeof global.todayStr === 'function') { const value = global.todayStr(); if (validDate(value)) return value; } } catch (_) { /* non-critical: ignored */ }
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function validDate(value) {
    const text = String(value || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
    const d = new Date(text + 'T00:00:00Z');
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === text;
  }
  function isoDate(date) { return date.toISOString().slice(0, 10); }
  function addDays(dateText, count) {
    const d = new Date(dateText + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + Number(count || 0));
    return isoDate(d);
  }
  function subtractYears(dateText, count) {
    const d = new Date(dateText + 'T00:00:00Z');
    const month = d.getUTCMonth(), day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCFullYear(d.getUTCFullYear() - Number(count || 0));
    d.setUTCMonth(month);
    d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), month + 1, 0)).getUTCDate()));
    return isoDate(d);
  }
  function validCoordinates(latitude, longitude) {
    if (latitude == null || longitude == null || latitude === '' || longitude === '') return false;
    const lat = Number(latitude), lon = Number(longitude);
    return Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
  }
  function roundedCoordinate(value) { return (Math.round(Number(value) * 1000) / 1000).toFixed(3); }
  function archiveRange(years, today) {
    const end = addDays(String(today || todayDate()), -6);
    // Two spare seasons cover pre-sowing and long-duration crop-stage windows.
    return { start: subtractYears(end, Number(years) + 2), end };
  }
  function archiveUrl(latitude, longitude, years, today) {
    if (!validCoordinates(latitude, longitude)) throw new Error('Set valid farm coordinates in Settings before requesting climate history.');
    const range = archiveRange(years, today);
    const query = new URLSearchParams({
      latitude: String(Number(latitude)), longitude: String(Number(longitude)),
      start_date: range.start, end_date: range.end,
      daily: 'temperature_2m_max,temperature_2m_min,precipitation_sum',
      timezone: 'auto', models: 'era5_land', temperature_unit: 'celsius', precipitation_unit: 'mm'
    });
    return `https://archive-api.open-meteo.com/v1/archive?${query.toString()}`;
  }
  function normalizeArchive(payload) {
    const daily = payload && payload.daily;
    if (!daily || !Array.isArray(daily.time) || !daily.time.length) throw new Error('Historical weather response has no daily rows.');
    const keys = ['temperature_2m_max', 'temperature_2m_min', 'precipitation_sum'];
    for (const key of keys) if (!Array.isArray(daily[key]) || daily[key].length !== daily.time.length) throw new Error(`Historical weather response has incomplete ${key} values.`);
    if (daily.time.length > 13000) throw new Error('Historical weather response is larger than the supported archive size.');
    let previous = '';
    const rows = daily.time.map((date, i) => {
      if (!validDate(date) || (previous && date <= previous)) throw new Error('Historical weather dates are invalid, repeated, or out of order.');
      previous = date;
      const value = key => daily[key][i] == null ? null : Number(daily[key][i]);
      const tmax = value(keys[0]), tmin = value(keys[1]), rain = value(keys[2]);
      if ([tmax, tmin, rain].some(x => x !== null && !Number.isFinite(x))) throw new Error(`Historical weather contains an invalid value for ${date}.`);
      return { date, tmax, tmin, rain };
    });
    return {
      rows, startDate: rows[0].date, endDate: rows[rows.length - 1].date,
      timezone: String(payload.timezone || 'not reported'),
      latitude: Number.isFinite(Number(payload.latitude)) ? Number(payload.latitude) : null,
      longitude: Number.isFinite(Number(payload.longitude)) ? Number(payload.longitude) : null,
      model: 'era5_land'
    };
  }
  function cacheKey(latitude, longitude, years) {
    return `${CACHE_KEY}:${roundedCoordinate(latitude)}:${roundedCoordinate(longitude)}:${Number(years)}`;
  }
  function readCache(latitude, longitude, years, storage) {
    try {
      const source = storage || global.localStorage;
      const record = JSON.parse(source.getItem(cacheKey(latitude, longitude, years)) || 'null');
      if (!record || !Array.isArray(record.rows) || !record.rows.length) return null;
      return record;
    } catch (_) { return null; }
  }
  function writeCache(latitude, longitude, years, archive, storage, now) {
    const source = storage || global.localStorage;
    const key = cacheKey(latitude, longitude, years);
    const record = Object.assign({}, archive, {
      requestedYears: Number(years), fetchedAt: (now || new Date()).toISOString(),
      requestedLatitude: roundedCoordinate(latitude), requestedLongitude: roundedCoordinate(longitude)
    });
    try {
      // Keep at most one archive package: 30-year daily records are large on phones.
      for (let i = (Number(source.length) || 0) - 1; i >= 0; i--) {
        const oldKey = source.key(i);
        if (oldKey && oldKey.startsWith(`${CACHE_KEY}:`) && oldKey !== key) source.removeItem(oldKey);
      }
      source.setItem(key, JSON.stringify(record)); return record;
    }
    catch (_) { throw new Error('Climate history was fetched but could not be cached. Free space in this browser or device and try again.'); }
  }
  function cacheAgeDays(record, now) {
    const fetched = new Date(record && record.fetchedAt || '');
    if (!Number.isFinite(fetched.getTime())) return Infinity;
    return Math.max(0, Math.floor(((now || new Date()) - fetched) / 86400000));
  }
  // Open-Meteo's free tier weights a request by variables x days, so one 30-year call counts as
  // hundreds of "API calls" against a 600/minute, 5,000/hour, 10,000/day limit that is shared by
  // everyone behind the same IP (mobile carriers share addresses). Long histories are therefore
  // fetched in a few smaller chunks, spaced out, and a minute-limit 429 is waited out and retried.
  const ARCHIVE_CHUNK_YEARS = 13, CHUNK_GAP_MS = 2000, RATE_LIMIT_WAIT_MS = 65000, RATE_LIMIT_RETRIES = 2;
  function archiveChunks(range, chunkYears) {
    const size = Number(chunkYears) || ARCHIVE_CHUNK_YEARS, chunks = [];
    let start = range.start;
    while (start <= range.end) {
      const stop = addDays(subtractYears(start, -size), -1), end = stop < range.end ? stop : range.end;
      chunks.push({ start, end }); start = addDays(end, 1);
    }
    return chunks;
  }
  function archiveRangeUrl(latitude, longitude, start, end) {
    if (!validCoordinates(latitude, longitude)) throw new Error('Set valid farm coordinates in Settings before requesting climate history.');
    const query = new URLSearchParams({
      latitude: String(Number(latitude)), longitude: String(Number(longitude)),
      start_date: start, end_date: end,
      daily: 'temperature_2m_max,temperature_2m_min,precipitation_sum',
      timezone: 'auto', models: 'era5_land', temperature_unit: 'celsius', precipitation_unit: 'mm'
    });
    return `https://archive-api.open-meteo.com/v1/archive?${query.toString()}`;
  }
  function rateLimitMessage(service, reason) {
    const detail = String(reason || '').trim();
    return `${service} is rate-limiting requests from this connection${detail ? ` (${detail})` : ''}. Wait a few minutes (or until the limit resets) and try again; a shorter history such as 10 years uses far fewer requests.`;
  }
  async function readRateLimitReason(response) {
    try { const body = await response.json(); return String(body && body.reason || ''); } catch (_) { return ''; }
  }
  async function requestJson(fetchImpl, url, opt, service) {
    const sleep = opt.sleep || (ms => new Promise(resolve => setTimeout(resolve, ms)));
    for (let attempt = 0; ; attempt++) {
      const response = await fetchImpl(url, { cache: 'no-store', credentials: 'omit' });
      if (response && response.ok) {
        const payload = await response.json();
        if (payload && payload.error) throw new Error(String(payload.reason || `${service} rejected the request.`));
        return payload;
      }
      if (response && response.status === 429) {
        const reason = await readRateLimitReason(response);
        // Only the per-minute limit clears quickly enough to wait out here; hourly and daily limits do not.
        const minuteLimit = !reason || /minute/i.test(reason);
        if (minuteLimit && attempt < RATE_LIMIT_RETRIES) {
          if (opt.onStatus) opt.onStatus(`${service} asked us to slow down. Waiting about a minute, then retrying…`);
          await sleep(RATE_LIMIT_WAIT_MS); continue;
        }
        throw new Error(rateLimitMessage(service, reason));
      }
      throw new Error(`${service} returned ${response && response.status || 'no response'}.`);
    }
  }
  async function fetchArchive(options) {
    const opt = options || {}, years = Number(opt.years || 10);
    if (![10, 20, 30].includes(years)) throw new Error('Choose 10, 20, or 30 years of history.');
    const fetchImpl = opt.fetchImpl || global.fetch;
    if (typeof fetchImpl !== 'function') throw new Error('This device does not have a network request function.');
    if (!validCoordinates(opt.latitude, opt.longitude)) throw new Error('Set valid farm coordinates in Settings before requesting climate history.');
    const sleep = opt.sleep || (ms => new Promise(resolve => setTimeout(resolve, ms)));
    const chunks = archiveChunks(archiveRange(years, opt.today));
    let merged = null;
    for (let i = 0; i < chunks.length; i++) {
      if (i > 0) await sleep(CHUNK_GAP_MS);
      if (chunks.length > 1 && opt.onStatus) opt.onStatus(`Requesting ${years} years of ERA5-Land daily history (part ${i + 1} of ${chunks.length})…`);
      const payload = await requestJson(fetchImpl, archiveRangeUrl(opt.latitude, opt.longitude, chunks[i].start, chunks[i].end), opt, 'Historical climate service');
      if (!merged) { merged = payload; continue; }
      const daily = payload && payload.daily;
      if (!daily || !Array.isArray(daily.time)) throw new Error('Historical weather response has no daily rows.');
      for (const key of ['time', 'temperature_2m_max', 'temperature_2m_min', 'precipitation_sum']) {
        if (!Array.isArray(daily[key]) || !merged.daily || !Array.isArray(merged.daily[key])) throw new Error(`Historical weather response has incomplete ${key} values.`);
        merged.daily[key] = merged.daily[key].concat(daily[key]);
      }
    }
    const normalized = normalizeArchive(merged);
    return writeCache(opt.latitude, opt.longitude, years, normalized, opt.storage, opt.now);
  }
  function projectionUrl(latitude, longitude, startYear, endYear) {
    if (!validCoordinates(latitude, longitude)) throw new Error('Set valid farm coordinates in Settings before requesting climate projections.');
    const first = Number(startYear), last = Number(endYear);
    if (!Number.isInteger(first) || !Number.isInteger(last) || first < 1950 || last > 2050 || last < first) throw new Error('Climate projection years must fall within the documented 1950–2050 period.');
    const query = new URLSearchParams({
      latitude: String(Number(latitude)), longitude: String(Number(longitude)),
      start_date: `${first}-01-01`, end_date: `${last}-12-31`,
      models: CLIMATE_MODELS.join(','), daily: 'temperature_2m_max', timezone: 'auto', temperature_unit: 'celsius'
    });
    return `https://climate-api.open-meteo.com/v1/climate?${query.toString()}`;
  }
  function normalizeProjection(payload) {
    const daily = payload && payload.daily;
    if (!daily || !Array.isArray(daily.time) || !daily.time.length || daily.time.length > 22000) throw new Error('Climate projection response has no supported daily date range.');
    let previous = '';
    daily.time.forEach(date => { if (!validDate(date) || (previous && date <= previous)) throw new Error('Climate projection dates are invalid, repeated, or out of order.'); previous = date; });
    const models = CLIMATE_MODELS.map(id => {
      const key = `temperature_2m_max_${id}`, values = daily[key];
      if (!Array.isArray(values) || values.length !== daily.time.length) return null;
      const rows = daily.time.map((date, index) => {
        const raw = values[index], tmax = raw == null ? null : Number(raw);
        if (tmax !== null && !Number.isFinite(tmax)) throw new Error(`Climate projection contains an invalid ${key} value for ${date}.`);
        return { date, tmax };
      });
      return rows.filter(row => Number.isFinite(row.tmax)).length >= daily.time.length * 0.7 ? { id, rows } : null;
    }).filter(Boolean);
    if (models.length < 4) throw new Error(`Only ${models.length} climate models returned enough daily data; at least four are required to show multi-model spread.`);
    return { models, startDate: daily.time[0], endDate: daily.time[daily.time.length - 1], modelCount: models.length,
      latitude: Number.isFinite(Number(payload.latitude)) ? Number(payload.latitude) : null,
      longitude: Number.isFinite(Number(payload.longitude)) ? Number(payload.longitude) : null,
      timezone: String(payload.timezone || 'not reported'), provider: 'Open-Meteo CMIP6' };
  }
  async function fetchProjection(options) {
    const opt = options || {}, fetchImpl = opt.fetchImpl || global.fetch;
    if (typeof fetchImpl !== 'function') throw new Error('This device does not have a network request function.');
    const url = projectionUrl(opt.latitude, opt.longitude, opt.startYear || 1991, opt.endYear || 2036);
    const payload = await requestJson(fetchImpl, url, opt, 'Climate projection service');
    return normalizeProjection(payload);
  }
  function makeDateForYear(year, monthDay) {
    const month = Number(String(monthDay).slice(0, 2)), day = Number(String(monthDay).slice(3, 5));
    const date = new Date(Date.UTC(Number(year), month - 1, day));
    if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
    return isoDate(date);
  }
  // The selected crop cycle (if any) carries its variety and establishment method, which shift stage days.
  function cycleGuide(crop) {
    const kb = global.FARM_KB;
    const guide = crop && kb && kb.fieldGuide ? kb.fieldGuide(crop.id) : null;
    const cycle = selectedCycle();
    return guide && cycle && kb.timedGuide ? kb.timedGuide(cycle, guide) : guide;
  }
  function stageBands(guide) {
    const rows = (guide && Array.isArray(guide.stages) ? guide.stages : [])
      .filter(row => Number.isInteger(Number(row.start_day)) && row.id && row.name)
      .slice().sort((a, b) => Number(a.start_day) - Number(b.start_day));
    return rows.map((stage, index) => ({
      id: String(stage.id), name: String(stage.name), startDay: Number(stage.start_day),
      endDay: index + 1 < rows.length ? Number(rows[index + 1].start_day) - 1 : Number(stage.start_day),
      checkpointOnly: index + 1 === rows.length
    }));
  }
  function median(values) {
    const sorted = values.filter(Number.isFinite).slice().sort((a, b) => a - b);
    if (!sorted.length) return null;
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }
  function getStageHistory(archive, guide, sowDate, seasonCount) {
    if (!archive || !Array.isArray(archive.rows) || !validDate(sowDate)) return [];
    const bands = stageBands(guide), seasonLimit = Math.max(1, Math.min(30, Number(seasonCount) || 10));
    if (!bands.length) return [];
    const rowIndex = new Map(archive.rows.map(row => [row.date, row]));
    const maxDay = Math.max(...bands.map(band => band.endDay));
    const monthDay = String(sowDate).slice(5);
    const dataStartYear = Number(archive.startDate.slice(0, 4)), dataEndYear = Number(archive.endDate.slice(0, 4));
    const seasons = [];
    for (let year = dataEndYear; year >= dataStartYear && seasons.length < seasonLimit; year--) {
      const anchor = makeDateForYear(year, monthDay);
      if (!anchor || anchor < archive.startDate) continue;
      const cycleEnd = addDays(anchor, maxDay);
      if (cycleEnd > archive.endDate) continue;
      seasons.push({ year, anchor });
    }
    return bands.map(band => {
      const perSeason = seasons.map(season => {
        const first = addDays(season.anchor, band.startDay), last = addDays(season.anchor, band.endDay);
        const rows = [];
        for (let date = first; date <= last; date = addDays(date, 1)) {
          const row = rowIndex.get(date); if (row) rows.push(row);
        }
        const highs = rows.map(row => row.tmax).filter(Number.isFinite);
        const lows = rows.map(row => row.tmin).filter(Number.isFinite);
        const rains = rows.map(row => row.rain).filter(Number.isFinite);
        const expected = Math.max(1, band.endDay - band.startDay + 1);
        if (rows.length < expected * 0.8 || !highs.length || !lows.length) return null;
        return {
          year: season.year, days: rows.length,
          meanTmax: highs.reduce((a, b) => a + b, 0) / highs.length,
          meanTmin: lows.reduce((a, b) => a + b, 0) / lows.length,
          rainfall: rains.length ? rains.reduce((a, b) => a + b, 0) : null
        };
      }).filter(Boolean);
      const highs = perSeason.map(row => row.meanTmax), lows = perSeason.map(row => row.meanTmin), rain = perSeason.map(row => row.rainfall).filter(Number.isFinite);
      return Object.assign({}, band, {
        seasons: perSeason,
        medianTmax: median(highs), medianTmin: median(lows), medianRain: median(rain),
        tmaxRange: highs.length ? [Math.min(...highs), Math.max(...highs)] : null,
        tminRange: lows.length ? [Math.min(...lows), Math.max(...lows)] : null,
        seasonCount: perSeason.length
      });
    });
  }
  function monthDayValid(value) { return /^\d{2}-\d{2}$/.test(String(value || '')) && !!makeDateForYear(2000, value); }
  function hazardFrequency(rows, monthDay, band, rule, firstYear, lastYear) {
    if (!Array.isArray(rows) || !rows.length || !monthDayValid(monthDay) || !band || !rule || rule.metric !== 'tmax_c' || rule.operator !== 'gte' || rule.event !== 'any_day') return null;
    const threshold = Number(rule.threshold_c);
    if (!Number.isFinite(threshold)) return null;
    const byDate = new Map(rows.map(row => [row.date, row]));
    const lastDate = rows[rows.length - 1].date, firstDate = rows[0].date, maxDay = Number(band.endDay);
    if (!Number.isInteger(maxDay) || maxDay < 0) return null;
    let seasons = 0, eventSeasons = 0, eventDays = 0;
    for (let year = Number(firstYear); year <= Number(lastYear); year++) {
      const anchor = makeDateForYear(year, monthDay);
      if (!anchor || anchor < firstDate || addDays(anchor, maxDay) > lastDate) continue;
      const start = addDays(anchor, Number(band.startDay)), end = addDays(anchor, Number(band.endDay));
      let valid = 0, exposed = 0;
      for (let date = start; date <= end; date = addDays(date, 1)) {
        const row = byDate.get(date);
        if (row && Number.isFinite(row.tmax)) { valid++; if (row.tmax >= threshold) exposed++; }
      }
      const expected = Math.max(1, Number(band.endDay) - Number(band.startDay) + 1);
      if (valid < expected * 0.8) continue;
      seasons++;
      if (exposed > 0) eventSeasons++;
      eventDays += exposed;
    }
    return seasons ? { seasons, eventSeasons, frequency: eventSeasons / seasons, meanExposedDays: eventDays / seasons } : null;
  }
  function buildSowingWindowAssessment(archive, projection, guide, sowingWindow, options) {
    if (!sowingWindow || !Array.isArray(sowingWindow.candidate_month_days) || !sowingWindow.candidate_month_days.length) throw new Error('This regional climate profile has no candidate sowing dates.');
    const opt = options || {}, years = Number(opt.currentYear || new Date().getFullYear()), horizon = Number(sowingWindow.projection?.future_years || 10);
    const futureStart = Number(opt.futureStartYear || years), futureEnd = Math.min(2050, futureStart + horizon - 1);
    const baselineStart = Number(sowingWindow.projection?.baseline_start_year || 1991), baselineEnd = Number(sowingWindow.projection?.baseline_end_year || 2020);
    const bands = stageBands(guide), results = [];
    for (const monthDay of sowingWindow.candidate_month_days) {
      if (!monthDayValid(monthDay)) continue;
      const hazards = (sowingWindow.hazard_rules || []).map(rule => {
        const band = bands.find(row => row.id === rule.stage_id);
        if (!band) return { ruleId: rule.id, label: rule.label, missingStage: true, historical: null, projection: null };
        const historical = hazardFrequency(archive?.rows, monthDay, band, rule,
          Number(archive?.startDate?.slice(0, 4) || 0), Number(archive?.endDate?.slice(0, 4) || 0));
        const modelRows = (projection?.models || []).map(model => ({
          id: model.id,
          baseline: hazardFrequency(model.rows, monthDay, band, rule, baselineStart, baselineEnd),
          future: hazardFrequency(model.rows, monthDay, band, rule, futureStart, futureEnd)
        })).filter(row => row.baseline && row.future);
        const deltas = modelRows.map(row => row.future.frequency - row.baseline.frequency);
        const projectionSummary = modelRows.length >= 4 ? {
          models: modelRows.length, baselineFrequency: median(modelRows.map(row => row.baseline.frequency)),
          futureFrequency: median(modelRows.map(row => row.future.frequency)), medianChange: median(deltas),
          modelsIncreasing: deltas.filter(value => value > 0.000001).length,
          modelChanges: modelRows.map(row => ({ id: row.id, baseline: row.baseline.frequency, future: row.future.frequency, change: row.future.frequency - row.baseline.frequency }))
        } : null;
        return { ruleId: rule.id, label: rule.label, thresholdC: Number(rule.threshold_c), interpretation: rule.interpretation || '', historical, projection: projectionSummary };
      });
      const available = hazards.filter(row => row.historical && !row.missingStage);
      const supported = (sowingWindow.preferred_month_days || []).includes(monthDay);
      const projected = hazards.filter(row => row.projection && !row.missingStage);
      results.push({ monthDay, supported, hazards,
        historicalScore: available.length === hazards.length && available.length ? available.reduce((sum, row) => sum + row.historical.frequency, 0) / available.length : null,
        futureScore: projected.length === hazards.length && projected.length ? projected.reduce((sum, row) => sum + row.projection.futureFrequency, 0) / projected.length : null,
        historicalSeasonCount: available.length ? Math.min(...available.map(row => row.historical.seasons)) : 0,
        rank: null, historicalRank: null });
    }
    const rank = (field, rankField) => {
      const rankable = results.filter(row => row.supported && Number.isFinite(row[field])).sort((a, b) => a[field] - b[field] || a.monthDay.localeCompare(b.monthDay));
      let previousScore = null, currentRank = 0;
      rankable.forEach((row, index) => { if (previousScore === null || Math.abs(row[field] - previousScore) > 0.000001) currentRank = index + 1; row[rankField] = currentRank; previousScore = row[field]; });
    };
    rank('historicalScore', 'historicalRank');
    rank('futureScore', 'rank');
    const hasFutureRank = results.some(row => row.supported && Number.isFinite(row.futureScore));
    if (!hasFutureRank) results.forEach(row => { row.rank = row.historicalRank; });
    return {
      profileWindowId: sowingWindow.id, calculatedAt: (opt.now || new Date()).toISOString(),
      historicalModel: archive?.model || 'ERA5-Land reanalysis', historicalStart: archive?.startDate || null, historicalEnd: archive?.endDate || null,
      baselineYears: [baselineStart, baselineEnd], futureYears: [futureStart, futureEnd], modelCount: projection?.modelCount || 0,
      candidates: results, preferredMonthDays: sowingWindow.preferred_month_days || [], rankBasis: hasFutureRank ? 'cmip6_near_future' : 'historical_archive',
      sourceIds: sowingWindow.source_ids || [], transferLimit: sowingWindow.transfer_limit || ''
    };
  }
  function windowCacheKey(latitude, longitude, profile, guide, years, currentYear) {
    const config = JSON.stringify({ windows: profile?.sowing_windows || [], stages: stageBands(guide), years, currentYear });
    let hash = 2166136261;
    for (let i = 0; i < config.length; i++) { hash ^= config.charCodeAt(i); hash = Math.imul(hash, 16777619); }
    return `${WINDOW_CACHE_KEY}:${roundedCoordinate(latitude)}:${roundedCoordinate(longitude)}:${profile?.id || 'none'}:${(hash >>> 0).toString(36)}`;
  }
  function readWindowCache(latitude, longitude, profile, guide, years, currentYear, storage) {
    try { const source = storage || global.localStorage; return JSON.parse(source.getItem(windowCacheKey(latitude, longitude, profile, guide, years, currentYear)) || 'null'); } catch (_) { return null; }
  }
  function writeWindowCache(latitude, longitude, profile, guide, years, currentYear, result, storage) {
    try { (storage || global.localStorage).setItem(windowCacheKey(latitude, longitude, profile, guide, years, currentYear), JSON.stringify(result)); return result; }
    catch (_) { return result; }
  }
  function calculateGdd(rows, model, startDate, endDate) {
    if (!model || !Number.isFinite(Number(model.base_c)) || !Number.isFinite(Number(model.ceiling_c)) || Number(model.ceiling_c) <= Number(model.base_c)) throw new Error('The selected crop thermal profile is incomplete.');
    if (!validDate(startDate) || !validDate(endDate) || startDate > endDate) throw new Error('Choose a valid thermal-time date range.');
    if (!['daily_mean_minus_base_zero_if_max_above_ceiling', 'daily_mean_clamped_to_base_ceiling'].includes(model.method)) throw new Error('The selected crop thermal method is not supported.');
    const expectedDays = Math.floor((new Date(endDate + 'T00:00:00Z') - new Date(startDate + 'T00:00:00Z')) / 86400000) + 1;
    const selected = rows.filter(row => row.date >= startDate && row.date <= endDate && Number.isFinite(row.tmax) && Number.isFinite(row.tmin));
    if (!selected.length || selected.length < expectedDays * 0.8) throw new Error(`The cached archive covers ${selected.length} of ${expectedDays} requested days; choose an available date range or load a longer archive.`);
    let total = 0;
    for (const row of selected) {
      const mean = (row.tmax + row.tmin) / 2, base = Number(model.base_c), ceiling = Number(model.ceiling_c);
      const daily = model.method === 'daily_mean_clamped_to_base_ceiling'
        ? Math.max(0, Math.min(mean, ceiling) - base)
        : row.tmax > ceiling ? 0 : Math.max(0, mean - base);
      total += daily;
    }
    return { total: Math.round(total * 10) / 10, days: selected.length, method: model.method, baseC: Number(model.base_c), ceilingC: Number(model.ceiling_c) };
  }
  function esc(value) {
    return (typeof global.esc === 'function' ? global.esc(String(value == null ? '' : value)) : String(value == null ? '' : value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  }
  // FARM_SETTINGS and S are top-level const/let in classic scripts, so they are NOT
  // properties of window. Fall back to the shared global lexical scope.
  function farmSettingsApi() {
    if (global.FARM_SETTINGS) return global.FARM_SETTINGS;
    return typeof FARM_SETTINGS !== 'undefined' ? FARM_SETTINGS : null;
  }
  function farmState() {
    if (global.S) return global.S;
    return typeof S !== 'undefined' ? S : null;
  }
  function selectedCoordinates() {
    const api = farmSettingsApi();
    const settings = (api && api.get()) || {};
    return { latitude: settings.latitude, longitude: settings.longitude, locationName: settings.locationName || '' };
  }
  function selectedRegion() {
    return global.FARM_KB && global.FARM_KB.regionContext ? global.FARM_KB.regionContext() : { id: 'global', label: 'Global reference' };
  }
  function getCrops() {
    return global.FARM_KB && global.FARM_KB.cropCatalog ? global.FARM_KB.cropCatalog() : [];
  }
  function selectedCycle() {
    const farm = farmState(), cycles = farm && Array.isArray(farm.cycles) ? farm.cycles : [];
    return cycles.find(cycle => String(cycle.id) === String(state.cycleId)) || null;
  }
  function selectedCrop() {
    return global.FARM_KB && global.FARM_KB.getCropRecord ? global.FARM_KB.getCropRecord(state.cropId) : null;
  }
  function profilesFor(cropId, region) {
    const rows = global.FARM_KB && global.FARM_KB.DATA && global.FARM_KB.DATA.climateProfiles || [];
    return rows.filter(row => row.crop_id === cropId && (!global.FARM_KB.regionMatches || global.FARM_KB.regionMatches(row.region_id, region)));
  }
  function sowingEvidenceHtml(profile) {
    const windows = profile && profile.sowing_trials || [];
    if (!windows.length) return '';
    return `<div class="hf-card"><b>Regional sowing evidence</b>${windows.map(trial => {
      const sources = (trial.source_ids || []).map(id => {
        const source = global.FARM_KB?.sourceFor ? global.FARM_KB.sourceFor(id) : null;
        const label = source ? `${source.title || id}${source.publisher ? ` · ${source.publisher}` : ''}` : id;
        return source && source.url ? `<a href="${esc(source.url)}" target="_blank" rel="noopener">${esc(label)}</a>` : esc(label);
      }).join(' · ');
      const dates = (trial.tested_dates || []).join(', ');
      return `<div class="sub" style="margin-top:7px"><b>${esc(trial.title)}</b><br>${esc(trial.finding)}<br><b>Trial context:</b> ${esc(trial.context)}<br><b>Transfer limit:</b> ${esc(trial.transfer_limit)}${dates ? `<br><b>Dates tested:</b> ${esc(dates)}` : ''}${sources ? `<br><b>Evidence:</b> ${sources}` : ''}</div>`;
    }).join('')}</div>`;
  }
  function forecastSowingDay(monthDay) {
    if (!monthDayValid(monthDay)) return null;
    const today = todayDate(); let date = makeDateForYear(Number(today.slice(0, 4)), monthDay);
    if (date < today) date = makeDateForYear(Number(today.slice(0, 4)) + 1, monthDay);
    const wx = global.FARM_ADVISOR?.weatherSnapshot ? global.FARM_ADVISOR.weatherSnapshot() : null;
    const row = (wx?.days || []).find(day => day.date === date);
    return row ? { date, row } : null;
  }
  function sowingWindowHtml(profile, guide, archive) {
    const window = profile && (profile.sowing_windows || [])[0];
    if (!window) return '';
    const coords = selectedCoordinates(), currentYear = Number(todayDate().slice(0, 4));
    const expectedCacheKey = windowCacheKey(coords.latitude, coords.longitude, profile, guide, state.years, currentYear);
    const saved = state.windowResult?.cacheKey === expectedCacheKey ? state.windowResult : readWindowCache(coords.latitude, coords.longitude, profile, guide, state.years, currentYear);
    const result = saved && saved.profileId === profile.id ? saved.result || saved : null;
    const sources = (window.source_ids || []).map(id => {
      const source = global.FARM_KB?.sourceFor ? global.FARM_KB.sourceFor(id) : null;
      return source?.url ? `<a href="${esc(source.url)}" target="_blank" rel="noopener">${esc(source.title || id)}</a>` : esc(source?.title || id);
    }).join(' · ');
    const hazardLabel = (window.hazard_rules || []).map(rule => rule.label).join('; ');
    let rows = '';
    if (result?.candidates?.length) rows = `<div style="overflow-x:auto"><table class="hf-table" style="width:100%;font-size:12px;margin-top:8px"><thead><tr><th>Sowing date tested</th><th>Local trial window</th><th>Historical hazard frequency</th><th>Near-future CMIP6 shift</th><th>Next sowing date forecast</th></tr></thead><tbody>${result.candidates.map(candidate => {
      const forecast = forecastSowingDay(candidate.monthDay), heat = candidate.hazards?.[0], hist = heat?.historical;
      const histText = hist ? `${hist.eventSeasons}/${hist.seasons} seasons (${Math.round(hist.frequency * 100)}%)` : 'Insufficient matching archive years';
      const projection = heat?.projection;
      const shiftText = projection
        ? `${Math.round(projection.baselineFrequency * 100)}% baseline → ${Math.round(projection.futureFrequency * 100)}% near-future; ${projection.modelsIncreasing}/${projection.models} models rise`
        : 'Model comparison unavailable';
      const forecastText = forecast ? `${forecast.date}: max ${Number.isFinite(Number(forecast.row.tmax)) ? `${Number(forecast.row.tmax).toFixed(1)}°C` : '—'} · rain ${Number.isFinite(Number(forecast.row.rain)) ? `${Number(forecast.row.rain).toFixed(1)} mm` : '—'}` : 'Outside the loaded 7-day forecast';
      const preference = candidate.rank === 1 ? (result.rankBasis === 'cmip6_near_future' ? ' · lowest modeled near-future exposure among local trial dates' : ' · lowest historical exposure among local trial dates') : candidate.rank ? ` · ${result.rankBasis === 'cmip6_near_future' ? 'near-future model' : 'historical'} screen rank ${candidate.rank}` : '';
      const futureRisk = Number.isFinite(candidate.futureScore) ? `${Math.round(candidate.futureScore * 100)}% mean modeled hazard frequency` : '—';
      return `<tr><td><b>${esc(candidate.monthDay)}</b>${preference ? `<div class="sub">${esc(preference)}</div>` : ''}</td><td>${candidate.supported ? 'Preferred dates tested in the local trial' : 'Later tested date'}</td><td>${esc(histText)}</td><td>${esc(shiftText)}<div class="sub">${esc(futureRisk)}</div></td><td>${esc(forecastText)}</td></tr>`;
    }).join('')}</tbody></table></div>`;
    const status = result ? `<div class="sub" style="margin-top:7px">ERA5-Land seasons: ${esc(result.historicalStart || '—')} to ${esc(result.historicalEnd || '—')}. CMIP6 model baseline: ${result.baselineYears?.join('–') || '—'}; near-future model years: ${result.futureYears?.join('–') || '—'} (${result.modelCount || 0} models).</div>` : `<div class="sub" style="margin-top:7px">Build this assessment only when online. It uses the saved farm coordinates for the request, then stores a compact summary for offline viewing; raw climate model daily data is not retained.</div>`;
    const screenWinner = result?.candidates?.filter(candidate => candidate.supported && candidate.rank === 1) || [];
    const screenMessage = screenWinner.length ? `<div class="hf-card" style="margin-top:8px"><b>Climate-screen preference among locally tested dates</b><div class="sub">${screenWinner.map(candidate => `${esc(candidate.monthDay)} (${Number.isFinite(candidate.futureScore) ? `${Math.round(candidate.futureScore * 100)}% mean modeled near-future hazard frequency` : `${Math.round((candidate.historicalScore || 0) * 100)}% historical hazard frequency`})`).join(' · ')} ranked lowest by ${result.rankBasis === 'cmip6_near_future' ? 'median hazard frequency across the available CMIP6 models for the near-future period' : 'the multi-year ERA5-Land historical archive'}. This is a screen across dates in the local trial, not a guaranteed optimum or a season-specific forecast.</div></div>` : '';
    return `<div class="hf-sect">Evidence-bounded sowing-window assessment</div><div class="hf-card"><b>${esc(window.title || 'Regional sowing-window comparison')}</b><div class="sub" style="margin-top:5px">The marked dates are the exact sow dates tested in the linked local trial. Historical hazard frequency is the share of complete ERA5-Land seasons with the source-defined stage exposure. The 7-model CMIP6 comparison shows a climate-shift direction across model years; those model years are not a weather forecast or formal event probabilities.${hazardLabel ? `<br><b>Screened marker:</b> ${esc(hazardLabel)}` : ''}</div>${screenMessage}${rows}${status}<div class="sub" style="margin-top:7px"><b>Interpretation limit:</b> ${esc(window.transfer_limit || 'Regional field results and climate screening do not guarantee yield or replace local crop advice.')}${sources ? `<br><b>Sources:</b> ${sources}` : ''}</div><button class="btn-p mt8" id="climate-window-analyze" onclick="FARM_CLIMATE_TIMING.analyzeSowingWindow()">${result ? 'Refresh multi-year and climate-shift assessment' : 'Build multi-year sowing-window assessment'}</button></div>`;
  }
  function gddHtml(profile, archive) {
    const models = profile && profile.thermal_models || [];
    if (!models.length) return `<div class="hf-card"><b>Thermal-time model not available for this crop and region</b><div class="sub">The knowledge base has no region-matched, sourced GDD profile here. Historical temperatures can still be compared with the crop guide, but Villicus will not invent a base temperature, growth threshold, or sowing recommendation.</div></div>`;
    const cycle = selectedCycle(), today = todayDate(), from = cycle?.start || state.sowDate || today;
    const selected = models.find(model => model.id === state.gddModelId) || models[0];
    const result = state.gddResult && state.gddResult.modelId === selected.id ? state.gddResult.result : null;
    const sources = (selected.source_ids || []).map(id => {
      const source = global.FARM_KB?.sourceFor ? global.FARM_KB.sourceFor(id) : null;
      return source && source.url ? `<a href="${esc(source.url)}" target="_blank" rel="noopener">${esc(source.title || id)}</a>` : esc(source?.title || id);
    }).join(' · ');
    return `<div class="hf-card"><b>Growing degree-day tool · ${esc(selected.name)}</b><div class="sub">Use the observed dates of this crop phase. This reports accumulated thermal time; it does not predict yield or tell you when to fertilize, irrigate, or spray.${selected.transfer_limit ? `<br><b>Transfer limit:</b> ${esc(selected.transfer_limit)}` : ''}${sources ? `<br><b>Sources:</b> ${sources}` : ''}</div><div class="hf-split" style="margin-top:8px"><label class="sub">From<br><input class="fi" id="climate-gdd-start" type="date" value="${esc(from)}"></label><label class="sub">Through<br><input class="fi" id="climate-gdd-end" type="date" value="${esc(today)}"></label><label class="sub">Phase model<br><select class="fsel" id="climate-gdd-model" onchange="FARM_CLIMATE_TIMING.setGddModel(this.value)">${models.map(model => `<option value="${esc(model.id)}" ${model.id === selected.id ? 'selected' : ''}>${esc(model.name)} · base ${esc(model.base_c)}°C / ceiling ${esc(model.ceiling_c)}°C</option>`).join('')}</select></label></div><button class="btn-p mt8" onclick="FARM_CLIMATE_TIMING.calculateSelectedGdd()" ${archive ? '' : 'disabled'}>Calculate from cached weather</button>${result ? `<div class="hf-owe" style="margin-top:8px"><b>${result.total.toLocaleString()} °C-days</b> across ${result.days} weather days · base ${result.baseC}°C · ceiling ${result.ceilingC}°C · ${esc(selected.name)}</div>` : ''}</div>`;
  }
  function cachedForCurrentSettings() {
    const coords = selectedCoordinates();
    return validCoordinates(coords.latitude, coords.longitude) ? readCache(coords.latitude, coords.longitude, state.years) : null;
  }
  function meanText(value, range) {
    if (!Number.isFinite(value)) return '—';
    return `${value.toFixed(1)}°C${range ? ` (${range[0].toFixed(1)}–${range[1].toFixed(1)}°C)` : ''}`;
  }
  function stageResultsHtml(archive) {
    const crop = selectedCrop(), date = state.sowDate || todayDate();
    if (!crop) return `<div class="hf-card"><b>Select a crop and cycle date to scope the climate timing overlay.</b><div class="sub">No crop is picked automatically. Stage weather bands use only that crop's in-house field-guide start days and the selected sowing or crop-cycle anchor.</div></div>`;
    const guide = cycleGuide(crop);
    const bands = stageBands(guide);
    const profiles = profilesFor(crop.id, selectedRegion());
    let html = sowingEvidenceHtml(profiles[0]);
    const windowProfile = profiles.find(profile => profile.sowing_windows?.length);
    if (windowProfile) html += sowingWindowHtml(windowProfile, guide, archive);
    if (!archive) return html + `<div class="hf-card"><b>Choose “Load historical weather” to compare this crop's guide bands against past local weather.</b></div>`;
    if (!bands.length) return html + `<div class="hf-card"><b>No staged crop guide is available for ${esc(crop.name)} yet.</b><div class="sub">The archive is ready, but a crop-stage overlay needs dated stages from the knowledge database.</div></div>`;
    const results = getStageHistory(archive, guide, date, state.years);
    if (!results.some(row => row.seasonCount)) return html + `<div class="hf-card"><b>Not enough matching historical seasons for this date and crop duration.</b></div>`;
    html += `<div class="hf-sect">Past-weather context for ${esc(crop.name)} guide stages · anchor ${esc(date.slice(5))}</div><div class="hf-card"><div class="sub">For each guide band, the app matches the same sowing month/day across complete archived seasons. These are modeled reanalysis summaries, not field measurements or a prediction. Adjust the dates to the stage you actually observe.</div>${results.map(row => `<div style="border-top:1px solid var(--g1);padding:9px 0"><b>${esc(row.name)}</b> <span class="sub">· guide days ${row.startDay}–${row.endDay}${row.checkpointOnly ? ' · start-day checkpoint' : ''}</span><div class="sub">Median season daily max: ${meanText(row.medianTmax, row.tmaxRange)} · median daily min: ${meanText(row.medianTmin, row.tminRange)} · median total rain in band: ${Number.isFinite(row.medianRain) ? `${row.medianRain.toFixed(1)} mm` : '—'} · ${row.seasonCount} comparable seasons</div></div>`).join('')}<button class="btn-s mt8" onclick="FARM_CLIMATE_TIMING.saveComparisonDate()">Save this anchor date for comparison</button></div>`;
    if (state.scenarios.length) html += `<div class="hf-sect">Saved date comparisons</div>${state.scenarios.map(scenario => {
      const rows = getStageHistory(archive, guide, scenario, state.years);
      return `<div class="hf-card"><b>${esc(crop.name)} · ${esc(scenario)}</b>${rows.map(row => `<div class="sub" style="padding:5px 0;border-top:1px solid var(--g1)">${esc(row.name)}: max ${meanText(row.medianTmax, row.tmaxRange)} · min ${meanText(row.medianTmin, row.tminRange)} · rain ${Number.isFinite(row.medianRain) ? `${row.medianRain.toFixed(1)} mm` : '—'} · ${row.seasonCount} seasons</div>`).join('')}<button class="btn-s mt8" onclick="FARM_CLIMATE_TIMING.removeComparisonDate(${jsq(scenario)})">Remove date</button></div>`;
    }).join('')}`;
    if (!profiles.length) html += `<div class="hf-card"><b>No crop-specific climate profile matches ${esc(selectedRegion().label || selectedRegion().id)}.</b><div class="sub">Stage weather above is descriptive only. No crop heat threshold, stress risk, or date recommendation is inferred from another region.</div></div>`;
    else html += gddHtml(profiles.find(profile => profile.thermal_models?.length) || profiles[0], archive);
    return html;
  }
  function renderPage(element) {
    const el = element || global.document?.getElementById('engine-page-content');
    if (!el) return;
    const coords = selectedCoordinates(), hasCoords = validCoordinates(coords.latitude, coords.longitude), archive = cachedForCurrentSettings();
    const crops = getCrops(), cycles = farmState() && Array.isArray(farmState().cycles) ? farmState().cycles.filter(cycle => cycle && cycle.start && !['completed', 'cancelled'].includes(cycle.status)) : [];
    const crop = selectedCrop(), today = todayDate(), selectedDate = state.sowDate || today;
    const age = archive ? cacheAgeDays(archive) : null;
    const cropOptions = crops.map(row => `<option value="${esc(row.knowledgeId)}" ${row.knowledgeId === state.cropId ? 'selected' : ''}>${esc(row.name)}</option>`).join('');
    const cycleOptions = cycles.map(row => {
      const cropId = String(row.cropId || (global.FARM_KB?.cropId ? global.FARM_KB.cropId(row.crop) : ''));
      const label = `${row.crop || cropId} · ${row.start}${row.fieldIds?.length ? ` · ${row.fieldIds.length} field(s)` : ''}`;
      return `<option value="${esc(row.id)}" data-crop="${esc(cropId)}" data-date="${esc(row.start)}" ${String(row.id) === state.cycleId ? 'selected' : ''}>${esc(label)}</option>`;
    }).join('');
    el.innerHTML = `<div class="ct-wrap">
      <header class="ct-hero"><div class="ct-hero-icon" aria-hidden="true">🌦️</div><div><div class="ct-eyebrow">FIELD DECISION SUPPORT</div><h2>Climate timing</h2><p>Compare crop stages and sowing dates with local historical weather and near-future climate scenarios.</p></div></header>
      <details class="ct-explainer"><summary>What this assessment can and cannot tell you</summary><div>ERA5-Land is gridded reanalysis, not a farm weather station. A short-range forecast is shown separately when a date falls within the loaded seven-day forecast. CMIP6 compares multi-model climate baselines with near-future climate years; it does not forecast this planting season. Climate data is requested only when you tap a load or analysis button. Your coordinates are sent to Open-Meteo for that request; historical weather and compact assessment summaries are cached on this device.</div></details>
      <section class="ct-card" aria-label="Climate assessment settings"><div class="ct-section-title"><span>1</span><div><b>Set the crop and date</b><small>Choose an active cycle to prefill its crop and anchor date.</small></div></div>
        <div class="ct-form-grid">
          <label class="ct-field">Crop<select class="fsel" id="climate-crop" onchange="FARM_CLIMATE_TIMING.setCrop(this.value)"><option value="">Choose a crop</option>${cropOptions}</select></label>
          <label class="ct-field">Active cycle <span>(optional)</span><select class="fsel" id="climate-cycle" onchange="FARM_CLIMATE_TIMING.setCycle(this.value)"><option value="">No active cycle selected</option>${cycleOptions}</select></label>
          <label class="ct-field">Sowing / cycle anchor date<input class="fi" type="date" id="climate-anchor-date" value="${esc(selectedDate)}" onchange="FARM_CLIMATE_TIMING.setSowDate(this.value)"></label>
          <label class="ct-field">Weather history<select class="fsel" id="climate-years" onchange="FARM_CLIMATE_TIMING.setYears(this.value)"><option value="10" ${state.years === 10 ? 'selected' : ''}>10 years</option><option value="20" ${state.years === 20 ? 'selected' : ''}>20 years</option><option value="30" ${state.years === 30 ? 'selected' : ''}>30 years</option></select></label>
        </div>
        <div class="ct-location"><span class="ct-location-icon" aria-hidden="true">⌖</span><div class="ct-location-copy"><b>Farm location</b><span>${hasCoords ? `${esc(coords.locationName || 'Saved farm coordinates')} · ${Number(coords.latitude).toFixed(3)}, ${Number(coords.longitude).toFixed(3)}` : 'Not set. Add coordinates under Settings → Farm Location.'}</span><small>${hasCoords ? (archive ? `${archive.rows.length.toLocaleString()} daily records · ${esc(archive.startDate)} to ${esc(archive.endDate)} · cached ${age} day(s) ago${age > CACHE_MAX_AGE_DAYS ? ' · may be stale' : ''}` : 'Historical archive not loaded on this device.') : 'Coordinates are needed to fetch local weather.'}</small></div><span class="ct-state ${archive ? 'ready' : hasCoords ? 'pending' : 'missing'}">${archive ? 'Ready' : hasCoords ? 'Not loaded' : 'Needed'}</span></div>
        <div class="ct-actions"><button class="btn-p" onclick="FARM_CLIMATE_TIMING.loadHistory()" ${hasCoords ? '' : 'disabled'}>${archive ? 'Refresh historical weather' : 'Load historical weather'}</button>${archive ? `<button class="btn-s" onclick="FARM_CLIMATE_TIMING.useCache()">Use saved archive offline</button>` : ''}</div>
        <div id="climate-timing-status" class="ct-status-message" role="status"></div>
      </section>
      ${stageResultsHtml(archive)}
    </div>`;
  }
  function setCrop(value) { state.cropId = String(value || ''); state.cycleId = ''; state.gddResult = null; state.windowResult = null; state.scenarios = []; state.sowDate ||= todayDate(); renderPage(); }
  function setCycle(value) {
    const previousCrop = state.cropId;
    state.cycleId = String(value || ''); const cycle = selectedCycle();
    if (cycle) { state.cropId = String(cycle.cropId || global.FARM_KB?.cropId?.(cycle.crop) || ''); state.sowDate = String(cycle.start || state.sowDate); }
    if (previousCrop !== state.cropId) state.scenarios = [];
    state.gddResult = null; state.windowResult = null; renderPage();
  }
  function setSowDate(value) { if (validDate(value)) { state.sowDate = value; state.gddResult = null; renderPage(); } }
  function setYears(value) { const years = Number(value); if ([10, 20, 30].includes(years)) { state.years = years; state.gddResult = null; state.windowResult = null; renderPage(); } }
  function setGddModel(value) { state.gddModelId = String(value || ''); state.gddResult = null; renderPage(); }
  function saveComparisonDate() {
    if (!selectedCrop() || !validDate(state.sowDate || todayDate())) { setStatus('Choose a crop and valid anchor date before saving a comparison.', true); return; }
    const date = state.sowDate || todayDate();
    if (state.scenarios.includes(date)) { setStatus('That anchor date is already in the comparison list.'); return; }
    if (state.scenarios.length >= 4) { setStatus('Remove a saved date before adding another; up to four comparison dates are supported.'); return; }
    state.scenarios.push(date); renderPage(); setStatus(`Saved ${date} for comparison. Change the anchor date and save another scenario.`);
  }
  function removeComparisonDate(date) { state.scenarios = state.scenarios.filter(value => value !== String(date)); renderPage(); }
  function setStatus(message, isError) {
    const node = global.document?.getElementById('climate-timing-status');
    if (node) { node.textContent = String(message || ''); node.style.color = isError ? 'var(--rd)' : 'var(--g4)'; }
  }
  async function analyzeSowingWindow() {
    const crop = selectedCrop(), coords = selectedCoordinates(), profile = profilesFor(crop?.id, selectedRegion()).find(row => row.sowing_windows?.length), guide = cycleGuide(crop);
    if (!crop || !profile || !guide) { setStatus('A staged guide and a region-matched, source-backed sowing-window profile are required.', true); return; }
    if (!validCoordinates(coords.latitude, coords.longitude)) { setStatus('Set valid farm coordinates in Settings first.', true); return; }
    const button = global.document?.getElementById('climate-window-analyze');
    if (button) button.disabled = true;
    try {
      let archive = cachedForCurrentSettings();
      if (!archive) {
        setStatus(`Loading ${state.years}-year ERA5-Land history for the sowing-window comparison…`);
        archive = await fetchArchive({ latitude: coords.latitude, longitude: coords.longitude, years: state.years, onStatus: setStatus });
      }
      const currentYear = Number(todayDate().slice(0, 4)), horizon = Number(profile.sowing_windows[0].projection?.future_years || 10);
      const futureStart = currentYear, futureEnd = Math.min(2048, futureStart + horizon - 1), requestEnd = Math.min(2049, futureEnd + 1);
      setStatus(`Comparing local history with seven CMIP6 models for ${futureStart}–${futureEnd}. This may take a little while…`);
      const projection = await fetchProjection({ latitude: coords.latitude, longitude: coords.longitude, startYear: Number(profile.sowing_windows[0].projection?.baseline_start_year || 1991), endYear: requestEnd, onStatus: setStatus });
      const result = buildSowingWindowAssessment(archive, projection, guide, profile.sowing_windows[0], { currentYear, futureStartYear: futureStart });
      const saved = { profileId: profile.id, cacheKey: windowCacheKey(coords.latitude, coords.longitude, profile, guide, state.years, currentYear), result };
      state.windowResult = saved;
      writeWindowCache(coords.latitude, coords.longitude, profile, guide, state.years, currentYear, saved);
      state.gddResult = null; renderPage(); setStatus('Sowing-window assessment built and its compact summary saved for offline use.');
    } catch (error) { setStatus(error.message || 'Sowing-window assessment could not be built.', true); }
    finally { if (button && button.isConnected) button.disabled = false; }
  }
  async function loadHistory() {
    const coords = selectedCoordinates();
    if (!validCoordinates(coords.latitude, coords.longitude)) { setStatus('Set valid farm coordinates in Settings first.', true); return; }
    setStatus(`Requesting ${state.years} years of ERA5-Land daily history…`);
    const button = global.document?.querySelector('#climate-timing-status')?.previousElementSibling?.querySelector('button');
    if (button) button.disabled = true;
    try {
      await fetchArchive({ latitude: coords.latitude, longitude: coords.longitude, years: state.years, onStatus: setStatus });
      state.gddResult = null; renderPage(); setStatus('Historical weather loaded and saved on this device.');
    } catch (error) { setStatus(error.message || 'Climate history could not be loaded.', true); }
    finally { if (button && button.isConnected) button.disabled = false; }
  }
  function useCache() { state.gddResult = null; renderPage(); setStatus('Using the saved local archive; no network request was made.'); }
  function calculateSelectedGdd() {
    const crop = selectedCrop(), profile = profilesFor(crop?.id, selectedRegion()).find(row => (row.thermal_models || []).some(model => model.id === state.gddModelId)) || profilesFor(crop?.id, selectedRegion()).find(row => row.thermal_models?.length);
    const model = profile?.thermal_models?.find(row => row.id === state.gddModelId) || profile?.thermal_models?.[0];
    const archive = cachedForCurrentSettings(), start = global.document?.getElementById('climate-gdd-start')?.value, end = global.document?.getElementById('climate-gdd-end')?.value;
    try {
      if (!archive) throw new Error('Load or select a saved climate archive first.');
      if (!model) throw new Error('No region-matched thermal-time profile is available.');
      state.gddModelId = model.id; state.gddResult = { modelId: model.id, result: calculateGdd(archive.rows, model, start, end) };
      renderPage();
    } catch (error) { setStatus(error.message, true); }
  }
  function notifySettingsChanged() { renderPage(); }

  const API = {
    CACHE_KEY, WINDOW_CACHE_KEY, CACHE_MAX_AGE_DAYS, CLIMATE_MODELS, validCoordinates, archiveRange, archiveUrl, normalizeArchive, cacheKey, readCache, writeCache,
    archiveChunks, projectionUrl, normalizeProjection, fetchProjection, cacheAgeDays, fetchArchive, stageBands, getStageHistory, hazardFrequency, buildSowingWindowAssessment, windowCacheKey, readWindowCache, writeWindowCache, calculateGdd,
    renderPage, setCrop, setCycle, setSowDate, setYears, setGddModel, saveComparisonDate, removeComparisonDate,
    loadHistory, analyzeSowingWindow, useCache, calculateSelectedGdd, notifySettingsChanged,
    _state: state
  };
  global.FARM_CLIMATE_TIMING = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
