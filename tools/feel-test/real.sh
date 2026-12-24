#!/bin/sh
# 用法：CRT_CWD=<已信任的文件夹> sh real.sh   真中转 + 真电脑端 + 真手机页 + 真 Claude
cd "$(dirname "$0")/../.." || exit 1
D=$(cd "$(mktemp -d /tmp/crfeelr.XXXXXX)" && pwd -P); P=$((20000 + $$ % 20000)); mkdir -p "$D/u"
cp -R relay "$D/relay"; cp -R mobile/. "$D/relay/web/"; (cd "$D/relay" && go build -o ../r .) || exit 1
"$D/r" --listen 127.0.0.1:$P --data "$D/rd" --token testtoken1234567890 > "$D/r.log" 2>&1 & R=$!
echo '{"servers":[{"id":"t1","name":"本机测试","mode":"local","host":"","user":"","workdir":"~/workspace"}],"currentServer":"t1","groups":[],"settings":{"mode":"local","workdir":"~/workspace","autoUpdate":false,"quick":{"mode":"off"}},"ui":{"tourDone":true},"sessions":[]}' > "$D/u/data.json"
CRT_RELAY=http://127.0.0.1:$P CRT_DIR=$D CR_USERDATA=$D/u CR_SELFTEST=$PWD/tools/feel-test/real.js perl -e 'alarm 100;exec @ARGV' node_modules/electron/dist/Electron.app/Contents/MacOS/Electron . > "$D/log" 2>&1
kill $R; sed -n '/^结果/,$p' "$D/log"; echo "$D"
