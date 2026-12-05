const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadGs, plain } = require('./helpers');
const { fakeGas, HEAD } = require('./fake_gas');
const row = (o = {}) => {
  const r = Array(HEAD.length).fill('');
  Object.entries({0:'稼働中',2:'sample1',3:'架空 花子',4:'',5:'見本一郎',6:'見本工業',9:'2027/1/31',28:'更新する',...o}).forEach(([k,v])=>r[k]=v);
  return r;
};
const setup = (opts = {}) => {
  const g = fakeGas({today:'2027-01-04',rows:[row()],...opts});
  return {g,ctx:loadGs(g.globals)};
};
const tasks = g => g.sent.filter(r=>r.url.endsWith('/tasks'));
const errors = g => g.sent.filter(r=>r.url.endsWith('/messages'));
const key = (id = '300', part = '1/1', month = '2027-01') => `${month}|${id}|${part}`;
const readProps = props => {
  if (!props.KMR_MONTHLY_SENT_HEAD) return {};
  const head = JSON.parse(props.KMR_MONTHLY_SENT_HEAD);
  return JSON.parse(Array.from({length:head.count},(_,i)=>props[`KMR_MONTHLY_SENT_${head.bank}_${i}`]).join(''));
};
const state = (ctx) => plain(ctx.KMR_APP.monthlyLoadState());
const seed = (g,ctx,plan,month='2027-01') => {
  ctx.KMR_APP.monthlySaveState({[month]:plan}); g.propWrites.length=0; g.events.length=0;
};
const plan = ctx => state(ctx)['2027-01'];
const statuses = ctx => Object.values(plan(ctx)).map(v=>v.status);
const safe = g => {
  for (const e of errors(g)) {
    assert.match(e.body,/^【契約満了の知らせ・毎月のタスク】/);
    assert.doesNotMatch(e.body,/架空|見本|更新する|【重要！】|元の例外/);
  }
};
const attempt = f => { try { f(); } catch (e) { assert.doesNotMatch(e.message,/架空|見本工業|元の例外/); } };
const largeRows = n => Array.from({length:n},(_,i)=>row({2:'sample'+i,3:'架空'+i,6:'見本😀'.repeat(1000)}));
const trigger = (g,handler) => { const t={handler,getHandlerFunction:()=>handler}; g.triggers.push(t); return t; };

for (const opts of [{today:'2026-12-01'},{today:'2027-01-01'},{today:'2027-01-02'},{today:'2027-01-03'},{today:'2027-01-09'},{today:'2027-01-11'},{holidays:'2027-01-04'}]) {
  test(`毎月Runは除外月・送らない日・期間外には送らず保存しない：${JSON.stringify(opts)}`,()=>{
    const {g,ctx}=setup(opts); ctx.KMR_monthlyRun();
    assert.equal(g.sent.length,0); assert.equal(g.requests.length,0); assert.equal(g.propWrites.length,0);
    assert.deepEqual(g.scriptLocks,[['取得',30000],['返却']]); assert.equal(g.userLockCalls,0);
  });
}

test('全単位をplannedで一組として保存し、各POSTの直前にsending、成功後はsentを保存する',()=>{
  const {g,ctx}=setup({rows:[row({4:'見本二郎'})],scriptProps:{KMR_SNAPSHOT_COUNT:'1',KMR_SNAPSHOT_0:'{}',KMR_LAST_DONE:'2026-12-01'}});
  const old = {...g.scriptProps}, users = {...g.userProps};
  ctx.KMR_monthlyRun();
  assert.equal(tasks(g).length,2);
  const committed = g.events.filter(e=>e.type==='save' && e.props.KMR_MONTHLY_SENT_HEAD).map(e=>readProps(e.props));
  const initial = committed.find(s=>s['2027-01']);
  assert.deepEqual(Object.values(initial['2027-01']).map(v=>v.status),['planned','planned']);
  const taskEvents = g.events.filter(e=>e.type==='task');
  for (const e of taskEvents) assert.equal(readProps(e.props)['2027-01'][key(e.payload.to_ids)].status,'sending');
  assert.deepEqual(statuses(ctx),['sent','sent']);
  assert.deepEqual(plan(ctx)[key('200')].taskIds,['1']);
  const payload = tasks(g)[0].payload;
  assert.equal(payload.to_ids,'200'); assert.equal(payload.limit_type,'date');
  assert.equal(payload.limit,Date.parse('2027-01-08T12:00:00+09:00')/1000);
  assert.match(payload.body,/期限 1\/8/);
  assert.equal(g.events.filter(e=>e.type==='save' && e.props.KMR_MONTHLY_SENT_HEAD).findIndex(e=>Object.values(readProps(e.props)['2027-01']).some(v=>v.status==='sending'))>0,true);
  for (const [k,v] of Object.entries(old)) assert.equal(g.scriptProps[k],v);
  assert.deepEqual(g.userProps,users); assert.deepEqual(g.writes,[]);
  assert.doesNotMatch(JSON.stringify(state(ctx)),/架空|見本|body|更新する/);
  assert.equal(g.userLockCalls,0); assert.equal(g.scriptLockCalls,1);
});

