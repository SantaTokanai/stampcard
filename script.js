import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-app.js";
import { getFirestore, doc, getDoc, collection, getDocs } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-functions.js";

// Firebase 設定
const firebaseConfig = {
  apiKey: "AIzaSyBI_XbbC78cXCBmm6ue-h0HJ15dNsDAnzo",
  authDomain: "stampcard-project.firebaseapp.com",
  projectId: "stampcard-project",
  storageBucket: "stampcard-project.firebasestorage.app",
  messagingSenderId: "808808121881",
  appId: "1:808808121881:web:57f6d536d40fc2d30fcc88"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

// --- 画像の表示元（Firebase Storage） ---
// データベースには従来どおり "images/akkii/souki_01.png" のような相対パスが入っている。
// 表示するときだけ Storage のURLに変換する。画像はすべて Firebase Storage に置く（GitHubには置かない）。
function resolveImg(path) {
  if (!path) return path;
  if (/^(https?:|data:)/i.test(path)) return path;
  const clean = String(path).replace(/^\.?\//, '');
  return `https://firebasestorage.googleapis.com/v0/b/${firebaseConfig.storageBucket}/o/${encodeURIComponent(clean)}?alt=media`;
}

function setImgSrcWithFallback(imgEl, path) {
  imgEl.src = resolveImg(path);
}

// 年ごとの台紙が登録されていないときの標準の台紙（Storage上）
const DEFAULT_CARD_BG = 'images/card_background.png';
const functions = getFunctions(app);

// Cloud Functions 呼び出し定義
const createUserFunc = httpsCallable(functions, 'createUser');
const getUserDataFunc = httpsCallable(functions, 'getUserData');
const stampKeywordFunc = httpsCallable(functions, 'stampKeyword');
const resetPasswordFunc = httpsCallable(functions, 'resetPassword');
const getSecretQuestionFunc = httpsCallable(functions, 'getSecretQuestion');
const sendSongRequestFunc = httpsCallable(functions, 'sendSongRequest');
const getCurrentRequestFunc = httpsCallable(functions, 'getCurrentRequest');
const getActiveExchangeEventFunc = httpsCallable(functions, 'getActiveExchangeEvent');
const getExchangeHistoryFunc = httpsCallable(functions, 'getExchangeHistory');
const submitExchangeFunc = httpsCallable(functions, 'submitExchange');
const getCardConfigFunc = httpsCallable(functions, 'getCardConfig');

// --- セッション管理 ---
class SessionManager {
  constructor() {
    this.storageKey = 'stampcard_session';
  }
  saveSession(nickname, passwordHash) {
    const sessionData = { nickname, passwordHash, timestamp: Date.now() };
    sessionStorage.setItem(this.storageKey, JSON.stringify(sessionData));
  }
  getSession() {
    const data = sessionStorage.getItem(this.storageKey);
    if (!data) return null;
    try {
      const session = JSON.parse(data);
      if (Date.now() - session.timestamp > 24 * 60 * 60 * 1000) {
        this.clearSession();
        return null;
      }
      return session;
    } catch(e) {
      this.clearSession();
      return null;
    }
  }
  clearSession() {
    sessionStorage.removeItem(this.storageKey);
  }
}
const sessionManager = new SessionManager();

// ローディング表示の管理
class LoadingManager {
  constructor() {
    this.overlay = null;
    this.createOverlay();
  }
  
  createOverlay() {
    // ローディングオーバーレイを作成
    this.overlay = document.createElement('div');
    this.overlay.id = 'loading-overlay';
    this.overlay.innerHTML = `
      <div class="loading-spinner">
        <div class="spinner"></div>
        <div class="loading-text">読み込み中...</div>
      </div>
    `;
    this.overlay.style.cssText = `
      position: fixed;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      background: rgba(255, 255, 255, 0.95);
      display: none;
      align-items: center;
      justify-content: center;
      z-index: 9999;
    `;
    
    // スピナーのスタイル
    const style = document.createElement('style');
    style.textContent = `
      .loading-spinner {
        text-align: center;
      }
      .spinner {
        width: 50px;
        height: 50px;
        margin: 0 auto 15px;
        border: 4px solid #f3f3f3;
        border-top: 4px solid #6b8cff;
        border-radius: 50%;
        animation: spin 1s linear infinite;
      }
      @keyframes spin {
        0% { transform: rotate(0deg); }
        100% { transform: rotate(360deg); }
      }
      .loading-text {
        font-size: 16px;
        color: #555;
        font-weight: 500;
      }
    `;
    document.head.appendChild(style);
    document.body.appendChild(this.overlay);
  }
  
  show(text = '読み込み中...') {
    const textEl = this.overlay.querySelector('.loading-text');
    if (textEl) textEl.textContent = text;
    this.overlay.style.display = 'flex';
  }
  
  hide() {
    this.overlay.style.display = 'none';
  }
}

const loadingManager = new LoadingManager();

// --- キャッシュとユーティリティ ---
let cachedKeywords = null;

// --- 年（シーズン）の切り替え ---
// 管理者ページで設定した「現在の年」に合うスタンプと台紙だけを表示する。
// 設定が取れない場合（未設定・通信失敗）は、従来どおりすべてのスタンプを表示する。
const cardBgEl = document.querySelector('#card-container .card-bg');
function revealCardBg() { if (cardBgEl) cardBgEl.style.opacity = ''; }
if (cardBgEl) {
  cardBgEl.style.opacity = '0';        // 年の台紙が決まるまで、一瞬だけ昔の台紙が見えるのを防ぐ
  setTimeout(revealCardBg, 2500);      // 何があっても2.5秒後には必ず表示する
}

let cardConfigPromise = null;
function loadCardConfig() {
  if (!cardConfigPromise) {
    cardConfigPromise = (async () => {
      let cfg = null;
      try {
        const res = await getCardConfigFunc();
        if (res.data && res.data.success && res.data.configured) cfg = res.data;
      } catch (err) {
        console.warn('card config unavailable; showing all stamps', err);
      }
      const bgPath = (cfg && cfg.backgrounds && cfg.backgrounds[String(cfg.season)]) || DEFAULT_CARD_BG;
      if (cardBgEl) {
        cardBgEl.addEventListener('load', revealCardBg, { once: true });
        cardBgEl.addEventListener('error', revealCardBg, { once: true });
        setImgSrcWithFallback(cardBgEl, bgPath);
      } else {
        revealCardBg();
      }
      return cfg;
    })();
  }
  return cardConfigPromise;
}

// スタンプ設定が何年用か（season が無い昔の設定は legacySeason 扱い）
function keywordSeason(norm, cfg) {
  const n = Number(norm.season);
  return (norm.season !== undefined && norm.season !== null && norm.season !== '' && Number.isInteger(n))
    ? n : cfg.legacySeason;
}

async function loadAllKeywords() {
  if (cachedKeywords) return cachedKeywords;
  try {
    const keywordsRef = collection(db, 'keywords');
    const snapshot = await getDocs(keywordsRef);
    cachedKeywords = {};
    snapshot.forEach(doc => { cachedKeywords[doc.id] = doc.data(); });
    return cachedKeywords;
  } catch(err) {
    console.error('Failed to load keywords:', err);
    return {};
  }
}

async function hashPassword(str){
  const encoder = new TextEncoder();
  const data = encoder.encode(str);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2,'0')).join('');
}

