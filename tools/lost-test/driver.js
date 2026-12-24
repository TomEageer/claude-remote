'use strict';
// CR_SELFTEST 入口：自带一个只在本机的 SSH 服务器，回复到一半把连接掐断，看能不能把这一轮取回来；
// 顺带验证「文件不存在就不做成链接」和旧的内部记录清理。跑法见 run.sh（数据目录用临时的）
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const { Server, utils } = require('ssh2');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DIR = process.env.CRT_DIR;
const clients = new Set();
const { STATUS_CODE: S } = utils.sftp;
const srv = new Server({ hostKeys: [fs.readFileSync(path.join(DIR, 'key'))] }, (c, info) => {
  // 这个服务器不验证身份、能执行命令：只许本机连
  if (!Object.values(os.networkInterfaces()).flat().some((x) => info.ip.replace('::ffff:', '') === x.address)) { c.on('error', () => {}); c.end(); return; }
  const kids = new Set();
  const me = { drop() { c._sock.destroy(); } };
  clients.add(me);
  c.on('error', (e) => { me.err = String(e); });
  c.on('close', () => { clients.delete(me); kids.forEach((k) => { k.stdin.destroy(); k.stdout.destroy(); k.stderr.destroy(); }); }); // 和真的 sshd 一样：断了只是关掉管道，不杀进程
  c.on('authentication', (x) => x.accept());
  c.on('ready', () => c.on('session', (acc) => {
    const ses = acc();
    ses.on('exec', (a, _r, info) => {
      const ch = a();
      const k = spawn('/bin/zsh', ['-c', info.command], { detached: true, cwd: process.env.HOME });
      kids.add(k);
      [k.stdin, k.stdout, k.stderr, ch].forEach((x) => x.on('error', () => {}));
      ch.pipe(k.stdin); k.stdout.pipe(ch, { end: false }); k.stderr.pipe(ch.stderr, { end: false });
      k.on('close', (code) => { kids.delete(k); try { ch.exit(code || 0); ch.end(); } catch (_) {} });
    });
    ses.on('sftp', (a) => {
      const f = a(); const hs = new Map(); let n = 0;
      const st = (id, p) => { try { const s = fs.statSync(p); f.attrs(id, { mode: s.mode, uid: s.uid, gid: s.gid, size: s.size, atime: s.atimeMs / 1000 | 0, mtime: s.mtimeMs / 1000 | 0 }); } catch (_) { f.status(id, S.NO_SUCH_FILE); } };
      f.on('STAT', st); f.on('LSTAT', st); f.on('REALPATH', (id, p) => f.name(id, [{ filename: path.resolve(process.env.HOME, p), longname: '', attrs: {} }]));
      f.on('FSTAT', (id, h) => st(id, hs.get(h.toString()).p));
      f.on('OPEN', (id, p) => { try { const fd = fs.openSync(p, 'r'); const h = String(++n); hs.set(h, { fd, p }); f.handle(id, Buffer.from(h)); } catch (_) { f.status(id, S.NO_SUCH_FILE); } });
      f.on('READ', (id, h, off, len) => { const b = Buffer.alloc(len); const r = fs.readSync(hs.get(h.toString()).fd, b, 0, len, off); if (r) f.data(id, b.subarray(0, r)); else f.status(id, S.EOF); });
      f.on('CLOSE', (id, h) => { fs.closeSync(hs.get(h.toString()).fd); hs.delete(h.toString()); f.status(id, S.OK); });
    });
  }));
});

