/* global with1m, supports1m, modelBase, api, el, esc, icon, toast, data, save, curServer, modelList, modelInfo, loadModels, currentModel, currentId, findSession, modelOf, effortOf, effortLevels, effortFor, setModel, setEffort, customModel, prettyModel, EFFORT_LABEL */
'use strict';

// ---------- 模型选择（参考 Claude 桌面版） ----------
// 上面几行是 Claude Code /model 里的模型；点右边的箭头展开这个模型的其他版本（来自 Anthropic 模型列表接口）；
// 下面一根拖动条调思考强度，档位按当前模型实际支持的来。都不写死。
const versionsKey = () => (typeof curServer === 'function' && curServer() ? curServer().id : '_');
const versionList = () => ((data.ui.modelVersions || {})[versionsKey()] || {}).list || null;
const familyOf = (id) => (/^claude-([a-z]+)-/.exec(String(id || '')) || [])[1] || (/^(opus|sonnet|haiku|fable)/.exec(String(id || '')) || [])[1] || '';

function modelVersion(id) {
  const list = versionList();
  const base = String(id || '').replace(/\[.*\]$/, '');
  return list ? list.find((v) => v.id === base) || null : null;
}

// 某个系列里最新的版本（按发布时间；不含即将停用的）：选系列时用它，所以 Sonnet 显示的是 Sonnet 5.5 而不是 Claude Code 别名指向的旧版本
function latestVersion(fam) {
  const vs = (versionList() || []).filter((v) => v.family === fam && !v.deprecated);
  return vs.sort((a, b) => String(b.created || '').localeCompare(String(a.created || '')))[0] || null;
}

async function loadModelVersions(force) {
  const key = versionsKey();
  const cached = (data.ui.modelVersions || {})[key];
  if (!force && cached && Date.now() - cached.at < 12 * 3600 * 1000) return cached.list;
  const r = await api.claudeModelVersions();
  if (!r.ok) return null;
  data.ui.modelVersions = data.ui.modelVersions || {};
  data.ui.modelVersions[key] = { list: r.versions, at: Date.now() };
  save();
  return r.versions;
}