test('日付は東京の暦で判断する（UTCでは1/3でも東京では1/4）',()=>{
  const g = fakeGas({rows:[row()]});
  g.globals.Date = class extends Date { constructor(...args) { super(...(args.length ? args : ['2027-01-03T15:05:00Z'])); } };
  const ctx = loadGs(g.globals); ctx.KMR_monthlyRun();
  assert.equal(tasks(g).length,1); assert.equal(plan(ctx)[key()].attemptDay,'2027-01-04');
});

for (const [label,replies,expected] of [
  ['200', [{code:200,body:'{"task_ids":[123]}'}], 'sent'],
  ['201', [{code:201,body:'{"task_ids":["123"]}'}], 'sent'],
  ['429', [{code:429,body:'混雑'}], 'retry'],
  ['400', [{code:400,body:'架空 花子 見本工業'}], 'unknown'],
  ['500', [{code:500,body:'架空 花子 見本工業'}], 'unknown'],
  ['302', [{code:302,body:'移動'}], 'unknown'],
  ['通信例外', [new Error('元の例外 架空 花子 見本工業')], 'unknown'],
  ['200の不正JSON', [{code:200,body:'架空 花子 見本工業'}], 'unknown'],
  ['200の番号なし', [{code:200,body:'{}'}], 'unknown'],
  ['200の空配列', [{code:200,body:'{"task_ids":[]}'}], 'unknown'],
  ['200の不正番号', [{code:200,body:'{"task_ids":["12x"]}'}], 'unknown'],
]) {
  test(`POSTの結果を区別して記録する：${label}`,()=>{
    const {g,ctx}=setup({taskResponses:replies}); ctx.KMR_monthlyRun();
    assert.deepEqual(statuses(ctx),[expected]);
    if (expected==='unknown') assert.match(errors(g)[0].body,/結果が分からない送りが 1 件あります。Chatwork のルーム（週次の担当者ルーム）で確かめてください/);
    safe(g);
  });
}

for (const status of ['planned','retry','sent','unknown','sending']) {
  test(`前回の${status}を正しく扱う`,()=>{
    const {g,ctx}=setup();
    const entry={status,...(status==='sent'?{taskIds:['10']}:{})};
    seed(g,ctx,{[key()]:entry}); ctx.KMR_monthlyRun();
    assert.equal(tasks(g).length,['planned','retry'].includes(status)?1:0);
    assert.equal(plan(ctx)[key()].status,status==='sending'?'unknown':['planned','retry'].includes(status)?'sent':status);
    safe(g);
  });
}

test('429は同日に送り直さず、期間内の次の送る日に送り直す',()=>{
  const {g,ctx}=setup({taskResponses:[{code:429,body:'{}'}]});
  ctx.KMR_monthlyRun(); ctx.KMR_monthlyRun(); assert.equal(tasks(g).length,1);
  g.today='2027-01-05'; ctx.KMR_monthlyRun(); assert.equal(tasks(g).length,2); assert.deepEqual(statuses(ctx),['sent']);
  g.today='2027-01-06'; ctx.KMR_monthlyRun(); assert.equal(tasks(g).length,2);
});

