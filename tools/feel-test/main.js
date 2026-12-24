'use strict';
// 手机页手感测试：用 Electron 开一个手机大小的窗口装真正的 mobile/ 页面，把和电脑之间的往返换成假的（单程 500 毫秒）。
// 用法：FEEL_PART=send|new|fail|open|scroll electron tools/feel-test/main.js
const { app, BrowserWindow, session } = require('electron');
const http = require('http'); const fs = require('fs'); const path = require('path'); const os = require('os');
const ROOT = process.env.FEEL_ROOT || path.join(__dirname, '../../mobile'); const PART = process.env.FEEL_PART || 'send'; const D = process.env.FEEL_OUT || os.tmpdir();
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'crfeel-'))); if (app.dock) app.dock.hide();
const sl = (ms) => new Promise((r) => setTimeout(r, ms));
const T = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.png': 'image/png' };
const HOST = `
  connect = () => {}; var H = { chats: {}, watch: null, sends: 0, mode: 'ok', lat: 500 };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const L = '第一段先说结论：问题出在**缓存**上，旧的数据没有及时清掉。\\n\\n第二段是处理办法，分三步：\\n\\n1. 清理缓存\\n2. 重新加载页面\\n3. 再核对一遍数字\\n\\n如果还是不对，把截图发过来，我接着往下查，直到找出原因为止。这一段写得长一些，好看出文字是不是匀速出来的，也好看出页面有没有跟着平滑地往上走。';
  const old = []; for (let i = 0; i < 12; i++) old.push({ role: 'user', text: '以前的问题 ' + i, files: [], ts: 1 }, { role: 'assistant', blocks: [{ type: 'text', text: '以前的回答 ' + i + '\\n\\n' + L }] });
  H.chats.s1 = { title: '报表导出', messages: old, running: false }; H.chats.s2 = { title: '周末安排', messages: old.slice(0, 4), running: false };
  const J = (x) => JSON.parse(JSON.stringify(x));
  const push = async (sid, items) => { const c = H.chats[sid]; const m = { push: 'msgs', sid, n: c.messages.length, items: J(items), running: c.running, title: c.title, plan: false, queue: c.queue || [], perm: 'auto', ctx: null, think: '', act: '', verb: '琢磨', modelLabel: 'Opus', model: 'opus' }; await wait(H.lat); onPush(m); };
  H.reply = async (sid, text) => { const c = H.chats[sid]; const n = c.messages.length; c.messages.push({ role: 'user', text, files: [], ts: Date.now() }, { role: 'assistant', blocks: [] }); c.running = true; push(sid, [{ i: n, m: c.messages[n] }, { i: n + 1, m: c.messages[n + 1] }]);
    await wait(900); for (let i = 0; i < L.length; i += 11) { const add = L.slice(i, i + 11); const b = c.messages[n + 1].blocks; if (!b.length) b.push({ type: 'text', text: '' }); b[0].text += add; push(sid, [{ i: n + 1, p: i ? { bn: 1, ch: [{ bi: 0, add, len: b[0].text.length }] } : { bn: 1, ch: [{ bi: 0, b: J(b[0]) }] } }]); await wait(150 + Math.random() * 120); }
    c.running = false; push(sid, []); };
  call = async (op, a = {}) => { await wait(H.lat); if (H.mode === 'down' && op === 'send') { await wait(300); return { ok: false, message: '电脑没有回应，稍后再试' }; }
    let r = {}; if (op === 'open') { const c = H.chats[a.sid]; r = J({ title: c.title, messages: c.messages.slice(-30), offset: Math.max(0, c.messages.length - 30), n: c.messages.length, running: c.running, queue: c.queue || [], perm: 'auto', modelLabel: 'Opus', model: 'opus' }); }
    if (op === 'send') { H.sends++; let sid = a.sid; if (!sid) { sid = 'n' + H.sends; H.chats[sid] = { title: a.text, messages: [], running: false }; } r = { sid }; if (a.text === '/compact') { /* 不留消息 */ } else if (H.chats[sid].running) { H.chats[sid].queue = [{ id: 'q1', text: a.text, files: [] }]; r.queued = true; push(sid, []); } else H.reply(sid, a.text); }
    await wait(H.lat); return r; };
  pair = { v: 2, name: '演示电脑', relay: location.origin }; hostOnline = true; chan = {}; connState = 'on';
  info = { servers: [], models: [], commands: [], features: ['extra'], modelLabel: 'Opus', model: 'opus' };
  sessions = [{ id: 's1', title: '报表导出' }, { id: 's2', title: '周末安排' }]; boot(); renderBanner();
  document.querySelector('#banner').classList.add('hidden');
  // 逐帧记录：文字长度、滚动位置
  var REC = []; (function rec() { const v = document.querySelector('#scroll'); const a = document.querySelector('#thread > :last-child .md'); REC.push([Math.round(performance.now()), a ? a.textContent.length : 0, v ? Math.round(v.scrollTop) : 0, v ? Math.round(v.scrollHeight - v.clientHeight - v.scrollTop) : 0, document.querySelectorAll('.thinking').length]); requestAnimationFrame(rec); })(); 1`;
