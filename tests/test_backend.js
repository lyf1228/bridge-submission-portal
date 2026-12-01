// 後端測試：在 Node 裡用記憶體版 Google 服務執行 apps_script.gs。執行：node tests/test_backend.js
'use strict';
const assert = require('assert');
const { createGas } = require('./gas_mock');

const PROPS = {
  SHEET_ID: 'SHEET1',
  ADMIN_USERNAME: 'editor',
  ADMIN_PASSWORD: 'pw-123',
  MAIL_RECIPIENTS: 'a@example.com, b@example.com',
  ANTHROPIC_API_KEY: 'sk-test',
  GITHUB_TOKEN: 'ghp_test',
  GITHUB_REPO: 'lyf1228/bridge-magazine-archive',
  LEGACY_TOKEN: 'legacy-secret',
};

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
  } catch (err) {
    console.error('✗ ' + name);
    throw err;
  }
}

const eq = (a, b, m) => assert.deepStrictEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)), m);
const b64 = s => Buffer.from(s).toString('base64');
const sheetRows = g => g.state.spreadsheet.sheets[0].getDataRange().getDisplayValues();

function submit(g, overrides, files) {
  const start = g.call('submit_start', Object.assign({
    year: 2026, season: '秋季號', name: '王小明', email: 'wang@example.com',
    title: '全國團體賽冠軍之路', category: '焦點快訊（重大賽事戰報、大賽報導）',
    content_mode: '線上直接貼純文字', content: '第一段有錯字。\n\n第二段沒問題。',
  }, overrides || {}));
  assert.ok(start.ok, JSON.stringify(start));
  (files || []).forEach(f => {
    const r = g.call('submit_file', Object.assign({ id: start.data.id }, f));
    assert.ok(r.ok, JSON.stringify(r));
  });
  const fin = g.call('submit_finish', { id: start.data.id });
  assert.ok(fin.ok, JSON.stringify(fin));
  return fin.data;
}

function login(g) {
  const r = g.call('login', { username: 'editor', password: 'pw-123' });
  assert.ok(r.ok, JSON.stringify(r));
  return r.data.session;
}

// ------------------------------------------------------------ 純函式
test('長文切段可原樣組回、每段不超過上限', () => {
  const g = createGas({ props: PROPS, quiet: true });
  const para = '這是一個句子。'.repeat(40); // 280 字
  const text = [para, para, '', para, para + '還有一句沒有句號'].join('\n') + '\n\n' + '長'.repeat(1900);
  const chunks = g.t.splitForProofread_(text, 800);
  assert.strictEqual(chunks.map(c => c.text + c.sep).join(''), text);
  assert.ok(chunks.length >= 3);
  chunks.forEach(c => assert.ok(c.text.length <= 1900));
  const short = g.t.splitForProofread_('短文。\n第二行', 800);
  assert.strictEqual(short.length, 1);
});

test('照片圖說欄位來回轉換', () => {
  const g = createGas({ props: PROPS, quiet: true });
  const photos = [{ caption: '頒獎典禮', filename: 'photo_01.jpg' }, { caption: '', filename: 'photo_02.png' }];
  const back = g.t.parsePhotosCell_(g.t.photosCell_(photos));
  eq(back, [{ caption: '頒獎典禮', filename: 'photo_01.jpg' }, { caption: '(未填圖說)', filename: 'photo_02.png' }]);
  eq(g.t.parsePhotosCell_('1. 舊格式圖說　[photo_01.jpg]'), [{ caption: '舊格式圖說', filename: 'photo_01.jpg' }]);
});

test('資料夾命名與儲存格防護', () => {
  const g = createGas({ props: PROPS, quiet: true });
  assert.strictEqual(g.t.driveFolderName_(' 王小明 ', 'a/b:c?', '（AI校正）'), '（AI校正）王小明＿abc');
  assert.strictEqual(g.t.cell_('=SUM(1)'), "'=SUM(1)");
  assert.strictEqual(g.t.cell_(2026), 2026);
  assert.strictEqual(g.t.cell_(''), '');
});

test('依模型送出正確的「關閉思考」參數', () => {
  const g = createGas({ props: PROPS, quiet: true });
  assert.strictEqual(JSON.stringify(g.t.thinkingParams_('claude-sonnet-5')), '{"thinking":{"type":"disabled"}}');
  assert.strictEqual(JSON.stringify(g.t.thinkingParams_('claude-sonnet-5-5')), '{"thinking":{"type":"between_tools"}}');
  assert.strictEqual(JSON.stringify(g.t.thinkingParams_('claude-opus-5-5')), '{"output_config":{"effort":"low"}}');
});

