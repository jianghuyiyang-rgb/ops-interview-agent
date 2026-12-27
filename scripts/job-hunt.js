'use strict';

/**
 * 投递简历（岗位筛选 / 一键直达 / 简历定制 / 公司背调 / 投递台账）
 * 独立模块：只依赖 web-sources 的搜索通道，模型调用与 docx 由 server 注入。
 */

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { CHANNELS } = require('./web-sources');

const enc = (s) => encodeURIComponent(String(s == null ? '' : s).trim());

/* ------------------------------------------------------------ 渠道矩阵 */

/**
 * 中国主流投递渠道。url 生成器尽量用各平台自己的搜索路由；
 * 平台改版后参数可能失效，所以每条都带 home 兜底，点进去照样能在站内搜。
 */
const PLATFORMS = [
  {
    key: 'boss', name: 'BOSS直聘', icon: 'B', home: 'https://www.zhipin.com/',
    tip: '和 HR/主管直接聊，运维岗量最大，回复最快',
    url: (k) => `https://www.zhipin.com/web/geek/jobs?query=${enc(k)}&city=101120100`
  },
  {
    key: 'zhilian', name: '智联招聘', icon: '智', home: 'https://www.zhaopin.com/',
    tip: '传统大厂/国企多，简历库被动接单',
    url: (k) => `https://sou.zhaopin.com/?kw=${enc(k)}&jl=736`
  },
  {
    key: '51job', name: '前程无忧', icon: '51', home: 'https://www.51job.com/',
    tip: '制造业、传统行业 IT 运维岗多',
    url: (k) => `https://we.51job.com/pc/search?keyword=${enc(k)}&jobArea=120200`
  },
  {
    key: 'liepin', name: '猎聘', icon: '猎', home: 'https://www.liepin.com/',
    tip: '中高端岗，3-5 年经验对口的多',
    url: (k) => `https://www.liepin.com/zhaopin/?key=${enc(k)}&dq=050020`
  },
  {
    key: 'lagou', name: '拉勾', icon: '拉', home: 'https://www.lagou.com/',
    tip: '互联网公司，薪资标得清楚',
    url: (k) => `https://www.lagou.com/wn/jobs?kd=${enc(k)}`
  },
  {
    key: '58', name: '58同城', icon: '58', home: 'https://jn.58.com/job/',
    tip: '本地中小公司、弱电/驻场运维岗集中',
    url: (k) => `https://jn.58.com/job/?key=${enc(k)}`
  },
  {
    key: 'ganji', name: '赶集直招', icon: '赶', home: 'https://jn.ganji.com/',
    tip: '和 58 一个集团，蓝领/驻场类多',
    url: (k) => `https://jn.ganji.com/zhaopin/?key=${enc(k)}`
  },
  {
    key: 'dianzhang', name: '店长直聘', icon: '店', home: 'https://www.dianzhangzhipin.com/',
    tip: '门店/驻场 IT 支持，济南单店多',
    url: (k) => `https://www.dianzhangzhipin.com/?keyword=${enc(k)}`
  },
  {
    key: 'maimai', name: '脉脉', icon: '脉', home: 'https://maimai.cn/',
    tip: '看内推、看公司真实吐槽',
    url: (k) => `https://maimai.cn/web/search_center?type=job&query=${enc(k)}`
  },
  {
    key: 'xiaohongshu', name: '小红书', icon: '红', home: 'https://www.xiaohongshu.com/',
    tip: '搜「济南 运维 招聘」，HR 直发帖不少',
    url: (k) => `https://www.xiaohongshu.com/search_result?keyword=${enc(`${k} 招聘`)}`
  },
  {
    key: 'niuke', name: '牛客', icon: '牛', home: 'https://www.nowcoder.com/',
    tip: '校招/社招内推 + 面经，方便先摸清流程',
    url: (k) => `https://www.nowcoder.com/search?query=${enc(k)}&type=job`
  },
  {
    key: 'shixiseng', name: '实习僧', icon: '实', home: 'https://www.shixiseng.com/',
    tip: '应届友好，也有转正岗',
    url: (k) => `https://www.shixiseng.com/interns?keyword=${enc(k)}&city=${enc('济南')}`
  },
  {
    key: 'iguopin', name: '国聘', icon: '国', home: 'https://www.iguopin.com/',
    tip: '央企/国企官方平台，济南分支多',
    url: (k) => `https://www.iguopin.com/job?keyword=${enc(k)}`
  },
  {
    key: 'qlrc', name: '齐鲁人才网', icon: '齐', home: 'https://www.qlrc.com/',
    tip: '山东本地老大，济南岗位最真实',
    url: (k) => `https://www.qlrc.com/job/search?keyword=${enc(k)}`
  },
  {
    key: 'sdrc', name: '山东人才网', icon: '鲁', home: 'https://www.sdrc.com.cn/',
    tip: '省属国企/事业单位信息',
    url: (k) => `https://www.sdrc.com.cn/search?keyword=${enc(k)}`
  },
  {
    key: 'yingjiesheng', name: '应届生求职网', icon: '应', home: 'https://www.yingjiesheng.com/',
    tip: '2026 届校招补录还在这发',
    url: (k) => `https://www.yingjiesheng.com/search.php?q=${enc(k)}`
  }
];