const modelPicker = {
  open: null, // 展开了哪个系列的其他版本
  t: null, // 当前这个弹窗在改什么：{ cur(), set(id), effort, align }；默认是输入框旁边的（当前对话的模型）
  // 输入框旁边那个：打开时是哪个对话（null = 新对话页），就只改哪个。以前按「点下去那一刻的当前对话」改，
  // 弹窗开着的时候当前对话被换掉（点通知跳转、快捷输入、Cmd+N），给新对话选的模型就落到了别的对话上
  sid: undefined,
  chatTargetFor(sid) {
    const s = () => (sid ? findSession(sid) : null);
    return {
      cur: () => modelOf(s()),
      eff: () => { const m = modelOf(s()); const e = effortOf(s()); return effortLevels(m).includes(e) ? e : ''; },
      set: (id) => setModel(id, sid),
      setEff: (e) => setEffort(e, true, sid),
      effort: true,
    };
  },
  // 当前对话换了：为上一个对话开着的选择器关掉
  follow() {
    if (this.sid === undefined || !this.pop()) return;
    if (this.sid !== (currentId || null)) this.close();
  },

  pop() { return document.querySelector('.mp-pop'); },

  close() {
    const p = this.pop();
    if (p) p.remove();
    this.open = null;
    this.sid = undefined;
  },

  async toggle(anchor, target) {
    if (this.pop()) return this.close();
    anchor = anchor || document.querySelector('#btn-model');
    this.sid = target ? undefined : currentId || null;
    this.t = target || this.chatTargetFor(this.sid);
    const pop = el('div', 'mp-pop');
    document.body.appendChild(pop);
    const r = anchor.getBoundingClientRect();
    const w = 300;
    pop.style.left = (this.t.align === 'right' ? Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8)) : Math.max(8, r.left - 6)) + 'px';
    // 上面空间大就往上展开，否则往下
    if (r.top > window.innerHeight / 2) { pop.style.bottom = window.innerHeight - r.top + 8 + 'px'; pop.style.maxHeight = Math.max(240, r.top - 20) + 'px'; }
    else { pop.style.top = r.bottom + 8 + 'px'; pop.style.maxHeight = Math.max(240, window.innerHeight - r.bottom - 20) + 'px'; }
    setTimeout(() => document.addEventListener('mousedown', function close(e) {
      if (!pop.isConnected) return document.removeEventListener('mousedown', close);
      if (!pop.contains(e.target) && !anchor.contains(e.target)) { modelPicker.close(); document.removeEventListener('mousedown', close); }
    }), 0);
    this.render();
    if (!modelList()) { await loadModels(true); this.render(); }
    if (!versionList()) { await loadModelVersions(false); this.render(); }
  },

  // 系列：按 Claude Code /model 的顺序；Default 那一项不单独列，标在它对应的系列上
  families() {
    const list = modelList() || [];
    const out = [];
    for (const m of list) {
      if (m.value === 'default') continue;
      const fam = familyOf(m.resolved || m.value);
      if (!fam || out.some((f) => f.fam === fam)) continue;
      out.push({ fam, entry: m, latest: latestVersion(fam), isDefault: fam === familyOf(defaultModel()) });
    }
    // 固定顺序：Opus、Fable、Sonnet、Haiku（不同服务器上 Claude Code 列表的顺序不一样）
    const rank = (f) => { const i = ['opus', 'fable', 'sonnet', 'haiku'].indexOf(f.fam); return i < 0 ? 9 : i; };
    return out.sort((a, b) => rank(a) - rank(b));
  },

  render() {
    const pop = this.pop();
    if (!pop) return;
    const keep = pop.scrollTop;
    pop.innerHTML = '';
    const list = modelList();
    if (!list) {
      pop.appendChild(el('div', 'mp-empty', '<span class="spin"></span><span>正在向 Claude Code 读取模型…</span>'));
      return;
    }
    const t = this.t;
    if (!t) return;
    const cur = t.cur();
    const curFam = familyOf(cur === 'default' ? (list.find((m) => m.value === 'default') || {}).resolved : (modelInfo(cur) || {}).resolved || cur);
    const versions = versionList();
    for (const f of this.families()) {
      const chosen = f.fam === curFam;
      // 选的是这个系列的某个旧版本：行里显示出来
      const top = f.latest ? f.latest.id : modelBase(f.entry.resolved || f.entry.value);
      const old = chosen && cur !== 'default' && modelBase(cur) !== top && modelBase(cur) !== modelBase(f.entry.value) ? modelVersion(cur) : null;
      const shown = f.latest ? f.latest.name : prettyModel(f.entry.resolved || f.entry.value);
      const row = el('div', 'mp-row' + (chosen ? ' on' : ''));
      const main = el('button', 'mp-main', `<span class="mp-name">${esc(shown)}${f.isDefault ? '<span class="mp-tag">默认</span>' : ''}</span>
        <span class="mp-desc">${esc(old ? '当前：' + old.name : (f.entry.description.split(' · ')[1] || f.entry.description))}</span>`);
      // 默认那个系列：选它就是「跟随 Claude Code 的默认模型」
      main.onclick = () => { t.set(with1m(f.latest ? f.latest.id : f.entry.value)); this.render(); };
      row.appendChild(main);
      if (chosen) row.appendChild(el('span', 'mp-check', icon('check')));
      const fv = versions ? versions.filter((v) => v.family === f.fam) : null;
      if (!versions || fv.length > 1) {
        const more = el('button', 'mp-more' + (this.open === f.fam ? ' open' : ''), icon('chevRight'));
        more.title = '这个模型的其他版本';
        more.onclick = async (e) => {
          e.stopPropagation();
          this.open = this.open === f.fam ? null : f.fam;
          this.render();
          if (!versionList()) { await loadModelVersions(true); this.render(); }
        };
        row.appendChild(more);
      }
      pop.appendChild(row);
      if (this.open === f.fam) {
        const box = el('div', 'mp-versions');
        if (!versions) box.appendChild(el('div', 'mp-empty small', '<span class="spin"></span><span>正在读取版本…</span>'));
        else {
          for (const v of fv) {
            const b = el('button', 'mp-ver' + (modelBase(cur) === v.id ? ' on' : ''), `<span>${esc(v.name)}</span>${v.deprecated ? '<span class="mp-tag dim">即将停用</span>' : ''}${modelBase(cur) === v.id ? icon('check') : ''}`);
            b.title = v.id;
            b.onclick = () => { t.set(with1m(v.id)); this.render(); };
            box.appendChild(b);
          }
        }
        pop.appendChild(box);
      }
    }

    // 思考强度：拖动条，最左边是「默认」
    const levels = effortLevels(cur);
    const eff = el('div', 'mp-effort');
    if (!t.effort) {
      // 设置页里只选模型，不带思考强度
    } else if (!levels.length) {
      eff.innerHTML = '<div class="mp-eff-head"><span>思考强度</span><span class="mp-eff-val">这个模型不支持</span></div>';
    } else {
      const stops = ['', ...levels];
      const idx = Math.max(0, stops.indexOf(t.eff ? t.eff() : ''));
      const label = (l) => (l ? EFFORT_LABEL[l] || l : '默认');
      eff.innerHTML = `<div class="mp-eff-head"><span>思考强度</span><span class="mp-eff-val">${esc(label(stops[idx]))}</span></div>
        <input type="range" class="mp-slider" min="0" max="${stops.length - 1}" step="1" value="${idx}" />
        <div class="mp-ticks">${stops.map((l) => `<span>${esc(label(l))}</span>`).join('')}</div>`;
      const slider = eff.querySelector('.mp-slider');
      const paint = () => slider.style.setProperty('--p', (slider.value / (stops.length - 1)) * 100 + '%');
      paint();
      slider.oninput = () => { paint(); eff.querySelector('.mp-eff-val').textContent = label(stops[slider.value]); };
      slider.onchange = () => (t.setEff ? t.setEff(stops[slider.value]) : setEffort(stops[slider.value], true));
    }
    if (t.effort) pop.appendChild(eff);

    const foot = el('div', 'mp-foot');
    const custom = el('button', 'mp-link', '自定义模型 ID…');
    custom.onclick = () => { const sid = this.sid; this.close(); customModel(sid === undefined ? currentId || null : sid); };
    const refresh = el('button', 'mp-link', '刷新');
    refresh.title = '重新向 Claude Code 读取模型和版本';
    refresh.onclick = async () => {
      refresh.disabled = true;
      await Promise.all([loadModels(true), loadModelVersions(true)]);
      this.render();
    };
    if (t.effort) foot.append(custom);
    foot.append(refresh);
    pop.appendChild(foot);
    pop.scrollTop = keep;
  },
};

document.querySelector('#btn-model').onclick = () => modelPicker.toggle();