// ------------------------------------------------------------ 舊 Streamlit 相容
test('舊版 token 動作：上傳、create_doc、export_pdf', () => {
  const g = createGas({ props: PROPS, quiet: true });
  eq(g.post({ token: 'wrong', folder: 'x', file: {} }), { ok: false, error: 'unauthorized' });
  const up = g.post({ token: 'legacy-secret', folder: '測試＿標題', file: { name: 'a.txt', mimeType: 'text/plain', dataB64: b64('hi') } });
  assert.ok(up.ok && up.folderUrl.includes('/folders/') && up.file.url && up.file.id);
  const doc = g.post({ token: 'legacy-secret', action: 'create_doc', title: 'T', folder: 'F', columns: 1, sections: [] });
  assert.ok(doc.ok && doc.docId);
  const pdf = g.post({ token: 'legacy-secret', action: 'export_pdf', docId: doc.docId });
  assert.ok(pdf.ok && pdf.filename === 'T.pdf' && Buffer.from(pdf.dataB64, 'base64').toString().startsWith('%PDF'));
  const noLegacy = createGas({ props: Object.assign({}, PROPS, { LEGACY_TOKEN: '' }), quiet: true });
  assert.strictEqual(noLegacy.post({ token: '', file: {} }).error, 'unauthorized');
});

// ------------------------------------------------------------ 模組一：投稿
test('投稿全流程：Drive、試算表、通知信、AI 校對', () => {
  const g = createGas({ props: PROPS, quiet: true });
  const receipt = submit(g, {}, [
    { kind: 'photo', name: 'IMG_1.JPG', mime: 'image/jpeg', dataB64: b64('jpeg1'), caption: '頒獎' },
    { kind: 'photo', name: 'b.png', mime: 'image/png', dataB64: b64('png2'), caption: '' },
    { kind: 'doc', name: '原稿.docx', mime: 'application/octet-stream', dataB64: b64('docx') },
  ]);
  assert.ok(receipt.drive && receipt.sheet && receipt.mail);
  assert.strictEqual(receipt.photo_count, 2);

  const rows = sheetRows(g);
  eq(rows[0], g.t.SHEET_HEADERS.slice());
  const r = {};
  rows[0].forEach((h, i) => { r[h] = rows[1][i]; });
  assert.strictEqual(r['投稿時間'], receipt.submitted_at, '時間要照原字串存，不能被轉成日期格式');
  assert.strictEqual(r['年份'], '2026');
  assert.strictEqual(r['照片圖說'], '1. 頒獎　[photo_01.jpg]\n2. (未填圖說)　[photo_02.png]');
  assert.strictEqual(r['原始文檔'], '原稿.docx');
  assert.strictEqual(r['AI校對狀態'], '已完成');
  assert.strictEqual(r['AI校正後內文'], '第一段有錯誤。\n\n第二段沒問題。');
  assert.strictEqual(JSON.parse(r['AI修訂對照表']).length, 1);
  assert.ok(r['AI校正資料夾'].includes('/folders/'));

  const mail = g.state.mails[0];
  assert.strictEqual(mail.to, 'a@example.com,b@example.com');
  assert.strictEqual(mail.opts.replyTo, 'wang@example.com');
  assert.ok(mail.subject.startsWith('[中橋季刊投稿] 2026秋季號 · 全國團體賽冠軍之路 · 王小明'));
  assert.strictEqual(mail.opts.attachments.length, 4);
  assert.ok(mail.body.includes('AI 校對　：已完成'));

  const folderNames = Object.values(g.state.folders).map(f => f.name);
  assert.ok(folderNames.includes('王小明＿全國團體賽冠軍之路'));
  assert.ok(folderNames.includes('（AI校正）王小明＿全國團體賽冠軍之路'));
  const fileNames = Object.values(g.state.files).map(f => f.name);
  ['photo_01.jpg', 'photo_02.png', '原稿.docx', '文章內文.txt', 'metadata.json', 'AI校對後內文.txt'].forEach(n =>
    assert.ok(fileNames.includes(n), n));
  const req = g.state.claudeRequests[0];
  assert.strictEqual(req.headers['anthropic-version'], '2026-10-21');
  assert.strictEqual(req.body.model, 'claude-sonnet-5');
  eq(req.body.thinking, { type: 'disabled' });
});

