# 🍁 中橋季刊 · 線上投稿與後台審稿系統

**Bridge Magazine Portal** — 秋日紅楓風格的 Streamlit 網站，
一套系統同時做兩件事：

| 對象 | 用途 |
|---|---|
| **投稿者**（橋友，免登入） | 填表單、貼／上傳文章、上傳多張照片＋圖說 |
| **編輯**（帳密登入） | 依年份季別檢視所有投稿全文、圖說、下載原檔；審閱 AI 校對結果並將定稿寄給編輯部存查 |

送出的每一筆投稿會**同時**存到 4 個地方（見下方〈資料流向〉），
編輯不必守著網站，投稿一進來就會收到 email，也已在背景自動跑完一次 **AI 智慧校對**
（模組二，投稿者不會看到這個過程）。編輯後台還能設定本期期別、上傳賽程表等補充資料
（模組三），**一鍵把本期核定稿件生成一份排版好的 Google 文件**（模組四），
再**一鍵發布成公開的 3D 翻頁電子書**（模組五）。

---

## GitHub Pages 版（2026-12 起的主版本）

Streamlit 免費方案閒置會睡眠、要等它醒來，所以改成**靜態網頁放 GitHub Pages**（不會睡）＋
**Apps Script 當後端**。功能與 Streamlit 版相同，兩版共用同一份 Google 試算表與 Drive，
搬家期間 Streamlit 版保留當備用。

| | 網址 |
|---|---|
| 投稿頁（給橋友） | <https://lyf1228.github.io/bridge-submission-portal/> |
| 編輯後台 | <https://lyf1228.github.io/bridge-submission-portal/admin.html> |

**架構**

- `docs/`：網頁（投稿表單 `index.html`、後台 `admin.html`）。Word／PDF 文字解析在瀏覽器裡做。
- `apps_script.gs`：唯一的後端，以你的身分執行——寫試算表、存 Drive、寄 Gmail、呼叫 Claude
  校對、建 Google 文件、推送到 GitHub。所有密碼與金鑰放在 Apps Script 的**指令碼屬性**，
  網頁原始碼裡沒有任何密碼（repo 是公開的）。
- AI 校對：Apps Script 對外連線約 60 秒上限，長文會自動切成約 800 字一段**平行校對**再組回。

**部署／更新後端（每次 `apps_script.gs` 有改都要做）**

1. <https://script.google.com/> → 專案「中橋季刊投稿－Drive 收檔」→ 把 `apps_script.gs` 整份貼進 `Code.gs`（覆蓋）
2. 第一次搬家時才需要：新增一個指令碼檔，貼上本機 `設定指令碼屬性.local.gs`（不在 GitHub 上）→
   上方函式選 `setupProperties` → 執行 → 授權 → 看到「已寫入 10 項」後刪掉這個檔
3. 部署 → 管理部署作業 → 鉛筆 → 版本「建立新版本」→ 部署（網址不變，`docs/assets/config.js` 不用改）

**本機預覽與測試**（不碰真實資料，用記憶體模擬 Google 服務）

```bash
node tests/test_backend.js
```

```bash
node tests/mock_server.js
```

後者開在 <http://localhost:8790/>，後台帳密 `editor` / `demo`，資料全部是假的。

> 以下各節是 Streamlit 版的說明，資料流向與五個模組的操作方式兩版相同。

---

## 目錄

