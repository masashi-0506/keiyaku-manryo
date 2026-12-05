const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadGs, plain } = require('./helpers');
const { HEAD } = require('./fake_gas');
const C = loadGs().KMR_CORE;
const URL = 'https://example.invalid/sample-sheet';
const MONTH = '2027-01';
const rec = (o = {}) => Object.assign({ row: 4, status: '稼働中', code: 'sample1', name: '架空　太郎', sales: '見本', sm: '例田', company: '見本工業', endYmd: '2027-01-31', planned: '', ac: '' }, o);
const table = () => [
  ['名前', '役割', '番号', '', '有効'],
  ['見本部長', '部長', '100', '', true],
  ['見本', '営業', '200', '', 'TRUE'],
  ['例田', 'SM', '300', '', true],
  ['高架空', 'SM', '400', '', true],
  ['見本無効', 'SM', '500', '', false],
  ['見本番号なし', 'SM', '', '', true],
];
const people = () => C.monthlyParsePeople(table());
const select = (rows, month = MONTH) => C.monthlySelect(rows, month);
const groups = (rows, month = MONTH) => C.monthlyGroup(select(rows, month).items, people());
const body = (rows) => C.monthlyBuildBody(groups(rows).find(g => g.person.id === '200'), MONTH, URL);

test('毎月用の見出しだけ担当営業を必須にし、旧findColumnsは営業なしでも成功する', () => {
  const oldHead = HEAD.map(h => h === '担当営業' ? '' : h);
  assert.equal(C.findColumns(oldHead).end, 9);
  assert.throws(() => C.monthlyFindColumns(oldHead), /見出し/);
  const head = [' 担当\n営業　', ...oldHead];
  assert.equal(C.monthlyFindColumns(head).sales, 0);
  assert.equal(C.monthlyFindColumns(head).end, 10);
  assert.throws(() => C.monthlyFindColumns([...head, '担当営業']), /見出し/);
  for (const h of ['自動\nステータス','スタッフコード','スタッフ氏名','担当SM','派遣先名','契約満了日','退職予定日','契約更新の確認']) {
    assert.throws(() => C.monthlyFindColumns(head.filter(x => x !== h)), /見出し/);
    assert.throws(() => C.monthlyFindColumns([...head, h]), /見出し/);
  }
});

test('毎月用の行読み取りは営業を残し、空と不正な満了日を区別する', () => {
  const head = HEAD, cols = C.monthlyFindColumns(head);
  const rows = ['', '未定', new Date('2027-01-31T00:00:00+09:00'), 46387, '2027/1/31'].map(end => {
    const row = Array(head.length).fill('');
    for (const [key, value] of Object.entries(rec())) if (cols[key] !== undefined) row[cols[key]] = value;
    row[cols.end] = end;
    row[cols.sales] = ' 見本　';
    return row;
  });
  const displays = rows.map(row => row.map(String));
  const records = C.monthlyToRecords(rows, displays, cols, 4);
  assert.equal(records[0].sales, '見本');
  assert.deepEqual(plain(records.map(r => [r.row, r.endYmd, r.endInvalid])), [
    [4, '', false], [5, '', true], [6, '2027-01-31', false], [7, '2026-12-31', false], [8, '2027-01-31', false],
  ]);
  assert.equal(select(records).invalidEndCount, 1);
  rows[0][cols.name] = '';
  assert.equal(C.monthlyToRecords(rows, displays.map((r, i) => i ? r : r.map((v, j) => j === cols.name ? '' : v)), cols, 4).length, 4);
});

test('毎月の送る日は土日・カンマ区切りHOLIDAYSを除き、旧sendDayを変えない', () => {
  for (const day of ['2026-12-05', '2026-12-06']) assert.equal(C.monthlySendDay(day, '').send, false);
  assert.equal(C.monthlySendDay('2026-12-07', ' 2026-12-07, 2026-12-08 ').send, false);
  assert.equal(C.monthlySendDay('2026-12-09', '').send, true);
  assert.equal(C.sendDay('2027-01-01', '').send, true);
});

