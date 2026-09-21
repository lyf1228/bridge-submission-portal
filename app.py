# -*- coding: utf-8 -*-
"""
中橋季刊線上投稿與後台審稿系統 (Bridge Magazine Portal)
------------------------------------------------------
秋日紅楓風格

功能：
  模組一：前台讀者投稿表單（免登入）
  模組二：後台編輯審稿管理區（帳密驗證）

Designed & Developed by LuLu
"""

from __future__ import annotations

import io
import json
import re
import zipfile
from datetime import datetime
from pathlib import Path

import streamlit as st
from PIL import Image

import gdrive
import github_publisher
import mailer
import proofreader
import storage

# --------------------------------------------------------------------------- #
# 常數設定
# --------------------------------------------------------------------------- #
APP_TITLE = "中橋季刊 · 線上投稿與審稿系統"
SUBMISSIONS_DIR = Path(__file__).parent / "submissions"


def _secret(section: str, key: str, default: str) -> str:
    """讀 st.secrets[section][key]，未設定時回傳 default。"""
    try:
        return str(st.secrets[section][key])
    except Exception:  # noqa: BLE001
        return default


# 管理員帳密：優先讀 secrets[app]，未設定時用預設值
# 管理員帳密只從 st.secrets[app] 讀取（原始碼不放預設密碼）。
# 本機用 .streamlit/secrets.toml，雲端用 Streamlit Cloud 的 Secrets。
ADMIN_USERNAME = _secret("app", "admin_username", "admin")
ADMIN_PASSWORD = _secret("app", "admin_password", "")

DIAGRAM_TOOL_URL = "https://bridge-diagram-generator.streamlit.app/"

SEASONS = ["春季號", "夏季號", "秋季號", "冬季號"]
SEASON_KEY = {"春季號": "春", "夏季號": "夏", "秋季號": "秋", "冬季號": "冬"}

CATEGORIES = [
    "焦點快訊（重大賽事戰報、大賽報導）",
    "橋海漫遊（人物專訪、歷史回顧、交流故事、文藝隨筆）",
    "橋藝教室（牌理教學、Bridge Master 解析、叫牌制度研討）",
    "橋訊公告（協會會務、賽程資訊、榜單公文）",
    "讀者心得（參賽感想、社團交流感言）",
]

IMAGE_EXTS = {".png", ".jpg", ".jpeg"}
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

# 模組三：補充資料類別
SUPPLEMENT_CATEGORIES = ["賽程表", "公告公文", "活動花絮照片", "臨時插圖", "其他"]
SUPPLEMENTS_DIR = Path(__file__).parent / "supplements"

# 模組三：各季專屬主題色（僅套用在編輯後台，公開投稿頁維持固定的秋日紅楓風格）
SEASON_THEMES = {
    "春季號": {"label": "嫩綠活力", "primary": "#4C8C4A", "secondary": "#6FA85C",
               "accent": "#A9D18E", "bg": "#F5FAF2", "text": "#25361F"},
    "夏季號": {"label": "海洋晴空藍", "primary": "#0E7FBF", "secondary": "#2E6E8E",
               "accent": "#7FD1E8", "bg": "#F0FAFE", "text": "#173A4A"},
    "秋季號": {"label": "秋風紅楓葉", "primary": "#BA181B", "secondary": "#9E2A2B",
               "accent": "#D4A373", "bg": "#FAF8F5", "text": "#2B231F"},
    "冬季號": {"label": "冷冽銀白", "primary": "#5B6B73", "secondary": "#48555C",
               "accent": "#C8D0D4", "bg": "#F7F9FA", "text": "#2E3538"},
}


def season_theme_css(season: str) -> str:
    """回傳覆寫 --maple-red-1 等 5 個 CSS 變數的 <style> 區塊，套用當季主題色。"""
    t = SEASON_THEMES.get(season, SEASON_THEMES["秋季號"])
    return (
        "<style>:root {"
        f"--maple-red-1:{t['primary']};--maple-red-2:{t['secondary']};"
        f"--amber-gold:{t['accent']};--parchment:{t['bg']};--walnut:{t['text']};"
        "}</style>"
    )


# --------------------------------------------------------------------------- #
# 頁面設定與主題樣式（秋日紅楓風格）
# --------------------------------------------------------------------------- #
st.set_page_config(page_title=APP_TITLE, page_icon="🍁", layout="centered")

