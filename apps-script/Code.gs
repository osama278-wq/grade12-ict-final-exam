/**
 * ============================================================================
 *  Code.gs — مستقبِل نتائج الامتحان التجريبي (تقنية المعلومات — الصف الثاني عشر)
 *
 *  يكتب كل محاولة يسلّمها الطالب في ثلاث أوراق داخل ملف Google Sheets:
 *    1) «المحاولات»        : صف واحد لكل محاولة (الدرجات والتوزيعات ودرجة كل مفردة)
 *    2) «تفاصيل الإجابات»  : صف لكل مفردة في كل محاولة (إجابة الطالب، النموذجية، ما أنجزه، ما فاته)
 *    3) «ملخص الطلبة»      : يُعاد بناؤه تلقائياً بعد كل تسليم (عدد المحاولات، الأعلى، الأخير، المتوسط)
 *
 *  خطوات التشغيل (مرة واحدة):
 *    1. افتح ملف جوجل شيت ← Extensions (الإضافات) ← Apps Script.
 *    2. احذف أي كود موجود والصق هذا الملف كاملاً ثم احفظ.
 *    3. من القائمة العلوية اختر الدالة setup واضغط Run، ووافق على الأذونات.
 *    4. Deploy ← New deployment ← النوع Web app:
 *         Execute as: Me    |    Who has access: Anyone
 *    5. انسخ رابط Web app (ينتهي بـ /exec) والصقه في js/config.js داخل sheetsEndpoint.
 *    عند تعديل هذا الكود لاحقاً: Deploy ← Manage deployments ← Edit ← Version: New version.
 * ============================================================================
 */

const SPREADSHEET_ID = '1c1Tvn8V1fi6B9D7p9KC4AhcFewvD4hsReWM-KVwdmiM';
const SHARED_TOKEN = 'ICT12-TAJHEEZ-2026'; // يجب أن يطابق sheetsToken في js/config.js
const ITEM_COUNT = 24;
// حسابات تجريبية للمعلم: تُتجاهل نتائجها حتى لو وصلت إلى هنا
const TEST_ACCOUNTS = ['teachert-test'];

const SHEETS = {
  attempts: 'المحاولات',
  details: 'تفاصيل الإجابات',
  summary: 'ملخص الطلبة',
};

const ATTEMPT_HEADERS = [
  'الطابع الزمني', 'اسم الطالب', 'رقم المحاولة', 'معرّف المحاولة',
  'بدء الامتحان', 'وقت التسليم', 'المدة (دقيقة)', 'طريقة التسليم',
  'الدرجة الكلية', 'من', 'النسبة %', 'التقدير',
  'السؤال الأول (8)', 'السؤال الثاني أ (24)', 'السؤال الثاني ب (8)',
  'إدارة المشاريع (14)', 'التحول الرقمي (26)',
  'التذكر والفهم (20)', 'التطبيق المعرفي (12)', 'الاستدلال (8)',
  'صحيحة', 'جزئية', 'خاطئة', 'غير مُجابة', 'تحتاج مراجعة', 'مرات مغادرة الصفحة',
].concat(Array.from({ length: ITEM_COUNT }, (_, i) => 'م' + (i + 1)))
 .concat(['الجهاز / المتصفح']);

const DETAIL_HEADERS = [
  'الطابع الزمني', 'اسم الطالب', 'رقم المحاولة', 'معرّف المحاولة',
  'المفردة', 'السؤال', 'النمط', 'نوع المفردة', 'الوحدة', 'هدف التقويم',
  'الدرجة المستحقة', 'الدرجة العظمى', 'الحالة', 'تحتاج مراجعة',
  'إجابة الطالب', 'الإجابة النموذجية', 'ما أنجزه', 'ما فاته',
  'درجة المعلم بعد المراجعة', 'ملاحظة المعلم',
];

const SUMMARY_HEADERS = [
  'اسم الطالب', 'عدد المحاولات', 'أعلى درجة', 'آخر درجة', 'متوسط الدرجات',
  'أعلى نسبة %', 'آخر تقدير', 'تاريخ آخر محاولة', 'مفردات تحتاج مراجعة (آخر محاولة)',
];

const STATUS_COLORS = {
  'صحيحة': '#e3f3ea',
  'جزئية': '#fbf0dc',
  'خاطئة': '#fbe7e5',
  'غير مُجابة': '#efefef',
};

