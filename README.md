# Working Volumes — 3D 雙端書架展示與後臺即時同步系統

本專案已依據 **Memory Book 雙端化＋Vercel Blob 同步改造標準**，將原本單一 2.23MB 靜態 `index.html` 重構為「**前台純淨 3D 書架展示 + 視覺化後臺 CMS + 前端 Canvas 自動壓縮 + Vercel Blob 全平台即時同步**」架構。

## 專案結構

```text
working-volumes/
├── index.html               # 前台展示端（純淨 3D 書架與擬真翻頁、零閃爍 booting 載入、跨裝置即時同步、?volume= 深連結）
├── admin.html               # 後臺編輯端（卷冊管理、8 頁內頁編輯、16:9 背景與書架編輯器、館藏文字、Canvas 壓縮、密碼鎖）
├── vercel.json              # Vercel 路由（cleanUrls: true）與 /api/* 防快取設定
├── package.json             # 僅保留 @vercel/blob 與本機啟動腳本（不設 main 避免 Vercel 誤判）
├── start.bat                # Windows 本機一鍵啟動前後台
├── api/                     # Vercel Serverless Functions
│   ├── _lib.js              # Vercel Blob OIDC (BLOB_STORE_ID) + Token 雙認證讀寫、timingSafeEqual 密碼驗證
│   ├── health.js            # GET  /api/health  環境與儲存模式偵測
│   ├── auth.js              # POST /api/auth    ADMIN_PASSWORD 驗證
│   ├── book.js              # GET  /api/book    讀取最新館藏（支援 ?meta=1 輕量輪詢）
│   │                        # PUT  /api/book    發佈館藏 JSON 至 Vercel Blob
│   ├── upload.js            # POST /api/upload  上傳單張圖片至 Vercel Blob 回傳 CDN URL
│   └── reset.js             # POST /api/reset   還原初始 7 冊預設範本
├── shared/
│   └── book-store.js        # 共用資料層（Vercel Blob / 本機伺服器 / IndexedDB 自動切換 + Canvas WebP 壓縮 + 發佈前 DataURL 逐張上雲）
├── scripts/
│   └── local-server.js      # 零依賴原生 Node.js 本機開發伺服器
├── data/
│   ├── default-book.json    # 初始 7 冊預設範本（由 api/_lib.js 靜態 require 打包）
│   ├── book-data.json       # 本機伺服器持久化資料
│   └── book-data.js         # 純靜態離線開啟備援資料
├── assets/
│   ├── default/             # 抽離並裁切為獨立檔案的 7 張預設封面圖（cover-01.webp ~ cover-07.webp）
│   ├── ui/                  # 抽離的胡桃深木與淺橡木書架紋理（wood-walnut.webp, wood-oak.webp）
│   └── audio/               # 抽離的 6 個音訊檔（music, select, navigate, open, page, close.mp3）
└── uploads/                 # 本機伺服器模式的上傳圖片目錄
```

## 本機開發啟動

```bash
npm start
# 前台展示：http://localhost:3000/
# 後臺編輯：http://localhost:3000/admin
```

Windows 使用者可直接雙擊 `start.bat`。如需在本機測試密碼鎖：

```bash
ADMIN_PASSWORD=your-secret npm start
```

## Vercel 上線設定 Checklist

1. 推送至 GitHub（Public 或 Private 皆可）。
2. Vercel Import 專案 → 確認 **Framework Preset 選 `Other`**（Output Directory 留白）→ Deploy。
3. 專案頁 **Storage → Create Blob（選 Public）→ Connect to Project** 連結本專案（同時相容新版 OIDC `BLOB_STORE_ID` 與傳統 `BLOB_READ_WRITE_TOKEN`）。
4. 專案頁 **Settings → Environment Variables** 新增 `ADMIN_PASSWORD`（後臺編輯密碼）。
5. **Deployments → Redeploy** 一次讓環境變數生效 → 開啟 `/admin` 確認右上／左上狀態亮起「**Vercel 雲端同步**」綠燈即可！
