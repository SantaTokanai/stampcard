import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-app.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-functions.js";
import { initIconsTab } from "./admin-icons.js";

// Firebase 設定（index.htmlと同じプロジェクト）
const firebaseConfig = {
  apiKey: "AIzaSyBI_XbbC78cXCBmm6ue-h0HJ15dNsDAnzo",
  authDomain: "stampcard-project.firebaseapp.com",
  projectId: "stampcard-project",
  storageBucket: "stampcard-project.firebasestorage.app",
  messagingSenderId: "808808121881",
  appId: "1:808808121881:web:57f6d536d40fc2d30fcc88"
};

const app = initializeApp(firebaseConfig);
const functions = getFunctions(app);

const adminGetSubmissionsFunc = httpsCallable(functions, 'adminGetSubmissions');
const adminSetShippingUrlFunc = httpsCallable(functions, 'adminSetShippingUrl');
const adminGetRequestsFunc = httpsCallable(functions, 'adminGetRequests');
const adminMarkRequestDoneFunc = httpsCallable(functions, 'adminMarkRequestDone');
const adminGetUsersListFunc = httpsCallable(functions, 'adminGetUsersList');
const adminGetUserDetailFunc = httpsCallable(functions, 'adminGetUserDetail');
const adminGetKnownFieldNamesFunc = httpsCallable(functions, 'adminGetKnownFieldNames');
const adminSetUserFieldFunc = httpsCallable(functions, 'adminSetUserField');

// --- DOM要素：ログイン・共通 ---
const adminLoginSection = document.getElementById('admin-login-section');
const adminPasswordInput = document.getElementById('admin-password');
const adminLoginBtn = document.getElementById('admin-login-btn');
const adminLoginMsg = document.getElementById('admin-login-msg');
const adminDashboard = document.getElementById('admin-dashboard');
const adminLogoutBtn = document.getElementById('admin-logout-btn');

// 独自の確認ダイアログ用のDOM要素
const confirmModal = document.getElementById('confirm-modal');
const confirmModalMessage = document.getElementById('confirm-modal-message');
const confirmModalOk = document.getElementById('confirm-modal-ok');
const confirmModalCancel = document.getElementById('confirm-modal-cancel');

// 独自の確認ダイアログを表示し、「実行する」が押されたらtrue、「キャンセル」ならfalseを返す
function showConfirmModal(message) {
  return new Promise((resolve) => {
    confirmModalMessage.textContent = message;
    confirmModal.style.display = 'flex';

    function cleanup(result) {
      confirmModal.style.display = 'none';
      confirmModalOk.removeEventListener('click', onOk);
      confirmModalCancel.removeEventListener('click', onCancel);
      resolve(result);
    }
    function onOk() { cleanup(true); }
    function onCancel() { cleanup(false); }

    confirmModalOk.addEventListener('click', onOk);
    confirmModalCancel.addEventListener('click', onCancel);
  });
}

// --- DOM要素：タブ ---
const adminTabBtnGoods = document.getElementById('admin-tab-btn-goods');
const adminTabBtnRequests = document.getElementById('admin-tab-btn-requests');
const ENGINE_TABS = ['users', 'gift', 'stamps', 'card'];
const tabBtns = {};
['goods', 'requests', 'users', 'gift', 'stamps', 'card', 'help'].forEach(k => { tabBtns[k] = document.getElementById('admin-tab-btn-' + k); });
const adminTabBtnHelp = document.getElementById('admin-tab-btn-help');
const adminTabDesc = document.getElementById('admin-tab-desc');
const adminPanelGoods = document.getElementById('admin-panel-goods');
const adminPanelRequests = document.getElementById('admin-panel-requests');
const adminPanelIcons = document.getElementById('admin-panel-icons');
const adminPanelHelp = document.getElementById('admin-panel-help');

// --- DOM要素：グッズ交換 ---
const adminEventSelect = document.getElementById('admin-event-select');
const adminSummary = document.getElementById('admin-summary');
const adminSubmissionsList = document.getElementById('admin-submissions-list');

// --- DOM要素：曲リクエスト ---
const adminRequestPendingOnly = document.getElementById('admin-request-pending-only');
const adminRequestSummary = document.getElementById('admin-request-summary');
const adminRequestsList = document.getElementById('admin-requests-list');


// --- 取得したデータの保持 ---
let allEvents = [];
let allSubmissions = [];
let allRequests = [];
let requestsLoaded = false;
let knownFieldNames = null; // keywordsの正規フィールド名一覧（初回だけ取得してキャッシュ）

// サーバー側と同じ禁止リスト（誤操作時に即座に気づけるよう、送信前にも確認する）
const PROTECTED_USER_FIELDS_CLIENT = [
  'password', 'secretQuestion', 'secretAnswerHash',
  'membershipPoint', 'stampPoint', 'colorsingPoint', 'totalPoint', 'spentPoint',
  'images', 'createdAt'
];

