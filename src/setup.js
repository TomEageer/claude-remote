// 首次配置向导：用密码（或已有密钥）登录一次 → 装好本机密钥 → 准备账号/目录/Claude Code → 登录 Claude
const { Client, utils } = require('ssh2');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { friendlyError } = require('./ssh');
const { connectViaProxy } = require('./proxy');
const { physicalIPv4 } = require('./netpick');
const hostexec = require('./hostexec');
const hosts = new WeakMap(); // conn → 主机类型（Linux / macOS / Windows）

const APP_KEY = process.env.CR_KEY || path.join(os.homedir(), '.ssh', 'claude_remote_ed25519');
const PATH_PREFIX = 'export PATH="$HOME/.local/bin:$PATH"';

async function connect({ host, port, username, password, privateKey, proxy, bindDirect, vpn }) {
  // 开了公司 VPN 就经 VPN 连（先拨号）
  const px = vpn && vpn.on ? await require('./vpn').ensure(vpn) : proxy;
  const sock = px ? await connectViaProxy(px, host, port) : undefined;
  const direct = !sock && bindDirect ? physicalIPv4() : null;
  return new Promise((resolve, reject) => {
    const conn = new Client();
    conn.on('ready', async () => {
      hosts.set(conn, await hostexec.detectHost(conn).catch(() => ({ os: 'unknown', shell: 'posix', bash: null })));
      resolve(conn);
    });
    conn.on('error', (err) => {
      const msg = String(err && err.message);
      if (password && /authentication methods failed/i.test(msg)) return reject(new Error('用户名或密码不对，或者这台服务器关闭了密码登录（可改用密钥文件）'));
      reject(new Error(friendlyError(err)));
    });
    // 很多服务器的密码登录走 keyboard-interactive
    conn.on('keyboard-interactive', (_n, _i, _l, prompts, finish) => finish(prompts.map(() => password || '')));
    conn.connect({
      host,
      port: Number(port) || 22,
      username,
      password: password || undefined,
      privateKey: privateKey || undefined,
      tryKeyboard: !!password,
      sock,
      localAddress: direct ? direct.address : undefined,
      readyTimeout: 20000,
      // 登录时要等你在浏览器里操作一两分钟，连接一直空闲；不发心跳的话中间的网络 / 代理可能悄悄把它断掉
      keepaliveInterval: 15000,
      keepaliveCountMax: 4,
    });
    if (sock) sock.resume();
  });
}

// sh 命令，Windows 上自动交给 Git Bash
function exec(conn, cmd, stdin) {
  const w = hostexec.wrap(hosts.get(conn), cmd, stdin);
  return execPlain(conn, w.command, w.input);
}

function execPlain(conn, cmd, stdin) {
  return new Promise((resolve, reject) => {
    conn.exec(cmd, (err, stream) => {
      if (err) return reject(err);
      let out = '';
      let errOut = '';
      stream.on('data', (d) => (out += d));
      stream.stderr.on('data', (d) => (errOut += d));
      stream.on('close', (code) => resolve({ code, out: out.trim(), err: errOut.trim() }));
      stream.end(stdin || '');
    });
  });
}

// 本机密钥：已有就复用，没有就生成一把专用的
function ensureLocalKey() {
  if (fs.existsSync(APP_KEY)) {
    let pub = '';
    try { pub = fs.readFileSync(APP_KEY + '.pub', 'utf8').trim(); } catch (_) {}
    if (!pub) {
      const parsed = utils.parseKey(fs.readFileSync(APP_KEY));
      if (parsed instanceof Error) throw new Error('本机密钥文件损坏：' + APP_KEY);
      pub = `${parsed.type} ${parsed.getPublicSSH().toString('base64')}`;
    }
    return { path: APP_KEY, pub, created: false };
  }
  const comment = `claude-remote@${os.hostname()}`.replace(/[^\w.@-]/g, '_');
  const kp = utils.generateKeyPairSync('ed25519', { comment });
  fs.mkdirSync(path.dirname(APP_KEY), { recursive: true, mode: 0o700 });
  fs.writeFileSync(APP_KEY, kp.private, { mode: 0o600 });
  fs.writeFileSync(APP_KEY + '.pub', kp.public.trim() + '\n', { mode: 0o644 });
  return { path: APP_KEY, pub: kp.public.trim(), created: true };
}

