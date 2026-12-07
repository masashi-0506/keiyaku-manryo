// すべて架空の行と偽の Google・Chatwork だけで、設計書4と討論の停止手順を試す
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadGs } = require('./helpers');
const { fakeGas, HEAD } = require('./fake_gas');
const OLD='2026-12-31', END='2027-03-31', KEY='demo01|'+END;
const row=(o={})=>{
  const r=Array(HEAD.length).fill('');
  Object.entries({0:'稼働中',2:'demo01',3:'架空あおい',5:'架空担当',6:'架空工業',9:END,28:'未確認',...o}).forEach(([k,v])=>r[k]=v);
  return r;
};
const people=[['担当者','役割','Chatwork_ID','ルームID','有効'],['架空担当','部長','100','372792909',true],['架空担当二','担当者','200','372792909',true]];
function setup(opts={},state={}) {
  const g=fakeGas({today:'2026-12-01',rows:[row()],people,...opts}), ctx=loadGs(g.globals);
  ctx.KMR_APP.saveState({snapshot:{demo01:OLD},notified:{},pendingResets:{},pendingAsks:{},lastDone:'',...state});
  g.propWrites.length=0;g.events.length=0;
  return {g,ctx,sh:g.sheets['派遣スタッフマスタ']};
}
const put=(g,entries={[KEY]:{old:OLD,at:1}},checkedAt=0)=>g.scriptProps.KMR_EDITING=JSON.stringify({checkedAt,entries});
const mark=g=>JSON.parse(g.scriptProps.KMR_EDITING);
const normal=g=>g.sent.filter(x=>x.url.includes('/372792909/messages'));
const errors=g=>g.sent.filter(x=>x.url.includes('/450349792/messages'));
const resets=g=>normal(g).filter(x=>x.body.includes('「未確認」に戻しました'));
const next=(g,ctx)=>{g.today='2026-12-02';ctx.KMR_run();};
const edit=(ctx,sh)=>ctx.KMR_onEdit({range:sh.getRange(4,10),oldValue:OLD,value:END});
const safe=g=>{
  assert.doesNotMatch(errors(g).map(x=>x.body).join('')+g.logs.join(''),/架空|元の例外/);
  assert.doesNotMatch(JSON.stringify(g.scriptProps),/架空|元の例外/);
};

for(const phase of ['例外','打ち切りのまね']) test(`1：ACのあと保存前に${phase}で止まっても翌朝1通`,()=>{
  let fail=false;
  const {g,ctx,sh}=setup({rows:[row({28:'更新する'})],propertyWrite:(kind)=>{if(fail && kind==='setProperties')throw new Error('架空 元の例外');}});
  if(phase==='例外'){fail=true;edit(ctx,sh);fail=false;}
  else {put(g); sh.getRange(4,29).setValue('未確認'); /* ACだけが書かれ、保存まで到達しなかった永続状態 */}
  assert.equal(sh.getRange(4,29).getValue(),'未確認');
  assert.equal(ctx.KMR_APP.loadState().snapshot.demo01,OLD);
  assert.ok(mark(g).entries[KEY]);
  next(g,ctx);assert.equal(resets(g).length,1);assert.ok(errors(g).some(x=>x.body.includes('1 件拾い直しました')));
  assert.equal(ctx.KMR_APP.loadState().snapshot.demo01,END);assert.deepEqual(mark(g).entries,{});safe(g);
});

test('2：AC前の停止は拾い直さず、既存の聞き直しを1通送る',()=>{
  const {g,ctx,sh}=setup({rows:[row({28:'更新する'})]});
  const get=sh.getRange;sh.getRange=(...a)=>({...get(...a),setValue(){throw new Error('元の例外');}});
  edit(ctx,sh);assert.ok(mark(g).entries[KEY]);assert.equal(g.writes.length,0);
  next(g,ctx);assert.equal(resets(g).length,0);assert.equal(normal(g).length,1);
  assert.match(normal(g)[0].body,/今の契約についての答え/);assert.deepEqual(mark(g).entries,{});safe(g);
});

