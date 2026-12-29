#!/usr/bin/env bash
# AquesTalk Pi 本体を公式サイトから取得して assets/ の下へ配置する。
# 本体はライセンス上、再配布できないため、このパッケージには同梱していない。
# 個人・非営利の使用範囲で使うこと (詳細はパッケージ内の readme.txt)。
set -euo pipefail
cd "$(dirname "$0")/.."

URL="https://www.a-quest.com/archive/package/aquestalkpi-20220207.tgz"
mkdir -p assets
curl -fsSL "$URL" -o assets/aquestalkpi.tgz
tar --no-same-owner -xzf assets/aquestalkpi.tgz -C assets
rm -f assets/aquestalkpi.tgz
chmod 755 assets/aquestalkpi/bin64/AquesTalkPi
# 辞書は実行ファイルの隣で探されるため、リンクを用意する
ln -sfn ../aq_dic assets/aquestalkpi/bin64/aq_dic
echo "engine ready: assets/aquestalkpi/bin64/AquesTalkPi"
