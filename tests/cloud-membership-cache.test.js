const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const code = fs.readFileSync(path.join(__dirname, '..', 'cloud-sync.js'), 'utf8');
const SESSION_KEY = 'agrivanta_cloud_session_v1';
const CACHE_KEY = 'agrivanta_cloud_membership_v1';

function load({store = {}, fetchImpl, farmId = 'farm-1'} = {}) {
  const ls = {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; },
  };
  const settings = {cloudFarmId: farmId};
  const ctx = {
    localStorage: ls, console, setTimeout, clearTimeout, Date, JSON, Promise, Array, Map, Set, Error, Math, URL,
    window: {addEventListener() {}},
    document: {addEventListener() {}, getElementById: () => null, visibilityState: 'visible'},
    FARM_SETTINGS: {get: () => settings, setAll: v => Object.assign(settings, v)},
    S: {}, save() {}, toast() {}, showPage() {},
    fetch: fetchImpl || (async () => { throw new TypeError('Failed to fetch'); }),
  };
  vm.createContext(ctx);
  vm.runInContext(code + '\n;globalThis.__C = AFM_CLOUD;', ctx);
  return {cloud: ctx.__C, store};
}
const session = id => JSON.stringify({access_token: 't', refresh_token: 'r', user: {id, email: id + '@x.com'}});
const cache = (userId, farmId = 'farm-1') => JSON.stringify({userId, farms: [{id: farmId, name: 'Farm'}], memberships: [{farm_id: farmId, role: 'owner'}]});
const json = body => ({ok: true, status: 200, text: async () => JSON.stringify(body)});

test('private tabs stay available right after launch when this user was a member last time', () => {
  const {cloud} = load({store: {[SESSION_KEY]: session('u1'), [CACHE_KEY]: cache('u1')}});
  assert.equal(cloud.canViewPrivateFinance(), true);
});

test('a membership cached for another account is never reused', () => {
  const {cloud} = load({store: {[SESSION_KEY]: session('u2'), [CACHE_KEY]: cache('u1')}});
  assert.equal(cloud.canViewPrivateFinance(), false);
});

test('without a cached or loaded membership the private tabs stay hidden (the old behaviour)', () => {
  const {cloud} = load({store: {[SESSION_KEY]: session('u1')}});
  assert.equal(cloud.canViewPrivateFinance(), false);
});

test('a successful farm check writes the cache, and a later offline check keeps access', async () => {
  let online = true;
  const fetchImpl = async url => {
    if (!online) throw new TypeError('Failed to fetch');
    if (String(url).includes('farm_workspace_members')) return json([{farm_id: 'farm-1', role: 'editor'}]);
    return json([{id: 'farm-1', name: 'Farm', created_by: 'u1', created_at: '2026-01-01'}]);
  };
  const first = load({store: {[SESSION_KEY]: session('u1')}, fetchImpl});
  assert.equal(first.cloud.canViewPrivateFinance(), false);
  await first.cloud.refreshFarms();
  assert.equal(first.cloud.canViewPrivateFinance(), true);
  assert.equal(JSON.parse(first.store[CACHE_KEY]).userId, 'u1');
  // app restarts with no network: access comes from the cache and the failed check does not remove it
  online = false;
  const second = load({store: first.store, fetchImpl});
  assert.equal(second.cloud.canViewPrivateFinance(), true);
  await assert.rejects(second.cloud.refreshFarms());
  assert.equal(second.cloud.canViewPrivateFinance(), true);
});

test('signing out clears the cached membership', async () => {
  const {cloud, store} = load({store: {[SESSION_KEY]: session('u1'), [CACHE_KEY]: cache('u1')}, fetchImpl: async () => json({})});
  await cloud.signOut();
  assert.equal(store[CACHE_KEY], undefined);
  assert.equal(cloud.canViewPrivateFinance(), false);
});

test('the app re-checks membership quietly at launch and when it returns to the foreground', () => {
  assert.match(code, /window\.addEventListener\('load'[\s\S]*quietMemberCheck/);
  assert.match(code, /visibilitychange[\s\S]*quietMemberCheck/);
});