function matrix(keywords = []) {
  const words = (Array.isArray(keywords) ? keywords : [keywords])
    .map((w) => String(w || '').trim())
    .filter(Boolean)
    .slice(0, 6);
  const list = words.length ? words : ['运维工程师'];
  return PLATFORMS.map((p) => ({
    key: p.key,
    name: p.name,
    icon: p.icon,
    home: p.home,
    tip: p.tip,
    links: list.map((word) => ({ keyword: word, url: p.url(word) }))
  }));
}

/* ------------------------------------------------------------ 档案 / 台账 */

const EMPTY_PROFILE = {
  name: '',
  city: '济南',
  target: '运维工程师 / SRE',
  salary: '',
  education: '',
  school: '',
  major: '',
  graduated: '',
  phone: '',
  email: '',
  skills: [],
  certs: [],
  experience: [],
  projects: [],
  raw: '',
  updatedAt: ''
};

function readJSON(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    return fallback;
  }
}

async function writeJSON(file, value) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, JSON.stringify(value, null, 2), 'utf8');
}

function normalizeProfile(input) {
  const p = { ...EMPTY_PROFILE };
  if (input && typeof input === 'object') {
    for (const key of Object.keys(EMPTY_PROFILE)) {
      if (input[key] === undefined || input[key] === null) continue;
      if (Array.isArray(EMPTY_PROFILE[key])) {
        p[key] = (Array.isArray(input[key]) ? input[key] : String(input[key]).split(/[\n,，、;；]+/))
          .map((x) => (typeof x === 'string' ? x.trim() : x))
          .filter((x) => (typeof x === 'string' ? x.length : true));
      } else if (key === 'experience' || key === 'projects') {
        // 理论上不会走到，防御性处理
        p[key] = input[key];
      } else {
        p[key] = String(input[key]).slice(0, 6000);
      }
    }
  }
  p.updatedAt = new Date().toISOString();
  return p;
}

/** 档案转成给模型看的紧凑文本 */
function profileBrief(p) {
  const lines = [];
  if (p.name) lines.push(`姓名：${p.name}（${p.city || '济南'}）`);
  if (p.target) lines.push(`目标岗位：${p.target}`);
  if (p.salary) lines.push(`期望薪资：${p.salary}`);
  if (p.education || p.school || p.major) {
    lines.push(`学历：${[p.education, p.school, p.major, p.graduated].filter(Boolean).join(' · ')}`);
  }
  if (p.skills && p.skills.length) lines.push(`技能：${p.skills.join('、')}`);
  if (p.certs && p.certs.length) lines.push(`证书：${p.certs.join('、')}`);
  if (p.experience && p.experience.length) {
    lines.push('经历：');
    for (const item of p.experience) {
      lines.push(`- ${[item.company, item.role, item.time].filter(Boolean).join(' · ')}${item.points && item.points.length ? '：' + item.points.join('；') : ''}`);
    }
  }
  if (p.projects && p.projects.length) {
    lines.push('项目：');
    for (const item of p.projects) {
      lines.push(`- ${[item.name, item.role].filter(Boolean).join(' · ')}${item.points && item.points.length ? '：' + item.points.join('；') : item.desc ? '：' + item.desc : ''}`);
    }
  }
  if (p.raw) lines.push(`原始简历/补充说明：\n${String(p.raw).slice(0, 4000)}`);
  if (p.phone || p.email) lines.push(`联系方式：${[p.phone, p.email].filter(Boolean).join(' / ')}`);
  return lines.join('\n') || '（档案还是空的）';
}

