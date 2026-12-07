const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadGs, plain } = require('./helpers');
const { fakeGas, HEAD } = require('./fake_gas');
const row = (o={}) => {
  const r=Array(HEAD.length).fill('');
  Object.entries({0:'稼働中',2:'sample1',3:'架空 花子',5:'見本一郎',6:'見本工業',9:'2026/12/31',28:'未確認',...o}).forEach(([k,v])=>r[k]=v);
  return r;
};
const setup = (opts={}) => { const g=fakeGas({rows:[row()],...opts}); return {g,ctx:loadGs(g.globals)}; };
const seed = (g,ctx,overrides={}) => {
  ctx.KMR_APP.saveState({snapshot:{},notified:{},pendingResets:{},pendingAsks:{},lastDone:'',...overrides});
  g.propWrites.length=0; g.events.length=0;
};
const normal = g => g.sent.filter(r=>r.url.endsWith('/rooms/372792909/messages'));
const errors = g => g.sent.filter(r=>r.url.endsWith('/rooms/450349792/messages'));
const key = 'sample1|2026-12-31';
const entry = (kind='targets',k=key) => ({kind,key:k,...(kind==='targets'?{milestone:30}:{})});
const marker = (items=[entry()],status='sending') => ({status,day:'2026-12-01',items});
const putMarker = (g,items,status) => {g.scriptProps.KMR_SENDING=JSON.stringify(marker(items,status));};
const read = ctx => ctx.KMR_APP.loadState();
const safe = g => {
  assert.doesNotMatch(errors(g).map(e=>e.body).join('')+g.logs.join(''),/架空|見本|元の例外/);
  assert.doesNotMatch(JSON.stringify(g.scriptProps),/架空|見本|元の例外/);
};
const next = (g,ctx) => {g.today='2026-12-02';ctx.KMR_run();};
const splitRows = () => [row({2:'sample2',5:'見本二郎',6:'見本'.repeat(6000)}),row({6:'見本'.repeat(6000)})];

for (const kind of ['targets','resets','asks']) {
  test(`送信後の保存失敗でも次回に同じ文を送らない：${kind}`,()=>{
    let fail=true;
    const k=kind==='targets'?key:'sample1|2027-03-31';
    const {g,ctx}=setup({rows:[row(kind==='targets'?{}:{9:'2027/3/31',28:'更新する'})],propertyWrite:(method,values,store)=>{
      if (fail && store==='script' && method==='setProperties') {fail=false;throw new Error('元の例外 架空 花子 見本工業');}
    }});
    // 保存失敗を送信後だけに起こす
    fail=false;
    seed(g,ctx,{snapshot:{sample1:'2026-12-31'},...(kind==='resets'?{pendingResets:{[k]:true}}:{})});
    fail=true;ctx.KMR_run();
    assert.equal(normal(g).length,1);assert.equal(JSON.parse(g.scriptProps.KMR_SENDING).status,'sending');
    next(g,ctx);assert.equal(normal(g).length,1);assert.equal(g.scriptProps.KMR_SENDING,undefined);
    assert.ok(errors(g).some(e=>/送り直しません.*件/.test(e.body)));safe(g);
  });
}

test('通常記録の途中書き込み後もsendingが残り、次回に送り直さない',()=>{
  let failed=false;
  const {g,ctx}=setup({propertyWrite:(method,values,store,g)=>{
    if (!failed && store==='script' && method==='setProperties' && normal(g).length) {
      const k=Object.keys(values)[0]; g.scriptProps[k]=values[k];
      failed=true;throw new Error('元の例外');
    }
  }});
  seed(g,ctx);ctx.KMR_run();assert.equal(failed,true);assert.equal(JSON.parse(g.scriptProps.KMR_SENDING).status,'sending');
  next(g,ctx);assert.equal(normal(g).length,1);assert.equal(read(ctx).notified[key],30);safe(g);
});

