/* ================================================================
   FARM ADVISOR  (local farm records + versioned in-house knowledge)
   Inputs : today's date, each crop cycle's real sowing date, activities you logged,
            the configured region, field soil profile, available weather,
            and farmer-entered Local Market prices.
   Rules  : canonical crop-intelligence database with source and transfer limits.
   Output : Today list, Sow Now, Crop Guide, dashboard strip.
   ================================================================ */

const FARM_ADVISOR = (() => {

  const ESC = s => (typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c])));
  const cfg = () => {
    if(!S.advisor) S.advisor = {};
    const savedMode=typeof FARM_SETTINGS!=='undefined'?FARM_SETTINGS.get('waterMode'):'';
    return {mode:savedMode||(['irrigated','barani'].includes(S.advisor.mode)?S.advisor.mode:'irrigated')};
  };
  let _tab = 'today', _selectedCropIds = [], _todayCycleIds = [], _todayFieldIds = [], _guideDomainId = '', _guideFieldIds = [], _guideSearchQuery = '', _guideSearchResults = [];
  const _todaySowingDateOverrides = Object.create(null);
  const _cropGuideStageIds = {};
  const _domainGuideStageIds={};
  let _momentSessionSeed=Math.floor(Math.random()*2147483647);
  const _momentOverrides={};

  // ---------------------------------------------------------- dates
  const P = d => new Date(d + 'T00:00:00');
  const diffDays = (a, b) => Math.round((P(b) - P(a)) / 86400000);
  const addDays = (d, n) => { const x = P(d); x.setDate(x.getDate() + n); const m = x.getMonth() + 1, dd = x.getDate(); return `${x.getFullYear()}-${String(m).padStart(2, '0')}-${String(dd).padStart(2, '0')}`; };
  const short = d => P(d).toLocaleDateString('en-GB', {day: 'numeric', month: 'short'});

  // ---------------------------------------------------------- weather facts
  function weather() {
    let w = null;
    try { w = (typeof _wxCache !== 'undefined' && _wxCache) || window._wxCache || null; } catch(e) { typeof afmLogHandled === 'function' && afmLogHandled('farm-advisor:weather', e); }
    if(!w || !w.daily || !w.daily.time) return {ok: false, days: []};
    const d = w.daily, cur = w.current || {};
    const days = d.time.map((t, i) => ({date: t, tmax: d.temperature_2m_max[i], tmin: d.temperature_2m_min[i], rain: d.precipitation_sum ? d.precipitation_sum[i] : 0, prob: d.precipitation_probability_max ? d.precipitation_probability_max[i] : 0, wind: d.wind_speed_10m_max ? d.wind_speed_10m_max[i] : 0, code: d.weather_code ? d.weather_code[i] : 0}));
    const n3 = days.slice(0, 3);
    const f = {
      ok: true, days, temp: cur.temperature_2m, rh: cur.relative_humidity_2m, windNow: cur.wind_speed_10m,
      tmax0: days[0] ? days[0].tmax : null, tmin0: days[0] ? days[0].tmin : null,
      hotSoon: n3.some(x => x.tmax >= 40), maxNext3: Math.max.apply(null, n3.map(x => x.tmax)),
      minNext3: Math.min.apply(null, n3.map(x => x.tmin)),
      rainNext2: days.slice(0, 2).reduce((n, x) => n + (x.rain || 0), 0),
      rainNext3: n3.reduce((n, x) => n + (x.rain || 0), 0),
      probNext2: Math.max.apply(null, days.slice(0, 2).map(x => x.prob || 0)),
      windMax: Math.max.apply(null, days.slice(0, 2).map(x => x.wind || 0)),
      frost: n3.some(x => x.tmin <= 4),
      humid: (cur.relative_humidity_2m >= 75) || days.slice(0, 2).some(x => x.code >= 40 && x.code <= 69),
      foggy: days.slice(0, 2).some(x => x.code >= 40 && x.code <= 49),
      cloudy: days.slice(0, 2).some(x => x.code === 3 || (x.code >= 40 && x.code <= 69)),
    };
    return f;
  }

  // ---------------------------------------------------------- cycles and activity matching
  function activeCycles(cropIds) {
    const selected=new Set((cropIds||[]).map(String));
    return (S.cycles || []).filter(c => !['completed', 'cancelled'].includes(c.status) && (!selected.size || selected.has(String(c.cropId||FARM_KB.cropId(c.crop)||''))));
  }
  function normalizeIntelligenceScope(cycles) {
    const rows=cycles||activeCycles(_selectedCropIds),cycleIds=new Set(rows.map(cycle=>String(cycle.id)));
    if(_todayCycleIds.length){_todayCycleIds=_todayCycleIds.filter(id=>cycleIds.has(String(id)));if(!_todayCycleIds.length)_todayFieldIds=[];}
    const fieldIds=new Set(rows.filter(cycle=>!_todayCycleIds.length||_todayCycleIds.includes(String(cycle.id))).flatMap(cycle=>fieldsForCycle(cycle).map(field=>String(field.id))));
    if(_todayFieldIds.length){_todayFieldIds=_todayFieldIds.filter(id=>fieldIds.has(String(id)));if(!_todayFieldIds.length)_todayFieldIds=[];}
  }
  function intelligenceCycles() {
    let cycles=activeCycles(_selectedCropIds);
    normalizeIntelligenceScope(cycles);
    if(_todayCycleIds.length) cycles=cycles.filter(cycle=>_todayCycleIds.includes(String(cycle.id)));
    return cycles.flatMap(cycle=>{
      const cycleFields=fieldsForCycle(cycle),fields=_todayFieldIds.length?cycleFields.filter(field=>_todayFieldIds.includes(String(field.id))):cycleFields;
      if(_todayFieldIds.length&&!fields.length)return [];
      const hasDateOverride=Object.prototype.hasOwnProperty.call(_todaySowingDateOverrides,String(cycle.id));
      if(!_todayFieldIds.length&&!hasDateOverride)return [cycle];
      const copy=Object.assign({},cycle);
      if(_todayFieldIds.length){copy.fieldIds=fields.map(field=>String(field.id));copy.fields=fields.map(field=>field.name);}
      if(hasDateOverride){copy.start=_todaySowingDateOverrides[String(cycle.id)];copy.observedStageId='';}
      return [copy];
    });
  }
  function validIsoDate(value) {
    const match=String(value||'').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if(!match)return false;
    const date=new Date(`${match[1]}-${match[2]}-${match[3]}T00:00:00`);
    return Number.isFinite(date.getTime())&&date.getFullYear()===Number(match[1])&&date.getMonth()+1===Number(match[2])&&date.getDate()===Number(match[3]);
  }
  function overlap(a, b) { return (a || []).some(x => (b || []).includes(x)); }
  function actsFor(cycle, type) {
    const cycleIds=typeof afmFieldIdsFor==='function'?afmFieldIdsFor(cycle):[];
    return (S.activities || []).filter(a => {
      if(a.type!==type||a.date<(cycle.start||'0000')) return false;
      if(a.cycleId===cycle.id) return true;
      const activityIds=typeof afmFieldIdsFor==='function'?afmFieldIdsFor(a):[];
      if(cycleIds.length&&activityIds.length) return overlap(activityIds,cycleIds);
      return overlap(a.fields,cycle.fields);
    });
  }
  const KIND_TYPE = {irrigation: 'Irrigation', fertilizer: 'Fertilizer', spray: 'Spray'};

  // ---------------------------------------------------------- task evaluation for one cycle
  function evalTasks(cycle, kb, wx, today) {
    const das = diffDays(cycle.start, today);
    const out = [];
    (kb.tasks || []).forEach(t => {
      const winStart = t.from, winEnd = t.to;
      const type = KIND_TYPE[t.kind];
      const done = type ? actsFor(cycle, type).filter(a => { const k = diffDays(cycle.start, a.date); return k >= winStart - 3 && k <= winEnd + 3; }) : [];
      let status = null, note = '';
      if(t.repeatEvery && type) {
        // repeating watering inside a window: due when the last one is older than the interval
        if(das >= winStart - 1 && das <= winEnd + 2) {
          const last = actsFor(cycle, type).map(a => a.date).sort().pop();
          const gap = last ? diffDays(last, today) : null;
          const every = t.repeatEvery;
          if(gap === null && das >= winStart) { status = 'due'; note = 'No irrigation logged yet.'; }
          else if(gap !== null && gap >= every) { status = gap >= every + 3 ? 'overdue' : 'due'; note = `Last watered ${gap} days ago (rule: every ${every} days).`; }
          else if(gap !== null) { status = 'ok'; note = `Watered ${gap} day(s) ago. Next about ${short(addDays(last, every))}.`; }
        } else if(das < winStart && winStart - das <= 5) { status = 'soon'; note = `Window opens ${short(addDays(cycle.start, winStart))}.`; }
      } else if(das >= winStart && das <= winEnd) {
        status = done.length ? 'ok' : 'due'; if(done.length) note = 'Logged.';
      } else if(das > winEnd && !done.length && das <= winEnd + 12 && type) {
        status = 'overdue'; note = `Window closed ${short(addDays(cycle.start, winEnd))}. Nothing logged.`;
      } else if(das < winStart && winStart - das <= 7) {
        status = 'soon'; note = `Window ${short(addDays(cycle.start, winStart))} to ${short(addDays(cycle.start, winEnd))}.`;
      }
      if(!status) return;
      // weather overlays
      if(wx.ok && status !== 'ok') {
        if(t.kind === 'irrigation' && wx.rainNext2 > 0) { note = `Rain is forecast (${Math.round(wx.rainNext2)} mm in 2 days). Check this field's soil moisture and drainage before irrigating.`; }
        if(t.kind === 'spray' && (wx.windMax > 20 || wx.rainNext2 >= 2 || wx.probNext2 >= 70)) { status = 'hold'; note = wx.windMax > 20 ? `Hold: wind up to ${Math.round(wx.windMax)} km/h. Never spray against the wind.` : 'Hold: rain is likely, it would wash the spray off. Spray in the evening on a dry day.'; }
        if(t.kind === 'fertilizer' && wx.rainNext2 > 0) { note = `Rain is forecast (${Math.round(wx.rainNext2)} mm in 2 days). Check the field, nutrient form and product label before applying.`; }
      }
      out.push({id: t.id, kind: t.kind, title: t.title, status, note, detail: t.detail, critical: !!t.critical, src: t.src, cycle});
    });
    return out;
  }

  function weatherWatch(kb, wx, das) {
    const out = [];
    if(!wx.ok) return out;
    const month = new Date().getMonth() + 1;
    (kb.pests || []).forEach(p => {
      const w = p.weather;
      if(!w && !p.months) return;
      let hit = true, why = [];
      if(p.months) { if(p.months.includes(month)) why.push('the season for this pest'); else hit = false; }
      if(!w) { if(hit) out.push({name: p.name, signs: p.signs, action: p.action, why: why.join(', '), src: p.src}); return; }
      if(w.tmaxMin != null) { if(wx.maxNext3 >= w.tmaxMin) why.push(`max ${Math.round(wx.maxNext3)} C`); else hit = false; }
      if(w.tmax) { const t = wx.tmax0; if(t != null && t >= w.tmax[0] && t <= w.tmax[1]) why.push(`${Math.round(t)} C`); else hit = false; }
      if(w.humid) { if(wx.humid) why.push('humid or foggy'); else hit = false; }
      if(w.cloudy) { if(wx.cloudy) why.push('cloudy'); else hit = false; }
      if(hit) out.push({name: p.name, signs: p.signs, action: p.action, why: why.join(', '), src: p.src});
    });
    return out;
  }

  // ---------------------------------------------------------- full computation
  function compute(cropIds,cycleOverride) {
    const today = todayStr();
    const wx = weather();
    const cycles = Array.isArray(cycleOverride)?cycleOverride:activeCycles(cropIds);
    const items = [], watch = [], rules = [], notes = [], alerts = [];
    cycles.forEach(c => {
      const kb = FARM_KB.get(c.cropId||c.crop);
      if(!kb) { notes.push(`${c.crop}: no matching crop record is in the knowledge catalog.`); return; }
      const schedule = FARM_KB.scheduleFor(kb.id||c.crop);
      if(!schedule || !schedule.locallyApplicable) { notes.push(`${c.crop}: the available dated template is not validated for ${FARM_KB.regionContext().label}. Review the regional guide; no dated tasks were generated.`); return; }
      if(!c.start) { notes.push(`${c.crop} (${(c.fields || []).join(', ')}): add the sowing date to get a day-by-day plan.`); return; }
      const das = diffDays(c.start, today);
      const dur = kb.duration;
      const tasks = evalTasks(c, Object.assign({}, kb, {tasks: FARM_KB.cycleTasks ? FARM_KB.cycleTasks(c, kb) : kb.tasks}), wx, today);
      tasks.forEach(t => items.push(t));
      const w = weatherWatch(kb, wx, das);
      w.forEach(x => watch.push(Object.assign({cycle: c, crop: kb.name}, x)));

      // harvest timing
      let harvest = null;
      if(dur) {
        const est1 = addDays(c.start, dur.min), est2 = addDays(c.start, dur.max);
        harvest = {from: est1, to: est2, daysLeft: diffDays(today, est1), planned: c.harvest || ''};
        if(das >= dur.min - 7 && das <= dur.max + 15) {
          const rainSoon = wx.ok && wx.rainNext3 >= 5;
          items.push({id: 'h-' + c.id, kind: 'harvest', title: `${kb.name}: harvest window ${short(est1)} to ${short(est2)}`, status: das >= dur.min ? 'due' : 'soon', critical: das >= dur.min,
            note: (kb.harvest && kb.harvest.cues ? kb.harvest.cues[0] + '. ' : '') + (rainSoon ? `Rain (${Math.round(wx.rainNext3)} mm) is forecast in 3 days: plan cover and drying space.` : ''), detail: (kb.harvest && kb.harvest.rules || []).join(' '), src: kb.sources.join(', '), cycle: c});
        }
      }
      FARM_KB.getEntries({cropId:kb.id,region:FARM_KB.regionContext()},today).forEach(entry=>{
        const actions=(entry.actions||[]).map(x=>typeof x==='string'?x:x.action||x.title||'').filter(Boolean).join(' ');
        rules.push({title:entry.title,text:[actions,entry.why,entry.if_missed].filter(Boolean).join(' '),src:(entry.sources||[]).join(', '),cropId:kb.id});
      });
    });
    // weather-only alerts
    if(wx.ok) {
      if(wx.frost) alerts.push({level: 'warn', text: `Frost risk: night minimum about ${Math.round(wx.minNext3)} C in the next 3 days. Check the selected crop and observed stage against locally valid guidance; no universal protection recipe is assumed.`, src: 'weather forecast'});
      if(wx.hotSoon) alerts.push({level: 'warn', text: `Heat: maximum near ${Math.round(wx.maxNext3)} C. Check crop stage, soil moisture and irrigation access before changing the schedule; avoid blanket watering.`, src: 'weather forecast'});
      if(wx.rainNext2 >= 8) alerts.push({level: 'info', text: `Rain: about ${Math.round(wx.rainNext2)} mm expected in 2 days. Hold irrigation and sprays; protect cut crop and open sacks.`, src: 'weather'});
      if(wx.windMax > 20) alerts.push({level: 'info', text: `Forecast wind reaches ${Math.round(wx.windMax)} km/h. Check the current product label and local drift conditions before any spray operation.`, src: 'weather forecast'});
    }
    const order = {overdue: 0, due: 1, hold: 2, soon: 3, info: 4, ok: 5};
    items.sort((a, b) => (order[a.status] - order[b.status]) || ((a.critical ? 0 : 1) - (b.critical ? 0 : 1)));
    return {today, wx, items, watch, rules, notes, alerts};
  }

  // ---------------------------------------------------------- sow now
  function sowNow(cropIds) {
    const today = todayStr(), mode = cfg().mode, wx = weather();
    const open = [], soon = [];
    const selected=new Set((cropIds||[]).map(String));
    Object.keys(FARM_KB.CROPS).forEach(name => {
      const cropId=FARM_KB.cropId(name);
      if(selected.size&&!selected.has(String(cropId))) return;
      const st = FARM_KB.sowingStatus(name, today, mode);
      const schedule=FARM_KB.scheduleFor(name);
      if(st && st.open) open.push({name, st, kb: FARM_KB.CROPS[name],schedule});
      else { const nx = FARM_KB.nextWindow(name, today, mode); if(nx && nx.inDays <= 45) soon.push({name, nx, kb: FARM_KB.CROPS[name],schedule}); }
    });
    return {today, open, soon, wx};
  }

  // ---------------------------------------------------------- rendering
  const STATUS = {overdue: ['Overdue', '#b71c1c', '#fdecea'], due: ['Do now', '#e65100', '#fff3e0'], hold: ['Hold for weather', '#6a1b9a', '#f3e5f5'], soon: ['Coming up', '#1565c0', '#e3f2fd'], info: ['Rule', '#37474f', '#eceff1'], ok: ['Done', '#2e7d32', '#e8f5e9']};
  const KIND_ICON = {irrigation: '💧', fertilizer: '🧪', spray: '🧴', harvest: '🧺', field: '🧑\u200d🌾', rule: '📌'};

  function itemHtml(it) {
    const s = STATUS[it.status] || STATUS.info;
    return `<div class="hf-card" style="border-left-color:${s[1]}">
      <div  class="u-row-between-start"><h4>${KIND_ICON[it.kind] || ''} ${ESC(it.title)}</h4><span class="hr-badge" style="background:${s[2]};color:${s[1]};white-space:nowrap">${s[0]}</span></div>
      <div class="sub">${it.cycle ? ESC(it.cycle.crop) + ' - ' + ESC((it.cycle.fields || []).join(', ')) + '<br>' : ''}${it.note ? ESC(it.note) + '<br>' : ''}${it.detail ? ESC(it.detail) : ''}${it.src ? `<br><span style="opacity:.6">Source: ${ESC(it.src)}</span>` : ''}</div></div>`;
  }
  function wxLine(wx) {
    if(!wx.ok) return '<div class="hf-owe">Weather has not loaded yet. Open the Weather page once while online, then the advice will react to the forecast.</div>';
    const d0 = wx.days[0];
    return `<div class="hf-calc">Today ${Math.round(d0.tmin)}-${Math.round(d0.tmax)} C, humidity ${Math.round(wx.rh || 0)}%, rain next 2 days ${Math.round(wx.rainNext2)} mm, wind up to ${Math.round(wx.windMax)} km/h.</div>`;
  }
  function settingsBar() {
    const c=cfg(), region=FARM_KB.regionContext();
    return `<div class="hf-calc" style="margin:6px 0">Farm defaults from Admin · ${ESC(region.label)} · ${c.mode==='barani'?'Rain-fed':'Irrigated'} · soil details come from your field records.</div>`;
  }

  // Rice cycles are dated from transplanting, so the nursery is sown weeks before the cycle start.
  function momentsDue(cycle,today) {
    if(!cycle.start)return false;
    const elapsed=diffDays(cycle.start,today),isRice=String(cycle.cropId||FARM_KB.cropId(cycle.crop)||'')==='rice';
    return elapsed>=0||(cycle.status==='planned'&&elapsed>=(isRice?-40:-14))||cycle.observedStageId==='pre-sow'||(isRice&&cycle.observedStageId==='nursery');
  }

  function renderToday(el) {
    const cycles=intelligenceCycles();
    const r = compute(_selectedCropIds,cycles);
    const m = new Date().getMonth() + 1;
    let html = `<div style="padding:0 12px 12px">${cropScopePickerHtml(FARM_KB.cropCatalog(),'Apply crop filter',false)}
      ${todayCyclePickerHtml(activeCycles(_selectedCropIds))}
      ${todayFieldPickerHtml(activeCycles(_selectedCropIds))}
      <div class="hf-split adv-intelligence-filter-actions"><button type="button" class="btn-p" onclick="FARM_ADVISOR.applyCropScope()">Apply selected filters</button><button type="button" class="btn-s" onclick="FARM_ADVISOR.clearCropScope()">Reset filters</button></div>
      ${settingsBar()}
      ${renderCycleStageGuidance(cycles,r.today)}
      <div class="hf-sect u-mt-4" >${short(r.today)} - season guide</div>
      <div class="hf-owe" style="background:var(--gp);border-color:var(--gl);color:var(--gm)">${ESC(FARM_KB.MONTH_FOCUS[m])}</div>
      ${wxLine(r.wx)}`;
    html+=renderFieldMoments(cycles.filter(cycle=>momentsDue(cycle,r.today)),r.today);
    r.alerts.forEach(a => { html += `<div class="hf-owe" ${a.level === 'warn' ? '' : 'style="background:#e3f2fd;border-color:#90caf9;color:#0d47a1"'}>${ESC(a.text)} <span style="opacity:.6">(${ESC(a.src)})</span></div>`; });
    r.rules.forEach(a => { html += `<div class="hf-owe" style="background:#fdecea;border-color:#ef9a9a;color:#7f0000"><b>${ESC(a.title)}:</b> ${ESC(a.text)} <span style="opacity:.6">(${ESC(a.src)})</span></div>`; });
    if(!cycles.length) {
      const sn = sowNow(_selectedCropIds);
      html += `<div class="hf-sect">No active crop cycle: relevant reference windows</div>` + (sn.open.length ? sn.open.map(o => `<div class="hf-card" style="border-left-color:#2e7d32;cursor:pointer" onclick="FARM_PLAN.openPlan(${jsq(o.name)})"><h4>${o.kb.emoji} ${ESC(o.name)} <span class="hr-badge hr-badge-paid">reference window</span></h4><div class="sub">${ESC(o.st.from)} to ${ESC(o.st.to)} · ${ESC(o.schedule?.status||'reference only')}<br>${ESC(o.schedule?.review_note||'Check this crop, location and current local source before acting.')}<br><b  class="u-primary-text">Open the sourced guide and cycle planner</b></div></div>`).join('') : '<div class="hf-owe">No locally applicable sowing window is loaded for this crop mode and region.</div>') + '<div class="hf-owe">Add a crop cycle with its actual sowing or transplant date to see dated field tasks here.</div>';
    }
    html += '<div class="hf-sect">What to do on your fields</div>';
    const act = r.items.filter(i => ['overdue', 'due', 'hold', 'soon', 'info'].includes(i.status));
    html += act.length ? act.map(itemHtml).join('') : '<div style="font-size:13px;color:var(--g4);padding:6px 0">Nothing is due. Every task in the plans is either done or not yet in its window.</div>';
    if(r.watch.length) {
      html += '<div class="hf-sect">Weather-driven watch list</div>' + r.watch.map(w => `<div class="hf-card" style="border-left-color:#f9a825"><h4>🐛 ${ESC(w.name)} <span style="font-weight:500;font-size:12px;color:var(--g4)">(${ESC(w.crop)}, ${ESC((w.cycle.fields || []).join(', '))})</span></h4><div class="sub">Conditions now: ${ESC(w.why)}.<br>Look for: ${ESC(w.signs)}<br>If found: ${ESC(w.action)}<br><span style="opacity:.6">Source: ${ESC(w.src)}</span></div></div>`).join('');
    }
    if(r.notes.length) html += '<div class="hf-sect">Needs your input</div>' + r.notes.map(n => `<div class="hf-owe">${ESC(n)}</div>`).join('');
    el.innerHTML = html + '</div>';
  }

  function renderSowNow(el) {
    const r = sowNow(_selectedCropIds);
    let html = `<div style="padding:0 12px 12px">${cropScopePickerHtml(FARM_KB.cropCatalog())}${settingsBar()}<div class="hf-sect u-mt-4" >Open for sowing on ${short(r.today)}</div>${wxLine(r.wx)}`;
    if(!r.open.length) html += '<div class="hf-owe">No locally available reference window is open today for this crop mode. Use the guide and your field conditions to plan.</div>';
    r.open.forEach(o => {
      const st=o.st, note=o.schedule?.review_note||'Confirm current district timing, water access, cultivar and field condition before acting.';
      html += `<div class="hf-card" style="border-left-color:#2e7d32"><div style="display:flex;justify-content:space-between"><h4>${o.kb.emoji} ${ESC(o.name)}</h4><span class="hr-badge" style="background:#fff3e0;color:#9a6700">Reference window</span></div>
        <div class="sub">Window ${ESC(st.from)} to ${ESC(st.to)} · ${ESC(o.schedule?.status||'reference only')}<br>${ESC(note)}<br><span style="opacity:.6">Sources: ${ESC((o.schedule?.source_ids||o.kb.sourceIds||[]).join(', ')||'See Crop Guide')}</span><br><button class="btn-s" onclick="FARM_PLAN.openPlan(${jsq(o.name)})">Open dated crop plan</button> <button class="btn-s" onclick="FARM_ADVISOR.guide(${jsq('crop:' + o.kb.knowledgeId)})">Review sourced guide</button></div></div>`;
    });
    if(r.soon.length) html += '<div class="hf-sect">Reference windows opening soon (45 days)</div>' + r.soon.sort((a, b) => a.nx.inDays - b.nx.inDays).map(o => `<div class="hf-owe" style="background:#e3f2fd;border-color:#90caf9;color:#0d47a1">${o.kb.emoji} <b>${ESC(o.name)}</b> in ${o.nx.inDays} days (${ESC(o.nx.window.from)} to ${ESC(o.nx.window.to)}). ${ESC(o.schedule?.review_note||'Verify with the current local source and field conditions.')}</div>`).join('');
    el.innerHTML = html + '</div>';
  }

  function cropScopePickerHtml(cropRows,applyLabel='Apply crop filter',showActions=true) {
    const names=_selectedCropIds.map(id=>cropRows.find(c=>c.knowledgeId===id)?.name).filter(Boolean);
    const summary=names.length?`${names.length} selected: ${names.slice(0,3).join(', ')}${names.length>3?'…':''}`:'All crops in Today / Sow Now';
    return `<details class="hf-card adv-scope-picker"><summary><b>Crop filter</b> · ${ESC(summary)}</summary>
      <input class="fi" type="search" placeholder="Filter crop list" oninput="FARM_ADVISOR.filterCrops(this.value)">
      <div class="adv-scope-list">${cropRows.map(c=>`<label class="adv-crop-option" data-search="${ESC(c.name.toLowerCase())}"><input class="adv-crop-scope" type="checkbox" value="${ESC(c.knowledgeId)}" ${_selectedCropIds.includes(c.knowledgeId)?'checked':''}> <span>${ESC(c.emoji||'🌱')} ${ESC(c.name)}</span></label>`).join('')}</div>
      ${showActions?`<div class="hf-split"><button class="btn-p" onclick="FARM_ADVISOR.applyCropScope()">${ESC(applyLabel)}</button><button class="btn-s" onclick="FARM_ADVISOR.clearCropScope()">Show all crops</button></div>`:''}
      <small>Select one or more crops, then apply. No selection means all active crops.</small></details>`;
  }

  function todayCyclePickerHtml(cycles) {
    const rows=cycles||[],cycleCount=_todayCycleIds.length?rows.filter(cycle=>_todayCycleIds.includes(String(cycle.id))).length:rows.length;
    const summary=_todayCycleIds.length?`${cycleCount} selected`:`All ${rows.length} matching active cycles`;
    return `<details class="hf-card adv-scope-picker"><summary><b>Crop cycles</b> · ${ESC(summary)}</summary>
      ${rows.length?`<div class="adv-scope-list adv-cycle-scope-list">${rows.map(cycle=>{
        const id=String(cycle.id),fields=fieldsForCycle(cycle),fieldNames=fields.map(field=>field.name).join(', ')||(cycle.fields||[]).join(', ')||'Fields not linked';
        const anchor=FARM_KB.cycleAnchor(cycle.cropId||cycle.crop),date=Object.prototype.hasOwnProperty.call(_todaySowingDateOverrides,id)?_todaySowingDateOverrides[id]:(cycle.start||'');
        return `<div class="adv-cycle-option"><label><input class="adv-cycle-scope" type="checkbox" value="${ESC(id)}" ${!_todayCycleIds.length||_todayCycleIds.includes(id)?'checked':''}> <span><b>${ESC(FARM_KB.canonical(cycle.cropId||cycle.crop)||cycle.crop||'Crop')}</b> · ${ESC(fieldNames)} <small>(${ESC(cycle.status||'active')})</small></span></label><div class="adv-cycle-date-row"><label>${ESC(anchor.label)}<input class="fi adv-cycle-anchor-date" type="date" data-cycle-id="${ESC(id)}" value="${ESC(date)}"></label><button type="button" class="btn-s" onclick="FARM_ADVISOR.saveTodayCycleDate(${jsq(id)})">Save to cycle</button></div></div>`;
      }).join('')}</div>`:'<div class="hf-owe">No active crop cycles match the selected crops. Add a cycle to get field-stage guidance.</div>'}
      <small>Select cycles to narrow the advice. Change a date, then apply filters to preview its stage; “Save to cycle” commits the date.</small>
      ${rows.length?`<button type="button" class="btn-s" onclick="FARM_ADVISOR.useSavedCycleDates()">Use saved cycle dates</button>`:''}</details>`;
  }

  function todayFieldPickerHtml(cycles) {
    let scoped=cycles||[];
    if(_todayCycleIds.length)scoped=scoped.filter(cycle=>_todayCycleIds.includes(String(cycle.id)));
    const fieldsById=new Map();
    scoped.forEach(cycle=>fieldsForCycle(cycle).forEach(field=>fieldsById.set(String(field.id),field)));
    const fields=[...fieldsById.values()].sort((a,b)=>String(a.name||'').localeCompare(String(b.name||'')));
    const selected=fields.filter(field=>_todayFieldIds.includes(String(field.id)));
    const summary=_todayFieldIds.length?`${selected.length} selected`:`All ${fields.length} cycle fields`;
    return `<details class="hf-card adv-scope-picker"><summary><b>Fields and soil</b> · ${ESC(summary)}</summary>
      ${fields.length?`<div class="adv-scope-list">${fields.map(field=>{const soil=FARM_KB.soilProfile(field);return `<label><input class="adv-today-field-scope" type="checkbox" value="${ESC(field.id)}" ${!_todayFieldIds.length||_todayFieldIds.includes(String(field.id))?'checked':''}> <span>${ESC(field.name)} · ${ESC(soil.label)}${field.acres?` · ${ESC(field.acres)} ac`:''}</span></label>`}).join('')}</div>`:'<div class="hf-owe">No linked fields are available for these cycles. Soil matching will be marked unknown.</div>'}
      <small>Field soil comes from Admin → Master Data. Unknown or untested soil is never guessed.</small></details>`;
  }

  function guideFieldPickerHtml(fields) {
    const selected=fields.filter(f=>_guideFieldIds.includes(String(f.id)));
    const summary=selected.length?`${selected.length} selected: ${selected.slice(0,3).map(f=>f.name).join(', ')}${selected.length>3?'…':''}`:'No soil field selected';
    return `<details class="hf-card adv-scope-picker"><summary><b>Soil context fields</b> · ${ESC(summary)}</summary>
      ${fields.length?`<div class="adv-scope-list">${fields.map(f=>{const soil=FARM_KB.soilProfile(f);return `<label><input class="adv-guide-field" type="checkbox" value="${ESC(f.id)}" ${_guideFieldIds.includes(String(f.id))?'checked':''}> <span>${ESC(f.name)} · ${ESC(soil.label)}${f.acres?` · ${ESC(f.acres)} ac`:''}</span></label>`}).join('')}</div>`:'<div class="hf-owe">Add fields in Administration → Master Data to use soil-specific guidance.</div>'}
      <div class="hf-split"><button class="btn-p" onclick="FARM_ADVISOR.applyGuideScope()">Apply fields and crops</button><button class="btn-s" onclick="FARM_ADVISOR.clearGuideFields()">Clear soil context</button></div>
      <small>Guidance is grouped by the selected fields’ recorded soil profiles.</small></details>`;
  }

  function filterCrops(query) {
    const q=String(query||'').trim().toLowerCase();
    document.querySelectorAll('.adv-crop-option').forEach(el=>{el.hidden=!!q&&!String(el.dataset.search||'').includes(q);});
  }

  function applyScopeFromControls() {
    _selectedCropIds=[...new Set([...document.querySelectorAll('.adv-crop-scope:checked')].map(el=>String(el.value)))];
    const cycleControls=[...document.querySelectorAll('.adv-cycle-scope')];
    if(cycleControls.length) {
      const selected=[...new Set(cycleControls.filter(el=>el.checked).map(el=>String(el.value)))],available=new Set(activeCycles(_selectedCropIds).map(cycle=>String(cycle.id)));
      const matched=selected.filter(id=>available.has(id));
      _todayCycleIds=selected.length===cycleControls.length||!matched.length?[]:matched;
    }
    const fieldControls=[...document.querySelectorAll('.adv-today-field-scope')];
    if(fieldControls.length) {
      const selected=[...new Set(fieldControls.filter(el=>el.checked).map(el=>String(el.value)))],cycles=activeCycles(_selectedCropIds).filter(cycle=>!_todayCycleIds.length||_todayCycleIds.includes(String(cycle.id))),available=new Set(cycles.flatMap(cycle=>fieldsForCycle(cycle).map(field=>String(field.id))));
      const matched=selected.filter(id=>available.has(id));
      _todayFieldIds=selected.length===fieldControls.length||!matched.length?[]:matched;
    }
    document.querySelectorAll('.adv-cycle-anchor-date').forEach(input=>{
      const id=String(input.dataset.cycleId||''),cycle=(S.cycles||[]).find(row=>String(row.id)===id),value=String(input.value||'');
      if(!cycle||!value||!validIsoDate(value)||value===String(cycle.start||''))delete _todaySowingDateOverrides[id];
      else _todaySowingDateOverrides[id]=value;
    });
    if(document.querySelector('.adv-guide-field')) _guideFieldIds=[...new Set([...document.querySelectorAll('.adv-guide-field:checked')].map(el=>String(el.value)))];
    const domain=document.getElementById('adv-guide-domain')?.value||'';
    _guideDomainId=_selectedCropIds.length?'':domain;
    _guideSearchResults=[];
    renderIntelligencePage();
  }

  function clearCropScope() {
    _selectedCropIds=[]; _todayCycleIds=[]; _todayFieldIds=[]; Object.keys(_todaySowingDateOverrides).forEach(id=>delete _todaySowingDateOverrides[id]);
    _guideDomainId=''; _guideSearchResults=[]; renderIntelligencePage();
  }

  function saveTodayCycleDate(cycleId) {
    const id=String(cycleId||''),cycle=(S.cycles||[]).find(row=>String(row.id)===id),input=[...document.querySelectorAll('.adv-cycle-anchor-date')].find(row=>row.dataset.cycleId===id),date=String(input?.value||'');
    if(!cycle||!validIsoDate(date)){if(typeof toast==='function')toast('Choose a valid cycle date first');return false;}
    cycle.start=date;delete _todaySowingDateOverrides[id];
    if(typeof save==='function')save();
    renderIntelligencePage();
    if(typeof toast==='function')toast('Cycle date saved; Farm Intelligence updated');
    return true;
  }

  function useSavedCycleDates() {
    Object.keys(_todaySowingDateOverrides).forEach(id=>delete _todaySowingDateOverrides[id]);
    renderIntelligencePage();
  }

  function clearGuideFields() {
    _guideFieldIds=[]; renderIntelligencePage();
  }

  function soilGroups(fields) {
    const groups=new Map();
    fields.forEach(field=>{
      const soil=FARM_KB.soilProfile(field), key=JSON.stringify([soil.texture,soil.salinityClass,soil.sodicityClass,(soil.constraints||[]).slice().sort()]);
      if(!groups.has(key)) groups.set(key,{soil,fields:[]});
      groups.get(key).fields.push(field);
    });
    return [...groups.values()];
  }

  function fieldsForCycle(cycle) {
    const rows=Array.isArray(S.fields)?S.fields:[];
    const ids=typeof afmFieldIdsFor==='function'?afmFieldIdsFor(cycle):[];
    if(ids.length)return rows.filter(field=>ids.includes(String(field.id)));
    const names=new Set((cycle.fields||[]).map(value=>String(value).toLowerCase()));
    return rows.filter(field=>names.has(String(field.name).toLowerCase()));
  }
  function stageForCycle(cycle,today) {
    const id=String(cycle.cropId||FARM_KB.cropId(cycle.crop)||''),guide=FARM_KB.fieldGuide(id),stages=guide?.stages||[];
    if(!stages.length)return null;
    const observed=stages.find(stage=>stage.id===cycle.observedStageId);
    if(observed)return observed;
    if(!cycle.start)return null;
    const elapsed=diffDays(cycle.start,today)-(Number(FARM_KB.cycleAnchor(id).dayOffset)||0);
    const timing=FARM_KB.cycleTiming?FARM_KB.cycleTiming(cycle):null,start=stage=>FARM_KB.timedDay?FARM_KB.timedDay(timing,stage.start_day):Number(stage.start_day);
    return stages.filter(stage=>start(stage)<=elapsed).sort((a,b)=>start(b)-start(a))[0]||null;
  }
  function renderCycleStageGuidance(cycles,today) {
    if(!(cycles||[]).length)return '';
    const cards=cycles.map(cycle=>{
      const cropId=String(cycle.cropId||FARM_KB.cropId(cycle.crop)||''),cropName=FARM_KB.canonical(cropId)||cycle.crop||'Crop',guide=FARM_KB.fieldGuide(cropId),stage=stageForCycle(cycle,today),anchor=FARM_KB.cycleAnchor(cropId),hasDate=!!cycle.start;
      const preview=Object.prototype.hasOwnProperty.call(_todaySowingDateOverrides,String(cycle.id)),observed=!!(cycle.observedStageId&&!preview&&stage?.id===cycle.observedStageId),elapsed=hasDate?diffDays(cycle.start,today)-(Number(anchor.dayOffset)||0):null;
      const fields=fieldsForCycle(cycle),groups=fields.length?soilGroups(fields):[{soil:FARM_KB.soilProfile(null),fields:[]}];
      let soilHtml=groups.map(group=>{
        const soil=group.soil,soilGuide=guide?.soil||{},notes=[];
        if((soil.constraints||[]).some(value=>value==='salinity'||value==='sodicity')&&soilGuide.saline)notes.push(soilGuide.saline);
        const textureKey=soil.textureGroup==='loamy'?'loamy':soil.texture==='clay'?'clay':soil.texture;
        if(textureKey&&soilGuide[textureKey])notes.push(soilGuide[textureKey]);
        const practices=fields.length&&typeof FARM_KB.getPractices==='function'?FARM_KB.getPractices({cropId,region:FARM_KB.regionContext(),soil}):[];
        const fieldLabel=group.fields.map(field=>field.name).join(', ')||'No field selected';
        const practiceHtml=practices.length?`<details class="adv-soil-practices"><summary>Knowledge-matched soil practices · ${practices.length}</summary><ul>${practices.map(practice=>`<li><b>${ESC(practice.title||'Soil practice')}:</b> ${ESC(practice.action||'')} ${practice.why?`<br><b>Why:</b> ${ESC(practice.why)}`:''}${practice.compromise?`<br><b>Do not compromise:</b> ${ESC(practice.compromise)}`:''}</li>`).join('')}</ul></details>`:'';
        return `<div class="adv-soil-group"><b>${ESC(fieldLabel)}</b> · ${ESC(soil.label)}${notes.map(note=>`<div class="sub">${ESC(note)}</div>`).join('')||'<div class="sub">No crop-specific soil note is recorded for this profile. Use the stage checks and measured soil/water results; no texture-based rate is inferred.</div>'}${practiceHtml}</div>`;
      }).join('');
      const taskHtml=stage?.tasks?.length?`<details class="adv-stage-checks"><summary>All ${stage.tasks.length} stage checks</summary><ol>${stage.tasks.map(task=>{const day=Number(task.day)+Number(anchor.dayOffset||0);return `<li><b>${ESC(task.title||'Field check')}</b> ${Number.isFinite(day)?`<span class="hr-badge">Day ${day>=0?'+':''}${ESC(day)}</span>`:''}<div class="sub">${ESC(task.action||'')} ${task.check?`<br><b>Check:</b> ${ESC(task.check)}`:''}</div></li>`}).join('')}</ol></details>`:'';
      const firstTask=stage?.tasks?.[0];
      const phase=stage?`${observed?'Observed in field':'Estimated phase'} · ${stage.name}`:hasDate?'No phase window matched yet':'Choose a cycle date to estimate this crop phase';
      const dayLabel=elapsed===null?'':elapsed>=0?`${elapsed} days after ${anchor.label.toLowerCase()}`:`${Math.abs(elapsed)} days before ${anchor.label.toLowerCase()}`;
      return `<article class="hf-card adv-stage-guidance" data-cycle-id="${ESC(cycle.id)}"><div class="adv-stage-heading"><div><h4>${ESC(cropName)} · ${ESC(phase)}</h4><div class="sub">${ESC(fields.map(field=>field.name).join(', ')||(cycle.fields||[]).join(', ')||'No linked field')} · ${hasDate?`${ESC(anchor.label)} ${ESC(typeof fmtDate==='function'?fmtDate(cycle.start):cycle.start)}${dayLabel?` · ${ESC(dayLabel)}`:''}`:'Cycle date missing'}</div></div>${stage?`<span class="hr-badge">${observed?'Field observation':'Knowledge estimate'}</span>`:''}</div>
        ${stage?.trigger?`<div class="sub u-mt-7" ><b>Stage cue:</b> ${ESC(stage.trigger)} ${stage.objective?`<br><b>Focus:</b> ${ESC(stage.objective)}`:''}</div>`:''}
        ${firstTask?`<div class="hf-calc adv-stage-priority"><b>Priority check · ${ESC(firstTask.title||'Field check')}:</b> ${ESC(firstTask.action||'')} ${firstTask.check?`<br><b>Confirm:</b> ${ESC(firstTask.check)}`:''}</div>`:''}
        ${stage?.avoid?`<div class="hf-owe adv-stage-avoid"><b>Do not:</b> ${ESC(stage.avoid)}</div>`:''}
        ${stage?.small_win?`<div class="hf-calc"><b>Often-overlooked practice:</b> ${ESC(stage.small_win)}</div>`:''}
        ${taskHtml}
        <details class="adv-stage-soil"><summary>Soil-specific guidance · ${fields.length?groups.length+' soil group(s)':'no soil record'}</summary>${soilHtml}</details>
        ${preview?'<div class="sub">Preview only. The saved cycle date is unchanged until you choose “Save to cycle”.</div>':''}
        ${!stage&&hasDate?'<div class="sub">Day anchors are reference prompts. Check the field stage and crop guide; this date falls before the first matching stage window.</div>':''}
        ${guide?.region_note?`<div class="sub adv-stage-limit">${ESC(guide.region_note)}</div>`:''}</article>`;
    }).join('');
    return `<div class="hf-sect">Current crop phases · from the in-app knowledge guide</div>${cards}`;
  }
  function fieldMomentKey(cycle,group) { return `${cycle.id}:${group.fields.map(field=>String(field.id)).sort().join(',')}`; }
  function fieldMomentAlreadyHandled(cycleId,fieldIds,momentId,today) {
    return (S.fieldObservations||[]).some(row=>row.type==='field_moment_response'&&row.cycleId===cycleId&&row.momentId===momentId&&row.date===today&&(fieldIds.length?(row.fieldIds||[]).some(id=>fieldIds.includes(String(id))):!(row.fieldIds||[]).length));
  }
  function storyEvidenceLabel(story) {
    if(!story)return '';
    const status=String(story.verification_status||'');
    if(story.story_type==='illustrative_vignette')return 'Illustrative teaching story';
    if(story.story_type==='reported_farmer_case')return status.startsWith('source_reviewed_')?'Farmer case: source reviewed':'Farmer story: citation unverified';
    if(story.story_type==='documented_programme_case')return status.startsWith('source_reviewed_')?'Programme case: source reviewed':'Programme case: source unverified';
    if(story.story_type==='documented_agricultural_humour')return 'Farmer humour: cultural record';
    if(story.story_type==='documented_cultural_record')return 'Cultural record: not agronomic evidence';
    if(story.story_type==='official_registry_record')return status.startsWith('source_reviewed_')?'Official record: source reviewed':'Official record: source unverified';
    if(story.story_type==='peer_reviewed_field_demonstration')return status.startsWith('source_reviewed_')?'Field study: source reviewed':'Field study: source unverified';
    return `Evidence ${story.evidence_grade||'unrated'}`;
  }
  function storyStatusText(story) {
    switch(story?.verification_status) {
      case 'not_a_documentary_case': return 'Illustrative teaching vignette; not a documentary farmer case.';
      case 'user_compilation_missing_original_citation': return 'User-supplied teaching account; its original citation was not verified.';
      case 'source_reviewed_institutional_case_report': return 'Institutional case report source reviewed; outcomes remain as reported, with no independent yield or machinery-cost comparison.';
      case 'source_reviewed_development_program_case_report': return 'Development-program case report source reviewed; the bundled comparison has no independent measured yield or cost.';
      case 'source_reviewed_programme_comparison': return 'Programme comparison source reviewed; finance, input access, advice and buyer access were bundled, so one practice cannot be credited alone.';
      case 'source_reviewed_randomized_block_trial': return 'Replicated field-trial source reviewed; results are limited to the reported site, season, treatments and measured outcomes.';
      case 'source_reviewed_field_survey': return 'Field-survey source reviewed; prevalence does not mean every plant or the whole crop was lost.';
      case 'source_reviewed_official_field_survey': return 'Official field-survey source reviewed; observational results do not establish a single causal practice or farm forecast.';
      case 'source_reviewed_observational_survey': return 'Observational survey source reviewed; participation and practices were not randomized, so the association is not a guaranteed effect.';
      case 'source_reviewed_multi_location_farmer_trial': return 'Farmer-participatory trial source reviewed; its system and locations limit transfer to other farms.';
      case 'source_reviewed_single_site_single_season_trial': return 'Single-site, single-season trial source reviewed; use as a comparison to test locally, not a regional guarantee.';
      case 'source_reviewed_single_site_single_variety_trial': return 'Single-site trial on one variety source reviewed; validate storage, climate and cultivar fit locally.';
      case 'source_reviewed_cultural_record': return 'Cultural or humour record source reviewed; it is not evidence that a ritual changes crop health, yield or profit.';
      case 'source_reviewed_press_report': return 'Press-reported farmer case source reviewed; it describes one dated event, not a current price or typical margin.';
      case 'source_reviewed_government_extension_case': return 'Government extension case source reviewed; this participant report is not an independent trial or current cost estimate.';
      case 'source_reviewed_single_farmer_programme_case': return 'Single-farmer programme case source reviewed; reported sale and retained seed do not establish yield or profit without area and full costs.';
      case 'source_reviewed_institutional_case_report': return 'Institutional farmer case source reviewed; reported results have no independent yield or full-cost comparison.';
      case 'source_reviewed_official_registry': return 'Official registry source reviewed; this record does not establish variety performance.';
      case 'source_reviewed_smallholder_comparison': return 'Source-reviewed comparison reported for participating households; the factsheet does not establish that one practice alone caused the difference.';
      case 'source_reviewed_extension_program_outcome': return 'Source-reviewed extension-program result; study setting and implementation limit transfer to other farms.';
      case 'source_reviewed_reference': return 'Study source reviewed; results remain limited to the reported region and study design.';
      default: return 'Reference only; verify the source and local field applicability.';
    }
  }
  function fieldMomentQualityHtml(moment) {
    const checks=moment?.quality_screen||{};
    const labels=[['reliable','Reliable'],['relevant','Relevant'],['cost_saving','Cost saving'],['real_or_actual','Real / actual']];
    if(!labels.some(([key])=>checks[key])) return '';
    return `<details class="sub field-moment-quality u-mt-7" ><summary><b>Four checks before acting</b></summary><ul>${labels.map(([key,label])=>{const check=checks[key];return check?`<li><b>${label} · ${ESC(String(check.status||'qualified').replaceAll('_',' '))}:</b> ${ESC(check.note||'Review the linked source and local fit.')}</li>`:''}).join('')}</ul></details>`;
  }
  function fieldMomentPriceLines(moment) {
    return (moment.price_keys||[]).map(priceKeyId=>{
      const key=FARM_KB.getPriceKey(priceKeyId),quote=typeof MARKET_INTEL!=='undefined'&&MARKET_INTEL.getKnowledgeQuote?MARKET_INTEL.getKnowledgeQuote(priceKeyId):null;
      if(!key)return '';
      const status=quote?.status==='current'?'current Market Prices quote':quote?.status==='stale'?'stale Market Prices quote':quote?.status==='currency_mismatch'?'quote needs a new currency-matched entry':'no Market Prices quote entered';
      const value=quote?.price!=null?`${ESC(quote.currency||'')} ${Number(quote.price).toLocaleString('en-US')} / ${ESC(quote.unit||key.price_unit||'unit')} · ${ESC(status)}${quote.date?` · ${ESC(quote.date)}`:''}`:ESC(status);
      return `<div class="sub"><b>Cost check · ${ESC(key.title||priceKeyId)}:</b> ${value} <button class="btn-s" onclick="MARKET_INTEL.openKnowledgePrice(${jsq(priceKeyId)})">Review in Market Prices</button></div>`;
    }).join('');
  }
  function renderFieldMoments(cycles,today) {
    const cards=[];
    (cycles||[]).forEach(cycle=>{
      const cropId=String(cycle.cropId||FARM_KB.cropId(cycle.crop)||''),stage=stageForCycle(cycle,today);
      if(!cropId||!stage)return;
      const cycleProfile=FARM_KB.cycleProfileOf?FARM_KB.cycleProfileOf(cycle):null,profileId=cycleProfile?cycleProfile.id:'';
      const fields=fieldsForCycle(cycle),groups=fields.length?soilGroups(fields):[{soil:FARM_KB.soilProfile(null),fields:[]}];
      groups.forEach(group=>{
        const fieldIds=group.fields.map(field=>String(field.id));
        const candidates=FARM_KB.matchFieldMoments({cropId,stageId:stage.id,soil:group.soil,region:FARM_KB.regionContext(),establishment:cycle.establishment==='direct'?'direct':'transplant',profile:profileId})
          .filter(moment=>!fieldMomentAlreadyHandled(cycle.id,fieldIds,moment.id,today))
          .sort((a,b)=>({regional:0,'same-country':1,global:2,international:3}[a.regionFit]??4)-({regional:0,'same-country':1,global:2,international:3}[b.regionFit]??4)||({critical:0,high:1,medium:2,low:3}[a.priority]??4)-({critical:0,high:1,medium:2,low:3}[b.priority]??4));
        if(!candidates.length)return;
        const groupKey=fieldMomentKey(cycle,group),hash=[...groupKey].reduce((value,char)=>((value*31)+char.charCodeAt(0))>>>0,0);
        const regionalCount=candidates.filter(candidate=>candidate.regionFit==='regional').length,override=_momentOverrides[groupKey]||0;
        const firstIndex=regionalCount?hash%regionalCount:((hash+_momentSessionSeed)>>>0)%candidates.length;
        const index=(firstIndex+override)%candidates.length;
        const moment=candidates[index],story=moment.story_id?FARM_KB.storyForMoment(moment.story_id):null;
        const fieldNames=group.fields.map(field=>field.name).join(', ')||'Field profile not recorded';
        const sources=FARM_KB.getSources(moment.source_ids||[]);
        const sourceLinks=sources.map(source=>source.url?`<a href="${ESC(source.url)}" target="_blank" rel="noopener">${ESC(source.title||source.id)}</a>`:ESC(source.title||source.id)).join(' · ');
        const evidenceLabel=moment.verification_status==='peer_reviewed_region_bound_result'?'Research result: region-bound':storyEvidenceLabel(story)||`Evidence ${moment.evidence_grade||'unrated'}`;
        const effectData=(moment.measured_effects||[]).length?moment.measured_effects:(story?.measured_effects||[]);
        const effects=effectData.map(effect=>`<div class="sub"><b>Reported comparison:</b> ${ESC(effect.value)} ${ESC(effect.unit)} · ${ESC(effect.context||effect.comparison||'')} ${effect.not_a_forecast?'· Not a local forecast':''}</div>`).join('');
        const regionNote=moment.regionFit==='regional'?'':`<div class="sub"><b>Comparative evidence · ${ESC(moment.regionEvidenceLabel||'Other-region reference')}.</b> Treat it as a comparison, and check the source limits and local conditions before adapting it.</div>`;
        const priceLines=fieldMomentPriceLines(moment);
        cards.push(`<article class="hf-card field-moment-card" style="border-left:4px solid ${moment.priority==='critical'?'#b42318':'#237a57'}">
          <div  class="u-row-between-start"><h4>🌱 ${ESC(moment.title)}</h4><span class="hr-badge">${ESC(evidenceLabel)}</span></div>
          <div class="sub"><b>${ESC(cycle.crop)} · ${cycleProfile?ESC(cycleProfile.short||cycleProfile.label)+' · ':''}${ESC(stage.name)} · ${ESC(fieldNames)}</b><br><b>Why now:</b> ${ESC(moment.trigger||'This crop stage is active.')}<br><b>Check:</b> ${ESC(moment.check)}<br><b>Do:</b> ${ESC(moment.do)}<br><b>Avoid:</b> ${ESC(moment.avoid)}<br><b>Why it matters:</b> ${ESC(moment.why)}<br><b>If missed:</b> ${ESC(moment.risk_if_missed||'Record the field result and ask for locally matched guidance.')}<br><b>Can the loss be reversed?</b> ${ESC(moment.reversibility||'Not established for this field and source.')}<br><b>Economic check:</b> ${ESC(moment.economic_check||'Compare expected benefit with current input, labor and water costs.')} ${effects}${priceLines}</div>
          ${fieldMomentQualityHtml(moment)}
          ${regionNote}
          ${story?`<details  class="u-mt-7"><summary><b>Farmer story: ${ESC(story.title)}</b></summary><div class="sub">${ESC(story.story)}<br><b>Take-away:</b> ${ESC(story.lesson)}${story.discussion_question?`<br><b>Ask yourself:</b> ${ESC(story.discussion_question)}`:''}<br><b>Evidence note:</b> ${ESC(storyStatusText(story))}</div></details>`:''}
          ${sourceLinks?`<div  class="u-mt-5">Evidence: ${sourceLinks}</div>`:''}
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:9px"><button class="btn-s" onclick="FARM_ADVISOR.respondToFieldMoment(${jsq(moment.id)},${jsq(cycle.id)},${jsq(fieldIds.join(','))},'checked')">Checked this</button><button class="btn-s" onclick="FARM_ADVISOR.respondToFieldMoment(${jsq(moment.id)},${jsq(cycle.id)},${jsq(fieldIds.join(','))},'not_applicable')">Not relevant today</button><button class="btn-s" onclick="FARM_ADVISOR.respondToFieldMoment(${jsq(moment.id)},${jsq(cycle.id)},${jsq(fieldIds.join(','))},'mismatch')">This does not fit</button><button class="btn-s" onclick="FARM_ADVISOR.anotherFieldMoment(${jsq(groupKey)})">Another field tip</button></div>
          </div></article>`);
      });
    });
    return cards.length?`<div class="hf-sect">For the crop stages in your fields · tap to record what you find</div>${cards.join('')}`:'';
  }

  function renderDomainFieldMoments(domainId,stageId,selectedFields,region,stageName) {
    if(!domainId||!stageId)return '';
    const groups=selectedFields.length?soilGroups(selectedFields):[{soil:FARM_KB.soilProfile(null),fields:[]}],cards=[];
    groups.forEach(group=>{
      const fieldIds=group.fields.map(field=>String(field.id)),cycleId=`domain:${domainId}:${stageId}`;
      const candidates=FARM_KB.matchFieldMoments({domainId,stageId,soil:group.soil,region})
        .filter(moment=>!fieldMomentAlreadyHandled(cycleId,fieldIds,moment.id,todayStr()))
        .sort((a,b)=>({regional:0,'same-country':1,global:2,international:3}[a.regionFit]??4)-({regional:0,'same-country':1,global:2,international:3}[b.regionFit]??4)||({critical:0,high:1,medium:2,low:3}[a.priority]??4)-({critical:0,high:1,medium:2,low:3}[b.priority]??4));
      if(!candidates.length)return;
      const groupKey=`${cycleId}:${fieldIds.sort().join(',')}`,hash=[...groupKey].reduce((value,char)=>((value*31)+char.charCodeAt(0))>>>0,0);
      const startIndex=((hash+_momentSessionSeed+(_momentOverrides[groupKey]||0))>>>0)%candidates.length;
      const ordered=candidates.map((_,index)=>candidates[(index+startIndex)%candidates.length]);
      const fieldLabel=group.fields.map(field=>field.name).join(', ')||group.soil.label;
      // A farmer-selected enterprise stage shows every applicable prompt; only the order varies by session.
      ordered.forEach(moment=>{
        const story=moment.story_id?FARM_KB.storyForMoment(moment.story_id):null;
        const sources=FARM_KB.getSources(moment.source_ids||[]),sourceLinks=sources.map(source=>source.url?`<a href="${ESC(source.url)}" target="_blank" rel="noopener">${ESC(source.title||source.id)}</a>`:ESC(source.title||source.id)).join(' · ');
        const evidenceLabel=moment.verification_status==='peer_reviewed_region_bound_result'?'Research result: region-bound':storyEvidenceLabel(story)||`Evidence ${moment.evidence_grade||'unrated'}`;
        const effectData=(moment.measured_effects||[]).length?moment.measured_effects:(story?.measured_effects||[]);
        const effects=effectData.map(effect=>`<div class="sub"><b>Reported comparison:</b> ${ESC(effect.value)} ${ESC(effect.unit)} · ${ESC(effect.context||effect.comparison||'')} ${effect.not_a_forecast?'· Not a local forecast':''}</div>`).join('');
        const regionNote=moment.regionFit==='regional'?'':`<div class="sub"><b>Comparative evidence · ${ESC(moment.regionEvidenceLabel||'Other-region reference')}.</b> Treat it as a comparison, and check the source limits and local conditions before adapting it.</div>`;
        cards.push(`<article class="hf-card field-moment-card" style="border-left:4px solid ${moment.priority==='critical'?'#b42318':'#237a57'}"><div  class="u-row-between-start"><h4>🌱 ${ESC(moment.title)}</h4><span class="hr-badge">${ESC(evidenceLabel)}</span></div>
          <div class="sub"><b>${ESC(FARM_KB.DATA.productionDomains.find(domain=>domain.id===domainId)?.name||domainId)} · ${ESC(stageName||stageId)} · ${ESC(fieldLabel)}</b><br><b>Why now:</b> ${ESC(moment.trigger)}<br><b>Check:</b> ${ESC(moment.check)}<br><b>Do:</b> ${ESC(moment.do)}<br><b>Avoid:</b> ${ESC(moment.avoid)}<br><b>Why it matters:</b> ${ESC(moment.why)}<br><b>If missed:</b> ${ESC(moment.risk_if_missed)}<br><b>Can the loss be reversed?</b> ${ESC(moment.reversibility)}<br><b>Economic check:</b> ${ESC(moment.economic_check)} ${effects}${fieldMomentPriceLines(moment)}</div>
          ${fieldMomentQualityHtml(moment)}
          ${regionNote}
          ${story?`<details  class="u-mt-7"><summary><b>Reported experience: ${ESC(story.title)}</b></summary><div class="sub">${ESC(story.story)}<br><b>Take-away:</b> ${ESC(story.lesson)}${story.discussion_question?`<br><b>Ask yourself:</b> ${ESC(story.discussion_question)}`:''}<br><b>Evidence note:</b> ${ESC(storyStatusText(story))}</div></details>`:''}
          ${sourceLinks?`<div  class="u-mt-5">Evidence: ${sourceLinks}</div>`:''}
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:9px"><button class="btn-s" onclick="FARM_ADVISOR.respondToFieldMoment(${jsq(moment.id)},${jsq(cycleId)},${jsq(fieldIds.join(','))},'checked')">Checked this</button><button class="btn-s" onclick="FARM_ADVISOR.respondToFieldMoment(${jsq(moment.id)},${jsq(cycleId)},${jsq(fieldIds.join(','))},'not_applicable')">Not relevant today</button><button class="btn-s" onclick="FARM_ADVISOR.respondToFieldMoment(${jsq(moment.id)},${jsq(cycleId)},${jsq(fieldIds.join(','))},'mismatch')">This does not fit</button></div></div></article>`);
      });
    });
    if(cards.length)return `<div class="hf-sect">Field-side prompt for ${ESC(stageName||stageId)} · record what you checked</div>${cards.join('')}`;
    const available=FARM_KB.matchFieldMoments({domainId,stageId,soil:FARM_KB.soilProfile(selectedFields[0]||null),region});
    return available.length?'<div class="hf-owe">You have checked every matching prompt for today. Review tomorrow or change the stage if the animals have moved to a different management phase.</div>':'<div class="hf-owe">No reviewed field prompt is available for this stage and region yet. The enterprise guide and source library remain available.</div>';
  }

  function guideSources(ids) {
    return FARM_KB.getSources(ids||[]).map(src=>{
      const title=src.title||src.source_id||src.id||'Source', url=src.url||src.source_url||src.href||'';
      return url?`<a href="${ESC(url)}" target="_blank" rel="noopener">${ESC(title)}</a>`:ESC(title);
    }).join(' · ');
  }

  function guideList(items) {
    return (items||[]).map(x=>`<li>${ESC(typeof x==='string'?x:x.action||x.title||x.text||JSON.stringify(x))}</li>`).join('');
  }

  function renderCropGuide(crop, selectedFields, region, data) {
    if(!crop) return '';
    const guide=FARM_KB.getGuide(crop.id), schedule=FARM_KB.scheduleFor(crop.id);
    const fieldGuide=FARM_KB.fieldGuide(crop.id);
    const cycleAnchor=FARM_KB.cycleAnchor(crop.id);
    const lessons=(data.planLessons||[]).filter(x=>(x.crop_ids||[]).includes(crop.id));
    let html=`<section class="hf-card adv-crop-guide" data-guide-crop="${ESC(crop.id)}"><h3>${ESC(crop.emoji||'🌱')} ${ESC(crop.name)} · ${ESC(crop.scientific||crop.type||'Crop')}</h3>
      <div class="sub"><b>${ESC(guide?.decision_focus||guide?.title||'Crop guidance')}</b><br>Region: ${ESC(region.label)} · Evidence: ${ESC(guide?.evidence||'Not rated')} · Status: ${ESC(guide?.status||'No guide record')}<br>${ESC(guide?.transferability||'Check current local sources and observed field conditions before acting.')}${guide?.status==='reference_only'?'<br><b>Reference material:</b> validate local cultivar, season, label and market fit before action.':''}</div>`;
    if(fieldGuide) {
      html+=`<div class="hf-sect">Field-side crop cycle · stage prompts, not fixed dates</div><div class="hf-calc"><b>Calendar anchor:</b> ${ESC(cycleAnchor.label)}. ${ESC(fieldGuide.region_note||'Verify dates, varieties and input choices with current local guidance.')} Use the stage cue and crop response to move forward; record when the field reaches each stage.</div>`;
      const guideStages=fieldGuide.stages||[];
      const selectedStage=guideStages.find(stage=>stage.id===_cropGuideStageIds[crop.id])||guideStages[0];
      if(selectedStage) {
        _cropGuideStageIds[crop.id]=selectedStage.id;
        const matchingCycles=(S.cycles||[]).filter(cycle=>String(cycle.cropId||FARM_KB.cropId(cycle.crop)||'')===crop.id&&cycle.status!=='completed'&&cycle.status!=='cancelled');
        html+=`<div class="hf-split"><label class="fl">Show guidance for stage<select class="fsel" onchange="FARM_ADVISOR.setCropGuideStage(${jsq(crop.id)},this.value)">${guideStages.map(stage=>`<option value="${ESC(stage.id)}" ${stage.id===selectedStage.id?'selected':''}>${ESC(stage.name||stage.id)}</option>`).join('')}</select></label>${matchingCycles.length?`<div class="fl">Crop cycle dates${matchingCycles.map(cycle=>`<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:5px;padding:7px 9px;border:1px solid var(--g2);border-radius:9px"><span>${ESC((cycle.fields||[]).join(', '))} · ${ESC(cycle.start||'Sowing date missing')}</span><button type="button" class="btn-s" onclick="openCycleModal(${jsq(cycle.id)})">Edit date</button></div>`).join('')}</div>`:''}</div>`;
      }
      guideStages.filter(stage=>!selectedStage||stage.id===selectedStage.id).forEach((stage,index)=>{
        html+=`<details class="hf-card" ${index===0?'open':''}><summary style="cursor:pointer;font-weight:700;color:var(--gd)">${ESC(stage.name||stage.id)} · ${stage.tasks?.length||0} guided checks</summary>
          <div class="sub u-mt-8" ><b>Window:</b> ${ESC(stage.window||'Use crop stage and field condition')}<br><b>Stage trigger:</b> ${ESC(stage.trigger||'Confirm visually in the field')}<br><b>Objective:</b> ${ESC(stage.objective||'Protect crop establishment and avoid preventable loss.')}</div>
          <ol style="padding-left:20px">${(stage.tasks||[]).map(task=>{const day=(Number(task.day)||0)+cycleAnchor.dayOffset;return `<li style="margin:8px 0"><b>${ESC(task.title||'Field check')}</b> <span class="hr-badge">Day ${day>=0?'+':''}${ESC(day)}</span><div class="sub">${ESC(task.action||'')}<br><b>Check:</b> ${ESC(task.check||'Record what you observe.')}</div></li>`;}).join('')}</ol>
          ${stage.avoid?`<div class="hf-calc" style="border-left:3px solid #c46b59"><b>Do not:</b> ${ESC(stage.avoid)}</div>`:''}
          ${stage.small_win?`<div class="hf-calc" style="border-left:3px solid #5b9870"><b>Often-overlooked small practice:</b> ${ESC(stage.small_win)}</div>`:''}
          </details>`;
      });
      if(fieldGuide.misconceptions?.length) html+=`<div class="hf-sect">Common misunderstandings to correct</div>${fieldGuide.misconceptions.map(item=>`<div class="hf-card"><div style="color:#8b3f31"><b>Misconception:</b> ${ESC(item.belief)}</div><div class="sub u-mt-4" ><b>What to do instead:</b> ${ESC(item.correction)}</div></div>`).join('')}`;
      if(fieldGuide.small_wins?.length) html+=`<div class="hf-sect">Small checks with outsized payoff</div><div class="hf-card"><ul>${guideList(fieldGuide.small_wins)}</ul></div>`;
      if(fieldGuide.sources?.length) html+=`<div class="hf-calc"><b>Field guide evidence:</b> ${guideSources(fieldGuide.sources)} · Source-specific rates and thresholds remain regional references until locally validated.</div>`;
    }
    if(schedule?.locallyApplicable) {
      const windows=Object.values(schedule.sowing||{}).flat(), tasks=schedule.tasks||[];
      html+=`<div class="hf-sect">Calendar and establishment</div><div class="hf-calc">${windows.length?`Sowing windows: ${windows.map(w=>`${ESC(w.from)} to ${ESC(w.to)}${w.grade?` (${w.grade})`:''}`).join(' · ')}`:'No sowing window is encoded.'}${schedule.duration?`<br>Reference duration: ${schedule.duration.min}–${schedule.duration.max} days.`:''}<br><b>Schedule status:</b> ${ESC(schedule.status||'reference only')}. ${ESC(schedule.review_note||'Check current district guidance and field condition.')}</div>`;
      if(tasks.length) html+=`<div class="hf-sect">Cycle schedule (${tasks.length} reference tasks)</div>${tasks.map(t=>`<div class="hf-card"><h4>${ESC(t.title||t.kind||'Field task')}${t.critical?' · critical window':''}</h4><div class="sub">Day ${ESC(t.from)}${t.to!==t.from?`–${ESC(t.to)}`:''}${t.repeatEvery?` · repeat every ${ESC(t.repeatEvery)} days`:''}<br>${ESC(t.detail||'')}<br><span style="opacity:.65">Source: ${ESC((t.sources||[]).join(', ')||t.src||'Imported calendar template')}</span></div></div>`).join('')}`;
    } else html+=`<div class="hf-owe">No locally validated dated calendar for ${ESC(region.label)}. This crop guide remains available; dates from other regions will not create this farm’s tasks.</div>`;
    const econ=guide?.economics||{};
    if(guide) html+=`<div class="hf-sect">Farm economics</div><div class="hf-calc"><b>Budget basis:</b> ${ESC(econ.budget_unit||'Use a per-field and per-cycle budget')}<br><b>Main cost drivers:</b> ${ESC((econ.dominant_costs||[]).join(' · ')||'Not specified')}<br><b>Margin drivers:</b> ${ESC((econ.main_margin_drivers||[]).join(' · ')||'Not specified')}<br><b>Often missed:</b> ${ESC(econ.often_ignored_cost_or_loss||'Record labor, water, harvest, storage and sale costs')}<br><b>Decision rule:</b> ${ESC(econ.decision_rule||'Compare with the farm baseline using current prices in Season Planning.')}</div>`;
    if(guide?.priority_actions?.length) html+=`<div class="hf-sect">High-value actions</div><div class="hf-card"><ul>${guideList(guide.priority_actions)}</ul></div>`;
    if(guide?.nonnegotiables?.length) html+=`<div class="hf-sect">Do not compromise on</div><div class="hf-card"><ul>${guideList(guide.nonnegotiables)}</ul></div>`;
    if(guide?.localization_gaps?.length) html+=`<div class="hf-sect">Check locally before acting</div><div class="hf-owe"><ul>${guideList(guide.localization_gaps)}</ul></div>`;
    const playbooks=FARM_KB.getPlaybooks({cropId:crop.id,domainId:'',region}).filter(p=>(p.crop_ids||[]).includes(crop.id));
    if(playbooks.length) html+=`<div class="hf-sect">${ESC(crop.name)} decision playbooks</div>${playbooks.map(p=>`<div class="hf-card"><h4>${ESC(p.title)}</h4><div class="sub">${ESC(p.display_summary||'')}<br><b>Start with lower-cost choices</b><ul>${guideList(p.low_capital_options_first)}</ul><b>Decision steps</b><ol>${guideList(p.decision_steps)}</ol>${p.sources?.length?`<br>Sources: ${guideSources(p.sources)}`:''}</div></div>`).join('')}`;
    if(selectedFields.length) soilGroups(selectedFields).forEach(group=>{
      const soil=group.soil, fit=guide?.soil_fit||{}, ctx={cropId:crop.id,domainId:guide?.domain_id||'',region,soil};
      const fitLines=[];
      const legacyTexture=soil.textureGroup==='loamy'?'loamy':soil.textureGroup==='clayey'?'clay':soil.textureGroup==='sandy'?'sandy':soil.texture;
      const fitText=fit[soil.texture]||fit[legacyTexture];
      if(fitText) fitLines.push(`<b>${ESC(soil.texture)}:</b> ${ESC(fitText)}`);
      if((soil.constraints.includes('salinity')||soil.constraints.includes('sodicity'))&&fit.saline) fitLines.push(`<b>Salinity / sodicity:</b> ${ESC(fit.saline)}`);
      const fieldSoilText=fieldGuide?.soil?.[soil.texture]||fieldGuide?.soil?.[legacyTexture];
      if(fieldSoilText) fitLines.push(`<b>Crop guidance for ${ESC(soil.texture)}:</b> ${ESC(fieldSoilText)}`);
      if((soil.constraints.includes('salinity')||soil.constraints.includes('sodicity'))&&fieldGuide?.soil?.saline) fitLines.push(`<b>Saline/sodic precaution:</b> ${ESC(fieldGuide.soil.saline)}`);
      if(fit.rule) fitLines.push(ESC(fit.rule));
      if(!fitLines.length) fitLines.push('Record soil and irrigation-water test results before choosing amendments or nutrient rates.');
      html+=`<div class="hf-sect">Soil precautions · ${ESC(group.fields.map(f=>f.name).join(', '))}</div><div class="hf-calc"><b>Recorded profile:</b> ${ESC(soil.label)}<br>${fitLines.join('<br>')}<br><b>Scope:</b> applies only to the selected fields in this soil group.</div>`;
      const practices=FARM_KB.getPractices(ctx).filter(p=>p.crop===crop.id||p.crop==='*');
      if(practices.length) html+=`<div class="hf-sect">Do / avoid for ${ESC(group.fields.map(f=>f.name).join(', '))}</div>${practices.map(p=>`<div class="hf-card"><h4>${ESC(p.title)} <span class="hr-badge">${ESC(p.crop==='*'?'shared soil practice':p.priority||'practice')}</span></h4><div class="sub">${ESC(p.action)}<br><b>Why it matters:</b> ${ESC(p.why||'')}<br><b>Commonly missed cost:</b> ${ESC(p.ignored_cost||'')}<br><b>Do not compromise:</b> ${ESC(p.compromise||'')}<br>Evidence ${ESC(p.evidence||'')} · Sources: ${guideSources(p.sources)}</div></div>`).join('')}`;
    });
    else html+='<div class="hf-owe">Select one or more fields above to see precautions for their recorded soil profiles. No field is chosen automatically.</div>';
    const thresholds=FARM_KB.getThresholds(crop.id);
    if(thresholds.length) html+=`<div class="hf-sect">${ESC(crop.name)} scouting and economic thresholds</div>${thresholds.map(t=>{
      const local=FARM_KB.regionMatches(t.region,region), criteria=(t.criteria||[]).map(x=>`${x.metric}: ${x.minimum??x.value??''}${x.maximum!=null&&x.maximum!==x.minimum?`–${x.maximum}`:''} ${x.unit||''}`).join(' · ');
      return `<div class="hf-card"><h4>${ESC(t.pest_name||t.title)} <span class="hr-badge">${local?'Regional source match':'Other-region reference'}</span></h4><div class="sub">${ESC(t.title)}<br><b>Threshold:</b> ${ESC(criteria||'No numeric value')}<br><b>Sampling:</b> ${ESC(t.sampling_method||'See source method')}<br><b>Crop stage / cultivar:</b> ${ESC((t.crop_stage||[]).join(', ')||t.cultivar||'Not specified')}<br><b>Action:</b> ${ESC(t.action_policy||'Monitoring only; no pesticide action implied.')}<br><b>Transfer:</b> ${ESC(t.transferability||'Do not apply outside the trial/source context.')}<br>Sources: ${guideSources(t.sources)}</div></div>`;
    }).join('')}`;
    const entries=FARM_KB.getEntries({cropId:crop.id,region},todayStr());
    if(entries.length) html+=`<div class="hf-sect">${ESC(crop.name)} and regional advisories in date</div>${entries.map(e=>`<div class="hf-card"><h4>${ESC(e.title)} · ${ESC(e.valid_from)} to ${ESC(e.valid_until)}</h4><div class="sub">${ESC((e.actions||[]).map(x=>typeof x==='string'?x:x.action||'').join(' · '))}<br>${ESC(e.why||'')}${e.if_missed?`<br><b>If missed:</b> ${ESC(e.if_missed)}`:''}<br>Sources: ${guideSources(e.sources)}</div></div>`).join('')}`;
    if(lessons.length) html+=`<div class="hf-sect">Reusable lessons tagged to ${ESC(crop.name)}</div>${lessons.map(x=>`<div class="hf-card"><h4>${ESC(x.title)}</h4><div class="sub">${ESC(x.reusable_rule)}<br><b>Not reused:</b> ${ESC((x.not_verified_or_reused||[]).join(' · '))}<br>Sources: ${guideSources(x.source_ids)}</div></div>`).join('')}`;
    if(guide?.sources?.length) html+=`<div class="hf-sect">${ESC(crop.name)} evidence and sources</div><div class="hf-calc">${guideSources(guide.sources)}<br><br>${ESC(guide.evidence||'')} · ${ESC(guide.transferability||'')}</div>`;
    return html+'</section>';
  }

  function renderGuide(el) {
    const data=FARM_KB.DATA, region=FARM_KB.regionContext(), cropRows=FARM_KB.cropCatalog(), fields=Array.isArray(S.fields)?S.fields:[];
    const selectedCrops=cropRows.filter(c=>_selectedCropIds.includes(c.knowledgeId));
    const domains=(data.productionDomains||[]).slice();
    const selectedFields=fields.filter(f=>_guideFieldIds.includes(String(f.id)));
    let html=`<div style="padding:0 12px 16px">${settingsBar()}${cropScopePickerHtml(cropRows)}${guideFieldPickerHtml(fields)}
      <div class="hf-split"><label class="fl">Production area (use when no crop is selected)<select class="fsel" id="adv-guide-domain"><option value="">Choose a production area</option>${domains.map(d=>`<option value="${ESC(d.id)}" ${d.id===_guideDomainId?'selected':''}>${ESC(d.name||d.title||d.id)}</option>`).join('')}</select></label><button class="btn-p" onclick="FARM_ADVISOR.applyGuideScope()">Apply guide scope</button></div>`;
    if(selectedCrops.length) html+=selectedCrops.map(c=>renderCropGuide(FARM_KB.getCropRecord(c.knowledgeId),selectedFields,region,data)).join('');
    else if(_guideDomainId) {
      const guide=FARM_KB.getGuideForDomain(_guideDomainId);
      const enterpriseGuide=FARM_KB.fieldGuideForDomain(_guideDomainId);
      html+=guide?`<section class="hf-card"><h3>${ESC(guide.title||_guideDomainId)}</h3><div class="sub"><b>${ESC(guide.decision_focus||guide.title||'Production guide')}</b><br>Region: ${ESC(region.label)} · Evidence: ${ESC(guide.evidence||'Not rated')} · Status: ${ESC(guide.status||'No guide record')}<br>${ESC(guide.transferability||'Use current local professional guidance.')}</div></section>`:'<div class="hf-owe">No production guide is available for this area yet.</div>';
      if(enterpriseGuide?.management_stages?.length) html+=`<div class="hf-sect">Enterprise work from setup through sale</div>${enterpriseGuide.management_stages.map(stage=>`<div class="hf-card"><h4>${ESC(stage.name)} <span class="hr-badge">${ESC(stage.timing||'Stage based')}</span></h4><div class="sub"><b>Trigger:</b> ${ESC(stage.trigger||'Inspect the enterprise')}<ul>${guideList(stage.actions)}</ul>${stage.avoid?`<div style="color:#8b3f31"><b>Avoid:</b> ${ESC(stage.avoid)}</div>`:''}${stage.small_win?`<div style="color:#2d6a45;margin-top:4px"><b>Small practical win:</b> ${ESC(stage.small_win)}</div>`:''}</div></div>`).join('')}`;
      if(enterpriseGuide?.management_stages?.length) {
        const stages=enterpriseGuide.management_stages,selected=stages.find(stage=>stage.id===_domainGuideStageIds[_guideDomainId])||stages[0];
        _domainGuideStageIds[_guideDomainId]=selected.id;
        html+=`<div class="hf-split"><label class="fl">What stage are you managing now?<select class="fsel" id="adv-domain-stage" onchange="FARM_ADVISOR.setDomainGuideStage(this.value)">${stages.map(stage=>`<option value="${ESC(stage.id)}" ${stage.id===selected.id?'selected':''}>${ESC(stage.name)}</option>`).join('')}</select></label></div>`;
        html+=renderDomainFieldMoments(_guideDomainId,selected.id,selectedFields,region,selected.name);
      }
      if(enterpriseGuide?.red_flags?.length) html+=`<div class="hf-sect">Stop and get local expert help</div><div class="hf-owe"><ul>${guideList(enterpriseGuide.red_flags)}</ul></div>`;
      if(enterpriseGuide?.economics) html+=`<div class="hf-calc"><b>Enterprise economics:</b> ${ESC(enterpriseGuide.economics)}</div>`;
      if(enterpriseGuide?.sources?.length) html+=`<div class="hf-calc"><b>Evidence:</b> ${guideSources(enterpriseGuide.sources)}</div>`;
      if(guide?.priority_actions?.length) html+=`<div class="hf-sect">Priority actions</div><div class="hf-card"><ul>${guideList(guide.priority_actions)}</ul></div>`;
      if(guide?.nonnegotiables?.length) html+=`<div class="hf-sect">Do not compromise on</div><div class="hf-card"><ul>${guideList(guide.nonnegotiables)}</ul></div>`;
      const practices=[];
      soilGroups(selectedFields).forEach(group=>{
        html+=`<div class="hf-sect">Soil precautions · ${ESC(group.fields.map(f=>f.name).join(', '))}</div><div class="hf-calc"><b>Recorded profile:</b> ${ESC(group.soil.label)}<br>Record soil and water test results before choosing amendment or nutrient rates.</div>`;
        practices.push(...FARM_KB.getPractices({domainId:_guideDomainId,region,soil:group.soil}).filter(p=>p.crop==='*'));
      });
      [...new Map(practices.map(p=>[p.id||p.title,p])).values()].forEach(p=>{html+=`<div class="hf-card"><h4>${ESC(p.title)}</h4><div class="sub">${ESC(p.action)}<br><b>Why it matters:</b> ${ESC(p.why||'')}<br><b>Do not compromise:</b> ${ESC(p.compromise||'')}<br>Sources: ${guideSources(p.sources)}</div></div>`;});
      if(!selectedFields.length) html+='<div class="hf-owe">Select fields to see soil-specific precautions. No field is chosen automatically.</div>';
      const plays=FARM_KB.getPlaybooks({domainId:_guideDomainId,region}).filter(p=>(p.domain_ids||[]).includes(_guideDomainId));
      if(plays.length) html+=`<div class="hf-sect">${ESC(guide?.title||_guideDomainId)} decision playbooks</div>${plays.map(p=>`<div class="hf-card"><h4>${ESC(p.title)}</h4><div class="sub">${ESC(p.display_summary||'')}<br><b>Lower-capital options</b><ul>${guideList(p.low_capital_options_first)}</ul><b>Decision steps</b><ol>${guideList(p.decision_steps)}</ol><br>Sources: ${guideSources(p.sources)}</div></div>`).join('')}`;
    } else html+='<div class="hf-owe">Choose one or more crops above to see only those crop guides, or choose a production area. No crop or field is selected automatically.</div>';
    const canSearch=selectedCrops.length||_guideDomainId;
    html+=`<div class="hf-sect">Search sources for the selected crop${selectedCrops.length===1?'':'s'}</div><div class="hf-split"><input class="fi" id="kb-search-query" value="${ESC(_guideSearchQuery)}" placeholder="Search sources for the selected crop(s)" onkeydown="if(event.key==='Enter')FARM_ADVISOR.searchKnowledge()"><button class="btn-p" onclick="FARM_ADVISOR.searchKnowledge()" ${canSearch?'':'disabled'}>Search scoped source library</button></div>`;
    if(_guideSearchResults.length) html+=`<div class="hf-card"><b>${_guideSearchResults.length} crop- and region-scoped source matches for “${ESC(_guideSearchQuery)}”</b>${_guideSearchResults.map(r=>`<div style="border-top:1px solid var(--g1);padding:8px 0"><b>${ESC(r.title)}</b><div class="sub">${ESC(r.excerpt||r.summary||'')}${r.scopeNotice?`<br><span style="color:#9a6700">${ESC(r.scopeNotice)}</span>`:''}${r.source?.url?`<br><a href="${ESC(r.source.url)}" target="_blank" rel="noopener">Open source</a>`:''}</div></div>`).join('')}</div>`;
    html+='</div>';
    el.innerHTML=html;
  }

  // ---------------------------------------------------------- page + dashboard
  function tabsHtml() {
    const t = (k, l) => `<div class="section-tab ${_tab === k ? 'active' : ''}" data-tab="${k}" onclick="FARM_ADVISOR.showTab(${jsq(k)})">${l}</div>`;
    return t('today', '🧭 Today') + t('sow', '🌱 Sow Now') + t('guide', '📘 Crop Guide') + t('climate', '🌦 Climate Timing');
  }
  function ensureTabs() {
    const bar = document.getElementById('engine-tabs'); if(!bar) return;
    if(!bar.querySelector('[data-adv]')) {
      const wrap = document.createElement('span'); wrap.setAttribute('data-adv', '1'); wrap.style.display = 'contents';
      bar.insertBefore(wrap, bar.firstChild);
    }
    bar.querySelector('[data-adv]').innerHTML = tabsHtml();
    if(!document.getElementById('adv-fix')) { const s = document.createElement('style'); s.id = 'adv-fix'; s.textContent = '#engine-tabs{display:flex;gap:2px;overflow-x:auto}#engine-tabs .section-tab{white-space:nowrap;flex:0 0 auto}'; document.head.appendChild(s); }
    const note = document.getElementById('engine-status-banner');
    if(note) note.innerHTML = `🧭 In-house farm advisor. Combines your crop cycles, field records, forecast and ${FARM_KB.DATA.fieldGuides?.length||0} detailed stage and enterprise guides. Correct the calendar to the stage you observe. Price entry and quotes live in Market Prices.`;
  }
  function showTab(k) {
    _tab = k; ensureTabs();
    document.querySelectorAll('#engine-tabs .section-tab').forEach(t => t.classList.toggle('active', t.getAttribute('data-tab') === k));
    renderIntelligencePage();
  }
  function renderIntelligencePage() {
    const el = document.getElementById('engine-page-content'); if(!el) return;
    ensureTabs();
    if(!['today', 'sow', 'guide', 'climate'].includes(_tab)) { _tab = 'today'; }
    document.querySelectorAll('#engine-tabs .section-tab').forEach(t => t.classList.toggle('active', t.getAttribute('data-tab') === _tab));
    try { _tab === 'today' ? renderToday(el) : _tab === 'sow' ? renderSowNow(el) : _tab === 'guide' ? renderGuide(el) : FARM_CLIMATE_TIMING.renderPage(el); }
    catch(e) { el.innerHTML = '<div style="padding:20px;font-size:13px;color:var(--rd)">The advisor could not read this farm data: ' + ESC(e.message) + '</div>'; }
  }
  async function checkKnowledgeUpdate(){
    const result=await FARM_KB.refreshLatest();
    renderIntelligencePage();
    renderKnowledgeSettings();
    if(result.updated)toast(`Farm Intelligence data updated to v${result.version}`);
    else if(result.error)toast(`Knowledge update unavailable: ${result.error}`);
    else toast(`Farm Intelligence data v${result.version} is current`);
  }
  async function importKnowledgeFile(input){
    const file=input?.files?.[0];if(!file)return;
    try{const result=await FARM_KB.importDatabaseText(await file.text());renderIntelligencePage();renderKnowledgeSettings();toast(`Knowledge database updated to v${result.version}`);}
    catch(error){renderKnowledgeSettings(error.message);toast(`Knowledge update not applied: ${error.message}`);}
    finally{input.value='';}
  }
  function renderKnowledgeSettings(errorMessage){
    const target=document.getElementById('farm-knowledge-update-settings');if(!target||!FARM_KB?.getDataUpdateStatus)return;
    const update=FARM_KB.getDataUpdateStatus();
    const origin=update.origin==='online'?'Updated from the online knowledge library':update.origin==='cached'?'Using the saved offline update':'Using the bundled offline database';
    const error=errorMessage||update.error;
    target.innerHTML=`<div class="hf-card" style="padding:11px;margin:0"><div style="font-size:13px;font-weight:700;color:var(--tx)">Database v${ESC(update.datasetVersion)}</div><div  class="u-meta-mt-3">${ESC(origin)}${update.lastChecked?` · checked ${ESC(update.lastChecked)}`:''}</div>${error?`<div class="sub" role="status" style="color:var(--rd);margin-top:6px">${ESC(error)}</div>`:'<div class="sub u-mt-6" role="status" >Knowledge updates affect the installed crop and livestock guidance library. Farm records remain on this device.</div>'}<div style="display:flex;gap:7px;flex-wrap:wrap;margin-top:9px"><button type="button" class="btn-s" onclick="FARM_ADVISOR.checkKnowledgeUpdate()">Check for update</button><button type="button" class="btn-s" onclick="document.getElementById('farm-kb-import').click()">Import database JSON</button><input id="farm-kb-import" type="file" accept="application/json,.json" hidden onchange="FARM_ADVISOR.importKnowledgeFile(this)"></div><small>Import a trusted Villicus knowledge database JSON file. Invalid or incompatible files are rejected.</small></div>`;
  }
  function respondToFieldMoment(momentId,cycleId,fieldIdsSerialized,action){
    const moment=(FARM_KB.DATA.fieldMoments||[]).find(row=>row.id===momentId);if(!moment)return;
    let note='';
    if(action==='mismatch'){note=prompt('What is different in this field? This note is stored only in your farm records.');if(note===null||!note.trim())return;}
    if(!Array.isArray(S.fieldObservations))S.fieldObservations=[];
    const cycle=(S.cycles||[]).find(row=>row.id===cycleId),ids=String(fieldIdsSerialized||'').split(',').filter(Boolean).map(String);
    const selectedDomainId=String(cycleId||'').startsWith('domain:')?String(cycleId).split(':')[1]:'';
    S.fieldObservations.push({id:typeof uid==='function'?uid():`obs-${Date.now()}`,type:'field_moment_response',momentId,cropId:moment.crop_id||'',domainId:selectedDomainId||moment.domain_id||'',cycleId,fieldIds:ids,date:todayStr(),action,note:String(note||''),recordedAt:new Date().toISOString(),knowledgeVersion:FARM_KB.DATA.dataset?.version||''});
    if(typeof save==='function')save();renderIntelligencePage();toast(action==='checked'?'Field check recorded locally':action==='not_applicable'?'Marked not relevant today':'Your field correction was recorded locally');
  }
  function anotherFieldMoment(groupKey){_momentOverrides[groupKey]=(_momentOverrides[groupKey]||0)+1;renderIntelligencePage();}
  function setDomainGuideStage(stageId){
    const guide=FARM_KB.fieldGuideForDomain(_guideDomainId),stage=(guide?.management_stages||[]).find(item=>item.id===String(stageId||''));
    if(!stage)return;
    _domainGuideStageIds[_guideDomainId]=stage.id;_guideSearchResults=[];renderIntelligencePage();
  }
  function setCropGuideStage(cropId,stageId){
    const guide=FARM_KB.fieldGuide(cropId),stage=(guide?.stages||[]).find(item=>item.id===String(stageId||''));
    if(!stage)return;
    _cropGuideStageIds[cropId]=stage.id;_guideSearchResults=[];renderIntelligencePage();
  }
  function renderDashStrip() {
    const el = document.getElementById('engine-dash-strip'); if(!el) return;
    try {
      const r = compute();
      const top = r.items.filter(i => ['overdue', 'due', 'hold'].includes(i.status)).slice(0, 3);
      const rows = []
        .concat(r.alerts.slice(0, 1).map(a => `<div class="hf-owe u-mb-5" >⚠ ${ESC(a.text)}</div>`))
        .concat(top.map(i => { const s = STATUS[i.status]; return `<div class="hf-card" style="border-left-color:${s[1]};padding:8px 10px;margin-bottom:5px"><div style="display:flex;justify-content:space-between;gap:6px"><b  class="u-text-sm">${KIND_ICON[i.kind] || ''} ${ESC(i.title)}</b><span class="hr-badge" style="background:${s[2]};color:${s[1]}">${s[0]}</span></div><div class="sub">${i.cycle ? ESC(i.cycle.crop) + ' - ' + ESC((i.cycle.fields || []).join(', ')) : ''}</div></div>`; }));
      const sn = sowNow();
      if(sn.open.length) rows.push(`<div class="hf-owe" style="background:var(--gp);border-color:var(--gl);color:var(--gm);margin-bottom:5px">🌱 Open for sowing: ${sn.open.map(o => ESC(o.name)).join(', ')}</div>`);
      if(!rows.length) rows.push(`<div style="font-size:12px;color:var(--g4);padding:6px 0">${ESC(FARM_KB.MONTH_FOCUS[new Date().getMonth() + 1])}</div>`);
      el.innerHTML = rows.join('');
    } catch(e) { el.innerHTML = '<div  class="u-meta">Advisor unavailable: ' + ESC(e.message) + '</div>'; }
  }
  // Keep the farm master list as identity links only. Guidance, dates, recipes and evidence stay in the canonical database.
  const KB_VERSION = String(FARM_KB.DATA.dataset?.version || 'in-house');
  function seedCrops() {
    try {
      if(!Array.isArray(S.crops)) S.crops=[];
      let changed=false;
      S.crops.forEach(x=>{
        const storedId=String(x.knowledgeId||'');
        const id=FARM_KB.getCropRecord(storedId)?storedId:FARM_KB.cropId(x.name);
        if(storedId&&!FARM_KB.getCropRecord(storedId)) { delete x.knowledgeId; changed=true; }
        if(id&&!x.knowledgeId) { x.knowledgeId=id; changed=true; }
        if(id) {
          const canonical=FARM_KB.canonical(id);
          if(canonical&&x.name!==canonical) { x.name=canonical; changed=true; }
          const catalog=FARM_KB.cropCatalog().find(c=>c.knowledgeId===id);
          if(catalog&&!x.emoji) { x.emoji=catalog.emoji||'🌱'; changed=true; }
        }
      });
      if(changed) save();
      return changed;
    } catch(e) { return false; }
  }
  return {
    seedCrops, compute, sowNow, renderToday, renderIntelligencePage, renderDashStrip, showTab, setCropGuideStage,
    weatherSnapshot: weather,
    invalidateCache() {},                       // nothing is cached: rules run on live data
    set(k, v) {
      if(k==='mode'&&typeof FARM_SETTINGS!=='undefined') FARM_SETTINGS.set('waterMode',v==='barani'?'barani':'irrigated');
      else { if(!S.advisor) S.advisor={}; S.advisor[k]=v; save(); }
      renderIntelligencePage();
    },
    guide(n) {
      const value=String(n||'');
      if(value.startsWith('domain:')) { _guideDomainId=value.slice(7); _selectedCropIds=[]; }
      else { const id=value.startsWith('crop:')?value.slice(5):FARM_KB.cropId(value); _selectedCropIds=id?[String(id)]:[]; _guideDomainId=''; }
      _guideSearchResults=[]; _tab='guide'; renderIntelligencePage();
    },
    setGuideField(id) { _guideFieldIds=id?[String(id)]:[]; renderIntelligencePage(); },
    applyCropScope:applyScopeFromControls,
    applyGuideScope:applyScopeFromControls,
    clearCropScope,saveTodayCycleDate,useSavedCycleDates,
    clearGuideFields,
    checkKnowledgeUpdate,importKnowledgeFile,renderKnowledgeSettings,respondToFieldMoment,anotherFieldMoment,setDomainGuideStage,
    filterCrops,
    async searchKnowledge() {
      const el=document.getElementById('kb-search-query'); _guideSearchQuery=el?el.value.trim():'';
      if(!_guideSearchQuery||(!_selectedCropIds.length&&!_guideDomainId)) { _guideSearchResults=[]; renderIntelligencePage(); return; }
      try { _guideSearchResults=await FARM_KB.searchKnowledge(_guideSearchQuery,12,{cropIds:_selectedCropIds,domainIds:_guideDomainId?[_guideDomainId]:[],regionId:FARM_KB.regionContext().id}); }
      catch(e) { _guideSearchResults=[{title:'Local source library unavailable',excerpt:e.message}]; }
      renderIntelligencePage();
    },
  };
})();

if (typeof window !== 'undefined') {
  window.FARM_ADVISOR = FARM_ADVISOR;
}