CUSTOM_CSS = """
<style>
:root {
    --maple-red-1: #BA181B;
    --maple-red-2: #9E2A2B;
    --amber-gold: #D4A373;
    --parchment:  #FAF8F5;
    --walnut:     #2B231F;
}

/* 全域底色與文字 */
.stApp {
    background-color: var(--parchment);
    color: var(--walnut);
}
.stApp, .stApp p, .stApp label,
.stApp span:not([data-testid="stIconMaterial"]),
.stApp div {
    font-family: "Noto Serif TC", "Songti TC", "Yu Mincho", "Georgia", serif;
}
/* Streamlit 的圖示（展開箭頭、側欄收合鍵…）用專屬圖示字型畫成小圖案，
   上面那條全域字體規則會把它們變回純文字、跟旁邊標題重疊——這裡救回來。 */
[data-testid="stIconMaterial"] {
    font-family: "Material Symbols Rounded", sans-serif !important;
}
h1, h2, h3, h4 {
    color: var(--maple-red-2) !important;
    letter-spacing: 0.04em;
}

/* ---- 放大字級，方便閱讀（內文 ≥ 14pt） ---- */
html, body, .stApp { font-size: 17px; }
.stApp p, .stApp li, .stApp label,
[data-testid="stMarkdownContainer"] p,
[data-testid="stMarkdownContainer"] li {
    font-size: 1.06rem !important;      /* ≈ 18px */
    line-height: 1.9;
}
.stApp h3 { font-size: 1.5rem !important; }
.stApp h4 { font-size: 1.22rem !important; }
/* 表單輸入文字 */
.stTextInput input, .stNumberInput input,
.stSelectbox div[data-baseweb="select"] div,
.stRadio label p, [data-testid="stWidgetLabel"] p {
    font-size: 1.05rem !important;
}
/* 文章內文／圖說等閱讀區塊 ≈ 15pt */
.stTextArea textarea {
    font-size: 1.18rem !important;      /* ≈ 20px */
    line-height: 1.95;
}
.mp-article {
    font-size: 1.2rem;
    line-height: 2.05;
    white-space: pre-wrap;
    color: var(--walnut);
}
.mp-caption { font-size: 1.08rem; color: #5f4b3f; }
[data-testid="stDataFrame"] { font-size: 1.02rem; }
.stButton > button, .stDownloadButton > button,
.stFormSubmitButton > button, .stLinkButton > a {
    font-size: 1.06rem !important;
}

/* 頂部橫幅：簡潔米白，只有標題旁一朵楓葉 */
.mp-header {
    margin: -1rem -1rem 1.6rem -1rem;
    padding: 2rem 1.4rem 1.5rem 1.4rem;
    background: linear-gradient(135deg, #fdfbf8 0%, #f6efe6 100%);
    border-bottom: 2px solid var(--amber-gold);
}
.mp-header h1 {
    margin: 0;
    font-size: 1.9rem;
    color: var(--maple-red-1) !important;
}
.mp-header .mp-sub {
    margin-top: 0.35rem;
    font-size: 0.95rem;
    color: #6f5b4e;
    letter-spacing: 0.14em;
}
.mp-leaf-strip {
    margin-top: 1rem;
    height: 3px;
    background: repeating-linear-gradient(
        90deg,
        var(--maple-red-1) 0 22px,
        var(--amber-gold) 22px 30px,
        transparent 30px 52px
    );
    border-radius: 2px;
}

/* 卡片：圓角細邊框 + 微光陰影 */
.mp-card {
    background: #ffffff;
    border: 1px solid rgba(212,163,115,0.55);
    border-radius: 16px;
    padding: 1.25rem 1.4rem;
    margin: 0.9rem 0 1.2rem 0;
    box-shadow: 0 6px 22px rgba(158,42,43,0.08), 0 1px 0 rgba(255,255,255,0.7) inset;
}
.mp-info {
    background: linear-gradient(135deg, #fff7ee 0%, #fdeede 100%);
    border: 1px solid var(--amber-gold);
    border-left: 5px solid var(--maple-red-1);
    border-radius: 12px;
    padding: 1rem 1.15rem;
    margin: 0.8rem 0 1.1rem 0;
    font-size: 0.94rem;
    line-height: 1.7;
}
.mp-receipt {
    background: linear-gradient(135deg, #fff8f0 0%, #f7e9d9 100%);
    border: 1.5px dashed var(--maple-red-2);
    border-radius: 16px;
    padding: 1.4rem 1.5rem;
    margin: 1rem 0;
    text-align: center;
}
.mp-receipt h3 { color: var(--maple-red-1) !important; margin-top: 0; }

/* 楓金漸層按鈕 */
.stButton > button, .stDownloadButton > button, .stFormSubmitButton > button {
    background: linear-gradient(135deg, var(--maple-red-1) 0%, var(--amber-gold) 130%);
    color: #fff;
    border: none;
    border-radius: 10px;
    padding: 0.5rem 1.2rem;
    font-weight: 600;
    letter-spacing: 0.06em;
    transition: transform 0.12s ease, box-shadow 0.12s ease;
    box-shadow: 0 4px 14px rgba(186,24,27,0.25);
}
.stButton > button:hover, .stDownloadButton > button:hover, .stFormSubmitButton > button:hover {
    transform: translateY(-1px);
    box-shadow: 0 7px 20px rgba(186,24,27,0.35);
    color: #fff;
}
.stLinkButton > a {
    background: linear-gradient(135deg, #7a3b12 0%, var(--amber-gold) 130%) !important;
    color: #fff !important;
    border-radius: 10px !important;
    border: none !important;
    letter-spacing: 0.05em;
}

/* 有框容器 -> 卡片：圓角細邊框 + 微光陰影 */
[data-testid="stVerticalBlockBorderWrapper"] {
    background: #ffffff;
    border: 1px solid rgba(212,163,115,0.55) !important;
    border-radius: 16px !important;
    padding: 0.4rem 1.15rem 0.9rem 1.15rem;
    box-shadow: 0 6px 22px rgba(158,42,43,0.08), 0 1px 0 rgba(255,255,255,0.7) inset;
    margin-bottom: 0.4rem;
}

/* 檔案上傳區：拉寬按鈕、文字不擠、隱藏未載入的圖示 ligature */
[data-testid="stFileUploader"] section,
[data-testid="stFileUploaderDropzone"] {
    padding: 1rem 1.2rem;
    border-radius: 12px;
    align-items: center;
    gap: 1rem;
}
[data-testid="stFileUploader"] button,
[data-testid="stFileUploaderDropzone"] button {
    min-width: 150px;
    white-space: nowrap;
    padding: 0.5rem 1.4rem !important;
    font-size: 1rem !important;
    background: linear-gradient(135deg, var(--maple-red-1) 0%, var(--amber-gold) 130%) !important;
    color: #fff !important;
    border: none !important;
    border-radius: 10px !important;
    letter-spacing: normal !important;
}
/* Google Material Symbols 沒載入時會顯示 "upload" 等文字，藏起來 */
[data-testid="stFileUploaderDropzone"] [data-testid="stFileUploaderDropzoneInstructions"] span:first-child {
    flex: 0 0 auto;
}
[data-testid="stFileUploader"] .material-symbols-rounded,
[data-testid="stFileUploader"] [class*="material-symbols"] {
    font-size: 0 !important;
}

/* 輸入元件外觀 */
.stTextInput input, .stTextArea textarea, .stNumberInput input, .stSelectbox div[data-baseweb="select"] {
    border-radius: 10px !important;
}
[data-testid="stSidebar"] {
    background: linear-gradient(180deg, #f7efe4 0%, #f2e5d3 100%);
    border-right: 2px solid var(--amber-gold);
}
hr { border-color: rgba(212,163,115,0.5); }
</style>
"""

# 頂部橫幅：只保留標題旁一朵楓葉，不再放時鐘與散落葉片
HEADER_HTML = f"""
{CUSTOM_CSS}
<div class="mp-header">
  <h1>🍁 中橋季刊 · 線上投稿與審稿系統</h1>
  <div class="mp-sub">B R I D G E &nbsp; M A G A Z I N E &nbsp; P O R T A L &nbsp;— &nbsp;光陰流轉 · 季刊編採</div>
  <div class="mp-leaf-strip"></div>
</div>
"""


# --------------------------------------------------------------------------- #
# 工具函式
# --------------------------------------------------------------------------- #
def _html_escape(text: str) -> str:
    """最小化 HTML 轉義，供內文安全嵌入自訂樣式區塊。"""
    return (
        str(text)
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
    )


def drive_folder_name(name: str, title: str, prefix: str = "") -> str:
    """Google Drive 子資料夾名稱：（可選前綴）投稿者姓名＿文章標題（去掉不合法字元）。"""
    raw = f"{prefix}{name.strip()}＿{title.strip()}"
    raw = re.sub(r'[\\/:*?"<>|]', "", raw)      # Drive／作業系統禁用字元
    raw = re.sub(r"\s+", " ", raw).strip(" ＿_")
    return raw[:120] or "未命名投稿"


def _drive_folder_id_from_url(url: str) -> str:
    m = re.search(r"/folders/([a-zA-Z0-9_-]+)", url or "")
    return m.group(1) if m else ""


def _drive_file_id_from_url(url: str) -> str:
    m = re.search(r"/file/d/([a-zA-Z0-9_-]+)", url or "")
    return m.group(1) if m else ""


def slugify(text: str) -> str:
    """把姓名整理成安全的資料夾名稱片段。"""
    text = re.sub(r"\s+", "_", text.strip())
    text = re.sub(r"[^0-9A-Za-z一-鿿_\-]", "", text)
    return text or "anonymous"


def extract_text_from_docx(data: bytes) -> str:
    """使用 python-docx 提取 Word 內文純文字。"""
    import docx  # python-docx

    document = docx.Document(io.BytesIO(data))
    lines: list[str] = [p.text for p in document.paragraphs]
    # 併入表格文字
    for table in document.tables:
        for row in table.rows:
            cells = [c.text.strip() for c in row.cells]
            if any(cells):
                lines.append(" | ".join(cells))
    return "\n".join(lines).strip()


def extract_text_from_pdf(data: bytes) -> str:
    """使用 pypdf 解析 PDF 文字。"""
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(data))
    pages = [(page.extract_text() or "") for page in reader.pages]
    return "\n\n".join(pages).strip()


