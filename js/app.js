/**
 * ============================================================================
 *  app.js — منطق المنصة: الدخول، تقديم المفردات، المؤقت، الحفظ، التسليم، التقرير
 * ============================================================================
 */
(function () {
  'use strict';

  const CFG = window.EXAM_CONFIG;
  const D = window.EXAM_DATA;
  const G = window.Grader;
  const QS = D.QUESTIONS;
  const N = QS.length;
  const PART_BY_ID = Object.fromEntries(D.PARTS.map((p) => [p.id, p]));

  const LS = {
    session: (k) => 'ict12.session.v1.' + k,
    attempts: (k) => 'ict12.attempts.v1.' + k,
    theme: 'ict12.theme',
  };

  const TYPE_LABEL = {
    mcq: 'اختيار من متعدد',
    fill: 'إكمال الفراغ',
    order: 'ترتيب',
    match: 'مزاوجة',
    judge: 'صواب وخطأ مع التعليل',
    judge_yesno: 'نعم / لا مع السبب',
    table: 'إكمال جدول',
    essay: 'طويلة الإجابة',
  };
  const STATUS_LABEL = { correct: 'صحيحة', partial: 'جزئية', wrong: 'خاطئة', unanswered: 'غير مُجابة' };
  const typeLabel = (q) => (q.type === 'judge' && q.mode === 'yesno' ? TYPE_LABEL.judge_yesno : TYPE_LABEL[q.type]);

  // صاحب كل خانة في الجداول المشتركة (لإظهار خانات المفردات الأخرى كمرجع)
  const SLOT_OWNER = {};
  QS.filter((q) => q.type === 'table').forEach((q) => q.slots.forEach((s) => (SLOT_OWNER[s.slot] = q.no)));

  // ------------------------------------------------------------------ أدوات
  const $ = (id) => document.getElementById(id);

  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'html') el.innerHTML = v; // يُستخدم لنصوص بنك الأسئلة الثابتة فقط
        else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
        else if (k === 'dataset') Object.assign(el.dataset, v);
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    kids.flat(Infinity).forEach((c) => {
      if (c == null || c === false) return;
      el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
    });
    return el;
  }

  const fmtNum = (x) => {
    const r = Math.round(x * 100) / 100;
    return Number.isInteger(r) ? String(r) : String(r).replace(/0+$/, '');
  };
  const pad = (n) => String(n).padStart(2, '0');
  const clock = (sec) => {
    sec = Math.max(0, Math.round(sec));
    return pad(Math.floor(sec / 3600)) + ':' + pad(Math.floor((sec % 3600) / 60)) + ':' + pad(sec % 60);
  };
  const durationText = (sec) => {
    const m = Math.floor(sec / 60), s = Math.round(sec % 60);
    return m + ' د ' + pad(s) + ' ث';
  };
  const dateText = (ms) =>
    new Date(ms).toLocaleString('ar-OM', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const initials = (name) => {
    const parts = String(name).trim().split(/\s+/);
    return (parts[0] || '').charAt(0) + (parts[parts.length - 1] || '').charAt(0);
  };
  const TESTERS = (CFG.testAccounts || []).map((t) => (typeof t === 'string' ? { name: t, pin: '' } : t));
  const testerOf = (name) => TESTERS.find((t) => G.normalize(t.name) === G.normalize(name || '')) || null;
  const isTester = (name) => !!testerOf(name);
  const ALL_ACCOUNTS = () => CFG.students.concat(TESTERS.map((t) => t.name));
  const avatarText = (name) => (isTester(name) ? 'م' : initials(name));
  const studentKey = (name) => G.normalize(name).replace(/\s+/g, '_');
  const shuffle = (arr) => {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const lsGet = (k, fb) => {
    try {
      const v = localStorage.getItem(k);
      return v == null ? fb : JSON.parse(v);
    } catch (e) {
      return fb;
    }
  };
  const lsSet = (k, v) => {
    try {
      localStorage.setItem(k, JSON.stringify(v));
      return true;
    } catch (e) {
      return false;
    }
  };
  const lsDel = (k) => {
    try { localStorage.removeItem(k); } catch (e) { /* */ }
  };

  let toastTimer = null;
  function toast(msg, ms) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add('hidden'), ms || 3800);
  }

  // ------------------------------------------------------------------ الحالة
  let state = null;
  let selectedStudent = null;
  let timerId = null;
  let saveTimer = null;
  let lastResult = null;
  let lastPayload = null;

  function newState(name) {
    const now = Date.now();
    const orders = { mcq: {}, match: {} };
    QS.forEach((q) => {
      if (q.type === 'mcq') orders.mcq[q.no] = CFG.shuffleMcqOptions ? shuffle(q.options.map((o) => o.id)) : q.options.map((o) => o.id);
      if (q.type === 'match') orders.match[q.no] = CFG.shuffleMatchingColumn ? shuffle(q.right.map((r) => r.id)) : q.right.map((r) => r.id);
    });
    const d = new Date(now);
    const stamp = d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
    return {
      v: 1,
      student: name,
      key: studentKey(name),
      attemptId: 'ICT12-' + stamp + '-' + Math.random().toString(36).slice(2, 6).toUpperCase(),
      startedAt: now,
      endTime: now + CFG.durationMinutes * 60000,
      answers: {},
      flags: [],
      current: 0,
      orders,
      focusLost: 0,
      alerts: [],
      submitted: false,
    };
  }

  function saveNow() {
    if (!state || state.submitted) return;
    const ok = lsSet(LS.session(state.key), state);
    const el = $('tb-save');
    el.classList.remove('saving');
    el.textContent = ok ? 'محفوظ ✓ ' + new Date().toLocaleTimeString('ar-OM', { hour: '2-digit', minute: '2-digit' }) : 'تعذّر الحفظ المحلي';
  }
  function scheduleSave() {
    const el = $('tb-save');
    el.classList.add('saving');
    el.textContent = 'جارٍ الحفظ…';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 350);
  }

  // ------------------------------------------------------------------ المظهر
  function applyTheme(t) {
    document.documentElement.setAttribute('data-theme', t);
    lsSet(LS.theme, t);
  }
  function initTheme() {
    const saved = lsGet(LS.theme, null);
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    applyTheme(saved || (prefersDark ? 'dark' : 'light'));
    document.querySelectorAll('.theme-toggle').forEach((b) =>
      b.addEventListener('click', () => applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark'))
    );
  }

  // ------------------------------------------------------------------ شاشة الدخول
  function fillConfigText() {
    document.querySelectorAll('[data-cfg]').forEach((el) => (el.textContent = CFG[el.dataset.cfg] || ''));
    $('fact-duration').textContent = CFG.durationMinutes;
    $('fact-items').textContent = N;
    $('fact-marks').textContent = CFG.totalMarks;
  }

  function buildSpecTable() {
    const body = $('spec-body');
    body.innerHTML = '';
    D.PARTS.forEach((p) => {
      const items = QS.filter((q) => q.part === p.id);
      body.appendChild(
        h('tr', null,
          h('td', null, h('span', { class: 'spec-q', text: p.title })),
          h('td', { text: p.subtitle }),
          h('td', { text: items[0].no + ' – ' + items[items.length - 1].no }),
          h('td', { text: fmtNum(p.marks) })
        )
      );
    });
    const tfoot = h('tfoot', null, h('tr', null, h('td', { colspan: 2, text: 'المجموع' }), h('td', { text: String(N) }), h('td', { text: String(CFG.totalMarks) })));
    body.parentNode.appendChild(tfoot);
  }

  // قائمة الطلبة المنسدلة مع البحث
  let comboIndex = -1;
  function comboItems() {
    const term = G.normalize($('student-input').value);
    return ALL_ACCOUNTS().filter((s) => !term || G.normalize(s).includes(term));
  }
  function renderCombo() {
    const list = $('student-list');
    const items = comboItems();
    list.innerHTML = '';
    if (!items.length) {
      list.appendChild(h('li', { class: 'empty', text: 'لا يوجد اسم مطابق في قائمة الطلبة' }));
    }
    items.forEach((name, i) =>
      list.appendChild(
        h('li', {
          role: 'option', id: 'opt-' + i, 'aria-selected': i === comboIndex ? 'true' : 'false',
          class: isTester(name) ? 'tester-opt' : null,
          onmousedown: (e) => { e.preventDefault(); chooseStudent(name); },
        },
        h('span', { class: 'avatar' + (isTester(name) ? ' tester' : ''), text: avatarText(name) }),
        h('span', { text: name }),
        isTester(name) ? h('span', { class: 'list-badge', text: 'حساب المعلم التجريبي' }) : null)
      )
    );
  }
  function openCombo() {
    $('student-list').classList.remove('hidden');
    $('student-input').setAttribute('aria-expanded', 'true');
    renderCombo();
  }
  function closeCombo() {
    $('student-list').classList.add('hidden');
    $('student-input').setAttribute('aria-expanded', 'false');
    comboIndex = -1;
  }
  function chooseStudent(name) {
    selectedStudent = name;
    $('student-input').value = name;
    closeCombo();
    hideLoginError();
    updateResumeNotice();
    updatePinField();
  }
  function updatePinField() {
    const t = selectedStudent && testerOf(selectedStudent);
    $('pin-wrap').classList.toggle('hidden', !(t && t.pin));
    if (!t) $('tester-pin').value = '';
    else if (t.pin) setTimeout(() => $('tester-pin').focus(), 0);
  }
  function showLoginError(msg) {
    const el = $('login-error');
    el.textContent = msg;
    el.classList.remove('hidden');
  }
  function hideLoginError() {
    $('login-error').classList.add('hidden');
  }

  function updateResumeNotice() {
    const note = $('resume-notice');
    const btnText = $('start-btn-text');
    note.classList.add('hidden');
    btnText.textContent = 'بدء الامتحان';
    if (!selectedStudent) return;
    const saved = lsGet(LS.session(studentKey(selectedStudent)), null);
    if (saved && !saved.submitted) {
      const answered = QS.filter((q) => G.answerState(q, saved.answers[q.no]) !== 'empty').length;
      const left = Math.max(0, Math.round((saved.endTime - Date.now()) / 60000));
      note.textContent = left > 0
        ? 'لديك محاولة غير مكتملة على هذا الجهاز (أُجيب عن ' + answered + ' من ' + N + '، والمتبقي نحو ' + left + ' دقيقة). سيُستأنف الامتحان من حيث توقفت.'
        : 'لديك محاولة سابقة انتهى وقتها قبل تسليمها؛ ستُسلَّم الآن تلقائياً بالإجابات المحفوظة.';
      note.classList.remove('hidden');
      btnText.textContent = left > 0 ? 'استئناف الامتحان' : 'تسليم المحاولة المحفوظة';
    } else if (CFG.maxAttemptsPerDevice > 0 && !isTester(selectedStudent)) {
      const used = lsGet(LS.attempts(studentKey(selectedStudent)), 0);
      if (used >= CFG.maxAttemptsPerDevice) {
        note.textContent = 'استنفدت عدد المحاولات المسموح بها على هذا الجهاز (' + CFG.maxAttemptsPerDevice + ').';
        note.classList.remove('hidden');
      }
    }
  }

  function bindLogin() {
    const input = $('student-input');
    input.addEventListener('focus', openCombo);
    input.addEventListener('input', () => {
      selectedStudent = null;
      comboIndex = -1;
      openCombo();
      updateResumeNotice();
      updatePinField();
    });
    input.addEventListener('blur', () => setTimeout(closeCombo, 120));
    input.addEventListener('keydown', (e) => {
      const items = comboItems();
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if ($('student-list').classList.contains('hidden')) openCombo();
        comboIndex = Math.min(items.length - 1, comboIndex + 1);
        renderCombo();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        comboIndex = Math.max(0, comboIndex - 1);
        renderCombo();
      } else if (e.key === 'Enter' && !$('student-list').classList.contains('hidden') && comboIndex >= 0 && items[comboIndex]) {
        e.preventDefault();
        chooseStudent(items[comboIndex]);
      } else if (e.key === 'Escape') {
        closeCombo();
      }
    });
    $('student-toggle').addEventListener('mousedown', (e) => {
      e.preventDefault();
      if ($('student-list').classList.contains('hidden')) { input.focus(); openCombo(); } else closeCombo();
    });

    $('login-form').addEventListener('submit', (e) => {
      e.preventDefault();
      if (!selectedStudent) {
        const typed = G.normalize(input.value);
        const exact = ALL_ACCOUNTS().find((s) => G.normalize(s) === typed);
        if (exact) { selectedStudent = exact; updatePinField(); }
      }
      if (!selectedStudent) return showLoginError('اختر اسمك من قائمة الطلبة المسجلين.');
      const tester = testerOf(selectedStudent);
      if (tester && tester.pin && $('tester-pin').value.trim() !== String(tester.pin)) {
        $('tester-pin').focus();
        return showLoginError('رمز دخول المعلم غير صحيح.');
      }
      if (!$('agree-check').checked) return showLoginError('يرجى تأكيد قراءة التعليمات قبل البدء.');
      const saved = lsGet(LS.session(studentKey(selectedStudent)), null);
      const hasOpen = saved && !saved.submitted;
      if (!hasOpen && !tester && CFG.maxAttemptsPerDevice > 0 && lsGet(LS.attempts(studentKey(selectedStudent)), 0) >= CFG.maxAttemptsPerDevice) {
        return showLoginError('استنفدت عدد المحاولات المسموح بها على هذا الجهاز.');
      }
      startExam(selectedStudent);
    });
  }

  // ------------------------------------------------------------------ بدء / استئناف
  function startExam(name) {
    const saved = lsGet(LS.session(studentKey(name)), null);
    if (saved && !saved.submitted && saved.v === 1) {
      state = saved;
      state.alerts = state.alerts || [];
    } else {
      state = newState(name);
    }
    state.isTest = isTester(name);
    $('tb-test').classList.toggle('hidden', !state.isTest);
    $('tb-avatar').classList.toggle('tester', state.isTest);
    $('screen-login').classList.add('hidden');
    $('screen-results').classList.add('hidden');
    $('screen-exam').classList.remove('hidden');
    $('tb-name').textContent = state.student;
    $('tb-avatar').textContent = avatarText(state.student);
    $('tb-total').textContent = N;
    buildNavigator();
    saveNow();

    if (Date.now() >= state.endTime) {
      submitExam(true);
      return;
    }
    goTo(state.current || 0);
    startTimer();
    if (saved && !saved.submitted) toast('تم استئناف محاولتك من حيث توقفت.');
  }

  // ------------------------------------------------------------------ المؤقت
  function startTimer() {
    stopTimer();
    tick();
    timerId = setInterval(tick, 1000);
  }
  function stopTimer() {
    if (timerId) clearInterval(timerId);
    timerId = null;
  }
  function tick() {
    if (!state || state.submitted) return stopTimer();
    const left = (state.endTime - Date.now()) / 1000;
    const box = $('tb-timer');
    $('tb-timer-text').textContent = clock(left);
    box.classList.toggle('warn', left <= 15 * 60 && left > 5 * 60);
    box.classList.toggle('critical', left <= 5 * 60);
    [[30, 'تبقّى 30 دقيقة على انتهاء الامتحان.'], [10, 'تبقّت 10 دقائق — راجع إجاباتك.'], [5, 'تبقّت 5 دقائق فقط.'], [1, 'تبقّت دقيقة واحدة! سيُسلَّم الامتحان تلقائياً.']].forEach(([m, msg]) => {
      if (left <= m * 60 && left > m * 60 - 5 && state.alerts.indexOf(m) === -1) {
        state.alerts.push(m);
        toast(msg, 5000);
        scheduleSave();
      }
    });
    if (left <= 0) {
      stopTimer();
      submitExam(true);
    }
  }

  // ------------------------------------------------------------------ خريطة الأسئلة
  function buildNavigator() {
    const wrap = $('nav-groups');
    wrap.innerHTML = '';
    D.PARTS.forEach((p) => {
      const items = QS.filter((q) => q.part === p.id);
      wrap.appendChild(
        h('div', { class: 'nav-group' },
          h('h3', null, h('span', { text: p.title + ' — ' + p.subtitle }), h('span', { text: fmtNum(p.marks) + ' د' })),
          h('div', { class: 'nav-grid' },
            items.map((q) =>
              h('button', {
                type: 'button', class: 'nav-btn', id: 'nav-' + q.no, text: String(q.no),
                'aria-label': 'المفردة ' + q.no,
                onclick: () => { goTo(QS.indexOf(q)); closeNav(); },
              })
            )
          )
        )
      );
    });
  }

  function refreshNavigator() {
    let full = 0, partial = 0;
    QS.forEach((q, i) => {
      const st = G.answerState(q, state.answers[q.no]);
      if (st === 'full') full++;
      if (st === 'partial') partial++;
      const b = $('nav-' + q.no);
      b.className = 'nav-btn' + (st === 'full' ? ' full' : st === 'partial' ? ' partial' : '') +
        (state.flags.indexOf(q.no) !== -1 ? ' flagged' : '') + (i === state.current ? ' current' : '');
      b.setAttribute('aria-current', i === state.current ? 'true' : 'false');
    });
    const answered = full + partial;
    $('tb-answered').textContent = answered;
    $('tb-bar-fill').style.width = (answered / N) * 100 + '%';
    $('tb-bar').setAttribute('aria-valuenow', String(Math.round((answered / N) * 100)));
    $('ns-answered').textContent = full;
    $('ns-partial').textContent = partial;
    $('ns-empty').textContent = N - answered;
    $('ns-flagged').textContent = state.flags.length;
  }

  function openNav() {
    $('navigator').classList.add('open');
    $('nav-scrim').classList.remove('hidden');
  }
  function closeNav() {
    $('navigator').classList.remove('open');
    $('nav-scrim').classList.add('hidden');
  }

  // ------------------------------------------------------------------ عرض المفردة
  function goTo(i) {
    state.current = Math.max(0, Math.min(N - 1, i));
    renderQuestion();
    refreshNavigator();
    scheduleSave();
  }

  function setAnswer(no, val, opts) {
    state.answers[no] = val;
    scheduleSave();
    refreshNavigator();
    if (opts && opts.rerender) renderBody(QS[state.current]);
  }

  function renderQuestion() {
    const q = QS[state.current];
    const p = PART_BY_ID[q.part];
    $('pb-chip').textContent = p.title;
    $('pb-title').textContent = p.subtitle;
    $('pb-marks').textContent = fmtNum(p.marks) + ' درجات';
    $('pb-instruction').textContent = p.instruction;

    $('q-num').textContent = q.no;
    const tags = $('q-tags');
    tags.innerHTML = '';
    tags.append(
      h('span', { class: 'tag', text: D.UNITS[q.unit].label }),
      h('span', { class: 'tag', text: typeLabel(q) }),
      h('span', { class: 'tag tag-ao', text: D.AOS[q.ao].label }),
      h('span', { class: 'tag tag-marks', text: fmtNum(q.marks) + (q.marks === 1 ? ' درجة' : q.marks === 2 ? ' درجتان' : ' درجات') })
    );
    $('q-group').textContent = q.group || '';
    const flagged = state.flags.indexOf(q.no) !== -1;
    $('flag-btn').setAttribute('aria-pressed', flagged ? 'true' : 'false');
    $('flag-text').textContent = flagged ? 'مُعلَّمة للمراجعة' : 'للمراجعة';

    renderBody(q);

    $('prev-btn').disabled = state.current === 0;
    const last = state.current === N - 1;
    $('next-btn').classList.toggle('hidden', last);
    $('finish-btn').classList.toggle('hidden', !last);
    const main = $('exam-main');
    if (main.getBoundingClientRect().top < 0) window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function renderBody(q) {
    const body = $('q-body');
    body.innerHTML = '';
    const ans = state.answers[q.no];
    const R = { mcq: renderMcq, fill: renderFill, order: renderOrder, match: renderMatch, judge: renderJudge, table: renderTable, essay: renderEssay };
    body.appendChild(R[q.type](q, ans));
  }

  // --- 1) اختيار من متعدد
  function renderMcq(q, ans) {
    const order = state.orders.mcq[q.no];
    return h('div', null,
      h('p', { class: 'q-stem', text: q.stem }),
      h('fieldset', { class: 'options', role: 'radiogroup', 'aria-label': 'البدائل' },
        order.map((id, i) => {
          const o = q.options.find((x) => x.id === id);
          const sel = ans === id;
          return h('label', { class: 'option' + (sel ? ' selected' : '') },
            h('input', { type: 'radio', name: 'mcq-' + q.no, value: id, checked: sel, onchange: () => setAnswer(q.no, id, { rerender: true }) }),
            h('span', { class: 'letter', text: G.AR_LETTERS[i] }),
            h('span', { class: 'opt-text', text: o.text })
          );
        })
      )
    );
  }

  // --- 2) إكمال الفراغ (حقول داخل النص)
  function renderFill(q, ans) {
    const cur = Object.assign({}, ans || {});
    const p = h('p', { class: 'fill-text' });
    q.template.split(/(\{\{\w+\}\})/).forEach((chunk) => {
      const m = chunk.match(/^\{\{(\w+)\}\}$/);
      if (!m) return p.appendChild(document.createTextNode(chunk));
      const b = q.blanks.find((x) => x.id === m[1]);
      const input = h('input', {
        type: 'text', class: 'blank' + (cur[b.id] ? ' filled' : ''), value: cur[b.id] || '', dir: 'auto',
        'aria-label': b.label || 'الإجابة', placeholder: b.label || 'اكتب الإجابة',
        oninput: (e) => {
          cur[b.id] = e.target.value;
          e.target.classList.toggle('filled', !!e.target.value.trim());
          setAnswer(q.no, Object.assign({}, cur));
        },
      });
      p.appendChild(input);
    });
    return h('div', null, h('p', { class: 'q-lead', text: q.lead }), p);
  }

  // --- 3) الترتيب
  function renderOrder(q, ans) {
    const cur = Object.assign({}, ans || {});
    const n = q.steps.length;
    const setRank = (sid, r) => {
      const next = Object.assign({}, cur);
      if (next[sid] === r) delete next[sid];
      else {
        const other = Object.keys(next).find((k) => next[k] === r);
        if (other) {
          if (next[sid]) next[other] = next[sid];
          else delete next[other];
        }
        next[sid] = r;
      }
      setAnswer(q.no, next, { rerender: true });
    };
    const used = Object.values(cur);
    const preview = h('ol');
    q.steps
      .filter((s) => cur[s.id])
      .sort((a, b) => cur[a.id] - cur[b.id])
      .forEach((s) => preview.appendChild(h('li', { value: cur[s.id], text: s.text })));
    return h('div', null,
      h('p', { class: 'q-lead', text: q.lead }),
      h('ul', { class: 'order-list' },
        q.steps.map((s) =>
          h('li', { class: 'order-item' + (cur[s.id] ? ' ranked' : '') },
            h('span', { class: 'step-text', text: s.text }),
            h('div', { class: 'rank-group', role: 'group', 'aria-label': 'ترتيب الخطوة' },
              Array.from({ length: n }, (_, k) => k + 1).map((r) =>
                h('button', {
                  type: 'button', class: 'rank-btn' + (cur[s.id] === r ? ' on' : '') + (used.indexOf(r) !== -1 ? ' taken' : ''),
                  'aria-pressed': cur[s.id] === r ? 'true' : 'false', 'aria-label': 'الترتيب ' + r, text: String(r),
                  onclick: () => setRank(s.id, r),
                })
              )
            )
          )
        )
      ),
      h('div', { class: 'order-preview' }, h('h4', { text: 'ترتيبك الحالي' }), preview)
    );
  }

  // --- 4) المزاوجة
  function renderMatch(q, ans) {
    const cur = Object.assign({}, ans || {});
    const order = state.orders.match[q.no];
    const letterOf = (rid) => G.AR_LETTERS[order.indexOf(rid)];
    const used = Object.values(cur);
    const choose = (lid, rid) => {
      const next = Object.assign({}, cur);
      if (next[lid] === rid) delete next[lid];
      else {
        Object.keys(next).forEach((k) => { if (next[k] === rid) delete next[k]; });
        next[lid] = rid;
      }
      setAnswer(q.no, next, { rerender: true });
    };
    return h('div', null,
      h('p', { class: 'q-lead', text: q.lead }),
      h('div', { class: 'match-grid' },
        h('div', { class: 'match-col' },
          h('h4', { text: q.leftTitle }),
          q.left.map((l, i) =>
            h('div', { class: 'match-row' + (cur[l.id] ? ' done' : '') },
              h('div', { class: 'match-row-head' },
                h('strong', { text: (i + 1) + '. ' + l.text }),
                h('div', { class: 'letter-group', role: 'group', 'aria-label': 'اختر من العمود (ب)' },
                  order.map((rid) =>
                    h('button', {
                      type: 'button', class: 'letter-btn' + (cur[l.id] === rid ? ' on' : '') + (used.indexOf(rid) !== -1 ? ' taken' : ''),
                      'aria-pressed': cur[l.id] === rid ? 'true' : 'false', text: letterOf(rid),
                      onclick: () => choose(l.id, rid),
                    })
                  )
                )
              ),
              h('div', { class: 'match-chosen', text: cur[l.id] ? '← ' + q.right.find((r) => r.id === cur[l.id]).text : '' })
            )
          )
        ),
        h('div', { class: 'match-col' },
          h('h4', { text: q.rightTitle }),
          order.map((rid) =>
            h('div', { class: 'match-target' + (used.indexOf(rid) !== -1 ? ' used' : '') },
              h('span', { class: 'letter', text: letterOf(rid) }),
              h('p', { text: q.right.find((r) => r.id === rid).text })
            )
          )
        )
      )
    );
  }

  // --- 5) صواب/خطأ أو نعم/لا مع التعليل
  function renderJudge(q, ans) {
    const cur = Object.assign({ choice: null, reason: '' }, ans || {});
    const labels = q.mode === 'yesno' ? [['نعم', '✓', true], ['لا', '✗', false]] : [['العبارة صحيحة', '✓', true], ['العبارة خاطئة', '✗', false]];
    const counter = h('span', { text: G.wordCount(cur.reason) + ' كلمة' });
    return h('div', null,
      h('p', { class: 'q-lead', text: q.lead }),
      h('p', { class: 'statement', html: q.statementHtml }),
      h('div', { class: 'judge-choices', role: 'radiogroup' },
        labels.map(([txt, mark, v]) =>
          h('button', {
            type: 'button', class: 'judge-btn' + (cur.choice === v ? ' on' : ''), dataset: { v: String(v) },
            role: 'radio', 'aria-checked': cur.choice === v ? 'true' : 'false',
            onclick: () => setAnswer(q.no, Object.assign({}, cur, { choice: cur.choice === v ? null : v }), { rerender: true }),
          }, h('span', { class: 'mark', text: mark }), txt)
        )
      ),
      h('div', { class: 'field-block' },
        h('label', { for: 'reason-' + q.no, text: q.reason.label + ' (' + fmtNum(q.reason.mark) + (q.reason.mark === 1 ? ' درجة' : ' درجات') + ')' }),
        h('textarea', {
          id: 'reason-' + q.no, class: 'textarea', rows: 3, dir: 'auto', placeholder: 'اكتب ' + q.reason.label + ' هنا…',
          oninput: (e) => {
            cur.reason = e.target.value;
            counter.textContent = G.wordCount(cur.reason) + ' كلمة';
            setAnswer(q.no, Object.assign({}, cur));
          },
        }, cur.reason),
        h('div', { class: 'field-hint' }, h('span', { text: 'اكتب إجابة واضحة ومحددة.' }), counter)
      )
    );
  }

  // --- 6) إكمال الجدول
  function renderTable(q, ans) {
    const cur = Object.assign({}, ans || {});
    const mySlots = Object.fromEntries(q.slots.map((s) => [s.slot, s]));
    const tables = q.tables || [q.table];
    const relevant = tables.filter((t) => t.rows.some((r) => r.some((c) => c && c.slot && mySlots[c.slot])));
    return h('div', null,
      h('p', { class: 'q-lead', text: q.lead }),
      relevant.map((t) =>
        h('div', { class: 'data-table-wrap' },
          h('table', { class: 'data-table' },
            h('caption', { text: t.caption }),
            h('thead', null, h('tr', null, t.headers.map((x) => h('th', { scope: 'col', text: x })))),
            h('tbody', null,
              t.rows.map((row) =>
                h('tr', null,
                  row.map((c, ci) => {
                    if (c && c.slot) {
                      const s = mySlots[c.slot];
                      if (s) {
                        return h('td', { class: 'slot-cell' },
                          h('span', { class: 'slot-label', text: 'الخانة (' + s.slot + ')' }),
                          h('textarea', {
                            class: 'textarea', rows: 2, dir: 'auto', 'aria-label': 'الخانة ' + s.slot, placeholder: 'اكتب هنا…',
                            oninput: (e) => { cur[s.id] = e.target.value; setAnswer(q.no, Object.assign({}, cur)); },
                          }, cur[s.id] || '')
                        );
                      }
                      return h('td', null, h('span', { class: 'slot-other', text: '(' + c.slot + ') — تُجاب في المفردة ' + SLOT_OWNER[c.slot] }));
                    }
                    return h('td', { class: ci === 0 ? 'row-head' : null, text: c });
                  })
                )
              )
            )
          )
        )
      )
    );
  }

  // --- 7) طويلة الإجابة
  function renderEssay(q, ans) {
    const cur = Object.assign({}, ans || {});
    return h('div', null,
      h('div', { class: 'scenario' }, h('h4', { text: 'الموقف السيناريوي' }), h('p', { text: q.scenario })),
      h('p', { class: 'q-lead', text: 'المطلوب:' }),
      q.parts.map((p, i) => {
        const counter = h('span', { text: G.wordCount(cur[p.id]) + ' كلمة' });
        return h('div', { class: 'essay-part' },
          h('label', { for: 'essay-' + q.no + '-' + p.id },
            h('span', { text: (i + 1) + '.' }), h('span', { class: 'verb', text: p.verb }), h('span', { text: p.prompt }),
            h('span', { class: 'pm', text: fmtNum(p.mark) + ' ' + (p.mark <= 1 ? 'درجة' : p.mark === 2 ? 'درجتان' : 'درجة') })
          ),
          h('textarea', {
            id: 'essay-' + q.no + '-' + p.id, class: 'textarea', rows: 6, dir: 'auto', placeholder: 'اكتب إجابتك بالتفصيل…',
            oninput: (e) => {
              cur[p.id] = e.target.value;
              counter.textContent = G.wordCount(cur[p.id]) + ' كلمة';
              setAnswer(q.no, Object.assign({}, cur));
            },
          }, cur[p.id] || ''),
          h('div', { class: 'field-hint' }, h('span', { text: 'وضّح إجابتك بأمثلة وتبريرات تقنية.' }), counter)
        );
      })
    );
  }

  // ------------------------------------------------------------------ أدوات المفردة
  function toggleFlag() {
    const no = QS[state.current].no;
    const i = state.flags.indexOf(no);
    if (i === -1) state.flags.push(no);
    else state.flags.splice(i, 1);
    renderQuestion();
    refreshNavigator();
    scheduleSave();
  }
  function clearAnswer() {
    const q = QS[state.current];
    if (G.answerState(q, state.answers[q.no]) === 'empty') return;
    delete state.answers[q.no];
    renderBody(q);
    refreshNavigator();
    scheduleSave();
    toast('تم مسح إجابة المفردة ' + q.no + '.');
  }

  // ------------------------------------------------------------------ التسليم
  function openSubmitModal() {
    let full = 0, partial = 0;
    const pendingNos = [];
    QS.forEach((q) => {
      const st = G.answerState(q, state.answers[q.no]);
      if (st === 'full') full++;
      else {
        if (st === 'partial') partial++;
        pendingNos.push(q.no);
      }
    });
    $('sm-answered').textContent = full;
    $('sm-partial').textContent = partial;
    $('sm-empty').textContent = N - full - partial;
    $('sm-flagged').textContent = state.flags.length;
    const pend = $('sm-pending');
    pend.innerHTML = '';
    const list = Array.from(new Set(pendingNos.concat(state.flags))).sort((a, b) => a - b);
    if (list.length) {
      pend.append(
        h('span', { text: 'مفردات تحتاج انتباهك (غير مكتملة أو مُعلَّمة):' }),
        h('div', { class: 'chips' },
          list.map((no) => h('button', { type: 'button', text: String(no), onclick: () => { closeSubmitModal(); goTo(no - 1); } }))
        )
      );
    }
    $('submit-modal').classList.remove('hidden');
    $('sm-cancel').focus();
  }
  function closeSubmitModal() {
    $('submit-modal').classList.add('hidden');
  }

  function buildPayload(result, submittedAt, auto) {
    const items = result.items.map((it) => ({
      no: it.q.no,
      part: PART_BY_ID[it.q.part].title + ' — ' + PART_BY_ID[it.q.part].subtitle,
      group: it.q.group || '',
      type: typeLabel(it.q),
      unit: D.UNITS[it.q.unit].label,
      ao: D.AOS[it.q.ao].label,
      max: it.max,
      earned: it.earned,
      status: STATUS_LABEL[it.status],
      review: !!it.needsReview,
      answer: it.studentText || '',
      model: it.modelText || '',
      achieved: (it.achieved || []).join(' ؛ '),
      missed: (it.missed || []).join(' ؛ '),
    }));
    return {
      schema: 1,
      token: CFG.sheetsToken,
      testMode: !!state.isTest,
      attemptId: state.attemptId,
      student: state.student,
      localAttemptNo: lsGet(LS.attempts(state.key), 0),
      exam: CFG.examTitle + ' — ' + CFG.gradeLabel + ' — ' + CFG.termLabel,
      startedAt: new Date(state.startedAt).toISOString(),
      submittedAt: new Date(submittedAt).toISOString(),
      durationSec: Math.round((Math.min(submittedAt, state.endTime) - state.startedAt) / 1000),
      autoSubmitted: !!auto,
      focusLost: state.focusLost || 0,
      total: result.total,
      max: result.max,
      pct: result.pct,
      gradeLetter: result.grade.letter,
      gradeLabel: result.grade.label,
      byPart: { Q1: result.byPart.Q1.earned, Q2A: result.byPart.Q2A.earned, Q2B: result.byPart.Q2B.earned },
      byUnit: { pm: result.byUnit.pm.earned, dt: result.byUnit.dt.earned },
      byAo: { K: result.byAo.K.earned, A: result.byAo.A.earned, R: result.byAo.R.earned },
      counts: result.counts,
      userAgent: navigator.userAgent.slice(0, 180),
      items,
    };
  }

  function submitExam(auto) {
    if (!state || state.submitted) return;
    closeSubmitModal();
    closeNav();
    stopTimer();
    clearTimeout(saveTimer);
    const submittedAt = Date.now();
    state.submitted = true;

    const result = G.gradeExam(state.answers, { orders: state.orders });
    const isTest = !!state.isTest;
    if (!isTest) lsSet(LS.attempts(state.key), lsGet(LS.attempts(state.key), 0) + 1);
    const payload = buildPayload(result, submittedAt, auto);
    lastResult = { result, payload, submittedAt, auto, isTest };
    lastPayload = isTest ? null : payload;
    lsDel(LS.session(state.key));
    if (!isTest) Sync.enqueue(payload);

    renderResults(lastResult);
    $('screen-exam').classList.add('hidden');
    $('screen-results').classList.remove('hidden');
    window.scrollTo({ top: 0 });
    toast(auto ? 'انتهى وقت الامتحان وتم تسليم إجاباتك تلقائياً.' : 'تم تسليم الامتحان بنجاح.', 5000);
    if (isTest) setSync('off', 'حساب تجريبي للمعلم — لم تُرسل النتيجة إلى جوجل شيت');
    else pushToSheet(payload);
  }

  async function pushToSheet(payload) {
    setSync('sending', 'جارٍ إرسال النتيجة إلى المعلم…');
    const r = await Sync.send(payload);
    if (r.state === 'ok') {
      setSync('ok', 'تم رصد النتيجة لدى المعلم ✓');
      if (r.attemptNo) $('r-attempt').textContent = r.attemptNo;
    } else if (r.state === 'unconfirmed') {
      setSync('ok', 'أُرسلت النتيجة إلى المعلم');
    } else if (r.state === 'off') {
      setSync('off', 'الربط مع جوجل شيت غير مُفعّل — حُفظت النتيجة على هذا الجهاز');
    } else if (r.state === 'error') {
      setSync('error', 'رُفض الإرسال: ' + (r.error || ''));
    } else {
      setSync('pending', 'لم تُرسل بعد (تحقق من الاتصال) — ستُعاد المحاولة تلقائياً');
      $('sync-retry').classList.remove('hidden');
    }
  }
  function setSync(st, msg) {
    const pill = $('sync-pill');
    pill.dataset.state = st;
    pill.textContent = msg;
    $('sync-retry').classList.toggle('hidden', st !== 'pending');
  }

  // ------------------------------------------------------------------ تقرير النتيجة
  function stemSummary(q) {
    const strip = (s) => String(s).replace(/<[^>]+>/g, '');
    switch (q.type) {
      case 'mcq': return q.stem;
      case 'fill': return q.lead + ' ' + q.template.replace(/\{\{\w+\}\}/g, '……');
      case 'judge': return q.lead + ' ' + strip(q.statementHtml);
      case 'essay': return 'الموقف: ' + q.scenario;
      default: return q.lead;
    }
  }

  function renderResults({ result, payload, submittedAt, auto }) {
    $('r-name').textContent = state.student;
    $('r-score').textContent = fmtNum(result.total);
    $('r-max').textContent = fmtNum(result.max);
    $('r-pct').textContent = fmtNum(result.pct) + '%';
    $('r-grade-letter').textContent = result.grade.letter;
    $('r-grade-label').textContent = result.grade.label;
    $('r-attempt').textContent = state.isTest ? 'تجريبية (غير مرصودة)' : payload.localAttemptNo ? payload.localAttemptNo + ' (على هذا الجهاز)' : '—';
    $('r-submitted').textContent = dateText(submittedAt);
    $('r-duration').textContent = durationText(payload.durationSec);
    $('r-mode').textContent = auto ? 'تلقائي (انتهاء الوقت)' : 'يدوي';
    const ring = $('score-ring');
    ring.style.setProperty('--p', String(result.pct));
    ring.style.setProperty('--ring', result.pct >= 80 ? 'var(--ok)' : result.pct >= 50 ? 'var(--primary)' : 'var(--bad)');

    const c = result.counts;
    const counts = $('r-counts');
    counts.innerHTML = '';
    [['c-ok', 'صحيحة', c.correct], ['c-partial', 'جزئية', c.partial], ['c-wrong', 'خاطئة', c.wrong], ['c-empty', 'غير مُجابة', c.unanswered], ['c-review', 'تحتاج مراجعة المعلم', c.review]].forEach(
      ([cls, label, n]) => counts.appendChild(h('li', { class: cls }, h('b', { text: String(n) }), label))
    );

    const bars = (el, entries) => {
      el.innerHTML = '';
      entries.forEach(([label, v]) => {
        const pct = v.max ? (v.earned / v.max) * 100 : 0;
        el.appendChild(
          h('div', { class: 'bd-row' },
            h('div', { class: 'bd-row-head' }, h('span', { text: label }), h('b', { text: fmtNum(v.earned) + ' / ' + fmtNum(v.max) })),
            h('div', { class: 'bd-bar' }, h('span', { style: 'width:' + pct + '%' }))
          )
        );
      });
    };
    bars($('bd-part'), D.PARTS.map((p) => [p.title + ': ' + p.subtitle, result.byPart[p.id]]));
    bars($('bd-unit'), Object.keys(D.UNITS).map((k) => [D.UNITS[k].label, result.byUnit[k]]));
    bars($('bd-ao'), Object.keys(D.AOS).map((k) => [D.AOS[k].label, result.byAo[k]]));

    renderReview(result, 'all');
    setSync('idle', '—');
  }

  function renderReview(result, filter) {
    const sec = $('review-section');
    const list = $('review-list');
    const filters = $('review-filters');
    const showModel = CFG.showReviewToStudent;
    $('review-note').textContent = result.counts.review
      ? 'تصحيح المفردات المقالية آلي ومبدئي؛ المفردات الموسومة «تحتاج مراجعة» يراجعها المعلم وقد تتغير درجتها.'
      : 'تم تصحيح جميع المفردات آلياً وفق دليل التصحيح المرجعي.';

    const defs = [
      ['all', 'الكل', () => true],
      ['correct', 'صحيحة', (i) => i.status === 'correct'],
      ['partial', 'جزئية', (i) => i.status === 'partial'],
      ['wrong', 'خاطئة', (i) => i.status === 'wrong'],
      ['unanswered', 'غير مُجابة', (i) => i.status === 'unanswered'],
      ['review', 'تحتاج مراجعة', (i) => i.needsReview],
    ];
    filters.innerHTML = '';
    defs.forEach(([id, label, fn]) => {
      const n = result.items.filter(fn).length;
      if (!n && id !== 'all') return;
      filters.appendChild(
        h('button', { type: 'button', class: 'filter-btn' + (filter === id ? ' on' : ''), onclick: () => renderReview(result, id) },
          label, h('span', { text: String(n) }))
      );
    });
    const fn = defs.find((d) => d[0] === filter)[2];
    list.innerHTML = '';
    const shown = result.items.filter(fn);
    if (!shown.length) list.appendChild(h('p', { class: 'empty-state', text: 'لا توجد مفردات في هذا التصنيف.' }));
    shown.forEach((it) => {
      const q = it.q;
      list.appendChild(
        h('article', { class: 'rv-item', dataset: { status: it.status } },
          h('header', { class: 'rv-head' },
            h('span', { class: 'rv-no', text: 'المفردة ' + q.no }),
            h('span', { class: 'rv-type', text: typeLabel(q) + ' · ' + D.UNITS[q.unit].label + ' · ' + D.AOS[q.ao].label }),
            h('span', { class: 'st-chip st-' + it.status, text: STATUS_LABEL[it.status] }),
            it.needsReview ? h('span', { class: 'st-chip st-review', text: 'تحتاج مراجعة' }) : null,
            h('span', { class: 'rv-score', text: fmtNum(it.earned) + ' / ' + fmtNum(it.max) })
          ),
          h('div', { class: 'rv-body' },
            h('p', { class: 'rv-q', text: stemSummary(q) }),
            h('div', { class: 'rv-cols' },
              h('div', { class: 'rv-box' }, h('h5', { text: 'إجابتك' }), h('p', { text: it.studentText || '— لم تُجب —' })),
              showModel ? h('div', { class: 'rv-box model' }, h('h5', { text: 'الإجابة النموذجية' }), h('p', { text: it.modelText })) : null
            ),
            showModel && (it.achieved.length || it.missed.length)
              ? h('div', { class: 'rv-lists' },
                  it.achieved.length ? h('div', { class: 'got' }, h('h6', { text: 'ما أنجزته' }), h('ul', null, it.achieved.map((x) => h('li', { text: x })))) : h('div'),
                  it.missed.length ? h('div', { class: 'miss' }, h('h6', { text: 'ما فاتك' }), h('ul', null, it.missed.map((x) => h('li', { text: x })))) : h('div')
                )
              : null
          )
        )
      );
    });
    sec.classList.remove('hidden');
  }

  function exitToLogin() {
    state = null;
    selectedStudent = null;
    lastResult = null;
    $('screen-results').classList.add('hidden');
    $('screen-exam').classList.add('hidden');
    $('screen-login').classList.remove('hidden');
    $('student-input').value = '';
    $('agree-check').checked = false;
    $('tester-pin').value = '';
    $('pin-wrap').classList.add('hidden');
    hideLoginError();
    updateResumeNotice();
    window.scrollTo({ top: 0 });
  }

  // ------------------------------------------------------------------ ربط الأحداث
  function bindExam() {
    $('prev-btn').addEventListener('click', () => goTo(state.current - 1));
    $('next-btn').addEventListener('click', () => goTo(state.current + 1));
    $('finish-btn').addEventListener('click', openSubmitModal);
    $('tb-submit').addEventListener('click', openSubmitModal);
    $('clear-btn').addEventListener('click', clearAnswer);
    $('flag-btn').addEventListener('click', toggleFlag);
    $('nav-open').addEventListener('click', openNav);
    $('nav-close').addEventListener('click', closeNav);
    $('nav-scrim').addEventListener('click', closeNav);
    $('sm-cancel').addEventListener('click', closeSubmitModal);
    $('sm-confirm').addEventListener('click', () => submitExam(false));
    $('submit-modal').addEventListener('click', (e) => { if (e.target.id === 'submit-modal') closeSubmitModal(); });
    $('print-btn').addEventListener('click', () => window.print());
    $('exit-btn').addEventListener('click', exitToLogin);
    $('sync-retry').addEventListener('click', () => lastPayload && pushToSheet(lastPayload));

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { closeSubmitModal(); closeNav(); }
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && state && !state.submitted && !$('screen-exam').classList.contains('hidden')) {
        state.focusLost = (state.focusLost || 0) + 1;
        saveNow();
      }
    });
    window.addEventListener('beforeunload', (e) => {
      if (state && !state.submitted) {
        saveNow();
        e.preventDefault();
        e.returnValue = '';
      }
    });
    window.addEventListener('online', () => Sync.flush());
  }

  // ------------------------------------------------------------------ تشغيل
  function init() {
    initTheme();
    fillConfigText();
    buildSpecTable();
    bindLogin();
    bindExam();
    Sync.flush();
  }

  // واجهة صغيرة للاختبار والتشخيص
  window.ExamApp = {
    get state() { return state; },
    get lastResult() { return lastResult; },
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
