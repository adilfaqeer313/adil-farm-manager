'use strict';
// Integrity checks for the rice knowledge added in dataset 0.23.0, modelled on wheat-knowledge.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const db = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'knowledge', 'crop-intelligence-database', 'villicus-crop-knowledge.json'), 'utf8'));
const template = db.crops.find(c => c.id === 'rice').calendar_template;
const guide = db.field_guides.find(g => g.id === 'rice');
const moments = db.field_moments.filter(m => m.crop_id === 'rice');
const sourceIds = new Set([...db.external_sources.map(s => s.id), ...db.source_documents.map(s => s.source_id), ...db.local_sources.map(r => r[0])]);
const priceKeys = new Set(db.price_key_catalog.map(k => k.id));
const regionIds = new Set(db.regions.map(r => r.id));
const stageIds = new Set(guide.stages.map(s => s.id));
const added = db.external_sources.filter(s => ['2026-12-11', '2026-12-12', '2026-12-13'].includes(s.accessed) && (s.related_crops || []).join() === 'rice');

test('rice moments reference real sources, price keys, regions, stages and stories', () => {
  const storyIds = new Set(db.farmer_stories.map(s => s.id));
  assert.ok(moments.length >= 32);
  for (const m of moments) {
    for (const id of m.source_ids) assert.ok(sourceIds.has(id), `${m.id}: unknown source ${id}`);
    for (const id of m.price_keys || []) assert.ok(priceKeys.has(id), `${m.id}: unknown price key ${id}`);
    for (const id of m.region_ids) assert.ok(id === 'global' || id === '*' || regionIds.has(id), `${m.id}: unknown region ${id}`);
    for (const id of m.stage_ids) assert.ok(stageIds.has(id), `${m.id}: unknown stage ${id}`);
    if (m.story_id) assert.ok(storyIds.has(m.story_id), `${m.id}: unknown story ${m.story_id}`);
    assert.deepEqual(Object.keys(m.quality_screen).sort(), ['cost_saving', 'real_or_actual', 'relevant', 'reliable'], m.id);
  }
});

test('every rice stage has a prompt and none is crowded (Today shows one at random)', () => {
  for (const method of ['transplant', 'direct']) {
    for (const stage of guide.stages) {
      // soil-specific cards only join the rotation on matching fields
      const general = moments.filter(m => m.stage_ids.includes(stage.id) && !(m.region_ids || []).includes('PK-PB-CP')
        && m.salinity_class_ids.includes('*') && m.sodicity_class_ids.includes('*')
        && (!(m.establishment_methods || []).length || m.establishment_methods.includes(method)));
      assert.ok(general.length <= 5, `${stage.id} (${method}) has ${general.length} competing prompts`);
      if (method === 'transplant' || ['nursery', 'establish', 'tillering'].includes(stage.id)) assert.ok(general.length >= 1, `no ${method} prompt for ${stage.id}`);
    }
  }
});

test('every card says honestly which of its steps are not in the linked source', () => {
  const added = moments.filter(m => !['rice-safe-awd-small-strip', 'rice-postharvest-lot-quality', 'rice-nursery-notification-and-salt-float', 'rice-transplant-age-and-spacing', 'rice-zinc-and-salinity-check', 'rice-borer-and-leaffolder-scout', 'rice-booting-heading-heat-and-water', 'rice-planthopper-base-check', 'rice-preharvest-drain-and-shattering'].includes(m.id));
  assert.ok(added.length >= 23);
  for (const m of added) {
    const status = m.quality_screen.real_or_actual.status;
    if (status === 'partly_general_practice') {
      assert.ok((m.general_practice_steps || []).length >= 1, `${m.id}: no steps listed`);
      assert.ok(m.quality_screen.real_or_actual.note.includes(m.general_practice_steps[0]), m.id);
    } else assert.equal(status, 'documented_practice', m.id);
  }
});

test('decisions that expire are scoped to the stage where they still help', () => {
  const stagesOf = id => moments.find(m => m.id === id).stage_ids;
  for (const id of ['rice-nursery-seed-and-date', 'rice-dsr-field-prep-and-stale-seedbed', 'rice-dsr-sowing-date-depth-seed', 'rice-sodic-gypsum-before-puddling']) assert.deepEqual(stagesOf(id), ['nursery'], id);
  assert.deepEqual(stagesOf('rice-last-urea-timing'), ['panicle-initiation']);
});

