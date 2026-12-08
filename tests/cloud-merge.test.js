const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const MERGE = require('../cloud-merge.js');

const env = (farm, extra = {}) => ({ schema: 'villicus-farm-v2', farm, cropTracker: null, settings: {}, ...extra });
const clone = v => JSON.parse(JSON.stringify(v));

test('merge: edits to different records combine with no question asked', () => {
  const base = env({ activities: [{ id: 'a1', amount: 100 }, { id: 'a2', amount: 50 }], sales: [{ id: 's1', amount: 9 }], dataMeta: { n: 1 } });
  const local = clone(base), remote = clone(base);
  local.farm.activities[0].amount = 120; local.farm.activities.push({ id: 'a3', amount: 7 }); local.farm.dataMeta.n = 2;
  remote.farm.activities[1].amount = 55; remote.farm.sales[0].amount = 10; remote.farm.activities.push({ id: 'a4', amount: 1 });
  const r = MERGE.merge(base, local, remote);
  assert.equal(r.conflicts.length, 0);
  assert.deepEqual(r.merged.farm.activities.map(a => [a.id, a.amount]), [['a1', 120], ['a2', 55], ['a3', 7], ['a4', 1]]);
  assert.equal(r.merged.farm.sales[0].amount, 10);
  assert.equal(r.merged.farm.dataMeta.n, 2, 'device-only bookkeeping is never taken from the cloud');
  assert.deepEqual(r.changes.filter(c => c.side === 'cloud').map(c => c.op + ':' + c.id).sort(), ['added:a4', 'changed:a2', 'changed:s1']);
});

test('merge: the same record edited on both sides is a conflict, resolved by the user choice', () => {
  const base = env({ settlements: [{ id: 'p1', amount: 1000 }] });
  const local = clone(base), remote = clone(base);
  local.farm.settlements[0].amount = 1200; remote.farm.settlements[0].amount = 900;
  const first = MERGE.merge(base, local, remote);
  assert.equal(first.conflicts.length, 1);
  assert.equal(first.unresolved.length, 1);
  assert.equal(first.conflicts[0].key, 'farm.settlements#p1');
  assert.match(MERGE.describeDifference(first.conflicts[0])[0], /amount: 1200 → 900/);
  assert.equal(MERGE.merge(base, local, remote, { 'farm.settlements#p1': 'remote' }).merged.farm.settlements[0].amount, 900);
  const mine = MERGE.merge(base, local, remote, { 'farm.settlements#p1': 'local' });
  assert.equal(mine.merged.farm.settlements[0].amount, 1200);
  assert.equal(mine.unresolved.length, 0);
});

test('merge: a record is never half-merged field by field', () => {
  const base = env({ sales: [{ id: 's1', qty: 10, price: 5 }] });
  const local = clone(base), remote = clone(base);
  local.farm.sales[0].qty = 11; remote.farm.sales[0].price = 6;
  assert.equal(MERGE.merge(base, local, remote).conflicts.length, 1);
});

test('merge: deletes propagate only when the other side left the record alone', () => {
  const base = env({ activities: [{ id: 'a1', n: 1 }, { id: 'a2', n: 1 }, { id: 'a3', n: 1 }] });
  const local = clone(base), remote = clone(base);
  local.farm.activities = local.farm.activities.filter(a => a.id !== 'a1');   // deleted here, untouched in cloud
  remote.farm.activities = remote.farm.activities.filter(a => a.id !== 'a2'); // deleted in cloud, untouched here
  local.farm.activities[1].n = 2;                                              // a3 edited here...
  remote.farm.activities = remote.farm.activities.filter(a => a.id !== 'a3'); // ...but deleted in the cloud
  const r = MERGE.merge(base, local, remote);
  assert.deepEqual(r.merged.farm.activities.map(a => a.id), ['a3'], 'a1 and a2 are gone; the edit-vs-delete record is kept pending review');
  assert.equal(r.conflicts.length, 1);
  assert.equal(r.conflicts[0].kind, 'edited here, deleted in cloud');
  assert.deepEqual(MERGE.merge(base, local, remote, { 'farm.activities#a3': 'remote' }).merged.farm.activities, []);
});

test('merge: without a base nothing is deleted and only differing records conflict', () => {
  const local = env({ activities: [{ id: 'a1', n: 1 }, { id: 'a2', n: 2 }] });
  const remote = env({ activities: [{ id: 'a1', n: 1 }, { id: 'a3', n: 3 }, { id: 'a2', n: 9 }] });
  const r = MERGE.merge(null, local, remote);
  assert.equal(r.noBase, true);
  assert.deepEqual(r.merged.farm.activities.map(a => a.id).sort(), ['a1', 'a2', 'a3']);
  assert.deepEqual(r.conflicts.map(c => c.id), ['a2']);
});

