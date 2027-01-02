/**
 * SORA（Sabae Online Results App） - 共通計算コア
 * --------------------------------------------------------------
 * フロントエンド（docs/core.js）と GAS（gas/Core.gs）で【同一内容】を使用します。
 * 片方を修正したら、もう片方にも必ず同じ内容をコピーしてください。
 * （GymScoreβ の「整数演算・ND正規化・max(0)・種目別E上位優先・団体BEST N」を踏襲）
 *
 * 内部表現：すべて「マイクロ単位（×1,000,000 の整数）」で保持し、
 * 浮動小数点誤差を吸収したうえで、指定桁数へ整数スケーリングで丸めます。
 */
var GymCore = (function () {
  'use strict';

  var MICRO = 1000000;

  var EVENTS = {
    M: [
      { code: 'M_FX', id: 'FX', name: 'ゆか', short: '床' },
      { code: 'M_PH', id: 'PH', name: 'あん馬', short: 'あん' },
      { code: 'M_SR', id: 'SR', name: 'つり輪', short: '輪' },
      { code: 'M_VT', id: 'VT', name: '跳馬', short: '跳' },
      { code: 'M_PB', id: 'PB', name: '平行棒', short: '平' },
      { code: 'M_HB', id: 'HB', name: '鉄棒', short: '鉄' }
    ],
    F: [
      { code: 'F_UB', id: 'UB', name: '段違い平行棒', short: '段' },
      { code: 'F_BB', id: 'BB', name: '平均台', short: '台' },
      { code: 'F_FX', id: 'FX', name: 'ゆか', short: '床' },
      { code: 'F_VT', id: 'VT', name: '跳馬', short: '跳' }
    ]
  };

  var GENDER_LABEL = { M: '男子', F: '女子' };

  var LABELS = {
    rule: { FIG: 'FIGルール', HS: '高校ルール' },
    eMethod: { avg: '全平均', trim: '上下カット平均', cutHigh: '上カット平均', cutLow: '下カット平均' },
    eInputMode: { score: 'E得点直接入力', deduction: 'E減点入力' },
    roundMode: { round: '四捨五入', floor: '切り捨て', ceil: '切り上げ' },
    hsBonusMode: { d: 'Dスコアに加算', total: '合計点のみに加算' },
    tieBreak: { none: '同点同順位', e: 'E上位優先', ed: 'E→D上位優先', de: 'D→E上位優先' },
    teamMode: { event: '種目ごと上位BEST N合計', aa: '個人総合上位BEST N合計' }
  };

  var DEFAULT_CONFIG = {
    compName: '体操競技大会',
    compDate: '',
    rule: 'FIG',            // FIG | HS
    eJudges: 2,             // 1〜6
    eInputMode: 'score',    // score | deduction
    eMethod: 'avg',         // avg | trim | cutHigh | cutLow
    digits: 3,              // 2 | 3
    roundMode: 'round',     // round | floor | ceil
    hsBonusMode: 'total',   // d | total
    tieBreak: 'e',          // 種目別の同点処理: none | e | ed | de
    teamEnabled: true,
    teamSize: 5,            // 出場人数（登録上限）
    teamBestN: 3,           // 採用人数
    teamMode: 'event',      // event | aa
    liveInterval: 60,       // 速報自動更新（秒）30〜60
    eventsM: 'M_FX,M_PH,M_SR,M_VT,M_PB,M_HB',
    eventsF: 'F_UB,F_BB,F_FX,F_VT'
  };

  // ---------------------------------------------------------------
  // 数値・丸め
  // ---------------------------------------------------------------
  function isBlank(v) {
    return v === '' || v === null || v === undefined || (typeof v === 'number' && !isFinite(v)) ||
      (typeof v === 'string' && v.trim() === '');
  }

  /** 値 → マイクロ整数（微小誤差を吸収）。空は null */
  function toMicro(v) {
    if (isBlank(v)) return null;
    // 全角数字・全角ピリオド・全角マイナスも受け付ける。数字が1つも無い値は「未入力」扱い（0 にしない）
    var t = String(v).replace(/[０-９．]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
      .replace(/[－ー−]/g, '-').replace(/[^\d.\-]/g, '');
    if (!/\d/.test(t)) return null;
    var n = Number(t);
    if (!isFinite(n)) return null;
    return Math.round(n * MICRO);
  }

  /** マイクロ値を指定桁数へ丸め（結果もマイクロ整数） */
  function roundMicro(m, digits, mode) {
    if (m === null || m === undefined) return null;
    var unit = Math.pow(10, 6 - digits);   // digits=3 → 1000, digits=2 → 10000
    var q = m / unit;
    var sign = q < 0 ? -1 : 1;
    var a = Math.abs(q);
    var r;
    if (mode === 'floor') r = Math.floor(a + 1e-9);
    else if (mode === 'ceil') r = Math.ceil(a - 1e-9);
    else r = Math.floor(a + 0.5 + 1e-9);
    return sign * r * unit;
  }

  function fromMicro(m) {
    if (m === null || m === undefined) return null;
    return Math.round(m / 10) / (MICRO / 10);
  }

  function fmt(v, digits) {
    if (v === null || v === undefined || v === '') return '-';
    return Number(v).toFixed(digits);
  }

  function normalizeConfig(cfg) {
    var c = {};
    var k;
    for (k in DEFAULT_CONFIG) c[k] = DEFAULT_CONFIG[k];
    if (cfg) for (k in cfg) {
      if (cfg[k] === null || cfg[k] === undefined) continue;
      // 実施種目は「空＝その性別は実施しない」（女子のみの大会など）。それ以外の空欄は既定値
      if (cfg[k] === '' && k !== 'eventsM' && k !== 'eventsF') continue;
      c[k] = cfg[k];
    }
    c.eJudges = clampInt(c.eJudges, 1, 6, 2);
    c.digits = Number(c.digits) === 2 ? 2 : 3;
    c.teamSize = clampInt(c.teamSize, 1, 20, 5);
    c.teamBestN = clampInt(c.teamBestN, 1, c.teamSize, Math.min(3, c.teamSize));
    c.liveInterval = clampInt(c.liveInterval, 30, 60, 60);
    c.teamEnabled = c.teamEnabled === true || c.teamEnabled === 'true' || c.teamEnabled === 'TRUE' || c.teamEnabled === 1;
    if (!LABELS.rule[c.rule]) c.rule = 'FIG';
    if (!LABELS.eMethod[c.eMethod]) c.eMethod = 'avg';
    if (!LABELS.eInputMode[c.eInputMode]) c.eInputMode = 'score';
    if (!LABELS.roundMode[c.roundMode]) c.roundMode = 'round';
    if (!LABELS.hsBonusMode[c.hsBonusMode]) c.hsBonusMode = 'total';
    if (!LABELS.tieBreak[c.tieBreak]) c.tieBreak = 'e';
    if (!LABELS.teamMode[c.teamMode]) c.teamMode = 'event';
    return c;
  }

  function clampInt(v, min, max, def) {
    var n = parseInt(v, 10);
    if (!isFinite(n)) n = def;
    return Math.max(min, Math.min(max, n));
  }

  function activeEvents(cfg, gender) {
    var list = String((gender === 'M' ? cfg.eventsM : cfg.eventsF) || '').split(',');
    return EVENTS[gender].filter(function (ev) { return list.indexOf(ev.code) >= 0; });
  }

  function eventByCode(code) {
    var all = EVENTS.M.concat(EVENTS.F);
    for (var i = 0; i < all.length; i++) if (all[i].code === code) return all[i];
    return null;
  }

  // ---------------------------------------------------------------
  // Eスコア計算
  // ---------------------------------------------------------------
  /**
   * @param {Array} judges 審判ごとの入力値（E得点 or E減点）
   * @param {Object} cfg 正規化済み設定
   * @return {{e:number|null, values:number[], used:number[], cut:number[], warnings:string[], method:string}}
   */
  function computeE(judges, cfg) {
    var warnings = [];
    var raw = (judges || []).slice(0, cfg.eJudges);
    var vals = [];
    for (var i = 0; i < raw.length; i++) {
      var m = toMicro(raw[i]);
      if (m === null) continue;
      m = Math.abs(m);
      if (m > 10 * MICRO) { warnings.push('E' + (i + 1) + ' が10.0を超えています（10.0として計算）'); m = 10 * MICRO; }
      vals.push(cfg.eInputMode === 'deduction' ? 10 * MICRO - m : m);
    }
    var n = vals.length;
    if (n === 0) return { e: null, values: [], used: [], cut: [], warnings: warnings, method: cfg.eMethod };
    if (n < cfg.eJudges) warnings.push('E審判 ' + cfg.eJudges + '名中 ' + n + '名のみ入力');

    var sorted = vals.slice().sort(function (a, b) { return a - b; });
    var used = sorted, cut = [], method = cfg.eMethod;
    if (method === 'trim') {
      if (n >= 3) { cut = [sorted[0], sorted[n - 1]]; used = sorted.slice(1, n - 1); }
      else { warnings.push('上下カットには3名以上必要なため全平均で計算'); method = 'avg'; }
    } else if (method === 'cutHigh') {
      if (n >= 2) { cut = [sorted[n - 1]]; used = sorted.slice(0, n - 1); }
    } else if (method === 'cutLow') {
      if (n >= 2) { cut = [sorted[0]]; used = sorted.slice(1); }
    }
    var sum = 0;
    for (var j = 0; j < used.length; j++) sum += used[j];
    var avg = sum / used.length;
    var e = roundMicro(avg, cfg.digits, cfg.roundMode);
    return {
      e: e,
      values: vals,
      used: used,
      cut: cut,
      warnings: warnings,
      method: method
    };
  }

  /** 直接入力されたE決定点（computeE と同じ形で返す） */
  function directE(m, cfg) {
    var warnings = [];
    m = Math.abs(m);
    if (m > 10 * MICRO) { warnings.push('E が10.0を超えています（10.0として計算）'); m = 10 * MICRO; }
    return { e: roundMicro(m, cfg.digits, cfg.roundMode), values: [], used: [], cut: [], warnings: warnings, method: 'direct' };
  }

  // ---------------------------------------------------------------
  // 1演技の決定点
  // ---------------------------------------------------------------
  /**
   * @param {{d, judges:[], eDirect, nd, sb, hb, dns}} input
   *   eDirect＝E決定点の直接入力。値があれば審判ごとの点（judges）より優先する（常に得点。減点ではない）
   * @return 結果（数値は小数）
   */
  function computeScore(input, cfg) {
    cfg = normalizeConfig(cfg);
    input = input || {};
    if (input.dns === true || input.dns === 'true' || input.status === 'DNS') {
      return { status: 'DNS', entered: true, total: null, d: null, dEff: null, e: null, nd: null, sb: null, hb: null, warnings: [], eDetail: null };
    }
    var ex = toMicro(input.eDirect);
    var ed = ex === null ? computeE(input.judges, cfg) : directE(ex, cfg);
    var d = toMicro(input.d);
    var nd = toMicro(input.nd);
    var sb = toMicro(input.sb);
    var hb = cfg.rule === 'HS' ? toMicro(input.hb) : null;
    var entered = d !== null || ed.e !== null;
    var warnings = ed.warnings.slice();
    if (!entered) {
      return { status: 'EMPTY', entered: false, total: null, d: null, dEff: null, e: null, nd: null, sb: null, hb: null, warnings: warnings, eDetail: ed };
    }
    if (d === null) warnings.push('Dスコア未入力（0として計算）');
    if (ed.e === null) warnings.push('Eスコア未入力（0として計算）');
    d = Math.abs(d || 0);
    nd = Math.abs(nd || 0);           // マイナス入力も正数へ正規化（二重マイナス防止）
    sb = Math.abs(sb || 0);
    hb = Math.abs(hb || 0);
    var e = ed.e || 0;
    var dEff = d + (cfg.rule === 'HS' && cfg.hsBonusMode === 'd' ? hb : 0);
    var add = cfg.rule === 'HS' && cfg.hsBonusMode === 'total' ? hb : 0;
    var total = Math.max(0, dEff + e - nd + sb + add);
    total = roundMicro(total, cfg.digits, cfg.roundMode);
    return {
      status: 'OK',
      entered: true,
      d: fromMicro(d),
      dEff: fromMicro(dEff),
      e: fromMicro(e),
      nd: fromMicro(nd),
      sb: fromMicro(sb),
      hb: cfg.rule === 'HS' ? fromMicro(hb) : null,
      total: fromMicro(total),
      warnings: warnings,
      eDetail: {
        values: ed.values.map(fromMicro),
        used: ed.used.map(fromMicro),
        cut: ed.cut.map(fromMicro),
        method: ed.method
      }
    };
  }

  // ---------------------------------------------------------------
  // 順位
  // ---------------------------------------------------------------
  /** sorted済み配列に順位付与（cmp(a,b)===0 なら同順位）。valid=false は '-' */
  function assignRanks(list, isValid, cmp) {
    var rank = 0;
    for (var i = 0; i < list.length; i++) {
      if (!isValid(list[i])) { list[i].rank = null; continue; }
      if (i > 0 && isValid(list[i - 1]) && cmp(list[i - 1], list[i]) === 0) list[i].rank = list[i - 1].rank;
      else list[i].rank = i + 1;
    }
    return list;
  }

  function mi(v) { return v === null || v === undefined ? -1 : Math.round(v * MICRO); }

  // ---------------------------------------------------------------
  // 集計（速報キャッシュ用データを生成）
  // ---------------------------------------------------------------
  var RECENT_MAX = 40;   // 「得点速報」に渡す新しい得点の件数

  /**
   * @param {Object} cfgIn 設定
   * @param {Array} athletes [{bib,name,affiliation,gender,team_entry,group,squad}]（team_entry＝団体登録、group＝班、squad＝班の中の組）
   * @param {Array} scores [{bib,event,status,d,judges,eDirect,nd,sb,hb,updatedAt}]（生入力）
   * @return {Object} { meta, aa_M, aa_F, ev_M_FX..., team_M, team_F, recent, roster }
   */
  function buildAggregates(cfgIn, athletes, scores) {
    var cfg = normalizeConfig(cfgIn);
    var out = {};
    var byBib = {}, recs = [];   // 同じゼッケンの選手が2人いても、どちらも速報に残す（得点は名簿で先の選手に付ける）
    var groups = {};
    var roster = [];
    athletes.forEach(function (a) {
      var g = normGender(a.gender);
      if (!g || isBlank(a.bib)) return;
      var rec = {
        bib: String(a.bib).trim(), name: String(a.name || ''), aff: String(a.affiliation || ''),
        gender: g, team: isTeamEntry(a.team_entry) ? teamKey(a.affiliation) : '', group: String(a.group || '').trim(), squad: String(a.squad || '').trim(), scores: {}
      };
      if (!byBib[rec.bib]) byBib[rec.bib] = rec;
      recs.push(rec);
      roster.push({ bib: rec.bib, name: rec.name, aff: rec.aff, gender: g, team: rec.team, group: rec.group, squad: rec.squad });
      if (rec.group) {
        groups[rec.group] = groups[rec.group] || { M: 0, F: 0, squads: {} };
        groups[rec.group][g]++;
        if (rec.squad) groups[rec.group].squads[rec.squad] = 1;
      }
    });

    var lastUpdate = 0;
    var scoredCount = 0;
    var news = [], scoredBibs = {};
    scores.forEach(function (s) {
      var a = byBib[String(s.bib).trim()];
      if (!a) return;
      var ev = eventByCode(s.event);
      if (!ev || ev.code.charAt(0) !== a.gender) return;
      var r = computeScore(s, cfg);
      if (!r.entered) return;
      r.updatedAt = s.updatedAt || null;
      a.scores[ev.code] = r;
      scoredCount++;
      var t = s.updatedAt ? new Date(s.updatedAt).getTime() : 0;
      if (t > lastUpdate) lastUpdate = t;
    });

    ['M', 'F'].forEach(function (g) {
      var evs = activeEvents(cfg, g);
      var list = recs.filter(function (r) { return r.gender === g; });

      // ---- 個人総合
      var aa = list.map(function (a) {
        var tot = 0, dSum = 0, eSum = 0, cnt = 0, evOut = {};
        evs.forEach(function (ev) {
          var s = a.scores[ev.code];
          if (!s) return;
          if (s.status === 'DNS') { evOut[ev.code] = { st: 'DNS' }; cnt++; return; }
          tot += mi(s.total); dSum += mi(s.dEff); eSum += mi(s.e); cnt++;
          evOut[ev.code] = { t: s.total, d: s.dEff, e: s.e, nd: s.nd, sb: s.sb, hb: s.hb };
        });
        return {
          bib: a.bib, name: a.name, aff: a.aff, team: a.team, group: a.group, squad: a.squad,
          total: cnt ? fromMicro(tot) : null, _t: tot, _d: dSum, _e: eSum,
          d: cnt ? fromMicro(dSum) : null, e: cnt ? fromMicro(eSum) : null,
          done: cnt, of: evs.length, ev: evOut
        };
      });
      aa.sort(function (x, y) {
        if ((x.done > 0) !== (y.done > 0)) return y.done > 0 ? 1 : -1;
        return y._t - x._t || cmpBib(x.bib, y.bib);
      });
      assignRanks(aa, function (x) { return x.done > 0; }, function (x, y) { return y._t - x._t; });
      // 種目別順位を個人総合内訳にも付与するため先に種目別を作る
      var evRanks = {};

      // ---- 種目別
      evs.forEach(function (ev) {
        var rows = [];
        list.forEach(function (a) {
          var s = a.scores[ev.code];
          if (!s) return;
          rows.push({
            bib: a.bib, name: a.name, aff: a.aff, team: a.team, group: a.group, squad: a.squad,
            st: s.status, t: s.total, d: s.dEff, d0: s.d, e: s.e, nd: s.nd, sb: s.sb, hb: s.hb,
            ej: s.eDetail ? s.eDetail.values : [], ec: s.eDetail ? s.eDetail.cut : [],
            _t: mi(s.total), _e: mi(s.e), _d: mi(s.dEff)
          });
        });
        var tieCmp = function (x, y) {
          var c = y._t - x._t;
          if (c !== 0) return c;
          if (cfg.tieBreak === 'e') return y._e - x._e;
          if (cfg.tieBreak === 'ed') return (y._e - x._e) || (y._d - x._d);
          if (cfg.tieBreak === 'de') return (y._d - x._d) || (y._e - x._e);
          return 0;
        };
        rows.sort(function (x, y) {
          if ((x.st === 'OK') !== (y.st === 'OK')) return y.st === 'OK' ? 1 : -1;
          return tieCmp(x, y) || cmpBib(x.bib, y.bib);
        });
        assignRanks(rows, function (x) { return x.st === 'OK'; }, tieCmp);
        evRanks[ev.code] = {};
        rows.forEach(function (r) { evRanks[ev.code][r.bib] = r.rank; delete r._t; delete r._e; delete r._d; });
        var aaRank = {};
        aa.forEach(function (x) { aaRank[x.bib] = x.rank; });
        rows.forEach(function (r) {
          if (r.st !== 'OK') return;
          (scoredBibs[ev.code] = scoredBibs[ev.code] || []).push(r.bib);
          var at = new Date(byBib[r.bib].scores[ev.code].updatedAt || 0).getTime() || 0;
          news.push({ bib: r.bib, name: r.name, aff: r.aff, event: ev.code, at: at, t: r.t, d: r.d, e: r.e, nd: r.nd, sb: r.sb, r: r.rank, ar: aaRank[r.bib] });
        });
        out['ev_' + ev.code] = rows;
      });

      aa.forEach(function (x) {
        evs.forEach(function (ev) { if (x.ev[ev.code] && evRanks[ev.code][x.bib]) x.ev[ev.code].r = evRanks[ev.code][x.bib]; });
      });

      // ---- 団体（団体登録した同じ所属の選手で1チーム。登録の有無は個人総合・種目別に影響しない）
      var teams = [];
      if (cfg.teamEnabled) {
        var tmap = {};
        list.forEach(function (a) {
          if (!a.team) return;
          (tmap[a.team] = tmap[a.team] || []).push(a);
        });
        var aaByBib = {};
        aa.forEach(function (x) { aaByBib[x.bib] = x; });
        Object.keys(tmap).forEach(function (name) {
          var members = tmap[name];
          var warn = [];
          if (members.length > cfg.teamSize) warn.push('登録' + members.length + '名（出場人数' + cfg.teamSize + '名を超過）');
          var total = 0, any = false, evOut = {};
          if (cfg.teamMode === 'aa') {
            var cand = members.map(function (m) { return aaByBib[m.bib]; })
              .filter(function (x) { return x && x.done > 0; })
              .sort(function (x, y) { return y._t - x._t; });
            var adopted = cand.slice(0, cfg.teamBestN);
            adopted.forEach(function (x) { total += x._t; });
            any = cand.length > 0;
            evOut.AA = { t: any ? fromMicro(total) : null, adopted: adopted.map(function (x) { return { bib: x.bib, name: x.name, t: x.total }; }) };
          } else {
            evs.forEach(function (ev) {
              var cand = members.filter(function (m) { return m.scores[ev.code] && m.scores[ev.code].status === 'OK'; })
                .sort(function (x, y) { return mi(y.scores[ev.code].total) - mi(x.scores[ev.code].total); });
              var adopted = cand.slice(0, cfg.teamBestN);
              var sum = 0;
              adopted.forEach(function (m) { sum += mi(m.scores[ev.code].total); });
              if (cand.length) any = true;
              total += sum;
              evOut[ev.code] = {
                t: cand.length ? fromMicro(sum) : null,
                adopted: adopted.map(function (m) { return { bib: m.bib, name: m.name, t: m.scores[ev.code].total }; })
              };
            });
          }
          teams.push({
            team: members[0].aff.trim(),
            total: any ? fromMicro(total) : null, _t: total, any: any,
            members: members.map(function (m) { return { bib: m.bib, name: m.name, aff: m.aff }; }),
            ev: evOut, warn: warn
          });
        });
        teams.sort(function (x, y) {
          if (x.any !== y.any) return y.any ? 1 : -1;
          return y._t - x._t || (x.team < y.team ? -1 : 1);
        });
        assignRanks(teams, function (x) { return x.any; }, function (x, y) { return y._t - x._t; });
        teams.forEach(function (t) { delete t._t; delete t.any; });
      }
      aa.forEach(function (x) { delete x._t; delete x._d; delete x._e; });
      out['aa_' + g] = aa;
      out['team_' + g] = teams;
    });

    // 速報の「得点速報」表示用：新しい順に RECENT_MAX 件と、得点済みの一覧（新着と訂正の見分けに使う）
    news.sort(function (x, y) { return y.at - x.at; });
    out.recent = { items: news.slice(0, RECENT_MAX), scored: scoredBibs };

    out.roster = roster;
    var groupList = Object.keys(groups).sort(cmpBib).map(function (k) { return { name: k, M: groups[k].M, F: groups[k].F, squads: Object.keys(groups[k].squads).sort(cmpBib) }; });
    out.meta = {
      compName: cfg.compName,
      compDate: cfg.compDate,
      rule: cfg.rule,
      ruleLabel: LABELS.rule[cfg.rule],
      eJudges: cfg.eJudges,
      eInputMode: cfg.eInputMode,
      eMethod: cfg.eMethod,
      eMethodLabel: LABELS.eMethod[cfg.eMethod],
      digits: cfg.digits,
      roundMode: cfg.roundMode,
      hsBonusMode: cfg.hsBonusMode,
      tieBreak: cfg.tieBreak,
      teamEnabled: cfg.teamEnabled,
      teamSize: cfg.teamSize,
      teamBestN: cfg.teamBestN,
      teamMode: cfg.teamMode,
      liveInterval: cfg.liveInterval,
      events: { M: activeEvents(cfg, 'M').map(function (e) { return e.code; }), F: activeEvents(cfg, 'F').map(function (e) { return e.code; }) },
      groups: groupList,
      counts: {
        M: roster.filter(function (r) { return r.gender === 'M'; }).length,
        F: roster.filter(function (r) { return r.gender === 'F'; }).length,
        scores: scoredCount
      },
      lastScoreAt: lastUpdate ? new Date(lastUpdate).toISOString() : null,
      builtAt: new Date().toISOString(),
      version: String(Date.now())
    };
    return out;
  }

  /** 選手を 組 → 名簿順 に並べる（組なしは最後）。元の配列は変えない */
  function sortBySquad(list) {
    return list.map(function (a, i) { return { a: a, i: i }; }).sort(function (x, y) {
      var sx = String(x.a.squad || ''), sy = String(y.a.squad || '');
      if (sx !== sy) { if (!sx) return 1; if (!sy) return -1; return cmpBib(sx, sy); }
      return x.i - y.i;
    }).map(function (x) { return x.a; });
  }

  function cmpBib(a, b) {
    var na = Number(a), nb = Number(b);
    if (isFinite(na) && isFinite(nb) && na !== nb) return na - nb;
    a = String(a); b = String(b);
    return a < b ? -1 : a > b ? 1 : 0;
  }

  function normGender(v) {
    var s = String(v || '').trim().toUpperCase();
    if (['M', 'MALE', '男', '男子', 'MAG', '1'].indexOf(s) >= 0) return 'M';
    if (['F', 'W', 'FEMALE', '女', '女子', 'WAG', '2'].indexOf(s) >= 0) return 'F';
    return '';
  }

  /** 名簿の「団体登録」欄：○ など何か書いてあれば登録、空欄や ×・なし・個人 などは登録なし（旧「団体名」欄の名前も登録として扱う） */
  function isTeamEntry(v) {
    var s = String(v === undefined || v === null ? '' : v).normalize('NFKC').trim().toLowerCase();
    return s !== '' && ['×', '✕', '✖', 'x', '-', '‐', '−', 'ー', '―', 'なし', '無', '無し', '個人', '個人のみ', '未登録', '不参加', 'いいえ', 'false', '0', 'no', 'n', 'off'].indexOf(s) < 0;
  }
  /** 所属が同じかどうかの比較用（空白と全角・半角の違いは無視する） */
  function teamKey(aff) { return String(aff || '').normalize('NFKC').replace(/\s+/g, ''); }

  /** 名簿検証（CSV取込プレビュー・GAS側確定時の両方で使用） */
  function validateRoster(rows) {
    var errors = [], warnings = [], seen = {}, ok = [];
    rows.forEach(function (r, i) {
      var line = i + 2;
      var bib = String(r.bib || '').trim();
      var name = String(r.name || '').trim();
      var g = normGender(r.gender);
      var e = [];
      if (!bib) e.push('ゼッケン未入力');
      if (!name) e.push('氏名未入力');
      if (!g) e.push('性別が不正（' + (r.gender || '空') + '）');
      if (!String(r.group || '').trim()) warnings.push(line + '行目: 班が未入力（班別入力の対象外になります）');
      if (String(r.squad || '').trim() && !String(r.group || '').trim()) warnings.push(line + '行目: 組があるのに班が未入力');
      var entry = isTeamEntry(r.team_entry !== undefined ? r.team_entry : r.team_name);
      if (entry && !teamKey(r.affiliation)) warnings.push(line + '行目: 団体登録がありますが所属が未入力（団体の集計に入りません）');
      if (bib && seen[bib]) e.push('ゼッケン重複（' + seen[bib] + '行目と重複）');
      if (bib && !seen[bib]) seen[bib] = line;
      if (e.length) errors.push(line + '行目: ' + e.join(' / '));
      else ok.push({
        bib: bib, name: name, affiliation: String(r.affiliation || '').trim(), gender: g,
        team_entry: entry ? '○' : '', group: String(r.group || '').trim(), squad: String(r.squad || '').trim()
      });
    });
    return {
      ok: ok, errors: errors, warnings: warnings,
      total: rows.length,
      male: ok.filter(function (r) { return r.gender === 'M'; }).length,
      female: ok.filter(function (r) { return r.gender === 'F'; }).length
    };
  }

  return {
    MICRO: MICRO,
    EVENTS: EVENTS,
    GENDER_LABEL: GENDER_LABEL,
    LABELS: LABELS,
    DEFAULT_CONFIG: DEFAULT_CONFIG,
    toMicro: toMicro,
    roundMicro: roundMicro,
    fromMicro: fromMicro,
    fmt: fmt,
    normalizeConfig: normalizeConfig,
    activeEvents: activeEvents,
    eventByCode: eventByCode,
    computeE: computeE,
    computeScore: computeScore,
    assignRanks: assignRanks,
    buildAggregates: buildAggregates,
    normGender: normGender,
    validateRoster: validateRoster,
    isTeamEntry: isTeamEntry,
    cmpBib: cmpBib,
    sortBySquad: sortBySquad
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = GymCore;
