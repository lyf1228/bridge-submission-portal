/**
 * 中橋季刊投稿系統 — Apps Script 後端
 * ===========================================================================
 * GitHub Pages 新版（docs/ 網頁）的全部後端都在這裡：投稿收件、Google 試算表、
 * Drive、Gmail 通知、AI 校對（Claude API）、生成 Google 文件、發布到 GitHub Pages。
 * 同時保留舊 Streamlit 版用到的三個動作（上傳檔案／create_doc／export_pdf），
 * 搬家期間兩個版本可以並存、共用同一份試算表與 Drive。
 *
 * 本檔「不含任何密碼或金鑰」——全部放在專案設定 →「指令碼屬性」：
 *   SHEET_ID            投稿總表試算表 ID
 *   ROOT_FOLDER_ID      Drive 收件根資料夾 ID（未設定時用下面的預設值）
 *   ADMIN_USERNAME      後台帳號
 *   ADMIN_PASSWORD      後台密碼
 *   MAIL_RECIPIENTS     編輯部收件人，逗號分隔
 *   ANTHROPIC_API_KEY   Claude API 金鑰（AI 校對）
 *   ANTHROPIC_MODEL     選填，預設 claude-sonnet-5
 *   GITHUB_TOKEN        GitHub Personal Access Token（發布電子書）
 *   GITHUB_REPO         發行版 repo，例：lyf1228/bridge-magazine-archive
 *   LEGACY_TOKEN        舊 Streamlit 版的通關密語（不用舊版可不填）
 *
 * 部署：部署 → 管理部署作業 → 編輯 → 版本「新版本」→ 部署（網址不變）。
 * 若要用「雙欄」排版：左側「服務」＋ → Google Docs API（ID 維持 Docs）。
 * ===========================================================================
 */

const DEFAULT_ROOT_FOLDER_ID = '1EoO3z1L0lz6MgryLPeJby_GRPHMHvO-R';
const DEFAULT_MODEL = 'claude-sonnet-5';
const ANTHROPIC_VERSION = '2026-10-21';
const TZ = 'Asia/Taipei';

const SEASONS = ['春季號', '夏季號', '秋季號', '冬季號'];
const SEASON_KEY = { '春季號': '春', '夏季號': '夏', '秋季號': '秋', '冬季號': '冬' };
const SEASON_EN = { '春季號': 'spring', '夏季號': 'summer', '秋季號': 'autumn', '冬季號': 'winter' };
const SEASON_LABEL = { '春季號': '嫩綠活力', '夏季號': '海洋晴空藍', '秋季號': '秋風紅楓葉', '冬季號': '冷冽銀白' };

const CATEGORIES = [
  '焦點快訊（重大賽事戰報、大賽報導）',
  '橋海漫遊（人物專訪、歷史回顧、交流故事、文藝隨筆）',
  '橋藝教室（牌理教學、Bridge Master 解析、叫牌制度研討）',
  '橋訊公告（協會會務、賽程資訊、榜單公文）',
  '讀者心得（參賽感想、社團交流感言）',
];
const CONTENT_MODES = ['線上直接貼純文字', '上傳文件檔（DOCX / PDF）'];
const SUPPLEMENT_CATEGORIES = ['賽程表', '公告公文', '活動花絮照片', '臨時插圖', '其他'];

const SHEET_HEADERS = [
  '投稿時間', '年份', '季別', '投稿人', 'Email', '文章標題', '建議分類', '內文輸入方式',
  '文章內文', '照片數', '照片圖說', '原始文檔', 'Drive資料夾', '本機資料夾',
  'AI校對狀態', 'AI校正後內文', 'AI修訂對照表', 'AI校正資料夾', '已通知投稿者',
];
const SUPPLEMENT_HEADERS = ['上傳時間', '年份', '季別', '類別', '檔名', '說明', 'Drive連結', '本機資料夾'];
const SETTINGS_HEADERS = ['年份', '季別', '文件ID', '文件連結'];

const IMAGE_EXTS = ['.png', '.jpg', '.jpeg'];
const DOC_EXTS = ['.docx', '.pdf', '.txt'];
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_FILES_PER_SUBMISSION = 30;
const MAX_SUBMISSIONS_PER_HOUR = 60;
const MAIL_ATTACH_LIMIT = 20 * 1024 * 1024;
const CELL_LIMIT = 49000;
const PROOF_CHUNK_CHARS = 800;
const SESSION_SECONDS = 6 * 60 * 60;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

const BACK_COVER_TEMPLATE =
  '本刊由中橋季刊編輯部彙編發行，內容版權為原作者所有，非經同意不得轉載。\n' +
  '投稿與意見信箱：見編輯部公告　｜　{year} {season}\n' +
  'Bridge Magazine Portal · Designed & Developed by LuLu';


// =========================================================================== //
// 入口
// =========================================================================== //
function doGet() {
  return json_({ ok: true, service: 'bridge-magazine portal backend' });
}

function doPost(e) {
  let body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: '請求格式錯誤' });
  }
  if (Object.prototype.hasOwnProperty.call(body, 'token')) return json_(legacy_(body));

  const action = String(body.action || '');
  const payload = body.payload || {};
  try {
    if (PUBLIC_ACTIONS[action]) {
      return json_({ ok: true, data: PUBLIC_ACTIONS[action](payload) });
    }
    if (ADMIN_ACTIONS[action]) {
      const user = requireAdmin_(body.session);
      return json_({ ok: true, data: ADMIN_ACTIONS[action](payload, user, body.session) });
    }
    return json_({ ok: false, error: '未知的動作：' + action });
  } catch (err) {
    return json_({ ok: false, error: errMsg_(err), code: err.code || '' });
  }
}

const PUBLIC_ACTIONS = {
  ping: () => ({ service: 'bridge-magazine portal backend' }),
  submit_start: submitStart_,
  submit_file: submitFile_,
  submit_finish: submitFinish_,
  login: login_,
};

const ADMIN_ACTIONS = {
  logout: (p, user, session) => { cache_().remove('sess_' + session); return {}; },
  status: status_,
  list_submissions: () => ({ items: readSubmissions_() }),
  run_proofread: runProofread_,
  send_final: sendFinal_,
  get_issue: () => getSettings_(),
  set_issue: setIssue_,
  upload_supplement: uploadSupplement_,
  list_supplements: () => ({ items: readSupplements_() }),
  issue_preview: issuePreview_,
  generate_doc: generateDoc_,
  publish: publish_,
};