function appsFile(dataDir) {
  return path.join(dataDir, 'job-applications.json');
}

function loadApps(dataDir) {
  const list = readJSON(appsFile(dataDir), []);
  return Array.isArray(list) ? list : [];
}

function appStats(list) {
  const now = Date.now();
  const week = 7 * 864e5;
  const today = new Date();
  const todayKey = today.toISOString().slice(0, 10);
  const weekStart = new Date(now - week).toISOString().slice(0, 10);
  const count = (fn) => list.filter(fn).length;
  const replied = ['已回复', '约面', '一面', '二面', '三面', 'HR面', 'Offer'];
  return {
    total: list.length,
    today: count((x) => String(x.date || '').slice(0, 10) === todayKey),
    week: count((x) => String(x.date || '').slice(0, 10) >= weekStart),
    replied: count((x) => replied.includes(x.status)),
    interview: count((x) => ['约面', '一面', '二面', '三面', 'HR面', 'Offer'].includes(x.status)),
    offer: count((x) => x.status === 'Offer'),
    replyRate: list.length ? Math.round((count((x) => replied.includes(x.status)) / list.length) * 100) : 0
  };
}

const STATUSES = ['待投', '已投', '已回复', '约面', '一面', '二面', '三面', 'HR面', 'Offer', '已挂', '已放弃'];

/* ------------------------------------------------------------ 搜索（背调用） */

const BACKCHANNELS = CHANNELS.filter((c) => ['so360', 'bing', 'baidu', 'toutiao'].includes(c.id));