// ---------------------------------------------------------------- نقاط الدخول
function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(25000);
    const data = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (data.token !== SHARED_TOKEN) return json_({ ok: false, error: 'رمز الربط غير صحيح' });
    if (data.testMode === true || TEST_ACCOUNTS.indexOf(String(data.student || '').trim()) !== -1) {
      return json_({ ok: true, ignored: true, reason: 'حساب تجريبي — لا يُرصد' });
    }
    if (!data.attemptId || !data.student || !Array.isArray(data.items)) return json_({ ok: false, error: 'بيانات المحاولة ناقصة' });

    const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
    const sh = ensureSheets_(ss);

    // منع التكرار: إعادة الإرسال بنفس المعرّف لا تُنشئ صفاً جديداً
    const dup = sh.attempts.getRange('D:D').createTextFinder(data.attemptId).matchEntireCell(true).findNext();
    if (dup) {
      const attemptNo = sh.attempts.getRange(dup.getRow(), 3).getValue();
      return json_({ ok: true, duplicate: true, attemptNo: attemptNo });
    }

    const attemptNo = countAttempts_(sh.attempts, data.student) + 1;
    const now = new Date();
    writeAttempt_(sh.attempts, data, attemptNo, now);
    writeDetails_(sh.details, data, attemptNo, now);
    rebuildSummary_(sh.attempts, sh.summary);

    return json_({ ok: true, attemptNo: attemptNo });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    try { lock.releaseLock(); } catch (e2) { /* */ }
  }
}

function doGet() {
  return json_({ ok: true, service: 'ICT12 exam results receiver', time: new Date().toISOString() });
}

/** شغّل هذه الدالة مرة واحدة يدوياً لإنشاء الأوراق ومنح الأذونات */
function setup() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  ensureSheets_(ss);
  Logger.log('تم تجهيز الأوراق: ' + Object.values(SHEETS).join('، '));
}

// ---------------------------------------------------------------- الكتابة
function writeAttempt_(sheet, d, attemptNo, now) {
  const scores = {};
  d.items.forEach(function (it) { scores[it.no] = Number(it.earned) || 0; });
  const c = d.counts || {};
  const row = [
    now, d.student, attemptNo, d.attemptId,
    toDate_(d.startedAt), toDate_(d.submittedAt), round_((Number(d.durationSec) || 0) / 60, 1),
    d.autoSubmitted ? 'تلقائي (انتهاء الوقت)' : 'يدوي',
    num_(d.total), num_(d.max), num_(d.pct), (d.gradeLetter || '') + ' — ' + (d.gradeLabel || ''),
    num_(d.byPart && d.byPart.Q1), num_(d.byPart && d.byPart.Q2A), num_(d.byPart && d.byPart.Q2B),
    num_(d.byUnit && d.byUnit.pm), num_(d.byUnit && d.byUnit.dt),
    num_(d.byAo && d.byAo.K), num_(d.byAo && d.byAo.A), num_(d.byAo && d.byAo.R),
    num_(c.correct), num_(c.partial), num_(c.wrong), num_(c.unanswered), num_(c.review), num_(d.focusLost),
  ];
  for (let i = 1; i <= ITEM_COUNT; i++) row.push(scores[i] !== undefined ? scores[i] : '');
  row.push(String(d.userAgent || '').slice(0, 180));

  const r = sheet.getLastRow() + 1;
  sheet.getRange(r, 1, 1, row.length).setValues([row]);
  sheet.getRange(r, 1).setNumberFormat('yyyy-mm-dd hh:mm');
  sheet.getRange(r, 5, 1, 2).setNumberFormat('yyyy-mm-dd hh:mm');
  const pct = Number(d.pct) || 0;
  sheet.getRange(r, 9, 1, 4).setBackground(pct >= 80 ? '#e3f3ea' : pct >= 50 ? '#eef3f8' : '#fbe7e5').setFontWeight('bold');
}

