const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers');
const db = require('../knowledge/crop-intelligence-database/villicus-crop-knowledge.json');
const library = require('../knowledge/crop-intelligence-database/crop-operation-library.json');

global.FARM_KB = { operationLibrary: () => library };
const FARM_OPERATIONS = require('../farm-operations.js');

function cropRecord(id) {
  return db.crops.find(crop => crop.id === id);
}

function scheduleFor(id, locallyApplicable = true) {
  const template = cropRecord(id).calendar_template || {};
  return {
    ...template,
    engineStages:template.engine_stages || [],
    tasks:template.tasks || [],
    source_ids:template.source_ids || [],
    locallyApplicable,
    status:template.status || 'reference_only',
  };
}

function guideFor(id) {
  return db.farm_intelligence_guides.find(guide => guide.crop_id === id);
}
function fieldGuideFor(id) {
  return db.field_guides.find(guide => guide.crop_id === id);
}

test('the crop operation library restores the detailed historical cost inventory without old prices', () => {
  assert.equal(Object.keys(library.crops).length, 10);
  const total = Object.values(library.crops).reduce((sum, crop) => sum + crop.budget_lines.length, 0);
  assert.equal(total, 231);
  for (const crop of Object.values(library.crops)) {
    assert.ok(crop.budget_lines.length >= 17, `${crop.display_name} should retain its stage cost lines`);
    for (const line of crop.budget_lines) {
      assert.ok(line.id && line.stage && line.item && line.note, `${crop.display_name} budget rows need usable detail`);
      assert.equal(Object.hasOwn(line, 'ratePerUnit'), false, 'stale rate must not be restored');
    }
  }
  assert.ok(library.crops.cotton.budget_lines.some(line => line.activity === 'IPM' && /threshold/i.test(line.note)));
  assert.ok(library.crops.wheat.budget_lines.some(line => line.referenceDosePerAc > 0 && line.requiresReview));
});

test('fallback cycle guidance follows selected soil profiles and only adds checks at stage transitions', () => {
  const id='wheat';
  const schedule=scheduleFor(id);
  const profiles=FARM_OPERATIONS.soilGroups([
    {id:'field-clay',name:'North Clay',texture:'clay',constraints:['salinity']},
    {id:'field-loam',name:'Home Loam',texture:'loamy',constraints:[]},
  ]);
  const checks=FARM_OPERATIONS.cycleChecklist({
    cropId:id,
    cropName:'Wheat',
    schedule,
    record:library.crops.wheat,
    guide:guideFor(id),
    fieldGroups:profiles,
    regionLabel:'South Punjab, Pakistan',
  });
  const north=checks.filter(task=>task.fieldIds.includes('field-clay'));
  const loam=checks.filter(task=>task.fieldIds.includes('field-loam'));
  assert.ok(north.length >= 4 && north.length < 25, `expected transition checks rather than filler, got ${north.length} tasks`);
  assert.equal(north.length,loam.length);
  assert.ok(north.some(task=>/recheck.*two days/i.test(task.title)));
  assert.ok(north.every(task=>task.detail.includes('Clay or drainage risk') && task.detail.includes('Salinity/sodicity concern')));
  assert.ok(loam.every(task=>task.detail.includes('Loam:')));
  assert.ok(north.filter(task=>/recheck/i.test(task.title)).every(task=>task.title.includes('two days')));
});

test('guided crop-cycle task set uses authored crop-stage operations and suppresses generic fillers', () => {
  const id='mungbean';
  const schedule=scheduleFor(id);
  const tasks=FARM_OPERATIONS.buildTaskSpecs({
    cropId:id,
    cropName:'Mung Bean',
    cycle:{id:'cycle-1',fields:['field-1']},
    schedule,
    record:library.crops.mungbean,
    guide:guideFor(id),
    fieldGuide:fieldGuideFor(id),
    soilProfiles:[{id:'field-1',name:'Field 1',texture:'loamy',constraints:[]}],
    regionLabel:'South Punjab, Pakistan',
  });
  assert.ok(tasks.length >= 18, `expected stage tasks plus local calendar work, got ${tasks.length}`);
  assert.ok(tasks.some(task=>/beneficial insects/i.test(task.title)));
  assert.ok(tasks.some(task=>/moisture/i.test(`${task.title} ${task.action||task.detail||''}`)));
  assert.ok(tasks.every(task=>task.fields.length === 1 && task.fieldIds.length === 1));
  assert.ok(tasks.some(task=>task.avoid) && tasks.some(task=>task.smallWin));
  assert.ok(tasks.every(task=>task.sourceIds.length));
});

test('nursery-sown onion rebases transplant-stage tasks from its nursery start date', () => {
  const guide=fieldGuideFor('onion');
  const tasks=FARM_OPERATIONS.guidedCycleTasks(guide,'onion',[]);
  const nursery=tasks.find(task=>task.title==='Check seed and nursery bed');
  const transplant=tasks.find(task=>task.title==='Inspect transplant depth and spacing');
  assert.equal(nursery.daysFromSow,0);
  assert.equal(nursery.stageStartDay,0);
  assert.equal(transplant.daysFromSow,50);
  assert.equal(transplant.stageStartDay,50);
});