test('公式開頭的標題、內文照原樣存', () => {
  const g = createGas({ props: PROPS, quiet: true });
  submit(g, { title: '=SUM(A1)', content: '- 第一點\n+ 第二點' });
  const rows = sheetRows(g);
  assert.strictEqual(rows[1][5], '=SUM(A1)');
  assert.strictEqual(rows[1][8], '- 第一點\n+ 第二點');
});

test('投稿欄位驗證與檔案限制', () => {
  const g = createGas({ props: PROPS, quiet: true });
  const bad = g.call('submit_start', { year: 2026, season: 'x', name: '', email: 'nope', title: '', category: 'x', content: '' });
  assert.ok(!bad.ok && bad.code === 'VALIDATION');
  ['請選擇刊物季別', '投稿者姓名', 'Email', '文章標題', '建議刊登單元', '內文不可空白'].forEach(s => assert.ok(bad.error.includes(s), s));
  const start = g.call('submit_start', {
    year: 2026, season: '春季號', name: 'A', email: 'a@b.co', title: 'T',
    category: '讀者心得（參賽感想、社團交流感言）', content: 'x',
  });
  assert.ok(!g.call('submit_file', { id: start.data.id, kind: 'photo', name: 'a.gif', dataB64: b64('x') }).ok);
  assert.ok(!g.call('submit_file', { id: start.data.id, kind: 'doc', name: 'a.exe', dataB64: b64('x') }).ok);
  assert.ok(!g.call('submit_file', { id: 'nope', kind: 'photo', name: 'a.png', dataB64: b64('x') }).ok);
  assert.ok(!g.call('submit_finish', { id: 'nope' }).ok);
});

test('長文分段平行校對，段落換行保留', () => {
  const g = createGas({ props: PROPS, quiet: true });
  const p = '這是錯字的句子。'.repeat(60);
  const content = [p, p, p].join('\n\n');
  submit(g, { content });
  assert.ok(g.state.claudeRequests.length >= 3, '應該分段送出');
  assert.ok(g.state.claudeRequests[1].body.messages[0].content.includes('只校對這一段'));
  const row = sheetRows(g)[1];
  assert.strictEqual(row[15], content.replace(/錯字/g, '錯誤'));
  assert.strictEqual(JSON.parse(row[16]).length, 180);
});

test('AI 失敗時投稿照常完成、狀態記為失敗', () => {
  const g = createGas({ props: PROPS, quiet: true });
  g.state.claudeFail = { code: 400, body: '{"error":"bad"}' };
  const receipt = submit(g);
  assert.ok(receipt.sheet && receipt.mail);
  assert.strictEqual(sheetRows(g)[1][14], '失敗');
  const noKey = createGas({ props: Object.assign({}, PROPS, { ANTHROPIC_API_KEY: '' }), quiet: true });
  submit(noKey);
  assert.strictEqual(sheetRows(noKey)[1][14], '');
  assert.strictEqual(noKey.state.claudeRequests.length, 0);
});

// ------------------------------------------------------------ 後台
test('登入、逾時、權限檢查', () => {
  const g = createGas({ props: PROPS, quiet: true });
  assert.strictEqual(g.call('login', { username: 'editor', password: 'x' }).error, '帳號或密碼錯誤');
  assert.strictEqual(g.call('list_submissions', {}).code, 'AUTH');
  assert.strictEqual(g.call('list_submissions', {}, 'fake').code, 'AUTH');
  const s = login(g);
  assert.ok(g.call('list_submissions', {}, s).ok);
  g.call('logout', {}, s);
  assert.strictEqual(g.call('list_submissions', {}, s).code, 'AUTH');
  for (let i = 0; i < 10; i++) g.call('login', { username: 'editor', password: 'x' });
  assert.ok(g.call('login', { username: 'editor', password: 'pw-123' }).error.includes('次數過多'));
});

