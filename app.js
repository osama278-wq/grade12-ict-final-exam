/**
 * ============================================================================
 * إعداد الربط التلقائي مع Google Sheets (اختياري متقدم)
 * ============================================================================
 * لإرسال درجات الطلبة تلقائياً إلى ورقة (result) في Google Sheets عند التسليم:
 * 1. افتح ملف جوجل شييت وتأكد من وجود ورقة باسم: result
 * 2. من قائمة Extensions -> Apps Script ألصق الكود التالي ثم انشره كـ Web App (Anyone):
 *    function doPost(e) {
 *      var data = JSON.parse(e.postData.contents);
 *      var ss = SpreadsheetApp.getActiveSpreadsheet();
 *      var sheet = ss.getSheetByName(data.sheetName || 'result') || ss.getActiveSheet();
 *      sheet.appendRow([data.studentName, data.score, data.submittedAt, data.percentage + '%', data.grade]);
 *      return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
 *    }
 * 3. الصق رابط Web App داخل المتغير GOOGLE_SHEET_WEBHOOK_URL أدناه.
 * عند تركه فارغاً ('') يعمل التطبيق محلياً بالكامل دون أي طلبات شبكية.
 */
const GOOGLE_SHEET_WEBHOOK_URL = '';

/**
 * ============================================================================
 * منطق الامتحان ومحرك التصحيح الذكي وشاشة النتيجة النهائية (app.js)
 * الامتحان الإلكتروني التجريبي لمادة تقنية المعلومات - الصف الثاني عشر
 * ============================================================================
 */

