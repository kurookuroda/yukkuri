# AquesTalk TTS（React 版）移植パッケージ

Muse のスペース `aquestalk-tts`（TypeScript + React）を、他の環境へ移植するための一式。
**解凍してそのまま起動はできない。** Muse 専用の実行基盤に依存している部分があり、
置き換え作業が要る。置き換え箇所は `PORTING.md` に全部書いてある。

## 中身

```
aquestalk-react-port/
├── README.md / PORTING.md   # この文書と移植手順
├── client/                  # React の画面 (App.tsx が UI 全体、api.ts がサーバー呼び出し)
├── server/src/
│   ├── actions.ts           # 画面から呼ばれる操作 (状態・合成・履歴)
│   ├── privileged.ts        # 合成パイプライン本体 (qemu 実行・結合・ffmpeg 後処理)
│   └── schema.ts            # 履歴テーブルの定義 (Drizzle)
├── drizzle/                 # マイグレーション 0001〜0003
├── assets/qemu/             # qemu-aarch64-static と aarch64 ライブラリ5ファイル (同梱済み)
├── scripts/fetch-engine.sh  # AquesTalk Pi 本体を公式サイトから取得する
└── space.json ほか          # 元のスペースの構成ファイル (参照用)
```

## 同梱していないもの

- **AquesTalk Pi 本体**： ライセンス上、再配布が禁止されているため入れていない。
  `scripts/fetch-engine.sh` を実行すると、公式サイトから取得して `assets/aquestalkpi/` に配置する。
  使用は個人・非営利の範囲（詳細は取得後に現れる `assets/aquestalkpi/readme.txt`）。
- `node_modules/`、ビルド成果物、履歴データベース。

## 移植先の環境に要るもの

- x86_64 の Linux（arm64 ならエンジンを直接実行でき、qemu は不要）
- Node.js または Bun
- ffmpeg（`rubberband` フィルターと `libmp3lame` 入り。ピッチ変更と MP3 化に使う）
- qemu と aarch64 ライブラリは `assets/qemu/` に同梱済みなので、追加インストールは要らない

## 動作の仕様

機能仕様・合成パイプライン・検証基準値の詳細は、別文書
`aquestalk-tts-build-guide.md`（構築ガイド）にまとめてある。要点だけ書くと：

- 声 f1/f2、速度 −50〜+50%、ピッチ −10〜+10 半音、音量、棒読み、先頭無音、行分割
- ハイパス／ローパス／バンドストップ（次数 1〜10、周波数は 3999Hz 以下に丸める）
- 出力は 16kHz MP3、生成履歴つき
- 入力文は加工せずエンジンへ渡すので、AquesTalk の発音記号列（`'` アクセント核、`_` 無声化など）もそのまま書ける
