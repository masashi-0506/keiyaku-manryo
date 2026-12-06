// 試験の道具：偽の Google の部品（シート・設定・Chatwork・予約）。見本の名前はすべて架空
const HEAD = ['自動\nステータス', '所属', 'スタッフコード', 'スタッフ氏名', '担当営業', '担当SM', '派遣先名', '決定日', '契約開始日', '契約満了日', '接触日', '危険度', '退職予定日', '実退職日', '退職理由', '紹介料', '紹介', '備考', '', '', '', '', '', '', '', '', '', '', '契約更新の確認'];
const AI_ID = 11687305;
const D = (s) => new Date(s + 'T00:00:00+09:00');
const jstYmd = (d) => new Date(d.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);

// 見本の行：{列番号: 値}
function masterRows(allFilled) {
  const rows = [
    { 2: 'a00001', 3: '見本 太郎', 5: '見本一郎', 6: '○○工業' },
    { 2: 'a00002', 3: '見本 花子', 5: '見本不明', 6: '△△商事', 28: '先方と相談中' },
    { 2: 'a00003', 3: '見本 次郎', 5: '見本二郎', 9: D('2027-03-31'), 28: '更新する' },
    { 2: 'a00004', 3: '見本 三郎', 5: '見本二郎', 28: '更新する' },
    { 2: 'a00005', 3: '見本 四郎', 5: '髙見本三郎', 12: D('2026-12-31') },
  ];
  return rows.map((r) => {
    const a = new Array(HEAD.length).fill('');
    a[0] = '稼働中'; a[9] = D('2026-12-31'); a[28] = '未確認';
    Object.entries(r).forEach(([k, v]) => { a[k] = v; });
    if (allFilled) a[28] = '更新する';
    return a;
  });
}

function display(v) {
  if (v instanceof Date) return jstYmd(v).replace(/-/g, '/');
  if (v === true) return 'TRUE';
  if (v === false) return 'FALSE';
  return String(v);
}

function fakeSheet(values, name, writes) {
  const width = Math.max(...values.map((r) => r.length));
  const grid = values.map((r) => r.concat(new Array(width - r.length).fill('')));
  const sheet = { getName: () => name };
  const range = (r, c, nr = 1, nc = 1) => ({
    getValues: () => grid.slice(r - 1, r - 1 + nr).map(row => row.slice(c - 1, c - 1 + nc)),
    getDisplayValues: () => grid.slice(r - 1, r - 1 + nr).map(row => row.slice(c - 1, c - 1 + nc).map(display)),
    getValue: () => grid[r - 1][c - 1],
    getRow: () => r, getColumn: () => c, getNumRows: () => nr, getNumColumns: () => nc,
    getSheet: () => sheet,
    setValue: (value) => {
      if (nr !== 1 || nc !== 1) throw new Error('偽の setValue は1セルだけ');
      grid[r - 1][c - 1] = value;
      writes.push({ sheet: name, row: r, column: c, value });
    },
  });
  Object.assign(sheet, {
    getLastRow: () => grid.length,
    getLastColumn: () => width,
    getRange: range,
    getDataRange: () => range(1, 1, grid.length, width),
  });
  return sheet;
}