for (const code of [429,500]) {
  test(`分けた2通目の${code}で1通目を送り直さず、残りを正しく扱う`,()=>{
    let posts=0;
    const {g,ctx}=setup({rows:splitRows(),http:(url,method)=>method==='post' && url.includes('/372792909/') && ++posts===2?{code,body:'元の例外 架空'}:undefined});
    seed(g,ctx,{snapshot:{old:'2026-11-30'}});ctx.KMR_run();
    assert.equal(normal(g).length,2);assert.equal(read(ctx).notified['sample2|2026-12-31'],30);
    assert.equal(read(ctx).notified[key],code===500?30:undefined);
    assert.deepEqual(plain(read(ctx).snapshot),{old:'2026-11-30'});assert.equal(read(ctx).lastDone,'');
    assert.equal(g.scriptProps.KMR_SENDING,undefined);
    if (code===500) assert.match(errors(g)[0].body,/送り直しません.*1件/);
    next(g,ctx);assert.equal(normal(g).length,code===429?3:2);
    if (code===429) {assert.match(normal(g)[2].body,/・sample1 /);assert.doesNotMatch(normal(g)[2].body,/・sample2 /);}
    assert.equal(read(ctx).lastDone,'2026-12-02');
    const requests=g.requests.filter(r=>r.url.includes('/372792909/'));
    requests.forEach((r,i)=>{if(r.method==='post') assert.ok(requests[i-1].url.endsWith('/members'));});safe(g);
  });
}

test('送る前のKMR_SENDINGを保存できなければPOSTしない',()=>{
  const {g,ctx}=setup({propertyWrite:(method,values)=>{if(method==='setProperty' && values.KMR_SENDING)throw new Error('元の例外');}});
  ctx.KMR_run();assert.equal(normal(g).length,0);assert.equal(errors(g).length,1);assert.deepEqual(g.propWrites,[]);safe(g);
});

for (const status of ['sending','applied']) {
  test(`残った${status}は今日が済みでも通常記録→applied→警告→消去の順に片付ける`,()=>{
    const phases=[];let g;
    const env=setup({http:(url,method)=>{if(method==='post' && url.includes('/450349792/'))phases.push({phase:'warning',props:{...g.scriptProps}});},propertyWrite:(method,values,store)=>{if(store==='script')phases.push({phase:method,values});}});
    ({g}=env);const ctx=env.ctx;
    seed(g,ctx,{notified:status==='applied'?{[key]:30}:{},lastDone:'2026-12-01'});
    putMarker(g,[entry()],status);phases.length=0;ctx.KMR_run();
    assert.equal(normal(g).length,0);assert.equal(errors(g).length,1);assert.equal(read(ctx).notified[key],30);
    assert.equal(g.scriptProps.KMR_SENDING,undefined);
    assert.deepEqual(phases.filter(p=>p.phase==='warning' || Object.keys(p.values).some(k=>k==='KMR_SENDING' || k==='KMR_STATE_HEAD')).map(p=>p.phase==='warning'?'warning':(p.values.KMR_STATE_HEAD?'HEAD':p.phase)),status==='sending'?['HEAD','setProperty','warning','deleteProperty']:['warning','deleteProperty']);
    const warning=phases.find(p=>p.phase==='warning');assert.equal(JSON.parse(warning.props.KMR_SENDING).status,'applied');
    assert.equal(loadGs(fakeGas({scriptProps:warning.props}).globals).KMR_APP.loadState().notified[key],30);safe(g);
  });
  test(`残った${status}の警告失敗はappliedを残し、次回は警告だけで反映を繰り返さない`,()=>{
    let warningFail=true;
    const {g,ctx}=setup({http:(url,method)=>method==='post' && url.includes('/450349792/') && warningFail?{code:500,body:'元の例外'}:undefined});
    seed(g,ctx,{snapshot:{sample1:'2026-12-31'},notified:status==='applied'?{[key]:30}:{},lastDone:'2026-12-01'});
    putMarker(g,[entry('resets')],status);assert.throws(()=>ctx.KMR_run(),e=>!/元の例外/.test(e.message));
    assert.equal(normal(g).length,0);assert.equal(errors(g).length,1);assert.equal(JSON.parse(g.scriptProps.KMR_SENDING).status,'applied');
    // appliedの同じ印のresetは、後からできた分を消さない
    seed(g,ctx,{snapshot:{sample1:'2026-12-31'},notified:{[key]:14},pendingResets:{[key]:true},lastDone:'2026-12-01'});
    g.propWrites.length=0;warningFail=false;ctx.KMR_run();
    assert.deepEqual(g.propWrites,[['KMR_SENDING']]);assert.equal(read(ctx).notified[key],14);
    assert.equal(read(ctx).pendingResets[key],true);assert.equal(g.scriptProps.KMR_SENDING,undefined);safe(g);
  });
}

