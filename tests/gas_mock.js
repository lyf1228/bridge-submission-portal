// 記憶體版 Google Apps Script 服務（試算表、Drive、文件、Gmail、快取、UrlFetch），
// 讓 apps_script.gs 可以在 Node 裡直接執行：單元測試與本機預覽伺服器共用。
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const SCRIPT = path.join(__dirname, '..', 'apps_script.gs');

function toBuf(data) {
  if (Buffer.isBuffer(data)) return data;
  if (typeof data === 'string') return Buffer.from(data, 'utf8');
  return Buffer.from((data || []).map(b => b & 255));
}
const toSigned = buf => Array.from(buf, b => (b > 127 ? b - 256 : b));

function makeBlob(data, mime, name) {
  const blob = {
    bytes: toBuf(data), mime: mime || 'application/octet-stream', name: name || '',
    getBytes: () => toSigned(blob.bytes),
    getDataAsString: () => blob.bytes.toString('utf8'),
    getContentType: () => blob.mime,
    getName: () => blob.name,
    setName: n => { blob.name = n; return blob; },
  };
  return blob;
}

function pad(n) { return String(n).padStart(2, '0'); }
function formatDate(date, tz, fmt) {
  const parts = {};
  new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(date).forEach(p => { parts[p.type] = p.value; });
  return fmt.replace('yyyy', parts.year).replace('MM', parts.month).replace('dd', parts.day)
    .replace('HH', parts.hour).replace('mm', parts.minute).replace('ss', parts.second);
}

// ------------------------------------------------------------------ 試算表
class Sheet {
  constructor(name) { this.name = name; this.data = []; this.maxCols = 26; }
  store(v) {
    if (typeof v === 'number' || v instanceof Date) return v;
    const s = String(v === null || v === undefined ? '' : v);
    if (s.startsWith("'")) return s.slice(1);
    if (/^[=]/.test(s)) return { error: '#ERROR!' };
    if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
    const d = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2}):(\d{2})$/);
    if (d) return { date: `${+d[1]}/${+d[2]}/${+d[3]} ${+d[4]}:${d[5]}:${d[6]}` };
    return s;
  }
  display(v) {
    if (v === undefined || v === null) return '';
    if (typeof v === 'object' && v.error) return v.error;
    if (typeof v === 'object' && v.date) return v.date;
    return String(v);
  }
  getLastRow() {
    let n = this.data.length;
    while (n > 0 && this.data[n - 1].every(v => v === '' || v === undefined)) n--;
    return n;
  }
  getLastColumn() {
    let max = 0;
    this.data.forEach(r => r.forEach((v, i) => { if (v !== '' && v !== undefined) max = Math.max(max, i + 1); }));
    return max;
  }
  getMaxColumns() { return this.maxCols; }
  insertColumnsAfter(after, n) { this.maxCols += n; }
  write(r, c, v) {
    if (c > this.maxCols) throw new Error(`Range exceeds grid limits. Max columns: ${this.maxCols}`);
    while (this.data.length < r) this.data.push([]);
    const row = this.data[r - 1];
    while (row.length < c) row.push('');
    row[c - 1] = this.store(v);
  }
  getRange(r, c, nr, nc) {
    nr = nr || 1; nc = nc || 1;
    const sheet = this;
    return {
      setValues(rows) { rows.forEach((row, i) => row.forEach((v, j) => sheet.write(r + i, c + j, v))); return this; },
      setValue(v) { sheet.write(r, c, v); return this; },
      getDisplayValues() {
        const out = [];
        for (let i = 0; i < nr; i++) {
          const row = sheet.data[r - 1 + i] || [];
          const vals = [];
          for (let j = 0; j < nc; j++) vals.push(sheet.display(row[c - 1 + j]));
          out.push(vals);
        }
        return out;
      },
    };
  }
  getDataRange() { return this.getRange(1, 1, Math.max(this.getLastRow(), 1), Math.max(this.getLastColumn(), 1)); }
  appendRow(arr) {
    const r = this.getLastRow() + 1;
    if (arr.length > this.maxCols) this.maxCols = arr.length;
    arr.forEach((v, i) => this.write(r, i + 1, v));
  }
}

class Spreadsheet {
  constructor(id) { this.id = id; this.sheets = [new Sheet('工作表1')]; }
  getSheets() { return this.sheets; }
  getSheetByName(n) { return this.sheets.find(s => s.name === n) || null; }
  insertSheet(n) { const s = new Sheet(n); this.sheets.push(s); return s; }
}

