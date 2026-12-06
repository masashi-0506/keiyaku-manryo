// 再開の試験。名前・コード・表・通信はすべて作り物
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {loadGs,plain} = require('./helpers');
const {fakeGas,HEAD} = require('./fake_gas');
const key='dummy01|2027-03-31';
const row=()=>{const r=Array(HEAD.length).fill('');Object.entries({0:'稼働中',2:'dummy01',3:'架空 花子',5:'見本一郎',9:'2027/03/31',28:'更新する'}).forEach(([k,v])=>r[k]=v);return r;};
const state=(o={})=>({snapshot:{dummy01:'2026-12-31'},notified:{'dummy01|2026-12-31':30},pendingResets:{},pendingAsks:{},asked:{},lastDone:'2026-11-30',...o});
const setup=(opts={})=>{const g=fakeGas({rows:[row()],...opts});return {g,ctx:loadGs(g.globals)};};
const full=ctx=>{const s=ctx.KMR_APP.loadState();return {...plain(s),asked:plain(s.asked)};};
const seed=(g,ctx,s,legacy=false)=>{
  if(legacy){
    for(const [kind,prefix] of Object.entries({snapshot:'SNAPSHOT',notified:'NOTIFIED',pendingResets:'PENDING_RESETS',pendingAsks:'PENDING_ASKS',asked:'ASKED'})){
      g.scriptProps['KMR_'+prefix+'_COUNT']='1';g.scriptProps['KMR_'+prefix+'_0']=JSON.stringify(s[kind]);
    }
    g.scriptProps.KMR_LAST_DONE=s.lastDone;
  }else ctx.KMR_APP.saveState(s);
  g.propWrites.length=0;
};
const trigger=(g,name)=>g.globals.ScriptApp.newTrigger(name).timeBased().create();
const before=g=>({props:{...g.scriptProps},users:{...g.userProps},triggers:g.triggers.slice()});
const noWrites=(g,b)=>{assert.deepEqual(g.scriptProps,b.props);assert.deepEqual(g.userProps,b.users);assert.deepEqual(g.propWrites,[]);assert.deepEqual(g.writes,[]);assert.equal(g.sent.length,0);};
const unchanged=(g,b)=>{noWrites(g,b);assert.deepEqual(g.triggers,b.triggers);assert.deepEqual(g.triggerOps,[]);};
const normal=g=>g.sent.filter(x=>x.url.endsWith('/rooms/372792909/messages'));
const marker=status=>JSON.stringify({status,day:'2026-11-30',items:[{kind:'asks',key}]});

for(const legacy of [false,true])test(`resumeは${legacy?'古い形':'新しい形'}を読み、記録・印・マスタを書かずKMRの予約だけをそろえる`,()=>{
  const {g,ctx}=setup();const s=state({pendingResets:{[key]:true},pendingAsks:{[key]:true},asked:{[key]:true}});seed(g,ctx,s,legacy);
  g.scriptProps.KMR_SENDING=marker('applied');const keep=[trigger(g,'KMR_monthlyRun'),trigger(g,'WKM_tick'),trigger(g,'KMR_runOther')];
  trigger(g,'KMR_run');trigger(g,'KMR_run');trigger(g,'KMR_onEdit');g.triggerOps.length=0;const b=before(g);
  for(let i=0;i<2;i++){
    assert.match(ctx.KMR_resume(),/予約を2つ作りました/);noWrites(g,b);assert.deepEqual(full(ctx),s);
    assert.deepEqual(g.triggers.slice(0,3),keep);assert.deepEqual(g.triggers.slice(3).map(t=>t.handler),['KMR_run','KMR_onEdit']);
    const [run,edit]=g.triggers.slice(3);assert.equal(run.everyDays,1);assert.equal(run.hour,9);assert.equal(run.tz,'Asia/Tokyo');assert.equal(edit.onEdit,true);assert.equal(edit.book,g.book);
  }
  assert.deepEqual(g.locks,[['取得',30000],['返却'],['取得',30000],['返却']]);assert.equal(g.scriptLockCalls,0);
  assert.ok(g.requests.some(x=>x.url.endsWith('/me')));assert.ok(g.requests.some(x=>x.url.endsWith('/rooms/450349792/members')));
});