async function rawSearch(query) {
  const out = [];
  const seen = new Set();
  for (const channel of BACKCHANNELS) {
    if (out.length >= 12) break;
    try {
      const items = (await channel.run(query)) || [];
      for (const item of items.slice(0, 6)) {
        const key = String(item.title || '').replace(/\s+/g, '').slice(0, 20);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        out.push({ title: item.title, snippet: item.snippet, url: item.url, channel: channel.id });
      }
    } catch (error) {
      /* 单通道失败不影响整体 */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  return out;
}

/* ------------------------------------------------------------ markdown → docx blocks */

function mdToBlocks(text) {
  const blocks = [];
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  let first = true;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (/^```/.test(line)) continue;
    const h = /^(#{1,4})\s+(.+)$/.exec(line);
    if (h) {
      const level = h[1].length;
      if (first) { blocks.push({ type: 'title', text: h[2] }); first = false; }
      else blocks.push({ type: 'h', text: h[2] });
      continue;
    }
    const li = /^[-*+]\s+(.+)$/.exec(line) || /^\d+[.)]\s+(.+)$/.exec(line);
    if (li) { blocks.push({ type: 'li', text: li[1].replace(/\*\*/g, '') }); continue; }
    const quote = /^>\s*(.+)$/.exec(line);
    if (quote) { blocks.push({ type: 'quote', text: quote[1].replace(/\*\*/g, '') }); continue; }
    blocks.push({ type: 'p', text: line.replace(/^#+\s*/, '').replace(/\*\*/g, '') });
    first = false;
  }
  if (!blocks.length) blocks.push({ type: 'p', text: '（空）' });
  return blocks;
}

/* ------------------------------------------------------------ 路由 */

function createJobs({ chatOnce, parseJSONLoose, buildDocx, getConfig, sendJSON, readBody, appendLog, dataDir, resumeText }) {
  const profileFile = path.join(dataDir, 'job-profile.json');

  const loadProfile = () => normalizeProfile(readJSON(profileFile, {}));
  const saveProfile = async (p) => {
    const next = normalizeProfile(p);
    await writeJSON(profileFile, next);
    return next;
  };

  async function llmJSON(system, user, { temperature = 0.4, maxTokens = 2000 } = {}) {
    const messages = [
      { role: 'system', content: system },
      { role: 'user', content: user }
    ];
    let last = '';
    for (let i = 0; i < 2; i += 1) {
      const text = await chatOnce(messages, {
        json: true,
        temperature: i === 0 ? temperature : Math.min(temperature + 0.1, 0.8),
        maxTokens: Math.max(maxTokens, 4000)
      });
      last = text;
      const parsed = parseJSONLoose(text);
      if (parsed && typeof parsed === 'object' && Object.keys(parsed).length) return parsed;
      appendLog(`[jobs] JSON 解析失败，重试（第 ${i + 1} 次），首段：${String(text || '').slice(0, 120)}`);
      messages.push({ role: 'assistant', content: String(text || '').slice(0, 600) });
      messages.push({
        role: 'user',
        content: '上面不是合法 JSON 或内容被截断。只输出一个合法 JSON 对象：不要解释、不要 ``` 围栏，字段齐全，每条文字精简。'
      });
    }
    throw new Error(`模型连续两次没返回合法 JSON（返回开头：${String(last || '空').slice(0, 80)}）`);
  }

  async function handleProfile(req, res, method) {
    if (method === 'GET') {
      const profile = loadProfile();
      const text = typeof resumeText === 'function' ? resumeText() : '';
      return sendJSON(res, 200, {
        ok: true,
        profile,
        statuses: STATUSES,
        resumeText: text,
        resumeChars: text.length,
        empty: !profile.name && !profile.skills.length && !profile.raw
      });
    }
    const body = await readBody(req);
    if (body.action === 'reset') {
      await saveProfile({ ...EMPTY_PROFILE });
      return sendJSON(res, 200, { ok: true, profile: loadProfile() });
    }
    if (body.action === 'fromResume') {
      const text = typeof resumeText === 'function' ? resumeText() : '';
      if (!text) return sendJSON(res, 400, { error: '没读到 resume.md，先把简历内容贴到下面让 AI 解析' });
      return sendJSON(res, 200, { ok: true, resumeText: text });
    }
    const profile = await saveProfile(body.profile || body);
    return sendJSON(res, 200, { ok: true, profile });
  }

  /** 把简历原文解析成结构化档案 */
  async function handleParse(req, res) {
    const body = await readBody(req);
    const text = String(body.text || '').trim();
    if (text.length < 30) return sendJSON(res, 400, { error: '内容太短，把简历正文完整贴进来' });
    const system = `你是简历信息抽取器。从候选人简历原文中抽取结构化信息，只输出 JSON：
{"name":"","city":"","target":"","salary":"","education":"","school":"","major":"","graduated":"","phone":"","email":"","skills":["技能点，越具体越好，如 Linux/Ansible/Zabbix/K8s"],"certs":["证书"],"experience":[{"company":"","role":"","time":"","points":["一句话职责或成果"]}],"projects":[{"name":"","role":"","time":"","points":["关键做法与结果"]}]}
规则：原文没有的字段留空字符串或空数组，禁止编造；技能点保留原文用词。`;
    try {
      const parsed = await llmJSON(system, `简历原文：\n${text.slice(0, 9000)}`, { temperature: 0.1, maxTokens: 3000 });
      const merged = normalizeProfile({ ...parsed, raw: text.slice(0, 6000) });
      merged.updatedAt = new Date().toISOString();
      return sendJSON(res, 200, { ok: true, profile: merged });
    } catch (error) {
      appendLog(`[jobs-parse] ${error.message}`);
      return sendJSON(res, 502, { error: error.message, code: error.code || 'ERROR' });
    }
  }

  /** 生成岗位方向（关键词 + 为什么合适 + 还缺什么） */
  async function handleLanes(req, res) {
    const body = await readBody(req);
    const profile = body.profile && body.profile.name !== undefined ? normalizeProfile(body.profile) : loadProfile();
    if (!profile.name && !profile.skills.length && !profile.raw) {
      return sendJSON(res, 400, { error: '先把「我的档案」填一下，或点「从简历自动填充」' });
    }
    const system = `你是国内运维/SRE 招聘方向的职业顾问。给这位候选人 4 个现在最该投的岗位方向。
只输出 JSON：
{"lanes":[{"name":"岗位名（如 桌面运维工程师）","keyword":"平台上直接能搜的短词，≤12字","level":"应届|1-3年|3-5年","salary":"济南市场合理区间，如 6-9K","reason":"为什么他现在能投，一句","gap":["还差的具体技能，最多3条"]}],"advice":"一句话总策略"}
规则：必须贴合他的真实经历与技能，不要给完全够不着的岗；不要重复同一方向；中文。`;
    try {
      const parsed = await llmJSON(system, `候选人档案：\n${profileBrief(profile)}`, { temperature: 0.5, maxTokens: 1800 });
      const lanes = Array.isArray(parsed.lanes) ? parsed.lanes.slice(0, 6) : [];
      return sendJSON(res, 200, {
        ok: true,
        advice: parsed.advice || '',
        lanes: lanes.map((lane) => ({ ...lane, matrix: matrix([lane.keyword || lane.name]) }))
      });
    } catch (error) {
      appendLog(`[jobs-lanes] ${error.message}`);
      return sendJSON(res, 502, { error: error.message, code: error.code || 'ERROR' });
    }
  }

  /** 纯本地：关键词 → 全平台直达链接 */
  async function handlePlatforms(req, res) {
    const body = await readBody(req);
    const keywords = Array.isArray(body.keywords) ? body.keywords : String(body.keyword || '').split(/[\n,，、]+/);
    return sendJSON(res, 200, { ok: true, platforms: matrix(keywords), platformCount: PLATFORMS.length });
  }

  /** 一条 JD → 匹配分 + 缺口 + 打招呼语 */
  async function handleMatch(req, res) {
    const body = await readBody(req);
    const jd = String(body.jd || '').trim();
    if (jd.length < 20) return sendJSON(res, 400, { error: '把岗位 JD 贴进来（至少几行）' });
    const profile = loadProfile();
    const system = `你是帮候选人判断「这条岗值不值得投」的资深招聘顾问，标准严格，不说空话。
只输出 JSON：
{"score":0-100整数,"verdict":"建议投|可以投|缓投|别投","hits":["JD 要求里他真满足的点，最多5条"],"gaps":["明确缺的点，最多4条"],"salaryFit":"一句判断薪资是否合理","tailor":["简历要改的具体动作，最多4条"],"greeting":"BOSS直聘打招呼语，40字内，口语、带一个具体技能和数字","email":"邮件正文，120字内，正式"}
铁律：打招呼语和邮件里出现的任何数字（台数、年限、降幅）必须来自候选人档案原文；档案里没有的数字一律不写，改用技能和动作描述。禁止编造公司、项目、数据。`
      ;
    try {
      const parsed = await llmJSON(system, `候选人档案：\n${profileBrief(profile)}\n\n岗位 JD：\n${jd.slice(0, 7000)}`, { temperature: 0.3, maxTokens: 1800 });
      const score = Number(parsed.score);
      return sendJSON(res, 200, {
        ok: true,
        score: Number.isFinite(score) ? Math.max(0, Math.min(100, Math.round(score))) : 50,
        verdict: parsed.verdict || '可以投',
        hits: parsed.hits || [],
        gaps: parsed.gaps || [],
        salaryFit: parsed.salaryFit || '',
        tailor: parsed.tailor || [],
        greeting: parsed.greeting || '',
        email: parsed.email || ''
      });
    } catch (error) {
      appendLog(`[jobs-match] ${error.message}`);
      return sendJSON(res, 502, { error: error.message, code: error.code || 'ERROR' });
    }
  }

  /** 按岗位定制简历（Markdown + 可选 Word） */
  async function handleTailor(req, res) {
    const body = await readBody(req);
    const jd = String(body.jd || '').trim();
    const company = String(body.company || '').trim();
    const role = String(body.role || '').trim();
    const profile = loadProfile();
    if (!profile.name && !profile.raw) return sendJSON(res, 400, { error: '先在「我的档案」里填基本信息或粘简历原文' });
    if (!jd && !role) return sendJSON(res, 400, { error: '要么贴 JD，要么写清岗位名' });
    const system = `你是专门做运维/SRE 简历的改写师。按目标岗位把候选人的简历改成能过 HR 初筛的版本。
只输出 JSON：
{"markdown":"完整简历，Markdown，一级标题是他姓名，含 求职意向/核心技能/工作与项目经历/教育/证书 五段","summary":"一句话定位，如 3年Linux运维，偏监控与自动化","highlights":["这份简历最强的3个卖点"],"warn":["面试官一定会追问、但他现在答不上来的点，最多3条"]}
铁律：
1. 不虚构公司、项目、数字；原文没有的量化指标写成「（填真实数字）」占位并在 warn 里提醒。
2. 技能按 JD 权重重排，JD 里没要求但很杂的删掉或合并。
3. 每条经历用「做了什么 + 怎么做 + 结果」写，动词开头，控制在 2 行内。
4. 全中文。`;
    try {
      const parsed = await llmJSON(
        system,
        `候选人档案：\n${profileBrief(profile)}\n\n目标公司：${company || '（未填）'}\n目标岗位：${role || '（见 JD）'}\n岗位 JD：\n${jd.slice(0, 6000) || '（未贴 JD，按岗位名写）'}`,
        { temperature: 0.45, maxTokens: 4000 }
      );
      const markdown = String(parsed.markdown || '').trim();
      if (!markdown) throw new Error('模型没返回简历正文，重试一次');
      let docx = null;
      if (body.exportDocx) {
        const cfg = getConfig();
        const outDir = cfg.outputDir || path.join(dataDir, 'outputs');
        await fsp.mkdir(outDir, { recursive: true });
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const safeCompany = (company || role || '运维').replace(/[\\/:*?"<>|\s]+/g, '').slice(0, 16) || '运维';
        const name = `简历-${safeCompany}-${stamp.replace('T', '-')}`;
        const docxPath = path.join(outDir, `${name}.docx`);
        await fsp.writeFile(docxPath, buildDocx(mdToBlocks(markdown)));
        await fsp.writeFile(path.join(outDir, `${name}.md`), markdown, 'utf8');
        docx = {
          name,
          file: docxPath,
          bytes: (await fsp.stat(docxPath)).size,
          download: `/api/output/file?name=${encodeURIComponent(path.basename(docxPath))}`,
          mdDownload: `/api/output/file?name=${encodeURIComponent(`${name}.md`)}`
        };
      }
      return sendJSON(res, 200, {
        ok: true,
        markdown,
        summary: parsed.summary || '',
        highlights: parsed.highlights || [],
        warn: parsed.warn || [],
        docx
      });
    } catch (error) {
      appendLog(`[jobs-tailor] ${error.message}`);
      return sendJSON(res, 502, { error: error.message, code: error.code || 'ERROR' });
    }
  }

  /** 公司背调：公开网页摘要 + 模型汇总 */
  async function handleBackcheck(req, res) {
    const body = await readBody(req);
    const company = String(body.company || '').trim();
    if (company.length < 2) return sendJSON(res, 400, { error: '写清公司全名，越准越好' });
    const queries = [`${company} 公司 怎么样`, `${company} 待遇 面试 评价`, `${company} 工商 注册资本 规模`];
    const hits = [];
    for (const q of queries) {
      const items = await rawSearch(q);
      for (const item of items) {
        if (hits.length >= 14) break;
        if (hits.some((h) => h.title === item.title)) continue;
        hits.push(item);
      }
      if (hits.length >= 14) break;
    }
    const brief = hits.map((h, i) => `${i + 1}. ${h.title}｜${h.snippet}`).join('\n').slice(0, 6000);
    const system = `你是做求职尽调的顾问。基于「公开网页检索摘要」+ 你已有的公开常识，给这家公司做一份能让候选人当场判断要不要投的背调。
只输出 JSON：
{"name":"公司名","nature":"民营|国企|央企|上市|外资|外包|疑似外包","business":"主营什么，一句","size":"规模判断，如 200-500人（不确定就写不确定）","funding":"融资/上市/注册资本情况，不确定写不确定","pros":["值得去的点，最多3条"],"cons":["要警惕的点，最多4条"],"risk":["风险信号：欠薪/外包/频繁裁员/社保/加班等，最多3条"],"interview":["面试流程与考察重点的传闻，最多3条"],"ask":["面试时一定要问 HR 的3个问题"],"verdict":"一句话结论：值得投 / 可以聊 / 谨慎 / 别去","confidence":"高|中|低（信息够不够）"}
铁律：区分「检索到的」和「你推测的」；拿不准就写不确定，绝不编造具体数字或负面事件。中文。`;
    try {
      const parsed = await llmJSON(
        system,
        `公司：${company}\n\n公开检索摘要：\n${brief || '（没检索到有效信息，只能凭公开常识判断，confidence 给低）'}`,
        { temperature: 0.3, maxTokens: 2000 }
      );
      const keep = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()) : []);
      return sendJSON(res, 200, {
        ok: true,
        company,
        report: {
          name: parsed.name || company,
          nature: parsed.nature || '不确定',
          business: parsed.business || '',
          size: parsed.size || '不确定',
          funding: parsed.funding || '不确定',
          pros: keep(parsed.pros),
          cons: keep(parsed.cons),
          risk: keep(parsed.risk),
          interview: keep(parsed.interview),
          ask: keep(parsed.ask),
          verdict: parsed.verdict || '',
          confidence: parsed.confidence || '低'
        },
        sources: hits.slice(0, 10).map((h) => ({ title: h.title, url: h.url, from: h.channel })),
        disclaimer: '以上来自公开网页摘要 + 模型归纳，不是工商原始档案；重要决定请再核企查查/天眼查/看准网原件。'
      });
    } catch (error) {
      appendLog(`[jobs-backcheck] ${error.message}`);
      return sendJSON(res, 502, { error: error.message, code: error.code || 'ERROR' });
    }
  }

  /** 投递台账 */
  async function handleApps(req, res, method) {
    if (method === 'GET') {
      const list = loadApps(dataDir);
      return sendJSON(res, 200, { ok: true, items: list, stats: appStats(list), statuses: STATUSES });
    }
    const body = await readBody(req);
    const list = loadApps(dataDir);
    if (body.action === 'delete') {
      const id = String(body.id || '');
      const next = list.filter((x) => x.id !== id);
      await writeJSON(appsFile(dataDir), next);
      return sendJSON(res, 200, { ok: true, items: next, stats: appStats(next) });
    }
    if (body.action === 'status') {
      const id = String(body.id || '');
      const status = String(body.status || '');
      const target = list.find((x) => x.id === id);
      if (!target) return sendJSON(res, 404, { error: '没找到这条记录' });
      if (!STATUSES.includes(status)) return sendJSON(res, 400, { error: '状态不合法' });
      target.status = status;
      target.updatedAt = new Date().toISOString();
      await writeJSON(appsFile(dataDir), list);
      return sendJSON(res, 200, { ok: true, items: list, stats: appStats(list) });
    }
    const item = body.item || body;
    const record = {
      id: String(item.id || `app-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`),
      company: String(item.company || '').trim().slice(0, 80),
      role: String(item.role || '').trim().slice(0, 80),
      channel: String(item.channel || 'BOSS直聘').slice(0, 20),
      status: STATUSES.includes(item.status) ? item.status : '已投',
      salary: String(item.salary || '').slice(0, 40),
      city: String(item.city || '济南').slice(0, 20),
      url: String(item.url || '').slice(0, 500),
      note: String(item.note || '').slice(0, 600),
      date: String(item.date || new Date().toISOString().slice(0, 10)).slice(0, 10),
      updatedAt: new Date().toISOString()
    };
    if (!record.company) return sendJSON(res, 400, { error: '公司名不能为空' });
    const idx = list.findIndex((x) => x.id === record.id || (x.company === record.company && x.role === record.role));
    if (idx >= 0) list[idx] = { ...list[idx], ...record, id: list[idx].id };
    else list.unshift(record);
    await writeJSON(appsFile(dataDir), list);
    return sendJSON(res, 200, { ok: true, items: list, stats: appStats(list) });
  }

  async function route(pathname, method, req, res) {
    if (!pathname.startsWith('/api/jobs')) return false;
    try {
      if (pathname === '/api/jobs/profile') { await handleProfile(req, res, method); return true; }
      if (pathname === '/api/jobs/parse' && method === 'POST') { await handleParse(req, res); return true; }
      if (pathname === '/api/jobs/lanes' && method === 'POST') { await handleLanes(req, res); return true; }
      if (pathname === '/api/jobs/platforms') { await handlePlatforms(req, res); return true; }
      if (pathname === '/api/jobs/match' && method === 'POST') { await handleMatch(req, res); return true; }
      if (pathname === '/api/jobs/tailor' && method === 'POST') { await handleTailor(req, res); return true; }
      if (pathname === '/api/jobs/backcheck' && method === 'POST') { await handleBackcheck(req, res); return true; }
      if (pathname === '/api/jobs/apps') { await handleApps(req, res, method); return true; }
      sendJSON(res, 404, { error: '未知的投递接口' });
      return true;
    } catch (error) {
      appendLog(`[jobs] ${error.message}`);
      try { sendJSON(res, 500, { error: error.message }); } catch (e) { /* 已发送 */ }
      return true;
    }
  }

  return { route, matrix, PLATFORMS, profileBrief, loadProfile };
}

module.exports = { createJobs, PLATFORMS, matrix, STATUSES, mdToBlocks, profileBrief };
