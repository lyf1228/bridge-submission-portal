// 編輯後台：登入後五個頁籤，資料全部經由 Apps Script 讀寫。
(function () {
  const { SEASONS, call, fileToBase64, h, busy, store } = window.BM;
  const $ = id => document.getElementById(id);

  const SUPPLEMENT_CATEGORIES = ['賽程表', '公告公文', '活動花絮照片', '臨時插圖', '其他'];
  const SEASON_THEMES = {
    '春季號': { label: '嫩綠活力', maple: '#4C8C4A', dark: '#6FA85C', amber: '#A9D18E', bg: '#F5FAF2' },
    '夏季號': { label: '海洋晴空藍', maple: '#0E7FBF', dark: '#2E6E8E', amber: '#7FD1E8', bg: '#F0FAFE' },
    '秋季號': { label: '秋風紅楓葉', maple: '#BA181B', dark: '#9E2A2B', amber: '#D4A373', bg: '#FAF8F5' },
    '冬季號': { label: '冷冽銀白', maple: '#5B6B73', dark: '#48555C', amber: '#C8D0D4', bg: '#F7F9FA' },
  };
  const TABS = ['overview', 'ai', 'issue', 'doc', 'publish'];

  const state = {
    session: store('sessionStorage', 'bm_session') || '',
    user: store('sessionStorage', 'bm_user') || '',
    status: null,
    issue: { year: null, season: null, docId: '', docUrl: '' },
    subs: [],
    sups: [],
    edits: {},
    aiKey: '',
    filters: { year: '全部', season: '全部', supYear: '全部', supSeason: '全部' },
    columns: '單欄',
    preview: null,
    previewError: '',
    lastDoc: null,
    publishUrl: '',
    tab: 'overview',
  };

  const put = (el, ...items) => el.replaceChildren(...items.filter(x => x !== null && x !== undefined && x !== false));
  const keyOf = s => s.submitted_at + '|' + s.submitter_name + '|' + s.title;
  const keyObj = s => ({ submitted_at: s.submitted_at, submitter_name: s.submitter_name, title: s.title });
  const short = cat => String(cat || '').split('（')[0];
  const link = (href, text) => h('a', { href, target: '_blank', rel: 'noopener', text });

  async function api(action, payload) {
    try {
      return await call(action, payload, state.session);
    } catch (err) {
      if (err.code === 'AUTH') showLogin(err.message);
      throw err;
    }
  }

  function showError(msg) {
    $('appError').hidden = !msg;
    $('appError').textContent = msg ? '⚠️ ' + msg : '';
  }

  /** 按鈕動作的共用包裝：轉圈、錯誤訊息、完成後重畫。 */
  async function act(btn, label, fn) {
    const done = busy(btn, label);
    showError('');
    try {
      await fn();
    } catch (err) {
      if (err.code !== 'AUTH') showError(err.message);
    } finally {
      done();
    }
  }

  // ================================================================ 登入
  function showLogin(message) {
    state.session = '';
    store('sessionStorage', 'bm_session', null);
    $('appView').hidden = true;
    $('who').hidden = true;
    $('loginView').hidden = false;
    $('loginError').hidden = !message;
    $('loginError').textContent = message || '';
    $('username').focus();
  }

  $('loginForm').addEventListener('submit', async ev => {
    ev.preventDefault();
    const done = busy($('loginBtn'), '登入中…');
    $('loginError').hidden = true;
    try {
      const r = await call('login', { username: $('username').value.trim(), password: $('password').value });
      state.session = r.session;
      state.user = r.username;
      store('sessionStorage', 'bm_session', r.session);
      store('sessionStorage', 'bm_user', r.username);
      $('password').value = '';
      enterApp();
    } catch (err) {
      $('loginError').hidden = false;
      $('loginError').textContent = '⚠️ ' + err.message;
    } finally {
      done();
    }
  });

  $('logoutBtn').addEventListener('click', async () => {
    try { await call('logout', {}, state.session); } catch (err) { /* 已逾時也沒關係 */ }
    showLogin('');
  });

  async function enterApp() {
    $('loginView').hidden = true;
    $('appView').hidden = false;
    $('who').hidden = false;
    $('whoName').textContent = '已登入：' + state.user;
    selectTab(TABS.indexOf(location.hash.slice(1)) >= 0 ? location.hash.slice(1) : 'overview');
    await loadAll();
  }

  async function loadAll() {
    $('loading').hidden = false;
    showError('');
    try {
      const [status, issue, subs, sups] = await Promise.all([
        api('status'), api('get_issue'), api('list_submissions'), api('list_supplements'),
      ]);
      state.status = status;
      state.issue = issue;
      state.subs = subs.items;
      state.sups = sups.items;
      if (!state.subs.some(s => keyOf(s) === state.aiKey)) state.aiKey = state.subs.length ? keyOf(state.subs[0]) : '';
      applyTheme();
      renderAll();
      if (state.tab === 'doc') loadPreview();
    } catch (err) {
      if (err.code !== 'AUTH') showError(err.message);
    } finally {
      $('loading').hidden = true;
    }
  }

  function applyTheme() {
    const t = SEASON_THEMES[state.issue.season] || SEASON_THEMES['秋季號'];
    const root = document.documentElement.style;
    root.setProperty('--maple', t.maple);
    root.setProperty('--maple-dark', t.dark);
    root.setProperty('--amber', t.amber);
    root.setProperty('--parchment', t.bg);
  }

  // ================================================================ 頁籤
  document.querySelectorAll('.tab').forEach(btn => btn.addEventListener('click', () => {
    selectTab(btn.dataset.tab);
    history.replaceState(null, '', '#' + btn.dataset.tab);
  }));

  function selectTab(name) {
    state.tab = name;
    document.querySelectorAll('.tab').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === name)));
    TABS.forEach(t => { $('panel-' + t).hidden = t !== name; });
    if (name === 'doc' && state.status) loadPreview();
  }

  function renderAll() {
    renderChips();
    renderOverview();
    renderAi();
    renderIssue();
    renderDoc();
    renderPublish();
  }

  function renderChips() {
    const s = state.status;
    const chip = (ok, text) => h('span', { class: ok ? 'chip' : 'chip off', text });
    $('chips').replaceChildren(
      chip(s.drive, s.drive ? 'Google Drive 已連線' : 'Google Drive 無法存取'),
      chip(s.sheet, s.sheet ? 'Google 試算表 已連線' : 'Google 試算表 未設定'),
      chip(s.mail.length, s.mail.length ? '通知信寄至 ' + s.mail.join('、') : '通知信 未設定'),
      chip(s.ai, s.ai ? 'AI 校對（' + s.ai + '）' : 'AI 校對 未設定'),
      chip(s.github, s.github ? 'GitHub 發布：' + s.github : 'GitHub 發布 未設定'),
      chip(s.columns, s.columns ? '雙欄排版 可用' : '雙欄排版 未啟用'));
  }

  function filterSelect(label, options, value, onChange) {
    const sel = h('select', { onchange: e => onChange(e.target.value) },
      options.map(o => h('option', { value: o, text: o, selected: o === value })));
    return h('div', { class: 'field' }, h('label', {}, label, sel));
  }

  function seasonRadios(name, value, onChange) {
    return h('div', { class: 'choices', role: 'radiogroup' }, SEASONS.map(s =>
      h('label', {}, h('input', { type: 'radio', name, value: s, checked: s === value, onchange: () => onChange(s) }), ' ' + s)));
  }

  function table(headers, rows) {
    return h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, headers.map(x => h('th', { text: x })))),
      h('tbody', {}, rows.map(r => h('tr', {}, r.map(c =>
        c && c.nodeType ? h('td', {}, c) : h('td', { class: typeof c === 'number' ? 'num' : null, text: String(c === undefined ? '' : c) })))))));
  }

  // ================================================================ 📋 投稿總覽
  function renderOverview() {
    const panel = $('panel-overview');
    const subs = state.subs;
    const years = Array.from(new Set(subs.map(s => String(s.year)).filter(Boolean))).sort().reverse();
    const f = state.filters;
    const filtered = subs.filter(s => (f.year === '全部' || String(s.year) === f.year) &&
      (f.season === '全部' || s.season === f.season));

    const refresh = h('button', { type: 'button', class: 'btn quiet', text: '🔄 重新整理' });
    refresh.addEventListener('click', () => act(refresh, '重新整理中…', loadAll));

    const cards = filtered.map(s => h('details', { class: 'sub-card' },
      h('summary', { text: '《' + (s.title || '(無標題)') + '》— ' + s.submitter_name + '　[' + s.year + ' ' + s.season + ']' }),
      h('div', { class: 'body' },
        h('p', { class: 'meta-line' }, '投稿人：' + s.submitter_name + '　|　Email：' + s.email + '　|　收稿：' + s.submitted_at),
        h('p', { class: 'meta-line', text: '建議單元：' + s.category }),
        s.content_mode ? h('p', { class: 'meta-line', text: '內文輸入方式：' + s.content_mode }) : null,
        s.drive_folder_url ? h('p', { class: 'meta-line' }, '📁 ', link(s.drive_folder_url, '開啟這篇投稿的 Google Drive 資料夾（原稿、原照）')) : null,
        h('h4', { text: '📄 文章內文' }),
        h('div', { class: 'article', text: s.content }),
        copyButton(s.content),
        s.photos.length ? h('h4', { text: '🖼️ 照片與圖說' }) : null,
        s.photos.length ? h('ol', {}, s.photos.map(p =>
          h('li', {}, (p.caption || '（未填）') + '　', p.filename ? h('span', { class: 'mono', text: p.filename }) : null))) : null,
        s.photos.length ? h('p', { text: '印刷級原照在上方 Drive 資料夾，也夾帶在寄給編輯部的投稿通知信裡。' }) : null,
        s.original_document ? h('p', { text: '原始文檔：' + s.original_document + '（在 Drive 資料夾裡）' }) : null)));

    put(panel, 
      h('h2', { class: 'page-title', text: '🗂️ 後台審稿管理總覽' }),
      h('div', { class: 'actions' }, h('span', { text: '資料來源：Google 試算表' }), refresh),
      subs.length ? h('div', { class: 'row', style: 'margin-top:0.8rem' },
        filterSelect('依年份篩選', ['全部'].concat(years), f.year, v => { f.year = v; renderOverview(); }),
        filterSelect('依季別篩選', ['全部'].concat(SEASONS), f.season, v => { f.season = v; renderOverview(); })) : null,
      subs.length ? h('p', { text: '符合條件的投稿：' + filtered.length + ' 筆' }) : h('div', { class: 'note plain', text: '目前尚無任何投稿。' }),
      subs.length ? table(['投稿時間', '期別', '投稿人', 'Email', '文章標題', '建議分類', '照片數'],
        filtered.map(s => [s.submitted_at, s.year + ' ' + s.season, s.submitter_name, s.email, s.title, short(s.category), s.photo_count])) : null,
      h('div', {}, cards));
  }

  function copyButton(text) {
    const btn = h('button', { type: 'button', class: 'btn quiet', text: '📋 複製內文' });
    btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(text);
        btn.textContent = '✅ 已複製';
      } catch (err) {
        btn.textContent = '複製失敗，請手動選取';
      }
      setTimeout(() => { btn.textContent = '📋 複製內文'; }, 2000);
    });
    return h('div', { class: 'actions' }, btn);
  }

  // ================================================================ 🤖 AI 校對與審稿
  function replaceItem(item) {
    const i = state.subs.findIndex(s => keyOf(s) === keyOf(item));
    if (i >= 0) state.subs[i] = item;
  }

  function renderAi() {
    const panel = $('panel-ai');
    const intro = [
      h('h2', { class: 'page-title', text: '🤖 AI 校對與審稿' }),
      h('p', { class: 'lede', text: '新投稿送出後，系統已在背景自動用 AI 校對一次（投稿者不會看到這個過程）。' +
        '這裡可以檢視校對結果、直接修改定稿，確認後一鍵寄給編輯部存查（不會直接寄給投稿者本人）。' }),
      state.status.ai ? null : h('div', { class: 'note', text: '尚未設定 Claude API 金鑰（指令碼屬性 ANTHROPIC_API_KEY），AI 校對功能目前關閉。' }),
    ];
    if (!state.subs.length) {
      put(panel, ...intro, h('div', { class: 'note plain', text: '目前尚無任何投稿。' }));
      return;
    }
    const s = state.subs.find(x => keyOf(x) === state.aiKey) || state.subs[0];
    const status = s.ai_status || '未執行';
    const select = h('select', { id: 'aiSelect', onchange: e => { state.aiKey = e.target.value; renderAi(); } },
      state.subs.map(x => h('option', {
        value: keyOf(x), selected: keyOf(x) === keyOf(s),
        text: x.year + x.season + '《' + (x.title || '(無標題)') + '》— ' + x.submitter_name +
          '　｜校對：' + (x.ai_status || '未執行') + (x.notified ? '　✅已寄編輯部' : ''),
      })));

    const parts = intro.concat([
      h('div', { class: 'field' }, h('label', { for: 'aiSelect', text: '選擇要審稿的投稿' }), select),
      h('p', { text: '投稿人：' + s.submitter_name + '　|　Email：' + s.email + '　|　期別：' + s.year + ' ' + s.season + '　|　收稿：' + s.submitted_at }),
    ]);

    if (status !== '已完成') {
      const run = h('button', { type: 'button', class: 'btn', text: '🤖 立即執行 AI 校對', disabled: !state.status.ai });
      run.addEventListener('click', () => act(run, 'AI 校對中（長文約需一分鐘）…', async () => {
        const r = await api('run_proofread', { row: s.row, key: keyObj(s) });
        replaceItem(r.item);
        delete state.edits[keyOf(s)];
        renderAi();
      }));
      parts.push(h('div', { class: 'note', text: 'AI 校對狀態：' + status }), h('div', { class: 'actions' }, run));
      put(panel, ...parts);
      return;
    }

    const k = keyOf(s);
    if (!(k in state.edits)) state.edits[k] = s.ai_corrected_content || s.content;
    const edited = h('textarea', { id: 'aiEdited', rows: '16' });
    edited.value = state.edits[k];
    edited.addEventListener('input', () => { state.edits[k] = edited.value; });

    const send = h('button', { type: 'button', class: 'btn', disabled: !state.status.mail.length,
      text: s.notified ? '📧 重新寄送定稿給編輯部' : '📧 確認定稿並寄給編輯部' });
    send.addEventListener('click', () => act(send, '寄送中…', async () => {
      const r = await api('send_final', { row: s.row, key: keyObj(s), final_text: state.edits[k] });
      replaceItem(r.item);
      renderAi();
    }));

    parts.push(
      s.ai_folder_url ? h('p', {}, '📁 ', link(s.ai_folder_url, '開啟這篇的 AI 校正 Drive 資料夾（含修訂對照表文件）')) : null,
      h('h4', { text: '📝 雙欄對照（左：原始稿／右：AI 校對稿，可直接修改右側再送出）' }),
      h('div', { class: 'two-col' },
        h('div', { class: 'field' }, h('label', { for: 'aiOrig', text: '原始內文' }),
          (() => { const t = h('textarea', { id: 'aiOrig', rows: '16', readonly: true }); t.value = s.content; return t; })()),
        h('div', { class: 'field' }, h('label', { for: 'aiEdited', text: 'AI 校對後（可編輯確認）' }), edited)),
      s.ai_revisions.length ? h('h4', { text: '🔍 修訂對照表（' + s.ai_revisions.length + ' 處）' }) : null,
      s.ai_revisions.length
        ? table(['原句', '修訂句', '修正理由'], s.ai_revisions.map(r => [r.original, r.revised, r.reason]))
        : h('p', { text: '本篇 AI 校對未發現需要修訂之處。' }),
      s.notified ? h('div', { class: 'note ok', text: '✅ 已於 ' + s.notified + ' 將定稿寄給編輯部存查' }) : null,
      h('div', { class: 'actions' }, send),
      state.status.mail.length ? null : h('p', { text: '尚未設定編輯部收件人（指令碼屬性 MAIL_RECIPIENTS），暫時無法寄送定稿信。' }));
    put(panel, ...parts);
  }

  // ================================================================ 🗓️ 期刊期別與補充資料
  function renderIssue() {
    const panel = $('panel-issue');
    const cur = { year: state.issue.year || new Date().getFullYear(), season: state.issue.season || '秋季號' };
    const pick = { year: cur.year, season: cur.season };

    const preview = h('div', { class: 'note plain' });
    const drawPreview = () => {
      const t = SEASON_THEMES[pick.season];
      preview.replaceChildren('當季主題色預覽：' + t.label,
        h('span', { class: 'swatches' }, [t.maple, t.dark, t.amber].map(c => h('span', { style: 'background:' + c }))));
    };
    drawPreview();

    const yearInput = h('input', { id: 'issueYear', type: 'number', min: '2000', max: '2100', value: String(pick.year) });
    yearInput.addEventListener('input', () => { pick.year = Number(yearInput.value); });
    const save = h('button', { type: 'button', class: 'btn', text: '💾 設為本期作業期別' });
    save.addEventListener('click', () => act(save, '儲存中…', async () => {
      state.issue = await api('set_issue', { year: pick.year, season: pick.season });
      state.preview = null;
      applyTheme();
      renderAll();
      $('issueSaved').hidden = false;
    }));

    // 補充資料上傳
    const sup = { year: pick.year, season: pick.season };
    const supYear = h('input', { id: 'supYear', type: 'number', min: '2000', max: '2100', value: String(sup.year) });
    supYear.addEventListener('input', () => { sup.year = Number(supYear.value); });
    const supCat = h('select', { id: 'supCat' }, SUPPLEMENT_CATEGORIES.map(c => h('option', { value: c, text: c })));
    const supDesc = h('input', { id: 'supDesc', type: 'text', maxlength: '500', placeholder: '例：2026 秋季賽 A 組對戰表' });
    const supFiles = h('input', { id: 'supFiles', type: 'file', multiple: true, accept: '.pdf,.docx,.png,.jpg,.jpeg' });
    const supMsg = h('div', { class: 'status-line', 'aria-live': 'polite' });
    const upload = h('button', { type: 'button', class: 'btn', text: '⬆️ 上傳補充資料' });
    upload.addEventListener('click', () => {
      const files = Array.from(supFiles.files);
      if (!files.length) { showError('請至少選擇一個檔案。'); return; }
      act(upload, '上傳中…', async () => {
        for (let i = 0; i < files.length; i++) {
          supMsg.textContent = '正在上傳 ' + (i + 1) + ' / ' + files.length + '：' + files[i].name;
          const rec = await api('upload_supplement', {
            year: sup.year, season: sup.season, category: supCat.value, description: supDesc.value.trim(),
            name: files[i].name, mime: files[i].type || 'application/octet-stream', dataB64: await fileToBase64(files[i]),
          });
          state.sups.unshift(rec);
        }
        state.preview = null;
        renderIssue();
        $('supDone').hidden = false;
        $('supDone').textContent = '✅ 已上傳 ' + files.length + ' 個檔案，並同步 Google Drive／試算表';
      });
    });

    // 已上傳清單
    const f = state.filters;
    const years = Array.from(new Set(state.sups.map(s => String(s.year)).filter(Boolean))).sort().reverse();
    const list = state.sups.filter(s => (f.supYear === '全部' || String(s.year) === f.supYear) &&
      (f.supSeason === '全部' || s.season === f.supSeason));

    put(panel, 
      h('h2', { class: 'page-title', text: '🗓️ 期刊期別與補充資料' }),
      h('p', { class: 'lede', text: '設定編輯部目前製作中的期別（後台介面會套用當季主題色），並上傳賽程表、公告公文、活動花絮照片、臨時插圖等——這些不會出現在讀者投稿表單。' }),
      h('div', { class: 'card' },
        h('h3', { text: '本期期別' }),
        h('div', { class: 'row' },
          h('div', { class: 'field' }, h('label', { for: 'issueYear', text: '西元年份' }), yearInput),
          h('div', { class: 'field' }, h('span', { class: 'label', text: '刊物季別' }),
            seasonRadios('issueSeason', pick.season, s => { pick.season = s; drawPreview(); }))),
        preview,
        h('div', { class: 'actions' }, save),
        h('div', { class: 'note ok', id: 'issueSaved', hidden: true, text: '✅ 已儲存（已同步 Google 試算表，全體編輯共用）' })),
      h('div', { class: 'card' },
        h('h3', { text: '📎 上傳補充資料' }),
        h('div', { class: 'row' },
          h('div', { class: 'field' }, h('label', { for: 'supYear', text: '所屬年份' }), supYear),
          h('div', { class: 'field' }, h('span', { class: 'label', text: '所屬季別' }),
            seasonRadios('supSeason', sup.season, s => { sup.season = s; }))),
        h('div', { class: 'field' }, h('label', { for: 'supCat', text: '資料類別' }), supCat),
        h('div', { class: 'field' }, h('label', { for: 'supDesc', text: '說明／圖說（選填）' }), supDesc),
        h('div', { class: 'field' }, h('label', { for: 'supFiles', text: '選擇檔案（可多個，PDF／DOCX／PNG／JPG／JPEG）' }), supFiles),
        h('div', { class: 'actions' }, upload),
        supMsg,
        h('div', { class: 'note ok', id: 'supDone', hidden: true })),
      h('h3', { text: '📚 已上傳的補充資料', style: 'margin:1.2rem 0 0.4rem' }),
      state.sups.length ? h('div', { class: 'row' },
        filterSelect('依年份篩選', ['全部'].concat(years), f.supYear, v => { f.supYear = v; renderIssue(); }),
        filterSelect('依季別篩選', ['全部'].concat(SEASONS), f.supSeason, v => { f.supSeason = v; renderIssue(); })) : null,
      list.length
        ? table(['上傳時間', '期別', '類別', '檔名', '說明'], list.map(s => [
          s.uploaded_at, s.year + ' ' + s.season, s.category,
          s.drive_url ? link(s.drive_url, s.filename) : s.filename, s.description]))
        : h('div', { class: 'note plain', text: '目前沒有符合條件的補充資料。' }));
  }

  // ================================================================ 📰 生成本期文件
  async function loadPreview() {
    if (state.preview || !state.issue.year) return;
    state.previewError = '';
    try {
      state.preview = await api('issue_preview', {});
    } catch (err) {
      state.previewError = err.message;
    }
    renderDoc();
  }

  function renderDoc() {
    const panel = $('panel-doc');
    const issue = state.issue;
    const head = [
      h('h2', { class: 'page-title', text: '📰 一鍵生成本期文件' }),
      issue.year
        ? h('p', { class: 'lede', text: '目前作業期別：' + issue.year + ' ' + issue.season + '（可在「期刊期別與補充資料」頁籤修改）' })
        : h('div', { class: 'note', text: '請先到「期刊期別與補充資料」設定本期作業期別。' }),
    ];
    if (!issue.year) { put(panel, ...head); return; }

    const radios = h('div', { class: 'choices', role: 'radiogroup' }, ['單欄', '雙欄'].map(c =>
      h('label', {}, h('input', { type: 'radio', name: 'columns', value: c, checked: state.columns === c,
        onchange: () => { state.columns = c; renderDoc(); } }), ' ' + c)));

    const p = state.preview;
    const total = p ? p.sections.reduce((n, sec) => n + sec.articles.length, 0) : 0;
    let previewBox;
    if (state.previewError) previewBox = h('div', { class: 'note', text: state.previewError });
    else if (!p) previewBox = h('p', { text: '內容整理中…' });
    else if (!total) previewBox = h('div', { class: 'note plain', text: issue.year + ' ' + issue.season + ' 目前沒有可收錄的投稿或補充資料。' });
    else {
      previewBox = h('ul', { class: 'section-list' }, p.sections.filter(sec => sec.articles.length).map(sec =>
        h('li', {}, h('b', { text: '【' + sec.heading + '】' }), '　（' + sec.articles.length + ' 篇）',
          h('ul', {}, sec.articles.map(a => h('li', {
            text: a.title + (a.author ? '　— ' + a.author : '') + (a.used_ai ? '　🤖已校對定稿' : ''),
          }))))));
    }

    const gen = h('button', { type: 'button', class: 'btn', text: '🚀 產生本期 Google 文件', disabled: !p || !total || !state.status.drive });
    gen.addEventListener('click', () => act(gen, '正在生成 Google 文件（排版＋嵌入圖片，可能需要 1 分鐘以上）…', async () => {
      const r = await api('generate_doc', { columns: state.columns === '雙欄' ? 2 : 1 });
      state.lastDoc = r;
      state.issue.docId = r.docId;
      state.issue.docUrl = r.docUrl;
      renderDoc();
      renderPublish();
    }));

    const reload = h('button', { type: 'button', class: 'btn quiet', text: '🔄 重新整理預覽' });
    reload.addEventListener('click', () => { state.preview = null; renderDoc(); loadPreview(); });

    put(panel, 
      ...head,
      h('div', { class: 'field' }, h('span', { class: 'label', text: '內文排版' }), radios),
      state.columns === '雙欄' && !state.status.columns
        ? h('div', { class: 'note', text: '雙欄需要 Apps Script 專案啟用「Google Docs API」進階服務，沒啟用時會自動退回單欄（不影響文件產出）。' }) : null,
      h('div', { class: 'actions', style: 'margin-top:0.6rem' }, h('h3', { text: '本期收錄內容預覽' }), reload),
      previewBox,
      h('div', { class: 'actions', style: 'margin-top:1rem' }, gen),
      state.lastDoc ? h('div', { class: 'note ok', text: '✅ 已生成（' + state.lastDoc.columnStatus + '）' +
        (state.lastDoc.columnError ? '。雙欄設定訊息：' + state.lastDoc.columnError : '') }) : null,
      issue.docUrl ? h('p', {}, '📄 ', link(issue.docUrl, '開啟本期 Google 文件（可繼續編輯，也可「檔案 → 下載」成 Word／PDF）')) : null);
  }

  // ================================================================ 🚀 發布電子書
  function renderPublish() {
    const panel = $('panel-publish');
    const issue = state.issue;
    const parts = [h('h2', { class: 'page-title', text: '🚀 發布到 GitHub ＋ 3D 電子書' })];
    if (!issue.docId) {
      parts.push(h('div', { class: 'note plain', text: '請先到「生成本期文件」產生本期 Google 文件，才能發布。' }));
      put(panel, ...parts);
      return;
    }
    const btn = h('button', { type: 'button', class: 'btn', text: '🚀 發布本期到 GitHub Pages', disabled: !state.status.github });
    btn.addEventListener('click', () => act(btn, '匯出 PDF、推送到 GitHub、產生 3D 翻頁電子書…', async () => {
      state.publishUrl = (await api('publish', {})).url;
      renderPublish();
    }));
    parts.push(
      h('p', {}, '本期文件：', link(issue.docUrl, issue.year + ' ' + issue.season + ' Google 文件')),
      state.status.github ? null : h('div', { class: 'note', text: '尚未設定 GitHub（指令碼屬性 GITHUB_TOKEN / GITHUB_REPO），發布功能目前關閉。' }),
      h('div', { class: 'actions' }, btn),
      state.publishUrl ? h('div', { class: 'note ok' }, '✅ 已發布！🔗 ', link(state.publishUrl, '開啟 3D 翻頁電子書'),
        h('br'), h('span', { class: 'mono', text: state.publishUrl }),
        h('br'), '（GitHub Pages 剛更新時可能要等幾分鐘才看得到新內容）') : null,
      h('hr', { style: 'border:none;border-top:1px solid var(--line);margin:1.4rem 0' }),
      h('p', { text: '要讓共同主編一起管理發行版 repo：到 GitHub 該 repo → Settings → Collaborators → Add people → 輸入對方的 GitHub 帳號 → 送出邀請。' }));
    put(panel, ...parts);
  }

  // ================================================================ 啟動
  if (state.session) enterApp();
  else showLogin('');
})();
