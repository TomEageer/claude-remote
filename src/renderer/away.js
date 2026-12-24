/* global api, data, live, currentId, findSession, save, el, esc, icon, ORB_HTML, fmtDur, lostMsg, recovering, termView, tmuxUi, winHidden, remoteCtl,
   syncBeforeSend, scheduleLiveRender, renderAll, renderSidebar, renderTasksUi, renderQueue, openTasksPanel, sendMessage */
'use strict';

// 同一个对话正在别处回复（另一台电脑上的这个软件、服务器终端里的 claude）：这边也看得到。
// Claude Code 会把每个开着的会话是忙是闲登记在服务器上，隔几秒看一次；正开着的那个对话再跟着读最后一轮的内容和后台任务。
// 只看不管：停止、回答提问要在发起的那一边做
const away = {
  map: new Map(), // Claude 会话编号 -> { status, pid }，只有当前服务器的
  server: null,
  mineAt: {}, // 对话 -> 最近一次在这边回复的时间：刚结束时那个 Claude 还没退干净，别当成别处的
  tail: { sid: null, size: -1, next: 0, busy: false },
  polling: false,

  entry(s) {
    if (!s || !s.claudeId || !s.started || live[s.id] || s.pendingFork) return null;
    if (this.server !== data.currentServer || (s.serverId && s.serverId !== this.server)) return null;
    if (Date.now() - (this.mineAt[s.id] || 0) < 12000) return null;
    if (recovering.has(s.id) || (typeof tmuxUi !== 'undefined' && tmuxUi.on(s)) || (typeof termView !== 'undefined' && termView.holds(s.id))) return null;
    return this.map.get(s.claudeId) || null;
  },
  busy(s) {
    const e = this.entry(s);
    return !!e && e.status !== 'idle' && e.status !== 'unknown';
  },
  // 最后一条下面要不要画「正在别处回复」：在忙，或者说完了但还有后台任务在跑
  shows(s) {
    return this.busy(s) || (!!this.entry(s) && s.messages.some((m) => (m.tasks || []).some((t) => t.status === 'running')));
  },
  row(s, running) {
    const e = this.entry(s) || {};
    const at = this.tail.sid === s.id && this.tail.turnAt;
    const what = e.status === 'waiting' ? '另一台电脑或终端里的 Claude 在等你处理，请到那边操作' : this.busy(s) ? '另一台电脑或终端里的 Claude 正在回复' : '另一台电脑或终端里，后台任务还在跑';
    const row = el('div', 'thinking bg-wait away-row', `${ORB_HTML}<span>${what}${at && Date.now() - at > 1000 ? ' · 已用 ' + fmtDur(Date.now() - at) : ''}${running.length ? ` · 后台 ${running.length} 个运行中` : ''}</span>`);
    if (running.length) {
      const b = el('button', 'link-btn', '查看后台任务');
      b.onclick = () => openTasksPanel();
      row.appendChild(b);
    }
    return row;
  },

  // 把服务器上最后一轮合到这边最后一轮上。只在两边是同一轮、而且服务器上的更完整（或 force）时换。返回有没有改
  merge(s, h, force) {
    const [u, a] = h.messages;
    const ms = s.messages;
    let k = ms.length - 1;
    while (k >= 0 && ms[k].role !== 'user') k--;
    if (!u || u.role !== 'user' || k < 0 || (ms[k].text || '').trim() !== (u.text || '').trim()) return false;
    // 更早的回复里派出的任务：只更新状态
    const byId = new Map((h.tasks || []).map((t) => [t.id, t]));
    let n = 0;
    for (const m of ms) for (const t of m.tasks || []) {
      const x = byId.get(t.id);
      if (x && (x.status !== t.status || (x.progress || '') !== (t.progress || ''))) { Object.assign(t, { status: x.status, end: x.end, progress: x.progress, summary: x.summary || t.summary }); n++; }
    }
    if (!a || a.role !== 'assistant' || !a.blocks.length) return n > 0;
    let last = ms[ms.length - 1];
    if (last.role !== 'assistant') ms.push((last = { role: 'assistant', blocks: [], ts: h.turnAt || 0 }));
    const size = (m) => (m.blocks || []).reduce((c, b) => c + (b.type === 'text' ? (b.text || '').length : 1000), 0);
    const flat = (m) => JSON.stringify([m.blocks, m.tasks || []]);
    if (!(force ? size(a) >= size(last) : size(a) > size(last)) || flat(a) === flat(last)) return n > 0;
    last.blocks = a.blocks;
    if (a.tasks) last.tasks = a.tasks;
    if (a.anchor) { last.anchor = a.anchor; last.anchorSid = a.anchorSid; }
    if (a.doneAt) { last.doneAt = a.doneAt; last.dur = a.dur; }
    if (!last.ts && h.turnAt) last.ts = h.turnAt;
    delete last.error;
    return true;
  },

  async poll(now) {
    for (const id of Object.keys(live)) this.mineAt[id] = Date.now();
    if (this.polling || !data.currentServer) return;
    if (!now && winHidden && !(typeof remoteCtl !== 'undefined' && remoteCtl.state === 'on')) return;
    this.polling = true;
    const srv = data.currentServer;
    try {
      const r = await api.historyRunning().catch(() => null);
      if (!r || !r.ok || r.skip || srv !== data.currentServer) return;
      const before = JSON.stringify([...this.map].map(([k, v]) => k + v.status).sort());
      const was = (data.sessions || []).filter((s) => this.busy(s));
      this.server = srv;
      this.map = new Map(r.items.map((x) => [x.sid, x]));
      await this.follow();
      if (before !== JSON.stringify([...this.map].map(([k, v]) => k + v.status).sort())) { renderSidebar(); scheduleLiveRender(); }
      // 那边说完了：这边排着队的接着发
      for (const s of was) if (!this.busy(s) && !live[s.id] && s.queue && s.queue.length) {
        const q = s.queue.shift();
        save(s.id); renderQueue();
        sendMessage({ text: q.text, files: q.files, sid: s.id });
      }
    } finally { this.polling = false; }
  },

  // 正开着的对话：别处在忙就跟着读，停下来以后再读最后一次
  async follow() {
    const s = findSession(currentId);
    const t = this.tail;
    if (!s || !s.claudeId) return;
    if (t.sid !== s.id) this.tail = { sid: s.id, size: -1, next: 0, busy: false };
    const st = this.tail;
    const shows = this.shows(s);
    if (!shows && !st.busy) return;
    if (shows && Date.now() < st.next) return;
    const from = Date.now();
    const srv = s.serverId && s.serverId !== data.currentServer ? null : undefined;
    const h = srv === undefined ? await api.historyTail(s.claudeId, null).catch(() => null) : null;
    if (!h || !h.ok || findSession(s.id) !== s || live[s.id] || this.tail !== st) return;
    st.next = Date.now() + (Date.now() - from) * 5; // 记录越大读得越慢，隔得越久
    st.busy = shows;
    st.turnAt = h.turnAt;
    const users = s.messages.filter((m) => m.role === 'user').length;
    const text = (m) => ((m || {}).text || '').trim();
    if (h.users > users && text([...s.messages].reverse().find((m) => m.role === 'user')) !== text(h.messages[0])) {
      if (await syncBeforeSend(s)) return; // 那边开始了新的一轮：整份同步过来
    }
    if (this.merge(s, h, true)) { s.srvSize = h.size; s.updatedAt = Math.max(s.updatedAt || 0, h.mtime || 0); save(s.id); renderTasksUi(); }
    if (s.id === currentId) scheduleLiveRender();
  },
};
setInterval(() => away.poll(), 5000);
