// ================================================================
// VILLICUS — local-first farm operations
// ================================================================

// Weight conversion used by the harvest and grain code (same as units.js: 1 maund = 40 kg).
const AFM_KG_PER_MAUND = 40;

// ================================================================
// DEFAULT DATA
// ================================================================
// Calendar labels are farm context; crop dates and season windows come from Farm Knowledge.
function afmDefaultSeason(d) {
  d = d || new Date();
  const m = d.getMonth(), y = d.getFullYear();
  if(m >= 3 && m <= 8) return 'Kharif ' + y;
  return 'Rabi ' + (m >= 9 ? y : y - 1);
}

function afmSeasonDateRange(season) {
  const match = String(season || '').match(/^(Kharif|Rabi)\s+(\d{4})$/i);
  if(!match) return null;
  const year = Number(match[2]);
  return match[1].toLowerCase() === 'kharif'
    ? {start:`${year}-04-01`, end:`${year}-09-30`}
    : {start:`${year}-10-01`, end:`${year + 1}-03-31`};
}

function afmActivitiesForSeason(activities, season) {
  const range = afmSeasonDateRange(season);
  if(!range) return [];
  return (activities || S.activities || []).filter(activity => {
    const date = String(activity.date || '');
    return date >= range.start && date <= range.end;
  });
}

let _afmReportSeason = '';

function afmReportSeasonOptions() {
  const seasons = new Set([S.season, afmDefaultSeason()].filter(season => afmSeasonDateRange(season)));
  const addDate = value => {
    const date = String(value || '');
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    const parsed = new Date(`${date}T00:00:00`);
    if(!Number.isNaN(parsed.getTime())) seasons.add(afmDefaultSeason(parsed));
  };
  (S.activities || []).forEach(activity => addDate(activity.date));
  (S.cycles || []).forEach(cycle => { addDate(cycle.start); addDate(cycle.harvest); });
  if(afmSeasonDateRange(_afmReportSeason)) seasons.add(_afmReportSeason);
  return ['all', ...[...seasons].sort((a, b) => afmSeasonDateRange(b).start.localeCompare(afmSeasonDateRange(a).start))];
}

function afmSelectedReportSeason() {
  if(_afmReportSeason === 'all' || afmSeasonDateRange(_afmReportSeason)) return _afmReportSeason;
  _afmReportSeason = afmSeasonDateRange(S.season) ? S.season : afmDefaultSeason();
  return _afmReportSeason;
}

function afmActivitiesForReportSeason(season) {
  return season === 'all' ? (S.activities || []) : afmActivitiesForSeason(S.activities, season);
}

function afmRenderReportSeasonFilters() {
  const season = afmSelectedReportSeason();
  const options = afmReportSeasonOptions().map(value => `<option value="${esc(value)}" ${value === season ? 'selected' : ''}>${value === 'all' ? 'All seasons' : esc(value)}</option>`).join('');
  ['dash-season-filter', 'an-season-filter'].forEach(id => {
    const select = document.getElementById(id);
    if(select) select.innerHTML = options;
  });
  return season;
}

function afmSetReportSeason(season) {
  if(!afmReportSeasonOptions().includes(season)) return;
  _afmReportSeason = season;
  renderDash();
  renderAnalytics();
}

function defaultState() {
  return {
    fields: [],
    partners: [],
    // Farmer-selected crop identities only. Agronomy, dates, durations and recipes live in Farm Knowledge.
    crops: [],
    activities: [],
    cycles: [],
    fertPlans: [],
    irrPlans: [],
    pestPlans: [],
    cropSeasonPlans: [],
    loans: [],
    repayments: [],
    receivables: [],
    receivablePayments: [],
    khataParties: [],
    khataEntries: [],
    bankAccounts: [],
    bankTransactions: [],
    bankReconciliations: [],
    personalExpenses: [],
    personalExpenseCategories: [],
    settlements: [],
    partnerAdjustments: [],
    partnerClosures: [],
    notes: [],
    reminders: [],
    tasks: [],
    inventory: [],
    inputCatalog: [],
    inputPurchases: [],
    customUnits: [],
    unitOverrides: {},
    unitRenames: {},
    priceRounds: [],
    priceRoundMeta: {enabled:false,startedAt:'',frequencyDays:7},
    priceItemFreshness: {},
    tubewells: [],
    tubewellLogs: [],
    harvestLogs: [],
    harvestDist: [],
    harvestSacLogs: [],
    harvestSacSeq: {prefixA:'FARM', prefixB:'FARM', nextNo:1},
    cottonPickings: [],
    cottonPickerPayments: [],
    harvestSales: [],
    harvestLots: [],
    grainEntries: [],
    mandiOverrides: {},
    wxActionLog: [],
    cropCalendarEvents: [],
    cycleCostLog: [],
    fieldObservations: [],
    auditTrail: [],
    livestock: { v: 1, groups: [], animals: [], events: [] },
    season: afmDefaultSeason(),
    mandiOverridesByProfile: {},
  };
}

// ================================================================
// STATE
// ================================================================
const AFM_STORAGE_KEY = 'afm2';
const AFM_DB_NAME = 'adil_farm_manager_db';
const AFM_DB_VERSION = 2;
const AFM_STATE_STORE = 'state';
const AFM_ATTACHMENT_STORE = 'attachments';
const AFM_STATE_ID = 'farm';
const AFM_ARRAY_KEYS = ['activities','cycles','fields','partners','crops','fertPlans','irrPlans',
  'pestPlans','cropSeasonPlans','loans','repayments','receivables','receivablePayments','settlements','notes',
  'reminders','tasks','inventory','inputCatalog','inputPurchases','priceRounds','tubewells','tubewellLogs','harvestLogs','harvestDist',
  'harvestSacLogs','cottonPickings','cottonPickerPayments','harvestSales','harvestLots','grainEntries','khataParties','khataEntries',
  'bankAccounts','bankTransactions','bankReconciliations','personalExpenses',
  'wxActionLog','cycleCostLog','cropCalendarEvents','fieldObservations','auditTrail','partnerAdjustments','partnerClosures'];
let _afmDbPromise = null;
let _afmStorageReady = false;
let _afmStorageProblem = '';
let _afmSaveTimer = null;
let _afmAutoBackupPromise = null;
let _afmAutoBackupForced = false;

function normalizeStateShape(data) {
  const defaults = defaultState();
  const next = Object.assign({}, defaults, data || {});
  AFM_ARRAY_KEYS.forEach(k => { if(!Array.isArray(next[k])) next[k] = []; });
  if(typeof next.mandiOverrides !== 'object' || Array.isArray(next.mandiOverrides) || !next.mandiOverrides) next.mandiOverrides = {};
  if(typeof next.mandiOverridesByProfile !== 'object' || Array.isArray(next.mandiOverridesByProfile) || !next.mandiOverridesByProfile) next.mandiOverridesByProfile = {};
  if(!next.harvestSacSeq || typeof next.harvestSacSeq !== 'object') next.harvestSacSeq = {prefixA:'ABCD', prefixB:'ABCD', nextNo:1};
  if(!next.dataMeta || typeof next.dataMeta !== 'object' || Array.isArray(next.dataMeta)) next.dataMeta = {};
  if(!next.grainRates || typeof next.grainRates !== 'object' || Array.isArray(next.grainRates)) next.grainRates = {};
  if(!next.priceRoundMeta || typeof next.priceRoundMeta !== 'object' || Array.isArray(next.priceRoundMeta)) next.priceRoundMeta = {enabled:false,startedAt:'',frequencyDays:7};
  if(typeof next.priceItemFreshness !== 'object' || Array.isArray(next.priceItemFreshness) || !next.priceItemFreshness) next.priceItemFreshness = {};
  if(!next.dataMeta.migrations || typeof next.dataMeta.migrations !== 'object') next.dataMeta.migrations = {};
  // Livestock keeps groups, animals and an event log in one object (see livestock-core.js)
  if(!next.livestock || typeof next.livestock !== 'object' || Array.isArray(next.livestock)) next.livestock = { v: 1, groups: [], animals: [], events: [] };
  ['groups','animals','events'].forEach(k => { if(!Array.isArray(next.livestock[k])) next.livestock[k] = []; });
  return next;
}

// One-time normalization of the legacy soil selector. Texture and salinity are
// separate facts: "fertile" and "normal" do not establish soil texture.
function afmMigrateFieldSoilProfiles(state) {
  state = state || S;
  if(!state) return false;
  state.dataMeta = state.dataMeta || {};
  state.dataMeta.migrations = state.dataMeta.migrations || {};
  if(state.dataMeta.migrations.fieldSoilProfileV1) return false;
  const repairs = [];
  (state.fields || []).forEach(f => {
    if(!f || typeof f !== 'object') return;
    const old = String(f.soil || '').trim().toLowerCase();
    let next = old;
    if(/salin|salt/.test(old)) {
      next = /clay/.test(old) ? 'clay' : /loam/.test(old) ? 'loamy' : 'unknown';
      f.saline = true;
    }
    else if(/clay/.test(old)) next = 'clay';
    else if(/loam/.test(old)) next = 'loamy';
    else if(!['unknown',''].includes(old)) next = 'unknown';
    if(next !== old) {
      repairs.push({fieldId:f.id || '',previousSoil:old,soil:next,salinityRecorded:!!f.saline});
      f.soil = next;
    } else if(!old) f.soil = 'unknown';
  });
  if(repairs.length) state.dataMeta.fieldSoilProfileRepairs = (state.dataMeta.fieldSoilProfileRepairs || []).concat(repairs).slice(-500);
  state.dataMeta.migrations.fieldSoilProfileV1 = true;
  return true;
}

function afmRefKey(value) { return String(value == null ? '' : value).trim().replace(/\s+/g, ' ').toLocaleLowerCase(); }
function afmCloneState(value) { try { return JSON.parse(JSON.stringify(value)); } catch(_) { return null; } }

// One-time repair for duplicate primary keys. Records are retained; only later duplicates receive new IDs.
function afmRepairDuplicateIds(state) {
  const repairs = [];
  (AFM_ARRAY_KEYS || []).forEach(key => {
    const rows = state[key];
    if(!Array.isArray(rows)) return;
    const seen = new Set();
    rows.forEach((row, index) => {
      if(!row || typeof row !== 'object') return;
      const oldId = String(row.id || '').trim();
      if(!oldId || seen.has(oldId)) {
        const newId = uid();
        row.id = newId;
        repairs.push({collection:key, index, oldId, newId, label:String(row.name || row.crop || row.type || '')});
        seen.add(newId);
      } else seen.add(oldId);
    });
  });
  if(repairs.length) {
    state.dataMeta = state.dataMeta || {};
    state.dataMeta.idRepairLog = (state.dataMeta.idRepairLog || []).concat(repairs).slice(-1000);
  }
  return repairs;
}

function afmAddMigrationWarning(state, warning) {
  state.dataMeta = state.dataMeta || {};
  state.dataMeta.migrationWarnings = state.dataMeta.migrationWarnings || [];
  const same = w => w && w.recordId === warning.recordId && w.collection === warning.collection && w.entity === warning.entity && String(w.oldId || '') === String(warning.oldId || '');
  if(!state.dataMeta.migrationWarnings.some(same)) state.dataMeta.migrationWarnings.push(warning);
}

// When the duplicate ID is the only old link, recover its intended target from the stored name snapshot.
function afmRepairReferencesToDuplicateIds(state, repairs) {
  const fieldRepairs = (repairs || []).filter(r => r.collection === 'fields' && r.oldId);
  const cropRepairs = (repairs || []).filter(r => r.collection === 'crops' && r.oldId);
  const partnerRepairs = (repairs || []).filter(r => r.collection === 'partners' && r.oldId);
  const activityRepairs = (repairs || []).filter(r => r.collection === 'activities' && r.oldId);
  const resolveDuplicateTarget = (rows, collection, oldId, label) => {
    const duplicates = rows.filter(r => String(r.oldId) === String(oldId));
    if(!duplicates.length) return {target:null, ambiguous:false};
    const ids = new Set([String(oldId), ...duplicates.map(r=>String(r.newId))]);
    const candidates = (state[collection] || []).filter(r => ids.has(String(r.id)));
    const matches = label ? candidates.filter(r => afmRefKey(r.name || r.crop || r.label) === afmRefKey(label)) : [];
    if(matches.length === 1) return {target:String(matches[0].id) === String(oldId) ? null : String(matches[0].id), ambiguous:false};
    return {target:null, ambiguous:true};
  };
  const warnAmbiguous = (record, collection, entity, oldId) => {
    const warning = {recordId:record.id || '', collection, entity, oldId:String(oldId), reason:`Ambiguous duplicate ${entity} ID; review this record against the pre-repair snapshot.`};
    afmAddMigrationWarning(state, warning);
  };
  const resolve = (record, rows, collection, entity, oldId, label) => {
    const result = resolveDuplicateTarget(rows, collection, oldId, label);
    if(result.ambiguous) warnAmbiguous(record, collection, entity, oldId);
    return result.target;
  };
  const visit = (record, collection, inheritedPartnerName, rootRecord) => {
    if(!record || typeof record !== 'object') return;
    rootRecord = rootRecord || record;
    const fieldIds = Array.isArray(record.fieldIds) ? record.fieldIds : [];
    const fieldNames = Array.isArray(record.fields) ? record.fields : typeof record.fields === 'string' ? record.fields.split(',').map(x=>x.trim()) : (Array.isArray(record.assignedFieldNames) ? record.assignedFieldNames : []);
    fieldIds.forEach((id, i) => {
      const repaired = resolve(rootRecord, fieldRepairs, 'fields', 'field', id, fieldNames[i]);
      if(repaired) fieldIds[i] = repaired;
    });
    if(Array.isArray(record.assignedFields)) record.assignedFields = record.assignedFields.map((id, i) => resolve(rootRecord, fieldRepairs, 'fields', 'field', id, record.assignedFieldNames?.[i]) || id);
    if(record.fieldId) {
      const repaired = resolve(rootRecord, fieldRepairs, 'fields', 'field', record.fieldId, record.field);
      if(repaired) record.fieldId = repaired;
    }
    if(record.cropId) {
      const repaired = resolve(rootRecord, cropRepairs, 'crops', 'crop', record.cropId, record.crop);
      if(repaired) record.cropId = repaired;
    }
    if(record.partnerId) {
      const repaired = resolve(rootRecord, partnerRepairs, 'partners', 'partner', record.partnerId, record.partnerName || inheritedPartnerName);
      if(repaired) record.partnerId = repaired;
    }
    if(record.paidByPartnerId) {
      const repaired = resolve(rootRecord, partnerRepairs, 'partners', 'partner', record.paidByPartnerId, record.partnerName || inheritedPartnerName);
      if(repaired) record.paidByPartnerId = repaired;
    }
    if(Array.isArray(record.partnerIds)) record.partnerIds = record.partnerIds.map(id => resolve(rootRecord, partnerRepairs, 'partners', 'partner', id, record.partnerName || inheritedPartnerName) || id);
    if(record.activityId) {
      const activityLabel = record.activityType || record.activityName || record.activity || (collection === 'activities' ? record.type : '');
      const repaired = resolve(rootRecord, activityRepairs, 'activities', 'activity', record.activityId, activityLabel);
      if(repaired) record.activityId = repaired;
    }
    Object.keys(record).forEach(key => {
      if(['fields','fieldIds','assignedFields','assignedFieldNames','field','fieldId','crop','cropId','partnerId','paidByPartnerId','partnerIds'].includes(key)) return;
      const value = record[key];
      const partnerName = record.partnerName || inheritedPartnerName;
      if(Array.isArray(value)) value.forEach(item => { if(item && typeof item === 'object') visit(item, collection, partnerName, rootRecord); });
      else if(value && typeof value === 'object') visit(value, collection, partnerName, rootRecord);
    });
  };
  (AFM_ARRAY_KEYS || []).filter(k => !['fields','crops'].includes(k)).forEach(k => (state[k] || []).forEach(record=>visit(record,k,'')));
  return state;
}

function afmEnsureFieldPlaceholder(state, label) {
  const name = String(label || '').trim();
  if(!name) return null;
  const key = afmRefKey(name);
  let field = (state.fields || []).find(f => afmRefKey(f.name) === key);
  if(!field) {
    field = {id:uid(), name, location:'', acres:null, soil:'', costPerAcre:null, yieldPerAcre:null, profitPerAcre:null, migrationPlaceholder:true};
    state.fields.push(field);
  }
  return field;
}

function afmEnsureCropPlaceholder(state, label) {
  const name = String(label || '').trim();
  if(!name) return null;
  const key = afmRefKey(name);
  let crop = (state.crops || []).find(c => afmRefKey(c.name) === key);
  if(!crop) {
    crop = {id:uid(), name, emoji:'🌱', season:'', days:null, notes:'Imported reference; edit crop details for your region.', migrationPlaceholder:true};
    state.crops.push(crop);
  }
  return crop;
}

// Keep human-readable names as snapshots, but use IDs as canonical links.
// Ambiguous legacy names stay unresolved and visible for review instead of binding to array order.
function afmNormalizeRecordReferences(record, state, collection) {
  if(!record || typeof record !== 'object') return;
  collection = collection || 'records';
  const farmWide = record.allocationScope === 'farm' || record.farmWide === true;
  const fields = Array.isArray(record.fields) ? record.fields : null;
  const fieldText = typeof record.fields === 'string' ? record.fields : null;
  const hasFieldIds = Array.isArray(record.fieldIds);
  const fieldIds = hasFieldIds ? record.fieldIds : [];
  if(farmWide) {
    // A display label is not a field link. Keep its readable snapshot, but never
    // create a migration placeholder or attach farm overhead to field reports.
    record.fieldIds = [];
    record.fieldId = '';
    record.field = '';
    record.cropId = '';
    record.crop = '';
    record.cycleId = '';
  } else if(fields || fieldText || fieldIds.length) {
    const refs = fields || (fieldText ? fieldText.split(',').map(x=>x.trim()).filter(Boolean) : fieldIds);
    const ids = [];
    const labels = [];
    const unresolved = new Set(Array.isArray(record.unresolvedFieldRefs) ? record.unresolvedFieldRefs.map(afmRefKey) : []);
    refs.forEach((ref, i) => {
      const linkedId = hasFieldIds ? fieldIds[i] : '';
      let field = linkedId ? (state.fields || []).find(f => String(f.id) === String(linkedId)) : null;
      let ambiguous = false;
      if(!field && !linkedId) {
        const matches = (state.fields || []).filter(f => afmRefKey(f.name) === afmRefKey(ref));
        if(matches.length === 1) field = matches[0];
        else if(matches.length > 1 || unresolved.has(afmRefKey(ref))) ambiguous = true;
        else field = afmEnsureFieldPlaceholder(state, fields ? ref : `Recovered field ${String(ref)}`);
      }
      if(field) { ids.push(String(field.id)); labels.push(field.name); }
      else {
        // Keep the unresolved slot aligned with its display snapshot; consumers treat it as no link.
        ids.push(linkedId ? String(linkedId) : '');
        labels.push(String(ref == null ? '' : ref));
        if(ambiguous) {
          unresolved.add(afmRefKey(ref));
          afmAddMigrationWarning(state, {recordId:record.id || '',collection,entity:'field',oldId:String(ref),reason:`Field name "${String(ref)}" matches multiple fields; assign the correct field in the pre-migration record before relying on field reports.`});
        } else if(linkedId) {
          afmAddMigrationWarning(state, {recordId:record.id || '',collection,entity:'field',oldId:String(linkedId),reason:`Field ID "${String(linkedId)}" is not present in Master Data; review this record before relinking it.`});
        }
      }
    });
    record.fieldIds = ids;
    if(unresolved.size) record.unresolvedFieldRefs = [...unresolved];
    if(fields) record.fields = labels;
    else if(fieldText !== null) record.fields = labels.join(', ');
  }
  if(!farmWide && (typeof record.field === 'string' || record.fieldId)) {
    const linkedId = String(record.fieldId || '').trim();
    let field = linkedId ? (state.fields || []).find(f => String(f.id) === linkedId) : null;
    if(!field && !linkedId && record.field) {
      const matches=(state.fields||[]).filter(f=>afmRefKey(f.name)===afmRefKey(record.field));
      if(matches.length===1) field=matches[0];
      else if(matches.length>1 || record.fieldReferenceUnresolved) {
        record.fieldReferenceUnresolved=true;
        afmAddMigrationWarning(state,{recordId:record.id||'',collection,entity:'field',oldId:String(record.field),reason:`Field name "${String(record.field)}" matches multiple fields; assign the correct field in the pre-migration record before relying on field reports.`});
      } else field=afmEnsureFieldPlaceholder(state,record.field);
    }
    if(field) { record.fieldId=String(field.id); if(typeof record.field==='string') record.field=field.name; }
    else if(linkedId) afmAddMigrationWarning(state,{recordId:record.id||'',collection,entity:'field',oldId:linkedId,reason:`Field ID "${linkedId}" is not present in Master Data; review this record before relinking it.`});
  }
  if(!farmWide && (typeof record.crop === 'string' || record.cropId)) {
    const linkedId=String(record.cropId||'').trim();
    let crop=linkedId?(state.crops||[]).find(c=>String(c.id)===linkedId):null;
    if(!crop&&!linkedId&&record.crop) {
      const matches=(state.crops||[]).filter(c=>afmRefKey(c.name)===afmRefKey(record.crop));
      if(matches.length===1) crop=matches[0];
      else if(matches.length>1||record.cropReferenceUnresolved) {
        record.cropReferenceUnresolved=true;
        afmAddMigrationWarning(state,{recordId:record.id||'',collection,entity:'crop',oldId:String(record.crop),reason:`Crop name "${String(record.crop)}" matches multiple Master Data crops; review and assign the correct crop ID.`});
      } else crop=afmEnsureCropPlaceholder(state,record.crop);
    }
    if(crop) { record.cropId=String(crop.id); record.crop=crop.name; }
    else if(linkedId) afmAddMigrationWarning(state,{recordId:record.id||'',collection,entity:'crop',oldId:linkedId,reason:`Crop ID "${linkedId}" is not present in Master Data; review this record before relinking it.`});
  }
  Object.keys(record).forEach(key => {
    const value = record[key];
    if(key === 'fields' || key === 'fieldIds' || key === 'field' || key === 'fieldId' || key === 'crop' || key === 'cropId') return;
    if(Array.isArray(value)) value.forEach(item => { if(item && typeof item === 'object') afmNormalizeRecordReferences(item, state, collection); });
    else if(value && typeof value === 'object') afmNormalizeRecordReferences(value, state, collection);
  });
}

function afmNormalizeReferences(state) {
  (AFM_ARRAY_KEYS || []).forEach(key => {
    if(key === 'fields' || key === 'crops') return;
    (state[key] || []).forEach(row => afmNormalizeRecordReferences(row, state, key));
  });
  // Older builds could create this migration placeholder by mistake when they
  // read the overhead display label as a legacy field name. Remove it only if
  // it is explicitly migration-generated and no canonical record uses its ID.
  const usedFieldIds = new Set();
  const collectFieldRefs = record => {
    if(!record || typeof record !== 'object') return;
    (Array.isArray(record.fieldIds) ? record.fieldIds : []).forEach(id => id != null && usedFieldIds.add(String(id)));
    if(record.fieldId) usedFieldIds.add(String(record.fieldId));
    (Array.isArray(record.assignedFields) ? record.assignedFields : []).forEach(id => id != null && usedFieldIds.add(String(id)));
    Object.keys(record).forEach(key => {
      if(['fields','fieldIds','field','fieldId','assignedFields','assignedFieldNames'].includes(key)) return;
      const value = record[key];
      if(Array.isArray(value)) value.forEach(item => { if(item && typeof item === 'object') collectFieldRefs(item); });
      else if(value && typeof value === 'object') collectFieldRefs(value);
    });
  };
  (AFM_ARRAY_KEYS || []).filter(key => !['fields','crops'].includes(key)).forEach(key => (state[key] || []).forEach(collectFieldRefs));
  state.fields = (state.fields || []).filter(field =>
    !(field?.migrationPlaceholder === true && afmRefKey(field.name) === afmRefKey('Farm-wide overhead') && !usedFieldIds.has(String(field.id)))
  );
}

function afmNormalizePartnerFieldAssignments(state) {
  (state.partners || []).forEach(partner => {
    const source = Array.isArray(partner.assignedFields) ? partner.assignedFields : (Array.isArray(partner.assignedFieldIds) ? partner.assignedFieldIds : []);
    const snapshots = Array.isArray(partner.assignedFieldNames) ? partner.assignedFieldNames : [];
    const ids = [], names = [], unresolved = new Set(partner.unresolvedAssignedFieldNames || []);
    source.forEach((value, index) => {
      const byId = (state.fields || []).find(field => String(field.id) === String(value));
      const label = snapshots[index] || value;
      const matches = byId ? [] : (state.fields || []).filter(field => afmRefKey(field.name) === afmRefKey(label));
      const field = byId || (matches.length === 1 ? matches[0] : null);
      if(field && !ids.includes(String(field.id))) { ids.push(String(field.id)); names.push(field.name); }
      else if(matches.length > 1) {
        unresolved.add(String(label || ''));
        afmAddMigrationWarning(state,{recordId:partner.id||'',collection:'partners',entity:'field',oldId:String(label),reason:`Assigned field name "${String(label)}" matches multiple fields; select the intended field in partner setup.`});
      } else if(!field && String(value || '').trim() && !ids.includes(String(value))) { ids.push(String(value)); names.push(String(snapshots[index] || '')); }
    });
    partner.assignedFields = ids;
    partner.assignedFieldNames = names;
    if(unresolved.size) partner.unresolvedAssignedFieldNames=[...unresolved];
  });
}

function afmFieldIdsFor(record, state) {
  state = state || (typeof S !== 'undefined' ? S : {fields:[]});
  if(record?.allocationScope === 'farm' || record?.farmWide === true) return [];
  if(record?.fieldReferenceUnresolved || (record?.unresolvedFieldRefs || []).length) {
    const ids=(record?.fieldIds || []).map(ref => String((state.fields || []).find(field => String(field.id) === String(ref))?.id || '')).filter(Boolean);
    const scalar=record?.fieldId && (state.fields || []).some(field=>String(field.id)===String(record.fieldId)) ? String(record.fieldId) : '';
    return [...new Set(ids.concat(scalar ? [scalar] : []))];
  }
  const fieldLabels = Array.isArray(record?.fields) ? record.fields : typeof record?.fields === 'string' ? record.fields.split(',').map(x=>x.trim()).filter(Boolean) : [];
  const fields = state.fields || [];
  if(Array.isArray(record?.fieldIds) && record.fieldIds.length) return [...new Set(record.fieldIds.map(ref => String(fields.find(field => String(field.id) === String(ref))?.id || '')).filter(Boolean))];
  const refs = fieldLabels;
  return [...new Set(refs.map(ref => {
    const matches=fields.filter(field=>afmRefKey(field.name)===afmRefKey(ref));
    return String(matches.length===1?matches[0].id:'');
  }).filter(Boolean))];
}

function afmCropIdFor(record, state) {
  state = state || (typeof S !== 'undefined' ? S : {crops:[]});
  if(record?.cropId && (state.crops || []).some(crop => String(crop.id) === String(record.cropId))) return String(record.cropId);
  if(record?.cropReferenceUnresolved) return '';
  const matches=(state.crops||[]).filter(crop=>afmRefKey(crop.name)===afmRefKey(record?.crop));
  return String(matches.length===1?matches[0].id:'');
}

function afmRepairLinkedCycleIds(state, repairs) {
  const dupes = (repairs || []).filter(r => r.collection === 'cycles' && r.oldId);
  if(!dupes.length) return;
  const grouped = new Map();
  dupes.forEach(r => { if(!grouped.has(r.oldId)) grouped.set(r.oldId, []); grouped.get(r.oldId).push(state.cycles[r.index]); });
  const refLists = ['activities','tasks','fieldObservations','harvestLogs','harvestSacLogs','cottonPickings','cycleCostLog'];
  refLists.forEach(key => (state[key] || []).forEach(record => {
    const candidates = grouped.get(String(record.cycleId || ''));
    if(!candidates?.length) return;
    const all = [...(state.cycles || []).filter(c => String(c.id) === String(record.cycleId)), ...candidates].filter(Boolean);
    const scored = all.map(c => {
      let score = 0;
      if(record.cropId && c.cropId && String(record.cropId) === String(c.cropId)) score += 8;
      else if(record.crop && c.crop && afmRefKey(record.crop) === afmRefKey(c.crop)) score += 8;
      const common = (record.fieldIds || []).filter(id => (c.fieldIds || []).includes(id)).length;
      score += common * 4;
      if(record.date && c.start && c.harvest && record.date >= c.start && record.date <= c.harvest) score += 2;
      return {c, score};
    }).sort((a,b) => b.score-a.score);
    const highest = scored[0]?.score || 0;
    const winners = scored.filter(x => x.score === highest);
    if(highest > 0 && winners.length === 1) record.cycleId = winners[0].c.id;
    else afmAddMigrationWarning(state, {recordId:record.id || '',collection:'cycles',entity:'cycle',oldId:String(record.cycleId),reason:'Ambiguous duplicate cycle ID; review this record against the pre-repair snapshot.'});
  }));
}

function afmRepairInventedFieldDefaults(state) {
  const repaired = [];
  (state.fields || []).forEach(f => {
    const previous = {}, cleared = [];
    [['costPerAcre',25000],['yieldPerAcre',7],['profitPerAcre',20000]].forEach(([key,value]) => {
      if(f[key] !== null && f[key] !== '' && Number(f[key]) === value) { previous[key] = f[key]; f[key] = null; cleared.push(key); }
    });
    if(cleared.length) repaired.push({fieldId:f.id, fieldName:f.name, previous, cleared});
  });
  if(repaired.length) {
    state.dataMeta = state.dataMeta || {};
    state.dataMeta.repairLog = (state.dataMeta.repairLog || []).concat(repaired).slice(-500);
  }
  return repaired;
}

function afmMigrateInventedFieldDefaults(state) {
  state = state || S;
  state.dataMeta = state.dataMeta || {};
  state.dataMeta.migrations = state.dataMeta.migrations || {};
  if(state.dataMeta.migrations.inventedFieldDefaultsV2) return false;
  afmRepairInventedFieldDefaults(state);
  state.dataMeta.migrations.inventedFieldDefaultsV2 = true;
  return true;
}

// Imported backups and all local commits pass through this normalizer, so linked entities stay addressable by ID.
// A ledger entry and its purchase record point at each other. Older versions could leave a link broken (entry deleted but purchase kept,
// a purchase deleted from one side, or an entry repeated so two entries shared one purchase), which later showed the same buy twice.
// This only removes the broken or surplus link; no entry, purchase or stock quantity is deleted or changed.
function afmRepairPurchaseLinks(state) {
  if(!state || !Array.isArray(state.activities)) return;
  const purchases = Array.isArray(state.inputPurchases) ? state.inputPurchases : [];
  const byId = new Map(purchases.map(p => [p.id, p]));
  const repaired = [];
  const unlink = (a, why) => { delete a.inputPurchaseId; delete a.inputPurchaseDetails; repaired.push({recordId:a.id||'', collection:'activities', entity:'inputPurchaseId', reason:why}); };
  const claimed = new Map();
  state.activities.forEach(a => {
    if(!a || !a.inputPurchaseId) return;
    const purchase = byId.get(a.inputPurchaseId);
    if(!purchase) { unlink(a, 'Linked purchase record no longer exists; the entry was kept as a plain cost.'); return; }
    if(!claimed.has(purchase.id)) claimed.set(purchase.id, []);
    claimed.get(purchase.id).push(a);
  });
  claimed.forEach((entries, purchaseId) => {
    if(entries.length < 2) return;
    const purchase = byId.get(purchaseId);
    const keep = entries.find(a => a.id === purchase.activityId) || entries[entries.length - 1];   // newest entries come first, so the last one is the original
    entries.forEach(a => { if(a !== keep) unlink(a, 'Shared a purchase record with another entry; the extra entry was kept as a plain cost so the buy is counted once.'); });
  });
  if(repaired.length) {
    state.dataMeta = state.dataMeta && typeof state.dataMeta === 'object' ? state.dataMeta : {};
    state.dataMeta.repairLog = (state.dataMeta.repairLog || []).concat(repaired.map(r => ({...r, at:new Date().toISOString()}))).slice(-500);
  }
}

function afmPrepareFarmState(state) {
  state = normalizeStateShape(state);
  afmMigrateFieldSoilProfiles(state);
  const idRepairs = afmRepairDuplicateIds(state);
  afmRepairReferencesToDuplicateIds(state, idRepairs);
  (state.activities || []).forEach(a => {
    if(a && a.unit === 'Rs') { a.isMoney = true; a.unit = 'money'; }
  });
  afmNormalizeReferences(state);
  afmNormalizePartnerFieldAssignments(state);
  afmRepairLinkedCycleIds(state, idRepairs);
  afmRepairPurchaseLinks(state);
  afmNormalizePartnerShares(state);
  afmMigrateSettlementAllocations(state);
  return state;
}

function afmHasAmbiguousPartnerAssignmentForActivity(activity, state) {
  state = state || (typeof S !== 'undefined' ? S : null) || {partners:[],fields:[]};
  const ids=afmFieldIdsFor(activity,state);
  const names=new Set([...(Array.isArray(activity?.fields)?activity.fields:typeof activity?.fields==='string'?activity.fields.split(','):[]),
    ...ids.map(id=>(state.fields||[]).find(f=>String(f.id)===String(id))?.name||'')].map(afmRefKey).filter(Boolean));
  if(!names.size) return false;
  return (state.partners||[]).some(partner=>(partner.unresolvedAssignedFieldNames||[]).some(name=>names.has(afmRefKey(name))));
}

function afmPartnerShareRows(activity, state) {
  state = state || (typeof S !== 'undefined' ? S : null) || {partners:[]};
  const partners = state.partners || [];
  const totalPct = afmClampPct(activity?.partnerPct, 100 - afmClampPct(activity?.ownerPct, 50));
  const rows = (activity?.partnerShares || []).filter(x => x && partners.some(p => String(p.id) === String(x.partnerId)) && Number(x.pct) > 0);
  if(activity?.partnerSharesSnapshotV1) return rows.map(x => ({partnerId:String(x.partnerId),pct:Number(x.pct)||0}));
  if(rows.length && !activity?.partnerSharesAuto) {
    const byPartner = new Map();
    rows.forEach(x => byPartner.set(String(x.partnerId), (byPartner.get(String(x.partnerId)) || 0) + Math.max(0, Number(x.pct) || 0)));
    const validRows = [...byPartner].map(([partnerId,pct]) => ({partnerId,pct}));
    const sum = validRows.reduce((n,x)=>n+x.pct,0);
    let used = 0;
    return validRows.map((x,i) => {
      const pct = i === validRows.length - 1 ? Math.max(0,totalPct-used) : Math.round(totalPct*x.pct/sum*10000)/10000;
      used += pct;
      return {partnerId:x.partnerId,pct};
    });
  }
  if(totalPct <= 0 || !partners.length) return [];
  let selectedIds = Array.isArray(activity?.partnerIds) ? activity.partnerIds.map(String) : [];
  if(activity?.partnerId) selectedIds = [String(activity.partnerId)];
  const explicitPartnerSelection=selectedIds.length>0;
  if(!explicitPartnerSelection&&afmHasAmbiguousPartnerAssignmentForActivity(activity,state)) return [];
  if(!selectedIds.length && Array.isArray(activity?.fieldIds) && activity.fieldIds.length) {
    selectedIds = partners.filter(p => (p.assignedFields || []).some(id => activity.fieldIds.includes(id))).map(p => String(p.id));
  }
  if(!selectedIds.length) selectedIds = partners.map(p => String(p.id));
  const selected = partners.filter(p => selectedIds.includes(String(p.id)));
  if(!selected.length) return [];
  const rawWeights = selected.map(p => Math.max(0, Number(p.share) || 0));
  const weightSum = rawWeights.reduce((sum, n) => sum + n, 0) || selected.length;
  let used = 0;
  return selected.map((p, i) => {
    const pct = i === selected.length - 1 ? Math.max(0, totalPct - used) : Math.round(totalPct * ((rawWeights[i] || (weightSum === selected.length ? 1 : 0)) / weightSum) * 10000) / 10000;
    used += pct;
    return {partnerId:String(p.id), pct};
  });
}

function afmNormalizePartnerShares(state) {
  if(!state) return;
  if(!Array.isArray(state.partners)) state.partners=[];
  (state.activities || []).forEach(a => {
    if(!a || !afmIsMoneyActivity(a)) return;
    const valid = (a.partnerShares || []).filter(x => x && state.partners.some(p => String(p.id) === String(x.partnerId)) && Number(x.pct) > 0);
    if(a.partnerSharesSnapshotV1) { a.partnerShares=valid; a.partnerSharesAuto=false; return; }
    if((!valid.length||a.partnerSharesAuto)&&afmHasAmbiguousPartnerAssignmentForActivity(a,state)) {
      a.partnerShares=[]; a.partnerSharesAuto=false;
      afmAddMigrationWarning(state,{recordId:a.id||'',collection:'activities',entity:'partnerShares',reason:'Partner field assignment is ambiguous for this activity. Its partner share was left unallocated for review instead of guessed from the partner list.'});
      return;
    }
    const wasPreviouslyAuto=!!a.partnerSharesAuto;
    a.partnerShares = valid.length && !wasPreviouslyAuto
      ? afmPartnerShareRows(a, state)
      : afmPartnerShareRows({...a,partnerShares:[],partnerSharesAuto:false}, state);
    a.partnerSharesAuto = false;
    a.partnerSharesSnapshotV1 = true;
    if(wasPreviouslyAuto) afmAddMigrationWarning(state,{recordId:a.id||'',collection:'activities',entity:'partnerShares',reason:'Historical automatic partner shares were frozen using the partner settings available on this device. Compare against an older backup if the historical split may have changed.'});
  });
}

// Splits an amount between parties in proportion to `weights`, in whole units of the active currency (paisa for PKR),
// so the parts always add up to the amount exactly. Leftover units go to the largest remainders, earlier party first.
function afmSplitMoney(amount, weights) {
  const list = (weights || []).map(w => Math.max(0, Number(w) || 0));
  const sum = list.reduce((n, w) => n + w, 0);
  if(!list.length || !(sum > 0)) return list.map(() => 0);
  const factor = 10 ** afmCurrencyFractionDigits();
  const sign = Number(amount) < 0 ? -1 : 1;
  const total = Math.round(Math.abs(afmRoundMoney(amount)) * factor);
  const exact = list.map(w => total * w / sum);
  const parts = exact.map(x => Math.floor(x + 1e-9));
  let left = total - parts.reduce((n, x) => n + x, 0);
  exact.map((x, i) => ({i, frac: x - parts[i]})).sort((a, b) => b.frac - a.frac || a.i - b.i)
    .forEach(r => { if(left > 0) { parts[r.i]++; left--; } });
  return parts.map(p => sign * p / factor);
}

// One partner's money share of an activity. When You and the partners together cover the whole bill, the partners
// split exactly what You do not take, so every partner share plus Your share equals the bill to the paisa.
function afmPartnerShareAmount(activity, partnerId, state) {
  if(!partnerId) return shareAmount(activity, 'partner');
  const rows = afmPartnerShareRows(activity, state);
  const index = rows.findIndex(x => String(x.partnerId) === String(partnerId));
  if(index < 0) return 0;
  const amount = Number(activity?.amount) || 0;
  const ownerPct = activity?.laborPartnerOnly ? 0 : activity?.laborOwnerOnly ? 100 : pctVal(activity?.ownerPct, 50);
  const rowsPct = rows.reduce((n, x) => n + (Number(x.pct) || 0), 0);
  const pot = Math.abs(ownerPct + rowsPct - 100) < 0.0001
    ? afmRoundMoney(afmRoundMoney(amount) - shareAmount(activity, 'owner'))
    : afmRoundMoney(amount * rowsPct / 100);
  return afmSplitMoney(pot, rows.map(x => x.pct))[index];
}

function afmPrimaryPartnerId(state) { return (state?.partners || (typeof S !== 'undefined' ? S.partners : []) || [])[0]?.id || ''; }
function afmPartnerLabel(partnerId) {
  const partners = (typeof S !== 'undefined' ? S.partners : []) || [];
  if(partnerId) return partners.find(p => String(p.id) === String(partnerId))?.name || 'Partner';
  return partners.length === 1 ? partners[0].name : partners.length > 1 ? 'All Partners' : 'Partner';
}
function afmSettlementPartnerLabel(settlement, state) {
  const partners = state?.partners || (typeof S !== 'undefined' ? S.partners : []) || [];
  if(settlement?.partnerTransfer) {
    const name = id => partners.find(p => String(p.id) === String(id))?.name || 'Partner';
    return `${name(settlement.partnerTransfer.fromId)} → ${name(settlement.partnerTransfer.toId)}`;
  }
  const partnerId = afmSettlementPartnerId(settlement, state);
  if(partnerId) return partners.find(p => String(p.id) === String(partnerId))?.name || 'Partner';
  return partners.length > 1 ? 'Needs partner assignment' : afmPartnerLabel();
}
function afmSettlementPartnerId(settlement, state) {
  const partners = state?.partners || (typeof S !== 'undefined' ? S.partners : []) || [];
  return settlement?.partnerId || settlement?.allocations?.find(a => a?.partnerId)?.partnerId || (partners.length === 1 ? partners[0].id : '');
}

// Why an activity cannot be placed in a partner balance, or '' when it can. A split payment keeps who-paid-what only in
// payerContributions. Without that there is nothing to compute from, so the entry stays out of the balance and is listed
// by the integrity check instead of being guessed.
function afmBalanceUndeterminedReason(activity) {
  if(!afmIsMoneyActivity(activity) || !(Number(activity.amount) > 0)) return '';
  if(activity.payerContributionsSnapshotV1 && Array.isArray(activity.payerContributions)) return '';
  return activity.paidBy === 'split' ? 'split payment has no payer amounts' : '';
}

// Current format: the entry records who actually paid or received what. Positive = the partner owes You.
function afmBalanceFromPayerAmounts(activity, partnerId, state) {
  const shares = afmPartnerShareRows(activity, state);
  const partnerIds = partnerId ? [String(partnerId)] : [...new Set([...shares.map(row => String(row.partnerId)), ...activity.payerContributions.filter(row => row.type === 'partner' && row.partnerId).map(row => String(row.partnerId))])];
  return afmRoundMoney(partnerIds.reduce((sum, pid) => {
    const share = afmPartnerShareAmount(activity, pid, state);
    const receivedOrPaid = activity.payerContributions.filter(row => row.type === 'partner' && String(row.partnerId) === pid).reduce((n, row) => n + (Number(row.amount) || 0), 0);
    return sum + (activity.type === 'Sale' ? receivedOrPaid - share : share - receivedOrPaid);
  }, 0));
}

// Older entries that only say who paid (paidBy). Positive = the partner owes You.
function afmBalanceFromPaidBy(activity, partnerId, state) {
  const isSale = activity.type === 'Sale';
  const ownerAmt = shareAmount(activity, 'owner');
  const partnerAmt = afmPartnerShareAmount(activity, partnerId, state);
  // You paid or received: the partner owes their share of an expense, or is owed their share of a sale
  if(activity.paidBy === 'owner') return isSale ? -partnerAmt : partnerAmt;
  // A partner paid or received: You owe that partner Your share of an expense, or they owe You Your share of a sale
  const payerId = String(activity.paidByPartnerId || activity.partnerId || '');
  if(payerId) {
    if(partnerId && payerId !== String(partnerId)) return 0;   // another partner's money is not this partner's balance
    return isSale ? ownerAmt : -ownerAmt;
  }
  if(!partnerId) return isSale ? ownerAmt : -ownerAmt;
  // The paying partner was not named: spread Your share across the partners by their percentages
  const rows = afmPartnerShareRows(activity, state);
  const index = rows.findIndex(row => String(row.partnerId) === String(partnerId));
  if(index < 0 || rows.reduce((sum, row) => sum + Number(row.pct || 0), 0) <= 0) return 0;
  const amount = afmSplitMoney(ownerAmt, rows.map(row => row.pct))[index];
  return isSale ? amount : -amount;
}

function afmActivityBalanceContribution(activity, partnerId, state) {
  state = state || S;
  if(!afmIsMoneyActivity(activity) || !(Number(activity.amount) > 0)) return 0;
  if(activity.payerContributionsSnapshotV1 && Array.isArray(activity.payerContributions)) return afmBalanceFromPayerAmounts(activity, partnerId, state);
  if(!activity.paidBy || afmBalanceUndeterminedReason(activity)) return 0;
  return afmBalanceFromPaidBy(activity, partnerId, state);
}

function afmYieldPartnerRatio(distribution, partnerId, state) {
  state = state || S;
  const ownerPct = afmClampPct(distribution?.ownerPct, 50);
  if(ownerPct >= 100) return 0;
  const row = afmPartnerShareRows({partnerPct:100-ownerPct, ownerPct, fieldIds:distribution?.fieldIds,
    fields:distribution?.fields, partnerIds:distribution?.partnerIds}, state).find(x => String(x.partnerId) === String(partnerId));
  return row ? Math.max(0, Math.min(1, Number(row.pct) / (100-ownerPct))) : 0;
}

function afmSettlementAllocatedAmount(payment, partnerId, state) {
  state = state || S;
  if(payment?.reversedBy || payment?.reversalOf || payment?.partnerTransfer || payment?.harvestTransfer) return 0;
  const offsetPartnerId = payment?.balanceOffsetPartnerId || afmSettlementPartnerId(payment, state);
  if(!Array.isArray(payment?.allocations)) {
    const pid = afmSettlementPartnerId(payment, state);
    return !partnerId || String(pid) === String(partnerId) ? Number(payment?.amount) || 0 : 0;
  }
  const allocations = !partnerId
    ? payment.allocations.reduce((sum, allocation) => sum + (Number(allocation.amount) || 0), 0)
    : payment.allocations.filter(a => String(a.partnerId || afmSettlementPartnerId(payment, state) || '') === String(partnerId || ''))
      .reduce((sum, allocation) => sum + (Number(allocation.amount) || 0), 0);
  const offset = !partnerId || String(offsetPartnerId || '') === String(partnerId || '')
    ? Number(payment.balanceOffsetAmount) || 0 : 0;
  return allocations + offset;
}

function afmAllocatedToSettlementItem(item, partnerId, from, excludePaymentId, state) {
  state = state || S;
  return (state.settlements || []).reduce((sum, payment) => {
    if(String(payment.id) === String(excludePaymentId || '') || payment.reversedBy || payment.reversalOf || payment.partnerTransfer || payment.harvestTransfer || payment.from !== from) return sum;
    return sum + (payment.allocations || []).filter(allocation => {
      const matches = item.activityId
        ? String(allocation.activityId || '') === String(item.activityId)
        : item.distributionId
          ? String(allocation.distributionId || '') === String(item.distributionId)
          : item.adjustmentId
            ? String(allocation.adjustmentId || '') === String(item.adjustmentId)
            : false;
      return matches && String(allocation.partnerId || afmSettlementPartnerId(payment, state) || '') === String(partnerId || '');
    }).reduce((n, allocation) => n + (Number(allocation.amount) || 0), 0);
  }, 0);
}

function afmAllocatedToActivity(activityId, partnerId, from, excludePaymentId, state) {
  state = state || S;
  return (state.settlements || []).reduce((sum, payment) => sum + (payment.id !== excludePaymentId && !payment.reversedBy && !payment.reversalOf && !payment.partnerTransfer && !payment.harvestTransfer && payment.from === from
    ? (payment.allocations || []).filter(a => String(a.activityId) === String(activityId) && String(a.partnerId || afmSettlementPartnerId(payment, state)) === String(partnerId || '')).reduce((n, a) => n + (Number(a.amount) || 0), 0)
    : 0), 0);
}

function afmSettlementItemsForPartner(partnerId, excludePaymentId, state) {
  state = state || S;
  const ids = partnerId ? [String(partnerId)] : [''];
  const result = [];
  (state.activities || []).forEach(activity => {
    if(!afmIsMoneyActivity(activity) || !(Number(activity.amount) > 0) || (!activity.paidBy && !activity.payerContributionsSnapshotV1) || afmBalanceUndeterminedReason(activity)) return;
    ids.forEach(pid => {
      const contribution = afmActivityBalanceContribution(activity, pid || undefined, state);
      if(Math.abs(contribution) < 0.005) return;
      const from = contribution > 0 ? 'partner' : 'owner';
      const settledAmount = afmAllocatedToActivity(activity.id, pid, from, excludePaymentId, state);
      const remainingAmount = Math.max(0, Math.abs(contribution) - settledAmount);
      result.push({...activity, activityId:activity.id, partnerId:pid, partnerName:(state.partners||[]).find(p => String(p.id) === pid)?.name || 'Partner', contribution,
        itemKind:'activity', settledAmount, remainingAmount, settlementFrom:from, settlementStatus:remainingAmount < 0.005 ? 'settled' : settledAmount > 0 ? 'partial' : 'open'});
    });
  });
  (state.partnerAdjustments || []).filter(adjustment => !adjustment.voidedAt).forEach(adjustment => {
    if(partnerId && String(adjustment.partnerId || '') !== String(partnerId)) return;
    const pid = String(adjustment.partnerId || '');
    const contribution = Number(adjustment.amount) || 0;
    if(Math.abs(contribution) < 0.005) return;
    const from = contribution > 0 ? 'partner' : 'owner';
    const item = {adjustmentId:adjustment.id, partnerId:pid};
    const settledAmount = afmAllocatedToSettlementItem(item, pid, from, excludePaymentId, state);
    const remainingAmount = Math.max(0, Math.abs(contribution) - settledAmount);
    result.push({id:`adjustment:${adjustment.id}`, itemKind:'adjustment', adjustmentId:adjustment.id,
      type:'Balance correction', date:adjustment.date, note:adjustment.note || '', fields:[],
      partnerId:pid, partnerName:(state.partners||[]).find(p => String(p.id) === pid)?.name || 'Partner',
      contribution, settledAmount, remainingAmount, settlementFrom:from,
      settlementStatus:remainingAmount < 0.005 ? 'settled' : settledAmount > 0 ? 'partial' : 'open'});
  });
  return result.sort((a,b) => (b.date || '').localeCompare(a.date || '') || String(a.id).localeCompare(String(b.id)));
}

function afmPlanSettlementAllocations(partnerId, from, amount, excludePaymentId, state, selectedItems) {
  state = state || S;
  let left = Math.max(0, Number(amount) || 0);
  const candidates = (selectedItems || afmSettlementItemsForPartner(partnerId, excludePaymentId, state))
    .filter(r => r.settlementFrom === from && r.remainingAmount > 0)
    .sort((a,b) => (a.date || '').localeCompare(b.date || ''));
  const allocations = [];
  candidates.forEach(row => {
    if(left <= 0.005) return;
    const applied = Math.min(left, row.remainingAmount);
    allocations.push({...(row.activityId ? {activityId:row.activityId} : row.distributionId ? {distributionId:row.distributionId} : {adjustmentId:row.adjustmentId}),
      partnerId:row.partnerId || partnerId || '', amount:afmRoundMoney(applied)});
    left = afmRoundMoney(left - applied);
  });
  return {allocations, unallocatedAmount:Math.max(0, afmRoundMoney(left))};
}

function afmMigrateSettlementAllocations(state) {
  state = state || S;
  state.dataMeta = state.dataMeta || {};
  let changed = false;
  (state.settlements || []).forEach(payment => {
    if(!payment.partnerId && state.partners?.length === 1) { payment.partnerId = state.partners[0].id; changed = true; }
    if(!Array.isArray(payment.allocations)) {
      if(payment.harvestTransfer || payment.partnerTransfer || payment.reversalOf) {
        payment.allocations = [];
        payment.unallocatedAmount = 0;
      } else if(!payment.partnerId && state.partners?.length > 1) {
        payment.allocations = [];
        payment.unallocatedAmount = Math.max(0, Number(payment.amount) || 0);
        state.dataMeta.migrationWarnings = state.dataMeta.migrationWarnings || [];
        const warning = {collection:'settlements', settlementId:payment.id, reason:'Legacy settlement has no partner ID; assign it to the correct partner before applying it.'};
        if(!state.dataMeta.migrationWarnings.some(w => w && w.settlementId === warning.settlementId)) state.dataMeta.migrationWarnings.push(warning);
      } else {
        const pid = payment.partnerId || '';
        const plan = afmPlanSettlementAllocations(pid, payment.from || 'partner', payment.amount, payment.id, state);
        payment.allocations = plan.allocations;
        payment.unallocatedAmount = plan.unallocatedAmount;
      }
      changed = true;
    } else if(payment.unallocatedAmount === undefined || payment.unallocatedAmount === null || payment.unallocatedAmount === '') {
      const allocated = payment.allocations.reduce((sum, allocation) => sum + (Number(allocation.amount) || 0), 0);
      payment.unallocatedAmount = payment.harvestTransfer || payment.partnerTransfer || payment.reversalOf
        ? 0 : Math.max(0, afmRoundMoney((Number(payment.amount) || 0) - allocated));
      changed = true;
    }
  });
  return changed;
}

function afmApplyIdentityMigration(state) {
  state = normalizeStateShape(state);
  const migrations = state.dataMeta.migrations;
  if(migrations.fieldCropIdsV1) return false;
  const idRepairs = afmRepairDuplicateIds(state);
  afmRepairReferencesToDuplicateIds(state, idRepairs);
  afmRepairInventedFieldDefaults(state);
  (state.activities || []).forEach(a => {
    if(a && a.unit === 'Rs') { a.isMoney = true; a.unit = 'money'; }
  });
  afmNormalizeReferences(state);
  afmNormalizePartnerFieldAssignments(state);
  afmRepairLinkedCycleIds(state, idRepairs);
  afmNormalizePartnerShares(state);
  migrations.fieldCropIdsV1 = true;
  migrations.inventedFieldDefaultsV1 = true;
  return true;
}

async function afmSavePreIdentityMigrationCopy(state) {
  const copy = {at:new Date().toISOString(), state:afmCloneState(state)};
  try { await afmDbSet('pre-field-crop-id-v1', copy); return true; } catch(_) { typeof afmLogHandled === 'function' && afmLogHandled('app:afmSavePreIdentityMigrationCopy', _); }
  try { localStorage.setItem('afm_pre_field_crop_id_v1', JSON.stringify(copy)); return true; } catch(_) { typeof afmLogHandled === 'function' && afmLogHandled('app:afmSavePreIdentityMigrationCopy', _); }
  return false;
}

async function afmSavePreCanonicalRepairCopy(state) {
  const copy = {at:new Date().toISOString(), state:afmCloneState(state)};
  try { await afmDbSet('pre-canonical-repair-latest', copy); return true; } catch(_) { typeof afmLogHandled === 'function' && afmLogHandled('app:afmSavePreCanonicalRepairCopy', _); }
  try { localStorage.setItem('afm_pre_canonical_repair_v1', JSON.stringify(copy)); return true; } catch(_) { typeof afmLogHandled === 'function' && afmLogHandled('app:afmSavePreCanonicalRepairCopy', _); }
  return false;
}

function readLegacyState() {
  try {
    const r = localStorage.getItem(AFM_STORAGE_KEY);
    if(r) return normalizeStateShape(JSON.parse(r));
  } catch(e) {
    _afmStorageProblem = 'Old browser storage is corrupted. I kept it untouched and loaded a clean default state; restore a JSON backup if needed.';
  }
  return null;
}

function openAfmDb() {
  if(!('indexedDB' in window)) return Promise.reject(new Error('IndexedDB is not available'));
  if(_afmDbPromise) return _afmDbPromise;
  _afmDbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(AFM_DB_NAME, AFM_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if(!db.objectStoreNames.contains(AFM_STATE_STORE)) db.createObjectStore(AFM_STATE_STORE, { keyPath:'id' });
      if(!db.objectStoreNames.contains(AFM_ATTACHMENT_STORE)) db.createObjectStore(AFM_ATTACHMENT_STORE, { keyPath:'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
  return _afmDbPromise;
}

function afmDbGet(id) {
  return openAfmDb().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(AFM_STATE_STORE, 'readonly');
    const req = tx.objectStore(AFM_STATE_STORE).get(id);
    req.onsuccess = () => resolve(req.result ? req.result.value : null);
    req.onerror = () => reject(req.error || new Error('IndexedDB read failed'));
  }));
}

function afmDbSet(id, value) {
  return openAfmDb().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(AFM_STATE_STORE, 'readwrite');
    tx.objectStore(AFM_STATE_STORE).put({ id, value, updatedAt:new Date().toISOString() });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB write failed'));
  }));
}

function afmAttachmentKey(activityId, attachmentId) {
  return `activity:${String(activityId||'missing')}:${String(attachmentId||uid())}`;
}

function afmAttachmentDbGet(key) {
  return openAfmDb().then(db => new Promise((resolve, reject) => {
    if(!db.objectStoreNames.contains(AFM_ATTACHMENT_STORE)) return resolve(null);
    const tx=db.transaction(AFM_ATTACHMENT_STORE,'readonly');
    const req=tx.objectStore(AFM_ATTACHMENT_STORE).get(String(key||''));
    req.onsuccess=()=>resolve(req.result||null);
    req.onerror=()=>reject(req.error||new Error('Photo read failed'));
  }));
}

async function afmSeparateInlineAttachments(state) {
  const target=state||S, pending=[];
  (target.activities||[]).forEach(activity=>{
    (activity?.attachments||[]).forEach((attachment,index)=>{
      if(typeof attachment?.dataUrl!=='string'||!/^data:image\//i.test(attachment.dataUrl)) return;
      const key=String(attachment.storeKey||afmAttachmentKey(activity.id,attachment.id));
      const {dataUrl,...metadata}=attachment;
      pending.push({activity,index,key,metadata,record:{key,activityId:String(activity.id||''),attachmentId:String(attachment.id||''),dataUrl,...metadata,updatedAt:new Date().toISOString()}});
    });
  });
  if(!pending.length) return false;
  const db=await openAfmDb();
  await new Promise((resolve,reject)=>{
    const tx=db.transaction(AFM_ATTACHMENT_STORE,'readwrite');
    const store=tx.objectStore(AFM_ATTACHMENT_STORE);
    pending.forEach(item=>store.put(item.record));
    tx.oncomplete=resolve;
    tx.onerror=()=>reject(tx.error||new Error('Photo save failed'));
    tx.onabort=()=>reject(tx.error||new Error('Photo save was cancelled'));
  });
  pending.forEach(({activity,index,key,metadata})=>{
    if(!Array.isArray(activity.attachments)||!activity.attachments[index]) return;
    activity.attachments[index]={...metadata,storeKey:key};
  });
  return true;
}

async function afmPruneStoredAttachments() {
  const db=await openAfmDb();
  if(!db.objectStoreNames.contains(AFM_ATTACHMENT_STORE)) return;
  const keep=new Set((S.activities||[]).flatMap(activity=>(activity.attachments||[]).map(attachment=>attachment.storeKey).filter(Boolean).map(String)));
  await new Promise((resolve,reject)=>{
    const tx=db.transaction(AFM_ATTACHMENT_STORE,'readwrite'),store=tx.objectStore(AFM_ATTACHMENT_STORE),req=store.openCursor();
    req.onsuccess=()=>{
      const cursor=req.result;
      if(!cursor) return;
      const key=String(cursor.key||'');
      if(key.startsWith('activity:')&&!keep.has(key)) cursor.delete();
      cursor.continue();
    };
    req.onerror=()=>reject(req.error||new Error('Photo cleanup failed'));
    tx.oncomplete=resolve;
    tx.onerror=()=>reject(tx.error||new Error('Photo cleanup failed'));
  });
}

async function afmAttachmentDataUrl(attachment) {
  if(attachment?.dataUrl) return attachment.dataUrl;
  if(!attachment?.storeKey) return '';
  const record=await afmAttachmentDbGet(attachment.storeKey);
  return String(record?.dataUrl||'');
}

async function afmStateWithInlineAttachments(state=S) {
  const copy=JSON.parse(JSON.stringify(state||{}));
  for(const activity of copy.activities||[]) for(const attachment of activity.attachments||[]) {
    if(!attachment.dataUrl&&attachment.storeKey) {
      attachment.dataUrl=await afmAttachmentDataUrl(attachment);
      if(!attachment.dataUrl) throw new Error(`Could not load the saved photo "${attachment.name||'attachment'}". The backup was stopped to protect its evidence.`);
    }
    delete attachment.storeKey;
  }
  return copy;
}

function afmHydrateAttachmentImages(root=document) {
  const images=[];
  if(root instanceof Element&&root.matches('img[data-attachment-key]')) images.push(root);
  root?.querySelectorAll?.('img[data-attachment-key]').forEach(image=>images.push(image));
  images.forEach(image=>{
    if(image.dataset.attachmentLoading==='1'||image.dataset.attachmentReady==='1') return;
    image.dataset.attachmentLoading='1';
    afmAttachmentDbGet(image.dataset.attachmentKey).then(record=>{
      if(record?.dataUrl&&image.isConnected) { image.src=record.dataUrl; image.dataset.attachmentReady='1'; }
      else if(image.isConnected) image.dataset.attachmentMissing='1';
    }).catch(()=>{if(image.isConnected)image.dataset.attachmentMissing='1';}).finally(()=>{delete image.dataset.attachmentLoading;});
  });
}

function loadState() {
  return readLegacyState() || defaultState();
}
let S = loadState();
const AFM_MIRROR_MAX_CHARS = 3500000; // stay well under the ~5MB localStorage quota
function _afmStamp(st) { return Date.parse(st && st.dataMeta && st.dataMeta.lastSavedAt) || 0; }

async function initStateStorage() {
  try {
    const dbState = await afmDbGet(AFM_STATE_ID);
    if(dbState) {
      S = normalizeStateShape(dbState);
      // The localStorage mirror is written on every save. If it is NEWER than the database, a save reached
      // the mirror but not IndexedDB (database was unavailable or the write failed) - adopt it, but keep the old copy.
      const mirror = readLegacyState();
      if(mirror && _afmStamp(mirror) > _afmStamp(S)) {
        try { await afmDbSet('recovery-before-mirror-adopt', S); } catch(_) { typeof afmLogHandled === 'function' && afmLogHandled('app:initStateStorage', _); }
        S = mirror;
        await afmDbSet(AFM_STATE_ID, S);
        _afmStorageProblem = 'Recovered newer entries that were saved while the database was unavailable.';
      }
    } else {
      const legacy = readLegacyState();
      S = normalizeStateShape(legacy || S || defaultState());
      if(legacy) {
        try { localStorage.setItem('afm2_migrated_to_indexeddb', new Date().toISOString()); } catch(_) { typeof afmLogHandled === 'function' && afmLogHandled('app:initStateStorage', _); }
      }
    }
    const beforeCanonicalization = afmCloneState(S);
    if(!S.dataMeta?.migrations?.fieldCropIdsV1) {
      const snapshotSaved = await afmSavePreIdentityMigrationCopy(S);
      if(!snapshotSaved && (S.fields?.length || S.activities?.length)) {
        _afmStorageProblem = 'The ID migration could not make an automatic recovery copy; export a backup before continuing.';
      }
    }
    const identityChanged = afmApplyIdentityMigration(S);
    const beforeCanonicalize = JSON.stringify(S);
    S = afmPrepareFarmState(S);
    if(typeof afmNormalizeSupportedCrops === 'function') afmNormalizeSupportedCrops(S);
    const canonicalChanged = JSON.stringify(S) !== beforeCanonicalize;
    const attachmentsChanged = await afmSeparateInlineAttachments(S);
    _afmStorageReady = true;
    if(canonicalChanged && !identityChanged && !await afmSavePreCanonicalRepairCopy(beforeCanonicalization)) {
      _afmStorageProblem = 'A data consistency repair was needed but its recovery copy could not be saved.';
    }
    // Use the same commit path as normal edits. This persists repairs even when a database
    // already carries an old migration marker, and keeps the mirror from reviving old IDs.
    if(identityChanged || canonicalChanged || attachmentsChanged || !dbState) {
      save();
      await _afmFlushPendingSave();
    }
  } catch(e) {
    _afmStorageReady = false;
    _afmStorageProblem = 'IndexedDB storage is unavailable, so this session is using the smaller legacy fallback.';
    S = normalizeStateShape(S || readLegacyState() || defaultState());
  }
  updateStorageStatusUI();
  if(_afmStorageProblem) setTimeout(() => toast('Warning: '+_afmStorageProblem), 400);
}

let _afmWriteQueue = Promise.resolve();
function _afmWriteNow() {
  const commit = async () => {
    try {
      if(_afmStorageReady) {
        await afmSeparateInlineAttachments(S);
        await afmDbSet(AFM_STATE_ID, S);
        // Write-through mirror: keeps the fallback copy current (never stale) while the state fits in localStorage.
        try {
          const json = JSON.stringify(S);
          if(json.length <= AFM_MIRROR_MAX_CHARS) localStorage.setItem(AFM_STORAGE_KEY, json);
          else localStorage.removeItem(AFM_STORAGE_KEY); // too big to mirror: remove rather than leave a stale copy
        } catch(_) { try { localStorage.removeItem(AFM_STORAGE_KEY); } catch(__) { /* non-critical: ignored */ } }
        await afmPruneStoredAttachments();
      } else {
        localStorage.setItem(AFM_STORAGE_KEY, JSON.stringify(S));
      }
      updateStorageStatusUI();
    } catch(e) {
      try {
        localStorage.setItem(AFM_STORAGE_KEY, JSON.stringify(S));
      } catch(_) {
        if(e.name==='QuotaExceededError'||e.name==='NS_ERROR_DOM_QUOTA_REACHED') {
          toast('Storage full - data not saved. Export your data to avoid loss.');
        } else {
          toast('Save failed: '+e.message);
        }
      }
    }
  };
  const write = _afmWriteQueue.then(commit, commit);
  _afmWriteQueue = write.catch(() => {});
  return write;
}

let _afmSavePending = false;
function save() {
  S = afmPrepareFarmState(S);
  S.dataMeta.lastSavedAt = new Date().toISOString();
  if(typeof _cycleMatchCache !== 'undefined') _cycleMatchCache.clear();
  _afmSavePending = true;
  clearTimeout(_afmSaveTimer);
  _afmSaveTimer = setTimeout(() => { _afmSavePending = false; _afmWriteNow(); }, 120);
  if(typeof AFM_CLOUD !== 'undefined' && typeof AFM_CLOUD.scheduleSync==='function') {
    AFM_CLOUD.scheduleSync(); // the upload itself inlines photos when it runs, so it always sends the latest state
  }
}

// Flush a pending debounced save the moment the app is hidden or closed, so the last entry is never lost
function _afmFlushPendingSave() {
  if(_afmSavePending) {
    clearTimeout(_afmSaveTimer);
    _afmSavePending = false;
    return _afmWriteNow();
  }
  // The debounce timer clears its flag before the async IndexedDB write finishes.
  // Flush callers (backup, page hide, and tests) must still await that in-flight commit.
  return _afmWriteQueue;
}
document.addEventListener('visibilitychange', () => { if(document.visibilityState === 'hidden') _afmFlushPendingSave(); });
window.addEventListener('pagehide', _afmFlushPendingSave);

function setLastBackupDate(iso) {
  S = normalizeStateShape(S);
  S.dataMeta.lastBackupAt = iso;
  try { localStorage.setItem('afm_last_backup_at', iso); } catch(_) { typeof afmLogHandled === 'function' && afmLogHandled('app:setLastBackupDate', _); }
  updateStorageStatusUI();
  save();
}

function getLastBackupDate() {
  if(S?.dataMeta?.lastBackupAt) return S.dataMeta.lastBackupAt;
  try { return localStorage.getItem('afm_last_backup_at') || ''; } catch(_) { return ''; }
}

function backupAgeLabel(iso) {
  if(!iso) return 'No backup recorded yet';
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  if(!Number.isFinite(days) || days < 0) return 'Backup date unknown';
  if(days === 0) return 'Backed up today';
  if(days === 1) return 'Last backup: yesterday';
  return 'Last backup: '+days+' days ago';
}

function updateStorageStatusUI() {
  const storageEl = document.getElementById('storage-engine-status');
  if(storageEl) storageEl.textContent = _afmStorageReady ? 'IndexedDB local database active' : 'Legacy storage fallback';
  const backupEl = document.getElementById('last-backup-status');
  if(backupEl) backupEl.textContent = backupAgeLabel(getLastBackupDate());
  if(typeof renderBackupSettings === 'function' && S && S.dataMeta) renderBackupSettings();
  updateNetworkStatusUI();
}

function updateNetworkStatusUI() {
  const online = navigator.onLine !== false;
  const el = document.getElementById('net-status');
  if(el) {
    el.textContent = online ? 'Online' : 'Offline';
    el.classList.toggle('offline', !online);
  }
  document.body?.classList.toggle('is-offline', !online);
}

function applyNumberInputGuards(root) {
  (root || document).querySelectorAll('input[type="number"]').forEach(input => {
    if(!input.hasAttribute('min')) input.setAttribute('min', '0');
  });
}

function cloneForAudit(value) {
  try { return JSON.parse(JSON.stringify(value || null)); } catch(_) { return null; }
}

function recordAuditTrail(entity, recordId, action, before, after) {
  if(!S.auditTrail) S.auditTrail = [];
  S.auditTrail.unshift({
    id: uid(),
    entity,
    recordId,
    action,
    at: new Date().toISOString(),
    before: cloneForAudit(before),
    after: cloneForAudit(after)
  });
  if(S.auditTrail.length > 1500) S.auditTrail.length = 1500;
}

// ================================================================
// EXPORT / IMPORT
// ================================================================
async function buildBackupBlob() {
  // Include GeoMeasure saved plots so the backup is truly complete
  let geoMeasureSaved = [];
  try {
    const gmpRaw = localStorage.getItem('gmp_v4');
    if(gmpRaw) geoMeasureSaved = JSON.parse(gmpRaw);
  } catch(_) { typeof afmLogHandled === 'function' && afmLogHandled('app:buildBackupBlob', _); }
  let cropTracker = null, settingsCopy = null;
  try { const r = localStorage.getItem('afm_crop_tracker_v1'); if(r) cropTracker = JSON.parse(r); } catch(_) { typeof afmLogHandled === 'function' && afmLogHandled('app:buildBackupBlob', _); }
  try {
    const r = localStorage.getItem('afm_settings');
    if(r) { settingsCopy = JSON.parse(r); delete settingsCopy.aiApiKey; delete settingsCopy.anthropicKey; }
  } catch(_) { typeof afmLogHandled === 'function' && afmLogHandled('app:buildBackupBlob', _); }
  const backupIso = new Date().toISOString();
  const exportState=await afmStateWithInlineAttachments(S);
  if(typeof AFM_CLOUD !== 'undefined' && !AFM_CLOUD.canViewPrivateFinance()) {
    ['bankAccounts','bankTransactions','bankReconciliations','khataParties','khataEntries','personalExpenses','personalExpenseCategories'].forEach(key => { delete exportState[key]; });
  }
  const backup = Object.assign({}, exportState, {
    _geoMeasureSaved: geoMeasureSaved,
    _cropTracker: cropTracker,
    _settings: settingsCopy,
    _backupVersion: 5,
    _backupDate: backupIso,
    _appVersion: 'Villicus v2',
    _storageEngine: _afmStorageReady ? 'IndexedDB' : 'Legacy fallback',
  });
  return {blob: new Blob([JSON.stringify(backup, null, 2)], {type: 'application/json'}), backupIso, geoCount: geoMeasureSaved.length};
}

// Save the file AND open the share sheet (WhatsApp, Drive, email...). A backup only counts once the file was really written.
async function exportData() {
  try {
    const {blob, backupIso, geoCount} = await buildBackupBlob();
    const ok = await saveFileToDevice(blob, `afm-backup-${todayStr()}.json`, '✅ Backup saved - farm data + ' + geoCount + ' GeoMeasure plot' + (geoCount!==1?'s':''));
    if(ok) { setLastBackupDate(backupIso); S.dataMeta.backupSnoozeUntil = ''; save(); renderBackupBanner(); renderBackupSettings(); }
    return ok;
  } catch(e) {
    toast('⚠️ Export failed: ' + e.message);
    return false;
  }
}

// ---------- Backup reminders + automatic copy on the phone ----------
function backupReminderDays() {
  const v = S?.dataMeta?.backupReminderDays;
  return Number.isFinite(Number(v)) && v !== undefined && v !== null && v !== '' ? Number(v) : 7;
}
function autoBackupEnabled() { return S?.dataMeta?.autoBackup !== false; }
function isNativeApp() { const c = window.Capacitor; return !!(c && c.isNativePlatform && c.isNativePlatform()); }

function daysSinceBackup() {
  const iso = getLastBackupDate();
  if(!iso) return Infinity;
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  return Number.isFinite(d) ? Math.max(0, d) : Infinity;
}

function backupIsDue() {
  const days = backupReminderDays();
  if(!days) return false;
  const snooze = S?.dataMeta?.backupSnoozeUntil;
  if(snooze && new Date(snooze) > new Date()) return false;
  return daysSinceBackup() >= days;
}

function snoozeBackupReminder() {
  const t = new Date(); t.setDate(t.getDate() + 1);
  S.dataMeta.backupSnoozeUntil = t.toISOString();
  save(); renderBackupBanner();
}

function renderBackupBanner() {
  const el = document.getElementById('dash-backup-banner'); if(!el) return;
  if(!backupIsDue()) { el.innerHTML = ''; return; }
  const d = daysSinceBackup();
  const stale = d === Infinity || d >= backupReminderDays() * 2;
  const auto = S?.dataMeta?.lastAutoBackupAt ? `<div style="font-size:12px;margin-top:3px;opacity:.85">An automatic copy is on this phone, but it is lost if the phone is.</div>` : '';
  el.innerHTML = `<div style="background:${stale ? 'var(--rl)' : 'var(--al)'};border:1px solid ${stale ? '#f5c6cb' : '#fde68a'};border-radius:12px;padding:11px 14px;margin:8px 0">
    <div style="font-size:13px;font-weight:700;color:${stale ? 'var(--rd)' : '#856404'}">💾 Back up your farm data</div>
    <div style="font-size:12px;color:var(--g7);margin-top:2px">${esc(d === Infinity ? 'No backup has been shared yet.' : backupAgeLabel(getLastBackupDate()) + '.')} Send a copy to WhatsApp or Google Drive.</div>${auto}
    <div style="display:flex;gap:8px;margin-top:8px"><button class="btn-p" style="padding:8px 14px;font-size:13px;margin:0" onclick="exportData()">📤 Share backup now</button><button class="btn-s" style="padding:8px 14px;font-size:13px;margin:0" onclick="snoozeBackupReminder()">Later</button></div>
  </div>`;
}

function setBackupReminderDays(v) { S.dataMeta.backupReminderDays = parseInt(v, 10) || 0; save(); renderBackupBanner(); }
function setAutoBackup(on) { S.dataMeta.autoBackup = !!on; save(); renderBackupSettings(); if(on) autoBackupIfDue(true); }

function renderBackupSettings() {
  const sel = document.getElementById('bk-days'); if(sel) sel.value = String(backupReminderDays());
  const chk = document.getElementById('bk-auto'); if(chk) { chk.checked = autoBackupEnabled(); chk.disabled = !isNativeApp(); }
  const st = document.getElementById('bk-auto-status');
  if(st) {
    const m = S?.dataMeta || {};
    st.textContent = !isNativeApp() ? 'Automatic phone copies work in the installed Android app only.'
      : m.autoBackupError ? 'Last automatic copy failed: ' + m.autoBackupError
      : m.lastAutoBackupAt ? 'Last automatic copy: ' + new Date(m.lastAutoBackupAt).toLocaleString() + ' (' + (m.autoBackupWhere || 'Documents/AdilFarm') + ')'
      : 'No automatic copy yet. The first one is made the next time the app opens.';
  }
}

// Writes Documents/AdilFarm/AFM_AutoBackup_1.json or _2.json (alternating, so only the last two stay)
function autoBackupIfDue(force) {
  if(_afmAutoBackupPromise) {
    const pending = _afmAutoBackupPromise;
    // A forced settings/manual run must still happen after an in-flight non-forced visibility check.
    if(force && !_afmAutoBackupForced) return pending.then(() => autoBackupIfDue(true), () => autoBackupIfDue(true));
    return pending;
  }
  _afmAutoBackupForced = !!force;
  const run = (async () => {
   try {
    if(!isNativeApp() || !autoBackupEnabled()) return false;
    const FS = window.Capacitor.Plugins && window.Capacitor.Plugins.Filesystem;
    if(!FS) return false;
    const last = S.dataMeta.lastAutoBackupAt ? new Date(S.dataMeta.lastAutoBackupAt).getTime() : 0;
    const everyMs = Math.max(1, Math.min(7, backupReminderDays() || 7)) * 86400000;
    if(!force && Date.now() - last < everyMs) return false;
    const {blob, backupIso} = await buildBackupBlob();
    const data = await blobToBase64(blob);
    const slot = (S.dataMeta.autoBackupSlot === 1) ? 2 : 1;
    // Preferred: public Documents/AdilFarm (visible in the Files app). Android 10 without legacy storage
    // access can refuse that, so fall back to the app's own storage rather than failing silently.
    let where = 'Documents/AdilFarm';
    try {
      await FS.writeFile({path: `AdilFarm/AFM_AutoBackup_${slot}.json`, data, directory: 'DOCUMENTS', recursive: true});
    } catch(docErr) {
      await FS.writeFile({path: `AFM_AutoBackup_${slot}.json`, data, directory: 'EXTERNAL', recursive: true});
      where = 'app storage - Android/data (removed if the app is uninstalled; use Backup > Export for a safe copy)';
    }
    S.dataMeta.autoBackupWhere = where;
    S.dataMeta.autoBackupSlot = slot;
    S.dataMeta.lastAutoBackupAt = backupIso;
    S.dataMeta.autoBackupError = '';
    save(); renderBackupSettings();
    return true;
   } catch(e) {
    S.dataMeta.autoBackupError = (e && e.message) || String(e);
    save(); renderBackupSettings();
    return false;
   }
  })();
  const tracked = run.finally(() => { if(_afmAutoBackupPromise === tracked) { _afmAutoBackupPromise = null; _afmAutoBackupForced = false; } });
  _afmAutoBackupPromise = tracked;
  return tracked;
}
document.addEventListener('visibilitychange', () => { if(document.visibilityState === 'visible') { try { renderBackupBanner(); autoBackupIfDue(); } catch(_) { typeof afmLogHandled === 'function' && afmLogHandled('app:autoBackupIfDue', _); } } });

// Structural check so a damaged or foreign file cannot replace good data.
function afmValidateBackup(parsed) {
  if(!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return 'File is not a farm backup.';
  if(!Array.isArray(parsed.fields)) return 'Not an AFM backup (no fields list).';
  for(const k of AFM_ARRAY_KEYS) {
    if(parsed[k] === undefined) continue;
    if(!Array.isArray(parsed[k])) return `Backup is damaged: "${k}" should be a list.`;
    const bad = parsed[k].findIndex(r => r === null || typeof r !== 'object' || Array.isArray(r));
    if(bad !== -1) return `Backup is damaged: "${k}" has an invalid record at position ${bad + 1}.`;
  }
  if(typeof parsed._backupVersion === 'number' && parsed._backupVersion > 5) return 'This backup comes from a newer version of the app. Update the app first.';
  return '';
}

// Keeps the data that is about to be replaced, so a wrong import can be undone.
async function afmSnapshotBeforeImport() {
  const snap = await afmStateWithInlineAttachments(S);
  try { await afmDbSet('pre-import-snapshot', { at: new Date().toISOString(), state: snap }); return true; } catch(_) { typeof afmLogHandled === 'function' && afmLogHandled('app:afmSnapshotBeforeImport', _); }
  try { localStorage.setItem('afm_pre_import', JSON.stringify({ at: new Date().toISOString(), state: snap })); return true; } catch(_) { typeof afmLogHandled === 'function' && afmLogHandled('app:afmSnapshotBeforeImport', _); }
  return false;
}
async function afmRestorePreImportSnapshot() {
  let rec = null;
  try { rec = await afmDbGet('pre-import-snapshot'); } catch(_) { typeof afmLogHandled === 'function' && afmLogHandled('app:afmRestorePreImportSnapshot', _); }
  if(!rec) { try { rec = JSON.parse(localStorage.getItem('afm_pre_import') || 'null'); } catch(_) { typeof afmLogHandled === 'function' && afmLogHandled('app:afmRestorePreImportSnapshot', _); } }
  if(!rec || !rec.state) { toast('No pre-import copy found'); return; }
  if(!confirm('Restore the data you had before the last import ('+String(rec.at||'').split('T')[0]+')?\n\nThis replaces what is in the app now.')) return;
  S = normalizeStateShape(rec.state);
  save(); await _afmWriteNow();
  location.reload();
}

function importData() {
  const input = document.createElement('input');
  input.type  = 'file';
  input.accept = '.json,application/json';
  input.onchange = function(e) {
    const file = e.target.files[0];
    if(!file) return;
    const reader = new FileReader();
    reader.onload = async function(ev) {
      try {
        const parsed = JSON.parse(ev.target.result);
        const problem = afmValidateBackup(parsed);
        if(problem) { toast('⚠️ ' + problem); return; }
        const geoCount = Array.isArray(parsed._geoMeasureSaved) ? parsed._geoMeasureSaved.length : 0;
        const confirm1 = confirm(
          'Import this backup?\n\n' +
          'Fields: ' + (parsed.fields||[]).length + '\n' +
          'Activities: ' + (parsed.activities||[]).length + '\n' +
          'Cycles: ' + (parsed.cycles||[]).length + '\n' +
          'GeoMeasure plots: ' + geoCount + '\n' +
          (parsed._backupDate ? 'Backup date: ' + parsed._backupDate.split('T')[0] + '\n' : '') +
          '\nThis will REPLACE all current data. Continue?'
        );
        if(!confirm1) return;
        const snapped = await afmSnapshotBeforeImport();
        if(!snapped && !confirm('Could not keep a safety copy of your current data. Import anyway?')) return;

        // Restore GeoMeasure saved plots (gmp_v4) if present in backup
        if(Array.isArray(parsed._geoMeasureSaved) && parsed._geoMeasureSaved.length > 0) {
          try { localStorage.setItem('gmp_v4', JSON.stringify(parsed._geoMeasureSaved)); } catch(_) { typeof afmLogHandled === 'function' && afmLogHandled('app:importData', _); }
        }

        // Strip backup-only metadata keys before loading into S
        const { _geoMeasureSaved, _cropTracker, _settings, _backupVersion, _backupDate, _appVersion, _storageEngine, ...farmData } = parsed;
        // Crop tracker + settings live outside the main store; restore them too.
        let needsReload = false;
        if(_cropTracker && typeof _cropTracker === 'object') { try { localStorage.setItem('afm_crop_tracker_v1', JSON.stringify(_cropTracker)); needsReload = true; } catch(_) { typeof afmLogHandled === 'function' && afmLogHandled('app:importData', _); } }
        if(_settings && typeof _settings === 'object') {
          try {
            const restoredSettings = Object.assign({}, _settings);
            delete restoredSettings.aiApiKey;
            delete restoredSettings.anthropicKey;
            localStorage.setItem('afm_settings', JSON.stringify(restoredSettings));
            needsReload = true;
          } catch(_) { typeof afmLogHandled === 'function' && afmLogHandled('app:importData', _); }
        }

        // Merge with defaultState to ensure ALL keys exist (handles old backups missing newer keys)
        const defaults = defaultState();
        S = normalizeStateShape(Object.assign({}, defaults, farmData));

        // Ensure all array-type keys exist (belt-and-suspenders for very old backups)
        const arrayKeys = ['activities','cycles','fields','partners','crops','fertPlans','irrPlans',
          'pestPlans','cropSeasonPlans','loans','repayments','receivables','receivablePayments','settlements','notes',
          'reminders','tasks','inventory','tubewells','tubewellLogs','harvestLogs','harvestDist',
          'harvestSacLogs','cottonPickings','cottonPickerPayments','harvestSales','harvestLots','grainEntries',
          'wxActionLog','cycleCostLog','cropCalendarEvents','fieldObservations','auditTrail','khataParties','khataEntries'];
        arrayKeys.forEach(k => { if(!Array.isArray(S[k])) S[k] = []; });
        if(typeof S.mandiOverrides !== 'object' || Array.isArray(S.mandiOverrides)) S.mandiOverrides = {};
        if(typeof S.mandiOverridesByProfile !== 'object' || Array.isArray(S.mandiOverridesByProfile)) S.mandiOverridesByProfile = {};
        if(!S.harvestSacSeq || typeof S.harvestSacSeq !== 'object') S.harvestSacSeq = {prefixA:'ABCD', prefixB:'ABCD', nextNo:1};

        // Re-run migration so old backup data is normalized into current schema
        S.singleEntryLedgerV1 = false; // allow migration to re-check for un-migrated entries
        migrateAuxiliaryLogsToLedger();
        await runAfmMigrations();

        // Normalize crop names to canonical list
        if(typeof afmInstallCropDefaults === 'function') afmInstallCropDefaults();
        if(typeof afmNormalizeSupportedCrops === 'function') afmNormalizeSupportedCrops();

        save();
        // Re-render whichever page is active
        const activePage = document.querySelector('.page.active');
        if(activePage) {
          const pid = activePage.id.replace('page-','');
          showPage(pid);
        } else {
          showPage('dash');
        }
        toast('✅ Imported — ' + (parsed.fields||[]).length + ' fields, ' + geoCount + ' GeoMeasure plots');
        if(needsReload) { await _afmWriteNow(); setTimeout(() => location.reload(), 900); }
      } catch(err) {
        toast('⚠️ Import failed: ' + err.message);
      }
    };
    reader.readAsText(file);
  };
  document.body.appendChild(input);
  input.click();
  document.body.removeChild(input);
}

function resetToDefault() {
  if(!confirm('Reset ALL data to factory defaults?\n\nThis cannot be undone. Export first if you want a backup.')) return;
  S = defaultState();
  afmInstallCropDefaults();
  afmNormalizeSupportedCrops();
  save();
  showPage('dash');
  renderCycles();
  toast('🔄 Reset to default data');
}

function afmCollectIntegrityIssues(state) {
  state = state || S;
  const problems = [];
  const fields = new Set((state.fields||[]).map(f => String(f.id)));
  const crops = new Set((state.crops||[]).map(c => String(c.id)));
  const cycles = new Set((state.cycles||[]).map(c => String(c.id)));
  const partners = new Set((state.partners||[]).map(p => String(p.id)));
  const checkNames = (rows, label) => {
    const seen = new Set();
    (rows||[]).forEach(r => {
      const key = afmRefKey(r.name);
      if(key && seen.has(key)) problems.push(`${label}: duplicate name "${r.name}"`);
      if(key) seen.add(key);
    });
  };
  checkNames(state.fields, 'Field');
  checkNames(state.crops, 'Crop');
  const visited = new Set();
  const checkRecordLinks = (record, key) => {
    if(!record || typeof record !== 'object' || visited.has(record)) return;
    visited.add(record);
    const fieldLabels = Array.isArray(record.fields) ? record.fields : [];
    const fieldIds = Array.isArray(record.fieldIds) ? record.fieldIds : [];
    if(fieldLabels.length && fieldIds.length !== fieldLabels.length) problems.push(`${key} ${record.id||''}: field labels are not linked to field IDs`);
    fieldIds.forEach(id => { if(!fields.has(String(id))) problems.push(`${key} ${record.id||''}: missing field ID "${id}"`); });
    if(record.fieldId && !fields.has(String(record.fieldId))) problems.push(`${key} ${record.id||''}: missing field ID "${record.fieldId}"`);
    if(record.crop && !record.cropId) problems.push(`${key} ${record.id||''}: crop is not linked to a crop ID`);
    if(record.cropId && !crops.has(String(record.cropId))) problems.push(`${key} ${record.id||''}: missing crop ID "${record.cropId}"`);
    if(record.cycleId && record.cycleId !== 'all' && !cycles.has(String(record.cycleId))) problems.push(`${key} ${record.id||''}: linked cycle not found`);
    const ownerSeedContribution = key === 'grainEntries' && record.kind === 'seed' && String(record.partnerId || '') === 'owner';
    if(record.partnerId && !ownerSeedContribution && !partners.has(String(record.partnerId))) problems.push(`${key} ${record.id||''}: linked partner not found`);
    if(record.paidByPartnerId && !partners.has(String(record.paidByPartnerId))) problems.push(`${key} ${record.id||''}: payer partner not found`);
    (Array.isArray(record.partnerIds) ? record.partnerIds : []).forEach(id => { if(!partners.has(String(id))) problems.push(`${key} ${record.id||''}: linked partner not found "${id}"`); });
    (Array.isArray(record.partnerShares) ? record.partnerShares : []).forEach(x => { if(x?.partnerId && !partners.has(String(x.partnerId))) problems.push(`${key} ${record.id||''}: share partner not found "${x.partnerId}"`); });
    (Array.isArray(record.assignedFields) ? record.assignedFields : []).forEach(id => { if(!fields.has(String(id))) problems.push(`Partner ${record.id||''}: assigned field not found "${id}"`); });
    Object.values(record).forEach(value => {
      if(Array.isArray(value)) value.forEach(item => { if(item && typeof item === 'object') checkRecordLinks(item, key); });
      else if(value && typeof value === 'object') checkRecordLinks(value, key);
    });
  };
  (AFM_ARRAY_KEYS||[]).forEach(key => {
    const ids = new Set();
    (state[key]||[]).forEach(r => {
      if(!r || typeof r !== 'object') return;
      if(!r.id) problems.push(`${key}: record has no ID`);
      else if(ids.has(String(r.id))) problems.push(`${key}: duplicate ID "${r.id}"`);
      else ids.add(String(r.id));
      checkRecordLinks(r, key);
    });
  });
  (state.settlements||[]).forEach(s => {
    if(s.partnerId && !partners.has(String(s.partnerId))) problems.push(`Settlement ${s.id}: linked partner not found`);
    [s.harvestTransfer?.fromId,s.harvestTransfer?.toId].filter(id => id && id !== 'owner' && !partners.has(String(id)))
      .forEach(id => problems.push(`Settlement ${s.id}: harvest transfer party not found "${id}"`));
    if(s.reversalOf && !(state.settlements||[]).some(original => String(original.id) === String(s.reversalOf))) {
      problems.push(`Settlement ${s.id}: reversed settlement not found`);
    }
    if(s.partnerTransfer) {
      const {fromId,toId} = s.partnerTransfer;
      if(!fromId || !toId || String(fromId) === String(toId)) problems.push(`Settlement ${s.id}: invalid partner transfer parties`);
      [fromId,toId].filter(id => id && id !== 'owner' && !partners.has(String(id)))
        .forEach(id => problems.push(`Settlement ${s.id}: partner transfer party not found "${id}"`));
      if(!s.harvestTransfer && (!(Number(s.amount) > 0) || !Number.isFinite(Number(s.amount)))) problems.push(`Settlement ${s.id}: invalid partner transfer amount`);
      return;
    }
    if(s.reversalOf) return;
    let allocated = 0;
    (s.allocations||[]).forEach(a => {
      if(a.activityId && !(state.activities||[]).some(act => String(act.id) === String(a.activityId))) problems.push(`Settlement ${s.id}: allocated activity not found`);
      if(a.adjustmentId && !(state.partnerAdjustments||[]).some(adjustment => String(adjustment.id) === String(a.adjustmentId))) problems.push(`Settlement ${s.id}: allocated adjustment not found`);
      if(a.distributionId && !(state.harvestDist||[]).some(distribution => String(distribution.id) === String(a.distributionId))) problems.push(`Settlement ${s.id}: allocated yield distribution not found`);
      if(a.partnerId && !partners.has(String(a.partnerId))) problems.push(`Settlement ${s.id}: allocation partner not found`);
      if(!(Number(a.amount) > 0) || !Number.isFinite(Number(a.amount))) problems.push(`Settlement ${s.id}: invalid allocation amount`);
      allocated += Number(a.amount) || 0;
    });
    const balanceOffset = Number(s.balanceOffsetAmount) || 0;
    const unallocated = Number(s.unallocatedAmount) || 0;
    if(allocated + balanceOffset + unallocated - (Number(s.amount)||0) > 0.01) problems.push(`Settlement ${s.id}: allocations exceed payment amount`);
    if(Array.isArray(s.allocations) && Math.abs(allocated + balanceOffset + unallocated - (Number(s.amount)||0)) > 0.01) problems.push(`Settlement ${s.id}: allocation total does not match payment amount`);
  });
  (state.dataMeta?.migrationWarnings||[]).forEach(w => {
    if(w?.reason && !w.dismissedAt) problems.push(`Migration review${w.collection ? ` · ${w.collection}` : ''}${w.recordId ? ` ${w.recordId}` : w.settlementId ? ` ${w.settlementId}` : ''}: ${w.reason}`);
  });
  (state.harvestDist||[]).forEach(distribution => {
    const rows = [{label:'main yield', value:distribution.mainYield?.agreedPrice}, ...(distribution.byproducts||[]).map(item=>({label:item.name||'by-product',value:item.agreedPrice}))];
    rows.forEach(row => {
      if(Number(row.value) < 0) problems.push(`Yield distribution ${distribution.id}: ${row.label} rate is negative; enter a non-negative rate or clear it`);
    });
  });
  (state.activities||[]).forEach(a => {
    const why = afmBalanceUndeterminedReason(a);
    if(why) problems.push(`Activity ${a.id}: ${why}; it is left out of partner balances until the payers are re-entered`);
  });
  return [...new Set(problems)];
}

function runDataIntegrityCheck() {
  const problems = afmCollectIntegrityIssues(S);
  const issues = problems.filter(problem=>!problem.startsWith('Migration review'));
  const warnings = (S.dataMeta?.migrationWarnings || []).map((warning, index) => ({warning, index}))
    .filter(row => row.warning?.reason && !row.warning.dismissedAt);
  const title = issues.length ? 'Data Integrity Issues' : 'Data Integrity OK';
  document.getElementById('generic-modal-title').textContent = title;
  document.getElementById('generic-modal-body').innerHTML = issues.length
    ? `<div style="font-size:12px;color:var(--g4);line-height:1.6;margin-bottom:10px">${issues.length} issue(s) found.</div>` +
      issues.slice(0,80).map(p => `<div style="font-size:12px;padding:7px 0;border-bottom:1px solid var(--g1);color:var(--rd)">${esc(p)}</div>`).join('') +
      (warnings.length ? `<div class="settlement-detail-label">Migration review warnings (${warnings.length})</div>${warnings.map(({warning,index})=>`<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;font-size:12px;padding:7px 0;border-bottom:1px solid var(--g1);color:var(--g7)"><span>${esc(`${warning.collection ? warning.collection+' ' : ''}${warning.recordId || ''}: ${warning.reason}`)}</span><button class="btn-s" style="width:auto;margin:0;padding:4px 8px;flex-shrink:0" onclick="dismissMigrationWarning(${index})">Dismiss</button></div>`).join('')}` : '') +
      `${issues.length>80?`<div style="font-size:12px;color:var(--g4);margin-top:8px">Showing first 80 issues.</div>`:''}<button class="btn-s" onclick="closeGenericModal()">Close</button>`
    : `<div style="background:var(--gp);border:1px solid var(--gl);border-radius:10px;padding:12px;font-size:13px;color:var(--gm);line-height:1.6">All record IDs and field, crop, cycle, partner, and settlement links are valid.</div>${warnings.length ? `<div class="settlement-detail-label">Migration review warnings (${warnings.length})</div>${warnings.map(({warning,index})=>`<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;font-size:12px;padding:7px 0;border-bottom:1px solid var(--g1);color:var(--g7)"><span>${esc(`${warning.collection ? warning.collection+' ' : ''}${warning.recordId || ''}: ${warning.reason}`)}</span><button class="btn-s" style="width:auto;margin:0;padding:4px 8px;flex-shrink:0" onclick="dismissMigrationWarning(${index})">Dismiss</button></div>`).join('')}` : ''}<button class="btn-s" onclick="closeGenericModal()">Close</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function dismissMigrationWarning(index) {
  const warning = S.dataMeta?.migrationWarnings?.[index];
  if(!warning?.reason) return;
  warning.dismissedAt = new Date().toISOString();
  save();
  runDataIntegrityCheck();
}

// ================================================================
// LEDGER EXPORTS
// ================================================================

// --- Shared helper: build flat activity rows for current ledger filter ---
function _ledgerRows() {
  const acts = S.activities.filter(a => a.type !== 'Harvest').sort((a,b) => b.date.localeCompare(a.date));
  const filtered = (typeof ledgerFilter !== 'undefined' && ledgerFilter !== 'all')
    ? acts.filter(a => a.type.toLowerCase().includes(ledgerFilter))
    : acts;
  const partnerName = afmPartnerLabel();
  const currency = afmCurrencyLabel();
  return filtered.map(a => {
    const isYield = a.unit === 'Maund';
    const ownerAmt = shareAmount(a, 'owner');
    const partnerAmt = shareAmount(a, 'partner');
    return {
      Date: a.date,
      Type: a.type,
      Fields: (a.fields||[]).join(', '),
      Crop: a.crop || '',
      Amount: a.amount,
      Unit: afmActivityUnitLabel(a),
      [`Owner Share (${currency})`]: isYield ? '' : ownerAmt,
      [`${partnerName} Share (${currency})`]: isYield ? '' : partnerAmt,
      'Paid By': a.paidBy || '',
      Attachments: attachmentList(a).length,
      Note: a.note || '',
      Item: a.itemName || a.item || '',
      Quantity: a.qty ?? '',
      'Qty Unit': a.qty ? (a.itemUnit || '') : '',
    };
  });
}

function csvEscape(value) {
  const s = value === null || value === undefined ? '' : String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function exportLedgerCSV() {
  const rows = _ledgerRows();
  if(!rows.length) { toast('No ledger entries to export'); return; }
  const headers = Object.keys(rows[0]);
  const csv = [headers.join(',')]
    .concat(rows.map(row => headers.map(h => csvEscape(row[h])).join(',')))
    .join('\r\n');
  const blob = new Blob([csv], { type:'text/csv;charset=utf-8' });
  saveFileToDevice(blob, `afm-ledger-${todayStr()}.csv`);
}

function printLedger() {
  showPage('ledger');
  setTimeout(() => window.print(), 80);
}

function exportLedgerExcel() {
  if(typeof XLSX === 'undefined') { toast('⚠️ Excel library not loaded yet — try again'); return; }
  const rows = _ledgerRows();
  if(!rows.length) { toast('⚠️ No ledger entries to export'); return; }
  const ws = XLSX.utils.json_to_sheet(rows);
  // Column widths
  ws['!cols'] = [
    {wch:12},{wch:16},{wch:28},{wch:14},{wch:12},{wch:8},
    {wch:16},{wch:18},{wch:12},{wch:12},{wch:30},{wch:22},{wch:10},{wch:10}
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Ledger');
  // Summary sheet
  const fin = farmFinancialSummary();
  const partnerName = afmPartnerLabel();
  const currency = afmCurrencyLabel();
  const summaryRows = [
    {Item:'Season', Value: S.season||''},
    {Item:`Total Revenue (${currency})`, Value: fin.rev},
    {Item:`Shared Expenses (${currency})`, Value: fin.sharedExp},
    {Item:`Owner-only Labor (${currency})`, Value: fin.oLab},
    {Item:`${partnerName} Labor (${currency})`, Value: fin.pLab},
    {Item:`Owner Net Share (${currency})`, Value: fin.ownerNet},
    {Item:`${partnerName} Net Share (${currency})`, Value: fin.partnerNet},
    {Item:'Export Date', Value: new Date().toLocaleDateString('en-PK')},
  ];
  const ws2 = XLSX.utils.json_to_sheet(summaryRows);
  ws2['!cols'] = [{wch:28},{wch:20}];
  XLSX.utils.book_append_sheet(wb, ws2, 'Summary');
  if(typeof sgExcelSheets === 'function') sgExcelSheets(wb);
  const date = todayStr();
  const wbout = XLSX.write(wb, {bookType:'xlsx', type:'array'});
  const blob = new Blob([wbout], {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  saveFileToDevice(blob, `afm-ledger-${date}.xlsx`);
}

function exportLedgerPDF() {
  if(typeof window.jspdf === 'undefined') { toast('⚠️ PDF library not loaded yet — try again'); return; }
  const rows = _ledgerRows();
  if(!rows.length) { toast('⚠️ No ledger entries to export'); return; }
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation:'landscape', unit:'mm', format:'a4' });
  const partnerName = afmPartnerLabel();
  const currency = afmCurrencyLabel();
  const date = todayStr();
  // Header
  doc.setFillColor(26,58,26);
  doc.rect(0, 0, 297, 18, 'F');
  doc.setTextColor(255,255,255);
  doc.setFontSize(13); doc.setFont('helvetica','bold');
  doc.text((typeof FARM_SETTINGS!=='undefined'?FARM_SETTINGS.get('farmName'):'Villicus')+' — Farm Ledger', 10, 11);
  doc.setFontSize(9); doc.setFont('helvetica','normal');
  doc.text(`Season: ${S.season||''}   Exported: ${date}`, 200, 11);
  // Table headers
  const headers = ['Date','Type','Fields','Crop','Amount','Unit',`Owner ${currency}`,`${partnerName} ${currency}`,'Paid By','Note'];
  const colW    = [22, 22, 42, 22, 20, 12, 20, 22, 18, 0]; // 0 = remaining
  const remaining = 277 - colW.slice(0,-1).reduce((a,b)=>a+b,0);
  colW[colW.length-1] = remaining;
  let y = 24;
  doc.setFillColor(46,125,50);
  doc.rect(10, y-5, 277, 7, 'F');
  doc.setTextColor(255,255,255);
  doc.setFontSize(7.5); doc.setFont('helvetica','bold');
  let x = 10;
  headers.forEach((h,i) => { doc.text(h, x+1, y); x += colW[i]; });
  y += 5;
  doc.setFont('helvetica','normal');
  const rowColors = ['#ffffff','#f1f8e9'];
  rows.forEach((r,idx) => {
    if(y > 188) { doc.addPage(); y = 15; }
    const vals = [r.Date, r.Type, r.Fields, r.Crop,
      r.Amount ? String(Math.round(r.Amount)) : '',
      r.Unit,
      r[`Owner Share (${currency})`] !== '' ? String(r[`Owner Share (${currency})`]) : '',
      r[`${partnerName} Share (${currency})`] !== '' ? String(r[`${partnerName} Share (${currency})`]) : '',
      r['Paid By'], [[r.Item, r.Quantity !== '' ? `${r.Quantity} ${r['Qty Unit']}`.trim() : ''].filter(Boolean).join(' '), r.Note].filter(Boolean).join(' · ')];
    // Row bg
    if(idx%2===0) { doc.setFillColor(248,255,248); doc.rect(10, y-4.5, 277, 6.5, 'F'); }
    // Colour-code type
    const typeColors = {Sale:'#1b5e20',Harvest:'#33691e',Spray:'#880e4f',Fertilizer:'#1a237e',Irrigation:'#0d47a1'};
    x = 10;
    vals.forEach((v,i) => {
      if(i===1 && typeColors[v]) {
        doc.setTextColor(...hexToRGB(typeColors[v]));
      } else {
        doc.setTextColor(40,40,40);
      }
      doc.setFontSize(7);
      const cell = String(v||'').substring(0,i===2?28:i===9?52:18);
      doc.text(cell, x+1, y);
      x += colW[i];
    });
    y += 6.5;
  });
  // Footer totals
  y += 4;
  if(y > 188) { doc.addPage(); y = 15; }
  doc.setFillColor(200,230,201);
  doc.rect(10, y-4, 277, 8, 'F');
  doc.setTextColor(27,94,32); doc.setFontSize(8); doc.setFont('helvetica','bold');
  const fin = farmFinancialSummary();
  doc.text(`Revenue: ${currency} ${Math.round(fin.rev).toLocaleString()}   Shared Exp: ${currency} ${Math.round(fin.sharedExp).toLocaleString()}   Owner Net: ${currency} ${Math.round(fin.ownerNet).toLocaleString()}   ${partnerName} Net: ${currency} ${Math.round(fin.partnerNet).toLocaleString()}`, 12, y+1);
  if(typeof sgPdfSection === 'function') sgPdfSection(doc, y + 8, {x:10, w:277, bottom:188});
  saveFileToDevice(doc.output('blob'), `afm-ledger-${date}.pdf`);
}

async function exportLedgerJPEG() {
  if(typeof html2canvas === 'undefined') { toast('⚠️ Image library not loaded yet — try again'); return; }
  const el = document.getElementById('timeline-feed');
  if(!el) return;
  toast('📸 Capturing ledger…');
  try {
    const canvas = await html2canvas(el, { backgroundColor:'#f7fbf5', scale:2, useCORS:true, logging:false });
    const date = todayStr();
    canvas.toBlob(blob => {
      if(blob) saveFileToDevice(blob, `afm-ledger-${date}.jpg`);
      else toast('⚠️ JPEG export failed');
    }, 'image/jpeg', 0.92);
  } catch(e) { toast('⚠️ JPEG export failed: '+e.message); }
}

// ================================================================
// SETTLEMENT EXPORTS
// ================================================================

function _settlementRows() {
  const partnerName = afmPartnerLabel();
  const currency = afmCurrencyLabel();
  const rows = [];
  // Unsettled transactions
  (S.activities||[]).filter(a => a.paidBy && afmIsMoneyActivity(a) && a.amount>0).forEach(a => {
    const ownerAmt = shareAmount(a, 'owner');
    const partnerAmt = shareAmount(a, 'partner');
    const balanceCandidate = a.paidBy === 'owner' ? partnerAmt : ownerAmt;
    if(balanceCandidate <= 0) return;
    let balDir = '', balAmt = 0;
    if(a.type==='Sale') {
      if(a.paidBy==='owner') { balDir=`You owe ${partnerName}`; balAmt=partnerAmt; }
      else { balDir='Partner owes you'; balAmt=ownerAmt; }
    } else {
      if(a.paidBy==='owner') { balDir=`${partnerName} owes you`; balAmt=partnerAmt; }
      else { balDir=`You owe ${partnerName}`; balAmt=ownerAmt; }
    }
    rows.push({
      Date: a.date, Type: a.type, Fields:(a.fields||[]).join(', '),
      [`Total (${currency})`]: a.amount, 'Paid By': a.paidBy,
      'Owner Share': ownerAmt, [`${partnerName} Share`]: partnerAmt,
      'Balance Direction': balDir, 'Balance Amount': balAmt, Note: a.note||''
    });
  });
  return rows;
}

function _settlementPayRows() {
  return (S.settlements||[]).slice().reverse().map(s => {
    const partnerName = afmSettlementPartnerLabel(s);
    return {
      Date: s.date,
      From: s.partnerTransfer ? partnerName : s.from==='owner'?`You → ${partnerName}`:`${partnerName} → You`,
      Method: s.method || 'Cash / bank',
      Status: s.reversedBy ? 'Reversed' : s.reversalOf ? `Reversal of ${s.reversalOf}` : '',
      ['Amount ('+afmCurrencyLabel()+')']: s.harvestTransfer ? '' : s.amount,
      ['Transaction Allocations ('+afmCurrencyLabel()+')']: s.harvestTransfer ? '' : (s.allocations || []).reduce((n, a) => n + (Number(a.amount) || 0), 0),
      ['Balance Offset ('+afmCurrencyLabel()+')']: s.harvestTransfer ? '' : Number(s.balanceOffsetAmount) || 0,
      'Harvest Transfer': s.harvestTransfer ? `${round1(Math.abs(s.harvestTransfer.kg))} kg · physical grain only (not valued)` : '',
      ['Unallocated ('+afmCurrencyLabel()+')']: s.harvestTransfer ? '' : Number(s.unallocatedAmount) || 0,
      Note: s.note||''
    };
  });
}

function _settlementNetRows() {
  if(typeof pcoNetPositions !== 'function') return [];
  const net = pcoNetPositions();
  const rows = Object.keys(net.positions).map(id => {
    const balance = id === 'owner' ? net.positions[id] : -net.positions[id];
    return {
      Record: 'Net position',
      Party: typeof pcoPartyName === 'function' ? pcoPartyName(id) : id,
      Direction: balance > 0.005 ? 'Receivable' : balance < -0.005 ? 'Payable' : 'Settled',
      Amount: Math.abs(balance),
      From: '',
      To: '',
    };
  });
  net.transfers.forEach(t => rows.push({
    Record: 'Net transfer',
    Party: '',
    Direction: '',
    Amount: t.amount,
    From: typeof pcoPartyName === 'function' ? pcoPartyName(t.from) : t.from,
    To: typeof pcoPartyName === 'function' ? pcoPartyName(t.to) : t.to,
  }));
  return rows;
}

function _settlementYieldRows() {
  const partnerName = afmPartnerLabel();
  const currency = afmCurrencyLabel();
  const rows = [];
  (S.harvestDist || []).slice().sort((a,b) => b.date.localeCompare(a.date)).forEach(d => {
    const my = d.mainYield || {};
    rows.push({
      Date: d.date,
      Crop: d.crop||'',
      Fields: (d.fields||[]).join(', '),
      Unit: my.unit||'Maund',
      'Total Yield': my.total||0,
      'Owner Takes': my.ownerTakes||0,
      [`${partnerName} Takes`]: my.partnerTakes||0,
      [`Agreed Rate (${currency})`]: my.agreedPrice||0,
      'PKR Balance Impact': 'Not included',
      'PKR Balance Direction': '—',
      Notes: d.notes||'',
    });
    // Byproduct rows
    (d.byproducts||[]).forEach(bp => {
      rows.push({
        Date: d.date,
        Crop: `  By-product: ${bp.name||''}`,
        Fields: (d.fields||[]).join(', '),
        Unit: bp.unit||'',
        'Total Yield': bp.total||0,
        'Owner Takes': bp.ownerTakes||0,
        [`${partnerName} Takes`]: bp.partnerTakes||0,
        [`Agreed Rate (${currency})`]: bp.agreedPrice||0,
        'PKR Balance Impact': 'Not included',
        'PKR Balance Direction': '—',
        Notes: bp.priceDisputed ? 'Rate disputed' : '',
      });
    });
  });
  return rows;
}

function exportSettlementExcel() {
  if(typeof XLSX==='undefined') { toast('⚠️ Excel library not loaded yet — try again'); return; }
  const wb = XLSX.utils.book_new();
  const partnerName = afmPartnerLabel();

  // Sheet 1: transactions
  const txRows = _settlementRows();
  if(txRows.length) {
    const ws1 = XLSX.utils.json_to_sheet(txRows);
    ws1['!cols'] = [{wch:12},{wch:16},{wch:28},{wch:12},{wch:12},{wch:14},{wch:18},{wch:22},{wch:14},{wch:24}];
    XLSX.utils.book_append_sheet(wb, ws1, 'Transactions');
  }

  // Sheet 2: yield distributions
  const yieldRows = _settlementYieldRows();
  if(yieldRows.length) {
    const ws2 = XLSX.utils.json_to_sheet(yieldRows);
    ws2['!cols'] = [{wch:12},{wch:18},{wch:22},{wch:10},{wch:12},{wch:12},{wch:12},{wch:16},{wch:20},{wch:28}];
    XLSX.utils.book_append_sheet(wb, ws2, 'Yield Distributions');
  }

  // Sheet 3: settlement payments
  const payRows = _settlementPayRows();
  if(payRows.length) {
    const ws3 = XLSX.utils.json_to_sheet(payRows);
    ws3['!cols'] = [{wch:12},{wch:24},{wch:18},{wch:14},{wch:22},{wch:18},{wch:24},{wch:18},{wch:28}];
    XLSX.utils.book_append_sheet(wb, ws3, 'Payments');
  }

  // Sheet 4: net positions and who should settle with whom
  const netRows = _settlementNetRows();
  if(netRows.length) {
    const ws4 = XLSX.utils.json_to_sheet(netRows);
    ws4['!cols'] = [{wch:18},{wch:24},{wch:16},{wch:16},{wch:24},{wch:24}];
    XLSX.utils.book_append_sheet(wb, ws4, 'Net Positions');
  }

  // Sheet 5: balance summary
  const balance = calcPartnerBalance();
  const summaryRows = [
    {Item:'Season', Value: S.season||''},
    {Item:'Net Balance', Value: Math.abs(balance)},
    {Item:'Direction', Value: balance>0?`${partnerName} owes you`: balance<0?`You owe ${partnerName}`:'Settled'},
    {Item:'Export Date', Value: new Date().toLocaleDateString('en-PK')},
  ];
  const ws5 = XLSX.utils.json_to_sheet(summaryRows);
  ws5['!cols'] = [{wch:24},{wch:24}];
  XLSX.utils.book_append_sheet(wb, ws5, 'Balance Summary');
  if(typeof sgExcelSheets === 'function') sgExcelSheets(wb);

  const date = todayStr();
  const wbout = XLSX.write(wb, {bookType:'xlsx', type:'array'});
  const blob = new Blob([wbout], {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  saveFileToDevice(blob, `afm-settlement-${date}.xlsx`);
}

function exportSettlementPDF() {
  if(typeof window.jspdf==='undefined') { toast('⚠️ PDF library not loaded yet — try again'); return; }
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation:'portrait', unit:'mm', format:'a4' });
  const partnerName = afmPartnerLabel();
  const currency = afmCurrencyLabel();
  const date = todayStr();
  const balance = calcPartnerBalance();
  const absBalance = Math.abs(balance);
  const balDir = balance>0?`${partnerName} owes you ${currency} ${Math.round(absBalance).toLocaleString()}`:balance<0?`You owe ${partnerName} ${currency} ${Math.round(absBalance).toLocaleString()}`:'Fully Settled ✅';

  // Header
  doc.setFillColor(26,58,26);
  doc.rect(0,0,210,20,'F');
  doc.setTextColor(255,255,255);
  doc.setFontSize(13); doc.setFont('helvetica','bold');
  doc.text((typeof FARM_SETTINGS!=='undefined'?FARM_SETTINGS.get('farmName'):'Villicus')+' — Partner Settlement', 10, 10);
  doc.setFontSize(9); doc.setFont('helvetica','normal');
  doc.text(`Season: ${S.season||''}   Exported: ${date}`, 10, 16);

  // Balance box
  let y = 28;
  const balColor = balance>0?[21,101,192]:balance<0?[136,14,79]:[27,94,32];
  doc.setFillColor(...balColor);
  doc.rect(10,y,190,10,'F');
  doc.setTextColor(255,255,255); doc.setFontSize(10); doc.setFont('helvetica','bold');
  doc.text(`Net Balance: ${balDir}`, 14, y+7);
  y += 16;

  // Transactions table
  doc.setTextColor(27,94,32); doc.setFontSize(10); doc.setFont('helvetica','bold');
  doc.text('Unsettled Transactions', 10, y); y += 6;
  const txHeaders = ['Date','Type','Fields',`Total ${currency}`,'Paid By','Balance'];
  const txColW = [22,22,52,22,22,50];
  doc.setFillColor(46,125,50); doc.rect(10,y-5,190,7,'F');
  doc.setTextColor(255,255,255); doc.setFontSize(7.5); doc.setFont('helvetica','bold');
  let x=10; txHeaders.forEach((h,i)=>{doc.text(h,x+1,y);x+=txColW[i];}); y+=5;
  doc.setFont('helvetica','normal');
  const txRows = _settlementRows();
  txRows.forEach((r,idx)=>{
    if(y>270){doc.addPage();y=15;}
    if(idx%2===0){doc.setFillColor(248,255,248);doc.rect(10,y-4.5,190,6.5,'F');}
    doc.setTextColor(40,40,40); doc.setFontSize(7);
    x=10;
    const vals=[r.Date,r.Type,r.Fields.substring(0,30),
      String(Math.round(r[`Total (${currency})`]||0)),r['Paid By'],
      `${r['Balance Direction']} ${Math.round(r['Balance Amount']||0)}`];
    vals.forEach((v,i)=>{doc.text(String(v||''),x+1,y);x+=txColW[i];});
    y+=6.5;
  });
  if(!txRows.length){doc.setTextColor(120,120,120);doc.setFontSize(8);doc.text('No transactions recorded.',12,y);y+=8;}

  // Yield Distributions table
  y+=8;
  if(y>250){doc.addPage();y=15;}
  doc.setTextColor(27,94,32); doc.setFontSize(10); doc.setFont('helvetica','bold');
  doc.text('Yield Distributions', 10, y); y+=6;
  const yldHeaders = ['Date','Crop','Fields','Total','You Take',`${partnerName} Take`,`Rate ${currency}`,'Balance'];
  const yldColW = [22,22,38,16,16,20,18,38];
  doc.setFillColor(46,125,50); doc.rect(10,y-5,190,7,'F');
  doc.setTextColor(255,255,255); doc.setFontSize(7.5); doc.setFont('helvetica','bold');
  x=10; yldHeaders.forEach((h,i)=>{doc.text(h,x+1,y);x+=yldColW[i];}); y+=5;
  doc.setFont('helvetica','normal');
  const yldRows = _settlementYieldRows();
  yldRows.forEach((r,idx)=>{
    if(y>270){doc.addPage();y=15;}
    if(idx%2===0){doc.setFillColor(248,255,248);doc.rect(10,y-4.5,190,6.5,'F');}
    doc.setTextColor(40,40,40); doc.setFontSize(7);
    x=10;
    [r.Date,String(r.Crop||'').substring(0,14),String(r.Fields||'').substring(0,22),
     String(r['Total Yield']||0),String(r['Owner Takes']||0),
     String(r[`${partnerName} Takes`]||0),String(r[`Agreed Rate (${currency})`]||0),
     (r['Balance Direction']||'').substring(0,24)].forEach((v,i)=>{
      doc.text(String(v||''),x+1,y);x+=yldColW[i];
    });
    y+=6.5;
  });
  if(!yldRows.length){doc.setTextColor(120,120,120);doc.setFontSize(8);doc.text('No yield distributions recorded.',12,y);y+=8;}

  // Payments table
  y+=8;
  if(y>250){doc.addPage();y=15;}
  doc.setTextColor(27,94,32); doc.setFontSize(10); doc.setFont('helvetica','bold');
  doc.text('Settlement Payments', 10, y); y+=6;
  const pyHeaders = ['Date','Direction','Method',`Amount ${currency}`,'Note'];
  const pyColW = [22,48,30,25,65];
  doc.setFillColor(46,125,50); doc.rect(10,y-5,190,7,'F');
  doc.setTextColor(255,255,255); doc.setFontSize(7.5); doc.setFont('helvetica','bold');
  x=10; pyHeaders.forEach((h,i)=>{doc.text(h,x+1,y);x+=pyColW[i];}); y+=5;
  doc.setFont('helvetica','normal');
  const payRows = _settlementPayRows();
  payRows.forEach((r,idx)=>{
    if(y>270){doc.addPage();y=15;}
    if(idx%2===0){doc.setFillColor(248,255,248);doc.rect(10,y-4.5,190,6.5,'F');}
    doc.setTextColor(40,40,40); doc.setFontSize(7);
    x=10;
    [r.Date,r.From,r.Method,String(Math.round(r[`Amount (${currency})`]||0)),`${r['Harvest Transfer'] || ''}${r.Note ? ` ${r.Note}` : ''}`.substring(0,40)].forEach((v,i)=>{
      doc.text(String(v||''),x+1,y);x+=pyColW[i];
    });
    y+=6.5;
  });
  if(!payRows.length){doc.setTextColor(120,120,120);doc.setFontSize(8);doc.text('No settlement payments recorded.',12,y);}

  const netRows = _settlementNetRows();
  y += 8;
  if(y > 250) { doc.addPage(); y = 15; }
  doc.setTextColor(27,94,32); doc.setFontSize(10); doc.setFont('helvetica','bold');
  doc.text('Net Partner Positions', 10, y); y += 6;
  doc.setFont('helvetica','normal'); doc.setFontSize(8); doc.setTextColor(40,40,40);
  netRows.forEach(row => {
    if(y > 275) { doc.addPage(); y = 15; }
    const line = row.Record === 'Net transfer'
      ? `${row.From} pays ${row.To} ${currency} ${Math.round(row.Amount).toLocaleString()}`
      : `${row.Party}: ${row.Direction} ${currency} ${Math.round(row.Amount).toLocaleString()}`;
    doc.text(line.substring(0, 100), 12, y); y += 5;
  });
  if(!netRows.length) { doc.text('No partner net positions available.', 12, y); y += 5; }

  if(typeof sgPdfSection === 'function') sgPdfSection(doc, y, {x:10, w:190, bottom:270});
  saveFileToDevice(doc.output('blob'), `afm-settlement-${date}.pdf`);
}

async function exportSettlementJPEG() {
  if(typeof html2canvas==='undefined') { toast('⚠️ Image library not loaded yet — try again'); return; }
  const el = document.getElementById('page-settlement');
  if(!el) return;
  toast('📸 Capturing settlement…');
  try {
    const canvas = await html2canvas(el, { backgroundColor:'#f7fbf5', scale:2, useCORS:true, logging:false });
    const date = todayStr();
    canvas.toBlob(blob => {
      if(blob) saveFileToDevice(blob, `afm-settlement-${date}.jpg`);
      else toast('⚠️ JPEG export failed');
    }, 'image/jpeg', 0.92);
  } catch(e) { toast('⚠️ JPEG export failed: '+e.message); }
}

// Hex colour to [r,g,b] for jsPDF
function hexToRGB(hex) {
  const r = parseInt(hex.slice(1,3),16);
  const g = parseInt(hex.slice(3,5),16);
  const b = parseInt(hex.slice(5,7),16);
  return [r,g,b];
}

// ================================================================
// ROUTING
// ================================================================
let _afmCurrentRoute='dash';
let _afmHandlingPopState=false;
let _afmBackObserver=null;

function afmNormalizeRoute(page) {
  return page==='liab'||page==='receivables'?'khata':page==='fields'?'mgmt':String(page||'dash');
}

function afmResolveLedgerNavParent(requested) {
  if(requested==='finance'||requested==='operations') return requested;
  return document.getElementById('nav-finance')?.classList.contains('active')?'finance':'operations';
}

function afmEnsureHistoryRoot() {
  if(!window.history?.replaceState) return false;
  if(!window.history.state?.__villicusApp) window.history.replaceState({__villicusApp:true,page:_afmCurrentRoute},'');
  return true;
}

function afmPushRouteHistory(page, navParent) {
  const route=afmNormalizeRoute(page);
  const routeNavParent=route==='ledger'?afmResolveLedgerNavParent(navParent):undefined;
  if(_afmHandlingPopState||!afmEnsureHistoryRoot()) return;
  const state=window.history.state||{};
  if(state.page===route&&!state.modal) {
    if(routeNavParent&&state.navParent!==routeNavParent) window.history.replaceState({...state,navParent:routeNavParent},'');
    return;
  }
  window.history.pushState({__villicusApp:true,page:route,...(routeNavParent?{navParent:routeNavParent}:{})},'');
}

function afmObserveModalHistory() {
  if(_afmBackObserver||typeof MutationObserver==='undefined') return;
  const modalIds=['modal-overlay','generic-modal'];
  const sync=()=>{
    if(_afmHandlingPopState||!window.history?.pushState) return;
    const active=modalIds.find(id=>{const node=document.getElementById(id);return node&&!node.classList.contains('hidden');});
    const state=window.history.state||{};
    if(active) {
      if(state.modal!==active) {
        afmEnsureHistoryRoot();
        window.history.pushState({__villicusApp:true,page:_afmCurrentRoute,modal:active},'');
      }
    } else if(state.modal&&modalIds.includes(state.modal)) window.history.back();
  };
  _afmBackObserver=new MutationObserver(sync);
  modalIds.forEach(id=>{const node=document.getElementById(id);if(node)_afmBackObserver.observe(node,{attributes:true,attributeFilter:['class']});});
  sync();
}

function afmHandlePopState(event) {
  const activity=document.getElementById('modal-overlay');
  const generic=document.getElementById('generic-modal');
  const activityOpen=activity&&!activity.classList.contains('hidden');
  const genericOpen=generic&&!generic.classList.contains('hidden');
  _afmHandlingPopState=true;
  if(activityOpen) closeModalAct();
  else if(genericOpen) closeGenericModal();
  const route=afmNormalizeRoute(event?.state?.page||'dash');
  _afmCurrentRoute=route;
  showPageNow(route,event?.state?.navParent);
  _afmHandlingPopState=false;
}

if(typeof window!=='undefined'&&window.addEventListener) {
  afmEnsureHistoryRoot();
  window.addEventListener('popstate',afmHandlePopState);
  afmObserveModalHistory();
}

function renderDashIfActive() {
  if(document.getElementById('page-dash')?.classList.contains('active')) renderDash();
}

const CROP_WORKSPACE_ROUTES = new Set(['cycles','plans','tracker','crop-calendar','engine']);
function ensureCropWorkspacePanels() {
  const host=document.getElementById('crop-workspace-panels');
  if(!host) return;
  for(const route of ['plans','tracker','crop-calendar','engine']) {
    const panel=document.getElementById('page-'+route);
    if(!panel||panel.parentElement===host) continue;
    panel.classList.remove('page','active');
    panel.classList.add('crop-workspace-panel');
    host.appendChild(panel);
  }
}

function setCropWorkspaceTab(route) {
  const selected=CROP_WORKSPACE_ROUTES.has(route)?route:'cycles';
  const showCycleOverview=selected==='cycles';
  const cyclesHeader=document.querySelector('#page-cycles > .ph');
  const cyclesList=document.getElementById('cycles-list');
  for(const element of [cyclesHeader,cyclesList]) {
    if(!element) continue;
    element.classList.toggle('hidden',!showCycleOverview);
    element.setAttribute('aria-hidden',String(!showCycleOverview));
  }
  document.querySelectorAll('#crop-workspace-panels .crop-workspace-panel').forEach(panel=>{
    panel.classList.toggle('hidden',panel.id!==`page-${selected}`);
  });
  document.querySelectorAll('.crop-workspace-nav [data-crop-route]').forEach(tab=>{
    const active=tab.dataset.cropRoute===selected;
    tab.classList.toggle('active',active);
    tab.setAttribute('aria-selected',String(active));
  });
}

function showPage(p) {
  const navParent=afmNormalizeRoute(p)==='ledger'?afmResolveLedgerNavParent():undefined;
  afmPushRouteHistory(p,navParent);
  // Perf: startViewTransition snapshots the entire page and lags in Android WebView; a plain switch is instant.
  showPageNow(p,navParent);
}

function showPageNow(p, requestedNavParent) {
  if(p === 'liab' || p === 'receivables') p = 'khata';
  // Legacy field links now open the single field management surface in Master Data.
  if(p === 'fields') p = 'mgmt';
  if(['bank-statement','khata','khata-party','personal-expenses'].includes(p)
    && typeof AFM_CLOUD !== 'undefined' && !AFM_CLOUD.canViewPrivateFinance()) {
    p = 'finance';
    if(typeof toast === 'function') toast('Join this farm to open your private financial records.');
  }
  const route=String(p||'dash');
  const isCropWorkspaceRoute=CROP_WORKSPACE_ROUTES.has(route);
  if(isCropWorkspaceRoute) { ensureCropWorkspacePanels(); setCropWorkspaceTab(route); }
  _afmCurrentRoute=route;
  const displayPage=isCropWorkspaceRoute?'cycles':route;
  const wasAlreadyOpen = !!document.getElementById('page-'+displayPage)?.classList.contains('active');   // closing a popup re-enters the same page
  document.querySelectorAll('.page').forEach(e => e.classList.remove('active'));
  document.querySelectorAll('.nb').forEach(e => e.classList.remove('active'));
  const pg = document.getElementById('page-'+displayPage);
  if(pg) pg.classList.add('active');
  const navParent = {
    ledger:'operations', cycles:'operations', tasks:'operations', plans:'operations',
    tracker:'operations', engine:'operations', 'crop-calendar':'operations', livestock:'operations', 'harvest-register':'operations', 'harvest-ledger':'operations', inventory:'admin',
    analytics:'intelligence', weather:'intelligence', market:'intelligence',
    'wx-action-log':'intelligence',
    cashflow:'finance', receivables:'finance', liab:'finance', khata:'finance', 'khata-party':'finance', settlement:'finance',
    'cycle-analytics':'finance', 'cycle-cost-log':'finance', 'bank-statement':'finance',
    'personal-expenses':'finance',
    crops:'admin', mgmt:'admin', tubewell:'admin',
    datasync:'admin', settings:'admin', nb:'admin'
  };
  const _fab = document.querySelector('.fab'); if(_fab) _fab.style.display = (p === 'khata' || p === 'khata-party' || p === 'livestock' || p === 'inventory' || p === 'settings' || p === 'datasync') ? 'none' : '';
  const activeNavParent=route==='ledger'&&(requestedNavParent==='finance'||requestedNavParent==='operations')?requestedNavParent:(navParent[route]||route);
  const nb = document.getElementById('nav-'+activeNavParent);
  if(nb) nb.classList.add('active');
  window.scrollTo(0,0);
  if(p==='dash') renderDash();
  if(p==='operations') renderOperationsHub();
  if(p==='livestock' && typeof LIVESTOCK_UI !== 'undefined') LIVESTOCK_UI.renderPage();
  if(p==='finance') renderFinanceHub();
  if(p==='intelligence') renderIntelligenceHub();
  if(p==='admin') renderAdminHub();
  if(p==='ledger') renderLedger();
  if(isCropWorkspaceRoute) renderCycles();
  if(p==='tasks') renderTasksPage();
  if(p==='analytics') { renderAnalytics(); renderAnalyticsEnhanced(); }
  if(p==='mgmt') renderMgmt(wasAlreadyOpen ? mgmtSection : 'fields');   // keep the Units / Partners / Crops tab you were on
  if(p==='crops') renderCropSuggestions('kharif');
  if(p==='plans') {
    // Default open to Crop Season Plan tab; switchPlansTab defined in plans-v2.js
    if(typeof switchPlansTab === 'function') {
      setTimeout(()=>switchPlansTab(document.getElementById('plans-tab-csp'),'csp'),0);
    } else {
      renderFertPage(); renderSavedFertPlans();
    }
  }
  if(p==='tracker' && typeof CROP_TRACKER!=='undefined') CROP_TRACKER.renderTrackerPage();
  if(p==='engine' && typeof FARM_ADVISOR!=='undefined') FARM_ADVISOR.renderIntelligencePage();
  if(p==='nb') { renderNotes(); renderReminders(); }
  if(p==='cycle-analytics') renderCycleAnalyticsPage();
  if(p==='inventory') renderInventory();
  if(p==='tubewell') renderTubewellPage();
  if(p==='cashflow') renderCashflow();
  if(p==='bank-statement' && typeof bankRenderPage === 'function') bankRenderPage();
  if(p==='personal-expenses' && typeof renderPersonalExpenses === 'function') renderPersonalExpenses();
  if(p==='settlement') renderSettlementPage();
  if(p==='harvest-register') renderHarvestRegister();
  if(p==='harvest-ledger') renderHarvestLedger();
  if(p==='khata' && typeof renderKhata==='function') renderKhata();
  if(p==='khata-party' && typeof renderKhataParty==='function') renderKhataParty();
  if(p==='weather') fetchWeather(false);
  if(p==='datasync') { /* static page, no render needed */ }
  if(p==='settings') { if(typeof FARM_SETTINGS !== 'undefined') FARM_SETTINGS.renderSettingsPage(); }
  if(p==='cycle-cost-log') {
    // Populate cycle dropdown
    const sel = document.getElementById('ccl-cycle-sel');
    if(sel) {
      const prev = sel.value || 'all';
      sel.innerHTML = '<option value="all">All Cycles</option>' +
        S.cycles.map(c=>`<option value="${c.id}">${c.emoji} ${esc(c.crop)} (${esc(c.fields.join('+'))})</option>`).join('');
      sel.value = [...sel.options].some(o=>o.value===prev) ? prev : 'all';
    }
    renderCycleCostLog();
  }
  if(p==='wx-action-log') renderWxActionLog();
  if(p==='crop-calendar') renderCropCalendar();
}

// ================================================================
// HTML ESCAPE — FIX #26: prevent stored XSS in all innerHTML renders
// ================================================================
// A value as a JavaScript string literal that is safe inside a double-quoted HTML attribute: onclick="open(${jsq(id)})".
// esc() alone is NOT enough inside a JS string: the browser turns &#39; back into ' before the script runs.
function jsq(value) {
  const literal = JSON.stringify(String(value === null || value === undefined ? '' : value));
  return esc(literal.replace(/[\u2028\u2029]/g, c => '\\u' + c.charCodeAt(0).toString(16)));
}

function esc(str) {
  if(str===null||str===undefined) return '';
  return String(str)
    .replace(/&/g,'&amp;')
    .replace(/</g,'&lt;')
    .replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;')
    .replace(/'/g,'&#39;');
}

let activityAttachmentDraft = [];
let editActivityAttachmentDraft = [];

function attachmentList(item) {
  return Array.isArray(item?.attachments) ? item.attachments : [];
}

function attachmentPreviewHtml(list, removeFn, activityId) {
  if(!list.length) return '<div style="font-size:12px;color:var(--g4);padding:4px 0">No photo attached.</div>';
  return list.map(att => `
    <div class="attachment-chip">
      <img class="attachment-thumb" ${att.dataUrl?`src="${esc(att.dataUrl)}"`:'src="data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs="'} ${att.storeKey?`data-attachment-key="${esc(att.storeKey)}"`:''} alt="${esc(att.name||'Attachment')}" onclick="event.stopPropagation();viewActivityAttachment(${jsq(activityId||'')},${jsq(att.id)})">
      ${removeFn ? `<button class="attachment-remove" onclick="event.preventDefault();event.stopPropagation();${removeFn}(${jsq(att.id)})">x</button>` : ''}
    </div>`).join('');
}

function renderActivityAttachmentDraft() {
  const el = document.getElementById('act-attachment-preview');
  if(el) { el.innerHTML = attachmentPreviewHtml(activityAttachmentDraft, 'removeActivityAttachmentDraft', ''); afmHydrateAttachmentImages(el); }
}

function renderEditActivityAttachmentDraft() {
  const el = document.getElementById('ea-attachment-preview');
  if(el) { el.innerHTML = attachmentPreviewHtml(editActivityAttachmentDraft, 'removeEditActivityAttachmentDraft', ''); afmHydrateAttachmentImages(el); }
}

function removeActivityAttachmentDraft(id) {
  activityAttachmentDraft = activityAttachmentDraft.filter(a => a.id !== id);
  renderActivityAttachmentDraft();
}

function removeEditActivityAttachmentDraft(id) {
  editActivityAttachmentDraft = editActivityAttachmentDraft.filter(a => a.id !== id);
  renderEditActivityAttachmentDraft();
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('Could not read image'));
    reader.readAsDataURL(file);
  });
}

function resizeImageDataUrl(dataUrl, maxSide, quality) {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      const ratio = Math.min(1, maxSide / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * ratio));
      const h = Math.max(1, Math.round(img.height * ratio));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

async function imageFileToAttachment(file) {
  if(!file || !file.type?.startsWith('image/')) throw new Error('Select an image file');
  const raw = await fileToDataUrl(file);
  const dataUrl = await resizeImageDataUrl(raw, 1600, 0.76);
  return {
    id: uid(),
    name: file.name || 'ledger-photo.jpg',
    type: 'image/jpeg',
    size: Math.round((dataUrl.length * 3) / 4),
    dataUrl,
    createdAt: new Date().toISOString()
  };
}

async function handleActivityPhotoFiles(files) {
  try {
    const selected = Array.from(files || []);
    for(const file of selected) activityAttachmentDraft.push(await imageFileToAttachment(file));
    renderActivityAttachmentDraft();
  } catch(e) { toast('Photo attach failed: '+e.message); }
}

async function handleEditActivityPhotoFiles(files) {
  try {
    const selected = Array.from(files || []);
    for(const file of selected) editActivityAttachmentDraft.push(await imageFileToAttachment(file));
    renderEditActivityAttachmentDraft();
  } catch(e) { toast('Photo attach failed: '+e.message); }
}

async function captureWithCapacitorCamera() {
  const camera = window.Capacitor?.Plugins?.Camera;
  if(!camera?.getPhoto) return null;
  const photo = await camera.getPhoto({
    quality: 72,
    allowEditing: false,
    resultType: 'dataUrl',
    source: 'CAMERA',
    width: 1600
  });
  if(!photo?.dataUrl) return null;
  const dataUrl = await resizeImageDataUrl(photo.dataUrl, 1600, 0.76);
  return {
    id: uid(),
    name: 'ledger-photo-'+todayStr()+'.jpg',
    type: 'image/jpeg',
    size: Math.round((dataUrl.length * 3) / 4),
    dataUrl,
    createdAt: new Date().toISOString()
  };
}

async function captureActivityPhoto(event) {
  event?.preventDefault();
  try {
    const att = await captureWithCapacitorCamera();
    if(att) {
      activityAttachmentDraft.push(att);
      renderActivityAttachmentDraft();
      return;
    }
  } catch(e) {
    toast('Camera unavailable - choose an image instead.');
  }
  document.getElementById('act-photo-input')?.click();
}

async function captureEditActivityPhoto(event) {
  event?.preventDefault();
  try {
    const att = await captureWithCapacitorCamera();
    if(att) {
      editActivityAttachmentDraft.push(att);
      renderEditActivityAttachmentDraft();
      return;
    }
  } catch(e) {
    toast('Camera unavailable - choose an image instead.');
  }
  document.getElementById('ea-photo-input')?.click();
}

function activityAttachmentStrip(a) {
  const atts = attachmentList(a);
  if(!atts.length) return '';
  return `<div class="activity-attachments">${atts.slice(0,4).map(att => `
    <img class="attachment-thumb" ${att.dataUrl?`src="${esc(att.dataUrl)}"`:'src="data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs="'} ${att.storeKey?`data-attachment-key="${esc(att.storeKey)}"`:''} alt="${esc(att.name||'Attachment')}" onclick="event.stopPropagation();viewActivityAttachment(${jsq(a.id)},${jsq(att.id)})">
  `).join('')}${atts.length>4?`<span style="font-size:12px;color:var(--g4);align-self:center">+${atts.length-4}</span>`:''}</div>`;
}

function viewActivityAttachment(activityId, attachmentId) {
  const a = (S.activities||[]).find(x => x.id === activityId);
  const att = attachmentList(a).find(x => x.id === attachmentId);
  if(!att) return;
  const show=dataUrl=>{
    if(!dataUrl){toast('Saved photo could not be loaded from this device.');return;}
    document.getElementById('generic-modal-title').textContent = att.name || 'Ledger Photo';
    document.getElementById('generic-modal-body').innerHTML = `
      <img src="${esc(dataUrl)}" alt="${esc(att.name||'Ledger photo')}" style="width:100%;border-radius:10px;border:1px solid var(--g2);display:block">
      <div style="font-size:12px;color:var(--g4);margin-top:8px">${att.createdAt ? new Date(att.createdAt).toLocaleString('en-PK') : ''}</div>
      <button class="btn-s" onclick="closeGenericModal()">Close</button>`;
    document.getElementById('generic-modal').classList.remove('hidden');
  };
  if(att.dataUrl) show(att.dataUrl);
  else afmAttachmentDataUrl(att).then(show).catch(()=>show(''));
}

function renderOperationsHub() {
  renderDashboardOps();
}

function renderFinanceHub() {
  const fin = farmFinancialSummary();
  const rev = document.getElementById('fin-hub-revenue');
  const profit = document.getElementById('fin-hub-profit');
  if(rev) rev.textContent = fmtRs(fin.rev || 0);
  if(profit) profit.textContent = fmtRs((fin.rev || 0) - (fin.exp || 0));
  const canViewPrivate = typeof AFM_CLOUD === 'undefined' || AFM_CLOUD.canViewPrivateFinance();
  ['finance-bank-card','finance-khata-card','finance-personal-expenses-card'].forEach(id => {
    const card = document.getElementById(id);
    if(card) card.hidden = !canViewPrivate;
  });
}

function renderIntelligenceHub() {
  if(typeof ENGINE !== 'undefined') ENGINE.recompute();
}

function renderAdminHub() {
  // Master-data pages render themselves when opened; the hub is static by design.
}

function renderDashboardOps() {
  const el = document.getElementById('dash-today-ops');
  if(!el) return;
  const today = todayStr();
  const items = [];
  const fieldText = value => Array.isArray(value) ? value.join(', ') : (value || '');

  (S.tasks || [])
    .filter(t => (t.status || 'pending') !== 'done')
    .filter(t => !t.dueDate || t.dueDate <= today)
    .slice(0,3)
    .forEach(t => items.push({
      title: t.title || 'Pending task',
      meta: [t.crop, fieldText(t.fields), t.dueDate ? 'Due '+fmtDate(t.dueDate) : 'No due date'].filter(Boolean).join(' · '),
      chip: 'Task',
      page: 'tasks'
    }));

  (S.cycles || [])
    .filter(c => c.status !== 'completed' && c.status !== 'planned')
    .slice(0,2)
    .forEach(c => items.push({
      title: `${c.emoji || ''} ${c.crop || 'Crop cycle'}`.trim(),
      meta: `${(c.fields || []).join(', ')} · ${STATUS_LABEL[c.status] || c.status || 'Active'}`,
      chip: 'Cycle',
      page: 'cycles'
    }));

  if(!items.length) {
    el.innerHTML = '<div class="erp-list-item" onclick="showPage(\'operations\')"><div><div class="erp-list-title">No urgent operations</div><div class="erp-list-meta">Add an activity or open Operations to plan today.</div></div><div class="erp-list-chip">Open</div></div>';
    return;
  }

  el.innerHTML = items.slice(0,4).map(item => `
    <div class="erp-list-item" onclick="showPage(${jsq(item.page)})">
      <div>
        <div class="erp-list-title">${esc(item.title)}</div>
        <div class="erp-list-meta">${esc(item.meta || '')}</div>
      </div>
      <div class="erp-list-chip">${esc(item.chip)}</div>
    </div>
  `).join('');
}

// ================================================================
// TOAST
// ================================================================
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(window._tt);
  window._tt = setTimeout(() => t.classList.remove('show'), 2800);
}

// ================================================================
// HELPERS
// ================================================================
function fmtDate(s) {
  if(!s) return '—';
  const d = new Date(s+'T00:00:00');
  return d.toLocaleDateString('en-PK',{day:'numeric',month:'short',year:'numeric'});
}
function afmCurrencyLabel() {
  try { const c = (typeof FARM_SETTINGS !== 'undefined' && FARM_SETTINGS.get('currency')) || 'PKR'; return String(c).trim().slice(0,6) || 'PKR'; }
  catch(_) { return 'PKR'; }
}
function afmCurrencyFractionDigits() {
  const currency=afmCurrencyLabel().toUpperCase();
  // ICU data differs across OS/Node releases for PKR; keep farm ledger precision deterministic.
  if(currency==='PKR') return 2;
  try { return new Intl.NumberFormat('en-US',{style:'currency',currency}).resolvedOptions().maximumFractionDigits; }
  catch(_) { return 2; }
}
function afmRoundMoney(value) {
  const number=Number(value);
  if(!Number.isFinite(number)) return 0;
  const factor=10**afmCurrencyFractionDigits();
  return Math.round((number+Math.sign(number)*Number.EPSILON)*factor)/factor;
}
function afmIsMoneyActivity(a) { return !!(a && (a.isMoney === true || a.unit === 'money')); }
function afmActivityUnitLabel(a) { return afmIsMoneyActivity(a) ? afmCurrencyLabel() : String(a?.unit || ''); }
// Money classification is stored separately from the selected display currency.
function fmtRs(n) { return afmCurrencyLabel()+' '+afmRoundMoney(n).toLocaleString('en-US',{minimumFractionDigits:0,maximumFractionDigits:afmCurrencyFractionDigits()}); }
let _uidSeq = 0;
function uid() {
  // Date.now() alone repeats inside tight loops (imports, migrations); the counter makes IDs unique within a session
  // and the random tail keeps two devices apart.
  let rnd;
  try { const a = new Uint32Array(1); crypto.getRandomValues(a); rnd = a[0].toString(36).padStart(6,'0').slice(-6); }
  catch(_) { rnd = Math.random().toString(36).slice(2,8).padEnd(6,'0'); }
  _uidSeq = (_uidSeq + 1) % 1679616;
  return 'x' + Date.now() + _uidSeq.toString(36).padStart(4,'0') + rnd;
}
function getField(name) { return S.fields.find(f => f.name === name); }
function getFieldById(id) { return S.fields.find(f => f.id === id); }

// Owner share is always a number between 0 and 100; blank/garbage falls back to `fallback` (0 is a valid value).
function afmClampPct(v, fallback) {
  const n = parseFloat(v);
  if(!Number.isFinite(n)) return fallback;
  return Math.min(100, Math.max(0, n));
}
// Money amounts must be finite and above zero.
function afmValidAmount(v) {
  const n = parseFloat(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function pctVal(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function shareAmount(a, side) {
  const amount = Number(a?.amount) || 0;
  if(side === 'owner') {
    if(a?.laborPartnerOnly) return 0;
    if(a?.laborOwnerOnly) return amount;
  } else {
    if(a?.laborOwnerOnly) return 0;
    if(a?.laborPartnerOnly) return amount;
  }
  const op = pctVal(a?.ownerPct, 50);
  const pp = pctVal(a?.partnerPct, 100 - op);
  const ownerPart = afmRoundMoney(amount * op / 100);
  if(side === 'owner') return ownerPart;
  // When the two percentages cover 100%, partner takes the remainder so owner + partner always equals the total
  if(Math.abs(op + pp - 100) < 0.0001) return afmRoundMoney(afmRoundMoney(amount) - ownerPart);
  return afmRoundMoney(amount * pp / 100);
}

function farmFinancialSummary(activities) {
  const rows = activities || S.activities || [];
  const out = {
    rev: 0, sharedExp: 0, exp: 0, pLab: 0, oLab: 0,
    ownerRev: 0, partnerRev: 0, ownerExp: 0, partnerExp: 0,
    ownerNet: 0, partnerNet: 0, totalExp: 0, net: 0
  };
  rows.forEach(a => {
    if(!afmIsMoneyActivity(a)) return;
    const amount = Number(a.amount) || 0;
    if(a.type === 'Sale') {
      out.rev += amount;
      out.ownerRev += shareAmount(a, 'owner');
      out.partnerRev += shareAmount(a, 'partner');
      return;
    }
    if(a.laborPartnerOnly) {
      out.pLab += amount;
      out.partnerExp += amount;
      return;
    }
    if(a.laborOwnerOnly) {
      out.oLab += amount;
      out.ownerExp += amount;
      return;
    }
    out.sharedExp += amount;
    out.ownerExp += shareAmount(a, 'owner');
    out.partnerExp += shareAmount(a, 'partner');
  });
  out.exp = out.sharedExp;
  out.totalExp = out.sharedExp + out.pLab + out.oLab;
  out.ownerNet = out.ownerRev - out.ownerExp;
  out.partnerNet = out.partnerRev - out.partnerExp;
  out.net = out.rev - out.totalExp;
  return out;
}

// ================================================================
// LEDGER AS SINGLE SOURCE
// ================================================================
const LEDGER_COST_TYPES = ['Seed','Fertilizer','Spray','Irrigation','Labor (Shared)','Labor (Partner)','Labor (Owner)','Expense','Weather Action'];
const LEDGER_ACT_TYPES = ['Spray','Fertilizer','Irrigation','Harvest','Seed','Labor (Shared)','Labor (Partner)','Labor (Owner)','Sale','Expense','Weather Action'];
const COST_CATEGORY_BY_TYPE = {
  Seed:'Seed',
  Fertilizer:'Fertilizer',
  Spray:'Spray',
  Irrigation:'Irrigation',
  'Labor (Shared)':'Labor',
  'Labor (Partner)':'Labor',
  'Labor (Owner)':'Labor',
  'Weather Action':'Other',
  Expense:'Other'
};

function dateValue(s) {
  if(!s) return null;
  const t = new Date(s+'T00:00:00').getTime();
  return Number.isFinite(t) ? t : null;
}

function activityHasFieldOverlap(a, cycle) {
  const aIds = afmFieldIdsFor(a);
  const cIds = afmFieldIdsFor(cycle);
  // Names are display snapshots. If either side cannot resolve to a unique
  // master-data ID, do not attach the activity to a cycle by matching labels.
  return aIds.length > 0 && cIds.length > 0 && aIds.some(id => cIds.includes(id));
}

function activityMatchesCycleDate(a, cycle) {
  const d = dateValue(a?.date);
  if(!d) return true;
  const start = dateValue(cycle.start);
  const end = Math.max(dateValue(cycle.harvest) || 0, dateValue(cycle.harvestLast) || 0) || null;
  const grace = 45 * 86400000;
  if(start && d < start - grace) return false;
  if(end && d > end + grace) return false;
  return true;
}

function cycleMatchesActivity(cycle, a, requireDate) {
  if(!cycle || !a) return false;
  if(!activityHasFieldOverlap(a, cycle)) return false;
  const activityCropId = afmCropIdFor(a);
  const cycleCropId = afmCropIdFor(cycle);
  if(activityCropId && cycleCropId) {
    if(activityCropId !== cycleCropId) return false;
  } else {
    if(a.cropReferenceUnresolved || cycle.cropReferenceUnresolved) return false;
    if(a.crop && cycle.crop && a.crop.toLowerCase() !== cycle.crop.toLowerCase()) return false;
  }
  if(requireDate && !activityMatchesCycleDate(a, cycle)) return false;
  return true;
}

const _cycleMatchCache = new Map();
function findCycleForActivity(a) {
  if(!a) return null;
  if(a.id) {
    const sig = [a.cycleId||'', afmCropIdFor(a), afmFieldIdsFor(a).join('|'), a.date||''].join('~');
    const hit = _cycleMatchCache.get(a.id);
    if(hit && hit.sig === sig) return hit.cycleId ? ((S.cycles||[]).find(c => c.id === hit.cycleId) || null) : null;
    const found = _findCycleForActivityUncached(a);
    _cycleMatchCache.set(a.id, {sig, cycleId: found ? found.id : ''});
    return found;
  }
  return _findCycleForActivityUncached(a);
}
function _findCycleForActivityUncached(a) {
  if(!a) return null;
  if(a.cycleId) {
    const explicit = (S.cycles||[]).find(c => c.id === a.cycleId);
    if(explicit) return explicit;
  }
  let candidates = (S.cycles||[]).filter(c => cycleMatchesActivity(c, a, true));
  if(!candidates.length) candidates = (S.cycles||[]).filter(c => cycleMatchesActivity(c, a, false));
  if(!candidates.length) return null;
  const d = dateValue(a.date) || Date.now();
  candidates.sort((aC,bC) => {
    const aExact = activityMatchesCycleDate(a, aC) ? 1 : 0;
    const bExact = activityMatchesCycleDate(a, bC) ? 1 : 0;
    if(aExact !== bExact) return bExact - aExact;
    const aFields = afmFieldIdsFor(a).filter(id => afmFieldIdsFor(aC).includes(id)).length;
    const bFields = afmFieldIdsFor(a).filter(id => afmFieldIdsFor(bC).includes(id)).length;
    if(aFields !== bFields) return bFields - aFields;
    const aStart = dateValue(aC.start) || 0;
    const bStart = dateValue(bC.start) || 0;
    return Math.abs(d-aStart) - Math.abs(d-bStart);
  });
  return candidates[0];
}

function activityBelongsToCycle(a, cycle) {
  if(!a || !cycle) return false;
  if(a.cycleId) return a.cycleId === cycle.id;
  const inferred = findCycleForActivity(a);
  return inferred?.id === cycle.id;
}

function isLedgerCostActivity(a) {
  return !!(a && afmIsMoneyActivity(a) && a.type !== 'Sale' && LEDGER_COST_TYPES.includes(a.type) && Number(a.amount) > 0);
}

function costCategoryForActivity(a) {
  if(a && a.finance === 'interest') return 'Financing';
  if(a && a.finance === 'baddebt') return 'Bad debt';
  return COST_CATEGORY_BY_TYPE[a?.type] || 'Other';
}

function getLedgerCycleCostRows(cycleId) {
  return (S.activities||[])
    .filter(isLedgerCostActivity)
    .map(a => {
      const cycle = findCycleForActivity(a);
      return {
        id: a.id,
        activity: a,
        date: a.date,
        amount: Number(a.amount)||0,
        category: costCategoryForActivity(a),
        item: a.note || a.type,
        qty: a.qty || null,
        unit: a.itemUnit || '',
        supplier: a.supplier || '',
        note: a.note || '',
        fields: (a.fields||[]).join(', '),
        crop: a.crop || '',
        cycleId: cycle?.id || '',
        cycle,
      };
    })
    .filter(row => cycleId === 'all' || row.cycleId === cycleId)
    .sort((a,b) => b.date.localeCompare(a.date));
}

function getLedgerWeatherRows() {
  return (S.activities||[])
    .filter(a => a.type === 'Weather Action' || a.weatherTrigger || a.weatherActionType || a.weatherConditions || a.weatherOutcome)
    .map(a => ({
      id: a.id,
      activity: a,
      date: a.date,
      trigger: a.weatherTrigger || 'Field decision',
      actionType: a.weatherActionType || (a.type === 'Weather Action' ? 'Field note' : a.type + ' logged'),
      crop: a.crop || '',
      fields: (a.fields||[]).join(', '),
      conditions: a.weatherConditions || '',
      action: a.note || '',
      cost: afmIsMoneyActivity(a) ? Number(a.amount)||0 : 0,
      outcome: a.weatherOutcome || '',
    }))
    .sort((a,b) => b.date.localeCompare(a.date));
}

function getCurrentWeatherSnapshot() {
  if(!_wxCache?.current) return '';
  const c = _wxCache.current;
  return `${Math.round(c.temperature_2m)}C, Humidity ${Math.round(c.relative_humidity_2m)}%, Wind ${Math.round(c.wind_speed_10m)} km/h, ${wxDecode(c.weather_code).label}`;
}

function cycleOptionText(c) {
  return `${c.emoji} ${c.crop} - ${(c.fields||[]).join('+')} - ${STATUS_LABEL[c.status]||c.status}`;
}

function cycleOptionsHtml(selectedId, opts) {
  const cycles = opts || (S.cycles||[]);
  return '<option value="">Auto match from crop/fields/date</option>' +
    cycles.map(c=>`<option value="${c.id}" ${selectedId===c.id?'selected':''}>${esc(cycleOptionText(c))}</option>`).join('');
}

function matchingCyclesForEntry(fields, crop, date) {
  const refs = fields || [];
  const fieldIds = refs.map(ref => {
    const field = (S.fields||[]).find(f => String(f.id) === String(ref)) || (S.fields||[]).find(f => afmRefKey(f.name) === afmRefKey(ref));
    return field?.id;
  }).filter(Boolean).map(String);
  const cropRecord = (S.crops||[]).find(c => String(c.id) === String(crop)) || (S.crops||[]).find(c => afmRefKey(c.name) === afmRefKey(crop));
  const probe = {fieldIds, fields: refs.map(ref => (S.fields||[]).find(f => String(f.id) === String(ref))?.name || ref), crop:cropRecord?.name || crop || '', cropId:cropRecord?.id || '', date:date||''};
  return (S.cycles||[]).filter(c => cycleMatchesActivity(c, probe, true));
}

function syncCycleFromActivity(a) {
  const cycle = findCycleForActivity(a);
  if(!cycle) return;
  if(a.type === 'Seed') {
    if(a.date && (!cycle.start || a.date < cycle.start)) cycle.start = a.date;
    if(['planned','land_prep'].includes(cycle.status)) cycle.status = 'sowed';
  }
  if(a.type === 'Harvest') {
    // Planned harvest date (cycle.harvest) is left alone; actual harvest span is tracked separately
    if(a.date && (!cycle.harvestFirst || a.date < cycle.harvestFirst)) cycle.harvestFirst = a.date;
    if(a.date && (!cycle.harvestLast || a.date > cycle.harvestLast)) cycle.harvestLast = a.date;
    if(STATUS_ORDER.indexOf(cycle.status) < STATUS_ORDER.indexOf('harvesting')) {
      cycle._statusBeforeHarvest = cycle.status;
      cycle.autoHarvesting = true;
      cycle.status = 'harvesting';
    }
  }
}

// Recompute actual harvest span / auto status from the activities that really exist (call after deletes)
function refreshCycleHarvestState() {
  (S.cycles || []).forEach(c => {
    const dates = (S.activities || []).filter(a => a.type === 'Harvest' && activityBelongsToCycle(a, c) && a.date).map(a => a.date).sort();
    c.harvestFirst = dates[0] || '';
    c.harvestLast = dates[dates.length - 1] || '';
    if(c.autoHarvesting && c.status !== 'harvesting') c.autoHarvesting = false;
    if(!dates.length && c.autoHarvesting) {
      c.status = c._statusBeforeHarvest || 'sowed';
      c.autoHarvesting = false;
      delete c._statusBeforeHarvest;
    }
  });
}

// Owner share % agreed for a cycle (defaults to 50/50)
function arrangementOwnerPct(cycleId, fields, crop, date, fieldIds) {
  const cyc = cycleId ? (S.cycles || []).find(c => c.id === cycleId) : findCycleForActivity({fieldIds:fieldIds||[],fields, crop, date});
  // Blank/null must not become Number(null)=0 (a silent 0% owner share); only a real number counts.
  const raw = cyc?.ownerPct;
  const v = (raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '')) ? NaN : Number(raw);
  return Number.isFinite(v) && v >= 0 && v <= 100 ? v : 50;
}

function renderLedgerDerivedViewsIfActive() {
  if(document.getElementById('page-harvest-ledger')?.classList.contains('active')) renderHarvestLedger();
  if(document.getElementById('page-cycle-cost-log')?.classList.contains('active')) renderCycleCostLog();
  if(document.getElementById('page-wx-action-log')?.classList.contains('active')) renderWxActionLog();
  if(document.getElementById('page-cycle-analytics')?.classList.contains('active')) renderCycleAnalyticsPage();
  if(document.getElementById('page-cycles')?.classList.contains('active')) renderCycles();
}

function activityTypeFromCostCategory(cat) {
  if(cat === 'Labor') return 'Labor (Shared)';
  if(['Seed','Fertilizer','Spray','Irrigation'].includes(cat)) return cat;
  return 'Expense';
}

function activityTypeFromWeatherAction(actionType) {
  const t = (actionType||'').toLowerCase();
  if(t.includes('spray')) return 'Spray';
  if(t.includes('irrigation')) return 'Irrigation';
  if(t.includes('fertilizer')) return 'Fertilizer';
  if(t.includes('harvest')) return 'Harvest';
  return 'Weather Action';
}

function splitFieldText(text) {
  return String(text||'').split(',').map(x=>x.trim()).filter(Boolean);
}

function hasLedgerSource(source, sourceId) {
  return (S.activities||[]).some(a => a.source === source && a.sourceId === sourceId);
}

function hasSimilarLedgerActivity(type, date, amount, crop, fields, noteNeedle) {
  const fset = new Set(fields||[]);
  return (S.activities||[]).some(a => {
    if(a.type !== type || a.date !== date || Number(a.amount||0) !== Number(amount||0)) return false;
    if(crop && a.crop && a.crop !== crop) return false;
    const af = a.fields||[];
    if(fset.size && !af.some(fn => fset.has(fn))) return false;
    if(noteNeedle && a.note && !String(a.note).includes(noteNeedle)) return false;
    return true;
  });
}

// One-time data repairs. Each runs once per device/backup and is recorded in S.dataMeta.migrations.
async function runAfmMigrations() {
  if(!S.dataMeta || typeof S.dataMeta !== 'object') S.dataMeta = {};
  const m = S.dataMeta.migrations = S.dataMeta.migrations || {};
  let changed = false;
  let khataChanged = false;
  if(!m.fieldCropIdsV1) { afmApplyIdentityMigration(S); changed = true; }
  else { S = afmPrepareFarmState(S); }
  if(afmMigrateInventedFieldDefaults(S)) { m.inventedFieldDefaultsV1 = true; changed = true; }
  if(!m.settlementAllocationV1) { afmMigrateSettlementAllocations(S); m.settlementAllocationV1 = true; changed = true; }
  if(!m.sacEntitlementV2) {
    // Yield entitlement now follows the cycle arrangement (50/50 by default); who physically holds the grain is custody, not ownership.
    const fix = (l, up) => {
      const inferred = findCycleForActivity({fields:l.fields, crop:l.crop, date:l.date});
      l.cycleAuto = !l.cycleId || !!(inferred && inferred.id === l.cycleId);
      if(l.cycleAuto) l.cycleId = '';
      up(l);
    };
    (S.harvestSacLogs || []).forEach(l => fix(l, upsertHarvestActivityForSac));
    (S.cottonPickings || []).forEach(l => fix(l, upsertHarvestActivityForCotton));
    m.sacEntitlementV2 = true; changed = true;
  }
  if(!m.tubewellPaidByV1) {
    // Tubewell costs had no payer, so they never reached the partner balance
    (S.activities || []).forEach(a => { if(a.source === 'tubewellLog' && !a.paidBy) a.paidBy = 'owner'; });
    m.tubewellPaidByV1 = true; changed = true;
  }
  if((!m.khataV1 || !m.khataV2 || !m.khataPartyDirectionsV3) && typeof khRunMigration === 'function') {
    const beforeKhata = JSON.stringify(S);
    await khRunMigration();
    khataChanged = JSON.stringify(S) !== beforeKhata;
  }
  if(!m.harvestSpanV1) {
    refreshCycleHarvestState();
    m.harvestSpanV1 = true; changed = true;
  }
  if(!m.unitsModuleV1) {
    // Farm-wide units list: registers each item's old single purchase pack as a unit. No stock or cost is touched.
    if(typeof UNITS !== 'undefined') { UNITS.ensureState(S); UNITS.migrate(S); }
    m.unitsModuleV1 = true; changed = true;
  }
  if(changed || khataChanged) { save(); if(typeof _afmFlushPendingSave === 'function') await _afmFlushPendingSave(); }
}

function migrateAuxiliaryLogsToLedger() {
  if(S.singleEntryLedgerV1) return;
  let changed = false;
  (S.cycleCostLog||[]).forEach(l => {
    if(hasLedgerSource('cycleCostLog', l.id)) return;
    const cycle = (S.cycles||[]).find(c => c.id === l.cycleId);
    const type = activityTypeFromCostCategory(l.category);
    const fields = cycle ? [...cycle.fields] : [];
    const note = [l.item, l.supplier, l.note].filter(Boolean).join(' - ');
    if(hasSimilarLedgerActivity(type, l.date, Number(l.amount)||0, cycle?.crop || '', fields, l.item)) return;
    S.activities.unshift({
      id: uid(),
      type,
      fields,
      crop: cycle?.crop || '',
      cycleId: cycle?.id || '',
      amount: Number(l.amount)||0,
      unit: 'money', isMoney: true,
      date: l.date || todayStr(),
      note,
      ownerPct: 50,
      partnerPct: 50,
      laborPartnerOnly: false,
      laborOwnerOnly: false,
      paidBy: 'owner',
      source: 'cycleCostLog',
      sourceId: l.id,
    });
    changed = true;
  });
  (S.wxActionLog||[]).forEach(l => {
    if(hasLedgerSource('wxActionLog', l.id)) return;
    const type = activityTypeFromWeatherAction(l.actionType);
    const fields = splitFieldText(l.fields);
    if(hasSimilarLedgerActivity(type, l.date, Number(l.cost)||0, l.crop || '', fields, l.action || l.actionType || l.trigger || '')) return;
    S.activities.unshift({
      id: uid(),
      type,
      fields,
      crop: l.crop || '',
      amount: Number(l.cost)||0,
      unit: 'money', isMoney: true,
      date: l.date || todayStr(),
      note: l.action || l.actionType || l.trigger || '',
      ownerPct: 50,
      partnerPct: 50,
      laborPartnerOnly: false,
      laborOwnerOnly: false,
      paidBy: 'owner',
      weatherTrigger: l.trigger || '',
      weatherActionType: l.actionType || '',
      weatherConditions: l.conditions || '',
      weatherOutcome: l.outcome || '',
      source: 'wxActionLog',
      sourceId: l.id,
    });
    changed = true;
  });
  S.singleEntryLedgerV1 = true;
  if(changed) save();
}

// ================================================================
// DASHBOARD — live from ledger data
// ================================================================
function openSeasonSummaryDetails(kind) {
  const season = afmSelectedReportSeason();
  const side = kind === 'owner' ? 'owner' : 'partner';
  const label = kind === 'revenue' ? 'Farm revenue' : kind === 'owner' ? 'Your net share' : 'Partner net share';
  const activities = afmActivitiesForReportSeason(season).filter(activity => afmIsMoneyActivity(activity)
    && (kind !== 'revenue' || activity.type === 'Sale'));
  const rows = activities.map(activity => {
    const amount = Number(activity.amount) || 0;
    const impact = kind === 'revenue' ? amount : (activity.type === 'Sale' ? 1 : -1) * shareAmount(activity, side);
    const payer = activity.paidBy === 'owner' ? 'Paid/received by You'
      : activity.paidBy === 'partner' ? `Paid/received by ${(S.partners || []).find(p => String(p.id) === String(activity.paidByPartnerId || activity.partnerId))?.name || 'Partner'}`
        : activity.paidBy === 'split' ? 'Split payment' : '';
    return {activity, amount, impact, payer};
  }).filter(row => Math.abs(row.impact) >= 0.005)
    .sort((a, b) => String(b.activity.date || '').localeCompare(String(a.activity.date || '')));
  const total = afmRoundMoney(rows.reduce((sum, row) => sum + row.impact, 0));
  const seasonLabel = season === 'all' ? 'All seasons' : season;
  document.getElementById('generic-modal-title').textContent = `${label} · ${seasonLabel}`;
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="settlement-detail-card"><div class="settlement-detail-heading">${label}: ${fmtRs(total)}</div>
      <div class="settlement-detail-muted">${kind === 'revenue' ? 'Gross sale transactions included in this season.' : 'Sales are added and expense shares are deducted. This is a profit share, not the partner settlement balance.'}</div>
    </div>
    ${rows.length ? rows.map(({activity, amount, impact, payer}) => `<div class="settlement-item">
      <div style="display:flex;justify-content:space-between;gap:8px"><b>${esc(activity.type || 'Transaction')}${activity.crop ? ' · ' + esc(activity.crop) : ''}</b><b>${impact < 0 ? '-' : '+'}${fmtRs(Math.abs(impact))}</b></div>
      <div style="font-size:12px;color:var(--g4);margin-top:3px">${fmtDate(activity.date)}${activity.fields?.length ? ' · ' + esc(activity.fields.join(', ')) : ''}${payer ? ' · ' + esc(payer) : ''}</div>
      ${kind !== 'revenue' ? `<div style="font-size:12px;color:var(--g4);margin-top:3px">Transaction total: ${fmtRs(amount)} · ${activity.type === 'Sale' ? 'share added' : 'share deducted'}</div>` : ''}
      ${activity.note ? `<div style="font-size:12px;margin-top:3px">${esc(activity.note)}</div>` : ''}
    </div>`).join('') : '<div class="settlement-detail-muted">No matching transactions in this season.</div>'}
    <button class="btn-s" onclick="closeGenericModal()">Close</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function renderDash() {
  const season = afmRenderReportSeasonFilters();
  const fin = farmFinancialSummary(afmActivitiesForReportSeason(season));

  const el = id => document.getElementById(id);
  if(el('dash-season-label')) el('dash-season-label').textContent = `Season Overview — ${season === 'all' ? 'All seasons' : season}`;
  if(el('dash-total-rev')) el('dash-total-rev').textContent = fin.rev>0 ? fmtRs(fin.rev) : fmtRs(0);
  if(el('dash-owner-share')) el('dash-owner-share').textContent = fmtRs(fin.ownerNet);
  if(el('dash-partner-share')) el('dash-partner-share').textContent = fmtRs(fin.partnerNet);
  if(typeof bankRenderDashboardBalance === 'function') bankRenderDashboardBalance();
  renderDashboardOps();

  renderBackupBanner();
  if(typeof renderKhataDashCard === 'function') renderKhataDashCard();
  // Alerts — dynamic
  const alertEl = el('dash-alerts');
  if(alertEl) {
    const alerts = [];
    const today = new Date(); today.setHours(0,0,0,0);
    if(typeof INPUT_PURCHASES!=='undefined') {
      const incompletePurchases=INPUT_PURCHASES.listIncomplete();
      if(incompletePurchases) alerts.push({type:'info',text:`${incompletePurchases} input purchase detail${incompletePurchases===1?'':'s'} incomplete`,sub:'Add quantity and price details in Market Prices. Incomplete entries do not affect stock or price quotes.',page:'market',filter:''});
      const priceRound=INPUT_PURCHASES.marketRoundStatus();
      if(priceRound.stale) alerts.push({type:'danger',text:'Market Price Round overdue — forecasts may be stale',sub:`${priceRound.missed} weekly round(s) were missed. Verify prices for upcoming plans in Market Prices.`,page:'market',filter:''});
    }

    // Last irrigation per field
    S.fields.forEach(f => {
      const irrActs = S.activities.filter(a => a.type==='Irrigation' && afmFieldIdsFor(a).includes(String(f.id))).sort((a,b)=>b.date.localeCompare(a.date));
      if(irrActs.length) {
        const last = new Date(irrActs[0].date+'T00:00:00');
        const days = Math.round((today-last)/(1000*60*60*24));
        if(days>=8) alerts.push({type:'', text:`No irrigation logged in ${days} days`, sub:`${esc(f.name)} · Review crop stage, root-zone moisture, rainfall and water quality before deciding.`, page:'ledger', filter:'irrigation'});
      }
    });

    // Last spray
    const sprayActs = S.activities.filter(a=>a.type==='Spray').sort((a,b)=>b.date.localeCompare(a.date));
    if(sprayActs.length) {
      const last = new Date(sprayActs[0].date+'T00:00:00');
      const days = Math.round((today-last)/(1000*60*60*24));
      if(days>=10) alerts.push({type:'', text:`Last spray logged ${days} days ago`, sub:`${esc(sprayActs[0].fields.join(', '))} · Re-scout and check a region-valid threshold before considering any action.`, page:'ledger', filter:'Spray'});
    }

    // Harvest-ready cycles
    S.cycles.filter(c=>c.status==='harvesting').forEach(c => {
      const harvestDate = c.harvest ? new Date(c.harvest+'T00:00:00') : null;
      const daysLeft = harvestDate ? Math.round((harvestDate-today)/(1000*60*60*24)) : null;
      alerts.push({type:'info', text:`${esc(c.emoji)} ${esc(c.crop)} — harvest window${daysLeft!==null?' in '+daysLeft+' days':''}`, sub:`${esc(c.fields.join(', '))} · Est. ${c.targetYield} Maund`, page:'cycles', filter:''});
    });

    // Planned cycles starting soon
    S.cycles.filter(c=>c.status==='planned'&&c.start).forEach(c => {
      const startDate = new Date(c.start+'T00:00:00');
      const daysLeft = Math.round((startDate-today)/(1000*60*60*24));
      if(daysLeft>=0 && daysLeft<=14) alerts.push({type:'info', text:`${esc(c.emoji)} ${esc(c.crop)} planting in ${daysLeft} days`, sub:`${esc(c.fields.join(', '))} · Plan fertilizer & seed`, page:'cycles', filter:''});
    });

    // Overdue & due-soon reminders
    (S.reminders||[]).filter(r=>!r.done&&r.dueDate).forEach(r => {
      const due = new Date(r.dueDate+'T00:00:00');
      const daysLeft = Math.round((due-today)/(1000*60*60*24));
      if(daysLeft<=3) alerts.push({type:daysLeft<0?'danger':'', text:`⏰ ${esc(r.title)}`, sub:daysLeft<0?`Overdue by ${Math.abs(daysLeft)} day(s)`:`Due in ${daysLeft} day(s)`, page:'nb', filter:''});
    });

    // Khata: overdue parties, EMIs and loan due dates
    if(typeof khAlertItems === 'function') khAlertItems().forEach(x => alerts.push(x));

    // Inventory — expiry alerts (within 30 days) and low stock
    (S.inventory||[]).filter(i=>i.status!=='finished').forEach(i => {
      if(i.expiry) {
        const exp = new Date(i.expiry+'T00:00:00');
        const days = Math.round((exp-today)/(1000*60*60*24));
        if(days<=30) alerts.push({type:days<0?'danger':'', text:`🧴 ${esc(i.name)} ${days<0?'EXPIRED':'expiring in '+days+'d'}`, sub:`${esc(i.category)} · ${i.qty} ${esc(i.unit||'')} remaining`, page:'inventory', filter:''});
      }
      if(i.qty!==null&&i.minQty&&i.qty<=i.minQty) alerts.push({type:'', text:`📦 Low stock: ${esc(i.name)}`, sub:`${i.qty} ${esc(i.unit||'')} left (min: ${i.minQty})`, page:'inventory', filter:''});
    });

    if(!alerts.length) {
      alertEl.innerHTML = '<div style="padding:10px 4px;font-size:13px;color:var(--g4)">✅ No alerts — all fields up to date.</div>';
    } else {
      const dotColor = {danger:'var(--rd)', '':'var(--am)', info:'var(--bl)'};
      alertEl.innerHTML = alerts.map(a => `<div class="alert-item ${a.type}" style="cursor:pointer" onclick="applyAlertFilter(${jsq(a.page)},${jsq(a.filter)})"><div style="width:8px;height:8px;border-radius:50%;background:${dotColor[a.type]||dotColor['']};flex-shrink:0;margin-top:3px"></div><div><div class="alert-text">${a.text}</div><div class="alert-field">${a.sub}</div></div></div>`).join('');
    }
  }

  // Partner balance widget
  const balWidget = el('dash-balance-widget');
  if(balWidget) {
    const partners = S.partners || [];
    if(partners.length > 1) {
      const rows = partners.map(p => {
        const balance = calcPartnerBalance(p.id), abs = Math.abs(balance);
        const label = abs < 1 ? 'Settled' : balance > 0 ? `Owes you ${fmtRs(abs)}` : `You owe ${fmtRs(abs)}`;
        const color = abs < 1 ? 'var(--gm)' : balance > 0 ? 'var(--bl)' : 'var(--rd)';
        return `<div onclick="event.stopPropagation();setSettlementPartner(${jsq(p.id)});showPage('settlement')" style="display:flex;justify-content:space-between;gap:8px;padding:5px 0;color:${color};font-size:12px"><b>${esc(p.name)}</b><span>${label}</span></div>`;
      }).join('');
      balWidget.innerHTML = `<div style="background:var(--bll);border-radius:12px;padding:11px 14px"><div style="font-size:12px;color:var(--g4);text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px">Partner Balances · tap a partner to settle</div>${rows}</div>`;
    } else {
      const partnerId = partners[0]?.id;
      const balance = calcPartnerBalance(partnerId || undefined);
      const absBalance = Math.abs(balance);
      const partnerName = afmPartnerLabel(partnerId);
      if(absBalance < 1) {
        balWidget.innerHTML = `<div style="background:var(--gp);border-radius:12px;padding:11px 14px;display:flex;align-items:center;justify-content:space-between"><div><div style="font-size:12px;color:var(--g4);text-transform:uppercase;letter-spacing:.5px">Partner Balance</div><div style="font-size:15px;font-weight:700;color:var(--gm);margin-top:2px">✅ Fully Settled</div></div><div style="font-size:12px;color:var(--gl)">View →</div></div>`;
      } else if(balance > 0) {
        balWidget.innerHTML = `<div style="background:var(--bll);border-radius:12px;padding:11px 14px;display:flex;align-items:center;justify-content:space-between"><div><div style="font-size:12px;color:var(--g4);text-transform:uppercase;letter-spacing:.5px">Partner Balance</div><div style="font-size:15px;font-weight:700;color:var(--bl);margin-top:2px">🤝 ${esc(partnerName)} owes you <span style="color:var(--gd)">${fmtRs(absBalance)}</span></div></div><div style="font-size:12px;color:var(--bl)">Settle →</div></div>`;
      } else {
        balWidget.innerHTML = `<div style="background:var(--rl);border-radius:12px;padding:11px 14px;display:flex;align-items:center;justify-content:space-between"><div><div style="font-size:12px;color:var(--g4);text-transform:uppercase;letter-spacing:.5px">Partner Balance</div><div style="font-size:15px;font-weight:700;color:var(--rd);margin-top:2px">🧑 You owe ${esc(partnerName)} <span style="color:var(--gd)">${fmtRs(absBalance)}</span></div></div><div style="font-size:12px;color:var(--rd)">Settle →</div></div>`;
      }
    }
  }

  // Active cycles
  const cycleEl = el('dash-active-cycles');
  if(cycleEl) {
    const active = S.cycles.filter(c=>c.status!=='completed'&&c.status!=='planned');
    if(!active.length) {
      cycleEl.innerHTML = '<div style="text-align:center;padding:16px;color:var(--g4);font-size:13px">No active crops. <span style="color:var(--gl);cursor:pointer" onclick="showPage(\'cycles\')">Add a cycle →</span></div>';
    } else {
      cycleEl.innerHTML = active.map(c => {
        const s=new Date(c.start+'T00:00:00'),e2=new Date(c.harvest+'T00:00:00'),now=new Date();
        const pct=(c.start&&c.harvest)
          ? Math.max(0,Math.min(100,Math.round((now-s)/(e2-s)*100)))
          : 0;
        const live = getCycleProfitability(c);
        const hasLedger = live.rev > 0 || live.exp > 0 || live.harvestMnd > 0;
        const displayCost = hasLedger ? live.exp : c.totalCost;
        const displayOwnerNet = hasLedger ? live.ownerNet : c.ownerProfit;
        return `<div class="cycle-card" style="margin-bottom:8px"><div class="cc-head"><div><div class="cc-crop">${esc(c.emoji)} ${esc(c.crop)}</div><div class="cc-field">${esc((c.fields||[]).join(', '))}</div></div><div class="cc-status ${STATUS_CLASS[c.status]}">${STATUS_LABEL[c.status]}</div></div><div class="pdates"><span>${fmtDate(c.start)}</span><span>Est. ${fmtDate(c.harvest)}</span></div><div class="pbar"><div class="pf" style="width:${pct}%"></div></div><div class="cc-meta"><div><div class="cmv">${hasLedger&&live.harvestMnd?live.harvestMnd:c.targetYield} Mnd</div><div class="cml">${hasLedger&&live.harvestMnd?'Ledger':'Est.'} Yield</div></div><div><div class="cmv">${fmtRs(displayCost||0)}</div><div class="cml">Ledger Cost</div></div><div><div class="cmv">${fmtRs(displayOwnerNet||0)}</div><div class="cml">Owner Net</div></div></div></div>`;
      }).join('');
    }
  }
}


// ================================================================
// GRAIN STOCK + CUSTODY (who holds the harvested grain)
// ================================================================
const GRAIN_HELD_OWNER = ['Owner/Home','Send Home Pending'];

// ---- Seed and grain expenses in kg (see seed-grain.js) -------------------------------------------------------
// A harvest entry keeps its full weight. Seed returned to a contributor and grain expenses paid in kind are
// listed on the entry as grainDeductions [{entryId, kg}] so settlement can return seed and split only the remainder.
function afmGrossKg(a) {
  const k = Number(a && a.kg);
  if(k > 0) return k;
  return Math.round((Number(a && a.amount) || 0) * AFM_KG_PER_MAUND * 1000) / 1000;
}
function afmDeductionList(a) {
  return Array.isArray(a && a.grainDeductions) ? a.grainDeductions.filter(d => d && d.entryId && Number(d.kg) > 0) : [];
}
function afmSeedReturns(a) {
  const entries = new Map((S.grainEntries || []).filter(e => e && e.kind === 'seed').map(e => [String(e.id), e]));
  return afmDeductionList(a).map(d => {
    const entry = entries.get(String(d.entryId));
    return entry ? {partyId: String(entry.partnerId || 'owner'), kg: Number(d.kg)} : null;
  }).filter(Boolean);
}
function afmDeductedKg(a) {
  const sum = afmDeductionList(a).reduce((n, d) => n + Number(d.kg), 0);
  return Math.round(Math.min(afmGrossKg(a), sum) * 1000) / 1000;
}
function afmNetKg(a) { return Math.round((afmGrossKg(a) - afmDeductedKg(a)) * 1000) / 1000; }

// One key per crop cycle (or per crop when the harvest has no cycle). Grain stock, settlement positions and the
// seed / grain-expense account all group by it, so they can never disagree about which heap an entry belongs to.
function afmGrainKeyOf(a) {
  const cyc = findCycleForActivity(a);
  const cropId = afmCropIdFor(a);
  const cropKey = cropId ? `id:${cropId}` : a.cropReferenceUnresolved ? `unresolved:${a.id||a.sourceId||'unknown'}` : `label:${a.crop||'Unknown'}`;
  return {cyc: cyc || null, cropId, key: cyc ? 'c:' + cyc.id : 'k:' + cropKey};
}

// Split one Harvest entry (in Maund) into where the grain is now
function grainBucket(a) {
  const total = Number(a.amount) || 0;
  const sold = Math.min(total, Number(a.soldQty) || 0);
  const taken = Math.min(total - sold, afmDeductedKg(a) / AFM_KG_PER_MAUND);   // seed handed back / grain expenses
  const rest = total - sold - taken;
  const al = a.allocation || 'Unassigned';
  const out = {total, sold, taken, ownerHeld:0, partnerHeld:0, stored:0, unassigned:0};
  if(GRAIN_HELD_OWNER.includes(al)) out.ownerHeld = rest;
  else if(al === 'Partner') out.partnerHeld = rest;
  else if(al === 'Store') out.stored = rest;
  else out.unassigned = rest;
  afmSeedReturns(a).forEach(r => {
    if(r.partyId === 'owner') out.ownerHeld += r.kg / AFM_KG_PER_MAUND;
    else out.partnerHeld += r.kg / AFM_KG_PER_MAUND;
  });
  return out;
}

// One row per crop cycle (or per crop when there is no cycle)
function grainStockRows() {
  const map = {};
  (S.activities || []).filter(a => a.type === 'Harvest' && a.unit === 'Maund' && Number(a.amount) > 0).forEach(a => {
    const {cyc, cropId, key} = afmGrainKeyOf(a);
    if(!map[key]) map[key] = {
      key, cycle: cyc || null, crop: cyc ? cyc.crop : (a.crop || 'Unknown'),
      cropId:cyc?afmCropIdFor(cyc):cropId,
      label: cyc ? `${cyc.emoji || ''} ${cyc.crop} - ${(cyc.fields || []).join('+')}`.trim() : (a.crop || 'Unknown'),
      total:0, sold:0, taken:0, ownerHeld:0, partnerHeld:0, stored:0, unassigned:0,
      ownerPct: cyc ? arrangementOwnerPct(cyc.id) : 50,
    };
    const b = grainBucket(a);
    ['total','sold','taken','ownerHeld','partnerHeld','stored','unassigned'].forEach(k => { map[key][k] += b[k]; });
  });
  return Object.values(map).sort((x, y) => y.total - x.total);
}

function grainRateFor(row) {
  let manual = Number(S.grainRates && S.grainRates[row.key]);
  // Retain old crop-name rates only when that crop name is unique in Master Data.
  if(!(manual>0)&&row.cropId&&S.grainRates) {
    const matches=(S.crops||[]).filter(c=>String(c.id)===String(row.cropId)||afmRefKey(c.name)===afmRefKey(row.crop));
    if(matches.length===1) manual=Number(S.grainRates['k:'+(row.crop||'Unknown')]);
  }
  if(manual > 0) return {rate: manual, src: 'set by you'};
  if(row.cycle && row.sold > 0) {
    const rev = getCycleProfitability(row.cycle).rev;
    if(rev > 0) return {rate: Math.round(rev / row.sold), src: 'average sale rate'};
  }
  return {rate: 0, src: 'none'};
}

// A Partner Split (harvestDist with offsetBalance) only covers grain of the SAME crop cycle. Matching on crop +
// fields alone let last season's split mark this season's grain as "already counted" and silently zero its settlement.
function afmPartnerSplitCovers(d, cropId, targetFieldIds, cycle) {
  if(!cropId || afmCropIdFor(d) !== cropId) return false;
  if(cycle) {
    const known = d.cycleId && (S.cycles || []).some(c => String(c.id) === String(d.cycleId));
    const dCycleId = known ? d.cycleId : (typeof findCycleForActivity === 'function' ? (findCycleForActivity(d) || {}).id : '');
    if(dCycleId && String(dCycleId) !== String(cycle.id)) return false;
  }
  const hasFieldScope = !!((d.fieldIds || []).length || (d.fields || []).length || d.fieldId || d.field);
  if(!hasFieldScope) return !d.fieldReferenceUnresolved && !(d.unresolvedFieldRefs || []).length;
  const distFieldIds = afmFieldIdsFor(d);
  return targetFieldIds.length > 0 && distFieldIds.length > 0 && targetFieldIds.every(id => distFieldIds.includes(id));
}

function setGrainRate(keyEnc, v) {
  if(!S.grainRates) S.grainRates = {};
  S.grainRates[decodeURIComponent(keyEnc)] = parseFloat(v) || 0;
  save(); renderSettlementPage(); renderDashIfActive();
}

function grainStockPanelHtml(cropFilter) {
  const rows = grainStockRows().filter(r => cropFilter === 'all' || r.crop === cropFilter);
  if(!rows.length) return '';
  const cell = v => `<td style="padding:6px 5px;text-align:right">${v ? round1(v) : '-'}</td>`;
  return `<div style="font-size:12px;font-weight:700;color:var(--g7);margin:6px 0">📦 Grain Stock (Maund)</div>
    <div style="overflow-x:auto;border:1px solid var(--g2);border-radius:10px;margin-bottom:10px">
    <table style="width:100%;border-collapse:collapse;font-size:12px">
      <thead><tr style="background:var(--g1);color:var(--g4)"><th style="padding:6px 8px;text-align:left">Crop / Cycle</th><th style="padding:6px 5px;text-align:right">Total</th><th style="padding:6px 5px;text-align:right">Sold</th><th style="padding:6px 5px;text-align:right">Seed / exp.</th><th style="padding:6px 5px;text-align:right">Stored</th><th style="padding:6px 5px;text-align:right">You</th><th style="padding:6px 5px;text-align:right">Partner</th><th style="padding:6px 5px;text-align:right">Open</th></tr></thead>
      <tbody>${rows.map(r => `<tr style="border-top:1px solid var(--g1)"><td style="padding:6px 8px;font-weight:600">${esc(r.label)}</td>${cell(r.total)}${cell(r.sold)}${cell(r.taken)}${cell(r.stored)}${cell(r.ownerHeld)}${cell(r.partnerHeld)}${cell(r.unassigned)}</tr>`).join('')}</tbody>
    </table></div>
    <div style="font-size:12px;color:var(--g4);margin-bottom:8px">Open = not yet allocated to You, Partner, Store or Sale. Seed / exp. = grain handed back as seed or paid as a grain expense (see Seed &amp; Grain in the Ledger). Allocate sacs in the register to close the gap.</div>`;
}

function hdPrefillFromRegister() {
  const cropId = document.getElementById('hd-crop')?.value || '';
  const fieldIds = [...(document.getElementById('hd-fields')?.selectedOptions || [])].map(o => o.value);
  let own = 0, par = 0;
  (S.activities || []).filter(a => a.type === 'Harvest' && a.unit === 'Maund' && (!cropId || afmCropIdFor(a,S) === cropId) && (!fieldIds.length || activityHasFieldOverlap(a,{fieldIds}))).forEach(a => {
    const b = grainBucket(a); own += b.ownerHeld; par += b.partnerHeld;
  });
  if(!own && !par) { toast('No allocated sacs found for this crop/field in the register'); return; }
  document.getElementById('hd-unit').value = 'Maund';
  document.getElementById('hd-total').value = Math.round((own + par) * 100) / 100;
  document.getElementById('hd-owner').value = Math.round(own * 100) / 100;
  document.getElementById('hd-partner').value = Math.round(par * 100) / 100;
  hdCalcShares();
  toast('Filled from the Harvest Register (grain handed out only)');
}

// ================================================================
// PARTNER BALANCE ENGINE
// ================================================================
// Returns positive = partner owes owner; negative = owner owes partner
function calcPartnerBalance(partnerId) {
  const partnerIds = partnerId ? [String(partnerId)] : (S.partners || []).map(p => String(p.id));
  let balance = 0;
  if(partnerIds.length) {
    partnerIds.forEach(pid => {
      (S.activities || []).forEach(a => { balance += afmActivityBalanceContribution(a, pid); });
      (S.settlements || []).forEach(s => {
        if(s.reversedBy || s.reversalOf) return;
        if(s.partnerTransfer) {
          if(!s.harvestTransfer) balance += Number(s.partnerTransfer.balanceEffects?.[pid]) || 0;
          return;
        }
        if(s.harvestTransfer) return;
        if(String(afmSettlementPartnerId(s) || '') !== pid) return;
        const applied = afmSettlementAllocatedAmount(s, pid, S);
        if(s.from === 'partner') balance -= applied;
        else if(s.from === 'owner') balance += applied;
      });
      (S.partnerAdjustments || []).forEach(adjustment => {
        if(String(adjustment.partnerId || '') === pid && !adjustment.voidedAt) balance += Number(adjustment.amount) || 0;
      });
    });
    return Math.round(balance * 100) / 100;
  }

  // Compatibility for farms without a configured partner record.
  (S.activities || []).forEach(a => { balance += afmActivityBalanceContribution(a); });
  (S.settlements || []).forEach(s => {
    if(s.reversedBy || s.reversalOf || s.partnerTransfer) return;
    if(s.harvestTransfer) return;
    const applied = afmSettlementAllocatedAmount(s, '', S);
    if(s.from === 'partner') balance -= applied;
    else if(s.from === 'owner') balance += applied;
  });
  return Math.round(balance * 100) / 100;
}

function getUnsettledItems(partnerId) {
  const selectedId = partnerId || (S.partners || [])[0]?.id || '';
  return afmSettlementItemsForPartner(selectedId).filter(r => r.remainingAmount > 0.005);
}
let _settlePartnerId = '';
function setSettlementPartner(id) { _settlePartnerId = id || ''; renderSettlementPage(); }

function renderSettlementPage() {
  if(_settlePartnerId && !(S.partners||[]).some(p => String(p.id) === String(_settlePartnerId))) _settlePartnerId = '';
  if(!_settlePartnerId) _settlePartnerId = afmPrimaryPartnerId();
  const selectedPartnerId = _settlePartnerId;
  const balance = calcPartnerBalance(selectedPartnerId || undefined);
  const absBalance = Math.abs(balance);
  const partnerName = (S.partners||[]).find(p => String(p.id) === String(selectedPartnerId))?.name || 'Partner';
  const partnerSelect = (S.partners||[]).length > 1
    ? `<label style="display:flex;align-items:center;gap:8px;margin:10px 0 0;color:#fff;font-size:12px">Partner <select class="fsel" style="max-width:220px" onchange="setSettlementPartner(this.value)">${S.partners.map(p=>`<option value="${esc(p.id)}" ${String(p.id)===String(selectedPartnerId)?'selected':''}>${esc(p.name)}</option>`).join('')}</select></label>` : '';

  // Balance card
  const balCard = document.getElementById('settlement-balance-card');
  if(balCard) {
    if(absBalance < 1) {
      balCard.style.background = 'linear-gradient(135deg,#1a3a1a,#2d5a27)';
      balCard.innerHTML = `<div style="color:#fff;font-size:13px;opacity:.7">Net Balance · ${esc(partnerName)}</div><div style="color:#fff;font-size:26px;font-weight:700;margin-top:4px">✅ Settled</div><div style="color:rgba(255,255,255,.6);font-size:12px;margin-top:2px">No outstanding balance with ${esc(partnerName)}</div>${partnerSelect}`;
    } else if(balance > 0) {
      balCard.style.background = 'linear-gradient(135deg,#1565c0,#1976d2)';
      balCard.innerHTML = `<div style="color:rgba(255,255,255,.7);font-size:13px">Net Balance · ${esc(partnerName)}</div><div style="color:#fff;font-size:26px;font-weight:700;margin-top:4px">${fmtRs(absBalance)}</div><div style="color:rgba(255,255,255,.8);font-size:13px;margin-top:3px">🤝 ${esc(partnerName)} owes <b>you</b></div>${partnerSelect}`;
    } else {
      balCard.style.background = 'linear-gradient(135deg,#6a1a1a,#b71c1c)';
      balCard.innerHTML = `<div style="color:rgba(255,255,255,.7);font-size:13px">Net Balance · ${esc(partnerName)}</div><div style="color:#fff;font-size:26px;font-weight:700;margin-top:4px">${fmtRs(absBalance)}</div><div style="color:rgba(255,255,255,.8);font-size:13px;margin-top:3px">🧑 <b>You</b> owe ${esc(partnerName)}</div>${partnerSelect}`;
    }
  }

  // Unsettled items
  const itemsEl = document.getElementById('settlement-items-list');
  if(itemsEl) {
    const allItems = getUnsettledItems(selectedPartnerId);
    const items = allItems;
    if(!items.length) {
      itemsEl.innerHTML = '<div style="text-align:center;padding:20px;font-size:13px;color:var(--g4)">No tracked transactions yet.<br>Add "Paid By" when recording expenses.</div>';
    } else {
      itemsEl.innerHTML = items.map(a => {
        const ownerAmt = shareAmount(a, 'owner');
        const partnerAmt = afmPartnerShareAmount(a, selectedPartnerId);
        let balanceNote = '';
        if(a.itemKind !== 'activity') {
          balanceNote = a.settlementFrom === 'partner'
            ? `<span style="color:var(--bl)">${esc(partnerName)} owes you ${fmtRs(a.remainingAmount)}</span>`
            : `<span style="color:var(--rd)">You owe ${esc(partnerName)} ${fmtRs(a.remainingAmount)}</span>`;
        } else if(a.type === 'Sale') {
           if(a.paidBy === 'owner') balanceNote = `<span style="color:var(--rd)">You hold ${esc(partnerName)}'s ${fmtRs(partnerAmt)}</span>`;
          else balanceNote = `<span style="color:var(--bl)">${esc(partnerName)} holds your ${fmtRs(ownerAmt)}</span>`;
        } else {
          if(a.paidBy === 'owner') balanceNote = `<span style="color:var(--bl)">${esc(a.partnerName)} owes you ${fmtRs(partnerAmt)}</span>`;
          else balanceNote = `<span style="color:var(--rd)">You owe ${esc(partnerName)} ${fmtRs(ownerAmt)}</span>`;
        }
        const badge = a.itemKind !== 'activity' ? `<span class="paid-badge paid-split">${a.itemKind === 'yield' ? 'Priced yield' : 'Correction'}</span>`
          : a.paidBy === 'owner' ? '<span class="paid-badge paid-you">You paid</span>' : '<span class="paid-badge paid-partner">Partner paid</span>';
        const settled = a.settledAmount > 0 ? `<div style="font-size:12px;color:var(--gm);margin-top:4px">${a.settlementStatus==='settled'?'✅ Settled':'◐ Partially settled'} · ${fmtRs(a.settledAmount)} applied</div>` : '';
        return `<div class="settlement-item"><div style="display:flex;justify-content:space-between;align-items:center"><span style="font-weight:600;font-size:13px">${esc(a.type)}${badge}</span><span style="font-size:13px;font-weight:700">Open ${fmtRs(a.remainingAmount)}</span></div><div style="font-size:12px;color:var(--g4);margin-top:2px">${esc((a.fields||[]).join(', '))} · ${fmtDate(a.date)} · ${esc(a.partnerName)}</div><div style="font-size:12px;margin-top:5px">${balanceNote}</div>${settled}</div>`;
      }).join('');
    }
  }

  renderSettlementGrain();

  // Yield Distributions
  const yieldEl = document.getElementById('settlement-yield-list');
  if(yieldEl) {
    const dists = (S.harvestDist || []).slice().sort((a,b) => b.date.localeCompare(a.date));
    if(!dists.length) {
      yieldEl.innerHTML = '<div style="text-align:center;padding:12px;font-size:13px;color:var(--g4)">No yield distributions logged yet.</div>';
    } else {
      yieldEl.innerHTML = dists.map(d => {
        const my = d.mainYield || {};
        const partnerRatio = selectedPartnerId ? afmYieldPartnerRatio(d, selectedPartnerId, S) : 1;
        const selectedPartnerTakes = Math.round((Number(my.partnerTakes)||0) * partnerRatio * 100) / 100;
        const balLine = `<div style="font-size:12px;color:var(--g4);margin-top:4px">Grain distribution only — this rate does not change the money balance. Record an actual sale in the Harvest Register to add proceeds to the money ledger.</div>`;
        const bpLine = (d.byproducts||[]).length > 0
          ? `<div style="font-size:12px;color:var(--g4);margin-top:2px">By-products: ${d.byproducts.map(bp=>`${esc(bp.name)} ${bp.ownerTakes||0}+${Math.round((Number(bp.partnerTakes)||0)*partnerRatio*100)/100} ${esc(bp.unit||'')}`).join(', ')}</div>` : '';
        return `<div class="settlement-item"><div style="display:flex;justify-content:space-between;align-items:center"><span style="font-weight:600;font-size:13px">🌾 ${esc(d.crop||'Harvest')} · ${esc((d.fields||[]).join(', '))}</span><span style="font-size:12px;color:var(--g4)">${esc(d.cycleId ? 'Cycle linked' : '')}</span></div><div style="font-size:12px;color:var(--g4);margin-top:2px">${fmtDate(d.date)} · Total: ${my.total||0} ${esc(my.unit||'Maund')}</div><div style="font-size:12px;margin-top:4px">You took <b>${my.ownerTakes||0}</b> · ${esc(partnerName)} took <b>${selectedPartnerTakes}</b>${Number(my.agreedPrice)<0?' · Invalid negative reference rate — edit and correct':Number(my.agreedPrice)>0?` · Reference rate: ${fmtRs(my.agreedPrice)}/${esc(my.unit||'Mnd')}`:''}${my.priceDisputed?' <span style="color:#856404">(disputed)</span>':''}</div>${bpLine}${balLine}${d.notes?`<div style="font-size:12px;color:var(--g4);margin-top:3px">${esc(d.notes)}</div>`:''}<div class="settlement-actions"><button class="btn-s" onclick="openHarvestDistDetails(${jsq(d.id)})">Details</button><button class="btn-s" onclick="openHarvestDistModal(${jsq(d.id)})">Edit</button><button class="btn-s danger" onclick="deleteHarvestDist(${jsq(d.id)})">Delete</button></div></div>`;
      }).join('');
    }
  }

  // Settlement payments
  const paymentsEl = document.getElementById('settlement-payments-list');
  if(paymentsEl) {
    const pays = (S.settlements || []).slice().reverse();
    if(!pays.length) {
      paymentsEl.innerHTML = '<div style="text-align:center;padding:12px;font-size:13px;color:var(--g4)">No settlement payments recorded.</div>';
    } else {
      paymentsEl.innerHTML = pays.map(s => {
        const paymentPartner = afmSettlementPartnerLabel(s);
        const fromLabel = s.partnerTransfer
          ? `${s.reversalOf ? 'Reversal · ' : ''}${esc(pcoPartyName(s.partnerTransfer.fromId))} → ${esc(pcoPartyName(s.partnerTransfer.toId))}`
          : s.harvestTransfer
            ? `${esc(pcoPartyName(s.harvestTransfer.fromId))} → ${esc(pcoPartyName(s.harvestTransfer.toId))}`
          : s.from === 'owner' ? `You → ${esc(paymentPartner)}` : `${esc(paymentPartner)} → You`;
        const allocations = (s.allocations || []).filter(a => Number(a.amount) > 0);
        const detail = s.harvestTransfer ? 'Physical grain transfer · no money balance effect'
          : s.reversalOf ? `Reversal of settlement ${esc(s.reversalOf)}`
          : s.partnerTransfer ? 'Direct partner-to-partner settlement'
          : `${allocations.length} item${allocations.length===1?'':'s'} allocated${Number(s.balanceOffsetAmount)>0?` · ${fmtRs(s.balanceOffsetAmount)} applied to overall balance`:Number(s.unallocatedAmount)>0?` · ${fmtRs(s.unallocatedAmount)} unallocated`:''}`;
        const batchLabel = s.batchId ? ' · Part of split settlement' : '';
        const method = s.method ? ` · ${esc(s.method)}` : '';
        const transfer = s.harvestTransfer ? ` · ${round1(Math.abs(s.harvestTransfer.kg))} kg from ${esc((S.harvestLots||[]).find(l=>String(l.id)===String(s.harvestTransfer.lotId))?.name||'harvest lot')}` : '';
        const reversed = s.reversedBy ? ' · Reversed' : s.reversalOf ? ' · Reversal' : '';
        const editAction = s.harvestTransfer || s.reversedBy || s.reversalOf ? ''
          : s.method || s.correctionId || s.partnerTransfer
            ? `<button class="btn-s" onclick="pcoOpenSettlementEdit(${jsq(s.id)})">Edit</button>`
            : `<button class="btn-s" onclick="openSettlementModal(${jsq(s.id)})">Edit</button>`;
        const reverseAction = s.harvestTransfer && !s.reversedBy && !s.reversalOf
          ? `<button class="btn-s danger" onclick="pcoReverseHarvestSettlement(${jsq(s.id)})">Reverse harvest</button>` : '';
        const deleteAction = !s.method && !s.correctionId && !s.partnerTransfer && !s.harvestTransfer && !s.reversedBy && !s.reversalOf
          ? `<button class="btn-s danger" onclick="deleteSettlement(${jsq(s.id)})">Delete</button>` : '';
        return `<div class="sett-pay-card"><div class="sett-pay-content"><div style="font-size:13px;font-weight:600">${fromLabel} · ${s.harvestTransfer ? `${round1(Math.abs(s.harvestTransfer.kg))} kg` : fmtRs(s.amount)}${method}${reversed}</div><div style="font-size:12px;color:var(--g4)">${fmtDate(s.date)} · ${detail}${batchLabel}${transfer}${s.note?' · '+esc(s.note):''}</div></div><div class="settlement-actions"><button class="btn-s" onclick="openSettlementDetails(${jsq(s.id)})">Details</button>${editAction}${reverseAction}${deleteAction}</div></div>`;
      }).join('');
    }
  }
  if(typeof pcoRenderSettlementPanels === 'function') pcoRenderSettlementPanels();
}

let _editSettId = null;
function openSettlementDetails(id) {
  const settlement = (S.settlements || []).find(s => String(s.id) === String(id));
  if(!settlement) { toast('Settlement payment not found'); return; }
  const partnerName = afmSettlementPartnerLabel(settlement);
  const batchPayments = settlement.batchId
    ? (S.settlements || []).filter(payment => String(payment.batchId) === String(settlement.batchId)) : [];
  const direction = settlement.harvestTransfer
    ? `${esc(pcoPartyName(settlement.harvestTransfer.fromId))} transferred grain to ${esc(pcoPartyName(settlement.harvestTransfer.toId))}`
    : settlement.partnerTransfer
    ? `${esc(pcoPartyName(settlement.partnerTransfer.fromId))} → ${esc(pcoPartyName(settlement.partnerTransfer.toId))}${settlement.harvestTransfer ? ' grain transfer' : ' money settlement'}`
    : settlement.from === 'owner' ? `You paid ${esc(partnerName)}` : `${esc(partnerName)} paid you`;
  const allocations = (settlement.allocations || []).map(allocation => {
    const activity = (S.activities || []).find(a => String(a.id) === String(allocation.activityId));
    const distribution = (S.harvestDist || []).find(d => String(d.id) === String(allocation.distributionId));
    const adjustment = (S.partnerAdjustments || []).find(a => String(a.id) === String(allocation.adjustmentId));
    const label = activity ? `${activity.type || 'Transaction'} · ${activity.note || activity.crop || activity.fields?.join(', ') || ''}`
      : distribution ? `${distribution.crop || 'Crop'} yield distribution`
        : adjustment ? `Balance correction · ${adjustment.note || ''}`
          : `Unmatched allocation ${allocation.activityId || allocation.distributionId || allocation.adjustmentId || 'unknown'}`;
    return `<div class="settlement-detail-row"><span>${esc(label)}</span><b>${fmtRs(allocation.amount)}</b></div>`;
  }).join('') || '<div class="settlement-detail-muted">No transaction-level allocations.</div>';
  const khataEntries = (S.khataEntries || []).filter(e => String(e.settlementId || '') === String(settlement.id)
    || (settlement.khataEntryIds || []).some(entryId => String(entryId) === String(e.id)));
  const harvest = settlement.harvestTransfer
    ? `<div class="settlement-detail-row"><span>Harvest lot</span><b>${esc((S.harvestLots || []).find(l => String(l.id) === String(settlement.harvestTransfer.lotId))?.name || 'Lot not found')}</b></div><div class="settlement-detail-row"><span>Physical grain transferred</span><b>${round1(Math.abs(settlement.harvestTransfer.kg))} kg · no PKR value</b></div>`
    : '';
  const direct = settlement.partnerTransfer
    ? `<div class="settlement-detail-row"><span>From</span><b>${esc(pcoPartyName(settlement.partnerTransfer.fromId))}</b></div><div class="settlement-detail-row"><span>To</span><b>${esc(pcoPartyName(settlement.partnerTransfer.toId))}</b></div>`
    : '';
  const khata = khataEntries.length
    ? `<div class="settlement-detail-label">Linked Khata entries</div>${khataEntries.map(e => `<div class="settlement-detail-row"><span>${esc((S.khataParties || []).find(p => String(p.id) === String(e.partyId))?.name || 'Khata account')} · ${e.sign > 0 ? 'You gave' : 'You received'}</span><b>${fmtRs(e.amount)}</b></div>`).join('')}`
    : '';
  const batchSummary = batchPayments.length > 1
    ? `<div class="settlement-detail-label">Split settlement · ${fmtRs(batchPayments.reduce((sum, payment) => sum + (Number(payment.amount) || 0), 0))} money total</div>${batchPayments.map(payment => `<div class="settlement-detail-row"><span>${esc(payment.method || 'Settlement')}</span><b>${payment.harvestTransfer ? `${round1(Math.abs(payment.harvestTransfer.kg))} kg · no PKR value` : fmtRs(payment.amount)}</b></div>`).join('')}`
    : '';
  const reversal = settlement.reversedBy
    ? `<div class="settlement-detail-warning">Reversed by settlement ${esc(settlement.reversedBy)}. Original record is retained.</div>`
    : settlement.reversalOf
      ? `<div class="settlement-detail-warning">Reversal of settlement ${esc(settlement.reversalOf)}.</div>` : '';
  const canEdit = !settlement.harvestTransfer && !settlement.reversedBy && !settlement.reversalOf;
  const editAction = canEdit
    ? `<button class="btn-p" onclick="${settlement.method || settlement.correctionId || settlement.partnerTransfer ? `pcoOpenSettlementEdit(${jsq(settlement.id)})` : `openSettlementModal(${jsq(settlement.id)})`}">Edit payment</button>` : '';
  const reverseAction = settlement.harvestTransfer && !settlement.reversedBy && !settlement.reversalOf
    ? `<button class="btn-s danger" onclick="pcoReverseHarvestSettlement(${jsq(settlement.id)})">Reverse harvest transfer</button>` : '';
  document.getElementById('generic-modal-title').textContent = 'Settlement Payment Details';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="settlement-detail-card"><div class="settlement-detail-heading">${direction}</div>
      <div class="settlement-detail-row"><span>Date</span><b>${esc(fmtDate(settlement.date))}</b></div>
      <div class="settlement-detail-row"><span>Method</span><b>${esc(settlement.method || 'Manual payment')}</b></div>
      ${settlement.harvestTransfer ? '' : `<div class="settlement-detail-row"><span>Amount</span><b>${fmtRs(settlement.amount)}</b></div>`}
      ${Number(settlement.balanceOffsetAmount) ? `<div class="settlement-detail-row"><span>Balance adjustment</span><b>${fmtRs(settlement.balanceOffsetAmount)}</b></div>` : ''}
      ${Number(settlement.unallocatedAmount) ? `<div class="settlement-detail-row"><span>Unallocated</span><b>${fmtRs(settlement.unallocatedAmount)}</b></div>` : ''}
      ${direct}${harvest}${batchSummary}
      <div class="settlement-detail-label">Transaction allocations</div>${allocations}
      ${khata}
      ${settlement.correctionId ? `<div class="settlement-detail-row"><span>Linked correction</span><b>${esc(settlement.correctionId)}</b></div>` : ''}
      ${settlement.note ? `<div class="settlement-detail-label">Note</div><div class="settlement-detail-muted">${esc(settlement.note)}</div>` : ''}
      ${reversal}
    </div>${editAction}${reverseAction}<button class="btn-s" onclick="closeGenericModal()">Close</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function openSettlementModal(id) {
  _editSettId = id || null;
  const s = id ? (S.settlements||[]).find(x=>x.id===id) : null;
  const partnerId = s ? (s.partnerId || '') : (_settlePartnerId || afmPrimaryPartnerId());
  const balance = calcPartnerBalance(partnerId || undefined);
  const defaultFrom = balance < 0 ? 'owner' : 'partner';
  const partnerName = (S.partners||[]).find(p => String(p.id) === String(partnerId))?.name || 'Partner';
  const balanceStr = balance > 0
    ? `${esc(partnerName)} owes you ${fmtRs(Math.abs(balance))}`
    : balance < 0
    ? `You owe ${esc(partnerName)} ${fmtRs(Math.abs(balance))}`
    : 'No outstanding balance';
  document.getElementById('generic-modal-title').textContent = id ? 'Edit Settlement' : 'Record Settlement Payment';
  document.getElementById('generic-modal-body').innerHTML = `
    <div style="background:var(--bll);border-radius:8px;padding:9px 12px;margin-bottom:12px;font-size:13px;color:var(--bl)">
      Current balance: <b>${balanceStr}</b>
    </div>
    <div class="fg"><label class="fl">Partner account</label><select class="fsel" id="sett-partner" onchange="updateSettlementAllocationPreview()">${(S.partners||[]).length>1?`<option value="" ${partnerId?'':'selected'} disabled>Choose the partner this payment belongs to</option>`:''}${(S.partners||[]).map(p=>`<option value="${esc(p.id)}" ${String(p.id)===String(partnerId)?'selected':''}>${esc(p.name)}</option>`).join('')}</select></div>
    <div class="fg"><label class="fl">Who paid?</label>
      <select class="fsel" id="sett-from" onchange="updateSettlementAllocationPreview()">
        <option value="partner" ${(s?.from||defaultFrom)==='partner'?'selected':''}>🤝 ${esc(partnerName)} paid you</option>
        <option value="owner" ${(s?.from||defaultFrom)==='owner'?'selected':''}>🧑 You paid ${esc(partnerName)}</option>
      </select>
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">Amount (${esc(afmCurrencyLabel())})</label><input class="fi" type="number" id="sett-amount" value="${s?.amount||''}" placeholder="${Math.abs(balance)||'0'}" oninput="updateSettlementAllocationPreview()"></div>
      <div class="fg"><label class="fl">Date</label><input class="fi" type="date" id="sett-date" value="${s?.date||todayStr()}"></div>
    </div>
    <div id="sett-allocation-preview" style="background:var(--g1);border-radius:8px;padding:9px 12px;margin-bottom:10px;font-size:12px;color:var(--g7)"></div>
    <div class="fg"><label class="fl">Note</label><input class="fi" id="sett-note" value="${esc(s?.note||'')}" placeholder="Cash / Transfer / Partial..."></div>
    <button class="btn-p mt8" onclick="saveSettlement()">💾 ${id?'Update':'Save Payment'}</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
  updateSettlementAllocationPreview();
}

function updateSettlementAllocationPreview() {
  const el = document.getElementById('sett-allocation-preview');
  if(!el) return;
  const partnerSelect = document.getElementById('sett-partner');
  const partnerId = partnerSelect ? partnerSelect.value : (_settlePartnerId || afmPrimaryPartnerId());
  if(!partnerId && (S.partners||[]).length > 1) { el.textContent = 'Choose which partner this payment belongs to before allocating it.'; return; }
  const from = document.getElementById('sett-from')?.value || 'partner';
  const amount = Math.max(0, Number(document.getElementById('sett-amount')?.value) || 0);
  const open = afmSettlementItemsForPartner(partnerId, _editSettId).filter(r => r.settlementFrom === from && r.remainingAmount > 0.005);
  const plan = afmPlanSettlementAllocations(partnerId, from, amount, _editSettId);
  const allocated = plan.allocations.reduce((sum, a) => sum + a.amount, 0);
  el.textContent = `${open.length} open item(s). This payment will apply ${fmtRs(allocated)} from oldest first${plan.unallocatedAmount ? `; ${fmtRs(plan.unallocatedAmount)} will remain unallocated` : ''}. Partial payments are supported.`;
}

function saveSettlement() {
  const amount = afmValidAmount(document.getElementById('sett-amount').value);
  if(!amount) { toast('⚠️ Enter an amount above zero'); return; }
  const selectedPartner = document.getElementById('sett-partner')?.value || '';
  const partnerId = selectedPartner || ((S.partners||[]).length === 1 ? afmPrimaryPartnerId() : '');
  if(!partnerId && (S.partners||[]).length > 1) { toast('⚠️ Choose the partner for this payment'); return; }
  const from = document.getElementById('sett-from').value;
  const planned = afmPlanSettlementAllocations(partnerId, from, amount, _editSettId);
  const existing = _editSettId ? (S.settlements || []).find(x => String(x.id) === String(_editSettId)) : null;
  const rec = {
    ...(existing || {}),
    id: _editSettId || uid(),
    partnerId,
    from,
    amount,
    date: document.getElementById('sett-date').value || todayStr(),
    note: document.getElementById('sett-note').value.trim(),
    allocations: planned.allocations,
    unallocatedAmount: planned.unallocatedAmount,
  };
  if(existing?.bankTransactionId) {
    rec.balanceOffsetAmount = Math.max(0, afmRoundMoney(amount - planned.allocations.reduce((sum, item) => sum + (Number(item.amount) || 0), 0)));
    rec.unallocatedAmount = 0;
    if(typeof bankSyncLinkedSettlement === 'function' && !bankSyncLinkedSettlement(rec)) {
      toast('⚠️ This linked bank payment cannot be changed. Unreconcile it or edit the payment from the bank statement.');
      return;
    }
  }
  if(!S.settlements) S.settlements = [];
  if(_editSettId) S.settlements = S.settlements.map(x=>x.id===_editSettId?rec:x);
  else S.settlements.push(rec);
  save(); closeGenericModal(); renderSettlementPage(); renderDash();
  if(existing?.bankTransactionId) {
    if(typeof bankRenderPage === 'function') bankRenderPage();
    if(typeof bankRenderDashboardBalance === 'function') bankRenderDashboardBalance();
  }
  toast(`✅ Payment recorded · ${planned.allocations.length} item(s) allocated`); _editSettId = null;
}

function deleteSettlement(id) {
  const linked = (S.settlements || []).find(settlement => String(settlement.id) === String(id));
  if(linked?.bankTransactionId) {
    if(typeof bankDeleteTransaction === 'function') bankDeleteTransaction(linked.bankTransactionId);
    else toast('Delete this settlement from its linked bank transaction.');
    return;
  }
  if(!confirm('Delete this settlement record?')) return;
  S.settlements = (S.settlements||[]).filter(x=>String(x.id)!==String(id));
  save(); renderSettlementPage(); renderDash(); toast('Deleted');
}

// ================================================================
// YIELD DISTRIBUTION
// ================================================================
let _hdBpCount = 0;
let _editHarvestDistId = '';

function openHarvestDistModal(id) {
  const existing = id ? (S.harvestDist || []).find(d => String(d.id) === String(id)) : null;
  if(id && !existing) { toast('Yield distribution not found'); return; }
  _editHarvestDistId = existing ? String(existing.id) : '';
  _hdBpCount = 0;
  const partnerName = afmPartnerLabel();
  const today = todayStr();
  const cropId = existing?.cropId || afmCropIdFor(existing || {});
  const selectedFieldIds = new Set((existing?.fieldIds || []).map(String));
  if(existing && !selectedFieldIds.size) (existing.fields || []).forEach(name => {
    const field = (S.fields || []).find(f => String(f.name) === String(name));
    if(field) selectedFieldIds.add(String(field.id));
  });
  const cropOpts = S.crops.map(c=>`<option value="${esc(c.id)}" ${String(c.id)===String(cropId)?'selected':''}>${esc(c.name)}</option>`).join('');
  const fieldOpts = S.fields.map(f=>`<option value="${esc(f.id)}" ${selectedFieldIds.has(String(f.id))?'selected':''}>${esc(f.name)}</option>`).join('');
  document.getElementById('generic-modal-title').textContent = existing ? 'Edit Yield Distribution' : '🌾 Log Yield Distribution';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="frow">
      <div class="fg"><label class="fl">Crop</label><select class="fsel" id="hd-crop" onchange="hdCalcShares()">${cropOpts}</select></div>
      <div class="fg"><label class="fl">Date</label><input class="fi" type="date" id="hd-date" value="${esc(existing?.date || today)}"></div>
    </div>
    <div class="fg"><label class="fl">Field(s)</label><select class="fsel" id="hd-fields" multiple style="height:72px" onchange="hdCalcShares()">${fieldOpts}</select></div>
    <button class="btn-s" style="width:100%;margin:0 0 6px" onclick="hdPrefillFromRegister()">⬇ Fill from Harvest Register</button>
    <div style="background:var(--gp);border-radius:9px;padding:12px;margin:10px 0 4px">
      <div style="font-weight:700;font-size:13px;color:var(--gm);margin-bottom:8px">📦 Main Yield</div>
      <div class="frow">
        <div class="fg"><label class="fl">Total Yield</label><input class="fi" type="number" id="hd-total" value="${existing?.mainYield?.total ?? ''}" placeholder="0" oninput="hdCalcShares()"></div>
        <div class="fg"><label class="fl">Unit</label><select class="fsel" id="hd-unit">${['Maund','Kg','Bag'].map(unit=>`<option ${String(existing?.mainYield?.unit || 'Maund')===unit?'selected':''}>${unit}</option>`).join('')}</select></div>
      </div>
      <div class="frow">
        <div class="fg"><label class="fl">🧑 You take</label><input class="fi" type="number" id="hd-owner" value="${existing?.mainYield?.ownerTakes ?? ''}" placeholder="0" oninput="hdCalcShares()"></div>
        <div class="fg"><label class="fl">🤝 ${esc(partnerName)} takes</label><input class="fi" type="number" id="hd-partner" value="${existing?.mainYield?.partnerTakes ?? ''}" placeholder="0" oninput="hdCalcShares()"></div>
      </div>
      <div id="hd-share-info" style="font-size:12px;color:var(--g4);margin-top:3px"></div>
      <div class="frow" style="margin-top:8px">
        <div class="fg"><label class="fl">Reference rate (Rs/unit)</label><input class="fi" type="number" min="0" step="any" id="hd-price" value="${existing?.mainYield?.agreedPrice ?? ''}" placeholder="0" oninput="hdCalcShares()"></div>
        <div class="fg" style="display:flex;align-items:flex-end;padding-bottom:4px"><label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-size:12px"><input type="checkbox" id="hd-disputed" ${existing?.mainYield?.priceDisputed?'checked':''} style="width:16px;height:16px" onchange="hdCalcShares()"> Price disputed?</label></div>
      </div>
      <div style="font-size:12px;color:var(--g4);margin-top:6px">Yield quantities and reference rates are separate from money settlement. Record an actual sale in the Harvest Register to add proceeds to the money ledger.</div>
    </div>
    <div style="font-weight:700;font-size:13px;color:var(--g5);margin:8px 0 4px">🌿 By-products (straw / husk / stalks)</div>
    <div id="hd-bp-list"></div>
    <button class="btn-s" style="width:100%;margin-bottom:10px" onclick="hdAddByproduct()">+ Add By-product</button>
    <div class="fg" style="margin-bottom:4px">
      <label style="display:flex;align-items:center;gap:8px;cursor:pointer">
        <input type="checkbox" id="hd-offset" checked style="width:18px;height:18px;accent-color:var(--gm)">
        <span style="font-size:13px">Include in grain entitlement comparison</span>
      </label>
    </div>
    <div class="fg"><label class="fl">Notes</label><input class="fi" id="hd-notes" placeholder="Any disagreement, arrangement..."></div>
    <button class="btn-p mt8" onclick="saveHarvestDist()">💾 ${existing?'Update':'Save'} Distribution</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
  document.getElementById('hd-offset').checked = existing ? existing.offsetBalance !== false : true;
  document.getElementById('hd-notes').value = existing?.notes || '';
  (existing?.byproducts || []).forEach(bp => hdAddByproduct(bp));
  hdCalcShares();
}

function openHarvestDistDetails(id) {
  const d = (S.harvestDist || []).find(item => String(item.id) === String(id));
  if(!d) { toast('Yield distribution not found'); return; }
  const main = d.mainYield || {};
  const partnerName = afmPartnerLabel();
  const byproducts = (d.byproducts || []).map(bp => `<div class="settlement-detail-row"><span>${esc(bp.name)} · ${esc(bp.unit || '')}<small>Total ${bp.total || 0} · You ${bp.ownerTakes || 0} · ${esc(partnerName)} ${bp.partnerTakes || 0}${bp.priceDisputed?' · Price disputed':''}</small></span><b>${Number(bp.agreedPrice) < 0 ? 'Invalid negative rate — edit and correct' : Number(bp.agreedPrice) > 0 ? `${fmtRs(bp.agreedPrice)} / unit` : 'No rate'}</b></div>`).join('')
    || '<div class="settlement-detail-muted">No by-products recorded.</div>';
  document.getElementById('generic-modal-title').textContent = 'Yield Distribution Details';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="settlement-detail-card">
      <div class="settlement-detail-heading">${esc(d.crop || 'Harvest')} · ${esc((d.fields || []).join(', ') || 'No fields selected')}</div>
      <div class="settlement-detail-row"><span>Date</span><b>${esc(fmtDate(d.date))}</b></div>
      <div class="settlement-detail-row"><span>Cycle</span><b>${esc(d.cycleId ? (S.cycles || []).find(c => String(c.id) === String(d.cycleId))?.name || d.cycleId : 'Not linked')}</b></div>
      <div class="settlement-detail-row"><span>Main yield total</span><b>${main.total || 0} ${esc(main.unit || 'Maund')}</b></div>
      <div class="settlement-detail-row"><span>You took</span><b>${main.ownerTakes || 0} ${esc(main.unit || 'Maund')}</b></div>
      <div class="settlement-detail-row"><span>${esc(partnerName)} took</span><b>${main.partnerTakes || 0} ${esc(main.unit || 'Maund')}</b></div>
      <div class="settlement-detail-row"><span>Reference rate</span><b>${Number(main.agreedPrice) < 0 ? 'Invalid negative rate — edit and correct' : Number(main.agreedPrice) > 0 ? `${fmtRs(main.agreedPrice)} / ${esc(main.unit || 'Maund')}` : 'Not set'}${main.priceDisputed?' · Disputed':''}</b></div>
      <div class="settlement-detail-label">By-products</div>${byproducts}
      <div class="settlement-detail-row"><span>Grain entitlement comparison</span><b>${d.offsetBalance ? 'Included' : 'Excluded'}</b></div>
      <div class="settlement-detail-muted">Yield quantities and reference rates are separate from money settlement. Record an actual sale in the Harvest Register to add proceeds to the money ledger.</div>
      ${d.notes ? `<div class="settlement-detail-label">Notes</div><div class="settlement-detail-muted">${esc(d.notes)}</div>` : ''}
    </div>
    <button class="btn-p" onclick="openHarvestDistModal(${jsq(d.id)})">Edit distribution</button>
    <button class="btn-s" onclick="closeGenericModal()">Close</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function hdCalcShares() {
  const total = parseFloat(document.getElementById('hd-total')?.value)||0;
  const ownerT = parseFloat(document.getElementById('hd-owner')?.value)||0;
  const partnerT = parseFloat(document.getElementById('hd-partner')?.value)||0;
  const unit = document.getElementById('hd-unit')?.value||'Maund';
  const infoEl = document.getElementById('hd-share-info');
  if(infoEl && total > 0) {
    const sum = ownerT + partnerT;
    const diff = +(total - sum).toFixed(2);
    infoEl.textContent = diff === 0 ? '✅ Accounts for full yield' : diff > 0 ? `⚠️ ${diff} ${unit} unaccounted` : `⚠️ ${Math.abs(diff)} ${unit} over-allocated`;
  }
}

function hdAddByproduct(existing) {
  _hdBpCount++;
  const i = _hdBpCount;
  const partnerName = afmPartnerLabel();
  const units = ['Trolley','Bundle','Maund','Kg','Bag'];
  if(existing?.unit && !units.includes(existing.unit)) units.push(existing.unit);
  const div = document.createElement('div');
  div.id = `hd-bp-${i}`;
  div.dataset.byproductId = existing?.id || '';
  div.style.cssText = 'background:var(--g1);border-radius:9px;padding:10px;margin-bottom:8px;position:relative';
  div.innerHTML = `
    <button onclick="document.getElementById('hd-bp-${i}').remove()" style="position:absolute;top:6px;right:8px;background:none;border:none;color:var(--rd);font-size:16px;cursor:pointer">✕</button>
    <div class="frow">
      <div class="fg"><label class="fl">By-product</label><input class="fi" id="hd-bp-name-${i}" value="${esc(existing?.name || '')}" placeholder="Wheat Straw / Mung Husk..."></div>
      <div class="fg"><label class="fl">Unit</label><select class="fsel" id="hd-bp-unit-${i}">${units.map(unit=>`<option ${String(existing?.unit || 'Trolley')===unit?'selected':''}>${esc(unit)}</option>`).join('')}</select></div>
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">Total</label><input class="fi" type="number" id="hd-bp-total-${i}" value="${existing?.total ?? ''}" placeholder="0"></div>
      <div class="fg"><label class="fl">🧑 You take</label><input class="fi" type="number" id="hd-bp-owner-${i}" value="${existing?.ownerTakes ?? ''}" placeholder="0"></div>
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">🤝 ${esc(partnerName)} takes</label><input class="fi" type="number" id="hd-bp-partner-${i}" value="${existing?.partnerTakes ?? ''}" placeholder="0"></div>
      <div class="fg"><label class="fl">Reference rate (Rs/unit)</label><input class="fi" type="number" min="0" step="any" id="hd-bp-price-${i}" value="${existing?.agreedPrice ?? ''}" placeholder="0 if given free"></div>
    </div>
    <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-size:12px;margin-top:4px"><input type="checkbox" id="hd-bp-disputed-${i}" ${existing?.priceDisputed?'checked':''} style="width:15px;height:15px"> Rate disputed?</label>`;
  document.getElementById('hd-bp-list').appendChild(div);
}

function saveHarvestDist() {
  const total = parseFloat(document.getElementById('hd-total').value)||0;
  if(!total) { toast('⚠️ Enter total yield'); return; }
  const mainRateText = document.getElementById('hd-price').value.trim();
  const mainRate = Number(mainRateText);
  if(mainRateText && (!Number.isFinite(mainRate) || mainRate < 0)) { toast('Enter a non-negative reference rate'); return; }
  const previous = _editHarvestDistId ? (S.harvestDist || []).find(d => String(d.id) === String(_editHarvestDistId)) : null;
  if(_editHarvestDistId && !previous) { toast('Yield distribution no longer exists'); return; }
  const fieldIds = Array.from(document.getElementById('hd-fields').selectedOptions).map(o=>o.value);
  const fields = fieldIds.map(id => S.fields.find(f => String(f.id) === String(id))?.name).filter(Boolean);
  const cropId = document.getElementById('hd-crop').value || previous?.cropId || '';
  const crop = S.crops.find(c => String(c.id) === String(cropId))?.name || previous?.crop || '';
  const date = document.getElementById('hd-date').value||todayStr();
  const cycle = findCycleForActivity({fieldIds, fields, cropId, crop, date});
  // Collect byproducts
  const byproducts = [];
  for(let i=1; i<=_hdBpCount; i++) {
    const nameEl = document.getElementById(`hd-bp-name-${i}`);
    if(!nameEl) continue;
    const rateText = document.getElementById(`hd-bp-price-${i}`)?.value.trim() || '';
    const rate = Number(rateText);
    if(rateText && (!Number.isFinite(rate) || rate < 0)) { toast(`Enter a non-negative reference rate for ${nameEl.value.trim() || 'the by-product'}`); return; }
    byproducts.push({
      id: document.getElementById(`hd-bp-${i}`)?.dataset.byproductId || uid(),
      name: nameEl.value.trim()||'By-product',
      unit: document.getElementById(`hd-bp-unit-${i}`)?.value||'Bundle',
      total: parseFloat(document.getElementById(`hd-bp-total-${i}`)?.value)||0,
      ownerTakes: parseFloat(document.getElementById(`hd-bp-owner-${i}`)?.value)||0,
      partnerTakes: parseFloat(document.getElementById(`hd-bp-partner-${i}`)?.value)||0,
      agreedPrice: rateText ? rate : 0,
      priceDisputed: document.getElementById(`hd-bp-disputed-${i}`)?.checked||false,
    });
  }
  const rec = Object.assign({}, previous || {}, {
    id: previous?.id || uid(),
    createdAt: previous?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    date,
    cropId,
    crop,
    fieldIds,
    fields,
    cycleId:cycle?.id || previous?.cycleId || '',
    ownerPct: arrangementOwnerPct(cycle?.id || previous?.cycleId, fields, crop, date),
    mainYield: {
      total,
      unit: document.getElementById('hd-unit').value,
      ownerTakes: parseFloat(document.getElementById('hd-owner').value)||0,
      partnerTakes: parseFloat(document.getElementById('hd-partner').value)||0,
      agreedPrice: mainRateText ? mainRate : 0,
      priceDisputed: document.getElementById('hd-disputed').checked,
    },
    byproducts,
    offsetBalance: document.getElementById('hd-offset').checked,
    notes: document.getElementById('hd-notes').value.trim(),
  });
  if(!S.harvestDist) S.harvestDist=[];
  if(previous) {
    const before = JSON.parse(JSON.stringify(previous));
    S.harvestDist = S.harvestDist.map(d => String(d.id) === String(previous.id) ? rec : d);
    if(typeof recordAuditTrail === 'function') recordAuditTrail('harvestDist', rec.id, 'edit', before, rec);
  } else {
    S.harvestDist.push(rec);
    if(typeof recordAuditTrail === 'function') recordAuditTrail('harvestDist', rec.id, 'create', null, rec);
  }
  _editHarvestDistId = '';
  save(); closeGenericModal(); renderSettlementPage(); renderDash();
  toast(previous ? '✅ Yield distribution updated' : '✅ Yield distribution saved');
}

function deleteHarvestDist(id) {
  if(!confirm('Delete this yield distribution?')) return;
  S.harvestDist = (S.harvestDist||[]).filter(x=>x.id!==id);
  save(); renderSettlementPage(); renderDash(); toast('Deleted');
}

// ================================================================
// HARVEST REGISTER - crop-neutral work, picker, sack and movement log
// ================================================================
let _editHarvestLogId = null;

const HARVEST_MODES = [
  'Sack / bag movement',
  'Picking / team weight',
  'Cutting / weighing',
  'Transport load',
  'Storage receipt',
  'Sale dispatch',
  'Other'
];
const HARVEST_UNITS = ['kg','maund','sac','bag','load','trolley','acre','day'];

function harvestDefaultMode(crop) {
  const c = String(crop||'').toLowerCase();
  if(c.includes('cotton')) return 'Picking / team weight';
  if(c.includes('maize')) return 'Cutting / weighing';
  if(c.includes('onion')) return 'Sack / bag movement';
  if(c.includes('wheat') || c.includes('rice') || c.includes('mung') || c.includes('mustard') || c.includes('canola') || c.includes('sesame') || c.includes('sunflower')) return 'Sack / bag movement';
  return 'Picking / team weight';
}

function harvestSacRange(log) {
  const prefix = String(log?.sacPrefix||'').trim().toUpperCase();
  const start = parseInt(log?.sacFrom, 10);
  const end = parseInt(log?.sacTo, 10);
  if(!prefix || !Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  return {prefix, start, end};
}

function harvestSacCount(log) {
  const explicit = parseFloat(log?.sacCount);
  if(explicit > 0) return explicit;
  const r = harvestSacRange(log);
  return r ? (r.end - r.start + 1) : 0;
}

function harvestTotalKg(log) {
  const explicit = parseFloat(log?.totalWeightKg);
  if(explicit > 0) return explicit;
  const sacs = harvestSacCount(log);
  const avg = parseFloat(log?.avgWeightKg) || 0;
  if(sacs > 0 && avg > 0) return sacs * avg;
  const qty = parseFloat(log?.quantity) || 0;
  const unit = String(log?.unit||'').toLowerCase();
  if(unit === 'kg') return qty;
  if(unit === 'maund') return qty * AFM_KG_PER_MAUND;
  return 0;
}

function harvestLaborCost(log) {
  const explicit = parseFloat(log?.laborCost);
  if(explicit > 0) return explicit;
  return (parseFloat(log?.quantity)||0) * (parseFloat(log?.rate)||0);
}

function harvestRangeOverlaps(a, b) {
  return a && b && a.prefix === b.prefix && a.start <= b.end && b.start <= a.end;
}

function findHarvestSacDuplicate(log) {
  const range = harvestSacRange(log);
  if(!range) return null;
  const fields = new Set(log.fields||[]);
  return (S.harvestLogs||[]).find(x => {
    if(x.id === log.id) return false;
    if((x.crop||'') !== (log.crop||'')) return false;
    const xr = harvestSacRange(x);
    if(!harvestRangeOverlaps(range, xr)) return false;
    const xFields = x.fields||[];
    return !fields.size || !xFields.length || xFields.some(f => fields.has(f));
  });
}

function harvestLedgerNote(log) {
  const bits = [`Harvest Register: ${log.mode}`];
  if(log.team) bits.push(log.team);
  if(log.quantity) bits.push(`${log.quantity} ${log.unit||''}`.trim());
  if(log.rate) bits.push(`@ ${fmtRs(log.rate)}/${log.unit||'unit'}`);
  const sacs = harvestSacCount(log);
  const range = harvestSacRange(log);
  if(sacs) bits.push(`${sacs} sacks${range?` ${range.prefix}-${String(range.start).padStart(3,'0')} to ${range.prefix}-${String(range.end).padStart(3,'0')}`:''}`);
  if(log.destination) bits.push(`to ${log.destination}`);
  if(log.slipNo) bits.push(`ref ${log.slipNo}`);
  if(log.note) bits.push(log.note);
  return bits.filter(Boolean).join(' - ');
}

// Renders the "Other Harvest Logs" (legacy) tab only. The Harvest Register page itself is renderHarvestRegister(), defined below.
function renderLegacyHarvestLogs() {
  if(!S.harvestLogs) S.harvestLogs = [];
  const listEl = document.getElementById('hr-list');
  if(!listEl) return;

  const cropSel = document.getElementById('hr-crop-filter');
  const fieldSel = document.getElementById('hr-field-filter');
  const prevCrop = cropSel?.value || 'all';
  const prevField = fieldSel?.value || 'all';
  if(cropSel) {
    const crops = [...new Set([...(S.crops||[]).map(c=>c.name), ...(S.harvestLogs||[]).map(l=>l.crop).filter(Boolean)])].sort();
    cropSel.innerHTML = '<option value="all">All crops</option>' + crops.map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join('');
    cropSel.value = [...cropSel.options].some(o=>o.value===prevCrop) ? prevCrop : 'all';
  }
  if(fieldSel) {
    fieldSel.innerHTML = '<option value="all">All fields</option>' + (S.fields||[]).map(f=>`<option value="${esc(f.name)}">${esc(f.name)}</option>`).join('');
    fieldSel.value = [...fieldSel.options].some(o=>o.value===prevField) ? prevField : 'all';
  }

  const cropFilter = cropSel?.value || 'all';
  const fieldFilter = fieldSel?.value || 'all';
  let logs = [...(S.harvestLogs||[])];
  if(cropFilter !== 'all') logs = logs.filter(l=>l.crop===cropFilter);
  if(fieldFilter !== 'all') logs = logs.filter(l=>(l.fields||[]).includes(fieldFilter));
  logs.sort((a,b)=>(b.date||'').localeCompare(a.date||''));

  const summaryEl = document.getElementById('hr-summary');
  if(summaryEl) {
    const totalKg = logs.reduce((s,l)=>s+harvestTotalKg(l),0);
    const totalSacs = logs.reduce((s,l)=>s+harvestSacCount(l),0);
    const labor = logs.reduce((s,l)=>s+harvestLaborCost(l),0);
    const openMoves = logs.filter(l=>l.destination && !l.receivedBy).length;
    summaryEl.innerHTML = `
      <div class="hr-stat"><div class="hr-stat-val">${logs.length}</div><div class="hr-stat-lbl">Entries</div></div>
      <div class="hr-stat"><div class="hr-stat-val">${Math.round(totalKg).toLocaleString()}</div><div class="hr-stat-lbl">Kg</div></div>
      <div class="hr-stat"><div class="hr-stat-val">${Math.round(totalKg/AFM_KG_PER_MAUND*10)/10}</div><div class="hr-stat-lbl">Maund</div></div>
      <div class="hr-stat"><div class="hr-stat-val">${totalSacs||0}</div><div class="hr-stat-lbl">Sacks</div></div>
      <div class="hr-stat ${openMoves?'hr-warn':''}"><div class="hr-stat-val">${openMoves}</div><div class="hr-stat-lbl">Open</div></div>
      <div class="hr-stat"><div class="hr-stat-val">${fmtRs(labor).replace(afmCurrencyLabel()+' ','')}</div><div class="hr-stat-lbl">Labor Rs</div></div>`;
  }

  if(!logs.length) {
    listEl.innerHTML = '<div style="text-align:center;padding:36px 16px;color:var(--g4)"><div style="font-size:36px">🌾</div><div style="font-size:14px;margin-top:8px">No harvest register entries yet.<br>Log daily picking, sacks, cutting, transport or storage movement.</div></div>';
    return;
  }

  listEl.innerHTML = logs.map(l => {
    const kg = harvestTotalKg(l);
    const mnd = kg ? Math.round(kg/AFM_KG_PER_MAUND*10)/10 : 0;
    const sacs = harvestSacCount(l);
    const range = harvestSacRange(l);
    const rangeText = range ? `${range.prefix}-${String(range.start).padStart(3,'0')} to ${range.prefix}-${String(range.end).padStart(3,'0')}` : '';
    const labor = harvestLaborCost(l);
    const moveText = [l.sourceLocation||'Field', l.destination].filter(Boolean).join(' → ');
    const handoff = [l.carriedBy?`Taken by ${l.carriedBy}`:'', l.receivedBy?`Received by ${l.receivedBy}`:''].filter(Boolean).join(' · ');
    const openBadge = l.destination && !l.receivedBy ? '<span class="hr-badge hr-badge-warn">Not received</span>' : '';
    const ledgerBadge = l.ledgerActivityId ? '<span class="hr-badge hr-badge-ledger">Ledger</span>' : '';
    return `<div class="hr-card">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">
        <div style="flex:1;min-width:0">
          <div style="font-size:14px;font-weight:800;color:var(--g7)">${esc(l.crop||'Harvest')} <span style="font-weight:600;color:var(--g4)">· ${fmtDate(l.date)}</span></div>
          <div style="font-size:12px;color:var(--g4);margin-top:2px">${esc((l.fields||[]).join(', '))}</div>
        </div>
        <div style="display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end">${openBadge}${ledgerBadge}</div>
      </div>
      <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:7px">
        <span class="hr-badge">${esc(l.mode||'Harvest')}</span>
        ${l.team?`<span class="hr-badge">${esc(l.team)}</span>`:''}
        ${kg?`<span class="hr-badge hr-badge-kg">${Math.round(kg).toLocaleString()} kg · ${mnd} mnd</span>`:''}
        ${sacs?`<span class="hr-badge hr-badge-sac">${sacs} sacks${rangeText?' · '+esc(rangeText):''}</span>`:''}
        ${labor?`<span class="hr-badge hr-badge-cost">${fmtRs(labor)}</span>`:''}
      </div>
      ${(moveText||handoff||l.vehicle||l.slipNo)?`<div style="font-size:12px;color:var(--g7);background:var(--g1);border-radius:7px;padding:7px 9px;margin-top:7px;line-height:1.5">${moveText?`<b>${esc(moveText)}</b>`:''}${handoff?`<br>${esc(handoff)}`:''}${l.vehicle?`<br>Vehicle: ${esc(l.vehicle)}`:''}${l.slipNo?` · Ref: ${esc(l.slipNo)}`:''}</div>`:''}
      ${l.note?`<div style="font-size:12px;color:var(--g4);margin-top:5px">${esc(l.note)}</div>`:''}
      <div style="display:flex;gap:6px;margin-top:8px">
        <button class="edit-btn" onclick="openHarvestLogModal(${jsq(l.id)})">Edit</button>
        <button class="del-btn" onclick="deleteHarvestLog(${jsq(l.id)})">Del</button>
      </div>
    </div>`;
  }).join('');
}

function openHarvestLogModal(id) {
  _editHarvestLogId = id || null;
  const l = id ? (S.harvestLogs||[]).find(x=>x.id===id) : null;
  const today = todayStr();
  const cropDefault = l?.crop || (S.crops?.[0]?.name || 'Cotton');
  const modeDefault = l?.mode || harvestDefaultMode(cropDefault);
  const cropOpts = (S.crops||[]).map(c=>`<option value="${esc(c.name)}" ${cropDefault===c.name?'selected':''}>${esc(c.name)}</option>`).join('');
  const fieldOpts = (S.fields||[]).map(f=>`<option value="${esc(f.name)}" ${(l?.fields||[]).includes(f.name)?'selected':''}>${esc(f.name)}</option>`).join('');
  document.getElementById('generic-modal-title').textContent = id ? 'Edit Harvest Register' : 'Log Harvest Work';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="frow">
      <div class="fg"><label class="fl">Crop</label><select class="fsel" id="hr-crop" onchange="hrApplyCropPreset()">${cropOpts}</select></div>
      <div class="fg"><label class="fl">Date</label><input class="fi" type="date" id="hr-date" value="${l?.date||today}"></div>
    </div>
    <div class="fg"><label class="fl">Field(s)</label><select class="fsel" id="hr-fields" multiple style="height:76px">${fieldOpts}</select></div>
    <div class="frow">
      <div class="fg"><label class="fl">Work / Movement Type</label><select class="fsel" id="hr-mode" onchange="this.dataset.touched='1'">${HARVEST_MODES.map(m=>`<option ${modeDefault===m?'selected':''}>${m}</option>`).join('')}</select></div>
      <div class="fg"><label class="fl">Team / Picker / Contractor</label><input class="fi" id="hr-team" value="${esc(l?.team||'')}" placeholder="e.g. Ashraf team"></div>
    </div>
    <div style="background:var(--gp);border-radius:9px;padding:10px 12px;margin-bottom:10px">
      <div style="font-size:12px;font-weight:800;color:var(--gm);margin-bottom:7px">Labor quantity and payable</div>
      <div class="frow">
        <div class="fg"><label class="fl">Quantity for labor</label><input class="fi" type="number" id="hr-qty" value="${l?.quantity||''}" placeholder="e.g. 520"></div>
        <div class="fg"><label class="fl">Unit</label><select class="fsel" id="hr-unit">${HARVEST_UNITS.map(u=>`<option ${((l?.unit)||'kg')===u?'selected':''}>${u}</option>`).join('')}</select></div>
      </div>
      <div class="frow">
        <div class="fg"><label class="fl">Rate (Rs/unit)</label><input class="fi" type="number" id="hr-rate" value="${l?.rate||''}" placeholder="e.g. 12"></div>
        <div class="fg"><label class="fl">Labor Cost Override</label><input class="fi" type="number" id="hr-labor-cost" value="${l?.laborCost||''}" placeholder="auto"></div>
      </div>
      <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:12px;color:var(--gm)"><input type="checkbox" id="hr-ledger" ${l?.ledgerActivityId?'checked':''} style="width:17px;height:17px;accent-color:var(--gm)"> Add/update labor cost in Ledger</label>
    </div>
    <div style="background:var(--g1);border-radius:9px;padding:10px 12px;margin-bottom:10px">
      <div style="font-size:12px;font-weight:800;color:var(--g7);margin-bottom:7px">Sack / weight register</div>
      <div class="frow">
        <div class="fg"><label class="fl">Sack Prefix</label><input class="fi" id="hr-sac-prefix" value="${esc(l?.sacPrefix||'')}" placeholder="e.g. WH"></div>
        <div class="fg"><label class="fl">Sack Count</label><input class="fi" type="number" id="hr-sac-count" value="${l?.sacCount||''}" placeholder="auto from range"></div>
      </div>
      <div class="frow">
        <div class="fg"><label class="fl">From #</label><input class="fi" type="number" id="hr-sac-from" value="${l?.sacFrom||''}" placeholder="1"></div>
        <div class="fg"><label class="fl">To #</label><input class="fi" type="number" id="hr-sac-to" value="${l?.sacTo||''}" placeholder="25"></div>
      </div>
      <div class="frow">
        <div class="fg"><label class="fl">Avg kg / sack</label><input class="fi" type="number" id="hr-avg-kg" value="${l?.avgWeightKg||''}" placeholder="50"></div>
        <div class="fg"><label class="fl">Total weight kg</label><input class="fi" type="number" id="hr-total-kg" value="${l?.totalWeightKg||''}" placeholder="weighbridge / scale"></div>
      </div>
    </div>
    <div style="background:var(--bll);border-radius:9px;padding:10px 12px;margin-bottom:10px">
      <div style="font-size:12px;font-weight:800;color:var(--bl);margin-bottom:7px">Movement and handover</div>
      <div class="frow">
        <div class="fg"><label class="fl">From</label><input class="fi" id="hr-source" value="${esc(l?.sourceLocation||'Field')}" placeholder="Field / dera / store"></div>
        <div class="fg"><label class="fl">Destination</label><input class="fi" id="hr-destination" value="${esc(l?.destination||'')}" placeholder="Mandi / store / partner"></div>
      </div>
      <div class="frow">
        <div class="fg"><label class="fl">Taken / Carried By</label><input class="fi" id="hr-carried" value="${esc(l?.carriedBy||'')}" placeholder="Partner / driver / team"></div>
        <div class="fg"><label class="fl">Received By</label><input class="fi" id="hr-received" value="${esc(l?.receivedBy||'')}" placeholder="Who confirmed receipt"></div>
      </div>
      <div class="frow">
        <div class="fg"><label class="fl">Vehicle</label><input class="fi" id="hr-vehicle" value="${esc(l?.vehicle||'')}" placeholder="tractor / loader / plate"></div>
        <div class="fg"><label class="fl">Slip / Ref #</label><input class="fi" id="hr-slip" value="${esc(l?.slipNo||'')}" placeholder="scale slip / gate pass"></div>
      </div>
    </div>
    <div class="fg"><label class="fl">Notes / promise / dispute</label><input class="fi" id="hr-note" value="${esc(l?.note||'')}" placeholder="e.g. Partner took 12 sacks, receipt pending"></div>
    <button class="btn-p mt8" onclick="saveHarvestLog()">Save Harvest Log</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function hrApplyCropPreset() {
  const mode = document.getElementById('hr-mode');
  if(!mode || mode.dataset.touched === '1') return;
  mode.value = harvestDefaultMode(document.getElementById('hr-crop')?.value || '');
}

function saveHarvestLog() {
  const prev = _editHarvestLogId ? (S.harvestLogs||[]).find(x=>x.id===_editHarvestLogId) : null;
  const fields = Array.from(document.getElementById('hr-fields').selectedOptions).map(o=>o.value);
  if(!fields.length) { toast('Select at least one field'); return; }
  const rec = {
    id: _editHarvestLogId || uid(),
    date: document.getElementById('hr-date').value || todayStr(),
    crop: document.getElementById('hr-crop').value,
    fields,
    mode: document.getElementById('hr-mode').value,
    team: document.getElementById('hr-team').value.trim(),
    quantity: parseFloat(document.getElementById('hr-qty').value)||0,
    unit: document.getElementById('hr-unit').value,
    rate: parseFloat(document.getElementById('hr-rate').value)||0,
    laborCost: parseFloat(document.getElementById('hr-labor-cost').value)||0,
    sacPrefix: document.getElementById('hr-sac-prefix').value.trim().toUpperCase(),
    sacFrom: document.getElementById('hr-sac-from').value,
    sacTo: document.getElementById('hr-sac-to').value,
    sacCount: parseFloat(document.getElementById('hr-sac-count').value)||0,
    avgWeightKg: parseFloat(document.getElementById('hr-avg-kg').value)||0,
    totalWeightKg: parseFloat(document.getElementById('hr-total-kg').value)||0,
    sourceLocation: document.getElementById('hr-source').value.trim(),
    destination: document.getElementById('hr-destination').value.trim(),
    carriedBy: document.getElementById('hr-carried').value.trim(),
    receivedBy: document.getElementById('hr-received').value.trim(),
    vehicle: document.getElementById('hr-vehicle').value.trim(),
    slipNo: document.getElementById('hr-slip').value.trim(),
    note: document.getElementById('hr-note').value.trim(),
    ledgerActivityId: prev?.ledgerActivityId || '',
    createdAt: prev?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  const dup = findHarvestSacDuplicate(rec);
  if(dup) { toast('Duplicate sack range overlaps an existing harvest log'); return; }

  const addLedger = document.getElementById('hr-ledger').checked;
  const laborCost = harvestLaborCost(rec);
  if(addLedger && laborCost > 0) {
    const ledgerId = rec.ledgerActivityId || uid();
    const actType = rec.mode === 'Transport load' ? 'Expense' : 'Labor (Shared)';
    const act = {
      id: ledgerId,
      type: actType,
      fields: rec.fields,
      crop: rec.crop,
      amount: Math.round(laborCost),
      unit: 'money', isMoney: true,
      date: rec.date,
      note: harvestLedgerNote(rec),
      ownerPct: 50,
      partnerPct: 50,
      laborPartnerOnly: false,
      laborOwnerOnly: false,
      paidBy: 'owner',
      source: 'harvestLog',
      sourceId: rec.id,
    };
    const exists = (S.activities||[]).some(a=>a.id===ledgerId);
    if(exists) S.activities = S.activities.map(a=>a.id===ledgerId?act:a);
    else S.activities.unshift(act);
    rec.ledgerActivityId = ledgerId;
  }

  if(!S.harvestLogs) S.harvestLogs = [];
  if(_editHarvestLogId) S.harvestLogs = S.harvestLogs.map(x=>x.id===_editHarvestLogId?rec:x);
  else S.harvestLogs.unshift(rec);
  save(); closeGenericModal(); renderHarvestRegister(); renderDashIfActive(); renderLedgerDerivedViewsIfActive();
  toast(_editHarvestLogId?'Harvest log updated':'Harvest log saved');
  _editHarvestLogId = null;
}

function deleteHarvestLog(id) {
  if(!confirm('Delete this harvest register entry? Linked ledger costs are left untouched.')) return;
  S.harvestLogs = (S.harvestLogs||[]).filter(x=>x.id!==id);
  save(); renderHarvestRegister(); renderDashIfActive(); toast('Harvest log deleted');
}

// Summary text for the legacy "Other Harvest Logs" data. copyHarvestRegisterSummary() (defined below) falls back to this when the sac and cotton registers are empty.
function legacyHarvestSummaryText() {
  const logs = (S.harvestLogs||[]).slice().sort((a,b)=>(b.date||'').localeCompare(a.date||'')).slice(0, 40);
  if(!logs.length) { toast('No harvest logs to copy'); return; }
  let text = `Harvest Register - ${S.season||''}\n\n`;
  logs.forEach(l => {
    const kg = harvestTotalKg(l);
    const sacs = harvestSacCount(l);
    const move = [l.sourceLocation||'Field', l.destination].filter(Boolean).join(' -> ');
    text += `${fmtDate(l.date)} | ${l.crop} | ${(l.fields||[]).join(', ')}\n`;
    text += `${l.mode}${l.team?' | '+l.team:''}${kg?' | '+Math.round(kg)+' kg ('+(Math.round(kg/AFM_KG_PER_MAUND*10)/10)+' mnd)':''}${sacs?' | '+sacs+' sacks':''}\n`;
    if(move) text += `Movement: ${move}\n`;
    if(l.carriedBy || l.receivedBy) text += `Taken by: ${l.carriedBy||'-'} | Received by: ${l.receivedBy||'-'}\n`;
    if(l.note) text += `Note: ${l.note}\n`;
    text += '\n';
  });
  if(navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(()=>toast('Harvest summary copied')).catch(()=>fbCopy(text));
  else fbCopy(text);
}

// ================================================================
// HARVEST ANALYTICS TAB
// ================================================================
function renderHarvestAnalytics() {
  const el = document.getElementById('hr-analytics-body');
  if(!el) return;

  // Single source of truth: Harvest entries in the activity ledger (sac register, cotton picking and manual entries).
  // Legacy "Other Logs" are movement/labour records (transport, storage...) and would double-count the same grain, so they are not yield.
  const yieldActs = (S.activities||[]).filter(a => a.type === 'Harvest' && a.unit === 'Maund' && Number(a.amount) > 0);
  const allLogs = yieldActs;

  if(!yieldActs.length) {
    el.innerHTML = '<div style="text-align:center;padding:36px 16px;color:var(--g4)"><div style="font-size:36px">📊</div><div style="font-size:13px;margin-top:8px">Log harvest entries first to see analytics.</div></div>';
    return;
  }

  const byCrop = {};
  const byField = {};
  yieldActs.forEach(a => {
    const mnd = Number(a.amount) || 0;
    const crop = a.crop || 'Unknown';
    byCrop[crop] = (byCrop[crop]||0) + mnd;
    const fieldIds = afmFieldIdsFor(a);
    const acresList = fieldIds.map(id => Number(S.fields.find(x => String(x.id) === String(id))?.acres) || 0);
    const totAcres = acresList.reduce((t, v) => t + v, 0);
    fieldIds.forEach((fieldId, i) => {
      const w = totAcres > 0 ? acresList[i] / totAcres : 1 / fieldIds.length;   // multi-field entries are split by acreage
      if(!byField[fieldId]) byField[fieldId] = {};
      byField[fieldId][crop] = (byField[fieldId][crop]||0) + mnd * w;
    });
  });

  // Cycle target vs actual: uses the same cycle link as the ledger (no date-window guessing)
  const cycleRows = (S.cycles||[]).map(c => {
    const target = parseFloat(c.targetYield)||0;
    const actual = Math.round(yieldActs.filter(a => activityBelongsToCycle(a, c)).reduce((t, a) => t + (Number(a.amount)||0), 0) * 10) / 10;
    const pct = target>0 && actual>0 ? Math.round((actual-target)/target*100) : null;
    const acres = afmFieldIdsFor(c).reduce((t,id)=>{const f=S.fields.find(x=>String(x.id)===String(id));return t+(Number(f?.acres)||0);},0);
    return { c, target, actual, pct, acres, yieldPerAcre: acres>0?Math.round(actual/acres*10)/10:0 };
  }).filter(r => r.target>0 || r.actual>0);

  const fieldRows = Object.entries(byField).map(([fieldId, crops]) => {
    const f = S.fields.find(x=>String(x.id)===String(fieldId));
    const acres = f?.acres || 0;
    const totalMnd = Object.values(crops).reduce((t,v)=>t+v,0);
    const mndPerAcre = acres>0 ? Math.round(totalMnd/acres*10)/10 : 0;
    return { fn:f?.name||'Unlinked field', fieldId, crops, totalMnd: Math.round(totalMnd*10)/10, acres, mndPerAcre };
  }).sort((x,y)=>y.totalMnd-x.totalMnd);

  const cropEntries = Object.entries(byCrop).sort((a,b)=>b[1]-a[1]);
  const grandMnd = cropEntries.reduce((s,[,v])=>s+v,0);

  el.innerHTML = `
    <!-- Grand Total Banner -->
    <div style="background:var(--gp);border-radius:12px;padding:14px 16px;margin-bottom:14px;display:flex;gap:20px;flex-wrap:wrap">
      <div><div style="font-size:22px;font-weight:800;color:var(--gm)">${Math.round(grandMnd*10)/10}</div><div style="font-size:12px;color:var(--gm);font-weight:600">Total Maund</div></div>
      <div><div style="font-size:22px;font-weight:800;color:var(--gm)">${Math.round(grandMnd*AFM_KG_PER_MAUND).toLocaleString()}</div><div style="font-size:12px;color:var(--gm);font-weight:600">Kg</div></div>
      <div><div style="font-size:22px;font-weight:800;color:var(--gm)">${Object.keys(byCrop).length}</div><div style="font-size:12px;color:var(--gm);font-weight:600">Crops</div></div>
      <div><div style="font-size:22px;font-weight:800;color:var(--gm)">${allLogs.length}</div><div style="font-size:12px;color:var(--gm);font-weight:600">Yield Entries</div></div>
    </div>

    <!-- Yield by Crop -->
    <div style="font-size:13px;font-weight:700;color:var(--g7);margin-bottom:8px">🌾 Yield by Crop</div>
    <div style="border:1px solid var(--g2);border-radius:10px;overflow:hidden;margin-bottom:14px">
      ${cropEntries.map(([crop,mnd],i)=>{
        const pct = grandMnd>0?Math.round(mnd/grandMnd*100):0;
        return `<div style="padding:9px 12px;${i>0?'border-top:1px solid var(--g1)':''}">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">
            <div style="font-size:12px;font-weight:700;color:var(--g7)">${esc(crop)}</div>
            <div style="font-size:12px;font-weight:700;color:var(--gm)">${Math.round(mnd*10)/10} Mnd <span style="font-size:12px;color:var(--g4);font-weight:400">(${Math.round(mnd*40).toLocaleString()} kg)</span></div>
          </div>
          <div style="height:5px;background:var(--g1);border-radius:3px"><div style="height:5px;background:var(--gm);border-radius:3px;width:${pct}%"></div></div>
        </div>`;
      }).join('')}
    </div>

    <!-- Per-field yield -->
    ${fieldRows.length ? `
    <div style="font-size:13px;font-weight:700;color:var(--g7);margin-bottom:8px">📍 Yield by Field</div>
    <div style="border:1px solid var(--g2);border-radius:10px;overflow:hidden;margin-bottom:14px">
      <table style="width:100%;border-collapse:collapse;font-size:12px">
        <thead><tr style="background:var(--g1)">
          <th style="padding:6px 10px;text-align:left;font-size:12px;color:var(--g4)">Field</th>
          <th style="padding:6px 6px;text-align:right;font-size:12px;color:var(--g4)">Acres</th>
          <th style="padding:6px 6px;text-align:right;font-size:12px;color:var(--g4)">Total Mnd</th>
          <th style="padding:6px 10px;text-align:right;font-size:12px;color:var(--g4)">Mnd/Acre</th>
        </tr></thead>
        <tbody>
          ${fieldRows.map(r=>`
            <tr style="border-top:1px solid var(--g1)">
              <td style="padding:8px 10px;font-weight:700;color:var(--g7)">${esc(r.fn)}<div style="font-size:12px;color:var(--g4);font-weight:400">${Object.keys(r.crops).join(', ')}</div></td>
              <td style="padding:8px 6px;text-align:right;color:var(--g4)">${r.acres}</td>
              <td style="padding:8px 6px;text-align:right;font-weight:700;color:var(--bl)">${r.totalMnd}</td>
              <td style="padding:8px 10px;text-align:right;color:var(--gm);font-weight:600">${r.mndPerAcre||'—'}</td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>` : ''}

    <!-- Cycle target vs actual -->
    ${cycleRows.length ? `
    <div style="font-size:13px;font-weight:700;color:var(--g7);margin-bottom:8px">🎯 Target vs Actual by Cycle</div>
    <div style="border:1px solid var(--g2);border-radius:10px;overflow:hidden;margin-bottom:14px">
      ${cycleRows.map((r,i)=>{
        const bar = r.target>0 ? Math.min(100,Math.round((r.actual||0)/r.target*100)) : 0;
        const colorBar = r.actual >= r.target ? 'var(--gm)' : (r.actual > r.target*0.8 ? 'var(--am)' : 'var(--rd)');
        const pctBadge = r.pct!==null ? `<span style="font-size:12px;padding:2px 5px;border-radius:8px;background:${r.pct>=0?'#e8f5e9':'#ffebee'};color:${r.pct>=0?'#2e7d32':'#c62828'};margin-left:6px">${r.pct>0?'+':''}${r.pct}%</span>` : '';
        return `<div style="padding:10px 12px;${i>0?'border-top:1px solid var(--g1)':''}">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:5px">
            <div>
              <div style="font-size:12px;font-weight:700;color:var(--g7)">${r.c.emoji} ${esc(r.c.crop)}</div>
              <div style="font-size:12px;color:var(--g4)">${esc((r.c.fields||[]).join(', '))} · ${r.acres}ac</div>
            </div>
            <div style="text-align:right">
              <div style="font-size:13px;font-weight:800;color:${colorBar}">${r.actual} Mnd${pctBadge}</div>
              <div style="font-size:12px;color:var(--g4)">Target: ${r.target} Mnd · ${r.yieldPerAcre} Mnd/ac</div>
            </div>
          </div>
          ${r.target>0?`<div style="height:6px;background:var(--g1);border-radius:3px"><div style="height:6px;background:${colorBar};border-radius:3px;width:${bar}%;transition:width .4s"></div></div>`:''}
        </div>`;
      }).join('')}
    </div>` : ''}
  `;
}

let harvestRegisterTab = 'sacs';
let _editSacHarvestId = null;
let _editCottonPickingId = null;

const SAC_ALLOCATIONS = ['Unassigned','Owner/Home','Partner','Store','Sale','Send Home Pending'];

function harvestEnsureStorage() {
  if(!S.harvestSacLogs) S.harvestSacLogs = [];
  if(!S.harvestSacSeq || typeof S.harvestSacSeq !== 'object') S.harvestSacSeq = {prefixA:'ABCD', prefixB:'ABCD', nextNo:1};
  S.harvestSacSeq.prefixA = cleanSacPart(S.harvestSacSeq.prefixA || 'ABCD', 'ABCD');
  S.harvestSacSeq.prefixB = cleanSacPart(S.harvestSacSeq.prefixB || 'ABCD', 'ABCD');
  S.harvestSacSeq.nextNo = Math.max(1, parseInt(S.harvestSacSeq.nextNo, 10) || 1);
  if(!S.cottonPickings) S.cottonPickings = [];
  if(!S.cottonPickerPayments) S.cottonPickerPayments = [];
}

function localDateStr(d) {
  d = d instanceof Date ? d : new Date(d);
  if(isNaN(d)) return '';
  return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
}
function todayStr() {
  return localDateStr(new Date());
}

function cleanSacPart(value, fallback) {
  const v = String(value || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
  return v || fallback || '';
}

function validSacPart(value) {
  return /^[A-Z]{4}$/.test(String(value || ''));
}

function sacNoText(n) {
  return String(Math.max(1, parseInt(n, 10) || 1)).padStart(4, '0');
}

function sacCode(prefixA, prefixB, seqNo) {
  return `${prefixA}-${prefixB}-${sacNoText(seqNo)}`;
}

function kgToMaund(kg) {
  return (Number(kg) || 0) / AFM_KG_PER_MAUND;
}

function roundMaund(kg) {
  return Math.round(kgToMaund(kg) * 1000) / 1000;
}

function round1(n) {
  return Math.round((Number(n) || 0) * 10) / 10;
}

function argEnc(v) {
  return encodeURIComponent(String(v || ''));
}

function optionList(items, selected) {
  const sel = new Set(selected || []);
  return (items || []).map(v => `<option value="${esc(v)}" ${sel.has(v) ? 'selected' : ''}>${esc(v)}</option>`).join('');
}

function fieldOptions(selected) {
  return optionList((S.fields || []).map(f => f.name), selected);
}

function cropOptions(selected) {
  if(typeof FARM_ADVISOR !== 'undefined' && typeof FARM_ADVISOR.seedCrops === 'function') FARM_ADVISOR.seedCrops();
  return (S.crops || []).map(c => `<option value="${esc(c.name)}" ${selected === c.name ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
}

function defaultCottonCrop() {
  return (S.crops || []).find(c => String(c.name).toLowerCase().includes('cotton'))?.name || 'Cotton';
}

function defaultSacCrop() {
  const active = (S.cycles || []).find(c => !String(c.crop || '').toLowerCase().includes('cotton') && ['harvesting','fruiting','completed'].includes(c.status));
  if(active?.crop) return active.crop;
  return (S.crops || []).find(c => !String(c.name || '').toLowerCase().includes('cotton'))?.name || (S.crops?.[0]?.name || 'Wheat');
}

function harvestFilterValues() {
  return {
    crop: document.getElementById('hr-crop-filter')?.value || 'all',
    field: document.getElementById('hr-field-filter')?.value || 'all',
  };
}

function updateHarvestFilters() {
  const cropSel = document.getElementById('hr-crop-filter');
  const fieldSel = document.getElementById('hr-field-filter');
  const prevCrop = cropSel?.value || 'all';
  const prevField = fieldSel?.value || 'all';
  if(cropSel) {
    const crops = [...new Set([
      ...(S.crops || []).map(c => c.name),
      ...(S.harvestSacLogs || []).map(l => l.crop).filter(Boolean),
      ...(S.cottonPickings || []).map(l => l.crop).filter(Boolean),
      ...(S.harvestLogs || []).map(l => l.crop).filter(Boolean),
    ])].sort();
    cropSel.innerHTML = '<option value="all">All crops</option>' + crops.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
    cropSel.value = [...cropSel.options].some(o => o.value === prevCrop) ? prevCrop : 'all';
  }
  if(fieldSel) {
    fieldSel.innerHTML = '<option value="all">All fields</option>' + (S.fields || []).map(f => `<option value="${esc(f.id)}">${esc(f.name)}</option>`).join('');
    fieldSel.value = [...fieldSel.options].some(o => o.value === prevField) ? prevField : 'all';
  }
}

function filterByHarvestSelectors(rows) {
  const {crop, field} = harvestFilterValues();
  return (rows || []).filter(r => {
    if(crop !== 'all' && r.crop !== crop) return false;
    if(field !== 'all' && !afmFieldIdsFor(r).includes(String(field))) return false;
    return true;
  });
}

function setHarvestTabButtons() {
  ['sacs','totals','cotton','legacy','analytics'].forEach(t => {
    const el = document.getElementById('hr-tab-' + t);
    if(el) el.classList.toggle('active', harvestRegisterTab === t);
  });
}

function setHarvestRegisterTab(tab) {
  harvestRegisterTab = tab || 'sacs';
  renderHarvestRegister();
}


// ================================================================
// HARVEST TOTALS (per crop / per sac code series / field / allocation)
// ================================================================
let harvestTotalsGroup = 'crop';
function setHarvestTotalsGroup(g) { harvestTotalsGroup = g; renderHarvestTotals(); }

function renderHarvestTotals() {
  const listEl = document.getElementById('hr-list');
  const summaryEl = document.getElementById('hr-summary');
  const seqEl = document.getElementById('hr-seq-strip');
  if(!listEl) return;
  const sacs = filterByHarvestSelectors(S.harvestSacLogs || []);
  const cotton = filterByHarvestSelectors(S.cottonPickings || []);
  const g = harvestTotalsGroup;
  const rows = {};
  const add = (key, kg, o) => {
    const k = key || '(none)';
    if(!rows[k]) rows[k] = {key:k, sacs:0, sacKg:0, cottonKg:0, kg:0, min:Infinity, max:0, owner:0, partner:0, first:'', last:'', codes:[]};
    const r = rows[k];
    r.kg += kg;
    if(o.sac) {
      r.sacs++; r.sacKg += kg;
      r.min = Math.min(r.min, kg); r.max = Math.max(r.max, kg);
      if(o.code) r.codes.push({no:o.no||0, code:o.code});
      if(o.allocation === 'Partner') r.partner += kg;
      else if(o.allocation === 'Owner/Home' || o.allocation === 'Send Home Pending') r.owner += kg;
    } else r.cottonKg += kg;
    if(o.date) { if(!r.first || o.date < r.first) r.first = o.date; if(!r.last || o.date > r.last) r.last = o.date; }
  };
  sacs.forEach(l => {
    const kg = Number(l.weightKg) || 0;
    const o = {sac:true, code:l.seq, no:l.seqNo, allocation:l.allocation, date:l.date};
    if(g === 'crop') add(l.crop, kg, o);
    else if(g === 'series') add(`${l.seqPrefixA || '----'}-${l.seqPrefixB || '----'}`, kg, o);
    else if(g === 'field') (l.fields && l.fields.length ? l.fields : ['(none)']).forEach(f => add(f, kg / (l.fields?.length || 1), o));
    else add(l.allocation || 'Unassigned', kg, o);
  });
  if(g === 'crop' || g === 'field') cotton.forEach(l => {
    const kg = Number(l.weightKg) || 0;
    if(g === 'crop') add(l.crop, kg, {date:l.date});
    else (l.fields && l.fields.length ? l.fields : ['(none)']).forEach(f => add(f, kg / (l.fields?.length || 1), {date:l.date}));
  });
  const list = Object.values(rows).sort((a,b) => b.kg - a.kg);
  const totalKg = list.reduce((s,r) => s + r.kg, 0);
  const totalSacs = list.reduce((s,r) => s + r.sacs, 0);
  if(summaryEl) summaryEl.innerHTML = `
    <div class="hr-stat"><div class="hr-stat-val">${list.length}</div><div class="hr-stat-lbl">Groups</div></div>
    <div class="hr-stat"><div class="hr-stat-val">${totalSacs}</div><div class="hr-stat-lbl">Sacs</div></div>
    <div class="hr-stat"><div class="hr-stat-val">${Math.round(totalKg).toLocaleString()}</div><div class="hr-stat-lbl">Kg</div></div>
    <div class="hr-stat"><div class="hr-stat-val">${round1(kgToMaund(totalKg))}</div><div class="hr-stat-lbl">Maund</div></div>
    <div class="hr-stat"><div class="hr-stat-val">${totalSacs ? round1(list.reduce((s,r)=>s+r.sacKg,0) / totalSacs) : 0}</div><div class="hr-stat-lbl">Avg Kg / Sac</div></div>`;
  const tabs = [['crop','Per Crop'],['series','Per Sac Code'],['field','Per Field'],['allocation','Per Allocation']];
  if(seqEl) seqEl.innerHTML = `<div class="hr-tabs" style="padding-top:0">${tabs.map(([k,l]) => `<button class="hr-tab ${g===k?'active':''}" onclick="setHarvestTotalsGroup(${jsq(k)})">${l}</button>`).join('')}</div>`;
  if(!list.length) {
    listEl.innerHTML = '<div style="text-align:center;padding:34px 16px;color:var(--g4)">No weights to total yet.</div>';
    return;
  }
  const unitNote = g === 'series' ? 'Sac code series = first two 4-letter parts (e.g. ABCD-WXYZ). Numbers run inside each series.' : (g === 'field' ? 'Weights of entries on several fields are split equally between them.' : '');
  listEl.innerHTML = (unitNote ? `<div style="font-size:12px;color:var(--g4);margin:0 2px 8px">${unitNote}</div>` : '') + list.map(r => {
    const pct = totalKg ? Math.round(r.kg / totalKg * 100) : 0;
    const avg = r.sacs ? round1(r.sacKg / r.sacs) : 0;
    let range = '';
    if(g === 'series' && r.codes.length) {
      const nums = r.codes.map(c => c.no).filter(Boolean).sort((a,b) => a - b);
      if(nums.length) range = `${sacNoText(nums[0])} to ${sacNoText(nums[nums.length-1])}`;
    }
    return `<div class="hr-card">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">
        <div style="min-width:0"><div class="hr-code">${esc(r.key)}</div>
        <div style="font-size:12px;color:var(--g4);margin-top:2px">${r.first ? fmtDate(r.first) + (r.last !== r.first ? ' to ' + fmtDate(r.last) : '') : ''}${range ? ' - sac ' + range : ''}</div></div>
        <span class="hr-badge hr-badge-kg">${pct}% of total</span>
      </div>
      <div class="hr-card-grid" style="grid-template-columns:repeat(3,1fr)">
        <div class="hr-mini"><div class="hr-mini-val">${Math.round(r.kg).toLocaleString()} kg</div><div class="hr-mini-lbl">Total Weight</div></div>
        <div class="hr-mini"><div class="hr-mini-val">${round1(kgToMaund(r.kg))} mnd</div><div class="hr-mini-lbl">Maund</div></div>
        <div class="hr-mini"><div class="hr-mini-val">${r.sacs}</div><div class="hr-mini-lbl">Sacs</div></div>
        <div class="hr-mini"><div class="hr-mini-val">${avg || '-'}</div><div class="hr-mini-lbl">Avg Kg/Sac</div></div>
        <div class="hr-mini"><div class="hr-mini-val">${r.sacs ? round1(r.min) + ' / ' + round1(r.max) : '-'}</div><div class="hr-mini-lbl">Min / Max Sac</div></div>
        <div class="hr-mini"><div class="hr-mini-val">${r.cottonKg ? round1(r.cottonKg) + ' kg' : '-'}</div><div class="hr-mini-lbl">Cotton Picked</div></div>
      </div>
      ${r.sacs ? `<div style="font-size:12px;color:var(--g7);margin-top:6px">Owner/Home ${Math.round(r.owner)} kg - Partner ${Math.round(r.partner)} kg - Other ${Math.round(Math.max(0, r.sacKg - r.owner - r.partner))} kg</div>` : ''}
    </div>`;
  }).join('');
}

// ================================================================
// HARVEST LEDGER (separate from the activity ledger, same underlying data)
// ================================================================
function harvestLedgerSource(a) {
  return a.source === 'harvestSac' || a.source === 'cottonPicking' ? a.source : 'manual';
}

function openHarvestLedgerEntry(id) {
  const a = (S.activities || []).find(x => x.id === id);
  if(!a) return;
  if(a.source === 'harvestSac' && a.sourceId) { openSacHarvestModal(a.sourceId); return; }
  if(a.source === 'cottonPicking' && a.sourceId) { openCottonPickingModal(a.sourceId); return; }
  editAct(id);
}

// Kg already captured in the sac / cotton registers for the same crop, date and fields
function yieldRegisterOverlapKg(fields, crop, date, fieldIds, cropId) {
  const target={fields:fields||[],fieldIds:fieldIds||[],crop,cropId};
  const targetCropId=cropId||afmCropIdFor(target);
  const same = l => {
    if(l.date!==date) return false;
    if(crop) {
      const linkedCropId=afmCropIdFor(l);
      if(!targetCropId||!linkedCropId||targetCropId!==linkedCropId) return false;
    }
    return activityHasFieldOverlap(l,target);
  };
  return [...(S.harvestSacLogs || []), ...(S.cottonPickings || [])].filter(same).reduce((t, l) => t + (Number(l.weightKg) || 0), 0);
}

function inferCycleId(fields, crop, date, explicitId, fieldIds) {
  if(explicitId) return explicitId;
  const probe = {type:'Harvest', fieldIds:fieldIds || [], fields, crop, date, amount:1, unit:'Maund'};
  return findCycleForActivity(probe)?.id || '';
}

function upsertCottonPaymentActivity(payment) {
  const ledgerId = payment.ledgerActivityId || uid();
  const fields = [...new Set((payment.records || []).flatMap(id => {
    const r = (S.cottonPickings || []).find(x => x.id === id);
    return r?.fields || [];
  }))];
  const cycleId = inferCycleId(fields, defaultCottonCrop(), payment.date, payment.cycleId);
  const act = {
    id: ledgerId,
    type: 'Labor (Shared)',
    fields,
    crop: defaultCottonCrop(),
    cycleId,
    amount: afmRoundMoney(payment.amount || 0),
    unit: 'money', isMoney: true,
    date: payment.date || todayStr(),
    note: `Cotton picker payment - ${payment.picker} - ${round1(payment.totalKg)} kg${payment.rateKg ? ' @ ' + afmCurrencyLabel() + ' ' + payment.rateKg + '/kg' : ''}`,
    ownerPct: 50,
    partnerPct: 50,
    laborPartnerOnly: false,
    laborOwnerOnly: false,
    paidBy: payment.paidBy || 'owner',
    source: 'cottonPickerPayment',
    sourceId: payment.id,
  };
  if((S.activities || []).some(a => a.id === ledgerId)) S.activities = S.activities.map(a => a.id === ledgerId ? act : a);
  else S.activities.unshift(act);
  payment.ledgerActivityId = ledgerId;
  payment.cycleId = cycleId;
}

function renderHarvestRegister() {
  harvestEnsureStorage();
  setHarvestTabButtons();
  updateHarvestFilters();
  if(harvestRegisterTab === 'cotton') return renderCottonRegister();
  if(harvestRegisterTab === 'totals') return renderHarvestTotals();
  if(harvestRegisterTab === 'analytics') {
    const listEl = document.getElementById('hr-list');
    const summaryEl = document.getElementById('hr-summary');
    const seqEl = document.getElementById('hr-seq-strip');
    if(summaryEl) summaryEl.innerHTML = '';
    if(seqEl) seqEl.innerHTML = '';
    // Render analytics into hr-list or a dedicated element
    if(listEl) {
      // Ensure analytics body container exists inside hr-list
      if(!document.getElementById('hr-analytics-body')) {
        listEl.innerHTML = '<div id="hr-analytics-body" style="padding-bottom:80px"></div>';
      }
      renderHarvestAnalytics();
    }
    setHarvestTabButtons();
    return;
  }
  if(harvestRegisterTab === 'legacy') {
    renderLegacyHarvestLogs();
    setHarvestTabButtons();
    const seqEl = document.getElementById('hr-seq-strip');
    if(seqEl) seqEl.innerHTML = `<div class="hr-seq-strip"><div><div class="hr-seq-code">Other Harvest Logs</div><div class="hr-seq-sub">Movement and labour logs only. Yield counts from the Sac and Cotton registers or Add Activity → Harvest.</div></div><button class="btn-p" style="padding:8px 12px;font-size:12px" onclick="openHarvestLogModal()">+ Other Log</button></div>`;
    return;
  }
  renderSacRegister();
}

function deleteSacHarvest(id) {
  const rec = (S.harvestSacLogs || []).find(x => x.id === id);
  if(!rec) return;
  if(typeof hfDeleteBlocked === 'function' && hfDeleteBlocked(rec)) return;
  if(!confirm('Delete this sac weight and its linked harvest yield entry?')) return;
  S.harvestSacLogs = (S.harvestSacLogs || []).filter(x => x.id !== id);
  S.activities = (S.activities || []).filter(a => a.id !== rec.ledgerActivityId && !(a.source === 'harvestSac' && a.sourceId === id));
  refreshCycleHarvestState();
  save();
  renderHarvestRegister();
  renderDashIfActive();
  toast('Sac deleted');
}

function pickerNameOptions() {
  return [...new Set((S.cottonPickings || []).map(x => x.picker).filter(Boolean))].sort();
}

function deleteCottonPicking(id) {
  const rec = (S.cottonPickings || []).find(x => x.id === id);
  if(!rec) return;
  if(rec.paymentId) { toast('Delete the picker payment first'); return; }
  if(typeof hfDeleteBlocked === 'function' && hfDeleteBlocked(rec)) return;
  if(!confirm('Delete this cotton picking and its linked harvest yield entry?')) return;
  S.cottonPickings = (S.cottonPickings || []).filter(x => x.id !== id);
  S.activities = (S.activities || []).filter(a => a.id !== rec.ledgerActivityId && !(a.source === 'cottonPicking' && a.sourceId === id));
  refreshCycleHarvestState();
  save();
  renderHarvestRegister();
  renderDashIfActive();
  toast('Picking deleted');
}

function paymentCandidateRows() {
  const picker = document.getElementById('cpp-picker')?.value || '';
  const from = document.getElementById('cpp-from')?.value || '';
  const to = document.getElementById('cpp-to')?.value || '';
  return (S.cottonPickings || []).filter(r => {
    if(r.paid || r.paymentId) return false;
    if(picker && r.picker !== picker) return false;
    if(from && r.date < from) return false;
    if(to && r.date > to) return false;
    return true;
  }).sort((a,b) => (a.date || '').localeCompare(b.date || ''));
}

function openCottonPickerPaymentModal(pickerArg, encoded) {
  harvestEnsureStorage();
  const picker = encoded ? decodeURIComponent(pickerArg || '') : (pickerArg || '');
  const unpaidForPicker = (S.cottonPickings || []).filter(r => !r.paid && !r.paymentId && (!picker || r.picker === picker));
  const dates = unpaidForPicker.map(r => r.date).filter(Boolean).sort();
  const defaultRate = unpaidForPicker.slice(-1)[0]?.rateKg || '';
  const names = pickerNameOptions();
  document.getElementById('generic-modal-title').textContent = 'Pay Cotton Picker';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="fg"><label class="fl">Picker</label><select class="fsel" id="cpp-picker" onchange="refreshCottonPaymentPreview()">${names.map(n => `<option value="${esc(n)}" ${n === picker ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
    <div class="frow">
      <div class="fg"><label class="fl">From</label><input class="fi" type="date" id="cpp-from" value="${dates[0] || todayStr()}" onchange="refreshCottonPaymentPreview()"></div>
      <div class="fg"><label class="fl">To</label><input class="fi" type="date" id="cpp-to" value="${dates[dates.length - 1] || todayStr()}" onchange="refreshCottonPaymentPreview()"></div>
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">Payment Date</label><input class="fi" type="date" id="cpp-date" value="${todayStr()}"></div>
      <div class="fg"><label class="fl">Rate Rs/kg</label><input class="fi" type="number" id="cpp-rate" value="${defaultRate}" oninput="refreshCottonPaymentPreview()" placeholder="blank = use entry rates"></div>
    </div>
    <div class="fg"><label class="fl">Paid By</label><select class="fsel" id="cpp-paid-by"><option value="owner">Owner paid</option><option value="partner">Partner paid</option><option value="split">Already split</option></select></div>
    <div id="cpp-preview" style="background:var(--gp);border-radius:9px;padding:10px 12px;font-size:13px;color:var(--gm);line-height:1.6;margin-bottom:10px"></div>
    <div class="fg"><label class="fl">Note</label><input class="fi" id="cpp-note" placeholder="weekly payment, cash, witness..."></div>
    <button class="btn-p mt8" onclick="saveCottonPickerPayment()">Save Payment Batch</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
  refreshCottonPaymentPreview();
}

function refreshCottonPaymentPreview() {
  const rows = paymentCandidateRows();
  const rate = parseFloat(document.getElementById('cpp-rate')?.value) || 0;
  const kg = rows.reduce((s,r) => s + (Number(r.weightKg) || 0), 0);
  const amount = rate > 0 ? kg * rate : rows.reduce((s,r) => s + (Number(r.weightKg) || 0) * (Number(r.rateKg) || 0), 0);
  const el = document.getElementById('cpp-preview');
  if(el) el.innerHTML = rows.length
    ? `<b>${rows.length}</b> unpaid entries<br><b>${round1(kg)} kg</b> total<br>Payment: <b>${fmtRs(amount)}</b>`
    : 'No unpaid picking entries in this range.';
}

function saveCottonPickerPayment() {
  const rows = paymentCandidateRows();
  if(!rows.length) { toast('No unpaid cotton entries found'); return; }
  const rate = parseFloat(document.getElementById('cpp-rate')?.value) || 0;
  const totalKg = rows.reduce((s,r) => s + (Number(r.weightKg) || 0), 0);
  const amount = rate > 0 ? totalKg * rate : rows.reduce((s,r) => s + (Number(r.weightKg) || 0) * (Number(r.rateKg) || 0), 0);
  const payment = {
    id: uid(),
    picker: document.getElementById('cpp-picker')?.value || rows[0].picker,
    fromDate: document.getElementById('cpp-from')?.value || rows[0].date,
    toDate: document.getElementById('cpp-to')?.value || rows[rows.length - 1].date,
    date: document.getElementById('cpp-date')?.value || todayStr(),
    rateKg: rate,
    totalKg,
    amount: afmRoundMoney(amount),
    records: rows.map(r => r.id),
    paidBy: document.getElementById('cpp-paid-by')?.value || 'owner',
    note: document.getElementById('cpp-note')?.value.trim() || '',
    ledgerActivityId: '',
    createdAt: new Date().toISOString(),
  };
  upsertCottonPaymentActivity(payment);
  S.cottonPickerPayments.unshift(payment);
  const ids = new Set(payment.records);
  S.cottonPickings = (S.cottonPickings || []).map(r => ids.has(r.id) ? {...r, paid:true, paymentId:payment.id, rateKg: rate || r.rateKg} : r);
  save();
  closeGenericModal();
  harvestRegisterTab = 'cotton';
  renderHarvestRegister();
  renderLedgerDerivedViewsIfActive();
  renderDashIfActive();
  toast('Cotton picker payment saved');
}

function deleteCottonPickerPayment(id) {
  const p = (S.cottonPickerPayments || []).find(x => x.id === id);
  if(!p) return;
  if(!confirm('Delete this payment and mark its picking entries unpaid again?')) return;
  const ids = new Set(p.records || []);
  S.cottonPickings = (S.cottonPickings || []).map(r => ids.has(r.id) ? {...r, paid:false, paymentId:''} : r);
  S.cottonPickerPayments = (S.cottonPickerPayments || []).filter(x => x.id !== id);
  S.activities = (S.activities || []).filter(a => a.id !== p.ledgerActivityId && !(a.source === 'cottonPickerPayment' && a.sourceId === id));
  save();
  renderHarvestRegister();
  renderLedgerDerivedViewsIfActive();
  renderDashIfActive();
  toast('Payment deleted');
}

function copyHarvestRegisterSummary() {
  harvestEnsureStorage();
  const sacLogs = (S.harvestSacLogs || []).slice().sort((a,b) => (b.date || '').localeCompare(a.date || ''));
  const cotton = (S.cottonPickings || []).slice().sort((a,b) => (b.date || '').localeCompare(a.date || ''));
  const sacKg = sacLogs.reduce((s,l) => s + (Number(l.weightKg) || 0), 0);
  const cottonKg = cotton.reduce((s,l) => s + (Number(l.weightKg) || 0), 0);
  let text = `Harvest Register - ${S.season || ''}\n\n`;
  text += `Sacs: ${sacLogs.length} | ${Math.round(sacKg)} kg | ${round1(kgToMaund(sacKg))} mnd\n`;
  sacLogs.slice(0, 30).forEach(l => {
    text += `${l.seq} | ${fmtDate(l.date)} | ${l.crop} | ${(l.fields || []).join(', ')} | ${round1(l.weightKg)} kg | ${l.allocation || 'Unassigned'}${l.destination ? ' -> ' + l.destination : ''}${l.receiver ? ' | received by ' + l.receiver : ''}\n`;
  });
  text += `\nCotton: ${cotton.length} entries | ${Math.round(cottonKg)} kg | ${round1(kgToMaund(cottonKg))} mnd\n`;
  cotton.slice(0, 30).forEach(l => {
    text += `${fmtDate(l.date)} | ${l.picker} | ${(l.fields || []).join(', ')} | ${round1(l.weightKg)} kg | ${afmCurrencyLabel()} ${l.rateKg || 0}/kg | ${l.paid ? 'paid' : 'unpaid'}\n`;
  });
  if(!sacLogs.length && !cotton.length) {
    legacyHarvestSummaryText();
    return;
  }
  if(navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(() => toast('Harvest summary copied')).catch(() => fbCopy(text));
  else fbCopy(text);
}

async function exportHarvestRegisterJPEG() {
  if(typeof html2canvas === 'undefined') {
    exportHarvestRegisterJPEGFallback();
    return;
  }
  const el = document.getElementById('page-harvest-register');
  if(!el) return;
  toast('Capturing harvest register...');
  try {
    const canvas = await html2canvas(el, {backgroundColor:'#f7fbf5', scale:2, useCORS:true, logging:false});
    canvas.toBlob(blob => {
      if(blob) saveFileToDevice(blob, `afm-harvest-register-${todayStr()}.jpg`);
      else toast('JPEG export failed');
    }, 'image/jpeg', 0.92);
  } catch(e) {
    toast('JPEG export failed: ' + e.message);
  }
}

function harvestReportLines() {
  harvestEnsureStorage();
  const sacs = filterByHarvestSelectors(S.harvestSacLogs || []).slice().sort((a,b) => (a.date || '').localeCompare(b.date || ''));
  const cotton = filterByHarvestSelectors(S.cottonPickings || []).slice().sort((a,b) => (a.date || '').localeCompare(b.date || ''));
  const pays = (S.cottonPickerPayments || []).slice().sort((a,b) => (a.date || '').localeCompare(b.date || ''));
  const sacKg = sacs.reduce((s,l) => s + (Number(l.weightKg) || 0), 0);
  const cottonKg = cotton.reduce((s,l) => s + (Number(l.weightKg) || 0), 0);
  const lines = [
    'VILLICUS - HARVEST REGISTER',
    `Exported ${todayStr()} | ${S.season || ''}`,
    '',
    `Sac total: ${sacs.length} sacs | ${Math.round(sacKg)} kg | ${round1(kgToMaund(sacKg))} maund`,
    `Cotton total: ${cotton.length} entries | ${Math.round(cottonKg)} kg | ${round1(kgToMaund(cottonKg))} maund`,
    '',
    'SAC CALCULATOR LOG',
  ];
  if(sacs.length) sacs.forEach(l => lines.push(`${l.date} | ${l.seq} | ${round1(l.weightKg)} kg | ${roundMaund(l.weightKg)} mnd | ${(l.fields || []).join(', ')} | ${l.crop || ''} | ${l.allocation || 'Unassigned'} | ${l.receiver || l.destination || ''}`));
  else lines.push('No sac records in current filter.');
  lines.push('', 'COTTON PICKING LOG');
  if(cotton.length) cotton.forEach(l => lines.push(`${l.date} | ${l.picker || 'Picker'} | ${round1(l.weightKg)} kg | ${roundMaund(l.weightKg)} mnd | ${(l.fields || []).join(', ')} | ${afmCurrencyLabel()} ${l.rateKg || 0}/kg | ${l.paid ? 'Paid' : 'Unpaid'}`));
  else lines.push('No cotton records in current filter.');
  if(pays.length) {
    lines.push('', 'COTTON PICKER PAYMENTS');
    pays.forEach(p => lines.push(`${p.date} | ${p.picker} | ${round1(p.totalKg)} kg | ${fmtRs(p.amount)} | ${p.fromDate} to ${p.toDate}`));
  }
  return lines;
}

function downloadHarvestBlob(blob, filename) {
  saveFileToDevice(blob, filename);
}

function exportHarvestRegisterJPEGFallback() {
  try {
    const lines = harvestReportLines();
    const width = 1400;
    const lineH = 26;
    const height = Math.max(700, 70 + lines.length * lineH);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#f7fbf5';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#1b5e20';
    ctx.font = 'bold 30px Arial, sans-serif';
    ctx.fillText((typeof FARM_SETTINGS!=='undefined'?FARM_SETTINGS.get('farmName'):'Villicus')+' - Harvest Register', 40, 44);
    ctx.font = '18px Arial, sans-serif';
    ctx.fillStyle = '#374151';
    let y = 84;
    lines.slice(1).forEach(line => {
      if(line === '') { y += 14; return; }
      const isHead = /^[A-Z ]+$/.test(line) && line.length < 32;
      ctx.font = isHead ? 'bold 19px Arial, sans-serif' : '17px Arial, sans-serif';
      ctx.fillStyle = isHead ? '#1b5e20' : '#1f2937';
      ctx.fillText(String(line).slice(0, 150), 40, y);
      y += lineH;
    });
    canvas.toBlob(blob => {
      if(!blob) { toast('JPEG export failed'); return; }
      downloadHarvestBlob(blob, `afm-harvest-register-${todayStr()}.jpg`);
    }, 'image/jpeg', 0.92);
  } catch(e) {
    toast('JPEG export failed: ' + e.message);
  }
}

function pdfAscii(s) {
  return String(s || '').replace(/[^\x20-\x7E]/g, '?');
}

// ================================================================
// Native file saving — Android WebView cannot reliably use
// <a download> + blob URLs (the click "succeeds" in JS but no real
// file is ever written to the phone). When running as an installed
// app, write via Capacitor's Filesystem plugin into the public
// Documents folder instead, which actually shows up in the phone's
// Files app. Falls back to the classic browser download when
// running as a plain website/PWA (where the old method works fine).
// ================================================================
function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = reader.result || '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function saveFileToDevice(blob, filename, successMsg) {
  const cap = window.Capacitor;
  const isNative = !!(cap && cap.isNativePlatform && cap.isNativePlatform());
  const FS = isNative && cap.Plugins && cap.Plugins.Filesystem;
  const SH = isNative && cap.Plugins && cap.Plugins.Share;
  if (isNative && !FS) {
    toast('⚠️ Native file plugin missing in this build — rebuild with: npm run cap:sync');
    return false;
  }
  if (!isNative && location.hostname === 'localhost' && !location.port) {
    toast('⚠️ Running inside the app but Capacitor was not detected — reinstall the latest APK');
    return false;
  }
  if (isNative && FS) {
    let base64Data;
    try {
      base64Data = await blobToBase64(blob);
    } catch (e) {
      toast(`⚠️ Save failed: ${(e && e.message) || e}`);
      return false;
    }
    // 1) Preferred: public Documents folder (visible in the Files app).
    // 2) Fallback: app cache (always writable on every Android version) —
    //    the share sheet then lets the user open the file or save it anywhere.
    let dir = 'DOCUMENTS';
    try {
      await FS.writeFile({ path: filename, data: base64Data, directory: 'DOCUMENTS', recursive: true });
      toast(successMsg || `✅ Saved to Documents/${filename}`);
    } catch (docErr) {
      console.warn('Documents write failed, falling back to cache', docErr);
      dir = 'CACHE';
      try {
        await FS.writeFile({ path: filename, data: base64Data, directory: 'CACHE', recursive: true });
      } catch (cacheErr) {
        toast(`⚠️ Save failed: ${(cacheErr && cacheErr.message) || cacheErr}`);
        return false;
      }
    }
    // Offer to open/share the file — the most reliable way to actually reach it.
    if (SH) {
      try {
        const uriResult = await FS.getUri({ path: filename, directory: dir });
        await SH.share({ title: filename, url: uriResult.uri, dialogTitle: `Open or share ${filename}` });
      } catch (shareErr) {
        // User closing the share sheet also lands here — not an error.
        console.warn('Share sheet closed/failed', shareErr);
      }
    } else if (dir === 'CACHE') {
      toast('⚠️ Could not save to Documents and Share is unavailable — rebuild the app with: npm run cap:sync');
      return false;
    }
    return true;
  }
  // Web / PWA fallback — normal browser download
  try {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 800);
    toast(successMsg || `✅ ${filename} downloaded`);
    return true;
  } catch (e) {
    toast(`⚠️ Download failed: ${(e && e.message) || e}`);
    return false;
  }
}

function pdfEscape(s) {
  return pdfAscii(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function exportHarvestRegisterPDFFallback() {
  try {
    const lines = harvestReportLines().map(pdfAscii);
    const chunks = [];
    const pageLines = 52;
    for(let i = 0; i < lines.length; i += pageLines) chunks.push(lines.slice(i, i + pageLines));
    if(!chunks.length) chunks.push(['VILLICUS - HARVEST REGISTER', 'No records.']);
    const objects = [];
    const addObj = body => { objects.push(body); return objects.length; };
    addObj(''); // catalog placeholder, id 1
    addObj(''); // pages placeholder, id 2
    addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'); // id 3
    const pageIds = [];
    chunks.forEach(chunk => {
      const content = 'BT /F1 10 Tf 40 800 Td 13 TL\n' + chunk.map(line => `(${pdfEscape(line).slice(0, 170)}) Tj T*`).join('\n') + '\nET';
      const contentId = addObj(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
      const pageId = addObj(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`);
      pageIds.push(pageId);
    });
    objects[0] = '<< /Type /Catalog /Pages 2 0 R >>';
    objects[1] = `<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] >>`;
    let pdf = '%PDF-1.4\n';
    const offsets = [0];
    objects.forEach((body, idx) => {
      offsets[idx + 1] = pdf.length;
      pdf += `${idx + 1} 0 obj\n${body}\nendobj\n`;
    });
    const xref = pdf.length;
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for(let i = 1; i <= objects.length; i++) pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
    downloadHarvestBlob(new Blob([pdf], {type:'application/pdf'}), `afm-harvest-register-${todayStr()}.pdf`);
  } catch(e) {
    toast('PDF export failed: ' + e.message);
  }
}

function pdfLine(doc, y, cols, widths) {
  let x = 10;
  cols.forEach((v,i) => {
    doc.text(String(v ?? '').substring(0, widths[i].chars || 18), x + 1, y);
    x += widths[i].w;
  });
}

function exportHarvestRegisterPDF() {
  if(typeof window.jspdf === 'undefined') {
    exportHarvestRegisterPDFFallback();
    return;
  }
  harvestEnsureStorage();
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  let y = 14;
  doc.setFont('helvetica','bold'); doc.setFontSize(15); doc.setTextColor(27,94,32);
  doc.text((typeof FARM_SETTINGS!=='undefined'?FARM_SETTINGS.get('farmName'):'Villicus')+' - Harvest Register', 10, y);
  y += 7;
  doc.setFont('helvetica','normal'); doc.setFontSize(9); doc.setTextColor(90,90,90);
  doc.text(`Exported ${todayStr()} - ${S.season || ''}`, 10, y);
  y += 9;

  const sacs = filterByHarvestSelectors(S.harvestSacLogs || []).slice().sort((a,b) => (a.date || '').localeCompare(b.date || ''));
  const cotton = filterByHarvestSelectors(S.cottonPickings || []).slice().sort((a,b) => (a.date || '').localeCompare(b.date || ''));
  const sacKg = sacs.reduce((s,l) => s + (Number(l.weightKg) || 0), 0);
  const cottonKg = cotton.reduce((s,l) => s + (Number(l.weightKg) || 0), 0);
  doc.setFont('helvetica','bold'); doc.setFontSize(10); doc.setTextColor(40,40,40);
  doc.text(`Sac total: ${sacs.length} sacs, ${Math.round(sacKg)} kg, ${round1(kgToMaund(sacKg))} mnd`, 10, y); y += 6;
  doc.text(`Cotton total: ${cotton.length} entries, ${Math.round(cottonKg)} kg, ${round1(kgToMaund(cottonKg))} mnd`, 10, y); y += 9;

  doc.setFont('helvetica','bold'); doc.setTextColor(27,94,32); doc.text('Sac Calculator Log', 10, y); y += 6;
  const sacWidths = [{w:24,chars:10},{w:38,chars:19},{w:22,chars:9},{w:35,chars:17},{w:20,chars:8},{w:32,chars:15},{w:19,chars:9}];
  doc.setFontSize(7.2); doc.setTextColor(255,255,255); doc.setFillColor(46,125,50); doc.rect(10,y-5,190,7,'F');
  pdfLine(doc, y, ['Date','Sac No','Kg','Fields','Crop','Allocation','Receiver'], sacWidths); y += 5.5;
  doc.setFont('helvetica','normal'); doc.setTextColor(40,40,40);
  sacs.forEach((l,idx) => {
    if(y > 276) { doc.addPage(); y = 14; }
    if(idx % 2 === 0) { doc.setFillColor(248,255,248); doc.rect(10,y-4.5,190,6.5,'F'); }
    pdfLine(doc, y, [l.date, l.seq, round1(l.weightKg), (l.fields || []).join(', '), l.crop || '', l.allocation || '', l.receiver || l.destination || ''], sacWidths);
    y += 6.5;
  });
  if(!sacs.length) { doc.setTextColor(120,120,120); doc.text('No sac records in current filter.', 12, y); y += 7; }

  y += 8;
  if(y > 262) { doc.addPage(); y = 14; }
  doc.setFont('helvetica','bold'); doc.setFontSize(10); doc.setTextColor(27,94,32); doc.text('Cotton Picking Log', 10, y); y += 6;
  const cottonWidths = [{w:24,chars:10},{w:36,chars:18},{w:25,chars:9},{w:42,chars:20},{w:22,chars:8},{w:24,chars:9},{w:17,chars:7}];
  doc.setFontSize(7.2); doc.setTextColor(255,255,255); doc.setFillColor(46,125,50); doc.rect(10,y-5,190,7,'F');
  pdfLine(doc, y, ['Date','Picker','Kg','Fields','Crop','Rate','Status'], cottonWidths); y += 5.5;
  doc.setFont('helvetica','normal'); doc.setTextColor(40,40,40);
  cotton.forEach((l,idx) => {
    if(y > 276) { doc.addPage(); y = 14; }
    if(idx % 2 === 0) { doc.setFillColor(248,255,248); doc.rect(10,y-4.5,190,6.5,'F'); }
    pdfLine(doc, y, [l.date, l.picker, round1(l.weightKg), (l.fields || []).join(', '), l.crop || '', l.rateKg || 0, l.paid ? 'Paid' : 'Unpaid'], cottonWidths);
    y += 6.5;
  });
  if(!cotton.length) { doc.setTextColor(120,120,120); doc.text('No cotton records in current filter.', 12, y); y += 7; }

  y += 8;
  const pays = (S.cottonPickerPayments || []).slice().sort((a,b) => (a.date || '').localeCompare(b.date || ''));
  if(pays.length) {
    if(y > 262) { doc.addPage(); y = 14; }
    doc.setFont('helvetica','bold'); doc.setFontSize(10); doc.setTextColor(27,94,32); doc.text('Cotton Picker Payments', 10, y); y += 6;
    doc.setFont('helvetica','normal'); doc.setFontSize(7.2); doc.setTextColor(40,40,40);
    pays.forEach(p => {
      if(y > 276) { doc.addPage(); y = 14; }
      doc.text(`${p.date} - ${p.picker} - ${round1(p.totalKg)} kg - ${fmtRs(p.amount)} - ${p.fromDate} to ${p.toDate}`, 10, y);
      y += 6;
    });
  }
  saveFileToDevice(doc.output('blob'), `afm-harvest-register-${todayStr()}.pdf`);
}

// ================================================================
const BADGE = {Spray:'bs',Fertilizer:'bf',Harvest:'bh',Irrigation:'bi',Seed:'bse',Sale:'bsa','Labor (Shared)':'bl2','Labor (Partner)':'bl2','Labor (Owner)':'blo',Expense:'be','Weather Action':'bi'};
let ledgerFilter = 'all';

function renderLedger(filter) {
  if(filter !== undefined) ledgerFilter = filter;
  if(typeof sgRenderLedgerSection === 'function') sgRenderLedgerSection();   // the kg section (seed, grain expenses)
  // Harvest/yield entries live in the separate Harvest Ledger page
  const acts = S.activities.filter(a => a.type !== 'Harvest').sort((a,b) => b.date.localeCompare(a.date));
  let filtered = ledgerFilter === 'all' ? acts : acts.filter(a => a.type.toLowerCase().includes(ledgerFilter));
  const query = (document.getElementById('ledger-search')?.value || '').trim().toLowerCase();
  if(query) {
    filtered = filtered.filter(a => [
      a.type, a.crop, a.note, a.date, a.unit, String(a.amount || ''), a.itemName, a.item, a.supplier,
      ...(a.fields || []),
      ...attachmentList(a).map(x => x.name || '')
    ].join(' ').toLowerCase().includes(query));
  }
  const feed = document.getElementById('timeline-feed');
  if(!filtered.length) { feed.innerHTML = '<div style="text-align:center;padding:40px 20px;color:var(--g4)"><div style="font-size:40px">📋</div><div style="font-size:14px;margin-top:8px">No activities. Tap + to add.</div></div>'; return; }
  const groups = {};
  const settlementRowsByActivity = new Map();
  (S.partners || []).forEach(partner => {
    afmSettlementItemsForPartner(partner.id).forEach(item => {
      if(!item.activityId) return;
      if(!settlementRowsByActivity.has(String(item.activityId))) settlementRowsByActivity.set(String(item.activityId), []);
      settlementRowsByActivity.get(String(item.activityId)).push(item);
    });
  });
  filtered.forEach(a => { if(!groups[a.date]) groups[a.date]=[]; groups[a.date].push(a); });
  let html = '';
  Object.keys(groups).sort((a,b) => b.localeCompare(a)).forEach(date => {
    html += `<div class="day-label">${fmtDate(date)}</div>`;
    groups[date].forEach(a => {
      const badge = BADGE[a.type]||'be';
      const isYield = a.unit==='Maund';
      const amt = isYield ? `${a.amount} Maund` : (a.amount>0 ? fmtRs(a.amount) : '—');
      const ownerAmt = shareAmount(a, 'owner');
      const partnerAmt = shareAmount(a, 'partner');
      const ownerYield = Math.round((Number(a.amount)||0) * pctVal(a.ownerPct, 50) / 100 * 100) / 100;
      const partnerYield = Math.round((Number(a.amount)||0) * pctVal(a.partnerPct, 100 - pctVal(a.ownerPct, 50)) / 100 * 100) / 100;
      const shares = a.laborOwnerOnly
        ? `<span class="sc2 blo-sc">Owner deduction ${fmtRs(ownerAmt)}</span>`
        : a.laborPartnerOnly
        ? `<span class="sc2 spd">Partner deduction ${fmtRs(partnerAmt)}</span>`
        : (a.amount>0 ? `<span class="sc2 so2">You ${isYield?(ownerYield+' Mnd'):fmtRs(ownerAmt)}</span><span class="sc2 sp2">Partner ${isYield?(partnerYield+' Mnd'):fmtRs(partnerAmt)}</span>` : '');
      const paidBadge = (!isYield && a.amount > 0 && a.paidBy && a.type !== 'Irrigation')
        ? (a.paidBy==='owner' ? `<span class="paid-badge paid-you">💳 You paid</span>` : a.paidBy==='partner' ? `<span class="paid-badge paid-partner">💳 Partner paid</span>` : `<span class="paid-badge paid-split">⚖️ Split</span>`)
        : '';
      const settlementRows = settlementRowsByActivity.get(String(a.id)) || [];
      const settledAmount = settlementRows.reduce((sum,item)=>sum+item.settledAmount,0);
      const outstandingAmount = settlementRows.reduce((sum,item)=>sum+item.remainingAmount,0);
      const settlementBadge = settlementRows.length && outstandingAmount < 0.005
        ? '<span class="paid-badge paid-you">✅ Settled</span>'
        : settledAmount > 0 ? `<span class="paid-badge paid-partner">◐ Settled ${fmtRs(settledAmount)}</span>` : '';
      const linkedCycle = findCycleForActivity(a);
      const cycleBadge = linkedCycle ? `<span style="font-size:12px;padding:2px 7px;border-radius:10px;background:var(--gp);color:var(--gm)">${esc(linkedCycle.crop)} cycle</span>` : '';
      const wxBadge = (a.weatherTrigger || a.weatherActionType || a.type === 'Weather Action')
        ? `<span style="font-size:12px;padding:2px 7px;border-radius:10px;background:var(--bll);color:var(--bl)">weather log</span>`
        : '';
      const inputDetailsBadge = typeof INPUT_PURCHASES!=='undefined' && ['Seed','Fertilizer','Spray'].includes(a.type) && !a.inventoryUse   // stock-use entries already have their item
        ? `<button onclick="event.stopPropagation();INPUT_PURCHASES.openActivityDetails(${jsq(a.id)})" style="font-size:12px;padding:3px 7px;border-radius:10px;border:0;background:${a.inputPurchaseDetails?.status==='incomplete'?'var(--al)':'var(--bll)'};color:${a.inputPurchaseDetails?.status==='incomplete'?'#856404':'var(--bl)'};cursor:pointer">${a.inputPurchaseDetails?.status==='complete'?'purchase details':a.inputPurchaseDetails?'complete details':'＋ Add details'}</button>`
        : '';
      const needsLineDetails = !isYield && a.amount>0 && !(a.itemName||a.item||a.qty) && !REGISTER_MANAGED_SOURCES.includes(a.source) && !a.finance && afmActivityTakesLineItem(a.type,a);
      const lineDetailsBtn = needsLineDetails
        ? `<button onclick="event.stopPropagation();editAct(${jsq(a.id)},true)" style="font-size:12px;padding:3px 7px;border-radius:10px;border:0;background:var(--bll);color:var(--bl);cursor:pointer">＋ Add item &amp; qty</button>`
        : '';
      const distBtn = (a.type==='Harvest' && isYield)
        ? `<div style="margin-top:6px"><button onclick="event.stopPropagation();openHarvestDistModal()" style="background:var(--gp);color:var(--gm);border:none;border-radius:7px;padding:5px 12px;font-size:12px;font-weight:600;cursor:pointer">⚖️ Log Distribution</button></div>`
        : '';
      const attStrip = activityAttachmentStrip(a);
      const itemInfo = afmActivityItemInfo(a);
      const itemLine = itemInfo ? `<div class="act-item-line" style="font-size:12px;color:var(--g7);margin-top:4px;font-weight:600">${itemInfo.fromStock?'📦 From stock: ':'📦 '}${esc(afmActivityItemText(itemInfo))}</div>` : '';
      const autoNote = itemInfo&&itemInfo.qty!==null ? `${itemInfo.name} · ${itemInfo.qty} ${itemInfo.unit}`.trim() : '';
      const noteLine = a.note && a.note.trim()!==autoNote ? `<div style="font-size:12px;color:var(--g4);margin-top:3px">${esc(a.note)}</div>` : '';
      html += `<div class="card-sm" data-id="${a.id}"><div class="act-header"><span class="act-badge ${badge}">${esc(a.type)}</span><span class="act-fields">${esc((a.fields||[]).join(', '))}</span>${a.crop?`<span style="font-size:12px;color:var(--g4)">${esc(a.crop)}</span>`:''}${cycleBadge}${wxBadge}${inputDetailsBadge}${lineDetailsBtn}</div><div class="act-amounts"><span class="act-total${isYield?' yield':''}">${amt}</span>${paidBadge}${settlementBadge}<div class="act-shares">${shares}</div></div>${itemLine}${noteLine}${attStrip}${distBtn}</div>`;
    });
  });
  feed.innerHTML = html;
  afmHydrateAttachmentImages(feed);
  feed.querySelectorAll('.card-sm').forEach(c => c.addEventListener('click',()=>editAct(c.dataset.id)));
}

// FIX #12: safe alert filter dispatcher — replaces fragile inline onclick string construction
function applyAlertFilter(page, filter) {
  showPage(page);
  if(filter && page==='ledger') {
    const el = document.querySelector('.fp[onclick*="\''+filter+'\'"]');
    filterLedger(el||null, filter);
  }
}

function filterLedger(el, type) {
  if(el) {
    document.querySelectorAll('.fp').forEach(p => p.classList.remove('active'));
    el.classList.add('active');
  }
  renderLedger(type);
}

// Entries whose money comes from somewhere else. A purchase-linked cost mirrors its purchase record, and stock used from a costed
// store takes its cost and payers from that stock. Their amount, date and payers are changed at the source; editing them here
// would be silently overwritten the next time the source is saved (or would leave the two disagreeing).
function afmEditManagedBy(a) {
  const purchase = a && a.inputPurchaseId ? (S.inputPurchases||[]).find(p => p.id === a.inputPurchaseId) : null;
  if(purchase && !purchase.legacyBackfill && purchase.destination === 'field_now') return 'purchase';
  if(a && a.inventoryUse && (a.inventoryUse.fundingMixConsumed||[]).length) return 'stock';
  return '';
}
function afmEditManagedNote(a) {
  const by = afmEditManagedBy(a);
  if(by === 'purchase') return 'The amount, date and who paid come from the purchase record. Open the purchase below to change them.';
  if(by === 'stock') return 'The cost and who paid come from the stock this entry used, so they stay fixed here.';
  return '';
}

// Read-only item details for entries whose item, quantity and rate live in a purchase record or in stock (the editable item fields
// are hidden for those so the Purchases report never counts the same buy twice).
function afmEditItemDetailsBox(a) {
  if(afmActivityTakesLineItem(a.type,a)) return '';
  const info=afmActivityItemInfo(a); if(!info) return '';
  const row=(label,value)=>value?`<div style="display:flex;justify-content:space-between;gap:10px;padding:3px 0"><span style="color:var(--g4)">${label}</span><b style="text-align:right">${esc(String(value))}</b></div>`:'';
  const pr=info.purchase, cur=afmCurrencyLabel();
  const money=n=>`${cur} ${afmRoundMoney(n).toLocaleString()}`;
  const title=info.fromStock?'Stock used for this entry':'Purchase details';
  const paid=pr?(pr.ownerPaidAmount!=null||pr.ownerCreditAmount!=null)?[pr.ownerPaidAmount>0?`You paid ${money(pr.ownerPaidAmount)}`:'',pr.ownerCreditAmount>0?`Your supplier credit ${money(pr.ownerCreditAmount)}`:'',...(pr.partnerContributions||[]).filter(x=>x.amount>0).map(x=>`${x.partnerName||'Partner'} paid ${money(x.amount)}`)].filter(Boolean).join(' · '):'':'';
  const button=pr?`<button type="button" class="btn-s" style="margin-top:8px" onclick="closeGenericModal();INPUT_PURCHASES.editPurchase(${jsq(pr.id)})">✏️ Open purchase to change item, quantity or rate</button>`:'';
  const hint=pr?(afmEditManagedBy(a)?'Item, quantity, rate, amount, date and who paid are edited in the purchase.':'Item, quantity and rate are edited in the purchase.'):'';
  return `<div style="background:var(--g1);border-radius:9px;padding:10px;margin:4px 0 10px;font-size:13px"><div class="fl" style="margin-bottom:4px">📦 ${title}</div>
    ${row('Item',info.name)}${row('Quantity',info.qty!==null?`${Number(info.qty.toFixed(3)).toLocaleString()} ${info.unit}`.trim():'')}${row(info.fromStock?'Cost per unit':'Rate',info.rate!==null?`${money(info.rate)}${info.unit?' per '+info.unit:''}`:'')}${row('Supplier',info.supplier)}${row('Bill total',pr?.total>0?money(pr.total):'')}${row('Who paid',paid)}${row('Date bought',pr?.date||'')}${row('Status',pr?.status==='incomplete'?'Incomplete — details missing':'')}
    ${hint?`<div class="sub" style="margin-top:6px">${hint}</div>`:''}${button}</div>`;
}

function editAct(id, focusItem) {
  const a = S.activities.find(x => x.id===id);
  if(!a) return;
  window._editActId = id;
  const cropOpts = S.crops.map(c=>`<option value="${esc(c.id)}" ${String(a.cropId||'')===String(c.id)||(!a.cropId&&a.crop===c.name)?'selected':''}>${esc(c.name)}</option>`).join('');
  const actTypes = LEDGER_ACT_TYPES;
  const typeOpts = actTypes.map(t=>`<option ${a.type===t?'selected':''}>${t}</option>`).join('');
  const linkedCycle = findCycleForActivity(a);
  const cycleOpts = cycleOptionsHtml(a.cycleId || linkedCycle?.id || '');
  const wxOn = !!(a.weatherTrigger || a.weatherActionType || a.weatherConditions || a.weatherOutcome || a.type === 'Weather Action');
  const wxTriggerOpts = WX_TRIGGERS.map(t=>`<option ${a.weatherTrigger===t?'selected':''}>${esc(t)}</option>`).join('');
  const wxActionOpts = WX_ACTION_TYPES.map(t=>`<option ${a.weatherActionType===t?'selected':''}>${esc(t)}</option>`).join('');
  const isExpense=a.type==='Expense',isFarmWide=isExpense&&(a.allocationScope==='farm'||a.farmWide===true);
  const expenseCategories=['Fuel / diesel','Electricity','Repairs / maintenance','Transport / freight','Rent / custom hire','Farm supplies','Other'];
  const expenseCategoryOpts=expenseCategories.map(value=>`<option ${String(a.expenseCategory||'Other')===value?'selected':''}>${value}</option>`).join('');
  const legacyExpenseUnits=[['L','Litre'],['kWh','kWh'],['hour','Hour'],['day','Day'],['acre','Acre'],['trip','Trip'],['load','Load'],['km','Kilometre'],['kg','kg'],['bag','Bag'],['item','Item']];
  const expenseUnits=[];
  const addExpenseUnit=(value,label)=>{const unitName=String(value||'').trim();if(unitName&&!expenseUnits.some(([existing])=>existing.toLowerCase()===unitName.toLowerCase()))expenseUnits.push([unitName,String(label||unitName)]);};
  legacyExpenseUnits.forEach(([value,label])=>{
    const farmUnit=typeof UNITS!=='undefined'&&typeof UNITS.getUnit==='function'?UNITS.getUnit(value):null;
    addExpenseUnit(farmUnit?farmUnit.name:value,farmUnit?farmUnit.name:label);
  });
  if(typeof UNITS!=='undefined'&&typeof UNITS.getUnits==='function') UNITS.getUnits().forEach(unit=>addExpenseUnit(unit.name,unit.name));
  const savedLineUnit=String(a.itemUnit||a.unitLabel||'');
  if(savedLineUnit&&!expenseUnits.some(([value])=>value===savedLineUnit)) expenseUnits.push([savedLineUnit,`${savedLineUnit} (saved value)`]);
  const expenseUnitOpts=expenseUnits.map(([value,label])=>`<option value="${esc(value)}" ${savedLineUnit===value?'selected':''}>${esc(label)}</option>`).join('');
  const showLineFields=afmActivityTakesLineItem(a.type,a);
  const fieldChecks = S.fields.map(f=>`<label style="display:flex;align-items:center;gap:8px;padding:5px 0;border-bottom:1px solid var(--g1);cursor:pointer"><input type="checkbox" class="ea-fchk" value="${esc(f.id)}" ${(a.fieldIds||[]).some(id=>String(id)===String(f.id))||(!(a.fieldIds||[]).length&&(a.fields||[]).includes(f.name))?'checked':''} style="width:18px;height:18px;accent-color:var(--gm)"><span style="font-size:14px">${esc(f.name)} <span style="color:var(--g4);font-size:12px">${esc(f.location)} · ${f.acres}ac</span></span></label>`).join('');
  const isH = a.unit==='Maund';
  editActivityAttachmentDraft = attachmentList(a).map(att => ({...att}));
  document.getElementById('generic-modal-title').textContent = 'Edit Activity';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="fg"><label class="fl">Type</label><select class="fsel" id="ea-type" onchange="toggleEditExpenseEditor()">${typeOpts}</select></div>
    <div id="ea-field-context" class="${isFarmWide?'hidden':''}">
      <div class="fg"><label class="fl">Fields</label>${fieldChecks}</div>
      <div class="fg"><label class="fl">Crop</label><select class="fsel" id="ea-crop">${cropOpts}</select></div>
      <div class="fg"><label class="fl">Crop Cycle</label><select class="fsel" id="ea-cycle">${cycleOpts}</select><div style="font-size:12px;color:var(--g4);margin-top:3px">Leave Auto to link by crop, fields and date.</div></div>
    </div>
    <div class="fg ${isExpense?'':'hidden'}" id="ea-expense-scope-wrap"><label class="fl" for="ea-expense-scope">Cost allocation</label><select class="fsel" id="ea-expense-scope" onchange="toggleEditExpenseScope(this.value)"><option value="field" ${!isFarmWide?'selected':''}>For selected field(s)</option><option value="farm" ${isFarmWide?'selected':''}>Farm-wide overhead · keep out of field costs</option></select></div>
    <div class="expense-line-fields ${showLineFields?'':'hidden'}" id="ea-expense-fields">
      <div class="frow"><div class="fg ${isExpense?'':'hidden'}" id="ea-expense-category-wrap"><label class="fl" for="ea-expense-category">Expense type</label><select class="fsel" id="ea-expense-category">${expenseCategoryOpts}</select></div><div class="fg"><label class="fl" for="ea-expense-item">Item or service</label><input class="fi" id="ea-expense-item" value="${esc(a.itemName||a.item||'')}" placeholder="e.g. Tractor diesel"></div></div>
      <div class="frow"><div class="fg"><label class="fl" for="ea-expense-qty">Quantity</label><input class="fi" type="number" min="0" step="any" id="ea-expense-qty" value="${esc(a.qty??a.quantity??'')}" oninput="syncEditExpenseLineTotal()"></div><div class="fg"><label class="fl" for="ea-expense-unit">Unit</label><select class="fsel" id="ea-expense-unit" onchange="syncEditExpenseLineTotal()"><option value="">—</option>${expenseUnitOpts}</select></div></div>
      <div class="frow"><div class="fg"><label class="fl" for="ea-expense-rate">Rate per unit</label><input class="fi" type="number" min="0" step="any" id="ea-expense-rate" value="${esc(a.enteredUnitRate??a.baseUnitRate??'')}" oninput="syncEditExpenseLineTotal()"></div><div class="fg"><label class="fl" for="ea-expense-supplier">Supplier / payee</label><input class="fi" id="ea-expense-supplier" value="${esc(a.supplier||a.supplierName||'')}"></div></div>
      <div class="sub">Change the bill total directly, or enter quantity and rate to calculate it.</div>
    </div>
    <div class="fg"><label class="fl">${isH?'Amount (Maund)':`Amount (${esc(afmCurrencyLabel())})`}</label><input class="fi" type="number" id="ea-amount" value="${a.amount}" placeholder="0" ${afmEditManagedBy(a)?'readonly':''} oninput="markEditExpenseTotalManual();eaPayerSync()">${afmEditManagedBy(a)?`<div class="sub" style="margin-top:3px">${esc(afmEditManagedNote(a))}</div>`:''}</div>
    <div class="fg"><label class="fl">Unit</label><select class="fsel" id="ea-unit" disabled>${isH?`<option value="Maund" selected>Maund</option>`:`<option value="money" selected>${esc(afmCurrencyLabel())}</option>`}</select></div>
    <div class="fg"><label class="fl">Date</label><input class="fi" type="date" id="ea-date" value="${a.date}" ${afmEditManagedBy(a)?'readonly':''}></div>
    ${afmEditItemDetailsBox(a)}
    <div class="fg"><label class="fl">Note</label><input class="fi" id="ea-note" value="${esc(a.note||'')}" placeholder="optional"></div>
    <div class="attachment-box">
      <div class="attachment-head"><span>Reference Photos</span><small>Receipts, purchase slips, dispute proof</small></div>
      <div class="attachment-preview" id="ea-attachment-preview"></div>
      <div class="attachment-actions">
        <button class="btn-s attach-btn" onclick="captureEditActivityPhoto(event)">Take Photo</button>
        <button class="btn-s attach-btn" onclick="event.preventDefault();document.getElementById('ea-photo-input').click()">Choose Image</button>
      </div>
      <input class="hidden" id="ea-photo-input" type="file" accept="image/*" capture="environment" multiple onchange="handleEditActivityPhotoFiles(this.files);this.value=''">
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">Owner %</label><input class="fi" type="number" id="ea-owner" value="${pctVal(a.ownerPct,50)}" min="0" max="100" oninput="eaSyncSplit('owner')"></div>
      <div class="fg"><label class="fl">Partner %</label><input class="fi" type="number" id="ea-partner" value="${pctVal(a.partnerPct,100-pctVal(a.ownerPct,50))}" min="0" max="100" oninput="eaSyncSplit('partner')"></div>
    </div>
    <label style="display:flex;align-items:center;gap:8px;margin-bottom:6px;cursor:pointer"><input type="checkbox" id="ea-lp" ${a.laborPartnerOnly?'checked':''} style="width:18px;height:18px;accent-color:var(--gm)"><span style="font-size:13px;color:#880e4f">Partner Labor (deduct from partner share only)</span></label>
    <label style="display:flex;align-items:center;gap:8px;margin-bottom:12px;cursor:pointer"><input type="checkbox" id="ea-lo" ${a.laborOwnerOnly?'checked':''} style="width:18px;height:18px;accent-color:var(--gm)"><span style="font-size:13px;color:var(--gm)">Owner Labor (deduct from owner share only)</span></label>
    ${!isH && !afmEditManagedBy(a) ? `<div class="fg"><label class="fl">${a.type==='Sale'?'Who received the money?':'Who paid?'}</label><div class="pb-row"><button class="pb-btn ${(a.paidBy||'owner')==='owner'?'selected':''}" data-val="owner" onclick="eaPaidBy(this,'owner')">${afmPayerLabels(a.type==='Sale').owner}</button><button class="pb-btn ${a.paidBy==='partner'?'selected':''}" data-val="partner" onclick="eaPaidBy(this,'partner')">${afmPayerLabels(a.type==='Sale').partner}</button><button class="pb-btn ${a.paidBy==='split'?'selected':''}" data-val="split" onclick="eaPaidBy(this,'split')">${afmPayerLabels(a.type==='Sale').split}</button></div>${(S.partners||[]).length?`<select class="fsel ${a.paidBy==='partner'?'':'hidden'}" style="margin-top:8px" id="ea-paid-partner"><option value="">Select partner</option>${S.partners.map(p=>`<option value="${esc(p.id)}" ${String(p.id)===String(a.paidByPartnerId||a.partnerId||afmPrimaryPartnerId())?'selected':''}>${esc(p.name)}</option>`).join('')}</select>`:''}<div id="ea-payer-amounts" class="${a.paidBy==='split'?'':'hidden'}" style="margin-top:8px;background:var(--g1);padding:8px;border-radius:8px"><div class="sub">Actual payer amounts are separate from the cost share percentages.</div><div class="frow"><div class="fg"><label class="fl">You ${a.type==='Sale'?'received':'paid'} (${esc(afmCurrencyLabel())})</label><input class="fi" type="number" min="0" step="any" id="ea-payer-owner" value="${esc((a.payerContributions||[]).find(row=>row.type==='owner')?.amount??'')}" oninput="eaPayerSync('owner')"></div><div class="fg"><label class="fl">Bill amount</label><div class="fi">${esc(afmCurrencyLabel())} ${Number(a.amount||0).toLocaleString()}</div></div></div>${(S.partners||[]).map((p,i)=>`<div class="fg"><label class="fl">${esc(p.name)} ${a.type==='Sale'?'received':'paid'} (${esc(afmCurrencyLabel())})</label><input class="fi" type="number" min="0" step="any" id="ea-payer-partner-${i}" data-partner-id="${esc(p.id)}" value="${esc((a.payerContributions||[]).find(row=>row.type==='partner'&&String(row.partnerId)===String(p.id))?.amount??'')}" oninput="eaPayerSync('partner')"></div>`).join('')}</div></div>${afmIsMoneyActivity(a)?`<div id="ea-bank-account-wrap">${typeof bankOwnerMovementField==='function'?bankOwnerMovementField('ea-bank-account',a.type==='Sale'?'Deposited into':'Paid from',a.bankAccountId||S.bankTransactions?.find(tx=>String(tx.id)===String(a.bankTransactionId))?.accountId||''):''}</div>`:''}` : ''}
    <div style="background:var(--bll);border-radius:9px;padding:10px 12px;margin:8px 0 12px">
      <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px;color:var(--bl);font-weight:700">
        <input type="checkbox" id="ea-wx-enabled" ${wxOn?'checked':''} onchange="toggleEditWeatherFields()" style="width:18px;height:18px;accent-color:var(--bl)"> Track in weather action log
      </label>
      <div id="ea-wx-fields" class="${wxOn?'':'hidden'}" style="margin-top:9px">
        <div class="fg"><label class="fl">Weather Trigger</label><select class="fsel" id="ea-wx-trigger">${wxTriggerOpts}</select></div>
        <div class="fg"><label class="fl">Action Type</label><select class="fsel" id="ea-wx-action-type">${wxActionOpts}</select></div>
        <div class="fg"><label class="fl">Conditions Snapshot</label><input class="fi" id="ea-wx-conditions" value="${esc(a.weatherConditions||'')}" placeholder="Temp, humidity, rain, wind..."></div>
        <div class="fg"><label class="fl">Outcome / Follow-up</label><input class="fi" id="ea-wx-outcome" value="${esc(a.weatherOutcome||'')}" placeholder="Result or next step"></div>
      </div>
    </div>
    <button class="btn-p mt8" onclick="saveEditAct(${jsq(id)})">💾 Update Activity</button>
    <button class="btn-s" onclick="repeatActivity(${jsq(id)})">Repeat as New Activity Today</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>
    <button onclick="deleteAct(${jsq(id)})" style="width:100%;padding:11px;background:var(--rl);color:var(--rd);border:1.5px solid #f8bbd0;border-radius:var(--rs);font-size:14px;font-weight:600;cursor:pointer;margin-top:6px;font-family:var(--fn)">🗑 Delete Activity</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
  eaRefreshBankAccountField();
  renderEditActivityAttachmentDraft();
  if(focusItem) { const el=document.getElementById('ea-expense-item'); if(el&&!el.closest('.hidden')) { try{ el.scrollIntoView({block:'center'}); el.focus(); }catch(_){ /* non-critical: ignored */ } } }
}

function toggleEditExpenseScope(value) {
  const farmWide=document.getElementById('ea-type')?.value==='Expense'&&value==='farm';
  const context=document.getElementById('ea-field-context');
  context?.classList.toggle('hidden',farmWide);
  if(farmWide) document.querySelectorAll('#ea-field-context .ea-fchk').forEach(input=>{input.checked=false;});
}

// Item / quantity / unit / rate can be recorded on any money entry except harvest and weather notes.
// Seed, fertilizer and spray entries that already have linked purchase details keep using the purchase record.
// Only real cost entries qualify: sales have their own sold-quantity fields, harvest is a yield, owner/partner labor is a share
// deduction, and an entry paid from stock or already tied to a purchase record takes its details from that record (otherwise the
// Purchases report would count the same buy twice).
// What a ledger entry bought or used: item, quantity, rate and supplier, read from the entry itself, its linked purchase record,
// or the stock it was taken from. Returns null when the entry has no item details at all.
function afmActivityItemInfo(a) {
  const purchase=a.inputPurchaseId?(S.inputPurchases||[]).find(x=>x.id===a.inputPurchaseId):null;
  const use=a.inventoryUse||null;
  const catalogItem=typeof INPUT_PURCHASES!=='undefined'?INPUT_PURCHASES.item(a.itemId||purchase?.itemId||''):null;
  const name=String(a.itemName||a.item||purchase?.itemName||catalogItem?.name||use?.name||'').trim();
  const qtyRaw=a.qty ?? purchase?.quantity ?? use?.qty ?? null;
  const qty=qtyRaw!==null&&qtyRaw!==''&&Number(qtyRaw)>0?Number(qtyRaw):null;
  if(!name&&qty===null) return null;
  const unit=qty!==null?String(a.itemUnit||purchase?.unitLabel||use?.unit||''):'';
  const rateRaw=a.enteredUnitRate ?? (purchase?purchase.rate:null) ?? (use?use.unitCost:null) ?? null;
  const rate=rateRaw!==null&&rateRaw!==''&&Number(rateRaw)>0?Number(rateRaw):null;
  return {name,qty,unit,rate,supplier:String(a.supplier||purchase?.supplierName||''),purchase,use,fromStock:!!use&&!purchase};
}
function afmActivityItemText(info) {
  if(!info) return '';
  const qty=info.qty!==null?`${Number(info.qty.toFixed(3)).toLocaleString()}${info.unit?' '+info.unit:''}`:'';
  const rate=info.rate!==null?`${afmCurrencyLabel()} ${afmRoundMoney(info.rate).toLocaleString()}${info.unit?' per '+info.unit:''}`:'';
  return [info.name||'Item',qty,rate,info.supplier].filter(Boolean).join(' · ');
}

const LINE_ITEM_TYPES = ['Seed','Fertilizer','Spray','Irrigation','Labor (Shared)','Expense'];
function afmActivityTakesLineItem(type, activity) {
  if(!LINE_ITEM_TYPES.includes(type)) return false;
  if(!activity) return true;
  if(type==='Expense') return activity.unit!=='Maund';   // the expense editor has always been available; keep it that way
  if(activity.unit==='Maund') return false;
  if(activity.inputPurchaseId||activity.inputPurchaseDetails||activity.inventoryUse) return false;
  if(activity.finance||activity.realizedSaleRate) return false;
  return true;
}

function toggleEditExpenseEditor() {
  const type=document.getElementById('ea-type')?.value;
  const isExpense=type==='Expense';
  const prev=S.activities.find(x=>x.id===window._editActId)||null;
  document.getElementById('ea-expense-scope-wrap')?.classList.toggle('hidden',!isExpense);
  document.getElementById('ea-expense-category-wrap')?.classList.toggle('hidden',!isExpense);
  document.getElementById('ea-expense-fields')?.classList.toggle('hidden',!afmActivityTakesLineItem(type,prev));
  toggleEditExpenseScope(document.getElementById('ea-expense-scope')?.value||'field');
}

function markEditExpenseTotalManual() {
  const rate=document.getElementById('ea-expense-rate');
  if(rate&&!document.getElementById('ea-expense-fields')?.classList.contains('hidden')) rate.value='';
}

function syncEditExpenseLineTotal() {
  const qty=Number(document.getElementById('ea-expense-qty')?.value);
  const rateRaw=document.getElementById('ea-expense-rate')?.value||'';
  const rate=Number(rateRaw);
  const total=document.getElementById('ea-amount');
  if(!total)return;
  if(qty>0&&rateRaw!==''&&Number.isFinite(rate)&&rate>=0) { total.value=(qty*rate).toFixed(2).replace(/\.00$/,''); total.readOnly=true; }
  else total.readOnly=false;
}

// Jointly paid in the edit form: type one amount, the other fills from the bill total (owner is the remainder with several partners).
let eaPayerAnchor='partner';
function eaPayerSync(anchor) {
  if(anchor) eaPayerAnchor=anchor;
  const total=Math.max(0,Number(document.getElementById('ea-amount')?.value)||0);
  const ownerEl=document.getElementById('ea-payer-owner'); if(!ownerEl) return;
  const partnerEls=[...document.querySelectorAll('#ea-payer-amounts [id^="ea-payer-partner-"]')];
  const fmt=n=>String(afmRoundMoney(Math.max(0,n)));
  const ownerVal=Number(ownerEl.value)||0, partnerSum=partnerEls.reduce((n,el)=>n+(Number(el.value)||0),0);
  if(partnerEls.length===1) { if(eaPayerAnchor==='owner') partnerEls[0].value=fmt(total-ownerVal); else ownerEl.value=fmt(total-partnerSum); }
  else if(eaPayerAnchor!=='owner') ownerEl.value=fmt(total-partnerSum);
  eaRefreshBankAccountField();
}

function eaRefreshBankAccountField() {
  const wrap=document.getElementById('ea-bank-account-wrap');
  if(!wrap) return;
  const activity=(S.activities||[]).find(row=>String(row.id)===String(window._editActId||''));
  const payer=document.querySelector('#generic-modal-body .pb-btn.selected')?.dataset.val||'owner';
  const ownerAmount=payer==='owner'?(Number(document.getElementById('ea-amount')?.value)||0)
    :payer==='split'?(Number(document.getElementById('ea-payer-owner')?.value)||0):0;
  wrap.classList.toggle('hidden',!(ownerAmount>0||activity?.bankTransactionId));
}

function eaPaidBy(el, val) {
  document.querySelectorAll('#generic-modal-body .pb-btn').forEach(b => b.classList.remove('selected'));
  el.classList.add('selected');
  document.getElementById('ea-payer-amounts')?.classList.toggle('hidden',val!=='split');
  if(val==='split') { const ownerEl=document.getElementById('ea-payer-owner'); if(ownerEl&&!ownerEl.value&&![...document.querySelectorAll('#ea-payer-amounts [id^="ea-payer-partner-"]')].some(x=>x.value)) eaPayerAnchor='partner'; eaPayerSync(); }
  const partner=document.getElementById('ea-paid-partner');
  if(partner) partner.classList.toggle('hidden',val!=='partner');
  eaRefreshBankAccountField();
}

function toggleEditWeatherFields() {
  const on = document.getElementById('ea-wx-enabled')?.checked;
  document.getElementById('ea-wx-fields')?.classList.toggle('hidden', !on);
  const cond = document.getElementById('ea-wx-conditions');
  if(on && cond && !cond.value) cond.value = getCurrentWeatherSnapshot();
}

function saveEditAct(id) {
  const prev = S.activities.find(a => a.id === id) || {};
  if(REGISTER_MANAGED_SOURCES.includes(prev.source)) { toast(`This entry is generated by ${managedWhere(prev.source)}. Change it there so both stay in sync.`); return; }
  const type=document.getElementById('ea-type').value;
  const isExpense=type==='Expense';
  const isFarmWide=isExpense&&document.getElementById('ea-expense-scope')?.value==='farm';
  const fieldIds = [...document.querySelectorAll('.ea-fchk:checked')].map(x=>x.value);
  const fields = fieldIds.map(fieldId => S.fields.find(f=>String(f.id)===String(fieldId))?.name).filter(Boolean);
  if(!fields.length&&!isFarmWide) { toast('⚠️ Select at least one field. Choose farm-wide overhead for a shared expense.'); return; }
  const isLP = document.getElementById('ea-lp').checked;
  const isLO = document.getElementById('ea-lo')?.checked || false;
  const op = afmClampPct(document.getElementById('ea-owner').value, 50);
  const pp = 100-op;
  const managedBy = afmEditManagedBy(prev);
  const _eaUnit = managedBy ? (prev.unit || 'money') : document.getElementById('ea-unit').value;
  let _eaAmt = managedBy ? Number(prev.amount) : parseFloat(document.getElementById('ea-amount').value);
  const expenseQtyRaw=document.getElementById('ea-expense-qty')?.value||'';
  const expenseQty=expenseQtyRaw===''?0:Number(expenseQtyRaw);
  const expenseRateRaw=document.getElementById('ea-expense-rate')?.value||'';
  const expenseRate=expenseRateRaw===''?null:Number(expenseRateRaw);
  const expenseUnit=document.getElementById('ea-expense-unit')?.value||'';
  const expenseItem=(document.getElementById('ea-expense-item')?.value||'').trim();
  const hasLine=!document.getElementById('ea-expense-fields')?.classList.contains('hidden')&&afmActivityTakesLineItem(type,prev);
  if(hasLine&&!isExpense) {
    if(expenseQtyRaw!==''&&(!(expenseQty>0)||!Number.isFinite(expenseQty))) { toast('⚠️ Quantity must be greater than zero.'); return; }
    if(expenseRate!==null&&(!(expenseRate>=0)||!Number.isFinite(expenseRate))) { toast('⚠️ Enter a valid rate per unit.'); return; }
    if(expenseRate!==null&&!(expenseQty>0)) { toast('⚠️ Enter a quantity with the rate.'); return; }
    if(expenseQty>0&&!expenseUnit) { toast('⚠️ Choose a unit for this quantity.'); return; }
    if(expenseQty>0&&!expenseItem) { toast('⚠️ Name the item for this quantity.'); return; }
    if(expenseQty>0&&expenseRate!==null) { _eaAmt=afmRoundMoney(expenseQty*expenseRate); document.getElementById('ea-amount').value=String(_eaAmt); }
  }
  if(isExpense&&expenseQtyRaw!==''&&(!(expenseQty>0)||!Number.isFinite(expenseQty))) { toast('⚠️ Quantity must be greater than zero.'); return; }
  if(isExpense&&expenseRate!==null&&(!(expenseRate>=0)||!Number.isFinite(expenseRate))) { toast('⚠️ Enter a valid rate per unit.'); return; }
  if(isExpense&&expenseRate!==null&&!(expenseQty>0)) { toast('⚠️ Enter a quantity with the rate.'); return; }
  if(isExpense&&expenseQty>0&&!expenseUnit) { toast('⚠️ Choose a unit for this quantity.'); return; }
  if(isExpense&&!expenseItem) { toast('⚠️ Name the expense so it stays searchable in Purchases by item.'); return; }
  if(isExpense&&_eaUnit!=='money') { toast('⚠️ Expenses must use the farm currency.'); return; }
  if(isExpense&&expenseQty>0&&expenseRate!==null) { _eaAmt=afmRoundMoney(expenseQty*expenseRate); document.getElementById('ea-amount').value=String(_eaAmt); }
  else if(isExpense&&expenseQty>0&&_eaAmt>0) { const rateEl=document.getElementById('ea-expense-rate'); if(rateEl) rateEl.value=(_eaAmt/expenseQty).toFixed(4).replace(/0+$/,'').replace(/\.$/,''); }
  if(!Number.isFinite(_eaAmt) || _eaAmt < 0) { toast('⚠️ Enter a valid amount (not negative)'); return; }
  if(_eaAmt === 0 && !['Irrigation','Weather Action'].includes(type)) { toast('⚠️ Enter amount'); return; }
  const wxEnabled = document.getElementById('ea-wx-enabled')?.checked || type === 'Weather Action';
  const paidBy=managedBy?prev.paidBy:(document.querySelector('#generic-modal-body .pb-btn.selected')?.dataset.val||'owner');
  let payerContributions=null;
  if(!managedBy&&_eaUnit==='money'&&_eaAmt>0&&afmIsMoneyActivity({type:document.getElementById('ea-type').value,amount:_eaAmt,unit:_eaUnit})) {
    if(paidBy==='split') {
      const ownerPaid=Math.max(0,Number(document.getElementById('ea-payer-owner')?.value)||0), rows=ownerPaid?[{type:'owner',amount:ownerPaid}]:[];
      (S.partners||[]).forEach((partner,index)=>{ const value=Math.max(0,Number(document.getElementById(`ea-payer-partner-${index}`)?.value)||0); if(value>0) rows.push({type:'partner',partnerId:String(partner.id),amount:value}); });
      const sum=rows.reduce((n,row)=>n+row.amount,0);
      if(Math.abs(sum-_eaAmt)>Math.max(0.02,_eaAmt*0.00001)) { toast(`⚠️ Payer amounts must equal the bill total (${afmCurrencyLabel()} ${_eaAmt.toLocaleString()}).`); return; }
      payerContributions=rows;
    } else if(paidBy==='partner') {
      const partnerId=document.getElementById('ea-paid-partner')?.value||afmPrimaryPartnerId();
      if(!partnerId) { toast('⚠️ Choose the partner who paid or received this amount.'); return; }
      payerContributions=[{type:'partner',partnerId:String(partnerId),amount:_eaAmt}];
    } else payerContributions=[{type:'owner',amount:_eaAmt}];
  }
  const updated = {
    ...prev,
    id,
    type,
    fields:isFarmWide?['Farm-wide overhead']:fields,
    fieldIds:isFarmWide?[]:fieldIds,
    crop:isFarmWide?'':(S.crops.find(c=>String(c.id)===String(document.getElementById('ea-crop').value))?.name || ''),
    cropId:isFarmWide?'':(document.getElementById('ea-crop').value || ''),
    cycleId:isFarmWide?'':(document.getElementById('ea-cycle')?.value || ''),
    allocationScope:isFarmWide?'farm':'field',
    farmWide:isFarmWide,
    amount: _eaAmt,
    unit: _eaUnit,
    date: managedBy ? prev.date : (document.getElementById('ea-date').value||todayStr()),
    note: document.getElementById('ea-note').value.trim(),
    noteAuto: document.getElementById('ea-note').value.trim()===String(prev.note||'').trim() ? prev.noteAuto : false,
    ownerPct: isLO?100:(isLP?0:op),
    partnerPct: isLO?0:(isLP?100:pp),
    partnerShares: [],
    laborPartnerOnly: isLP,
    laborOwnerOnly: isLO,
    paidBy,
    paidByPartnerId: managedBy ? (prev.paidByPartnerId||'') : (document.getElementById('ea-paid-partner')?.value || prev.paidByPartnerId || afmPrimaryPartnerId()),
    weatherTrigger: wxEnabled ? (document.getElementById('ea-wx-trigger')?.value || '') : '',
    weatherActionType: wxEnabled ? (document.getElementById('ea-wx-action-type')?.value || '') : '',
    weatherConditions: wxEnabled ? (document.getElementById('ea-wx-conditions')?.value.trim() || '') : '',
    weatherOutcome: wxEnabled ? (document.getElementById('ea-wx-outcome')?.value.trim() || '') : '',
    source: prev.source,
    sourceId: prev.sourceId,
    attachments: editActivityAttachmentDraft.slice(),
    ...(isExpense?{
      isMoney:true,
      itemName:expenseItem,
      item:expenseItem,
      expenseCategory:document.getElementById('ea-expense-category')?.value||'Other',
      qty:expenseQty>0?expenseQty:null,
      itemUnit:expenseQty>0?expenseUnit:'',
      baseQuantity:expenseQty>0?expenseQty:null,
      baseUnit:expenseQty>0?expenseUnit:'',
      baseUnitRate:expenseQty>0?afmRoundMoney(_eaAmt/expenseQty):null,
      enteredUnitRate:expenseRate,
      supplier:(document.getElementById('ea-expense-supplier')?.value||'').trim(),
      currency:afmCurrencyLabel(),
    }:hasLine&&(expenseItem||expenseQty>0)?{
      itemName:expenseItem,
      item:expenseItem,
      qty:expenseQty>0?expenseQty:null,
      itemUnit:expenseQty>0?expenseUnit:'',
      baseQuantity:expenseQty>0?expenseQty:null,
      baseUnit:expenseQty>0?expenseUnit:'',
      baseUnitRate:expenseQty>0&&_eaAmt>0?afmRoundMoney(_eaAmt/expenseQty):null,
      enteredUnitRate:expenseRate,
      supplier:(document.getElementById('ea-expense-supplier')?.value||'').trim(),
    }:{}),
  };
  const keepsPurchaseDetails=!!(prev.inputPurchaseId||prev.inputPurchaseDetails||prev.inventoryUse);
  if(!isExpense&&!keepsPurchaseDetails&&!(hasLine&&(expenseItem||expenseQty>0))) ['expenseCategory','itemName','item','qty','itemUnit','baseQuantity','baseUnit','baseUnitRate','enteredUnitRate','supplier','currency'].forEach(key=>delete updated[key]);
  else if(!isExpense) delete updated.expenseCategory;
  if(payerContributions) {
    updated.payerContributions=payerContributions;
    updated.payerContributionsSnapshotV1=true;
  }
  updated.partnerShares=afmPartnerShareRows({...updated,partnerShares:[],partnerSharesSnapshotV1:false,partnerSharesAuto:false},S);
  updated.partnerSharesSnapshotV1=true;
  if(prev.realizedSaleRate && Number(prev.realizedSaleQty)>0) updated.realizedSaleRate=afmRoundMoney(_eaAmt/Number(prev.realizedSaleQty));
  if(!updated.cycleId) {
    const inferred = findCycleForActivity(updated);
    if(inferred) updated.cycleId = inferred.id;
  }
  if(typeof bankApplyOwnerMovement === 'function' && !managedBy) {
    const ownerAmount = bankOwnerAmountForActivity(updated);
    const bankResult = bankApplyOwnerMovement(updated, {
      linkType:'activity',
      accountId:ownerAmount > 0 ? (document.getElementById('ea-bank-account')?.value || '') : '',
      amount:ownerAmount,
      date:updated.date,
      direction:updated.type === 'Sale' ? 'in' : 'out',
      description:updated.type === 'Sale' ? 'Sale received' : `${updated.itemName || updated.type} paid`,
    });
    if(!bankResult.ok) {
      toast(bankResult.error || 'This linked bank movement could not be updated.');
      return;
    }
  } else if(updated.bankTransactionId && typeof bankSyncLinkedActivity === 'function' && !bankSyncLinkedActivity(updated)) {
    toast('This bank-linked ledger entry no longer matches its bank transaction. Unreconcile it or unlink it before changing its type, amount, or date.');
    return;
  }
  syncCycleFromActivity(updated);
  recordAuditTrail('activity', id, 'update', prev, updated);
  S.activities = S.activities.map(a => a.id===id ? updated : a);
  if(prev.realizedSaleRate && typeof MARKET_INTEL!=='undefined'&&MARKET_INTEL.recordHarvestSaleQuote) {
    MARKET_INTEL.removeSourceQuote(id);
    MARKET_INTEL.recordHarvestSaleQuote({id,sourceRecordId:id,crop:updated.crop,quantity:updated.realizedSaleQty,rate:updated.realizedSaleRate,date:updated.date});
  }
  refreshCycleHarvestState();
  save(); closeGenericModal(); renderLedger(); renderDash(); renderLedgerDerivedViewsIfActive(); afmRefreshInventoryViews(); toast('✅ Activity updated'); _cplReturnIfAny(); afmHistoryReturnIfAny(id);
}

const REGISTER_MANAGED_SOURCES = ['harvestSac','cottonPicking','cottonPickerPayment','khata'];
const managedWhere = src => src === 'khata' ? 'the Khata' : 'the Harvest Register';
function _cplReturnIfAny() {
  if(window._cplReturn) { const cid = window._cplReturn; window._cplReturn = null; if((S.cycles||[]).some(c => c.id === cid)) cplRender(cid); }
}
function deleteAct(id) {
  const target = S.activities.find(a => a.id === id);
  if(target && REGISTER_MANAGED_SOURCES.includes(target.source)) { toast(`This entry is managed by ${managedWhere(target.source)}. Delete it there so both stay in sync.`); return; }
  const stockNote = target && target.inventoryUse ? `\n\n${afmStockUseLabel(target.inventoryUse)} of ${target.inventoryUse.name} will go back into stock.` : '';
  // An entry that came from a purchase record takes that record with it (its supplier credit, price quote and details), otherwise they are left behind.
  const linkedPurchase = target && target.inputPurchaseId ? (S.inputPurchases||[]).find(p => p.id === target.inputPurchaseId) : null;
  const purchaseNote = linkedPurchase ? `\n\nIts purchase record (${linkedPurchase.itemName}) and any supplier credit in Khata are removed too.` : '';
  if(!confirm('Delete this activity? This cannot be undone.' + stockNote + purchaseNote)) return;
  if(target?.bankTransactionId && typeof bankDetachLinkedActivity === 'function') bankDetachLinkedActivity(target.id);
  if(linkedPurchase && typeof INPUT_PURCHASES!=='undefined') {
    const dropped = INPUT_PURCHASES.dropPurchase(linkedPurchase.id, {keepLedger:false});
    if(dropped && dropped.ok === false) { toast(`⚠️ ${dropped.error}`); return; }
  }
  if(target?.realizedSaleRate && typeof MARKET_INTEL!=='undefined') MARKET_INTEL.removeSourceQuote(target.id);
  if(target && target.inventoryUse) restoreInventory(target);
  S.activities = S.activities.filter(a => a.id !== id);
  refreshCycleHarvestState();
  save(); closeGenericModal(); renderLedger(); renderDash(); renderLedgerDerivedViewsIfActive(); afmRefreshInventoryViews(); toast('Activity deleted'); _cplReturnIfAny(); afmHistoryReturnIfAny(id);
}

function repeatActivity(id) {
  const a = S.activities.find(x => x.id === id);
  if(!a) return;
  const clone = {
    ...a,
    id: uid(),
    date: todayStr(),
    source: undefined,
    sourceId: undefined,
    attachments: attachmentList(a).map(att => ({...att, id:uid(), createdAt:new Date().toISOString()})),
  };
  if(!clone.note || clone.noteAuto) { clone.note = 'Repeated from '+fmtDate(a.date); delete clone.noteAuto; }
  // The copy is its own cost. It must never share the original's purchase record (one purchase, one ledger entry), and it starts with no stock bookkeeping of its own.
  delete clone.inputPurchaseId; delete clone.inputPurchaseDetails;
  if(a.inventoryUse) {
    const item = (S.inventory || []).find(i => i.id === a.inventoryUse.itemId);
    clone.inventoryUse = item ? {...a.inventoryUse} : undefined;
    if(clone.inventoryUse) delete clone.inventoryUse.fundingMixConsumed;
    if(item) {
      const left = item.qty !== null && item.qty !== undefined ? ` (${item.qty} ${item.unit || ''} in stock)` : '';
      if(!confirm(`Repeating this takes another ${afmStockUseLabel(a.inventoryUse)} of ${item.name} out of stock${left}. Continue?`)) return;
    } else {
      delete clone.inventoryUse;
    }
  }
  S.activities.unshift(clone);
  if(clone.inventoryUse) consumeInventory((S.inventory || []).find(i => i.id === clone.inventoryUse.itemId), clone.inventoryUse.qty, clone);
  syncCycleFromActivity(clone);
  save(); closeGenericModal(); renderLedger(); renderDash(); renderLedgerDerivedViewsIfActive(); toast('Activity repeated');
}

// ================================================================
// ADD ACTIVITY MODAL
// ================================================================
let actType = null, selFields = {}, actPaidBy = 'owner';
let _lastActivitySave = {sig:'', at:0, id:''};
let _actShareTouched = false;
let actPayerAmountsDraft = {owner:'', partners:{}};

// "Owner paid / Partner paid / Jointly paid" (a sale reads "received").
function afmPayerLabels(isSale) {
  const verb=isSale?'received':'paid';
  return {owner:`🧑 Owner ${verb}`,partner:`🤝 Partner ${verb}`,split:`⚖️ Jointly ${verb}`};
}
function afmSetPayerButtonLabels(isSale) {
  const labels=afmPayerLabels(isSale);
  document.querySelectorAll('#paid-by-row .pb-btn').forEach(b=>{ b.textContent=labels[b.dataset.val]||b.textContent; });
  const label=document.getElementById('paid-by-label'); if(label) label.textContent=isSale?'Who received the money?':'Who paid?';
}

function selectPaidBy(el, val) {
  actPaidBy = val;
  document.querySelectorAll('.pb-btn').forEach(b => b.classList.remove('selected'));
  el.classList.add('selected');
  toggleActivityPayerSelect();
  updateSettlementPreview();
}

function toggleActivityPayerSelect() {
  const wrap = document.getElementById('act-partner-payer-wrap');
  const select = document.getElementById('act-paid-partner');
  if(wrap && select) {
    const selected=select.value||afmPrimaryPartnerId();
    select.innerHTML = (S.partners || []).map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
    if(selected && (S.partners||[]).some(p=>String(p.id)===String(selected))) select.value=selected;
    wrap.classList.toggle('hidden', actPaidBy !== 'partner' || !S.partners?.length);
  }
  renderActivityPayerAmounts();
  renderActivityBankAccountChoice();
}

function renderActivityBankAccountChoice() {
  const host = document.getElementById('act-bank-account-wrap');
  if(!host || typeof bankOwnerMovementField !== 'function') return;
  const bankContext = !!_bankActivityContext;
  const moneyActivity = actType && !['Harvest','Weather Action'].includes(actType);
  const stockItem = (S.inventory || []).find(item => String(item.id) === String(document.getElementById('stock-item')?.value || ''));
  const stockFundingManaged = !!(stockItem && Array.isArray(stockItem.fundingMix) && stockItem.fundingMix.length);
  const ownerAmount = actPaidBy === 'owner' ? Number(document.getElementById('total-cost')?.value) || 0
    : actPaidBy === 'split' ? Number(actPayerAmountsDraft.owner) || 0 : 0;
  const show = moneyActivity && !bankContext && !stockFundingManaged && ownerAmount > 0;
  const accountId = show ? (document.getElementById('act-bank-account')?.value || '') : '';
  host.innerHTML = bankOwnerMovementField('act-bank-account', actType === 'Sale' ? 'Deposited into' : 'Paid from', accountId);
  host.classList.toggle('hidden', !show);
}

function renderActivityPayerAmounts() {
  const host=document.getElementById('act-payer-amount-rows');
  const wrap=document.getElementById('act-payer-contributions');
  if(!host||!wrap) return;
  wrap.classList.toggle('hidden',actPaidBy!=='split');
  if(actPaidBy!=='split') return;
  const total=Number(document.getElementById('total-cost')?.value)||0;
  const action=actType==='Sale'?'received':'paid';
  if(!actPayerAmountsDraft.owner && !Object.values(actPayerAmountsDraft.partners).some(Boolean)) actPayerAnchor='partner';
  host.innerHTML=`<div class="frow"><div class="fg"><label class="fl">You ${action} (${afmCurrencyLabel()})</label><input class="fi" type="number" min="0" step="any" id="act-payer-owner-amount" value="${esc(actPayerAmountsDraft.owner)}" oninput="setActivityPayerDraft('owner','',this.value)"></div><div class="fg"><label class="fl">Bill total</label><div class="fi" id="act-payer-total" style="background:var(--g1)">${afmCurrencyLabel()} ${total.toLocaleString()}</div></div></div>`+
    (S.partners||[]).map((partner,index)=>`<div class="fg"><label class="fl">${esc(partner.name)} ${action} (${afmCurrencyLabel()})</label><input class="fi" type="number" min="0" step="any" id="act-payer-partner-${index}" data-partner-id="${esc(partner.id)}" value="${esc(actPayerAmountsDraft.partners[String(partner.id)]??'')}" oninput="setActivityPayerDraft('partner',${jsq(partner.id)},this.value)"></div>`).join('');
  afmAutoFillPayerAmounts();
}

// Jointly paid: type one person's amount and the rest is filled in from the bill total.
// With one partner the other box mirrors it; with several partners the owner's box is the remainder unless the owner typed it.
let actPayerAnchor = 'partner';
function afmAutoFillPayerAmounts() {
  if(actPaidBy!=='split') return;
  const total=Math.max(0,Number(document.getElementById('total-cost')?.value)||0);
  const partners=S.partners||[];
  const ownerEl=document.getElementById('act-payer-owner-amount');
  const partnerEls=partners.map((p,i)=>document.getElementById(`act-payer-partner-${i}`));
  const totalEl=document.getElementById('act-payer-total'); if(totalEl) totalEl.textContent=`${afmCurrencyLabel()} ${total.toLocaleString()}`;
  if(!ownerEl) return;
  const fmt=n=>String(afmRoundMoney(Math.max(0,n)));
  const ownerVal=Number(ownerEl.value)||0, partnerSum=partnerEls.reduce((n,el)=>n+(Number(el?.value)||0),0);
  if(partners.length===1 && partnerEls[0]) {
    if(actPayerAnchor==='owner') partnerEls[0].value=fmt(total-ownerVal); else ownerEl.value=fmt(total-partnerSum);
  } else if(actPayerAnchor!=='owner') ownerEl.value=fmt(total-partnerSum);
  actPayerAmountsDraft.owner=ownerEl.value;
  partners.forEach((p,i)=>{ if(partnerEls[i]) actPayerAmountsDraft.partners[String(p.id)]=partnerEls[i].value; });
}

function setActivityPayerDraft(type, partnerId, value) {
  if(type==='owner') { actPayerAmountsDraft.owner=value; actPayerAnchor='owner'; }
  else { actPayerAmountsDraft.partners[String(partnerId)]=value; actPayerAnchor='partner'; }
  afmAutoFillPayerAmounts();
  renderActivityBankAccountChoice();
  updateSettlementPreview();
}

function readActivityPayerContributions(total) {
  const amount=Math.max(0,Number(total)||0);
  if(actPaidBy==='owner') return {ok:true,rows:amount?[{type:'owner',amount}]:[]};
  if(actPaidBy==='partner') {
    const partnerId=document.getElementById('act-paid-partner')?.value||afmPrimaryPartnerId();
    if(!partnerId) return {ok:false,error:'Choose the partner who paid or received this amount.'};
    return {ok:true,rows:amount?[{type:'partner',partnerId:String(partnerId),amount}]:[]};
  }
  const ownerAmount=Math.max(0,Number(document.getElementById('act-payer-owner-amount')?.value??actPayerAmountsDraft.owner)||0);
  const rows=ownerAmount?[{type:'owner',amount:ownerAmount}]:[];
  (S.partners||[]).forEach((partner,index)=>{
    const paid=Math.max(0,Number(document.getElementById(`act-payer-partner-${index}`)?.value??actPayerAmountsDraft.partners[String(partner.id)])||0);
    if(paid>0) rows.push({type:'partner',partnerId:String(partner.id),amount:paid});
  });
  const sum=rows.reduce((n,row)=>n+row.amount,0);
  if(Math.abs(sum-amount)>Math.max(0.02,amount*0.00001)) return {ok:false,error:`Actual payment amounts must equal the bill total (${afmCurrencyLabel()} ${amount.toLocaleString()}).`};
  return {ok:true,rows};
}

function updateSettlementPreview() {
  afmAutoFillPayerAmounts();
  const total = parseFloat(document.getElementById('total-cost')?.value)||0;
  const spEl = document.getElementById('settlement-preview');
  if(!spEl) return;
  if(!total) { spEl.classList.add('hidden'); return; }
  spEl.classList.remove('hidden');
  const op = afmClampPct(document.getElementById('act-owner-pct')?.value, 50);
  const isSale = actType === 'Sale';
  const payments=readActivityPayerContributions(total);
  if(!payments.ok) { spEl.textContent=payments.error; spEl.style.background='var(--al)'; spEl.style.color='#856404'; return; }
  const basis={amount:total,ownerPct:op,partnerPct:100-op,fieldIds:Object.keys(selFields||{}),fields:selectedActivityFieldNames()};
  const rows=(S.partners||[]).map(partner=>{
    const share=afmPartnerShareAmount(basis,partner.id,S);
    const paid=payments.rows.filter(row=>row.type==='partner'&&String(row.partnerId)===String(partner.id)).reduce((n,row)=>n+row.amount,0);
    const balance=isSale?paid-share:share-paid;
    return {name:partner.name,balance};
  }).filter(row=>Math.abs(row.balance)>=0.005);
  spEl.innerHTML=rows.length?rows.map(row=>row.balance>0?`${esc(row.name)} owes you <b>${fmtRs(Math.abs(row.balance))}</b>`:`You owe ${esc(row.name)} <b>${fmtRs(Math.abs(row.balance))}</b>`).join('<br>'):'Payer amounts match each partner’s cost share.';
  spEl.style.background='var(--bll)'; spEl.style.color='var(--bl)';
}

function selectedActivityFieldNames() {
  return Object.keys(selFields).map(f => selFields[f].name);
}

function populateActContextSelects() {
  const trig = document.getElementById('act-wx-trigger');
  if(trig) trig.innerHTML = WX_TRIGGERS.map(t=>`<option>${esc(t)}</option>`).join('');
  const at = document.getElementById('act-wx-action-type');
  if(at) at.innerHTML = WX_ACTION_TYPES.map(t=>`<option>${esc(t)}</option>`).join('');
}

function rebuildCycleSelectForAdd(preferredId) {
  const sel = document.getElementById('act-cycle-select');
  if(!sel) return;
  const fields = selectedActivityFieldNames();
  const crop = document.getElementById('act-crop-select')?.value || '';
  const date = document.getElementById('act-date')?.value || '';
  const matches = matchingCyclesForEntry(fields, crop, date);
  const otherCycles = (S.cycles||[]).filter(c => !matches.some(m => m.id === c.id));
  const prev = preferredId !== undefined ? preferredId : sel.value;
  sel.innerHTML = cycleOptionsHtml(prev, matches) + (otherCycles.length ? `<optgroup label="Other cycles · manual link">${otherCycles.map(c=>`<option value="${esc(c.id)}" ${prev===c.id?'selected':''}>${esc(cycleOptionText(c))}</option>`).join('')}</optgroup>` : '');
  if(prev && [...sel.options].some(o => o.value === prev)) sel.value = prev;
  else if(matches.length === 1) sel.value = matches[0].id;
  else sel.value = '';
  applyCycleShareDefault();
  updateActivityCycleWarning();
}

function updateActivityCycleWarning() {
  const host=document.getElementById('act-cycle-match-warning');if(!host)return;
  const cycleId=document.getElementById('act-cycle-select')?.value||'';
  const cycle=(S.cycles||[]).find(row=>String(row.id)===String(cycleId));
  const fields=selectedActivityFieldNames(),crop=document.getElementById('act-crop-select')?.value||'',date=document.getElementById('act-date')?.value||'';
  const probe={fields,crop,date,fieldIds:Object.keys(selFields||{}).map(String)};
  const mismatch=!!cycle&&!cycleMatchesActivity(cycle,probe,true);
  host.textContent=mismatch?`Manual link warning: this activity does not match ${cycle.crop} on ${(cycle.fields||[]).join(', ')} or falls outside its dates. It will affect that cycle’s costs and profit if you continue.`:'';
  host.hidden=!mismatch;
}

function confirmActivityCycleLink(fields,crop,date,cycleId) {
  if(!cycleId)return true;
  const cycle=(S.cycles||[]).find(row=>String(row.id)===String(cycleId));
  if(!cycle)return true;
  const refs=(fields||[]).map(String),names=refs.map(ref=>(S.fields||[]).find(field=>String(field.id)===ref)?.name||ref);
  const probe={fieldIds:refs,fields:names,crop:String(crop||''),date:String(date||'')};
  if(cycleMatchesActivity(cycle,probe,true))return true;
  return confirm(`This activity does not match ${cycle.crop} on ${(cycle.fields||[]).join(', ')} or falls outside its dates. Linking it will change that cycle's costs and profit. Link it anyway?`);
}

// New entries start with the share agreed for the chosen / matching crop cycle (until the user edits the split by hand)
function applyCycleShareDefault() {
  const hint = document.getElementById('act-share-hint');
  if(_actShareTouched) return;
  if(actType === 'Labor (Partner)' || actType === 'Labor (Owner)') { if(hint) hint.textContent = ''; return; }
  const cid = document.getElementById('act-cycle-select')?.value || '';
  const fields = selectedActivityFieldNames();
  const crop = document.getElementById('act-crop-select')?.value || '';
  const date = document.getElementById('act-date')?.value || '';
  const cyc = cid ? (S.cycles || []).find(c => c.id === cid) : (fields.length ? findCycleForActivity({fields, crop, date}) : null);
  const op = cyc ? arrangementOwnerPct(cyc.id) : 50;
  const oe = document.getElementById('act-owner-pct'), pe = document.getElementById('act-partner-pct');
  if(oe) oe.value = op;
  if(pe) pe.value = 100 - op;
  if(hint) hint.textContent = cyc && op !== 50 ? `Using the ${cyc.crop} cycle share: you ${op}% / partner ${100 - op}%` : '';
  try { updateSharePreview(); calcDistribution(); updateSettlementPreview(); } catch(_) { typeof afmLogHandled === 'function' && afmLogHandled('app:applyCycleShareDefault', _); }
}

function toggleActWeatherFields(force) {
  const chk = document.getElementById('act-wx-enabled');
  const isWeather = actType === 'Weather Action';
  if(chk) {
    if(isWeather) chk.checked = true;
    if(force !== undefined) chk.checked = !!force || isWeather;
  }
  const on = !!(chk?.checked || isWeather);
  document.getElementById('act-wx-fields')?.classList.toggle('hidden', !on);
  const cond = document.getElementById('act-wx-conditions');
  if(on && cond && !cond.value) cond.value = getCurrentWeatherSnapshot();
}

let _expenseTotalDerived = false;

function clearActivityFormError() {
  const box=document.getElementById('act-form-error');
  if(box){box.textContent='';box.classList.add('hidden');}
  document.querySelectorAll('#modal-overlay [aria-invalid="true"]').forEach(el=>el.removeAttribute('aria-invalid'));
}

function activityFormError(message, targetId) {
  const box=document.getElementById('act-form-error');
  if(box){box.textContent=message;box.classList.remove('hidden');}
  const target=targetId&&document.getElementById(targetId);
  if(target){target.setAttribute('aria-invalid','true');target.scrollIntoView?.({block:'center',behavior:'smooth'});target.focus?.({preventScroll:true});}
  return false;
}

function markExpenseTotalManual() {
  _expenseTotalDerived=false;
  const total=document.getElementById('total-cost');
  if(total) total.readOnly=false;
  const hint=document.getElementById('act-expense-math');
  if(hint&&actType==='Expense') hint.textContent='Bill total entered manually. Add quantity and rate if you want a comparable unit cost.';
}

function syncExpenseLineTotal() {
  const qty=Number(document.getElementById('act-expense-qty')?.value);
  const rate=Number(document.getElementById('act-expense-rate')?.value);
  const total=document.getElementById('total-cost');
  const hint=document.getElementById('act-expense-math');
  if(!total) return;
  if(qty>0&&rate>=0&&document.getElementById('act-expense-rate')?.value!=='') {
    total.value=(qty*rate).toFixed(2).replace(/\.00$/,'');
    total.readOnly=true;
    _expenseTotalDerived=true;
    if(hint) hint.textContent=`Bill total is calculated: ${qty.toLocaleString()} ${document.getElementById('act-expense-unit')?.value||'units'} × ${afmCurrencyLabel()} ${rate.toLocaleString()} per unit.`;
  } else {
    total.readOnly=false;
    _expenseTotalDerived=false;
    if(hint) hint.textContent='Add the bill total, or enter quantity and rate to calculate it.';
  }
  clearActivityFormError();
  calcDistribution();
}

function toggleExpenseScope(value) {
  const farmWide=actType==='Expense'&&value==='farm';
  document.getElementById('activity-field-context')?.classList.toggle('hidden',farmWide);
  if(farmWide) {
    selFields={};
    document.querySelectorAll('.fchip').forEach(chip=>{chip.classList.remove('selected');chip.setAttribute('aria-checked','false');});
    rebuildCycleSelectForAdd('');
  }
  document.getElementById('dist-preview')?.classList.toggle('hidden',farmWide);
  clearActivityFormError();
  renderActivityGuidance();
  updateSharePreview();
}

function openActivityKnowledgeGuide(cropId) {
  _afmHandlingPopState=true;
  closeModalAct();
  if(window.history?.state?.modal==='modal-overlay') window.history.replaceState({__villicusApp:true,page:_afmCurrentRoute},'');
  _afmHandlingPopState=false;
  showPage('intelligence');
  FARM_ADVISOR.guide(`crop:${String(cropId||'')}`);
}

function renderActivityGuidance() {
  const host=document.getElementById('act-kb-guidance');
  if(!host) return;
  const type=actType||'';
  const relevant=['Seed','Fertilizer','Spray','Irrigation','Expense'].includes(type);
  const farmWide=type==='Expense'&&document.getElementById('act-expense-scope')?.value==='farm';
  const cropName=document.getElementById('act-crop-select')?.value||'';
  const cropId=(typeof FARM_KB!=='undefined'&&FARM_KB.cropId)?FARM_KB.cropId(cropName):'';
  const fieldIds=Object.keys(selFields||{}).map(String);
  const cycleId=document.getElementById('act-cycle-select')?.value||'';
  const cycle=(S.cycles||[]).find(row=>String(row.id)===String(cycleId));
  if(!relevant||farmWide||!cropId||!fieldIds.length||!cycle) {host.innerHTML='';host.classList.add('hidden');return;}
  const start=String(cycle.start||cycle.sowingDate||cycle.sowDate||'');
  const eventDate=document.getElementById('act-date')?.value||todayStr();
  const startTime=Date.parse(`${start}T00:00:00`),eventTime=Date.parse(`${eventDate}T00:00:00`);
  if(!Number.isFinite(startTime)||!Number.isFinite(eventTime)){host.innerHTML='';host.classList.add('hidden');return;}
  const day=Math.floor((eventTime-startTime)/86400000);
  const guide=FARM_KB.fieldGuide(cropId);
  const timing=FARM_KB.cycleTiming?FARM_KB.cycleTiming(cycle):null,begins=item=>FARM_KB.timedDay?FARM_KB.timedDay(timing,Number(item.start_day||0)):Number(item.start_day||0);
  const stages=(guide?.stages||[]).slice().sort((a,b)=>begins(a)-begins(b));
  const stage=stages.filter(item=>begins(item)<=day).slice(-1)[0]||stages[0];
  if(!stage){host.innerHTML='';host.classList.add('hidden');return;}
  const region=FARM_KB.regionContext();
  const matched=[];
  fieldIds.forEach(id=>{
    const field=(S.fields||[]).find(row=>String(row.id)===id);
    if(!field)return;
    const soil=FARM_KB.soilProfile(field);
    FARM_KB.matchFieldMoments({cropId,stageId:stage.id,soil,region,profile:timing?timing.profile:''}).forEach(moment=>{
      if(!matched.some(row=>row.moment.id===moment.id)) matched.push({moment,field,soil});
    });
  });
  matched.sort((a,b)=>(a.moment.priority==='high'?0:1)-(b.moment.priority==='high'?0:1));
  const shown=matched.slice(0,2);
  const crop=esc(FARM_KB.canonical(cropId)||cropName),stageName=esc(stage.name||stage.id);
  const soilText=row=>esc(row.soil?.label||'Soil profile not recorded');
  const cards=shown.map(({moment,field,soil})=>`<article class="act-kb-moment"><b>${esc(moment.title)}</b><small>${esc(field.name)} · ${soilText({soil})}</small><p><strong>Check:</strong> ${esc(moment.check||moment.trigger||'Inspect the crop before acting.')}</p>${moment.do?`<p><strong>Do:</strong> ${esc(moment.do)}</p>`:''}${moment.avoid?`<p class="act-kb-avoid"><strong>Avoid:</strong> ${esc(moment.avoid)}</p>`:''}</article>`).join('');
  const caution=type==='Spray'?'<span>Confirm diagnosis, local threshold and label before applying any product.</span>':'';
  host.innerHTML=`<div class="act-kb-head"><div><span>Farm Intelligence · ${crop}</span><b>${stageName} · day ${day}</b></div><button type="button" onclick="openActivityKnowledgeGuide(${jsq(cropId)})">Full guide</button></div>${cards||'<p class="sub">No field moment matches this soil and region at the current stage. Open the full guide before changing the plan.</p>'}${caution}`;
  host.classList.remove('hidden');
}

// Set while Add Activity was opened from a bank payment: the saved expense/stock purchase is linked to that bank row.
let _bankActivityContext = null;

function bankActivityModeApply() {
  const ctx = _bankActivityContext;
  const bankName = ctx && typeof bankAccount === 'function' ? (bankAccount(ctx.accountId)?.name || 'bank account') : '';
  document.querySelectorAll('.act-bank-banner').forEach(el => {
    el.classList.toggle('hidden', !ctx);
    el.textContent = !ctx ? '' : ctx.direction === 'in'
      ? `Deposited into ${bankName} · ${fmtDate(ctx.date)} · ${fmtRs(ctx.amount)}. Record the sale this deposit was for; the sale amount and date must match the deposit.`
      : `Paid from ${bankName} · ${fmtDate(ctx.date)} · ${fmtRs(ctx.amount)}. Choose the expense or stock purchase this payment was for; the bill must match this amount and date.`;
  });
  const allowed = ctx && ctx.direction === 'in' ? ['Sale'] : (typeof BANK_PAYABLE_ACTIVITY_TYPES !== 'undefined' ? BANK_PAYABLE_ACTIVITY_TYPES : []);
  document.querySelectorAll('#step-1 .atb').forEach(tile => tile.classList.toggle('hidden', !!ctx && !allowed.includes(tile.dataset.type)));
  if(ctx) {
    actPaidBy = 'owner';
    document.getElementById('paid-by-section')?.classList.add('hidden');
    const date = document.getElementById('act-date'); if(date) date.value = ctx.date;
    const total = document.getElementById('total-cost'); if(total && !total.value) total.value = String(ctx.amount);
  }
}

function openAddActivity(type, opts) {
  const bankContext = opts && opts.bankContext || null;
  if(type==='Irrigation' && !bankContext) { openIrrigationEntry(); return; }
  _bankActivityContext = bankContext;
  // Always reset: a bank context left behind by an abandoned flow must never attach a payment to a normal activity.
  if(typeof INPUT_PURCHASES !== 'undefined') INPUT_PURCHASES.setBankContext(bankContext);
  selFields = {};
  activityAttachmentDraft = [];
  actType = null;
  _expenseTotalDerived=false;
  clearActivityFormError();
  ['act-expense-category','act-expense-item','act-expense-qty','act-expense-unit','act-expense-rate','act-expense-supplier'].forEach(id=>{const el=document.getElementById(id);if(el)el.value='';});
  const expenseScope=document.getElementById('act-expense-scope');if(expenseScope)expenseScope.value='field';
  const expenseTotal=document.getElementById('total-cost');if(expenseTotal)expenseTotal.readOnly=false;
  actPaidBy = 'owner';
  actPayerAmountsDraft = {owner:'', partners:{}}; actPayerAnchor = 'partner';
  _actShareTouched = false;
  try { refreshStockUseSection(); } catch(_) { typeof afmLogHandled === 'function' && afmLogHandled('app:openAddActivity', _); }
  document.querySelectorAll('.fchip').forEach(c => c.classList.remove('selected'));
  document.querySelectorAll('.atb').forEach(b => b.classList.remove('selected'));
  const de = document.getElementById('act-date'); if(de) de.value = todayStr();
  ['total-cost','act-note','conv-mnd','conv-100kg','conv-kg','act-wx-conditions','act-wx-outcome'].forEach(id => { const e=document.getElementById(id); if(e) e.value=''; });
  populateActContextSelects();
  const wxChk = document.getElementById('act-wx-enabled'); if(wxChk) wxChk.checked = false;
  document.getElementById('act-wx-fields')?.classList.add('hidden');
  // Reset paid-by buttons
  document.querySelectorAll('.pb-btn').forEach(b => b.classList.toggle('selected', b.dataset.val === 'owner'));
  toggleActivityPayerSelect();
  document.getElementById('settlement-preview')?.classList.add('hidden');
  // FIX #31: reset share fields to visible default 50, not blank
  const op=document.getElementById('act-owner-pct'); if(op) op.value='50';
  const pp=document.getElementById('act-partner-pct'); if(pp) pp.value='50';
  document.getElementById('dist-preview').classList.add('hidden');
  rebuildCycleSelectForAdd('');
  document.getElementById('modal-overlay').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  renderActivityAttachmentDraft();
  bankActivityModeApply();
  if(type) selectActType(type);
  else { document.getElementById('step-1').classList.remove('hidden'); document.getElementById('step-2').classList.add('hidden'); }
}

function selectActType(t) {
  clearActivityFormError();
  if(t==='Irrigation') { closeModalAct(); openIrrigationEntry(); return; }
  actType = t;
  document.querySelectorAll('.atb').forEach(b => b.classList.remove('selected'));
  const btn = document.querySelector(`.atb[data-type="${t}"]`);
  if(btn) btn.classList.add('selected');
  document.getElementById('step-1').classList.add('hidden');
  document.getElementById('step-2').classList.remove('hidden');
  document.getElementById('step2-title').textContent = t + ' — Select Fields';
  const isH = t==='Harvest', isLP = t==='Labor (Partner)', isLO = t==='Labor (Owner)', isWeather = t==='Weather Action', isSale=t==='Sale', isExpense=t==='Expense';
  document.getElementById('harvest-section').classList.toggle('hidden',!isH);
  document.getElementById('expense-section').classList.toggle('hidden',isH||isWeather);
  document.getElementById('paid-by-section')?.classList.toggle('hidden',isH||isWeather);
  document.getElementById('activity-share-override')?.classList.toggle('hidden',isWeather);
  document.getElementById('activity-expense-scope-wrap')?.classList.toggle('hidden',!isExpense);
  document.getElementById('expense-line-fields')?.classList.toggle('hidden',!isExpense);
  const scope=document.getElementById('act-expense-scope');
  const farmWide=isExpense&&scope?.value==='farm';
  document.getElementById('activity-field-context')?.classList.toggle('hidden',farmWide);
  document.getElementById('act-share-title').textContent=isH?'Harvest share':isSale?'Revenue share':'Expense share';
  document.getElementById('act-share-hint').textContent=isH?'How recorded yield is divided between the owner and partners.':isSale?'How sale value is divided; separate from who received the cash.':'How this cost is shared; separate from who paid the bill.';
  document.getElementById('amount-cost-label').textContent=isSale?'Sale amount':isExpense?'Bill total':'Total Amount';
  afmSetPayerButtonLabels(isSale);
  document.getElementById('activity-weather-toggle-wrap')?.classList.toggle('hidden',!['Spray','Irrigation','Weather Action'].includes(t));
  document.getElementById('labor-partner-note').classList.toggle('hidden',!isLP&&!isLO);
  if(isLO) document.getElementById('labor-partner-note').innerHTML='⚠️ This labor cost is <strong>deducted from owner\'s share only</strong>. Partner\'s 50% produce share is not affected.';
  else document.getElementById('labor-partner-note').innerHTML='⚠️ This labor cost is <strong>deducted from partner\'s share only</strong>. Your 50% produce share is not affected.';
  // Reset share override
  const op = document.getElementById('act-owner-pct'), pp = document.getElementById('act-partner-pct');
  if(op) op.value = isLO ? 100 : (isLP ? 0 : 50);
  if(pp) pp.value = isLO ? 0 : (isLP ? 100 : 50);
  _actShareTouched = false;
  refreshStockUseSection();
  rebuildFieldChips();
  rebuildCycleSelectForAdd();
  populateActContextSelects();
  if(isWeather) {
    const at = document.getElementById('act-wx-action-type');
    if(at) at.value = 'Field note';
  }
  toggleActWeatherFields(isWeather);
  if(typeof INPUT_PURCHASES !== 'undefined') INPUT_PURCHASES.renderActivityFields(t);
  bankActivityModeApply();
  renderActivityBankAccountChoice();
  toggleExpenseScope(scope?.value||'field');
  renderActivityGuidance();
  if(typeof hsfRenderBanner === 'function') hsfRenderBanner(t);
}

function rebuildFieldChips() {
  const list = document.getElementById('field-select-list');
  list.innerHTML = S.fields.map(f => {
    const tags = [f.saline?'<span class="tag tag-red">Salinity recorded</span>':'', f.thaika?'<span class="fcht">Thaika</span>':''].filter(Boolean).join('');
    return `<div class="fchip" data-fid="${esc(f.id)}" role="checkbox" tabindex="0" aria-checked="false" aria-label="Select ${esc(f.name)}" onclick="toggleField(this,${jsq(f.id)},${Number(f.acres)||0})" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();toggleField(this,${jsq(f.id)},${Number(f.acres)||0})}">
      <div><div class="fchn">${f.saline?'⚠️ ':''}${esc(f.name)}</div><div class="fchm">${f.acres}ac · ${esc(f.location)} · ${esc(FARM_KB.soilProfile(f).label)}</div></div>
      <div style="display:flex;align-items:center;gap:4px">${tags}</div></div>`;
  }).join('');
}

function backToStep1() { document.getElementById('step-1').classList.remove('hidden'); document.getElementById('step-2').classList.add('hidden'); }

function closeModalAct() {
  document.getElementById('modal-overlay').classList.add('hidden'); document.body.style.overflow='';
  if(_bankActivityContext) {
    _bankActivityContext = null;
    if(typeof INPUT_PURCHASES !== 'undefined') INPUT_PURCHASES.setBankContext(null);
    bankActivityModeApply();
  }
}

function toggleField(el, fid, acres) {
  if(selFields[fid]) { delete selFields[fid]; el.classList.remove('selected'); }
  else { selFields[fid] = {name: S.fields.find(f=>f.id===fid)?.name||fid, acres}; el.classList.add('selected'); }
  el.setAttribute('aria-checked',String(!!selFields[fid]));
  rebuildCycleSelectForAdd();
  calcDistribution();
  renderActivityGuidance();
}

function calcDistribution() {
  const total = parseFloat(document.getElementById('total-cost')?.value)||0;
  afmAutoFillPayerAmounts();   // keeps "Jointly paid" amounts in step with the bill total, even before a field is picked
  renderActivityBankAccountChoice();
  const fields = Object.keys(selFields);
  if(actType==='Expense'&&document.getElementById('act-expense-scope')?.value==='farm') { document.getElementById('dist-preview')?.classList.add('hidden'); updateSharePreview(); updateSettlementPreview(); return; }
  if(!fields.length || total<=0) { document.getElementById('dist-preview').classList.add('hidden'); return; }
  document.getElementById('dist-preview').classList.remove('hidden');
  const totalAcres = fields.reduce((s,f) => s+selFields[f].acres, 0);
  let html = '';
  let allocated = 0;
  fields.forEach((f, i) => {
    const isLast = i === fields.length - 1;
    const cost = isLast ? (total - allocated) : Math.round(total*(selFields[f].acres/totalAcres));
    allocated += cost;
    html += `<div class="dist-row"><span>${esc(selFields[f].name)}</span><span style="font-weight:600">${fmtRs(cost)}</span></div>`;
  });
  document.getElementById('dist-table').innerHTML = html;
  updateSharePreview();
  updateSettlementPreview();
}

function syncSplit(caller) {
  _actShareTouched = true;
  const opEl = document.getElementById('act-owner-pct');
  const ppEl = document.getElementById('act-partner-pct');
  const warnEl = document.getElementById('split-warn');
  if(!opEl || !ppEl) return;
  const val = parseFloat(caller==='owner' ? opEl.value : ppEl.value) || 0;
  const clamped = Math.min(100, Math.max(0, val));
  if(caller==='owner') { opEl.value = clamped; ppEl.value = 100 - clamped; }
  else { ppEl.value = clamped; opEl.value = 100 - clamped; }
  if(warnEl) warnEl.style.display = 'none';
  updateSharePreview(); updateSettlementPreview();
}

function eaSyncSplit(caller) {
  const opEl = document.getElementById('ea-owner');
  const ppEl = document.getElementById('ea-partner');
  if(!opEl || !ppEl) return;
  const val = parseFloat(caller==='owner' ? opEl.value : ppEl.value) || 0;
  const clamped = Math.min(100, Math.max(0, val));
  if(caller==='owner') { opEl.value = clamped; ppEl.value = 100 - clamped; }
  else { ppEl.value = clamped; opEl.value = 100 - clamped; }
}

function updateSharePreview() {
  const total = parseFloat(document.getElementById('total-cost')?.value)||0;
  const op = afmClampPct(document.getElementById('act-owner-pct')?.value, 50);
  const pp = 100-op;
  if(document.getElementById('act-partner-pct')) document.getElementById('act-partner-pct').value = pp;
  const isLP = actType==='Labor (Partner)';
  document.getElementById('owner-share').textContent = isLP ? fmtRs(0) : fmtRs(total*op/100);
  document.getElementById('partner-share').textContent = isLP ? fmtRs(total)+' (from partner)' : fmtRs(total*pp/100);
}

function saveActivity() {
  if(typeof INPUT_PURCHASES !== 'undefined' && INPUT_PURCHASES.isInputType(actType) && INPUT_PURCHASES.activityDraft(actType)) {
    return INPUT_PURCHASES.saveActivityPurchase();
  }
  clearActivityFormError();
  const fields = Object.keys(selFields);
  const isFarmWide=actType==='Expense'&&document.getElementById('act-expense-scope')?.value==='farm';
  if(!fields.length&&!isFarmWide) return activityFormError('Choose at least one field. Farm-wide overhead is available for generic expenses.', 'field-select-list');
  const isH = actType==='Harvest', isLP = actType==='Labor (Partner)', isLO = actType==='Labor (Owner)', isIrr = actType==='Irrigation', isWeather = actType==='Weather Action', isExpense=actType==='Expense';
  const expenseQtyRaw=document.getElementById('act-expense-qty')?.value||'';
  const expenseQty=expenseQtyRaw===''?0:Number(expenseQtyRaw);
  const expenseRateRaw=document.getElementById('act-expense-rate')?.value||'';
  const expenseRate=expenseRateRaw===''?null:Number(expenseRateRaw);
  const expenseUnit=document.getElementById('act-expense-unit')?.value||'';
  if(isExpense&&expenseQtyRaw!==''&&(!(expenseQty>0)||!Number.isFinite(expenseQty))) return activityFormError('Quantity must be greater than zero.', 'act-expense-qty');
  if(isExpense&&expenseRate!==null&&(!(expenseRate>=0)||!Number.isFinite(expenseRate))) return activityFormError('Enter a valid rate per unit.', 'act-expense-rate');
  if(isExpense&&expenseRate!==null&&!(expenseQty>0)) return activityFormError('Enter a quantity when you provide a per-unit rate.', 'act-expense-qty');
  if(isExpense&&expenseQty>0&&!expenseUnit) return activityFormError('Choose the unit for this quantity.', 'act-expense-unit');
  let amount, unit;
  if(isH) {
    amount = parseFloat(document.getElementById('conv-mnd')?.value)||0;
    unit = 'Maund';
    if(!amount) return activityFormError('Enter the harvested quantity.', 'conv-mnd');
  } else {
    amount = Math.max(0, parseFloat(document.getElementById('total-cost')?.value)||0);
    if(isExpense&&expenseQty>0&&expenseRate!==null) {
      amount=afmRoundMoney(expenseQty*expenseRate);
      const totalEl=document.getElementById('total-cost');if(totalEl)totalEl.value=String(amount);
    } else if(isExpense&&expenseQty>0&&amount>0) {
      const rateEl=document.getElementById('act-expense-rate');if(rateEl)rateEl.value=(amount/expenseQty).toFixed(4).replace(/0+$/,'').replace(/\.$/,'');
    }
    unit = 'money';
    if(!isIrr && !isWeather && !amount) return activityFormError('Enter the bill total or a quantity and unit rate.', 'total-cost');
  }
  const expenseItemName=isExpense?(document.getElementById('act-expense-item')?.value||'').trim():'';
  const note = (document.getElementById('act-note')?.value||'').trim();
  if(isExpense&&!expenseItemName) return activityFormError('Name the item or service so it can be found in Purchases by item.', 'act-expense-item');
  const stockId=(!isH&&STOCK_CATEGORY_BY_TYPE[actType])?(document.getElementById('stock-item')?.value||''):'';
  const stockItem=stockId?(S.inventory||[]).find(i=>i.id===stockId)||null:null;
  const stockFundingManaged=!!(stockItem&&Array.isArray(stockItem.fundingMix)&&stockItem.fundingMix.length);
  let stockQty=0;
  let payerContributions={ok:true,rows:[]};
  if(!isH && amount>0 && unit==='money' && afmIsMoneyActivity({type:actType,amount,unit}) && !stockFundingManaged) {
    payerContributions=readActivityPayerContributions(amount);
    if(!payerContributions.ok) return activityFormError(payerContributions.error, actPaidBy==='partner'?'act-paid-partner':'act-payer-amount-rows');
  }
  const _opRaw = parseFloat(document.getElementById('act-owner-pct')?.value);
  const op = Number.isFinite(_opRaw) ? Math.min(100, Math.max(0, _opRaw)) : 50;
  const pp = 100-op;
  const fieldNames = isFarmWide ? ['Farm-wide overhead'] : fields.map(f => selFields[f].name);
  const wxEnabled = document.getElementById('act-wx-enabled')?.checked || isWeather;
  const selectedCycleId=isFarmWide?'':(document.getElementById('act-cycle-select')?.value||'');
  if(!confirmActivityCycleLink(fields,isFarmWide?'':(document.getElementById('act-crop-select')?.value||''),document.getElementById('act-date')?.value||todayStr(),selectedCycleId)) return false;
  const newAct = {
    id: uid(), type: actType,
    fieldIds: isFarmWide ? [] : fields.map(String),
    fields: fieldNames,
    crop: isFarmWide ? '' : (document.getElementById('act-crop-select')?.value||''),
    cycleId: selectedCycleId,
    allocationScope: isFarmWide ? 'farm' : 'field',
    farmWide: isFarmWide,
    amount, unit,
    date: document.getElementById('act-date')?.value || todayStr(),
    note: note || (isWeather ? (document.getElementById('act-wx-action-type')?.value || '') : ''),
    ownerPct: isLO?100:(isLP?0:op),
    partnerPct: isLO?0:(isLP?100:pp),
    laborPartnerOnly: isLP,
    laborOwnerOnly: isLO,
    paidBy: (isH || unit==='Maund') ? undefined : actPaidBy,
    paidByPartnerId: actPaidBy === 'partner' ? (document.getElementById('act-paid-partner')?.value || afmPrimaryPartnerId()) : '',
    weatherTrigger: wxEnabled ? (document.getElementById('act-wx-trigger')?.value || '') : '',
    weatherActionType: wxEnabled ? (document.getElementById('act-wx-action-type')?.value || '') : '',
    weatherConditions: wxEnabled ? (document.getElementById('act-wx-conditions')?.value.trim() || '') : '',
    weatherOutcome: wxEnabled ? (document.getElementById('act-wx-outcome')?.value.trim() || '') : '',
    attachments: activityAttachmentDraft.slice(),
    ...(isExpense?{
      isMoney:true,
      itemName:expenseItemName,
      item:expenseItemName,
      expenseCategory:document.getElementById('act-expense-category')?.value||'Other',
      qty:expenseQty>0?expenseQty:null,
      itemUnit:expenseQty>0?expenseUnit:'',
      baseQuantity:expenseQty>0?expenseQty:null,
      baseUnit:expenseQty>0?expenseUnit:'',
      baseUnitRate:expenseQty>0?afmRoundMoney(amount/expenseQty):null,
      enteredUnitRate:expenseRate,
      supplier:(document.getElementById('act-expense-supplier')?.value||'').trim(),
      currency:afmCurrencyLabel(),
    }:{}),
  };
  if(payerContributions.rows.length || (!isH && amount>0 && unit==='money' && afmIsMoneyActivity(newAct))) {
    newAct.payerContributions=payerContributions.rows.map(row=>({...row}));
    newAct.payerContributionsSnapshotV1=true;
    newAct.partnerShares=afmPartnerShareRows(newAct,S);
    newAct.partnerSharesSnapshotV1=true;
  }
  newAct.cropId=isFarmWide?'':afmCropIdFor(newAct);
  if(!isFarmWide&&!newAct.cycleId) {
    const inferred = findCycleForActivity(newAct);
    if(inferred) newAct.cycleId = inferred.id;
  }
  if(stockId) {
    const stockEntry = stockItem ? afmStockEntry(stockItem) : null;
    stockQty = stockEntry ? stockEntry.base : (parseFloat(document.getElementById('stock-qty')?.value) || 0);
    if(stockItem && !(stockQty > 0)) { toast('⚠️ Enter how much stock was used'); return; }
    if(stockItem && stockItem.qty !== null && stockItem.qty !== undefined && stockQty > stockItem.qty &&
       !confirm(`Only ${stockItem.qty} ${stockItem.unit || ''} of ${stockItem.name} is in stock, but you entered ${stockQty}.\n\nUse it anyway? Stock will show a negative balance.`)) return;
    if(stockItem) newAct.inventoryUse = {itemId: stockItem.id, name: stockItem.name, qty: stockQty, unit: stockItem.unit || '', unitCost: parseFloat(document.getElementById('stock-unit-cost')?.value) || stockItem.costPerUnit || 0,
      enteredQty: stockEntry.entered, enteredUnit: stockEntry.unit.label, unitId: String(stockEntry.unit.farmUnitId || stockEntry.unit.id), unitFactor: stockEntry.unit.factor};
  }
  if(stockFundingManaged) {
    newAct.paidBy=''; delete newAct.payerContributions; delete newAct.payerContributionsSnapshotV1;
  }
  if(isH) {
    const _hp = parseFloat(document.getElementById('harvest-price')?.value) || 0;
    const _disp = document.getElementById('harvest-disposition')?.value || 'Storage';
    newAct.allocation = _disp === 'Sale' ? 'Sale' : 'Store';
    newAct.soldQty = _disp === 'Sale' ? amount : 0;
    if(_hp > 0 && _disp === 'Sale') newAct.saleRate = _hp;
    const regKg = yieldRegisterOverlapKg(fieldNames, newAct.crop, newAct.date, newAct.fieldIds, newAct.cropId);
    if(regKg > 0 && !confirm(`The Harvest Register already holds ${round1(regKg)} kg (${round1(kgToMaund(regKg))} Mnd) of ${newAct.crop || 'this crop'} on ${fmtDate(newAct.date)} for these fields.\n\nAdding it here as well will count the same yield twice. Add anyway?`)) return;
  }
  const bankCtx = _bankActivityContext;
  let ownerBankOptions = null;
  if(bankCtx) {
    const bankCheck = typeof bankValidateActivityContext === 'function' ? bankValidateActivityContext(bankCtx, newAct) : {ok:false,error:'Bank payment support is unavailable.'};
    if(!bankCheck.ok) return activityFormError(bankCheck.error, 'total-cost');
  } else if(typeof bankApplyOwnerMovement === 'function') {
    const ownerAmount = bankOwnerAmountForActivity(newAct);
    ownerBankOptions = {
      linkType:'activity',
      accountId:ownerAmount > 0 ? (document.getElementById('act-bank-account')?.value || '') : '',
      amount:ownerAmount,
      date:newAct.date,
      direction:newAct.type === 'Sale' ? 'in' : 'out',
      description:newAct.type === 'Sale' ? 'Sale received' : `${newAct.itemName || newAct.type} paid`,
    };
    const bankCheck = bankApplyOwnerMovement(newAct,{...ownerBankOptions,dryRun:true});
    if(!bankCheck.ok) return activityFormError(bankCheck.error, 'act-bank-account');
  }
  // A second tap on Save right after the first must not record the same cost (or take the same stock) twice.
  const saveSig = JSON.stringify([newAct.type, newAct.date, newAct.fieldIds, newAct.amount, newAct.unit, stockId, stockQty, newAct.note, newAct.crop]);
  if(saveSig === _lastActivitySave.sig && Date.now() - _lastActivitySave.at < 2500 && S.activities.some(x => x.id === _lastActivitySave.id)) { toast('Already saved.'); return; }
  _lastActivitySave = {sig: saveSig, at: Date.now(), id: newAct.id};
  if(ownerBankOptions) {
    const bankResult = bankApplyOwnerMovement(newAct,{...ownerBankOptions,confirmed:true});
    if(!bankResult.ok) return activityFormError(bankResult.error, 'act-bank-account');
  }
  if(!isFarmWide) syncCycleFromActivity(newAct);
  S.activities.unshift(newAct);
  if(bankCtx) bankCreateActivityTransaction(newAct, bankCtx);
  if(stockItem) consumeInventory(stockItem, stockQty, newAct);
  // FIX #6: auto-create matching Sale activity if harvest disposition = Sale and price entered
  if(isH) {
    const harvestPrice = parseFloat(document.getElementById('harvest-price')?.value)||0;
    const disposition  = document.getElementById('harvest-disposition')?.value||'Storage';
    if(harvestPrice > 0 && disposition === 'Sale') {
      const saleAct = {
        id: uid(), type:'Sale',
        fields: fieldNames,
        crop: document.getElementById('act-crop-select')?.value||'',
        cycleId: newAct.cycleId || '',
        amount: afmRoundMoney(amount * harvestPrice),
        unit: 'money', isMoney: true,
        realizedSaleRate: harvestPrice, realizedSaleQty: amount, sourceHarvestActivityId: newAct.id,
        date: document.getElementById('act-date')?.value || todayStr(),
        note: `${amount} Mnd @ ${fmtRs(harvestPrice)}/Mnd`,
        ownerPct: op, partnerPct: 100-op,
        laborPartnerOnly: false, laborOwnerOnly: false,
        paidBy: 'owner',
      };
      const _buyer = (document.getElementById('harvest-buyer')?.value || '').trim();
      if(_buyer && typeof khLinkHarvestSale === 'function') {
        khLinkHarvestSale(saleAct, {buyer:_buyer, received:parseFloat(document.getElementById('harvest-received')?.value)||0, dueDate:document.getElementById('harvest-due')?.value||'', qty:amount, rate:harvestPrice});
      }
      ['harvest-buyer','harvest-received','harvest-due'].forEach(id => { const el = document.getElementById(id); if(el) el.value = ''; });
      syncCycleFromActivity(saleAct);
      S.activities.unshift(saleAct);
      if(typeof MARKET_INTEL!=='undefined'&&MARKET_INTEL.recordHarvestSaleQuote) MARKET_INTEL.recordHarvestSaleQuote({id:saleAct.id,sourceRecordId:saleAct.id,crop:saleAct.crop,quantity:amount,rate:harvestPrice,date:saleAct.date});
    }
  }
  save(); closeModalAct();
  if(bankCtx) {
    toast(bankCtx.direction === 'in' ? '✅ Sale saved and linked to the bank deposit' : '✅ Expense saved and linked to the bank payment');
    showPage('bank-statement'); renderDash();
    if(typeof bankSelectAccount === 'function') bankSelectAccount(bankCtx.accountId);
    if(typeof bankRenderDashboardBalance === 'function') bankRenderDashboardBalance();
    return;
  }
  toast('✅ Activity saved'); showPage(newAct && newAct.type === 'Harvest' ? 'harvest-ledger' : 'ledger'); renderDash();
}

// ================================================================
// LABOR SHARE MODULE
// ================================================================
let laborFracSel = '1/8';

function selectLaborFrac(el, frac) {
  laborFracSel = frac;
  document.querySelectorAll('.ls-frac').forEach(e => e.classList.remove('selected'));
  el.classList.add('selected');
  calcLaborShare();
}

function calcLaborShare() {
  const produce = parseFloat(document.getElementById('ls-produce')?.value)||0;
  const customFrac = document.getElementById('ls-custom')?.value||'';
  let frac;
  if(customFrac) {
    const parts = customFrac.split('/');
    frac = parts.length===2 ? parseFloat(parts[0])/parseFloat(parts[1]) : parseFloat(customFrac);
  } else {
    const parts = laborFracSel.split('/');
    frac = parseFloat(parts[0])/parseFloat(parts[1]);
  }
  if(!produce || !frac) return;
  const ownerShare = produce/2;
  const partnerRaw = produce/2;
  const laborShare = partnerRaw * frac;
  const partnerFinal = partnerRaw - laborShare;
  document.getElementById('ls-result').innerHTML =
    `Total: <b>${produce} Mnd/Rs</b><br>Owner (unchanged): <b>${ownerShare.toFixed(2)}</b><br>Labor share (${customFrac||laborFracSel}): <b style="color:var(--rd)">${laborShare.toFixed(2)}</b><br>Partner final: <b>${partnerFinal.toFixed(2)}</b>`;
}

// ================================================================
// MAUND CONVERTER
// ================================================================
function convertFrom(unit) {
  const m = document.getElementById('conv-mnd'), k1 = document.getElementById('conv-100kg'), kg = document.getElementById('conv-kg');
  if(unit==='mnd') { const v=parseFloat(m.value)||0; k1.value=v?(v*AFM_KG_PER_MAUND/100).toFixed(2):''; kg.value=v?(v*AFM_KG_PER_MAUND).toFixed(1):''; }
  else if(unit==='100kg') { const v=parseFloat(k1.value)||0; m.value=v?(v*2.5).toFixed(2):''; kg.value=v?(v*100).toFixed(1):''; }
  else { const v=parseFloat(kg.value)||0; m.value=v?(v/AFM_KG_PER_MAUND).toFixed(2):''; k1.value=v?(v/100).toFixed(2):''; }
}

// ================================================================
// CYCLES
// ================================================================
const STATUS_CLASS = {
  planned:'spl', land_prep:'slp', sowed:'ssw', transplanted:'str',
  flowering:'sfl', fruiting:'sfr', harvesting:'shv', completed:'sdn'
};
const STATUS_LABEL = {
  planned:'📋 Planned', land_prep:'🚜 Land Prepared', sowed:'🌱 Sowed',
  transplanted:'🌿 Transplanted', flowering:'🌸 Flowering',
  fruiting:'🍃 Fruiting', harvesting:'🌾 Harvesting', completed:'✅ Completed'
};
const STATUS_EMOJI = {
  planned:'📋', land_prep:'🚜', sowed:'🌱', transplanted:'🌿',
  flowering:'🌸', fruiting:'🍃', harvesting:'🌾', completed:'✅'
};
const STATUS_ORDER = ['planned','land_prep','sowed','transplanted','flowering','fruiting','harvesting','completed'];
function statusPct(s) {
  const i = STATUS_ORDER.indexOf(s);
  return i<0 ? 0 : Math.round(i/(STATUS_ORDER.length-1)*100);
}

function renderCycles() {
  const el = document.getElementById('cycles-list');
  if(!S.cycles.length) {
    el.innerHTML='<div style="text-align:center;padding:40px 20px;color:var(--g4)"><div style="font-size:40px">🌱</div><div style="font-size:14px;margin-top:8px">No cycles yet. Tap + New Cycle to add.</div></div>';
    return;
  }
  // Sort: active stages first, completed last
  const sorted = [...S.cycles].sort((a,b) => {
    const ai=STATUS_ORDER.indexOf(a.status), bi=STATUS_ORDER.indexOf(b.status);
    if(a.status==='completed' && b.status!=='completed') return 1;
    if(b.status==='completed' && a.status!=='completed') return -1;
    return bi-ai;
  });
  el.innerHTML = sorted.map(c => {
    const pct = statusPct(c.status);
    const curIdx = STATUS_ORDER.indexOf(c.status);
    const live = getCycleProfitability(c);
    const hasLedger = live.rev > 0 || live.exp > 0 || live.harvestMnd > 0;
    const displayYield = hasLedger && live.harvestMnd ? live.harvestMnd : (c.targetYield||'—');
    const displayCost = hasLedger ? live.exp : (c.totalCost||0);
    const displayOwnerNet = hasLedger ? live.ownerNet : (c.ownerProfit||0);
    // Step tracker — compact dots
    const steps = STATUS_ORDER.map((s,i) => {
      const done = i<=curIdx;
      const cur = i===curIdx;
      return `<div style="display:flex;flex-direction:column;align-items:center;flex:1;min-width:0">
        <div style="width:${cur?18:12}px;height:${cur?18:12}px;border-radius:50%;background:${done?(cur?'var(--gm)':'var(--gl)'):'var(--g2)'};display:flex;align-items:center;justify-content:center;font-size:${cur?9:7}px;transition:all .2s;flex-shrink:0">${done?'✓':''}</div>
        ${cur?`<div style="font-size:12px;color:var(--gm);font-weight:700;margin-top:2px;text-align:center;line-height:1.2;max-width:30px">${STATUS_LABEL[s].replace(/^\S+\s/,'')}</div>`:''}
      </div>`;
    }).join(`<div style="height:2px;background:${curIdx>0?'var(--gl)':'var(--g2)'};flex:0.3;margin-top:${curIdx>0?5:4}px;align-self:flex-start;margin-top:7px"></div>`);

    return `<div class="cycle-card">
      <div class="cc-head">
        <div>
          <div class="cc-crop">${esc(c.emoji)} ${esc(c.crop)}</div>
          <div class="cc-field">${esc((c.fields||[]).join(', '))}</div>
        </div>
        <div style="display:flex;flex-direction:column;align-items:flex-end;gap:5px">
          <div class="cc-status ${STATUS_CLASS[c.status]||'spl'}">${STATUS_LABEL[c.status]||c.status}</div>
          <div style="font-size:12px;color:var(--g4)">${pct}% complete</div>
        </div>
      </div>

      <!-- Step tracker -->
      <div style="display:flex;align-items:flex-start;padding:10px 0 6px;overflow:hidden">${steps}</div>

      <!-- Progress bar -->
      <div class="pbar" style="margin-bottom:4px"><div class="pf" style="width:${pct}%;transition:width .4s"></div></div>

      ${c.start||c.harvest?`<div class="pdates"><span>${c.start?fmtDate(c.start):'—'}</span><span>${c.harvest?'Est. '+fmtDate(c.harvest):'—'}</span></div>`:''}

      <div class="cc-meta">
        <div><div class="cmv">${displayYield} Mnd</div><div class="cml">${hasLedger&&live.harvestMnd?'Ledger':'Target'} Yield</div></div>
        <div><div class="cmv">${displayCost?fmtRs(displayCost):'—'}</div><div class="cml">Ledger Cost</div></div>
        <div><div class="cmv">${displayOwnerNet?fmtRs(displayOwnerNet):'—'}</div><div class="cml">Owner Net</div></div>
      </div>

      <!-- Quick status advance + actions -->
      <div style="display:flex;gap:4px;margin-top:10px;flex-wrap:wrap">
        ${curIdx<STATUS_ORDER.length-1?`<button onclick="advanceStatus(${jsq(c.id)})" style="flex:2;padding:8px;background:var(--gp);color:var(--gm);border:1.5px solid var(--gl);border-radius:8px;font-size:12px;font-weight:700;cursor:pointer;font-family:var(--fn)">→ ${STATUS_LABEL[STATUS_ORDER[curIdx+1]]}</button>`:''}
        <button class="edit-btn" onclick="openCycleModal(${jsq(c.id)})" style="flex:1">✏️ Edit</button>
        <button class="edit-btn" style="background:var(--gp);color:var(--gm)" onclick="cloneCycle(${jsq(c.id)})">🔁</button>
        <button class="del-btn" onclick="deleteCycle(${jsq(c.id)})">🗑</button>
      </div>
      <div style="display:flex;gap:4px;margin-top:5px">
        <button onclick="generateCycleTasks(${jsq(c.id)})" style="flex:1;padding:8px;background:var(--bll);color:var(--bl);border:1.5px solid var(--bl);border-radius:8px;font-size:12px;font-weight:700;cursor:pointer;font-family:var(--fn)">📋 Generate Tasks</button>
        <button onclick="renderCycleProfitability(${jsq(c.id)})" style="flex:1;padding:8px;background:var(--gp);color:var(--gd);border:1.5px solid var(--gl);border-radius:8px;font-size:12px;font-weight:700;cursor:pointer;font-family:var(--fn)">📊 Live P&L</button>
      </div>
      <button onclick="correctCycleObservedStage(${jsq(c.id)})" style="width:100%;margin-top:5px;padding:8px;background:#fff8e8;color:#805b13;border:1px solid #ead9a5;border-radius:8px;font-size:12px;font-weight:700;cursor:pointer;font-family:var(--fn)">🧭 Correct to observed crop stage</button>
    </div>`;
  }).join('');
}

function cloneCycle(id) {
  const c = S.cycles.find(x => x.id===id);
  if(!c) return;
  const clone = {...c, id:uid(), status:'planned', start:'', harvest:''};
  S.cycles.push(clone);
  save(); renderCycles(); renderDash(); toast('🔁 Cycle cloned — edit dates to schedule');
}

function advanceStatus(id) {
  const c = S.cycles.find(x=>x.id===id);
  if(!c) return;
  const cur = STATUS_ORDER.indexOf(c.status);
  if(cur<0||cur>=STATUS_ORDER.length-1) return;
  c.status = STATUS_ORDER[cur+1];
  save(); renderCycles(); renderDash();
  toast(`✅ ${c.emoji} ${c.crop} → ${STATUS_LABEL[c.status]}`);
}

function deleteCycle(id) {
  const c = S.cycles.find(x=>x.id===id);
  if(!c) return;
  if(confirm(`Delete "${c.crop}" cycle on ${c.fields.join(', ')}?\nThis cannot be undone.`)) {
    S.cycles = S.cycles.filter(x=>x.id!==id);
    save(); renderCycles(); renderDash(); toast('Cycle deleted');
  }
}

function openCycleModal(id) {
  editingId = id||null;
  const c = id ? S.cycles.find(x=>x.id===id) : null;
  const cycleCropName=c?.crop || S.crops[0]?.name || '';
  const cycleAnchor=FARM_KB.cycleAnchor(cycleCropName);
  const cycleStartLabel=FARM_KB.cropId(cycleCropName)==='oilseed-unspecified'?'Choose the exact oilseed before starting':cycleAnchor.label;
  const cropOpts = S.crops.map(cr=>`<option value="${esc(cr.name)}" ${c?.crop===cr.name?'selected':''}>${esc(cr.emoji)} ${esc(cr.name)}${FARM_KB.cropId(cr.name)==='oilseed-unspecified'?' — select species first':''}</option>`).join('');
  const fieldChecks = S.fields.map(f=>`<label style="display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid var(--g1);cursor:pointer"><input type="checkbox" class="cy-fchk" value="${esc(f.name)}" ${(c?.fields||[]).includes(f.name)?'checked':''} style="width:18px;height:18px;accent-color:var(--gm)"><span style="font-size:14px">${esc(f.name)} <span style="color:var(--g4);font-size:12px">${esc(f.location)} · ${f.acres}ac</span></span></label>`).join('');
  const statusOpts = STATUS_ORDER.map(v=>`<option value="${v}" ${(c?.status||'planned')===v?'selected':''}>${STATUS_LABEL[v]}</option>`).join('');
  document.getElementById('generic-modal-title').textContent = id ? 'Edit Cycle' : 'New Crop Cycle';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="fg"><label class="fl">Crop</label><select class="fsel" id="cy-crop" onchange="updateCycleDateLabel(this.value)">${cropOpts}</select></div>
    <div id="cy-timing" data-crop="${esc(cycleCropName)}">${cycleTimingFieldsHtml(cycleCropName,c)}</div>
    <div class="fg"><label class="fl">Select Fields</label>${fieldChecks}</div>
    <div class="frow">
      <div class="fg"><label class="fl" id="cy-start-label">${esc(cycleStartLabel)}</label><input class="fi" type="date" id="cy-start" value="${c?.start||''}" onchange="updateCycleProfileInfo()"></div>
      <div class="fg"><label class="fl">Est. Harvest</label><input class="fi" type="date" id="cy-harvest" value="${c?.harvest||''}"></div>
    </div>
    <div id="cy-profile-info"></div>
    <div class="frow">
      <div class="fg"><label class="fl">Target Yield (Mnd)</label><input class="fi" type="number" id="cy-yield" value="${c?.targetYield||''}" placeholder="e.g. 25"></div>
      <div class="fg"><label class="fl">Status</label><select class="fsel" id="cy-status">${statusOpts}</select></div>
    </div>
    <div style="background:var(--al);border:1px solid #fde68a;border-radius:10px;padding:10px 12px;margin-bottom:10px">
      <div style="font-size:12px;font-weight:700;color:#856404;margin-bottom:6px">🤝 Share arrangement for this crop</div>
      <div class="frow">
        <div class="fg"><label class="fl">Your share %</label><input class="fi" type="number" id="cy-owner-pct" min="0" max="100" value="${c ? arrangementOwnerPct(c.id) : 50}" oninput="cySyncShare('owner')"></div>
        <div class="fg"><label class="fl">Partner share %</label><input class="fi" type="number" id="cy-partner-pct" min="0" max="100" value="${c ? 100 - arrangementOwnerPct(c.id) : 50}" oninput="cySyncShare('partner')"></div>
      </div>
      <div style="font-size:12px;color:var(--g4);line-height:1.5">New entries for this crop start with this split. It also decides each side's share of the harvest and of grain taken home.</div>
      ${c && cycleShareEntryCount(c) ? `<label style="display:flex;align-items:flex-start;gap:8px;margin-top:8px;font-size:12px;cursor:pointer"><input type="checkbox" id="cy-apply-share" style="width:17px;height:17px;margin-top:1px;accent-color:var(--gm)"><span>Also change the split on the <b>${cycleShareEntryCount(c)}</b> existing entries of this cycle (labour-only entries keep their own rule)</span></label>` : ''}
    </div>
    <div style="font-size:12px;color:var(--g4);margin:2px 0 10px;line-height:1.5">Cost, harvest and owner net are calculated from ledger + entries. Use the main + button for seed, fertilizer, spray, irrigation, harvest, sale and labor.</div>
    <button class="btn-p mt8" onclick="saveCycleModal()">💾 ${id?'Update':'Create'} Cycle</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
  updateCycleProfileInfo();
}

function cycleTimingFieldsHtml(cropName,cycle) {
  const opts=FARM_KB.cycleOptions(cropName);
  if(!opts) return '';
  const profile=opts.profiles&&opts.profiles.length?`<div class="fg"><label class="fl">Cycle type</label><select class="fsel" id="cy-profile" onchange="updateCycleProfileInfo()"><option value="">Automatic from the sowing date</option>${opts.profiles.map(item=>`<option value="${esc(item.id)}" ${cycle?.profile===item.id?'selected':''}>${esc(item.label)}</option>`).join('')}</select></div>`:'';
  const variety=`<div class="fg"><label class="fl">${opts.varietyShifts?'Variety (shifts the stage and task dates)':'Variety (recorded only; does not move dates for this crop)'}</label><select class="fsel" id="cy-variety"><option value="">Not chosen (reference calendar)</option>${opts.varieties.map(name=>`<option value="${esc(name)}" ${cycle?.variety===name?'selected':''}>${esc(name)}</option>`).join('')}</select></div>`;
  const method=opts.direct?`<div class="fg"><label class="fl">How is it established?</label><select class="fsel" id="cy-establishment" onchange="updateCycleDateLabel(document.getElementById('cy-crop').value)"><option value="transplant" ${cycle?.establishment!=='direct'?'selected':''}>Transplanted from a nursery</option><option value="direct" ${cycle?.establishment==='direct'?'selected':''}>Direct seeded (date below is the sowing date)</option></select></div>`:'';
  const nursery=opts.nursery?`<div class="fg"><label class="fl">How is it established?</label><select class="fsel" id="cy-establishment" onchange="updateCycleDateLabel(document.getElementById('cy-crop').value)"><option value="" ${cycle?.establishment!=='nursery'?'selected':''}>Direct sown (reference calendar)</option><option value="nursery" ${cycle?.establishment==='nursery'?'selected':''}>Nursery, then transplant (date below is the nursery sowing date)</option></select></div>`:'';
  return profile+variety+method+nursery;
}

function updateCycleProfileInfo() {
  const host=document.getElementById('cy-profile-info');
  if(!host) return;
  const info=FARM_KB.cycleProfileOf?FARM_KB.cycleProfileOf({crop:document.getElementById('cy-crop')?.value||'',start:document.getElementById('cy-start')?.value||'',profile:document.getElementById('cy-profile')?.value||''}):null;
  if(!info){host.innerHTML='';return;}
  const watch=(info.insect_watch||[]).map(item=>`<li><b>${esc(item.pest)}:</b> ${esc(item.pattern)}</li>`).join('');
  host.innerHTML=`<div class="hf-calc" style="border-left:3px solid #5b9870;margin:2px 0 10px;font-size:12px;line-height:1.5"><b>Cycle type: ${esc(info.label)}</b><br>${esc(info.yield_context||'')}<br>${esc(info.conditions||'')}${watch?`<ul style="padding-left:18px;margin:6px 0 0">${watch}</ul>`:''}<div style="margin-top:4px;color:var(--g4)">Stage dates are not shifted for this cycle type because no source gave days to each stage. Correct the observed stage in the field and the pending tasks move.</div></div>`;
}

function updateCycleDateLabel(cropName) {
  const label=document.getElementById('cy-start-label'),holder=document.getElementById('cy-timing'),current=document.getElementById('cy-crop');
  if(holder&&current&&current.value===cropName&&holder.dataset.crop!==cropName){holder.dataset.crop=cropName;holder.innerHTML=cycleTimingFieldsHtml(cropName,editingId?S.cycles.find(x=>x.id===editingId):null);}
  updateCycleProfileInfo();
  const direct=document.getElementById('cy-establishment')?.value==='direct',nursery=document.getElementById('cy-establishment')?.value==='nursery';
  if(label) label.textContent=FARM_KB.cropId(cropName)==='oilseed-unspecified'?'Choose the exact oilseed before starting':direct?'Direct sowing date':nursery?'Nursery sowing date':FARM_KB.cycleAnchor(cropName).label;
}

function cySyncShare(caller) {
  const o = document.getElementById('cy-owner-pct'), p = document.getElementById('cy-partner-pct');
  if(!o || !p) return;
  const v = Math.min(100, Math.max(0, parseFloat(caller === 'owner' ? o.value : p.value) || 0));
  if(caller === 'owner') { o.value = v; p.value = 100 - v; } else { p.value = v; o.value = 100 - v; }
}

function cycleShareEntryCount(c) {
  return (S.activities || []).filter(a => activityBelongsToCycle(a, c) && !a.laborPartnerOnly && !a.laborOwnerOnly).length;
}

// Rewrite the owner/partner split of a cycle's existing entries (labour-only entries are left alone)
function applyCycleShareToEntries(cycle, ownerPct) {
  let n = 0;
  (S.activities || []).forEach(a => {
    if(!activityBelongsToCycle(a, cycle) || a.laborPartnerOnly || a.laborOwnerOnly) return;
    a.ownerPct = ownerPct; a.partnerPct = 100 - ownerPct; n++;
  });
  return n;
}

function saveCycleModal() {
  const cropName = document.getElementById('cy-crop').value;
  if(FARM_KB.cropId(cropName)==='oilseed-unspecified') { toast('Select a specific oilseed crop (for example canola, mustard, sesame, sunflower or linseed) before starting its cycle.'); return; }
  const crop = S.crops.find(c=>c.name===cropName);
  const fields = [...document.querySelectorAll('.cy-fchk:checked')].map(x=>x.value);
  if(!fields.length) { toast('⚠️ Select at least one field'); return; }
  const existing = editingId ? S.cycles.find(c=>c.id===editingId) : null;
  const _shareRaw = parseFloat(document.getElementById('cy-owner-pct')?.value);
  const shareOwner = Number.isFinite(_shareRaw) ? Math.min(100, Math.max(0, _shareRaw)) : 50;
  const prevShare = existing ? arrangementOwnerPct(existing.id) : 50;
  const rec = {
    ...(existing || {}),
    id: editingId||uid(),
    crop: cropName,
    emoji: crop?.emoji||'🌱',
    fields,
    start: document.getElementById('cy-start').value,
    startAnchor:FARM_KB.cycleAnchor(cropName).key,
    harvest: document.getElementById('cy-harvest').value,
    targetYield: parseFloat(document.getElementById('cy-yield').value)||0,
    totalCost: existing?.totalCost || 0,
    ownerProfit: existing?.ownerProfit || 0,
    status: document.getElementById('cy-status').value,
    variety: document.getElementById('cy-variety')?.value||'',
    establishment: document.getElementById('cy-establishment')?.value||'',
    profile: document.getElementById('cy-profile')?.value||'',
    ownerPct: shareOwner,
    partnerPct: 100 - shareOwner,
  };
  if(editingId) S.cycles = S.cycles.map(c=>c.id===editingId?rec:c);
  else S.cycles.push(rec);
  let applied = 0;
  if(document.getElementById('cy-apply-share')?.checked) {
    applied = applyCycleShareToEntries(rec, shareOwner);
    recordAuditTrail('cycleShare', rec.id, 'update', {ownerPct: prevShare}, {ownerPct: shareOwner, entriesChanged: applied});
  }
  save(); closeGenericModal(); renderCycles(); renderDash(); renderLedgerDerivedViewsIfActive();
  toast(editingId ? (applied ? `✅ Cycle updated - split changed on ${applied} entries` : '✅ Cycle updated') : '✅ Cycle created'); editingId=null;
}



// ================================================================
// ANALYTICS
// ================================================================
function renderAnalytics() {
  const season = afmRenderReportSeasonFilters();
  const fin = farmFinancialSummary(afmActivitiesForReportSeason(season));
  const seasonTitle = document.getElementById('an-season-title');
  if(seasonTitle) seasonTitle.textContent = `Season Summary · ${season === 'all' ? 'All seasons' : season}`;
  const partnerSeason = document.getElementById('analytics-season-label');
  if(partnerSeason) partnerSeason.textContent = season === 'all' ? 'All Seasons' : season;
  document.getElementById('an-revenue').textContent=fmtRs(fin.rev);
  document.getElementById('an-expenses').textContent=fmtRs(fin.totalExp);
  document.getElementById('an-profit').textContent=fmtRs(fin.net);
  document.getElementById('an-roi').textContent=(fin.totalExp>0?Math.round(fin.net/fin.totalExp*100):0)+'%';
  document.getElementById('pr-produce').textContent=fmtRs(fin.partnerRev);
  document.getElementById('pr-exp').textContent='-'+fmtRs(fin.partnerExp-fin.pLab);
  document.getElementById('pr-labor').textContent='-'+fmtRs(fin.pLab);
  document.getElementById('pr-net').innerHTML='<strong>'+fmtRs(fin.partnerNet)+'</strong>';
  renderMandiPrices();
  renderFieldBenchmarkChart();
  renderFieldPL();
  renderSeasonYieldComparison();
}

function renderFieldBenchmarkChart() {
  const sorted = S.fields.filter(f => Number.isFinite(f.profitPerAcre)).sort((a,b) => b.profitPerAcre-a.profitPerAcre);
  const max = sorted[0]?.profitPerAcre||1;
  const html = sorted.map((f,i) => {
    const h = Math.round(f.profitPerAcre/max*90);
    const color = i===sorted.length-1 ? 'var(--rd)' : (i<=1 ? 'var(--gl)' : 'var(--am)');
    return `<div class="bar-group"><div class="bvx">${afmFmtK(f.profitPerAcre)}</div><div class="bar" style="height:${h}px;background:${color}"></div><div class="blx">${f.name.split(' ')[0]}</div></div>`;
  }).join('');
  document.getElementById('field-bench-chart').innerHTML = html;
}

// The analytics mandi panel is a view of the same farmer-maintained Local Market price book.
function renderMandiPrices() {
  const el=document.getElementById('mandi-list'); if(!el) return;
  const rows=FARM_KB.cropCatalog().map(c=>({crop:c,key:FARM_KB.getPriceKey(`output.crop.${c.knowledgeId}`)})).filter(x=>x.key);
  if(!rows.length) { el.innerHTML='<div style="padding:12px;font-size:12px;color:var(--g4)">No crop output price keys are configured yet.</div>'; return; }
  el.innerHTML=rows.map(({crop,key})=>{
    const q=typeof MARKET_INTEL!=='undefined'&&MARKET_INTEL.getKnowledgeQuote?MARKET_INTEL.getKnowledgeQuote(key.id):null;
    const value=q?.price?`${esc(afmCurrencyLabel())} ${Number(q.price).toLocaleString()}`:'No local quote';
    const market=q?.note||q?.date?`${q.note?esc(q.note)+' · ':''}${q.date?esc(q.date):''}${q.stale?' · update needed':''}`:'Price is entered in Local Market';
    return `<div class="mandi-row"><div><div style="font-size:14px;font-weight:500">${esc(crop.emoji)} ${esc(crop.name)}</div><div style="font-size:12px;color:var(--g4)">${market}</div></div><div style="display:flex;align-items:center;gap:8px"><div style="text-align:right"><div style="font-size:15px;font-weight:700;color:var(--gm)">${value}</div><div style="font-size:12px;color:var(--g4)">${esc(q?.unit||'unit not set')}</div></div><button class="mandi-edit" onclick="editMandi(decodeURIComponent(${jsq(argEnc(crop.name))}))">${q?.price?'Edit price':'Add price'}</button></div></div>`;
  }).join('');
}

function renderMandiPricesLive() { renderMandiPrices(); }
function editMandi(crop) {
  const id=FARM_KB.cropId(crop); if(!id) return;
  MARKET_INTEL.openKnowledgePrice(`output.crop.${id}`);
}

// ================================================================
// WHATSAPP PARTNER REPORT
// ================================================================
function copyWhatsAppReport() {
  const today = new Date().toLocaleDateString('en-PK',{day:'numeric',month:'long',year:'numeric'});
  const fin = farmFinancialSummary();
  const partnerName = afmPartnerLabel();
  let r = `🌾 *${(typeof FARM_SETTINGS!=='undefined'?FARM_SETTINGS.get('farmName'):'Villicus')} — Partner Report*\n`;
  r += `📅 ${today} | ${S.season}\n\n`;
  r += `👤 Partner: ${partnerName}\n\n`;
  r += `📊 *Settlement Summary*\n━━━━━━━━━━━━━━━━━\n`;
  r += `Partner Produce Share: ${fmtRs(fin.partnerRev)}\n`;
  r += `Less Expense Share: -${fmtRs(fin.partnerExp-fin.pLab)}\n`;
  r += `Less Labor Deductions: -${fmtRs(fin.pLab)}\n`;
  r += `━━━━━━━━━━━━━━━━━\n*Net Partner: ${fmtRs(fin.partnerNet)}*\n\n`;
  const active = S.cycles.filter(c=>c.status!=='completed');
  if(active.length) { r += `🌱 *Active Crops:*\n`; active.forEach(c=>{r+=`• ${c.emoji} ${c.crop} — ${c.fields.join('+')} [${STATUS_LABEL[c.status]}]\n`;}); r+='\n'; }
  r += `📝 *Last 5 Activities:*\n`;
  S.activities.slice(0,5).forEach(a=>{r+=`• ${fmtDate(a.date)} — ${a.type} — ${a.fields.join('+')} — ${a.unit==='Maund'?a.amount+' Mnd':fmtRs(a.amount)}\n`;});
  r += `\n_${(typeof FARM_SETTINGS !== 'undefined' ? FARM_SETTINGS.get('farmName') : 'Villicus')}_`;
  if(navigator.clipboard?.writeText) navigator.clipboard.writeText(r).then(()=>toast('✅ Copied — paste in WhatsApp')).catch(()=>fbCopy(r));
  else fbCopy(r);
}
function fbCopy(text) { const ta=document.createElement('textarea'); ta.value=text; ta.style.cssText='position:fixed;opacity:0;top:0;left:0'; document.body.appendChild(ta); ta.focus(); ta.select(); document.execCommand('copy'); document.body.removeChild(ta); toast('✅ Copied — paste in WhatsApp'); }

// ================================================================
// MANAGEMENT — FIELDS / PARTNERS / CROPS
// ================================================================
let mgmtSection = 'fields';
let editingId = null;

function renderMgmt(section) {
  mgmtSection = section;
  document.querySelectorAll('#page-mgmt .section-tab').forEach(t => t.classList.remove('active'));
  const tab = document.getElementById('mgmt-tab-'+section);
  if(tab) tab.classList.add('active');
  if(section==='fields') renderMgmtFields();
  else if(section==='partners') renderMgmtPartners();
  else if(section==='crops2') renderMgmtCrops();
  else if(section==='units' && typeof UNITS!=='undefined') UNITS.renderSettings('mgmt-content');
}

// ================================================================
// MASTER DATA FIELDS — one place to review and manage field records
// ================================================================
let _fieldLocFilter = 'all';

function afmFieldSoilLabel(value) {
  const soil = String(value || '').trim().toLowerCase();
  if(/clay/.test(soil)) return 'Clay';
  if(/loam/.test(soil)) return 'Good loamy';
  return 'Texture not tested';
}

function renderMgmtFields(locFilter) {
  if(locFilter !== undefined) _fieldLocFilter = locFilter;
  const content = document.getElementById('mgmt-content');
  if(!content) return;
  const locations = [...new Set((S.fields || []).map(f=>String(f.location || '')))].sort((a,b)=>a.localeCompare(b));
  const filtered = _fieldLocFilter === 'all' ? (S.fields || [])
    : _fieldLocFilter === '__unassigned__' ? (S.fields || []).filter(f=>!String(f.location || '').trim())
    : (S.fields || []).filter(f=>String(f.location || '') === _fieldLocFilter);
  const locationArgs = loc => encodeURIComponent(loc || '__unassigned__');
  const filterHtml = `<div class="loc-filters" id="mgmt-fields-loc-filters"><div class="lp ${_fieldLocFilter==='all'?'active':''}" onclick="renderMgmtFields('all')">All</div>${locations.map(loc=>{
    const value = loc || '__unassigned__';
    return `<div class="lp ${_fieldLocFilter===value?'active':''}" onclick="renderMgmtFields(decodeURIComponent(${jsq(locationArgs(loc))}))">${esc(loc || 'Unassigned')}</div>`;
  }).join('')}</div>`;
  const soilBadge = soil => `<span class="bso">${esc(afmFieldSoilLabel(soil))}</span>`;
  const byLocation = {};
  filtered.forEach(field => { const key = String(field.location || 'Unassigned location'); (byLocation[key] ||= []).push(field); });
  let cards = '';
  Object.entries(byLocation).forEach(([location, fields]) => {
    cards += `<div class="location-label">📍 ${esc(location)}</div>`;
    fields.forEach(f => {
      const profitColor = Number.isFinite(f.profitPerAcre) && f.profitPerAcre < 10000 ? 'color:var(--rd)' : '';
      const yieldColor = Number.isFinite(f.yieldPerAcre) && f.yieldPerAcre < 5 ? 'color:var(--rd)' : '';
      cards += `<div class="card">
        <div class="field-card-head">
          <div><div class="fcn">${esc(f.name)}</div><div class="fcl">${esc(f.location || 'Unassigned location')}</div></div>
          <div style="text-align:right"><div class="fcs">${Number(f.acres)||0} Acres</div><div class="fbadges">${f.thaika?'<span class="bth">Thaika</span>':''}${soilBadge(FARM_KB.soilProfile(f).label)}</div><div style="display:flex;gap:5px;justify-content:flex-end;margin-top:7px"><button class="edit-btn" onclick="openFieldModal(${jsq(f.id)})">Edit</button><button class="del-btn" onclick="deleteField(${jsq(f.id)})">Del</button></div></div>
        </div>
        <div class="field-stats-row">
          <div class="fst"><div class="fsv">${afmFmtK(f.costPerAcre, afmCurrencyLabel()+' ')}</div><div class="fsl">Cost/Acre</div></div>
          <div class="fst"><div class="fsv" style="${yieldColor}">${Number.isFinite(f.yieldPerAcre) ? f.yieldPerAcre+' Mnd' : '—'}</div><div class="fsl">Yield/Acre</div></div>
          <div class="fst"><div class="fsv" style="${profitColor}">${Number.isFinite(f.profitPerAcre) ? '+'+afmFmtK(f.profitPerAcre, afmCurrencyLabel()+' ') : '—'}</div><div class="fsl">Profit/Acre</div></div>
        </div>
        ${f.saline?'<div class="fw fw-saline">⚠ Salinity concern recorded. Check soil and irrigation-water tests before choosing leaching or amendments; no universal gypsum rate is assumed.</div>':''}
        ${f.thaika?`<div class="fw fw-thaika">🏡 Thaika — Rent ${fmtRs(f.rent||0)}/season (50/50 shared expense)</div>`:''}
        ${f.notes?`<div class="fw" style="background:var(--g1);color:var(--g4)">${esc(f.notes)}</div>`:''}
      </div>`;
    });
  });
  if(!filtered.length) cards = '<div style="text-align:center;padding:32px 20px;color:var(--g4)"><div style="font-size:36px">🌾</div><div style="font-size:14px;margin-top:8px">No fields found. Add a field to define your farm structure.</div></div>';
  document.getElementById('mgmt-content').innerHTML = `
    <div style="padding:0 16px 10px;font-size:12px;color:var(--g4)">Field records include location, acreage, soil and salinity, lease details, and performance estimates.</div>
    ${filterHtml}
    <div id="mgmt-fields-list" style="padding:0 12px">${cards}</div>
    <div style="padding:8px 12px"><button class="btn-add" onclick="openFieldModal()">+ Add Field</button></div>`;
}

function renderMgmtPartners() {
  document.getElementById('mgmt-content').innerHTML = `
    <div class="mgmt-list" id="mgmt-partners-list"></div>
    <div style="padding:8px 12px"><button class="btn-add" onclick="openPartnerModal()">+ Add Partner</button></div>`;
  const el = document.getElementById('mgmt-partners-list');
  el.innerHTML = S.partners.map(p => {
    const fNames = (p.assignedFields||[]).map(fid => {const f=getFieldById(fid);return f?f.name:'?';}).join(', ')||'No fields';
    return `<div class="mgmt-item"><div class="mgmt-icon">🤝</div><div class="mgmt-info"><div class="mgmt-name">${esc(p.name)}</div><div class="mgmt-sub">Share: ${p.share}% · Fields: ${esc(fNames.substring(0,40))}${fNames.length>40?'...':''}</div></div><div class="mgmt-actions"><button class="edit-btn" onclick="openPartnerModal(${jsq(p.id)})">Edit</button><button class="del-btn" onclick="deletePartner(${jsq(p.id)})">Del</button></div></div>`;
  }).join('');
}

function renderMgmtCrops() {
  if(typeof FARM_ADVISOR!=='undefined') FARM_ADVISOR.seedCrops();
  document.getElementById('mgmt-content').innerHTML = `
    <div class="mgmt-list" id="mgmt-crops-list"></div>
    <div style="padding:8px 12px"><button class="btn-add" onclick="openCropModal()">+ Add Crop</button></div>`;
  const el = document.getElementById('mgmt-crops-list');
  if(!S.crops.length) {
    el.innerHTML='<div class="empty-state" style="padding:18px;text-align:center;color:var(--g4)">Choose the crops you grow from the in-house catalog. Guidance and calendars are managed once in Farm Knowledge.</div>';
    return;
  }
  el.innerHTML = S.crops.map(c => {
    const kb=c.knowledgeId?FARM_KB.getCropRecord(c.knowledgeId):null;
    const schedule=kb?FARM_KB.scheduleFor(kb.id):null;
    const sub=kb?`${schedule?.season||'Region-aware'} · linked to sourced crop guidance`:'Custom crop · no in-house guidance linked';
    return `<div class="mgmt-item"><div class="mgmt-icon">${esc(c.emoji||'🌱')}</div><div class="mgmt-info"><div class="mgmt-name">${esc(c.name)}</div><div class="mgmt-sub">${esc(sub)}</div></div><div class="mgmt-actions"><button class="edit-btn" onclick="openCropModal(${jsq(c.id)})">Edit</button><button class="del-btn" onclick="deleteCrop(${jsq(c.id)})">Del</button></div></div>`;
  }).join('');
}

// FIELD MODAL
function openFieldModal(id) {
  editingId = id||null;
  const f = id ? S.fields.find(x=>x.id===id) : null;
  const profile=f?FARM_KB.soilProfile(f):{texture:'unknown',salinityClass:'unknown',sodicityClass:'unknown'};
  const taxonomy=FARM_KB.DATA.soilTaxonomy||{};
  const soilValue=profile.texture||'unknown';
  const salinityValue=profile.salinityClass||'unknown';
  const sodicityValue=profile.sodicityClass||'unknown';
  const soilTests=f?.soilTests||{};
  const locs = [...new Set(S.fields.map(x=>x.location))].filter(Boolean);
  document.getElementById('generic-modal-title').textContent = id ? 'Edit Field' : 'Add Field';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="fg"><label class="fl">Field Name</label><input class="fi" id="gm-name" value="${esc(f?.name||'')}" placeholder="e.g. Bans Wala"></div>
    <div class="fg"><label class="fl">Location</label><input class="fi" id="gm-loc" list="loc-list" value="${esc(f?.location||'')}" placeholder="Gamowala / Hazari"><datalist id="loc-list">${locs.map(l=>`<option>${esc(l)}</option>`).join('')}</datalist></div>
    <div class="frow">
    <div class="fg"><label class="fl">Acres</label>
      <div style="display:flex;gap:8px;align-items:center">
        <input class="fi" id="gm-acres" type="number" step="0.01" value="${f?.acres||''}" placeholder="3.5" style="flex:1">
        <button onclick="openMapMeasure()" style="white-space:nowrap;padding:9px 12px;background:var(--bll);color:var(--bl);border:1.5px solid var(--bl);border-radius:8px;font-size:12px;font-weight:600;cursor:pointer">🗺️ Measure</button>
      </div>
    </div>
      <div class="fg"><label class="fl">Soil texture class</label><select class="fsel" id="gm-soil">${(taxonomy.texture_classes||[]).map(item=>`<option value="${esc(item.id)}" ${soilValue===item.id?'selected':''}>${esc(item.label)}</option>`).join('')}</select></div>
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">Salinity profile</label><select class="fsel" id="gm-salinity-class">${(taxonomy.salinity_classes||[]).map(item=>`<option value="${esc(item.id)}" ${salinityValue===item.id?'selected':''}>${esc(item.label)}</option>`).join('')}</select></div>
      <div class="fg"><label class="fl">Sodicity profile</label><select class="fsel" id="gm-sodicity-class">${(taxonomy.sodicity_classes||[]).map(item=>`<option value="${esc(item.id)}" ${sodicityValue===item.id?'selected':''}>${esc(item.label)}</option>`).join('')}</select></div>
    </div>
    <details class="fg"><summary class="fl">Optional lab results (keep method and date)</summary>
      <div class="frow"><div class="fg"><label class="fl">Soil ECe (dS/m)</label><input class="fi" type="number" step="0.01" id="gm-soil-ece" value="${soilTests.ece ?? ''}"></div><div class="fg"><label class="fl">Soil pH</label><input class="fi" type="number" step="0.01" id="gm-soil-ph" value="${soilTests.ph ?? ''}"></div></div>
      <div class="frow"><div class="fg"><label class="fl">SAR</label><input class="fi" type="number" step="0.01" id="gm-soil-sar" value="${soilTests.sar ?? ''}"></div><div class="fg"><label class="fl">ESP (%)</label><input class="fi" type="number" step="0.01" id="gm-soil-esp" value="${soilTests.esp ?? ''}"></div></div>
      <div class="frow"><div class="fg"><label class="fl">Water ECw (dS/m)</label><input class="fi" type="number" step="0.01" id="gm-water-ecw" value="${soilTests.waterEcw ?? ''}"></div><div class="fg"><label class="fl">Lab test date</label><input class="fi" type="date" id="gm-soil-test-date" value="${esc(soilTests.testDate||'')}"></div></div>
      <div class="fg"><label class="fl">Lab and method note</label><input class="fi" id="gm-soil-test-note" value="${esc(soilTests.methodNote||'')}" placeholder="Lab, sample depth, extraction method"></div>
    </details>
    <div class="frow">
      <div class="fg"><label class="fl">Thaika (Rented)?</label><select class="fsel" id="gm-thaika"><option value="0" ${!f?.thaika?'selected':''}>No</option><option value="1" ${f?.thaika?'selected':''}>Yes</option></select></div>
    </div>
    <div id="gm-rent-row" class="${f?.thaika?'':'hidden'} fg"><label class="fl">Annual Rent (Rs)</label><input class="fi" id="gm-rent" type="number" value="${f?.rent||0}"></div>
    <div style="font-size:12px;font-weight:700;color:var(--g4);text-transform:uppercase;letter-spacing:.4px;padding:6px 0 4px;margin-top:4px">Performance Estimates</div>
    <div class="frow">
      <div class="fg"><label class="fl">Cost/Acre (Rs)</label><input class="fi" type="number" id="gm-cost" value="${f?.costPerAcre ?? ''}" placeholder="optional"></div>
      <div class="fg"><label class="fl">Yield/Acre (Mnd)</label><input class="fi" type="number" id="gm-yield" step="0.1" value="${f?.yieldPerAcre ?? ''}" placeholder="optional"></div>
    </div>
    <div class="fg"><label class="fl">Profit/Acre (Rs)</label><input class="fi" type="number" id="gm-profit" value="${f?.profitPerAcre ?? ''}" placeholder="optional"></div>
    <div class="fg"><label class="fl">Notes</label><input class="fi" id="gm-notes" value="${esc(f?.notes||'')}" placeholder="optional"></div>
    <button class="btn-p mt8" onclick="saveFieldModal()">💾 Save Field</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('gm-thaika').addEventListener('change', function(){ document.getElementById('gm-rent-row').classList.toggle('hidden', this.value==='0'); });
  document.getElementById('generic-modal').classList.remove('hidden');
}

// Optional numeric input: blank -> null (unknown), 0 is a legitimate value.
function afmOptNum(id) {
  const raw = (document.getElementById(id)?.value ?? '').trim();
  if(raw === '') return null;
  const n = parseFloat(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}
function afmFmtK(v, prefix) { return Number.isFinite(v) ? (prefix||'') + Math.round(v/1000) + 'k' : '—'; }

function saveFieldModal() {
  const name=document.getElementById('gm-name').value.trim();
  const loc=document.getElementById('gm-loc').value.trim();
  const acres=parseFloat(document.getElementById('gm-acres').value)||0;
  if(!name||!loc||!acres) { toast('⚠️ Fill name, location, acres'); return; }
  if(acres < 0) { toast('⚠️ Acres cannot be negative'); return; }
  const _norm = x => String(x||'').trim().toLowerCase().replace(/\s+/g,' ');
  if(S.fields.some(f => f.id !== editingId && _norm(f.name) === _norm(name))) { toast('⚠️ A field named "'+name+'" already exists. Field names must be unique.'); return; }
  // FIX #29: cascade field name changes to all activity/cycle/task references
  if(editingId) {
    const oldName = S.fields.find(f=>f.id===editingId)?.name;
    if(oldName && oldName !== name) {
      renameFieldEverywhere(oldName, name);
      S.activities.forEach(a=>{ a.fields=a.fields.map(fn=>fn===oldName?name:fn); });
      S.cycles.forEach(c=>{ c.fields=c.fields.map(fn=>fn===oldName?name:fn); });
      (S.tasks||[]).forEach(t=>{ if(t.fields) t.fields=t.fields.map(fn=>fn===oldName?name:fn); });
      // Fix #10: also cascade to harvestLogs and harvestDist
      (S.harvestLogs||[]).forEach(l=>{ if(l.fields) l.fields=l.fields.map(fn=>fn===oldName?name:fn); });
      (S.harvestDist||[]).forEach(d=>{ if(d.fields) d.fields=d.fields.map(fn=>fn===oldName?name:fn); });
      (S.harvestSacLogs||[]).forEach(l=>{ if(l.fields) l.fields=l.fields.map(fn=>fn===oldName?name:fn); });
      (S.cottonPickings||[]).forEach(l=>{ if(l.fields) l.fields=l.fields.map(fn=>fn===oldName?name:fn); });
    }
  }
  const existing = editingId ? S.fields.find(f=>f.id===editingId) : null;
  const field = {
    id: editingId||uid(), name, location:loc, acres,
    soil:document.getElementById('gm-soil').value,
    textureClassId:document.getElementById('gm-soil').value,
    salinityClass:document.getElementById('gm-salinity-class').value,
    sodicityClass:document.getElementById('gm-sodicity-class').value,
    saline:['concern_ungraded','slight_tested','moderate_tested','strong_tested'].includes(document.getElementById('gm-salinity-class').value),
    sodicity:['suspected','confirmed_tested'].includes(document.getElementById('gm-sodicity-class').value),
    soilTests:{ece:afmOptNum('gm-soil-ece'),ph:afmOptNum('gm-soil-ph'),sar:afmOptNum('gm-soil-sar'),esp:afmOptNum('gm-soil-esp'),waterEcw:afmOptNum('gm-water-ecw'),testDate:document.getElementById('gm-soil-test-date').value||'',methodNote:document.getElementById('gm-soil-test-note').value.trim()},
    thaika:document.getElementById('gm-thaika').value==='1',
    rent:parseFloat(document.getElementById('gm-rent')?.value)||0,
    notes:document.getElementById('gm-notes').value,
    costPerAcre:afmOptNum('gm-cost'),
    yieldPerAcre:afmOptNum('gm-yield'),
    profitPerAcre:afmOptNum('gm-profit'),
  };
  if(editingId) S.fields = S.fields.map(f => f.id===editingId?field:f);
  else S.fields.push(field);
  save(); closeGenericModal(); renderMgmtFields(); toast(editingId?'Field updated':'Field added'); editingId=null;
}

// Replace a field name in every record that references fields (plans, logs, observations, ...)
function renameFieldEverywhere(oldName, newName) {
  if(typeof khRenameField === 'function') khRenameField(oldName, newName);
  const swap = arr => arr.map(fn => fn === oldName ? newName : fn);
  const walk = r => {
    if(!r || typeof r !== 'object') return;
    if(Array.isArray(r.fields)) r.fields = swap(r.fields);
    if(Array.isArray(r.assignedFieldNames)) r.assignedFieldNames = swap(r.assignedFieldNames);
    if(typeof r.fields === 'string' && r.fields) r.fields = r.fields.split(/\s*,\s*/).map(fn => fn === oldName ? newName : fn).join(', ');
    if(r.field === oldName) r.field = newName;
    if(r.fieldName === oldName) r.fieldName = newName;
    Object.values(r).forEach(v => { if(Array.isArray(v)) v.forEach(walk); else if(v && typeof v === 'object') walk(v); });
  };
  AFM_ARRAY_KEYS.forEach(k => {
    if(k === 'fields') return;
    (S[k] || []).forEach(walk);
  });
}
function countFieldReferences(id) {
  let n = 0;
  const field = (S.fields || []).find(f => String(f.id) === String(id));
  const targetId = String(id || '');
  const targetName = afmRefKey(field && field.name);
  const matchesLegacyName = value => targetName && afmRefKey(value) === targetName;
  const walk = r => {
    if(!r || typeof r !== 'object') return;
    const hasCanonicalFieldIds = (Array.isArray(r.fieldIds) && r.fieldIds.length > 0) || !!r.fieldId;
    let linked = (Array.isArray(r.fieldIds) && r.fieldIds.some(fid => String(fid) === targetId)) || String(r.fieldId || '') === targetId;
    const assigned = Array.isArray(r.assignedFields) ? r.assignedFields : [];
    if(assigned.some(fid => String(fid) === targetId)) linked = true;
    if(!linked && !hasCanonicalFieldIds) {
      const legacyFields = Array.isArray(r.fields) ? r.fields : typeof r.fields === 'string' ? r.fields.split(',').map(x => x.trim()) : [];
      linked = legacyFields.some(matchesLegacyName) || matchesLegacyName(r.field);
      if(!linked && assigned.length) {
        const hasAssignedIds = assigned.some(value => (S.fields || []).some(f => String(f.id) === String(value)));
        if(!hasAssignedIds) linked = assigned.some(matchesLegacyName);
      }
    }
    if(linked) n++;
    Object.values(r).forEach(v => { if(Array.isArray(v)) v.forEach(walk); else if(v && typeof v === 'object') walk(v); });
  };
  AFM_ARRAY_KEYS.forEach(k => {
    if(k === 'fields') return;
    (S[k] || []).forEach(walk);
  });
  return n;
}

function deleteField(id) {
  const f = S.fields.find(x=>x.id===id);
  if(!f) return;
  const refs = countFieldReferences(f.id);
  if(refs) { alert(`"${f.name}" is used by ${refs} records (activities, cycles, harvest, plans...).\n\nDeleting it would orphan them. Rename the field instead (for example "${f.name} - old") and its history stays intact.`); return; }
  if(confirm(`Delete field "${f.name}"? This cannot be undone.`)) { S.fields=S.fields.filter(x=>x.id!==id); save(); renderMgmtFields(); toast('Field deleted'); }
}

// ================================================================
// MAP MEASURE — iframe postMessage bridge
// ================================================================
let _mmLastAcres = null;
let _mmMode = 'standalone'; // 'farm' = opened from field modal, 'standalone' = from dashboard

function openStandaloneMap(){
  _mmMode = 'standalone';
  _mmLastAcres = null;
  document.getElementById('mm-iframe').src = 'geomeasure.html?mode=standalone';
  document.getElementById('mm-area-preview').textContent = 'Draw a polygon in the map above to measure area';
  document.getElementById('mm-use-btn').style.display = 'none';
  document.getElementById('map-overlay').style.display = 'flex';
}

function openMapMeasure(){
  _mmMode = 'farm';
  _mmLastAcres = null;
  document.getElementById('mm-iframe').src = 'geomeasure.html?mode=farm';
  document.getElementById('mm-area-preview').innerHTML = 'Draw polygon → tap <b style="color:#00c8ff">📲 SEND TO FARM APP</b> button inside the map';
  document.getElementById('mm-use-btn').style.display = 'inline-block';
  document.getElementById('map-overlay').style.display = 'flex';
}

function closeMapMeasure(){
  document.getElementById('map-overlay').style.display = 'none';
  document.getElementById('mm-iframe').src = 'about:blank';
}

// Listen for area data posted from geomeasure iframe
window.addEventListener('message', e => {
  if(!e.data || e.data.type !== 'GEO_AREA') return;
  _mmLastAcres = e.data.acres;
  const display = e.data.display || (_mmLastAcres + ' Acres');

  // Always update the preview bar
  const preview = document.getElementById('mm-area-preview');
  if(preview) preview.innerHTML = `<span style="color:#00c8ff;font-weight:700">${display}</span> — tap ✅ Use This Area`;

  // Show the "Use This Area" button regardless of mode
  const useBtn = document.getElementById('mm-use-btn');
  if(useBtn) useBtn.style.display = 'inline-block';

  if(_mmMode === 'farm'){
    // Try to fill gm-acres directly
    const inp = document.getElementById('gm-acres');
    if(inp){
      inp.value = _mmLastAcres;
      inp.style.background = 'var(--gp)';
      inp.dispatchEvent(new Event('input', {bubbles:true}));
      setTimeout(()=>{ if(inp) inp.style.background=''; }, 1800);
      closeMapMeasure();
      toast('✅ Area set: ' + _mmLastAcres + ' Acres — tap Save Field');
      _mmLastAcres = null;
    }
    // If inp not found, user can tap "Use This Area"
  }
  // In standalone mode, user reads the preview and taps Use This Area if needed
});

function useMapArea(){
  if(!_mmLastAcres){
    toast('⚠️ Draw a polygon in the map above first');
    return;
  }
  if(_mmMode === 'farm'){
    const inp = document.getElementById('gm-acres');
    if(inp){
      inp.value = _mmLastAcres;
      inp.style.background = 'var(--gp)';
      inp.dispatchEvent(new Event('input', {bubbles:true}));
      setTimeout(()=>inp.style.background='', 1500);
      closeMapMeasure();
      toast('✅ Area set: ' + _mmLastAcres + ' Acres — tap Save Field');
    } else {
      toast('📐 Area: ' + _mmLastAcres + ' Acres — reopen field to save');
      closeMapMeasure();
    }
  } else {
    toast('📐 Measured: ' + _mmLastAcres + ' Acres');
    closeMapMeasure();
  }
  _mmLastAcres = null;
}

// PARTNER MODAL
function openPartnerModal(id) {
  editingId = id||null;
  const p = id ? S.partners.find(x=>x.id===id) : null;
  document.getElementById('generic-modal-title').textContent = id ? 'Edit Partner' : 'Add Partner';
  const fieldChecks = S.fields.map(f => `<label style="display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid var(--g1);cursor:pointer"><input type="checkbox" id="pf-${f.id}" ${(p?.assignedFields||[]).includes(f.id)?'checked':''} style="width:18px;height:18px"><span>${esc(f.name)} <span style="color:var(--g4);font-size:12px">${esc(f.location)}</span></span></label>`).join('');
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="fg"><label class="fl">Partner Name</label><input class="fi" id="gm-pname" value="${p?.name||''}" placeholder="Partner name"></div>
    <div class="fg"><label class="fl">Relative Share Weight</label><input class="fi" id="gm-pshare" type="number" min="0" max="100" value="${p?.share ?? 50}"><div style="font-size:12px;color:var(--g4);margin-top:3px">When multiple partners share a field, their weights divide the partner side of each entry.</div></div>
    <div class="fg"><label class="fl">Assigned Fields</label>${fieldChecks}</div>
    <div class="fg"><label class="fl">Notes</label><input class="fi" id="gm-pnotes" value="${p?.notes||''}" placeholder="Responsibilities, notes..."></div>
    <button class="btn-p mt8" onclick="savePartnerModal()">💾 Save Partner</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function savePartnerModal() {
  const name=document.getElementById('gm-pname').value.trim();
  const share=afmClampPct(document.getElementById('gm-pshare').value, 50);
  if(!name) { toast('⚠️ Enter partner name'); return; }
  if(S.partners.some(p => p.id !== editingId && afmRefKey(p.name) === afmRefKey(name))) { toast('⚠️ A partner with that name already exists'); return; }
  const assigned = S.fields.filter(f=>document.getElementById('pf-'+f.id)?.checked);
  const assignedFields = assigned.map(f=>f.id);
  const partner = {id:editingId||uid(), name, share, assignedFields, assignedFieldNames:assigned.map(f=>f.name), notes:document.getElementById('gm-pnotes')?.value||''};
  if(editingId) S.partners=S.partners.map(p=>p.id===editingId?partner:p);
  else S.partners.push(partner);
  save(); closeGenericModal(); renderMgmtPartners(); toast(editingId?'Partner updated':'Partner added'); editingId=null;
}

function deletePartner(id) {
  if(S.partners.length<=1) { toast('⚠️ Cannot delete last partner'); return; }
  const target = String(id);
  const containsPartnerRef = (record, visited = new Set()) => {
    if(!record || typeof record !== 'object' || visited.has(record)) return false;
    visited.add(record);
    for(const [key,value] of Object.entries(record)) {
      if(['partnerId','paidByPartnerId'].includes(key) && String(value || '') === target) return true;
      if(key === 'partnerIds' && Array.isArray(value) && value.some(x => String(x) === target)) return true;
      if(value && typeof value === 'object') {
        const values = Array.isArray(value) ? value : [value];
        if(values.some(x => containsPartnerRef(x, visited))) return true;
      }
    }
    return false;
  };
  const linkedRows = new Set();
  (AFM_ARRAY_KEYS||[]).filter(key=>key!=='partners').forEach(key => (S[key]||[]).forEach(record => {
    if(containsPartnerRef(record)) linkedRows.add(`${key}:${record.id||''}`);
  }));
  (S.activities||[]).forEach(a => {
    const shared = afmIsMoneyActivity(a) && afmPartnerShareRows(a,S).some(row => String(row.partnerId) === target && row.pct > 0);
    const unidentifiedPayer = a.paidBy === 'partner' && !(a.paidByPartnerId || a.partnerId);
    if(shared || unidentifiedPayer) linkedRows.add(`activities:${a.id||''}`);
  });
  (S.harvestDist||[]).forEach(d => { if(afmYieldPartnerRatio(d,target,S) > 0) linkedRows.add(`harvestDist:${d.id||''}`); });
  (S.settlements||[]).forEach(s => { if(!afmSettlementPartnerId(s,S) && (S.partners||[]).length>1) linkedRows.add(`settlements:${s.id||''}`); });
  (S.settlements||[]).forEach(s => {
    const parties = [s.partnerTransfer?.fromId, s.partnerTransfer?.toId, s.harvestTransfer?.fromId, s.harvestTransfer?.toId];
    if(parties.some(pid => String(pid || '') === target)) linkedRows.add(`settlements:${s.id||''}`);
  });
  (S.livestock?.groups||[]).forEach(group => { if(containsPartnerRef(group)) linkedRows.add(`livestock-groups:${group.id||''}`); });
  (S.livestock?.events||[]).forEach(event => { if(containsPartnerRef(event)) linkedRows.add(`livestock-events:${event.id||''}`); });
  const refs = linkedRows.size;
  if(refs) { alert(`This partner is linked to ${refs} financial record(s) or shared allocation rules. Reassign those entries and settlement payments before deleting the partner.`); return; }
  if(confirm('Delete this partner?')) { S.partners=S.partners.filter(p=>p.id!==id); save(); renderMgmtPartners(); toast('Partner deleted'); }
}

// CROP MODAL
function openCropModal(id) {
  editingId = id||null;
  const c = id ? S.crops.find(x=>x.id===id) : null;
  const linkedId=String(c?.knowledgeId||FARM_KB.cropId(c?.name)||'');
  const linkedName=linkedId?FARM_KB.canonical(linkedId):'';
  const cropCatalog=FARM_KB.cropCatalog();
  document.getElementById('generic-modal-title').textContent = id ? 'Edit Crop' : 'Add Crop';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="fg"><label class="fl">In-house crop catalog</label><select class="fsel" id="gm-crop-knowledge" ${c?.knowledgeId?'disabled':''} onchange="cropKnowledgeChoiceChanged()"><option value="">Custom crop · no sourced guide</option>${cropCatalog.map(x=>`<option value="${esc(x.knowledgeId)}" ${x.knowledgeId===linkedId?'selected':''}>${esc(x.emoji)} ${esc(x.name)}</option>`).join('')}</select></div>
    <div class="fg"><label class="fl">Farm crop name</label><input class="fi" id="gm-cname" value="${esc(linkedName||c?.name||'')}" ${linkedId?'readonly':''} placeholder="e.g. Mung Bean"></div>
    <div class="fg"><label class="fl">Icon</label><input class="fi" id="gm-cemoji" value="${esc(c?.emoji||cropCatalog.find(x=>x.knowledgeId===linkedId)?.emoji||'🌱')}" style="font-size:22px;padding:8px 12px;text-align:center"></div>
    <div id="gm-crop-link-note" style="font-size:12px;color:var(--g4);line-height:1.5;margin:4px 0 10px">Sourced crop advice, season windows, durations, soil fit, thresholds and price keys are managed in the shared Farm Knowledge database.</div>
    <button class="btn-p mt8" onclick="saveCropModal()">💾 Save Crop</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function cropKnowledgeChoiceChanged() {
  const id=document.getElementById('gm-crop-knowledge')?.value||'';
  const crop=FARM_KB.cropCatalog().find(c=>c.knowledgeId===id);
  const name=document.getElementById('gm-cname'), emoji=document.getElementById('gm-cemoji');
  if(name) { name.value=crop?.name||''; name.readOnly=!!crop; }
  if(emoji&&crop) emoji.value=crop.emoji||'🌱';
  const note=document.getElementById('gm-crop-link-note');
  if(note) note.textContent=crop?'This crop links to its sourced Farm Knowledge record. Advice and calendars are not copied into farm setup.':'Custom crop only: it will not have an in-house calendar or sourced agronomy guide until the knowledge database is extended.';
}

function saveCropModal() {
  const knowledgeId=document.getElementById('gm-crop-knowledge')?.value||'';
  const catalog=knowledgeId?FARM_KB.cropCatalog().find(c=>c.knowledgeId===knowledgeId):null;
  const name=(catalog?.name||document.getElementById('gm-cname').value).trim();
  if(!name) { toast('⚠️ Enter crop name'); return; }
  if(S.crops.some(c => c.id !== editingId && c.name.trim().toLowerCase() === name.toLowerCase())) { toast('⚠️ A crop named "'+name+'" already exists'); return; }
  if(knowledgeId&&S.crops.some(c=>c.id!==editingId&&c.knowledgeId===knowledgeId)) { toast('This crop is already enabled for this farm'); return; }
  const old=editingId?S.crops.find(c=>c.id===editingId):null;
  const crop={...(old||{}),id:editingId||uid(),knowledgeId:knowledgeId||old?.knowledgeId||'',name,emoji:document.getElementById('gm-cemoji').value||catalog?.emoji||'🌱'};
  if(!crop.knowledgeId) delete crop.knowledgeId;
  if(editingId) S.crops=S.crops.map(c=>c.id===editingId?crop:c);
  else S.crops.push(crop);
  save(); closeGenericModal(); renderMgmtCrops(); toast(editingId?'Crop updated':'Crop added'); editingId=null;
}

function deleteCrop(id) {
  const crop = S.crops.find(c => String(c.id) === String(id));
  if(!crop) return;
  let refs = 0;
  const walk = r => {
    if(!r || typeof r !== 'object') return;
    if(String(r.cropId || '') === String(id)) refs++;
    Object.values(r).forEach(v => { if(Array.isArray(v)) v.forEach(walk); else if(v && typeof v === 'object') walk(v); });
  };
  AFM_ARRAY_KEYS.filter(k => k !== 'crops').forEach(k => (S[k] || []).forEach(walk));
  if(refs) { alert(`"${crop.name}" is linked to ${refs} record(s). Rename it to keep historical records intact.`); return; }
  if(confirm(`Delete crop "${crop.name}"? This cannot be undone.`)) { S.crops=S.crops.filter(c=>String(c.id)!==String(id)); save(); renderMgmtCrops(); toast('Crop deleted'); }
}

function closeGenericModal() { document.getElementById('generic-modal').classList.add('hidden'); }

// ================================================================
// CROP SUGGESTIONS
// ================================================================
const KHARIF_CROPS = [];
const RABI_CROPS = [];

function renderCropSuggestions(season) {
  document.querySelectorAll('.stab').forEach(t=>t.classList.remove('active'));
  const tab=document.getElementById('season-tab-'+season); if(tab) tab.classList.add('active');
  const target=document.getElementById('crop-list'); if(!target) return;
  const context=FARM_KB.regionContext();
  const rows=FARM_KB.cropCatalog().filter(c=>{
    const local=FARM_KB.scheduleFor(c.knowledgeId);
    const seasonName=String(local?.season || c.season || '').toLowerCase();
    return !seasonName || seasonName.includes(String(season||'').toLowerCase());
  });
  if(!rows.length) { target.innerHTML='<div class="card">No crop records match this season filter. Open Farm Intelligence to browse the full catalog.</div>'; return; }
  target.innerHTML=`<div class="card" style="border-left:4px solid #1570a6;font-size:12px;line-height:1.55">Crop records and advice come from the in-house knowledge catalog. Calendar dates are shown only when their region matches <b>${esc(context.label)}</b>; old imported schedules are marked as reference material. Harvest prices and costs come from your Local Market price book.</div>`+
    rows.map(c=>{
      const record=FARM_KB.getCropRecord(c.knowledgeId), schedule=FARM_KB.scheduleFor(c.knowledgeId), guide=FARM_KB.getGuide(c.knowledgeId);
      const windows=schedule?.locallyApplicable?Object.values(schedule.sowing||{}).flat():[];
      const sow=windows.length?windows.map(w=>`${w.from}–${w.to}`).join(' · '):'No locally validated window';
      const duration=schedule?.locallyApplicable&&schedule.duration?`${schedule.duration.min}–${schedule.duration.max} days`:'Not established for this region';
      const quote=typeof MARKET_INTEL!=='undefined'&&MARKET_INTEL.getKnowledgeQuote?MARKET_INTEL.getKnowledgeQuote(`output.crop.${c.knowledgeId}`):null;
      const price=quote?.price?`${esc(afmCurrencyLabel())} ${Number(quote.price).toLocaleString()} ${esc(quote.unit||'')}${quote.stale?' · update needed':''}`:'No matching local sale price';
      return `<div class="card"><div class="crop-card-head"><div class="crop-name">${esc(c.emoji)} ${esc(c.name)}</div><span class="cfb cg">${esc(c.season||'Region-aware')}</span></div><div class="crop-details"><div><div class="cdl">Sow window</div><div class="cdv">${esc(sow)}</div></div><div><div class="cdl">Duration</div><div class="cdv">${esc(duration)}</div></div><div><div class="cdl">Price book</div><div class="cdv">${price}</div></div></div><div class="crop-soil-note">${esc(guide?.decision_focus||record?.coverage||'No crop-specific guidance has been added yet.')}</div><button class="btn-s" onclick="showPage('engine');FARM_ADVISOR.showTab('guide');FARM_ADVISOR.guide(${jsq('crop:' + c.knowledgeId)})">Open sourced crop guide</button></div>`;
    }).join('');
}

// ================================================================
// CROP PROFIT PLANNER
// ================================================================
let plannerRows = [];

function renderPlanner() {
  const cropOptions = S.crops.map(c=>`<option>${esc(c.name)}</option>`).join('');
  const fieldOptions = S.fields.map(f=>`<option value="${f.id}">${esc(f.name)}</option>`).join('');
  const tbody = plannerRows.map((r,i)=>`<tr>
    <td><input value="${esc(r.label)}" oninput="plannerRows[${i}].label=this.value"></td>
    <td><input type="number" value="${r.total}" oninput="plannerRows[${i}].total=parseFloat(this.value)||0;calcPlanner()"></td>
    <td id="pt-o-${i}">${Math.round(r.total/2).toLocaleString()}</td>
    <td id="pt-p-${i}">${Math.round(r.total/2).toLocaleString()}</td>
    <td><button onclick="removePlannerRow(${i})" style="background:none;border:none;cursor:pointer;color:var(--rd);font-size:14px">✕</button></td>
  </tr>`).join('');
  document.getElementById('planner-wrap').innerHTML = `
    <div class="fg"><label class="fl">Crop</label><select class="fsel" id="pl-crop" onchange="calcPlanner()">${cropOptions}</select></div>
    <div class="fg"><label class="fl">Fields</label><select class="fsel" id="pl-field" multiple size="3">${fieldOptions}</select></div>
    <div style="margin-top:8px;overflow-x:auto">
    <table class="planner-table">
      <thead><tr><th>Item</th><th>Total ${esc(afmCurrencyLabel())}</th><th>Owner</th><th>${esc(afmPartnerLabel())}</th><th></th></tr></thead>
      <tbody id="planner-tbody">${tbody}</tbody>
      <tfoot><tr class="planner-total" id="planner-total-row"><td>Total</td><td id="pl-tot">—</td><td id="pl-own-tot">—</td><td id="pl-par-tot">—</td><td></td></tr></tfoot>
    </table></div>
    <button class="btn-add" onclick="addPlannerRow()">+ Add Cost Row</button>
    <div class="frow" style="margin-top:10px">
      <div class="fg"><label class="fl">Yield (Mnd/Ac)</label><input class="fi" type="number" id="pl-yield" value="" placeholder="Enter recorded yield" oninput="calcPlanner()" style="padding:10px"></div>
      <div class="fg"><label class="fl">Price (${esc(afmCurrencyLabel())}/Mnd)</label><input class="fi" type="number" id="pl-price" value="" placeholder="Enter current local price" oninput="calcPlanner()" style="padding:10px"></div>
    </div>
    <div style="background:var(--gp);border-radius:10px;padding:12px;display:grid;grid-template-columns:1fr 1fr;gap:8px;text-align:center;margin-top:4px">
      <div><div class="cdl">Revenue/Acre</div><div style="font-size:17px;font-weight:700;color:var(--gd)" id="pl-rev">—</div></div>
      <div><div class="cdl">Profit/Acre</div><div style="font-size:17px;font-weight:700;color:var(--gm)" id="pl-net">—</div></div>
      <div><div class="cdl">Your Share</div><div style="font-size:15px;font-weight:700;color:var(--gm)" id="pl-own">—</div></div>
      <div><div class="cdl">${esc(afmPartnerLabel())} Share</div><div style="font-size:15px;font-weight:700;color:#856404" id="pl-par">—</div></div>
    </div>
    <button class="wa-btn" onclick="sharePlannerWhatsApp()" style="margin-top:10px">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="white"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>
      Share Planner via WhatsApp
    </button>`;
  calcPlanner();
}

function plannerOwnerSharePct() {
  const fieldSelect = document.getElementById('pl-field');
  const fields = fieldSelect?.selectedOptions?.length
    ? [...fieldSelect.selectedOptions].map(option => option.value)
    : (S.fields || []).map(field => field.id);
  const crop = document.getElementById('pl-crop')?.value || '';
  const matches = matchingCyclesForEntry(fields, crop, todayStr());
  return matches.length === 1 ? arrangementOwnerPct(matches[0].id) : 50;
}

function calcPlanner() {
  const ownerShare = plannerOwnerSharePct();
  const partnerShare = 100 - ownerShare;
  const total = plannerRows.reduce((s,r) => s+(r.total||0), 0);
  plannerRows.forEach((r,i) => {
    const oe=document.getElementById('pt-o-'+i),pe=document.getElementById('pt-p-'+i);
    if(oe)oe.textContent=Math.round(r.total*ownerShare/100).toLocaleString();
    if(pe)pe.textContent=Math.round(r.total*partnerShare/100).toLocaleString();
  });
  const te=document.getElementById('pl-tot'),oe=document.getElementById('pl-own-tot'),pe=document.getElementById('pl-par-tot');
  if(te)te.textContent=fmtRs(total);
  if(oe)oe.textContent=fmtRs(total*ownerShare/100);
  if(pe)pe.textContent=fmtRs(total*partnerShare/100);
  const yield_=parseFloat(document.getElementById('pl-yield')?.value)||8;
  const price=parseFloat(document.getElementById('pl-price')?.value)||0;
  const rev=yield_*price, net=rev-total;
  const re=document.getElementById('pl-rev'),ne=document.getElementById('pl-net'),own=document.getElementById('pl-own'),par=document.getElementById('pl-par');
  if(re)re.textContent=fmtRs(rev);
  if(ne){ne.textContent=fmtRs(net);ne.style.color=net>=0?'var(--gm)':'var(--rd)';}
  if(own)own.textContent=fmtRs(net*ownerShare/100);
  if(par)par.textContent=fmtRs(net*partnerShare/100);
}

function addPlannerRow() {
  plannerRows.push({label:'New Item',total:0});
  renderPlanner();
}
function removePlannerRow(i) { plannerRows.splice(i,1); renderPlanner(); }

function sharePlannerWhatsApp() {
  const ownerShare = plannerOwnerSharePct();
  const partnerShare = 100 - ownerShare;
  const partnerName = afmPartnerLabel();
  const crop=document.getElementById('pl-crop')?.value||'Crop';
  const yield_=document.getElementById('pl-yield')?.value||8;
  const price=document.getElementById('pl-price')?.value||0;
  const total=plannerRows.reduce((s,r)=>s+(r.total||0),0);
  const rev=yield_*price, net=rev-total;
  const fsel=document.getElementById('pl-field'); const selNames=(fsel?[...fsel.selectedOptions].map(o=>o.text):S.fields.map(f=>f.name)).join(' + ');
  let msg=`🌾 *Crop Profit Planner*\n\nCrop: ${crop}\nFields: ${selNames}\n\n`;
  msg+=`Expected Yield: ${yield_} Maund/Acre\nExpected Price: ${fmtRs(price)}/Mnd\n\n`;
  msg+=`*Cost Breakdown:*\n`;
  plannerRows.forEach(r=>{msg+=`• ${r.label}: ${fmtRs(r.total)}\n`;});
  msg+=`\nTotal Cost: ${fmtRs(total)}/Acre\nExpected Revenue: ${fmtRs(rev)}/Acre\n*Expected Profit: ${fmtRs(net)}/Acre*\n\n`;
  msg+=`Owner Profit (${ownerShare}%): ${fmtRs(net*ownerShare/100)}\n${partnerName} Profit (${partnerShare}%): ${fmtRs(net*partnerShare/100)}\n\n_${(typeof FARM_SETTINGS!=='undefined'?FARM_SETTINGS.get('farmName'):'Villicus')}_`;
  if(navigator.clipboard?.writeText) navigator.clipboard.writeText(msg).then(()=>toast('✅ Copied — paste in WhatsApp')).catch(()=>fbCopy(msg));
  else fbCopy(msg);
}

// ================================================================
// PEST PLAN
// ================================================================
const PEST_DEFAULTS = {};
let pestRows = [];
let pestSelFields = {};

function renderPestPage() {
  const cropOpts = S.crops.map(c=>`<option>${esc(c.name)}</option>`).join('');
  const fieldChips = S.fields.map(f=>`<div class="fchip" data-fid="${f.id}" onclick="togglePestField(this,${jsq(f.id)})" style="margin-bottom:5px"><span class="fchn">${esc(f.name)}</span><span class="fchm">${f.acres}ac · ${esc(f.location)}</span></div>`).join('');
  document.getElementById('pest-page-content').innerHTML = `
    <div style="padding:0 12px">
      <div class="fg"><label class="fl">Crop</label><select class="fsel" id="pest-crop" onchange="loadPestDefaults()">${cropOpts}</select></div>
      <div class="fg"><label class="fl">Select Fields</label><div id="pest-field-chips">${fieldChips}</div></div>
      <div style="font-size:12px;color:var(--g4);margin-bottom:8px;line-height:1.5">No product or dose is preselected. Scout first, compare observations with a region-valid threshold, and use only a currently registered product label. Any estimate here is manually entered; use the Season Planner for market-linked input costs.</div>
      <div style="overflow-x:auto">
      <table class="plan-table">
        <thead><tr><th>Pest / Disease</th><th>Stage</th><th>Chemical</th><th>Dose</th><th>${esc(afmCurrencyLabel())}/Ac</th><th></th></tr></thead>
        <tbody id="pest-tbody"></tbody>
      </table></div>
      <button class="btn-add" onclick="addPestRow()">+ Add Pest Row</button>
      <div class="plan-summary" id="pest-summary"><span class="ps-label">Total Spray Cost/Acre</span><span class="ps-val" id="pest-total">—</span></div>
      <button class="btn-p" style="margin-top:10px" onclick="savePestPlan()">💾 Save Pest Plan</button>
    </div>`;
  pestRows = []; pestSelFields = {};
  loadPestDefaults();
}

function togglePestField(el, fid) {
  if(pestSelFields[fid]) { delete pestSelFields[fid]; el.classList.remove('selected'); }
  else { pestSelFields[fid]=true; el.classList.add('selected'); }
}

function loadPestDefaults() {
  const crop = document.getElementById('pest-crop')?.value||'';
  pestRows = (PEST_DEFAULTS[crop]||[]).map(r=>({...r}));
  renderPestRows();
}

function renderPestRows() {
  const tbody = document.getElementById('pest-tbody');
  if(!tbody) return;
  tbody.innerHTML = pestRows.map((r,i)=>`<tr>
    <td><input value="${r.pest}" oninput="pestRows[${i}].pest=this.value" style="width:90px"></td>
    <td><input value="${esc(r.stage)}" oninput="pestRows[${i}].stage=this.value" style="width:90px"></td>
    <td><input value="${r.chemical}" oninput="pestRows[${i}].chemical=this.value" style="width:110px"></td>
    <td><input value="${r.dose}" oninput="pestRows[${i}].dose=this.value" style="width:70px"></td>
    <td><input type="number" value="${r.price}" oninput="pestRows[${i}].price=parseFloat(this.value)||0;calcPestTotal()" style="width:60px;text-align:right"></td>
    <td><button onclick="pestRows.splice(${i},1);renderPestRows();calcPestTotal()" style="background:none;border:none;cursor:pointer;color:var(--rd);font-size:14px">✕</button></td>
  </tr>`).join('');
  calcPestTotal();
}

function addPestRow() { pestRows.push({pest:'Pest to identify',stage:'Record crop stage',chemical:'No treatment selected',dose:'',price:0}); renderPestRows(); }

function calcPestTotal() {
  const total = pestRows.reduce((s,r)=>s+(r.price||0),0);
  const el = document.getElementById('pest-total');
  if(el) el.textContent = fmtRs(total);
}

function savePestPlan() {
  const fields = Object.keys(pestSelFields);
  if(!fields.length) { toast('⚠️ Select at least one field'); return; }
  const fieldNames = fields.map(fid=>S.fields.find(f=>f.id===fid)?.name||fid);
  if(!S.pestPlans) S.pestPlans = [];
  const plan = {id:uid(), crop:document.getElementById('pest-crop').value, fields:fieldNames, rows:[...pestRows], date:todayStr()};
  S.pestPlans.push(plan);
  save(); toast('✅ Pest plan saved'); renderSavedPestPlans();
}

// ================================================================
// FERTILIZER PLAN
// ================================================================
const FERT_DEFAULTS = {};
let fertRows = [];
let fertSelFields = {};

function _fertTotalAcres() {
  return S.fields.filter(f=>fertSelFields[f.id]).reduce((s,f)=>s+(parseFloat(f.acres)||0),0);
}

function renderFertPage() {
  const cropOpts = S.crops.map(c=>`<option>${esc(c.name)}</option>`).join('');
  fertSelFields = {};
  document.getElementById('fert-page-content').innerHTML = `
    <div style="padding:0 12px 24px">
      <div class="card" style="border-left:4px solid #1570a6;font-size:12px;margin-bottom:10px">This worksheet does not set a fertilizer rate. Check crop, field and irrigation-water tests and local recommendations. Its manual cost estimate is separate; use the Season Planner for current Market-linked feasibility.</div>
      <div style="background:var(--g1);border-radius:12px;padding:12px;margin-bottom:10px">
        <div class="fg" style="margin-bottom:0"><label class="fl">Crop</label><select class="fsel" id="fert-crop" onchange="loadFertDefaults()">${cropOpts}</select></div>
      </div>
      <div style="background:var(--g1);border-radius:12px;padding:12px;margin-bottom:10px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <div style="font-size:12px;font-weight:800;color:var(--g4);text-transform:uppercase;letter-spacing:.5px">Select Fields</div>
          <div id="fert-area-badge" style="font-size:13px;font-weight:800;color:var(--gm)">No fields selected</div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px" id="fert-field-chips">${_buildFertChips()}</div>
      </div>
      <div style="font-size:12px;font-weight:800;color:var(--g4);text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px">Input cost record</div>
      <div style="font-size:12px;color:var(--g4);line-height:1.5;margin:0 0 8px">Prefilled stage names are legacy calendar references. Confirm the crop, field test and local advice before applying anything. Enter the quantity you actually intend to use and update its price from Local Market.</div>
      <div id="fert-cards"></div>
      <button class="btn-add" onclick="addFertRow()" style="margin-top:8px">+ Add Stage</button>
      <div style="margin-top:12px;display:grid;grid-template-columns:1fr 1fr;gap:8px" id="fert-summary-grid">
        <div style="background:var(--g1);border-radius:12px;padding:14px">
          <div style="font-size:12px;color:var(--g4);font-weight:700;text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px">Cost per Acre</div>
          <div style="font-size:24px;font-weight:800;color:var(--gm)" id="fert-cpa">—</div>
        </div>
        <div style="background:var(--gll);border-radius:12px;padding:14px;border:1.5px solid var(--gm)">
          <div style="font-size:12px;color:var(--gm);font-weight:700;text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px">Total Field Cost</div>
          <div style="font-size:24px;font-weight:800;color:var(--gm)" id="fert-total">—</div>
          <div style="font-size:12px;color:var(--gm);margin-top:2px" id="fert-total-acres">0 acres</div>
        </div>
      </div>
      <button class="btn-p" style="margin-top:12px;width:100%" onclick="saveFertPlan()">💾 Save Fertilizer Plan</button>
    </div>`;
  fertRows = [];
  loadFertDefaults();
}

function _buildFertChips() {
  return S.fields.map(f=>`<div class="fchip" data-fid="${f.id}" onclick="toggleFertField(this,${jsq(f.id)})" style="margin-bottom:5px"><span class="fchn">${esc(f.name)}</span><span class="fchm">${f.acres}ac · ${esc(f.location)}</span></div>`).join('');
}

function toggleFertField(el, fid) {
  if(fertSelFields[fid]) { delete fertSelFields[fid]; el.classList.remove('selected'); }
  else { fertSelFields[fid]=true; el.classList.add('selected'); }
  const ac = _fertTotalAcres();
  const badge = document.getElementById('fert-area-badge');
  if(badge) badge.textContent = ac > 0 ? ac.toFixed(2)+' acres selected' : 'No fields selected';
  calcFertTotal();
}

function loadFertDefaults() {
  const crop = document.getElementById('fert-crop')?.value||'Mung Bean';
  fertRows = (FERT_DEFAULTS[crop]||[]).map(r=>({...r}));
  renderFertRows();
}

function renderFertRows() {
  const el = document.getElementById('fert-cards');
  if(!el) return;
  el.innerHTML = fertRows.map((r,i)=>`
    <div class="csp-card" style="margin-bottom:8px">
      <div class="csp-card-top" style="margin-bottom:6px">
        <span class="csp-act-badge" style="background:#1565c022;color:#1565c0">Fertilizer</span>
        <button onclick="fertRows.splice(${i},1);renderFertRows();calcFertTotal()" style="background:var(--rl);color:var(--rd);border:none;border-radius:6px;padding:4px 9px;font-size:12px;cursor:pointer;font-family:var(--fn);font-weight:600">✕ Remove</button>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px">
        <div class="csp-edit-field">
          <label class="csp-edit-label">Stage</label>
          <input class="csp-num-input" style="width:100%;font-size:13px" value="${esc(r.stage)}" oninput="fertRows[${i}].stage=this.value">
        </div>
        <div class="csp-edit-field">
          <label class="csp-edit-label">Fertilizer</label>
          <input class="csp-num-input" style="width:100%;font-size:13px" value="${r.fert}" oninput="fertRows[${i}].fert=this.value">
        </div>
      </div>
      <div class="csp-edit-row">
        <div class="csp-edit-field">
          <label class="csp-edit-label">Qty / Acre</label>
          <div class="csp-edit-input-wrap">
            <input type="text" inputmode="decimal" class="csp-num-input" value="${r.qty}" oninput="fertRows[${i}].qty=this.value">
          </div>
        </div>
        <div class="csp-edit-sep">×</div>
        <div class="csp-edit-field">
          <label class="csp-edit-label">Rate / Ac (${esc(afmCurrencyLabel())})</label>
          <div class="csp-edit-input-wrap">
            <input type="number" inputmode="decimal" class="csp-num-input" value="${r.price}" min="0" step="1"
              oninput="fertRows[${i}].price=parseFloat(this.value)||0;calcFertTotal()">
          </div>
        </div>
      </div>
      <div class="csp-cost-row" style="margin-top:8px">
        <div class="csp-cost-cell">
          <span class="csp-cost-label">Cost/Acre</span>
          <span class="csp-cost-val">${fmtRs(r.price||0)}</span>
        </div>
        <div class="csp-cost-divider"></div>
        <div class="csp-cost-cell">
          <span class="csp-cost-label">Total (${_fertTotalAcres().toFixed(1)} ac)</span>
          <span class="csp-cost-val csp-total">${fmtRs((r.price||0)*_fertTotalAcres())}</span>
        </div>
      </div>
    </div>`).join('');
  calcFertTotal();
}

function addFertRow() { fertRows.push({stage:'Record crop stage',fert:'Input to price',qty:'',price:0}); renderFertRows(); }

function calcFertTotal() {
  const costPerAc = fertRows.reduce((s,r)=>s+(r.price||0),0);
  const ac = _fertTotalAcres();
  const grandTotal = costPerAc * ac;
  const elCpa = document.getElementById('fert-cpa');
  const elTotal = document.getElementById('fert-total');
  const elAc = document.getElementById('fert-total-acres');
  if(elCpa) elCpa.textContent = fmtRs(costPerAc);
  if(elTotal) elTotal.textContent = ac > 0 ? fmtRs(grandTotal) : '—';
  if(elAc) elAc.textContent = ac.toFixed(2)+' acres';
  // Refresh per-row totals inside cards
  document.querySelectorAll('#fert-cards .csp-cost-val.csp-total').forEach((el,i)=>{
    if(fertRows[i]) el.textContent = fmtRs((fertRows[i].price||0)*ac);
  });
  document.querySelectorAll('#fert-cards .csp-cost-label').forEach((el,i)=>{
    if(i%2===1) el.textContent = `Total (${ac.toFixed(1)} ac)`;
  });
}

function saveFertPlan() {
  const fields = Object.keys(fertSelFields);
  if(!fields.length) { toast('⚠️ Select at least one field'); return; }
  const plan = {id:uid(), crop:document.getElementById('fert-crop').value, fieldIds:fields, rows:[...fertRows], date:todayStr()};
  S.fertPlans.push(plan);
  save(); toast('✅ Fertilizer plan saved'); renderSavedFertPlans();
}

function afmFertPlanFieldNames(plan) {
  if(Array.isArray(plan?.fieldIds) && plan.fieldIds.length) return plan.fieldIds.map(id=>S.fields.find(f=>String(f.id)===String(id))?.name).filter(Boolean);
  return Array.isArray(plan?.fields) ? plan.fields : [];
}

function renderSavedFertPlans() {
  const el = document.getElementById('saved-fert-plans');
  if(!el||!(S.fertPlans||[]).length) { if(el) el.innerHTML=''; return; }
  el.innerHTML = '<div class="st" style="padding:10px 12px 4px">Saved Plans</div>'
    +S.fertPlans.slice().reverse().map(p=>`<div class="card-sm" style="margin:0 12px 5px;display:flex;justify-content:space-between;align-items:center">
      <div><div style="font-size:13px;font-weight:600">${esc(p.crop)} — ${esc(afmFertPlanFieldNames(p).join(', ')||'Field removed')}</div><div style="font-size:12px;color:var(--g4)">${fmtDate(p.date)} · ${(p.rows||[]).length} stages · Total ${fmtRs((p.rows||[]).reduce((s,r)=>s+r.price,0))}/ac</div></div>
      <button onclick="deleteFertPlan(${jsq(p.id)})" style="background:var(--rl);color:var(--rd);border:none;border-radius:6px;padding:5px 9px;font-size:12px;cursor:pointer;font-family:var(--fn);font-weight:600;flex-shrink:0;margin-left:8px">🗑</button>
    </div>`).join('');
}
function deleteFertPlan(id) {
  if(!confirm('Delete this fertilizer plan?')) return;
  S.fertPlans=(S.fertPlans||[]).filter(p=>p.id!==id);
  save(); renderSavedFertPlans(); toast('Plan deleted');
}

// ================================================================
// IRRIGATION PLAN
// ================================================================
const IRR_DEFAULTS = {};
let irrRows = [];
let irrSelFields = {};

function _irrTotalAcres() {
  return S.fields.filter(f=>irrSelFields[f.id]).reduce((s,f)=>s+(parseFloat(f.acres)||0),0);
}

const IRR_RATE_PER_AC = 0; // enter the farm's actual cost or link a local price

function renderIrrPage() {
  const cropOpts = S.crops.map(c=>`<option>${esc(c.name)}</option>`).join('');
  irrSelFields = {};
  document.getElementById('irr-page-content').innerHTML = `
    <div style="padding:0 12px 24px">
      <div class="card" style="border-left:4px solid #1570a6;font-size:12px;margin-bottom:10px">Imported irrigation dates are reference windows for review, not instructions. Confirm crop stage and field moisture before scheduling. This page uses only a manually entered per-acre event cost; use the Season Planner for Market-linked feasibility.</div>
      <div style="background:var(--g1);border-radius:12px;padding:12px;margin-bottom:10px">
        <div class="frow" style="margin-bottom:0">
          <div class="fg"><label class="fl">Crop</label><select class="fsel" id="irr-crop" onchange="loadIrrDefaults()">${cropOpts}</select></div>
          <div class="fg"><label class="fl">Sow Date</label><input class="fi" type="date" id="irr-sow-date" value="${todayStr()}" oninput="renderIrrSchedule()"></div>
        </div>
      </div>
      <div style="background:var(--g1);border-radius:12px;padding:12px;margin-bottom:10px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <div style="font-size:12px;font-weight:800;color:var(--g4);text-transform:uppercase;letter-spacing:.5px">Select Fields</div>
          <div id="irr-area-badge" style="font-size:13px;font-weight:800;color:var(--gm)">No fields selected</div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px" id="irr-field-chips">${_buildIrrChips()}</div>
      </div>
      <div style="font-size:12px;font-weight:800;color:var(--g4);text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px">Irrigation Schedule</div>
      <div id="irr-schedule"></div>
      <button class="btn-add" onclick="addIrrRow()" style="margin-top:8px">+ Add Irrigation Event</button>
      <div style="margin-top:12px;display:grid;grid-template-columns:1fr 1fr;gap:8px">
        <div style="background:var(--g1);border-radius:12px;padding:14px">
          <div style="font-size:12px;color:var(--g4);font-weight:700;text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px">Irrigations</div>
          <div style="font-size:24px;font-weight:800;color:var(--gm)" id="irr-count">—</div>
          <div style="font-size:12px;color:var(--g4);margin-top:2px">events planned</div>
        </div>
        <div style="background:var(--gll);border-radius:12px;padding:14px;border:1.5px solid var(--gm)">
          <div style="font-size:12px;color:var(--gm);font-weight:700;text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px">Est. Total Cost</div>
          <div style="font-size:24px;font-weight:800;color:var(--gm)" id="irr-total-cost">—</div>
          <div style="font-size:12px;color:var(--gm);margin-top:2px" id="irr-total-acres-lbl">Manual rate: ${esc(afmCurrencyLabel())} ${IRR_RATE_PER_AC}/acre/event</div>
        </div>
      </div>
      <button class="btn-p" style="margin-top:12px;width:100%" onclick="saveIrrPlan()">💾 Save Irrigation Plan</button>
    </div>`;
  irrRows = []; irrSelFields = {};
  loadIrrDefaults();
}

function _buildIrrChips() {
  return S.fields.map(f=>`<div class="fchip" data-fid="${f.id}" onclick="toggleIrrField(this,${jsq(f.id)})" style="margin-bottom:5px"><span class="fchn">${esc(f.name)}</span><span class="fchm">${f.acres}ac · ${esc(f.location)}</span></div>`).join('');
}

function toggleIrrField(el, fid) {
  if(irrSelFields[fid]) { delete irrSelFields[fid]; el.classList.remove('selected'); }
  else { irrSelFields[fid]=true; el.classList.add('selected'); }
  const ac = _irrTotalAcres();
  const badge = document.getElementById('irr-area-badge');
  if(badge) badge.textContent = ac > 0 ? ac.toFixed(2)+' acres selected' : 'No fields selected';
  renderIrrSchedule();
}

function loadIrrDefaults() {
  const crop = document.getElementById('irr-crop')?.value||'Mung Bean';
  irrRows = (IRR_DEFAULTS[crop]||[]).map(r=>({...r, ratePerAc: IRR_RATE_PER_AC}));
  renderIrrSchedule();
}

function renderIrrSchedule() {
  const el = document.getElementById('irr-schedule');
  if(!el) return;
  const sowVal = document.getElementById('irr-sow-date')?.value || todayStr();
  const sowDate = new Date(sowVal + 'T00:00:00');
  const ac = _irrTotalAcres();

  el.innerHTML = irrRows.length ? irrRows.map((r,i) => {
    const d = new Date(sowDate); d.setDate(d.getDate()+(r.day||0));
    const rate = r.ratePerAc !== undefined ? r.ratePerAc : IRR_RATE_PER_AC;
    const totalCost = rate * ac;
    return `
      <div class="csp-card" style="margin-bottom:8px">
        <div class="csp-card-top" style="margin-bottom:4px">
          <span class="csp-act-badge" style="background:#0277bd22;color:#0277bd">💧 Irrigation</span>
          <button onclick="irrRows.splice(${i},1);renderIrrSchedule()" style="background:var(--rl);color:var(--rd);border:none;border-radius:6px;padding:4px 9px;font-size:12px;cursor:pointer;font-family:var(--fn);font-weight:600">✕</button>
        </div>
        <div class="csp-card-item">${esc(r.action||'Irrigation')}</div>
        <div class="csp-edit-row" style="margin-top:8px">
          <div class="csp-edit-field">
            <label class="csp-edit-label">Day After Sow</label>
            <div class="csp-edit-input-wrap">
              <input type="number" inputmode="numeric" class="csp-num-input" value="${r.day||0}" min="0" step="1"
                oninput="irrRows[${i}].day=parseInt(this.value)||0;renderIrrSchedule()">
              <span class="csp-edit-unit">d</span>
            </div>
          </div>
          <div class="csp-edit-sep">→</div>
          <div class="csp-edit-field">
            <label class="csp-edit-label">Rate / Acre (${esc(afmCurrencyLabel())})</label>
            <div class="csp-edit-input-wrap">
              <input type="number" inputmode="decimal" class="csp-num-input" value="${rate}" min="0" step="10"
                oninput="irrRows[${i}].ratePerAc=parseFloat(this.value)||0;renderIrrSchedule()">
            </div>
          </div>
        </div>
        <div class="csp-cost-row" style="margin-top:8px">
          <div class="csp-cost-cell">
            <span class="csp-cost-label">Date</span>
            <span class="csp-cost-val" style="font-size:12px">${fmtDate(localDateStr(d))}</span>
          </div>
          <div class="csp-cost-divider"></div>
          <div class="csp-cost-cell">
            <span class="csp-cost-label">Cost/Acre</span>
            <span class="csp-cost-val">${fmtRs(rate)}</span>
          </div>
          <div class="csp-cost-divider"></div>
          <div class="csp-cost-cell">
            <span class="csp-cost-label">Total (${ac.toFixed(1)} ac)</span>
            <span class="csp-cost-val csp-total">${ac > 0 ? fmtRs(totalCost) : '—'}</span>
          </div>
        </div>
        <div style="margin-top:6px">
          <input type="text" class="csp-num-input" style="width:100%;font-size:13px" value="${esc(r.action||'')}" placeholder="Action description"
            oninput="irrRows[${i}].action=this.value">
        </div>
      </div>`;
  }).join('') : '<div class="card" style="font-size:12px;color:var(--g4)">No regional schedule loaded. Add local irrigation events below.</div>';

  // Update summary
  const totalCostAll = irrRows.reduce((s,r)=>s+((r.ratePerAc!==undefined?r.ratePerAc:IRR_RATE_PER_AC)*ac),0);
  const elCount = document.getElementById('irr-count');
  const elCost = document.getElementById('irr-total-cost');
  const elAcLbl = document.getElementById('irr-total-acres-lbl');
  if(elCount) elCount.textContent = irrRows.length;
  if(elCost) elCost.textContent = ac > 0 ? fmtRs(totalCostAll) : '—';
  if(elAcLbl) elAcLbl.textContent = ac > 0 ? `${ac.toFixed(2)} acres total · manual rate` : `Manual rate: ${afmCurrencyLabel()} ${IRR_RATE_PER_AC}/acre/event`;
}

function addIrrRow() {
  const lastDay = irrRows.length ? Math.max(...irrRows.map(r=>r.day||0)) : 0;
  irrRows.push({day:lastDay+15, action:'Review field moisture', ratePerAc:IRR_RATE_PER_AC});
  renderIrrSchedule();
}

function saveIrrPlan() {
  const fields = Object.keys(irrSelFields);
  if(!fields.length) { toast('⚠️ Select at least one field'); return; }
  const fieldNames = fields.map(fid=>S.fields.find(f=>f.id===fid)?.name||fid);
  const plan = {id:uid(), crop:document.getElementById('irr-crop').value, fields:fieldNames, sowDate:document.getElementById('irr-sow-date').value, rows:[...irrRows]};
  S.irrPlans.push(plan);
  save(); toast('✅ Irrigation plan saved'); renderSavedIrrPlans();
}

function renderSavedPestPlans() {
  const el = document.getElementById('saved-pest-plans');
  if(!el||!(S.pestPlans||[]).length) { if(el) el.innerHTML=''; return; }
  el.innerHTML = '<div class="st" style="padding:10px 12px 4px">Saved Plans</div>'
    +(S.pestPlans||[]).slice().reverse().map(p=>`<div class="card-sm" style="margin:0 12px 5px;display:flex;justify-content:space-between;align-items:center">
      <div><div style="font-size:13px;font-weight:600">${esc(p.crop)} — ${esc((p.fields||[]).join(', '))}</div><div style="font-size:12px;color:var(--g4)">${fmtDate(p.date)} · ${(p.rows||[]).length} pests · Total ${fmtRs((p.rows||[]).reduce((s,r)=>s+r.price,0))}/ac</div></div>
      <button onclick="deletePestPlan(${jsq(p.id)})" style="background:var(--rl);color:var(--rd);border:none;border-radius:6px;padding:5px 9px;font-size:12px;cursor:pointer;font-family:var(--fn);font-weight:600;flex-shrink:0;margin-left:8px">🗑</button>
    </div>`).join('');
}
function deletePestPlan(id) {
  if(!confirm('Delete this pest plan?')) return;
  S.pestPlans=(S.pestPlans||[]).filter(p=>p.id!==id);
  save(); renderSavedPestPlans(); toast('Plan deleted');
}

function renderSavedIrrPlans() {
  const el = document.getElementById('saved-irr-plans');
  if(!el||!(S.irrPlans||[]).length) { if(el) el.innerHTML=''; return; }
  el.innerHTML = '<div class="st" style="padding:10px 12px 4px">Saved Plans</div>'
    +(S.irrPlans||[]).slice().reverse().map(p=>`<div class="card-sm" style="margin:0 12px 5px;display:flex;justify-content:space-between;align-items:center">
      <div><div style="font-size:13px;font-weight:600">${esc(p.crop)} — ${esc((p.fields||[]).join(', '))}</div><div style="font-size:12px;color:var(--g4)">Sow: ${fmtDate(p.sowDate)} · ${(p.rows||[]).length} events</div></div>
      <button onclick="deleteIrrPlan(${jsq(p.id)})" style="background:var(--rl);color:var(--rd);border:none;border-radius:6px;padding:5px 9px;font-size:12px;cursor:pointer;font-family:var(--fn);font-weight:600;flex-shrink:0;margin-left:8px">🗑</button>
    </div>`).join('');
}
function deleteIrrPlan(id) {
  if(!confirm('Delete this irrigation plan?')) return;
  S.irrPlans=(S.irrPlans||[]).filter(p=>p.id!==id);
  save(); renderSavedIrrPlans(); toast('Plan deleted');
}

// ================================================================
// NOTEBOOK — Notes & Reminders
// ================================================================
let _nbTab = 'notes';

const NOTE_COLORS = {
  green:{bg:'#e8f5e9',border:'#4caf50',text:'#1b5e20'},
  blue:{bg:'#e3f2fd',border:'#2196f3',text:'#0d47a1'},
  amber:{bg:'#fff8e1',border:'#ffc107',text:'#e65100'},
  red:{bg:'#fce4ec',border:'#e91e63',text:'#880e4f'},
  purple:{bg:'#f3e5f5',border:'#9c27b0',text:'#4a148c'},
  teal:{bg:'#e0f2f1',border:'#009688',text:'#004d40'}
};

const NOTE_TAGS = ['Farm','Personal','Financial','Legal','Health','Family','Other'];

function switchNbTab(tab, el) {
  _nbTab = tab;
  document.querySelectorAll('[id^="nb-tab-"]').forEach(t=>t.classList.remove('active'));
  if(el) el.classList.add('active');
  document.getElementById('nb-section-notes').classList.toggle('hidden', tab!=='notes');
  document.getElementById('nb-section-reminders').classList.toggle('hidden', tab!=='reminders');
  document.getElementById('nb-add-btns').innerHTML = tab==='notes'
    ? `<button style="background:var(--gm);color:#fff;border:none;padding:7px 13px;border-radius:20px;font-size:12px;font-weight:700;cursor:pointer;font-family:var(--fn)" onclick="openNoteModal()">+ Note</button>`
    : `<button style="background:var(--bl);color:#fff;border:none;padding:7px 13px;border-radius:20px;font-size:12px;font-weight:700;cursor:pointer;font-family:var(--fn)" onclick="openReminderModal()">+ Reminder</button>`;
  if(tab==='notes') renderNotes();
  else renderReminders();
}

// ---- Notes ----
function renderNotes() {
  if(!S.notes) S.notes=[];
  const query=(document.getElementById('nb-search')?.value||'').toLowerCase();
  let notes=[...S.notes];
  if(query) notes=notes.filter(n=>(n.title+n.body+n.tag).toLowerCase().includes(query));
  notes.sort((a,b)=>{if(a.pinned&&!b.pinned)return -1;if(b.pinned&&!a.pinned)return 1;return b.ts-a.ts;});
  const el=document.getElementById('notes-list');
  if(!el) return;
  if(!notes.length) { el.innerHTML='<div style="text-align:center;padding:40px 16px;color:var(--g4)"><div style="font-size:40px">📝</div><div style="font-size:14px;margin-top:8px">No notes yet.<br>Tap + Note to write.</div></div>'; return; }
  el.innerHTML=notes.map(n=>{
    const c=NOTE_COLORS[n.color||'green'];
    return`<div class="note-card" style="background:${c.bg};border-left:4px solid ${c.border}">
      <div style="display:flex;align-items:flex-start;justify-content:space-between;margin-bottom:5px">
        <div>
          <div style="font-size:14px;font-weight:700;color:${c.text}">${n.pinned?'📌 ':''}${esc(n.title)}</div>
          <div style="font-size:12px;color:${c.text};opacity:.7;margin-top:1px">${esc(n.tag)} · ${fmtDate(localDateStr(new Date(n.ts)))}</div>
        </div>
        <div style="display:flex;gap:5px;flex-shrink:0;margin-left:8px">
          <button onclick="toggleNotePin(${jsq(n.id)})" style="background:none;border:none;cursor:pointer;font-size:16px;padding:2px" title="${n.pinned?'Unpin':'Pin'}">${n.pinned?'📌':'📍'}</button>
          <button onclick="openNoteModal(${jsq(n.id)})" style="background:rgba(0,0,0,.08);border:none;cursor:pointer;font-size:12px;padding:3px 8px;border-radius:6px;font-family:var(--fn);font-weight:600">Edit</button>
          <button onclick="deleteNote(${jsq(n.id)})" style="background:rgba(0,0,0,.08);border:none;cursor:pointer;font-size:12px;padding:3px 8px;border-radius:6px;font-family:var(--fn);color:var(--rd);font-weight:600">Del</button>
        </div>
      </div>
      <div style="font-size:13px;color:${c.text};line-height:1.6;white-space:pre-wrap">${esc(n.body)}</div>
    </div>`;
  }).join('');
}

function toggleNotePin(id) {
  const n=S.notes.find(x=>x.id===id); if(!n) return;
  n.pinned=!n.pinned; save(); renderNotes();
  toast(n.pinned?'📌 Note pinned':'📍 Note unpinned');
}

function deleteNote(id) {
  if(!confirm('Delete this note?')) return;
  S.notes=S.notes.filter(x=>x.id!==id); save(); renderNotes(); toast('Note deleted');
}

let _editNoteId=null;
function openNoteModal(id) {
  _editNoteId=id||null;
  const n=id?S.notes.find(x=>x.id===id):null;
  const colorPicker=Object.entries(NOTE_COLORS).map(([k,c])=>`<label style="cursor:pointer"><input type="radio" name="note-color" value="${k}" ${(n?.color||'green')===k?'checked':''} style="display:none"><div style="width:28px;height:28px;border-radius:50%;background:${c.border};border:3px solid ${(n?.color||'green')===k?'var(--g7)':'transparent'};transition:all .15s"></div></label>`).join('');
  document.getElementById('generic-modal-title').textContent=id?'Edit Note':'New Note';
  document.getElementById('generic-modal-body').innerHTML=`
    <div class="fg"><label class="fl">Title</label><input class="fi" id="nm-title" value="${n?.title||''}" placeholder="Note title"></div>
    <div class="fg"><label class="fl">Body</label><textarea class="fi" id="nm-body" rows="5" placeholder="Write your note here..." style="resize:vertical">${n?.body||''}</textarea></div>
    <div class="frow">
      <div class="fg"><label class="fl">Tag</label><select class="fsel" id="nm-tag">${NOTE_TAGS.map(t=>`<option ${(n?.tag||'Personal')===t?'selected':''}>${t}</option>`).join('')}</select></div>
      <div class="fg"><label class="fl">Color</label><div style="display:flex;gap:6px;margin-top:4px" id="color-picker">${colorPicker}</div></div>
    </div>
    <button class="btn-p mt8" onclick="saveNote()">💾 ${id?'Update':'Save'} Note</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
  // Make color swatches interactive
  document.querySelectorAll('#color-picker input[type=radio]').forEach(r=>r.addEventListener('change',()=>{document.querySelectorAll('#color-picker label div').forEach((d,i)=>{const inputs=document.querySelectorAll('#color-picker input');d.style.borderColor=inputs[i].checked?'var(--g7)':'transparent';});}));
}

function saveNote() {
  const title=document.getElementById('nm-title').value.trim();
  const body=document.getElementById('nm-body').value.trim();
  if(!title&&!body) { toast('⚠️ Enter title or body'); return; }
  const color=document.querySelector('#color-picker input[type=radio]:checked')?.value||'green';
  const note={id:_editNoteId||uid(),title:title||'Untitled',body,tag:document.getElementById('nm-tag').value,color,pinned:(_editNoteId?(S.notes.find(x=>x.id===_editNoteId)?.pinned||false):false),ts:_editNoteId?(S.notes.find(x=>x.id===_editNoteId)?.ts||Date.now()):Date.now()};
  if(!S.notes) S.notes=[];
  if(_editNoteId) S.notes=S.notes.map(n=>n.id===_editNoteId?note:n);
  else S.notes.unshift(note);
  save(); closeGenericModal(); renderNotes(); toast(_editNoteId?'✅ Note updated':'✅ Note saved'); _editNoteId=null;
}

// ---- Reminders ----
const PRIORITY_STYLE={High:{bg:'#fce4ec',col:'#880e4f',dot:'var(--rd)'},Normal:{bg:'var(--al)',col:'#856404',dot:'var(--am)'},Low:{bg:'var(--gp)',col:'var(--gm)',dot:'var(--gl)'}};

function renderReminders() {
  if(!S.reminders) S.reminders=[];
  const today=new Date(); today.setHours(0,0,0,0);
  const sorted=[...S.reminders].sort((a,b)=>{
    if(a.done&&!b.done) return 1; if(b.done&&!a.done) return -1;
    return (a.dueDate||'9999').localeCompare(b.dueDate||'9999');
  });
  const el=document.getElementById('reminders-list');
  if(!el) return;
  if(!sorted.length) { el.innerHTML='<div style="text-align:center;padding:40px 16px;color:var(--g4)"><div style="font-size:40px">⏰</div><div style="font-size:14px;margin-top:8px">No reminders yet.<br>Tap + Reminder to add.</div></div>'; return; }
  el.innerHTML=sorted.map(r=>{
    const due=r.dueDate?new Date(r.dueDate+'T00:00:00'):null;
    const daysLeft=due?Math.round((due-today)/(1000*60*60*24)):null;
    const isOverdue=daysLeft!==null&&daysLeft<0&&!r.done;
    const ps=PRIORITY_STYLE[r.priority||'Normal'];
    let dueLabel='';
    if(daysLeft!==null&&!r.done) dueLabel=isOverdue?`<span style="color:var(--rd);font-weight:700">Overdue ${Math.abs(daysLeft)}d</span>`:daysLeft===0?`<span style="color:#856404;font-weight:700">Due today</span>`:`<span style="color:var(--g4)">Due in ${daysLeft}d</span>`;
    return`<div class="reminder-card ${isOverdue?'reminder-overdue':r.done?'reminder-done':''}" style="background:${r.done?'var(--g1)':isOverdue?'#fce4ec':ps.bg};border-left:4px solid ${r.done?'var(--g4)':isOverdue?'var(--rd)':ps.dot}">
      <div style="display:flex;align-items:flex-start;gap:10px">
        <div onclick="toggleReminderDone(${jsq(r.id)})" style="width:22px;height:22px;border-radius:50%;border:2.5px solid ${r.done?'var(--gm)':'var(--g4)'};background:${r.done?'var(--gm)':'#fff'};flex-shrink:0;cursor:pointer;display:flex;align-items:center;justify-content:center;margin-top:1px;transition:all .15s">${r.done?'<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="3"><polyline points="20 6 9 17 4 12"/></svg>':''}</div>
        <div style="flex:1;min-width:0">
          <div style="font-size:14px;font-weight:${r.done?'400':'700'};text-decoration:${r.done?'line-through':'none'};color:${r.done?'var(--g4)':'var(--g7)'}">${esc(r.title)}</div>
          <div style="display:flex;align-items:center;gap:8px;margin-top:3px;flex-wrap:wrap">
            <span style="font-size:12px;font-weight:700;background:${ps.bg};color:${ps.col};padding:2px 7px;border-radius:10px">${r.priority||'Normal'}</span>
            ${r.dueDate?`<span style="font-size:12px">${fmtDate(r.dueDate)}</span>`:''}
            ${dueLabel}
          </div>
          ${r.note?`<div style="font-size:12px;color:var(--g4);margin-top:4px;line-height:1.5">${esc(r.note)}</div>`:''}
        </div>
        <div style="display:flex;gap:4px;flex-shrink:0">
          <button onclick="openReminderModal(${jsq(r.id)})" style="background:rgba(0,0,0,.08);border:none;cursor:pointer;font-size:12px;padding:3px 8px;border-radius:6px;font-family:var(--fn);font-weight:600">Edit</button>
          <button onclick="deleteReminder(${jsq(r.id)})" style="background:none;border:none;cursor:pointer;font-size:14px;color:var(--g4);padding:0 2px">✕</button>
        </div>
      </div>
    </div>`;
  }).join('');
}

function toggleReminderDone(id) {
  const r=S.reminders.find(x=>x.id===id); if(!r) return;
  r.done=!r.done;
  const completed=r.done;
  if(completed&&r.priceRoundReminder&&typeof INPUT_PURCHASES!=='undefined') INPUT_PURCHASES.onPriceReminderDone(r.id);
  save(); renderReminders(); renderDash();
  toast(r.priceRoundReminder&&completed?'✅ Next Price Round reminder scheduled':r.done?'✅ Marked done':'↩️ Marked undone');
}

function deleteReminder(id) {
  if(!confirm('Delete this reminder?')) return;
  const reminder=S.reminders.find(x=>x.id===id);
  if(reminder?.priceRoundReminder&&typeof INPUT_PURCHASES!=='undefined') INPUT_PURCHASES.disablePriceRounds();
  else S.reminders=S.reminders.filter(x=>x.id!==id);
  save(); renderReminders(); renderDash(); toast(reminder?.priceRoundReminder?'Weekly Price Round paused and reminder deleted':'Reminder deleted');
}

let _editRemId=null;
function openReminderModal(id) {
  _editRemId=id||null;
  const r=id?S.reminders.find(x=>x.id===id):null;
  document.getElementById('generic-modal-title').textContent=id?'Edit Reminder':'New Reminder';
  document.getElementById('generic-modal-body').innerHTML=`
    <div class="fg"><label class="fl">Title</label><input class="fi" id="rm-title" value="${r?.title||''}" placeholder="e.g. Pay MCB installment, File tax return"></div>
    <div class="frow">
      <div class="fg"><label class="fl">Due Date</label><input class="fi" type="date" id="rm-date" value="${r?.dueDate||''}"></div>
      <div class="fg"><label class="fl">Priority</label><select class="fsel" id="rm-priority">
        ${['High','Normal','Low'].map(p=>`<option ${(r?.priority||'Normal')===p?'selected':''}>${p}</option>`).join('')}
      </select></div>
    </div>
    <div class="fg"><label class="fl">Note (optional)</label><input class="fi" id="rm-note" value="${r?.note||''}" placeholder="Additional details..."></div>
    <button class="btn-p mt8" onclick="saveReminder()">💾 ${id?'Update':'Save'} Reminder</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function saveReminder() {
  const title=document.getElementById('rm-title').value.trim();
  if(!title) { toast('⚠️ Enter reminder title'); return; }
  const rem={id:_editRemId||uid(),title,dueDate:document.getElementById('rm-date').value,priority:document.getElementById('rm-priority').value,note:document.getElementById('rm-note').value.trim(),done:_editRemId?(S.reminders.find(x=>x.id===_editRemId)?.done||false):false,ts:_editRemId?(S.reminders.find(x=>x.id===_editRemId)?.ts||Date.now()):Date.now()};
  if(!S.reminders) S.reminders=[];
  if(_editRemId) S.reminders=S.reminders.map(x=>x.id===_editRemId?rem:x);
  else S.reminders.unshift(rem);
  save(); closeGenericModal(); renderReminders(); renderDash(); toast(_editRemId?'✅ Reminder updated':'✅ Reminder saved'); _editRemId=null;
}


// ================================================================
// ================================================================
// CROP CALENDAR ENGINE + TASK MANAGEMENT
// ================================================================
// ================================================================

// ---- Crop stage task templates ----
const CROP_STAGE_TASKS = {};

const TASK_CAT_BADGE = {
  Machinery:'background:#e8eaf6;color:#3949ab',
  Input:'background:#f3e5f5;color:#6a1b9a',
  Seed:'background:#f3e5f5;color:#6a1b9a',
  Fertilizer:'background:#e8f5e9;color:#2e7d32',
  Spray:'background:#e3f2fd;color:#1565c0',
  Irrigation:'background:#e0f7fa;color:#006064',
  Labor:'background:#fce4ec;color:#880e4f',
  Harvest:'background:#fff3e0;color:#e65100',
  Sale:'background:#e8f5e9;color:#1b5e20',
  Livestock:'background:#e8f5e9;color:#285c42',
  Other:'background:var(--g1);color:var(--g7)',
};

const TASK_STATUS_LABEL = {pending:'⏳ Pending', done:'✅ Done', skipped:'⏭ Skipped'};

// Generate tasks for a cycle
function generateTasksForCycle(cycle) {
  if(!cycle.start) return [];
  const sowDate = new Date(cycle.start+'T00:00:00');
  const cropId = FARM_KB.cropId(cycle.crop);
  const schedule = cropId ? (FARM_KB.timedSchedule ? FARM_KB.timedSchedule(cycle, FARM_KB.scheduleFor(cropId)) : FARM_KB.scheduleFor(cropId)) : null;
  const operationRecord = cropId ? FARM_KB.operationTemplate(cropId) : null;
  const guide = cropId ? FARM_KB.getGuide(cropId) : null;
  const fieldGuide = cropId ? FARM_KB.fieldGuide(cropId) : null;
  const selectedFieldRefs = (cycle.fields || []).map(String);
  const selectedFieldRows = selectedFieldRefs.map(ref => {
    const field = (S.fields || []).find(row => String(row.id) === ref)
      || (S.fields || []).find(row => afmRefKey(row.name) === afmRefKey(ref));
    return field || null;
  }).filter((field,index,rows) => field && rows.findIndex(row => String(row.id) === String(field.id)) === index);
  const selectedFieldNames = selectedFieldRows.map(field => String(field.name));
  const selectedFieldIds = selectedFieldRows.map(field => String(field.id));
  const fieldProfiles = selectedFieldRows.map(field => {
    if(!field) return null;
    const profile = FARM_KB.soilProfile(field) || {};
    return {id:String(field.id), name:field.name, texture:profile.textureGroup==='loamy'?'loamy':profile.textureGroup==='sandy'?'sandy':profile.textureGroup==='clayey'?'clay':profile.texture, textureClassId:profile.texture, salinityClass:profile.salinityClass, sodicityClass:profile.sodicityClass, constraints:profile.constraints || []};
  }).filter(Boolean);
  const template = FARM_OPERATIONS.buildTaskSpecs({
    cropId:cropId || String(cycle.crop||'crop').toLowerCase().replace(/[^a-z0-9]+/g,'-'),
    cropName:cycle.crop,
    cycle:Object.assign({},cycle,{fields:selectedFieldNames}),
    schedule,
    record:operationRecord,
    guide,
    fieldGuide,
    soilProfiles:fieldProfiles,
    regionLabel:FARM_KB.regionContext().label,
  });
  return template.map(t => {
    const due = new Date(sowDate);
    due.setDate(due.getDate() + t.daysFromSow);
    return {
      id: uid(),
      cycleId: cycle.id,
      crop: cycle.crop,
      fields: [...(t.fields && t.fields.length ? t.fields : selectedFieldNames)],
      fieldIds:[...(t.fieldIds && t.fieldIds.length ? t.fieldIds : selectedFieldIds)],
      stage: t.stage,
      stageId:t.stageId || '',
      stageStartDay:Number.isFinite(Number(t.stageStartDay))?Number(t.stageStartDay):Number(t.daysFromSow)||0,
      title: t.title,
      cat: t.cat,
      assignTo: t.assignTo,
      dueDate: localDateStr(due),
      status: 'pending',
      cost: 0,
      costType: 'flat', // flat | per_acre | per_day
      days: 1,
      laborType: t.cat==='Labor'?'hired':'',
      note: t.detail || '',
      action:t.action || '',
      check:t.check || '',
      avoid:t.avoid || '',
      smallWin:t.smallWin || '',
      window:t.window || '',
      trigger:t.trigger || '',
      objective:t.objective || '',
      sourceStatus: t.sourceStatus || 'reference_only',
      sourceIds: t.sourceIds || [],
      relativeDay: Number(t.daysFromSow) || 0,
      taskType: t.taskType || 'operation',
      fieldGuideId:fieldGuide?.id || '',
    };
  });
}

function correctCycleObservedStage(cycleId) {
  const cycle=(S.cycles||[]).find(row=>row.id===cycleId);
  if(!cycle || !cycle.start) { toast('Set the cycle planting date before correcting its stage'); return; }
  const cropId=FARM_KB.cropId(cycle.crop), fieldGuide=cropId?(FARM_KB.timedGuide?FARM_KB.timedGuide(cycle,FARM_KB.fieldGuide(cropId)):FARM_KB.fieldGuide(cropId)):null;
  const schedule=cropId?(FARM_KB.timedSchedule?FARM_KB.timedSchedule(cycle,FARM_KB.scheduleFor(cropId)):FARM_KB.scheduleFor(cropId)):null;
  const dayOffset=Number(FARM_KB.cycleAnchor(cycle.crop).dayOffset)||0;
  const timing=FARM_KB.cycleTiming?FARM_KB.cycleTiming(cycle):null,stages=(fieldGuide?.stages||[]).map(stage=>({id:stage.id,name:stage.name,startDay:(FARM_KB.timedDay?FARM_KB.timedDay(timing,Number(stage.start_day)||0):(Number(stage.start_day)||0))+dayOffset}));
  const choices=stages.length?stages:(schedule?.engineStages||[]).map((stage,index)=>({id:`stage-${index+1}`,name:stage.label||`Stage ${index+1}`,startDay:Number(stage.start)||0}));
  if(!choices.length) { toast('No crop stages are available for this cycle yet'); return; }
  const list=choices.map((stage,index)=>`${index+1}. ${stage.name}`).join('\n');
  const rawChoice=prompt(`What crop stage do you observe in the field? Enter its number.\n\n${list}`,'1');
  if(rawChoice===null) return;
  const stage=choices[Number(rawChoice.trim())-1] || choices.find(item=>item.id===rawChoice.trim() || afmRefKey(item.name)===afmRefKey(rawChoice));
  if(!stage) { toast('Choose a listed stage number or name'); return; }
  const today=localDateStr(new Date());
  const observedDate=prompt(`When did you observe “${stage.name}”? Use YYYY-MM-DD.`,today);
  if(observedDate===null) return;
  const observed=new Date(observedDate+'T00:00:00');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(observedDate) || Number.isNaN(observed.getTime()) || localDateStr(observed)!==observedDate) { toast('Enter a real date as YYYY-MM-DD'); return; }
  const baseDay=Number(stage.startDay)||0;
  const corrections=Array.isArray(cycle.stageCorrections)?cycle.stageCorrections:[];
  const earlierShift=corrections.filter(item=>Number(item.stageStartDay)<=baseDay).reduce((sum,item)=>sum+(Number(item.shiftDays)||0),0);
  const expected=new Date(cycle.start+'T00:00:00');
  expected.setDate(expected.getDate()+baseDay+earlierShift);
  const shiftDays=Math.round((observed-expected)/86400000);
  if(!shiftDays) { toast('The observed stage date already matches the planned date'); return; }
  const pending=(S.tasks||[]).filter(task=>task.cycleId===cycleId && task.status==='pending');
  let shifted=0;
  pending.forEach(task=>{
    const taskStageDay=Number.isFinite(Number(task.stageStartDay))?Number(task.stageStartDay):Number(task.relativeDay);
    if(!Number.isFinite(taskStageDay) || taskStageDay<baseDay) return;
    if(task.dueDate) {
      const due=new Date(task.dueDate+'T00:00:00');
      due.setDate(due.getDate()+shiftDays);
      task.dueDate=localDateStr(due);
    }
    if(Number.isFinite(Number(task.relativeDay))) task.relativeDay=Number(task.relativeDay)+shiftDays;
    shifted++;
  });
  cycle.stageCorrections=corrections.concat({stageId:stage.id,stageName:stage.name,stageStartDay:baseDay,observedDate,shiftDays,recordedAt:new Date().toISOString()});
  cycle.observedStageId=stage.id; cycle.observedStageName=stage.name; cycle.observedStageAt=observedDate;
  save(); renderCycles(); renderDash();
  if(document.getElementById('page-tasks')?.classList.contains('active')) renderTasksPage();
  toast(`${stage.name} recorded; shifted ${shifted} pending task${shifted===1?'':'s'} by ${Math.abs(shiftDays)} day${Math.abs(shiftDays)===1?'':'s'} ${shiftDays>0?'later':'earlier'}`);
}

function reportTaskMismatch(taskId) {
  const task=(S.tasks||[]).find(row=>row.id===taskId);
  if(!task) return;
  const reason=prompt(task.livestockGroupId?'What did you observe in this livestock group that differs from this reminder?':'What is different in the field from this task’s assumption?');
  if(reason===null || !reason.trim()) return;
  if(!Array.isArray(task.mismatchReports)) task.mismatchReports=[];
  task.mismatchReports.push({reason:reason.trim(),reportedAt:new Date().toISOString(),groupId:task.livestockGroupId||null});
  save(); renderTasksList();
  if(task.cycleId && confirm('Mismatch recorded. Correct the cycle calendar to the crop stage you observe now?')) correctCycleObservedStage(task.cycleId);
  else toast(task.livestockGroupId?'Livestock observation recorded on this task':'Field mismatch recorded on this task');
}

// ================================================================
// TASK PAGE RENDER
// ================================================================
var taskFilter = 'all'; // default to 'all' — matches the 'All' tab that is visually active in HTML
let taskCycleFilter = 'all';

function renderTasksPage() {
  if(!S.tasks) S.tasks=[];
  const total  = S.tasks.length;
  const done   = S.tasks.filter(t=>t.status==='done').length;
  const today0 = new Date(); today0.setHours(0,0,0,0);
  const overdue= S.tasks.filter(t=>t.status==='pending'&&t.dueDate&&new Date(t.dueDate+'T00:00:00')<today0).length;
  const doneCost = S.tasks.filter(t=>t.status==='done').reduce((s,t)=>s+computeTaskCost(t),0);
  const cycles = S.cycles.filter(c=>c.status!=='completed');
  const livestockGroups=(S.livestock?.groups||[]);
  const cycleOpts = '<option value="all">All Cycles &amp; Livestock</option>'
    +cycles.map(c=>`<option value="${c.id}" ${taskCycleFilter===c.id?'selected':''}>${esc(c.emoji)} ${esc(c.crop)} (${esc((c.fields||[]).join('+'))})</option>`).join('')
    +'<option value="livestock" '+(taskCycleFilter==='livestock'?'selected':'')+'>All livestock groups</option>'
    +livestockGroups.map(g=>`<option value="livestock:${esc(g.id)}" ${taskCycleFilter==='livestock:'+g.id?'selected':''}>🐄 ${esc(g.name)}</option>`).join('');

  // Render into #task-summary
  const sumEl = document.getElementById('task-summary');
  if(sumEl) sumEl.innerHTML =
    '<div style="font-size:12px;color:var(--g4);margin-bottom:8px">Tasks are a manual checklist; logging an input or expense does not mark a task done.</div>'
    +'<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-bottom:10px">'
    +`<div style="background:#fff;border-radius:10px;padding:9px 4px;text-align:center;border:1px solid var(--g2)"><div style="font-size:18px;font-weight:700;color:var(--gm)">${done}</div><div style="font-size:12px;color:var(--g4);text-transform:uppercase;margin-top:1px">Done</div></div>`
    +`<div style="background:#fff;border-radius:10px;padding:9px 4px;text-align:center;border:1px solid var(--g2)"><div style="font-size:18px;font-weight:700;color:var(--am)">${total-done}</div><div style="font-size:12px;color:var(--g4);text-transform:uppercase;margin-top:1px">Pending</div></div>`
    +`<div style="background:#fff;border-radius:10px;padding:9px 4px;text-align:center;border:1px solid var(--g2)"><div style="font-size:18px;font-weight:700;color:var(--rd)">${overdue}</div><div style="font-size:12px;color:var(--g4);text-transform:uppercase;margin-top:1px">Overdue</div></div>`
    +`<div style="background:#fff;border-radius:10px;padding:9px 4px;text-align:center;border:1px solid var(--g2)"><div style="font-size:12px;font-weight:700;color:var(--bl)">${fmtRs(doneCost)}</div><div style="font-size:12px;color:var(--g4);text-transform:uppercase;margin-top:1px">Spent</div></div>`
    +'</div>'
    +`<select class="fsel" id="task-cycle-filter" onchange="taskCycleFilter=this.value;renderTasksList()" style="margin-bottom:8px">${cycleOpts}</select>`;

  // Sync static filter pill active states
  document.querySelectorAll('#task-filter-tabs .fp').forEach(p=>{
    const m = (p.getAttribute('onclick')||'').match(/'([a-z]+)'/);
    if(m) p.classList.toggle('active', m[1]===taskFilter);
  });

  renderTasksList();
}

function computeTaskCost(t) {
  if(!t.cost) return 0;
  if(t.costType==='per_acre') {
    const totalAcres = afmFieldIdsFor(t).reduce((s,id)=>{const f=S.fields.find(x=>String(x.id)===String(id));return s+(Number(f?.acres)||0);},0);
    return Math.round(t.cost * (totalAcres||1));
  }
  if(t.costType==='per_day') return Math.round(t.cost * (t.days||1));
  return t.cost;
}

function renderTasksList() {
  const el = document.getElementById('task-list') || document.getElementById('tasks-list');
  if(!el) return;
  const today = new Date(); today.setHours(0,0,0,0);

  let tasks = [...(S.tasks||[])];

  // Cycle filter
  if(taskCycleFilter==='livestock') tasks = tasks.filter(t=>t.taskType==='livestock');
  else if(String(taskCycleFilter).startsWith('livestock:')) tasks = tasks.filter(t=>t.livestockGroupId===String(taskCycleFilter).slice(10));
  else if(taskCycleFilter!=='all') tasks = tasks.filter(t=>t.cycleId===taskCycleFilter);

  // Status filter
  if(taskFilter==='pending') tasks = tasks.filter(t=>t.status==='pending');
  else if(taskFilter==='done') tasks = tasks.filter(t=>t.status==='done');
  else if(taskFilter==='overdue') tasks = tasks.filter(t=>t.status==='pending'&&t.dueDate&&new Date(t.dueDate+'T00:00:00')<today);
  else if(taskFilter==='today') tasks = tasks.filter(t=>t.dueDate===localDateStr(today));

  // Keep the operational schedule chronological; status only breaks same-day ties.
  tasks.sort((a,b)=>{
    const byDate=(a.dueDate||'9999').localeCompare(b.dueDate||'9999');
    if(byDate) return byDate;
    if(a.status==='done'&&b.status!=='done') return 1;
    if(b.status==='done'&&a.status!=='done') return -1;
    return 0;
  });

  if(!tasks.length) {
    el.innerHTML='<div style="text-align:center;padding:32px 16px;color:var(--g4)"><div style="font-size:36px">✅</div><div style="font-size:13px;margin-top:8px">No tasks here.<br>Generate tasks from a Crop Cycle or livestock group, or add one manually.</div></div>';
    return;
  }

  // Group by due date so generated crop-cycle work stays in calendar order.
  const groups={};
  tasks.forEach(t=>{ const g=t.dueDate||'No date'; if(!groups[g]) groups[g]=[]; groups[g].push(t); });

  let html='';
  Object.entries(groups).forEach(([day, stasks])=>{
    const dateLabel=day==='No date'?'No date':new Date(day+'T00:00:00').toLocaleDateString('en-GB',{weekday:'short',day:'2-digit',month:'short',year:'numeric'});
    html+=`<div style="font-size:12px;font-weight:700;color:var(--g4);text-transform:uppercase;letter-spacing:.5px;padding:8px 0 4px">${esc(dateLabel)}</div>`;
    stasks.forEach(t=>{
      const due = t.dueDate?new Date(t.dueDate+'T00:00:00'):null;
      const daysLeft = due?Math.round((due-today)/(86400000)):null;
      const isOverdue = daysLeft!==null&&daysLeft<0&&t.status==='pending';
      const isDueToday = daysLeft===0&&t.status==='pending';
      const computed = computeTaskCost(t);
      const catStyle = TASK_CAT_BADGE[t.cat]||'background:var(--g1);color:var(--g7)';
      const taskSources=FARM_KB.getSources(t.sourceIds||[]);
      const taskSourceHtml=taskSources.length?`<div style="font-size:12px;color:var(--g4);margin-top:6px">Evidence: ${taskSources.map(src=>src.url?`<a href="${esc(src.url)}" target="_blank" rel="noopener" style="color:var(--bl)">${esc(src.title||src.source_id||'Source')}</a>`:esc(src.title||src.source_id||'Source')).join(' · ')}</div>`:'';
      let dueBadge='';
      if(t.status==='pending'&&daysLeft!==null) {
        if(isOverdue) dueBadge=`<span style="color:var(--rd);font-size:12px;font-weight:700">⚠ ${Math.abs(daysLeft)}d overdue</span>`;
        else if(isDueToday) dueBadge=`<span style="color:#856404;font-size:12px;font-weight:700">Due today</span>`;
        else dueBadge=`<span style="color:var(--g4);font-size:12px">In ${daysLeft}d</span>`;
      }
      const assignBadge = t.assignTo==='Partner'?`<span style="font-size:12px;background:#fce4ec;color:#880e4f;padding:2px 6px;border-radius:8px">Partner</span>`
        :t.assignTo==='Owner'?`<span style="font-size:12px;background:var(--gp);color:var(--gm);padding:2px 6px;border-radius:8px">Owner</span>`
        :`<span style="font-size:12px;background:var(--bll);color:var(--bl);padding:2px 6px;border-radius:8px">Both</span>`;
      html+=`<div class="card-sm" style="margin-bottom:6px;border-left:3px solid ${isOverdue?'var(--rd)':isDueToday?'var(--am)':t.status==='done'?'var(--gl)':'var(--g2)'}">
        <div style="display:flex;align-items:flex-start;gap:8px">
          <div onclick="cycleTaskStatus(${jsq(t.id)})" style="width:22px;height:22px;border-radius:50%;border:2.5px solid ${t.status==='done'?'var(--gm)':'var(--g4)'};background:${t.status==='done'?'var(--gm)':'#fff'};flex-shrink:0;cursor:pointer;display:flex;align-items:center;justify-content:center;margin-top:1px">${t.status==='done'?'<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="3"><polyline points="20 6 9 17 4 12"/></svg>':''}</div>
          <div style="flex:1;min-width:0">
            <div style="font-size:13px;font-weight:${t.status==='done'?'400':'600'};text-decoration:${t.status==='done'?'line-through':'none'};color:${t.status==='done'?'var(--g4)':'var(--g7)'}">${esc(t.title)}</div>
            <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:4px;align-items:center">
              <span style="font-size:12px;padding:1px 6px;border-radius:8px;${catStyle}">${t.cat}</span>
              ${t.stage?`<span style="font-size:12px;background:var(--g1);color:var(--g6);padding:1px 6px;border-radius:8px">${esc(t.stage)}</span>`:''}
              ${assignBadge}
              ${dueBadge}
              ${computed>0?`<span style="font-size:12px;color:var(--gm);font-weight:600">${fmtRs(computed)}</span>`:''}
            </div>
            <div style="font-size:12px;color:var(--g4);margin-top:2px">${t.livestockGroupName?`🐄 ${esc(t.livestockGroupName)}${t.livestockAnimalName?' · '+esc(t.livestockAnimalName):''}`:(Array.isArray(t.fields)?t.fields.map(esc).join(', '):esc(t.fields||''))}</div>
          </div>
          <div style="display:flex;gap:3px;flex-shrink:0">
            <button onclick="openTaskModal(${jsq(t.id)})" style="background:var(--bll);color:var(--bl);border:none;cursor:pointer;font-size:12px;padding:3px 7px;border-radius:6px;font-family:var(--fn);font-weight:600">Edit</button>
            <button onclick="deleteTask(${jsq(t.id)})" style="background:none;border:none;cursor:pointer;font-size:13px;color:var(--g4);padding:0 2px">✕</button>
          </div>
        </div>
        ${(t.action||t.note||t.check||t.avoid||t.smallWin||t.trigger||taskSourceHtml||(t.mismatchReports||[]).length)?`<div style="margin:7px 0 0 30px;padding:8px 9px;background:#fbfcfa;border:1px solid var(--g2);border-radius:8px;font-size:12px;line-height:1.45">
          ${t.action?`<div><b>Do:</b> ${esc(t.action)}</div>`:''}
          ${t.check?`<div style="margin-top:4px"><b>Check:</b> ${esc(t.check)}</div>`:''}
          ${t.trigger?`<div style="margin-top:4px"><b>When:</b> ${esc(t.trigger)}</div>`:''}
          ${t.avoid?`<div style="margin-top:4px;color:#8b3f31"><b>Avoid:</b> ${esc(t.avoid)}</div>`:''}
          ${t.smallWin?`<div style="margin-top:4px;color:#2d6a45"><b>Small practice, real payoff:</b> ${esc(t.smallWin)}</div>`:''}
          ${t.note?`<div style="margin-top:4px;color:var(--g5)">${esc(t.note)}</div>`:''}
          ${(t.mismatchReports||[]).length?`<div style="margin-top:5px;padding:6px;background:#fff8e8;border-radius:6px;color:#805b13"><b>Farmer correction recorded:</b> ${(t.mismatchReports||[]).map(item=>esc(item.reason||'Field differs from plan')).join(' · ')}</div>`:''}
          ${taskSourceHtml}
        </div>`:''}
        ${t.cycleId||t.livestockGroupId?`<button onclick="reportTaskMismatch(${jsq(t.id)})" style="margin:6px 0 0 30px;background:#fff8e8;color:#805b13;border:1px solid #ead9a5;border-radius:6px;padding:4px 8px;font-size:12px;font-weight:600;cursor:pointer;font-family:var(--fn)">${t.livestockGroupId?'Report group mismatch':'Report field mismatch'}</button>`:''}
      </div>`;
    });
  });
  el.innerHTML=html;
  if(el.id==='task-list') {
    el.insertAdjacentHTML('beforeend',
      '<div style="display:flex;gap:8px;margin-top:10px">'
      +'<button class="btn-add" style="flex:1;margin-top:0" onclick="openTaskModal()">+ Add Custom Task</button>'
      +'<button onclick="shareTasksWhatsApp()" style="flex:1;background:#25d366;color:#fff;border:none;border-radius:10px;padding:11px 14px;font-size:13px;font-weight:700;cursor:pointer;font-family:var(--fn);display:flex;align-items:center;justify-content:center;gap:6px">📤 Share List</button>'
      +'</div>'
    );
  }
}

function shareTasksWhatsApp() {
  const today = new Date(); today.setHours(0,0,0,0);
  let tasks = [...(S.tasks||[])];

  // Apply same filters as the current view
  if(taskCycleFilter==='livestock') tasks = tasks.filter(t=>t.taskType==='livestock');
  else if(String(taskCycleFilter).startsWith('livestock:')) tasks = tasks.filter(t=>t.livestockGroupId===String(taskCycleFilter).slice(10));
  else if(taskCycleFilter!=='all') tasks = tasks.filter(t=>t.cycleId===taskCycleFilter);
  if(taskFilter==='pending')  tasks = tasks.filter(t=>t.status==='pending');
  else if(taskFilter==='done') tasks = tasks.filter(t=>t.status==='done');
  else if(taskFilter==='overdue') tasks = tasks.filter(t=>t.status==='pending'&&t.dueDate&&new Date(t.dueDate+'T00:00:00')<today);
  else if(taskFilter==='today') tasks = tasks.filter(t=>t.dueDate===localDateStr(today));

  tasks.sort((a,b)=>{
    const byDate=(a.dueDate||'9999').localeCompare(b.dueDate||'9999');
    if(byDate) return byDate;
    if(a.status==='done'&&b.status!=='done') return 1;
    if(b.status==='done'&&a.status!=='done') return -1;
    return 0;
  });

  if(!tasks.length){ toast('⚠️ No tasks to share'); return; }

  const filterLabel = {all:'All',pending:'Pending',done:'Done',overdue:'Overdue',today:'Due Today'}[taskFilter]||'';
  const cycleLabel  = taskCycleFilter==='all'?'':taskCycleFilter==='livestock'?'All livestock groups':String(taskCycleFilter).startsWith('livestock:')?(S.livestock?.groups||[]).find(g=>g.id===String(taskCycleFilter).slice(10))?.name||'Livestock':S.cycles.find(c=>c.id===taskCycleFilter)?.crop||'';
  const dateStr     = new Date().toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'});

  let msg = `\u2705 *Farm Task List \u2014 ${filterLabel}*\n`;
  if(cycleLabel) msg += `\uD83C\uDF31 Cycle: ${cycleLabel}\n`;
  msg += `\uD83D\uDCC5 ${dateStr}\n`;
  msg += `\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\n`;

  let previousDay='';
  tasks.forEach(t=>{
      const day=t.dueDate||'No date';
      if(day!==previousDay){
        const dateLabel=day==='No date'?'No date':new Date(day+'T00:00:00').toLocaleDateString('en-GB',{weekday:'short',day:'2-digit',month:'short',year:'numeric'});
        msg+=`\n*${dateLabel}*\n`;
        previousDay=day;
      }
      const statusIcon = t.status==='done'?'\u2705':t.status==='skipped'?'\u23ED\uFE0F':'\u2B1C';
      const due = t.dueDate?new Date(t.dueDate+'T00:00:00'):null;
      const daysLeft = due?Math.round((due-today)/86400000):null;
      let dueTag = '';
      if(t.status==='pending'&&daysLeft!==null){
        if(daysLeft<0) dueTag = ` \u26A0\uFE0F ${Math.abs(daysLeft)}d overdue`;
        else if(daysLeft===0) dueTag = ' \uD83D\uDD34 Due today';
        else dueTag = ` (${daysLeft}d)`;
      }
      const cost = computeTaskCost(t);
      const costTag = cost>0?` \u00B7 ${afmCurrencyLabel()} ${cost.toLocaleString()}`:'';
      const fields = (t.fields||[]).join(', ');
      msg += `${statusIcon} [${t.stage||'General'}] ${t.title}${dueTag}${costTag}`;
      if(fields) msg += `\n   \uD83D\uDCCD ${fields}`;
      if(t.note) msg += `\n   \uD83D\uDCAC ${t.note}`;
      msg += '\n';
  });

  const pending = tasks.filter(t=>t.status==='pending').length;
  const done    = tasks.filter(t=>t.status==='done').length;
  const overdue = tasks.filter(t=>t.status==='pending'&&t.dueDate&&new Date(t.dueDate+'T00:00:00')<today).length;
  const totalCost = tasks.filter(t=>t.status==='done').reduce((s,t)=>s+computeTaskCost(t),0);
  msg += `\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\n`;
  msg += `\uD83D\uDCCA ${tasks.length} tasks \u00B7 \u2705 ${done} done \u00B7 \u2B1C ${pending} pending`;
  if(overdue) msg += ` \u00B7 \u26A0\uFE0F ${overdue} overdue`;
  if(totalCost) msg += `\n\uD83D\uDCB0 Done cost: ${afmCurrencyLabel()} ${totalCost.toLocaleString()}`;

  window.open('https://wa.me/?text='+encodeURIComponent(msg),'_blank');
}

function cycleTaskStatus(id) {
  const t = (S.tasks||[]).find(x=>x.id===id); if(!t) return;
  const order = ['pending','done','skipped'];
  const cur = order.indexOf(t.status);
  t.status = order[(cur+1)%order.length];
  // If marking done and has cost, offer to push to ledger
  if(t.status==='done'&&computeTaskCost(t)>0) {
    save(); renderTasksPage();
    toast(`✅ Task done — tap Edit to log cost to ledger`);
  } else {
    save(); renderTasksPage();
    toast(t.status==='done'?'✅ Task done':'↩️ '+TASK_STATUS_LABEL[t.status]);
  }
  renderDash();
}

function deleteTask(id) {
  if(!confirm('Delete this task?')) return;
  S.tasks=(S.tasks||[]).filter(x=>x.id!==id); save(); renderTasksPage(); renderDash(); toast('Task deleted');
}

let _editTaskId=null;
function openTaskModal(id) {
  _editTaskId=id||null;
  const t=id?(S.tasks||[]).find(x=>x.id===id):null;
  const isLivestockTask=!!t?.livestockGroupId;
  const cycleOpts=S.cycles.map(c=>`<option value="${c.id}" ${t?.cycleId===c.id?'selected':''}>${esc(c.emoji)} ${esc(c.crop)} — ${esc((c.fields||[]).join('+'))}</option>`).join('');
  const catOpts=Object.keys(TASK_CAT_BADGE).map(c=>`<option ${(t?.cat||'Labor')===c?'selected':''}>${c}</option>`).join('');
  const taskFieldIds=new Set(afmFieldIdsFor(t||{}));
  const fieldChecks=S.fields.map(f=>`<label style="display:flex;align-items:center;gap:8px;padding:4px 0;cursor:pointer"><input type="checkbox" class="tk-fchk" value="${esc(f.id)}" ${taskFieldIds.has(String(f.id))?'checked':''} style="width:16px;height:16px;accent-color:var(--gm)"><span style="font-size:13px">${esc(f.name)} <span style="color:var(--g4);font-size:12px">${f.acres}ac</span></span></label>`).join('');
  const scopeHtml=isLivestockTask
    ? `🐄 ${esc(t.livestockGroupName||'Livestock group')}${t.livestockAnimalName?' · '+esc(t.livestockAnimalName):''}`
    : `<select class="fsel" id="tk-cycle"><option value="">None</option>${cycleOpts}</select>`;
  const fieldHtml=isLivestockTask?'':`<div class="fg"><label class="fl">Fields</label>${fieldChecks}</div>`;
  const costHtml=isLivestockTask
    ? '<div style="background:var(--g1);border-radius:var(--rs);padding:10px 12px;margin-bottom:10px;font-size:12px;color:var(--g6)">Record actual feed, health or other livestock spending on this group’s records so it appears in its livestock profit and loss.</div>'
    : '<div style="background:var(--g1);border-radius:var(--rs);padding:10px 12px;margin-bottom:10px">'
      +'<div style="font-size:12px;font-weight:700;color:var(--g7);text-transform:uppercase;letter-spacing:.4px;margin-bottom:8px">Cost Entry</div>'
      +'<div class="frow"><div class="fg"><label class="fl">Cost Type</label><select class="fsel" id="tk-ctype" onchange="updateTaskCostPreview()">'
      +`<option value="flat" ${(t?.costType||'flat')==='flat'?'selected':''}>Flat (total)</option>`
      +`<option value="per_acre" ${t?.costType==='per_acre'?'selected':''}>Per Acre</option>`
      +`<option value="per_day" ${t?.costType==='per_day'?'selected':''}>Per Day</option>`
      +'</select></div><div class="fg"><label class="fl">Rate (Rs)</label><input class="fi" type="number" id="tk-cost" value="'+(t?.cost||'')+'" placeholder="0" oninput="updateTaskCostPreview()"></div></div>'
      +'<div class="fg" id="tk-days-row" style="'+(t?.costType==='per_day'?'':'display:none')+'"><label class="fl">Number of Days</label><input class="fi" type="number" id="tk-days" value="'+(t?.days||1)+'" oninput="updateTaskCostPreview()"></div>'
      +'<div id="tk-cost-preview" style="font-size:12px;color:var(--gm);font-weight:600;margin-top:4px"></div></div>';
  const bodyHTML =
    '<div class="fg"><label class="fl">Title</label><input class="fi" id="tk-title" value="'+esc(t?.title||'')+'" placeholder="e.g. Apply DAP fertilizer"></div>'
    +'<div class="frow"><div class="fg"><label class="fl">Category</label><select class="fsel" id="tk-cat">'+catOpts+'</select></div>'
    +'<div class="fg"><label class="fl">'+(isLivestockTask?'Livestock group':'Crop Cycle')+'</label>'+scopeHtml+'</div></div>'
    +'<div class="fg"><label class="fl">Stage</label><input class="fi" id="tk-stage" value="'+esc(t?.stage||'')+'" placeholder="e.g. Vegetative, Flowering"></div>'
    +fieldHtml
    +'<div class="frow"><div class="fg"><label class="fl">Assigned To</label><select class="fsel" id="tk-assign">'
    +['Both','Owner','Partner','Hired'].map(a=>`<option ${(t?.assignTo||'Both')===a?'selected':''}>${a}</option>`).join('')
    +'</select></div><div class="fg"><label class="fl">Due Date</label><input class="fi" type="date" id="tk-due" value="'+(t?.dueDate||'')+'"></div></div>'
    +costHtml
    +'<div class="fg"><label class="fl">Do</label><textarea class="fi" id="tk-action" rows="2" style="resize:vertical">'+esc(t?.action||'')+'</textarea></div>'
    +'<div class="fg"><label class="fl">Check</label><textarea class="fi" id="tk-check" rows="2" style="resize:vertical">'+esc(t?.check||'')+'</textarea></div>'
    +'<div class="fg"><label class="fl">When / trigger</label><textarea class="fi" id="tk-trigger" rows="2" style="resize:vertical">'+esc(t?.trigger||'')+'</textarea></div>'
    +'<div class="fg"><label class="fl">Avoid</label><textarea class="fi" id="tk-avoid" rows="2" style="resize:vertical">'+esc(t?.avoid||'')+'</textarea></div>'
    +'<div class="fg"><label class="fl">Small practice, real payoff</label><textarea class="fi" id="tk-small-win" rows="2" style="resize:vertical">'+esc(t?.smallWin||'')+'</textarea></div>'
    +'<div class="fg"><label class="fl">Note</label><input class="fi" id="tk-note" value="'+esc(t?.note||'')+'" placeholder="optional"></div>'
    +'<div class="frow"><div class="fg"><label class="fl">Status</label><select class="fsel" id="tk-status">'
    +Object.entries(TASK_STATUS_LABEL).map(([k,v])=>`<option value="${k}" ${(t?.status||'pending')===k?'selected':''}>${v}</option>`).join('')
    +'</select></div></div>'
    +(id&&computeTaskCost(t)>0?`<button class="btn-s" onclick="pushTaskToLedger(${jsq(id)})" style="margin-bottom:6px">📋 Push Cost to Ledger</button>`:'')
    +`<button class="btn-p mt8" onclick="saveTaskModal()">💾 ${id?'Update':'Save'} Task</button>`
    +'<button class="btn-s" onclick="closeTaskModal()">Cancel</button>';

  // Prefer dedicated #task-modal; fall back to generic-modal
  const taskModal = document.getElementById('task-modal');
  if(taskModal) {
    const titleEl = document.getElementById('task-modal-title');
    const bodyEl  = taskModal.querySelector('.mbody');
    if(titleEl) titleEl.textContent = id?'Edit Task':'New Task';
    if(bodyEl)  bodyEl.innerHTML = bodyHTML;
    taskModal.classList.remove('hidden');
  } else {
    document.getElementById('generic-modal-title').textContent = id?'Edit Task':'New Task';
    document.getElementById('generic-modal-body').innerHTML = bodyHTML;
    document.getElementById('generic-modal').classList.remove('hidden');
  }
  const ct=document.getElementById('tk-ctype');
  if(ct) ct.addEventListener('change',function(){const r=document.getElementById('tk-days-row');if(r)r.style.display=this.value==='per_day'?'':'none';});
  if(!isLivestockTask) updateTaskCostPreview();
}

function closeTaskModal() {
  const m=document.getElementById('task-modal'); if(m) m.classList.add('hidden');
  closeGenericModal();
}

function updateTaskCostPreview() {
  const ctype=document.getElementById('tk-ctype')?.value||'flat';
  const rate=parseFloat(document.getElementById('tk-cost')?.value)||0;
  const days=parseInt(document.getElementById('tk-days')?.value)||1;
  const selFields=[...document.querySelectorAll('.tk-fchk:checked')].map(x=>x.value);
  const totalAcres=selFields.reduce((s,id)=>{const f=S.fields.find(x=>String(x.id)===String(id));return s+(Number(f?.acres)||0);},0);
  let total=0;
  if(ctype==='flat') total=rate;
  else if(ctype==='per_acre') total=Math.round(rate*(totalAcres||1));
  else total=Math.round(rate*days);
  const el=document.getElementById('tk-cost-preview');
  if(el&&rate) el.textContent='Total: '+fmtRs(total)+(ctype==='per_acre'?' ('+totalAcres.toFixed(2)+'ac)':ctype==='per_day'?' ('+days+' day'+(days>1?'s':'')+')':'');
  else if(el) el.textContent='';
}

function saveTaskModal() {
  const title=document.getElementById('tk-title').value.trim();
  if(!title){toast('⚠️ Enter task title');return;}
  const fieldIds=[...document.querySelectorAll('.tk-fchk:checked')].map(x=>String(x.value));
  const fields=fieldIds.map(id=>S.fields.find(f=>String(f.id)===id)?.name).filter(Boolean);
  const existing=_editTaskId?(S.tasks||[]).find(x=>x.id===_editTaskId):null;
  const isLivestockTask=!!existing?.livestockGroupId;
  const cycleEl=document.getElementById('tk-cycle');
  const cycleId=cycleEl?.value||null;
  const task=Object.assign({},existing||{}, {
    id:_editTaskId||uid(),
    cycleId:isLivestockTask?(existing.cycleId||null):cycleId,
    crop:isLivestockTask?(existing.crop||''):(S.cycles.find(c=>c.id===cycleId)?.crop||''),
    fieldIds:isLivestockTask?(existing.fieldIds||[]):fieldIds,
    fields:isLivestockTask?(existing.fields||[]):fields,
    stage:document.getElementById('tk-stage').value.trim(),
    title,
    cat:document.getElementById('tk-cat').value,
    assignTo:document.getElementById('tk-assign').value,
    dueDate:document.getElementById('tk-due').value,
    status:document.getElementById('tk-status').value,
    cost:isLivestockTask?(Number(existing.cost)||0):(parseFloat(document.getElementById('tk-cost')?.value)||0),
    costType:isLivestockTask?(existing.costType||'flat'):(document.getElementById('tk-ctype')?.value||'flat'),
    days:isLivestockTask?(Number(existing.days)||1):(parseInt(document.getElementById('tk-days')?.value)||1),
    note:document.getElementById('tk-note').value.trim(),
    action:document.getElementById('tk-action')?.value.trim()||'',
    check:document.getElementById('tk-check')?.value.trim()||'',
    trigger:document.getElementById('tk-trigger')?.value.trim()||'',
    avoid:document.getElementById('tk-avoid')?.value.trim()||'',
    smallWin:document.getElementById('tk-small-win')?.value.trim()||'',
  });
  if(!S.tasks) S.tasks=[];
  if(_editTaskId) S.tasks=S.tasks.map(x=>x.id===_editTaskId?task:x);
  else S.tasks.push(task);
  save(); closeTaskModal(); renderTasksPage(); renderDash();
  toast(_editTaskId?'✅ Task updated':'✅ Task saved'); _editTaskId=null;
}

function pushTaskToLedger(id) {
  const t=(S.tasks||[]).find(x=>x.id===id); if(!t) return;
  if(t.livestockGroupId){toast('Record livestock spending on the linked group so it stays in livestock profit and loss.');return;}
  const computed=computeTaskCost(t);
  if(!computed){toast('⚠️ No cost to push');return;}
  const actType = t.assignTo==='Partner'?'Labor (Partner)':t.assignTo==='Owner'?'Labor (Owner)':t.cat==='Spray'?'Spray':t.cat==='Fertilizer'?'Fertilizer':t.cat==='Irrigation'?'Irrigation':t.cat==='Seed'?'Seed':t.cat==='Harvest'?'Harvest':t.cat==='Sale'?'Sale':'Expense';
  const isLP=actType==='Labor (Partner)', isLO=actType==='Labor (Owner)';
  const act={
    id:uid(), type:actType,
    fields:t.fields||[],
    crop:t.crop||'',
    amount:computed, unit:'money', isMoney:true,
    date:t.dueDate||todayStr(),
    note:t.title+(t.note?' — '+t.note:''),
    ownerPct:isLO?100:(isLP?0:50),
    partnerPct:isLO?0:(isLP?100:50),
    laborPartnerOnly:isLP,
    laborOwnerOnly:isLO,
    paidBy:isLP?'partner':'owner',
  };
  S.activities.unshift(act);
  save(); closeGenericModal(); renderLedger(); renderDash();
  toast('✅ Cost pushed to Ledger — '+fmtRs(computed));
}

// ================================================================
// CYCLE — GENERATE TASKS BUTTON
// ================================================================
function generateCycleTasks(cycleId) {
  const c=S.cycles.find(x=>x.id===cycleId); if(!c) return;
  if(!c.start){toast('⚠️ Set sowing date first');return;}
  const existing=(S.tasks||[]).filter(t=>t.cycleId===cycleId);
  if(existing.length>0&&!confirm(`This cycle already has ${existing.length} task(s). Generate fresh tasks? (existing will be removed)`)) return;
  S.tasks=(S.tasks||[]).filter(t=>t.cycleId!==cycleId);
  const newTasks=generateTasksForCycle(c);
  S.tasks=[...(S.tasks||[]),...newTasks];
  save(); renderCycles(); renderDash();
  showPage('tasks');
  toast(`✅ ${newTasks.length} tasks generated for ${c.emoji} ${c.crop}`);
}

// ================================================================
// LIVE PROFITABILITY — from actual ledger data
// ================================================================
function getCycleProfitability(cycle) {
  const fieldIds = afmFieldIdsFor(cycle);
  const totalAcres = fieldIds.reduce((s,id)=>{const f=S.fields.find(x=>String(x.id)===String(id));return s+(Number(f?.acres)||0);},0);

  let harvestMnd = 0, soldMnd = 0, ownerHeldMnd = 0, partnerHeldMnd = 0, storedMnd = 0, openMnd = 0;
  const cycleActs = [];
  const catBreakdown={Seed:0,Fertilizer:0,Spray:0,Irrigation:0,Labor:0,Machinery:0,Other:0};

  S.activities.forEach(a=>{
    if(!activityBelongsToCycle(a, cycle)) return;
    if(afmIsMoneyActivity(a)) {
      cycleActs.push(a);
      if(a.type !== 'Sale') {
        const cat = costCategoryForActivity(a);
        catBreakdown[cat] = (catBreakdown[cat]||0) + a.amount;
      }
    }
    if(a.unit==='Maund'&&a.type==='Harvest') {
      const g = grainBucket(a);
      harvestMnd += g.total; soldMnd += g.sold; ownerHeldMnd += g.ownerHeld;
      partnerHeldMnd += g.partnerHeld; storedMnd += g.stored; openMnd += g.unassigned;
    }
  });

  // Tasks are tracking tools only. All money enters the P&L through ledger activities.
  const fin = farmFinancialSummary(cycleActs);

  // Unsold grain is an asset: value it so a harvested-but-unsold cycle does not look like a loss
  const unsoldMnd = Math.max(0, harvestMnd - soldMnd);
  let valuationRate = 0, valuationSrc = 'none';
  if(Number(cycle.valuationRate) > 0) { valuationRate = Number(cycle.valuationRate); valuationSrc = 'set by you'; }
  else if(soldMnd > 0 && fin.rev > 0) { valuationRate = Math.round(fin.rev / soldMnd); valuationSrc = 'average sale rate'; }
  const unsoldValue = Math.round(unsoldMnd * valuationRate);
  const op = arrangementOwnerPct(cycle.id);
  const ownerStock = Math.round(unsoldValue * op / 100);
  const netInclStock = fin.rev + unsoldValue - fin.totalExp;

  return {
    rev: fin.rev, exp: fin.totalExp, harvestMnd: Math.round(harvestMnd*1000)/1000, totalAcres,
    ownerRev: fin.ownerRev, ownerExp: fin.ownerExp, ownerNet: fin.ownerNet,
    partnerRev: fin.partnerRev, partnerExp: fin.partnerExp, partnerNet: fin.partnerNet,
    catBreakdown,
    revenuePerAcre: totalAcres>0?Math.round(fin.rev/totalAcres):0,
    costPerAcre: totalAcres>0?Math.round(fin.totalExp/totalAcres):0,
    yieldPerAcre: totalAcres>0?Math.round(harvestMnd/totalAcres*10)/10:0,
    netPerAcre: totalAcres>0?Math.round((fin.rev-fin.totalExp)/totalAcres):0,
    soldMnd, unsoldMnd, ownerHeldMnd, partnerHeldMnd, storedMnd, openMnd,
    valuationRate, valuationSrc, unsoldValue,
    netInclStock,
    ownerNetInclStock: fin.ownerNet + ownerStock,
    partnerNetInclStock: fin.partnerNet + (unsoldValue - ownerStock),
    netPerAcreInclStock: totalAcres>0?Math.round(netInclStock/totalAcres):0,
  };
}

function getCycleSettlementPositions(cycle) {
  if(!cycle) return [];
  const rows = (S.partners || []).map(partner => ({
    partnerId:String(partner.id), partnerName:partner.name || 'Partner',
    balance:0, transactionCount:0, settledAmount:0,
  }));
  (S.activities || []).forEach(activity => {
    if(!activityBelongsToCycle(activity, cycle) || !afmIsMoneyActivity(activity)) return;
    rows.forEach(row => {
      const contribution = afmActivityBalanceContribution(activity, row.partnerId, S);
      if(Math.abs(contribution) < 0.005) return;
      const from = contribution > 0 ? 'partner' : 'owner';
      const settled = Math.min(Math.abs(contribution), afmAllocatedToActivity(activity.id, row.partnerId, from, undefined, S));
      row.balance += Math.sign(contribution) * (Math.abs(contribution) - settled);
      row.settledAmount += settled;
      row.transactionCount++;
    });
  });
  return rows.map(row => ({
    ...row,
    balance:afmRoundMoney(row.balance),
    settledAmount:afmRoundMoney(row.settledAmount),
  }));
}

// ---------- Drill-down: summary -> category -> transaction ----------
let _cplNav = [];
let _cplCur = {view:'summary', key:''};

function cplCollect(cycle) {
  const rev = [], cost = [], harvest = [];
  (S.activities||[]).forEach(a => {
    if(!activityBelongsToCycle(a, cycle)) return;
    if(afmIsMoneyActivity(a)) { if(a.type === 'Sale') rev.push(a); else cost.push(a); }
    else if(a.type === 'Harvest' && a.unit === 'Maund') harvest.push(a);
  });
  const byDate = (x, y) => (y.date||'').localeCompare(x.date||'');
  return {rev: rev.sort(byDate), cost: cost.sort(byDate), harvest: harvest.sort(byDate)};
}

function cplSides(list) {
  return list.reduce((t, a) => ({amount: t.amount + (Number(a.amount)||0), owner: t.owner + shareAmount(a,'owner'), partner: t.partner + shareAmount(a,'partner')}), {amount:0, owner:0, partner:0});
}

function cplPaidLabel(a) {
  return a.paidBy === 'owner' ? 'You paid' : a.paidBy === 'partner' ? 'Partner paid' : a.paidBy === 'split' ? 'Split' : '';
}

function cplRow(a, cid) {
  const isH = a.type === 'Harvest' && a.unit === 'Maund';
  const isRev = a.type === 'Sale';
  const amt = isH ? `${round1(a.amount)} Mnd` : `${isRev ? '+' : '-'}${fmtRs(a.amount)}`;
  const side = isH ? esc(a.allocation || 'Unassigned') : `You ${fmtRs(shareAmount(a,'owner'))} - Partner ${fmtRs(shareAmount(a,'partner'))}${cplPaidLabel(a) ? ' - ' + cplPaidLabel(a) : ''}`;
  return `<div class="cpl-row" onclick="cplGo(${jsq(cid)},'txn',${jsq(a.id)})">
    <div class="cpl-top"><span class="act-badge ${BADGE[a.type]||'be'}">${esc(a.type)}</span><span class="cpl-date">${fmtDate(a.date)}</span><span class="cpl-amt ${isH ? 'hv' : (isRev ? 'pos' : 'neg')}">${amt}</span></div>
    ${a.note ? `<div class="cpl-note">${esc(a.note)}</div>` : ''}
    <div class="cpl-sub"><span>${esc((a.fields||[]).join(', '))}</span><span>${side}</span></div>
  </div>`;
}

function cplTiles(items) {
  return `<div class="cpl-tiles">${items.map(([l, v, c]) => `<div class="cpl-tile"><div class="cpl-tl">${l}</div><div class="cpl-tv" style="${c ? 'color:' + c : ''}">${v}</div></div>`).join('')}</div>`;
}

function cplGo(cid, view, key) {
  _cplNav.push({..._cplCur});
  _cplCur = {view, key: key || ''};
  cplRender(cid);
}
function cplBack(cid) {
  _cplCur = _cplNav.pop() || {view:'summary', key:''};
  cplRender(cid);
}
function cplEdit(cid, aid) {
  const a = (S.activities||[]).find(x => x.id === aid);
  if(!a) return;
  if(a.source === 'harvestSac' || a.source === 'cottonPicking') { openHarvestLedgerEntry(aid); return; }
  if(a.source === 'khata') { const en = (S.khataEntries||[]).find(x => x.id === a.sourceId); if(en) { closeGenericModal(); khOpenPartyPage(en.partyId); } return; }
  window._cplReturn = cid;
  editAct(aid);
}
function cplSetRate(cid, v) {
  const c = S.cycles.find(x => x.id === cid); if(!c) return;
  c.valuationRate = parseFloat(v) || 0;
  save(); cplRender(cid); renderLedgerDerivedViewsIfActive();
}

function renderCycleProfitability(cycleId) {
  _cplNav = [];
  _cplCur = {view:'summary', key:''};
  cplRender(cycleId);
}

function cplRender(cycleId) {
  const c = S.cycles.find(x => x.id === cycleId); if(!c) return;
  const p = getCycleProfitability(c);
  const data = cplCollect(c);
  const v = _cplCur.view, key = _cplCur.key;
  const back = _cplNav.length ? `<button class="cpl-back" onclick="cplBack(${jsq(cycleId)})">← Back</button>` : '';
  const crumb = (t) => `<div class="cpl-crumb">${back}<span>${esc(t)}</span></div>`;
  const body = document.getElementById('generic-modal-body');
  const title = document.getElementById('generic-modal-title');
  title.textContent = `📊 ${c.emoji} ${c.crop} - Live P&L`;
  const settlementRows = getCycleSettlementPositions(c);
  const settlementReport = `<div class="cpl-partner">
    <div style="font-size:12px;font-weight:700;color:#856404;margin-bottom:8px">💳 Net payable / receivable for this cycle <span class="cpl-link">PKR only</span></div>
    ${settlementRows.length ? settlementRows.map(row => {
      const status = Math.abs(row.balance) < 0.01 ? 'Settled'
        : row.balance > 0 ? `Net receivable · ${esc(row.partnerName)} owes You ${fmtRs(row.balance)}`
        : `Net payable · You owe ${esc(row.partnerName)} ${fmtRs(Math.abs(row.balance))}`;
      const color = Math.abs(row.balance) < 0.01 ? 'var(--gm)' : row.balance > 0 ? 'var(--bl)' : 'var(--rd)';
      return `<div style="display:flex;justify-content:space-between;gap:8px;padding:7px 0;border-top:1px solid var(--g1)"><span>${esc(row.partnerName)}<small style="display:block;color:var(--g4);font-size:11px">${row.transactionCount} linked transaction${row.transactionCount === 1 ? '' : 's'} · ${fmtRs(row.settledAmount)} settled</small></span><b style="color:${color};text-align:right">${status}</b></div>`;
    }).join('') : '<div style="font-size:12px;color:var(--g4)">No partner money transactions are linked to this cycle.</div>'}
    <div class="cpl-hint">Calculated from this cycle’s money transactions after their recorded settlement allocations. Grain remains a separate kg balance; farm-wide corrections or unallocated settlements are not assigned to a crop cycle.</div>
  </div>`;
  let html = '';

  if(v === 'cat') {
    const rows = data.cost.filter(a => costCategoryForActivity(a) === key);
    const t = cplSides(rows);
    const groups = {};
    rows.forEach(a => { (groups[a.type] = groups[a.type] || []).push(a); });
    html = crumb(`${key} - ${rows.length} transactions`) + cplTiles([['Total', fmtRs(t.amount), 'var(--rd)'], ['% of cost', (p.exp ? Math.round(t.amount / p.exp * 100) : 0) + '%'], ['You', fmtRs(t.owner)], ['Partner', fmtRs(t.partner)]]) +
      Object.entries(groups).sort((x, y) => cplSides(y[1]).amount - cplSides(x[1]).amount).map(([type, list]) => {
        const g = cplSides(list);
        return `<div class="cpl-group"><span>${esc(type)} (${list.length})</span><span>${fmtRs(g.amount)}</span></div>${list.map(a => cplRow(a, cycleId)).join('')}`;
      }).join('') || '<div class="cpl-empty">No transactions in this category.</div>';
  } else if(v === 'cost') {
    const cats = Object.entries(p.catBreakdown).filter(([, x]) => x > 0).sort((x, y) => y[1] - x[1]);
    html = crumb('Total cost by category') + cplTiles([['Total cost', fmtRs(p.exp), 'var(--rd)'], ['You', fmtRs(p.ownerExp)], ['Partner', fmtRs(p.partnerExp)]]) +
      (cats.map(([cat, amt]) => {
        const rows = data.cost.filter(a => costCategoryForActivity(a) === cat);
        const t = cplSides(rows);
        return `<div class="cpl-row" onclick="cplGo(${jsq(cycleId)},'cat',${jsq(cat)})"><div class="cpl-top"><span style="font-weight:700">${cat}</span><span class="cpl-date">${rows.length} entries</span><span class="cpl-amt neg">${fmtRs(amt)}</span></div><div class="cpl-sub"><span>${p.exp ? Math.round(amt / p.exp * 100) : 0}% of cost</span><span>You ${fmtRs(t.owner)} - Partner ${fmtRs(t.partner)}</span></div></div>`;
      }).join('') || '<div class="cpl-empty">No costs linked to this cycle.</div>');
  } else if(v === 'rev') {
    const t = cplSides(data.rev);
    html = crumb(`Revenue - ${data.rev.length} sales`) + cplTiles([['Revenue', fmtRs(t.amount), 'var(--gd)'], ['You', fmtRs(t.owner)], ['Partner', fmtRs(t.partner)]]) +
      (data.rev.map(a => cplRow(a, cycleId)).join('') || '<div class="cpl-empty">No sales linked to this cycle yet.</div>');
  } else if(v === 'all') {
    const all = [...data.rev, ...data.cost].sort((x, y) => (y.date||'').localeCompare(x.date||''));
    html = crumb(`All transactions - ${all.length}`) +
      cplTiles([['Revenue', fmtRs(p.rev), 'var(--gd)'], ['Cost', fmtRs(p.exp), 'var(--rd)'], ['Net', fmtRs(p.rev - p.exp), p.rev - p.exp >= 0 ? 'var(--gm)' : 'var(--rd)'], ['You net', fmtRs(p.ownerNet)], ['Partner net', fmtRs(p.partnerNet)]]) +
      (all.map(a => cplRow(a, cycleId)).join('') || '<div class="cpl-empty">No transactions.</div>');
  } else if(v === 'harvest') {
    html = crumb(`Harvest - ${data.harvest.length} entries`) +
      cplTiles([['Harvested', round1(p.harvestMnd) + ' Mnd', 'var(--bl)'], ['Sold', round1(p.soldMnd) + ' Mnd'], ['Unsold', round1(p.unsoldMnd) + ' Mnd'], ['You hold', round1(p.ownerHeldMnd) + ' Mnd'], ['Partner holds', round1(p.partnerHeldMnd) + ' Mnd'], ['Stored / open', round1(p.storedMnd) + ' / ' + round1(p.openMnd)]]) +
      `<div class="cpl-rate"><label>Value unsold grain at ${esc(afmCurrencyLabel())}/Mnd</label><input class="fi" type="number" value="${Number(c.valuationRate) || ''}" placeholder="${p.valuationRate || '0'}" onchange="cplSetRate(${jsq(cycleId)}, this.value)"><div class="cpl-hint">${p.valuationRate ? `${round1(p.unsoldMnd)} Mnd x ${fmtRs(p.valuationRate)} = ${fmtRs(p.unsoldValue)} (${p.valuationSrc})` : 'Enter a rate to value unsold grain in the net result.'}</div></div>` +
      (data.harvest.map(a => cplRow(a, cycleId)).join('') || '<div class="cpl-empty">No harvest entries linked to this cycle.</div>');
  } else if(v === 'txn') {
    const a = (S.activities || []).find(x => x.id === key);
    if(!a) { _cplCur = {view:'summary', key:''}; _cplNav = []; return cplRender(cycleId); }
    const isH = a.type === 'Harvest' && a.unit === 'Maund';
    const line = (l, val) => `<div class="cpl-kv"><span>${l}</span><b>${val}</b></div>`;
    const op = pctVal(a.ownerPct, 50), pp = pctVal(a.partnerPct, 100 - op);
    const lab = a.laborOwnerOnly ? 'Owner-only labour' : a.laborPartnerOnly ? 'Partner-only labour' : `${op}% you / ${pp}% partner`;
    const managed = REGISTER_MANAGED_SOURCES.includes(a.source);
    html = crumb(`${a.type} - ${fmtDate(a.date)}`) +
      `<div class="cpl-detail">` +
      line('Type', esc(a.type)) + line('Date', fmtDate(a.date)) +
      (isH ? line('Quantity', `${round1(a.amount)} Mnd (${Math.round(a.amount * AFM_KG_PER_MAUND * 10) / 10} kg)`) + line('Where it is', esc(a.allocation || 'Unassigned')) + line('Sold', round1(a.soldQty || 0) + ' Mnd')
           : line('Amount', fmtRs(a.amount)) + line('Category', a.type === 'Sale' ? 'Revenue' : costCategoryForActivity(a)) + line('Your share', fmtRs(shareAmount(a, 'owner'))) + line('Partner share', fmtRs(shareAmount(a, 'partner'))) + (cplPaidLabel(a) ? line(a.type === 'Sale' ? 'Received by' : 'Paid by', cplPaidLabel(a)) : '')) +
      line('Split', lab) + line('Fields', esc((a.fields || []).join(', ') || '-')) + line('Crop', esc(a.crop || '-')) +
      (a.inventoryUse ? line('Stock used', `${esc(afmStockUseLabel(a.inventoryUse))} of ${esc(a.inventoryUse.name || 'item')} @ ${fmtRs(a.inventoryUse.unitCost || 0)}`) : '') +
      (a.note ? line('Note', esc(a.note)) : '') +
      (a.source ? line('Created from', esc(a.source === 'harvestSac' ? 'Sac register' : a.source === 'cottonPicking' ? 'Cotton picking' : a.source === 'cottonPickerPayment' ? 'Cotton picker payment' : a.source === 'tubewellLog' ? 'Tubewell log' : a.source === 'khata' ? 'Khata' : a.source)) : '') +
      (attachmentList(a).length ? line('Photos', attachmentList(a).length + ' attached') : '') +
      `</div><button class="btn-p" onclick="cplEdit(${jsq(cycleId)},${jsq(a.id)})">${a.source === 'khata' ? 'Open in Khata' : (managed && a.source !== 'cottonPickerPayment' ? 'Open in Harvest Register' : 'Edit this entry')}</button>`;
  } else {
    const cats = Object.entries(p.catBreakdown).filter(([, x]) => x > 0).sort((x, y) => y[1] - x[1]);
    const maxCat = cats.reduce((m, [, x]) => Math.max(m, x), 1);
    const tasks = (S.tasks || []).filter(t => t.cycleId === cycleId);
    const tasksDone = tasks.filter(t => t.status === 'done').length;
    const tile = (cls, label, val, sub, target, col) => `<div class="cpl-card ${cls}" onclick="cplGo(${jsq(cycleId)},${jsq(target)})"><div class="cpl-tl">${label}</div><div class="cpl-big" style="color:${col}">${val}</div><div class="cpl-tl">${sub}</div></div>`;
    const stockBlock = p.harvestMnd > 0 ? `<div class="cpl-stock" onclick="cplGo(${jsq(cycleId)},'harvest')">
        <div style="display:flex;justify-content:space-between"><b>🌾 Grain and valuation</b><span class="cpl-link">Details ›</span></div>
        <div class="cpl-hint">Harvested ${round1(p.harvestMnd)} Mnd - Sold ${round1(p.soldMnd)} - Unsold ${round1(p.unsoldMnd)}</div>
        ${p.unsoldValue ? `<div class="cpl-hint">Unsold stock ~ ${fmtRs(p.unsoldValue)} at ${fmtRs(p.valuationRate)}/Mnd (${p.valuationSrc})</div><div style="font-size:13px;margin-top:4px">Net incl. unsold stock: <b style="color:${p.netInclStock >= 0 ? 'var(--gm)' : 'var(--rd)'}">${fmtRs(p.netInclStock)}</b> (${fmtRs(p.netPerAcreInclStock)}/ac)</div>` : (p.unsoldMnd > 0 ? '<div class="cpl-hint" style="color:#856404">Unsold grain is not valued yet. Tap to set a rate.</div>' : '')}
      </div>` : '';
    html = `<div style="font-size:12px;color:var(--g4);margin-bottom:10px">${esc(c.fields.join(' · '))} · ${p.totalAcres.toFixed(2)} acres · Share you ${arrangementOwnerPct(c.id)}% / partner ${100 - arrangementOwnerPct(c.id)}% · Tap any figure to drill down</div>
      <div class="cpl-grid">
        ${tile('cpl-g', 'Revenue', fmtRs(p.rev), fmtRs(p.revenuePerAcre) + '/ac', 'rev', 'var(--gd)')}
        ${tile('cpl-r', 'Total Cost', fmtRs(p.exp), fmtRs(p.costPerAcre) + '/ac', 'cost', 'var(--rd)')}
        ${tile(p.netPerAcre >= 0 ? 'cpl-g' : 'cpl-r', 'Net Profit/Acre', fmtRs(p.netPerAcre), 'cash basis', 'all', p.netPerAcre >= 0 ? 'var(--gm)' : 'var(--rd)')}
        ${tile('cpl-b', 'Harvest', p.harvestMnd + ' Mnd', p.yieldPerAcre + ' Mnd/ac', 'harvest', 'var(--bl)')}
      </div>
      ${stockBlock}
      <div class="cpl-partner" onclick="cplGo(${jsq(cycleId)},'all')">
        <div style="font-size:12px;font-weight:700;color:#856404;margin-bottom:8px">🤝 Profit share (P&amp;L) <span class="cpl-link">Transactions ›</span></div>
        <div class="cpl-grid" style="margin:0">
          <div class="cpl-mini"><div class="cpl-tl">Owner Net</div><b style="color:${p.ownerNet >= 0 ? 'var(--gm)' : 'var(--rd)'}">${fmtRs(p.ownerNet)}</b>${p.unsoldValue ? `<div class="cpl-tl">${fmtRs(p.ownerNetInclStock)} incl. stock</div>` : ''}</div>
          <div class="cpl-mini"><div class="cpl-tl">Partner Net</div><b style="color:${p.partnerNet >= 0 ? 'var(--gm)' : 'var(--rd)'}">${fmtRs(p.partnerNet)}</b>${p.unsoldValue ? `<div class="cpl-tl">${fmtRs(p.partnerNetInclStock)} incl. stock</div>` : ''}</div>
        </div>
      </div>
      ${settlementReport}
      ${cats.length ? `<div style="margin:12px 0"><div class="cpl-h">Cost Breakdown <span class="cpl-link" onclick="cplGo(${jsq(cycleId)},'cost')">By category ›</span></div>
        ${cats.map(([cat, amt]) => `<div class="cpl-bar" onclick="cplGo(${jsq(cycleId)},'cat',${jsq(cat)})"><div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:2px"><span>${cat} ›</span><span style="font-weight:600">${fmtRs(amt)}</span></div><div style="height:6px;background:var(--g2);border-radius:3px;overflow:hidden"><div style="height:100%;background:var(--gl);width:${Math.round(amt / maxCat * 100)}%;border-radius:3px"></div></div></div>`).join('')}</div>` : ''}
      ${tasks.length ? `<div style="background:var(--g1);border-radius:8px;padding:10px 12px;margin-bottom:10px"><div style="display:flex;justify-content:space-between;align-items:center;font-size:12px"><span style="font-weight:600">Tasks: ${tasksDone}/${tasks.length} done</span><span style="color:var(--gl);cursor:pointer;font-weight:600" onclick="closeGenericModal();showPage('tasks')">View all →</span></div><div style="height:5px;background:var(--g2);border-radius:3px;overflow:hidden;margin-top:6px"><div style="height:100%;background:var(--gl);width:${Math.round(tasksDone / tasks.length * 100)}%;border-radius:3px"></div></div></div>` : ''}
      ${p.rev === 0 && p.exp === 0 && !p.harvestMnd ? `<div style="background:var(--al);border-radius:8px;padding:10px;font-size:12px;color:#856404;text-align:center">⚠️ No ledger entries linked to this cycle yet.<br>Use the + button and select this crop cycle to see live P&L.</div>` : ''}`;
  }
  body.innerHTML = html + `<button class="btn-s" onclick="closeGenericModal()">Close</button>`;
  body.scrollTop = 0;
  document.getElementById('generic-modal').classList.remove('hidden');
}

// ================================================================
// ANALYTICS — enhanced with per-cycle profitability
// ================================================================

function renderAnalyticsEnhanced() {
  if(typeof pcoRenderPartnerNetReport === 'function') pcoRenderPartnerNetReport();
  const anEl = document.getElementById('an-cycles-list');
  if(!anEl) return;
  if(!S.cycles.length) { anEl.innerHTML='<div style="text-align:center;padding:20px;color:var(--g4);font-size:13px">No cycles yet.</div>'; return; }
  anEl.innerHTML = S.cycles.map(c=>{
    const p=getCycleProfitability(c);
    const roi = p.exp>0?Math.round((p.rev-p.exp)/p.exp*100):0;
    return `<div class="card-sm" style="margin-bottom:6px">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:6px">
        <div><div style="font-size:13px;font-weight:700">${esc(c.emoji)} ${esc(c.crop)}</div><div style="font-size:12px;color:var(--g4)">${esc((c.fields||[]).join(' · '))} · ${p.totalAcres.toFixed(2)}ac</div></div>
        <div style="text-align:right"><div class="cc-status ${STATUS_CLASS[c.status]||'spl'}" style="font-size:12px;padding:2px 8px">${STATUS_LABEL[c.status]}</div></div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:5px;text-align:center">
        <div><div style="font-size:12px;font-weight:700;color:var(--gd)">${fmtRs(p.rev)}</div><div style="font-size:12px;color:var(--g4)">Revenue</div></div>
        <div><div style="font-size:12px;font-weight:700;color:var(--rd)">${fmtRs(p.exp)}</div><div style="font-size:12px;color:var(--g4)">Cost</div></div>
        <div><div style="font-size:12px;font-weight:700;color:${roi>=0?'var(--gm)':'var(--rd)'}">${roi}%</div><div style="font-size:12px;color:var(--g4)">ROI</div></div>
        <div><div style="font-size:12px;font-weight:700;color:var(--bl)">${p.yieldPerAcre} Mnd</div><div style="font-size:12px;color:var(--g4)">/Acre</div></div>
      </div>
      <button onclick="renderCycleProfitability(${jsq(c.id)})" style="width:100%;margin-top:8px;padding:7px;background:var(--gp);color:var(--gm);border:1.5px solid var(--gl);border-radius:7px;font-size:12px;font-weight:700;cursor:pointer;font-family:var(--fn)">📊 Full P&L →</button>
    </div>`;
  }).join('');
}

// ================================================================
// PER-FIELD P&L — full breakdown across all activities per field
// ================================================================
// Per-field money for the Field P&L. Every money entry lands somewhere: on its fields (split by acres, to the paisa), or in
// `unallocated` when it covers the whole farm or names no field that exists. That keeps the table equal to the ledger.
function afmFieldPLData(state) {
  state = state || S;
  const fields = state.fields || [];
  const byField = new Map(fields.map(f => [String(f.id), {rev: 0, exp: 0}]));
  const unallocated = {rev: 0, exp: 0, count: 0};
  (state.activities || []).forEach(a => {
    if(!afmIsMoneyActivity(a)) return;
    const amount = Number(a.amount) || 0, side = a.type === 'Sale' ? 'rev' : 'exp';
    const ids = afmFieldIdsFor(a, state).filter(id => byField.has(id));
    if(!ids.length) { unallocated[side] += amount; unallocated.count++; return; }
    const weights = ids.map(id => Number(fields.find(f => String(f.id) === id)?.acres) || 0);
    const parts = afmSplitMoney(amount, weights.some(w => w > 0) ? weights : ids.map(() => 1));
    ids.forEach((id, i) => { byField.get(id)[side] += parts[i]; });
  });
  byField.forEach(v => { v.rev = afmRoundMoney(v.rev); v.exp = afmRoundMoney(v.exp); });
  unallocated.rev = afmRoundMoney(unallocated.rev); unallocated.exp = afmRoundMoney(unallocated.exp);
  return {byField, unallocated};
}

function renderFieldPL() {
  const el = document.getElementById('an-field-pl');
  if(!el) return;
  if(!(S.fields||[]).length) { el.innerHTML='<div style="font-size:12px;color:var(--g4);padding:8px 0">No fields configured.</div>'; return; }

  const plData = afmFieldPLData(S);
  const rows = S.fields.map(f => {
    const { rev, exp } = plData.byField.get(String(f.id)) || {rev: 0, exp: 0};
    // Yield from harvest logs linked to this field
    const hLogs = (S.harvestLogs||[]).filter(l => afmFieldIdsFor(l).includes(String(f.id)));
    const yieldKg = hLogs.reduce((s,l) => s + harvestTotalKg(l), 0);
    const yieldMnd = Math.round(yieldKg/AFM_KG_PER_MAUND*10)/10;
    const net = rev - exp;
    const acres = f.acres || 0;
    const kanalCount = acres * 8; // 1 acre = 8 kanal
    const netPerKanal = kanalCount>0 ? Math.round(net/kanalCount) : 0;
    const netPerAcre  = acres>0 ? Math.round(net/acres) : 0;
    return { f, rev, exp, net, acres, yieldMnd, netPerAcre, netPerKanal };
  }).sort((a,b) => b.net - a.net);

  const un = plData.unallocated;
  const totalRev = rows.reduce((s,r)=>s+r.rev,0) + un.rev;
  const totalExp = rows.reduce((s,r)=>s+r.exp,0) + un.exp;
  const totalNet = totalRev - totalExp;

  el.innerHTML = `
    <div style="overflow-x:auto;margin-bottom:4px">
      <table style="width:100%;border-collapse:collapse;font-size:12px">
        <thead>
          <tr style="background:var(--g1)">
            <th style="text-align:left;padding:6px 8px;font-size:12px;color:var(--g4)">Field</th>
            <th style="text-align:right;padding:6px 4px;font-size:12px;color:var(--g4)">Acres</th>
            <th style="text-align:right;padding:6px 4px;font-size:12px;color:var(--g4)">Revenue</th>
            <th style="text-align:right;padding:6px 4px;font-size:12px;color:var(--g4)">Cost</th>
            <th style="text-align:right;padding:6px 4px;font-size:12px;color:var(--g4)">Net</th>
            <th style="text-align:right;padding:6px 4px;font-size:12px;color:var(--g4)">${esc(afmCurrencyLabel())}/Kanal</th>
            <th style="text-align:right;padding:6px 8px;font-size:12px;color:var(--g4)">Yield</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map((r,i) => `
            <tr style="border-bottom:1px solid var(--g1);background:${i%2===0?'transparent':'var(--g0,#fafafa)'}">
              <td style="padding:7px 8px;font-weight:700;color:var(--g7)">${esc(r.f.name)}<div style="font-size:12px;color:var(--g4);font-weight:400">${esc(afmFieldSoilLabel(r.f.soil))}${r.f.saline?' · Salinity recorded':''}</div></td>
              <td style="padding:7px 4px;text-align:right;color:var(--g4)">${r.acres}</td>
              <td style="padding:7px 4px;text-align:right;color:var(--gd);font-weight:600">${fmtRs(Math.round(r.rev))}</td>
              <td style="padding:7px 4px;text-align:right;color:var(--rd)">${fmtRs(Math.round(r.exp))}</td>
              <td style="padding:7px 4px;text-align:right;font-weight:700;color:${r.net>=0?'var(--gm)':'var(--rd)'}">${fmtRs(Math.round(r.net))}</td>
              <td style="padding:7px 4px;text-align:right;color:${r.netPerKanal>=0?'var(--gm)':'var(--rd)'}">${fmtRs(r.netPerKanal)}</td>
              <td style="padding:7px 8px;text-align:right;color:var(--bl)">${r.yieldMnd?r.yieldMnd+' Mnd':'—'}</td>
            </tr>`).join('')}
          ${un.count ? `
            <tr style="border-bottom:1px solid var(--g1)">
              <td style="padding:7px 8px;font-weight:700;color:var(--g7)">Farm-wide &amp; unlinked<div style="font-size:12px;color:var(--g4);font-weight:400">${un.count} entr${un.count === 1 ? 'y' : 'ies'} not tied to one field</div></td>
              <td style="padding:7px 4px;text-align:right;color:var(--g4)">—</td>
              <td style="padding:7px 4px;text-align:right;color:var(--gd);font-weight:600">${fmtRs(Math.round(un.rev))}</td>
              <td style="padding:7px 4px;text-align:right;color:var(--rd)">${fmtRs(Math.round(un.exp))}</td>
              <td style="padding:7px 4px;text-align:right;font-weight:700;color:${un.rev-un.exp>=0?'var(--gm)':'var(--rd)'}">${fmtRs(Math.round(un.rev-un.exp))}</td>
              <td colspan="2"></td>
            </tr>` : ''}
        </tbody>
        <tfoot>
          <tr style="background:var(--g1);font-weight:700;font-size:12px">
            <td style="padding:7px 8px;color:var(--g7)">TOTAL</td>
            <td style="padding:7px 4px;text-align:right;color:var(--g4)">${rows.reduce((s,r)=>s+r.acres,0).toFixed(1)}</td>
            <td style="padding:7px 4px;text-align:right;color:var(--gd)">${fmtRs(Math.round(totalRev))}</td>
            <td style="padding:7px 4px;text-align:right;color:var(--rd)">${fmtRs(Math.round(totalExp))}</td>
            <td style="padding:7px 4px;text-align:right;color:${totalNet>=0?'var(--gm)':'var(--rd)'}">${fmtRs(Math.round(totalNet))}</td>
            <td colspan="2"></td>
          </tr>
        </tfoot>
      </table>
    </div>
    <div style="font-size:12px;color:var(--g4);margin-top:4px;line-height:1.6">
      Costs prorated by acre share when an activity covers multiple fields.
      Farm-wide overhead and entries without a field are on their own line, so the total matches the ledger.
      Yield from Harvest Register logs linked to each field.
    </div>`;
}

// ================================================================
// SEASON-OVER-SEASON YIELD COMPARISON
// ================================================================
function renderSeasonYieldComparison() {
  const el = document.getElementById('an-season-compare');
  if(!el) return;
  if(!(S.cycles||[]).length) { el.innerHTML='<div style="font-size:12px;color:var(--g4);padding:8px 0">No crop cycles yet. Start recording cycles to see season comparisons.</div>'; return; }

  // Build a row per cycle — each cycle is effectively one "season entry"
  const rows = S.cycles.map(c => {
    const p = getCycleProfitability(c);
    // Derive year from start date; fallback to harvest date
    const yr = (c.start || c.harvest || '').substring(0, 4) || '—';
    const month = (c.start || '').substring(5, 7);
    // Determine Kharif/Rabi from sowing month
    const seasonTag = month >= '04' && month <= '10' ? 'Kharif' : (month ? 'Rabi' : '');
    const seasonLabel = seasonTag ? `${seasonTag} ${yr}` : yr;

    // Actual yield from harvestLogs linked to this cycle's fields (filter by cycle date range)
    const cycleFieldIds = afmFieldIdsFor(c);
    const startDate = c.start || '1900-01-01';
    const endDate   = c.harvest || todayStr();
    const hLogs = (S.harvestLogs||[]).filter(l =>
      afmFieldIdsFor(l).some(id => cycleFieldIds.includes(id)) &&
      l.date >= startDate && l.date <= endDate
    );
    const actualYieldMnd = Math.round(hLogs.reduce((s,l) => s + harvestTotalKg(l)/AFM_KG_PER_MAUND, 0)*10)/10;
    const targetYield    = parseFloat(c.targetYield) || 0;
    const yieldVsTarget  = targetYield > 0 && actualYieldMnd > 0
      ? Math.round((actualYieldMnd - targetYield) / targetYield * 100) : null;

    return { c, yr, seasonLabel, p, actualYieldMnd, targetYield, yieldVsTarget };
  }).sort((a,b) => (b.yr + b.c.crop).localeCompare(a.yr + a.c.crop));

  if(!rows.length) { el.innerHTML='<div style="font-size:12px;color:var(--g4)">No data yet.</div>'; return; }

  el.innerHTML = `
    <div style="overflow-x:auto">
      <table style="width:100%;border-collapse:collapse;font-size:12px">
        <thead>
          <tr style="background:var(--g1)">
            <th style="text-align:left;padding:6px 8px;font-size:12px;color:var(--g4)">Season</th>
            <th style="text-align:left;padding:6px 4px;font-size:12px;color:var(--g4)">Crop / Field</th>
            <th style="text-align:right;padding:6px 4px;font-size:12px;color:var(--g4)">Target</th>
            <th style="text-align:right;padding:6px 4px;font-size:12px;color:var(--g4)">Actual Mnd</th>
            <th style="text-align:right;padding:6px 4px;font-size:12px;color:var(--g4)">Mnd/Ac</th>
            <th style="text-align:right;padding:6px 4px;font-size:12px;color:var(--g4)">Revenue</th>
            <th style="text-align:right;padding:6px 8px;font-size:12px;color:var(--g4)">Net</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map((r,i) => {
            const varBadge = r.yieldVsTarget !== null
              ? `<span style="font-size:12px;padding:1px 5px;border-radius:8px;margin-left:4px;background:${r.yieldVsTarget>=0?'#e8f5e9':'#ffebee'};color:${r.yieldVsTarget>=0?'#2e7d32':'#c62828'}">${r.yieldVsTarget>0?'+':''}${r.yieldVsTarget}%</span>`
              : '';
            return `<tr onclick="renderCycleProfitability(${jsq(r.c.id)})" style="border-bottom:1px solid var(--g1);background:${i%2===0?'transparent':'var(--g0,#fafafa)'};cursor:pointer">
              <td style="padding:7px 8px;color:var(--g4);font-size:12px;white-space:nowrap">${esc(r.seasonLabel)}</td>
              <td style="padding:7px 4px">
                <div style="font-weight:700;color:var(--g7)">${r.c.emoji} ${esc(r.c.crop)}</div>
                <div style="font-size:12px;color:var(--g4)">${esc((r.c.fields||[]).join(', '))}</div>
              </td>
              <td style="padding:7px 4px;text-align:right;color:var(--g4)">${r.targetYield||'—'}</td>
              <td style="padding:7px 4px;text-align:right;font-weight:600;color:var(--bl)">${r.actualYieldMnd||'—'}${varBadge}</td>
              <td style="padding:7px 4px;text-align:right;color:var(--g4)">${r.p.yieldPerAcre||'—'}</td>
              <td style="padding:7px 4px;text-align:right;color:var(--gd)">${r.p.rev>0?fmtRs(Math.round(r.p.rev)):'—'}</td>
              <td style="padding:7px 8px;text-align:right;font-weight:700;color:${r.p.rev-r.p.exp>=0?'var(--gm)':'var(--rd)'}">${r.p.rev>0||r.p.exp>0?fmtRs(Math.round(r.p.rev-r.p.exp)):'—'}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>
    <div style="font-size:12px;color:var(--g4);margin-top:6px;line-height:1.6">
      % vs Target = (Actual yield − Target) ÷ Target. Green = above target, Red = below.
      Actual yield from Harvest Register logs within cycle date range.
    </div>`;
}


// ================================================================
// CYCLE ANALYTICS PAGE
// ================================================================
function renderCycleAnalyticsPage() {
  // Populate the cycle selector dropdown
  const sel = document.getElementById('cycle-analytics-select');
  if(!sel) return;
  const prev = sel.value;
  sel.innerHTML = '<option value="">— Select a cycle —</option>'
    + S.cycles.map(c=>`<option value="${c.id}">${esc(c.emoji)} ${esc(c.crop)} · ${esc((c.fields||[]).join('+'))} · ${esc(STATUS_LABEL[c.status]||c.status)}</option>`).join('');
  if(prev) sel.value = prev;
  // If only one cycle, auto-select it
  if(S.cycles.length===1) sel.value = S.cycles[0].id;
  renderCycleAnalytics();
}

function renderCycleAnalytics() {
  const sel = document.getElementById('cycle-analytics-select');
  const cycleId = sel ? sel.value : '';
  const show = id => { const e=document.getElementById(id); if(e) e.classList.remove('hidden'); };
  const hide = id => { const e=document.getElementById(id); if(e) e.classList.add('hidden'); };

  // Hide all cards if no cycle selected
  if(!cycleId) {
    ['ca-rev-exp-card','ca-breakdown-card','ca-settlement-card','ca-field-card'].forEach(hide);
    hide('ca-drilldown');
    const kpi=document.getElementById('ca-kpi-strip');
    if(kpi) kpi.innerHTML='<div class="ca-empty">Select a cycle above to view analytics.</div>';
    return;
  }

  const cycle = S.cycles.find(c=>c.id===cycleId);
  if(!cycle) return;
  const p = getCycleProfitability(cycle);
  const roi = p.exp>0 ? Math.round((p.rev-p.exp)/p.exp*100) : 0;

  // --- KPI Strip ---
  const kpiEl = document.getElementById('ca-kpi-strip');
  if(kpiEl) kpiEl.innerHTML = [
    {label:'Revenue',    val:fmtRs(p.rev),             cls:''},
    {label:'Total Cost', val:fmtRs(p.exp),             cls:'red'},
    {label:'Net Profit', val:fmtRs(p.rev-p.exp),       cls:p.rev-p.exp>=0?'':'red'},
    {label:'ROI',        val:roi+'%',                   cls:roi>=0?'amber':'red'},
    {label:'Yield/Acre', val:p.yieldPerAcre+' Mnd',    cls:'blue'},
    {label:'Cost/Acre',  val:fmtRs(p.costPerAcre),     cls:'red'},
    {label:'Rev/Acre',   val:fmtRs(p.revenuePerAcre),  cls:''},
    {label:'Harvest',    val:p.harvestMnd+' Mnd',       cls:'blue'},
  ].map(k=>`<div class="ca-kpi"><div class="ca-kpi-val ${k.cls}">${k.val}</div><div class="ca-kpi-lbl">${k.label}</div></div>`).join('');
  const drilldown = document.getElementById('ca-drilldown');
  if(drilldown) {
    drilldown.classList.remove('hidden');
    drilldown.innerHTML = `<button class="btn-p" onclick="renderCycleProfitability(${jsq(cycle.id)})">📊 View transactions &amp; full P&amp;L</button>`;
  }

  // --- Revenue vs Expenses bar chart ---
  show('ca-rev-exp-card');
  const chartEl = document.getElementById('ca-rev-exp-chart');
  if(chartEl) {
    const maxVal = Math.max(p.rev, p.exp, 1);
    const bars = [
      {label:'Revenue', val:p.rev, color:'var(--gl)'},
      {label:'Expenses',val:p.exp, color:'var(--rd)'},
      {label:'Net',     val:Math.abs(p.rev-p.exp), color:p.rev-p.exp>=0?'var(--bl)':'#880e4f'},
    ];
    chartEl.innerHTML = bars.map(b=>{
      const h = Math.max(4, Math.round(b.val/maxVal*110));
      return `<div class="bar-group"><div class="bvx">${Math.round(b.val/1000)}k</div><div class="bar" style="height:${h}px;background:${b.color}"></div><div class="blx">${b.label}</div></div>`;
    }).join('');
  }

  // --- Cost breakdown ---
  show('ca-breakdown-card');
  const bkEl = document.getElementById('ca-breakdown-list');
  if(bkEl) {
    const entries = Object.entries(p.catBreakdown).filter(([,v])=>v>0).sort((a,b)=>b[1]-a[1]);
    const maxCat  = entries.reduce((m,[,v])=>Math.max(m,v),1);
    if(entries.length) {
      bkEl.innerHTML = entries.map(([cat,amt])=>
        `<div class="ca-breakdown-row"><span style="min-width:80px">${cat}</span><div class="ca-breakdown-bar-wrap"><div class="ca-breakdown-bar" style="width:${Math.round(amt/maxCat*100)}%"></div></div><span style="font-weight:600;min-width:70px;text-align:right">${fmtRs(amt)}</span></div>`
      ).join('');
    } else {
      bkEl.innerHTML = '<div style="font-size:12px;color:var(--g4);padding:8px 0">No ledger cost entries yet.</div>';
    }
  }

  // --- Partner Settlement ---
  show('ca-settlement-card');
  const set = id => { const e=document.getElementById(id); if(e) return e; };
  const setTxt = (id, txt) => { const e=document.getElementById(id); if(e) e.textContent=txt; };
  // FIX #33: compute pLab/oLab first, then use for sharedExp
  let pLab=0, oLab=0;
  S.activities.forEach(a=>{
    if(!afmIsMoneyActivity(a)) return;
    if(!activityBelongsToCycle(a, cycle)) return;
    if(a.laborPartnerOnly) pLab+=a.amount;
    if(a.laborOwnerOnly)   oLab+=a.amount;
  });
  setTxt('ca-pr-produce',      fmtRs(p.partnerRev));
  setTxt('ca-pr-exp',         '-'+fmtRs(p.partnerExp-pLab));
  setTxt('ca-pr-labor',       pLab>0?'-'+fmtRs(pLab):'—');
  setTxt('ca-pr-owner-labor', oLab>0?'-'+fmtRs(oLab):'—');
  setTxt('ca-pr-net',         fmtRs(p.partnerNet));

  // --- Per-Field Summary ---
  show('ca-field-card');
  const fieldEl = document.getElementById('ca-field-list');
  if(fieldEl) {
    const rows = afmFieldIdsFor(cycle).map(fieldId=>{
      const f = S.fields.find(x=>String(x.id)===String(fieldId));
      if(!f) return '';
      const fn=f.name;
      const acres = Number(f.acres)||0;
      const fieldActs = S.activities.filter(a=>afmFieldIdsFor(a).includes(String(fieldId))&&activityBelongsToCycle(a, cycle));
      const actAcres = a => afmFieldIdsFor(a).reduce((total,id)=>{const x=S.fields.find(field=>String(field.id)===String(id));return total+(Number(x?.acres)||0);},0);
      // Prorate costs by this field's share of the total acres covered by each activity
      // to avoid double-counting when an activity spans multiple fields
      const rev = fieldActs.filter(a=>a.type==='Sale'&&afmIsMoneyActivity(a)).reduce((s,a)=>{
        const ids=afmFieldIdsFor(a), actTotalAcres=actAcres(a);
        const share = actTotalAcres>0 ? acres/actTotalAcres : 1/(ids.length||1);
        return s + a.amount*share;
      },0);
      const exp = fieldActs.filter(a=>afmIsMoneyActivity(a)&&a.type!=='Sale').reduce((s,a)=>{
        const ids=afmFieldIdsFor(a), actTotalAcres=actAcres(a);
        const share = actTotalAcres>0 ? acres/actTotalAcres : 1/(ids.length||1);
        return s + a.amount*share;
      },0);
      const mnd = fieldActs.filter(a=>a.type==='Harvest'&&a.unit==='Maund').reduce((s,a)=>{
        const ids=afmFieldIdsFor(a), actTotalAcres=actAcres(a);
        const share = actTotalAcres>0 ? acres/actTotalAcres : 1/(ids.length||1);
        return s + a.amount*share;
      },0);
      return `<div class="ca-field-row"><span style="font-weight:600;min-width:100px">${fn}</span><span style="color:var(--g4)">${acres}ac</span><span style="color:var(--gm)">${fmtRs(Math.round(rev))}</span><span style="color:var(--rd)">${fmtRs(Math.round(exp))}</span><span style="color:var(--bl)">${Math.round(mnd*10)/10} Mnd</span></div>`;
    }).join('');
    fieldEl.innerHTML = rows ||'<div style="font-size:12px;color:var(--g4);padding:8px 0">No per-field data yet.</div>';
    // Add column headers
    fieldEl.insertAdjacentHTML('afterbegin','<div class="ca-field-row" style="font-size:12px;color:var(--g4);font-weight:700;text-transform:uppercase;letter-spacing:.3px"><span style="min-width:100px">Field</span><span>Acres</span><span>Revenue</span><span>Cost</span><span>Yield</span></div>');
  }
}

// ================================================================
// INIT additions for tasks page
// ================================================================
// ================================================================
// ================================================================
// INVENTORY MANAGEMENT
// ================================================================
// ================================================================
let invFilter = 'all';
let _editInvId = null;

function renderInventory() {
  if(!S.inventory) S.inventory=[];
  const today = new Date(); today.setHours(0,0,0,0);

  // Summary
  const sumEl = document.getElementById('inv-summary');
  if(sumEl) {
    const total = S.inventory.length;
    const expiring = S.inventory.filter(i=>{if(!i.expiry)return false;const d=new Date(i.expiry+'T00:00:00');return Math.round((d-today)/86400000)<=30&&Math.round((d-today)/86400000)>=0;}).length;
    const expired  = S.inventory.filter(i=>{if(!i.expiry)return false;return new Date(i.expiry+'T00:00:00')<today;}).length;
    const lowStock = S.inventory.filter(i=>i.qty!==null&&i.minQty&&i.qty<=i.minQty&&i.status!=='finished').length;
    const eqServiceDue = S.inventory.filter(i=>i.category==='Equipment'&&i.eqNextService&&new Date(i.eqNextService+'T00:00:00')<=today).length;
    sumEl.innerHTML = '<div style="display:grid;grid-template-columns:repeat(5,1fr);gap:5px;margin-bottom:8px">'
      +`<div style="background:#fff;border-radius:10px;padding:8px 3px;text-align:center;border:1px solid var(--g2)"><div style="font-size:16px;font-weight:700;color:var(--gd)">${total}</div><div style="font-size:12px;color:var(--g4);text-transform:uppercase;margin-top:1px">Items</div></div>`
      +`<div style="background:#fff;border-radius:10px;padding:8px 3px;text-align:center;border:1px solid var(--g2)"><div style="font-size:16px;font-weight:700;color:var(--am)">${expiring}</div><div style="font-size:12px;color:var(--g4);text-transform:uppercase;margin-top:1px">Expiring</div></div>`
      +`<div style="background:${expired?'var(--rl)':'#fff'};border-radius:10px;padding:8px 3px;text-align:center;border:1px solid var(--g2)"><div style="font-size:16px;font-weight:700;color:var(--rd)">${expired}</div><div style="font-size:12px;color:var(--g4);text-transform:uppercase;margin-top:1px">Expired</div></div>`
      +`<div style="background:${lowStock?'var(--al)':'#fff'};border-radius:10px;padding:8px 3px;text-align:center;border:1px solid var(--g2)"><div style="font-size:16px;font-weight:700;color:#856404">${lowStock}</div><div style="font-size:12px;color:var(--g4);text-transform:uppercase;margin-top:1px">Low Stock</div></div>`
      +`<div style="background:${eqServiceDue?'var(--rl)':'#fff'};border-radius:10px;padding:8px 3px;text-align:center;border:1px solid var(--g2)"><div style="font-size:16px;font-weight:700;color:${eqServiceDue?'var(--rd)':'var(--g4)'}">${eqServiceDue}</div><div style="font-size:12px;color:var(--g4);text-transform:uppercase;margin-top:1px">Svc Due</div></div>`
      +'</div>'
      +`<div style="font-size:12px;color:var(--g4);margin:0 2px 8px">Stock on hand (consumables): <b style="color:var(--g7)">${fmtRs(Math.round(S.inventory.filter(i=>i.category!=='Equipment'&&i.status!=='finished').reduce((t,i)=>t+Math.max(0,i.qty||0)*(i.costPerUnit||0),0)))}</b> - costed to crops when used</div>`;
  }

  const purchaseReportEl=document.getElementById('inv-purchase-report');
  if(purchaseReportEl&&typeof INPUT_PURCHASES!=='undefined') purchaseReportEl.innerHTML=INPUT_PURCHASES.renderPurchaseLedger();

  // List
  const el = document.getElementById('inv-list');
  if(!el) return;
  let items = [...S.inventory];
  if(invFilter!=='all') items = items.filter(i=>i.category===invFilter);
  items.sort((a,b)=>{
    if(a.status==='finished'&&b.status!=='finished') return 1;
    if(b.status==='finished'&&a.status!=='finished') return -1;
    if(a.expiry&&b.expiry) return a.expiry.localeCompare(b.expiry);
    return a.name.localeCompare(b.name);
  });
  if(!items.length) { el.innerHTML='<div style="text-align:center;padding:40px 16px;color:var(--g4)"><div style="font-size:40px">🏪</div><div style="font-size:14px;margin-top:8px">No inventory items.<br>Tap + Add to start.</div></div>'; return; }

  el.innerHTML = items.map(item=>{
    const expDays = item.expiry ? Math.round((new Date(item.expiry+'T00:00:00')-today)/86400000) : null;
    const isExpired = expDays!==null&&expDays<0;
    const isExpiring = expDays!==null&&expDays>=0&&expDays<=30;
    const isLow = item.qty!==null&&item.minQty&&item.qty<=item.minQty&&item.status!=='finished';
    const catColor = {Pesticide:'background:#e3f2fd;color:#1565c0',Fertilizer:'background:#e8f5e9;color:#2e7d32',Seed:'background:#f3e5f5;color:#6a1b9a',Equipment:'background:#fff3e0;color:#e65100',Other:'background:var(--g1);color:var(--g7)'}[item.category]||'background:var(--g1);color:var(--g7)';
    const borderColor = isExpired?'var(--rd)':isExpiring?'var(--am)':isLow?'#856404':'var(--g2)';
    return `<div class="card" style="border-left:3px solid ${borderColor};margin-bottom:8px">
      <div style="display:flex;align-items:flex-start;justify-content:space-between;margin-bottom:8px">
        <div style="flex:1">
          <div style="font-size:15px;font-weight:700">${esc(item.name)}</div>
          <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:4px">
            <span style="font-size:12px;padding:2px 7px;border-radius:10px;${catColor}">${item.category}</span>
            ${item.status==='finished'?'<span style="font-size:12px;padding:2px 7px;border-radius:10px;background:var(--g1);color:var(--g4)">Finished</span>':''}
            ${isExpired?'<span style="font-size:12px;padding:2px 7px;border-radius:10px;background:var(--rl);color:var(--rd);font-weight:700">EXPIRED</span>':''}
            ${isExpiring&&!isExpired?`<span style="font-size:12px;padding:2px 7px;border-radius:10px;background:var(--al);color:#856404">Expires in ${expDays}d</span>`:''}
            ${isLow?'<span style="font-size:12px;padding:2px 7px;border-radius:10px;background:var(--al);color:#856404;font-weight:700">⚠ Low Stock</span>':''}
          </div>
        </div>
        <div style="text-align:right;flex-shrink:0">
          <div style="font-size:16px;font-weight:700;color:var(--gm)">${item.qty!==null?item.qty:'-'} <span style="font-size:12px;font-weight:400;color:var(--g4)">${item.unit||''}</span></div>
          <div style="font-size:12px;color:var(--g4)">Min: ${item.minQty||'-'} ${item.unit||''}</div>
        </div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;font-size:12px;color:var(--g4);margin-bottom:8px">
        <div><div style="font-weight:600;color:var(--g7)">${item.supplier||'—'}</div><div>Supplier</div></div>
        <div><div style="font-weight:600;color:var(--g7)">${item.purchaseDate?fmtDate(item.purchaseDate):'—'}</div><div>Purchased</div></div>
        <div><div style="font-weight:600;color:var(${item.expiry?(isExpired?'--rd':isExpiring?'--am':'--g7'):'--g4)'}}">${item.expiry?fmtDate(item.expiry):'—'}</div><div>Expiry</div></div>
      </div>
      ${item.costPerUnit?`<div style="font-size:12px;color:var(--g4);margin-bottom:6px">Cost: ${fmtRs(item.costPerUnit)}/${item.unit} · Total value: ${fmtRs((item.qty||0)*item.costPerUnit)}</div>`:''}
      ${item.category==='Equipment'?`<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;font-size:12px;color:var(--g4);margin-bottom:6px">
        <div><div style="font-weight:600;color:var(--g7)">${item.eqCondition||'—'}</div><div>Condition</div></div>
        <div><div style="font-weight:600;color:${item.eqNextService&&new Date(item.eqNextService+'T00:00:00')<=new Date()?'var(--rd)':'var(--g7)'}">${item.eqNextService?fmtDate(item.eqNextService):'—'}</div><div>Next Service</div></div>
        <div><div style="font-weight:600;color:var(--g7)">${item.eqOwnership||'—'}</div><div>Ownership</div></div>
      </div>`:''}
      ${item.notes?`<div style="font-size:12px;color:var(--g4);background:var(--g1);border-radius:6px;padding:5px 8px;margin-bottom:6px">${esc(item.notes)}</div>`:''}
      <div style="display:flex;gap:6px">
        <button class="edit-btn" onclick="openInventoryModal(${jsq(item.id)})">✏️ Edit</button>
        ${item.category!=='Equipment' ? `<button onclick="openRestockModal(${jsq(item.id)})" style="background:var(--bll);color:var(--bl);border:none;border-radius:6px;padding:6px 11px;font-size:12px;font-weight:600;cursor:pointer;font-family:var(--fn)">➕ Restock</button>` : ''}
        <button onclick="openInventoryHistory(${jsq(item.id)})" style="background:var(--g1);color:var(--g7);border:none;border-radius:6px;padding:6px 11px;font-size:12px;font-weight:600;cursor:pointer;font-family:var(--fn)">📜</button>
        <button onclick="adjustInventoryQty(${jsq(item.id)})" style="background:var(--gp);color:var(--gm);border:none;border-radius:6px;padding:6px 11px;font-size:12px;font-weight:600;cursor:pointer;font-family:var(--fn)">± Qty</button>
        <button class="del-btn" onclick="deleteInventoryItem(${jsq(item.id)})">🗑</button>
      </div>
    </div>`;
  }).join('');
}

function filterInventory(el, filter) {
  document.querySelectorAll('#inv-filter-tabs .fp').forEach(p=>p.classList.remove('active'));
  el.classList.add('active');
  invFilter = filter;
  renderInventory();
}

function openInventoryModal(id) {
  _editInvId = id||null;
  const item = id ? (S.inventory||[]).find(x=>x.id===id) : null;
  document.getElementById('generic-modal-title').textContent = id?'Edit Item':'Add Inventory Item';
  document.getElementById('generic-modal-body').innerHTML = `
    ${!id?`<div class="hf-owe" style="margin:0 0 8px">Use <b>Record Purchase</b> for consumable stock bought now so amount contributors and units are recorded. This form is for equipment or a starting stock balance already on hand.</div>`:''}
    <div class="fg"><label class="fl">Item Name</label><input class="fi" id="iv-name" value="${item?.name||''}" placeholder="e.g. Imidacloprid 200SL"></div>
    <div class="frow">
      <div class="fg"><label class="fl">Category</label><select class="fsel" id="iv-cat" onchange="toggleEqFields(this.value);toggleInputOpeningFields(this.value)">
        ${['Pesticide','Fertilizer','Seed','Equipment','Other'].map(c=>`<option ${(item?.category||'Pesticide')===c?'selected':''}>${c}</option>`).join('')}
      </select></div>
      <div class="fg"><label class="fl">Status</label><select class="fsel" id="iv-status">
        ${['active','finished'].map(s=>`<option value="${s}" ${(item?.status||'active')===s?'selected':''}>${s==='active'?'In Stock / Active':'Finished / Retired'}</option>`).join('')}
      </select></div>
    </div>
    ${!id?`<div class="fg" id="iv-opening-stock-wrap" style="display:${['Seed','Fertilizer','Pesticide','Other'].includes(item?.category||'Pesticide')?'':'none'}"><label style="display:flex;align-items:center;gap:7px;font-size:12px"><input type="checkbox" id="iv-opening-stock"> This is stock already on hand, not a new purchase</label><div style="font-size:12px;color:var(--g4);margin-top:3px">The value is only a starting inventory valuation; it does not create a cash expense, Khata entry or market quote.</div></div>`:''}
      <div class="frow">
        <div class="fg"><label class="fl">Quantity on hand</label><input class="fi" type="number" id="iv-qty" value="${item?.qty??''}" placeholder="e.g. 5"></div>
        <div class="fg"><label class="fl">Stock/base unit</label><input class="fi" id="iv-unit" value="${item?.unit||''}" placeholder="kg / litre / bag / piece" onchange="afmRefreshIvUnitPicker()"><div class="sub">Existing stock stays in this unit.</div></div>
    </div>
      <div class="frow"><div class="fg"><label class="fl">Purchase pack label (optional)</label><input class="fi" id="iv-pack-label" value="${esc(item?.purchaseUnitLabel||item?.packLabel||'')}" placeholder="e.g. 50 kg bag"></div><div class="fg"><label class="fl">Base units per pack</label><input class="fi" type="number" min="0" step="any" id="iv-pack-factor" value="${item?.purchaseUnitFactor??item?.packFactor??''}" placeholder="e.g. 50"><div class="sub">Example: 1 bag = 50 kg. Leave both blank if purchases use the stock unit.</div></div></div>
      <div class="fg"><label class="fl">More units for this item</label><div id="iv-units-host">${typeof UNITS!=='undefined'?UNITS.allowedPickerHtml(item?.unit||'',item?.allowedUnits):''}</div><div class="sub">Add or change units in Master Data &rarr; Units. Purchases, restocks and stock use convert to the stock unit automatically.</div></div>
    <div class="frow">
      <div class="fg"><label class="fl">Min Stock Alert</label><input class="fi" type="number" id="iv-minqty" value="${item?.minQty||''}" placeholder="e.g. 1"></div>
      <div class="fg"><label class="fl">Cost per Unit (Rs)</label><input class="fi" type="number" id="iv-cost" value="${item?.costPerUnit||''}" placeholder="e.g. 1200"></div>
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">Purchase Date</label><input class="fi" type="date" id="iv-pdate" value="${item?.purchaseDate||todayStr()}"></div>
      <div class="fg"><label class="fl">Expiry Date</label><input class="fi" type="date" id="iv-expiry" value="${item?.expiry||''}"></div>
    </div>
    <!-- Equipment-specific fields -->
    <div id="iv-eq-fields" style="display:${(item?.category||'Pesticide')==='Equipment'?'':'none'}">
      <div style="font-size:12px;font-weight:700;color:var(--g4);text-transform:uppercase;letter-spacing:.4px;padding:6px 0 4px;margin-top:4px">Asset Details</div>
      <div class="frow">
        <div class="fg"><label class="fl">Condition</label><select class="fsel" id="iv-eq-cond">
          ${['Good','Fair','Poor','Under Repair','Retired'].map(c=>`<option ${(item?.eqCondition||'Good')===c?'selected':''}>${c}</option>`).join('')}
        </select></div>
        <div class="fg"><label class="fl">Ownership</label><select class="fsel" id="iv-eq-own">
          ${['Owner','Partner','Shared','Rented/Hired'].map(c=>`<option ${(item?.eqOwnership||'Owner')===c?'selected':''}>${c}</option>`).join('')}
        </select></div>
      </div>
      <div class="frow">
        <div class="fg"><label class="fl">Next Service Date</label><input class="fi" type="date" id="iv-eq-svc" value="${item?.eqNextService||''}"></div>
        <div class="fg"><label class="fl">Depreciation (Rs/yr)</label><input class="fi" type="number" id="iv-eq-dep" value="${item?.eqDepreciation||''}" placeholder="e.g. 50000"></div>
      </div>
    </div>
    <div class="fg"><label class="fl">Who paid for this purchase</label><select class="fsel" id="iv-paidby">${[['owner','You'],['partner','Partner'],['split','Split']].map(([v,l])=>`<option value="${v}" ${(item?.paidBy||'owner')===v?'selected':''}>${l}</option>`).join('')}</select><div style="font-size:12px;color:var(--g4);margin-top:3px">Cost is charged to the crop when you use this stock in an activity, and uses this payer.</div></div>
    <div class="fg"><label class="fl">Supplier / Shop</label><input class="fi" id="iv-supplier" list="iv-supplier-dl" onfocus="khFillPartyDatalist('iv-supplier-dl')" value="${item?.supplier||''}" placeholder="e.g. local supplier or cooperative"><datalist id="iv-supplier-dl"></datalist></div>
    ${!id && typeof khPurchaseBlockHtml === 'function' ? khPurchaseBlockHtml('iv') : ''}
    <div class="fg"><label class="fl">Notes</label><input class="fi" id="iv-notes" value="${item?.notes||''}" placeholder="Application rate, storage notes..."></div>
    <button class="btn-p mt8" onclick="saveInventoryItem()">💾 ${id?'Update':'Save'} Item</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

const STOCK_CATEGORY_BY_TYPE = {Seed:'Seed', Fertilizer:'Fertilizer', Spray:'Pesticide'};
const _numOrNull = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };

function saveInventoryItem() {
  const name = document.getElementById('iv-name').value.trim();
  if(!name) { toast('⚠️ Enter item name'); return; }
  const existingItem = _editInvId ? (S.inventory || []).find(x => x.id === _editInvId) : null;
  const newQty = _numOrNull(document.getElementById('iv-qty').value);
  const category=document.getElementById('iv-cat').value;
  const isInputCategory=['Seed','Fertilizer','Pesticide'].includes(category);
  const isConsumableStock=['Seed','Fertilizer','Pesticide','Other'].includes(category);
  const purchaseUnitLabel=document.getElementById('iv-pack-label')?.value.trim()||'';
  const purchaseUnitFactor=_numOrNull(document.getElementById('iv-pack-factor')?.value);
  if((purchaseUnitLabel&&!(purchaseUnitFactor>0))||(!purchaseUnitLabel&&purchaseUnitFactor>0)) { toast('⚠️ Enter both a purchase pack label and a positive number of stock/base units per pack.'); return; }
  const openingStock=!!document.getElementById('iv-opening-stock')?.checked;
  if(!existingItem&&isInputCategory&&!openingStock) { toast('Record new seed, fertilizer or spray purchases through Record Purchase. For stock you already owned, mark it as an opening balance.'); return; }
  if(!existingItem&&category==='Other'&&newQty>0&&!openingStock) { toast('Record bought consumable stock through Record Purchase. Mark opening stock only for goods already on hand.'); return; }
  const item = {
    ...(existingItem || {}),
    id: _editInvId||uid(),
    name, category,
    status: document.getElementById('iv-status').value,
    qty: newQty,
    paidBy: document.getElementById('iv-paidby')?.value || existingItem?.paidBy || 'owner',
    moves: existingItem?.moves || [],
    unit: document.getElementById('iv-unit').value.trim(),
    purchaseUnitLabel,
    purchaseUnitFactor:purchaseUnitFactor||null,
    allowedUnits: typeof UNITS!=='undefined' ? UNITS.readAllowed('iv-units-host') : existingItem?.allowedUnits,
    minQty: _numOrNull(document.getElementById('iv-minqty').value) || null,
    costPerUnit: parseFloat(document.getElementById('iv-cost').value)||null,
    purchaseDate: document.getElementById('iv-pdate').value,
    expiry: document.getElementById('iv-expiry').value||null,
    supplier: document.getElementById('iv-supplier').value.trim(),
    notes: document.getElementById('iv-notes').value.trim(),
    // Equipment-specific
    eqCondition: document.getElementById('iv-eq-cond')?.value||null,
    eqOwnership: document.getElementById('iv-eq-own')?.value||null,
    eqNextService: document.getElementById('iv-eq-svc')?.value||null,
    eqDepreciation: parseFloat(document.getElementById('iv-eq-dep')?.value)||null,
    openingBalance:!!existingItem?.openingBalance||!existingItem&&isConsumableStock&&openingStock,
  };
  if(!S.inventory) S.inventory=[];
  if(existingItem) {
    const delta = (newQty || 0) - (existingItem.qty || 0);
    if(newQty !== null && delta !== 0) item.moves.push({id:uid(), date:todayStr(), type:'adjust', qty:delta, note:'Edited stock quantity'});
  } else if(newQty) {
    item.moves.push({id:uid(), date:item.purchaseDate || todayStr(), type:isConsumableStock&&openingStock?'opening_balance':'purchase', qty:newQty, unitCost:item.costPerUnit || 0, note:isConsumableStock&&openingStock?'Opening stock balance':'Opening stock'});
  }
  if(item.qty !== null && item.qty <= 0) item.status = 'finished';
  if(_editInvId) S.inventory = S.inventory.map(x=>x.id===_editInvId?item:x);
  else S.inventory.push(item);
  if(!existingItem && !item.openingBalance && typeof khPurchaseFromForm === 'function') {
    khPurchaseFromForm('iv', {supplier:item.supplier, date:item.purchaseDate || todayStr(), total:Math.round((item.qty||0)*(item.costPerUnit||0)*100)/100, item:item.name, qty:item.qty||'', unit:item.unit||'', rate:item.costPerUnit||'', invId:item.id});
  }
  save(); closeGenericModal(); afmRefreshInventoryViews();
  toast(_editInvId?'✅ Item updated':'✅ Item added'); _editInvId=null;
}

function openRestockModal(id) {
  const item = (S.inventory||[]).find(x=>x.id===id); if(!item) return;
  if(typeof INPUT_PURCHASES!=='undefined' && INPUT_PURCHASES.openRestock(id)) return;
  document.getElementById('generic-modal-title').textContent = `➕ Restock: ${item.name}`;
  document.getElementById('generic-modal-body').innerHTML = `
    <div style="background:var(--g1);border-radius:8px;padding:10px 12px;margin-bottom:12px;font-size:13px">In stock: <strong>${item.qty ?? 0} ${esc(item.unit||'')}</strong>${item.costPerUnit ? ` at ${fmtRs(item.costPerUnit)}/${esc(item.unit||'unit')}` : ''}</div>
    <div class="frow">
      <div class="fg"><label class="fl">Quantity bought</label><input class="fi" type="number" id="rs-qty" placeholder="e.g. 10"></div>
      <div class="fg"><label class="fl">Cost per unit (Rs)</label><input class="fi" type="number" id="rs-cost" value="${item.costPerUnit||''}" placeholder="e.g. 1200"></div>
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">Date</label><input class="fi" type="date" id="rs-date" value="${todayStr()}"></div>
      <div class="fg"><label class="fl">Paid by</label><select class="fsel" id="rs-paidby">${[['owner','You'],['partner','Partner'],['split','Split']].map(([v,l])=>`<option value="${v}" ${(item.paidBy||'owner')===v?'selected':''}>${l}</option>`).join('')}</select></div>
    </div>
    <div class="fg"><label class="fl">Supplier / Shop</label><input class="fi" id="rs-supplier" list="rs-supplier-dl" onfocus="khFillPartyDatalist('rs-supplier-dl')" value="${esc(item.supplier||'')}"><datalist id="rs-supplier-dl"></datalist></div>
    ${typeof khPurchaseBlockHtml === 'function' ? khPurchaseBlockHtml('rs') : ''}
    <div style="font-size:12px;color:var(--g4);margin-bottom:10px">The unit cost becomes a weighted average of old and new stock, so crops are charged a fair cost.</div>
    <button class="btn-p" onclick="saveRestock(${jsq(id)})">✓ Add to stock</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function saveRestock(id) {
  const item = (S.inventory||[]).find(x=>x.id===id); if(!item) return;
  const add = parseFloat(document.getElementById('rs-qty').value);
  if(!(add > 0)) { toast('⚠️ Enter the quantity bought'); return; }
  const cost = parseFloat(document.getElementById('rs-cost').value) || 0;
  const oldQty = Math.max(0, item.qty || 0);
  const oldCost = item.costPerUnit || 0;
  const newQty = oldQty + add;
  if(cost > 0) item.costPerUnit = oldCost > 0 && oldQty > 0 ? Math.round((oldQty * oldCost + add * cost) / newQty * 100) / 100 : cost;
  item.qty = Math.round(((item.qty || 0) + add) * 1000) / 1000;
  item.status = item.qty > 0 ? 'active' : item.status;
  item.purchaseDate = document.getElementById('rs-date').value || todayStr();
  item.supplier = document.getElementById('rs-supplier').value.trim() || item.supplier;
  item.paidBy = document.getElementById('rs-paidby').value || item.paidBy || 'owner';
  (item.moves = item.moves || []).push({id:uid(), date:item.purchaseDate, type:'purchase', qty:add, unitCost:cost, paidBy:item.paidBy, note:item.supplier || ''});
  if(typeof khPurchaseFromForm === 'function') khPurchaseFromForm('rs', {supplier:item.supplier, date:item.purchaseDate, total:Math.round(add*cost*100)/100, item:item.name, qty:add, unit:item.unit||'', rate:cost||'', invId:item.id});
  save(); closeGenericModal(); afmRefreshInventoryViews(); toast('✅ Stock added');
}

// ---- Stock history: edit / delete individual entries -------------------
// ---- One refresh for every screen that shows stock or purchases ------
// Inventory page (+ its purchase list), dashboard alerts, Market Prices list, Ledger and cycle views.
let _afmHistoryCtx = null;
function afmRefreshInventoryViews() {
  try { renderInventory(); } catch(e) { console.error(e); }
  try { renderDashIfActive(); } catch(e) { console.error(e); }
  try { if(typeof MARKET_INTEL !== 'undefined' && document.getElementById('market-page-body')) MARKET_INTEL.renderFullPage('market-page-body'); } catch(e) { console.error(e); }
  try { if(document.getElementById('page-ledger')?.classList.contains('active')) renderLedger(); } catch(e) { console.error(e); }
  try { renderLedgerDerivedViewsIfActive(); } catch(e) { console.error(e); }
}
// Remember which stock history an edit/delete started from, so it reopens (fresh) once that record is saved or removed.
function afmOpenFromHistory(itemId, recordId, action) {
  _afmHistoryCtx = {itemId, recordId};
  if(action === 'editPurchase') INPUT_PURCHASES.editPurchase(recordId);
  else if(action === 'deletePurchase') INPUT_PURCHASES.deletePurchase(recordId);
  else if(action === 'editAct') editAct(recordId);
  else if(action === 'deleteAct') deleteAct(recordId);
}
function afmHistoryReturnIfAny(recordId) {
  const c = _afmHistoryCtx; if(!c || String(c.recordId) !== String(recordId)) return;
  _afmHistoryCtx = null;
  if((S.inventory || []).some(x => x.id === c.itemId)) openInventoryHistory(c.itemId);
}
// Older moves saved before ids existed get one so they can be addressed safely.
function afmEnsureMoveIds() {
  (S.inventory || []).forEach(inv => { if(Array.isArray(inv.moves)) inv.moves.forEach(m => { if(m && !m.id) m.id = uid(); }); });
}
// 'purchase' = owned by an Input Purchase record, 'activity' = owned by a field activity, 'manual' = free to edit here
function afmMoveOwner(m) {
  if(m && m.inputPurchaseId && (S.inputPurchases || []).some(p => p.id === m.inputPurchaseId)) return 'purchase';
  if(m && m.type === 'use' && m.activityId && (S.activities || []).some(a => a.id === m.activityId)) return 'activity';
  return 'manual';
}
function afmMoveIsCosted(m) { return !!m && (m.type === 'purchase' || m.type === 'opening_balance') && Number(m.unitCost) > 0 && Number(m.qty) > 0; }
// Re-weigh the item's average cost when a costed entry is removed (newCost/newQty = replacement, or 0 to just remove)
function afmReweighCost(item, qtyBefore, oldQty, oldCost, newQty, newCost, qtyAfter) {
  if(!(qtyAfter > 0)) return;
  const value = (Number(qtyBefore) || 0) * (Number(item.costPerUnit) || 0) - (oldQty > 0 && oldCost > 0 ? oldQty * oldCost : 0) + (newQty > 0 && newCost > 0 ? newQty * newCost : 0);
  item.costPerUnit = Math.round(Math.max(0, value) / qtyAfter * 1e6) / 1e6;
}
function afmSettleItemStatus(item) {
  if(item.qty === null || item.qty === undefined) return;
  if(item.qty <= 0) item.status = 'finished';
  else if(item.status === 'finished') item.status = 'active';
}
function afmDeleteInventoryMove(itemId, moveId) {
  const item = (S.inventory || []).find(x => x.id === itemId); if(!item) return {ok:false, error:'Item not found.'};
  const moves = item.moves || [], idx = moves.findIndex(m => m.id === moveId);
  if(idx < 0) return {ok:false, error:'Entry not found.'};
  const m = moves[idx];
  if(afmMoveOwner(m) !== 'manual') return {ok:false, error:'This entry belongs to a purchase or field activity. Change it there so costs stay in sync.'};
  const tracked = item.qty !== null && item.qty !== undefined;
  const qtyBefore = Number(item.qty) || 0, delta = Number(m.qty) || 0;
  const qtyAfter = Math.round((qtyBefore - delta) * 1000) / 1000;
  if(tracked && qtyAfter < -1e-8) return {ok:false, error:`Only ${qtyBefore} ${item.unit || ''} is in stock now, so this entry of ${delta} ${item.unit || ''} cannot be removed. Record a stock adjustment instead.`};
  const before = cloneForAudit({...m, itemId});
  if(tracked) { if(afmMoveIsCosted(m)) afmReweighCost(item, qtyBefore, m.qty, m.unitCost, 0, 0, qtyAfter); item.qty = Math.max(0, qtyAfter); afmSettleItemStatus(item); }
  item.moves = moves.filter(x => x.id !== moveId);
  recordAuditTrail('inventoryMove', moveId, 'delete', before, null);
  return {ok:true, move:m};
}
function afmUpdateInventoryMove(itemId, moveId, patch) {
  const item = (S.inventory || []).find(x => x.id === itemId); if(!item) return {ok:false, error:'Item not found.'};
  const m = (item.moves || []).find(x => x.id === moveId); if(!m) return {ok:false, error:'Entry not found.'};
  if(afmMoveOwner(m) !== 'manual') return {ok:false, error:'This entry belongs to a purchase or field activity. Change it there so costs stay in sync.'};
  const newQty = Number(patch.qty);
  if(!isFinite(newQty) || newQty === 0) return {ok:false, error:'Enter a quantity.'};
  if((m.type === 'purchase' || m.type === 'opening_balance' || m.type === 'return') && newQty < 0) return {ok:false, error:'Quantity must be positive for this entry.'};
  if(m.type === 'use' && newQty > 0) return {ok:false, error:'Quantity must be negative (stock going out) for a use entry.'};
  const newCost = patch.unitCost === '' || patch.unitCost === null || patch.unitCost === undefined ? 0 : Number(patch.unitCost);
  if(!isFinite(newCost) || newCost < 0) return {ok:false, error:'Unit cost cannot be negative.'};
  const tracked = item.qty !== null && item.qty !== undefined;
  const qtyBefore = Number(item.qty) || 0, oldQty = Number(m.qty) || 0;
  const qtyAfter = Math.round((qtyBefore - oldQty + newQty) * 1000) / 1000;
  if(tracked && qtyAfter < -1e-8) return {ok:false, error:`That would leave stock at ${qtyAfter} ${item.unit || ''}. Reduce the change or record a stock adjustment.`};
  const before = cloneForAudit({...m, itemId});
  const costed = m.type === 'purchase' || m.type === 'opening_balance';
  if(tracked) {
    if(costed) afmReweighCost(item, qtyBefore, afmMoveIsCosted(m) ? oldQty : 0, Number(m.unitCost) || 0, newQty, newCost, qtyAfter);
    item.qty = Math.max(0, qtyAfter); afmSettleItemStatus(item);
  }
  m.qty = newQty;
  if(patch.date) m.date = String(patch.date);
  m.note = String(patch.note || '');
  if(costed) { m.unitCost = newCost; if(m.total !== undefined) m.total = Math.round(newQty * newCost * 100) / 100; }
  m.editedAt = new Date().toISOString();
  recordAuditTrail('inventoryMove', moveId, 'update', before, {...m, itemId});
  return {ok:true, move:m};
}

function openInventoryHistory(id) {
  const item = (S.inventory||[]).find(x=>x.id===id); if(!item) return;
  afmEnsureMoveIds();
  const label = {purchase:'Bought', use:'Used', return:'Returned', adjust:'Adjusted', opening_balance:'Opening stock'};
  const moves = [...(item.moves||[])].sort((a,b)=>(b.date||'').localeCompare(a.date||''));
  const btn = (txt, fn, cls) => `<button class="${cls||''}" onclick="${fn}" style="background:var(--g1);color:var(--g7);border:none;border-radius:6px;padding:5px 10px;font-size:12px;font-weight:600;cursor:pointer;font-family:var(--fn)">${txt}</button>`;
  const actions = m => {
    const owner = afmMoveOwner(m);
    if(owner === 'purchase') return btn('✏️ Edit purchase', `afmOpenFromHistory(${jsq(item.id)},${jsq(m.inputPurchaseId)},'editPurchase')`) + btn('🗑 Delete purchase', `afmOpenFromHistory(${jsq(item.id)},${jsq(m.inputPurchaseId)},'deletePurchase')`);
    if(owner === 'activity') return btn('✏️ Edit activity', `afmOpenFromHistory(${jsq(item.id)},${jsq(m.activityId)},'editAct')`) + btn('🗑 Delete activity', `afmOpenFromHistory(${jsq(item.id)},${jsq(m.activityId)},'deleteAct')`);
    return btn('✏️ Edit', `openEditInventoryMove(${jsq(item.id)},${jsq(m.id)})`) + btn('🗑 Delete', `deleteInventoryMove(${jsq(item.id)},${jsq(m.id)},'history')`);
  };
  document.getElementById('generic-modal-title').textContent = `📜 ${item.name} - stock history`;
  document.getElementById('generic-modal-body').innerHTML = `
    <div style="background:var(--g1);border-radius:8px;padding:10px 12px;margin-bottom:10px;font-size:13px">In stock: <strong>${item.qty ?? '?'} ${esc(item.unit||'')}</strong></div>
    ${moves.map(m => `<div class="cpl-row" style="cursor:default"><div class="cpl-top"><span style="font-weight:700">${label[m.type]||esc(m.type)}${m.editedAt?' <span style="font-weight:400;font-size:11px;color:var(--g4)">(edited)</span>':''}</span><span class="cpl-date">${m.date ? fmtDate(m.date) : ''}</span><span class="cpl-amt ${m.qty < 0 ? 'neg' : 'pos'}">${m.qty > 0 ? '+' : ''}${round1(m.qty)} ${esc(item.unit||'')}</span></div>
      <div class="cpl-sub"><span>${m.unitCost ? fmtRs(m.unitCost) + '/' + esc(item.unit||'unit') : ''}${m.crop ? ' - ' + esc(m.crop) : ''}${m.fields && m.fields.length ? ' - ' + esc(m.fields.join(', ')) : ''}</span><span>${esc(m.note||'')}</span></div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">${actions(m)}</div></div>`).join('') || '<div class="cpl-empty">No movements recorded yet.</div>'}
    <button class="btn-s" onclick="closeGenericModal()">Close</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function _afmAfterMoveChange(itemId, from) {
  save(); afmRefreshInventoryViews();
  if(from === 'history' && (S.inventory || []).some(x => x.id === itemId)) openInventoryHistory(itemId); else closeGenericModal();
}
function deleteInventoryMove(itemId, moveId, from) {
  const item = (S.inventory || []).find(x => x.id === itemId); const m = (item?.moves || []).find(x => x.id === moveId); if(!m) return;
  const unit = item.unit || '';
  const effect = item.qty !== null && item.qty !== undefined ? `\n\nStock will change from ${item.qty} to ${Math.round(((Number(item.qty) || 0) - (Number(m.qty) || 0)) * 1000) / 1000} ${unit}.` : '';
  const khata = m.type === 'purchase' ? '\n\nIf you recorded this purchase in a supplier Khata, correct it there too.' : '';
  if(!confirm(`Delete this ${m.type === 'opening_balance' ? 'opening stock' : m.type} entry (${m.qty > 0 ? '+' : ''}${m.qty} ${unit}, ${m.date || 'no date'})?${effect}${khata}`)) return;
  const r = afmDeleteInventoryMove(itemId, moveId);
  if(!r.ok) { toast(`⚠️ ${r.error}`); return; }
  _afmAfterMoveChange(itemId, from); toast('Entry deleted');
}
let _editMoveCtx = null;
function openEditInventoryMove(itemId, moveId, from) {
  const item = (S.inventory || []).find(x => x.id === itemId); const m = (item?.moves || []).find(x => x.id === moveId); if(!m) return;
  _editMoveCtx = {itemId, moveId, from: from || 'history'};
  const costed = m.type === 'purchase' || m.type === 'opening_balance';
  const hint = {purchase:'Stock bought (positive).', opening_balance:'Stock already on hand (positive).', adjust:'Use + to add stock, − to take it out.', use:'Stock used (negative).', return:'Stock returned (positive).'}[m.type] || '';
  document.getElementById('generic-modal-title').textContent = `✏️ Edit entry: ${item.name}`;
  document.getElementById('generic-modal-body').innerHTML = `
    <div style="background:var(--g1);border-radius:8px;padding:10px 12px;margin-bottom:12px;font-size:13px">In stock now: <strong>${item.qty ?? '?'} ${esc(item.unit||'')}</strong></div>
    <div class="frow">
      <div class="fg"><label class="fl">Date</label><input class="fi" type="date" id="em-date" value="${esc(m.date||'')}"></div>
      <div class="fg"><label class="fl">Quantity (${esc(item.unit||'units')})</label><input class="fi" type="number" step="any" id="em-qty" value="${esc(m.qty)}"></div>
    </div>
    <div style="font-size:12px;color:var(--g4);margin:-4px 0 10px">${hint} Stock on hand updates by the difference.</div>
    ${costed ? `<div class="fg"><label class="fl">Cost per unit (Rs)</label><input class="fi" type="number" step="any" id="em-cost" value="${esc(m.unitCost||'')}"></div>` : ''}
    <div class="fg"><label class="fl">Note</label><input class="fi" id="em-note" value="${esc(m.note||'')}"></div>
    <button class="btn-p" onclick="saveEditInventoryMove()">💾 Save changes</button>
    <button class="btn-s" onclick="${_editMoveCtx.from==='history' ? `openInventoryHistory(${jsq(itemId)})` : 'closeGenericModal()'}">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}
function saveEditInventoryMove() {
  if(!_editMoveCtx) return;
  const {itemId, moveId, from} = _editMoveCtx;
  const r = afmUpdateInventoryMove(itemId, moveId, {
    date: document.getElementById('em-date').value,
    qty: document.getElementById('em-qty').value,
    unitCost: document.getElementById('em-cost') ? document.getElementById('em-cost').value : '',
    note: document.getElementById('em-note').value.trim()
  });
  if(!r.ok) { toast(`⚠️ ${r.error}`); return; }
  _editMoveCtx = null; _afmAfterMoveChange(itemId, from); toast('✅ Entry updated');
}

// Take stock out when an activity uses it
// Units offered when using this item: its stock unit (factor 1), its old purchase pack, then farm-wide units of the same type.
function afmItemUnits(item) {
  const base = String(item?.unit || '').trim() || 'unit';
  const list = [{id:'base', label:base, factor:1}];
  const packLabel = String(item?.purchaseUnitLabel || item?.packLabel || '').trim(), packFactor = Number(item?.purchaseUnitFactor ?? item?.packFactor);
  if(packLabel && packFactor > 0) list.push({id:'pack', label:packLabel, factor:packFactor});
  return typeof UNITS !== 'undefined' ? UNITS.mergeItemUnits(list, item?.unit || '', S, item?.allowedUnits) : list;
}
function afmRefreshIvUnitPicker() {
  const host = document.getElementById('iv-units-host'); if(!host || typeof UNITS === 'undefined') return;
  const existing = _editInvId ? (S.inventory||[]).find(x => x.id === _editInvId) : null;
  const same = existing && String(existing.unit||'').trim() === document.getElementById('iv-unit').value.trim();
  host.innerHTML = UNITS.allowedPickerHtml(document.getElementById('iv-unit').value.trim(), same ? existing.allowedUnits : undefined);
}
// "2 bag (100 kg)" when stock was used in a unit other than the stock unit, otherwise "100 kg".
function afmStockUseLabel(u) {
  if(!u) return '';
  const base = `${Math.round((Number(u.qty)||0) * 1000) / 1000} ${u.unit || ''}`.trim();
  return u.enteredUnit && u.enteredUnit !== u.unit && Number(u.enteredQty) > 0 ? `${Number(u.enteredQty)} ${u.enteredUnit} (${base})` : base;
}
// What the person typed in "Use from stock": the entered quantity, the chosen unit, and the quantity in the item's stock unit.
function afmStockEntry(item) {
  const entered = parseFloat(document.getElementById('stock-qty')?.value) || 0;
  const units = afmItemUnits(item), unit = units.find(u => u.id === (document.getElementById('stock-unit')?.value || 'base')) || units[0];
  return {entered, unit, base: Math.round(entered * unit.factor * 1e6) / 1e6};
}

function consumeInventory(item, qty, act) {
  if(!item || !(qty > 0)) return;
  const beforeQty=Number(item.qty);
  const fundingBefore=Array.isArray(item.fundingMix)?item.fundingMix.map(row=>({...row})):null;
  const managedFunding=!!(fundingBefore&&fundingBefore.length);
  if(managedFunding) {
    const rows=afmStockFundingRows(item,Number(act.amount)||qty*(Number(act.inventoryUse?.unitCost)||Number(item.costPerUnit)||0),beforeQty,qty);
    if(rows) {
      act.payerContributions=rows; act.payerContributionsSnapshotV1=true;
      const partnerRows=rows.filter(row=>row.type==='partner'&&Number(row.amount)>0);
      const ownerRows=rows.filter(row=>row.type==='owner'&&Number(row.amount)>0);
      act.paidBy=partnerRows.length&&ownerRows.length?'split':partnerRows.length?'partner':'owner';
      act.paidByPartnerId=partnerRows.length===1?partnerRows[0].partnerId:'';
      act.partnerShares=afmPartnerShareRows(act,S); act.partnerSharesSnapshotV1=true;
      if(beforeQty>0&&qty<=beforeQty) {
        const fraction=Math.min(1,qty/beforeQty);
        const consumed=fundingBefore.map(row=>({...row,amount:afmRoundMoney((Number(row.amount)||0)*fraction)})).filter(row=>row.amount>0);
        item.fundingMix=fundingBefore.map((row,index)=>({...row,amount:afmRoundMoney((Number(row.amount)||0)-(Number(consumed[index]?.amount)||0))})).filter(row=>row.amount>0);
        if(act.inventoryUse) act.inventoryUse.fundingMixConsumed=consumed;
      }
    } else {
      act.paidBy=''; delete act.payerContributions; delete act.payerContributionsSnapshotV1;
    }
  }
  if(item.qty !== null && item.qty !== undefined) {
    item.qty = Math.round((item.qty - qty) * 1000) / 1000;
    if(item.qty <= 0) item.status = 'finished';
  }
  (item.moves = item.moves || []).push({id:uid(), date:act.date, type:'use', qty:-qty, unitCost:act.inventoryUse?.unitCost || item.costPerUnit || 0, activityId:act.id, crop:act.crop, fields:act.fields, fundingMixConsumed:act.inventoryUse?.fundingMixConsumed||[],note:act.type});
}

function afmStockFundingRows(item,total,beforeQty,usedQty) {
  const mix=Array.isArray(item?.fundingMix)?item.fundingMix.filter(row=>Number(row.amount)>0):[];
  if(!mix.length||!(beforeQty>0)||!(usedQty>0)||usedQty>beforeQty) return null;
  if(mix.some(row=>!['owner','partner'].includes(row.type)||(row.type==='partner'&&!(S.partners||[]).some(p=>String(p.id)===String(row.partnerId))))) return null;
  const weight=mix.reduce((n,row)=>n+Number(row.amount||0),0); if(!(weight>0)) return null;
  let used=0;
  return mix.map((row,index)=>{
    const amount=index===mix.length-1?afmRoundMoney(total-used):afmRoundMoney(total*Number(row.amount)/weight);
    used+=amount;
    return {type:row.type,partnerId:row.type==='partner'?String(row.partnerId):'',partnerName:row.partnerName||'',amount};
  }).filter(row=>row.amount>0);
}

// Put stock back when the activity that used it is deleted
function restoreInventory(act) {
  const u = act && act.inventoryUse; if(!u) return;
  const item = (S.inventory || []).find(i => i.id === u.itemId); if(!item) return;
  if(item.qty !== null && item.qty !== undefined) {
    item.qty = Math.round((item.qty + u.qty) * 1000) / 1000;
    if(item.qty > 0 && item.status === 'finished') item.status = 'active';
  }
  if(Array.isArray(u.fundingMixConsumed)&&u.fundingMixConsumed.length) {
    const mix=Array.isArray(item.fundingMix)?item.fundingMix.map(row=>({...row})):[];
    u.fundingMixConsumed.forEach(row=>{
      const found=mix.find(candidate=>candidate.type===row.type&&String(candidate.partnerId||'')===String(row.partnerId||''));
      if(found) found.amount=afmRoundMoney((Number(found.amount)||0)+(Number(row.amount)||0));
      else mix.push({...row,amount:afmRoundMoney(Number(row.amount)||0)});
    });
    item.fundingMix=mix.filter(row=>Number(row.amount)>0);
  }
  (item.moves = item.moves || []).push({id:uid(), date:todayStr(), type:'return', qty:u.qty, activityId:act.id, note:'Activity deleted'});
}

// ----- "Use from stock" in Add Activity -----
function refreshStockUseSection() {
  const sec = document.getElementById('stock-use-section'); if(!sec) return;
  const cat = STOCK_CATEGORY_BY_TYPE[actType];
  sec.classList.toggle('hidden', !cat);
  const sel = document.getElementById('stock-item'); if(!sel) return;
  const items = cat ? (S.inventory||[]).filter(i => i.status !== 'finished' && (i.category === cat || i.category === 'Other')) : [];
  sel.innerHTML = '<option value="">Not from stock</option>' + items.map(i => `<option value="${i.id}">${esc(i.name)} (${i.qty ?? '?'} ${esc(i.unit||'')} left)</option>`).join('');
  document.getElementById('stock-qty-row').style.display = 'none';
  ['stock-qty','stock-unit-cost'].forEach(id => { const e = document.getElementById(id); if(e) e.value = ''; });
  const hint = document.getElementById('stock-hint'); if(hint) hint.textContent = cat && !items.length ? 'No stock items in this category. Add them in Inventory to cost them automatically.' : '';
}

function onStockItemChange() {
  const id = document.getElementById('stock-item').value;
  const item = (S.inventory||[]).find(i => i.id === id);
  document.getElementById('stock-qty-row').style.display = item ? '' : 'none';
  if(!item) { document.getElementById('stock-hint').textContent = ''; renderActivityBankAccountChoice(); return; }
  document.getElementById('stock-unit-cost').value = item.costPerUnit || '';
  document.getElementById('stock-qty-label').textContent = 'Quantity used';
  const unitSel = document.getElementById('stock-unit');
  if(unitSel) { unitSel.innerHTML = afmItemUnits(item).map(u => `<option value="${esc(u.id)}">${esc(u.label)}</option>`).join(''); unitSel.value = 'base'; }
  const costLabel = document.getElementById('stock-cost-label'); if(costLabel) costLabel.textContent = `Cost per ${item.unit || 'unit'} (Rs)`;
  const payerSection=document.getElementById('paid-by-section'), hasFundingMix=Array.isArray(item.fundingMix)&&item.fundingMix.length>0;
  if(payerSection) payerSection.classList.toggle('hidden',hasFundingMix);
  if(!hasFundingMix) {
    const btn = document.querySelector(`.pb-btn[data-val="${item.paidBy || 'owner'}"]`);
    if(btn) selectPaidBy(btn, item.paidBy || 'owner');
  } else document.getElementById('settlement-preview')?.classList.add('hidden');
  onStockQtyChange();
  renderActivityBankAccountChoice();
  if(hasFundingMix) {
    const hint=document.getElementById('stock-hint');
    if(hint) hint.textContent+=afmStockFundingRows(item,1,Number(item.qty),1)?' · Payer amounts and settlement use the saved purchase funding.':' · Original payer amounts are incomplete; the app will not guess a settlement split.';
  }
}

function onStockQtyChange() {
  const item = (S.inventory||[]).find(i => i.id === document.getElementById('stock-item').value);
  const hint = document.getElementById('stock-hint');
  if(!item) return;
  const entry = afmStockEntry(item), qty = entry.base;
  const conv = entry.unit.id !== 'base' && entry.entered > 0 ? `${entry.entered} ${entry.unit.label} = ${qty} ${item.unit||''} · ` : '';
  const unitCost = parseFloat(document.getElementById('stock-unit-cost').value) || 0;
  if(qty > 0 && unitCost > 0) {
    const tc = document.getElementById('total-cost');
    if(tc) tc.value = Math.round(qty * unitCost);
    calcDistribution(); updateSettlementPreview();
  }
  if(item.qty === null || item.qty === undefined) { hint.style.color = 'var(--g4)'; hint.textContent = 'Quantity is not tracked for this item.'; return; }
  const left = Math.round((item.qty - qty) * 1000) / 1000;
  hint.style.color = left < 0 ? 'var(--rd)' : 'var(--g4)';
  hint.textContent = conv + (left < 0 ? `Only ${item.qty} ${item.unit||''} in stock. This will go ${left}.` : `Stock after use: ${left} ${item.unit||''}${unitCost > 0 && qty > 0 ? ' - cost ' + fmtRs(Math.round(qty * unitCost)) : ''}`);
}

function adjustInventoryQty(id) {
  const item = (S.inventory||[]).find(x=>x.id===id); if(!item) return;
  document.getElementById('generic-modal-title').textContent = `± Adjust: ${item.name}`;
  document.getElementById('generic-modal-body').innerHTML = `
    <div style="background:var(--g1);border-radius:8px;padding:10px 12px;margin-bottom:12px;font-size:13px">
      Current stock: <strong>${item.qty??'?'} ${item.unit}</strong>
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">Change (+/-)</label><input class="fi" type="number" id="adj-delta" placeholder="e.g. -2 or +5" style="padding:10px"></div>
      <div class="fg"><label class="fl">Reason</label><input class="fi" id="adj-note" placeholder="Used on field, restocked..." style="padding:10px"></div>
    </div>
    <div style="font-size:12px;color:var(--g4);margin-bottom:10px">Enter negative to deduct (usage), positive to add (restock).</div>
    <button class="btn-p" onclick="saveQtyAdjust(${jsq(id)})">✓ Adjust</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function saveQtyAdjust(id) {
  const item = (S.inventory||[]).find(x=>x.id===id); if(!item) return;
  const delta = parseFloat(document.getElementById('adj-delta').value);
  if(isNaN(delta)) { toast('⚠️ Enter a number'); return; }
  item.qty = Math.max(0, (item.qty||0)+delta);
  (item.moves = item.moves || []).push({id:uid(), date:todayStr(), type:'adjust', qty:delta, note:document.getElementById('adj-note')?.value.trim() || ''});
  // FIX #24: only auto-set status on zero; don't override user's manual 'finished' on restock
  if(item.qty === 0) {
    item.status = 'finished';
  } else if(item.qty > 0 && item.status === 'finished') {
    // Only auto-reactivate if it was auto-finished (qty hit zero), not manually set
    item.status = 'active';
  }
  save(); closeGenericModal(); afmRefreshInventoryViews();
  toast(`✅ ${esc(item.name)}: now ${item.qty} ${item.unit}`);
}

function deleteInventoryItem(id) {
  if(!confirm('Delete this inventory item?')) return;
  S.inventory = (S.inventory||[]).filter(x=>x.id!==id);
  save(); afmRefreshInventoryViews(); toast('Item deleted');
}

function toggleEqFields(cat) {
  const el = document.getElementById('iv-eq-fields');
  if(el) el.style.display = cat==='Equipment' ? '' : 'none';
}

function toggleInputOpeningFields(cat) {
  const el=document.getElementById('iv-opening-stock-wrap');
  if(el) el.style.display=['Seed','Fertilizer','Pesticide','Other'].includes(cat)?'':'none';
}

// ================================================================
// ================================================================
// TUBEWELL & WATER LOGS
// ================================================================
// ================================================================
let twTabActive = 'logs';
let _editTwId = null;
let _editTwLogId = null;

function switchTwTab(tab, el) {
  twTabActive = tab;
  document.querySelectorAll('#tw-tabs .section-tab').forEach(t=>t.classList.remove('active'));
  el.classList.add('active');
  ['logs','stats','manage'].forEach(s=>{
    const e=document.getElementById('tw-section-'+s); if(e) e.classList.toggle('hidden',s!==tab);
  });
  renderTubewellPage();
}

function renderTubewellPage() {
  if(!S.tubewells) S.tubewells=[];
  if(!S.tubewellLogs) S.tubewellLogs=[];
  if(twTabActive==='logs') renderTubewellLogs();
  else if(twTabActive==='stats') renderTubewellStats();
  else renderTubewellManage();
}

function renderTubewellLogs() {
  // Summary strip
  const sumEl = document.getElementById('tw-summary');
  if(sumEl) {
    const totalHrs = S.tubewellLogs.reduce((s,l)=>s+l.hours,0);
    const totalCost = S.tubewellLogs.reduce((s,l)=>s+l.cost,0);
    const totalWater = S.tubewellLogs.reduce((s,l)=>s+(l.waterM3||0),0);
    const thisMonth = S.tubewellLogs.filter(l=>l.date&&l.date.startsWith(todayStr().slice(0,7)));
    const monthHrs = thisMonth.reduce((s,l)=>s+l.hours,0);
    sumEl.innerHTML = '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px">'
      +`<div class="stat-card-sm"><div class="scv">${totalHrs.toFixed(1)}h</div><div class="scl">Total Runtime</div></div>`
      +`<div class="stat-card-sm"><div class="scv">${monthHrs.toFixed(1)}h</div><div class="scl">This Month</div></div>`
      +`<div class="stat-card-sm"><div class="scv">${fmtRs(totalCost)}</div><div class="scl">Total Cost</div></div>`
      +'</div>';
  }

  const el = document.getElementById('tw-log-list');
  if(!el) return;
  const logs = [...S.tubewellLogs].sort((a,b)=>b.date.localeCompare(a.date));
  if(!logs.length) { el.innerHTML='<div style="text-align:center;padding:32px;color:var(--g4)"><div style="font-size:36px">💧</div><div style="font-size:13px;margin-top:8px">No sessions logged yet.<br>Tap + Log Session to start.</div></div>'; return; }

  // Group by month
  const groups={};
  logs.forEach(l=>{ const m=l.date.slice(0,7); if(!groups[m]) groups[m]=[]; groups[m].push(l); });
  el.innerHTML = Object.entries(groups).sort((a,b)=>b[0].localeCompare(a[0])).map(([month, mlogs])=>{
    const mHrs = mlogs.reduce((s,l)=>s+l.hours,0);
    const mCost = mlogs.reduce((s,l)=>s+l.cost,0);
    const d=new Date(month+'-01'); const mLabel=d.toLocaleDateString('en-PK',{month:'long',year:'numeric'});
    return `<div style="font-size:12px;font-weight:700;color:var(--g4);text-transform:uppercase;letter-spacing:.5px;padding:10px 0 5px;display:flex;justify-content:space-between"><span>${mLabel}</span><span>${mHrs.toFixed(1)}h · ${fmtRs(mCost)}</span></div>`
      + mlogs.map(l=>{
        const tw = S.tubewells.find(t=>t.id===l.tubewellId);
        return `<div class="card-sm" style="margin-bottom:5px">
          <div style="display:flex;align-items:flex-start;justify-content:space-between">
            <div>
              <div style="font-size:13px;font-weight:600">${tw?tw.name:'Unknown'} <span style="font-size:12px;color:var(--g4);font-weight:400">· ${fmtDate(l.date)}</span></div>
              <div style="font-size:12px;color:var(--g4);margin-top:3px">${l.fields&&l.fields.length?l.fields.join(', '):'All fields'} ${l.crop?'· '+l.crop:''}</div>
              ${l.note?`<div style="font-size:12px;color:var(--g4);margin-top:2px">${esc(l.note)}</div>`:''}
            </div>
            <div style="text-align:right;flex-shrink:0">
              <div style="font-size:15px;font-weight:700;color:var(--bl)">${l.hours}h</div>
              ${l.waterM3?`<div style="font-size:12px;color:var(--g4)">${l.waterM3} m³</div>`:''}
              ${l.cost?`<div style="font-size:12px;color:var(--rd);font-weight:600">${fmtRs(l.cost)}</div>`:''}
            </div>
          </div>
          <div style="display:flex;gap:5px;margin-top:6px">
            <button class="edit-btn" style="font-size:12px;padding:4px 8px" onclick="openTubewellLogModal(${jsq(l.id)})">Edit</button>
            <button class="del-btn" style="font-size:12px;padding:4px 8px" onclick="deleteTwLog(${jsq(l.id)})">Del</button>
          </div>
        </div>`;
      }).join('');
  }).join('');
}

function renderTubewellStats() {
  const el = document.getElementById('tw-stats-content'); if(!el) return;
  if(!S.tubewellLogs.length) { el.innerHTML='<div class="ca-empty">Log sessions first to see stats.</div>'; return; }

  // Per tubewell summary
  const byTw={};
  S.tubewellLogs.forEach(l=>{
    if(!byTw[l.tubewellId]) byTw[l.tubewellId]={hrs:0,cost:0,sessions:0,water:0};
    byTw[l.tubewellId].hrs+=l.hours; byTw[l.tubewellId].cost+=l.cost;
    byTw[l.tubewellId].sessions++; byTw[l.tubewellId].water+=(l.waterM3||0);
  });

  // Monthly trend
  const byMonth={};
  S.tubewellLogs.forEach(l=>{const m=l.date.slice(0,7);if(!byMonth[m])byMonth[m]=0;byMonth[m]+=l.hours;});
  const months=Object.entries(byMonth).sort((a,b)=>a[0].localeCompare(b[0])).slice(-6);
  const maxHrs=Math.max(...months.map(([,h])=>h),1);

  el.innerHTML = '<div class="chart-card"><div class="chart-title">Runtime by Month (hours)</div>'
    +'<div class="bar-chart" style="height:110px">'
    +months.map(([m,h])=>{const h2=Math.round(h/maxHrs*100);const d=new Date(m+'-01');const lbl=d.toLocaleDateString('en-PK',{month:'short'});return `<div class="bar-group"><div class="bvx">${h.toFixed(0)}h</div><div class="bar" style="height:${h2}px;background:var(--bl)"></div><div class="blx">${lbl}</div></div>`;}).join('')
    +'</div></div>'
    +'<div class="chart-card"><div class="chart-title">Per Tubewell Summary</div>'
    +Object.entries(byTw).map(([twId,stats])=>{
      const tw=S.tubewells.find(t=>t.id===twId);
      return `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--g1);font-size:12px"><div><div style="font-weight:600;font-size:13px">${tw?tw.name:'Unknown'}</div><div style="color:var(--g4)">${stats.sessions} sessions · ${stats.water.toFixed(0)} m³</div></div><div style="text-align:right"><div style="font-weight:700;color:var(--bl)">${stats.hrs.toFixed(1)}h</div><div style="color:var(--rd)">${fmtRs(stats.cost)}</div></div></div>`;
    }).join('')+'</div>';
}

function renderTubewellManage() {
  const el = document.getElementById('tw-manage-list'); if(!el) return;
  if(!S.tubewells.length) { el.innerHTML='<div style="text-align:center;padding:24px;color:var(--g4);font-size:13px">No tubewells registered yet.</div>'; return; }
  el.innerHTML = S.tubewells.map(tw=>`<div class="mgmt-item"><div class="mgmt-icon">💧</div><div class="mgmt-info"><div class="mgmt-name">${esc(tw.name)}</div><div class="mgmt-sub">${esc(tw.location||'')} · ${tw.hp||'—'} HP · Flow: ${tw.flowRate||'—'} m³/h · Diesel: ${tw.dieselPerHr||'—'} L/h</div></div><div class="mgmt-actions"><button class="edit-btn" onclick="openTubewellModal(${jsq(tw.id)})">Edit</button><button class="del-btn" onclick="deleteTubewell(${jsq(tw.id)})">Del</button></div></div>`).join('');
}

function openTubewellModal(id) {
  _editTwId=id||null;
  const tw=id?S.tubewells.find(x=>x.id===id):null;
  document.getElementById('generic-modal-title').textContent=id?'Edit Tubewell':'Register Tubewell';
  document.getElementById('generic-modal-body').innerHTML=`
    <div class="fg"><label class="fl">Name / ID</label><input class="fi" id="tw-name" value="${tw?.name||''}" placeholder="e.g. Gamowala TW-1"></div>
    <div class="frow">
      <div class="fg"><label class="fl">Location / Field</label><input class="fi" id="tw-loc" value="${tw?.location||''}" placeholder="e.g. Gamowala"></div>
      <div class="fg"><label class="fl">Motor HP</label><input class="fi" type="number" id="tw-hp" value="${tw?.hp||''}" placeholder="e.g. 15"></div>
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">Flow Rate (m³/hour)</label><input class="fi" type="number" id="tw-flow" value="${tw?.flowRate||''}" placeholder="e.g. 40"></div>
      <div class="fg"><label class="fl">Diesel per Hour (L)</label><input class="fi" type="number" id="tw-diesel" value="${tw?.dieselPerHr||''}" placeholder="e.g. 3.5"></div>
    </div>
    <div class="fg"><label class="fl">Notes</label><input class="fi" id="tw-notes" value="${tw?.notes||''}" placeholder="Depth, pipe size, condition..."></div>
    <button class="btn-p mt8" onclick="saveTubewell()">💾 ${id?'Update':'Save'}</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function saveTubewell() {
  const name=document.getElementById('tw-name').value.trim(); if(!name){toast('⚠️ Enter name');return;}
  const tw={id:_editTwId||uid(),name,location:document.getElementById('tw-loc').value.trim(),hp:parseFloat(document.getElementById('tw-hp').value)||null,flowRate:parseFloat(document.getElementById('tw-flow').value)||null,dieselPerHr:parseFloat(document.getElementById('tw-diesel').value)||null,notes:document.getElementById('tw-notes').value.trim()};
  if(!S.tubewells) S.tubewells=[];
  if(_editTwId) S.tubewells=S.tubewells.map(x=>x.id===_editTwId?tw:x); else S.tubewells.push(tw);
  save(); closeGenericModal(); renderTubewellPage(); toast(_editTwId?'✅ Updated':'✅ Tubewell registered'); _editTwId=null;
}

function deleteTubewell(id) {
  if(!confirm('Delete this tubewell?')) return;
  S.tubewells=S.tubewells.filter(x=>x.id!==id); save(); renderTubewellPage(); toast('Deleted');
}

function openIrrigationEntry() {
  if(!(S.tubewells||[]).length) {
    showPage('tubewell');
    toast('Register a tubewell or pump first. Then log water, hours and fields together.');
    return false;
  }
  openTubewellLogModal();
  return true;
}

function openTubewellLogModal(id) {
  _editTwLogId=id||null;
  const log=id?S.tubewellLogs.find(x=>x.id===id):null;
  const twOpts=S.tubewells.map(tw=>`<option value="${tw.id}" ${log?.tubewellId===tw.id?'selected':''}>${esc(tw.name)}</option>`).join('');
  const legacyFieldNames=new Set((log?.fields||[]).map(name=>String(name).trim().toLowerCase()));
  const savedFieldIds=new Set((log?.fieldIds||[]).map(String));
  const fieldOpts=S.fields.map(f=>`<label style="display:flex;align-items:center;gap:8px;padding:3px 0;cursor:pointer"><input type="checkbox" class="twf-chk" value="${esc(f.id)}" ${(savedFieldIds.has(String(f.id))||legacyFieldNames.has(String(f.name).trim().toLowerCase()))?'checked':''} style="width:18px;height:18px;accent-color:var(--bl)"><span style="font-size:13px">${esc(f.name)}</span></label>`).join('');
  const cropOpts=S.crops.map(c=>`<option ${log?.crop===c.name?'selected':''}>${esc(c.name)}</option>`).join('');
  document.getElementById('generic-modal-title').textContent=id?'Edit Session':'Log Irrigation Session';
  document.getElementById('generic-modal-body').innerHTML=`
    <div class="frow">
      <div class="fg"><label class="fl">Tubewell</label><select class="fsel" id="twl-tw">${S.tubewells.length?twOpts:'<option value="">— Add tubewell first —</option>'}</select></div>
      <div class="fg"><label class="fl">Date</label><input class="fi" type="date" id="twl-date" value="${log?.date||todayStr()}"></div>
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">Runtime (hours)</label><input class="fi" type="number" id="twl-hrs" value="${log?.hours||''}" placeholder="e.g. 4.5" oninput="calcTwCost()"></div>
      <div class="fg"><label class="fl">Running cost (${esc(afmCurrencyLabel())})</label><input class="fi" type="number" min="0" step="any" id="twl-cost" value="${log?.cost||''}" placeholder="enter actual cost"></div>
    </div>
    <div id="twl-cost-hint" style="font-size:12px;color:var(--bl);margin:-6px 0 10px"></div>
    <div class="frow">
      <div class="fg"><label class="fl">Water used (m³)</label><input class="fi" type="number" min="0" step="any" id="twl-water" value="${log?.waterM3||''}" placeholder="enter measured or estimated volume"></div>
      <div class="fg"><label class="fl">Crop</label><select class="fsel" id="twl-crop"><option value="">—</option>${cropOpts}</select></div>
    </div>
    <div class="fg"><label class="fl">Fields Irrigated</label>${fieldOpts}</div>
    <div class="fg"><label class="fl">Note</label><input class="fi" id="twl-note" value="${log?.note||''}" placeholder="optional"></div>
    <button class="btn-p mt8" onclick="saveTwLog()">💾 ${id?'Update':'Save'} Session</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
  calcTwCost();
}

function calcTwCost() {
  const twId=document.getElementById('twl-tw')?.value;
  const hrs=parseFloat(document.getElementById('twl-hrs')?.value)||0;
  const tw=S.tubewells.find(t=>t.id===twId);
  const hint=document.getElementById('twl-cost-hint');
  if(tw&&hrs&&tw.dieselPerHr) {
    const dieselQuote=typeof MARKET_INTEL!=='undefined'?MARKET_INTEL.getInput('diesel'):null;
    const hasCurrentPrice=!!(dieselQuote&&Number(dieselQuote.price)>0&&!dieselQuote.stale&&!dieselQuote.currencyMismatch);
    const estLitres=hrs*Number(tw.dieselPerHr||0);
    const estCost=hasCurrentPrice?Math.round(estLitres*Number(dieselQuote.price)):0;
    const estWater=Math.round(hrs*(tw.flowRate||0));
    if(hint) hint.textContent=`Estimated fuel use: ${estLitres.toFixed(1)} L${hasCurrentPrice?` · At the current Market Prices quote: ${fmtRs(estCost)}`:' · Add a current diesel price in Market Prices to estimate cost'} · Estimated water: ${estWater} m³`;
    const costEl=document.getElementById('twl-cost'); if(costEl&&!costEl.value) costEl.placeholder=hasCurrentPrice?`${afmCurrencyLabel()} ${estCost.toLocaleString()} estimate`:'Enter actual cost';
    const waterEl=document.getElementById('twl-water'); if(waterEl&&!waterEl.value) waterEl.placeholder=estWater+' m³';
  } else { if(hint) hint.textContent=''; }
}

function saveTwLog() {
  const twId=document.getElementById('twl-tw').value;
  const hrs=parseFloat(document.getElementById('twl-hrs').value)||0;
  if(!twId||!hrs) { toast('⚠️ Select a tubewell and enter runtime hours'); return; }
  const previousLog=_editTwLogId?(S.tubewellLogs||[]).find(x=>x.id===_editTwLogId):null;
  const fieldIds=[...document.querySelectorAll('.twf-chk:checked')].map(x=>String(x.value));
  const fields=fieldIds.map(id=>S.fields.find(f=>String(f.id)===id)?.name).filter(Boolean);
  if(!fields.length) { toast('⚠️ Select at least one field irrigated'); return; }
  const waterM3=Number(document.getElementById('twl-water').value)||0;
  if(!(waterM3>0)) { toast('⚠️ Enter the measured or estimated water volume'); document.getElementById('twl-water')?.focus(); return; }
  const _twCost = parseFloat(document.getElementById('twl-cost').value)||0;
  const log={
    id:_editTwLogId||uid(), tubewellId:twId,
    fieldIds,
    date:document.getElementById('twl-date').value,
    hours:hrs, cost:parseFloat(document.getElementById('twl-cost').value)||0,
    waterM3,
    crop:document.getElementById('twl-crop').value||'',
    fields,
    note:document.getElementById('twl-note').value.trim(),
    ledgerActivityId:previousLog?.ledgerActivityId||null,
  };
  if(!S.tubewellLogs) S.tubewellLogs=[];
  if(_editTwLogId) S.tubewellLogs=S.tubewellLogs.map(x=>x.id===_editTwLogId?log:x); else S.tubewellLogs.push(log);
  // Push / update diesel cost in ledger
  if(!_editTwLogId) {
    // New session: push a fresh ledger activity if cost > 0
    if(log.cost>0) {
      const tw=S.tubewells.find(t=>t.id===twId);
      const newAct = {id:uid(),type:'Irrigation',fieldIds:log.fieldIds,fields:log.fields,crop:log.crop||'',cropId:afmCropIdFor({crop:log.crop}),amount:log.cost,unit:'money',isMoney:true,date:log.date,note:`${tw?.name||'Tubewell'} — ${hrs}h irrigation${log.note?' · '+log.note:''}`,ownerPct:50,partnerPct:50,laborPartnerOnly:false,laborOwnerOnly:false,paidBy:(tw&&tw.paidBy)||'owner',source:'tubewellLog',sourceId:log.id};
      const cycle=findCycleForActivity(newAct);if(cycle)newAct.cycleId=cycle.id;
      S.activities.unshift(newAct);
      log.ledgerActivityId = newAct.id;
    }
  } else {
    // Edit: find the linked ledger activity by sourceId and update it
    const linkedActId = previousLog?.ledgerActivityId;
    if(linkedActId && log.cost>0) {
      const tw=S.tubewells.find(t=>t.id===twId);
      S.activities = S.activities.map(a => {
        if(a.id !== linkedActId) return a;
        const updated={...a,amount:log.cost,date:log.date,fieldIds:log.fieldIds,fields:log.fields,crop:log.crop||'',cropId:afmCropIdFor({crop:log.crop}),note:`${tw?.name||'Tubewell'} — ${hrs}h irrigation${log.note?' · '+log.note:''}`};
        const cycle=findCycleForActivity(updated);updated.cycleId=cycle?.id||'';return updated;
      });
      log.ledgerActivityId = linkedActId;
    } else if(linkedActId && log.cost===0) {
      // Cost removed — remove the linked ledger entry
      S.activities = S.activities.filter(a=>a.id!==linkedActId);
      log.ledgerActivityId = null;
    } else if(!linkedActId && log.cost>0) {
      // Was zero before, now has cost — create new ledger entry
      const tw=S.tubewells.find(t=>t.id===twId);
      const newAct = {id:uid(),type:'Irrigation',fieldIds:log.fieldIds,fields:log.fields,crop:log.crop||'',cropId:afmCropIdFor({crop:log.crop}),amount:log.cost,unit:'money',isMoney:true,date:log.date,note:`${tw?.name||'Tubewell'} — ${hrs}h irrigation${log.note?' · '+log.note:''}`,ownerPct:50,partnerPct:50,laborPartnerOnly:false,laborOwnerOnly:false,paidBy:(tw&&tw.paidBy)||'owner',source:'tubewellLog',sourceId:log.id};
      const cycle=findCycleForActivity(newAct);if(cycle)newAct.cycleId=cycle.id;
      S.activities.unshift(newAct);
      log.ledgerActivityId = newAct.id;
    }
  }
  save(); closeGenericModal(); renderTubewellPage(); renderDashIfActive(); renderLedger();
  if(_editTwLogId) {
    toast('✅ Session updated — ledger entry synced automatically.');
  } else {
    toast('✅ Session logged' + (log.cost>0 ? ' + cost pushed to ledger' : ''));
  }
  _editTwLogId=null;
}

function deleteTwLog(id) {
  if(!confirm('Delete this session?')) return;
  const log=(S.tubewellLogs||[]).find(x=>x.id===id);
  const linked=log?.ledgerActivityId?(S.activities||[]).find(a=>a.id===log.ledgerActivityId):null;
  if(linked) {
    recordAuditTrail('activities',linked.id,'delete',linked,null);
    S.activities=S.activities.filter(a=>a.id!==linked.id);
  }
  if(log) recordAuditTrail('tubewellLogs',log.id,'delete',log,null);
  S.tubewellLogs=(S.tubewellLogs||[]).filter(x=>x.id!==id);
  save(); renderTubewellPage(); renderDashIfActive(); renderLedgerDerivedViewsIfActive(); toast('Session and linked cost deleted');
}

// ================================================================
// ================================================================
// CASHFLOW DASHBOARD
// ================================================================
// ================================================================
let cfTab = 'monthly';

function switchCfTab(tab, el) {
  cfTab=tab;
  document.querySelectorAll('#page-cashflow .section-tab').forEach(t=>t.classList.remove('active'));
  el.classList.add('active');
  ['monthly','vendor','outstanding','forecast'].forEach(s=>{const e=document.getElementById('cf-section-'+s);if(e)e.classList.toggle('hidden',s!==tab);});
  renderCashflow();
}

function renderCashflow() {
  if(cfTab==='monthly') renderCfMonthly();
  else if(cfTab==='vendor') renderCfVendor();
  else if(cfTab==='forecast') { if(typeof renderCfForecast==='function') renderCfForecast(); }
  else renderCfOutstanding();
}

function renderCfMonthly() {
  const el=document.getElementById('cf-monthly-content'); if(!el) return;
  // Build monthly buckets from all activities + loan repayments
  const months={};
  const addEntry=(date, inflow, outflow, label)=>{
    const m=date.slice(0,7);
    if(!months[m]) months[m]={inflow:0,outflow:0,entries:[]};
    months[m].inflow+=inflow; months[m].outflow+=outflow;
    months[m].entries.push({date,inflow,outflow,label});
  };
  S.activities.forEach(a=>{
    if(!afmIsMoneyActivity(a)) return;
    if(a.source==='khata') return;   // credit purchases / sales are not cash until the Khata payment is recorded
    if(a.type==='Sale') addEntry(a.date, a.amount, 0, `Sale: ${a.fields.join('+')} ${a.crop?'('+a.crop+')':''}`);
    else addEntry(a.date, 0, a.amount, `${a.type}: ${a.fields.join('+')}${a.note?' — '+a.note:''}`);
  });
  (typeof khCashEntries === 'function' ? khCashEntries() : []).forEach(c => addEntry(c.date, c.inflow, c.outflow, c.label));

  const sortedMonths=Object.entries(months).sort((a,b)=>b[0].localeCompare(a[0]));
  if(!sortedMonths.length){el.innerHTML='<div class="ca-empty">No transactions yet.</div>';return;}

  // FIX #32: compute running balance chronologically (oldest→newest), then display newest-first
  const chronological=[...sortedMonths].reverse();
  let running=0;
  const balanceMap={};
  chronological.forEach(([m,data])=>{ running+=data.inflow-data.outflow; balanceMap[m]=running; });

  const rows=sortedMonths.map(([m,data])=>{
    const net=data.inflow-data.outflow;
    const cumNet=balanceMap[m];
    const d=new Date(m+'-01');
    const mLabel=d.toLocaleDateString('en-PK',{month:'long',year:'numeric'});
    return `<div class="chart-card" style="margin-bottom:8px">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
        <div style="font-size:13px;font-weight:700">${mLabel}</div>
        <div style="text-align:right">
          <div style="font-size:12px;font-weight:700;color:${net>=0?'var(--gm)':'var(--rd)'}">${net>=0?'+':''}${fmtRs(net)}</div>
          <div style="font-size:12px;color:var(--g4)">Running: ${fmtRs(cumNet)}</div>
        </div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:8px">
        <div style="background:var(--gp);border-radius:7px;padding:8px;text-align:center"><div style="font-size:12px;font-weight:700;color:var(--gm)">${fmtRs(data.inflow)}</div><div style="font-size:12px;color:var(--g4)">INFLOW</div></div>
        <div style="background:var(--rl);border-radius:7px;padding:8px;text-align:center"><div style="font-size:12px;font-weight:700;color:var(--rd)">${fmtRs(data.outflow)}</div><div style="font-size:12px;color:var(--g4)">OUTFLOW</div></div>
      </div>
      <details style="font-size:12px;color:var(--g4)"><summary style="cursor:pointer;font-weight:600;color:var(--g7)">Transactions (${data.entries.length})</summary>
      <div style="margin-top:5px">${data.entries.sort((a,b)=>b.date.localeCompare(a.date)).map(e=>`<div style="display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px solid var(--g1)"><span>${fmtDate(e.date)} · ${esc(e.label)}</span><span style="font-weight:600;color:${e.inflow?'var(--gm)':'var(--rd)'};">${e.inflow?'+'+fmtRs(e.inflow):'-'+fmtRs(e.outflow)}</span></div>`).join('')}</div>
      </details>
    </div>`;
  });
  // Overall summary bar
  const totalIn=Object.values(months).reduce((s,m)=>s+m.inflow,0);
  const totalOut=Object.values(months).reduce((s,m)=>s+m.outflow,0);
  el.innerHTML=`<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:10px">
    <div style="background:var(--gp);border-radius:10px;padding:10px;text-align:center"><div style="font-size:13px;font-weight:700;color:var(--gm)">${fmtRs(totalIn)}</div><div style="font-size:12px;color:var(--g4);text-transform:uppercase;margin-top:2px">Total Inflow</div></div>
    <div style="background:var(--rl);border-radius:10px;padding:10px;text-align:center"><div style="font-size:13px;font-weight:700;color:var(--rd)">${fmtRs(totalOut)}</div><div style="font-size:12px;color:var(--g4);text-transform:uppercase;margin-top:2px">Total Outflow</div></div>
    <div style="background:${totalIn-totalOut>=0?'var(--bll)':'var(--rl)'};border-radius:10px;padding:10px;text-align:center"><div style="font-size:13px;font-weight:700;color:${totalIn-totalOut>=0?'var(--bl)':'var(--rd)'}">${fmtRs(totalIn-totalOut)}</div><div style="font-size:12px;color:var(--g4);text-transform:uppercase;margin-top:2px">Net</div></div>
  </div>`+rows.join('');
}

function renderCfVendor() {
  const el=document.getElementById('cf-vendor-content'); if(!el) return;
  // Build vendor ledger from activity notes that contain supplier names
  // Group by vendor extracted from activity notes
  const vendors={};
  S.activities.filter(a=>afmIsMoneyActivity(a)&&a.type!=='Sale').forEach(a=>{
    const vendor = a.vendor||'General';
    if(!vendors[vendor]) vendors[vendor]={total:0,count:0,last:''};
    vendors[vendor].total+=a.amount;
    vendors[vendor].count++;
    if(!vendors[vendor].last||a.date>vendors[vendor].last) vendors[vendor].last=a.date;
  });
  const sorted=Object.entries(vendors).sort((a,b)=>b[1].total-a[1].total);
  if(!sorted.length){el.innerHTML='<div class="ca-empty">Tag vendors on ledger entries to track here.\nUse the "Note" field with vendor names.</div>';return;}
  el.innerHTML='<div style="font-size:12px;color:var(--g4);background:var(--al);border-radius:8px;padding:8px 12px;margin-bottom:10px">💡 Tag vendor names in ledger activity notes to track spend per vendor.</div>'
    +sorted.map(([v,data])=>`<div class="card-sm" style="margin-bottom:6px"><div style="display:flex;justify-content:space-between;align-items:center"><div><div style="font-size:13px;font-weight:600">${v}</div><div style="font-size:12px;color:var(--g4)">${data.count} transactions · Last: ${fmtDate(data.last)}</div></div><div style="text-align:right"><div style="font-size:14px;font-weight:700;color:var(--rd)">${fmtRs(data.total)}</div></div></div></div>`).join('');
}

function renderCfOutstanding() {
  const el=document.getElementById('cf-outstanding-content'); if(!el) return;
  const today=new Date(); today.setHours(0,0,0,0);
  let html='';

  html += (typeof khOutstandingHtml === 'function') ? khOutstandingHtml() : '';

  if(!html) html='<div class="ca-empty">No outstanding balances.</div>';
  el.innerHTML=html;
}

// ================================================================
// PWA INSTALL
// ================================================================
// ================================================================
// PWA INSTALL
// ================================================================
let dip = null;

// Helper: is the app already running as an installed PWA?
function _isRunningStandalone() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: minimal-ui)').matches ||
    (('standalone' in navigator) && navigator.standalone) ||
    document.referrer.includes('android-app://')
  );
}

window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  dip = e;
  // Don't show install banner if already running as installed PWA
  if (_isRunningStandalone()) return;
  const b = document.getElementById('install-banner');
  if (b) b.classList.remove('hidden');
});

window.addEventListener('appinstalled', () => {
  const b = document.getElementById('install-banner');
  if (b) b.classList.add('hidden');
  const bi = document.getElementById('install-banner-ios');
  if (bi) bi.classList.add('hidden');
  toast('✅ App installed!'); dip = null;
});

// iOS Safari — no beforeinstallprompt; show manual tip banner
(function(){
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const isInStandalone = _isRunningStandalone();
  if (isIOS && !isInStandalone) {
    window.addEventListener('load', () => {
      // Small delay so banner doesn't flash on fast navigations
      setTimeout(() => {
        const bi = document.getElementById('install-banner-ios');
        if (bi) bi.classList.remove('hidden');
      }, 2000);
    });
  }
})();

function installApp() {
  if (dip) {
    dip.prompt();
    dip.userChoice.then(r => {
      if (r.outcome === 'accepted') toast('✅ Installing…');
      dip = null;
      const b = document.getElementById('install-banner');
      if (b) b.classList.add('hidden');
    });
  }
}

// Service worker: website/PWA only. Inside the Android app (Capacitor) every
// file is already packaged in the APK, and a cache-first service worker would
// keep serving OLD copies of app.js after an app update — so remove it there.
(function () {
  if (!('serviceWorker' in navigator)) return;
  const inApp = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform())
    || (location.hostname === 'localhost' && !location.port);
  if (inApp) {
    navigator.serviceWorker.getRegistrations()
      .then(rs => rs.forEach(r => r.unregister())).catch(() => {});
    if (window.caches) caches.keys().then(ks => ks.forEach(k => caches.delete(k))).catch(() => {});
    return;
  }
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').then(reg => {
      // Check for SW updates every time app loads
      reg.update();
    }).catch(() => {});
  });
})();

// ================================================================
// WEATHER — Open-Meteo API (location from FARM_SETTINGS)
// ================================================================
// WX_URL is now dynamic — built at fetch time from FARM_SETTINGS
function getWxURL() {
  if (typeof FARM_SETTINGS !== 'undefined') return FARM_SETTINGS.buildWeatherURL();
  return '';
}

function wxDecode(code) {
  if(code===0)                    return {label:'Clear Sky',        emoji:'☀️'};
  if(code<=2)                     return {label:'Partly Cloudy',    emoji:'⛅'};
  if(code===3)                    return {label:'Overcast',         emoji:'☁️'};
  if(code<=49)                    return {label:'Foggy',            emoji:'🌫️'};
  if(code<=59)                    return {label:'Drizzle',          emoji:'🌦️'};
  if(code<=69)                    return {label:'Rain',             emoji:'🌧️'};
  if(code<=79)                    return {label:'Snow/Sleet',       emoji:'🌨️'};
  if(code<=82)                    return {label:'Rain Showers',     emoji:'🌦️'};
  if(code<=84)                    return {label:'Snow Showers',     emoji:'🌨️'};
  if(code<=99)                    return {label:'Thunderstorm',     emoji:'⛈️'};
  return {label:'Unknown', emoji:'🌡️'};
}
function windDir(deg) {
  const dirs = ['N','NE','E','SE','S','SW','W','NW'];
  return dirs[Math.round(deg/45) % 8];
}

let _wxCache = null, _wxCacheTime = 0;
const WX_CACHE_MS = 30 * 60 * 1000;

async function fetchWeather(forceRefresh) {
  const now = Date.now();
  if(!forceRefresh && _wxCache && (now - _wxCacheTime) < WX_CACHE_MS) { renderWeatherUI(_wxCache); return; }
  const loading = document.getElementById('wx-loading');
  const body    = document.getElementById('wx-current-body');
  const errEl   = document.getElementById('wx-error');
  if(loading) loading.style.display = '';
  if(body)    body.style.display    = 'none';
  if(errEl)   errEl.style.display   = 'none';
  try {
    const weatherUrl=getWxURL();
    if(!weatherUrl) throw new Error('Add valid farm coordinates in System Settings to load local weather.');
    const res  = await fetch(weatherUrl);
    if(!res.ok) throw new Error('HTTP '+res.status);
    const data = await res.json();
    _wxCache = data; _wxCacheTime = now;
    // Farm Advisor and livestock guidance live in separate scripts; expose the current forecast for them.
    if (typeof window !== 'undefined') window._wxCache = data;
    renderWeatherUI(data);
  } catch(e) {
    if(loading) loading.style.display = 'none';
    if(errEl) { errEl.style.display = ''; errEl.textContent = e.message || 'Weather is unavailable. Check the farm location and internet connection.'; }
    if(_wxCache) { renderWeatherUI(_wxCache); toast('⚠️ Using cached weather — internet may be offline'); }
  }
}

function renderWeatherUI(data) {
  const c  = data.current;
  const d  = data.daily;
  const wx = wxDecode(c.weather_code);
  const pill = document.getElementById('hdr-wx-pill');
  if(pill) pill.textContent = wx.emoji + ' ' + Math.round(c.temperature_2m) + '°C';
  const dashMain = document.getElementById('dash-wx-main');
  const dashSub  = document.getElementById('dash-wx-sub');
  const dashIcon = document.getElementById('dash-wx-icon');
  const dashTime = document.getElementById('dash-wx-time');
  if(dashMain) {
    const advisory = wxFarmAdvisory(c, d);
    if(dashTime) dashTime.textContent = 'Live · Open-Meteo';
    dashMain.textContent = Math.round(c.temperature_2m) + '°C ' + wx.label;
    dashSub.textContent  = '💨 '+Math.round(c.wind_speed_10m)+' km/h · 💧'+c.relative_humidity_2m+'% · '+advisory.dashLine;
    if(dashIcon) dashIcon.textContent = wx.emoji;
  }
  const loading = document.getElementById('wx-loading');
  const wxBody  = document.getElementById('wx-current-body');
  if(loading) loading.style.display = 'none';
  if(wxBody)  wxBody.style.display  = '';
  const set = (id, txt) => { const e=document.getElementById(id); if(e) e.textContent=txt; };
  set('wx-temp',     Math.round(c.temperature_2m) + '°C');
  set('wx-desc',     wx.label);
  set('wx-icon',     wx.emoji);
  set('wx-humidity', c.relative_humidity_2m + '%');
  set('wx-wind',     Math.round(c.wind_speed_10m) + ' km/h ' + windDir(c.wind_direction_10m));
  set('wx-rain',     c.precipitation + ' mm');
  set('wx-uv',       'UV ' + Math.round(c.uv_index||0));
  set('wx-updated',  'Updated ' + new Date().toLocaleTimeString('en-PK',{hour:'2-digit',minute:'2-digit'}));
  const advisory = wxFarmAdvisory(c, d);
  const advEl = document.getElementById('wx-advisory');
  const advBody = document.getElementById('wx-advisory-body');
  if(advEl && advBody) {
    advEl.style.display = '';
    advBody.style.cssText = `border-radius:12px;padding:13px 14px;font-size:13px;line-height:1.7;background:${advisory.bg};color:${advisory.col};border:1px solid ${advisory.border}`;
    advBody.innerHTML = `<div style="font-weight:700;font-size:14px;margin-bottom:6px">${advisory.title}</div>${advisory.body}`;
  }
  const forecastCard = document.getElementById('wx-forecast-card');
  const forecastList = document.getElementById('wx-forecast-list');
  if(forecastCard && forecastList && d) {
    forecastCard.style.display = '';
    const days = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
    forecastList.innerHTML = d.time.map((dateStr, i) => {
      const fw    = wxDecode(d.weather_code[i]);
      const label = i===0 ? 'Today' : days[new Date(dateStr+'T00:00:00').getDay()];
      const rain  = d.precipitation_sum[i];
      const prob  = d.precipitation_probability_max[i];
      const tmax  = Math.round(d.temperature_2m_max[i]);
      const tmin  = Math.round(d.temperature_2m_min[i]);
      const farmBadge = wxDayBadge(d, i);
      const rainLine  = (prob > 20) ? `<span style="font-size:12px;opacity:.7;margin-left:4px">💧${rain}mm ${prob}%</span>` : '';
      return `<div style="display:flex;align-items:center;gap:8px;padding:9px 0;border-bottom:1px solid rgba(0,0,0,.07)">
        <div style="min-width:36px;font-size:12px;font-weight:600;color:var(--g4)">${label}</div>
        <div style="font-size:24px;min-width:32px">${fw.emoji}</div>
        <div style="flex:1"><div style="font-size:13px;font-weight:500">${tmax}° / ${tmin}°${rainLine}</div><div style="font-size:12px;color:var(--g4)">${fw.label}</div></div>
        <div style="padding:3px 9px;border-radius:12px;font-size:12px;font-weight:700;${farmBadge.style}">${farmBadge.label}</div>
      </div>`;
    }).join('');
  }
  renderWxPestRisk(c, d);
}

function wxFarmAdvisory(c, d) {
  const temp=Number(c?.temperature_2m), humid=Number(c?.relative_humidity_2m), wind=Number(c?.wind_speed_10m);
  const rainNext3=d?.precipitation_sum ? d.precipitation_sum.slice(0,3).reduce((s,v)=>s+(Number(v)||0),0) : 0;
  const weather=`${Number.isFinite(temp)?Math.round(temp):'—'}°C · humidity ${Number.isFinite(humid)?Math.round(humid):'—'}% · wind ${Number.isFinite(wind)?Math.round(wind):'—'} km/h`;
  if(temp >= 40) return {bg:'var(--rl)',col:'var(--rd)',border:'#f8bbd0',title:'High air temperature',body:`${weather}. Check crop stage and measured root-zone moisture before changing irrigation. Heat guidance depends on crop and growth stage; this forecast alone does not set an irrigation or spray action.`,dashLine:'High air temperature — check crop and field'};
  if(rainNext3 >= 10) return {bg:'var(--bll)',col:'var(--bl)',border:'#90caf9',title:'Rain in the forecast',body:`About ${Math.round(rainNext3)} mm is forecast over the next three days. Check drainage and field conditions. For any planned treatment, follow its product label and rainfast interval; this is not a blanket spray or fertilizer instruction.`,dashLine:'Rain forecast — check field conditions'};
  if(wind >= 20) return {bg:'var(--al)',col:'#856404',border:'#fde68a',title:'Wind caution',body:`${weather}. Wind can increase spray drift. Check the product label, local rules and actual conditions before any application.`,dashLine:'Wind caution — check label and conditions'};
  return {bg:'var(--g1)',col:'var(--g7)',border:'var(--g2)',title:'Weather snapshot',body:`${weather}. Use crop stage, field observations and current local guidance to decide on field work. Weather alone does not trigger irrigation, fertilizer or pesticide application.`,dashLine:'Weather snapshot — review fields'};
}

function wxDayBadge(d, i) {
  const rain=d.precipitation_sum[i],prob=d.precipitation_probability_max[i],tmax=d.temperature_2m_max[i];
  if(tmax>=40) return {label:'🔥 High temp',style:'background:var(--rl);color:var(--rd)'};
  if(rain>0||prob>30) return {label:'🌧️ Rain forecast',style:'background:var(--bll);color:var(--bl)'};
  return {label:'Review field',style:'background:var(--g1);color:var(--g7)'};
}

// ================================================================
// INIT
// ================================================================
document.addEventListener('DOMContentLoaded', async () => {
  await initStateStorage();
  window.addEventListener('online', updateNetworkStatusUI);
  window.addEventListener('offline', updateNetworkStatusUI);
  updateStorageStatusUI();
  applyNumberInputGuards();
  new MutationObserver(mutations => mutations.forEach(m => m.addedNodes.forEach(node => {
    if(node.nodeType === 1) applyNumberInputGuards(node);
  }))).observe(document.body, { childList:true, subtree:true });
  // Apply farm identity from settings (name, location label, etc.)
  if (typeof FARM_SETTINGS !== 'undefined') {
    FARM_SETTINGS.applyToDOM();
    FARM_SETTINGS.maybeShowSetupPrompt();
    // Apply location label to weather widgets
    const locLabel = FARM_SETTINGS.get('locationName');
    if (locLabel) {
      const wxLoc = document.getElementById('wx-location-label');
      if (wxLoc) wxLoc.textContent = locLabel;
      const dashWxLoc = document.getElementById('dash-wx-location');
      if (dashWxLoc) dashWxLoc.textContent = locLabel;
      const fcastTitle = document.querySelector('.wx-forecast-title');
      if (fcastTitle) fcastTitle.textContent = '7-Day Outlook — ' + locLabel;
    }
    // Apply season from settings if set
  }
  // Season is derived, not stored forever: a manual override in Settings wins, otherwise follow today's date.
  S.season = (typeof FARM_SETTINGS !== 'undefined' && FARM_SETTINGS.get('season')) || afmDefaultSeason();

  // Ensure arrays exist before any render
  if(!S.pestPlans) S.pestPlans=[];
  if(!S.cropSeasonPlans) S.cropSeasonPlans=[];
  if(!S.loans) S.loans=[];
  if(!S.repayments) S.repayments=[];
  if(!S.receivables) S.receivables=[];
  if(!S.receivablePayments) S.receivablePayments=[];
  if(!S.settlements) S.settlements=[];
  if(!S.notes) S.notes=[];
  if(!S.reminders) S.reminders=[];
  if(!S.tasks) S.tasks=[];
  if(!S.inventory) S.inventory=[];
  if(!S.tubewells) S.tubewells=[];
  if(!S.tubewellLogs) S.tubewellLogs=[];
  if(!S.harvestLogs) S.harvestLogs=[];
  if(!S.harvestDist) S.harvestDist=[];
  if(!S.harvestSacLogs) S.harvestSacLogs=[];
  if(!S.harvestSacSeq || typeof S.harvestSacSeq !== 'object') S.harvestSacSeq={prefixA:'ABCD', prefixB:'ABCD', nextNo:1};
  if(!S.cottonPickings) S.cottonPickings=[];
  if(!S.cottonPickerPayments) S.cottonPickerPayments=[];
  if(!S.wxActionLog) S.wxActionLog=[];
  if(!S.cycleCostLog) S.cycleCostLog=[];
  migrateAuxiliaryLogsToLedger();
  await runAfmMigrations();
  if(typeof CROP_TRACKER !== 'undefined') { CROP_TRACKER.migrateReferences(); CROP_TRACKER.renderDashStrip(); }
  setTimeout(() => { try { autoBackupIfDue(); renderBackupBanner(); renderBackupSettings(); } catch(_) { typeof afmLogHandled === 'function' && afmLogHandled('app:wxDayBadge', _); } }, 4000);

  // Update crop selector from dynamic crops list
  const csel = document.getElementById('act-crop-select');
  if(csel) csel.innerHTML = S.crops.map(c=>`<option value="${esc(c.name)}">${esc(c.name)}</option>`).join('');
  populateActContextSelects();
  rebuildCycleSelectForAdd('');
  renderDash();
  renderLedger();
  renderCropSuggestions('kharif');
  renderCycles();
  renderPlanner();
  renderSavedFertPlans();
  renderSavedIrrPlans();
  renderSavedPestPlans();
  const de=document.getElementById('act-date'); if(de) de.value=todayStr();
  rebuildFieldChips();
  fetchWeather(false);
  if(window.FARM_APP_UPDATES) void window.FARM_APP_UPDATES.initialize();
});
// Weather is context only. Show source-bound threshold examples without scoring
// live pest risk or treating a research threshold as a spray trigger.
function renderWxPestRisk(c, d) {
  const pestCard=document.getElementById('wx-pest-card'), pestList=document.getElementById('wx-pest-list'), condEl=document.getElementById('wx-pest-conditions');
  if(!pestCard || !pestList) return;
  if(typeof FARM_KB==='undefined') { pestCard.style.display='none'; return; }
  pestCard.style.display='';
  const region=FARM_KB.regionContext();
  if(condEl) condEl.textContent=`Scouting references for ${region.label}. Weather is not a pest diagnosis or treatment trigger.`;
  const active=(S.cycles||[]).filter(x=>!['completed','cancelled','planned'].includes(x.status));
  if(!active.length) {
    pestList.innerHTML='<div style="padding:10px 0;font-size:12px;color:var(--g4)">Add an active crop cycle to see its source-linked scouting thresholds.</div>';
    return;
  }
  const showThreshold=t=>{
    const criteria=(t.criteria||[]).map(x=>{
      const metric=String(x.metric||'observation').replace(/[_-]+/g,' ');
      const lo=x.minimum ?? x.value ?? null, hi=x.maximum ?? null;
      const range=lo===null?'':hi!==null&&hi!==lo?`${lo}–${hi}`:String(lo);
      const eil=x.economic_injury_level!==undefined?` (EIL ${x.economic_injury_level})`:'';
      return `${metric}: ${range}${range?' ':''}${x.unit||''}${eil}`.trim();
    }).filter(Boolean).join('; ')||'No numeric threshold supplied';
    const status=String(t.status||'reference_only').replace(/[_-]+/g,' ');
    const sources=FARM_KB.getSources(t.sources||[]).map(s=>s.url
      ? `<a href="${esc(s.url)}" target="_blank" rel="noopener" style="color:var(--bl)">${esc(s.title||s.id||'Source')}</a>`
      : esc(s.title||s.id||'Source')).join(' · ');
    return `<div class="hf-card" style="border-left-color:#d4a017"><h4>🐛 ${esc(t.pest_name||'Pest threshold reference')}</h4><div class="sub"><b>Crop stage:</b> ${esc((t.crop_stage||[]).join(', ')||'Check source method')}<br><b>Study threshold:</b> ${esc(criteria)}<br><b>Evidence:</b> ${esc(t.source_region||t.region||'Region-bound')} · ${esc(status)}<br>${esc(t.transferability||'Validate crop stage, sampling unit and local economics before use.')}<br><b>Policy:</b> ${esc(t.action_policy||'Monitoring reference only; no treatment implied.')}${sources?`<br><b>Source:</b> ${sources}`:''}</div></div>`;
  };
  const groups=active.map(cycle=>{
    const matches=FARM_KB.getThresholds(cycle.crop).filter(t=>FARM_KB.regionMatches(t.region,region));
    const body=matches.length?matches.map(showThreshold).join(''):`<div style="font-size:12px;color:var(--g4)">No region-matched numeric threshold is loaded. Threshold examples from other regions remain separate; use the crop guide for scouting and local validation.</div>`;
    return `<div style="margin-bottom:12px"><div style="font-size:13px;font-weight:700;margin-bottom:6px">${esc(cycle.emoji||'🌱')} ${esc(cycle.crop)} · ${esc((cycle.fields||[]).join(', '))}</div>${body}</div>`;
  });
  pestList.innerHTML=groups.join('')||'<div style="font-size:12px;color:var(--g4)">No matching crop records.</div>';
}


// ================================================================
// ================================================================
// FEATURE 1: INPUT COST TRACKING PER CROP CYCLE
// ================================================================
// Tracks all input costs (seed, fertilizer, spray, labor, machinery)
// tagged per cycle with category breakdown and per-acre metrics
// ================================================================


function renderCycleCostLog() {
  const el = document.getElementById('ccl-list');
  const sumEl = document.getElementById('ccl-summary');
  if(!el) return;

  const cycleId = document.getElementById('ccl-cycle-sel')?.value || 'all';
  const logs = getLedgerCycleCostRows(cycleId);

  // Summary
  if(sumEl) {
    const totalCost = logs.reduce((s,l) => s+l.amount, 0);
    const catTotals = {};
    logs.forEach(l => { catTotals[l.category] = (catTotals[l.category]||0) + l.amount; });
    const cycle = cycleId !== 'all' ? S.cycles.find(c=>c.id===cycleId) : null;
    const totalAcres = cycle ? cycle.fields.reduce((s,fn)=>{const f=getField(fn);return s+(f?f.acres:0);},0) : 0;
    const catColors = {Seed:'#6a1b9a',Fertilizer:'#2e7d32',Spray:'#1565c0',Labor:'#880e4f',Machinery:'#3949ab',Irrigation:'#006064',Transport:'#e65100',Other:'var(--g4)'};
    const catList = Object.entries(catTotals).sort((a,b)=>b[1]-a[1]);
    sumEl.innerHTML = `
      <div style="background:var(--gp);border-radius:12px;padding:12px 14px;margin-bottom:10px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <div><div style="font-size:13px;font-weight:700;color:var(--gd)">Total Input Cost</div><div style="font-size:12px;color:var(--g4);margin-top:2px">Calculated from ledger + entries</div></div>
          <div style="font-size:18px;font-weight:700;color:var(--rd)">${fmtRs(totalCost)}</div>
        </div>
        ${totalAcres>0?`<div style="font-size:12px;color:var(--g4);margin-bottom:8px">${fmtRs(Math.round(totalCost/totalAcres))}/acre · ${totalAcres.toFixed(2)} acres</div>`:''}
        ${catList.map(([cat,amt])=>{
          const pct = totalCost>0?Math.round(amt/totalCost*100):0;
          const col = catColors[cat]||'var(--g4)';
          return `<div style="margin-bottom:5px">
            <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:2px">
              <span style="color:${col};font-weight:600">${cat}</span>
              <span style="color:var(--g7);font-weight:700">${fmtRs(amt)} <span style="color:var(--g4);font-weight:400">(${pct}%)</span></span>
            </div>
            <div style="height:5px;background:var(--g2);border-radius:3px;overflow:hidden">
              <div style="height:100%;background:${col};width:${pct}%;border-radius:3px;opacity:.8"></div>
            </div>
          </div>`;
        }).join('')}
      </div>`;
  }

  if(!logs.length) {
    el.innerHTML = '<div style="text-align:center;padding:32px 16px;color:var(--g4)"><div style="font-size:36px">📋</div><div style="font-size:13px;margin-top:8px">No ledger input costs yet.<br>Tap + and choose Seed, Fertilizer, Spray, Irrigation, Labor or Expense.</div></div>';
    return;
  }

  const catColors2 = {Seed:'background:#f3e5f5;color:#6a1b9a',Fertilizer:'background:#e8f5e9;color:#2e7d32',Spray:'background:#e3f2fd;color:#1565c0',Labor:'background:#fce4ec;color:#880e4f',Machinery:'background:#e8eaf6;color:#3949ab',Irrigation:'background:#e0f7fa;color:#006064',Transport:'background:#fff3e0;color:#e65100',Other:'background:var(--g1);color:var(--g7)'};

  el.innerHTML = logs.map(l => {
    const cycle = l.cycle;
    const catStyle = catColors2[l.category]||'background:var(--g1);color:var(--g7)';
    return `<div class="card-sm" style="margin-bottom:6px;border-left:3px solid var(--g2)">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:4px">
        <div style="flex:1">
          <div style="font-size:13px;font-weight:700">${esc(l.item)}</div>
          <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:3px">
            <span style="font-size:12px;padding:2px 7px;border-radius:10px;${catStyle}">${l.category}</span>
            ${cycle?`<span style="font-size:12px;padding:2px 7px;border-radius:10px;background:var(--gp);color:var(--gm)">${cycle.emoji} ${esc(cycle.crop)}</span>`:''}
            <span style="font-size:12px;padding:2px 7px;border-radius:10px;background:var(--bll);color:var(--bl)">ledger</span>
          </div>
        </div>
        <div style="text-align:right;flex-shrink:0;margin-left:8px">
          <div style="font-size:14px;font-weight:700;color:var(--rd)">${fmtRs(l.amount)}</div>
          <div style="font-size:12px;color:var(--g4)">${fmtDate(l.date)}</div>
        </div>
      </div>
      ${l.fields?`<div style="font-size:12px;color:var(--g4)">${esc(l.fields)}${l.crop?' - '+esc(l.crop):''}</div>`:''}
      ${l.note?`<div style="font-size:12px;color:var(--g4);font-style:italic">${esc(l.note)}</div>`:''}
      <div style="display:flex;gap:5px;margin-top:6px">
        <button class="edit-btn" onclick="editAct(${jsq(l.id)})">✏️ Edit Ledger</button>
        <button class="del-btn" onclick="deleteAct(${jsq(l.id)})">🗑</button>
      </div>
    </div>`;
  }).join('');
}

// ================================================================
// FEATURE 2: WEATHER-TRIGGERED ACTION LOG
// ================================================================
// Records field interventions triggered by specific weather events
// with weather condition snapshot, action taken, crop, and outcome
// ================================================================


const WX_TRIGGERS = [
  'Heat Stress (>40°C)','Rain before spray','High humidity — fungal risk',
  'Wind >20 km/h — spray aborted','Post-rain disease pressure','Dry spell — irrigation triggered',
  'Cold night — frost risk','Hail damage','Fog — bacterial risk','Storm damage',
  'UV extreme — shading needed','Monsoon onset','Custom trigger'
];
const WX_ACTION_TYPES = ['Spray applied','Spray postponed','Irrigation triggered','Irrigation skipped',
  'Fertilizer applied','Fertilizer postponed','Field inspected','Harvest advanced','Harvest delayed',
  'Crop cover applied','Drainage opened','Pest scouting','Field note','Other'];

function renderWxActionLog() {
  const el = document.getElementById('wx-action-list');
  const sumEl = document.getElementById('wx-action-summary');
  if(!el) return;

  const logs = getLedgerWeatherRows();

  if(sumEl) {
    const month = todayStr().slice(0,7);
    const thisMonth = logs.filter(l=>l.date.startsWith(month)).length;
    const postponed = logs.filter(l=>l.actionType.includes('postponed')||l.actionType.includes('skipped')).length;
    const applied = logs.filter(l=>l.actionType.includes('applied')||l.actionType.includes('triggered')).length;
    sumEl.innerHTML = `<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:10px">
      <div style="background:#fff;border-radius:10px;padding:9px 4px;text-align:center;border:1px solid var(--g2)"><div style="font-size:18px;font-weight:700;color:var(--bl)">${thisMonth}</div><div style="font-size:12px;color:var(--g4);text-transform:uppercase;margin-top:1px">This Month</div></div>
      <div style="background:#fff;border-radius:10px;padding:9px 4px;text-align:center;border:1px solid var(--g2)"><div style="font-size:18px;font-weight:700;color:var(--gm)">${applied}</div><div style="font-size:12px;color:var(--g4);text-transform:uppercase;margin-top:1px">Applied</div></div>
      <div style="background:#fff;border-radius:10px;padding:9px 4px;text-align:center;border:1px solid var(--g2)"><div style="font-size:18px;font-weight:700;color:var(--am)">${postponed}</div><div style="font-size:12px;color:var(--g4);text-transform:uppercase;margin-top:1px">Postponed</div></div>
    </div>`;
  }

  if(!logs.length) {
    el.innerHTML='<div style="text-align:center;padding:32px 16px;color:var(--g4)"><div style="font-size:36px">⛅</div><div style="font-size:13px;margin-top:8px">No weather actions logged yet.<br>Tap + and add weather context to any field activity.</div></div>';
    return;
  }

  const actionColors = {
    'Spray applied':'background:#e3f2fd;color:#1565c0',
    'Spray postponed':'background:var(--al);color:#856404',
    'Irrigation triggered':'background:#e0f7fa;color:#006064',
    'Irrigation skipped':'background:var(--al);color:#856404',
    'Fertilizer applied':'background:#e8f5e9;color:#2e7d32',
    'Fertilizer postponed':'background:var(--al);color:#856404',
    'Harvest advanced':'background:#e8f5e9;color:#2e7d32',
    'Harvest delayed':'background:var(--rl);color:var(--rd)',
  };

  el.innerHTML = logs.map(l => {
    const aStyle = actionColors[l.actionType]||'background:var(--g1);color:var(--g7)';
    return `<div class="card-sm" style="margin-bottom:7px">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:5px">
        <div style="flex:1">
          <div style="font-size:13px;font-weight:700">${esc(l.trigger)}</div>
          <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:3px">
            <span style="font-size:12px;padding:2px 7px;border-radius:10px;${aStyle}">${esc(l.actionType)}</span>
            ${l.crop?`<span style="font-size:12px;padding:2px 7px;border-radius:10px;background:var(--gp);color:var(--gm)">${esc(l.crop)}</span>`:''}
            ${l.fields?`<span style="font-size:12px;padding:2px 7px;border-radius:10px;background:var(--g1);color:var(--g4)">${esc(l.fields)}</span>`:''}
          </div>
        </div>
        <div style="font-size:12px;color:var(--g4);flex-shrink:0;margin-left:8px">${fmtDate(l.date)}</div>
      </div>
      ${l.conditions?`<div style="font-size:12px;background:#e3f2fd;color:#1565c0;border-radius:7px;padding:6px 9px;margin-bottom:5px;line-height:1.5">🌡️ ${esc(l.conditions)}</div>`:''}
      ${l.action?`<div style="font-size:12px;color:var(--g7);line-height:1.5"><b>Action:</b> ${esc(l.action)}</div>`:''}
      ${l.outcome?`<div style="font-size:12px;color:var(--g4);font-style:italic;margin-top:2px">${esc(l.outcome)}</div>`:''}
      ${l.cost?`<div style="font-size:12px;color:var(--rd);margin-top:2px">Cost: ${fmtRs(l.cost)}</div>`:''}
      <div style="display:flex;gap:5px;margin-top:6px">
        <button class="edit-btn" onclick="editAct(${jsq(l.id)})">✏️ Edit Ledger</button>
        <button class="del-btn" onclick="deleteAct(${jsq(l.id)})">🗑</button>
      </div>
    </div>`;
  }).join('');
}

// ================================================================
// FEATURE 3: CROP CALENDAR WITH PMD ALIGNMENT
// ================================================================
// Seasonal calendar aligned to Pakistan Meteorological Department
// Kharif / Rabi seasons, key climate events, and sowing windows
// ================================================================

const PMD_CALENDAR = []; // Calendar advisories are projected from the current, region-scoped knowledge entries.

function renderCropCalendarNotes() {
  if(!S.cropCalendarEvents) S.cropCalendarEvents=[];
  const el = document.getElementById('cal-body');
  if(!el) return;

  const seasonFilter = document.getElementById('cal-season-filter')?.value||'all';
  const typeFilter = document.getElementById('cal-type-filter')?.value||'all';

  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const now = new Date();
  const curMonth = months[now.getMonth()];
  const typeIcon = {climate:'🌦️', sowing:'🌱', pest:'🐛', harvest:'🌾', custom:'📌'};
  const typeLabel = {climate:'Climate',sowing:'Sowing Window',pest:'Pest Alert',harvest:'Harvest',custom:'Custom'};
  const typeColors = {
    climate:'border-left:3px solid #1976d2;background:#e3f2fd',
    sowing:'border-left:3px solid #2e7d32;background:#e8f5e9',
    pest:'border-left:3px solid var(--rd);background:var(--rl)',
    harvest:'border-left:3px solid #33691e;background:#f1f8e9',
    custom:'border-left:3px solid var(--bl);background:var(--bll)',
  };

  const context=FARM_KB.regionContext();
  const profileNote = document.getElementById('cal-profile-note');
  if(profileNote) profileNote.textContent = `Current, region-matched advisory entries for ${context.label}; expired dated items are hidden. Tap + Add Event for a farm note.`;

  const kbEvents=FARM_KB.getEntries({region:context},todayStr()).map(e=>{
    const month=months[Math.max(0,Math.min(11,Number((e.valid_from||'').slice(5,7))-1))]||curMonth;
    const actions=(e.actions||[]).map(x=>typeof x==='string'?x:x.action||'').filter(Boolean).join(' · ');
    return {month,season:e.season||'',type:e.type==='dated_advisory'?'sowing':'climate',title:e.title,note:`${e.valid_from} to ${e.valid_until}. ${actions}${e.why?' · '+e.why:''}`,source:'knowledge'};
  });
  const allEvents = [
    ...kbEvents.filter(e => {
      if(seasonFilter!=='all'&&e.season!==seasonFilter) return false;
      if(typeFilter!=='all'&&e.type!==typeFilter) return false;
      return true;
    }),
    ...S.cropCalendarEvents.filter(e=>{
      if(typeFilter!=='all'&&e.type!==typeFilter) return false;
      return true;
    }).map(e=>({...e, source:'user'}))
  ];

  // Group by month
  const byMonth = {};
  allEvents.forEach(e=>{ if(!byMonth[e.month]) byMonth[e.month]=[]; byMonth[e.month].push(e); });

  // Sort months in calendar order, starting from current month
  const curIdx = months.indexOf(curMonth);
  const orderedMonths = [...months.slice(curIdx), ...months.slice(0,curIdx)].filter(m=>byMonth[m]);

  if(!orderedMonths.length) {
    el.innerHTML='<div style="text-align:center;padding:32px;color:var(--g4)"><div style="font-size:36px">📅</div><div style="font-size:13px;margin-top:8px">No events for this filter.</div></div>';
    return;
  }

  el.innerHTML = orderedMonths.map(month=>{
    const events = byMonth[month];
    const isCurrent = month===curMonth;
    return `<div style="margin-bottom:14px">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
        <div style="font-size:13px;font-weight:700;color:${isCurrent?'var(--bl)':'var(--g7)'}">${month}</div>
        ${isCurrent?'<span style="font-size:12px;font-weight:700;background:var(--bl);color:#fff;padding:2px 7px;border-radius:10px">NOW</span>':''}
      </div>
      ${events.map(e=>`
        <div style="border-radius:8px;padding:9px 11px;margin-bottom:5px;${typeColors[e.type]||typeColors.custom}">
          <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:6px">
            <div style="flex:1">
              <div style="font-size:12px;font-weight:700">${typeIcon[e.type]||'📌'} ${esc(e.title)}</div>
              <div style="font-size:12px;color:var(--g4);margin-top:1px">${typeLabel[e.type]||'Note'} ${e.season?'· '+e.season:''}</div>
              <div style="font-size:12px;color:var(--g7);margin-top:3px;line-height:1.5">${esc(e.note)}</div>
            </div>
            ${e.source==='user'?`<div style="display:flex;gap:4px;flex-shrink:0">
              <button class="edit-btn" style="font-size:12px;padding:3px 7px" onclick="openCalEventModal(${jsq(e.id)})">Edit</button>
              <button class="del-btn" style="font-size:12px;padding:3px 7px" onclick="deleteCalEvent(${jsq(e.id)})">Del</button>
            </div>`:''}
          </div>
        </div>`).join('')}
    </div>`;
  }).join('');
}

function openCalEventModal(id) {
  const e = id?(S.cropCalendarEvents||[]).find(x=>x.id===id):null;
  const months=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  document.getElementById('generic-modal-title').textContent=id?'Edit Calendar Event':'Add Calendar Event';
  document.getElementById('generic-modal-body').innerHTML=`
    <div class="frow">
      <div class="fg"><label class="fl">Month</label><select class="fsel" id="ce-month">
        ${months.map(m=>`<option ${(e?.month||months[new Date().getMonth()])===m?'selected':''}>${m}</option>`).join('')}
      </select></div>
      <div class="fg"><label class="fl">Season</label><select class="fsel" id="ce-season">
        ${['Kharif','Rabi'].map(s=>`<option ${(e?.season||'Kharif')===s?'selected':''}>${s}</option>`).join('')}
      </select></div>
    </div>
    <div class="fg"><label class="fl">Event Type</label><select class="fsel" id="ce-type">
      ${['sowing','harvest','pest','climate','custom'].map(t=>`<option value="${t}" ${(e?.type||'custom')===t?'selected':''}>
        ${t==='sowing'?'🌱 Sowing Window':t==='harvest'?'🌾 Harvest':t==='pest'?'🐛 Pest Alert':t==='climate'?'🌦️ Climate Event':'📌 Custom'}
      </option>`).join('')}
    </select></div>
    <div class="fg"><label class="fl">Title</label><input class="fi" id="ce-title" value="${e?.title||''}" placeholder="e.g. Cotton sowing target"></div>
    <div class="fg"><label class="fl">Notes / Details</label><textarea class="fi" id="ce-note" rows="3" style="resize:none" placeholder="Action items, targets, reminders...">${e?.note||''}</textarea></div>
    <button class="btn-p mt8" onclick="saveCalEvent(${jsq(id||'')})">💾 ${id?'Update':'Add'} Event</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function saveCalEvent(id) {
  const title=document.getElementById('ce-title').value.trim();
  if(!title){toast('⚠️ Enter title');return;}
  const ev={id:id||uid(),month:document.getElementById('ce-month').value,season:document.getElementById('ce-season').value,type:document.getElementById('ce-type').value,title,note:document.getElementById('ce-note').value.trim()};
  if(!S.cropCalendarEvents) S.cropCalendarEvents=[];
  if(id) S.cropCalendarEvents=S.cropCalendarEvents.map(x=>x.id===id?ev:x);
  else S.cropCalendarEvents.push(ev);
  save(); closeGenericModal(); renderCropCalendar(); toast(id?'✅ Updated':'✅ Event added');
}

function deleteCalEvent(id) {
  if(!confirm('Remove this event?')) return;
  S.cropCalendarEvents=(S.cropCalendarEvents||[]).filter(x=>x.id!==id);
  save(); renderCropCalendar(); toast('Deleted');
}

// ================================================================
// ================================================================
// FARM CATALOG INTEGRATION
// Farm Knowledge is the single crop catalog; S.crops contains only this
// farm's selected/master records and is never a second advice database.
// ================================================================
const AFM_SUPPORTED_CROPS = FARM_KB.cropCatalog();

function afmCanonicalCrop(name) {
  return FARM_KB.canonical(name);
}
function afmIsSupportedCrop(name) {
  return !!FARM_KB.cropId(name);
}
function afmSupportedCropCatalog() {
  return FARM_KB.cropCatalog();
}
function afmEnsureCropRecord(value) {
  const knowledgeId = FARM_KB.cropId(value);
  const name = FARM_KB.canonical(value);
  if (!knowledgeId || !name || typeof S === 'undefined') return null;
  if (!Array.isArray(S.crops)) S.crops = [];
  const existing = S.crops.find(c => String(c.knowledgeId || '') === knowledgeId || afmCanonicalCrop(c.name) === name);
  if (existing) return existing;
  const catalog = AFM_SUPPORTED_CROPS.find(c => c.knowledgeId === knowledgeId);
  if (!catalog) return null;
  const preferredId = `crop-${knowledgeId}`;
  const id = S.crops.some(c => String(c.id) === preferredId) ? uid() : preferredId;
  const record = {id, knowledgeId, name, emoji:catalog.emoji || '🌱'};
  S.crops.push(record);
  return record;
}
function afmNormalizeSupportedCrops(state) {
  state = state || (typeof S !== 'undefined' ? S : null);
  if (!state) return false;
  let changed = false;
  if (!Array.isArray(state.crops)) { state.crops = []; changed = true; }
  if (!Array.isArray(state.fieldObservations)) { state.fieldObservations = []; changed = true; }
  state.crops.forEach(c => {
    if(!c || typeof c!=='object') return;
    const storedId=String(c.knowledgeId||'');
    const knowledgeId=FARM_KB.getCropRecord(storedId)?storedId:FARM_KB.cropId(c.name);
    if(storedId&&!FARM_KB.getCropRecord(storedId)) { delete c.knowledgeId; changed=true; }
    if(knowledgeId && !c.knowledgeId) { c.knowledgeId=knowledgeId; changed=true; }
    const canonical=knowledgeId?FARM_KB.canonical(knowledgeId):'';
    if(canonical && c.name!==canonical) { c.name=canonical; changed=true; }
    const catalog=knowledgeId?AFM_SUPPORTED_CROPS.find(x=>x.knowledgeId===knowledgeId):null;
    if(catalog && !c.emoji) { c.emoji=catalog.emoji||'🌱'; changed=true; }
    // Do not merge records with a shared name here: historical crop IDs may be referenced by farm records.
  });
  if (changed && state === S && typeof save === 'function') save();
  return changed;
}

function afmInstallCropDefaults() {
  const catalog = FARM_KB.cropCatalog();
  const rows = catalog.map(c => {
    const crop = FARM_KB.getCropRecord(c.knowledgeId);
    const tpl = FARM_KB.scheduleFor(c.knowledgeId);
    const guide = FARM_KB.getGuide(c.knowledgeId);
    const windows = tpl && tpl.locallyApplicable ? Object.values(tpl.sowing || {}).flat() : [];
    const sow = windows.map(w => `${w.from}–${w.to}`).join(' · ') || 'No current regional window';
    const days = c.days ? `${c.days} (legacy estimate)` : 'Not established';
    return {
      name:c.name, emoji:c.emoji, fit:'review', sow, days,
      yield:'Use this farm\'s recorded yield', water:'Use field and irrigation records',
      price:'Update in Local Market', roi:'Calculate from current farm data',
      note:guide && guide.decision_focus || crop && crop.coverage || 'No crop-specific guidance for this region yet.'
    };
  });
  if (typeof KHARIF_CROPS !== 'undefined') KHARIF_CROPS.splice(0, KHARIF_CROPS.length, ...rows.filter(c => /kharif/i.test(cropSeason(c.name))));
  if (typeof RABI_CROPS !== 'undefined') RABI_CROPS.splice(0, RABI_CROPS.length, ...rows.filter(c => /rabi/i.test(cropSeason(c.name))));

  function clearObject(obj) { if (!obj) return; Object.keys(obj).forEach(k => delete obj[k]); }
  clearObject(PEST_DEFAULTS); clearObject(FERT_DEFAULTS); clearObject(IRR_DEFAULTS);
  clearObject(CROP_STAGE_TASKS);

  catalog.forEach(c => {
    const schedule = FARM_KB.scheduleFor(c.knowledgeId);
    const local = !!(schedule && schedule.locallyApplicable);
    const operationRecord = FARM_KB.operationTemplate(c.knowledgeId);
    CROP_STAGE_TASKS[c.name] = FARM_OPERATIONS.cycleTemplates(operationRecord, schedule);
    if (local) {
      const tasks = schedule.tasks || [];
      FERT_DEFAULTS[c.name] = tasks.filter(t => t.kind === 'fertilizer').map(t => ({stage:`Day ${t.from}${t.to !== t.from ? `–${t.to}` : ''}`,fert:t.title,qty:'Confirm from current soil test and local guidance',price:0}));
      IRR_DEFAULTS[c.name] = tasks.filter(t => t.kind === 'irrigation').map(t => ({day:Number(t.from) || 0,action:t.title}));
    }
    const thresholds = FARM_KB.getThresholds(c.knowledgeId).filter(t => FARM_KB.regionMatches(t.region, FARM_KB.regionContext()));
    if (thresholds.length) PEST_DEFAULTS[c.name] = thresholds.map(t => ({
      pest:t.pest_name, stage:(t.crop_stage || []).join(', ') || 'Stage-specific sampling required',
      chemical:'No treatment preselected. Scout and confirm the local threshold first.',
      dose:'Use only a locally registered product label if action is justified.', price:0,
      region:t.source_region, status:t.status, sourceIds:t.sources || []
    }));
  });
}
function cropSeason(name) {
  const c = FARM_KB.getCropRecord(name);
  return c && c.calendar_template && c.calendar_template.season || '';
}

afmInstallCropDefaults();
afmNormalizeSupportedCrops();
window.AFM_SUPPORTED_CROPS = AFM_SUPPORTED_CROPS;
window.afmCanonicalCrop = afmCanonicalCrop;
window.afmIsSupportedCrop = afmIsSupportedCrop;
window.afmSupportedCropCatalog = afmSupportedCropCatalog;
window.afmEnsureCropRecord = afmEnsureCropRecord;
window.afmNormalizeSupportedCrops = afmNormalizeSupportedCrops;

// AUDIT: record every delete on the farm-ledger side (Khata logs its own deletes)
// Wraps each delete function: snapshot the record, run the original (it may be cancelled
// at the confirm() prompt), and log only if the record is really gone afterwards.
// ================================================================
(function installDeleteAudit() {
  const MAP = {
    deleteAct:'activities', deleteSettlement:'settlements', deleteHarvestDist:'harvestDist', deleteHarvestLog:'harvestLogs',
    deleteSacHarvest:'harvestSacLogs', deleteCottonPicking:'cottonPickings', deleteCottonPickerPayment:'cottonPickerPayments',
    deleteCycle:'cycles', deleteField:'fields', deletePartner:'partners', deleteCrop:'crops', deleteInventoryItem:'inventory',
    deleteTubewell:'tubewells', deleteTwLog:'tubewellLogs'
  };
  Object.keys(MAP).forEach(fn => {
    const orig = window[fn];
    if(typeof orig !== 'function') return;
    window[fn] = function() {
      const id = arguments[0], key = MAP[fn];
      const before = (S[key] || []).find(r => r && r.id === id);
      const out = orig.apply(this, arguments);
      try {
        if(before && !(S[key] || []).some(r => r && r.id === id)) {
          recordAuditTrail(key, id, 'delete', before, null);
          save();
        }
      } catch(_) { typeof afmLogHandled === 'function' && afmLogHandled('app:installDeleteAudit', _); }
      return out;
    };
  });
})();


// Handled errors: places that used to swallow a failure silently now record it here. Quiet (no toast), de-duplicated for a minute,
// and shown in the same error log as uncaught errors.
const _afmHandledSeen = Object.create(null);
function afmLogHandled(where, err) {
  try {
    const msg = String((err && err.message) || err || 'unknown error');
    const sig = where + '|' + msg, now = Date.now();
    if(now - (_afmHandledSeen[sig] || 0) < 60000) return;
    _afmHandledSeen[sig] = now;
    const log = JSON.parse(localStorage.getItem('afm_error_log') || '[]');
    log.unshift({ at: new Date().toISOString(), kind: 'handled', msg: msg.slice(0, 300), where: String(where || '').slice(0, 200) });
    localStorage.setItem('afm_error_log', JSON.stringify(log.slice(0, 50)));
  } catch(_) { /* logging must never throw */ }
}

// ================================================================
// ERROR LOG - uncaught errors are kept locally (last 50) so a failure can be diagnosed instead of vanishing
// ================================================================
(function installErrorLog() {
  const KEY = 'afm_error_log';
  let lastToast = 0;
  function push(kind, msg, where) {
    try {
      const log = JSON.parse(localStorage.getItem(KEY) || '[]');
      log.unshift({ at: new Date().toISOString(), kind, msg: String(msg).slice(0, 300), where: String(where || '').slice(0, 200) });
      localStorage.setItem(KEY, JSON.stringify(log.slice(0, 50)));
    } catch(_) { /* non-critical: ignored */ }
    if(Date.now() - lastToast > 15000) { lastToast = Date.now(); try { toast('⚠️ Something went wrong. Your data is safe - details saved in the error log.'); } catch(_) { /* non-critical: ignored */ } }
  }
  window.addEventListener('error', e => push('error', e.message, (e.filename || '').split('/').pop() + ':' + e.lineno));
  window.addEventListener('unhandledrejection', e => push('promise', (e.reason && e.reason.message) || e.reason, ''));
  window.afmErrorLogText = function() {
    try { return JSON.parse(localStorage.getItem(KEY) || '[]').map(r => `${r.at} [${r.kind}] ${r.msg} ${r.where}`).join('\n') || 'No errors recorded.'; }
    catch(_) { return 'Error log unreadable.'; }
  };
  window.afmCopyErrorLog = function() {
    const t = window.afmErrorLogText();
    if(navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(() => toast('Error log copied'), () => alert(t));
    else alert(t);
  };
})();
