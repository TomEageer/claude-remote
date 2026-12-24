/* global api, data, save, el, esc, icon, toast, findSession, currentId, live, pickServer, renderAll, renderTitle, renderSidebar, side, modelOf, with1m, tmuxUi, Terminal, FitAddon, $ */
'use strict';

// 对话页的「终端」视图：整块换成真正的终端，黑底白字，和在服务器上敲命令看到的一样。
//   tmux 模式：接进这个对话的 tmux 窗口（和聊天是同一个 Claude，两边同步）；
//   普通模式：在服务器上直接开一个交互式 Claude，接着这个对话；切回聊天时它退出，终端里聊的内容同步回聊天记录
const termView = {
  wants: new Set(), // 想看终端的对话（切到别的对话再回来还是终端）
  cur: null, // 正挂着的终端 { sid, mode, id, term, fit, off, n0, base, closed, box }
  // 切回聊天、切到别的对话时不关终端，只是藏起来，再切回来立刻就能看，不用重新启动 Claude。
  // 每个终端占服务器一条通道，最多留 3 个，半小时没看的也关掉
  kept: new Map(),
  KEEP: 3,
  holds(sid) { const c = this.cur && this.cur.sid === sid ? this.cur : this.kept.get(sid); return !!c && c.mode === 'claude' && c.id !== null && !c.closed; },

  mode(s) { return typeof tmuxUi !== 'undefined' && tmuxUi.on(s) ? 'tmux' : 'claude'; },

  // 标题栏的「聊天 / 终端」切换
  renderSwitch() {
    const box = $('#view-switch');
    const s = findSession(currentId);
    if (!s) { box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    const on = this.wants.has(s.id);
    box.querySelectorAll('button').forEach((b) => b.classList.toggle('on', (b.dataset.v === 'term') === on));
  },
  async set(sid, on) {
    const s = findSession(sid);
    if (!s) return;
    if (on && this.mode(s) === 'claude' && live[sid]) return toast('这一轮还在回复，等它结束再切到终端', 4000);
    if (on) this.wants.add(sid); else this.wants.delete(sid);
    await this.sync();
  },

  // 按当前对话挂上 / 撤下终端
  async sync() {
    this.renderSwitch();
    const sid = currentId;
    const want = sid && this.wants.has(sid);
    const cur = this.cur;
    if (cur && (cur.sid !== sid || !want)) this.park(cur);
    for (const [k, c] of [...this.kept]) if (!findSession(k)) { this.kept.delete(k); this.dispose(c); }
    $('#main').classList.toggle('term-mode', !!want);
    if (want && !this.cur && !this.show(sid)) await this.mount(sid);
  },

  // 藏起来：Claude 接着跑，把终端里新聊的同步到聊天记录
  park(cur) {
    this.cur = null;
    if (cur.id === null || cur.closed) { this.kill(cur); return; }
    cur.box.classList.add('hidden');
    this.kept.set(cur.sid, cur);
    clearTimeout(cur.idle);
    cur.idle = setTimeout(() => { if (this.kept.get(cur.sid) === cur) this.kill(cur); }, 30 * 60 * 1000);
    if (cur.mode === 'claude') this.pullBack(cur);
    while (this.kept.size > this.KEEP) this.kill(this.kept.values().next().value);
  },
  show(sid) {
    const c = this.kept.get(sid);
    if (!c) return false;
    this.kept.delete(sid);
    clearTimeout(c.idle);
    if (c.closed) { this.kill(c); return false; }
    this.cur = c;
    c.box.classList.remove('hidden');
    try { c.fit.fit(); } catch (_) {}
    c.term.focus();
    return true;
  },
  // 真的关掉：终端里的 Claude 退出，内容同步回来
  async kill(cur) {
    if (this.kept.get(cur.sid) === cur) this.kept.delete(cur.sid);
    this.dispose(cur);
    if (cur.mode === 'claude' && cur.id !== null) { await new Promise((r) => setTimeout(r, 600)); await this.pullBack(cur); } // 等 Claude 退出时把最后几行写完
  },
  // 聊天这边要发消息：两个 Claude 不能同时写一个对话，先关终端。终端里正在回复就先问。返回 false = 先不发
  async release(sid, quiet) {
    const c = this.cur && this.cur.sid === sid ? this.cur : this.kept.get(sid);
    if (!c) return true;
    // Claude 回复时画面一直在动；刚刚还有输出就当它在忙
    if (Date.now() - (c.lastOut || 0) < 1500) {
      if (quiet) { toast('终端里的 Claude 还在回复这个对话，这条没有发出去', 5000); return false; }
      if (!(await confirmModal('终端里的 Claude 还在回复', '现在从聊天发消息，会打断终端里这一轮。要打断它吗？', '打断并发送'))) return false;
    }
    if (this.cur === c) { this.cur = null; this.wants.delete(sid); $('#main').classList.remove('term-mode'); this.renderSwitch(); }
    await this.kill(c);
    return true;
  },

  loadXterm() {
    if (this._xt) return this._xt;
    const add = (tag, attrs) => new Promise((ok, bad) => { const n = document.createElement(tag); Object.assign(n, attrs); n.onload = ok; n.onerror = () => bad(new Error('终端组件加载失败')); document.head.appendChild(n); });
    this._xt = Promise.all([add('link', { rel: 'stylesheet', href: 'vendor/xterm.css' }), add('script', { src: 'vendor/xterm.js' })]).then(() => add('script', { src: 'vendor/xterm-fit.js' }));
    this._xt.catch(() => { this._xt = null; });
    return this._xt;
  },

  async mount(sid) {
    const s = findSession(sid);
    if (!s) return;
    const mode = this.mode(s);
    const box = el('div', 'tv-wrap');
    $('#term-view').appendChild(box);
    box.innerHTML = `<div class="tv-head">${icon('terminal')}<span class="tv-what"></span><span class="tv-st">连接中…</span><span class="tv-sp"></span><span class="tv-hint"></span></div><div class="tv-body"></div>`;
    box.querySelector('.tv-what').textContent = mode === 'tmux' ? `tmux ${s.tmux.session}:${s.tmux.window}` : 'claude（接着这个对话）';
    box.querySelector('.tv-hint').textContent = mode === 'tmux' ? '这就是 tmux 窗口本身，和聊天是同一个 Claude；切回聊天不影响它运行' : '这是服务器上的交互式 Claude；切回「聊天」它不会退出，这里聊的内容会同步到聊天记录';
    const st = box.querySelector('.tv-st');
    const cur = { sid, mode, id: null, term: null, fit: null, off: null, n0: 0, base: s.messages.length, closed: false, box };
    this.cur = cur;
    try { await this.loadXterm(); } catch (e) { st.textContent = e.message; st.classList.add('off'); return; }
    if (this.cur !== cur) return;
    const term = new Terminal({ fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--mono') || 'Menlo, monospace', fontSize: 13, cursorBlink: true, scrollback: 3000, theme: { background: '#141416', foreground: '#e6e6e6', cursor: '#e6e6e6', selectionBackground: '#4a4a55' } });
    const fit = new FitAddon.FitAddon();
    term.loadAddon(fit);
    term.open(box.querySelector('.tv-body'));
    cur.term = term;
    cur.fit = fit;
    try { fit.fit(); } catch (_) {}
    cur.onResize = () => { if (!box.offsetParent) return; try { fit.fit(); } catch (_) {} };
    window.addEventListener('resize', cur.onResize);
    cur.ro = new ResizeObserver(() => requestAnimationFrame(cur.onResize));
    cur.ro.observe(box);
    const pending = [];
    cur.off = this.onTerm((p) => {
      if (cur.id === null) { pending.push(p); return; }
      if (p.id !== cur.id) return;
      if (p.data) { cur.lastOut = Date.now(); term.write(p.data); }
      if (p.exit) this.ended(cur);
    });
    // 普通模式：先记下服务器上已有多少条消息，切回聊天时把多出来的补进聊天记录
    if (mode === 'claude' && s.started) {
      const h = await api.historyLoad(s.claudeId, this.srvOf(s)).catch(() => null);
      cur.n0 = h && h.ok ? h.messages.length : 0;
      cur.base = s.messages.length;
    }
    if (this.cur !== cur) return;
    const r = await api.tmuxTermOpen({
      mode,
      sessionId: sid,
      server: this.srvOf(s),
      tmux: s.tmux ? { session: s.tmux.session, window: s.tmux.window, socket: s.tmux.socket || '' } : null,
      cwd: s.cwd || null,
      claudeId: s.claudeId || s.id,
      model: s.model ? with1m(s.model) : modelOf(s),
      perm: typeof side !== 'undefined' ? side.permOf(s) : 'auto',
      rows: term.rows,
      cols: term.cols,
    });
    if (this.cur !== cur) { if (r.ok) api.tmuxTermClose(r.id); return; } // 还没连上就切走了
    if (!r.ok) { st.textContent = '打不开'; st.classList.add('off'); term.write('\x1b[31m' + r.message + '\x1b[0m\r\n'); return; }
    cur.id = r.id;
    if (mode === 'claude' && !s.started) { s.started = true; save(); }
    st.textContent = '已连接';
    for (const p of pending.splice(0)) if (p.id === cur.id && p.data) term.write(p.data);
    term.onData((d) => api.tmuxTermInput(cur.id, d));
    term.onResize(({ rows, cols }) => api.tmuxTermResize(cur.id, rows, cols));
    term.focus();
  },

  // 终端那头结束了（Claude 退出、连接断了）
  ended(cur) {
    if (cur.closed) return;
    cur.closed = true;
    const st = cur.box.querySelector('.tv-st');
    if (st) { st.textContent = '已结束'; st.classList.add('off'); }
    if (cur.term) cur.term.write(cur.mode === 'tmux' ? '\r\n\x1b[90m[和 tmux 窗口的连接断开了：切回聊天再切回来就能重新接上]\x1b[0m\r\n' : '\r\n\x1b[90m[Claude 已退出：切回「聊天」会同步这里的内容]\x1b[0m\r\n');
  },

  dispose(cur) {
    clearTimeout(cur.idle);
    if (cur.id !== null) api.tmuxTermClose(cur.id);
    if (cur.off) cur.off();
    if (cur.onResize) window.removeEventListener('resize', cur.onResize);
    if (cur.ro) cur.ro.disconnect();
    if (cur.term) cur.term.dispose();
    cur.box.remove();
  },

  srvOf(s) {
    const srv = s.serverId && (data.servers || []).find((x) => x.id === s.serverId);
    return srv && srv.id !== data.currentServer ? pickServer(srv) : null;
  },
  // 普通模式：终端里聊的内容同步回聊天记录（服务器上的记录比打开终端前多出来的部分）
  // 终端开着的时候聊天这边不会有新消息，所以每次都从打开终端那一刻起整段重放，同步几次都不会重复
  async pullBack(cur) {
    const s = findSession(cur.sid);
    if (!s || !s.claudeId) return;
    const h = await api.historyLoad(s.claudeId, this.srvOf(s)).catch(() => null);
    if (!h || !h.ok || live[s.id]) return;
    const add = h.messages.slice(cur.n0).map((m) => ({ ...m, ts: Date.now(), fromTerminal: m.role === 'user' ? true : undefined }));
    const old = s.messages.slice(cur.base);
    const text = (l) => JSON.stringify(l.map((m) => [m.role, m.text || '', (m.blocks || []).map((b) => b.text || b.id)]));
    if (!add.length || text(add) === text(old)) return;
    s.messages.splice(cur.base, old.length, ...add);
    s.updatedAt = Date.now();
    save(s.id);
    if (s.id === currentId) renderAll(); else renderSidebar();
    const n = add.filter((m) => m.role === 'user').length - old.filter((m) => m.role === 'user').length;
    if (n > 0) toast(`已把终端里的 ${n} 轮对话同步到聊天记录`);
  },

  // 终端数据：主进程只发一路，这里按终端分发
  onTerm(cb) {
    if (!this._subs) { this._subs = new Set(); api.onTmuxTerm((p) => { for (const f of this._subs) f(p); }); }
    this._subs.add(cb);
    return () => this._subs.delete(cb);
  },
};

document.querySelectorAll('#view-switch button').forEach((b) => { b.onclick = () => termView.set(currentId, b.dataset.v === 'term'); });
// 终端里要用 Esc、Cmd+F 这些键：不让软件别处的快捷键接到
document.querySelector('#term-view').addEventListener('keydown', (e) => e.stopPropagation());
