# 移植手順（Muse スペース基盤からの切り離し）

スペース版は Muse 専用の SDK（`@hatch/space-sdk`）の上に乗っている。
移植とは、この SDK に触れている部分を、移植先の素の仕組みに置き換える作業である。
触れているのは次の4ファイルだけ。画面（`client/src/App.tsx`）と合成処理の中身は無変更で使える。

## 置き換え箇所の一覧

### 1. `client/src/api.ts`（画面からサーバーを呼ぶ経路）

- 現在： `createActionClient`（SDK 製）が `{action, args}` を `./actions` へ POST する型付き RPC。
- 置き換え： 同じ形の小さな fetch ラッパーを自前で書くか、操作ごとに
  `POST /api/<操作名>` のような口を用意して `App.tsx` の呼び出し先を付け替える。
  操作の一覧と引数・戻り値の形は `server/src/actions.ts` の定義が正本。

### 2. `server/src/actions.ts`（操作の定義と履歴）

- 現在： `defineAction` / `z` / `ActionsModule`（SDK 製）で操作を定義し、
  `ctx.executePrivileged`、`ctx.db`、`ctx.blobs`、`ctx.spaceDir` を使っている。
- 置き換え：
  - 操作の定義 → Express / Fastify / Hono などのルートに書き換える。引数の検証は zod をそのまま使える。
  - `ctx.executePrivileged(privileged.xxx, args)` → `privileged.ts` の関数を直接呼ぶ。
  - `ctx.db` → Drizzle + SQLite を自分で開く（`schema.ts` と `drizzle/` のマイグレーションは流用可）。
  - `ctx.blobs.put/getUrl` → ファイル置き場（ローカルフォルダかオブジェクトストレージ）に置き換える。
  - `ctx.spaceDir` → このパッケージのルートパスに置き換える。
    なお `privileged.ts` はエンジンを `<spaceDir>/server/assets/aquestalkpi` で探す作りなので、
    移植先では `assets/aquestalkpi` を指すようパスを直すこと（qemu も同様に `assets/qemu/`）。

### 3. `server/src/privileged.ts`（合成パイプライン本体）

- 現在： `definePrivilegedContracts` / `definePrivilegedHandlers`（SDK 製）の枠組みの中で、
  子プロセス実行とファイル操作を行っている。**枠組みを外せば、中身は素の Node コード**
  （`node:child_process` と `node:fs` だけ）で、そのまま動く。
- 置き換え： 契約定義とハンドラ登録の部分を取り除き、`engineStatus` と
  `synthesizeSpeech` を普通の関数として export する。合成の手順そのものは変えないこと
  （処理順・結合無音・ナイキスト丸めは構築ガイドの仕様どおり）。

### 4. `package.json` / `space.json` / `bunfig.toml`

- `@hatch/space-sdk` は Muse 内部の部品で、移植先では入手できない。依存から外す。
- `react`、`react-dom`、`@tanstack/react-query`、`drizzle-orm` は公開パッケージなのでそのまま使える。
- `space.json` と `bunfig.toml` は元の構成の参照用。移植先のビルド設定（Vite など）に置き換える。

## 手順

1. `scripts/fetch-engine.sh` を実行し、エンジン本体を `assets/aquestalkpi/` に用意する。
2. まず合成処理だけを切り離して確かめる： `privileged.ts` の合成関数を直接呼び、
   基準フレーズで下の検証基準値を満たすことを確認する。
3. サーバー側の口（ルート）を用意し、`actions.ts` の操作を移す。
4. 画面の呼び出し先（`api.ts`）を新しい口に付け替え、ビルドして表示を確認する。
5. 履歴の保存・再再生・削除を通しで確認する。

## 検証基準値

- 基準フレーズ `ゆっくりしていってね`（既定設定）：
  エンジン単体の WAV が 29,444 バイト、md5 `57c9e71d5e3b6c55c2e0641c78e48bb4`
- 同じ文に棒読み（`-b`）： 29,444 バイト、md5 `fb6f45a15d419acb4f48326d6647e1bb`
- スペース経由の合成（末尾無音2秒込み）： 長さ約 3.84 秒の MP3
- ピッチ −5 半音＋全フィルター＋棒読み＋先頭無音の組み合わせで合成が成功すること
- ピッチの範囲外（例： 11）は拒否されること

## 注意

- 辞書 `aq_dic` は実行ファイルの隣で探される。`bin64/aq_dic` のリンクが無いと
  終了コード 200 で失敗する。取得スクリプトがリンクまで用意するが、
  実行時にも無ければ作る処理（`ensureDicLink`）が `privileged.ts` に入っているので残すこと。
- qemu の `-L` は同梱の `assets/qemu/sysroot` を指すこと（環境変数 `QEMU_LD_PREFIX` で上書き可）。
- 状態表示の「ready」は、エンジン本体・エミュレータ・ライブラリまで含めて
  実際に生成できる状態を指す。ファイルの有無だけで ready にしないこと。
