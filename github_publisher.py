# -*- coding: utf-8 -*-
"""
模組五：GitHub 發布 ＋ GitHub Pages 3D 翻頁電子書
------------------------------------------------
把模組四產生的 PDF（透過 Apps Script 從 Google 文件匯出）與一個自帶 3D 翻頁效果的
靜態網頁，推到一個「專門放雜誌發行版」的 GitHub repo，並啟用 GitHub Pages，
得到像 `https://<你的帳號>.github.io/<repo>/2026-autumn/` 這樣的公開網址。

**不會**動到這個系統本身的程式碼 repo（bridge-submission-portal）。

未在 st.secrets 設定 [github] 時，`is_enabled()` 回傳 False，呼叫端略過整個模組。

secrets 範例：
    [github]
    token = "ghp_...."                       # Personal Access Token，需要 repo 權限
    repo = "lyf1228/bridge-magazine-archive"  # <帳號>/<repo 名稱>
    create_if_missing = true                  # 選填，repo 不存在時自動建立，預設 true
"""

from __future__ import annotations

import streamlit as st

_SEASON_EN = {"春季號": "spring", "夏季號": "summer", "秋季號": "autumn", "冬季號": "winter"}


def _conf() -> dict | None:
    try:
        if "github" not in st.secrets:
            return None
        c = dict(st.secrets["github"])
    except Exception:  # noqa: BLE001
        return None
    token = str(c.get("token", "")).strip()
    repo = str(c.get("repo", "")).strip()
    if not token or not repo or token.upper().startswith("PASTE_") or "/" not in repo:
        return None
    c["token"] = token
    c["repo"] = repo
    c.setdefault("create_if_missing", True)
    return c


def is_enabled() -> bool:
    return _conf() is not None


def status_text() -> str:
    c = _conf()
    return f"repo「{c['repo']}」" if c else "未設定"


def issue_path(year: int, season: str) -> str:
    return f"{year}-{_SEASON_EN.get(season, 'issue')}"


def _get_or_create_repo(gh, c: dict):
    from github import GithubException

    try:
        return gh.get_repo(c["repo"])
    except GithubException as exc:
        if exc.status != 404 or not c.get("create_if_missing", True):
            raise
        owner, name = c["repo"].split("/", 1)
        user = gh.get_user()
        return user.create_repo(
            name,
            description="中橋季刊發行版彙整（PDF ＋ 3D 翻頁電子書，由投稿系統自動發布）",
            private=False,
            auto_init=True,
        )


def _enable_pages(token: str, full_name: str, branch: str) -> None:
    """啟用 GitHub Pages（PyGithub 對 Pages API 的支援不穩定，直接打 REST API）。"""
    import requests

    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
    }
    url = f"https://api.github.com/repos/{full_name}/pages"
    resp = requests.get(url, headers=headers, timeout=30)
    if resp.status_code == 200:
        return
    requests.post(url, headers=headers, timeout=30, json={"source": {"branch": branch, "path": "/"}})