test('retryは会社休日と期間外には送り直さない',()=>{
  const {g,ctx}=setup({holidays:'2027-01-05',taskResponses:[{code:429,body:'{}'}]});
  ctx.KMR_monthlyRun(); g.today='2027-01-05'; ctx.KMR_monthlyRun();
  g.today='2027-01-12'; ctx.KMR_monthlyRun(); assert.equal(tasks(g).length,1); assert.deepEqual(statuses(ctx),['retry']);
});

test('2部分の1つ目がsent・2つ目がretryなら翌日は2つ目だけ送る',()=>{
  const {g,ctx}=setup({rows:largeRows(2),taskResponses:[{code:200,body:'{"task_ids":[11]}'},{code:429,body:'{}'}]});
  ctx.KMR_monthlyRun(); assert.deepEqual(statuses(ctx),['sent','retry']);
  g.today='2027-01-05'; ctx.KMR_monthlyRun();
  assert.equal(tasks(g).length,3); assert.ok(tasks(g)[2].body.split('\n')[0].endsWith('（2/2）'));
  assert.deepEqual(statuses(ctx),['sent','sent']);
  assert.deepEqual(plan(ctx)[key('300','1/2')].taskIds,['11']);
});

test('部分数が変わった人は送らず、前のsentを残して残りをunknownにする',()=>{
  const {g,ctx}=setup();
  seed(g,ctx,{[key('300','1/2')]:{status:'sent',taskIds:['11']},[key('300','2/2')]:{status:'retry'}});
  ctx.KMR_monthlyRun();
  assert.equal(tasks(g).length,0); assert.deepEqual(statuses(ctx),['sent','unknown']);
  assert.ok(errors(g).some(e=>/部分数が変わった担当者：1人/.test(e.body))); safe(g);
});

test('記録に無い担当者が増えたら新しい担当者には送らず人数だけ知らせる',()=>{
  const {g,ctx}=setup({rows:[row({4:'見本二郎'})]});
  seed(g,ctx,{[key()]:{status:'retry'}}); ctx.KMR_monthlyRun();
  assert.equal(tasks(g).length,1); assert.equal(tasks(g)[0].payload.to_ids,'300'); assert.equal(Object.keys(plan(ctx)).length,1);
  assert.match(errors(g)[0].body,/計画に無い担当者：1人/); safe(g);
});

test('初回0件の空の計画も確定済みとして、翌日は知らせず送らない',()=>{
  const {g,ctx}=setup({rows:[row({9:'2027/2/1'})]}); ctx.KMR_monthlyRun();
  assert.deepEqual(plan(ctx),{});
  g.sheets['派遣スタッフマスタ'].getRange(4,10).setValue('2027/1/31');
  g.today='2027-01-05'; ctx.KMR_monthlyRun();
  assert.equal(tasks(g).length,0); assert.equal(errors(g).length,0);
});

for (const phase of ['planned','sending','sent']) {
  test(`${phase}の保存に失敗したら、その後のPOSTをしない`,()=>{
    let failed=false;
    const {g,ctx}=setup({rows:[row({4:'見本二郎'})],propertyWrite:(kind,values,store)=>{
      if (store!=='script' || kind!=='setProperties' || failed) return;
      const v=Object.values(values).join('');
      if (v.includes('"status":"'+phase+'"') && (phase!=='sent' || v.includes('"taskIds"'))) { failed=true; throw new Error('元の例外 架空 花子 見本工業'); }
    }});
    ctx.KMR_monthlyRun(); assert.equal(failed,true); assert.equal(tasks(g).length,phase==='sent'?1:0); safe(g);
    if (phase==='sent') { assert.equal(plan(ctx)[key('200')].status,'sending'); g.today='2027-01-05'; ctx.KMR_monthlyRun(); assert.equal(tasks(g).filter(t=>t.payload.to_ids==='200').length,1); }
  });
}

test('結果の確定先切替に失敗しても前のsendingを読め、次回はunknownで送らない',()=>{
  let failed=false;
  const {g,ctx}=setup({propertyWrite:(kind,values,store,g)=>{
    if (!failed && store==='script' && kind==='setProperty' && values.KMR_MONTHLY_SENT_HEAD && g.taskPosts===1) { failed=true; throw new Error('元の例外'); }
  }});
  ctx.KMR_monthlyRun(); assert.equal(tasks(g).length,1); assert.deepEqual(statuses(ctx),['sending']);
  g.today='2027-01-05'; ctx.KMR_monthlyRun(); assert.equal(tasks(g).length,1); assert.deepEqual(statuses(ctx),['unknown']); safe(g);
});

