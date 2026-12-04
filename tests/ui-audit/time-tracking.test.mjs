import assert from 'node:assert/strict';
import {test, after} from 'node:test';
import {build} from 'esbuild';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import fs from 'node:fs';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {installObsidianDom} from '../habits/dom-fixture.mjs';

const require = createRequire(import.meta.url);
const {JSDOM} = createRequire(require.resolve('jest-environment-jsdom'))('jsdom');
const yamlPath = createRequire(require.resolve('jest/package.json')).resolve('js-yaml');
const yaml = require(yamlPath);
const directory = await mkdtemp(path.join(tmpdir(), 'tg-independent-time-'));
after(() => rm(directory, {recursive:true, force:true}));
await build({
 stdin:{contents:`export {renderTimeTrackingSettingTab} from './src/components/features/settings/tabs/TimeTrackingSettingsTab';export * from './src/time-tracking/model';export * from './src/time-tracking/analysis-charts';export * from './src/time-tracking/record-display';export * from './src/time-tracking/calendar-model';export * from './src/time-tracking/TimeCalendar';export * from './src/time-tracking/store';export * from './src/time-tracking/TimeTrackingPage';export * from './src/time-tracking/TimeCategoryManager';export * from './src/utils/retire-task-workspaces';export * from './src/components/features/fluent/managers/ViewStatePersistence';export {migrateSettings} from './src/utils/settings-migration';export * from './tests/ui-audit/fixture.mjs';`,resolveDir:process.cwd(),loader:'ts'},
 bundle:true,format:'esm',platform:'node',outfile:path.join(directory,'time.mjs'),loader:{'.css':'empty'},logLevel:'silent',alias:{'@':path.resolve('src'),'moment':createRequire(require.resolve('obsidian/package.json')).resolve('moment')},
 plugins:[{name:'time-test-host',setup(builder){
  builder.onResolve({filter:/^obsidian$/},()=>({path:'host',namespace:'time-host'}));
  builder.onLoad({filter:/.*/,namespace:'time-host'},()=>({loader:'js',resolveDir:process.cwd(),contents:`export * from ${JSON.stringify(path.resolve('tests/ui-audit/fixture.mjs'))};import {createRequire} from 'node:module';const yaml=createRequire(import.meta.url)(${JSON.stringify(yamlPath)});export const parseYaml=yaml.load;export const stringifyYaml=yaml.dump;`}));
  builder.onLoad({filter:/translations[\\/]helper\.ts$/},()=>({contents:'export const t = text => text;'}));
 }}],
});
const {renderTimeTrackingSettingTab, TimeCategoryManager, TimeRecordDetailsModal, categoryColor, dailyCategoryTotals, pieCategoryTotals, TimeTrackingStore, TimeTrackingPage, TimeEntryModal, TimeCategoryEditModal, MoveTimeEntriesModal, TimeRecordDisplay, sortTimeRecords, retireTaskWorkspaces, ViewStatePersistence, categoryPath, unrecordedIntervals, UNRECORDED_TIME, UNCATEGORIZED_TIME, matchesTimeCategory, analyzeTime, timeRange, localDay, timeEntriesCsv, readTimeState, emptyTimeState, TIME_TRACKING_KEY, newTimeId, migrateSettings, vaultFixture, TFile, TimeCalendar, calendarDays, layoutDayEntries, moveCalendarEntry, resizeCalendarEntry, calendarRange} = await import(pathToFileURL(path.join(directory,'time.mjs')));

function environment() {
 const dom = new JSDOM('<body></body>',{url:'https://obsidian.invalid',pretendToBeVisual:true});
 installObsidianDom(dom.window);
 globalThis.window=dom.window;globalThis.document=dom.window.document;globalThis.HTMLElement=dom.window.HTMLElement;
 const f=vaultFixture(); let writes=0;
 const memory=new Map();f.app.loadLocalStorage=key=>memory.get(key);f.app.saveLocalStorage=(key,value)=>memory.set(key,structuredClone(value));
 f.app.vault.create=async(filePath,content)=>{if(f.files.has(filePath))throw new Error('File exists');const file=new TFile(filePath);f.files.set(filePath,file);f.text.set(filePath,content);return file;};
 f.app.fileManager.processFrontMatter=async(file,change)=>{
  const current=f.text.get(file.path), match=current.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  const frontmatter=yaml.load(match[1]);change(frontmatter);
  await f.app.vault.modify(file,`---\n${yaml.dump(frontmatter)}---\n${current.slice(match[0].length)}`);
  writes++;f.app.vault.trigger('modify',file);
 };
 f.app.fileManager.renameFile=async(file,target)=>{
  const previous=file.path;f.files.delete(previous);f.text.set(target,f.text.get(previous));f.text.delete(previous);file.path=target;f.files.set(target,file);f.app.vault.trigger('rename',file,previous);
 };
 const settings={timeTracking:{dataFile:'Records/Time.md'}};
 const store=new TimeTrackingStore(f.app,settings);store.onload();
 const panels=[];
 const openSettings=(mode='both')=>{const panel=new TimeCategoryManager(f.app,store,document.body,mode);panel.onload();panels.push(panel);return panel;};
 return {...f,dom,settings,store,openSettings,get writes(){return writes;},close(){for(const panel of panels)panel.unload();store.unload();dom.window.close();}};
}
const entry=(start,end,type='Study',description='Read')=>({id:newTimeId(),start:new Date(start).toISOString(),end:new Date(end).toISOString(),type,description});
const flush=()=>new Promise(resolve=>setImmediate(resolve));

test('time tracking migration removes task coupling and adds one movable sidebar view',()=>{
 const settings={taskTimer:{enabled:true},quickCapture:{autoStartTimer:true},viewConfiguration:[]};
 migrateSettings(settings);migrateSettings(settings);
 assert.equal(settings.taskTimer,undefined);assert.equal(settings.quickCapture.autoStartTimer,undefined);
 assert.equal(settings.viewConfiguration.filter(view=>view.id==='time-tracking').length,1);
 assert.equal(settings.viewConfiguration[0].region,'bottom');
});

test('a running period survives store disposal and app reopening in real YAML',async()=>{
 const e=environment();try{
  await e.store.start('Study','Read a book',1000);const id=e.store.active.id;
  const note=e.text.get('Records/Time.md');assert.match(note,/task-genius-time-tracker/);assert.match(note,/Read a book/);
  const reopened=new TimeTrackingStore(e.app,e.settings);await reopened.refresh();
  assert.equal(reopened.active.id,id);assert.equal(reopened.active.start,new Date(1000).toISOString());
  await reopened.finish(id,'stop',61000);assert.equal(reopened.snapshot.entries.length,1);
  assert.equal(Date.parse(reopened.snapshot.entries[0].end)-Date.parse(reopened.snapshot.entries[0].start),60000);reopened.unload();
 }finally{e.close();}
});

test('pause saves only the active period and resume excludes the whole break',async()=>{
 const e=environment();try{
  await e.store.start('Work','Write',1000);await e.store.finish(e.store.active.id,'pause',61000);
  assert.equal(e.store.active.status,'paused');assert.equal(e.store.active.start,null);
  assert.equal(e.store.snapshot.entries.length,1);
  await e.store.resume(e.store.active.id,121000);await e.store.finish(e.store.active.id,'stop',181000);
  assert.equal(e.store.active,null);const report=analyzeTime(e.store.snapshot.entries,-Infinity,Infinity);
  assert.equal(report.total,120000);assert.equal(report.visible.length,2);
 }finally{e.close();}
});

test('stopping a paused timer never adds the paused break as a record',async()=>{
 const e=environment();try{
  await e.store.start('Life','Walk',1000);await e.store.finish(e.store.active.id,'pause',2000);
  await e.store.finish(e.store.active.id,'stop',1000000);
  assert.equal(e.store.snapshot.entries.length,1);assert.equal(e.store.active,null);
 }finally{e.close();}
});

test('double starts and stale stop requests cannot overwrite another active timer',async()=>{
 const e=environment();try{
  const starts=await Promise.allSettled([e.store.start('A','one',1000),e.store.start('B','two',1000)]);
  assert.equal(starts.filter(result=>result.status==='fulfilled').length,1);const first=e.store.active.id;
  await e.store.finish(first,'stop',2000);await e.store.start('B','two',3000);
  await assert.rejects(e.store.finish(first,'stop',4000),/timer changed/);assert.equal(e.store.active.type,'B');
  assert.equal(e.store.snapshot.entries.length,1);
 }finally{e.close();}
});