// Windows OpenSSH：管理员组的账号读 C:\ProgramData\ssh\administrators_authorized_keys（还要求只有管理员和 SYSTEM 能访问），
// 普通账号读 %USERPROFILE%\.ssh\authorized_keys
const AUTHORIZE_WINDOWS = [
  '$k = [Console]::In.ReadToEnd().Trim()',
  "$admin = (whoami /groups) -match 'S-1-5-32-544'",
  "if ($admin) { $f = Join-Path $env:ProgramData 'ssh\\administrators_authorized_keys' } else { $d = Join-Path $env:USERPROFILE '.ssh'; New-Item -ItemType Directory -Force -Path $d | Out-Null; $f = Join-Path $d 'authorized_keys' }",
  "$has = (Test-Path $f) -and ((Get-Content -Raw -Path $f) -like ('*' + $k + '*'))",
  'if (-not $has) { Add-Content -Path $f -Value $k -Encoding ascii }',
  "if ($admin) { icacls $f /inheritance:r /grant '*S-1-5-32-544:F' /grant '*S-1-5-18:F' | Out-Null; 'ok admin' } else { 'ok' }",
].join('\n');

const AUTHORIZE_SELF = 'K=$(cat); mkdir -p ~/.ssh && chmod 700 ~/.ssh && touch ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys && (grep -qF "$K" ~/.ssh/authorized_keys || echo "$K" >> ~/.ssh/authorized_keys)';

function authorizeForUser(user) {
  // 以 root 身份给指定用户建账号并授权公钥（公钥从 stdin 读，避免拼接引号）
  return [
    'set -e',
    'K=$(cat)',
    `U=${user}`,
    'id -u "$U" >/dev/null 2>&1 || useradd -m -s /bin/bash "$U"',
    'H=$(getent passwd "$U" | cut -d: -f6)',
    'install -d -m 700 -o "$U" -g "$(id -gn "$U")" "$H/.ssh"',
    'touch "$H/.ssh/authorized_keys"',
    'grep -qF "$K" "$H/.ssh/authorized_keys" || echo "$K" >> "$H/.ssh/authorized_keys"',
    'chown "$U":"$(id -gn "$U")" "$H/.ssh/authorized_keys"',
    'chmod 600 "$H/.ssh/authorized_keys"',
  ].join('\n');
}

// 找出这台机器上所有能用的 Claude Code：默认安装位置、Homebrew、npm 全局，以及登录 shell 里的 PATH
// （SSH 执行命令时不会加载 ~/.zprofile 等，Homebrew 的 /opt/homebrew/bin 默认不在 PATH 里）
const FIND_CLAUDE = [
  'echo "HOME\t$HOME"',
  'for c in "$HOME/.local/bin/claude" /opt/homebrew/bin/claude /usr/local/bin/claude "$HOME/.npm-global/bin/claude" "$HOME/.claude/local/claude" "$(command -v claude 2>/dev/null)" "$("${SHELL:-/bin/sh}" -lc "command -v claude" </dev/null 2>/dev/null | tail -n 1)"; do',
  '  [ -n "$c" ] && [ -x "$c" ] && printf "%s\t%s\n" "$c" "$("$c" --version 2>/dev/null | head -n 1)"',
  'done',
].join('\n');

async function findClaude(conn) {
  return parseFound((await exec(conn, FIND_CLAUDE)).out);
}