test('分割記録の一部を書いた後に保存失敗しても、確定済みのsendingを壊さない',()=>{
  let failed=false;
  const {g,ctx}=setup({propertyWrite:(kind,values,store,g)=>{
    if (!failed && store==='script' && kind==='setProperties' && g.taskPosts===1) {
      const k=Object.keys(values)[0]; g.scriptProps[k]=values[k]; failed=true; throw new Error('元の例外');
    }
  }});
  ctx.KMR_monthlyRun(); assert.deepEqual(statuses(ctx),['sending']);
  g.today='2027-01-05'; ctx.KMR_monthlyRun(); assert.equal(tasks(g).length,1); assert.deepEqual(statuses(ctx),['unknown']);
});

test('初回の確定先保存に失敗したらPOSTせず、未確定記録を空として送り直さない',()=>{
  const {g,ctx}=setup({propertyWrite:(kind,values)=>{ if (kind==='setProperty' && values.KMR_MONTHLY_SENT_HEAD) throw new Error('元の例外'); }});
  ctx.KMR_monthlyRun(); ctx.KMR_monthlyRun(); assert.equal(tasks(g).length,0); assert.throws(()=>ctx.KMR_APP.monthlyLoadState()); safe(g);
});

test('分割後のPOST上限21は参加者を読む前に止まり、POSTも計画保存もしない',()=>{
  const {g,ctx}=setup({rows:largeRows(21)}); ctx.KMR_monthlyRun();
  assert.equal(tasks(g).length,0); assert.equal(g.requests.some(r=>r.url.endsWith('/members')),false); assert.equal(g.propWrites.length,0); safe(g);
});

for (const [label,opts] of [
  ['見出し欠落',{renameHeader:['担当営業','別の欄']}],
  ['見出し重複',{head:[...HEAD,'担当営業']}],
  ['担当者の表欠落',{}],
  ['不正番号',{people:[['名前','役割','番号','','有効'],['見本部長','部長','100','',true],['見本一郎','SM','3x00','',true]]}],
  ['部長不在',{people:[['名前','役割','番号','','有効'],['見本一郎','SM','300','',true]]}],
  ['同名',{people:[['名前','役割','番号','','有効'],['見本部長','部長','100','',true],['見本一郎','SM','300','',true],['見 本一郎','SM','301','',true]]}],
]) {
  test(`表の検証が失敗したら参加者を読む前に止まる：${label}`,()=>{
    const {g,ctx}=setup(opts); if (label==='担当者の表欠落') delete g.sheets['週次_担当者'];
    ctx.KMR_monthlyRun(); assert.equal(tasks(g).length,0); assert.equal(g.propWrites.length,0);
    assert.equal(g.requests.some(r=>r.url.endsWith('/members')),false); safe(g);
  });
}

for (const [label,opts] of [
  ['未承認の参加者',{http:url=>url.endsWith('/372792909/members')?{code:200,body:'[{"account_id":11687305},{"account_id":999,"name":"架空"}]'}:undefined}],
  ['担当者が不在',{http:url=>url.endsWith('/372792909/members')?{code:200,body:'[{"account_id":11687305}]'}:undefined}],
  ['承認なし',{noApproval:true}],
  ['参加者の取得失敗',{http:url=>url.endsWith('/members')?{code:500,body:'元の例外 架空'}:undefined}],
]) {
  test(`顔ぶれの確認に失敗すると1件も送らず計画を保存しない：${label}`,()=>{
    const {g,ctx}=setup(opts); ctx.KMR_monthlyRun(); assert.equal(tasks(g).length,0); assert.equal(g.propWrites.length,0); safe(g);
  });
}

test('照合後に読み直した参加者に未承認者が増えても送らない',()=>{
  let reads=0;
  const {g,ctx}=setup({http:url=>url.endsWith('/372792909/members') && ++reads===2 ? {code:200,body:'[{"account_id":300},{"account_id":999}]'}:undefined});
  ctx.KMR_monthlyRun(); assert.equal(tasks(g).length,0); assert.equal(g.propWrites.length,0);
});