function writeDetails_(sheet, d, attemptNo, now) {
  const rows = d.items.map(function (it) {
    return [
      now, d.student, attemptNo, d.attemptId,
      it.no, it.part, it.group, it.type, it.unit, it.ao,
      num_(it.earned), num_(it.max), it.status, it.review ? 'نعم' : '',
      it.answer || '', it.model || '', it.achieved || '', it.missed || '',
      '', '',
    ];
  });
  if (!rows.length) return;
  const start = sheet.getLastRow() + 1;
  sheet.getRange(start, 1, rows.length, DETAIL_HEADERS.length).setValues(rows);
  sheet.getRange(start, 1, rows.length, 1).setNumberFormat('yyyy-mm-dd hh:mm');
  sheet.getRange(start, 15, rows.length, 4).setWrap(true).setVerticalAlignment('top');

  // تلوين عمود الحالة وتمييز ما يحتاج مراجعة (دفعة واحدة)
  const statusBg = rows.map(function (r) { return [STATUS_COLORS[r[12]] || '#ffffff']; });
  sheet.getRange(start, 13, rows.length, 1).setBackgrounds(statusBg);
  const reviewBg = rows.map(function (r) { return [r[13] ? '#fdeedd' : '#ffffff']; });
  sheet.getRange(start, 14, rows.length, 1).setBackgrounds(reviewBg);
  // فاصل بصري بين المحاولات
  sheet.getRange(start, 1, 1, DETAIL_HEADERS.length).setBorder(true, null, null, null, null, null, '#0f3b5c', SpreadsheetApp.BorderStyle.SOLID_MEDIUM);
}

function rebuildSummary_(attempts, summary) {
  const last = attempts.getLastRow();
  const out = [];
  if (last >= 2) {
    const values = attempts.getRange(2, 1, last - 1, 25).getValues();
    const byStudent = {};
    values.forEach(function (r) {
      const name = r[1];
      if (!name) return;
      const s = byStudent[name] || (byStudent[name] = { n: 0, best: -1, bestPct: 0, sum: 0, last: null });
      s.n++;
      s.sum += Number(r[8]) || 0;
      if ((Number(r[8]) || 0) > s.best) s.best = Number(r[8]) || 0;
      if ((Number(r[10]) || 0) > s.bestPct) s.bestPct = Number(r[10]) || 0;
      if (!s.last || r[0] >= s.last.time) s.last = { time: r[0], score: Number(r[8]) || 0, grade: r[11], review: r[24] };
    });
    Object.keys(byStudent).sort().forEach(function (name) {
      const s = byStudent[name];
      out.push([name, s.n, s.best, s.last.score, round_(s.sum / s.n, 2), s.bestPct, s.last.grade, s.last.time, s.last.review]);
    });
  }
  const maxRows = Math.max(summary.getLastRow() - 1, 0);
  if (maxRows) summary.getRange(2, 1, maxRows, SUMMARY_HEADERS.length).clearContent();
  if (out.length) {
    summary.getRange(2, 1, out.length, SUMMARY_HEADERS.length).setValues(out);
    summary.getRange(2, 8, out.length, 1).setNumberFormat('yyyy-mm-dd hh:mm');
  }
}

// ---------------------------------------------------------------- التجهيز
function ensureSheets_(ss) {
  return {
    attempts: ensureSheet_(ss, SHEETS.attempts, ATTEMPT_HEADERS, { 2: 200, 4: 210, 12: 120, 26: 90 }),
    details: ensureSheet_(ss, SHEETS.details, DETAIL_HEADERS, { 2: 190, 4: 200, 6: 210, 7: 190, 15: 320, 16: 320, 17: 260, 18: 320, 19: 150, 20: 220 }),
    summary: ensureSheet_(ss, SHEETS.summary, SUMMARY_HEADERS, { 1: 220, 7: 140, 8: 150, 9: 170 }),
  };
}

function ensureSheet_(ss, name, headers, widths) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  const head = sheet.getRange(1, 1, 1, headers.length);
  const current = head.getValues()[0];
  const same = headers.every(function (h, i) { return current[i] === h; });
  if (!same) {
    head.setValues([headers]);
    head.setFontWeight('bold').setFontColor('#ffffff').setBackground('#0f3b5c')
        .setHorizontalAlignment('center').setVerticalAlignment('middle').setWrap(true);
    sheet.setFrozenRows(1);
    sheet.setRightToLeft(true);
    sheet.setRowHeight(1, 42);
    Object.keys(widths || {}).forEach(function (col) { sheet.setColumnWidth(Number(col), widths[col]); });
  }
  return sheet;
}

// ---------------------------------------------------------------- أدوات
function countAttempts_(sheet, student) {
  const last = sheet.getLastRow();
  if (last < 2) return 0;
  const names = sheet.getRange(2, 2, last - 1, 1).getValues();
  let n = 0;
  for (let i = 0; i < names.length; i++) if (names[i][0] === student) n++;
  return n;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
function toDate_(iso) {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? '' : d;
}
function num_(x) {
  const n = Number(x);
  return isNaN(n) ? '' : n;
}
function round_(x, p) {
  const f = Math.pow(10, p);
  return Math.round(x * f) / f;
}
