// 讀者投稿表單：瀏覽器解析 Word／PDF，分步上傳到 Apps Script。
(function () {
  const { SEASONS, CATEGORIES, MAX_FILE_BYTES, call, fileToBase64, h, loadScript } = window.BM;
  const $ = id => document.getElementById(id);
  const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
  const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
  const MAMMOTH = 'https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.8.0/mammoth.browser.min.js';

  let parsedText = '';
  let photoFiles = [];

  // ---------------------------------------------------------------- 初始畫面
  $('year').value = new Date().getFullYear();
  SEASONS.forEach((s, i) => $('seasons').append(
    h('label', {}, h('input', { type: 'radio', name: 'season', value: s, checked: i === 0 }), ' ' + s)));
  CATEGORIES.forEach(c => $('category').append(h('option', { value: c, text: c })));
  $('diagramLink').href = window.APP_CONFIG.DIAGRAM_TOOL_URL;

  const mode = () => document.querySelector('input[name="mode"]:checked').value;
  document.querySelectorAll('input[name="mode"]').forEach(r => r.addEventListener('change', () => {
    $('docBlock').hidden = mode() !== '上傳文件檔（DOCX / PDF）';
  }));

  // ---------------------------------------------------------------- 文章檔解析
  async function extractDocx(file) {
    await loadScript(MAMMOTH);
    const result = await window.mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
    return result.value.replace(/\r/g, '').replace(/\n\n/g, '\n').trim();
  }

  async function extractPdf(file) {
    await loadScript(PDFJS + 'pdf.min.js');
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js';
    const pdf = await window.pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
    const pages = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const content = await (await pdf.getPage(n)).getTextContent();
      pages.push(content.items.map(it => it.str + (it.hasEOL ? '\n' : '')).join(''));
    }
    // PDF 常把「一、二」等字存成外觀相同的康熙部首字元，換回一般中文字（標點不動）
    return pages.join('\n\n').replace(/[⺀-⿟]/g, ch => ch.normalize('NFKC')).trim();
  }

  $('docFile').addEventListener('change', async () => {
    const file = $('docFile').files[0];
    parsedText = '';
    $('useParsed').hidden = true;
    if (!file) { $('docStatus').textContent = ''; return; }
    const ext = (file.name.toLowerCase().match(/\.[a-z0-9]+$/) || [''])[0];
    if (file.size > MAX_FILE_BYTES) { $('docStatus').textContent = '⚠️ 檔案超過 25 MB，請壓縮後再上傳。'; return; }
    $('docStatus').textContent = '正在解析「' + file.name + '」…';
    try {
      if (ext === '.docx') parsedText = await extractDocx(file);
      else if (ext === '.pdf') parsedText = await extractPdf(file);
      else if (ext === '.txt') parsedText = (await file.text()).trim();
      else throw new Error('僅支援 .docx / .pdf / .txt 檔案');
      if (!$('content').value.trim()) {
        $('content').value = parsedText;
        $('docStatus').textContent = '✅ 已解析「' + file.name + '」，共 ' + parsedText.length + ' 字，已放進下方編輯框，可直接微調。';
      } else {
        $('docStatus').textContent = '✅ 已解析「' + file.name + '」，共 ' + parsedText.length + ' 字。下方編輯框已有文字，要改用解析結果請按下面按鈕。';
        $('useParsed').hidden = false;
      }
    } catch (err) {
      $('docStatus').textContent = '⚠️ 解析失敗：' + err.message + '（仍可直接把文字貼到下方）';
    }
  });

  $('useParsed').addEventListener('click', () => {
    $('content').value = parsedText;
    $('useParsed').hidden = true;
  });

  // ---------------------------------------------------------------- 照片與圖說
  $('photos').addEventListener('change', () => {
    const kept = {};
    document.querySelectorAll('.caption-input').forEach(inp => { kept[inp.dataset.key] = inp.value; });
    photoFiles = Array.from($('photos').files);
    const list = $('photoList');
    list.textContent = '';
    photoFiles.forEach((f, i) => {
      const key = f.name + '|' + f.size;
      const img = h('img', { alt: '照片 ' + (i + 1) + ' 預覽' });
      img.src = URL.createObjectURL(f);
      const tooBig = f.size > MAX_FILE_BYTES;
      list.append(h('div', { class: 'photo-item' },
        img,
        h('div', { class: 'field' },
          h('label', { for: 'cap' + i, text: '照片 ' + (i + 1) + ' 圖說（' + f.name + '）' }),
          h('input', { id: 'cap' + i, type: 'text', class: 'caption-input', 'data-key': key, maxlength: '500',
            placeholder: '請輸入這張照片的圖說…', value: kept[key] || '' }),
          tooBig ? h('div', { text: '⚠️ 這張照片超過 25 MB，請縮小後再上傳。' }) : null)));
    });
  });

  // ---------------------------------------------------------------- 送出
  function collect() {
    return {
      year: Number($('year').value),
      season: (document.querySelector('input[name="season"]:checked') || {}).value,
      name: $('name').value.trim(),
      email: $('email').value.trim(),
      title: $('title').value.trim(),
      category: $('category').value,
      content_mode: mode(),
      content: $('content').value.trim(),
    };
  }

  function validate(p) {
    const errors = [];
    if (!(p.year >= 2000 && p.year <= 2100)) errors.push('請填寫正確的西元年份。');
    if (!p.name) errors.push('請填寫投稿者姓名。');
    if (!EMAIL_RE.test(p.email)) errors.push('請填寫正確格式的聯絡 Email。');
    if (!p.title) errors.push('請填寫文章標題。');
    if (!p.content) errors.push('文章內文不可空白（請貼上文字或上傳檔案解析）。');
    if (photoFiles.some(f => f.size > MAX_FILE_BYTES)) errors.push('有照片超過 25 MB，請縮小後再上傳。');
    const doc = $('docFile').files[0];
    if (p.content_mode !== '線上直接貼純文字' && doc && doc.size > MAX_FILE_BYTES) errors.push('文章檔超過 25 MB。');
    return errors;
  }

  function showErrors(list) {
    $('errors').hidden = !list.length;
    $('errors').textContent = list.map(e => '⚠️ ' + e).join('\n');
    if (list.length) $('errors').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  $('form').addEventListener('submit', async ev => {
    ev.preventDefault();
    const p = collect();
    const errors = validate(p);
    showErrors(errors);
    if (errors.length) return;

    const btn = $('submitBtn');
    const progress = $('progress');
    btn.disabled = true;
    try {
      progress.textContent = '正在建立投稿…';
      const { id } = await call('submit_start', p);

      const captions = Array.from(document.querySelectorAll('.caption-input')).map(i => i.value.trim());
      for (let i = 0; i < photoFiles.length; i++) {
        progress.textContent = '正在上傳照片 ' + (i + 1) + ' / ' + photoFiles.length + '（' + photoFiles[i].name + '）…';
        await call('submit_file', {
          id, kind: 'photo', name: photoFiles[i].name, mime: photoFiles[i].type || 'image/jpeg',
          caption: captions[i] || '', dataB64: await fileToBase64(photoFiles[i]),
        });
      }
      const doc = $('docFile').files[0];
      if (p.content_mode !== '線上直接貼純文字' && doc) {
        progress.textContent = '正在上傳文章檔…';
        await call('submit_file', {
          id, kind: 'doc', name: doc.name, mime: doc.type || 'application/octet-stream', dataB64: await fileToBase64(doc),
        });
      }

      progress.textContent = '正在送出投稿，請稍候（約需半分鐘）…';
      showReceipt(await call('submit_finish', { id }));
    } catch (err) {
      showErrors([err.message]);
      progress.textContent = '';
    } finally {
      btn.disabled = false;
    }
  });

  function showReceipt(r) {
    const routes = [];
    routes.push(r.drive ? '原稿與照片已存入編輯部 Google Drive 📁' : 'Drive 上傳未完成');
    routes.push(r.sheet ? '已寫入編輯部 Google Sheets ☁️' : 'Google Sheets 同步未完成');
    routes.push(r.mail ? '已 email 通知編輯部 📧' : '通知信寄送未完成');
    $('receiptIssue').firstChild.textContent = r.year + ' ' + r.season;
    $('receiptLine1').textContent = '投稿人：' + r.submitter_name + '　|　標題：《' + r.title + '》';
    $('receiptLine2').textContent = '建議單元：' + String(r.category).split('（')[0] + '　|　照片 ' + r.photo_count + ' 張';
    $('receiptTime').textContent = '收稿時間：' + r.submitted_at;
    $('receiptRoutes').textContent = routes.join('　');
    $('formView').hidden = true;
    $('receiptView').hidden = false;
    $('progress').textContent = '';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  $('againBtn').addEventListener('click', () => {
    ['title', 'content'].forEach(k => { $(k).value = ''; });
    $('docFile').value = '';
    $('photos').value = '';
    $('photoList').textContent = '';
    $('docStatus').textContent = '';
    photoFiles = [];
    parsedText = '';
    showErrors([]);
    $('receiptView').hidden = true;
    $('formView').hidden = false;
  });
})();
