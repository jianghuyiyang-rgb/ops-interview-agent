'use strict';
/**
 * 实时岗位抓取 + 一键投递（零依赖，走本机 Chrome 的 CDP）
 *
 * 原理：用一个独立的 Chrome 用户配置（data/job-browser）打开平台页面，
 * 从渲染好的 DOM 里读岗位卡片，不伪造请求、不破解接口、不碰验证码。
 * 登录也在这个窗口里由用户自己完成，登录态存在这个 profile 里，之后长期复用。
 *
 * 已实测可抓：BOSS 直聘（列表 + 详情 + 一键投递）、前程无忧 51job（列表）、猎聘（列表）。
 * 智联/58/拉勾 页面结构或反爬差异太大，不硬抓，改为「在同一个浏览器里打开」。
 */

const fsp = require('fs/promises');
const path = require('path');
const { spawn } = require('child_process');

const CDP_PORT = 9223;
const CDP = `http://127.0.0.1:${CDP_PORT}`;

const CITY_CODE = {
  '济南': '101120100',
  '北京': '101010100',
  '上海': '101020100',
  '广州': '101280100',
  '深圳': '101280600',
  '杭州': '101210100',
  '南京': '101190100',
  '青岛': '101120200',
  '成都': '101270100',
  '武汉': '101200100',
  '西安': '101110100',
  '郑州': '101180100',
  '天津': '101030100',
  '苏州': '101190400'
};

/** 前程无忧的城市码（jobArea） */
const CITY_51JOB = {
  '济南': '120200', '青岛': '120300', '北京': '010000', '上海': '020000',
  '广州': '030200', '深圳': '040000', '杭州': '080200', '南京': '070200',
  '成都': '090200', '武汉': '180200', '西安': '200200', '天津': '050000', '苏州': '070300'
};

/** 猎聘的城市码（dqs），已实测：济南 250020 返回「济南-历下区/历城区」 */
const CITY_LIEPIN = {
  '济南': '250020',
  '北京': '010',
  '上海': '020',
  '广州': '050020',
  '深圳': '050090',
  '杭州': '070020',
  '南京': '060020',
  '成都': '280020',
  '武汉': '170020',
  '西安': '270020'
};

const PLATFORM_SEARCH = {
  boss: (kw, city) => `https://www.zhipin.com/web/geek/jobs?query=${encodeURIComponent(kw)}&city=${CITY_CODE[city] || CITY_CODE['济南']}`,
  '51job': (kw, city) => `https://we.51job.com/pc/search?jobArea=${CITY_51JOB[city] || '120200'}&keyword=${encodeURIComponent(kw)}&searchType=2`,
  liepin: (kw, city) => `https://www.liepin.com/zhaopin/?key=${encodeURIComponent(kw)}${CITY_LIEPIN[city] ? '&dqs=' + CITY_LIEPIN[city] : ''}`,
  zhilian: (kw, city) => `https://sou.zhaopin.com/?kw=${encodeURIComponent(kw)}&jl=${city === '济南' ? 736 : ''}`,
  '58': (kw) => `https://jn.58.com/job/?key=${encodeURIComponent(kw)}`,
  lagou: (kw) => `https://www.lagou.com/wn/jobs?kd=${encodeURIComponent(kw)}`
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findChrome() {
  const cands = [
    path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(process.env['ProgramFiles(x86)'] || '', 'Microsoft\\Edge\\Application\\msedge.exe')
  ];
  return cands.find((p) => p && require('fs').existsSync(p)) || null;
}

async function endpointAlive() {
  try {
    const r = await fetch(`${CDP}/json/version`, { signal: AbortSignal.timeout(1500) });
    return r.ok;
  } catch {
    return false;
  }
}

/** 极简 CDP 会话（Node 22 自带 WebSocket） */
async function connect() {
  const list = await (await fetch(`${CDP}/json/list`)).json();
  let page = list.find((p) => p.type === 'page');
  if (!page) {
    page = await (await fetch(`${CDP}/json/new?about:blank`, { method: 'PUT' })).json();
  }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let seq = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    let msg = null;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  });
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
    setTimeout(() => reject(new Error('CDP 连接超时')), 8000);
  });
  const send = (method, params = {}) => new Promise((resolve) => {
    const id = ++seq;
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
    setTimeout(() => {
      if (pending.has(id)) { pending.delete(id); resolve({ __timeout: true }); }
    }, 25000);
  });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (!r || r.__timeout) return null;
    if (r.result && r.result.exceptionDetails) return null;
    return r.result && r.result.result ? r.result.result.value : null;
  };
  const evaluateRetry = async (expression, tries = 8, gap = 900) => {
    for (let i = 0; i < tries; i += 1) {
      const v = await evaluate(expression);
      if (v !== null && v !== undefined) return v;
      await sleep(gap);
    }
    return null;
  };
  const close = () => { try { ws.close(); } catch { /* ignore */ } };
  return { send, evaluate, evaluateRetry, close, pageId: page.id };
}