test('writes use the current note, including externally added records and unrelated properties',async()=>{
 const e=environment();try{
  await e.store.start('Work','one',1000);const active=e.store.active;
  const file=e.files.get('Records/Time.md'),fm=yaml.load(e.text.get(file.path).split('---')[1]);
  fm.owner='keep';fm[TIME_TRACKING_KEY].entries.push(entry(10,500));
  await e.app.vault.modify(file,`---\n${yaml.dump(fm)}---\n\nKeep this body.\n`);
  await e.store.finish(active.id,'stop',2000);
  const saved=e.text.get(file.path);assert.match(saved,/owner: keep/);assert.match(saved,/Keep this body/);
  assert.equal(e.store.snapshot.entries.length,2);
 }finally{e.close();}
});

test('failed writes keep the active timer and do not pretend a period was saved',async()=>{
 const e=environment();try{
  await e.store.start('Work','one',1000);const id=e.store.active.id, disk=e.text.get('Records/Time.md');
  const native=e.app.fileManager.processFrontMatter;e.app.fileManager.processFrontMatter=async()=>{throw new Error('Disk unavailable');};
  await assert.rejects(e.store.finish(id,'stop',2000),/Disk unavailable/);
  assert.equal(e.store.active.id,id);assert.equal(e.store.snapshot.entries.length,0);assert.equal(e.text.get('Records/Time.md'),disk);
  e.app.fileManager.processFrontMatter=native;await e.store.refresh();assert.equal(e.store.error,null);
 }finally{e.close();}
});

test('a broken view subscriber cannot turn a successful save into a write failure',async()=>{
 const e=environment(),original=console.error;let called=0;
 try {
  console.error=()=>{};e.store.subscribe(()=>{throw new Error('Broken view');});e.store.subscribe(()=>called++);
  await e.store.start('Work','one',1000);assert.equal(called,1);
  await e.store.finish(e.store.active.id,'stop',2000);assert.equal(e.store.snapshot.entries.length,1);assert.equal(called,2);
 } finally {console.error=original;e.close();}
});

test('editing the description then clicking stop saves on the first click',async()=>{
 const e=environment();let page;
 try {
  await e.store.start('Study','Original',Date.now()-10000);
  page=new TimeTrackingPage(e.app,e.store,document.body);page.onload();await flush();
  page.descriptionEl.value='Changed';page.descriptionEl.dispatchEvent(new window.Event('change'));page.stopButton.click();await flush();
  assert.equal(e.store.active,null);assert.equal(e.store.snapshot.entries[0].description,'Changed');
 } finally {page?.unload();e.close();}
});

test('a backward wall clock does not destroy the running period',async()=>{
 const e=environment();try{
  await e.store.start('Work','one',1000);const id=e.store.active.id;
  await assert.rejects(e.store.finish(id,'stop',500),/Invalid time entry/);
  assert.equal(e.store.active.id,id);assert.equal(e.store.snapshot.entries.length,0);
 }finally{e.close();}
});

test('malformed and unrelated notes remain untouched',async()=>{
 const e=environment();try{
  const note='---\nowner: someone\n---\nDo not overwrite.\n';await e.app.vault.create('Records/Time.md',note);
  await assert.rejects(e.store.refresh(),/Invalid time tracking file/);
  await assert.rejects(e.store.start('Work','one',1000),/Invalid time tracking file/);
  assert.equal(e.text.get('Records/Time.md'),note);
  assert.throws(()=>readTimeState({...emptyTimeState(),entries:[entry(2000,1000)]}),/Invalid time entry/);
 }finally{e.close();}
});

test('optimistic edit and delete guards preserve changes made by another view',async()=>{
 const e=environment();try{
  const first=entry(1000,3000);await e.store.saveEntry(first);
  await e.store.saveEntry({...first,description:'New'},first);
  await assert.rejects(e.store.saveEntry({...first,type:'Other'},first),/record changed/);
  await assert.rejects(e.store.deleteEntry(first),/record changed/);
  assert.equal(e.store.snapshot.entries[0].description,'New');
  await e.store.deleteEntry(e.store.snapshot.entries[0]);assert.equal(e.store.snapshot.entries.length,0);
 }finally{e.close();}
});

test('repeated sync notifications with identical content do not rebuild the page',async()=>{
 const e=environment();try{
  await e.store.start('Work','one',1000);let changes=0;e.store.subscribe(()=>changes++);
  const file=e.files.get('Records/Time.md');for(let n=0;n<8;n++)e.app.vault.trigger('modify',file);
  await new Promise(resolve=>setTimeout(resolve,250));assert.equal(changes,0);
  const changed=yaml.load(e.text.get(file.path).split('---')[1]);changed[TIME_TRACKING_KEY].active.description='Synced';
  await e.app.vault.modify(file,`---\n${yaml.dump(changed)}---\n`);await e.store.refresh();assert.equal(changes,1);
 }finally{e.close();}
});

test('moving the data note preserves records and the active period, and rejects existing targets',async()=>{
 const e=environment();try{
  await e.store.start('Work','one',1000);const before=e.store.snapshot;let saves=0;
  await e.store.relocate('Journal/Time.md',async()=>{saves++;});assert.equal(saves,1);
  assert.equal(e.store.path,'Journal/Time.md');assert.deepEqual(e.store.snapshot,before);assert.equal(e.files.has('Records/Time.md'),false);
  await e.app.vault.create('Journal/Existing.md','keep');
  await assert.rejects(e.store.relocate('Journal/Existing.md',async()=>{}),/already exists/);
  assert.equal(e.text.get('Journal/Existing.md'),'keep');
  await assert.rejects(e.store.relocate('../elsewhere.md',async()=>{}),/inside the vault/);
 }finally{e.close();}
});

test('a failed settings save rolls a moved note back to its original location',async()=>{
 const e=environment();try{
  await e.store.start('Work','one',1000);const disk=e.text.get('Records/Time.md');
  await assert.rejects(e.store.relocate('Other/Time.md',async()=>{throw new Error('Settings failed');}),/Settings failed/);
  assert.equal(e.store.path,'Records/Time.md');assert.equal(e.text.get('Records/Time.md'),disk);assert.equal(e.files.has('Other/Time.md'),false);
 }finally{e.close();}
});

test('analysis clips cross-midnight periods to the range and applies type and description filters',()=>{
 const start=new Date(2026,11,3,23,30).getTime(),end=new Date(2026,11,4,1).getTime();
 const rows=[entry(start,end,'Study','English'),entry(start,start+600000,'Work','Write')];
 const [from,to]=timeRange('today',new Date(2026,11,4,12).getTime());
 const report=analyzeTime(rows,from,to,'Study','English');
 assert.equal(report.total,3600000);assert.deepEqual(report.byDay,[['2026-12-04',3600000]]);assert.equal(report.visible.length,1);
 const all=analyzeTime(rows,-Infinity,Infinity,'Study');assert.equal(all.total,90*60000);assert.equal(all.byDay.length,2);
 assert.equal(analyzeTime(rows,from,to,'Work').total,0);assert.equal(analyzeTime(rows,from,to,'','Missing').visible.length,0);
});

test('week and custom ranges use local calendar days and include the entire last day',()=>{
 const now=new Date(2026,11,6,15).getTime();const [from,to]=timeRange('week',now);
 assert.equal(localDay(from),'2026-11-30');assert.equal(localDay(to),'2026-12-07');
 const custom=timeRange('custom',now,'2026-12-01','2026-12-03');assert.equal(localDay(custom[1]),'2026-12-04');
 assert.throws(()=>timeRange('custom',now,'2026-12-04','2026-12-03'),/Invalid date range/);
});

test('daily analysis respects the 25-hour daylight-saving transition instead of fixed 24-hour chunks',()=>{
 const previous=process.env.TZ;process.env.TZ='America/New_York';
 try{
  const from=new Date(2026,10,1).getTime(),to=new Date(2026,10,2).getTime();
  assert.equal(to-from,25*3600000);const report=analyzeTime([entry(from,to)],from,to);
  assert.deepEqual(report.byDay,[['2026-11-01',25*3600000]]);
 }finally{if(previous===undefined)delete process.env.TZ;else process.env.TZ=previous;}
});

test('CSV preserves multiline descriptions and escapes quotes',()=>{
 const csv=timeEntriesCsv([entry(1000,61000,'Study,learn','A "quote"\nand a line')]);
 assert.ok(csv.startsWith('\uFEFF'));assert.ok(csv.includes('"Study,learn"'));assert.ok(csv.includes('"A ""quote""\nand a line"'));assert.ok(csv.endsWith('"1"'));
});

