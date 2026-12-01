// 前台與後台共用：呼叫 Apps Script、讀檔、建立 DOM（一律 textContent，不拼 HTML）。
(function () {
  const SEASONS = ['春季號', '夏季號', '秋季號', '冬季號'];
  const CATEGORIES = [
    '焦點快訊（重大賽事戰報、大賽報導）',
    '橋海漫遊（人物專訪、歷史回顧、交流故事、文藝隨筆）',
    '橋藝教室（牌理教學、Bridge Master 解析、叫牌制度研討）',
    '橋訊公告（協會會務、賽程資訊、榜單公文）',
    '讀者心得（參賽感想、社團交流感言）',
  ];
  const MAX_FILE_BYTES = 25 * 1024 * 1024;

  async function call(action, payload, session) {
    const url = (window.APP_CONFIG && window.APP_CONFIG.API_URL || '').trim();
    if (!url) throw new Error('尚未設定後端網址（assets/config.js 的 API_URL）。');
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        body: JSON.stringify({ action: action, payload: payload || {}, session: session || '' }),
      });
    } catch (err) {
      throw new Error('連線失敗，請檢查網路後再試一次。');
    }
    let data;
    try {
      data = await res.json();
    } catch (err) {
      throw new Error('伺服器回應格式錯誤（HTTP ' + res.status + '），請稍後再試。');
    }
    if (!data.ok) {
      const e = new Error(data.error || '發生未知錯誤。');
      e.code = data.code || '';
      throw e;
    }
    return data.data;
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
      reader.onerror = () => reject(new Error('讀取檔案失敗：' + file.name));
      reader.readAsDataURL(file);
    });
  }

  function h(tag, attrs) {
    const el = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => {
      if (v === null || v === undefined || v === false) return;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    });
    for (let i = 2; i < arguments.length; i++) {
      const c = arguments[i];
      (Array.isArray(c) ? c : [c]).forEach(x => {
        if (x === null || x === undefined || x === false) return;
        el.appendChild(typeof x === 'string' || typeof x === 'number' ? document.createTextNode(String(x)) : x);
      });
    }
    return el;
  }

  function loadScript(src) {
    if (document.querySelector('script[src="' + src + '"]')) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('載入元件失敗，請檢查網路'));
      document.head.appendChild(s);
    });
  }

  /** 按鈕進入忙碌狀態，回傳還原函式。 */
  function busy(btn, label) {
    const original = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = '';
    btn.append(h('span', { class: 'spinner', 'aria-hidden': 'true' }), ' ' + (label || '處理中…'));
    return () => { btn.innerHTML = original; btn.disabled = false; };
  }

  function store(kind, key, value) {
    try {
      const s = window[kind];
      if (value === undefined) return s.getItem(key);
      if (value === null) s.removeItem(key);
      else s.setItem(key, value);
    } catch (err) { /* 無痕模式或封鎖儲存時略過 */ }
    return null;
  }

  window.BM = { SEASONS, CATEGORIES, MAX_FILE_BYTES, call, fileToBase64, h, loadScript, busy, store };
})();
