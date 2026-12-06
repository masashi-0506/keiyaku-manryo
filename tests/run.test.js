const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadGs, plain } = require('./helpers');
const { fakeGas, HEAD } = require('./fake_gas');
const D = s => new Date(s + 'T00:00:00+09:00');
const row = (o = {}) => {
  const r = new Array(HEAD.length).fill('');
  Object.entries({0:'稼働中',2:'a00001',3:'見本 太郎',5:'見本一郎',6:'○○工業',9:D('2026-12-31'),28:'未確認',...o}).forEach(([k,v])=>r[k]=v);
  return r;
};
const setup = (opts = {}) => { const g = fakeGas(opts); return {g, ctx:loadGs(g.globals)}; };
const state = (overrides = {}) => ({snapshot:{},notified:{},pendingResets:{},pendingAsks:{},lastDone:'',...overrides});
const normal = g => g.sent.filter(x=>x.url.endsWith('/rooms/372792909/messages'));
const errors = g => g.sent.filter(x=>x.url.endsWith('/rooms/450349792/messages'));
const seed = (g,ctx,s) => { ctx.KMR_APP.saveState(state(s)); g.propWrites.length=0; };
const assertUnchanged = (g, before) => { assert.equal(JSON.stringify(g.scriptProps),before); assert.deepEqual(g.propWrites,[]); assert.deepEqual(g.writes,[]); };