async function ensureKnownFieldNames() {
  if (knownFieldNames) return knownFieldNames;
  try {
    const result = await adminGetKnownFieldNamesFunc({ adminPassword: currentAdminPassword });
    knownFieldNames = result.data.success ? result.data.fieldNames : [];
  } catch (err) {
    console.error('adminGetKnownFieldNames error:', err);
    knownFieldNames = [];
  }
  return knownFieldNames;
}
let currentAdminPassword = '';

// 🆕 アイコンタブ（画像アップロード・スタンプ配置・ユーザーへのアイコン付与）
const iconsTab = initIconsTab({
  functions,
  httpsCallable,
  getPassword: () => currentAdminPassword,
  escapeHtml,
  showConfirmModal,
  onGroupChange: (group) => switchTab(group, true),
  onEventsChanged: () => { eventsStale = true; }
});
let goodsView = 'apps';
let eventsStale = false;

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function formatNumber(num) {
  return num.toLocaleString('ja-JP');
}

function formatDate(millis) {
  if (!millis) return '日時不明';
  const d = new Date(millis);
  return d.toLocaleString('ja-JP');
}

const statusLabel = {
  open: '受付中',
  preview: '下見のみ',
  closed: '終了'
};

/* ==========================================================
   グッズ交換タブ
   ========================================================== */

function renderEventSelect() {
  adminEventSelect.innerHTML = allEvents.map(ev => {
    const label = `${ev.title}（${statusLabel[ev.status] || ev.status}）`;
    return `<option value="${escapeHtml(ev.id)}">${escapeHtml(label)}</option>`;
  }).join('');
}

function renderForSelectedEvent() {
  const eventId = adminEventSelect.value;
  const list = allSubmissions.filter(s => s.eventId === eventId);

  const totalSpent = list.reduce((sum, s) => sum + (s.totalSpent || 0), 0);
  adminSummary.textContent = `申し込み件数: ${list.length}件 ／ 合計消費pt: ${formatNumber(totalSpent)}pt`;

  if (list.length === 0) {
    adminSubmissionsList.innerHTML = `<div class="note-text" style="text-align:center; padding:16px;">この交換会への申し込みはまだありません</div>`;
    return;
  }

  adminSubmissionsList.innerHTML = list.map(s => {
    const itemsText = s.items.map(i => `${escapeHtml(i.name)} × ${i.qty}個`).join('<br>');
    return `
      <div class="admin-submission-row" data-id="${escapeHtml(s.id)}">
        <div class="admin-submission-nickname">${escapeHtml(s.nickname)}</div>
        <div class="admin-submission-items">${itemsText}</div>
        <div class="admin-submission-footer">
          <span>${formatDate(s.confirmedAt)}</span>
          <span class="admin-submission-spent">${formatNumber(s.totalSpent)}pt</span>
        </div>
        <div class="admin-shipping-row">
          <input type="text" class="admin-shipping-input" placeholder="配送用URLを貼り付け" value="${escapeHtml(s.shippingUrl || '')}">
          <button class="admin-shipping-save-btn">保存</button>
        </div>
        <div class="admin-shipping-status"></div>
      </div>
    `;
  }).join('');
}

adminEventSelect.addEventListener('change', renderForSelectedEvent);

adminSubmissionsList.addEventListener('click', async (e) => {
  if (!e.target.classList.contains('admin-shipping-save-btn')) return;

  const row = e.target.closest('.admin-submission-row');
  const submissionId = row.dataset.id;
  const input = row.querySelector('.admin-shipping-input');
  const statusEl = row.querySelector('.admin-shipping-status');
  const url = input.value.trim();

  e.target.disabled = true;
  e.target.textContent = '保存中...';
  statusEl.textContent = '';

  try {
    await adminSetShippingUrlFunc({
      adminPassword: currentAdminPassword,
      submissionId,
      shippingUrl: url
    });
    statusEl.textContent = '✅ 保存しました';
    statusEl.style.color = '#2e7d32';

    const target = allSubmissions.find(s => s.id === submissionId);
    if (target) target.shippingUrl = url;

  } catch (err) {
    console.error('shipping url save error:', err);
    statusEl.textContent = '❌ 保存に失敗しました';
    statusEl.style.color = '#d32f2f';
  } finally {
    e.target.disabled = false;
    e.target.textContent = '保存';
  }
});

/* ==========================================================
   曲リクエストタブ
   ========================================================== */