function parseFound(out) {
  const r = { out };
  let home = '';
  const seen = new Set();
  const list = [];
  for (const line of r.out.split('\n')) {
    const [p, v] = line.split('\t');
    if (p === 'HOME') { home = v; continue; }
    if (!p || !v || seen.has(p)) continue;
    seen.add(p);
    const m = /(\d+)\.(\d+)\.(\d+)/.exec(v);
    if (m) list.push({ path: p, version: v.trim(), n: [+m[1], +m[2], +m[3]] });
  }
  if (!list.length) return null;
  list.sort((a, b) => b.n[0] - a.n[0] || b.n[1] - a.n[1] || b.n[2] - a.n[2]);
  return { ...list[0], home };
}

// 让之后的命令都先找到这个目录里的 claude：写进 ~/.claude-env（所有命令都会加载它）
// dir 为空：去掉之前写过的这一行（改用默认位置的 claude）
async function usePath(conn, dir) {
  await exec(conn, usePathCmd(dir));
}
function usePathCmd(dir) {
  if (dir && !/^[\w\/.@+-]+$/.test(dir)) throw new Error('Claude Code 所在目录含有特殊字符：' + dir);
  const add = dir ? `; echo 'export PATH="${dir}:$PATH" # claude-remote' >> ~/.claude-env.new` : '';
  return `umask 077; touch ~/.claude-env; grep -v '# claude-remote$' ~/.claude-env > ~/.claude-env.new${add}; mv ~/.claude-env.new ~/.claude-env`;
}

// claude -p --output-format json 的结果：一般是一行 JSON；settings.json 里开了 verbose 时是一个数组（含 init、消息等），取里面的 result
function parseClaudeJson(out) {
  const lines = String(out || '').split('\n').map((l) => l.trim()).filter((l) => l.startsWith('{') || l.startsWith('['));
  for (let i = lines.length - 1; i >= 0; i--) {
    let j;
    try { j = JSON.parse(lines[i]); } catch (_) { continue; }
    if (Array.isArray(j)) j = j.filter((x) => x && x.type === 'result').pop();
    if (j && (j.type === 'result' || 'result' in j || 'is_error' in j)) return j;
  }
  throw new Error('没有读到 Claude 的结果');
}

async function testClaude(conn) {
  // macOS 没有 timeout 命令，有才用
  const r = await exec(conn, `${PATH_PREFIX}; [ -f ~/.claude-env ] && . ~/.claude-env; cd ~ && if command -v timeout >/dev/null 2>&1; then timeout 150 claude -p --no-session-persistence --output-format json; else claude -p --no-session-persistence --output-format json; fi`, '只回复 OK');
  try {
    return !parseClaudeJson(r.out).is_error;
  } catch (_) {
    return false;
  }
}

/**
 * input: { host, port, user, password?, keyFile?, createUser, newUser, workdir }
 * log(step, state, detail): state = 'run' | 'ok' | 'warn' | 'fail'
 */
