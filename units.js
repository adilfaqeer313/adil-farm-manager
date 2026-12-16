/*
 * Villicus units & conversions.
 *
 * One farm-wide list of units. Each unit has a type (weight | volume | count) and a factor:
 * how many BASE units of that type it equals. Base units are kg, litre and piece.
 *   1 maund = 40 kg    1 bag = 50 kg    1 bottle = 0.5 litre    1 dozen = 12 piece
 *
 * Stock, cost per unit, purchase ledger and price history always stay in the item's own base unit.
 * A unit chosen while entering a quantity is converted on save and kept only as a display label.
 * Built-in units keep their name and type, but a farm can change the size of one (a local bag may be 40 kg), stored in
 * S.unitOverrides. Any unit can be renamed: built-in names live in S.unitRenames, custom units keep the name on the unit itself and
 * remember former names so older stock records still resolve. Custom units live in S.customUnits. Records keep the factor they were saved with, so changing a size
 * never rewrites history.
 */
const UNITS = (() => {
  const BASES = { weight: 'kg', volume: 'litre', count: 'piece' };
  const TYPES = Object.keys(BASES);
  const TYPE_LABEL = { weight: 'Weight', volume: 'Volume', count: 'Count' };
  const BUILTIN = [
    { id: 'kg', name: 'kg', type: 'weight', factor: 1 },
    { id: 'g', name: 'g', type: 'weight', factor: 0.001 },
    { id: 'maund', name: 'maund', type: 'weight', factor: 40 },
    { id: 'bag', name: 'bag', type: 'weight', factor: 50 },
    { id: 'litre', name: 'litre', type: 'volume', factor: 1 },
    { id: 'ml', name: 'ml', type: 'volume', factor: 0.001 },
    { id: 'bottle', name: 'bottle', type: 'volume', factor: 0.5 },
    { id: 'tin', name: 'tin', type: 'volume', factor: 5 },
    { id: 'piece', name: 'piece', type: 'count', factor: 1 },
    { id: 'dozen', name: 'dozen', type: 'count', factor: 12 },
  ].map(u => Object.freeze({ ...u, builtin: true }));
  // Words people already type in the old free-text stock unit field.
  const ALIASES = { kgs: 'kg', kilogram: 'kg', kilograms: 'kg', gram: 'g', grams: 'g', gm: 'g', maunds: 'maund', mnd: 'maund', bags: 'bag',
    l: 'litre', ltr: 'litre', liter: 'litre', liters: 'litre', litres: 'litre', millilitre: 'ml', milliliter: 'ml', bottles: 'bottle', tins: 'tin',
    pcs: 'piece', pc: 'piece', pieces: 'piece', unit: 'piece', units: 'piece', each: 'piece', dozens: 'dozen' };
  const FU_PREFIX = 'fu:';   // id prefix a farm unit gets inside an item's unit list

  const num = v => { const n = Number(v); return Number.isFinite(n) && String(v ?? '').trim() !== '' ? n : null; };
  const round = (n, d = 6) => Math.round(Number(n) * Math.pow(10, d)) / Math.pow(10, d);
  const norm = s => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  const stateOf = s => s || (typeof S !== 'undefined' ? S : null);
  const makeId = () => 'cu-' + (typeof uid === 'function' ? uid() : Date.now().toString(36) + Math.random().toString(36).slice(2, 7));

  function ensureState(s) {
    s = stateOf(s); if (!s) return null;
    if (!Array.isArray(s.customUnits)) s.customUnits = [];
    if (!s.unitOverrides || typeof s.unitOverrides !== 'object' || Array.isArray(s.unitOverrides)) s.unitOverrides = {};
    if (!s.unitRenames || typeof s.unitRenames !== 'object' || Array.isArray(s.unitRenames)) s.unitRenames = {};
    return s;
  }
  function getUnits(s) {
    const st = ensureState(s);
    const builtin = BUILTIN.map(b => {
      const f = st && num(st.unitOverrides[b.id]), rn = st && String(st.unitRenames[b.id] ?? '').trim();
      let u = f > 0 && !isBase(b) ? { ...b, factor: f, overridden: true } : b;
      if (rn && rn !== b.name) u = { ...u, name: rn, renamed: true, defaultName: b.name };
      return u;
    });
    return [...builtin, ...(st ? st.customUnits : [])];
  }
  function isBase(u) { return u.factor === 1 && BASES[u.type] === u.id; }
  function getUnit(idOrName, s) {
    const key = norm(idOrName); if (!key) return null;
    const all = getUnits(s);
    return all.find(u => u.id === idOrName) || all.find(u => norm(u.name) === key) || all.find(u => u.id === ALIASES[key])
      || all.find(u => Array.isArray(u.formerNames) && u.formerNames.some(n => norm(n) === key)) || null;
  }

  // ---- validation / add / edit / delete --------------------------------------------------------------
  function check(input, s, selfId) {
    const name = String(input?.name ?? '').trim(), type = input?.type, factor = num(input?.factor);
    if (!name) return 'Enter a unit name.';
    if (name.length > 30) return 'Unit name is too long (30 characters at most).';
    if (!TYPES.includes(type)) return 'Choose weight, volume or count.';
    if (!(factor > 0) || !Number.isFinite(factor)) return `Enter how many ${BASES[type]} one ${name} equals (more than zero).`;
    if (getUnits(s).some(u => u.id !== selfId && (norm(u.name) === norm(name) || ALIASES[norm(name)] === u.id || (u.builtin && norm(u.id) === norm(name)) || (u.formerNames || []).some(n => norm(n) === norm(name)))))
      return `A unit called "${name}" already exists. Use a more specific name, such as "25 kg bag".`;
    return '';
  }
  function addUnit(input, s) {
    const st = ensureState(s); const error = check(input, st);
    if (error) return { ok: false, error };
    const unit = { id: makeId(), name: String(input.name).trim(), type: input.type, factor: round(num(input.factor)) };
    st.customUnits.push(unit);
    return { ok: true, unit };
  }
  function usageOf(id, s) {
    const st = ensureState(s) || {}; const fid = FU_PREFIX + id; const where = [];
    if ((st.inventory || []).some(i => (i.allowedUnits || []).includes(id) || (i.moves || []).some(m => m.enteredUnitId === id))) where.push('inventory items');
    if ((st.inputCatalog || []).some(i => (i.allowedUnits || []).includes(id))) where.push('purchase catalogue');
    if ((st.inputPurchases || []).some(p => p.unitId === fid)) where.push('purchases');
    if ((st.activities || []).some(a => a.inventoryUse?.unitId === id)) where.push('stock use');
    return where;
  }
  // Records keep a unit as display text ("bag"), with the factor stored beside it. On a rename, move that text everywhere it is shown
  // so stock, purchases, stock use and Khata read the same. Market quote units (quoteUnit, marketUnit and price-book entries) are
  // deliberately left alone: they are the key the app uses to match a purchase rate with a market quote.
  function renameEverywhere(st, oldName, newName) {
    const from = norm(oldName); if (!from || from === norm(newName)) return;
    const swap = (o, k) => { if (o && typeof o[k] === 'string' && norm(o[k]) === from) o[k] = newName; };
    (st.inventory || []).forEach(i => { swap(i, 'unit'); (i.moves || []).forEach(m => swap(m, 'enteredUnit')); });
    (st.inputCatalog || []).forEach(c => {
      if (!c.quoteUnit && norm(c.baseUnit) === from) c.quoteUnit = c.baseUnit;   // keep the quote key as it was
      swap(c, 'baseUnit'); (c.units || []).forEach(u => swap(u, 'label'));
    });
    (st.inputPurchases || []).forEach(p => { swap(p, 'unitLabel'); swap(p, 'baseUnit'); });
    (st.activities || []).forEach(a => {
      if (a.inventoryUse) { swap(a.inventoryUse, 'unit'); swap(a.inventoryUse, 'enteredUnit'); }
      if (a.inputPurchaseId || a.inputPurchaseDetails) { swap(a, 'itemUnit'); swap(a.inputPurchaseDetails, 'unit'); }
    });
    (st.khataEntries || []).forEach(e => { if (e.mode === 'goods') swap(e, 'unit'); });
  }
  function updateUnit(id, patch, s) {
    const st = ensureState(s); const u = st.customUnits.find(x => x.id === id);
    const built = BUILTIN.find(b => b.id === id);
    const wantsName = patch.name !== undefined && patch.name !== null;
    if (built) {   // name can always change; only the size of a non-base built-in can change
      const current = getUnit(id, st), base = isBase(built);
      const newName = wantsName ? String(patch.name).trim() : current.name;
      let factor = current.factor;
      if (!base && patch.factor !== undefined && patch.factor !== null) {
        factor = num(patch.factor);
        if (!(factor > 0)) return { ok: false, error: `Enter how many ${BASES[built.type]} one ${newName} equals (more than zero).` };
      } else if (base && num(patch.factor) !== null && num(patch.factor) !== 1) return { ok: false, error: `${current.name} is the base unit for ${built.type} and is fixed at 1.` };
      const error = check({ name: newName, type: built.type, factor }, st, id); if (error) return { ok: false, error };
      if (!base) { if (factor === built.factor) delete st.unitOverrides[id]; else st.unitOverrides[id] = round(factor); }
      if (newName !== current.name) renameEverywhere(st, current.name, newName);
      if (newName === built.name) delete st.unitRenames[id]; else st.unitRenames[id] = newName;
      return { ok: true, unit: getUnit(id, st) };
    }
    if (!u) return { ok: false, error: 'Unit not found.' };
    const next = { name: patch.name ?? u.name, type: patch.type ?? u.type, factor: patch.factor ?? u.factor };
    const error = check(next, st, id); if (error) return { ok: false, error };
    if (next.type !== u.type && usageOf(id, st).length) return { ok: false, error: `This unit is already used in ${usageOf(id, st).join(', ')}, so its type cannot change.` };
    const oldName = u.name, newName = String(next.name).trim();
    if (norm(oldName) !== norm(newName)) {
      u.formerNames = [...new Set([...(u.formerNames || []), oldName])].filter(n => norm(n) !== norm(newName));
      renameEverywhere(st, oldName, newName);
    }
    u.name = newName; u.type = next.type; u.factor = round(num(next.factor));
    return { ok: true, unit: u };
  }
  function deleteUnit(id, s) {
    const st = ensureState(s); const i = st.customUnits.findIndex(x => x.id === id);
    if (i < 0) return { ok: false, error: BUILTIN.some(b => b.id === id) ? 'Built-in units cannot be deleted.' : 'Unit not found.' };
    const used = usageOf(id, st);
    if (used.length) return { ok: false, error: `This unit is used in ${used.join(', ')} and cannot be deleted.` };
    st.customUnits.splice(i, 1);
    return { ok: true };
  }

  // ---- conversion ------------------------------------------------------------------------------------
  function typeOfBase(baseText, s) { const u = getUnit(baseText, s); return u ? u.type : null; }
  function convert(qty, fromId, toId, s) {
    const a = getUnit(fromId, s), b = getUnit(toId, s), q = num(qty);
    if (!a || !b || q === null) return null;
    if (a.type !== b.type) return null;              // never convert weight into volume or count
    return round(q * a.factor / b.factor);
  }
  function toBase(qty, unitId, s) { const u = getUnit(unitId, s), q = num(qty); return u && q !== null ? round(q * u.factor) : null; }
  function fromBase(qty, unitId, s) { const u = getUnit(unitId, s), q = num(qty); return u && q !== null ? round(q / u.factor) : null; }
  function formatQty(baseQty, preferredUnitId, s) {
    const u = getUnit(preferredUnitId, s) || getUnit('kg', s); const q = num(baseQty);
    if (q === null) return '';
    const v = round(q / u.factor, 3);
    return `${v.toLocaleString('en-US', { maximumFractionDigits: 3 })} ${u.name}`;
  }

  // ---- units offered for one item --------------------------------------------------------------------
  // baseText is the item's own stock unit ("kg", "litre", "bag"...). allowed is the item's optional list of
  // farm unit ids (undefined = every farm unit of the same type). Factors are relative to the item's base unit.
  function unitsForBase(baseText, s, allowed) {
    const base = getUnit(baseText, s); if (!base) return [];
    return getUnits(s)
      .filter(u => u.type === base.type && u.id !== base.id && (!Array.isArray(allowed) || allowed.includes(u.id)))
      .map(u => ({ id: FU_PREFIX + u.id, farmUnitId: u.id, label: u.name, factor: round(u.factor / base.factor) }));
  }
  // The item's own list (kept as is) plus farm units that add something new (different name and different size).
  function mergeItemUnits(ownUnits, baseText, s, allowed) {
    const own = Array.isArray(ownUnits) ? ownUnits.slice() : [];
    const seen = new Set(own.map(u => norm(u.label))), sizes = new Set(own.map(u => String(round(u.factor, 6))));
    unitsForBase(baseText, s, allowed).forEach(u => {
      if (seen.has(norm(u.label)) || sizes.has(String(round(u.factor, 6)))) return;
      own.push(u); seen.add(norm(u.label)); sizes.add(String(round(u.factor, 6)));
    });
    return own;
  }

  // ---- migration: old single "purchase pack" becomes a farm unit -------------------------------------
  function migrate(s) {
    const st = ensureState(s); if (!st) return false; let changed = false;
    (st.inventory || []).forEach(inv => {
      const label = String(inv.purchaseUnitLabel || inv.packLabel || '').trim(), factor = num(inv.purchaseUnitFactor ?? inv.packFactor);
      const base = getUnit(inv.unit, st);
      if (!label || !(factor > 0) || !base) return;
      const size = round(factor * base.factor);
      if (getUnits(st).some(u => u.type === base.type && Math.abs(u.factor - size) < 1e-9)) return;   // already covered
      if (check({ name: label, type: base.type, factor: size }, st)) return;                               // name clash: leave it, item still has its own pack
      st.customUnits.push({ id: makeId(), name: label, type: base.type, factor: size, fromPack: true }); changed = true;
    });
    return changed;
  }

  // ---- Master Data > Units tab -------------------------------------------------------------------------------
  const escape = v => (typeof esc === 'function' ? esc(v) : String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  const quote = v => (typeof jsq === 'function' ? jsq(v) : JSON.stringify(String(v ?? '')));
  const fmtFactor = n => Number(n).toLocaleString('en-US', { maximumFractionDigits: 6 });
  const line = u => `1 ${escape(u.name)} = ${fmtFactor(u.factor)} ${BASES[u.type]}`;

  function settingsHtml() {
    const rows = TYPES.map(t => {
      const list = getUnits().filter(u => u.type === t).map(u => `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 0;border-bottom:1px solid var(--g1)">
        <div><b>${escape(u.name)}</b><div class="sub">${line(u)}${u.builtin ? ((u.overridden ? ' · built-in, size changed' : ' · built-in') + (u.renamed ? ` · renamed from ${escape(u.defaultName)}` : '')) : ''}</div></div>
        <div style="display:flex;gap:6px"><button class="edit-btn" onclick="UNITS.openModal(${quote(u.id)})">Edit</button>${u.builtin ? '' : `<button class="del-btn" onclick="UNITS.remove(${quote(u.id)})" aria-label="Delete unit">🗑</button>`}</div>
      </div>`).join('');
      return `<div  class="u-mt-10"><div style="font-size:12px;font-weight:700;color:var(--g4);text-transform:uppercase">${TYPE_LABEL[t]} · base unit ${BASES[t]}</div>${list}</div>`;
    }).join('');
    return `<div class="settings-card" style="margin:0 12px 12px"><div class="settings-card-title">📏 Units &amp; conversions</div>
      <div class="sub">One farm-wide list. Pick any of these when you buy, restock or use stock. Everything is stored in the item's base unit, so quantities and prices stay consistent.</div>
      ${rows}<button class="btn-p mt8" onclick="UNITS.openModal()">＋ Add unit</button></div>`;
  }
  function renderSettings(hostId = 'mgmt-content') { const el = document.getElementById(hostId); if (el) el.innerHTML = settingsHtml(); }
  function refreshViews() {
    if (document.getElementById('mgmt-tab-units')?.classList.contains('active')) renderSettings('mgmt-content');
    try { if (typeof renderInventory === 'function') renderInventory(); } catch (e) { console.error(e); }
  }
  function openModal(id) {
    const u = id ? getUnits().find(x => x.id === id) : null;
    const locked = !!u?.builtin;            // type of a built-in never changes
    const sizeLocked = !!u && isBase(u);    // base units stay at 1
    const body = document.getElementById('generic-modal-body'); if (!body) return;
    document.getElementById('generic-modal-title').textContent = u ? 'Edit unit' : 'Add unit';
    body.innerHTML = `<div class="fg"><label class="fl">Unit name</label><input class="fi" id="un-name" value="${escape(u?.name || '')}" placeholder="e.g. 25 kg bag, tin, trolley"></div>
      <div class="frow"><div class="fg"><label class="fl">Type</label><select class="fsel" id="un-type" ${locked ? 'disabled' : ''} onchange="UNITS.onTypeChange()">${TYPES.map(t => `<option value="${t}" ${(u?.type || 'weight') === t ? 'selected' : ''}>${TYPE_LABEL[t]}</option>`).join('')}</select></div>
      <div class="fg"><label class="fl" id="un-factor-label">Equals how many kg</label><input class="fi" id="un-factor" type="number" inputmode="decimal" min="0" step="any" ${sizeLocked ? 'disabled' : ''} value="${u ? escape(u.factor) : ''}" oninput="UNITS.onTypeChange()"></div></div>
      <div class="sub" id="un-preview"></div>
      <button class="btn-p mt8" onclick="UNITS.save(${quote(u?.id || '')})">💾 Save unit</button><button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
    document.getElementById('generic-modal').classList.remove('hidden'); onTypeChange();
  }
  function onTypeChange() {
    const t = document.getElementById('un-type')?.value || 'weight', label = document.getElementById('un-factor-label'), pv = document.getElementById('un-preview');
    if (label) label.textContent = `Equals how many ${BASES[t]}`;
    const name = document.getElementById('un-name')?.value.trim() || 'unit', f = num(document.getElementById('un-factor')?.value);
    if (pv) pv.textContent = f > 0 ? `1 ${name} = ${fmtFactor(f)} ${BASES[t]}` : '';
  }
  function save(id) {
    const input = { name: document.getElementById('un-name')?.value, type: document.getElementById('un-type')?.value, factor: document.getElementById('un-factor')?.value };
    if (id && BUILTIN.some(b => b.id === id)) { input.type = undefined; if (isBase(BUILTIN.find(b => b.id === id))) input.factor = undefined; }
    const r = id ? updateUnit(id, input) : addUnit(input);
    if (!r.ok) { if (typeof toast === 'function') toast('⚠️ ' + r.error); return; }
    window.save && window.save();
    if (typeof closeGenericModal === 'function') closeGenericModal();
    refreshViews(); if (typeof toast === 'function') toast(id ? '✅ Unit updated' : '✅ Unit added');
  }
  function remove(id) {
    const u = getUnit(id); if (!u || u.builtin) return;
    if (typeof confirm === 'function' && !confirm(`Delete the unit "${u.name}"?`)) return;
    const r = deleteUnit(id);
    if (!r.ok) { if (typeof toast === 'function') toast('⚠️ ' + r.error); return; }
    window.save && window.save(); refreshViews(); if (typeof toast === 'function') toast('Unit deleted');
  }

  // ---- reusable checkbox list for an item's allowed units (used by the inventory form) ---------------
  function allowedPickerHtml(baseText, allowed, idPrefix = 'iv-unit-opt') {
    const list = unitsForBase(baseText);
    if (!list.length) return '<div class="sub">Type a stock unit such as kg, litre or piece to choose more units.</div>';
    return list.map(u => `<label style="display:inline-flex;align-items:center;gap:5px;margin:3px 10px 3px 0;font-size:12px"><input type="checkbox" data-farm-unit="${escape(u.farmUnitId)}" ${!Array.isArray(allowed) || allowed.includes(u.farmUnitId) ? 'checked' : ''}> ${escape(u.label)} <span class="sub">(${fmtFactor(u.factor)} ${escape(baseText)})</span></label>`).join('');
  }
  function readAllowed(hostId) {
    const boxes = [...document.querySelectorAll(`#${hostId} input[data-farm-unit]`)]; if (!boxes.length) return undefined;
    const picked = boxes.filter(b => b.checked).map(b => b.getAttribute('data-farm-unit'));
    return picked.length === boxes.length ? undefined : picked;   // all ticked = "everything", so new units appear automatically
  }

  return { BASES, TYPES, BUILTIN, getUnits, getUnit, addUnit, updateUnit, deleteUnit, usageOf, toBase, fromBase, convert, formatQty,
    typeOfBase, isBase, unitsForBase, mergeItemUnits, migrate, ensureState, FU_PREFIX,
    settingsHtml, renderSettings, openModal, onTypeChange, save, remove, allowedPickerHtml, readAllowed };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = UNITS;
