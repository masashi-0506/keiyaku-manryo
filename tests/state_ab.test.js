// A/Bの保存試験。コードと記録はすべて作り物
const {test} = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {loadGs,plain} = require('./helpers');
const {fakeGas} = require('./fake_gas');
const state = (o={}) => ({snapshot:{dummy01:'2026-12-31'},notified:{},pendingResets:{},pendingAsks:{},asked:{},lastDone:'2026-11-30',...o});
const full = ctx => {const s=ctx.KMR_APP.loadState();return {...plain(s),asked:plain(s.asked)};};
const setup = opts => {const g=fakeGas(opts);return {g,ctx:loadGs(g.globals)};};
const sum = text => crypto.createHash('sha256').update(text).digest('hex');
const put = (g,payload) => {
  const text=JSON.stringify(payload);g.scriptProps.KMR_STATE_A_0=text;
  g.scriptProps.KMR_STATE_HEAD=JSON.stringify({bank:'A',count:1,length:text.length,sum:sum(text)});
};
const big = () => state({snapshot:Object.fromEntries(Array.from({length:450},(_,i)=>['架空コード😀'+i,'2026-12-31'])),pendingAsks:Object.fromEntries(Array.from({length:50},(_,i)=>['dummy'+i+'|2027-03-31',true]))});
for (const mode of ['throw','silent','readback']) test(`途中書き込みでも未送信50件を守る C-01：${mode}`,()=>{
  const {g,ctx}=setup();const old=big();ctx.KMR_APP.saveState(old);const head=g.scriptProps.KMR_STATE_HEAD;
  const original=g.globals.PropertiesService.getScriptProperties;
  g.globals.PropertiesService.getScriptProperties=()=>{
    const p=original();return {...p,setProperties(values){
      const keys=Object.keys(values);p.setProperty(keys[0],values[keys[0]]);
      if(mode==='throw')throw new Error('架空の例外');
      if(mode==='readback'){p.setProperties(values);g.scriptProps[keys[0]]='破損';}
    }};
  };
  assert.throws(()=>ctx.KMR_APP.saveState(big()));assert.equal(g.scriptProps.KMR_STATE_HEAD,head);
  assert.deepEqual(full(ctx),old);assert.equal(Object.keys(full(ctx).pendingAsks).length,50);
});
test('確定後の片付け失敗は新しい記録を保ち、次の保存で片付く',()=>{
  let fail=false;
  const {g,ctx}=setup({propertyWrite:(kind)=>{if(fail&&kind==='deleteProperty'){fail=false;throw new Error('停止');}}});
  ctx.KMR_APP.saveState(big());fail=true;const next=state({lastDone:'2026-12-01'});
  assert.throws(()=>ctx.KMR_APP.saveState(next));assert.deepEqual(full(ctx),next);
  ctx.KMR_APP.saveState(next);const h=JSON.parse(g.scriptProps.KMR_STATE_HEAD);
  assert.deepEqual(Object.keys(g.scriptProps).filter(k=>/^KMR_STATE_[AB]_\d+$/.test(k)),['KMR_STATE_'+h.bank+'_0']);
});
test('旧形式とHEADなしの途中断片から移り、正確な名前だけを片付ける',()=>{
  const scriptProps={KMR_SNAPSHOT_COUNT:'1',KMR_SNAPSHOT_0:'{"dummy01":"2026-12-31"}',KMR_LAST_DONE:'2026-11-30',KMR_STATE_A_0:'途中',KMR_STATE_B_99:'途中'};
  const keep={KMR_SENDING:'印',KMR_MONTHLY_SENT_HEAD:'毎月',KMR_MONTHLY_SENT_A_0:'毎月',KMR_STATE_A_note:'残す',KMR_STATE_HEAD_EXTRA:'残す',KMR_SNAPSHOT_note:'残す',KMR_NOTIFIED_COUNT_EXTRA:'残す',KMR_APPROVED_MEMBERS:'残す',TRM_AI_TOKEN:'dummy'}; // scan-secrets: sample
  // 旧読み手は種類の接頭辞に厳しいため、紛らわしい名前は旧記録を読んだ後に足す
  const {g,ctx}=setup({scriptProps});const s=ctx.KMR_APP.loadState();const users={...g.userProps};
  Object.assign(g.scriptProps,keep);ctx.KMR_APP.saveState(s);assert.deepEqual(full(ctx),state());
  for(const [k,v] of Object.entries(keep))assert.equal(g.scriptProps[k],v);
  assert.deepEqual(g.userProps,users);
  for(const k of Object.keys(scriptProps))if(!/^KMR_STATE_[AB]_0$/.test(k))assert.equal(g.scriptProps[k],undefined);
});
test('450人・日本語と絵文字のコードをASCII断片にして指紋とともに読み戻す',()=>{
  const {g,ctx}=setup();const s=big();ctx.KMR_APP.saveState(s);assert.deepEqual(full(ctx),s);
  const h=JSON.parse(g.scriptProps.KMR_STATE_HEAD);assert.ok(h.count>=2);
  const parts=Array.from({length:h.count},(_,i)=>g.scriptProps['KMR_STATE_'+h.bank+'_'+i]);
  parts.forEach((p,i)=>{assert.doesNotMatch(p,/[^\x00-\x7f]/);assert.equal(p.length,i===parts.length-1?h.length-8000*i:8000);});
  assert.equal(sum(parts.join('')),h.sum);assert.equal(Object.keys(ctx.KMR_APP.loadState()).includes('asked'),false);
});
for(const [label,mutate] of [
  ['不正JSON',g=>g.scriptProps.KMR_STATE_HEAD='{'],['空',g=>g.scriptProps.KMR_STATE_HEAD=''],
  ['組',g=>{const h=JSON.parse(g.scriptProps.KMR_STATE_HEAD);h.bank='C';g.scriptProps.KMR_STATE_HEAD=JSON.stringify(h);}],
  ...[0,1001,1.5,'1'].map(count=>['数'+count,g=>{const h=JSON.parse(g.scriptProps.KMR_STATE_HEAD);h.count=count;g.scriptProps.KMR_STATE_HEAD=JSON.stringify(h);}]),
  ['字数',g=>{const h=JSON.parse(g.scriptProps.KMR_STATE_HEAD);h.length++;g.scriptProps.KMR_STATE_HEAD=JSON.stringify(h);}],
  ['余計な欄',g=>{const h=JSON.parse(g.scriptProps.KMR_STATE_HEAD);h.extra=true;g.scriptProps.KMR_STATE_HEAD=JSON.stringify(h);}],
  ['指紋',g=>{const h=JSON.parse(g.scriptProps.KMR_STATE_HEAD);h.sum='0'.repeat(64);g.scriptProps.KMR_STATE_HEAD=JSON.stringify(h);}],
  ['欠落',g=>delete g.scriptProps.KMR_STATE_A_0],['断片の破損',g=>g.scriptProps.KMR_STATE_A_0='壊れた'],
]) test(`HEADがあれば旧形式へ逃げず止まる：${label}`,()=>{
  const {g,ctx}=setup({scriptProps:{KMR_SNAPSHOT_COUNT:'1',KMR_SNAPSHOT_0:'{}'}});ctx.KMR_APP.saveState(state());
  g.scriptProps.KMR_SNAPSHOT_COUNT='1';g.scriptProps.KMR_SNAPSHOT_0='{}';mutate(g);
  const before={...g.scriptProps};assert.throws(()=>ctx.KMR_APP.loadState());ctx.KMR_run();
  assert.deepEqual(g.scriptProps,before);assert.equal(g.sent.filter(x=>x.url.includes('/372792909/')).length,0);assert.equal(g.sent.length,1);
});
for(const [label,payload] of [
  ['schema',{...state(),schema:2}],['種類不足',{schema:1,snapshot:{}}],['中身',{...state(),schema:1,pendingAsks:{bad:true}}],['日付',{...state(),schema:1,lastDone:'2026-02-30'}],['余計な欄',{...state(),schema:1,extra:1}],
]) test(`指紋が正しくても内容が壊れていれば止まる：${label}`,()=>{
  const {g,ctx}=setup();put(g,payload);assert.throws(()=>ctx.KMR_APP.loadState());
});
test('JSON自体が壊れた場合も止まり、元の例外を外へ出さない',()=>{
  const {g,ctx}=setup();const text='架空の例外';g.scriptProps.KMR_STATE_A_0=text;
  g.scriptProps.KMR_STATE_HEAD=JSON.stringify({bank:'A',count:1,length:text.length,sum:sum(text)});
  assert.throws(()=>ctx.KMR_APP.loadState(),e=>!e.message.includes(text));
  const raw='{"schema":';g.scriptProps.KMR_STATE_A_0=raw;g.scriptProps.KMR_STATE_HEAD=JSON.stringify({bank:'A',count:1,length:raw.length,sum:sum(raw)});
  assert.throws(()=>ctx.KMR_APP.loadState(),/記録が読めません/);
});
for(const s of [state({snapshot:{bad:'bad'}}),state({notified:{'dummy|2026-12-31':29}}),state({asked:null}),state({lastDone:'bad'}),state({snapshot:{['x'.repeat(8000001)]:'2026-12-31'}})])test('不正な保存入力は何も書かずに止まる',()=>{
  const {g,ctx}=setup();assert.throws(()=>ctx.KMR_APP.saveState(s));assert.deepEqual(g.propWrites,[]);
});
test('空の新形式でも開始済みと判定する C-14',()=>{
  const {g,ctx}=setup();g.sheets['派遣スタッフマスタ'].getRange(4,10).setValue('2026/12/05');ctx.KMR_APP.saveState(state({snapshot:{},lastDone:''}));g.propWrites.length=0;const before={...g.scriptProps};
  assert.throws(()=>ctx.KMR_start(),/再開は KMR_resume を使ってください/);assert.deepEqual(g.scriptProps,before);assert.deepEqual(g.propWrites,[]);assert.deepEqual(g.triggerOps,[]);
  assert.deepEqual(plain(ctx.KMR_APP.loadState().notified),{});
});
test('HEADの切り替え失敗では前の確定した記録を読む',()=>{
  let fail=false;const {g,ctx}=setup({propertyWrite:(kind,v)=>{if(fail&&kind==='setProperty'&&v.KMR_STATE_HEAD)throw new Error('停止');}});
  const before=big();ctx.KMR_APP.saveState(before);const head=g.scriptProps.KMR_STATE_HEAD;fail=true;
  assert.throws(()=>ctx.KMR_APP.saveState(state()));assert.equal(g.scriptProps.KMR_STATE_HEAD,head);assert.deepEqual(full(ctx),before);
});
for(const mode of ['throw','silent'])test(`旧形式から最初の保存が途中で止まっても旧記録を読む：${mode}`,()=>{
  const {g,ctx}=setup({scriptProps:{KMR_SNAPSHOT_COUNT:'1',KMR_SNAPSHOT_0:'{"dummy01":"2026-12-31"}',KMR_LAST_DONE:'2026-11-30'}});
  const before=full(ctx),get=g.globals.PropertiesService.getScriptProperties;
  g.globals.PropertiesService.getScriptProperties=()=>{const p=get();return {...p,setProperties(v){const k=Object.keys(v)[0];p.setProperty(k,v[k]);if(mode==='throw')throw new Error('停止');}};};
  assert.throws(()=>ctx.KMR_APP.saveState(big()));assert.equal(g.scriptProps.KMR_STATE_HEAD,undefined);assert.deepEqual(full(ctx),before);
});
test('全5種類の旧COUNTと番号を片付け、似た名前は残す',()=>{
  const {g,ctx}=setup();const keep={};
  for(const prefix of ['SNAPSHOT','NOTIFIED','PENDING_RESETS','PENDING_ASKS','ASKED']){
    g.scriptProps['KMR_'+prefix+'_COUNT']='1';g.scriptProps['KMR_'+prefix+'_0']='{}';g.scriptProps['KMR_'+prefix+'_20']='{}';
    keep['KMR_'+prefix+'_COUNT_suffix']='残す';keep['KMR_'+prefix+'_20_suffix']='残す';
  }
  Object.assign(g.scriptProps,keep);ctx.KMR_APP.saveState(state());
  assert.ok(!Object.keys(g.scriptProps).some(k=>/^KMR_(SNAPSHOT|NOTIFIED|PENDING_RESETS|PENDING_ASKS|ASKED)_(\d+|COUNT)$/.test(k)));
  for(const [k,v] of Object.entries(keep))assert.equal(g.scriptProps[k],v);
});
test('偽のSHA-256も本物と同じ符号付きバイト配列で返す',()=>{
  const {g}=setup();const u=g.globals.Utilities,bytes=u.computeDigest(u.DigestAlgorithm.SHA_256,'dummy',u.Charset.UTF_8);
  assert.equal(bytes.length,32);assert.ok(bytes.some(b=>b<0));assert.ok(bytes.every(b=>Number.isInteger(b)&&b>=-128&&b<=127));
  assert.equal(Buffer.from(bytes.map(b=>(b+256)%256)).toString('hex'),sum('dummy'));
});