def build_flipbook_html(title: str, pdf_filename: str = "magazine.pdf") -> str:
    """
    產生一個自帶 3D 翻頁效果的靜態 HTML（純前端，PDF.js 從 CDN 載入、
    直接讀同目錄的 magazine.pdf 逐頁畫成圖，雙頁對照 + 翻頁動畫 + 紙張陰影）。
    整頁都是靜態資源，適合直接放上 GitHub Pages。
    """
    safe_title = title.replace("</", "<\\/")
    return f"""<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>{safe_title}</title>
<style>
  :root {{
    --maple-red: #BA181B;
    --amber-gold: #D4A373;
    --parchment: #FAF8F5;
    --walnut: #2B231F;
  }}
  * {{ box-sizing: border-box; }}
  body {{
    margin: 0; min-height: 100vh;
    background: linear-gradient(160deg, #2b231f 0%, #3d2f27 100%);
    color: var(--parchment);
    font-family: "Noto Serif TC", "Songti TC", "Yu Mincho", Georgia, serif;
    display: flex; flex-direction: column; align-items: center;
  }}
  header {{ text-align: center; padding: 1.4rem 1rem 0.6rem; }}
  header h1 {{ margin: 0; color: var(--amber-gold); font-size: 1.4rem; letter-spacing: 0.06em; }}
  header p {{ margin: 0.3rem 0 0; opacity: 0.75; font-size: 0.85rem; }}

  #stage {{
    perspective: 2400px;
    width: min(92vw, 1000px);
    aspect-ratio: 1.55 / 1;
    margin: 1.2rem 0;
    position: relative;
  }}
  #book {{
    width: 100%; height: 100%;
    display: flex;
    box-shadow: 0 18px 55px rgba(0,0,0,0.55), 0 2px 0 rgba(255,255,255,0.05) inset;
    border-radius: 4px;
    overflow: hidden;
    background: #111;
  }}
  .page {{
    flex: 1 1 50%;
    background: #fff center/contain no-repeat;
    position: relative;
  }}
  .page.left {{ border-right: 1px solid rgba(0,0,0,0.15); box-shadow: inset -14px 0 24px -18px rgba(0,0,0,0.45); }}
  .page.right {{ box-shadow: inset 14px 0 24px -18px rgba(0,0,0,0.45); }}
  .page img {{ width: 100%; height: 100%; object-fit: contain; display: block; }}

  #book.flipping {{ animation: flip 0.5s ease-in-out; }}
  @keyframes flip {{
    0%   {{ transform: rotateY(0deg); }}
    50%  {{ transform: rotateY(6deg) scale(0.98); filter: brightness(0.85); }}
    100% {{ transform: rotateY(0deg); }}
  }}

  #controls {{ display: flex; align-items: center; gap: 1.2rem; padding-bottom: 2rem; }}
  button {{
    background: linear-gradient(135deg, var(--maple-red) 0%, var(--amber-gold) 130%);
    color: #fff; border: none; border-radius: 999px;
    width: 46px; height: 46px; font-size: 1.2rem; cursor: pointer;
    box-shadow: 0 4px 14px rgba(186,24,27,0.35);
  }}
  button:disabled {{ opacity: 0.35; cursor: default; }}
  #pageInfo {{ min-width: 6em; text-align: center; opacity: 0.85; font-size: 0.9rem; }}
  #loading {{ opacity: 0.7; padding: 3rem 1rem; text-align: center; }}
  a.pdf-link {{ color: var(--amber-gold); }}
</style>
</head>
<body>
  <header>
    <h1>🍁 {safe_title}</h1>
    <p>中橋季刊 · 3D 翻頁電子期刊 —— 點兩側箭頭翻頁，或直接
      <a class="pdf-link" href="{pdf_filename}" target="_blank" rel="noopener">下載 PDF</a>
    </p>
  </header>

  <div id="loading">電子書載入中…</div>
  <div id="stage" style="display:none">
    <div id="book">
      <div class="page left"><img id="imgLeft" alt="" /></div>
      <div class="page right"><img id="imgRight" alt="" /></div>
    </div>
  </div>
  <div id="controls" style="display:none">
    <button id="prevBtn" aria-label="上一頁">‹</button>
    <span id="pageInfo">- / -</span>
    <button id="nextBtn" aria-label="下一頁">›</button>
  </div>

  <script src="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js"></script>
  <script>
    const PDF_URL = "{pdf_filename}";
    pdfjsLib.GlobalWorkerOptions.workerSrc =
      "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

    let pdfDoc = null;
    let spread = 0; // 0 = 封面單頁, 之後每次 +2
    const pageCache = {{}};

    async function renderPage(num) {{
      if (pageCache[num]) return pageCache[num];
      const page = await pdfDoc.getPage(num);
      const viewport = page.getViewport({{ scale: 2 }});
      const canvas = document.createElement("canvas");
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await page.render({{ canvasContext: canvas.getContext("2d"), viewport }}).promise;
      const url = canvas.toDataURL("image/jpeg", 0.85);
      pageCache[num] = url;
      return url;
    }}

    function totalSpreads() {{
      return Math.ceil((pdfDoc.numPages - 1) / 2) + 1;
    }}

    async function showSpread(s) {{
      const book = document.getElementById("book");
      book.classList.add("flipping");
      setTimeout(() => book.classList.remove("flipping"), 500);

      const imgLeft = document.getElementById("imgLeft");
      const imgRight = document.getElementById("imgRight");
      if (s === 0) {{
        imgLeft.src = "";
        imgLeft.style.visibility = "hidden";
        imgRight.style.visibility = "visible";
        imgRight.src = await renderPage(1);
      }} else {{
        const leftNum = 2 * s;
        const rightNum = 2 * s + 1;
        imgLeft.style.visibility = "visible";
        imgLeft.src = leftNum <= pdfDoc.numPages ? await renderPage(leftNum) : "";
        imgRight.style.visibility = rightNum <= pdfDoc.numPages ? "visible" : "hidden";
        imgRight.src = rightNum <= pdfDoc.numPages ? await renderPage(rightNum) : "";
      }}
      document.getElementById("pageInfo").textContent =
        `第 ${{s === 0 ? 1 : 2 * s}} 頁 / 共 ${{pdfDoc.numPages}} 頁`;
      document.getElementById("prevBtn").disabled = s === 0;
      document.getElementById("nextBtn").disabled = s >= totalSpreads() - 1;
    }}

    async function init() {{
      try {{
        pdfDoc = await pdfjsLib.getDocument(PDF_URL).promise;
        document.getElementById("loading").style.display = "none";
        document.getElementById("stage").style.display = "block";
        document.getElementById("controls").style.display = "flex";
        await showSpread(0);
      }} catch (err) {{
        document.getElementById("loading").textContent = "電子書載入失敗：" + err;
      }}
    }}

    document.getElementById("prevBtn").addEventListener("click", () => {{
      if (spread > 0) {{ spread--; showSpread(spread); }}
    }});
    document.getElementById("nextBtn").addEventListener("click", () => {{
      if (spread < totalSpreads() - 1) {{ spread++; showSpread(spread); }}
    }});
    document.addEventListener("keydown", (e) => {{
      if (e.key === "ArrowLeft") document.getElementById("prevBtn").click();
      if (e.key === "ArrowRight") document.getElementById("nextBtn").click();
    }});

    init();
  </script>
</body>
</html>
"""


