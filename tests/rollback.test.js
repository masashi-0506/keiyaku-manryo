// 戻し方の試験。表・送信先は偽物だけを使う
const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const cp = require('node:child_process');
const {loadGs,plain} = require('./helpers');
const {fakeGas,HEAD} = require('./fake_gas');
const file=path.join(__dirname,'../rollback/keiyaku_manryo_1.2.0_rollback.gs');
const row=(o={})=>{const r=Array(HEAD.length).fill('');Object.entries({0:'稼働中',2:'dummy01',3:'架空あおい',5:'見本一郎',6:'架空会社',9:'2026/12/31',28:'未確認',...o}).forEach(([k,v])=>r[k]=v);return r;};
const state=(o={})=>({snapshot:{dummy01:'2026-12-31'},notified:{'dummy01|2026-12-31':30},pendingResets:{},pendingAsks:{},asked:{},lastDone:'2026-11-30',...o});
const setup=(opts={})=>{const g=fakeGas({rows:[row()],...opts});return {g,ctx:loadGs(g.globals)};};
const full=ctx=>{const s=ctx.KMR_APP.loadState();return {...plain(s),asked:plain(s.asked)};};
const normal=g=>g.sent.filter(s=>s.url.includes('/372792909/'));
const errors=g=>g.sent.filter(s=>s.url.includes('/450349792/'));
const trigger=(g,name)=>g.globals.ScriptApp.newTrigger(name).timeBased().create();
const legacy=(g,ctx,s)=>{ctx.KMR_APP.saveState(s);ctx.KMR_rollbackPrepare();return loadGs(g.globals,file);};
test('準備の一致後に全種類を旧版で読み、翌朝は再送しない C-07',()=>{
  const {g,ctx}=setup();const s=state({pendingResets:{'missing|2027-03-31':true},pendingAsks:{'missing|2027-03-31':true},asked:{'missing|2027-03-31':true}});
  ctx.KMR_APP.saveState(s);trigger(g,'KMR_run');trigger(g,'KMR_onEdit');trigger(g,'KMR_monthlyRun');trigger(g,'other');
  g.scriptProps.KMR_SENDING='保存する印';g.scriptProps.KMR_MONTHLY_SENT_HEAD='保存する毎月';const users={...g.userProps};
  g.scriptProps.KMR_STATE_A_note='残す';g.logs.length=0;
  assert.match(ctx.KMR_rollbackPrepare(),/^一致しました（控え 1 件、知らせ済み 1 件、未送信 2 件、聞き直し済み 1 件）$/);
  assert.deepEqual(g.triggers.map(t=>t.handler),['KMR_monthlyRun','other']);assert.equal(g.scriptProps.KMR_STATE_HEAD,undefined);
  assert.ok(!Object.keys(g.scriptProps).some(k=>/^KMR_STATE_[AB]_\d+$/.test(k)));assert.equal(g.scriptProps.KMR_STATE_A_note,'残す');
  assert.equal(g.scriptProps.KMR_SENDING,'保存する印');assert.equal(g.scriptProps.KMR_MONTHLY_SENT_HEAD,'保存する毎月');assert.deepEqual(g.userProps,users);
  assert.doesNotMatch(g.logs.join(''),/dummy|架空/);assert.deepEqual(full(ctx),s);
  const old=loadGs(g.globals,file);assert.deepEqual(full(old),s);assert.equal(old.KMR_VERSION,'1.2.0-rollback');
  delete g.scriptProps.KMR_SENDING;old.KMR_resume();old.KMR_run();assert.equal(normal(g).length,0);
  assert.deepEqual(g.locks.slice(0,2),[['取得',30000],['返却']]);
});
for(const kind of ['snapshot','notified','pendingResets','pendingAsks','asked','lastDone'])test(`旧形式の読み戻しが不一致ならHEADを残す：${kind}`,()=>{
  const {g,ctx}=setup();const key='dummy01|2026-12-31';const s=state({pendingResets:{[key]:true},pendingAsks:{[key]:true},asked:{[key]:true}});ctx.KMR_APP.saveState(s);
  const before=g.scriptProps.KMR_STATE_HEAD;const get=g.globals.PropertiesService.getScriptProperties;
  const prefixes={snapshot:'SNAPSHOT',notified:'NOTIFIED',pendingResets:'PENDING_RESETS',pendingAsks:'PENDING_ASKS',asked:'ASKED'};
  g.globals.PropertiesService.getScriptProperties=()=>{const p=get();return {...p,setProperties(v){p.setProperties(v);if('KMR_LAST_DONE'in v)g.scriptProps[kind==='lastDone'?'KMR_LAST_DONE':'KMR_'+prefixes[kind]+'_0']=kind==='lastDone'?'2026-11-29':'{}';}};};
  trigger(g,'KMR_run');assert.throws(()=>ctx.KMR_rollbackPrepare(),/^Error: 一致しません$/);assert.equal(g.scriptProps.KMR_STATE_HEAD,before);assert.deepEqual(full(ctx),s);assert.deepEqual(g.triggers.map(t=>t.handler),['KMR_run']);assert.deepEqual(g.triggerOps,[['作成','KMR_run']]);
});
for(const head of [undefined,'壊れた'])test('HEADが無いか壊れた準備は予約を消さずに止まる',()=>{
  const {g,ctx}=setup({scriptProps:head===undefined?{}:{KMR_STATE_HEAD:head}});trigger(g,'KMR_run');const before={...g.scriptProps};
  assert.throws(()=>ctx.KMR_rollbackPrepare(),/新しい記録/);assert.deepEqual(g.triggers.map(t=>t.handler),['KMR_run']);assert.deepEqual(g.triggerOps,[['作成','KMR_run']]);assert.deepEqual(g.scriptProps,before);assert.deepEqual(g.propWrites,[]);
});
test('番号の片付けが途中で止まっても旧版と新版は旧形式を読める X-11',()=>{
  let fail=false;const {g,ctx}=setup({propertyWrite:(kind,v)=>{if(fail&&kind==='deleteProperty'&&Object.keys(v).some(k=>/^KMR_STATE_[AB]_\d+$/.test(k)))throw new Error('架空の例外');}});
  const s=state();ctx.KMR_APP.saveState(s);fail=true;assert.equal(ctx.KMR_rollbackPrepare(),'一致しました（控え 1 件、知らせ済み 1 件、未送信 0 件、聞き直し済み 0 件）\n番号の片付けは途中で止まりましたが、戻し先を貼って KMR_resume へ進めます');
  assert.equal(g.scriptProps.KMR_STATE_HEAD,undefined);assert.ok(g.scriptProps.KMR_STATE_A_0);assert.deepEqual(full(ctx),s);
  const old=loadGs(g.globals,file);assert.deepEqual(full(old),s);old.KMR_resume();old.KMR_run();assert.equal(normal(g).length,0);
});
test('準備はUserLockが取れない場合と別アカウントでは記録と予約を変えない',()=>{
  for(const opts of [{lockBusy:true},{email:'dummy@example.invalid'}]){const {g,ctx}=setup(opts);trigger(g,'KMR_run');assert.throws(()=>ctx.KMR_rollbackPrepare());assert.equal(g.triggers.length,1);assert.deepEqual(g.propWrites,[]);}
});
for(const props of [{KMR_STATE_HEAD:'{}'},{KMR_SNAPSHOT_COUNT:'1',KMR_SNAPSHOT_0:'壊れた'},{KMR_LAST_DONE:''}])test('resumeはHEAD・読めない旧形式・済んだ日なしで予約を作らない',()=>{
  const {g}=setup({scriptProps:props});const old=loadGs(g.globals,file);const before={...g.scriptProps};assert.throws(()=>old.KMR_resume());assert.equal(g.triggers.length,0);assert.deepEqual(g.scriptProps,before);assert.deepEqual(g.propWrites,[]);
});
for(const opts of [{bookId:'dummy-book'},{noApproval:true},{notMemberOf:'450349792'},{noToken:true},{renameHeader:['契約満了日','架空別欄']},{meId:999},{lockBusy:true},{email:'dummy@example.invalid'}])test('resumeも開始と同じ確認が通らなければ何も変えない',()=>{
  const {g}=setup({...opts,scriptProps:{KMR_LAST_DONE:'2026-11-30'}});const old=loadGs(g.globals,file);trigger(g,'KMR_run');const before={...g.scriptProps};
  assert.throws(()=>old.KMR_resume());assert.equal(g.triggers.length,1);assert.deepEqual(g.scriptProps,before);assert.deepEqual(g.propWrites,[]);
});
for(const mode of ['ask','applied'])test(`resumeは記録と印を書かず、聞き直し1通・抑えた知らせ0通を保つ X-10：${mode}`,()=>{
  const {g,ctx}=setup({rows:[row({9:'2027/03/31',28:'更新する'})]});
  const s=state({notified:{},...(mode==='applied'?{asked:{'dummy01|2027-03-31':true}}:{})});
  const old=legacy(g,ctx,s);const sending=JSON.stringify({status:'applied',day:'2026-11-30',items:[{kind:'asks',key:'missing|2027-03-31'}]});g.scriptProps.KMR_SENDING=sending;
  trigger(g,'KMR_monthlyRun');trigger(g,'KMR_run');const before={...g.scriptProps};g.propWrites.length=0;old.KMR_resume();
  assert.deepEqual(g.scriptProps,before);assert.deepEqual(g.propWrites,[]);assert.deepEqual(full(old),s);
  assert.deepEqual(g.triggers.map(t=>t.handler),['KMR_monthlyRun','KMR_run','KMR_onEdit']);
  const run=g.triggers.find(t=>t.handler==='KMR_run');assert.equal(run.hour,9);assert.equal(run.tz,'Asia/Tokyo');
  old.KMR_run();assert.equal(normal(g).length,mode==='ask'?1:0);if(mode==='ask')assert.match(normal(g)[0].body,/今の契約についての答え/);
});
for(const mode of ['run','edit'])test(`戻し先は遅れた1.3.0の保存をHEADで止める X-11・X-12：${mode}`,()=>{
  const {g,ctx}=setup({rows:[row({9:'2027/03/31',28:'更新する'})]});const old=legacy(g,ctx,state());old.KMR_resume();
  // 予約を消しても残り得る旧実行が、再開後に新形式を保存したモデル
  ctx.KMR_APP.saveState(state());g.propWrites.length=0;const before={...g.scriptProps};
  if(mode==='run')old.KMR_run();else old.KMR_onEdit({range:g.sheets['派遣スタッフマスタ'].getRange(4,10),oldValue:'2026/12/31',value:'2027/03/31'});
  assert.equal(normal(g).length,0);assert.equal(errors(g).length,1);assert.deepEqual(g.scriptProps,before);assert.deepEqual(g.propWrites,[]);assert.deepEqual(g.writes,[]);
  assert.doesNotMatch(errors(g)[0].body,/架空|dummy|見本/);assert.deepEqual(g.locks.slice(-2),[['取得',30000],['返却']]);
});
test('戻し先の差分は指定1.2.0の版・resume・HEADの止めだけ',()=>{
  const base=cp.execFileSync('git',['show','21b5b9b:src/keiyaku_manryo.gs'],{encoding:'utf8'});
  let r=fs.readFileSync(file,'utf8').replaceAll('1.2.0-rollback','1.2.0');
  const a=r.indexOf('  /** 記録と印を変えず、確かめが済んだら予約だけを作る */');const b=r.indexOf('  /** このアカウントのKMRの予約だけを消す。',a);r=r.slice(0,a)+r.slice(b);
  r=r.split('\n').filter(l=>!l.includes("if (KMR_sp().getProperty('KMR_STATE_HEAD') !== null) return KMR_notifyError(")).join('\n');
  r=r.replace('stop: KMR_stop, resume: KMR_resume,','stop: KMR_stop,').replace('\nfunction KMR_resume() { return KMR_APP.resume(); }\n','');assert.equal(r,base);
});
for(const phase of ['legacy','HEAD'])test(`準備の${phase}操作失敗でも新しい記録と印を残す`,()=>{
  let active=false;const {g,ctx}=setup({propertyWrite:(kind,v,store,env)=>{
    if(!active)return;assert.deepEqual(env.locks.at(-1),['取得',30000]);
    if((phase==='legacy'&&kind==='setProperties')||(phase==='HEAD'&&kind==='deleteProperty'&&'KMR_STATE_HEAD'in v))throw new Error('架空あおい 元の例外');
  }});
  const s=state();ctx.KMR_APP.saveState(s);const head=g.scriptProps.KMR_STATE_HEAD;g.scriptProps.KMR_SENDING='残す';active=true;
  assert.throws(()=>ctx.KMR_rollbackPrepare(),e=>!/架空|元の例外/.test(e.message));assert.equal(g.scriptProps.KMR_STATE_HEAD,head);assert.deepEqual(full(ctx),s);assert.equal(g.scriptProps.KMR_SENDING,'残す');
});

test('予約の削除に失敗した準備はHEADを消さず、新しい記録を保つ',()=>{
  const {g,ctx}=setup();const s=state();ctx.KMR_APP.saveState(s);const head=g.scriptProps.KMR_STATE_HEAD;
  trigger(g,'KMR_run');trigger(g,'KMR_onEdit');
  g.globals.ScriptApp.deleteTrigger=()=>{assert.deepEqual(g.locks.at(-1),['取得',30000]);throw new Error('架空あおい 元の例外');};
  g.propWrites.length=0;
  assert.throws(()=>ctx.KMR_rollbackPrepare(),/^Error: 予約を消せませんでした$/);
  assert.equal(g.scriptProps.KMR_STATE_HEAD,head);assert.deepEqual(full(ctx),s);
  assert.deepEqual(full(loadGs(g.globals,file)),s);
  assert.ok(!g.propWrites.some(keys=>keys.includes('KMR_STATE_HEAD')));
  assert.deepEqual(g.triggers.map(t=>t.handler),['KMR_run','KMR_onEdit']);
  assert.deepEqual(g.locks.slice(-2),[['取得',30000],['返却']]);
});