for (const phase of ['反映の保存','appliedの保存','印の消去']) {
  test(`片付けの${phase}が失敗しても印を失わず再送しない`,()=>{
    let active=false,failed=false;
    const {g,ctx}=setup({propertyWrite:(method,values)=>{
      if(!active || failed)return;
      if ((phase==='反映の保存' && method==='setProperties') || (phase==='appliedの保存' && method==='setProperty' && values.KMR_SENDING) || (phase==='印の消去' && method==='deleteProperty')) {
        failed=true;throw new Error('元の例外');
      }
    }});
    seed(g,ctx,{lastDone:'2026-12-01'});putMarker(g);active=true;ctx.KMR_run();
    assert.equal(failed,true);assert.ok(g.scriptProps.KMR_SENDING);assert.equal(normal(g).length,0);
    ctx.KMR_run();assert.equal(normal(g).length,0);assert.equal(g.scriptProps.KMR_SENDING,undefined);safe(g);
  });
}

for (const raw of ['不正JSON','null','{}',JSON.stringify(marker([entry()],'sent')),JSON.stringify({...marker(),day:'2026-02-30'}),JSON.stringify(marker([{kind:'asks',key:'不正'}])),JSON.stringify(marker([])),JSON.stringify(marker([{...entry(),name:'架空'}]))]) {
  test(`壊れた送りの印では送らず保存しない：${raw}`,()=>{
    const {g,ctx}=setup({scriptProps:{KMR_SENDING:raw}}),before=JSON.stringify(g.scriptProps);
    ctx.KMR_run();assert.equal(normal(g).length,0);assert.equal(errors(g).length,1);
    assert.equal(JSON.stringify(g.scriptProps),before);assert.deepEqual(g.propWrites,[]);
    assert.doesNotMatch(errors(g)[0].body,/不正JSON|架空/);
  });
}

test('編集処理は送りの印とaskedをそのまま残す',()=>{
  const {g,ctx}=setup({rows:[row({9:'2027/3/31',28:'更新する'})]});
  seed(g,ctx,{snapshot:{sample1:'2026-12-31'},asked:{'sample1|2027-03-31':true}});putMarker(g,[entry('asks','sample1|2027-03-31')]);
  const before=g.scriptProps.KMR_SENDING;
  ctx.KMR_onEdit({range:g.sheets['派遣スタッフマスタ'].getRange(4,10),oldValue:'2026/12/31',value:'2027/3/31'});
  assert.equal(g.scriptProps.KMR_SENDING,before);assert.equal(read(ctx).asked['sample1|2027-03-31'],true);
  assert.equal(g.writes.length,1);assert.equal(g.writes[0].column,29);
});

