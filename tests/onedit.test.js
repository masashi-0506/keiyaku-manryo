const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadGs, plain } = require('./helpers');
const { fakeGas, HEAD } = require('./fake_gas');
const D = s => new Date(s + 'T00:00:00+09:00');
const row = (o = {}) => {
  const r = new Array(HEAD.length).fill('');
  Object.entries({0:'稼働中',2:'a00001',3:'見本 太郎',5:'見本一郎',6:'○○工業',9:D('2027-03-31'),28:'更新する',...o}).forEach(([k,v])=>r[k]=v);
  return r;
};
// 人がJを直し終えた後のシートを用意する。準備のために書き込みの道具は使わない
function setup(opts = {}, saved = {}) {
  const g = fakeGas({rows:[row()],...opts});
  const ctx = loadGs(g.globals);
  ctx.KMR_APP.saveState({snapshot:{a00001:'2026-12-31'},notified:{'a00001|2026-12-31':30},pendingResets:{},pendingAsks:{},lastDone:'2026-12-01',...saved});
  g.propWrites.length=0;
  const sh = g.sheets['派遣スタッフマスタ'];
  const e = {range:sh.getRange(4,10),oldValue:'2026/12/31',value:'2027/3/31',source:g.globals.SpreadsheetApp.getActive()};
  return {g,ctx,sh,e};
}
const frozen = g => JSON.stringify(g.scriptProps);
function unchanged(g, before) {
  assert.equal(frozen(g),before); assert.deepEqual(g.propWrites,[]); assert.deepEqual(g.writes,[]);
}
function safeError(g, reason) {
  assert.equal(g.sent.length,1);
  assert.ok(g.sent[0].url.endsWith('/rooms/450349792/messages'));
  assert.match(g.sent[0].body,/^【契約満了の知らせ】うまく動きませんでした：/);
  assert.match(g.sent[0].body,reason);
  assert.doesNotMatch(g.sent[0].body+g.logs.join(''),/見本 太郎|○○工業/);
}

