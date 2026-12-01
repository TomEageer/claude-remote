// 验证「一轮结束后等后台安静再关闭输入」：用真实 Claude Code 跑，关闭规则与 src/main.js 的 maybeCloseInput 一致
const { spawn } = require('child_process');
const QUIET = 15000;
const p = spawn('claude', ['-p', '--model', 'haiku', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'bypassPermissions', '--no-session-persistence'], { cwd: '/tmp' });
const t0 = Date.now(), T = () => ((Date.now() - t0) / 1000).toFixed(1).padStart(5);
const run = { inputClosed: false, tasks: new Map(), lastTaskAt: 0, closeTimer: null };
const send = (txt) => { if (run.inputClosed) { console.log(T(), '!!! 发送失败：输入已关闭（会去排队）'); return false; } clearTimeout(run.closeTimer); p.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: txt } }) + '\n'); console.log(T(), '>>> 已写入：', txt.slice(0, 24)); return true; };
const maybeClose = () => {
  clearTimeout(run.closeTimer);
  const check = () => {
    if (run.inputClosed) return;
    if ([...run.tasks.values()].some((t) => t.running)) return;
    const q = Date.now() - run.lastTaskAt;
    if (q < QUIET) { run.closeTimer = setTimeout(check, QUIET - q + 50); return; }
    run.inputClosed = true; console.log(T(), '--- 后台安静，关闭输入'); p.stdin.end();
  };
  run.closeTimer = setTimeout(check, QUIET);
};
let buf = '', results = 0, agentDone = false;
p.stdout.on('data', (c) => {
  buf += c; let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    let d; try { d = JSON.parse(line); } catch { continue; }
    if (d.type === 'system' && /^task_/.test(d.subtype || '')) {
      run.lastTaskAt = Date.now();
      const t = run.tasks.get(d.task_id) || { running: true };
      const st = d.status || (d.patch && d.patch.status);
      if (st) t.running = !/^(completed|failed|stopped|killed|cancelled|canceled|error|done)$/i.test(st);
      else if (d.subtype === 'task_started' || d.subtype === 'task_progress') t.running = true;
      run.tasks.set(d.task_id, t);
      console.log(T(), 'task', d.subtype, d.task_id, st || '', d.task_type || '');
    }
    if (d.type === 'result') {
      results++; console.log(T(), `RESULT #${results}:`, String(d.result).slice(0, 50).replace(/\n/g, ' '));
      if (/AGENTDONE/.test(String(d.result))) agentDone = true;
      maybeClose();
      if (results === 1) setTimeout(() => send('顺便说一下 1+1 等于几？只回答数字。'), 2000);
    }
  }
});
p.on('close', (code) => { console.log(T(), `进程退出 code=${code}；子助手结果${agentDone ? '已回报' : '没回报'}；仍在跑的任务：${[...run.tasks].filter(([, t]) => t.running).length}`); process.exit(0); });
send('用 Agent 工具派一个 general-purpose 子助手，设置 run_in_background=true，model 用 haiku，任务是：用 Bash 运行 sleep 30，然后回答 AGENTDONE。派出后马上回复"已派出"并结束这一轮，不要等它。等子助手完成后，把它的回答原样告诉我。');
setTimeout(() => { console.log(T(), '超时'); p.kill(); }, 150000);