def publish_issue(year: int, season: str, pdf_bytes: bytes, flipbook_html: str) -> str | None:
    """
    把本期 PDF ＋ 3D 翻頁電子書首頁推到 GitHub，啟用 Pages，回傳公開網址。
    失敗回傳 None（用 st.warning 顯示原因，此函式只在後台呼叫）。
    """
    c = _conf()
    if not c:
        return None
    try:
        from github import Github, GithubException

        gh = Github(c["token"])
        repo = _get_or_create_repo(gh, c)
        branch = repo.default_branch or "main"
        prefix = issue_path(year, season)

        def _put(path: str, content: bytes, message: str) -> None:
            try:
                existing = repo.get_contents(path, ref=branch)
                repo.update_file(path, message, content, existing.sha, branch=branch)
            except GithubException:
                repo.create_file(path, message, content, branch=branch)

        _put(f"{prefix}/magazine.pdf", pdf_bytes, f"發布 {year} {season} PDF")
        _put(f"{prefix}/index.html", flipbook_html.encode("utf-8"), f"發布 {year} {season} 電子書")

        try:
            _enable_pages(c["token"], repo.full_name, branch)
        except Exception:  # noqa: BLE001 - Pages 啟用失敗不影響檔案已推上去
            pass

        return f"https://{repo.owner.login}.github.io/{repo.name}/{prefix}/"
    except Exception as exc:  # noqa: BLE001
        st.warning(f"發布到 GitHub 失敗：{exc}")
        return None