(function () {
  'use strict';

  const STORAGE_PREFIX = 'grade12_ict_exam_session_v4_';
  const THEME_STORAGE_KEY = 'grade12_ict_exam_theme_v1';
  const OPTION_LETTERS = ['أ', 'ب', 'ج', 'د', 'هـ', 'و'];

  // ==================== حالة التطبيق ====================
  const state = {
    studentName: null,
    normalizedStudentKey: null,
    currentIndex: 0,
    // MCQ: string (optionId)
    // Matching: { [pairId]: targetId }
    // Short Answer: { [fieldId]: string }
    // Scenario: { [subQuestionId]: string }
    answers: {},
    flagged: {},
    optionOrders: {},
    targetOrders: {},
    selectedMatchPairId: null,
    startedAt: null,
    endTime: null,
    submitted: false,
    autoSubmitted: false,
    submittedAt: null,
    timerInterval: null,
    warned15Min: false,
    warned5Min: false,
    reviewFilter: 'all',
    lastGradingResult: null,
  };

  // ==================== عناصر الواجهة (DOM) ====================
  const dom = {
    // الشاشات
    loginScreen: document.getElementById('login-screen'),
    examScreen: document.getElementById('exam-screen'),
    resultsScreen: document.getElementById('results-screen'),

    // شاشة الدخول
    metaDuration: document.getElementById('meta-duration'),
    metaQuestionsCount: document.getElementById('meta-questions-count'),
    metaTotalMarks: document.getElementById('meta-total-marks'),
    loginForm: document.getElementById('login-form'),
    studentInput: document.getElementById('student-name-input'),
    toggleDropdownBtn: document.getElementById('toggle-dropdown-btn'),
    dropdownList: document.getElementById('student-dropdown-list'),
    loginError: document.getElementById('login-error'),
    loginErrorText: document.getElementById('login-error-text'),
    resumeNotice: document.getElementById('resume-notice'),
    resumeNoticeText: document.getElementById('resume-notice-text'),
    themeToggleLogin: document.getElementById('theme-toggle-login'),

    // الشريط العلوي الثابت
    headerStudentAvatar: document.getElementById('header-student-avatar'),
    headerStudentName: document.getElementById('header-student-name'),
    progressCounter: document.getElementById('progress-counter'),
    progressPercent: document.getElementById('progress-percent'),
    progressBarRole: document.getElementById('progress-bar-role'),
    progressFill: document.getElementById('progress-fill'),
    timerBox: document.getElementById('timer-box'),
    timerDisplay: document.getElementById('timer-display'),
    themeToggleExam: document.getElementById('theme-toggle-exam'),
    mobileMapToggle: document.getElementById('mobile-map-toggle'),
    topbarSubmitBtn: document.getElementById('topbar-submit-btn'),

    // بطاقة السؤال
    questionSectionBanner: document.getElementById('question-section-banner'),
    questionSectionTitle: document.getElementById('question-section-title'),
    questionSectionDesc: document.getElementById('question-section-desc'),
    questionNumberBadge: document.getElementById('question-number-badge'),
    questionUnitBadge: document.getElementById('question-unit-badge'),
    questionObjectiveBadge: document.getElementById('question-objective-badge'),
    questionMarksBadge: document.getElementById('question-marks-badge'),
    flagBtn: document.getElementById('flag-question-btn'),
    flagBtnText: document.getElementById('flag-btn-text'),
    questionText: document.getElementById('question-text'),
    questionCodeWrapper: document.getElementById('question-code-wrapper'),
    questionCodeLang: document.getElementById('question-code-lang'),
    questionCode: document.getElementById('question-code'),
    mcqFieldset: document.getElementById('mcq-fieldset'),
    optionsContainer: document.getElementById('options-container'),
    matchingContainer: document.getElementById('matching-container'),
    shortAnswerContainer: document.getElementById('short-answer-container'),
    scenarioContainer: document.getElementById('scenario-container'),
    longAnswerContainer: document.getElementById('long-answer-container'),
    prevBtn: document.getElementById('prev-btn'),
    clearAnswerBtn: document.getElementById('clear-answer-btn'),
    nextBtn: document.getElementById('next-btn'),
    finishExamBtn: document.getElementById('finish-exam-btn'),

    // الشريط الجانبي (خريطة الأسئلة)
    navigatorSidebar: document.getElementById('navigator-sidebar'),
    closeSidebarBtn: document.getElementById('close-sidebar-btn'),
    sidebarBackdrop: document.getElementById('sidebar-backdrop'),
    statAnsweredCount: document.getElementById('stat-answered-count'),
    statRemainingCount: document.getElementById('stat-remaining-count'),
    statFlaggedCount: document.getElementById('stat-flagged-count'),
    questionGrid: document.getElementById('question-grid'),
    sidebarSubmitBtn: document.getElementById('sidebar-submit-btn'),

    // شاشة النتائج
    submissionReasonBadge: document.getElementById('submission-reason-badge'),
    resultStudentName: document.getElementById('result-student-name'),
    scoreCircle: document.getElementById('score-circle'),
    resultPercentage: document.getElementById('result-percentage'),
    resultGradeLabel: document.getElementById('result-grade-label'),
    resultScoreFraction: document.getElementById('result-score-fraction'),
    resultCorrectCount: document.getElementById('result-correct-count'),
    resultWrongCount: document.getElementById('result-wrong-count'),
    resultUnansweredCount: document.getElementById('result-unanswered-count'),
    resultTimeSpent: document.getElementById('result-time-spent'),
    resultTimestamp: document.getElementById('result-timestamp'),
    webhookStatusBanner: document.getElementById('webhook-status-banner'),
    webhookStatusIcon: document.getElementById('webhook-status-icon'),
    webhookStatusText: document.getElementById('webhook-status-text'),
    objectiveBreakdownList: document.getElementById('objective-breakdown-list'),
    mainUnitBreakdownList: document.getElementById('main-unit-breakdown-list'),
    unitBreakdownList: document.getElementById('unit-breakdown-list'),
    copyTsvBtn: document.getElementById('copy-tsv-btn'),
    downloadCertificateBtn: document.getElementById('download-certificate-btn'),
    tsvCellName: document.getElementById('tsv-cell-name'),
    tsvCellScore: document.getElementById('tsv-cell-score'),
    tsvCellDate: document.getElementById('tsv-cell-date'),
    printResultBtn: document.getElementById('print-result-btn'),
    retakeExamBtn: document.getElementById('retake-exam-btn'),
    logoutBtn: document.getElementById('logout-btn'),
    reviewList: document.getElementById('review-list'),
    filterChips: document.querySelectorAll('.filter-chip'),

    // نافذة التأكيد والإشعارات
    submitModal: document.getElementById('submit-modal'),
    modalSummary: document.getElementById('modal-summary'),
    modalWarning: document.getElementById('modal-warning'),
    modalWarningText: document.getElementById('modal-warning-text'),
    cancelSubmitBtn: document.getElementById('cancel-submit-btn'),
    confirmSubmitBtn: document.getElementById('confirm-submit-btn'),
    toastContainer: document.getElementById('toast-container'),
  };

  // ==================== أدوات التطبيع والتحقق ====================

  /**
   * تطبيع الاسم العربي للتحقق في بوابة الدخول:
   * تجاهل المسافات الزائدة وتوحيد همزات الألف (أ / إ / آ / ٱ -> ا)
   */
  function normalizeArabicName(rawName) {
    return String(rawName || '')
      .replace(/[\u200B-\u200F\uFEFF]/g, '')
      .trim()
      .replace(/\s+/g, ' ')
      .replace(/[أإآٱ]/g, 'ا');
  }

  /**
   * تطبيع الإجابات النصية (عربي + إنجليزي) لمحرك التصحيح الذكي:
   * - تجاهل حالة الأحرف الإنجليزية (Case-insensitive)
   * - تجاهل المسافات الزائدة والتشكيل والتطويل
   * - توحيد همزات الألف والألف المقصورة والتاء المربوطة وعلامات التنصيص الذكية
   */
  function normalizeAnswerText(rawText) {
    return String(rawText || '')
      .replace(/[\u200B-\u200F\uFEFF]/g, '')
      .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
      .replace(/[“”«»]/g, '"')
      .replace(/[‘’]/g, "'")
      .toLowerCase()
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ة/g, 'ه')
      .trim()
      .replace(/\s+/g, ' ');
  }

  /**
   * تطبيع الأكواد البرمجية (JavaScript) لمحرك التصحيح الذكي:
   * - تجاهل حالة الأحرف والمسافات الزائدة وعلامات التنصيص الذكية
   */
  function normalizeCodeInput(rawCode) {
    return String(rawCode || '')
      .replace(/[\u200B-\u200F\uFEFF]/g, '')
      .replace(/[“”«»]/g, '"')
      .replace(/[‘’]/g, "'")
      .trim()
      .replace(/\s+/g, ' ')
      .toLowerCase();
  }

  function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /**
   * مطابقة كلمة مفتاحية أو مرادف داخل نص مُطبَّع بدقة:
   * - تحمي الكلمات الإنجليزية القصيرة (مثل to / cc / bcc) من المطابقة الجزئية الخاطئة
   */
  function containsNormalizedTerm(normalizedText, rawTerm) {
    const term = normalizeAnswerText(rawTerm);
    if (!term || !normalizedText) return false;
    if (normalizedText === term) return true;

    const isAscii = /^[a-z0-9\s]+$/.test(term);
    if (isAscii) {
      const rx = new RegExp(`(?:^|[^a-z0-9])${escapeRegex(term)}(?:$|[^a-z0-9])`, 'i');
      return rx.test(normalizedText);
    }

    // للنصوص العربية: الكلمات القصيرة جداً (حرفين مثل "من" أو "الي") تُفحص ككلمة مستقلة
    if (term.length <= 3 && !term.includes(' ')) {
      const tokens = normalizedText.split(/[\s،,.;:()\-_/]+/).filter(Boolean);
      return tokens.includes(term);
    }

    return normalizedText.includes(term);
  }

  const allowedStudentsMap = new Map();
  ALLOWED_STUDENTS.forEach((officialName) => {
    allowedStudentsMap.set(normalizeArabicName(officialName), officialName);
  });

  function findAuthorizedStudent(inputName) {
    const normalized = normalizeArabicName(inputName);
    if (!normalized) return null;
    return allowedStudentsMap.get(normalized) || null;
  }

  function shuffleArray(items) {
    const copy = items.slice();
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  function buildSessionOrders() {
    const optionOrders = {};
    const targetOrders = {};

    EXAM_QUESTIONS.forEach((q) => {
      if (q.type === 'mcq' && Array.isArray(q.options)) {
        const ids = q.options.map((opt) => opt.id);
        optionOrders[q.id] = EXAM_CONFIG.randomizeOptions ? shuffleArray(ids) : ids;
      } else if (q.type === 'matching' && Array.isArray(q.targets)) {
        const targetIds = q.targets.map((t) => t.id);
        targetOrders[q.id] = shuffleArray(targetIds);
      }
    });

    return { optionOrders, targetOrders };
  }

  function getOrderedOptions(question) {
    const order = state.optionOrders[question.id];
    if (!Array.isArray(order) || order.length !== question.options.length) {
      return question.options;
    }
    const optMap = new Map(question.options.map((o) => [o.id, o]));
    return order.map((id) => optMap.get(id)).filter(Boolean);
  }

  function getOrderedTargets(question) {
    const order = state.targetOrders[question.id];
    if (!Array.isArray(order) || order.length !== question.targets.length) {
      return question.targets;
    }
    const targetMap = new Map(question.targets.map((t) => [t.id, t]));
    return order.map((id) => targetMap.get(id)).filter(Boolean);
  }

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatRichText(text) {
    let html = escapeHtml(text);
    html = html.replace(/`([^`]+)`/g, '<code class="inline-code" dir="ltr">$1</code>');
    html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    return html;
  }

  function formatSecondsToClock(totalSeconds) {
    const clamped = Math.max(0, Math.floor(totalSeconds));
    const hours = Math.floor(clamped / 3600);
    const minutes = Math.floor((clamped % 3600) / 60);
    const seconds = clamped % 60;
    return [hours, minutes, seconds].map((n) => String(n).padStart(2, '0')).join(':');
  }

  /**
   * تنسيق تاريخ ووقت التسليم بصيغة قياسية (YYYY-MM-DD HH:MM:SS)
   * متوافقة تماماً مع خلايا التاريخ والوقت في Google Sheets و Excel
   */
  function formatIsoLocalDateTime(timestampMs) {
    const d = new Date(timestampMs || Date.now());
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
      d.getHours()
    )}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  /**
   * إنشاء سطر TSV (Tab-Separated Values) للرصد المباشر في ورقة result:
   * [اسم الطالب] <TAB> [الدرجة من 40] <TAB> [تاريخ ووقت التسليم]
   */
  function buildTsvRecordRow(studentName, earnedMarks, submittedAtMs) {
    const cleanName = String(studentName || '').replace(/[\t\r\n]+/g, ' ').trim();
    const formattedDate = formatIsoLocalDateTime(submittedAtMs);
    return `${cleanName}\t${earnedMarks}\t${formattedDate}`;
  }

  function formatMarksArabic(marks) {
    if (marks === 1) return 'درجة واحدة';
    if (marks === 2) return 'درجتان';
    if (marks >= 3 && marks <= 10) return `${marks} درجات`;
    return `${marks} درجة`;
  }

  function getSectionById(sectionId) {
    if (typeof EXAM_SECTIONS === 'undefined') return null;
    return EXAM_SECTIONS.find((s) => s.id === sectionId) || null;
  }

  function getTotalMarks() {
    return EXAM_QUESTIONS.reduce((sum, q) => sum + (q.marks || 1), 0);
  }

  function getObjectAnswer(questionId) {
    const val = state.answers[questionId];
    return val && typeof val === 'object' ? val : {};
  }

  function getFilledSubCount(question) {
    const ansObj = getObjectAnswer(question.id);
    if (question.type === 'matching') {
      return question.pairs.reduce((cnt, pair) => (ansObj[pair.id] ? cnt + 1 : cnt), 0);
    }
    if (question.type === 'short_answer') {
      return question.fields.reduce(
        (cnt, f) => (String(ansObj[f.id] || '').trim().length > 0 ? cnt + 1 : cnt),
        0
      );
    }
    if (question.type === 'scenario') {
      return question.subQuestions.reduce(
        (cnt, sq) => (String(ansObj[sq.id] || '').trim().length > 0 ? cnt + 1 : cnt),
        0
      );
    }
    return 0;
  }

  function getExpectedSubCount(question) {
    if (question.type === 'matching') return question.pairs.length;
    if (question.type === 'short_answer') return question.fields.length;
    if (question.type === 'scenario') return question.subQuestions.length;
    return 1;
  }

  function isQuestionAnswered(question) {
    if (question.type === 'mcq' || question.type === 'long_answer') {
      return (
        typeof state.answers[question.id] === 'string' &&
        state.answers[question.id].trim().length > 0
      );
    }
    return getFilledSubCount(question) === getExpectedSubCount(question);
  }

  function isQuestionPartiallyAnswered(question) {
    if (question.type === 'mcq' || question.type === 'long_answer') return false;
    const filled = getFilledSubCount(question);
    const expected = getExpectedSubCount(question);
    return filled > 0 && filled < expected;
  }

  function hasAnyAnswer(question) {
    if (question.type === 'mcq' || question.type === 'long_answer') {
      return isQuestionAnswered(question);
    }
    return getFilledSubCount(question) > 0;
  }

  function getAnsweredCount() {
    return EXAM_QUESTIONS.reduce((count, q) => (isQuestionAnswered(q) ? count + 1 : count), 0);
  }

  function getFlaggedCount() {
    return EXAM_QUESTIONS.reduce((count, q) => (state.flagged[q.id] ? count + 1 : count), 0);
  }

  function showToast(message) {
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = message;
    dom.toastContainer.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(8px)';
      toast.style.transition = 'opacity 0.25s ease, transform 0.25s ease';
      setTimeout(() => toast.remove(), 260);
    }, 3600);
  }

  // ==================== حفظ واسترجاع الجلسة والمظهر ====================

  function getSessionKey(normalizedName) {
    return STORAGE_PREFIX + normalizedName;
  }

  function saveSession() {
    if (!state.normalizedStudentKey) return;
    const payload = {
      studentName: state.studentName,
      currentIndex: state.currentIndex,
      answers: state.answers,
      flagged: state.flagged,
      optionOrders: state.optionOrders,
      targetOrders: state.targetOrders,
      startedAt: state.startedAt,
      endTime: state.endTime,
      submitted: state.submitted,
      autoSubmitted: state.autoSubmitted,
      submittedAt: state.submittedAt,
    };
    try {
      localStorage.setItem(getSessionKey(state.normalizedStudentKey), JSON.stringify(payload));
    } catch (err) {
      // تجاهل أخطاء التخزين المحلي
    }
  }

  function loadSession(normalizedName) {
    try {
      const raw = localStorage.getItem(getSessionKey(normalizedName));
      return raw ? JSON.parse(raw) : null;
    } catch (err) {
      return null;
    }
  }

  function clearSession(normalizedName) {
    if (!normalizedName) return;
    try {
      localStorage.removeItem(getSessionKey(normalizedName));
    } catch (err) {
      // تجاهل
    }
  }

  function applyTheme(theme) {
    const isDark = theme === 'dark';
    document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');

    document.querySelectorAll('.theme-icon').forEach((el) => {
      el.textContent = isDark ? '☀️' : '🌙';
    });

    const loginLabel = dom.themeToggleLogin?.querySelector('.theme-label');
    if (loginLabel) {
      loginLabel.textContent = isDark ? 'الوضع الفاتح الهادئ' : 'الوضع الداكن المريح';
    }

    try {
      localStorage.setItem(THEME_STORAGE_KEY, isDark ? 'dark' : 'light');
    } catch (err) {
      // تجاهل
    }
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme');
    applyTheme(current === 'dark' ? 'light' : 'dark');
  }

  // ==================== بوابة الدخول الإجبارية (Login Gate) ====================

  let dropdownOpen = false;
  let activeOptionIdx = -1;

  function showLoginError(message) {
    dom.loginErrorText.textContent = message;
    dom.loginError.classList.remove('hidden');
    dom.studentInput.classList.add('input-invalid');
  }

  function hideLoginError() {
    dom.loginError.classList.add('hidden');
    dom.studentInput.classList.remove('input-invalid');
  }

  function updateResumeHint(inputVal) {
    const matched = findAuthorizedStudent(inputVal);
    if (!matched) {
      dom.resumeNotice.classList.add('hidden');
      return;
    }
    const existing = loadSession(normalizeArabicName(matched));
    if (existing && !existing.submitted && existing.endTime > Date.now()) {
      const remainingMin = Math.max(1, Math.ceil((existing.endTime - Date.now()) / 60000));
      dom.resumeNoticeText.textContent = `توجد جلسة امتحان جارية باسم (${matched}) ويتبقى لها نحو ${remainingMin} دقيقة — سيتم استئنافها تلقائياً.`;
      dom.resumeNotice.classList.remove('hidden');
    } else {
      dom.resumeNotice.classList.add('hidden');
    }
  }

  function renderDropdownOptions(filterText = '') {
    const normalizedFilter = normalizeArabicName(filterText);
    const filtered = ALLOWED_STUDENTS.filter((name) => {
      if (!normalizedFilter) return true;
      return normalizeArabicName(name).includes(normalizedFilter);
    });

    dom.dropdownList.innerHTML = '';
    activeOptionIdx = -1;

    if (filtered.length === 0) {
      const emptyLi = document.createElement('li');
      emptyLi.className = 'combobox-empty';
      emptyLi.textContent = 'لا يوجد اسم مطابق في كشف الممتحنين';
      dom.dropdownList.appendChild(emptyLi);
      return;
    }

    filtered.forEach((studentName, idx) => {
      const li = document.createElement('li');
      li.className = 'combobox-option';
      li.setAttribute('role', 'option');
      li.dataset.value = studentName;
      li.dataset.index = String(idx);
      li.textContent = studentName;

      li.addEventListener('mousedown', (e) => {
        e.preventDefault();
        dom.studentInput.value = studentName;
        hideLoginError();
        updateResumeHint(studentName);
        closeDropdown();
        dom.studentInput.focus();
      });

      dom.dropdownList.appendChild(li);
    });
  }

  function openDropdown() {
    renderDropdownOptions(dom.studentInput.value);
    dom.dropdownList.classList.remove('hidden');
    dom.toggleDropdownBtn.classList.add('open');
    dom.studentInput.setAttribute('aria-expanded', 'true');
    dropdownOpen = true;
  }

  function closeDropdown() {
    dom.dropdownList.classList.add('hidden');
    dom.toggleDropdownBtn.classList.remove('open');
    dom.studentInput.setAttribute('aria-expanded', 'false');
    dropdownOpen = false;
    activeOptionIdx = -1;
  }

  function handleLoginSubmit(event) {
    event.preventDefault();
    const rawValue = dom.studentInput.value;

    if (!normalizeArabicName(rawValue)) {
      showLoginError('يرجى إدخال اسم الطالب الكامل للتحقق منه قبل بدء الامتحان.');
      dom.studentInput.focus();
      return;
    }

    const authorizedName = findAuthorizedStudent(rawValue);
    if (!authorizedName) {
      showLoginError(
        'عذراً، الاسم المدخل غير مدرج في كشف الممتحنين المعتمد. يرجى التأكد من كتابة اسمك الصحيح كما هو مسجل في الكشف.'
      );
      dom.studentInput.focus();
      return;
    }

    hideLoginError();
    closeDropdown();
    startExamForStudent(authorizedName);
  }

  // ==================== تشغيل وإدارة الامتحان ====================

  function startExamForStudent(officialName, forceFresh = false) {
    const normalizedKey = normalizeArabicName(officialName);
    const saved = !forceFresh ? loadSession(normalizedKey) : null;
    const now = Date.now();
    const durationMs = EXAM_CONFIG.durationMinutes * 60 * 1000;

    state.studentName = officialName;
    state.normalizedStudentKey = normalizedKey;
    state.selectedMatchPairId = null;
    state.warned15Min = false;
    state.warned5Min = false;

    if (saved && !saved.submitted && saved.endTime > now) {
      state.currentIndex = Math.min(saved.currentIndex || 0, EXAM_QUESTIONS.length - 1);
      state.answers = saved.answers || {};
      state.flagged = saved.flagged || {};
      const freshOrders = buildSessionOrders();
      state.optionOrders =
        saved.optionOrders && Object.keys(saved.optionOrders).length > 0
          ? saved.optionOrders
          : freshOrders.optionOrders;
      state.targetOrders =
        saved.targetOrders && Object.keys(saved.targetOrders).length > 0
          ? saved.targetOrders
          : freshOrders.targetOrders;
      state.startedAt = saved.startedAt || now;
      state.endTime = saved.endTime;
      state.submitted = false;
      state.autoSubmitted = false;
      state.submittedAt = null;
      showToast('تم استئناف جلستك المحفوظة بنجاح.');
    } else {
      const freshOrders = buildSessionOrders();
      state.currentIndex = 0;
      state.answers = {};
      state.flagged = {};
      state.optionOrders = freshOrders.optionOrders;
      state.targetOrders = freshOrders.targetOrders;
      state.startedAt = now;
      state.endTime = now + durationMs;
      state.submitted = false;
      state.autoSubmitted = false;
      state.submittedAt = null;
      saveSession();
    }

    dom.headerStudentName.textContent = state.studentName;
    dom.headerStudentAvatar.textContent = state.studentName.trim().charAt(0) || 'ط';

    dom.loginScreen.classList.add('hidden');
    dom.resultsScreen.classList.add('hidden');
    dom.examScreen.classList.remove('hidden');

    renderQuestionGrid();
    renderCurrentQuestion();
    updateProgressUI();
    startCountdownTimer();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function startCountdownTimer() {
    stopCountdownTimer();
    tickTimer();
    state.timerInterval = setInterval(tickTimer, 500);
  }

  function stopCountdownTimer() {
    if (state.timerInterval) {
      clearInterval(state.timerInterval);
      state.timerInterval = null;
    }
  }

  function tickTimer() {
    if (state.submitted) {
      stopCountdownTimer();
      return;
    }

    const remainingMs = state.endTime - Date.now();
    const remainingSec = Math.ceil(remainingMs / 1000);

    if (remainingSec <= 0) {
      dom.timerDisplay.textContent = '00:00:00';
      dom.timerBox.classList.remove('timer-warning');
      dom.timerBox.classList.add('timer-critical');
      stopCountdownTimer();
      submitExam({ autoSubmitted: true });
      return;
    }

    dom.timerDisplay.textContent = formatSecondsToClock(remainingSec);

    if (remainingSec <= 300) {
      dom.timerBox.classList.remove('timer-warning');
      dom.timerBox.classList.add('timer-critical');
      if (!state.warned5Min) {
        state.warned5Min = true;
        showToast('تنبيه عاجل: تبقى 5 دقائق فقط على انتهاء وقت الامتحان!');
      }
    } else if (remainingSec <= 900) {
      dom.timerBox.classList.add('timer-warning');
      dom.timerBox.classList.remove('timer-critical');
      if (!state.warned15Min) {
        state.warned15Min = true;
        showToast('تنبيه: تبقى 15 دقيقة على انتهاء وقت الامتحان.');
      }
    } else {
      dom.timerBox.classList.remove('timer-warning', 'timer-critical');
    }
  }

  // ==================== عرض الأسئلة وشريط التقدم وخريطة التنقل ====================

  function updateProgressUI() {
    const total = EXAM_QUESTIONS.length;
    const answered = getAnsweredCount();
    const flagged = getFlaggedCount();
    const remaining = total - answered;
    const percent = total > 0 ? Math.round((answered / total) * 100) : 0;

    dom.progressCounter.textContent = `${answered} من ${total} سؤال`;
    dom.progressPercent.textContent = `(${percent}%)`;
    dom.progressFill.style.width = `${percent}%`;
    dom.progressBarRole.setAttribute('aria-valuenow', String(percent));

    dom.statAnsweredCount.textContent = String(answered);
    dom.statRemainingCount.textContent = String(remaining);
    dom.statFlaggedCount.textContent = String(flagged);
  }

  function renderQuestionGrid() {
    dom.questionGrid.innerHTML = '';

    const sections =
      typeof EXAM_SECTIONS !== 'undefined' && EXAM_SECTIONS.length > 0
        ? EXAM_SECTIONS
        : [{ id: 'default', title: 'الأسئلة', totalMarks: getTotalMarks() }];

    sections.forEach((sec) => {
      const sectionQuestions = EXAM_QUESTIONS.map((q, index) => ({ q, index })).filter(
        ({ q }) => (q.sectionId || 'default') === sec.id
      );

      if (sectionQuestions.length === 0) return;

      const group = document.createElement('div');
      group.className = 'nav-section-group';

      const labelRow = document.createElement('div');
      labelRow.className = 'nav-section-label';
      labelRow.innerHTML = `
        <span>${escapeHtml(sec.title)}</span>
        <span class="nav-section-marks">${formatMarksArabic(sec.totalMarks)}</span>
      `;
      group.appendChild(labelRow);

      const grid = document.createElement('div');
      grid.className = 'question-grid';

      sectionQuestions.forEach(({ q, index }) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'q-nav-btn';
        btn.textContent = String(index + 1);
        btn.setAttribute('aria-label', `الانتقال إلى السؤال رقم ${index + 1}`);

        if (index === state.currentIndex) btn.classList.add('current');
        if (isQuestionAnswered(q)) {
          btn.classList.add('answered');
        } else if (isQuestionPartiallyAnswered(q)) {
          btn.classList.add('partial');
        }
        if (state.flagged[q.id]) btn.classList.add('flagged');

        btn.addEventListener('click', () => {
          goToQuestion(index);
          closeMobileSidebar();
        });

        grid.appendChild(btn);
      });

      group.appendChild(grid);
      dom.questionGrid.appendChild(group);
    });
  }

  function hideAllQuestionPanels() {
    dom.mcqFieldset.classList.add('hidden');
    dom.matchingContainer.classList.add('hidden');
    dom.shortAnswerContainer.classList.add('hidden');
    dom.scenarioContainer.classList.add('hidden');
    dom.longAnswerContainer.classList.add('hidden');
  }

  function renderCurrentQuestion() {
    const q = EXAM_QUESTIONS[state.currentIndex];
    const total = EXAM_QUESTIONS.length;
    const isFlagged = Boolean(state.flagged[q.id]);

    // شريط القسم
    const sec = getSectionById(q.sectionId);
    if (sec) {
      dom.questionSectionBanner.classList.remove('hidden');
      dom.questionSectionTitle.textContent = `${sec.title} (${formatMarksArabic(sec.totalMarks)})`;
      dom.questionSectionDesc.textContent = sec.description || '';
    } else {
      dom.questionSectionBanner.classList.add('hidden');
    }

    // الشارات العلوية
    dom.questionNumberBadge.textContent = `السؤال ${state.currentIndex + 1} من ${total}`;
    dom.questionUnitBadge.textContent = q.unit;
    if (q.objective) {
      dom.questionObjectiveBadge.textContent = q.objective;
      dom.questionObjectiveBadge.classList.remove('hidden');
    } else {
      dom.questionObjectiveBadge.classList.add('hidden');
    }
    dom.questionMarksBadge.textContent = formatMarksArabic(q.marks || 1);

    // زر "مراجعة لاحقاً" (Flag)
    dom.flagBtn.classList.toggle('flagged', isFlagged);
    dom.flagBtn.setAttribute('aria-pressed', String(isFlagged));
    dom.flagBtnText.textContent = isFlagged ? 'مُميّز للمراجعة لاحقاً' : 'مراجعة لاحقاً';

    // نص السؤال
    dom.questionText.innerHTML = formatRichText(q.question);

    // المقطع البرمجي LTR إن وجد
    if (q.code && q.code.trim()) {
      dom.questionCodeWrapper.classList.remove('hidden');
      dom.questionCodeLang.textContent = q.codeLang || 'CODE';
      dom.questionCode.textContent = q.code;
    } else {
      dom.questionCodeWrapper.classList.add('hidden');
      dom.questionCode.textContent = '';
    }

    hideAllQuestionPanels();

    if (q.type === 'matching') {
      dom.matchingContainer.classList.remove('hidden');
      renderMatchingQuestion(q);
    } else if (q.type === 'short_answer') {
      dom.shortAnswerContainer.classList.remove('hidden');
      renderShortAnswerQuestion(q);
    } else if (q.type === 'scenario') {
      dom.scenarioContainer.classList.remove('hidden');
      renderScenarioQuestion(q);
    } else if (q.type === 'long_answer') {
      dom.longAnswerContainer.classList.remove('hidden');
      renderLongAnswerQuestion(q);
    } else {
      dom.mcqFieldset.classList.remove('hidden');
      renderMcqOptions(q);
    }

    dom.prevBtn.disabled = state.currentIndex === 0;
    dom.clearAnswerBtn.disabled = !hasAnyAnswer(q);
    if (q.type === 'matching') {
      dom.clearAnswerBtn.textContent = 'إلغاء جميع الروابط';
    } else if (
      q.type === 'short_answer' ||
      q.type === 'scenario' ||
      q.type === 'long_answer'
    ) {
      dom.clearAnswerBtn.textContent = 'مسح الإجابة';
    } else {
      dom.clearAnswerBtn.textContent = 'مسح الاختيار';
    }

    const isLastQuestion = state.currentIndex === total - 1;
    dom.nextBtn.classList.toggle('hidden', isLastQuestion);
    dom.finishExamBtn.classList.toggle('hidden', !isLastQuestion);

    renderQuestionGrid();
  }

  // ==================== 1. واجهة الاختيار من متعدد ====================

  function renderMcqOptions(q) {
    const selectedOptionId = state.answers[q.id];
    const orderedOptions = getOrderedOptions(q);

    dom.optionsContainer.innerHTML = '';

    orderedOptions.forEach((opt, displayIdx) => {
      const isSelected = selectedOptionId === opt.id;
      const optionInputId = `q_${q.id}_opt_${opt.id}`;

      const label = document.createElement('label');
      label.className = `option-label${isSelected ? ' selected' : ''}`;
      label.setAttribute('for', optionInputId);
      label.dataset.optionId = opt.id;

      const input = document.createElement('input');
      input.type = 'radio';
      input.id = optionInputId;
      input.name = `question_${q.id}`;
      input.value = opt.id;
      input.className = 'option-input';
      input.checked = isSelected;

      input.addEventListener('change', () => {
        selectMcqAnswer(q.id, opt.id);
      });

      const letterSpan = document.createElement('span');
      letterSpan.className = 'option-letter';
      letterSpan.textContent = OPTION_LETTERS[displayIdx] || String(displayIdx + 1);

      const textSpan = document.createElement('span');
      textSpan.className = 'option-text';
      textSpan.innerHTML = formatRichText(opt.text);

      label.appendChild(input);
      label.appendChild(letterSpan);
      label.appendChild(textSpan);
      dom.optionsContainer.appendChild(label);
    });
  }

  function selectMcqAnswer(questionId, optionId) {
    state.answers[questionId] = optionId;
    saveSession();

    dom.optionsContainer.querySelectorAll('.option-label').forEach((lbl) => {
      lbl.classList.toggle('selected', lbl.dataset.optionId === optionId);
    });
    dom.clearAnswerBtn.disabled = false;

    updateProgressUI();
    renderQuestionGrid();
  }

  // ==================== 2. واجهة المزاوجة التفاعلية (Click-to-Match + قوائم منسدلة) ====================

  function setMatchingPair(questionId, pairId, targetId) {
    const currentMap = Object.assign({}, getObjectAnswer(questionId));

    if (!targetId) {
      delete currentMap[pairId];
    } else {
      Object.keys(currentMap).forEach((existingPairId) => {
        if (existingPairId !== pairId && currentMap[existingPairId] === targetId) {
          delete currentMap[existingPairId];
        }
      });
      currentMap[pairId] = targetId;
    }

    if (Object.keys(currentMap).length === 0) {
      delete state.answers[questionId];
    } else {
      state.answers[questionId] = currentMap;
    }

    state.selectedMatchPairId = null;
    saveSession();

    const q = EXAM_QUESTIONS[state.currentIndex];
    if (q && q.id === questionId) {
      renderMatchingQuestion(q);
      dom.clearAnswerBtn.disabled = !hasAnyAnswer(q);
    }
    updateProgressUI();
    renderQuestionGrid();
  }

  function renderMatchingQuestion(q) {
    const answerMap = getObjectAnswer(q.id);
    const orderedTargets = getOrderedTargets(q);
    const targetById = new Map(q.targets.map((t) => [t.id, t]));
    const matchedCount = getFilledSubCount(q);
    const totalPairs = q.pairs.length;

    const targetToPairMeta = new Map();
    q.pairs.forEach((pair, idx) => {
      const assignedTargetId = answerMap[pair.id];
      if (assignedTargetId) {
        targetToPairMeta.set(assignedTargetId, { pair, index: idx });
      }
    });

    dom.matchingContainer.innerHTML = '';

    const toolbar = document.createElement('div');
    toolbar.className = 'matching-toolbar';
    toolbar.innerHTML = `
      <p class="matching-instruction">${escapeHtml(
        q.instruction ||
          'انقر على بطاقة التطبيق ثم انقر على القطاع المناسب، أو اختر من القائمة المنسدلة.'
      )}</p>
      <span class="matching-progress-pill${matchedCount === totalPairs ? ' complete' : ''}">
        تم ربط ${matchedCount} من ${totalPairs}
      </span>
    `;
    dom.matchingContainer.appendChild(toolbar);

    const columns = document.createElement('div');
    columns.className = 'matching-columns';

    const appsCol = document.createElement('div');
    appsCol.className = 'matching-col';
    appsCol.innerHTML = `
      <div class="matching-col-header">
        <span>التطبيقات (اختر ثم اربط)</span>
        <span class="ltr-text">Applications</span>
      </div>
    `;

    q.pairs.forEach((pair, idx) => {
      const assignedTargetId = answerMap[pair.id] || '';
      const assignedTarget = assignedTargetId ? targetById.get(assignedTargetId) : null;
      const isSelected = state.selectedMatchPairId === pair.id;
      const colorClass = `pair-color-${idx % 4}`;

      const card = document.createElement('div');
      card.className = `matching-item-card ${colorClass}${isSelected ? ' is-selected' : ''}${
        assignedTarget ? ' is-matched' : ''
      }`;
      card.setAttribute('role', 'button');
      card.setAttribute('tabindex', '0');
      card.setAttribute('aria-pressed', String(isSelected));

      const topRow = document.createElement('div');
      topRow.className = 'matching-item-top';

      const numBadge = document.createElement('span');
      numBadge.className = 'matching-item-index';
      numBadge.textContent = String(idx + 1);

      const textWrap = document.createElement('div');
      textWrap.className = 'matching-item-text-wrap';
      textWrap.innerHTML = `
        <span class="matching-item-title">${formatRichText(pair.prompt)}</span>
        ${
          pair.promptEn
            ? `<span class="matching-item-sub" dir="ltr">${escapeHtml(pair.promptEn)}</span>`
            : ''
        }
      `;

      topRow.appendChild(numBadge);
      topRow.appendChild(textWrap);

      if (isSelected) {
        const hint = document.createElement('span');
        hint.className = 'matching-hint-chip';
        hint.textContent = 'اختر القطاع ←';
        topRow.appendChild(hint);
      } else if (assignedTarget) {
        const linkedBadge = document.createElement('span');
        linkedBadge.className = 'matching-pair-badge is-colored';
        linkedBadge.textContent = `مرتبط #${idx + 1}`;
        topRow.appendChild(linkedBadge);
      }

      card.appendChild(topRow);

      const selectRow = document.createElement('div');
      selectRow.className = 'matching-select-row';

      const select = document.createElement('select');
      select.className = 'matching-select';
      select.setAttribute('aria-label', `اختر القطاع المناسب لـ: ${pair.prompt}`);

      const defaultOpt = document.createElement('option');
      defaultOpt.value = '';
      defaultOpt.textContent = '— اختر القطاع المناسب —';
      select.appendChild(defaultOpt);

      orderedTargets.forEach((target) => {
        const opt = document.createElement('option');
        opt.value = target.id;
        opt.textContent = `${target.labelEn} — ${target.labelAr}`;
        if (assignedTargetId === target.id) opt.selected = true;
        select.appendChild(opt);
      });

      select.addEventListener('click', (e) => e.stopPropagation());
      select.addEventListener('keydown', (e) => e.stopPropagation());
      select.addEventListener('change', (e) => {
        setMatchingPair(q.id, pair.id, e.target.value);
      });

      selectRow.appendChild(select);

      if (assignedTargetId) {
        const unlinkBtn = document.createElement('button');
        unlinkBtn.type = 'button';
        unlinkBtn.className = 'matching-unlink-btn';
        unlinkBtn.title = 'إلغاء الربط';
        unlinkBtn.setAttribute('aria-label', `إلغاء ربط التطبيق رقم ${idx + 1}`);
        unlinkBtn.textContent = '✕';
        unlinkBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          setMatchingPair(q.id, pair.id, '');
        });
        selectRow.appendChild(unlinkBtn);
      }

      card.appendChild(selectRow);

      const handleSelectApp = () => {
        state.selectedMatchPairId = state.selectedMatchPairId === pair.id ? null : pair.id;
        renderMatchingQuestion(q);
      };

      card.addEventListener('click', handleSelectApp);
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleSelectApp();
        }
      });

      appsCol.appendChild(card);
    });

    const sectorsCol = document.createElement('div');
    sectorsCol.className = 'matching-col';
    sectorsCol.innerHTML = `
      <div class="matching-col-header">
        <span>القطاعات (انقر للربط)</span>
        <span class="ltr-text">Sectors</span>
      </div>
    `;

    orderedTargets.forEach((target) => {
      const linkedMeta = targetToPairMeta.get(target.id);
      const canLink = Boolean(state.selectedMatchPairId);
      const colorClass = linkedMeta ? `pair-color-${linkedMeta.index % 4}` : '';

      const sectorBtn = document.createElement('button');
      sectorBtn.type = 'button';
      sectorBtn.className = `matching-item-card ${colorClass}${linkedMeta ? ' is-matched' : ''}${
        canLink ? ' can-link' : ''
      }`;

      const topRow = document.createElement('div');
      topRow.className = 'matching-item-top';

      const textWrap = document.createElement('div');
      textWrap.className = 'matching-item-text-wrap';
      textWrap.innerHTML = `
        <span class="matching-target-title" dir="ltr">${escapeHtml(target.labelEn)}</span>
        <span class="matching-target-ar">${escapeHtml(target.labelAr)}</span>
      `;
      topRow.appendChild(textWrap);

      if (linkedMeta) {
        const badge = document.createElement('span');
        badge.className = 'matching-pair-badge is-colored';
        badge.textContent = `التطبيق #${linkedMeta.index + 1}`;
        topRow.appendChild(badge);
      } else if (canLink) {
        const linkHint = document.createElement('span');
        linkHint.className = 'matching-hint-chip';
        linkHint.textContent = 'انقر للربط';
        topRow.appendChild(linkHint);
      }

      sectorBtn.appendChild(topRow);

      sectorBtn.addEventListener('click', () => {
        if (state.selectedMatchPairId) {
          setMatchingPair(q.id, state.selectedMatchPairId, target.id);
        } else {
          showToast(
            'انقر أولاً على بطاقة التطبيق ثم انقر على القطاع المناسب لربطهما، أو اختر من القائمة المنسدلة.'
          );
        }
      });

      sectorsCol.appendChild(sectorBtn);
    });

    columns.appendChild(appsCol);
    columns.appendChild(sectorsCol);
    dom.matchingContainer.appendChild(columns);
  }

  // ==================== 3. واجهة الإجابة القصيرة وإكمال الفراغ ====================

  function setTextFieldAnswer(question, fieldId, rawValue, statusPillEl) {
    const currentObj = Object.assign({}, getObjectAnswer(question.id));
    if (String(rawValue || '').trim().length === 0) {
      delete currentObj[fieldId];
    } else {
      currentObj[fieldId] = rawValue;
    }

    if (Object.keys(currentObj).length === 0) {
      delete state.answers[question.id];
    } else {
      state.answers[question.id] = currentObj;
    }

    saveSession();
    dom.clearAnswerBtn.disabled = !hasAnyAnswer(question);

    if (statusPillEl) {
      const filled = getFilledSubCount(question);
      const total = getExpectedSubCount(question);
      statusPillEl.textContent = `مُجاب: ${filled} من ${total}`;
      statusPillEl.classList.toggle('complete', filled === total);
    }

    updateProgressUI();
    renderQuestionGrid();
  }

  function renderShortAnswerQuestion(q) {
    const answerObj = getObjectAnswer(q.id);
    const filled = getFilledSubCount(q);
    const total = q.fields.length;

    dom.shortAnswerContainer.innerHTML = '';

    const toolbar = document.createElement('div');
    toolbar.className = 'matching-toolbar';
    const instrP = document.createElement('p');
    instrP.className = 'matching-instruction';
    instrP.textContent =
      q.instruction || 'أدخل إجابتك المختصرة في الحقول أدناه؛ يتم حفظ الإجابة تلقائياً.';

    const statusPill = document.createElement('span');
    statusPill.className = `matching-progress-pill${filled === total ? ' complete' : ''}`;
    statusPill.textContent = `مُجاب: ${filled} من ${total}`;

    toolbar.appendChild(instrP);
    toolbar.appendChild(statusPill);
    dom.shortAnswerContainer.appendChild(toolbar);

    const fieldsWrap = document.createElement('div');
    fieldsWrap.className = 'short-answer-fields';

    q.fields.forEach((field) => {
      const fieldId = `short_${q.id}_${field.id}`;
      const card = document.createElement('div');
      card.className = 'short-field-card';

      const top = document.createElement('div');
      top.className = 'short-field-top';

      const label = document.createElement('label');
      label.className = 'short-field-label';
      label.setAttribute('for', fieldId);
      label.textContent = field.label;

      const markBadge = document.createElement('span');
      markBadge.className = 'short-field-mark';
      markBadge.textContent = formatMarksArabic(field.mark || 1);

      top.appendChild(label);
      top.appendChild(markBadge);

      const input = document.createElement('input');
      input.type = 'text';
      input.id = fieldId;
      input.className = `short-text-input${field.isCode ? ' code-input' : ''}`;
      input.placeholder = field.placeholder || '';
      input.value = answerObj[field.id] || '';
      input.autocomplete = 'off';
      input.spellcheck = !field.isCode;
      if (field.dir) input.setAttribute('dir', field.dir);

      input.addEventListener('input', (e) => {
        setTextFieldAnswer(q, field.id, e.target.value, statusPill);
      });

      card.appendChild(top);
      card.appendChild(input);
      fieldsWrap.appendChild(card);
    });

    dom.shortAnswerContainer.appendChild(fieldsWrap);
  }

  // ==================== 4. واجهة تحليل السيناريو التقني ====================

  function renderScenarioQuestion(q) {
    const answerObj = getObjectAnswer(q.id);
    const filled = getFilledSubCount(q);
    const total = q.subQuestions.length;

    dom.scenarioContainer.innerHTML = '';

    // صندوق نص السيناريو
    const scenarioBox = document.createElement('div');
    scenarioBox.className = 'scenario-box';
    scenarioBox.innerHTML = `
      <div class="scenario-box-header">
        <span aria-hidden="true">📘</span>
        <h3 class="scenario-box-title">${escapeHtml(q.scenarioTitle || 'نص السيناريو التقني')}</h3>
      </div>
      <p class="scenario-box-text">${formatRichText(q.scenarioText)}</p>
    `;
    dom.scenarioContainer.appendChild(scenarioBox);

    // شريط متابعة الفروع
    const toolbar = document.createElement('div');
    toolbar.className = 'matching-toolbar';
    const instrP = document.createElement('p');
    instrP.className = 'matching-instruction';
    instrP.textContent =
      'أجب عن جميع الفروع الأربعة بوضوح مستعيناً بالمصطلحات والمفاهيم التقنية الواردة في السيناريو والمنهج (بالعربية أو الإنجليزية).';

    const statusPill = document.createElement('span');
    statusPill.className = `matching-progress-pill${filled === total ? ' complete' : ''}`;
    statusPill.textContent = `مُجاب: ${filled} من ${total}`;

    toolbar.appendChild(instrP);
    toolbar.appendChild(statusPill);
    dom.scenarioContainer.appendChild(toolbar);

    // الأسئلة الفرعية الأربعة
    const subList = document.createElement('div');
    subList.className = 'scenario-sub-list';

    q.subQuestions.forEach((sq) => {
      const textareaId = `scenario_${q.id}_${sq.id}`;
      const currentVal = answerObj[sq.id] || '';
      const wordCount = currentVal.trim() ? currentVal.trim().split(/\s+/).length : 0;

      const card = document.createElement('div');
      card.className = 'scenario-sub-card';

      const header = document.createElement('div');
      header.className = 'scenario-sub-header';
      header.innerHTML = `
        <label class="scenario-sub-title" for="${textareaId}">${escapeHtml(sq.label)}</label>
        <span class="short-field-mark">${formatMarksArabic(sq.marks || 2)}</span>
      `;

      const promptP = document.createElement('p');
      promptP.className = 'scenario-sub-prompt';
      promptP.innerHTML = formatRichText(sq.prompt);

      const textarea = document.createElement('textarea');
      textarea.id = textareaId;
      textarea.className = 'scenario-textarea';
      textarea.rows = sq.rows || 3;
      textarea.placeholder = sq.placeholder || 'اكتب إجابتك التحليلية هنا...';
      textarea.value = currentVal;

      const footer = document.createElement('div');
      footer.className = 'scenario-sub-footer';
      const wordCounterSpan = document.createElement('span');
      wordCounterSpan.textContent = `عدد الكلمات: ${wordCount}`;
      const hintSpan = document.createElement('span');
      hintSpan.textContent = 'يُصحَّح تلقائياً حسب المفاهيم والكلمات المفتاحية المعتمدة';
      footer.appendChild(wordCounterSpan);
      footer.appendChild(hintSpan);

      textarea.addEventListener('input', (e) => {
        const val = e.target.value;
        const words = val.trim() ? val.trim().split(/\s+/).length : 0;
        wordCounterSpan.textContent = `عدد الكلمات: ${words}`;
        setTextFieldAnswer(q, sq.id, val, statusPill);
      });

      card.appendChild(header);
      card.appendChild(promptP);
      card.appendChild(textarea);
      card.appendChild(footer);
      subList.appendChild(card);
    });

    dom.scenarioContainer.appendChild(subList);
  }

  // ==================== 5. واجهة الأسئلة طويلة الإجابة (AO1 / AO2 / AO3) ====================

  function renderLongAnswerQuestion(q) {
    const currentText = typeof state.answers[q.id] === 'string' ? state.answers[q.id] : '';
    const initialWords = currentText.trim() ? currentText.trim().split(/\s+/).length : 0;

    dom.longAnswerContainer.innerHTML = '';

    // صندوق معايير توزيع الدرجات (AO1: 1 | AO2: 1 | AO3: 2)
    if (Array.isArray(q.rubricSummary) && q.rubricSummary.length > 0) {
      const guideBox = document.createElement('div');
      guideBox.className = 'rubric-guide-box';

      const cardsHtml = q.rubricSummary
        .map((r) => {
          const aoLower = String(r.code || 'AO1').toLowerCase();
          return `
            <div class="rubric-guide-pill">
              <div class="rubric-guide-top">
                <span class="ao-badge ao-badge-${escapeHtml(aoLower)}">${escapeHtml(r.code)}</span>
                <span class="short-field-mark">${formatMarksArabic(r.marks)}</span>
              </div>
              <span class="rubric-guide-desc">${escapeHtml(r.title)}</span>
            </div>
          `;
        })
        .join('');

      guideBox.innerHTML = `
        <h3 class="rubric-guide-title">معايير توزيع الدرجات لهذه المفردة (${formatMarksArabic(
          q.marks
        )}):</h3>
        <div class="rubric-guide-grid">${cardsHtml}</div>
      `;
      dom.longAnswerContainer.appendChild(guideBox);
    }

    // مساحة كتابة الإجابة التحليلية الطويلة
    const essayCard = document.createElement('div');
    essayCard.className = 'long-essay-card';

    const textareaId = `long_essay_${q.id}`;

    const topRow = document.createElement('div');
    topRow.className = 'short-field-top';
    const label = document.createElement('label');
    label.className = 'short-field-label';
    label.setAttribute('for', textareaId);
    label.textContent = 'اكتب إجابتك التحليلية الكاملة هنا (بالعربية أو الإنجليزية):';

    const statusPill = document.createElement('span');
    statusPill.className = `matching-progress-pill${initialWords >= 16 ? ' complete' : ''}`;
    statusPill.textContent =
      initialWords === 0
        ? 'بانتظار الإجابة'
        : initialWords < 16
        ? 'إجابة مبدئية'
        : 'عمق كتابة مناسب';

    topRow.appendChild(label);
    topRow.appendChild(statusPill);

    const textarea = document.createElement('textarea');
    textarea.id = textareaId;
    textarea.className = 'scenario-textarea long-essay-textarea';
    textarea.rows = 7;
    textarea.placeholder = q.placeholder || 'اكتب إجابتك التحليلية هنا...';
    textarea.value = currentText;

    const footer = document.createElement('div');
    footer.className = 'scenario-sub-footer';
    const wordSpan = document.createElement('span');
    wordSpan.textContent = `عدد الكلمات: ${initialWords}`;
    const infoSpan = document.createElement('span');
    infoSpan.textContent = 'يُقيَّم ذاتياً وفق المعايير الثلاثة (AO1 + AO2 + AO3) مع عرض الإجابة النموذجية بعد التسليم';
    footer.appendChild(wordSpan);
    footer.appendChild(infoSpan);

    textarea.addEventListener('input', (e) => {
      const val = e.target.value;
      const trimmed = val.trim();
      const words = trimmed ? trimmed.split(/\s+/).length : 0;

      if (!trimmed) {
        delete state.answers[q.id];
      } else {
        state.answers[q.id] = val;
      }

      saveSession();
      wordSpan.textContent = `عدد الكلمات: ${words}`;
      statusPill.textContent =
        words === 0 ? 'بانتظار الإجابة' : words < 16 ? 'إجابة مبدئية' : 'عمق كتابة مناسب';
      statusPill.classList.toggle('complete', words >= 16);

      dom.clearAnswerBtn.disabled = !hasAnyAnswer(q);
      updateProgressUI();
      renderQuestionGrid();
    });

    essayCard.appendChild(topRow);
    essayCard.appendChild(textarea);
    essayCard.appendChild(footer);
    dom.longAnswerContainer.appendChild(essayCard);
  }

  function clearCurrentAnswer() {
    const q = EXAM_QUESTIONS[state.currentIndex];
    if (!hasAnyAnswer(q)) return;
    delete state.answers[q.id];
    state.selectedMatchPairId = null;
    saveSession();
    renderCurrentQuestion();
    updateProgressUI();
  }

  function toggleFlagCurrentQuestion() {
    const q = EXAM_QUESTIONS[state.currentIndex];
    if (state.flagged[q.id]) {
      delete state.flagged[q.id];
    } else {
      state.flagged[q.id] = true;
    }
    saveSession();
    renderCurrentQuestion();
    updateProgressUI();
  }

  function goToQuestion(index) {
    if (index < 0 || index >= EXAM_QUESTIONS.length) return;
    state.currentIndex = index;
    state.selectedMatchPairId = null;
    saveSession();
    renderCurrentQuestion();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // ==================== الشريط الجانبي على الهاتف ====================

  function openMobileSidebar() {
    dom.navigatorSidebar.classList.add('open');
    dom.sidebarBackdrop.classList.remove('hidden');
  }

  function closeMobileSidebar() {
    dom.navigatorSidebar.classList.remove('open');
    dom.sidebarBackdrop.classList.add('hidden');
  }

  // ==================== محرك التصحيح الذكي (Smart Grading Engine) ====================

  function gradeUniqueSynonymsQuestion(q, userObj) {
    const usedConcepts = new Set();
    let earned = 0;
    let filledCount = 0;

    const fieldResults = q.fields.map((field) => {
      const rawVal = String(userObj[field.id] || '').trim();
      const normVal = normalizeAnswerText(rawVal);

      if (!normVal) {
        return {
          field,
          rawVal: '',
          earned: 0,
          maxMarks: field.mark || 1,
          status: 'unanswered',
          note: 'لم يتم إدخال إجابة',
        };
      }

      filledCount += 1;

      // البحث عن تطابق مع أحد المفاهيم المعتمدة (بجميع مرادفاتها العربية والإنجليزية)
      let matchedConcept = null;
      for (const concept of q.acceptedConcepts) {
        const hit = concept.synonyms.some((syn) => containsNormalizedTerm(normVal, syn));
        if (hit) {
          matchedConcept = concept;
          break;
        }
      }

      if (!matchedConcept) {
        return {
          field,
          rawVal,
          earned: 0,
          maxMarks: field.mark || 1,
          status: 'wrong',
          note: 'الإجابة غير مطابقة للمفاهيم المعتمدة',
        };
      }

      if (usedConcepts.has(matchedConcept.id)) {
        return {
          field,
          rawVal,
          earned: 0,
          maxMarks: field.mark || 1,
          status: 'duplicate',
          note: `إجابة مكررة لنفس المفهوم (${matchedConcept.label})`,
        };
      }

      usedConcepts.add(matchedConcept.id);
      const pts = field.mark || 1;
      earned += pts;
      return {
        field,
        rawVal,
        earned: pts,
        maxMarks: pts,
        status: 'correct',
        note: `إجابة صحيحة (${matchedConcept.label})`,
      };
    });

    const maxMarks = q.marks || 2;
    let status = 'wrong';
    if (filledCount === 0) status = 'unanswered';
    else if (earned === maxMarks) status = 'correct';
    else if (earned > 0) status = 'partial';

    return { earned, maxMarks, status, fieldResults };
  }

  function gradeCodeRubricQuestion(q, userObj) {
    const field = q.fields[0];
    const rawCode = String(userObj[field.id] || '').trim();
    const normCode = normalizeCodeInput(rawCode);
    const maxMarks = q.marks || 2;

    if (!normCode) {
      const criteriaResults = q.codeCriteria.map((c) => ({
        criterion: c,
        passed: false,
        earned: 0,
      }));
      return { earned: 0, maxMarks, status: 'unanswered', rawCode: '', criteriaResults };
    }

    let earned = 0;
    const criteriaResults = q.codeCriteria.map((c) => {
      const rx = new RegExp(c.pattern, 'i');
      const passed = rx.test(normCode);
      const pts = passed ? c.marks || 1 : 0;
      earned += pts;
      return { criterion: c, passed, earned: pts };
    });

    let status = 'wrong';
    if (earned === maxMarks) status = 'correct';
    else if (earned > 0) status = 'partial';

    return { earned, maxMarks, status, rawCode, criteriaResults };
  }

  function gradeScenarioQuestion(q, userObj) {
    let earned = 0;
    let answeredSubCount = 0;
    const maxMarks = q.marks || 8;

    const subResults = q.subQuestions.map((sq) => {
      const rawText = String(userObj[sq.id] || '').trim();
      const normText = normalizeAnswerText(rawText);
      const words = normText ? normText.split(/\s+/).filter(Boolean) : [];
      const sqMax = sq.marks || 2;

      if (!normText) {
        return {
          subQuestion: sq,
          rawText: '',
          earned: 0,
          maxMarks: sqMax,
          status: 'unanswered',
          criteriaResults: sq.criteria.map((c) => ({ criterion: c, passed: false, earned: 0 })),
        };
      }

      answeredSubCount += 1;
      let sqEarned = 0;

      const criteriaResults = sq.criteria.map((c) => {
        const minWordsOk = words.length >= (c.minWords || 1);
        const keywordHit =
          minWordsOk && c.keywords.some((kw) => containsNormalizedTerm(normText, kw));
        const pts = keywordHit ? c.marks || 1 : 0;
        sqEarned += pts;
        return { criterion: c, passed: keywordHit, earned: pts };
      });

      earned += sqEarned;

      let sqStatus = 'wrong';
      if (sqEarned === sqMax) sqStatus = 'correct';
      else if (sqEarned > 0) sqStatus = 'partial';

      return {
        subQuestion: sq,
        rawText,
        earned: sqEarned,
        maxMarks: sqMax,
        status: sqStatus,
        criteriaResults,
      };
    });

    let status = 'wrong';
    if (answeredSubCount === 0) status = 'unanswered';
    else if (earned === maxMarks) status = 'correct';
    else if (earned > 0) status = 'partial';

    return { earned, maxMarks, status, subResults };
  }

  function gradeLongAnswerQuestion(q, rawAnswer) {
    const rawText = typeof rawAnswer === 'string' ? rawAnswer.trim() : '';
    const normText = normalizeAnswerText(rawText);
    const words = normText ? normText.split(/\s+/).filter(Boolean) : [];
    const maxMarks = q.marks || 4;

    const aoTotals = new Map([
      ['AO1', { code: 'AO1', label: 'المفهوم / الجهاز / التحدي', earned: 0, max: 0 }],
      ['AO2', { code: 'AO2', label: 'التطبيق / المثال الواقعي', earned: 0, max: 0 }],
      ['AO3', { code: 'AO3', label: 'التحليل والتعليل المنطقي', earned: 0, max: 0 }],
    ]);

    let earned = 0;

    const criteriaResults = q.criteria.map((c) => {
      const cMarks = c.marks || 1;
      const aoKey = c.ao || 'AO1';
      if (!aoTotals.has(aoKey)) {
        aoTotals.set(aoKey, { code: aoKey, label: aoKey, earned: 0, max: 0 });
      }
      const bucket = aoTotals.get(aoKey);
      bucket.max += cMarks;

      if (!normText) {
        return { criterion: c, passed: false, earned: 0 };
      }

      const minWordsOk = words.length >= (c.minWords || 1);
      const keywordHit =
        minWordsOk && c.keywords.some((kw) => containsNormalizedTerm(normText, kw));
      const pts = keywordHit ? cMarks : 0;

      earned += pts;
      bucket.earned += pts;
      return { criterion: c, passed: keywordHit, earned: pts };
    });

    let status = 'wrong';
    if (!normText) status = 'unanswered';
    else if (earned === maxMarks) status = 'correct';
    else if (earned > 0) status = 'partial';

    return {
      earned,
      maxMarks,
      status,
      rawText,
      wordCount: words.length,
      criteriaResults,
      aoBreakdown: Array.from(aoTotals.values()).filter((b) => b.max > 0),
    };
  }

  function evaluateSingleQuestion(q, rawAnswer, number) {
    const marks = q.marks || 1;

    if (q.type === 'matching') {
      const answerMap = rawAnswer && typeof rawAnswer === 'object' ? rawAnswer : {};
      const markPerPair = q.markPerPair || 1;
      let qEarned = 0;
      let pairCorrect = 0;
      let pairUnanswered = 0;

      const pairResults = q.pairs.map((pair) => {
        const userTargetId = answerMap[pair.id] || null;
        let pairStatus = 'unanswered';
        if (!userTargetId) {
          pairUnanswered += 1;
          pairStatus = 'unanswered';
        } else if (userTargetId === pair.correctTargetId) {
          pairCorrect += 1;
          qEarned += markPerPair;
          pairStatus = 'correct';
        } else {
          pairStatus = 'wrong';
        }
        return { pair, userTargetId, pairStatus };
      });

      let status = 'wrong';
      if (pairUnanswered === q.pairs.length) status = 'unanswered';
      else if (pairCorrect === q.pairs.length) status = 'correct';
      else if (qEarned > 0) status = 'partial';

      return { number, question: q, earned: qEarned, maxMarks: marks, status, pairResults };
    }

    if (q.type === 'short_answer') {
      const userObj = rawAnswer && typeof rawAnswer === 'object' ? rawAnswer : {};
      const graded =
        q.gradingMode === 'code_rubric'
          ? gradeCodeRubricQuestion(q, userObj)
          : gradeUniqueSynonymsQuestion(q, userObj);
      return Object.assign({ number, question: q }, graded);
    }

    if (q.type === 'scenario') {
      const userObj = rawAnswer && typeof rawAnswer === 'object' ? rawAnswer : {};
      const graded = gradeScenarioQuestion(q, userObj);
      return Object.assign({ number, question: q }, graded);
    }

    if (q.type === 'long_answer') {
      const graded = gradeLongAnswerQuestion(q, rawAnswer);
      return Object.assign({ number, question: q }, graded);
    }

    // الاختيار من متعدد (MCQ)
    const userOptionId = typeof rawAnswer === 'string' ? rawAnswer : '';
    let status = 'unanswered';
    let qEarned = 0;
    if (!userOptionId) {
      status = 'unanswered';
    } else if (userOptionId === q.correctOptionId) {
      status = 'correct';
      qEarned = marks;
    } else {
      status = 'wrong';
    }
    return { number, question: q, earned: qEarned, maxMarks: marks, userOptionId, status };
  }

  function evaluateExamForAnswers(answersMap) {
    let earnedMarks = 0;
    let totalMarks = 0;
    let correctCount = 0;
    let wrongCount = 0;
    let unansweredCount = 0;

    // 1. تفصيل الدرجات حسب الأهداف التقويمية (وثيقة التقويم)
    const objectiveStatsMap = new Map([
      ['AO1', { code: 'AO1', name: 'التذكر والفهم', earned: 0, total: 0 }],
      ['AO2', { code: 'AO2', name: 'التطبيق', earned: 0, total: 0 }],
      ['AO3', { code: 'AO3', name: 'الاستدلال', earned: 0, total: 0 }],
    ]);

    // 2. تفصيل الدرجات حسب الوحدات الرئيسية (إدارة المشاريع، التحول الرقمي)
    const mainUnitStatsMap = new Map([
      ['إدارة المشاريع', { unit: 'إدارة المشاريع', earned: 0, total: 0 }],
      ['التحول الرقمي', { unit: 'التحول الرقمي', earned: 0, total: 0 }],
    ]);

    // 3. تفصيل المحاور والموضوعات الفرعية
    const unitStatsMap = new Map();
    const details = [];

    function addObjectiveScore(aoCode, earned, max) {
      const key = objectiveStatsMap.has(aoCode) ? aoCode : 'AO1';
      const bucket = objectiveStatsMap.get(key);
      bucket.earned += earned;
      bucket.total += max;
    }

    EXAM_QUESTIONS.forEach((q, idx) => {
      const detail = evaluateSingleQuestion(q, answersMap[q.id], idx + 1);
      details.push(detail);

      earnedMarks += detail.earned;
      totalMarks += detail.maxMarks;

      // تجميع الأهداف التقويمية بدقة لكل درجة من الـ 40 درجة
      if (q.type === 'scenario' && Array.isArray(detail.subResults)) {
        detail.subResults.forEach((sr) => {
          sr.criteriaResults.forEach(({ criterion, earned }) => {
            addObjectiveScore(criterion.ao || 'AO3', earned, criterion.marks || 1);
          });
        });
      } else if (q.type === 'long_answer' && Array.isArray(detail.criteriaResults)) {
        detail.criteriaResults.forEach(({ criterion, earned }) => {
          addObjectiveScore(criterion.ao || 'AO3', earned, criterion.marks || 1);
        });
      } else {
        addObjectiveScore(q.aoCode || 'AO1', detail.earned, detail.maxMarks);
      }

      // تجميع الوحدات الرئيسية
      const mainUnitKey = q.mainUnit || 'التحول الرقمي';
      if (!mainUnitStatsMap.has(mainUnitKey)) {
        mainUnitStatsMap.set(mainUnitKey, { unit: mainUnitKey, earned: 0, total: 0 });
      }
      const mUnit = mainUnitStatsMap.get(mainUnitKey);
      mUnit.earned += detail.earned;
      mUnit.total += detail.maxMarks;

      // تجميع الموضوعات الفرعية
      if (!unitStatsMap.has(q.unit)) {
        unitStatsMap.set(q.unit, { unit: q.unit, earned: 0, total: 0 });
      }
      const unitStat = unitStatsMap.get(q.unit);
      unitStat.earned += detail.earned;
      unitStat.total += detail.maxMarks;

      if (detail.status === 'correct') correctCount += 1;
      else if (detail.status === 'unanswered') unansweredCount += 1;
      else wrongCount += 1;
    });

    const percentage = totalMarks > 0 ? Math.round((earnedMarks / totalMarks) * 100) : 0;

    return {
      earnedMarks,
      totalMarks,
      percentage,
      gradeLabel: getArabicGradeLabel(percentage),
      correctCount,
      wrongCount,
      unansweredCount,
      objectiveStats: Array.from(objectiveStatsMap.values()),
      mainUnitStats: Array.from(mainUnitStatsMap.values()),
      unitStats: Array.from(unitStatsMap.values()),
      details,
    };
  }

  function evaluateExam() {
    return evaluateExamForAnswers(state.answers);
  }

  function getArabicGradeLabel(percentage) {
    if (percentage >= 90) return 'ممتاز';
    if (percentage >= 80) return 'جيد جداً';
    if (percentage >= 65) return 'جيد';
    if (percentage >= EXAM_CONFIG.passingPercentage) return 'مقبول';
    return 'يحتاج مراجعة';
  }

  // ==================== نافذة تأكيد التسليم وشاشة النتائج ====================

  function openSubmitModal() {
    const total = EXAM_QUESTIONS.length;
    const answered = getAnsweredCount();
    const unanswered = total - answered;
    const flagged = getFlaggedCount();

    dom.modalSummary.textContent = `أجبت بشكل كامل على ${answered} من أصل ${total} سؤالاً (إجمالي ${getTotalMarks()} درجة). هل أنت متأكد من إنهاء الامتحان وتسليم إجاباتك للتصحيح؟`;

    const warnings = [];
    if (unanswered > 0) {
      warnings.push(`يوجد ${unanswered} سؤالاً غير مكتمل أو لم تتم الإجابة عنه بعد.`);
    }
    if (flagged > 0) {
      warnings.push(`لديك ${flagged} سؤالاً مُميّزاً للمراجعة لاحقاً.`);
    }

    if (warnings.length > 0) {
      dom.modalWarningText.textContent = warnings.join(' ');
      dom.modalWarning.classList.remove('hidden');
    } else {
      dom.modalWarning.classList.add('hidden');
    }

    dom.submitModal.classList.remove('hidden');
    dom.confirmSubmitBtn.focus();
  }

  function closeSubmitModal() {
    dom.submitModal.classList.add('hidden');
  }

  function submitExam({ autoSubmitted = false } = {}) {
    if (state.submitted) return;

    closeSubmitModal();
    closeMobileSidebar();
    stopCountdownTimer();

    state.submitted = true;
    state.autoSubmitted = autoSubmitted;
    state.submittedAt = Date.now();

    clearSession(state.normalizedStudentKey);

    const result = evaluateExam();
    state.lastGradingResult = result;
    state.reviewFilter = 'all';

    renderResultsScreen(result);
    sendResultToGoogleSheet(result);

    dom.examScreen.classList.add('hidden');
    dom.resultsScreen.classList.remove('hidden');
    window.scrollTo({ top: 0, behavior: 'smooth' });

    if (autoSubmitted) {
      showToast('انتهى وقت الامتحان (120 دقيقة) وتم تسليم إجاباتك تلقائياً.');
    } else {
      showToast('تم تسليم الامتحان وتصحيح إجاباتك بنجاح.');
    }
  }

  function renderResultsScreen(result) {
    dom.resultStudentName.textContent = state.studentName;

    if (state.autoSubmitted) {
      dom.submissionReasonBadge.textContent = 'تسليم تلقائي لانتهاء الوقت (120 دقيقة)';
      dom.submissionReasonBadge.classList.add('auto-submitted');
    } else {
      dom.submissionReasonBadge.textContent = 'تم التسليم بنجاح';
      dom.submissionReasonBadge.classList.remove('auto-submitted');
    }

    const degrees = Math.round((result.percentage / 100) * 360);
    dom.scoreCircle.style.setProperty('--score-deg', `${degrees}deg`);
    dom.resultPercentage.textContent = `${result.percentage}%`;
    dom.resultGradeLabel.textContent = result.gradeLabel;

    dom.resultScoreFraction.textContent = `${result.earnedMarks} / ${result.totalMarks}`;
    dom.resultCorrectCount.textContent = String(result.correctCount);
    dom.resultWrongCount.textContent = String(result.wrongCount);
    dom.resultUnansweredCount.textContent = String(result.unansweredCount);

    const maxDurationSec = EXAM_CONFIG.durationMinutes * 60;
    const elapsedSec = Math.min(
      maxDurationSec,
      Math.max(1, Math.floor((state.submittedAt - state.startedAt) / 1000))
    );
    dom.resultTimeSpent.textContent = formatSecondsToClock(elapsedSec);

    try {
      dom.resultTimestamp.textContent = new Intl.DateTimeFormat('ar-OM', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date(state.submittedAt));
    } catch (err) {
      dom.resultTimestamp.textContent = new Date(state.submittedAt).toLocaleString();
    }

    // تحديث معاينة سطر الرصد (TSV) في ورقة result
    const isoDateTime = formatIsoLocalDateTime(state.submittedAt);
    dom.tsvCellName.textContent = state.studentName;
    dom.tsvCellScore.textContent = String(result.earnedMarks);
    dom.tsvCellDate.textContent = isoDateTime;
    if (dom.copyTsvBtn) {
      dom.copyTsvBtn.textContent = '📋 نسخ النتيجة للرصد في السجل';
    }

    // 1. تفصيل الدرجات حسب الأهداف التقويمية (التذكر والفهم / التطبيق / الاستدلال)
    dom.objectiveBreakdownList.innerHTML = '';
    result.objectiveStats.forEach((obj) => {
      const oPercent = obj.total > 0 ? Math.round((obj.earned / obj.total) * 100) : 0;
      const card = document.createElement('div');
      card.className = 'objective-card';
      card.innerHTML = `
        <div class="objective-card-top">
          <span class="objective-card-name">${escapeHtml(obj.name)}</span>
          <span class="ao-badge ao-badge-${escapeHtml(obj.code.toLowerCase())}">${escapeHtml(
        obj.code
      )}</span>
        </div>
        <div class="objective-card-score">
          <strong dir="ltr">${obj.earned} / ${obj.total}</strong>
          <span dir="ltr">${oPercent}%</span>
        </div>
        <div class="unit-bar">
          <div class="unit-bar-fill" style="width: ${oPercent}%"></div>
        </div>
      `;
      dom.objectiveBreakdownList.appendChild(card);
    });

    // 2. تفصيل الدرجات حسب الوحدات الدراسية الرئيسية (إدارة المشاريع، التحول الرقمي)
    dom.mainUnitBreakdownList.innerHTML = '';
    result.mainUnitStats.forEach((u) => {
      const uPercent = u.total > 0 ? Math.round((u.earned / u.total) * 100) : 0;
      const card = document.createElement('div');
      card.className = 'main-unit-card';
      card.innerHTML = `
        <div class="unit-card-top">
          <span>${escapeHtml(u.unit)}</span>
          <span class="unit-score-text" dir="ltr">${u.earned} / ${u.total} (${uPercent}%)</span>
        </div>
        <div class="unit-bar">
          <div class="unit-bar-fill" style="width: ${uPercent}%"></div>
        </div>
      `;
      dom.mainUnitBreakdownList.appendChild(card);
    });

    // 3. تفصيل المحاور والموضوعات الفرعية
    dom.unitBreakdownList.innerHTML = '';
    result.unitStats.forEach((u) => {
      const uPercent = u.total > 0 ? Math.round((u.earned / u.total) * 100) : 0;
      const card = document.createElement('div');
      card.className = 'unit-card';
      card.innerHTML = `
        <div class="unit-card-top">
          <span>${escapeHtml(u.unit)}</span>
          <span class="unit-score-text" dir="ltr">${u.earned} / ${u.total} (${uPercent}%)</span>
        </div>
        <div class="unit-bar">
          <div class="unit-bar-fill" style="width: ${uPercent}%"></div>
        </div>
      `;
      dom.unitBreakdownList.appendChild(card);
    });

    // تحديث عدّادات أزرار تصفية المراجعة
    const filterLabelMap = {
      all: `الكل (${result.details.length})`,
      correct: `الصحيحة (${result.correctCount})`,
      wrong: `الخاطئة / الجزئية (${result.wrongCount})`,
      unanswered: `غير المجابة (${result.unansweredCount})`,
    };
    dom.filterChips.forEach((chip) => {
      const key = chip.dataset.filter;
      if (filterLabelMap[key]) chip.textContent = filterLabelMap[key];
      chip.classList.toggle('active', key === 'all');
    });
    renderReviewList(result.details, 'all');
  }

  // ==================== نسخ النتيجة (TSV) + شهادة الإنجاز (PNG) + Google Sheets Webhook ====================

  async function copyResultTsv() {
    if (!state.lastGradingResult) return;
    const tsvLine = buildTsvRecordRow(
      state.studentName,
      state.lastGradingResult.earnedMarks,
      state.submittedAt
    );

    let copied = false;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(tsvLine);
        copied = true;
      } catch (err) {
        copied = false;
      }
    }

    if (!copied) {
      try {
        const tempArea = document.createElement('textarea');
        tempArea.value = tsvLine;
        tempArea.setAttribute('readonly', '');
        tempArea.style.position = 'fixed';
        tempArea.style.opacity = '0';
        document.body.appendChild(tempArea);
        tempArea.select();
        copied = document.execCommand('copy');
        tempArea.remove();
      } catch (err) {
        copied = false;
      }
    }

    if (copied) {
      dom.copyTsvBtn.textContent = '✓ تم النسخ! الصق مباشرةً في ورقة result';
      showToast('تم نسخ سطر النتيجة بصيغة الجدول (Tab) بنجاح — الصقه مباشرة في ورقة result.');
      setTimeout(() => {
        if (dom.copyTsvBtn) {
          dom.copyTsvBtn.textContent = '📋 نسخ النتيجة للرصد في السجل';
        }
      }, 2800);
    } else {
      showToast('تعذّر النسخ التلقائي — يمكنك نسخ البيانات من مربع المعاينة أدناه.');
    }
  }

  /**
   * توليد وتحميل شهادة إنجاز عالية الدقة بصيغة PNG عبر HTML5 Canvas (تعمل دون إنترنت)
   */
  function downloadCertificatePng() {
    if (!state.lastGradingResult) return;
    const res = state.lastGradingResult;

    const canvas = document.createElement('canvas');
    const W = 1400;
    const H = 990;
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      showToast('المتصفح لا يدعم توليد صورة الشهادة.');
      return;
    }

    const fontAr = 'Cairo, "Segoe UI", Tahoma, Arial, sans-serif';
    const fontMono = '"JetBrains Mono", Consolas, monospace';

    function drawRoundRect(x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r);
      ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
    }

    // خلفية هادئة بتدرج خفيف
    const bgGrad = ctx.createLinearGradient(0, 0, W, H);
    bgGrad.addColorStop(0, '#f8fbfd');
    bgGrad.addColorStop(0.5, '#ffffff');
    bgGrad.addColorStop(1, '#eef5f9');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // إطار خارجي وإطار ذهبي داخلي
    ctx.strokeStyle = '#1b5e7a';
    ctx.lineWidth = 10;
    drawRoundRect(26, 26, W - 52, H - 52, 24);
    ctx.stroke();

    ctx.strokeStyle = '#c99a3b';
    ctx.lineWidth = 3;
    drawRoundRect(44, 44, W - 88, H - 88, 16);
    ctx.stroke();

    // شريط علوي أنيق
    ctx.fillStyle = '#1b5e7a';
    drawRoundRect(68, 68, W - 136, 118, 14);
    ctx.fill();

    ctx.direction = 'rtl';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.fillStyle = '#d7eef7';
    ctx.font = `600 22px ${fontAr}`;
    ctx.fillText('سلطنة عُمان • دبلوم التعليم العام • الصف الثاني عشر', W / 2, 106);

    ctx.fillStyle = '#ffffff';
    ctx.font = `800 34px ${fontAr}`;
    ctx.fillText('شهادة إنجاز — الامتحان الإلكتروني التجريبي لمادة تقنية المعلومات', W / 2, 150);

    // عبارة التقديم واسم الطالب
    ctx.fillStyle = '#4a5d73';
    ctx.font = `600 24px ${fontAr}`;
    ctx.fillText('تشهد منصة التقويم التجريبي بأن الطالب / الطالبة:', W / 2, 236);

    ctx.fillStyle = '#e6f2f7';
    ctx.strokeStyle = '#b6d6e4';
    ctx.lineWidth = 2;
    drawRoundRect(250, 266, W - 500, 82, 14);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#144960';
    ctx.font = `800 40px ${fontAr}`;
    ctx.fillText(state.studentName, W / 2, 309);

    ctx.fillStyle = '#4a5d73';
    ctx.font = `600 22px ${fontAr}`;
    ctx.fillText(
      'قد أتمّ الامتحان الإلكتروني التجريبي بنجاح وحقق النتائج التالية:',
      W / 2,
      386
    );

    // 3 بطاقات رئيسية (الدرجة / النسبة / التقدير)
    const kpis = [
      { label: 'التقدير العام', value: res.gradeLabel, color: '#1b5e7a' },
      { label: 'النسبة المئوية', value: `${res.percentage}%`, color: '#157f5c', mono: true },
      {
        label: 'الدرجة النهائية',
        value: `${res.earnedMarks} / ${res.totalMarks}`,
        color: '#1b5e7a',
        mono: true,
      },
    ];
    const kpiW = 340;
    const kpiGap = 36;
    const kpiStartX = (W - (kpiW * 3 + kpiGap * 2)) / 2;

    kpis.forEach((k, idx) => {
      const x = kpiStartX + idx * (kpiW + kpiGap);
      const y = 420;
      ctx.fillStyle = '#f8fafc';
      ctx.strokeStyle = '#dce5ef';
      ctx.lineWidth = 2;
      drawRoundRect(x, y, kpiW, 126, 14);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#6e8096';
      ctx.font = `700 20px ${fontAr}`;
      ctx.fillText(k.label, x + kpiW / 2, y + 38);

      ctx.fillStyle = k.color;
      ctx.font = k.mono ? `700 42px ${fontMono}` : `800 38px ${fontAr}`;
      ctx.fillText(k.value, x + kpiW / 2, y + 88);
    });

    // تفصيل الأهداف التقويمية (AO1 / AO2 / AO3)
    ctx.fillStyle = '#172638';
    ctx.font = `800 22px ${fontAr}`;
    ctx.fillText('تفصيل الأداء حسب الأهداف التقويمية', W / 2, 588);

    const objW = 340;
    res.objectiveStats.forEach((obj, idx) => {
      const x = kpiStartX + (2 - idx) * (objW + kpiGap);
      const y = 614;
      const pct = obj.total > 0 ? Math.round((obj.earned / obj.total) * 100) : 0;

      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#c5d3e3';
      ctx.lineWidth = 1.5;
      drawRoundRect(x, y, objW, 92, 12);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#1b5e7a';
      ctx.font = `700 20px ${fontAr}`;
      ctx.fillText(`${obj.name} (${obj.code})`, x + objW / 2, y + 30);

      ctx.fillStyle = '#157f5c';
      ctx.font = `700 24px ${fontMono}`;
      ctx.fillText(`${obj.earned} / ${obj.total}  (${pct}%)`, x + objW / 2, y + 65);
    });

    // تفصيل الوحدات الرئيسية
    const unitSummaryText = res.mainUnitStats
      .map((u) => `${u.unit}: ${u.earned} من ${u.total}`)
      .join('   •   ');
    ctx.fillStyle = '#f2f6fa';
    ctx.strokeStyle = '#dce5ef';
    drawRoundRect(160, 734, W - 320, 56, 12);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#172638';
    ctx.font = `700 21px ${fontAr}`;
    ctx.fillText(`الوحدات الدراسية:   ${unitSummaryText}`, W / 2, 763);

    // تذييل التاريخ وختم الإنجاز
    const dateStr = formatIsoLocalDateTime(state.submittedAt);
    ctx.fillStyle = '#6e8096';
    ctx.font = `600 19px ${fontAr}`;
    ctx.fillText(`تاريخ ووقت التسليم: ${dateStr}`, W / 2 + 120, 868);
    ctx.fillText('منصة الامتحان الإلكتروني التجريبي • تقنية المعلومات (12)', W / 2 + 120, 902);

    // ختم ذهبي دائري
    const sealX = 215;
    const sealY = 876;
    ctx.beginPath();
    ctx.arc(sealX, sealY, 52, 0, Math.PI * 2);
    ctx.fillStyle = '#fef6e7';
    ctx.fill();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = '#c99a3b';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(sealX, sealY, 43, 0, Math.PI * 2);
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = '#9a6b11';
    ctx.font = `800 20px ${fontAr}`;
    ctx.fillText('إنجاز', sealX, sealY - 10);
    ctx.font = `700 18px ${fontMono}`;
    ctx.fillText(`${res.percentage}%`, sealX, sealY + 18);

    // تنزيل الصورة
    const safeFileName = state.studentName.replace(/\s+/g, '_');
    const link = document.createElement('a');
    link.download = `شهادة_إنجاز_${safeFileName}.png`;
    link.href = canvas.toDataURL('image/png');
    document.body.appendChild(link);
    link.click();
    link.remove();

    showToast('تم تحميل صورة شهادة الإنجاز بنجاح.');
  }

  /**
   * إرسال تلقائي لنتيجة الطالب إلى Google Sheets (ورقة result) عند تفعيل GOOGLE_SHEET_WEBHOOK_URL
   */
  async function sendResultToGoogleSheet(result) {
    const url = typeof GOOGLE_SHEET_WEBHOOK_URL === 'string' ? GOOGLE_SHEET_WEBHOOK_URL.trim() : '';
    if (!url || !/^https?:\/\//i.test(url)) {
      if (dom.webhookStatusBanner) dom.webhookStatusBanner.classList.add('hidden');
      return;
    }

    const submittedAtFormatted = formatIsoLocalDateTime(state.submittedAt);
    const objectivesObj = {};
    result.objectiveStats.forEach((o) => {
      objectivesObj[o.code] = `${o.earned}/${o.total}`;
    });
    const unitsObj = {};
    result.mainUnitStats.forEach((u) => {
      unitsObj[u.unit] = `${u.earned}/${u.total}`;
    });

    const payload = {
      sheetName: 'result',
      studentName: state.studentName,
      score: result.earnedMarks,
      totalMarks: result.totalMarks,
      percentage: result.percentage,
      grade: result.gradeLabel,
      submittedAt: submittedAtFormatted,
      autoSubmitted: state.autoSubmitted,
      objectives: objectivesObj,
      units: unitsObj,
      tsvRow: buildTsvRecordRow(state.studentName, result.earnedMarks, state.submittedAt),
    };

    if (dom.webhookStatusBanner) {
      dom.webhookStatusBanner.className = 'alert-box alert-info no-print';
      dom.webhookStatusIcon.textContent = '☁️';
      dom.webhookStatusText.textContent =
        'جاري إرسال النتيجة تلقائياً إلى ورقة result في Google Sheets...';
    }

    try {
      await fetch(url, {
        method: 'POST',
        mode: 'no-cors',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload),
      });

      if (dom.webhookStatusBanner) {
        dom.webhookStatusBanner.className = 'alert-box alert-info no-print';
        dom.webhookStatusIcon.textContent = '✅';
        dom.webhookStatusText.textContent =
          'تم إرسال درجة الطالب تلقائياً إلى ورقة result في Google Sheets بنجاح.';
      }
    } catch (err) {
      if (dom.webhookStatusBanner) {
        dom.webhookStatusBanner.className = 'alert-box alert-warning no-print';
        dom.webhookStatusIcon.textContent = '⚠️';
        dom.webhookStatusText.textContent =
          'تعذّر الإرسال التلقائي إلى Google Sheets (تحقق من الاتصال بالإنترنت)، ويمكنك استخدام زر «نسخ النتيجة للرصد في السجل».';
      }
    }
  }

  function renderReviewList(details, filter) {
    dom.reviewList.innerHTML = '';

    const items = details.filter((item) => {
      if (filter === 'all') return true;
      if (filter === 'wrong') return item.status === 'wrong' || item.status === 'partial';
      return item.status === filter;
    });

    if (items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'review-card';
      empty.textContent = 'لا توجد أسئلة ضمن هذا التصنيف.';
      dom.reviewList.appendChild(empty);
      return;
    }

    items.forEach((item) => {
      const { number, question, earned, maxMarks, status } = item;
      const card = document.createElement('article');
      card.className = `review-card is-${status}`;

      const statusLabelMap = {
        correct: { text: `إجابة صحيحة ✓ (${earned}/${maxMarks})`, cls: 'status-correct' },
        partial: { text: `درجة جزئية (${earned}/${maxMarks})`, cls: 'status-partial' },
        wrong: { text: `إجابة خاطئة ✕ (0/${maxMarks})`, cls: 'status-wrong' },
        unanswered: { text: `لم يُجب عنه (0/${maxMarks})`, cls: 'status-unanswered' },
      };
      const st = statusLabelMap[status];

      card.innerHTML = `
        <div class="review-card-top">
          <div class="question-badges">
            <span class="q-badge q-badge-primary">السؤال ${number}</span>
            <span class="q-badge q-badge-neutral">${escapeHtml(question.unit)}</span>
            ${
              question.objective
                ? `<span class="q-badge q-badge-objective">${escapeHtml(question.objective)}</span>`
                : ''
            }
            <span class="q-badge q-badge-soft">${formatMarksArabic(maxMarks)}</span>
          </div>
          <span class="review-status-pill ${st.cls}">${st.text}</span>
        </div>
        <h3 class="review-question-title">${formatRichText(question.question)}</h3>
      `;

      if (question.code && question.code.trim()) {
        const codeWrap = document.createElement('div');
        codeWrap.className = 'code-wrapper';
        const header = document.createElement('div');
        header.className = 'code-header';
        header.innerHTML = `<span class="code-lang" dir="ltr">${escapeHtml(
          question.codeLang || 'CODE'
        )}</span><span class="code-dir-tag">نص برمجي (LTR)</span>`;
        const pre = document.createElement('pre');
        pre.className = 'code-block';
        pre.setAttribute('dir', 'ltr');
        const codeEl = document.createElement('code');
        codeEl.textContent = question.code;
        pre.appendChild(codeEl);
        codeWrap.appendChild(header);
        codeWrap.appendChild(pre);
        card.appendChild(codeWrap);
      }

      if (question.type === 'matching') {
        appendMatchingReview(card, item);
      } else if (question.type === 'short_answer') {
        appendShortAnswerReview(card, item);
      } else if (question.type === 'scenario') {
        appendScenarioReview(card, item);
      } else if (question.type === 'long_answer') {
        appendLongAnswerReview(card, item);
      } else {
        appendMcqReview(card, item);
      }

      if (question.explanation) {
        const exp = document.createElement('div');
        exp.className = 'review-explanation';
        exp.innerHTML = `<strong>التوضيح:</strong> ${formatRichText(question.explanation)}`;
        card.appendChild(exp);
      }

      dom.reviewList.appendChild(card);
    });
  }

  function appendMcqReview(card, item) {
    const { question, status } = item;
    const userOpt = question.options.find((o) => o.id === item.userOptionId);
    const correctOpt = question.options.find((o) => o.id === question.correctOptionId);

    const userBoxClass =
      status === 'correct' ? 'correct-highlight' : status === 'wrong' ? 'wrong-highlight' : '';

    const answersGrid = document.createElement('div');
    answersGrid.className = 'review-answers-grid';
    answersGrid.innerHTML = `
      <div class="review-answer-box ${userBoxClass}">
        <strong>إجابتك:</strong>
        <div>${userOpt ? formatRichText(userOpt.text) : 'لم يتم اختيار إجابة'}</div>
      </div>
      <div class="review-answer-box correct-highlight">
        <strong>الإجابة الصحيحة:</strong>
        <div>${correctOpt ? formatRichText(correctOpt.text) : '--'}</div>
      </div>
    `;
    card.appendChild(answersGrid);
  }

  function appendMatchingReview(card, item) {
    const { question } = item;
    const targetById = new Map(question.targets.map((t) => [t.id, t]));
    const list = document.createElement('div');
    list.className = 'review-matching-list';

    item.pairResults.forEach(({ pair, userTargetId, pairStatus }, pIdx) => {
      const userTarget = userTargetId ? targetById.get(userTargetId) : null;
      const correctTarget = targetById.get(pair.correctTargetId);
      const rowCls =
        pairStatus === 'correct'
          ? 'match-ok'
          : pairStatus === 'wrong'
          ? 'match-bad'
          : 'match-empty';

      const row = document.createElement('div');
      row.className = `review-match-row ${rowCls}`;
      row.innerHTML = `
        <div class="review-match-cell">
          <strong>التطبيق ${pIdx + 1}:</strong>
          <div>${formatRichText(pair.prompt)}</div>
        </div>
        <div class="review-match-cell">
          <strong>اختيارك:</strong>
          <div>${
            userTarget
              ? `<span class="ltr-text">${escapeHtml(userTarget.labelEn)}</span> (${escapeHtml(
                  userTarget.labelAr
                )})`
              : 'لم يتم الربط'
          }</div>
        </div>
        <div class="review-match-cell">
          <strong>القطاع الصحيح:</strong>
          <div><span class="ltr-text">${escapeHtml(
            correctTarget.labelEn
          )}</span> (${escapeHtml(correctTarget.labelAr)})</div>
        </div>
      `;
      list.appendChild(row);
    });

    card.appendChild(list);
  }

  function appendShortAnswerReview(card, item) {
    const { question } = item;

    if (question.gradingMode === 'code_rubric') {
      const studentBox = document.createElement('div');
      studentBox.className = `review-answer-box ${
        item.status === 'correct'
          ? 'correct-highlight'
          : item.status === 'wrong'
          ? 'wrong-highlight'
          : ''
      }`;
      studentBox.style.marginBottom = '0.75rem';
      studentBox.innerHTML = `
        <strong>إجابتك البرمجية:</strong>
        <div dir="ltr" style="font-family: var(--font-mono); text-align: left;">${
          item.rawCode ? escapeHtml(item.rawCode) : 'لم يتم إدخال إجابة'
        }</div>
      `;
      card.appendChild(studentBox);

      const checklist = document.createElement('div');
      checklist.className = 'rubric-checklist';
      item.criteriaResults.forEach(({ criterion, passed, earned }) => {
        const row = document.createElement('div');
        row.className = `rubric-item ${passed ? 'passed' : 'missed'}`;
        row.innerHTML = `
          <span>${passed ? '✓' : '✕'} ${escapeHtml(criterion.label)}</span>
          <span class="rubric-mark-tag">${earned}/${criterion.marks}</span>
        `;
        checklist.appendChild(row);
      });
      card.appendChild(checklist);
    } else {
      const list = document.createElement('div');
      list.className = 'review-matching-list';
      item.fieldResults.forEach((fr) => {
        const rowCls =
          fr.status === 'correct'
            ? 'match-ok'
            : fr.status === 'unanswered'
            ? 'match-empty'
            : 'match-bad';
        const row = document.createElement('div');
        row.className = `review-match-row ${rowCls}`;
        row.innerHTML = `
          <div class="review-match-cell">
            <strong>${escapeHtml(fr.field.label)}</strong>
            <div>${fr.rawVal ? escapeHtml(fr.rawVal) : 'لم يتم إدخال إجابة'}</div>
          </div>
          <div class="review-match-cell">
            <strong>نتيجة التصحيح الذكي:</strong>
            <div>${escapeHtml(fr.note)}</div>
          </div>
          <div class="review-match-cell">
            <strong>الدرجة:</strong>
            <div>${fr.earned} / ${fr.maxMarks}</div>
          </div>
        `;
        list.appendChild(row);
      });
      card.appendChild(list);
    }

    if (question.modelAnswer) {
      const modelBox = document.createElement('div');
      modelBox.className = 'model-answer-box';
      modelBox.innerHTML = `
        <strong>الإجابة النموذجية المعتمدة:</strong>
        <div>${formatRichText(question.modelAnswer)}</div>
      `;
      card.appendChild(modelBox);
    }
  }

  function appendScenarioReview(card, item) {
    const { question } = item;

    const scenarioMini = document.createElement('div');
    scenarioMini.className = 'scenario-box';
    scenarioMini.style.marginBottom = '0.9rem';
    scenarioMini.innerHTML = `
      <div class="scenario-box-header">
        <span aria-hidden="true">📘</span>
        <h4 class="scenario-box-title">${escapeHtml(question.scenarioTitle || 'السيناريو')}</h4>
      </div>
      <p class="scenario-box-text">${formatRichText(question.scenarioText)}</p>
    `;
    card.appendChild(scenarioMini);

    item.subResults.forEach((sr) => {
      const subBox = document.createElement('div');
      subBox.className = 'review-scenario-sub';

      const pillClass =
        sr.status === 'correct'
          ? 'status-correct'
          : sr.status === 'partial'
          ? 'status-partial'
          : sr.status === 'unanswered'
          ? 'status-unanswered'
          : 'status-wrong';

      subBox.innerHTML = `
        <div class="review-scenario-sub-top">
          <strong class="scenario-sub-title">${escapeHtml(sr.subQuestion.label)}</strong>
          <span class="review-status-pill ${pillClass}">${sr.earned} / ${sr.maxMarks}</span>
        </div>
        <p class="scenario-sub-prompt">${formatRichText(sr.subQuestion.prompt)}</p>
        <div class="review-student-essay"><strong>إجابتك: </strong>${
          sr.rawText ? escapeHtml(sr.rawText) : 'لم يتم إدخال إجابة'
        }</div>
      `;

      const checklist = document.createElement('div');
      checklist.className = 'rubric-checklist';
      sr.criteriaResults.forEach(({ criterion, passed, earned }) => {
        const row = document.createElement('div');
        row.className = `rubric-item ${passed ? 'passed' : 'missed'}`;
        row.innerHTML = `
          <span>${passed ? '✓' : '✕'} ${escapeHtml(criterion.label)}</span>
          <span class="rubric-mark-tag">${earned}/${criterion.marks}</span>
        `;
        checklist.appendChild(row);
      });
      subBox.appendChild(checklist);

      if (sr.subQuestion.modelAnswer) {
        const modelBox = document.createElement('div');
        modelBox.className = 'model-answer-box';
        modelBox.style.marginBottom = '0';
        modelBox.innerHTML = `
          <strong>الإجابة النموذجية (دليل التصحيح الوزاري) للمقارنة:</strong>
          <div>${formatRichText(sr.subQuestion.modelAnswer)}</div>
        `;
        subBox.appendChild(modelBox);
      }

      card.appendChild(subBox);
    });
  }

  function appendLongAnswerReview(card, item) {
    const { question } = item;

    const studentEssay = document.createElement('div');
    studentEssay.className = 'review-student-essay';
    studentEssay.innerHTML = `<strong>إجابتك المكتوبة (${item.wordCount} كلمة):</strong>\n${
      item.rawText ? escapeHtml(item.rawText) : 'لم يتم إدخال إجابة'
    }`;
    card.appendChild(studentEssay);

    // شريط ملخص الدرجات حسب الأهداف التقويمية (AO1 / AO2 / AO3)
    const aoStrip = document.createElement('div');
    aoStrip.className = 'ao-summary-strip';
    item.aoBreakdown.forEach((b) => {
      const cls =
        b.earned === b.max ? 'ao-full' : b.earned > 0 ? 'ao-part' : 'ao-zero';
      const tile = document.createElement('div');
      tile.className = `ao-score-tile ${cls}`;
      tile.innerHTML = `
        <span><span class="ao-badge ao-badge-${escapeHtml(b.code.toLowerCase())}">${escapeHtml(
        b.code
      )}</span> ${escapeHtml(b.label)}</span>
        <span dir="ltr">${b.earned} / ${b.max}</span>
      `;
      aoStrip.appendChild(tile);
    });
    card.appendChild(aoStrip);

    // تفصيل كل معيار
    const checklist = document.createElement('div');
    checklist.className = 'rubric-checklist';
    item.criteriaResults.forEach(({ criterion, passed, earned }) => {
      const row = document.createElement('div');
      row.className = `rubric-item ${passed ? 'passed' : 'missed'}`;
      const aoTag = criterion.ao
        ? `<span class="ao-badge ao-badge-${escapeHtml(criterion.ao.toLowerCase())}">${escapeHtml(
            criterion.ao
          )}</span> `
        : '';
      row.innerHTML = `
        <span>${passed ? '✓' : '✕'} ${aoTag}${escapeHtml(criterion.label)}</span>
        <span class="rubric-mark-tag">${earned}/${criterion.marks}</span>
      `;
      checklist.appendChild(row);
    });
    card.appendChild(checklist);

    if (question.modelAnswer) {
      const modelBox = document.createElement('div');
      modelBox.className = 'model-answer-box';
      modelBox.innerHTML = `
        <strong>الإجابة النموذجية الكاملة (دليل التصحيح الوزاري):</strong>
        <div class="model-answer-pre">${formatRichText(question.modelAnswer)}</div>
      `;
      card.appendChild(modelBox);
    }
  }

  function returnToLoginGate() {
    stopCountdownTimer();
    dom.resultsScreen.classList.add('hidden');
    dom.examScreen.classList.add('hidden');
    dom.loginScreen.classList.remove('hidden');
    dom.studentInput.value = '';
    hideLoginError();
    dom.resumeNotice.classList.add('hidden');
    dom.studentInput.focus();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // ==================== ربط الأحداث وتهيئة التطبيق ====================

  function bindEvents() {
    dom.loginForm.addEventListener('submit', handleLoginSubmit);

    dom.studentInput.addEventListener('input', () => {
      hideLoginError();
      updateResumeHint(dom.studentInput.value);
      if (dropdownOpen) {
        renderDropdownOptions(dom.studentInput.value);
      }
    });

    dom.studentInput.addEventListener('keydown', (e) => {
      if (!dropdownOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        openDropdown();
        return;
      }
      if (!dropdownOpen) return;

      const options = dom.dropdownList.querySelectorAll('.combobox-option');
      if (options.length === 0) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        activeOptionIdx = (activeOptionIdx + 1) % options.length;
        updateActiveDropdownOption(options);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        activeOptionIdx = (activeOptionIdx - 1 + options.length) % options.length;
        updateActiveDropdownOption(options);
      } else if (e.key === 'Enter' && activeOptionIdx >= 0) {
        e.preventDefault();
        const chosen = options[activeOptionIdx].dataset.value;
        dom.studentInput.value = chosen;
        hideLoginError();
        updateResumeHint(chosen);
        closeDropdown();
      } else if (e.key === 'Escape') {
        closeDropdown();
      }
    });

    dom.toggleDropdownBtn.addEventListener('click', () => {
      if (dropdownOpen) {
        closeDropdown();
      } else {
        openDropdown();
        dom.studentInput.focus();
      }
    });

    document.addEventListener('click', (e) => {
      if (!e.target.closest('.combobox-container')) {
        closeDropdown();
      }
    });

    dom.themeToggleLogin.addEventListener('click', toggleTheme);
    dom.themeToggleExam.addEventListener('click', toggleTheme);

    dom.prevBtn.addEventListener('click', () => goToQuestion(state.currentIndex - 1));
    dom.nextBtn.addEventListener('click', () => goToQuestion(state.currentIndex + 1));
    dom.clearAnswerBtn.addEventListener('click', clearCurrentAnswer);
    dom.flagBtn.addEventListener('click', toggleFlagCurrentQuestion);

    dom.topbarSubmitBtn.addEventListener('click', openSubmitModal);
    dom.sidebarSubmitBtn.addEventListener('click', () => {
      closeMobileSidebar();
      openSubmitModal();
    });
    dom.finishExamBtn.addEventListener('click', openSubmitModal);

    dom.cancelSubmitBtn.addEventListener('click', closeSubmitModal);
    dom.confirmSubmitBtn.addEventListener('click', () => submitExam({ autoSubmitted: false }));
    dom.submitModal.addEventListener('click', (e) => {
      if (e.target === dom.submitModal) closeSubmitModal();
    });

    dom.mobileMapToggle.addEventListener('click', openMobileSidebar);
    dom.closeSidebarBtn.addEventListener('click', closeMobileSidebar);
    dom.sidebarBackdrop.addEventListener('click', closeMobileSidebar);

    dom.copyTsvBtn.addEventListener('click', copyResultTsv);
    dom.downloadCertificateBtn.addEventListener('click', downloadCertificatePng);
    dom.printResultBtn.addEventListener('click', () => window.print());
    dom.retakeExamBtn.addEventListener('click', () => {
      if (state.studentName) {
        startExamForStudent(state.studentName, true);
      }
    });
    dom.logoutBtn.addEventListener('click', returnToLoginGate);

    dom.filterChips.forEach((chip) => {
      chip.addEventListener('click', () => {
        const filter = chip.dataset.filter;
        state.reviewFilter = filter;
        dom.filterChips.forEach((c) => c.classList.toggle('active', c === chip));
        if (state.lastGradingResult) {
          renderReviewList(state.lastGradingResult.details, filter);
        }
      });
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (!dom.submitModal.classList.contains('hidden')) {
          closeSubmitModal();
        }
        closeMobileSidebar();
      }
    });

    window.addEventListener('beforeunload', (e) => {
      if (state.studentName && !state.submitted) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
  }

  function updateActiveDropdownOption(options) {
    options.forEach((opt, i) => {
      opt.classList.toggle('active', i === activeOptionIdx);
      if (i === activeOptionIdx) {
        opt.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  function init() {
    dom.metaDuration.textContent = `${EXAM_CONFIG.durationMinutes} دقيقة (ساعتان)`;
    dom.metaQuestionsCount.textContent = `${EXAM_QUESTIONS.length} سؤالاً`;
    dom.metaTotalMarks.textContent = `${getTotalMarks()} درجة`;

    let savedTheme = 'light';
    try {
      savedTheme = localStorage.getItem(THEME_STORAGE_KEY) || 'light';
    } catch (err) {
      savedTheme = 'light';
    }
    applyTheme(savedTheme);

    bindEvents();
  }

  // إتاحة واجهة محرك التصحيح الذكي للاختبار والتحقق
  if (typeof window !== 'undefined') {
    window.ICTExamGrader = {
      normalizeArabicName,
      normalizeAnswerText,
      normalizeCodeInput,
      buildTsvRecordRow,
      evaluateSingleQuestion,
      evaluateExamForAnswers,
      GOOGLE_SHEET_WEBHOOK_URL,
    };
  }

  document.addEventListener('DOMContentLoaded', init);
})();