test('merge: photos stored differently on each device are not an edit; audit trail is a union; sac counter takes the larger', () => {
  const base = env({ activities: [{ id: 'a1', attachments: [{ id: 'p', name: 'x.jpg' }] }], auditTrail: [{ id: 'u1' }], harvestSacSeq: { nextNo: 5 } });
  const local = clone(base), remote = clone(base);
  local.farm.activities[0].attachments[0].storeKey = 'k';
  remote.farm.activities[0].attachments[0].dataUrl = 'data:image/jpeg;base64,AAA';
  local.farm.auditTrail.push({ id: 'u2' }); remote.farm.auditTrail.push({ id: 'u3' });
  local.farm.harvestSacSeq.nextNo = 7; remote.farm.harvestSacSeq.nextNo = 9;
  const r = MERGE.merge(base, local, remote);
  assert.equal(r.conflicts.length, 0);
  assert.deepEqual(r.merged.farm.auditTrail.map(x => x.id).sort(), ['u1', 'u2', 'u3']);
  assert.equal(r.merged.farm.harvestSacSeq.nextNo, 9);
});

test('merge: a farm section missing from an older cloud copy is kept, not treated as deleted', () => {
  const base = env({ activities: [], inputPurchases: [{ id: 'i1' }] });
  const local = clone(base), remote = env({ activities: [] });
  assert.deepEqual(MERGE.merge(base, local, remote).merged.farm.inputPurchases, [{ id: 'i1' }]);
});

test('merge: settings and crop tracker merge key by key', () => {
  const base = env({}, { settings: { farmName: 'F', currency: 'PKR' }, cropTracker: { trackers: [{ id: 't1', v: 1 }] } });
  const local = clone(base), remote = clone(base);
  local.settings.farmName = 'Mine'; remote.settings.currency = 'USD'; remote.cropTracker.trackers[0].v = 2;
  const r = MERGE.merge(base, local, remote);
  assert.equal(r.conflicts.length, 0);
  assert.deepEqual(r.merged.settings, { farmName: 'Mine', currency: 'USD' });
  assert.equal(r.merged.cropTracker.trackers[0].v, 2);
});

// ---- end to end through cloud-sync.js ----
const reply = body => ({ status: 200, ok: true, text: async () => JSON.stringify(body) });
function cloudEnv({ farm, base, baseRevision, remoteFarm, remoteRevision, saveStatus = 'saved' }) {
  const settings = { cloudUserId: 'u1', cloudFarmId: 'farm-1', cloudLastRevision: baseRevision, supabaseUrl: 'https://x.supabase.co', supabaseAnonKey: 'anon' };
  const db = new Map();
  if (base) db.set('cloud-sync-base-farm-1', { userId: 'u1', revision: baseRevision, state: base });
  const calls = [];
  const session = { access_token: 'tok', user: { id: 'u1', email: 'a@b.c' } };
  const ctx = vm.createContext({
    console, JSON, Number, String, Array, Object, Date, Math, Promise, Error, Map, Set,
    localStorage: { getItem: k => k.includes('session') ? JSON.stringify(session) : null, setItem() {}, removeItem() {} },
    document: { getElementById: () => null },
    FARM_SETTINGS: { get: () => settings, setAll: v => Object.assign(settings, v) },
    confirm: () => true, setTimeout: () => 1, clearTimeout() {}, S: farm, save() {}, toast() {},
    afmDbGet: async id => db.get(id) || null,
    afmDbSet: async (id, value) => { db.set(id, JSON.parse(JSON.stringify(value))); },
    fetch: async (url, opts) => {
      const body = opts?.body ? JSON.parse(opts.body) : null;
      calls.push({ url, body });
      if (url.includes('/farm_workspaces?')) return reply([{ id: 'farm-1', name: 'F', created_by: 'u1' }]);
      if (url.includes('/farm_workspace_members?')) return reply([{ farm_id: 'farm-1', role: 'editor' }]);
      if (url.includes('list_farm_workspace_history')) return reply([{ revision: remoteRevision, actor: 'partner@x.com', updated_at: '2026-12-07T10:00:00Z' }]);
      if (url.includes('/farm_workspace_snapshots?')) return reply([{ revision: remoteRevision, state: { schema: 'villicus-farm-v2', farm: remoteFarm, settings: {} } }]);
      if (url.includes('save_farm_workspace_with_private_finance')) return reply({ status: saveStatus, revision: remoteRevision + 1, private_revision: 1 });
      return reply([]);
    }
  });
  const dir = path.join(__dirname, '..');
  vm.runInContext(fs.readFileSync(path.join(dir, 'cloud-merge.js'), 'utf8') + '\n' + fs.readFileSync(path.join(dir, 'cloud-sync.js'), 'utf8') + '\nglobalThis.CLOUD = AFM_CLOUD;', ctx);
  return { cloud: ctx.CLOUD, calls, settings, ctx, db };
}
const saves = calls => calls.filter(c => c.url.includes('save_farm_workspace_with_private_finance'));