test('unknownの聞き直しはaskedで除き、未送信の新しい聞き直しを保存せず、全部済んだ日にaskedを空にする',()=>{
  let posts=0;
  const {g,ctx}=setup({rows:splitRows().map(r=>{r[9]='2027/3/31';r[28]='更新する';r[2]+='x'.repeat(4000);return r;}),http:(url,method)=>method==='post' && url.includes('/372792909/') && ++posts===1?{code:500,body:'元の例外'}:undefined});
  const rows=g.sheets['派遣スタッフマスタ'].getRange(4,1,2,HEAD.length).getValues();
  const first=rows[0][2],second=rows[1][2];
  seed(g,ctx,{snapshot:{[first]:'2026-12-31',[second]:'2026-12-31'},pendingAsks:{[first+'|2027-03-31']:true}});
  ctx.KMR_run();assert.equal(normal(g).length,1);assert.equal(read(ctx).asked[first+'|2027-03-31'],true);
  assert.deepEqual(plain(read(ctx).pendingAsks),{});assert.deepEqual(plain(read(ctx).snapshot),{[first]:'2026-12-31',[second]:'2026-12-31'});
  // pendingAsksにも同じ印が残っていた場合を確かめる
  const s=read(ctx);s.pendingAsks[first+'|2027-03-31']=true;ctx.KMR_APP.saveState(s);
  next(g,ctx);assert.equal(normal(g).length,2);assert.doesNotMatch(normal(g)[1].body,/・sample2/);assert.match(normal(g)[1].body,/・sample1/);
  assert.deepEqual(plain(read(ctx).asked),{});assert.equal(read(ctx).lastDone,'2026-12-02');safe(g);
});

for (const [label,dates] of [['A→B',['2026-12-31','2027-03-31']],['B→C',['2026-12-31','2027-03-31','2027-06-30']],['A→B→A',['2026-12-31','2027-03-31','2026-12-31']]]) {
  test(`sending後の編集${label}と片付けの後も、次の編集で確認欄を戻す`,()=>{
    const {g,ctx}=setup();seed(g,ctx,{snapshot:{sample1:dates[0]},lastDone:'2026-12-01'});
    putMarker(g,[entry('asks','sample1|2027-03-31')]);const sh=g.sheets['派遣スタッフマスタ'];
    const edit=(oldValue,value)=>{
      sh.getRange(4,10).setValue(value);sh.getRange(4,29).setValue('更新する');g.writes.length=0;
      ctx.KMR_onEdit({range:sh.getRange(4,10),oldValue,value});
      assert.equal(sh.getRange(4,29).getValue(),'未確認');
      assert.deepEqual(g.writes,[{sheet:'派遣スタッフマスタ',row:4,column:29,value:'未確認'}]);
    };
    for(let i=1;i<dates.length;i++)edit(dates[i-1],dates[i]);
    const before=read(ctx).snapshot.sample1;ctx.KMR_run();
    assert.equal(read(ctx).snapshot.sample1,before);assert.equal(normal(g).length,0);
    edit(dates.at(-1),'2027-09-30');assert.equal(read(ctx).snapshot.sample1,'2027-09-30');
  });
}

for (const code of ['duplicate','']) {
  test(`同じ印が2つの文に入ったら全POSTを止める：${code||'空コード'}`,()=>{
    const {g,ctx}=setup({rows:splitRows().map(r=>{r[2]=code;return r;})});ctx.KMR_run();
    assert.equal(normal(g).length,0);assert.equal(errors(g).length,1);assert.match(errors(g)[0].body,/同じ印.*1件/);
    assert.deepEqual(g.propWrites,[]);safe(g);
  });
}

test('印JSONが8000バイトを超える日は分け、全員を一度だけ送り各印は上限内',()=>{
  const markers=[];
  const {g,ctx}=setup({rows:Array.from({length:450},(_,i)=>row({2:'sample'+i})),propertyWrite:(method,values)=>{
    if(method==='setProperty' && values.KMR_SENDING)markers.push(values.KMR_SENDING);
  }});ctx.KMR_run();assert.ok(normal(g).length>1);assert.equal(errors(g).length,0);
  assert.equal(markers.length,normal(g).length);
  for(const m of markers)assert.ok(Buffer.byteLength(m,'utf8')<=8000);
  const keys=markers.flatMap(m=>JSON.parse(m).items.map(t=>t.key));assert.equal(keys.length,450);assert.equal(new Set(keys).size,450);
  assert.equal(Object.keys(read(ctx).notified).length,450);safe(g);
});