for (const year of [2026, 2027, 2028, 2029]) {
  test(`毎年の固定休日を除く：${year}`, () => {
    for (const md of ['01-01', '01-02', '01-03', '05-03', '05-04', '05-05', '11-03']) assert.equal(C.monthlySendDay(`${year}-${md}`, '').send, false);
  });
}

test('2027/1/3は祝日でないので振替なし、1月の最初の送る日は1/4', () => {
  assert.equal(C.monthlySendDay('2027-01-03', '').send, false);
  assert.equal(C.monthlySendDay('2027-01-04', '').send, true);
  assert.deepEqual(plain(C.monthlyWindow('2027-01-04', '').days), ['2027-01-04','2027-01-05','2027-01-06','2027-01-07','2027-01-08']);
  assert.equal(C.monthlyWindow('2027-01-04', '').send, true);
});

test('2026/5/3の振替は祝日の5/4・5/5の後の5/6、5/1の次は5/7', () => {
  for (const day of ['03','04','05','06']) assert.equal(C.monthlySendDay('2026-05-' + day, '').send, false);
  assert.equal(C.monthlySendDay('2026-05-07', '').send, true);
  assert.deepEqual(plain(C.monthlyWindow('2026-05-01', '').days), ['2026-05-01','2026-05-07','2026-05-08','2026-05-11','2026-05-12']);
});

test('2023/1/1の振替は1/2で止まり、正月休みの後へ繰り越さない', () => {
  for (const day of ['01','02','03']) assert.equal(C.monthlySendDay('2023-01-' + day, '').send, false);
  assert.equal(C.monthlySendDay('2023-01-04', '').send, true);
  assert.equal(C.monthlyWindow('2023-01-04', '').first, '2023-01-04');
});

test('2030/11/3の振替は11/4で、11/5は送る日', () => {
  assert.equal(C.monthlySendDay('2030-11-04', '').send, false);
  assert.equal(C.monthlySendDay('2030-11-05', '').send, true);
  assert.deepEqual(plain(C.monthlyWindow('2030-11-01', '').days), ['2030-11-01','2030-11-05','2030-11-06','2030-11-07','2030-11-08']);
});

test('振替を会社休日や土日の後に繰り越さない', () => {
  const holidays = '2030-11-04,2030-11-05,2030-11-06,2030-11-07,2030-11-08';
  assert.equal(C.monthlySendDay('2030-11-04', holidays).send, false);
  assert.equal(C.monthlySendDay('2030-11-09', holidays).send, false);
  assert.equal(C.monthlySendDay('2030-11-10', holidays).send, false);
  assert.equal(C.monthlySendDay('2030-11-11', holidays).send, true);
  assert.equal(C.monthlySendDay('2030-11-12', holidays).send, true);
  assert.equal(C.monthlySendDay('2026-05-07', '2026-05-06').send, true);
});

test('最初の5日は1日が土曜・日曜の月にも正しい', () => {
  assert.deepEqual(plain(C.monthlyWindow('2026-08-01', '').days), ['2026-08-03','2026-08-04','2026-08-05','2026-08-06','2026-08-07']);
  assert.deepEqual(plain(C.monthlyWindow('2026-11-01', '').days), ['2026-11-02','2026-11-04','2026-11-05','2026-11-06','2026-11-09']);
  assert.deepEqual(plain(C.monthlyWindow('2027-01-05', '').days), ['2027-01-04','2027-01-05','2027-01-06','2027-01-07','2027-01-08']);
});

