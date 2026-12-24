// 登录凭证：读出一台服务器上 Claude 能用的登录信息（长期令牌、/login 登录、API Key），以及更新、删除、让终端也用同一个令牌。
// 凭证只在你点开这个窗口时读一次，不写进软件自己的数据，也不进日志
const setup = require('./setup');

const NAMES = { token: 'CLAUDE_CODE_OAUTH_TOKEN', api: 'ANTHROPIC_API_KEY' };
const TOKEN_RE = /^sk-ant-oat\d*-[\w-]{8,}$/;
const API_RE = /^sk-ant-(?!oat)[\w-]{8,}$/;
const YEAR = 365 * 86400000;

// 每行「@名字 内容」；整份文件用 base64 传，免得换行和引号出问题
const READ = [
  'b() { base64 | tr -d "\\r\\n"; }',
  'D="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"',
  'echo "@os $(uname -s)"; echo "@user $(id -un)"',
  'echo "@et $(printf %s "$CLAUDE_CODE_OAUTH_TOKEN" | b)"; echo "@ea $(printf %s "$ANTHROPIC_API_KEY" | b)"',
  'if [ -f ~/.claude-env ]; then',
  '  echo "@mtime $(stat -c %Y ~/.claude-env 2>/dev/null || stat -f %m ~/.claude-env 2>/dev/null)"',
  '  echo "@ft $(unset CLAUDE_CODE_OAUTH_TOKEN; . ~/.claude-env >/dev/null 2>&1; printf %s "$CLAUDE_CODE_OAUTH_TOKEN" | b)"',
  '  echo "@fa $(unset ANTHROPIC_API_KEY; . ~/.claude-env >/dev/null 2>&1; printf %s "$ANTHROPIC_API_KEY" | b)"',
  '  sed -n "s/^# cr-cred /@note /p" ~/.claude-env',
  'fi',
  '[ -f "$D/settings.json" ] && echo "@settings $(b < "$D/settings.json")"',
  '[ -f "$D/.credentials.json" ] && echo "@cred $(b < "$D/.credentials.json")"',
  'if [ "$(uname -s)" = Darwin ] && security find-generic-password -s "Claude Code-credentials" >/dev/null 2>&1; then',
  '  K=$(security find-generic-password -s "Claude Code-credentials" -w 2>/dev/null | b); if [ -n "$K" ]; then echo "@kc $K"; else echo "@kclocked 1"; fi',
  'fi',
  'for c in "$HOME/.claude.json" "$D/.claude.json"; do [ -f "$c" ] && grep -o \'"emailAddress"[[:space:]]*:[[:space:]]*"[^"]*"\' "$c" | head -1 | sed "s/^/@mail /"; done',
  'case "${SHELL##*/}" in zsh) R=".zshrc .zshenv .zprofile";; bash) R=".bashrc .bash_profile .bash_login .profile";; *) R="";; esac',
  'if [ -n "$R" ]; then T=0; for f in $R; do [ -f ~/$f ] && grep -v "^[[:space:]]*#" ~/$f | grep -qE "claude-env|CLAUDE_CODE_OAUTH_TOKEN" && T=1; done; echo "@term $T"; fi',
  'exit 0',
].join('\n');

const unb = (s) => Buffer.from(s || '', 'base64').toString('utf8').trim();
const json = (s) => { try { return JSON.parse(unb(s)); } catch (_) { return null; } };

// 读出来的文字 → 界面要的样子（单独写出来方便测试）
function parse(out, now = Date.now()) {
  const v = {};
  const notes = {};
  for (const line of String(out).split(/\r?\n/)) {
    const m = /^@(\w+) ?(.*)$/.exec(line);
    if (!m) continue;
    if (m[1] === 'note') { const n = /^(\w+) (\d+) (gen|paste)$/.exec(m[2]); if (n) notes[n[1]] = { at: Number(n[2]) * 1000, how: n[3] }; } else if (!v[m[1]]) v[m[1]] = m[2];
  }
  if (!v.os) throw new Error('没有读到登录信息，请重新读取一次');
  const mac = v.os === 'Darwin';
  const st = json(v.settings) || {};
  const env = st.env && typeof st.env === 'object' ? st.env : {};
  const pick = (name, file, sys) => {
    // settings.json 里的 env 会盖过外面的环境变量
    if (typeof env[name] === 'string' && env[name]) return { key: env[name], where: '~/.claude/settings.json', own: false };
    if (unb(file)) return { key: unb(file), where: '~/.claude-env', own: true, at: (notes[name] || {}).at || 0, how: (notes[name] || {}).how || '', changed: Number(v.mtime) * 1000 || 0 };
    if (unb(sys)) return { key: unb(sys), where: '系统环境变量', own: false };
    return null;
  };
  const token = pick(NAMES.token, v.ft, v.et);
  if (token && token.how === 'gen') token.exp = token.at + YEAR;
  const api = pick(NAMES.api, v.fa, v.ea);

  // macOS 先看钥匙串，没有再看文件（和 Claude Code 自己的顺序一样）
  let login = null;
  const src = [[v.kc, 'macOS 钥匙串'], [v.cred, '~/.claude/.credentials.json']];
  for (const [raw, where] of src) {
    const o = ((raw && json(raw)) || {}).claudeAiOauth;
    if (login || !o || !o.accessToken) continue;
    const mail = /"([^"]*)"\s*$/.exec(v.mail || '');
    const dead = o.refreshToken ? !!o.refreshTokenExpiresAt && o.refreshTokenExpiresAt < now : !!o.expiresAt && o.expiresAt < now;
    login = { key: o.accessToken, where, exp: o.expiresAt || 0, renew: !!o.refreshToken, end: o.refreshTokenExpiresAt || 0, dead, mail: mail ? mail[1] : '', plan: /20x/i.test(o.rateLimitTier || '') ? 'ultra' : o.subscriptionType || '' };
  }
  if (!login && v.kclocked) login = { locked: true, where: 'macOS 钥匙串' };

  // 换了接口地址或别的登录方式的，下面几种都轮不到
  const other = env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_BASE_URL || env.CLAUDE_CODE_USE_BEDROCK || env.CLAUDE_CODE_USE_VERTEX || st.apiKeyHelper ? '~/.claude/settings.json 里另外设了接口地址或登录方式，会优先用那边的' : '';
  const use = api ? 'api' : token ? 'token' : login && !login.dead && !login.locked ? 'login' : '';
  return { mac, windows: /MINGW|MSYS|CYGWIN/i.test(v.os), user: v.user || '', token, api, login, use, other, term: v.term === undefined ? null : v.term === '1' };
}