function cleanString(s){
  return (typeof s === "string") ? s.trim().replace(/^['"]+|['"]+$/g,'') : s;
}

function extractImgField(docData){
  if(!docData) return "";
  const keys = Object.keys(docData);
  for(const k of keys){
    const nk = k.trim().replace(/^['"]+|['"]+$/g,'').toLowerCase();
    if(nk === "img" && typeof docData[k]==="string") return cleanString(docData[k]);
  }
  for(const k of keys){
    const v = docData[k];
    if(typeof v==="string" && v.includes("images/")) return cleanString(v);
  }
  return "";
}

// --- DOM 要素 ---
const nicknameInput = document.getElementById('nickname');
const passInput = document.getElementById('password');
const loginBtn = document.getElementById('login');
const signupBtn = document.getElementById('signup');
const logoutBtn = document.getElementById('logout');
const errorMsg = document.getElementById('error-msg');
const passwordMsg = document.getElementById('password-msg');
const passwordNote = document.getElementById('password-note');
const keywordSec = document.getElementById('keyword-section');
const keywordInput = document.getElementById('keyword');
const stampBtn = document.getElementById('stampBtn');
const cardContainer = document.getElementById('card-container');
const pageTitle = document.getElementById('page-title');
const secretQuestion = document.getElementById('secret-question');
const secretAnswer = document.getElementById('secret-answer');
const recaptchaContainer = document.getElementById('recaptcha-container');
const forgotBtn = document.getElementById('forgot-password');
const resetSection = document.getElementById('reset-section');
const resetNickname = document.getElementById('reset-nickname');
const resetStep1Btn = document.getElementById('reset-step1-btn');
const resetQuestionDiv = document.getElementById('reset-question');
const resetAnswer = document.getElementById('reset-answer');
const resetNewPass = document.getElementById('reset-newpass');
const resetRecaptchaContainer = document.getElementById('reset-recaptcha-container');
const resetSetPassBtn = document.getElementById('reset-setpass-btn');
const resetCancelBtn = document.getElementById('reset-cancel');
const pointsDisplay = document.getElementById('points-display');
const membershipPointDisplay = document.getElementById('membership-point-display');
const stampPointDisplay = document.getElementById('stamp-point-display');
const colorsingPointDisplay = document.getElementById('colorsing-point-display');
const totalPointDisplay = document.getElementById('total-point-display');
const spentPointDisplay = document.getElementById('spent-point-display');
const galleryContainer = document.getElementById('gallery-container');
const galleryImages = document.getElementById('gallery-images');
const requestSection = document.getElementById('request-section');
const requestForm = document.getElementById('request-form');
const requestPending = document.getElementById('request-pending');
const songTitleInput = document.getElementById('song-title');
const artistNameInput = document.getElementById('artist-name');
const sendRequestBtn = document.getElementById('send-request-btn');
const requestMsg = document.getElementById('request-msg');
const pendingSongTitle = document.getElementById('pending-song-title');
const pendingArtistName = document.getElementById('pending-artist-name');
const tocNav = document.getElementById('toc-nav');
const exchangeSection = document.getElementById('exchange-section');
const exchangeEventTitle = document.getElementById('exchange-event-title');
const exchangeItemsContainer = document.getElementById('exchange-items');
const exchangeEstimateDisplay = document.getElementById('exchange-estimate');
const exchangeEmptyMsg = document.getElementById('exchange-empty-msg');
const exchangeConfirmBtn = document.getElementById('exchange-confirm-btn');
const exchangeLocked = document.getElementById('exchange-locked');
const exchangeMsg = document.getElementById('exchange-msg');
const imageLightbox = document.getElementById('image-lightbox');
const lightboxImg = document.getElementById('lightbox-img');
const confirmModal = document.getElementById('confirm-modal');
const confirmModalMessage = document.getElementById('confirm-modal-message');
const confirmModalOk = document.getElementById('confirm-modal-ok');
const confirmModalCancel = document.getElementById('confirm-modal-cancel');
const exchangeHistoryToggleBtn = document.getElementById('exchange-history-toggle-btn');
const exchangeHistoryList = document.getElementById('exchange-history-list');
let exchangeHistoryLoaded = false;

// --- UI 表示制御 ---
function showMessage(msg, type='error'){
  errorMsg.textContent = msg;
  errorMsg.className = type === 'error' ? 'error' : 'success';
}

function showRequestMessage(msg, type='error'){
  requestMsg.textContent = msg;
  requestMsg.style.color = type === 'error' ? '#d32f2f' : '#2e7d32';
}

function formatNumber(num){ return num.toLocaleString('ja-JP'); }

// --- メインロジック ---

// ポイント計算
function calculatePoints(userData){
  let soukiCount = 0;
  let matsuriCount = 0;
  let specialCount = 0;
  let hasPoke1 = false;
  let hasPoke3 = false;
  
  const ignoreKeys = ['password', 'secretQuestion', 'secretAnswerHash', 
                      'membershipPoint', 'stampPoint', 'colorsingPoint', 
                      'totalPoint', 'images', 'createdAt'];

  Object.keys(userData).forEach(key => {
    if(!ignoreKeys.includes(key) && userData[key] === true){
      const lowerKey = key.toLowerCase();
      
      if(lowerKey.startsWith('souki')) soukiCount++;
      else if(lowerKey.startsWith('matsuri')) matsuriCount++;
      else if(lowerKey.startsWith('special')) specialCount++;
      else if(lowerKey.startsWith('poke_1')) hasPoke1 = true;
      else if(lowerKey.startsWith('poke_3')) hasPoke3 = true;
    }
  });

  const stampPoint = soukiCount * 1000 + matsuriCount * 250 + specialCount * 500
                   + (hasPoke1 ? 500 : 0) + (hasPoke3 ? 1000 : 0);
  const membershipPoint = userData.membershipPoint || 0;
  const colorsingPoint = userData.colorsingPoint || 0;
  const spentPoint = userData.spentPoint || 0;
  const totalPoint = membershipPoint + stampPoint + colorsingPoint - spentPoint;

  return { membershipPoint, stampPoint, colorsingPoint, spentPoint, totalPoint };
}

// スタンプ描画 (userDataを引数で受け取るように改善)
async function loadStamps(userData) {
  clearStampsFromUI();
  const keywordCache = await loadAllKeywords();
  const cfg = await loadCardConfig();
  const ignoreKeys = ['password', 'secretQuestion', 'secretAnswerHash', 'membershipPoint', 'stampPoint', 'colorsingPoint', 'totalPoint', 'images', 'createdAt'];

  Object.keys(userData).forEach(keyword => {
    if(ignoreKeys.includes(keyword) || userData[keyword] !== true) return;
    
    const d = keywordCache[keyword];
    if(!d) return;

    const norm = {};
    for(const k of Object.keys(d)){ norm[k.replace(/^['"]+|['"]+$/g,'')] = d[k]; }

    // 現在の年と違う年のスタンプは、台紙には出さない（ポイントは別計算なので持ち越される）
    if (cfg && keywordSeason(norm, cfg) !== cfg.season) return;

    const src = extractImgField(norm);
    if(!src) return;

    const img = new Image();
    img.className = 'stamp';
    img.style.position = 'absolute';
    img.style.transform = 'translate(-50%, -50%)';
    // 台紙に対する割合（%）で指定する。台紙の画像が入れ替わっても、画面の大きさが変わってもずれない
    img.style.left = (Number(norm.x) * 100) + '%';
    img.style.top = (Number(norm.y) * 100) + '%';
    img.style.width = (Number(norm.widthPercent) * 100) + '%';
    img.onload = () => cardContainer.appendChild(img);
    setImgSrcWithFallback(img, src);
  });
}

function clearStampsFromUI(){
  document.querySelectorAll('#card-container .stamp').forEach(e=>e.remove());
}

// ユーザー情報表示
function displayUserInfo(nickname, userData){
  const pts = calculatePoints(userData);
  membershipPointDisplay.textContent = `メンバーシップpt: ${formatNumber(pts.membershipPoint)}`;
  stampPointDisplay.textContent = `スタンプpt: ${formatNumber(pts.stampPoint)}`;
  colorsingPointDisplay.textContent = `カラシン推しpt: ${formatNumber(pts.colorsingPoint)}`;
  spentPointDisplay.textContent = `消費したpt: ${formatNumber(pts.spentPoint)}`;
  totalPointDisplay.textContent = `総合計pt: ${formatNumber(pts.totalPoint)}`;
  pointsDisplay.style.display = 'block';
}

// ギャラリー表示
function loadUserGallery(userData){
  galleryImages.innerHTML = '';
  const images = userData.images || [];
  if(images.length === 0){
    galleryContainer.style.display = 'none';
    return;
  }
  images.forEach((url, i) => {
    const img = document.createElement('img');
    setImgSrcWithFallback(img, url);
    img.className = 'gallery-image';
    img.alt = `ギャラリー ${i+1}`;
    galleryImages.appendChild(img);
  });
  galleryContainer.style.display = 'block';
}

// グッズ交換：入力値をそのままHTMLに入れないよう無害化する
function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

// 配送用URLをボタンとして表示する（http/httpsで始まるものだけ有効にする安全対策つき）
function renderShippingLink(url) {
  if (!url || !/^https?:\/\//i.test(url)) return '';
  return `<div class="shipping-link"><a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">📦 配送用URLはこちら</a></div>`;
}

let currentAvailablePoint = 0;
let currentEventId = null;
let currentEventCanSubmit = false;

// 選んだ個数から見積もり消費ptを再計算して表示する
function updateExchangeEstimate() {
  const rows = exchangeItemsContainer.querySelectorAll('.exchange-item-row');
  let total = 0;
  rows.forEach(row => {
    const cost = Number(row.dataset.cost);
    const qty = Number(row.querySelector('.exchange-item-qty').value);
    total += cost * qty;
  });
  const over = total > currentAvailablePoint;
  exchangeEstimateDisplay.innerHTML =
    `見積もり消費pt: <strong>${formatNumber(total)}</strong> / 利用可能pt: <strong>${formatNumber(currentAvailablePoint)}</strong>`;
  exchangeEstimateDisplay.classList.toggle('over-budget', over);

  exchangeConfirmBtn.disabled = !currentEventCanSubmit || over || total === 0;
}

// グッズ一覧を画面に描画する
function renderExchangeItems(items) {
  exchangeItemsContainer.innerHTML = items.map(item => `
    <div class="exchange-item-row" data-cost="${item.cost}" data-name="${escapeHtml(item.name)}">
      <div class="exchange-item-media">
        ${item.img
          ? `<img class="exchange-item-image" src="${escapeHtml(resolveImg(item.img))}" data-orig="${escapeHtml(item.img)}" alt="${escapeHtml(item.name)}">`
          : `<div class="exchange-item-placeholder">🎁</div>`}
      </div>
      <div class="exchange-item-info">
        <div class="exchange-item-name">${escapeHtml(item.name)}</div>
        <div class="exchange-item-footer">
          <span class="exchange-item-cost">${formatNumber(item.cost)}pt</span>
          <select class="exchange-item-qty">
            ${Array.from({ length: 11 }, (_, n) => `<option value="${n}">${n}個</option>`).join('')}
          </select>
        </div>
      </div>
    </div>
  `).join('');

  exchangeItemsContainer.querySelectorAll('.exchange-item-qty').forEach(sel => {
    sel.addEventListener('change', updateExchangeEstimate);
  });

  updateExchangeEstimate();
}

// 確定済みの内容をロック表示する
function renderExchangeLocked(submission) {
  const itemsHtml = submission.items.map(i => `${escapeHtml(i.name)} × ${i.qty}個`).join('<br>');
  exchangeLocked.innerHTML = `
    <div class="pending-card">
      <div class="pending-title">✅ 申し込み確定済み</div>
      <div style="margin-bottom:8px;">${itemsHtml}</div>
      <div><strong>消費pt：</strong>${formatNumber(submission.totalSpent)}pt</div>
      ${renderShippingLink(submission.shippingUrl)}
    </div>
  `;
  exchangeLocked.style.display = 'block';
  exchangeItemsContainer.style.display = 'none';
  exchangeEstimateDisplay.style.display = 'none';
  exchangeConfirmBtn.style.display = 'none';
}

// 過去の交換履歴を画面に描画する
function renderExchangeHistoryList(history) {
  if (!history || history.length === 0) {
    exchangeHistoryList.innerHTML = `<div class="history-empty">まだ交換履歴はありません</div>`;
    return;
  }
  exchangeHistoryList.innerHTML = history.map(h => {
    const itemsText = h.items.map(i => `${escapeHtml(i.name)}×${i.qty}`).join('、');
    return `
      <div class="history-item">
        <div class="history-item-title">${escapeHtml(h.eventTitle)}</div>
        <div class="history-item-detail">${itemsText}</div>
        <div class="history-item-spent">消費 ${formatNumber(h.totalSpent)}pt</div>
        ${renderShippingLink(h.shippingUrl)}
      </div>
    `;
  }).join('');
}

// 現在受付中(または下見中)の交換会情報を取得して表示する
async function loadExchangeSection(userData) {
  if (!exchangeSection) return;
  const pts = calculatePoints(userData);
  currentAvailablePoint = pts.totalPoint;
  exchangeLocked.style.display = 'none';
  exchangeMsg.textContent = '';
  exchangeMsg.classList.remove('success');
  exchangeHistoryLoaded = false;
  exchangeHistoryList.style.display = 'none';
  exchangeHistoryToggleBtn.textContent = '📜 過去の履歴を見る';

  try {
    const result = await getActiveExchangeEventFunc();
    if (!(result.data.success && result.data.hasActiveEvent)) {
      currentEventId = null;
      exchangeEventTitle.textContent = '';
      exchangeItemsContainer.style.display = 'none';
      exchangeEstimateDisplay.style.display = 'none';
      exchangeConfirmBtn.style.display = 'none';
      exchangeEmptyMsg.textContent = '現在開催中の交換会はありません';
      exchangeEmptyMsg.style.display = 'block';
      return;
    }

    currentEventId = result.data.eventId;
    currentEventCanSubmit = result.data.canSubmit;
    exchangeEventTitle.textContent = result.data.title;
    exchangeEmptyMsg.style.display = 'none';

    // 既にこの交換会に申し込み済みか確認
    const session = sessionManager.getSession();
    const historyResult = await getExchangeHistoryFunc({
      nickname: session.nickname,
      passwordHash: session.passwordHash
    });

    const already = historyResult.data.success
      ? historyResult.data.history.find(h => h.eventId === currentEventId)
      : null;

    if (already) {
      renderExchangeLocked(already);
      return;
    }

    renderExchangeItems(result.data.items);
    exchangeItemsContainer.style.display = 'block';
    exchangeEstimateDisplay.style.display = 'block';
    exchangeConfirmBtn.style.display = 'block';
    exchangeConfirmBtn.textContent = currentEventCanSubmit ? 'このグッズで決定' : 'まだ受付期間ではありません';

  } catch (err) {
    console.error('loadExchangeSection error:', err);
    exchangeEmptyMsg.textContent = '交換会情報の取得に失敗しました';
    exchangeEmptyMsg.style.display = 'block';
  }
}

// リクエスト状態確認
async function checkCurrentRequest() {
  const session = sessionManager.getSession();
  if (!session) return;
  try {
    const result = await getCurrentRequestFunc({ nickname: session.nickname, passwordHash: session.passwordHash });
    if (result.data.success && result.data.hasRequest) {
      pendingSongTitle.textContent = result.data.songTitle;
      pendingArtistName.textContent = result.data.artistName;
      requestForm.style.display = 'none';
      requestPending.style.display = 'block';
    } else {
      requestForm.style.display = 'block';
      requestPending.style.display = 'none';
    }
  } catch (err) { console.error(err); }
}

// ログイン後のUI一括更新 (並列実行で高速化)
async function updateUIAfterLogin(nickname, userData) {
  pageTitle.textContent = `${nickname}さんのマイページ`;
  
  // 入力フォームを隠す
  [nicknameInput, passInput, loginBtn, signupBtn, passwordMsg, passwordNote, resetSection].forEach(el => el.style.display = 'none');
  logoutBtn.style.display = 'inline-block';
  keywordSec.style.display = 'block';
  requestSection.style.display = 'block';
  tocNav.style.display = 'flex';
  exchangeSection.style.display = 'block';

  // 情報表示
  displayUserInfo(nickname, userData);
  loadUserGallery(userData);

  // 時間がかかる処理を並列で実行
  await Promise.all([
    loadStamps(userData),
    checkCurrentRequest(),
    loadExchangeSection(userData)
  ]);
}

// --- イベントリスナー ---

// ログイン処理（ローディング表示付き）
loginBtn.addEventListener('click', async () => {
  const nick = nicknameInput.value.trim();
  const pass = passInput.value;
  if(!nick || !pass) { showMessage('入力が足りません'); return; }
  
  // ローディング表示開始
  loadingManager.show('ログイン中...');
  
  try {
    const hash = await hashPassword(pass);
    const result = await getUserDataFunc({ nickname: nick, passwordHash: hash });
    
    if(result.data.success){
      sessionManager.saveSession(nick, hash);
      
      // データ読み込み中
      loadingManager.show('データを読み込んでいます...');
      
      await updateUIAfterLogin(nick, result.data.data);
      showMessage('ログインしました', 'success');
    }
  } catch(err){
    if(err.code === 'functions/unauthenticated') showMessage('パスワードが違います');
    else showMessage('ログインエラー: ' + err.message);
  } finally {
    // ローディング非表示
    loadingManager.hide();
  }
});

// スタンプ送信（楽観的UI更新版）
stampBtn.addEventListener('click', async () => {
  const session = sessionManager.getSession();
  const kw = keywordInput.value.trim();
  if(!session || !kw) return;

  // ボタンを無効化（連打防止）
  stampBtn.disabled = true;
  const originalText = stampBtn.textContent;
  stampBtn.textContent = '処理中...';

  try {
    // 1. まずキーワードの存在確認（キャッシュから高速取得）
    const keywordCache = await loadAllKeywords();
    const keywordData = keywordCache[kw];
    
    if (!keywordData) {
      showMessage('その合言葉は存在しません');
      return;
    }

    // 2. 楽観的UI更新（先に表示してしまう）
    const actualFieldName = keywordData.actualFieldName || kw;
    
    // 現在のデータを取得
    const currentDataResult = await getUserDataFunc({ 
      nickname: session.nickname, 
      passwordHash: session.passwordHash 
    });
    
    if (currentDataResult.data.success) {
      const userData = currentDataResult.data.data;
      
      // すでにスタンプが押されているか確認
      if (userData[actualFieldName] === true) {
        showMessage('このスタンプは既に押されています');
        return;
      }
      
      // 楽観的更新: データを先に更新
      userData[actualFieldName] = true;
      
      // UIを即座に更新
      displayUserInfo(session.nickname, userData);
      await loadStamps(userData);
      showMessage('スタンプを押しました！', 'success');
      keywordInput.value = '';
    }

    // 3. バックグラウンドで実際の保存処理（非同期）
    stampKeywordFunc({ 
      nickname: session.nickname, 
      passwordHash: session.passwordHash, 
      keyword: kw 
    }).then(result => {
      if (!result.data.success) {
        // 失敗した場合のみ再読み込み
        console.error('Stamp save failed, reloading...');
        getUserDataFunc({ 
          nickname: session.nickname, 
          passwordHash: session.passwordHash 
        }).then(updated => {
          if (updated.data.success) {
            displayUserInfo(session.nickname, updated.data.data);
            loadStamps(updated.data.data);
          }
        });
      }
    }).catch(err => {
      // エラー時も再読み込み
      console.error('Stamp error:', err);
      showMessage('エラーが発生しました。再読み込みします...');
      getUserDataFunc({ 
        nickname: session.nickname, 
        passwordHash: session.passwordHash 
      }).then(updated => {
        if (updated.data.success) {
          displayUserInfo(session.nickname, updated.data.data);
          loadStamps(updated.data.data);
        }
      });
    });

  } catch(err) { 
    showMessage('エラー: ' + err.message); 
  } finally {
    // ボタンを再有効化
    stampBtn.disabled = false;
    stampBtn.textContent = originalText;
  }
});

// リクエスト送信（改善版 - ローディング表示付き）
sendRequestBtn.addEventListener('click', async () => {
  const session = sessionManager.getSession();
  const title = songTitleInput.value.trim();
  const artist = artistNameInput.value.trim();
  
  if(!title || !artist) { 
    showRequestMessage('入力してください'); 
    return; 
  }

  // ボタン無効化と処理中表示
  sendRequestBtn.disabled = true;
  const originalText = sendRequestBtn.textContent;
  sendRequestBtn.textContent = '送信中...';
  
  // ローディング表示開始
  loadingManager.show('リクエストを送信中...');

  try {
    const result = await sendSongRequestFunc({ 
      nickname: session.nickname, 
      passwordHash: session.passwordHash, 
      songTitle: title, 
      artistName: artist 
    });
    
    if(result.data.success) {
      showRequestMessage('送信完了！聴きにきてね(⁎ᵕᴗᵕ⁎)', 'success');
      
      // 入力欄をクリア
      songTitleInput.value = '';
      artistNameInput.value = '';
      
      // リクエスト状態を更新
      await checkCurrentRequest();
    }
  } catch(err) { 
    showRequestMessage('エラー: ' + err.message); 
  } finally { 
    // ローディング非表示
    loadingManager.hide();
    
    // ボタン再有効化
    sendRequestBtn.disabled = false;
    sendRequestBtn.textContent = originalText;
  }
});

// グッズ交換の決定
exchangeConfirmBtn.addEventListener('click', async () => {
  const session = sessionManager.getSession();
  if (!session || !currentEventId) return;

  const rows = exchangeItemsContainer.querySelectorAll('.exchange-item-row');
  const items = [];
  rows.forEach(row => {
    const qty = Number(row.querySelector('.exchange-item-qty').value);
    if (qty > 0) {
      items.push({ name: row.dataset.name, qty });
    }
  });

  if (items.length === 0) {
    exchangeMsg.textContent = '個数を選んでください';
    exchangeMsg.classList.remove('success');
    return;
  }

  const confirmed = await showConfirmModal('この内容で確定します。確定後は変更できません。よろしいですか？');
  if (!confirmed) return;

  exchangeConfirmBtn.disabled = true;
  exchangeConfirmBtn.textContent = '送信中...';

  try {
    const result = await submitExchangeFunc({
      nickname: session.nickname,
      passwordHash: session.passwordHash,
      eventId: currentEventId,
      items
    });

    if (result.data.success) {
      exchangeMsg.textContent = '確定しました！';
      exchangeMsg.classList.add('success');

      const updated = await getUserDataFunc({ nickname: session.nickname, passwordHash: session.passwordHash });
      if (updated.data.success) {
        displayUserInfo(session.nickname, updated.data.data);
        await loadExchangeSection(updated.data.data);
      }
    }
  } catch (err) {
    console.error('submitExchange error:', err);
    exchangeMsg.textContent = 'エラー: ' + err.message;
    exchangeMsg.classList.remove('success');
    exchangeConfirmBtn.disabled = false;
    exchangeConfirmBtn.textContent = 'このグッズで決定';
  }
});

// 独自の確認ダイアログを表示し、「確定する」が押されたらtrue、「キャンセル」ならfalseを返す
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

// グッズ画像タップで拡大表示
exchangeItemsContainer.addEventListener('click', (e) => {
  if (e.target.classList.contains('exchange-item-image')) {
    lightboxImg.src = e.target.src;
    lightboxImg.alt = e.target.alt;
    imageLightbox.style.display = 'flex';
  }
});

imageLightbox.addEventListener('click', () => {
  imageLightbox.style.display = 'none';
  lightboxImg.src = '';
});

// 過去の交換履歴を開閉する
exchangeHistoryToggleBtn.addEventListener('click', async () => {
  const isHidden = exchangeHistoryList.style.display === 'none';

  if (isHidden) {
    if (!exchangeHistoryLoaded) {
      exchangeHistoryToggleBtn.textContent = '読み込み中...';
      const session = sessionManager.getSession();
      try {
        const result = await getExchangeHistoryFunc({
          nickname: session.nickname,
          passwordHash: session.passwordHash
        });
        renderExchangeHistoryList(result.data.success ? result.data.history : []);
        exchangeHistoryLoaded = true;
      } catch (err) {
        console.error('history load error:', err);
        exchangeHistoryList.innerHTML = `<div class="history-empty">履歴の取得に失敗しました</div>`;
      }
    }
    exchangeHistoryList.style.display = 'block';
    exchangeHistoryToggleBtn.textContent = '📜 履歴を閉じる';
  } else {
    exchangeHistoryList.style.display = 'none';
    exchangeHistoryToggleBtn.textContent = '📜 過去の履歴を見る';
  }
});

// ログアウト
logoutBtn.addEventListener('click', () => {
  sessionManager.clearSession();
  location.reload(); // 状態をリセットするためリロードが最も確実
});

// 新規登録処理（改善版）
let signupState = 'start';

signupBtn.addEventListener('click', async () => {
  const nick = nicknameInput.value.trim();
  const pass = passInput.value;
  
  if(signupState === 'start'){
    [secretQuestion, secretAnswer, recaptchaContainer].forEach(el => el.style.display = 'block');
    signupState = 'secret';
    showMessage('質問とreCAPTCHAを入力して再度「新規登録」ボタンを押してください', 'success');
    return;
  }
  
  const q = secretQuestion.value.trim();
  const a = secretAnswer.value.trim();
  const token = grecaptcha.getResponse();
  
  if(!q || !a || !token) { 
    showMessage('入力が足りません'); 
    return; 
  }

  // ボタン無効化と処理中表示
  signupBtn.disabled = true;
  const originalText = signupBtn.textContent;
  signupBtn.textContent = '処理中...';
  
  // ローディング表示開始
  loadingManager.show('登録中...');
  
  try {
    const pHash = await hashPassword(pass);
    const aHash = await hashPassword(a);
    
    // 新規登録実行
    const res = await createUserFunc({ 
      nickname: nick, 
      passwordHash: pHash, 
      secretQuestion: q, 
      secretAnswerHash: aHash, 
      recaptchaToken: token 
    });
    
    if(res.data.success) {
      // セッション保存
      sessionManager.saveSession(nick, pHash);
      
      // データ読み込み中表示
      loadingManager.show('データを読み込んでいます...');
      
      // ユーザーデータを取得
      const userDataResult = await getUserDataFunc({ 
        nickname: nick, 
        passwordHash: pHash 
      });
      
      if(userDataResult.data.success) {
        // UI更新
        await updateUIAfterLogin(nick, userDataResult.data.data);
        
        // 成功メッセージを表示
        showMessage('登録しました(*ᴗˬᴗ)⁾⁾ｱﾘｶﾞﾄ💕', 'success');
        
        // 登録フォームの状態をリセット
        signupState = 'start';
        secretQuestion.value = '';
        secretAnswer.value = '';
        [secretQuestion, secretAnswer, recaptchaContainer].forEach(el => el.style.display = 'none');
        grecaptcha.reset();
      } else {
        throw new Error('ユーザーデータの取得に失敗しました');
      }
    }
  } catch(err) { 
    showMessage(err.message); 
    grecaptcha.reset();
    signupBtn.disabled = false;
    signupBtn.textContent = originalText;
  } finally {
    // ローディング非表示
    loadingManager.hide();
    
    // ボタン再有効化（成功時は非表示になっているので問題なし）
    if(signupBtn.style.display !== 'none') {
      signupBtn.disabled = false;
      signupBtn.textContent = originalText;
    }
  }
});

// パスワードリセット (既存ロジック維持)
forgotBtn.addEventListener('click', () => {
  resetSection.style.display = resetSection.style.display === 'none' ? 'block' : 'none';
});
resetStep1Btn.addEventListener('click', async () => {
  const nick = resetNickname.value.trim();
  try {
    const res = await getSecretQuestionFunc({ nickname: nick });
    if(res.data.success){
      resetQuestionDiv.textContent = '質問: ' + res.data.secretQuestion;
      [resetQuestionDiv, resetAnswer, resetNewPass, resetRecaptchaContainer, resetSetPassBtn].forEach(el => el.style.display = 'block');
    }
  } catch(err) { showMessage('ユーザーが見つかりません'); }
});
resetSetPassBtn.addEventListener('click', async () => {
  const nick = resetNickname.value.trim();
  const ans = resetAnswer.value.trim();
  const newP = resetNewPass.value;
  const token = grecaptcha.getResponse(1);
  try {
    const res = await resetPasswordFunc({ nickname: nick, secretAnswer: ans, newPassword: newP, recaptchaToken: token });
    if(res.data.success) location.reload();
  } catch(err) { showMessage(err.message); grecaptcha.reset(1); }
});

// 初期化時のローディング表示
window.addEventListener('DOMContentLoaded', async () => {
  // セッションがある場合のみローディング表示
  const session = sessionManager.getSession();
  if (session) {
    loadingManager.show('前回のセッションを復元中...');
  }
  
  // キーワードと年の設定を読み込み始める（ログイン前から、その年の台紙を表示する）
  const kwPromise = loadAllKeywords();
  loadCardConfig();
  
  if (session) {
    try {
      const result = await getUserDataFunc({ nickname: session.nickname, passwordHash: session.passwordHash });
      if(result.data.success){
        loadingManager.show('データを読み込んでいます...');
        await kwPromise;
        await updateUIAfterLogin(session.nickname, result.data.data);
      } else {
        sessionManager.clearSession();
      }
    } catch (err) {
      sessionManager.clearSession();
    } finally {
      loadingManager.hide();
    }
  }
});