def parse_document(uploaded_file) -> str:
    """依副檔名選擇解析器，回傳純文字。"""
    name = (uploaded_file.name or "").lower()
    data = uploaded_file.getvalue()
    if name.endswith(".docx"):
        return extract_text_from_docx(data)
    if name.endswith(".pdf"):
        return extract_text_from_pdf(data)
    if name.endswith(".txt"):
        return data.decode("utf-8", errors="replace").strip()
    raise ValueError("僅支援 .docx / .pdf / .txt 檔案")


def season_folder(year: int, season: str) -> str:
    return f"{year}_{SEASON_KEY.get(season, season)}"


def list_submissions() -> list[dict]:
    """掃描 submissions 目錄，回傳所有投稿 metadata（含資料夾路徑）。"""
    results: list[dict] = []
    if not SUBMISSIONS_DIR.exists():
        return results
    for meta_path in sorted(SUBMISSIONS_DIR.glob("*/*/metadata.json")):
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError):
            continue
        meta["_dir"] = str(meta_path.parent)
        results.append(meta)
    results.sort(key=lambda m: m.get("submitted_at", ""), reverse=True)
    return results


def list_supplements() -> list[dict]:
    """掃描 supplements 目錄，回傳所有補充資料 metadata（含資料夾路徑）。"""
    results: list[dict] = []
    if not SUPPLEMENTS_DIR.exists():
        return results
    for meta_path in sorted(SUPPLEMENTS_DIR.glob("*/*/metadata.json")):
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError):
            continue
        meta["_dir"] = str(meta_path.parent)
        results.append(meta)
    results.sort(key=lambda m: m.get("uploaded_at", ""), reverse=True)
    return results


def build_zip(folder: Path) -> bytes:
    """把投稿資料夾打包成 zip（記憶體）。"""
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as zf:
        for path in sorted(folder.rglob("*")):
            if path.is_file():
                zf.write(path, arcname=path.relative_to(folder))
    buffer.seek(0)
    return buffer.read()


def run_ai_proofread_and_store(
    name: str, title: str, metadata: dict, proof: dict, local_dir: Path | None = None
) -> str:
    """
    把 AI 校對結果（校對後全文 + 修訂對照表 docx）寫到本機（若有給 local_dir）
    並上傳到 Drive 的「（AI校正）姓名＿標題」子資料夾。回傳該 Drive 資料夾網址（可能為空字串）。
    """
    if local_dir is not None:
        (local_dir / "AI校對後內文.txt").write_text(proof["corrected_text"], encoding="utf-8")

    try:
        revision_docx = proofreader.build_revision_docx(metadata, proof)
    except Exception:  # noqa: BLE001 - 產生對照表失敗不應中斷流程
        revision_docx = None
    if revision_docx and local_dir is not None:
        (local_dir / "AI修訂對照表.docx").write_bytes(revision_docx)

    if not gdrive.is_enabled():
        return ""

    ai_subfolder = drive_folder_name(name, title, prefix="（AI校正）")
    ai_files = [
        {
            "filename": "AI校對後內文.txt",
            "data": proof["corrected_text"].encode("utf-8"),
            "mime": "text/plain",
        },
        {
            "filename": "metadata.json",
            "data": json.dumps(metadata, ensure_ascii=False, indent=2).encode("utf-8"),
            "mime": "application/json",
        },
    ]
    if revision_docx:
        ai_files.insert(1, {
            "filename": "AI修訂對照表.docx",
            "data": revision_docx,
            "mime": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        })
    ai_up = gdrive.upload_files(ai_subfolder, ai_files)
    return ai_up["folder_url"] if ai_up and ai_up.get("folder_url") else ""