test('the real page starts, pauses, resumes and stops without changing task files',async()=>{
 const e=environment();let page;try{
  const taskFile=await e.app.vault.create('Tasks.md','- [ ] Original task\n');
  await e.store.saveCategory({id:'study',name:'Study',parentId:null},[]);
  page=new TimeTrackingPage(e.app,e.store,document.body);page.onload();await flush();
  page.typeEl.value='Study';page.descriptionEl.value='Read';
  page.startButton.click();await flush();assert.equal(e.store.active.status,'running');assert.equal(e.store.active.type,'Study');
  await new Promise(resolve=>setTimeout(resolve,5));page.pauseButton.click();await flush();assert.equal(e.store.active.status,'paused');
  page.startButton.click();await flush();assert.equal(e.store.active.status,'running');
  await new Promise(resolve=>setTimeout(resolve,5));page.stopButton.click();await flush();assert.equal(e.store.active,null);assert.equal(e.store.snapshot.entries.length,2);
  assert.equal(await e.app.vault.read(taskFile),'- [ ] Original task\n');
 }finally{page?.unload();e.close();}
});

test('display ticks keep typed descriptions, focused inputs and the record DOM intact',async()=>{
 const e=environment();let page;try{
  await e.store.start('Study','Read',Date.now()-10000);page=new TimeTrackingPage(e.app,e.store,document.body);page.onload();await flush();
  page.activateTab('analysis');page.descriptionEl.value='Unfinished input';page.descriptionEl.focus();const report=page.reportEl.firstChild,writes=e.writes;
  for(let n=0;n<5;n++)page.updateClock();await e.store.updateActive(e.store.active.id,{type:'Study',description:'Synced description'});
  assert.equal(page.descriptionEl.value,'Unfinished input');assert.equal(document.activeElement,page.descriptionEl);assert.equal(page.reportEl.firstChild,report);assert.equal(e.writes,writes+1);
 }finally{page?.unload();e.close();}
});

test('CSV export clips a cross-midnight record to the selected day',async()=>{
 const e=environment();let page;
 try {
  const a=new Date(2026,11,3,23,30).getTime(),b=new Date(2026,11,4,1).getTime();
  await e.store.saveEntry(entry(a,b));page=new TimeTrackingPage(e.app,e.store,document.body);page.onload();await flush();
  page.activateTab('analysis');page.range='custom';page.from='2026-12-04';page.to='2026-12-04';await page.exportCsv();
  const csv=[...e.text].find(([name])=>name.endsWith('.csv'))[1];
  assert.ok(csv.includes(new Date(2026,11,4).toISOString()));assert.ok(csv.endsWith('"60"'));
 } finally {page?.unload();e.close();}
});