test('舊版 14 欄試算表自動補欄、舊列照常讀取', () => {
  const g = createGas({ props: PROPS, quiet: true });
  const sheet = g.state.spreadsheet.sheets[0];
  sheet.maxCols = 14;
  sheet.appendRow(g.t.SHEET_HEADERS.slice(0, 14));
  sheet.appendRow(["'2026-09-08 21:05:33", 2026, "'秋季號", "'沈乃正", "'shon@example.com", "'造化弄人",
    "'讀者心得（參賽感想、社團交流感言）", "'線上直接貼純文字", "'內文", 0, '', '', "'https://drive.google.com/drive/folders/OLD", '']);
  const s = login(g);
  const items = g.call('list_submissions', {}, s).data.items;
  assert.strictEqual(sheetRows(g)[0].length, 19);
  assert.strictEqual(items[0].title, '造化弄人');
  assert.strictEqual(items[0].ai_status, '');
  assert.strictEqual(items[0].row, 2);
});

test('手動補跑 AI 校對、確認定稿寄給編輯部（不寄投稿者）', () => {
  const g = createGas({ props: Object.assign({}, PROPS, { ANTHROPIC_API_KEY: '' }), quiet: true });
  submit(g);
  submit(g, { title: '第二篇', name: '李四' });
  g.state.props.ANTHROPIC_API_KEY = 'sk-test';
  const s = login(g);
  const items = g.call('list_submissions', {}, s).data.items;
  assert.strictEqual(items[0].title, '第二篇', '最新的在前');
  const target = items[1];
  const key = { submitted_at: target.submitted_at, submitter_name: target.submitter_name, title: target.title };
  const run = g.call('run_proofread', { row: target.row, key }, s);
  assert.ok(run.ok, JSON.stringify(run));
  assert.strictEqual(run.data.item.ai_status, '已完成');
  assert.strictEqual(run.data.item.ai_revisions.length, 1);

  g.state.mails = [];
  const sent = g.call('send_final', { row: 99, key, final_text: '編輯修改後的定稿' }, s);
  assert.ok(sent.ok, JSON.stringify(sent));
  assert.ok(sent.data.item.notified);
  assert.strictEqual(sent.data.item.ai_corrected_content, '編輯修改後的定稿');
  const mail = g.state.mails[0];
  assert.strictEqual(mail.to, 'a@example.com,b@example.com');
  assert.ok(!mail.to.includes('wang@example.com'));
  assert.strictEqual(mail.opts.replyTo, 'wang@example.com');
  assert.ok(mail.subject.startsWith('[中橋季刊·AI校對定稿] 全國團體賽冠軍之路'));
  assert.ok(mail.body.includes('原句：錯字') && mail.body.includes('編輯修改後的定稿'));
  const missing = g.call('send_final', { row: 2, key: { submitted_at: 'x', submitter_name: 'y', title: 'z' }, final_text: 'a' }, s);
  assert.ok(!missing.ok && missing.error.includes('找不到'));
});

test('期別設定與補充資料', () => {
  const g = createGas({ props: PROPS, quiet: true });
  const s = login(g);
  eq(g.call('get_issue', {}, s).data, { year: null, season: null, docId: '', docUrl: '' });
  assert.strictEqual(g.call('set_issue', { year: 2026, season: '冬季號' }, s).data.season, '冬季號');
  assert.strictEqual(g.call('get_issue', {}, s).data.year, 2026);
  assert.ok(!g.call('set_issue', { year: 1, season: '冬季號' }, s).ok);

  const img = g.call('upload_supplement', { year: 2026, season: '冬季號', category: '活動花絮照片', description: '頒獎', name: 'a.jpg', mime: 'image/jpeg', dataB64: b64('x') }, s);
  assert.ok(img.ok && img.data.drive_url.includes('/file/d/'));
  assert.ok(g.call('upload_supplement', { year: 2026, season: '冬季號', category: '賽程表', description: '', name: 'b.pdf', mime: 'application/pdf', dataB64: b64('x') }, s).ok);
  assert.ok(!g.call('upload_supplement', { year: 2026, season: '冬季號', category: '賽程表', name: 'c.exe', dataB64: b64('x') }, s).ok);
  const list = g.call('list_supplements', {}, s).data.items;
  assert.strictEqual(list.length, 2);
  assert.strictEqual(list[0].filename, 'b.pdf');
  assert.ok(Object.values(g.state.folders).some(f => f.name === '【期刊補充資料】2026冬季號'));
});