test('期間は最初〜5つ目を含み、期間中の土日・会社休日には送らない', () => {
  const holidays = '2027-01-04,2027-01-05';
  const window = C.monthlyWindow('2027-01-06', holidays);
  assert.equal(window.first, '2027-01-06'); assert.equal(window.last, '2027-01-12');
  for (const [day, inPeriod, send] of [['05',false,false],['06',true,true],['09',true,false],['10',true,false],['12',true,true],['13',false,false]]) {
    const w = C.monthlyWindow('2027-01-' + day, holidays);
    assert.equal(w.inPeriod, inPeriod); assert.equal(w.send, send);
  }
  assert.equal(C.monthlyWindow('2026-11-03', '').inPeriod, true);
  assert.equal(C.monthlyWindow('2026-11-03', '').send, false);
});

test('全日がHOLIDAYSでも次の月に送る日を探しに行かない', () => {
  const holidays = Array.from({length:31}, (_,i) => '2027-01-' + String(i+1).padStart(2,'0')).join(',');
  assert.deepEqual(plain(C.monthlyWindow('2027-01-15', holidays)), {days:[],first:'',last:'',inPeriod:false,send:false});
});

test('第2金曜は月初が金曜・土曜・日曜・月曜でも正しい', () => {
  for (const [month, date] of [['2027-01','08'],['2026-08','14'],['2026-11','13'],['2027-02','12'],['2028-02','11']]) assert.equal(C.monthlySecondFriday(month), month+'-'+date);
  for (const month of ['2027-00','2027-13','2027-1','未定']) assert.throws(() => C.monthlySecondFriday(month), /年月/);
  for (const day of ['2027-02-30','2027-1-01','未定']) assert.throws(() => C.monthlySendDay(day,''), /日付/);
});

test('対象は月末までの稼働中・退職予定なし、ACの回答は問わない', () => {
  const rows = [rec({endYmd:'2026-12-31'}), rec({endYmd:'2027-01-01'}), rec({endYmd:'2027-01-31', ac:'更新する'}),
    rec({endYmd:'2027-02-01'}), rec({planned:'2027-01-31'}), rec({status:'退職済'}), rec({endYmd:''}), rec({endYmd:'未定'}), rec({endYmd:'2027-02-30'}),
    rec({status:' 稼働中 ', planned:'　', ac:'更新しない（終了）'})];
  const result = select(rows);
  assert.deepEqual(plain(result.items.map(t => [t.record.endYmd,t.overdue])), [['2026-12-31',true],['2027-01-01',false],['2027-01-31',false],['2027-01-31',false]]);
  assert.equal(result.invalidEndCount,2);
  assert.deepEqual(plain(select([rec({planned:'あり',endYmd:'不正'}),rec({status:'終了',endYmd:'不正'})])),{items:[],invalidEndCount:0});
});

test('うるう年の月末・年またぎも対象を正しく選ぶ', () => {
  assert.equal(select([rec({endYmd:'2028-02-29'}),rec({endYmd:'2028-03-01'})], '2028-02').items.length,1);
  assert.deepEqual(plain(select([rec({endYmd:'2027-01-01'}),rec({endYmd:'2026-12-31'})], '2026-12').items.map(t=>t.overdue)),[false]);
  assert.equal(select([rec({endYmd:46387})]).items[0].record.endYmd,'2026-12-31');
});

test('厳しい番号は前後空白だけ取り、番号なしはそのままにする', () => {
  const rows = table(); rows[2][2] = ' 200\n'; rows[3][2] = 300;
  assert.equal(C.monthlyParsePeople(rows)[1].id, '200');
  assert.equal(C.monthlyParsePeople(rows)[2].id, '300');
  assert.equal(C.monthlyParsePeople(rows)[5].id, '');
  assert.equal(C.parsePeople([rows[0],['見本','SM','2x00','',true]])[0].id,'200');
});

for (const id of ['2x00','0200','0','-200','2.00','２００','2 00','200\n300']) {
  test(`毎月用は不正な番号を拒否する：${JSON.stringify(id)}`, () => {
    const rows = table(); rows[2][2] = id;
    assert.throws(() => C.monthlyParsePeople(rows), /番号/);
    rows[2][4] = false;
    assert.throws(() => C.monthlyParsePeople(rows), /番号/);
  });
}