// ------------------------------------------------------------------ Drive
function createDrive(state) {
  const newId = p => p + crypto.randomBytes(9).toString('hex');
  const iter = list => { let i = 0; return { hasNext: () => i < list.length, next: () => list[i++] }; };

  function folderObj(id) {
    const f = state.folders[id];
    if (!f) throw new Error('No item with the given ID could be found: ' + id);
    return {
      getId: () => id,
      getName: () => f.name,
      getUrl: () => 'https://drive.google.com/drive/folders/' + id,
      getFoldersByName: name => iter(Object.keys(state.folders)
        .filter(k => state.folders[k].parent === id && state.folders[k].name === name).map(folderObj)),
      createFolder: name => { const nid = newId('fld'); state.folders[nid] = { name, parent: id }; return folderObj(nid); },
      createFile: blob => {
        const nid = newId('fil');
        state.files[nid] = { name: blob.name, mime: blob.mime, bytes: blob.bytes, parent: id };
        return fileObj(nid);
      },
      getFilesByName: name => iter(Object.keys(state.files)
        .filter(k => state.files[k].parent === id && state.files[k].name === name).map(fileObj)),
    };
  }
  function fileObj(id) {
    const f = state.files[id];
    if (!f) throw new Error('No item with the given ID could be found: ' + id);
    return {
      getId: () => id,
      getName: () => f.name,
      getSize: () => f.bytes.length,
      getUrl: () => (f.doc ? 'https://docs.google.com/document/d/' + id + '/edit' : 'https://drive.google.com/file/d/' + id + '/view'),
      getBlob: () => makeBlob(f.bytes, f.mime, f.name),
      getAs: mime => makeBlob(Buffer.from('%PDF-1.4 mock pdf of ' + f.name), mime, f.name + '.pdf'),
      moveTo: folder => { f.parent = folder.getId(); return fileObj(id); },
    };
  }
  return {
    DriveApp: { getFolderById: folderObj, getFileById: fileObj },
    newId,
  };
}

// ------------------------------------------------------------------ 文件
function createDocumentApp(state, newId) {
  const ParagraphHeading = { TITLE: 'TITLE', HEADING1: 'HEADING1', HEADING2: 'HEADING2' };
  const HorizontalAlignment = { CENTER: 'CENTER' };
  function para(doc, text) {
    const el = { type: 'p', text, heading: null, color: null, align: null };
    doc.elements.push(el);
    const p = {
      setHeading: h => { el.heading = h; return p; },
      setAlignment: a => { el.align = a; return p; },
      editAsText: () => {
        const t = {
          setForegroundColor: c => { el.color = c; return t; },
          setBold: () => t, setItalic: () => t, setFontSize: () => t,
        };
        return t;
      },
      asParagraph: () => p,
    };
    return p;
  }
  return {
    ParagraphHeading, HorizontalAlignment,
    create(title) {
      const id = newId('doc');
      const doc = { title, elements: [] };
      state.docs[id] = doc;
      state.files[id] = { name: title, mime: 'application/vnd.google-apps.document', bytes: Buffer.from(''), parent: 'root', doc: true };
      const body = {
        clear: () => { doc.elements = []; },
        appendParagraph: text => para(doc, text),
        appendPageBreak: () => { doc.elements.push({ type: 'pagebreak' }); },
        appendTable: rows => { doc.elements.push({ type: 'table', rows }); },
        appendImage: blob => { doc.elements.push({ type: 'image', name: blob.name }); return { getParent: () => para(doc, '') }; },
      };
      return {
        getId: () => id,
        getUrl: () => 'https://docs.google.com/document/d/' + id + '/edit',
        getBody: () => body,
        saveAndClose: () => {},
      };
    },
  };
}

// ------------------------------------------------------------------ 外部 HTTP（Claude、GitHub）
function fakeClaude(state, opts) {
  const body = JSON.parse(opts.payload);
  state.claudeRequests.push({ headers: opts.headers, body });
  if (state.claudeFail) return { code: state.claudeFail.code, body: state.claudeFail.body };
  const text = body.messages[0].content.split('---\n').slice(1).join('---\n');
  const revisions = [];
  const corrected = text.replace(/錯字/g, () => {
    revisions.push({ original: '錯字', revised: '錯誤', reason: '錯別字' });
    return '錯誤';
  });
  return {
    code: 200,
    body: JSON.stringify({
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: JSON.stringify({ corrected_text: corrected, revisions }) }],
    }),
  };
}