function renderRequestsList() {
  const pendingOnly = adminRequestPendingOnly.checked;
  const list = pendingOnly ? allRequests.filter(r => !r.approved) : allRequests;

  const pendingCount = allRequests.filter(r => !r.approved).length;
  adminRequestSummary.textContent = `未対応: ${pendingCount}件 ／ 全体: ${allRequests.length}件`;

  if (list.length === 0) {
    adminRequestsList.innerHTML = `<div class="note-text" style="text-align:center; padding:16px;">該当するリクエストはありません</div>`;
    return;
  }

  adminRequestsList.innerHTML = list.map(r => `
    <div class="admin-request-row ${r.approved ? 'is-done' : ''}" data-id="${escapeHtml(r.id)}">
      <div class="admin-request-header">
        <div>
          <div class="admin-request-song">${escapeHtml(r.songTitle)}</div>
          <div class="admin-request-artist">${escapeHtml(r.artistName)}</div>
        </div>
        <span class="admin-request-badge ${r.approved ? 'done' : 'pending'}">${r.approved ? '対応済み' : '未対応'}</span>
      </div>
      <div class="admin-request-footer">
        <span>リクエスト者: <span class="admin-request-from">${escapeHtml(r.from)}</span> ／ ${formatDate(r.timestamp)}</span>
        ${r.approved ? '' : '<button class="admin-request-done-btn">歌い終わったら済みにする</button>'}
      </div>
    </div>
  `).join('');
}

adminRequestPendingOnly.addEventListener('change', renderRequestsList);

adminRequestsList.addEventListener('click', async (e) => {
  if (!e.target.classList.contains('admin-request-done-btn')) return;

  const row = e.target.closest('.admin-request-row');
  const requestId = row.dataset.id;

  e.target.disabled = true;
  e.target.textContent = '処理中...';

  try {
    await adminMarkRequestDoneFunc({ adminPassword: currentAdminPassword, requestId });
    const target = allRequests.find(r => r.id === requestId);
    if (target) target.approved = true;
    renderRequestsList();
  } catch (err) {
    console.error('adminMarkRequestDone error:', err);
    e.target.disabled = false;
    e.target.textContent = '歌い終わったら済みにする';
  }
});

/* ==========================================================
   タブ切替
   ========================================================== */

// 各タブの冒頭に表示する「このタブでできること」
const TAB_DESCRIPTIONS = {
  goods: '',
  requests: 'ユーザーからの曲リクエストを確認し、歌い終わったら「済み」にします。',
  users: '',
  gift: '',
  stamps: '',
  card: '',
  help: ''
};

function switchTab(target, fromEngine = false) {
  adminTabDesc.textContent = TAB_DESCRIPTIONS[target] || '';
  adminTabDesc.style.display = TAB_DESCRIPTIONS[target] ? 'block' : 'none';
  Object.keys(tabBtns).forEach(k => tabBtns[k].classList.toggle('admin-tab-btn-active', k === target));
  const goodsEdit = target === 'goods' && goodsView === 'edit';
  document.getElementById('goods-seg').style.display = target === 'goods' ? 'grid' : 'none';
  document.getElementById('goods-seg-apps').classList.toggle('admin-tab-btn-active', goodsView === 'apps');
  document.getElementById('goods-seg-edit').classList.toggle('admin-tab-btn-active', goodsView === 'edit');
  adminPanelHelp.style.display = target === 'help' ? 'block' : 'none';
  adminPanelGoods.style.display = target === 'goods' && goodsView === 'apps' ? 'block' : 'none';
  adminPanelRequests.style.display = target === 'requests' ? 'block' : 'none';
  adminPanelIcons.style.display = ENGINE_TABS.includes(target) || goodsEdit ? 'block' : 'none';
  if (target === 'goods' && goodsView === 'apps' && eventsStale) reloadEvents();
  if ((ENGINE_TABS.includes(target) || goodsEdit) && !fromEngine) iconsTab.show(target);
}

// 交換会の設定を変えたあと、申し込み画面の交換会リストを読み直す
async function reloadEvents() {
  eventsStale = false;
  try {
    const result = await adminGetSubmissionsFunc({ adminPassword: currentAdminPassword });
    if (result.data.success) {
      const keep = adminEventSelect.value;
      allEvents = result.data.events; allSubmissions = result.data.submissions;
      renderEventSelect();
      if (allEvents.some(e => e.id === keep)) adminEventSelect.value = keep;
      renderForSelectedEvent();
    }
  } catch (err) { console.error('reload events error:', err); }
}

document.getElementById('goods-seg-apps').addEventListener('click', () => { goodsView = 'apps'; switchTab('goods'); });
document.getElementById('goods-seg-edit').addEventListener('click', () => { goodsView = 'edit'; switchTab('goods'); });

ENGINE_TABS.forEach(k => tabBtns[k].addEventListener('click', () => switchTab(k)));
tabBtns.goods.addEventListener('click', () => switchTab('goods'));

tabBtns.help.addEventListener('click', () => switchTab('help'));


