'use strict';
// CR_SELFTEST 入口：两个软件实例当两台电脑，连同一台（本机）。CRT_PART=A 发起，B 旁观。CRT_CWD 是已信任的文件夹，CRT_DIR 两边共用
const fs = require('fs'); const path = require('path');
const sl = (ms) => new Promise((r) => setTimeout(r, ms));
const D = process.env.CRT_DIR, P = process.env.CRT_PART, F = path.join(D, 'sid'), DONE = path.join(D, 'adone');
module.exports = async (win, app) => {
  const ex = (js) => win.webContents.executeJavaScript(js);
  const out = []; const ok = (n, v, x) => out.push(`${v ? '过' : '没过'} ${n}${v ? '' : ' ' + String(x).slice(0, 600)}`);
  const until = async (js, ms) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await ex(js)) return true; } catch (_) {} await sl(200); } return false; };
  const shot = async (n) => { try { fs.writeFileSync(path.join(D, n + '.png'), (await win.webContents.capturePage()).toPNG()); } catch (_) {} };
  win.webContents.on('console-message', (_e, l, m) => { if (l >= 3 && !/ResizeObserver/.test(m)) out.push('报错 ' + String(m).slice(0, 200)); });
  const cur = 'findSession(currentId)';
  try {
    await sl(1500); await ex('api.connect().then(() => 1)');
    if (P === 'A') {
      await ex(`newChatCwd = ${JSON.stringify(process.env.CRT_CWD)}; data.settings.model = 'haiku'; sendMessage({ text: '按顺序做三件事，不要问我：1. 用 Agent 工具派一个后台子助手（run_in_background 设为 true，description 写「数羊」），让它用 Bash 执行 sleep 25 后回复「羊数完了」。2. 你自己用 Bash 前台执行 sleep 18 && echo OK18。3. 回复「甲乙丙」。', files: [] }).then(() => 1)`);
      await until(`${cur} && ${cur}.messages.at(-1).blocks.length > 0`, 40000);
      fs.writeFileSync(F, await ex(`${cur}.claudeId`));
      ok('A 自己这边不会当成别处在跑', await ex(`(async () => { await away.poll(true); return !away.busy(${cur}) && !away.map.has(${cur}.claudeId); })()`));
      ok('A 正常结束', await until(`!live[currentId] && /甲乙丙/.test(msgText(${cur}.messages.at(-1)))`, 90000), await ex(`JSON.stringify(${cur}.messages.at(-1))`));
      fs.writeFileSync(DONE, String(await ex(`JSON.stringify(${cur}.messages.at(-1).blocks.map((b) => b.type === 'text' ? b.text : b.id))`)));
      ok('B 接着发的，A 打开也看得到', await until(`(async () => { openSession(currentId); await new Promise((r) => setTimeout(r, 1500)); return ${cur}.messages.length >= 4 && /好的呢/.test(msgText(${cur}.messages.at(-1))); })()`, 60000), await ex(`JSON.stringify(${cur}.messages.slice(-2))`));
    } else {
      while (!fs.existsSync(F)) await sl(200);
      const id = fs.readFileSync(F, 'utf8');
      await sl(3000);
      await ex(`historyView.importOne({ id: ${JSON.stringify(id)}, mtime: Date.now() }).then(() => { openSession(data.sessions.find((s) => s.claudeId === ${JSON.stringify(id)}).id); return 1; })`);
      ok('B 看到正在别处回复', await until(`!!document.querySelector('#messages .away-row')`, 15000), await ex(`JSON.stringify([[...away.map], ${cur}.claudeId, away.server, data.currentServer])`));
      ok('侧栏有运行中的点', await ex(`!!document.querySelector('.item[data-sid="' + currentId + '"] .running-dot')`));
      ok('B 看到子助手在跑', await until(`${cur}.messages.some((m) => (m.tasks || []).some((t) => t.kind === 'agent' && t.status === 'running' && /数羊/.test(t.desc)))`, 20000), await ex(`JSON.stringify(${cur}.messages.at(-1))`));
      ok('B 看到正在执行的命令', await until(`${cur}.messages.at(-1).blocks.some((b) => b.name === 'Bash' && b.status === 'running')`, 15000), await ex(`JSON.stringify(${cur}.messages.at(-1).blocks)`));
      await sl(300); await shot('B-watch');
      await ex(`sendMessage({ text: '只回复三个字：好的呢', files: [], sid: currentId }).then(() => 1)`);
      ok('B 这时发的先排队', await ex(`(${cur}.queue || []).length === 1 && !live[currentId]`));
      ok('B 自动看到完整回复', await until(`/甲乙丙/.test(JSON.stringify(${cur}.messages[1].blocks))`, 70000), await ex(`JSON.stringify(${cur}.messages)`));
      ok('那边说完后排队的自动发出并答复', await until(`${cur}.messages.length === 4 && !live[currentId] && /好的呢/.test(msgText(${cur}.messages.at(-1)))`, 90000), await ex(`JSON.stringify([${cur}.queue, ${cur}.messages.slice(1)])`));
      while (!fs.existsSync(DONE)) await sl(200);
      ok('两边内容一致、没有残留的运行状态', await ex(`JSON.stringify(${cur}.messages[1].blocks).includes('甲乙丙') && !${cur}.messages.some((m) => (m.tasks || []).some((t) => t.status === 'running')) && !document.querySelector('.away-row')`), await ex(`JSON.stringify(${cur}.messages.map((m) => m.tasks))`));
      await shot('B-done');
    }
  } catch (e) { out.push('报错 ' + (e.stack || e)); }
  console.log(`结果${P}\n` + out.join('\n')); app.exit(0);
};
