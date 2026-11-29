/**
 * 契約満了の知らせ v1.0.0
 * 計算だけの部分（Google の部品を使わない。Node で試験できる）。
 * この段階では、シートへの書き込み・送信・予約は行わない。
 */
var KMR_VERSION = '1.0.0';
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

  /** 控えにある日から変わり、答えが残った人を選ぶ。重複は終了した行も含めて避ける */
  function KMR_selectAsks(KMR_records, KMR_snapshot) {
    var KMR_counts = Object.create(null);
    KMR_records.forEach(function (KMR_r) {
      var KMR_code = KMR_text(KMR_r.code);
      KMR_counts[KMR_code] = (KMR_counts[KMR_code] || 0) + 1;
    });
    return KMR_records.filter(function (KMR_r) {
      var KMR_code = KMR_text(KMR_r.code);
      return KMR_text(KMR_r.status) === '稼働中' && KMR_code && KMR_counts[KMR_code] === 1 &&
        Object.prototype.hasOwnProperty.call(KMR_snapshot, KMR_code) && KMR_parseDate(KMR_snapshot[KMR_code]) &&
        KMR_parseDate(KMR_r.endYmd) && KMR_snapshot[KMR_code] !== KMR_r.endYmd && KMR_answered(KMR_r.ac);
    }).map(function (KMR_r) { return { record: KMR_r, oldYmd: KMR_snapshot[KMR_text(KMR_r.code)] }; });
  }

  /** 「週次_担当者」の表を読む。手本と同じく、番号は数字だけにする */
  function KMR_parsePeople(KMR_values) {
    return KMR_values.slice(1).filter(function (KMR_r) { return KMR_text(KMR_r[0]); }).map(function (KMR_r) {
      return { name: KMR_text(KMR_r[0]), key: KMR_normalizeName(KMR_r[0]), role: KMR_text(KMR_r[1]),
        id: KMR_text(KMR_r[2]).replace(/\D/g, ''), enabled: KMR_r[4] === true || KMR_text(KMR_r[4]).toUpperCase() === 'TRUE' };
    });
  }
  function KMR_record(KMR_item) { return KMR_item.record || KMR_item; }

  /** 担当SMは表の順、同じ担当では満了の近い順。不明の組は部長あてで最後にする */
  function KMR_groupBySm(KMR_items, KMR_people) {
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
      if (!KMR_manager) throw new Error('週次_担当者に有効な部長がいません');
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
  function KMR_splitMessages(KMR_groups, KMR_resets, KMR_asks, KMR_sheetUrl, KMR_maxLen) {
    // APIの文字数上限に加え、公式ヘルプの65535バイトも守る。通常は目安の50000字以内
    // https://developer.chatwork.com/reference/post-rooms-room_id-messages
    // https://help.chatwork.com/hc/ja/articles/4407706923417
    var KMR_limit = KMR_maxLen === undefined ? 50000 : KMR_maxLen;
    if (!Number.isFinite(KMR_limit) || KMR_limit <= 0) throw new Error('文面の長さの上限が正しくありません');
    function KMR_build(KMR_parts) { return KMR_buildMessage(KMR_parts.groups, KMR_parts.resets, KMR_parts.asks, KMR_sheetUrl); }
    function KMR_fits(KMR_message) { return KMR_message.length <= Math.min(KMR_limit, 65535) && KMR_utf8Length(KMR_message) <= 65535; }
    function KMR_empty() { return { groups: [], resets: [], asks: [] }; }
    if (!KMR_groups.length && !KMR_resets.length && !KMR_asks.length) return [];
    var KMR_whole = { groups: KMR_groups, resets: KMR_resets, asks: KMR_asks };
    if (KMR_fits(KMR_build(KMR_whole))) return [KMR_build(KMR_whole)];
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
      if (KMR_fits(KMR_build(KMR_b))) { KMR_out.push(KMR_build(KMR_b)); return; }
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
        if (KMR_fits(KMR_build(KMR_trial))) { KMR_current = KMR_trial; return; }
        if (KMR_current.groups.length || KMR_current.resets.length || KMR_current.asks.length) KMR_out.push(KMR_build(KMR_current));
        KMR_current = KMR_empty();
        KMR_current[KMR_unit.kind].push(KMR_unit.value);
        if (!KMR_fits(KMR_build(KMR_current))) throw new Error('1人分の文面が長すぎます');
      });
      KMR_out.push(KMR_build(KMR_current));
    });
    return KMR_out;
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

  return {
    findColumns: KMR_findColumns, parseDate: KMR_parseDate, toRecords: KMR_toRecords,
    daysBetween: KMR_daysBetween, milestoneOf: KMR_milestoneOf, selectMilestones: KMR_selectMilestones,
    baselineNotified: KMR_baselineNotified, selectAsks: KMR_selectAsks,
    duplicateCodes: KMR_duplicateCodes, countEmptyCodes: KMR_countEmptyCodes,
    normalizeName: KMR_normalizeName, parsePeople: KMR_parsePeople, groupBySm: KMR_groupBySm,
    buildMessage: KMR_buildMessage, splitMessages: KMR_splitMessages, sendDay: KMR_sendDay
  };
})();
