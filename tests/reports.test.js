const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const source = fs.readFileSync(path.join(__dirname, '..', 'reports.js'), 'utf8');
const xlsxSource = fs.readFileSync(path.join(__dirname, '..', 'vendor', 'exports', 'xlsx.full.min.js'), 'utf8');

function harness() {
  const dom = new JSDOM(`<!doctype html><div id="reports-builder"></div><div id="reports-overview" hidden></div>
    <button data-report-view="builder" aria-selected="true"></button><button data-report-view="overview" aria-selected="false"></button>
    <div id="reports-root"></div>`, { runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  w.S = {
    fields:[{id:'f1',name:'East Field',acres:5}], activities:[
      {id:'a1',type:'Sale',amount:500,unit:'money',date:'2026-01-10',fields:['East Field'],note:'Wheat sale'},
      {id:'a2',type:'Fertilizer',amount:300,unit:'money',date:'2026-01-12',fields:['East Field'],note:'Top dressing'},
      {id:'a3',type:'Irrigation',amount:3,unit:'hours',fields:['East Field'],note:'Unscheduled'}
    ], harvestLogs:[], khataParties:[{id:'p1',name:'Seed supplier',openingBalance:50,openingDate:'2026-01-01'}],
    khataEntries:[{id:'k1',partyId:'p1',date:'2026-02-01',sign:1,amount:100},{id:'k2',partyId:'p1',date:'2026-05-01',sign:-1,amount:300}],
    bankAccounts:[{id:'b1',name:'Farm account'}], bankTransactions:[
      {id:'opening',accountId:'b1',kind:'opening',direction:'in',amount:100,date:'2026-02-01'},
      {id:'spent',accountId:'b1',kind:'expense',amount:20,date:'2026-04-01'}
    ], crops:[], cycles:[{id:'c1',crop:'Wheat',status:'active',start:'2026-11-01'},{id:'c2',crop:'Rice',status:'completed',start:'2026-06-01'}],
    tasks:[{id:'task1',title:'Irrigate field',status:'pending',dueDate:'2000-01-01'},{id:'task2',title:'Plant seed',status:'done',dueDate:'2026-01-05'}],
    reminders:[{id:'r1',title:'Inspect crop',done:false,dueDate:'2000-01-01'}],
    inventory:[{id:'i1',name:'Wheat seed',qty:5,minQty:10}], partners:[], tubewells:[], livestock:{events:[]}
  };
  w.AFM_KG_PER_MAUND = 40;
  w.esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  w.afmCurrencyLabel = () => 'PKR';
  w.afmIsMoneyActivity = a => a.unit === 'money' || a.isMoney === true;
  w.afmFieldIdsFor = (record,state=w.S) => (record.fields || []).map(name => state.fields.find(f => f.name === name)?.id).filter(Boolean).map(String);
  w.afmFieldPLData = state => {
    const byField = new Map(state.fields.map(f => [String(f.id),{rev:0,exp:0}]));
    const unallocated = {rev:0,exp:0,count:0};
    state.activities.forEach(a => {
      if(!w.afmIsMoneyActivity(a)) return;
      const key = a.type === 'Sale' ? 'rev' : 'exp', ids = w.afmFieldIdsFor(a,state);
      if(!ids.length) { unallocated[key] += Number(a.amount)||0; unallocated.count++; return; }
      ids.forEach(id => { byField.get(id)[key] += (Number(a.amount)||0)/ids.length; });
    });
    return {byField,unallocated};
  };
  w.khBalance = id => {
    const p = w.S.khataParties.find(x => x.id === id);
    return (Number(p?.openingBalance)||0) + w.S.khataEntries.filter(e=>e.partyId===id).reduce((s,e)=>s+(e.sign<0?-1:1)*(Number(e.amount)||0),0);
  };
  w.khSigned = e => (e.sign < 0 ? -1 : 1) * (Number(e.amount)||0);
  w.khBalanceText = n => n > .5 ? 'You\'ll get' : n < -.5 ? 'You\'ll give' : 'Settled';
  w.bankTransactionEffect = tx => tx.kind === 'opening' ? (tx.direction === 'out' ? -Math.abs(tx.amount) : Math.abs(tx.amount)) : ['income','transfer-in'].includes(tx.kind) ? Math.abs(tx.amount) : -Math.abs(tx.amount);
  w.bankAccountBalance = id => w.S.bankTransactions.filter(tx=>String(tx.accountId)===String(id)).reduce((s,tx)=>s+w.bankTransactionEffect(tx),0);
  w.harvestTotalKg = l => Number(l.totalWeightKg)||Number(l.quantity)||0;
  w.afmLoadLib = async libs => {
    if(libs.includes('xlsx') && !w.XLSX) w.eval(xlsxSource);
    if(libs.includes('pdf')) w.jspdf = {jsPDF:class {addPage(){} addImage(){w.__pdfText.push(w.__canvasText.join(' '));w.__canvasText=[];} output(){return new w.Blob(['pdf'],{type:'application/pdf'});}}};
  };
  w.alert = message => { w.__alert = message; };
  w.__saved = [];
  w.saveFileToDevice = async (blob,filename) => { w.__saved.push({blob,filename}); return true; };
  w.__canvasText=[]; w.__pdfText=[];
  w.HTMLCanvasElement.prototype.getContext = () => ({measureText:text=>({width:String(text).length*9}),fillRect(){},fillText:text=>w.__canvasText.push(String(text))});
  w.HTMLCanvasElement.prototype.toDataURL = () => {w.__lastCanvasText=w.__canvasText.join(' ');return 'data:image/jpeg;base64,AA==';};
  w.HTMLCanvasElement.prototype.toBlob = function (cb,type) { w.__lastCanvasText=w.__canvasText.join(' ');cb(new w.Blob(['jpeg'],{type})); };
  w.eval(source);
  w.afmReports.render();
  return {dom,w};
}

function setValue(w, selector, value, event='change') {
  const input = w.document.querySelector(selector);
  input.value = value;
  input.dispatchEvent(new w.Event(event,{bubbles:true}));
}

async function exportClick(w, format) {
  const before = w.__saved.length;
  w.document.querySelector(`#reports-root [data-x="${format}"]`).click();
  for(let i=0;i<30 && w.__saved.length===before;i++) await new Promise(resolve=>setTimeout(resolve,5));
  return w.__saved.at(-1);
}

function blobBytes(w,blob) {
  return new Promise((resolve,reject)=>{const reader=new w.FileReader();reader.onload=()=>resolve(new Uint8Array(reader.result));reader.onerror=()=>reject(reader.error);reader.readAsArrayBuffer(blob);});
}
function blobText(w,blob) {
  return new Promise((resolve,reject)=>{const reader=new w.FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(reader.error);reader.readAsText(blob);});
}

test('Reports explain the selected report and summarize field performance from recorded data', () => {
  const {dom,w} = harness();
  const root = w.document.getElementById('reports-root');
  assert.match(root.textContent,/Field profit and loss/);
  assert.match(root.textContent,/Recorded sales and costs assigned to fields/);
  assert.match(root.textContent,/Revenue recorded\s*PKR 500/);
  assert.match(root.textContent,/Expenses recorded\s*PKR 300/);
  assert.match(root.textContent,/Net recorded\s*PKR 200/);
  assert.match(root.textContent,/East Field/);
  assert.equal(root.querySelectorAll('.reports-export-buttons button').length,6);
  dom.window.close();
});

test('date filters exclude undated ledger rows, search updates immediately, and invalid ranges stop exports', () => {
  const {dom,w} = harness();
  w.document.querySelector('#reports-root [data-g="Operations"]').click();
  setValue(w,'#reports-root [data-f="from"]','2026-01-01');
  setValue(w,'#reports-root [data-f="to"]','2026-01-31');
  assert.match(w.document.querySelector('#reports-root').textContent,/2 activity entries in report/);
  assert.match(w.document.querySelector('#reports-root').textContent,/1 undated record was left out/);
  const search = w.document.querySelector('#reports-root [data-f="q"]');
  search.value='Wheat'; search.dispatchEvent(new w.Event('input',{bubbles:true}));
  assert.match(w.document.querySelector('#reports-root').textContent,/1 activity entry in report/);
  setValue(w,'#reports-root [data-f="from"]','2026-02-01');
  assert.match(w.document.querySelector('#reports-root').textContent,/start date must be before or the same as the end date/i);
  assert.equal(w.document.querySelector('#reports-root [data-x="pdf"]').disabled,true);
  dom.window.close();
});

test('grouped activity reports split money sales and costs instead of adding unlike units', () => {
  const {dom,w} = harness();
  w.document.querySelector('#reports-root [data-g="Operations"]').click();
  setValue(w,'#reports-root [data-f="by"]','type');
  const table = w.document.querySelector('#reports-root .reports-table');
  const headers = [...table.querySelectorAll('thead th')].map(th=>th.textContent);
  assert.deepEqual(headers,['Type','Records','Money Sales','Money Costs','Money Net']);
  const rows = [...table.querySelectorAll('tbody tr')].map(row=>[...row.children].map(cell=>cell.textContent));
  assert.ok(rows.some(row=>row[0]==='Sale'&&row[2]==='500'&&row[3]==='0'));
  assert.ok(rows.some(row=>row[0]==='Fertilizer'&&row[2]==='0'&&row[3]==='300'));
  assert.ok(!rows.some(row=>row[0]==='Irrigation'&&row.includes('3')));
  const total = [...table.querySelectorAll('tfoot tr th')].map(cell=>cell.textContent);
  assert.deepEqual(total,['Total','3','500','300','200']);
  assert.match(w.document.querySelector('#reports-root').textContent,/3 groups · 3 matching records/);
  dom.window.close();
});

test('balance reports calculate an end-of-period snapshot', () => {
  const {dom,w} = harness();
  w.document.querySelector('#reports-root [data-k="khataBalances"]').click();
  setValue(w,'#reports-root [data-f="to"]','2026-03-31');
  assert.match(w.document.querySelector('#reports-root').textContent,/Combined net position\s*PKR 150/);
  assert.match(w.document.querySelector('#reports-root').textContent,/Seed supplier/);
  w.document.querySelector('#reports-root [data-k="bankBalances"]').click();
  setValue(w,'#reports-root [data-f="to"]','2026-03-31');
  assert.match(w.document.querySelector('#reports-root').textContent,/Combined closing balance\s*PKR 100/);
  dom.window.close();
});

test('cycle, task, reminder and stock reports have decision-friendly counts without mixing quantities', () => {
  const {dom,w} = harness(), root=w.document.querySelector('#reports-root');
  root.querySelector('[data-g="Crops & fields"]').click();
  assert.match(root.textContent,/Active cycles\s*1/);
  assert.match(root.textContent,/Completed cycles\s*1/);
  root.querySelector('[data-g="Operations"]').click();
  root.querySelector('[data-k="tasks"]').click();
  assert.match(root.textContent,/Pending tasks\s*1/);
  assert.match(root.textContent,/Completed tasks\s*1/);
  assert.match(root.textContent,/Past due\s*1/);
  root.querySelector('[data-k="reminders"]').click();
  assert.match(root.textContent,/Open reminders\s*1/);
  assert.match(root.textContent,/Past due\s*1/);
  root.querySelector('[data-g="Stock & water"]').click();
  assert.match(root.textContent,/Current stock lines\s*1/);
  assert.match(root.textContent,/At\/below reorder level\s*1/);
  dom.window.close();
});

test('selected reports export filtered data as Excel, PDF, JPEG and CSV with matching file types', async () => {
  const {dom,w} = harness();
  const excel = await exportClick(w,'xlsx');
  assert.equal(excel.filename,'farm-fieldPL.xlsx');
  assert.equal(excel.blob.type,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  const workbook = w.XLSX.read(await blobBytes(w,excel.blob),{type:'array'});
  assert.ok(workbook.SheetNames.includes('Overview'));
  const reportRows = w.XLSX.utils.sheet_to_json(workbook.Sheets['Field profit and loss'],{header:1});
  assert.ok(reportRows.some(row=>row.includes('Recorded sales and costs assigned to fields, with net per acre and linked harvest yield. Farm-wide or unlinked amounts are kept in their own row.')));
  assert.ok(reportRows.some(row=>row.includes('East Field')));
  const pdf = await exportClick(w,'pdf');
  assert.equal(pdf.blob.type,'application/pdf');
  const jpeg = await exportClick(w,'jpg');
  assert.equal(jpeg.blob.type,'image/jpeg');
  const csv = await exportClick(w,'csv');
  assert.equal(csv.blob.type,'text/csv');
  assert.equal(csv.filename,'farm-fieldPL.csv');
  dom.window.close();
});

test('all selected-report formats carry the same date and search filters', async () => {
  const {dom,w} = harness();
  w.document.querySelector('#reports-root [data-g="Operations"]').click();
  setValue(w,'#reports-root [data-f="from"]','2026-01-01');
  setValue(w,'#reports-root [data-f="to"]','2026-01-31');
  const search=w.document.querySelector('#reports-root [data-f="q"]');search.value='Wheat';search.dispatchEvent(new w.Event('input',{bubbles:true}));

  const excel=await exportClick(w,'xlsx');
  const workbook=w.XLSX.read(await blobBytes(w,excel.blob),{type:'array'});
  const excelRows=w.XLSX.utils.sheet_to_json(workbook.Sheets['Activity ledger'],{header:1});
  assert.ok(excelRows.some(row=>row.includes('Wheat sale')));
  assert.ok(!excelRows.some(row=>row.includes('Top dressing')));
  assert.ok(excelRows.some(row=>row.includes('2026-01-01 through 2026-01-31')));

  w.__pdfText=[];w.__canvasText=[];
  const pdf=await exportClick(w,'pdf');
  assert.match(w.__pdfText.join(' '),/Wheat sale/);
  assert.doesNotMatch(w.__pdfText.join(' '),/Top dressing/);
  assert.match(w.__pdfText.join(' '),/search: Wheat/);
  assert.equal(pdf.blob.type,'application/pdf');

  w.__canvasText=[];
  const jpeg=await exportClick(w,'jpg');
  assert.match(w.__lastCanvasText,/Wheat sale/);
  assert.doesNotMatch(w.__lastCanvasText,/Top dressing/);
  assert.equal(jpeg.blob.type,'image/jpeg');

  const csv=await exportClick(w,'csv'), csvText=await blobText(w,csv.blob);
  assert.match(csvText,/Wheat sale/);
  assert.doesNotMatch(csvText,/Top dressing/);
  assert.match(csvText,/2026-01-01 through 2026-01-31/);
  dom.window.close();
});

test('all-reports Excel export is a multi-sheet workbook and ignores the selected report search', async () => {
  const {dom,w} = harness();
  w.document.querySelector('#reports-root [data-g="Operations"]').click();
  const search = w.document.querySelector('#reports-root [data-f="q"]');
  search.value='Wheat'; search.dispatchEvent(new w.Event('input',{bubbles:true}));
  const all = await exportClick(w,'xlsx-all');
  assert.equal(all.filename,'farm-all-reports.xlsx');
  const workbook = w.XLSX.read(await blobBytes(w,all.blob),{type:'array'});
  assert.ok(workbook.SheetNames.length > 2);
  assert.equal(new Set(workbook.SheetNames.map(n=>n.toLowerCase())).size,workbook.SheetNames.length);
  const activityRows = w.XLSX.utils.sheet_to_json(workbook.Sheets['Activity ledger'],{header:1});
  assert.ok(activityRows.some(row=>row.includes('Top dressing')));
  assert.ok(activityRows.some(row=>row.includes('Unscheduled')));
  dom.window.close();
});

test('overview and builder views switch accessibly without hiding the export builder by default', () => {
  const {dom,w} = harness();
  assert.equal(w.document.getElementById('reports-builder').hidden,false);
  assert.equal(w.document.getElementById('reports-overview').hidden,true);
  const overview = w.document.querySelector('[data-report-view="overview"]'); overview.click();
  assert.equal(w.document.getElementById('reports-overview').hidden,false);
  assert.equal(overview.getAttribute('aria-selected'),'true');
  dom.window.close();
});