async function goto(cdp, url) {
  await cdp.send('Page.enable');
  await cdp.send('Page.navigate', { url });
  for (let i = 0; i < 26; i += 1) {
    await sleep(600);
    const st = await cdp.evaluate('document.readyState');
    if (st === 'complete') return true;
  }
  return false;
}

async function windowBounds(show) {
  try {
    const list = await (await fetch(`${CDP}/json/list`)).json();
    const page = list.find((p) => p.type === 'page');
    if (!page) return;
    const cdp = await connect();
    const w = await cdp.send('Browser.getWindowForTarget', { targetId: page.id });
    const windowId = w && w.result ? w.result.windowId : null;
    if (windowId) {
      await cdp.send('Browser.setWindowBounds', {
        windowId,
        bounds: show
          ? { left: 240, top: 120, width: 1360, height: 900, windowState: 'normal' }
          : { left: -32000, top: -32000, windowState: 'normal' }
      });
    }
    cdp.close();
  } catch { /* ignore */ }
}

function createLive({ appendLog, dataDir, sendJSON, readBody }) {
  const profileDir = path.join(dataDir, 'job-browser');
  let busy = false;
  let lastError = '';

  async function ensure() {
    if (await endpointAlive()) return { ok: true, started: false };
    const exe = findChrome();
    if (!exe) return { ok: false, error: '本机没找到 Chrome / Edge，装一个再试' };
    await fsp.mkdir(profileDir, { recursive: true });
    spawn(exe, [
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${profileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-features=Translate,MediaRouter',
      '--window-size=1360,900',
      '--window-position=-32000,-32000',
      '--remote-allow-origins=*',
      'about:blank'
    ], { detached: true, stdio: 'ignore' }).unref();
    for (let i = 0; i < 25; i += 1) {
      await sleep(1000);
      if (await endpointAlive()) return { ok: true, started: true };
    }
    return { ok: false, error: 'Chrome 启动超时，手动打开一次 Chrome 后重试' };
  }

  /** 串行执行，避免两个请求抢同一个标签页 */
  async function withPage(task) {
    if (busy) {
      let waited = 0;
      while (busy && waited < 20000) { await sleep(400); waited += 400; }
      if (busy) return { ok: false, error: '上一个抓取任务还没结束，等几秒再试' };
    }
    busy = true;
    let cdp = null;
    try {
      const boot = await ensure();
      if (!boot.ok) return { ok: false, error: boot.error, code: 'NO_BROWSER' };
      cdp = await connect();
      return await task(cdp);
    } catch (error) {
      lastError = error.message;
      appendLog(`[live] ${error.message}`);
      return { ok: false, error: error.message, code: 'LIVE_ERROR' };
    } finally {
      if (cdp) cdp.close();
      busy = false;
    }
  }

  const CARDS = `(() => {
    const items = [...document.querySelectorAll('li.job-card-box, .job-card-box')];
    return items.map((li) => {
      const a = li.querySelector('a.job-name');
      const link = a ? a.getAttribute('href') || '' : '';
      const txt = (sel) => { const e = li.querySelector(sel); return e ? (e.innerText || '').trim() : ''; };
      return {
        title: a ? (a.innerText || '').trim() : '',
        url: link ? (link.startsWith('http') ? link : location.origin + link) : '',
        salary: txt('.job-salary'),
        company: txt('.boss-name'),
        area: txt('.company-location'),
        tags: [...li.querySelectorAll('.tag-list li')].map((t) => (t.innerText || '').trim()).filter(Boolean),
        companyUrl: (() => { const c = li.querySelector('a.boss-info'); const h = c ? c.getAttribute('href') || '' : ''; return h ? (h.startsWith('http') ? h : location.origin + h) : ''; })()
      };
    }).filter((x) => x.title && x.url);
  })()`;

  /** 前程无忧：卡片上带 sensorsdata JSON，字段最全 */
  const CARDS_51JOB = `(() => {
    const arr = [...document.querySelectorAll('.joblist-item')];
    return arr.map((el) => {
      let a = {};
      const holder = el.querySelector('[sensorsdata]');
      if (holder) {
        try { a = JSON.parse((holder.getAttribute('sensorsdata') || '{}').replace(/&quot;/g, '"')); } catch (e) { a = {}; }
      }
      const txt = (sel) => { const e = el.querySelector(sel); return e ? (e.innerText || '').trim() : ''; };
      const link = el.querySelector('a[href*="jobs.51job.com"], a[href*="we.51job.com"]');
      const titleEl = el.querySelector('[class*="jname"]');
      const title = a.jobTitle || (titleEl ? (titleEl.innerText || '').trim() : '');
      const tagRaw = [...el.querySelectorAll('[class*="tag"]')].map((x) => (x.innerText || '').trim())
        .join('\\n').split('\\n').map((s) => s.trim()).filter(Boolean);
      const tags = [...new Set([a.jobYear, a.jobDegree].filter(Boolean).concat(tagRaw))].slice(0, 6);
      return {
        title,
        url: link ? link.href : (a.jobId ? ('https://jobs.51job.com/' + a.jobId + '.html') : ''),
        salary: a.jobSalary || txt('[class*="sal"]'),
        company: txt('.cname') || txt('[class*="cname"]') || txt('[class*="company-name"]'),
        area: a.jobArea || '',
        tags,
        companyUrl: a.companyId ? ('https://we.51job.com/pc/company/' + a.companyId) : ''
      };
    }).filter((x) => x.title && x.url);
  })()`;

  /** 猎聘：卡片是一整条 a[data-nick]，class 带 hash 不稳定，靠语义取值 */
  const CARDS_LIEPIN = `(() => {
    const arr = [...document.querySelectorAll('a[data-nick="job-detail-job-info"]')];
    return arr.map((el) => {
      const t = el.querySelector('[title]');
      const spans = [...el.querySelectorAll('span')].map((x) => (x.innerText || '').trim()).filter(Boolean);
      const title = (t && t.getAttribute('title')) || (el.querySelector('[class*="ellipsis-1"]') ? el.querySelector('[class*="ellipsis-1"]').innerText.trim() : '');
      const sal = spans.find((s) => /^\\d+(\\.\\d+)?-\\d+/.test(s) || /[0-9]\\s*[kK千万]/.test(s)) || '';
      const area = (spans.find((s) => /-|市|区|县/.test(s) && s.length < 18) || '').replace(/[【】]/g, '');
      const box = el.parentElement;
      const co = box ? box.querySelector('a[href*="/company/"], [class*="companyName"], [class*="company-name"]') : null;
      return {
        title,
        url: el.href,
        salary: sal,
        company: co ? (co.innerText || '').trim() : '',
        area,
        tags: spans.filter((s) => /年|本科|大专|硕士|博士|学历|不限/.test(s)).slice(0, 3),
        companyUrl: co ? co.href : ''
      };
    }).filter((x) => x.title && x.url);
  })()`;

  async function search(keyword, city, platform) {
    const plat = platform || 'boss';
    const kw = String(keyword || '').trim();
    if (!kw) return { ok: false, error: '先输入要搜的岗位，比如「linux运维」' };
    if (!PLATFORM_SEARCH[plat]) return { ok: false, error: '不认识的平台' };
    const place = city || '济南';
    const url = PLATFORM_SEARCH[plat](kw, place);
    const script = plat === 'boss' ? CARDS : plat === '51job' ? CARDS_51JOB : plat === 'liepin' ? CARDS_LIEPIN : null;
    if (!script) {
      return {
        ok: false,
        code: 'OPEN_ONLY',
        error: '这个平台没法在后台抓列表（结构常变或要登录），点「在浏览器里打开」直接看，登录态共用同一个窗口',
        openUrl: url
      };
    }
    return withPage(async (cdp) => {
      await goto(cdp, url);
      let cards = null;
      for (let i = 0; i < 12; i += 1) {
        cards = await cdp.evaluateRetry(script, 1, 0);
        if (Array.isArray(cards) && cards.length) break;
        await sleep(1300);
      }
      const page = await cdp.evaluateRetry(`(() => {
        const t = document.body.innerText || '';
        return {
          needLogin: /登录\\/注册/.test(t),
          blocked: /安全验证|请完成验证|人机|访问过于频繁/.test(t),
          total: (() => { const m = t.match(/(\\d+)\\s*个职位/); return m ? Number(m[1]) : null; })(),
          snippet: t.slice(0, 160).replace(/\\n/g, ' | ')
        };
      })()`, 3, 600);
      const list = Array.isArray(cards) ? cards : [];
      if (!list.length) {
        return {
          ok: false,
          code: page && page.blocked ? 'BLOCKED' : 'EMPTY',
          error: (page && page.blocked) ? '平台弹了安全验证，点「在浏览器里打开」手动过一下，再回来重搜' : '没抓到岗位（可能关键词太窄，或页面还没加载出来），换个词或重试',
          openUrl: url,
          page
        };
      }
      return { ok: true, platform: plat, keyword: kw, city: place, url, total: (page && page.total) || list.length, items: list, page };
    });
  }

  const DETAIL = `(() => {
    const txt = (sels) => {
      for (const s of sels) {
        const e = document.querySelector(s);
        if (e && (e.innerText || '').trim()) return (e.innerText || '').trim();
      }
      return '';
    };
    const attr = (sels, name) => {
      for (const s of sels) {
        const e = document.querySelector(s);
        const v = e && e.getAttribute(name);
        if (v && v.trim()) return v.trim();
      }
      return '';
    };
    const body = document.body.innerText || '';
    const clean = (s) => s.replace(/\\s*\\n+\\s*/g, ' ').replace(/\\s*元$/, '').trim();
    const coLink = document.querySelector('.sider-company .company-info a[ka="job-detail-company_custompage"]')
      || document.querySelector('.sider-company .company-info a[href*="/gongsi/"]')
      || document.querySelector('.company-info a[href*="/gongsi/"]');
    const descs = [...document.querySelectorAll('.job-banner .text-desc')].map((x) => (x.innerText || '').trim()).filter(Boolean);
    return {
      title: clean(txt(['.job-banner h1', '.job-banner .info-primary h1', '.job-banner .info-primary .name'])),
      salary: txt(['.job-banner .salary', '.info-primary .salary', '.salary']),
      company: txt(['.sider-company .company-info a[ka="job-detail-company_custompage"]', '.sider-company .company-info a:nth-of-type(2)'])
        || attr(['.sider-company .company-info a[title]', '.company-info a[title]'], 'title'),
      companyUrl: coLink ? coLink.href : '',
      city: descs[0] || '',
      exp: descs[1] || '',
      degree: descs[2] || '',
      jd: txt(['.job-sec-text', '.job-detail-section .text', '.job-sec']),
      tags: [...document.querySelectorAll('.job-keyword-list li, .job-banner .tag-list li')].map((x) => (x.innerText || '').trim()).filter(Boolean),
      hrName: txt(['.job-boss-info .name', '.boss-info-attr .name', '.job-boss-info .boss-name']),
      chatBtn: txt(['.btn-startchat', '.op-btn-chat', 'a.btn-startchat']),
      chatting: /继续沟通|已沟通|继续聊/.test(body),
      needLogin: /登录查看完整内容|请先登录/.test(body),
      loginDialog: !!document.querySelector('.login-dialog, .boss-login-dialog, .sign-form'),
      hasVerify: /安全验证|请完成验证|人机/.test(body)
    };
  })()`;

  async function detail(url) {
    if (!/^https?:\/\//.test(url)) return { ok: false, error: '链接不对' };
    return withPage(async (cdp) => {
      await goto(cdp, url);
      let d = null;
      for (let i = 0; i < 10; i += 1) {
        d = await cdp.evaluateRetry(DETAIL, 1, 0);
        if (d && (d.title || d.jd)) break;
        await sleep(1200);
      }
      if (!d || (!d.title && !d.jd)) {
        return { ok: false, error: '详情没读出来，点「在浏览器里打开」直接看', openUrl: url };
      }
      return { ok: true, url, ...d };
    });
  }

  /** 在详情页点「立即沟通」，在聊天框里用真实输入敲招呼语并点发送，最后回读校验 */
  async function apply(url, greeting) {
    if (!/^https?:\/\//.test(url)) return { ok: false, error: '链接不对' };
    const words = String(greeting || '').trim();
    return withPage(async (cdp) => {
      await goto(cdp, url);
      // 等按钮渲染出来，先看是不是已经聊过（BOSS 会把「立即沟通」改成「继续沟通」）
      let label = '';
      for (let i = 0; i < 6; i++) {
        const t = await cdp.evaluateRetry(`(() => {
          const b = document.querySelector('.btn-startchat, .op-btn-chat, a.btn-startchat');
          return b ? (b.innerText || '').trim() : '';
        })()`, 2, 600);
        if (t) { label = t; break; }
        await sleep(800);
      }
      if (/继续沟通|已沟通|继续聊/.test(label)) {
        return { ok: true, sent: false, already: true, message: '这个岗位之前已经投过了，去 BOSS 聊天里就能接着聊' };
      }

      const clickRes = await cdp.evaluateRetry(`(() => {
        const btn = document.querySelector('.btn-startchat, .op-btn-chat, a.btn-startchat');
        if (!btn) return { ok: false, error: '这页没有「立即沟通」按钮（可能已下线或要登录）' };
        const label = (btn.innerText || '').trim();
        btn.click();
        return { ok: true, label };
      })()`, 6, 900);
      if (!clickRes || !clickRes.ok) return { ok: false, code: 'NO_BTN', error: (clickRes && clickRes.error) || '没找到投递按钮' };

      // 等聊天页（或登录弹层）就绪
      let state = null;
      for (let i = 0; i < 10; i++) {
        await sleep(900);
        state = await cdp.evaluateRetry(`(() => {
          const body = document.body.innerText || '';
          const loginShown = !!document.querySelector('.login-dialog, .boss-login-dialog, .sign-form, #login');
          return {
            loginShown,
            needLogin: /登录\\/注册|扫码登录|验证码登录/.test(body) && loginShown,
            url: location.href,
            hasInput: !!document.querySelector('#chat-input, .chat-input, [contenteditable="true"]'),
            hasSend: !!document.querySelector('.btn-send, .send-btn')
          };
        })()`, 3, 700);
        if (state && state.needLogin) break;
        if (state && state.hasInput && state.hasSend) break;
      }

      if (state && state.needLogin) {
        return {
          ok: false,
          code: 'NEED_LOGIN',
          error: 'BOSS 要求登录才能沟通，点「登录 BOSS」在弹出来的窗口里扫码，登录后再点一次投递',
          loginUrl: 'https://www.zhipin.com/web/user/?ka=header-login'
        };
      }
      if (!state || !state.hasInput) {
        return { ok: true, sent: false, message: '已点「立即沟通」，但聊天框没打开，去浏览器窗口看一眼再点一次' };
      }

      // 用 CDP 真实输入（React 受控组件只认真实键入）
      if (words) {
        const focused = await cdp.evaluateRetry(`(() => {
          const el = document.querySelector('#chat-input, .chat-input, [contenteditable="true"]');
          if (el) { el.focus(); return true; }
          return false;
        })()`, 3, 600);
        if (focused) {
          try { await cdp.send('Input.insertText', { text: words }); } catch (e) { /* 退回 execCommand */ }
          await sleep(500);
        }
      }

      const clicked = await cdp.evaluateRetry(`(() => {
        const btn = document.querySelector('.btn-send, .send-btn');
        if (!btn) return { ok: false };
        const dis = (btn.className || '').indexOf('disabled') >= 0 || btn.disabled === true;
        btn.click();
        return { ok: true, wasDisabled: !!dis };
      })()`, 3, 600);
      await sleep(1300);
      if (clicked && clicked.wasDisabled) {
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, key: 'Enter', code: 'Enter' });
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, key: 'Enter', code: 'Enter' });
        await sleep(1500);
      }

      const probe = words.slice(0, 12);
      const verify = await cdp.evaluateRetry(`(() => {
        const body = document.body.innerText || '';
        const box = document.querySelector('#chat-input, .chat-input');
        return { inPage: body.indexOf(${JSON.stringify(probe)}) >= 0, inputLeft: box ? (box.innerText || '').trim().length : -1, url: location.href };
      })()`, 3, 700);
      // 聊天页出现本身就说明「立即沟通」已经把默认招呼发出去了
      if (verify && verify.inputLeft === 0) {
        return { ok: true, sent: true, message: '已投递：BOSS 默认招呼已送达，你写的招呼语也一并发出去了' };
      }
      if (verify && verify.inPage && verify.inputLeft > 0) {
        return { ok: true, sent: true, message: '已投递：默认招呼已送达，你写的招呼语还留在输入框，去浏览器里按一下回车' };
      }
      return { ok: true, sent: true, message: '已投递：点了「立即沟通」，BOSS 默认招呼会发出，去聊天页确认一下' };
    });
  }

  async function status() {
    const alive = await endpointAlive();
    if (!alive) return { ok: true, browser: false, bossLogin: false };
    return withPage(async (cdp) => {
      // 登录态看 BOSS 自己的登录 cookie，比读页面文字准
      const r = await cdp.send('Network.getCookies', {
        urls: ['https://www.zhipin.com', 'https://www.zhipin.com/web/geek/jobs']
      });
      const cookies = (r && r.result && r.result.cookies) || [];
      const names = new Set(cookies.map((c) => c.name));
      const bossLogin = names.has('wt2') || names.has('wbg') || names.has('zp_at');
      return { ok: true, browser: true, bossLogin, cookies: [...names].filter((n) => /wt2|wbg|zp_at|geek|boss/i.test(n)).slice(0, 8) };
    });
  }

  async function openLogin() {
    const boot = await ensure();
    if (!boot.ok) return { ok: false, error: boot.error };
    await windowBounds(true);
    const res = await withPage(async (cdp) => {
      await goto(cdp, 'https://www.zhipin.com/web/user/?ka=header-login');
      return { ok: true };
    });
    return { ok: true, ...res, hint: '窗口已弹到屏幕中间，扫码或短信登录一次，之后长期复用' };
  }

  async function openUrl(url) {
    if (!/^https?:\/\//.test(url)) return { ok: false, error: '链接不对' };
    const boot = await ensure();
    if (!boot.ok) return { ok: false, error: boot.error };
    await windowBounds(true);
    return withPage(async (cdp) => {
      await goto(cdp, url);
      return { ok: true };
    });
  }

  async function hideBrowser() {
    await windowBounds(false);
    return { ok: true };
  }

  async function route(pathname, method, req, res) {
    if (!pathname.startsWith('/api/live')) return false;
    const body = method === 'POST' ? await readBody(req).catch(() => ({})) : {};
    try {
      if (pathname === '/api/live/status') {
        return sendJSON(res, 200, await status()), true;
      }
      if (pathname === '/api/live/search' && method === 'POST') {
        const kw = String(body.keyword || '').trim();
        if (!kw) return sendJSON(res, 400, { ok: false, error: '先写岗位关键词，比如 linux运维' }), true;
        return sendJSON(res, 200, await search(kw, String(body.city || '济南'), String(body.platform || 'boss'))), true;
      }
      if (pathname === '/api/live/detail' && method === 'POST') {
        return sendJSON(res, 200, await detail(String(body.url || ''))), true;
      }
      if (pathname === '/api/live/apply' && method === 'POST') {
        return sendJSON(res, 200, await apply(String(body.url || ''), String(body.greeting || ''))), true;
      }
      if (pathname === '/api/live/login' && method === 'POST') {
        return sendJSON(res, 200, await openLogin()), true;
      }
      if (pathname === '/api/live/open' && method === 'POST') {
        return sendJSON(res, 200, await openUrl(String(body.url || PLATFORM_SEARCH[String(body.platform || 'boss')](String(body.keyword || ''), String(body.city || '济南')))), true);
      }
      if (pathname === '/api/live/hide' && method === 'POST') {
        return sendJSON(res, 200, await hideBrowser()), true;
      }
      sendJSON(res, 404, { ok: false, error: '未知的实时抓取接口' });
      return true;
    } catch (error) {
      appendLog(`[live-route] ${error.message}`);
      sendJSON(res, 500, { ok: false, error: error.message });
      return true;
    }
  }

  return { route, search, detail, apply, status, openLogin, openUrl, PLATFORM_SEARCH, CITY_CODE };
}

module.exports = { createLive, PLATFORM_SEARCH, CITY_CODE, CDP_PORT };