async function read(conn) {
  const r = await conn.exec(READ);
  return parse(r.out);
}

async function save(settings, kind, value) {
  const val = String(value || '').replace(/\s+/g, ''); // 从终端里复制的长串常常带着换行
  if (kind === 'token' && !TOKEN_RE.test(val)) throw new Error('长期令牌应该以 sk-ant-oat 开头，请检查有没有复制完整');
  if (kind === 'api' && !API_RE.test(val)) throw new Error(TOKEN_RE.test(val) ? '这是长期令牌，请粘贴到上面「长期令牌」那里' : 'API Key 应该以 sk-ant-api 开头，请检查有没有复制完整');
  if (!NAMES[kind]) throw new Error('不认识的凭证类型');
  return setup.saveCred(settings, NAMES[kind], val, 'paste');
}

async function remove(conn, kind) {
  const name = NAMES[kind];
  if (!name) throw new Error('不认识的凭证类型');
  const r = await conn.exec(setup.dropCredCmd(name));
  if (r.code !== 0) throw new Error(r.err || '删除失败');
}

// 让终端里直接敲 claude 时也用这个令牌：在终端的启动文件末尾加一行，加载 ~/.claude-env
const TERM_ON = [
  "L='[ -f ~/.claude-env ] && . ~/.claude-env # Claude 远程助手：终端里的 claude 也用同一个登录'",
  'add() { grep -v "^[[:space:]]*#" "$1" 2>/dev/null | grep -q "claude-env" || printf "\\n%s\\n" "$L" >> "$1"; }',
  'case "${SHELL##*/}" in',
  '  zsh) add ~/.zshrc;;',
  '  bash) add ~/.bashrc',
  // 登录方式打开的 bash 只读下面三个里的第一个；它没有顺带加载 .bashrc 的话，也加一行
  '    P=; for f in .bash_profile .bash_login .profile; do [ -z "$P" ] && [ -f ~/$f ] && P=$f; done; P=${P:-.bash_profile}',
  '    grep -q bashrc ~/$P 2>/dev/null || add ~/$P;;',
  '  *) echo "这台服务器用的终端是 ${SHELL##*/}，请自己在它的启动文件里加载 ~/.claude-env" >&2; exit 1;;',
  'esac',
  // 终端里没走过首次引导的话，就算有令牌 claude 也会停在「选择登录方式」：标成已经走过。只补这一项，别的设置不动
  'PY=$(command -v python3 || command -v python)',
  'if [ -n "$PY" ]; then "$PY" -c \'',
  'import json,os',
  'p=os.path.realpath(os.path.expanduser("~/.claude.json"))',
  'd=json.load(open(p)) if os.path.exists(p) else {}',
  'if not d.get("hasCompletedOnboarding"):',
  '    d["hasCompletedOnboarding"]=True',
  '    t=p+".cr-new"',
  '    f=os.fdopen(os.open(t,os.O_WRONLY|os.O_CREAT|os.O_TRUNC,0o600),"w")',
  '    json.dump(d,f,indent=2); f.close(); os.replace(t,p)',
  "' || { echo '~/.claude.json 读不出来，没有改它；终端里第一次打开 claude 可能还会问登录方式' >&2; exit 1; }",
  'elif [ ! -f ~/.claude.json ]; then echo "{\\"hasCompletedOnboarding\\":true}" > ~/.claude.json; fi',
].join('\n');
async function termOn(conn) {
  const r = await conn.exec(TERM_ON);
  if (r.code !== 0) throw new Error(r.err || '没有写成功');
}

module.exports = { read, parse, save, remove, termOn, READ, TERM_ON };
