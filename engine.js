/* Launchpad practice: pure logic (no DOM, no database). Loaded by the page and by node tests. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Engine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var DAY = 86400000;
  // Leitner boxes 1..5. A correct answer moves up and the question returns after the interval of its new box.
  var INTERVAL_DAYS = [0, 1, 3, 7, 21];
  var SERVED = ['live', 'reviewed'];
  var ROUND_SIZE = 8;   // questions per round; also the number of timed answers before the person's pace counts as measured
  var DEFAULT_SEC = 90; // seconds per question used ONLY to size a mixed round before the pace is measured; never shown as the person's pace
  var MAX_SEC = 300;    // an idle tab must not skew the pace

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function dayKey(ms) { var d = new Date(ms); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  function rngFrom(seed) { // mulberry32
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffle(arr, rng) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  /* Option order for showing a question: a random permutation whose correct answer sits at a
     different position than last time (lastPos), so the position cannot be memorised. */
  function pickOrder(correctIdx, lastPos, rng) {
    var order = shuffle([0, 1, 2], rng);
    for (var tries = 0; tries < 50 && typeof lastPos === 'number' && order.indexOf(correctIdx) === lastPos; tries++) {
      order = shuffle([0, 1, 2], rng);
    }
    return order;
  }

  /* Next Leitner state after one answer. result: 'right' | 'wrong' | 'dk' */
  function nextState(state, result, now) {
    var s = state || { box: 1, due: 0, hist: [], tries: 0, right: 0 };
    var box = s.box || 1;
    var ok = result === 'right';
    var nb = ok ? Math.min(5, box + 1) : 1;
    return {
      box: nb,
      due: now + INTERVAL_DAYS[nb - 1] * DAY,
      hist: (s.hist || []).concat([result]).slice(-3),
      tries: (s.tries || 0) + 1,
      right: (s.right || 0) + (ok ? 1 : 0),
      lastDay: dayKey(now)
    };
  }
  /* Per-concept memory: the last two results. */
  function nextConcept(c, result) {
    return { last: ((c && c.last) || []).concat([result]).slice(-2) };
  }
  /* A concept is weak when either of its last two attempts was wrong or "I don't know". */
  function isWeak(c) { return !!c && (c.last || []).some(function (r) { return r !== 'right'; }); }

  function served(q, level, topic, hidden) {
    if (SERVED.indexOf(q.status) < 0) return false;
    if (hidden && hidden[q.id]) return false;
    if (level && q.level !== level) return false;
    if (topic && q.topic !== topic) return false;
    return true;
  }

  /* Pick ids for a round.
     opts: {questions, qstate, cstate, level, topic, mode:'solo'|'weak', size, now, rng, hidden} */
  var PER_WEAK_CONCEPT = 3, WEAK_ROUND_MAX = 15;
  function lastRight(st) { return !!st && (st.hist || []).length > 0 && st.hist[st.hist.length - 1] === 'right'; }
  function wrongCount(pool, qstate, concept) {
    return pool.reduce(function (n, q) { var st = qstate[q.id]; return n + (q.concept === concept && st ? (st.tries || 0) - (st.right || 0) : 0); }, 0);
  }
  function buildRound(o) {
    var now = o.now || Date.now(), rng = o.rng || Math.random, size = o.size || 8;
    var qstate = o.qstate || {}, cstate = o.cstate || {};
    var today = dayKey(now);
    var pool = o.questions.filter(function (q) { return served(q, o.level, o.topic, o.hidden); });
    var fresh = pool.filter(function (q) { return !(qstate[q.id] && qstate[q.id].lastDay === today); });
    if (fresh.length < size) fresh = pool; // small bank: allow a repeat today rather than a short round
    var picked = [], taken = {};
    function take(q) { if (q && !taken[q.id] && picked.length < size) { taken[q.id] = 1; picked.push(q); return true; } return false; }

    var weakConcepts = [];
    fresh.forEach(function (q) { if (isWeak(cstate[q.concept]) && weakConcepts.indexOf(q.concept) < 0) weakConcepts.push(q.concept); });
    var unseen = shuffle(fresh.filter(function (q) { return !qstate[q.id]; }), rng);
    var due = shuffle(fresh.filter(function (q) { var s = qstate[q.id]; return s && s.due <= now; }), rng)
      .sort(function (a, b) { return qstate[a.id].due - qstate[b.id].due; });

    function weakPick(n) {
      // prefer an unseen variant inside a weak concept, otherwise the least recently seen one
      var cand = fresh.filter(function (q) { return weakConcepts.indexOf(q.concept) >= 0 && !taken[q.id]; });
      cand = shuffle(cand, rng).sort(function (a, b) {
        var sa = qstate[a.id], sb = qstate[b.id];
        var ua = sa ? 1 : 0, ub = sb ? 1 : 0;
        if (ua !== ub) return ua - ub;
        return (sa ? sa.due : 0) - (sb ? sb.due : 0);
      });
      var c = 0; for (var i = 0; i < cand.length && c < n; i++) if (take(cand[i])) c++;
    }
    function from(list, n) { var c = 0; for (var i = 0; i < list.length && c < n; i++) if (take(list[i])) c++; }

    if (o.mode === 'mixed') {
      // round-robin over level+topic groups, one question per concept first, unseen and due first inside a group
      var groups = {};
      fresh.forEach(function (q) { var g = q.level + '/' + q.topic; (groups[g] = groups[g] || []).push(q); });
      var names = shuffle(Object.keys(groups), rng);
      names.forEach(function (g) {
        groups[g] = shuffle(groups[g], rng).sort(function (a, b) {
          var sa = qstate[a.id], sb = qstate[b.id];
          var ra = !sa ? 0 : (sa.due <= now ? 1 : 2), rb = !sb ? 0 : (sb.due <= now ? 1 : 2);
          return ra - rb;
        });
      });
      var usedConcept = {};
      for (var pass = 0; pass < 2 && picked.length < size; pass++) {
        var progressed = true;
        while (picked.length < size && progressed) {
          progressed = false;
          for (var gi = 0; gi < names.length && picked.length < size; gi++) {
            var list = groups[names[gi]];
            for (var li = 0; li < list.length; li++) {
              var cand = list[li];
              if (taken[cand.id] || (pass === 0 && usedConcept[cand.concept])) continue;
              take(cand); usedConcept[cand.concept] = 1; progressed = true; break;
            }
          }
        }
      }
    } else if (o.mode === 'weak' && weakConcepts.length) {
      // up to PER_WEAK_CONCEPT other questions per weak concept; never a question whose last answer was right; no filler
      var order = weakConcepts.slice().sort(function (x, y) { return wrongCount(pool, qstate, y) - wrongCount(pool, qstate, x); });
      order.forEach(function (c) {
        var cand = fresh.filter(function (q) { return q.concept === c && !taken[q.id] && !lastRight(qstate[q.id]); });
        if (!cand.length) cand = pool.filter(function (q) { return q.concept === c && !taken[q.id] && !lastRight(qstate[q.id]); });
        if (!cand.length) { // every variant was last answered right, but the concept is still weak (it needs two rights in a row): ask the oldest ones again
          cand = pool.filter(function (q) { return q.concept === c && !taken[q.id]; })
            .sort(function (x, y) { return ((qstate[x.id] || {}).due || 0) - ((qstate[y.id] || {}).due || 0); });
        } else cand = shuffle(cand, rng).sort(function (x, y) { return (qstate[x.id] ? 1 : 0) - (qstate[y.id] ? 1 : 0); });
        for (var ci = 0, n = 0; ci < cand.length && n < PER_WEAK_CONCEPT; ci++) { taken[cand[ci].id] = 1; picked.push(cand[ci]); n++; }
      });
      if (picked.length > WEAK_ROUND_MAX) picked = picked.slice(0, WEAK_ROUND_MAX);
    } else {
      from(due, size);
      from(unseen, size);
      var rest = fresh.slice().sort(function (a, b) { return ((qstate[a.id] || {}).due || 0) - ((qstate[b.id] || {}).due || 0); });
      from(rest, size);
    }
    return shuffle(picked, rng).map(function (q) { return q.id; });
  }

  /* Other questions that test the same concept. Unseen first, then the ones never answered wrong, then the oldest. */
  function alternatives(o) {
    var qstate = o.qstate || {}, size = o.size || PER_WEAK_CONCEPT, rng = o.rng || Math.random;
    var pool = o.questions.filter(function (q) { return q.concept === o.concept && served(q, null, null, o.hidden) && !lastRight(qstate[q.id]); });
    function wrongs(q) { var s = qstate[q.id]; return s ? (s.tries || 0) - (s.right || 0) : 0; }
    if (!pool.length) pool = o.questions.filter(function (q) { return q.concept === o.concept && served(q, null, null, o.hidden); });
    var ranked = shuffle(pool, rng).sort(function (a, b) {
      var sa = qstate[a.id] ? 1 : 0, sb = qstate[b.id] ? 1 : 0;
      if (sa !== sb) return sa - sb;
      if (wrongs(a) !== wrongs(b)) return wrongs(a) - wrongs(b);
      return ((qstate[a.id] || {}).due || 0) - ((qstate[b.id] || {}).due || 0);
    });
    return ranked.slice(0, size).map(function (q) { return q.id; });
  }
  /* Mistake card: concepts with at least one wrong answer, most wrong first. */
  function mistakeCard(questions, qstate, cstate, hidden) {
    var byConcept = {};
    questions.forEach(function (q) {
      if (!served(q, null, null, hidden)) return;
      var c = byConcept[q.concept] = byConcept[q.concept] || { concept: q.concept, level: q.level, topic: q.topic, title: q.conceptTitle || '', variants: 0, wrong: 0, items: [] };
      c.variants++;
      var s = qstate[q.id];
      var w = s ? (s.tries || 0) - (s.right || 0) : 0;
      if (w > 0) { c.wrong += w; c.items.push({ id: q.id, wrong: w, tries: s.tries }); }
    });
    return Object.keys(byConcept).map(function (k) { return byConcept[k]; })
      .filter(function (c) { return c.wrong > 0; })
      .map(function (c) { c.weak = isWeak(cstate[c.concept]); return c; })
      .sort(function (a, b) { return (b.weak - a.weak) || (b.wrong - a.wrong); });
  }

  function seen(questions, qstate, level, hidden) {
    return questions.filter(function (q) { return served(q, level, null, hidden) && qstate[q.id]; }).length;
  }
  function total(questions, level, hidden) {
    return questions.filter(function (q) { return served(q, level, null, hidden); }).length;
  }
  /* Distinct served questions ever seen, at any level (a returning person is not new just because the current level is untouched). */
  function seenAnyLevel(questions, qstate, hidden) {
    return questions.filter(function (q) { return served(q, null, null, hidden) && qstate[q.id]; }).length;
  }
  function mastered(questions, qstate, level, hidden) {
    return questions.filter(function (q) { return served(q, level, null, hidden) && qstate[q.id] && qstate[q.id].box >= 4; }).length;
  }
  /* The person's measured seconds per question, or null until ROUND_SIZE timed answers exist. The only place that decides "pace is known". */
  function paceSec(secTotal, secN) { return secN >= ROUND_SIZE ? secTotal / secN : null; }
  /* Minutes to see every question once more, from the person's own pace; null while the pace is not measured. */
  function minutesLeft(unseenCount, secTotal, secN) {
    var pace = paceSec(secTotal, secN);
    return pace == null ? null : Math.ceil(unseenCount * pace / 60);
  }
  /* True once the person has done at least one round's worth of questions (timed answers, or distinct questions already seen:
   * migrated users may have stored progress but a small timed count). Gates every "progress" element on home. */
  function roundDone(secN, seenAnyLevel) { return Math.max(secN || 0, seenAnyLevel || 0) >= ROUND_SIZE; }
  function clampSec(ms) { return Math.min(MAX_SEC, Math.max(1, Math.round(ms / 1000))); }

  /* Team view: topic totals from per-person shards. Hidden below minContrib people. */
  function bandOf(n, c) { var r = n ? c / n : 0; return r < 0.5 ? 'low' : r < 0.75 ? 'mid' : 'high'; }
  function aggregate(shards, topics, minContrib) {
    var out = {};
    topics.forEach(function (t) {
      var n = 0, c = 0, people = 0;
      shards.forEach(function (s) {
        var x = s && s.topics && s.topics[t];
        if (x && x.n > 0) { people++; n += x.n; c += x.c; }
      });
      out[t] = people >= minContrib ? { shown: true, n: n, band: bandOf(n, c), people: people } : { shown: false, people: 0 };
    });
    return out;
  }
  function distinctReporters(flag) { return flag && flag.reporters ? Object.keys(flag.reporters).length : 0; }
  var REPORT_HIDE_AT = 2;

  /* Community statistics. `stats` is the /api/stats payload: { questions: [{ id, answered, wrong }] }.
   * A question is only reported once it has at least MIN_SAMPLE answers, so a few early answers cannot make it look hard. */
  var MIN_SAMPLE = 20;
  function missRate(row, minSample) {
    if (!row || !(row.answered >= (minSample == null ? MIN_SAMPLE : minSample)) || !(row.wrong >= 0) || row.wrong > row.answered) return null;
    return row.wrong / row.answered;
  }
  function statsById(stats) {
    var out = {};
    ((stats && Array.isArray(stats.questions)) ? stats.questions : []).forEach(function (r) { if (r && typeof r.id === 'string') out[r.id] = r; });
    return out;
  }
  /* The n questions with the highest miss rate among the ids in `servedIds`; ties go to the larger sample, then the id. */
  function hardest(stats, servedIds, n, minSample) {
    var byId = statsById(stats), rows = [];
    servedIds.forEach(function (id) {
      var r = missRate(byId[id], minSample);
      if (r != null) rows.push({ id: id, rate: r, answered: byId[id].answered });
    });
    rows.sort(function (a, b) { return b.rate - a.rate || b.answered - a.answered || (a.id < b.id ? -1 : 1); });
    return rows.slice(0, n);
  }

  /* Totals for the community card: sum of answers and number of questions answered at least once (served ids only). */
  function communityTotals(stats, servedIds) {
    var byId = statsById(stats), answers = 0, questions = 0;
    servedIds.forEach(function (id) { var r = byId[id]; if (r && r.answered > 0) { answers += r.answered; questions++; } });
    return { answers: answers, questions: questions };
  }

  /* One builder for every "Wrong or outdated" link (in the app and in STATS.md). `t` is an I18N translator, `v` is { id, lang, stem }
   * where lang is the language of the stem shown. labels=correction is only honoured by GitHub for people who can triage; for everyone else it is ignored, which is harmless. */
  var REPO_URL = 'https://github.com/webyildirim/claude-usage-practice';
  var ISSUES_URL = REPO_URL + '/issues/new';
  var CONTRIBUTING_URL = REPO_URL + '/blob/main/CONTRIBUTING.md';
  function issueUrl(t, v) {
    var vars = { id: v.id, lang: v.lang, stem: String(v.stem).slice(0, 160) };
    return ISSUES_URL + '?labels=correction&title=' + encodeURIComponent(t('issue.title', vars)) + '&body=' + encodeURIComponent(t('issue.body', vars));
  }

  /* Cut `s` to at most `max` code points (never inside a surrogate pair), at a word boundary when one is close enough, with an ellipsis. */
  function truncate(s, max) {
    var cps = Array.from(String(s));
    if (cps.length <= max) return String(s);
    var cut = cps.slice(0, max - 1).join(''), sp = cut.lastIndexOf(' ');
    if (sp > max / 2) cut = cut.slice(0, sp);
    return cut.replace(/[\s,;:.\-]+$/, '') + '\u2026';
  }

  /* The "Check my project" prompt for Claude Code. `t` is an I18N translator, `o` is { lang, topic, concept, fact } (display strings;
   * fact is the explanation of the correct answer). A per-question override q.check[lang] wins over the generic template. */
  var FACT_MAX = 300;
  function checkPrompt(t, q, o) {
    var own = q.check && q.check[o.lang];
    if (typeof own === 'string' && own.trim()) return own;
    var fact = String(o.fact || '');
    if (fact.length > FACT_MAX) fact = fact.slice(0, FACT_MAX - 1).replace(/\s+\S*$/, '') + '…';
    return t('check.prompt', { topic: o.topic, concept: o.concept, fact: fact, url: q.docUrl });
  }

  return {
    REPO_URL: REPO_URL, ISSUES_URL: ISSUES_URL, CONTRIBUTING_URL: CONTRIBUTING_URL, truncate: truncate,
    issueUrl: issueUrl, checkPrompt: checkPrompt,
    DAY: DAY, INTERVAL_DAYS: INTERVAL_DAYS, SERVED: SERVED, REPORT_HIDE_AT: REPORT_HIDE_AT,
    dayKey: dayKey, rngFrom: rngFrom, shuffle: shuffle, pickOrder: pickOrder,
    nextState: nextState, nextConcept: nextConcept, isWeak: isWeak, served: served,
    buildRound: buildRound, alternatives: alternatives, mistakeCard: mistakeCard, seen: seen, total: total, mastered: mastered,
    minutesLeft: minutesLeft, paceSec: paceSec, roundDone: roundDone, seenAnyLevel: seenAnyLevel, ROUND_SIZE: ROUND_SIZE, DEFAULT_SEC: DEFAULT_SEC, clampSec: clampSec, bandOf: bandOf, aggregate: aggregate,
    distinctReporters: distinctReporters, MIN_SAMPLE: MIN_SAMPLE, missRate: missRate, statsById: statsById, hardest: hardest, communityTotals: communityTotals
  };
});