for(const failure of ['結果不明','送ったあとの保存失敗','複数通の途中停止','送りの印の消去失敗']) test(`3・C-10：拾い直し後の${failure}でも同じ戻しましたは1通`,()=>{
  let active=false, failed=false,posts=0;
  const rows=failure==='複数通の途中停止'?[row({3:'架空'.repeat(6000)}),row({2:'demo02',3:'架空'.repeat(6000),5:'架空担当二'})]:[row()];
  const {g,ctx}=setup({rows,http:(url,method)=>{
    if(method==='post' && url.includes('/372792909/')){
      posts++;
      if(failure==='結果不明')return {code:500,body:'元の例外'};
      if(failure==='複数通の途中停止' && posts===2)return {code:429,body:'{}'};
    }
  },propertyWrite:(kind,v,store,g)=>{
    if(!active || failed || !normal(g).length)return;
    if((failure==='送ったあとの保存失敗' && kind==='setProperties') ||
       (failure==='送りの印の消去失敗' && kind==='deleteProperty' && 'KMR_SENDING'in v)){
      failed=true;throw new Error('元の例外');
    }
  }});
  put(g,failure==='複数通の途中停止'?{[KEY]:{old:OLD,at:1},['demo02|'+END]:{old:OLD,at:1}}:undefined);
  if(rows.length===2){const s=ctx.KMR_APP.loadState();s.snapshot.demo02=OLD;ctx.KMR_APP.saveState(s);}
  active=true;ctx.KMR_run();
  assert.equal(ctx.KMR_APP.loadState().snapshot.demo01,END);
  if(rows.length===2){assert.equal(posts,2);assert.equal(ctx.KMR_APP.loadState().pendingResets['demo02|'+END],true);}
  next(g,ctx);g.today='2026-12-03';ctx.KMR_run();
  assert.equal(resets(g).filter(x=>x.body.includes('・demo01 ')).length,1);
  if(rows.length===2)assert.equal(resets(g).filter(x=>x.body.includes('・demo02 ')).length,2); // 429の試行と翌朝の成功
  assert.equal(g.scriptProps.KMR_SENDING,undefined);safe(g);
});

test('3・7：編集時の印の消去失敗を翌朝捨て、往復とまとめ編集でも再追加しない',()=>{
  let edits=0;
  const {g,ctx,sh}=setup({rows:[row({28:'更新する'})],propertyWrite:(kind,v)=>{if(kind==='setProperty' && v.KMR_EDITING && ++edits===2)throw new Error('元の例外');}});
  edit(ctx,sh);assert.ok(mark(g).entries[KEY]);assert.equal(ctx.KMR_APP.loadState().snapshot.demo01,END);
  ctx.KMR_run();assert.equal(resets(g).length,1);assert.deepEqual(mark(g).entries,{});
  sh.getRange(4,10).setValue(OLD);g.today='2026-12-02';ctx.KMR_run();
  sh.getRange(4,10).setValue(END);ctx.KMR_onEdit({range:sh.getRange(4,10,2,1),oldValue:OLD,value:END});
  g.today='2026-12-03';ctx.KMR_run();assert.equal(resets(g).length,1);safe(g);
});

test('4：印のあと更に変わった今の満了日で拾い直し、組み立て前に控えと未送信を保存',()=>{
  const {g,ctx}=setup({rows:[row({9:'2027-06-30'})]});put(g);ctx.KMR_run();
  assert.match(resets(g)[0].body,/2027\/6\/30満了/);
  const saves=g.events.filter(e=>e.type==='save' && e.props.KMR_STATE_HEAD);
  const first=saves.find(e=>e.props.KMR_STATE_HEAD!==saves[0].props.KMR_STATE_HEAD);
  const saved=loadGs(fakeGas({scriptProps:first.props}).globals).KMR_APP.loadState();
  assert.equal(saved.snapshot.demo01,'2027-06-30');assert.equal(saved.pendingResets['demo01|2027-06-30'],true);
  assert.equal(g.propWrites.filter(k=>k.includes('KMR_STATE_HEAD')).length,2);safe(g);
});

for(const blank of [false,true]) test(`5：重なりはコード入りの引き継ぎだけ（氏名空欄=${blank}）`,()=>{
  const {g,ctx}=setup({rows:[row(),row({3:blank?'':'架空いぶき'})]});put(g);ctx.KMR_run();
  assert.equal(resets(g).length,0);assert.equal(errors(g).length,1);
  assert.match(errors(g)[0].body,/スタッフコード demo01 .*2つ以上/);assert.match(errors(g)[0].body,/送れていないかもしれません/);
  assert.deepEqual(mark(g).entries,{});safe(g);
});