test('guide anchors increase, reach back to the oldest nursery and fit the duration', () => {
  const days = guide.stages.map(s => s.start_day);
  assert.deepEqual(days, [...days].sort((a, b) => a - b));
  const start = id => guide.stages.find(s => s.id === id).start_day;
  assert.ok(start('nursery') <= -40);
  assert.ok(start('harvest') >= template.duration.min && start('harvest') <= template.duration.max);
});

test('direct-seeded calendar and timing model are present and consistent', () => {
  assert.ok(template.direct_seeded_tasks.length >= 4);
  for (const t of template.direct_seeded_tasks) assert.ok(t.from <= t.to, t.id);
  assert.equal(guide.timing_model.reference_maturity_days, 115);
  assert.ok(guide.timing_model.min_shift_days < 0 && guide.timing_model.max_shift_days > 0);
});

test('legacy rice values are kept beside the rebuilt cycle', () => {
  assert.match(template.legacy_variety_note, /1\.67x/);
  assert.equal(template.harvest.moisturePct, 14);
  assert.ok(template.harvest.legacy_rules.includes('Stop irrigation 10 days before harvest.'));
  const r2 = template.legacy_tasks.find(t => t.id === 'r-f2');
  assert.deepEqual([r2.from, r2.to], [55, 60]);
  assert.equal(template.legacy_stages.length, 5);
  assert.equal(template.duration.legacy_min, 100);
  const kisan = template.variety_table.find(v => v.name === 'Kisan Basmati');
  assert.equal(kisan.daysToRipen, '94');
  assert.equal(kisan.legacy_daysToRipen, '90-95');
});