test('空白除去・髙→高の後に有効な同名が2人いれば番号なしでも止める', () => {
  const rows = table(); rows.push([' 髙 架空 ', 'SM', '', '', true]);
  assert.throws(() => C.monthlyParsePeople(rows), /同名/);
  rows.at(-1)[4] = false;
  assert.equal(C.monthlyParsePeople(rows).length,7);
});

test('有効な部長が0人・2人、または部長の番号がなければ止める', () => {
  const rows = table(); rows[1][4] = false;
  assert.throws(() => C.monthlyParsePeople(rows), /部長/);
  rows[1][4] = true; rows.push(['架空部長', '部長', '600', '', true]);
  assert.throws(() => C.monthlyParsePeople(rows), /部長/);
  rows.pop(); rows[1][2] = '';
  assert.throws(() => C.monthlyParsePeople(rows), /部長/);
});

test('担当営業とSMが同じ人なら1回、別人なら両方へ', () => {
  assert.deepEqual(plain(groups([rec({sales:' 見 本 ',sm:'見本'})]).map(g=>[g.person.id,g.items.length])),[['200',1]]);
  assert.deepEqual(plain(groups([rec()]).map(g=>[g.person.id,g.items.length])),[['200',1],['300',1]]);
  const g = groups([rec({sales:'髙 架空',sm:'高架空'})]);
  assert.equal(g.length,1); assert.equal(g[0].displayName,'髙 架空');
});

test('片方不明なら既知の人だけ、両方不明・無効・番号なしなら部長へ', () => {
  for (const unknown of ['', '架空不明', '見本無効', '見本番号なし']) {
    assert.deepEqual(plain(groups([rec({sales:unknown})]).map(g=>g.person.id)),['300']);
    assert.deepEqual(plain(groups([rec({sm:unknown})]).map(g=>g.person.id)),['200']);
    const g = groups([rec({sales:unknown,sm:unknown})]);
    assert.equal(g.length,1); assert.equal(g[0].person.id,'100'); assert.equal(g[0].items[0].unknown,true);
  }
});

test('同じ番号の送り先は1組で、部長の通常分と不明分も1タスク', () => {
  const g = groups([rec({sales:'見本部長',sm:''}),rec({sales:'',sm:'',row:5})]);
  assert.equal(g.length,1); assert.equal(g[0].items.length,2);
  assert.equal(C.monthlyUnits(g,MONTH,URL).length,1);
  const msg = C.monthlyBuildBody(g[0],MONTH,URL);
  assert.match(msg,/見本部長さんが担当営業か担当SM/);
  assert.match(msg,/■ 1月に満了の方（1人）/);
  assert.match(msg,/■ 担当営業・担当SMが分からない方（1人）\n担当営業・担当SMが空か、担当者の表に無い方です。/);
});

test('番号が同じ別名の人も同じ行を二重に載せない', () => {
  const rows = table(); rows[3][2] = '200';
  const g = C.monthlyGroup(select([rec()]).items,C.monthlyParsePeople(rows));
  assert.equal(g.length,1); assert.equal(g[0].items.length,1);
});

test('毎月の文面はユーザーの見本と1文字も違わない', () => {
  const url = 'https://docs.google.com/spreadsheets/d/1FckzOkJZy1pwP5n7Ra60M86NFGMCOwaoJzcbPSCDZQI/edit?gid=1595668154';
  const g = groups([rec({name:'架空　花子',endYmd:'2026-12-31',ac:'更新する'}),rec({company:'例示物流',sm:'見本',row:5})]).find(g=>g.person.id==='200');
  assert.equal(C.monthlyBuildBody(g,MONTH,url), `【重要！】契約更新の手続きのお願い（期限 1/8）
派遣スタッフマスタで、契約更新の手続きが終わっていない方の一覧です。見本さんが担当営業か担当SMの方を載せています。
1/8（金）までに、1人ずつ次のどちらかをしてください。
・続ける方 → J列「契約満了日」を、新しい満了日に直す
・終わる方 → M列「退職予定日」を入れる

■ 満了日が過ぎている方（1人）
満了日を過ぎたまま「稼働中」になっています。更新したのに満了日を直していない方は、新しい満了日に直してください。
・架空　花子さん｜見本工業｜満了 2026/12/31｜営業 見本・SM 例田｜確認：更新する

■ 1月に満了の方（1人）
・架空　太郎さん｜例示物流｜満了 1/31｜営業 見本・SM 見本

シート：${url}
全員の分が済んだら、このタスクを完了にしてください。
このメッセージは、AIが送っています。`);
});

