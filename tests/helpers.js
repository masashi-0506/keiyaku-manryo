// 試験の道具：Apps Script のファイルを Node の中で読み込む
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const GS_FILE = path.join(__dirname, '..', 'src', 'keiyaku_manryo.gs');

// globals：偽の Google の部品（SpreadsheetApp など）。無ければ計算の部分だけ使える
function loadGs(globals, file = GS_FILE) {
  const ctx = vm.createContext(Object.assign({ console }, globals || {}));
  vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: 'keiyaku_manryo.gs' });
  return ctx;
}

// 読み込んだ文脈で作られた配列・オブジェクトを、ふつうの形にそろえる（deepEqual で比べる前に通す）
function plain(x) {
  return JSON.parse(JSON.stringify(x));
}

module.exports = { loadGs, plain };
