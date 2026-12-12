/**
 * ============================================================================
 *  grading.js — محرك التصحيح الآلي
 *  - تطبيع الكتابة العربية (الهمزات، التاء المربوطة، الألف المقصورة، التشكيل)
 *  - تصحيح كل نوع مفردة وفق دليل التصحيح المرجعي
 *  - إنتاج تقرير مفصّل لكل مفردة: الدرجة، ما أنجزه الطالب، ما فاته، الحاجة لمراجعة المعلم
 * ============================================================================
 */
(function () {
  const AR_LETTERS = ['أ', 'ب', 'ج', 'د', 'هـ', 'و'];

  // ------------------------------------------------------------------ تطبيع
  function normalize(raw) {
    return String(raw == null ? '' : raw)
      .replace(/[​-‏﻿]/g, '')
      .replace(/[ً-ٰٟـ]/g, '') // التشكيل والتطويل
      .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
      .toLowerCase()
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ة/g, 'ه')
      .replace(/ؤ/g, 'و')
      .replace(/ئ/g, 'ي')
      .replace(/[\-_.,،؛;:!?؟()\[\]{}"'«»“”‘’/\\|*+=<>~`]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function wordCount(raw) {
    const n = normalize(raw);
    return n ? n.split(' ').length : 0;
  }

  function escapeRegex(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /** هل يحتوي النص المطبَّع على المصطلح؟ (الإنجليزي بحدّ كلمة من البداية، العربي بالاحتواء) */
  function hasTerm(normText, rawTerm) {
    const term = normalize(rawTerm);
    if (!term || !normText) return false;
    if (/^[a-z0-9 ]+$/.test(term)) {
      return new RegExp('(?:^|[^a-z0-9])' + escapeRegex(term)).test(normText);
    }
    return normText.indexOf(term) !== -1;
  }

  function anyTerm(normText, terms) {
    return terms.some((t) => hasTerm(normText, t));
  }

  function round2(x) {
    return Math.round(x * 100) / 100;
  }

  function statusOf(earned, max, answered) {
    if (!answered) return 'unanswered';
    if (earned >= max) return 'correct';
    if (earned > 0) return 'partial';
    return 'wrong';
  }

  // ------------------------------------------------------------- اختيار من متعدد
  function gradeMcq(q, ans, ctx) {
    const order = (ctx.orders.mcq && ctx.orders.mcq[q.no]) || q.options.map((o) => o.id);
    const letterOf = (id) => AR_LETTERS[order.indexOf(id)] || '';
    const opt = (id) => q.options.find((o) => o.id === id);
    const answered = !!ans;
    const ok = ans === q.correct;
    const earned = ok ? q.marks : 0;
    const correctTxt = '(' + letterOf(q.correct) + ') ' + opt(q.correct).text;
    return {
      earned,
      answered,
      needsReview: false,
      studentText: answered ? '(' + letterOf(ans) + ') ' + opt(ans).text : '',
      modelText: correctTxt,
      achieved: ok ? ['اختار البديل الصحيح'] : [],
      missed: ok ? [] : [answered ? 'اختار بديلاً خاطئاً — الصحيح: ' + correctTxt : 'لم يُجب'],
      detail: { selected: ans || null, correct: q.correct, order },
    };
  }

  // ------------------------------------------------------------- إكمال الفراغ
  function gradeFill(q, ans) {
    ans = ans || {};
    let earned = 0, filled = 0, review = false;
    const achieved = [], missed = [], rows = [];
    q.blanks.forEach((b, i) => {
      const label = b.label || (q.blanks.length > 1 ? 'الفراغ ' + (i + 1) : 'الإجابة');
      const raw = String(ans[b.id] || '').trim();
      const norm = normalize(raw);
      let ok = false;
      if (norm) {
        filled++;
        ok = anyTerm(norm, b.accept);
        if (wordCount(raw) > 6) review = true;
        if (!ok) review = true;
      }
      const pts = ok ? b.mark : 0;
      earned += pts;
      rows.push({ label, raw, ok, pts, max: b.mark, model: b.model });
      if (ok) achieved.push(label + ': صحيح');
      else missed.push(label + ': ' + (raw ? 'إجابة غير مطابقة' : 'فارغ') + ' — النموذجية: ' + b.model);
    });
    return {
      earned,
      answered: filled > 0,
      complete: filled === q.blanks.length,
      needsReview: review,
      studentText: rows.map((r) => (q.blanks.length > 1 ? r.label + ': ' : '') + (r.raw || '—')).join(' | '),
      modelText: rows.map((r) => (q.blanks.length > 1 ? r.label + ': ' : '') + r.model).join(' | '),
      achieved, missed,
      detail: { rows },
    };
  }

  // ------------------------------------------------------------- الترتيب
  function gradeOrder(q, ans) {
    ans = ans || {};
    let earned = 0, filled = 0;
    const achieved = [], missed = [];
    q.steps.forEach((s) => {
      const r = Number(ans[s.id]) || 0;
      if (r) filled++;
      if (r === s.rank) {
        earned += q.markPerStep;
        achieved.push('الخطوة (' + s.rank + ') في موضعها الصحيح');
      } else {
        missed.push('«' + s.text + '» موضعها الصحيح (' + s.rank + ')' + (r ? ' — وضعها الطالب (' + r + ')' : ' — لم تُرتَّب'));
      }
    });
    const byRank = (getRank) =>
      q.steps
        .filter((s) => getRank(s))
        .sort((a, b) => getRank(a) - getRank(b))
        .map((s) => getRank(s) + ') ' + s.text)
        .join(' ');
    return {
      earned: round2(earned),
      answered: filled > 0,
      complete: filled === q.steps.length,
      needsReview: false,
      studentText: byRank((s) => Number(ans[s.id]) || 0),
      modelText: byRank((s) => s.rank),
      achieved, missed,
      detail: { ranks: ans },
    };
  }

  // ------------------------------------------------------------- المزاوجة
  function gradeMatch(q, ans, ctx) {
    ans = ans || {};
    const order = (ctx.orders.match && ctx.orders.match[q.no]) || q.right.map((r) => r.id);
    const letterOf = (id) => AR_LETTERS[order.indexOf(id)] || '?';
    const rText = (id) => (q.right.find((r) => r.id === id) || {}).text || '';
    let earned = 0, filled = 0;
    const achieved = [], missed = [], sParts = [], mParts = [];
    q.left.forEach((l, i) => {
      const a = ans[l.id];
      if (a) filled++;
      const ok = a === l.key;
      if (ok) {
        earned += q.markPerPair;
        achieved.push(l.text + ' ← صحيح');
      } else {
        missed.push(l.text + ' ← الصحيح: ' + rText(l.key) + (a ? ' (اختار: ' + rText(a) + ')' : ' (لم يُجب)'));
      }
      sParts.push((i + 1) + '→' + (a ? letterOf(a) : '—'));
      mParts.push((i + 1) + '→' + letterOf(l.key));
    });
    return {
      earned,
      answered: filled > 0,
      complete: filled === q.left.length,
      needsReview: false,
      studentText: sParts.join(' ، '),
      modelText: mParts.join(' ، '),
      achieved, missed,
      detail: { pairs: ans, order },
    };
  }

  // ------------------------------------------------------------- صواب/خطأ مع التعليل
  function gradeJudge(q, ans) {
    ans = ans || {};
    const choice = typeof ans.choice === 'boolean' ? ans.choice : null;
    const reasonRaw = String(ans.reason || '').trim();
    const norm = normalize(reasonRaw);
    const yes = q.mode === 'yesno' ? 'نعم' : '✓ صحيحة';
    const no = q.mode === 'yesno' ? 'لا' : '✗ خاطئة';
    const choiceTxt = (c) => (c === null ? '—' : c ? yes : no);

    let earned = 0, review = false;
    const achieved = [], missed = [];
    const choiceOk = choice !== null && choice === q.correct;

    if (choiceOk) {
      earned += q.choiceMark;
      achieved.push('الحكم صحيح (' + choiceTxt(choice) + ')');
    } else {
      missed.push('الحكم الصحيح: ' + choiceTxt(q.correct) + (choice === null ? ' (لم يحدّد)' : ''));
    }

    const r = q.reason;
    const hits = r.concepts.filter((g) => anyTerm(norm, g)).length;
    const words = wordCount(reasonRaw);
    let reasonOk = false;
    if (norm) {
      if (r.requireCorrectChoice && !choiceOk) {
        missed.push(r.label + ': لا يُحتسب لأن الحكم غير صحيح');
      } else if (hits >= r.minConcepts && words >= r.minWords) {
        reasonOk = true;
      } else {
        review = true;
        missed.push(r.label + ' غير كافٍ — النموذجي: ' + r.model);
      }
    } else {
      missed.push(r.label + ': فارغ — النموذجي: ' + r.model);
    }
    if (reasonOk) {
      earned += r.mark;
      achieved.push(r.label + ' مقبول');
    }

    return {
      earned,
      answered: choice !== null || !!norm,
      complete: choice !== null && !!norm,
      needsReview: review,
      studentText: 'الحكم: ' + choiceTxt(choice) + ' | ' + r.label + ': ' + (reasonRaw || '—'),
      modelText: 'الحكم: ' + choiceTxt(q.correct) + ' | ' + r.label + ': ' + r.model,
      achieved, missed,
      detail: { choice, reason: reasonRaw, choiceOk, reasonOk },
    };
  }

  // ------------------------------------------------------------- إكمال الجدول
  function gradeTable(q, ans) {
    ans = ans || {};
    let earned = 0, filled = 0, review = false;
    const achieved = [], missed = [], rows = [];
    q.slots.forEach((s) => {
      const raw = String(ans[s.id] || '').trim();
      const norm = normalize(raw);
      const label = 'الخانة (' + s.slot + ')';
      let ok = false;
      if (norm) {
        filled++;
        const hits = s.concepts.filter((g) => anyTerm(norm, g)).length;
        ok = hits >= s.minConcepts && wordCount(raw) >= s.minWords;
        if (!ok) review = true;
      }
      if (ok) {
        earned += s.mark;
        achieved.push(label + ': مقبولة');
      } else {
        missed.push(label + ': ' + (raw ? 'غير مكتملة' : 'فارغة') + ' — النموذجية: ' + s.model);
      }
      rows.push({ label, raw, ok, pts: ok ? s.mark : 0, max: s.mark, model: s.model });
    });
    return {
      earned,
      answered: filled > 0,
      complete: filled === q.slots.length,
      needsReview: review,
      studentText: rows.map((r) => r.label + ': ' + (r.raw || '—')).join(' | '),
      modelText: rows.map((r) => r.label + ': ' + r.model).join(' | '),
      achieved, missed,
      detail: { rows },
    };
  }

  // ------------------------------------------------------------- المقالي (طويل الإجابة)
  function gradeEssay(q, ans) {
    ans = ans || {};
    let earned = 0, filled = 0;
    const achieved = [], missed = [], parts = [];
    q.parts.forEach((p, i) => {
      const raw = String(ans[p.id] || '').trim();
      const norm = normalize(raw);
      const words = wordCount(raw);
      const hit = p.concepts.filter((c) => anyTerm(norm, c.terms));
      const miss = p.concepts.filter((c) => hit.indexOf(c) === -1);
      let pts = Math.min(p.mark, hit.length * p.perConcept);
      if (p.requireBothSides && pts > 0) {
        const sides = new Set(hit.map((c) => c.side));
        if (sides.size < 2) pts = Math.min(pts, p.mark - p.perConcept);
      }
      if (raw) filled++;
      pts = round2(pts);
      earned += pts;
      const tag = (i + 1) + '. ' + p.verb;
      if (hit.length) achieved.push(tag + ': ' + hit.map((c) => c.label).join('، '));
      if (pts < p.mark) {
        missed.push(tag + ' (' + pts + '/' + p.mark + '): ' + (raw ? 'لم يتطرق إلى — ' + miss.slice(0, 3).map((c) => c.label).join('، ') : 'فارغ'));
      }
      parts.push({ id: p.id, verb: p.verb, raw, words, pts, max: p.mark, hit: hit.map((c) => c.label), model: p.model });
    });
    return {
      earned: round2(earned),
      answered: filled > 0,
      complete: filled === q.parts.length,
      needsReview: filled > 0, // التصحيح الآلي للمقالي مبدئي دائماً
      studentText: parts.map((p, i) => (i + 1) + '. ' + p.verb + ': ' + (p.raw || '—')).join('\n'),
      modelText: parts.map((p, i) => (i + 1) + '. ' + p.verb + ': ' + p.model).join('\n'),
      achieved, missed,
      detail: { parts },
    };
  }

  const GRADERS = { mcq: gradeMcq, fill: gradeFill, order: gradeOrder, match: gradeMatch, judge: gradeJudge, table: gradeTable, essay: gradeEssay };

  function gradeQuestion(q, ans, ctx) {
    const r = GRADERS[q.type](q, ans, ctx);
    r.earned = Math.min(q.marks, round2(r.earned));
    r.max = q.marks;
    r.status = statusOf(r.earned, q.marks, r.answered);
    if (r.complete === undefined) r.complete = r.answered;
    r.no = q.no;
    return r;
  }

  /** تصحيح الامتحان كاملاً */
  function gradeExam(answers, ctx) {
    const D = window.EXAM_DATA;
    const items = D.QUESTIONS.map((q) => Object.assign({ q }, gradeQuestion(q, answers[q.no], ctx)));
    const sumBy = (keyFn, keys) => {
      const out = {};
      keys.forEach((k) => (out[k] = { earned: 0, max: 0 }));
      items.forEach((it) => {
        const k = keyFn(it.q);
        out[k].earned = round2(out[k].earned + it.earned);
        out[k].max = round2(out[k].max + it.max);
      });
      return out;
    };
    const total = round2(items.reduce((s, it) => s + it.earned, 0));
    const max = round2(items.reduce((s, it) => s + it.max, 0));
    const pct = max ? Math.round((total / max) * 1000) / 10 : 0;
    const scale = window.EXAM_CONFIG.gradeScale;
    const grade = scale.find((g) => pct >= g.min) || scale[scale.length - 1];
    return {
      items,
      total, max, pct, grade,
      byPart: sumBy((q) => q.part, D.PARTS.map((p) => p.id)),
      byUnit: sumBy((q) => q.unit, Object.keys(D.UNITS)),
      byAo: sumBy((q) => q.ao, Object.keys(D.AOS)),
      counts: {
        correct: items.filter((i) => i.status === 'correct').length,
        partial: items.filter((i) => i.status === 'partial').length,
        wrong: items.filter((i) => i.status === 'wrong').length,
        unanswered: items.filter((i) => i.status === 'unanswered').length,
        review: items.filter((i) => i.needsReview).length,
      },
    };
  }

  /** هل أُجيب عن المفردة (كلياً / جزئياً)؟ — لخريطة الأسئلة */
  function answerState(q, ans) {
    if (ans == null) return 'empty';
    switch (q.type) {
      case 'mcq':
        return ans ? 'full' : 'empty';
      case 'fill': {
        const n = q.blanks.filter((b) => String(ans[b.id] || '').trim()).length;
        return n === 0 ? 'empty' : n === q.blanks.length ? 'full' : 'partial';
      }
      case 'table': {
        const n = q.slots.filter((s) => String(ans[s.id] || '').trim()).length;
        return n === 0 ? 'empty' : n === q.slots.length ? 'full' : 'partial';
      }
      case 'order': {
        const n = q.steps.filter((s) => ans[s.id]).length;
        return n === 0 ? 'empty' : n === q.steps.length ? 'full' : 'partial';
      }
      case 'match': {
        const n = q.left.filter((l) => ans[l.id]).length;
        return n === 0 ? 'empty' : n === q.left.length ? 'full' : 'partial';
      }
      case 'judge': {
        const c = typeof ans.choice === 'boolean';
        const r = !!String(ans.reason || '').trim();
        return !c && !r ? 'empty' : c && r ? 'full' : 'partial';
      }
      case 'essay': {
        const n = q.parts.filter((p) => String(ans[p.id] || '').trim()).length;
        return n === 0 ? 'empty' : n === q.parts.length ? 'full' : 'partial';
      }
      default:
        return 'empty';
    }
  }

  window.Grader = { normalize, wordCount, hasTerm, gradeExam, gradeQuestion, answerState, AR_LETTERS };
})();