test('the rebuilt task list covers the whole cycle with sources and real windows', () => {
  assert.ok(template.tasks.length >= 30);
  const kinds = new Set(template.tasks.map(t => t.kind));
  for (const kind of ['field', 'irrigation', 'fertilizer', 'harvest']) assert.ok(kinds.has(kind), kind);
  for (const t of template.tasks.concat(template.direct_seeded_tasks)) {
    assert.ok(t.from <= t.to, t.id);
    assert.ok(t.detail.length > 40, t.id);
    for (const id of t.src.split(', ')) assert.ok(sourceIds.has(id), `${t.id}: ${id}`);
  }
  const ids = template.tasks.map(t => t.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(template.tasks.some(t => t.from < -30), 'nursery tasks start before the nursery is sown');
  assert.ok(template.tasks.some(t => t.from >= 118), 'storage task');
  const stop = template.tasks.find(t => t.id === 'rice-i06');
  assert.ok(stop.from >= 95 && stop.to <= guide.stages.find(s => s.id === 'harvest').start_day);
});

test('cross-check records, playbooks and thresholds cite real sources', () => {
  for (const item of template.cross_check_2026_12) {
    assert.ok(item.finding && item.action_taken, item.id);
    for (const id of item.sources) assert.ok(sourceIds.has(id), `${item.id}: ${id}`);
  }
  for (const p of db.decision_playbooks.filter(p => p.crop_ids.includes('rice'))) for (const id of p.sources) assert.ok(sourceIds.has(id), `${p.id}: ${id}`);
  for (const e of db.economic_thresholds.filter(e => e.crop_id === 'rice')) for (const id of e.sources) assert.ok(sourceIds.has(id), `${e.id}: ${id}`);
});

test('added rice sources are graded, carry limits and have searchable text', () => {
  assert.ok(added.length >= 30);
  for (const s of added) {
    assert.ok(['A1', 'A2', 'A3', 'B1', 'C1'].includes(s.evidence), s.id);
    assert.ok(s.limit.length > 20, s.id);
    assert.match(s.url, /^https?:\/\//);
    assert.ok(db.source_documents.some(d => d.source_id === s.id), s.id);
  }
});

test('rice text carries no pesticide names, spray or foliar rates, or rupee values (dataset safety rule)', () => {
  const ids = new Set(added.map(s => s.id));
  const text = JSON.stringify([
    moments, added, db.source_claims.filter(c => ids.has(c.source_id)), template.cross_check_2026_12, template.no_go,
    template.seed_rate_note, template.zinc_note, template.seed_audit, template.fertilizer_plan_direct_seeded, template.fertilizer_plan_transplanted, template.no_go_direct_seeded, template.tasks, template.direct_seeded_tasks, template.fert_note, template.soil_note, db.decision_playbooks.filter(p => p.crop_ids.includes('rice') && p.region === 'PK-PB'),
  ]);
  assert.doesNotMatch(text, /imidacloprid|chlorantraniliprole|cartap|fipronil|carbofuran|pymetrozine|thiamethoxam|difenoconazole|tebuconazole|azoxystrobin|copper oxychloride|butachlor|machete|bispyribac|pendimethalin|fenoxaprop|virtako|nativo/i);
  assert.doesNotMatch(text, /\d+\s*(ml|g|gm|grams?|litres?|liters?)\s*(\/|per)\s*(acre|ha|kg of seed|l\b|litre)/i);
  assert.doesNotMatch(text, /\bRs\.?\s?\d|\bPKR\b|rupees?\s\d/i);
});

test('direct-seeded SOP is complete, neutral and carries the wrong-practice list', () => {
  const ids = template.direct_seeded_tasks.map(t => t.id);
  for (const id of ['rd-p1', 'rd-p2', 'rd-s1', 'rd-i0', 'rd-w1', 'rd-w2', 'rd-z1', 'rd-f2']) assert.ok(ids.includes(id), id);
  const days = id => template.direct_seeded_tasks.find(t => t.id === id);
  assert.ok(days('rd-p1').to <= -10 && days('rd-p1').from >= -20, 'pre-sowing irrigation about two weeks ahead');
  assert.ok(days('rd-w2').from === 18 && days('rd-w2').to === 22, 'post-emergence window 18-22 days after sowing');
  assert.ok(template.no_go_direct_seeded.length >= 8);
  assert.ok(template.sowing.direct.some(w => w.grade === 'avoid' && w.from === '05-02'));
  const direct = moments.filter(m => (m.establishment_methods || []).includes('direct'));
  assert.ok(direct.length >= 6);
  for (const m of direct) assert.doesNotMatch(m.do + m.why, /\b(must|should) (use|switch|adopt) direct/i, m.id);
  assert.ok(db.source_claims.some(c => c.source_id === 'pakistan-dsr-vs-transplant-2022'), 'the unfavourable direct-seeding result is stored too');
});

test('premium basmati is first-class: PK-1121 and the newer Rice Research Institute varieties', () => {
  const names = template.variety_table.map(v => v.name);
  for (const n of ['PK-1121 Aromatic', 'Sultan Super Basmati', 'Sona Super Basmati', 'Vital Super Basmati']) assert.ok(names.includes(n), n);
  assert.equal(template.variety_table.find(v => v.name === 'PK-1121 Aromatic').daysToRipen, '126');
  assert.ok(moments.some(m => m.id === 'rice-premium-basmati-grain-quality'));
});

test('budget library: fertilizer quantities follow the official bag rates and direct-seeded lines are optional', () => {
  const lib = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'knowledge', 'crop-intelligence-database', 'crop-operation-library.json'), 'utf8')).crops.rice;
  assert.equal(lib.budget_lines.find(b => b.id === 'rice-budget-08').dosePerAc, 1.5);
  assert.ok(lib.budget_lines.some(b => /SOP/.test(b.item)));
  const dsr = lib.budget_lines.filter(b => b.id.startsWith('rice-dsr-budget-'));
  assert.ok(dsr.length >= 8);
  for (const b of dsr) assert.ok(b.conditional && b.skipByDefault, b.id);
  assert.ok(lib.direct_seeded_tasks.length >= 14);
});