test('平日は1通送り、送れたら区切り・控え・戻した知らせ・済んだ日を更新する', () => {
  const {g,ctx}=setup();
  seed(g,ctx,{snapshot:{a00003:'2026-12-31'},pendingResets:{'a00004|2026-12-31':true}});
  ctx.KMR_run();
  assert.equal(normal(g).length,1);
  const m=normal(g)[0].body;
  assert.match(m,/「未確認」に戻しました/); assert.match(m,/今の契約についての答え/); assert.match(m,/2027\/3\/31満了に変更/);
  const s=plain(ctx.KMR_APP.loadState());
  assert.equal(s.notified['a00001|2026-12-31'],30); assert.equal(s.notified['a00002|2026-12-31'],30);
  assert.equal(s.snapshot.a00003,'2027-03-31'); assert.deepEqual(s.pendingResets,{}); assert.deepEqual(s.pendingAsks,{}); assert.equal(s.lastDone,'2026-12-01');
  assert.deepEqual(g.writes,[]); assert.deepEqual(g.locks,[['取得',30000],['返却']]);
  assert.doesNotMatch(JSON.stringify(g.scriptProps),/見本|○○工業|△△商事/);
  assert.equal(typeof ctx.KMR_onEdit,'function'); assert.equal(typeof ctx.KMR_start,'function'); assert.equal(typeof ctx.KMR_stop,'function');
});
test('run はマスタに一度も書かない（書く道具を使うと失敗）', () => {
  const {g,ctx}=setup();
  for (const sh of Object.values(g.sheets)) {
    const get = sh.getRange;
    sh.getRange = (...args) => ({...get(...args),setValue(){throw new Error('書いてはいけません');}});
  }
  ctx.KMR_run(); assert.equal(normal(g).length,1); assert.deepEqual(g.writes,[]);
});
test('送信500はその場で反映し、次の日に区切りと両方の知らせを送り直さない', () => {
  let fail=true;
  const {g,ctx}=setup({http:(url,method)=>method==='post' && url.includes('/372792909/') && fail ? {code:500,body:'見本 太郎 ○○工業'} : undefined});
  seed(g,ctx,{snapshot:{a00003:'2026-12-31'},pendingResets:{'a00004|2026-12-31':true},pendingAsks:{'a00003|2027-03-31':true}});
  ctx.KMR_run(); assert.equal(errors(g).length,1);
  assert.match(errors(g)[0].body,/送り直しません.*4件/);
  assert.equal(ctx.KMR_APP.loadState().notified['a00001|2026-12-31'],30);
  assert.deepEqual(plain(ctx.KMR_APP.loadState().pendingResets),{});
  assert.deepEqual(plain(ctx.KMR_APP.loadState().asked),{'a00003|2027-03-31':true});
  fail=false; g.today='2026-12-02'; ctx.KMR_run();
  assert.equal(normal(g).length,1);
  assert.equal(ctx.KMR_APP.loadState().lastDone,'2026-12-02');
});
test('認めていない参加者は人数だけエラーに出し、記録を変えない', () => {
  const {g,ctx}=setup({http:url=>url.endsWith('/members')?{code:200,body:JSON.stringify([{account_id:11687305},{account_id:999,name:'見本 太郎 ○○工業'}])}:undefined});
  const before=JSON.stringify(g.scriptProps); ctx.KMR_run(); assertUnchanged(g,before);
  assert.equal(normal(g).length,0); assert.equal(errors(g).length,1); assert.match(errors(g)[0].body,/1人/); assert.doesNotMatch(errors(g)[0].body,/見本|○○工業|999/);
});
test('参加者が500・空・不正な返事、認めた一覧が無い/壊れている場合は送らない', () => {
  const opts=[
    {http:url=>url.endsWith('/members')?{code:500,body:'見本 太郎'}:undefined},
    ...['[]','null','{}','壊れたJSON','[{"name":"見本 太郎"}]'].map(body=>({http:url=>url.endsWith('/members')?{code:200,body}:undefined})),
    {noApproval:true},
    ...['[]','null','{}','[null]','[{}]','壊れたJSON'].map(v=>({userProps:{KMR_APPROVED_MEMBERS:v}})),
  ];
  for(const opt of opts){const {g,ctx}=setup(opt); const before=JSON.stringify(g.scriptProps); ctx.KMR_run(); assert.equal(normal(g).length,0); assert.equal(errors(g).length,1); assertUnchanged(g,before);}
});
test('checkMembers は参加者が少なくなっても、残った全員が認めた人ならよい', () => {
  const {ctx}=setup({http:url=>url.endsWith('/members')?{code:200,body:'[{"account_id":11687305}]'}:undefined});
  const result=ctx.KMR_APP.checkMembers(); assert.equal(result.ok,true); assert.equal(result.unknownCount,0);
});
test('送る直前にも参加者を読み直し、途中で変われば送らない', () => {
  let n=0;
  const {g,ctx}=setup({http:url=>{
    if(url.endsWith('/members') && ++n>=2) return {code:200,body:'[{"account_id":999}]'};
  }});
  const before=JSON.stringify(g.scriptProps); ctx.KMR_run(); assert.equal(normal(g).length,0); assert.equal(n,2); assertUnchanged(g,before);
});
test('見出しが無い・2つあるときは送らずエラー', () => {
  for(const opts of [{renameHeader:['契約満了日','別の欄']},{head:[...HEAD,'契約満了日']}]){
    const {g,ctx}=setup(opts); const before=JSON.stringify(g.scriptProps); ctx.KMR_run(); assert.equal(normal(g).length,0); assert.equal(errors(g).length,1); assert.match(errors(g)[0].body,/見出し/); assertUnchanged(g,before);
  }
});
test('土日・HOLIDAYS・同じ日に2回は送らず、記録も変えない', () => {
  for(const opts of [{today:'2026-12-05'},{today:'2026-12-06'},{holidays:'2026-12-01, 2026-12-02'}]){
    const {g,ctx}=setup(opts); const before=JSON.stringify(g.scriptProps); ctx.KMR_run(); assert.equal(g.sent.length,0); assert.equal(g.requests.length,0); assertUnchanged(g,before);
  }
  const {g,ctx}=setup(); ctx.KMR_run(); g.propWrites.length=0; const before=JSON.stringify(g.scriptProps); const count=g.requests.length;
  assert.equal(ctx.KMR_run(),'今日は済み'); assert.equal(normal(g).length,1); assert.equal(g.requests.length,count); assertUnchanged(g,before);
});
test('例外にスタッフの名前・派遣先があってもエラーやログに出さない', () => {
  for(const target of ['派遣スタッフマスタ','週次_担当者']){
    const {g,ctx}=setup(); g.sheets[target].getRange=()=>{throw new Error('見本 太郎 ○○工業');};
    g.sheets[target].getDataRange=()=>{throw new Error('見本 太郎 ○○工業');};
    ctx.KMR_run(); assert.equal(normal(g).length,0); assert.equal(errors(g).length,1);
    assert.doesNotMatch(errors(g)[0].body+g.logs.join(''),/見本 太郎|○○工業/);
  }
});
test('送り先は372792909固定で、エラーのルームだけ設定で変えられる', () => {
  const {g,ctx}=setup({scriptProps:{KMR_ROOM_ID:'999',CHATWORK_ERROR_ROOM_ID:'888'}}); ctx.KMR_run();
  assert.equal(normal(g).length,1); assert.ok(g.requests.every(r=>!r.url.includes('/999/')));
  const failed=setup({scriptProps:{CHATWORK_ERROR_ROOM_ID:'888'},noApproval:true}); failed.ctx.KMR_run(); assert.ok(failed.g.sent[0].url.endsWith('/rooms/888/messages'));
});
test('控えは稼働中でコードが1行だけの人から作り、古い退職済の行を使わない', () => {
  const rows=[row({9:D('2027-03-31'),28:'更新する'}),row({0:'退職済',9:D('2026-09-30')}),row({2:'dup',3:'見本 花子'}),row({2:'dup',3:'見本 次子'}),row({2:'',3:'見本 空子'}),row({2:'old',0:'退職済'}),row({2:'invalid',9:'未定'})];
  const {g,ctx}=setup({rows}); seed(g,ctx,{snapshot:{a00001:'2026-12-31',dup:'2026-11-30',old:'2026-11-30'}});
  ctx.KMR_run(); assert.match(normal(g)[0].body,/a00001 見本 太郎（見本一郎さん／2027\/3\/31満了に変更/);
  const snapshot=plain(ctx.KMR_APP.loadState().snapshot);
  assert.deepEqual(snapshot,{a00001:'2027-03-31'}); assert.deepEqual(g.writes,[]);
});
test('稼働中が2行なら確認のお願いも控えも作らない', () => {
  const {g,ctx}=setup({rows:[row({9:D('2027-03-31'),28:'更新する'}),row({28:'更新する'})]});
  seed(g,ctx,{snapshot:{a00001:'2026-12-31'}}); ctx.KMR_run();
  assert.equal(normal(g).length,0); assert.deepEqual(plain(ctx.KMR_APP.loadState().snapshot),{});
});
test('満了日が過ぎて60日の控え・区切りは送れた日に消し、59日は残す', () => {
  const {g,ctx}=setup();
  seed(g,ctx,{snapshot:{old60:'2026-10-02',old59:'2026-10-03'},notified:{'old60|2026-10-02':14,'old59|2026-10-03':14}});
  ctx.KMR_run(); const s=plain(ctx.KMR_APP.loadState());
  assert.equal(s.snapshot.old60,undefined); assert.equal(s.notified['old60|2026-10-02'],undefined);
  assert.equal(s.snapshot.old59,'2026-10-03'); assert.equal(s.notified['old59|2026-10-03'],14);
});
test('preview は送らず書かず、文面・参加者・稼働中の重複行数/空コード数を出す', () => {
  const {g,ctx}=setup({today:'2026-12-05',noApproval:true,rows:[row(),row({3:'見本 花子'}),row({2:'',3:'見本 空子'}),row({0:'退職済'})]});
  seed(g,ctx,{pendingResets:{'a00001|2026-12-31':true}});
  const before=JSON.stringify(g.scriptProps), users=JSON.stringify(g.userProps); ctx.KMR_preview(); assertUnchanged(g,before);
  assert.equal(g.sent.length,0); assert.equal(JSON.stringify(g.userProps),users);
  const log=g.logs.join('\n'); assert.match(log,/【契約満了の確認のお願い】/); assert.match(log,/\[To:300\]見本一郎/);
  assert.match(log,/11687305.*見本参加者11687305/); assert.match(log,/同じコード.*2行/); assert.match(log,/空のコード.*1行/); assert.match(log,/土日/);
});
test('preview で参加者が読めないときも、送信・記録変更をしない', () => {
  const {g,ctx}=setup({http:url=>url.endsWith('/members')?{code:500,body:'見本 太郎 ○○工業'}:undefined});
  const before=JSON.stringify(g.scriptProps); ctx.KMR_preview(); assert.equal(g.sent.length,0); assertUnchanged(g,before); assert.match(g.logs.join(''),/参加者/);
});
test('札が取れないときは送らず、エラーだけ知らせる', () => {
  const {g,ctx}=setup({lockBusy:true}); const before=JSON.stringify(g.scriptProps); ctx.KMR_run();
  assert.equal(normal(g).length,0); assert.equal(errors(g).length,1); assertUnchanged(g,before); assert.deepEqual(g.locks,[['取得',30000]]);
});
test('鍵が無い・エラー通知も失敗したときに、例外の本文を外へ出さない', () => {
  const noKey=setup({noToken:true}); assert.throws(()=>noKey.ctx.KMR_run(),/鍵|エラーの知らせ/); assert.equal(noKey.g.sent.length,0);
  const failed=setup({http:()=>{throw new Error('見本 太郎 ○○工業');}});
  assert.throws(()=>failed.ctx.KMR_run(),e=>!e.message.includes('見本')&&!e.message.includes('○○工業'));
  assert.deepEqual(failed.g.propWrites,[]);
});
test('知らせがない日も控えと済んだ日を更新し、次の満了日変更を拾える', () => {
  const {g,ctx}=setup({allFilled:true}); ctx.KMR_run(); assert.equal(normal(g).length,0); assert.equal(ctx.KMR_APP.loadState().lastDone,'2026-12-01'); assert.equal(ctx.KMR_APP.loadState().snapshot.a00001,'2026-12-31');
});
test('未送信のお願いは現在の行で文面に戻し、送れた分だけ消す', () => {
  const {g,ctx}=setup({rows:[row({28:'更新する',9:D('2027-03-31')})]});
  seed(g,ctx,{snapshot:{a00001:'2027-03-31'},pendingAsks:{'a00001|2027-03-31':true},pendingResets:{'missing|2027-03-31':true}});
  ctx.KMR_run(); assert.match(normal(g)[0].body,/今の契約についての答え/);
  const s=plain(ctx.KMR_APP.loadState()); assert.deepEqual(s.pendingAsks,{}); assert.deepEqual(s.pendingResets,{'missing|2027-03-31':true});
});
test('記録は9KBより小さく分割して読み戻し、余った分を消す', () => {
  const {g,ctx}=setup(); const snapshot={},notified={};
  for(let i=0;i<1500;i++){snapshot['a'+i]='2026-12-31';notified['a'+i+'|2026-12-31']=30;}
  const expected=state({snapshot,notified}); seed(g,ctx,expected);
  assert.deepEqual(plain(ctx.KMR_APP.loadState()),expected);
  Object.entries(g.scriptProps).forEach(([k,v])=>{if(k.startsWith('KMR_'))assert.ok(Buffer.byteLength(v,'utf8')<9000);});
  assert.ok(Object.keys(g.scriptProps).some(k=>/^KMR_STATE_[AB]_1$/.test(k)));
  ctx.KMR_APP.saveState(state()); assert.deepEqual(plain(ctx.KMR_APP.loadState()),state()); assert.ok(!Object.keys(g.scriptProps).some(k=>/^KMR_STATE_[AB]_1$/.test(k)));
});
test('記録が壊れていたら送らず、初期値として上書きしない', () => {
  const {g,ctx}=setup({scriptProps:{KMR_SNAPSHOT_0:'壊れたJSON',KMR_SNAPSHOT_COUNT:'1'}});
  const before=JSON.stringify(g.scriptProps); ctx.KMR_run(); assert.equal(normal(g).length,0); assert.equal(errors(g).length,1); assertUnchanged(g,before);
});
test('分けた文の2通目がunknownでも反映し、各通の直前に参加者を確かめる', () => {
  let posts=0;
  const rows=Array.from({length:80},(_,i)=>row({2:'a'+i,6:'○○工業'.repeat(300),5:i<40?'見本一郎':'見本二郎'}));
  const {g,ctx}=setup({rows,http:(url,method)=>method==='post' && url.includes('/372792909/') && ++posts===2 ? {code:500,body:'失敗'}:undefined});
  ctx.KMR_run(); assert.equal(normal(g).length,2);
  assert.ok(Object.keys(ctx.KMR_APP.loadState().notified).length > 0);
  assert.equal(ctx.KMR_APP.loadState().lastDone,'');
  assert.equal(errors(g).length,1);
  const requests=g.requests.filter(r=>r.url.includes('/372792909/'));
  requests.forEach((r,i)=>{if(r.method==='post') assert.ok(requests[i-1].url.endsWith('/members'));});
});
