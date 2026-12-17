// ================================================================
// VILLICUS — crop-tracker.js v1.0
// Dynamic Crop Execution Tracker
//
// Architecture:
//   plans-v2.js  → static cost planner (what you PLAN to spend)
//   crop-tracker → execution layer (what ACTUALLY happened, variance,
//                  downstream date ripple, alerts → ENGINE)
//
// Key features:
//   • Region-aware crop milestones derived from the canonical knowledge catalog
//   • Links saved season plans to active S.cycles
//   • Per-stage actual logging: date, qty, cost, notes
//   • Variance engine: planned vs actual (date slip, cost overrun)
//   • Downstream date ripple: if nursery late → transplant shifts → alert
//   • No fixed-date advice outside a matching regional source
//   • Feeds alerts back to ENGINE for dashboard display
// ================================================================

function afmMigrateCropTrackerReferences(trackerState, farmState) {
  if(!trackerState || trackerState.referenceSchemaV1) return false;
  farmState = farmState || {fields:[],crops:[],cycles:[]};
  const fields = farmState.fields || [];
  const crops = farmState.crops || [];
  trackerState.migrationWarnings = Array.isArray(trackerState.migrationWarnings) ? trackerState.migrationWarnings : [];
  const warn = (tracker, entity, label) => {
    const warning = {trackerId:tracker.id || '', entity, label:String(label || ''), reason:`Could not uniquely match this saved ${entity} name to a farm record. Review the tracker against its saved name.`};
    if(!trackerState.migrationWarnings.some(w => w.trackerId === warning.trackerId && w.entity === warning.entity && w.label === warning.label)) trackerState.migrationWarnings.push(warning);
  };
  Object.values(trackerState.trackers || {}).forEach(tracker => {
    if(!tracker || typeof tracker !== 'object') return;
    const names = Array.isArray(tracker.fields) ? tracker.fields : typeof tracker.fields === 'string' ? tracker.fields.split(',').map(x=>x.trim()).filter(Boolean) : [];
    const previousIds = Array.isArray(tracker.fieldIds) ? tracker.fieldIds : [];
    const fieldIds = [];
    for(let i=0;i<Math.max(names.length,previousIds.length);i++) {
      const savedId = String(previousIds[i] || '');
      const byId = fields.find(f => String(f.id) === savedId);
      if(byId) { if(!fieldIds.includes(String(byId.id))) fieldIds.push(String(byId.id)); names[i] = byId.name; continue; }
      if(savedId) { warn(tracker,'field',names[i] || savedId); continue; }
      const matches = fields.filter(f => afmRefKey(f.name) === afmRefKey(names[i]));
      if(matches.length === 1) { fieldIds.push(String(matches[0].id)); names[i] = matches[0].name; }
      else if(names[i]) warn(tracker,'field',names[i]);
    }
    tracker.fields = names;
    tracker.fieldIds = fieldIds;
    const savedCropId = String(tracker.cropId || '');
    const byCropId = crops.find(c => String(c.id) === savedCropId);
    if(byCropId) tracker.crop = byCropId.name;
    else if(savedCropId) warn(tracker,'crop',tracker.crop || savedCropId);
    else {
      const matches = crops.filter(c => afmRefKey(c.name) === afmRefKey(tracker.crop));
      if(matches.length === 1) { tracker.cropId = String(matches[0].id); tracker.crop = matches[0].name; }
      else if(tracker.crop) warn(tracker,'crop',tracker.crop);
    }
    if(tracker.cycleId && !(farmState.cycles || []).some(c => String(c.id) === String(tracker.cycleId))) warn(tracker,'cycle',tracker.cycleId);
  });
  trackerState.referenceSchemaV1 = true;
  return true;
}