1. [投稿者怎麼用](#投稿者怎麼用)
2. [編輯怎麼用](#編輯怎麼用)
3. [資料流向：投稿存到哪裡](#資料流向投稿存到哪裡)
4. [本系統目前的部署資訊](#本系統目前的部署資訊)
5. [本機開發啟動](#本機開發啟動)
6. [完整設定教學（重建時看這裡）](#完整設定教學重建時看這裡)
7. [維護與更新](#維護與更新)
8. [疑難排解](#疑難排解)
9. [檔案結構](#檔案結構)
10. [安全須知](#安全須知)

---

## 投稿者怎麼用

1. 打開編輯給的網址（`https://<名稱>.streamlit.app`）。
2. 依序填：
   - **投稿期別**：西元年份 ＋ 春／夏／秋／冬季號
   - **投稿者姓名、聯絡 Email**（會做 Email 格式檢查）
   - **文章標題**、**建議刊登單元**
     （焦點快訊／橋海漫遊／橋藝教室／橋訊公告／讀者心得）
   - **文章內文**：可「線上直接貼純文字」，或「上傳 DOCX / PDF」
     （系統會自動抽出純文字回填，可再修改）
   - **照片**：可一次多張（PNG／JPG／JPEG），**每張有獨立的圖說欄位**
3. 若稿件有牌局覆盤，表單上方有按鈕可先去
   [牌局與叫牌排版工作台](https://bridge-diagram-generator.streamlit.app/) 做高畫質牌圖，再回來上傳。
4. 按「🍁 送出投稿」→ 出現楓葉感謝回條即完成。

---

## 編輯怎麼用

1. 開同一個網址，左側欄點「🔐 編輯後台登入」。
2. 輸入帳號密碼（設定在 secrets 的 `[app]`，見〈部署資訊〉）。
3. 登入後畫面分五個頁籤：

   **📋 投稿總覽**
   - 左側欄顯示 Google Drive／Sheets／通知信／AI 校對四個管道的連線狀態
   - 上方可依 **年份** 與 **季別** 篩選；清單表格：投稿時間、投稿人、Email、標題、分類、照片數
   - 點任一筆展開：**放大字級**的完整內文、每張照片圖說、
     「開啟這篇投稿的 Google Drive 資料夾」連結、下載原始文檔／整包 ZIP

   **🤖 AI 校對與審稿**（模組二）
   - 下拉選單選一篇投稿，會標示該篇「校對：已完成 / 未執行 / 失敗」
   - 已完成的：左欄原始稿、右欄 AI 校對稿（**可直接編輯**），下方是「原句／修訂句／修正理由」對照表
   - 改到滿意後按「📧 確認定稿並寄給編輯部」，系統會把修訂後全文＋對照表 email 給編輯部
     （`[email].recipients`）存查，**不會直接寄給投稿者本人**——逐句列出修訂容易讓投稿者
     覺得被過度挑剔，後續要不要／怎麼跟投稿者說，由編輯自行決定
   - 未執行 / 失敗的（例如投稿時 AI 校對還沒設定、或當次呼叫失敗）：按「🤖 立即執行 AI 校對」手動補跑

   **🗓️ 期刊期別與補充資料**（模組三）
   - 設定編輯部**目前製作中的期別**（年份＋季別），存在 Google Sheets 的「設定」分頁，
     全體編輯共用同一個設定，重新整理、換裝置都不會跑掉
   - 選定的季別會**自動套用當季主題色**到後台介面（僅限登入後的畫面，讀者投稿頁不受影響）：
     春＝嫩綠活力、夏＝海洋晴空藍、秋＝秋風紅楓葉（預設）、冬＝冷冽銀白
   - 補充資料上傳區：賽程表、公告公文、活動花絮照片、臨時插圖——**不會出現在讀者投稿表單**，
     存到同一個 Drive 資料夾下的 `【期刊補充資料】<年><季>` 子資料夾（同一期的補充資料會累積在
     同一個資料夾），並記錄到 Google Sheets 的「補充資料」分頁
   - 下方列表可依年份／季別篩選已上傳的補充資料，點連結開啟 Drive 檔案

   **📰 生成本期文件**（模組四）
   - 選「單欄」或「雙欄」排版
   - 上方會預覽本期（依「期刊期別與補充資料」設定的期別）會收錄哪些投稿，依建議分類自動歸入
     【焦點快訊】【橋海漫遊】【橋藝教室】【橋訊公告】【讀者心得】五節；每篇優先使用 **AI 校對定稿**
     （沒校對過的用原文）；補充資料裡的活動花絮照片／臨時插圖會嵌成圖片、賽程表／公告公文附上連結，
     都併入【橋訊公告】
   - 按「🚀 產生本期 Google 文件」，系統會請你自己部署的 Apps Script 建立一份 **Google 文件**
     （不是本機 Word 檔）——含封面、目錄、分節內文、圖片，存進你的 Drive；產生後可以直接點連結
     打開繼續編輯，或用 Google 文件自己的「檔案 → 下載」存成 Word／PDF 到本機

   **🚀 發布電子書**（模組五）
   - 要先在「生成本期文件」產生過 Google 文件才能用
   - 按「🚀 發布本期到 GitHub Pages」：把文件匯出成 PDF、連同一個自帶 3D 翻頁效果的靜態網頁
     一起推到你另外設定的 GitHub repo，並啟用 GitHub Pages，完成後給你一個公開網址
     （例如 `https://lyf1228.github.io/bridge-magazine-archive/2026-autumn/`）
4. 想拿**印刷級照片原檔** → 點該篇的 Drive 資料夾連結，或去收件信箱找那封投稿通知信的附件。

---

## 資料流向：投稿存到哪裡

一筆投稿送出後，系統依 `secrets.toml` 有設定哪些區塊，把資料送到對應的地方
（可同時開啟多個；沒設定的就自動略過）：

| # | 目的地 | secrets 區塊 | 內容 |
|---|---|---|---|
| 1 | **本機資料夾** `submissions/<年>_<季>/<時間>_<投稿者>/` | 無（一定會做） | `content.txt`、原始照片、原始文檔、`metadata.json` |
| 2 | **Google Drive** 目標資料夾下的子資料夾 `投稿者姓名＿文章標題` | `[drive]` | `文章內文.txt`、原始照片、原始文檔、`metadata.json` |
| 3 | **Google Sheets** 總表新增一列 | `[google]` + `[gcp_service_account]` | 時間／期別／投稿人／Email／標題／分類／全文／照片數／圖說／**該篇 Drive 連結**／AI 校對狀態與結果 |
| 4 | **Email** 給編輯部（可多位收件人） | `[email]` | 全文正文 ＋ 所有原始照片、文檔附件 ＋ AI 校對狀態；回覆會回到投稿者 |
| 5 | **AI 智慧校對**（模組二）：Drive 子資料夾 `（AI校正）投稿者姓名＿文章標題`，與第 2 項同一個 Drive 資料夾下 | `[anthropic]` | `AI校對後內文.txt`、`AI修訂對照表.docx`、`metadata.json`；結果也寫回同一列 Google Sheets |

**補充資料（模組三，編輯後台手動上傳，非投稿流程）**：本機 `supplements/<年>_<季>/<時間>_<類別>/`
＋ Drive 同一資料夾下的 `【期刊補充資料】<年><季>`（同一期累積）＋ Google Sheets「補充資料」分頁。

**模組四／五（編輯後台按鈕觸發，非投稿流程）**：
「生成本期文件」把本期核定稿件 ＋ 補充資料，交給 Apps Script 建成一份 Google 文件
（存進 Drive 目標資料夾下的 `【中橋季刊】<年><季>`）；「發布電子書」再把那份文件匯出成 PDF，
連同 3D 翻頁網頁一起推到 `[github].repo` 設定的 GitHub repo 並啟用 GitHub Pages。

> ⚠️ **部署到 Streamlit Cloud 時，第 1 項（本機）會在容器重啟後消失。**
> 所以雲端版務必至少設定 `[drive]` 或 `[email]`，投稿檔案才會安全保存。
>
> 第 5 項（AI 校對）在投稿存檔完成後**立刻**於背景執行、對投稿者完全無感——
> 前台不會顯示任何跟 AI 有關的文字，回條只會列出已完成的一般儲存管道。
> 若 Claude API 未設定或當次呼叫失敗，投稿本身仍會正常完成，只是該篇的
> 「AI校對狀態」會是「未執行」或「失敗」，編輯可在後台手動補跑。

---

## 本系統目前的部署資訊

> 機密值（金鑰、密碼、Web App 網址）不寫在這裡也不進 Git，
> 集中在本機的 `我的設定值.local.md`（已被 `.gitignore` 排除）。

| 項目 | 值 |
|---|---|
| GitHub | <https://github.com/lyf1228/bridge-submission-portal>（公開，branch `main`） |
| 線上網址 | `https://<部署時取的名稱>.streamlit.app`（名稱不可含 `portal`） |
| 後台帳號 | 設定在 Streamlit Cloud 的 Secrets `[app]` |
| Google Drive 目標資料夾 | <https://drive.google.com/drive/folders/1EoO3z1L0lz6MgryLPeJby_GRPHMHvO-R>（原稿與 AI 校正稿同放這裡，用資料夾名稱區分） |
| Google Sheets 總表 | 「中橋季刊投稿」（服務帳戶 `portal-bot@…` 已共用為編輯者） |
| Apps Script 專案 | 「中橋季刊投稿－Drive 收檔」（script.google.com，執行身分＝擁有者） |
| 投稿通知信收件人 | `lyf1228@gmail.com`、`shon.yang@gmail.com` |
| AI 校對 | Claude API（Anthropic），金鑰設定在 `[anthropic]`，模型預設 `claude-sonnet-5` |
| 發行版 repo | <https://github.com/lyf1228/bridge-magazine-archive>（公開，模組五自動發布 PDF ＋ 電子書，與程式碼 repo 分開） |

---

## 本機開發啟動

```bash
python3 -m venv .venv
source .venv/bin/activate            # Windows: .venv\Scripts\activate
pip install -r requirements.txt
streamlit run app.py
```

- 瀏覽器開 `http://localhost:8501`
- 本機設定放 `.streamlit/secrets.toml`（見下方教學；此檔不進 Git）
- 完全沒有 `secrets.toml` 也能跑：投稿只存本機 `submissions/`，後台讀本機資料

---

## 完整設定教學（重建時看這裡）

三個區塊都是**選填、可任意搭配**。把值填進 `.streamlit/secrets.toml`
（本機開發用）以及 Streamlit Cloud 的 **App → Settings → Secrets**（雲端用）。

### 設定一：Google Drive（存投稿檔案）

個人 Gmail 的服務帳戶沒有雲端硬碟容量，無法直接寫入 Drive。
做法：在自己的 Google 帳號下部署一支 Apps Script，以「你的身分」把檔案寫進資料夾。

1. <https://script.google.com/> → **新增專案**
2. 把 [`apps_script.gs`](apps_script.gs) 整段貼進 `Code.gs`（覆蓋原有內容）
3. 改最上面兩行：
   - `ROOT_FOLDER_ID`：目標資料夾 ID（資料夾網址 `/folders/` 後那串；已預填）
   - `TOKEN`：自訂一組通關字串（英數）
4.（**只有要用模組四「雙欄」排版才需要**，只用單欄可跳過）左側「服務」旁的 **＋** →
   搜尋「**Google Docs API**」→ 加入
5. 右上 **部署 → 新增部署作業 → 網頁應用程式**
   - 執行身分：**我**
   - 誰可以存取：**任何人**
   - 部署 → 授權（出現「Google 未驗證」→ 進階 → 前往…（不安全）→ 允許）
6. 複製「網頁應用程式」網址（`…/exec` 結尾）
7. 填 secrets：
   ```toml
   [drive]
   token = "和 apps_script.gs 裡 TOKEN 一字不差"
   webapp_url = "剛剛複製的 …/exec 網址"
   ```

> 之後若要把單欄已部署的版本升級成支援雙欄：回 Apps Script 專案做步驟 4，
> 然後「部署 → 管理部署作業 → 編輯(鉛筆) → 版本選『新版本』→ 部署」（網址不變，不用改 secrets）。

### 設定二：Google Sheets（彙整總表）

1. <https://console.cloud.google.com/> → 新增專案
2. 「☰ → API 和服務 → 程式庫」→ 啟用 **Google Sheets API**
3. 「憑證 → 建立憑證 → 服務帳戶」名稱 `portal-bot` → 建立
4. 點進該服務帳戶 → 分頁「**金鑰 / KEYS**」→ 新增金鑰 → JSON → 下載
5. <https://sheets.new> 建試算表「中橋季刊投稿」→ 右上「共用」→
   貼服務帳戶信箱（`portal-bot@專案.iam.gserviceaccount.com`）→ 權限「**編輯者**」
6. 填 secrets：
   ```toml
   [google]
   sheet_url = "你的試算表完整網址"

   [gcp_service_account]
   type = "service_account"
   project_id = "…"
   private_key_id = "…"
   # ↓ 用三引號多行，直接貼 PEM，不要用 \n（貼到 Streamlit 才不會壞）
   private_key = """
   -----BEGIN PRIVATE KEY-----
   MIIE…（很多行）…
   -----END PRIVATE KEY-----
   """
   client_email = "portal-bot@專案.iam.gserviceaccount.com"
   client_id = "…"
   token_uri = "https://oauth2.googleapis.com/token"
   ```

### 設定三：投稿通知信（Gmail SMTP）

1. 寄件信箱開啟**兩步驟驗證** → <https://myaccount.google.com/apppasswords> 產生「應用程式密碼」（16 碼）
2. 填 secrets：
   ```toml
   [email]
   sender = "lyf1228@gmail.com"
   app_password = "abcd efgh ijkl mnop"
   recipients = ["lyf1228@gmail.com", "shon.yang@gmail.com"]
   ```

### 設定四：AI 智慧校對（Claude API，模組二）

1. 到 <https://console.anthropic.com/settings/keys> 登入／註冊，建立一組 API 金鑰
   （`sk-ant-...` 開頭；這是**開發者金鑰**，跟 claude.ai 網頁聊天的帳號無關，另外計費）
2. 填 secrets：
   ```toml
   [anthropic]
   api_key = "sk-ant-api03-...."
   # model = "claude-sonnet-5"   # 選填，預設就是這個
   ```
3. 設定好之後，**新投稿送出時就會自動在背景校對一次**，不用做任何其他設定；
   後台「🤖 AI 校對與審稿」頁籤可以審閱結果、編輯定稿、寄給編輯部存查。

> 校對內容：錯別字、標點語法、語意潤飾，以及橋牌術語規範化（叫品、合約、
> 莊家／防禦方、防禦信號等寫法統一）。不會更動原作者的語氣與觀點，也不會
> 自行擴寫或大幅改寫段落結構。

### 設定五：發布到 GitHub Pages（模組五）

1. <https://github.com/settings/tokens> → **Generate new token (classic)**
   - Note 隨便打（例：`bridge-magazine-publish`）
   - 勾選 **`repo`** 範圍
   - 產生後**立刻複製**那組 `ghp_....` 開頭的字串（關掉頁面就看不到了）
2. 填 secrets：
   ```toml
   [github]
   token = "ghp_...."
   repo = "lyf1228/bridge-magazine-archive"   # <帳號>/<專門放發行版的 repo>
   ```
3. repo **不用先手動建立**——第一次按「發布本期到 GitHub Pages」時，如果這個 repo 還不存在，
   系統會自動建立一個公開 repo 並啟用 GitHub Pages
4. 要讓共同主編一起管理發行版（不是程式碼）：到這個 repo → **Settings → Collaborators →
   Add people** → 輸入對方的 GitHub 帳號

> 這個 repo 跟本系統程式碼所在的 `bridge-submission-portal` 是**分開的兩個 repo**，
> 只會放每一期發布的 PDF 與電子書靜態網頁，不會動到程式碼。

### 部署到 Streamlit Community Cloud

1. <https://share.streamlit.io> → GitHub 帳號登入 → **New app** → **從現有 repo 部署**
2. Repository `lyf1228/bridge-submission-portal`、Branch **`main`**、Main file **`app.py`**
3. **App URL** 取一個名稱（**不能含 `portal`**，例：`bridge-magazine-submission`）
4. **Advanced settings → Secrets** → 貼上整份 secrets 內容 → 儲存
5. **Deploy**，2–5 分鐘後取得公開網址

---

## 維護與更新

- **改程式**：本機改好 → `git push` 到 `main` → Streamlit Cloud 會**自動重新部署**。
- **改設定（金鑰／密碼／收件人）**：App → **⋮ → Settings → Secrets** 改完 Save，
  約 1 分鐘生效。本機的 `.streamlit/secrets.toml` 記得同步改。
- **改 Apps Script**：改完 `Code.gs` → **部署 → 管理部署作業 → 編輯(鉛筆) →
  版本選「新版本」→ 部署**（網址不變）。只按儲存不重新部署不會生效。
- **Streamlit 自動加的 commit**：首次部署後 Streamlit 會 push 一個
  `Added Dev Container Folder`（`.devcontainer/`），下次本機 `git pull` 收下即可。

---

## 疑難排解

| 症狀 | 原因 / 解法 |
|---|---|
| 部署表單「This repository does not exist」 | repo 是私有的，Streamlit 看不到 → 改公開，或到 <https://github.com/settings/installations> 授權 Streamlit 存取該 repo |
| 部署表單「This branch does not exist」 | branch 欄填成 `master` → 改 **`main`** |
| App URL「can't include the term 'portal'」 | 換一個不含 `portal` 的名稱 |
| 後台「後台尚未設定密碼」 | Streamlit 的 Secrets 沒貼、或沒有 `[app]` 區塊 → 補上並 Save |
| 後台「Invalid private key」 | 貼進 Secrets 的 `private_key` 壞了 → 改用**三引號多行**格式重貼（見設定二） |
| 後台「Invalid format: please enter valid TOML」 | 貼到不完整或含說明文字（如「…中間很多行…」）→ 貼**完整**內容 |
| 打開 Google 試算表顯示「無法開啟這個檔案」 | 瀏覽器登入的 Google 帳號不是擁有者 → 切換到擁有者帳號 |
| 投稿回條只出現部分管道 | 該管道的 secrets 沒設定或設定錯 → 登入後台看左側欄狀態文字 |
| 後台「AI 校對」頁籤顯示「尚未設定 Claude API 金鑰」 | secrets 沒有 `[anthropic]` 或 `api_key` 是空的／還是範本裡的假值 → 補上真正的金鑰 |
| 某篇投稿「校對：未執行」或「校對：失敗」 | 該篇送出當下 AI 校對未設定或呼叫失敗（投稿本身不受影響）→ 在「AI 校對與審稿」選到那篇，按「🤖 立即執行 AI 校對」手動補跑 |
| 舊試算表少了 AI 相關欄位 | 系統會在下次連線時自動把缺的欄位（AI校對狀態…）補到既有表頭後面，不用手動改表 |
| 「生成本期文件」頁籤顯示「尚未部署最新版 apps_script.gs」或按鈕沒反應 | Apps Script 專案還是舊版程式碼 → 把最新的 `apps_script.gs` 整段重貼進 `Code.gs`，**部署 → 管理部署作業 → 編輯 → 版本選『新版本』→ 部署**（網址不變，不用改 secrets） |
| 選「雙欄」產生的文件變成「單欄（雙欄設定失敗，已回退）」 | Apps Script 專案沒啟用「Google Docs API」進階服務 → 左側「服務」旁 ＋ → 搜尋「Google Docs API」→ 加入，重新部署新版本後再試 |
| 「發布電子書」頁籤顯示「尚未設定 GitHub」 | secrets 沒有 `[github]` 或 `token`／`repo` 是空的 → 補上真正的 Personal Access Token（見設定五） |
| 發布時出現「Bad credentials」或「404」 | `[github].token` 過期／打錯，或 `repo` 這個帳號沒有建立權限 → 重新產生 token（勾選 `repo` 範圍）並確認帳號正確 |
| 發布成功但打開 GitHub Pages 網址還是舊內容 | GitHub Pages 的 CDN 快取，通常幾分鐘內會更新，重新整理或稍等即可，不是發布失敗 |

---

## 檔案結構

```
bridge-submission-portal/
├── docs/                         # GitHub Pages 版網頁（主版本）
│   ├── index.html                #   讀者投稿表單
│   ├── admin.html                #   編輯後台（五個頁籤）
│   └── assets/                   #   style.css、config.js（Apps Script 網址）、common.js、form.js、admin.js
├── apps_script.gs                # 後端：GitHub Pages 版全部功能 ＋ 舊 Streamlit 版的上傳／create_doc／export_pdf
├── 設定指令碼屬性.local.gs        # 一次性把密碼金鑰寫進 Apps Script（不進 Git）
├── tests/                        # node tests/test_backend.js；node tests/mock_server.js（本機預覽）
├── app.py                        # Streamlit 版（備用）：表單 + 後台 + 檔案解析 + 秋日紅楓 CSS + 各季主題色
├── storage.py                    # Google Sheets 後端（gspread；投稿／設定／補充資料 三個分頁）
├── gdrive.py                     # Google Drive 後端（POST 給 Apps Script）
├── mailer.py                     # Gmail SMTP：投稿通知信 + AI 校對定稿信（寄給編輯部）
├── proofreader.py                # AI 智慧校對（Claude API）＋ 修訂對照表 docx 產生
├── github_publisher.py           # 模組五：發布 PDF ＋ 3D 翻頁電子書到 GitHub Pages（另一個發行版 repo）
├── requirements.txt
├── README.md
├── .gitignore
├── .devcontainer/                # Streamlit Cloud 自動產生
├── .streamlit/
│   ├── secrets.toml.example      # 設定範本
│   └── secrets.toml              # 你的實際設定（不進 Git）
├── 我的設定值.local.md            # 個人機密備份（不進 Git，*.local.* 規則）
├── submissions/                  # 執行後自動產生（不進 Git）
└── supplements/                  # 模組三補充資料，執行後自動產生（不進 Git）
```

字級：全站 base 17px、文章內文／圖說約 20px（≥ 14pt），方便長時間審稿。

---

## 安全須知

- **不進 Git**：`submissions/`（讀者個資）、`.streamlit/secrets.toml`、任何 `*.local.*` 檔。
  推之前先 `git status` 確認這些沒被加進去。
- 後台密碼、服務帳戶金鑰、Gmail 應用程式密碼、Apps Script `TOKEN` —— 任何一個外洩：
  到對應的 Google 頁面撤銷／重建即可，不影響你的個人帳號主體。
- `TOKEN` 是 Apps Script 唯一的門禁（擋別人亂丟檔案到你 Drive），要換就 `.gs` 和 secrets 兩邊一起改並重新部署。
- 原始碼本身不含任何機密：帳密只從 `st.secrets` 讀，未設定時後台無法登入。
- Claude API 金鑰外洩：到 <https://console.anthropic.com/settings/keys> 刪除重建即可，
  不影響其他帳號功能；每次校對都會消耗你自己的 API 額度（依用量計費）。