test('cloud sync: partner edits to other records are merged and uploaded without a conflict screen', async () => {
  const base = env({ activities: [{ id: 'a1', amount: 100 }], sales: [{ id: 's1', amount: 9 }] });
  const farm = clone(base.farm); farm.activities[0].amount = 150; farm.bankAccounts = [{ id: 'private' }];
  const remoteFarm = clone(base.farm); remoteFarm.sales.push({ id: 's2', amount: 20 });
  const { cloud, calls, settings, ctx, db } = cloudEnv({ farm, base, baseRevision: 4, remoteFarm, remoteRevision: 5 });
  await cloud.syncNow();
  const up = saves(calls);
  assert.equal(up.length, 1);
  assert.equal(up[0].body.p_expected_revision, 5);
  assert.deepEqual(up[0].body.p_state.farm.sales.map(s => s.id), ['s1', 's2'], "partner's new sale is kept");
  assert.equal(up[0].body.p_state.farm.activities[0].amount, 150, 'own edit is kept');
  assert.equal(ctx.S.sales.length, 2, 'the device now has the partner record');
  assert.equal(ctx.S.bankAccounts[0].id, 'private', 'private finance stays on this device');
  assert.equal(up[0].body.p_state.farm.bankAccounts, undefined);
  assert.equal(settings.cloudLastRevision, 6);
  assert.equal(db.get('cloud-sync-base-farm-1').revision, 6, 'the merged result becomes the new base');
});

test('cloud sync: same-record edits pause for review and change nothing until applied', async () => {
  const base = env({ settlements: [{ id: 'p1', amount: 1000 }] });
  const farm = clone(base.farm); farm.settlements[0].amount = 1200;
  const remoteFarm = clone(base.farm); remoteFarm.settlements[0].amount = 900;
  const { cloud, calls, settings, ctx } = cloudEnv({ farm, base, baseRevision: 4, remoteFarm, remoteRevision: 5 });
  await cloud.syncNow();
  assert.equal(saves(calls).length, 0, 'nothing is uploaded while a decision is pending');
  assert.equal(ctx.S.settlements[0].amount, 1200, 'this device is untouched');
  assert.equal(settings.cloudLastRevision, 4);
  await cloud.applyMerge();                                  // no choice made yet
  assert.equal(saves(calls).length, 0);
  cloud.chooseConflict(0, 'remote');
  await cloud.applyMerge();
  const up = saves(calls);
  assert.equal(up.length, 1);
  assert.equal(up[0].body.p_state.farm.settlements[0].amount, 900);
  assert.equal(ctx.S.settlements[0].amount, 900);
  assert.equal(settings.cloudLastRevision, 6);
});

test('cloud sync: with no saved base, partner records are added and nothing is deleted', async () => {
  const farm = { activities: [{ id: 'a1' }] };
  const remoteFarm = { activities: [{ id: 'a2' }] };
  const { cloud, calls, ctx } = cloudEnv({ farm, base: null, baseRevision: 4, remoteFarm, remoteRevision: 5 });
  await cloud.syncNow();
  assert.deepEqual(saves(calls)[0].body.p_state.farm.activities.map(a => a.id).sort(), ['a1', 'a2']);
  assert.deepEqual(ctx.S.activities.map(a => a.id).sort(), ['a1', 'a2']);
});

test('cloud sync: if the cloud moves on again mid-merge, the merge is redone against the newest copy', async () => {
  const base = env({ activities: [{ id: 'a1', n: 1 }] });
  const farm = clone(base.farm); farm.activities.push({ id: 'a2' });
  const remoteFarm = clone(base.farm);
  const e = cloudEnv({ farm, base, baseRevision: 4, remoteFarm, remoteRevision: 5 });
  const realFetch = e.ctx.fetch; let first = true;
  e.ctx.fetch = async (url, opts) => {
    if (first && url.includes('save_farm_workspace_with_private_finance')) { first = false; e.calls.push({ url, body: JSON.parse(opts.body) }); return reply({ status: 'conflict', revision: 6 }); }
    return realFetch(url, opts);
  };
  await e.cloud.syncNow();
  assert.equal(saves(e.calls).length, 2, 'refused once, then merged again and saved');
});
