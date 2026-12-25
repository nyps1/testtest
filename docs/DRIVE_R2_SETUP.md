# GibsonFilm：Google Drive → Cloudflare R2 全自動同步設定指南

完成這份約 **10 分鐘的一次性設定** 後，你的網站就會每天 **台灣時間凌晨 03:00** 自動掃描 Google Drive 並同步至 Cloudflare R2（也可隨時一鍵立即同步），從此新增底片卷、改卷名、刪照片、換首頁輪播圖都**完全不需要再跑本機腳本或 `git push`**！

---

## 一、Google Drive 資料夾結構規則

在你的 Google Drive 建立一個主資料夾（例如 `GibsonFilm`），把所有 41 卷與未來的新底片都放進去：

```text
Google Drive / GibsonFilm/
├── 1 北大武/            ← 每個子資料夾 = 網站上的一卷底片 Set（依數字自然排序）
│   ├── 001.jpg
│   └── 002.jpg
├── 2/
├── 3 Thai/
├── ...
├── 45 大港 lomo/
├── 46 日本京都/          ← 以後直接新增資料夾就會自動上線！
├── _hero/               ←（選配）放滿 3 張圖，依檔名順序自動更新進場 3 張輪播圖
├── _about/              ←（選配）放 1 張圖，自動更新 About 頁面的大頭照
└── _drafts/             ← 任何底線「_」或點「.」開頭的資料夾都會被自動忽略
```

> **管理規則一覽**：
> - **新增照片／新卷**：直接丟進 Drive 資料夾 → 自動壓成 WebP（長邊 1920px）＋自動修正手機／掃描 EXIF 轉向＋生成 20px 模糊預覽圖。
> - **改卷名／把照片移到別卷**：**零重複上傳**，秒速只更新 `photos.json`！
> - **刪除照片**：在 Drive 丟進垃圾桶或移除 → R2 自動清理對應的舊圖檔，省下 10 GB 免費額度。
> - **防誤刪保險機制**：若 Drive 掃到 0 張或瞬間減少超過 50%，腳本會自動中止保護網站（若確認是刻意大幅刪圖，手動觸發時勾選 `allow_mass_delete` 即可）。

---

## 二、建立 Cloudflare R2 圖床（免費 10 GB＋免流量費）