tabBtns.requests.addEventListener('click', async () => {
  switchTab('requests');
  if (!requestsLoaded) {
    adminRequestsList.innerHTML = `<div class="note-text" style="text-align:center; padding:16px;">読み込み中...</div>`;
    try {
      const result = await adminGetRequestsFunc({ adminPassword: currentAdminPassword });
      if (result.data.success) {
        allRequests = result.data.requests;
        requestsLoaded = true;
      }
    } catch (err) {
      console.error('adminGetRequests error:', err);
      adminRequestsList.innerHTML = `<div class="note-text" style="text-align:center; padding:16px;">読み込みに失敗しました</div>`;
      return;
    }
  }
  renderRequestsList();
});

/* ==========================================================
   ログイン・ログアウト・自動ログイン
   ========================================================== */

const ADMIN_SESSION_KEY = 'admin_password';

// ログイン状態の保存：「ログインしたままにする」にチェックがあると、この端末のブラウザに30日間保存する。
// 使うたびに30日が延びる。ログアウト、またはパスワードが変わったときは消える。
const ADMIN_KEEP_KEY = 'admin_keep_login';
const KEEP_DAYS = 30;
const KEEP_MS = KEEP_DAYS * 24 * 60 * 60 * 1000;

function readKeptPassword() {
  try {
    const raw = localStorage.getItem(ADMIN_KEEP_KEY);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    if (obj && typeof obj.pwd === 'string' && obj.pwd && Number(obj.exp) > Date.now()) return obj.pwd;
    localStorage.removeItem(ADMIN_KEEP_KEY);
  } catch (e) { /* 保存が使えない環境では毎回ログインになる */ }
  return null;
}
function keepPassword(pwd) {
  try { localStorage.setItem(ADMIN_KEEP_KEY, JSON.stringify({ pwd, exp: Date.now() + KEEP_MS })); } catch (e) {}
}
function forgetPassword() {
  try { localStorage.removeItem(ADMIN_KEEP_KEY); } catch (e) {}
  try { sessionStorage.removeItem(ADMIN_SESSION_KEY); } catch (e) {}
}
// 通信の一時的な失敗か（パスワードの誤りではないか）
function isTemporaryError(err) {
  const code = String((err && err.code) || '');
  return navigator.onLine === false || /unavailable|deadline-exceeded|cancelled/.test(code);
}

async function loginWithPassword(pwd, { isAuto = false } = {}) {
  if (!isAuto) {
    adminLoginBtn.disabled = true;
    adminLoginBtn.textContent = '確認中...';
    adminLoginMsg.textContent = '';
  }

  try {
    const result = await adminGetSubmissionsFunc({ adminPassword: pwd });
    if (result.data.success) {
      allEvents = result.data.events;
      allSubmissions = result.data.submissions;
      currentAdminPassword = pwd;
      try { sessionStorage.setItem(ADMIN_SESSION_KEY, pwd); } catch (e) {}
      const keepBox = document.getElementById('admin-keep-login');
      if (isAuto ? !!readKeptPassword() : (keepBox ? keepBox.checked : false)) keepPassword(pwd);
      else if (!isAuto) { try { localStorage.removeItem(ADMIN_KEEP_KEY); } catch (e) {} }

      document.body.classList.add('admin-in');
      adminLoginSection.style.display = 'none';
      adminDashboard.style.display = 'block';

      renderEventSelect();
      renderForSelectedEvent();
      switchTab('goods');
    }
    return true;
  } catch (err) {
    console.error('admin login error:', err);
    if (isAuto) {
      if (isTemporaryError(err)) {
        // 通信の不調。保存したログイン情報は消さず、再読み込みで続きから入れるようにする
        adminLoginMsg.textContent = '通信に失敗しました。電波を確認して、ページを再読み込みしてください';
      } else {
        forgetPassword();
      }
    } else {
      adminLoginMsg.textContent = 'パスワードが正しくないか、通信に失敗しました';
    }
    return false;
  } finally {
    if (!isAuto) {
      adminLoginBtn.disabled = false;
      adminLoginBtn.textContent = 'ログイン';
    }
  }
}

adminLoginBtn.addEventListener('click', async () => {
  const pwd = adminPasswordInput.value;
  if (!pwd) {
    adminLoginMsg.textContent = 'パスワードを入力してください';
    return;
  }
  await loginWithPassword(pwd);
});

adminPasswordInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') adminLoginBtn.click();
});

adminLogoutBtn.addEventListener('click', () => {
  forgetPassword();
  location.reload();
});

(async function tryAutoLogin() {
  let saved = readKeptPassword();
  if (!saved) { try { saved = sessionStorage.getItem(ADMIN_SESSION_KEY); } catch (e) {} }
  if (saved) {
    await loginWithPassword(saved, { isAuto: true });
  }
})();
