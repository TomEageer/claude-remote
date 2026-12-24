/* global api, data, live, currentId, dirtySids, savedShape, save, saveTimer, dropPhantoms, toast, lostMsg, recovering, termView */
'use strict';

// 对话的消息按需读：启动时只有对话列表，某个对话的 messages 第一次被用到时才从硬盘读进来，闲置几分钟后再放掉。
// 以前启动就把所有对话（几百 MB）全读进界面进程，内存太大会把界面撑崩、整个窗口变白。
//
// 别处照常写 s.messages 就行（它是个会自己去读的属性），不用管读没读。只有一条：
// 遍历「所有对话」的代码不要碰 s.messages，否则又会全读进来；用 msgStore.peek(s)，没读的返回 null。
const msgStore = {
  IDLE: 5 * 60 * 1000, // 多久没用到就放掉
  st: new WeakMap(), // 对话 -> { arr, at 上次用到的时间, bad 文件坏了 }

  // 把对话的 messages 换成按需读的；已经有内容的（新建、导入、复制出来的）内容留着
  wrap(s) {
    if (this.st.has(s)) return;
    const st = { arr: Array.isArray(s.messages) ? s.messages : null, at: Date.now(), bad: false };
    this.st.set(s, st);
    Object.defineProperty(s, 'messages', {
      enumerable: true, // 复制对话（JSON、展开）时要带上消息
      configurable: true,
      get: () => { st.at = Date.now(); if (!st.arr) this.read(s, st); return st.arr; },
      set: (v) => { st.at = Date.now(); st.arr = v; },
    });
  },
  peek(s) {
    const st = this.st.get(s);
    return st ? st.arr : s.messages || null;
  },

  read(s, st) {
    const r = api.loadMessages(s.id);
    st.arr = [];
    st.bad = !!r.error;
    if (r.bytes) {
      try { st.arr = JSON.parse(new TextDecoder().decode(r.bytes)); } catch (e) { st.bad = true; r.error = '文件内容坏了'; api.keepBroken(s.id); }
      if (!Array.isArray(st.arr)) st.arr = [];
    }
    if (st.bad) {
      console.error('读对话内容失败', s.id, r.error);
      setTimeout(() => toast(`「${s.title || '新对话'}」的内容没读出来：${r.error}。原文件没有动`, 6000), 0);
    }
    const m = st.arr;
    savedShape.set(s.id, { arr: m, len: m.length, last: m[m.length - 1], bytes: r.bytes ? r.bytes.length : 0, at: 0 });
    this.tidy(s);
  },
  // 读进来后整理一遍（老版本把消息直接写在 data.json 里的，启动时也走这里）
  tidy(s) {
    if (live[s.id]) return;
    // 上次异常退出时还在「回复中」的工具，标记为结束
    for (const x of s.messages) if (x.role === 'assistant') for (const b of x.blocks || []) { if (b.type === 'tool' && b.status === 'running') b.status = 'err'; if (b.perm && b.perm.state === 'pending') b.perm.state = 'expired'; }
    try { if (typeof dropPhantoms === 'function' && dropPhantoms(s)) save(s.id); } catch (e) { console.error('清理内部记录失败', e); }
  },

  // 能不能放掉：没在用、没在回复、改动都存好了、没有还在跑的东西
  idle(s, st, now) {
    if (!st.arr || st.bad || now - st.at < this.IDLE) return false;
    if (s.id === currentId || live[s.id] || s.demo || dirtySids.has(s.id) || (s.queue && s.queue.length) || (s.merged && s.merged.length)) return false;
    if (s.tmux && s.tmux.on) return false;
    if (typeof recovering !== 'undefined' && recovering.has(s.id)) return false;
    if (typeof termView !== 'undefined' && termView.holds(s.id)) return false;
    const m = st.arr;
    const shape = savedShape.get(s.id);
    if (!shape || shape.arr !== m || shape.len !== m.length || shape.last !== m[m.length - 1]) return false;
    return !m.some((x) => (x.tasks || []).some((t) => t.status === 'running'));
  },
  sweep(now = Date.now()) {
    if (!data || !data.sessions || saveTimer) return 0; // 还有没存的，下次再说
    let n = 0;
    for (const s of data.sessions) {
      const st = this.st.get(s);
      if (st && this.idle(s, st, now)) { st.arr = null; savedShape.delete(s.id); n++; }
    }
    return n;
  },
};
setInterval(() => msgStore.sweep(), 60 * 1000);