test('5・C-18：引き継ぎ失敗の翌朝、重なり解消・控え復旧後も拾い直さず引き継ぎだけ再送',()=>{
  let fail=true;
  const {g,ctx,sh}=setup({rows:[row(),row(),row({2:'demo03',9:OLD})],http:(url,method)=>fail && method==='post' && url.includes('/450349792/')?{code:500,body:'元の例外'}:undefined});
  put(g);ctx.KMR_run();assert.equal(normal(g).length,1);assert.deepEqual(mark(g).entries[KEY],{old:OLD,at:1,handoff:true,reason:'duplicate'});
  assert.ok(mark(g).checkedAt>1);assert.equal(ctx.KMR_APP.loadState().snapshot.demo01,undefined);
  sh.getRange(5,1).setValue('退職済');const s=ctx.KMR_APP.loadState();s.snapshot.demo01=OLD;ctx.KMR_APP.saveState(s);
  fail=false;next(g,ctx);assert.equal(resets(g).length,0);assert.equal(errors(g).length,2);assert.deepEqual(mark(g).entries,{});safe(g);
});

for(const raw of ['{','null','{}','[]',JSON.stringify({checkedAt:0,entries:{[KEY]:{old:OLD,at:'1'}}}),JSON.stringify({checkedAt:0,entries:{[KEY]:{old:OLD,at:1,name:'架空'}}})]) test(`6：読めない印は引き継ぎ、ふだんの送りを続け空に戻す：${raw}`,()=>{
  const {g,ctx}=setup({rows:[row({2:'demo02',9:OLD})]});g.scriptProps.KMR_EDITING=raw;ctx.KMR_run();
  assert.equal(normal(g).length,1);assert.equal(errors(g).length,1);assert.match(errors(g)[0].body,/印が読めない/);
  assert.deepEqual(mark(g).entries,{});safe(g);
});

test('6：読めない印の引き継ぎ失敗は原文を残し翌朝再送、ふだんの送りは続ける',()=>{
  let fail=true;
  const {g,ctx}=setup({rows:[row({2:'demo02',9:OLD})],http:(url,method)=>fail && method==='post' && url.includes('/450349792/')?{code:500,body:'元の例外'}:undefined});
  g.scriptProps.KMR_EDITING='{';ctx.KMR_run();assert.equal(normal(g).length,1);assert.equal(g.scriptProps.KMR_EDITING,'{');
  fail=false;next(g,ctx);assert.equal(errors(g).length,2);assert.deepEqual(mark(g).entries,{});safe(g);
});

for(const failure of ['読めない','書けない']) test(`6：編集の印が${failure}ならAC前で止め、翌朝は既存の聞き直し`,()=>{
  let fail=true;
  const {g,ctx,sh}=setup({rows:[row({28:'更新する'})],propertyWrite:(kind,v)=>{if(failure==='書けない' && fail && kind==='setProperty' && v.KMR_EDITING)throw new Error('元の例外');}});
  if(failure==='読めない')g.scriptProps.KMR_EDITING='{';
  edit(ctx,sh);assert.equal(sh.getRange(4,29).getValue(),'更新する');assert.equal(g.writes.length,0);
  assert.equal(ctx.KMR_APP.loadState().snapshot.demo01,OLD);assert.equal(errors(g).length,1);
  fail=false;next(g,ctx);assert.equal(resets(g).length,0);assert.match(normal(g)[0].body,/今の契約についての答え/);safe(g);
});

test('7：checkedAtより古い印は4条件を満たしていても捨てる（C-16）',()=>{
  const {g,ctx}=setup();put(g,undefined,2);ctx.KMR_run();assert.equal(resets(g).length,0);assert.deepEqual(mark(g).entries,{});safe(g);
});