module.exports = async (win, app) => {
  const ex = (js) => win.webContents.executeJavaScript(js);
  const out = { checks: [], errors: [] };
  const check = (name, ok, extra) => out.checks.push({ name, ok: !!ok, ...(ok ? {} : { extra }) });
  const done = () => { fs.writeFileSync(path.join(DIR, 'out.json'), JSON.stringify(out, null, 1)); app.exit(0); };
  setTimeout(() => { out.errors.push('超时'); done(); }, 150000);
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 3) out.errors.push(String(msg).slice(0, 300)); });
  const until = async (js, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ex(js)) return true; await sleep(300); } return false; };
  try {
    await new Promise((r) => srv.listen(Number(process.env.CRT_PORT), process.env.CRT_HOST, r));
    await sleep(1500);
    if (process.env.CRT_PART !== 'lost') {
    // 旧数据清理
    const ph = await ex(`(() => { const s = findSession('11111111-1111-4111-8111-111111111111'); return s.messages.map((m) => m.role[0] + ':' + (m.text || (m.blocks || []).map((b) => b.text).join('+'))); })()`);
    check('旧的内部记录清掉，前后回复接起来，自己粘贴的保留', JSON.stringify(ph) === JSON.stringify(['u:你好', 'a:甲+乙', 'u:<task-notification>我粘贴的</task-notification>']), ph);
    // 链接
    const c = await ex('api.connect()');
    check('连上测试服务器', c.ok, c);
    const md = ['图片在 ' + DIR + '/ws/real.png 和 ' + DIR + '/ws/gone.png', '', '看 `real.png`、`nothere.png`、`sub/deep.md`、`src/none.js`', '', '![真图](' + DIR + '/ws/real.png) ![假图](' + DIR + '/ws/gone2.png)', '', '[文档](sub/deep.md) [没有的](sub/none.md) [网站](https://example.com/a.png)', '', '后来生成 `later.png`'].join('\n');
    await ex(`(() => { data.sessions.push({ id: '22222222-2222-4222-8222-222222222222', title: '链接', serverId: data.currentServer, cwd: ${JSON.stringify(DIR + '/ws')}, createdAt: 1, updatedAt: Date.now(), messages: [{ role: 'user', text: 'x', ts: 1 }, { role: 'assistant', ts: 1, blocks: [{ type: 'text', text: ${JSON.stringify(md)} }] }] }); openSession('22222222-2222-4222-8222-222222222222'); return 1; })()`);
    await sleep(2500);
    const lk = () => ex(`(() => { const b = document.querySelector('#messages .msg.assistant'); return { links: [...b.querySelectorAll('a.flink')].map((a) => a.dataset.path.replace(${JSON.stringify(DIR + '/ws/')}, '')), dead: [...b.querySelectorAll('.flink-dead')].map((x) => x.textContent.split('/').pop()), img: [...b.querySelectorAll('.md-img img')].map((i) => i.naturalWidth), text: b.innerText }; })()`);
    let l = await lk();
    check('只有真实存在的变成链接', JSON.stringify(l.links) === JSON.stringify(['real.png', 'real.png', 'sub/deep.md', 'sub/deep.md']), l);
    check('不在的显示为普通文字', l.dead.includes('gone.png') && l.dead.some((x) => /假图/.test(x)) && /nothere\.png/.test(l.text) && /none\.js/.test(l.text), l);
    check('图片直接显示出来', l.img.length === 1 && l.img[0] > 0, l);
    fs.copyFileSync(DIR + '/ws/real.png', DIR + '/ws/later.png');
    await sleep(500); await ex('recheckPaths()'); await sleep(1500);
    l = await lk();
    check('后来生成的文件，一轮结束后变成链接', l.links.includes('later.png'), l);
    await ex(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === '知道了'); if (b) b.click(); document.querySelector('#messages').scrollTop = 0; return 1; })()`); await sleep(700);
    fs.writeFileSync(path.join(DIR, 'links.png'), (await win.webContents.capturePage()).toPNG());
    // 换模型提示
    await ex(`(() => { const s = findSession('22222222-2222-4222-8222-222222222222'); live[s.id] = { model: 'x' }; onRunEvent({ sessionId: s.id, ev: { type: 'modelswap', from: 'claude-fable-5-2[1m]', to: 'claude-opus-4-8' } }); delete live[s.id]; renderAll(); return 1; })()`);
    check('自动换模型有提示', /Fable 5\.2 的安全检查.*Opus 4\.8/.test(await ex(`document.querySelector('#messages').innerText`)));
    }
    if (process.env.CRT_PART === 'links') return done();
    // 断线
    await ex(`(() => { data.settings.model = 'haiku'; startNewChat(); return 1; })()`);
    await ex(`sendMessage({ text: '依次执行两条 Bash 命令，一条一条来，不要放后台：sleep 6; echo A 然后 sleep 6; echo B。每条前说一句话。全部完成后回复 ALLDONE', files: [] }).then(() => 1)`);
    const sid = await ex('currentId');
    const cur = `findSession(${JSON.stringify(sid)})`;
    check('开始跑第一条命令', await until(`${cur}.messages.at(-1).blocks.some((b) => b.type === 'tool')`, 40000), await ex(`JSON.stringify(${cur}.messages)`));
    await sleep(1500);
    out.dropped = clients.size;
    [...clients].forEach((x) => x.drop());
    const t = Date.now();
    check('断线后不再报「异常退出」', await until(`!!${cur}.messages.at(-1).lost`, 15000) && !/异常退出/.test(await ex(`${cur}.messages.at(-1).error`)), await ex(`${cur}.messages.at(-1).error || ''`));
    check('确认服务器上还在跑', await until(`(recovering.get(${JSON.stringify(sid)}) || {}).busy`, 10000));
    out.during = await ex(`${cur}.messages.at(-1).error`);
    await ex(`sendMessage({ text: '只回复两个字：收到', files: [], sid: ${JSON.stringify(sid)} }).then(() => 1)`);
    check('这时发的消息先排队', await ex(`${cur}.queue.length === 1 && ${cur}.messages.length === 2`));
    check('整轮取回', await until(`(${cur}.messages[1].blocks || []).some((b) => /ALLDONE/.test(b.text || '')) && !${cur}.messages[1].lost && !${cur}.messages[1].error`, 60000), await ex(`JSON.stringify(${cur}.messages[1])`));
    out.recoverSec = Math.round((Date.now() - t) / 1000);
    check('排队的消息自动发出并答复', await until(`${cur}.messages.length === 4 && /收到/.test(msgText(${cur}.messages[3])) && !live[${JSON.stringify(sid)}]`, 45000), await ex(`JSON.stringify(${cur}.messages.slice(2))`));
    await sleep(1500);
    check('正常结束后登记了服务器进度', await ex(`${cur}.srvSize > 0 && !${cur}._noSync`));
  } catch (e) { out.errors.push(String(e.stack || e)); }
  done();
};
