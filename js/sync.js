/**
 * ============================================================================
 *  sync.js — إرسال المحاولات إلى Google Sheets مع صندوق صادر (Outbox)
 *  - كل محاولة تُحفظ أولاً في localStorage ثم تُرسل.
 *  - عند فشل الاتصال تبقى في الصندوق ويُعاد إرسالها تلقائياً عند فتح المنصة لاحقاً.
 *  - الخادم (Code.gs) يتجاهل المحاولة المكررة بنفس attemptId، لذا الإعادة آمنة.
 * ============================================================================
 */
(function () {
  const OUTBOX_KEY = 'ict12.outbox.v1';

  function readOutbox() {
    try {
      return JSON.parse(localStorage.getItem(OUTBOX_KEY) || '[]');
    } catch (e) {
      return [];
    }
  }
  function writeOutbox(list) {
    try {
      localStorage.setItem(OUTBOX_KEY, JSON.stringify(list));
    } catch (e) { /* التخزين ممتلئ أو غير متاح */ }
  }
  function enqueue(payload) {
    if (payload && payload.testMode) return; // حسابات المعلم التجريبية لا تُرصد
    const list = readOutbox().filter((p) => p.attemptId !== payload.attemptId);
    list.push(payload);
    writeOutbox(list);
  }
  function remove(attemptId) {
    writeOutbox(readOutbox().filter((p) => p.attemptId !== attemptId));
  }

  function isConfigured() {
    const url = (window.EXAM_CONFIG.sheetsEndpoint || '').trim();
    return /^https:\/\/script\.google(usercontent)?\.com\//.test(url);
  }

  function withTimeout(promise, ms) {
    return Promise.race([
      promise,
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms)),
    ]);
  }

  /**
   * يرسل محاولة واحدة.
   * يعيد: { state: 'ok' | 'unconfirmed' | 'pending' | 'off', attemptNo?, error? }
   */
  async function send(payload) {
    if (payload && payload.testMode) { remove(payload.attemptId); return { state: 'off' }; }
    if (!isConfigured()) return { state: 'off' };
    const url = window.EXAM_CONFIG.sheetsEndpoint.trim();
    const body = JSON.stringify(payload);

    // 1) طلب عادي يمكن قراءة ردّه (Content-Type: text/plain يتجنب طلب preflight)
    try {
      const res = await withTimeout(
        fetch(url, { method: 'POST', body, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow' }),
        25000
      );
      let data;
      try {
        data = await res.json();
      } catch (parseErr) {
        // وصل الطلب لكن الرد ليس JSON: غالباً لم يُنشر Web App بصلاحية (Anyone)
        return { state: 'pending', error: 'الرابط لا يعيد استجابة صالحة — تحقق من نشر Web App بصلاحية Anyone' };
      }
      if (data && data.ok) {
        remove(payload.attemptId);
        return { state: 'ok', attemptNo: data.attemptNo, duplicate: !!data.duplicate };
      }
      // رفض صريح من الخادم (رمز خاطئ مثلاً) — لا فائدة من إعادة الإرسال تلقائياً
      remove(payload.attemptId);
      return { state: 'error', error: (data && data.error) || 'رفض الخادم الطلب' };
    } catch (err) {
      // 2) احتياطي: إرسال دون قراءة الرد (في حال منع المتصفح قراءة الاستجابة)
      if (err && err.message !== 'timeout' && navigator.onLine !== false) {
        try {
          await withTimeout(fetch(url, { method: 'POST', body, mode: 'no-cors', headers: { 'Content-Type': 'text/plain;charset=utf-8' } }), 25000);
          remove(payload.attemptId);
          return { state: 'unconfirmed' };
        } catch (e2) { /* يبقى في الصندوق */ }
      }
      return { state: 'pending', error: String((err && err.message) || err) };
    }
  }

  /** إرسال كل ما تبقى في الصندوق (يُستدعى عند تشغيل المنصة) */
  async function flush() {
    if (!isConfigured()) return;
    const list = readOutbox();
    for (const p of list) {
      // eslint-disable-next-line no-await-in-loop
      await send(p);
    }
  }

  window.Sync = { enqueue, send, flush, readOutbox, isConfigured };
})();
