const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadGs, plain } = require('./helpers');
const { fakeGas, HEAD } = require('./fake_gas');
const C = loadGs().KMR_CORE;
const URL = 'https://example.invalid/sample-sheet';
const rec = (o = {}) => Object.assign({ row: 4, status: '稼働中', code: 'a00000', name: '見本 太郎', sm: '見本一郎', company: '○○工業', endYmd: '2026-12-31', planned: '', ac: '未確認' }, o);
const people = () => C.parsePeople([
  ['担当者', '役割', 'Chatwork_ID', 'ルームID', '有効'],
  ['見本部長', '部長', '1000000', '', true],
  ['見本一郎', '担当者', '1000001\n', '', 'TRUE'],
  ['高見本二郎', '担当者', '1000002', '', true],
  ['見本無効', '担当者', '1000003', '', false],
  ['見本番号なし', '担当者', '', '', true],
]);
const item = (o = {}, daysLeft = 30) => ({ record: rec(o), milestone: C.milestoneOf(daysLeft), daysLeft });

test('parseDate は形のちがう同じ日を同じに読む', () => {
  for (const v of [new Date('2026-12-31T00:00:00+09:00'), 46387, '46387', '2026/12/31', '2026-12-31']) assert.equal(C.parseDate(v), '2026-12-31');
  for (const v of ['', '未定', 5, null, undefined, true, {}, new Date(NaN), NaN, Infinity, 19999, 80001, '2026-02-30', '2026/13/1', '2026-1/1', '12/31/2026']) assert.equal(C.parseDate(v), '');
  assert.equal(C.parseDate('2028/2/29'), '2028-02-29');
  assert.equal(C.parseDate('2026/2/29'), '');
  assert.equal(C.parseDate(46387.75), '2026-12-31');
  assert.equal(C.parseDate(' 46387 '), '2026-12-31');
  assert.ok(C.parseDate(20000)); assert.ok(C.parseDate(80000));
});
test('parseDate と daysBetween は日本時間の暦の日で数える', () => {
  assert.equal(C.parseDate(new Date('2026-12-30T15:00:00Z')), '2026-12-31');
  assert.equal(C.parseDate(new Date('2026-12-30T14:59:59Z')), '2026-12-30');
  assert.equal(C.daysBetween('2026-12-31', '2027-01-01'), 1);
  assert.equal(C.daysBetween('2028-02-28', '2028-03-01'), 2);
  assert.equal(C.daysBetween('2026-12-31', '2026-12-30'), -1);
  assert.ok(Number.isNaN(C.daysBetween('未定', '2026-12-31')));
});
test('findColumns は列がずれても読める・無い/重複なら止める', () => {
  const cols = C.findColumns(HEAD);
  assert.deepEqual(plain(cols), { status: 0, code: 2, name: 3, sm: 5, company: 6, end: 9, planned: 12, ac: 28 });
  assert.equal(C.findColumns(['追加', ...HEAD]).ac, 29);
  assert.equal(C.findColumns(HEAD.map(h => h === '担当SM' ? ' 担当\nSM　' : h)).sm, 5);
  for (const h of ['自動\nステータス', 'スタッフコード', 'スタッフ氏名', '担当SM', '派遣先名', '契約満了日', '退職予定日', '契約更新の確認']) {
    assert.throws(() => C.findColumns(HEAD.filter(x => x !== h)), /見出し/);
    assert.throws(() => C.findColumns([...HEAD, h]), /見出し/);
  }
});
test('toRecords は前後の空白を除き、氏名の空の行を飛ばす', () => {
  const g = fakeGas();
  const sh = g.globals.SpreadsheetApp.getActive().getSheetByName('派遣スタッフマスタ');
  const values = sh.getRange(4, 1, 3, HEAD.length).getValues();
  values[0][0] = ' 稼働中　'; values[0][3] = ' 見本 太郎　'; values[0][28] = ' 更新する　';
  values[1][3] = '　'; values[2][9] = '未定'; values[2][12] = ' 退職予定　';
  const displays = values.map(row => row.map(v => v instanceof Date ? '表示は使わない' : String(v)));
  const r = C.toRecords(values, displays, C.findColumns(HEAD), 4);
  assert.equal(r.length, 2); assert.equal(r[0].row, 4); assert.equal(r[1].row, 6);
  assert.equal(r[0].status, '稼働中'); assert.equal(r[0].name, '見本 太郎'); assert.equal(r[0].ac, '更新する');
  assert.equal(r[0].endYmd, '2026-12-31'); assert.equal(r[1].endYmd, ''); assert.equal(r[1].planned, '退職予定');
  assert.equal(C.selectMilestones(r, '2026-12-01', {}).length, 0);
});
test('milestoneOf の境目', () => {
  for (const [v, want] of [[46,0],[45,45],[31,45],[30,30],[15,30],[14,14],[0,14],[-1,0],[NaN,0],[Infinity,0]]) assert.equal(C.milestoneOf(v), want);
});
test('selectMilestones は2つ飛ばしでも1回だけ・済みは出さない', () => {
  assert.deepEqual(plain(C.selectMilestones([rec()], '2026-12-21', {}).map(x => [x.milestone,x.daysLeft])), [[14,10]]);
  assert.equal(C.selectMilestones([rec()], '2026-12-21', { 'a00000|2026-12-31': 14 }).length, 0);
  assert.equal(C.selectMilestones([rec()], '2026-12-11', { 'a00000|2026-12-31': 45 })[0].milestone, 30);
  assert.equal(C.selectMilestones([rec()], '2026-12-01', { 'a00000|2026-12-31': 14 }).length, 0);
  assert.equal(C.selectMilestones([rec({endYmd:'2027-01-01'})], '2026-12-21', { 'a00000|2026-12-31':14 }).length, 1);
});
test('止まる答えと相談中', () => {
  for (const ac of ['更新する','更新しない（終了）',' 更新する　']) assert.equal(C.selectMilestones([rec({ac})], '2026-12-01', {}).length, 0);
  for (const ac of ['先方と相談中','本人と相談中','未確認','']) assert.equal(C.selectMilestones([rec({ac})], '2026-12-01', {}).length, 1);
});
test('対象の人', () => {
  for (const o of [{status:'終了'}, {planned:'未定'}, {endYmd:''}, {endYmd:'未定'}, {endYmd:'2026-11-30'}, {endYmd:'2027-01-16'}]) assert.equal(C.selectMilestones([rec(o)], '2026-12-01', {}).length, 0);
  assert.equal(C.selectMilestones([rec({status:' 稼働中　',planned:'　'})], '2026-12-01', {}).length, 1);
});
test('baselineNotified の7日の決まり', () => {
  assert.deepEqual(plain(C.baselineNotified([rec()], '2026-12-03')), {});
  assert.equal(C.baselineNotified([rec()], '2026-12-10')['a00000|2026-12-31'], 30);
  assert.deepEqual(plain(C.baselineNotified([rec()], '2026-12-08')), {});
  assert.equal(C.baselineNotified([rec()], '2026-12-09')['a00000|2026-12-31'], 30);
  assert.equal(C.selectMilestones([rec()], '2026-12-17', C.baselineNotified([rec()], '2026-12-10'))[0].milestone, 14);
  assert.deepEqual(plain(C.baselineNotified([rec({endYmd:''})], '2026-12-03')), {});
});
test('selectAsks', () => {
  const snapshot = { a00000:'2026-12-31' };
  for (const ac of ['更新する','更新しない（終了）','先方と相談中','本人と相談中']) {
    const selected = C.selectAsks([rec({endYmd:'2027-03-31',ac})], snapshot);
    assert.equal(selected.length,1); assert.equal(selected[0].oldYmd, '2026-12-31');
  }
  for (const o of [{ac:'未確認'},{ac:''},{status:'終了'},{code:''},{code:'a99999'},{endYmd:''},{endYmd:'2026-12-31'}]) assert.equal(C.selectAsks([rec(Object.assign({endYmd:'2027-03-31',ac:'更新する'},o))],snapshot).length,0);
  assert.equal(C.selectAsks([rec({endYmd:'2027-03-31',ac:'更新する'}),rec()],snapshot).length,0);
  assert.equal(C.selectAsks([rec({ac:'更新する'})],{a00000:'未定'}).length,0);
});
test('duplicateCodes と空のコードは別に数える', () => {
  const records = [rec(),rec(),rec({code:''}),rec({code:'　'}),rec({status:'終了'}),rec({code:'b'})];
  assert.deepEqual(plain(C.duplicateCodes(records)), ['a00000']);
  assert.equal(C.countEmptyCodes(records),2);
});
test('groupBySm と文面', () => {
  const groups = C.groupBySm([item({},30),item({code:'a00001',name:'見本 花子',ac:'先方と相談中',endYmd:'2026-12-15'},14),item({sm:' 髙見本 二郎　'},10)],people());
  assert.deepEqual(plain(groups.map(g=>[g.person.name,g.items.map(x=>x.daysLeft)])),[['見本一郎',[14,30]],['高見本二郎',[10]]]);
  const resets = [{record:rec({code:'a00003',name:'見本 三郎',endYmd:'2027-03-31'}),person:people()[1]}];
  const asks = [{record:rec({code:'a00004',name:'見本 四郎',endYmd:'2027-01-31',ac:'更新する'}),person:people()[2]}];
  const msg = C.buildMessage(groups,resets,asks,URL);
  assert.match(msg,/^\[To:1000001\]見本一郎さん\n\[To:1000002\]高見本二郎さん\n/);
  assert.match(msg,/■ 見本一郎さん（2人）\n・a00001 見本 花子（○○工業／12\/15満了・あと14日）…先方と相談中/);
  assert.match(msg,/※満了日が直されたので、AC列を「未確認」に戻しました\n・a00003 見本 三郎（見本一郎さん／2027\/3\/31満了に変更）/);
  assert.match(msg,/※満了日が変わりました。今の契約についての答えか確かめて、ちがえば選び直してください\n・a00004 見本 四郎（高見本二郎さん／2027\/1\/31満了に変更・今の答え：更新する）/);
  assert.ok(msg.includes('シート：'+URL));
});
test('不明・無効・番号なしは部長へ。部長がいなければ止める', () => {
  const groups = C.groupBySm(['','見本不明','見本無効','見本番号なし'].map(sm=>item({sm})),people());
  assert.equal(groups.length,1); assert.equal(groups[0].unknown,true); assert.equal(groups[0].person.name,'見本部長');
  assert.match(C.buildMessage(groups,[],[],URL),/担当SM：空/);
  assert.throws(()=>C.groupBySm([item({sm:''})],people().filter(p=>p.role!=='部長')),/部長/);
});
test('知らせだけの文面にも [To] があり、同じ人は1回', () => {
  const notice = {record:rec({endYmd:'2027-03-31',ac:'更新する'}),person:people()[1]};
  const msg = C.buildMessage([], [notice], [notice], URL);
  assert.equal(msg.match(/\[To:/g).length,1); assert.ok(msg.includes(URL));
  assert.throws(()=>C.buildMessage([], [{record:rec()}], [], URL),/担当者/);
});
test('splitMessages は担当SMごとに分かれ、どの通にも [To] とシートの URL がある', () => {
  const groups = C.groupBySm([item(),item({sm:'高見本二郎'})],people());
  const one = Math.max(...groups.map(g=>C.buildMessage([g],[],[],URL).length));
  const messages = C.splitMessages(groups,[],[],URL,one);
  assert.equal(messages.length,2);
  for (const m of messages) { assert.ok(m.length<=one); assert.match(m,/\[To:/); assert.ok(m.includes(URL)); }
  assert.deepEqual(plain(C.splitMessages([],[],[],URL,one)),[]);
});
test('splitMessages は1人の担当分が長い場合も、人の行を落とさず分ける', () => {
  const items = Array.from({length:75},(_,i)=>item({code:'a'+i,name:'見本 太郎'+i}));
  const groups = C.groupBySm(items,people());
  const notice = {record:rec({code:'r0',endYmd:'2027-03-31',ac:'更新する'}),person:people()[1]};
  const messages = C.splitMessages(groups,[notice],[notice],URL,600);
  assert.ok(messages.length>1);
  for (const m of messages) { assert.ok(m.length<=600); assert.match(m,/\[To:/); assert.ok(m.includes(URL)); }
  const all = messages.join('\n');
  for(let i=0;i<75;i++) assert.equal(all.split('・a'+i+' ').length-1,1);
  assert.equal(all.split('・r0 ').length-1,2);
  assert.throws(()=>C.splitMessages(groups,[],[],URL,10),/長すぎ/);
});
test('splitMessages は日本語・絵文字でも 65535 バイト以下', () => {
  const groups = C.groupBySm(Array.from({length:80},(_,i)=>item({code:'a'+i,company:'○😀'.repeat(200)})),people());
  const messages = C.splitMessages(groups,[],[],URL);
  assert.ok(messages.length>1);
  messages.forEach(m=>assert.ok(Buffer.byteLength(m,'utf8')<=65535));
});
test('sendDay は土日と会社の休みを除く', () => {
  assert.deepEqual(plain(C.sendDay('2026-12-05','')),{send:false,reason:'土日'});
  assert.deepEqual(plain(C.sendDay('2026-12-06','')),{send:false,reason:'土日'});
  assert.deepEqual(plain(C.sendDay('2026-12-01','2026-12-01, 2026-12-02')),{send:false,reason:'会社の休み'});
  assert.deepEqual(plain(C.sendDay('2026-12-03','')),{send:true,reason:''});
});
test('偽の setValue は書いた1セルを記録する', () => {
  const g = fakeGas(); const sh = g.globals.SpreadsheetApp.getActive().getSheetByName('派遣スタッフマスタ');
  const range = sh.getRange(4,29); range.setValue('未確認');
  assert.deepEqual(g.writes,[{sheet:'派遣スタッフマスタ',row:4,column:29,value:'未確認'}]);
  assert.equal(range.getValue(),'未確認'); assert.equal(range.getRow(),4); assert.equal(range.getColumn(),29);
});

test('buildMessage は設計書7の見本と同じ文面になる', () => {
  const p = C.parsePeople([
    ['担当者', '役割', 'Chatwork_ID', 'ルームID', '有効'],
    ['見本一郎', '担当者', '1000001', '', true],
    ['見本二郎', '担当者', '1000002', '', true],
  ]);
  const groups = C.groupBySm([
    item(),
    item({code:'a00001',name:'見本 花子',company:'△△商事',ac:'先方と相談中'}),
    item({code:'a00002',name:'見本 次子',company:'□□樹脂',sm:'見本二郎',endYmd:'2026-12-15'},14),
  ],p);
  const resets = [{record:rec({code:'a00003',name:'見本 三郎',endYmd:'2027-03-31'}),person:p[0]}];
  const asks = [{record:rec({code:'a00004',name:'見本 四郎',sm:'見本二郎',endYmd:'2027-01-31',ac:'更新する'}),person:p[1]}];
  assert.equal(C.buildMessage(groups,resets,asks,URL),[
    '[To:1000001]見本一郎さん',
    '[To:1000002]見本二郎さん',
    '【契約満了の確認のお願い】',
    '契約満了日が近い方です。AC列「契約更新の確認」で、更新するかどうかを選んでください。',
    '',
    '■ 見本一郎さん（2人）',
    '・a00000 見本 太郎（○○工業／12/31満了・あと30日）…未確認',
    '・a00001 見本 花子（△△商事／12/31満了・あと30日）…先方と相談中',
    '■ 見本二郎さん（1人）',
    '・a00002 見本 次子（□□樹脂／12/15満了・あと14日）…未確認',
    '',
    '※満了日が直されたので、AC列を「未確認」に戻しました',
    '・a00003 見本 三郎（見本一郎さん／2027/3/31満了に変更）',
    '',
    '※満了日が変わりました。今の契約についての答えか確かめて、ちがえば選び直してください',
    '・a00004 見本 四郎（見本二郎さん／2027/1/31満了に変更・今の答え：更新する）',
    '',
    'シート：'+URL,
    '（「更新する」か「更新しない（終了）」を選ぶと、次の区切りから出なくなります）',
  ].join('\n'));
});
test('計算部分は Google の部品なしで動き、渡した記録と配列を変えない', () => {
  const ctx = loadGs();
  assert.equal(ctx.KMR_VERSION,'1.3.2');
  assert.deepEqual(Object.keys(ctx).filter(k=>k!=='console').sort(),['KMR_APP','KMR_CORE','KMR_VERSION','KMR_approveMembers','KMR_monthlyPreview','KMR_monthlyRun','KMR_monthlyStart','KMR_monthlyStop','KMR_onEdit','KMR_preview','KMR_resume','KMR_rollbackPrepare','KMR_run','KMR_start','KMR_stop']);
  const records = [rec({code:'a1',endYmd:'2026-12-31'}),rec({code:'a2',endYmd:'2026-12-15'})];
  const notified = {}, snapshot = {a1:'2026-11-30'}, p = people();
  const before = JSON.stringify({records,notified,snapshot,p});
  const selected = C.selectMilestones(records,'2026-12-01',notified);
  C.baselineNotified(records,'2026-12-10'); C.selectAsks(records,snapshot);
  const itemsBefore = JSON.stringify(selected);
  const groups = C.groupBySm(selected,p);
  const groupsBefore = JSON.stringify(groups);
  C.splitMessages(groups,[],[],URL,400);
  assert.equal(JSON.stringify({records,notified,snapshot,p}),before);
  assert.equal(JSON.stringify(selected),itemsBefore);
  assert.equal(JSON.stringify(groups),groupsBefore);
});

test('selectAsks は稼働中だけでコードを数え、退職済の満了日を使わない', () => {
  const current = rec({ endYmd:'2027-03-31', ac:'更新する' });
  const retired = rec({ status:'退職済', endYmd:'2026-09-30', row:8 });
  const snapshot = { a00000:'2026-12-31' };
  const selected = C.selectAsks([retired,current],snapshot);
  assert.equal(selected.length,1);
  assert.equal(selected[0].record,current);
  assert.equal(selected[0].oldYmd,'2026-12-31');
  assert.equal(C.selectAsks([current,rec({row:9}),retired],snapshot).length,0);
});
