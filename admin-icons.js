// 管理者ページの「アイコン」タブ：画像のアップロード／スタンプ配置の設定／ユーザーへのアイコン付与
// admin.js から initIconsTab() を呼んで使います。

const BUCKET = 'stampcard-project.firebasestorage.app';
const MAX_BYTES = 5 * 1024 * 1024;
const CARD_BG = 'images/card_background.png'; // 台紙（年ごとの登録が無いときの標準。Storageにあります）

export function storageUrl(path) {
  return `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/${encodeURIComponent(path)}?alt=media`;
}

function resolveImg(path) {
  if (!path) return '';
  if (/^(https?:|data:)/i.test(path)) return path;
  return storageUrl(path.replace(/^\.?\//, ''));
}

function fmtSize(bytes) {
  if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + 'MB';
  return Math.max(1, Math.round(bytes / 1024)) + 'KB';
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('ファイルを読み込めませんでした'));
    reader.readAsDataURL(file);
  });
}

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

export function initIconsTab({ functions, httpsCallable, getPassword, escapeHtml: esc, showConfirmModal }) {
  const root = document.getElementById('admin-panel-icons');

  const call = async (name, data = {}) => {
    const res = await httpsCallable(functions, name)({ adminPassword: getPassword(), ...data });
    return res.data;
  };

  const state = {
    images: null,       // [{path,size,updated}]
    keywords: null,     // [{id,img,x,y,widthPercent,actualFieldName}]
    users: null,        // [{nickname,...}]
    sub: 'images',
    editing: null,      // { isNew, id }
    config: null,       // 年の設定 { configured, season, legacySeason, backgrounds }
    configError: '',
    extraYears: [],     // 画面上で「年を追加」した年
    seasonFilter: 'all'
  };

  root.innerHTML = `
    <nav class="ic-subnav">
      <button type="button" class="admin-tab-btn admin-tab-btn-active" data-sub="images">🖼 画像</button>
      <button type="button" class="admin-tab-btn" data-sub="stamps">📍 スタンプ配置</button>
      <button type="button" class="admin-tab-btn" data-sub="users">🎁 アイコンを贈る</button>
      <button type="button" class="admin-tab-btn" data-sub="season">📅 年の切り替え</button>
      <button type="button" class="admin-tab-btn" data-sub="check">👁 ユーザー確認・pt</button>
    </nav>

    <datalist id="ic-img-datalist"></datalist>
    <datalist id="ic-folder-list"></datalist>
    <datalist id="ic-user-datalist"></datalist>
    <datalist id="ic-year-datalist"></datalist>

    <!-- 画像 -->
    <section id="ic-sub-images">
      <div class="ic-desc">
        <strong>画像の倉庫です。</strong>画像はすべてここ（Firebase）に置きます。<br>
        アップしただけではサイトに表示されません。アップロードすると<strong>続けて使い道（スタンプ／台紙／ユーザーへのプレゼント）を選べます</strong>。
        「⚠ 未使用」の印は、どこにも登録されていない画像です。
      </div>
      <div class="admin-panel ic-box">
        <div class="ic-title">画像をアップロード</div>
        <label class="field-label">保存先フォルダ（ユーザーに贈る画像なら、そのユーザー用のフォルダ名。例: akkii ／ 空欄なら images 直下）</label>
        <input type="text" id="ic-up-folder" list="ic-folder-list" placeholder="フォルダ名（半角英数字・_・-）" autocomplete="off">
        <label class="field-label" style="margin-top:8px;">画像ファイル（複数選択OK／1枚5MBまで／png・jpg・gif・webp）</label>
        <input type="file" id="ic-up-files" accept="image/png,image/jpeg,image/gif,image/webp" multiple>
        <label class="admin-checkbox-label" style="margin-top:8px;">
          <input type="checkbox" id="ic-up-overwrite"> 同じ名前の画像があれば上書きする
        </label>
        <button type="button" id="ic-up-btn" class="btn-cta" style="margin-top:8px;">アップロード</button>
        <div id="ic-up-status" class="ic-status"></div>
        <div id="ic-up-after"></div>
      </div>

      <div class="admin-panel ic-box">
        <div class="ic-title">画像チェック</div>
        <div class="ic-hint">スタンプ・台紙・ユーザーのアイコン・グッズ交換が指している画像が、すべて Firebase にあるかを調べます。「？」になる画像が無いかの確認に使います。</div>
        <button type="button" id="ic-check-btn" class="admin-tab-btn">🔍 画像チェックを実行</button>
        <div id="ic-check-result"></div>
      </div>

      <div class="admin-panel ic-box">
        <div class="ic-title">登録済みの画像 <span id="ic-img-count" class="ic-muted"></span></div>
        <div id="ic-unused-banner"></div>
        <input type="text" id="ic-img-filter" placeholder="絞り込み（例: souki）" autocomplete="off">
        <div id="ic-img-grid"></div>
      </div>
    </section>

    <!-- 年の切り替え -->
    <section id="ic-sub-season" style="display:none;">
      <div class="ic-desc">
        <strong>スタンプカードの「年」を切り替えます。</strong>切り替えると、マイページには<strong>その年のスタンプと台紙だけ</strong>が出ます。<br>
        ポイントは押した記録から計算されるので、<strong>年が変わっても持ち越されます</strong>。前の年のスタンプ設定は消えず、年を戻せばすぐ元に戻ります。
      </div>
      <div id="ic-season-body"></div>
    </section>

    <!-- スタンプ配置 -->
    <section id="ic-sub-stamps" style="display:none;">
      <div class="ic-desc">
        <strong>台紙に押されるスタンプの設定です。</strong>「どの合言葉で、台紙のどこに、どの大きさで出すか」を決めます。
        一覧から「編集」で直す／「＋ 新しいスタンプ設定」で追加します。
      </div>
      <div id="ic-stamp-list-view">
        <div class="admin-panel ic-box">
          <button type="button" id="ic-stamp-new" class="btn-cta">＋ 新しいスタンプ設定を作る</button>
          <input type="text" id="ic-stamp-filter" placeholder="絞り込み（例: souki）" autocomplete="off" style="margin-top:8px;">
          <select id="ic-stamp-season" style="margin-top:8px;"></select>
        </div>
        <div id="ic-stamp-list"></div>
      </div>

      <div id="ic-stamp-edit-view" style="display:none;">
        <div class="admin-panel ic-box">
          <div class="ic-title" id="ic-ed-title"></div>

          <label class="field-label">① 合言葉（ユーザーが入力する言葉）</label>
          <input type="text" id="ic-ed-id" autocomplete="off" placeholder="例: souki_07 ／ 2027年なら souki_2027_01">

          <label class="field-label" style="margin-top:12px;">② 何年のスタンプか（台紙もこの年のものが表示されます）</label>
          <input type="number" id="ic-ed-season" list="ic-year-datalist" min="2000" max="2100" step="1" placeholder="例: 2027">
          <div class="ic-hint">2027年用のIDは、2026年と<strong>別の名前</strong>にしてください（年を入れるのがおすすめ）。同じ名前だと、2026年に押した人は「すでに押した」扱いになります。</div>

          <label class="field-label" style="margin-top:12px;">③ スタンプの画像（一覧からタップして選びます）</label>
          <div class="ic-img-chosen">
            <img id="ic-ed-thumb" class="ic-chosen-thumb" alt="" style="display:none;">
            <div class="ic-chosen-main">
              <input type="text" id="ic-ed-img" readonly placeholder="まだ選んでいません">
              <button type="button" id="ic-ed-pick-toggle" class="admin-tab-btn">🖼 画像を選ぶ</button>
            </div>
          </div>
          <div id="ic-ed-picker-wrap" hidden><div id="ic-ed-picker"></div></div>
          <div class="ic-inline-up">
            <div class="ic-hint"><strong>新しい画像はここでアップロードできます</strong>（選ぶと、アップロードしてこの欄に自動で入ります）</div>
            <input type="text" id="ic-ed-up-folder" list="ic-folder-list" autocomplete="off" placeholder="保存先フォルダ（例: akkii）">
            <input type="file" id="ic-ed-up-file" accept="image/png,image/jpeg,image/gif,image/webp" style="margin-top:6px;">
            <div id="ic-ed-up-status" class="ic-status"></div>
          </div>

          <label class="field-label" style="margin-top:14px;">④ 位置と大きさ</label>
          <div class="note-text" style="margin-top:2px;text-align:left;">台紙をタップ（またはドラッグ）すると、スタンプの中心がその位置に移ります</div>
          <div id="ic-ed-preview" class="ic-preview">
            <img class="ic-card-bg" src="${esc(resolveImg(CARD_BG))}" alt="台紙">
            <img id="ic-ed-stamp" class="ic-stamp" alt="" style="display:none;">
          </div>

          <label class="field-label">大きさ（台紙の横幅に対する％）： <strong id="ic-ed-w-label"></strong></label>
          <input type="range" id="ic-ed-w" min="2" max="80" step="0.5" value="15">

          <div class="ic-xy">
            <label class="field-label">横位置（%） <input type="number" id="ic-ed-x" min="0" max="100" step="0.1"></label>
            <label class="field-label">縦位置（%） <input type="number" id="ic-ed-y" min="0" max="100" step="0.1"></label>
          </div>

          <details class="ic-adv">
            <summary>上級設定（ふだんは触りません）</summary>
            <label class="field-label" style="margin-top:8px;">実際に保存する項目名（合言葉と違う名前で記録したい場合のみ）</label>
            <input type="text" id="ic-ed-actual" autocomplete="off" placeholder="空欄でOK">
          </details>

          <div class="ic-btn-row">
            <button type="button" id="ic-ed-save" class="btn-cta">⑤ 保存</button>
            <button type="button" id="ic-ed-delete" class="admin-tab-btn">この設定を削除</button>
            <button type="button" id="ic-ed-back" class="admin-tab-btn">戻る</button>
          </div>
          <div id="ic-ed-status" class="ic-status"></div>
        </div>
      </div>
    </section>

    <!-- ユーザー確認・pt -->
    <section id="ic-sub-check" style="display:none;">
      <div class="ic-desc">
        <strong>ユーザーのマイページが、どう表示されているかを確認します。</strong>スタンプ・台紙・アイコン・ポイントを再現し、
        画像が見つからない（「？」になる）ものがあれば警告します。<br>
        ここで<strong>「カラシン推しpt」の増減</strong>もできます（他のポイントは変わりません。履歴が残ります）。
      </div>
      <div class="admin-panel ic-box">
        <label class="field-label">ユーザーを選ぶ</label>
        <input type="text" id="ic-chk-input" list="ic-user-datalist" autocomplete="off" placeholder="ニックネームを入力 または 候補から選択">
        <button type="button" id="ic-chk-load" class="btn-cta" style="margin-top:8px;">確認する</button>
      </div>
      <div id="ic-chk-detail"></div>
    </section>

    <!-- アイコンを贈る -->
    <section id="ic-sub-users" style="display:none;">
      <div class="ic-desc">
        <strong>アイコンを、ユーザーに贈る（または外す）画面です。</strong><br>
        ① 画像をタップで選ぶ　→　② 相手をタップで選ぶ（何人でも）　→　③ ボタンを押す。
        1人だけに贈るときも、同じ操作です。
      </div>

      <div class="admin-panel ic-box">
        <div class="ic-title">① 画像を選ぶ</div>
        <div id="ic-gift-chosen"></div>
        <div id="ic-gift-picker-wrap">
          <div id="ic-gift-picker"></div>
        </div>
        <div class="ic-inline-up">
          <div class="ic-hint"><strong>新しい画像を使うとき</strong>：アップロードすると、そのまま選ばれた状態になります。</div>
          <input type="text" id="ic-gift-up-folder" list="ic-folder-list" autocomplete="off" placeholder="保存先フォルダ（例: akkii）">
          <input type="file" id="ic-gift-up-file" accept="image/png,image/jpeg,image/gif,image/webp" style="margin-top:6px;">
          <div id="ic-gift-up-status" class="ic-status"></div>
        </div>
      </div>

      <div class="admin-panel ic-box">
        <div class="ic-title">② 相手を選ぶ</div>
        <div class="ic-seg">
          <button type="button" id="ic-gift-mode-add" class="admin-tab-btn admin-tab-btn-active">🎁 贈る</button>
          <button type="button" id="ic-gift-mode-remove" class="admin-tab-btn">↩️ 外す</button>
        </div>
        <input type="search" id="ic-gift-q" placeholder="名前で絞り込み" autocomplete="off" style="margin-top:10px;">
        <div class="ic-btn-row" style="margin-top:8px;">
          <button type="button" id="ic-gift-all" class="admin-tab-btn">表示中の人を全員選ぶ</button>
          <button type="button" id="ic-gift-none" class="admin-tab-btn">選択をすべて解除</button>
        </div>
        <div id="ic-gift-users" class="ic-user-list"></div>
      </div>

      <div class="admin-panel ic-box ic-action-box">
        <div class="ic-title">③ 実行する</div>
        <div id="ic-gift-summary" class="ic-hint"></div>
        <button type="button" id="ic-gift-run" class="btn-cta" disabled>画像と相手を選んでください</button>
        <div id="ic-gift-status" class="ic-status"></div>
      </div>
    </section>
  `;

  const $ = (id) => root.querySelector('#' + id);

  // ---------- 共通 ----------
  function setStatus(el, message, kind = '') {
    el.textContent = message;
    el.style.color = kind === 'ok' ? '#2e7d32' : kind === 'error' ? '#d32f2f' : '';
  }

  async function withBusy(btn, busyLabel, fn) {
    const original = btn.textContent;
    btn.disabled = true;
    btn.textContent = busyLabel;
    try {
      return await fn();
    } finally {
      btn.disabled = false;
      btn.textContent = original;
    }
  }

  function errMsg(err) {
    return (err && err.message) ? err.message : '通信に失敗しました';
  }

  function showSub(name) {
    state.sub = name;
    root.querySelectorAll('.ic-subnav [data-sub]').forEach(b => {
      b.classList.toggle('admin-tab-btn-active', b.dataset.sub === name);
    });
    $('ic-sub-images').style.display = name === 'images' ? 'block' : 'none';
    $('ic-sub-stamps').style.display = name === 'stamps' ? 'block' : 'none';
    $('ic-sub-users').style.display = name === 'users' ? 'block' : 'none';
    $('ic-sub-season').style.display = name === 'season' ? 'block' : 'none';
    $('ic-sub-check').style.display = name === 'check' ? 'block' : 'none';
    if (name === 'check') loadUsers();
    if (name === 'stamps') loadKeywords();
    if (name === 'users') { renderGift(); loadUsers().then(renderGift); }
    if (name === 'season') loadSeason();
  }

  // ---------- 年の設定 ----------
  const DEFAULT_CFG = { configured: false, season: null, legacySeason: 2026, backgrounds: {} };
  const getCfg = () => state.config || DEFAULT_CFG;

  async function loadConfig(force = false) {
    if (state.config && !force) return;
    try {
      state.config = await call('getCardConfig');
      state.configError = '';
    } catch (err) {
      console.error('getCardConfig error:', err);
      state.config = null;
      state.configError = errMsg(err);
    }
  }

  const seasonOf = (k) => (Number.isInteger(k.season) ? k.season : getCfg().legacySeason);

  function knownYears() {
    const cfg = getCfg();
    const set = new Set();
    Object.keys(cfg.backgrounds || {}).forEach(y => set.add(Number(y)));
    if (Number.isInteger(cfg.season)) set.add(cfg.season);
    set.add(cfg.legacySeason);
    (state.keywords || []).forEach(k => set.add(seasonOf(k)));
    state.extraYears.forEach(y => set.add(y));
    const thisYear = new Date().getFullYear();
    set.add(thisYear); set.add(thisYear + 1);
    return [...set].filter(Number.isInteger).sort((a, b) => b - a);
  }

  async function loadSeason() {
    $('ic-season-body').innerHTML = `<div class="note-text" style="text-align:center;padding:16px;">読み込み中...</div>`;
    await Promise.all([loadImages(), loadConfig(true), state.keywords ? null : loadKeywordsSilently().catch(() => {})]);
    renderSeason();
  }

  function renderSeason(message = '', kind = '') {
    const cfg = getCfg();
    const years = knownYears();
    $('ic-year-datalist').innerHTML = years.map(y => `<option value="${y}"></option>`).join('');
    const countOf = (y) => (state.keywords || []).filter(k => seasonOf(k) === y).length;
    const current = Number.isInteger(cfg.season) ? cfg.season : null;

    const errorBox = state.configError
      ? `<div class="ic-warn">⚠️ 年の設定を読み込めませんでした（${esc(state.configError)}）。新しい関数の追加（手順書の「段階B」）が済んでいるか確認してください。</div>` : '';

    const firstTime = current === null && !state.configError
      ? `<div class="ic-warn">まだ年の設定がありません（今は、すべてのスタンプを表示しています）。<br>
         まず <strong>${cfg.legacySeason}年</strong> に切り替えて、設定を始めてください。これまでのスタンプには年が付いていないので、${cfg.legacySeason}年のものとして扱います。<strong>見た目は変わりません。</strong></div>` : '';

    const pendingBg = state.pendingBg
      ? `<div class="ic-warn">🖼 台紙にする画像：<strong>${esc(state.pendingBg)}</strong><br>何年の台紙にしますか？
           <div class="ic-btn-row">${years.map(y => `<button type="button" class="admin-tab-btn ic-bg-pick" data-year="${y}">${y}年</button>`).join('')}
           <button type="button" class="admin-tab-btn" id="ic-bg-pick-cancel">やめる</button></div></div>` : '';

    $('ic-season-body').innerHTML = `
      ${pendingBg}
      ${errorBox}
      <div class="admin-panel ic-box">
        <div class="ic-title">いま表示している年：
          <span class="ic-current-year">${current === null ? '未設定' : current + '年'}</span></div>
        ${firstTime}
        <label class="field-label">表示する年を切り替える</label>
        <div class="ic-btn-row" style="margin-top:0;">
          <input type="number" id="ic-season-current" list="ic-year-datalist" min="2000" max="2100" step="1"
                 value="${current === null ? cfg.legacySeason : current}" style="width:110px;">
          <button type="button" id="ic-season-switch" class="btn-cta">この年に切り替える</button>
        </div>
        <div id="ic-season-status" class="ic-status"></div>
      </div>

      <div class="admin-panel ic-box">
        <div class="ic-title">年ごとの台紙とスタンプ</div>
        <div class="ic-hint">新しい年の準備の流れ：<br>
          ①「🖼 画像」で台紙の画像をアップロード → ②下の年の欄で、その年の台紙として登録 →
          ③「📍 スタンプ配置」で、その年のスタンプを作る（年を指定／IDは別名） → ④準備ができたら上で切り替え</div>
        ${years.map(y => {
          const bg = (cfg.backgrounds || {})[String(y)] || '';
          return `
          <div class="ic-year-row" data-year="${y}">
            <div class="ic-year-head"><strong>${y}年</strong>
              ${y === current ? '<span class="ic-badge ic-badge-on">表示中</span>' : ''}
              <span class="ic-muted">スタンプ設定 ${countOf(y)}件</span></div>
            <div class="ic-year-bg">
              ${bg ? `<img class="ic-year-thumb" loading="lazy" src="${esc(resolveImg(bg))}" alt="">` : '<div class="ic-year-thumb ic-year-nothumb">台紙なし</div>'}
              <div class="ic-year-bg-form">
                <input type="text" class="ic-bg-input" list="ic-img-datalist" autocomplete="off" value="${esc(bg)}"
                       placeholder="${y === cfg.legacySeason ? '例: images/card_background.png' : '台紙の画像（例: images/cards/card_' + y + '.png）'}">
                <button type="button" class="admin-tab-btn ic-bg-save">台紙を保存</button>
                <div class="ic-hint">新しい台紙は、ここで選ぶと<strong>アップロードして、そのままこの年の台紙に登録</strong>します：</div>
                <input type="file" class="ic-bg-file" accept="image/png,image/jpeg,image/gif,image/webp">
              </div>
            </div>
          </div>`;
        }).join('')}
        <div class="ic-btn-row">
          <input type="number" id="ic-year-add-input" min="2000" max="2100" step="1" placeholder="年を追加（例: 2028）" style="width:170px;">
          <button type="button" id="ic-year-add" class="admin-tab-btn">年を追加</button>
        </div>
      </div>`;
    setStatus($('ic-season-status'), message, kind);
  }

  async function switchSeason() {
    const statusEl = $('ic-season-status');
    const year = Number($('ic-season-current').value);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      setStatus(statusEl, '年は2000〜2100の整数で入力してください', 'error');
      return;
    }
    const cfg = getCfg();
    const count = (state.keywords || []).filter(k => seasonOf(k) === year).length;
    const hasBg = !!(cfg.backgrounds || {})[String(year)];
    const lines = [
      `表示する年を ${year}年 に切り替えます。`,
      `・マイページには ${year}年のスタンプと台紙だけが表示されます`,
      `・ポイントはそのまま持ち越されます`,
      `・${year}年のスタンプ設定：${count}件 ／ 台紙：${hasBg ? '登録済み' : '未登録（今の台紙のまま）'}`
    ];
    if (count === 0) lines.push('⚠️ この年のスタンプ設定がまだありません。台紙は空になります。');
    if (!hasBg && year !== cfg.legacySeason) lines.push('⚠️ この年の台紙が未登録です。');
    lines.push('よろしいですか？');
    if (!(await showConfirmModal(lines.join('\n')))) return;

    await withBusy($('ic-season-switch'), '切り替え中...', async () => {
      try {
        await call('adminSetCardConfig', { season: year });
        await loadConfig(true);
        renderSeason(`✅ ${year}年に切り替えました。マイページを開き直すと反映されます`, 'ok');
      } catch (err) {
        console.error('adminSetCardConfig error:', err);
        setStatus(statusEl, '❌ ' + errMsg(err), 'error');
      }
    });
  }

  async function saveBackground(row, btn) {
    const year = Number(row.dataset.year);
    const path = row.querySelector('.ic-bg-input').value.trim();
    const statusEl = $('ic-season-status');
    await withBusy(btn, '保存中...', async () => {
      try {
        await call('adminSetCardConfig', { backgrounds: { [year]: path } });
        await loadConfig(true);
        renderSeason(path ? `✅ ${year}年の台紙を保存しました` : `✅ ${year}年の台紙の登録を解除しました`, 'ok');
      } catch (err) {
        console.error('adminSetCardConfig error:', err);
        setStatus(statusEl, '❌ ' + errMsg(err), 'error');
      }
    });
  }

  async function uploadBackground(row, file) {
    const year = Number(row.dataset.year);
    const statusEl = $('ic-season-status');
    setStatus(statusEl, `⏳ ${file.name} をアップロード中...`);
    try {
      const path = await uploadOne(file, 'cards', false);
      await call('adminSetCardConfig', { backgrounds: { [year]: path } });
      await Promise.all([loadConfig(true), loadImages(true)]);
      renderSeason(`✅ アップロードして、${year}年の台紙に登録しました（${path}）`, 'ok');
    } catch (err) {
      console.error('uploadBackground error:', err);
      setStatus(statusEl, '❌ ' + errMsg(err), 'error');
    }
  }

  async function pickBackground(year) {
    const path = state.pendingBg;
    if (!path) return;
    try {
      await call('adminSetCardConfig', { backgrounds: { [year]: path } });
      state.pendingBg = null;
      await Promise.all([loadConfig(true), loadImages(true)]);
      renderSeason(`✅ ${path} を ${year}年の台紙に登録しました`, 'ok');
    } catch (err) {
      console.error('adminSetCardConfig error:', err);
      setStatus($('ic-season-status'), '❌ ' + errMsg(err), 'error');
    }
  }

  // ---------- 画像 ----------
  async function loadImages(force = false) {
    // （画像一覧を読み込み直したら、ピッカーも更新する）
    const done = await loadImagesInner(force);
    refreshAllPickers();
    return done;
  }
  async function loadImagesInner(force = false) {
    if (state.images && !force) return;
    $('ic-img-grid').innerHTML = `<div class="note-text" style="text-align:center;padding:16px;">読み込み中...</div>`;
    try {
      const result = await call('adminListImages');
      state.images = result.images;
    } catch (err) {
      console.error('adminListImages error:', err);
      $('ic-img-grid').innerHTML = `<div class="note-text" style="text-align:center;padding:16px;">読み込みに失敗しました：${esc(errMsg(err))}</div>`;
      return;
    }
    renderImages();
    refreshDatalists();
  }

  function refreshDatalists() {
    const images = state.images || [];
    $('ic-img-datalist').innerHTML = images.map(i => `<option value="${esc(i.path)}"></option>`).join('');
    const folders = [...new Set(images.map(i => i.path.split('/').length > 2 ? i.path.split('/')[1] : null).filter(Boolean))].sort();
    $('ic-folder-list').innerHTML = folders.map(f => `<option value="${esc(f)}"></option>`).join('');
  }

  function renderImages() {
    const q = $('ic-img-filter').value.trim().toLowerCase();
    const all = state.images || [];
    const unused = all.filter(i => i.usedCount === 0);
    const onlyUnused = !!state.onlyUnused;
    $('ic-unused-banner').innerHTML = unused.length
      ? `<div class="ic-warn">⚠ どこにも登録されていない画像が <strong>${unused.length}枚</strong> あります（登録し忘れの可能性）。
           <label class="admin-checkbox-label"><input type="checkbox" id="ic-only-unused" ${onlyUnused ? 'checked' : ''}> 未使用だけ表示</label></div>` : '';
    const list = all.filter(i => (!q || i.path.toLowerCase().includes(q)) && (!onlyUnused || i.usedCount === 0));
    $('ic-img-count').textContent = `（${list.length} / ${all.length}枚）`;

    if (list.length === 0) {
      $('ic-img-grid').innerHTML = `<div class="note-text" style="text-align:center;padding:16px;">画像がありません</div>`;
      return;
    }

    const groups = {};
    list.forEach(i => {
      const parts = i.path.split('/');
      const folder = parts.length > 2 ? parts.slice(1, -1).join('/') : '（images 直下）';
      (groups[folder] = groups[folder] || []).push(i);
    });

    $('ic-img-grid').innerHTML = Object.keys(groups).sort().map(folder => `
      <div class="ic-folder">
        <div class="ic-folder-name">📁 ${esc(folder)} <span class="ic-muted">（${groups[folder].length}枚）</span></div>
        <div class="ic-tiles">
          ${groups[folder].map(i => `
            <div class="ic-tile">
              <img loading="lazy" src="${esc(storageUrl(i.path) + '&t=' + encodeURIComponent(i.updated || ''))}" alt="">
              <div class="ic-tile-name" title="${esc(i.path)}">${esc(i.path.split('/').pop())}</div>
              <div class="ic-muted">${fmtSize(i.size)}</div>
              ${i.usedCount === 0 ? '<div class="ic-badge ic-badge-warn">⚠ 未使用</div>'
                : (i.usedCount > 0 ? `<div class="ic-badge ic-badge-on" title="${esc((i.usedBy || []).join('、'))}">使用中 ${i.usedCount}</div>` : '')}
              <div class="ic-tile-btns">
                <button type="button" class="ic-use" data-act="stamp" data-path="${esc(i.path)}">📍</button>
                <button type="button" class="ic-use" data-act="bg" data-path="${esc(i.path)}">🖼</button>
                <button type="button" class="ic-use" data-act="gift" data-path="${esc(i.path)}">🎁</button>
              </div>
              <button type="button" class="ic-del-img" data-path="${esc(i.path)}">削除</button>
            </div>
          `).join('')}
        </div>
      </div>
    `).join('');
  }

  function sanitizeSegment(s) {
    return String(s || '').trim().replace(/[^A-Za-z0-9_-]/g, '_');
  }

  // 1枚アップロードして、保存されたパスを返す（失敗したら Error を投げる）
  async function uploadOne(file, folderRaw, overwrite) {
    const m = file.name.match(/^(.*)\.(png|jpe?g|gif|webp)$/i);
    if (!m) throw new Error('対応していない形式です（png・jpg・gif・webp）');
    if (file.size > MAX_BYTES) throw new Error('5MBを超えています');
    const base = sanitizeSegment(m[1]).replace(/^_+$/, '') || '';
    if (!base) throw new Error('ファイル名を半角英数字に変更してから選び直してください');
    const folder = sanitizeSegment(folderRaw);
    const path = `images/${folder ? folder + '/' : ''}${base}.${m[2].toLowerCase()}`;
    const dataUrl = await readAsDataUrl(file);
    const result = await call('adminUploadImage', { path, dataBase64: dataUrl.split(',')[1], overwrite: !!overwrite });
    return result.path || path;
  }

  async function uploadSelected() {
    const files = Array.from($('ic-up-files').files || []);
    const statusEl = $('ic-up-status');
    if (files.length === 0) {
      setStatus(statusEl, '画像ファイルを選んでください', 'error');
      return;
    }
    const folder = $('ic-up-folder').value;
    const overwrite = $('ic-up-overwrite').checked;
    const lines = [];
    const uploaded = [];

    for (const file of files) {
      setStatus(statusEl, lines.concat([`⏳ ${file.name} をアップロード中...`]).join('\n'));
      try {
        const path = await uploadOne(file, folder, overwrite);
        lines.push(`✅ ${path}`);
        uploaded.push(path);
      } catch (err) {
        console.error('adminUploadImage error:', err);
        lines.push(`❌ ${file.name}：${errMsg(err)}`);
      }
    }

    setStatus(statusEl, lines.join('\n'), uploaded.length === files.length ? 'ok' : 'error');
    if (uploaded.length > 0) {
      $('ic-up-files').value = '';
      await loadImages(true);
      renderAfterUpload(uploaded);
    }
  }

  // アップロード直後：そのまま使い道を選べるようにする（登録し忘れ防止）
  function renderAfterUpload(paths) {
    $('ic-up-after').innerHTML = `
      <div class="ic-after">
        <div class="ic-title">⚠ まだ登録していません。この画像を何に使いますか？</div>
        ${paths.map(p => `
          <div class="ic-after-row" data-path="${esc(p)}">
            <img src="${esc(resolveImg(p) + '&t=' + Date.now())}" alt="">
            <div class="ic-after-main">
              <div class="ic-tile-name" title="${esc(p)}">${esc(p)}</div>
              <div class="ic-btn-row" style="margin-top:4px;">
                <button type="button" class="admin-tab-btn ic-use" data-act="stamp" data-path="${esc(p)}">📍 スタンプにする</button>
                <button type="button" class="admin-tab-btn ic-use" data-act="bg" data-path="${esc(p)}">🖼 台紙にする</button>
                <button type="button" class="admin-tab-btn ic-use" data-act="gift" data-path="${esc(p)}">🎁 ユーザーに贈る</button>
              </div>
            </div>
          </div>`).join('')}
        <div class="ic-hint">使い道が決まっていなければ、そのままで大丈夫です（「⚠ 未使用」の印が付いたままになります）。</div>
      </div>`;
  }

  // 画像の使い道を選んだとき：次の画面へ、画像を持ち越して移る
  async function useImage(path, act) {
    if (act === 'stamp') {
      showSub('stamps');
      await loadKeywords();
      openEditor(null);
      inImg.value = path;
      updatePreview();
    } else if (act === 'bg') {
      state.pendingBg = path;
      showSub('season');
    } else if (act === 'gift') {
      state.gift.path = path;
      state.gift.pickerOpen = false;
      showSub('users');
    }
  }

  async function runImageCheck(btn) {
    const out = $('ic-check-result');
    await withBusy(btn, 'チェック中...', async () => {
      try {
        const r = await call('adminCheckImages');
        if (r.missing.length === 0) {
          out.innerHTML = `<div class="ic-ok">✅ すべて見つかりました（${r.checked}件の画像を確認）。「？」になる画像はありません。</div>`;
        } else {
          out.innerHTML = `<div class="ic-warn">⚠️ ${r.missing.length}件、Firebase に見つからない画像があります（確認した画像 ${r.checked}件）。<br>
            該当の画像をアップロードし直すか、設定側の画像を直してください。
            <ul>${r.missing.map(m => `<li><code>${esc(m.path)}</code><br><span class="ic-muted">使用箇所：${esc(m.usedBy.join('、'))}${m.usedCount > m.usedBy.length ? ` ほか${m.usedCount - m.usedBy.length}件` : ''}</span></li>`).join('')}</ul></div>`;
        }
      } catch (err) {
        console.error('adminCheckImages error:', err);
        out.innerHTML = `<div class="ic-warn">❌ チェックに失敗しました：${esc(errMsg(err))}<br>新しい関数の追加（手順書）が済んでいるか確認してください。</div>`;
      }
    });
  }

  async function deleteImage(path) {
    const ok = await showConfirmModal(`「${path}」を削除します。元に戻せません。よろしいですか？\n（ユーザーのアイコン置き場に入っている場合は、先に外してください）`);
    if (!ok) return;
    try {
      await call('adminDeleteImage', { path });
    } catch (err) {
      if (err.code === 'functions/failed-precondition') {
        const force = await showConfirmModal(`${errMsg(err)}\nそれでも削除しますか？（スタンプが表示されなくなります）`);
        if (!force) return;
        try {
          await call('adminDeleteImage', { path, force: true });
        } catch (err2) {
          setStatus($('ic-up-status'), '❌ 削除に失敗しました：' + errMsg(err2), 'error');
          return;
        }
      } else {
        setStatus($('ic-up-status'), '❌ 削除に失敗しました：' + errMsg(err), 'error');
        return;
      }
    }
    setStatus($('ic-up-status'), `✅ 削除しました：${path}`, 'ok');
    await loadImages(true);
  }

  // ---------- スタンプ配置 ----------
  async function loadKeywords(force = false) {
    await Promise.all([loadImages(), loadConfig()]);
    if (state.keywords && !force) {
      renderKeywords();
      return;
    }
    $('ic-stamp-list').innerHTML = `<div class="note-text" style="text-align:center;padding:16px;">読み込み中...</div>`;
    try {
      const result = await call('adminListKeywords');
      state.keywords = result.keywords;
    } catch (err) {
      console.error('adminListKeywords error:', err);
      $('ic-stamp-list').innerHTML = `<div class="note-text" style="text-align:center;padding:16px;">読み込みに失敗しました：${esc(errMsg(err))}</div>`;
      return;
    }
    renderKeywords();
  }

  function pct(v) {
    return v == null ? '—' : (Math.round(v * 1000) / 10) + '%';
  }

  function renderKeywords() {
    const q = $('ic-stamp-filter').value.trim().toLowerCase();
    const cfg = getCfg();
    const sel = $('ic-stamp-season');
    sel.innerHTML = `<option value="all">すべての年のスタンプ</option>` + knownYears().map(y =>
      `<option value="${y}"${String(y) === state.seasonFilter ? ' selected' : ''}>${y}年のスタンプ${cfg.season === y ? '（表示中）' : ''}</option>`).join('');
    if (![...sel.options].some(o => o.value === state.seasonFilter)) state.seasonFilter = 'all';
    sel.value = state.seasonFilter;
    const list = (state.keywords || []).filter(k =>
      (!q || k.id.toLowerCase().includes(q) || k.img.toLowerCase().includes(q)) &&
      (state.seasonFilter === 'all' || seasonOf(k) === Number(state.seasonFilter)));
    if (list.length === 0) {
      $('ic-stamp-list').innerHTML = `<div class="note-text" style="text-align:center;padding:16px;">該当する設定がありません</div>`;
      return;
    }
    $('ic-stamp-list').innerHTML = list.map(k => `
      <div class="ic-kw-row" data-id="${esc(k.id)}">
        <img loading="lazy" class="ic-kw-thumb" src="${esc(resolveImg(k.img))}" alt="">
        <div class="ic-kw-info">
          <div class="ic-kw-id">${esc(k.id)} <span class="ic-badge${cfg.season === seasonOf(k) ? ' ic-badge-on' : ''}">${seasonOf(k)}年</span></div>
          <div class="ic-muted">${esc(k.img || '画像未設定')}</div>
          <div class="ic-muted">横${pct(k.x)} ／ 縦${pct(k.y)} ／ 大きさ${pct(k.widthPercent)}</div>
        </div>
        <button type="button" class="admin-tab-btn ic-kw-edit">編集</button>
      </div>
    `).join('');
  }

  // 編集画面
  const preview = $('ic-ed-preview');
  const stampImg = $('ic-ed-stamp');
  const inId = $('ic-ed-id');
  const inImg = $('ic-ed-img');
  const inW = $('ic-ed-w');
  const inX = $('ic-ed-x');
  const inY = $('ic-ed-y');
  const inActual = $('ic-ed-actual');
  const inSeason = $('ic-ed-season');

  // 台紙の画像：その年の台紙が登録されていればそれ、なければ従来の台紙
  function updateEditorBackground() {
    const bgEl = preview.querySelector('.ic-card-bg');
    const bgPath = (getCfg().backgrounds || {})[String(Number(inSeason.value))] || CARD_BG;
    if (bgEl.dataset.path === bgPath) return;
    bgEl.dataset.path = bgPath;
    bgEl.src = resolveImg(bgPath);
  }

  function updatePreview() {
    updateEditorBackground();
    const x = clamp(Number(inX.value) || 0, 0, 100);
    const y = clamp(Number(inY.value) || 0, 0, 100);
    const w = Number(inW.value) || 15;
    $('ic-ed-w-label').textContent = w + '%';
    stampImg.style.left = x + '%';
    stampImg.style.top = y + '%';
    stampImg.style.width = w + '%';

    const path = inImg.value.trim();
    const thumb = $('ic-ed-thumb');
    if (path) { thumb.src = resolveImg(path); thumb.style.display = 'block'; } else { thumb.style.display = 'none'; }
    if (path) {
      const src = resolveImg(path);
      if (stampImg.dataset.src !== src) {
        stampImg.dataset.src = src;
        stampImg.src = src;
      }
      stampImg.style.display = 'block';
    } else {
      stampImg.style.display = 'none';
    }
  }

  function openEditor(kw) {
    const isNew = !kw;
    state.editing = { isNew, id: kw ? kw.id : '' };
    $('ic-ed-title').textContent = isNew ? '新しいスタンプ設定' : `スタンプ設定を編集：${kw.id}`;
    inId.value = kw ? kw.id : '';
    inId.disabled = !isNew;
    inImg.value = kw ? kw.img : '';
    inW.value = kw && kw.widthPercent ? Math.round(kw.widthPercent * 1000) / 10 : 15;
    inX.value = kw && kw.x != null ? Math.round(kw.x * 1000) / 10 : 50;
    inY.value = kw && kw.y != null ? Math.round(kw.y * 1000) / 10 : 50;
    inActual.value = kw ? kw.actualFieldName : '';
    const defaultSeason = state.seasonFilter !== 'all' ? Number(state.seasonFilter)
      : (Number.isInteger(getCfg().season) ? getCfg().season : new Date().getFullYear());
    inSeason.value = kw ? seasonOf(kw) : defaultSeason;
    $('ic-ed-delete').style.display = isNew ? 'none' : '';
    setStatus($('ic-ed-status'), '');
    stampImg.dataset.src = '';
    $('ic-stamp-list-view').style.display = 'none';
    $('ic-stamp-edit-view').style.display = 'block';
    updatePreview();
    // 新しいスタンプなら、画像の一覧を最初から開いておく
    const wrap = $('ic-ed-picker-wrap');
    wrap.hidden = !isNew;
    if (isNew) mountPicker('ed', $('ic-ed-picker'), (path) => { inImg.value = path; updatePreview(); wrap.hidden = true; }, '');
    window.scrollTo({ top: 0 });
  }

  function closeEditor() {
    state.editing = null;
    $('ic-stamp-edit-view').style.display = 'none';
    $('ic-stamp-list-view').style.display = 'block';
    renderKeywords();
  }

  // 台紙をタップ／ドラッグして位置を決める
  let dragging = false;
  function moveStampTo(e) {
    const rect = preview.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const x = clamp((e.clientX - rect.left) / rect.width, 0, 1) * 100;
    const y = clamp((e.clientY - rect.top) / rect.height, 0, 1) * 100;
    inX.value = Math.round(x * 10) / 10;
    inY.value = Math.round(y * 10) / 10;
    updatePreview();
  }
  preview.addEventListener('pointerdown', (e) => {
    dragging = true;
    try { preview.setPointerCapture(e.pointerId); } catch (_) { /* 無視 */ }
    moveStampTo(e);
  });
  preview.addEventListener('pointermove', (e) => { if (dragging) moveStampTo(e); });
  const stopDrag = () => { dragging = false; };
  preview.addEventListener('pointerup', stopDrag);
  preview.addEventListener('pointercancel', stopDrag);

  [inW, inX, inY, inImg, inSeason].forEach(el => el.addEventListener('input', updatePreview));

  async function saveKeyword() {
    const statusEl = $('ic-ed-status');
    const keywordId = inId.value.trim();
    const img = inImg.value.trim();
    if (!keywordId) { setStatus(statusEl, '合言葉（ID）を入力してください', 'error'); return; }
    if (!img) { setStatus(statusEl, '画像を選んでください', 'error'); return; }
    const season = Number(inSeason.value);
    if (!Number.isInteger(season) || season < 2000 || season > 2100) {
      setStatus(statusEl, '何年のスタンプかを、2000〜2100の整数で入力してください', 'error');
      return;
    }
    if (state.editing.isNew && season !== getCfg().legacySeason && !keywordId.includes(String(season))) {
      const go = await showConfirmModal(`合言葉（ID）に「${season}」が入っていません。\n昔のスタンプと同じIDだと、押したことがある人は「すでに押した」扱いになります。\nこのまま保存しますか？`);
      if (!go) return;
    }
    if (state.images && !state.images.some(i => i.path === img)) {
      const go = await showConfirmModal('この画像はまだアップロードされていません。このまま保存しますか？');
      if (!go) return;
    }
    if (state.editing.isNew && (state.keywords || []).some(k => k.id === keywordId)) {
      setStatus(statusEl, 'その合言葉は既に存在します。一覧から「編集」してください', 'error');
      return;
    }

    await withBusy($('ic-ed-save'), '保存中...', async () => {
      try {
        await call('adminSetKeyword', {
          keywordId,
          img,
          x: Number(inX.value) / 100,
          y: Number(inY.value) / 100,
          widthPercent: Number(inW.value) / 100,
          actualFieldName: inActual.value.trim(),
          season
        });
        await loadKeywordsSilently();
        setStatus(statusEl, '✅ 保存しました', 'ok');
        state.editing = { isNew: false, id: keywordId };
        inId.disabled = true;
        $('ic-ed-title').textContent = `スタンプ設定を編集：${keywordId}`;
        $('ic-ed-delete').style.display = '';
      } catch (err) {
        console.error('adminSetKeyword error:', err);
        setStatus(statusEl, '❌ ' + errMsg(err), 'error');
      }
    });
  }

  async function loadKeywordsSilently() {
    const result = await call('adminListKeywords');
    state.keywords = result.keywords;
  }

  async function deleteKeyword() {
    const id = state.editing && state.editing.id;
    if (!id) return;
    const ok = await showConfirmModal(`スタンプ設定「${id}」を削除します。\n（ユーザー側の「押した」記録は消えませんが、台紙に表示されなくなります）よろしいですか？`);
    if (!ok) return;
    try {
      await call('adminDeleteKeyword', { keywordId: id });
      await loadKeywordsSilently();
      closeEditor();
    } catch (err) {
      console.error('adminDeleteKeyword error:', err);
      setStatus($('ic-ed-status'), '❌ ' + errMsg(err), 'error');
    }
  }

  // ---------- 画像ピッカー（サムネイルをタップして選ぶ） ----------
  const pickers = {}; // id -> { onPick, selected, q, folder }
  const ALL_FOLDERS = '__all';
  const folderOf = (path) => { const parts = path.split('/'); return parts.length > 2 ? parts.slice(1, -1).join('/') : ''; };

  function mountPicker(id, host, onPick, selected) {
    pickers[id] = { onPick, selected: selected || '', q: '', folder: ALL_FOLDERS };
    host.innerHTML = `
      <div class="ic-picker" data-picker="${id}">
        <div class="ic-picker-bar">
          <input type="search" class="ic-picker-q" placeholder="名前で絞り込み（例: souki）" autocomplete="off">
          <select class="ic-picker-folder"></select>
        </div>
        <div class="ic-picker-count ic-hint"></div>
        <div class="ic-picker-grid"></div>
      </div>`;
    refreshPicker(id);
  }

  function refreshPicker(id) {
    const st = pickers[id];
    const host = root.querySelector(`.ic-picker[data-picker="${id}"]`);
    if (!st || !host) return;
    const all = state.images || [];
    const folders = [...new Set(all.map(i => folderOf(i.path)))].sort();
    host.querySelector('.ic-picker-folder').innerHTML =
      `<option value="${ALL_FOLDERS}">すべてのフォルダ</option>` +
      folders.map(f => `<option value="${esc(f)}">${esc(f || '（images 直下）')}</option>`).join('');
    host.querySelector('.ic-picker-folder').value = st.folder;
    renderPickerGrid(id);
  }

  function renderPickerGrid(id) {
    const st = pickers[id];
    const host = root.querySelector(`.ic-picker[data-picker="${id}"]`);
    if (!st || !host) return;
    const q = st.q.trim().toLowerCase();
    const list = (state.images || []).filter(i =>
      (st.folder === ALL_FOLDERS || folderOf(i.path) === st.folder) && (!q || i.path.toLowerCase().includes(q)));
    host.querySelector('.ic-picker-count').textContent = state.images ? `${list.length}枚（タップで選びます）` : '読み込み中...';
    host.querySelector('.ic-picker-grid').innerHTML = list.length === 0
      ? '<div class="note-text" style="grid-column:1/-1;text-align:center;padding:12px;">該当する画像がありません</div>'
      : list.map(i => `
        <button type="button" class="ic-pick-tile${i.path === st.selected ? ' is-selected' : ''}" data-path="${esc(i.path)}" title="${esc(i.path)}">
          <img loading="lazy" src="${esc(storageUrl(i.path) + '&t=' + encodeURIComponent(i.updated || ''))}" alt="">
          <span class="ic-pick-name">${esc(i.path.split('/').pop())}</span>
          ${i.path === st.selected ? '<span class="ic-pick-check">✓</span>' : ''}
        </button>`).join('');
  }
  const refreshAllPickers = () => Object.keys(pickers).forEach(refreshPicker);

  // ---------- ユーザー一覧 ----------
  async function loadUsers(force = false) {
    await loadImages();
    if (state.users && !force) return;
    state.usersError = '';
    try {
      const result = await call('adminListUsers');
      state.users = result.users || [];
    } catch (err) {
      console.error('adminListUsers error:', err);
      state.usersError = errMsg(err);
      try {   // 名前の候補だけでも出す（古い関数）
        const old = await httpsCallable(functions, 'adminGetUsersList')({ adminPassword: getPassword() });
        state.users = (old.data.users || []).map(u => ({ nickname: u.nickname, images: null }));
      } catch (e2) { console.error('adminGetUsersList error:', e2); }
    }
    $('ic-user-datalist').innerHTML = (state.users || [])
      .map(u => u.nickname).sort((a, b) => a.localeCompare(b, 'ja'))
      .map(n => `<option value="${esc(n)}"></option>`).join('');
  }

  // ---------- アイコンを贈る／外す ----------
  state.gift = { path: '', mode: 'add', selected: new Set(), q: '', pickerOpen: true };
  const giftHas = (u) => !!state.gift.path && Array.isArray(u.images) && u.images.includes(state.gift.path);

  // その人が、いまのモードで対象になれるか（贈る：まだ持っていない人／外す：持っている人）
  function giftEligible(u) {
    const g = state.gift;
    if (!g.path) return true;
    return g.mode === 'add' ? !giftHas(u) : giftHas(u);
  }

  function renderGift() {
    const g = state.gift;
    // ① 選んだ画像
    const showPicker = !g.path || g.pickerOpen;
    $('ic-gift-chosen').innerHTML = g.path ? `
      <div class="ic-img-chosen">
        <img class="ic-chosen-thumb" src="${esc(resolveImg(g.path))}" alt="">
        <div class="ic-chosen-main">
          <div class="ic-chosen-name">${esc(g.path.split('/').pop())}</div>
          <div class="ic-muted" style="word-break:break-all;">${esc(g.path)}</div>
          <button type="button" id="ic-gift-change" class="admin-tab-btn">${g.pickerOpen ? '一覧を閉じる' : '🖼 別の画像にする'}</button>
        </div>
      </div>` : '<div class="ic-hint">下の一覧から、画像をタップしてください。</div>';
    $('ic-gift-picker-wrap').style.display = showPicker ? 'block' : 'none';
    if (showPicker && !root.querySelector('.ic-picker[data-picker="gift"]')) {
      mountPicker('gift', $('ic-gift-picker'), (path) => { g.path = path; g.pickerOpen = false; renderGift(); }, g.path);
    } else if (pickers.gift) {
      pickers.gift.selected = g.path; renderPickerGrid('gift');
    }

    // ② 相手
    $('ic-gift-mode-add').classList.toggle('admin-tab-btn-active', g.mode === 'add');
    $('ic-gift-mode-remove').classList.toggle('admin-tab-btn-active', g.mode === 'remove');
    const usersEl = $('ic-gift-users');
    if (!state.users) {
      usersEl.innerHTML = state.usersError
        ? `<div class="ic-warn">ユーザー一覧を読み込めませんでした：${esc(state.usersError)}<br>手順書の「関数の更新」が済んでいるか確認してください。</div>`
        : '<div class="note-text" style="padding:12px;text-align:center;">読み込み中...</div>';
    } else {
      const q = g.q.trim().toLowerCase();
      const list = state.users.slice().sort((a, b) => a.nickname.localeCompare(b.nickname, 'ja'))
        .filter(u => !q || u.nickname.toLowerCase().includes(q));
      usersEl.innerHTML = list.length === 0 ? '<div class="note-text" style="padding:12px;text-align:center;">該当するユーザーがいません</div>'
        : list.map(u => {
          const ok = giftEligible(u);
          const has = giftHas(u);
          const checked = g.selected.has(u.nickname) && ok;
          return `<label class="ic-user-row${ok ? '' : ' is-off'}${checked ? ' is-on' : ''}">
              <input type="checkbox" class="ic-gift-chk" data-nick="${esc(u.nickname)}" ${checked ? 'checked' : ''} ${ok ? '' : 'disabled'}>
              <span class="ic-user-nm">${esc(u.nickname)}</span>
              ${g.path ? (has ? '<span class="ic-badge ic-badge-on">持っている</span>' : '<span class="ic-badge">持っていない</span>')
                       : (Array.isArray(u.images) ? `<span class="ic-muted">${u.images.length}枚</span>` : '')}
            </label>`;
        }).join('');
    }

    // ③ 実行
    const targets = giftTargets();
    const btn = $('ic-gift-run');
    const verb = g.mode === 'add' ? '贈る' : '外す';
    if (!g.path) { btn.disabled = true; btn.textContent = '先に①で画像を選んでください'; }
    else if (targets.length === 0) { btn.disabled = true; btn.textContent = '②で相手を選んでください'; }
    else { btn.disabled = false; btn.textContent = g.mode === 'add' ? `🎁 選んだ${targets.length}人に贈る` : `↩️ 選んだ${targets.length}人から外す`; }
    const skipped = state.users ? state.users.filter(u => g.selected.has(u.nickname) && !giftEligible(u)).length : 0;
    $('ic-gift-summary').textContent = g.path
      ? `画像：${g.path.split('/').pop()} ／ ${verb}相手：${targets.length}人${skipped ? `（${g.mode === 'add' ? 'すでに持っている' : '持っていない'}${skipped}人は対象外）` : ''}`
      : '';
  }

  function giftTargets() {
    const g = state.gift;
    return (state.users || []).filter(u => g.selected.has(u.nickname) && giftEligible(u)).map(u => u.nickname);
  }

  async function runGift(btn) {
    const g = state.gift;
    const targets = giftTargets();
    if (!g.path || targets.length === 0) return;
    const st = $('ic-gift-status');
    const verb = g.mode === 'add' ? '贈ります' : '外します';
    const names = targets.length <= 8 ? targets.join('、') : targets.slice(0, 8).join('、') + ` ほか${targets.length - 8}人`;
    const ok = await showConfirmModal(`「${g.path.split('/').pop()}」を ${targets.length}人に${verb}。\n\n${names}\n\nよろしいですか？`);
    if (!ok) return;
    await withBusy(btn, '実行中...', async () => {
      try {
        const r = await call('adminGrantImage', { path: g.path, action: g.mode, nicknames: targets });
        const cnt = { added: 0, removed: 0, already: 0, absent: 0, notfound: 0 };
        r.results.forEach(x => {
          cnt[x.status] = (cnt[x.status] || 0) + 1;
          const u = state.users.find(v => v.nickname === x.nickname);
          if (!u) return;
          if (!Array.isArray(u.images)) u.images = [];
          if (x.status === 'added') u.images.push(g.path);
          if (x.status === 'removed') u.images = u.images.filter(p => p !== g.path);
        });
        const done = g.mode === 'add' ? `✅ ${cnt.added}人に贈りました` : `✅ ${cnt.removed}人から外しました`;
        const notes = [];
        if (cnt.already) notes.push(`すでに持っていた：${cnt.already}人`);
        if (cnt.absent) notes.push(`持っていなかった：${cnt.absent}人`);
        if (cnt.notfound) notes.push(`見つからないユーザー：${cnt.notfound}人`);
        g.selected.clear();
        loadImages(true);
        renderGift();
        setStatus($('ic-gift-status'), done + (notes.length ? '\n' + notes.join('、') : ''), 'ok');
      } catch (err) {
        console.error('adminGrantImage error:', err);
        setStatus(st, '❌ ' + errMsg(err), 'error');
      }
    });
  }

  async function uploadForGift(file) {
    const st = $('ic-gift-up-status');
    setStatus(st, `⏳ ${file.name} をアップロード中...`);
    try {
      const path = await uploadOne(file, $('ic-gift-up-folder').value, false);
      await loadImages(true);
      state.gift.path = path; state.gift.pickerOpen = false;
      renderGift();
      setStatus(st, `✅ アップロードして、選びました（${path}）。②で相手を選んでください`, 'ok');
    } catch (err) {
      console.error('upload for gift error:', err);
      setStatus(st, '❌ ' + errMsg(err), 'error');
    }
  }

  // ---------- ユーザー確認・pt ----------
  let chk = null; // { nickname, data }

  function renderCheck(message = '', kind = '') {
    if (!chk) { $('ic-chk-detail').innerHTML = ''; return; }
    const { nickname, data } = chk;
    const cfg = getCfg();
    const configured = Number.isInteger(cfg.season);
    const kwById = Object.fromEntries((state.keywords || []).map(k => [k.id, k]));
    const bgPath = (configured && (cfg.backgrounds || {})[String(cfg.season)]) || CARD_BG;

    const shown = [], hiddenOtherYear = [], noConfig = [], missingImg = [];
    data.flags.forEach(f => {
      const kw = kwById[f];
      if (!kw) { noConfig.push(f); return; }
      if (configured && seasonOf(kw) !== cfg.season) { hiddenOtherYear.push(f); return; }
      const st = data.stampStatus[f];
      if (st && st.exists === false) { missingImg.push({ id: f, path: st.path }); return; }
      shown.push(kw);
    });
    const brokenIcons = data.icons.filter(i => !i.exists);
    const problems = missingImg.length + brokenIcons.length;
    const pt = data.points;
    const fmt = (n) => Number(n).toLocaleString('ja-JP');

    $('ic-chk-detail').innerHTML = `
      <div class="admin-panel ic-box">
        <div class="ic-title">${esc(nickname)} さんのマイページ
          <span class="ic-muted">（表示する年：${configured ? cfg.season + '年' : '未設定＝すべて表示'}）</span></div>
        ${problems ? `<div class="ic-warn">⚠️ 画像が見つからないものが${problems}件あります（マイページで「？」や空白になります）。下の赤字を確認してください。</div>`
                   : '<div class="ic-ok">✅ 表示できない画像はありません。</div>'}

        <div class="ic-preview ic-preview-ro">
          <img class="ic-card-bg" src="${esc(resolveImg(bgPath))}" alt="台紙">
          ${shown.map(kw => `<img class="ic-stamp" alt="" src="${esc(resolveImg(kw.img))}"
              style="left:${Number(kw.x) * 100}%;top:${Number(kw.y) * 100}%;width:${Number(kw.widthPercent) * 100}%">`).join('')}
        </div>
        <div class="ic-hint">台紙に出るスタンプ：${shown.length}個</div>
        ${hiddenOtherYear.length ? `<div class="ic-hint">他の年のため台紙に出ないスタンプ（ポイントには入っています）：${esc(hiddenOtherYear.join('、'))}</div>` : ''}
        ${noConfig.length ? `<div class="ic-hint">スタンプ設定が無い記録（台紙には出ません）：${esc(noConfig.join('、'))}</div>` : ''}
        ${missingImg.length ? `<div class="ic-bad">❌ スタンプの画像が見つかりません：${missingImg.map(m => `${esc(m.id)}（${esc(m.path || '')}）`).join('、')}</div>` : ''}
      </div>

      <div class="admin-panel ic-box">
        <div class="ic-title">ポイント</div>
        <div class="ic-pt-list">
          <div>メンバーシップpt：${fmt(pt.membershipPoint)}</div>
          <div>スタンプpt：${fmt(pt.stampPoint)}</div>
          <div><strong>カラシン推しpt：<span id="ic-pt-colorsing">${fmt(pt.colorsingPoint)}</span></strong></div>
          <div>消費したpt：${fmt(pt.spentPoint)}</div>
          <div>総合計pt：<strong id="ic-pt-total">${fmt(pt.totalPoint)}</strong></div>
        </div>
        <div class="ic-hint">カラシン推しptを増減します（他のポイントは変わりません）。</div>
        <div class="ic-btn-row" style="margin-top:6px;">
          <input type="number" id="ic-pt-amount" min="1" step="1" placeholder="数（例: 100）" style="width:130px;">
          <input type="text" id="ic-pt-reason" placeholder="理由メモ（任意）" autocomplete="off" style="flex:1;min-width:140px;">
        </div>
        <div class="ic-btn-row">
          <button type="button" class="btn-cta ic-pt-btn" data-mode="add">＋ 増やす</button>
          <button type="button" class="admin-tab-btn ic-pt-btn" data-mode="sub">− 減らす</button>
          <button type="button" class="admin-tab-btn ic-pt-btn" data-mode="set">この数にする</button>
        </div>
        <div id="ic-pt-status" class="ic-status"></div>
      </div>

      <div class="admin-panel ic-box">
        <div class="ic-title">アイコン置き場 <span class="ic-muted">（${data.icons.length}枚）</span></div>
        ${data.icons.length === 0 ? '<div class="note-text">アイコンはありません</div>'
          : `<div class="ic-tiles">${data.icons.map(i => `
              <div class="ic-tile ${i.exists ? '' : 'ic-tile-bad'}">
                <img src="${esc(resolveImg(i.path))}" alt="">
                <div class="ic-tile-name" title="${esc(i.path)}">${esc(i.path.split('/').pop())}</div>
                ${i.exists ? '' : '<div class="ic-bad">❌ 見つかりません</div>'}
              </div>`).join('')}</div>`}
        <div class="ic-hint">アイコンの追加・削除は「🎁 アイコンを贈る」で行います。</div>
      </div>`;
    setStatus($('ic-pt-status'), message, kind);
  }

  async function showCheck() {
    const nickname = $('ic-chk-input').value.trim();
    if (!nickname) return;
    await withBusy($('ic-chk-load'), '確認中...', async () => {
      try {
        await Promise.all([loadKeywords(), loadConfig()]);
        const data = await call('adminGetUserPreview', { nickname });
        chk = { nickname, data };
        renderCheck();
      } catch (err) {
        console.error('adminGetUserPreview error:', err);
        chk = null;
        $('ic-chk-detail').innerHTML = `<div class="note-text" style="text-align:center;padding:16px;color:#d32f2f;">${esc(errMsg(err))}</div>`;
      }
    });
  }

  async function adjustPoint(mode, btn) {
    if (!chk) return;
    const statusEl = $('ic-pt-status');
    const amount = Number($('ic-pt-amount').value);
    const reason = $('ic-pt-reason').value.trim();
    if ($('ic-pt-amount').value === '' || !Number.isInteger(amount) || amount < (mode === 'set' ? 0 : 1)) {
      setStatus(statusEl, mode === 'set' ? '0以上の整数を入力してください' : '1以上の整数を入力してください', 'error');
      return;
    }
    const before = chk.data.points.colorsingPoint;
    const after = mode === 'add' ? before + amount : mode === 'sub' ? before - amount : amount;
    if (after < 0) { setStatus(statusEl, `0未満になるため減らせません（現在 ${before}pt）`, 'error'); return; }
    const ok = await showConfirmModal(`${chk.nickname} さんのカラシン推しptを変更します。\n\n${before.toLocaleString('ja-JP')}pt → ${after.toLocaleString('ja-JP')}pt（${after - before >= 0 ? '+' : ''}${(after - before).toLocaleString('ja-JP')}）\n\nよろしいですか？`);
    if (!ok) return;
    await withBusy(btn, '変更中...', async () => {
      try {
        const payload = { nickname: chk.nickname, reason };
        if (mode === 'set') payload.setTo = amount; else payload.delta = mode === 'add' ? amount : -amount;
        const r = await call('adminAdjustColorsingPoint', payload);
        const p = chk.data.points;
        p.totalPoint += r.after - p.colorsingPoint;
        p.colorsingPoint = r.after;
        renderCheck(`✅ カラシン推しptを ${r.before.toLocaleString('ja-JP')} → ${r.after.toLocaleString('ja-JP')} に変更しました`, 'ok');
        if (state.users) { const u = state.users.find(x => x.nickname === chk.nickname); if (u) u.colorsingPoint = r.after; }
      } catch (err) {
        console.error('adminAdjustColorsingPoint error:', err);
        setStatus(statusEl, '❌ ' + errMsg(err), 'error');
      }
    });
  }

  // ---------- イベント ----------
  root.addEventListener('click', async (e) => {
    const t = e.target;

    const useBtn = t.closest('.ic-use');
    if (useBtn) { await useImage(useBtn.dataset.path, useBtn.dataset.act); return; }
    if (t.id === 'ic-check-btn') { await runImageCheck(t); return; }
    const pickTile = t.closest('.ic-pick-tile');
    if (pickTile) {
      const id = pickTile.closest('.ic-picker').dataset.picker;
      pickers[id].selected = pickTile.dataset.path;
      pickers[id].onPick(pickTile.dataset.path);
      return;
    }
    if (t.id === 'ic-gift-change') { state.gift.pickerOpen = !state.gift.pickerOpen; renderGift(); return; }
    if (t.id === 'ic-gift-mode-add' || t.id === 'ic-gift-mode-remove') {
      state.gift.mode = t.id === 'ic-gift-mode-add' ? 'add' : 'remove'; renderGift(); return;
    }
    if (t.id === 'ic-gift-all') {
      const q = state.gift.q.trim().toLowerCase();
      (state.users || []).filter(u => (!q || u.nickname.toLowerCase().includes(q)) && giftEligible(u)).forEach(u => state.gift.selected.add(u.nickname));
      renderGift(); return;
    }
    if (t.id === 'ic-gift-none') { state.gift.selected.clear(); renderGift(); return; }
    if (t.id === 'ic-gift-run') { await runGift(t); return; }
    if (t.id === 'ic-ed-pick-toggle') {
      const wrap = $('ic-ed-picker-wrap');
      wrap.hidden = !wrap.hidden;
      if (!wrap.hidden) mountPicker('ed', $('ic-ed-picker'), (path) => { inImg.value = path; updatePreview(); wrap.hidden = true; }, inImg.value.trim());
      return;
    }
    if (t.id === 'ic-bg-pick-cancel') { state.pendingBg = null; renderSeason(); return; }
    if (t.classList.contains('ic-bg-pick')) { await pickBackground(Number(t.dataset.year)); return; }
    if (t.id === 'ic-chk-load') { await showCheck(); return; }
    if (t.classList.contains('ic-pt-btn')) { await adjustPoint(t.dataset.mode, t); return; }

    const subBtn = t.closest('.ic-subnav [data-sub]');
    if (subBtn) { showSub(subBtn.dataset.sub); return; }

    if (t.id === 'ic-up-btn') {
      await withBusy(t, 'アップロード中...', uploadSelected);
      return;
    }
    if (t.classList.contains('ic-del-img')) { await deleteImage(t.dataset.path); return; }

    if (t.id === 'ic-stamp-new') { openEditor(null); return; }
    if (t.classList.contains('ic-kw-edit')) {
      const id = t.closest('.ic-kw-row').dataset.id;
      openEditor((state.keywords || []).find(k => k.id === id));
      return;
    }
    if (t.id === 'ic-ed-save') { await saveKeyword(); return; }
    if (t.id === 'ic-ed-delete') { await deleteKeyword(); return; }
    if (t.id === 'ic-ed-back') { closeEditor(); return; }

    if (t.id === 'ic-season-switch') { await switchSeason(); return; }
    if (t.classList.contains('ic-bg-save')) { await saveBackground(t.closest('.ic-year-row'), t); return; }
    if (t.id === 'ic-year-add') {
      const y = Number($('ic-year-add-input').value);
      if (Number.isInteger(y) && y >= 2000 && y <= 2100) { state.extraYears.push(y); renderSeason(`${y}年を追加しました`, 'ok'); }
      else setStatus($('ic-season-status'), '年は2000〜2100の整数で入力してください', 'error');
      return;
    }
  });

  root.addEventListener('change', async (e) => {
    const t = e.target;
    if (t.id === 'ic-only-unused') { state.onlyUnused = t.checked; renderImages(); return; }
    if (t.classList.contains('ic-bg-file') && t.files[0]) {
      const f = t.files[0]; t.value = '';
      await uploadBackground(t.closest('.ic-year-row'), f);
      return;
    }
    if (t.id === 'ic-gift-up-file' && t.files[0]) {
      const f = t.files[0]; t.value = '';
      await uploadForGift(f);
      return;
    }
    if (t.classList.contains('ic-gift-chk')) {
      if (t.checked) state.gift.selected.add(t.dataset.nick); else state.gift.selected.delete(t.dataset.nick);
      renderGift(); return;
    }
    if (t.classList.contains('ic-picker-folder')) {
      const id = t.closest('.ic-picker').dataset.picker; pickers[id].folder = t.value; renderPickerGrid(id); return;
    }
    if (t.id === 'ic-ed-up-file' && t.files[0]) {
      const f = t.files[0]; t.value = '';
      const st = $('ic-ed-up-status');
      setStatus(st, `⏳ ${f.name} をアップロード中...`);
      try {
        const path = await uploadOne(f, $('ic-ed-up-folder').value, false);
        inImg.value = path;
        updatePreview();
        setStatus(st, `✅ アップロードして、画像欄に入れました（${path}）。位置を決めて「保存」を押してください`, 'ok');
        loadImages(true);
      } catch (err) {
        console.error('upload in editor error:', err);
        setStatus(st, '❌ ' + errMsg(err), 'error');
      }
    }
  });
  $('ic-chk-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') showCheck(); });
  $('ic-img-filter').addEventListener('input', renderImages);
  $('ic-stamp-filter').addEventListener('input', renderKeywords);
  $('ic-stamp-season').addEventListener('change', (e) => { state.seasonFilter = e.target.value; renderKeywords(); });
  root.addEventListener('input', (e) => {
    const t = e.target;
    if (t.classList.contains('ic-picker-q')) { const id = t.closest('.ic-picker').dataset.picker; pickers[id].q = t.value; renderPickerGrid(id); }
    if (t.id === 'ic-gift-q') { state.gift.q = t.value; renderGift(); }
  });

  return {
    // 「アイコン」タブが開かれたときに admin.js から呼ばれる
    activate() {
      showSub(state.sub);
      loadImages();
    }
  };
}