# --------------------------------------------------------------------------- #
# 模組一：前台投稿表單
# --------------------------------------------------------------------------- #
def render_submission_form() -> None:
    st.subheader("📮 讀者投稿表單")
    st.caption("歡迎橋友賜稿！請填寫以下欄位，標示 * 為必填。")

    # --- 期別設定 ---
    with st.container(border=True):
        st.markdown("#### 一、投稿期別設定 *")
        col_y, col_s = st.columns([1, 1.4])
        with col_y:
            year = st.number_input("西元年份 *", min_value=2000, max_value=2100,
                                   value=2026, step=1)
        with col_s:
            season = st.radio("刊物季別 *", SEASONS, horizontal=True)

    # --- 投稿者資料 ---
    with st.container(border=True):
        st.markdown("#### 二、投稿者基本資料 *")
        name = st.text_input("投稿者姓名 *", placeholder="王小明")
        email = st.text_input("聯絡 Email *", placeholder="you@example.com")

    # --- 稿件資訊 ---
    with st.container(border=True):
        st.markdown("#### 三、稿件基本資訊 *")
        title = st.text_input("文章標題 *", placeholder="例：全國團體賽冠軍之路")
        category = st.selectbox("建議刊登單元類別 *", CATEGORIES)

    # --- 牌局圖卡製作指引 ---
    st.markdown(
        f"""
        <div class="mp-info">
        💡 <b>貼心提醒</b>：若您的稿件包含牌局覆盤或叫牌討論，建議先前往
        <b>【牌局與叫牌排版工作台】</b>製作高畫質牌圖照片檔，
        完成後再於下方「照片上傳區」上傳插圖！
        </div>
        """,
        unsafe_allow_html=True,
    )
    st.link_button("🃏 前往牌局與叫牌排版工作台（另開新視窗）", DIAGRAM_TOOL_URL)

    # --- 內文輸入 ---
    with st.container(border=True):
        st.markdown("#### 四、文章內文 *")
        mode = st.radio(
            "內文輸入方式",
            ["線上直接貼純文字", "上傳文件檔（DOCX / PDF）"],
            horizontal=True,
        )

        doc_file = None
        if mode == "上傳文件檔（DOCX / PDF）":
            doc_file = st.file_uploader(
                "上傳文章檔（.docx / .pdf）",
                type=["docx", "pdf", "txt"],
                accept_multiple_files=False,
                key="doc_file",
            )
            if doc_file is not None:
                try:
                    parsed_text = parse_document(doc_file)
                    st.success(
                        f"已解析「{doc_file.name}」，共 {len(parsed_text)} 字，可於下方微調。"
                    )
                    if st.button("↩️ 以解析結果覆寫下方編輯框"):
                        st.session_state["content_body"] = parsed_text
                        st.rerun()
                except Exception as exc:  # noqa: BLE001
                    st.error(f"解析失敗：{exc}")

        content_body = st.text_area(
            "文章純文字內容（可預覽與微調）*",
            height=300,
            key="content_body",
        )

    # --- 照片與圖說 ---
    with st.container(border=True):
        st.markdown("#### 五、活動／牌局照片上傳與圖說")
        photos = st.file_uploader(
            "上傳照片（可多張，PNG / JPG / JPEG）",
            type=["png", "jpg", "jpeg"],
            accept_multiple_files=True,
            key="photos",
        )
        captions: list[str] = []
        if photos:
            for idx, photo in enumerate(photos):
                c1, c2 = st.columns([1, 2])
                with c1:
                    try:
                        st.image(photo, use_container_width=True)
                    except Exception:  # noqa: BLE001
                        st.write(photo.name)
                with c2:
                    cap = st.text_input(
                        f"照片 {idx + 1} 圖說（{photo.name}）",
                        key=f"caption_{idx}",
                        placeholder="請輸入這張照片的圖說…",
                    )
                    captions.append(cap)

    # --- 送出 ---
    submitted = st.button("🍁 送出投稿", use_container_width=True)
    if not submitted:
        return

    # 驗證
    errors: list[str] = []
    if not name.strip():
        errors.append("請填寫投稿者姓名。")
    if not email.strip() or not EMAIL_RE.match(email.strip()):
        errors.append("請填寫正確格式的聯絡 Email。")
    if not title.strip():
        errors.append("請填寫文章標題。")
    if not content_body.strip():
        errors.append("文章內文不可空白（請貼上文字或上傳檔案解析）。")
    if errors:
        for e in errors:
            st.error(e)
        return

    # 建立資料夾
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    folder = SUBMISSIONS_DIR / season_folder(int(year), season) / f"{timestamp}_{slugify(name)}"
    folder.mkdir(parents=True, exist_ok=True)

    # 儲存原始文檔
    doc_saved = ""
    if doc_file is not None:
        doc_saved = doc_file.name
        (folder / doc_file.name).write_bytes(doc_file.getvalue())

    # 儲存內文
    (folder / "content.txt").write_text(content_body.strip(), encoding="utf-8")

    # 儲存照片（本機一律留一份），並蒐集雲端上傳 / email 附件
    google_on = storage.is_enabled()
    mail_on = mailer.is_enabled()
    drive_on = gdrive.is_enabled()
    photo_records: list[dict] = []
    files_payload: list[dict] = []
    with st.spinner("正在儲存投稿…"):
        for idx, photo in enumerate(photos or []):
            ext = Path(photo.name).suffix.lower()
            if ext not in IMAGE_EXTS:
                ext = ".png"
            fname = f"photo_{idx + 1:02d}{ext}"
            data = photo.getvalue()
            (folder / fname).write_bytes(data)
            photo_records.append({
                "filename": fname,
                "original_name": photo.name,
                "caption": (captions[idx] if idx < len(captions) else "").strip(),
            })
            files_payload.append({
                "filename": fname,
                "data": data,
                "mime": photo.type or "image/jpeg",
            })

        if doc_file is not None:
            files_payload.append({
                "filename": doc_file.name,
                "data": doc_file.getvalue(),
                "mime": doc_file.type or "application/octet-stream",
            })

        # 內文純文字也一起帶上雲端
        content_bytes = content_body.strip().encode("utf-8")
        files_payload.append({
            "filename": "文章內文.txt",
            "data": content_bytes,
            "mime": "text/plain",
        })

        # metadata.json
        submitted_at = datetime.now().isoformat(timespec="seconds")
        subfolder_name = drive_folder_name(name, title)
        metadata = {
            "year": int(year),
            "season": season,
            "season_key": SEASON_KEY.get(season, season),
            "submitter_name": name.strip(),
            "email": email.strip(),
            "title": title.strip(),
            "category": category,
            "content_mode": mode,
            "content": content_body.strip(),
            "original_document": doc_saved,
            "photos": photo_records,
            "photo_count": len(photo_records),
            "submitted_at": submitted_at,
            "folder": str(folder.relative_to(SUBMISSIONS_DIR.parent)),
            "drive_folder_url": "",
        }

        # 上傳 Google Drive（透過 Apps Script）
        drive_ok = False
        if drive_on:
            up = gdrive.upload_files(
                subfolder_name,
                files_payload
                + [{
                    "filename": "metadata.json",
                    "data": json.dumps(metadata, ensure_ascii=False, indent=2).encode("utf-8"),
                    "mime": "application/json",
                }],
            )
            if up and up.get("folder_url"):
                metadata["drive_folder_url"] = up["folder_url"]
                drive_ok = True

        # AI 智慧校對（靜默背景執行，投稿者完全無感；任何失敗都不影響投稿本身）
        metadata["ai_status"] = ""
        metadata["ai_corrected_content"] = ""
        metadata["ai_revisions"] = []
        metadata["ai_folder_url"] = ""
        if proofreader.is_enabled():
            proof = proofreader.proofread(metadata["content"], metadata["title"], metadata["category"])
            if proof:
                metadata["ai_status"] = "已完成"
                metadata["ai_corrected_content"] = proof["corrected_text"]
                metadata["ai_revisions"] = proof["revisions"]
                metadata["ai_folder_url"] = run_ai_proofread_and_store(
                    name, title, metadata, proof, local_dir=folder
                )
            else:
                metadata["ai_status"] = "失敗"

        (folder / "metadata.json").write_text(
            json.dumps(metadata, ensure_ascii=False, indent=2), encoding="utf-8"
        )

        sheet_ok = storage.append_submission(metadata) if google_on else False
        mail_ok = (
            mailer.send_submission(metadata, files_payload) if mail_on else False
        )

    # 成功回條
    routes: list[str] = []
    if drive_on:
        routes.append("原稿與照片已存入編輯部 Google Drive 📁" if drive_ok else "Drive 上傳未完成")
    if google_on:
        routes.append("已寫入編輯部 Google Sheets ☁️" if sheet_ok else "Google Sheets 同步未完成")
    if mail_on:
        routes.append("已 email 通知編輯部 📧" if mail_ok else "通知信寄送未完成")
    if not routes:
        routes.append("已存編輯部收稿系統")
    where = "　".join(routes)
    st.balloons()
    st.markdown(
        f"""
        <div class="mp-receipt">
          <h3>🍁 投稿成功 · 感謝賜稿 🍁</h3>
          <p>
            <b>{metadata['year']} {metadata['season']}</b><br/>
            投稿人：{metadata['submitter_name']}　|　標題：《{metadata['title']}》<br/>
            建議單元：{metadata['category'].split('（')[0]}　|　照片 {metadata['photo_count']} 張<br/>
            收稿時間：{metadata['submitted_at']}<br/>
            {where}
          </p>
          <p style="font-size:0.95rem;color:#7a6353;">
            編輯部將於審稿後與您聯繫。願橋藝與文字，皆如秋楓般溫潤動人。
          </p>
        </div>
        """,
        unsafe_allow_html=True,
    )
    # 清掉草稿
    for k in list(st.session_state.keys()):
        if k.startswith("caption_") or k == "content_body":
            del st.session_state[k]


# --------------------------------------------------------------------------- #
# 模組二：後台審稿管理
# --------------------------------------------------------------------------- #
def render_admin_login() -> None:
    st.sidebar.markdown("### 🔐 編輯後台")
    if st.session_state.get("is_admin"):
        st.sidebar.success(f"已登入：{ADMIN_USERNAME}")
        st.sidebar.caption(f"Google Drive：{gdrive.status_text()}")
        st.sidebar.caption(f"Google Sheets：{storage.status_text()}")
        st.sidebar.caption(f"投稿通知信：{mailer.status_text()}")
        st.sidebar.caption(f"AI 校對：{proofreader.status_text()}")
        st.sidebar.caption(f"GitHub 發布：{github_publisher.status_text()}")
        if st.sidebar.button("登出"):
            st.session_state["is_admin"] = False
            st.rerun()
        return

    st.sidebar.caption("編輯者請於此登入以檢視所有投稿內容。")
    if not st.session_state.get("show_login"):
        if st.sidebar.button("🔐 編輯後台登入", use_container_width=True):
            st.session_state["show_login"] = True
            st.rerun()
        return

    with st.sidebar.form("admin_login"):
        u = st.text_input("帳號")
        p = st.text_input("密碼", type="password")
        c1, c2 = st.columns(2)
        ok = c1.form_submit_button("登入", use_container_width=True)
        cancel = c2.form_submit_button("取消", use_container_width=True)
    if cancel:
        st.session_state["show_login"] = False
        st.rerun()
    if ok:
        if not ADMIN_PASSWORD:
            st.sidebar.error("後台尚未設定密碼（請在 secrets 的 [app] 填 admin_password）")
        elif u == ADMIN_USERNAME and p == ADMIN_PASSWORD:
            st.session_state["is_admin"] = True
            st.session_state["show_login"] = False
            st.rerun()
        else:
            st.sidebar.error("帳號或密碼錯誤")


