'use strict';
// CR_SELFTEST 入口：真电脑端 + 真中转 + 真手机页 + 真 Claude（haiku），核对手机上「先显示、后收到」有没有对上
const { BrowserWindow } = require('electron'); const fs = require('fs'); const path = require('path');
const sl = (ms) => new Promise((r) => setTimeout(r, ms));
module.exports = async (win, app) => {
  const out = []; const ok = (n, v, x) => out.push(`${v ? '过' : '没过'} ${n}${v ? '' : ' ' + (typeof x === 'string' ? x : JSON.stringify(x)).slice(0, 700)}`);
  const pc = (j) => win.webContents.executeJavaScript(j);
  const w = new BrowserWindow({ width: 390, height: 780, x: 0, y: 0, webPreferences: { backgroundThrottling: false, partition: 'phone' } });
  const ph = (j) => w.webContents.executeJavaScript(j);
  w.webContents.on('console-message', (_e, l, m) => { if (l >= 3) out.push('手机报错 ' + m); });
  const until = async (f, j, ms) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await f(j)) return true; } catch (_) {} await sl(60); } return false; };
  const say = (t) => ph(`document.querySelector('#input').value=${JSON.stringify(t)}; onSend(); 1`);
  const users = `[...document.querySelectorAll('.m-user')].map((x) => x.className + '|' + x.innerText)`;
  try {
    await sl(1200); await pc(`remoteCtl.onConfirm(() => true); Object.assign(remoteCtl.cfg(), { on: true, relay: ${JSON.stringify(process.env.CRT_RELAY)}, token: 'testtoken1234567890', name: '演示电脑' }); data.settings.model = 'haiku'; remoteCtl.start(); 1`);
    ok('电脑连上中转', await until(pc, `remoteCtl.state === 'on'`, 8000), await pc(`[remoteCtl.state, remoteCtl.error]`));
    const code = await pc(`remoteCtl.pairCode(remoteCtl.addDevice('测试手机'))`);
    await w.loadURL(process.env.CRT_RELAY + '/#p=' + code);
    ok('手机配对成功', await until(ph, `!!chan && !!info`, 15000), await ph(`document.body.innerText`));
    await ph(`newCtx.cwd = ${JSON.stringify(process.env.CRT_CWD)}; 1`);
    await say('用 Bash 执行 sleep 14，然后只回复：甲乙丙'); ok('新对话立刻显示', await ph(`view === 'chat' && document.querySelectorAll('.m-user').length === 1 && document.querySelectorAll('.thinking').length === 1`));
    ok('电脑收下后换成正式的一条', await until(ph, `current.sid && outbox.size === 0 && document.querySelectorAll('.m-user').length === 1 && !document.querySelector('.m-user.out')`, 4500), await ph(users));
    await until(ph, `current.running && current.messages.at(-1).blocks.length > 0`, 25000);
    await say('最后再加一个字：丁'); ok('回复途中发的也立刻显示', (await ph(users)).length === 2, await ph(users));
    ok('途中发的：注明等 Claude 读，没重复', await until(ph, `outbox.size === 0`, 4500) && (await ph(users)).length === 2, await ph(users));
    if (process.env.CRT_OLD !== '1') ok('等着的时候有说明', /会在下一步读到/.test((await ph(users)).join()), await ph(users));
    await sl(5500); ok('过几秒还在、还是两条', (await ph(users)).length === 2, await ph(users));
    ok('回复完整', await until(ph, `!current.running && /甲乙丙/.test(document.querySelector('#thread').innerText) && !!document.querySelector('#thread > :last-child .m-acts')`, 60000), await ph(`document.querySelector('#thread').innerText`));
    await sl(600); ok('和电脑上的内容一致', JSON.stringify(await ph(`current.messages.map((m) => m.role)`)) === JSON.stringify(await pc(`findSession(${JSON.stringify(await ph('current.sid'))}).messages.map((m) => m.role)`)) && await ph('distBottom() < 3'));
    fs.writeFileSync(path.join(process.env.CRT_DIR, 'phone.png'), (await w.webContents.capturePage()).toPNG());
  } catch (e) { out.push('报错 ' + (e.stack || e)); }
  console.log('结果\n' + out.join('\n')); app.exit(0);
};