async function runSetup(input, log) {
  const step = async (name, fn) => {
    log(name, 'run');
    try {
      const r = await fn();
      log(name, 'ok', typeof r === 'string' ? r : '');
      return r;
    } catch (e) {
      log(name, 'fail', e.message);
      throw e;
    }
  };

  if (!/^[a-z_][a-z0-9_-]{0,31}$/.test(input.newUser || 'claude')) throw new Error('专用账号名只能用小写字母、数字、下划线');
  const first = { host: input.host, port: input.port, username: input.user, proxy: input.proxy, bindDirect: input.bindDirect, vpn: input.vpn };
  if (input.keyFile) first.privateKey = fs.readFileSync(input.keyFile);
  else first.password = input.password;

  // 连不上时（常见于开着全局代理 / TUN），自动改为从物理网卡直连再试一次
  const conn = await step('登录服务器', async () => {
    try {
      return await connect(first);
    } catch (e) {
      if (first.proxy || first.vpn || first.bindDirect || !physicalIPv4() || !/握手前|超时|lost before handshake|timed out/i.test(e.message)) throw e;
      const c = await connect({ ...first, bindDirect: true }).catch(() => { throw e; });
      input.bindDirect = true;
      log('已自动绕过本机代理，从网卡直连', 'ok');
      return c;
    }
  });
  let target = input.user;
  let isRoot = false;
  let isMac = false;
  let isWin = false;
  try {
    await step('检查服务器环境', async () => {
      const h = hosts.get(conn) || {};
      if (h.os === 'windows') {
        isWin = true;
        if (!h.bash) throw new Error('这台 Windows 电脑没有装 Git for Windows（Claude Code 在 Windows 上也需要它），请先安装：https://git-scm.com/download/win');
        return 'Windows · Git Bash';
      }
      // Linux 用 free，macOS 用 sysctl 看内存
      const r = await exec(conn, 'uname -s; id -u; command -v curl >/dev/null && echo curl-ok; if [ "$(uname -s)" = Darwin ]; then echo $(( $(sysctl -n hw.memsize) / 1048576 )); else free -m | awk \'/Mem:/{print $2}\'; fi');
      const [osName, uid, curl, mem] = r.out.split('\n');
      if (osName !== 'Linux' && osName !== 'Darwin') throw new Error(`目前只支持 Linux 和 macOS（检测到 ${osName}）`);
      isMac = osName === 'Darwin';
      isRoot = uid === '0';
      if (curl !== 'curl-ok') throw new Error('服务器上没有 curl，请先安装 curl');
      return `${isMac ? 'macOS' : 'Linux'} · ${mem || '?'}MB 内存${isRoot ? ' · root 账号' : ''}`;
    });
    const key = ensureLocalKey();
    // macOS 上不自动建账号（建用户要走系统设置），直接用登录的账号
    if (isRoot && input.createUser && !isMac) {
      target = input.newUser || 'claude';
      await step(`创建专用账号 ${target} 并授权本机密钥`, async () => {
        const r = await exec(conn, authorizeForUser(target), key.pub);
        if (r.code !== 0) throw new Error(r.err || '创建账号失败');
      });
    } else if (isWin) {
      await step('授权本机密钥', async () => {
        const r = await execPlain(conn, hostexec.psCommand(AUTHORIZE_WINDOWS), key.pub);
        if (!/ok/.test(r.out)) throw new Error((r.err || r.out || '写入 authorized_keys 失败').trim().slice(-300));
        return /admin/.test(r.out) ? '管理员账号：已写入 administrators_authorized_keys' : '';
      });
    } else {
      await step('授权本机密钥', async () => {
        const r = await exec(conn, AUTHORIZE_SELF, key.pub);
        if (r.code !== 0) throw new Error(r.err || '写入 authorized_keys 失败');
      });
    }
  } finally {
    conn.end();
  }

  const key = ensureLocalKey();
  const conn2 = await step('用本机密钥重新登录', () => connect({ host: input.host, port: input.port, username: target, privateKey: fs.readFileSync(key.path), proxy: input.proxy, bindDirect: input.bindDirect, vpn: input.vpn }));
  try {
    const wd = input.workdir || '~/workspace';
    await step('准备工作文件夹', async () => {
      const r = await exec(conn2, `mkdir -p ${wd.replace(/^~/, '"$HOME"')} && cd ${wd.replace(/^~/, '"$HOME"')} && pwd`);
      if (r.code !== 0) throw new Error(r.err);
      return r.out;
    });
    await step('检查 Claude Code', async () => {
      // 这台机器上已经装了 Claude Code（自己装的、Homebrew、npm 全局等）就直接用，不重复安装；有多个时用版本最新的
      let r;
      if ((hosts.get(conn2) || {}).os !== 'windows') {
        const found = await findClaude(conn2);
        if (found) {
          const dir = path.posix.dirname(found.path);
          await usePath(conn2, dir === `${found.home}/.local/bin` ? null : dir);
          return `${found.version}（使用已安装的 ${found.path}）`;
        }
      } else {
        r = await exec(conn2, '~/.local/bin/claude --version 2>/dev/null');
        if (r.code === 0 && r.out) return r.out;
      }
      log('安装 Claude Code（约 1~2 分钟）', 'run');
      if ((hosts.get(conn2) || {}).os === 'windows') await execPlain(conn2, hostexec.psCommand('irm https://claude.ai/install.ps1 | iex'));
      else await exec(conn2, 'curl -fsSL https://claude.ai/install.sh | bash');
      r = await exec(conn2, `${PATH_PREFIX}; claude --version 2>/dev/null`);
      if (r.code !== 0 || !r.out) {
        log('安装 Claude Code（约 1~2 分钟）', 'fail');
        throw new Error('Claude Code 安装失败，请检查服务器能否访问 claude.ai');
      }
      log('安装 Claude Code（约 1~2 分钟）', 'ok', r.out);
      return r.out;
    });
    if (target === 'root' || (isRoot && (!input.createUser || isMac))) {
      // root 下跳过权限确认需要声明沙箱环境
      await exec(conn2, 'touch ~/.claude-env && chmod 600 ~/.claude-env && (grep -q IS_SANDBOX ~/.claude-env || echo "export IS_SANDBOX=1" >> ~/.claude-env)');
    }
    const authed = await step('检查 Claude 登录状态', async () => ((await testClaude(conn2)) ? '已登录' : '还没登录'));
    return {
      settings: { host: input.host, port: Number(input.port) || 22, user: target, keyPath: key.path, workdir: wd, proxy: input.proxy || '', bindDirect: !!input.bindDirect, vpn: input.vpn || null },
      needsAuth: authed !== '已登录',
      isMac,
    };
  } finally {
    conn2.end();
  }
}

