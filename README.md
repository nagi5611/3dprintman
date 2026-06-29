# 3D印刷予約システム

松山南高校 自然科学部向けの3Dプリンタ予約サイト（Cloudflare Pages + D1 + R2）。

## 機能

- STL / Gコードファイルアップロード（.stl / .gcode / .gco / .nc、20MB未満: 単一 / 20MB以上: マルチパート）
- 予約フォーム（学年・クラス・番号・名前・目的・概要・印刷規模・希望印刷日）
- 印刷カレンダー（閲覧のみ）
- 管理者画面（共有パスワード認証・担当者記入・STLダウンロード）

## セットアップ

### 1. 依存関係のインストール

```bash
npm install
```

### 2. Cloudflare リソースの作成

```bash
npx wrangler d1 create 3dprinterman-db
npx wrangler r2 bucket create 3dprinterman-stl
```

`wrangler.jsonc` の `database_id` を作成時に表示された ID に更新してください。

### 3. 環境変数

```bash
cp .dev.vars.example .dev.vars
```

`.dev.vars` を編集:

```
ADMIN_PASSWORD=your-admin-password
SESSION_SECRET=your-random-secret-at-least-32-chars
```

本番環境（**Pages 用コマンド**。`wrangler secret put` は Worker 向けなので使わない）:

```bash
npx wrangler pages secret put ADMIN_PASSWORD
npx wrangler pages secret put SESSION_SECRET
```

初回デプロイ前にシークレットを設定する場合は、プロジェクト名を明示:

```bash
npx wrangler pages secret put ADMIN_PASSWORD --project-name=3dprinterman
npx wrangler pages secret put SESSION_SECRET --project-name=3dprinterman
```

### 4. データベースマイグレーション

```bash
npm run db:migrate:local   # ローカル
npm run db:migrate:remote  # 本番
```

### 5. ローカル開発

```bash
npm run pages:dev
```

### 6. デプロイ

```bash
npm run pages:deploy
```

## 予約ルール

- 希望印刷日は当日から2日後以降のみ選択可能
- 1日の印刷容量: スモール=0.5ユニット（最大2件）、ミディアム/ラージ=1ユニット（各1件）
- スモール印刷は2時間上限（超過時は強制終了）
- スモールが入っている日はミディアム・ラージ不可。ミディアム/ラージまたはスモール2件で満杯

## 技術スタック

- フロント: Vite + Vanilla JavaScript
- API: Cloudflare Pages Functions (TypeScript)
- DB: Cloudflare D1
- ストレージ: Cloudflare R2
