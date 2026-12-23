# GibsonFilm — 3D Blueprint Camera Entrance

高細節 3D 藍圖線稿進場動畫（**Canon A-1** 與 **Konica 現場監督 28WB**）與純粹攝影作品集網站。

## 一鍵部署至 Google Cloud Run（`deploy.cloud.run`）

點擊下方按鈕即可自動開啟 Google Cloud Shell，從本 Repo 建置容器並部署至 Google Cloud Run：

[![Run on Google Cloud](https://deploy.cloud.run/button.svg)](https://deploy.cloud.run/?git_repo=https://github.com/nyps1/testtest)

## 透過 Cloud Run Console 連結 GitHub 自動持續部署（推薦）

1. 前往 [Google Cloud Run Console](https://console.cloud.google.com/run/create)。
2. 選擇 **Continuously deploy from a repository**（從存放區持續部署），點擊 **Set up with Cloud Build**。
3. 連結 GitHub 並選取 `nyps1/testtest`，分支選 `^main$`，Build Type 選 **Dockerfile**（`/Dockerfile`）。
4. Region 建議選 `asia-east1`（台灣彰化機房），Authentication 選 **Allow public access**，點擊 **Create** 即可上線，之後每次 `git push` 都會自動重新部署。

## 透過 gcloud CLI 指令部署

```bash
gcloud run deploy gibsonfilm \
  --source . \
  --region asia-east1 \
  --allow-unauthenticated
```