const CROP_TRACKER = (() => {

  const STORAGE_KEY = 'afm_crop_tracker_v1';
  const emptyState = () => ({schemaVersion:1, referenceSchemaV1:false, trackers:{}, migrationWarnings:[]});

  function normalizeTrackerState(value) {
    const state=value&&typeof value==='object'&&!Array.isArray(value)?value:emptyState();
    if(!state.trackers||typeof state.trackers!=='object'||Array.isArray(state.trackers)) state.trackers={};
    if(!Array.isArray(state.migrationWarnings)) state.migrationWarnings=[];
    if(!Number.isFinite(Number(state.schemaVersion))) state.schemaVersion=1;
    return state;
  }

  function readTrackerState() {
    try { return normalizeTrackerState(JSON.parse(localStorage.getItem(STORAGE_KEY)||'null')); }
    catch(_) { return emptyState(); }
  }

  let _state=readTrackerState();

  function _saveState(value) {
    _state=normalizeTrackerState(value||_state);
    try {
      localStorage.setItem(STORAGE_KEY,JSON.stringify(_state));
      return true;
    } catch(e) {
      if(typeof toast==='function') toast('Crop tracker could not be saved: '+(e?.message||e));
      return false;
    }
  }

  function getStateSnapshot() {
    return JSON.parse(JSON.stringify(_state));
  }

  function replaceStateSnapshot(value) {
    _state=normalizeTrackerState(value);
    return _saveState(_state);
  }

  function migrateReferences() {
    const changed=afmMigrateCropTrackerReferences(_state,typeof S!=='undefined'?S:{fields:[],crops:[],cycles:[]});
    if(changed) _saveState(_state);
    return changed;
  }

  // Knowledge-backed tracker projection. The canonical JSON supplies the only crop
  // catalog and regional dates; tracker logs remain farm-owned saved records.
  const TRACKER_KB = new Proxy(Object.create(null), {
    get(_target, key) {
      if(typeof key!=='string') return undefined;
      const crop=FARM_KB.get(key); if(!crop) return undefined;
      const schedule=FARM_KB.scheduleFor(crop.id);
      const local=!!(schedule&&schedule.locallyApplicable);
      const tasks=local?(schedule.tasks||[]):[];
      const milestones=tasks.map((m,i)=>({
        key:String(m.id||`${i}-${String(m.title||m.kind||'task').toLowerCase().replace(/[^a-z0-9]+/g,'_')}`),
        label:m.title||m.detail||'Review field operation',
        ...(crop.anchor==='transplant'?{dayFromTransplant:Number(m.from)||0}:{dayFromSow:Number(m.from)||0}),
        critical:!!m.critical,criticalNote:m.detail||'',sourceStatus:'reference_only'
      }));
      const varieties=Object.fromEntries((local?schedule.variety_table||[]:[]).map(v=>[v.name,{days:v.daysToRipen||0,fieldDays:v.daysToRipen?`${v.daysToRipen} days`:'',note:v.note||''}]));
      const windows=local?Object.values(schedule.sowing||{}).flat():[];
      return {
        milestones,varieties,defaultVariety:'',fieldDaysNote:local&&schedule.duration?`${schedule.duration.min}-${schedule.duration.max} day reference range; confirm with the current local source and field stage.`:'',
        seedingMethod:local?schedule.method||'Use the source-linked establishment notes below.':'No region-matched method is loaded.',
        sowingWindow:windows.map(w=>`${w.from}–${w.to}`).join(' · '),zincNote:'',ureaAdvisory:'',
        hardDeadlines:[],durationRules:[],auditRules:[],contingency:null,locallyApplicable:local,
        reviewNote:schedule?.review_note||''
      };
    },
    ownKeys() { return FARM_KB.cropCatalog().map(c=>c.name); },
    getOwnPropertyDescriptor(_target,key) { return typeof key==='string'?{enumerable:true,configurable:true}:undefined; }
  });

  // ── 3. TRACKER LIFECYCLE ──────────────────────────────────────────────────
  // A tracker = one active instance of a crop plan attached to a cycle.
  // tracker = {
  //   id, cycleId, planId, crop, variety, fields, totalAcres,
  //   sowDate (or transplantDate), milestones[], log[], alerts[],
  //   status: 'active' | 'completed' | 'abandoned', createdAt
  // }

  function createTracker(planId, cycleId, crop, fields, totalAcres, startDate, fieldIds, cropId) {
    const kb = TRACKER_KB[crop];
    if (!kb) { if (typeof toast === 'function') toast('No KB for crop: ' + crop); return null; }

    const milestones = (kb.milestones || []).map(m => ({
      ...m,
      plannedDate: _calcDate(startDate, m.dayFromSow ?? m.dayFromTransplant ?? 0),
      actualDate:  null,
      done:        false,
      skipped:     false,
      notes:       '',
    }));

    const tracker = {
      id:          uid(),
      cycleId:     cycleId || null,
      planId:      planId  || null,
      crop,
      cropId:      cropId || (S.crops || []).find(c => afmRefKey(c.name) === afmRefKey(crop))?.id || '',
      fields,
      fieldIds:    Array.isArray(fieldIds) ? fieldIds.map(String) : [],
      totalAcres,
      startDate,   // sow date or transplant date depending on crop
      knowledgeVersion:FARM_KB.DATA.dataset?.version||FARM_KB.DATA.dataset?.dataset_version||'in-house',
      milestones,
      log:         [],    // actual activity entries
      alerts:      [],    // generated alerts
      status:      'active',
      createdAt:   new Date().toISOString(),
    };

    if (!_state.trackers) _state.trackers = {};
    _state.trackers[tracker.id] = tracker;
    _saveState(_state);
    return tracker;
  }

  function getTracker(id) { return _state.trackers?.[id] || null; }
  function getAllTrackers() { return Object.values(_state.trackers || {}); }
  function getActiveTrackers() { return getAllTrackers().filter(t => t.status === 'active'); }

  function deleteTracker(id) {
    if (!confirm('Delete this crop tracker? Logged data will be lost.')) return;
    delete _state.trackers[id];
    _saveState(_state);
    renderTrackerPage();
  }

  // ── 4. ACTIVITY LOGGING ───────────────────────────────────────────────────

  function logActivity(trackerId, entry) {
    // entry = { milestone, item, actualDate, actualQty, actualUnit, actualCostPerUnit, notes, variety }
    const t = getTracker(trackerId);
    if (!t) return;

    const logEntry = {
      id: uid(),
      ...entry,
      loggedAt: new Date().toISOString(),
    };
    t.log.push(logEntry);

    // Mark milestone done if matching
    if (entry.milestone) {
      const ms = t.milestones.find(m => m.key === entry.milestone);
      if (ms) {
        ms.done       = true;
        ms.actualDate = entry.actualDate;
        ms.notes      = entry.notes || '';
      }
    }

    _saveState(_state);
    _runVarianceEngine(t);
    _runAuditRules(t);
    renderTrackerPage();
  }

  // ── 5. VARIANCE ENGINE ────────────────────────────────────────────────────
  // When a milestone is logged, recalculate all downstream planned dates.
  // If slip > threshold, generate an alert.

  function _runVarianceEngine(tracker) {
    const kb = TRACKER_KB[tracker.crop];
    if (!kb) return;

    tracker.alerts = tracker.alerts.filter(a => a.source !== 'variance'); // clear old

    // Find all done milestones and their date slippage
    tracker.milestones.forEach((ms, idx) => {
      if (!ms.done || !ms.actualDate || !ms.plannedDate) return;

      const planned = new Date(ms.plannedDate);
      const actual  = new Date(ms.actualDate);
      const slipDays = Math.round((actual - planned) / 86400000);

      if (slipDays === 0) return;

      // Ripple slip to all downstream milestones
      const downstream = tracker.milestones.slice(idx + 1);
      downstream.forEach(ds => {
        if (!ds.done) {
          const old = new Date(ds.plannedDate);
          old.setDate(old.getDate() + slipDays);
          ds.plannedDate = localDateStr(old);
        }
      });

      // Check if any hard deadline is now violated
      const hdl = (kb.hardDeadlines || []).find(h => h.milestone === ms.key);
      if (hdl && hdl.latestDate) {
        const latestYear = new Date().getFullYear();
        const latestParts = hdl.latestDate.split(' ');
        const months = { Jan:0,Feb:1,Mar:2,Apr:3,May:4,Jun:5,Jul:6,Aug:7,Sep:8,Oct:9,Nov:10,Dec:11 };
        const deadline = new Date(latestYear, months[latestParts[0]], parseInt(latestParts[1]));
        if (actual > deadline) {
          tracker.alerts.push({
            source:  'variance',
            level:   'critical',
            title:   `⛔ Hard Deadline Missed: ${ms.label}`,
            body:    `${ms.label} completed ${slipDays > 0 ? slipDays + ' days LATE' : ''}. ${hdl.consequence}`,
            ms:      ms.key,
            ts:      Date.now(),
          });
        }
      }

      // Soft slip warning (>3 days)
      if (Math.abs(slipDays) >= 3 && slipDays > 0) {
        tracker.alerts.push({
          source: 'variance',
          level:  slipDays >= 7 ? 'critical' : 'warning',
          title:  `⚠️ ${ms.label} — ${slipDays}d slip`,
          body:   `Planned: ${ms.plannedDate}. Actual: ${ms.actualDate}. Downstream dates adjusted by +${slipDays} days.`,
          ms:     ms.key,
          ts:     Date.now(),
        });
      }
    });

    _saveState(_state);
    _pushAlertsToEngine(tracker);
  }

  // ── 6. AUDIT RULES ENGINE ─────────────────────────────────────────────────

  function _runAuditRules(tracker) {
    const kb = TRACKER_KB[tracker.crop];
    if (!kb?.auditRules) return;

    tracker.alerts = tracker.alerts.filter(a => a.source !== 'audit');

    kb.auditRules.forEach(rule => {
      const pass = rule.test(tracker.log);
      // Advisory rules: fire when test FAILS (condition not met)
      // Exception: urea_advisory fires when urea IS present — test returns false when no urea
      if (!pass) {
        tracker.alerts.push({
          source: 'audit',
          level:  rule.level || 'warning',
          title:  rule.alertTitle,
          body:   rule.alertBody,
          rule:   rule.rule,
          ts:     Date.now(),
        });
      }
    });

    _saveState(_state);
    _pushAlertsToEngine(tracker);
  }

  // ── 7. PUSH ALERTS TO ENGINE ──────────────────────────────────────────────

  function _pushAlertsToEngine(tracker) {
    if (typeof ENGINE === 'undefined' || !ENGINE.injectAlerts) return;
    const engineAlerts = tracker.alerts.map(a => ({
      id:    'ct_' + tracker.id + '_' + (a.rule || a.ms || a.ts),
      level: a.level === 'critical' ? 'high' : 'medium',
      title: a.title,
      body:  a.body,
      src:   'crop-tracker',
    }));
    ENGINE.injectAlerts?.(engineAlerts);
  }

  // ── 8. DATE UTILITIES ─────────────────────────────────────────────────────

  function _calcDate(baseDate, offsetDays) {
    if (!baseDate) return null;
    const d = new Date(baseDate);
    d.setDate(d.getDate() + offsetDays);
    return localDateStr(d);
  }

  function _daysFromNow(dateStr) {
    if (!dateStr) return null;
    return Math.round((new Date(dateStr) - new Date()) / 86400000);
  }

  function _fmtDate(d) {
    if (!d) return '—';
    return new Date(d).toLocaleDateString('en-PK', { day:'numeric', month:'short' });
  }

  function _variance(planned, actual) {
    if (!planned || !actual) return null;
    return Math.round((new Date(actual) - new Date(planned)) / 86400000);
  }

  // ── 9. DASHBOARD STRIP ────────────────────────────────────────────────────

  function renderDashStrip() {
    const el = document.getElementById('tracker-dash-strip');
    if (!el) return;
    const active = getActiveTrackers();
    if (!active.length) {
      el.innerHTML = `<div  class="u-meta-block">No active crop trackers. <a href="#" onclick="event.preventDefault();showPage('tracker')"  class="u-info-text">Start one →</a></div>`;
      return;
    }

    const today = todayStr();
    let html = '';
    active.forEach(t => {
      const kb = TRACKER_KB[t.crop];
      // Next pending milestone
      const next = t.milestones.find(m => !m.done && !m.skipped);
      const critAlerts = t.alerts.filter(a => a.level === 'critical').length;
      const daysToNext = next ? _daysFromNow(next.plannedDate) : null;
      const urgency = daysToNext !== null && daysToNext <= 3;

      html += `
        <div onclick="showPage('tracker')" style="background:${critAlerts ? 'var(--rl)' : 'var(--gp)'};border-radius:10px;padding:10px 12px;margin-bottom:8px;cursor:pointer;border:1.5px solid ${critAlerts ? 'var(--rd)' : urgency ? '#ff9800' : 'var(--g2)'}">
          <div style="display:flex;justify-content:space-between;align-items:center">
            <div style="font-size:13px;font-weight:700;color:${critAlerts ? 'var(--rd)' : 'var(--gm)'}">${esc(t.crop)} — ${esc((t.fields||[]).join(', '))}</div>
            ${critAlerts ? `<span style="font-size:12px;background:var(--rd);color:#fff;padding:2px 7px;border-radius:10px;font-weight:700">${critAlerts} ALERT${critAlerts>1?'S':''}</span>` : ''}
          </div>
          <div  class="u-meta-mt-3">${t.totalAcres} ac · Started ${_fmtDate(t.startDate)}</div>
          ${next ? `<div style="font-size:12px;margin-top:5px;color:${urgency ? '#e65100' : 'var(--g7)'}">
            ⏭ <strong>${next.label}</strong>
            ${daysToNext !== null ? `<span style="margin-left:6px;font-size:12px;color:${daysToNext<0?'var(--rd)':urgency?'#e65100':'var(--g4)'}">${daysToNext < 0 ? Math.abs(daysToNext)+'d OVERDUE' : daysToNext === 0 ? 'TODAY' : 'in '+daysToNext+'d'}</span>` : ''}
          </div>` : `<div style="font-size:12px;color:var(--gl);margin-top:5px">✅ All milestones complete</div>`}
        </div>`;
    });

    el.innerHTML = html;
  }

  // ── 10. FULL TRACKER PAGE ─────────────────────────────────────────────────

  function renderTrackerPage() {
    const el = document.getElementById('tracker-page-body');
    if (!el) return;
    const active   = getActiveTrackers();
    const all      = getAllTrackers();
    const completed = all.filter(t => t.status !== 'active');

    // ── Start new tracker panel ──
    let cropOptions = Object.keys(TRACKER_KB).map(c =>
      `<option value="${c}">${CROP_SEASON_DATA?.[c]?.emoji || '🌱'} ${c}</option>`
    ).join('');

    const fieldOptions = (typeof S !== 'undefined' ? S.fields || [] : []).map(f =>
      `<option value="${esc(f.id)}">${esc(f.name)} (${esc(f.acres)}ac)</option>`
    ).join('');

    const cycleOptions = (typeof S !== 'undefined' ? (S.cycles || []).filter(c => !['completed','cancelled'].includes(c.status)) : []).map(c =>
      `<option value="${esc(c.id)}">${esc(c.emoji||'')} ${esc(c.crop)} — ${esc((c.fields||[]).join(', '))}</option>`
    ).join('');

    let html = (_state.migrationWarnings || []).length
      ? `<div class="card" style="margin:12px;border-left:4px solid #d97706"><div style="font-size:13px;font-weight:700;color:#9a5b0a">Review migrated tracker links</div><div style="font-size:12px;color:var(--g4);line-height:1.5;margin-top:4px">${_state.migrationWarnings.length} saved field, crop, or cycle link(s) could not be matched automatically. Original names and logs are preserved; check them before relying on those links.</div></div>`
      : '';
    html += `
      <!-- ── NEW TRACKER FORM ── -->
      <div style="background:var(--gp);border-radius:12px;padding:14px;margin:12px 12px 0">
        <div style="font-size:13px;font-weight:700;color:var(--gm);margin-bottom:10px">🌱 Start New Crop Tracker</div>
        <select id="ct-crop" class="fi u-mb-8"  onchange="CROP_TRACKER.onCropChange()">
          ${cropOptions}
        </select>
        <div id="ct-kb-note" style="font-size:12px;color:#856404;background:var(--al);border-radius:7px;padding:7px 9px;margin-bottom:8px;line-height:1.6"></div>
        <label class="fl">Start Date <span  class="u-meta">(sow date or transplant date)</span></label>
        <input type="date" id="ct-start-date" class="fi u-mb-8" value="${todayStr()}" >
        <label class="fl">Fields (hold Ctrl/tap for multi)</label>
        <select id="ct-fields" class="fi u-mb-8" multiple size="3" >${fieldOptions}</select>
        <label class="fl">Link to Active Cycle (optional)</label>
        <select id="ct-cycle" class="fi" style="margin-bottom:10px">
          <option value="">— none —</option>${cycleOptions}
        </select>
        <button class="btn-p" onclick="CROP_TRACKER.startTracker()" style="width:100%">▶ Start Tracker</button>
      </div>`;

    // ── Active trackers ──
    if (active.length) {
      html += `<div class="st" style="padding:14px 12px 6px">Active Trackers</div>`;
      active.forEach(t => {
        html += _renderTrackerCard(t, true);
      });
    }

    // ── Completed / Abandoned ──
    if (completed.length) {
      html += `<div class="st" style="padding:14px 12px 6px">Completed / Abandoned</div>`;
      completed.forEach(t => {
        html += _renderTrackerCard(t, false);
      });
    }

    el.innerHTML = html;
    _renderKBNote(); // fill knowledge note for default crop
  }

  function _renderTrackerCard(t, expanded) {
    const kb = TRACKER_KB[t.crop];
    const done = t.milestones.filter(m => m.done).length;
    const total = t.milestones.length;
    const pct = total ? Math.round(done / total * 100) : 0;
    const critAlerts = t.alerts.filter(a => a.level === 'critical');
    const warnAlerts = t.alerts.filter(a => a.level === 'warning');

    // Milestones
    let msHtml = !t.knowledgeVersion ? '<div style="padding:8px 14px;background:#fff8e1;color:#795548;font-size:12px">This saved tracker uses an older embedded schedule. Its activity and milestone history is preserved; review future dates against the current region guide.</div>' : '';
    t.milestones.forEach(ms => {
      const dfn  = _daysFromNow(ms.plannedDate);
      const vari  = ms.done ? _variance(ms.plannedDate, ms.actualDate) : null;
      const overdue = !ms.done && dfn !== null && dfn < 0;
      const today   = !ms.done && dfn === 0;
      const upcoming = !ms.done && dfn !== null && dfn <= 5 && dfn > 0;

      msHtml += `
        <div style="display:flex;align-items:flex-start;gap:8px;padding:7px 0;border-bottom:1px solid var(--g1)">
          <div style="flex-shrink:0;width:20px;height:20px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;margin-top:1px;
            background:${ms.done ? 'var(--gl)' : overdue ? 'var(--rd)' : today ? '#ff9800' : 'var(--g2)'};
            color:${ms.done ? '#fff' : overdue ? '#fff' : today ? '#fff' : 'var(--g4)'}">
            ${ms.done ? '✓' : overdue ? '!' : today ? '!' : '○'}
          </div>
          <div  class="u-flex-1-min-0">
            <div style="font-size:12px;font-weight:${ms.critical ? '700' : '500'};color:${ms.done ? 'var(--g4)' : overdue ? 'var(--rd)' : today ? '#e65100' : 'var(--g7)'};
              ${ms.done ? 'text-decoration:line-through;opacity:.6' : ''}">
              ${ms.label}${ms.critical ? ' <span style="font-size:12px;background:var(--rd);color:#fff;padding:1px 5px;border-radius:8px">CRITICAL</span>' : ''}
            </div>
            <div  class="u-meta-mt-2">
              Planned: ${_fmtDate(ms.plannedDate)}
              ${ms.done ? `· Done: ${_fmtDate(ms.actualDate)} ${vari !== null ? `<span style="color:${vari>0?'var(--rd)':vari<0?'var(--gl)':'var(--g4)'}">(${vari > 0 ? '+' : ''}${vari}d)</span>` : ''}` : dfn !== null ? `<span style="color:${overdue?'var(--rd)':today?'#e65100':upcoming?'#ef6c00':'var(--g4)'}">${overdue ? Math.abs(dfn)+'d overdue' : today ? 'TODAY' : 'in '+dfn+'d'}</span>` : ''}
            </div>
            ${ms.criticalNote ? `<div style="font-size:12px;color:#856404;margin-top:2px">⚠️ ${ms.criticalNote}</div>` : ''}
            ${ms.done && ms.notes ? `<div  class="u-meta-mt-2">📝 ${esc(ms.notes)}</div>` : ''}
          </div>
          ${!ms.done ? `<button onclick="CROP_TRACKER.openLogModal(${jsq(t.id)},${jsq(ms.key)})"
            style="flex-shrink:0;background:${overdue||today?'var(--gm)':'var(--g1)'};color:${overdue||today?'#fff':'var(--g7)'};border:none;border-radius:7px;padding:5px 9px;font-size:12px;cursor:pointer;font-family:var(--fn);font-weight:600">
            ${overdue||today ? '✓ Log Now' : 'Log'}
          </button>` : ''}
        </div>`;
    });

    return `
      <div style="margin:0 12px 10px;background:#fff;border-radius:12px;border:1.5px solid ${critAlerts.length ? 'var(--rd)' : 'var(--g2)'};overflow:hidden">
        <!-- Header -->
        <div style="padding:12px 14px;background:${critAlerts.length ? 'var(--rl)' : 'var(--gp)'}">
          <div style="display:flex;justify-content:space-between;align-items:flex-start">
            <div>
              <div style="font-size:14px;font-weight:700;color:${critAlerts.length ? 'var(--rd)' : 'var(--gm)'}">
                ${CROP_SEASON_DATA?.[t.crop]?.emoji||'🌱'} ${t.crop}
              </div>
              <div  class="u-meta-mt-2">
                ${(t.fields||[]).join(', ')} · ${t.totalAcres} ac · Started ${_fmtDate(t.startDate)}
              </div>
              ${kb?.variety ? `<div style="font-size:12px;color:var(--g4);margin-top:1px">Variety: ${kb.variety}</div>` : ''}
            </div>
            <div style="display:flex;gap:6px">
              ${t.status === 'active' ? `<button onclick="CROP_TRACKER.markComplete(${jsq(t.id)})" style="background:var(--gl);color:#fff;border:none;border-radius:7px;padding:5px 9px;font-size:12px;cursor:pointer;font-family:var(--fn);font-weight:600">✓ Done</button>` : ''}
              <button onclick="CROP_TRACKER.deleteTracker(${jsq(t.id)})" style="background:var(--rl);color:var(--rd);border:none;border-radius:7px;padding:5px 9px;font-size:12px;cursor:pointer;font-family:var(--fn);font-weight:600">🗑</button>
            </div>
          </div>
          <!-- Progress bar -->
          <div style="margin-top:9px">
            <div style="display:flex;justify-content:space-between;margin-bottom:3px">
              <span  class="u-meta">${done}/${total} milestones done</span>
              <span style="font-size:12px;font-weight:700;color:var(--gm)">${pct}%</span>
            </div>
            <div style="background:var(--g2);border-radius:10px;height:6px">
              <div style="background:var(--gl);border-radius:10px;height:100%;width:${pct}%;transition:width .3s"></div>
            </div>
          </div>
        </div>

        <!-- Alerts -->
        ${critAlerts.map(a => `
          <div style="padding:8px 14px;background:#fff3e0;border-bottom:1px solid var(--g1)">
            <div style="font-size:12px;font-weight:700;color:#c62828">${a.title}</div>
            <div style="font-size:12px;color:#e65100;margin-top:2px">${a.body}</div>
          </div>`).join('')}
        ${warnAlerts.map(a => `
          <div style="padding:8px 14px;background:var(--al);border-bottom:1px solid var(--g1)">
            <div style="font-size:12px;font-weight:700;color:#856404">${a.title}</div>
            <div style="font-size:12px;color:#a05e00;margin-top:2px">${a.body}</div>
          </div>`).join('')}

        <!-- Milestones -->
        <div style="padding:4px 14px 10px">${msHtml}</div>

        <!-- Contingency note -->
        ${TRACKER_KB[t.crop]?.contingency ? `
          <div style="padding:8px 14px;background:#e8f5e9;border-top:1px solid var(--g1)">
            <div style="font-size:12px;font-weight:700;color:var(--gm)">🔀 CONTINGENCY PLAN</div>
            <div style="font-size:12px;color:#2e7d32;margin-top:2px">${TRACKER_KB[t.crop].contingency.note}</div>
          </div>` : ''}
      </div>`;
  }

  // ── 11. LOG MODAL ─────────────────────────────────────────────────────────

  let logModalReturnFocus = null;

  function openLogModal(trackerId, milestoneKey) {
    const t = getTracker(trackerId);
    if (!t) return;
    const ms = t.milestones.find(m => m.key === milestoneKey);
    if (!ms) return;

    const modal = document.getElementById('ct-log-modal');
    if (!modal) return;
    logModalReturnFocus = document.activeElement;

    modal.innerHTML = `
      <div class="ct-log-sheet" role="dialog" aria-modal="true" aria-labelledby="ct-log-title" tabindex="-1">
        <div class="ct-log-heading">
          <div class="ct-log-title" id="ct-log-title">✓ Log: ${ms.label}</div>
          <button class="ct-log-close" aria-label="Close crop log" onclick="CROP_TRACKER.closeLogModal()">×</button>
        </div>
        ${ms.criticalNote ? `<div class="ct-log-critical">⚠️ ${ms.criticalNote}</div>` : ''}
        <label class="fl" for="ct-log-date">Actual Date Done</label>
        <input type="date" id="ct-log-date" class="fi ct-log-input-spacing" value="${todayStr()}">
        <label class="fl" for="ct-log-item">Item / Input Used (optional)</label>
        <input type="text" id="ct-log-item" class="fi ct-log-input-spacing" placeholder="e.g. DAP 1 bag, input used…">
        <div class="ct-log-field-grid">
          <div  class="u-flex-1">
            <label class="fl" for="ct-log-qty">Actual Qty / Acre</label>
            <input type="number" id="ct-log-qty" class="fi" inputmode="decimal" step="0.01" placeholder="0">
          </div>
          <div  class="u-flex-1">
            <label class="fl" for="ct-log-rate">Rate / Unit (Rs)</label>
            <input type="number" id="ct-log-rate" class="fi" inputmode="decimal" step="1" placeholder="0">
          </div>
        </div>
        <label class="fl" for="ct-log-notes">Notes / Observations</label>
        <textarea id="ct-log-notes" class="fi ct-log-notes" rows="2" placeholder="Field conditions, problems seen, deviations from plan…"></textarea>
        <button class="btn-p ct-log-submit" onclick="CROP_TRACKER.submitLog(${jsq(trackerId)},${jsq(milestoneKey)})">✓ Save Log Entry</button>
      </div>`;

    modal.style.display = 'flex';
    modal.querySelector('[role="dialog"]')?.focus();
  }

  function closeLogModal() {
    const modal = document.getElementById('ct-log-modal');
    if (modal) modal.style.display = 'none';
    const returnFocus = logModalReturnFocus;
    logModalReturnFocus = null;
    if (returnFocus && returnFocus.isConnected && typeof returnFocus.focus === 'function') returnFocus.focus();
  }

  function submitLog(trackerId, milestoneKey) {
    const date  = document.getElementById('ct-log-date')?.value;
    const item  = document.getElementById('ct-log-item')?.value?.trim();
    const qty   = parseFloat(document.getElementById('ct-log-qty')?.value) || null;
    const rate  = parseFloat(document.getElementById('ct-log-rate')?.value) || null;
    const notes = document.getElementById('ct-log-notes')?.value?.trim();

    if (!date) { if (typeof toast === 'function') toast('⚠️ Select a date'); return; }

    logActivity(trackerId, {
      milestone:     milestoneKey,
      item:          item || milestoneKey,
      actualDate:    date,
      actualQty:     qty,
      actualRate:    rate,
      actualCost:    qty && rate ? qty * rate : null,
      notes:         notes,
    });

    closeLogModal();
    if (typeof toast === 'function') toast('✅ Logged');
    renderTrackerPage();
    renderDashStrip();
  }

  // ── 12. START TRACKER from UI ─────────────────────────────────────────────

  function startTracker() {
    const crop      = document.getElementById('ct-crop')?.value;
    const startDate = document.getElementById('ct-start-date')?.value;
    const fieldSel  = document.getElementById('ct-fields');
    const cycleId   = document.getElementById('ct-cycle')?.value || null;

    if (!crop || !startDate) { if (typeof toast === 'function') toast('⚠️ Select crop and date'); return; }

    const selectedFields = fieldSel ? Array.from(fieldSel.selectedOptions).map(o => {
      const f = (typeof S !== 'undefined' ? S.fields || [] : []).find(f => f.id === o.value);
      return f ? f.name : o.value;
    }) : [];
    const selectedFieldIds = fieldSel ? Array.from(fieldSel.selectedOptions).map(o => String(o.value)) : [];
    const cropId = (typeof S !== 'undefined' ? S.crops || [] : []).find(c => afmRefKey(c.name) === afmRefKey(crop))?.id || '';

    const totalAcres = fieldSel ? Array.from(fieldSel.selectedOptions).reduce((s, o) => {
      const f = (typeof S !== 'undefined' ? S.fields || [] : []).find(f => f.id === o.value);
      return s + (parseFloat(f?.acres) || 0);
    }, 0) : 0;

    const t = createTracker(null, cycleId, crop, selectedFields, totalAcres.toFixed(2), startDate, selectedFieldIds, cropId);
    if (!t) return;

    // Run initial audit rules on empty log
    _runAuditRules(t);

    if (typeof toast === 'function') toast(`✅ ${crop} tracker started`);
    renderTrackerPage();
    renderDashStrip();
  }

  function markComplete(trackerId) {
    const t = getTracker(trackerId);
    if (!t || !confirm('Mark this tracker as completed?')) return;
    t.status = 'completed';
    _saveState(_state);
    renderTrackerPage();
  }

  function onCropChange() {
    const crop = document.getElementById('ct-crop')?.value;
    if (!crop) return;
    // Update default start date based on crop sowing window
    _renderKBNote(crop);
  }

  function _renderKBNote(crop) {
    const el = document.getElementById('ct-kb-note');
    if (!el) return;
    const c = crop || document.getElementById('ct-crop')?.value;
    const kb = TRACKER_KB[c];
    if (!kb) { el.innerHTML = ''; return; }

    let note = `<strong>${c}</strong>` + (kb.locallyApplicable ? `<br><span>Reference schedule: ${kb.reviewNote||'verify current local guidance before relying on dates.'}</span>` : '<br><span>No regional schedule is validated here. Farm tracking remains available; dates are user-entered.</span>');
    if (kb.fieldDaysNote) note += `<br>⏱ ${kb.fieldDaysNote}`;
    if (kb.seedingMethod) note += `<br>🌱 ${kb.seedingMethod}`;
    if (kb.sowingWindow)  note += `<br>📅 Sowing window: ${kb.sowingWindow}`;
    if (kb.zincNote)      note += `<br>🧪 ${kb.zincNote}`;
    if (kb.ureaAdvisory)  note += `<br>💡 ${kb.ureaAdvisory}`;

    // Show variety options if available
    if (kb.varieties) {
      note += `<br><strong>Varieties available:</strong><br>`;
      note += Object.entries(kb.varieties).map(([v, d]) =>
        `• <strong>${v}</strong> — ${d.fieldDays || d.days+'d'} — ${d.note}`
      ).join('<br>');
    }

    el.innerHTML = note;
  }

  // ── 13. INTEGRATE WITH plans-v2: link saved plan → tracker ───────────────
  // Call this from cspSavePlan() after a plan is saved.

  function linkPlanToTracker(plan) {
    // Find any tracker for same crop that is active and has no planId
    const match = getActiveTrackers().find(t => t.crop === plan.crop && !t.planId);
    if (match) {
      match.planId = plan.id;
      _saveState(_state);
    }
  }

  // ── 14. PUBLIC API ────────────────────────────────────────────────────────

  return {
    // Knowledge access
    getKB:           (crop) => TRACKER_KB[crop] || null,
    getAllCrops:      () => Object.keys(TRACKER_KB),
    migrateReferences,
    getStateSnapshot,
    replaceStateSnapshot,

    // Tracker lifecycle
    createTracker,
    getTracker,
    getAllTrackers,
    getActiveTrackers,
    deleteTracker,
    markComplete,
    linkPlanToTracker,

    // UI
    renderTrackerPage,
    renderTrackerDetail: renderTrackerPage, // alias
    renderDashStrip,
    onCropChange,
    openLogModal,
    closeLogModal,
    submitLog,
    startTracker,

    // Engines (exposed for ENGINE.injectAlerts integration testing)
    runVariance: _runVarianceEngine,
    runAudit:    _runAuditRules,
  };

})();
