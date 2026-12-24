'use strict';
// CR_SELFTEST 入口：对话内容按需读。数据用 make.py 造（全是假的）。CRT_PART=load 读写和搜索 / crash 界面崩溃后自动恢复
const fs = require('fs');
const path = require('path');
const sl = (ms) => new Promise((r) => setTimeout(r, ms));
module.exports = async (win, app) => {
  const D = app.getPath('userData');
  const ex = (js) => win.webContents.executeJavaScript(js);
  const out = { checks: [], errors: [] };
  const ok = (name, v, extra) => out.checks.push(`${v ? '过' : '没过'} ${name}${v ? '' : ' ' + JSON.stringify(extra)}`);
  const until = async (js, ms) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await ex(js)) return true; } catch (_) {} await sl(60); } return false; };
  const mem = () => { const f = (t) => Math.round((app.getAppMetrics().find((x) => x.type === t) || { memory: { workingSetSize: 0 } }).memory.workingSetSize / 1024); return { 界面: f('Tab'), 主: f('Browser') }; };
  const file = (id) => path.join(D, 'sessions', id + '.json');
  const loaded = 'data.sessions.filter((s) => msgStore.peek(s)).length';
  win.webContents.on('console-message', (_e, l, m) => { if (l >= 3) out.errors.push(String(m).slice(0, 200)); });
  const snap = () => Object.fromEntries(fs.readdirSync(path.join(D, 'sessions')).map((f) => { const s = fs.statSync(path.join(D, 'sessions', f)); return [f, s.size + '|' + s.mtimeMs]; }));
  try {
    const before = snap();
    await until('!!(data.sessions.length && document.querySelector("#tree .item"))', 20000);
    out.出界面ms = Math.round(process.uptime() * 1000);
    if (process.env.CRT_PART === 'crash') {
      await sl(1500); await ex(`openSession('s0007'); 1`);
      win.webContents.forcefullyCrashRenderer();
      await sl(1500);
      ok('崩溃后自动重新打开', await until('!!(data.sessions.length && document.querySelector("#tree .item"))', 15000));
      ok('对话内容还在', await ex(`findSession('s0007').messages.length > 2`));
      if (process.env.CRT_CWD) { // 正在回复时崩：真的让 Claude 回一条长的
        await ex(`startNewChat(); newChatCwd = ${JSON.stringify(process.env.CRT_CWD)}; data.settings.model = 'haiku'; sendMessage({ text: '从 1 数到 150，每个数字一行，前面加「第」，最后一行写「数完了」。不要用工具', files: [] }).then(() => 1)`);
        ok('开始回复', await until(`currentId && /第\\s*5/.test(JSON.stringify(findSession(currentId).messages.at(-1)))`, 40000));
        const sid = await ex('currentId');
        win.webContents.forcefullyCrashRenderer(); await sl(1000);
        await until(`!!(data.sessions.length && document.querySelector("#tree .item"))`, 15000);
        const S = `findSession('${sid}')`;
        out.崩溃时存下的字数 = await ex(`msgText(${S}.messages.at(-1)).length`);
        ok('这一轮完整取回来了', await until(`!lostMsg(${S}) && /第\\s*150/.test(msgText(${S}.messages.at(-1))) && /数完了/.test(msgText(${S}.messages.at(-1)))`, 40000), await ex(`JSON.stringify(${S}.messages.at(-1)).slice(-400)`));
        ok('没有重复的消息，也没留下报错', await ex(`${S}.messages.length === 2 && !${S}.messages[1].error`), await ex(`${S}.messages.length`));
        await ex(`openSession('${sid}'); sendMessage({ text: '只回复：好的', files: [], sid: '${sid}' }).then(() => 1)`);
        ok('接着发消息正常', await until(`!live['${sid}'] && /好的/.test(msgText(${S}.messages.at(-1)))`, 30000), await ex(`JSON.stringify(${S}.messages.slice(-2)).slice(0, 500)`));
      }
    } else {
      await sl(5000); out.稳定后 = mem(); out.堆MB = await ex('Math.round(performance.memory.usedJSHeapSize/1e6)');
      ok('启动只读当前这一个', (await ex(loaded)) <= 1, await ex(loaded));
      await ex('save(); 1'); await sl(1000);
      ok('只存设置时，对话文件一个都没动', JSON.stringify(snap()) === JSON.stringify(before));
      ok('列表里不带消息', !/"messages"/.test(fs.readFileSync(path.join(D, 'data.json'), 'utf8')));
      for (const id of ['s0000', 's0001', 's0002']) out['打开' + id + 'ms'] = await ex(`(() => { const t = performance.now(); openSession('${id}'); return Math.round(performance.now() - t); })()`);
      ok('内容和硬盘上一致', await ex(`JSON.stringify(findSession('s0002').messages)`) === JSON.stringify(JSON.parse(fs.readFileSync(file('s0002'), 'utf8'))));
      ok('上次没跑完的工具标记结束', await ex(`openSession('s0003'), findSession('s0003').messages.at(-1).blocks[1].status === 'err'`));
      out.开了四个 = mem();
      // 改了再放掉再读，改动要在
      await ex(`findSession('s0010').messages.push({ role: 'user', text: '新加的一句', ts: 9 }); save('s0010'); 1`);
      ok('没存好之前不放掉', (await ex(`msgStore.sweep(Date.now() + 1e9), !!msgStore.peek(findSession('s0010'))`)) === true);
      await sl(1200);
      const n = await ex('msgStore.sweep(Date.now() + 1e9)');
      ok('闲置的放掉，正开着的留着', n >= 4 && (await ex(loaded)) === 1, { n, l: await ex(loaded) });
      ok('放掉后再读，改动还在', await ex(`findSession('s0010').messages.at(-1).text === '新加的一句'`));
      // 存完立刻放掉再读（主进程可能还没写到盘上）
      ok('刚存完立刻重读，拿到的是新的', await ex(`(() => { const s = findSession('s0000'); s.messages.push({ role: 'user', text: '立刻重读', ts: 9 }); markDirty('s0000'); flushSave(); msgStore.st.get(s).arr = null; savedShape.delete('s0000'); return s.messages.at(-1).text === '立刻重读'; })()`));
      // 复制（编辑 / 回退另存用的就是它）
      ok('复制对话带着消息', await ex(`msgStore.sweep(Date.now() + 1e9), clone(findSession('s0005')).messages.length > 1`));
      // 正在回复的大对话：不反复整份重写；多一条消息马上存；结束后存全
      await ex(`live['s0000'] = { thinking: true, since: Date.now() }; window.__n = 0; window.__sp = savePayload; savePayload = (a) => { const r = __sp(a); if (r.msgs.s0000) __n++; return r; }; findSession('s0000').messages.push({ role: 'assistant', ts: 9, blocks: [{ type: 'text', text: '' }] }); markDirty('s0000'); 1`);
      const t0 = Date.now(); while (Date.now() - t0 < 7000) { await ex(`findSession('s0000').messages.at(-1).blocks[0].text += '字'; markDirty('s0000'); if (!saveTimer) saveTimer = setTimeout(flushSave, 400); 1`); await sl(150); }
      out.回复7秒整份写了几次 = await ex('__n');
      const want = await ex(`delete live['s0000'], save('s0000'), findSession('s0000').messages.at(-1).blocks[0].text.length`); await sl(1500);
      ok('回复中不反复重写', out.回复7秒整份写了几次 <= 1, out.回复7秒整份写了几次);
      ok('回复结束后存全了', JSON.parse(fs.readFileSync(file('s0000'), 'utf8')).at(-1).blocks[0].text.length === want);
      // 搜索
      await ex('msgStore.sweep(Date.now() + 1e9)');
      const t1 = Date.now(); await ex(`msgSearch.run('暗号葡萄'); 1`); await until('msgSearch.last && !msgSearch.last.building', 30000); out.搜全部ms = Date.now() - t1;
      ok('搜得到没读进来的对话', await ex(`msgSearch.last.hits.length === 1 && msgSearch.last.hits[0].sid === 's0005' && /葡萄/.test(msgSearch.last.hits[0].snip)`), await ex('JSON.stringify(msgSearch.last)'));
      ok('搜索不把对话读进界面', (await ex(loaded)) <= 2, await ex(loaded));
      // 坏文件
      fs.writeFileSync(file('s0100'), '[{"role":"user"');
      await ex(`findSession('s0100').messages.length; save('s0100'); 1`); await sl(1000);
      ok('坏文件不会被空内容盖掉', fs.readFileSync(file('s0100'), 'utf8') === '[{"role":"user"' && fs.existsSync(file('s0100') + '.broken'));
      out.最后 = mem();
    }
  } catch (e) { out.errors.push(String(e && e.stack || e).slice(0, 400)); }
  console.log('结果 ' + JSON.stringify(out, null, 1));
  app.exit(0);
};