test('読めない満了日は名前を含めず件数だけエラーに知らせる',()=>{
  const {g,ctx}=setup({rows:[row(),row({2:'sample2',3:'架空 次子',9:'未定'})]}); ctx.KMR_monthlyRun();
  assert.equal(tasks(g).length,1); assert.equal(errors(g).length,1); assert.match(errors(g)[0].body,/読めない満了日が 1 件あります/); safe(g);
});

test('エラーと送り先の設定は分離され、通常のルームは固定',()=>{
  const {g,ctx}=setup({scriptProps:{KMR_ROOM_ID:'999',CHATWORK_ERROR_ROOM_ID:'888'},taskResponses:[{code:500,body:'{}'}]}); ctx.KMR_monthlyRun();
  assert.ok(tasks(g)[0].url.endsWith('/rooms/372792909/tasks')); assert.ok(errors(g)[0].url.endsWith('/rooms/888/messages'));
  assert.equal(g.requests.some(r=>r.url.includes('/999/')),false);
});

test('元の例外とエラー通知失敗の返事を外へ漏らさない',()=>{
  const {g,ctx}=setup({http:()=>{throw new Error('元の例外 架空 花子 見本工業');}});
  assert.throws(()=>ctx.KMR_monthlyRun(),e=>!(/元の例外|架空|見本工業/.test(e.message)));
  const broken=setup(); broken.g.sheets['派遣スタッフマスタ'].getRange=()=>{throw new Error('元の例外 架空 花子 見本工業');};
  broken.ctx.KMR_monthlyRun(); safe(broken.g);
});

for (const handler of ['KMR_monthlyRun','KMR_monthlyStart','KMR_monthlyStop','KMR_monthlyPreview']) {
  test(`${handler}はScriptLockだけを使い、取得失敗なら何も変更しない`,()=>{
    const {g,ctx}=setup({scriptLockBusy:true}); trigger(g,'KMR_monthlyRun');
    ctx[handler](); assert.equal(g.userLockCalls,0); assert.deepEqual(g.scriptLocks,[['取得',30000]]);
    assert.equal(tasks(g).length,0); assert.equal(g.propWrites.length,0); assert.equal(g.triggers.length,1);
    assert.equal(errors(g).length,handler==='KMR_monthlyPreview'?0:1); safe(g);
  });
}

test('Startは既存の記録・2予約を残し、毎月の予約だけを1つにする',()=>{
  const {g,ctx}=setup(); seed(g,ctx,{[key()]:{status:'unknown'}});
  const before=JSON.stringify(g.scriptProps), users=JSON.stringify(g.userProps);
  const keep=[trigger(g,'KMR_run'),trigger(g,'KMR_onEdit'),trigger(g,'架空の予約')]; trigger(g,'KMR_monthlyRun'); trigger(g,'KMR_monthlyRun');
  ctx.KMR_monthlyStart(); ctx.KMR_monthlyStart();
  assert.equal(JSON.stringify(g.scriptProps),before); assert.equal(JSON.stringify(g.userProps),users); assert.equal(g.propWrites.length,0);
  keep.forEach(t=>assert.ok(g.triggers.includes(t)));
  const t=g.triggers.find(t=>t.handler==='KMR_monthlyRun');
  assert.equal(g.triggers.filter(t=>t.handler==='KMR_monthlyRun').length,1);
  assert.deepEqual([t.everyDays,t.hour,t.minute,t.tz],[1,8,15,'Asia/Tokyo']); assert.equal(g.sent.length,0); assert.equal(g.userLockCalls,0);
});

for (const opts of [
  {email:'sample@example.invalid'},{noToken:true},{meId:999},{notMemberOf:'372792909'},{notMemberOf:'450349792'},
  {bookId:'sample-other-book'},{renameHeader:['担当営業','別の欄']},{noApproval:true},
  {people:[['名前','役割','番号','','有効'],['見本部長','部長','1x00','',true]]},
]) {
  test(`Startはすべての確認が通るまで既存予約と記録を変更しない：${JSON.stringify(opts)}`,()=>{
    const {g,ctx}=setup(opts); const old=[trigger(g,'KMR_run'),trigger(g,'KMR_onEdit'),trigger(g,'KMR_monthlyRun')];
    const before=JSON.stringify(g.scriptProps); attempt(()=>ctx.KMR_monthlyStart());
    assert.deepEqual(g.triggers,old); assert.equal(g.propWrites.length,0); assert.equal(JSON.stringify(g.scriptProps),before); assert.equal(tasks(g).length,0); safe(g);
  });
}

