/* global api, el, esc, icon, toast, fmtTime, data, save, uid, renderSidebar, openSession, showView, showMenu, pickFolder, shortPath, remoteInfo */
'use strict';

// 服务器上的历史会话：列出 Claude Code 在服务器上保存的会话，导入后可以接着聊
const historyView = {
  items: null,
  error: '',
  filter: '',
  busy: {},
  folder: '', // 只看这个文件夹（含子文件夹）里的会话；空 = 全部
  folders: [], // 上次读全部时统计出来的文件夹，给菜单用
  server: null,
  demo: null, // 功能介绍时用的演示数据：{ items, folders, load(id) }

  async open() {
    const v = document.querySelector('#view-history');
    if (!v.dataset.built) {
      v.innerHTML = `
        <div class="pl-wrap">
          <div class="pl-head">
            <div><h2>服务器上的会话</h2><p class="wsub">这里是服务器上 Claude Code 保存的所有会话，包括在终端里用过的。导入后能看到完整内容，也能接着聊。</p></div>
            <button class="icon-btn" id="hi-refresh" title="刷新">${icon('refresh')}</button>
          </div>
          <div class="hi-bar">
            <div class="search"><span class="ico">${icon('search')}</span><input id="hi-search" placeholder="搜索标题、内容或目录" /></div>
            <div class="hi-folder"><button class="btn" id="hi-folder">${icon('folder')}<span>全部文件夹</span>${icon('chevron')}</button><button class="icon-btn hidden" id="hi-folder-x" title="看全部文件夹">${icon('close')}</button></div>
            <button class="btn primary" id="hi-all">${icon('download')}<span>全部导入</span></button>
          </div>
          <div id="hi-list"></div>
        </div>`;
      v.querySelector('#hi-refresh').onclick = () => this.reload();
      v.querySelector('#hi-search').oninput = (e) => { this.filter = e.target.value.trim().toLowerCase(); this.render(); };
      v.querySelector('#hi-all').onclick = () => this.importAll();
      v.querySelector('#hi-folder').onclick = (e) => this.folderMenu(e);
      v.querySelector('#hi-folder-x').onclick = () => this.setFolder('');
      v.dataset.built = '1';
    }
    // 换了服务器：上一台的文件夹不适用
    if (this.server !== data.currentServer) { this.server = data.currentServer; this.folder = ''; this.folders = []; this.items = null; }
    else if (this.items) { this.render(); this.reload(true); return; } // 刚看过的列表先原样显示，后台悄悄刷新
    this.reload();
  },

  async reload(quiet) {
    if (!quiet) this.items = null;
    this.error = '';
    if (!quiet) this.render();
    if (this.demo) {
      // 功能介绍：不连服务器，用演示数据
      await new Promise((r) => setTimeout(r, 400));
      const f = this.folder;
      this.items = this.demo.items.filter((x) => !f || x.cwd === f || x.cwd.startsWith(f + '/'));
      if (!f) this.folders = this.demo.folders;
      return this.render();
    }
    const c = await api.connect();
    if (!c.ok) { if (quiet) return; this.error = '连接服务器失败：' + c.message; return this.render(); }
    const folder = this.folder;
    const r = await api.historyList(folder);
    if (folder !== this.folder) return; // 读的过程中又换了文件夹
    if (r.ok) {
      this.items = r.items;
      if (!folder) {
        this.adoptOrphans();
        // 每个文件夹有几个会话，按数量排，给「按文件夹看」菜单用
        const n = {};
        r.items.forEach((x) => { if (x.cwd) n[x.cwd] = (n[x.cwd] || 0) + 1; });
        this.folders = Object.entries(n).filter(([p]) => !/^\/(tmp|private|var\/folders)\//.test(p) && !/\/\.claude\//.test(p)).sort((a, b) => b[1] - a[1]);
      }
    } else if (quiet) return;
    else this.error = r.message;
    this.render();
  },

  short(p) {
    return typeof shortPath === 'function' ? shortPath(p, typeof remoteInfo !== 'undefined' ? remoteInfo.home : '') : p;
  },

  setFolder(p) {
    this.folder = p || '';
    const b = document.querySelector('#hi-folder');
    b.querySelector('span').textContent = this.folder ? this.short(this.folder) : '全部文件夹';
    b.title = this.folder ? `只看 ${this.folder} 和它下面子文件夹里的会话` : '';
    b.classList.toggle('on', !!this.folder);
    document.querySelector('#hi-folder-x').classList.toggle('hidden', !this.folder);
    this.reload();
  },

  folderMenu(e) {
    const r = e.currentTarget.getBoundingClientRect();
    const items = [
      { label: '按文件夹看（含子文件夹）' },
      { text: '全部文件夹', icon: 'chat', current: !this.folder, onClick: () => this.setFolder('') },
    ];
    if (this.folders.length) items.push('-');
    this.folders.slice(0, 15).forEach(([p, n]) => items.push({ text: this.short(p), desc: `${n} 个`, icon: 'folder', current: this.folder === p, onClick: () => this.setFolder(p) }));
    items.push('-', {
      text: '选择服务器上的文件夹…',
      icon: 'folder',
      onClick: async () => {
        const p = await pickFolder(this.folder || (typeof remoteInfo !== 'undefined' && remoteInfo.home) || '~');
        if (p) this.setFolder(p);
      },
    });
    showMenu(items, { clientX: r.left, clientY: r.bottom + 4 });
  },

  // 只看当前服务器上的对话（不同服务器的会话编号互不相干）
  imported(id) {
    return data.sessions.find((s) => s.claudeId === id && (!data.currentServer || s.serverId === data.currentServer));
  },

  // 以前的版本导入时没记服务器，侧栏按服务器过滤后就看不见了：编号能在这台服务器的列表里对上的，归回这台服务器
  adoptOrphans() {
    if (!data.currentServer) return;
    const ids = new Set((this.items || []).map((x) => x.id));
    let n = 0;
    for (const s of data.sessions) {
      if (!s.serverId && s.claudeId && ids.has(s.claudeId)) { s.serverId = data.currentServer; n++; }
    }
    if (n) {
      save();
      renderSidebar();
      toast(`找回了 ${n} 个之前导入但没显示出来的对话`, 4000);
    }
  },

  showAuto: false, // 后台程序自动发起的一次性会话，默认收起
  visible() {
    const f = this.filter;
    return (this.items || []).filter((x) => this.showAuto || !x.auto || this.imported(x.id)).filter((x) => !f || `${x.title} ${x.first} ${x.cwd}`.toLowerCase().includes(f));
  },

  render() {
    const box = document.querySelector('#hi-list');
    if (!box) return;
    if (this.error) { box.innerHTML = `<div class="fm-empty err">${esc(this.error)}</div>`; return; }
    if (!this.items) { box.innerHTML = '<div class="fm-empty"><span class="spin"></span><span>正在读取服务器上的会话…</span></div>'; return; }
    const list = this.visible();
    const left = list.filter((x) => !this.imported(x.id)).length;
    const all = document.querySelector('#hi-all');
    all.disabled = !left;
    all.querySelector('span').textContent = left ? `全部导入（${left}）` : '都已导入';
    box.innerHTML = '';
    this.renderAuto();
    if (!list.length) { box.innerHTML = `<div class="fm-empty">${this.items.length ? '没有匹配的会话' : this.folder ? `「${esc(this.short(this.folder))}」和它的子文件夹里没有 Claude Code 会话` : '服务器上还没有 Claude Code 会话'}</div>`; return; }
    for (const x of list) {
      const done = this.imported(x.id);
      const c = el('div', 'pl-card hi-card');
      const title = (x.title || x.first || '（没有内容）').replace(/\s+/g, ' ');
      c.innerHTML = `
        <div class="pl-ico">${icon('chat')}</div>
        <div class="pl-main">
          <div class="pl-name hi-title">${esc(title.slice(0, 80))}</div>
          ${x.title && x.first ? `<div class="pl-desc hi-first">${esc(x.first.replace(/\s+/g, ' ').slice(0, 120))}</div>` : ''}
          <div class="hi-meta"><span class="mono">${esc(x.cwd || x.project)}</span><span>${fmtTime(x.mtime)}</span><span>${x.prompts} 问 · ${x.replies} 答</span></div>
        </div>
        <div class="pl-act"></div>`;
      const act = c.querySelector('.pl-act');
      if (this.busy[x.id]) act.innerHTML = '<span class="spin"></span>';
      else if (done) {
        const b = el('button', 'btn', '打开');
        b.onclick = () => openSession(done.id);
        act.appendChild(b);
      } else {
        const b = el('button', 'btn primary', '导入');
        b.onclick = () => this.importOne(x); // 导入后留在这一页，可以接着导下一个；这一行的按钮变成「打开」
        act.appendChild(b);
      }
      box.appendChild(c);
    }
  },

  // 「收起了 N 个后台程序的会话」那一行
  renderAuto() {
    const box = document.querySelector('#hi-list');
    const n = (this.items || []).filter((x) => x.auto && !this.imported(x.id)).length;
    if (!n) return;
    const row = el('div', 'hi-auto', `<span>${this.showAuto ? '包含' : '已收起'} ${n >= 300 ? '最近 300' : n} 个后台程序自动发起的会话</span>`);
    row.title = '定时任务、机器人派出去的一次性会话，不是人聊的';
    const b = el('button', 'link-btn', this.showAuto ? '收起' : '显示');
    b.onclick = () => { this.showAuto = !this.showAuto; this.render(); };
    row.appendChild(b);
    box.appendChild(row);
  },

  groupId() {
    let g = data.groups.find((x) => x.name === '服务器上的会话' && (!x.serverId || x.serverId === data.currentServer));
    if (!g) {
      g = { id: uid(), name: '服务器上的会话', collapsed: false, createdAt: Date.now(), serverId: data.currentServer || null };
      data.groups.push(g);
    }
    return g.id;
  },

  async importOne(x, quiet) {
    if (this.imported(x.id)) return this.imported(x.id);
    this.busy[x.id] = true;
    this.render();
    const r = this.demo ? (await new Promise((res) => setTimeout(res, 500)), this.demo.load(x.id)) : await api.historyLoad(x.id);
    delete this.busy[x.id];
    if (!r.ok) { toast(`导入失败：${r.message}`, 5000); this.render(); return null; }
    const s = {
      id: uid(),
      title: (r.title || x.title || x.first || '服务器会话').replace(/\s+/g, ' ').slice(0, 40),
      groupId: this.demo ? null : this.groupId(),
      createdAt: x.mtime,
      updatedAt: r.mtime || x.mtime,
      started: true,
      claudeId: r.id,
      cwd: r.cwd || x.cwd || null,
      serverId: data.currentServer || null,
      imported: true,
      // 接着聊时用它在终端里原来的模型（记录里最后一条回复用的），不是「新对话默认」
      model: /^claude-[a-z0-9.\-]+$/i.test(r.model || '') && typeof with1m === 'function' ? with1m(r.model) : '',
      messages: r.messages,
    };
    if (this.demo) s.demo = true; // 功能介绍的演示会话，介绍结束自动删
    data.sessions.push(s);
    save();
    renderSidebar();
    this.render();
    if (!quiet) toast(`已导入「${s.title}」`);
    return s;
  },

  async importAll() {
    const todo = this.visible().filter((x) => !this.imported(x.id));
    let n = 0;
    for (const x of todo) if (await this.importOne(x, true)) n++;
    toast(`已导入 ${n} 个会话，放在「服务器上的会话」分组里`, 4000);
  },
};

// 连上一台服务器时：还有没记服务器的老对话，就悄悄读一次这台的会话列表，把对得上的归回来
async function adoptOrphansQuietly() {
  if (!data.currentServer || !data.sessions.some((s) => !s.serverId && s.claudeId)) return;
  const server = data.currentServer;
  const r = await api.historyList();
  if (!r.ok || server !== data.currentServer) return;
  historyView.items = r.items;
  historyView.adoptOrphans();
}

// 已有会话：从服务器重新载入（比如在终端里接着聊过）
async function reloadFromServer(sid) {
  const s = data.sessions.find((x) => x.id === sid);
  if (!s || !s.claudeId) return;
  const r = await api.historyLoad(s.claudeId);
  if (!r.ok) return toast(`载入失败：${r.message}`, 5000);
  s.messages = r.messages;
  s.cwd = s.cwd || r.cwd || null;
  s.updatedAt = Math.max(s.updatedAt || 0, r.mtime || 0);
  save();
  if (typeof openSession === 'function') openSession(s.id);
  toast(`已载入服务器上的最新内容（${r.messages.length} 条消息）`);
}

// 发消息前、打开对话时：这个对话有没有在别处（终端、别的电脑、手机）接着聊过。
// 先比会话记录文件的大小（和上次这边看到的一样就什么都不做，很快）；变了再读一遍，服务器上的轮数比这边多就先同步过来再发，
// 免得这边照着旧内容接着聊。返回 true 表示同步了新内容
const srvOf = (s) => { const srv = s.serverId && (data.servers || []).find((x) => x.id === s.serverId); return srv && srv.id !== data.currentServer && typeof pickServer === 'function' ? pickServer(srv) : null; };
async function noteServerState(sid) {
  const s = data.sessions.find((x) => x.id === sid);
  if (!s || !s.claudeId || !s.started) return;
  const r = await api.historyStat(s.claudeId, srvOf(s)).catch(() => null);
  if (r && r.ok && r.model && (!s.model || s.model === 'default') && !(s.lastInit && s.lastInit.model) && typeof with1m === 'function') s.model = with1m(r.model);
  if (r && r.ok && r.size) { s.srvSize = r.size; save(sid); }
}
async function syncBeforeSend(s) {
  if (!s || !s.claudeId || !s.started || s.pendingFork || s._syncing) return false;
  if (typeof tmuxUi !== 'undefined' && tmuxUi.on(s)) return false; // tmux 模式本来就是实时同步的
  if (typeof termView !== 'undefined' && termView.holds(s.id)) return false; // 终端还开着：由终端那边同步
  if (lostMsg(s)) return false; // 断线那一轮正在取回，归 recoverLost 管
  s._syncing = true;
  try {
    const st = await Promise.race([api.historyStat(s.claudeId, srvOf(s)).catch(() => null), new Promise((r) => setTimeout(() => r(null), 6000))]);
    if (st && st.ok && st.model && (!s.model || s.model === 'default') && !(s.lastInit && s.lastInit.model) && typeof with1m === 'function') s.model = with1m(st.model);
    if (!st || !st.ok || !st.size || st.size === s.srvSize) return false;
    const h = await Promise.race([api.historyLoad(s.claudeId, srvOf(s)).catch(() => null), new Promise((r) => setTimeout(() => r(null), 15000))]);
    s.srvSize = st.size;
    if (!h || !h.ok) return false;
    const users = (list) => list.filter((m) => m.role === 'user').length;
    if (users(h.messages) <= users(s.messages)) {
      // 没有新的一轮，但终端里可能刚写了回顾（离开一会儿后才有）：补到最后一条回复上
      const a = h.messages[h.messages.length - 1], b = s.messages[s.messages.length - 1];
      if (!live[s.id] && users(h.messages) === users(s.messages) && a && b && a.role === 'assistant' && b.role === 'assistant' && a.recap && a.recap !== b.recap) {
        b.recap = a.recap;
        if (s.id === currentId && typeof renderAll === 'function') renderAll();
      }
      // 同一轮，但上次看到的只是一半（那时别处还没回复完）：换成完整的
      else if (!live[s.id] && away.merge(s, { ...h, messages: h.messages.slice(h.messages.map((m) => m.role).lastIndexOf('user')) }) && s.id === currentId) renderAll();
      save(s.id);
      return false;
    }
    // 核对的这会儿你已经发了新消息（或者等不及先发了）：不能再拿服务器上的旧内容盖掉刚发的这条
    if (live[s.id] || s._noSync) return false;
    const more = users(h.messages) - users(s.messages);
    s.messages = h.messages;
    s.updatedAt = Math.max(s.updatedAt || 0, h.mtime || 0);
    save(s.id);
    if (s.id === currentId && typeof renderAll === 'function') renderAll();
    toast(`这个对话在别处又聊了 ${more} 轮，已先同步最新内容`, 5000);
    return true;
  } finally { delete s._syncing; }
}

// ---------- 断线后取回 ----------
// 回复到一半连接断了：服务器上的 Claude 会接着干完并写进记录。隔一会儿看一次，记录变长了就取回来，
// 直到它的进程结束、记录也不再变
const lostMsg = (s) => { const m = s && s.messages && s.messages[s.messages.length - 1]; return m && m.lost ? m : null; };
const recovering = new Map(); // 对话 → { busy: 服务器上确认还在跑 }
function recoverLost(s) {
  const last = lostMsg(s);
  if (!last || recovering.has(s.id)) return;
  const st = { busy: false, size: -1, same: 0, miss: 0, got: false, from: Date.now() };
  recovering.set(s.id, st);
  const again = (ms) => setTimeout(tick, ms);
  const paint = () => { save(s.id); if (s.id === currentId && !live[s.id]) renderAll(); };
  const done = () => {
    recovering.delete(s.id);
    delete last.lost;
    delete last.lostPid;
    if (st.got) { delete last.error; toast(`「${s.title}」断线时没收完的回复，已从服务器取回`, 5000); }
    else last.error = '和服务器的连接断了，这一轮没能取回来。网络恢复后可以右键这个对话选「从服务器重新载入」，或者重新发一次。';
    paint();
    if (typeof runFinished === 'function') runFinished(s, last);
    if (s.queue && s.queue.length) { const next = s.queue.shift(); save(s.id); renderQueue(); sendMessage({ text: next.text, files: next.files, sid: s.id }); }
  };
  async function tick() {
    if (findSession(s.id) !== s || lostMsg(s) !== last || live[s.id]) { recovering.delete(s.id); return; }
    const r = await api.historyAlive(s.claudeId, last.lostPid, srvOf(s)).catch(() => null);
    if (!r || !r.ok) { if (++st.miss > 40) return done(); return again(15000); }
    st.miss = 0;
    st.busy = r.running;
    if (r.size !== st.size) {
      const h = await api.historyLoad(s.claudeId, srvOf(s)).catch(() => null);
      if (!h || !h.ok) return again(10000);
      if (lostMsg(s) !== last || live[s.id]) { recovering.delete(s.id); return; }
      st.size = r.size;
      st.same = 0;
      const lastUser = (l) => [...l].reverse().find((m) => m.role === 'user');
      const mine = lastUser(s.messages), theirs = lastUser(h.messages), reply = h.messages[h.messages.length - 1];
      // 只换断线那一条回复的内容，前面的（缩略图、用量、产物卡片）原样留着；对不上是同一轮就不动
      if (mine && theirs && (mine.text || '').trim() === (theirs.text || '').trim() && reply.role === 'assistant' && reply.blocks.length) {
        last.blocks = reply.blocks;
        if (reply.anchor) { last.anchor = reply.anchor; last.anchorSid = reply.anchorSid; }
        st.got = true;
        s.srvSize = r.size;
      }
      last.error = r.running ? '和服务器的连接断过，服务器上的 Claude 还在接着干，新内容会自动取回来' : '和服务器的连接断了，正在从服务器取回这一轮的内容…';
      paint();
    } else st.same++;
    if (!r.running && st.same >= 1) return done();
    if (Date.now() - st.from > 6 * 3600 * 1000) return done();
    again(!r.running ? 3000 : st.same > 20 ? 60000 : 10000);
  }
  again(1500);
}

// 以前从服务器导入时混进来的内部记录（后台任务通知、打断标记、压缩摘要）：从本地对话里清掉，前后两段回复接起来
const PHANTOM_RE = /^\s*(?:\[Request interrupted by user[^\]\n]*\]|(?:<task-notification>[\s\S]*?<\/task-notification>\s*)+|This session is being continued from a previous conversation that ran out of context\.[\s\S]*)\s*$/;
// 从服务器导入的消息没有时间（ts 是 0），在这边亲手发的都有：只清导入来的，你自己粘贴发出去的不动
const isPhantom = (m) => m.role === 'user' && !m.ts && !(m.files || []).length && PHANTOM_RE.test(m.text || '');
function dropPhantoms(s) {
  if (!Array.isArray(s.messages) || !s.messages.some(isPhantom)) return 0;
  const out = [];
  let n = 0;
  for (const m of s.messages) {
    if (isPhantom(m)) { n++; continue; }
    const p = out[out.length - 1];
    if (n && m.role === 'assistant' && p && p.role === 'assistant') out[out.length - 1] = { ...p, ...m, blocks: [...(p.blocks || []), ...(m.blocks || [])], tasks: [...(p.tasks || []), ...(m.tasks || [])], outputs: [...(p.outputs || []), ...(m.outputs || [])] };
    else out.push(m);
  }
  s.messages = out;
  return n;
}

