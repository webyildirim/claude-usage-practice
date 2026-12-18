/* Claude usage practice: UI and persistence. Logic lives in engine.js, strings in i18n.js.
 * Run `npm test` before every release. Progress goes through a small document-store interface (see localdb.js). */
(function () {
  'use strict';
  var E = window.Engine, I = window.I18N;
  var STATIC = !!window.LP_STATIC; /* static site: progress in localStorage, no team view, editors or reports */
  var SKINS = ['warm', 'classic'];
  var LEVELS = ['newbie', 'driver', 'master'];
  var ROUND_SIZE = E.ROUND_SIZE;
  var MIN_CONTRIB = 3;
  var ALL_TOPICS = ['basics', 'workflows', 'permissions', 'settings', 'claudemd', 'hooks', 'caching', 'models', 'sessions', 'agents', 'tokens', 'cicd', 'security', 'evals'];
  var MIXED_HOURS = [1, 2];
  var REASONS = ['wrong', 'ambiguous', 'hint', 'outdated', 'translation'];
  var STATS_URL = (typeof window.LP_STATS_URL === 'string' && window.LP_STATS_URL) ? window.LP_STATS_URL.replace(/\/+$/, '') : ''; /* community statistics: off unless the hosting page sets it */
  var HARDEST_N = 10;
  var FLUSH_EVERY = 20 * 3600 * 1000;

  var S = {
    lang: 'en', theme: 'auto', skin: 'warm', view: 'home', topic: null, level: 'driver',
    questions: [], bank: 'file', hidden: {}, flags: {},
    qstate: {}, cstate: {}, prefs: {},
    db: null, user: null, uid: null, canWrite: false, isEditor: false,
    ready: false, userLoaded: false, saveError: false,
    stats: null, round: null, team: null, teamLoading: false, toast: ''
  };
  var t = I.make('en');

  /* ---------- helpers ---------- */
  function add(el, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { add(el, x); }); return; }
    el.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  }
  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === 'class') el.className = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    });
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* storage may be blocked */ } }
  function withTimeout(p, ms) {
    return new Promise(function (res, rej) {
      var timer = setTimeout(function () { rej(new Error('timeout')); }, ms);
      p.then(function (v) { clearTimeout(timer); res(v); }, function (e) { clearTimeout(timer); rej(e); });
    });
  }
  function safeId(s) { return String(s).replace(/[^A-Za-z0-9_-]/g, '_'); }
  function randomId() {
    var a = new Uint8Array(9), s = '';
    (window.crypto || { getRandomValues: function (x) { for (var i = 0; i < x.length; i++) x[i] = Math.floor(Math.random() * 256); } }).getRandomValues(a);
    for (var i = 0; i < a.length; i++) s += (a[i] % 36).toString(36);
    return s;
  }
  function toast(msg) {
    S.toast = msg;
    var el = document.getElementById('toast');
    if (el) { el.textContent = msg; el.hidden = !msg; }
    if (msg) setTimeout(function () { if (S.toast === msg) { S.toast = ''; var e2 = document.getElementById('toast'); if (e2) { e2.textContent = ''; e2.hidden = true; } } }, 5000);
  }

  /* ---------- persistence ---------- */
  function userPath(name) { return 'data/users/' + S.uid + '/' + name; }
  function save(path, data) {
    if (!S.canWrite || !S.userLoaded) return Promise.resolve();
    return S.db.doc(path).set(data).catch(function () { S.saveError = true; toast(t('common.error')); });
  }
  /* Sharing is on by default. Switching it off removes this person's own team document. */
  function removeTeamDoc() {
    if (!S.db || !S.canWrite || !S.prefs.shard) return Promise.resolve();
    return S.db.doc('teamstats/' + S.prefs.shard).delete().then(function () { S.prefs.lastFlush = 0; savePrefs(); }, function () { toast(t('common.error')); });
  }
  function setShare(on) {
    S.prefs.share = on; savePrefs();
    if (!on) removeTeamDoc();
  }
  function savePrefs() { return save(userPath('prefs'), S.prefs); }

  function pickLang() {
    var saved = lsGet('lp-lang');
    if (saved && I.DICT[saved]) return saved;
    var nav = ((navigator.language || 'en') + '').slice(0, 2).toLowerCase();
    return I.DICT[nav] ? nav : 'en';
  }
  /* Static page text outside #app (the footer) is translated at runtime; the English text in index.html is the fallback. */
  function applyStaticText() {
    var els = document.querySelectorAll('[data-i18n]');
    for (var i = 0; i < els.length; i++) els[i].textContent = t(els[i].getAttribute('data-i18n'));
  }
  function setLang(l) {
    S.lang = l; t = I.make(l); lsSet('lp-lang', l);
    document.documentElement.lang = l;
    document.title = t('app.title');
    applyStaticText();
    S.prefs.lang = l; savePrefs();
    render();
  }
  function setSkin(k) {
    S.skin = k; lsSet('lp-skin', k);
    document.documentElement.setAttribute('data-skin', k);
    render();
  }
  function setTheme(m) {
    S.theme = m; lsSet('lp-theme', m);
    if (m === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', m);
    render();
  }

  /* ---------- community statistics (anonymous tallies, see README) ---------- */
  function optedOut() {
    return navigator.doNotTrack === '1' || navigator.doNotTrack === 'yes' || window.doNotTrack === '1' || navigator.globalPrivacyControl === true;
  }
  /* Fire and forget: one { id, correct } per answer, same origin, no cookies, never blocks or breaks the quiz. */
  function sendTally(id, correct) {
    if (!STATS_URL || optedOut()) return;
    try {
      var p = fetch(STATS_URL + '/a', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: id, correct: !!correct }), credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true });
      if (p && p.catch) p.catch(function () {});
    } catch (e) { /* statistics are optional */ }
  }
  function loadStats() {
    if (!STATS_URL) return;
    try {
      withTimeout(fetch(STATS_URL + '/stats', { credentials: 'omit', referrerPolicy: 'no-referrer' }).then(function (r) { if (!r.ok) throw new Error('stats'); return r.json(); }), 10000)
        .then(function (j) { S.stats = E.statsById(j); if (S.view === 'round' || S.view === 'hardest' || (S.view === 'home' && S.ready)) render(); }, function () {});
    } catch (e) { /* statistics are optional */ }
  }
  function missPct(id) {
    var r = E.missRate(S.stats && S.stats[id]);
    return r == null ? null : Math.round(100 * r);
  }
  function issueUrl(q) {
    var tx = textOf(q); /* the language label names the stem that is shown: English when the translation is not live */
    return E.issueUrl(t, { id: q.id, lang: tx.fallback ? 'en' : S.lang, stem: tx.t.stem });
  }

  /* ---------- loading ---------- */
  function loadQuestions() {
    var fromDb = S.db ? withTimeout(S.db.collection('questions').get(), 10000).then(function (snap) {
      return snap.docs.map(function (d) { return d.data(); });
    }).catch(function () { return []; }) : Promise.resolve([]);
    return fromDb.then(function (list) {
      if (list.length) { S.bank = 'db'; return list; }
      return fetch('questions.json').then(function (r) { return r.json(); }).then(function (l) { S.bank = 'file'; return l; });
    }).then(function (list) { S.questions = list; });
  }
  function loadFlags() {
    if (!S.db) return Promise.resolve();
    return withTimeout(S.db.collection('flags').get(), 10000).then(function (snap) {
      snap.docs.forEach(function (d) {
        var data = d.data(); S.flags[d.id] = data;
        if (E.distinctReporters(data) >= E.REPORT_HIDE_AT) S.hidden[d.id] = 1;
      });
    }).catch(function () { /* flags are optional */ });
  }
  function loadUserData() {
    if (!S.db || !S.uid) return Promise.resolve();
    return withTimeout(S.db.collection('data/users/' + S.uid).get(), 10000).then(function (snap) {
      snap.docs.forEach(function (d) {
        var id = d.id, data = JSON.parse(JSON.stringify(d.data())); // db data is read-only, keep a plain copy
        if (id === 'prefs') S.prefs = data;
        else if (id.indexOf('q-') === 0) S.qstate[id.slice(2)] = data;
        else if (id.indexOf('c-') === 0) S.cstate[id.slice(2)] = data;
      });
      S.userLoaded = true;
      S.canWrite = true;
      if (S.user && S.user.can) Promise.resolve(S.user.can('data.write')).then(function (v) { if (v === false) { S.canWrite = false; render(); } }, function () {});
      if (!S.prefs.shard) { S.prefs.shard = randomId(); savePrefs(); }
      if (S.prefs.lang && I.DICT[S.prefs.lang] && !lsGet('lp-lang')) setLangQuiet(S.prefs.lang);
    }).catch(function () { S.userLoaded = false; S.canWrite = false; });
  }
  function setLangQuiet(l) { S.lang = l; t = I.make(l); document.documentElement.lang = l; document.title = t('app.title'); applyStaticText(); }

  function conceptIdOf(c) { return safeId(c); }
  /* Concept memory is stored under a db-safe id ('settings_policy') but used under the concept name ('settings.policy'). */
  function remapConcepts() {
    var byId = {}; S.questions.forEach(function (q) { byId[conceptIdOf(q.concept)] = q.concept; });
    Object.keys(S.cstate).forEach(function (k) { var c = byId[k]; if (c && c !== k) { S.cstate[c] = S.cstate[k]; delete S.cstate[k]; } });
  }

  /* ---------- derived numbers ---------- */
  function lv() { return S.level === 'mixed' ? null : S.level; }
  function topicsOf(level) {
    return ALL_TOPICS.filter(function (tp) { return S.questions.some(function (q) { return (!level || q.level === level) && q.topic === tp; }); });
  }
  /* Display strings for a topic or concept in one language. lang defaults to the UI language; 'en' never falls back to the UI language
   * (a concept without an English dictionary key uses the question's own English conceptTitle). */
  function translatorFor(lang) { return !lang || lang === S.lang ? t : I.make(lang); }
  function conceptTitle(c, lang) {
    lang = lang || S.lang;
    var key = 'concept.' + c, v = translatorFor(lang)(key);
    if (v !== key) return v;
    var q = S.questions.filter(function (x) { return x.concept === c; })[0];
    var loc = q && q.text && q.text[lang];
    return (loc && loc.conceptTitle) || (q && q.conceptTitle) || c;
  }
  function topicName(tp, lang) { var key = 'topic.' + tp, v = translatorFor(lang)(key); return v === key ? tp : v; }
  function topicStats(topic) {
    var qs = S.questions.filter(function (q) { return E.served(q, lv(), topic, S.hidden); });
    var seen = 0, tries = 0, right = 0;
    qs.forEach(function (q) { var s = S.qstate[q.id]; if (s) { seen++; tries += s.tries || 0; right += s.right || 0; } });
    return { total: qs.length, seen: seen, acc: tries ? Math.round(100 * right / tries) : 0 };
  }
  /* True once the person has answered something wrong or "don't know" in the level and topic on screen: then "no weak areas" means they were cleared. */
  function everWrong() {
    return S.questions.some(function (q) {
      if (!E.served(q, lv(), S.topic, S.hidden)) return false;
      var s = S.qstate[q.id]; return !!s && (s.tries || 0) > (s.right || 0);
    });
  }
  function weakCount() {
    var seenC = {};
    S.questions.forEach(function (q) { if (E.served(q, lv(), S.topic, S.hidden) && E.isWeak(S.cstate[q.concept])) seenC[q.concept] = 1; });
    return Object.keys(seenC).length;
  }
  function minutesLeft() {
    var unseen = E.total(S.questions, lv(), S.hidden) - E.seen(S.questions, S.qstate, lv(), S.hidden);
    return { unseen: unseen, min: E.minutesLeft(unseen, S.prefs.secTotal || 0, S.prefs.secN || 0) };
  }

  /* ---------- question text ---------- */
  function textOf(q) {
    var tr = q.text && q.text[S.lang];
    if (tr && tr.status === 'live' && tr.basedOnRev === q.rev) return { t: tr, fallback: false };
    return { t: q.text.en, fallback: S.lang !== 'en' };
  }

  /* ---------- round ---------- */
  function measuredPace() { return E.paceSec(S.prefs.secTotal || 0, S.prefs.secN || 0); } /* null until measured: never claim it before */
  function mixedSize(hours) {
    var pool = E.total(S.questions, null, S.hidden);
    return Math.max(1, Math.min(pool, Math.round(hours * 3600 / (measuredPace() || E.DEFAULT_SEC))));
  }
  function startRound(mode, opts) {
    opts = opts || {};
    var ids;
    if (mode === 'alt') {
      ids = E.alternatives({ questions: S.questions, qstate: S.qstate, concept: opts.concept, rng: Math.random, hidden: S.hidden });
    } else {
      ids = E.buildRound({
        questions: S.questions, qstate: S.qstate, cstate: S.cstate, level: mode === 'mixed' ? null : lv(), topic: mode === 'mixed' ? null : S.topic,
        mode: mode, size: mode === 'mixed' ? mixedSize(opts.hours || 1) : ROUND_SIZE, now: Date.now(), rng: Math.random, hidden: S.hidden
      });
    }
    if (!ids.length) { toast(t('round.empty')); render(); return; }
    S.round = { ids: ids, i: 0, results: [], streak: 0, best: 0, startedAt: Date.now(), answered: false, picked: null, order: null, shownAt: 0, reporting: false, reported: {}, mode: mode, hours: opts.hours || 0 };
    S.view = 'round';
    nextQuestion(0);
  }
  function currentQ() {
    var id = S.round.ids[S.round.i];
    return S.questions.filter(function (q) { return q.id === id; })[0];
  }
  function nextQuestion(i) {
    var R = S.round; R.i = i; R.answered = false; R.picked = null; R.reporting = false;
    var shown = currentQ(), seenBefore = S.qstate[shown.id];
    R.order = E.pickOrder('abc'.indexOf(shown.correct), seenBefore && seenBefore.lastPos, Math.random); R.shownAt = Date.now();
    render();
    var f = document.getElementById('q-stem'); if (f) f.focus({ preventScroll: true });
  }
  function answer(pick) { // pick: 0..2 (render position) or 3 for "I don't know"
    var R = S.round; if (!R || R.answered) return;
    var q = currentQ(); var now = Date.now();
    var correctIdx = 'abc'.indexOf(q.correct);
    var chosenOriginal = pick === 3 ? -1 : R.order[pick];
    var result = pick === 3 ? 'dk' : (chosenOriginal === correctIdx ? 'right' : 'wrong');
    R.answered = true; R.picked = pick;
    sendTally(q.id, result === 'right');
    R.results.push({ id: q.id, concept: q.concept, topic: q.topic, result: result });
    R.streak = result === 'right' ? R.streak + 1 : 0; R.best = Math.max(R.best, R.streak);

    render();
    var nb = document.getElementById('next-btn'); if (nb) nb.focus({ preventScroll: true });
    try {
      S.qstate[q.id] = E.nextState(S.qstate[q.id], result, now);
      S.qstate[q.id].lastPos = R.order.indexOf(correctIdx);
      S.cstate[q.concept] = E.nextConcept(S.cstate[q.concept], result);
      S.prefs.secTotal = (S.prefs.secTotal || 0) + E.clampSec(now - R.shownAt);
      S.prefs.secN = (S.prefs.secN || 0) + 1;
      S.prefs.tot = S.prefs.tot || {};
      var tt = S.prefs.tot[q.topic] || { n: 0, c: 0 };
      S.prefs.tot[q.topic] = { n: tt.n + 1, c: tt.c + (result === 'right' ? 1 : 0) };
      save(userPath('q-' + safeId(q.id)), S.qstate[q.id]);
      save(userPath('c-' + conceptIdOf(q.concept)), S.cstate[q.concept]);
    } catch (err) { toast('save: ' + (err && err.message)); }
  }
  function advance() {
    var R = S.round; if (!R || !R.answered) return;
    if (R.i + 1 >= R.ids.length) finishRound(); else nextQuestion(R.i + 1);
  }
  function finishRound() {
    var R = S.round; R.finishedAt = Date.now();
    S.prefs.rounds = (S.prefs.rounds || 0) + 1;
    var now = Date.now();
    if (S.prefs.share !== false && S.canWrite && S.prefs.shard && now - (S.prefs.lastFlush || 0) > FLUSH_EVERY) {
      S.prefs.lastFlush = now;
      save('teamstats/' + S.prefs.shard, { topics: S.prefs.tot || {}, at: now });
    }
    savePrefs();
    S.view = 'done'; render();
  }

  /* ---------- reports ---------- */
  function submitReport(reason) {
    var R = S.round, q = currentQ();
    if (!S.db || !S.canWrite || !S.uid) { toast(t('common.error')); return; }
    var shard = S.prefs.shard || 'x';
    S.db.doc('reports/' + S.uid).get().then(function (snap) {
      var cur = snap.exists ? Object.assign({}, snap.data()) : {};
      cur[q.id] = { reason: reason, lang: S.lang, at: Date.now() };
      return S.db.doc('reports/' + S.uid).set(cur);
    }).then(function () {
      return S.db.doc('flags/' + q.id).get();
    }).then(function (snap) {
      var cur = snap.exists ? Object.assign({}, snap.data()) : {};
      cur.reporters = Object.assign({}, cur.reporters || {});
      cur.reporters[shard] = Date.now();
      S.flags[q.id] = cur;
      if (E.distinctReporters(cur) >= E.REPORT_HIDE_AT) S.hidden[q.id] = 1;
      return S.db.doc('flags/' + q.id).set(cur);
    }).then(function () { R.reported[q.id] = true; R.reporting = false; render(); })
      .catch(function () { toast(t('common.error')); });
  }

  /* ---------- views ---------- */
  function mark() {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 64 64'); svg.setAttribute('width', '52'); svg.setAttribute('height', '52'); svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = '<rect x="4" y="4" width="56" height="56" rx="14" fill="var(--accent)"/><path d="M19 34l9 9 17-20" stroke="var(--accent-ink)" stroke-width="6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>';
    return svg;
  }
  function segment(label, items, current, onPick) {
    return h('div', { class: 'seg', role: 'group', 'aria-label': label },
      items.map(function (it) {
        return h('button', { type: 'button', class: 'seg-btn', 'aria-pressed': it.id === current ? 'true' : 'false', onclick: function () { onPick(it.id); } }, it.label);
      }));
  }
  /* Skin and theme are rarely changed: on narrow screens they sit behind an "Appearance" disclosure (language stays in view); on wide screens they are open. */
  function prefsOpen() {
    if (S.prefsOpen != null) return S.prefsOpen;
    try { return window.matchMedia ? window.matchMedia('(min-width: 640px)').matches : true; } catch (e) { return true; }
  }
  function header() {
    var tabs = [{ id: 'home', label: t('nav.home') }, { id: 'karne', label: t('nav.karne') }];
    if (!STATIC) tabs.push({ id: 'team', label: t('nav.team') });
    if (S.isEditor) tabs.push({ id: 'editors', label: t('nav.editors') });
    var tabbed = S.view === 'home' || S.view === 'karne' || S.view === 'team' || S.view === 'editors';
    var compact = !tabbed; /* round, results, hardest: no tagline, the question comes first */
    return h('header', { class: 'top' + (compact ? ' compact' : '') },
      h('div', { class: 'brand' }, mark(), h('div', null, h('h1', { class: 'brand-name' }, t('app.title')), h('p', { class: 'brand-tag' }, t('app.tagline')))),
      h('div', { class: 'controls' },
        segment(t('lang.label'), I.LANGS.map(function (l) { return { id: l, label: l.toUpperCase() }; }), S.lang, setLang),
        h('details', { class: 'prefs', open: prefsOpen() ? true : null, ontoggle: function (e) { S.prefsOpen = e.target.open; } },
          h('summary', null, t('prefs.title')),
          h('div', { class: 'prefs-body' },
            segment(t('skin.label'), SKINS.map(function (k) { return { id: k, label: t('skin.' + k) }; }), S.skin, setSkin),
            segment(t('theme.label'), [{ id: 'auto', label: t('theme.auto') }, { id: 'light', label: t('theme.light') }, { id: 'dark', label: t('theme.dark') }], S.theme, setTheme)))),
      tabbed ? h('nav', { class: 'tabs', 'aria-label': 'Sections' }, tabs.map(function (tb) {
        return h('button', { type: 'button', class: 'tab', 'aria-current': S.view === tb.id ? 'page' : null, onclick: function () { go(tb.id); } }, tb.label);
      })) : null);
  }
  function go(view) {
    S.view = view; S.round = null;
    if (view === 'team') loadTeam();
    render();
  }

  /* Binds the last two words with a no-break space so a note never ends on a lone word (text-wrap: pretty does not always act across a link). */
  function glueTail(s) { return s.replace(/ (\S+)$/, '\u00a0$1'); }

  /* Wraps node.data[from, to) in <span class="nw"> (nowrap). textContent stays unchanged. If the text sits directly in a flex or grid
   * container, the text node is first boxed in a plain span: otherwise the pieces become separate flex items and the space between
   * them is collapsed ("officialAnthropic docs"). No empty text nodes are left behind. */
  function nowrapRange(node, from, to) {
    var parent = node.parentNode;
    if (/flex|grid/.test(window.getComputedStyle(parent).display)) {
      var box = h('span', null); parent.insertBefore(box, node); box.appendChild(node); parent = box;
    }
    var text = node.data, nw = h('span', { class: 'nw' }, text.slice(from, to)), after = text.slice(to);
    node.data = text.slice(0, from);
    parent.insertBefore(nw, node.nextSibling);
    if (after) parent.insertBefore(document.createTextNode(after), nw.nextSibling);
    if (!node.data) parent.removeChild(node);
  }

  /* A " · " inside a text node becomes <span class="sep"> · </span> (textContent unchanged). On narrow screens CSS turns the separator into
   * a line break, so the items stack and the dot is never left at the end or the start of a line. */
  function markSeparator(node) {
    var at = node.data.indexOf(' \u00b7 '), parent = node.parentNode;
    if (at < 0) return;
    var sep = h('span', { class: 'sep' }, ' \u00b7 '), rest = node.data.slice(at + 3);
    node.data = node.data.slice(0, at);
    parent.insertBefore(sep, node.nextSibling);
    if (rest) { var tail = document.createTextNode(rest); parent.insertBefore(tail, sep.nextSibling); markSeparator(tail); }
    if (!node.data) parent.removeChild(node);
  }

  /* Items joined by a <span class="sep"> middle dot (stacked by CSS on narrow screens, see markSeparator), for text that is built from parts. */
  function sepJoin(parts) {
    var out = [];
    parts.forEach(function (p, i) { if (i) out.push(h('span', { class: 'sep' }, ' \u00b7 ')); out.push(h('span', null, p)); });
    return out;
  }

  /* Class fix for lone last words, run after every render on prose blocks: the last two words stay together so a block never ends
   * on a lone word (text-wrap: pretty alone leaves some, e.g. across links; pairs over 24 characters are left alone so a long token
   * cannot overflow). Then separators are marked (see markSeparator). */
  function glueTails(root) {
    root.querySelectorAll('p, li, h1, h2, h3, .teamrow strong, .opt-text, .opt-why').forEach(function (el) {
      if (el.closest('pre, summary, .toast')) return;
      var texts = [], w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), n;
      while ((n = w.nextNode())) if (n.data.trim()) texts.push(n);
      var last = texts[texts.length - 1], m3 = last && /(\S+) (\S+) (\S+)(\s*)$/.exec(last.data), m = last && /(\S+) (\S+)(\s*)$/.exec(last.data);
      /* the last three words stay together when short enough (a 2-word last line reads as a stub in long paragraphs), else the last two */
      if (m3 && m3[1].length + m3[2].length + m3[3].length <= 26) nowrapRange(last, m3.index, m3.index + m3[1].length + m3[2].length + m3[3].length + 2);
      else if (m && m[1].length + m[2].length <= 24) nowrapRange(last, m.index, m.index + m[1].length + 1 + m[2].length);
      /* a long hyphenated token (a CLI flag) before the last word: bind only its last hyphen segment to the last word, the token itself may still break at its hyphens */
      else if (m && /-[^-\s]+$/.test(m[1])) { var seg = /[^-\s]+$/.exec(m[1])[0]; if (seg.length + m[2].length <= 22) nowrapRange(last, m.index + m[1].length - seg.length, m.index + m[1].length + 1 + m[2].length); }
      var tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), dots = [];
      while ((n = tw.nextNode())) if (/ \u00b7 /.test(n.data) && !n.parentNode.closest('.opt-tag')) dots.push(n); /* the answer tag ("Correct · your answer") is one short line */
      dots.forEach(markSeparator);
    });
  }

  /* "11 of 20 seen, 55% right": each comma-separated fact is one unbreakable unit, so a wrap can only fall at the comma. */
  function facts(text) {
    var out = [];
    text.split(', ').forEach(function (part, i, all) { if (i) out.push(' '); out.push(h('span', { class: 'nw' }, part + (i < all.length - 1 ? ',' : ''))); });
    return out;
  }
  function homeView() {
    var total = E.total(S.questions, lv(), S.hidden), seen = E.seen(S.questions, S.qstate, lv(), S.hidden), mastered = E.mastered(S.questions, S.qstate, lv(), S.hidden);
    var ml = minutesLeft(), weak = weakCount(), hadWrong = everWrong();
    var pct = total ? Math.round(100 * seen / total) : 0;
    var root = h('main', { class: 'view' });
    if (!S.ready) { root.appendChild(h('p', { class: 'note' }, t('home.loading'))); return root; }
    if (!total) { root.appendChild(h('p', { class: 'note' }, t('home.empty'))); return root; }
    if (S.db && S.uid && !S.userLoaded) root.appendChild(h('p', { class: 'banner warn' }, t('home.unsaved')));
    else if (!S.db) root.appendChild(h('p', { class: 'banner' }, t('home.offline')));
    else if (!S.canWrite) root.appendChild(h('p', { class: 'banner' }, t('home.noWrite')));

    var started = E.roundDone(S.prefs.secN, E.seenAnyLevel(S.questions, S.qstate, S.hidden)); /* one predicate for every progress element */
    var showWeak = weak || hadWrong;
    var tail = ml.unseen > 0 ? (ml.min == null ? null : t('home.timeLeft', { min: ml.min })) : t(weak ? 'home.timeDone' : 'home.timeDoneClean');
    var meta = sepJoin(tail ? [t('home.mastered', { n: mastered }), tail] : [t('home.mastered', { n: mastered })]);
    var actions = [];
    if (S.level !== 'mixed') actions.push(h('button', { type: 'button', class: 'btn primary', onclick: function () { startRound('solo'); } }, t('home.start', { n: ROUND_SIZE })));
    if (showWeak) actions.push(h('button', { type: 'button', class: 'btn', disabled: weak ? null : true, onclick: function () { startRound('weak'); } }, weak ? t('home.weak', { n: weak }) : t('home.weakCleared')));
    root.appendChild(h('section', { class: 'hero' },
      h('div', { class: 'hero-stat' }, started ? [
        h('p', { class: 'big' }, t('home.progress', { seen: seen, total: total })),
        h('div', { class: 'bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(total), 'aria-valuenow': String(seen) }, h('span', { style: 'width:' + pct + '%' })),
        h('p', { class: 'sub hero-meta' }, meta),
        h('p', { class: 'hero-hint' }, t('home.masteredHint'))
      ] : [
        h('p', { class: 'big' }, t('home.welcome', { total: total })),
        h('p', { class: 'sub' }, t(S.level === 'mixed' ? 'home.welcomeMixed' : 'home.welcomeSub', { n: ROUND_SIZE }))
      ]),
      actions.length ? h('div', { class: 'hero-actions' }, actions) : null)); /* no empty divider band (mixed level with nothing to retry) */

    if (STATS_URL) root.appendChild(communityCard());

    var levelBar = h('div', { class: 'levels', role: 'group', 'aria-label': t('home.level') },
      LEVELS.concat(['mixed']).map(function (l) {
        return h('button', { type: 'button', class: 'chip' + (S.level === l ? ' on' : ''), 'aria-pressed': S.level === l ? 'true' : 'false', onclick: function () { S.level = l; S.topic = null; render(); } }, t('level.' + l));
      }));
    if (S.level === 'mixed') {
      root.appendChild(h('section', { class: 'topics' },
        h('div', { class: 'topics-head' }, h('h2', null, t('mixed.title')), levelBar),
        h('p', { class: 'note' }, t(measuredPace() ? 'mixed.desc' : 'mixed.descCount')),
        h('div', { class: 'grid' }, MIXED_HOURS.map(function (hrs) {
          var n = mixedSize(hrs), pace = measuredPace();
          /* Hours and minutes are a claim about the person's pace: only after it is measured. Until then the choice is a question count. */
          return h('button', { type: 'button', class: 'topic', onclick: function () { startRound('mixed', { hours: hrs }); } },
            pace ? [h('strong', null, t(hrs === 1 ? 'mixed.hours' : 'mixed.hoursPlural', { h: hrs })), h('span', null, t('mixed.size', { n: n, min: Math.round(n * pace / 60) }))] : h('strong', null, t('mixed.count', { n: n })));
        }))));
    } else {
      root.appendChild(h('section', { class: 'topics' },
        h('div', { class: 'topics-head' }, h('h2', null, t('home.topics')), levelBar),
        h('div', { class: 'grid' },
          [h('button', { type: 'button', class: 'topic', 'aria-pressed': S.topic == null ? 'true' : 'false', onclick: function () { S.topic = null; render(); } }, h('strong', null, t('home.allTopics')), h('span', null, t('home.progress', { seen: seen, total: total })))]
            .concat(topicsOf(S.level).map(function (tp) {
              var st = topicStats(tp);
              return h('button', { type: 'button', class: 'topic', 'aria-pressed': S.topic === tp ? 'true' : 'false', onclick: function () { S.topic = S.topic === tp ? null : tp; render(); } },
                h('strong', null, topicName(tp)),
                h('span', null, facts(st.seen ? t('home.topicStat', { seen: st.seen, total: st.total, acc: st.acc }) : t(st.total === 1 ? 'home.topicNewOne' : 'home.topicNew', { total: st.total }))));
            })))));
    }

    var shareToggle = (!STATIC && S.canWrite && S.userLoaded);
    if (!STATS_URL || shareToggle) root.appendChild(h('section', { class: 'privacy' },
      STATS_URL ? null : h('p', null, STATIC ? t('home.privacyLocal') : t('home.privacy', { min: MIN_CONTRIB })),
      (!STATIC && S.canWrite && S.userLoaded) ? h('label', { class: 'check', for: 'share-toggle' },
        h('input', { type: 'checkbox', id: 'share-toggle', checked: S.prefs.share !== false ? true : null, onchange: function (e) { setShare(e.target.checked); } }),
        h('span', null, t('home.shareStats'))) : null));
    return root;
  }

  /* Community card: live totals, the 3 hardest questions, and two ways in (see all, help improve). Shown only when community stats are on.
   * Placed right after the start area: the first screen shows what to do (start) and why it matters (what others miss) before the topic grid. */
  var CONTRIBUTING_URL = E.CONTRIBUTING_URL;
  var STEM_MAX = 90;
  function servedIds() { return S.questions.filter(function (q) { return E.served(q, null, null, S.hidden); }).map(function (q) { return q.id; }); }
  /* The /stats payload rebuilt from the by-id map (null until stats arrived or when they failed), and the question map; shared by card and list. */
  function statsPayload() { return S.stats ? { questions: Object.keys(S.stats).map(function (k) { return S.stats[k]; }) } : null; }
  function questionsById() { var m = {}; S.questions.forEach(function (q) { m[q.id] = q; }); return m; }
  /* Totals line with the two numbers in bold: the translation is filled with markers, then split around them. */
  function totalsLine(tot) {
    var parts = t('community.totals', { answers: '\u0001', questions: '\u0002' }).split(/([\u0001\u0002])/);
    return parts.map(function (p) { return p === '\u0001' ? h('strong', null, String(tot.answers)) : p === '\u0002' ? h('strong', null, String(tot.questions)) : p; });
  }
  /* External link that looks like the .btn family (a stays an <a>, never a fake button); the arrow is decoration, the title says "opens in a new tab". */
  function extButton(text, id) {
    var cut = text.lastIndexOf(' ') + 1; /* the arrow stays glued to the last word when the label wraps */
    return h('a', Object.assign({ class: 'btn', href: CONTRIBUTING_URL, target: '_blank', rel: 'noopener noreferrer', title: t('common.newTab') }, id ? { id: id } : {}),
      h('span', null, text.slice(0, cut), h('span', { class: 'nw' }, text.slice(cut), h('span', { class: 'ext', 'aria-hidden': 'true' }, '\u2197'))));
  }
  function communityCard() {
    var ids = servedIds(), payload = statsPayload(), byId = questionsById();
    /* Stats not loaded (pending or failed) is not "zero answers": show neither totals nor the invite. */
    var tot = payload ? E.communityTotals(payload, ids) : null, top = payload ? E.hardest(payload, ids, 3) : [];
    var body = top.length
      ? h('ol', { class: 'weaklist', id: 'community-top' }, top.map(function (r) {
          return h('li', null, h('strong', null, E.truncate(textOf(byId[r.id]).t.stem, STEM_MAX)), ' ',
            h('span', { class: 'note small pct' }, t('community.missed', { pct: Math.round(100 * r.rate) })));
        }))
      : (payload ? h('p', { class: 'note', id: 'community-empty' }, t('community.empty', { min: E.MIN_SAMPLE })) : null);
    return h('section', { class: 'tool', id: 'community-card', 'aria-labelledby': 'community-title' },
      h('h3', { class: 'tool-title', id: 'community-title' }, t('community.title')),
      tot ? h('p', { class: 'tool-lead', id: 'community-totals' }, totalsLine(tot)) : null,
      body,
      h('div', { class: 'tool-actions' },
        h('button', { type: 'button', id: 'hardest-btn', class: 'btn', onclick: function () { go('hardest'); } }, t('community.see')),
        extButton(t('community.help'), 'community-help')),
      h('p', { class: 'note small', id: 'community-privacy' }, t('stats.privacyShort')),
      h('details', { class: 'note small privacy-more', id: 'community-privacy-more' }, h('summary', null, t('stats.privacyMore')), h('p', null, t('stats.privacy'))));
  }

  /* "Check my project": copies a ready-to-paste, read-only prompt for Claude Code. A page cannot type into a terminal, so the prompt is
   * also shown in a collapsible block (the fallback when the Clipboard API is unavailable or refuses). */
  /* Anthropic pages behind the English recommendation (token counts depend on language; other languages are scored relative to English). */
  var EN_SRC_TOKENS = 'https://platform.claude.com/docs/en/about-claude/pricing';
  var EN_SRC_LANGS = 'https://platform.claude.com/docs/en/build-with-claude/multilingual-support';
  function checkBlock(q, tx) {
    var correctIdx = 'abc'.indexOf(q.correct);
    /* The prompt for one language: topic, concept and fact all come from that language (English is the source, never the UI language). */
    function promptFor(lang) {
      var tl = translatorFor(lang), loc = lang === S.lang ? tx.t : q.text[lang];
      return E.checkPrompt(tl, q, { lang: lang, topic: topicName(q.topic, lang), concept: conceptTitle(q.concept, lang), fact: loc.why[correctIdx] });
    }
    var hint = h('p', { class: 'note small', id: 'check-hint', role: 'status' });
    var pre = h('pre', { id: 'check-text', tabindex: '-1' });
    var box = h('details', { class: 'check-prompt', id: 'check-prompt' }, h('summary', null, t('check.show')), pre);
    function show(text) { pre.textContent = text; }
    function say(msg) { hint.textContent = ''; hint.textContent = msg; } /* clear first so a repeat copy is announced again */
    function failed(text) {
      show(text); say(t('check.failed')); box.open = true; pre.focus();
      try { var sel = window.getSelection(); if (sel) sel.selectAllChildren(pre); } catch (e) { /* selecting is a convenience only */ }
    }
    function copy(lang, okKey) {
      var text = promptFor(lang);
      show(text);
      var cb = navigator.clipboard;
      if (!cb || typeof cb.writeText !== 'function') { failed(text); return; }
      try { Promise.resolve(cb.writeText(text)).then(function () { say(t(okKey)); }, function () { failed(text); }); } catch (e) { failed(text); }
    }
    /* Outside English: recommend English for prompts, CLAUDE.md and skills (other languages usually cost more tokens),
     * and offer the English prompt with one click. */
    var enNote = null, enBtn = null;
    if (S.lang !== 'en') {
      enNote = h('p', { class: 'note small', id: 'check-en-note' }, t('check.enNote') + ' ' + t('check.enSrc') + ' ',
          h('a', { href: EN_SRC_TOKENS, target: '_blank', rel: 'noopener noreferrer' }, t('check.enSrcTokens')), ', ',
          h('a', { href: EN_SRC_LANGS, target: '_blank', rel: 'noopener noreferrer' }, glueTail(t('check.enSrcLangs'))), '.');
      enBtn = h('button', { type: 'button', id: 'check-en-btn', class: 'btn primary', 'aria-describedby': 'check-en-note', onclick: function () { copy('en', 'check.copiedEn'); } }, t('check.enBtn'));
    }
    show(promptFor(S.lang));
    /* A card, not a row: the tool is the most useful thing after an answer, so it gets a title, one line on what it does,
     * the recommended (English) copy as the primary action, and the cost note as a footnote. Class "tool", not "check"
     * (.check is the checkbox label style, a flex row; sharing it squeezed everything into one line, 2026-12-17). */
    var local = h('button', { type: 'button', id: 'check-btn', class: enBtn ? 'btn' : 'btn primary', onclick: function () { copy(S.lang, 'check.copied'); } }, t('check.btn'));
    return h('section', { class: 'tool', id: 'check-card', 'aria-labelledby': 'check-title' },
      h('h3', { class: 'tool-title', id: 'check-title' }, t('check.title')),
      h('p', { class: 'tool-lead' }, t('check.lead')),
      h('div', { class: 'tool-actions' }, enBtn, local), hint, box, enNote);
  }

  function roundView() {
    var R = S.round, q = currentQ(), tx = textOf(q), order = R.order, correctIdx = 'abc'.indexOf(q.correct);
    var root = h('main', { class: 'view round' });
    var pct = Math.round(100 * (R.i + (R.answered ? 1 : 0)) / R.ids.length);
    root.appendChild(h('div', { class: 'round-top' },
      h('span', { class: 'pill' }, t('round.progress', { i: R.i + 1, n: R.ids.length })),
      h('span', { class: 'pill topicpill' }, topicName(q.topic)),
      h('span', { class: 'pill' }, t('level.' + q.level)),
      R.streak >= 2 ? h('span', { class: 'pill streak' }, t('round.streak', { n: R.streak })) : null,
      h('button', { type: 'button', class: 'link', onclick: function () { if (R.results.length) finishRound(); else go('home'); } }, t('round.quit'))));
    root.appendChild(h('div', { class: 'bar slim', 'aria-hidden': 'true' }, h('span', { style: 'width:' + pct + '%' })));
    root.appendChild(h('h2', { id: 'q-stem', class: 'stem', tabindex: '-1' }, tx.t.stem));
    if (tx.fallback) root.appendChild(h('p', { class: 'note small' }, t('round.notTranslated')));
    else if (tx.t.machine) root.appendChild(h('p', { class: 'note small' }, t('round.machine')));
    if (R.answered) { /* feedback first: on a phone the explanations below push anything after them off screen */
      var last = R.results[R.results.length - 1].result;
      root.appendChild(h('div', { class: 'verdict ' + (last === 'right' ? 'ok' : 'no'), role: 'status' },
        h('strong', null, last === 'right' ? t('round.right') : (last === 'dk' ? t('round.dkFeedback') : t('round.wrong')))));
      var mp = missPct(q.id);
      if (mp != null) root.appendChild(h('p', { class: 'note small', id: 'miss-line' }, t('stats.missed', { pct: mp, n: S.stats[q.id].answered })));
      var cnt = S.stats && S.stats[q.id] && S.stats[q.id].answered;
      if (mp == null && cnt >= 1) root.appendChild(h('p', { class: 'note small', id: 'count-line' }, t(cnt === 1 ? 'stats.countOne' : 'stats.count', { n: cnt })));
    }
    var list = h('div', { class: 'opts', role: 'group', 'aria-label': t('round.progress', { i: R.i + 1, n: R.ids.length }) });
    order.forEach(function (orig, pos) {
      var isCorrect = orig === correctIdx, isPicked = R.answered && R.picked === pos;
      var cls = 'opt' + (R.answered ? (isCorrect ? ' correct' : (isPicked ? ' wrong' : ' dim')) : '');
      var body = [h('span', { class: 'letter' }, 'ABC'[pos]), h('span', { class: 'opt-text' }, tx.t.options[orig])];
      if (R.answered) {
        var tags = [];
        if (isCorrect) tags.push(t('round.correctTag'));
        if (isPicked) tags.push(t('round.yourPick'));
        var tagText = tags.join(' \u00b7 ');
        body.push(h('span', { class: 'opt-why' }, tags.length ? [h('strong', { class: 'opt-tag' }, tagText.charAt(0).toLocaleUpperCase(S.lang) + tagText.slice(1)), ' '] : null, tx.t.why[orig]));
      }
      list.appendChild(h('button', { type: 'button', class: cls, disabled: R.answered ? true : null, onclick: function () { answer(pos); } }, body));
    });
    root.appendChild(list);
    if (!R.answered) {
      root.appendChild(h('button', { type: 'button', class: 'btn ghost', onclick: function () { answer(3); } }, t('round.dk')));
      root.appendChild(h('p', { class: 'keys' }, t('round.keys')));
    } else {
      root.appendChild(checkBlock(q, tx));
      if (q.docUrl && /^https:\/\//.test(q.docUrl)) root.appendChild(h('p', { class: 'source' }, h('a', { href: q.docUrl, target: '_blank', rel: 'noopener noreferrer' }, t('round.docs'))));
      /* The primary action stays reachable: a sticky bar, so it is on screen however long the explanations and the check card are. */
      root.appendChild(h('div', { class: 'nextbar' },
        h('button', { type: 'button', id: 'next-btn', class: 'btn primary', onclick: advance }, R.i + 1 >= R.ids.length ? t('round.finish') : t('round.next'))));
      var actions = h('div', { class: 'actions' });
      if (STATIC) { /* in-app reports need the shared database */ } else if (R.reported[q.id]) actions.appendChild(h('span', { class: 'note small' }, t('round.reported')));
      else actions.appendChild(h('button', { type: 'button', class: 'link', onclick: function () { R.reporting = !R.reporting; render(); } }, t('round.report')));
      actions.appendChild(h('a', { class: 'link', href: issueUrl(q), target: '_blank', rel: 'noopener noreferrer' }, t('round.reportIssue')));
      root.appendChild(actions);
      if (R.reporting) {
        root.appendChild(h('div', { class: 'report', role: 'group', 'aria-label': t('report.title') },
          h('p', null, h('strong', null, t('report.title'))),
          h('div', { class: 'report-opts' }, REASONS.map(function (r) { return h('button', { type: 'button', class: 'btn small', onclick: function () { submitReport(r); } }, t('report.' + r)); })),
          h('button', { type: 'button', class: 'link', onclick: function () { R.reporting = false; render(); } }, t('report.cancel'))));
      }
    }
    return root;
  }

  function doneView() {
    var R = S.round, n = R.results.length;
    var right = R.results.filter(function (x) { return x.result === 'right'; }).length;
    var ratio = n ? right / n : 0;
    var msg = ratio >= 0.9 ? 'done.v3' : ratio >= 0.7 ? 'done.v2' : ratio >= 0.4 ? 'done.v1' : 'done.v0';
    var weakSeen = {};
    R.results.forEach(function (x) { if (x.result !== 'right') weakSeen[x.concept] = 1; });
    var weakList = Object.keys(weakSeen);
    var mins = Math.max(1, Math.round(((R.finishedAt || Date.now()) - R.startedAt) / 60000));
    var root = h('main', { class: 'view done' });
    root.appendChild(h('h2', null, t('done.title')));
    root.appendChild(h('p', { class: 'big' }, t('done.score', { r: right, n: n })));
    root.appendChild(h('div', { class: 'dots', 'aria-hidden': 'true' }, R.results.map(function (x) { return h('span', { class: 'dot ' + x.result }); })));
    root.appendChild(h('p', null, t(msg) + ' ' + t('done.time', { min: mins })));
    root.appendChild(h('h3', null, t('done.weak')));
    root.appendChild(weakList.length ? h('ul', { class: 'weaklist' }, weakList.map(function (c) { return h('li', null, conceptTitle(c)); })) : h('p', { class: 'note' }, t('done.none')));
    root.appendChild(h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'btn primary', onclick: function () { if (R.mode === 'mixed') startRound('mixed', { hours: R.hours }); else startRound('solo'); } }, t('done.again')),
      weakList.length ? h('button', { type: 'button', class: 'btn', onclick: function () { startRound('weak'); } }, t('done.weakRound')) : null,
      h('button', { type: 'button', class: 'btn ghost', onclick: function () { go('home'); } }, t('done.home'))));
    return root;
  }

  function hardestView() {
    var root = h('main', { class: 'view hardest' });
    var byId = questionsById();
    var rows = E.hardest(statsPayload(), servedIds(), HARDEST_N);
    root.appendChild(h('h2', null, t('stats.hardestTitle')));
    root.appendChild(h('p', { class: 'note' }, t('stats.hardestDesc', { min: E.MIN_SAMPLE })));
    root.appendChild(h('div', { class: 'cta', id: 'hardest-cta' }, h('p', { class: 'note' }, t('hardest.cta')), h('div', { class: 'actions' }, extButton(t('hardest.ctaLink')))));
    root.appendChild(rows.length ? h('ol', { class: 'weaklist' }, rows.map(function (r) {
      var q = byId[r.id];
      return h('li', null, h('strong', null, textOf(q).t.stem),
        h('div', { class: 'hq-meta' }, h('span', { class: 'note small' }, t('stats.hardestRow', { pct: Math.round(100 * r.rate), n: r.answered })),
          h('a', { class: 'link', href: issueUrl(q), target: '_blank', rel: 'noopener noreferrer', title: t('hardest.improveTitle'), 'aria-label': t('hardest.improve') + '. ' + t('hardest.improveTitle') }, t('hardest.improve'))));
    })) : S.stats ? h('p', { class: 'note', id: 'hardest-empty' }, t('stats.hardestEmpty')) : h('p', { class: 'note', id: 'hardest-pending' }, t('stats.pending')));  /* never claim 'not enough answers' before stats loaded */
    root.appendChild(h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn ghost', onclick: function () { go('home'); } }, t('common.back'))));
    return root;
  }
  function karneView() {
    var root = h('main', { class: 'view' }, h('h2', null, t('karne.title')), h('p', { class: 'note' }, t('karne.intro')));
    var card = E.mistakeCard(S.questions, S.qstate, S.cstate, S.hidden);
    if (!card.length) { root.appendChild(h('p', { class: 'note' }, t('karne.empty'))); return root; }
    var weakN = card.filter(function (c) { return c.weak; }).length;
    root.appendChild(h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'btn primary', disabled: weakN ? null : true, onclick: function () { S.topic = null; startRound('weak'); } }, t('karne.practiseAll', { n: weakN }))));
    root.appendChild(h('div', { class: 'teamgrid' }, card.map(function (c) {
      return h('div', { class: 'teamrow ' + (c.weak ? 'low' : 'high') },
        h('strong', null, conceptTitle(c.concept)),
        h('span', { class: 'bandtag' }, c.weak ? t('karne.weak') : t('karne.recovered')),
        h('span', { class: 'sub' }, sepJoin([t('level.' + c.level), topicName(c.topic), t('karne.wrong', { n: c.wrong }), t(c.variants === 1 ? 'karne.variantsOne' : 'karne.variants', { n: c.variants })])),
        h('div', { class: 'actions', style: 'grid-column:1/-1' },
          h('button', { type: 'button', class: 'btn small', onclick: function () { startRound('alt', { concept: c.concept }); } }, t(c.variants > 1 ? 'karne.practise' : 'karne.retry'))));
    })));
    return root;
  }

  function loadTeam() {
    if (!S.db) { S.team = []; return; }
    S.teamLoading = true;
    withTimeout(S.db.collection('teamstats').get(), 10000).then(function (snap) {
      S.team = snap.docs.map(function (d) { return d.data(); });
    }).catch(function () { S.team = []; }).then(function () { S.teamLoading = false; if (S.view === 'team') render(); });
  }
  function teamView() {
    var root = h('main', { class: 'view' }, h('h2', null, t('team.title')), h('p', { class: 'note' }, t('team.intro', { min: MIN_CONTRIB })));
    if (S.teamLoading || S.team == null) { root.appendChild(h('p', { class: 'note' }, t('team.loading'))); return root; }
    var agg = E.aggregate(S.team, ALL_TOPICS, MIN_CONTRIB);
    root.appendChild(h('div', { class: 'teamgrid' }, ALL_TOPICS.filter(function (tp) { return agg[tp] && (agg[tp].shown || topicsOf(null).indexOf(tp) >= 0); }).map(function (tp) {
      var a = agg[tp];
      return h('div', { class: 'teamrow' + (a.shown ? ' ' + a.band : ' hidden') },
        h('strong', null, topicName(tp)),
        a.shown ? h('span', { class: 'bandtag' }, t('band.' + a.band)) : null,
        h('span', { class: 'sub' }, a.shown ? t('team.volume', { n: a.n, p: a.people }) : t('team.need', { min: MIN_CONTRIB })));
    })));
    root.appendChild(h('p', { class: 'note small' }, t('team.note')));
    return root;
  }

  /* Editors: copy the bundled questions into the database. Existing documents are never overwritten. */
  /* Adds questions that are missing and rewrites the text of questions whose bundled text changed.
   * The live status (retired, reinstated) of a question in the db is never overwritten. */
  function canon(v) { return JSON.stringify(v, function (k, x) { if (x && typeof x === 'object' && !Array.isArray(x)) { var o = {}; Object.keys(x).sort().forEach(function (key) { o[key] = x[key]; }); return o; } return x; }); }
  function seedBank() {
    var status = document.getElementById('seed-status'), btn = document.getElementById('seed-btn');
    if (!S.db) { toast(t('common.error')); return; }
    btn.disabled = true;
    var inDb = {}; S.questions.forEach(function (q) { if (S.bank === 'db') inDb[q.id] = q; });
    fetch('questions.json').then(function (r) { return r.json(); }).then(function (list) {
      var todo = [], changed = 0;
      list.forEach(function (q) {
        var cur = inDb[q.id];
        if (!cur) { todo.push({ doc: q, added: true }); return; }
        if (canon(cur.text) !== canon(q.text) || cur.docUrl !== q.docUrl || cur.correct !== q.correct) {
          changed++; todo.push({ doc: Object.assign({}, q, { status: cur.status }), added: false });
        }
      });
      var added = 0, updated = 0, i = 0;
      function step() {
        if (i >= todo.length) return Promise.resolve();
        var batch = todo.slice(i, i + 5); i += 5;
        return Promise.all(batch.map(function (it) {
          return S.db.doc('questions/' + it.doc.id).set(it.doc).then(function () { if (it.added) added++; else updated++; });
        })).then(function () { status.textContent = t('editors.seeding', { i: added + updated, n: todo.length }); return step(); });
      }
      return step().then(function () {
        status.textContent = t('editors.seedDone', { n: added, u: updated, k: list.length - todo.length });
        return loadQuestions().then(function () { btn.disabled = false; });
      });
    }).catch(function () { btn.disabled = false; toast(t('common.error')); });
  }

  function editorsView() {
    var root = h('main', { class: 'view' }, h('h2', null, t('editors.title')), h('p', { class: 'note' }, t('editors.bank', { n: S.questions.length })));
    root.appendChild(h('div', { class: 'actions' },
      h('button', { type: 'button', id: 'seed-btn', class: 'btn', onclick: seedBank }, t('editors.seed')),
      h('span', { id: 'seed-status', class: 'note small', role: 'status' }, '')));
    root.appendChild(h('h3', null, t('editors.flagged')));
    var ids = Object.keys(S.flags).filter(function (id) { return E.distinctReporters(S.flags[id]) >= 1; });
    if (!ids.length) { root.appendChild(h('p', { class: 'note' }, t('editors.none'))); return root; }
    root.appendChild(h('ul', { class: 'flaglist' }, ids.map(function (id) {
      var n = E.distinctReporters(S.flags[id]);
      return h('li', null,
        h('span', null, id + ' · ' + t('editors.reports', { n: n })),
        h('button', { type: 'button', class: 'btn small', onclick: function () {
          S.db.doc('flags/' + id).delete().then(function () { delete S.flags[id]; delete S.hidden[id]; render(); }).catch(function () { toast(t('common.error')); });
        } }, t('editors.reinstate')),
        S.bank === 'db' ? h('button', { type: 'button', class: 'btn small', onclick: function () {
          S.db.doc('questions/' + id).update({ status: 'retired' }).then(function () {
            S.questions.forEach(function (q) { if (q.id === id) q.status = 'retired'; }); render();
          }).catch(function () { toast(t('common.error')); });
        } }, t('editors.retire')) : null);
    })));
    return root;
  }

  function render() {
    var app = document.getElementById('app');
    var focusId = document.activeElement && document.activeElement.id;
    var body = S.view === 'round' ? roundView() : S.view === 'done' ? doneView() : S.view === 'hardest' ? hardestView() : S.view === 'team' ? teamView() : S.view === 'karne' ? karneView() : S.view === 'editors' ? editorsView() : homeView();
    app.textContent = '';
    app.appendChild(header());
    app.appendChild(body);
    var tEl = h('div', { id: 'toast', class: 'toast', role: 'status', 'aria-live': 'polite' }, S.toast);
    tEl.hidden = !S.toast;
    app.appendChild(tEl);
    glueTails(app);
    if (focusId && focusId !== 'q-stem') { var f = document.getElementById(focusId); if (f && f.focus) f.focus({ preventScroll: true }); }
  }

  /* Rotating or widening to >= 640 px hides the Appearance summary (CSS), so open the disclosure or skin and theme would be unreachable. */
  try {
    var wideMq = window.matchMedia && window.matchMedia('(min-width: 640px)');
    if (wideMq && wideMq.addEventListener) wideMq.addEventListener('change', function (e) {
      if (!e.matches) return;
      S.prefsOpen = null;
      var p = document.querySelector('details.prefs'); if (p) p.open = true;
    });
  } catch (e) { /* matchMedia is a convenience only */ }
  document.addEventListener('keydown', function (e) {
    if (S.view !== 'round' || !S.round || e.ctrlKey || e.metaKey || e.altKey) return;
    var k = e.key.toLowerCase();
    if (!S.round.answered) {
      var map = { '1': 0, '2': 1, '3': 2, a: 0, b: 1, c: 2, '4': 3, d: 3 };
      if (k in map) { e.preventDefault(); answer(map[k]); }
    } else if (k === 'enter' && document.activeElement && document.activeElement.id !== 'next-btn') {
      e.preventDefault(); advance();
    }
  });

  /* ---------- boot ---------- */
  function boot() {
    S.lang = pickLang(); t = I.make(S.lang); document.documentElement.lang = S.lang; document.title = t('app.title'); applyStaticText();
    var sk = lsGet('lp-skin'); S.skin = SKINS.indexOf(sk) >= 0 ? sk : 'warm'; document.documentElement.setAttribute('data-skin', S.skin);
    var th = lsGet('lp-theme'); if (th === 'light' || th === 'dark') { S.theme = th; document.documentElement.setAttribute('data-theme', th); }
    render();
    loadStats();
    var dbP = (window.claude && window.claude.use) ? window.claude.use('db') : Promise.resolve(null);
    var userP = (window.claude && window.claude.use) ? window.claude.use('user') : Promise.resolve(null);
    Promise.all([withTimeout(dbP, 15000).catch(function () { return null; }), withTimeout(userP, 15000).catch(function () { return null; })]).then(function (r) {
      S.db = r[0]; S.user = r[1];
      return Promise.resolve(S.user && S.user.id ? S.user.id() : null).catch(function () { return null; });
    }).then(function (uid) {
      S.uid = uid;
      return S.user && S.user.canEdit ? Promise.resolve(S.user.canEdit()).catch(function () { return false; }) : false;
    }).then(function (ed) {
      S.isEditor = !!ed;
      return Promise.all([loadQuestions(), loadFlags(), loadUserData()]).then(remapConcepts);
    }).catch(function () { return loadQuestions().catch(function () { S.questions = []; }); })
      .then(function () { S.ready = true; render(); });
  }
  boot();
})();
