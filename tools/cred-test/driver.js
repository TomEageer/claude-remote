'use strict';
// CR_SELFTEST 入口：在一个假的家目录里，用假的 claude 把「登录凭证」窗口从头点一遍
const fs = require('fs'); const path = require('path'); const os = require('os'); const { shell } = require('electron');
const sl = (ms) => new Promise((r) => setTimeout(r, ms));
const D = process.env.CRT_DIR, H = os.homedir();
module.exports = async (win, app) => {
  if (!H.startsWith('/tmp/') && !H.startsWith('/private/tmp/')) { console.log('结果\n没过 家目录不是假的，不跑'); return app.exit(1); }
  shell.openExternal = async () => {};
  const ex = (js) => win.webContents.executeJavaScript(js);
  const out = []; const ok = (n, v, x) => out.push(`${v ? '过' : '没过'} ${n}${v ? '' : ' ' + String(x).slice(0, 700)}`);
  const until = async (js, ms = 9000) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await ex(js)) return true; } catch (_) {} await sl(120); } return false; };
  const shot = async (n) => { await sl(250); fs.writeFileSync(path.join(D, n + '.png'), (await win.webContents.capturePage()).toPNG()); };
  const has = (t) => `document.querySelector('.cred').innerText.includes(${JSON.stringify(t)})`;
  const click = (a, id = '') => ex(`document.querySelector('.cred [data-a="${a}"][data-id="${id}"]').click()`);
  const type = (v) => ex(`document.querySelector('.cred-ed textarea, .cred-ed input').value = ${JSON.stringify(v.replace('SKA-', 'sk-ant-'))}`);
  const text = () => ex(`document.querySelector('.cred').innerText`);
  const rd = (f) => { try { return fs.readFileSync(path.join(H, f), 'utf8'); } catch (_) { return ''; } };
  win.webContents.on('console-message', (_e, l, m) => { if (l >= 3 && !/ResizeObserver/.test(m)) out.push('报错 ' + String(m).slice(0, 200)); });
  try {
    win.setSize(1200, 900); await sl(1500);
    await ex('manageServers(); 1'); await sl(200); await shot('0-manage');
    await ex(`[...document.querySelectorAll('.sv-row .btn')].find((b) => b.textContent === '登录凭证').click()`);
    ok('什么都没有时说清楚', await until(has('没有登录')) && (await ex(`document.querySelectorAll('.cred-none').length`)) === 3, await text()); await shot('1-none');
    await click('paste', 'token'); await type('hello'); await click('save', 'token');
    ok('格式不对直接提示', await until(has('应该以 sk-ant-oat 开头')), await text());
    await type('SKA-oat01-badbadbadbad'); await click('save', 'token');
    ok('不能用的令牌不保存', await until(has('这个凭证不能用，没有保存')) && !/OAUTH/.test(rd('.claude-env')), (await text()) + rd('.claude-env')); await shot('2-bad');
    await type('SKA-oat01-goodPasted\n2222222222222'); await click('save', 'token');
    ok('粘贴的令牌（带换行）保存', await until(has('正在使用')) && /^export CLAUDE_CODE_OAUTH_TOKEN=sk-ant-oat01-good[P]asted2222222222222$/m.test(rd('.claude-env')), (await text()) + rd('.claude-env'));
    ok('默认打码、点了才显示', !(await ex(has('goodPasted2222'))) && (await click('show', 'token'), await ex(has('goodPasted2222222222222'))), await text());
    ok('提示终端没生效', await ex(has('终端里还没用上这个令牌')), await text()); await shot('3-token');
    await click('term');
    ok('让终端也用它', await until(has('软件和终端用的是同一个')) && /claude-env/.test(rd('.zshrc')) && JSON.parse(rd('.claude.json')).hasCompletedOnboarding === true, (await text()) + rd('.zshrc') + rd('.claude.json'));
    await click('paste', 'token'); await type('SKA-oat01-badbadbadbad'); await click('save', 'token');
    ok('更新失败时旧的还在', await until(has('这个凭证不能用')) && /goodPasted/.test(rd('.claude-env')), rd('.claude-env'));
    await type('SKA-oat01-limitlimit33333'); await click('save', 'token');
    ok('额度用完：保存并说明', await until(`/hit your limit/.test(document.body.innerText)`) && /limitlimit/.test(rd('.claude-env')), rd('.claude-env'));
    await until(has('正在使用')); await click('paste', 'token'); await ex(`document.querySelector('.cred-ed a[data-a="auth"]').click()`);
    ok('拿到生成令牌的链接', await until(has('授权码')) && await until(`!document.querySelector('.cred-msg').textContent`), await text()); await shot('4-code');
    await type('wrong'); await click('code', 'token');
    ok('授权码不对有提示', await until(has('授权码无效')), await text());
    await click('cancel', 'token'); await click('paste', 'token'); await ex(`document.querySelector('.cred-ed a[data-a="auth"]').click()`);
    await until(`document.querySelector('.cred-ed input') && !document.querySelector('.cred-msg').textContent`); await type('goodcode'); await click('code', 'token');
    ok('生成新令牌：有到期日', await until(has('到期（一年）')) && /goodGenerated1+$/m.test(rd('.claude-env')) && (rd('.claude-env').match(/OAUTH_TOKEN=/g) || []).length === 1, (await text()) + rd('.claude-env'));
    await click('auth', 'login'); await until(`document.querySelector('.cred-ed input') && !document.querySelector('.cred-msg').textContent`); await type('goodcode'); await click('code', 'login');
    ok('账号登录：账号、套餐、到期', await until(has('demo@example.com · Ultra')) && await ex(has('到期前自动续')), await text());
    ok('别的凭证没传到界面', !(await ex(`api.credsRead({ mode: 'local' }).then((r) => JSON.stringify(r))`)).includes('DO-NOT-SHOW'));
    await shot('5-both');
    await click('paste', 'api'); await type('SKA-oat01-goodgoodgood'); await click('save', 'api');
    ok('把令牌贴进 API Key 会提醒', await until(has('这是长期令牌')), await text());
    await type('SKA-api03-goodKey44444'); await click('save', 'api');
    ok('API Key 优先', await until(`document.querySelector('[data-card=api]').classList.contains('use')`), await text()); await shot('6-api');
    for (const id of ['api', 'token']) { await click('del', id); await sl(200); await ex(`[...document.querySelectorAll('.overlay .btn.danger')].pop().click()`); await until(`!document.querySelector('[data-card=${id}] .cred-k')`); }
    ok('删除后改用账号登录、文件里没有残留', await until(`document.querySelector('[data-card=login]').classList.contains('use')`) && !/sk-ant|cr-cred/.test(rd('.claude-env')), rd('.claude-env'));
    const c = JSON.parse(rd('.claude/.credentials.json')); c.claudeAiOauth.refreshTokenExpiresAt = Date.now() - 86400000; fs.writeFileSync(path.join(H, '.claude/.credentials.json'), JSON.stringify(c));
    await click('reload'); ok('登录掉了', await until(has('已失效')) && await ex(has('登录掉了')), await text()); await shot('7-dead');
    ok('软件自己的数据里没有凭证', await ex(`!/sk-ant-/.test(JSON.stringify(data))`));
  } catch (e) { out.push('报错 ' + (e.stack || e)); }
  console.log('结果\n' + out.join('\n')); app.exit(0);
};