test('the app generator returns dated tasks in chronological order with field-specific notes', () => {
  const id='mungbean';
  const schedule=scheduleFor(id);
  const kb={
    cropId:value=>/mung/i.test(String(value))?'mungbean':'',
    scheduleFor:()=>schedule,
    operationTemplate:()=>library.crops.mungbean,
    getGuide:()=>guideFor(id),
    fieldGuide:()=>fieldGuideFor(id),
    regionContext:()=>({label:'South Punjab, Pakistan'}),
    soilProfile:field=>({texture:field.texture,constraints:field.constraints||[]}),
    operationLibrary:()=>library,
  };
  global.FARM_KB=kb;
  let taskId=0;
  const app=load('app.js',['generateTasksForCycle'],{globals:{
    FARM_KB:kb,
    FARM_OPERATIONS,
    CROP_STAGE_TASKS:{},
    S:{fields:[{id:'field-clay',name:'Clay Field',texture:'clay',constraints:['salinity']},{id:'field-loam',name:'Loam Field',texture:'loamy',constraints:[]}]},
    uid:()=>`generated-${++taskId}`,
    localDateStr:date=>`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`,
  }});
  const tasks=app.generateTasksForCycle({id:'cycle-1',crop:'Mung Bean',fields:['field-clay','field-loam'],start:'2026-05-01'});
  assert.ok(tasks.length >= 18, `app should generate staged field work, got ${tasks.length}`);
  assert.ok(tasks.every((task,index)=>index===0||tasks[index-1].relativeDay<=task.relativeDay));
  assert.ok(tasks.some(task=>task.taskType==='field-guide'&&task.avoid&&task.smallWin));
  const fieldChecks=tasks.filter(task=>task.taskType==='field-guide');
  const clayTasks=fieldChecks.filter(task=>task.fieldIds.includes('field-clay'));
  const loamTasks=fieldChecks.filter(task=>task.fieldIds.includes('field-loam'));
  assert.ok(clayTasks.length>0&&clayTasks.every(task=>task.fieldIds.length===1&&task.note.includes('Selected-field soil note (clay)')&&task.note.includes('Clay or drainage risk')));
  assert.ok(loamTasks.length===clayTasks.length&&loamTasks.every(task=>task.fieldIds.length===1&&task.note.includes('Selected-field soil note (loamy)')&&task.note.includes('Loam:')));
});

test('correcting an observed crop stage shifts only pending tasks at or after that stage', () => {
  const guide=fieldGuideFor('wheat');
  const stage=guide.stages.find(row=>row.id==='tillering');
  const cycle={id:'cycle-stage-fix',crop:'Wheat',start:'2026-03-01'};
  const due=(day)=>{const date=new Date(cycle.start+'T00:00:00');date.setDate(date.getDate()+day);return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;};
  const tasks=[
    {id:'early',cycleId:cycle.id,status:'pending',stageStartDay:10,relativeDay:12,dueDate:due(12)},
    {id:'current',cycleId:cycle.id,status:'pending',stageStartDay:stage.start_day,relativeDay:24,dueDate:due(24)},
    {id:'later',cycleId:cycle.id,status:'pending',stageStartDay:70,relativeDay:70,dueDate:due(70)},
    {id:'done',cycleId:cycle.id,status:'done',stageStartDay:70,relativeDay:70,dueDate:due(70)},
  ];
  const prompts=[String(guide.stages.indexOf(stage)+1),'2026-03-25'];
  let saves=0;
  const app=load('app.js',['correctCycleObservedStage'],{globals:{
    S:{cycles:[cycle],tasks},
    FARM_KB:{cropId:()=> 'wheat',fieldGuide:()=>guide,scheduleFor:()=>null,cycleAnchor:()=>({dayOffset:0})},
    prompt:()=>prompts.shift(),
    localDateStr:date=>`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`,
    afmRefKey:value=>String(value||'').toLowerCase(),
    save:()=>saves++,renderCycles:()=>{},renderDash:()=>{},toast:()=>{},
    document:{getElementById:()=>null},
  }});
  app.correctCycleObservedStage(cycle.id);
  assert.equal(tasks[0].dueDate,due(12),'earlier pending work must retain its date');
  assert.equal(tasks[1].dueDate,due(26),'current-stage pending work should move later by two days');
  assert.equal(tasks[2].dueDate,due(72),'later pending work should move with the stage correction');
  assert.equal(tasks[3].dueDate,due(70),'completed work must remain historical');
  assert.equal(cycle.stageCorrections[0].shiftDays,2);
  assert.equal(cycle.observedStageId,'tillering');
  assert.equal(saves,1);
});

test('budget template loads all stages and avoids South Punjab quantities in another region', () => {
  const id='wheat';
  const schedule=scheduleFor(id,false);
  const guide=guideFor(id);
  const priceKeys=guide.market_price_keys.map(keyId=>db.price_key_catalog.find(key=>key.id===keyId)).filter(Boolean);
  const rows=FARM_OPERATIONS.budgetRows({cropId:id,schedule,record:library.crops.wheat,guide,priceKeys,regionLabel:'Other region'});
  assert.ok(rows.length >= 21);
  assert.ok(rows.every(row=>Number(row.dosePerAc)===0));
  assert.ok(rows.every(row=>/not validated|South Punjab archived reference/i.test(row.note)));
  assert.ok(rows.some(row=>row.knowledgePriceKey==='input.seed.wheat'));
});

test('another region gets observation reminders with a clear calendar-reference limit', () => {
  const id='wheat';
  const schedule=scheduleFor(id,false);
  const checks=FARM_OPERATIONS.cycleChecklist({
    cropId:id,
    cropName:'Wheat',
    schedule,
    record:null,
    guide:guideFor(id),
    fieldGroups:FARM_OPERATIONS.soilGroups([{id:'f1',name:'Field 1',texture:'loamy',constraints:[]}]),
    regionLabel:'Another region',
  });
  assert.ok(checks.length > 0 && checks.length < 25);
  assert.ok(checks.every(task=>task.sourceStatus==='reference_only'&&task.detail.includes('Calendar evidence is not locally matched')));
});