// ---------- Claude 登录（setup-token） ----------
let auth = null; // { conn, stream, buf }

const stripAnsi = (s) => s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\x1b\][^\x07]*\x07/g, '').replace(/\x1b[()][A-Z0-9]/g, '');

// 终端可能把长串折行，取从开头到空行之间的内容并去掉空白
function grabWrapped(text, startRe) {
  const m = text.match(startRe);
  if (!m) return null;
  const rest = text.slice(m.index);
  const end = rest.search(/\n\s*\n|Paste code|Store this|Use this token/);
  return (end > 0 ? rest.slice(0, end) : rest).replace(/\s+/g, '');
}

// 登录链接：新版 Claude Code 把它做成可以点的链接，直接取链接本身；老版本从屏幕文字里拼（终端会折行，等后面的提示出来才算完整）
function findAuthUrl(buf) {
  const m = /\x1b\]8;[^;]*;(https:\/\/claude\.(?:com|ai)\/[^\x07\x1b]*oauth[^\x07\x1b]*)(?:\x07|\x1b\\)/.exec(buf);
  if (m) return m[1];
  const text = stripAnsi(buf);
  const at = text.search(/https:\/\/claude\.(?:com|ai)\/\S*oauth/);
  if (at < 0 || !/\n\s*\n|Paste/.test(text.slice(at))) return null;
  return grabWrapped(text, /https:\/\/claude\.(?:com|ai)\/\S*oauth\S*/);
}

const linkSettings = (s) => ({ host: s.host, port: s.port, username: s.user, privateKey: fs.readFileSync(s.keyPath), proxy: s.proxy, bindDirect: s.bindDirect, vpn: s.vpn });