test('1件だけで印JSONが8000バイトを超えたら全POSTを止め件数だけ知らせる',()=>{
  const {g,ctx}=setup({rows:[row({2:'x'.repeat(8000)})]});ctx.KMR_run();
  assert.equal(normal(g).length,0);assert.equal(errors(g).length,1);assert.match(errors(g)[0].body,/1件/);
  assert.doesNotMatch(errors(g)[0].body,/xxxx/);assert.deepEqual(g.propWrites,[]);safe(g);
});

const people = () => [['名前','役割','番号','','有効'],['見本部長','部長','100','',true],['見本一郎','SM','300','',true]];
for (const [label,change] of [
  ['同名・番号なし',p=>p.push(['見 本一郎','SM','','',true])],
  ['髙と高の同名',p=>p.push(['髙架空','SM','200','',true],['高 架空','SM','400','',true])],
  ['部長2人',p=>p.push(['見本第二部長','部長','','',true])],
  ...['2x00','0200','0','-200','2.00','２００','2 00','200\n300'].map(id=>['番号'+JSON.stringify(id),p=>p[2][2]=id]),
  ['無効行の不正番号',p=>{p[2][2]='2x00';p[2][4]=false;}],
]) {
  test(`担当者が一つに決まらない日は送らず、previewも理由だけ：${label}`,()=>{
    const p=people();change(p);const {g,ctx}=setup({people:p});ctx.KMR_run();
    assert.equal(normal(g).length,0);assert.equal(errors(g).length,1);
    assert.equal(errors(g)[0].body,'【契約満了の知らせ】うまく動きませんでした：週次_担当者の表で、担当者が1つに決まりません（同じ名前・部長の数・番号の形）');
    const log=ctx.KMR_preview();assert.match(log,/担当者が1つに決まりません/);assert.doesNotMatch(log,/【契約満了の確認のお願い】|架空 花子/);
    assert.deepEqual(g.propWrites,[]);
  });
}

test('番号が空の有効な人は従来どおり部長へ、部長0人でも既知の担当だけなら送れる',()=>{
  const p=people();p[2][2]='';const one=setup({people:p});one.ctx.KMR_run();assert.match(normal(one.g)[0].body,/\[To:100\]/);
  const two=setup({people:[p[0],['見本一郎','SM','300','',true]]});two.ctx.KMR_run();assert.equal(normal(two.g).length,1);
  const three=setup({people:[p[0],['見本別人','SM','300','',true]]});three.ctx.KMR_run();assert.equal(normal(three.g).length,0);assert.match(errors(three.g)[0].body,/担当者が1つに決まりません/);
});

test('1.1.0の記録をそのまま読み、通常日はsaveStateが1回で文面も同じ',()=>{
  const {g,ctx}=setup({scriptProps:{KMR_SNAPSHOT_COUNT:'1',KMR_SNAPSHOT_0:'{"sample1":"2026-12-31"}',KMR_NOTIFIED_COUNT:'1',KMR_NOTIFIED_0:'{}',KMR_PENDING_RESETS_COUNT:'1',KMR_PENDING_RESETS_0:'{}',KMR_PENDING_ASKS_COUNT:'1',KMR_PENDING_ASKS_0:'{}',KMR_LAST_DONE:'2026-11-30'}});
  assert.deepEqual(plain(read(ctx).asked),{});const preview=ctx.KMR_preview().split('----- 文面 1 -----\n')[1];
  ctx.KMR_run();assert.equal(normal(g).length,1);assert.equal(normal(g)[0].body,preview);
  assert.equal(g.propWrites.filter(keys=>keys.includes('KMR_STATE_HEAD')).length,1);
  assert.deepEqual(g.propWrites.filter(keys=>keys.includes('KMR_SENDING') || keys.includes('KMR_STATE_HEAD')).map(keys=>keys.includes('KMR_STATE_HEAD')?'saveState':keys[0]),['KMR_SENDING','saveState','KMR_SENDING']);
  assert.equal(read(ctx).lastDone,'2026-12-01');assert.equal(ctx.KMR_VERSION,'1.3.2');
});

