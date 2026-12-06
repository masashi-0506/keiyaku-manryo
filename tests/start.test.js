const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadGs, plain } = require('./helpers');
const { fakeGas, HEAD } = require('./fake_gas');
const AI=11687305;
const setup = (opts={}) => { const g=fakeGas(opts); return {g,ctx:loadGs(g.globals)}; };
const state = (o={}) => ({snapshot:{},notified:{},pendingResets:{},pendingAsks:{},lastDone:'',...o});
const seed = (g,ctx,s) => {ctx.KMR_APP.saveState(state(s));g.propWrites.length=0;};
const oldTrigger = (g,handler) => {const t={handler,getHandlerFunction:()=>handler};g.triggers.push(t);return t;};
const before = g => ({props:JSON.stringify(g.scriptProps),users:JSON.stringify(g.userProps),triggers:g.triggers.slice()});
const unchanged = (g,b) => {
  assert.equal(JSON.stringify(g.scriptProps),b.props);assert.equal(JSON.stringify(g.userProps),b.users);
  assert.deepEqual(g.triggers,b.triggers);assert.deepEqual(g.propWrites,[]);assert.deepEqual(g.triggerOps,[]);assert.deepEqual(g.writes,[]);assert.equal(g.sent.length,0);
};
const row = (o={}) => {const r=new Array(HEAD.length).fill('');Object.entries({0:'稼働中',2:'a00001',3:'見本 太郎',9:'2026/12/31',28:'未確認',...o}).forEach(([k,v])=>r[k]=v);return r;};

