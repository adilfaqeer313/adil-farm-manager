/* ================================================================
   CROP CALENDAR + CROP PLANNER  (in-house, from farm-knowledge.js)
   My Farm   : every task of every active cycle, placed on real dates from its sowing / transplant date
   By Crop   : a year chart of sowing, nursery, transplant and harvest windows for all library crops
   Plan a Crop: pick a crop and date to review its dated, source-limited template
   Notes     : the older regional events and your own custom events
   ================================================================ */

const FARM_PLAN = (() => {
  const ESC = s => (typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c])));
  const P = d => new Date(d + 'T00:00:00');
  const iso = x => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  const addDays = (d, n) => { const x = P(d); x.setDate(x.getDate() + n); return iso(x); };
  const diffDays = (a, b) => Math.round((P(b) - P(a)) / 86400000);
  const short = d => P(d).toLocaleDateString('en-GB', {day: 'numeric', month: 'short'});
  const cfg = () => { if(!S.advisor) S.advisor = {mode: 'irrigated'}; return S.advisor; };
  const KIND_ICON = {irrigation: '💧', fertilizer: '🧪', spray: '🧴', harvest: '🧺', field: '🧑\u200d🌾', rule: '📌'};
  const KIND_TYPE = {irrigation: 'Irrigation', fertilizer: 'Fertilizer', spray: 'Spray'};
  let _tab = 'farm', _planCrop = '', _planDate = '', _planAcres = 1, _planVariety = '', _planMethod = '';
  const planCycle = () => ({crop: _planCrop, cropId: FARM_KB.cropId(_planCrop), start: _planDate, variety: _planVariety, establishment: _planMethod});

  // ------------------------------------------------------------ the schedule builder
  function build(cropName, start, o) {
    o = o || {};
    const name = FARM_KB.canonical(cropName); if(!name) return null;
    const kb = FARM_KB.CROPS[name];
    const schedule = o.cycle && FARM_KB.timedSchedule ? FARM_KB.timedSchedule(o.cycle, FARM_KB.scheduleFor(name)) : FARM_KB.scheduleFor(name);
    const locallyApplicable = !!(schedule && schedule.locallyApplicable);
    const acres = Number(o.acres) > 0 ? Number(o.acres) : 1;
    const mode = o.mode || cfg().mode;
    const stages = (locallyApplicable ? (schedule.stages || []) : []).map(s => ({label: s.label, from: s.from, to: s.to, dateFrom: addDays(start, s.from), dateTo: addDays(start, s.to)}));
    const tasks = (locallyApplicable ? (schedule.tasks || []) : []).map(t => ({id: t.id, kind: t.kind, title: t.title, from: t.from, to: t.to, dateFrom: addDays(start, t.from), dateTo: addDays(start, t.to), critical: !!t.critical, detail: t.detail, src: t.src, repeatEvery: t.repeatEvery || 0, referenceOnly:schedule.status !== 'active'}));
    tasks.sort((a, b) => a.dateFrom.localeCompare(b.dateFrom));
    let harvest = null;
    if(locallyApplicable && schedule.duration) harvest = {dateFrom: addDays(start, schedule.duration.min), dateTo: addDays(start, schedule.duration.max), cues: (schedule.harvest && schedule.harvest.cues) || [], rules: (schedule.harvest && schedule.harvest.rules) || []};
    const check = !locallyApplicable ? {open:false,regionUnavailable:true} : kb.anchor === 'transplant' ? null : FARM_KB.sowingStatus(name, start, mode);
    const seedKg = check && check.open && check.seedKg ? check.seedKg : null;
    return {name, kb, schedule, locallyApplicable, start, acres, stages, tasks, harvest, check, seedKg, pests: [], climate: []};
  }

  function doneFor(cycle, t) {
    const type = KIND_TYPE[t.kind]; if(!type) return false;
    const lo = addDays(cycle.start, t.from - 3), hi = addDays(cycle.start, t.to + 3);
    return (S.activities || []).some(a => a.type === type && a.date >= lo && a.date <= hi && (a.cycleId === cycle.id || (a.fields || []).some(f => (cycle.fields || []).includes(f))));
  }

  // ------------------------------------------------------------ small renderers
  function taskCard(t, extra) {
    const when = t.dateFrom === t.dateTo ? short(t.dateFrom) : `${short(t.dateFrom)} to ${short(t.dateTo)}`;
    const col = extra && extra.color ? extra.color : (t.critical ? '#e65100' : 'var(--bl)');
    const badge = extra && extra.badge ? extra.badge : t.referenceOnly ? 'Reference · review' : when;
    const showDate = !!(extra && extra.badge) || !!t.referenceOnly;
    return `<div class="hf-card" style="border-left-color:${col}">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start"><h4>${KIND_ICON[t.kind] || ''} ${ESC(t.title)}</h4><span class="hr-badge" style="white-space:nowrap;${extra && extra.badgeStyle ? extra.badgeStyle : ''}">${ESC(badge)}</span></div>
      <div class="sub">${extra && extra.who ? ESC(extra.who) + '<br>' : ''}${showDate ? ESC(when) + '<br>' : ''}${t.repeatEvery ? 'Repeat every ' + t.repeatEvery + ' days in this window<br>' : ''}${ESC(t.detail || '')}${t.critical && !t.referenceOnly ? ' <b>Critical</b>' : ''}${t.src ? `<br><span style="opacity:.6">Source: ${ESC(t.src)}</span>` : ''}</div></div>`;
  }
  function statsLine() {
    const crops=Object.keys(FARM_KB.CROPS), local=crops.map(n=>FARM_KB.scheduleFor(n)).filter(x=>x&&x.locallyApplicable);
    const tasks=local.reduce((n,x)=>n+(x.tasks||[]).length,0), wins=local.reduce((n,x)=>n+Object.values(x.sowing||{}).reduce((m,a)=>m+a.length,0),0);
    const fieldGuides=(FARM_KB.DATA.fieldGuides||[]).length;
    return `<div class="hf-owe" style="background:var(--gp);border-color:var(--gl);color:var(--gm)">📚 In-house knowledge: <b>${crops.length} crops</b> · ${fieldGuides} detailed stage and enterprise guides · ${local.length} region-matched calendar references · ${tasks} reference tasks · ${wins} reference sowing windows for ${ESC(FARM_KB.regionContext().label)}. Guides and evidence retain their own region limits.</div>`;
  }

  // ------------------------------------------------------------ MY FARM
  function renderFarm() {
    const today = todayStr();
    const cycles = (S.cycles || []).filter(c => !['completed', 'cancelled'].includes(c.status));
    let html = statsLine();
    const missing = cycles.filter(c => !c.start || !FARM_KB.canonical(c.crop));
    const ev = [];
    cycles.filter(c => c.start && FARM_KB.canonical(c.crop)).forEach(c => {
      const pl = build(c.crop, c.start, {cycle: c, acres: (S.fields || []).filter(f => (c.fields || []).includes(f.name)).reduce((n, f) => n + (Number(f.acres) || 0), 0) || 1});
      pl.tasks.forEach(t => ev.push({cycle: c, t, done: doneFor(c, t)}));
      if(pl.harvest) ev.push({cycle: c, done: false, t: {id: 'h', kind: 'harvest', title: `${pl.name} reference harvest window`, dateFrom: pl.harvest.dateFrom, dateTo: pl.harvest.dateTo, critical: false, referenceOnly:true, detail: (pl.harvest.cues[0] || '') + (pl.harvest.rules[0] ? '. ' + pl.harvest.rules[0] : ''), src: pl.kb.sources.join(', ')}});
      else if(c.harvest) ev.push({cycle:c,done:false,t:{id:'farm-harvest-'+c.id,kind:'harvest',title:`${pl.name} planned harvest (farm record)`,dateFrom:c.harvest,dateTo:c.harvest,critical:false,detail:'Date entered for this crop cycle.',src:'Farm record'}});
    });
    const who = c => `${c.emoji || ''} ${c.crop} - ${(c.fields || []).join(', ')}`;
    const bucket = {overdue: [], now: [], soon: [], later: [], reference: [], referenceLater: [], done: []};
    ev.forEach(e => {
      const t = e.t;
      if(e.done) bucket.done.push(e);
      else if(t.referenceOnly) {
        if(t.dateTo < today) return;
        else if(t.dateFrom <= addDays(today, 14)) bucket.reference.push(e);
        else if(t.dateFrom <= addDays(today, 120)) bucket.referenceLater.push(e);
      }
      else if(t.dateTo < today && KIND_TYPE[t.kind]) bucket.overdue.push(e);
      else if(t.dateTo < today) return;
      else if(t.dateFrom <= today) bucket.now.push(e);
      else if(t.dateFrom <= addDays(today, 14)) bucket.soon.push(e);
      else if(t.dateFrom <= addDays(today, 120)) bucket.later.push(e);
    });
    Object.keys(bucket).forEach(k => bucket[k].sort((a, b) => a.t.dateFrom.localeCompare(b.t.dateFrom)));
    if(!cycles.length) html += `<div class="hf-owe" style="background:#fff3e0;border-color:#ffcc80;color:#e65100"><b>No active crop cycle.</b> The calendar for your fields comes from a cycle's sowing date. Add a cycle in Cycles, or open <b>Plan a Crop</b> to see any crop's complete schedule first.</div>`;
    missing.forEach(c => { html += `<div class="hf-owe"><b>${ESC(c.crop)}</b> (${ESC((c.fields || []).join(', '))}): ${!c.start ? 'add the sowing date to the cycle to get its calendar.' : 'this crop is not in the library yet.'}</div>`; });
    const sect = (title, list, extra) => list.length ? `<div class="hf-sect">${title} (${list.length})</div>` + list.slice(0, extra && extra.max || 40).map(e => taskCard(e.t, Object.assign({who: who(e.cycle)}, extra && extra.fn ? extra.fn(e) : {}))).join('') : '';
    html += sect('Overdue: nothing logged', bucket.overdue, {fn: () => ({color: '#b71c1c', badge: 'Overdue', badgeStyle: 'background:#fdecea;color:#b71c1c'})});
    html += sect('Due now', bucket.now, {fn: () => ({color: '#e65100', badge: 'Do now', badgeStyle: 'background:#fff3e0;color:#e65100'})});
    html += sect('Next 14 days', bucket.soon);
    html += sect('Later this season', bucket.later, {max: 25});
    html += sect('Review reference windows (not validated tasks)', bucket.reference, {max: 30});
    html += sect('Reference windows later this season', bucket.referenceLater, {max: 25});
    if(bucket.done.length) html += `<details class="hf-more"><summary>Done (${bucket.done.length})</summary>${bucket.done.slice(0, 30).map(e => taskCard(e.t, {who: who(e.cycle), color: '#2e7d32', badge: 'Done', badgeStyle: 'background:#e8f5e9;color:#2e7d32'})).join('')}</details>`;
    // sowing windows that are open or about to open, from the library
    try {
      const sn = FARM_ADVISOR.sowNow();
      html += '<div class="hf-sect">Sowing windows now and soon</div>';
      html += sn.open.length ? sn.open.map(o => `<div class="hf-card" style="border-left-color:#2e7d32;cursor:pointer" onclick="FARM_PLAN.openPlan(${jsq(o.name)})"><h4>${o.kb.emoji} ${ESC(o.name)} <span class="hr-badge">reference window</span></h4><div class="sub">${ESC(o.st.from)} to ${ESC(o.st.to)} · ${ESC(o.schedule?.status||'reference only')}<br>${ESC(o.schedule?.review_note||'Verify current local timing and field conditions.')}<br><b style="color:var(--gm)">Review the source-limited crop plan</b></div></div>`).join('') : '<div style="font-size:12px;color:var(--g4)">No locally available reference window is open today.</div>';
      html += sn.soon.sort((a, b) => a.nx.inDays - b.nx.inDays).slice(0, 8).map(o => `<div class="hf-owe" style="cursor:pointer;background:#e3f2fd;border-color:#90caf9;color:#0d47a1" onclick="FARM_PLAN.openPlan(${jsq(o.name)})">${o.kb.emoji} <b>${ESC(o.name)}</b> reference window in ${o.nx.inDays} days (${ESC(o.nx.window.from)} to ${ESC(o.nx.window.to)})</div>`).join('');
    } catch(e) { typeof afmLogHandled === 'function' && afmLogHandled('crop-calendar:renderFarm', e); }
    return html;
  }

  // ------------------------------------------------------------ BY CROP (year chart)
  const DOY = md => Math.round((new Date('2027-' + md + 'T00:00:00') - new Date('2027-01-01T00:00:00')) / 86400000);
  function segs(a, len) { len = Math.max(1, len); if(len >= 364) return [[0, 364]]; a = ((a % 365) + 365) % 365; const b = a + len; return b <= 364 ? [[a, b]] : [[a, 364], [0, b - 365]]; }
  function bar(a, len, color, title) {
    return segs(a, len).map(([x, y]) => `<div title="${ESC(title)}" style="position:absolute;left:${(x / 365 * 100).toFixed(2)}%;width:${Math.max(1.2, (y - x + 1) / 365 * 100).toFixed(2)}%;top:3px;bottom:3px;background:${color};border-radius:3px"></div>`).join('');
  }
  function cropRows(onlyNow) {
    const mode = cfg().mode, today = todayStr(), rows = [];
    Object.keys(FARM_KB.CROPS).forEach(name => {
      const kb = FARM_KB.CROPS[name];
      const schedule=FARM_KB.scheduleFor(name);
      const local=!!(schedule&&schedule.locallyApplicable);
      const wins = local ? ((schedule.sowing && schedule.sowing[mode]) || []) : [];
      const inSeason = !!(FARM_KB.sowingStatus(name, today, mode) || {}).open;
      if(onlyNow && !inSeason) return;
      let b = '';
      wins.forEach(w => {
        const a = DOY(w.from), len = (DOY(w.to) - DOY(w.from) + 365) % 365 + 1;
        b += bar(a, len, kb.anchor === 'transplant' ? '#00897b' : '#2e7d32', `${kb.anchor === 'transplant' ? 'Nursery' : 'Sow'} ${w.from} to ${w.to}${w.seedKg ? ', seed ' + w.seedKg + ' kg/acre' : ''}`);
        if(w.transplant) { const ta = DOY(w.transplant[0]), tl = (DOY(w.transplant[1]) - DOY(w.transplant[0]) + 365) % 365 + 1; b += bar(ta, tl, '#1565c0', `Transplant ${w.transplant[0]} to ${w.transplant[1]}`); }
        if(local && schedule.duration) { const a2 = (kb.anchor === 'transplant' && w.transplant) ? DOY(w.transplant[0]) : a; const l2 = (kb.anchor === 'transplant' && w.transplant) ? ((DOY(w.transplant[1]) - DOY(w.transplant[0]) + 365) % 365 + 1) : len; b += bar(a2 + schedule.duration.min, l2 + (schedule.duration.max - schedule.duration.min), '#f9a825', `Reference harvest about ${schedule.duration.min}-${schedule.duration.max} days after`); }
      });
      rows.push({name, kb, b, inSeason, none: !wins.length, local});
    });
    return rows;
  }
  let _onlyNow = false;
  function renderYear() {
    const months = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
    const today = todayStr(), nowPct = (DOY(today.slice(5)) / 365 * 100).toFixed(2);
    const rows = cropRows(_onlyNow);
    let html = statsLine() + `<div class="hf-filters"><button class="hf-chip ${!_onlyNow ? 'on' : ''}" onclick="FARM_PLAN.onlyNow(false)">All crops (${Object.keys(FARM_KB.CROPS).length})</button><button class="hf-chip ${_onlyNow ? 'on' : ''}" onclick="FARM_PLAN.onlyNow(true)">Open for sowing now</button></div>
      <div style="font-size:12px;color:var(--g4);margin:2px 0 6px"><span style="color:#2e7d32">■</span> sow &nbsp;<span style="color:#00897b">■</span> nursery &nbsp;<span style="color:#1565c0">■</span> transplant &nbsp;<span style="color:#f9a825">■</span> harvest (where the plan gives days). Red line = today. Tap a crop for its dated plan.</div>
      <div style="display:flex;align-items:center"><div style="width:30%"></div><div style="width:70%;display:flex">${months.map(m => `<div style="flex:1;text-align:center;font-size:12px;font-weight:700;color:var(--g4)">${m}</div>`).join('')}</div></div>`;
    if(!rows.length) html += '<div class="hf-owe">No crop has an open sowing window today.</div>';
    html += rows.map(r => `<div style="display:flex;align-items:center;border-top:1px solid var(--g1);cursor:pointer" onclick="FARM_PLAN.openPlan(${jsq(r.name)})">
        <div style="width:30%;font-size:12px;font-weight:700;padding:7px 4px 7px 0;line-height:1.2">${r.kb.emoji} ${ESC(r.name)}${r.inSeason ? ' <span style="color:#2e7d32">●</span>' : ''}</div>
        <div style="width:70%;position:relative;height:28px;background:repeating-linear-gradient(to right,var(--g1) 0,var(--g1) 1px,transparent 1px,transparent 8.333%)">${r.b || `<span style="font-size:12px;color:var(--g4);padding-left:4px;line-height:28px">${r.local?'no window in the cited schedule':'no local calendar'}</span>`}<div style="position:absolute;left:${nowPct}%;top:0;bottom:0;width:2px;background:#d32f2f"></div></div></div>`).join('');
    return html;
  }

  // ------------------------------------------------------------ PLAN A CROP
  function nextOpenDate(name) {
    const today = todayStr(), mode = cfg().mode;
    const st = FARM_KB.sowingStatus(name, today, mode);
    if(st && st.open) return today;
    const nx = FARM_KB.nextWindow(name, today, mode);
    return nx ? addDays(today, nx.inDays) : today;
  }
  // One line per reports-only variety: its note, the official table figures and the first reported trait.
  function varietyRemember(v) {
    const t = v.official_table, parts = [];
    if(v.note) parts.push(v.note);
    if(t) parts.push(`Official table: sow ${t.sowing}; breeder yield potential ${[].concat(t.yieldMnd || []).join('–') || '—'} mnd/acre.`);
    if(v.traits && v.traits.length) parts.push(v.traits[0].report);
    return parts.join(' ') || '—';
  }
  function renderPlan() {
    const names = Object.keys(FARM_KB.CROPS);
    if(!_planCrop) _planCrop = names[0];
    const kb = FARM_KB.CROPS[_planCrop];
    if(!_planDate) _planDate = nextOpenDate(_planCrop);
    const pl = build(_planCrop, _planDate, {acres: _planAcres, cycle: planCycle()});
    const label = FARM_KB.cycleAnchor(kb.id).label;
    let html = `<div class="hf-split"><div class="frow"><div class="fg"><label class="fl">Crop</label><select class="fsel" onchange="FARM_PLAN.setPlan('crop',this.value)">${names.map(n => `<option ${n === _planCrop ? 'selected' : ''}>${ESC(n)}</option>`).join('')}</select></div>${planTimingFields()}
        <div class="fg"><label class="fl">${label}</label><input class="fi" type="date" value="${_planDate}" onchange="FARM_PLAN.setPlan('date',this.value)"></div></div>
        <div class="frow"><div class="fg"><label class="fl">Acres</label><input class="fi" type="number" min="0.25" step="0.25" value="${_planAcres}" onchange="FARM_PLAN.setPlan('acres',this.value)"></div>
        <div class="fg"><label class="fl">Water</label><select class="fsel" onchange="FARM_ADVISOR.set('mode',this.value);FARM_PLAN.render()"><option value="irrigated" ${cfg().mode === 'irrigated' ? 'selected' : ''}>Canal / tubewell</option><option value="barani" ${cfg().mode === 'barani' ? 'selected' : ''}>Rain-fed</option></select></div></div></div>`;
    // verdict on the date
    if(pl.check?.regionUnavailable) html += `<div class="hf-owe">No region-matched sowing reference is loaded for ${ESC(FARM_KB.regionContext().label)}. The selected date is your planning date, not a recommendation.</div>`;
    else if(pl.check?.modeUnavailable) html += `<div class="hf-owe">No ${ESC(cfg().mode)}-specific window is in the regional calendar template. The planner will not substitute another water mode's dates.</div>`;
    else if(pl.check) {
      if(pl.check.open) html += `<div class="hf-owe" style="background:#e8f5e9;border-color:#a5d6a7;color:#1b5e20"><b>Inside the cited sowing window</b> (${ESC(pl.check.from)} to ${ESC(pl.check.to)}). This is a regional reference, not a current official recommendation. ${ESC(pl.check.note || '')}</div>`;
      else { const nx = FARM_KB.nextWindow(_planCrop, _planDate, cfg().mode); html += `<div class="hf-owe" style="background:#fdecea;border-color:#ef9a9a;color:#7f0000"><b>${ESC(_planCrop)} is outside the cited sowing window on ${short(_planDate)}.</b>${nx ? ` Next reference window opens ${short(addDays(_planDate, nx.inDays))} (${ESC(nx.window.from)} to ${ESC(nx.window.to)}).` : ''} <span style="text-decoration:underline;cursor:pointer" onclick="FARM_PLAN.setPlan('date',${jsq(nx ? addDays(_planDate, nx.inDays) : _planDate)})">Use that date</span></div>`; }
    } else if(pl.locallyApplicable) html += `<div class="hf-owe">All day counts below start from the transplant date. Nursery sowing windows are on the year chart.</div>`;
    if(pl.schedule?.review_note) html += `<div class="hf-owe"><b>Reference calendar:</b> ${ESC(pl.schedule.review_note)}</div>`;
    pl.climate.forEach(c => { html += `<div class="hf-owe">🌦 ${ESC(c.text)} <span style="opacity:.6">(${ESC(c.src)})</span></div>`; });
    // inputs
    html += '<div class="hf-sect">Planning and input decisions</div><div class="hf-calc">';
    html += pl.seedKg ? `Legacy template seed rate: <b>${round1(pl.seedKg * pl.acres)} kg total</b> (${pl.seedKg} kg/acre) · reference only; verify cultivar, seed size, germination and local recommendation.<br>` : '';
    html += 'This calendar template does not prescribe fertilizer doses or spray products. Use current soil and irrigation-water tests, the sourced Crop Guide and local registration/label advice. Add actual quantities and linked current prices in the Season Planner.';
    html += '</div><button class="btn-s" onclick="showPage(\'plans\');switchPlansTab(document.getElementById(\'plans-tab-csp\'),\'csp\')">Open Season Planner and Local Market costs</button>';
    if(pl.locallyApplicable && kb.varietyTable) {
      const vs=FARM_KB.varietiesFor(_planCrop,_planDate);
      const yieldText=v=>Array.isArray(v.yieldMnd)?v.yieldMnd.join('–'):v.yieldMnd||'—';
      const windowText=v=>Array.isArray(v.sow)?v.sow.join(' to '):v.daysToRipen||'—';
      const reportsOnly = vs.length && vs.every(v => v.ranking === false);
      if(reportsOnly) html += `<div class="hf-sect">Variety reports (${vs.length} of ${kb.varietyTable.length})</div><div class="hf-owe"><b>Reports only: no variety is recommended or ranked.</b> ${ESC(kb.varietyNote || '')}</div><details class="hf-more"><summary>Show ${vs.length} varieties</summary><table class="hf-tbl"><tr><th>Variety</th><th>Type</th><th>Evidence</th><th>What to remember</th></tr>${vs.map(v => `<tr><td>${ESC(v.name)}</td><td>${ESC(v.type || v.bt_status || '—')}</td><td>${ESC(v.evidence_grade || v.approval_status || '—')}</td><td>${ESC(varietyRemember(v))}</td></tr>`).join('')}</table></details>`;
      else html += `<div class="hf-sect">Legacy variety references (${vs.length} of ${kb.varietyTable.length})</div><div class="hf-owe">These varieties and reported values are carried over from the earlier calendar. Verify current registration, seed availability, region and trial context before choosing.</div><table class="hf-tbl"><tr><th>Variety</th><th>Reported yield</th><th>Reported height</th><th>Source window / days</th></tr>${vs.slice(0, 12).map(v => `<tr><td>${ESC(v.name)}</td><td>${ESC(yieldText(v))}</td><td>${ESC(v.heightCm||'—')}</td><td>${ESC(windowText(v))}</td></tr>`).join('')}</table>${vs.length ? '' : '<div class="hf-owe">No variety reference is listed near this date; that is not a recommendation against other varieties.</div>'}<div style="font-size:12px;color:var(--g4)">${ESC(kb.varietyNote || '')}</div>`;
    }
    if(kb.variety) html += `<div class="hf-owe">Varieties: ${ESC(kb.variety)}${kb.spacing ? '<br>Spacing: ' + ESC(kb.spacing) : ''}${kb.yield ? '<br>Yield: ' + ESC(kb.yield) : ''}</div>`;
    // timeline
    if(pl.stages.length) html += '<div class="hf-sect">Growth stages</div><table class="hf-tbl">' + pl.stages.map(s => `<tr><td>${ESC(s.label)}</td><td>${short(s.dateFrom)} to ${short(s.dateTo)}</td><td style="color:var(--g4)">day ${s.from}-${s.to}</td></tr>`).join('') + '</table>';
    const fieldGuide=FARM_KB.fieldGuide(kb.id);
    if(fieldGuide?.stages?.length) {
      const cycleAnchor=FARM_KB.cycleAnchor(kb.id);
      html+=`<div class="hf-sect">Farmer field guide · ${fieldGuide.stages.length} crop stages with action checks</div><div class="hf-calc"><b>Calendar anchor:</b> ${ESC(cycleAnchor.label)}. ${ESC(fieldGuide.region_note||'Use locally checked crop-stage cues.')} The dates below are planning prompts from your selected start date. Move the cycle to the observed stage if the crop runs early or late.</div>`;
      fieldGuide.stages.forEach((stage,index)=>{
        html+=`<details class="hf-card" ${index===0?'open':''}><summary style="cursor:pointer;font-weight:700;color:var(--gd)">${ESC(stage.name||stage.id)} · ${stage.tasks?.length||0} actions</summary>
          <div class="sub" style="margin-top:7px"><b>Trigger:</b> ${ESC(stage.trigger||'Confirm the actual crop stage')}<br><b>Objective:</b> ${ESC(stage.objective||'Protect crop establishment and prevent avoidable loss.')}</div>
          ${(stage.tasks||[]).map(task=>{const day=(Number(task.day)||0)+cycleAnchor.dayOffset;return `<div style="padding:7px 0;border-top:1px solid var(--g1)"><b>${ESC(short(addDays(_planDate,day)))} · ${ESC(task.title||'Field check')}</b><div class="sub"><b>Do:</b> ${ESC(task.action||'')}<br><b>Check:</b> ${ESC(task.check||'Record the field result.')}</div></div>`;}).join('')}
          ${stage.avoid?`<div class="hf-owe" style="border-left:3px solid #c46b59"><b>Avoid:</b> ${ESC(stage.avoid)}</div>`:''}
          ${stage.small_win?`<div class="hf-calc" style="border-left:3px solid #5b9870"><b>Small practice that prevents a bigger loss:</b> ${ESC(stage.small_win)}</div>`:''}</details>`;
      });
      const sources=FARM_KB.getSources(fieldGuide.sources||[]);
      if(sources.length) html+=`<div class="hf-calc"><b>Guide sources:</b> ${sources.map(source=>source.url?`<a href="${ESC(source.url)}" target="_blank" rel="noopener">${ESC(source.title||source.source_id)}</a>`:ESC(source.title||source.source_id)).join(' · ')}</div>`;
    }
    if(pl.harvest) html += `<div class="hf-card" style="border-left-color:#f9a825;margin-top:8px"><h4>🧺 Expected harvest ${short(pl.harvest.dateFrom)} to ${short(pl.harvest.dateTo)}</h4><div class="sub">${pl.harvest.cues.map(ESC).join('<br>')}${pl.harvest.rules.length ? '<br>' + pl.harvest.rules.map(ESC).join('<br>') : ''}</div></div>`;
    html += '<div class="hf-sect">Dated task schedule</div>' + (pl.tasks.length ? pl.tasks.map(t => taskCard(t)).join('') : `<div class="hf-owe">${pl.locallyApplicable?'The cited template has no timed tasks for this crop.':'No locally validated dated tasks are available for this crop.'} Review the sourced Crop Guide and use your observed field stage.</div>`);
    if(pl.pests.length) html += '<div class="hf-sect">Pests and diseases to watch</div>' + pl.pests.map(p => `<div class="hf-card" style="border-left-color:#f9a825"><h4>🐛 ${ESC(p.name)}</h4><div class="sub">When: ${ESC(p.when)}<br>Look for: ${ESC(p.signs)}<br>Action: ${ESC(p.action)}<br><span style="opacity:.6">Source: ${ESC(p.src)}</span></div></div>`).join('');
    html += `<button class="btn-p mt8" onclick="FARM_PLAN.createCycle()">➕ Create a cycle from this plan</button>`;
    return html;
  }
  // Variety and establishment method shift the planned dates (shared logic in FARM_KB.timedSchedule).
  function planTimingFields() {
    const opts = FARM_KB.cycleOptions ? FARM_KB.cycleOptions(_planCrop) : null;
    if(!opts) return '';
    const variety = `<div class="fg"><label class="fl">Variety</label><select class="fsel" onchange="FARM_PLAN.setPlan('variety',this.value)"><option value="">Not chosen (reference calendar)</option>${opts.varieties.map(n => `<option ${n === _planVariety ? 'selected' : ''}>${ESC(n)}</option>`).join('')}</select></div>`;
    const method = opts.direct ? `<div class="fg"><label class="fl">Establishment</label><select class="fsel" onchange="FARM_PLAN.setPlan('method',this.value)"><option value="transplant" ${_planMethod !== 'direct' ? 'selected' : ''}>Transplanted from a nursery</option><option value="direct" ${_planMethod === 'direct' ? 'selected' : ''}>Direct seeded (date is the sowing date)</option></select></div>` : '';
    const nursery = opts.nursery ? `<div class="fg"><label class="fl">Establishment</label><select class="fsel" onchange="FARM_PLAN.setPlan('method',this.value)"><option value="" ${_planMethod !== 'nursery' ? 'selected' : ''}>Direct sown (reference calendar)</option><option value="nursery" ${_planMethod === 'nursery' ? 'selected' : ''}>Nursery, then transplant (day counts stay from the seed date)</option></select></div>` : '';
    return variety + method + nursery;
  }

  function createCycle() {
    const fields = S.fields || [];
    if(!fields.length) { toast('Add a field first'); return; }
    const kb = FARM_KB.CROPS[_planCrop];
    document.getElementById('generic-modal-title').textContent = 'Create cycle from plan';
    document.getElementById('generic-modal-body').innerHTML = `
      <div class="hf-calc">${kb.emoji} ${ESC(_planCrop)}, ${ESC(FARM_KB.cycleAnchor(kb.id).label.toLowerCase())} ${short(_planDate)}. The legacy calendar dates will be shown as review references; set an actual harvest date separately when you know it.</div>
      <label class="fl">Fields</label><div class="hf-chips" id="fp-fields">${fields.map(f => `<button type="button" class="hf-chip" data-f="${ESC(f.name)}" onclick="this.classList.toggle('on')">${ESC(f.name)}</button>`).join('')}</div>
      <button class="btn-p mt8" onclick="FARM_PLAN.saveCycle()">Create cycle</button><button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
    document.getElementById('generic-modal').classList.remove('hidden');
  }
  function saveCycle() {
    const picked = [...document.querySelectorAll('#fp-fields .hf-chip.on')].map(b => b.dataset.f);
    if(!picked.length) { toast('Tap at least one field'); return; }
    const pl = build(_planCrop, _planDate, {acres: _planAcres, cycle: planCycle()});
    const crop = (S.crops || []).find(c => FARM_KB.canonical(c.name) === pl.name);
    const cycleCrop=crop?crop.name:pl.name;
    S.cycles.push({id: uid(), crop:cycleCrop, emoji:pl.kb.emoji, fields:picked, start:_planDate, startAnchor:FARM_KB.cycleAnchor(cycleCrop).key, harvest:'', targetYield:0, totalCost:0, ownerProfit:0, status:'planned', ownerPct:50, partnerPct:50, variety:_planVariety||'', establishment:_planMethod||''});
    save(); closeGenericModal(); _tab = 'farm'; renderCropCalendar();
    toast('Cycle created. Reference windows appear in My Farm for review.');
  }

  // ------------------------------------------------------------ page
  const _origNotes = typeof renderCropCalendarNotes === 'function' ? renderCropCalendarNotes : null;
  function renderPage() {
    const tabs = document.getElementById('cal-tabs'), body = document.getElementById('cal-body'), filt = document.getElementById('cal-filters'), note = document.getElementById('cal-profile-note');
    if(!body) return;
    if(tabs) tabs.innerHTML = `<div class="hf-filters" style="padding:0 12px 8px">${[['farm', '🧭 My Farm'], ['year', '📊 By Crop'], ['plan', '🗓️ Plan a Crop'], ['notes', '📌 Notes']].map(([k, l]) => `<button class="hf-chip ${_tab === k ? 'on' : ''}" onclick="FARM_PLAN.tab(${jsq(k)})">${l}</button>`).join('')}</div>`;
    const showNotes = _tab === 'notes';
    if(filt) filt.style.display = showNotes ? '' : 'none';
    if(note) note.style.display = showNotes ? '' : 'none';
    if(showNotes) { if(_origNotes) _origNotes(); return; }
    try { body.innerHTML = '<div style="padding:0 0 80px">' + (_tab === 'farm' ? renderFarm() : _tab === 'year' ? renderYear() : renderPlan()) + '</div>'; }
    catch(e) { body.innerHTML = '<div class="hf-owe">The calendar could not be built: ' + ESC(e.message) + '</div>'; }
  }
  return {
    build, render: renderPage,
    tab(k) { _tab = k; renderPage(); },
    onlyNow(v) { _onlyNow = !!v; renderPage(); },
    setPlan(k, v) { if(k === 'crop') { _planCrop = v; _planVariety = ''; _planMethod = ''; _planDate = nextOpenDate(v); } else if(k === 'variety') _planVariety = v; else if(k === 'method') _planMethod = v === 'direct' || v === 'nursery' ? v : ''; else if(k === 'date') _planDate = v; else if(k === 'acres') _planAcres = Math.max(0.25, parseFloat(v) || 1); renderPage(); },
    openPlan(name) { _planCrop = name; _planDate = nextOpenDate(name); _tab = 'plan'; showPage('crop-calendar'); renderPage(); },
    createCycle, saveCycle,
  };
})();

function renderCropCalendar() { FARM_PLAN.render(); }
