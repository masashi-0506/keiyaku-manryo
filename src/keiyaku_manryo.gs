/**
 * 契約満了の知らせ v1.3.2
 * 計算だけの部分は、Google の部品なしでNodeで試験できる。
 * 毎朝、契約満了の区切りと未送信の知らせを担当SMへ送る。
 * マスタに書くのは、満了日を1セル直したときの確認欄だけ。
 */
var KMR_VERSION = '1.3.2';
var KMR_CORE = (function () {
  'use strict';

  var KMR_HEADERS = {
    status: '自動ステータス', code: 'スタッフコード', name: 'スタッフ氏名', sm: '担当SM',
    company: '派遣先名', end: '契約満了日', planned: '退職予定日', ac: '契約更新の確認'
  };
  var KMR_DAY = 86400000;

  function KMR_text(KMR_v) { return KMR_v === null || KMR_v === undefined ? '' : String(KMR_v).trim(); }
  function KMR_normalizeName(KMR_s) { return KMR_text(KMR_s).replace(/[\s　]+/g, '').replace(/髙/g, '高'); }

  /** 3行目の見出しから列の位置（0から）を探す。無い・2つ以上なら止める */
  function KMR_findColumns(KMR_header) {
    var KMR_keys = KMR_header.map(function (KMR_h) { return KMR_text(KMR_h).replace(/\s+/g, ''); });
    var KMR_cols = {};
    Object.keys(KMR_HEADERS).forEach(function (KMR_k) {
      var KMR_i = KMR_keys.indexOf(KMR_HEADERS[KMR_k]);
      if (KMR_i < 0) throw new Error('見出しが見つかりません：' + KMR_HEADERS[KMR_k]);
      if (KMR_keys.lastIndexOf(KMR_HEADERS[KMR_k]) !== KMR_i) throw new Error('見出しが2つ以上あります：' + KMR_HEADERS[KMR_k]);
      KMR_cols[KMR_k] = KMR_i;
    });
    return KMR_cols;
  }

  /** 日付・シリアル値・年月日の文字を読む。読めないものは空にする */
  function KMR_parseDate(KMR_v) {
    if (Object.prototype.toString.call(KMR_v) === '[object Date]') {
      var KMR_time = KMR_v.getTime();
      if (!Number.isFinite(KMR_time)) return '';
      var KMR_shifted = new Date(KMR_time + 9 * 3600000);
      if (!Number.isFinite(KMR_shifted.getTime())) return '';
      var KMR_iso = KMR_shifted.toISOString();
      return /^\d{4}-/.test(KMR_iso) ? KMR_iso.slice(0, 10) : '';
    }
    if (typeof KMR_v !== 'number' && typeof KMR_v !== 'string') return '';
    var KMR_s = KMR_text(KMR_v);
    if (typeof KMR_v === 'number' || /^\d+(?:\.\d+)?$/.test(KMR_s)) {
      var KMR_n = Number(KMR_v);
      if (!Number.isFinite(KMR_n) || KMR_n < 20000 || KMR_n > 80000) return '';
      return new Date(Date.UTC(1899, 11, 30) + Math.floor(KMR_n) * KMR_DAY).toISOString().slice(0, 10);
    }
    var KMR_m = KMR_s.match(/^(\d{4})([\/-])(\d{1,2})\2(\d{1,2})$/);
    if (!KMR_m) return '';
    var KMR_y = Number(KMR_m[1]), KMR_month = Number(KMR_m[3]), KMR_d = Number(KMR_m[4]);
    var KMR_date = new Date(0);
    KMR_date.setUTCFullYear(KMR_y, KMR_month - 1, KMR_d);
    if (KMR_date.getUTCFullYear() !== KMR_y || KMR_date.getUTCMonth() !== KMR_month - 1 || KMR_date.getUTCDate() !== KMR_d) return '';
    return KMR_date.toISOString().slice(0, 10);
  }

  /** シートの行を使う欄だけにする。満了日は表示でなく生の値を読む */
  function KMR_toRecords(KMR_values, KMR_displays, KMR_cols, KMR_firstRow) {
    var KMR_out = [];
    KMR_values.forEach(function (KMR_v, KMR_i) {
      var KMR_d = KMR_displays[KMR_i];
      var KMR_name = KMR_text(KMR_d[KMR_cols.name]);
      if (!KMR_name) return;
      KMR_out.push({
        row: KMR_firstRow + KMR_i, status: KMR_text(KMR_d[KMR_cols.status]),
        code: KMR_text(KMR_d[KMR_cols.code]), name: KMR_name, sm: KMR_text(KMR_d[KMR_cols.sm]),
        company: KMR_text(KMR_d[KMR_cols.company]), endYmd: KMR_parseDate(KMR_v[KMR_cols.end]),
        planned: KMR_text(KMR_d[KMR_cols.planned]), ac: KMR_text(KMR_d[KMR_cols.ac])
      });
    });
    return KMR_out;
  }

  function KMR_daysBetween(KMR_from, KMR_to) {
    var KMR_a = KMR_parseDate(KMR_from), KMR_b = KMR_parseDate(KMR_to);
    return KMR_a && KMR_b ? (Date.parse(KMR_b + 'T00:00:00Z') - Date.parse(KMR_a + 'T00:00:00Z')) / KMR_DAY : NaN;
  }
  function KMR_milestoneOf(KMR_days) {
    if (!Number.isFinite(KMR_days) || KMR_days < 0 || KMR_days > 45) return 0;
    return KMR_days <= 14 ? 14 : KMR_days <= 30 ? 30 : 45;
  }
  function KMR_stopped(KMR_ac) { return ['更新する', '更新しない（終了）'].indexOf(KMR_text(KMR_ac)) >= 0; }
  function KMR_answered(KMR_ac) { return KMR_stopped(KMR_ac) || ['先方と相談中', '本人と相談中'].indexOf(KMR_text(KMR_ac)) >= 0; }

  /** 休みの間に区切りを2つ過ぎても、いちばん近い区切りだけを選ぶ */
  function KMR_selectMilestones(KMR_records, KMR_today, KMR_notified) {
    var KMR_out = [];
    KMR_records.forEach(function (KMR_r) {
      if (KMR_text(KMR_r.status) !== '稼働中' || KMR_text(KMR_r.planned) || KMR_stopped(KMR_r.ac)) return;
      var KMR_days = KMR_daysBetween(KMR_today, KMR_r.endYmd), KMR_m = KMR_milestoneOf(KMR_days);
      var KMR_key = KMR_text(KMR_r.code) + '|' + KMR_r.endYmd;
      // 数が小さいほど満了日に近い。「済み」より前の区切りには戻らない
      if (KMR_m && !(Object.prototype.hasOwnProperty.call(KMR_notified, KMR_key) && KMR_notified[KMR_key] <= KMR_m)) {
        KMR_out.push({ record: KMR_r, milestone: KMR_m, daysLeft: KMR_days });
      }
    });
    return KMR_out;
  }

  /** 始めた日は、今の区切りに入って8日以上の分だけ「済み」にする */
  function KMR_baselineNotified(KMR_records, KMR_today) {
    var KMR_out = {};
    KMR_selectMilestones(KMR_records, KMR_today, {}).forEach(function (KMR_item) {
      if (KMR_item.milestone - KMR_item.daysLeft > 7) KMR_out[KMR_item.record.code + '|' + KMR_item.record.endYmd] = KMR_item.milestone;
    });
    return KMR_out;
  }

  /** 稼働中の重複コードを返す。空のコードは別に数える */
  function KMR_duplicateCodes(KMR_records) {
    var KMR_counts = Object.create(null);
    KMR_records.forEach(function (KMR_r) {
      var KMR_code = KMR_text(KMR_r.code);
      if (KMR_text(KMR_r.status) === '稼働中' && KMR_code) KMR_counts[KMR_code] = (KMR_counts[KMR_code] || 0) + 1;
    });
    return Object.keys(KMR_counts).filter(function (KMR_code) { return KMR_counts[KMR_code] > 1; });
  }
  function KMR_countEmptyCodes(KMR_records) {
    return KMR_records.filter(function (KMR_r) { return KMR_text(KMR_r.status) === '稼働中' && !KMR_text(KMR_r.code); }).length;
  }

  /** 控えにある日から変わり、答えが残った人を選ぶ。コードは稼働中の行だけで数える */
  function KMR_selectAsks(KMR_records, KMR_snapshot) {
    var KMR_counts = Object.create(null);
    KMR_records.forEach(function (KMR_r) {
      var KMR_code = KMR_text(KMR_r.code);
      if (KMR_text(KMR_r.status) === '稼働中' && KMR_code) KMR_counts[KMR_code] = (KMR_counts[KMR_code] || 0) + 1;
    });
    return KMR_records.filter(function (KMR_r) {
      var KMR_code = KMR_text(KMR_r.code);
      return KMR_text(KMR_r.status) === '稼働中' && KMR_code && KMR_counts[KMR_code] === 1 &&
        Object.prototype.hasOwnProperty.call(KMR_snapshot, KMR_code) && KMR_parseDate(KMR_snapshot[KMR_code]) &&
        KMR_parseDate(KMR_r.endYmd) && KMR_snapshot[KMR_code] !== KMR_r.endYmd && KMR_answered(KMR_r.ac);
    }).map(function (KMR_r) { return { record: KMR_r, oldYmd: KMR_snapshot[KMR_text(KMR_r.code)] }; });
  }

  /** 毎朝用も番号を修復せず、有効な同名と部長の重なりを止める */
  function KMR_peopleError() {
    var KMR_error = new Error('週次_担当者の表で、担当者が1つに決まりません（同じ名前・部長の数・番号の形）');
    KMR_error.KMR_people = true;
    return KMR_error;
  }
  function KMR_validatePeople(KMR_people) {
    var KMR_seen = Object.create(null), KMR_managers = 0;
    KMR_people.forEach(function (KMR_p) {
      if (KMR_p.id && !/^[1-9]\d*$/.test(KMR_p.id)) throw KMR_peopleError();
      if (!KMR_p.enabled) return;
      var KMR_key = KMR_normalizeName(KMR_p.name);
      if (KMR_seen[KMR_key]) throw KMR_peopleError();
      KMR_seen[KMR_key] = true;
      if (KMR_p.role === '部長') KMR_managers++;
    });
    if (KMR_managers > 1) throw KMR_peopleError();
  }
  function KMR_parsePeople(KMR_values) {
    var KMR_people = KMR_values.slice(1).filter(function (KMR_r) { return KMR_text(KMR_r[0]); }).map(function (KMR_r) {
      return { name: KMR_text(KMR_r[0]), key: KMR_normalizeName(KMR_r[0]), role: KMR_text(KMR_r[1]),
        id: KMR_text(KMR_r[2]), enabled: KMR_r[4] === true || KMR_text(KMR_r[4]).toUpperCase() === 'TRUE' };
    });
    KMR_validatePeople(KMR_people);
    return KMR_people;
  }
  function KMR_record(KMR_item) { return KMR_item.record || KMR_item; }

  /** 担当SMは表の順、同じ担当では満了の近い順。不明の組は部長あてで最後にする */
  function KMR_groupBySm(KMR_items, KMR_people) {
    KMR_validatePeople(KMR_people);
    var KMR_active = KMR_people.filter(function (KMR_p) { return KMR_p.enabled && KMR_p.id; });
    var KMR_groups = KMR_active.map(function (KMR_p) { return { person: KMR_p, unknown: false, items: [] }; });
    var KMR_unknown = [];
    KMR_items.forEach(function (KMR_t) {
      var KMR_key = KMR_normalizeName(KMR_record(KMR_t).sm);
      var KMR_g = KMR_key && KMR_groups.filter(function (KMR_x) { return KMR_normalizeName(KMR_x.person.name) === KMR_key; })[0];
      if (KMR_g) KMR_g.items.push(KMR_t); else KMR_unknown.push(KMR_t);
    });
    var KMR_out = KMR_groups.filter(function (KMR_g) { return KMR_g.items.length; });
    if (KMR_unknown.length) {
      var KMR_manager = KMR_active.filter(function (KMR_p) { return KMR_p.role === '部長'; })[0];
      if (!KMR_manager) throw KMR_peopleError();
      KMR_out.push({ person: KMR_manager, unknown: true, items: KMR_unknown });
    }
    KMR_out.forEach(function (KMR_g) {
      KMR_g.items.sort(function (KMR_a, KMR_b) {
        var KMR_ar = KMR_record(KMR_a), KMR_br = KMR_record(KMR_b);
        return KMR_ar.endYmd < KMR_br.endYmd ? -1 : KMR_ar.endYmd > KMR_br.endYmd ? 1 : KMR_ar.row - KMR_br.row;
      });
    });
    return KMR_out;
  }

  function KMR_dateLabel(KMR_ymd, KMR_year) {
    var KMR_p = KMR_ymd.split('-');
    return (KMR_year ? KMR_p[0] + '/' : '') + Number(KMR_p[1]) + '/' + Number(KMR_p[2]);
  }
  function KMR_staffLabel(KMR_r) { return '・' + (KMR_r.code ? KMR_r.code + ' ' : '') + KMR_r.name; }

  /** 戻した知らせ・お願いは {record, person}。person は groupBySm で決めた送り先を渡す */
  function KMR_noticePerson(KMR_notice) {
    if (!KMR_notice.person || !KMR_notice.person.id) throw new Error('知らせの担当者が決まっていません');
    return KMR_notice.person;
  }

  /** 設計書7.の文面を作る。知らせだけの日も [To] を付ける */
  function KMR_buildMessage(KMR_groups, KMR_resets, KMR_asks, KMR_sheetUrl) {
    var KMR_seen = Object.create(null), KMR_lines = [];
    function KMR_addTo(KMR_p) {
      if (KMR_seen[KMR_p.id]) return;
      KMR_seen[KMR_p.id] = true;
      KMR_lines.push('[To:' + KMR_p.id + ']' + KMR_p.name + 'さん');
    }
    KMR_groups.forEach(function (KMR_g) { KMR_addTo(KMR_g.person); });
    KMR_resets.concat(KMR_asks).forEach(function (KMR_n) { KMR_addTo(KMR_noticePerson(KMR_n)); });
    KMR_lines.push('【契約満了の確認のお願い】', '契約満了日が近い方です。AC列「契約更新の確認」で、更新するかどうかを選んでください。', '');
    KMR_groups.forEach(function (KMR_g) {
      KMR_lines.push(KMR_g.unknown
        ? '■ 担当SM が空・不明（' + KMR_g.person.name + 'さん、確認をお願いします）（' + KMR_g.items.length + '人）'
        : '■ ' + KMR_g.person.name + 'さん（' + KMR_g.items.length + '人）');
      KMR_g.items.forEach(function (KMR_t) {
        var KMR_r = KMR_record(KMR_t);
        KMR_lines.push(KMR_staffLabel(KMR_r) + '（' + (KMR_r.company ? KMR_r.company + '／' : '') + KMR_dateLabel(KMR_r.endYmd, false) +
          '満了・あと' + KMR_t.daysLeft + '日）…' + (KMR_text(KMR_r.ac) || '未確認') +
          (KMR_g.unknown ? '（担当SM：' + (KMR_r.sm || '空') + '）' : ''));
      });
    });
    function KMR_addNotices(KMR_notices, KMR_heading, KMR_ask) {
      if (!KMR_notices.length) return;
      KMR_lines.push('', KMR_heading);
      KMR_notices.forEach(function (KMR_n) {
        var KMR_r = KMR_record(KMR_n), KMR_p = KMR_noticePerson(KMR_n);
        KMR_lines.push(KMR_staffLabel(KMR_r) + '（' + KMR_p.name + 'さん／' + KMR_dateLabel(KMR_r.endYmd, true) + '満了に変更' +
          (KMR_ask ? '・今の答え：' + KMR_r.ac : '') + '）');
      });
    }
    KMR_addNotices(KMR_resets, '※満了日が直されたので、AC列を「未確認」に戻しました', false);
    KMR_addNotices(KMR_asks, '※満了日が変わりました。今の契約についての答えか確かめて、ちがえば選び直してください', true);
    KMR_lines.push('', 'シート：' + KMR_sheetUrl, '（「更新する」か「更新しない（終了）」を選ぶと、次の区切りから出なくなります）');
    return KMR_lines.join('\n');
  }

  /** Google の部品なしで UTF-8 のバイト数を数える。絵文字は4バイト */
  function KMR_utf8Length(KMR_s) {
    var KMR_size = 0;
    for (var KMR_ch of KMR_s) {
      var KMR_code = KMR_ch.codePointAt(0);
      KMR_size += KMR_code <= 127 ? 1 : KMR_code <= 2047 ? 2 : KMR_code <= 65535 ? 3 : 4;
    }
    return KMR_size;
  }

  /** まず担当SMごとに分ける。1人の担当分も大きければ、行の間で分ける */
  function KMR_splitParts(KMR_groups, KMR_resets, KMR_asks, KMR_sheetUrl, KMR_maxLen, KMR_today) {
    // APIの文字数上限に加え、公式ヘルプの65535バイトも守る。通常は目安の50000字以内
    // https://developer.chatwork.com/reference/post-rooms-room_id-messages
    // https://help.chatwork.com/hc/ja/articles/4407706923417
    var KMR_limit = KMR_maxLen === undefined ? 50000 : KMR_maxLen;
    if (!Number.isFinite(KMR_limit) || KMR_limit <= 0) throw new Error('文面の長さの上限が正しくありません');
    function KMR_build(KMR_parts) { return KMR_buildMessage(KMR_parts.groups, KMR_parts.resets, KMR_parts.asks, KMR_sheetUrl); }
    function KMR_fits(KMR_parts) {
      var KMR_message = KMR_build(KMR_parts);
      return KMR_message.length <= Math.min(KMR_limit, 65535) && KMR_utf8Length(KMR_message) <= 65535 &&
        (!KMR_today || KMR_utf8Length(JSON.stringify(KMR_sending(KMR_parts, KMR_today))) <= 8000);
    }
    function KMR_empty() { return { groups: [], resets: [], asks: [] }; }
    if (!KMR_groups.length && !KMR_resets.length && !KMR_asks.length) return [];
    var KMR_whole = { groups: KMR_groups, resets: KMR_resets, asks: KMR_asks };
    if (KMR_fits(KMR_whole)) return [KMR_whole];
    var KMR_buckets = [], KMR_byId = Object.create(null);
    function KMR_bucket(KMR_p) {
      if (!KMR_byId[KMR_p.id]) {
        KMR_byId[KMR_p.id] = KMR_empty();
        KMR_buckets.push(KMR_byId[KMR_p.id]);
      }
      return KMR_byId[KMR_p.id];
    }
    KMR_groups.forEach(function (KMR_g) { KMR_bucket(KMR_g.person).groups.push(KMR_g); });
    KMR_resets.forEach(function (KMR_n) { KMR_bucket(KMR_noticePerson(KMR_n)).resets.push(KMR_n); });
    KMR_asks.forEach(function (KMR_n) { KMR_bucket(KMR_noticePerson(KMR_n)).asks.push(KMR_n); });
    var KMR_out = [];
    KMR_buckets.forEach(function (KMR_b) {
      if (KMR_fits(KMR_b)) { KMR_out.push(KMR_b); return; }
      var KMR_units = [];
      KMR_b.groups.forEach(function (KMR_g) {
        KMR_g.items.forEach(function (KMR_t) { KMR_units.push({ kind: 'groups', value: { person: KMR_g.person, unknown: KMR_g.unknown, items: [KMR_t] } }); });
      });
      ['resets', 'asks'].forEach(function (KMR_kind) {
        KMR_b[KMR_kind].forEach(function (KMR_n) { KMR_units.push({ kind: KMR_kind, value: KMR_n }); });
      });
      var KMR_current = KMR_empty();
      KMR_units.forEach(function (KMR_unit) {
        var KMR_trial = { groups: KMR_current.groups.slice(), resets: KMR_current.resets.slice(), asks: KMR_current.asks.slice() };
        // 同じ組の見出しはまとめ直す。元の配列は変えない
        if (KMR_unit.kind === 'groups' && KMR_trial.groups.length && KMR_trial.groups[KMR_trial.groups.length - 1].unknown === KMR_unit.value.unknown) {
          var KMR_last = KMR_trial.groups.pop();
          KMR_trial.groups.push({ person: KMR_last.person, unknown: KMR_last.unknown, items: KMR_last.items.concat(KMR_unit.value.items) });
        } else KMR_trial[KMR_unit.kind].push(KMR_unit.value);
        if (KMR_fits(KMR_trial)) { KMR_current = KMR_trial; return; }
        if (KMR_current.groups.length || KMR_current.resets.length || KMR_current.asks.length) KMR_out.push(KMR_current);
        KMR_current = KMR_empty();
        KMR_current[KMR_unit.kind].push(KMR_unit.value);
        if (!KMR_fits(KMR_current)) { var KMR_error = new Error('1人分の文面か印が長すぎます（1件）'); KMR_error.KMR_size = true; throw KMR_error; }
      });
      KMR_out.push(KMR_current);
    });
    return KMR_out;
  }

  /** 名前を持たない印。状態を書き換えても8000バイトを超えないようsendingで測る */
  function KMR_sending(KMR_parts, KMR_today) {
    var KMR_items = [];
    function KMR_add(KMR_kind, KMR_item) {
      var KMR_r = KMR_record(KMR_item), KMR_entry = { kind: KMR_kind, key: KMR_text(KMR_r.code) + '|' + KMR_r.endYmd };
      if (KMR_kind === 'targets') KMR_entry.milestone = KMR_item.milestone;
      KMR_items.push(KMR_entry);
    }
    KMR_parts.groups.forEach(function (KMR_g) { KMR_g.items.forEach(function (KMR_t) { KMR_add('targets', KMR_t); }); });
    ['resets', 'asks'].forEach(function (KMR_kind) { KMR_parts[KMR_kind].forEach(function (KMR_t) { KMR_add(KMR_kind, KMR_t); }); });
    return { status: 'sending', day: KMR_today, items: KMR_items };
  }
  function KMR_splitMessages(KMR_groups, KMR_resets, KMR_asks, KMR_sheetUrl, KMR_maxLen) {
    return KMR_splitParts(KMR_groups, KMR_resets, KMR_asks, KMR_sheetUrl, KMR_maxLen).map(function (KMR_p) {
      return KMR_buildMessage(KMR_p.groups, KMR_p.resets, KMR_p.asks, KMR_sheetUrl);
    });
  }
  function KMR_messageUnits(KMR_groups, KMR_resets, KMR_asks, KMR_sheetUrl, KMR_today) {
    var KMR_units = KMR_splitParts(KMR_groups, KMR_resets, KMR_asks, KMR_sheetUrl, undefined, KMR_today).map(function (KMR_p) {
      return { body: KMR_buildMessage(KMR_p.groups, KMR_p.resets, KMR_p.asks, KMR_sheetUrl), marker: KMR_sending(KMR_p, KMR_today) };
    });
    var KMR_seen = Object.create(null), KMR_duplicates = Object.create(null);
    KMR_units.forEach(function (KMR_u, KMR_i) {
      KMR_u.marker.items.forEach(function (KMR_t) {
        if (Object.prototype.hasOwnProperty.call(KMR_seen, KMR_t.key) && KMR_seen[KMR_t.key] !== KMR_i) KMR_duplicates[KMR_t.key] = true;
        KMR_seen[KMR_t.key] = KMR_i;
      });
    });
    var KMR_count = Object.keys(KMR_duplicates).length;
    if (KMR_count) { var KMR_error = new Error('文どうしの印が重なっています'); KMR_error.KMR_duplicates = KMR_count; throw KMR_error; }
    return KMR_units;
  }

  /** 土日と「週次_設定」の HOLIDAYS の日は送らない（手本と同じ） */
  function KMR_sendDay(KMR_today, KMR_holidaysText) {
    var KMR_p = KMR_today.split('-').map(Number);
    var KMR_wd = new Date(Date.UTC(KMR_p[0], KMR_p[1] - 1, KMR_p[2])).getUTCDay();
    if (KMR_wd === 0 || KMR_wd === 6) return { send: false, reason: '土日' };
    var KMR_holidays = KMR_text(KMR_holidaysText).split(',').map(function (KMR_s) { return KMR_s.trim(); });
    if (KMR_holidays.indexOf(KMR_today) >= 0) return { send: false, reason: '会社の休み' };
    return { send: true, reason: '' };
  }

  /** 毎月用だけ担当営業も必須にする。今の見出しの組は変えない */
  function KMR_monthlyFindColumns(KMR_header) {
    var KMR_cols = KMR_findColumns(KMR_header);
    var KMR_keys = KMR_header.map(function (KMR_h) { return KMR_text(KMR_h).replace(/\s+/g, ''); });
    var KMR_i = KMR_keys.indexOf('担当営業');
    if (KMR_i < 0) throw new Error('毎月用の見出しが見つかりません');
    if (KMR_keys.lastIndexOf('担当営業') !== KMR_i) throw new Error('毎月用の見出しが2つ以上あります');
    KMR_cols.sales = KMR_i;
    return KMR_cols;
  }

  /** 毎月用は、空の満了日と読めない満了日を区別して残す */
  function KMR_monthlyToRecords(KMR_values, KMR_displays, KMR_cols, KMR_firstRow) {
    var KMR_out = [];
    KMR_values.forEach(function (KMR_v, KMR_i) {
      var KMR_r = KMR_toRecords([KMR_v], [KMR_displays[KMR_i]], KMR_cols, KMR_firstRow + KMR_i)[0];
      if (!KMR_r) return;
      KMR_r.sales = KMR_text(KMR_displays[KMR_i][KMR_cols.sales]);
      KMR_r.endInvalid = !!KMR_text(KMR_v[KMR_cols.end]) && !KMR_r.endYmd;
      KMR_out.push(KMR_r);
    });
    return KMR_out;
  }

  /** 月は YYYY-MM で受ける。暦の計算は実行環境の時差に左右されない */
  function KMR_monthlyFirst(KMR_month) {
    if (!/^\d{4}-\d{2}$/.test(KMR_month) || KMR_parseDate(KMR_month + '-01') !== KMR_month + '-01') {
      throw new Error('毎月用の年月が正しくありません');
    }
    return KMR_month + '-01';
  }
  function KMR_monthlyNextDay(KMR_day) {
    return new Date(Date.parse(KMR_day + 'T00:00:00Z') + KMR_DAY).toISOString().slice(0, 10);
  }

  /** 国民の祝日が日曜なら、その後で国民の祝日でない最初の日も除く */
  function KMR_monthlySendDay(KMR_today, KMR_holidaysText) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(KMR_today) || KMR_parseDate(KMR_today) !== KMR_today) throw new Error('毎月用の日付が正しくありません');
    var KMR_base = KMR_sendDay(KMR_today, KMR_holidaysText);
    if (!KMR_base.send) return KMR_base;
    var KMR_year = KMR_today.slice(0, 4);
    var KMR_fixed = ['01-01', '01-02', '01-03', '05-03', '05-04', '05-05', '11-03'].map(function (KMR_s) { return KMR_year + '-' + KMR_s; });
    if (KMR_fixed.indexOf(KMR_today) >= 0) return { send: false, reason: '毎月用の休日' };
    // 正月休みの1/2・1/3は祝日ではない。土日・会社の休みも振替の計算には使わない
    var KMR_national = ['01-01', '05-03', '05-04', '05-05', '11-03'].map(function (KMR_s) { return KMR_year + '-' + KMR_s; });
    var KMR_substitutes = [];
    KMR_national.forEach(function (KMR_day) {
      if (new Date(KMR_day + 'T00:00:00Z').getUTCDay() !== 0) return;
      var KMR_next = KMR_monthlyNextDay(KMR_day);
      while (KMR_national.indexOf(KMR_next) >= 0) {
        KMR_next = KMR_monthlyNextDay(KMR_next);
      }
      KMR_substitutes.push(KMR_next);
    });
    return KMR_substitutes.indexOf(KMR_today) >= 0 ? { send: false, reason: '毎月用の振替休日' } : { send: true, reason: '' };
  }

  /** 最初の5日と暦の期間を返す。休みの日には期間内でも送らない */
  function KMR_monthlyWindow(KMR_today, KMR_holidaysText) {
    var KMR_month = KMR_today.slice(0, 7), KMR_day = KMR_monthlyFirst(KMR_month), KMR_days = [];
    var KMR_todaySend = KMR_monthlySendDay(KMR_today, KMR_holidaysText).send;
    while (KMR_day.slice(0, 7) === KMR_month && KMR_days.length < 5) {
      if (KMR_monthlySendDay(KMR_day, KMR_holidaysText).send) KMR_days.push(KMR_day);
      KMR_day = KMR_monthlyNextDay(KMR_day);
    }
    // 会社の休みが多く5日ない月も、実在する最後の送る日までとする
    var KMR_first = KMR_days[0] || '', KMR_last = KMR_days[KMR_days.length - 1] || '';
    var KMR_inPeriod = !!KMR_first && KMR_today >= KMR_first && KMR_today <= KMR_last;
    return { days: KMR_days, first: KMR_first, last: KMR_last, inPeriod: KMR_inPeriod, send: KMR_inPeriod && KMR_todaySend };
  }

  function KMR_monthlySecondFriday(KMR_month) {
    var KMR_first = KMR_monthlyFirst(KMR_month);
    var KMR_weekday = new Date(KMR_first + 'T00:00:00Z').getUTCDay();
    return KMR_month + '-' + String(8 + (5 - KMR_weekday + 7) % 7).padStart(2, '0');
  }

  /** ACの答えにかかわらず月末までを選ぶ。同名の判定は対象全体で行う */
  function KMR_monthlySelect(KMR_records, KMR_month) {
    var KMR_first = KMR_monthlyFirst(KMR_month), KMR_items = [], KMR_invalid = 0, KMR_counts = Object.create(null);
    KMR_records.forEach(function (KMR_r) {
      if (KMR_text(KMR_r.status) !== '稼働中' || KMR_text(KMR_r.planned)) return;
      var KMR_end = KMR_parseDate(KMR_r.endYmd);
      if (!KMR_end) {
        if (KMR_r.endInvalid || KMR_text(KMR_r.endYmd)) KMR_invalid++;
        return;
      }
      if (KMR_end.slice(0, 7) > KMR_month) return;
      var KMR_copy = Object.assign({}, KMR_r, { endYmd: KMR_end });
      KMR_items.push({ record: KMR_copy, overdue: KMR_end < KMR_first, duplicateName: false });
      var KMR_name = KMR_text(KMR_r.name);
      KMR_counts[KMR_name] = (KMR_counts[KMR_name] || 0) + 1;
    });
    KMR_items.forEach(function (KMR_t) { KMR_t.duplicateName = KMR_counts[KMR_text(KMR_t.record.name)] > 1; });
    return { items: KMR_items, invalidEndCount: KMR_invalid };
  }

  /** 毎月用は番号を修復しない。有効な同名・部長の数は番号なしも含めて確かめる */
  function KMR_monthlyParsePeople(KMR_values) {
    var KMR_people = KMR_values.slice(1).filter(function (KMR_r) { return KMR_text(KMR_r[0]); }).map(function (KMR_r) {
      var KMR_id = KMR_text(KMR_r[2]);
      if (KMR_id && !/^[1-9]\d*$/.test(KMR_id)) throw new Error('毎月用の担当者番号が正しくありません');
      return { name: KMR_text(KMR_r[0]), key: KMR_normalizeName(KMR_r[0]), role: KMR_text(KMR_r[1]),
        id: KMR_id, enabled: KMR_r[4] === true || KMR_text(KMR_r[4]).toUpperCase() === 'TRUE' };
    });
    KMR_monthlyValidatePeople(KMR_people);
    return KMR_people;
  }
  function KMR_monthlyValidatePeople(KMR_people) {
    var KMR_counts = Object.create(null), KMR_managers = 0;
    KMR_people.forEach(function (KMR_p) {
      if (KMR_p.id && !/^[1-9]\d*$/.test(KMR_p.id)) throw new Error('毎月用の担当者番号が正しくありません');
      if (!KMR_p.enabled) return;
      var KMR_key = KMR_normalizeName(KMR_p.name);
      KMR_counts[KMR_key] = (KMR_counts[KMR_key] || 0) + 1;
      if (KMR_counts[KMR_key] > 1) throw new Error('毎月用の有効な同名担当者が2人以上います');
      if (KMR_p.role === '部長') {
        KMR_managers++;
        if (!KMR_p.id) throw new Error('毎月用の部長番号がありません');
      }
    });
    if (KMR_managers !== 1) throw new Error('毎月用の有効な部長の人数が正しくありません：' + KMR_managers);
  }

  function KMR_monthlyCompare(KMR_a, KMR_b) {
    var KMR_ar = KMR_a.record, KMR_br = KMR_b.record;
    if (KMR_ar.endYmd !== KMR_br.endYmd) return KMR_ar.endYmd < KMR_br.endYmd ? -1 : 1;
    var KMR_ac = KMR_text(KMR_ar.company), KMR_bc = KMR_text(KMR_br.company);
    return KMR_ac < KMR_bc ? -1 : KMR_ac > KMR_bc ? 1 : KMR_ar.row - KMR_br.row;
  }

  /** 担当者の番号ごとに1組。部長に通常の担当分がある場合も不明の段を同じ組へ足す */
  function KMR_monthlyGroup(KMR_items, KMR_people) {
    KMR_monthlyValidatePeople(KMR_people);
    var KMR_active = KMR_people.filter(function (KMR_p) { return KMR_p.enabled && KMR_p.id; });
    var KMR_byKey = Object.create(null), KMR_byId = Object.create(null), KMR_groups = [];
    KMR_active.forEach(function (KMR_p) { KMR_byKey[KMR_normalizeName(KMR_p.name)] = KMR_p; });
    var KMR_manager = KMR_active.filter(function (KMR_p) { return KMR_p.role === '部長'; })[0];
    function KMR_add(KMR_person, KMR_name, KMR_item, KMR_unknown) {
      if (!KMR_byId[KMR_person.id]) {
        KMR_byId[KMR_person.id] = { person: KMR_person, displayName: KMR_name, items: [] };
      }
      var KMR_g = KMR_byId[KMR_person.id];
      if (!KMR_unknown && !KMR_g.displayName) KMR_g.displayName = KMR_name;
      KMR_g.items.push(Object.assign({}, KMR_item, { unknown: KMR_unknown }));
    }
    KMR_items.forEach(function (KMR_t) {
      var KMR_seen = Object.create(null), KMR_found = false;
      [KMR_t.record.sales, KMR_t.record.sm].forEach(function (KMR_name) {
        var KMR_p = KMR_byKey[KMR_normalizeName(KMR_name)];
        if (!KMR_p || KMR_seen[KMR_p.id]) return;
        KMR_seen[KMR_p.id] = true; KMR_found = true;
        KMR_add(KMR_p, KMR_text(KMR_name), KMR_t, false);
      });
      if (!KMR_found) KMR_add(KMR_manager, '', KMR_t, true);
    });
    KMR_active.forEach(function (KMR_p) {
      var KMR_g = KMR_byId[KMR_p.id];
      if (KMR_g && KMR_groups.indexOf(KMR_g) < 0) {
        KMR_g.items.sort(KMR_monthlyCompare);
        KMR_groups.push(KMR_g);
      }
    });
    return KMR_groups;
  }

  /** 設計書6.の文。部分を渡した場合も、説明・期限・結びを毎回付ける */
  function KMR_monthlyBuildBody(KMR_group, KMR_month, KMR_sheetUrl, KMR_part, KMR_total) {
    var KMR_deadline = KMR_dateLabel(KMR_monthlySecondFriday(KMR_month), false);
    if (!KMR_group.items.length) return '';
    var KMR_normal = KMR_group.items.filter(function (KMR_t) { return !KMR_t.unknown; });
    var KMR_unknown = KMR_group.items.filter(function (KMR_t) { return KMR_t.unknown; });
    var KMR_intro = '派遣スタッフマスタで、契約更新の手続きが終わっていない方の一覧です。';
    KMR_intro += KMR_normal.length ? KMR_group.displayName + 'さんが担当営業か担当SMの方を載せています。' : '担当営業・担当SMが空か、担当者の表に無い方です。';
    var KMR_lines = [
      '【重要！】契約更新の手続きのお願い（期限 ' + KMR_deadline + '）' + (KMR_total > 1 ? '（' + KMR_part + '/' + KMR_total + '）' : ''),
      KMR_intro,
      KMR_deadline + '（金）までに、1人ずつ次のどちらかをしてください。',
      '・続ける方 → J列「契約満了日」を、新しい満了日に直す',
      '・終わる方 → M列「退職予定日」を入れる'
    ];
    function KMR_section(KMR_items, KMR_heading, KMR_explanation) {
      if (!KMR_items.length) return;
      KMR_lines.push('', KMR_heading + '（' + KMR_items.length + '人）');
      if (KMR_explanation) KMR_lines.push(KMR_explanation);
      KMR_items.slice().sort(KMR_monthlyCompare).forEach(function (KMR_t) {
        var KMR_r = KMR_t.record;
        KMR_lines.push('・' + KMR_r.name + 'さん｜' + KMR_r.company + '｜満了 ' + KMR_dateLabel(KMR_r.endYmd, KMR_r.endYmd.slice(0, 4) !== KMR_month.slice(0, 4)) +
          '｜営業 ' + KMR_text(KMR_r.sales) + '・SM ' + KMR_text(KMR_r.sm) + (KMR_text(KMR_r.ac) ? '｜確認：' + KMR_text(KMR_r.ac) : '') +
          (KMR_t.duplicateName ? '｜スタッフコード ' + KMR_text(KMR_r.code) + '（同じお名前の行が2つあります）' : ''));
      });
    }
    KMR_section(KMR_normal.filter(function (KMR_t) { return KMR_t.overdue; }), '■ 満了日が過ぎている方',
      '満了日を過ぎたまま「稼働中」になっています。更新したのに満了日を直していない方は、新しい満了日に直してください。');
    KMR_section(KMR_normal.filter(function (KMR_t) { return !KMR_t.overdue; }), '■ ' + Number(KMR_month.slice(5)) + '月に満了の方', '');
    KMR_section(KMR_unknown, '■ 担当営業・担当SMが分からない方', KMR_normal.length ? '担当営業・担当SMが空か、担当者の表に無い方です。' : '');
    KMR_lines.push('', 'シート：' + KMR_sheetUrl, '全員の分が済んだら、このタスクを完了にしてください。', 'このメッセージは、AIが送っています。');
    return KMR_lines.join('\n');
  }

  /** 本文全体をUTF-8で測る。部分数の桁が増えたら、その数字を使って分け直す */
  function KMR_monthlySplit(KMR_group, KMR_month, KMR_sheetUrl) {
    if (!KMR_group.items.length) return [];
    function KMR_body(KMR_items, KMR_part, KMR_total) {
      return KMR_monthlyBuildBody({ person: KMR_group.person, displayName: KMR_group.displayName, items: KMR_items }, KMR_month, KMR_sheetUrl, KMR_part, KMR_total);
    }
    var KMR_items = KMR_group.items.slice().sort(function (KMR_a, KMR_b) {
      var KMR_aSection = KMR_a.unknown ? 2 : KMR_a.overdue ? 0 : 1;
      var KMR_bSection = KMR_b.unknown ? 2 : KMR_b.overdue ? 0 : 1;
      return KMR_aSection - KMR_bSection || KMR_monthlyCompare(KMR_a, KMR_b);
    });
    var KMR_whole = KMR_body(KMR_items, 1, 1);
    if (KMR_utf8Length(KMR_whole) <= 20000) return [{ id: KMR_group.person.id, part: 1, total: 1, body: KMR_whole }];
    var KMR_total = 2, KMR_parts;
    do {
      KMR_parts = [];
      var KMR_current = [];
      KMR_items.forEach(function (KMR_t) {
        var KMR_trial = KMR_current.concat([KMR_t]);
        if (KMR_utf8Length(KMR_body(KMR_trial, KMR_parts.length + 1, KMR_total)) <= 20000) { KMR_current = KMR_trial; return; }
        if (KMR_current.length) KMR_parts.push(KMR_current);
        KMR_current = [KMR_t];
        if (KMR_utf8Length(KMR_body(KMR_current, KMR_parts.length + 1, KMR_total)) > 20000) throw new Error('毎月用の1行分の文面が長すぎます');
      });
      if (KMR_current.length) KMR_parts.push(KMR_current);
      if (KMR_parts.length === KMR_total) break;
      KMR_total = KMR_parts.length;
    } while (true);
    return KMR_parts.map(function (KMR_items, KMR_i) {
      return { id: KMR_group.person.id, part: KMR_i + 1, total: KMR_total, body: KMR_body(KMR_items, KMR_i + 1, KMR_total) };
    });
  }

  /** 全員分を分け終えてからPOST数を確かめる。送信や記録はしない */
  function KMR_monthlyUnits(KMR_groups, KMR_month, KMR_sheetUrl) {
    var KMR_units = [];
    KMR_groups.forEach(function (KMR_g) { KMR_units = KMR_units.concat(KMR_monthlySplit(KMR_g, KMR_month, KMR_sheetUrl)); });
    if (KMR_units.length > 20) throw new Error('毎月用の送る単位が上限20を超えました：' + KMR_units.length);
    return KMR_units;
  }

  return {
    findColumns: KMR_findColumns, parseDate: KMR_parseDate, toRecords: KMR_toRecords,
    daysBetween: KMR_daysBetween, milestoneOf: KMR_milestoneOf, selectMilestones: KMR_selectMilestones,
    baselineNotified: KMR_baselineNotified, selectAsks: KMR_selectAsks,
    duplicateCodes: KMR_duplicateCodes, countEmptyCodes: KMR_countEmptyCodes,
    normalizeName: KMR_normalizeName, parsePeople: KMR_parsePeople, groupBySm: KMR_groupBySm,
    buildMessage: KMR_buildMessage, splitMessages: KMR_splitMessages, messageUnits: KMR_messageUnits, sendDay: KMR_sendDay,
    monthlyFindColumns: KMR_monthlyFindColumns, monthlyToRecords: KMR_monthlyToRecords,
    monthlySendDay: KMR_monthlySendDay, monthlyWindow: KMR_monthlyWindow, monthlySecondFriday: KMR_monthlySecondFriday,
    monthlySelect: KMR_monthlySelect, monthlyParsePeople: KMR_monthlyParsePeople, monthlyGroup: KMR_monthlyGroup,
    monthlyBuildBody: KMR_monthlyBuildBody, monthlySplit: KMR_monthlySplit, monthlyUnits: KMR_monthlyUnits
  };
})();

