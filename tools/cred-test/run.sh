#!/bin/sh
# 登录凭证窗口的测试：家目录、claude、security 都是假的，不碰这台电脑上真的登录
cd "$(dirname "$0")/../.." || exit 1
D=$(cd "$(mktemp -d /tmp/crcred.XXXXXX)" && pwd -P); H=$D/home
mkdir -p "$H/.local/bin" "$H/.claude" "$H/Library" "$D/u" "$D/bin"
sed 's/SKA-/sk-ant-/g' tools/cred-test/claude > "$H/.local/bin/claude"; printf '#!/bin/sh\nexit 44\n' > "$D/bin/security"; printf '#!/bin/sh\nshift; exec /bin/sh -c "$@"\n' > "$D/bin/zsh"; chmod +x "$H/.local/bin/claude" "$D/bin/"*
echo '{"servers":[{"id":"t1","name":"演示服务器","mode":"local","host":"","user":"","workdir":"~/workspace"}],"currentServer":"t1","groups":[],"settings":{"mode":"local","workdir":"~/workspace","autoUpdate":false,"quick":{"mode":"off"}},"ui":{"tourDone":true},"sessions":[]}' > "$D/u/data.json"
env -u CLAUDE_CODE_OAUTH_TOKEN -u ANTHROPIC_API_KEY -u CLAUDE_CONFIG_DIR HOME="$H" SHELL="$D/bin/zsh" PATH="$D/bin:$PATH" CRT_DIR=$D CR_USERDATA="$D/u" CR_SELFTEST="$PWD/tools/cred-test/driver.js" perl -e 'alarm 100;exec @ARGV' node_modules/electron/dist/Electron.app/Contents/MacOS/Electron . > "$D/log" 2>&1
sed -n '/^结果/,$p' "$D/log"; echo "$D"
