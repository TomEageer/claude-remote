#!/bin/sh
# 断线取回 + 文件链接的离屏测试；数据全在临时目录。两部分互不相干，不带参数时同时跑
if [ -z "$1" ]; then PORT=22871 sh "$0" links & PORT=22872 sh "$0" lost; wait; exit; fi
HOSTIP=${HOSTIP:-$(ipconfig getifaddr en0 || hostname)} # 不能用 127.0.0.1：会被当成「本机」，不走 SSH
cd "$(dirname "$0")/../.." || exit 1
D=$(mktemp -d /tmp/crlost.XXXXXX); D=$(cd "$D" && pwd -P); PORT=${PORT:-22871}
mkdir -p "$D/data/sessions" "$D/ws/sub"; echo hi > "$D/ws/sub/deep.md"; cp src/renderer/img/theme-slate.png "$D/ws/real.png" 2>/dev/null || cp "$(ls src/renderer/img/*.png | head -1)" "$D/ws/real.png"
ssh-keygen -q -t rsa -b 2048 -m PEM -N '' -f "$D/key"
python3 - "$D" "$PORT" "$HOSTIP" <<'PY'
import json,sys
D,P,H=sys.argv[1:]
import getpass
sid='11111111-1111-4111-8111-111111111111'
ms=[{'role':'user','text':'你好','ts':0},{'role':'assistant','blocks':[{'type':'text','text':'甲'}],'ts':0},{'role':'user','text':'<task-notification>\n<task-id>x</task-id>\n</task-notification>','ts':0},{'role':'user','text':'[Request interrupted by user for tool use]','ts':0},{'role':'assistant','blocks':[{'type':'text','text':'乙'}],'ts':0},{'role':'user','text':'<task-notification>我粘贴的</task-notification>','ts':5}]
srv={'id':'t1','name':'测试','host':H,'port':int(P),'user':getpass.getuser(),'keyPath':D+'/key','workdir':D+'/ws'}
json.dump({'servers':[srv],'currentServer':'t1','groups':[],'settings':{'host':H,'port':int(P),'user':srv['user'],'keyPath':srv['keyPath'],'workdir':srv['workdir'],'permMode':'bypass'},'ui':{'tourDone':True},'sessions':[{'id':sid,'title':'旧','serverId':'t1','createdAt':1,'updatedAt':1,'messages':ms}]},open(D+'/data/data.json','w'),ensure_ascii=False)
json.dump(ms,open(D+'/data/sessions/'+sid+'.json','w'),ensure_ascii=False)
PY
CRT_PART=$1 CRT_HOST=$HOSTIP CRT_DIR="$D" CRT_PORT=$PORT CR_USERDATA="$D/data" CR_SELFTEST="$PWD/tools/lost-test/driver.js" node_modules/.bin/electron . > "$D/log" 2>&1
cat "$D/out.json" || tail -20 "$D/log"; echo "$D"