function fakeGithub(state, url, opts) {
  const p = url.replace('https://api.github.com', '');
  const method = (opts.method || 'get').toLowerCase();
  const gh = state.github;
  state.githubRequests.push({ method, path: p, auth: opts.headers && opts.headers.Authorization });
  let m;
  if ((m = p.match(/^\/repos\/([^/]+\/[^/]+)$/)) && method === 'get') {
    const repo = gh.repos[m[1]];
    return repo ? { code: 200, body: JSON.stringify(repo.meta) } : { code: 404, body: '{"message":"Not Found"}' };
  }
  if (p === '/user/repos' && method === 'post') {
    const b = JSON.parse(opts.payload);
    const full = gh.owner + '/' + b.name;
    gh.repos[full] = { meta: { name: b.name, default_branch: 'main', owner: { login: gh.owner } }, files: {}, pages: false };
    return { code: 201, body: JSON.stringify(gh.repos[full].meta) };
  }
  if ((m = p.match(/^\/repos\/([^/]+\/[^/]+)\/contents\/([^?]+)(\?.*)?$/))) {
    const repo = gh.repos[m[1]];
    const file = decodeURIComponent(m[2]);
    if (method === 'get') {
      const f = repo.files[file];
      return f ? { code: 200, body: JSON.stringify({ sha: f.sha }) } : { code: 404, body: '{}' };
    }
    const b = JSON.parse(opts.payload);
    const existed = Boolean(repo.files[file]);
    if (existed && b.sha !== repo.files[file].sha) return { code: 409, body: '{"message":"sha mismatch"}' };
    repo.files[file] = { sha: crypto.randomBytes(8).toString('hex'), content: Buffer.from(b.content, 'base64') };
    return { code: existed ? 200 : 201, body: '{}' };
  }
  if ((m = p.match(/^\/repos\/([^/]+\/[^/]+)\/pages$/))) {
    const repo = gh.repos[m[1]];
    if (method === 'get') return repo.pages ? { code: 200, body: '{}' } : { code: 404, body: '{}' };
    repo.pages = true;
    return { code: 201, body: '{}' };
  }
  return { code: 404, body: '{"message":"unmocked"}' };
}

// ------------------------------------------------------------------ 組裝
function createGas(options) {
  const o = options || {};
  const state = {
    props: Object.assign({}, o.props || {}),
    cache: new Map(),
    sheetId: o.sheetId || 'SHEET1',
    spreadsheet: null,
    folders: { root: { name: '我的雲端硬碟', parent: null } },
    files: {},
    docs: {},
    mails: [],
    claudeRequests: [],
    claudeFail: null,
    github: { owner: 'lyf1228', repos: {} },
    githubRequests: [],
  };
  state.spreadsheet = new Spreadsheet(state.sheetId);
  const rootId = state.props.ROOT_FOLDER_ID || 'ROOTFOLDER';
  state.folders[rootId] = { name: '中橋季刊投稿', parent: null };
  state.props.ROOT_FOLDER_ID = rootId;

  const drive = createDrive(state);
  const ctx = {
    console: o.quiet ? { log() {}, warn() {}, error() {} } : console,
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: k => (k in state.props ? state.props[k] : null),
        setProperty: (k, v) => { state.props[k] = v; },
        setProperties: obj => { Object.assign(state.props, obj); },
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: k => (state.cache.has(k) ? state.cache.get(k) : null),
        put: (k, v) => { if (String(v).length > 100000) throw new Error('Argument too large'); state.cache.set(k, String(v)); },
        remove: k => { state.cache.delete(k); },
      }),
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: {
      base64Encode: d => toBuf(d).toString('base64'),
      base64Decode: s => toSigned(Buffer.from(String(s), 'base64')),
      newBlob: (data, mime, name) => makeBlob(data, mime, name),
      formatDate,
      getUuid: () => crypto.randomUUID(),
      sleep() {},
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: s => ({ content: s, setMimeType() { return this; } }),
    },
    SpreadsheetApp: {
      openById: id => {
        if (id !== state.sheetId) throw new Error('找不到試算表 ' + id);
        return state.spreadsheet;
      },
    },
    DriveApp: drive.DriveApp,
    DocumentApp: createDocumentApp(state, drive.newId),
    MailApp: {
      sendEmail: (to, subject, body, opts) => { state.mails.push({ to, subject, body, opts: opts || {} }); },
    },
    UrlFetchApp: {
      fetch: (url, opts) => respond(url, opts),
      fetchAll: reqs => reqs.map(r => respond(r.url, r)),
    },
  };
  if (o.withDocs) {
    ctx.Docs = { Documents: { get: () => ({ body: { content: [{ endIndex: 1 }, { endIndex: 50 }] } }), batchUpdate: () => ({}) } };
  }
  function respond(url, opts) {
    let r;
    if (url.startsWith('https://api.anthropic.com/')) r = fakeClaude(state, opts);
    else if (url.startsWith('https://api.github.com/')) r = fakeGithub(state, url, opts);
    else r = { code: 404, body: 'unmocked ' + url };
    return { getResponseCode: () => r.code, getContentText: () => r.body };
  }

  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(SCRIPT, 'utf8') +
    '\nthis.__t = { splitForProofread_, parsePhotosCell_, photosCell_, driveFolderName_, gatherSections_,' +
    ' readSubmissions_, cell_, thinkingParams_, flipbookHtml_, SHEET_HEADERS, CATEGORIES };', ctx, { filename: 'apps_script.gs' });

  function post(body) {
    const out = ctx.doPost({ postData: { contents: JSON.stringify(body) } });
    return JSON.parse(out.content);
  }
  function call(action, payload, session) {
    return post({ action, payload: payload || {}, session });
  }
  return { ctx, state, t: ctx.__t, post, call };
}

module.exports = { createGas };