app.whenReady().then(async () => {
  const srv = http.createServer((q, r) => { const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0].replace(/\/$/, '/index.html'))); fs.readFile(f, (e, d) => { r.writeHead(e ? 404 : 200, { 'content-type': T[path.extname(f)] || 'text/plain' }); r.end(d); }); }).listen(0, '127.0.0.1');
  await sl(100);
  const w = new BrowserWindow({ width: 390, height: 780, show: true, x: 0, y: 0, webPreferences: { backgroundThrottling: false } }); w.setAlwaysOnTop(false);
  const out = []; const ok = (n, v, x) => out.push(`${v ? '过' : '没过'} ${n}${x === undefined ? '' : ' ' + (typeof x === 'string' ? x : JSON.stringify(x)).slice(0, 500)}`);
  w.webContents.on('console-message', (_e, l, m) => { if (l >= 3 && !/ServiceWorker|manifest/.test(m)) out.push('报错 ' + m); });
  const ex = (j) => w.webContents.executeJavaScript(j); const shot = async (n) => fs.writeFileSync(path.join(D, n + '.png'), (await w.webContents.capturePage()).toPNG());
  const until = async (j, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ex(j)) return true; await sl(40); } return false; };
  const say = (t) => ex(`document.querySelector('#input').value=${JSON.stringify(t)}; onSend(); 1`);
  try {
    await w.loadURL(`http://127.0.0.1:${srv.address().port}/`); await ex(HOST); await sl(300);
    if (PART !== 'new') { await ex(`openChat('s1'); 1`); if (PART === 'open') await sl(60), await shot('open-skel'); await until('!current.loading', 4000); await sl(400); }
    if (PART === 'send') {
      await say('帮我看看页面为什么没更新'); const t = await ex(`(() => { const b = [...document.querySelectorAll('.m-user')].pop(); return [b.textContent.includes('没更新'), document.querySelectorAll('.thinking').length]; })()`);
      ok('按下发送，自己的话和「思考中」同一刻就在', t[0] && t[1] === 1, t);
      await sl(150); await shot('send-fly'); await sl(500); await shot('send-think');
      await ex('REC.length = 0; 1'); await until(`!current.running && H.chats.s1.running === false && document.querySelector('#thread > :last-child .m-acts')`, 30000);
      const rec = await ex('REC'); await sl(700); const a = rec.filter((x) => x[1] > 0); const steps = []; let mv = 0; let gap = 0; let last = a[0];
      for (const x of a.slice(1)) { if (x[1] !== last[1]) { steps.push(x[1] - last[1]); gap = Math.max(gap, x[0] - last[0]); last = x; } }
      for (let i = 1; i < rec.length; i++) mv = Math.max(mv, Math.abs(rec[i][2] - rec[i - 1][2]));
      ok('「思考中」中间没断过', !rec.some((x) => x[1] === 0 && x[4] === 0));
      ok('文字一次最多冒出几个字', Math.max(...steps) <= 12, { 最多: Math.max(...steps), 次数: steps.length });
      ok('页面一帧最多挪多少像素', mv <= 40, mv);
      const st = []; let run = 0; for (let i = 1; i < a.length; i++) { if (a[i][1] !== a[i - 1][1]) { st.push(run); run = 0; } else run += a[i][0] - a[i - 1][0]; } ok('文字最长停顿毫秒', Math.max(...st) <= 200, Math.max(...st));
      ok('消息没有重复', await ex(`document.querySelectorAll('.m-user').length === 13 && outbox.size === 0`), await ex(`document.querySelectorAll('.m-user').length`));
      ok('说完后停在最底下、换成正式样子', await ex(`distBottom() < 3 && !document.querySelector('.fd')`)); await shot('send-done');
      await say('/compact'); await sl(200); ok('斜杠命令也马上有反应', await ex(`!!document.querySelector('.m-user.out')`)); ok('没留下消息的，过几秒自动收走', await until(`!document.querySelector('.m-user.out') && !document.querySelector('.thinking')`, 14000));
    }
    if (PART === 'new') {
      await say('写一份周报'); const n0 = await ex(`[view, document.querySelectorAll('.m-user').length, document.querySelectorAll('.thinking').length]`); ok('新对话：立刻进到对话里', n0[0] === 'chat' && n0[1] === 1 && n0[2] === 1, n0);
      await sl(100); await say('顺便加上下周计划'); ok('马上再发一句也在', await ex(`document.querySelectorAll('.m-user').length === 2`)); await shot('new');
      await until(`current.sid`, 4000); ok('两句进了同一个对话', await until(`H.sends === 2`, 6000) && await ex(`Object.keys(H.chats).length === 3`), await ex(`Object.keys(H.chats)`));
      ok('第二句显示排队', await until(`!!document.querySelector('.m-user.queued')`, 5000)); ok('没有重复', await ex(`document.querySelectorAll('.m-user').length === 2 && outbox.size === 0`), await ex(`[document.querySelectorAll('.m-user').length, outbox.size]`)); await shot('new-queued');
    }
    if (PART === 'fail') {
      await ex(`H.mode = 'down'; 1`); await say('这条会失败'); ok('没送到：留在原地说明原因', await until(`!!document.querySelector('.m-user.fail')`, 5000) && await ex(`document.querySelector('.m-user.fail').innerText.includes('没有回应') && !document.querySelector('.thinking')`)); await sl(200); await shot('fail');
      await ex(`openChat('s2'); 1`); await sl(300); ok('切到别的对话不会带过去', await ex(`!document.querySelector('.m-user.fail')`)); await ex(`openChat('s1'); 1`); await sl(200); ok('切回来还在', await ex(`!!document.querySelector('.m-user.fail')`));
      await ex(`[...document.querySelectorAll('.ost button')][1].click(); 1`); ok('放回输入框', await ex(`document.querySelector('#input').value === '这条会失败' && !document.querySelector('.m-user.fail')`)); await ex(`onSend(); 1`); await until(`!!document.querySelector('.m-user.fail')`, 5000);
      await ex(`H.mode = 'ok'; document.querySelector('.ost button').click(); 1`); ok('重发成功，只有一条', await until(`current.running`, 6000) && await ex(`[...document.querySelectorAll('.m-user')].filter((x) => x.textContent.includes('这条会失败')).length === 1 && H.sends === 1`));
      await ex(`goHome(); H.mode = 'down'; 1`); await say('新对话失败'); await until(`!!document.querySelector('.m-user.fail')`, 5000); await ex(`[...document.querySelectorAll('.ost button')][1].click(); 1`); ok('新对话没建成：回到首页、字还在', await ex(`view === 'home' && document.querySelector('#input').value === '新对话失败'`));
    }
    if (PART === 'open') {
      ok('第一次打开：先有占位', fs.existsSync(path.join(D, 'open-skel.png')) && await ex(`document.querySelectorAll('.m-user').length === 12`)); await ex(`goHome(); 1`); await sl(100); await ex(`H.chats.s1.messages.push({ role: 'user', text: '电脑上新加的', files: [], ts: 1 }); openChat('s1'); 1`);
      ok('再打开：内容当场就在', await ex(`document.querySelectorAll('.m-user').length === 12 && current.loading && distBottom() < 3`)); await sl(90); await shot('open-slide');
      ok('随后换成最新的，还在最底下', await until(`document.querySelectorAll('.m-user').length === 13 && !current.loading`, 4000) && (await sl(500), await ex(`distBottom() < 3`)));
      await ex(`keepChat(); 1`); ok('存到手机上的够小', await ex(`localStorage.getItem('crChats').length < 600000 && JSON.parse(localStorage.getItem('crChats'))[0].messages.length === 8`));
      await w.reload(); await sl(500); await ex(HOST); await ex(`openChat('s1'); 1`); ok('重新打开页面后也能马上看到', await ex(`current.loading && document.querySelectorAll('.m-user').length >= 4`)); await until('!current.loading', 4000); ok('补全到最新', await ex(`document.querySelectorAll('.m-user').length === 12`), await ex(`document.querySelectorAll('.m-user').length`));
      await ex(`forgetChat('s1'); goHome(); 1`); ok('删掉的对话不留底', await ex(`!chatCache.has('s1') && !(localStorage.getItem('crChats') || '').includes('报表导出')`));
    }
    if (PART === 'scroll') {
      await say('讲长一点'); await until(`!!document.querySelector('#thread > :last-child .md')`, 8000); await sl(700); const p = await ex(`(() => { const v = document.querySelector('#scroll'); v.dispatchEvent(new Event('wheel')); v.scrollTop -= 300; return v.scrollTop; })()`); await sl(1500);
      ok('回复途中往上翻，页面不抢', Math.abs(await ex(`document.querySelector('#scroll').scrollTop`) - p) < 3 && !(await ex('stick'))); await ex(`document.querySelector('#b-bottom').click(); 1`); await sl(900); ok('点回到底部后接着跟', await ex(`distBottom() < 60 && stick`), await ex('distBottom()'));
      await until(`!current.running && !!document.querySelector('#thread > :last-child .m-acts')`, 20000); await sl(700); ok('结束时在最底下', await ex(`distBottom() < 3`), await ex('distBottom()'));
    }
  } catch (e) { out.push('报错 ' + (e.stack || e)); }
  console.log(`结果 ${PART}\n` + out.join('\n')); app.exit(0);
});