test('開始済みのstartは止まりaskedも控えも残す',()=>{
  const {g,ctx}=setup();seed(g,ctx,{snapshot:{sample1:'2026-11-30'},asked:{[key]:true}});const before={...g.scriptProps};assert.throws(()=>ctx.KMR_start(),/再開は KMR_resume を使ってください/);assert.deepEqual(plain(read(ctx).asked),{[key]:true});
  assert.deepEqual(g.scriptProps,before);assert.deepEqual(g.propWrites,[]);assert.deepEqual(g.triggerOps,[]);assert.deepEqual(plain(read(ctx).snapshot),{sample1:'2026-11-30'});
  assert.ok(g.scriptProps.KMR_STATE_HEAD); assert.equal(g.scriptProps.KMR_ASKED_0,undefined);
});

for (const status of ['sending','applied']) {
  test(`previewは${status}の分を種別と印で除き、印とaskedは書き換えない`,()=>{
    const {g,ctx}=setup({rows:[row({28:'先方と相談中'})]});
    seed(g,ctx,{snapshot:{sample1:'2026-11-30'},pendingResets:{[key]:true},pendingAsks:{[key]:true},asked:{[key]:true}});
    putMarker(g,[entry(),entry('asks')],status);const before=JSON.stringify(g.scriptProps);ctx.KMR_preview();
    assert.equal(JSON.stringify(g.scriptProps),before);assert.deepEqual(g.propWrites,[]);assert.equal(g.sent.length,0);
    const log=g.logs.join('\n');assert.match(log,/前の回の送れたか分からない知らせ 2 件（送り直しません）/);
    assert.doesNotMatch(log,/あと30日|今の契約についての答え/);assert.match(log,/「未確認」に戻しました/);
  });
}

for (const [label,result] of [
  ['数字message_id',{code:201,body:'{"message_id":123}'}],
  ['429',{code:429,body:'元の例外'}],['400',{code:400,body:'元の例外'}],['500',{code:500,body:'元の例外'}],
  ['壊れたJSON',{code:200,body:'元の例外'}],['番号なし',{code:200,body:'{}'}],['不正番号',{code:200,body:'{"message_id":"12x"}'}],
  ['通信例外',null],
]) {
  test(`毎朝のPOST結果を区別する：${label}`,()=>{
    const {g,ctx}=setup({http:(url,method)=>{if(method==='post' && url.includes('/372792909/')){if(result===null)throw new Error('元の例外');return result;}}});
    ctx.KMR_run();assert.equal(normal(g).length,1);assert.equal(read(ctx).notified[key],label==='429'?undefined:30);
    assert.equal(read(ctx).lastDone,label==='数字message_id'?'2026-12-01':'');assert.equal(g.scriptProps.KMR_SENDING,undefined);
    if (!['429','数字message_id'].includes(label)) assert.match(errors(g)[0].body,/送り直しません.*1件/);safe(g);
  });
}

test('unknownをその実行中に反映し、警告失敗後はappliedから警告だけを送る',()=>{
  let fail=true;
  const {g,ctx}=setup({http:(url,method)=>{
    if(method!=='post')return;
    if(url.includes('/372792909/'))return {code:500,body:'元の例外'};
    if(fail && url.includes('/450349792/'))return {code:500,body:'元の例外'};
  }});
  assert.throws(()=>ctx.KMR_run(),e=>/送り直しません/.test(e.message) && !/元の例外/.test(e.message));
  assert.equal(read(ctx).notified[key],30);assert.equal(JSON.parse(g.scriptProps.KMR_SENDING).status,'applied');
  assert.equal(errors(g).length,1);assert.equal(normal(g).length,1);assert.equal(read(ctx).lastDone,'');
  fail=false;next(g,ctx);assert.equal(normal(g).length,1);assert.equal(errors(g).length,2);assert.equal(g.scriptProps.KMR_SENDING,undefined);safe(g);
});

