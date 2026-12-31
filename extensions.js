// Vaad Bayit Extensions:
// 1. Admin Login Gate & Change Password
// 2. Post-Dated Checks (צ'קים דחויים)
// 3. Fixed Pre-Known Annual Expenses (הוצאות קבועות לפי חודשי השנה)
// 4. Building Debts to Suppliers (חובות הבניין לספקים)
// 5. Periodic & Annual Income/Expense Reports + PDF Download
(function () {
  const HE_MONTHS = [
    'ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני',
    'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר',
  ];

  const $ = (i) => document.getElementById(i);
  const esc = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt() + ';');
  const r2 = (v) => Math.round(v * 100) / 100;
  const num = (v) =>
    Number(v || 0).toLocaleString('en-US', {
      minimumFractionDigits: Number(v || 0) % 1 ? 2 : 0,
      maximumFractionDigits: 2,
    });
  const sh = (v) => (v < 0 ? '-' : '') + '₪' + num(Math.abs(v || 0));
  const dmy = (s) => (s ? s.split('-').map(Number).reverse().join('.') : '');
  const uid = () => Math.random().toString(36).slice(2, 10);
  const todayStr = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;
  };

  // Extra state synced from months/fixed, months/pdc, months/suppliers
  const EXT = {
    fixed: [], // { id, payee, service, s, months:[1..12] }
    pdc: [], // { id, n, due, s, num, receivedOn, status:'pending'|'deposited'|'bounced' }
    suppliers: [], // { id, supplier, service, amount, origin, due, payments:[{id,on,s,how,expId,expMonth}] }
  };

  window.VAAD_EXT = EXT;

  async function saveExtDoc(docId, list) {
    const db = window.VAAD_DB;
    if (!db) return;
    await db.doc('months/' + docId).set({ list });
  }

  function loadExtFromDocs(docs) {
    EXT.fixed = [];
    EXT.pdc = [];
    EXT.suppliers = [];
    for (const d of docs || []) {
      const v = d.data ? d.data() : d.data;
      if (d.id === 'fixed' && Array.isArray(v?.list)) EXT.fixed = v.list;
      if (d.id === 'pdc' && Array.isArray(v?.list)) EXT.pdc = v.list;
      if (d.id === 'suppliers' && Array.isArray(v?.list)) EXT.suppliers = v.list;
    }
  }

  // ---- 1. Admin Login Gate ----
  async function initAuthGate() {
    const gate = $('authGate');
    if (!gate || !window.VAAD_AUTH) {
      window.VAAD_SIGNAL_AUTH_READY?.();
      return;
    }
    const badge = $('authModeBadge');
    if (badge) {
      badge.textContent = window.VAAD_AUTH.isSupabase()
        ? 'מחובר ל-Supabase'
        : 'מצב מקומי (ממתין לחיבור Supabase)';
    }

    const ok = await window.VAAD_AUTH.isAuthenticated();
    if (ok) {
      gate.hidden = true;
      window.VAAD_SIGNAL_AUTH_READY?.();
      return;
    }

    gate.hidden = false;
    const formEl = $('authForm');
    const pwEl = $('authPw');
    const errEl = $('authErr');
    const btnEl = $('authBtn');

    setTimeout(() => pwEl?.focus(), 50);

    formEl.onsubmit = async (ev) => {
      ev.preventDefault();
      errEl.textContent = '';
      const pw = pwEl.value;
      if (!pw) {
        errEl.textContent = 'נא להזין סיסמת אדמין.';
        return;
      }
      btnEl.disabled = true;
      try {
        const logged = await window.VAAD_AUTH.login(pw);
        if (!logged) {
          errEl.textContent = 'הסיסמה שגויה. נסו שוב.';
          pwEl.select();
          return;
        }
        pwEl.value = '';
        gate.hidden = true;
        window.VAAD_SIGNAL_AUTH_READY?.();
      } catch (e) {
        errEl.textContent = 'שגיאה בהתחברות: ' + (e.message || 'נסו שוב');
      } finally {
        btnEl.disabled = false;
      }
    };
  }

  const EYE_OPEN = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYE_OFF = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';

  function bindPwToggles(root) {
    (root || document).querySelectorAll('[data-toggle-pw]').forEach((btn) => {
      if (btn.dataset.pwBound) return;
      btn.dataset.pwBound = '1';
      btn.onclick = () => {
        const inp = $(btn.dataset.togglePw);
        if (!inp) return;
        const show = inp.type === 'password';
        inp.type = show ? 'text' : 'password';
        btn.innerHTML = show ? EYE_OFF : EYE_OPEN;
        btn.setAttribute('aria-label', show ? 'הסתרת סיסמה' : 'הצגת סיסמה');
        btn.title = show ? 'הסתרת סיסמה' : 'הצגת סיסמה';
        inp.focus();
      };
    });
  }

  function openChangePassword() {
    const d = $('dlg');
    d.classList.remove('wide');
    const pwField = (id, label, ac) => `
      <label for="${id}">${label}</label>
      <div class="pw-wrap">
        <input type="password" id="${id}" autocomplete="${ac}">
        <button type="button" class="pw-eye" data-toggle-pw="${id}" aria-label="הצגת סיסמה" title="הצגת סיסמה">${EYE_OPEN}</button>
      </div>`;
    d.innerHTML = `
      <h2>שינוי סיסמת אדמין</h2>
      <p>הסיסמה מגנה על הכניסה למערכת ועל הנתונים השמורים.</p>
      ${pwField('pw_old', 'סיסמה נוכחית', 'current-password')}
      ${pwField('pw_new', 'סיסמה חדשה (לפחות 4 תווים)', 'new-password')}
      ${pwField('pw_new2', 'אימות סיסמה חדשה', 'new-password')}
      <p class="err" id="f_err" role="alert"></p>
      <div class="acts">
        <button class="b" id="f_ok">עדכון סיסמה</button>
        <button class="b o" id="f_no">ביטול</button>
      </div>
    `;
    bindPwToggles(d);
    $('f_no').onclick = () => d.close();
    $('f_ok').onclick = async () => {
      const o = $('pw_old').value;
      const n1 = $('pw_new').value.trim();
      const n2 = $('pw_new2').value.trim();
      $('f_err').textContent = '';
      if (!o) return ($('f_err').textContent = 'הזינו את הסיסמה הנוכחית.');
      if (n1.length < 4) return ($('f_err').textContent = 'הסיסמה החדשה חייבת להכיל לפחות 4 תווים.');
      if (n1 !== n2) return ($('f_err').textContent = 'אימות הסיסמה אינו תואם.');
      $('f_ok').disabled = true;
      try {
        const ok = await window.VAAD_AUTH.changePassword(o, n1);
        if (!ok) {
          $('f_err').textContent = 'הסיסמה הנוכחית שגויה.';
          $('f_ok').disabled = false;
          return;
        }
        d.close();
        window.VAAD_APP?.toast('סיסמת האדמין עודכנה בהצלחה.');
      } catch (e) {
        $('f_err').textContent = e.message || 'לא ניתן היה לעדכן את הסיסמה.';
        $('f_ok').disabled = false;
      }
    };
    d.showModal();
  }

  async function doLogout() {
    await window.VAAD_AUTH?.logout();
    location.reload();
  }

  // ---- 2. Post-Dated Checks (צ'קים דחויים) ----
  function pendingPdcTotal() {
    return r2(
      EXT.pdc.filter((c) => c.status === 'pending').reduce((s, c) => s + Number(c.s || 0), 0)
    );
  }

  function renderPdcPanel() {
    const box = $('pdcList');
    const sumEl = $('pdcSum');
    if (!box) return;
    const S = window.VAAD_APP?.getS?.();
    if (!S) return;

    const sorted = [...EXT.pdc].sort((a, b) => {
      const ord = { pending: 0, bounced: 1, deposited: 2 };
      return (ord[a.status] ?? 9) - (ord[b.status] ?? 9) || (a.due || '').localeCompare(b.due || '');
    });

    const pend = pendingPdcTotal();
    if (sumEl) {
      const cnt = EXT.pdc.filter((c) => c.status === 'pending').length;
      sumEl.textContent = cnt
        ? `במשמרת: ${sh(pend)} (${cnt} צ׳קים ממתינים לפירעון)`
        : 'אין כרגע צ׳קים דחויים ממתינים.';
    }

    if (!sorted.length) {
      box.innerHTML = '<li class="none">לא נרשמו צ׳קים דחויים. ניתן להוסיף במסך רישום תשלום או כאן.</li>';
      return;
    }

    box.innerHTML = sorted
      .map((c) => {
        const apt = S.apts[c.n - 1];
        const who = apt ? (apt.name ? `${apt.name}, דירה ${apt.n}` : `דירה ${apt.n}`) : `דירה ${c.n}`;
        const stLabel =
          c.status === 'deposited' ? 'נפרע' : c.status === 'bounced' ? 'חזר' : 'ממתין לפירעון';
        return `<li>
          <div>
            <strong>${esc(who)}</strong> — <strong>${sh(c.s)}</strong>
            <span class="ext-pill ${esc(c.status)}">${stLabel}</span>
            <small>תאריך פירעון: ${esc(dmy(c.due))}${c.num ? ' • צ׳ק #' + esc(c.num) : ''}${c.receivedOn ? ' • התקבל: ' + esc(dmy(c.receivedOn)) : ''}</small>
          </div>
          <div class="do">
            ${
              c.status === 'pending'
                ? `<button class="b o" data-pdc-dep="${esc(c.id)}">סמן כנפרע</button>
                   <button class="x" data-pdc-bnc="${esc(c.id)}">חזר</button>`
                : ''
            }
            <button class="x" data-pdc-del="${esc(c.id)}">מחיקה</button>
          </div>
        </li>`;
      })
      .join('');

    box.onclick = async (e) => {
      const depId = e.target.dataset.pdcDep;
      const bncId = e.target.dataset.pdcBnc;
      const delId = e.target.dataset.pdcDel;
      if (depId) {
        const chk = EXT.pdc.find((x) => x.id === depId);
        if (!chk) return;
        try {
          // Record as an actual payment in the building's ledger on its due date
          await window.VAAD_APP.recordCheckDeposit(chk);
          const next = EXT.pdc.map((x) => (x.id === depId ? { ...x, status: 'deposited' } : x));
          await saveExtDoc('pdc', next);
          window.VAAD_APP.toast(`הצ׳ק בסך ${sh(chk.s)} סומן כנפרע ונרשם כתשלום.`);
        } catch (err) {
          window.VAAD_APP.toast('שגיאה בסימון הצ׳ק: ' + (err.message || 'נסו שוב'));
        }
      } else if (bncId) {
        const next = EXT.pdc.map((x) => (x.id === bncId ? { ...x, status: 'bounced' } : x));
        await saveExtDoc('pdc', next);
        window.VAAD_APP.toast('הצ׳ק סומן כצ׳ק שחזר.');
      } else if (delId) {
        const next = EXT.pdc.filter((x) => x.id !== delId);
        await saveExtDoc('pdc', next);
        window.VAAD_APP.toast('הצ׳ק נמחק.');
      }
    };
  }

  function openAddPdcModal(defaultApt) {
    const S = window.VAAD_APP?.getS?.();
    if (!S) return;
    const d = $('dlg');
    d.classList.remove('wide');
    const cur = window.VAAD_APP.getCur();
    const defDate = cur + '-10';

    d.innerHTML = `
      <h2>הזנת צ׳קים דחויים</h2>
      <p>הצ׳קים נשמרים במעקב לפי תאריך פירעון. כשיגיע מועד הפירעון, לחיצה על "סמן כנפרע" תוסיף את הסכום לקופה ולדירה.</p>
      <label>דירה
        <select id="pdc_apt">
          ${S.apts
            .map(
              (a) =>
                `<option value="${a.n}" ${a.n == defaultApt ? 'selected' : ''}>${esc(
                  a.name ? `${a.n}, ${a.name}` : `דירה ${a.n}`
                )}</option>`
            )
            .join('')}
        </select>
      </label>
      <div class="pdc-box">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <strong>רשימת צ׳קים</strong>
          <button type="button" class="x" id="pdc_more">+ הוספת צ׳ק נוסף</button>
        </div>
        <div id="pdc_rows"></div>
      </div>
      <p class="err" id="f_err" role="alert"></p>
      <div class="acts">
        <button class="b" id="f_ok">שמירת צ׳קים</button>
        <button class="b o" id="f_no">ביטול</button>
      </div>
    `;

    const rowsEl = $('pdc_rows');
    const addRow = (dueVal, sumVal) => {
      const row = document.createElement('div');
      row.className = 'pdc-row';
      row.innerHTML = `
        <label>תאריך פירעון<input type="date" class="pdc-due" value="${esc(dueVal || defDate)}"></label>
        <label>סכום, ₪<input inputmode="decimal" class="pdc-sum" placeholder="300" value="${esc(sumVal || '')}"></label>
        <label>מס׳ צ׳ק (אופצ׳)<input maxlength="20" class="pdc-num" placeholder="1042"></label>
        <button type="button" class="pdc-rm" title="הסרה">×</button>
      `;
      row.querySelector('.pdc-rm').onclick = () => {
        if (rowsEl.children.length > 1) row.remove();
      };
      rowsEl.appendChild(row);
    };

    const apt0 = S.apts[(defaultApt || 1) - 1];
    const defFee = apt0 ? window.VAAD_APP.feeOf(apt0, cur) : '';
    addRow(defDate, defFee || '');

    $('pdc_more').onclick = () => {
      const lastDue = [...rowsEl.querySelectorAll('.pdc-due')].pop()?.value || defDate;
      const parts = lastDue.split('-').map(Number);
      const nextD = new Date(parts[0], parts[1], parts[2] || 10);
      const nextStr = `${nextD.getFullYear()}-${String(nextD.getMonth() + 1).padStart(2, '0')}-${String(
        nextD.getDate()
      ).padStart(2, '0')}`;
      const lastSum = [...rowsEl.querySelectorAll('.pdc-sum')].pop()?.value || defFee || '';
      addRow(nextStr, lastSum);
    };

    $('f_no').onclick = () => d.close();
    $('f_ok').onclick = async () => {
      const n = +$('pdc_apt').value;
      const items = [];
      for (const row of rowsEl.querySelectorAll('.pdc-row')) {
        const due = row.querySelector('.pdc-due').value;
        const s = Number(String(row.querySelector('.pdc-sum').value || '').replace(/[,₪\s]/g, ''));
        const numStr = row.querySelector('.pdc-num').value.trim();
        if (!due || !/^\d{4}-\d\d-\d\d$/.test(due)) {
          return ($('f_err').textContent = 'נא להזין תאריך פירעון תקין לכל צ׳ק.');
        }
        if (!(s > 0)) {
          return ($('f_err').textContent = 'נא להזין סכום גדול מאפס לכל צ׳ק.');
        }
        items.push({
          id: uid(),
          n,
          due,
          s: r2(s),
          num: numStr,
          receivedOn: todayStr(),
          status: 'pending',
        });
      }
      $('f_ok').disabled = true;
      try {
        await saveExtDoc('pdc', [...EXT.pdc, ...items]);
        d.close();
        window.VAAD_APP.toast(
          items.length === 1 ? 'הצ׳ק הדחוי נשמר במעקב.' : `נשמרו ${items.length} צ׳קים דחויים במעקב.`
        );
      } catch (e) {
        $('f_err').textContent = 'השמירה נכשלה. נסו שוב.';
        $('f_ok').disabled = false;
      }
    };
    d.showModal();
  }

  // ---- 3. Fixed Pre-Known Annual Expenses (הוצאות קבועות לפי חודשי השנה) ----
  function openFixedExpensesModal(editId) {
    const d = $('dlg');
    d.classList.add('wide');
    const cur = window.VAAD_APP.getCur();
    const curYear = Number(cur.slice(0, 4)) || 2027;
    const editing = editId ? EXT.fixed.find((x) => x.id === editId) : null;

    const annualTotal = r2(
      EXT.fixed.reduce((sum, f) => sum + Number(f.s || 0) * (f.months?.length || 0), 0)
    );

    const fmtMonths = (ms) => {
      if (!ms || !ms.length) return 'לא נבחרו חודשים';
      if (ms.length === 12) return 'כל חודשי השנה (1–12)';
      return ms.map((m) => HE_MONTHS[m - 1]).join(', ');
    };

    d.innerHTML = `
      <h2>הוצאות קבועות ידועות מראש</h2>
      <p>הגדירו הוצאות צפויות מראש לפי חודשי השנה (מעלית, ניקיון, האגודה לתרבות הדיור, ביטוח, גינון וכו׳) עם שם מקבל התשלום ומהות השירות.</p>
      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px">
        <button type="button" class="b" id="fx_apply_cur">החל לחודש הנוכחי (${esc(HE_MONTHS[Number(cur.slice(5,7))-1] + ' ' + curYear)})</button>
        <button type="button" class="b o" id="fx_apply_yr">החל לכל חודשי שנת ${curYear}</button>
      </div>
      <div style="background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:12px;margin-bottom:14px">
        <h3 style="margin:0 0 8px;font-size:16px">${editing ? 'עריכת הוצאה קבועה' : 'הוספת הוצאה קבועה חדשה'}</h3>
        <div class="two">
          <label>שם מקבל התשלום (ספק)<input id="fx_payee" maxlength="60" placeholder="לדוגמה: ישראליפט / האגודה לתרבות הדיור" value="${esc(editing?.payee || '')}"></label>
          <label>מהות השירות<input id="fx_service" maxlength="60" placeholder="לדוגמה: אחזקת מעלית / ניקיון / דמי חבר" value="${esc(editing?.service || '')}"></label>
        </div>
        <label>סכום חודשי / לתשלום, ₪<input id="fx_sum" inputmode="decimal" placeholder="650" value="${editing ? editing.s : ''}"></label>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px">
          <span style="font-size:14px;font-weight:600">חודשי השנה לחיוב:</span>
          <div style="display:flex;gap:10px">
            <button type="button" class="x" id="fx_all_m">כל השנה</button>
            <button type="button" class="x" id="fx_clr_m">ניקוי</button>
          </div>
        </div>
        <div class="months-grid" id="fx_months">
          ${HE_MONTHS.map((name, idx) => {
            const m = idx + 1;
            const checked = editing ? (editing.months || []).includes(m) : true;
            return `<label><input type="checkbox" value="${m}" ${checked ? 'checked' : ''}>${name}</label>`;
          }).join('')}
        </div>
        <p class="err" id="fx_err" role="alert"></p>
        <div class="acts" style="margin-top:10px">
          <button type="button" class="b" id="fx_save">${editing ? 'שמירת עדכון' : 'הוספה לרשימה'}</button>
          ${editing ? '<button type="button" class="b o" id="fx_cancel_edit">ביטול עריכה</button>' : ''}
        </div>
      </div>

      <h3 style="margin:10px 0 6px">רשימת הוצאות קבועות (סה״כ שנתי: ${sh(annualTotal)})</h3>
      <ul class="li" id="fx_list">
        ${
          EXT.fixed.length
            ? EXT.fixed
                .map(
                  (f) => `<li>
                <div>
                  <strong>${esc(f.payee)}</strong> — ${esc(f.service)}
                  <small>${sh(f.s)} × ${f.months.length} חודשים (${esc(fmtMonths(f.months))}) = <b>${sh(r2(f.s * f.months.length))}</b> לשנה</small>
                </div>
                <div class="do">
                  <button type="button" class="x" data-fx-ed="${esc(f.id)}">עריכה</button>
                  <button type="button" class="x" data-fx-del="${esc(f.id)}">מחיקה</button>
                </div>
              </li>`
                )
                .join('')
            : '<li class="none">עדיין לא הוגדרו הוצאות קבועות.</li>'
        }
      </ul>
      <div class="acts"><button type="button" class="b o" id="f_no">סגירה</button></div>
    `;

    $('f_no').onclick = () => {
      d.classList.remove('wide');
      d.close();
    };
    $('fx_all_m').onclick = () =>
      d.querySelectorAll('#fx_months input').forEach((c) => (c.checked = true));
    $('fx_clr_m').onclick = () =>
      d.querySelectorAll('#fx_months input').forEach((c) => (c.checked = false));
    if (editing && $('fx_cancel_edit')) {
      $('fx_cancel_edit').onclick = () => openFixedExpensesModal(null);
    }

    $('fx_save').onclick = async () => {
      const payee = $('fx_payee').value.trim();
      const service = $('fx_service').value.trim();
      const s = Number(String($('fx_sum').value || '').replace(/[,₪\s]/g, ''));
      const months = [...d.querySelectorAll('#fx_months input:checked')].map((c) => +c.value);
      $('fx_err').textContent = '';
      if (!payee) return ($('fx_err').textContent = 'נא להזין שם מקבל תשלום.');
      if (!service) return ($('fx_err').textContent = 'נא להזין מהות שירות.');
      if (!(s > 0)) return ($('fx_err').textContent = 'נא להזין סכום גדול מאפס.');
      if (!months.length) return ($('fx_err').textContent = 'נא לבחור לפחות חודש אחד.');

      const entry = { id: editing ? editing.id : uid(), payee, service, s: r2(s), months };
      const next = editing
        ? EXT.fixed.map((x) => (x.id === editing.id ? entry : x))
        : [...EXT.fixed, entry];
      $('fx_save').disabled = true;
      await saveExtDoc('fixed', next);
      window.VAAD_APP.toast(editing ? 'ההוצאה הקבועה עודכנה.' : 'ההוצאה הקבועה נוספה.');
      openFixedExpensesModal(null);
    };

    $('fx_list').onclick = async (e) => {
      const ed = e.target.dataset.fxEd;
      const del = e.target.dataset.fxDel;
      if (ed) openFixedExpensesModal(ed);
      else if (del) {
        await saveExtDoc(
          'fixed',
          EXT.fixed.filter((x) => x.id !== del)
        );
        window.VAAD_APP.toast('ההוצאה הקבועה נמחקה.');
        openFixedExpensesModal(null);
      }
    };

    const applyForMonths = async (monthKeys) => {
      if (!EXT.fixed.length) return ($('fx_err').textContent = 'אין הוצאות קבועות להחלה.');
      let added = 0;
      for (const mk of monthKeys) {
        const mNum = Number(mk.slice(5, 7));
        const dueItems = EXT.fixed.filter((f) => (f.months || []).includes(mNum));
        if (!dueItems.length) continue;
        added += await window.VAAD_APP.applyFixedToMonth(mk, dueItems);
      }
      window.VAAD_APP.toast(
        added ? `נוספו ${added} הוצאות קבועות בהצלחה.` : 'כל ההוצאות הקבועות לחודשים אלה כבר קיימות.'
      );
    };

    $('fx_apply_cur').onclick = () => applyForMonths([cur]);
    $('fx_apply_yr').onclick = () => {
      const keys = Array.from({ length: 12 }, (_, i) => `${curYear}-${String(i + 1).padStart(2, '0')}`);
      applyForMonths(keys);
    };

    if (!d.open) d.showModal();
  }

  // ---- 4. Building Debts to Suppliers (חובות הבניין לספקים) ----
  function supplierRemaining(sup) {
    const paid = (sup.payments || []).reduce((s, p) => s + Number(p.s || 0), 0);
    return Math.max(0, r2(Number(sup.amount || 0) - paid));
  }

  function totalSupplierDebt() {
    return r2(EXT.suppliers.reduce((s, sup) => s + supplierRemaining(sup), 0));
  }

  function renderSuppliersPanel() {
    const box = $('supList');
    const sumEl = $('supSum');
    const hdrSup = $('hdrSupDebt');
    const tot = totalSupplierDebt();
    if (hdrSup) {
      hdrSup.innerHTML =
        tot > 0
          ? `חובות לספקים: <b class="warn-val">${sh(tot)}</b>`
          : `חובות לספקים: <b>${sh(0)}</b>`;
    }
    const hdrPdc = $('hdrPdc');
    if (hdrPdc) {
      const pTot = pendingPdcTotal();
      hdrPdc.innerHTML = `צ׳קים דחויים במשמרת: <b>${sh(pTot)}</b>`;
    }

    if (!box) return;
    if (sumEl) {
      sumEl.textContent = tot > 0 ? `יתרת חוב כוללת לספקים: ${sh(tot)}` : 'אין חובות פתוחים לספקים.';
    }

    if (!EXT.suppliers.length) {
      box.innerHTML = '<li class="none">לא הוזנו חובות של הבניין לספקים (כולל יתרות מ-2026).</li>';
      return;
    }

    box.innerHTML = EXT.suppliers
      .map((sup) => {
        const rem = supplierRemaining(sup);
        const paid = r2(Number(sup.amount || 0) - rem);
        return `<li>
          <div>
            <strong>${esc(sup.supplier)}</strong> — ${esc(sup.service)}
            <span class="ext-pill ${rem > 0 ? 'bounced' : 'deposited'}">${
          rem > 0 ? 'יתרה לתשלום: ' + sh(rem) : 'שולם במלואו'
        }</span>
            <small>חוב מקורי: ${sh(sup.amount)}${paid > 0 ? ' • שולם: ' + sh(paid) : ''}${
          sup.origin ? ' • ' + esc(sup.origin) : ''
        }${sup.due ? ' • יעד: ' + esc(dmy(sup.due)) : ''}</small>
          </div>
          <div class="do">
            ${rem > 0 ? `<button class="b o" data-sup-pay="${esc(sup.id)}">תשלום לספק</button>` : ''}
            <button class="x" data-sup-ed="${esc(sup.id)}">עריכה</button>
            <button class="x" data-sup-del="${esc(sup.id)}">מחיקה</button>
          </div>
        </li>`;
      })
      .join('');

    box.onclick = async (e) => {
      const payId = e.target.dataset.supPay;
      const edId = e.target.dataset.supEd;
      const delId = e.target.dataset.supDel;
      if (payId) openPaySupplierModal(payId);
      else if (edId) openSupplierModal(edId);
      else if (delId) {
        await saveExtDoc(
          'suppliers',
          EXT.suppliers.filter((x) => x.id !== delId)
        );
        window.VAAD_APP.toast('חוב הספק נמחק.');
      }
    };
  }

  function openSupplierModal(editId) {
    const d = $('dlg');
    d.classList.remove('wide');
    const editing = editId ? EXT.suppliers.find((x) => x.id === editId) : null;
    d.innerHTML = `
      <h2>${editing ? 'עריכת חוב לספק' : 'הוספת חוב של הבניין לספק'}</h2>
      <p>לרישום חובות קיימים משנת 2026 או חשבוניות ספקים שטרם שולמו.</p>
      <label>שם הספק / מקבל התשלום<input id="sup_name" maxlength="60" placeholder="לדוגמה: חברת מעליות / חברת חשמל" value="${esc(editing?.supplier || '')}"></label>
      <label>מהות החוב / השירות<input id="sup_srv" maxlength="80" placeholder="לדוגמה: תיקון משאבה / חוב אחזקה 2026" value="${esc(editing?.service || '')}"></label>
      <div class="two">
        <label>סכום החוב, ₪<input id="sup_amt" inputmode="decimal" placeholder="1500" value="${editing ? editing.amount : ''}"></label>
        <label>מקור / תקופה<input id="sup_org" maxlength="40" value="${esc(editing?.origin || 'יתרת חוב מ-2026')}"></label>
      </div>
      <label>תאריך יעד לתשלום (אופציונלי)<input type="date" id="sup_due" value="${esc(editing?.due || '')}"></label>
      <p class="err" id="f_err" role="alert"></p>
      <div class="acts">
        <button class="b" id="f_ok">שמירה</button>
        <button class="b o" id="f_no">ביטול</button>
      </div>
    `;
    $('f_no').onclick = () => d.close();
    $('f_ok').onclick = async () => {
      const supplier = $('sup_name').value.trim();
      const service = $('sup_srv').value.trim();
      const amount = Number(String($('sup_amt').value || '').replace(/[,₪\s]/g, ''));
      const origin = $('sup_org').value.trim();
      const due = $('sup_due').value;
      if (!supplier) return ($('f_err').textContent = 'נא להזין שם ספק.');
      if (!service) return ($('f_err').textContent = 'נא להזין מהות החוב.');
      if (!(amount > 0)) return ($('f_err').textContent = 'נא להזין סכום גדול מאפס.');

      const entry = editing
        ? { ...editing, supplier, service, amount: r2(amount), origin, due }
        : { id: uid(), supplier, service, amount: r2(amount), origin, due, payments: [] };

      const next = editing
        ? EXT.suppliers.map((x) => (x.id === editing.id ? entry : x))
        : [...EXT.suppliers, entry];
      $('f_ok').disabled = true;
      await saveExtDoc('suppliers', next);
      d.close();
      window.VAAD_APP.toast(editing ? 'חוב הספק עודכן.' : 'חוב הספק נוסף.');
    };
    d.showModal();
  }

  function openPaySupplierModal(supId) {
    const sup = EXT.suppliers.find((x) => x.id === supId);
    if (!sup) return;
    const rem = supplierRemaining(sup);
    const d = $('dlg');
    d.classList.remove('wide');
    const cur = window.VAAD_APP.getCur();
    const defDate = cur + '-01';
    d.innerHTML = `
      <h2>תשלום חוב לספק: ${esc(sup.supplier)}</h2>
      <p>${esc(sup.service)} — יתרה לתשלום: <strong>${sh(rem)}</strong></p>
      <div class="two">
        <label>סכום ששולם, ₪<input id="sp_amt" inputmode="decimal" value="${rem}"></label>
        <label>תאריך תשלום<input type="date" id="sp_on" value="${esc(defDate)}"></label>
      </div>
      <label style="display:flex;align-items:center;gap:8px;margin-top:12px">
        <input type="checkbox" id="sp_exp" checked style="width:auto;margin:0">
        לרשום גם כהוצאה בחודש התשלום (יירד מיתרת הקופה)
      </label>
      <p class="err" id="f_err" role="alert"></p>
      <div class="acts">
        <button class="b" id="f_ok">רישום תשלום</button>
        <button class="b o" id="f_no">ביטול</button>
      </div>
    `;
    $('f_no').onclick = () => d.close();
    $('f_ok').onclick = async () => {
      const s = Number(String($('sp_amt').value || '').replace(/[,₪\s]/g, ''));
      const on = $('sp_on').value;
      const asExp = $('sp_exp').checked;
      if (!(s > 0) || s > rem + 0.01) {
        return ($('f_err').textContent = `נא להזין סכום בין 1 ל-${sh(rem)}.`);
      }
      if (!on) return ($('f_err').textContent = 'נא לבחור תאריך.');
      $('f_ok').disabled = true;
      const pid = uid();
      const mk = on.slice(0, 7);
      if (asExp) {
        await window.VAAD_APP.addExpenseToMonth(mk, {
          id: 'sup_' + pid,
          payee: sup.supplier,
          w: `פירעון חוב: ${sup.service}`,
          s: r2(s),
        });
      }
      const next = EXT.suppliers.map((x) =>
        x.id === supId
          ? { ...x, payments: [...(x.payments || []), { id: pid, on, s: r2(s), expMonth: asExp ? mk : '' }] }
          : x
      );
      await saveExtDoc('suppliers', next);
      d.close();
      window.VAAD_APP.toast(`נרשם תשלום של ${sh(s)} ל-${sup.supplier}.`);
    };
    d.showModal();
  }

  // ---- 5. Periodic & Built-in Annual Income/Expense Reports + PDF ----
  function computePeriodReport(fromDate, toDate) {
    const app = window.VAAD_APP;
    const S = app.getS();
    const MS = app.getMS();
    const FL = app.getFL();
    const CO = app.getCO();

    const fromM = fromDate.slice(0, 7);
    const toM = toDate.slice(0, 7);

    // Collect all dated income & expense events across building
    const incomes = [];
    const expenses = [];

    // 1. Flat payments with dates in FL
    const datedByMonthFlat = new Set();
    for (const nStr of Object.keys(FL)) {
      const apt = S.apts[+nStr - 1];
      const aptLabel = apt ? (apt.name ? `${apt.name} (דירה ${apt.n})` : `דירה ${apt.n}`) : `דירה ${nStr}`;
      for (const rec of FL[nStr]?.r || []) {
        if (rec.pre) continue;
        const amt = Object.values(rec.for || {}).reduce((a, b) => a + b, 0);
        if (!(amt > 0)) continue;
        for (const k of Object.keys(rec.for || {})) datedByMonthFlat.add(k + ':' + nStr);
        const sign = rec.back ? -1 : 1;
        incomes.push({
          on: rec.on,
          m: rec.on.slice(0, 7),
          type: rec.back ? 'החזר לדירה' : 'דמי ועד',
          who: aptLabel,
          desc: Object.keys(rec.for || {}).sort().join(', '),
          s: r2(sign * amt),
        });
      }
    }

    // Fallback for any undated paid entries in MS
    for (const mk of Object.keys(MS)) {
      for (const [nStr, val] of Object.entries(MS[mk]?.paid || {})) {
        if (!(val > 0) || datedByMonthFlat.has(mk + ':' + nStr)) continue;
        const apt = S.apts[+nStr - 1];
        const aptLabel = apt ? (apt.name ? `${apt.name} (דירה ${apt.n})` : `דירה ${apt.n}`) : `דירה ${nStr}`;
        incomes.push({
          on: mk + '-01',
          m: mk,
          type: 'דמי ועד',
          who: aptLabel,
          desc: mk,
          s: r2(val),
        });
      }
    }

    // 2. Special collections
    for (const c of Object.values(CO)) {
      for (const r of c.r || []) {
        const apt = S.apts[r.n - 1];
        const aptLabel = apt ? (apt.name ? `${apt.name} (דירה ${apt.n})` : `דירה ${apt.n}`) : `דירה ${r.n}`;
        incomes.push({
          on: r.on,
          m: r.on.slice(0, 7),
          type: r.back ? 'החזר גבייה מיוחדת' : 'גבייה מיוחדת',
          who: aptLabel,
          desc: c.w,
          s: r2(r.back ? -r.s : r.s),
        });
      }
    }

    // 3. Other incomes & Expenses from MS
    for (const mk of Object.keys(MS)) {
      for (const inc of MS[mk]?.inc || []) {
        incomes.push({
          on: mk + '-01',
          m: mk,
          type: 'הכנסה אחרת',
          who: inc.payee || 'אחר',
          desc: inc.w,
          s: r2(inc.s),
        });
      }
      for (const exp of MS[mk]?.exp || []) {
        expenses.push({
          on: mk + '-01',
          m: mk,
          payee: exp.payee || 'כללי',
          desc: exp.w,
          s: r2(exp.s),
        });
      }
    }

    const inRange = (on) => on >= fromDate && on <= toDate;
    const beforeRange = (on) => on < fromDate;

    const openBal = r2(
      S.open +
        incomes.filter((x) => beforeRange(x.on)).reduce((a, b) => a + b.s, 0) -
        expenses.filter((x) => beforeRange(x.on)).reduce((a, b) => a + b.s, 0)
    );

    const pIn = incomes.filter((x) => inRange(x.on)).sort((a, b) => a.on.localeCompare(b.on));
    const pExp = expenses.filter((x) => inRange(x.on)).sort((a, b) => a.on.localeCompare(b.on));

    const totIn = r2(pIn.reduce((a, b) => a + b.s, 0));
    const totExp = r2(pExp.reduce((a, b) => a + b.s, 0));
    const net = r2(totIn - totExp);
    const closeBal = r2(openBal + net);

    // Group expenses by payee + service
    const byPayee = new Map();
    for (const e of pExp) {
      const k = `${e.payee} — ${e.desc}`;
      byPayee.set(k, r2((byPayee.get(k) || 0) + e.s));
    }

    // Monthly breakdown between fromM and toM
    const months = [];
    let [y, m] = fromM.split('-').map(Number);
    const [ey, em] = toM.split('-').map(Number);
    let runBal = openBal;
    while (y < ey || (y === ey && m <= em)) {
      const mk = `${y}-${String(m).padStart(2, '0')}`;
      const mFees = r2(pIn.filter((x) => x.m === mk && x.type === 'דמי ועד').reduce((a, b) => a + b.s, 0));
      const mOther = r2(pIn.filter((x) => x.m === mk && x.type !== 'דמי ועד').reduce((a, b) => a + b.s, 0));
      const mExp = r2(pExp.filter((x) => x.m === mk).reduce((a, b) => a + b.s, 0));
      const mNet = r2(mFees + mOther - mExp);
      runBal = r2(runBal + mNet);
      months.push({ mk, label: `${HE_MONTHS[m - 1]} ${y}`, mFees, mOther, mExp, mNet, runBal });
      m++;
      if (m > 12) {
        m = 1;
        y++;
      }
      if (months.length > 60) break;
    }

    return {
      S,
      fromDate,
      toDate,
      openBal,
      totIn,
      totExp,
      net,
      closeBal,
      pIn,
      pExp,
      byPayee: [...byPayee.entries()].sort((a, b) => b[1] - a[1]),
      months,
      residentDebt: app.totalOwing(),
      supplierDebt: totalSupplierDebt(),
      pdcPending: pendingPdcTotal(),
    };
  }

  function buildReportHTML(rep, title) {
    return `
      <div class="rep-sheet" id="reportSheet">
        <div class="rep-head">
          <div>
            <h2>${esc(title)} — ועד הבית, ${esc(rep.S.addr)}</h2>
            <div style="font-size:13px;color:#475569">תקופה: ${esc(dmy(rep.fromDate))} עד ${esc(dmy(rep.toDate))} • הופק בתאריך ${esc(dmy(todayStr()))}</div>
          </div>
          <div style="font-size:13px;color:#475569">${rep.S.apts.length} דירות</div>
        </div>

        <div class="rep-kpis">
          <div class="rep-kpi"><span>יתרת פתיחה לתקופה</span><strong>${sh(rep.openBal)}</strong></div>
          <div class="rep-kpi"><span>סה״כ הכנסות</span><strong style="color:#15803d">${sh(rep.totIn)}</strong></div>
          <div class="rep-kpi"><span>סה״כ הוצאות</span><strong style="color:#b91c1c">${sh(rep.totExp)}</strong></div>
          <div class="rep-kpi"><span>עודף / גירעון תקופתי</span><strong>${sh(rep.net)}</strong></div>
          <div class="rep-kpi"><span>יתרת סגירה בקופה</span><strong style="color:#1b4332">${sh(rep.closeBal)}</strong></div>
          <div class="rep-kpi"><span>חובות דיירים פתוחים</span><strong>${sh(rep.residentDebt)}</strong></div>
          <div class="rep-kpi"><span>חובות הבניין לספקים</span><strong style="color:#b91c1c">${sh(rep.supplierDebt)}</strong></div>
          <div class="rep-kpi"><span>צ׳קים דחויים במשמרת</span><strong>${sh(rep.pdcPending)}</strong></div>
        </div>

        <h3>סיכום חודשי (הכנסות מול הוצאות)</h3>
        <div class="rep-table-wrap"><table class="rep-table">
          <thead>
            <tr>
              <th>חודש</th>
              <th>דמי ועד</th>
              <th>גבייה מיוחדת / אחר</th>
              <th>הוצאות</th>
              <th>מאזן חודשי</th>
              <th>יתרה מצטברת</th>
            </tr>
          </thead>
          <tbody>
            ${rep.months
              .map(
                (m) => `<tr>
              <td>${esc(m.label)}</td>
              <td>${sh(m.mFees)}</td>
              <td>${sh(m.mOther)}</td>
              <td>${sh(m.mExp)}</td>
              <td>${sh(m.mNet)}</td>
              <td><b>${sh(m.runBal)}</b></td>
            </tr>`
              )
              .join('')}
            <tr class="tot">
              <td>סה״כ לתקופה</td>
              <td>${sh(r2(rep.months.reduce((a, b) => a + b.mFees, 0)))}</td>
              <td>${sh(r2(rep.months.reduce((a, b) => a + b.mOther, 0)))}</td>
              <td>${sh(rep.totExp)}</td>
              <td>${sh(rep.net)}</td>
              <td>${sh(rep.closeBal)}</td>
            </tr>
          </tbody>
        </table></div>

        <h3>פירוט הוצאות לפי מקבל תשלום ומהות השירות</h3>
        ${
          rep.byPayee.length
            ? `<div class="rep-table-wrap"><table class="rep-table">
                <thead><tr><th>ספק / מהות שירות</th><th>סכום מצטבר</th></tr></thead>
                <tbody>
                  ${rep.byPayee
                    .map(([k, v]) => `<tr><td>${esc(k)}</td><td>${sh(v)}</td></tr>`)
                    .join('')}
                  <tr class="tot"><td>סה״כ הוצאות</td><td>${sh(rep.totExp)}</td></tr>
                </tbody>
              </table></div>`
            : '<p style="font-size:13px;color:#64748b">לא נרשמו הוצאות בתקופה זו.</p>'
        }

        ${
          EXT.suppliers.length
            ? `<h3>מצב חובות הבניין לספקים</h3>
               <div class="rep-table-wrap"><table class="rep-table">
                 <thead><tr><th>ספק</th><th>מהות החוב</th><th>מקור</th><th>סכום מקורי</th><th>יתרה לתשלום</th></tr></thead>
                 <tbody>
                   ${EXT.suppliers
                     .map(
                       (sup) => `<tr>
                     <td>${esc(sup.supplier)}</td>
                     <td>${esc(sup.service)}</td>
                     <td>${esc(sup.origin || '')}</td>
                     <td>${sh(sup.amount)}</td>
                     <td><b>${sh(supplierRemaining(sup))}</b></td>
                   </tr>`
                     )
                     .join('')}
                 </tbody>
               </table></div>`
            : ''
        }
      </div>
    `;
  }

  function openReportsModal() {
    const S = window.VAAD_APP?.getS?.();
    if (!S) return;
    const d = $('dlg');
    d.classList.add('wide');
    const defYear = Number(S.from.slice(0, 4)) || 2027;
    let mode = 'annual';

    const render = () => {
      const fromVal = mode === 'annual' ? `${$('rep_yr')?.value || defYear}-01-01` : $('rep_from')?.value || `${defYear}-01-01`;
      const toVal = mode === 'annual' ? `${$('rep_yr')?.value || defYear}-12-31` : $('rep_to')?.value || `${defYear}-12-31`;
      const yr = $('rep_yr')?.value || defYear;
      const title = mode === 'annual' ? `דו״ח הכנסות והוצאות שנתי ${yr}` : 'דו״ח הכנסות והוצאות תקופתי';
      const rep = computePeriodReport(fromVal, toVal);
      $('rep_out').innerHTML = buildReportHTML(rep, title);
      $('rep_pdf').dataset.fname =
        mode === 'annual' ? `vaad-bayit-annual-${yr}.pdf` : `vaad-bayit-report-${fromVal}_${toVal}.pdf`;
    };

    d.innerHTML = `
      <h2>דו״ח הכנסות והוצאות וייצוא ל-PDF</h2>
      <div class="tabs">
        <button type="button" id="tab_annual" class="active">דו״ח שנתי מובנה</button>
        <button type="button" id="tab_period">דו״ח תקופתי לפי תאריכים</button>
      </div>
      <div id="rep_ctrl_annual">
        <label>שנת דו״ח
          <select id="rep_yr">
            ${[defYear - 1, defYear, defYear + 1, defYear + 2]
              .map((y) => `<option value="${y}" ${y === defYear ? 'selected' : ''}>${y}</option>`)
              .join('')}
          </select>
        </label>
      </div>
      <div id="rep_ctrl_period" hidden>
        <div class="two">
          <label>מתאריך<input type="date" id="rep_from" value="${defYear}-01-01"></label>
          <label>עד תאריך<input type="date" id="rep_to" value="${defYear}-12-31"></label>
        </div>
      </div>
      <div class="acts" style="margin-top:12px">
        <button type="button" class="b" id="rep_pdf">שמירה מקומית כ-PDF</button>
        <button type="button" class="b o" id="rep_print">הדפסה / PDF</button>
        <button type="button" class="b o" id="f_no">סגירה</button>
      </div>
      <div id="rep_out"></div>
    `;

    $('tab_annual').onclick = () => {
      mode = 'annual';
      $('tab_annual').classList.add('active');
      $('tab_period').classList.remove('active');
      $('rep_ctrl_annual').hidden = false;
      $('rep_ctrl_period').hidden = true;
      render();
    };
    $('tab_period').onclick = () => {
      mode = 'period';
      $('tab_period').classList.add('active');
      $('tab_annual').classList.remove('active');
      $('rep_ctrl_annual').hidden = true;
      $('rep_ctrl_period').hidden = false;
      render();
    };

    $('rep_yr').onchange = render;
    $('rep_from').onchange = render;
    $('rep_to').onchange = render;
    $('f_no').onclick = () => {
      d.classList.remove('wide');
      d.close();
    };

    $('rep_pdf').onclick = async () => {
      const sheet = $('reportSheet');
      const fname = $('rep_pdf').dataset.fname || 'vaad-bayit-report.pdf';
      if (window.html2pdf && sheet) {
        $('rep_pdf').disabled = true;
        $('rep_pdf').textContent = 'מפיק PDF…';
        try {
          await window
            .html2pdf()
            .set({
              margin: 10,
              filename: fname,
              image: { type: 'jpeg', quality: 0.98 },
              html2canvas: { scale: 2, useCORS: true },
              jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
            })
            .from(sheet)
            .save();
          window.VAAD_APP.toast('הדו״ח נשמר מקומית כקובץ PDF.');
        } catch (e) {
          console.warn(e);
          printSheet(sheet);
        } finally {
          $('rep_pdf').disabled = false;
          $('rep_pdf').textContent = 'שמירה מקומית כ-PDF';
        }
      } else if (sheet) {
        printSheet(sheet);
      }
    };

    $('rep_print').onclick = () => {
      const sheet = $('reportSheet');
      if (sheet) printSheet(sheet);
    };

    render();
    d.showModal();
  }

  function printSheet(sheet) {
    let pa = $('printArea');
    if (!pa) {
      pa = document.createElement('div');
      pa.id = 'printArea';
      pa.hidden = true;
      document.body.appendChild(pa);
    }
    pa.innerHTML = sheet.outerHTML;
    pa.hidden = false;
    window.print();
    setTimeout(() => (pa.hidden = true), 500);
  }

  // ---- Wire up buttons & export hooks ----
  function wireButtons() {
    bindPwToggles(document);
    if ($('btnReports')) $('btnReports').onclick = openReportsModal;
    if ($('btnPass')) $('btnPass').onclick = openChangePassword;
    if ($('btnLogout')) $('btnLogout').onclick = doLogout;
    if ($('btnLogoutSetup')) $('btnLogoutSetup').onclick = doLogout;
    if ($('btnFixed')) $('btnFixed').onclick = () => openFixedExpensesModal(null);
    if ($('btnAddPdc')) $('btnAddPdc').onclick = () => openAddPdcModal(1);
    if ($('btnAddSup')) $('btnAddSup').onclick = () => openSupplierModal(null);
  }

  window.VAAD_EXT_API = {
    loadExtFromDocs,
    renderPanels() {
      renderPdcPanel();
      renderSuppliersPanel();
    },
    openAddPdcModal,
    openFixedExpensesModal,
    openSupplierModal,
    openReportsModal,
    openChangePassword,
    savePdcList: (items) => saveExtDoc('pdc', [...EXT.pdc, ...items]),
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      wireButtons();
      initAuthGate();
    });
  } else {
    wireButtons();
    initAuthGate();
  }
})();