test('不明の文は担当者の説明を置き換え、不明の段だけを載せる', () => {
  const msg = C.monthlyBuildBody(groups([rec({sales:'',sm:''})])[0],MONTH,URL);
  assert.equal(msg.split('\n')[1], '派遣スタッフマスタで、契約更新の手続きが終わっていない方の一覧です。担当営業・担当SMが空か、担当者の表に無い方です。');
  assert.match(msg,/■ 担当営業・担当SMが分からない方（1人）/);
  assert.ok(!msg.includes('さんが')); assert.ok(!msg.includes('■ 1月')); assert.ok(!msg.includes('■ 満了日'));
});

test('空の段・空のACは出さず、別年の日付には年を付ける', () => {
  const onlyMonth = body([rec()]);
  assert.ok(!onlyMonth.includes('■ 満了日')); assert.ok(!onlyMonth.includes('確認：')); assert.ok(!onlyMonth.includes('スタッフコード'));
  const overdue = body([rec({endYmd:'2026-12-31',ac:'更新する'})]);
  assert.ok(!overdue.includes('■ 1月')); assert.match(overdue,/満了 2026\/12\/31/); assert.match(overdue,/確認：更新する/);
  const g = groups([rec({endYmd:'2027-01-01'})],'2027-02')[1];
  assert.match(C.monthlyBuildBody(g,'2027-02',URL),/満了 1\/1｜/);
});

test('対象全体の同名だけにコードを付け、別の担当者への行も数える', () => {
  const msg = body([rec(),rec({code:'sample2',row:5,sales:'例田',sm:''}),rec({name:'架空　花子',row:6}),rec({name:'架空　花子',status:'終了'})]);
  assert.match(msg,/スタッフコード sample1（同じお名前の行が2つあります）/);
  assert.equal(msg.split('スタッフコード').length-1,1);
});

test('並びは満了日→派遣先→元の行、渡された配列順に依存しない', () => {
  const rows = [rec({name:'架空四',row:8,company:'見本B'}),rec({name:'架空三',row:7,company:'見本A'}),rec({name:'架空二',row:6,company:'見本A'}),rec({name:'架空一',endYmd:'2027-01-01'})];
  const names = body(rows).split('\n').filter(line=>line.startsWith('・架空')).map(line=>line.split('さん')[0]);
  assert.deepEqual(names,['・架空一','・架空二','・架空三','・架空四']);
});

test('対象0件の人には本文・送り単位を作らない', () => {
  assert.deepEqual(plain(groups([])),[]);
  const g = {person:people()[1],displayName:'見本',items:[]};
  assert.equal(C.monthlyBuildBody(g,MONTH,URL),'');
  assert.deepEqual(plain(C.monthlySplit(g,MONTH,URL)),[]);
  assert.deepEqual(plain(C.monthlyUnits([g],MONTH,URL)),[]);
});

const largeRows = (n, size = 1000) => Array.from({length:n},(_,i)=>rec({name:'架空'+i,code:'sample'+i,row:4+i,company:'見本😀'.repeat(size),sm:'見本',endYmd:i%2 ? '2027-01-31':'2026-12-31'}));
const staffLines = msg => msg.split('\n').filter(line=>line.startsWith('・架空'));

