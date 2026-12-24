/* global api, el, esc, icon, toast, modal, confirmModal, serverLabel, pickServer, data, refreshAccount */
'use strict';

// 「管理服务器 → 登录凭证」：看这台服务器上 Claude 用的是哪个登录、存在哪、什么时候到期，也在这里更新。
// 凭证内容只在窗口开着时留在内存里，不写进 data
const credsUi = (() => {
  const day = (t) => { const d = new Date(t); return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`; };
  const when = (t) => {
    const d = new Date(t);
    const hm = d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
    return d.toDateString() === new Date().toDateString() ? `今天 ${hm}` : `${day(t)} ${hm}`;
  };
  const mask = (k) => k.slice(0, 13) + '••••••••••••' + k.slice(-4);
  const PLAN = { ultra: 'Ultra', max: 'Max', pro: 'Pro', team: 'Team', enterprise: 'Enterprise' };

  function headline(d, local) {
    const term = local ? '这台电脑的终端' : '你自己登录服务器';
    if (d.use === 'api') return ['API Key', '按用量付费' + (d.token || d.login ? '；有 API Key 时，下面的长期令牌和账号登录都不会被用到' : '')];
    if (d.use === 'token') {
      if (d.login && !d.login.dead) return ['长期令牌', d.term ? '两种都在时优先用长期令牌，/login 的登录不会被用到' : `软件用长期令牌；${term}里敲 claude 用的是 /login 的登录`];
      return ['长期令牌', d.term ? '软件和终端用的是同一个' : d.term === false ? `只有软件在用；${local ? '在终端里' : '你自己登录服务器'}敲 claude 会提示没登录` : ''];
    }
    if (d.use === 'login') return ['账号登录', '软件和终端用的是同一个'];
    if (d.login && d.login.locked) return ['', '这台 Mac 在终端里登录过，但系统不让远程连接读取，所以软件用不了那个登录。请在下面生成一个长期令牌'];
    if (d.login) return ['登录掉了', '/login 的登录已经结束，也没有设长期令牌。重新登录，或者粘贴一个令牌'];
    return ['没有登录', '没找到任何登录信息'];
  }

  function open(s) {
    const local = s.mode === 'local';
    const srv = { port: 22, proxy: '', bindDirect: false, vpn: null, ...pickServer(s) };
    const box = el('div', 'cred');
    let d = null;
    let shown = {};
    let ed = null;     // { id, mode: 'paste' | 'auth' }
    let busy = false;  // 正在保存 / 登录：按钮先不让再点
    let gone = false;

    const load = async () => {
      if (!d) box.innerHTML = '<div class="thinking"><span class="spin"></span><span>正在读取…</span></div>';
      const r = await api.credsRead(srv);
      if (gone) return false;
      if (!r.ok) {
        d = null;
        box.innerHTML = `<div class="err-box">${icon('alert')}<span>${esc(r.message)}</span></div>`;
        const b = el('button', 'btn', '重新读取');
        b.onclick = load;
        box.appendChild(b);
        return false;
      }
      d = r;
      draw();
      return true;
    };
    const changed = async (text, ms) => {
      ed = null;
      shown = {};
      await load();
      toast(text, ms);
      if (s.id === data.currentServer) refreshAccount();
    };

    const rows = (list) => `<div class="cred-i">${list.filter(([, v]) => v).map(([k, v, mono]) => `<span>${k}</span><div class="${mono ? 'mono' : ''}">${esc(v)}</div>`).join('')}</div>`;
    const keyRow = (id, k) => `<div class="cred-k"><code>${esc(shown[id] ? k : mask(k))}</code><button class="btn" data-a="show" data-id="${id}">${shown[id] ? '隐藏' : '显示'}</button><button class="btn" data-a="copy" data-id="${id}">复制</button></div>`;
    const btn = (a, id, text, cls = '') => `<button class="btn ${cls}" data-a="${a}" data-id="${id}">${text}</button>`;
    const editor = (id) => {
      if (!ed || ed.id !== id) return '';
      if (ed.mode === 'paste') return `<div class="cred-ed"><textarea spellcheck="false" placeholder="${id === 'api' ? '粘贴 sk-ant-api 开头的 Key' : '粘贴 sk-ant-oat 开头的令牌'}"></textarea><div class="cred-r">${btn('save', id, '保存并测试', 'primary')}${btn('cancel', id, '取消')}<span class="cred-msg"></span></div>${id === 'token' && d.token && !d.windows ? `<div class="cred-none">也可以 <a href="#" data-a="auth" data-id="token">重新生成一个</a></div>` : ''}</div>`;
      return `<div class="cred-ed"><div class="cred-none">在打开的网页里登录，然后把网页上显示的授权码粘贴到这里。网页没打开？<a href="#" data-a="url" data-id="${id}">复制链接</a></div><input spellcheck="false" placeholder="授权码"><div class="cred-r">${btn('code', id, '完成', 'primary')}${btn('cancel', id, '取消')}<span class="cred-msg"></span></div></div>`;
    };

    function card(id, name, tag, acts, body) {
      const used = d.use === id;
      return `<div class="cred-c${used ? ' use' : ''}" data-card="${id}"><div class="cred-r"><b>${name}</b><span class="cred-tag">${tag}</span>${used ? '<span class="cred-tag u">正在使用</span>' : ''}${id === 'login' && d.login && d.login.dead ? '<span class="cred-tag e">已失效</span>' : ''}<i></i>${acts}</div>${body}${editor(id)}</div>`;
    }
    function draw() {
      const [big, small] = headline(d, local);
      const t = d.token;
      const l = d.login;
      const a = d.api;
      const own = (x) => (x.own ? '' : `这一个不是软件写的，要改请到 ${x.where} 里改`);
      const login = d.mac && !local
        ? '' // 远程 Mac：登录信息要写进钥匙串，远程连接写不进去
        : local && d.windows ? '' : btn('auth', 'login', l && !l.locked ? '重新登录' : '登录', l && l.dead && !d.use ? 'primary' : '');
      box.innerHTML = `
        <div class="cred-top"><span>${esc(serverLabel(s))}${d.user ? ' · 账号 ' + esc(d.user) : ''}</span><i></i>${btn('reload', '', '重新读取')}</div>
        <div class="cred-now${d.use ? '' : ' bad'}">${d.use ? '现在用的是：' : ''}<b>${big}</b>${small ? `<small>${esc(small)}</small>` : ''}</div>
        ${d.other ? `<div class="cred-warn">${esc(d.other)}</div>` : ''}
        ${t && t.own && d.term === false && !(l && !l.dead) ? `<div class="cred-warn"><span>终端里还没用上这个令牌</span><i></i>${btn('term', '', '让终端也用它')}</div>` : ''}
        ${card('token', '长期令牌', 'setup-token', t ? (t.own ? btn('paste', 'token', '更新') + btn('del', 'token', '删除') : '') : `${local && d.windows ? '' : btn('auth', 'token', '生成一个', d.use ? '' : 'primary')}${btn('paste', 'token', '粘贴已有的')}`,
          t ? keyRow('token', t.key) + rows([['存放位置', t.where, 1], ['写入时间', t.at ? `${day(t.at)}，由这个软件写入` : t.changed ? `没有记录（文件最后改动于 ${day(t.changed)}）` : ''], ['有效期', t.exp ? (t.exp < Date.now() ? `应该已在 ${day(t.exp)} 到期，请更新` : `约 ${day(t.exp)} 到期（一年）`) : '从生成那天起一年'], ['说明', own(t)]]) : '<div class="cred-none">没有</div>')}
        ${card('login', '账号登录', '/login', login,
          !l ? `<div class="cred-none">没有${d.mac && !local ? '。远程 Mac 请用上面的长期令牌：系统不让远程连接保存账号登录' : ''}</div>`
            : l.locked ? '<div class="cred-none">有，存在 macOS 钥匙串里；系统不让远程连接读取，所以这里显示不出来，软件也用不了</div>'
              : (l.dead ? '' : keyRow('login', l.key)) + rows([['存放位置', l.where, 1], ['账号', [l.mail, PLAN[l.plan] || l.plan].filter(Boolean).join(' · ')], ['有效期', l.dead ? `已于 ${day(l.end || l.exp)} 结束` : l.renew ? `${l.exp ? when(l.exp) + '，' : ''}到期前自动续` : l.exp ? `${when(l.exp)} 到期` : '']]))}
        ${card('api', 'API Key', '按量付费', a && !a.own ? '' : btn('paste', 'api', a ? '更新' : '设置') + (a ? btn('del', 'api', '删除') : ''),
          a ? keyRow('api', a.key) + rows([['存放位置', a.where, 1], ['写入时间', a.at ? `${day(a.at)}，由这个软件写入` : ''], ['说明', own(a)]]) : '<div class="cred-none">没有</div>')}`;
      const f = box.querySelector('.cred-ed textarea, .cred-ed input');
      if (f) {
        f.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); box.querySelector('.cred-ed .primary').click(); } };
        f.focus();
      }
    }

    // 编辑区里的提示：working = 转圈并锁住按钮
    const msg = (text, working) => {
      busy = !!working;
      const m = box.querySelector('.cred-msg');
      if (!m) return;
      m.className = 'cred-msg' + (working ? '' : ' bad');
      m.innerHTML = (working ? '<span class="spin"></span>' : '') + esc(text);
      box.querySelectorAll('.cred-ed .btn.primary, .cred-ed textarea, .cred-ed input').forEach((x) => (x.disabled = busy));
    };
    const saved = (r, text) => changed(r.warn ? `已保存，但试着调用时没得到回复：${r.warn}` : text, r.warn ? 8000 : 3000);

    const act = {
      reload: () => { ed = null; shown = {}; d = null; load(); },
      show: (id) => { shown[id] = !shown[id]; const k = box.querySelector(`[data-card="${id}"] .cred-k`); k.outerHTML = keyRow(id, d[id].key); },
      copy: async (id) => { await navigator.clipboard.writeText(d[id].key); toast('已复制'); },
      paste: (id) => { ed = { id, mode: 'paste' }; draw(); },
      cancel: () => { if (ed && ed.mode === 'auth') api.setupCancel(); ed = null; busy = false; draw(); },
      url: () => { navigator.clipboard.writeText(ed.url); toast('链接已复制'); },
      save: async (id) => {
        const v = box.querySelector('.cred-ed textarea').value;
        if (!v.trim()) return msg('请先粘贴');
        msg('正在试着调用一次 Claude，能用才替换旧的…', true);
        const my = ed;
        const r = await api.credsSave(srv, id, v);
        busy = false;
        if (gone) return;
        if (!r.ok) { if (ed === my) msg(r.message); else toast(r.message, 6000); return; }
        saved(r, '已保存，测试通过');
      },
      auth: async (id) => {
        ed = { id, mode: 'auth' };
        const my = ed;
        draw();
        msg('正在获取登录链接…', true);
        const r = await api.credsAuthStart(srv, id);
        if (gone || ed !== my) return;
        if (!r.ok) return msg(r.message);
        ed.url = r.url;
        busy = false;
        draw();
        api.openExternal(r.url);
      },
      code: async (id) => {
        const v = box.querySelector('.cred-ed input').value.trim();
        if (!v) return msg('请先粘贴授权码');
        if (!ed.url) return;
        msg(id === 'token' ? '正在生成令牌并测试…' : '正在完成登录…', true);
        const my = ed;
        const r = await api.credsAuthCode(srv, v);
        busy = false;
        if (gone) return;
        if (!r.ok) { if (ed === my) msg(r.message); else toast(r.message, 6000); return; }
        saved(r, id === 'token' ? '新的长期令牌已保存，测试通过' : '登录成功');
      },
      del: async (id) => {
        const name = id === 'api' ? 'API Key' : '长期令牌';
        const next = id === 'api' && d.token ? '删掉后会改用长期令牌。' : d.login && !d.login.dead && !d.login.locked ? '删掉后会改用账号登录。' : '删掉后这台服务器上就没有能用的登录了，要重新登录才能继续对话。';
        if (!(await confirmModal('删除' + name, `从「${serverLabel(s)}」上删掉这个${name}？${next}`, '删除'))) return;
        const r = await api.credsRemove(srv, id);
        if (!r.ok) return toast('删除失败：' + r.message, 5000);
        changed('已删除');
      },
      term: async () => {
        const r = await api.credsTermOn(srv);
        if (!r.ok) return toast(r.message, 6000);
        changed('好了：重新打开终端后，敲 claude 用的也是这个令牌', 5000);
      },
    };
    box.onclick = (e) => {
      const b = e.target.closest('[data-a]');
      if (!b) return;
      e.preventDefault();
      // 正在保存或登录时，只有「取消」和看、复制能点
      if (busy && !['cancel', 'show', 'copy', 'url'].includes(b.dataset.a)) return;
      act[b.dataset.a](b.dataset.id);
    };
    load();
    return modal({ title: '登录凭证', body: box, wide: true, buttons: [{ text: '关闭', value: true }] }).then(() => { gone = true; if (ed && ed.mode === 'auth') api.setupCancel(); });
  }
  return { open };
})();
