'use strict';
// 搜索用：在单独的线程里读对话文件，只抽出文字（你说的话和 Claude 回复的文字），不占主进程和界面的时间、内存
const fs = require('fs');
const { parentPort } = require('worker_threads');

parentPort.on('message', ({ id, files }) => {
  const out = {};
  for (const [sid, file] of files) {
    try {
      const items = [];
      JSON.parse(fs.readFileSync(file, 'utf8')).forEach((m, i) => {
        let t = m.text || '';
        for (const b of m.blocks || []) if (b.type === 'text' && b.text) t += (t ? '\n' : '') + b.text;
        if (t) items.push({ i, t });
      });
      out[sid] = items;
    } catch (_) { out[sid] = []; }
  }
  parentPort.postMessage({ id, out });
});