test('本期預覽、生成 Google 文件（單欄／雙欄）', () => {
  const g = createGas({ props: PROPS, quiet: true });
  submit(g, { season: '冬季號' }, [{ kind: 'photo', name: 'a.jpg', mime: 'image/jpeg', dataB64: b64('x'), caption: '圖說' }]);
  submit(g, { season: '秋季號', title: '別期' });
  const s = login(g);
  assert.ok(g.call('issue_preview', {}, s).error.includes('設定本期作業期別'));
  g.call('set_issue', { year: 2026, season: '冬季號' }, s);
  g.call('upload_supplement', { year: 2026, season: '冬季號', category: '賽程表', description: '冬季賽程', name: 'b.pdf', mime: 'application/pdf', dataB64: b64('x') }, s);
  const prev = g.call('issue_preview', {}, s).data;
  assert.strictEqual(prev.sections.length, 5);
  eq(prev.sections[0].articles.map(a => a.title), ['全國團體賽冠軍之路']);
  assert.ok(prev.sections[0].articles[0].used_ai);
  eq(prev.sections[3].articles.map(a => a.title), ['【賽程表】冬季賽程']);

  const one = g.call('generate_doc', { columns: 1 }, s);
  assert.ok(one.ok, JSON.stringify(one));
  assert.strictEqual(one.data.columnStatus, '單欄');
  const two = g.call('generate_doc', { columns: 2 }, s);
  assert.strictEqual(two.data.columnStatus, '單欄（雙欄設定失敗，已回退）');
  assert.strictEqual(g.call('get_issue', {}, s).data.docId, two.data.docId);

  const doc = g.state.docs[one.data.docId];
  const texts = doc.elements.filter(e => e.type === 'p').map(e => e.text);
  ['中橋季刊', '2026 冬季號', '目錄', '焦點快訊', '全國團體賽冠軍之路', '第一段有錯誤。', '圖說'].forEach(t =>
    assert.ok(texts.includes(t), t));
  assert.ok(!texts.includes('別期'));
  assert.ok(doc.elements.some(e => e.type === 'image'));
  doc.elements.filter(e => e.type === 'p' && e.text).forEach(e => assert.strictEqual(e.color, '#000000', e.text));
  const docFolder = g.state.folders[g.state.files[one.data.docId].parent];
  assert.strictEqual(docFolder.name, '【中橋季刊】2026冬季號');

  const withDocs = createGas({ props: PROPS, quiet: true, withDocs: true });
  submit(withDocs, { season: '冬季號' });
  const s2 = login(withDocs);
  withDocs.call('set_issue', { year: 2026, season: '冬季號' }, s2);
  assert.strictEqual(withDocs.call('generate_doc', { columns: 2 }, s2).data.columnStatus, '雙欄');
  assert.strictEqual(withDocs.call('status', {}, s2).data.columns, true);
});

test('發布到 GitHub：自動建 repo、上傳、啟用 Pages、重發覆蓋', () => {
  const g = createGas({ props: PROPS, quiet: true });
  submit(g, { season: '冬季號' });
  const s = login(g);
  g.call('set_issue', { year: 2026, season: '冬季號' }, s);
  assert.ok(g.call('publish', {}, s).error.includes('先到「生成本期文件」'));
  g.call('generate_doc', { columns: 1 }, s);
  const pub = g.call('publish', {}, s);
  assert.ok(pub.ok, JSON.stringify(pub));
  assert.strictEqual(pub.data.url, 'https://lyf1228.github.io/bridge-magazine-archive/2026-winter/');
  const repo = g.state.github.repos['lyf1228/bridge-magazine-archive'];
  assert.ok(repo.pages);
  assert.ok(repo.files['2026-winter/magazine.pdf'].content.toString().startsWith('%PDF'));
  const html = repo.files['2026-winter/index.html'].content.toString();
  assert.ok(html.includes('<title>中橋季刊 2026冬季號</title>') && html.includes('pdf.js/3.11.174'));
  assert.ok(g.call('publish', {}, s).ok, '第二次發布要能覆蓋舊檔');
  assert.ok(g.state.githubRequests.every(r => r.auth === 'Bearer ghp_test'));
});

test('狀態頁', () => {
  const g = createGas({ props: PROPS, quiet: true });
  const st = g.call('status', {}, login(g)).data;
  eq(st, {
    drive: true, sheet: true, mail: ['a@example.com', 'b@example.com'],
    ai: 'claude-sonnet-5', github: 'lyf1228/bridge-magazine-archive', columns: false,
  });
});

console.log('全部通過：' + passed + ' 項');
