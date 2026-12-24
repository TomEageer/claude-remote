#!/bin/sh
# 用法：CRT_CWD=<已信任、里面有两个以上会话的文件夹> CRT_IDS=<会话编号,…> sh run.sh [term|ident]；不带参数两部分同时跑
cd "$(dirname "$0")/../.." || exit 1
if [ -z "$1" ]; then sh "$0" term & sh "$0" ident; wait; exit; fi
D=$(mktemp -d /tmp/crterm.XXXXXX); D=$(cd "$D" && pwd -P); mkdir -p "$D/data"
R=http://127.0.0.1:22890
if [ "$1" = ident ]; then (cd relay && go build -o "$D/relay" .) && { "$D/relay" -listen 127.0.0.1:22890 -data "$D/rd" -token testtoken123456 > "$D/relay.log" 2>&1 & RP=$!; }; sleep 1; fi
python3 - "$D" "$1" "$R" <<'PY'
import json,sys
D,P,R=sys.argv[1:]
d={'servers':[{'id':'t1','name':'本机测试','mode':'local','host':'','user':'','workdir':'~/workspace'}],'currentServer':'t1','groups':[],'settings':{'mode':'local','workdir':'~/workspace'},'ui':{'tourDone':True},'sessions':[]}
if P=='ident': d['remote']={'on':True,'relay':R,'token':'testtoken123456','name':'测试','machine':'someothermachine','hostId':'copied-host-id-0001','keepAwake':False,'devices':[{'id':'oldphone0001','v':2,'name':'旧手机','pk':'x'}]}
json.dump(d,open(D+'/data/data.json','w'),ensure_ascii=False)
PY
CRT_PART=$1 CRT_DIR="$D" CRT_RELAY=$R CR_USERDATA="$D/data" CR_SELFTEST="$PWD/tools/term-test/driver.js" node_modules/.bin/electron . > "$D/log" 2>&1 & EP=$!
(sleep 105; kill $EP 2>/dev/null) & WP=$!
wait $EP; kill $WP 2>/dev/null
[ -n "$RP" ] && kill $RP
cat "$D/out.json" || tail -20 "$D/log"; echo "$D"