function fakeGas(opts = {}) {
  const writes = [];
  const makeSheet = (name, rows) => fakeSheet(rows, name, writes);
  const head = (opts.head || HEAD).map((h) => (opts.renameHeader && h === opts.renameHeader[0] ? opts.renameHeader[1] : h));
  const sheets = {
    '派遣スタッフマスタ': makeSheet('派遣スタッフマスタ', [['', '派遣社員 稼働管理マスタ（1人＝1行）'], [''], head].concat((opts.rows || masterRows(opts.allFilled)))),
    '週次_担当者': makeSheet('週次_担当者', opts.people || [
      ['担当者', '役割', 'Chatwork_ID', 'ルームID', '有効'],
      ['見本部長', '部長', '100', '372792909', true],
      ['見本二郎', '担当者', '200', '372792909', true],
      ['見本一郎', '担当者', '300', '372792909', true],
      ['高見本三郎', '担当者', '400\n', '372792909', true],
    ]),
    '週次_設定': makeSheet('週次_設定', [['設定名', '設定値', '説明'], ['HOLIDAYS', opts.holidays || '', '会社休業日']]),
  };
  const g = {
    sent: [], writes, logs: [], requests: [], propWrites: [], sheets, today: opts.today || '2026-12-01', locks: [],
    scriptProps: Object.assign({}, opts.scriptProps),
    userProps: opts.noToken ? {} : { TRM_AI_TOKEN: 'abcdefghij0123456789ABCD' }, // scan-secrets: sample（試験用の偽の鍵）
    triggers: [], triggerOps: [], scriptLocks: [], userLockCalls: 0, scriptLockCalls: 0, events: [], taskPosts: 0,
  };
  if (!opts.noApproval) g.userProps.KMR_APPROVED_MEMBERS = JSON.stringify([AI_ID,100,200,300,400]);
  Object.assign(g.userProps, opts.userProps);
  const beforeWrite = (kind, values, store) => {
    if (opts.propertyWrite) opts.propertyWrite(kind, values, store === g.scriptProps ? 'script' : 'user', g);
  };
  const saved = (store) => { if (store === g.scriptProps) g.events.push({type:'save',props:{...store}}); };
  const props = (store) => ({
    getProperties: () => Object.assign({}, store),
    setProperties: (values) => { beforeWrite('setProperties',values,store); Object.entries(values).forEach(([k,v]) => { store[k] = String(v); }); g.propWrites.push(Object.keys(values)); saved(store); },
    getProperty: (k) => (k in store ? store[k] : null),
    setProperty: (k, v) => { beforeWrite('setProperty',{[k]:v},store); store[k] = String(v); g.propWrites.push([k]); saved(store); },
    deleteProperty: (k) => { beforeWrite('deleteProperty',{[k]:null},store); delete store[k]; g.propWrites.push([k]); saved(store); },
  });
  const defaultHttp = (url, method) => {
    if (method === 'post' && url.endsWith('/tasks')) return { code: 200, body: JSON.stringify({ task_ids: [String(g.taskPosts)] }) };
    if (method === 'post') return { code: 200, body: JSON.stringify({ message_id: '1' }) };
    if (/\/me$/.test(url)) return { code: 200, body: JSON.stringify({ account_id: opts.meId || AI_ID, name: opts.meId ? 'ほかの人' : 'AI業務通知' }) };
    const m = url.match(/\/rooms\/(\d+)\/members$/);
    if (m) {
      const ids = (m[1] === opts.notMemberOf ? [] : [AI_ID]).concat([100, 200, 300, 400]);
      return { code: 200, body: JSON.stringify(ids.map((id) => ({ account_id: id, name: '見本参加者' + id }))) };
    }
    return { code: 404, body: '{}' };
  };
  const now = () => g.today + 'T09:15:00+09:00';
  class FakeDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(now()); }
    static now() { return new Date(now()).getTime(); }
  }
  const trigger = (handler) => {
    const t = { handler, getHandlerFunction: () => handler };
    const b = {
      timeBased: () => b,
      forSpreadsheet: (book) => { t.book = book; return b; },
      onEdit: () => { t.onEdit = true; return b; },
      everyDays: (n) => { t.everyDays = n; return b; },
      atHour: (h) => { t.hour = h; return b; },
      nearMinute: (minute) => { t.minute = minute; return b; },
      inTimezone: (tz) => { t.tz = tz; return b; },
      create: () => { g.triggers.push(t); g.triggerOps.push(['作成',handler]); return t; },
    };
    return b;
  };
  g.book = { getId: () => opts.bookId || '1FckzOkJZy1pwP5n7Ra60M86NFGMCOwaoJzcbPSCDZQI', getSheetByName: (n) => sheets[n] || null, getSpreadsheetTimeZone: () => 'Asia/Tokyo' };
  g.globals = {
    console: { log(s) { g.logs.push(s); } },
    Date: FakeDate,
    SpreadsheetApp: {
      getActive: () => g.book,
      openById: () => g.book,
    },
    PropertiesService: { getScriptProperties: () => props(g.scriptProps), getUserProperties: () => props(g.userProps) },
    UrlFetchApp: {
      fetch: (url, o = {}) => {
        const method = (o.method || 'get').toLowerCase();
        if (method === 'post') g.sent.push({ url, method, body: o.payload && o.payload.body, payload: o.payload });
        g.requests.push({url,method});
        let taskReply;
        if (method === 'post' && url.endsWith('/tasks')) {
          taskReply = opts.taskResponses && opts.taskResponses[g.taskPosts];
          g.taskPosts++;
          g.events.push({type:'task',props:{...g.scriptProps},payload:{...o.payload}});
          if (taskReply instanceof Error) throw taskReply;
        }
        const r = (opts.http && opts.http(url, method, o)) || taskReply || defaultHttp(url, method);
        return { getResponseCode: () => r.code, getContentText: () => r.body };
      },
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      computeDigest: (algorithm, value, charset) => Array.from(require('node:crypto').createHash(algorithm).update(value, charset).digest(), b => b > 127 ? b - 256 : b),
      formatDate: (d, tz, fmt) => {
        if (tz !== 'Asia/Tokyo' || fmt !== 'yyyy-MM-dd') throw new Error('偽の formatDate は Asia/Tokyo の yyyy-MM-dd だけ');
        return jstYmd(d);
      },
    },
    ScriptApp: {
      newTrigger: trigger,
      getProjectTriggers: () => g.triggers.slice(),
      deleteTrigger: (t) => { const i = g.triggers.indexOf(t); if (i >= 0) { g.triggers.splice(i, 1); g.triggerOps.push(['削除',t.handler]); } },
    },
    LockService: {
      getScriptLock: () => { g.scriptLockCalls++; return { tryLock: (ms) => { g.scriptLocks.push(['取得',ms]); return !opts.scriptLockBusy; }, releaseLock: () => { g.scriptLocks.push(['返却']); } }; },
      getUserLock: () => { g.userLockCalls++; return { tryLock: (ms) => { g.locks.push(['取得',ms]); return !opts.lockBusy; }, releaseLock: () => { g.locks.push(['返却']); } }; },
    },
    Session: { getEffectiveUser: () => ({ getEmail: () => opts.email || ['m44468008', 'gmail.com'].join('@') }) },
  };
  return g;
}

module.exports = { fakeGas, HEAD };
