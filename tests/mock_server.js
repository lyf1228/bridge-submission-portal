// 本機預覽：docs/ 網頁 ＋ 用記憶體版 Google 服務執行的 apps_script.gs。
// 執行：node tests/mock_server.js（預設 http://localhost:8790，後台帳密 editor / demo）
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { createGas } = require('./gas_mock');

const PORT = Number(process.env.PORT || 8790);
const DOCS = path.join(__dirname, '..', 'docs');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

const gas = createGas({
  quiet: true,
  props: {
    SHEET_ID: 'SHEET1',
    ADMIN_USERNAME: 'editor',
    ADMIN_PASSWORD: 'demo',
    MAIL_RECIPIENTS: 'editor-a@example.com, editor-b@example.com',
    ANTHROPIC_API_KEY: 'sk-mock',
    GITHUB_TOKEN: 'ghp_mock',
    GITHUB_REPO: 'lyf1228/bridge-magazine-archive',
  },
});

// 範例資料（全部是假的，只供本機預覽）
function seed() {
  const s = gas.call('login', { username: 'editor', password: 'demo' }).data.session;
  gas.call('set_issue', { year: 2026, season: '冬季號' }, s);
  const samples = [
    { name: '範例投稿人甲', title: '範例：冬季團體賽戰報', category: '焦點快訊（重大賽事戰報、大賽報導）',
      content: '這是一篇範例文章，用來預覽後台畫面。\n\n第二段裡有一個錯字，AI 校對會把它找出來。' },
    { name: '範例投稿人乙', title: '範例：一副牌的防禦思路', category: '橋藝教室（牌理教學、Bridge Master 解析、叫牌制度研討）',
      content: '北家開叫 1NT，南家 Stayman。\n\n防禦方首攻黑桃，莊家的錯字計畫……' },
  ];
  samples.forEach(x => {
    const start = gas.call('submit_start', {
      year: 2026, season: '冬季號', name: x.name, email: 'sample@example.com', title: x.title,
      category: x.category, content_mode: '線上直接貼純文字', content: x.content,
    });
    gas.call('submit_finish', { id: start.data.id });
  });
  gas.call('upload_supplement', {
    year: 2026, season: '冬季號', category: '賽程表', description: '範例：冬季賽程表',
    name: 'schedule.pdf', mime: 'application/pdf', dataB64: Buffer.from('%PDF sample').toString('base64'),
  }, s);
  gas.call('logout', {}, s);
}
seed();

http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/exec') {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const out = gas.ctx.doPost({ postData: { contents: Buffer.concat(chunks).toString('utf8') } });
      setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(out.content);
      }, 250);
    });
    return;
  }
  const url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/assets/config.js') {
    res.writeHead(200, { 'Content-Type': TYPES['.js'] });
    res.end("window.APP_CONFIG = { API_URL: '/exec', DIAGRAM_TOOL_URL: 'https://lyf1228.github.io/bridge-diagram-generator/' };");
    return;
  }
  const file = path.join(DOCS, url.endsWith('/') ? url + 'index.html' : url);
  if (!file.startsWith(DOCS) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}).listen(PORT, () => console.log('本機預覽：http://localhost:' + PORT + '/（後台帳密 editor / demo）'));
