# GibsonFilm：Google Drive → GitHub Pages 自動同步操作指南

這份指南會一步步帶你完成 **一次性設定（約 10 分鐘）**。設定完成後，你只需要把新拍好的底片資料夾上傳到 Google Drive，GitHub Actions 就會定期自動把照片壓縮並同步到你的網站 [`https://nyps1.github.io/testtest/`](https://nyps1.github.io/testtest/)，完全不用綁定信用卡、也不用再跑本機腳本！

---

## 一、已完成項目總覽（現在的網站狀態）

以下架構與照片處理都已經幫你準備好了：

- **純 GitHub Pages 同網域託管（0 費用、0 信用卡、僅需 2 個 GitHub Secrets）**：
  - 網站 [`https://nyps1.github.io/testtest/`](https://nyps1.github.io/testtest/) 已由 **`gh-pages`** 分支直接發布。
  - 所有照片皆以同網域相對路徑 `./images/gallery/...` 載入，完全獨立運作、不依賴外部圖床或其他儲存庫。
- **既有 41 卷、1,548 張底片已全數壓縮上線**：
  - 規格：**長邊 1600px / WebP quality 78**，搭配 **20px LQIP 模糊預覽圖**，並已自動修正部分卷數的尺寸中繼資料。
  - 圖庫容量由原本的 `675.53 MB` 大幅縮減至實測 **`325.41 MB`**（加上前端程式、進場圖與索引資料後，整個 `gh-pages` 發布總容量實測為 **`327.75 MB`**，距離 GitHub Pages 1 GB 上限僅使用約 **32%**，剩餘約 **696 MB**，以每卷 38 張約 8.0 MB 估算，大約還能再拍 **85+ 卷／3,200+ 張**）。
- **雙分支輕量架構**：
  - **`main` 分支**：只存放網站程式碼、同步引擎（`sync/`）、GitHub Actions 工作流與本操作指南，永遠維持輕量（約 **2 MB**），不塞入大量作品圖檔。
  - **`gh-pages` 分支**：存放實際發布的網站與壓縮圖庫；每次部署或同步都會重建為**單一最新 commit（orphan force-push）**，即使之後刪圖或換圖，`.git` 歷史也永遠不會膨脹。
- **雙工作流就緒**：
  - **Sync Google Drive to GitHub Pages**（`.github/workflows/sync-drive-to-ghpages.yml`）：每月自動同步＋隨時手動一鍵同步（含試跑預覽 `dry_run`、防誤刪安全守衛、防 60 天休眠保活）。
  - **Deploy Frontend to GitHub Pages**（`.github/workflows/deploy-frontend.yml`）：未來修改 `main` 的前端網頁程式時，自動把新版前端套用到 `gh-pages` 並**完整保留所有已同步的照片與 `photos.json`**。

> **還沒設定 Google Drive 前完全沒關係**：在填入 2 個 GitHub Secrets 之前，網站會直接顯示已經壓縮好的 1,548 張照片，每月排程也會安全跳過不報錯。

---

## 二、步驟一：建立免費 Google Cloud 服務帳號並下載金鑰（免信用卡）

> **完全免費提醒**：建立 Google Cloud 專案、啟用 Google Drive API 與建立服務帳號**完全免費，不需要綁定信用卡，也不需要啟用帳單（Billing）**。如果頁面出現試用或填寫帳單提示，直接略過即可。

1. 前往 [Google Cloud Console](https://console.cloud.google.com/) 並登入你的 Google 帳號。
2. 點選左上角專案下拉選單 → **New Project（新增專案）**（名稱可填 `gibsonfilm-sync`，若已有免費專案也可直接使用）。
3. 確認左上角已切換到該專案後，左側選單前往 **APIs & Services → Library（API 和服務 → 程式庫）**：
   - 搜尋 **Google Drive API** → 點進去按 **Enable（啟用）**。
4. 左側選單前往 **IAM & Admin → Service Accounts（IAM 與管理 → 服務帳戶）**：
   - 點選上方 **+ Create Service Account（建立服務帳戶）**。
   - **Service account name** 填入：`gibsonfilm-drive-sync` → 按 **Create and Continue**。
   - 接下來的「Grant this service account access to project」與「Grant users access」兩個權限步驟**全部留空直接略過**，直接按 **Done（完成）**。
5. 在服務帳戶清單中，**記下這個帳號的 Email**（格式類似 `gibsonfilm-drive-sync@你的專案ID.iam.gserviceaccount.com`），下一步共用 Google Drive 資料夾會用到。
6. 點進剛建好的服務帳戶 → 切換到 **Keys（金鑰）** 分頁：
   - 點選 **Add Key → Create new key → 選 JSON → Create**。
   - 瀏覽器會自動下載一個 `.json` 金鑰檔到你的電腦。

> **資安提醒**：這個 `.json` 檔案就像一把只開這顆資料夾的鑰匙，**絕對不要上傳到公開的 GitHub Repo 或傳給別人**；等步驟三貼進 GitHub Secrets 後即可安全保存或刪除本機副本。

---

## 三、步驟二：整理 Google Drive `GibsonFilm/` 資料夾、共用並取得 Folder ID

### 1. 資料夾結構規則

在你的 Google Drive 建立一個主資料夾（建議命名為 `GibsonFilm`），結構如下：

```text
Google Drive / GibsonFilm/
├── 1 北大武/            ← 每個子資料夾 = 網站上的一卷底片（支援中文數字自然排序）
│   ├── 001.jpg
│   └── 002.jpg
├── 2/
├── 3 Thai/
├── ...
├── 45 大港 lomo/
├── 46 日本京都/          ← 以後拍完新底片，直接新增資料夾就會自動上線！
├── _hero/               ←（選配）放滿 3 張圖，依檔名排序覆蓋進場 3 張輪播圖
├── _about/              ←（選配）放 1 張圖，取檔名第 1 張覆蓋 About 大頭照
└── _drafts/             ← 任何「_」或「.」開頭的資料夾／檔案都會自動忽略
```

**資料夾與圖片支援規則**：
- **排序規則**：使用台灣繁體中文數字自然排序（`zh-Hant-TW`），因此 `2` 會排在 `10` 前面，與目前網站 41 卷順序 100% 一致。
- **支援格式**：`JPG` / `JPEG` / `PNG` / `WebP` / `HEIC` / `HEIF` / `TIFF` / `BMP` / `AVIF` / `GIF`（自動依 EXIF 轉正方向，不會出現直拍變橫圖）。
- **子資料夾與捷徑**：單一底片卷資料夾內支援最多 **3 層**子資料夾與 Google Drive 捷徑；空資料夾會自動略過。
- **特殊資料夾**：
  - `_hero/`（選配）：必須放滿 **3 張**圖片才會覆蓋進場 3 張輪播圖；如果沒建 `_hero/` 或裡面不足 3 張，會自動保留網站原本的進場圖。
  - `_about/`（選配）：放 **1 張**圖片（若有多張則取檔名第 1 張）覆蓋 About 頁面的大頭照；如果沒建 `_about/`，會顯示原本內建大頭照。
  - `_drafts/` 或任何以 `_`、`.` 開頭的資料夾或檔案（例如 `_選圖中`、`.DS_Store`）：全部自動忽略，適合用來放還沒挑好的草稿。

### 2. 上傳既有的 41 卷底片

如果你電腦裡還留著原本的底片資料夾（例如 `C:\Users\User\Pictures\底片`），請直接把全部 **41 個底片卷資料夾**整批上傳到 Google Drive 的 `GibsonFilm/` 裡面。

<details>
<summary>點此展開：既有 41 卷完整資料夾名稱與張數對照表（共 1,548 張）</summary>

| # | 資料夾名稱 | 張數 | # | 資料夾名稱 | 張數 |
|---:|---|---:|---:|---|---:|
| 1 | `1 北大武` | 36 | 22 | `21 test test垃圾相機` | 37 |
| 2 | `2` | 33 | 23 | `23` | 39 |
| 3 | `3 Thai` | 37 | 24 | `24` | 38 |
| 4 | `4` | 37 | 25 | `25 遺失ㄉ秀湖` | 36 |
| 5 | `5` | 37 | 26 | `26` | 39 |
| 6 | `6` | 37 | 27 | `27 有小熊貓` | 27 |
| 7 | `7` | 36 | 28 | `28 這卷超普` | 39 |
| 8 | `8` | 38 | 29 | `29 香港 馬場` | 38 |
| 9 | `9` | 40 | 30 | `30 嘉義,西港 慶生` | 36 |
| 10 | `10` | 39 | 31 | `31 自己洗ㄉ底片` | 38 |
| 11 | `11` | 38 | 32 | `32 日本` | 39 |
| 12 | `12` | 39 | 33 | `33 日本` | 37 |
| 13 | `13 canon 100qd` | 40 | 34 | `34 四秀 + 畢業` | 39 |
| 14 | `14 都會公園` | 35 | 35 | `35 四秀` | 38 |
| 15 | `15` | 37 | 36 | `36 拍一點的四秀+` | 39 |
| 16 | `16` | 38 | 37 | `37麻將+大瓜` | 40 |
| 17 | `17 玉山` | 38 | 38 | `38 沒很爽的爽團` | 40 |
| 18 | `18 琉球迎王` | 38 | 39 | `43 新康` | 38 |
| 19 | `19 彩色的迎王` | 38 | 40 | `44` | 39 |
| 20 | `20` | 37 | 41 | `45 大港 lomo` | 39 |
| 21 | `21` | 45 | | **合計（41 卷）** | **1,548** |

> 小提醒：若你的電腦裡這 41 卷資料夾名稱完全維持上述名稱（包含 `21` 與 `21 test test垃圾相機`、`25 遺失ㄉ秀湖`、`30 嘉義,西港 慶生`、`31 自己洗ㄉ底片`、`34 四秀 + 畢業`、`36 拍一點的四秀+`、`37麻將+大瓜` 等），同步後網站上的卷名與排序就會與現在 100% 吻合。

</details>

### 3. 共用給服務帳號並複製 Folder ID

1. 在 Google Drive 對主資料夾 `GibsonFilm/` 按右鍵 → **共用（Share）**。
2. 貼上步驟一記下的**服務帳號 Email**（例如 `gibsonfilm-drive-sync@xxx.iam.gserviceaccount.com`）。
3. 權限選 **檢視者（Viewer）**（唯讀最安全，底下所有子資料夾會自動繼承），可取消勾選「通知使用者」，按 **共用 / 傳送**。
4. 點進 `GibsonFilm/` 資料夾，複製瀏覽器網址列 `folders/` 後面的那串英數字（例如網址是 `https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUv`，Folder ID 就是 `1AbCdEfGhIjKlMnOpQrStUv`；直接貼整串網址也可以，腳本會自動擷取）。

---

## 四、步驟三：在 GitHub 新增 2 個 Secrets

前往 [`https://github.com/nyps1/testtest/settings/secrets/actions`](https://github.com/nyps1/testtest/settings/secrets/actions)，點選右上角 **New repository secret**，依序新增以下 **2 個 Secrets**：

| Secret 名稱 | 填入內容 |
| :--- | :--- |
| `GDRIVE_SERVICE_ACCOUNT_JSON` | 用記事本開啟步驟一下載的 `.json` 金鑰檔，**全選複製整份內容**貼上（包含開頭 `{` 到結尾 `}`；或 Base64 編碼亦支援） |
| `GDRIVE_ROOT_FOLDER_ID` | 步驟二複製的 `GibsonFilm/` 資料夾 ID（或直接貼整串資料夾網址） |

只需要這 **2 個**，沒有任何其他 Secret 需要填寫！

---

## 五、步驟四：安全執行第一次同步（先 `dry_run` 預覽，再正式執行）

41 卷都上傳到 Google Drive、2 個 Secrets 也填好之後，建議按照以下兩步完成第一次切換：

1. 前往 [`https://github.com/nyps1/testtest/actions`](https://github.com/nyps1/testtest/actions)，點選左側工作流 **Sync Google Drive to GitHub Pages**。
2. **第一次先試跑預覽（不改動網站）**：
   - 點擊右上角 **Run workflow**。
   - **勾選 `dry_run`**（`true`），`allow_mass_delete` 維持不勾選（`false`）→ 按綠色 **Run workflow**。
   - 等幾秒執行完成後，點進該次執行記錄（Summary 表格或 Log），確認：
     - `Film Rolls` 顯示 `41`（或加上你的新卷數）
     - `Gallery Photos` 顯示約 `1548`（或加上你的新張數）
   - 此模式**完全不會改寫 `gh-pages` 或刪檔**，非常安全。
3. **確認數字正確後，執行正式同步**：
   - 再次點擊 **Run workflow**，這一次**取消勾選 `dry_run`**（`false`），`allow_mass_delete` 維持不勾選 → 按 **Run workflow**。
   - 第一次將 1,548 張從 Google Drive 轉為追蹤版本約需 **3–6 分鐘**（之後每個月增量同步只處理新增／修改的照片，通常只要 **幾秒到十幾秒**！）。
   - 完成後會自動清理舊的初始種子檔、重建單一 commit 的 `gh-pages`，並自動觸發 GitHub Pages 重新部署。
   - 等待約 **1–2 分鐘**，打開 [`https://nyps1.github.io/testtest/`](https://nyps1.github.io/testtest/)（建議按 `Ctrl+Shift+R` 或 `Cmd+Shift+R` 強制重整）即可確認完全更新成功！

---

## 六、步驟五：日常與每月自動維運方式

完成一次設定後，平常維護就像整理雲端相簿一樣簡單：

- **每月自動排程**：
  - 工作流已設定 `cron: '0 19 1 * *'`（UTC 每月 1 號 19:00，換算為**台灣時間 UTC+8 每月 2 號凌晨 03:00**）每月自動增量同步一次。
- **隨時手動一鍵同步**：
  - 剛洗好一卷新底片上傳到 `GibsonFilm/46 日本京都/`，不想等到下個月？直接到 Actions → **Sync Google Drive to GitHub Pages** → **Run workflow**，約 1–2 分鐘就上線！
- **增刪改自動處理規則**：
  - **新增照片／新卷**：僅下載並壓縮新增的圖（`1600px / WebP q78`＋20px 預覽圖），既有照片全部直接沿用不重複下載。
  - **改卷名／移動照片到另一卷**：**零重新下載**，秒速只更新 `data/photos.json`。
  - **刪除照片**：自動清理對應的舊圖檔；因為 `gh-pages` 每次都重建單一 orphan commit，**儲存庫體積永遠不會因為曾刪過圖而膨脹**。
- **防誤刪安全守衛（`SAFETY_GUARD`）**：
  - 如果 Google Drive 掃到 **0 張**照片，無論如何都會強制中止，避免意外清空網站。
  - 如果掃到的總張數比現有網站瞬間減少超過 **50%**，也會自動中止保護網站；若是你刻意大規模刪圖，手動觸發時勾選 **`allow_mass_delete`** 即可放行。
- **防 60 天休眠保活機制**：
  - 每次非試跑同步（即使 0 張照片異動）都會更新 `gh-pages` 上的 `data/last-sync.json` 時間戳，讓 repo 保持每月活躍。
  - *補充提醒*：如果 GitHub 未來曾寄送「Scheduled workflow disabled due to inactivity」通知信，只需進到 Actions → **Sync Google Drive to GitHub Pages** 點一下 **Enable workflow** 即可一鍵恢復排程。
- **未來修改網站程式碼**：
  - 只要推送到 `main` 分支修改 `index.html`、`style.css`、`app.js`、`blueprint-3d.js` 或靜態圖檔，**Deploy Frontend to GitHub Pages** 工作流就會自動套用到 `gh-pages`，並完整保留所有 Google Drive 同步的照片與 `photos.json`（兩個工作流共用 `gh-pages-deploy` 佇列鎖，不會互撞）。
- **容量與擴充空間**：
  - GitHub Pages 建議容量上限為 **1 GB**；目前 41 卷（1,548 張）壓縮後圖庫實測為 **`325.41 MB`**（含前端與索引總容量 **`327.75 MB`**），還有約 **696 MB** 餘裕，預估可再新增 **85+ 卷（3,200+ 張）**。當總容量超過 **850 MB** 時，同步 Log 會自動顯示提醒警告。

---

## 七、常見問題排解（Troubleshooting FAQ）

### Q1：同步失敗出現 `403 Forbidden` 或 `404 File not found`？
- 請確認 Google Drive 的 **`GibsonFilm/` 主資料夾**已經共用給步驟一建立的服務帳號 Email（權限為「檢視者 Viewer」）。
- 請確認你啟用 **Google Drive API** 的 Google Cloud 專案，和建立服務帳號的是**同一個專案**。
- 請確認 `GDRIVE_ROOT_FOLDER_ID` 沒有多複製到空白或錯誤的資料夾 ID。

### Q2：同步中止並出現 `SAFETY_GUARD` 錯誤？
- 這表示保護機制成功擋下了一次異常變動：
  - 若顯示「returned 0 gallery photos」：請檢查 `GDRIVE_ROOT_FOLDER_ID` 是否填錯、資料夾是否尚未上傳照片、或服務帳號權限是否尚未共用成功。
  - 若顯示「dropped sharply (>50% reduction)」：請確認 41 卷是否都已完整上傳至 `GibsonFilm/`（還沒傳完不要先正式同步！）；如果真的是你刻意大量刪除舊照，手動執行 **Run workflow** 時勾選 **`allow_mass_delete`** 即可通過。

### Q3：出現 `Failed to parse GDRIVE_SERVICE_ACCOUNT_JSON` 或缺少 `client_email` / `private_key`？
- 請確認你下載並貼上的是 **Service Account Key（服務帳戶金鑰 JSON）**，而不是 OAuth Client ID JSON。
- 確認檔案內容有完整包含 `client_email` 與 `private_key`，且複製時沒有漏掉頭尾的大括號 `{` `}`。

### Q4：GitHub Actions 顯示綠色成功，但打開網站還沒看到新照片？
- `gh-pages` 推送完成後，GitHub Pages 內建的 `pages build and deployment` 通常需要 **1–2 分鐘**才會發布完成（可在 Actions 分頁查看進度）。
- 此外 GitHub Pages CDN 有約 **10 分鐘**快取（`max-age=600`），請稍候片刻並按 **`Ctrl+Shift+R`**（Mac 為 **`Cmd+Shift+R`**）強制重新整理，或用無痕視窗測試。

### Q5：放了 `_hero/` 資料夾，但首頁進場 3 張輪播圖沒有更新？
- `_hero/` 資料夾內必須放滿 **至少 3 張**可讀取的圖片才會生效（依檔名自然排序取前 3 張）。
- 若裡面只有 1–2 張，同步引擎會安全略過並保留現有的進場輪播圖，避免進場動畫缺圖。

### Q6：排程超過 60 天沒有動作被 GitHub 暫停了怎麼辦？
- 打開 [`https://github.com/nyps1/testtest/actions`](https://github.com/nyps1/testtest/actions) → 點選 **Sync Google Drive to GitHub Pages** → 點一下上方黃色橫幅的 **Enable workflow** 即可立即恢復每月自動排程。