test('1つの満了日を直すと同じ行のACの1セルだけを戻し、控えと未送信の知らせを残す', () => {
  const {g,ctx,sh,e}=setup(); ctx.KMR_onEdit(e);
  assert.deepEqual(g.writes,[{sheet:'派遣スタッフマスタ',row:4,column:29,value:'未確認'}]);
  assert.equal(sh.getRange(4,10).getValue().getTime(),D('2027-03-31').getTime());
  const s=plain(ctx.KMR_APP.loadState());
  assert.deepEqual(s,{snapshot:{a00001:'2027-03-31'},notified:{'a00001|2026-12-31':30},pendingResets:{'a00001|2027-03-31':true},pendingAsks:{},lastDone:'2026-12-01'});
  assert.equal(g.sent.length,0); assert.deepEqual(g.locks,[['取得',30000],['返却']]);
  assert.doesNotMatch(frozen(g),/見本|○○工業/); assert.deepEqual(g.triggers,[]);
  assert.equal(typeof ctx.KMR_start,'function'); assert.equal(typeof ctx.KMR_stop,'function'); assert.equal(typeof ctx.KMR_approveMembers,'function');
});
test('前後の日付がシリアル値の文字・数字・Date・年月日の文字でも同じに動く', () => {
  for(const [oldValue,value] of [['46387','46477'],[46387,46477],[D('2026-12-31'),D('2027-03-31')],['2026/12/31','2027/3/31'],['2026-12-31','2027-03-31']]){
    const {g,ctx,e}=setup(); ctx.KMR_onEdit({...e,oldValue,value});
    assert.equal(g.writes.length,1); assert.equal(ctx.KMR_APP.loadState().snapshot.a00001,'2027-03-31');
  }
});
test('4つの答えと前後の空白を読んで未確認へ戻す', () => {
  for(const ac of ['更新する','更新しない（終了）','先方と相談中','本人と相談中',' 更新する　']){
    const {g,ctx,e}=setup({rows:[row({28:ac})]}); ctx.KMR_onEdit(e);
    assert.deepEqual(g.writes,[{sheet:'派遣スタッフマスタ',row:4,column:29,value:'未確認'}]);
  }
});
test('ACが空・未確認ならACに書かず、控えだけ新しい日にする', () => {
  for(const ac of ['','　','未確認',' 未確認　']){
    const {g,ctx,e}=setup({rows:[row({28:ac})]}); ctx.KMR_onEdit(e);
    assert.deepEqual(g.writes,[]); assert.equal(g.sent.length,0);
    const s=plain(ctx.KMR_APP.loadState()); assert.equal(s.snapshot.a00001,'2027-03-31'); assert.deepEqual(s.pendingResets,{}); assert.equal(s.lastDone,'2026-12-01');
  }
});
test('ACが空のまま満了日を直し、その後答えを選んでも翌朝に聞き直さない', () => {
  const {g,ctx,e,sh}=setup({rows:[row({28:''})]}); ctx.KMR_onEdit(e);
  sh.getRange(4,29).setValue('更新する'); g.writes.length=0; g.today='2026-12-02';
  ctx.KMR_run(); assert.equal(g.sent.length,0); assert.deepEqual(g.writes,[]);
});
test('まとめての編集は縦・横・両方とも、記録や札に触れない', () => {
  for(const [nr,nc] of [[2,1],[1,2],[2,2]]){
    const {g,ctx,e,sh}=setup(); const before=frozen(g); ctx.KMR_onEdit({...e,range:sh.getRange(4,10,nr,nc)});
    unchanged(g,before); assert.equal(g.sent.length,0); assert.deepEqual(g.locks,[]);
  }
});
test('満了日以外・1〜3行目・ほかのシートの編集は何もしない', () => {
  for(const [r,c,sheet] of [[4,29,'派遣スタッフマスタ'],[1,10,'派遣スタッフマスタ'],[2,10,'派遣スタッフマスタ'],[3,10,'派遣スタッフマスタ'],[4,10,'週次_担当者']]){
    const {g,ctx,e}=setup(); const before=frozen(g); ctx.KMR_onEdit({...e,range:g.sheets[sheet].getRange(r,c)});
    unchanged(g,before); assert.equal(g.sent.length,0); assert.deepEqual(g.locks,[]);
  }
});
test('同じ日・どちらかが読めない日付なら記録も変えない（ログは値を出さない）', () => {
  for(const [oldValue,value] of [['46387','2026/12/31'],['未定','2027/3/31'],['2026/12/31','見本 太郎 ○○工業'],[undefined,'2027/3/31'],['2026/12/31',undefined],['2026/2/30','2027/3/31']]){
    const {g,ctx,e}=setup(); const before=frozen(g); ctx.KMR_onEdit({...e,oldValue,value});
    unchanged(g,before); assert.equal(g.sent.length,0); assert.doesNotMatch(g.logs.join(''),/見本|○○工業/);
  }
});
test('イベントなし・rangeなしでは何もしない', () => {
  const {g,ctx}=setup(); const before=frozen(g);
  ctx.KMR_onEdit(); ctx.KMR_onEdit(null); ctx.KMR_onEdit({});
  unchanged(g,before); assert.equal(g.sent.length,0); assert.deepEqual(g.locks,[]);
});
test('見出しをイベント時に探し、列がずれてもその行の確認欄だけに書く', () => {
  const head=['追加',...HEAD].map(h=>h==='契約満了日'?' 契約\n満了日　':h);
  const {g,ctx,e,sh}=setup({head,rows:[['',...row()],['',...row({2:'a00002',3:'見本 花子'})]]});
  ctx.KMR_onEdit({...e,range:sh.getRange(5,11)}); // 控えにない行には書かない
  assert.deepEqual(g.writes,[]);
  ctx.KMR_onEdit({...e,range:sh.getRange(4,11)});
  assert.deepEqual(g.writes,[{sheet:'派遣スタッフマスタ',row:4,column:30,value:'未確認'}]);
});
test('別の行を編集したときは、その行のACだけに書く', () => {
  const {g,ctx,e,sh}=setup({rows:[row({2:'a00002',3:'見本 花子'}),row()]});
  ctx.KMR_onEdit({...e,range:sh.getRange(5,10)});
  assert.deepEqual(g.writes,[{sheet:'派遣スタッフマスタ',row:5,column:29,value:'未確認'}]);
});
test('必要な見出しが無い・2つなら、書かずに名前なしのエラー', () => {
  for(const head of [HEAD.map(h=>h==='契約更新の確認'?'別の欄':h),[...HEAD,'契約更新の確認'],[...HEAD,'契約満了日']]){
    const {g,ctx,e}=setup({head}); const before=frozen(g); ctx.KMR_onEdit(e); unchanged(g,before); safeError(g,/見出し/);
  }
});
test('稼働中でない・コードが空なら、記録も変えない', () => {
  for(const o of [{0:'退職済'},{0:''},{2:''},{2:'　'}]){
    const {g,ctx,e}=setup({rows:[row(o)]}); const before=frozen(g); ctx.KMR_onEdit(e); unchanged(g,before); assert.equal(g.sent.length,0);
  }
});
test('稼働中の同じコードが2行なら書かない（氏名が空の行も数える）', () => {
  for(const name of ['見本 花子','']){
    const {g,ctx,e}=setup({rows:[row(),row({3:name})]}); const before=frozen(g); ctx.KMR_onEdit(e); unchanged(g,before); assert.equal(g.sent.length,0);
  }
});
test('退職済の古い行は数えず、稼働中の今の行だけを戻す', () => {
  const {g,ctx,e,sh}=setup({rows:[row({0:'退職済',9:D('2026-09-30')}),row({0:' 稼働中　',2:' a00001　'})]});
  ctx.KMR_onEdit({...e,range:sh.getRange(5,10)});
  assert.deepEqual(g.writes,[{sheet:'派遣スタッフマスタ',row:5,column:29,value:'未確認'}]);
  assert.equal(ctx.KMR_APP.loadState().snapshot.a00001,'2027-03-31');
});
test('控えに無い・前の日と違うときは書かず、翌朝のお願いに任せる', () => {
  for(const snapshot of [{},{a00001:'2026-11-30'}]){
    const {g,ctx,e}=setup({}, {snapshot}); const before=frozen(g); ctx.KMR_onEdit(e); unchanged(g,before); assert.equal(g.sent.length,0);
  }
});
test('札が取れないときは30秒まで待ち、書かずログだけにする', () => {
  const {g,ctx,e}=setup({lockBusy:true}); const before=frozen(g); ctx.KMR_onEdit(e);
  unchanged(g,before); assert.deepEqual(g.locks,[['取得',30000]]); assert.equal(g.sent.length,0); assert.match(g.logs.join(''),/札|ほかの動き/);
});
test('ACに書けなかったらエラーを知らせ、通常記録は変えず編集の印を残す', () => {
  const {g,ctx,e,sh}=setup(); const get=sh.getRange;
  sh.getRange=(...args)=>{
    const r=get(...args);
    return {...r,setValue(){throw new Error('見本 太郎 ○○工業');}};
  };
  const before=frozen(g); ctx.KMR_onEdit(e);
  const mark=g.scriptProps.KMR_EDITING; delete g.scriptProps.KMR_EDITING;
  assert.equal(frozen(g),before); g.scriptProps.KMR_EDITING=mark;
  assert.deepEqual(JSON.parse(mark),{checkedAt:0,entries:{'a00001|2027-03-31':{old:'2026-12-31',at:g.globals.Date.now()}}});
  assert.deepEqual(g.propWrites,[['KMR_EDITING']]); assert.deepEqual(g.writes,[]); safeError(g,/AC.*書/); assert.deepEqual(g.locks,[['取得',30000],['返却']]);
});
test('ACを戻せたあとに記録の保存が失敗したら、ACは戻したままエラーを知らせる', () => {
  const {g,ctx,e,sh}=setup(); const before=frozen(g);
  const getProps=g.globals.PropertiesService.getScriptProperties;
  g.globals.PropertiesService.getScriptProperties=()=>({...getProps(),setProperties(){throw new Error('見本 太郎 ○○工業');}});
  ctx.KMR_onEdit(e);
  assert.deepEqual(g.writes,[{sheet:'派遣スタッフマスタ',row:4,column:29,value:'未確認'}]);
  assert.equal(sh.getRange(4,29).getValue(),'未確認');
  const mark=g.scriptProps.KMR_EDITING; delete g.scriptProps.KMR_EDITING;
  assert.equal(frozen(g),before); g.scriptProps.KMR_EDITING=mark;
  assert.deepEqual(JSON.parse(mark),{checkedAt:0,entries:{'a00001|2027-03-31':{old:'2026-12-31',at:g.globals.Date.now()}}});
  assert.deepEqual(g.propWrites,[['KMR_EDITING']]); safeError(g,/記録.*しま/);
  assert.deepEqual(g.locks,[['取得',30000],['返却']]);
});
test('ACを書かない場合でも、控えの保存失敗はエラーで知らせる', () => {
  const {g,ctx,e}=setup({rows:[row({28:'未確認'})]}); const before=frozen(g);
  const getProps=g.globals.PropertiesService.getScriptProperties;
  g.globals.PropertiesService.getScriptProperties=()=>({...getProps(),setProperties(){throw new Error('見本 太郎 ○○工業');}});
  ctx.KMR_onEdit(e); unchanged(g,before); safeError(g,/記録.*しま/);
});
test('記録が壊れている場合はACを書く前に止める', () => {
  const {g,ctx,e}=setup(); g.scriptProps['KMR_STATE_'+JSON.parse(g.scriptProps.KMR_STATE_HEAD).bank+'_0']='見本 太郎 ○○工業'; const before=frozen(g);
  ctx.KMR_onEdit(e); unchanged(g,before); safeError(g,/記録|控え/);
});
test('エラーの知らせも失敗したら、名前なしの例外にし札を返す', () => {
  const {g,ctx,e}=setup({head:HEAD.map(h=>h==='契約更新の確認'?'別の欄':h),http(){throw new Error('見本 太郎 ○○工業');}});
  const before=frozen(g);
  assert.throws(()=>ctx.KMR_onEdit(e),err=>/エラーの知らせ/.test(err.message)&&!/見本|○○工業/.test(err.message));
  unchanged(g,before); assert.deepEqual(g.locks,[['取得',30000],['返却']]); assert.equal(g.sent.length,1);
});
test('イベントを待つ間に満了日がさらに変わっていたら、古いイベントでは戻さない', () => {
  const {g,ctx,e}=setup({rows:[row({9:D('2027-06-30')})]}); const before=frozen(g);
  ctx.KMR_onEdit(e); unchanged(g,before); assert.equal(g.sent.length,0);
});
test('ACが選択肢以外の値なら、勝手に戻さず控えも変えない', () => {
  const {g,ctx,e}=setup({rows:[row({28:'別の答え'})]}); const before=frozen(g);
  ctx.KMR_onEdit(e); unchanged(g,before); assert.equal(g.sent.length,0);
});
test('戻した知らせは既存の分を残し、翌朝の文面に出る', () => {
  const {g,ctx,e}=setup({}, {pendingResets:{'other|2027-04-30':true}}); ctx.KMR_onEdit(e);
  assert.deepEqual(plain(ctx.KMR_APP.loadState().pendingResets),{'other|2027-04-30':true,'a00001|2027-03-31':true});
  g.writes.length=0; g.today='2026-12-02'; ctx.KMR_run();
  const msg=g.sent.find(s=>s.url.endsWith('/rooms/372792909/messages'));
  assert.match(msg.body,/「未確認」に戻しました/); assert.match(msg.body,/a00001 見本 太郎/); assert.deepEqual(g.writes,[]);
});
