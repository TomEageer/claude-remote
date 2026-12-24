'use strict';
// 「双击修饰键」的键盘监听（由 quick.js 启动）。Mac 上必须跑在单独的线程里，不能在主线程启动：
// 监听组件启动时要等一个线程信号，等的那一瞬间只要有子进程结束（系统发 SIGCHLD 给主线程），等待会被提前打断，
// 两条线程互相等，整个软件就卡死了。也不能放进 utilityProcess：那里显示启动成功，但收不到任何按键。
const path = require('path');
const { parentPort, workerData } = require('worker_threads');

const TAP_MAX = 350; // 按下到松开不超过这么久才算「点一下」
const GAP_MAX = 400; // 两次点之间不超过这么久才算「双击」

// 二进制文件只在安装包的 app.asar.unpacked 里。快速更新的代码包放在用户数据目录，旁边没有 .unpacked，
// 直接 require 会报「Cannot find module」：找不到就从安装包里的 app.asar 加载
function load(resources) {
  try { return require('uiohook-napi'); } catch (e) {
    if (!resources) throw e;
    return require(path.join(resources, 'app.asar', 'node_modules', 'uiohook-napi'));
  }
}

// 返回 set(key)：给修饰键名就开始监听，给 null 就停。post 收到 'tap' / 'ready' / { error }
function create(resources, post) {
  let hook = null;
  let K = null;
  let codes = [];
  let started = false;
  let down = false;
  let downAt = 0;
  let dirty = false; // 按着修饰键时又按了别的键（比如 Option+C），不算点一下
  let lastTap = 0;
  const init = () => {
    const mod = load(resources);
    K = mod.UiohookKey;
    hook = mod.uIOhook; // 全局唯一，事件只挂一次
    hook.on('keydown', (e) => {
      if (codes.includes(e.keycode)) { if (!down) { down = true; downAt = Date.now(); dirty = false; } }
      else { dirty = true; lastTap = 0; }
    });
    hook.on('keyup', (e) => {
      if (!codes.includes(e.keycode) || !down) return;
      down = false;
      const now = Date.now();
      if (dirty || now - downAt > TAP_MAX) { lastTap = 0; return; }
      if (lastTap && now - lastTap < GAP_MAX) { lastTap = 0; post('tap'); } else lastTap = now;
    });
    hook.on('mousedown', () => { lastTap = 0; dirty = true; });
  };
  return (key) => {
    try {
      if (!key) { codes = []; if (started) { started = false; hook.stop(); } return; }
      if (!hook) init();
      codes = { alt: [K.Alt, K.AltRight], ctrl: [K.Ctrl, K.CtrlRight], shift: [K.Shift, K.ShiftRight], meta: [K.Meta, K.MetaRight] }[key] || [];
      down = false; lastTap = 0;
      if (!started) { hook.start(); started = true; }
      post('ready');
    } catch (e) { post({ error: e.message }); }
  };
}

if (parentPort && workerData && workerData.quickHook) {
  const set = create(workerData.resources, (m) => parentPort.postMessage(m));
  parentPort.on('message', (m) => set(m.key));
}

module.exports = { create };