test('the entry editor preserves seconds on description-only edits and keeps invalid periods open',async()=>{
 const e=environment();try{
  const row=entry(new Date(2026,11,3,9,0,13),new Date(2026,11,3,10,0,27));await e.store.saveEntry(row);
  const modal=new TimeEntryModal(e.app,e.store,row);modal.onOpen();
  modal.contentEl.querySelector('textarea').value='Edited description';modal.contentEl.querySelector('form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));await flush();
  assert.equal(e.store.snapshot.entries[0].start,row.start);assert.equal(e.store.snapshot.entries[0].end,row.end);assert.equal(e.store.snapshot.entries[0].description,'Edited description');
  const invalid=new TimeEntryModal(e.app,e.store);invalid.onOpen();invalid.contentEl.querySelector('[aria-label="Time category"]').value='Study';
  const dates=invalid.contentEl.querySelectorAll('input[type=datetime-local]');dates[0].value='2026-12-03T12:00';dates[1].value='2026-12-03T11:00';
  invalid.contentEl.querySelector('form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));await flush();
  assert.ok(document.body.contains(invalid.containerEl));assert.equal(e.store.snapshot.entries.length,1);assert.match(invalid.contentEl.textContent,/Invalid time entry/);invalid.close();
 }finally{e.close();}
});

test('time filters change records and analysis together and the layout fixture uses the real page',async()=>{
 const e=environment();let page;try{
  const now=Date.now();await e.store.saveEntry(entry(now-3600000,now-1800000,'Study','English'));
  await e.store.saveEntry(entry(now-1800000,now,'Work','Write'));
  page=new TimeTrackingPage(e.app,e.store,document.body);page.onload();await flush();
  page.activateTab('analysis');page.range='all';page.renderReport();assert.equal(page.analysis().visible.length,2);
  page.filterType.value='Study';page.filterType.dispatchEvent(new window.Event('change'));assert.equal(page.analysis().visible.length,1);assert.match(page.reportEl.textContent,/00:30/);
  page.setSearchQuery('Missing');assert.equal(page.analysis().visible.length,0);
  page.setSearchQuery('');page.category='';page.renderReport();
  if(process.env.TG_LAYOUT_DIR){await writeFile(path.join(process.env.TG_LAYOUT_DIR,'time-tracking.html'),page.containerEl.outerHTML);}
 }finally{page?.unload();e.close();}
});

test('calendar splits overnight records without changing the original time entry',()=>{
 const value=entry(new Date(2026,11,3,23),new Date(2026,11,4,1));
 const first=layoutDayEntries([value],new Date(2026,11,3)),second=layoutDayEntries([value],new Date(2026,11,4));
 assert.equal(first[0].startMinute,1380);assert.equal(first[0].endMinute,1440);assert.equal(first[0].endsHere,false);
 assert.equal(second[0].startMinute,0);assert.equal(second[0].endMinute,60);assert.equal(second[0].startsHere,false);
 assert.equal(first[0].entry,value);assert.equal(second[0].entry,value);
});

test('overlapping calendar entries receive separate lanes and touching periods reuse space',()=>{
 const day=new Date(2026,11,3),at=(h,m=0)=>new Date(2026,11,3,h,m);
 const rows=[entry(at(8),at(10)),entry(at(9),at(10)),entry(at(10),at(11))];
 const layout=layoutDayEntries(rows,day);
 assert.equal(layout[0].lanes,2);assert.equal(layout[1].lanes,2);assert.notEqual(layout[0].lane,layout[1].lane);assert.equal(layout[2].lanes,1);
});

test('moving a time block preserves duration and exact seconds across DST and dates',()=>{
 const previous=process.env.TZ;process.env.TZ='America/New_York';
 try {
  const original=entry(new Date(2026,2,7,10,0,13),new Date(2026,2,7,11,0,27));
  const moved=moveCalendarEntry(original,1,30);
  assert.equal(new Date(moved.start).getHours(),10);assert.equal(new Date(moved.start).getMinutes(),30);assert.equal(new Date(moved.start).getSeconds(),13);
  assert.equal(Date.parse(moved.end)-Date.parse(moved.start),Date.parse(original.end)-Date.parse(original.start));
 } finally {if(previous===undefined)delete process.env.TZ;else process.env.TZ=previous;}
});

test('resizing cannot produce negative time, and January weekly ranges stay calendar-correct',()=>{
 const original=entry(new Date(2026,11,3,8),new Date(2026,11,3,9));
 assert.equal(Date.parse(resizeCalendarEntry(original,'end',new Date(2026,11,3,7)).end)-Date.parse(original.start),60000);
 const days=calendarDays(new Date(2027,0,1),'week');assert.equal(localDay(days[0]),'2026-12-28');assert.equal(localDay(days[6]),'2027-01-03');
 const range=calendarRange(new Date(2027,0,1),'week');assert.equal(localDay(range[1]),'2027-01-04');
});

function calendarFixture(e,callbacks={}) {
 const actions={create:[],edit:[],change:[],delete:[],continue:[]};
 const calendar=new TimeCalendar(document.body,{onCreate:(...dates)=>actions.create.push(dates),onEdit:value=>actions.edit.push(value),onChange:async(value,original)=>actions.change.push([value,original]),onDelete:value=>actions.delete.push(value),onContinue:value=>actions.continue.push(value),onEditRunning(){},...callbacks});
 calendar.onload();calendar.anchor=new Date(2026,11,3);calendar.renderGrid();
 calendar.columns.forEach((column,index)=>column.getBoundingClientRect=()=>({left:48+index*100,top:0,width:100,height:1536,right:148+index*100,bottom:1536}));
 calendar.scrollEl.getBoundingClientRect=()=>({left:0,top:0,width:748,height:2000,right:748,bottom:2000});
 const pointer=(x,y)=>({button:0,pointerId:1,pointerType:'mouse',clientX:x,clientY:y,preventDefault(){}});
 return {calendar,actions,pointer};
}

test('calendar drag-select prepopulates a period and Escape never creates a record',()=>{
 const e=environment();let calendar;try{
  const fixture=calendarFixture(e);({calendar}=fixture);const {pointer,actions}=fixture;
  calendar.pointerDown(pointer(400,8*64),null,null);calendar.pointerMove(pointer(400,9*64));
  assert.ok(document.querySelector('.tg-time-drag-tooltip'));
  calendar.pointerUp(pointer(400,9*64));assert.equal(actions.create.length,1);
  assert.equal(actions.create[0][0].getHours(),8);assert.equal(actions.create[0][1].getHours(),9);
  calendar.pointerDown(pointer(400,10*64),null,null);calendar.pointerMove(pointer(400,11*64));
  window.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape'}));calendar.pointerUp(pointer(400,11*64));
  assert.equal(actions.create.length,1);assert.equal(document.querySelector('.tg-time-drag-tooltip'),null);assert.equal(document.querySelector('.tg-time-drag-preview'),null);
 }finally{calendar?.unload();e.close();}
});

test('calendar moves and resizes saved records through the guarded Markdown store',async()=>{
 const e=environment();let calendar;try{
  const original=entry(new Date(2026,11,3,8),new Date(2026,11,3,9),'Study','Calendar record');await e.store.saveEntry(original);
  const fixture=calendarFixture(e,{onChange:async(value,previous)=>e.store.saveEntry(value,previous)});({calendar}=fixture);const {pointer}=fixture;
  calendar.setEntries([original],null);
  calendar.pointerDown(pointer(400,8.5*64),original,null);calendar.pointerMove(pointer(500,9.5*64));calendar.pointerUp(pointer(500,9.5*64));await flush();
  const moved=e.store.snapshot.entries[0];assert.equal(localDay(Date.parse(moved.start)),'2026-12-04');assert.equal(new Date(moved.start).getHours(),9);assert.equal(Date.parse(moved.end)-Date.parse(moved.start),3600000);
  calendar.setEntries([moved],null);calendar.pointerDown(pointer(500,10*64),moved,'end');calendar.pointerMove(pointer(500,11*64));calendar.pointerUp(pointer(500,11*64));await flush();
  assert.equal(new Date(e.store.snapshot.entries[0].end).getHours(),11);assert.equal(e.store.snapshot.entries[0].type,'Study');assert.equal(e.store.snapshot.entries[0].description,'Calendar record');
 }finally{calendar?.unload();e.close();}
});

test('week navigation changes the title, day headings switch modes, and clock updates retain block nodes',()=>{
 const e=environment();let calendar;try{
  ({calendar}=calendarFixture(e));const original=entry(new Date(2026,11,3,8),new Date(2026,11,3,9));calendar.setEntries([original],null);
  const node=document.querySelector('.tg-time-calendar-entry');calendar.setEntries(structuredClone([original]),null);calendar.updateNow(new Date(2026,11,3,10).getTime());assert.equal(document.querySelector('.tg-time-calendar-entry'),node);
  assert.match(calendar.dateLabel.textContent,/49/);const title=calendar.dateLabel.textContent;calendar.navigate(1);assert.notEqual(calendar.dateLabel.textContent,title);assert.equal(localDay(calendar.getRange()[0]),'2026-12-07');
  calendar.containerEl.querySelector('.tg-time-calendar-day-heading').click();assert.equal(calendar.days.length,1);
 }finally{calendar?.unload();e.close();}
});

test('the main page defaults to a time grid and exposes analysis on its own tab',async()=>{
 const e=environment();let page;try{
  page=new TimeTrackingPage(e.app,e.store,document.body);page.onload();await flush();
  assert.equal(page.containerEl.dataset.timeTab,'calendar');assert.ok(page.containerEl.querySelector('.tg-time-calendar-body'));assert.equal(page.analysisPanel.hidden,true);
  page.tabButtons.get('analysis').click();assert.equal(page.containerEl.dataset.timeTab,'analysis');assert.equal(page.calendar.containerEl.hidden,true);assert.ok(page.reportEl.querySelector('.tg-time-summary'));
  page.tabButtons.get('calendar').click();assert.equal(page.containerEl.dataset.timeTab,'calendar');
 }finally{page?.unload();e.close();}
});

test('manual category moves preserve whole parent branches, child order, colors and recorded periods',async()=>{
 const e=environment();try{
  const add=c=>e.store.saveCategory(c,e.store.snapshot.categories);await add({id:'a',name:'A',parentId:null,color:'#123456'});await add({id:'b',name:'B',parentId:'a'});await add({id:'c',name:'C',parentId:'a'});await add({id:'d',name:'D',parentId:null});
  const original=entry(1000,61000,'A / B');await e.store.saveEntry(original);await e.store.start('A / C','Running',100000);const active=e.store.snapshot.active;
  await e.store.moveCategory('d','up',e.store.snapshot.categories);assert.deepEqual(e.store.snapshot.categories.map(c=>c.id),['d','a','b','c']);
  await e.store.moveCategory('c','up',e.store.snapshot.categories);assert.deepEqual(e.store.snapshot.categories.map(c=>c.id),['d','a','c','b']);assert.deepEqual(e.store.snapshot.entries,[original]);assert.deepEqual(e.store.snapshot.active,active);assert.equal(e.store.snapshot.categories.find(c=>c.id==='a').color,'#123456');
  const stale=e.store.snapshot.categories;await e.store.moveCategory('a','up',stale);await assert.rejects(e.store.moveCategory('b','up',stale),/Categories changed/);
  const reopened=new TimeTrackingStore(e.app,e.settings);await reopened.refresh();assert.deepEqual(reopened.snapshot.categories.map(c=>c.id),['a','c','b','d']);reopened.unload();
 }finally{e.close();}
});

test('manual order buttons move categories within their level and stay disabled at boundaries',async()=>{
 const e=environment();try{
  await e.store.saveCategory({id:'a',name:'A',parentId:null},[]);await e.store.saveCategory({id:'b',name:'B',parentId:null},e.store.snapshot.categories);
  const panel=e.openSettings('catalog');assert.equal(panel.catalog.querySelector('[aria-label="Move category up: A"]').disabled,true);panel.catalog.querySelector('[aria-label="Move category up: B"]').click();await flush();assert.deepEqual(e.store.snapshot.types,['B','A']);
 }finally{e.close();}
});

test('analysis remembers custom dates across tab changes and reopening, including range presets',async()=>{
 const e=environment();let first,second;try{
  first=new TimeTrackingPage(e.app,e.store,document.body);first.onload();await flush();first.activateTab('analysis');first.rangeSelect.value='custom';first.rangeSelect.dispatchEvent(new window.Event('change'));
  first.fromInput.value='2026-11-01';first.fromInput.dispatchEvent(new window.Event('change'));first.toInput.value='2026-11-15';first.toInput.dispatchEvent(new window.Event('change'));
  first.activateTab('calendar');first.calendar.navigate(1);first.activateTab('analysis');assert.equal(first.from,'2026-11-01');assert.equal(first.to,'2026-11-15');first.unload();first=null;
  second=new TimeTrackingPage(e.app,e.store,document.body);second.onload();await flush();second.activateTab('analysis');assert.equal(second.range,'custom');assert.equal(second.fromInput.value,'2026-11-01');assert.equal(second.toInput.value,'2026-11-15');assert.equal(second.containerEl.querySelector('.tg-time-custom-range').hidden,false);
  second.rangeSelect.value='month';second.rangeSelect.dispatchEvent(new window.Event('change'));second.unload();second=null;const third=new TimeTrackingPage(e.app,e.store,document.body);third.onload();assert.equal(third.range,'month');third.unload();
 }finally{first?.unload();second?.unload();e.close();}
});

test('invalid analysis dates never overwrite the last usable range and malformed preferences fall back',async()=>{
 const e=environment();let page;try{
  e.app.saveLocalStorage('task-genius-time-analysis-range:v1',{range:'custom',from:'2026-02-31',to:'2026-12-01'});
  page=new TimeTrackingPage(e.app,e.store,document.body);page.onload();await flush();assert.equal(page.range,'week');page.activateTab('analysis');page.rangeSelect.value='custom';page.rangeSelect.dispatchEvent(new window.Event('change'));const saved=e.app.loadLocalStorage('task-genius-time-analysis-range:v1');page.fromInput.value='2027-12-01';page.fromInput.dispatchEvent(new window.Event('change'));assert.deepEqual(e.app.loadLocalStorage('task-genius-time-analysis-range:v1'),saved);
  page.rangeSelect.value='today';page.rangeSelect.dispatchEvent(new window.Event('change'));assert.equal(e.app.loadLocalStorage('task-genius-time-analysis-range:v1').range,'today');
 }finally{page?.unload();e.close();}
});

test('phone controls move the same live fields into a modal and restore them without losing unfinished input',async()=>{
 const e=environment();let page;try{
  page=new TimeTrackingPage(e.app,e.store,document.body);page.onload();await flush();page.activateTab('analysis');page.descriptionEl.value='Unsaved description';const input=page.descriptionEl,timer=page.timerEl;
  page.openMobileControls();assert.ok(page.controlsModal.contentEl.contains(input));assert.equal(page.controlsModal.contentEl.querySelector('.tg-time-analysis-controls'),page.analysisControls);page.controlsModal.close();assert.equal(page.timerEl,timer);assert.equal(page.descriptionEl,input);assert.equal(input.value,'Unsaved description');assert.ok(page.containerEl.contains(timer));assert.equal(e.writes,0);
  page.openMobileControls();page.unload();page=null;assert.equal(document.querySelector('.tg-time-controls-modal'),null);
 }finally{page?.unload();e.close();}
});

test('one time settings page keeps general, category and bulk functions in independent inner tabs',async()=>{
 const e=environment();let panels=[];try{
  const root=document.body.createDiv(),plugin={settings:e.settings,timeTrackingStore:e.store,saveSettings:async()=>{},openTimeTracking:async()=>{}};
  panels=renderTimeTrackingSettingTab({app:e.app,plugin},root);await flush();const buttons=root.querySelectorAll('.tg-time-settings-tabs button');assert.equal(buttons.length,3);assert.equal(buttons[0].getAttribute('aria-selected'),'true');assert.equal(panels[0].containerEl.parentElement.hidden,true);
  buttons[1].click();assert.equal(panels[0].containerEl.parentElement.hidden,false);assert.equal(panels[1].containerEl.parentElement.hidden,true);buttons[2].click();assert.equal(panels[0].containerEl.parentElement.hidden,true);assert.equal(panels[1].containerEl.parentElement.hidden,false);
  const settingsSource=fs.readFileSync('src/setting.ts','utf8');assert.doesNotMatch(settingsSource,/id: "time-categories"|id: "time-records"/);assert.equal(e.writes,0);
 }finally{panels.forEach(panel=>panel.unload());e.close();}
});

test('legacy labels become stable categories without changing entries, active time or writing on read',async()=>{
 const e=environment();try{
  const original=entry(1000,61000,'游戏'),state={version:1,types:['游戏','学习','吃饭'],entries:[original],active:null};
  await e.app.vault.create('Records/Time.md',`---\n${yaml.dump({[TIME_TRACKING_KEY]:state,owner:'keep'})}---\nBody\n`);
  const disk=e.text.get('Records/Time.md');await e.store.refresh();
  assert.equal(e.writes,0);assert.equal(e.text.get('Records/Time.md'),disk);
  assert.deepEqual(e.store.snapshot.entries,[original]);assert.deepEqual(e.store.snapshot.categories,readTimeState(state).categories);
  assert.deepEqual(e.store.snapshot.categories.map(c=>c.name),state.types);
 }finally{e.close();}
});

test('category hierarchy renames and moves records plus the active timer atomically with exact timestamps',async()=>{
 const e=environment();try{
  const add=c=>e.store.saveCategory(c,e.store.snapshot.categories);
  await add({id:'work',name:'Work',parentId:null});await add({id:'life',name:'Life',parentId:null});await add({id:'write',name:'Write',parentId:'work'});
  const original=entry(1013,61234,'Work / Write','A\nB');await e.store.saveEntry(original);await e.store.start('Work / Write','Timer',1000);
  await add({id:'work',name:'Creation',parentId:null});
  assert.equal(e.store.snapshot.entries[0].type,'Creation / Write');assert.equal(e.store.active.type,'Creation / Write');
  await add({id:'write',name:'Write',parentId:'life'});const changed=e.store.snapshot.entries[0];
  assert.deepEqual(changed,{...original,type:'Life / Write'});assert.equal(e.store.active.type,'Life / Write');
  const reopened=new TimeTrackingStore(e.app,e.settings);await reopened.refresh();assert.deepEqual(reopened.snapshot,e.store.snapshot);reopened.unload();
 }finally{e.close();}
});

test('category validation rejects duplicates, third levels and moving a populated parent under a child',async()=>{
 const e=environment();try{
  const add=c=>e.store.saveCategory(c,e.store.snapshot.categories);
  await add({id:'a',name:'A',parentId:null});await add({id:'b',name:'B',parentId:'a'});
  const disk=e.text.get('Records/Time.md');
  await assert.rejects(add({id:'c',name:'C',parentId:'b'}),/two category levels/);
  await assert.rejects(add({id:'a',name:'A',parentId:'b'}),/two category levels/);
  await assert.rejects(add({id:'c',name:'B',parentId:'a'}),/already exists/);
  assert.equal(e.text.get('Records/Time.md'),disk);
 }finally{e.close();}
});

test('stale category editors cannot undo changes made in another view',async()=>{
 const e=environment();try{
  await e.store.saveCategory({id:'a',name:'A',parentId:null},[]);const old=e.store.snapshot.categories;
  await e.store.saveCategory({id:'a',name:'B',parentId:null},old);const disk=e.text.get('Records/Time.md');
  await assert.rejects(e.store.saveCategory({id:'a',name:'C',parentId:null},old),/Categories changed/);
  await assert.rejects(e.store.removeCategory('a','',old),/Categories changed/);assert.equal(e.text.get('Records/Time.md'),disk);
 }finally{e.close();}
});

test('removing a parent transfers all child records and the paused timer rather than deleting them',async()=>{
 const e=environment();try{
  const add=c=>e.store.saveCategory(c,e.store.snapshot.categories);
  await add({id:'a',name:'A',parentId:null});await add({id:'b',name:'B',parentId:'a'});await add({id:'c',name:'C',parentId:null});
  await e.store.saveEntry(entry(1000,2000,'A'));await e.store.start('A / B','Child',3000);await e.store.finish(e.store.active.id,'pause',4000);
  const before=e.store.snapshot.entries;await e.store.removeCategory('a','C',e.store.snapshot.categories);
  assert.deepEqual(e.store.snapshot.entries,before.map(row=>({...row,type:'C'})));assert.equal(e.store.active.type,'C');assert.equal(e.store.active.status,'paused');
  assert.deepEqual(e.store.snapshot.types,['C']);
 }finally{e.close();}
});

test('batch reclassification changes only selected categories and preserves external unrelated frontmatter',async()=>{
 const e=environment();try{
  const a=entry(1000,2000,'A','Exact\ntext'),b=entry(3000,4000,'B');await e.store.saveEntry(a);await e.store.saveEntry(b);
  const disk=e.text.get('Records/Time.md');e.text.set('Records/Time.md',disk.replace('version: 1','version: 1\n  custom: keep'));
  const writes=e.writes;await e.store.reclassifyEntries([a],'B');
  assert.equal(e.writes,writes+1);assert.deepEqual(e.store.snapshot.entries,[{...a,type:'B'},b]);assert.match(e.text.get('Records/Time.md'),/custom: keep/);
 }finally{e.close();}
});

test('one stale batch member, deleted target or disk failure aborts the whole batch',async()=>{
 const e=environment();try{
  const a=entry(1000,2000,'A'),b=entry(3000,4000,'B');await e.store.saveEntry(a);await e.store.saveEntry(b);
  await e.store.saveEntry({...b,description:'External'},b);const disk=e.text.get('Records/Time.md');
  await assert.rejects(e.store.reclassifyEntries([a,b],'B'),/record changed/);assert.equal(e.text.get('Records/Time.md'),disk);
  await assert.rejects(e.store.reclassifyEntries([a],'Missing'),/existing destination/);
  const original=e.app.fileManager.processFrontMatter;e.app.fileManager.processFrontMatter=async()=>{throw Error('Disk full');};
  await assert.rejects(e.store.reclassifyEntries([a],'B'),/Disk full/);assert.equal(e.store.snapshot.entries[0].type,'A');
  e.app.fileManager.processFrontMatter=original;
 }finally{e.close();}
});

test('managed recording refuses a deleted category but supports a genuinely uncategorized period',async()=>{
 const e=environment();try{
  await e.store.saveCategory({id:'a',name:'A',parentId:null},[]);await e.store.removeCategory('a','',e.store.snapshot.categories);
  await assert.rejects(e.store.start('A','',1000,true),/existing destination/);
  await assert.rejects(e.store.saveEntry(entry(1000,2000,'A'),undefined,true),/existing destination/);
  await e.store.start('','Uncategorized',1000,true);await e.store.finish(e.store.active.id,'stop',2000);
  assert.equal(e.store.snapshot.entries[0].type,'');assert.deepEqual(e.store.snapshot.types,[]);
 }finally{e.close();}
});

test('unrecorded intervals union overlaps, clip boundaries, exclude running time and never include the future',()=>{
 const rows=[entry(2000,5000),entry(4000,7000),entry(-1000,1000),entry(15000,20000)];
 assert.deepEqual(unrecordedIntervals(rows,null,0,20000,10000),[[1000,2000],[7000,10000]]);
 assert.deepEqual(unrecordedIntervals(rows,{id:'running',start:new Date(8000).toISOString(),type:'',description:'',status:'running'},0,20000,10000),[[1000,2000],[7000,8000]]);
 assert.deepEqual(unrecordedIntervals(rows,null,11000,20000,10000),[]);
});

test('unrecorded all-time range starts on the first recorded local day and respects a 25-hour day',()=>{
 const previous=process.env.TZ;process.env.TZ='America/New_York';try{
  const from=new Date(2026,10,1).getTime(),to=new Date(2026,10,2).getTime();
  assert.deepEqual(unrecordedIntervals([],null,from,to,to),[[from,to]]);assert.equal(to-from,25*3600000);
  const gaps=unrecordedIntervals([entry(from+3600000,from+7200000)],null,-Infinity,Infinity,to);
  assert.equal(gaps.reduce((sum,[a,b])=>sum+b-a,0),24*3600000);
 }finally{if(previous===undefined)delete process.env.TZ;else process.env.TZ=previous;}
});

test('separate settings panels replace the category tab and child creation uses selects',async()=>{
 const e=environment();let page;try{
  await e.store.saveCategory({id:'work',name:'Work',parentId:null},[]);
  page=new TimeTrackingPage(e.app,e.store,document.body);page.onload();await flush();const catalog=e.openSettings("catalog");
  assert.deepEqual([...page.tabButtons.keys()],['calendar','analysis']);assert.equal(page.containerEl.querySelector('.tg-time-categories-panel'),null);assert.ok(catalog.catalog);assert.equal(catalog.rows,undefined);assert.equal(e.openSettings('records').catalog,undefined);
  const modal=new TimeCategoryEditModal(e.app,e.store);modal.onOpen();modal.contentEl.querySelector('input').value='Writing';modal.contentEl.querySelector('select').value='work';modal.contentEl.querySelector('form').dispatchEvent(new window.Event('submit',{cancelable:true}));await flush();
  assert.ok(e.store.snapshot.types.includes('Work / Writing'));assert.ok([...page.typeEl.options].some(option=>option.value==='Work / Writing'));
  const edit=new TimeEntryModal(e.app,e.store);edit.onOpen();assert.equal(edit.contentEl.querySelector('[aria-label="Time category"]').tagName,'SELECT');edit.close();
 }finally{page?.unload();e.close();}
});

test('bulk source parent includes its children, select-all covers matches and cancel writes nothing',async()=>{
 const e=environment();let page;try{
  const add=c=>e.store.saveCategory(c,e.store.snapshot.categories);await add({id:'a',name:'A',parentId:null});await add({id:'b',name:'B',parentId:'a'});await add({id:'c',name:'C',parentId:null});
  await e.store.saveEntry(entry(1000,2000,'A'));await e.store.saveEntry(entry(3000,4000,'A / B'));await e.store.saveEntry(entry(5000,6000,'C'));
  page=new TimeTrackingPage(e.app,e.store,document.body);page.onload();await flush();const manager=e.openSettings();
  manager.source.value='A';manager.source.dispatchEvent(new window.Event('change'));assert.equal(manager.matching.length,2);
  manager.selectAll.click();assert.equal(manager.selected.size,2);const writes=e.writes;
  const cancel=new MoveTimeEntriesModal(e.app,e.store,manager.matching,'C',()=>{});cancel.onOpen();cancel.close();await flush();assert.equal(e.writes,writes);
  manager.search.value='Missing';manager.search.dispatchEvent(new window.Event('input'));assert.equal(manager.selected.size,0);assert.equal(manager.move.disabled,true);
 }finally{page?.unload();e.close();}
});

test('batch confirmation moves the chosen rows and updates classification in calendar and reports',async()=>{
 const e=environment();let page;try{
  const now=Date.now(),a=entry(now-7200000,now-3600000,'A');await e.store.saveEntry(a);await e.store.saveEntry(entry(now-3600000,now,'B'));
  page=new TimeTrackingPage(e.app,e.store,document.body);page.onload();await flush();let done=0;
  const modal=new MoveTimeEntriesModal(e.app,e.store,[a],'B',()=>done++);modal.onOpen();modal.contentEl.querySelector('[aria-label="Move selected records"]').click();await flush();
  assert.equal(done,1);assert.equal(page.calendar.entries.filter(row=>row.type==='B').length,2);page.activateTab('analysis');assert.equal(page.analysis().byType[0][0],'B');
 }finally{page?.unload();e.close();}
});

test('unrecorded view is derived from all categories despite filters and does not become editable records',async()=>{
 const e=environment();let page;try{
  const now=Date.now();await e.store.saveEntry(entry(now-3600000,now-1800000,'A'));page=new TimeTrackingPage(e.app,e.store,document.body);page.onload();await flush();
  const writes=e.writes;page.category=UNRECORDED_TIME;page.syncCalendar();assert.equal(page.calendar.entries.length,0);assert.equal(page.calendar.coverageEntries.length,1);
  page.activateTab('analysis');assert.ok(page.analysis().unrecorded>0);assert.equal(page.analysis().visible.length,0);assert.equal(e.writes,writes);
  page.category='A';page.syncCalendar();assert.equal(page.calendar.showGaps,false);
  assert.equal(matchesTimeCategory('',UNCATEGORIZED_TIME),true);assert.equal(matchesTimeCategory('A / Child','A'),true);assert.equal(matchesTimeCategory('AA','A'),false);
 }finally{page?.unload();e.close();}
});

test('record sorting handles all five choices without mutating records and uses the clipped report duration',()=>{
 const rows=[{entry:{...entry(1000,9000,'B'),id:'b'},duration:8000},{entry:{...entry(2000,10000,'A'),id:'a'},duration:3000},{entry:{...entry(3000,4000,''),id:'c'},duration:1000}],before=JSON.stringify(rows);
 const ids=sort=>sortTimeRecords(rows,sort).map(row=>row.entry.id);
 assert.deepEqual(ids('newest'),['c','a','b']);assert.deepEqual(ids('oldest'),['b','a','c']);assert.deepEqual(ids('longest'),['b','a','c']);assert.deepEqual(ids('shortest'),['c','a','b']);assert.equal(ids('category')[0],'a');assert.equal(JSON.stringify(rows),before);
});

test('category colors persist, inherit, reset and reject invalid writes without changing periods',async()=>{
 const e=environment();try{
  await e.store.saveCategory({id:'work',name:'Work',parentId:null,color:'#123456'},[]);
  await e.store.saveCategory({id:'writing',name:'Writing',parentId:'work'},e.store.snapshot.categories);
  const original=entry(Date.now()-60000,Date.now(),'Work / Writing','Exact seconds');await e.store.saveEntry(original);
  assert.equal(categoryColor(original.type,e.store.snapshot.categories),'#123456');
  const child=e.store.snapshot.categories.find(c=>c.id==='writing');await e.store.saveCategory({...child,color:'#abcdef'},e.store.snapshot.categories);
  assert.equal(categoryColor(original.type,e.store.snapshot.categories),'#abcdef');
  assert.deepEqual(e.store.snapshot.entries,[original]);
  const reopened=new TimeTrackingStore(e.app,e.settings);await reopened.refresh();assert.equal(categoryColor(original.type,reopened.snapshot.categories),'#abcdef');
  const writes=e.writes;await assert.rejects(e.store.saveCategory({...child,color:'red;broken'},e.store.snapshot.categories),/Invalid category color/);assert.equal(e.writes,writes);
  await e.store.saveCategory(child,e.store.snapshot.categories);assert.equal(categoryColor(original.type,e.store.snapshot.categories),'#123456');reopened.unload();
 }finally{e.close();}
});

test('category editor saves a picked color and reset returns to inherited color',async()=>{
 const e=environment();try{
  await e.store.saveCategory({id:'a',name:'A',parentId:null,color:'#123456'},[]);
  const modal=new TimeCategoryEditModal(e.app,e.store,e.store.snapshot.categories[0]);modal.open();
  const color=modal.contentEl.querySelector('input[type=color]');assert.equal(color.value,'#123456');color.value='#aa4455';color.dispatchEvent(new window.Event('input'));
  modal.contentEl.querySelector('form').dispatchEvent(new window.Event('submit',{cancelable:true}));await flush();assert.equal(e.store.snapshot.categories[0].color,'#aa4455');
  const reset=new TimeCategoryEditModal(e.app,e.store,e.store.snapshot.categories[0]);reset.open();reset.contentEl.querySelector('[aria-label="Use default color"]').click();reset.contentEl.querySelector('form').dispatchEvent(new window.Event('submit',{cancelable:true}));await flush();assert.equal(e.store.snapshot.categories[0].color,undefined);
 }finally{e.close();}
});

test('daily colored segments clip at range boundaries and local midnight across DST',()=>{
 const previous=process.env.TZ;process.env.TZ='America/New_York';try{
  const from=new Date(2026,9,31,23).getTime(),to=new Date(2026,10,2,1).getTime();
  const rows=[entry(from-3600000,to+3600000,'A'),entry(new Date(2026,10,1,12),new Date(2026,10,1,13),'B')];
  const days=dailyCategoryTotals(rows,from,to);assert.deepEqual(days.map(d=>d.day),['2026-10-31','2026-11-01','2026-11-02']);assert.deepEqual(days.map(d=>d.total),[3600000,26*3600000,3600000]);assert.equal(days[1].types.find(([type])=>type==='A')[1],25*3600000);
 }finally{if(previous===undefined)delete process.env.TZ;else process.env.TZ=previous;}
});

test('pie totals combine children with their parent and retain uncategorized and gaps separately',()=>{
 const categories=[{id:'a',name:'A',parentId:null},{id:'b',name:'B',parentId:'a'}];
 assert.deepEqual(pieCategoryTotals([['A',10],['A / B',20],['',5],[UNRECORDED_TIME,40]],categories),[[UNRECORDED_TIME,40],['A',30],['',5]]);
});

test('chart clicks and keyboard open scoped details, while the analysis page has no permanent detail list',async()=>{
 const e=environment();let page;try{
  const day=new Date();day.setHours(0,0,0,0);const start=day.getTime();
  await e.store.saveCategory({id:'a',name:'A',parentId:null,color:'#123456'},[]);await e.store.saveCategory({id:'b',name:'B',parentId:'a'},e.store.snapshot.categories);
  await e.store.saveEntry(entry(start-3600000,start+3600000,'A','Cross midnight'));await e.store.saveEntry(entry(start+7200000,start+10800000,'A / B','Child'));
  page=new TimeTrackingPage(e.app,e.store,document.body);page.onload();await flush();page.activateTab('analysis');page.range='today';page.renderReport();
  assert.equal(page.analysisPanel.querySelector('.tg-time-records'),null);assert.equal(page.analysisPanel.querySelector('.tg-time-entry'),null);
  assert.equal(page.reportEl.querySelector('.tg-time-day-segment').style.backgroundColor,'rgb(18, 52, 86)');
  page.reportEl.querySelector('.tg-time-pie [data-time-type="A"]').dispatchEvent(new window.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
  let modal=document.querySelector('.tg-time-details-modal');assert.equal(modal.querySelectorAll('.tg-time-entry').length,2);assert.match(modal.querySelector('.tg-time-detail-total').textContent,/02:00/);modal.parentElement.remove();
  page.reportEl.querySelector('.tg-time-type-summary[data-time-type="A"]').click();modal=document.querySelector('.tg-time-details-modal');assert.equal(modal.querySelectorAll('.tg-time-entry').length,1);assert.match(modal.querySelector('.tg-time-detail-total').textContent,/01:00/);modal.parentElement.remove();
  const writes=e.writes;page.reportEl.querySelector('.tg-time-day-segment[data-time-type="A / B"]').click();modal=document.querySelector('.tg-time-details-modal');assert.equal(modal.querySelectorAll('.tg-time-entry').length,1);assert.match(modal.textContent,/Child/);assert.equal(e.writes,writes);
 }finally{page?.unload();e.close();}
});

test('editing a parent color updates existing calendar blocks and open analysis without rewriting entries',async()=>{
 const e=environment();let page;try{
  await e.store.saveCategory({id:'a',name:'A',parentId:null,color:'#123456'},[]);const now=Date.now();const original=entry(now-600000,now,'A');await e.store.saveEntry(original);
  page=new TimeTrackingPage(e.app,e.store,document.body);page.onload();await flush();page.activateTab('analysis');const before=e.store.snapshot.entries;
  await e.store.saveCategory({...e.store.snapshot.categories[0],color:'#aa4455'},e.store.snapshot.categories);await flush();assert.deepEqual(e.store.snapshot.entries,before);
  assert.equal(page.calendar.colors.A,'#aa4455');assert.equal(page.reportEl.querySelector('[data-time-type="A"]').getAttribute('fill'),'#aa4455');
  const modal=new TimeRecordDetailsModal(e.app,e.store,'A',()=>page.analysis().visible);modal.open();await e.store.deleteEntry(original);await flush();assert.equal(modal.contentEl.querySelectorAll('.tg-time-entry').length,0);modal.close();
 }finally{page?.unload();e.close();}
});

test('analysis keeps the overview together and the long type breakdown outside it without changing totals',async()=>{
 const e=environment();let page;try{
  const now=Date.now();await e.store.saveEntry(entry(now-7200000,now-3600000,'A'));await e.store.saveEntry(entry(now-3600000,now,'B'));
  page=new TimeTrackingPage(e.app,e.store,document.body);page.onload();await flush();page.activateTab('analysis');page.range='all';page.renderReport();
  const charts=page.reportEl.querySelector('.tg-time-charts'),overview=charts.querySelector('.tg-time-overview'),types=charts.querySelector('.tg-time-types-card');assert.equal(charts.children[0],overview);assert.equal(charts.children[1],types);assert.ok(overview.querySelector('.tg-time-pie-card'));assert.ok(overview.querySelector('.tg-time-daily-card'));assert.equal(overview.contains(types),false);assert.ok(types.querySelector('.tg-time-type-list'));assert.equal(page.analysis().total,7200000);
 }finally{page?.unload();e.close();}
});

test('analysis and bulk record text consistently place category before description',async()=>{
 const e=environment();let page;try{
  await e.store.saveEntry(entry(Date.now()-3600000,Date.now(),'Study','A description'));page=new TimeTrackingPage(e.app,e.store,document.body);page.onload();await flush();page.activateTab('analysis');
  const details=new TimeRecordDetailsModal(e.app,e.store,'Study',()=>page.analysis().visible);details.open();
  for(const text of [details.contentEl.querySelector('.tg-time-entry-text'),e.openSettings('records').rows.querySelector('.tg-time-entry-text')]){
   assert.equal(text.children[0].textContent,'Study');assert.equal(text.children[0].className,'tg-time-entry-type');assert.equal(text.children[1].textContent,'A description');
  }details.close();
 }finally{page?.unload();e.close();}
});

test('batch category folding preserves all selections and includes collapsed records in a confirmed move',async()=>{
 const e=environment();let page;try{
  const a=entry(1000,2000,'A'),b=entry(3000,5000,'B');await e.store.saveEntry(a);await e.store.saveEntry(b);page=new TimeTrackingPage(e.app,e.store,document.body);page.onload();await flush();const manager=e.openSettings();
  const grouping=manager.rows.querySelector('[aria-label="Group time records"]');grouping.value='category';grouping.dispatchEvent(new window.Event('change'));manager.selectAll.click();const writes=e.writes;
  manager.rows.querySelector('.tg-time-record-group-heading').click();assert.equal(manager.selected.size,2);assert.equal(manager.rows.querySelectorAll('.tg-time-batch-row').length,1);assert.equal(e.writes,writes);
  const modal=new MoveTimeEntriesModal(e.app,e.store,manager.matching.filter(row=>manager.selected.has(row.id)),'B',()=>{});modal.onOpen();modal.contentEl.querySelector('[aria-label="Move selected records"]').click();await flush();assert.ok(e.store.snapshot.entries.every(row=>row.type==='B'));
 }finally{page?.unload();e.close();}
});

test('record sorting, grouping and fold state survive reopening and are independent per screen',async()=>{
 const e=environment();let first,second;try{
  await e.store.saveEntry(entry(Date.now()-3600000,Date.now(),'A'));first=new TimeTrackingPage(e.app,e.store,document.body);first.onload();await flush();const manager=e.openSettings("records");
  const select=manager.rows.querySelector('[aria-label="Group time records"]');select.value='category';select.dispatchEvent(new window.Event('change'));
  const sort=manager.rows.querySelector('[aria-label="Sort time records"]');sort.value='oldest';sort.dispatchEvent(new window.Event('change'));manager.rows.querySelector('.tg-time-record-group-heading').click();first.unload();first=null;
  second=new TimeTrackingPage(e.app,e.store,document.body);second.onload();await flush();const reopened=e.openSettings('records');assert.equal(reopened.display.preferences.sort,'oldest');assert.equal(reopened.rows.querySelector('.tg-time-record-group-heading').getAttribute('aria-expanded'),'false');const details=new TimeRecordDisplay(e.app,'details');assert.equal(details.preferences.groupBy,'date');assert.equal(details.preferences.sort,'newest');
 }finally{first?.unload();second?.unload();e.close();}
});

test('category catalog sorts parents and children, folds them and remembers the whole-catalog toggle',async()=>{
 const e=environment();let first,second;try{
  const add=category=>e.store.saveCategory(category,e.store.snapshot.categories);await add({id:'z',name:'Z',parentId:null});await add({id:'a',name:'A',parentId:null});await add({id:'child',name:'Child',parentId:'z'});
  first=new TimeTrackingPage(e.app,e.store,document.body);first.onload();await flush();const manager=e.openSettings("catalog"),sort=manager.containerEl.querySelector('[aria-label="Sort time categories"]');sort.value='name';sort.dispatchEvent(new window.Event('change'));
  assert.equal(manager.catalog.querySelector('.tg-time-category-name').textContent,'A');manager.catalog.querySelector('.tg-time-category-fold').click();assert.equal(manager.catalog.querySelector('.is-child'),null);
  manager.catalogToggle.click();assert.equal(manager.catalog.hidden,true);first.unload();first=null;second=new TimeTrackingPage(e.app,e.store,document.body);second.onload();await flush();const reopened=e.openSettings('catalog');assert.equal(reopened.catalog.hidden,true);assert.equal(reopened.display.preferences.catalogSort,'name');assert.equal(reopened.catalog.querySelector('.is-child'),null);
 }finally{first?.unload();second?.unload();e.close();}
});

test('group totals cover all matching records beyond pagination and folding never changes analysis totals',async()=>{
 const e=environment();let page;try{
  const now=Date.now();for(let i=0;i<3;i++)await e.store.saveEntry(entry(now-(i+1)*60000,now-i*60000,'A'));
  page=new TimeTrackingPage(e.app,e.store,document.body);page.onload();await flush();const manager=e.openSettings();manager.limit=1;manager.display.preferences.groupBy='category';manager.renderRows();assert.equal(manager.rows.querySelectorAll('.tg-time-batch-row').length,1);assert.equal(manager.rows.querySelector('.tg-time-group-total').textContent,'3 · 00:03');
  page.activateTab('analysis');const details=new TimeRecordDetailsModal(e.app,e.store,'A',()=>page.analysis().visible);details.open();const total=page.analysis().total,writes=e.writes;details.contentEl.querySelector('.tg-time-record-group-heading').click();assert.equal(page.analysis().total,total);assert.equal(details.contentEl.querySelectorAll('.tg-time-entry').length,0);assert.equal(e.writes,writes);details.close();
 }finally{page?.unload();e.close();}
});

test('malformed display preferences recover defaults without touching time records',()=>{
 const e=environment();try{
  e.app.saveLocalStorage('task-genius-time-display:batch',{sort:'invalid',groupBy:'invalid',collapsed:'invalid',catalogSort:'invalid',catalogClosed:'true'});
  const display=new TimeRecordDisplay(e.app,'batch');assert.equal(display.preferences.sort,'newest');assert.equal(display.preferences.groupBy,'none');assert.deepEqual(display.preferences.collapsed,[]);assert.equal(display.preferences.catalogClosed,false);assert.equal(e.writes,0);
 }finally{e.close();}
});

test('retiring workspaces merges active settings and unique views while preserving original configuration for recovery',()=>{
 const settings={viewConfiguration:[{id:'inbox',name:'Global'},{id:'global-only'}],forecastOption:{limit:1},timeTracking:{dataFile:'Keep.md'},rewards:{pointsLedger:[{id:'keep'}]},workspaces:{defaultWorkspaceId:'base',activeWorkspaceId:'active',byId:{base:{id:'base',settings:{viewConfiguration:[{id:'base-only'}]}},active:{id:'active',settings:{viewConfiguration:[{id:'inbox',name:'Active'},{id:'active-only'}],forecastOption:{limit:7},fluentFilterState:{inbox:{filters:{tags:['keep']}}},fluentActiveViewId:'active-only'}},other:{id:'other',settings:{viewConfiguration:[{id:'other-only'}]}}}},fluentView:{enableFluent:true,workspaces:[{id:'base'}],fluentConfig:{enableWorkspaces:true,defaultWorkspace:'base'}}};
 const original=structuredClone(settings),e=environment();try{
  retireTaskWorkspaces(settings,e.app);assert.equal(settings.workspaces,undefined);assert.equal(settings.fluentView.workspaces,undefined);assert.equal(settings.fluentView.fluentConfig.enableWorkspaces,undefined);
  assert.deepEqual(settings.viewConfiguration.map(view=>view.id),['inbox','active-only','global-only','base-only','other-only']);assert.equal(settings.viewConfiguration[0].name,'Active');assert.equal(settings.forecastOption.limit,7);assert.deepEqual(settings.retiredWorkspaceBackup,original.workspaces);assert.deepEqual(settings.timeTracking,original.timeTracking);assert.deepEqual(settings.rewards,original.rewards);
  const result=JSON.stringify(settings);retireTaskWorkspaces(settings,e.app);assert.equal(JSON.stringify(settings),result);assert.equal(e.writes,0);
 }finally{e.close();}
});

test('each device migrates its active view filters once after synced settings have already retired workspaces',()=>{
 const e=environment();try{
  const settings={retiredWorkspaceBackup:{defaultWorkspaceId:'one',activeWorkspaceId:'two',byId:{one:{},two:{}}}};
  e.app.saveLocalStorage('task-genius-view-filters-v2',{'one:inbox':{presetId:'old'},'two:inbox':{presetId:'keep',advanced:{filterGroups:[]}},'two:calendar':{filters:{priority:2}}});
  e.app.saveLocalStorage('task-genius-view-filters-v3',{calendar:{filters:{priority:3}}});retireTaskWorkspaces(settings,e.app);const filters=e.app.loadLocalStorage('task-genius-view-filters-v3');assert.equal(filters.inbox.presetId,'keep');assert.equal(filters.calendar.filters.priority,3);
  filters.inbox={advanced:null,filters:{}};e.app.saveLocalStorage('task-genius-view-filters-v3',filters);retireTaskWorkspaces(settings,e.app);assert.equal(e.app.loadLocalStorage('task-genius-view-filters-v3').inbox.advanced,null);
 }finally{e.close();}
});

test('view state persistence never revives cleared legacy filters or overwrites presets during mode saves',()=>{
 const e=environment();let state;try{
  const plugin={settings:{fluentFilterState:{inbox:{filters:{old:true},advancedFilter:{old:true},selectedProject:'Old'}}}};e.app.saveLocalStorage('task-genius-view-filters-v3',{inbox:{presetId:'keep',advanced:null,project:undefined,filters:{}}});
  state=new ViewStatePersistence(e.app,plugin,()=>'',()=> 'inbox',()=>({filters:{},selectedProject:undefined,searchQuery:'',viewMode:'tree'}),()=>null,()=>null);
  const restored=state.restoreFilterState();assert.deepEqual(restored.filters,{});assert.equal(restored.selectedProject,undefined);assert.equal(restored.advancedFilter,null);state.saveFilterState();const saved=e.app.loadLocalStorage('task-genius-view-filters-v3').inbox;assert.equal(saved.presetId,'keep');assert.equal(saved.viewMode,'tree');assert.equal(saved.advanced,null);assert.equal(e.writes,0);
 }finally{state?.unload();e.close();}
});

test('an unopened global view-state service cannot overwrite a previously saved view on disposal',()=>{
 const e=environment();try{
  e.app.saveLocalStorage('task-genius-view-filters-v3',{inbox:{filters:{keep:true}}});const state=new ViewStatePersistence(e.app,{settings:{}},()=>'',()=> 'inbox',()=>({filters:{},selectedProject:undefined,searchQuery:'',viewMode:'list'}),()=>null,()=>null);state.unload();assert.equal(e.app.loadLocalStorage('task-genius-view-filters-v3').inbox.filters.keep,true);
 }finally{e.close();}
});