// kind：token = 生成长期令牌（claude setup-token）；login = 账号登录（claude auth login，和在终端里 /login 一样）
async function startAuth(settings, kind = 'token') {
  cancelAuth();
  const sub = kind === 'login' ? 'auth login' : 'setup-token';
  // BROWSER=true：不让那台机器自己打开浏览器，链接统一在你面前这台电脑上打开
  const cmd = `${PATH_PREFIX}; [ -f ~/.claude-env ] && . ~/.claude-env; unset CLAUDE_CODE_OAUTH_TOKEN ANTHROPIC_API_KEY; export BROWSER=true; claude ${sub}`;
  let conn = null;
  let stream;
  if (settings.mode === 'local') {
    if (process.platform === 'win32') throw new Error(`这台 Windows 电脑请在终端里运行 claude ${sub}`);
    stream = await new (require('./localhost').LocalHost)().ptyExec(cmd, 60, 400);
  } else {
    conn = await connect(linkSettings(settings));
    const win = (hosts.get(conn) || {}).os === 'windows';
    stream = await new Promise((resolve, reject) => {
      conn.exec(win ? hostexec.psCommand(`& (Join-Path $env:USERPROFILE '.local\\bin\\claude.exe') ${sub}`) : cmd, { pty: { cols: 400, rows: 60, term: 'xterm-256color' } }, (err, st) => {
        if (err) { conn.end(); return reject(err); }
        resolve(st);
      });
    });
  }
  return new Promise((resolve, reject) => {
    const a = { conn, stream, kind, buf: '', closed: false };
    auth = a;
    if (conn) { conn.on('error', () => { a.closed = true; }); conn.on('close', () => { a.closed = true; }); }
    let done = false;
    const end = (fn, v) => { if (done) return; done = true; clearTimeout(timer); fn(v); };
    const timer = setTimeout(() => { if (auth === a) cancelAuth(); end(reject, new Error('获取登录链接超时')); }, 60000);
    stream.on('data', (d) => {
      a.buf += d.toString('utf8');
      const url = !done && findAuthUrl(a.buf);
      if (url) end(resolve, url);
    });
    stream.on('close', (code) => { a.closed = true; a.code = code; end(reject, new Error('登录程序意外退出：' + stripAnsi(a.buf).slice(-300))); });
  });
}

// ---------- 保存凭证：先拿新的试着调用一次，确定不能用就不动原来的 ----------
const envFile = (name, add) => `umask 077; touch ~/.claude-env; grep -v -e "^export ${name}=" -e "^# cr-cred ${name} " ~/.claude-env > ~/.claude-env.new${add || ''}; mv ~/.claude-env.new ~/.claude-env`;
const dropCredCmd = (name) => envFile(name);
const REJECTED = /\b401\b|authenticat|invalid.{0,20}(api key|token|bearer)|(token|api key).{0,20}(invalid|expired|revoked)|please run \/login|not logged in/i;

async function withHost(settings, fn) {
  if (settings.mode === 'local') {
    const lh = new (require('./localhost').LocalHost)();
    return fn((cmd, stdin) => lh.exec(cmd, stdin));
  }
  const conn = await connect(linkSettings(settings));
  try { return await fn((cmd, stdin) => exec(conn, cmd, stdin)); } finally { conn.end(); }
}

// how：gen = 刚生成的（一年后到期），paste = 粘贴的（不知道哪天生成）。返回 { warn }：已保存，但试的时候没得到回复（额度用完、网络不通等）
async function saveCred(settings, name, value, how) {
  return withHost(settings, async (run) => {
    const t = await run(`V=$(cat); ${PATH_PREFIX}; [ -f ~/.claude-env ] && . ~/.claude-env; unset ANTHROPIC_API_KEY CLAUDE_CODE_OAUTH_TOKEN; export ${name}="$V"; cd ~; T=; command -v timeout >/dev/null 2>&1 && T="timeout 100"; echo "只回复 OK" | $T claude -p --no-session-persistence --model haiku --output-format json`, value);
    let ok = false;
    let why = '';
    try { const j = parseClaudeJson(t.out); ok = !j.is_error; why = String(j.result || ''); } catch (_) { why = String(t.err || t.out || ''); }
    // 出错信息里万一带着凭证，不显示出来
    why = why.replace(/sk-ant-[\w-]+/g, 'sk-ant-…').trim().slice(0, 200);
    if (!ok && REJECTED.test(why)) throw new Error('这个凭证不能用，没有保存，原来的没动。Claude 的回应：' + why);
    const r = await run(`V=$(cat); ${envFile(name, `; { echo "# cr-cred ${name} $(date +%s) ${how}"; echo "export ${name}=$V"; } >> ~/.claude-env.new`)}`, value);
    if (r.code !== 0) throw new Error(r.err || '保存凭证失败');
    return { warn: ok ? '' : why || '没有得到回复' };
  });
}
async function writeEnv(settings, name, value, how) {
  const r = await saveCred(settings, name, value, how);
  if (r.warn) throw new Error('凭证已保存，但测试调用 Claude 失败，请确认账号有可用的订阅或额度（' + r.warn + '）');
}

