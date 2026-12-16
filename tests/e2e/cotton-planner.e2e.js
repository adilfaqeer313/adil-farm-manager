// Plan a Crop: Method and Variety choices appear only for crops whose calendar template offers them (cotton).
const { JSDOM, VirtualConsole } = require('jsdom');
const { IDBFactory } = require('fake-indexeddb');
const errors = [];
const vc = new VirtualConsole(); vc.on('jsdomError', e => errors.push(String(e.message).split('\n')[0]));
JSDOM.fromFile(require('path').join(__dirname, '..', '..', process.argv[2] || '', 'index.html'), { runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) { w.indexedDB = new IDBFactory();
    w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
    { const m = new Map(); Object.defineProperty(w, 'localStorage', { value: { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), key: i => [...m.keys()][i], get length() { return m.size; } } }); }
    w.fetch = () => Promise.reject(new Error('offline')); w.HTMLCanvasElement.prototype.getContext = () => null; w.scrollTo = () => {}; w.confirm = () => true; w.alert = () => {};
    w.addEventListener('error', e => errors.push('window error: ' + (e.message || String(e.error || 'unknown error'))));
  } }).then(dom => {
  const w = dom.window, ev = c => w.eval(c), d = w.document, res = [], startedAt = Date.now();
  const check = (n, ok, x) => res.push((ok ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  -> ' + x : ''));
  const run = () => {
    ev(`S.fields=[{id:'f1',name:'Taunsa field',acres:5}]; S.activities=[]; S.cycles=[];`);
    const ids = (crop, date, est) => JSON.parse(ev(`JSON.stringify(FARM_PLAN.build(${JSON.stringify(crop)}, ${JSON.stringify(date)}, ${est ? `{cycle:{crop:${JSON.stringify(crop)},cropId:'${crop.toLowerCase()}',establishment:'${est}'}}` : '{}'}).tasks.map(t=>t.id))`));
    const direct = ids('Cotton', '2027-04-10'), nursery = ids('Cotton', '2027-04-10', 'nursery');
    check('cotton default (direct) keeps establishment irrigation and gap filling', direct.includes('c-i0') && direct.includes('c-l2') && !direct.includes('c-n1'), direct.join());
    check('cotton nursery establishment hides direct-only tasks and adds the transplant task', !nursery.includes('c-i0') && !nursery.includes('c-l2') && nursery.includes('c-n1') && nursery.length === direct.length - 2 + 1, nursery.join());
    const src = JSON.parse(ev(`JSON.stringify(FARM_PLAN.build('Cotton','2027-04-10',{}).tasks.filter(t=>t.id==='c-i2')[0].src)`));
    check('template tasks cite their sources in the planner', typeof src === 'string' && src.length > 0, src);
    // rendered Plan a Crop page
    ev(`FARM_PLAN.openPlan('Cotton'); FARM_PLAN.setPlan('date','2027-04-10')`);
    let html = d.getElementById('cal-body').innerHTML;
    check('cotton plan page offers a Variety select with Cyto-124 and the nursery Establishment select', /<option>Cyto-124<\/option>/.test(html) && /Nursery, then transplant/.test(html) && /Direct sown \(reference calendar\)/.test(html));
    check('variety reports table says reports only, no ranking, and lists SS-32 as not approved', /Reports only: no variety is recommended or ranked/.test(html) && /SS-32 \(not officially approved\)/.test(html));
    ev(`FARM_PLAN.setPlan('method','nursery'); FARM_PLAN.setPlan('variety','Cyto-124')`); html = d.getElementById('cal-body').innerHTML;
    check('nursery plan shows the transplant task and hides establishment irrigation', /Transplant 30- to 45-day-old seedlings/.test(html) && !/Establishment irrigation check/.test(html));
    // a cycle created from the plan remembers the choices
    ev(`FARM_PLAN.createCycle(); document.querySelector('#fp-fields .hf-chip').classList.add('on'); FARM_PLAN.saveCycle();`);
    const cyc = JSON.parse(ev(`JSON.stringify(S.cycles[S.cycles.length-1])`));
    check('saved cotton cycle records establishment and variety', cyc.establishment === 'nursery' && cyc.variety === 'Cyto-124', JSON.stringify({ e: cyc.establishment, v: cyc.variety }));
    // other crops keep their own controls
    ev(`FARM_PLAN.openPlan('Wheat'); FARM_PLAN.setPlan('date','2026-11-10')`); html = d.getElementById('cal-body').innerHTML;
    check('wheat plan page has no nursery or cotton establishment choice', !/Nursery, then transplant/.test(html));
    const wheatCount = JSON.parse(ev(`JSON.stringify([FARM_PLAN.build('Wheat','2026-11-10').tasks.length, FARM_KB.scheduleFor('wheat').tasks.length])`));
    check('wheat planner tasks equal the template tasks', wheatCount[0] === wheatCount[1], wheatCount.join('/'));
    ev(`FARM_PLAN.openPlan('Rice'); FARM_PLAN.setPlan('date','2027-07-01')`); html = d.getElementById('cal-body').innerHTML;
    check('rice keeps its Transplanted-or-direct establishment control', /Transplanted from a nursery/.test(html) && !/Nursery, then transplant \(day counts/.test(html));
    console.log(res.join('\n'));
    console.log(errors.length ? 'JS errors: ' + errors.join(' | ') : 'JS errors: none');
    process.exit(res.some(r => r.startsWith('FAIL')) || errors.length ? 1 : 0);
  };
  const wait = () => {
    if (ev("typeof FARM_PLAN === 'object' && typeof FARM_KB === 'object' && typeof _afmStorageReady !== 'undefined' && _afmStorageReady === true")) { try { run(); } catch (e) { console.log(res.join('\n')); console.log('ERROR', e.message); process.exit(1); } return; }
    if (Date.now() - startedAt >= 15000) { console.log('startup errors:', errors); process.exit(1); }
    setTimeout(wait, 100);
  };
  wait();
});