def _load_all_submissions() -> tuple[list[dict], str]:
    """合併 Google Sheets（若已設定）與本機 submissions/，回傳 (清單, 資料來源說明)。"""
    google_on = storage.is_enabled()
    if google_on:
        subs = storage.read_submissions()
        local = list_submissions()
        seen = {(s.get("submitted_at"), s.get("title")) for s in subs}
        extra = [s for s in local if (s.get("submitted_at"), s.get("title")) not in seen]
        subs = subs + extra
        src = "Google Sheets" + ("（＋本機未同步稿件）" if extra else "")
    else:
        subs = list_submissions()
        src = "本機 submissions/ 資料夾"
    return subs, src


def render_admin_panel() -> None:
    st.subheader("🗂️ 後台審稿管理總覽")

    subs, src = _load_all_submissions()
    st.caption(f"資料來源：{src}")

    if storage.is_enabled() and st.button("🔄 重新連線 / 重新整理"):
        storage.refresh()
        st.rerun()

    if not subs:
        st.info("目前尚無任何投稿。")
        return

    years = sorted({str(s.get("year")) for s in subs if s.get("year") not in (None, "")}, reverse=True)
    col1, col2 = st.columns(2)
    with col1:
        year_filter = st.selectbox("依年份篩選", ["全部"] + years)
    with col2:
        season_filter = st.selectbox("依季別篩選", ["全部"] + SEASONS)

    filtered = subs
    if year_filter != "全部":
        filtered = [s for s in filtered if str(s.get("year")) == year_filter]
    if season_filter != "全部":
        filtered = [s for s in filtered if s.get("season") == season_filter]

    st.caption(f"符合條件的投稿：{len(filtered)} 筆")

    # 清單表格
    st.dataframe(
        [
            {
                "投稿時間": s.get("submitted_at", ""),
                "期別": f"{s.get('year')} {s.get('season')}",
                "投稿人": s.get("submitter_name", ""),
                "Email": s.get("email", ""),
                "文章標題": s.get("title", ""),
                "建議分類": s.get("category", "").split("（")[0],
                "照片數": s.get("photo_count", 0),
            }
            for s in filtered
        ],
        use_container_width=True,
        hide_index=True,
    )

    st.divider()

    # 詳情卡片（同時支援 Google Sheets 與本機兩種來源）
    for i, s in enumerate(filtered):
        uid = s.get("_dir") or f"sheet_{i}_{s.get('submitted_at','')}"
        local_dir = Path(s["_dir"]) if s.get("_dir") else None
        header = (
            f"《{s.get('title') or '(無標題)'}》— {s.get('submitter_name','')}"
            f"　[{s.get('year')} {s.get('season')}]"
        )
        with st.expander(header):
            st.markdown(
                f"**投稿人**：{s.get('submitter_name','')}　|　"
                f"**Email**：{s.get('email','')}　|　"
                f"**收稿**：{s.get('submitted_at','')}"
            )
            st.markdown(f"**建議單元**：{s.get('category','')}")
            if s.get("content_mode"):
                st.markdown(f"**內文輸入方式**：{s.get('content_mode','')}")
            if s.get("drive_folder_url"):
                st.markdown(f"📁 **[開啟這篇投稿的 Google Drive 資料夾]({s['drive_folder_url']})**")

            st.markdown("##### 📄 文章內文")
            body = (s.get("content") or "").strip()
            st.markdown(
                f'<div class="mp-card"><div class="mp-article">{_html_escape(body)}</div></div>',
                unsafe_allow_html=True,
            )
            with st.expander("✏️ 以純文字檢視／複製"):
                st.text_area(
                    "內文純文字", value=body, height=280,
                    key=f"view_{uid}", label_visibility="collapsed",
                )

            photos = s.get("photos", [])
            if photos:
                st.markdown("##### 🖼️ 照片與圖說")
                if not local_dir:
                    st.caption("印刷級原照請見寄至編輯部信箱的投稿通知信附件。")
                for j, p in enumerate(photos):
                    cc1, cc2 = st.columns([1, 2])
                    with cc1:
                        if local_dir and p.get("filename"):
                            img_path = local_dir / p["filename"]
                            if img_path.exists():
                                try:
                                    st.image(str(img_path), use_container_width=True)
                                except Exception:  # noqa: BLE001 - 檔案毀損不應中斷整頁
                                    st.caption(f"（無法預覽 {p['filename']}）")
                            else:
                                st.caption(f"（{p['filename']}）")
                    with cc2:
                        st.markdown(
                            f'<div class="mp-caption"><b>圖 {j + 1} 圖說</b>：'
                            f'{_html_escape(p.get("caption") or "（未填）")}'
                            + (f'　<code>{_html_escape(p["filename"])}</code>' if p.get("filename") else "")
                            + "</div>",
                            unsafe_allow_html=True,
                        )

            # 原始文檔 / ZIP 下載（僅本機來源有實體檔）
            if local_dir:
                if s.get("original_document"):
                    doc_path = local_dir / s["original_document"]
                    if doc_path.exists():
                        st.download_button(
                            f"⬇️ 下載原始文檔（{s['original_document']}）",
                            data=doc_path.read_bytes(),
                            file_name=s["original_document"],
                            key=f"doc_{uid}",
                        )
                st.download_button(
                    "📦 下載本投稿完整打包（ZIP）",
                    data=build_zip(local_dir),
                    file_name=f"{local_dir.name}.zip",
                    mime="application/zip",
                    key=f"zip_{uid}",
                )
            elif s.get("original_document"):
                st.caption(f"原始文檔：{s['original_document']}（存於投稿者本機提交紀錄）")


