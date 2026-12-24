#!/bin/sh
# 用法：CRT_CWD=<已信任的文件夹> sh run.sh
cd "$(dirname "$0")/../.." || exit 1
D=$(cd "$(mktemp -d /tmp/craway.XXXXXX)" && pwd -P)
for p in A B; do mkdir -p "$D/$p"; echo '{"servers":[{"id":"t1","name":"本机测试","mode":"local","host":"","user":"","workdir":"~/workspace"}],"currentServer":"t1","groups":[],"settings":{"mode":"local","workdir":"~/workspace","autoUpdate":false,"quick":{"mode":"off"}},"ui":{"tourDone":true},"sessions":[]}' > "$D/$p/data.json"
CRT_DIR=$D CRT_PART=$p CR_USERDATA="$D/$p" CR_SELFTEST="$PWD/tools/away-test/driver.js" perl -e 'alarm 170;exec @ARGV' node_modules/electron/dist/Electron.app/Contents/MacOS/Electron . > "$D/$p.log" 2>&1 & done; wait
for p in A B; do sed -n '/^结果/,$p' "$D/$p.log"; done; echo "$D"