async function submitCode(settings, code, soft) {
  const a = auth;
  if (!a) throw new Error('请先点击"打开浏览器登录"');
  // 在浏览器里登录期间连接断了（网络中断、代理断开空闲连接）：授权码写不进去，直接说清楚，不要干等
  if (a.closed) { cancelAuth(); throw new Error('和服务器的登录连接已经断开（可能是在浏览器里停留太久或网络中断），请重新点「打开浏览器登录」再试一次'); }
  const { stream } = a;
  const login = a.kind === 'login';
  a.buf = '';
  // 授权码和回车分开写：有的版本会把一次写进去的一大段当成粘贴，连同里面的回车一起吞掉
  stream.write(code.trim());
  await new Promise((r) => setTimeout(r, 300));
  stream.write('\r');
  let check;
  const token = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(a.closed ? '和服务器的登录连接断开了，请重新点「打开浏览器登录」再试一次' : '等了 60 秒没有拿到登录结果，请重新点「打开浏览器登录」再试一次')), 60000);
    check = () => {
      const text = stripAnsi(a.buf);
      if (login) {
        if (/couldn.t log in|login failed|error|invalid/i.test(text)) { clearTimeout(timer); return reject(new Error('授权码无效或已过期（每个授权码只能用一次、几分钟内有效），请重新获取链接再试')); }
        if (/login successful|logged in/i.test(text) || (a.closed && a.code === 0)) { clearTimeout(timer); return resolve(''); }
      }
      const t = grabWrapped(text, /sk-ant-oat\S*/);
      if (t && /Store this|Use this token|CLAUDE_CODE_OAUTH_TOKEN/.test(text)) {
        clearTimeout(timer);
        return resolve(t);
      }
      if (!login && /error|invalid|failed/i.test(text) && !/sk-ant-/.test(text)) {
        clearTimeout(timer);
        return reject(new Error('授权码无效或已过期（每个授权码只能用一次、几分钟内有效），请重新获取链接再试'));
      }
      if (a.closed) {
        clearTimeout(timer);
        reject(new Error('登录程序在拿到结果前退出了：' + text.trim().slice(-200)));
      }
    };
    stream.on('data', check);
    stream.on('close', check);
  }).finally(async () => {
    stream.removeListener('data', check);
    stream.removeListener('close', check);
    // 成功失败都结束这次登录：失败后要重新获取链接（旧授权码不能再用）。
    // 账号登录报成功之后，等它把登录信息写完自己退出，最多等 5 秒
    if (login && !a.closed) await new Promise((r) => { const t = setTimeout(r, 5000); stream.on('close', () => { clearTimeout(t); r(); }); });
    if (auth === a) cancelAuth();
  });
  if (login) return {};
  if (soft) return saveCred(settings, 'CLAUDE_CODE_OAUTH_TOKEN', token, 'gen');
  await writeEnv(settings, 'CLAUDE_CODE_OAUTH_TOKEN', token, 'gen');
  return {};
}

async function saveApiKey(settings, key) {
  if (!/^sk-ant-[\w-]+$/.test(key.trim())) throw new Error('API Key 格式不对，应以 sk-ant- 开头');
  await writeEnv(settings, 'ANTHROPIC_API_KEY', key.trim(), 'paste');
}

function cancelAuth() {
  if (auth) {
    try { auth.stream.close(); } catch (_) {}
    try { if (auth.conn) auth.conn.end(); } catch (_) {}
    auth = null;
  }
}

module.exports = { parseClaudeJson, runSetup, startAuth, submitCode, saveApiKey, saveCred, dropCredCmd, findAuthUrl, cancelAuth, APP_KEY, connect, FIND_CLAUDE, parseFound, usePathCmd, PATH_PREFIX };