def render_ai_review_panel() -> None:
    st.subheader("🤖 AI 校對與審稿")
    st.caption(
        "新投稿送出後，系統已在背景自動用 AI 校對一次（投稿者不會看到這個過程）。"
        "這裡可以檢視校對結果、直接修改定稿，確認後一鍵寄給編輯部存查"
        "（不會直接寄給投稿者本人）。"
    )
    if not proofreader.is_enabled():
        st.info("尚未設定 Claude API 金鑰（secrets 的 `[anthropic]`），AI 校對功能目前關閉。")

    subs, src = _load_all_submissions()
    st.caption(f"資料來源：{src}")
    if not subs:
        st.info("目前尚無任何投稿。")
        return

    def _label(i: int) -> str:
        s = subs[i]
        status = s.get("ai_status") or "未執行"
        notified_mark = "　✅已通知投稿者" if s.get("notified") else ""
        return (
            f"{s.get('year')}{s.get('season')}《{s.get('title') or '(無標題)'}》"
            f"— {s.get('submitter_name','')}　｜校對：{status}{notified_mark}"
        )

    idx = st.selectbox("選擇要審稿的投稿", list(range(len(subs))), format_func=_label)
    s = subs[idx]
    uid = s.get("_dir") or f"sheet_{idx}_{s.get('submitted_at','')}"
    original_text = s.get("content") or ""
    ai_status = s.get("ai_status") or "未執行"

    st.markdown(
        f"**投稿人**：{s.get('submitter_name','')}　|　**Email**：{s.get('email','')}　|　"
        f"**期別**：{s.get('year')} {s.get('season')}　|　**收稿**：{s.get('submitted_at','')}"
    )

    if ai_status != "已完成":
        st.warning(f"AI 校對狀態：{ai_status}")
        if st.button("🤖 立即執行 AI 校對", disabled=not proofreader.is_enabled(), key=f"run_ai_{uid}"):
            with st.spinner("AI 校對中…"):
                proof = proofreader.proofread(original_text, s.get("title", ""), s.get("category", ""))
            if proof:
                local_dir = Path(s["_dir"]) if s.get("_dir") else None
                folder_url = run_ai_proofread_and_store(
                    s.get("submitter_name", ""), s.get("title", ""), s, proof, local_dir=local_dir
                )
                if storage.is_enabled():
                    storage.update_row(
                        s.get("submitted_at", ""), s.get("submitter_name", ""), s.get("title", ""),
                        {
                            "AI校對狀態": "已完成",
                            "AI校正後內文": proof["corrected_text"],
                            "AI修訂對照表": json.dumps(proof["revisions"], ensure_ascii=False),
                            "AI校正資料夾": folder_url,
                        },
                    )
                st.success("AI 校對完成，請重新選取此篇查看對照結果。")
                st.rerun()
            else:
                st.error(f"AI 校對失敗：{proofreader.last_error() or '未知原因，請稍後再試'}")
        return

    corrected_default = s.get("ai_corrected_content") or original_text
    revisions = s.get("ai_revisions") or []
    if s.get("ai_folder_url"):
        st.markdown(f"📁 **[開啟這篇的 AI 校正 Drive 資料夾]({s['ai_folder_url']})**")

    st.markdown("##### 📝 雙欄對照（左：原始稿／右：AI 校對稿，可直接修改右側再送出）")
    col1, col2 = st.columns(2)
    with col1:
        st.text_area("原始內文", value=original_text, height=380, key=f"orig_{uid}", disabled=True)
    with col2:
        edited_key = f"edited_{uid}"
        if edited_key not in st.session_state:
            st.session_state[edited_key] = corrected_default
        st.text_area("AI 校對後（可編輯確認）", height=380, key=edited_key)

    if revisions:
        st.markdown("##### 🔍 修訂對照表")
        st.dataframe(
            [
                {"原句": r.get("original", ""), "修訂句": r.get("revised", ""), "修正理由": r.get("reason", "")}
                for r in revisions
            ],
            use_container_width=True,
            hide_index=True,
        )
    else:
        st.caption("本篇 AI 校對未發現需要修訂之處。")

    if s.get("notified"):
        st.success(f"✅ 已於 {s['notified']} 將定稿寄給編輯部存查")
    btn_label = "📧 重新寄送定稿給編輯部" if s.get("notified") else "📧 確認定稿並寄給編輯部"
    if st.button(btn_label, key=f"send_{uid}", disabled=not mailer.is_enabled()):
        final_text = st.session_state[f"edited_{uid}"]
        ok = mailer.send_final_review(
            s.get("email", ""), s.get("submitter_name", ""), s.get("title", ""), final_text, revisions,
        )
        if ok:
            notified_at = datetime.now().isoformat(timespec="seconds")
            if storage.is_enabled():
                storage.update_row(
                    s.get("submitted_at", ""), s.get("submitter_name", ""), s.get("title", ""),
                    {"AI校正後內文": final_text, "已通知投稿者": notified_at},
                )
            st.success("已將定稿寄給編輯部存查（不會寄給投稿者本人）")
            st.rerun()
        else:
            st.error("寄送失敗，請確認投稿通知信（Gmail SMTP）設定。")
    if not mailer.is_enabled():
        st.caption("尚未設定投稿通知信（secrets 的 `[email]`），暫時無法寄送定稿信。")


def _current_issue() -> tuple[int, str]:
    """回傳編輯部目前作業中的期別；優先讀 Google Sheets，退回本次瀏覽的 session_state。"""
    year, season = storage.get_current_issue() if storage.is_enabled() else (None, None)
    if year is None:
        year = st.session_state.get("issue_year", datetime.now().year)
    if season is None or season not in SEASONS:
        season = st.session_state.get("issue_season", "秋季號")
    return int(year), season