for(const recover of [true,false]) test(`8・C-17：毎朝の印の書込失敗では通常POST前で止まり翌朝再開（拾い直し=${recover}）`,()=>{
  let fail=true;
  const {g,ctx}=setup({propertyWrite:(kind,v)=>{if(fail && kind==='setProperty' && v.KMR_EDITING)throw new Error('元の例外');}},recover?{}:{snapshot:{demo01:END},pendingResets:{[KEY]:true}});
  put(g);ctx.KMR_run();assert.equal(normal(g).length,0);assert.ok(mark(g).entries[KEY]);assert.equal(errors(g).length,1);
  assert.match(errors(g)[0].body,/編集の印.*しまえません/);fail=false;next(g,ctx);assert.equal(resets(g).length,1);
  assert.deepEqual(mark(g).entries,{});safe(g);
});

test('8：印の書込失敗の停止を挟んだ往復とまとめ編集でも再送しない',()=>{
  let fail=false;
  const {g,ctx,sh}=setup({propertyWrite:(kind,v)=>{if(fail && kind==='setProperty' && v.KMR_EDITING)throw new Error('元の例外');}});
  // 編集の保存は済み、消去だけ失敗して残った状態
  const s=ctx.KMR_APP.loadState();s.snapshot.demo01=END;s.pendingResets[KEY]=true;ctx.KMR_APP.saveState(s);put(g);
  fail=true;ctx.KMR_run();assert.equal(resets(g).length,0);
  fail=false;next(g,ctx);assert.equal(resets(g).length,1);
  sh.getRange(4,10).setValue(OLD);g.today='2026-12-03';ctx.KMR_run();
  sh.getRange(4,10).setValue(END);ctx.KMR_onEdit({range:sh.getRange(4,10,2,1)});
  g.today='2026-12-04';ctx.KMR_run();assert.equal(resets(g).length,1);safe(g);
});

test('9：前の朝より後（同時刻も含む）の印は翌朝拾い直す',()=>{
  for(const delta of [0,1]){
    const {g,ctx}=setup();const t=g.globals.Date.now();put(g,{[KEY]:{old:OLD,at:t+delta}},t);next(g,ctx);
    assert.equal(resets(g).length,1);safe(g);
  }
});

for(const raw of [undefined,JSON.stringify({checkedAt:123,entries:{}})]) test(`10：空の印は書かず通常の保存1回だけ：${raw}`,()=>{
  const {g,ctx}=setup();if(raw!==undefined)g.scriptProps.KMR_EDITING=raw;ctx.KMR_run();
  assert.equal(g.scriptProps.KMR_EDITING,raw);assert.equal(g.propWrites.filter(k=>k.includes('KMR_EDITING')).length,0);
  assert.equal(g.propWrites.filter(k=>k.includes('KMR_STATE_HEAD')).length,1);safe(g);
});

test('10：ACを戻さない編集では読めない印にも触らない',()=>{
  const {g,ctx,sh}=setup();g.scriptProps.KMR_EDITING='{';edit(ctx,sh);
  assert.equal(g.scriptProps.KMR_EDITING,'{');assert.equal(errors(g).length,0);assert.equal(g.writes.length,0);
  assert.equal(g.propWrites.filter(k=>k.includes('KMR_STATE_HEAD')).length,1);
});

test('11：previewは印の件数だけで印のコード・日付を出さず、読み取りだけ',()=>{
  const {g,ctx}=setup();put(g,{'hidden01|2028-01-31':{old:OLD,at:1},'hidden02|2028-02-29':{old:OLD,at:2,handoff:true,reason:'duplicate'}});
  const before={...g.scriptProps};const output=ctx.KMR_preview();
  assert.match(output,/編集の印：ふつうの件 1 件、引き継ぎ待ち 1 件/);assert.doesNotMatch(output,/hidden|2028/);
  assert.deepEqual(g.scriptProps,before);assert.deepEqual(g.propWrites,[]);assert.equal(g.sent.length,0);
  g.scriptProps.KMR_EDITING='{';assert.match(ctx.KMR_preview(),/編集の印：読めない/);assert.deepEqual(g.propWrites,[]);
});

for(const raw of ['{',JSON.stringify({checkedAt:0,entries:{[KEY]:{old:OLD,at:1}}}),JSON.stringify({checkedAt:2,entries:{[KEY]:{old:OLD,at:1,handoff:true,reason:'duplicate'}}})]) test(`11：戻す準備は同じ札内で書出し前に止まる：${raw}`,()=>{
  const {g,ctx}=setup();g.scriptProps.KMR_EDITING=raw;const before={...g.scriptProps};
  assert.throws(()=>ctx.KMR_rollbackPrepare(),/^Error: 途中で止まった編集の印があります。次の毎朝の知らせのあとで準備してください$/);
  assert.deepEqual(g.scriptProps,before);assert.deepEqual(g.propWrites,[]);assert.deepEqual(g.locks,[['取得',30000],['返却']]);
});

