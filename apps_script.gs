/**
 * 中橋季刊投稿系統 — Google Drive / Docs 收檔 Web App
 * ===========================================================================
 * 作用：接收投稿系統送來的請求，用「你的身分」操作 Drive／建立 Google 文件。
 * 個人 Gmail 的服務帳戶沒有 Drive 容量，所以改用這支以你身分執行的小程式代勞。
 *
 * 一次性設定步驟：
 *   1. 到 https://script.google.com/ → 新增專案
 *   2. 把本檔全部內容貼進 Code.gs（覆蓋原本內容）
 *   3. 修改下面兩個常數：
 *        ROOT_FOLDER_ID —— 你的目標資料夾 ID（資料夾網址 /folders/ 後面那串）
 *        TOKEN          —— 自訂一組通關密語（英數即可），等一下要填進 secrets.toml
 *   4.（模組四要用「雙欄」才需要這步，只用單欄可跳過）
 *      左側「服務」旁的 ＋ → 搜尋「Google Docs API」→ 加入
 *      （這樣才能呼叫進階的 Docs 服務來設定雙欄排版）
 *   5. 右上「部署 → 新增部署作業 → 類型選『網頁應用程式』」
 *        - 執行身分：我（你的帳號）
 *        - 誰可以存取：任何人
 *      按「部署」，第一次會要求授權 → 允許
 *   6. 複製「網頁應用程式」網址（.../exec 結尾），填進 secrets.toml 的 [drive] webapp_url
 *
 *   之後若修改程式，要「部署 → 管理部署作業 → 編輯(鉛筆) → 版本選『新版本』→ 部署」
 *   才會生效（網址不變）。
 * ===========================================================================
 */

// ↓↓↓ 貼進 script.google.com 後，把 TOKEN 換成 secrets.toml [drive] token 裡那一串 ↓↓↓
const ROOT_FOLDER_ID = '1EoO3z1L0lz6MgryLPeJby_GRPHMHvO-R';   // 你的 Drive 目標資料夾
const TOKEN = 'PUT_THE_SAME_TOKEN_AS_secrets_toml';           // 兩邊必須一字不差
// ↑↑↑ ↑↑↑


function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents);
    if (body.token !== TOKEN) {
      return _json({ ok: false, error: 'unauthorized' });
    }

    switch (body.action) {
      case 'create_doc':
        return _json(_createIssueDoc(body));
      case 'export_pdf':
        return _json(_exportDocAsPdf(body));
      default:
        return _json(_uploadFile(body));
    }
  } catch (err) {
    return _json({ ok: false, error: String(err) });
  }
}

function doGet() {
  return _json({ ok: true, service: 'bridge-magazine drive intake' });
}


