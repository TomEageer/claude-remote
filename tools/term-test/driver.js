'use strict';
// CR_SELFTEST 入口。CRT_PART=term：终端切走再切回不重新加载、导入会话后留在列表页；CRT_PART=ident：两台电脑同一个远程身份时不互相抢
const fs = require('fs');
const path = require('path');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DIR = process.env.CRT_DIR;
module.exports = async (win, app) => {
  const ex = (js) => win.webContents.executeJavaScript(js);
  const out = { checks: [], errors: [] };
  const check = (name, ok, extra) => out.checks.push({ name, ok: !!ok, ...(ok ? {} : { extra }) });
  const shot = async (n) => fs.writeFileSync(path.join(DIR, n + '.png'), (await win.webContents.capturePage()).toPNG());
  const done = () => { fs.writeFileSync(path.join(DIR, 'out.json'), JSON.stringify(out, null, 1)); app.exit(0); };
  setTimeout(() => { out.errors.push('超时'); done(); }, 100000);
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 3) out.errors.push(String(msg).slice(0, 300)); });
  const until = async (js, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ex(js)) return true; await sleep(200); } return false; };
  const closeTips = () => ex(`(() => { for (let i = 0; i < 4; i++) { const b = [...document.querySelectorAll('.overlay button')].find((x) => x.textContent.trim() === '知道了'); if (b) b.click(); } return 1; })()`);
  try {
    await sleep(2000); await closeTips();
    if (process.env.CRT_PART === 'ident') {
      out.host0 = 'copied-host-id-0001';
      check('数据是从别的电脑拷来的：自动换新身份、旧手机清掉', await until(`data.remote.hostId !== 'copied-host-id-0001' && data.remote.devices.length === 0 && !!data.remote.machine`, 8000), await ex('JSON.stringify(data.remote)'));
      check('用新身份连上中转', await until(`remoteCtl.state === 'on' || (remoteCtl.status && remoteCtl.status().state === 'on') || document.body.dataset.x === '1'`, 6000), await ex(`JSON.stringify(Object.keys(remoteCtl))`));
      // 已经在互相抢的情形：另一台（旧版，1 秒重连）用同一个编号
      const id = await ex('data.remote.hostId'); const tok = await ex('data.remote.token');
      let kicked = 0, stop = false;
      const other = () => { if (stop) return; const w = new WebSocket(process.env.CRT_RELAY.replace('http', 'ws') + '/ws'); w.onopen = () => w.send(JSON.stringify({ t: 'host', hostId: id, token: tok, name: '另一台' })); w.onclose = () => { kicked++; setTimeout(other, 1000); }; };
      other();
      check('发现冲突后停手并问用户', await until(`[...document.querySelectorAll('.overlay h2')].some((h) => /同一个远程身份/.test(h.textContent))`, 20000));
      await sleep(500); await shot('conflict');
      const k = kicked; await sleep(7000);
      check('停手后另一台不再被踢', kicked === k, { k, kicked });
      await ex(`[...document.querySelectorAll('.overlay button')].find((x) => x.textContent.trim() === '这台换新身份').click()`);
      await sleep(3000);
      check('换新身份后两台同时在线', await ex('data.remote.hostId') !== id && kicked === k && (await ex('remoteCtl.getState ? remoteCtl.getState() : ""')) !== 'error', { kicked, k });
      stop = true;
      return done();
    }
    // 导入
    const ids = process.env.CRT_IDS.split(',');
    await ex(`showView('history'); historyView.setFolder(${JSON.stringify(process.env.CRT_CWD)}); 1`);
    check('列出服务器上的会话', await until(`historyView.items && historyView.items.length >= 2 && document.querySelectorAll('.hi-card').length >= 2`, 20000), await ex('historyView.error'));
    const imp = `[...document.querySelectorAll('.hi-card .btn')].filter((b) => b.textContent === '导入')`;
    const n = await ex(`${imp}.length`);
    await ex(`${imp}[0].click(); 1`); await sleep(1500);
    check('导入后留在列表页，按钮变成打开', await ex(`document.body.dataset.view === 'history' && ${imp}.length === ${n - 1} && [...document.querySelectorAll('.hi-card .btn')].some((b) => b.textContent === '打开')`));
    await ex(`${imp}[0].click(); 1`); await sleep(1500);
    check('不用重新进来就能接着导下一个', await ex(`${imp}.length === ${n - 2}`));
    await ex(`showView('chat'); showView('history'); 1`);
    check('再点进来列表立刻就在', await ex(`document.querySelectorAll('.hi-card').length >= 2`));
    // 终端。每次用随机数字：测试对话会重复用，固定的词会认成上一次的回复
    const [W1, W2] = [0, 1].map(() => String(Math.floor(1e6 + Math.random() * 9e6)));
    const sid = await ex(`(() => { const s = data.sessions.find((x) => x.claudeId === ${JSON.stringify(ids[0])}) || data.sessions.find((x) => x.imported); s.model = 'haiku'; openSession(s.id); return s.id; })()`);
    const S = JSON.stringify(sid), F = `findSession(${S})`;
    const buf = `(() => { const c = termView.cur || termView.kept.get(${S}); if (!c || !c.term) return ''; const b = c.term.buffer.active; let t = ''; for (let i = 0; i < b.length; i++) t += b.getLine(i).translateToString(true) + '\\n'; return t; })()`;
    await ex(`termView.set(${S}, true); 1`);
    const t0 = Date.now();
    check('终端打开了 Claude', await until(`/Claude Code v|⏺/.test(${buf})`, 25000), await ex(buf));
    out.firstMs = Date.now() - t0;
    await sleep(2500);
    await ex(`termView.set(${S}, false); 1`); await sleep(1200);
    check('切回聊天：终端没关', await ex(`termView.holds(${S}) && !document.querySelector('#main').classList.contains('term-mode')`));
    const t1 = Date.now(); await ex(`termView.set(${S}, true)`);
    out.backMs = Date.now() - t1;
    check('再切到终端立刻就在，不重新加载', out.backMs < 300 && await ex(`!!termView.cur && termView.cur.box.offsetHeight > 100 && document.querySelectorAll('#term-view .tv-wrap').length === 1`), out.backMs);
    await ex(`api.tmuxTermInput(termView.cur.id, '\\x1b'); 1`); await sleep(1200);
    out.beforeType = (await ex(buf)).slice(-700);
    // 和真人一样从终端组件里打字
    await ex(`termView.cur.term.input('只回复这个数字：${W1}'); 1`); await sleep(1200);
    out.afterType = (await ex(buf)).slice(-500);
    await ex(`termView.cur.term.input('\\r'); 1`);
    check('终端里 Claude 回复了', await until(`/⏺\\s*${W1}/.test(${buf})`, 25000), await ex(buf));
    await sleep(2500); await shot('term');
    await ex(`termView.set(${S}, false); 1`);
    check('终端里聊的同步到聊天', await until(`${F}.messages.some((m) => (m.blocks || []).some((b) => /${W1}/.test(b.text || '')))`, 8000));
    const c1 = await ex(`${F}.messages.length`);
    await ex(`termView.set(${S}, true)`); await sleep(300); await ex(`termView.set(${S}, false)`); await sleep(2500);
    check('来回切不会重复同步', (await ex(`${F}.messages.length`)) === c1, c1);
    await ex(`sendMessage({ text: '只回复这个数字：${W2}', files: [], sid: ${S} }).then(() => 1)`);
    check('从聊天接着发：终端自动让开，正常回复', await until(`!live[${S}] && /${W2}/.test(msgText(${F}.messages.at(-1)))`, 45000), await ex(`JSON.stringify(${F}.messages.slice(-2))`));
    check('终端已关', await ex(`!termView.holds(${S})`));
  } catch (e) { out.errors.push(String(e.stack || e)); }
  done();
};