test('fertilizer plans add up: nutrient arithmetic matches the official bag rates', () => {
  const content = { DAP: [0.18, 0.46, 0], SOP: [0, 0, 0.5], Urea: [0.46, 0, 0] };
  for (const key of ['fertilizer_plan_direct_seeded', 'fertilizer_plan_transplanted']) {
    const plan = template[key];
    let n = 0, p = 0, k = 0, urea = 0;
    for (const row of plan.rows) {
      const [cn, cp, ck] = content[row.product.split(' ')[0]];
      assert.ok(Math.abs(row.N_kg - row.kg_per_acre * cn) < 0.5, `${key} ${row.product} N`);
      assert.ok(Math.abs(row.P2O5_kg - row.kg_per_acre * cp) < 0.5, `${key} ${row.product} P2O5`);
      assert.ok(Math.abs(row.K2O_kg - row.kg_per_acre * ck) < 0.5, `${key} ${row.product} K2O`);
      for (const id of row.sources) assert.ok(sourceIds.has(id), `${key}: ${id}`);
      n += row.N_kg; p += row.P2O5_kg; k += row.K2O_kg; if (row.product.startsWith('Urea')) urea += row.kg_per_acre;
    }
    assert.ok(Math.abs(n - plan.target_per_acre.N) <= 1.5, `${key} N ${n}`);
    assert.ok(Math.abs(p - plan.target_per_acre.P2O5) <= 1.5, `${key} P2O5 ${p}`);
    assert.ok(Math.abs(k - plan.target_per_acre.K2O) <= 1, `${key} K2O ${k}`);
    assert.ok(Math.abs(urea - 87.5) <= 1.5, `${key} urea ${urea}`);
  }
});

test('direct-seeded seed practice is audited against the trials, not endorsed', () => {
  const a = template.seed_audit;
  assert.deepEqual(a.farmer_practice.sown_total_kg_per_acre, [22, 26]);
  assert.deepEqual(a.farmer_practice.buffer_stock_kg_per_acre, [1, 2]);
  assert.match(a.farmer_practice.targeted_scatter_where, /ridge tops/);
  assert.ok(a.evidence.length >= 4);
  for (const e of a.evidence) assert.ok(sourceIds.has(e.source_id), e.source_id);
  assert.match(a.verdict, /strip/);
  const audit = moments.find(m => m.id === 'rice-dsr-seed-rate-audit');
  assert.deepEqual(audit.stage_ids, ['nursery']);
  assert.match(audit.do, /11 kg per acre/);
  const dap = moments.find(m => m.id === 'rice-dsr-dap-with-drill-placement');
  assert.match(dap.do, /75 kg/);
  assert.match(dap.avoid, /same furrow/);
});

test('direct-seeded weed plan is layered and spans the whole critical period', () => {
  const ids = template.direct_seeded_tasks.map(t => t.id);
  for (const id of ['rd-p2', 'rd-w1', 'rd-w0', 'rd-w2', 'rd-w3', 'rd-w4']) assert.ok(ids.includes(id), id);
  const w = Object.fromEntries(template.direct_seeded_tasks.map(t => [t.id, t]));
  assert.ok(w['rd-w1'].to <= 3 && w['rd-w0'].from >= 10 && w['rd-w2'].from >= 18 && w['rd-w3'].to >= 50 && w['rd-w4'].from >= 70);
  const card = moments.find(m => m.id === 'rice-dsr-weed-control-windows');
  assert.equal(card.priority, 'critical');
  assert.match(card.avoid, /same weed-control group/);
});

test('scatter arithmetic: local rate is scatter kg divided by the share of the field it covers', () => {
  const rows = template.seed_audit.scatter_arithmetic.rows;
  assert.ok(rows.length >= 4);
  for (const r of rows) {
    assert.equal(r.local_rate_kg_per_acre_equivalent[0], Math.round(7 / (r.area_share_pct / 100)));
    assert.equal(r.local_rate_kg_per_acre_equivalent[1], Math.round(8 / (r.area_share_pct / 100)));
    assert.ok(Math.abs(r.kg_for_trial_rate - 11 * r.area_share_pct / 100) < 0.06);
  }
  const buffer = template.seed_audit.buffer_note;
  assert.match(buffer, /9-18%/);
  assert.match(template.seed_audit.depth_note, /2-3 cm/);
  const gap = template.direct_seeded_tasks.find(t => t.id === 'rd-g1');
  assert.match(gap.detail, /buffer/);
});