def render_issue_settings_panel() -> None:
    st.subheader("🗓️ 期刊期別與補充資料")
    st.caption(
        "設定編輯部目前製作中的期別（後台介面會套用當季主題色），"
        "並上傳賽程表、公告公文、活動花絮照片、臨時插圖等——這些不會出現在讀者投稿表單。"
    )

    cur_year, cur_season = _current_issue()

    st.markdown("##### 本期期別")
    col1, col2 = st.columns([1, 1.4])
    with col1:
        year = st.number_input("西元年份", min_value=2000, max_value=2100, value=cur_year, step=1)
    with col2:
        season = st.radio("刊物季別", SEASONS, index=SEASONS.index(cur_season), horizontal=True)

    theme = SEASON_THEMES[season]
    st.markdown(
        f'<div class="mp-card" style="border-color:{theme["accent"]};">'
        f"當季主題色預覽：<b>{theme['label']}</b>　"
        f'<span style="display:inline-block;width:16px;height:16px;border-radius:50%;'
        f'background:{theme["primary"]};vertical-align:middle;margin:0 3px;"></span>'
        f'<span style="display:inline-block;width:16px;height:16px;border-radius:50%;'
        f'background:{theme["secondary"]};vertical-align:middle;margin:0 3px;"></span>'
        f'<span style="display:inline-block;width:16px;height:16px;border-radius:50%;'
        f'background:{theme["accent"]};vertical-align:middle;margin:0 3px;"></span>'
        f"</div>",
        unsafe_allow_html=True,
    )

    if st.button("💾 設為本期作業期別"):
        st.session_state["issue_year"] = int(year)
        st.session_state["issue_season"] = season
        if storage.is_enabled():
            ok = storage.set_current_issue(int(year), season)
            st.success("已儲存（已同步 Google Sheets，全體編輯共用）" if ok else "已儲存在本機（Sheets 同步失敗，僅本次瀏覽有效）")
        else:
            st.success("已儲存（未設定 Google Sheets，僅本次瀏覽有效，重新整理會還原）")
        st.rerun()

    st.divider()

    st.markdown("##### 📎 上傳補充資料")
    drive_on = gdrive.is_enabled()
    google_on = storage.is_enabled()
    with st.form("supplement_upload_form", clear_on_submit=True):
        sc1, sc2 = st.columns([1, 1.4])
        with sc1:
            sup_year = st.number_input("所屬年份", min_value=2000, max_value=2100, value=int(year), step=1)
        with sc2:
            sup_season = st.radio("所屬季別", SEASONS, index=SEASONS.index(season), horizontal=True, key="sup_season")
        sup_category = st.selectbox("資料類別", SUPPLEMENT_CATEGORIES)
        sup_desc = st.text_input("說明／圖說（選填）", placeholder="例：2026 秋季賽 A 組對戰表")
        sup_files = st.file_uploader(
            "選擇檔案（可多個，PDF／DOCX／PNG／JPG／JPEG）",
            type=["pdf", "docx", "png", "jpg", "jpeg"],
            accept_multiple_files=True,
        )
        submit_supplement = st.form_submit_button("⬆️ 上傳補充資料")

    if submit_supplement:
        if not sup_files:
            st.error("請至少選擇一個檔案。")
        else:
            with st.spinner("正在上傳補充資料…"):
                timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
                uploaded_at = datetime.now().isoformat(timespec="seconds")
                local_dir = (
                    SUPPLEMENTS_DIR
                    / season_folder(int(sup_year), sup_season)
                    / f"{timestamp}_{slugify(sup_category)}"
                )
                local_dir.mkdir(parents=True, exist_ok=True)

                drive_subfolder = f"【期刊補充資料】{int(sup_year)}{sup_season}"

                saved = 0
                for f in sup_files:
                    data = f.getvalue()
                    (local_dir / f.name).write_bytes(data)
                    drive_url = ""
                    if drive_on:
                        up = gdrive.upload_files(
                            drive_subfolder,
                            [{
                                "filename": f"{sup_category}_{timestamp}_{f.name}",
                                "data": data,
                                "mime": f.type or "application/octet-stream",
                            }],
                        )
                        if up and up.get("files"):
                            drive_url = up["files"][0].get("url", "")
                    record = {
                        "uploaded_at": uploaded_at,
                        "year": int(sup_year),
                        "season": sup_season,
                        "category": sup_category,
                        "filename": f.name,
                        "description": sup_desc.strip(),
                        "drive_url": drive_url,
                        "folder": str(local_dir.relative_to(SUPPLEMENTS_DIR.parent)),
                    }
                    (local_dir / f"{Path(f.name).stem}.metadata.json").write_text(
                        json.dumps(record, ensure_ascii=False, indent=2), encoding="utf-8"
                    )
                    if google_on:
                        storage.append_supplement(record)
                    saved += 1

                # 資料夾層級也留一份彙整 metadata，方便本機備援讀取
                (local_dir / "metadata.json").write_text(
                    json.dumps(
                        {
                            "uploaded_at": uploaded_at, "year": int(sup_year), "season": sup_season,
                            "category": sup_category, "description": sup_desc.strip(),
                            "filenames": [f.name for f in sup_files],
                            "folder": str(local_dir.relative_to(SUPPLEMENTS_DIR.parent)),
                        },
                        ensure_ascii=False, indent=2,
                    ),
                    encoding="utf-8",
                )
            st.success(f"已上傳 {saved} 個檔案" + ("，並同步 Google Drive／Sheets" if drive_on or google_on else "（僅存本機）"))
            st.rerun()

    st.divider()
    st.markdown("##### 📚 已上傳的補充資料")

    if google_on:
        supplements = storage.read_supplements()
        src = "Google Sheets"
    else:
        supplements = list_supplements()
        src = "本機 supplements/ 資料夾"
    st.caption(f"資料來源：{src}")

    fcol1, fcol2 = st.columns(2)
    with fcol1:
        years_avail = sorted({str(s.get("year")) for s in supplements if s.get("year") not in (None, "")}, reverse=True)
        year_filter = st.selectbox("依年份篩選", ["全部"] + years_avail, key="sup_year_filter")
    with fcol2:
        season_filter = st.selectbox("依季別篩選", ["全部"] + SEASONS, key="sup_season_filter")

    filtered_sup = supplements
    if year_filter != "全部":
        filtered_sup = [s for s in filtered_sup if str(s.get("year")) == year_filter]
    if season_filter != "全部":
        filtered_sup = [s for s in filtered_sup if s.get("season") == season_filter]

    if not filtered_sup:
        st.info("目前沒有符合條件的補充資料。")
        return

    st.dataframe(
        [
            {
                "上傳時間": s.get("uploaded_at", ""),
                "期別": f"{s.get('year')} {s.get('season')}",
                "類別": s.get("category", ""),
                "檔名": s.get("filename", ""),
                "說明": s.get("description", ""),
            }
            for s in filtered_sup
        ],
        use_container_width=True,
        hide_index=True,
    )
    for i, s in enumerate(filtered_sup):
        if s.get("drive_url"):
            st.markdown(f"📎 [{s.get('filename','')}]({s['drive_url']})　— {s.get('category','')}　{s.get('description','')}")
        elif s.get("_dir") and s.get("filename"):
            fpath = Path(s["_dir"]) / s["filename"]
            if fpath.exists():
                st.download_button(
                    f"⬇️ {s['filename']}（{s.get('category','')}）",
                    data=fpath.read_bytes(), file_name=s["filename"], key=f"sup_dl_{i}",
                )


# --------------------------------------------------------------------------- #
# 模組四：一鍵生成本期文件（智慧目錄歸納 + 單／雙欄排版 + 封面封底）
# --------------------------------------------------------------------------- #
_IMAGE_SUFFIXES = {".png", ".jpg", ".jpeg"}

BACK_COVER_TEMPLATE = (
    "本刊由中橋季刊編輯部彙編發行，內容版權為原作者所有，非經同意不得轉載。\n"
    "投稿與意見信箱：見編輯部公告　｜　{year} {season}\n"
    "Bridge Magazine Portal · Designed & Developed by LuLu"
)


def _gather_issue_sections(year: int, season: str) -> list[dict]:
    """依 CATEGORIES 把本期已投稿件分節；正文優先用 AI 校對定稿，圖片用該篇 Drive 資料夾內的檔名找。"""
    subs, _src = _load_all_submissions()
    sections: list[dict] = []
    for cat in CATEGORIES:
        heading = cat.split("（")[0]
        articles = []
        for s in subs:
            if str(s.get("year")) != str(year) or s.get("season") != season:
                continue
            if s.get("category") != cat:
                continue
            used_ai = s.get("ai_status") == "已完成" and bool(s.get("ai_corrected_content"))
            body = s.get("ai_corrected_content") if used_ai else s.get("content", "")
            folder_id = _drive_folder_id_from_url(s.get("drive_folder_url", ""))
            images = [
                {"folderId": folder_id, "filename": p["filename"], "caption": p.get("caption", "")}
                for p in s.get("photos", [])
                if folder_id and p.get("filename")
            ]
            articles.append({
                "title": s.get("title", ""), "author": s.get("submitter_name", ""),
                "body": body or "", "images": images, "used_ai": used_ai,
            })
        sections.append({"heading": heading, "articles": articles})

    # 補充資料（模組三）：花絮照片／臨時插圖併入圖片，賽程表／公告公文併入文字條列——都放進「橋訊公告」
    sup_source = storage.read_supplements() if storage.is_enabled() else list_supplements()
    sups = [
        s for s in sup_source
        if str(s.get("year")) == str(year) and s.get("season") == season
    ]
    if sups:
        announce = next((sec for sec in sections if sec["heading"] == "橋訊公告"), None)
        if announce is not None:
            for s in sups:
                is_image = Path(s.get("filename", "")).suffix.lower() in _IMAGE_SUFFIXES
                entry = {
                    "title": f"【{s.get('category','')}】{s.get('description') or s.get('filename','')}",
                    "author": "", "body": "", "images": [], "used_ai": False,
                }
                file_id = _drive_file_id_from_url(s.get("drive_url", ""))
                if is_image and file_id:
                    entry["images"] = [{"fileId": file_id, "caption": s.get("description", "")}]
                elif s.get("drive_url"):
                    entry["body"] = f"附件連結：{s['drive_url']}"
                announce["articles"].append(entry)
    return sections