test('Stopは毎月の予約だけ消し、記録と既存予約は残す',()=>{
  const {g,ctx}=setup(); seed(g,ctx,{[key()]:{status:'unknown'}});
  const before=JSON.stringify(g.scriptProps), keep=[trigger(g,'KMR_run'),trigger(g,'KMR_onEdit')]; trigger(g,'KMR_monthlyRun');
  ctx.KMR_monthlyStop(); assert.deepEqual(g.triggers,keep); assert.equal(JSON.stringify(g.scriptProps),before); assert.equal(g.propWrites.length,0); assert.equal(g.sent.length,0);
});

test('既存のStopは毎月の予約を消さない',()=>{
  const {g,ctx}=setup(); const keep=trigger(g,'KMR_monthlyRun'); trigger(g,'KMR_run'); trigger(g,'KMR_onEdit');
  ctx.KMR_stop(); assert.deepEqual(g.triggers,[keep]); assert.equal(g.scriptLockCalls,0);
});

test('Previewは全文・かぎ・送る日・今日の判定・期限・照合・状態別件数・不明人数を出し、POSTも保存もしない',()=>{
  const {g,ctx}=setup({rows:[row(),row({3:'架空 次子',5:''})]});
  seed(g,ctx,{[key()]:{status:'retry'}}); const before=JSON.stringify(g.scriptProps), users=JSON.stringify(g.userProps);
  const log=ctx.KMR_monthlyPreview();
  assert.match(log,/単位：2027-01\|300\|1\/1/); assert.match(log,/単位：2027-01\|100\|1\/1/);
  assert.match(log,/2027-01-04, 2027-01-05, 2027-01-06, 2027-01-07, 2027-01-08/);
  assert.match(log,/今日の判定：.*"send":true/); assert.match(log,/期限：2027-01-08/); assert.match(log,/認めた顔ぶれとの照合：true/);
  assert.match(log,/"retry":1/); assert.match(log,/担当営業・担当SMが分からない方：1人/); assert.match(log,/見本参加者300/);
  assert.equal(log.split('このメッセージは、AIが送っています。').length-1,2);
  assert.equal(g.sent.length,0); assert.equal(g.propWrites.length,0); assert.equal(JSON.stringify(g.scriptProps),before); assert.equal(JSON.stringify(g.userProps),users); assert.equal(g.userLockCalls,0);
  const other=ctx.KMR_monthlyPreview('2027-02'); assert.match(other,/月：2027-02/); assert.match(other,/期限：2027-02-12/);
});

test('Previewは未承認・参加者取得失敗・表や記録の不備があってもPOSTも保存もしない',()=>{
  for (const opts of [{noApproval:true},{http:()=>({code:500,body:'元の例外'})},{renameHeader:['担当営業','別の欄']},{scriptProps:{KMR_MONTHLY_SENT_HEAD:'壊れたJSON'}}]) {
    const {g,ctx}=setup(opts); const before=JSON.stringify(g.scriptProps); ctx.KMR_monthlyPreview();
    assert.equal(g.sent.length,0); assert.equal(g.propWrites.length,0); assert.equal(JSON.stringify(g.scriptProps),before);
  }
});

test('13か月より前の月を消し、13か月前とそれより新しい記録を残す',()=>{
  const {g,ctx}=setup();
  ctx.KMR_APP.monthlySaveState({'2025-11':{[key('300','1/1','2025-11')]:{status:'unknown'}},'2025-12':{},'2026-01':{}});
  ctx.KMR_monthlyRun(); assert.deepEqual(Object.keys(state(ctx)).sort(),['2025-12','2026-01','2027-01']);
  assert.equal(tasks(g).length,1);
});