test('停止中の満了日変更はresume後の次の朝に聞き直し1通を送り、同日に再送しない',()=>{
  const {g,ctx}=setup();seed(g,ctx,state());trigger(g,'KMR_run');trigger(g,'KMR_onEdit');ctx.KMR_stop();ctx.KMR_resume();assert.equal(g.sent.length,0);
  g.today='2026-12-02';ctx.KMR_run();assert.equal(normal(g).length,1);assert.match(normal(g)[0].body,/満了日が変わりました/);ctx.KMR_run();assert.equal(normal(g).length,1);
});
for(const mode of ['asked','sending','applied'])test(`resumeのあとも${mode}で聞き直しの送り直しを抑える`,()=>{
  const {g,ctx}=setup();seed(g,ctx,state({pendingAsks:{[key]:true},...(mode==='sending'?{}:{asked:{[key]:true}})}));
  if(mode!=='asked')g.scriptProps.KMR_SENDING=marker(mode);
  const b=before(g);ctx.KMR_resume();noWrites(g,b);
  for(const day of ['2026-12-02','2026-12-03']){g.today=day;ctx.KMR_run();assert.equal(normal(g).length,0);}
  assert.equal(ctx.KMR_APP.loadState().snapshot.dummy01,'2027-03-31');assert.equal(ctx.KMR_APP.loadState().lastDone,'2026-12-03');assert.equal(g.scriptProps.KMR_SENDING,undefined);
});

for(const [label,prepare,pattern] of [
  ['未開始',()=>{},/初めて始めるときは KMR_start を使ってください/],
  ['済んだ日が空の新形式',(g,ctx)=>seed(g,ctx,state({lastDone:''})),/初めて始めるときは KMR_start を使ってください/],
  ['済んだ日が空の旧形式',(g,ctx)=>seed(g,ctx,state({lastDone:''}),true),/初めて始めるときは KMR_start を使ってください/],
  ['壊れた新形式',(g,ctx)=>{seed(g,ctx,state());g.scriptProps.KMR_STATE_HEAD='架空の元の例外';},/控えと記録が読めませんでした/],
  ['壊れた旧形式',g=>{g.scriptProps.KMR_SNAPSHOT_COUNT='1';g.scriptProps.KMR_SNAPSHOT_0='架空の元の例外';},/控えと記録が読めませんでした/],
  ...['架空の元の例外','{}',JSON.stringify({status:'applied',day:'2026-11-30',items:[{kind:'asks',key:'壊れた'}]})].map(raw=>['壊れた印'+raw,(g,ctx)=>{seed(g,ctx,state());g.scriptProps.KMR_SENDING=raw;},/送りの印が読めませんでした/]),
])test(`resumeは${label}なら予約にも触れない`,()=>{
  const {g,ctx}=setup();prepare(g,ctx);trigger(g,'KMR_run');trigger(g,'KMR_onEdit');trigger(g,'KMR_monthlyRun');g.triggerOps.length=0;const b=before(g);
  assert.throws(()=>ctx.KMR_resume(),e=>pattern.test(e.message)&&!/架空|元の例外/.test(e.message));unchanged(g,b);assert.deepEqual(g.locks.at(-1),['返却']);
});

for(const failAt of ['KMR_run','KMR_onEdit'])test(`resumeの${failAt}作成失敗後に再実行すれば予約が2つそろう`,()=>{
  const {g,ctx}=setup();seed(g,ctx,state());g.scriptProps.KMR_SENDING=marker('applied');const keep=trigger(g,'KMR_monthlyRun');trigger(g,'KMR_run');trigger(g,'KMR_onEdit');const b=before(g);
  const original=g.globals.ScriptApp.newTrigger;let fail=true;
  g.globals.ScriptApp.newTrigger=name=>{
    assert.deepEqual(g.locks.at(-1),['取得',30000]);
    const builder=original(name),create=builder.create;builder.create=()=>{if(fail&&name===failAt)throw new Error('架空の元の例外');return create();};return builder;
  };
  assert.throws(()=>ctx.KMR_resume(),/予約を作れませんでした。もう一度 KMR_resume を動かしてください/);noWrites(g,b);assert.ok(g.triggers.includes(keep));assert.equal(g.triggers.length,failAt==='KMR_onEdit'?2:1);assert.deepEqual(g.locks.at(-1),['返却']);
  fail=false;assert.match(ctx.KMR_resume(),/予約を2つ作りました/);noWrites(g,b);assert.deepEqual(g.triggers.map(t=>t.handler),['KMR_monthlyRun','KMR_run','KMR_onEdit']);
});
