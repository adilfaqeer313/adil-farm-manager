const { JSDOM, VirtualConsole } = require('jsdom');
const { IDBFactory } = require('fake-indexeddb');
const errors = [];
const vc = new VirtualConsole(); vc.on('jsdomError', e => errors.push(String(e.message).split('\n')[0]));
JSDOM.fromFile(require('path').join(__dirname, '..', '..', process.argv[2] || '', 'index.html'), { runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    w.indexedDB = new IDBFactory();
    w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
    { const m = new Map(); Object.defineProperty(w, 'localStorage', { value: { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), key: i => [...m.keys()][i], get length() { return m.size; } } }); }
    w.fetch = () => Promise.reject(new Error('offline')); w.HTMLCanvasElement.prototype.getContext = () => null; w.scrollTo = () => {}; w.confirm = () => true; w.alert = () => {}; w.prompt = () => 'Observed group condition differs from the reminder';
    w.addEventListener('error', e => errors.push('window error: ' + (e.message || String(e.error || 'unknown error'))));
  } }).then(dom => {
  const w = dom.window, ev = c => { try { return w.eval(c); } catch (error) { throw new Error(`${error.message} while evaluating: ${c}`); } }, d = w.document, res = [], startedAt = Date.now();
  const check = (n, ok, x) => res.push((ok ? 'PASS ' : 'FAIL ') + n + (x !== undefined && !ok ? '  -> ' + x : ''));
  const setv = (id, v) => { const e = d.getElementById(id); if (!e) throw new Error('missing field #' + id); e.value = v; };
  const text = () => d.getElementById('ls-root').textContent.replace(/\s+/g, ' ');
  const modal = () => (d.querySelector('#task-modal:not(.hidden) .mbody') || d.getElementById('generic-modal-body')).textContent.replace(/\s+/g, ' ');
  const modalOpen = () => !d.getElementById('generic-modal').classList.contains('hidden') || !d.getElementById('task-modal').classList.contains('hidden');
  const iso = n => ev(`(function(){const x=new Date();x.setDate(x.getDate()-(${n}));const p=v=>String(v).padStart(2,'0');return x.getFullYear()+'-'+p(x.getMonth()+1)+'-'+p(x.getDate())})()`);

  const run = async () => {
    ev(`S.fields=[{id:'f1',name:'Bans Wala',acres:5}]; S.cycles=[]; afmEnsureCropRecord('Cotton'); save()`);
    const change = id => d.getElementById(id).dispatchEvent(new w.Event('change', { bubbles: true }));
    const info = () => (d.getElementById('cy-profile-info') || { textContent: '' }).textContent.replace(/\s+/g, ' ');

    check('wheat still gets no timing fields in the cycle form', ev(`cycleTimingFieldsHtml('Wheat', null)`) === '');
    ev(`openCycleModal()`); setv('cy-crop', 'Cotton'); ev(`updateCycleDateLabel('Cotton')`);
    const sel = d.getElementById('cy-profile');
    check('cotton cycle form offers Cycle type: automatic plus early, main and late', !!sel && sel.options.length === 4, sel && sel.options.length);
    check('cotton variety label says it is recorded only', /recorded only/.test(d.getElementById('cy-timing').textContent));
    check('cotton variety list includes the new FH, MNH and CCRI lines and the unverified farmer-reported ones', ['FH-938', 'MNH-1016', 'FH-Anmol', 'FH-Super Cotton-17', 'FH-492', 'Bt Cyto-535', 'CEMB-AAS3', 'SS-102', 'FH-1148'].every(n => [...d.getElementById('cy-variety').options].some(o => o.value === n)));

    setv('cy-start', '2027-03-05'); change('cy-start');
    check('early sowing date shows the early cycle type with its insect watch list', /Cycle type: Early cotton/.test(info()) && /Jassid/.test(info()) && /Whitefly and leaf curl/.test(info()), info().slice(0, 160));
    setv('cy-start', '2027-04-10'); change('cy-start');
    check('April date switches to the main-season type', /Cycle type: Main-season cotton/.test(info()) && /Pink bollworm/.test(info()));
    setv('cy-start', '2027-05-20'); change('cy-start');
    check('late May date switches to the late type', /Cycle type: Late cotton/.test(info()));
    check('the info box says stage dates are not shifted', /not shifted/.test(info()));
    setv('cy-profile', 'early'); change('cy-profile');
    check('choosing a cycle type overrides the date', /Cycle type: Early cotton/.test(info()));
    setv('cy-start', '2027-01-10'); setv('cy-profile', ''); change('cy-start');
    check('a sowing date outside every window shows no cycle type', info() === '');

    // save one automatic and one overridden cycle
    const field = d.querySelector('.cy-fchk'); field.checked = true;
    setv('cy-start', '2027-04-10'); setv('cy-variety', 'FH-938'); ev(`saveCycleModal()`);
    const first = JSON.parse(ev(`JSON.stringify(S.cycles[S.cycles.length-1])`));
    check('automatic cycle saves variety and an empty profile', first.variety === 'FH-938' && first.profile === '' && first.start === '2027-04-10', JSON.stringify(first).slice(0, 200));
    ev(`openCycleModal()`); setv('cy-crop', 'Cotton'); ev(`updateCycleDateLabel('Cotton')`); d.querySelector('.cy-fchk').checked = true;
    setv('cy-start', '2027-03-01'); setv('cy-profile', 'late'); change('cy-profile'); ev(`saveCycleModal()`);
    const second = JSON.parse(ev(`JSON.stringify(S.cycles[S.cycles.length-1])`));
    check('overridden cycle saves its chosen type', second.profile === 'late', second.profile);
    ev(`openCycleModal('${second.id}')`);
    check('editing the cycle keeps the chosen type selected and shows its info', d.getElementById('cy-profile').value === 'late' && /Cycle type: Late cotton/.test(info()));
    ev(`closeGenericModal()`);

    // advisor cards: the date is pinned so this test gives the same answer in any month
    const card = cycle => ev(`(function(){const real=todayStr,keep=S.cycles;todayStr=()=>'2027-01-12';try{S.cycles=[${cycle}];showPage('engine');FARM_ADVISOR.showTab('today');return [...document.querySelectorAll('.field-moment-card')].map(c=>c.textContent.replace(/\\s+/g,' ')).join(' | ')}finally{todayStr=real;S.cycles=keep}})()`);
    const mk = (id, p) => `{id:'${id}',cropId:'cotton',crop:'Cotton',fieldIds:['f1'],start:'2026-12-21',status:'sowed',profile:'${p}'}`;
    const earlyCards = card(mk('ce1', 'early')), lateCards = card(mk('cl1', 'late')), noneCards = card(mk('cn1', ''));
    check('early cycle card header carries the Early label', /Cotton · Early · /.test(earlyCards), earlyCards.slice(0, 160));
    check('late cycle card header carries the Late label', /Cotton · Late · /.test(lateCards), lateCards.slice(0, 160));
    check('a cycle outside every sowing window has no profile label', /Cotton · (Vegetative|Emergence|Squaring)/.test(noneCards) && !/Cotton · (Early|Main|Late) · /.test(noneCards), noneCards.slice(0, 160));
    const pool = profile => JSON.parse(ev(`JSON.stringify(FARM_KB.matchFieldMoments({cropId:'cotton',stageId:'vegetative-branching',soil:FARM_KB.soilProfile(null),region:FARM_KB.regionContext(),profile:'${profile}'}).map(m=>m.id))`));
    check('the early pool holds the early prompt and not the late one', pool('early').includes('cotton-early-sown-jassid-thrips-and-vigour') && !pool('early').includes('cotton-late-sown-whitefly-thrips-pressure'));
    check('the late pool holds the late prompt and not the early one', pool('late').includes('cotton-late-sown-whitefly-thrips-pressure') && !pool('late').includes('cotton-early-sown-jassid-thrips-and-vigour'));
    check('without a profile neither profile prompt is eligible', !pool('').includes('cotton-early-sown-jassid-thrips-and-vigour') && !pool('').includes('cotton-late-sown-whitefly-thrips-pressure'));

    // cycle type, variety and nursery establishment work together in one cycle
    ev(`openCycleModal()`); setv('cy-crop', 'Cotton'); ev(`updateCycleDateLabel('Cotton')`); d.querySelector('.cy-fchk').checked = true;
    setv('cy-establishment', 'nursery'); ev(`updateCycleDateLabel('Cotton')`); setv('cy-start', '2027-03-05'); change('cy-start'); setv('cy-variety', 'Cyto-124');
    check('nursery choice relabels the date and keeps the cycle type box', d.getElementById('cy-start-label').textContent === 'Nursery sowing date' && /Cycle type: Early cotton/.test(info()), d.getElementById('cy-start-label').textContent);
    ev(`saveCycleModal()`);
    const both = JSON.parse(ev(`JSON.stringify(S.cycles[S.cycles.length-1])`));
    check('one cycle saves establishment and variety together', both.establishment === 'nursery' && both.variety === 'Cyto-124' && both.start === '2027-03-05', JSON.stringify(both).slice(0, 200));
    const timing = JSON.parse(ev(`JSON.stringify(FARM_KB.cycleTiming(${JSON.stringify(both)}))`));
    check('that cycle is both early and nursery', timing.method === 'nursery' && timing.profile === 'early', JSON.stringify(timing));
    ev(`FARM_PLAN.openPlan('Cotton'); FARM_PLAN.setPlan('date','2027-04-10')`);
    const plan = d.getElementById('cal-body').textContent.replace(/\s+/g, ' ');
    check('planner variety table shows official rows and research-only rows', /Official table: sow/.test(plan) && /SS-32 \(not officially approved\)/.test(plan) && !/undefined|\[object/.test(plan));

    console.log(res.join('\n'));
    console.log('\nJS errors:', errors.length ? errors.slice(0, 5) : 'none');
    process.exit(res.some(r => r.startsWith('FAIL')) || errors.length ? 1 : 0);
  };
  const wait = () => {
    if (ev(`typeof FARM_ADVISOR === 'object' && typeof S === 'object' && S && typeof showPage === 'function' && typeof FARM_ADVISOR === 'object' && typeof MARKET_INTEL === 'object' && typeof _afmStorageReady !== 'undefined' && _afmStorageReady === true`)) { try { run().catch(e => { console.log(res.join('\n')); console.error('E2E crashed:', e.message); process.exit(1); }); } catch (e) { console.log(res.join('\n')); console.error('E2E crashed:', e.message); process.exit(1); } return; }
    if (Date.now() - startedAt >= 15000) { console.log('startup errors:', errors); throw new Error('App did not finish loading'); }
    setTimeout(wait, 100);
  };
  wait();
});