test('8000バイト以内に分けた記録を読め、不要な分割片を消しても既存の記録には触れない',()=>{
  const {g,ctx}=setup({scriptProps:{KMR_NOTIFIED_0:'{}',KMR_NOTIFIED_COUNT:'1'}}), saved={};
  for(let m=1;m<=14;m++) {
    const month=m<=12 ? '2026-'+String(m).padStart(2,'0') : '2027-'+String(m-12).padStart(2,'0'); saved[month]={};
    for(let i=0;i<20;i++) saved[month][key(String(100+i),'1/1',month)]={status:'sent',taskIds:[String(100000+i)],attemptDay:month+'-04'};
  }
  ctx.KMR_APP.monthlySaveState(saved); assert.deepEqual(state(ctx),saved);
  const head=JSON.parse(g.scriptProps.KMR_MONTHLY_SENT_HEAD); assert.ok(head.count>1);
  for(const [k,v] of Object.entries(g.scriptProps)) if(k.startsWith('KMR_MONTHLY_')) assert.ok(Buffer.byteLength(v,'utf8')<=8000);
  ctx.KMR_APP.monthlySaveState({}); assert.deepEqual(state(ctx),{});
  assert.equal(Object.keys(g.scriptProps).filter(k=>/^KMR_MONTHLY_SENT_[AB]_\d+$/.test(k)).length,1);
  assert.equal(g.scriptProps.KMR_NOTIFIED_0,'{}'); assert.equal(g.scriptProps.KMR_NOTIFIED_COUNT,'1');
});

test('記録が壊れていたら送り直さず上書きしない',()=>{
  for(const props of [{KMR_MONTHLY_SENT_HEAD:'不正'},{KMR_MONTHLY_SENT_HEAD:'{"bank":"A","count":1}'},{KMR_MONTHLY_SENT_A_0:'{}'}]) {
    const {g,ctx}=setup({scriptProps:props}), before=JSON.stringify(g.scriptProps); ctx.KMR_monthlyRun();
    assert.equal(tasks(g).length,0); assert.equal(g.propWrites.length,0); assert.equal(JSON.stringify(g.scriptProps),before); safe(g);
  }
});

test('営業列がないマスタでも既存runとonEditは従来どおり動く',()=>{
  const old=setup({today:'2026-12-01',renameHeader:['担当営業','別の欄'],rows:[row({9:'2026/12/31',28:'未確認'})]});
  old.ctx.KMR_run(); assert.ok(old.g.sent.some(r=>r.url.endsWith('/rooms/372792909/messages'))); assert.equal(old.g.scriptLockCalls,0);
  const edit=setup({renameHeader:['担当営業','別の欄'],rows:[row({9:'2027/3/31'})]});
  edit.ctx.KMR_APP.saveState({snapshot:{sample1:'2026-12-31'},notified:{},pendingResets:{},pendingAsks:{},lastDone:''});
  edit.ctx.KMR_onEdit({range:edit.g.sheets['派遣スタッフマスタ'].getRange(4,10),oldValue:'2026/12/31',value:'2027/3/31'});
  assert.equal(edit.g.writes.length,1); assert.equal(edit.g.writes[0].column,29); assert.equal(edit.g.scriptLockCalls,0);
});

test('1件目の送信後に顔ぶれが変わったら2件目のPOSTをせずplannedで残す',()=>{
  let g;
  const created=setup({rows:[row({4:'見本二郎'})],http:url=>g && g.taskPosts===1 && url.endsWith('/members') ? {code:200,body:'[{"account_id":300},{"account_id":999}]'}:undefined});
  g=created.g; created.ctx.KMR_monthlyRun();
  assert.equal(tasks(g).length,1); assert.deepEqual(statuses(created.ctx),['sent','planned']); safe(g);
});

for (const change of ['対象0人','担当者追加','見出し破損']) {
  test(`全員sentの翌日は組み立て前に終了し、POST・エラー・保存なし：${change}`,()=>{
    const {g,ctx}=setup(); ctx.KMR_monthlyRun(); assert.deepEqual(statuses(ctx),['sent']);
    const master=g.sheets['派遣スタッフマスタ'];
    if (change==='対象0人') master.getRange(4,10).setValue('2027/2/28');
    if (change==='担当者追加') master.getRange(4,5).setValue('見本二郎');
    if (change==='見出し破損') master.getRange(3,5).setValue('架空の見出し');
    const before=JSON.stringify(g.scriptProps);
    let reads=0;
    const getRange=master.getRange;
    master.getRange=(...args)=>{ reads++; return getRange(...args); };
    g.sent.length=0; g.requests.length=0; g.propWrites.length=0; g.today='2027-01-05';
    assert.equal(ctx.KMR_monthlyRun(),'今月の毎月のタスクは済んでいます');
    assert.equal(reads,0); assert.equal(g.requests.length,0); assert.equal(g.sent.length,0); assert.equal(g.propWrites.length,0);
    assert.equal(JSON.stringify(g.scriptProps),before);
  });
}

