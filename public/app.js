'use strict';

/* ------------------------------------------------------------------ 基础工具 */

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

const S = {
  view: 'home',
  bank: null,
  config: null,
  summary: null,
  progress: { questions: {}, sessions: [] },
  chapter: '第一部分 Linux 阶段',
  chat: { chapter: {}, interview: [], resume: [] },
  quiz: { item: null, level: '', chapter: '', answered: 0, known: 0, weak: 0 },
  timer: { left: 40 * 60, running: false, id: 0 },
  streaming: false,
  video: { files: [], rel: '', autoplay: true }
};

const PRESETS = {
  deepseek: { baseURL: 'https://api.deepseek.com/v1', model: 'deepseek-flash' },
  deepseekPro: { baseURL: 'https://api.deepseek.com/v1', model: 'deepseek-v4-pro' },
  ark: { baseURL: 'https://ark.cn-beijing.volces.com/api/v3', model: 'doubao-seed-1-6-250615' },
  dashscope: { baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  zhipu: { baseURL: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-plus' },
  moonshot: { baseURL: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
  siliconflow: { baseURL: 'https://api.siliconflow.cn/v1', model: 'deepseek-ai/DeepSeek-V3' },
  openai: { baseURL: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  ollama: { baseURL: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b' }
};

const STEPS = [
  { name: '开场自我介绍', time: '2 分钟' },
  { name: '项目深挖', time: '10 分钟' },
  { name: '基础与原理', time: '10 分钟' },
  { name: '场景排障', time: '12 分钟' },
  { name: '反问环节', time: '4 分钟' }
];

let toastTimer = 0;
function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.dataset.show = 'true';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.dataset.show = 'false'; }, 2800);
}

/* ------------------------------------------------------------------
   连不上服务器时的提示条
   隧道地址过期 / 电脑关机 / 换了 IP 时，浏览器会把页面从缓存里拿出来，
   界面照样能点，但 /api 一条都取不到 —— 看起来就像「未绑定模型、没有视频」。
   这里把它说清楚，并直接给一个改地址的按钮。
------------------------------------------------------------------- */
let connFailCount = 0;
let connBar = null;

function inAppShell() {
  return !!(window.OpsApp && window.OpsApp.changeServer);
}

function showConnBar(reason) {
  if (!document.body) return;
  if (!connBar) {
    connBar = document.createElement('div');
    connBar.className = 'conn-bar';
    connBar.innerHTML =
      '<div class="conn-main">' +
        '<b>连不上服务器</b>' +
        '<span>现在这页是手机里缓存的旧页面，题库、模型配置、视频列表都取不到。通常是保存的地址已经失效（免费隧道地址会变），或者电脑上的服务没开。</span>' +
        (reason ? '<em>原因：' + escapeHtml(reason) + '</em>' : '') +
        '<div class="conn-actions">' +
          (inAppShell() ? '<button data-act="server">改服务器地址</button>' : '') +
          '<button data-act="reload">重试</button>' +
        '</div>' +
      '</div>';
    connBar.addEventListener('click', (event) => {
      const btn = event.target.closest('button');
      if (!btn) return;
      if (btn.dataset.act === 'server' && inAppShell()) {
        window.OpsApp.changeServer();
        return;
      }
      connFailCount = 0;
      hideConnBar();
      location.reload();
    });
    document.body.appendChild(connBar);
  }
  const em = connBar.querySelector('em');
  if (em && reason) em.textContent = '原因：' + reason;
  connBar.dataset.show = 'true';
}

function hideConnBar() {
  if (connBar) connBar.dataset.show = 'false';
}

function noteApiFailure(reason) {
  connFailCount += 1;
  if (connFailCount >= 2) showConnBar(reason);
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* 轻量 markdown：代码块、行内代码、粗体、标题、列表 */
function md(text) {
  const blocks = [];
  let src = String(text || '').replace(/\r\n/g, '\n');
  src = src.replace(/```([a-zA-Z0-9#+-]*)\n?([\s\S]*?)```/g, (m, lang, code) => {
    blocks.push(`<pre><code>${escapeHtml(code.replace(/\n$/, ''))}</code></pre>`);
    return `\u0000BLOCK${blocks.length - 1}\u0000`;
  });

  src = escapeHtml(src);
  src = src.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  src = src.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');

  // PDF 原文里的荧光笔标注：[[hl:y|p|r]]…[[/hl]]，允许跨行
  const hlState = { cur: null };
  const markOpen = (c) => `<mark class="qa-hl hl-${c}">`;
  const applyHl = (frag) => {
    const parts = String(frag)
      .replace(/\[\[hl:([a-z])\]\]|\[\[\/hl\]\]/g, (m, c) => (c ? '\u0001O' + c + '\u0001' : '\u0001C\u0001'))
      .split('\u0001');
    let res = hlState.cur ? markOpen(hlState.cur) : '';
    for (const p of parts) {
      if (p.length === 2 && p[0] === 'O') {
        if (hlState.cur) res += '</mark>';
        hlState.cur = p[1];
        res += markOpen(hlState.cur);
      } else if (p === 'C') {
        if (hlState.cur) { res += '</mark>'; hlState.cur = null; }
      } else {
        res += p;
      }
    }
    if (hlState.cur) res += '</mark>'; // 行末先闭合，下一行按状态重开，保证底纹连续
    return res;
  };

  const lines = src.split('\n');
  const out = [];
  let listType = null;
  let para = [];
  const closeList = () => {
    if (listType) { out.push(`</${listType}>`); listType = null; }
  };
  // 连续的普通行并成一段（PDF 里的折行不该变成一段一段）
  const flushPara = () => {
    if (!para.length) return;
    // 中文之间直接相连，英文/数字之间才补空格
    const text = para
      .reduce((acc, s) => {
        if (!acc) return s;
        const space = /[A-Za-z0-9`)\]}>.,;:!?]$/.test(acc) && /^[A-Za-z0-9`(\[<]/.test(s);
        return acc + (space ? ' ' : '') + s;
      }, '')
      .replace(/[ \t]{2,}/g, ' ')
      .trim();
    para = [];
    if (text) out.push(`<p>${applyHl(text)}</p>`);
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim()) { flushPara(); closeList(); out.push(''); continue; }
    if (/^#{1,4}\s+/.test(line)) {
      flushPara();
      closeList();
      const level = Math.min(4, line.match(/^#+/)[0].length) + 2;
      out.push(`<h${level}>${applyHl(line.replace(/^#{1,4}\s+/, ''))}</h${level}>`);
      continue;
    }
    const ordered = /^(\d+)[.、)]\s+/.exec(line);
    const bullet = /^[-*+]\s+/.exec(line);
    if (ordered || bullet) {
      flushPara();
      const want = ordered ? 'ol' : 'ul';
      if (listType !== want) { closeList(); out.push(`<${want}>`); listType = want; }
      out.push(`<li>${applyHl(line.replace(/^(\d+[.、)]|[-*+])\s+/, ''))}</li>`);
      continue;
    }
    closeList();
    para.push(line.trim());
  }
  flushPara();
  closeList();

  let html = out.join('\n');
  html = html.replace(/\u0000BLOCK(\d+)\u0000/g, (m, i) => blocks[Number(i)]);
  return html;
}

async function api(path, options) {
  let res;
  try {
    res = await fetch(path, options);
  } catch (error) {
    noteApiFailure('网络请求失败');
    throw error;
  }
  // 隧道挂了会回一个网关错误页（HTML），先按文本读再解析，别让 JSON.parse 直接炸掉
  let data = {};
  try {
    const text = await res.text();
    data = text ? JSON.parse(text) : {};
  } catch (error) {
    data = {};
  }
  if (!res.ok) {
    if (res.status >= 500) noteApiFailure('服务器返回 HTTP ' + res.status);
    throw new Error(data.error || `请求失败 HTTP ${res.status}`);
  }
  connFailCount = 0;
  hideConnBar();
  return data;
}

function postJSON(path, body) {
  return api(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
}

/* ------------------------------------------------------------------ 视图 */

const TITLES = {
  home: ['概览', '题库 + 章节带学 + 模拟面试 + 学习打卡，全部跑在你自己电脑上'],
  checkin: ['学习打卡', '每天练多久、答了多少题、这周这月到底学了什么'],
  chapter: ['章节带学', '选一个章节，教练讲主线、出题、点评，进度自己记'],
  quiz: ['随机刷题', '离线抽题，答完由模型按 0–5 分点评'],
  interview: ['模拟面试', '40 分钟一对一，面试官只问不教'],
  videos: ['视频学习', '本地课程 + 全网公开视频，边看边记重点直接出 Word'],
  pkg: ['软件包与脚本', '搜包直达阿里云 / 腾讯云 / 华为云 / 清华镜像站与 GitHub，本地包也能上传'],
  resume: ['简历与话术', '读你本机的 resume.md，按目标岗位改写'],
  jobs: ['投递简历', '按经历筛岗位、按 JD 定制简历、一键背调，全平台直达'],
  settings: ['设置', '绑定模型、课程目录、资料目录']
};

/* 四个大模块：10 个功能一个都没少，只是收进对应的大类里 */
const GROUPS = [
  {
    key: 'learn', name: '打卡学习', icon: '📘', tint: 1,
    views: ['home', 'checkin', 'chapter', 'videos', 'pkg']
  },
  {
    key: 'drill', name: '刷题', icon: '✎', tint: 2,
    views: ['quiz', 'interview']
  },
  {
    key: 'resume', name: '简历', icon: '▦', tint: 3,
    views: ['resume', 'jobs']
  },
  {
    key: 'settings', name: '设置', icon: '⚙', tint: 4,
    views: ['settings']
  }
];

const VIEW_LABEL = {
  home: '概览', checkin: '学习打卡', chapter: '章节带学', videos: '视频学习', pkg: '软件包与脚本',
  quiz: '随机刷题', interview: '模拟面试', resume: '简历与话术', jobs: '投递简历', settings: '设置'
};

function groupOf(view) {
  return GROUPS.find((g) => g.views.indexOf(view) >= 0) || GROUPS[0];
}

/** 侧栏 / 手机抽屉共用的一套导航：4 个大模块，展开当前模块的子项 */
function renderNav() {
  const nav = document.getElementById('nav');
  if (!nav) return;
  nav.innerHTML = '<span class="nav-glider" id="navGlider" aria-hidden="true"></span>' + GROUPS.map((g) => {
    const single = g.views.length === 1;
    const subs = single ? '' : g.views.map((v) => `<button class="nav-item" data-view="${v}" data-group="${g.key}" aria-selected="${v === S.view}"><span>${VIEW_LABEL[v]}</span></button>`).join('');
    return `<div class="nav-group" data-group="${g.key}" data-tint="${g.tint}" data-single="${single}" data-open="${g.views.indexOf(S.view) >= 0 || single}">
      <button class="nav-group-head" data-group-toggle="${g.key}" aria-selected="${single && g.views[0] === S.view}">
        <i>${g.icon}</i><span>${g.name}</span><em>${single ? '' : g.views.length}</em>
      </button>
      ${subs ? `<div class="nav-sub">${subs}</div>` : ''}
    </div>`;
  }).join('');
  moveGlider();
}

/** 只展开当前模块 */
function syncNav(view) {
  const g = groupOf(view);
  for (const box of $$('.nav-group')) {
    const mine = box.dataset.group === g.key;
    box.dataset.open = String(mine);
    const head = box.querySelector('.nav-group-head');
    if (head) head.setAttribute('aria-selected', String(mine && box.dataset.single === 'true'));
  }
  for (const item of $$('.nav-item')) item.setAttribute('aria-selected', String(item.dataset.view === view));
  const label = document.getElementById('viewGroup');
  if (label) label.textContent = g.name;
  moveGlider();
}

function navOpen(open) {
  const side = document.querySelector('.side');
  const mask = document.getElementById('navMask');
  if (!side) return;
  const on = !!open && window.innerWidth <= 900;
  side.dataset.open = String(on);
  if (mask) mask.hidden = !on;
  document.body.classList.toggle('nav-open', on);
  const t = document.getElementById('titleSwitch');
  if (t) t.setAttribute('aria-expanded', String(on));
}


/* 每个模块一套浅色主题：整页底色 + 主色跟着换，切换时淡入 */
function applyTheme(name) {
  const view = document.getElementById(`view-${name}`);
  const theme = (view && view.dataset.theme) || 'sky';
  if (document.body.dataset.theme === theme) return;
  document.body.dataset.theme = theme;
  const wash = document.body;
  wash.classList.remove('theme-in');
  void wash.offsetWidth; // 强制重排，让动画每次都能重播
  wash.classList.add('theme-in');
}

/* 侧栏选中胶囊：跟着选中项滑动，像 macOS 的滑块 */
function moveGlider() {
  const nav = document.getElementById('nav');
  const glider = document.getElementById('navGlider');
  const active = nav && nav.querySelector('.nav-item[aria-selected="true"]');
  if (!nav || !glider) return;
  if (!active) { glider.dataset.ready = 'false'; return; }
  const navBox = nav.getBoundingClientRect();
  const box = active.getBoundingClientRect();
  if (!box.height) { glider.dataset.ready = 'false'; return; }
  glider.style.height = `${box.height}px`;
  glider.style.transform = `translateY(${box.top - navBox.top}px)`;
  glider.dataset.ready = 'true';
}

function goView(name, keepHash = false) {
  if (!TITLES[name]) return;
  S.view = name;
  for (const view of $$('.view')) view.dataset.active = String(view.id === `view-${name}`);
  syncNav(name);
  $('#viewTitle').textContent = TITLES[name][0];
  $('#viewSub').textContent = TITLES[name][1];
  applyTheme(name);
  moveGlider();
  if (window.innerWidth <= 900) navOpen(false);
  if (!keepHash) {
    try { history.replaceState(null, '', `#${name}`); } catch (error) { /* 忽略 */ }
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (name === 'settings') { loadErrorLogs(); loadLanInfo(); }
  if (name === 'checkin') loadCheckin();
  if (name === 'chapter' && S.bank) renderChapterQa();
  if (name === 'videos' && !$$('#videoList .video-row').length) scanVideos();
  if (name === 'pkg') pkgInit();
  if (name === 'jobs') jobsInit();
}

async function loadLanInfo() {
  const body = $('#lanBody');
  if (!body) return;
  try {
    const data = await api('/api/net/lan');
    if (!data || !data.url) {
      body.innerHTML = '没读到局域网地址，确认电脑连着 WiFi。';
      return;
    }
    body.innerHTML =
      `<div style="font-size:19px;font-weight:700;letter-spacing:.3px">${data.url}</div>` +
      `<div style="margin-top:6px">手机连同一个 WiFi 后打开这个地址` +
      (data.code ? `；公网访问码 <b>${data.code}</b>` : '') +
      '</div>';
    const copy = $('#lanCopy');
    if (copy) {
      copy.hidden = false;
      copy.onclick = async () => {
        try {
          await navigator.clipboard.writeText(data.url);
          copy.textContent = '已复制';
          setTimeout(() => { copy.textContent = '复制地址'; }, 1500);
        } catch (error) { /* 复制失败就算了 */ }
      };
    }
    const codeBtn = $('#lanCodeBtn');
    if (codeBtn && data.code) {
      codeBtn.hidden = false;
      codeBtn.onclick = () => { codeBtn.textContent = `访问码 ${data.code}`; };
    }
  } catch (error) {
    body.innerHTML = '读取失败：' + error.message;
  }
}
async function loadErrorLogs() {
  const box = $('#logBox');
  if (!box) return;
  try {
    const data = await api('/api/logs');
    const lines = data.lines || [];
    if (!lines.length) {
      box.innerHTML = '<div class="diag-row" data-ok="true"><b>✓</b><span>还没有调用失败记录。</span></div>';
      return;
    }
    box.innerHTML = lines
      .slice(-8)
      .reverse()
      .map((line) => `<div class="diag-row" data-ok="false"><b>!</b><span>${line.replace(/</g, '&lt;')}</span></div>`)
      .join('');
  } catch (error) {
    box.innerHTML = '';
  }
}

function viewFromHash() {
  const raw = String(location.hash || '').replace(/^#\/?/, '').trim();
  return TITLES[raw] ? raw : 'home';
}

/* ------------------------------------------------------------------ 聊天渲染 */

function chatHost(kind) {
  return kind === 'chapter' ? $('#chapterChat') : kind === 'interview' ? $('#interviewChat') : $('#resumeChat');
}

const EMPTY_HINTS = {
  chapter: '从右上角「讲本章主线」开始，或者直接在下面提一个问题。每答一题，教练按「结论 → 缺什么 → 满分答法 → 追问」来评。',
  interview: '点「开始面试」，面试官会先让你自我介绍。整场只提问不给答案；想收尾就点「结束并复盘」。',
  resume: '点上面任意一张卡，或者直接说「把我的简历按运维岗改一版」。生成的内容可以保存成 Markdown。'
};

function appendBubble(kind, role, content, streaming = false) {
  const host = chatHost(kind);
  host.querySelector('.chat-empty')?.remove();
  const wrap = document.createElement('div');
  wrap.className = `msg ${role}`;
  const avatar = document.createElement('div');
  avatar.className = 'avatar';
  avatar.textContent = role === 'user' ? '我' : '教';
  const bubble = document.createElement('div');
  bubble.className = 'bubble';

  if (role === 'assistant' && streaming) {
    const think = document.createElement('details');
    think.className = 'think';
    think.hidden = true;
    think.open = true;
    const summary = document.createElement('summary');
    summary.textContent = '思考中…';
    const thinkBody = document.createElement('div');
    thinkBody.className = 'think-body';
    think.append(summary, thinkBody);
    const answer = document.createElement('div');
    answer.className = 'answer';
    answer.innerHTML = '<span class="typing">思考中…</span>';
    bubble.append(think, answer);
    bubble.think = think;
    bubble.thinkBody = thinkBody;
    bubble.thinkSummary = summary;
    bubble.answer = answer;
  } else if (role === 'assistant') {
    bubble.innerHTML = md(content);
  } else {
    bubble.textContent = content;
  }

  wrap.append(avatar, bubble);
  host.append(wrap);
  host.scrollTop = host.scrollHeight;
  return bubble;
}

function paintAnswer(bubble, html) {
  (bubble.answer || bubble).innerHTML = html;
}

function paintThinking(bubble, text) {
  if (!bubble.think) return;
  bubble.think.hidden = false;
  bubble.thinkSummary.textContent = `思考过程（${text.length} 字，点标题折叠）`;
  bubble.thinkBody.textContent = text;
  const host = bubble.closest('.chat');
  if (host) host.scrollTop = host.scrollHeight;
}

function renderHistory(kind, messages) {
  const host = chatHost(kind);
  host.replaceChildren();
  if (!messages.length) {
    const hint = document.createElement('div');
    hint.className = 'chat-empty';
    hint.textContent = EMPTY_HINTS[kind] || '开始吧。';
    host.append(hint);
    return;
  }
  for (const item of messages) {
    const bubble = appendBubble(kind, item.role, item.content);
    if (item.role === 'assistant') bubble.innerHTML = md(item.content);
  }
}

/**
 * 流式请求 /api/chat
 */
async function streamChat(mode, messages, { extra = {}, onDelta, onReasoning, onDone, onError } = {}) {
  if (S.streaming) { toast('上一条还在生成，稍等'); return; }
  S.streaming = true;
  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mode, messages, ...extra })
  });

  if (!res.ok || !res.body) {
    S.streaming = false;
    const data = await res.json().catch(() => ({}));
    onError?.(data.error || `HTTP ${res.status}`);
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let full = '';
  let reasoning = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split('\n\n');
    buffer = parts.pop() || '';
    for (const part of parts) {
      const line = part.trim();
      if (!line.startsWith('data:')) continue;
      let payload;
      try { payload = JSON.parse(line.slice(5).trim()); } catch (e) { continue; }
      if (payload.reasoning) {
        reasoning += payload.reasoning;
        onReasoning?.(reasoning);
      } else if (payload.delta) {
        full += payload.delta;
        onDelta?.(full);
      } else if (payload.phase === 'done') {
        full = payload.text || full;
      } else if (payload.phase === 'error') {
        S.streaming = false;
        onError?.(payload.message || '生成失败');
        return;
      }
    }
  }

  S.streaming = false;
  onDone?.(full);
}

/* ------------------------------------------------------------------ 章节带学 */

function chapterData() {
  if (!S.bank) return null;
  return S.bank.domains.find((d) => d.name === S.chapter) || S.bank.domains[0];
}

function chapterMessages() {
  if (!S.chat.chapter[S.chapter]) S.chat.chapter[S.chapter] = [];
  return S.chat.chapter[S.chapter];
}

/* 章节手风琴：点主标题，题目与答案就在标题下方展开 */
let chapterOpen = null;
let chapterStageRef = null;

function chapterStageEl() {
  // 展开区会被「摘下来—挂回去」，所以留一个稳定引用，别每次都靠 getElementById 找
  if (!chapterStageRef || !chapterStageRef.isConnected) {
    const found = document.getElementById('chapterStage');
    if (found) chapterStageRef = found;
  }
  return chapterStageRef;
}

function placeChapterStage(name) {
  const stage = chapterStageEl();
  if (!stage) return;
  if (!name) {
    stage.hidden = true;
    return;
  }
  const card = Array.from(document.querySelectorAll('.ch-card')).find((c) => c.dataset.name === name);
  if (!card) {
    stage.hidden = true;
    return;
  }
  const slot = card.querySelector('.ch-slot');
  if (slot && stage.parentElement !== slot) slot.append(stage);
  stage.hidden = false;
  stage.dataset.chapter = name;
  card.classList.add('is-open');
  const head = card.querySelector('.ch-head');
  if (head) head.setAttribute('aria-expanded', 'true');
}

function toggleChapter(name) {
  if (chapterOpen === name) {
    chapterOpen = null;
    renderChapters();
    const stage = chapterStageEl();
    if (stage) stage.hidden = true;
    return;
  }
  chapterOpen = name;
  S.chapter = name;
  renderChapters();
  placeChapterStage(name);
  setChapterMode('qa');
  renderChapterQa();
  renderHistory('chapter', chapterMessages());
}

function renderChapters() {
  const host = $('#chapterNav');
  if (!host) return;
  const stage = chapterStageEl();
  if (stage && stage.parentElement) stage.remove(); // 先摘出来，等卡片重建完再挂回去，避免被 replaceChildren 一起删掉
  host.replaceChildren();
  for (const domain of S.bank.domains) {
    const total = domain.items.length || 1;
    const answered = domain.items.filter((i) => S.progress.questions[i.id]).length;
    const pct = Math.round((answered / total) * 100);
    const open = domain.name === chapterOpen;

    const card = document.createElement('section');
    card.className = `ch-card${open ? ' is-open' : ''}`;
    card.dataset.name = domain.name;

    const lvCount = countLevels(domain.items);
    const subLine = `<em class="ch-subs">基础 ${lvCount.base} · 进阶 ${lvCount.adv} · 高阶 ${lvCount.senior}</em>`;

    const head = document.createElement('button');
    head.type = 'button';
    head.className = 'ch-head';
    head.setAttribute('aria-expanded', String(open));
    head.innerHTML = `<span class="ch-caret">▸</span>
      <span class="ch-name">${escapeHtml(domain.name)}${subLine}</span>
      <span class="ch-meta">${domain.items.length} 题 · 已练 ${answered}</span>
      <i class="bar"><em style="width:${pct}%"></em></i>`;
    head.addEventListener('click', () => toggleChapter(domain.name));

    const slot = document.createElement('div');
    slot.className = 'ch-slot';
    card.append(head, slot);
    host.append(card);
  }
  if (chapterOpen) {
    placeChapterStage(chapterOpen);
  } else if (stage) {
    // 收起时停到隐藏的停车位里，别让它被丢弃（里面还有问教练的对话节点）
    const park = document.getElementById('chapterPark');
    if (park && stage.parentElement !== park) park.append(stage);
    stage.hidden = true;
  }
  const title = $('#chapterTitle');
  if (title) title.textContent = chapterOpen || '章节题目与答案';
}

/* ---- 我的笔记（《Linux笔记.pdf》按日期切好）：一级标题是日期，点开那天看内容 ---- */

const NOTE_S = { loaded: false, loading: false, days: [], open: -1, cache: new Map() };

function setChapterTab(tab) {
  $$('#chapterTab .chip').forEach((chip) => chip.setAttribute('aria-pressed', String(chip.dataset.tab === tab)));
  const nav = $('#chapterNav');
  const notes = $('#notesNav');
  const hint = $('#chapterListHint');
  const title = $('#chapterListTitle');
  if (nav) nav.hidden = tab !== 'bank';
  if (notes) notes.hidden = tab !== 'notes';
  if (hint) {
    hint.textContent = tab === 'notes'
      ? '按日期分：点日期展开那天记了什么，⭐ 开头的是重点'
      : '四个部分：点主标题展开，题目按子章节分段列；答案默认隐藏';
  }
  if (title) {
    title.textContent = tab === 'notes'
      ? (NOTE_S.loaded ? `${NOTE_S.days.length} 天笔记` : '我的笔记')
      : `${S.bank?.domains?.length || 4} 个部分`;
  }
  if (tab === 'notes') {
    const stage = chapterStageEl();
    if (stage) stage.hidden = true;
    loadNoteBook();
  }
}

async function loadNoteBook() {
  const host = $('#notesNav');
  if (NOTE_S.loaded) { renderNoteDays(); return; }
  if (NOTE_S.loading) return;
  NOTE_S.loading = true;
  if (host) host.innerHTML = '<p class="muted note-loading">正在读笔记…</p>';
  try {
    const data = await api('/api/notesbook');
    if (!data || !data.ok) {
      if (host) host.innerHTML = `<p class="muted note-loading">${escapeHtml(data?.error || '还没有导入笔记')}</p>`;
      return;
    }
    NOTE_S.days = data.days || [];
    NOTE_S.loaded = true;
    const title = $('#chapterListTitle');
    if (title) title.textContent = `${NOTE_S.days.length} 天笔记`;
    renderNoteDays();
  } catch (error) {
    if (host) host.innerHTML = `<p class="muted note-loading">读取失败：${escapeHtml(error.message)}</p>`;
  } finally {
    NOTE_S.loading = false;
  }
}

function renderNoteDays() {
  const host = $('#notesNav');
  if (!host) return;
  host.replaceChildren();
  if (!NOTE_S.days.length) {
    host.innerHTML = '<p class="muted note-loading">笔记里没找到日期标题</p>';
    return;
  }
  for (const day of NOTE_S.days) {
    const open = NOTE_S.open === day.i;
    const card = document.createElement('section');
    card.className = `ch-card note-card${open ? ' is-open' : ''}`;

    const head = document.createElement('button');
    head.type = 'button';
    head.className = 'ch-head note-head';
    head.setAttribute('aria-expanded', String(open));
    const range = day.pageTo > day.pageFrom ? `p${day.pageFrom}-${day.pageTo}` : `p${day.pageFrom}`;
    head.innerHTML = `<span class="ch-caret">▸</span>
      <span class="ch-name note-date">${escapeHtml(day.date)}</span>
      <span class="note-sub">${escapeHtml(day.title || '')}</span>
      <span class="ch-meta">${range} · ${day.chars} 字</span>`;
    head.addEventListener('click', () => toggleNoteDay(day.i));

    const body = document.createElement('div');
    body.className = 'note-body';
    body.hidden = !open;
    card.append(head, body);
    host.append(card);
    if (open) fillNoteBody(day.i, body);
  }
}

function toggleNoteDay(i) {
  NOTE_S.open = NOTE_S.open === i ? -1 : i;
  renderNoteDays();
}

async function fillNoteBody(i, body) {
  if (!body) return;
  if (NOTE_S.cache.has(i)) { renderNoteParas(body, NOTE_S.cache.get(i)); return; }
  body.innerHTML = '<p class="muted note-loading">正在展开…</p>';
  try {
    const d = await api(`/api/notesbook/${i}`);
    const paras = d.paras || [];
    NOTE_S.cache.set(i, paras);
    renderNoteParas(body, paras);
  } catch (error) {
    body.innerHTML = `<p class="muted note-loading">读不出来：${escapeHtml(error.message)}</p>`;
  }
}

function renderNoteParas(body, paras) {
  body.replaceChildren();
  if (!paras.length) {
    body.innerHTML = '<p class="muted note-loading">这一天只有标题，没有正文</p>';
    return;
  }
  for (const p of paras) {
    const div = document.createElement('p');
    div.className = 'note-para';
    if (/^[⭐★*]/.test(p)) div.classList.add('is-star');
    div.textContent = p;
    body.append(div);
  }
}

$$('#chapterTab .chip').forEach((chip) => {
  chip.addEventListener('click', () => setChapterTab(chip.dataset.tab));
});

/* ---- 章节题目与答案（点章节标题进来就能看题、答案默认隐藏） ---- */

const qaOpen = new Set();

function chapterItemById(id) {
  const domain = chapterData();
  return domain ? domain.items.find((it) => it.id === id) : null;
}

function setChapterMode(mode) {
  $$('#chapterMode .chip').forEach((chip) => chip.setAttribute('aria-pressed', String(chip.dataset.mode === mode)));
  $('#chapterQa')?.classList.toggle('is-hidden', mode !== 'qa');
  $('#chapterChat')?.classList.toggle('is-hidden', mode !== 'coach');
  $('#chapterComposer')?.classList.toggle('is-hidden', mode !== 'coach');
  if (mode === 'qa') renderChapterQa();
}

/* 难度只认三档：基础 / 进阶 / 高阶 */
function countLevels(items) {
  const out = { base: 0, adv: 0, senior: 0 };
  for (const it of items || []) {
    const lv = it.level || '基础';
    if (lv === '基础') out.base += 1;
    else if (lv === '高阶') out.senior += 1;
    else out.adv += 1;
  }
  return out;
}

function renderChapterQa() {
  const host = $('#chapterQaList');
  const domain = chapterData();
  if (!host || !domain) return;

  const total = domain.items.length;
  const answered = domain.items.filter((it) => S.progress.questions[it.id]).length;
  const lv = countLevels(domain.items);
  const hint = $('#chapterQaHint');
  if (hint) {
    hint.textContent = `${domain.name} · 共 ${total} 题（基础 ${lv.base} / 进阶 ${lv.adv} / 高阶 ${lv.senior}）· 已练 ${answered} 题`;
  }
  const filterHint = $('#chapterQaFilterHint');
  if (filterHint) filterHint.textContent = `${qaOpen.size} 个答案已展开`;

  // 顺序就是题库里的顺序：原始题按《面试题.pdf》的先后排前面，后搜集的接在所属部分末尾。
  // 这里只按数组顺序渲染，不分组、不插小标题、不重排，避免打乱原始题序
  const itemHtml = (it) => {
    const open = qaOpen.has(it.id);
    const level = it.level || '基础';
    const seq = String(it.id || '').replace(/^Q/, '');
    return `<div class="search-item qa-item" data-id="${escapeHtml(it.id)}">
        <div class="search-head">
          <span class="tag">${escapeHtml(it.id)}</span>
          <span class="tag${it.hot ? ' hot' : ''}">${escapeHtml(level)}</span>
          <b>${escapeHtml(it.q || '')}</b>
          <button class="btn small qa-toggle${open ? ' ghost' : ''}" data-id="${escapeHtml(it.id)}">${open ? '隐藏答案' : '显示答案'}</button>
        </div>
        <div class="search-body qa-answer${open ? ' is-open' : ''}"${open ? '' : ' hidden'}>
          <div class="qa-inner">
            <div class="rich">${md(it.a || '（这题题库里还没写答案，可以让教练补）')}</div>
            ${it.follow ? `<p class="qa-follow">追问：${escapeHtml(it.follow)}</p>` : ''}
            <div class="row">
              <button class="btn small ghost" data-act="teach" data-id="${escapeHtml(it.id)}">让教练讲这题</button>
              <button class="btn small ghost" data-act="quiz" data-id="${escapeHtml(it.id)}">拿这题考我</button>
              <span class="qa-count">第 ${seq} 题</span>
            </div>
          </div>
        </div>
      </div>`;
  };

  host.innerHTML = domain.items.map(itemHtml).join('');
}

function toggleQaAnswer(id) {
  if (!id) return;
  const item = document.querySelector(`.qa-item[data-id="${id}"]`);
  if (!item) return;
  const body = item.querySelector('.search-body');
  const btn = item.querySelector('.qa-toggle');
  const willOpen = body ? body.hidden : !qaOpen.has(id);
  if (willOpen) qaOpen.add(id);
  else qaOpen.delete(id);
  if (body) {
    if (willOpen) {
      body.hidden = false;
      // 下一帧再加类，让 grid-template-rows 0fr→1fr 真正产生过渡
      requestAnimationFrame(() => body.classList.add('is-open'));
    } else {
      body.classList.remove('is-open');
      window.setTimeout(() => { if (!body.classList.contains('is-open')) body.hidden = true; }, 360);
    }
  }
  if (btn) {
    btn.textContent = willOpen ? '隐藏答案' : '显示答案';
    btn.classList.toggle('ghost', willOpen);
  }
  const filterHint = $('#chapterQaFilterHint');
  if (filterHint) filterHint.textContent = `${qaOpen.size} 个答案已展开`;
}

function setAllQaAnswers(open) {
  const domain = chapterData();
  if (!domain) return;
  if (open) domain.items.forEach((it) => qaOpen.add(it.id));
  else qaOpen.clear();
  renderChapterQa();
}

async function sendChapter(text) {
  const messages = chapterMessages();
  if (text) messages.push({ role: 'user', content: text });
  renderHistory('chapter', messages);
  const bubble = appendBubble('chapter', 'assistant', '', true);

  await streamChat('chapter', messages, {
    extra: { chapter: S.chapter, fast: typeof Call !== 'undefined' && Call.active },
    onDelta: (full) => {
      paintAnswer(bubble, `${md(full)}<span class="caret"></span>`);
      const host = chatHost('chapter');
      host.scrollTop = host.scrollHeight;
      if (typeof Call !== 'undefined' && Call.active) Call.onModelText(full);
    },
    onReasoning: (text) => paintThinking(bubble, text),
    onDone: (full) => {
      messages.push({ role: 'assistant', content: full });
      paintAnswer(bubble, md(full));
      saveChapterChat();
      if (typeof Call !== 'undefined' && Call.active) Call.onModelDone(full);
    },
    onError: (message) => {
      paintAnswer(bubble, `<span class="error">${escapeHtml(message)}</span>`);
      if (typeof Call !== 'undefined' && Call.active) Call.onError(message);
    }
  });
}

function saveChapterChat() {
  fetch('/api/output', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: `章节-${S.chapter}`,
      content: chapterMessages().map((m) => `**${m.role === 'user' ? '我' : '教练'}**：\n\n${m.content}`).join('\n\n---\n\n')
    })
  }).catch(() => {});
}

/* ------------------------------------------------------------------ 刷题 */

function poolQuestions() {
  const items = [];
  for (const domain of S.bank.domains) {
    if (S.quiz.chapter && domain.name !== S.quiz.chapter) continue;
    for (const item of domain.items) {
      if (S.quiz.level && item.level !== S.quiz.level) continue;
      items.push({ item, chapter: domain.name });
    }
  }
  return items;
}

function drawQuestion() {
  const pool = poolQuestions();
  if (!pool.length) { toast('这个筛选下没有题'); return; }
  const pick = pool[Math.floor(Math.random() * pool.length)];
  S.quiz.item = pick;
  $('#quizId').textContent = pick.item.id;
  $('#quizLevelTag').textContent = pick.item.level;
  $('#quizChapterTag').textContent = pick.chapter;
  $('#quizHot').hidden = !pick.item.hot;
  $('#quizQ').textContent = pick.item.q;
  $('#quizAnswer').value = '';
  $('#quizReference').hidden = true;
  $('#quizReference').innerHTML = md(pick.item.a);
  $('#quizGrade').hidden = true;
  $('#quizGrade').innerHTML = '';
  renderQuizStats();
}

function renderQuizStats() {
  const values = Object.values(S.progress.questions || {});
  const total = values.length;
  const avg = total ? (values.reduce((sum, v) => sum + (v.best || 0), 0) / total).toFixed(1) : '—';
  const strong = values.filter((v) => (v.best || 0) >= 4).length;
  $('#quizStats').innerHTML = `
    <div class="stat"><b>${total}</b><span>练过的题</span></div>
    <div class="stat"><b>${avg}</b><span>平均最高分（满分 5）</span></div>
    <div class="stat"><b>${strong}</b><span>已达 4 分以上</span></div>`;
}

async function submitGrade() {
  const item = S.quiz.item;
  if (!item) { toast('先抽一题'); return; }
  const answer = $('#quizAnswer').value.trim();
  if (!answer) { toast('先写点答案，或者写「不会」'); return; }

  const box = $('#quizGrade');
  box.hidden = false;
  box.innerHTML = '<p class="muted">评分中…</p>';

  try {
    const data = await postJSON('/api/grade', { questionId: item.item.id, answer });
    if (data.error) throw new Error(data.error);
    const r = data.result;
    box.innerHTML = `
      <div class="grade-head">
        <div class="score" data-score="${r.score}"><b>${r.score}</b><span>/5</span></div>
        <div>
          <p class="verdict">${escapeHtml(r.verdict || '')}</p>
          <p class="muted">${escapeHtml(r.chapter || '')} · ${escapeHtml(item.item.id)}</p>
        </div>
      </div>
      ${r.good?.length ? `<div class="grade-block good"><h4>答对的</h4><ul>${r.good.map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ul></div>` : ''}
      ${r.gaps?.length ? `<div class="grade-block gap"><h4>要补的</h4><ul>${r.gaps.map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ul></div>` : ''}
      <div class="grade-block"><h4>满分答法</h4><div class="rich">${md(r.model)}</div></div>
      ${r.follow ? `<div class="grade-block"><h4>追问</h4><p>${escapeHtml(r.follow)}</p></div>` : ''}
      <div class="row"><button class="btn small" id="quizNext">下一题 →</button></div>`;

    $('#quizNext')?.addEventListener('click', drawQuestion);
    S.progress.questions = { ...S.progress.questions, [r.questionId]: data.progress };
    renderQuizStats();
    renderMastery();
    renderHomeStats();
  } catch (error) {
    box.innerHTML = `<p class="error">${escapeHtml(error.message)}</p>`;
  }
}

/* ------------------------------------------------------------------ 模拟面试 */

function renderSteps(active = 0) {
  const host = $('#steps');
  host.replaceChildren();
  STEPS.forEach((step, index) => {
    const div = document.createElement('div');
    div.className = 'step';
    div.dataset.state = index < active ? 'done' : index === active ? 'doing' : 'todo';
    div.innerHTML = `<i>${index + 1}</i><b>${step.name}</b><span>${step.time}</span>`;
    host.append(div);
  });
}

function paintClock() {
  const el = $('#clock');
  const m = String(Math.floor(S.timer.left / 60)).padStart(2, '0');
  const s = String(S.timer.left % 60).padStart(2, '0');
  el.textContent = `${m}:${s}`;
  el.dataset.low = String(S.timer.left <= 300);
}

function startInterview(greet = true) {
  if (!S.timer.running) {
    S.timer.running = true;
    S.timer.id = setInterval(() => {
      S.timer.left = Math.max(0, S.timer.left - 1);
      paintClock();
      if (S.timer.left === 0) {
        clearInterval(S.timer.id);
        S.timer.running = false;
        toast('时间到，点「结束并复盘」让面试官收尾');
      }
    }, 1000);
  }
  if (greet && !S.chat.interview.length) {
    sendInterview('你好，我准备好了，我们开始吧。', { silentUser: false });
  }
}

async function sendInterview(text, { silentUser = false } = {}) {
  const messages = S.chat.interview;
  if (text && !silentUser) messages.push({ role: 'user', content: text });
  else if (text && silentUser) messages.push({ role: 'user', content: text });
  renderHistory('interview', messages);
  const bubble = appendBubble('interview', 'assistant', '', true);
  let lastPhase = 0;

  await streamChat('interview', messages, {
    extra: { fast: typeof Call !== 'undefined' && Call.active },
    onDelta: (full) => {
      paintAnswer(bubble, `${md(full)}<span class="caret"></span>`);
      const host = chatHost('interview');
      host.scrollTop = host.scrollHeight;
      const hits = full.match(/进入下一环节/g);
      if (hits && hits.length > lastPhase) {
        lastPhase = hits.length;
        renderSteps(Math.min(STEPS.length - 1, lastPhase));
      }
      if (typeof Call !== 'undefined' && Call.active) Call.onModelText(full);
    },
    onReasoning: (text) => paintThinking(bubble, text),
    onDone: (full) => {
      messages.push({ role: 'assistant', content: full });
      paintAnswer(bubble, md(full));
      if (!S.reporting && $('#reportPanel').hidden && /总分|复盘报告|五个维度/.test(full)) {
        finishInterview();
      }
      if (typeof Call !== 'undefined' && Call.active) Call.onModelDone(full);
    },
    onError: (message) => {
      paintAnswer(bubble, `<span class="error">${escapeHtml(message)}</span>`);
      if (typeof Call !== 'undefined' && Call.active) Call.onError(message);
    }
  });
}

async function finishInterview() {
  if (!S.chat.interview.length) { toast('还没开始面试'); return; }
  if (S.reporting) return;
  S.reporting = true;
  clearInterval(S.timer.id);
  S.timer.running = false;
  const panel = $('#reportPanel');
  panel.hidden = false;
  $('#reportBody').innerHTML = '<p class="muted">正在生成复盘…</p>';
  panel.scrollIntoView({ behavior: 'smooth', block: 'start' });

  try {
    const data = await postJSON('/api/report', { messages: S.chat.interview.slice(-30) });
    const r = data.report;
    $('#reportBody').innerHTML = `
      <div class="report-head">
        <div class="score big" data-score="${Math.round(r.total / 20)}"><b>${r.total}</b><span>/100</span></div>
        <div><p class="verdict">${escapeHtml(r.verdict || '')}</p><p class="muted">${r.rounds} 轮问答</p></div>
      </div>
      <div class="dims">
        ${(r.dims || []).map((d) => `
          <div class="dim">
            <span>${escapeHtml(d.name)}</span>
            <i class="bar"><em style="width:${Math.max(0, Math.min(100, (Number(d.score) || 0) * 10))}%"></em></i>
            <b>${Number(d.score) || 0}/10</b>
            <p>${escapeHtml(d.note || '')}</p>
          </div>`).join('')}
      </div>
      ${r.top3?.length ? `<div class="grade-block gap"><h4>最该改的表达问题</h4><ul>${r.top3.map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ul></div>` : ''}
      ${r.plan?.length ? `<div class="grade-block"><h4>下一步</h4><ol>${r.plan.map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ol></div>` : ''}`;
    S.lastReport = r;
    S.progress.sessions = [r, ...(S.progress.sessions || [])];
    renderRecentSessions();
    renderHomeStats();
  } catch (error) {
    $('#reportBody').innerHTML = `<p class="error">${escapeHtml(error.message)}</p>`;
  } finally {
    S.reporting = false;
  }
}

function reportMarkdown() {
  const r = S.lastReport;
  if (!r) return '';
  return [
    `# 面试复盘 ${new Date().toLocaleString('zh-CN')}`,
    '',
    `**总分**：${r.total}/100　${r.verdict || ''}`,
    '',
    '## 维度',
    ...(r.dims || []).map((d) => `- ${d.name}：${d.score}/10 —— ${d.note || ''}`),
    '',
    '## 最该改的表达问题',
    ...(r.top3 || []).map((x, i) => `${i + 1}. ${x}`),
    '',
    '## 下一步',
    ...(r.plan || []).map((x, i) => `${i + 1}. ${x}`)
  ].join('\n');
}

/* ------------------------------------------------------------------ 视频 */

/* 播一个文件：桌面点列表、手机点列表、上一集/下一集、连播都走这里 */
function playRel(item) {
  if (!item) return;
  const player = $('#player');
  if (!player) return;
  player.src = `/api/media?rel=${encodeURIComponent(item.rel)}`;
  player.dataset.rel = item.rel;
  player.playbackRate = S.video.rate || 1;
  player.play().catch(() => {});
  S.video.rel = item.rel;
  const info = $('#playerInfo');
  info.textContent = item.name;
  info.title = item.rel;
  for (const row of $$('#videoList .video-row')) {
    if (row.dataset.rel === item.rel) {
      row.setAttribute('aria-selected', 'true');
      row.scrollIntoView({ block: 'nearest' });
    } else {
      row.removeAttribute('aria-selected');
    }
  }
  if (['mkv', 'avi', 'flv', 'wmv'].includes(String(item.ext || '').toLowerCase())) {
    info.textContent = `${item.name}（${item.ext} 浏览器可能不支持声音/画面，可用本地播放器打开）`;
  }
  noteAttach(item.rel, item.name);
}

/* 上一集 / 下一集：按列表显示顺序（文件夹层级先文件后子目录）走 */
function stepVideo(delta) {
  const files = S.video.files || [];
  if (!files.length) {
    toast('先扫描课程目录');
    return;
  }
  if (!S.video.rel) {
    playRel(files[0]);
    return;
  }
  const index = files.findIndex((f) => f.rel === S.video.rel);
  if (index < 0) {
    toast('当前视频不在这个目录里，重新点列表选一个');
    return;
  }
  const next = files[index + delta];
  if (!next) {
    toast(delta > 0 ? '已经是最后一集' : '已经是第一集');
    return;
  }
  playRel(next);
  toast(delta > 0 ? `下一集：${next.name.slice(0, 26)}` : `上一集：${next.name.slice(0, 26)}`);
}

/* 快进/后退：默认 10 秒，按住 shift 一次 30 秒 */
function seekBy(seconds) {
  const player = $('#player');
  if (!player || !player.src) {
    toast('先选一个视频');
    return;
  }
  const duration = player.duration;
  let target = player.currentTime + seconds;
  if (!Number.isFinite(duration)) {
    player.currentTime = Math.max(0, target);
    return;
  }
  if (target < 0) target = 0;
  if (target > duration - 0.3) target = Math.max(0, duration - 0.5);
  player.currentTime = target;
}

function bindPlayerControls() {
  const player = $('#player');
  if (!player || player.dataset.bound === '1') return;
  player.dataset.bound = '1';

  $('#playerPrev')?.addEventListener('click', () => stepVideo(-1));
  $('#playerNext')?.addEventListener('click', () => stepVideo(1));
  $('#playerBack')?.addEventListener('click', (event) => seekBy(event.shiftKey ? -30 : -10));
  $('#playerFwd')?.addEventListener('click', (event) => seekBy(event.shiftKey ? 30 : 10));

  const auto = $('#playerAuto');
  if (auto) {
    const paint = () => {
      auto.textContent = S.video.autoplay ? '连播 · 开' : '连播 · 关';
      auto.setAttribute('aria-pressed', String(S.video.autoplay));
    };
    paint();
    auto.addEventListener('click', () => {
      S.video.autoplay = !S.video.autoplay;
      paint();
      toast(S.video.autoplay ? '播完自动下一集' : '播完停在当前集');
    });
  }

  const rate = $('#playerRate');
  if (rate) {
    const rates = [1, 1.25, 1.5, 2];
    const paint = () => {
      const r = S.video.rate || 1;
      rate.textContent = `${r}x`;
      rate.setAttribute('aria-pressed', String(r !== 1));
    };
    S.video.rate = S.video.rate || 1;
    player.playbackRate = S.video.rate;
    paint();
    rate.addEventListener('click', () => {
      const rates2 = rates;
      const i = rates2.indexOf(S.video.rate || 1);
      S.video.rate = rates2[(i + 1) % rates2.length];
      player.playbackRate = S.video.rate;
      paint();
      toast(`播放速度 ${S.video.rate}x`);
    });
  }

  // 播放器拿到焦点后可以用键盘：← → 快退快进，Alt+← → 上一集/下一集，空格播放暂停
  player.setAttribute('tabindex', '0');
  player.addEventListener('keydown', (event) => {
    if (event.altKey && event.key === 'ArrowLeft') { event.preventDefault(); stepVideo(-1); return; }
    if (event.altKey && event.key === 'ArrowRight') { event.preventDefault(); stepVideo(1); return; }
    if (event.key === 'ArrowLeft') { event.preventDefault(); seekBy(event.shiftKey ? -30 : -10); return; }
    if (event.key === 'ArrowRight') { event.preventDefault(); seekBy(event.shiftKey ? 30 : 10); }
  });

  player.addEventListener('ended', () => {
    if (S.video.autoplay && S.video.rel) stepVideo(1);
  });
}

/* 单个视频行：点一下就在右边播，同时把「边看边记」挂到这个文件上 */
function videoRow(item, depth) {
  const row = document.createElement('button');
  row.className = 'video-row';
  row.type = 'button';
  row.dataset.rel = item.rel;
  row.style.setProperty('--depth', String(Math.min(depth, 4)));
  row.innerHTML = `<span class="ext">${escapeHtml(item.ext)}</span>
    <span class="vt"><b>${escapeHtml(item.name)}</b><span>${(item.size / 1048576).toFixed(1)} MB</span></span>`;
  row.addEventListener('click', () => {
    playRel(item);
    // 手机是上下排布，列表很长：选完自动把播放器滚到眼前，不然还以为没反应
    if (window.matchMedia('(max-width: 720px)').matches) {
      setTimeout(() => {
        const player = $('#player');
        if (player) player.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 80);
    }
  });
  return row;
}

/* 按原文件夹层级铺开：文件夹在前，可点标题折叠；层级靠缩进体现，和你资源管理器里一样 */
function flattenVideoTree(node, bag = []) {
  for (const file of node.files || []) bag.push(file);
  for (const dir of node.dirs || []) flattenVideoTree(dir, bag);
  return bag;
}

function videoTree(node, depth) {
  const frag = document.createDocumentFragment();
  for (const file of node.files || []) frag.append(videoRow(file, depth + 1));
  for (const dir of node.dirs || []) {
    const box = document.createElement('div');
    box.className = 'vdir-box';
    const head = document.createElement('button');
    head.type = 'button';
    head.className = 'vdir';
    head.setAttribute('aria-expanded', 'true');
    head.style.setProperty('--depth', String(Math.min(depth, 4)));
    head.innerHTML = `<span class="caret"></span>
      <b>${escapeHtml(dir.name)}</b>
      <span class="cnt">${dir.count}</span>`;
    const kids = document.createElement('div');
    kids.className = 'vchildren';
    kids.append(videoTree(dir, depth + 1));
    head.addEventListener('click', () => {
      const willOpen = kids.hidden;
      kids.hidden = !willOpen;
      head.setAttribute('aria-expanded', String(willOpen));
    });
    box.append(head, kids);
    frag.append(box);
  }
  return frag;
}

/* 列表顶部的小工具条：一键全部收起/展开，长课程表时好翻 */
function videoTreeBar(list) {
  const bar = document.createElement('div');
  bar.className = 'vtree-bar';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn small';
  btn.textContent = '全部收起';
  btn.addEventListener('click', () => {
    const boxes = $$('#videoList .vchildren');
    const willOpen = boxes.some((box) => box.hidden);
    for (const box of boxes) {
      box.hidden = !willOpen;
      box.parentElement.querySelector('.vdir')?.setAttribute('aria-expanded', String(willOpen));
    }
    btn.textContent = willOpen ? '全部收起' : '全部展开';
  });
  bar.innerHTML = '<span class="muted">文件夹顺序 = 你下载时的目录</span>';
  bar.append(btn);
  return bar;
}

async function scanVideos() {
  const list = $('#videoList');
  list.innerHTML = '<p class="muted">扫描中…</p>';
  try {
    const data = await api('/api/videos/local');
    $('#videoRoot').value = data.root;
    if (!data.exists) {
      list.innerHTML = `<p class="muted">目录不存在：${escapeHtml(data.root)}<br>把课程下到这个目录，或在「设置」里改成你的实际路径。</p>`;
      $('#videoHint').textContent = '目录不存在，先下载课程或改路径。';
      return;
    }
    if (!data.items.length) {
      list.innerHTML = '<p class="muted">这个目录里还没有视频文件（mp4/mkv/avi/flv/mov 等）。</p>';
      $('#videoHint').textContent = `已扫描 ${escapeHtml(data.root)}，没有找到视频。`;
      return;
    }
    $('#videoHint').textContent = `${escapeHtml(data.root)} · 共 ${data.count} 个视频 · 按原文件夹层级`;
    list.replaceChildren();
    if (data.tree) {
      list.append(videoTreeBar(list), videoTree(data.tree, 0));
      S.video.files = flattenVideoTree(data.tree);
    } else {
      S.video.files = data.items.slice();
      for (const item of data.items) list.append(videoRow(item, 1));
    }
    bindPlayerControls();
  } catch (error) {
    list.innerHTML = `<p class="error">${escapeHtml(error.message)}</p>`;
  }
}

function renderBuiltinVideos(items) {
  const host = $('#builtinVideos');
  if (!host) return;
  host.replaceChildren();
  for (const video of items) {
    const a = document.createElement('a');
    a.className = 'list-item';
    a.href = video.url;
    a.target = '_blank';
    a.rel = 'noreferrer';
    a.innerHTML = `<b>${escapeHtml(video.title)}</b><span>${escapeHtml(video.source || '')} · ${escapeHtml(video.tag || '')}</span>`;
    host.append(a);
  }
}

async function searchVideos() {
  const q = $('#videoQuery').value.trim();
  if (!q) { toast('先输关键词'); return; }
  const host = $('#webResults');
  host.innerHTML = '<p class="muted">搜索中…</p>';
  try {
    const data = await api(`/api/videos/search?q=${encodeURIComponent(q)}`);
    const links = $('#videoLinks');
    links.replaceChildren();
    for (const link of data.links || []) {
      const a = document.createElement('a');
      a.className = 'btn small';
      a.href = link.url;
      a.target = '_blank';
      a.rel = 'noreferrer';
      a.textContent = link.name;
      links.append(a);
    }

    host.replaceChildren();
    if (data.items?.length) {
      for (const item of data.items) {
        const a = document.createElement('a');
        a.className = 'list-item';
        a.href = item.url;
        a.target = '_blank';
        a.rel = 'noreferrer';
        a.innerHTML = `<b>${escapeHtml(item.title)}</b><span>${escapeHtml(item.author || '')} · ${escapeHtml(item.duration || '')} · 播放 ${item.play ?? '-'}</span>`;
        host.append(a);
      }
    } else {
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = `B 站接口没返回结果（${data.reason || '未知原因'}），用上面的搜索入口直接看。`;
      host.append(p);
    }
    renderBuiltinVideos(data.builtin?.length ? data.builtin : []);
  } catch (error) {
    host.innerHTML = `<p class="error">${escapeHtml(error.message)}</p>`;
  }
}

/* --------------------------------------------------------------- 边看边记 */

const NOTE = {
  rel: '', name: '', duration: 0, summary: '',
  cues: [], notes: [],
  hasSubtitle: false, hasAsr: false, ffmpeg: false,
  running: false, mode: '', tick: 0, asrAt: 0, hiliteAt: 0, busy: false, asrBusy: false
};

function mmss(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
}

function noteStatus(text) {
  const el = $('#noteStatus');
  if (el) el.textContent = text;
}

function mergeNoteCues(oldCues, newCues) {
  const map = new Map();
  for (const cue of [...(oldCues || []), ...(newCues || [])]) {
    if (!cue || !cue.text) continue;
    const key = Math.round(Number(cue.t) || 0);
    if (!map.has(key)) map.set(key, { t: Math.round(Number(cue.t) || 0), text: String(cue.text).slice(0, 400) });
  }
  return [...map.values()].sort((a, b) => a.t - b.t);
}

function noteLiveText(at) {
  let text = '';
  for (const cue of NOTE.cues) {
    if (cue.t <= at + 0.5) text = cue.text;
    else break;
  }
  return text;
}

function renderNoteLive() {
  const host = $('#noteLive');
  if (!host) return;
  if (!NOTE.rel) {
    host.innerHTML = '<p class="muted">选左边一个视频，再点「开始记笔记」。</p>';
    return;
  }
  const player = $('#player');
  const cur = player?.currentTime || 0;
  if (NOTE.hasSubtitle && NOTE.cues.length) {
    const shown = NOTE.cues.filter((cue) => cue.t <= cur + 0.5 && cue.t >= cur - 14);
    host.innerHTML = shown.length
      ? shown.map((cue) => `<p><time>${mmss(cue.t)}</time>${escapeHtml(cue.text)}</p>`).join('')
      : '<p class="muted">等播放到有字幕的位置…</p>';
    return;
  }
  const tail = NOTE.cues.slice(-3);
  if (tail.length) {
    host.innerHTML = tail.map((cue) => `<p><time>${mmss(cue.t)}</time>${escapeHtml(cue.text)}</p>`).join('');
    return;
  }
  host.innerHTML = `<p class="muted">${
    NOTE.running
      ? NOTE.mode === 'asr'
        ? '正在按段抽音频转写，播满 20 秒左右出第一段…'
        : '没有可读字幕，自己点「记下这一刻」记重点。'
      : '点「开始记笔记」后这里会滚动显示字幕。'
  }</p>`;
}

function renderNoteList() {
  const list = $('#noteList');
  if (!list) return;
  $('#noteCount').textContent = NOTE.notes.length ? `${NOTE.notes.length} 条` : '';
  if (!NOTE.notes.length) {
    list.innerHTML = `<p class="muted">还没有笔记。${NOTE.rel ? '看着看着点「记下这一刻」，或让它自己攒重点。' : '选左边一个视频，再点「开始记笔记」。'}</p>`;
    return;
  }
  const groups = [
    ['AI 重点', 'AI 重点'],
    ['面试题', '面试会问'],
    ['手记', '我自己记的']
  ];
  list.innerHTML = groups
    .map(([kind, label]) => {
      const items = NOTE.notes.filter((n) => n.kind === kind);
      if (!items.length) return '';
      return `<div class="note-group"><div class="note-group-head">${label} · ${items.length}</div>${items
        .map((n) => `<div class="note-item" data-t="${Number(n.t) || 0}"><time>${mmss(n.t)}</time><span>${escapeHtml(n.text)}</span></div>`)
        .join('')}</div>`;
    })
    .join('');
  for (const item of list.querySelectorAll('.note-item')) {
    item.addEventListener('click', () => {
      const player = $('#player');
      player.currentTime = Number(item.dataset.t) || 0;
      player.play().catch(() => {});
    });
  }
}

async function noteAttach(rel, name) {
  noteStop();
  NOTE.rel = rel;
  NOTE.name = name;
  NOTE.cues = [];
  NOTE.notes = [];
  NOTE.summary = '';
  NOTE.duration = 0;
  renderNoteLive();
  renderNoteList();
  noteStatus('正在读这个视频的笔记…');
  try {
    const data = await api(`/api/video/notes?rel=${encodeURIComponent(rel)}`);
    NOTE.hasSubtitle = Boolean(data.hasSubtitle);
    NOTE.hasAsr = Boolean(data.hasAsr);
    NOTE.ffmpeg = Boolean(data.ffmpeg);
    if (data.note) {
      NOTE.cues = data.note.cues || [];
      NOTE.notes = data.note.notes || [];
      NOTE.summary = data.note.summary || '';
      NOTE.duration = data.note.durationSec || 0;
    }
    renderNoteList();
    renderNoteLive();
    $('#noteStart').hidden = false;
    $('#noteStop').hidden = true;
    $('#noteDownload').hidden = true;
    $('#noteMode').textContent = '';
    noteStatus(
      data.hasSubtitle
        ? `有字幕文件 ${data.subtitleFile}：点「开始记笔记」跟着播读，自动提炼重点`
        : data.ffmpeg && data.hasAsr
          ? '没有字幕文件：开始后按段抽音频转写（ffmpeg + 语音识别）'
          : '没有字幕，也没配 ffmpeg/语音识别：可以「记下这一刻」手动记'
    );
  } catch (error) {
    noteStatus(`读取笔记失败：${error.message}`);
  }
}

async function noteStart() {
  if (!NOTE.rel) {
    toast('先在左边选一个视频');
    return;
  }
  const player = $('#player');
  NOTE.running = true;
  NOTE.mode = NOTE.hasSubtitle ? 'subtitle' : NOTE.ffmpeg && NOTE.hasAsr ? 'asr' : 'manual';
  NOTE.asrAt = Math.max(0, (player.currentTime || 0) - 1);
  NOTE.hiliteAt = Math.max(0, (player.currentTime || 0) - 1);
  $('#noteStart').hidden = true;
  $('#noteStop').hidden = false;
  $('#noteMode').textContent = NOTE.mode === 'subtitle' ? '（读字幕）' : NOTE.mode === 'asr' ? '（抽音频转写）' : '（手动）';
  noteStatus(NOTE.mode === 'manual' ? '记录中：自己点「记下这一刻」' : '记录中：听到有料的一段会自动提炼成重点');
  if (NOTE.mode === 'subtitle') await noteLoadSubtitle();
  clearInterval(NOTE.tick);
  NOTE.tick = setInterval(noteTick, 2000);
  if (player.paused) player.play().catch(() => {});
}

function noteStop() {
  NOTE.running = false;
  clearInterval(NOTE.tick);
  NOTE.tick = 0;
  if ($('#noteStart')) {
    $('#noteStart').hidden = false;
    $('#noteStop').hidden = true;
  }
  if (NOTE.rel) noteStatus('已停止记录，笔记都存下来了，随时可以「整理成 Word」');
}

async function noteLoadSubtitle() {
  try {
    const data = await postJSON('/api/video/subtitle', { rel: NOTE.rel });
    NOTE.cues = mergeNoteCues(NOTE.cues, data.cues || []);
    renderNoteLive();
    noteStatus(`读到 ${NOTE.cues.length} 条字幕，边播边自动提炼`);
  } catch (error) {
    noteStatus(`读字幕失败：${error.message}（可以手动记）`);
  }
}

function noteTick() {
  if (!NOTE.running || !NOTE.rel) return;
  const player = $('#player');
  const cur = player.currentTime || 0;
  renderNoteLive();
  if (NOTE.mode === 'asr' && !player.paused && !NOTE.asrBusy && cur - NOTE.asrAt >= 20) {
    noteTranscribe(NOTE.asrAt, Math.min(cur, NOTE.asrAt + 90));
  }
  if (!player.paused && !NOTE.busy && cur - NOTE.hiliteAt >= 75) noteHighlight();
}

async function noteTranscribe(start, end) {
  NOTE.asrBusy = true;
  NOTE.asrAt = end;
  try {
    const data = await postJSON('/api/video/subtitle', { rel: NOTE.rel, start, end });
    if (data.text) {
      const cues = data.cues && data.cues.length ? data.cues : [{ t: start, text: data.text }];
      NOTE.cues = mergeNoteCues(NOTE.cues, cues);
      renderNoteLive();
    }
  } catch (error) {
    noteStatus(`这段转写失败：${error.message}，先手动记`);
    NOTE.mode = 'manual';
    $('#noteMode').textContent = '（手动）';
  } finally {
    NOTE.asrBusy = false;
  }
}

async function noteHighlight() {
  const player = $('#player');
  const from = NOTE.hiliteAt;
  const to = Math.max(from + 30, player.currentTime || 0);
  const cues = NOTE.cues.filter((cue) => cue.t >= from - 1 && cue.t <= to + 2).slice(-80);
  if (!cues.length) return;
  if (NOTE.mode === 'subtitle' && cues.length < 4) return;
  NOTE.busy = true;
  NOTE.hiliteAt = to;
  noteStatus('AI 正在提炼这一段重点…');
  try {
    const data = await postJSON('/api/video/notes/highlight', {
      rel: NOTE.rel,
      name: NOTE.name,
      durationSec: player.duration || NOTE.duration || 0,
      from,
      to,
      cues
    });
    NOTE.notes = data.notes || NOTE.notes;
    NOTE.summary = data.summary || NOTE.summary;
    renderNoteList();
    noteStatus(`已提炼 ${mmss(from)}–${mmss(to)}：${data.points.length} 条重点、${(data.interview || []).length} 道面试题`);
  } catch (error) {
    noteStatus(`提炼失败：${error.message}（可以手动记）`);
  } finally {
    NOTE.busy = false;
  }
}

async function noteMark() {
  if (!NOTE.rel) {
    toast('先选一个视频');
    return;
  }
  const player = $('#player');
  const t = player.currentTime || 0;
  const typed = $('#noteInput').value.trim();
  const text = (typed || noteLiveText(t) || '').slice(0, 400);
  if (!text) {
    toast('写一句要记的内容');
    return;
  }
  try {
    const data = await postJSON('/api/video/notes/add', {
      rel: NOTE.rel,
      name: NOTE.name,
      durationSec: player.duration || 0,
      t,
      text
    });
    NOTE.notes = data.notes || NOTE.notes;
    $('#noteInput').value = '';
    renderNoteList();
    toast(`已记在 ${mmss(t)}`);
  } catch (error) {
    toast(error.message);
  }
}

async function noteDocx() {
  if (!NOTE.rel) {
    toast('先选一个视频');
    return;
  }
  const btn = $('#noteDocx');
  btn.disabled = true;
  noteStatus('正在整理成 Word…');
  try {
    const data = await postJSON('/api/video/notes/docx', { rel: NOTE.rel, name: NOTE.name });
    const link = $('#noteDownload');
    link.href = data.download;
    link.download = `${data.name}.docx`;
    link.hidden = false;
    noteStatus(`Word 整理好了：${data.name}.docx（${(data.bytes / 1024).toFixed(0)} KB）。要存就点「下载 Word」，不存就放着。`);
    toast('Word 已生成，要不要下载你决定');
  } catch (error) {
    noteStatus(`生成 Word 失败：${error.message}`);
  } finally {
    btn.disabled = false;
  }
}

/* ------------------------------------------------------------- 软件包与脚本 */

const PKG = { dir: '', files: [], data: null };
const PKG_CHIPS = ['nginx', 'mysql', 'redis', 'docker', 'kubernetes', 'prometheus', 'zabbix', 'tcpdump', 'ansible', 'keepalived', 'nfs', '监控脚本'];

async function copyText(text) {
  if (!text) {
    toast('没有可复制的内容');
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    toast('已复制');
  } catch (error) {
    toast('复制失败，手动选中文本吧');
  }
}

function pkgChips() {
  const host = $('#pkgChips');
  if (!host) return;
  host.replaceChildren();
  for (const word of PKG_CHIPS) {
    const btn = document.createElement('button');
    btn.className = 'chip';
    btn.type = 'button';
    btn.textContent = word;
    btn.addEventListener('click', () => {
      $('#pkgQuery').value = word;
      pkgSearch(word);
    });
    host.append(btn);
  }
}

async function pkgInit() {
  if (!$$('#pkgChips .chip').length) pkgChips();
  if (!$('#pkgQuery').value) $('#pkgQuery').value = 'nginx';
  await pkgLoadFiles();
  if (!PKG.data) pkgSearch($('#pkgQuery').value);
}

async function pkgLoadFiles() {
  const host = $('#pkgLocal');
  try {
    const data = await api('/api/pkg/meta');
    PKG.dir = data.dir || '';
    PKG.files = data.files || [];
    $('#pkgDirHint').textContent = `目录：${data.dir}` +
      (data.exists ? ` · ${data.count} 个文件 · ${(data.bytes / 1048576).toFixed(1)} MB` : ' · 目录还没建，第一次上传会自动创建');
    renderPkgFiles();
  } catch (error) {
    host.innerHTML = `<p class="error">${escapeHtml(error.message)}</p>`;
  }
}

function fmtSize(bytes) {
  const n = Number(bytes) || 0;
  if (n > 1073741824) return `${(n / 1073741824).toFixed(2)} GB`;
  if (n > 1048576) return `${(n / 1048576).toFixed(1)} MB`;
  if (n > 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${n} B`;
}

function renderPkgFiles() {
  const host = $('#pkgLocal');
  if (!host) return;
  const keyword = ($('#pkgFilter')?.value || '').trim().toLowerCase();
  const files = keyword ? PKG.files.filter((f) => f.name.toLowerCase().includes(keyword)) : PKG.files;
  if (!files.length) {
    host.innerHTML = `<p class="muted">${PKG.files.length ? '没有匹配的文件。' : '还没有文件。把 rpm / deb / tar.gz / sh 拖到上面那块，或点「选文件上传」。'}</p>`;
    return;
  }
  host.replaceChildren();
  for (const file of files) {
    const row = document.createElement('div');
    row.className = 'pkg-row';
    row.innerHTML = `<span class="ext">${escapeHtml((file.ext || 'file').slice(0, 4))}</span>
      <span class="pkg-meta"><b>${escapeHtml(file.name)}</b><span>${fmtSize(file.size)} · ${new Date(file.mtime).toLocaleString('zh-CN')} · ${escapeHtml(file.rel)}</span></span>`;
    const actions = document.createElement('span');
    actions.className = 'pkg-actions';

    const dl = document.createElement('a');
    dl.className = 'btn small';
    dl.textContent = '下载';
    dl.href = `/api/pkg/file?rel=${encodeURIComponent(file.rel)}`;
    dl.setAttribute('download', file.name);
    actions.append(dl);

    const copy = document.createElement('button');
    copy.className = 'btn small ghost';
    copy.type = 'button';
    copy.textContent = '复制路径';
    copy.addEventListener('click', () => copyText(`${PKG.dir}\\${file.rel.replace(/\//g, '\\')}`));
    actions.append(copy);

    const del = document.createElement('button');
    del.className = 'btn small ghost';
    del.type = 'button';
    del.textContent = '删除';
    del.addEventListener('click', async () => {
      if (!confirm(`删掉 ${file.name}？删了就没了。`)) return;
      try {
        await postJSON('/api/pkg/delete', { rel: file.rel });
        toast('已删除');
        pkgLoadFiles();
      } catch (error) {
        toast(error.message);
      }
    });
    actions.append(del);

    row.append(actions);
    host.append(row);
  }
}

function renderPkgResult(data) {
  const host = $('#pkgResult');
  host.replaceChildren();

  const items = data.items || [];
  if (items.length) {
    for (const item of items) {
      const card = document.createElement('div');
      card.className = 'pkg-card';
      const okLinks = item.links.filter((link) => link.ok);
      card.innerHTML = `<div class="pkg-card-head">
          <b>${escapeHtml(item.name)}</b>
          <span class="muted">${escapeHtml(item.desc || '')}</span>
        </div>`;

      const sites = document.createElement('div');
      sites.className = 'row wrap';
      for (const link of item.links) {
        const a = document.createElement('a');
        a.className = 'btn small';
        a.href = link.url;
        a.target = '_blank';
        a.rel = 'noreferrer';
        a.dataset.ok = String(link.ok);
        a.textContent = `${link.ok === true ? '✓ ' : ''}${link.site}`;
        a.title = link.ok === true ? `已确认有这个目录：${link.url}` : link.url;
        sites.append(a);
      }
      if (item.downloads?.length) {
        for (const dl of item.downloads) {
          const a = document.createElement('a');
          a.className = 'btn small download';
          a.href = dl.url;
          a.target = '_blank';
          a.rel = 'noreferrer';
          a.textContent = `↓ ${dl.name}`;
          a.title = dl.url;
          sites.append(a);
        }
      }
      if (item.gh) {
        const gh = document.createElement('a');
        gh.className = 'btn small';
        gh.href = item.gh;
        gh.target = '_blank';
        gh.rel = 'noreferrer';
        gh.textContent = 'GitHub';
        sites.append(gh);
      }
      if (!okLinks.length && item.best) {
        const note = document.createElement('span');
        note.className = 'muted';
        note.textContent = '这几家镜像站没有这个目录，按钮会跳到镜像站首页，用站内搜索找';
        sites.append(note);
      }
      card.append(sites);

      if (item.commands?.length) {
        const cmds = document.createElement('div');
        cmds.className = 'pkg-cmds';
        for (const item2 of item.commands) {
          const line = document.createElement('div');
          line.className = 'pkg-cmd';
          line.innerHTML = `<span>${escapeHtml(item2.label)}</span><code>${escapeHtml(item2.cmd)}</code>`;
          const btn = document.createElement('button');
          btn.className = 'btn small ghost';
          btn.type = 'button';
          btn.textContent = '复制';
          btn.addEventListener('click', () => copyText(item2.cmd));
          line.append(btn);
          cmds.append(line);
        }
        card.append(cmds);
      }
      host.append(card);
    }
  } else {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = '目录里没这个软件的固定条目，用下面这些搜索入口找。';
    host.append(p);
  }

  if (data.github?.length) {
    const head = document.createElement('div');
    head.className = 'panel-head sub';
    head.innerHTML = '<h3>GitHub 仓库</h3>';
    host.append(head);
    const list = document.createElement('div');
    list.className = 'list';
    for (const repo of data.github) {
      const a = document.createElement('a');
      a.className = 'list-item';
      a.href = repo.url;
      a.target = '_blank';
      a.rel = 'noreferrer';
      a.innerHTML = `<b>${escapeHtml(repo.name)} ★${repo.stars}</b><span>${escapeHtml(repo.desc || '')}${repo.lang ? ' · ' + escapeHtml(repo.lang) : ''}</span>`;
      list.append(a);
    }
    host.append(list);
  } else if (data.githubError) {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = `GitHub 搜索没成功：${data.githubError}`;
    host.append(p);
  }

  if (data.links?.length) {
    const head = document.createElement('div');
    head.className = 'panel-head sub';
    head.innerHTML = '<h3>搜索直达</h3>';
    host.append(head);
    const row = document.createElement('div');
    row.className = 'row wrap';
    for (const link of data.links) {
      const a = document.createElement('a');
      a.className = 'btn small';
      a.href = link.url;
      a.target = '_blank';
      a.rel = 'noreferrer';
      a.textContent = link.name;
      row.append(a);
    }
    host.append(row);
  }

  if (data.local?.length) {
    const head = document.createElement('div');
    head.className = 'panel-head sub';
    head.innerHTML = `<h3>你本地已经有 ${data.local.length} 个同名文件</h3>`;
    host.append(head);
    const list = document.createElement('div');
    list.className = 'list';
    for (const file of data.local.slice(0, 12)) {
      const a = document.createElement('a');
      a.className = 'list-item';
      a.href = `/api/pkg/file?rel=${encodeURIComponent(file.rel)}`;
      a.setAttribute('download', file.name);
      a.innerHTML = `<b>${escapeHtml(file.name)}</b><span>${fmtSize(file.size)} · ${escapeHtml(file.rel)}</span>`;
      list.append(a);
    }
    host.append(list);
  }
}

async function pkgSearch(word) {
  const q = String(word ?? $('#pkgQuery').value).trim();
  if (!q) {
    toast('先输软件名');
    return;
  }
  $('#pkgQuery').value = q;
  const host = $('#pkgResult');
  const msg = $('#pkgMsg');
  host.innerHTML = '<p class="muted">正在查镜像站目录和 GitHub，第一次探测要几秒钟…</p>';
  msg.textContent = '';
  try {
    const data = await postJSON('/api/pkg/search', { query: q });
    PKG.data = data;
    renderPkgResult(data);
    msg.textContent = `本地目录匹配到 ${(data.local || []).length} 个文件`;
  } catch (error) {
    host.innerHTML = `<p class="error">${escapeHtml(error.message)}</p>`;
  }
}

function pkgUpload(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  const msg = $('#pkgUpMsg');
  let index = 0;
  const next = () => {
    if (index >= files.length) {
      msg.textContent = '全部上传完成';
      pkgLoadFiles();
      return;
    }
    const file = files[index];
    index += 1;
    msg.textContent = `上传 ${file.name}（${index}/${files.length}）…`;
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/pkg/upload?name=${encodeURIComponent(file.name)}`);
    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable) return;
      msg.textContent = `上传 ${file.name}：${Math.round((event.loaded / event.total) * 100)}%（${index}/${files.length}）`;
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        msg.textContent = `${file.name} 上传完成（${index}/${files.length}）`;
        next();
      } else {
        let reason = `HTTP ${xhr.status}`;
        try {
          reason = JSON.parse(xhr.responseText).error || reason;
        } catch (error) { /* 忽略 */ }
        msg.textContent = `${file.name} 上传失败：${reason}`;
      }
    };
    xhr.onerror = () => { msg.textContent = `${file.name} 上传出错（服务没在跑？）`; };
    xhr.send(file);
  };
  next();
}

/* ------------------------------------------------------------------ 简历 */

const RESUME_PROMPTS = {
  diagnose: '先别改。读我的简历，指出最容易被面试官追问穿的三处，每处说明他会怎么问、我该怎么补。',
  rewrite: '按运维工程师岗位帮我改写整份简历，不虚构经历，缺的量化数字用「（此处填真实数字）」占位。输出可直接用的 Markdown。',
  intro: '写一段 60 秒自我介绍，按我真实的经历，标出哪些地方必须换成我自己的真实情况。',
  star: '把 Zabbix 监控平台项目写成 STAR 一段式，2 分钟能讲完，标出需要我补的量化结果。',
  askback: '给我 5 条面试反问，要能问出团队真实情况，并说明每条想听到什么答案。',
  salary: '给我应届运维岗的谈薪口径和「为什么转行/为什么选运维」的回答，别踩坑。'
};

async function sendResume(text) {
  const messages = S.chat.resume;
  if (text) messages.push({ role: 'user', content: text });
  renderHistory('resume', messages);
  const bubble = appendBubble('resume', 'assistant', '', true);
  await streamChat('resume', messages, {
    onDelta: (full) => { paintAnswer(bubble, `${md(full)}<span class="caret"></span>`); },
    onReasoning: (text) => paintThinking(bubble, text),
    onDone: (full) => { messages.push({ role: 'assistant', content: full }); paintAnswer(bubble, md(full)); },
    onError: (message) => { paintAnswer(bubble, `<span class="error">${escapeHtml(message)}</span>`); }
  });
}

/* ------------------------------------------------------------------ 概览 / 设置 */

function renderHomeStats() {
  const answered = Object.keys(S.progress.questions || {}).length;
  const values = Object.values(S.progress.questions || {});
  const avg = values.length ? (values.reduce((s, v) => s + (v.best || 0), 0) / values.length).toFixed(1) : '—';
  const sessions = (S.progress.sessions || []).length;
  $('#homeStats').innerHTML = `
    <div class="stat"><b>${S.bank?.total ?? 0}</b><span>题库总题数</span></div>
    <div class="stat"><b>${answered}</b><span>已练题数</span></div>
    <div class="stat"><b>${avg}</b><span>平均最高分 / 5</span></div>
    <div class="stat"><b>${sessions}</b><span>完成的模拟面试</span></div>`;
  renderQuizStats();
}

function renderMastery() {
  const host = $('#masteryList');
  if (!S.bank) return;
  host.replaceChildren();
  for (const domain of S.bank.domains) {
    const answeredItems = domain.items.filter((i) => S.progress.questions[i.id]);
    const covered = Math.round((answeredItems.length / domain.items.length) * 100);
    const avg = answeredItems.length
      ? answeredItems.reduce((s, i) => s + (S.progress.questions[i.id].best || 0), 0) / answeredItems.length
      : 0;
    const row = document.createElement('button');
    row.className = 'mastery-row';
    row.type = 'button';
    row.innerHTML = `<span class="name">${escapeHtml(domain.name)}</span>
      <i class="bar"><em style="width:${covered}%"></em></i>
      <span class="num">${answeredItems.length}/${domain.items.length}</span>
      <span class="score">${answeredItems.length ? avg.toFixed(1) : '—'}</span>`;
    row.addEventListener('click', () => {
      S.chapter = domain.name;
      renderChapters();
      renderHistory('chapter', chapterMessages());
      goView('chapter');
    });
    host.append(row);
  }
}

function renderRecentSessions() {
  const host = $('#recentSessions');
  const sessions = S.progress.sessions || [];
  if (!sessions.length) {
    host.innerHTML = '<p class="muted">还没有面试记录。去「模拟面试」跑一场，报告会存到这里。</p>';
    return;
  }
  host.replaceChildren();
  for (const s of sessions.slice(0, 6)) {
    const div = document.createElement('div');
    div.className = 'list-item';
    div.innerHTML = `<b>${new Date(s.at).toLocaleString('zh-CN')} · ${s.total} 分</b>
      <span>${escapeHtml(s.verdict || '')}</span>`;
    host.append(div);
  }
}

function applyConfigToForm() {
  const cfg = S.config;
  if (!cfg) return;
  $('#baseURL').value = cfg.baseURL || '';
  $('#model').value = cfg.model || '';
  const host = String(cfg.baseURL || '');
  const presetKey = Object.keys(PRESETS).find((k) => host.includes(PRESETS[k].baseURL.replace(/\/v1$/, '').replace(/^https:\/\//, '')));
  const provider = $('#preset');
  if (provider) {
    const wanted = presetKey && PRESETS[presetKey].model === cfg.model ? presetKey : '';
    provider.value = wanted;
    provider.dataset.auto = wanted ? '1' : '';
  }
  $('#temperature').value = cfg.temperature ?? 0.6;
  $('#thinkingMode').value = cfg.thinking === 'off' ? 'off' : 'on';
  $('#extraBody').value = cfg.extraBody || '';
  $('#videoRoot').value = cfg.videoRoot || '';
  $('#videoRootSet').value = cfg.videoRoot || '';
  $('#notesRootSet').value = cfg.notesRoot || '';
  if ($('#pkgDirSet')) $('#pkgDirSet').value = cfg.pkgDir || '';
  $('#asrPreset').value = cfg.asrPreset || 'siliconflow';
  $('#asrBaseURL').value = cfg.asrBaseURL || '';
  $('#asrModel').value = cfg.asrModel || '';
  $('#asrKey').placeholder = cfg.hasAsrKey ? `已保存（尾号 ${cfg.asrKeyTail}），留空不改` : 'sk-…（只存本机）';
  if ($('#ttsVoice')) $('#ttsVoice').value = cfg.ttsVoice || 'baidu';
  $('#ttsRate').value = cfg.ttsRate || '1';
  $('#callAutoTurn').value = cfg.callAutoTurn === 'off' ? 'off' : 'on';
  $('#apiKey').placeholder = cfg.hasKey ? `已保存（尾号 ${cfg.keyTail}），留空不改` : 'sk-…';
  $('#modelBadge').textContent = cfg.hasKey ? `${cfg.model}` : '未绑定模型';
  const status = $('#connStatus');
  status.dataset.ok = String(Boolean(cfg.hasKey));
  $('#connText').textContent = cfg.hasKey ? '模型已绑定' : '未绑定模型，去设置';
}

async function loadState() {
  const state = await api('/api/state');
  S.config = state.config;
  S.summary = state.summary;
  S.progress = { questions: state.progress.questions || {}, sessions: state.progress.sessions || [] };
  S.bank = await api('/api/bank');
  applyConfigToForm();
  renderHomeStats();
  renderMastery();
  renderRecentSessions();
  renderChapters();
  renderChapterQa();
  renderQuizChapterOptions();
  renderSteps(0);
  paintClock();
  renderHistory('chapter', chapterMessages());
  renderHistory('interview', S.chat.interview);
  renderHistory('resume', S.chat.resume);
  renderBuiltinVideos(BUILTIN_FALLBACK);
  if (!S.quiz.item) drawQuestion();
}

let BUILTIN_FALLBACK = [];

function renderQuizChapterOptions() {
  const select = $('#quizChapter');
  select.replaceChildren();
  const all = document.createElement('option');
  all.value = '';
  all.textContent = '全部章节';
  select.append(all);
  for (const domain of S.bank.domains) {
    const opt = document.createElement('option');
    opt.value = domain.name;
    opt.textContent = `${domain.name}（${domain.items.length}）`;
    select.append(opt);
  }
}

/* ------------------------------------------------------------------ 学习打卡 */

S.checkin = null;

async function loadCheckin() {
  try {
    const data = await api('/api/checkin');
    S.checkin = data;
    renderCheckin(data);
  } catch (error) {
    const box = $('#checkinToday');
    if (box) box.innerHTML = `<p class="error">${escapeHtml(error.message)}</p>`;
  }
}

function renderCheckin(data) {
  if (!data) return;
  const today = data.today || {};
  const todayBox = $('#checkinToday');
  if (todayBox) {
    todayBox.innerHTML = `
      <div class="checkin-ring" data-on="${Boolean(today.checked)}"><b>${data.streak || 0}</b><span>连续打卡</span></div>
      <div class="checkin-meta">
        <p><b>${today.minutes || 0}</b> 分钟 · <b>${today.questions || 0}</b> 题 <em>${today.checked ? '今天已打卡' : '今天还没打卡'}</em></p>
        <p class="muted">${today.note ? escapeHtml(today.note) : '答题会自动记时长，一题按 4 分钟估'}</p>
      </div>`;
  }

  const stats = $('#checkinStats');
  if (stats) {
    stats.innerHTML = `
      <div class="stat"><b>${data.streak || 0}</b><span>连续打卡（天）</span></div>
      <div class="stat"><b>${data.week?.checkedDays || 0}/7</b><span>本周打卡</span></div>
      <div class="stat"><b>${data.week?.minutes || 0}</b><span>本周学习（分钟）</span></div>
      <div class="stat"><b>${data.month?.hours || 0}</b><span>本月学习（小时）</span></div>`;
  }

  const heat = $('#checkinHeat');
  if (heat) {
    heat.innerHTML = (data.heat || [])
      .map((day) => `<i class="heat-cell" data-level="${day.level}" title="${day.date} · ${day.minutes} 分钟 · ${day.questions} 题"></i>`)
      .join('');
  }

  const renderRange = (hostId, barsId, range) => {
    const host = $(hostId);
    if (!host) return;
    host.innerHTML = `
      <div class="mini"><b>${range?.checkedDays || 0}</b><span>打卡天数</span></div>
      <div class="mini"><b>${range?.minutes || 0}</b><span>分钟</span></div>
      <div class="mini"><b>${range?.questions || 0}</b><span>答题</span></div>
      <div class="mini"><b>${range?.avgScore ?? '—'}</b><span>平均分</span></div>`;
    const bars = $(barsId);
    if (!bars) return;
    const entries = Object.entries(range?.byChapter || {}).sort((a, b) => b[1] - a[1]);
    const max = entries.length ? entries[0][1] : 1;
    bars.innerHTML = entries.length
      ? entries
          .map(
            ([name, count]) => `<div class="bar-row"><span>${escapeHtml(name)}</span><i><em style="width:${Math.round((count / max) * 100)}%"></em></i><b>${count}</b></div>`
          )
          .join('')
      : '<p class="muted">这段时间还没记录</p>';
  };
  renderRange('#weekStats', '#weekChapters', data.week);
  renderRange('#monthStats', '#monthChapters', data.month);

  const history = $('#checkinHistory');
  if (history) {
    const list = (data.history || []).filter((day) => day.checked || day.minutes || day.questions);
    history.innerHTML = list.length
      ? list
          .map(
            (day) => `<div class="list-row"><b>${day.date}</b><span>${day.minutes} 分钟 · ${day.questions} 题</span><span class="muted">${escapeHtml(day.note || '')}</span></div>`
          )
          .join('')
      : '<p class="muted">还没有记录，先答一题或点上面的「今日打卡」。</p>';
  }
}

async function submitCheckin() {
  const msg = $('#checkinMsg');
  const minutes = Number($('#checkinMinutes')?.value) || 0;
  const note = ($('#checkinNote')?.value || '').trim();
  if (msg) msg.textContent = '打卡中…';
  try {
    const data = await postJSON('/api/checkin', { minutes, note });
    if (data.error) throw new Error(data.error);
    S.checkin = data;
    renderCheckin(data);
    if ($('#checkinMinutes')) $('#checkinMinutes').value = '';
    if ($('#checkinNote')) $('#checkinNote').value = '';
    if (msg) msg.textContent = '已打卡 ✓';
    toast(`已打卡，连续 ${data.streak} 天`);
  } catch (error) {
    if (msg) msg.textContent = error.message;
  }
}

/* ------------------------------------------------------------------ 题库搜索 */

const searchState = { mode: 'fuzzy', q: '', items: [], busy: false };

function renderSearchResults(data) {
  const host = $('#bankSearchResults');
  if (!host) return;
  searchState.items = data.items || [];
  const webBtn = $('#btnBankSearchWeb');
  if (!searchState.items.length) {
    host.innerHTML = `<p class="muted">本地题库没找到「${escapeHtml(data.query || '')}」。${webBtn ? '点右边「全网找题并补进题库」，让模型补 1–3 道真面试题。' : ''}</p>`;
    if (webBtn) webBtn.hidden = !data.query;
    return;
  }
  if (webBtn) webBtn.hidden = true;
  host.innerHTML = searchState.items
    .map(
      (item, index) => `<div class="search-item" data-index="${index}">
        <div class="search-head">
          <span class="tag">${escapeHtml(item.id)}</span>
          <span class="tag">${escapeHtml(item.chapter)}</span>
          <span class="tag${item.level === '高阶' ? ' hot' : ''}">${escapeHtml(item.level)}</span>
          <b>${escapeHtml(item.question)}</b>
        </div>
        <div class="search-body" hidden>
          <div class="rich">${md(item.answer || '（题库里这题还没写答案）')}</div>
          ${item.follow ? `<p class="muted">追问：${escapeHtml(item.follow)}</p>` : ''}
          <div class="row">
            <button class="btn small" data-act="teach">让教练讲这题</button>
            <button class="btn small ghost" data-act="quiz">拿这题考我</button>
          </div>
        </div>
      </div>`
    )
    .join('') + `<p class="muted">共 ${data.total} 条，显示前 ${searchState.items.length} 条</p>`;
}

async function runBankSearch() {
  const input = $('#bankSearchInput');
  const q = (input?.value || '').trim();
  if (!q) { toast('先输入关键词或题号'); return; }
  const host = $('#bankSearchResults');
  if (host) host.innerHTML = '<p class="muted">搜索中…</p>';
  searchState.q = q;
  try {
    const data = await api(`/api/bank/search?q=${encodeURIComponent(q)}&mode=${searchState.mode}`);
    renderSearchResults(data);
  } catch (error) {
    if (host) host.innerHTML = `<p class="error">${escapeHtml(error.message)}</p>`;
  }
}

async function runSearchWeb() {
  const btn = $('#btnBankSearchWeb');
  const host = $('#bankSearchResults');
  if (searchState.busy) return;
  searchState.busy = true;
  if (btn) { btn.disabled = true; btn.textContent = '全网找题中（约 20–40 秒）…'; }
  try {
    const data = await postJSON('/api/bank/search-web', { query: searchState.q, chapter: S.chapter });
    if (data.error) throw new Error(data.error);
    S.bank = await api('/api/bank');
    renderChapters();
    renderQuizChapterOptions();
    if (!data.added) {
      if (host) host.innerHTML = '<p class="muted">模型觉得这几道题题库里已经有了，没重复添加。</p>';
    } else {
      if (host) host.innerHTML = `<p class="muted">已补进题库 ${data.added} 道（题号 ${data.items.map((i) => i.id).join('、')}），下面可以直接看：</p>`;
      renderSearchResults({ query: searchState.q, total: data.added, items: data.items });
      toast(`已补进题库 ${data.added} 道`);
    }
    if (typeof loadBankMeta === 'function') loadBankMeta();
  } catch (error) {
    if (host) host.innerHTML = `<p class="error">${escapeHtml(error.message)}</p>`;
  } finally {
    searchState.busy = false;
    if (btn) { btn.disabled = false; btn.textContent = '全网找题并补进题库'; }
  }
}

/* ------------------------------------------------------------------ 事件绑定 */

function bind() {
  renderNav();

  $('#nav').addEventListener('click', (event) => {
    const head = event.target.closest('.nav-group-head');
    if (head) {
      const g = GROUPS.find((x) => x.key === head.dataset.groupToggle);
      if (!g) return;
      // 只有一个子项的模块（设置）直接进；其余点标题展开/收起
      if (g.views.length === 1) { goView(g.views[0]); return; }
      const box = head.parentElement;
      const willOpen = box.dataset.open !== 'true';
      for (const other of $$('.nav-group')) other.dataset.open = 'false';
      box.dataset.open = String(willOpen);
      moveGlider();
      return;
    }
    const btn = event.target.closest('.nav-item');
    if (btn) goView(btn.dataset.view);
  });

  /* 手机上点标题出模块抽屉 */
  const titleSwitch = $('#titleSwitch');
  const toggleTitle = () => {
    if (window.innerWidth > 900) return;
    const side = document.querySelector('.side');
    navOpen(side.dataset.open !== 'true');
  };
  titleSwitch?.addEventListener('click', toggleTitle);
  titleSwitch?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggleTitle(); }
  });
  $('#navMask')?.addEventListener('click', () => navOpen(false));
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') navOpen(false); });
  window.addEventListener('resize', () => { if (window.innerWidth > 900) navOpen(false); moveGlider(); });

  document.addEventListener('click', (event) => {
    const go = event.target.closest('[data-go]');
    if (go) { goView(go.dataset.go); return; }
    const res = event.target.closest('[data-resume]');
    if (res) { sendResume(RESUME_PROMPTS[res.dataset.resume]); }
  });

  $('#btnDaily').addEventListener('click', () => {
    goView('chapter');
    const weak = S.bank.domains
      .map((d) => ({ d, answered: d.items.filter((i) => S.progress.questions[i.id]).length }))
      .sort((a, b) => a.answered - b.answered)[0];
    if (weak) {
      S.chapter = weak.d.name;
      renderChapters();
      renderHistory('chapter', chapterMessages());
    }
    sendChapter('开始今天的训练：先用 6 行讲这一章的主线和必背点，然后出一道进阶题考我。');
  });

  /* 学习打卡 */
  $('#btnCheckin')?.addEventListener('click', submitCheckin);

  /* 题库搜索 */
  $('#btnBankSearch')?.addEventListener('click', runBankSearch);
  $('#bankSearchInput')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      runBankSearch();
    }
  });
  $('#searchMode')?.addEventListener('click', (event) => {
    const chip = event.target.closest('.chip');
    if (!chip) return;
    searchState.mode = chip.dataset.mode;
    $$('#searchMode .chip').forEach((node) => node.setAttribute('aria-pressed', String(node === chip)));
    if (searchState.q) runBankSearch();
  });
  $('#btnBankSearchWeb')?.addEventListener('click', runSearchWeb);
  $('#bankSearchResults')?.addEventListener('click', (event) => {
    const item = event.target.closest('.search-item');
    if (!item) return;
    const data = searchState.items[Number(item.dataset.index)];
    if (!data) return;
    const action = event.target.closest('[data-act]');
    if (action) {
      if (action.dataset.act === 'teach') {
        sendChapter(`请把 ${data.id}（${data.chapter}）这题讲透：先给结论，再讲原理和关键命令，最后告诉我面试时该怎么答。`);
      } else {
        sendChapter(`用 ${data.id}（${data.chapter}）考我，只给题干不给答案。题干：${data.question}`);
      }
      return;
    }
    const body = item.querySelector('.search-body');
    if (body) body.hidden = !body.hidden;
  });

  /* 章节 */
  $('#chapterSend').addEventListener('click', () => {
    const input = $('#chapterInput');
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    sendChapter(text);
  });
  $('#chapterInput').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      $('#chapterSend').click();
    }
  });
  $('#btnExplain').addEventListener('click', () => {
    setChapterMode('coach');
    sendChapter('用不超过 6 行讲这一章的主线、必背 3 点和常见坑，先别出题。');
  });
  $('#btnChapterQuiz').addEventListener('click', () => {
    setChapterMode('coach');
    sendChapter('出 3 道本章的题，一次只问一道，我答完你再评。');
  });
  $('#btnChapterCard').addEventListener('click', () => {
    setChapterMode('coach');
    sendChapter('把这章做成一张速记卡：10 条以内，每条一句，能贴在工位上那种。');
  });

  /* 章节：题目与答案 */
  $$('#chapterMode .chip').forEach((chip) => {
    chip.addEventListener('click', () => setChapterMode(chip.dataset.mode));
  });
  $('#btnQaShowAll')?.addEventListener('click', () => setAllQaAnswers(true));
  $('#btnQaHideAll')?.addEventListener('click', () => setAllQaAnswers(false));
  $('#chapterQaList')?.addEventListener('click', (event) => {
    const action = event.target.closest('[data-act]');
    const item = event.target.closest('.qa-item');
    const id = item?.dataset.id || '';
    if (action) {
      const data = chapterItemById(id);
      if (!data) return;
      setChapterMode('coach');
      if (action.dataset.act === 'teach') {
        sendChapter(`请把 ${data.id}（${S.chapter}）这题讲透：先给结论，再讲原理和关键命令，最后告诉我面试时该怎么答。`);
      } else {
        sendChapter(`用 ${data.id}（${S.chapter}）考我，只给题干不给答案。题干：${data.q}`);
      }
      return;
    }
    if (event.target.closest('.qa-toggle') || event.target.closest('.search-head')) {
      toggleQaAnswer(id);
    }
  });

  /* 刷题 */
  $('#quizDraw').addEventListener('click', drawQuestion);
  $('#quizChapter').addEventListener('change', (event) => { S.quiz.chapter = event.target.value; drawQuestion(); });
  $('#quizLevel').addEventListener('click', (event) => {
    const chip = event.target.closest('.chip');
    if (!chip) return;
    S.quiz.level = chip.dataset.level || '';
    for (const c of $$('#quizLevel .chip')) c.setAttribute('aria-pressed', String(c === chip));
    drawQuestion();
  });
  $('#quizSubmit').addEventListener('click', submitGrade);
  $('#quizReveal').addEventListener('click', () => {
    if (!S.quiz.item) return;
    const box = $('#quizReference');
    box.hidden = !box.hidden;
  });
  $('#quizAsk').addEventListener('click', () => {
    if (!S.quiz.item) return;
    goView('chapter');
    S.chapter = S.quiz.item.chapter;
    renderChapters();
    renderHistory('chapter', chapterMessages());
    sendChapter(`用 ${S.quiz.item.item.id}（${S.quiz.item.chapter}）考我，只给题干，我答完你再点评并追问一层。`);
  });

  /* 面试 */
  $('#clockStart').addEventListener('click', startInterview);
  $('#clockPause').addEventListener('click', () => {
    clearInterval(S.timer.id);
    S.timer.running = false;
    toast('已暂停');
  });
  $('#clockReset').addEventListener('click', () => {
    clearInterval(S.timer.id);
    S.timer.running = false;
    S.timer.left = 40 * 60;
    paintClock();
  });
  $('#btnFinish').addEventListener('click', finishInterview);
  $('#btnSaveReport').addEventListener('click', async () => {
    const content = reportMarkdown();
    if (!content) { toast('还没有报告'); return; }
    try {
      const data = await postJSON('/api/output', { name: '面试复盘', content });
      toast(`已保存：${data.file}`);
    } catch (error) { toast(error.message); }
  });
  $('#interviewSend').addEventListener('click', () => {
    const input = $('#interviewInput');
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    startInterview(false);
    sendInterview(text);
  });
  $('#interviewInput').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      $('#interviewSend').click();
    }
  });

  /* 视频 */
  $('#videoTabLocal').addEventListener('click', () => {
    $('#localPane').hidden = false;
    $('#webPane').hidden = true;
    $('#videoTabLocal').setAttribute('aria-pressed', 'true');
    $('#videoTabWeb').setAttribute('aria-pressed', 'false');
  });
  $('#videoTabWeb').addEventListener('click', () => {
    $('#localPane').hidden = true;
    $('#webPane').hidden = false;
    $('#videoTabLocal').setAttribute('aria-pressed', 'false');
    $('#videoTabWeb').setAttribute('aria-pressed', 'true');
  });
  $('#videoScan').addEventListener('click', async () => {
    const root = $('#videoRoot').value.trim();
    if (root && S.config && S.config.videoRoot !== root) {
      try {
        const data = await postJSON('/api/config', { videoRoot: root });
        S.config = data.config;
      } catch (error) { toast(error.message); }
    }
    scanVideos();
  });
  /* 全屏看课：手机上会转横屏（App 里的 WebView 已做好全屏容器） */

  /* App 壳里不能碰 Fullscreen API：WebView 的原生自定义全屏（onShowCustomView）会把 WebView 整个
     藏掉，再和网页这边的 CSS 兜底抢同一个 <video>，两边都以为自己在管全屏 → App 卡在黑屏退不出来。
     所以在壳里改成「网页自己铺满 + 让壳层强制转横屏」，全程只有一方在管画面。 */
  const IN_APP = !!(window.OpsApp && window.OpsApp.server);
  function appOrient(toLandscape) {
    try {
      if (!IN_APP) return;
      // 必须直接在桥对象上调用，取方法引用再调在部分 WebView 里会因为丢 this 而失效
      if (toLandscape) window.OpsApp.landscape();
      else window.OpsApp.portrait();
    } catch (error) { /* 忽略 */ }
  }

  function lockLandscape() {
    // 手机浏览器全屏后尽量锁横屏；不支持就保持竖屏，不影响观看
    try {
      if (screen.orientation && typeof screen.orientation.lock === 'function') {
        screen.orientation.lock('landscape').catch(() => {});
      }
    } catch (error) { /* 忽略 */ }
  }

  function fsElement() {
    return document.fullscreenElement || document.webkitFullscreenElement ||
      document.msFullscreenElement || document.mozFullScreenElement || null;
  }

  function videoFakeFull() {
    return document.body.classList.contains('vfull');
  }

  /* 用 JS 实测视口尺寸写进 CSS 变量：华为浏览器 / 微信的 100vh 常把地址栏算进去，靠 vh 会露一截 */
  function readViewport() {
    const doc = document.documentElement;
    const w = Math.round(window.innerWidth || doc.clientWidth || 0);
    const h = Math.round(window.innerHeight || doc.clientHeight || 0);
    doc.style.setProperty('--fs-w', `${w}px`);
    doc.style.setProperty('--fs-h', `${h}px`);
  }

  /* 卡片上有 backdrop-filter，会让 position:fixed 相对卡片而不是屏幕，
     所以全屏时把播放器临时搬到 body 下，退出再放回原位 */
  let fsHome = null;
  function movePlayerToBody() {
    const player = document.querySelector('.player');
    if (!player || fsHome) return;
    fsHome = { parent: player.parentNode, next: player.nextSibling };
    document.body.appendChild(player);
  }
  function restorePlayer() {
    const player = document.querySelector('.player');
    if (!player || !fsHome) return;
    fsHome.parent.insertBefore(player, fsHome.next);
    fsHome = null;
  }

  /** 竖屏看横视频 → 把画面转 90° 铺满整屏；手机自己转成横屏后就去掉旋转 */
  function applyRotate() {
    const body = document.body;
    const video = $('#player');
    if (!videoFakeFull()) {
      body.classList.remove('rot', 'rot-rev');
      if (video) video.controls = true;
      return;
    }
    const portrait = (window.innerHeight || 0) >= (window.innerWidth || 0);
    const wide = !video || !video.videoWidth || video.videoWidth >= video.videoHeight;
    if (!portrait || !wide) {
      // 已经是横屏/竖视频：正常铺满，把原生控件（带进度条）还给用户
      body.classList.remove('rot', 'rot-rev');
      if (video) video.controls = true;
      return;
    }
    if (!body.classList.contains('rot') && !body.classList.contains('rot-rev')) body.classList.add('rot');
    // 旋转后原生控件会侧躺，用屏幕上的浮层按钮代替
    if (video) video.controls = false;
  }

  function syncPlayBtn() {
    const video = $('#player');
    const btn = $('#fsPlay');
    if (!video || !btn) return;
    btn.textContent = video.paused ? '播放' : '暂停';
  }

  /* 全屏时浮在屏幕上的操作条：旋转后原生控件会侧躺，所以用这几个按钮
     —— 左右两侧的小圆钮负责「收起/展开」和「退出全屏」，收起后操作条整条藏起来，
        但这两个圆钮一直留着，所以不会出现「退不出去」的死局。 */
  let tapTimer = 0;

  function ensureFsBar() {
    let bar = $('#fsBar');
    if (bar) return bar;
    bar = document.createElement('div');
    bar.className = 'fs-bar';
    bar.id = 'fsBar';
    bar.hidden = true;
    bar.dataset.open = '1';
    bar.innerHTML = `<button type="button" class="fs-btn fs-nav" id="fsPrev" title="上一集">⏮ 上集</button>
      <button type="button" class="fs-btn fs-nav" id="fsBack" title="后退 10 秒（Shift 30 秒）">−10s</button>
      <button type="button" class="fs-btn fs-nav" id="fsPlay" title="播放 / 暂停">播放</button>
      <button type="button" class="fs-btn fs-nav" id="fsFwd" title="快进 10 秒（Shift 30 秒）">+10s</button>
      <button type="button" class="fs-btn fs-nav" id="fsNext" title="下一集">下集 ⏭</button>
      <button type="button" class="fs-btn" id="fsFlip" title="画面方向反了点这个">↻ 翻转</button>
      <button type="button" class="fs-btn primary" id="fsQuit" title="退出全屏">退出</button>`;
    document.body.appendChild(bar);

    $('#fsPrev').addEventListener('click', (event) => { event.stopPropagation(); stepVideo(-1); });
    $('#fsNext').addEventListener('click', (event) => { event.stopPropagation(); stepVideo(1); });
    $('#fsBack').addEventListener('click', (event) => { event.stopPropagation(); seekBy(event.shiftKey ? -30 : -10); });
    $('#fsFwd').addEventListener('click', (event) => { event.stopPropagation(); seekBy(event.shiftKey ? 30 : 10); });
    $('#fsQuit').addEventListener('click', (event) => { event.stopPropagation(); exitFullscreenAll(); });
    $('#fsFlip').addEventListener('click', (event) => {
      event.stopPropagation();
      const body = document.body;
      if (body.classList.contains('rot')) { body.classList.remove('rot'); body.classList.add('rot-rev'); }
      else if (body.classList.contains('rot-rev')) { body.classList.remove('rot-rev'); body.classList.add('rot'); }
    });
    $('#fsPlay').addEventListener('click', (event) => {
      event.stopPropagation();
      const video = $('#player');
      if (!video) return;
      if (video.paused) video.play().catch(() => {}); else video.pause();
      syncPlayBtn();
    });

    // 底部右下的小三角：点一下整套控制（条 + 三角）直接消失，点画面又会回来 —— 跟常见播放器一样
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.id = 'fsToggle';
    toggle.className = 'fs-toggle';
    toggle.hidden = true;
    toggle.title = '收起播放控制（点画面可以再叫出来）';
    toggle.setAttribute('aria-label', '收起播放控制');
    toggle.textContent = '▾';
    document.body.appendChild(toggle);

    toggle.addEventListener('click', (event) => {
      event.stopPropagation();
      setBarShown(false);
    });

    // 点画面：没有控制条就显示，有就隐藏（双击退出全屏那下不算，见下面的 dblclick）
    document.addEventListener('click', (event) => {
      if (!videoFakeFull()) return;
      const target = event.target;
      if (!target || typeof target.closest !== 'function') return;
      if (target.closest('button, .fs-bar, .fs-toggle')) return;
      if (!target.closest('.player')) return;
      clearTimeout(tapTimer);
      tapTimer = setTimeout(() => {
        const bar = $('#fsBar');
        setBarShown(!(bar && !bar.hidden));
      }, 200);
    }, true);

    return bar;
  }

  /** 显示 / 隐藏整套全屏控制（操作条和小三角一起走，不留残影） */
  function setBarShown(show) {
    const bar = ensureFsBar();
    bar.dataset.open = show ? '1' : '0';
    syncFsBarVisible();
  }

  /** 按当前是否全屏、是否处于「点掉了」的状态，决定操作条和小三角谁露脸 */
  function syncFsBarVisible() {
    const on = Boolean(fsElement()) || videoFakeFull();
    const bar = $('#fsBar');
    const open = !bar || bar.dataset.open !== '0';
    if (bar) bar.hidden = !on || !open;
    const toggle = $('#fsToggle');
    if (toggle) toggle.hidden = !on || !open;
  }

  /** 全屏状态同步到按钮（画面上的 + 工具条的 + 浮层操作条） */
  function syncFullButtons() {
    const on = Boolean(fsElement()) || videoFakeFull();
    for (const btn of $$('#playerFs, #playerFull')) btn.textContent = on ? '退出全屏' : '全屏';
    const fs = $('#playerFs');
    if (fs) fs.setAttribute('aria-label', on ? '退出全屏' : '全屏观看');
    ensureFsBar();
    syncFsBarVisible();
    if (on) syncPlayBtn();
  }

  function exitFullscreenAll() {
    const el = fsElement();
    const exit = document.exitFullscreen || document.webkitExitFullscreen ||
      document.msExitFullscreen || document.mozCancelFullScreen;
    if (el && exit) {
      try { exit.call(document); } catch (error) { /* 忽略 */ }
    }
    document.body.classList.remove('vfull', 'rot', 'rot-rev');
    const video = $('#player');
    if (video) video.controls = true;
    restorePlayer();
    appOrient(false);
    syncFullButtons();
  }

  function fakeFull() {
    if (videoFakeFull()) return;
    readViewport();
    movePlayerToBody();
    document.body.classList.add('vfull');
    applyRotate();
    setBarShown(true);   // 每次进全屏都先把控制条亮出来，藏不藏是用户点出来的
    syncFullButtons();
    if (IN_APP) {
      appOrient(true);
      toast('已全屏，正在转成横屏…');
    } else {
      lockLandscape();
      toast('已全屏：手机横过来画面就正了，方向反了点「翻转方向」');
    }
  }

  let fsTimer = 0;
  function videoFullscreen() {
    const video = $('#player');
    if (!video || !video.currentSrc) { toast('先点一个视频'); return; }
    if (fsElement() || videoFakeFull()) { exitFullscreenAll(); return; }
    // 壳里只走网页铺满 + 原生转屏，绝不去要 WebView 的自定义全屏
    if (IN_APP) { fakeFull(); return; }

    const fallback = () => {
      // iOS 走系统播放器全屏；安卓/iOS 都没有这个接口就走 CSS 兜底
      if (typeof video.webkitEnterFullscreen === 'function') {
        try { video.webkitEnterFullscreen(); return; } catch (error) { /* 继续兜底 */ }
      }
      fakeFull();
    };

    let requested = false;
    const req = video.requestFullscreen || video.webkitRequestFullscreen ||
      video.msRequestFullscreen || video.mozRequestFullScreen;
    if (req) {
      try {
        const p = req.call(video, { navigationUI: 'hide' });
        requested = true;
        if (p && typeof p.then === 'function') {
          p.then(() => { readViewport(); lockLandscape(); syncFullButtons(); })
            .catch(() => { if (!fsElement() && !videoFakeFull()) fallback(); });
        }
      } catch (error) {
        requested = false;
      }
    }
    // 有的内核（华为/微信）调用后既不报错也不进全屏，半秒后核对一次，没进就兜底
    clearTimeout(fsTimer);
    fsTimer = setTimeout(() => {
      if (!fsElement() && !videoFakeFull()) fallback();
    }, requested ? 520 : 0);
  }

  $('#playerFs')?.addEventListener('click', videoFullscreen);
  $('#playerFull')?.addEventListener('click', videoFullscreen);
  document.addEventListener('fullscreenchange', syncFullButtons);
  document.addEventListener('webkitfullscreenchange', syncFullButtons);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && videoFakeFull()) exitFullscreenAll();
  });
  // 手机自己转成横屏了就把旋转去掉；转回来再补上
  const refitFullscreen = () => {
    if (!videoFakeFull()) return;
    readViewport();
    applyRotate();
    syncFullButtons();
  };
  window.addEventListener('resize', refitFullscreen);
  window.addEventListener('orientationchange', () => setTimeout(refitFullscreen, 180));
  $('#player')?.addEventListener('play', syncPlayBtn);
  $('#player')?.addEventListener('pause', syncPlayBtn);
  $('#player')?.addEventListener('dblclick', () => { clearTimeout(tapTimer); videoFullscreen(); });

  $('#videoSearch').addEventListener('click', searchVideos);
  $('#videoQuery').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') searchVideos();
  });
  $('#videoPlan').addEventListener('click', () => {
    const names = $$('#videoList .video-row b').map((b) => b.textContent);
    if (!names.length) { toast('先扫描一个有视频的目录'); return; }
    goView('chapter');
    sendChapter(`我下载了这些课程文件，帮我排学习顺序，并说明每段学完能答哪些面试题：\n${names.slice(0, 60).join('\n')}`);
  });

  /* 边看边记 */
  $('#noteStart').addEventListener('click', noteStart);
  $('#noteStop').addEventListener('click', noteStop);
  $('#noteMark').addEventListener('click', noteMark);
  $('#noteDocx').addEventListener('click', noteDocx);
  $('#noteInput').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') noteMark();
  });

  /* 软件包与脚本 */
  $('#pkgSearch').addEventListener('click', () => pkgSearch());
  $('#pkgQuery').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') pkgSearch();
  });
  $('#pkgPick').addEventListener('click', () => $('#pkgFile').click());
  $('#pkgFile').addEventListener('change', (event) => pkgUpload(event.target.files));
  $('#pkgRefresh').addEventListener('click', pkgLoadFiles);
  $('#pkgFilter').addEventListener('input', renderPkgFiles);
  $('#pkgOpenDir').addEventListener('click', () => copyText(PKG.dir));
  const drop = $('#pkgDrop');
  drop.addEventListener('dragover', (event) => {
    event.preventDefault();
    drop.dataset.hot = 'true';
  });
  drop.addEventListener('dragleave', () => { drop.dataset.hot = 'false'; });
  drop.addEventListener('drop', (event) => {
    event.preventDefault();
    drop.dataset.hot = 'false';
    pkgUpload(event.dataTransfer?.files);
  });

  /* 简历 */
  $('#resumeSend').addEventListener('click', () => {
    const input = $('#resumeInput');
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    sendResume(text);
  });
  $('#resumeInput').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      $('#resumeSend').click();
    }
  });
  $('#btnClearResume').addEventListener('click', () => {
    S.chat.resume = [];
    renderHistory('resume', []);
  });
  $('#btnSaveOutput').addEventListener('click', async () => {
    const last = [...S.chat.resume].reverse().find((m) => m.role === 'assistant');
    if (!last) { toast('还没有输出'); return; }
    try {
      const data = await postJSON('/api/output', { name: '简历与话术', content: last.content });
      toast(`已保存：${data.file}`);
    } catch (error) { toast(error.message); }
  });

  /* 设置 */
  $('#preset').addEventListener('change', (event) => {
    const preset = PRESETS[event.target.value];
    if (!preset) return;
    $('#baseURL').value = preset.baseURL;
    $('#model').value = preset.model;
  });
  $('#btnSaveConfig').addEventListener('click', async () => {
    const msg = $('#settingsMsg');
    try {
      const data = await postJSON('/api/config', {
        baseURL: $('#baseURL').value,
        model: $('#model').value,
        temperature: Number($('#temperature').value),
        thinking: $('#thinkingMode').value,
        extraBody: $('#extraBody').value,
        apiKey: $('#apiKey').value,
        videoRoot: $('#videoRootSet').value,
        notesRoot: $('#notesRootSet').value,
        pkgDir: $('#pkgDirSet').value
      });
      S.config = data.config;
      applyConfigToForm();
      $('#apiKey').value = '';
      msg.textContent = '已保存。密钥只存在本机 data/config.json。';
      toast('配置已保存');
    } catch (error) {
      msg.textContent = error.message;
    }
  });
  $('#btnDiagnose').addEventListener('click', async () => {
    const box = $('#diagBox');
    box.hidden = false;
    box.innerHTML = '<div class="diag-row"><b>·</b><span>正在逐项检查：配置 → DNS → 模型列表 → 真实对话…</span></div>';
    try {
      const data = await postJSON('/api/diagnose', {});
      box.innerHTML = (data.steps || [])
        .map((step) => `<div class="diag-row" data-ok="${step.ok}"><b>${step.ok ? '✓' : '✗'}</b><span><em>${step.name}</em>　${step.detail}</span></div>`)
        .join('') + `<div class="diag-row" data-ok="${data.ok}"><b>${data.ok ? '✓' : '✗'}</b><span>${data.ok ? '整条链路通了，可以直接去刷题/面试。' : '有一项没过，把上面标 ✗ 的那行发我，我按它给的方法改。'}</span></div>`;
      $('#connStatus').dataset.ok = String(Boolean(data.ok));
      $('#connText').textContent = data.ok ? '模型连接正常' : '模型连接失败';
    } catch (error) {
      box.innerHTML = `<div class="diag-row" data-ok="false"><b>✗</b><span>诊断请求本身失败：${error.message}（说明本地服务没在跑？）</span></div>`;
    }
  });

  $('#btnTestConfig').addEventListener('click', async () => {
    const msg = $('#settingsMsg');
    msg.textContent = '测试中…';
    try {
      const data = await postJSON('/api/config/test', {});
      msg.textContent = data.ok
        ? `连接正常：${data.message}（模型 ${data.model || '-'}，耗时 ${data.latency || 0}ms）`
        : `连接失败：${data.error}`;
      $('#connStatus').dataset.ok = String(Boolean(data.ok));
      $('#connText').textContent = data.ok ? '模型连接正常' : '模型连接失败';
    } catch (error) {
      msg.textContent = error.message;
    }
  });
  $('#btnClearKey').addEventListener('click', async () => {
    await postJSON('/api/config', { clearKey: true });
    const state = await api('/api/state');
    S.config = state.config;
    applyConfigToForm();
    toast('密钥已清除');
  });

  /* 语音通话设置 */
  const ASR_PRESET_URLS = {
    siliconflow: { baseURL: 'https://api.siliconflow.cn/v1', model: 'FunAudioLLM/SenseVoiceSmall' },
    openai: { baseURL: 'https://api.openai.com/v1', model: 'whisper-1' },
    dashscope: { baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'paraformer-v2' },
    custom: { baseURL: '', model: '' }
  };
  $('#asrPreset').addEventListener('change', (event) => {
    const preset = ASR_PRESET_URLS[event.target.value];
    if (!preset) return;
    $('#asrBaseURL').value = preset.baseURL;
    $('#asrModel').value = preset.model;
  });
  $('#btnSaveVoice').addEventListener('click', async () => {
    const msg = $('#voiceMsg');
    try {
      const data = await postJSON('/api/config', {
        asrPreset: $('#asrPreset').value,
        asrBaseURL: $('#asrBaseURL').value,
        asrModel: $('#asrModel').value,
        asrKey: $('#asrKey').value,
        ttsVoice: $('#ttsVoice') ? $('#ttsVoice').value : undefined,
        ttsRate: $('#ttsRate').value,
        callAutoTurn: $('#callAutoTurn').value
      });
      S.config = data.config;
      applyConfigToForm();
      $('#asrKey').value = '';
      msg.textContent = '已保存，可以直接点「一对一通话」了。';
      toast('语音设置已保存');
    } catch (error) {
      msg.textContent = error.message;
    }
  });
  $('#btnVoiceTest').addEventListener('click', () => {
    if (typeof Call !== 'undefined') Call.selftest();
  });
  $('#btnClearAsrKey').addEventListener('click', async () => {
    await postJSON('/api/config', { clearAsrKey: true });
    const state = await api('/api/state');
    S.config = state.config;
    applyConfigToForm();
    toast('识别密钥已清除');
  });

  /* 通话入口 */
  $('#btnChapterCall')?.addEventListener('click', () => Call.start('chapter'));
  $('#btnInterviewCall')?.addEventListener('click', () => Call.start('interview'));

  /* 题库订阅 */
  $('#btnBankUpdate')?.addEventListener('click', () => runBankUpdate());
  $('#btnBankWebOnly')?.addEventListener('click', () => runBankUpdate({ webOnly: true }));
  $('#btnBankHistory')?.addEventListener('click', () => openBankRecord(true));
  $('#bankRecordClose')?.addEventListener('click', () => openBankRecord(false));
  $('#bankRecordMask')?.addEventListener('click', () => openBankRecord(false));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !$('#bankRecordModal')?.hidden) openBankRecord(false);
  });
  $('#btnBankImport')?.addEventListener('click', () => {
    const box = $('#bankImportBox');
    box.hidden = !box.hidden;
    if (!box.hidden) {
      const select = $('#bankImportChapter');
      if (select.options.length <= 1 && S.bank?.domains) {
        for (const d of S.bank.domains) {
          const opt = document.createElement('option');
          opt.value = d.name;
          opt.textContent = d.name;
          select.append(opt);
        }
      }
    }
  });
  $('#btnBankImportRun')?.addEventListener('click', runBankImport);
  loadBankMeta();
}

async function runBankImport() {
  const text = $('#bankImportText').value.trim();
  const msg = $('#bankImportMsg');
  if (text.length < 10) { msg.textContent = '先粘点内容进来'; return; }
  msg.textContent = '模型正在整理成题…';
  try {
    const data = await postJSON('/api/bank/import', {
      text,
      source: 'douyin',
      chapter: $('#bankImportChapter').value,
      limit: 6
    });
    if (data.error) throw new Error(data.error);
    msg.textContent = data.added ? `入库 ${data.added} 题，现在共 ${data.total} 题` : '这些题题库里已经有了';
    if (data.added) {
      $('#bankImportText').value = '';
      S.bank = await api('/api/bank');
      await loadBankMeta();
      toast(`新增 ${data.added} 题`);
    }
  } catch (error) {
    msg.textContent = `导入失败：${error.message}`;
  }
}

/* ------------------------------------------------------------------ 题库订阅 */

/** 更新记录单独一层弹层，概览页只留一个入口，记录再多也不会把页面撑长 */
function openBankRecord(open) {
  const modal = $('#bankRecordModal');
  if (!modal) return;
  modal.hidden = !open;
  document.body.classList.toggle('rec-open', Boolean(open));
}

async function loadBankMeta() {
  try {
    S.bankMeta = await api('/api/bank/meta');
  } catch (error) {
    return;
  }
  const meta = S.bankMeta;
  const last = meta.history?.[0];
  const when = meta.updatedAt ? new Date(meta.updatedAt).toLocaleDateString('zh-CN') : '本地原始题库';
  const addedLast = last ? last.added : 0;
  $('#bankUpdateStats').innerHTML = `
    <div class="stat"><b>${meta.total}</b><span>题库总量</span></div>
    <div class="stat"><b>${addedLast}</b><span>上次新增</span></div>
    <div class="stat"><b>${when}</b><span>最近一次更新</span></div>`;

  const all = Array.isArray(meta.history) ? meta.history : [];
  const btn = $('#btnBankHistory');
  if (btn) btn.textContent = all.length ? `更新记录（${all.length}）` : '更新记录';
  const sub = $('#bankRecordSub');
  if (sub) {
    sub.textContent = all.length
      ? `共 ${all.length} 次 · 下面只列最近 ${Math.min(all.length, 8)} 次`
      : '还没更新过';
  }

  const list = $('#bankUpdateList');
  if (!list) return;
  if (!all.length) {
    list.innerHTML = '<p class="muted">还没有更新记录。点「立即全网更新」会从 GitHub 和全网搜一批和你资料相关的新题。</p>';
    return;
  }
  list.innerHTML = all
    .slice(0, 8)
    .map((h) => {
      const at = new Date(h.at).toLocaleString('zh-CN');
      const chapters = Object.entries(h.byChapter || {})
        .map(([name, count]) => `${name} ${count}`)
        .join('、');
      const platforms = Object.entries(h.byPlatform || {})
        .map(([name, count]) => `<span class="tag">${escapeHtml(name)} ${count}</span>`)
        .join(' ');
      const items = (h.items || [])
        .slice(0, 8)
        .map((it) => {
          const src = String(it.source || '');
          const bySource = src.startsWith('web/')
            ? src.slice(4)
            : src.startsWith('github/')
              ? 'GitHub'
              : src === '趋势'
                ? '热点'
                : '';
          const chip = bySource ? `<span class="tag src-chip">${escapeHtml(bySource)}</span>` : '';
          const text = it.q || it.title || it.question || it.content || '';
          return `<li><span class="tag">${escapeHtml(it.id || '')}</span> ${chip} ${escapeHtml(text)}</li>`;
        })
        .join('');
      const rel = h.relevance
        ? `<div class="qa-count">全网线索 ${h.relevance.collected} 条 → 贴合我的学习内容 ${h.relevance.kept} 条（过滤 ${h.relevance.dropped} 条不相关）</div>`
        : '';
      return `<div class="update-item">
        <div class="update-head"><b>${at}</b><span class="tag">+${h.added} 题</span><span class="muted">${escapeHtml(chapters)}</span></div>
        ${rel}
        ${platforms ? `<div class="update-src">${platforms}</div>` : ''}
        <ul class="update-list">${items}</ul>
      </div>`;
    })
    .join('');
}

async function runBankUpdate(options = {}) {
  const webOnly = Boolean(options.webOnly);
  const btn = webOnly ? $('#btnBankWebOnly') : $('#btnBankUpdate');
  const msg = $('#bankUpdateMsg');
  if (!btn || btn.disabled) return;
  btn.disabled = true;
  msg.textContent = webOnly
    ? '正在全网搜（CSDN / 掘金 / 头条·抖音 / 小红书 / 360·必应·百度）并整理入库…（1–3 分钟）'
    : '正在抓 GitHub 题库 + 全网搜（CSDN / 掘金 / 头条·抖音 / 小红书 / 360·必应·百度），再让模型整理…（2–4 分钟）';
  try {
    const data = await postJSON('/api/bank/update', {
      limit: webOnly ? 6 : 12,
      trend: webOnly ? 0 : 5,
      web: webOnly ? 10 : 10,
      github: !webOnly
    });
    if (data.error) throw new Error(data.error);
    const plat = Object.entries(data.latest?.byPlatform || {})
      .map(([name, count]) => `${name} ${count}`)
      .join(' / ');
    msg.textContent = data.added
      ? `新增 ${data.added} 题，现在共 ${data.total} 题（${plat || '来源见记录'}，${Math.round(data.ms / 1000)}s）`
      : `这次没有新题，题库仍是 ${data.total} 题`;
    const state = await api('/api/state');
    S.bank = await api('/api/bank');
    S.config = state.config;
    S.summary = state.summary;
    if (typeof renderChapterSelect === 'function') renderChapterSelect();
    renderHomeStats();
    await loadBankMeta();
    if (data.added) toast(`题库已更新 +${data.added}`);
  } catch (error) {
    msg.textContent = `更新失败：${error.message}`;
  } finally {
    btn.disabled = false;
  }
}

/* ------------------------------------------------------------------ 投递简历 */

const J = {
  profile: null,
  binded: false,
  lanes: null,
  match: null,
  tailor: null,
  check: null,
  apps: [],
  statuses: ['待投', '已投', '已回复', '约面', '一面', '二面', '三面', 'HR面', 'Offer', '已挂', '已放弃']
};

function jTab(name) {
  for (const btn of $$('#jobTabs .chip')) btn.setAttribute('aria-pressed', String(btn.dataset.jobtab === name));
  for (const pane of $$('.job-pane')) pane.hidden = pane.id !== `jobPane-${name}`;
}

function jLines(text) {
  return String(text || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

function jJoinList(value) {
  return (Array.isArray(value) ? value : []).join(', ');
}

function jReadList(text) {
  return String(text || '')
    .split(/[,，、;；\n]+/)
    .map((x) => x.trim())
    .filter(Boolean);
}

function jReadEntries(text, keys) {
  return jLines(text).map((line) => {
    const parts = line.split('|').map((x) => x.trim());
    const item = {};
    keys.forEach((key, index) => { item[key] = parts[index] || ''; });
    item.points = parts[keys.length] ? [parts[keys.length]] : [];
    return item;
  });
}

function jWriteEntries(list, keys) {
  return (Array.isArray(list) ? list : [])
    .map((item) => keys.map((key) => item[key] || '').concat([(item.points || []).join('；')]).join(' | '))
    .join('\n');
}

function jFillForm(profile) {
  const p = profile || {};
  const set = (sel, value) => { const el = $(sel); if (el) el.value = value == null ? '' : value; };
  set('#jobName', p.name);
  set('#jobCity', p.city);
  set('#jobTarget', p.target);
  set('#jobSalary', p.salary);
  set('#jobEducation', p.education);
  set('#jobSchool', [p.school, p.major].filter(Boolean).join(' · '));
  set('#jobGraduated', p.graduated);
  set('#jobPhone', p.phone);
  set('#jobEmail', p.email);
  set('#jobCerts', jJoinList(p.certs));
  set('#jobSkills', jJoinList(p.skills));
  set('#jobExp', jWriteEntries(p.experience, ['company', 'role', 'time']));
  set('#jobProjects', jWriteEntries(p.projects, ['name', 'role', 'time']));
  set('#jobRaw', p.raw);
}

function jReadForm() {
  const val = (sel) => { const el = $(sel); return el ? el.value.trim() : ''; };
  const school = val('#jobSchool');
  const parts = school.split('·').map((x) => x.trim());
  return {
    name: val('#jobName'),
    city: val('#jobCity'),
    target: val('#jobTarget'),
    salary: val('#jobSalary'),
    education: val('#jobEducation'),
    school: parts[0] || '',
    major: parts.slice(1).join(' · '),
    graduated: val('#jobGraduated'),
    phone: val('#jobPhone'),
    email: val('#jobEmail'),
    certs: jReadList(val('#jobCerts')),
    skills: jReadList(val('#jobSkills')),
    experience: jReadEntries(val('#jobExp'), ['company', 'role', 'time']),
    projects: jReadEntries(val('#jobProjects'), ['name', 'role', 'time']),
    raw: val('#jobRaw')
  };
}

async function jobsLoadProfile() {
  try {
    const data = await api('/api/jobs/profile');
    J.profile = data.profile;
    if (data.statuses) J.statuses = data.statuses;
    jFillForm(data.profile);
    if (data.empty) {
      $('#jobProfileMsg').textContent = '档案还是空的：先填几项，或点「用我的 resume.md」';
    } else {
      $('#jobProfileMsg').textContent = data.profile.updatedAt
        ? `档案已载入（${new Date(data.profile.updatedAt).toLocaleString('zh-CN')}）`
        : '档案已载入';
    }
  } catch (error) {
    $('#jobProfileMsg').textContent = `读取档案失败：${error.message}`;
  }
}

async function jobSaveProfile(silent) {
  const btn = $('#jobSaveProfile');
  if (btn) btn.disabled = true;
  $('#jobProfileMsg').textContent = '保存中…';
  try {
    const data = await postJSON('/api/jobs/profile', { profile: jReadForm() });
    J.profile = data.profile;
    if (!silent) toast('档案已保存');
    $('#jobProfileMsg').textContent = '已保存，筛选和定制都会用这份档案';
    return data.profile;
  } catch (error) {
    $('#jobProfileMsg').textContent = `保存失败：${error.message}`;
    throw error;
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function jobParseRaw() {
  const text = ($('#jobRaw') || {}).value || '';
  if (text.trim().length < 30) { toast('先把简历正文粘到大文本框里'); return; }
  const btn = $('#jobParseRaw');
  btn.disabled = true;
  $('#jobProfileMsg').textContent = '正在让模型拆字段…';
  try {
    const data = await postJSON('/api/jobs/parse', { text });
    J.profile = data.profile;
    jFillForm(data.profile);
    $('#jobProfileMsg').textContent = '拆好了，检查一下有没有错，再点「保存档案」';
    toast('已自动填好档案字段');
  } catch (error) {
    $('#jobProfileMsg').textContent = `解析失败：${error.message}`;
  } finally {
    btn.disabled = false;
  }
}

async function jobLoadResume() {
  try {
    const data = await api('/api/jobs/profile');
    if (!data.resumeText) {
      $('#jobProfileMsg').textContent = '没读到 resume.md，可以把简历文字直接粘到大文本框';
      return;
    }
    $('#jobRaw').value = data.resumeText;
    $('#jobProfileMsg').textContent = '已把 resume.md 填进大文本框，点「AI 拆成档案字段」自动填各项';
    toast('已载入 resume.md');
  } catch (error) {
    $('#jobProfileMsg').textContent = `读取失败：${error.message}`;
  }
}

async function jobResetProfile() {
  try {
    const data = await postJSON('/api/jobs/profile', { action: 'reset' });
    J.profile = data.profile;
    jFillForm(data.profile);
    $('#jobProfileMsg').textContent = '档案已清空';
  } catch (error) {
    $('#jobProfileMsg').textContent = `清空失败：${error.message}`;
  }
}

function jPlatformLinks(platforms, limit) {
  const list = (platforms || []).slice(0, limit || 6);
  return `<div class="job-plats">${list
    .map((p) => `<a class="job-plat" href="${p.links[0].url}" target="_blank" rel="noopener" title="${escapeHtml(p.tip)}">
        <b>${escapeHtml(p.icon)}</b><span>${escapeHtml(p.name)}</span><em>${escapeHtml(p.links[0].keyword)}</em>
      </a>`)
    .join('')}</div>`;
}

function jRenderLanes(data) {
  const box = $('#jobLanesOut');
  const lanes = data.lanes || [];
  if (!lanes.length) { box.innerHTML = '<p class="muted">这次没给出方向，重试一次。</p>'; return; }
  box.innerHTML =
    (data.advice ? `<p class="job-advice">${escapeHtml(data.advice)}</p>` : '') +
    lanes
      .map((lane) => {
        const gaps = (lane.gap || []).map((g) => `<li>${escapeHtml(g)}</li>`).join('');
        return `<div class="job-card">
          <div class="job-card-head">
            <b>${escapeHtml(lane.name || '')}</b>
            <span class="tag">${escapeHtml(lane.keyword || '')}</span>
            ${lane.level ? `<span class="tag">${escapeHtml(lane.level)}</span>` : ''}
            ${lane.salary ? `<span class="tag hot">${escapeHtml(lane.salary)}</span>` : ''}
          </div>
          ${lane.reason ? `<p class="job-reason">${escapeHtml(lane.reason)}</p>` : ''}
          ${gaps ? `<div class="job-gap"><span>还差</span><ul>${gaps}</ul></div>` : ''}
          ${jPlatformLinks(lane.matrix, 6)}
          <div class="row wrap">
            <button class="btn small" data-lane-check="${escapeHtml(lane.name || '')}">这个方向要背调哪家？</button>
            <button class="btn small ghost" data-lane-tailor="${escapeHtml(lane.name || '')}">按这个方向改简历</button>
          </div>
        </div>`;
      })
      .join('');
}

async function jobRunLanes() {
  const btn = $('#jobRunLanes');
  const msg = $('#jobLanesMsg');
  btn.disabled = true;
  msg.textContent = '正在按你的档案匹配方向…（10–30 秒）';
  try {
    const data = await postJSON('/api/jobs/lanes', {});
    J.lanes = data;
    jRenderLanes(data);
    msg.textContent = `${(data.lanes || []).length} 个方向，点平台图标直接搜`;
    toast('岗位方向已生成');
  } catch (error) {
    msg.textContent = `失败：${error.message}`;
  } finally {
    btn.disabled = false;
  }
}

async function jobRunPlatforms() {
  const keyword = ($('#jobKeyword') || {}).value || '';
  if (!keyword.trim()) { toast('先写个关键词，例如 linux运维'); return; }
  const btn = $('#jobRunPlatforms');
  btn.disabled = true;
  try {
    const data = await postJSON('/api/jobs/platforms', { keywords: jReadList(keyword) });
    const platforms = data.platforms || [];
    $('#jobPlatformOut').innerHTML = `<div class="job-plat-grid">${platforms
      .map((p) => {
        const links = p.links.map((l) => `<a href="${l.url}" target="_blank" rel="noopener">${escapeHtml(l.keyword)}</a>`).join('');
        return `<div class="job-plat-row">
          <div class="job-plat-name"><b>${escapeHtml(p.icon)}</b><span>${escapeHtml(p.name)}</span></div>
          <div class="job-plat-links">${links}</div>
          <div class="job-plat-tip">${escapeHtml(p.tip)}</div>
        </div>`;
      })
      .join('')}</div>`;
  } catch (error) {
    $('#jobPlatformOut').innerHTML = `<p class="muted">失败：${escapeHtml(error.message)}</p>`;
  } finally {
    btn.disabled = false;
  }
}

/* ------------------------------------------------- 实时岗位抓取（BOSS / 51job / 猎聘） */

function liveItems() { return (J.live && J.live.items) || []; }

function liveIsBoss(it) { return /zhipin\.com/.test((it && it.url) || ''); }

function liveFiltered() {
  const kw = (($('#jobFilterKw') || {}).value || '').trim().toLowerCase();
  const exp = ($('#jobFilterExp') || {}).value || '';
  return liveItems().filter((it) => {
    const hay = [it.title, it.company, it.area, (it.tags || []).join(' ')].join(' ').toLowerCase();
    if (kw && !hay.includes(kw)) return false;
    if (exp) {
      const tags = (it.tags || []).join(' ');
      if (exp === '不限') { if (!/经验不限|不限/.test(tags)) return false; }
      else if (!tags.includes(exp)) return false;
    }
    return true;
  });
}

function renderLive() {
  const box = $('#jobLiveOut');
  if (!box) return;
  const all = liveItems();
  const list = liveFiltered();
  const countEl = $('#jobLiveCount');
  if (countEl) countEl.textContent = list.length === all.length ? `共 ${all.length} 条` : `筛出 ${list.length} / ${all.length} 条`;
  if (!all.length) { box.innerHTML = ''; return; }
  box.innerHTML = list
    .map((it) => {
      const idx = all.indexOf(it);
      const tags = (it.tags || []).map((t) => `<span class="tag">${escapeHtml(t)}</span>`).join('');
      const boss = liveIsBoss(it);
      const actions = boss
        ? `<button class="btn small" data-live-detail="${idx}">看 JD</button>
           <button class="btn small primary" data-live-apply="${idx}">一键投递</button>
           <button class="btn small ghost" data-live-open="${idx}">在浏览器打开</button>
           <button class="btn small ghost" data-live-log="${idx}">记台账</button>`
        : `<button class="btn small" data-live-detail="${idx}">看 JD</button>
           <button class="btn small primary" data-live-open="${idx}">去平台投递</button>
           <button class="btn small ghost" data-live-log="${idx}">记台账</button>`;
      return `<div class="job-live-card">
        <div class="job-live-main">
          <a class="job-live-title" href="${escapeHtml(it.url)}" target="_blank" rel="noopener">${escapeHtml(it.title)}</a>
          <span class="job-live-salary${it.salary ? '' : ' muted'}">${escapeHtml(it.salary || '薪资面议')}</span>
        </div>
        <div class="job-live-meta">
          <span class="job-live-co">${escapeHtml(it.company || '')}</span>
          <span>${escapeHtml(it.area || '')}</span>
          ${tags}
        </div>
        <div class="row wrap job-live-actions">${actions}</div>
        <div class="job-live-jd" id="jobLiveJd-${idx}" hidden></div>
      </div>`;
    })
    .join('');
}

async function liveStatus() {
  const txt = $('#jobLiveStatus');
  const dot = $('#jobLiveDot');
  if (!txt) return;
  try {
    const st = await api('/api/live/status');
    if (!st.browser) {
      txt.textContent = '后台浏览器：未启动（第一次搜岗位会自动拉起）';
      if (dot) dot.dataset.on = '0';
      return;
    }
    txt.textContent = st.bossLogin
      ? '后台浏览器：已就绪 · BOSS 已登录（能看薪资、能一键投递）'
      : '后台浏览器：已就绪 · BOSS 未登录（能看岗位名，薪资和投递要先登录）';
    if (dot) dot.dataset.on = st.bossLogin ? '2' : '1';
  } catch (error) {
    txt.textContent = `后台浏览器：检查失败 ${error.message}`;
  }
}

async function liveSearch() {
  const kw = (($('#jobSearchKw') || {}).value || '').trim();
  if (!kw) { toast('先写岗位关键词，例如 linux运维'); return; }
  const city = ($('#jobSearchCity') || {}).value || '济南';
  const platform = ($('#jobSearchPlat') || {}).value || 'boss';
  const msg = $('#jobSearchMsg');
  const btn = $('#jobSearchGo');
  btn.disabled = true;
  const PLAT_NAME = { boss: 'BOSS直聘', '51job': '前程无忧', liepin: '猎聘', zhilian: '智联招聘', '58': '58同城', lagou: '拉勾' };
  msg.textContent = `正在后台浏览器里搜 ${PLAT_NAME[platform] || platform}…（15–40 秒，第一次会拉起浏览器）`;
  try {
    const data = await postJSON('/api/live/search', { keyword: kw, city, platform });
    if (!data.ok) {
      msg.textContent = data.error || '没搜到';
      if (data.openUrl) {
        await postJSON('/api/live/open', { url: data.openUrl }).catch(() => {});
        msg.textContent += '（已在后台浏览器打开，可以自己看）';
      }
      return;
    }
    J.live = data;
    const filter = $('#jobLiveFilter');
    if (filter) filter.hidden = false;
    renderLive();
    msg.textContent = `抓到 ${data.items.length} 条 · ${(PLAT_NAME[data.platform] || data.platform)} · ${city} · ${data.keyword}`;
    liveStatus();
  } catch (error) {
    msg.textContent = `失败：${error.message}`;
  } finally {
    btn.disabled = false;
  }
}

async function liveDetail(idx) {
  const it = liveItems()[idx];
  if (!it) return;
  const box = document.getElementById(`jobLiveJd-${idx}`);
  if (!box) return;
  if (!box.hidden) { box.hidden = true; return; }
  box.hidden = false;
  box.innerHTML = '<p class="muted">正在读 JD…（5–15 秒）</p>';
  if (!liveIsBoss(it)) {
    box.innerHTML = `<div class="job-live-jdtext">这是 ${escapeHtml((it.company || '') + ' · ' + (it.area || ''))} 的岗位，JD 在平台页面上。
      已经帮你在后台浏览器里打开了，看完回来点「记台账」即可。</div>
      <p class="muted small">${escapeHtml(it.salary || '')} ${(it.tags || []).join(' · ')}</p>
      <p class="muted small">要在这个平台直接投，点「去平台投递」。</p>`;
    postJSON('/api/live/open', { url: it.url }).catch(() => {});
    return;
  }
  try {
    const d = await postJSON('/api/live/detail', { url: it.url });
    if (!d.ok) { box.innerHTML = `<p class="muted">${escapeHtml(d.error || '读不出来')}</p>`; return; }
    box.innerHTML = `
      ${d.salary ? `<div class="job-live-jdrow"><b>薪资</b>${escapeHtml(d.salary)}</div>` : ''}
      ${d.company ? `<div class="job-live-jdrow"><b>公司</b>${escapeHtml(d.company)}</div>` : ''}
      ${d.hrName ? `<div class="job-live-jdrow"><b>招聘者</b>${escapeHtml(d.hrName)}</div>` : ''}
      ${(d.tags || []).length ? `<div class="job-live-jdrow"><b>标签</b>${d.tags.map((t) => escapeHtml(t)).join(' · ')}</div>` : ''}
      <div class="job-live-jdtext">${escapeHtml(d.jd || '（这页没给出 JD 正文，点「在浏览器打开」自己看）')}</div>
      ${d.needLogin ? '<p class="muted small">BOSS 要求登录才给完整 JD，登录后再点一次「看 JD」。</p>' : ''}`;
  } catch (error) {
    box.innerHTML = `<p class="muted">失败：${escapeHtml(error.message)}</p>`;
  }
}

async function liveLog(idx) {
  const it = liveItems()[idx];
  if (!it) return;
  const chan = /zhipin\.com/.test(it.url) ? 'BOSS直聘' : /51job/.test(it.url) ? '前程无忧' : /liepin/.test(it.url) ? '猎聘' : '招聘平台';
  try {
    await postJSON('/api/jobs/apps', {
      item: { company: it.company || '', role: it.title || '', channel: chan, status: '待投', salary: it.salary || '', url: it.url, note: '来自实时搜岗' }
    });
    toast('已记进投递台账');
    jobAppsLoad().catch(() => {});
  } catch (error) {
    toast(`记账失败：${error.message}`);
  }
}

async function liveApply(idx) {
  const it = liveItems()[idx];
  if (!it) return;
  const greeting = (($('#jobGreeting') || {}).value || '').trim();
  const msg = $('#jobApplyMsg');
  msg.textContent = '正在点「立即沟通」…';
  try {
    const r = await postJSON('/api/live/apply', { url: it.url, greeting });
    if (!r.ok) {
      msg.textContent = r.error || '没投出去';
      if (r.code === 'NEED_LOGIN') await liveLogin();
      return;
    }
    msg.textContent = r.message || '已投递';
    if (r.already) {
      toast(`${it.title} · 之前投过了`);
      return;
    }
    toast(`${it.title} · 已投递`);
    await postJSON('/api/jobs/apps', {
      item: { company: it.company || '', role: it.title || '', channel: 'BOSS直聘', status: '已投', salary: it.salary || '', url: it.url, note: '一键投递' }
    }).catch(() => {});
    jobAppsLoad().catch(() => {});
  } catch (error) {
    msg.textContent = `失败：${error.message}`;
  }
}

async function liveLogin() {
  const msg = $('#jobSearchMsg');
  if (msg) msg.textContent = '正在把登录窗口弹到屏幕中间…';
  try {
    const r = await postJSON('/api/live/login', {});
    if (msg) msg.textContent = r.hint || '在弹出来的窗口里登录，完成后点「重新检查」';
    if (!r.ok) toast(r.error || '没弹出来');
  } catch (error) {
    if (msg) msg.textContent = `失败：${error.message}`;
  }
}

async function liveOpen(idx) {
  const it = liveItems()[idx];
  if (!it) return;
  try {
    await postJSON('/api/live/open', { url: it.url });
    toast('已在后台浏览器打开（窗口已弹出来）');
  } catch (error) {
    toast(`打开失败：${error.message}`);
  }
}

function liveGreetingAuto() {
  const p = J.profile || {};
  const skills = (p.skills || []).slice(0, 3).map((s) => String(s).split(/[（(，,]/)[0].trim()).filter(Boolean).join('、');
  const exp = (p.experience || [])[0];
  const who = exp && exp.company ? `在${exp.company}做过${exp.role || '运维'}，` : '';
  const text = `您好，我是${p.name || '求职者'}，${who}熟悉${skills || 'Linux、Nginx、Zabbix'}，人在${p.city || '济南'}，可随时到岗。`;
  $('#jobGreeting').value = text;
  toast('已按档案生成，可以自己改');
}

function jRenderMatch(data) {
  const box = $('#jobMatchOut');
  const hits = (data.hits || []).map((x) => `<li>${escapeHtml(x)}</li>`).join('');
  const gaps = (data.gaps || []).map((x) => `<li>${escapeHtml(x)}</li>`).join('');
  const tailor = (data.tailor || []).map((x) => `<li>${escapeHtml(x)}</li>`).join('');
  const tone = data.score >= 75 ? 'good' : data.score >= 55 ? 'mid' : 'bad';
  box.innerHTML = `<div class="job-score" data-tone="${tone}">
      <div class="job-score-num">${data.score}</div>
      <div class="job-score-meta"><b>${escapeHtml(data.verdict || '')}</b><span>${escapeHtml(data.salaryFit || '')}</span></div>
    </div>
    <div class="job-two">
      <div><h4>他对得上</h4>${hits ? `<ul>${hits}</ul>` : '<p class="muted">没有明确命中的点，JD 要求偏高</p>'}</div>
      <div><h4>他还缺</h4>${gaps ? `<ul>${gaps}</ul>` : '<p class="muted">没有明显缺口</p>'}</div>
    </div>
    ${tailor ? `<h4>简历要这么改</h4><ul class="job-todo">${tailor}</ul>` : ''}
    <div class="job-talk">
      <div>
        <div class="note-label">BOSS 打招呼（复制就发）</div>
        <p class="job-quote" id="jobGreeting">${escapeHtml(data.greeting || '')}</p>
        <button class="btn small" data-copy="jobGreeting">复制招呼语</button>
      </div>
      <div>
        <div class="note-label">邮件正文</div>
        <p class="job-quote" id="jobEmailText">${escapeHtml(data.email || '')}</p>
        <button class="btn small" data-copy="jobEmailText">复制邮件</button>
      </div>
    </div>`;
}

async function jobRunMatch() {
  const jd = ($('#jobMatchJd') || {}).value || '';
  if (jd.trim().length < 20) { toast('把 JD 粘进来再打分'); return; }
  const btn = $('#jobRunMatch');
  const msg = $('#jobMatchMsg');
  btn.disabled = true;
  msg.textContent = '正在比对档案…（10–25 秒）';
  try {
    const data = await postJSON('/api/jobs/match', { jd });
    J.match = data;
    jRenderMatch(data);
    msg.textContent = `匹配 ${data.score} 分 · ${data.verdict}`;
  } catch (error) {
    msg.textContent = `失败：${error.message}`;
  } finally {
    btn.disabled = false;
  }
}

function jobMatchToTailor() {
  const jd = ($('#jobMatchJd') || {}).value || '';
  if (!jd.trim()) { toast('先把 JD 填上'); return; }
  $('#jobTailorJd').value = jd;
  jTab('tailor');
  $('#jobTailorCompany').focus();
  toast('JD 已带过去，填公司名和岗位名再生成');
}

function jRenderTailor(data) {
  const box = $('#jobTailorOut');
  const warn = (data.warn || []).map((x) => `<li>${escapeHtml(x)}</li>`).join('');
  box.innerHTML = `
    ${data.summary ? `<p class="job-advice">${escapeHtml(data.summary)}</p>` : ''}
    ${(data.highlights || []).length ? `<div class="job-gap"><span>最强卖点</span><ul>${data.highlights.map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ul></div>` : ''}
    ${warn ? `<div class="job-warn"><b>面试一定会被追问</b><ul>${warn}</ul></div>` : ''}
    <div class="job-resume" id="jobResumeMd">${md(data.markdown || '')}</div>
    ${data.docx ? `<p class="muted">已导出：${escapeHtml(data.docx.name)} · ${(data.docx.bytes / 1024).toFixed(0)} KB</p><a class="btn" id="jobTailorDownload" href="${data.docx.download}" download>下载 Word</a>` : ''}`;
  $('#jobTailorDocx').hidden = false;
  $('#jobTailorCopy').hidden = false;
}

async function jobRunTailor(exportDocx) {
  const btn = $('#jobRunTailor');
  const msg = $('#jobTailorMsg');
  btn.disabled = true;
  msg.textContent = exportDocx ? '正在生成并导出 Word…（30–60 秒）' : '正在按岗位改写…（30–60 秒）';
  try {
    const data = await postJSON('/api/jobs/tailor', {
      company: ($('#jobTailorCompany') || {}).value || '',
      role: ($('#jobTailorRole') || {}).value || '',
      jd: ($('#jobTailorJd') || {}).value || '',
      exportDocx: Boolean(exportDocx)
    });
    J.tailor = data;
    jRenderTailor(data);
    msg.textContent = exportDocx ? 'Word 已生成，点「下载 Word」存下来' : '简历已生成，需要文件就点「导出 Word」';
    toast(exportDocx ? '定制简历 Word 已生成' : '定制简历已生成');
  } catch (error) {
    msg.textContent = `失败：${error.message}`;
  } finally {
    btn.disabled = false;
  }
}

function jRenderCheck(data) {
  const r = data.report || {};
  const ul = (list, cls) => (list && list.length ? `<ul class="${cls || ''}">${list.map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ul>` : '<p class="muted">没查到明确信息</p>');
  const sources = (data.sources || [])
    .map((s) => `<li><a href="${escapeHtml(s.url)}" target="_blank" rel="noopener">${escapeHtml(s.title)}</a></li>`)
    .join('');
  const tone = /别去|谨慎/.test(r.verdict || '') ? 'bad' : /值得|可以聊/.test(r.verdict || '') ? 'good' : 'mid';
  $('#jobCheckOut').innerHTML = `
    <div class="job-score" data-tone="${tone}">
      <div class="job-score-meta"><b>${escapeHtml(r.verdict || '暂无结论')}</b><span>${escapeHtml(r.nature || '')} · ${escapeHtml(r.size || '')} · 信息把握 ${escapeHtml(r.confidence || '低')}</span></div>
    </div>
    <div class="job-two">
      <div><h4>做什么的</h4><p>${escapeHtml(r.business || '不确定')}</p><h4>资本/规模</h4><p>${escapeHtml(r.funding || '不确定')}</p></div>
      <div><h4>值得去的点</h4>${ul(r.pros)}<h4>要警惕</h4>${ul(r.cons, 'job-bad')}</div>
    </div>
    ${(r.risk || []).length ? `<div class="job-warn"><b>风险信号</b>${ul(r.risk)}</div>` : ''}
    <div class="job-two">
      <div><h4>面试流程传闻</h4>${ul(r.interview)}</div>
      <div><h4>面试时一定要问</h4>${ul(r.ask)}</div>
    </div>
    ${sources ? `<details class="job-sources"><summary>信息来源（${(data.sources || []).length} 条）</summary><ul>${sources}</ul></details>` : ''}
    <p class="muted small">${escapeHtml(data.disclaimer || '')}</p>`;
  $('#jobCheckToApp').hidden = false;
}

async function jobRunCheck() {
  const company = ($('#jobCompany') || {}).value || '';
  if (company.trim().length < 2) { toast('写清公司全名'); return; }
  const btn = $('#jobRunCheck');
  const msg = $('#jobCheckMsg');
  btn.disabled = true;
  msg.textContent = '正在全网查公开信息…（20–50 秒）';
  $('#jobCheckOut').innerHTML = '';
  try {
    const data = await postJSON('/api/jobs/backcheck', { company });
    J.check = data;
    jRenderCheck(data);
    msg.textContent = `查到 ${(data.sources || []).length} 条公开线索`;
  } catch (error) {
    msg.textContent = `失败：${error.message}`;
  } finally {
    btn.disabled = false;
  }
}

function jRenderApps(data) {
  const items = data.items || [];
  J.apps = items;
  if (data.statuses) J.statuses = data.statuses;
  const s = data.stats || {};
  const statBox = $('#jobAppStats');
  if (statBox) {
    statBox.innerHTML = `
      <div class="stat"><b>${s.total || 0}</b><span>总投递</span></div>
      <div class="stat"><b>${s.week || 0}</b><span>近 7 天</span></div>
      <div class="stat"><b>${s.replied || 0}</b><span>有回复</span></div>
      <div class="stat"><b>${s.replyRate || 0}%</b><span>回复率</span></div>`;
  }
  const list = $('#jobAppList');
  if (!list) return;
  if (!items.length) {
    list.innerHTML = '<p class="muted">还没有记录。投完一家就在上面记一条，面试流程多了才看得清哪条渠道有效。</p>';
    return;
  }
  list.innerHTML = items
    .map((a) => {
      const options = J.statuses
        .map((st) => `<option${st === a.status ? ' selected' : ''}>${st}</option>`)
        .join('');
      return `<div class="job-app">
        <div class="job-app-main">
          <b>${escapeHtml(a.company)}</b>
          <span class="tag">${escapeHtml(a.role || '岗位未填')}</span>
          <span class="tag">${escapeHtml(a.channel || '')}</span>
          ${a.salary ? `<span class="tag hot">${escapeHtml(a.salary)}</span>` : ''}
          <span class="muted">${escapeHtml(a.date || '')}</span>
        </div>
        ${a.note ? `<p class="muted small">${escapeHtml(a.note)}</p>` : ''}
        <div class="row wrap">
          <select data-app-status="${escapeHtml(a.id)}">${options}</select>
          ${a.url ? `<a class="btn small" href="${escapeHtml(a.url)}" target="_blank" rel="noopener">打开岗位</a>` : ''}
          <button class="btn small ghost" data-app-del="${escapeHtml(a.id)}">删除</button>
        </div>
      </div>`;
    })
    .join('');
}

async function jobAppsLoad() {
  try {
    const data = await api('/api/jobs/apps');
    jRenderApps(data);
    const sel = $('#appStatus');
    if (sel && !sel.options.length) {
      sel.innerHTML = J.statuses.map((st) => `<option${st === '已投' ? ' selected' : ''}>${st}</option>`).join('');
    }
    if ($('#appDate') && !$('#appDate').value) $('#appDate').value = new Date().toISOString().slice(0, 10);
  } catch (error) {
    $('#appMsg').textContent = `读取失败：${error.message}`;
  }
}

async function jobAppSave() {
  const company = ($('#appCompany') || {}).value || '';
  if (!company.trim()) { toast('公司名不能为空'); return; }
  const msg = $('#appMsg');
  msg.textContent = '保存中…';
  try {
    const data = await postJSON('/api/jobs/apps', {
      item: {
        company,
        role: ($('#appRole') || {}).value || '',
        channel: ($('#appChannel') || {}).value || 'BOSS直聘',
        status: ($('#appStatus') || {}).value || '已投',
        salary: ($('#appSalary') || {}).value || '',
        date: ($('#appDate') || {}).value || '',
        note: ($('#appNote') || {}).value || ''
      }
    });
    jRenderApps(data);
    msg.textContent = '已记一条';
    $('#appCompany').value = '';
    $('#appRole').value = '';
    $('#appNote').value = '';
    toast('已记进投递台账');
  } catch (error) {
    msg.textContent = `保存失败：${error.message}`;
  }
}

async function jobAppStatus(id, status) {
  try {
    const data = await postJSON('/api/jobs/apps', { action: 'status', id, status });
    jRenderApps(data);
    toast(`状态改成「${status}」`);
  } catch (error) {
    toast(`改状态失败：${error.message}`);
  }
}

async function jobAppDelete(id) {
  try {
    const data = await postJSON('/api/jobs/apps', { action: 'delete', id });
    jRenderApps(data);
    toast('已删除');
  } catch (error) {
    toast(`删除失败：${error.message}`);
  }
}

function jobCheckToApp() {
  const company = ($('#jobCompany') || {}).value || '';
  if ($('#appCompany')) $('#appCompany').value = company;
  jTab('apps');
  jobAppsLoad();
  toast('公司名已带到台账，填岗位和渠道再记一条');
}

function jobsBind() {
  if (J.binded) return;
  J.binded = true;
  for (const btn of $$('#jobTabs .chip')) {
    btn.onclick = () => {
      jTab(btn.dataset.jobtab);
      if (btn.dataset.jobtab === 'apps') jobAppsLoad();
      if (btn.dataset.jobtab === 'lanes') liveStatus();
    };
  }
  $('#jobSaveProfile').onclick = () => jobSaveProfile(false).catch(() => {});
  $('#jobParseRaw').onclick = jobParseRaw;
  $('#jobLoadResume').onclick = jobLoadResume;
  $('#jobResetProfile').onclick = jobResetProfile;
  $('#jobRunLanes').onclick = jobRunLanes;
  $('#jobRunPlatforms').onclick = jobRunPlatforms;
  if ($('#jobSearchGo')) $('#jobSearchGo').onclick = liveSearch;
  if ($('#jobBossLogin')) $('#jobBossLogin').onclick = liveLogin;
  if ($('#jobLiveCheck')) $('#jobLiveCheck').onclick = liveStatus;
  if ($('#jobLiveHide')) $('#jobLiveHide').onclick = () => postJSON('/api/live/hide', {}).then(() => toast('浏览器窗口已收起')).catch(() => {});
  if ($('#jobGreetingAuto')) $('#jobGreetingAuto').onclick = liveGreetingAuto;
  if ($('#jobFilterKw')) $('#jobFilterKw').addEventListener('input', renderLive);
  if ($('#jobFilterExp')) $('#jobFilterExp').addEventListener('change', renderLive);
  if ($('#jobSearchKw')) $('#jobSearchKw').addEventListener('keydown', (event) => { if (event.key === 'Enter') liveSearch(); });
  $('#jobKeyword').addEventListener('keydown', (event) => { if (event.key === 'Enter') jobRunPlatforms(); });
  $('#jobRunMatch').onclick = jobRunMatch;
  $('#jobMatchToTailor').onclick = jobMatchToTailor;
  $('#jobRunTailor').onclick = () => jobRunTailor(false);
  $('#jobTailorDocx').onclick = () => jobRunTailor(true);
  $('#jobTailorCopy').onclick = () => {
    if (J.tailor && J.tailor.markdown) { copyText(J.tailor.markdown); toast('Markdown 已复制'); }
  };
  $('#jobRunCheck').onclick = jobRunCheck;
  $('#jobCheckToApp').onclick = jobCheckToApp;
  $('#appSave').onclick = jobAppSave;
  $('#appRefresh').onclick = jobAppsLoad;

  // 事件委托：复制按钮 / lane 快捷动作 / 台账状态与删除
  document.addEventListener('click', (event) => {
    const copyBtn = event.target.closest('[data-copy]');
    if (copyBtn) {
      const el = document.getElementById(copyBtn.dataset.copy);
      if (el) { copyText(el.textContent); toast('已复制'); }
      return;
    }
    const checkBtn = event.target.closest('[data-lane-check]');
    if (checkBtn) {
      $('#jobCompany').value = '';
      jTab('check');
      $('#jobCompany').focus();
      toast(`去背调你要投的那家公司（方向：${checkBtn.dataset.laneCheck}）`);
      return;
    }
    const tailorBtn = event.target.closest('[data-lane-tailor]');
    if (tailorBtn) {
      $('#jobTailorRole').value = tailorBtn.dataset.laneTailor || '';
      jTab('tailor');
      $('#jobTailorCompany').focus();
      toast('岗位名已带过去，贴 JD 再生成');
      return;
    }
    const delBtn = event.target.closest('[data-app-del]');
    if (delBtn) { jobAppDelete(delBtn.dataset.appDel); return; }
    const liveDetailBtn = event.target.closest('[data-live-detail]');
    if (liveDetailBtn) { liveDetail(Number(liveDetailBtn.dataset.liveDetail)); return; }
    const liveApplyBtn = event.target.closest('[data-live-apply]');
    if (liveApplyBtn) { liveApply(Number(liveApplyBtn.dataset.liveApply)); return; }
    const liveOpenBtn = event.target.closest('[data-live-open]');
    if (liveOpenBtn) { liveOpen(Number(liveOpenBtn.dataset.liveOpen)); return; }
    const liveLogBtn = event.target.closest('[data-live-log]');
    if (liveLogBtn) { liveLog(Number(liveLogBtn.dataset.liveLog)); return; }
  });

  document.addEventListener('change', (event) => {
    const sel = event.target.closest('[data-app-status]');
    if (sel) jobAppStatus(sel.dataset.appStatus, sel.value);
  });
}

async function jobsInit() {
  jobsBind();
  if (!J.profile) await jobsLoadProfile();
  await jobAppsLoad();
}

/* ------------------------------------------------------------------ 启动 */

(async function start() {
  bind();
  try {
    const hint = await api('/api/videos/hint');
    BUILTIN_FALLBACK = hint.builtin || [];
  } catch (error) { /* 忽略 */ }
  try {
    await loadState();
  } catch (error) {
    toast(`加载失败：${error.message}`);
  }
  const initial = viewFromHash();
  if (initial !== 'home') goView(initial, true);
  applyTheme(S.view);
  requestAnimationFrame(moveGlider);
  window.addEventListener('hashchange', () => goView(viewFromHash(), true));
  window.addEventListener('resize', () => moveGlider());
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => moveGlider());
})();