// =========================================================================== //
// 共用小工具
// =========================================================================== //
function prop_(key, fallback) {
  const v = PropertiesService.getScriptProperties().getProperty(key);
  return v === null || v === undefined || String(v).trim() === '' ? (fallback || '') : String(v).trim();
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function cache_() {
  return CacheService.getScriptCache();
}

function fail_(message, code) {
  const err = new Error(message);
  if (code) err.code = code;
  return err;
}

function errMsg_(err) {
  return err && err.message ? err.message : String(err);
}

function now_() {
  return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss');
}

function stamp_() {
  return Utilities.formatDate(new Date(), TZ, 'yyyyMMdd_HHmmss');
}

function str_(v, max) {
  const s = String(v === null || v === undefined ? '' : v).trim();
  return max ? s.slice(0, max) : s;
}

function extOf_(name) {
  const m = String(name || '').toLowerCase().match(/\.[a-z0-9]+$/);
  return m ? m[0] : '';
}

function safeFileName_(name) {
  return String(name || 'file').replace(/[\\/:*?"<>|\r\n]/g, '_').slice(0, 150) || 'file';
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

/** 試算表寫入值：字串一律加前導撇號，避免被當成公式或自動轉成日期。 */
function cell_(v) {
  if (typeof v === 'number') return v;
  let s = String(v === null || v === undefined ? '' : v);
  if (s === '') return '';
  if (s.length > CELL_LIMIT) s = s.slice(0, CELL_LIMIT) + '…（內容過長已截斷，完整內容見 Drive 資料夾）';
  return "'" + s;
}

function revisionsCell_(revisions) {
  let list = (revisions || []).slice();
  let text = JSON.stringify(list);
  while (text.length > CELL_LIMIT && list.length) {
    list = list.slice(0, Math.floor(list.length * 0.8));
    text = JSON.stringify(list);
  }
  return text;
}


// =========================================================================== //
// Drive
// =========================================================================== //
function root_() {
  return DriveApp.getFolderById(prop_('ROOT_FOLDER_ID', DEFAULT_ROOT_FOLDER_ID));
}

function findOrCreateFolder_(parent, name) {
  const clean = String(name).replace(/[\\/:*?"<>|]/g, '_');
  const it = parent.getFoldersByName(clean);
  return it.hasNext() ? it.next() : parent.createFolder(clean);
}

/** 投稿子資料夾名稱：（前綴）投稿者姓名＿文章標題 */
function driveFolderName_(name, title, prefix) {
  let raw = (prefix || '') + str_(name) + '＿' + str_(title);
  raw = raw.replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, ' ');
  raw = raw.replace(/^[ ＿_]+|[ ＿_]+$/g, '');
  return raw.slice(0, 120) || '未命名投稿';
}

function folderIdFromUrl_(url) {
  const m = String(url || '').match(/\/folders\/([a-zA-Z0-9_-]+)/);
  return m ? m[1] : '';
}

function fileIdFromUrl_(url) {
  const m = String(url || '').match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  return m ? m[1] : '';
}


// =========================================================================== //
// 試算表
// =========================================================================== //
function ss_() {
  const id = prop_('SHEET_ID');
  if (!id) throw fail_('尚未設定指令碼屬性 SHEET_ID');
  return SpreadsheetApp.openById(id);
}

function ensureHeaders_(sheet, headers) {
  const lastCol = sheet.getLastColumn();
  let existing = [];
  if (sheet.getLastRow() >= 1 && lastCol >= 1) {
    existing = sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
    while (existing.length && existing[existing.length - 1] === '') existing.pop();
  }
  if (!existing.length) {
    if (sheet.getMaxColumns() < headers.length) {
      sheet.insertColumnsAfter(sheet.getMaxColumns(), headers.length - sheet.getMaxColumns());
    }
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    return;
  }
  const isPrefix = existing.length < headers.length &&
    existing.every((h, i) => h === headers[i]);
  if (isPrefix) {
    if (sheet.getMaxColumns() < headers.length) {
      sheet.insertColumnsAfter(sheet.getMaxColumns(), headers.length - sheet.getMaxColumns());
    }
    sheet.getRange(1, existing.length + 1, 1, headers.length - existing.length)
      .setValues([headers.slice(existing.length)]);
  }
}

function sheetByName_(name, headers) {
  const ss = ss_();
  const sheet = ss.getSheetByName(name) || ss.insertSheet(name);
  ensureHeaders_(sheet, headers);
  return sheet;
}

function submissionsSheet_() {
  const sheet = ss_().getSheets()[0];
  ensureHeaders_(sheet, SHEET_HEADERS);
  return sheet;
}

function readTable_(sheet) {
  const values = sheet.getDataRange().getDisplayValues();
  if (!values.length) return { header: [], rows: [] };
  const header = values[0];
  const rows = [];
  for (let r = 1; r < values.length; r++) {
    const rec = {};
    header.forEach((h, i) => { if (h) rec[h] = values[r][i] === undefined ? '' : values[r][i]; });
    if (values[r].some(v => String(v).trim() !== '')) rows.push({ row: r + 1, rec: rec });
  }
  return { header: header, rows: rows };
}

function photosCell_(photos) {
  return (photos || []).map((p, i) => {
    const caption = String(p.caption || '(未填圖說)').replace(/\n/g, ' ');
    return p.filename ? (i + 1) + '. ' + caption + '　[' + p.filename + ']' : (i + 1) + '. ' + caption;
  }).join('\n');
}

function parsePhotosCell_(text) {
  const photos = [];
  String(text || '').split('\n').forEach(raw => {
    let line = raw.trim();
    if (!line) return;
    const num = line.match(/^\d+\.\s/);
    if (num) line = line.slice(num[0].length);
    let fname = '';
    if (line.endsWith(']') && line.indexOf('[') >= 0) {
      const at = line.lastIndexOf('[');
      fname = line.slice(at + 1, -1).trim();
      line = line.slice(0, at);
    }
    photos.push({ caption: line.replace(/^[　 ]+|[　 ]+$/g, ''), filename: fname });
  });
  return photos;
}

function parseRevisions_(text) {
  try {
    const data = text ? JSON.parse(text) : [];
    return Array.isArray(data) ? data : [];
  } catch (err) {
    return [];
  }
}

function toSubmission_(row, r) {
  return {
    row: row,
    submitted_at: r['投稿時間'] || '',
    year: r['年份'] || '',
    season: r['季別'] || '',
    submitter_name: r['投稿人'] || '',
    email: r['Email'] || '',
    title: r['文章標題'] || '',
    category: r['建議分類'] || '',
    content_mode: r['內文輸入方式'] || '',
    content: r['文章內文'] || '',
    photo_count: Number(r['照片數'] || 0),
    photos: parsePhotosCell_(r['照片圖說']),
    original_document: r['原始文檔'] || '',
    drive_folder_url: r['Drive資料夾'] || '',
    ai_status: r['AI校對狀態'] || '',
    ai_corrected_content: r['AI校正後內文'] || '',
    ai_revisions: parseRevisions_(r['AI修訂對照表']),
    ai_folder_url: r['AI校正資料夾'] || '',
    notified: r['已通知投稿者'] || '',
  };
}

/** 讀回所有投稿，最新的在前（依試算表列順序反轉，新稿一律附加在最後）。 */
function readSubmissions_() {
  const table = readTable_(submissionsSheet_());
  return table.rows.map(x => toSubmission_(x.row, x.rec)).reverse();
}

function appendSubmission_(meta) {
  const sheet = submissionsSheet_();
  const values = {
    '投稿時間': meta.submitted_at, '年份': Number(meta.year), '季別': meta.season,
    '投稿人': meta.submitter_name, 'Email': meta.email, '文章標題': meta.title,
    '建議分類': meta.category, '內文輸入方式': meta.content_mode, '文章內文': meta.content,
    '照片數': Number(meta.photo_count || 0), '照片圖說': photosCell_(meta.photos),
    '原始文檔': meta.original_document, 'Drive資料夾': meta.drive_folder_url, '本機資料夾': '',
    'AI校對狀態': meta.ai_status, 'AI校正後內文': meta.ai_corrected_content,
    'AI修訂對照表': revisionsCell_(meta.ai_revisions), 'AI校正資料夾': meta.ai_folder_url,
    '已通知投稿者': meta.notified,
  };
  sheet.appendRow(SHEET_HEADERS.map(h => cell_(values[h])));
}

function sameKey_(rec, key) {
  return rec['投稿時間'] === key.submitted_at && rec['投稿人'] === key.submitter_name &&
    rec['文章標題'] === key.title;
}

/** 找到投稿那一列：先試前端傳來的列號，對不上再整張表搜尋（防止中間有人插刪列）。 */
function locateSubmission_(row, key) {
  const sheet = submissionsSheet_();
  const table = readTable_(sheet);
  const k = key || {};
  let hit = table.rows.find(x => x.row === Number(row) && sameKey_(x.rec, k));
  if (!hit) hit = table.rows.find(x => sameKey_(x.rec, k));
  if (!hit) throw fail_('找不到這筆投稿（可能已被修改或刪除），請按「重新整理」後再試');
  return { sheet: sheet, header: table.header, row: hit.row, item: toSubmission_(hit.row, hit.rec) };
}

function updateCells_(loc, fields) {
  Object.keys(fields).forEach(name => {
    const col = loc.header.indexOf(name);
    if (col >= 0) loc.sheet.getRange(loc.row, col + 1).setValue(cell_(fields[name]));
  });
}

function settingsSheet_() {
  const sheet = sheetByName_('設定', SETTINGS_HEADERS);
  if (sheet.getLastRow() < 2) sheet.appendRow(['', '', '', '']);
  return sheet;
}

function getSettings_() {
  const vals = settingsSheet_().getRange(2, 1, 1, 4).getDisplayValues()[0];
  const year = String(vals[0]).trim();
  return {
    year: year ? Number(year) : null,
    season: SEASONS.indexOf(vals[1]) >= 0 ? vals[1] : null,
    docId: vals[2] || '',
    docUrl: vals[3] || '',
  };
}

function supplementsSheet_() {
  return sheetByName_('補充資料', SUPPLEMENT_HEADERS);
}

function readSupplements_() {
  return readTable_(supplementsSheet_()).rows.map(x => ({
    uploaded_at: x.rec['上傳時間'] || '',
    year: x.rec['年份'] || '',
    season: x.rec['季別'] || '',
    category: x.rec['類別'] || '',
    filename: x.rec['檔名'] || '',
    description: x.rec['說明'] || '',
    drive_url: x.rec['Drive連結'] || '',
  })).reverse();
}


// =========================================================================== //
// 模組一：讀者投稿（免登入，分三步：建立 → 逐檔上傳 → 完成）
// =========================================================================== //
function validateSubmission_(p) {
  const errors = [];
  const year = Number(p.year);
  if (!(year >= 2000 && year <= 2100)) errors.push('請填寫正確的西元年份。');
  if (SEASONS.indexOf(p.season) < 0) errors.push('請選擇刊物季別。');
  if (!str_(p.name)) errors.push('請填寫投稿者姓名。');
  if (!EMAIL_RE.test(str_(p.email))) errors.push('請填寫正確格式的聯絡 Email。');
  if (!str_(p.title)) errors.push('請填寫文章標題。');
  if (CATEGORIES.indexOf(p.category) < 0) errors.push('請選擇建議刊登單元。');
  if (!str_(p.content)) errors.push('文章內文不可空白（請貼上文字或上傳檔案解析）。');
  if (String(p.content || '').length > 100000) errors.push('文章內文超過 10 萬字，請分篇投稿。');
  return errors;
}

function checkRate_() {
  const key = 'rate_submit_' + Utilities.formatDate(new Date(), TZ, 'yyyyMMddHH');
  const count = Number(cache_().get(key) || 0) + 1;
  if (count > MAX_SUBMISSIONS_PER_HOUR) throw fail_('目前投稿量較大，請稍候再試，或直接 email 編輯部。');
  cache_().put(key, String(count), 3600);
}

function loadSubmission_(id) {
  const raw = id ? cache_().get('sub_' + id) : null;
  if (!raw) throw fail_('這次投稿的連線已逾時，請重新按「送出投稿」。');
  return JSON.parse(raw);
}

function saveSubmission_(id, state) {
  cache_().put('sub_' + id, JSON.stringify(state), 7200);
}

function submitStart_(p) {
  const errors = validateSubmission_(p);
  if (errors.length) throw fail_(errors.join('\n'), 'VALIDATION');
  checkRate_();

  const meta = {
    year: Number(p.year),
    season: p.season,
    season_key: SEASON_KEY[p.season],
    submitter_name: str_(p.name, 60),
    email: str_(p.email, 200),
    title: str_(p.title, 200),
    category: p.category,
    content_mode: CONTENT_MODES.indexOf(p.content_mode) >= 0 ? p.content_mode : CONTENT_MODES[0],
  };
  const folder = findOrCreateFolder_(root_(), driveFolderName_(meta.submitter_name, meta.title));
  const textFile = folder.createFile(
    Utilities.newBlob(String(p.content).trim(), 'text/plain', '文章內文.txt'));

  const id = Utilities.getUuid();
  saveSubmission_(id, {
    meta: meta,
    folderId: folder.getId(),
    folderUrl: folder.getUrl(),
    textFileId: textFile.getId(),
    files: [],
  });
  return { id: id };
}

function submitFile_(p) {
  const state = loadSubmission_(p.id);
  if (state.files.length >= MAX_FILES_PER_SUBMISSION) throw fail_('檔案數量超過上限（30 個）。');
  const kind = p.kind === 'doc' ? 'doc' : 'photo';
  const ext = extOf_(p.name);
  if (kind === 'doc' && DOC_EXTS.indexOf(ext) < 0) throw fail_('文章檔僅支援 .docx / .pdf / .txt');
  if (kind === 'photo' && IMAGE_EXTS.indexOf(ext) < 0) throw fail_('照片僅支援 PNG / JPG / JPEG');
  if (kind === 'doc' && state.files.some(f => f.kind === 'doc')) throw fail_('每篇投稿只能附一個文章檔。');

  const bytes = Utilities.base64Decode(String(p.dataB64 || ''));
  if (!bytes.length) throw fail_('檔案是空的：' + p.name);
  if (bytes.length > MAX_FILE_BYTES) throw fail_('單一檔案不可超過 25 MB：' + p.name);

  let filename;
  if (kind === 'photo') {
    const n = state.files.filter(f => f.kind === 'photo').length + 1;
    filename = 'photo_' + (n < 10 ? '0' + n : String(n)) + ext;
  } else {
    filename = safeFileName_(p.name);
  }
  const folder = DriveApp.getFolderById(state.folderId);
  const file = folder.createFile(Utilities.newBlob(bytes, p.mime || 'application/octet-stream', filename));
  state.files.push({
    kind: kind,
    filename: filename,
    original_name: str_(p.name, 200),
    caption: str_(p.caption, 500),
    id: file.getId(),
    size: bytes.length,
  });
  saveSubmission_(p.id, state);
  return { filename: filename };
}

function submitFinish_(p) {
  const state = loadSubmission_(p.id);
  const folder = DriveApp.getFolderById(state.folderId);
  const content = DriveApp.getFileById(state.textFileId).getBlob().getDataAsString('UTF-8');
  const photos = state.files.filter(f => f.kind === 'photo')
    .map(f => ({ filename: f.filename, original_name: f.original_name, caption: f.caption }));
  const doc = state.files.find(f => f.kind === 'doc');

  const meta = Object.assign({}, state.meta, {
    content: content,
    original_document: doc ? doc.filename : '',
    photos: photos,
    photo_count: photos.length,
    submitted_at: now_(),
    drive_folder_url: state.folderUrl,
    ai_status: '',
    ai_corrected_content: '',
    ai_revisions: [],
    ai_folder_url: '',
    notified: '',
  });

  // AI 校對：對投稿者完全無感，失敗只記錄，不影響投稿本身
  if (prop_('ANTHROPIC_API_KEY')) {
    try {
      const proof = proofread_(meta.content, meta.title, meta.category);
      meta.ai_status = '已完成';
      meta.ai_corrected_content = proof.corrected_text;
      meta.ai_revisions = proof.revisions;
      meta.ai_folder_url = storeAiResult_(meta, proof);
    } catch (err) {
      meta.ai_status = '失敗';
      console.warn('AI 校對失敗：' + errMsg_(err));
    }
  }

  folder.createFile(Utilities.newBlob(JSON.stringify(meta, null, 2), 'application/json', 'metadata.json'));

  let sheetOk = false;
  try {
    withLock_(() => appendSubmission_(meta));
    sheetOk = true;
  } catch (err) {
    console.warn('寫入試算表失敗：' + errMsg_(err));
  }

  let mailOk = false;
  if (recipients_().length) {
    try {
      sendSubmissionMail_(meta, state);
      mailOk = true;
    } catch (err) {
      console.warn('通知信寄送失敗：' + errMsg_(err));
    }
  }

  cache_().remove('sub_' + p.id);
  return {
    year: meta.year,
    season: meta.season,
    submitter_name: meta.submitter_name,
    title: meta.title,
    category: meta.category,
    photo_count: meta.photo_count,
    submitted_at: meta.submitted_at,
    drive: true,
    sheet: sheetOk,
    mail: mailOk,
  };
}


// =========================================================================== //
// Gmail 通知信
// =========================================================================== //
function recipients_() {
  return prop_('MAIL_RECIPIENTS').split(/[,;\s]+/).map(s => s.trim()).filter(Boolean);
}

function submissionMailBody_(meta) {
  const photos = meta.photos || [];
  const photoLines = photos.length
    ? photos.map((p, i) => '  ' + (i + 1) + '. ' + (p.caption || '(未填圖說)') + '　[' + (p.filename || '') + ']').join('\n')
    : '  （無）';
  let aiLine = 'AI 校對　：' + (meta.ai_status || '（未執行）');
  if (meta.ai_folder_url) aiLine += '（' + meta.ai_folder_url + '）';
  const bar = '========================================';
  return '中橋季刊收到一筆新投稿\n' + bar + '\n' +
    '期別　　：' + meta.year + ' ' + meta.season + '\n' +
    '投稿人　：' + meta.submitter_name + '\n' +
    'Email　 ：' + meta.email + '\n' +
    '文章標題：' + meta.title + '\n' +
    '建議單元：' + meta.category + '\n' +
    '內文方式：' + meta.content_mode + '\n' +
    '收稿時間：' + meta.submitted_at + '\n' +
    '照片數　：' + meta.photo_count + '\n' +
    '照片圖說：\n' + photoLines + '\n' +
    aiLine + '\n' +
    'Drive　 ：' + meta.drive_folder_url + '\n' +
    bar + '\n\n【文章內文】\n\n' + meta.content + '\n';
}

function sendSubmissionMail_(meta, state) {
  const ids = state.files.map(f => f.id).concat([state.textFileId]);
  const total = state.files.reduce((s, f) => s + (f.size || 0), 0);
  let body = submissionMailBody_(meta);
  let attachments = [];
  if (total <= MAIL_ATTACH_LIMIT) {
    attachments = ids.map(id => DriveApp.getFileById(id).getBlob());
  } else {
    body = '（附件合計超過 20 MB，未夾帶在信中，請到上方 Drive 資料夾下載印刷級原照。）\n\n' + body;
  }
  const options = { name: '中橋季刊投稿系統', attachments: attachments };
  if (meta.email) options.replyTo = meta.email;
  MailApp.sendEmail(
    recipients_().join(','),
    '[中橋季刊投稿] ' + meta.year + meta.season + ' · ' + meta.title + ' · ' + meta.submitter_name,
    body,
    options
  );
}

function revisionText_(revisions) {
  if (!revisions || !revisions.length) return '（本次校對未發現需要修訂之處）';
  return revisions.map((r, i) =>
    (i + 1) + '. 原句：' + (r.original || '') + '\n   修訂：' + (r.revised || '') + '\n   理由：' + (r.reason || '')
  ).join('\n\n');
}


// =========================================================================== //
// 模組二：AI 校對（Claude API）
// =========================================================================== //
const PROOF_SYSTEM = [
  '你是《中橋季刊》的專業編輯校對員，精通繁體中文寫作與橋牌（Bridge / 康橋）術語。',
  '',
  '任務：校對投稿者提供的文章全文，包括：',
  '1. 錯別字、標點、語法修正',
  '2. 語意潤飾，使行文流暢、合乎雜誌出版水準，但保留原作者的語氣與觀點，不改變原意',
  '3. 橋牌術語規範化：統一叫品（如「1NT」「2♠」）、合約、莊家／防禦方、防禦信號、',
  '   梅花／方塊／紅心／黑桃（♣♦♥♠）等用語的寫法，修正常見誤用',
  '4. 不要增刪與原文無關的內容，不要自行擴寫或大幅改寫段落結構',
  '',
  '請只回傳一個 JSON 物件（不要有任何其他文字、不要用 Markdown code fence），格式如下：',
  '{',
  '  "corrected_text": "修訂後的完整文章全文（保留原本的分段換行）",',
  '  "revisions": [',
  '    {"original": "原句", "revised": "修訂句", "reason": "修正理由（簡短一句話）"}',
  '  ]',
  '}',
  '',
  '若原文完全沒有需要修改之處，"revisions" 給空陣列 []，但 "corrected_text" 仍要填入原文。',
].join('\n');

/**
 * 把長文切成約 PROOF_CHUNK_CHARS 字的段落組，分段平行校對（Apps Script 對外連線約 60 秒上限）。
 * 回傳 [{text, sep}]：sep 是這段後面原本的換行，組回全文時照原樣接上。
 */
function splitForProofread_(text, limit) {
  const tokens = String(text).split(/(\n+)/);
  const pieces = [];
  for (let i = 0; i < tokens.length; i += 2) {
    const para = tokens[i];
    const nl = tokens[i + 1] || '';
    if (para.length <= limit) {
      pieces.push({ text: para, sep: nl });
      continue;
    }
    const sentences = para.match(/[^。！？!?；;]*[。！？!?；;]+|[^。！？!?；;]+$/g) || [para];
    let buf = '';
    sentences.forEach(s => {
      if (buf && buf.length + s.length > limit) {
        pieces.push({ text: buf, sep: '' });
        buf = '';
      }
      buf += s;
    });
    pieces.push({ text: buf, sep: nl });
  }

  const chunks = [];
  let cur = null;
  pieces.forEach(p => {
    if (cur && cur.text.length + cur.sep.length + p.text.length <= limit) {
      cur.text += cur.sep + p.text;
      cur.sep = p.sep;
    } else {
      if (cur) chunks.push(cur);
      cur = { text: p.text, sep: p.sep };
    }
  });
  if (cur) chunks.push(cur);
  chunks.forEach(c => { if (!c.text.trim()) c.skip = true; });
  return chunks;
}

function extractJson_(text) {
  const t = String(text || '').trim();
  try { return JSON.parse(t); } catch (e) { /* 再試其他寫法 */ }
  const fence = t.match(/```(?:json)?\s*(\{[\s\S]*\})\s*```/);
  if (fence) { try { return JSON.parse(fence[1]); } catch (e) { /* 繼續 */ } }
  const brace = t.match(/\{[\s\S]*\}/);
  if (brace) { try { return JSON.parse(brace[0]); } catch (e) { /* 放棄 */ } }
  return null;
}

/** 依模型決定「關閉思考」的寫法（新模型不接受 disabled）。 */
function thinkingParams_(model) {
  if (/sonnet-5-5/.test(model)) return { thinking: { type: 'between_tools' } };
  if (/opus-5-5|fable|mythos/.test(model)) return { output_config: { effort: 'low' } };
  return { thinking: { type: 'disabled' } };
}

function claudeRequest_(key, model, prompt) {
  const body = Object.assign({
    model: model,
    max_tokens: 8000,
    system: PROOF_SYSTEM,
    messages: [{ role: 'user', content: prompt }],
  }, thinkingParams_(model));
  return {
    url: 'https://api.anthropic.com/v1/messages',
    method: 'post',
    contentType: 'application/json',
    headers: { 'x-api-key': key, 'anthropic-version': ANTHROPIC_VERSION },
    payload: JSON.stringify(body),
    muteHttpExceptions: true,
  };
}

function parseClaude_(resp) {
  const code = resp.getResponseCode();
  const text = resp.getContentText();
  if (code !== 200) throw fail_('Claude API 錯誤 ' + code + '：' + text.slice(0, 300));
  const data = JSON.parse(text);
  if (data.stop_reason === 'refusal') throw fail_('Claude 拒絕處理這段內容');
  if (data.stop_reason === 'max_tokens') throw fail_('Claude 回覆超過長度上限');
  const raw = (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
  const obj = extractJson_(raw);
  if (!obj || typeof obj.corrected_text !== 'string') {
    throw fail_('無法解析 Claude 回覆（前 200 字：' + raw.slice(0, 200) + '）');
  }
  const revisions = (Array.isArray(obj.revisions) ? obj.revisions : [])
    .filter(r => r && typeof r === 'object')
    .map(r => ({ original: str_(r.original), revised: str_(r.revised), reason: str_(r.reason) }));
  return { corrected_text: obj.corrected_text, revisions: revisions };
}

function proofread_(content, title, category) {
  const key = prop_('ANTHROPIC_API_KEY');
  if (!key) throw fail_('尚未設定 ANTHROPIC_API_KEY');
  const text = String(content || '').trim();
  if (!text) throw fail_('內文為空');
  const model = prop_('ANTHROPIC_MODEL', DEFAULT_MODEL);

  const chunks = splitForProofread_(text, PROOF_CHUNK_CHARS);
  const todo = chunks.map((c, i) => i).filter(i => !chunks[i].skip);
  const requests = todo.map((i, n) => claudeRequest_(key, model,
    '文章標題：' + title + '\n建議刊登單元：' + category + '\n' +
    (todo.length > 1 ? '（全文較長，這是第 ' + (n + 1) + '／' + todo.length + ' 段；只校對這一段，不要補寫其他段落）\n' : '') +
    '---\n' + chunks[i].text));

  const responses = UrlFetchApp.fetchAll(requests);
  const retry = [];
  responses.forEach((r, n) => {
    const code = r.getResponseCode();
    if (code === 429 || code >= 500) retry.push(n);
  });
  if (retry.length) {
    Utilities.sleep(3000);
    const again = UrlFetchApp.fetchAll(retry.map(n => requests[n]));
    again.forEach((r, k) => { responses[retry[k]] = r; });
  }

  const results = {};
  todo.forEach((i, n) => { results[i] = parseClaude_(responses[n]); });
  const corrected = chunks.map((c, i) => {
    const part = results[i] ? results[i].corrected_text.replace(/^\n+|\n+$/g, '') : c.text;
    return part + c.sep;
  }).join('').trim();
  const revisions = [];
  todo.forEach(i => results[i].revisions.forEach(r => revisions.push(r)));
  return { corrected_text: corrected, revisions: revisions, model: model, checked_at: now_() };
}

/** AI 校對結果存進 Drive「（AI校正）姓名＿標題」資料夾，回傳資料夾網址。 */
function storeAiResult_(meta, proof) {
  const folder = findOrCreateFolder_(root_(),
    driveFolderName_(meta.submitter_name, meta.title, '（AI校正）'));
  folder.createFile(Utilities.newBlob(proof.corrected_text, 'text/plain', 'AI校對後內文.txt'));
  const snapshot = Object.assign({}, meta, {
    ai_status: '已完成', ai_corrected_content: proof.corrected_text, ai_revisions: proof.revisions,
  });
  folder.createFile(Utilities.newBlob(JSON.stringify(snapshot, null, 2), 'application/json', 'metadata.json'));

  const doc = DocumentApp.create('《' + meta.title + '》AI 校對對照表');
  const b = doc.getBody();
  b.appendParagraph('《' + meta.title + '》AI 校對對照表').setHeading(DocumentApp.ParagraphHeading.HEADING1);
  b.appendParagraph(
    '投稿人：' + meta.submitter_name + '　期別：' + meta.year + ' ' + meta.season +
    '　建議單元：' + meta.category + '\n校對時間：' + proof.checked_at + '　模型：' + proof.model);
  b.appendParagraph('修訂對照表').setHeading(DocumentApp.ParagraphHeading.HEADING2);
  if (proof.revisions.length) {
    b.appendTable([['原句', '修訂句', '修正理由']].concat(
      proof.revisions.map(r => [r.original || '', r.revised || '', r.reason || ''])));
  } else {
    b.appendParagraph('（本篇未發現需要修訂之處）');
  }
  b.appendParagraph('校對後全文').setHeading(DocumentApp.ParagraphHeading.HEADING2);
  proof.corrected_text.split('\n').forEach(line => b.appendParagraph(line));
  doc.saveAndClose();
  DriveApp.getFileById(doc.getId()).moveTo(folder);
  return folder.getUrl();
}


// =========================================================================== //
// 後台登入
// =========================================================================== //
function login_(p) {
  const fails = Number(cache_().get('login_fail') || 0);
  if (fails >= 10) throw fail_('登入失敗次數過多，請 10 分鐘後再試。');
  const user = prop_('ADMIN_USERNAME');
  const pass = prop_('ADMIN_PASSWORD');
  if (!user || !pass) throw fail_('後台尚未設定帳號密碼（指令碼屬性 ADMIN_USERNAME / ADMIN_PASSWORD）');
  if (str_(p.username) !== user || String(p.password || '') !== pass) {
    cache_().put('login_fail', String(fails + 1), 600);
    throw fail_('帳號或密碼錯誤');
  }
  const session = Utilities.getUuid() + Utilities.getUuid();
  cache_().put('sess_' + session, user, SESSION_SECONDS);
  return { session: session, username: user };
}

function requireAdmin_(session) {
  const user = session ? cache_().get('sess_' + session) : null;
  if (!user) throw fail_('登入已逾時，請重新登入。', 'AUTH');
  return user;
}

function status_() {
  let drive = false;
  try { root_().getName(); drive = true; } catch (err) { drive = false; }
  return {
    drive: drive,
    sheet: Boolean(prop_('SHEET_ID')),
    mail: recipients_(),
    ai: prop_('ANTHROPIC_API_KEY') ? prop_('ANTHROPIC_MODEL', DEFAULT_MODEL) : '',
    github: prop_('GITHUB_TOKEN') ? prop_('GITHUB_REPO') : '',
    columns: typeof Docs !== 'undefined',
  };
}


// =========================================================================== //
// 模組二：後台審稿
// =========================================================================== //
function runProofread_(p) {
  const loc = locateSubmission_(p.row, p.key);
  const item = loc.item;
  let proof;
  try {
    proof = proofread_(item.content, item.title, item.category);
  } catch (err) {
    throw fail_('AI 校對失敗：' + errMsg_(err));
  }
  const folderUrl = storeAiResult_(item, proof);
  withLock_(() => updateCells_(locateSubmission_(loc.row, p.key), {
    'AI校對狀態': '已完成',
    'AI校正後內文': proof.corrected_text,
    'AI修訂對照表': revisionsCell_(proof.revisions),
    'AI校正資料夾': folderUrl,
  }));
  return { item: locateSubmission_(loc.row, p.key).item };
}

function sendFinal_(p) {
  const loc = locateSubmission_(p.row, p.key);
  const item = loc.item;
  const finalText = String(p.final_text || '').trim();
  if (!finalText) throw fail_('定稿內容是空的。');
  if (!recipients_().length) throw fail_('尚未設定編輯部收件人（指令碼屬性 MAIL_RECIPIENTS）');

  const bar = '========================================';
  const body =
    '《' + item.title + '》（投稿人：' + item.submitter_name + '　Email：' + (item.email || '未提供') + '）\n' +
    'AI 校對已由編輯確認定稿，內容如下，請自行決定是否／如何轉告投稿者。\n\n' +
    bar + '\n【修訂對照表】\n\n' + revisionText_(item.ai_revisions) + '\n' + bar + '\n\n' +
    '【定稿全文】\n\n' + finalText + '\n';
  const options = { name: '中橋季刊投稿系統' };
  if (item.email) options.replyTo = item.email;
  MailApp.sendEmail(recipients_().join(','),
    '[中橋季刊·AI校對定稿] ' + item.title + ' · ' + item.submitter_name, body, options);

  const notified = now_();
  withLock_(() => updateCells_(locateSubmission_(loc.row, p.key), {
    'AI校正後內文': finalText,
    '已通知投稿者': notified,
  }));
  return { item: locateSubmission_(loc.row, p.key).item };
}


// =========================================================================== //
// 模組三：期別設定與補充資料
// =========================================================================== //
function setIssue_(p) {
  const year = Number(p.year);
  if (!(year >= 2000 && year <= 2100) || SEASONS.indexOf(p.season) < 0) throw fail_('期別格式不正確');
  withLock_(() => settingsSheet_().getRange(2, 1, 1, 2).setValues([[year, cell_(p.season)]]));
  return getSettings_();
}

function uploadSupplement_(p) {
  const year = Number(p.year);
  if (!(year >= 2000 && year <= 2100) || SEASONS.indexOf(p.season) < 0) throw fail_('期別格式不正確');
  if (SUPPLEMENT_CATEGORIES.indexOf(p.category) < 0) throw fail_('資料類別不正確');
  const ext = extOf_(p.name);
  if (['.pdf', '.docx', '.png', '.jpg', '.jpeg'].indexOf(ext) < 0) {
    throw fail_('僅支援 PDF／DOCX／PNG／JPG／JPEG：' + p.name);
  }
  const bytes = Utilities.base64Decode(String(p.dataB64 || ''));
  if (!bytes.length || bytes.length > MAX_FILE_BYTES) throw fail_('檔案是空的或超過 25 MB：' + p.name);

  const folder = findOrCreateFolder_(root_(), '【期刊補充資料】' + year + p.season);
  const name = safeFileName_(p.name);
  const file = folder.createFile(Utilities.newBlob(bytes, p.mime || 'application/octet-stream',
    p.category + '_' + stamp_() + '_' + name));
  const record = {
    uploaded_at: now_(), year: year, season: p.season, category: p.category,
    filename: name, description: str_(p.description, 500), drive_url: file.getUrl(),
  };
  withLock_(() => supplementsSheet_().appendRow([
    cell_(record.uploaded_at), year, cell_(record.season), cell_(record.category),
    cell_(record.filename), cell_(record.description), cell_(record.drive_url), '',
  ]));
  return record;
}


// =========================================================================== //
// 模組四：智慧目錄＋一鍵生成本期 Google 文件
// =========================================================================== //
function currentIssue_(p) {
  const s = getSettings_();
  const year = Number((p && p.year) || s.year);
  const season = (p && p.season) || s.season;
  if (!year || SEASONS.indexOf(season) < 0) {
    throw fail_('請先到「期刊期別與補充資料」設定本期作業期別。');
  }
  return { year: year, season: season, settings: s };
}

/** 依五大分類把本期稿件分節；正文優先用 AI 校對定稿；補充資料併入「橋訊公告」。 */
function gatherSections_(year, season) {
  const subs = readSubmissions_().filter(s => String(s.year) === String(year) && s.season === season);
  const sections = CATEGORIES.map(cat => {
    const articles = subs.filter(s => s.category === cat).map(s => {
      const usedAi = s.ai_status === '已完成' && Boolean(s.ai_corrected_content);
      const folderId = folderIdFromUrl_(s.drive_folder_url);
      return {
        title: s.title,
        author: s.submitter_name,
        body: (usedAi ? s.ai_corrected_content : s.content) || '',
        images: folderId ? s.photos.filter(ph => ph.filename).map(ph =>
          ({ folderId: folderId, filename: ph.filename, caption: ph.caption || '' })) : [],
        used_ai: usedAi,
      };
    });
    return { heading: cat.split('（')[0], articles: articles };
  });

  const announce = sections.find(sec => sec.heading === '橋訊公告');
  readSupplements_()
    .filter(s => String(s.year) === String(year) && s.season === season)
    .forEach(s => {
      const entry = {
        title: '【' + s.category + '】' + (s.description || s.filename),
        author: '', body: '', images: [], used_ai: false,
      };
      const fileId = fileIdFromUrl_(s.drive_url);
      if (IMAGE_EXTS.indexOf(extOf_(s.filename)) >= 0 && fileId) {
        entry.images = [{ fileId: fileId, caption: s.description || '' }];
      } else if (s.drive_url) {
        entry.body = '附件連結：' + s.drive_url;
      }
      announce.articles.push(entry);
    });
  return sections;
}

function issuePreview_(p) {
  const issue = currentIssue_(p);
  const sections = gatherSections_(issue.year, issue.season).map(sec => ({
    heading: sec.heading,
    articles: sec.articles.map(a => ({ title: a.title, author: a.author, used_ai: a.used_ai })),
  }));
  return {
    year: issue.year, season: issue.season, sections: sections,
    docId: issue.settings.docId, docUrl: issue.settings.docUrl,
  };
}

function generateDoc_(p) {
  const issue = currentIssue_(null);
  const sections = gatherSections_(issue.year, issue.season);
  const total = sections.reduce((n, sec) => n + sec.articles.length, 0);
  if (!total) throw fail_(issue.year + ' ' + issue.season + ' 目前沒有可收錄的投稿或補充資料。');
  const result = createIssueDoc_({
    title: '中橋季刊 ' + issue.year + issue.season,
    folder: '【中橋季刊】' + issue.year + issue.season,
    columns: Number(p.columns) === 2 ? 2 : 1,
    cover: { title: '中橋季刊', issueLabel: issue.year + ' ' + issue.season, subtitle: SEASON_LABEL[issue.season] },
    sections: sections,
    backCover: BACK_COVER_TEMPLATE.replace('{year}', issue.year).replace('{season}', issue.season),
  });
  withLock_(() => settingsSheet_().getRange(2, 3, 1, 2).setValues([[cell_(result.docId), cell_(result.docUrl)]]));
  return result;
}

/** 建立本期 Google 文件：封面、目錄、分節內文（含圖片）、封底；文字一律黑色。 */
function createIssueDoc_(body) {
  const target = body.folder ? findOrCreateFolder_(root_(), body.folder) : root_();
  const doc = DocumentApp.create(body.title || '中橋季刊');
  DriveApp.getFileById(doc.getId()).moveTo(target);

  const b = doc.getBody();
  b.clear();
  const black = '#000000';
  const para = (text, heading) => {
    const p = b.appendParagraph(text);
    if (heading) p.setHeading(heading);
    p.editAsText().setForegroundColor(black);
    return p;
  };
  const center = DocumentApp.HorizontalAlignment.CENTER;

  const cover = body.cover || {};
  para(cover.title || body.title || '中橋季刊', DocumentApp.ParagraphHeading.TITLE).setAlignment(center);
  if (cover.issueLabel) para(cover.issueLabel).setAlignment(center);
  if (cover.subtitle) para(cover.subtitle).setAlignment(center);
  b.appendPageBreak();

  para('目錄', DocumentApp.ParagraphHeading.HEADING1);
  (body.sections || []).forEach(sec => {
    if (!sec.articles || !sec.articles.length) return;
    para('【' + sec.heading + '】').editAsText().setBold(true);
    sec.articles.forEach(a => para('　・' + a.title + (a.author ? '　— ' + a.author : '')));
  });
  b.appendPageBreak();

  (body.sections || []).forEach(sec => {
    if (!sec.articles || !sec.articles.length) return;
    para(sec.heading, DocumentApp.ParagraphHeading.HEADING1);
    sec.articles.forEach(a => {
      para(a.title, DocumentApp.ParagraphHeading.HEADING2);
      if (a.author) para('投稿人：' + a.author).editAsText().setItalic(true);
      String(a.body || '').split('\n').forEach(line => { if (line.trim()) para(line); });
      (a.images || []).forEach(img => {
        try {
          let blob = null;
          if (img.fileId) {
            blob = DriveApp.getFileById(img.fileId).getBlob();
          } else if (img.folderId && img.filename) {
            const it = DriveApp.getFolderById(img.folderId).getFilesByName(img.filename);
            if (it.hasNext()) blob = it.next().getBlob();
          }
          if (blob) {
            b.appendImage(blob).getParent().asParagraph().setAlignment(center);
            if (img.caption) {
              const cp = para(img.caption).setAlignment(center);
              cp.editAsText().setItalic(true).setFontSize(9);
            }
          }
        } catch (imgErr) {
          para('（圖片載入失敗：' + (img.filename || img.fileId) + '）');
        }
      });
    });
    b.appendPageBreak();
  });

  if (body.backCover) {
    para(body.backCover).setAlignment(center).editAsText().setFontSize(9);
  }
  doc.saveAndClose();

  let columnStatus = '單欄';
  let columnError = '';
  if (Number(body.columns) === 2) {
    try {
      applyTwoColumns_(doc.getId());
      columnStatus = '雙欄';
    } catch (colErr) {
      columnError = errMsg_(colErr);
      columnStatus = '單欄（雙欄設定失敗，已回退）';
    }
  }
  return { docId: doc.getId(), docUrl: doc.getUrl(), columnStatus: columnStatus, columnError: columnError };
}

/** 需要啟用進階服務「Google Docs API」；未啟用時 Docs 未定義，由呼叫端回退單欄。 */
function applyTwoColumns_(docId) {
  const doc = Docs.Documents.get(docId);
  const content = doc.body.content;
  const endIndex = content[content.length - 1].endIndex;
  Docs.Documents.batchUpdate({
    requests: [{
      updateSectionStyle: {
        range: { startIndex: 1, endIndex: endIndex - 1 },
        sectionStyle: {
          columnSeparatorStyle: 'BETWEEN_EACH_COLUMN',
          columnProperties: [
            { width: { magnitude: 233, unit: 'PT' }, paddingEnd: { magnitude: 18, unit: 'PT' } },
            { width: { magnitude: 233, unit: 'PT' }, paddingEnd: { magnitude: 0, unit: 'PT' } },
          ],
        },
        fields: 'columnProperties,columnSeparatorStyle',
      },
    }],
  }, docId);
}

function exportPdf_(docId) {
  const file = DriveApp.getFileById(docId);
  return { name: file.getName() || 'magazine', bytes: file.getAs('application/pdf').getBytes() };
}


// =========================================================================== //
// 模組五：發布到 GitHub Pages（PDF ＋ 3D 翻頁電子書）
// =========================================================================== //
function github_(method, path, body) {
  const options = {
    method: method,
    headers: {
      Authorization: 'Bearer ' + prop_('GITHUB_TOKEN'),
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    muteHttpExceptions: true,
  };
  if (body) {
    options.contentType = 'application/json';
    options.payload = JSON.stringify(body);
  }
  const resp = UrlFetchApp.fetch('https://api.github.com' + path, options);
  const text = resp.getContentText();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
  return { code: resp.getResponseCode(), data: data, text: text };
}

function githubRepo_(full) {
  const got = github_('get', '/repos/' + full);
  if (got.code === 200) return got.data;
  if (got.code !== 404) throw fail_('讀取 GitHub repo 失敗（' + got.code + '）：' + got.text.slice(0, 200));
  const name = full.split('/')[1];
  const made = github_('post', '/user/repos', {
    name: name,
    description: '中橋季刊發行版彙整（PDF ＋ 3D 翻頁電子書，由投稿系統自動發布）',
    private: false,
    auto_init: true,
  });
  if (made.code !== 201) throw fail_('建立 GitHub repo 失敗（' + made.code + '）：' + made.text.slice(0, 200));
  return made.data;
}

function githubPut_(full, branch, path, bytes, message) {
  const encPath = path.split('/').map(encodeURIComponent).join('/');
  const existing = github_('get', '/repos/' + full + '/contents/' + encPath + '?ref=' + encodeURIComponent(branch));
  const body = { message: message, content: Utilities.base64Encode(bytes), branch: branch };
  if (existing.code === 200 && existing.data && existing.data.sha) body.sha = existing.data.sha;
  const put = github_('put', '/repos/' + full + '/contents/' + encPath, body);
  if (put.code !== 200 && put.code !== 201) {
    throw fail_('上傳 ' + path + ' 到 GitHub 失敗（' + put.code + '）：' + put.text.slice(0, 200));
  }
}

function publish_() {
  const token = prop_('GITHUB_TOKEN');
  const full = prop_('GITHUB_REPO');
  if (!token || full.indexOf('/') < 0) throw fail_('尚未設定 GITHUB_TOKEN / GITHUB_REPO');
  const issue = currentIssue_(null);
  if (!issue.settings.docId) throw fail_('請先到「生成本期文件」產生本期 Google 文件。');

  const pdf = exportPdf_(issue.settings.docId);
  const repo = githubRepo_(full);
  const branch = repo.default_branch || 'main';
  const prefix = issue.year + '-' + SEASON_EN[issue.season];
  const title = '中橋季刊 ' + issue.year + issue.season;

  githubPut_(full, branch, prefix + '/magazine.pdf', pdf.bytes, '發布 ' + issue.year + ' ' + issue.season + ' PDF');
  githubPut_(full, branch, prefix + '/index.html',
    Utilities.newBlob(flipbookHtml_(title)).getBytes(), '發布 ' + issue.year + ' ' + issue.season + ' 電子書');

  const pages = github_('get', '/repos/' + full + '/pages');
  if (pages.code === 404) {
    github_('post', '/repos/' + full + '/pages', { source: { branch: branch, path: '/' } });
  }
  return { url: 'https://' + repo.owner.login + '.github.io/' + repo.name + '/' + prefix + '/' };
}

function htmlEscape_(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** 3D 翻頁電子書靜態頁（PDF.js 3.11.174 讀同目錄 magazine.pdf）。文字一律黑色。 */
function flipbookHtml_(title) {
  const t = htmlEscape_(title);
  return [
    '<!doctype html>',
    '<html lang="zh-Hant">',
    '<head>',
    '<meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1" />',
    '<title>' + t + '</title>',
    '<style>',
    '  * { box-sizing: border-box; }',
    '  body { margin: 0; min-height: 100vh; background: #f3ece2; color: #000;',
    '    font-family: "Noto Serif TC", "Songti TC", "PMingLiU", Georgia, serif;',
    '    display: flex; flex-direction: column; align-items: center; }',
    '  header { text-align: center; padding: 1.4rem 1rem 0.4rem; }',
    '  header h1 { margin: 0; font-size: 1.5rem; letter-spacing: 0.06em; }',
    '  header p { margin: 0.4rem 0 0; font-size: 1rem; }',
    '  header a { color: #000; }',
    '  .strip { width: min(92vw, 1000px); height: 4px; margin-top: 0.8rem; border-radius: 2px;',
    '    background: repeating-linear-gradient(90deg, #BA181B 0 22px, #D4A373 22px 30px, transparent 30px 52px); }',
    '  #stage { perspective: 2400px; width: min(92vw, 1000px); aspect-ratio: 1.55 / 1; margin: 1.2rem 0; }',
    '  #book { width: 100%; height: 100%; display: flex; background: #fff; border: 1px solid #D4A373;',
    '    box-shadow: 0 18px 45px rgba(43,35,31,0.28); border-radius: 4px; overflow: hidden; }',
    '  .page { flex: 1 1 50%; background: #fff; position: relative; }',
    '  .page.left { border-right: 1px solid rgba(0,0,0,0.12); box-shadow: inset -14px 0 24px -18px rgba(0,0,0,0.35); }',
    '  .page.right { box-shadow: inset 14px 0 24px -18px rgba(0,0,0,0.35); }',
    '  .page img { width: 100%; height: 100%; object-fit: contain; display: block; }',
    '  #book.flipping { animation: flip 0.5s ease-in-out; }',
    '  @keyframes flip { 0% { transform: rotateY(0); } 50% { transform: rotateY(6deg) scale(0.98); } 100% { transform: rotateY(0); } }',
    '  @media (prefers-reduced-motion: reduce) { #book.flipping { animation: none; } }',
    '  #controls { display: flex; align-items: center; gap: 1.2rem; padding-bottom: 2rem; font-size: 1rem; }',
    '  button { background: #BA181B; color: #fff; border: none; border-radius: 999px; width: 48px; height: 48px;',
    '    font-size: 1.4rem; cursor: pointer; }',
    '  button:focus-visible { outline: 3px solid #000; outline-offset: 2px; }',
    '  button:disabled { opacity: 0.35; cursor: default; }',
    '  #loading { padding: 3rem 1rem; text-align: center; }',
    '</style>',
    '</head>',
    '<body>',
    '  <header>',
    '    <h1>🍁 ' + t + '</h1>',
    '    <p>中橋季刊 · 3D 翻頁電子期刊——按兩側箭頭或鍵盤 ← → 翻頁，也可以 <a href="magazine.pdf" target="_blank" rel="noopener">下載 PDF</a></p>',
    '  </header>',
    '  <div class="strip"></div>',
    '  <div id="loading">電子書載入中…</div>',
    '  <div id="stage" hidden><div id="book">',
    '    <div class="page left"><img id="imgLeft" alt="" /></div>',
    '    <div class="page right"><img id="imgRight" alt="" /></div>',
    '  </div></div>',
    '  <div id="controls" hidden>',
    '    <button id="prevBtn" aria-label="上一頁">‹</button>',
    '    <span id="pageInfo">- / -</span>',
    '    <button id="nextBtn" aria-label="下一頁">›</button>',
    '  </div>',
    '  <script src="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js"></script>',
    '  <script>',
    '    pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";',
    '    let pdfDoc = null, spread = 0; const cache = {};',
    '    async function renderPage(n) {',
    '      if (cache[n]) return cache[n];',
    '      const page = await pdfDoc.getPage(n);',
    '      const vp = page.getViewport({ scale: 2 });',
    '      const c = document.createElement("canvas"); c.width = vp.width; c.height = vp.height;',
    '      await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;',
    '      return (cache[n] = c.toDataURL("image/jpeg", 0.85));',
    '    }',
    '    const totalSpreads = () => Math.ceil((pdfDoc.numPages - 1) / 2) + 1;',
    '    async function show(s) {',
    '      const book = document.getElementById("book");',
    '      book.classList.add("flipping"); setTimeout(() => book.classList.remove("flipping"), 500);',
    '      const L = document.getElementById("imgLeft"), R = document.getElementById("imgRight");',
    '      if (s === 0) { L.style.visibility = "hidden"; R.style.visibility = "visible"; R.src = await renderPage(1); }',
    '      else {',
    '        const l = 2 * s, r = 2 * s + 1;',
    '        L.style.visibility = "visible"; L.src = l <= pdfDoc.numPages ? await renderPage(l) : "";',
    '        R.style.visibility = r <= pdfDoc.numPages ? "visible" : "hidden";',
    '        R.src = r <= pdfDoc.numPages ? await renderPage(r) : "";',
    '      }',
    '      document.getElementById("pageInfo").textContent = "第 " + (s === 0 ? 1 : 2 * s) + " 頁 / 共 " + pdfDoc.numPages + " 頁";',
    '      document.getElementById("prevBtn").disabled = s === 0;',
    '      document.getElementById("nextBtn").disabled = s >= totalSpreads() - 1;',
    '    }',
    '    document.getElementById("prevBtn").onclick = () => { if (spread > 0) show(--spread); };',
    '    document.getElementById("nextBtn").onclick = () => { if (spread < totalSpreads() - 1) show(++spread); };',
    '    document.addEventListener("keydown", e => {',
    '      if (e.key === "ArrowLeft") document.getElementById("prevBtn").click();',
    '      if (e.key === "ArrowRight") document.getElementById("nextBtn").click();',
    '    });',
    '    pdfjsLib.getDocument("magazine.pdf").promise.then(d => {',
    '      pdfDoc = d;',
    '      document.getElementById("loading").hidden = true;',
    '      document.getElementById("stage").hidden = false;',
    '      document.getElementById("controls").hidden = false;',
    '      show(0);',
    '    }).catch(err => { document.getElementById("loading").textContent = "電子書載入失敗：" + err; });',
    '  </script>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}


// =========================================================================== //
// 舊 Streamlit 版相容（body 帶 token）：上傳檔案／create_doc／export_pdf
// =========================================================================== //
function legacy_(body) {
  const token = prop_('LEGACY_TOKEN');
  if (!token || body.token !== token) return { ok: false, error: 'unauthorized' };
  try {
    if (body.action === 'create_doc') {
      return Object.assign({ ok: true }, createIssueDoc_(body));
    }
    if (body.action === 'export_pdf') {
      const pdf = exportPdf_(body.docId);
      return {
        ok: true, filename: pdf.name + '.pdf', mimeType: 'application/pdf',
        dataB64: Utilities.base64Encode(pdf.bytes),
      };
    }
    const target = body.folder ? findOrCreateFolder_(root_(), body.folder) : root_();
    const f = body.file;
    const created = target.createFile(Utilities.newBlob(
      Utilities.base64Decode(f.dataB64), f.mimeType || 'application/octet-stream', f.name));
    return { ok: true, folderUrl: target.getUrl(), file: { name: f.name, url: created.getUrl(), id: created.getId() } };
  } catch (err) {
    return { ok: false, error: errMsg_(err) };
  }
}