test('unknownのapplied保存失敗後も通常記録が先に残り、次回は送り直さない',()=>{
  let failed=false;
  const {g,ctx}=setup({http:(url,method)=>method==='post' && url.includes('/372792909/')?{code:500,body:'元の例外'}:undefined,propertyWrite:(method,values)=>{
    if(!failed && method==='setProperty' && values.KMR_SENDING && JSON.parse(values.KMR_SENDING).status==='applied') {failed=true;throw new Error('元の例外');}
  }});
  ctx.KMR_run();assert.equal(failed,true);assert.equal(read(ctx).notified[key],30);assert.equal(JSON.parse(g.scriptProps.KMR_SENDING).status,'sending');
  next(g,ctx);assert.equal(normal(g).length,1);assert.equal(g.scriptProps.KMR_SENDING,undefined);safe(g);
});

test('最後の通常記録の後に印の消去が失敗しても、同日の再実行で片付けるだけ',()=>{
  let failed=false;
  const {g,ctx}=setup({propertyWrite:(method,values)=>{if(!failed && method==='deleteProperty' && 'KMR_SENDING' in values){failed=true;throw new Error('元の例外');}}});
  ctx.KMR_run();assert.equal(read(ctx).lastDone,'2026-12-01');assert.ok(g.scriptProps.KMR_SENDING);
  ctx.KMR_run();assert.equal(normal(g).length,1);assert.equal(g.scriptProps.KMR_SENDING,undefined);safe(g);
});

for (const code of ['same','']) {
  test(`印の大きさで分けた結果の同じ印もPOST前に拒否する：${code||'空コード'}`,()=>{
    const {g,ctx}=setup({rows:Array.from({length:200},(_,i)=>row({2:i===0||i===199?code:'sample'+i}))});
    ctx.KMR_run();assert.equal(normal(g).length,0);assert.match(errors(g)[0].body,/同じ印.*1件/);assert.deepEqual(g.propWrites,[]);safe(g);
  });
}

test('1通に収まる重複コードと空コードは従来どおり送る',()=>{
  for(const code of ['same','']) {
    const {g,ctx}=setup({rows:[row({2:code}),row({2:code,3:'架空 次子'})]});ctx.KMR_run();
    assert.equal(normal(g).length,1);assert.equal(errors(g).length,0);assert.equal(read(ctx).notified[code+'|2026-12-31'],30);
  }
});

test('askedも8000バイト以下の組に分割し、読み戻しと古い部分の消去ができる',()=>{
  const {g,ctx}=setup(),asked=Object.fromEntries(Array.from({length:600},(_,i)=>['sample'+i+'|2027-03-31',true]));
  seed(g,ctx,{asked});assert.deepEqual(plain(read(ctx).asked),asked);assert.ok(Object.keys(g.scriptProps).some(k=>/^KMR_STATE_[AB]_1$/.test(k)));
  for(const [k,v] of Object.entries(g.scriptProps)) if(/^KMR_STATE_[AB]_\d+$/.test(k)) assert.ok(Buffer.byteLength(v,'utf8')<=8000);
  seed(g,ctx);assert.ok(!Object.keys(g.scriptProps).some(k=>/^KMR_STATE_[AB]_1$/.test(k)));assert.deepEqual(plain(read(ctx).asked),{});
});

test('previewはresetsの印だけを除き、同じ印の区切りと聞き直しを残す',()=>{
  const {g,ctx}=setup({rows:[row({28:'先方と相談中'})]});seed(g,ctx,{snapshot:{sample1:'2026-11-30'},pendingResets:{[key]:true}});
  putMarker(g,[entry('resets')]);const before=JSON.stringify(g.scriptProps),log=ctx.KMR_preview();
  assert.match(log,/あと30日/);assert.match(log,/今の契約についての答え/);assert.doesNotMatch(log,/「未確認」に戻しました/);
  assert.equal(JSON.stringify(g.scriptProps),before);assert.deepEqual(g.propWrites,[]);assert.equal(g.sent.length,0);
});