test('Aがsent・Bがretryの翌日にAの部分数が変わってもAは変えずBだけ送る',()=>{
  const {g,ctx}=setup({rows:[row({4:'見本二郎'})],taskResponses:[{code:200,body:'{"task_ids":[11]}'},{code:429,body:'{}'}]});
  ctx.KMR_monthlyRun(); assert.deepEqual(statuses(ctx),['sent','retry']);
  const savedA=plain(plan(ctx)[key('200')]);
  g.sheets['派遣スタッフマスタ'].getRange(4,5).setValue('');
  g.sent.length=0; g.today='2027-01-05'; ctx.KMR_monthlyRun();
  assert.equal(tasks(g).length,1); assert.equal(tasks(g)[0].payload.to_ids,'300'); assert.equal(errors(g).length,0);
  assert.deepEqual(plan(ctx)[key('200')],savedA); assert.deepEqual(statuses(ctx),['sent','sent']);
});

test('Bがretryの翌日にBの部分数が変わったらunknownにして送らず知らせる',()=>{
  const {g,ctx}=setup({rows:largeRows(2),taskResponses:[{code:429,body:'{}'},{code:429,body:'{}'}]});
  ctx.KMR_monthlyRun(); assert.deepEqual(statuses(ctx),['retry','retry']);
  const master=g.sheets['派遣スタッフマスタ'];
  master.getRange(4,7).setValue('見本工業'); master.getRange(5,7).setValue('見本工業');
  g.sent.length=0; g.today='2027-01-05'; ctx.KMR_monthlyRun();
  assert.equal(tasks(g).length,0); assert.deepEqual(statuses(ctx),['unknown','unknown']);
  assert.ok(errors(g).some(e=>/部分数が変わった担当者：1人/.test(e.body))); safe(g);
});

test('確定済みunknownの担当者は部分数が変わっても数えず、未確定の別担当者だけ送る',()=>{
  const {g,ctx}=setup({rows:[row({4:'見本二郎'})],taskResponses:[{code:500,body:'{}'},{code:429,body:'{}'}]});
  ctx.KMR_monthlyRun(); assert.deepEqual(statuses(ctx),['unknown','retry']);
  const savedA=plain(plan(ctx)[key('200')]);
  g.sheets['派遣スタッフマスタ'].getRange(4,5).setValue('');
  g.sent.length=0; g.today='2027-01-05'; ctx.KMR_monthlyRun();
  assert.equal(tasks(g).length,1); assert.deepEqual(plan(ctx)[key('200')],savedA);
  assert.equal(errors(g).some(e=>/部分数が変わった/.test(e.body)),false); safe(g);
});

test('sendingの担当者は部分数が変わった人数に含め、unknownにして送らない',()=>{
  const {g,ctx}=setup();
  seed(g,ctx,{[key('300','1/2')]:{status:'sending'},[key('300','2/2')]:{status:'sent',taskIds:['11']}});
  ctx.KMR_monthlyRun(); assert.equal(tasks(g).length,0); assert.deepEqual(statuses(ctx),['unknown','sent']);
  assert.ok(errors(g).some(e=>/部分数が変わった担当者：1人/.test(e.body))); safe(g);
});

test('unknownだけの月も翌日はログだけで終わる',()=>{
  const {g,ctx}=setup({taskResponses:[{code:500,body:'{}'}]}); ctx.KMR_monthlyRun();
  assert.deepEqual(statuses(ctx),['unknown']);
  g.sheets['派遣スタッフマスタ'].getRange=()=>{throw new Error('読んではいけません');};
  g.sent.length=0; g.requests.length=0; g.propWrites.length=0; g.today='2027-01-05';
  assert.equal(ctx.KMR_monthlyRun(),'今月の毎月のタスクは済んでいます');
  assert.equal(g.sent.length,0); assert.equal(g.requests.length,0); assert.equal(g.propWrites.length,0);
});