def render_issue_doc_panel() -> None:
    st.subheader("📰 模組四：一鍵生成本期文件")
    year, season = _current_issue()
    st.caption(f"目前作業期別：**{year} {season}**（可在「期刊期別與補充資料」頁籤修改）")

    if not gdrive.is_enabled():
        st.info("此功能需要 Google Drive（secrets 的 `[drive]`）才能建立 Google 文件，尚未設定。")

    columns_choice = st.radio("內文排版", ["單欄", "雙欄"], horizontal=True)
    columns_n = 2 if columns_choice == "雙欄" else 1
    if columns_n == 2:
        st.caption("雙欄需要 Apps Script 專案有啟用「Google Docs API」進階服務，沒啟用時會自動退回單欄（見 README）。")

    sections = _gather_issue_sections(int(year), season)
    total_articles = sum(len(sec["articles"]) for sec in sections)

    st.markdown("##### 本期收錄內容預覽")
    if total_articles == 0:
        st.info(f"{year} {season} 目前沒有可收錄的投稿或補充資料。")
    else:
        for sec in sections:
            if not sec["articles"]:
                continue
            st.markdown(f"**【{sec['heading']}】**　（{len(sec['articles'])} 篇）")
            for a in sec["articles"]:
                mark = "　🤖已校對定稿" if a.get("used_ai") else ""
                author = f"　— {a['author']}" if a["author"] else ""
                st.caption(f"・{a['title']}{author}{mark}")

    theme = SEASON_THEMES[season]
    if st.button("🚀 產生本期 Google 文件", disabled=not gdrive.is_enabled() or total_articles == 0):
        with st.spinner("正在生成 Google 文件（排版＋嵌入圖片，可能需要 1 分鐘以上）…"):
            payload = {
                "title": f"中橋季刊 {year}{season}",
                "folder": f"【中橋季刊】{year}{season}",
                "columns": columns_n,
                "themeColor": theme["primary"],
                "cover": {
                    "title": "中橋季刊",
                    "issueLabel": f"{year} {season}",
                    "subtitle": theme["label"],
                },
                "sections": sections,
                "backCover": BACK_COVER_TEMPLATE.format(year=year, season=season),
            }
            result = gdrive.create_issue_doc(payload)
        if result:
            st.session_state["issue_doc_url"] = result["docUrl"]
            st.session_state["issue_doc_id"] = result["docId"]
            if storage.is_enabled():
                storage.set_current_doc(result["docId"], result["docUrl"])
            st.success(f"已生成（{result.get('columnStatus','單欄')}）")
            if result.get("columnError"):
                st.caption(f"雙欄設定訊息：{result['columnError']}")
            st.rerun()
        else:
            st.error("生成失敗，請確認 Google Drive 設定，以及 Apps Script 是否已部署最新版本（見 apps_script.gs）。")

    doc_id = st.session_state.get("issue_doc_id") or (storage.get_current_doc()[0] if storage.is_enabled() else None)
    doc_url = st.session_state.get("issue_doc_url") or (storage.get_current_doc()[1] if storage.is_enabled() else None)
    if doc_url:
        st.markdown(
            f"📄 **[開啟本期 Google 文件（可繼續編輯，也可自行「檔案 → 下載」成 Word／PDF）]({doc_url})**"
        )
        st.session_state.setdefault("issue_doc_id", doc_id)
        st.session_state.setdefault("issue_doc_url", doc_url)


# --------------------------------------------------------------------------- #
# 模組五：發布到 GitHub ＋ GitHub Pages 3D 翻頁電子書
# --------------------------------------------------------------------------- #
def render_publish_panel() -> None:
    st.subheader("🚀 模組五：發布到 GitHub ＋ 3D 電子書")
    year, season = _current_issue()

    doc_id = st.session_state.get("issue_doc_id")
    doc_url = st.session_state.get("issue_doc_url")
    if not doc_id and storage.is_enabled():
        doc_id, doc_url = storage.get_current_doc()

    if not doc_id:
        st.info("請先到「模組四：一鍵生成本期文件」產生本期 Google 文件，才能發布。")
        return
    st.markdown(f"本期文件：[{doc_url}]({doc_url})")

    if not github_publisher.is_enabled():
        st.info("尚未設定 GitHub（secrets 的 `[github]`），發布功能目前關閉。")
    if not gdrive.is_enabled():
        st.info("此功能需要 Google Drive（secrets 的 `[drive]`）把文件匯出成 PDF。")

    can_publish = github_publisher.is_enabled() and gdrive.is_enabled()
    if st.button("🚀 發布本期到 GitHub Pages", disabled=not can_publish):
        with st.spinner("匯出 PDF、推送到 GitHub、產生 3D 翻頁電子書（可能需要 1 分鐘以上）…"):
            pdf = gdrive.export_doc_pdf(doc_id)
            pages_url = None
            if pdf:
                flipbook = github_publisher.build_flipbook_html(f"中橋季刊 {year}{season}")
                pages_url = github_publisher.publish_issue(int(year), season, pdf["data"], flipbook)
        if pdf and pages_url:
            st.balloons()
            st.success("已發布！")
            st.markdown(f"🔗 **[開啟 3D 翻頁電子書]({pages_url})**")
        elif not pdf:
            st.error("匯出 PDF 失敗，請確認 Google Drive 設定與 Apps Script 版本。")
        else:
            st.error("發布到 GitHub 失敗，請確認 `[github]` 的 token／repo 設定。")

    st.divider()
    st.caption(
        "要讓共同主編一起管理發行版 repo：到 GitHub 該 repo → Settings → Collaborators → "
        "Add people → 輸入對方的 GitHub 帳號 → 送出邀請。"
    )


# --------------------------------------------------------------------------- #
# 主程式
# --------------------------------------------------------------------------- #
def main() -> None:
    st.markdown(HEADER_HTML, unsafe_allow_html=True)
    st.session_state.setdefault("is_admin", False)

    render_admin_login()

    if st.session_state.get("is_admin"):
        _, cur_season = _current_issue()
        st.markdown(season_theme_css(cur_season), unsafe_allow_html=True)
        tab_overview, tab_ai, tab_issue, tab_doc, tab_publish = st.tabs(
            ["📋 投稿總覽", "🤖 AI 校對與審稿", "🗓️ 期刊期別與補充資料",
             "📰 生成本期文件", "🚀 發布電子書"]
        )
        with tab_overview:
            render_admin_panel()
        with tab_ai:
            render_ai_review_panel()
        with tab_issue:
            render_issue_settings_panel()
        with tab_doc:
            render_issue_doc_panel()
        with tab_publish:
            render_publish_panel()
    else:
        render_submission_form()

    st.markdown(
        '<hr/><div style="text-align:center;color:#9a8574;font-size:0.82rem;">'
        "中橋季刊編輯部 · Bridge Magazine Portal &nbsp;—&nbsp; Designed &amp; Developed by LuLu"
        "</div>",
        unsafe_allow_html=True,
    )


if __name__ == "__main__":
    main()
