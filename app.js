/* SORA（Sabae Online Results App） - フロントエンド（速報 / 班別入力 / 帳票PDF / 管理） */
(function () {
  'use strict';

  var C = GymCore;
  // 画面の置き場所：GAS配信 / 手元での確認（localhost・ファイル） / 外部公開（GitHub Pages など）
  var FROM_GAS = window.GSP_INITIAL_MODE !== undefined;
  var IS_LOCAL = !FROM_GAS && /^(localhost|127\.0\.0\.1|)$/.test(location.hostname);
  var params = new URLSearchParams(location.search);
  var HOSTED = !FROM_GAS && (!IS_LOCAL || params.get('hosted') === '1');   // 手元では ?hosted=1 で公開時の動作を確認できる
  // 大会の切り替え（?t=名前）。一覧に登録した接続先だけを使う
  var TOUR = HOSTED ? String(params.get('t') || '') : '';
  var TOURS = window.GSP_TOURNAMENTS || {};
  var TOUR_OK = !TOUR || Object.prototype.hasOwnProperty.call(TOURS, TOUR);
  // 過去の大会（保存した結果）：?r=ID で開いたとき、GAS から渡されたとき、または予備のHTMLファイル。最終結果だけを出す
  var PAST_DATA = window.GSP_ARCHIVE_DATA || null;
  var PAST_ID = window.GSP_ARCHIVE_ID || params.get('r') || '';
  var PAST = !!(PAST_DATA || window.GSP_ARCHIVE_ID || params.has('r'));
  var LS = {
    api: 'gsp_api_url',
    auth: 'gsp_auth_v1',
    judge: 'gsp_judge_name',
    admin: 'gsp_admin_pass',
    draft: 'gsp_draft_',
    eDirect: 'gsp_e_direct',
    demo: 'gsp_demo_db_v1',
    live: 'gsp_live_view',
    print: 'gsp_print_opts_v2'
  };
  // 同じ画面を複数の大会で使うため、端末に残す値を大会ごとに分ける
  if (TOUR) Object.keys(LS).forEach(function (k) { LS[k] = LS[k] + (k === 'draft' ? TOUR + '_' : '@' + TOUR); });

  // ==================================================================
  // ユーティリティ
  // ==================================================================
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  // 過去の大会では端末の記憶を読み書きしない（今の速報で見ていたタブや検索を変えないため）
  function lsGet(k, def) { if (PAST) return def; try { var v = localStorage.getItem(k); return v === null ? def : JSON.parse(v); } catch (e) { return def; } }
  function lsSet(k, v) { if (PAST) return; try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 容量超過等 */ } }
  // 管理画面のログイン（タブを閉じるまで）。保存機能を止めている端末でも、画面が出なくならないようにする
  function ssGet(k) { try { return sessionStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function ssSet(k, v) { try { sessionStorage.setItem(k, v); } catch (e) { /* noop */ } }
  function ssDel(k) { try { sessionStorage.removeItem(k); } catch (e) { /* noop */ } }
  function lsDel(k) { if (PAST) return; try { localStorage.removeItem(k); } catch (e) { /* noop */ } }
  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function fmtTime(iso) {
    if (!iso) return '-';
    var d = new Date(iso);
    if (isNaN(d)) return '-';
    return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }
  function fmtDateTime(d) {
    return d.getFullYear() + '/' + pad(d.getMonth() + 1) + '/' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function toast(msg, type, ms) {
    var el = document.createElement('div');
    el.className = 'toast ' + (type || '');
    el.textContent = msg;
    $('#toast').appendChild(el);
    setTimeout(function () { el.remove(); }, ms || 3200);
  }
  function evName(code) { var e = C.eventByCode(code); return e ? e.name : code; }
  function rankBadge(r) {
    if (!r) return '<div class="rank-badge none">-</div>';
    return '<div class="rank-badge ' + (r <= 3 ? 'r' + r : '') + '">' + r + '</div>';
  }
  function f(v, dg) { return C.fmt(v, dg === undefined ? state.digits : dg); }
  /** スマホの幅（縦向き）か、スマホの横向き。得点を短く表示する */
  var PHONE = window.matchMedia('(max-width: 739.9px), (max-height: 500px) and (orientation: landscape)');
  /** D・ND・SB・加点の表示。スマホは小数1桁、それ以外は設定の桁数（E・決定点は常に設定の桁数＝f） */
  function f1(v) {
    if (!PHONE.matches || v === null || v === undefined || v === '') return f(v);
    return dec1(v);
  }
  function dec1(v) { return (Math.round(Number(v || 0) * 10 + 1e-6) / 10).toFixed(1); }
  /** 「D 5.2」などを途中で改行させないまとまりにする */
  function part(label, v) { return '<span class="part">' + label + ' ' + v + '</span>'; }

  // ==================================================================
  // API（GAS / デモ）
  // ==================================================================
  if (IS_LOCAL && !HOSTED && params.get('api')) lsSet(LS.api, params.get('api'));
  // GAS 配信・外部公開では決められた接続先だけを使う（URLや端末に残った値で別の接続先へ送らせない）
  function apiUrl() {
    if (HOSTED && TOUR) return TOUR_OK ? TOURS[TOUR] : '';
    if (FROM_GAS || HOSTED) return window.GSP_DEFAULT_API_URL || '';
    return lsGet(LS.api, '') || window.GSP_DEFAULT_API_URL || '';
  }
  function isDemo() { return !PAST && !apiUrl(); }

  function fetchJson(url, opt, timeoutMs) {
    var ctrl = window.AbortController ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, timeoutMs || 25000) : null;
    opt = opt || {};
    if (ctrl) opt.signal = ctrl.signal;
    return fetch(url, opt).then(function (r) {
      if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { retry: r.status >= 500 || r.status === 429 });
      return r.json();
    }).catch(function (e) {
      if (e.name === 'AbortError') throw Object.assign(new Error('通信タイムアウト'), { retry: true });
      if (e.retry === undefined) e.retry = true; // ネットワーク断
      throw e;
    }).finally(function () { if (timer) clearTimeout(timer); });
  }

  var Api = {
    get: function (q) {
      if (isDemo()) return Demo.get(q);
      var qs = Object.keys(q).map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(q[k]); }).join('&');
      return fetchJson(apiUrl() + (apiUrl().indexOf('?') >= 0 ? '&' : '?') + qs, { method: 'GET' });
    },
    post: function (body) {
      if (isDemo()) return Demo.post(body);
      // 入力用・管理用URLの鍵を添える（鍵の無い速報URLからは入力・管理できない）
      if (window.GSP_KEY) body = Object.assign({ k: window.GSP_KEY }, body);
      // text/plain にすることで CORS プリフライトを回避（GAS は OPTIONS 非対応）
      return fetchJson(apiUrl(), { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) }, 40000);
    },
    /** 指数バックオフ付きリトライ（1s,2s,4s,8s,16s + ゆらぎ） */
    postRetry: function (body, onRetry, maxTry) {
      maxTry = maxTry || 5;
      var attempt = 0;
      function once() {
        attempt++;
        return Api.post(body).then(function (res) {
          if (res && res.ok === false && res.retry && attempt < maxTry) return backoff(res.error);
          return res;
        }, function (err) {
          if (err.retry && attempt < maxTry) return backoff(err.message);
          throw err;
        });
      }
      function backoff(reason) {
        var wait = Math.pow(2, attempt - 1) * 1000 + Math.floor(Math.random() * 400);
        if (onRetry) onRetry(attempt, wait, reason);
        return sleep(wait).then(once);
      }
      return once();
    }
  };

  // ---------------- デモ用バックエンド（GAS と同じ API を localStorage で模擬）
  var Demo = (function () {
    function db() {
      var d = lsGet(LS.demo, null);
      if (!d) {
        d = { config: Object.assign({}, C.DEFAULT_CONFIG), adminPass: '0000', passcodes: {}, athletes: [], scores: {}, log: [] };
        lsSet(LS.demo, d);
      }
      return d;
    }
    function save(d) { lsSet(LS.demo, d); cacheAgg = null; }
    var cacheAgg = null;
    function agg() {
      if (cacheAgg) return cacheAgg;
      var d = db();
      cacheAgg = C.buildAggregates(d.config, d.athletes, Object.keys(d.scores).map(function (k) { return d.scores[k]; }));
      return cacheAgg;
    }
    function delay(v) { return new Promise(function (r) { setTimeout(function () { r(JSON.parse(JSON.stringify(v))); }, 150); }); }
    function pass(d, g, ev, code) {
      if (String(code) === String(d.adminPass)) return true;
      if (d.passcodes[g + '|' + ev] !== String(code)) throw new Error('パスコードが違います');
      return false;
    }
    function groupsOf(list) {
      var g = {};
      list.forEach(function (a) {
        if (!a.group) return;
        g[a.group] = g[a.group] || { name: a.group, M: 0, F: 0, squads: {} };
        g[a.group][C.normGender(a.gender)]++;
        if (a.squad) g[a.group].squads[a.squad] = 1;
      });
      return Object.keys(g).sort(C.cmpBib).map(function (k) { var x = g[k]; return { name: x.name, M: x.M, F: x.F, squads: Object.keys(x.squads).sort(C.cmpBib) }; });
    }
    function get(q) {
      if (q.action === 'ping') return delay({ ok: true, demo: true });
      var a = agg();
      var keys = String(q.keys || 'meta').split(',');
      if (q.since && q.since === a.meta.version) return delay({ ok: true, notModified: true, meta: a.meta });
      var data = { meta: a.meta };
      keys.forEach(function (k) { data[k] = a[k] === undefined ? (k.indexOf('ev_') === 0 ? [] : null) : a[k]; });
      return delay({ ok: true, data: data });
    }
    function post(b) {
      try {
        var d = db();
        var admin = function () { if (String(b.adminPass) !== String(d.adminPass)) throw new Error('管理者パスワードが違います'); };
        switch (b.action) {
          case 'auth': {
            pass(d, b.group, b.event, b.passcode);
            var gen = b.event.charAt(0);
            var aths = C.sortBySquad(agg().roster.filter(function (x) { return x.group === String(b.group) && x.gender === gen; }));
            var bibs = aths.map(function (x) { return x.bib; });
            var sc = Object.keys(d.scores).map(function (k) { return d.scores[k]; }).filter(function (s) { return s.event === b.event && bibs.indexOf(s.bib) >= 0; });
            return delay({ ok: true, athletes: aths, scores: sc, config: d.config });
          }
          case 'submit': {
            var isAdm = pass(d, b.group, b.event, b.passcode);
            var ath = agg().roster.filter(function (x) { return x.bib === String(b.bib); })[0];
            if (!ath) throw new Error('名簿にありません');
            if (!isAdm && ath.group !== String(b.group)) throw new Error('この班の選手ではありません');
            var inp = b.input || {};
            var rec = { bib: String(b.bib), event: b.event, status: inp.dns ? 'DNS' : 'OK', dns: !!inp.dns, d: inp.d, judges: inp.judges || [], eDirect: inp.eDirect, nd: inp.nd, sb: inp.sb, hb: inp.hb, updatedAt: new Date().toISOString(), updatedBy: b.judge || '' };
            var calc = C.computeScore(rec, d.config);
            if (!calc.entered) throw new Error('D または E を入力してください');
            var key = rec.bib + '|' + rec.event;
            var upd = !!d.scores[key];
            d.scores[key] = rec;
            d.log.push({ t: rec.updatedAt, id: b.requestId, key: key, total: calc.total });
            if (d.log.length > 500) d.log = d.log.slice(-500);
            save(d);
            return delay({ ok: true, score: calc, version: agg().meta.version, updated: upd });
          }
          case 'adminLogin': admin(); return delay({ ok: true });
          case 'adminGetConfig': admin(); return delay({ ok: true, config: d.config, passcodes: d.passcodes, rosterCount: d.athletes.length, groups: groupsOf(d.athletes) });
          case 'adminSaveConfig': {
            admin();
            var n = C.normalizeConfig(Object.assign({}, d.config, b.config));
            Object.keys(C.DEFAULT_CONFIG).forEach(function (k) { d.config[k] = n[k]; });
            if (b.config.adminPass && String(b.config.adminPass).length >= 4) d.adminPass = String(b.config.adminPass);
            save(d);
            return delay({ ok: true, meta: agg().meta });
          }
          case 'adminImport': {
            admin();
            var v = C.validateRoster(b.athletes || []);
            if (v.errors.length) return delay({ ok: false, error: 'エラー行があります', errors: v.errors });
            if (b.mode === 'append') {
              var ex = d.athletes.map(function (x) { return x.bib; });
              var dup = v.ok.filter(function (x) { return ex.indexOf(x.bib) >= 0; });
              if (dup.length) throw new Error('既存名簿とbibが重複: ' + dup.map(function (x) { return x.bib; }).slice(0, 10).join(', '));
              d.athletes = d.athletes.concat(v.ok);
            } else d.athletes = v.ok;
            save(d);
            return delay({ ok: true, imported: v.ok.length, counts: agg().meta.counts });
          }
          case 'adminGenPasscodes': {
            admin();
            if (b.overwrite) d.passcodes = {};
            var created = 0, used = {};
            Object.keys(d.passcodes).forEach(function (k) { used[d.passcodes[k]] = 1; });
            groupsOf(d.athletes).forEach(function (g) {
              ['M', 'F'].forEach(function (gen) {
                if (!g[gen]) return;
                C.activeEvents(C.normalizeConfig(d.config), gen).forEach(function (ev) {
                  var k = g.name + '|' + ev.code;
                  if (d.passcodes[k]) return;
                  var code; do { code = String(Math.floor(Math.random() * 10000)).padStart(4, '0'); } while (used[code]);
                  used[code] = 1; d.passcodes[k] = code; created++;
                });
              });
            });
            save(d);
            return delay({ ok: true, created: created, passcodes: d.passcodes });
          }
          case 'adminRebuild': admin(); cacheAgg = null; return delay({ ok: true, meta: agg().meta });
          case 'adminResetScores': admin(); if (b.confirm !== 'RESET') throw new Error('確認文字列が違います'); d.scores = {}; save(d); return delay({ ok: true, meta: agg().meta });
          case 'demoSeed': d.athletes = sampleAthletes(); d.scores = sampleScores(d.athletes, C.normalizeConfig(d.config)); d.passcodes = {}; save(d); return delay({ ok: true });
          case 'demoWipe': lsDel(LS.demo); cacheAgg = null; return delay({ ok: true });
        }
        throw new Error('unknown action');
      } catch (e) {
        return delay({ ok: false, error: e.message });
      }
    }
    function sampleAthletes() {
      var sei = ['佐藤', '鈴木', '高橋', '田中', '伊藤', '渡辺', '山本', '中村', '小林', '加藤', '吉田', '山田', '佐々木', '山口', '松本', '井上', '木村', '林', '清水', '山崎'];
      var mei = { M: ['翔', '蓮', '大和', '陽翔', '湊', '悠真', '颯', '樹', '律', '奏太'], F: ['陽菜', '結衣', '凛', '芽依', '葵', '咲良', '美羽', '杏', '心春', '紗希'] };
      var schools = ['鯖江高', '武生高', '敦賀高', '福井工大附', '丸岡高', '藤島高', '羽水高', '勝山高'];
      var list = [], bib = 101;
      ['M', 'F'].forEach(function (g) {
        var n = g === 'M' ? 60 : 40;
        for (var i = 0; i < n; i++) {
          var sch = schools[i % schools.length];
          list.push({
            bib: String(bib++), name: sei[(i * 7 + (g === 'F' ? 3 : 0)) % sei.length] + ' ' + mei[g][i % 10], affiliation: sch, gender: g,
            team_entry: i < 40 ? '○' : '', group: String((i % (g === 'M' ? 6 : 4)) + 1) + '班', squad: String(Math.floor(i / (g === 'M' ? 6 : 4)) % 2 + 1) + '組'
          });
        }
      });
      return list;
    }
    function sampleScores(aths, cfg) {
      var out = {};
      aths.forEach(function (a) {
        C.activeEvents(cfg, a.gender).forEach(function (ev) {
          if (Math.random() < 0.25) return;
          var judges = [];
          for (var j = 0; j < cfg.eJudges; j++) judges.push((7 + Math.random() * 2.2).toFixed(1));
          out[a.bib + '|' + ev.code] = {
            bib: a.bib, event: ev.code, status: 'OK', d: (3 + Math.random() * 2.5).toFixed(1), judges: judges,
            nd: Math.random() < 0.15 ? '0.3' : '', sb: Math.random() < 0.2 ? '0.1' : '', hb: '', updatedAt: new Date().toISOString()
          };
        });
      });
      return out;
    }
    return { get: get, post: post };
  })();

  // ==================================================================
  // アプリ状態・ルーティング
  // ==================================================================
  var state = { mode: 'live', meta: null, digits: 3 };
  var MODES = ['live', 'input', 'print', 'admin'];
  // GAS 配信時、スタッフ鍵なしの観客用URLでは速報のみに固定（判定できない場合も固定＝安全側）
  // GAS 配信時の権限：public＝速報のみ / staff＝入力＋速報 / admin＝管理＋入力＋速報（帳票はスプレッドシートから）
  // 判定できない場合は public（安全側）。ローカルで直接開いた場合（GSP_INITIAL_MODE なし）は dev＝全画面
  var ROLE_MODES = { dev: MODES, public: ['live'], staff: ['input', 'live'], admin: ['admin', 'input', 'live'] };
  var ROLE = 'public', ALLOWED = ROLE_MODES.public;
  function setRole(r) {
    ROLE = ROLE_MODES[r] ? r : 'public';
    ALLOWED = ROLE_MODES[ROLE];
    // 権限外の画面ボタンは置かない（速報のみの場合はナビごと消す）
    $$('#nav button').forEach(function (b) { if (ALLOWED.indexOf(b.dataset.mode) < 0) b.remove(); });
    if (ALLOWED.length <= 1) { if ($('#nav')) $('#nav').remove(); document.body.classList.add('live-only'); }
    else $('#nav').style.gridTemplateColumns = 'repeat(' + ALLOWED.length + ', 1fr)';
  }
  /** 外部公開時の鍵は # の後ろに置く（# 以降は画面の配信元へ送られない） */
  function hashParams() { return new URLSearchParams(location.hash.replace(/^#/, '')); }
  /** 権限を決める。外部公開では鍵を GAS に確認してもらう */
  function resolveRole() {
    if (PAST) return Promise.resolve('public');
    if (FROM_GAS) return Promise.resolve(window.GSP_ROLE === 'staff' || window.GSP_ROLE === 'admin' ? window.GSP_ROLE : 'public');
    if (!HOSTED) return Promise.resolve('dev');
    var k = hashParams().get('k');
    if (!k) return Promise.resolve('public');
    window.GSP_KEY = k;
    return Api.postRetry({ action: 'role' }, null, 3).then(function (r) {
      if (!r.ok) throw new Error(r.error);
      if (r.role === 'public') throw new Error('このURLは無効です。再発行された新しいURLで開き直してください');
      return r.role;
    }).catch(function (e) {
      window.GSP_KEY = '';
      toast('速報だけを表示しています。' + e.message, 'err', 9000);
      return 'public';
    });
  }
  var cleanup = null;

  function setMode(m, push) {
    if (MODES.indexOf(m) < 0) m = 'live';
    if (ALLOWED.indexOf(m) < 0) m = ALLOWED[0];
    state.mode = m;
    document.body.classList.toggle('is-live', m === 'live');
    if (push !== false && !FROM_GAS && !HOSTED) {
      // GAS（HtmlService）配信時は iframe 内のため URL 書き換えは行わない
      try {
        var p = new URLSearchParams(location.search);
        p.set('mode', m);
        p.delete('api');
        history.replaceState(null, '', location.pathname + '?' + p.toString());
      } catch (e) { /* noop */ }
    }
    $$('#nav button').forEach(function (b) { b.classList.toggle('active', b.dataset.mode === m); });
    if (cleanup) { cleanup(); cleanup = null; }
    window.scrollTo(0, 0);
    // 画面ごとに新しい入れ物を使う。前の画面あての通信が遅れて届いても、いまの画面を書き換えない
    var old = $('#app'), el = old.cloneNode(false);
    old.replaceWith(el);
    ({ live: Live, input: Input, print: Print, admin: Admin })[m].mount(el);
  }

  function applyMeta(meta) {
    if (!meta) return;
    state.meta = meta;
    state.digits = meta.digits;
    Live.head();
    $('#hdr-comp').textContent = (meta.compName || '') + (meta.compDate ? ' ・ ' + meta.compDate : '');
    document.title = (meta.compName || 'Sabae Online Results App') + ' | SORA';
  }

  function loadMeta(tries) {
    return Api.get({ action: 'live', keys: 'meta' }).then(function (r) {
      if (!r.ok) throw new Error(r.error || '取得失敗');
      applyMeta(r.data ? r.data.meta : r.meta);
      return state.meta;
    }).catch(function (e) {
      // 混雑時は間隔をあけて取り直す
      if (!(tries > 1)) throw e;
      return sleep(1500 + Math.random() * 3000).then(function () { return loadMeta(tries - 1); });
    });
  }

  // ==================================================================
  // 速報（200人同時閲覧）
  // ==================================================================
  var Live = (function () {
    var view = lsGet(LS.live, { tab: 'aa', gender: 'M', event: '', q: '' });
    var store = {};       // key -> data
    var storeVer = {};    // key -> version
    var version = null;
    var inFlight = false;
    var timer = null, tick = null;
    var nextAt = 0, lastOk = null, lastErr = null, fails = 0;
    // 「今すぐ更新」の連打対策。閲覧と得点の送信は同時処理の枠（約30件）を共有するため、押せる間隔をあけ、一斉に押されても通信の開始をばらす
    var MANUAL_GAP = 15000, MANUAL_SPREAD = 3000;
    var lastTry = 0, waiting = false;
    var root;

    function neededKeys() {
      var g = view.gender;
      if (view.tab === 'aa') return ['aa_' + g];
      if (view.tab === 'team') return ['team_' + g];
      if (view.tab === 'ev') return ['ev_' + (view.event || defaultEvent(g))];
      return [];
    }
    function defaultEvent(g) {
      var m = state.meta;
      var list = m && m.events ? m.events[g] : [];
      return list && list.length ? list[0] : (g === 'M' ? 'M_FX' : 'F_UB');
    }

    function refresh(manual) {
      if (PAST) return loadPast();
      if (inFlight) return Promise.resolve();
      inFlight = true; waiting = false; lastTry = Date.now();
      renderStatus();
      var keys = neededKeys();
      var allFresh = version && keys.every(function (k) { return storeVer[k] === version; });
      var q = { action: 'live', keys: ['meta', 'recent'].concat(keys).join(',') };
      var gap = lastOk ? Date.now() - lastOk.getTime() : 0;
      if (allFresh && News.ready()) q.since = version;
      return Api.get(q).then(function (r) {
        if (!r.ok) throw new Error(r.error || '取得失敗');
        lastOk = new Date(); lastErr = null; fails = 0;
        if (r.notModified) { applyMeta(r.meta); return; }
        var meta = r.data.meta;
        applyMeta(meta);
        version = meta.version;
        Object.keys(r.data).forEach(function (k) { store[k] = r.data[k]; storeVer[k] = version; });
        if (state.mode !== 'live') return;   // 読み込み中に別の画面へ移った
        if (hasView()) renderBody();
        var shown = News.receive(r.data.recent, gap);
        if (manual && !shown) toast('最新の速報に更新しました', 'ok', 1600);
      }).catch(function (e) {
        lastErr = e.message; fails++;
        if (manual && state.mode === 'live') toast('更新失敗: ' + e.message, 'err');
      }).then(function () {
        inFlight = false;
        if (state.mode !== 'live') return;   // 別の画面にいる間は自動更新を続けない（戻ったときに取り直す）
        // 取得中に男女・種目を切り替えていたら、続けてその分を取りに行く
        if (!lastErr && $('#live-body', root) && !hasView()) return refresh(false);
        schedule();
        renderStatus();
      });
    }
    /** 過去の大会：保存した結果を1回だけ読み込む（自動更新・新着の表示はしない） */
    var past = null;      // 読み込んだ結果
    function loadPast() {
      if (inFlight || past) return Promise.resolve();
      inFlight = true;
      $('#live-body', root).innerHTML = '<div class="empty">読み込み中</div>';
      return (PAST_DATA ? Promise.resolve({ ok: true, archive: PAST_DATA }) : Api.get({ action: 'archive', r: PAST_ID })).then(function (r) {
        if (!r.ok) { pastError(r.code ? r.error : '', !r.code); return; }
        if (!r.archive || r.archive.format !== 1) { pastError('この結果を表示できません。ページを読み込み直してください', false); return; }
        past = r.archive;
        pastTools(true);
        version = 'past';
        Object.keys(past.data).forEach(function (k) { store[k] = past.data[k]; storeVer[k] = version; });
        applyMeta(past.data.meta);
        if (scoreOnly()) ['placeholder', 'aria-label'].forEach(function (a) { $('#live-q', root).setAttribute(a, '氏名・所属で探す'); });
        renderBody();
      }).catch(function (e) { console.error(e); pastError('', true); }).then(function () { inFlight = false; renderStatus(); });
    }
    function pastTools(on) {
      ['.lv-bar', '.lv-tools', '#live-gender'].forEach(function (s) { $(s, root).classList.toggle('hidden', !on); });
    }
    function pastError(msg, retry) {
      pastTools(false);
      $('#lv-comp', root).textContent = '過去の大会';
      $('#hdr-comp').textContent = '';
      $('#live-body', root).innerHTML = '<div class="empty">' + esc(msg || '読み込めませんでした') + (retry ? '<br><button class="lv-refresh" id="past-retry">もう一度読み込む</button>' : '') + '</div>';
      if (retry) $('#past-retry', root).onclick = loadPast;   // GAS の画面では読み込み直し（reload）が使えない
    }

    /** 「今すぐ更新」：前回の通信から15秒たつまでは通信せず、残り時間を知らせる */
    function manualRefresh() {
      if (inFlight || waiting) return;
      var left = MANUAL_GAP - (Date.now() - lastTry);
      if (left > 0) { toast('あと' + Math.ceil(left / 1000) + '秒で更新できます', '', 1600); return; }
      waiting = true;
      clearTimeout(timer); nextAt = 0;
      timer = setTimeout(function () { refresh(true); }, Math.random() * MANUAL_SPREAD);
      renderStatus();
    }
    function hasView() { return !!version && neededKeys().every(function (k) { return storeVer[k] === version; }); }

    function schedule() {
      clearTimeout(timer);
      if (document.hidden) { nextAt = 0; return; }
      var base = ((state.meta && state.meta.liveInterval) || 60) * 1000;
      // 失敗時は 3〜6秒 → 6〜12秒 → … と間隔をあけ（最長で通常の間隔）、普段も間隔をばらして一斉アクセスを避ける
      var wait = lastErr ? Math.min(base, 3000 * Math.pow(2, Math.min(fails, 6) - 1) * (1 + Math.random())) : base * (1 + Math.random() * 0.2);
      nextAt = Date.now() + wait;
      timer = setTimeout(function () { refresh(false); }, wait);
    }

    function onVis() {
      if (document.hidden) { clearTimeout(timer); nextAt = 0; waiting = false; renderStatus(); }
      else {
        // 復帰時：前回取得から一定時間経過していれば即更新
        var base = ((state.meta && state.meta.liveInterval) || 60) * 1000;
        if (!lastOk || Date.now() - lastOk.getTime() > base / 2) refresh(false); else schedule();
      }
    }

    function renderStatus() {
      var el = $('#live-status', root);
      if (!el) return;
      if (PAST) {
        el.innerHTML = past ? '<b>最終結果</b><span class="lv-sub">' + esc(fmtDay(past.data.meta.compDate)) + '</span>' : '';
        return;
      }
      var sec = nextAt ? Math.max(0, Math.round((nextAt - Date.now()) / 1000)) : null;
      var dot = lastErr ? 'err' : document.hidden || (!nextAt && !waiting) ? 'paused' : '';
      el.innerHTML = '<span class="dot ' + dot + '"></span>' +
        (lastErr ? '<span>' + (lastOk ? '<b class="lv-n">' + fmtTime(lastOk).slice(0, 5) + '</b> 時点の結果。' : '混み合っています。') + '自動でつなぎ直します</span>'
          : '<span>' + (lastOk ? '<b class="lv-n">' + fmtTime(lastOk).slice(0, 5) + '</b> 時点' : '読み込み中') + '</span>' +
            (sec !== null && !inFlight && !waiting ? '<span class="lv-sub"><span class="lv-n">' + sec + '</span>秒後に自動更新</span>' : (inFlight || waiting) && lastOk ? '<span class="lv-sub">更新中</span>' : ''));
      var b = $('#live-refresh', root);
      if (b) b.disabled = inFlight || waiting;
    }

    /** 大会名・開催日・男女の実施の有無（集計が届くたびに更新） */
    function head() {
      var el = root && $('#lv-comp', root), m = state.meta;
      if (!el || !m) return;
      el.textContent = m.compName || '体操競技大会';
      $('#lv-meta', root).textContent = m.compDate ? fmtDay(m.compDate) : '';
      ['M', 'F'].forEach(function (g) {
        var b = $('#live-gender [data-v="' + g + '"]', root), off = !(m.events[g] || []).length;
        b.disabled = off;
        $('small', b).textContent = off ? '実施なし' : '';
      });
      // 男子だけ・女子だけの大会では、実施する方を開く
      if (!(m.events[view.gender] || []).length) {
        var other = view.gender === 'M' ? 'F' : 'M';
        if ((m.events[other] || []).length) { view.gender = other; view.event = ''; saveView(); }
      }
    }
    function fmtDay(s) {
      var p = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
      return p ? p[1] + '年' + Number(p[2]) + '月' + Number(p[3]) + '日（' + '日月火水木金土'.charAt(new Date(p[1], p[2] - 1, p[3]).getDay()) + '）' : s;
    }

    function mount(el) {
      root = el;
      el.innerHTML =
        '<section class="lv-hero no-print"><div class="lv-wrap"><div>' +
        '  <div class="lv-top"><a class="sora-home" href="https://sites.google.com/view/sora-sabae" target="_blank" rel="noopener"><svg class="sora-mark" viewBox="0 0 220 100" aria-hidden="true"><use href="#sora-mark"/></svg><span class="lv-mark"><svg class="sora-word" viewBox="0 0 395 100" role="img" aria-label="SORA"><use href="#sora-word"/></svg><small>Sabae Online Results App</small></span></a>' + (isDemo() ? '<span class="badge-demo">デモ</span>' : '') + '</div>' +
        '  <h1 id="lv-comp">体操競技大会</h1><p class="lv-meta" id="lv-meta"></p></div>' +
        '  <div class="lv-glasses" id="live-gender" role="group" aria-label="男子・女子の切り替え">' +
        '    <button data-v="M">男子<small></small></button><span class="lv-bridge" aria-hidden="true"></span><button data-v="F">女子<small></small></button>' +
        '  </div>' +
        '</div></section>' +
        '<div class="lv-bar no-print"><div class="lv-wrap">' +
        '  <div class="lv-tabs" id="live-tab"><button data-v="aa">個人総合</button><button data-v="ev">種目別</button><button data-v="team">団体</button></div>' +
        '  <div class="lv-events" id="live-events"></div>' +
        '</div></div>' +
        '<div class="lv-wrap">' +
        '  <div class="lv-tools no-print">' +
        '    <input type="search" id="live-q" placeholder="氏名・所属・ゼッケンで探す" aria-label="氏名・所属・ゼッケンで探す">' +
        '    <div class="lv-status" id="live-status"></div>' +
        (PAST ? '' : '    <button class="lv-refresh" id="live-refresh">今すぐ更新</button>') +
        '  </div>' +
        '  <div id="live-body" class="lv-list"><div class="empty">読み込み中</div></div>' +
        '</div>';
      $('#live-q', el).value = view.q || '';
      if (!PAST) $('#live-refresh', el).onclick = manualRefresh;
      $('#live-tab', el).onclick = function (e) { var v = e.target.dataset.v; if (v) { view.tab = v; saveView(); syncControls(); ensureData(); } };
      $('#live-gender', el).onclick = function (e) { var b = e.target.closest('button'), v = b && !b.disabled && b.dataset.v; if (v && v !== view.gender) { view.gender = v; view.event = ''; saveView(); syncControls(); ensureData(); } };
      $('#live-events', el).onclick = function (e) { var v = e.target.dataset.v; if (v) { view.event = v; saveView(); syncControls(); ensureData(); } };
      var qt;
      $('#live-q', el).oninput = function (e) { clearTimeout(qt); qt = setTimeout(function () { view.q = e.target.value; saveView(); renderBody(); }, 200); };
      if (!PAST) document.addEventListener('visibilitychange', onVis);
      if (PHONE.addEventListener) PHONE.addEventListener('change', onPhone);   // 向きを変えたら桁数を合わせ直す
      if (!PAST) tick = setInterval(renderStatus, 1000);
      head();
      syncControls();
      refresh(false);
      cleanup = function () { clearTimeout(timer); waiting = false; clearInterval(tick); document.removeEventListener('visibilitychange', onVis); if (PHONE.removeEventListener) PHONE.removeEventListener('change', onPhone); News.stop(); };
    }

    function onPhone() { if (hasView()) renderBody(); }
    function saveView() { lsSet(LS.live, view); }
    function ensureData() {
      if (hasView()) renderBody();
      else { $('#live-body', root).innerHTML = '<div class="empty">読み込み中</div>'; refresh(false); }
    }
    function syncControls() {
      $$('#live-tab button', root).forEach(function (b) { press(b, b.dataset.v === view.tab); });
      $$('#live-gender button', root).forEach(function (b) { press(b, b.dataset.v === view.gender); });
      var evEl = $('#live-events', root);
      if (view.tab === 'ev') {
        var list = state.meta && state.meta.events ? state.meta.events[view.gender] : C.EVENTS[view.gender].map(function (e) { return e.code; });
        if (!view.event || list.indexOf(view.event) < 0) view.event = list[0];
        evEl.innerHTML = list.map(function (c) { return '<button class="' + (c === view.event ? 'active' : '') + '" aria-pressed="' + (c === view.event) + '" data-v="' + c + '">' + esc(evName(c)) + '</button>'; }).join('');
        evEl.classList.remove('hidden');
      } else evEl.classList.add('hidden');
    }

    function press(b, on) { b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); }

    function match(x) {
      var q = (view.q || '').trim().toLowerCase();
      if (!q) return true;
      return [x.name, x.aff, x.bib, x.team].join(' ').toLowerCase().indexOf(q) >= 0;
    }

    /** 得点だけの過去大会（D・E・ゼッケンの記録がない） */
    function scoreOnly() { return !!(state.meta && state.meta.scoreOnly); }
    function scoreOnlyNote() { return scoreOnly() ? '<p class="lv-rule">この大会ではDスコア等の詳細を表示しません</p>' : ''; }
    function none(msg) {
      return '<div class="empty">' + ((view.q || '').trim() ? '「' + esc(view.q.trim()) + '」は見つかりません。氏名・所属' + (scoreOnly() ? '' : '・ゼッケン') + 'の一部で探せます' : msg) + '</div>';
    }
    /** 1行＝順位・名前・得点。押すと内訳が開く。cells＝幅の広い画面だけに出す列 [[値, 添え字]…] */
    function row(rank, name, bib, sub, score, scoreSub, detail, cells) {
      return '<details class="lv-row' + (rank && rank <= 3 ? ' p' + rank : '') + '"><summary>' +
        '<span class="lv-rank' + (rank ? '' : ' none') + '">' + (rank || '-') + '</span>' +
        '<span class="lv-who"><span class="lv-name">' + esc(name) + '</span><span class="lv-aff">' + (bib ? '<span class="lv-n">' + esc(bib) + '</span>' : '') + sub + '</span></span>' +
        (cells || []).map(function (c) { return '<span class="lv-cell"><span class="lv-n">' + c[0] + '</span>' + (c[1] ? '<small>' + c[1] + '</small>' : '') + '</span>'; }).join('') +
        '<span class="lv-score"><span class="lv-n">' + score + '</span>' + scoreSub + '</span></summary>' + detail + '</details>';
    }
    /** 幅の広い画面だけに出す、列の見出し */
    function cols(who, names, last) {
      return '<div class="lv-cols"><span>順位</span><span>' + who + '</span>' + names.map(function (n) { return '<span class="lv-cell">' + esc(n) + '</span>'; }).join('') + '<span class="lv-last">' + last + '</span></div>';
    }
    function span(t) { return t ? '<span>' + esc(t) + '</span>' : ''; }
    function prog(done, of) {
      var s = '';
      for (var i = 0; i < of; i++) s += '<i class="' + (i < done ? 'on' : '') + '"></i>';
      return '<span class="lv-prog" title="' + done + '/' + of + '種目 終了"><span class="lv-dots" aria-hidden="true">' + s + '</span><span class="lv-ptxt">' + (done >= of ? '全種目終了' : done + '/' + of + '種目') + '</span></span>';
    }

    function renderBody() {
      var body = $('#live-body', root);
      if (!body) return;
      syncControls();
      var g = view.gender, dg = state.digits;
      var evs = state.meta ? state.meta.events[g] : [];
      // 自動更新しても、開いている内訳は閉じない
      var scope = view.tab + '_' + g + '_' + (view.tab === 'ev' ? view.event : '');
      var open = body.dataset.scope === scope ? $$('details[open]', body).map(function (d) { return d.dataset.id; }) : [];
      var html = '', ids = [], names = [];
      if (view.tab === 'aa') {
        var aa = (store['aa_' + g] || []).filter(match);
        if (!aa.length) { body.innerHTML = none('まだ選手がいません。名簿が登録されると、ここに順位が出ます'); return; }
        names = evs.map(evName);
        html = scoreOnlyNote() + cols('選手', names, '合計') + aa.map(function (a) {
          ids.push(a.bib || a.name);
          return row(a.rank, a.name, a.bib, span(a.aff) + (a.group || a.squad ? '<span class="lv-sq">' + esc([a.group, a.squad].filter(Boolean).join(' ')) + '</span>' : ''), f(a.total, dg), prog(a.done, a.of),
            '<div class="bd aa">' + evs.map(function (c) {
              var s = a.ev[c];
              return '<div class="bd-item"><div class="k"><span>' + esc(evName(c)) + '</span><span>' + (s && s.r ? s.r + '位' : '') + '</span></div>' +
                '<div class="v">' + (!s ? '-' : s.st === 'DNS' ? '棄権' : f(s.t, dg)) + '</div>' +
                (s && s.st !== 'DNS' && !scoreOnly() ? '<div class="s parts">' + part('D', f1(s.d)) + part('E', f(s.e, dg)) + (s.nd ? part('ND', f1(s.nd)) : '') + (s.sb ? part('SB', f1(s.sb)) : '') + (s.hb ? part('加点', f1(s.hb)) : '') + '</div>' : '') +
                '</div>';
            }).join('') + '</div>',
            evs.map(function (c) { var s = a.ev[c]; return !s ? ['-'] : s.st === 'DNS' ? ['棄権'] : [f(s.t, dg), s.r ? s.r + '位' : '']; }));
        }).join('');
      } else if (view.tab === 'ev') {
        var code = view.event || defaultEvent(g);
        var list = (store['ev_' + code] || []).filter(match);
        if (!list.length) { body.innerHTML = none(esc(evName(code)) + 'の得点はまだありません。最初の得点が入ると、ここに順位が出ます'); return; }
        var hasHb = list.some(function (r) { return r.hb !== null && r.hb !== undefined; });
        names = scoreOnly() ? [] : ['D', 'E', 'ND', 'SB'].concat(hasHb ? ['高校加点'] : []);
        html = scoreOnlyNote() + cols('選手', names, '決定点') + list.map(function (r) {
          var dns = r.st === 'DNS', plain = dns || scoreOnly();
          ids.push(r.bib || r.name);
          return row(r.rank, r.name, r.bib, span(r.aff), dns ? '棄権' : f(r.t, dg), plain ? '' : '<span class="lv-de parts">' + part('D', f1(r.d)) + part('E', f(r.e, dg)) + '</span>',
            plain ? '' : '<div class="bd">' +
              bdi('D（難度）', f1(r.d), r.hb !== null && r.hb !== undefined && r.d !== r.d0 ? part('元D', f1(r.d0)) : '') +
              bdi('E（出来栄え）', f(r.e, dg)) +
              bdi('ND（減点）', r.nd ? '-' + f1(r.nd) : '-') +
              bdi('SB（着地加点）', r.sb ? '+' + f1(r.sb) : '-') +
              (r.hb !== null && r.hb !== undefined ? bdi('高校加点', r.hb ? '+' + f1(r.hb) : '-') : '') +
              '</div>',
            plain ? names.map(function () { return ['-']; }) : [[f1(r.d)], [f(r.e, dg)], [r.nd ? '-' + f1(r.nd) : '-'], [r.sb ? '+' + f1(r.sb) : '-']].concat(hasHb ? [[r.hb ? '+' + f1(r.hb) : '-']] : []));
        }).join('');
      } else {
        var teams = (store['team_' + g] || []).filter(function (t) {
          var q = (view.q || '').trim().toLowerCase();
          return !q || (t.team + ' ' + t.members.map(function (m) { return m.name; }).join(' ')).toLowerCase().indexOf(q) >= 0;
        });
        if (state.meta && !state.meta.teamEnabled) { body.innerHTML = '<div class="empty">この大会では団体の順位を出しません</div>'; return; }
        if (!teams.length) { body.innerHTML = none('団体のデータはまだありません'); return; }
        var tev = state.meta.teamMode === 'aa' ? [] : evs;
        names = tev.map(evName);
        html = '<p class="lv-rule">' + '団体登録した同じ所属の選手で1チーム（' + state.meta.teamSize + '名まで出場）。' + (state.meta.teamMode === 'aa' ? '個人総合' : '種目ごと') + 'の上位' + state.meta.teamBestN + '名の得点を合計します</p>' + cols('チーム', names, '合計') +
          teams.map(function (t) {
            ids.push(t.team);
            return row(t.rank, t.team, '', '<span>' + t.members.length + '名</span>' + (t.warn.length ? '<span class="tag warn">' + esc(t.warn.join(' ')) + '</span>' : ''), f(t.total, dg), '',
              '<div class="bd">' + Object.keys(t.ev).map(function (c) {
                var e = t.ev[c];
                return '<div class="bd-item"><div class="k"><span>' + esc(c === 'AA' ? '個人総合' : evName(c)) + '</span></div>' +
                  '<div class="v">' + f(e.t, dg) + '</div><div class="s">' + e.adopted.map(function (x) { return esc(x.name) + ' ' + f(x.t, dg); }).join('<br>') + '</div></div>';
              }).join('') + '</div>' +
              '<p class="lv-members">メンバー：' + t.members.map(function (m) { return esc(m.name); }).join('、') + '</p>',
              tev.map(function (c) { return [t.ev[c] ? f(t.ev[c].t, dg) : '-']; }));
          }).join('');
      }
      body.innerHTML = html;
      body.classList.toggle('is-aa', view.tab === 'aa');
      // 列の数だけ幅を並べる（列がないときは指定なし。repeat(0) は無効になり配置が崩れるため）
      body.style.setProperty('--cells', names.length ? 'repeat(' + names.length + ', var(--cw, 54px))' : '');
      body.dataset.scope = scope;
      $$('details', body).forEach(function (d, i) { d.dataset.id = ids[i]; if (open.indexOf(String(ids[i])) >= 0) d.open = true; });
    }
    function bdi(k, v, s) { return '<div class="bd-item"><div class="k"><span>' + k + '</span></div><div class="v">' + v + '</div>' + (s ? '<div class="s">' + s + '</div>' : '') + '</div>'; }

    return { mount: mount, head: head };
  })();

  // ==================================================================
  // 得点速報（速報ページに重ねて、新しく入った得点を7秒間表示する）
  // ==================================================================
  var News = (function () {
    var SHOW_MS = 7000, PER_PAGE = 4, MAX_PAGES = 8;
    var LATE_MS = 120000;    // 保存の順番待ちで、少し古い時刻の得点が後から届くことがある
    var AWAY_MS = 180000;    // これより長く更新が空いた後は、溜まった分を流さず最新の1枚だけ出す
    var seen = null;         // 'M_FX|101' -> 得点の内容。null＝まだ一度も受け取っていない
    var newest = 0, queue = [], timer = null, el = null;

    function sig(x) { return [x.t, x.d, x.e, x.nd, x.sb].join('|'); }

    /** 前回との差から新着・訂正を選んで表示する。戻り値＝今回表示する件数 */
    function receive(recent, gap) {
      if (!recent || !recent.items) return 0;
      var first = seen === null, fresh = [], next = {};
      if (first) seen = {};
      recent.items.forEach(function (x) {
        var k = x.event + '|' + x.bib, known = seen[k] !== undefined;
        if (!first && seen[k] !== sig(x) && ((known && seen[k] !== true) || x.at > newest - LATE_MS)) {
          x.fix = known;
          fresh.push(x);
        }
      });
      Object.keys(recent.scored || {}).forEach(function (ev) {
        recent.scored[ev].forEach(function (b) { var k = ev + '|' + b; next[k] = seen[k] === undefined ? true : seen[k]; });
      });
      recent.items.forEach(function (x) { next[x.event + '|' + x.bib] = sig(x); newest = Math.max(newest, x.at); });
      seen = next;
      if (!fresh.length) return 0;
      fresh = fresh.slice(0, gap > AWAY_MS ? PER_PAGE : PER_PAGE * MAX_PAGES).reverse();   // 古い順に見せる
      // 表示待ちの選手が訂正されたら、古い方は出さない
      queue = queue.filter(function (q) { return !fresh.some(function (x) { return x.bib === q.bib && x.event === q.event; }); }).concat(fresh);
      if (!el) show();
      return fresh.length;
    }

    function show() {
      clearTimeout(timer);
      var page = queue.splice(0, PER_PAGE);
      if (!page.length) return hide();
      if (!el) {
        el = document.createElement('div');
        el.id = 'news';
        el.className = 'no-print';
        el.setAttribute('role', 'status');
        document.body.appendChild(el);
      }
      var one = page.length === 1;
      el.innerHTML = '<button class="nw" aria-label="得点速報を閉じる"><span class="nw-head"><b>得点速報</b>' +
        (queue.length ? '<span>このあと ' + queue.length + '件</span>' : '') + '</span>' +
        page.map(function (x) { return item(x, one); }).join('') +
        '<span class="nw-bar"><i style="animation-duration:' + SHOW_MS + 'ms"></i></span></button>';
      $('.nw', el).onclick = show;     // 押すと次へ（最後なら閉じる）
      timer = setTimeout(show, SHOW_MS);
    }

    function item(x, one) {
      var dg = state.digits;
      return '<span class="nw-item' + (one ? ' one' : '') + '">' +
        '<span class="nw-who"><span class="nw-ev">' + (x.event.charAt(0) === 'M' ? '男子 ' : '女子 ') + esc(evName(x.event)) + (x.fix ? '<em>訂正</em>' : '') + '</span>' +
        '<span class="nw-name">' + esc(x.name) + '</span><span class="nw-aff">' + esc(x.aff) + '</span></span>' +
        '<span class="nw-score"><span class="lv-n">' + f(x.t, dg) + '</span>' +
        '<span class="nw-rank">種目別 ' + x.r + '位' + (one && x.ar ? '　個人総合 ' + x.ar + '位' : '') + '</span></span>' +
        (one ? '<span class="nw-de"><span>D <b>' + f1(x.d) + '</b></span><span>E <b>' + f(x.e, dg) + '</b></span>' +
          (x.nd ? '<span>ND <b>-' + f1(x.nd) + '</b></span>' : '') + (x.sb ? '<span>SB <b>+' + f1(x.sb) + '</b></span>' : '') + '</span>' : '') +
        '</span>';
    }

    function hide() { clearTimeout(timer); if (el) el.remove(); el = null; }
    /** 速報ページを離れたとき。戻ったときは改めて最新の状態から数え直す */
    function stop() { hide(); queue = []; seen = null; newest = 0; }

    /** 比べる元（前回の状態）を持っているか */
    function ready() { return seen !== null; }

    return { receive: receive, ready: ready, stop: stop };
  })();

  // ==================================================================
  // 班別入力
  // ==================================================================
  var Input = (function () {
    var root, session = null; // {group, event, passcode, athletes, scores:{bib:rec}, config}
    var pending = {};         // bib -> true | '再試行n回目'（送信中）
    var errors = {};          // bib -> 送信失敗メッセージ
    var reqIds = {};          // bib -> requestId（同一内容の再送は冪等）
    var focusBib = null;      // 内訳表示中の bib
    var bulkRunning = false;
    var last = null;          // 直前に選んだ班・種目（認証に失敗したときに選び直させない）
    var sqFilter = null;      // 表示中の組（'*' = 全組、'' = 組なし、null = 未決定）

    function mount(el) {
      root = el;
      document.body.classList.add('wide');
      cleanup = function () { document.body.classList.remove('wide'); };
      if (session) return renderMain();
      renderLogin();
    }

    function renderLogin(err) {
      var groups = state.meta ? state.meta.groups : [];
      var saved = lsGet(LS.auth, {});
      root.innerHTML =
        '<div class="card"><h2>班別入力ログイン</h2><div class="stack">' +
        (err ? '<div class="errbox">' + esc(err) + '</div>' : '') +
        (groups.length ? '' : '<div class="warnbox">名簿（班）が未登録です。管理画面からCSV取込を行ってください。</div>') +
        '<div class="grid2"><label class="fld">班<select id="in-group">' + groups.map(function (g) {
          return '<option value="' + esc(g.name) + '">' + esc(g.name) + '（男' + g.M + '/女' + g.F + ((g.squads || []).length ? '・' + g.squads.length + '組' : '') + '）</option>';
        }).join('') + '</select></label>' +
        '<label class="fld">種目<select id="in-event"></select></label></div>' +
        '<label class="fld">4桁パスコード<input type="password" id="in-pass" inputmode="numeric" maxlength="8" autocomplete="off" placeholder="••••"></label>' +
        '<label class="fld">記録者名（任意）<input type="text" id="in-judge" maxlength="30" value="' + esc(lsGet(LS.judge, '')) + '"></label>' +
        '<label class="check"><input type="checkbox" id="in-keep" checked>この端末にパスコードを保持する</label>' +
        '<button class="btn orange block" id="in-login">入力を開始</button>' +
        (Object.keys(saved).length ? '<div class="small muted">保持中：' + Object.keys(saved).map(function (k) {
          var p = k.split('|'); return '<button class="chip" data-saved="' + esc(k) + '" style="margin:4px 4px 0 0">' + esc(p[0]) + ' ' + esc(evName(p[1])) + '</button>';
        }).join('') + ' <button class="btn sm ghost" id="in-forget">保持を全消去</button></div>' : '') +
        '</div></div>';
      var gSel = $('#in-group', root), eSel = $('#in-event', root);
      function fillEvents() {
        var g = groups.filter(function (x) { return x.name === gSel.value; })[0];
        var opts = [];
        ['M', 'F'].forEach(function (gen) {
          if (g && !g[gen]) return;
          var codes = state.meta ? state.meta.events[gen] : [];
          codes.forEach(function (c) { opts.push('<option value="' + c + '">' + C.GENDER_LABEL[gen] + ' ' + esc(evName(c)) + '</option>'); });
        });
        eSel.innerHTML = opts.join('');
        var k = gSel.value + '|' + eSel.value;
        $('#in-pass', root).value = saved[k] || '';
      }
      if (last && groups.some(function (g) { return g.name === last.group; })) gSel.value = last.group;
      gSel.onchange = fillEvents;
      eSel.onchange = function () { $('#in-pass', root).value = saved[gSel.value + '|' + eSel.value] || ''; };
      fillEvents();
      if (last && $$('option', eSel).some(function (o) { return o.value === last.event; })) { eSel.value = last.event; eSel.onchange(); }
      $('#in-login', root).onclick = function () { login(gSel.value, eSel.value, $('#in-pass', root).value, $('#in-keep', root).checked); };
      $('#in-pass', root).onkeydown = function (e) { if (e.key === 'Enter') $('#in-login', root).click(); };
      $$('[data-saved]', root).forEach(function (b) {
        b.onclick = function () { var p = b.dataset.saved.split('|'); login(p[0], p[1], saved[b.dataset.saved], true); };
      });
      var fg = $('#in-forget', root);
      if (fg) fg.onclick = function () { lsDel(LS.auth); renderLogin(); };
    }

    function login(group, event, pass, keep) {
      if (!group || !event) return toast('班と種目を選択してください', 'err');
      if (!pass) return toast('パスコードを入力してください', 'err');
      last = { group: group, event: event };
      var judgeEl = $('#in-judge', root);
      if (judgeEl) lsSet(LS.judge, judgeEl.value.trim());
      var btn = $('#in-login', root);
      if (btn) { btn.disabled = true; btn.textContent = '認証中…'; }
      Api.postRetry({ action: 'auth', group: group, event: event, passcode: pass }, null, 3).then(function (r) {
        if (!r.ok) throw new Error(r.error);
        var saved = lsGet(LS.auth, {});
        if (keep) saved[group + '|' + event] = pass; else delete saved[group + '|' + event];
        lsSet(LS.auth, saved);
        var scores = {};
        r.scores.forEach(function (s) { scores[s.bib] = s; });
        session = { group: group, event: event, passcode: pass, athletes: r.athletes, scores: scores, config: C.normalizeConfig(r.config) };
        pending = {}; errors = {}; reqIds = {}; focusBib = null; bulkRunning = false; sqFilter = null;
        renderMain();
      }).catch(function (e) {
        renderLogin(e.message || '認証に失敗しました');
      });
    }

    // ---------------- 一覧入力（班の全選手を表形式で入力） ----------------
    var FIELD_MAX = { d: 10, j: 10, ed: 10, nd: 10, sb: 1, hb: 5 };
    var FIELD_DEC = { d: 2, j: 2, ed: 2, nd: 1, sb: 1, hb: 1 };   // 自動表示する小数桁数
    // 許す小数桁数。直接入力のE決定点は審判の平均なので、大会が3桁なら3桁まで許す
    function maxDec(f) { return f === 'ed' ? Math.max(FIELD_DEC.ed, session.config.digits) : FIELD_DEC[f]; }
    function decimals(t) { var m = /\.(\d*)$/.exec(t); return m ? m[1].replace(/0+$/, '').length : 0; }
    /** 小数桁をそろえる（5 → 5.00）。桁が多い値・数値でない値は変えない */
    function pad(f, x) {
      var t = z2h(x);
      if (!/\d/.test(t) || !/^-?\d*\.?\d*$/.test(t)) return t;
      return decimals(t) <= FIELD_DEC[f] ? Number(t).toFixed(FIELD_DEC[f]) : t;
    }
    function isDirect() { return lsGet(LS.eDirect, false) === true; }

    function toStr(x) { return x === null || x === undefined ? '' : String(x); }
    function z2h(t) {
      return toStr(t).trim().replace(/[０-９．]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); }).replace(/[－ー−]/g, '-');
    }
    function normNum(x) { var t = z2h(x); return t !== '' && !isNaN(Number(t)) ? String(Number(t)) : t; }
    function emptyVal() { return { d: '', judges: [], eDirect: '', nd: '', sb: '', hb: '', dns: false }; }
    function fromSaved(sc) {
      return { d: toStr(sc.d), judges: (sc.judges || []).map(toStr), eDirect: toStr(sc.eDirect), nd: toStr(sc.nd), sb: toStr(sc.sb), hb: toStr(sc.hb), dns: sc.status === 'DNS' || sc.dns === true };
    }
    function sameVal(a, b) {
      var cfg = session.config;
      if (!!a.dns !== !!b.dns) return false;
      var ks = ['d', 'eDirect', 'nd', 'sb'];
      if (cfg.rule === 'HS') ks.push('hb');
      for (var k = 0; k < ks.length; k++) if (normNum(a[ks[k]]) !== normNum(b[ks[k]])) return false;
      for (var i = 0; i < cfg.eJudges; i++) if (normNum((a.judges || [])[i]) !== normNum((b.judges || [])[i])) return false;
      return true;
    }
    function draftKey(bib) { return LS.draft + session.event + '_' + bib; }
    function baseVal(bib) { var sc = session.scores[bib]; return sc ? fromSaved(sc) : emptyVal(); }
    function isDirty(bib, v) { return !sameVal(v, baseVal(bib)); }
    function cellBad(f, val) {
      var t = z2h(val);
      if (t === '') return false;
      return !/^-?\d*\.?\d*$/.test(t) || isNaN(Number(t)) || Math.abs(Number(t)) > FIELD_MAX[f] || decimals(t) > maxDec(f);
    }

    function fieldDefs(cfg) {
      var eLabel = cfg.eInputMode === 'deduction' ? 'E減点' : 'E';
      var defs = [{ f: 'd', label: 'D', title: 'Dスコア' }];
      if (isDirect()) defs.push({ f: 'ed', label: 'E', title: 'E決定点（直接入力）' });
      else for (var i = 0; i < cfg.eJudges; i++) defs.push({ f: 'j', i: i, label: eLabel + (cfg.eJudges > 1 ? (i + 1) : ''), title: (cfg.eInputMode === 'deduction' ? 'E減点' : 'E得点') + ' 審判' + (i + 1) });
      defs.push({ f: 'nd', label: 'ND', title: '中立減点' }, { f: 'sb', label: 'SB', title: 'スティックボーナス' });
      if (cfg.rule === 'HS') defs.push({ f: 'hb', label: '加点', title: '高校加点（' + C.LABELS.hsBonusMode[cfg.hsBonusMode] + '）' });
      return defs;
    }

    function renderMain() {
      var s = session, cfg = s.config, defs = fieldDefs(cfg);
      root.innerHTML =
        '<div class="card"><div class="row" style="justify-content:space-between">' +
        '<div><div style="font-weight:800;font-size:1.05rem">' + esc(s.group) + ' ・ ' + C.GENDER_LABEL[s.event.charAt(0)] + ' ' + esc(evName(s.event)) + '</div>' +
        '<div class="small muted">' + esc(C.LABELS.rule[cfg.rule]) + ' ・ ' + (isDirect() ? 'E決定点を直接入力' : 'E ' + cfg.eJudges + '名 ' + esc(C.LABELS.eMethod[cfg.eMethod]) + (cfg.eInputMode === 'deduction' ? ' ・ E減点入力' : '')) + ' ・ 小数' + cfg.digits + '桁</div></div>' +
        '<div class="row"><div class="small" id="in-count"></div><button class="btn sm ghost" id="in-switch">班・種目切替</button></div></div>' +
        (s.athletes.length ? '<div class="in-emode"><span class="small muted">E入力</span><div class="seg" id="in-emode">' +
          '<button data-v="0" class="' + (isDirect() ? '' : 'active') + '" aria-pressed="' + !isDirect() + '">審判ごと</button>' +
          '<button data-v="1" class="' + (isDirect() ? 'active' : '') + '" aria-pressed="' + isDirect() + '">決定点を直接</button></div></div>' : '') + '</div>' +
        (s.athletes.length ?
          '<div class="chips in-sq" id="in-sq"></div>' +
          '<div class="card in-card"><div class="grid-wrap"><table class="in-grid"><thead><tr>' +
          '<th class="c-ath">選手</th><th class="c-dns" title="棄権・未実施">DNS</th>' +
          defs.map(function (d) { return '<th title="' + esc(d.title) + '">' + esc(d.label) + '</th>'; }).join('') +
          '<th class="c-e" title="採用されたEスコア">E決定</th><th class="c-tot">得点</th><th class="c-st">状態</th><th class="c-act"></th>' +
          '</tr></thead><tbody>' + squadsOf().map(function (q) {
            return (hasSquads() ? '<tr class="sq-head" data-sq="' + esc(q) + '"><td colspan="' + (defs.length + 6) + '"><b>' + esc(q || '組なし') + '</b> <span class="small" data-sqcount="' + esc(q) + '"></span></td></tr>' : '') +
              s.athletes.filter(function (a) { return String(a.squad || '') === q; }).map(function (a) { return rowHtml(a, defs); }).join('');
          }).join('') + '</tbody></table></div>' +
          '<div class="small muted in-hint">Enter：右へ（行末で送信して次の選手へ） ／ ↑↓：上下の選手へ ／ 入力値は送信まで端末に一時保存されます</div></div>' +
          '<div class="in-bar"><div class="in-detail" id="in-detail"></div><button class="btn orange" id="in-send-all">未送信をすべて送信</button></div>'
          : '<div class="card"><div class="empty">この班・種目の対象選手がいません</div></div>');

      $('#in-switch', root).onclick = function () {
        if (sendingCount()) return toast('送信中です', 'err');
        session = null; renderLogin();
      };
      if (!s.athletes.length) return;
      $('#in-emode', root).onclick = function (e) {
        var b = e.target.dataset.v;
        if (b === undefined || (b === '1') === isDirect()) return;
        if (sendingCount() || bulkRunning) return toast('送信が終わってから切り替えてください', 'err');
        lsSet(LS.eDirect, b === '1');   // 入力途中の値は端末の一時保存から表示し直す
        focusBib = null;
        renderMain();
      };
      var tbody = $('.in-grid tbody', root);
      $$('tr[data-bib]', tbody).forEach(function (tr) {
        setHidden(tr, lsGet(draftKey(tr.dataset.bib), null) || baseVal(tr.dataset.bib));
        bindRow(tr); updateRow(tr);
      });
      if (sqFilter === null) {
        // 初期表示：未入力の選手がいる最初の組（組が1つ以下なら全組）
        var firstOpen = s.athletes.filter(function (a) { return !s.scores[a.bib]; })[0];
        sqFilter = squadsOf().length > 1 ? String((firstOpen || s.athletes[0]).squad || '') : '*';
      }
      applySquadFilter();
      $('#in-send-all', root).onclick = sendAll;
      updateSummary();
      renderDetail();
      var first = s.athletes.filter(function (a) { return !s.scores[a.bib] && inFilter(a.squad); })[0];
      if (first) setTimeout(function () { var c = $('tr[data-bib="' + cssEsc(first.bib) + '"] input.cell', tbody); if (c) c.focus(); }, 200);
    }

    function squadsOf() {
      var seen = {}, out = [];
      session.athletes.forEach(function (a) { var q = String(a.squad || ''); if (!seen[q]) { seen[q] = 1; out.push(q); } });
      return out;
    }
    function hasSquads() { return squadsOf().some(function (q) { return q !== ''; }); }
    function inFilter(q) { return sqFilter === '*' || sqFilter === null || String(q || '') === sqFilter; }
    function applySquadFilter() {
      $$('.in-grid tbody tr', root).forEach(function (tr) { tr.classList.toggle('hidden', !inFilter(tr.dataset.sq)); });
      renderSquadChips();
    }
    function squadCount(q) {
      var list = session.athletes.filter(function (a) { return q === null || String(a.squad || '') === q; });
      return { done: list.filter(function (a) { return session.scores[a.bib]; }).length, n: list.length };
    }
    function renderSquadChips() {
      var el = $('#in-sq', root);
      if (!el || !session) return;
      $$('[data-sqcount]', root).forEach(function (sp) { var c = squadCount(sp.dataset.sqcount); sp.textContent = '入力済 ' + c.done + ' / ' + c.n + '名'; });
      var qs = squadsOf();
      if (qs.length <= 1) { el.innerHTML = ''; el.classList.add('hidden'); return; }
      el.classList.remove('hidden');
      var all = squadCount(null);
      el.innerHTML = '<button class="chip ' + (sqFilter === '*' ? 'active' : '') + '" data-sqv="*">全組 <span class="num">' + all.done + '/' + all.n + '</span></button>' +
        qs.map(function (q) {
          var c = squadCount(q);
          return '<button class="chip ' + (sqFilter === q ? 'active' : '') + (c.done === c.n ? ' full' : '') + '" data-sqv="' + esc(q) + '">' + esc(q || '組なし') + ' <span class="num">' + c.done + '/' + c.n + '</span></button>';
        }).join('');
      $$('[data-sqv]', el).forEach(function (b) {
        b.onclick = function () {
          sqFilter = b.dataset.sqv;
          applySquadFilter();
          var vis = session.athletes.filter(function (a) { return inFilter(a.squad); });
          var first = vis.filter(function (a) { return !session.scores[a.bib]; })[0] || vis[0];
          var tr = first ? rowEl(first.bib) : null;
          if (tr) $('input.cell', tr).focus();
        };
      });
    }

    function cssEsc(s) { return String(s).replace(/["\\]/g, '\\$&'); }
    function rowEl(bib) { return root ? $('.in-grid tr[data-bib="' + cssEsc(bib) + '"]', root) : null; }

    function rowHtml(a, defs) {
      var draft = lsGet(draftKey(a.bib), null);
      var v = draft || baseVal(a.bib);
      return '<tr data-bib="' + esc(a.bib) + '" data-sq="' + esc(a.squad || '') + '">' +
        '<td class="c-ath"><div class="ath"><span class="bib">' + esc(a.bib) + '</span><div class="who"><div class="nm">' + esc(a.name) + '</div><div class="af">' + esc(a.aff) + '</div></div></div></td>' +
        '<td class="c-dns"><input type="checkbox" data-f="dns" ' + (v.dns ? 'checked' : '') + ' title="DNS（棄権・未実施）"></td>' +
        defs.map(function (d) {
          var val = pad(d.f, d.f === 'j' ? (v.judges || [])[d.i] : d.f === 'ed' ? v.eDirect : v[d.f]);
          return '<td><input class="cell" type="text" inputmode="decimal" autocomplete="off" data-f="' + d.f + '"' + (d.f === 'j' ? ' data-i="' + d.i + '"' : '') + ' value="' + esc(toStr(val)) + '" aria-label="' + esc(a.name + ' ' + d.title) + '"></td>';
        }).join('') +
        '<td class="c-e num" data-out="e"></td><td class="c-tot num" data-out="tot"></td><td class="c-st" data-out="st"></td>' +
        '<td class="c-act"><button class="btn sm" data-act="send">送信</button></td></tr>';
    }

    // いま画面に出ていない方のE入力（審判ごと⇔決定点）。画面側のE欄が空の間だけ有効にし、入力したら置き換える
    function setHidden(tr, v) { tr._hid = isDirect() ? { judges: (v.judges || []).slice() } : { eDirect: toStr(v.eDirect) }; }

    function readRow(tr) {
      var v = { judges: [], eDirect: '' }, hasE = false;
      $$('input.cell', tr).forEach(function (i) {
        var k = i.dataset.f, t = pad(k, i.value);
        if (k === 'j') v.judges[Number(i.dataset.i)] = t; else v[k === 'ed' ? 'eDirect' : k] = t;
        if ((k === 'j' || k === 'ed') && t !== '') hasE = true;
      });
      if (!hasE && tr._hid) { if (isDirect()) v.judges = tr._hid.judges.slice(); else v.eDirect = tr._hid.eDirect; }
      v.dns = $('[data-f=dns]', tr).checked;
      return v;
    }

    function bindRow(tr) {
      var bib = tr.dataset.bib;
      var cells = $$('input.cell', tr);
      function changed() {
        delete reqIds[bib]; delete errors[bib];
        var v = readRow(tr);
        if (isDirty(bib, v)) lsSet(draftKey(bib), v); else lsDel(draftKey(bib));
        updateRow(tr); updateSummary();
      }
      cells.forEach(function (inp, idx) {
        inp.oninput = changed;
        inp.onfocus = function () { setFocus(bib); try { inp.select(); } catch (e) { /* noop */ } };
        inp.onmouseup = function (e) { if (inp.selectionStart === 0 && inp.selectionEnd === inp.value.length) e.preventDefault(); };
        inp.onblur = function () { padCell(inp); };
        inp.onkeydown = function (e) {
          if (e.isComposing) return;
          if (e.key === 'Enter') {
            e.preventDefault();
            if (idx < cells.length - 1) return focusCell(cells[idx + 1]);
            if (isDirty(bib, readRow(tr))) sendRow(bib);
            moveRow(tr, 1, 0);
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            moveRow(tr, e.key === 'ArrowDown' ? 1 : -1, idx);
          }
        };
      });
      var dns = $('[data-f=dns]', tr);
      dns.onchange = changed;
      dns.onfocus = function () { setFocus(bib); };
      $('[data-act=send]', tr).onclick = function () { sendRow(bib); };
    }

    function padCell(inp) { var t = pad(inp.dataset.f, inp.value); if (t !== inp.value) inp.value = t; }
    function focusCell(c) { if (c) { c.focus(); } }
    function moveRow(tr, dir, idx) {
      var to = tr;
      do { to = dir > 0 ? to.nextElementSibling : to.previousElementSibling; } while (to && (!to.dataset.bib || to.classList.contains('hidden')));
      if (!to) { if (dir > 0) $('#in-send-all', root).focus(); return; }
      var cells = $$('input.cell', to);
      focusCell(cells[Math.min(idx, cells.length - 1)]);
    }

    function setFocus(bib) {
      if (focusBib === bib) return;
      focusBib = bib;
      $$('.in-grid tbody tr', root).forEach(function (r) { r.classList.toggle('focus', r.dataset.bib === bib); });
      renderDetail();
    }

    function updateRow(tr) {
      var cfg = session.config, dg = cfg.digits, bib = tr.dataset.bib;
      var v = readRow(tr), r = C.computeScore(v, cfg);
      var dirty = isDirty(bib, v), saved = !!session.scores[bib], busy = !!pending[bib];
      $$('input.cell', tr).forEach(function (i) { i.classList.toggle('bad', cellBad(i.dataset.f, i.value)); i.disabled = busy; });
      $('[data-f=dns]', tr).disabled = busy;
      tr.classList.toggle('dns', v.dns);
      tr.classList.toggle('dirty', dirty);
      tr.classList.toggle('done', saved && !dirty);
      tr.classList.toggle('err', !!errors[bib]);
      var warn = r.warnings.length + validate(v, cfg).length;
      var other = r.eDetail && r.status === 'OK' && (isDirect() ? r.eDetail.method !== 'direct' && r.eDetail.values.length : r.eDetail.method === 'direct');
      // もう一方の方法で入力済みなら、空のE欄に薄い文字で示す
      $$('input[data-f=j],input[data-f=ed]', tr).forEach(function (i) { i.placeholder = !other ? '' : i.dataset.f === 'ed' ? f(r.e, 2) : '直接'; });
      $('[data-out=e]', tr).innerHTML = r.status === 'DNS' || r.e === null || r.e === undefined ? '' :
        f(r.e, dg) + (other ? '<div class="src">' + (isDirect() ? '審判ごと' : '直接入力') + '</div>' : '');
      $('[data-out=tot]', tr).innerHTML = r.status === 'DNS' ? 'DNS' : r.entered ? f(r.total, dg) + (warn ? '<span class="w" title="' + esc(r.warnings.concat(validate(v, cfg)).join('\n')) + '">⚠</span>' : '') : '<span class="muted">-</span>';
      var st;
      if (busy) st = '<span class="tag">' + esc(pending[bib] === true ? '送信中…' : pending[bib]) + '</span>';
      else if (errors[bib]) st = '<span class="tag bad" title="' + esc(errors[bib]) + '">送信失敗</span>';
      else if (dirty) st = '<span class="tag warn">' + (saved ? '変更あり' : '未送信') + '</span>';
      else if (saved) st = '<span class="tag ok">済</span>';
      else st = '<span class="tag">未</span>';
      $('[data-out=st]', tr).innerHTML = st;
      var btn = $('[data-act=send]', tr);
      btn.disabled = busy || !(dirty || errors[bib]);
      btn.textContent = errors[bib] ? '再送信' : '送信';
      btn.classList.toggle('orange', dirty && !busy);
      if (bib === focusBib) renderDetail();
    }

    function dirtyBibs() {
      return session.athletes.map(function (a) { return a.bib; }).filter(function (bib) {
        var tr = rowEl(bib); return tr && !pending[bib] && isDirty(bib, readRow(tr));
      });
    }
    function sendingCount() { return Object.keys(pending).filter(function (k) { return pending[k]; }).length; }

    function updateSummary() {
      if (!session) return;
      var done = session.athletes.filter(function (a) { return session.scores[a.bib]; }).length;
      var n = dirtyBibs().length;
      var c = $('#in-count', root);
      if (c) c.innerHTML = '入力済 <b class="num">' + done + '</b> / ' + session.athletes.length + '名' + (n ? ' ・ 未送信 <b class="num" style="color:var(--orange)">' + n + '</b>' : '');
      var b = $('#in-send-all', root);
      renderSquadChips();
      if (b) { b.disabled = !n || bulkRunning; b.textContent = bulkRunning ? '一括送信中…' : '未送信をすべて送信（' + n + '）'; }
    }

    function renderDetail() {
      var el = $('#in-detail', root);
      if (!el) return;
      var tr = focusBib ? rowEl(focusBib) : null;
      if (!tr) { el.innerHTML = '<span class="muted2">行を選ぶと計算の内訳を表示します</span>'; return; }
      var cfg = session.config, dg = cfg.digits;
      var a = session.athletes.filter(function (x) { return x.bib === focusBib; })[0];
      var v = readRow(tr), r = C.computeScore(v, cfg);
      var head = '<b>#' + esc(a.bib) + ' ' + esc(a.name) + '</b>';
      var body;
      if (r.status === 'DNS') body = 'DNS';
      else if (!r.entered) body = 'D・Eを入力すると自動計算します';
      else {
        var ed = r.eDetail;
        body = 'E（' + (ed.method === 'direct' ? '直接入力）' : esc(C.LABELS.eMethod[ed.method]) + '）') + '<span class="num">' + ed.values.map(function (x) {
          return ed.cut.indexOf(x) >= 0 ? '<s style="opacity:.55">' + f(x, dg) + '</s>' : f(x, dg);
        }).join(' ') + '</span>' + (ed.method === 'direct' ? '' : ' → ') + '<span class="num">' + f(r.e, dg) + '</span>' +
          ' ・ D <span class="num">' + f(r.dEff, dg) + '</span>' +
          ' ・ ND <span class="num">-' + f(r.nd, dg) + '</span> ・ SB <span class="num">+' + f(r.sb, dg) + '</span>' +
          (cfg.rule === 'HS' && cfg.hsBonusMode === 'total' ? ' ・ 加点 <span class="num">+' + f(r.hb, dg) + '</span>' : '') +
          ' ＝ <b class="num tot">' + f(r.total, dg) + '</b>';
      }
      var w = r.warnings.concat(validate(v, cfg));
      if (errors[focusBib]) w.unshift('送信できませんでした：' + errors[focusBib]);
      el.innerHTML = head + ' ' + body + (w.length ? '<div class="w">' + w.map(esc).join(' ／ ') + '</div>' : '');
    }

    function validate(v, cfg) {
      var w = [];
      if (v.dns) return w;
      function chk(val, label, max, dec) {
        if (val === '' || val === undefined) return;
        if (!/^-?\d*\.?\d*$/.test(val) || isNaN(Number(val))) w.push(label + ' が数値ではありません');
        else if (Math.abs(Number(val)) > max) w.push(label + ' が大きすぎます（' + max + '以下）');
        else if (decimals(val) > dec) w.push(label + ' は小数' + dec + '桁までです');
      }
      chk(v.d, 'D', 10, maxDec('d'));
      v.judges.forEach(function (j, i) { chk(j, 'E' + (i + 1), 10, maxDec('j')); });
      chk(v.eDirect, 'E', 10, maxDec('ed'));
      chk(v.nd, 'ND', 10, maxDec('nd')); chk(v.sb, 'SB', 1, maxDec('sb')); chk(v.hb, '加点', 5, maxDec('hb'));
      return w;
    }

    // 1行送信。skipConfirm=true は一括送信時（確認済み）。結果は true/false
    function sendRow(bib, skipConfirm) {
      var tr = rowEl(bib);
      if (!tr || pending[bib]) return Promise.resolve(false);
      var cfg = session.config, v = readRow(tr);
      var r = C.computeScore(v, cfg), bad = validate(v, cfg);
      var stop = bad.filter(function (x) { return /数値ではありません|桁までです/.test(x); });
      if (stop.length) { toast('#' + bib + ' ' + stop.join(' ／ '), 'err', 4000); return Promise.resolve(false); }
      if (!r.entered) { toast('#' + bib + ' D または E を入力してください', 'err'); return Promise.resolve(false); }
      if (session.scores[bib] && !skipConfirm && !confirm('#' + bib + ' は入力済みです。上書きしますか？')) return Promise.resolve(false);
      var sess = session;
      // 送信中に速報へ移って戻ると表が作り直されるので、結果は今ある行に出す
      var refreshRow = function () { var now = rowEl(bib); if (now) updateRow(now); };
      $$('input.cell', tr).forEach(padCell);
      pending[bib] = true; delete errors[bib];
      if (!reqIds[bib]) reqIds[bib] = uuid();
      updateRow(tr); updateSummary();
      return Api.postRetry({
        action: 'submit', group: sess.group, event: sess.event, passcode: sess.passcode,
        bib: bib, input: v, requestId: reqIds[bib], judge: lsGet(LS.judge, '')
      }, function (n) {
        pending[bib] = '再試行' + n + '回目';
        if (session === sess) refreshRow();
      }).then(function (res) {
        delete pending[bib];
        if (!res.ok) throw new Error(res.error || '送信失敗');
        sess.scores[bib] = { bib: bib, event: sess.event, d: v.d, judges: v.judges, eDirect: v.eDirect, nd: v.nd, sb: v.sb, hb: v.hb, status: v.dns ? 'DNS' : 'OK', dns: v.dns };
        // 送信中に書き換えられていなければ下書きを消す
        tr = (session === sess && rowEl(bib)) || tr;
        if (session === sess) setHidden(tr, v);
        var cur = session === sess ? readRow(tr) : v;
        if (sameVal(cur, v)) lsDel(draftKey(bib));
        delete reqIds[bib];
        if (session === sess) { refreshRow(); updateSummary(); }
        toast('#' + bib + ' 送信完了：' + (res.score && res.score.status === 'DNS' ? 'DNS' : f(res.score ? res.score.total : r.total, cfg.digits)), 'ok', 1800);
        return true;
      }).catch(function (e) {
        delete pending[bib];
        errors[bib] = e.message || '送信失敗';
        toast('#' + bib + ' 送信失敗：' + errors[bib], 'err', 5000);
        if (session === sess && /パスコード/.test(errors[bib])) { session = null; if (state.mode === 'input') renderLogin(errors[bib]); return false; }
        if (session === sess) { refreshRow(); updateSummary(); }
        return false;
      });
    }

    function sendAll() {
      var bibs = dirtyBibs();
      if (!bibs.length) return;
      var over = bibs.filter(function (b) { return session.scores[b]; });
      if (over.length && !confirm('入力済みの ' + over.length + '名（#' + over.join(', #') + '）を上書きします。よろしいですか？')) return;
      bulkRunning = true; updateSummary();
      var ok = 0, ng = 0;
      bibs.reduce(function (p, bib) {
        return p.then(function () { if (!session) return; return sendRow(bib, true).then(function (r) { if (r) ok++; else ng++; }); });
      }, Promise.resolve()).then(function () {
        bulkRunning = false;
        if (!session) return;
        updateSummary();
        toast('一括送信：成功 ' + ok + '件' + (ng ? ' ／ 失敗・未送信 ' + ng + '件' : ''), ng ? 'err' : 'ok', 4000);
      });
    }

    return { mount: mount };
  })();

  // ==================================================================
  // 選択式 A4 帳票（PDF保存）
  // ==================================================================
  var Print = (function () {
    var root;
    var opts = lsGet(LS.print, { aa: true, ev: true, team: true, gender: 'both', events: [], orient: 'landscape' });

    function mount(el) {
      root = el;
      el.innerHTML =
        '<div class="card no-print"><h2>帳票出力（A4）</h2><div class="stack">' +
        '<div><div class="small muted" style="font-weight:700">出力対象</div><div class="row">' +
        chk('p-aa', '個人総合', opts.aa) + chk('p-ev', '種目別', opts.ev) + chk('p-team', '団体戦', opts.team) + '</div></div>' +
        '<div><div class="small muted" style="font-weight:700">カテゴリ</div><div class="seg" id="p-gender"><button data-v="M">男子</button><button data-v="F">女子</button><button data-v="both">両方</button></div></div>' +
        '<div id="p-ev-wrap"><div class="small muted" style="font-weight:700">種目（種目別）</div><div class="chips" id="p-events"></div></div>' +
        '<div><div class="small muted" style="font-weight:700">用紙向き</div><div class="seg" id="p-orient"><button data-v="landscape">A4 横</button><button data-v="portrait">A4 縦</button></div></div>' +
        '<div class="grid2"><button class="btn ghost" id="p-reload">プレビュー更新</button><button class="btn orange" id="p-print">印刷 / PDF保存</button></div>' +
        '<div class="small muted">印刷ダイアログで「送信先：PDFに保存」を選ぶとPDFファイルになります。背景色が出ない場合は「背景のグラフィック」をONにしてください。</div>' +
        '</div></div>' +
        '<div id="p-sheet" class="sheet"><div class="empty">読み込み中…</div></div>';
      $('#p-aa', el).onchange = $('#p-ev', el).onchange = $('#p-team', el).onchange = function () { readOpts(); render(); };
      $('#p-gender', el).onclick = function (e) { if (e.target.dataset.v) { opts.gender = e.target.dataset.v; sync(); render(); } };
      $('#p-orient', el).onclick = function (e) { if (e.target.dataset.v) { opts.orient = e.target.dataset.v; sync(); render(); } };
      $('#p-events', el).onclick = function (e) {
        var c = e.target.dataset.v; if (!c) return;
        var i = opts.events.indexOf(c);
        if (i >= 0) opts.events.splice(i, 1); else opts.events.push(c);
        sync(); render();
      };
      $('#p-reload', el).onclick = load;
      $('#p-print', el).onclick = function () { render(); setTimeout(function () { window.print(); }, 50); };
      sync();
      load();
    }
    function chk(id, label, on) { return '<label class="check" style="margin-right:12px"><input type="checkbox" id="' + id + '" ' + (on ? 'checked' : '') + '>' + label + '</label>'; }
    function readOpts() {
      opts.aa = $('#p-aa', root).checked; opts.ev = $('#p-ev', root).checked; opts.team = $('#p-team', root).checked;
      lsSet(LS.print, opts);
    }
    function genders() { return opts.gender === 'both' ? ['M', 'F'] : [opts.gender]; }
    function sync() {
      readOpts();
      $$('#p-gender button', root).forEach(function (b) { b.classList.toggle('active', b.dataset.v === opts.gender); });
      $$('#p-orient button', root).forEach(function (b) { b.classList.toggle('active', b.dataset.v === opts.orient); });
      var codes = [];
      genders().forEach(function (g) { codes = codes.concat(state.meta ? state.meta.events[g] : []); });
      if (!opts.events.length || !opts.events.some(function (c) { return codes.indexOf(c) >= 0; })) opts.events = codes.slice();
      $('#p-events', root).innerHTML = codes.map(function (c) {
        return '<button class="chip ' + (opts.events.indexOf(c) >= 0 ? 'active' : '') + '" data-v="' + c + '">' + C.GENDER_LABEL[c.charAt(0)] + ' ' + esc(evName(c)) + '</button>';
      }).join('');
      $('#p-ev-wrap', root).classList.toggle('hidden', !opts.ev);
      $('#print-page-style').textContent = '@page { size: A4 ' + opts.orient + '; margin: 10mm; }';
      lsSet(LS.print, opts);
    }

    var data = {};
    function load() {
      var keys = ['meta'];
      ['M', 'F'].forEach(function (g) {
        keys.push('aa_' + g, 'team_' + g);
        C.EVENTS[g].forEach(function (e) { keys.push('ev_' + e.code); });
      });
      $('#p-sheet', root).innerHTML = '<div class="empty">読み込み中…</div>';
      Api.get({ action: 'live', keys: keys.join(',') }).then(function (r) {
        if (!r.ok) throw new Error(r.error);
        data = r.data;
        applyMeta(data.meta);
        sync();
        render();
      }).catch(function (e) { $('#p-sheet', root).innerHTML = '<div class="errbox">取得失敗：' + esc(e.message) + '</div>'; });
    }

    function render() {
      var m = data.meta;
      if (!m) return;
      var dg = m.digits;
      var land = opts.orient === 'landscape';
      var blocks = [];
      // 高校加点を足す前のD（「Dスコアに加算」の設定では、集計上のDに加点が含まれるため）
      var rawD = function (x) { return x.d - (m.rule === 'HS' && m.hsBonusMode === 'd' ? Number(x.hb || 0) : 0); };
      genders().forEach(function (g) {
        var evs = m.events[g];
        var GL = C.GENDER_LABEL[g];
        if (opts.aa && (data['aa_' + g] || []).length) {
          var rows = data['aa_' + g];
          blocks.push('<div class="pblock"><h3>' + GL + ' 個人総合</h3><table class="pt aa"><colgroup><col style="width:5%"><col style="width:5%"><col style="width:15%">' +
            evs.map(function () { return '<col>'; }).join('') + '<col style="width:8%"></colgroup>' +
            '<thead><tr><th>順位</th><th>No.</th><th>氏名・所属</th>' + evs.map(function (c) { return '<th>' + esc(evName(c)) + '</th>'; }).join('') + '<th>合計</th></tr></thead><tbody>' +
            rows.map(function (a) {
              return '<tr><td>' + (a.rank || '-') + '</td><td class="num">' + esc(a.bib) + '</td><td class="l"><b>' + esc(a.name) + '</b><span class="s2">' + esc(a.aff) + '</span></td>' +
                evs.map(function (c) {
                  var s = a.ev[c];
                  if (!s) return '<td>-</td>';
                  if (s.st === 'DNS') return '<td>DNS</td>';
                  // 内訳は値が無くても必ず出す（ND・SB・加点は 0.0）
                  return '<td class="num"><b>' + f(s.t, dg) + '</b>' + (s.r ? ' (' + s.r + ')' : '') +
                    '<span class="s2">' + [part('D', dec1(rawD(s))), part('E', f(s.e, dg)), part('ND', dec1(s.nd)), part('SB', dec1(s.sb))].concat(m.rule === 'HS' ? [part('加点', dec1(s.hb))] : []).join(' ') + '</span></td>';
                }).join('') + '<td class="num tot">' + f(a.total, dg) + '</td></tr>';
            }).join('') + '</tbody></table><div class="small" style="font-size:.6rem;color:#4a5f7a;margin-top:2px">各種目：決定点（種目順位）と内訳' + (m.rule === 'HS' ? '。D は高校加点を含まない値' : '') + '</div></div>');
        }
        if (opts.ev) {
          evs.filter(function (c) { return opts.events.indexOf(c) >= 0; }).forEach(function (c) {
            var list = data['ev_' + c] || [];
            if (!list.length) return;
            var hs = m.rule === 'HS';
            var nJ = m.eJudges;
            blocks.push('<div class="pblock"><h3>' + GL + ' 種目別 ' + esc(evName(c)) + '</h3><table class="pt"><colgroup><col style="width:6%"><col style="width:7%"><col style="width:' + (land ? 15 : 18) + '%"><col style="width:' + (land ? 14 : 16) + '%">' +
              '<col><col><col>' + (land ? '<col style="width:' + (nJ * 4) + '%">' : '') + '<col><col>' + (hs ? '<col>' : '') + '<col style="width:10%"></colgroup>' +
              '<thead><tr><th>順位</th><th>No.</th><th>氏名</th><th>所属</th><th>D</th><th>E</th>' + (land ? '<th>E内訳</th>' : '') + '<th>ND</th><th>SB</th>' + (hs ? '<th>加点</th>' : '') + '<th>決定点</th></tr></thead><tbody>' +
              list.map(function (r) {
                var dns = r.st === 'DNS';
                return '<tr><td>' + (r.rank || '-') + '</td><td class="num">' + esc(r.bib) + '</td><td class="l">' + esc(r.name) + '</td><td class="l">' + esc(r.aff) + '</td>' +
                  (dns ? '<td colspan="' + (4 + (land ? 1 : 0) + (hs ? 1 : 0)) + '">DNS</td><td class="tot">DNS</td>' :
                    '<td class="num">' + dec1(rawD(r)) + '</td><td class="num">' + f(r.e, dg) + '</td>' +
                    (land ? '<td class="num" style="font-size:.58rem">' + (r.ej || []).map(function (v) { return f(v, dg); }).join(' ') + '</td>' : '') +
                    '<td class="num">' + (r.nd ? dec1(r.nd) : '-') + '</td><td class="num">' + (r.sb ? dec1(r.sb) : '-') + '</td>' + (hs ? '<td class="num">' + (r.hb ? dec1(r.hb) : '-') + '</td>' : '') +
                    '<td class="num tot">' + f(r.t, dg) + '</td>') + '</tr>';
              }).join('') + '</tbody></table></div>');
          });
        }
        if (opts.team && m.teamEnabled && (data['team_' + g] || []).length) {
          var teams = data['team_' + g];
          var keysEv = m.teamMode === 'aa' ? ['AA'] : evs;
          blocks.push('<div class="pblock"><h3>' + GL + ' 団体戦（' + esc(C.LABELS.teamMode[m.teamMode]) + ' ・ BEST ' + m.teamBestN + ' / 出場' + m.teamSize + '名）</h3>' +
            '<table class="pt"><colgroup><col style="width:6%"><col style="width:' + (land ? 16 : 20) + '%">' + keysEv.map(function () { return '<col>'; }).join('') + '<col style="width:10%"></colgroup>' +
            '<thead><tr><th>順位</th><th>団体名</th>' + keysEv.map(function (c) { return '<th>' + esc(c === 'AA' ? '個人総合' : evName(c)) + '</th>'; }).join('') + '<th>合計</th></tr></thead><tbody>' +
            teams.map(function (t) {
              return '<tr><td>' + (t.rank || '-') + '</td><td class="l"><b>' + esc(t.team) + '</b><span class="s2">' + t.members.map(function (x) { return esc(x.name); }).join('・') + '</span></td>' +
                keysEv.map(function (c) {
                  var e = t.ev[c];
                  if (!e) return '<td>-</td>';
                  return '<td class="num"><b>' + f(e.t, dg) + '</b><span class="s2">' + e.adopted.map(function (x) { return esc(x.name.split(' ')[0]) + ' ' + f(x.t, dg); }).join('<br>') + '</span></td>';
                }).join('') + '<td class="num tot">' + f(t.total, dg) + '</td></tr>';
            }).join('') + '</tbody></table><div class="small" style="font-size:.6rem;color:#4a5f7a;margin-top:2px">各列下段：採用メンバー（BEST ' + m.teamBestN + '）と得点</div></div>');
        }
      });
      var now = new Date();
      var header = '<div class="ph"><div><div class="t">' + esc(m.compName) + '</div><div class="m">' +
        (m.compDate ? '<span>開催日：' + esc(m.compDate) + '</span>' : '') +
        '<span>ルール：' + esc(m.ruleLabel) + '</span>' +
        '<span>E計算方式：' + esc(m.eMethodLabel) + '（審判' + m.eJudges + '名）</span>' +
        '<span>丸め：小数第' + dg + '位（' + esc(C.LABELS.roundMode[m.roundMode]) + '）</span>' +
        (m.rule === 'HS' ? '<span>高校加点：' + esc(C.LABELS.hsBonusMode[m.hsBonusMode]) + '</span>' : '') +
        '<span>出力日時：' + fmtDateTime(now) + '</span></div></div><svg class="sora-logo" viewBox="0 0 657 100" role="img" aria-label="SORA"><use href="#sora-logo"/></svg></div>';
      var html = blocks.length ? blocks.join('') : '<div class="empty">出力対象のデータがありません</div>';
      $('#p-sheet', root).innerHTML = header + html;
    }
    return { mount: mount };
  })();

  // ==================================================================
  // 管理（設定・CSV取込・パスコード・メンテナンス）
  // ==================================================================
  var Admin = (function () {
    var root, pass = ssGet(LS.admin), info = null, preview = null;

    function mount(el) {
      root = el;
      if (!pass) return renderLogin();
      Api.post({ action: 'adminGetConfig', adminPass: pass }).then(function (r) {
        if (!r.ok) { pass = ''; ssDel(LS.admin); return renderLogin(r.error); }
        info = r;
        render();
      }).catch(function (e) { renderLogin(e.message); });
      el.innerHTML = '<div class="empty">読み込み中…</div>';
    }

    function connCard() {
      if (HOSTED || FROM_GAS) return '';   // 接続先は固定
      return '<details class="card" ' + (isDemo() ? 'open' : '') + '><summary>接続設定（GAS Web アプリ URL）</summary><div class="stack">' +
        '<div class="small">' + (isDemo() ? '<span class="tag warn">デモモード</span> URL未設定のため、このブラウザ内（localStorage）だけで動作しています。' : '<span class="tag ok">GAS接続</span> ' + esc(apiUrl())) + '</div>' +
        '<label class="fld">Web アプリ URL（https://script.google.com/macros/s/…/exec）<input type="url" id="a-api" value="' + esc(lsGet(LS.api, '')) + '" placeholder="空欄＝' + (window.GSP_DEFAULT_API_URL ? 'index.html の既定URL' : 'デモモード') + '"></label>' +
        '<div class="grid2"><button class="btn ghost" id="a-api-test">接続テスト</button><button class="btn" id="a-api-save">保存</button></div>' +
        '</div></details>';
    }
    function bindConn() {
      if (!$('#a-api-save', root)) return;
      $('#a-api-save', root).onclick = function () {
        var v = $('#a-api', root).value.trim();
        if (v && !/^https:\/\//.test(v)) return toast('https:// から始まるURLを入力してください', 'err');
        if (v) lsSet(LS.api, v); else lsDel(LS.api);
        ssDel(LS.admin); pass = '';
        toast('保存しました。再読み込みします', 'ok');
        setTimeout(function () { location.reload(); }, 600);
      };
      $('#a-api-test', root).onclick = function () {
        var v = $('#a-api', root).value.trim();
        if (!v) return toast('デモモードです（URL未入力）');
        fetchJson(v + '?action=ping', { method: 'GET' }, 15000).then(function (r) {
          toast(r.ok ? '接続OK：' + r.time : 'NG：' + r.error, r.ok ? 'ok' : 'err');
        }).catch(function (e) { toast('接続失敗：' + e.message, 'err'); });
      };
    }

    function renderLogin(err) {
      root.innerHTML = '<div class="card"><h2>管理者ログイン</h2><div class="stack">' +
        (err ? '<div class="errbox">' + esc(err) + '</div>' : '') +
        '<label class="fld">管理者パスワード<input type="password" id="a-pass" autocomplete="current-password"></label>' +
        '<button class="btn orange block" id="a-login">ログイン</button>' +
        (isDemo() ? '<div class="small muted">デモモードの初期パスワードは <b class="num">0000</b> です。</div>' : '<div class="small muted">パスワードはスプレッドシートの「設定」シート「管理者パスワード」です。</div>') +
        '</div></div>' + connCard();
      bindConn();
      $('#a-login', root).onclick = function () {
        var p = $('#a-pass', root).value;
        Api.post({ action: 'adminLogin', adminPass: p }).then(function (r) {
          if (!r.ok) return renderLogin(r.error);
          pass = p; ssSet(LS.admin, p); mount(root);
        }).catch(function (e) { renderLogin(e.message); });
      };
      $('#a-pass', root).onkeydown = function (e) { if (e.key === 'Enter') $('#a-login', root).click(); };
    }

    function sel(id, val, map) {
      return '<select id="' + id + '">' + Object.keys(map).map(function (k) { return '<option value="' + k + '" ' + (String(val) === String(k) ? 'selected' : '') + '>' + esc(map[k]) + '</option>'; }).join('') + '</select>';
    }

    function render() {
      var c = C.normalizeConfig(info.config);
      var nums = {}; for (var i = 1; i <= 6; i++) nums[i] = i + '名';
      var evChecks = function (g) {
        var on = String(g === 'M' ? c.eventsM : c.eventsF).split(',');
        return C.EVENTS[g].map(function (e) { return '<label class="check" style="margin-right:10px"><input type="checkbox" class="a-ev" data-g="' + g + '" value="' + e.code + '" ' + (on.indexOf(e.code) >= 0 ? 'checked' : '') + '>' + e.name + '</label>'; }).join('');
      };
      root.innerHTML =
        '<div class="card"><div class="row" style="justify-content:space-between"><div><b>管理メニュー</b><div class="small muted">登録選手 ' + info.rosterCount + '名 ・ 班 ' + info.groups.length + '</div></div>' +
        '<button class="btn sm ghost" id="a-logout">ログアウト</button></div>' +
        ((info.warnings || []).length ? '<div class="warnbox" style="margin-top:10px"><b>確認してください</b><br>' + info.warnings.slice(0, 20).map(esc).join('<br>') + '</div>' : '') + '</div>' +

        // ---- 大会設定
        '<details class="card" open><summary>大会・ルール設定</summary><div class="stack">' +
        '<label class="fld">大会名<input type="text" id="c-compName" value="' + esc(c.compName) + '"></label>' +
        '<label class="fld">開催日<input type="date" id="c-compDate" value="' + esc(c.compDate) + '"></label>' +
        '<div class="grid2"><label class="fld">適用ルール' + sel('c-rule', c.rule, C.LABELS.rule) + '</label>' +
        '<label class="fld">高校加点の扱い' + sel('c-hsBonusMode', c.hsBonusMode, C.LABELS.hsBonusMode) + '</label></div>' +
        '<div class="grid2"><label class="fld">E審判人数' + sel('c-eJudges', c.eJudges, nums) + '</label>' +
        '<label class="fld">E入力形式' + sel('c-eInputMode', c.eInputMode, C.LABELS.eInputMode) + '</label></div>' +
        '<label class="fld">E計算方式' + sel('c-eMethod', c.eMethod, C.LABELS.eMethod) + '</label>' +
        '<div class="grid2"><label class="fld">小数桁数' + sel('c-digits', c.digits, { 3: '小数第3位（0.001）', 2: '小数第2位（0.01）' }) + '</label>' +
        '<label class="fld">端数処理' + sel('c-roundMode', c.roundMode, C.LABELS.roundMode) + '</label></div>' +
        '<label class="fld">種目別の同点処理' + sel('c-tieBreak', c.tieBreak, C.LABELS.tieBreak) + '</label>' +
        '<div><div class="fld">男子 実施種目</div><div class="row">' + evChecks('M') + '</div></div>' +
        '<div><div class="fld">女子 実施種目</div><div class="row">' + evChecks('F') + '</div></div>' +
        '<label class="check"><input type="checkbox" id="c-teamEnabled" ' + (c.teamEnabled ? 'checked' : '') + '>団体戦を集計する（名簿の「団体登録」が○の、同じ所属の選手で1チーム）</label>' +
        '<div class="grid3"><label class="fld">出場人数<input type="number" id="c-teamSize" min="1" max="20" value="' + c.teamSize + '"></label>' +
        '<label class="fld">採用 BEST N<input type="number" id="c-teamBestN" min="1" max="20" value="' + c.teamBestN + '"></label>' +
        '<label class="fld">速報更新(秒)<input type="number" id="c-liveInterval" min="30" max="60" value="' + c.liveInterval + '"></label></div>' +
        '<label class="fld">団体採用方式' + sel('c-teamMode', c.teamMode, C.LABELS.teamMode) + '</label>' +
        '<label class="fld">管理者パスワード変更（4文字以上・空欄は変更なし）<input type="password" id="c-adminPass" autocomplete="new-password"></label>' +
        '<button class="btn orange block" id="c-save">設定を保存（集計を再計算）</button>' +
        '</div></details>' +

        // ---- CSV取込
        '<details class="card" ' + (info.rosterCount ? '' : 'open') + '><summary>CSV名簿一括取込</summary><div class="stack">' +
        '<div class="small">列：<b>ゼッケン, 氏名, 所属, 性別, 団体登録, 班, 組</b>（性別は 男子/女子・男/女・M/F。団体登録＝団体に登録する選手は ○、個人のみは空欄。組＝班の中の小区分、空欄可）。UTF-8（BOM付き）/ Shift-JIS 対応。<br>スプレッドシートの「名簿」シートに直接入力しても登録できます。</div>' +
        '<button class="btn ghost block" id="csv-tpl">テンプレートCSVをダウンロード</button>' +
        '<div class="grid2"><label class="fld">文字コード' + sel('csv-enc', 'auto', { auto: '自動判定', 'utf-8': 'UTF-8', shift_jis: 'Shift-JIS' }) + '</label>' +
        '<label class="fld">取込方法' + sel('csv-mode', 'replace', { replace: '全件置換', append: '追加' }) + '</label></div>' +
        '<input type="file" id="csv-file" accept=".csv,text/csv">' +
        '<div id="csv-preview"></div>' +
        '</div></details>' +

        // ---- パスコード
        '<details class="card"><summary>班×種目パスコード</summary><div class="stack">' +
        '<div class="grid2"><button class="btn" id="pc-gen">未発行分を生成</button><button class="btn ghost" id="pc-regen">全て再発行</button></div>' +
        '<div class="small muted">管理者パスワードは全班・全種目の入力に使用できます。</div>' +
        '<div id="pc-list"></div><button class="btn ghost block" id="pc-copy">一覧をテキストでコピー</button>' +
        '</div></details>' +

        // ---- メンテナンス
        '<details class="card"><summary>メンテナンス</summary><div class="stack">' +
        '<button class="btn block" id="m-rebuild">速報キャッシュ再生成</button>' +
        (isDemo() ? '<button class="btn ghost block" id="m-seed">サンプルデータ投入（デモ）</button><button class="btn ghost block" id="m-wipe">デモデータを全消去</button>' : '') +
        '<button class="btn danger block" id="m-reset">全スコアを消去…</button>' +
        '<div class="small muted">帳票PDF・賞状は、スプレッドシートのメニュー「SORA」から作成します。</div>' +
        '</div></details>' + urlCard() + connCard();

      bindConn();
      $('#a-logout', root).onclick = function () { pass = ''; ssDel(LS.admin); renderLogin(); };
      $('#c-save', root).onclick = saveConfig;
      $('#csv-tpl', root).onclick = downloadTemplate;
      $('#csv-file', root).onchange = function (e) { if (e.target.files[0]) readCsv(e.target.files[0]); };
      $('#csv-enc', root).onchange = function () { var fl = $('#csv-file', root).files[0]; if (fl) readCsv(fl); };
      $('#pc-gen', root).onclick = function () { genPass(false); };
      $('#pc-regen', root).onclick = function () { if (confirm('全パスコードを再発行します。配布済みのコードは無効になります。よろしいですか？')) genPass(true); };
      $('#pc-copy', root).onclick = copyPass;
      $('#m-rebuild', root).onclick = function () { adminAction({ action: 'adminRebuild' }, '再生成しました'); };
      var sd = $('#m-seed', root); if (sd) sd.onclick = function () {
        if (!confirm('サンプル選手100名・ランダム得点で上書きします')) return;
        Demo.post({ action: 'demoSeed' }).then(function () { toast('サンプルを投入しました', 'ok'); loadMeta().then(function () { mount(root); }); });
      };
      var wp = $('#m-wipe', root); if (wp) wp.onclick = function () {
        if (!confirm('デモデータ（設定・名簿・得点）を全て消去します')) return;
        Demo.post({ action: 'demoWipe' }).then(function () { pass = ''; ssDel(LS.admin); location.reload(); });
      };
      $('#m-reset', root).onclick = function () {
        var t = prompt('全スコアを消去します（元に戻せません）。実行するには RESET と入力してください。');
        if (t === null) return;
        adminAction({ action: 'adminResetScores', confirm: t }, '全スコアを消去しました');
      };
      renderPass(info.passcodes || {});
      $$('[data-copy]', root).forEach(function (b) { b.onclick = function () { copyText(b.dataset.copy); }; });
      $$('[data-regen]', root).forEach(function (b) {
        b.onclick = function () {
          var which = b.dataset.regen, label = which === 'admin' ? '管理用' : '入力用';
          if (!confirm(label + 'URLを再発行します。配布済みの' + label + 'URLは使えなくなります（速報URLは変わりません）。よろしいですか？')) return;
          adminAction({ action: 'adminRegenKey', which: which }, label + 'URLを再発行しました').then(function (r) {
            info[which === 'admin' ? 'adminKey' : 'staffKey'] = r.key; info.appUrl = r.appUrl || info.appUrl; info.urls = r.urls || info.urls;
            if (which === 'admin') { toast('新しい管理用URLで開き直してください', 'ok', 6000); }
            render();
          });
        };
      });
    }

    /** 配布用URL（GAS 接続時のみ）：速報＝観客用 / 入力＝記録係用 / 管理＝管理者用 */
    function urlCard() {
      if (!info.appUrl || !info.staffKey || !info.adminKey) return '';
      var base = info.appUrl;
      var withKey = function (k, m) { return base + '?k=' + encodeURIComponent(k) + '&mode=' + m; };
      var u = info.urls || { live: base, input: withKey(info.staffKey, 'input'), admin: withKey(info.adminKey, 'admin') };
      var row = function (label, url, note) {
        return '<div class="bd-item" style="grid-column:1/-1"><div class="k"><span>' + label + '</span></div>' +
          '<div class="s" style="word-break:break-all;font-size:.75rem">' + esc(url) + '</div>' +
          (note ? '<div class="small muted">' + note + '</div>' : '') +
          '<button class="btn sm ghost" data-copy="' + esc(url) + '" style="margin-top:6px">コピー</button></div>';
      };
      return '<details class="card"><summary>配布用URL（速報・入力・管理）</summary><div class="stack">' +
        '<div class="okbox">速報URLは<b>速報画面のみ</b>、入力URLは<b>入力＋速報のみ</b>です。URLを書き換えても他の画面は開きません。スプレッドシートのメニュー「URLを生成」でも同じ一覧（QRコード付き）を作れます。</div>' +
        '<div class="bd">' +
        row('速報（観客・選手・保護者）', u.live, 'QRコードにして会場掲示・保護者配布に使用') +
        row('入力（記録係）', u.input, '記録係のみに配布。得点入力には班×種目パスコードも必要') +
        row('管理（管理者）', u.admin, '管理者のみ。管理者パスワードも必要') +
        '</div>' +
        '<div class="warnbox">入力用・管理用URLが外部に漏れた場合は再発行してください。</div>' +
        '<div class="grid2"><button class="btn ghost" data-regen="staff">入力用URLを再発行</button><button class="btn ghost" data-regen="admin">管理用URLを再発行</button></div>' +
        '</div></details>';
    }

    function copyText(t) {
      (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(function () { toast('コピーしました', 'ok'); }, function () { prompt('コピーしてください', t); });
    }

    function adminAction(body, okMsg) {
      body.adminPass = pass;
      return Api.postRetry(body, null, 3).then(function (r) {
        if (!r.ok) throw new Error(r.error);
        if (r.meta) applyMeta(r.meta);
        toast(okMsg, 'ok');
        return r;
      }).catch(function (e) { toast('失敗：' + e.message, 'err', 5000); throw e; });
    }

    function saveConfig() {
      var g = function (id) { return $('#c-' + id, root).value; };
      var evs = { M: [], F: [] };
      $$('.a-ev', root).forEach(function (x) { if (x.checked) evs[x.dataset.g].push(x.value); });
      var cfg = {
        compName: g('compName'), compDate: g('compDate'), rule: g('rule'), hsBonusMode: g('hsBonusMode'),
        eJudges: Number(g('eJudges')), eInputMode: g('eInputMode'), eMethod: g('eMethod'),
        digits: Number(g('digits')), roundMode: g('roundMode'), tieBreak: g('tieBreak'),
        teamEnabled: $('#c-teamEnabled', root).checked, teamSize: Number(g('teamSize')), teamBestN: Number(g('teamBestN')),
        teamMode: g('teamMode'), liveInterval: Number(g('liveInterval')),
        eventsM: evs.M.join(','), eventsF: evs.F.join(',')
      };
      if (cfg.teamBestN > cfg.teamSize) return toast('BEST N は出場人数以下にしてください', 'err');
      var np = g('adminPass');
      if (np) { if (np.length < 4) return toast('パスワードは4文字以上', 'err'); cfg.adminPass = np; }
      var btn = $('#c-save', root); btn.disabled = true;
      adminAction({ action: 'adminSaveConfig', config: cfg }, '設定を保存しました').then(function () {
        if (np) { pass = np; ssSet(LS.admin, np); }
        info.config = Object.assign(info.config, cfg);
      }).catch(function () { /* toast済 */ }).then(function () { btn.disabled = false; });
    }

    // ---------------- CSV
    function downloadTemplate() {
      var csv = ['ゼッケン,氏名,所属,性別,団体登録,班,組', '101,山田 太郎,〇〇高校,男子,○,1班,1組', '102,佐藤 次郎,〇〇高校,男子,○,1班,1組',
        '103,田中 三郎,△△高校,男子,,1班,2組', '201,鈴木 花子,△△高校,女子,○,2班,1組', '202,高橋 美咲,□□クラブ,女子,,2班,2組'].join(String.fromCharCode(13, 10)) + String.fromCharCode(13, 10);
      var blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = '名簿テンプレート.csv';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    }

    function decode(buf, enc) {
      var u8 = new Uint8Array(buf);
      if (enc === 'auto') {
        if (u8[0] === 0xEF && u8[1] === 0xBB && u8[2] === 0xBF) return { text: new TextDecoder('utf-8').decode(u8.subarray(3)), enc: 'UTF-8（BOM付き）' };
        try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(u8), enc: 'UTF-8' }; }
        catch (e) { return { text: new TextDecoder('shift_jis').decode(u8), enc: 'Shift-JIS' }; }
      }
      var t = new TextDecoder(enc).decode(u8);
      return { text: t.replace(/^﻿/, ''), enc: enc === 'shift_jis' ? 'Shift-JIS' : 'UTF-8' };
    }

    function parseCsv(text) {
      var rows = [], row = [], cell = '', q = false;
      for (var i = 0; i < text.length; i++) {
        var ch = text[i];
        if (q) {
          if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
          else cell += ch;
        } else if (ch === '"') q = true;
        else if (ch === ',') { row.push(cell); cell = ''; }
        else if (ch === '\n' || ch === '\r') {
          if (ch === '\r' && text[i + 1] === '\n') i++;
          row.push(cell); cell = '';
          if (row.some(function (c) { return c.trim() !== ''; })) rows.push(row);
          row = [];
        } else cell += ch;
      }
      row.push(cell);
      if (row.some(function (c) { return c.trim() !== ''; })) rows.push(row);
      return rows;
    }

    var HEADER_ALIAS = {
      bib: ['bib', 'ゼッケン', 'no', 'no.', '番号'], name: ['name', '氏名', '名前', '選手名'], affiliation: ['affiliation', '所属', '学校', '学校名'],
      gender: ['gender', '性別', '男女'], team_entry: ['team_entry', '団体登録', '団体', '団体名', 'team_name', 'team', 'チーム'], group: ['group', '班', 'ローテーション', 'rotation'],
      squad: ['squad', '組', 'kumi', 'heat']
    };

    function readCsv(file) {
      var fr = new FileReader();
      fr.onload = function () {
        var dec = decode(fr.result, $('#csv-enc', root).value);
        var rows = parseCsv(dec.text);
        if (!rows.length) return showPreview(null, 'データがありません');
        var head = rows[0].map(function (h) { return h.trim().toLowerCase(); });
        var idx = {};
        Object.keys(HEADER_ALIAS).forEach(function (k) {
          idx[k] = -1;
          HEADER_ALIAS[k].forEach(function (al) { var p = head.indexOf(al.toLowerCase()); if (p >= 0 && idx[k] < 0) idx[k] = p; });
        });
        var missing = ['bib', 'name', 'gender'].filter(function (k) { return idx[k] < 0; });
        if (missing.length) return showPreview(null, '必須列がありません：' + missing.join(', ') + '（1行目はヘッダー行にしてください。文字化けの場合は文字コードを手動指定）');
        var data = rows.slice(1).map(function (r) {
          var o = {};
          Object.keys(idx).forEach(function (k) { o[k] = idx[k] >= 0 ? (r[idx[k]] || '').trim() : ''; });
          return o;
        });
        var v = C.validateRoster(data);
        v.enc = dec.enc; v.fileName = file.name;
        showPreview(v);
      };
      fr.readAsArrayBuffer(file);
    }

    function showPreview(v, err) {
      preview = v;
      var el = $('#csv-preview', root);
      if (err) { el.innerHTML = '<div class="errbox">' + esc(err) + '</div>'; return; }
      var groups = {}, teams = {};
      v.ok.forEach(function (a) {
        var gk = (a.group || '(班未設定)') + (a.squad ? ' ' + a.squad : '');
        groups[gk] = (groups[gk] || 0) + 1;
        if (a.team_entry && a.affiliation) { var tk = a.gender + ':' + a.affiliation; teams[tk] = (teams[tk] || 0) + 1; }
      });
      el.innerHTML =
        '<div class="stack"><div class="' + (v.errors.length ? 'errbox' : 'okbox') + '">' + esc(v.fileName) + '（' + esc(v.enc) + '）<br>' +
        '全 <b>' + v.total + '</b> 行 ／ 有効 <b>' + v.ok.length + '</b>名（男子 ' + v.male + ' ・ 女子 ' + v.female + '）' +
        (v.errors.length ? '<br>エラー ' + v.errors.length + '件：修正してから再度読み込んでください' : '') + '</div>' +
        (v.errors.length ? '<div class="errbox">' + v.errors.slice(0, 30).map(esc).join('<br>') + (v.errors.length > 30 ? '<br>…他' + (v.errors.length - 30) + '件' : '') + '</div>' : '') +
        (v.warnings.length ? '<div class="warnbox">' + v.warnings.slice(0, 15).map(esc).join('<br>') + (v.warnings.length > 15 ? '<br>…他' + (v.warnings.length - 15) + '件' : '') + '</div>' : '') +
        '<div class="small"><b>班・組別人数：</b>' + Object.keys(groups).sort(C.cmpBib).map(function (k) { return esc(k) + ' ' + groups[k] + '名'; }).join(' ／ ') + '</div>' +
        '<div class="small"><b>団体登録：</b>' + (Object.keys(teams).length ? Object.keys(teams).map(function (k) { var p = k.split(':'); return C.GENDER_LABEL[p[0]] + ' ' + esc(p.slice(1).join(':')) + ' ' + teams[k] + '名'; }).join(' ／ ') : 'なし') + '</div>' +
        '<div class="list">' + v.ok.slice(0, 8).map(function (a) {
          return '<div class="card ath-item"><div class="bib">' + esc(a.bib) + '</div><div class="who"><div class="nm">' + esc(a.name) + ' <span class="tag">' + C.GENDER_LABEL[a.gender] + '</span></div><div class="af">' + esc(a.affiliation) + ' ・ ' + esc(a.group || '班未設定') + (a.squad ? ' ' + esc(a.squad) : '') + (a.team_entry ? ' ・ 団体登録' : '') + '</div></div><div></div></div>';
        }).join('') + (v.ok.length > 8 ? '<div class="small muted">…他 ' + (v.ok.length - 8) + '名</div>' : '') + '</div>' +
        '<button class="btn orange block" id="csv-commit" ' + (v.errors.length || !v.ok.length ? 'disabled' : '') + '>この内容で登録を確定</button></div>';
      var b = $('#csv-commit', root);
      if (b) b.onclick = function () {
        var mode = $('#csv-mode', root).value;
        if (mode === 'replace' && info.rosterCount && !confirm('既存の名簿 ' + info.rosterCount + '名 を置き換えます。よろしいですか？（得点データは保持されます）')) return;
        b.disabled = true; b.textContent = '登録中…';
        adminAction({ action: 'adminImport', athletes: preview.ok, mode: mode }, '名簿を登録しました').then(function (r) {
          loadMeta().then(function () { mount(root); });
        }).catch(function () { b.disabled = false; b.textContent = 'この内容で登録を確定'; });
      };
    }

    // ---------------- パスコード
    function renderPass(map) {
      info.passcodes = map;
      var byGroup = {};
      Object.keys(map).forEach(function (k) {
        var p = k.split('|');
        (byGroup[p[0]] = byGroup[p[0]] || []).push({ ev: p[1], code: map[k] });
      });
      var gs = Object.keys(byGroup).sort(C.cmpBib);
      $('#pc-list', root).innerHTML = gs.length ? gs.map(function (g) {
        return '<div class="card" style="padding:10px"><b>' + esc(g) + '</b><div class="bd" style="margin-top:6px;border:0;padding:0">' +
          byGroup[g].map(function (x) {
            return '<div class="bd-item"><div class="k"><span>' + C.GENDER_LABEL[x.ev.charAt(0)] + ' ' + esc(evName(x.ev)) + '</span></div><div class="v">' + esc(x.code) + '</div></div>';
          }).join('') + '</div></div>';
      }).join('') : '<div class="empty">未発行です。名簿取込後に「未発行分を生成」を押してください。</div>';
    }
    function genPass(overwrite) {
      adminAction({ action: 'adminGenPasscodes', overwrite: overwrite }, 'パスコードを生成しました').then(function (r) { renderPass(r.passcodes); });
    }
    function copyPass() {
      var map = info.passcodes || {};
      var lines = Object.keys(map).sort().map(function (k) { var p = k.split('|'); return p[0] + '\t' + C.GENDER_LABEL[p[1].charAt(0)] + ' ' + evName(p[1]) + '\t' + map[k]; });
      var t = lines.join('\n');
      (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(function () { toast('コピーしました', 'ok'); }, function () { prompt('コピーしてください', t); });
    }

    return { mount: mount };
  })();

  // ==================================================================
  // 起動
  // ==================================================================
  $('#nav').onclick = function (e) { var m = e.target.dataset.mode; if (m) setMode(m); };
  if (!TOUR_OK) {
    $('#hdr-comp').textContent = '';
    $('#nav').remove();
    $('#app').innerHTML = '<div class="empty">この大会のURLが見つかりません。配布されたURLかQRコードから開き直してください。</div>';
    return;
  }
  if (PAST) {   // 検索サイトに載りにくくする
    var robots = document.createElement('meta');
    robots.name = 'robots'; robots.content = 'noindex';
    document.head.appendChild(robots);
  }
  if (isDemo()) $('#demo-badge').classList.remove('hidden');
  if (HOSTED) window.addEventListener('hashchange', function () { location.reload(); });
  Promise.all([
    resolveRole(),
    // 観客用は速報の取得に大会情報も含まれるので、ここでは取りに行かない（開いたときの通信を1回にする）
    PAST || (HOSTED && !hashParams().get('k')) || (FROM_GAS && window.GSP_ROLE === 'public') ? null
      : loadMeta(4).catch(function (e) { $('#hdr-comp').textContent = '接続エラー：' + e.message; })
  ]).then(function (r) {
    setRole(r[0]);
    var want = params.get('mode') || (HOSTED && hashParams().get('mode')) || window.GSP_INITIAL_MODE || ALLOWED[0];
    if (PAST || (ROLE === 'dev' && !params.get('mode'))) want = 'live';
    setMode(want, !PAST && (!!params.get('api') || !params.get('mode')));
  });
})();