// --------------------------------------------------------------------------- #
// 既有功能：上傳單一檔案到（子）資料夾（模組一／二／三沿用）
// --------------------------------------------------------------------------- #
function _uploadFile(body) {
  const root = DriveApp.getFolderById(ROOT_FOLDER_ID);
  let target = root;
  if (body.folder) {
    const name = String(body.folder).replace(/[\\/:*?"<>|]/g, '_');
    const it = root.getFoldersByName(name);
    target = it.hasNext() ? it.next() : root.createFolder(name);
  }

  const f = body.file;
  const blob = Utilities.newBlob(
    Utilities.base64Decode(f.dataB64),
    f.mimeType || 'application/octet-stream',
    f.name
  );
  const created = target.createFile(blob);

  return {
    ok: true,
    folderUrl: target.getUrl(),
    file: { name: f.name, url: created.getUrl(), id: created.getId() }
  };
}


// --------------------------------------------------------------------------- #
// 模組四：一鍵生成本期 Google 文件（智慧目錄歸納 + 雙欄排版 + 封面封底）
// --------------------------------------------------------------------------- #
/**
 * body 結構：
 * {
 *   action: "create_doc",
 *   title: "2026 秋季號",
 *   folder: "【中橋季刊】2026秋季號",     // 產出的 Doc 放進這個（子）資料夾
 *   columns: 1 或 2,
 *   themeColor: "#BA181B",              // 當季主題色（標題用）
 *   cover: { title, subtitle, issueLabel, copyright },
 *   sections: [
 *     { heading: "焦點快訊", articles: [
 *         { title, author, body, images: [{fileId, caption} 或 {folderId, filename, caption}] }
 *     ]}
 *   ],
 *   backCover: "版權聲明文字…"
 * }
 */
function _createIssueDoc(body) {
  const root = DriveApp.getFolderById(ROOT_FOLDER_ID);
  let target = root;
  if (body.folder) {
    const name = String(body.folder).replace(/[\\/:*?"<>|]/g, '_');
    const it = root.getFoldersByName(name);
    target = it.hasNext() ? it.next() : root.createFolder(name);
  }

  const doc = DocumentApp.create(body.title || '中橋季刊');
  const docFile = DriveApp.getFileById(doc.getId());
  // DocumentApp.create() 預設建在「我的雲端硬碟」根目錄，這裡搬到目標資料夾
  DriveApp.getRootFolder().removeFile(docFile);
  target.addFile(docFile);

  const b = doc.getBody();
  b.clear();
  const theme = body.themeColor || '#BA181B';

  // ---- 封面 ----
  const cover = body.cover || {};
  const t = b.appendParagraph(cover.title || body.title || '中橋季刊');
  t.setHeading(DocumentApp.ParagraphHeading.TITLE);
  t.setForegroundColor(theme);
  t.setAlignment(DocumentApp.HorizontalAlignment.CENTER);
  if (cover.issueLabel) {
    const p = b.appendParagraph(cover.issueLabel);
    p.setAlignment(DocumentApp.HorizontalAlignment.CENTER);
    p.editAsText().setForegroundColor('#6f5b4e').setItalic(true);
  }
  if (cover.subtitle) {
    const p = b.appendParagraph(cover.subtitle);
    p.setAlignment(DocumentApp.HorizontalAlignment.CENTER);
  }
  b.appendPageBreak();

  // ---- 目錄 ----
  const tocHeading = b.appendParagraph('目錄');
  tocHeading.setHeading(DocumentApp.ParagraphHeading.HEADING1);
  tocHeading.setForegroundColor(theme);
  (body.sections || []).forEach(function (sec) {
    const sh = b.appendParagraph('【' + sec.heading + '】');
    sh.editAsText().setBold(true);
    (sec.articles || []).forEach(function (a) {
      b.appendParagraph('　・' + a.title + (a.author ? '　— ' + a.author : ''));
    });
  });
  b.appendPageBreak();

  // ---- 內文（依四大分類分節）----
  (body.sections || []).forEach(function (sec) {
    if (!sec.articles || !sec.articles.length) return;
    const h = b.appendParagraph(sec.heading);
    h.setHeading(DocumentApp.ParagraphHeading.HEADING1);
    h.setForegroundColor(theme);

    sec.articles.forEach(function (a) {
      const ah = b.appendParagraph(a.title);
      ah.setHeading(DocumentApp.ParagraphHeading.HEADING2);
      ah.setForegroundColor(theme);
      if (a.author) {
        const ap = b.appendParagraph('投稿人：' + a.author);
        ap.editAsText().setItalic(true).setForegroundColor('#6f5b4e');
      }
      String(a.body || '').split('\n').forEach(function (line) {
        if (line.trim()) b.appendParagraph(line);
      });
      (a.images || []).forEach(function (img) {
        try {
          let blob = null;
          if (img.fileId) {
            blob = DriveApp.getFileById(img.fileId).getBlob();
          } else if (img.folderId && img.filename) {
            const folder = DriveApp.getFolderById(img.folderId);
            const it = folder.getFilesByName(img.filename);
            if (it.hasNext()) blob = it.next().getBlob();
          }
          if (blob) {
            b.appendImage(blob).getParentContainer().asParagraph()
              .setAlignment(DocumentApp.HorizontalAlignment.CENTER);
            if (img.caption) {
              const cp = b.appendParagraph(img.caption);
              cp.setAlignment(DocumentApp.HorizontalAlignment.CENTER);
              cp.editAsText().setItalic(true).setFontSize(9);
            }
          }
        } catch (imgErr) {
          b.appendParagraph('（圖片載入失敗：' + (img.filename || img.fileId) + '）');
        }
      });
    });
    b.appendPageBreak();
  });

  // ---- 封底 ----
  if (body.backCover) {
    const bc = b.appendParagraph(body.backCover);
    bc.setAlignment(DocumentApp.HorizontalAlignment.CENTER);
    bc.editAsText().setFontSize(9).setForegroundColor('#6f5b4e');
  }

  doc.saveAndClose();

  let columnStatus = '單欄';
  let columnError = '';
  if (Number(body.columns) === 2) {
    try {
      _applyTwoColumns(doc.getId());
      columnStatus = '雙欄';
    } catch (colErr) {
      columnError = String(colErr);
      columnStatus = '單欄（雙欄設定失敗，已回退）';
    }
  }

  return {
    ok: true,
    docId: doc.getId(),
    docUrl: doc.getUrl(),
    columnStatus: columnStatus,
    columnError: columnError
  };
}

/**
 * 用進階 Google Docs 服務（Advanced Service）把整份文件內文設為雙欄。
 * 需要在 Apps Script 專案啟用「Google Docs API」進階服務，否則 `Docs` 未定義會拋錯，
 * 由呼叫端 try/catch 接住、自動回退成單欄。
 */
function _applyTwoColumns(docId) {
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
            { width: { magnitude: 233, unit: 'PT' }, paddingEnd: { magnitude: 0, unit: 'PT' } }
          ]
        },
        fields: 'columnProperties,columnSeparatorStyle'
      }
    }]
  }, docId);
}


// --------------------------------------------------------------------------- #
// 模組五：把 Google 文件匯出成 PDF（供發布到 GitHub Pages 用）
// --------------------------------------------------------------------------- #
function _exportDocAsPdf(body) {
  const file = DriveApp.getFileById(body.docId);
  const pdfBlob = file.getAs('application/pdf');
  return {
    ok: true,
    filename: (file.getName() || 'magazine') + '.pdf',
    mimeType: 'application/pdf',
    dataB64: Utilities.base64Encode(pdfBlob.getBytes())
  };
}


function _json(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
