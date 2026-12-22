'use strict';

/* ========== التخزين المشفّر ========== */
const VAULT = 'schoolVault', LEGACY = 'schoolSystem', FAILS = 'schoolFails';
const ROLES = { admin: 'مدير', editor: 'موظف إدخال', viewer: 'مشاهدة فقط' };
const ITERATIONS = 600000, IDLE_MINUTES = 10, MIN_PASS = 8;
const emptyDB = () => ({ school: { name: '', directorate: '', year: '2026/2027', stage: 'إعدادي', manager: '', warnDays: 10 },
  students: [], budget: [], closed: false, roles: {}, log: [] });
let db = null, vault = null, dek = null, user = null;

const read = k => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
const toB64 = buf => { let t = ''; for (const b of new Uint8Array(buf)) t += String.fromCharCode(b); return btoa(t); };
const fromB64 = t => Uint8Array.from(atob(t), c => c.charCodeAt(0));
const random = n => crypto.getRandomValues(new Uint8Array(n));
const AES = iv => ({ name: 'AES-GCM', iv });

async function passKey(pass, salt) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['wrapKey', 'unwrapKey']);
}
/* مفتاح بيانات واحد، ونسخة منه مقفولة بكلمة مرور كل مستخدم */
async function userRecord(name, pass, key) {
  const salt = random(16), iv = random(12);
  const wrapped = await crypto.subtle.wrapKey('raw', key, await passKey(pass, salt), AES(iv));
  return { name, salt: toB64(salt), iv: toB64(iv), key: toB64(wrapped) };
}
async function openVault(v, name, pass) {
  const u = v.users.find(x => x.name === name);
  if (!u) throw new Error('no user');
  const key = await crypto.subtle.unwrapKey('raw', fromB64(u.key), await passKey(pass, fromB64(u.salt)),
    AES(fromB64(u.iv)), { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
  const plain = await crypto.subtle.decrypt(AES(fromB64(v.iv)), key, fromB64(v.data));
  return { key, data: JSON.parse(new TextDecoder().decode(plain)) };
}

let queue = Promise.resolve();
function save() {
  const text = JSON.stringify(db), key = dek, v = vault;
  queue = queue.then(async () => {
    const iv = random(12);
    v.data = toB64(await crypto.subtle.encrypt(AES(iv), key, new TextEncoder().encode(text)));
    v.iv = toB64(iv);
    localStorage.setItem(VAULT, JSON.stringify(v));
  }).catch(() => alert('تعذّر الحفظ في المتصفح. صدّر نسخة احتياطية الآن.'));
  return queue;
}
function log(action) {
  db.log.unshift({ time: new Date().toLocaleString('ar-EG'), user: user.name, action });
  db.log.length = Math.min(db.log.length, 1000);
}
const commit = action => { log(action); return save(); };
const isAdmin = () => user?.role === 'admin';
const canEdit = () => !!user && user.role !== 'viewer' && !db.closed;

/* ========== أدوات مساعدة ========== */
const $ = s => document.querySelector(s);
const view = $('#view');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const today = () => new Date().toLocaleDateString('en-CA');
const SUBJECTS = ['اللغة العربية', 'اللغة الأجنبية', 'الرياضيات', 'العلوم', 'الدراسات'];
const grades = () => ({ 'ابتدائي': [1,2,3,4,5,6], 'إعدادي': [1,2,3], 'ثانوي': [1,2,3] })[db.school.stage];
const filter = { grade: '', cls: '' };

const FIELDS = [
  ['name','اسم الطالب','text',true], ['nid','الرقم القومي','text'], ['birth','تاريخ الميلاد','date'],
  ['gender','النوع','select',['ذكر','أنثى']], ['religion','الديانة','select',['مسلم','مسيحي']],
  ['grade','الصف','select',null], ['cls','الفصل','number',true],
  ['status','حالة القيد','select',['مستجد','منقول','باق للإعادة','محول']], ['merge','دمج','select',['لا','نعم']],
  ['guardian','ولي الأمر','text'], ['phone','الهاتف','tel'], ['address','العنوان','text'],
];

const inClass = s => (!filter.grade || s.grade == filter.grade) && (!filter.cls || s.cls == filter.cls);
const sorted = test => db.students.filter(s => inClass(s) && (!test || test(s)))
  .sort((a, b) => a.grade - b.grade || a.cls - b.cls || a.name.localeCompare(b.name, 'ar'));

function page(title, html, { filters = true, print = true } = {}) {
  const opts = grades().map(g => `<option ${filter.grade == g ? 'selected' : ''}>${g}</option>`).join('');
  view.innerHTML = `<div class="panel"><h2>${title}</h2><div class="bar">
    ${filters ? `<label>الصف<select id="fGrade"><option value="">الكل</option>${opts}</select></label>
    <label>الفصل<input id="fCls" type="number" min="1" value="${esc(filter.cls)}" placeholder="الكل"></label>` : ''}
    ${print ? '<button data-act="print">🖨️ طباعة</button>' : ''}</div>${html}</div>`;
}

/* جدول عام: cols = [[العنوان, دالة تُرجع HTML]] */
function table(cols, rows) {
  if (!rows.length) return '<p>لا توجد بيانات لعرضها.</p>';
  return `<div class="table-wrap"><table><thead><tr><th>م</th>${cols.map(c => `<th>${c[0]}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((r, i) => `<tr><td>${i + 1}</td>${cols.map(c => `<td>${c[1](r)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

const col = (label, key) => [label, s => esc(s[key])];
const BASIC = [col('الاسم','name'), col('الصف','grade'), col('الفصل','cls')];
const input = (s, key, type = 'text') => {
  const off = canEdit() ? '' : 'disabled';
  if (type === 'checkbox') return `<input type="checkbox" data-id="${s.id}" data-key="${key}" ${s[key] ? 'checked' : ''} ${off}>`;
  return `<input type="${type}" ${type === 'number' ? 'min="0"' : ''} data-id="${s.id}" data-key="${key}" value="${esc(s[key])}" ${off}>`;
};

function list(title, cols, test) {
  page(title, table(cols, sorted(test)));
}

/* خطاب/نموذج لطالب واحد */
function letterPage(title, body, test) {
  const students = sorted(test);
  if (!students.some(s => s.id === filter.student)) filter.student = students[0]?.id;
  const s = students.find(x => x.id === filter.student);
  const sc = db.school;
  page(title, `<div class="bar"><label>الطالب<select id="fStudent">${students.map(x =>
    `<option value="${x.id}" ${x.id === filter.student ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label></div>
    ${s ? `<div class="letter"><div>مديرية: ${esc(sc.directorate)}<br>مدرسة: ${esc(sc.name)}</div><h2>${title}</h2>
    <p>${body(s)}</p><p>الطالب/ة: <b>${esc(s.name)}</b> — الرقم القومي: ${esc(s.nid)}<br>
    الصف: ${esc(s.grade)} ${sc.stage} — الفصل: ${esc(s.cls)} — العام الدراسي: ${esc(sc.year)}</p>
    <p>تحريرًا في: ${today()}</p><div class="sign"><span>شؤون الطلبة</span><span>مدير المدرسة: ${esc(sc.manager)}</span></div></div>`
    : '<p>لا يوجد طلاب.</p>'}`);
}

/* ========== الصفحات ========== */
const pages = {
  home() {
    const count = t => db.students.filter(t).length;
    view.innerHTML = `<div class="stats">
      ${[['إجمالي الطلبة', db.students.length], ['بنين', count(s => s.gender === 'ذكر')], ['بنات', count(s => s.gender === 'أنثى')],
         ['دمج', count(s => s.merge === 'نعم')]].map(([l, n]) => `<div class="card">${l}<b>${n}</b></div>`).join('')}
      </div>${db.closed ? '<p><b>🔒 القيد مغلق: التعديل متوقف.</b></p>' : ''}
      <div class="menu">${MENU.filter(([, items]) => isAdmin() || items.some(([id]) => !ADMIN_PAGES.includes(id))).map(([group, items]) => `<div class="card"><h3>${group}</h3>
        ${items.filter(([id]) => isAdmin() || !ADMIN_PAGES.includes(id)).map(([id, label]) => `<button data-page="${id}">${label}</button>`).join('')}</div>`).join('')}</div>`;
  },

  users() {
    page('المستخدمون', `<form id="userForm" class="bar"><label>اسم المستخدم<input name="name" required maxlength="30"></label>
      <label>كلمة المرور<input name="pass" type="password" minlength="${MIN_PASS}" autocomplete="new-password" required></label>
      <label>الصلاحية<select name="role">${Object.entries(ROLES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
      <button>حفظ المستخدم</button></form>
      <p>لتغيير كلمة مرور مستخدم أو صلاحيته، اكتب اسمه نفسه ثم احفظ.</p>` +
      table([col('اسم المستخدم','name'), ['الصلاحية', u => ROLES[db.roles[u.name]]],
        ['', u => u.name === user.name ? 'أنت' : `<button class="danger" data-act="delUser" data-id="${esc(u.name)}">حذف</button>`]], vault.users),
      { filters: false, print: false });
  },

  log() {
    page('سجل الأمان', table([col('الوقت','time'), col('المستخدم','user'), col('الحدث','action')], db.log), { filters: false });
  },

  school() {
    const f = [['name','اسم المدرسة'], ['directorate','المديرية / الإدارة'], ['year','العام الدراسي'], ['manager','مدير المدرسة'], ['warnDays','أيام الغياب الموجبة للإنذار','number']];
    page('بيانات المدرسة', `<form id="schoolForm" class="grid">${f.map(([k, l, t = 'text']) =>
      `<label>${l}<input name="${k}" type="${t}" value="${esc(db.school[k])}"></label>`).join('')}
      <label>المرحلة<select name="stage">${['ابتدائي','إعدادي','ثانوي'].map(x => `<option ${db.school.stage === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
      <button>حفظ البيانات</button></form>`, { filters: false, print: false });
  },

  students() {
    page('بيانات الطلبة', `<div class="bar"><button data-act="add">➕ إضافة طالب</button></div>` + table(
      [...BASIC, col('الرقم القومي','nid'), col('الحالة','status'),
       ['إجراءات', s => `<button data-act="edit" data-id="${s.id}">تعديل</button> <button class="danger" data-act="del" data-id="${s.id}">حذف</button>`]], sorted()));
  },

  classes: () => list('قوائم الفصول', [...BASIC, col('النوع','gender')]),
  register: () => list('سجلات القيد', [...BASIC, col('الرقم القومي','nid'), col('الميلاد','birth'), col('ولي الأمر','guardian'), col('العنوان','address'), col('الحالة','status')]),
  lists: () => list('قوائم الطلبة', [...BASIC, col('الهاتف','phone'), ['ملاحظات', () => '']]),
  transferred: () => list('الطلبة المحولون', [...BASIC, col('ولي الأمر','guardian')], s => s.status === 'محول'),
  merge: () => list('طلبة الدمج', [...BASIC, ['ملاحظات المتابعة', s => input(s, 'mergeNote')]], s => s.merge === 'نعم'),
  christians: () => list('قائمة الطلبة المسيحيين', BASIC, s => s.religion === 'مسيحي'),
  newcomers: () => list('سجل المستجدين', [...BASIC, col('الرقم القومي','nid'), col('الميلاد','birth')], s => s.status === 'مستجد'),
  repeaters: () => list('سجلات الباقين', [...BASIC, col('ولي الأمر','guardian')], s => s.status === 'باق للإعادة'),

  yearwork: () => list('كشوف أعمال السنة', [...BASIC, ...SUBJECTS.map((n, i) => [n, s => input(s, 'm' + i, 'number')]),
    ['المجموع', s => `<b data-total="${s.id}">${total(s)}</b>`]]),
  conduct: () => list('المواظبة والسلوك', [...BASIC, ['أيام الغياب', s => input(s, 'absent', 'number')], ['درجة السلوك', s => input(s, 'behavior', 'number')]]),
  coordination() {
    page('سجلات التنسيق (ترتيب الطلبة بالمجموع)', table([...BASIC, ['المجموع', total]], sorted().sort((a, b) => total(b) - total(a))));
  },

  warnings: () => letterPage('إنذار غياب', s => `نحيط ولي الأمر علمًا بأن الطالب تغيب ${esc(s.absent)} يومًا، ونرجو الحضور إلى المدرسة.`,
    s => Number(s.absent) >= Number(db.school.warnDays)),
  certificate: () => letterPage('إفادة قيد', () => 'تفيد المدرسة بأن الطالب المذكور مقيد بها.'),
  insurance: () => letterPage('طلب تأمين صحي', () => 'برجاء اتخاذ اللازم نحو تقديم خدمة التأمين الصحي للطالب المذكور.'),
  transferReq: () => letterPage('طلب تحويل', () => 'برجاء الموافقة على تحويل الطالب المذكور إلى مدرسة: ................................'),
  fileReceipt: () => letterPage('إقرار استلام ملف', () => 'أقر أنا ولي أمر الطالب المذكور بأني استلمت ملفه كاملًا.<br>الاسم: ..................... التوقيع: .....................'),

  dental: () => list('كشف الأسنان', [...BASIC, ['تم الكشف', s => input(s, 'dental', 'checkbox')], ['ملاحظات', s => input(s, 'dentalNote')]]),
  books: () => list('تسليم الكتب', [...BASIC, ['تم التسليم', s => input(s, 'books', 'checkbox')], ['تاريخ التسليم', s => input(s, 'booksDate', 'date')], ['التوقيع', () => '']]),
  fees: () => {
    list('المصروفات المدرسية', [...BASIC, ['المسدد (ج.م)', s => input(s, 'paid', 'number')], ['رقم الإيصال', s => input(s, 'receipt')]]);
    view.firstElementChild.insertAdjacentHTML('beforeend', `<p>الإجمالي المسدد: <b id="feesTotal">${feesTotal()}</b> ج.م</p>`);
  },

  cards() {
    page('كارنيهات الطلبة', `<div class="cards">${sorted().map(s => `<div class="id-card"><strong>${esc(db.school.name)}</strong>
      الاسم: ${esc(s.name)}<br>الصف: ${esc(s.grade)} ${db.school.stage} — الفصل: ${esc(s.cls)}<br>العام: ${esc(db.school.year)}<br>ختم المدرسة:</div>`).join('') || '<p>لا يوجد طلاب.</p>'}</div>`);
  },

  closing() {
    page('غلق القيد والسلوك', `<p>عدد المقيدين: <b>${db.students.length}</b></p>
      <p>الحالة: <b>${db.closed ? 'مغلق 🔒' : 'مفتوح'}</b></p>
      <div class="bar"><button data-act="close">${db.closed ? 'فتح القيد' : 'غلق القيد'}</button></div>`, { filters: false });
  },

  budget() {
    const sum = t => db.budget.filter(b => b.type === t).reduce((a, b) => a + b.amount, 0);
    page('ميزانية المدرسة', `<form id="budgetForm" class="bar"><label>البيان<input name="title" required></label>
      <label>النوع<select name="type"><option>إيراد</option><option>مصروف</option></select></label>
      <label>المبلغ<input name="amount" type="number" min="0.01" step="0.01" required></label><button>إضافة</button></form>
      <p>الإيرادات: <b>${sum('إيراد')}</b> — المصروفات: <b>${sum('مصروف')}</b> — الرصيد: <b>${(sum('إيراد') - sum('مصروف')).toFixed(2)}</b> ج.م</p>` +
      table([col('التاريخ','date'), col('البيان','title'), col('النوع','type'), col('المبلغ','amount'),
        ['', b => `<button class="danger no-print" data-act="delBudget" data-id="${b.id}">حذف</button>`]], db.budget), { filters: false });
  },

  settings() {
    page('حفظ البيانات والإعدادات', `<p>التغييرات تُحفظ تلقائيًا ومشفّرة في هذا المتصفح. خذ نسخة احتياطية بانتظام.</p>
      ${isAdmin() ? `<div class="bar"><button data-act="export">⬇️ تصدير نسخة احتياطية مشفّرة</button></div>
      <form id="importForm" class="bar"><label>ملف النسخة<input type="file" name="file" accept=".json" required></label>
      <label>اسم مستخدم في النسخة<input name="name" required></label>
      <label>كلمة مروره<input type="password" name="pass" required></label><button>استعادة النسخة</button></form>` : ''}
      <form id="passForm" class="bar"><label>كلمة المرور الحالية<input type="password" name="old" required></label>
      <label>الجديدة<input type="password" name="new" minlength="${MIN_PASS}" autocomplete="new-password" required></label><button>تغيير كلمة المرور</button></form>`,
      { filters: false, print: false });
  },
};

const MENU = [
  ['البيانات الأساسية', [['school','بيانات المدرسة'], ['students','بيانات الطلبة'], ['classes','قوائم الفصول'], ['register','سجلات القيد']]],
  ['الطلبة', [['transferred','المحولون'], ['lists','قوائم الطلبة'], ['merge','الدمج'], ['christians','المسيحيون']]],
  ['الكشوف', [['yearwork','أعمال السنة'], ['conduct','المواظبة والسلوك'], ['newcomers','سجل المستجدين'], ['repeaters','سجلات الباقين']]],
  ['الخدمات', [['certificate','إضافة مدرسية (إفادة قيد)'], ['warnings','إنذارات الغياب'], ['insurance','طلب تأمين صحي'], ['dental','كشف الأسنان']]],
  ['السجلات الإدارية', [['coordination','سجلات التنسيق'], ['fees','المصروفات المدرسية'], ['cards','كارنيهات الطلبة'], ['closing','غلق القيد والسلوك']]],
  ['الكتب والملفات', [['books','تسليم الكتب'], ['transferReq','طلب تحويل'], ['fileReceipt','إقرار استلام ملف'], ['settings','حفظ التغييرات والإعدادات']]],
  ['المالية', [['budget','ميزانية المدرسة']]],
  ['الأمان', [['users','المستخدمون'], ['log','سجل الأمان']]],
];

const total = s => SUBJECTS.reduce((a, _, i) => a + (Number(s['m' + i]) || 0), 0);
const feesTotal = () => sorted().reduce((a, s) => a + (Number(s.paid) || 0), 0);

const ADMIN_PAGES = ['users', 'log', 'school', 'closing'];
let current = 'home';
function go(name) {
  if (!user) return;
  if (ADMIN_PAGES.includes(name) && !isAdmin()) return alert('هذه الصفحة للمدير فقط.');
  current = name; pages[name]();
  if (name === 'students' && !canEdit()) view.querySelectorAll('[data-act=add],[data-act=edit],[data-act=del]').forEach(b => b.disabled = true);
  if (name === 'budget' && user.role === 'viewer') view.querySelectorAll('#budgetForm, [data-act=delBudget]').forEach(b => b.hidden = true);
}

/* ========== نافذة الطالب ========== */
let editingId = null;
function openStudent(id) {
  if (!canEdit()) return alert('التعديل غير مسموح.');
  editingId = id;
  const s = db.students.find(x => x.id === id) || { grade: filter.grade || 1, cls: filter.cls || 1, status: 'مستجد' };
  $('#studentFields').innerHTML = FIELDS.map(([k, l, t, extra]) => {
    if (t === 'select') return `<label>${l}<select name="${k}">${(extra || grades()).map(o => `<option ${s[k] == o ? 'selected' : ''}>${o}</option>`).join('')}</select></label>`;
    return `<label>${l}<input name="${k}" type="${t}" value="${esc(s[k])}" ${extra ? 'required' : ''} ${t === 'number' ? 'min="1"' : ''} ${k === 'nid' ? 'pattern="\\d{14}" title="14 رقمًا" inputmode="numeric"' : ''}></label>`;
  }).join('');
  $('#studentDialog').returnValue = '';
  $('#studentDialog').showModal();
}

$('#studentDialog').addEventListener('close', e => {
  if (e.target.returnValue !== 'save' || !canEdit()) return;
  const data = Object.fromEntries(new FormData($('#studentForm')));
  data.name = data.name.trim();
  if (!data.name) return alert('اكتب اسم الطالب.');
  if (data.nid && db.students.some(s => s.nid === data.nid && s.id !== editingId)) return alert('الرقم القومي مسجل لطالب آخر.');
  const old = db.students.find(s => s.id === editingId);
  if (old) Object.assign(old, data);
  else db.students.push({ id: Date.now().toString(36), ...data });
  commit(`${old ? 'تعديل' : 'إضافة'} الطالب: ${data.name}`); go(current);
});

/* ========== الأحداث ========== */
const actions = {
  print: () => window.print(),
  add: () => openStudent(null),
  edit: id => openStudent(id),
  del(id) {
    if (!canEdit()) return alert('التعديل غير مسموح.');
    const s = db.students.find(x => x.id === id);
    if (confirm('حذف هذا الطالب نهائيًا؟')) { db.students = db.students.filter(x => x !== s); commit(`حذف الطالب: ${s.name}`); go(current); }
  },
  delBudget(id) {
    if (user.role === 'viewer') return;
    const item = db.budget.find(b => b.id === id);
    if (confirm('حذف البند؟')) { db.budget = db.budget.filter(b => b !== item); commit(`حذف بند ميزانية: ${item.title} (${item.amount})`); go(current); }
  },
  close() {
    if (isAdmin() && confirm('تأكيد تغيير حالة القيد؟')) { db.closed = !db.closed; commit(db.closed ? 'غلق القيد' : 'فتح القيد'); go(current); }
  },
  delUser(name) {
    if (!isAdmin() || name === user.name || !confirm(`حذف المستخدم ${name}؟`)) return;
    vault.users = vault.users.filter(u => u.name !== name);
    delete db.roles[name];
    commit(`حذف المستخدم: ${name}`); go(current);
  },
  async export() {
    if (!isAdmin()) return;
    await commit('تصدير نسخة احتياطية');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(vault)], { type: 'application/json' }));
    a.download = `school-backup-${today()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  },
};

view.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.page) go(b.dataset.page);
  else if (b.dataset.act) actions[b.dataset.act](b.dataset.id);
});

view.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'fGrade') { filter.grade = t.value; go(current); }
  else if (t.id === 'fCls') { filter.cls = t.value; go(current); }
  else if (t.id === 'fStudent') { filter.student = t.value; go(current); }
  else if (t.dataset.key && canEdit()) {
    const s = db.students.find(x => x.id === t.dataset.id);
    s[t.dataset.key] = t.type === 'checkbox' ? t.checked : t.value;
    commit(`تعديل في «${view.querySelector('h2').textContent}» للطالب: ${s.name}`);
    const cell = view.querySelector(`[data-total="${s.id}"]`);
    if (cell) cell.textContent = total(s);
    if ($('#feesTotal')) $('#feesTotal').textContent = feesTotal();
  }
});

const forms = {
  schoolForm(data) {
    if (!isAdmin()) return;
    Object.assign(db.school, data); filter.grade = ''; commit('تعديل بيانات المدرسة'); alert('تم الحفظ');
  },
  budgetForm(data) {
    if (user.role === 'viewer') return;
    db.budget.push({ id: Date.now().toString(36), date: today(), ...data, amount: Number(data.amount) });
    commit(`إضافة ${data.type}: ${data.title} (${data.amount})`); go('budget');
  },
  async passForm(data, form) {
    try { await openVault(vault, user.name, data.old); }
    catch (e) { commit('محاولة فاشلة لتغيير كلمة المرور'); return alert('كلمة المرور الحالية غير صحيحة.'); }
    const rec = await userRecord(user.name, data.new, dek);
    vault.users = vault.users.map(u => u.name === user.name ? rec : u);
    await commit('تغيير كلمة المرور'); form.reset(); alert('تم تغيير كلمة المرور');
  },
  async userForm(data) {
    if (!isAdmin()) return;
    const name = data.name.trim();
    if (!name) return;
    if (name === user.name) return alert('غيّر كلمة مرورك من صفحة الإعدادات.');
    const exists = vault.users.some(u => u.name === name);
    if (exists && !confirm('المستخدم موجود. تحديث كلمة مروره وصلاحيته؟')) return;
    const rec = await userRecord(name, data.pass, dek);
    vault.users = [...vault.users.filter(u => u.name !== name), rec];
    db.roles[name] = data.role;
    await commit(`${exists ? 'تحديث' : 'إضافة'} المستخدم: ${name} (${ROLES[data.role]})`); go('users');
  },
  async importForm(data) {
    if (!isAdmin()) return;
    let backup;
    try {
      backup = JSON.parse(await data.file.text());
      await openVault(backup, data.name.trim(), data.pass);
    } catch (e) { commit('محاولة فاشلة لاستعادة نسخة'); return alert('الملف أو بيانات الدخول غير صحيحة.'); }
    if (!confirm('سيتم استبدال كل البيانات والمستخدمين. متابعة؟')) return;
    await queue;
    localStorage.setItem(VAULT, JSON.stringify(backup));
    await forget();
    logout(); alert('تمت الاستعادة. ادخل بحساب من النسخة.');
  },
};

view.addEventListener('submit', async e => {
  e.preventDefault();
  const form = e.target, button = form.querySelector('button');
  button.disabled = true;
  try { await forms[form.id](Object.fromEntries(new FormData(form)), form); }
  finally { button.disabled = false; }
});

/* ========== تذكّر المدير على هذا الجهاز ========== */
/* يُحفظ مفتاح التشفير (وليس كلمة المرور) في المتصفح حتى يضغط المدير «خروج» */
function sessionStore(mode, run) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('schoolSession', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('s');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('s', mode), req = run(tx.objectStore('s'));
      tx.oncomplete = () => { open.result.close(); resolve(req.result); };
      tx.onerror = () => { open.result.close(); reject(tx.error); };
    };
  });
}
const remember = () => sessionStore('readwrite', s => s.put({ name: user.name, key: dek }, 'admin')).catch(console.warn);
const forget = () => sessionStore('readwrite', s => s.delete('admin')).catch(console.warn);

async function autoLogin() {
  try {
    const saved = await sessionStore('readonly', s => s.get('admin'));
    const v = read(VAULT);
    if (!saved || !v || !v.users.some(u => u.name === saved.name)) return;
    const plain = await crypto.subtle.decrypt(AES(fromB64(v.iv)), saved.key, fromB64(v.data));
    const data = JSON.parse(new TextDecoder().decode(plain));
    if (data.roles[saved.name] !== 'admin' || user) return;
    vault = v;
    load(data, saved.key, saved.name);
    await commit('دخول تلقائي للمدير');
    showApp();
  } catch (e) { console.warn(e); forget(); }
}

function load(data, key, name) {
  db = { ...emptyDB(), ...data };
  const safe = x => /^\w+$/.test(x.id);
  db.students = db.students.filter(safe); db.budget = db.budget.filter(safe);
  dek = key; user = { name, role: ROLES[db.roles[name]] ? db.roles[name] : 'viewer' };
}

function showApp() {
  loginForm.reset();
  $('#login').hidden = true;
  $('#app').hidden = false;
  $('#today').textContent = `${user.name} (${ROLES[user.role]}) — ${today()}`;
  resetIdle();
  go('home');
}

/* ========== الدخول والخروج ========== */
const loginForm = $('#loginForm');
localStorage.removeItem('schoolLastAdmin');
function showLogin() {
  const v = read(VAULT), legacy = !v && read(LEGACY), setup = !v && !legacy;
  $('#showPass').checked = false;
  loginForm.password.type = 'password';
  loginForm.password.minLength = setup ? MIN_PASS : 0;
  loginForm.username.value = '';
  loginForm.username.focus();
}

async function firstRun(name, pass) {
  const legacy = read(LEGACY);
  if (legacy) {
    let h = 5381; for (const c of pass) h = (h * 33 ^ c.charCodeAt(0)) >>> 0;
    if (String(h) !== legacy.pass) throw new Error('كلمة المرور غير صحيحة.');
  }
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  vault = { v: 2, users: [await userRecord(name, pass, key)] };
  const { pass: _, ...rest } = legacy || {};
  db = { ...emptyDB(), ...rest, roles: { [name]: 'admin' } };
  dek = key; user = { name, role: 'admin' };
  await commit('إنشاء حساب المدير');
  if (localStorage.getItem(VAULT)) localStorage.removeItem(LEGACY);
}

async function signIn(name, pass) {
  const lock = read(FAILS) || { count: 0, until: 0, list: [] };
  if (Date.now() < lock.until) throw new Error(`محاولات كثيرة. انتظر ${Math.ceil((lock.until - Date.now()) / 1000)} ثانية.`);
  vault = read(VAULT);
  let opened;
  try { opened = await openVault(vault, name, pass); }
  catch (e) {
    lock.count++;
    lock.list = [{ time: new Date().toLocaleString('ar-EG'), user: name.slice(0, 30), action: 'محاولة دخول فاشلة' }, ...lock.list].slice(0, 50);
    if (lock.count >= 5) { lock.until = Date.now() + 60000 * (lock.count - 4); }
    localStorage.setItem(FAILS, JSON.stringify(lock));
    throw new Error('اسم المستخدم أو كلمة المرور غير صحيحة.');
  }
  load(opened.data, opened.key, name);
  db.log = [...lock.list, ...db.log];
  localStorage.removeItem(FAILS);
  await commit('تسجيل دخول');
}

loginForm.addEventListener('submit', async e => {
  e.preventDefault();
  if (!crypto.subtle) return alert('هذا المتصفح لا يدعم التشفير. استخدم إصدارًا حديثًا من Chrome أو Edge أو Firefox.');
  const name = loginForm.username.value.trim(), pass = loginForm.password.value;
  const button = loginForm.querySelector('button');
  button.disabled = true;
  try {
    if (read(VAULT)) await signIn(name, pass);
    else {
      if (!name) throw new Error('اكتب اسم المستخدم.');
      await firstRun(name, pass);
    }
    if (isAdmin()) await remember(); else await forget();
    showApp();
  } catch (err) { alert(err.message); }
  finally { button.disabled = false; }
});

function logout(reason) {
  if (!user) return;
  if (typeof reason === 'string') commit(reason);
  clearTimeout(idleTimer);
  db = vault = dek = user = null;
  Object.assign(filter, { grade: '', cls: '', student: undefined });
  if ($('#studentDialog').open) $('#studentDialog').close('cancel');
  $('#studentFields').innerHTML = view.innerHTML = '';
  $('#app').hidden = true; $('#login').hidden = false;
  showLogin();
}
let idleTimer;
function resetIdle() {
  clearTimeout(idleTimer);
  if (user && !isAdmin()) idleTimer = setTimeout(() => logout('خروج تلقائي لعدم النشاط'), IDLE_MINUTES * 60000);
}
['click', 'keydown', 'input'].forEach(ev => document.addEventListener(ev, resetIdle, true));
/* نافذتان مفتوحتان قد تمسح إحداهما تعديلات الأخرى */
$('#showPass').addEventListener('change', e => { loginForm.password.type = e.target.checked ? 'text' : 'password'; });
window.addEventListener('storage', e => { if (e.key === VAULT) logout(); });
showLogin();
autoLogin();
$('#homeBtn').addEventListener('click', () => go('home'));
$('#logoutBtn').addEventListener('click', async () => { await forget(); logout('تسجيل خروج'); });
