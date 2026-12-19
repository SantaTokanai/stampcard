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

const thumbPath = (p) => 'thumbs/' + p.replace(/\.[^./]+$/, '') + '.webp';
// 管理画面では軽い画像を表示し、無ければ元の画像に自動で切り替える
function tattr(path) {
  const orig = resolveImg(path);
  const clean = String(path || '').replace(/^\.?\//, '');
  const src = /^(https?:|data:)/i.test(clean) || !clean ? orig : storageUrl(thumbPath(clean));
  const e = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  return `src="${e(src)}" data-orig="${e(orig)}"`;
}

function setThumb(el, path) {
  const m = tattr(path).match(/src="([^"]*)" data-orig="([^"]*)"/);
  el.dataset.orig = m[2].replace(/&amp;/g, '&');
  el.src = m[1].replace(/&amp;/g, '&');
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

export function initIconsTab({ functions, httpsCallable, getPassword, escapeHtml: esc, showConfirmModal, onGroupChange, onEventsChanged }) {
  const root = document.getElementById('admin-panel-icons');

  const call = async (name, data = {}) => {
    const res = await httpsCallable(functions, name)({ adminPassword: getPassword(), ...data });
    return res.data;
  };

  const state = {
    images: null,       // [{path,size,updated}]
    keywords: null,     // [{id,img,x,y,widthPercent,actualFieldName}]
    users: null,        // [{nickname,...}]
    sub: 'users',
    lastSub: {},
    editing: null,      // { isNew, id }
    config: null,       // 年の設定 { configured, season, legacySeason, backgrounds }
    configError: '',
    extraYears: [],     // 画面上で「年を追加」した年
    seasonFilter: 'all'
  };

  root.innerHTML = `
    <nav class="ic-subnav" id="ic-subnav"></nav>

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
        <div class="ic-title">管理画面の表示を軽くする</div>
        <div class="ic-hint">管理画面では軽い画像（縮小版）を表示して速くします。ユーザーに見える画像は元のままです。表示が遅い・画像が出ないときに押してください（新しくアップした画像は自動で作られます）。</div>
        <button type="button" id="ic-thumbs-btn" class="admin-tab-btn">⚡ 軽い画像をまとめて作る</button>
        <div id="ic-thumbs-status" class="ic-status"></div>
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
          <div class="ic-title">📋 年をまるごとコピー</div>
          <div class="ic-hint">ある年のスタンプ設定（画像・位置・大きさ）を、別の年に丸ごと複製します。合言葉は「元の名前_年」（例：souki_01_2027）になり、<strong>押した記録は引き継がれません（リセット）</strong>。<strong>poke で始まるスタンプは複製せず、すべての年に表示</strong>されて記録も残ります。</div>
          <div class="ic-btn-row"><input type="number" id="ic-copy-from" value="2026" style="width:90px;"> <span>年 →</span> <input type="number" id="ic-copy-to" value="2027" style="width:90px;"> <span>年</span></div>
          <button type="button" id="ic-copy-btn" class="admin-tab-btn" style="margin-top:8px;">📋 コピーする</button>
          <div id="ic-copy-status" class="ic-status"></div>
        </div>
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
            <img class="ic-card-bg" ${tattr(CARD_BG)} alt="台紙">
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

    <!-- グッズ交換会の設定 -->
    <section id="ic-sub-goodsedit" style="display:none;">
      <div id="ic-ev-list-view">
        <div class="ic-desc"><strong>グッズ交換会の設定です。</strong>交換会ごとに、状態・グッズの一覧・各グッズの消費pt・画像を決めます。<br>
          ※同時に「受付中／下見のみ」にできる交換会は1つだけです。</div>
        <div class="admin-panel ic-box"><button type="button" id="ic-ev-new" class="btn-cta">＋ 新しい交換会を作る</button><div id="ic-ev-list-status" class="ic-status"></div></div>
        <div id="ic-ev-list"></div>
      </div>
      <div id="ic-ev-edit-view" style="display:none;">
        <div class="admin-panel ic-box">
          <div class="ic-title" id="ic-ev-title"></div>
          <div id="ic-ev-warn"></div>
          <div id="ic-ev-month-wrap">
            <label class="field-label">① 開催する年月（これが交換会のIDになります）</label>
            <input type="month" id="ic-ev-month">
          </div>
          <label class="field-label" style="margin-top:12px;">② 交換会の名前（ユーザーに表示されます）</label>
          <input type="text" id="ic-ev-name" autocomplete="off" placeholder="例: 2026年7月 グッズ交換会">
          <label class="field-label" style="margin-top:12px;">③ 状態</label>
          <select id="ic-ev-status"><option value="open">受付中（ユーザーが申し込める）</option><option value="preview">下見のみ（見せるだけ・申し込み不可）</option><option value="closed">終了（ユーザーには出ない）</option></select>
          <div class="ic-hint">準備中は「下見のみ」にして、準備ができたら「受付中」に変更します。</div>
        </div>
        <div class="admin-panel ic-box">
          <div class="ic-title">④ グッズ一覧と消費pt</div>
          <div id="ic-ev-items"></div>
          <button type="button" id="ic-ev-add" class="admin-tab-btn" style="margin-top:10px;">＋ グッズを追加</button>
        </div>
        <div class="admin-panel ic-box" id="ic-ev-picker-box" style="display:none;">
          <div class="ic-title" id="ic-ev-picking"></div>
          <div id="ic-ev-picker"></div>
          <div class="ic-inline-up"><div class="ic-hint"><strong>新しい画像</strong>：選ぶと、アップロードしてそのグッズに設定します</div>
            <input type="file" id="ic-ev-file" accept="image/png,image/jpeg,image/gif,image/webp"><div id="ic-ev-up-status" class="ic-status"></div></div>
          <button type="button" id="ic-ev-pick-close" class="admin-tab-btn" style="margin-top:8px;">閉じる</button>
        </div>
        <div class="admin-panel ic-box ic-action-box">
          <div class="ic-btn-row" style="margin-top:0;">
            <button type="button" id="ic-ev-save" class="btn-cta">⑤ 保存</button>
            <button type="button" id="ic-ev-delete" class="admin-tab-btn">削除</button>
            <button type="button" id="ic-ev-back" class="admin-tab-btn">戻る</button>
          </div>
          <div id="ic-ev-status-msg" class="ic-status"></div>
        </div>
      </div>
    </section>

    <!-- ユーザー -->
    <section id="ic-sub-users" style="display:none;">
      <div id="ic-usr-list-view">
        <div class="admin-panel ic-box">
          <div class="ic-title">ユーザーを選んでください</div>
          <input type="search" id="ic-usr-q" placeholder="名前で絞り込み" autocomplete="off">
          <div id="ic-usr-count" class="ic-hint"></div>
        </div>
        <div id="ic-usr-list" class="ic-user-list" style="max-height:none;"></div>
      </div>
      <div id="ic-usr-detail-view" style="display:none;">
        <button type="button" id="ic-usr-back" class="admin-tab-btn" style="margin-bottom:10px;">← ユーザー一覧に戻る</button>
        <div id="ic-chk-detail"></div>
      </div>
    </section>

    <!-- メンバーシップ -->
    <section id="ic-sub-member" style="display:none;">
      <div class="ic-desc"><strong>メンバーシップ契約の登録です。</strong>ptは「1か月あたりのpt × 登録した月の数」で自動計算されます。毎月、<strong>その月に契約してくれた人にチェック</strong>して保存してください。</div>
      <div class="admin-panel ic-box">
        <div class="ic-title">1か月あたりのpt</div>
        <div class="ic-btn-row"><input type="number" id="ic-m-rate" min="0" step="1" style="width:130px;"> <span>pt</span>
          <button type="button" id="ic-m-rate-save" class="admin-tab-btn">変更する</button></div>
        <div class="ic-hint">変更すると、月で登録済みの全員のptが計算し直されます。</div>
        <div id="ic-m-rate-status" class="ic-status"></div>
      </div>
      <div class="admin-panel ic-box">
        <div class="ic-title">① 対象の月</div>
        <input type="month" id="ic-m-month">
        <div class="ic-title" style="margin-top:12px;">② その月に契約した人</div>
        <input type="search" id="ic-m-q" placeholder="名前で絞り込み" autocomplete="off">
        <div id="ic-m-users" class="ic-user-list" style="margin-top:8px;"></div>
      </div>
      <div class="admin-panel ic-box ic-action-box">
        <div class="ic-title">③ 保存</div>
        <div id="ic-m-summary" class="ic-hint"></div>
        <button type="button" id="ic-m-save" class="btn-cta" disabled>変更はありません</button>
        <div id="ic-m-status" class="ic-status"></div>
      </div>
    </section>

    <!-- アイコン贈呈 -->
    <section id="ic-sub-gift" style="display:none;">
      <div class="ic-desc"><strong>アイコン画像を、1人のユーザーに贈ります。</strong><br>① 相手を選ぶ → ② 画像を選ぶ（ふだんは新しくアップロード） → ③ 贈る。アップロードと贈呈が、ボタン1回で済みます。</div>
      <div class="admin-panel ic-box">
        <div class="ic-title">① 贈る相手</div>
        <div id="ic-g-to-chosen"></div>
        <div id="ic-g-to-search">
          <input type="search" id="ic-g-q" placeholder="名前で絞り込み" autocomplete="off">
          <div id="ic-g-ulist" class="ic-user-list"></div>
        </div>
      </div>
      <div class="admin-panel ic-box">
        <div class="ic-title">② 贈る画像</div>
        <div class="ic-seg">
          <button type="button" id="ic-g-mode-new" class="admin-tab-btn admin-tab-btn-active">🆕 新規アップ</button>
          <button type="button" id="ic-g-mode-old" class="admin-tab-btn">🗂 保存済み</button>
        </div>
        <div id="ic-g-new" style="margin-top:10px;">
          <input type="file" id="ic-g-file" accept="image/png,image/jpeg,image/gif,image/webp">
          <div id="ic-g-prev"></div>
          <details class="ic-adv"><summary>保存先（ふだんは変えなくてOK）</summary>
            <input type="text" id="ic-g-folder" value="icons" autocomplete="off" placeholder="icons">
          </details>
        </div>
        <div id="ic-g-old" style="display:none;margin-top:10px;">
          <div id="ic-g-chosen"></div>
          <div id="ic-g-picker"></div>
        </div>
      </div>
      <div class="admin-panel ic-box ic-action-box">
        <div class="ic-title">③ 贈る</div>
        <div id="ic-g-summary" class="ic-hint"></div>
        <button type="button" id="ic-g-run" class="btn-cta" disabled>相手と画像を選んでください</button>
        <div id="ic-g-status" class="ic-status"></div>
      </div>
      <div class="admin-panel ic-box" id="ic-g-owned-box" style="display:none;"></div>
    </section>

    <!-- スタンプをまとめて押す -->
    <section id="ic-sub-bulk" style="display:none;">
      <div class="ic-desc"><strong>1つのスタンプを、選んだユーザー全員に一度に押します。</strong><br>① スタンプを選ぶ → ② 対象の人にチェック → ③ ボタン。間違えたら「取り消す」で戻せます。</div>
      <div class="admin-panel ic-box">
        <div class="ic-title">① スタンプを選ぶ</div>
        <div id="ic-b-chosen"></div>
        <input type="search" id="ic-b-kq" placeholder="絞り込み（例: souki）" autocomplete="off">
        <div id="ic-b-kgrid" class="ic-picker-grid" style="margin-top:8px;"></div>
      </div>
      <div class="admin-panel ic-box">
        <div class="ic-title">② 対象の人</div>
        <div class="ic-seg">
          <button type="button" id="ic-b-mode-add" class="admin-tab-btn admin-tab-btn-active">👆 押す</button>
          <button type="button" id="ic-b-mode-remove" class="admin-tab-btn">↩️ 取り消す</button>
        </div>
        <input type="search" id="ic-b-q" placeholder="名前で絞り込み" autocomplete="off" style="margin-top:10px;">
        <div class="ic-btn-row" style="margin-top:8px;">
          <button type="button" id="ic-b-all" class="admin-tab-btn">表示中の人を全員選ぶ</button>
          <button type="button" id="ic-b-none" class="admin-tab-btn">選択を解除</button>
        </div>
        <div id="ic-b-users" class="ic-user-list"></div>
      </div>
      <div class="admin-panel ic-box ic-action-box">
        <div class="ic-title">③ 実行する</div>
        <div id="ic-b-summary" class="ic-hint"></div>
        <button type="button" id="ic-b-run" class="btn-cta" disabled>スタンプと対象を選んでください</button>
        <div id="ic-b-status" class="ic-status"></div>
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

  const GROUPS = {
    goods: [['goodsedit', '⚙ 交換会の設定']],
    users: [['users', '👤 ユーザー一覧'], ['member', '⭐ メンバーシップ']],
    gift: [['gift', '🎁 アイコン贈呈']],
    stamps: [['stamps', '📍 設定・編集'], ['bulk', '👆 まとめて押す']],
    card: [['season', '📅 年と台紙'], ['images', '🖼 画像の倉庫']]
  };
  const GROUP_OF = { goodsedit: 'goods', users: 'users', member: 'users', gift: 'gift', stamps: 'stamps', bulk: 'stamps', season: 'card', images: 'card' };
  const ALL_SECS = ['goodsedit', 'users', 'member', 'gift', 'stamps', 'bulk', 'season', 'images'];

  function showSub(name) {
    const group = GROUP_OF[name];
    state.sub = name;
    state.lastSub[group] = name;
    const nav = $('ic-subnav');
    nav.style.display = GROUPS[group].length > 1 ? 'grid' : 'none';
    nav.innerHTML = GROUPS[group].map(([k, label]) =>
      `<button type="button" class="admin-tab-btn${k === name ? ' admin-tab-btn-active' : ''}" data-sub="${k}">${label}</button>`).join('');
    ALL_SECS.forEach(k => { $('ic-sub-' + k).style.display = k === name ? 'block' : 'none'; });
    if (onGroupChange) onGroupChange(group);
    if (name === 'goodsedit') { renderEvList(); loadEvents().then(() => renderEvList()); }
    if (name === 'member') { renderMember(); Promise.all([loadUsers(true), loadRate()]).then(() => { resetMemberChecks(); renderMember(); }); }
    if (name === 'users') { renderUserList(); loadUsers().then(renderUserList); }
    if (name === 'stamps') loadKeywords();
    if (name === 'bulk') { renderBulk(); Promise.all([loadUsers(), loadKeywords()]).then(renderBulk); }
    if (name === 'gift') { renderGiftAll(); loadUsers().then(renderGiftAll); }
    if (name === 'season') loadSeason();
    if (name === 'images') loadImages(true);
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
          ①下の年の欄で、その年の台紙の画像を登録（アップロード、または「🖼 画像の倉庫」から選択） →
          ②「📍 スタンプ」で、その年のスタンプを作る（年を指定／IDは別名） → ③準備ができたら上で切り替え</div>
        ${years.map(y => {
          const bg = (cfg.backgrounds || {})[String(y)] || '';
          return `
          <div class="ic-year-row" data-year="${y}">
            <div class="ic-year-head"><strong>${y}年</strong>
              ${y === current ? '<span class="ic-badge ic-badge-on">表示中</span>' : ''}
              <span class="ic-muted">スタンプ設定 ${countOf(y)}件</span></div>
            <div class="ic-year-bg">
              ${bg ? `<img class="ic-year-thumb" loading="lazy" ${tattr(bg)} alt="">` : '<div class="ic-year-thumb ic-year-nothumb">台紙なし</div>'}
              <div class="ic-year-bg-form">
                <input type="text" class="ic-bg-input" readonly autocomplete="off" value="${esc(bg)}"
                       placeholder="${y === cfg.legacySeason ? '例: images/card_background.png' : '台紙の画像（例: images/cards/card_' + y + '.png）'}">
                <button type="button" class="admin-tab-btn ic-bg-choose">🖼 登録済みの画像から選ぶ</button>
                <div class="ic-bg-pick-host"></div>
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
              <img loading="lazy" ${tattr(i.path)} alt="">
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
            <img ${tattr(p)} alt="">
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
      state.g.mode = 'old'; state.g.existing = path;
      if (pickers.gift) pickers.gift.selected = path;
      showSub('gift');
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
        <img loading="lazy" class="ic-kw-thumb" ${tattr(k.img)} alt="">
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
    setThumb(bgEl, bgPath);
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
    if (path) { setThumb(thumb, path); thumb.style.display = 'block'; } else { thumb.style.display = 'none'; }
    if (path) {
      if (stampImg.dataset.src !== path) {
        stampImg.dataset.src = path;
        setThumb(stampImg, path);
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
          <img loading="lazy" ${tattr(i.path)} alt="">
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

  // ---------- グッズ交換会の設定 ----------
  const EV_STATUS = { open: '受付中（ユーザーが申し込める）', preview: '下見のみ（見せるだけ・申し込み不可）', closed: '終了（ユーザーには出ない）' };
  const EV_STATUS_SHORT = { open: '受付中', preview: '下見のみ', closed: '終了' };
  state.ev = { list: null, draft: null, pickIdx: -1, error: '' };

  async function loadEvents(force = false) {
    if (state.ev.list && !force) return;
    try {
      const r = await call('adminListExchangeEvents');
      state.ev.list = r.events || []; state.ev.error = '';
    } catch (err) { console.error('adminListExchangeEvents error:', err); state.ev.error = errMsg(err); state.ev.list = null; }
  }

  function renderEvList(message = '', kind = '') {
    $('ic-ev-edit-view').style.display = 'none';
    $('ic-ev-list-view').style.display = 'block';
    const el = $('ic-ev-list');
    if (!state.ev.list) {
      el.innerHTML = state.ev.error ? `<div class="ic-warn">読み込めませんでした：${esc(state.ev.error)}<br>手順書の「関数の更新」が済んでいるか確認してください。</div>`
        : '<div class="note-text" style="padding:12px;text-align:center;">読み込み中...</div>';
    } else if (state.ev.list.length === 0) el.innerHTML = '<div class="note-text" style="padding:12px;text-align:center;">交換会はまだありません</div>';
    else el.innerHTML = state.ev.list.map(e => `
      <div class="ic-kw-row">
        <div class="ic-kw-info"><div class="ic-kw-id">${esc(e.title || e.id)}</div>
          <div class="ic-muted">${esc(e.id)} ・ グッズ${e.items.length}点 ・ 申込${e.submissionCount}件</div></div>
        <span class="ic-badge ${e.status === 'open' ? 'ic-badge-on' : ''}">${EV_STATUS_SHORT[e.status]}</span>
        <button type="button" class="admin-tab-btn ic-ev-edit" data-id="${esc(e.id)}">編集</button>
      </div>`).join('');
    setStatus($('ic-ev-list-status'), message, kind);
  }

  function openEvEditor(ev) {
    const d = ev ? { isNew: false, id: ev.id, title: ev.title, status: ev.status, items: ev.items.map(i => ({ ...i })), submissionCount: ev.submissionCount }
      : { isNew: true, id: '', title: '', status: 'preview', items: [], submissionCount: 0 };
    if (!ev) { const n = new Date(); d.month = `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}`; d.id = d.month; }
    state.ev.draft = d; state.ev.pickIdx = -1;
    $('ic-ev-list-view').style.display = 'none';
    $('ic-ev-edit-view').style.display = 'block';
    renderEvEditor();
  }

  function renderEvEditor() {
    const d = state.ev.draft;
    $('ic-ev-title').textContent = d.isNew ? '新しい交換会を作る' : `交換会を編集：${d.id}`;
    $('ic-ev-month-wrap').style.display = d.isNew ? 'block' : 'none';
    if (d.isNew) $('ic-ev-month').value = d.month;
    $('ic-ev-name').value = d.title;
    $('ic-ev-status').value = d.status;
    $('ic-ev-delete').style.display = d.isNew ? 'none' : '';
    $('ic-ev-warn').innerHTML = d.submissionCount > 0
      ? `<div class="ic-warn">この交換会には申し込みが${d.submissionCount}件あります。<strong>グッズ名を変えたり消したりすると</strong>、受付中のあいだ申し込みに影響します（過去の申し込み記録は変わりません）。</div>` : '';
    const items = d.items;
    $('ic-ev-items').innerHTML = items.length === 0 ? '<div class="note-text" style="padding:10px;text-align:center;">グッズがまだありません。下のボタンで追加してください。</div>'
      : items.map((it, i) => `
        <div class="ic-ev-item" data-i="${i}">
          <button type="button" class="ic-ev-img" data-i="${i}" title="画像を選ぶ">
            ${it.img ? `<img ${tattr(it.img)} alt="">` : '<span class="ic-muted">画像<br>を選ぶ</span>'}
          </button>
          <div class="ic-ev-fields">
            <input type="text" class="ic-ev-iname" data-i="${i}" value="${esc(it.name)}" placeholder="グッズ名" autocomplete="off">
            <div class="ic-ev-costrow"><input type="number" class="ic-ev-icost" data-i="${i}" value="${esc(it.cost)}" min="0" step="1" placeholder="消費pt"> <span class="ic-muted">pt</span>
              <button type="button" class="admin-tab-btn ic-ev-up" data-i="${i}" ${i === 0 ? 'disabled' : ''}>↑</button>
              <button type="button" class="admin-tab-btn ic-ev-down" data-i="${i}" ${i === items.length - 1 ? 'disabled' : ''}>↓</button>
              <button type="button" class="admin-tab-btn ic-ev-del" data-i="${i}">削除</button></div>
          </div>
        </div>`).join('');
    const picking = state.ev.pickIdx >= 0 && state.ev.pickIdx < items.length;
    $('ic-ev-picker-box').style.display = picking ? 'block' : 'none';
    if (picking) {
      $('ic-ev-picking').textContent = `「${items[state.ev.pickIdx].name || (state.ev.pickIdx + 1) + '番目のグッズ'}」の画像を選んでいます`;
      mountPicker('ev', $('ic-ev-picker'), (path) => { d.items[state.ev.pickIdx].img = path; state.ev.pickIdx = -1; renderEvEditor(); }, items[state.ev.pickIdx].img);
    }
  }

  async function saveEvent(btn) {
    const d = state.ev.draft;
    const st = $('ic-ev-status-msg');
    if (d.isNew) {
      const m = $('ic-ev-month').value;
      if (!/^\d{4}-\d{2}$/.test(m)) { setStatus(st, '❌ 交換会の年月を選んでください', 'error'); return; }
      d.id = m;
    }
    d.title = $('ic-ev-name').value.trim(); d.status = $('ic-ev-status').value;
    if (!d.title) { setStatus(st, '❌ 交換会の名前を入力してください', 'error'); return; }
    const ok = await showConfirmModal(`交換会「${d.title}」を保存します。\n\n状態：${EV_STATUS_SHORT[d.status]}\nグッズ：${d.items.length}点\n\nよろしいですか？`);
    if (!ok) return;
    await withBusy(btn, '保存中...', async () => {
      try {
        await call('adminSaveExchangeEvent', { id: d.id, isNew: d.isNew, title: d.title, status: d.status, items: d.items });
        await loadEvents(true);
        if (onEventsChanged) onEventsChanged();
        renderEvList(`✅ 「${d.title}」を保存しました`, 'ok');
      } catch (err) {
        console.error('adminSaveExchangeEvent error:', err);
        setStatus(st, '❌ ' + errMsg(err), 'error');
      }
    });
  }

  async function deleteEvent(btn) {
    const d = state.ev.draft;
    const ok = await showConfirmModal(`交換会「${d.title}」を削除します。\n元に戻せません。\n（申し込みがある交換会は削除できません）\n\nよろしいですか？`);
    if (!ok) return;
    await withBusy(btn, '削除中...', async () => {
      try {
        await call('adminDeleteExchangeEvent', { id: d.id });
        await loadEvents(true);
        if (onEventsChanged) onEventsChanged();
        renderEvList('✅ 削除しました', 'ok');
      } catch (err) { setStatus($('ic-ev-status-msg'), '❌ ' + errMsg(err), 'error'); }
    });
  }

  // ---------- ユーザー ----------
  const fmtN = (n) => Number(n).toLocaleString('ja-JP');
  const fieldOf = (kw) => kw.actualFieldName || kw.id;

  function renderUserList() {
    const el = $('ic-usr-list');
    if (!state.users) {
      el.innerHTML = state.usersError
        ? `<div class="ic-warn">ユーザー一覧を読み込めませんでした：${esc(state.usersError)}<br>手順書の「関数の更新」が済んでいるか確認してください。</div>`
        : '<div class="note-text" style="padding:12px;text-align:center;">読み込み中...</div>';
      return;
    }
    const q = $('ic-usr-q').value.trim().toLowerCase();
    const list = state.users.slice().sort((a, b) => a.nickname.localeCompare(b.nickname, 'ja'))
      .filter(u => !q || u.nickname.toLowerCase().includes(q));
    $('ic-usr-count').textContent = `${list.length}人 / 全${state.users.length}人`;
    el.innerHTML = list.length === 0 ? '<div class="note-text" style="padding:12px;text-align:center;">該当するユーザーがいません</div>'
      : list.map(u => `
        <button type="button" class="ic-user-row ic-usr-open" data-nick="${esc(u.nickname)}">
          <span class="ic-user-nm">${esc(u.nickname)}</span>
          <span class="ic-muted">${Array.isArray(u.stamps) ? `スタンプ${u.stamps.length}` : ''}${Array.isArray(u.images) ? ` ・ アイコン${u.images.length}` : ''}</span>
          <span class="ic-muted">›</span>
        </button>`).join('');
  }

  // ---------- メンバーシップ ----------
  const nowMonthStr = () => nowMonth();
  const nowMonth = () => { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}`; };
  state.m = { month: nowMonth(), checked: new Set(), orig: new Set(), q: '', rate: 2000 };
  const hasMonth = (u, m) => Array.isArray(u.membershipMonths) && u.membershipMonths.includes(m);

  async function loadRate() {
    try { const r = await call('adminGetMembershipConfig'); state.m.rate = r.monthlyPoint; state.m.rateError = ''; }
    catch (err) { state.m.rateError = errMsg(err); }
  }
  function resetMemberChecks() {
    const m = state.m.month;
    state.m.orig = new Set((state.users || []).filter(u => hasMonth(u, m)).map(u => u.nickname));
    state.m.checked = new Set(state.m.orig);
  }
  function memberDiff() {
    const { checked, orig } = state.m;
    return { add: [...checked].filter(n => !orig.has(n)), remove: [...orig].filter(n => !checked.has(n)) };
  }
  function renderMember() {
    const mm = state.m;
    if (document.activeElement !== $('ic-m-rate')) $('ic-m-rate').value = mm.rate;
    $('ic-m-month').value = mm.month;
    if (mm.rateError) setStatus($('ic-m-rate-status'), '❌ ' + mm.rateError + '（関数の更新が済んでいるか確認してください）', 'error');
    const el = $('ic-m-users');
    if (!state.users) el.innerHTML = state.usersError ? `<div class="ic-warn">ユーザー一覧を読み込めませんでした：${esc(state.usersError)}</div>` : '<div class="note-text" style="padding:12px;text-align:center;">読み込み中...</div>';
    else {
      const q = mm.q.trim().toLowerCase();
      const list = state.users.slice().sort((a, b) => a.nickname.localeCompare(b.nickname, 'ja')).filter(u => !q || u.nickname.toLowerCase().includes(q));
      el.innerHTML = list.length === 0 ? '<div class="note-text" style="padding:12px;text-align:center;">該当するユーザーがいません</div>' : list.map(u => {
        const on = mm.checked.has(u.nickname);
        const cnt = Array.isArray(u.membershipMonths) ? `${u.membershipMonths.length}か月 ・ ${fmtN(u.membershipPoint)}pt` : (u.membershipPoint ? `手入力 ${fmtN(u.membershipPoint)}pt` : '');
        return `<label class="ic-user-row${on ? ' is-on' : ''}"><input type="checkbox" class="ic-m-chk" data-nick="${esc(u.nickname)}" ${on ? 'checked' : ''}><span class="ic-user-nm">${esc(u.nickname)}</span><span class="ic-muted">${esc(cnt)}</span></label>`;
      }).join('');
    }
    const d = memberDiff(), btn = $('ic-m-save'), n = d.add.length + d.remove.length;
    btn.disabled = n === 0;
    btn.textContent = n === 0 ? '変更はありません' : `💾 ${mm.month.replace('-', '年')}月分を保存（追加${d.add.length}人／取消${d.remove.length}人）`;
    $('ic-m-summary').textContent = `${mm.month.replace('-', '年')}月：契約 ${mm.checked.size}人`;
  }
  async function saveMember(btn) {
    const mm = state.m, d = memberDiff();
    const ok = await showConfirmModal(`${mm.month.replace('-', '年')}月分のメンバーシップを保存します。\n\n追加：${d.add.length}人${d.add.length && d.add.length <= 8 ? '（' + d.add.join('、') + '）' : ''}\n取消：${d.remove.length}人${d.remove.length && d.remove.length <= 8 ? '（' + d.remove.join('、') + '）' : ''}\n\nptは自動で計算されます。よろしいですか？`);
    if (!ok) return;
    await withBusy(btn, '保存中...', async () => {
      try {
        const r = await call('adminSetMembershipMonths', { month: mm.month, add: d.add, remove: d.remove });
        await loadUsers(true); resetMemberChecks(); renderMember();
        const bad = Object.entries(r.results).filter(([, v]) => v === 'notfound').map(([k]) => k);
        setStatus($('ic-m-status'), `✅ 保存しました（1か月 ${fmtN(r.monthlyPoint)}pt）` + (bad.length ? `\n見つからない：${bad.join('、')}` : ''), 'ok');
      } catch (err) { setStatus($('ic-m-status'), '❌ ' + errMsg(err), 'error'); }
    });
  }
  async function saveRate(btn) {
    const v = Number($('ic-m-rate').value);
    if ($('ic-m-rate').value === '' || !Number.isInteger(v) || v < 0) { setStatus($('ic-m-rate-status'), '❌ 0以上の整数を入力してください', 'error'); return; }
    const ok = await showConfirmModal(`1か月あたりのptを ${fmtN(state.m.rate)} → ${fmtN(v)} に変更します。\n月で登録済みの全員のptが計算し直されます。\n\nよろしいですか？`);
    if (!ok) return;
    await withBusy(btn, '変更中...', async () => {
      try {
        const r = await call('adminSetMembershipRate', { monthlyPoint: v });
        state.m.rate = v; await loadUsers(true); renderMember();
        setStatus($('ic-m-rate-status'), `✅ 変更しました（${r.updated}人のptを計算し直しました）`, 'ok');
      } catch (err) { setStatus($('ic-m-rate-status'), '❌ ' + errMsg(err), 'error'); }
    });
  }
  // ユーザー詳細からの、個別の月の追加・取消／繰越分
  async function userMonth(month, action, btn) {
    if (!chk) return;
    if (!/^\d{4}-\d{2}$/.test(month)) { setStatus($('ic-chk-msg'), '❌ 月を選んでください', 'error'); return; }
    await withBusy(btn, '...', async () => {
      try {
        const nick = chk.nickname;
        await call('adminSetMembershipMonths', { month, [action]: [nick] });
        await loadUsers(true);
        await openUser(nick, action === 'add' ? `✅ ${month} を登録しました` : `✅ ${month} を取り消しました`, 'ok');
      } catch (err) { setStatus($('ic-chk-msg'), '❌ ' + errMsg(err), 'error'); }
    });
  }
  async function saveUserBase(btn) {
    if (!chk) return;
    const v = Number($('ic-mm-base').value);
    if ($('ic-mm-base').value === '' || !Number.isInteger(v) || v < 0) { setStatus($('ic-chk-msg'), '❌ 0以上の整数を入力してください', 'error'); return; }
    await withBusy(btn, '保存中...', async () => {
      try {
        const nick = chk.nickname;
        await call('adminSetMembershipBase', { nickname: nick, base: v });
        await loadUsers(true);
        await openUser(nick, '✅ 繰越分を保存しました', 'ok');
      } catch (err) { setStatus($('ic-chk-msg'), '❌ ' + errMsg(err), 'error'); }
    });
  }

  // ---------- ユーザー詳細（プレビュー・pt・スタンプ・アイコン） ----------
  let chk = null; // { nickname, data, year }

  function showUserList() {
    chk = null;
    $('ic-usr-detail-view').style.display = 'none';
    $('ic-usr-list-view').style.display = 'block';
    renderUserList();
  }

  async function openUser(nickname, message = '', kind = '') {
    $('ic-usr-list-view').style.display = 'none';
    $('ic-usr-detail-view').style.display = 'block';
    if (!chk || chk.nickname !== nickname) $('ic-chk-detail').innerHTML = '<div class="note-text" style="text-align:center;padding:16px;">読み込み中...</div>';
    try {
      await Promise.all([loadKeywords(), loadConfig()]);
      const data = await call('adminGetUserPreview', { nickname });
      const cfg = getCfg();
      const keep = chk && chk.nickname === nickname ? chk.year : null;
      if (!state.m.rate) await loadRate();
      chk = { nickname, data, rate: state.m.rate, year: keep || (Number.isInteger(cfg.season) ? cfg.season : cfg.legacySeason) };
      renderCheck(message, kind);
    } catch (err) {
      console.error('adminGetUserPreview error:', err);
      chk = null;
      $('ic-chk-detail').innerHTML = `<div class="note-text" style="text-align:center;padding:16px;color:#d32f2f;">${esc(errMsg(err))}</div>`;
    }
  }

  function renderCheck(message = '', kind = '') {
    if (!chk) { $('ic-chk-detail').innerHTML = ''; return; }
    const { nickname, data, year } = chk;
    const cfg = getCfg();
    const kws = state.keywords || [];
    const kwByField = {};
    kws.forEach(k => { kwByField[fieldOf(k)] = k; });
    const bgPath = (cfg.backgrounds || {})[String(year)] || (year === cfg.legacySeason ? CARD_BG : '');
    const years = knownYears().filter(y => y <= Math.max(...knownYears()));

    const shown = [], missingImg = [], noConfig = [];
    const heldKws = [];
    data.flags.forEach(f => {
      const kw = kwByField[f];
      if (!kw) { noConfig.push(f); return; }
      heldKws.push(kw);
      if (seasonOf(kw) !== year && !/^poke/i.test(kw.id)) return;
      const st = data.stampStatus[kw.id] || data.stampStatus[f];
      if (st && st.exists === false) { missingImg.push({ id: kw.id, path: st.path }); return; }
      shown.push(kw);
    });
    const heldFields = new Set(data.flags);
    const addable = kws.filter(k => !heldFields.has(fieldOf(k)) && seasonOf(k) === year).sort((a, b) => a.id.localeCompare(b.id));
    const brokenIcons = data.icons.filter(i => !i.exists);
    const problems = missingImg.length + brokenIcons.length;
    const pt = data.points;

    $('ic-chk-detail').innerHTML = `
      <div class="admin-panel ic-box">
        <div class="ic-title" style="font-size:1.1em;">👤 ${esc(nickname)} さん</div>
        ${problems ? `<div class="ic-warn">⚠️ 画像が見つからないものが${problems}件あります（マイページで「？」や空白になります）。</div>` : ''}
        <div id="ic-chk-msg" class="ic-status"></div>
      </div>

      <div class="admin-panel ic-box">
        <div class="ic-title">① ポイント</div>
        <div class="ic-pt-list">
          <div>メンバーシップpt：${fmtN(pt.membershipPoint)}${data.membership && data.membership.months ? `（${data.membership.months.length}か月＋繰越${fmtN(data.membership.base)}）` : '（手入力）'}</div>
          <div>スタンプpt：${fmtN(pt.stampPoint)}</div>
          <div><strong>カラシン推しpt：${fmtN(pt.colorsingPoint)}</strong></div>
          <div>消費したpt：${fmtN(pt.spentPoint)}</div>
          <div>総合計pt：<strong>${fmtN(pt.totalPoint)}</strong></div>
        </div>
        <div class="ic-hint">カラシン推しptを増減します（他のポイントは変わりません。履歴が残ります）。</div>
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
        <div class="ic-title">⭐ メンバーシップ契約の月（1か月 ${fmtN(chk.rate || 0)}pt）</div>
        ${data.membership && data.membership.months ? `
          <div class="ic-chip-row">${data.membership.months.length === 0 ? '<span class="ic-muted">登録なし</span>' : data.membership.months.map(m => `<span class="ic-chip">${esc(m)}<button type="button" class="ic-mm-rm" data-m="${esc(m)}" aria-label="取り消す">×</button></span>`).join('')}</div>
        ` : `<div class="ic-hint">まだ月での登録はありません（現在のメンバーシップpt ${fmtN(pt.membershipPoint)} は手入力の値です。月を登録すると、この値は「繰越分」として残り、そこに月ぶんが加算されます）。</div>`}
        <div class="ic-btn-row"><input type="month" id="ic-mm-new" value="${nowMonthStr()}"><button type="button" id="ic-mm-add" class="btn-cta">＋ この月を登録</button></div>
        <label class="field-label" style="margin-top:10px;">繰越分（月の登録とは別に、最初から持っているpt）</label>
        <div class="ic-btn-row"><input type="number" id="ic-mm-base" min="0" step="1" value="${data.membership ? data.membership.base : pt.membershipPoint}" style="width:130px;"><button type="button" id="ic-mm-base-btn" class="admin-tab-btn">保存</button></div>
      </div>
      <div class="admin-panel ic-box">
        <div class="ic-title">② スタンプを押す</div>
        ${addable.length === 0 ? `<div class="ic-hint">${year}年のスタンプは、すべて押されています（または未登録です）。</div>` : `
          <label class="field-label">${year}年のスタンプで、まだ押されていないもの</label>
          <select id="ic-stamp-add-sel">${addable.map(k => `<option value="${esc(k.id)}">${esc(k.id)}</option>`).join('')}</select>
          <button type="button" id="ic-stamp-add-btn" class="btn-cta" style="margin-top:8px;">👆 このスタンプを押す</button>`}
        <div class="ic-title" style="margin-top:14px;">押されているスタンプ（${heldKws.length}個）</div>
        ${heldKws.length === 0 ? '<div class="note-text">まだありません</div>' : heldKws.sort((a, b) => a.id.localeCompare(b.id)).map(k => `
          <div class="ic-kw-row">
            <img class="ic-kw-thumb" ${tattr(k.img)} alt="">
            <div class="ic-kw-info"><div class="ic-kw-id">${esc(k.id)}</div><div class="ic-muted">${seasonOf(k)}年</div></div>
            <button type="button" class="admin-tab-btn ic-stamp-rm" data-id="${esc(k.id)}">取り消す</button>
          </div>`).join('')}
      </div>

      <div class="admin-panel ic-box">
        <div class="ic-title">③ アイコン（${data.icons.length}枚）</div>
        ${data.icons.length === 0 ? '<div class="note-text">アイコンはありません</div>'
          : `<div class="ic-tiles">${data.icons.map(i => `
              <div class="ic-tile ${i.exists ? '' : 'ic-tile-bad'}">
                <img ${tattr(i.path)} alt="">
                <div class="ic-tile-name" title="${esc(i.path)}">${esc(i.path.split('/').pop())}</div>
                ${i.exists ? '' : '<div class="ic-bad">❌ 見つかりません</div>'}
                <button type="button" class="ic-del-img ic-icon-rm" data-path="${esc(i.path)}">外す</button>
              </div>`).join('')}</div>`}
        <button type="button" id="ic-usr-to-gift" class="btn-cta" style="margin-top:10px;">🎁 この人にアイコンを贈る</button>
      </div>      <div class="admin-panel ic-box">
        <div class="ic-title">④ マイページのスタンプカード（プレビュー）</div>
        <label class="field-label">表示する年</label>
        <select id="ic-chk-year">${years.map(y => `<option value="${y}"${y === year ? ' selected' : ''}>${y}年${y === cfg.season ? '（公開中）' : ''}</option>`).join('')}</select>
        <div class="ic-preview ic-preview-ro">
          ${bgPath ? `<img class="ic-card-bg" ${tattr(bgPath)} alt="台紙">` : '<div class="note-text" style="padding:24px;text-align:center;">この年の台紙は未設定です</div>'}
          ${shown.map(kw => `<img class="ic-stamp" alt="" ${tattr(kw.img)}
              style="left:${Number(kw.x) * 100}%;top:${Number(kw.y) * 100}%;width:${Number(kw.widthPercent) * 100}%">`).join('')}
        </div>
        <div class="ic-hint">この年に押されているスタンプ：${shown.length}個（管理画面では軽い画像で表示しています）</div>
        ${noConfig.length ? `<div class="ic-hint">スタンプ設定が無い記録（台紙には出ません）：${esc(noConfig.join('、'))}</div>` : ''}
        ${missingImg.length ? `<div class="ic-bad">❌ スタンプの画像が見つかりません：${missingImg.map(m => `${esc(m.id)}（${esc(m.path || '')}）`).join('、')}</div>` : ''}
      </div>`;
    setStatus($('ic-pt-status'), message, kind);
    if (message && !$('ic-pt-status').textContent) setStatus($('ic-chk-msg'), message, kind);
  }

  async function userStamp(kwId, action, btn) {
    if (!chk) return;
    const verb = action === 'add' ? '押します' : '取り消します';
    const ok = await showConfirmModal(`${chk.nickname} さんに「${kwId}」を${verb}。\n\nよろしいですか？`);
    if (!ok) return;
    await withBusy(btn, '実行中...', async () => {
      try {
        await call('adminBulkStamp', { keywordId: kwId, action, nicknames: [chk.nickname] });
        const nick = chk.nickname;
        await loadUsers(true);
        await openUser(nick, action === 'add' ? `✅ ${kwId} を押しました` : `✅ ${kwId} を取り消しました`, 'ok');
      } catch (err) {
        console.error('adminBulkStamp error:', err);
        setStatus($('ic-chk-msg'), '❌ ' + errMsg(err), 'error');
      }
    });
  }

  async function removeIconFromUser(path, btn) {
    if (!chk) return;
    const ok = await showConfirmModal(`${chk.nickname} さんから「${path.split('/').pop()}」を外します。\n（画像そのものは消えません）\n\nよろしいですか？`);
    if (!ok) return;
    await withBusy(btn, '...', async () => {
      try {
        await call('adminGrantImage', { path, action: 'remove', nicknames: [chk.nickname] });
        const nick = chk.nickname;
        await loadUsers(true);
        await openUser(nick, '✅ アイコンを外しました', 'ok');
      } catch (err) {
        console.error('adminGrantImage error:', err);
        setStatus($('ic-chk-msg'), '❌ ' + errMsg(err), 'error');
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
    const ok = await showConfirmModal(`${chk.nickname} さんのカラシン推しptを変更します。\n\n${fmtN(before)}pt → ${fmtN(after)}pt（${after - before >= 0 ? '+' : ''}${fmtN(after - before)}）\n\nよろしいですか？`);
    if (!ok) return;
    await withBusy(btn, '変更中...', async () => {
      try {
        const payload = { nickname: chk.nickname, reason };
        if (mode === 'set') payload.setTo = amount; else payload.delta = mode === 'add' ? amount : -amount;
        const r = await call('adminAdjustColorsingPoint', payload);
        const p = chk.data.points;
        p.totalPoint += r.after - p.colorsingPoint;
        p.colorsingPoint = r.after;
        renderCheck(`✅ カラシン推しptを ${fmtN(r.before)} → ${fmtN(r.after)} に変更しました`, 'ok');
        if (state.users) { const u = state.users.find(x => x.nickname === chk.nickname); if (u) u.colorsingPoint = r.after; }
      } catch (err) {
        console.error('adminAdjustColorsingPoint error:', err);
        setStatus(statusEl, '❌ ' + errMsg(err), 'error');
      }
    });
  }

  // ---------- アイコン贈呈（1人に・アップロード中心） ----------
  state.g = { to: '', q: '', mode: 'new', file: null, dataUrl: '', existing: '' };

  function iconAutoPath(file) {
    const m = file.name.match(/^(.*)\.(png|jpe?g|gif|webp)$/i);
    if (!m) throw new Error('対応していない形式です（png・jpg・gif・webp）');
    if (file.size > MAX_BYTES) throw new Error('5MBを超えています');
    const base = sanitizeSegment(m[1]).replace(/_+/g, '_').replace(/^_|_$/g, '');
    const stamp = Date.now().toString(36);
    const folder = sanitizeSegment($('ic-g-folder').value) || 'icons';
    return `images/${folder}/${base ? base + '_' : 'icon_'}${stamp}.${m[2].toLowerCase().replace('jpeg', 'jpg')}`;
  }

  function renderGiftAll() {
    const g = state.g;
    // ① 相手
    $('ic-g-to-chosen').innerHTML = g.to ? `
      <div class="ic-img-chosen" style="align-items:center;margin-bottom:0;">
        <div class="ic-chosen-main"><div class="ic-chosen-name" style="font-size:1.2em;">👤 ${esc(g.to)} さん</div></div>
        <button type="button" id="ic-g-change" class="admin-tab-btn">変更</button>
      </div>` : '';
    $('ic-g-to-search').style.display = g.to ? 'none' : 'block';
    if (!g.to) {
      const el = $('ic-g-ulist');
      if (!state.users) el.innerHTML = state.usersError
        ? `<div class="ic-warn">ユーザー一覧を読み込めませんでした：${esc(state.usersError)}</div>`
        : '<div class="note-text" style="padding:12px;text-align:center;">読み込み中...</div>';
      else {
        const q = g.q.trim().toLowerCase();
        const list = state.users.slice().sort((a, b) => a.nickname.localeCompare(b.nickname, 'ja')).filter(u => !q || u.nickname.toLowerCase().includes(q));
        el.innerHTML = list.length === 0 ? '<div class="note-text" style="padding:12px;text-align:center;">該当するユーザーがいません</div>'
          : list.map(u => `<button type="button" class="ic-user-row ic-g-pick" data-nick="${esc(u.nickname)}"><span class="ic-user-nm">${esc(u.nickname)}</span>${Array.isArray(u.images) ? `<span class="ic-muted">アイコン${u.images.length}枚</span>` : ''}</button>`).join('');
      }
    }
    // ② 画像
    $('ic-g-mode-new').classList.toggle('admin-tab-btn-active', g.mode === 'new');
    $('ic-g-mode-old').classList.toggle('admin-tab-btn-active', g.mode === 'old');
    $('ic-g-new').style.display = g.mode === 'new' ? 'block' : 'none';
    $('ic-g-old').style.display = g.mode === 'old' ? 'block' : 'none';
    $('ic-g-prev').innerHTML = g.dataUrl ? `<div class="ic-img-chosen" style="margin-top:10px;"><img class="ic-chosen-thumb" src="${esc(g.dataUrl)}" alt=""><div class="ic-chosen-main"><div class="ic-chosen-name">${esc(g.file.name)}</div><div class="ic-muted">${fmtSize(g.file.size)}</div></div></div>` : '';
    $('ic-g-chosen').innerHTML = g.existing ? `<div class="ic-img-chosen"><img class="ic-chosen-thumb" ${tattr(g.existing)} alt=""><div class="ic-chosen-main"><div class="ic-chosen-name">${esc(g.existing.split('/').pop())}</div></div></div>` : '<div class="ic-hint">下の一覧から画像をタップしてください。</div>';
    if (g.mode === 'old') {
      if (!root.querySelector('.ic-picker[data-picker="gift"]')) mountPicker('gift', $('ic-g-picker'), (p) => { g.existing = p; renderGiftAll(); }, g.existing);
      else { pickers.gift.selected = g.existing; renderPickerGrid('gift'); }
    }
    // ③ 実行
    const hasImg = g.mode === 'new' ? !!g.file : !!g.existing;
    const btn = $('ic-g-run');
    if (!g.to) { btn.disabled = true; btn.textContent = '先に①で相手を選んでください'; }
    else if (!hasImg) { btn.disabled = true; btn.textContent = g.mode === 'new' ? '②で画像ファイルを選んでください' : '②で画像を選んでください'; }
    else { btn.disabled = false; btn.textContent = g.mode === 'new' ? `🎁 アップロードして ${g.to} さんに贈る` : `🎁 ${g.to} さんに贈る`; }
    $('ic-g-summary').textContent = g.to && hasImg ? `相手：${g.to} ／ 画像：${g.mode === 'new' ? g.file.name : g.existing.split('/').pop()}` : '';
    // 相手がいま持っているアイコン
    const box = $('ic-g-owned-box');
    const u = g.to && state.users ? state.users.find(x => x.nickname === g.to) : null;
    if (u && Array.isArray(u.images)) {
      box.style.display = 'block';
      box.innerHTML = `<div class="ic-title">${esc(g.to)} さんが持っているアイコン（${u.images.length}枚）</div>` + (u.images.length === 0 ? '<div class="note-text">まだありません</div>'
        : `<div class="ic-tiles">${u.images.map(p => `<div class="ic-tile"><img ${tattr(p)} alt=""><div class="ic-tile-name" title="${esc(p)}">${esc(p.split('/').pop())}</div><button type="button" class="ic-del-img ic-g-rm" data-path="${esc(p)}">外す</button></div>`).join('')}</div>`);
    } else box.style.display = 'none';
  }

  async function runGiftOne(btn) {
    const g = state.g;
    const st = $('ic-g-status');
    if (!g.to) return;
    let path = g.existing;
    if (g.mode === 'new') {
      if (!g.file) return;
      try { path = iconAutoPath(g.file); } catch (err) { setStatus(st, '❌ ' + errMsg(err), 'error'); return; }
    }
    if (!path) return;
    const ok = await showConfirmModal(`${g.to} さんにアイコンを贈ります。\n\n画像：${g.mode === 'new' ? g.file.name : path.split('/').pop()}\n\nよろしいですか？`);
    if (!ok) return;
    await withBusy(btn, '実行中...', async () => {
      try {
        if (g.mode === 'new') {
          setStatus(st, '⏳ アップロード中...');
          const dataUrl = g.dataUrl || await readAsDataUrl(g.file);
          const up = await call('adminUploadImage', { path, dataBase64: dataUrl.split(',')[1], overwrite: false });
          path = up.path || path;
        }
        setStatus(st, '⏳ 贈っています...');
        const r = await call('adminGrantImage', { path, action: 'add', nicknames: [g.to] });
        const x = (r.results || [])[0] || {};
        const u = (state.users || []).find(v => v.nickname === g.to);
        if (u && Array.isArray(u.images) && x.status === 'added') u.images.push(path);
        loadImages(true);
        const name = g.to;
        g.file = null; g.dataUrl = ''; g.existing = ''; $('ic-g-file').value = '';
        renderGiftAll();
        setStatus($('ic-g-status'), x.status === 'already' ? `ℹ️ ${name} さんは、すでにこの画像を持っています` : `✅ ${name} さんに贈りました`, 'ok');
      } catch (err) {
        console.error('gift error:', err);
        setStatus(st, '❌ ' + errMsg(err), 'error');
      }
    });
  }

  async function removeGiftIcon(path, btn) {
    const g = state.g;
    const ok = await showConfirmModal(`${g.to} さんから「${path.split('/').pop()}」を外します。\n（画像そのものは消えません）\n\nよろしいですか？`);
    if (!ok) return;
    await withBusy(btn, '...', async () => {
      try {
        await call('adminGrantImage', { path, action: 'remove', nicknames: [g.to] });
        const u = (state.users || []).find(v => v.nickname === g.to);
        if (u) u.images = u.images.filter(p => p !== path);
        renderGiftAll();
        setStatus($('ic-g-status'), '✅ 外しました', 'ok');
      } catch (err) { setStatus($('ic-g-status'), '❌ ' + errMsg(err), 'error'); }
    });
  }

  // ---------- スタンプをまとめて押す ----------
  state.b = { kw: '', mode: 'add', selected: new Set(), q: '', kq: '' };
  const bKw = () => (state.keywords || []).find(k => k.id === state.b.kw);
  const bHas = (u) => { const k = bKw(); return !!k && Array.isArray(u.stamps) && u.stamps.includes(fieldOf(k)); };
  const bEligible = (u) => !bKw() || (state.b.mode === 'add' ? !bHas(u) : bHas(u));
  const bTargets = () => (state.users || []).filter(u => state.b.selected.has(u.nickname) && bEligible(u)).map(u => u.nickname);

  function renderBulk() {
    const b = state.b;
    const kws = (state.keywords || []).slice().sort((a, c) => seasonOf(c) - seasonOf(a) || a.id.localeCompare(c.id));
    const kq = b.kq.trim().toLowerCase();
    const klist = kws.filter(k => !kq || k.id.toLowerCase().includes(kq));
    const sel = bKw();
    $('ic-b-chosen').innerHTML = sel ? `<div class="ic-img-chosen"><img class="ic-chosen-thumb" ${tattr(sel.img)} alt=""><div class="ic-chosen-main"><div class="ic-chosen-name">${esc(sel.id)}</div><div class="ic-muted">${seasonOf(sel)}年</div></div></div>` : '<div class="ic-hint">下の一覧から、押したいスタンプをタップしてください。</div>';
    $('ic-b-kgrid').innerHTML = !state.keywords ? '<div class="note-text" style="grid-column:1/-1;padding:12px;text-align:center;">読み込み中...</div>'
      : klist.map(k => `<button type="button" class="ic-pick-tile ic-b-kw${k.id === b.kw ? ' is-selected' : ''}" data-id="${esc(k.id)}"><img loading="lazy" ${tattr(k.img)} alt=""><span class="ic-pick-name">${esc(k.id)}</span>${k.id === b.kw ? '<span class="ic-pick-check">✓</span>' : ''}</button>`).join('');
    $('ic-b-mode-add').classList.toggle('admin-tab-btn-active', b.mode === 'add');
    $('ic-b-mode-remove').classList.toggle('admin-tab-btn-active', b.mode === 'remove');
    const el = $('ic-b-users');
    if (!state.users) el.innerHTML = state.usersError ? `<div class="ic-warn">ユーザー一覧を読み込めませんでした：${esc(state.usersError)}</div>` : '<div class="note-text" style="padding:12px;text-align:center;">読み込み中...</div>';
    else {
      const q = b.q.trim().toLowerCase();
      const list = state.users.slice().sort((a, c) => a.nickname.localeCompare(c.nickname, 'ja')).filter(u => !q || u.nickname.toLowerCase().includes(q));
      el.innerHTML = list.length === 0 ? '<div class="note-text" style="padding:12px;text-align:center;">該当するユーザーがいません</div>' : list.map(u => {
        const ok = bEligible(u), has = bHas(u), checked = b.selected.has(u.nickname) && ok;
        return `<label class="ic-user-row${ok ? '' : ' is-off'}${checked ? ' is-on' : ''}"><input type="checkbox" class="ic-b-chk" data-nick="${esc(u.nickname)}" ${checked ? 'checked' : ''} ${ok ? '' : 'disabled'}><span class="ic-user-nm">${esc(u.nickname)}</span>${sel ? (has ? '<span class="ic-badge ic-badge-on">押し済み</span>' : '<span class="ic-badge">未</span>') : ''}</label>`;
      }).join('');
    }
    const targets = bTargets(), btn = $('ic-b-run');
    const verb = b.mode === 'add' ? '押す' : '取り消す';
    if (!sel) { btn.disabled = true; btn.textContent = '先に①でスタンプを選んでください'; }
    else if (targets.length === 0) { btn.disabled = true; btn.textContent = '②で対象の人を選んでください'; }
    else { btn.disabled = false; btn.textContent = b.mode === 'add' ? `👆 選んだ${targets.length}人に押す` : `↩️ 選んだ${targets.length}人から取り消す`; }
    $('ic-b-summary').textContent = sel ? `スタンプ：${sel.id} ／ ${verb}人数：${targets.length}人` : '';
  }

  async function runBulk(btn) {
    const b = state.b, sel = bKw(), targets = bTargets();
    if (!sel || targets.length === 0) return;
    const verb = b.mode === 'add' ? '押します' : '取り消します';
    const names = targets.length <= 8 ? targets.join('、') : targets.slice(0, 8).join('、') + ` ほか${targets.length - 8}人`;
    const ok = await showConfirmModal(`スタンプ「${sel.id}」を ${targets.length}人に${verb}。\n\n${names}\n\nよろしいですか？`);
    if (!ok) return;
    await withBusy(btn, '実行中...', async () => {
      try {
        const r = await call('adminBulkStamp', { keywordId: sel.id, action: b.mode, nicknames: targets });
        const f = r.field, cnt = {};
        Object.entries(r.results).forEach(([n, s]) => {
          cnt[s] = (cnt[s] || 0) + 1;
          const u = state.users.find(v => v.nickname === n);
          if (!u || !Array.isArray(u.stamps)) return;
          if (s === 'added' && !u.stamps.includes(f)) u.stamps.push(f);
          if (s === 'removed') u.stamps = u.stamps.filter(x => x !== f);
        });
        b.selected.clear();
        renderBulk();
        const notes = [];
        if (cnt.already) notes.push(`すでに押済：${cnt.already}人`);
        if (cnt.absent) notes.push(`押されていなかった：${cnt.absent}人`);
        if (cnt.notfound) notes.push(`見つからない：${cnt.notfound}人`);
        setStatus($('ic-b-status'), (b.mode === 'add' ? `✅ ${cnt.added || 0}人に押しました` : `✅ ${cnt.removed || 0}人から取り消しました`) + (notes.length ? '\n' + notes.join('、') : ''), 'ok');
      } catch (err) {
        console.error('adminBulkStamp error:', err);
        setStatus($('ic-b-status'), '❌ ' + errMsg(err), 'error');
      }
    });
  }

  async function makeThumbsAll(btn) {
    const st = $('ic-thumbs-status');
    await withBusy(btn, '作成中...', async () => {
      let made = 0, failed = 0;
      try {
        for (let n = 0; n < 40; n++) {
          const r = await call('adminMakeThumbs', { limit: 60 });
          made += r.made; failed += r.failed.length;
          setStatus(st, `⏳ ${made}枚作りました（残り ${r.remaining}枚）`);
          if (r.remaining === 0 || r.made === 0) break;
        }
        setStatus(st, `✅ 完了：${made}枚作りました${failed ? `（変換できなかった画像 ${failed}枚）` : ''}`, 'ok');
      } catch (err) {
        console.error('adminMakeThumbs error:', err);
        setStatus(st, '❌ ' + errMsg(err), 'error');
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
    if (pickTile && pickTile.closest('.ic-picker')) {
      const id = pickTile.closest('.ic-picker').dataset.picker;
      pickers[id].selected = pickTile.dataset.path;
      pickers[id].onPick(pickTile.dataset.path);
      return;
    }
    if (t.id === 'ic-copy-btn') {
      const from = Number($('ic-copy-from').value), to = Number($('ic-copy-to').value);
      const ok = await showConfirmModal(`${from}年のスタンプ設定を、${to}年にコピーします。\n（すでにある設定は上書きしません／poke は対象外）\n\nよろしいですか？`);
      if (!ok) return;
      await withBusy(t, 'コピー中...', async () => {
        try {
          const r = await call('adminCopyKeywordsToYear', { fromYear: from, toYear: to });
          await loadKeywords(true);
          setStatus($('ic-copy-status'), `✅ ${r.created.length}件コピーしました` + (r.skipped.length ? `（すでにあるため飛ばした：${r.skipped.length}件）` : ''), 'ok');
        } catch (err) { setStatus($('ic-copy-status'), '❌ ' + errMsg(err), 'error'); }
      });
      return;
    }
    if (t.id === 'ic-m-save') { await saveMember(t); return; }
    if (t.id === 'ic-m-rate-save') { await saveRate(t); return; }
    if (t.id === 'ic-mm-add') { await userMonth($('ic-mm-new').value, 'add', t); return; }
    if (t.classList.contains('ic-mm-rm')) { await userMonth(t.dataset.m, 'remove', t); return; }
    if (t.id === 'ic-mm-base-btn') { await saveUserBase(t); return; }
    if (t.id === 'ic-ev-new') { openEvEditor(null); return; }
    const evb = t.closest('.ic-ev-edit'); if (evb) { openEvEditor(state.ev.list.find(e => e.id === evb.dataset.id)); return; }
    if (t.id === 'ic-ev-back') { renderEvList(); return; }
    if (t.id === 'ic-ev-add') { state.ev.draft.items.push({ name: '', cost: 0, img: '' }); renderEvEditor(); return; }
    const evImg = t.closest('.ic-ev-img'); if (evImg) { state.ev.pickIdx = Number(evImg.dataset.i); renderEvEditor(); $('ic-ev-picker-box').scrollIntoView({ block: 'nearest' }); return; }
    if (t.id === 'ic-ev-pick-close') { state.ev.pickIdx = -1; renderEvEditor(); return; }
    if (t.classList.contains('ic-ev-del')) { state.ev.draft.items.splice(Number(t.dataset.i), 1); state.ev.pickIdx = -1; renderEvEditor(); return; }
    if (t.classList.contains('ic-ev-up') || t.classList.contains('ic-ev-down')) {
      const i = Number(t.dataset.i), j = t.classList.contains('ic-ev-up') ? i - 1 : i + 1, a = state.ev.draft.items;
      if (j >= 0 && j < a.length) { [a[i], a[j]] = [a[j], a[i]]; state.ev.pickIdx = -1; renderEvEditor(); }
      return;
    }
    if (t.id === 'ic-ev-save') { await saveEvent(t); return; }
    if (t.id === 'ic-ev-delete') { await deleteEvent(t); return; }
    if (t.id === 'ic-usr-back') { showUserList(); return; }
    const uo = t.closest('.ic-usr-open');
    if (uo) { await openUser(uo.dataset.nick); return; }
    if (t.classList.contains('ic-stamp-rm')) { await userStamp(t.dataset.id, 'remove', t); return; }
    if (t.id === 'ic-stamp-add-btn') { await userStamp($('ic-stamp-add-sel').value, 'add', t); return; }
    if (t.classList.contains('ic-icon-rm')) { await removeIconFromUser(t.dataset.path, t); return; }
    if (t.id === 'ic-usr-to-gift' && chk) { state.g.to = chk.nickname; showSub('gift'); return; }
    if (t.id === 'ic-thumbs-btn') { await makeThumbsAll(t); return; }
    // アイコン贈呈
    const gp = t.closest('.ic-g-pick');
    if (gp) { state.g.to = gp.dataset.nick; state.g.q = ''; $('ic-g-q').value = ''; renderGiftAll(); return; }
    if (t.id === 'ic-g-change') { state.g.to = ''; renderGiftAll(); return; }
    if (t.id === 'ic-g-mode-new' || t.id === 'ic-g-mode-old') { state.g.mode = t.id === 'ic-g-mode-new' ? 'new' : 'old'; renderGiftAll(); return; }
    if (t.id === 'ic-g-run') { await runGiftOne(t); return; }
    if (t.classList.contains('ic-g-rm')) { await removeGiftIcon(t.dataset.path, t); return; }
    // スタンプまとめて
    const bk = t.closest('.ic-b-kw');
    if (bk) { state.b.kw = bk.dataset.id; state.b.selected.clear(); renderBulk(); return; }
    if (t.id === 'ic-b-mode-add' || t.id === 'ic-b-mode-remove') { state.b.mode = t.id === 'ic-b-mode-add' ? 'add' : 'remove'; renderBulk(); return; }
    if (t.id === 'ic-b-all') {
      const q = state.b.q.trim().toLowerCase();
      (state.users || []).filter(u => (!q || u.nickname.toLowerCase().includes(q)) && bEligible(u)).forEach(u => state.b.selected.add(u.nickname));
      renderBulk(); return;
    }
    if (t.id === 'ic-b-none') { state.b.selected.clear(); renderBulk(); return; }
    if (t.id === 'ic-b-run') { await runBulk(t); return; }
    if (t.id === 'ic-ed-pick-toggle') {
      const wrap = $('ic-ed-picker-wrap');
      wrap.hidden = !wrap.hidden;
      if (!wrap.hidden) mountPicker('ed', $('ic-ed-picker'), (path) => { inImg.value = path; updatePreview(); wrap.hidden = true; }, inImg.value.trim());
      return;
    }
    if (t.classList.contains('ic-bg-choose')) {
      const row = t.closest('.ic-year-row'); const host = row.querySelector('.ic-bg-pick-host');
      if (host.firstChild) { host.innerHTML = ''; return; }
      mountPicker('bg' + row.dataset.year, host, async (path) => {
        row.querySelector('.ic-bg-input').value = path;
        await saveBackground(row, row.querySelector('.ic-bg-save'));
      }, row.querySelector('.ic-bg-input').value);
      return;
    }
    if (t.id === 'ic-bg-pick-cancel') { state.pendingBg = null; renderSeason(); return; }
    if (t.classList.contains('ic-bg-pick')) { await pickBackground(Number(t.dataset.year)); return; }
    if (t.classList.contains('ic-pt-btn')) { await adjustPoint(t.dataset.mode, t); return; }

    const subBtn = t.closest('.ic-subnav [data-sub]');
    if (subBtn) { showSub(subBtn.dataset.sub); if (subBtn.dataset.sub === 'users') showUserList(); return; }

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
    if (t.id === 'ic-g-file') {
      const f = t.files[0];
      if (!f) { state.g.file = null; state.g.dataUrl = ''; renderGiftAll(); return; }
      try { iconAutoPath(f); state.g.file = f; state.g.dataUrl = await readAsDataUrl(f); setStatus($('ic-g-status'), ''); }
      catch (err) { state.g.file = null; state.g.dataUrl = ''; t.value = ''; setStatus($('ic-g-status'), '❌ ' + errMsg(err), 'error'); }
      renderGiftAll(); return;
    }
    if (t.id === 'ic-ev-file' && t.files[0]) {
      const f = t.files[0]; t.value = '';
      const stEl = $('ic-ev-up-status'); setStatus(stEl, `⏳ ${f.name} をアップロード中...`);
      try {
        const path = await uploadOne(f, 'goods', false);
        if (state.ev.pickIdx >= 0) { state.ev.draft.items[state.ev.pickIdx].img = path; state.ev.pickIdx = -1; }
        loadImages(true); renderEvEditor();
      } catch (err) { setStatus(stEl, '❌ ' + errMsg(err), 'error'); }
      return;
    }
    if (t.id === 'ic-chk-year' && chk) { chk.year = Number(t.value); renderCheck(); return; }
    if (t.id === 'ic-m-month') { if (/^\d{4}-\d{2}$/.test(t.value)) { state.m.month = t.value; resetMemberChecks(); renderMember(); } return; }
    if (t.classList.contains('ic-m-chk')) { if (t.checked) state.m.checked.add(t.dataset.nick); else state.m.checked.delete(t.dataset.nick); renderMember(); return; }
    if (t.classList.contains('ic-b-chk')) {
      if (t.checked) state.b.selected.add(t.dataset.nick); else state.b.selected.delete(t.dataset.nick);
      renderBulk(); return;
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
  // 軽い画像が無いときは、元の画像に切り替える
  root.addEventListener('error', (e) => {
    const t = e.target;
    if (t && t.tagName === 'IMG' && t.dataset.orig && !t.dataset.fb) { t.dataset.fb = '1'; t.src = t.dataset.orig; }
  }, true);
  $('ic-img-filter').addEventListener('input', renderImages);
  $('ic-stamp-filter').addEventListener('input', renderKeywords);
  $('ic-stamp-season').addEventListener('change', (e) => { state.seasonFilter = e.target.value; renderKeywords(); });
  root.addEventListener('input', (e) => {
    const t = e.target;
    if (t.classList.contains('ic-picker-q')) { const id = t.closest('.ic-picker').dataset.picker; pickers[id].q = t.value; renderPickerGrid(id); }
    if (t.classList.contains('ic-ev-iname')) state.ev.draft.items[Number(t.dataset.i)].name = t.value;
    if (t.classList.contains('ic-ev-icost')) state.ev.draft.items[Number(t.dataset.i)].cost = t.value === '' ? 0 : Number(t.value);
    if (t.id === 'ic-m-q') { state.m.q = t.value; renderMember(); }
    if (t.id === 'ic-g-q') { state.g.q = t.value; renderGiftAll(); }
    if (t.id === 'ic-usr-q') renderUserList();
    if (t.id === 'ic-b-q') { state.b.q = t.value; renderBulk(); }
    if (t.id === 'ic-b-kq') { state.b.kq = t.value; renderBulk(); }
  });

  return {
    // 下のメニューから呼ばれる：group = users / gift / stamps / card
    show(group) {
      const defaults = { goods: 'goodsedit', users: 'users', gift: 'gift', stamps: 'stamps', card: 'season' };
      showSub(state.lastSub[group] || defaults[group]);
      loadImages();
    }
  };
}