test('拾い直しの知らせが失敗しても毎朝の送りは続く',()=>{
  const {g,ctx}=setup({http:(url,method)=>method==='post' && url.includes('/450349792/')?{code:500,body:'元の例外'}:undefined});
  put(g);ctx.KMR_run();assert.equal(resets(g).length,1);assert.deepEqual(mark(g).entries,{});safe(g);
});

test('拾い直しの保存失敗は印を残して送信前で止め、翌朝に拾い直す',()=>{
  let fail=false;
  const {g,ctx}=setup({propertyWrite:kind=>{if(fail && kind==='setProperties')throw new Error('元の例外');}});put(g);
  fail=true;ctx.KMR_run();assert.equal(normal(g).length,0);assert.ok(mark(g).entries[KEY]);assert.equal(ctx.KMR_APP.loadState().snapshot.demo01,OLD);
  fail=false;next(g,ctx);assert.equal(resets(g).length,1);safe(g);
});

for(const condition of ['控え違い','元の日付','答え済み','稼働なし']) test(`拾い直しの4条件：${condition}なら拾い直さず印を捨てる`,()=>{
  const {g,ctx}=setup({rows:[row(condition==='元の日付'?{9:OLD}:condition==='答え済み'?{28:'更新する'}:condition==='稼働なし'?{0:'退職済'}:{})]},condition==='控え違い'?{snapshot:{demo01:'2026-11-30'}}:{});
  put(g);ctx.KMR_run();assert.equal(resets(g).length,0);assert.deepEqual(mark(g).entries,{});safe(g);
});


test('空の印がある通常の送信日も、印を書かず保存は従来の1回',()=>{
  const {g,ctx}=setup({rows:[row({9:OLD})]});put(g,{},123);ctx.KMR_run();
  assert.equal(normal(g).length,1);assert.deepEqual(mark(g),{checkedAt:123,entries:{}});
  assert.equal(g.propWrites.filter(k=>k.includes('KMR_EDITING')).length,0);
  assert.equal(g.propWrites.filter(k=>k.includes('KMR_STATE_HEAD')).length,1);safe(g);
});

test('saveStateの片付けは編集の印を消さず、空の印なら戻す準備も進める',()=>{
  const {g,ctx}=setup();put(g);const raw=g.scriptProps.KMR_EDITING;
  ctx.KMR_APP.saveState(ctx.KMR_APP.loadState());assert.equal(g.scriptProps.KMR_EDITING,raw);
  put(g,{},123);assert.match(ctx.KMR_rollbackPrepare(),/一致しました/);
  assert.deepEqual(mark(g),{checkedAt:123,entries:{}});
});

test('編集は札の中でACより先に印を書き、保存後は自分の1件だけ消す',()=>{
  const {g,ctx,sh}=setup({rows:[row({28:'更新する'})]});
  const other={'demo02|2027-04-30':{old:OLD,at:2,handoff:true,reason:'duplicate'}};
  put(g,other,123);g.propWrites.length=0;
  const get=sh.getRange;sh.getRange=(...a)=>{
    const r=get(...a);return {...r,setValue(value){
      assert.ok(mark(g).entries[KEY]);assert.equal(mark(g).checkedAt,123);
      assert.deepEqual(g.locks,[['取得',30000]]);r.setValue(value);
    }};
  };
  edit(ctx,sh);assert.deepEqual(mark(g),{checkedAt:123,entries:other});
  assert.equal(ctx.KMR_APP.loadState().pendingResets[KEY],true);
  assert.deepEqual(g.propWrites.filter(k=>k.includes('KMR_EDITING') || k.includes('KMR_STATE_HEAD')),[['KMR_EDITING'],['KMR_STATE_HEAD'],['KMR_EDITING']]);
  assert.deepEqual(g.writes,[{sheet:'派遣スタッフマスタ',row:4,column:29,value:'未確認'}]);safe(g);
});