/** シート・Chatworkにつなぐ部分。毎朝は読み取りだけ、編集時は確認欄の1セルだけに書く */
var KMR_APP = (function () {
  'use strict';
  var KMR_BOOK_ID = '1FckzOkJZy1pwP5n7Ra60M86NFGMCOwaoJzcbPSCDZQI';
  var KMR_SHEET_URL = 'https://docs.google.com/spreadsheets/d/' + KMR_BOOK_ID + '/edit?gid=1595668154';
  var KMR_ROOM_ID = '372792909';  // 週次の担当者ルーム。設定では変えられない
  var KMR_ERROR_ROOM_ID = '450349792';
  var KMR_API = 'https://api.chatwork.com/v2';
  var KMR_AI_ACCOUNT_ID = '11687305';
  var KMR_PARTS = { snapshot: 'KMR_SNAPSHOT', notified: 'KMR_NOTIFIED', pendingResets: 'KMR_PENDING_RESETS', pendingAsks: 'KMR_PENDING_ASKS', asked: 'KMR_ASKED' };

  function KMR_sp() { return PropertiesService.getScriptProperties(); }
  function KMR_up() { return PropertiesService.getUserProperties(); }
  function KMR_log(KMR_s) { console.log(KMR_s); return KMR_s; }
  function KMR_own(KMR_o, KMR_k) { return Object.prototype.hasOwnProperty.call(KMR_o, KMR_k); }
  function KMR_map(KMR_v) { return KMR_v !== null && typeof KMR_v === 'object' && !Array.isArray(KMR_v); }
  function KMR_bytes(KMR_s) {
    var KMR_n = 0;
    for (var KMR_ch of KMR_s) {
      var KMR_cp = KMR_ch.codePointAt(0);
      KMR_n += KMR_cp < 128 ? 1 : KMR_cp < 2048 ? 2 : KMR_cp < 65536 ? 3 : 4;
    }
    return KMR_n;
  }
  function KMR_ymd(KMR_v) { return typeof KMR_v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(KMR_v) && KMR_CORE.parseDate(KMR_v) === KMR_v; }
  function KMR_endOfKey(KMR_key) { return KMR_key.slice(KMR_key.lastIndexOf('|') + 1); }

  /** 記録の形を確かめる。名前・派遣先の欄は持たせない */
  function KMR_validateMap(KMR_kind, KMR_values) {
    if (!KMR_map(KMR_values)) throw new Error('記録の形が正しくありません');
    Object.keys(KMR_values).forEach(function (KMR_key) {
      var KMR_v = KMR_values[KMR_key];
      if (KMR_kind === 'snapshot') {
        if (!KMR_key || KMR_key.indexOf('|') >= 0 || !KMR_ymd(KMR_v)) throw new Error('控えの形が正しくありません');
      } else {
        // 空コードの区切りも表せる。未送信の知らせは空コードでは作らない
        if (KMR_key.indexOf('|') < 0 || !KMR_ymd(KMR_endOfKey(KMR_key))) throw new Error('区切りの形が正しくありません');
        if (KMR_kind === 'notified' ? [45, 30, 14].indexOf(KMR_v) < 0 : KMR_v !== true) throw new Error('記録の値が正しくありません');
      }
    });
  }

  /** 分けた記録を読む。壊れていたら、空の記録として上書きせず止める */
  function KMR_loadLegacyState() {
    var KMR_props = KMR_sp().getProperties(), KMR_state = {};
    Object.keys(KMR_PARTS).forEach(function (KMR_kind) {
      var KMR_prefix = KMR_PARTS[KMR_kind], KMR_count = KMR_props[KMR_prefix + '_COUNT'];
      var KMR_values = Object.create(null);
      if (KMR_count === undefined) {
        if (Object.keys(KMR_props).some(function (KMR_k) { return KMR_k.indexOf(KMR_prefix + '_') === 0; })) throw new Error('記録の数が分かりません');
      } else {
        if (!/^[1-9]\d*$/.test(KMR_count) || Number(KMR_count) > 10000) throw new Error('記録の数が正しくありません');
        for (var KMR_i = 0; KMR_i < Number(KMR_count); KMR_i++) {
          var KMR_part = JSON.parse(KMR_props[KMR_prefix + '_' + KMR_i]);
          KMR_validateMap(KMR_kind, KMR_part);
          Object.keys(KMR_part).forEach(function (KMR_k) {
            if (KMR_own(KMR_values, KMR_k)) throw new Error('記録が重なっています');
            KMR_values[KMR_k] = KMR_part[KMR_k];
          });
        }
      }
      // 既存のloadStateの列挙形式を保つ。保存はKMR_PARTSからaskedも明示して読む
      if (KMR_kind === 'asked') Object.defineProperty(KMR_state, KMR_kind, { value: KMR_values, writable: true });
      else KMR_state[KMR_kind] = KMR_values;
    });
    KMR_state.lastDone = KMR_props.KMR_LAST_DONE || '';
    if (KMR_state.lastDone && !KMR_ymd(KMR_state.lastDone)) throw new Error('済んだ日の形が正しくありません');
    return KMR_state;
  }

  /** 1つ8000バイト以内に分ける。各通の反映と、すべて送れた日の控えに使う */
  function KMR_saveLegacyState(KMR_state) {
    var KMR_newProps = {}, KMR_props = KMR_sp(), KMR_oldProps = KMR_props.getProperties();
    Object.keys(KMR_PARTS).forEach(function (KMR_kind) {
      var KMR_values = KMR_state[KMR_kind] || {}, KMR_prefix = KMR_PARTS[KMR_kind];
      KMR_validateMap(KMR_kind, KMR_values);
      var KMR_chunk = Object.create(null), KMR_index = 0;
      Object.keys(KMR_values).forEach(function (KMR_key) {
        KMR_chunk[KMR_key] = KMR_values[KMR_key];
        if (KMR_bytes(JSON.stringify(KMR_chunk)) <= 8000) return;
        delete KMR_chunk[KMR_key];
        if (!Object.keys(KMR_chunk).length) throw new Error('記録1件が大きすぎます');
        KMR_newProps[KMR_prefix + '_' + KMR_index++] = JSON.stringify(KMR_chunk);
        KMR_chunk = Object.create(null);
        KMR_chunk[KMR_key] = KMR_values[KMR_key];
        if (KMR_bytes(JSON.stringify(KMR_chunk)) > 8000) throw new Error('記録1件が大きすぎます');
      });
      KMR_newProps[KMR_prefix + '_' + KMR_index] = JSON.stringify(KMR_chunk);
      KMR_newProps[KMR_prefix + '_COUNT'] = String(KMR_index + 1);
    });
    if (KMR_state.lastDone && !KMR_ymd(KMR_state.lastDone)) throw new Error('済んだ日の形が正しくありません');
    KMR_newProps.KMR_LAST_DONE = KMR_state.lastDone || '';
    KMR_props.setProperties(KMR_newProps);
    Object.keys(KMR_oldProps).forEach(function (KMR_key) {
      var KMR_ownedPart = Object.keys(KMR_PARTS).some(function (KMR_kind) { return new RegExp('^' + KMR_PARTS[KMR_kind] + '_\\d+$').test(KMR_key); });
      if (KMR_ownedPart && !KMR_own(KMR_newProps, KMR_key)) KMR_props.deleteProperty(KMR_key);
    });
  }

  /** 全種類を1つにそろえて確かめる。askedは列挙できない記録からも読む */
  function KMR_statePayload(KMR_state) {
    if (!KMR_map(KMR_state)) throw new Error('記録の形が正しくありません');
    var KMR_payload = { schema: 1 };
    Object.keys(KMR_PARTS).forEach(function (KMR_kind) {
      var KMR_values = KMR_state[KMR_kind] === undefined ? {} : KMR_state[KMR_kind];
      KMR_validateMap(KMR_kind, KMR_values);
      KMR_payload[KMR_kind] = KMR_values;
    });
    if (KMR_state.lastDone !== '' && !KMR_ymd(KMR_state.lastDone)) throw new Error('済んだ日の形が正しくありません');
    KMR_payload.lastDone = KMR_state.lastDone;
    return KMR_payload;
  }
  function KMR_stateSum(KMR_text) {
    return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, KMR_text, Utilities.Charset.UTF_8).map(function (KMR_byte) {
      return ('0' + ((KMR_byte + 256) % 256).toString(16)).slice(-2);
    }).join('');
  }
  function KMR_stateHead(KMR_raw) {
    var KMR_head;
    try { KMR_head = JSON.parse(KMR_raw); } catch (KMR_e) { throw new Error('確定先が読めません'); }
    if (!KMR_map(KMR_head) || Object.keys(KMR_head).sort().join(',') !== 'bank,count,length,sum' ||
      ['A', 'B'].indexOf(KMR_head.bank) < 0 || !Number.isInteger(KMR_head.count) || KMR_head.count < 1 || KMR_head.count > 1000 ||
      !Number.isInteger(KMR_head.length) || KMR_head.length < 1 || KMR_head.length > 8000000 ||
      KMR_head.count !== Math.ceil(KMR_head.length / 8000) || typeof KMR_head.sum !== 'string' || !/^[0-9a-f]{64}$/.test(KMR_head.sum)) throw new Error('確定先の形が正しくありません');
    return KMR_head;
  }
  /** 確定先があれば、その組だけを読む。古い形への読み替えはしない */
  function KMR_loadState() {
    var KMR_props = KMR_sp().getProperties();
    if (!KMR_own(KMR_props, 'KMR_STATE_HEAD')) return KMR_loadLegacyState();
    var KMR_head = KMR_stateHead(KMR_props.KMR_STATE_HEAD), KMR_text = '';
    for (var KMR_i = 0; KMR_i < KMR_head.count; KMR_i++) {
      var KMR_part = KMR_props['KMR_STATE_' + KMR_head.bank + '_' + KMR_i];
      var KMR_length = Math.min(8000, KMR_head.length - KMR_i * 8000);
      if (typeof KMR_part !== 'string' || KMR_part.length !== KMR_length || /[^\x00-\x7f]/.test(KMR_part)) throw new Error('記録の番号か字数が正しくありません');
      KMR_text += KMR_part;
    }
    if (KMR_text.length !== KMR_head.length || KMR_stateSum(KMR_text) !== KMR_head.sum) throw new Error('記録の指紋が一致しません');
    var KMR_payload;
    try { KMR_payload = JSON.parse(KMR_text); } catch (KMR_e) { throw new Error('記録が読めません'); }
    if (!KMR_map(KMR_payload) || KMR_payload.schema !== 1 || Object.keys(KMR_payload).sort().join(',') !== 'asked,lastDone,notified,pendingAsks,pendingResets,schema,snapshot') throw new Error('記録の種類が正しくありません');
    KMR_statePayload(KMR_payload);
    var KMR_state = {};
    Object.keys(KMR_PARTS).forEach(function (KMR_kind) {
      if (KMR_kind === 'asked') Object.defineProperty(KMR_state, KMR_kind, { value: KMR_payload[KMR_kind], writable: true });
      else KMR_state[KMR_kind] = KMR_payload[KMR_kind];
    });
    KMR_state.lastDone = KMR_payload.lastDone;
    return KMR_state;
  }
  /** 全部を確かめ、反対の組を書き戻してから確定先を切り替える */
  function KMR_saveState(KMR_state) {
    var KMR_text = JSON.stringify(KMR_statePayload(KMR_state)).replace(/[^\x00-\x7f]/g, function (KMR_ch) {
      return '\\u' + ('0000' + KMR_ch.charCodeAt(0).toString(16)).slice(-4);
    });
    var KMR_count = Math.ceil(KMR_text.length / 8000);
    if (KMR_count < 1 || KMR_count > 1000) throw new Error('記録の分け数が上限を超えています');
    var KMR_props = KMR_sp(), KMR_old = KMR_props.getProperties();
    var KMR_bank = KMR_own(KMR_old, 'KMR_STATE_HEAD') && KMR_stateHead(KMR_old.KMR_STATE_HEAD).bank === 'A' ? 'B' : 'A';
    var KMR_new = {}, KMR_prefix = 'KMR_STATE_' + KMR_bank + '_';
    for (var KMR_i = 0; KMR_i < KMR_count; KMR_i++) KMR_new[KMR_prefix + KMR_i] = KMR_text.slice(KMR_i * 8000, (KMR_i + 1) * 8000);
    var KMR_sum = KMR_stateSum(KMR_text);
    KMR_props.setProperties(KMR_new);
    var KMR_read = KMR_props.getProperties();
    if (Object.keys(KMR_new).some(function (KMR_key) { return KMR_read[KMR_key] !== KMR_new[KMR_key]; })) throw new Error('記録の読み直しが一致しません');
    KMR_props.setProperty('KMR_STATE_HEAD', JSON.stringify({ bank: KMR_bank, count: KMR_count, length: KMR_text.length, sum: KMR_sum }));
    Object.keys(KMR_read).forEach(function (KMR_key) {
      if ((/^KMR_STATE_[AB]_\d+$/.test(KMR_key) && !KMR_own(KMR_new, KMR_key)) ||
        /^KMR_(SNAPSHOT|NOTIFIED|PENDING_RESETS|PENDING_ASKS|ASKED)_(\d+|COUNT)$/.test(KMR_key) || KMR_key === 'KMR_LAST_DONE') KMR_props.deleteProperty(KMR_key);
    });
  }

  function KMR_token() {
    var KMR_t = KMR_up().getProperty('TRM_AI_TOKEN');
    if (!KMR_t) throw new Error('AI業務通知の鍵がしまわれていません');
    return KMR_t;
  }
  /** 返事の本文や例外の文を、エラーの知らせに入れない */
  function KMR_api(KMR_method, KMR_path, KMR_body) {
    var KMR_opt = { method: KMR_method, headers: { 'X-ChatWorkToken': KMR_token() }, muteHttpExceptions: true };
    if (KMR_body !== undefined) KMR_opt.payload = { body: KMR_body };
    var KMR_res = UrlFetchApp.fetch(KMR_API + KMR_path, KMR_opt);
    var KMR_status = KMR_res.getResponseCode();
    if (KMR_status < 200 || KMR_status >= 300) throw new Error('Chatworkとのやりとりができませんでした');
    return JSON.parse(KMR_res.getContentText());
  }
  function KMR_accountId(KMR_id) {
    if (typeof KMR_id !== 'string' && !(typeof KMR_id === 'number' && Number.isSafeInteger(KMR_id))) return '';
    return /^[1-9]\d*$/.test(String(KMR_id)) ? String(KMR_id) : '';
  }
  function KMR_membersOf(KMR_room) {
    var KMR_members = KMR_api('get', '/rooms/' + KMR_room + '/members');
    if (!Array.isArray(KMR_members) || !KMR_members.length || KMR_members.some(function (KMR_m) { return !KMR_m || !KMR_accountId(KMR_m.account_id); })) {
      throw new Error('参加者の一覧が読めませんでした');
    }
    return KMR_members;
  }
  function KMR_readMembers() { return KMR_membersOf(KMR_ROOM_ID); }
  /** 一覧が空・読めない・認めていない人がいるときは、送ってよいとはみなさない */
  function KMR_checkMembers() {
    var KMR_approved;
    try {
      KMR_approved = JSON.parse(KMR_up().getProperty('KMR_APPROVED_MEMBERS'));
      if (!Array.isArray(KMR_approved) || !KMR_approved.length || KMR_approved.some(function (KMR_id) { return !KMR_accountId(KMR_id); })) throw new Error('一覧がありません');
    } catch (KMR_e) { return { ok: false, unknownCount: 0, reason: '認めた参加者の一覧がありません。顔ぶれを確かめてください' }; }
    try {
      var KMR_ids = KMR_approved.map(KMR_accountId);
      var KMR_unknown = KMR_readMembers().filter(function (KMR_m) { return KMR_ids.indexOf(KMR_accountId(KMR_m.account_id)) < 0; }).length;
      return { ok: !KMR_unknown, unknownCount: KMR_unknown,
        reason: KMR_unknown ? '認めていない参加者が' + KMR_unknown + '人います' : '' };
    } catch (KMR_e) { return { ok: false, unknownCount: 0, reason: '送り先の参加者が読めませんでした' }; }
  }
  function KMR_notifyError(KMR_reason) {
    try {
      var KMR_room = KMR_sp().getProperty('CHATWORK_ERROR_ROOM_ID') || KMR_ERROR_ROOM_ID;
      if (!KMR_accountId(KMR_room)) throw new Error('ルーム番号の形が正しくありません');
      KMR_api('post', '/rooms/' + KMR_room + '/messages', '【契約満了の知らせ】うまく動きませんでした：' + KMR_reason);
    } catch (KMR_e) {
      // 元の例外を付けない。鍵が無い場合も、Googleの失敗のメールにはこの文だけが出る
      throw new Error('【契約満了の知らせ】' + KMR_reason + '（鍵が無いか、エラーの知らせも送れませんでした）');
    }
    return KMR_log('エラーを知らせた');
  }
  function KMR_sheet(KMR_book, KMR_name) {
    var KMR_sh = KMR_book.getSheetByName(KMR_name);
    if (!KMR_sh) throw new Error('使う表が見つかりません');
    return KMR_sh;
  }
  function KMR_holidays(KMR_book) {
    var KMR_rows = KMR_sheet(KMR_book, '週次_設定').getDataRange().getDisplayValues();
    var KMR_row = KMR_rows.filter(function (KMR_r) { return String(KMR_r[0]).trim() === 'HOLIDAYS'; })[0];
    return KMR_row ? KMR_row[1] : '';
  }
  function KMR_readRecords(KMR_book) {
    var KMR_sh = KMR_sheet(KMR_book, '派遣スタッフマスタ'), KMR_width = KMR_sh.getLastColumn();
    var KMR_cols = KMR_CORE.findColumns(KMR_sh.getRange(3, 1, 1, KMR_width).getDisplayValues()[0]);
    var KMR_count = KMR_sh.getLastRow() - 3;
    if (KMR_count <= 0) return [];
    var KMR_range = KMR_sh.getRange(4, 1, KMR_count, KMR_width);
    return KMR_CORE.toRecords(KMR_range.getValues(), KMR_range.getDisplayValues(), KMR_cols, 4);
  }
  function KMR_uniqueActive(KMR_records) {
    var KMR_duplicates = KMR_CORE.duplicateCodes(KMR_records);
    return KMR_records.filter(function (KMR_r) {
      return KMR_r.status === '稼働中' && KMR_r.code && KMR_duplicates.indexOf(KMR_r.code) < 0 && KMR_r.endYmd;
    });
  }
  function KMR_attachPeople(KMR_items, KMR_people) {
    var KMR_out = [];
    KMR_CORE.groupBySm(KMR_items, KMR_people).forEach(function (KMR_g) {
      KMR_g.items.forEach(function (KMR_item) { KMR_out.push({ record: KMR_item.record || KMR_item, person: KMR_g.person }); });
    });
    return KMR_out;
  }

  /** 未送信の記録は「コード|満了日 → true」。名前は今の稼働中の行からだけ取る */
  function KMR_build(KMR_records, KMR_people, KMR_state, KMR_today, KMR_exclude) {
    var KMR_unique = KMR_uniqueActive(KMR_records), KMR_current = Object.create(null);
    KMR_unique.forEach(function (KMR_r) { KMR_current[KMR_r.code + '|' + KMR_r.endYmd] = KMR_r; });
    var KMR_asks = Object.assign(Object.create(null), KMR_state.pendingAsks);
    KMR_CORE.selectAsks(KMR_records, KMR_state.snapshot).forEach(function (KMR_item) { KMR_asks[KMR_item.record.code + '|' + KMR_item.record.endYmd] = true; });
    function KMR_noticeRecords(KMR_pending) {
      return Object.keys(KMR_pending).filter(function (KMR_k) { return KMR_own(KMR_current, KMR_k); }).map(function (KMR_k) { return KMR_current[KMR_k]; });
    }
    Object.keys(KMR_state.asked).forEach(function (KMR_k) { delete KMR_asks[KMR_k]; });
    function KMR_excluded(KMR_kind, KMR_item) {
      var KMR_r = KMR_item.record || KMR_item, KMR_key = KMR_r.code + '|' + KMR_r.endYmd;
      return KMR_exclude && KMR_exclude.items.some(function (KMR_t) { return KMR_t.kind === KMR_kind && KMR_t.key === KMR_key; });
    }
    var KMR_resets = KMR_attachPeople(KMR_noticeRecords(KMR_state.pendingResets), KMR_people).filter(function (KMR_t) { return !KMR_excluded('resets', KMR_t); });
    var KMR_askItems = KMR_attachPeople(KMR_noticeRecords(KMR_asks), KMR_people).filter(function (KMR_t) { return !KMR_excluded('asks', KMR_t); });
    var KMR_targets = KMR_CORE.selectMilestones(KMR_records, KMR_today, KMR_state.notified).filter(function (KMR_t) { return !KMR_excluded('targets', KMR_t); });
    var KMR_groups = KMR_CORE.groupBySm(KMR_targets, KMR_people);
    var KMR_units = KMR_CORE.messageUnits(KMR_groups, KMR_resets, KMR_askItems, KMR_SHEET_URL, KMR_today);
    return { units: KMR_units, targets: KMR_targets, resets: KMR_resets, asks: KMR_askItems,
      messages: KMR_units.map(function (KMR_u) { return KMR_u.body; }), pendingAsks: KMR_asks };
  }

  /** 送れた分だけ済みにする。読めない・行が決まらない未送信の知らせは残す */
  function KMR_nextState(KMR_state, KMR_records, KMR_built, KMR_today) {
    var KMR_next = {
      snapshot: Object.assign(Object.create(null), KMR_state.snapshot), notified: Object.assign(Object.create(null), KMR_state.notified),
      pendingResets: Object.assign(Object.create(null), KMR_state.pendingResets), pendingAsks: Object.assign(Object.create(null), KMR_built.pendingAsks), asked: Object.create(null), lastDone: KMR_today
    };
    // 今シートにあるコードの控えは作り直す。退職済や稼働中の重複行の満了日は使わない
    KMR_records.forEach(function (KMR_r) { delete KMR_next.snapshot[KMR_r.code]; });
    KMR_uniqueActive(KMR_records).forEach(function (KMR_r) { KMR_next.snapshot[KMR_r.code] = KMR_r.endYmd; });
    KMR_built.targets.forEach(function (KMR_t) { KMR_next.notified[KMR_t.record.code + '|' + KMR_t.record.endYmd] = KMR_t.milestone; });
    ['resets', 'asks'].forEach(function (KMR_kind) {
      KMR_built[KMR_kind].forEach(function (KMR_item) {
        delete KMR_next[KMR_kind === 'resets' ? 'pendingResets' : 'pendingAsks'][KMR_item.record.code + '|' + KMR_item.record.endYmd];
      });
    });
    Object.keys(KMR_PARTS).forEach(function (KMR_kind) {
      Object.keys(KMR_next[KMR_kind]).forEach(function (KMR_key) {
        var KMR_end = KMR_kind === 'snapshot' ? KMR_next.snapshot[KMR_key] : KMR_endOfKey(KMR_key);
        if (KMR_CORE.daysBetween(KMR_end, KMR_today) >= 60) delete KMR_next[KMR_kind][KMR_key];
      });
    });
    return KMR_next;
  }

  /** 編集の印にはコード・日付・時刻と引き継ぎの区別だけを残す */
  function KMR_readEditing() {
    var KMR_raw = KMR_sp().getProperty('KMR_EDITING');
    if (KMR_raw === null) return { checkedAt: 0, entries: {} };
    var KMR_mark = JSON.parse(KMR_raw);
    if (!KMR_map(KMR_mark) || Object.keys(KMR_mark).sort().join(',') !== 'checkedAt,entries' ||
        !Number.isSafeInteger(KMR_mark.checkedAt) || KMR_mark.checkedAt < 0 || !KMR_map(KMR_mark.entries)) throw new Error('編集の印が読めません');
    Object.keys(KMR_mark.entries).forEach(function (KMR_key) {
      var KMR_entry = KMR_mark.entries[KMR_key];
      if (KMR_key.lastIndexOf('|') <= 0 || !KMR_ymd(KMR_endOfKey(KMR_key)) || !KMR_map(KMR_entry) ||
          !KMR_ymd(KMR_entry.old) || !Number.isSafeInteger(KMR_entry.at) || KMR_entry.at < 0 ||
          Object.keys(KMR_entry).sort().join(',') !== (KMR_entry.handoff === true ? 'at,handoff,old,reason' : 'at,old') ||
          (KMR_entry.handoff === true && ['duplicate', 'unreadable'].indexOf(KMR_entry.reason) < 0)) throw new Error('編集の印が読めません');
    });
    return KMR_mark;
  }
  function KMR_writeEditing(KMR_mark) { KMR_sp().setProperty('KMR_EDITING', JSON.stringify(KMR_mark)); }
  /** 引き継ぎや拾い直しの知らせに失敗しても、ふだんの送りは続ける */
  function KMR_editingNotice(KMR_body) {
    try {
      var KMR_room = KMR_sp().getProperty('CHATWORK_ERROR_ROOM_ID') || KMR_ERROR_ROOM_ID;
      if (!KMR_accountId(KMR_room)) return false;
      KMR_api('post', '/rooms/' + KMR_room + '/messages', '【契約満了の知らせ】' + KMR_body);
      return true;
    } catch (KMR_e) { return false; }
  }
  function KMR_editingHandoff(KMR_code, KMR_reason) {
    return KMR_editingNotice(KMR_reason === 'unreadable' ?
      '満了日を直したときの印が読めないため、拾い直しを飛ばしました。確認欄が「未確認」の行と「戻しました」の知らせ（送れていないかもしれません）を確かめてください' :
      'スタッフコード ' + KMR_code + ' の稼働中の行が2つ以上あるため、満了日を直したときに途中で止まった分を拾い直せません。マスタの重なりを直し、確認欄と「戻しました」の知らせ（送れていないかもしれません）を確かめてください');
  }
  /** 控えも進めて保存してから印を片付ける。印をしまえない日は送る前に止める */
  function KMR_recoverEditing(KMR_book, KMR_records, KMR_state, KMR_runAt) {
    var KMR_mark;
    try { KMR_mark = KMR_readEditing(); }
    catch (KMR_e) {
      if (KMR_editingHandoff('', 'unreadable')) KMR_writeEditing({ checkedAt: KMR_runAt, entries: {} });
      return;
    }
    if (!Object.keys(KMR_mark.entries).length) return;
    // 氏名の空欄を含め、稼働中のコードはすべて数える
    var KMR_sh = KMR_sheet(KMR_book, '派遣スタッフマスタ'), KMR_width = KMR_sh.getLastColumn();
    var KMR_cols = KMR_CORE.findColumns(KMR_sh.getRange(3, 1, 1, KMR_width).getDisplayValues()[0]);
    var KMR_counts = Object.create(null), KMR_remaining = Object.create(null), KMR_n = 0;
    if (KMR_sh.getLastRow() > 3) KMR_sh.getRange(4, 1, KMR_sh.getLastRow() - 3, KMR_width).getDisplayValues().forEach(function (KMR_row) {
      var KMR_code = String(KMR_row[KMR_cols.code]).trim();
      if (String(KMR_row[KMR_cols.status]).trim() === '稼働中') KMR_counts[KMR_code] = (KMR_counts[KMR_code] || 0) + 1;
    });
    Object.keys(KMR_mark.entries).forEach(function (KMR_key) {
      var KMR_entry = KMR_mark.entries[KMR_key], KMR_code = KMR_key.slice(0, KMR_key.lastIndexOf('|'));
      if (KMR_entry.handoff === true) {
        if (!KMR_editingHandoff(KMR_code, KMR_entry.reason)) KMR_remaining[KMR_key] = KMR_entry;
        return;
      }
      if (KMR_entry.at < KMR_mark.checkedAt) return;
      if (KMR_counts[KMR_code] > 1) {
        if (!KMR_editingHandoff(KMR_code, 'duplicate')) KMR_remaining[KMR_key] = { old: KMR_entry.old, at: KMR_entry.at, handoff: true, reason: 'duplicate' };
        return;
      }
      if (KMR_counts[KMR_code] !== 1) return;
      var KMR_r = KMR_records.filter(function (KMR_item) { return KMR_item.status === '稼働中' && KMR_item.code === KMR_code; })[0];
      if (!KMR_r || !KMR_r.endYmd || KMR_state.snapshot[KMR_code] !== KMR_entry.old || KMR_r.endYmd === KMR_entry.old || KMR_r.ac !== '未確認') return;
      KMR_state.snapshot[KMR_code] = KMR_r.endYmd;
      KMR_state.pendingResets[KMR_code + '|' + KMR_r.endYmd] = true;
      KMR_n++;
    });
    if (KMR_n) KMR_saveState(KMR_state);
    KMR_writeEditing({ checkedAt: KMR_runAt, entries: KMR_remaining });
    if (KMR_n) KMR_editingNotice('満了日を直したときの処理が途中で止まっていた分を ' + KMR_n + ' 件拾い直しました（今日「戻しました」の知らせを送ります）');
  }

  /** 印は壊れていたら止める。例外や返事の本文は外へ出さない */
  function KMR_readSending() {
    var KMR_raw = KMR_sp().getProperty('KMR_SENDING');
    if (KMR_raw === null) return null;
    var KMR_marker = JSON.parse(KMR_raw);
    if (KMR_bytes(KMR_raw) > 8000 || !KMR_map(KMR_marker) || ['sending', 'applied'].indexOf(KMR_marker.status) < 0 ||
        !KMR_ymd(KMR_marker.day) || !Array.isArray(KMR_marker.items) || !KMR_marker.items.length ||
        Object.keys(KMR_marker).sort().join(',') !== 'day,items,status') throw new Error('送りの印が正しくありません');
    KMR_marker.items.forEach(function (KMR_t) {
      if (!KMR_map(KMR_t) || ['targets', 'resets', 'asks'].indexOf(KMR_t.kind) < 0 || typeof KMR_t.key !== 'string' ||
          KMR_t.key.indexOf('|') < 0 || !KMR_ymd(KMR_endOfKey(KMR_t.key)) ||
          Object.keys(KMR_t).sort().join(',') !== (KMR_t.kind === 'targets' ? 'key,kind,milestone' : 'key,kind') ||
          (KMR_t.kind === 'targets' && [45, 30, 14].indexOf(KMR_t.milestone) < 0)) throw new Error('送りの印の中身が正しくありません');
    });
    return KMR_marker;
  }
  /** 控えと済んだ日は進めない。集合への追加と削除だけなので再適用できる */
  function KMR_applySending(KMR_state, KMR_marker) {
    KMR_marker.items.forEach(function (KMR_t) {
      if (KMR_t.kind === 'targets') {
        var KMR_old = KMR_state.notified[KMR_t.key];
        KMR_state.notified[KMR_t.key] = KMR_old ? Math.min(KMR_old, KMR_t.milestone) : KMR_t.milestone;
      } else {
        delete KMR_state[KMR_t.kind === 'resets' ? 'pendingResets' : 'pendingAsks'][KMR_t.key];
        if (KMR_t.kind === 'asks') KMR_state.asked[KMR_t.key] = true;
      }
    });
  }
  function KMR_writeSending(KMR_marker) { KMR_sp().setProperty('KMR_SENDING', JSON.stringify(KMR_marker)); }
  function KMR_warnSending(KMR_marker) {
    try {
      KMR_notifyError('送れたか分からない知らせがあります。送り直しません。ルームで確かめてください（' + KMR_marker.items.length + '件）');
    } catch (KMR_e) {
      var KMR_error = new Error('送れたか分からない知らせの警告を送れませんでした。送り直しません（' + KMR_marker.items.length + '件）');
      KMR_error.KMR_warningFailed = true;
      throw KMR_error;
    }
    KMR_sp().deleteProperty('KMR_SENDING');
  }
  function KMR_cleanupSending(KMR_state, KMR_marker) {
    if (KMR_marker.status === 'sending') {
      KMR_applySending(KMR_state, KMR_marker);
      KMR_saveState(KMR_state);
      KMR_marker.status = 'applied';
      KMR_writeSending(KMR_marker);
    }
    KMR_warnSending(KMR_marker);
  }
  /** 毎朝専用のPOST。429だけを送り直せる結果とする */
  function KMR_postMessage(KMR_body) {
    var KMR_opt = { method: 'post', headers: { 'X-ChatWorkToken': KMR_token() }, muteHttpExceptions: true, payload: { body: KMR_body } };
    try {
      var KMR_res = UrlFetchApp.fetch(KMR_API + '/rooms/' + KMR_ROOM_ID + '/messages', KMR_opt), KMR_status = KMR_res.getResponseCode();
      if (KMR_status === 429) return 'retry';
      if (KMR_status >= 200 && KMR_status < 300) {
        var KMR_reply = JSON.parse(KMR_res.getContentText());
        if (KMR_reply && KMR_accountId(KMR_reply.message_id)) return 'sent';
      }
    } catch (KMR_e) { return 'unknown'; }
    return 'unknown';
  }
  function KMR_buildReason(KMR_error, KMR_fallback) {
    if (KMR_error.KMR_people) return '週次_担当者の表で、担当者が1つに決まりません（同じ名前・部長の数・番号の形）';
    if (KMR_error.KMR_duplicates) return '同じ印が2つ以上の文に入っています（' + KMR_error.KMR_duplicates + '件）。送りません';
    if (KMR_error.KMR_size) return '1件の文面か印が上限を超えています（1件）。送りません';
    return KMR_fallback;
  }
  function KMR_runUnlocked(KMR_today) {
    var KMR_runAt = Date.now();
    var KMR_reason = '控えと記録か、送りの印が読めませんでした';
    try {
      var KMR_state = KMR_loadState(), KMR_marker = KMR_readSending();
      // 今日が済みでも、前回の警告と消去を先に終える
      if (KMR_marker) {
        KMR_reason = '前の回の送りの印を片付けられませんでした。送り直しません';
        KMR_cleanupSending(KMR_state, KMR_marker);
      }
      if (KMR_state.lastDone === KMR_today) return KMR_log('今日は済み');
      KMR_reason = '会社の休みの表が読めませんでした';
      var KMR_book = SpreadsheetApp.openById(KMR_BOOK_ID);
      var KMR_day = KMR_CORE.sendDay(KMR_today, KMR_holidays(KMR_book));
      if (!KMR_day.send) return KMR_log('送らない日：' + KMR_day.reason);
      var KMR_check = KMR_checkMembers();
      if (!KMR_check.ok) { KMR_reason = KMR_check.reason; throw new Error('送り先を確かめられませんでした'); }
      KMR_reason = 'マスタの見出しが無いか、重なっているか、行が読めませんでした';
      var KMR_records = KMR_readRecords(KMR_book);
      KMR_reason = '途中で止まった編集の印か、拾い直した記録をしまえませんでした';
      KMR_recoverEditing(KMR_book, KMR_records, KMR_state, KMR_runAt);
      KMR_reason = '週次_担当者の表が読めないか、有効な送り先がありません';
      var KMR_people = KMR_CORE.parsePeople(KMR_sheet(KMR_book, '週次_担当者').getDataRange().getDisplayValues());
      KMR_reason = '文面か印を組み立てられませんでした';
      var KMR_built = KMR_build(KMR_records, KMR_people, KMR_state, KMR_today);
      KMR_reason = '送信後の記録を作れませんでした';
      var KMR_next = KMR_nextState(KMR_state, KMR_records, KMR_built, KMR_today);
      for (var KMR_i = 0; KMR_i < KMR_built.units.length; KMR_i++) {
        KMR_check = KMR_checkMembers();
        if (!KMR_check.ok) { KMR_reason = KMR_check.reason; throw new Error('送り先を確かめられませんでした'); }
        var KMR_unit = KMR_built.units[KMR_i];
        KMR_reason = '送る前の印をしまえませんでした';
        KMR_writeSending(KMR_unit.marker);
        KMR_reason = 'Chatworkに送れませんでした';
        var KMR_result = KMR_postMessage(KMR_unit.body);
        if (KMR_result === 'retry') {
          KMR_sp().deleteProperty('KMR_SENDING');
          KMR_reason = 'Chatworkが混み合っています。残りは次の送る日に送ります';
          throw new Error('送りを止めます');
        }
        KMR_reason = '送信後の記録をしまえませんでした。送り直しません';
        KMR_applySending(KMR_state, KMR_unit.marker);
        if (KMR_result === 'unknown') {
          KMR_saveState(KMR_state);
          KMR_unit.marker.status = 'applied';
          KMR_writeSending(KMR_unit.marker);
          KMR_reason = '送れたか分からない知らせの警告か印の消去ができませんでした。送り直しません';
          KMR_warnSending(KMR_unit.marker);
          return KMR_log('送れたか分からない知らせを反映しました');
        }
        // 最後だけは、控えを作り直す保存と一緒にする
        KMR_saveState(KMR_i === KMR_built.units.length - 1 ? KMR_next : KMR_state);
        KMR_sp().deleteProperty('KMR_SENDING');
      }
      if (!KMR_built.units.length) { KMR_reason = '控えと済んだ日をしまえませんでした'; KMR_saveState(KMR_next); }
      return KMR_log(KMR_built.units.length ? '送った：' + KMR_built.units.length + '通' : '対象なし');
    } catch (KMR_e) {
      if (KMR_e.KMR_warningFailed) throw KMR_e;
      return KMR_notifyError(KMR_buildReason(KMR_e, KMR_reason));
    }
  }
  function KMR_run() {
    var KMR_today = KMR_CORE.parseDate(new Date()), KMR_day = KMR_CORE.sendDay(KMR_today, '');
    if (!KMR_day.send) return KMR_log('送らない日：' + KMR_day.reason);
    var KMR_lock = LockService.getUserLock();
    if (!KMR_lock.tryLock(30000)) return KMR_notifyError('ほかの動きが終わらず、今日の分を確かめられませんでした');
    try { return KMR_runUnlocked(KMR_today); } finally { KMR_lock.releaseLock(); }
  }

  /** 満了日を1セル直したときだけ、同じ行の確認欄を戻す */
  function KMR_onEdit(KMR_e) {
    if (!KMR_e || !KMR_e.range) return;
    var KMR_range = KMR_e.range, KMR_sh, KMR_row, KMR_column, KMR_old, KMR_new;
    try {
      if (KMR_range.getNumRows() !== 1 || KMR_range.getNumColumns() !== 1) return;
      KMR_sh = KMR_range.getSheet();
      KMR_row = KMR_range.getRow();
      KMR_column = KMR_range.getColumn();
      if (KMR_sh.getName() !== '派遣スタッフマスタ' || KMR_row < 4) return;
      // 別の欄の編集では、記録も札も使わない
      var KMR_header = String(KMR_sh.getRange(3, KMR_column).getValue()).replace(/\s+/g, '');
      if (KMR_header !== '契約満了日') return;
      KMR_old = KMR_CORE.parseDate(KMR_e.oldValue);
      KMR_new = KMR_CORE.parseDate(KMR_e.value);
      if (!KMR_old || !KMR_new) return KMR_log('前か新しい値が日付として読めないので、確認欄は戻しませんでした');
      if (KMR_old === KMR_new) return;
    } catch (KMR_error) { return KMR_notifyError('編集した場所と見出しが読めませんでした'); }

    var KMR_lock;
    try {
      KMR_lock = LockService.getUserLock();
      if (!KMR_lock.tryLock(30000)) return KMR_log('ほかの動きが終わらず札が取れなかったので、確認欄は戻しませんでした');
    } catch (KMR_error) { return KMR_log('札が取れなかったので、確認欄は戻しませんでした'); }

    var KMR_reason = 'マスタの見出しが無いか、重なっているか、読めませんでした';
    try {
      // 札を取ったあとに、イベントのシートの見出しを読み直す
      var KMR_width = KMR_sh.getLastColumn();
      var KMR_cols = KMR_CORE.findColumns(KMR_sh.getRange(3, 1, 1, KMR_width).getDisplayValues()[0]);
      if (KMR_cols.end + 1 !== KMR_column) return;
      KMR_reason = '編集した行と稼働中のコードが読めませんでした';
      var KMR_count = KMR_sh.getLastRow() - 3;
      if (KMR_row > KMR_sh.getLastRow() || KMR_count <= 0) return;
      var KMR_rows = KMR_sh.getRange(4, 1, KMR_count, KMR_width).getDisplayValues();
      var KMR_current = KMR_rows[KMR_row - 4];
      var KMR_code = String(KMR_current[KMR_cols.code]).trim();
      if (String(KMR_current[KMR_cols.status]).trim() !== '稼働中' || !KMR_code) return;
      // 氏名が空でも稼働中の行は数える。退職済の行は数えない
      var KMR_same = KMR_rows.filter(function (KMR_r) {
        return String(KMR_r[KMR_cols.status]).trim() === '稼働中' && String(KMR_r[KMR_cols.code]).trim() === KMR_code;
      }).length;
      if (KMR_same !== 1) return;
      KMR_reason = '控えと記録が読めませんでした';
      var KMR_state = KMR_loadState();
      if (!KMR_own(KMR_state.snapshot, KMR_code) || KMR_state.snapshot[KMR_code] !== KMR_old) return;

      KMR_reason = '書く前に同じ行を確かめられませんでした';
      var KMR_live = KMR_sh.getRange(KMR_row, 1, 1, KMR_width).getDisplayValues()[0];
      if (String(KMR_live[KMR_cols.status]).trim() !== '稼働中' || String(KMR_live[KMR_cols.code]).trim() !== KMR_code) return;
      // 処理待ちの間にさらに日付が変わっていたら、古いイベントで戻さない
      if (KMR_CORE.parseDate(KMR_sh.getRange(KMR_row, KMR_column).getValue()) !== KMR_new) return;
      var KMR_acRange = KMR_sh.getRange(KMR_row, KMR_cols.ac + 1);
      var KMR_ac = String(KMR_acRange.getValue()).trim();
      var KMR_reset = ['更新する', '更新しない（終了）', '先方と相談中', '本人と相談中'].indexOf(KMR_ac) >= 0;
      if (!KMR_reset && KMR_ac !== '' && KMR_ac !== '未確認') return KMR_log('確認欄が選択肢にない値なので、戻しませんでした');
      var KMR_editing, KMR_editKey = KMR_code + '|' + KMR_new;
      if (KMR_reset) {
        KMR_reason = '満了日を直す前の編集の印を読めないか、しまえませんでした';
        KMR_editing = KMR_readEditing();
        KMR_editing.entries[KMR_editKey] = { old: KMR_old, at: Date.now() };
        KMR_writeEditing(KMR_editing);
        KMR_reason = 'AC列の契約更新の確認に書けませんでした';
        // マスタへの書き込みは、この1セルだけ
        KMR_acRange.setValue('未確認');
      }
      KMR_state.snapshot[KMR_code] = KMR_new;
      if (KMR_reset) KMR_state.pendingResets[KMR_code + '|' + KMR_new] = true;
      // 空・未確認でも控えは進める。あとから選んだ答えを翌朝聞き直さないため
      KMR_reason = '満了日を直したあとの記録をしまえませんでした';
      KMR_saveState(KMR_state);
      if (KMR_reset) {
        try { delete KMR_editing.entries[KMR_editKey]; KMR_writeEditing(KMR_editing); }
        catch (KMR_e) { KMR_log('編集の印が残りました。次の毎朝の知らせで確かめます'); }
      }
      return KMR_log(KMR_reset ? '確認欄を未確認に戻し、知らせを残しました' : '確認欄には書かず、満了日の控えを直しました');
    } catch (KMR_error) { return KMR_notifyError(KMR_reason); }
    finally { KMR_lock.releaseLock(); }
  }

  /** 鍵と認めた一覧を持つアカウントでだけ、承認・開始を行う */
  function KMR_requireOperator() {
    var KMR_email;
    try { KMR_email = Session.getEffectiveUser().getEmail().split('@'); }
    catch (KMR_e) { throw new Error('実行するアカウントを確かめられませんでした。m44468008で実行してください'); }
    if (KMR_email[0] !== 'm44468008' || KMR_email[1] !== 'gmail.com') throw new Error('m44468008のアカウントで実行してください');
  }
  /** 毎朝・編集時と同じ札を使い、記録と予約を取り合わない */
  function KMR_controlLocked(KMR_work) {
    var KMR_lock;
    try {
      KMR_lock = LockService.getUserLock();
      if (!KMR_lock.tryLock(30000)) throw new Error('札が取れませんでした');
    } catch (KMR_e) { throw new Error('ほかの動きが終わらず、札が取れませんでした。あとでもう一度実行してください'); }
    try { return KMR_work(); } finally { KMR_lock.releaseLock(); }
  }
  function KMR_hasAi(KMR_members) {
    return KMR_members.some(function (KMR_m) { return KMR_accountId(KMR_m.account_id) === KMR_AI_ACCOUNT_ID; });
  }

  /** previewで顔ぶれを見て「よい」と言ってもらったあとだけ、手で実行する */
  function KMR_approveMembers() {
    KMR_requireOperator();
    return KMR_controlLocked(function () {
      var KMR_reason = '送り先の参加者が読めないか、AI業務通知が入っていません';
      try {
        var KMR_members = KMR_readMembers();
        if (!KMR_hasAi(KMR_members)) throw new Error('AI業務通知がいません');
        var KMR_ids = [];
        KMR_members.forEach(function (KMR_m) {
          var KMR_id = KMR_accountId(KMR_m.account_id);
          if (KMR_ids.indexOf(KMR_id) < 0) KMR_ids.push(KMR_id);
        });
        KMR_reason = '認めた参加者の一覧をしまえませんでした';
        KMR_up().setProperty('KMR_APPROVED_MEMBERS', JSON.stringify(KMR_ids));
        var KMR_lines = ['送り先の今の参加者を、認めた一覧としてしまいました（ルーム ' + KMR_ROOM_ID + '）'];
        KMR_members.forEach(function (KMR_m) { KMR_lines.push(KMR_accountId(KMR_m.account_id) + ' ' + (typeof KMR_m.name === 'string' ? KMR_m.name : '表示名なし')); });
        return KMR_log(KMR_lines.join('\n'));
      } catch (KMR_e) { throw new Error('【契約満了の知らせ】' + KMR_reason); }
    });
  }

  /** 開始の控え用。氏名が空の行も含め、稼働中の重複を数える。名前は使わない */
  function KMR_startRecords(KMR_book) {
    var KMR_sh = KMR_sheet(KMR_book, '派遣スタッフマスタ'), KMR_width = KMR_sh.getLastColumn();
    var KMR_cols = KMR_CORE.findColumns(KMR_sh.getRange(3, 1, 1, KMR_width).getDisplayValues()[0]);
    var KMR_count = KMR_sh.getLastRow() - 3;
    if (KMR_count <= 0) return [];
    var KMR_range = KMR_sh.getRange(4, 1, KMR_count, KMR_width);
    var KMR_values = KMR_range.getValues(), KMR_displays = KMR_range.getDisplayValues();
    return KMR_values.map(function (KMR_v, KMR_i) {
      var KMR_d = KMR_displays[KMR_i];
      return { status: String(KMR_d[KMR_cols.status]).trim(), code: String(KMR_d[KMR_cols.code]).trim(),
        endYmd: KMR_CORE.parseDate(KMR_v[KMR_cols.end]), planned: String(KMR_d[KMR_cols.planned]).trim(), ac: String(KMR_d[KMR_cols.ac]).trim() };
    });
  }
  function KMR_removeTriggers() {
    var KMR_n = 0;
    ScriptApp.getProjectTriggers().forEach(function (KMR_t) {
      var KMR_handler = KMR_t.getHandlerFunction();
      if (KMR_handler === 'KMR_run' || KMR_handler === 'KMR_onEdit') { ScriptApp.deleteTrigger(KMR_t); KMR_n++; }
    });
    return KMR_n;
  }

  /** すべて確かめてから記録と予約を作る。この日は送らない */
  function KMR_start() {
    KMR_requireOperator();
    return KMR_controlLocked(function () {
      var KMR_reason = '鍵が無いか、AI業務通知の鍵ではありません';
      try {
        KMR_token();
        var KMR_me = KMR_api('get', '/me');
        if (!KMR_me || KMR_accountId(KMR_me.account_id) !== KMR_AI_ACCOUNT_ID) throw new Error('鍵の持ち主が違います');
        KMR_reason = '送り先の参加者が読めないか、AI業務通知が入っていません';
        if (!KMR_hasAi(KMR_readMembers())) throw new Error('送り先にAI業務通知がいません');
        KMR_reason = 'エラーのルームが読めないか、AI業務通知が入っていません';
        var KMR_errorRoom = KMR_sp().getProperty('CHATWORK_ERROR_ROOM_ID') || KMR_ERROR_ROOM_ID;
        if (!KMR_accountId(KMR_errorRoom) || !KMR_hasAi(KMR_membersOf(KMR_errorRoom))) throw new Error('エラーの送り先を確かめられません');
        KMR_reason = '稼働人数管理のスプレッドシートで実行してください';
        var KMR_book = SpreadsheetApp.getActive();
        if (!KMR_book || KMR_book.getId() !== KMR_BOOK_ID) throw new Error('表が違います');
        KMR_reason = 'マスタの見出しが無いか、重なっているか、行が読めませんでした';
        var KMR_records = KMR_startRecords(KMR_book);
        KMR_reason = '控えと記録が読めませんでした';
        var KMR_state = KMR_loadState();
        var KMR_started = KMR_sp().getProperty('KMR_STATE_HEAD') !== null || KMR_sp().getProperty('KMR_SNAPSHOT_COUNT') !== null || !!KMR_state.lastDone ||
          Object.keys(KMR_PARTS).some(function (KMR_kind) { return Object.keys(KMR_state[KMR_kind]).length > 0; });
        if (KMR_started) { KMR_reason = '再開は KMR_resume を使ってください'; throw new Error('開始済みです'); }
        var KMR_today = KMR_CORE.parseDate(new Date());
        var KMR_snapshot = Object.create(null);
        KMR_uniqueActive(KMR_records).forEach(function (KMR_r) { KMR_snapshot[KMR_r.code] = KMR_r.endYmd; });
        KMR_state.snapshot = KMR_snapshot;
        KMR_state.asked = Object.create(null);
        KMR_state.notified = KMR_CORE.baselineNotified(KMR_records, KMR_today);
        KMR_state.lastDone = KMR_today;
        var KMR_check = KMR_checkMembers();
        if (!KMR_check.ok) { KMR_reason = KMR_check.reason; throw new Error('顔ぶれを確かめられません'); }
        // ここまでの確認に失敗しても、記録と前の予約には一切触れない
        KMR_reason = '開始の記録をしまえませんでした';
        KMR_saveState(KMR_state);
        KMR_reason = '予約を作れませんでした。予約の画面を確かめてください';
        KMR_removeTriggers();
        ScriptApp.newTrigger('KMR_run').timeBased().everyDays(1).atHour(9).inTimezone('Asia/Tokyo').create();
        ScriptApp.newTrigger('KMR_onEdit').forSpreadsheet(KMR_book).onEdit().create();
        return KMR_log('予約を2つ作りました（毎日9時台と、満了日を1セル直したとき）。今日は送らず、次の平日から確かめます');
      } catch (KMR_e) { throw new Error('【契約満了の知らせ】' + KMR_reason); }
    });
  }
  /** 確かめたあと予約だけを作り直す。記録・印・マスタには書かない */
  function KMR_resume() {
    KMR_requireOperator();
    return KMR_controlLocked(function () {
      var KMR_reason = '鍵が無いか、AI業務通知の鍵ではありません';
      try {
        KMR_token();
        var KMR_me = KMR_api('get', '/me');
        if (!KMR_me || KMR_accountId(KMR_me.account_id) !== KMR_AI_ACCOUNT_ID) throw new Error('鍵の持ち主が違います');
        KMR_reason = '送り先の参加者が読めないか、AI業務通知が入っていません';
        if (!KMR_hasAi(KMR_readMembers())) throw new Error('送り先にAI業務通知がいません');
        KMR_reason = 'エラーのルームが読めないか、AI業務通知が入っていません';
        var KMR_errorRoom = KMR_sp().getProperty('CHATWORK_ERROR_ROOM_ID') || KMR_ERROR_ROOM_ID;
        if (!KMR_accountId(KMR_errorRoom) || !KMR_hasAi(KMR_membersOf(KMR_errorRoom))) throw new Error('エラーの送り先を確かめられません');
        KMR_reason = '稼働人数管理のスプレッドシートで実行してください';
        var KMR_book = SpreadsheetApp.getActive();
        if (!KMR_book || KMR_book.getId() !== KMR_BOOK_ID) throw new Error('表が違います');
        KMR_reason = 'マスタの見出しが無いか、重なっているか、行が読めませんでした';
        KMR_startRecords(KMR_book);
        var KMR_check = KMR_checkMembers();
        if (!KMR_check.ok) { KMR_reason = KMR_check.reason; throw new Error('顔ぶれを確かめられません'); }
        KMR_reason = '控えと記録が読めませんでした';
        var KMR_state = KMR_loadState();
        if (!KMR_state.lastDone) { KMR_reason = '初めて始めるときは KMR_start を使ってください'; throw new Error('済んだ日がありません'); }
        KMR_reason = '送りの印が読めませんでした';
        KMR_readSending();
        // すべての確認が通るまで、前の予約にも触れない
        KMR_reason = '予約を作れませんでした。もう一度 KMR_resume を動かしてください';
        KMR_removeTriggers();
        ScriptApp.newTrigger('KMR_run').timeBased().everyDays(1).atHour(9).inTimezone('Asia/Tokyo').create();
        ScriptApp.newTrigger('KMR_onEdit').forSpreadsheet(KMR_book).onEdit().create();
        return KMR_log('予約を2つ作りました（毎日9時台と、満了日を1セル直したとき）。記録と印は変えていません');
      } catch (KMR_e) { throw new Error('【契約満了の知らせ】' + KMR_reason); }
    });
  }
  /** このアカウントのKMRの予約だけを消す。記録と認めた一覧は残す */
  function KMR_stop() {
    return KMR_controlLocked(function () {
      try { return KMR_log('止めました（予約を ' + KMR_removeTriggers() + ' 件消しました。記録は残しています）'); }
      catch (KMR_e) { throw new Error('【契約満了の知らせ】予約を消せませんでした。予約の画面を確かめてください'); }
    });
  }

  /** 戻す準備も毎朝・編集時と同じ札の中で行う。件数以外は出さない */
  function KMR_rollbackPrepare() {
    KMR_requireOperator();
    return KMR_controlLocked(function () {
      var KMR_reason = '新しい記録が読めませんでした';
      try {
        if (KMR_sp().getProperty('KMR_STATE_HEAD') === null) throw new Error('確定先がありません');
        var KMR_state = KMR_loadState();
        KMR_reason = '途中で止まった編集の印があります。次の毎朝の知らせのあとで準備してください';
        if (Object.keys(KMR_readEditing().entries).length) throw new Error('編集の印があります');
        KMR_reason = '一致しません';
        KMR_saveLegacyState(KMR_state);
        var KMR_legacy = KMR_loadLegacyState();
        var KMR_equal = Object.keys(KMR_PARTS).every(function (KMR_kind) {
          var KMR_a = KMR_state[KMR_kind], KMR_b = KMR_legacy[KMR_kind];
          return Object.keys(KMR_a).length === Object.keys(KMR_b).length && Object.keys(KMR_a).every(function (KMR_key) {
            return KMR_own(KMR_b, KMR_key) && KMR_a[KMR_key] === KMR_b[KMR_key];
          });
        });
        if (!KMR_equal || KMR_state.lastDone !== KMR_legacy.lastDone) throw new Error('一致しません');
        KMR_reason = '予約を消せませんでした';
        KMR_removeTriggers();
        KMR_reason = '確定先を消せませんでした';
        KMR_sp().deleteProperty('KMR_STATE_HEAD');
        var KMR_cleanupNotice = '';
        try {
          Object.keys(KMR_sp().getProperties()).forEach(function (KMR_key) {
            if (/^KMR_STATE_[AB]_\d+$/.test(KMR_key)) KMR_sp().deleteProperty(KMR_key);
          });
        } catch (KMR_e) { KMR_cleanupNotice = '\n番号の片付けは途中で止まりましたが、戻し先を貼って KMR_resume へ進めます'; }
        return KMR_log('一致しました（控え ' + Object.keys(KMR_state.snapshot).length + ' 件、知らせ済み ' + Object.keys(KMR_state.notified).length +
          ' 件、未送信 ' + (Object.keys(KMR_state.pendingResets).length + Object.keys(KMR_state.pendingAsks).length) + ' 件、聞き直し済み ' + Object.keys(KMR_state.asked).length + ' 件）' + KMR_cleanupNotice);
      } catch (KMR_e) { throw new Error(KMR_reason); }
    });
  }

  /** 顔ぶれを認める前にも使える。送信・書き込み・記録の変更はしない */
  function KMR_preview() {
    var KMR_lines = ['契約満了の知らせ ' + KMR_VERSION + '（ためし。送っていません）'];
    var KMR_today = KMR_CORE.parseDate(new Date());
    try {
      var KMR_editing = KMR_readEditing(), KMR_entries = Object.keys(KMR_editing.entries);
      var KMR_handoffs = KMR_entries.filter(function (KMR_key) { return KMR_editing.entries[KMR_key].handoff === true; }).length;
      KMR_lines.push('編集の印：ふつうの件 ' + (KMR_entries.length - KMR_handoffs) + ' 件、引き継ぎ待ち ' + KMR_handoffs + ' 件');
    } catch (KMR_e) { KMR_lines.push('編集の印：読めない'); }
    KMR_lines.push('今日：' + KMR_today, '送り先：ルーム ' + KMR_ROOM_ID);
    try {
      var KMR_members = KMR_readMembers();
      KMR_lines.push('送り先の今の参加者：');
      KMR_members.forEach(function (KMR_m) { KMR_lines.push(KMR_accountId(KMR_m.account_id) + ' ' + (typeof KMR_m.name === 'string' ? KMR_m.name : '表示名なし')); });
    } catch (KMR_e) { KMR_lines.push('送り先の参加者が読めませんでした'); }
    try {
      var KMR_book = SpreadsheetApp.openById(KMR_BOOK_ID), KMR_day = KMR_CORE.sendDay(KMR_today, KMR_holidays(KMR_book));
      if (!KMR_day.send) KMR_lines.push('本番では送らない日：' + KMR_day.reason);
      var KMR_state = KMR_loadState(), KMR_marker = KMR_readSending();
      if (KMR_marker) KMR_lines.push('前の回の送れたか分からない知らせ ' + KMR_marker.items.length + ' 件（送り直しません）');
      if (KMR_state.lastDone === KMR_today) KMR_lines.push('今日の分はもう済んでいます');
      var KMR_records = KMR_readRecords(KMR_book), KMR_dup = KMR_CORE.duplicateCodes(KMR_records);
      var KMR_dupRows = KMR_records.filter(function (KMR_r) { return KMR_r.status === '稼働中' && KMR_dup.indexOf(KMR_r.code) >= 0; }).length;
      KMR_lines.push('同じコードの稼働中の行：' + KMR_dupRows + '行（' + KMR_dup.length + 'コード）', '空のコードの稼働中の行：' + KMR_CORE.countEmptyCodes(KMR_records) + '行');
      var KMR_people = KMR_CORE.parsePeople(KMR_sheet(KMR_book, '週次_担当者').getDataRange().getDisplayValues());
      var KMR_built = KMR_build(KMR_records, KMR_people, KMR_state, KMR_today, KMR_marker);
      if (!KMR_built.messages.length) KMR_lines.push('対象：なし');
      KMR_built.messages.forEach(function (KMR_message, KMR_i) { KMR_lines.push('----- 文面 ' + (KMR_i + 1) + ' -----', KMR_message); });
    } catch (KMR_e) { KMR_lines.push(KMR_buildReason(KMR_e, '文面を作れませんでした。見出し・担当者の表・記録を確かめてください')); }
    return KMR_log(KMR_lines.join('\n'));
  }

  /** 毎月専用の記録。月ごとの計画には番号と状態だけを残す */
  function KMR_monthlyValidateState(KMR_state) {
    if (!KMR_map(KMR_state)) throw new Error('毎月の記録の形が正しくありません');
    Object.keys(KMR_state).forEach(function (KMR_month) {
      KMR_CORE.monthlySecondFriday(KMR_month);
      var KMR_plan = KMR_state[KMR_month], KMR_people = Object.create(null);
      if (!KMR_map(KMR_plan)) throw new Error('毎月の計画の形が正しくありません');
      Object.keys(KMR_plan).forEach(function (KMR_key) {
        var KMR_match = KMR_key.match(/^(\d{4}-\d{2})\|([1-9]\d*)\|([1-9]\d*)\/([1-9]\d*)$/), KMR_v = KMR_plan[KMR_key];
        if (!KMR_match || KMR_match[1] !== KMR_month || !KMR_map(KMR_v) ||
          ['planned', 'sending', 'sent', 'retry', 'unknown'].indexOf(KMR_v.status) < 0 ||
          Object.keys(KMR_v).some(function (KMR_k) { return ['status', 'taskIds', 'attemptDay'].indexOf(KMR_k) < 0; })) throw new Error('毎月の単位の形が正しくありません');
        if (KMR_v.attemptDay !== undefined && (!KMR_ymd(KMR_v.attemptDay) || KMR_v.attemptDay.slice(0, 7) !== KMR_month)) throw new Error('毎月の試行日が正しくありません');
        if (KMR_v.status === 'sent' || KMR_v.taskIds !== undefined) {
          if (!Array.isArray(KMR_v.taskIds) || !KMR_v.taskIds.length || KMR_v.taskIds.some(function (KMR_id) { return !KMR_accountId(KMR_id); })) throw new Error('毎月のタスク番号が正しくありません');
        }
        var KMR_part = Number(KMR_match[3]), KMR_total = Number(KMR_match[4]), KMR_id = KMR_match[2];
        if (!Number.isSafeInteger(KMR_total) || KMR_total > 20 || KMR_part > KMR_total) throw new Error('毎月の部分数が正しくありません');
        if (!KMR_people[KMR_id]) KMR_people[KMR_id] = { total: KMR_total, count: 0 };
        if (KMR_people[KMR_id].total !== KMR_total) throw new Error('毎月の部分数がそろっていません');
        KMR_people[KMR_id].count++;
      });
      if (Object.keys(KMR_plan).length > 20 || Object.keys(KMR_people).some(function (KMR_id) { return KMR_people[KMR_id].count !== KMR_people[KMR_id].total; })) throw new Error('毎月の計画がそろっていません');
    });
  }

  /** 確定先だけを読む。途中の保存を空の記録とみなして送り直さない */
  function KMR_monthlyLoadState() {
    var KMR_props = KMR_sp().getProperties(), KMR_raw = KMR_props.KMR_MONTHLY_SENT_HEAD;
    if (KMR_raw === undefined) {
      if (Object.keys(KMR_props).some(function (KMR_k) { return KMR_k.indexOf('KMR_MONTHLY_') === 0; })) throw new Error('毎月の記録が確定していません');
      return {};
    }
    var KMR_head = JSON.parse(KMR_raw);
    if (!KMR_head || ['A', 'B'].indexOf(KMR_head.bank) < 0 || !Number.isSafeInteger(KMR_head.count) || KMR_head.count < 1 || KMR_head.count > 1000) throw new Error('毎月の記録の数が正しくありません');
    var KMR_text = '';
    for (var KMR_i = 0; KMR_i < KMR_head.count; KMR_i++) {
      var KMR_chunk = KMR_props['KMR_MONTHLY_SENT_' + KMR_head.bank + '_' + KMR_i];
      if (typeof KMR_chunk !== 'string' || KMR_bytes(KMR_chunk) > 8000) throw new Error('毎月の記録の一部がありません');
      KMR_text += KMR_chunk;
    }
    var KMR_state = JSON.parse(KMR_text);
    KMR_monthlyValidateState(KMR_state);
    return KMR_state;
  }

  /** 新しい一組を保存してから確定先を切り替える。前の確定先は書き換えない */
  function KMR_monthlySaveState(KMR_state) {
    KMR_monthlyValidateState(KMR_state);
    var KMR_props = KMR_sp(), KMR_old = KMR_props.getProperties();
    var KMR_head = KMR_old.KMR_MONTHLY_SENT_HEAD ? JSON.parse(KMR_old.KMR_MONTHLY_SENT_HEAD) : null;
    var KMR_bank = KMR_head && KMR_head.bank === 'A' ? 'B' : 'A';
    // 検証済みの値は半角の番号・日付・状態だけなので、文字の途中でUTF-8を切らない
    var KMR_json = JSON.stringify(KMR_state), KMR_new = {}, KMR_count = Math.ceil(KMR_json.length / 8000);
    for (var KMR_i = 0; KMR_i < KMR_count; KMR_i++) KMR_new['KMR_MONTHLY_SENT_' + KMR_bank + '_' + KMR_i] = KMR_json.slice(KMR_i * 8000, (KMR_i + 1) * 8000);
    KMR_props.setProperties(KMR_new);
    KMR_props.setProperty('KMR_MONTHLY_SENT_HEAD', JSON.stringify({ bank: KMR_bank, count: KMR_count }));
    Object.keys(KMR_old).forEach(function (KMR_key) {
      if (/^KMR_MONTHLY_SENT_[AB]_\d+$/.test(KMR_key) && !KMR_own(KMR_new, KMR_key)) KMR_props.deleteProperty(KMR_key);
    });
  }

  function KMR_monthlyPrune(KMR_state, KMR_month) {
    var KMR_parts = KMR_month.split('-').map(Number), KMR_cutoff = KMR_parts[0] * 12 + KMR_parts[1] - 1 - 13;
    Object.keys(KMR_state).forEach(function (KMR_m) {
      var KMR_p = KMR_m.split('-').map(Number);
      if (KMR_p[0] * 12 + KMR_p[1] - 1 < KMR_cutoff) delete KMR_state[KMR_m];
    });
  }
  function KMR_monthlyKey(KMR_month, KMR_unit) { return KMR_month + '|' + KMR_unit.id + '|' + KMR_unit.part + '/' + KMR_unit.total; }
  function KMR_monthlyCounts(KMR_plan) {
    var KMR_counts = { planned: 0, sending: 0, sent: 0, retry: 0, unknown: 0 };
    Object.keys(KMR_plan || {}).forEach(function (KMR_key) { KMR_counts[KMR_plan[KMR_key].status]++; });
    return KMR_counts;
  }

  /** 理由は呼ぶ側で決めた文だけ。元の例外や返事は使わない */
  function KMR_monthlyNotifyError(KMR_reason) {
    var KMR_message = '【契約満了の知らせ・毎月のタスク】' + KMR_reason;
    try {
      var KMR_room = KMR_sp().getProperty('CHATWORK_ERROR_ROOM_ID') || KMR_ERROR_ROOM_ID;
      if (!KMR_accountId(KMR_room)) throw new Error('送り先が正しくありません');
      KMR_api('post', '/rooms/' + KMR_room + '/messages', KMR_message);
    } catch (KMR_e) { throw new Error(KMR_message + '（エラーの知らせも送れませんでした）'); }
    return KMR_log('毎月のエラーを知らせた');
  }
  function KMR_monthlyLocked(KMR_work, KMR_previewOnly) {
    var KMR_lock;
    try {
      KMR_lock = LockService.getScriptLock();
      if (!KMR_lock.tryLock(30000)) throw new Error('札が取れませんでした');
    } catch (KMR_e) {
      var KMR_reason = 'ほかの動きが終わらず、毎月の札が取れませんでした';
      return KMR_previewOnly ? KMR_log(KMR_reason) : KMR_monthlyNotifyError(KMR_reason);
    }
    try { return KMR_work(); } finally { KMR_lock.releaseLock(); }
  }
  function KMR_monthlyReadRecords(KMR_book) {
    var KMR_sh = KMR_sheet(KMR_book, '派遣スタッフマスタ'), KMR_width = KMR_sh.getLastColumn();
    var KMR_cols = KMR_CORE.monthlyFindColumns(KMR_sh.getRange(3, 1, 1, KMR_width).getDisplayValues()[0]);
    var KMR_count = KMR_sh.getLastRow() - 3;
    if (KMR_count <= 0) return [];
    var KMR_range = KMR_sh.getRange(4, 1, KMR_count, KMR_width);
    return KMR_CORE.monthlyToRecords(KMR_range.getValues(), KMR_range.getDisplayValues(), KMR_cols, 4);
  }
  function KMR_monthlyBuild(KMR_book, KMR_month) {
    var KMR_selected = KMR_CORE.monthlySelect(KMR_monthlyReadRecords(KMR_book), KMR_month);
    var KMR_people = KMR_CORE.monthlyParsePeople(KMR_sheet(KMR_book, '週次_担当者').getDataRange().getDisplayValues());
    var KMR_groups = KMR_CORE.monthlyGroup(KMR_selected.items, KMR_people);
    return { units: KMR_CORE.monthlyUnits(KMR_groups, KMR_month, KMR_SHEET_URL), invalid: KMR_selected.invalidEndCount,
      unknownPeople: KMR_groups.reduce(function (KMR_n, KMR_g) { return KMR_n + KMR_g.items.filter(function (KMR_t) { return KMR_t.unknown; }).length; }, 0) };
  }

  /** 照合のあとに読んだ顔ぶれも同じ認めた一覧と比べ、送り先全員を確かめる */
  function KMR_monthlyMembers(KMR_units) {
    var KMR_check = KMR_checkMembers();
    if (!KMR_check.ok) return { ok: false, members: [], unknownCount: KMR_check.unknownCount, missingCount: 0 };
    var KMR_members = KMR_readMembers(), KMR_approved = JSON.parse(KMR_up().getProperty('KMR_APPROVED_MEMBERS')).map(KMR_accountId);
    var KMR_ids = KMR_members.map(function (KMR_m) { return KMR_accountId(KMR_m.account_id); });
    var KMR_unknown = KMR_ids.filter(function (KMR_id) { return KMR_approved.indexOf(KMR_id) < 0; }).length;
    var KMR_missing = [];
    KMR_units.forEach(function (KMR_u) { if (KMR_ids.indexOf(KMR_u.id) < 0 && KMR_missing.indexOf(KMR_u.id) < 0) KMR_missing.push(KMR_u.id); });
    return { ok: !KMR_unknown && !KMR_missing.length, members: KMR_members, unknownCount: KMR_unknown, missingCount: KMR_missing.length };
  }

  /** タスク専用。HTTPの状態を返し、通信例外と読めない成功の返事はunknownにする */
  function KMR_monthlyPost(KMR_unit, KMR_deadline) {
    var KMR_opt = { method: 'post', headers: { 'X-ChatWorkToken': KMR_token() }, muteHttpExceptions: true,
      payload: { body: KMR_unit.body, to_ids: KMR_unit.id, limit: Math.floor(Date.parse(KMR_deadline + 'T12:00:00+09:00') / 1000), limit_type: 'date' } };
    try {
      var KMR_res = UrlFetchApp.fetch(KMR_API + '/rooms/' + KMR_ROOM_ID + '/tasks', KMR_opt), KMR_status = KMR_res.getResponseCode();
      if (KMR_status === 429) return { status: 'retry', httpStatus: KMR_status };
      if (KMR_status >= 200 && KMR_status < 300) {
        var KMR_reply = JSON.parse(KMR_res.getContentText());
        if (KMR_reply && Array.isArray(KMR_reply.task_ids) && KMR_reply.task_ids.length && KMR_reply.task_ids.every(function (KMR_id) { return !!KMR_accountId(KMR_id); })) {
          return { status: 'sent', httpStatus: KMR_status, taskIds: KMR_reply.task_ids.map(KMR_accountId) };
        }
      }
      return { status: 'unknown', httpStatus: KMR_status };
    } catch (KMR_e) { return { status: 'unknown', httpStatus: KMR_status === undefined ? null : KMR_status }; }
  }

  /** 既存の計画の部分数を固定する。担当者が消えた場合も、未確定の単位を送り直さない */
  function KMR_monthlyReconcile(KMR_plan, KMR_units, KMR_month) {
    var KMR_old = Object.create(null), KMR_current = Object.create(null), KMR_added = Object.create(null), KMR_pending = Object.create(null), KMR_changed = 0;
    Object.keys(KMR_plan).forEach(function (KMR_key) {
      var KMR_p = KMR_key.split('|'); KMR_old[KMR_p[1]] = Number(KMR_p[2].split('/')[1]);
      // sendingをunknownにする前に、未確定の単位があった担当者を覚える
      if (['planned', 'retry', 'sending'].indexOf(KMR_plan[KMR_key].status) >= 0) KMR_pending[KMR_p[1]] = true;
      if (KMR_plan[KMR_key].status === 'sending') KMR_plan[KMR_key].status = 'unknown';
    });
    KMR_units.forEach(function (KMR_u) {
      KMR_current[KMR_u.id] = KMR_u.total;
      if (!KMR_own(KMR_old, KMR_u.id)) KMR_added[KMR_u.id] = true;
    });
    Object.keys(KMR_old).forEach(function (KMR_id) {
      if (!KMR_pending[KMR_id] || KMR_current[KMR_id] === KMR_old[KMR_id]) return;
      KMR_changed++;
      Object.keys(KMR_plan).forEach(function (KMR_key) {
        if (KMR_key.split('|')[1] === KMR_id && ['planned', 'retry', 'sending'].indexOf(KMR_plan[KMR_key].status) >= 0) KMR_plan[KMR_key].status = 'unknown';
      });
    });
    return { added: Object.keys(KMR_added).length, changed: KMR_changed };
  }

  function KMR_monthlyRun() {
    return KMR_monthlyLocked(function () {
      var KMR_reason = '会社の休みの表が読めませんでした';
      try {
        var KMR_today = KMR_CORE.parseDate(new Date()), KMR_month = KMR_today.slice(0, 7);
        if (KMR_month === '2026-12') return KMR_log('2026-12は手で送ったため、毎月のタスクは送りません');
        var KMR_book = SpreadsheetApp.openById(KMR_BOOK_ID), KMR_window = KMR_CORE.monthlyWindow(KMR_today, KMR_holidays(KMR_book));
        if (!KMR_window.send) return KMR_log('毎月の送らない日か、送ってよい期間の外です');
        KMR_reason = '毎月の送りの記録が読めませんでした';
        var KMR_state = KMR_monthlyLoadState();
        // 確定済みの月はマスタを組み立てず、顔ぶれの確認・保存・エラー通知もしない
        if (KMR_own(KMR_state, KMR_month)) {
          var KMR_remaining = KMR_monthlyCounts(KMR_state[KMR_month]);
          if (!KMR_remaining.planned && !KMR_remaining.retry && !KMR_remaining.sending) return KMR_log('今月の毎月のタスクは済んでいます');
        }
        KMR_reason = 'マスタの見出し・担当者の表・番号・文面の上限を確かめられませんでした';
        var KMR_built = KMR_monthlyBuild(KMR_book, KMR_month);
        KMR_reason = '送り先の参加者を確かめられませんでした';
        var KMR_check = KMR_monthlyMembers(KMR_built.units);
        if (!KMR_check.ok) return KMR_monthlyNotifyError('認めていない参加者：' + KMR_check.unknownCount + '人、送り先にいない担当者：' + KMR_check.missingCount + '人。顔ぶれを確かめてください');
        KMR_token();
        KMR_reason = '毎月の送りの計画をしまえませんでした';
        KMR_monthlyPrune(KMR_state, KMR_month);
        var KMR_difference = { added: 0, changed: 0 };
        if (!KMR_own(KMR_state, KMR_month)) {
          KMR_state[KMR_month] = {};
          KMR_built.units.forEach(function (KMR_u) { KMR_state[KMR_month][KMR_monthlyKey(KMR_month, KMR_u)] = { status: 'planned' }; });
        } else KMR_difference = KMR_monthlyReconcile(KMR_state[KMR_month], KMR_built.units, KMR_month);
        // 全単位のplanned、または前回のsending→unknownを、最初のPOSTより前に一組で保存する
        KMR_monthlySaveState(KMR_state);
        if (KMR_difference.added || KMR_difference.changed) KMR_monthlyNotifyError('計画に無い担当者：' + KMR_difference.added + '人、部分数が変わった担当者：' + KMR_difference.changed + '人。該当する担当者には送りません');
        var KMR_plan = KMR_state[KMR_month], KMR_sent = 0;
        for (var KMR_i = 0; KMR_i < KMR_built.units.length; KMR_i++) {
          var KMR_unit = KMR_built.units[KMR_i], KMR_key = KMR_monthlyKey(KMR_month, KMR_unit), KMR_entry = KMR_plan[KMR_key];
          if (!KMR_entry || ['planned', 'retry'].indexOf(KMR_entry.status) < 0 || KMR_entry.attemptDay === KMR_today) continue;
          // 最初に全単位を確かめた後も、各POSTの直前に顔ぶれを読み直す
          KMR_reason = 'POSTの前に送り先の参加者を確かめられませんでした';
          KMR_check = KMR_monthlyMembers(KMR_built.units);
          if (!KMR_check.ok) return KMR_monthlyNotifyError('POSTの前に顔ぶれが変わりました。認めていない参加者：' + KMR_check.unknownCount + '人、送り先にいない担当者：' + KMR_check.missingCount + '人。今回はここで止めました');
          KMR_reason = 'POSTの前のsendingをしまえませんでした。今回はここで止めました';
          KMR_plan[KMR_key] = { status: 'sending', attemptDay: KMR_today };
          KMR_monthlySaveState(KMR_state);
          var KMR_result = KMR_monthlyPost(KMR_unit, KMR_CORE.monthlySecondFriday(KMR_month));
          KMR_plan[KMR_key] = { status: KMR_result.status, attemptDay: KMR_today };
          if (KMR_result.taskIds) KMR_plan[KMR_key].taskIds = KMR_result.taskIds;
          KMR_reason = 'POSTの結果をしまえませんでした。次のPOSTには進んでいません';
          KMR_monthlySaveState(KMR_state);
          KMR_sent++;
        }
        var KMR_counts = KMR_monthlyCounts(KMR_plan);
        if (KMR_counts.unknown) KMR_monthlyNotifyError('結果が分からない送りが ' + KMR_counts.unknown + ' 件あります。Chatwork のルーム（週次の担当者ルーム）で確かめてください');
        if (KMR_built.invalid) KMR_monthlyNotifyError('読めない満了日が ' + KMR_built.invalid + ' 件あります');
        return KMR_log('毎月のPOST：' + KMR_sent + '件。記録：' + JSON.stringify(KMR_counts));
      } catch (KMR_e) { return KMR_monthlyNotifyError(KMR_reason); }
    });
  }

  /** ためしでは、札が取れない場合も含めPOSTと記録の書き込みをしない */
  function KMR_monthlyPreview(KMR_month) {
    return KMR_monthlyLocked(function () {
      try {
        var KMR_today = KMR_CORE.parseDate(new Date());
        KMR_month = KMR_month === undefined ? KMR_today.slice(0, 7) : KMR_month;
        var KMR_deadline = KMR_CORE.monthlySecondFriday(KMR_month), KMR_book = SpreadsheetApp.openById(KMR_BOOK_ID);
        var KMR_holidayText = KMR_holidays(KMR_book), KMR_built = KMR_monthlyBuild(KMR_book, KMR_month);
        var KMR_window = KMR_CORE.monthlyWindow(KMR_month + '-01', KMR_holidayText);
        var KMR_state = KMR_monthlyLoadState(), KMR_lines = ['毎月のタスク（ためし。送っていません）', '月：' + KMR_month,
          '送る日：' + KMR_window.days.join(', '), '今日の判定：' + JSON.stringify(KMR_CORE.monthlyWindow(KMR_today, KMR_holidayText)),
          '期限：' + KMR_deadline, '2026-12の除外：' + (KMR_month === '2026-12'),
          '記録：' + JSON.stringify(KMR_monthlyCounts(KMR_state[KMR_month])), '担当営業・担当SMが分からない方：' + KMR_built.unknownPeople + '人', '読めない満了日：' + KMR_built.invalid + '件'];
        try {
          var KMR_check = KMR_monthlyMembers(KMR_built.units);
          KMR_lines.push('認めた顔ぶれとの照合：' + KMR_check.ok, '認めていない参加者：' + KMR_check.unknownCount + '人', '送り先にいない担当者：' + KMR_check.missingCount + '人');
          // 未承認のときも、ためしのログでは今の顔ぶれを確かめられる
          var KMR_members = KMR_check.members.length ? KMR_check.members : KMR_readMembers();
          KMR_members.forEach(function (KMR_m) { KMR_lines.push(KMR_accountId(KMR_m.account_id) + ' ' + (typeof KMR_m.name === 'string' ? KMR_m.name : '表示名なし')); });
        } catch (KMR_e) { KMR_lines.push('参加者を確かめられませんでした'); }
        KMR_built.units.forEach(function (KMR_u) { KMR_lines.push('単位：' + KMR_monthlyKey(KMR_month, KMR_u), KMR_u.body); });
        return KMR_log(KMR_lines.join('\n'));
      } catch (KMR_e) { return KMR_log('毎月のためしを作れませんでした。見出し・担当者の表・記録を確かめてください'); }
    }, true);
  }

  function KMR_monthlyRemoveTriggers() {
    var KMR_count = 0;
    ScriptApp.getProjectTriggers().forEach(function (KMR_t) {
      if (KMR_t.getHandlerFunction() === 'KMR_monthlyRun') { ScriptApp.deleteTrigger(KMR_t); KMR_count++; }
    });
    return KMR_count;
  }
  function KMR_monthlyStart() {
    return KMR_monthlyLocked(function () {
      var KMR_reason = 'm44468008のアカウントで実行してください';
      try {
        KMR_requireOperator();
        KMR_reason = '鍵が無いか、AI業務通知の鍵ではありません';
        KMR_token();
        var KMR_me = KMR_api('get', '/me');
        if (!KMR_me || KMR_accountId(KMR_me.account_id) !== KMR_AI_ACCOUNT_ID) throw new Error('本人を確かめられません');
        KMR_reason = '送り先かエラーのルームにAI業務通知がいないか、顔ぶれを確かめられませんでした';
        if (!KMR_hasAi(KMR_readMembers())) throw new Error('送り先を確かめられません');
        var KMR_room = KMR_sp().getProperty('CHATWORK_ERROR_ROOM_ID') || KMR_ERROR_ROOM_ID;
        if (!KMR_accountId(KMR_room) || !KMR_hasAi(KMR_membersOf(KMR_room))) throw new Error('エラーのルームを確かめられません');
        KMR_reason = '稼働人数管理のスプレッドシートで実行してください';
        var KMR_book = SpreadsheetApp.getActive();
        if (!KMR_book || KMR_book.getId() !== KMR_BOOK_ID) throw new Error('表を確かめられません');
        KMR_reason = '毎月用の見出し・担当者の表・番号を確かめられませんでした';
        KMR_monthlyReadRecords(KMR_book);
        KMR_CORE.monthlyParsePeople(KMR_sheet(KMR_book, '週次_担当者').getDataRange().getDisplayValues());
        KMR_reason = '認めた顔ぶれを確かめられませんでした';
        if (!KMR_checkMembers().ok) throw new Error('顔ぶれを確かめられません');
        KMR_reason = '毎月の予約を作れませんでした。予約の画面を確かめてください';
        KMR_monthlyRemoveTriggers();
        ScriptApp.newTrigger('KMR_monthlyRun').timeBased().everyDays(1).atHour(8).nearMinute(15).inTimezone('Asia/Tokyo').create();
        return KMR_log('毎月の予約を作りました（毎日8時15分ごろ）。送りの記録は変えていません');
      } catch (KMR_e) { return KMR_monthlyNotifyError(KMR_reason); }
    });
  }
  function KMR_monthlyStop() {
    return KMR_monthlyLocked(function () {
      try { return KMR_log('毎月の予約を止めました（' + KMR_monthlyRemoveTriggers() + '件）。記録は残しています'); }
      catch (KMR_e) { return KMR_monthlyNotifyError('毎月の予約を消せませんでした。予約の画面を確かめてください'); }
    });
  }

  return { run: KMR_run, preview: KMR_preview, onEdit: KMR_onEdit, approveMembers: KMR_approveMembers, start: KMR_start, resume: KMR_resume, stop: KMR_stop, rollbackPrepare: KMR_rollbackPrepare, loadState: KMR_loadState, saveState: KMR_saveState, checkMembers: KMR_checkMembers,
    monthlyRun: KMR_monthlyRun, monthlyPreview: KMR_monthlyPreview, monthlyStart: KMR_monthlyStart, monthlyStop: KMR_monthlyStop,
    monthlyLoadState: KMR_monthlyLoadState, monthlySaveState: KMR_monthlySaveState };
})();

function KMR_run() { return KMR_APP.run(); }
function KMR_preview() { return KMR_APP.preview(); }

function KMR_onEdit(KMR_e) { return KMR_APP.onEdit(KMR_e); }

function KMR_approveMembers() { return KMR_APP.approveMembers(); }
function KMR_start() { return KMR_APP.start(); }
function KMR_resume() { return KMR_APP.resume(); }
function KMR_stop() { return KMR_APP.stop(); }

function KMR_monthlyRun() { return KMR_APP.monthlyRun(); }
function KMR_monthlyPreview(KMR_month) { return KMR_APP.monthlyPreview(KMR_month); }
function KMR_monthlyStart() { return KMR_APP.monthlyStart(); }
function KMR_monthlyStop() { return KMR_APP.monthlyStop(); }

function KMR_rollbackPrepare() { return KMR_APP.rollbackPrepare(); }