test('approveMembers は番号の配列をユーザーの場所だけにしまい、番号と表示名をログに出す',()=>{
  const {g,ctx}=setup({noApproval:true});const props=JSON.stringify(g.scriptProps);
  ctx.KMR_approveMembers();
  assert.deepEqual(JSON.parse(g.userProps.KMR_APPROVED_MEMBERS),[String(AI),'100','200','300','400']);
  assert.match(g.logs.join('\n'),/11687305.*見本参加者11687305/);assert.match(g.logs.join('\n'),/100.*見本参加者100/);
  assert.equal(JSON.stringify(g.scriptProps),props);assert.equal(g.sent.length,0);assert.deepEqual(g.triggerOps,[]);assert.deepEqual(g.writes,[]);
});
test('approveMembers はAI業務通知がいない・参加者が空/不正/500なら前の一覧も変えない',()=>{
  for(const result of [{code:200,body:'[{"account_id":100,"name":"見本一郎"}]'},{code:200,body:'[]'},{code:200,body:'{}'},{code:200,body:'[{"name":"見本 太郎"}]'},{code:200,body:'壊れたJSON'},{code:500,body:'見本 太郎 ○○工業'}]){
    const {g,ctx}=setup({http:url=>url.endsWith('/members')?result:undefined});const b=before(g);
    assert.throws(()=>ctx.KMR_approveMembers(),e=>!/見本|○○工業/.test(e.message));unchanged(g,b);
  }
});
test('approveMembers と start と resume は m44468008 以外の実行なら何も変えない',()=>{
  for(const handler of ['KMR_approveMembers','KMR_start','KMR_resume']){
    const {g,ctx}=setup({email:'sample@example.invalid'});oldTrigger(g,'KMR_run');const b=before(g);
    assert.throws(()=>ctx[handler](),/m44468008/);unchanged(g,b);assert.equal(g.requests.length,0);
  }
});
test('start は確かめた後、毎朝とこのシートの編集の予約を2つ作り、その日は送らない',()=>{
  const {g,ctx}=setup();ctx.KMR_start();
  assert.deepEqual(g.triggers.map(t=>t.handler),['KMR_run','KMR_onEdit']);
  const run=g.triggers[0],edit=g.triggers[1];assert.equal(run.everyDays,1);assert.equal(run.hour,9);assert.equal(run.tz,'Asia/Tokyo');
  assert.equal(edit.onEdit,true);assert.equal(edit.book,g.book);
  const urls=g.requests.map(r=>r.url);assert.ok(urls.some(u=>u.endsWith('/me')));assert.ok(urls.some(u=>u.endsWith('/rooms/372792909/members')));assert.ok(urls.some(u=>u.endsWith('/rooms/450349792/members')));
  assert.equal(ctx.KMR_APP.loadState().lastDone,'2026-12-01');const posts=g.requests.length;
  ctx.KMR_run();assert.equal(g.requests.length,posts);assert.equal(g.sent.length,0);assert.deepEqual(g.writes,[]);
});
test('start は7日以内の区切りを残し、8日以上の区切りを済みにする',()=>{
  const {ctx}=setup({today:'2026-12-10',rows:[row(),row({2:'a00002',3:'見本 花子',9:'2026/12/24'})]});ctx.KMR_start();
  const s=plain(ctx.KMR_APP.loadState());assert.equal(s.notified['a00001|2026-12-31'],30);assert.equal(s.notified['a00002|2026-12-24'],undefined);assert.equal(s.lastDone,'2026-12-10');
});
test('start の控えは稼働中だけで数え、退職済・空コード・日付不明・稼働中の重複を使わない',()=>{
  const {g,ctx}=setup({rows:[row(),row({0:'退職済',9:'2026/9/30'}),row({2:'dup'}),row({2:'dup',3:''}),row({2:'',3:'見本 空子'}),row({2:'old',0:'退職済'}),row({2:'invalid',9:'未定'}),row({2:'noname',3:''})]});
  ctx.KMR_start();assert.deepEqual(plain(ctx.KMR_APP.loadState().snapshot),{a00001:'2026-12-31',noname:'2026-12-31'});
  assert.doesNotMatch(JSON.stringify(g.scriptProps),/見本|○○工業/);
});
test('start は前のKMRの予約だけを消して作り直し、ほかの予約を残す',()=>{
  const {g,ctx}=setup();const keep=[oldTrigger(g,'WKM_tick'),oldTrigger(g,'TRM_run'),oldTrigger(g,'KMR_runOther')];
  oldTrigger(g,'KMR_run');oldTrigger(g,'KMR_onEdit');oldTrigger(g,'KMR_run');ctx.KMR_start();
  keep.forEach(t=>assert.ok(g.triggers.includes(t)));assert.equal(g.triggers.filter(t=>t.handler==='KMR_run').length,1);assert.equal(g.triggers.filter(t=>t.handler==='KMR_onEdit').length,1);
  assert.deepEqual(g.triggerOps.slice(0,3).map(x=>x[0]),['削除','削除','削除']);
});
test('止めてresumeで再開しても知らせ済み・未送信・控え・済んだ日をすべて残す',()=>{
  const {g,ctx}=setup({today:'2026-12-10'});
  const saved=state({snapshot:{a00001:'2026-11-30',old:'2026-10-01'},notified:{'a00001|2026-12-31':14},pendingResets:{'a00001|2026-12-31':true},pendingAsks:{'a00003|2027-03-31':true},lastDone:'2026-12-01'});
  seed(g,ctx,saved);oldTrigger(g,'KMR_run');oldTrigger(g,'KMR_onEdit');ctx.KMR_stop();ctx.KMR_resume();
  const s=plain(ctx.KMR_APP.loadState());assert.deepEqual(s.notified,saved.notified);assert.deepEqual(s.pendingResets,saved.pendingResets);assert.deepEqual(s.pendingAsks,saved.pendingAsks);assert.deepEqual(s.snapshot,saved.snapshot);assert.equal(s.lastDone,saved.lastDone);assert.deepEqual(g.propWrites,[]);
});
test('同じ日にstartをやり直すと止まり、記録と予約を変えない',()=>{
  const {g,ctx}=setup();ctx.KMR_start();const s=plain(ctx.KMR_APP.loadState());g.propWrites.length=0;g.triggerOps.length=0;const b=before(g);assert.throws(()=>ctx.KMR_start(),/再開は KMR_resume を使ってください/);unchanged(g,b);
  assert.deepEqual(plain(ctx.KMR_APP.loadState()),s);assert.equal(g.triggers.length,2);
});
test('開始・再開前の確かめがだめなら、記録・認めた一覧・予約を何も変えない',()=>{
  const failMembers=(room,body,code=200)=>({http:url=>url.endsWith('/rooms/'+room+'/members')?{code,body}:undefined});
  const cases=[{noToken:true},{meId:999},{http:url=>url.endsWith('/me')?{code:500,body:'見本 太郎 ○○工業'}:undefined},
    {notMemberOf:'372792909'},{notMemberOf:'450349792'},{noApproval:true},
    ...['[]','null','{}','[null]','壊れたJSON'].map(v=>({userProps:{KMR_APPROVED_MEMBERS:v}})),
    failMembers('372792909','[{"account_id":11687305},{"account_id":999,"name":"見本 太郎"}]'),
    failMembers('372792909','[]'),failMembers('450349792','[]'),failMembers('450349792','壊れたJSON'),failMembers('450349792','見本 太郎 ○○工業',500),
    {scriptProps:{CHATWORK_ERROR_ROOM_ID:'番号でない'}},{bookId:'sample-other-book'},
    {renameHeader:['契約満了日','別の欄']}, {head:[...HEAD,'契約満了日']},
  ];
  for(const opts of cases) for(const [handler,started] of [['KMR_start',false],['KMR_start',true],['KMR_resume',true]]){
    const {g,ctx}=setup(opts);if(started)seed(g,ctx,{snapshot:{a00001:'2026-11-30'},notified:{'a00001|2026-12-31':30},lastDone:'2026-11-30'});
    oldTrigger(g,'WKM_tick');oldTrigger(g,'KMR_run');oldTrigger(g,'KMR_onEdit');const b=before(g);
    assert.throws(()=>ctx[handler](),e=>!/見本|○○工業/.test(e.message));unchanged(g,b);
  }
});
test('まだ記録がないときも、確認失敗では何も作らない',()=>{
  const {g,ctx}=setup({noApproval:true});const b=before(g);assert.throws(()=>ctx.KMR_start());unchanged(g,b);
});
test('記録が壊れていれば開始せず、そのまま残す',()=>{
  const {g,ctx}=setup({scriptProps:{KMR_SNAPSHOT_0:'見本 太郎 ○○工業',KMR_SNAPSHOT_COUNT:'1'}});oldTrigger(g,'KMR_run');const b=before(g);
  assert.throws(()=>ctx.KMR_start(),e=>!/見本|○○工業/.test(e.message));unchanged(g,b);
});
test('stop はKMRの2種類だけ消し、記録・認めた一覧・他の予約を残す',()=>{
  const {g,ctx}=setup();seed(g,ctx,{snapshot:{a00001:'2026-12-31'},pendingResets:{'a00001|2026-12-31':true},lastDone:'2026-12-01'});
  const keep=[oldTrigger(g,'WKM_tick'),oldTrigger(g,'TRM_run')];oldTrigger(g,'KMR_run');oldTrigger(g,'KMR_onEdit');oldTrigger(g,'KMR_onEdit');const b=before(g);
  ctx.KMR_stop();assert.deepEqual(g.triggers,keep);assert.equal(JSON.stringify(g.scriptProps),b.props);assert.equal(JSON.stringify(g.userProps),b.users);assert.deepEqual(g.propWrites,[]);assert.equal(g.sent.length,0);
  ctx.KMR_stop();assert.deepEqual(g.triggers,keep);
});
test('エラーのルームだけは設定に従い、送り先ルームの設定は使わない',()=>{
  const {g,ctx}=setup({scriptProps:{KMR_ROOM_ID:'999',CHATWORK_ERROR_ROOM_ID:'888'}});ctx.KMR_start();
  assert.ok(g.requests.some(r=>r.url.endsWith('/rooms/888/members')));assert.ok(!g.requests.some(r=>r.url.includes('/999/')));
});
test('札が取れないときは認める・始める・再開する・止めるのどれも何も変えない',()=>{
  for(const handler of ['KMR_approveMembers','KMR_start','KMR_resume','KMR_stop']){
    const {g,ctx}=setup({lockBusy:true});oldTrigger(g,'KMR_run');const b=before(g);assert.throws(()=>ctx[handler](),/ほかの動き|札/);unchanged(g,b);
  }
});
