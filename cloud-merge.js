// Villicus shared-farm merge. Pure functions: no DOM, no network, no app globals, so it can be unit-tested in Node.
//
// Two partners edit the same farm on different phones. Instead of "pick one whole copy and discard the other", the
// app keeps the BASE (what both sides last agreed on) and compares each record in LOCAL (this device) and REMOTE
// (the cloud) against it:
//   - changed on one side only            -> that change is kept (no question asked)
//   - added on one side                   -> kept
//   - deleted on one side, untouched on the other -> deleted
//   - edited on both sides differently, or edited on one side and deleted on the other -> a CONFLICT the user decides
// Records are matched by id and are never merged field-by-field: a settlement payment or sale is one unit, so two
// half-edits can never combine into an amount nobody entered.
// Without a base (first sync after this update, or another device) nothing is ever deleted: records that exist on
// either side are kept, and only records that differ on both sides are conflicts.
const AFM_MERGE = (() => {
  // Local-only bookkeeping that must never be merged or compared.
  const LOCAL_ONLY_KEYS = new Set(['dataMeta']);
  // Append-only logs: the union of both sides, never a conflict (cloud wins if the same id differs).
  const UNION_PATHS = new Set(['farm.auditTrail']);
  // Counters that only ever grow: take the larger value instead of flagging a conflict.
  const MAX_PATHS = new Set(['farm.harvestSacSeq.nextNo']);
  // Photo payloads differ between a device (storeKey) and the cloud (inline dataUrl) without being an edit.
  const PHOTO_KEYS = new Set(['dataUrl', 'storeKey']);

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const hasId = r => isObj(r) && r.id !== undefined && r.id !== null && String(r.id) !== '';

  function canon(value, parentKey) {
    if (value === undefined) return 'undefined';
    if (Array.isArray(value)) return '[' + value.map(v => canon(v, parentKey)).join(',') + ']';
    if (isObj(value)) {
      const keys = Object.keys(value).filter(k => value[k] !== undefined && !(parentKey === 'attachments' && PHOTO_KEYS.has(k))).sort();
      return '{' + keys.map(k => JSON.stringify(k) + ':' + canon(value[k], k)).join(',') + '}';
    }
    return JSON.stringify(value);
  }
  const same = (a, b) => canon(a) === canon(b);
  const clone = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));

  function labelOf(record, collection) {
    if (!isObj(record)) return String(collection);
    const pick = ['name', 'title', 'label', 'desc', 'description', 'note', 'text', 'crop', 'partyName', 'party', 'sacNo', 'lotNo']
      .map(k => record[k]).find(v => typeof v === 'string' && v.trim());
    const amount = record.amount ?? record.total ?? record.cost ?? record.qty;
    const date = record.date || record.at || '';
    return [pick ? String(pick).trim().slice(0, 60) : '', amount !== undefined && amount !== '' ? String(amount) : '', date ? String(date).slice(0, 10) : '']
      .filter(Boolean).join(' · ') || ('#' + String(record.id || '').slice(-6));
  }

  function merge(base, local, remote, choices = {}) {
    const changes = [];     // {side:'cloud'|'device', path, id, op, label} — what each side contributed
    const conflicts = [];   // {key, path, id, kind, label, local, remote, base}
    const noBase = !isObj(base);

    function note(side, path, id, op, record) { changes.push({ side, path, id: id === null ? '' : String(id), op, label: labelOf(record, path) }); }
    function conflict(path, id, kind, lVal, rVal, bVal, label) {
      const key = path + (id === null ? '' : '#' + id);
      const c = { key, path, id: id === null ? '' : String(id), kind, label: label || labelOf(lVal !== undefined ? lVal : rVal, path), local: lVal, remote: rVal, base: bVal };
      conflicts.push(c);
      const choice = choices[key];
      return choice === 'remote' ? rVal : lVal;           // unresolved previews as "keep mine"; callers refuse to apply them
    }

    // Records matched by id.
    function mergeRecords(path, b, l, r) {
      const bMap = new Map((Array.isArray(b) ? b : []).filter(hasId).map(x => [String(x.id), x]));
      const lArr = Array.isArray(l) ? l : [], rArr = Array.isArray(r) ? r : [];
      const lMap = new Map(lArr.filter(hasId).map(x => [String(x.id), x]));
      const rMap = new Map(rArr.filter(hasId).map(x => [String(x.id), x]));
      const order = [...lMap.keys(), ...[...rMap.keys()].filter(id => !lMap.has(id))];
      const union = UNION_PATHS.has(path);
      const out = [];
      for (const id of order) {
        const bv = bMap.get(id), lv = lMap.get(id), rv = rMap.get(id);
        if (lv !== undefined && rv !== undefined) {
          if (same(lv, rv)) { out.push(lv); continue; }
          if (union) { out.push(rv); continue; }
          const lChanged = bv === undefined || !same(bv, lv), rChanged = bv === undefined || !same(bv, rv);
          if (bv !== undefined && lChanged && !rChanged) { out.push(lv); note('device', path, id, 'changed', lv); }
          else if (bv !== undefined && rChanged && !lChanged) { out.push(rv); note('cloud', path, id, 'changed', rv); }
          else out.push(conflict(path, id, 'edited on both', lv, rv, bv));
        } else if (lv !== undefined) {                       // missing in the cloud copy
          if (bv === undefined) { out.push(lv); note('device', path, id, 'added', lv); }
          else if (same(bv, lv)) note('cloud', path, id, 'removed', bv);
          else { const v = conflict(path, id, 'edited here, deleted in cloud', lv, undefined, bv); if (v !== undefined) out.push(v); }
        } else {                                              // missing on this device
          if (bv === undefined) { out.push(rv); note('cloud', path, id, 'added', rv); }
          else if (same(bv, rv)) note('device', path, id, 'removed', bv);
          else { const v = conflict(path, id, 'deleted here, edited in cloud', undefined, rv, bv); if (v !== undefined) out.push(v); }
        }
      }
      return out;
    }

    function mergeValue(path, b, l, r) {
      if (same(l, r)) return l;
      if (MAX_PATHS.has(path) && typeof l === 'number' && typeof r === 'number') return Math.max(l, r);
      if (!noBase || b !== undefined) {
        const lChanged = !same(b, l), rChanged = !same(b, r);
        if (lChanged && !rChanged) { note('device', path, null, l === undefined ? 'removed' : 'changed', { name: path.split('.').pop() }); return l; }
        if (rChanged && !lChanged) { note('cloud', path, null, r === undefined ? 'removed' : 'changed', { name: path.split('.').pop() }); return r; }
      } else {
        if (l === undefined) { note('cloud', path, null, 'added', { name: path.split('.').pop() }); return r; }
        if (r === undefined) { note('device', path, null, 'added', { name: path.split('.').pop() }); return l; }
      }
      return conflict(path, null, 'changed on both', l, r, b, path.split('.').pop());
    }

    function mergeAny(path, b, l, r) {
      if (same(l, r)) return l;
      // A whole farm section missing on one side means that side runs an older app version, not that it was deleted.
      if (path.split('.').length === 2 && path.startsWith('farm.') && (l === undefined || r === undefined)) return l === undefined ? r : l;
      if (Array.isArray(l) || Array.isArray(r)) {
        const arrays = [b, l, r].filter(x => x !== undefined && x !== null);
        const idArrays = arrays.length && arrays.every(a => Array.isArray(a) && a.every(hasId));
        const bothEmptyish = (Array.isArray(l) ? l : []).length + (Array.isArray(r) ? r : []).length === 0;
        if (idArrays || bothEmptyish) return mergeRecords(path, b, l, r);
        return mergeValue(path, b, l, r);                     // arrays without ids (rare) are compared as a whole
      }
      if (isObj(l) && isObj(r) && (b === undefined || isObj(b))) {
        const out = {};
        const keys = new Set([...Object.keys(l), ...Object.keys(r), ...(isObj(b) ? Object.keys(b) : [])]);
        for (const k of keys) {
          if (path === 'farm' && LOCAL_ONLY_KEYS.has(k)) { if (l[k] !== undefined) out[k] = l[k]; continue; }
          const v = mergeAny(path + '.' + k, isObj(b) ? b[k] : undefined, l[k], r[k]);
          if (v !== undefined) out[k] = v;
        }
        return out;
      }
      return mergeValue(path, b, l, r);
    }

    const merged = {};
    for (const section of new Set([...Object.keys(local || {}), ...Object.keys(remote || {})])) {
      if (section === 'schema') { merged.schema = (local && local.schema) || (remote && remote.schema); continue; }
      const v = mergeAny(section, noBase ? undefined : base[section], local ? local[section] : undefined, remote ? remote[section] : undefined);
      if (v !== undefined) merged[section] = v;
    }

    const unresolved = conflicts.filter(c => choices[c.key] !== 'local' && choices[c.key] !== 'remote');
    return { merged, changes, conflicts, unresolved, noBase };
  }

  // Short "field: mine → theirs" lines for the review screen.
  function describeDifference(c) {
    const short = v => { const s = v === undefined ? '(none)' : typeof v === 'object' ? JSON.stringify(v) : String(v); return s.length > 48 ? s.slice(0, 45) + '…' : s; };
    if (!isObj(c.local) || !isObj(c.remote)) {
      if (c.local === undefined) return ['Deleted on this device'];
      if (c.remote === undefined) return ['Deleted in the cloud copy'];
      return ['Mine: ' + short(c.local) + ' · Cloud: ' + short(c.remote)];
    }
    const keys = [...new Set([...Object.keys(c.local), ...Object.keys(c.remote)])]
      .filter(k => !(k === 'attachments') && !same(c.local[k], c.remote[k]));
    return keys.slice(0, 6).map(k => k + ': ' + short(c.local[k]) + ' → ' + short(c.remote[k])).concat(keys.length > 6 ? ['…and ' + (keys.length - 6) + ' more fields'] : []);
  }

  // Remove photo payloads so the saved base stays small (photos are not compared, see PHOTO_KEYS).
  function stripPhotoData(envelope) {
    const copy = clone(envelope);
    for (const a of (copy && copy.farm && copy.farm.activities) || []) {
      for (const x of (a && a.attachments) || []) { delete x.dataUrl; delete x.storeKey; }
    }
    return copy;
  }

  return { merge, describeDifference, stripPhotoData, labelOf };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = AFM_MERGE;