test('分割した各部分はUTF-8で20000バイト以下、説明・URL・結びと部分番号を持つ', () => {
  const g = groups(largeRows(7,1000))[0];
  const units = C.monthlySplit(g,MONTH,URL);
  assert.ok(units.length>1);
  units.forEach((u,i)=>{
    assert.equal(u.id,'200'); assert.equal(u.part,i+1); assert.equal(u.total,units.length);
    assert.ok(Buffer.byteLength(u.body,'utf8')<=20000);
    assert.ok(u.body.split('\n')[0].endsWith(`（${i+1}/${units.length}）`));
    assert.match(u.body,/派遣スタッフマスタで、契約更新の手続きが終わっていない方の一覧です。/);
    assert.ok(u.body.includes('シート：'+URL));
    assert.ok(u.body.endsWith('全員の分が済んだら、このタスクを完了にしてください。\nこのメッセージは、AIが送っています。'));
  });
  const lines = units.flatMap(u=>staffLines(u.body));
  assert.equal(lines.length,7);
  assert.deepEqual(plain(lines),staffLines(C.monthlyBuildBody(g,MONTH,URL)));
});

test('20000バイトちょうどなら分けず、1バイト超えたら分ける', () => {
  const g = groups([rec({sm:'見本'}),rec({name:'架空花子',sm:'見本',row:5})])[0];
  const bytes = Buffer.byteLength(C.monthlyBuildBody(g,MONTH,URL),'utf8');
  g.items[0].record.company += 'a'.repeat(20000-bytes);
  assert.equal(C.monthlySplit(g,MONTH,URL).length,1);
  g.items[0].record.company += 'a';
  const units = C.monthlySplit(g,MONTH,URL);
  assert.equal(units.length,2); units.forEach(u=>assert.ok(Buffer.byteLength(u.body,'utf8')<=20000));
});

test('1行だけでも上限を超える場合は個人情報を含めず例外', () => {
  assert.throws(()=>C.monthlySplit(groups(largeRows(1,3000))[0],MONTH,URL), error => {
    assert.match(error.message,/長すぎ/); assert.ok(!error.message.includes('架空')); assert.ok(!error.message.includes('見本')); return true;
  });
});

test('部分数が2桁になっても本文のバイト上限を守る', () => {
  const units = C.monthlySplit(groups(largeRows(12,1000))[0],MONTH,URL);
  assert.equal(units.length,12);
  for (const u of units) { assert.ok(Buffer.byteLength(u.body,'utf8')<=20000); assert.ok(u.body.split('\n')[0].endsWith(`（${u.part}/12）`)); }
});

test('POST上限は分割後に数え、20件は成功・21件は例外', () => {
  assert.equal(C.monthlyUnits(groups(largeRows(20,1000)),MONTH,URL).length,20);
  assert.throws(()=>C.monthlyUnits(groups(largeRows(21,1000)),MONTH,URL),/上限20.*21/);
  const g = groups([rec({sm:'見本'})])[0];
  const many = Array.from({length:21},(_,i)=>({...g,person:{...g.person,id:String(1000+i)}}));
  assert.throws(()=>C.monthlyUnits(many,MONTH,URL),/上限20.*21/);
});

test('計算だけで動き、入力を変更せず、版は1.0.0のまま', () => {
  const rows = largeRows(3,1000), ps = people(), before = JSON.stringify({rows,ps});
  const selected = select(rows), selectedBefore = JSON.stringify(selected);
  const gs = C.monthlyGroup(selected.items,ps), groupsBefore = JSON.stringify(gs);
  C.monthlyUnits(gs,MONTH,URL); C.monthlyWindow('2027-01-05','');
  assert.equal(JSON.stringify({rows,ps}),before);
  assert.equal(JSON.stringify(selected),selectedBefore); assert.equal(JSON.stringify(gs),groupsBefore);
  assert.equal(loadGs().KMR_VERSION,'1.0.0');
});
