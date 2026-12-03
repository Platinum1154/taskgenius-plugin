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
 stdin:{contents:`export * from './src/time-tracking/model';export * from './src/time-tracking/store';export * from './src/time-tracking/TimeTrackingPage';export {migrateSettings} from './src/utils/settings-migration';export * from './tests/ui-audit/fixture.mjs';`,resolveDir:process.cwd(),loader:'ts'},
 bundle:true,format:'esm',platform:'node',outfile:path.join(directory,'time.mjs'),loader:{'.css':'empty'},logLevel:'silent',alias:{'@':path.resolve('src'),'moment':createRequire(require.resolve('obsidian/package.json')).resolve('moment')},
 plugins:[{name:'time-test-host',setup(builder){
  builder.onResolve({filter:/^obsidian$/},()=>({path:'host',namespace:'time-host'}));
  builder.onLoad({filter:/.*/,namespace:'time-host'},()=>({loader:'js',resolveDir:process.cwd(),contents:`export * from ${JSON.stringify(path.resolve('tests/ui-audit/fixture.mjs'))};import {createRequire} from 'node:module';const yaml=createRequire(import.meta.url)(${JSON.stringify(yamlPath)});export const parseYaml=yaml.load;export const stringifyYaml=yaml.dump;`}));
  builder.onLoad({filter:/translations[\\/]helper\.ts$/},()=>({contents:'export const t = text => text;'}));
 }}],
});
const {TimeTrackingStore, TimeTrackingPage, TimeEntryModal, analyzeTime, timeRange, localDay, timeEntriesCsv, readTimeState, emptyTimeState, TIME_TRACKING_KEY, newTimeId, migrateSettings, vaultFixture, TFile} = await import(pathToFileURL(path.join(directory,'time.mjs')));

function environment() {
 const dom = new JSDOM('<body></body>',{url:'https://obsidian.invalid',pretendToBeVisual:true});
 installObsidianDom(dom.window);
 globalThis.window=dom.window;globalThis.document=dom.window.document;globalThis.HTMLElement=dom.window.HTMLElement;
 const f=vaultFixture(); let writes=0;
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
 return {...f,dom,settings,store,get writes(){return writes;},close(){store.unload();dom.window.close();}};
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
  page=new TimeTrackingPage(e.app,e.store,document.body);page.onload();await flush();
  page.typeEl.value='Study';page.descriptionEl.value='Read';
  page.startButton.click();await flush();assert.equal(e.store.active.status,'running');
  await new Promise(resolve=>setTimeout(resolve,5));page.pauseButton.click();await flush();assert.equal(e.store.active.status,'paused');
  page.startButton.click();await flush();assert.equal(e.store.active.status,'running');
  await new Promise(resolve=>setTimeout(resolve,5));page.stopButton.click();await flush();assert.equal(e.store.active,null);assert.equal(e.store.snapshot.entries.length,2);
  assert.equal(await e.app.vault.read(taskFile),'- [ ] Original task\n');
 }finally{page?.unload();e.close();}
});

test('display ticks keep typed descriptions, focused inputs and the record DOM intact',async()=>{
 const e=environment();let page;try{
  await e.store.start('Study','Read',Date.now()-10000);page=new TimeTrackingPage(e.app,e.store,document.body);page.onload();await flush();
  page.descriptionEl.value='Unfinished input';page.descriptionEl.focus();const report=page.reportEl.firstChild,writes=e.writes;
  for(let n=0;n<5;n++)page.updateClock();await e.store.updateActive(e.store.active.id,{type:'Study',description:'Synced description'});
  assert.equal(page.descriptionEl.value,'Unfinished input');assert.equal(document.activeElement,page.descriptionEl);assert.equal(page.reportEl.firstChild,report);assert.equal(e.writes,writes+1);
 }finally{page?.unload();e.close();}
});

test('CSV export clips a cross-midnight record to the selected day',async()=>{
 const e=environment();let page;
 try {
  const a=new Date(2026,11,3,23,30).getTime(),b=new Date(2026,11,4,1).getTime();
  await e.store.saveEntry(entry(a,b));page=new TimeTrackingPage(e.app,e.store,document.body);page.onload();await flush();
  page.range='custom';page.from='2026-12-04';page.to='2026-12-04';await page.exportCsv();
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
  page.range='all';page.renderReport();assert.equal(page.recordsEl.querySelectorAll('.tg-time-entry').length,2);
  page.filterType.value='Study';page.filterType.dispatchEvent(new window.Event('change'));assert.equal(page.recordsEl.querySelectorAll('.tg-time-entry').length,1);assert.match(page.reportEl.textContent,/00:30/);
  page.setSearchQuery('Missing');assert.equal(page.recordsEl.querySelectorAll('.tg-time-entry').length,0);
  page.setSearchQuery('');page.category='';page.renderReport();
  if(process.env.TG_LAYOUT_DIR){await writeFile(path.join(process.env.TG_LAYOUT_DIR,'time-tracking.html'),page.containerEl.outerHTML);}
 }finally{page?.unload();e.close();}
});