1. 登入 [Cloudflare Dashboard](https://dash.cloudflare.com/) → 左側點選 **R2 Object Storage**（若首次使用，需依提示啟用 R2 方案，10 GB 與免費流量內均為 NT$ 0）。
2. 點選 **Create bucket**，建立一個 Bucket（例如命名 `gibsonfilm`），位置可選 `Automatic` 或 `APAC`。
3. 進入該 Bucket 的 **Settings** 分頁：
   - **Public Development URL**（或自訂網域 Custom Domain）：點選 **Enable**，記下產生的公開網址（例如 `https://pub-xxxxxxxxxxxx.r2.dev`），這就是 `R2_PUBLIC_URL`。
   - **CORS Policy**（重要！讓網站可跨網域讀取 `data/photos.json`）：貼上以下規則並儲存：
     ```json
     [
       {
         "AllowedOrigins": [
           "https://nyps1.github.io",
           "http://localhost:5173",
           "http://127.0.0.1:5173"
         ],
         "AllowedMethods": ["GET", "HEAD"],
         "AllowedHeaders": ["*"],
         "ExposeHeaders": ["ETag", "Content-Length", "Content-Type"],
         "MaxAgeSeconds": 86400
       }
     ]
     ```
     *(若你未來有綁自己的網域，把網域加進 `AllowedOrigins` 或改成 `["*"]` 即可。)*
4. 回到 **R2 Object Storage** 總覽頁右上角 → **Manage R2 API Tokens** → **Create API Token**：
   - Permissions 選 **Object Read & Write**，指定套用於剛剛的 `gibsonfilm` Bucket。
   - 建立後記下 3 個值：
     - **Account ID**（在 R2 頁面右側或網址列可見）→ `R2_ACCOUNT_ID`
     - **Access Key ID** → `R2_ACCESS_KEY_ID`
     - **Secret Access Key** → `R2_SECRET_ACCESS_KEY`

---

## 三、建立 Google Drive 唯讀服務帳號（僅授權單一資料夾）

1. 前往 [Google Cloud Console](https://console.cloud.google.com/) 選擇或建立任一免費專案。
2. 前往 **APIs & Services → Library**，搜尋並啟用 **Google Drive API**。
3. 前往 **IAM & Admin → Service Accounts → Create Service Account**：
   - 名稱填 `gibsonfilm-drive-sync`，權限可留空直接完成。
   - 點進新建的服務帳號 → **Keys** 分頁 → **Add Key → Create new key → JSON**，下載金鑰 `.json` 檔（切勿上傳到公開 repo）。
   - 記下這個服務帳號的 Email（長得像 `gibsonfilm-drive-sync@xxx.iam.gserviceaccount.com`）。
4. 回到你的 Google Drive，對主資料夾 `GibsonFilm/` 按右鍵 → **共用（Share）**：
   - 加入剛剛的服務帳號 Email，權限選 **檢視者（Viewer）**（唯讀，最安全！）。
5. 點進 `GibsonFilm/` 資料夾，複製網址列 `folders/` 後面那串 ID（例如 `1AbCdEfGhIjKlMnOpQrStUv`），這就是 `GDRIVE_ROOT_FOLDER_ID`（直接貼整串資料夾網址也可以，腳本會自動擷取 ID）。

---

## 四、把 7 個金鑰填入 GitHub Secrets

前往 `https://github.com/nyps1/testtest/settings/secrets/actions`，點選 **New repository secret**，依序新增以下 **7 個 Secrets**：

| Secret 名稱 | 填入內容 |
| :--- | :--- |
| `GDRIVE_SERVICE_ACCOUNT_JSON` | 剛剛下載的服務帳號 `.json` 檔案完整內容（直接全選複製貼上，或 Base64 皆可） |
| `GDRIVE_ROOT_FOLDER_ID` | Google Drive `GibsonFilm/` 資料夾 ID（或整串資料夾網址） |
| `R2_ACCOUNT_ID` | Cloudflare Account ID |
| `R2_ACCESS_KEY_ID` | Cloudflare R2 API Token 的 Access Key ID |
| `R2_SECRET_ACCESS_KEY` | Cloudflare R2 API Token 的 Secret Access Key |
| `R2_BUCKET_NAME` | 你的 R2 Bucket 名稱（例如 `gibsonfilm`） |
| `R2_PUBLIC_URL` | R2 公開網址（例如 `https://pub-xxxxxxxxxxxx.r2.dev`，不含結尾斜線） |

> 在填入這 7 個 Secrets 之前，網站會維持原本運作方式完全不受影響，每日排程也會安全跳過不報錯。

---

## 五、第一次同步與日常使用

1. **首次把既有的 41 卷傳上 Google Drive**：
   - 把你電腦上的 `C:\Users\User\Pictures\底片` 內全部 41 個資料夾上傳到 Google Drive 的 `GibsonFilm/`。
2. **一鍵啟動首次同步**：
   - 打開 `https://github.com/nyps1/testtest/actions/workflows/sync-drive-to-r2.yml`。
   - 點擊右上角 **Run workflow** →（建議第一次先勾 `dry_run: true` 試跑確認掃到的卷數與張數正確）→ 再不勾 `dry_run` 正式執行！
   - 首次 1,548 張全量轉檔約需 **2–4 分鐘**（內建每 150 張自動存檔斷點，不怕中途斷線）。
   - 完成後工作流會**自動更新 `site-config.js` 一次**，網站立即無縫切換為 Cloudflare R2 全球高速圖床！
3. **之後的日常更新**：
   - 隨時在手機或電腦整理 Google Drive 資料夾。
   - **等排程**：每天台灣時間凌晨 03:00 自動增量同步（沒改動約 5 秒結束，新增 1 卷約 15 秒，**不會產生任何多餘的 Git commit**）。
   - **不想等**：打開 GitHub Actions 頁面按一下 **Run workflow**，15 秒內立刻出現在網站上！