document.querySelector('#btn-history').onclick = () => showView('history');

// 列表里的名字跟服务器同步：在终端里 /rename 过的用那个名字（覆盖本地）；没手动改过名的跟 Claude Code 的自动标题走。
// 连上服务器、回到软件时各做一次（一分钟内最多一次）
let titlesSyncedAt = 0;
async function syncTitlesFromServer(force) {
  if (!force && Date.now() - titlesSyncedAt < 60000) return;
  titlesSyncedAt = Date.now();
  const server = data.currentServer;
  const list = data.sessions.filter((s) => s.started && s.claudeId && (!server || s.serverId === server)).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 300);
  if (!list.length) return;
  const r = await api.historyTitles(list.map((s) => s.claudeId));
  if (!r.ok || server !== data.currentServer) return;
  let n = 0;
  for (const s of list) {
    const t = r.titles[s.claudeId];
    if (!t) continue;
    if (t.custom && t.custom !== s.title) { s.title = t.custom.slice(0, 60); s.titleLocked = true; n++; }
    else if (!t.custom && t.ai && !s.titleLocked && t.ai !== s.title) { s.title = t.ai.slice(0, 60); n++; }
  }
  if (n) {
    save();
    renderSidebar();
    if (typeof renderTitle === 'function') renderTitle();
  }
}
window.addEventListener('focus', () => syncTitlesFromServer(false));
