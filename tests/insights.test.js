// Analytics insights must come from the ledger and harvest logs only, and must add up to the season summary.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), vm = require('vm');
const { extractFunction } = require('./helpers');

const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const NEED = ['afmSeasonDateRange', 'afmActivitiesForSeason', 'afmIsMoneyActivity', 'afmFieldIdsFor', 'afmRefKey', 'afmFieldPLData', 'afmSplitMoney',
  'afmRoundMoney', 'afmCurrencyLabel', 'afmCurrencyFractionDigits', 'farmFinancialSummary', 'shareAmount', 'pctVal', 'costCategoryForActivity', 'harvestTotalKg', 'harvestSacCount', 'fmtRs', 'afmFmtK', 'esc'];
function make(state) {
  const ctx = vm.createContext({ console, Math, Date, JSON, Number, String, Array, Object, Set, Map, S: state, FARM_SETTINGS: { get: () => 'PKR' } });
  vm.runInContext("const AFM_KG_PER_MAUND = 40; const harvestSacRange = () => null; const COST_CATEGORY_BY_TYPE = {Seed:'Seed',Fertilizer:'Fertilizer',Spray:'Spray',Irrigation:'Irrigation','Labor (Shared)':'Labor','Labor (Partner)':'Labor','Labor (Owner)':'Labor','Weather Action':'Other',Expense:'Other'};", ctx);
  vm.runInContext(NEED.map(n => extractFunction(app, n)).join('\n'), ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'analytics-insights.js'), 'utf8'), ctx);
  return ctx;
}
let n = 0;
const m = o => Object.assign({ id: 'm' + (++n), type: 'Expense', isMoney: true, unit: 'money', amount: 1000, date: '2026-11-01', ownerPct: 50, partnerPct: 50 }, o);
const state = () => ({
  fields: [{ id: 'a', name: 'Dosto Wala', acres: 5 }, { id: 'b', name: 'Dosto Kotki', acres: 5 }, { id: 'c', name: 'Dhori', acres: 10 }],
  harvestLogs: [{ id: 'h1', date: '2027-03-05', fieldIds: ['a'], totalWeightKg: 2000 }, { id: 'h2', date: '2027-03-06', fieldIds: ['c'], totalWeightKg: 1000 }],
  activities: [
    m({ type: 'Seed', fieldIds: ['a'], amount: 10000 }), m({ type: 'Fertilizer', fieldIds: ['b'], amount: 10000 }), m({ type: 'Fertilizer', fieldIds: ['c'], amount: 60000, date: '2026-12-01' }),
    m({ type: 'Expense', expenseCategory: 'Diesel', allocationScope: 'farm', amount: 5000 }),
    m({ type: 'Sale', fieldIds: ['a'], amount: 100000, date: '2027-03-10' }), m({ type: 'Sale', fieldIds: ['b'], amount: 80000, date: '2027-03-11' }), m({ type: 'Sale', fieldIds: ['c'], amount: 70000, date: '2027-03-12' }),
    m({ type: 'Seed', fieldIds: ['a'], amount: 999, date: '2025-11-01' })
  ]
});
const J = x => JSON.parse(JSON.stringify(x));

test('profit per acre is computed from the ledger, ignoring typed-in field estimates', () => {
  const S = state(); S.fields[2].profitPerAcre = 99999;
  const r = J(make(S).afmInsightsBuild(S, 'Rabi 2026'));
  const dhori = r.fields.find(f => f.name === 'Dhori');
  assert.equal(dhori.net, 10000);
  assert.equal(Math.round(dhori.ppa), 1000);
});
test('season filter excludes other seasons and totals match the summary', () => {
  const S = state(); const ctx = make(S);
  const r = J(ctx.afmInsightsBuild(S, 'Rabi 2026'));
  assert.equal(r.fin.rev, 250000);
  assert.equal(r.fin.totalExp, 85000);
  assert.equal(r.categories.reduce((t, c) => t + c.v, 0), 85000);
  assert.ok(r.categories.some(c => c.name === 'Diesel'));
  assert.equal(J(ctx.afmInsightsBuild(S, 'all')).fin.totalExp, 85999);
});
test('weak field is flagged with a cause and ranked last', () => {
  const S = state(); const r = J(make(S).afmInsightsBuild(S, 'Rabi 2026'));
  const last = r.fields[r.fields.length - 1];
  assert.equal(last.name, 'Dhori');
  assert.equal(last.tier, 'poor');
  assert.equal(last.cause, 'low yield');
});
test('without harvest logs the weak field is diagnosed from cost instead', () => {
  const S = state(); S.harvestLogs = [];
  const last = J(make(S).afmInsightsBuild(S, 'Rabi 2026')).fields.slice(-1)[0];
  assert.equal(last.name, 'Dhori');
  assert.equal(last.cause, 'high cost');
});
test('farm-wide spending is warned about and cash flow accumulates', () => {
  const S = state(); const r = J(make(S).afmInsightsBuild(S, 'Rabi 2026'));
  assert.equal(r.months[r.months.length - 1].cum, r.fin.net);
  assert.ok(r.insights.some(i => /not linked to a field/.test(i.text)) === false, '5.9% unlinked is under the 10% threshold');
  S.activities.push(m({ allocationScope: 'farm', amount: 30000 }));
  assert.ok(J(make(S).afmInsightsBuild(S, 'Rabi 2026')).insights.some(i => /not linked to a field/.test(i.text)));
});
test('fields with the same first word get distinct labels; same full name gets acreage', () => {
  const S = state(); S.fields[1].name = 'Dosto Wala';
  const r = J(make(S).afmInsightsBuild(S, 'Rabi 2026'));
  const labels = r.fields.map(f => f.label);
  assert.equal(new Set(labels).size, labels.length);
});
test('previous same-type season is compared; empty seasons return an empty report', () => {
  const S = state(); const ctx = make(S);
  assert.equal(J(ctx.afmInsightsBuild(S, 'Rabi 2026')).previous.season, 'Rabi 2025');
  assert.equal(J(ctx.afmInsightsBuild(S, 'Kharif 2030')).empty, true);
});
test('partner share percentage is derived, not hard-coded', () => {
  const S = state(); S.activities.forEach(a => { if (a.type === 'Sale') { a.ownerPct = 60; a.partnerPct = 40; } });
  const r = J(make(S).afmInsightsBuild(S, 'Rabi 2026'));
  assert.equal(Math.round(r.partner.pct), 40);
});
