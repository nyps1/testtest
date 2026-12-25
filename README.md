# GibsonFilm — 3D Blueprint Camera Entrance & Film Archive

高細節 3D 墨線相機進場動畫（**Canon A-1** 與 **Konica 現場監督 28WB**）與純粹 35mm 底片攝影作品集網站。

- **線上網站**：[`https://nyps1.github.io/testtest/`](https://nyps1.github.io/testtest/)
- **下一步操作指南（Google Drive → GitHub Pages 自動同步設定）**：👉 **[`docs/NEXT_STEPS_DRIVE_GHPAGES.md`](./docs/NEXT_STEPS_DRIVE_GHPAGES.md)**

---

## 雙分支架構（`main` 與 `gh-pages`）

- **`main` 分支（輕量程式碼）**：保存網站前端（`index.html`、`style.css`、`app.js`、`blueprint-3d.js`）、Google Drive 同步引擎（`sync/`）、GitHub Actions 工作流（`.github/workflows/`）與操作文件，不含大量作品圖檔。
- **`gh-pages` 分支（GitHub Pages 發布來源）**：保存最新前端與壓縮至 **`1600px / WebP q78`** 的作品圖庫（`images/gallery/*.webp`）、`data/photos.json`、`data/sync-manifest.json` 與 `data/last-sync.json`。每次同步與部署皆重建為單一 orphan commit，不累積 `.git` 歷史膨脹，且所有資源皆採同網域 `./images/...` 相對路徑載入。

### 自動化工作流

1. **Sync Google Drive to GitHub Pages**（`.github/workflows/sync-drive-to-ghpages.yml`）：每月自動增量同步 Google Drive 照片至 `gh-pages`（`cron: '0 19 1 * *'`），支援 `workflow_dispatch` 手動一鍵同步（含 `dry_run` 預覽與 `allow_mass_delete` 安全守衛），僅需 2 個 GitHub Secrets（`GDRIVE_SERVICE_ACCOUNT_JSON`、`GDRIVE_ROOT_FOLDER_ID`）。
2. **Deploy Frontend to GitHub Pages**（`.github/workflows/deploy-frontend.yml`）：當 `main` 的前端程式碼更新時，自動套用新版前端到 `gh-pages` 並完整保留已同步的照片與 `photos.json`。

---

## （選用）Google Cloud Run 容器部署

若需另行部署至 Google Cloud Run，本儲存庫仍完整保留 `Dockerfile`、`nginx.conf.template` 與 `app.json`（註：`main` 分支刻意省略 `images/gallery/`，若需由 Cloud Run 容器直接供應作品圖庫，建置前請先補齊壓縮後的 `images/gallery/` 與對應 `data/photos.json`）：

### 一鍵部署至 Google Cloud Run（`deploy.cloud.run`）

點擊下方按鈕即可自動開啟 Google Cloud Shell，從本 Repo 建置容器並部署至 Google Cloud Run：

[![Run on Google Cloud](https://deploy.cloud.run/button.svg)](https://deploy.cloud.run/?git_repo=https://github.com/nyps1/testtest)

### 透過 Cloud Run Console 連結 GitHub 自動持續部署

1. 前往 [Google Cloud Run Console](https://console.cloud.google.com/run/create)。
2. 選擇 **Continuously deploy from a repository**（從存放區持續部署），點擊 **Set up with Cloud Build**。
3. 連結 GitHub 並選取 `nyps1/testtest`，分支選 `^main$`，Build Type 選 **Dockerfile**（`/Dockerfile`）。
4. Region 建議選 `asia-east1`（台灣彰化機房），Authentication 選 **Allow public access**，點擊 **Create** 即可上線，之後每次 `git push` 都會自動重新部署。

### 透過 gcloud CLI 指令部署

```bash
gcloud run deploy gibsonfilm \
  --source . \
  --region asia-east1 \
  --allow-unauthenticated
```
