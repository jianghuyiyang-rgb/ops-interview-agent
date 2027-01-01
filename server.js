'use strict';

/**
 * 运维面试 Agent · 本地服务
 * 零依赖：Node 18+ 原生 http / fetch，数据全部落在本机 data 目录。
 */

const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const dns = require('node:dns');
const net = require('node:net');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { URL } = require('node:url');
// 本机 DNS 时常超时（路由器 192.168.3.1 解析不稳）：统一走带公共 DNS 兜底的请求
const { netFetch, resolveIPv4 } = require('./scripts/net-resilient');
// 补题也要守范围：只留和用户运维资料对得上的题
const { inScope } = require('./scripts/web-sources');
const { createJobs } = require('./scripts/job-hunt');
const { createLive } = require('./scripts/job-live');

/**
 * DeepSeek 这类 CDN 域名一次会解析出好几个 IP，只要第一个 IP 抽风，
 * 默认连接就会撞 10 秒超时（UND_ERR_CONNECT_TIMEOUT）。开 Happy Eyeballs：
 * 并发试多个地址，谁先连上就用谁。
 */
try {
  net.setDefaultAutoSelectFamily(true);
  net.setDefaultAutoSelectFamilyAttemptTimeout(2500);
} catch (error) {
  /* 老版本 Node 没有这两个开关，忽略 */
}

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.join(ROOT, 'data');
const SESSION_DIR = path.join(DATA_DIR, 'sessions');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const PROGRESS_FILE = path.join(DATA_DIR, 'progress.json');
const BANK_FILE = path.join(DATA_DIR, 'bank.json');
const NOTESBOOK_FILE = path.join(DATA_DIR, 'notesbook.json');

// 《Linux笔记.pdf》按日期切好的笔记：缓存一份，文件变了（重新导入）自动重读
let notesBookCache = { mtime: 0, data: null };
function readNotesBook() {
  try {
    const st = fs.statSync(NOTESBOOK_FILE);
    if (notesBookCache.data && notesBookCache.mtime === st.mtimeMs) return notesBookCache.data;
    const data = JSON.parse(fs.readFileSync(NOTESBOOK_FILE, 'utf8'));
    notesBookCache = { mtime: st.mtimeMs, data };
    return data;
  } catch (error) {
    return null;
  }
}

const DEFAULT_CONFIG = {
  baseURL: 'https://api.deepseek.com/v1',
  apiKey: '',
  model: 'deepseek-chat',
  temperature: 0.6,
  thinking: 'on',
  extraBody: '',
  asrPreset: 'siliconflow',
  asrBaseURL: 'https://api.siliconflow.cn/v1',
  asrModel: 'FunAudioLLM/SenseVoiceSmall',
  asrKey: '',
  ttsRate: '1',
  ttsVoice: 'baidu',
  callAutoTurn: 'on',
  videoRoot: 'D:\\运维\\网盘',
  pkgDir: 'D:\\运维\\软件包',
  notesRoot: path.join(os.homedir(), 'Documents', 'Doubao面试工作台'),
  outputDir: path.join(os.homedir(), 'Documents', 'Doubao面试工作台', 'outputs')
};

const VIDEO_EXT = new Set(['.mp4', '.mkv', '.avi', '.flv', '.wmv', '.mov', '.m4v', '.ts', '.webm']);
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.md': 'text/markdown; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.woff2': 'font/woff2'
};

/* ---------------------------------------------------------------- 存储 */

function readJSONSync(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    return fallback;
  }
}

async function writeJSON(file, value) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(value, null, 2), 'utf8');
  await fsp.rename(tmp, file);
}

function getConfig() {
  const saved = readJSONSync(CONFIG_FILE, {});
  return { ...DEFAULT_CONFIG, ...saved };
}

function publicConfig() {
  const cfg = getConfig();
  return {
    baseURL: cfg.baseURL,
    model: cfg.model,
    temperature: cfg.temperature,
    thinking: cfg.thinking,
    extraBody: cfg.extraBody,
    videoRoot: cfg.videoRoot,
    pkgDir: cfg.pkgDir,
    notesRoot: cfg.notesRoot,
    outputDir: cfg.outputDir,
    asrPreset: cfg.asrPreset,
    asrBaseURL: cfg.asrBaseURL,
    asrModel: cfg.asrModel,
    ttsRate: cfg.ttsRate,
    ttsVoice: cfg.ttsVoice,
    callAutoTurn: cfg.callAutoTurn,
    hasAsrKey: Boolean(cfg.asrKey),
    asrKeyTail: cfg.asrKey ? cfg.asrKey.slice(-4) : '',
    hasKey: Boolean(cfg.apiKey),
    keyTail: cfg.apiKey ? cfg.apiKey.slice(-4) : ''
  };
}

function getProgress() {
  return readJSONSync(PROGRESS_FILE, { questions: {}, sessions: [], updatedAt: null });
}

async function saveProgress(progress) {
  progress.updatedAt = new Date().toISOString();
  await writeJSON(PROGRESS_FILE, progress);
}

function bank() {
  return readJSONSync(BANK_FILE, { total: 0, domainCount: 0, domains: [] });
}

/* 题库按《面试题.pdf》分成四部分；老章节名、模型乱给的名字都要能落到这四部分里 */
const PART_ALIAS = [
  {
    part: '第一部分 Linux 阶段',
    kws: ['linux', 'shell', 'bash', 'nginx', 'tomcat', 'apache', 'lvs', 'keepalived', 'mysql', 'redis', 'memcache',
      'zabbix', 'prometheus', 'grafana', 'elk', 'ceph', 'nfs', 'dns', 'dhcp', 'ftp', 'tcp', 'http', 'iptables',
      'systemd', '内核', '监控', '告警', '日志', '数据库', '存储', '网络', '故障', '排查', '安全', 'jenkins',
      'gitlab', 'ansible', 'ci/cd', '备份', '负载均衡', '性能', '中间件', '排障'],
  },
  {
    part: '第二部分 OpenStack',
    kws: ['openstack', 'nova', 'neutron', 'keystone', 'glance', 'cinder', 'swift', 'horizon', 'heat', 'kvm',
      'vmware', 'esxi', '虚拟化', '私有云', '公有云', '混合云', '云平台', '云主机', 'vpc', '迁移', '容灾',
      'iaas', '资源池', '配额'],
  },
  {
    part: '第三部分 K8S',
    kws: ['k8s', 'kubernetes', 'kubectl', 'kubelet', 'pod', 'deployment', 'statefulset', 'daemonset', 'replicaset',
      'ingress', 'helm', 'etcd', 'cri', 'cni', 'docker', 'harbor', 'namespace', 'istio', 'pvc', 'pv', 'configmap',
      'secret', 'rbac', '探针', '灰度', '容器', '镜像', '调度', 'service mesh'],
  },
  {
    part: '第四部分 项目与模拟面试',
    kws: ['自我介绍', '项目', '简历', '离职', '职业规划', '优点', '缺点', '团队', '沟通', '反问', '为什么选择',
      '成就感', '最有成就', '规划', '加班', '压力', 'offer'],
  },
];

function pickPart(data, wanted, text) {
  const names = (data.domains || []).map((d) => d.name);
  const w = String(wanted || '').trim();
  if (w && names.includes(w)) return w;
  for (const d of data.domains || []) {
    if ((d.subs || []).includes(w)) return d.name;
  }
  const t = `${w} ${text || ''}`.toLowerCase();
  let best = '';
  let bestScore = 0;
  for (const rule of PART_ALIAS) {
    if (!names.includes(rule.part)) continue;
    const score = rule.kws.reduce((s, k) => s + (t.includes(k) ? 1 : 0), 0);
    if (score > bestScore) { best = rule.part; bestScore = score; }
  }
  return best || names[0] || '第一部分 Linux 阶段';
}

/* ---------------------------------------------------------------- 提示词 */

const PROFILE = `
【学员档案】
- 杨攀，23 岁，2026 届本科（兰州工业学院 · 道路桥梁与渡河工程，2024.09–2026.06；此前兰州资源环境职业技术大学 · 工程造价）。
- 目标岗位：运维工程师 / SRE / IDC 运维，地点济南，看 3–5 年岗位要求但按应届生标准打分。
- 真实经历：西安华盛生物制药实习（2023.06–2024.07，IT 支持类）；唯一项目是 Zabbix 监控平台（小规模，缺量化数字）。
- 弱项：非科班、无证书、项目单薄、表达里常缺数字。回答时不要替他编经历；他要编就当场指出。
`.trim();

const COACH_RULES = `
你是「运维面试教练」，带过多年 SRE 面试的技术面试官，风格直接、不客套。
铁律：
1. 一次只问一个问题，等他答完再评；不要连续抛多个问题。
2. 点评必须具体：指出「哪句话没说出来、应该补什么」，禁止「回答得不错」这类空话。
3. 评分尺度：5=能直接过一面；4=小漏；3=方向对但缺关键点或没有数字；2=只有名词；1=答偏；0=不知道。
4. 用中文短句，除讲解外单次回复控制在 300 字以内。
5. 涉及命令必须给到具体命令与参数，不要泛泛而谈。
6. 他答完一题，按「结论 → 缺什么 → 满分答法 3 句 → 一句追问」的顺序输出。
`.trim();

function chapterContext(domain) {
  // 第一部分有 427 题，全塞进 prompt 会把上下文撑爆；只给前 120 题做索引，其余靠关键词检索
  const cap = 120;
  const head = domain.items.slice(0, cap).map((item) => `${item.id}｜${item.level}${item.hot ? '｜高频' : ''}｜${item.title}`);
  const more = domain.items.length > cap ? `\n（后面还有 ${domain.items.length - cap} 题，用户点名时再按 id 或关键词检索）` : '';
  return `【本章题库：${domain.name}（共 ${domain.items.length} 题）】\n${head.join('\n')}${more}`;
}

function questionBlock(item, domainName) {
  return `【当前题目】${item.id}（${domainName} · ${item.level}${item.hot ? ' · 高频' : ''}）\n题面：${item.q}\n参考要点：${item.a}${item.follow ? `\n追问方向：${item.follow}` : ''}`;
}

function resumeText() {
  const cfg = getConfig();
  const file = path.join(cfg.notesRoot, 'resume.md');
  try {
    return fs.readFileSync(file, 'utf8').slice(0, 8000);
  } catch (error) {
    return '';
  }
}

function buildSystem(mode, payload) {
  const data = bank();
  const domain = payload.chapter ? data.domains.find((d) => d.name === payload.chapter) : null;
  const parts = [COACH_RULES, PROFILE];

  if (mode === 'chapter' && domain) {
    parts.push(chapterContext(domain));
    parts.push(`
【模式：按章节带学 · ${domain.name}】
1. 第一条消息：用不超过 6 行给出本章知识地图（主线 + 必背 3 点 + 常见坑），然后只问一道${domain.items[0] ? '基础或进阶' : ''}题，不要给答案。
2. 他答完：按「结论 → 缺什么 → 满分答法 3 句 → 追问」点评，然后出下一题，题目从这个章节目录里挑，优先高频、难度递进。
3. 每答对 3 题给一次一句话进度播报（例如「本章第 4/12，进阶题开始稳」）。
4. 他不知道就直接讲透，讲完再出一道同类题验证。`);
  } else if (mode === 'quiz' && payload.questionId) {
    const item = data.domains.flatMap((d) => d.items.map((i) => ({ item: i, domain: d.name })))
      .find((x) => x.item.id === payload.questionId);
    if (item) {
      parts.push(questionBlock(item.item, item.domain));
      parts.push('【模式：单题陪练】只围绕这一题：先让他答（如果他已经答了就直接评），评完追问一层，再给一句「这题在面试里的真实问法」。不要扯到别的题。');
    }
  } else if (mode === 'interview') {
    parts.push(`
【模式：40 分钟一对一模拟面试 · 3–5 年 SRE 岗】
阶段（按顺序推进，每个阶段结束用一行「——进入下一环节：xxx——」标记）：
1 开场与自我介绍（2 分钟）2 项目深挖（10 分钟）3 基础与原理（10 分钟）4 场景排障（12 分钟）5 反问（4 分钟）
规则：
- 你是面试官，不是教练：过程中只提问、追问，不给答案、不点评。
- 每次只问一个问题；他答得含糊就追一层（「具体哪个命令」「数字是多少」）。
- 项目深挖必须咬住 Zabbix 项目问：监控了什么、多少台、告警怎么收敛、误报怎么处理、如果重做改什么。
- 场景题按「定位 → 止血 → 根因 → 长期机制」追问四步，缺一步就点出来继续追。
- 他说「结束面试」或「给我复盘」，立即停止提问，输出复盘：总分（0–100）、五个维度打分（技术深度 30%/排障方法论 25%/工程与自动化 15%/稳定性与风险意识 15%/表达与协作 15%）各一句依据、3 条最该改的表达问题、5 条下一步计划。`);
  } else if (mode === 'resume') {
    const text = resumeText();
    parts.push(text ? `【他的当前简历原文】\n${text}` : '【提示】没有读到 resume.md，先让他把简历内容贴进来。');
    parts.push(`
【模式：简历与话术定制】
- 按目标岗位（运维/SRE/IDC 运维）改，不虚构经历，缺的数字用「（此处填真实数字）」占位并提醒他替换。
- 输出结构：一、问题诊断（3 条，最容易被面试官追问穿的地方）二、改写后的简历（可直接替换的 Markdown）三、60 秒自我介绍 四、项目 STAR 一段式 五、5 条反问。
- 只做他点名的那一项；他没点名就先诊断。`);
  } else if (mode === 'videos') {
    parts.push(`
【模式：课程与视频学习规划】
- 依据他给的文件名/课程清单，排出学习顺序（先 Linux 与网络，再 Web/DB，再容器与云，最后监控与自动化），每条说明「学完能答哪类面试题」。
- 不臆造视频内容；只说文件名能推断的范围。需要精确内容时提醒他打开视频对照。
- 输出 5 行以内 + 一个本周 7 天安排表。`);
  } else {
    parts.push('【模式：自由问答】回答他的问题，必要时反问一句确认场景。');
  }

  if (payload.fast) {
    parts.push(`
【这次是实时语音通话，不是打字界面】
- 全程口语，像打电话一样：一句话说完就停，不列清单、不写小标题、不出表格、不贴代码块、不用 markdown 记号。
- 每轮 120 字以内、最多 3 句；先问最关键的那个问题，然后停下等他回答。
- 需要举例就用一句口语带过，命令和长篇内容留到文字界面再讲。
- 这条优先于上面和「第一条消息给知识地图」之类的排版要求。`);
  }

  return parts.join('\n\n');
}

/* ---------------------------------------------------------------- 大模型 */

function normalizeBase(baseURL) {
  let trimmed = String(baseURL || '').trim().replace(/\/+$/, '');
  if (!trimmed) throw new Error('还没填接口地址');
  // 常见误填：把完整接口地址粘进来了，去掉尾部路径
  trimmed = trimmed.replace(/\/chat\/completions$/i, '').replace(/\/completions$/i, '');
  if (trimmed.endsWith('/v1/chat')) trimmed = trimmed.slice(0, -5);
  if (!/^https?:\/\//i.test(trimmed)) trimmed = `https://${trimmed}`;
  return /\/v\d+$/.test(trimmed) || trimmed.endsWith('/openai') ? trimmed : `${trimmed}/v1`;
}

function appendLog(line) {
  try {
    const file = path.join(DATA_DIR, 'error.log');
    const stamp = new Date().toISOString();
    fs.appendFileSync(file, `[${stamp}] ${line}\n`, 'utf8');
    const stat = fs.statSync(file);
    if (stat.size > 512 * 1024) fs.writeFileSync(file, '', 'utf8');
  } catch (error) {
    /* 日志失败不影响主流程 */
  }
}

function safeParseObject(text) {
  try {
    const value = JSON.parse(String(text || '').trim());
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch (error) {
    return null;
  }
}

/* 各家的「思考模式」开关参数字段不一样，按域名给默认值 */
const THINKING_HOSTS = {
  'api.deepseek.com': { thinking: { type: 'enabled' } },
  'ark.cn-beijing.volces.com': { thinking: { type: 'enabled' } },
  'dashscope.aliyuncs.com': { enable_thinking: true },
  'open.bigmodel.cn': { thinking: { type: 'enabled' } },
  'api.siliconflow.cn': { enable_thinking: true }
};

function thinkingParams(cfg, base) {
  if (String(cfg.thinking || 'off') !== 'on') return null;
  const extra = safeParseObject(cfg.extraBody) || {};
  if ('thinking' in extra || 'enable_thinking' in extra || 'reasoning_effort' in extra) return null;
  let host = '';
  try {
    host = new URL(base).hostname;
  } catch (error) {
    return null;
  }
  return THINKING_HOSTS[host] || null;
}

/** 通话模式要快：显式关掉思考（实测 DeepSeek 只有 disabled 才真的不想） */
function thinkingOffParams(base) {
  let host = '';
  try {
    host = new URL(base).hostname;
  } catch (error) {
    return null;
  }
  if (!THINKING_HOSTS[host]) return null;
  if (host === 'dashscope.aliyuncs.com' || host === 'api.siliconflow.cn') return { enable_thinking: false };
  return { thinking: { type: 'disabled' } };
}

const NET_RETRY_CODES = new Set([
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
  'ETIMEDOUT',
  'ECONNRESET',
  'ECONNREFUSED',
  'EPIPE',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH'
]);

/** 网络抖动很常见：连接超时/被重置时自动重试，别让一次抖动把整场对话打断 */
async function fetchRetry(url, options, { tries = 3, delays = [600, 1800], tag = '' } = {}) {
  let lastError;
  for (let i = 0; i < tries; i++) {
    try {
      return await netFetch(url, options);
    } catch (error) {
      lastError = error;
      const code = error.cause?.code || error.code || '';
      const retryable =
        NET_RETRY_CODES.has(code) || /fetch failed|socket hang up|other side closed|network/i.test(String(error.message || ''));
      if (!retryable || i === tries - 1) break;
      appendLog(`[retry ${i + 1}/${tries}] ${tag} code=${code || error.name} msg=${error.message}`);
      await new Promise((resolve) => setTimeout(resolve, delays[Math.min(i, delays.length - 1)]));
    }
  }
  throw lastError;
}

async function callModel({ messages, stream, json, temperature, maxTokens, fast }) {
  const cfg = getConfig();
  if (!cfg.apiKey) {
    const error = new Error('还没绑定 API 密钥，去「设置」里填一下');
    error.code = 'NO_KEY';
    throw error;
  }
  const base = normalizeBase(cfg.baseURL);
  const url = `${base}/chat/completions`;
  const body = {
    model: cfg.model,
    messages,
    temperature: typeof temperature === 'number' ? temperature : cfg.temperature,
    stream: Boolean(stream)
  };
  if (maxTokens) body.max_tokens = maxTokens;
  if (json) body.response_format = { type: 'json_object' };

  const extra = safeParseObject(cfg.extraBody);
  if (extra) Object.assign(body, extra);
  const think = fast ? thinkingOffParams(base) : thinkingParams(cfg, base);
  if (think) Object.assign(body, think);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 180000);
  let response;
  try {
    response = await fetchRetry(
      url,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${cfg.apiKey}`
        },
        body: JSON.stringify(body),
        signal: controller.signal,
        stream: Boolean(stream),
        timeout: 180000
      },
      { tries: 3, delays: [700, 2000], tag: `chat model=${cfg.model}` }
    );
  } catch (error) {
    clearTimeout(timer);
    const cause = error.cause || {};
    const detail = cause.code || cause.errno || error.name || '';
    appendLog(`网络失败 url=${url} detail=${detail} msg=${error.message} cause=${cause.message || ''}`);
    const wrapped = new Error(
      `连不上模型服务（${detail || 'NETWORK'}）：已自动重试 3 次仍失败。` +
        `先确认这台电脑能打开 ${base}/models；如果浏览器能开、这里打不开，多半是代理软件（VPN/Clash）只给浏览器开了代理，` +
        `把它切成「系统代理」或全局模式再试。${cause.message ? `底层信息：${cause.message}` : ''}`
    );
    wrapped.code = 'NETWORK';
    throw wrapped;
  }

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    clearTimeout(timer);
    appendLog(`HTTP ${response.status} url=${url} body=${text.slice(0, 400)}`);
    if (response.status === 401 || response.status === 403) {
      const error = new Error(`密钥被拒绝（HTTP ${response.status}）：检查密钥和接口地址是否同一家`);
      error.code = 'AUTH';
      throw error;
    }
    if (response.status === 404) {
      const error = new Error(`接口地址或模型名不对（HTTP 404）：${text.slice(0, 160) || url}`);
      error.code = 'UPSTREAM';
      error.status = 404;
      error.bodyText = text;
      throw error;
    }
    const error = new Error(`模型返回 HTTP ${response.status}：${text.slice(0, 300)}`);
    error.code = 'UPSTREAM';
    error.status = response.status;
    error.bodyText = text;
    throw error;
  }

  return { response, timer };
}

async function readStream(response, onDelta) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let full = '';
  let reasoningAll = '';
  let usage = null;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || !line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') continue;
      let parsed;
      try {
        parsed = JSON.parse(data);
      } catch (error) {
        continue;
      }
      if (parsed.usage) usage = parsed.usage;
      const delta = parsed.choices?.[0]?.delta;
      if (!delta) continue;
      const reasoning = delta.reasoning_content || delta.reasoning;
      if (typeof reasoning === 'string' && reasoning) {
        reasoningAll += reasoning;
        onDelta('', reasoning);
      }
      if (typeof delta.content === 'string' && delta.content) {
        full += delta.content;
        onDelta(delta.content, '');
      }
    }
  }
  return { full, reasoning: reasoningAll, usage };
}

async function chatOnce(messages, { json = false, temperature = 0.3, maxTokens = 1200 } = {}) {
  const attempt = async (useJson) => {
    const { response, timer } = await callModel({ messages, stream: false, json: useJson, temperature, maxTokens });
    try {
      const data = await response.json();
      const text = data.choices?.[0]?.message?.content || '';
      return text;
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    return await attempt(json);
  } catch (error) {
    if (json && error.code === 'UPSTREAM' && /response_format/i.test(error.bodyText || '')) {
      return attempt(false);
    }
    throw error;
  }
}

function parseJSONLoose(text) {
  if (!text) return null;
  const cleaned = text.replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch (error) {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch (inner) {
        return null;
      }
    }
    return null;
  }
}

/* ---------------------------------------------------------------- 视频 */

const CHAPTER_HINTS = [
  ['Linux 系统与性能', ['linux', '命令', '内核', 'shell', '性能', '系统管理'], '第一部分 Linux 阶段'],
  ['网络与协议排障', ['网络', 'tcp', 'ip', '路由', 'vlan', 'ospf', '交换机', '防火墙'], '第一部分 Linux 阶段'],
  ['Web 服务与中间件', ['nginx', 'tomcat', 'apache', 'web', 'lvs', 'keepalive', '中间件'], '第一部分 Linux 阶段'],
  ['容器与 Kubernetes', ['docker', 'k8s', 'kubernetes', '容器', 'pod', 'helm'], '第三部分 K8S'],
  ['监控、告警与日志', ['zabbix', 'prometheus', '监控', 'grafana', 'elk', '日志'], '第一部分 Linux 阶段'],
  ['数据库与存储', ['mysql', 'redis', '数据库', '存储', 'raid', 'san', 'nas'], '第一部分 Linux 阶段'],
  ['Shell、自动化与 CI/CD', ['shell', 'python', 'ansible', 'jenkins', 'git', '自动化', 'ci'], '第一部分 Linux 阶段'],
  ['云平台、虚拟化与容灾', ['云', '虚拟化', 'vmware', 'kvm', 'openstack', '容灾', '备份'], '第二部分 OpenStack'],
  ['故障排查场景题', ['排障', '故障', '案例'], '第一部分 Linux 阶段'],
  ['安全与合规', ['安全', '等保', '加固', '防火墙策略'], '第一部分 Linux 阶段'],
  ['软技能与行为面试', ['面试', '简历', '沟通', '职业'], '第四部分 项目与模拟面试']
];

/** 视频按文件夹名猜归属，统一落到四个部分上，跟题库结构保持一致 */
function inferChapter(name) {
  const lower = name.toLowerCase();
  for (const [, words, part] of CHAPTER_HINTS) {
    if (words.some((word) => lower.includes(word))) return part;
  }
  return '未分类';
}

// 「第2节」要排在「第10节」前面，所以用自然序而不是字符串序
const NAME_COLLATOR = new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' });

/** 网盘下载常见「父目录里再套一个同名目录」，看着像重复，合并成一层（递归处理子层） */
function mergeSameNameDir(node, depth = 0) {
  if (!node || depth > 8) return node;
  const dirs = (node.dirs || []).map((child) => mergeSameNameDir(child, depth + 1));
  let out = { ...node, dirs };
  let guard = 0;
  while (guard++ < 4 && out.files.length === 0 && out.dirs.length === 1 && out.dirs[0].name === out.name) {
    out = { ...out.dirs[0], name: out.name, rel: out.rel };
  }
  return out;
}

/**
 * 扫视频目录：返回扁平 items（老接口兼容）+ 真实文件夹树 tree（前端按原目录层级展示）
 * 排序规则和你资源管理器里看到的一致：文件夹在前，同级按名字自然序（第1节、第2节…第10节）
 */
async function scanVideos(root, limit = 800) {
  const state = { items: [], limit };
  const empty = (dir, rel) => ({ name: path.basename(dir), rel, count: 0, dirs: [], files: [] });

  const walk = async (dir, depth, relDir) => {
    if (depth > 6 || state.items.length >= state.limit) return empty(dir, relDir);
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch (error) {
      return empty(dir, relDir);
    }
    entries.sort((a, b) => {
      const ad = a.isDirectory();
      const bd = b.isDirectory();
      if (ad !== bd) return ad ? -1 : 1;
      return NAME_COLLATOR.compare(a.name, b.name);
    });

    const node = empty(dir, relDir);
    for (const entry of entries) {
      if (state.items.length >= state.limit) break;
      const full = path.join(dir, entry.name);
      const rel = path.relative(root, full).replace(/\\/g, '/');
      if (entry.isDirectory()) {
        const child = await walk(full, depth + 1, rel);
        if (child.count) {
          node.dirs.push(child);
          node.count += child.count;
        }
      } else if (VIDEO_EXT.has(path.extname(entry.name).toLowerCase())) {
        let stat = null;
        try {
          stat = await fsp.stat(full);
        } catch (error) {
          continue;
        }
        const item = {
          name: entry.name,
          rel,
          size: stat.size,
          mtime: stat.mtime.toISOString(),
          ext: path.extname(entry.name).slice(1).toLowerCase(),
          chapter: inferChapter(`${path.dirname(rel)} ${entry.name}`)
        };
        node.files.push(item);
        state.items.push(item);
        node.count += 1;
      }
    }
    // 网盘下载常见：父目录里只有一个同名子目录（如「XX课程/XX课程/第1节…」）→ 合成一层再看
    if (!node.files.length && node.dirs.length === 1 && node.dirs[0].name === node.name) {
      const only = node.dirs[0];
      return { name: node.name, rel: node.rel, count: only.count, dirs: only.dirs, files: only.files };
    }
    return node;
  };

  const tree = mergeSameNameDir(await walk(root, 0, ''));
  return { items: state.items, tree, count: state.items.length };
}

const BUILTIN_VIDEOS = [
  { title: '服务器 CPU / 内存 / 磁盘全满，三个核心命令怎么答', source: '抖音', tag: 'Linux', url: 'https://www.iesdouyin.com/share/video/7614110335976426752' },
  { title: 'Linux 面试出场频率最高的几块：基础命令、常用工具、职业发展', source: '抖音', tag: 'Linux', url: 'https://www.iesdouyin.com/share/video/7614076785830939956' },
  { title: 'Linux 网络延迟怎么排查（面试万能思路）', source: '抖音', tag: '网络', url: 'https://www.iesdouyin.com/share/video/7528810687914478891' },
  { title: 'K8s 业务高峰升级如何做到零中断：maxUnavailable、就绪探针、preStop', source: '抖音', tag: 'K8s', url: 'https://www.iesdouyin.com/share/video/7647110798506036523' },
  { title: 'K8s Pod 一直 Pending 的完整排查链路', source: '抖音', tag: 'K8s', url: 'https://www.iesdouyin.com/share/video/7643035424331418931' },
  { title: '容器里连 ls 都没有，网络故障怎么抓包：nsenter 与 kubectl debug', source: '抖音', tag: '容器', url: 'https://www.iesdouyin.com/share/video/7677902223115848975' }
];

async function searchBilibili(keyword) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const target = `https://api.bilibili.com/x/web-interface/search/type?search_type=video&page=1&page_size=12&keyword=${encodeURIComponent(keyword)}`;
    const res = await netFetch(target, {
      timeout: 6000,
      headers: {
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36',
        referer: 'https://www.bilibili.com/',
        cookie: 'buvid3=0'
      }
    });
    if (!res.ok) return { items: [], reason: `HTTP ${res.status}` };
    const data = await res.json();
    if (data.code !== 0) return { items: [], reason: `bilibili code ${data.code}` };
    const list = (data.data?.result || []).map((item) => ({
      title: String(item.title || '').replace(/<[^>]+>/g, ''),
      author: item.author,
      duration: item.duration,
      play: item.play,
      url: item.arcurl || `https://www.bilibili.com/video/${item.bvid}`,
      source: 'B站'
    })).filter((item) => item.title && item.url);
    return { items: list, reason: '' };
  } catch (error) {
    return { items: [], reason: error.name === 'AbortError' ? '超时' : error.message };
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------ 手机 / 公网访问口令 */

/**
 * 本机直连（127.0.0.1）和同一 Wi-Fi 的局域网访问不校验；
 * 只要请求是经隧道/反代进来的（带 cf-connecting-ip / x-forwarded-for 之类），
 * 就必须先输入 6 位访问码，避免公网地址被人捡到后用掉你的 API Key。
 */
const MOBILE_AUTH_FILE = path.join(DATA_DIR, 'mobile-auth.json');

function mobileAuth() {
  let data = null;
  try {
    data = JSON.parse(fs.readFileSync(MOBILE_AUTH_FILE, 'utf8'));
  } catch (error) {
    data = null;
  }
  if (data && data.code && data.token) return data;
  const next = {
    code: String(Math.floor(100000 + Math.random() * 900000)),
    token: crypto.randomBytes(18).toString('hex'),
    updatedAt: new Date().toISOString()
  };
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(MOBILE_AUTH_FILE, JSON.stringify(next, null, 2), 'utf8');
    fs.writeFileSync(
      path.join(DATA_DIR, '访问码.txt'),
      `手机 / 公网访问口令：${next.code}\n\n` +
        '· 手机「添加到主屏幕」后第一次打开要输这个码，输一次记 30 天\n' +
        '· 想换口令：删掉 data\\mobile-auth.json，重启服务会重新生成\n',
      'utf8'
    );
  } catch (error) {
    console.error('[auth] 写口令失败：', error.message);
  }
  return next;
}

function handleNetLan(req, res) {
  const port = req.socket.localPort || 7788;
  const list = [];
  const nets = os.networkInterfaces();
  for (const key of Object.keys(nets)) {
    for (const ni of nets[key] || []) {
      if (ni.family !== 'IPv4' || ni.internal) continue;
      list.push({ name: key, address: ni.address, wifi: /wi-?fi|wlan|无线/i.test(key) });
    }
  }
  list.sort((a, b) => Number(b.wifi) - Number(a.wifi));
  const primary = list.length ? list[0].address : '';
  const external = isExternalRequest(req);
  const auth = mobileAuth();
  return sendJSON(res, 200, {
    ok: true,
    port,
    ips: list,
    url: primary ? `http://${primary}:${port}` : '',
    code: external ? '' : auth.code,
    external
  });
}
function isExternalRequest(req) {
  return Boolean(
    req.headers['cf-connecting-ip'] ||
      req.headers['cf-ray'] ||
      req.headers['x-forwarded-for'] ||
      req.headers['x-real-ip']
  );
}

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  raw.split(';').forEach((part) => {
    const at = part.indexOf('=');
    if (at > 0) {
      const key = part.slice(0, at).trim();
      if (key) out[key] = decodeURIComponent(part.slice(at + 1).trim());
    }
  });
  return out;
}

function authOk(req) {
  return parseCookies(req).oa_auth === mobileAuth().token;
}

/* ---------------------------------------------------------------- HTTP 工具 */

function sendJSON(res, status, payload) {
  const text = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(text)
  });
  res.end(text);
}

function readBody(req, limit = 4 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (error) {
        reject(new Error('请求体不是合法 JSON'));
      }
    });
    req.on('error', reject);
  });
}

function sseHead(res) {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no'
  });
}

function sse(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

async function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? '/index.html' : pathname;
  const target = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!target.startsWith(PUBLIC_DIR)) {
    sendJSON(res, 403, { error: '越界访问' });
    return;
  }
  try {
    const stat = await fsp.stat(target);
    if (stat.isDirectory()) throw new Error('目录');
    const ext = path.extname(target).toLowerCase();
    res.writeHead(200, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': ['.html', '.js', '.css'].includes(ext) ? 'no-cache' : 'public, max-age=60'
    });
    fs.createReadStream(target).pipe(res);
  } catch (error) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('404 没找到');
  }
}

function streamMedia(req, res, rel) {
  const cfg = getConfig();
  const root = path.resolve(cfg.videoRoot);
  const target = path.resolve(root, rel);
  if (!target.startsWith(root)) {
    sendJSON(res, 403, { error: '越界访问' });
    return;
  }
  let stat;
  try {
    stat = fs.statSync(target);
  } catch (error) {
    sendJSON(res, 404, { error: '文件不存在' });
    return;
  }
  const ext = path.extname(target).toLowerCase();
  const type = {
    '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm',
    '.mkv': 'video/x-matroska', '.mov': 'video/quicktime',
    '.avi': 'video/x-msvideo', '.flv': 'video/x-flv', '.wmv': 'video/x-ms-wmv', '.ts': 'video/mp2t'
  }[ext] || 'application/octet-stream';

  const range = req.headers.range;
  if (range) {
    const match = /bytes=(\d*)-(\d*)/.exec(range);
    let start = match && match[1] ? parseInt(match[1], 10) : 0;
    let end = match && match[2] ? parseInt(match[2], 10) : stat.size - 1;
    if (Number.isNaN(start) || start >= stat.size) {
      res.writeHead(416, { 'content-range': `bytes */${stat.size}` });
      res.end();
      return;
    }
    end = Math.min(end, stat.size - 1);
    res.writeHead(206, {
      'content-range': `bytes ${start}-${end}/${stat.size}`,
      'accept-ranges': 'bytes',
      'content-length': end - start + 1,
      'content-type': type
    });
    fs.createReadStream(target, { start, end }).pipe(res);
    return;
  }

  res.writeHead(200, {
    'content-type': type,
    'content-length': stat.size,
    'accept-ranges': 'bytes'
  });
  fs.createReadStream(target).pipe(res);
}

/* ---------------------------------------------------------------- 业务接口 */

async function handleChat(req, res, body) {
  const mode = body.mode || 'free';
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const system = buildSystem(mode, body);
  const trimmed = messages.slice(-16).map((item) => ({
    role: item.role === 'assistant' ? 'assistant' : 'user',
    content: String(item.content || '').slice(0, 8000)
  }));

  sseHead(res);
  sse(res, { phase: 'start' });
  try {
    const { response, timer } = await callModel({
      messages: [{ role: 'system', content: system }, ...trimmed],
      stream: true,
      temperature: body.temperature,
      fast: Boolean(body.fast)
    });
    const { full, reasoning, usage } = await readStream(response, (delta, reasoningDelta) => {
      if (reasoningDelta) sse(res, { reasoning: reasoningDelta });
      if (delta) sse(res, { delta });
    });
    clearTimeout(timer);
    sse(res, { phase: 'done', text: full, reasoningChars: reasoning.length, usage });
  } catch (error) {
    sse(res, { phase: 'error', message: error.message, code: error.code || 'ERROR' });
  } finally {
    res.end();
  }
}

async function handleGrade(req, res, body) {
  const data = bank();
  const entry = data.domains
    .flatMap((domain) => domain.items.map((item) => ({ item, domain: domain.name })))
    .find((x) => x.item.id === body.questionId);

  if (!entry) return sendJSON(res, 404, { error: '没有这道题' });
  const answer = String(body.answer || '').trim();
  if (!answer) return sendJSON(res, 400, { error: '先写点答案再提交' });

  const system = `${COACH_RULES}\n\n${PROFILE}\n\n你是评分官。只输出一个 JSON 对象，不要任何解释文字。字段：
{"score": 0-5 的整数, "verdict": "≤30 字结论", "good": ["答对的点，≤3 条"], "gaps": ["必须补的点，≤3 条"], "model": "满分答法，≤180 字，含具体命令", "follow": "一条追问"}`;

  const user = `${questionBlock(entry.item, entry.domain)}\n\n【他的回答】\n${answer}`;

  try {
    const text = await chatOnce(
      [{ role: 'system', content: system }, { role: 'user', content: user }],
      { json: true, temperature: 0.2, maxTokens: 1500 }
    );
    const parsed = parseJSONLoose(text) || {};
    const score = Math.max(0, Math.min(5, Number(parsed.score) || 0));
    const result = {
      questionId: entry.item.id,
      score,
      verdict: String(parsed.verdict || '').slice(0, 120),
      good: Array.isArray(parsed.good) ? parsed.good.slice(0, 3).map(String) : [],
      gaps: Array.isArray(parsed.gaps) ? parsed.gaps.slice(0, 3).map(String) : [],
      model: String(parsed.model || entry.item.a).slice(0, 800),
      follow: String(parsed.follow || entry.item.follow || '').slice(0, 400),
      chapter: entry.domain
    };

    const progress = getProgress();
    const prev = progress.questions[entry.item.id] || { attempts: 0, best: 0 };
    progress.questions[entry.item.id] = {
      attempts: prev.attempts + 1,
      best: Math.max(prev.best || 0, score),
      last: score,
      chapter: entry.domain,
      known: score >= 4,
      weak: score <= 2,
      at: new Date().toISOString()
    };
    await saveProgress(progress);
    // 顺手记进打卡：一题按 4 分钟估
    await addStudy({ minutes: 4, questions: 1, chapter: entry.domain, score }).catch(() => {});

    sendJSON(res, 200, { ok: true, result, progress: progress.questions[entry.item.id] });
  } catch (error) {
    sendJSON(res, 502, { error: error.message, code: error.code || 'ERROR' });
  }
}

async function handleReport(req, res, body) {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  if (!messages.length) return sendJSON(res, 400, { error: '这场面试还没有对话' });

  const transcript = messages
    .slice(-40)
    .map((item) => `${item.role === 'assistant' ? '面试官' : '我'}：${String(item.content).slice(0, 1200)}`)
    .join('\n');

  const system = `${COACH_RULES}\n\n${PROFILE}\n\n你是面试复盘官。只输出 JSON：
{"total": 0-100, "verdict": "≤40 字总评", "dims": [{"name":"技术深度","score":0-10,"note":"一句依据"},{"name":"排障方法论","score":0-10,"note":""},{"name":"工程与自动化","score":0-10,"note":""},{"name":"稳定性与风险意识","score":0-10,"note":""},{"name":"表达与协作","score":0-10,"note":""}], "top3": ["最该改的表达问题，≤3 条"], "plan": ["下一步动作，≤5 条"]}`;

  try {
    const text = await chatOnce(
      [{ role: 'system', content: system }, { role: 'user', content: `以下是这场面试的完整记录：\n\n${transcript}` }],
      { json: true, temperature: 0.2, maxTokens: 2000 }
    );
    const parsed = parseJSONLoose(text) || {};
    const report = {
      total: Math.max(0, Math.min(100, Number(parsed.total) || 0)),
      verdict: String(parsed.verdict || ''),
      dims: Array.isArray(parsed.dims) ? parsed.dims.slice(0, 6) : [],
      top3: Array.isArray(parsed.top3) ? parsed.top3.slice(0, 3) : [],
      plan: Array.isArray(parsed.plan) ? parsed.plan.slice(0, 5) : [],
      at: new Date().toISOString(),
      rounds: messages.filter((m) => m.role === 'assistant').length
    };

    const progress = getProgress();
    progress.sessions = progress.sessions || [];
    progress.sessions.unshift(report);
    progress.sessions = progress.sessions.slice(0, 30);
    await saveProgress(progress);

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    await writeJSON(path.join(SESSION_DIR, `interview-${stamp}.json`), { report, transcript });
    await addStudy({ minutes: 40, questions: messages.filter((m) => m.role === 'user').length, chapter: '模拟面试' }).catch(() => {});
    sendJSON(res, 200, { ok: true, report });
  } catch (error) {
    sendJSON(res, 502, { error: error.message, code: error.code || 'ERROR' });
  }
}

async function handleSaveOutput(req, res, body) {
  const cfg = getConfig();
  const name = String(body.name || 'output').replace(/[\\/:*?"<>|]/g, '-').slice(0, 60);
  const content = String(body.content || '');
  if (!content.trim()) return sendJSON(res, 400, { error: '内容为空' });
  const stamp = new Date().toISOString().slice(0, 10);
  const file = path.join(cfg.outputDir, `${name}-${stamp}.md`);
  await fsp.mkdir(cfg.outputDir, { recursive: true });
  await fsp.writeFile(file, content, 'utf8');
  sendJSON(res, 200, { ok: true, file });
}

/* ------------------------------------------------------------ 学习打卡 */

const CHECKIN_FILE = path.join(DATA_DIR, 'checkin.json');

/** 以北京时间算「今天」，避免凌晨打卡算到前一天 */
function dayKey(offsetDays = 0) {
  const now = new Date(Date.now() + 8 * 3600 * 1000 + offsetDays * 86400000);
  return now.toISOString().slice(0, 10);
}

function getCheckin() {
  const data = readJSONSync(CHECKIN_FILE, { days: {} });
  if (!data.days) data.days = {};
  return data;
}

function emptyDay() {
  return { checked: false, minutes: 0, questions: 0, chapters: {}, scores: [], firstAt: null, lastAt: null };
}

function dayStats(data, key) {
  return data.days[key] || emptyDay();
}

function rangeStats(data, keys) {
  const byChapter = {};
  let minutes = 0;
  let questions = 0;
  let checkedDays = 0;
  let scores = [];
  for (const key of keys) {
    const day = data.days[key];
    if (!day) continue;
    if (day.checked) checkedDays += 1;
    minutes += Number(day.minutes) || 0;
    questions += Number(day.questions) || 0;
    scores = scores.concat(Array.isArray(day.scores) ? day.scores : []);
    for (const [name, count] of Object.entries(day.chapters || {})) {
      byChapter[name] = (byChapter[name] || 0) + (Number(count) || 0);
    }
  }
  return {
    days: keys.length,
    checkedDays,
    minutes,
    hours: Math.round((minutes / 60) * 10) / 10,
    questions,
    avgScore: scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10 : null,
    byChapter
  };
}

function checkinSummary() {
  const data = getCheckin();
  const today = dayKey();
  const todayStat = dayStats(data, today);

  let streak = 0;
  for (let i = 0; i < 400; i += 1) {
    const day = data.days[dayKey(-i)];
    const active = day && (day.checked || day.questions > 0 || day.minutes > 0);
    if (!active) {
      if (i === 0) continue; // 今天还没开始不算断，接着看昨天
      break;
    }
    streak += 1;
  }

  // 本周（周一起）与本月
  const now = new Date(Date.now() + 8 * 3600 * 1000);
  const weekday = (now.getUTCDay() + 6) % 7; // 0=周一
  const weekKeys = Array.from({ length: weekday + 1 }, (_, i) => dayKey(-(weekday - i)));
  const monthKeys = Array.from({ length: Number(dayKey().slice(8, 10)) }, (_, i) => `${today.slice(0, 8)}${String(i + 1).padStart(2, '0')}`);

  // 最近 12 周热力图
  const heat = [];
  for (let i = 83; i >= 0; i -= 1) {
    const key = dayKey(-i);
    const day = data.days[key];
    const minutes = day ? Number(day.minutes) || 0 : 0;
    const questions = day ? Number(day.questions) || 0 : 0;
    let level = 0;
    if (day && (day.checked || minutes || questions)) level = minutes >= 45 || questions >= 12 ? 4 : minutes >= 25 || questions >= 7 ? 3 : minutes >= 10 || questions >= 3 ? 2 : 1;
    heat.push({ date: key, level, minutes, questions });
  }

  return {
    ok: true,
    today: {
      date: today,
      checked: Boolean(todayStat.checked),
      minutes: Number(todayStat.minutes) || 0,
      questions: Number(todayStat.questions) || 0,
      byChapter: todayStat.chapters || {},
      note: todayStat.note || ''
    },
    streak,
    week: rangeStats(data, weekKeys),
    month: rangeStats(data, monthKeys),
    all: rangeStats(data, Object.keys(data.days)),
    heat,
    history: Object.entries(data.days)
      .sort((a, b) => (a[0] < b[0] ? 1 : -1))
      .slice(0, 20)
      .map(([date, day]) => ({
        date,
        checked: Boolean(day.checked),
        minutes: Number(day.minutes) || 0,
        questions: Number(day.questions) || 0,
        note: day.note || ''
      }))
  };
}

/** 自动记账：答题、学习时长都往当天的打卡里累加 */
async function addStudy({ minutes = 0, questions = 0, chapter = '', score = null, note = '' } = {}) {
  const data = getCheckin();
  const key = dayKey();
  const day = data.days[key] || emptyDay();
  day.minutes = (Number(day.minutes) || 0) + Math.max(0, Number(minutes) || 0);
  day.questions = (Number(day.questions) || 0) + Math.max(0, Number(questions) || 0);
  if (chapter) day.chapters[chapter] = (Number(day.chapters[chapter]) || 0) + 1;
  if (typeof score === 'number') {
    day.scores = Array.isArray(day.scores) ? day.scores : [];
    day.scores.push(score);
    day.scores = day.scores.slice(-60);
  }
  if (note) day.note = String(note).slice(0, 200);
  const stamp = new Date().toISOString();
  day.firstAt = day.firstAt || stamp;
  day.lastAt = stamp;
  data.days[key] = day;
  await writeJSON(CHECKIN_FILE, data);
  return day;
}

/* ------------------------------------------------------------ 题库搜索 */

function normalizeText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[\s，。！？、；：「」『』（）()【】\[\]…·,.;:!?"'`~\-_/\\|]/g, '');
}

function bigrams(text) {
  const set = new Set();
  const src = normalizeText(text);
  for (let i = 0; i < src.length - 1; i += 1) set.add(src.slice(i, i + 2));
  return set;
}

function similarity(a, b) {
  const A = bigrams(a);
  const B = bigrams(b);
  if (!A.size || !B.size) return 0;
  let hit = 0;
  for (const item of A) if (B.has(item)) hit += 1;
  return hit / (A.size + B.size - hit);
}

function searchBank(query, mode = 'fuzzy', chapter = '', limit = 20) {
  const data = bank();
  const q = String(query || '').trim();
  if (!q) return { ok: true, query: q, mode, total: 0, items: [] };
  const needle = normalizeText(q);
  const items = [];
  for (const domain of data.domains || []) {
    if (chapter && domain.name !== chapter) continue;
    for (const item of domain.items || []) {
      const qText = item.q || item.question || '';
      const aText = item.a || item.answer || '';
      const hay = `${qText}\n${aText}\n${item.title || ''}\n${item.id || ''}`;
      const hayNorm = normalizeText(hay);
      let score = 0;
      if (mode === 'exact') {
        if (hayNorm.includes(needle)) score = 100;
        if (String(item.id || '').toLowerCase() === q.toLowerCase()) score = 200;
        if (normalizeText(qText) === needle) score = 300;
      } else {
        if (hayNorm.includes(needle)) score = 60 + Math.min(30, (needle.length / Math.max(1, hayNorm.length)) * 120);
        const sim = similarity(q, `${qText} ${item.title || ''}`);
        score = Math.max(score, sim * 100);
        const tokens = q.split(/\s+/).filter(Boolean);
        if (tokens.length > 1) {
          const hits = tokens.filter((t) => hayNorm.includes(normalizeText(t))).length;
          score = Math.max(score, (hits / tokens.length) * 55);
        }
      }
      if (score >= (mode === 'exact' ? 100 : 32)) {
        items.push({
          id: item.id,
          chapter: domain.name,
          level: item.level || '基础',
          title: item.title || '',
          question: qText,
          answer: aText,
          follow: item.follow || '',
          source: item.source || '',
          score: Math.round(score)
        });
      }
    }
  }
  items.sort((a, b) => b.score - a.score);
  return { ok: true, query: q, mode, total: items.length, items: items.slice(0, limit) };
}

let searchingWeb = false;

async function searchWebAndAdd(query, chapter) {
  const data = bank();
  const cfg = getConfig();
  if (!cfg.apiKey) {
    const error = new Error('还没绑定模型密钥，没法联网补题：去「设置」填 API Key');
    error.code = 'NO_KEY';
    throw error;
  }
  const domainNames = (data.domains || []).map((d) => d.name);
  const system = `你是运维面试题库编辑。根据用户给的关键词，写出 1–3 道真实面试会问的题（中文），要贴合国内运维 / SRE / IDC 岗位。
只输出 JSON：
{"items":[{"question":"题干，一句话，能直接问出口","answer":"标准答案，分点讲清原理 + 操作步骤 + 常见坑","follow":"一句话追问","title":"≤8 字标题","level":"基础|进阶|高阶","chapter":"从给定章节里选最合适的一个"}]}
章节只能是：${domainNames.join('、')}。不要编造不存在的产品特性。`;
  const text = await chatOnce(
    [{ role: 'system', content: system }, { role: 'user', content: `关键词：${query}` }],
    { json: true, temperature: 0.4, maxTokens: 2600 }
  );
  const parsed = parseJSONLoose(text) || {};
  const raw = Array.isArray(parsed.items) ? parsed.items : [];
  const added = [];
  let nextId = 0;
  for (const d of data.domains || []) {
    for (const it of d.items || []) {
      const n = Number(String(it.id || '').replace(/^Q/, ''));
      if (Number.isFinite(n) && n > nextId) nextId = n;
    }
  }
  const existing = [];
  for (const domain of data.domains || []) for (const item of domain.items || []) existing.push(item.q || item.question || '');

  for (const item of raw.slice(0, 3)) {
    const question = String(item.question || '').trim();
    if (question.length < 6) continue;
    if (!inScope(`${question} ${item.answer || ''}`)) continue;
    if (existing.some((q) => similarity(q, question) > 0.6)) continue;
    const chapterName = pickPart(data, domainNames.includes(item.chapter) ? item.chapter : chapter, `${question} ${item.answer || ''}`);
    // 章节只允许是四部分之一：找不到也退回第一个，绝不新建章节
    const domain = data.domains.find((d) => d.name === chapterName) || data.domains[0];
    if (!domain) continue;
    nextId += 1;
    const subName = Array.isArray(domain.subs) && domain.subs.length === 1 ? domain.subs[0] : '联网补充';
    if (Array.isArray(domain.subs) && !domain.subs.includes(subName)) domain.subs.push(subName);
    const record = {
      id: `Q${String(nextId).padStart(3, '0')}`,
      title: String(item.title || question.slice(0, 8)).slice(0, 12),
      level: ['基础', '进阶', '高阶'].includes(item.level) ? item.level : '进阶',
      q: question,
      a: String(item.answer || '').trim(),
      follow: String(item.follow || '').trim(),
      sub: subName,
      source: 'web-search',
      addedAt: new Date().toISOString()
    };
    domain.items.push(record);
    existing.push(question);
    added.push({ id: record.id, chapter: chapterName, level: record.level, title: record.title, question, answer: record.a, follow: record.follow, source: 'web-search' });
  }

  if (added.length) {
    data.total = nextId;
    data.domainCount = data.domains.length;
    data.updatedAt = new Date().toISOString();
    await fsp.mkdir(path.join(DATA_DIR, 'backup'), { recursive: true });
    await fsp.writeFile(path.join(DATA_DIR, 'backup', `bank-${new Date().toISOString().replace(/[:.]/g, '-')}.json`), JSON.stringify(bank()));
    await writeJSON(BANK_FILE, data);
    const history = readJSONSync(UPDATES_FILE, []);
    history.unshift({
      at: new Date().toISOString(),
      added: added.length,
      total: data.total,
      model: cfg.model,
      source: 'web-search',
      keyword: query,
      byChapter: added.reduce((acc, item) => ({ ...acc, [item.chapter]: (acc[item.chapter] || 0) + 1 }), {}),
      items: added.map((item) => ({ id: item.id, chapter: item.chapter, question: item.question }))
    });
    await writeJSON(UPDATES_FILE, history.slice(0, 30));
  }
  return { ok: true, query, added: added.length, total: data.total, items: added };
}

/* ------------------------------------------------------------ Word 纪要 */

function crc32(buf) {
  if (!crc32.table) {
    const table = new Int32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
    crc32.table = table;
  }
  let crc = -1;
  for (let i = 0; i < buf.length; i += 1) crc = (crc >>> 8) ^ crc32.table[(crc ^ buf[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}

/** 手写 zip（deflate），不引第三方库 */
function makeZip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const file of files) {
    const data = Buffer.isBuffer(file.data) ? file.data : Buffer.from(String(file.data), 'utf8');
    const deflated = zlib.deflateRawSync(data);
    const nameBuf = Buffer.from(file.name, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(deflated.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuf, deflated);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(deflated.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(Buffer.concat([central, nameBuf]));

    offset += local.length + nameBuf.length + deflated.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, centralBuf, end]);
}

function xmlEscape(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** blocks: [{type:'title'|'h'|'p'|'li'|'quote', text}] */
function buildDocx(blocks) {
  const body = blocks
    .map((block) => {
      const text = xmlEscape(block.text || '');
      if (block.type === 'title') {
        return `<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:after="240"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="44"/><w:szCs w:val="44"/></w:rPr><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
      }
      if (block.type === 'h') {
        return `<w:p><w:pPr><w:spacing w:before="280" w:after="120"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="30"/><w:szCs w:val="30"/><w:color w:val="1F3A93"/></w:rPr><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
      }
      if (block.type === 'li') {
        return `<w:p><w:pPr><w:ind w:left="420" w:hanging="240"/><w:spacing w:after="80"/></w:pPr><w:r><w:t xml:space="preserve">• ${text}</w:t></w:r></w:p>`;
      }
      if (block.type === 'quote') {
        return `<w:p><w:pPr><w:ind w:left="360"/><w:pBdr><w:left w:val="single" w:sz="12" w:space="8" w:color="C7D2E4"/></w:pBdr><w:spacing w:after="80"/></w:pPr><w:r><w:rPr><w:color w:val="44546A"/></w:rPr><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
      }
      return `<w:p><w:pPr><w:spacing w:after="120"/></w:pPr><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
    })
    .join('');

  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`;

  const files = [
    {
      name: '[Content_Types].xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`
    },
    {
      name: '_rels/.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`
    },
    { name: 'word/document.xml', data: document }
  ];
  return makeZip(files);
}

/* ------------------------------------------------------------ 朗读音色 */

const TTS_CACHE = path.join(DATA_DIR, 'cache', 'tts');

/** 语速 1.0 对应百度 spd=5（5 是正常），范围 1–15 */
function baiduSpd(rate) {
  const spd = Math.round(5 * (Number(rate) || 1));
  return Math.max(1, Math.min(15, spd));
}

/**
 * GET /api/voice/tts?text=&voice=&rate=
 * 默认走百度翻译朗读：免密钥、中文自然女声（度小美），实测 0.5–0.7s 返回，长句也稳。
 * 也支持 siliconflow CosyVoice2（要密钥，更像真人）；system* 直接让前端用 Windows 本地语音。
 */
async function handleTTS(req, res, url) {
  const text = String(url.searchParams.get('text') || '').slice(0, 800).trim();
  if (!text) return sendJSON(res, 400, { error: '没有要朗读的文字' });
  const cfg = getConfig();
  const rate = Number(url.searchParams.get('rate') || cfg.ttsRate) || 1;
  let voice = String(url.searchParams.get('voice') || cfg.ttsVoice || 'baidu');

  if (voice.startsWith('system')) {
    return sendJSON(res, 200, { ok: false, fallback: 'system', voice });
  }
  // 选了要密钥的音色但没密钥：直接落到免密钥的度小美，别让通话变哑巴
  if (voice === 'siliconflow' && !cfg.asrKey) {
    appendLog('[tts] 硅基流动没配密钥，本次自动改用百度度小美');
    voice = 'baidu';
  }

  const cacheKey = crypto.createHash('sha1').update(`${voice}|${rate}|${text}`).digest('hex');
  const cacheFile = path.join(TTS_CACHE, `${cacheKey}.mp3`);
  try {
    const cached = await fsp.readFile(cacheFile);
    if (cached.length > 1000) {
      res.writeHead(200, { 'content-type': 'audio/mpeg', 'content-length': cached.length, 'cache-control': 'public, max-age=86400' });
      return res.end(cached);
    }
  } catch (error) {
    /* 没缓存就现合成 */
  }

  let buffer;
  try {
    if (voice === 'siliconflow') {
      try {
        const base = normalizeBase(cfg.asrBaseURL || 'https://api.siliconflow.cn/v1');
        const r = await fetchRetry(
          `${base}/audio/speech`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.asrKey}` },
            body: JSON.stringify({
              model: 'FunAudioLLM/CosyVoice2-0.5B',
              voice: url.searchParams.get('sfVoice') || 'FunAudioLLM/CosyVoice2-0.5B:diana',
              input: text,
              response_format: 'mp3',
              speed: Math.max(0.5, Math.min(2, rate))
            }),
            signal: AbortSignal.timeout(30000)
          },
          { tries: 2, delays: [500], tag: 'tts-sf' }
        );
        if (!r.ok) {
          const errText = await r.text().catch(() => '');
          throw new Error(`语音合成失败（HTTP ${r.status}）：${errText.slice(0, 120)}`);
        }
        buffer = Buffer.from(await r.arrayBuffer());
        if (buffer.length < 800) throw new Error('硅基流动没返回音频');
      } catch (error) {
        // 硅基流动失败（密钥过期/欠费/网络）也回落到度小美，保证有声音
        appendLog(`[tts] 硅基流动合成失败，改用百度度小美：${error.message}`);
        buffer = null;
      }
    }
    if (!buffer) {
      const spd = baiduSpd(rate);
      const target = `https://fanyi.baidu.com/gettts?lan=zh&text=${encodeURIComponent(text)}&spd=${spd}&source=web`;
      const r = await fetchRetry(
        target,
        {
          headers: {
            'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0',
            referer: 'https://fanyi.baidu.com/',
            accept: '*/*'
          },
          signal: AbortSignal.timeout(20000)
        },
        { tries: 2, delays: [400], tag: 'tts-baidu' }
      );
      if (!r.ok) throw new Error(`朗读服务返回 HTTP ${r.status}`);
      buffer = Buffer.from(await r.arrayBuffer());
      if (buffer.length < 1200) throw new Error('朗读服务没返回音频');
    }
  } catch (error) {
    appendLog(`[tts] ${error.message}`);
    return sendJSON(res, 502, { error: error.message, code: error.code || 'TTS' });
  }

  try {
    await fsp.mkdir(TTS_CACHE, { recursive: true });
    await fsp.writeFile(cacheFile, buffer);
  } catch (error) {
    /* 缓存失败不影响播放 */
  }
  res.writeHead(200, { 'content-type': 'audio/mpeg', 'content-length': buffer.length, 'cache-control': 'public, max-age=86400' });
  res.end(buffer);
}

async function handleVoiceMinutes(req, res, body) {
  const transcript = Array.isArray(body.transcript) ? body.transcript : [];
  if (!transcript.length) return sendJSON(res, 400, { error: '这通电话还没有内容' });
  const cfg = getConfig();
  if (!cfg.apiKey) return sendJSON(res, 400, { error: '还没绑定模型密钥' });

  const kind = body.kind === 'interview' ? '模拟面试' : '章节带学';
  const durationSec = Math.max(0, Number(body.durationSec) || 0);
  const chapter = String(body.chapter || '').slice(0, 40);
  const text = transcript
    .slice(-80)
    .map((item) => `${item.role === 'assistant' ? '教练' : '我'}：${String(item.text || '').slice(0, 800)}`)
    .join('\n');

  const system = `你是运维面试教练的助理，把一通语音对话整理成学习纪要。只输出 JSON：
{"title":"≤20 字纪要标题","summary":"120–180 字，讲清这通电话聊了什么、你答得怎么样","points":["3–6 条这通电话的知识要点"],"qa":[{"q":"我问/被问的题","a":"我的回答要点","comment":"教练的点评，≤40 字"}],"weak":["2–4 条暴露出的薄弱点"],"next":["2–4 条下一步该练什么"]}
语气客观，不虚构没说过的话；我没答上来的就直接写没答上来。`;
  try {
    const raw = await chatOnce(
      [
        { role: 'system', content: system },
        { role: 'user', content: `场景：${kind}${chapter ? ` · ${chapter}` : ''}\n通话时长：${Math.round(durationSec / 60)} 分钟\n\n对话记录：\n${text}` }
      ],
      { json: true, temperature: 0.3, maxTokens: 2600 }
    );
    const parsed = parseJSONLoose(raw) || {};
    const title = String(parsed.title || `${kind}纪要`).slice(0, 40);
    const date = dayKey();
    const blocks = [
      { type: 'title', text: title },
      { type: 'p', text: `场景：${kind}${chapter ? ` · ${chapter}` : ''}　时长：${Math.floor(durationSec / 60)} 分 ${durationSec % 60} 秒　日期：${date}` },
      { type: 'h', text: '一句话总结' },
      { type: 'p', text: String(parsed.summary || '') }
    ];
    if (Array.isArray(parsed.points) && parsed.points.length) {
      blocks.push({ type: 'h', text: '知识要点' });
      for (const point of parsed.points.slice(0, 8)) blocks.push({ type: 'li', text: String(point) });
    }
    if (Array.isArray(parsed.qa) && parsed.qa.length) {
      blocks.push({ type: 'h', text: '问答复盘' });
      for (const item of parsed.qa.slice(0, 10)) {
        blocks.push({ type: 'p', text: `Q：${String(item.q || '')}` });
        blocks.push({ type: 'quote', text: `我的回答：${String(item.a || '')}` });
        if (item.comment) blocks.push({ type: 'p', text: `教练点评：${String(item.comment)}` });
      }
    }
    if (Array.isArray(parsed.weak) && parsed.weak.length) {
      blocks.push({ type: 'h', text: '暴露的薄弱点' });
      for (const item of parsed.weak.slice(0, 6)) blocks.push({ type: 'li', text: String(item) });
    }
    if (Array.isArray(parsed.next) && parsed.next.length) {
      blocks.push({ type: 'h', text: '下一步' });
      for (const item of parsed.next.slice(0, 6)) blocks.push({ type: 'li', text: String(item) });
    }

    const outDir = cfg.outputDir;
    await fsp.mkdir(outDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const name = `通话纪要-${kind}-${date}-${stamp.slice(11)}`;
    const docxPath = path.join(outDir, `${name}.docx`);
    await fsp.writeFile(docxPath, buildDocx(blocks));
    const mdPath = path.join(outDir, `${name}.md`);
    await fsp.writeFile(
      mdPath,
      `# ${title}\n\n${kind}${chapter ? ` · ${chapter}` : ''} · ${Math.round(durationSec / 60)} 分钟 · ${date}\n\n## 一句话总结\n\n${parsed.summary || ''}\n\n` +
        (Array.isArray(parsed.points) ? `## 知识要点\n\n${parsed.points.map((p) => `- ${p}`).join('\n')}\n\n` : '') +
        (Array.isArray(parsed.qa) ? `## 问答复盘\n\n${parsed.qa.map((i) => `**Q：${i.q}**\n\n我的回答：${i.a}\n\n教练点评：${i.comment || ''}`).join('\n\n')}\n\n` : '') +
        (Array.isArray(parsed.weak) ? `## 薄弱点\n\n${parsed.weak.map((p) => `- ${p}`).join('\n')}\n\n` : '') +
        (Array.isArray(parsed.next) ? `## 下一步\n\n${parsed.next.map((p) => `- ${p}`).join('\n')}\n` : ''),
      'utf8'
    );

    await addStudy({ minutes: Math.max(1, Math.round(durationSec / 60)), questions: transcript.filter((i) => i.role === 'user').length, chapter, note: `通话纪要：${title}` });
    sendJSON(res, 200, {
      ok: true,
      name,
      file: docxPath,
      mdFile: mdPath,
      bytes: (await fsp.stat(docxPath)).size,
      download: `/api/output/file?name=${encodeURIComponent(path.basename(docxPath))}`,
      mdDownload: `/api/output/file?name=${encodeURIComponent(path.basename(mdPath))}`,
      minutes: {
        title,
        summary: parsed.summary || '',
        points: parsed.points || [],
        qa: parsed.qa || [],
        weak: parsed.weak || [],
        next: parsed.next || []
      }
    });
  } catch (error) {
    appendLog(`[minutes] ${error.message}`);
    sendJSON(res, 502, { error: error.message, code: error.code || 'ERROR' });
  }
}

async function handleOutputFile(req, res, url) {
  const cfg = getConfig();
  const name = path.basename(String(url.searchParams.get('name') || ''));
  if (!name) return sendJSON(res, 400, { error: '缺少文件名' });
  const file = path.join(cfg.outputDir, name);
  if (!file.startsWith(cfg.outputDir)) return sendJSON(res, 403, { error: '不允许的路径' });
  try {
    const data = await fsp.readFile(file);
    const ext = path.extname(file).toLowerCase();
    const type =
      ext === '.docx'
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : ext === '.md'
          ? 'text/markdown; charset=utf-8'
          : 'application/octet-stream';
    res.writeHead(200, {
      'content-type': type,
      'content-length': data.length,
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`
    });
    res.end(data);
  } catch (error) {
    sendJSON(res, 404, { error: '文件不存在' });
  }
}

/* ------------------------------------------------------ 视频边播边记 */

const { spawn } = require('node:child_process');
// ffmpeg 只用来把视频片段抽成 16k 单声道 wav，再送语音识别；没有就退回「有字幕用字幕」模式
const FFMPEG_BIN = [
  path.join(ROOT, 'tools', 'ffmpeg.exe'),
  path.join(ROOT, 'tools', 'ffmpeg', 'bin', 'ffmpeg.exe')
].find((p) => fs.existsSync(p)) || '';
const VIDEO_NOTES_FILE = path.join(DATA_DIR, 'video-notes.json');
const TMP_SEG_DIR = path.join(DATA_DIR, 'tmp');
const SUB_EXT = ['.srt', '.vtt', '.ass', '.ssa'];

function videoAbsPath(rel) {
  const cfg = getConfig();
  const root = path.resolve(cfg.videoRoot);
  const target = path.resolve(root, String(rel || ''));
  if (!target.startsWith(root) || target === root) {
    const error = new Error('视频路径不合法');
    error.code = 'BAD_PATH';
    throw error;
  }
  if (!fs.existsSync(target)) {
    const error = new Error('视频文件不在了（可能被移动或删掉）');
    error.code = 'NO_FILE';
    throw error;
  }
  return target;
}

function runFFmpeg(args, timeoutMs = 90000) {
  return new Promise((resolve, reject) => {
    if (!FFMPEG_BIN) {
      const error = new Error('没找到 ffmpeg：把 ffmpeg.exe 放到项目 tools 目录才能从视频里抽声音');
      error.code = 'NO_FFMPEG';
      reject(error);
      return;
    }
    const child = spawn(FFMPEG_BIN, args, { windowsHide: true });
    let stderr = '';
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch (error) { /* ignore */ }
      reject(new Error('ffmpeg 超时'));
    }, timeoutMs);
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      if (stderr.length > 6000) stderr = stderr.slice(-6000);
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(new Error(`调用 ffmpeg 失败：${error.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(stderr);
      else reject(new Error(`ffmpeg 退出码 ${code}：${stderr.slice(-240)}`));
    });
  });
}

/** 抽一段音频（16k 单声道 wav），返回 Buffer */
async function extractAudioSegment(videoAbs, start, end) {
  await fsp.mkdir(TMP_SEG_DIR, { recursive: true });
  const out = path.join(TMP_SEG_DIR, `seg-${Date.now()}-${Math.round(start)}.wav`);
  const args = ['-hide_banner', '-loglevel', 'error', '-y'];
  if (start > 0) args.push('-ss', String(Math.round(start * 100) / 100));
  args.push('-i', videoAbs);
  if (end > start) args.push('-t', String(Math.max(1, Math.round((end - start) * 100) / 100)));
  args.push('-vn', '-ac', '1', '-ar', '16000', '-f', 'wav', out);
  await runFFmpeg(args);
  const buffer = await fsp.readFile(out);
  fsp.unlink(out).catch(() => {});
  return buffer;
}

async function transcribeAudioBuffer(audio, filename = 'segment.wav', contentType = 'audio/wav') {
  const cfg = getConfig();
  if (!cfg.asrKey) {
    const error = new Error('还没绑定语音识别密钥：设置 → 语音通话 里填一个（硅基流动可免费申请）');
    error.code = 'NO_ASR_KEY';
    throw error;
  }
  const base = normalizeBase(cfg.asrBaseURL || 'https://api.siliconflow.cn/v1');
  const boundary = `----opsagent${Date.now().toString(16)}`;
  const parts = [];
  const push = (text) => parts.push(Buffer.from(text, 'utf8'));
  push(`--${boundary}\r\nContent-Disposition: form-data; name="model"\r\n\r\n${cfg.asrModel}\r\n`);
  push(`--${boundary}\r\nContent-Disposition: form-data; name="language"\r\n\r\nzh\r\n`);
  push(`--${boundary}\r\nContent-Disposition: form-data; name="response_format"\r\n\r\njson\r\n`);
  push(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`);
  parts.push(audio);
  push(`\r\n--${boundary}--\r\n`);
  const response = await netFetch(`${base}/audio/transcriptions`, {
    method: 'POST',
    timeout: 120000,
    headers: {
      'content-type': `multipart/form-data; boundary=${boundary}`,
      authorization: `Bearer ${cfg.asrKey}`
    },
    body: Buffer.concat(parts)
  });
  const text = await response.text();
  if (!response.ok) {
    appendLog(`[asr] HTTP ${response.status} :: ${text.slice(0, 200)}`);
    throw new Error(`语音识别失败（${response.status}）：${text.slice(0, 160)}`);
  }
  try {
    const data = JSON.parse(text);
    return String(data.text || data.transcript || data.result?.text || '').trim();
  } catch (error) {
    return String(text || '').trim();
  }
}

/** 00:01:23,456 / 00:01:23.456 / 1:23:45.67 → 秒 */
function timeToSec(token) {
  const clean = String(token || '').trim().replace(',', '.');
  const parts = clean.split(':').map((x) => Number(x));
  if (parts.some((x) => Number.isNaN(x))) return NaN;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0];
}

function parseSubtitleFile(file) {
  let raw = '';
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (error) {
    return [];
  }
  if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
  const ext = path.extname(file).toLowerCase();
  const cues = [];
  if (ext === '.ass' || ext === '.ssa') {
    const lines = raw.split(/\r?\n/);
    let inEvents = false;
    for (const line of lines) {
      const trimmed = line.trim();
      if (/^\[Events\]/i.test(trimmed)) { inEvents = true; continue; }
      if (/^\[/.test(trimmed)) { inEvents = false; continue; }
      if (!inEvents || !/^Dialogue\s*:/i.test(trimmed)) continue;
      const cols = trimmed.slice(trimmed.indexOf(':') + 1).split(',');
      if (cols.length < 10) continue;
      const t = timeToSec(cols[1]);
      let text = cols.slice(9).join(',').replace(/\{[^}]*\}/g, '').replace(/\\N/gi, ' ').trim();
      if (!text || Number.isNaN(t)) continue;
      cues.push({ t, text });
    }
    return cues.sort((a, b) => a.t - b.t);
  }
  const blocks = raw.replace(/\r/g, '').split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.split('\n').filter((x) => x.trim());
    if (!lines.length) continue;
    const timeLine = lines.find((x) => x.includes('-->'));
    if (!timeLine) continue;
    const [from] = timeLine.split('-->');
    const t = timeToSec(from);
    if (Number.isNaN(t)) continue;
    const text = lines
      .filter((x) => !x.includes('-->') && !/^\d+$/.test(x.trim()) && !/^WEBVTT/i.test(x.trim()))
      .join(' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (text) cues.push({ t, text });
  }
  return cues.sort((a, b) => a.t - b.t);
}

function findSubtitle(videoAbs) {
  const dir = path.dirname(videoAbs);
  const base = path.basename(videoAbs, path.extname(videoAbs));
  for (const ext of SUB_EXT) {
    for (const suffix of ['', '.zh', '.chs', '.cht', '.cn']) {
      const candidate = path.join(dir, `${base}${suffix}${ext}`);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  try {
    const hit = fs.readdirSync(dir).find((name) => name.startsWith(base) && SUB_EXT.includes(path.extname(name).toLowerCase()));
    return hit ? path.join(dir, hit) : '';
  } catch (error) {
    return '';
  }
}

function videoNoteKey(rel) {
  return crypto.createHash('sha1').update(String(rel)).digest('hex').slice(0, 16);
}

function getVideoNotes() {
  return readJSONSync(VIDEO_NOTES_FILE, {});
}

function noteShell(rel, name, durationSec) {
  return { rel, name: name || path.basename(rel), durationSec: Number(durationSec) || 0, cues: [], notes: [], segments: [], summary: '', updatedAt: new Date().toISOString() };
}

async function saveVideoNote(note) {
  const all = getVideoNotes();
  note.updatedAt = new Date().toISOString();
  all[videoNoteKey(note.rel)] = note;
  await writeJSON(VIDEO_NOTES_FILE, all);
  return note;
}

function mmss(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
}

/** POST /api/video/subtitle {rel, start, end} —— 有字幕用字幕，没有就抽音频转写 */
async function handleVideoSubtitle(req, res, body) {
  const rel = String(body.rel || '');
  const start = Math.max(0, Number(body.start) || 0);
  const end = Math.max(0, Number(body.end) || 0);
  let abs;
  try {
    abs = videoAbsPath(rel);
  } catch (error) {
    return sendJSON(res, 400, { error: error.message, code: error.code });
  }
  const subFile = findSubtitle(abs);
  if (subFile) {
    const cues = parseSubtitleFile(subFile);
    const picked = start > 0 || end > 0 ? cues.filter((cue) => cue.t >= start && (end > 0 ? cue.t <= end : true)) : cues;
    return sendJSON(res, 200, {
      ok: true,
      source: 'subtitle',
      file: path.basename(subFile),
      total: cues.length,
      cues: picked.slice(0, 600),
      text: picked.map((cue) => cue.text).join('\n')
    });
  }
  if (!(end > start)) {
    return sendJSON(res, 200, { ok: true, source: 'none', cues: [], text: '', hint: '这个视频没有字幕文件，播放时边播边转写' });
  }
  try {
    const audio = await extractAudioSegment(abs, start, end);
    if (audio.length < 2000) return sendJSON(res, 200, { ok: true, source: 'asr', cues: [], text: '' });
    const text = await transcribeAudioBuffer(audio, 'segment.wav', 'audio/wav');
    sendJSON(res, 200, {
      ok: true,
      source: 'asr',
      cues: text ? [{ t: start, text }] : [],
      text: text || ''
    });
  } catch (error) {
    appendLog(`[video-sub] ${error.message}`);
    sendJSON(res, error.code === 'NO_ASR_KEY' ? 400 : 502, { error: error.message, code: error.code || 'ASR' });
  }
}

/** GET /api/video/notes?rel= */
function handleVideoNotesGet(req, res, url) {
  const rel = String(url.searchParams.get('rel') || '');
  let abs = '';
  try {
    abs = videoAbsPath(rel);
  } catch (error) {
    abs = '';
  }
  const all = getVideoNotes();
  const note = all[videoNoteKey(rel)] || null;
  const subFile = abs ? findSubtitle(abs) : '';
  sendJSON(res, 200, {
    ok: true,
    note,
    hasSubtitle: Boolean(subFile),
    subtitleFile: subFile ? path.basename(subFile) : '',
    ffmpeg: Boolean(FFMPEG_BIN),
    hasAsr: Boolean(getConfig().asrKey)
  });
}

/** POST /api/video/notes/add {rel,name,durationSec,t,text} —— 自己记一笔 */
async function handleVideoNoteAdd(req, res, body) {
  const rel = String(body.rel || '');
  const text = String(body.text || '').trim().slice(0, 500);
  if (!text) return sendJSON(res, 400, { error: '先写一句要记的内容' });
  const all = getVideoNotes();
  const key = videoNoteKey(rel);
  const note = all[key] || noteShell(rel, body.name, body.durationSec);
  note.notes.push({ t: Math.max(0, Number(body.t) || 0), text, kind: '手记', at: new Date().toISOString() });
  note.notes.sort((a, b) => a.t - b.t);
  await saveVideoNote(note);
  sendJSON(res, 200, { ok: true, notes: note.notes });
}

/** POST /api/video/notes/highlight {rel,name,durationSec,from,to,cues[]} —— 让模型把这段字幕压成重点 */
async function handleVideoHighlight(req, res, body) {
  const rel = String(body.rel || '');
  const cues = Array.isArray(body.cues) ? body.cues.filter((c) => c && c.text) : [];
  const from = Math.max(0, Number(body.from) || cues[0]?.t || 0);
  const to = Math.max(from + 1, Number(body.to) || (cues.length ? cues[cues.length - 1].t + 30 : from + 60));
  const transcript = cues.length
    ? cues.map((cue) => `[${mmss(cue.t)}] ${String(cue.text).slice(0, 300)}`).join('\n')
    : String(body.text || '').slice(0, 6000);
  if (transcript.replace(/\[\d+:\d+\]/g, '').trim().length < 40) {
    return sendJSON(res, 400, { error: '这一段还没听到足够的内容，多放一会儿再试' });
  }
  const cfg = getConfig();
  if (!cfg.apiKey) return sendJSON(res, 400, { error: '还没绑定模型密钥，提炼重点需要模型' });

  const system = `你是运维面试教练，正在陪用户看运维课程视频。用户把一段实时字幕（中文口语，可能有识别错字）给你。
只输出 JSON：{"summary":"≤50 字，这段讲了什么","points":["3–6 条能直接拿去面试/上手的要点，每条≤45字，动词开头，有命令或参数就写出来"],"interview":["1–2 条这段能变成的面试题"]}
规则：
1. 只提炼字幕里真讲到的内容，不要补字幕里没有的知识；识别明显错字按上下文改对；
2. 要点写具体，别写「了解了 xx 概念」这种空话；
3. 这段太碎、没讲出东西，就 points 只给 1 条，别硬凑。`;

  try {
    const raw = await chatOnce(
      [
        { role: 'system', content: system },
        { role: 'user', content: `视频：${String(body.name || rel).slice(0, 80)}\n时间：${mmss(from)} – ${mmss(to)}\n\n字幕：\n${transcript.slice(0, 8000)}` }
      ],
      { json: true, temperature: 0.3, maxTokens: 1600 }
    );
    const parsed = parseJSONLoose(raw) || {};
    const points = (Array.isArray(parsed.points) ? parsed.points : []).map((p) => String(p).trim()).filter(Boolean).slice(0, 6);
    const interview = (Array.isArray(parsed.interview) ? parsed.interview : []).map((p) => String(p).trim()).filter(Boolean).slice(0, 2);
    if (!points.length) return sendJSON(res, 502, { error: '模型这次没提炼出要点，再放一会儿或换个视频试试' });

    const all = getVideoNotes();
    const key = videoNoteKey(rel);
    const note = all[key] || noteShell(rel, body.name, body.durationSec);
    note.cues = mergeCues(note.cues, cues);
    for (const point of points) note.notes.push({ t: from, text: point, kind: 'AI 重点', at: new Date().toISOString() });
    for (const q of interview) note.notes.push({ t: from, text: `面试会问：${q}`, kind: '面试题', at: new Date().toISOString() });
    note.notes.sort((a, b) => a.t - b.t);
    note.segments.push({ from, to, summary: String(parsed.summary || '').slice(0, 120), at: new Date().toISOString() });
    if (parsed.summary) note.summary = String(parsed.summary).slice(0, 200);
    await saveVideoNote(note);
    sendJSON(res, 200, { ok: true, summary: parsed.summary || '', points, interview, notes: note.notes, saved: note.notes.length });
  } catch (error) {
    appendLog(`[video-hl] ${error.message}`);
    sendJSON(res, 502, { error: error.message, code: error.code || 'ERROR' });
  }
}

function mergeCues(oldCues, newCues) {
  const map = new Map();
  for (const cue of [...(oldCues || []), ...(newCues || [])]) {
    if (!cue || !cue.text) continue;
    const key = Math.round(Number(cue.t) || 0);
    if (!map.has(key)) map.set(key, { t: Math.round(Number(cue.t) || 0), text: String(cue.text).slice(0, 400) });
  }
  return [...map.values()].sort((a, b) => a.t - b.t).slice(0, 1200);
}

/** POST /api/video/notes/docx {rel} —— 整理成 Word，用户自己决定下不下 */
async function handleVideoNoteDocx(req, res, body) {
  const rel = String(body.rel || '');
  const cfg = getConfig();
  const all = getVideoNotes();
  const note = all[videoNoteKey(rel)];
  if (!note || (!note.notes.length && !note.cues.length)) {
    return sendJSON(res, 400, { error: '这个视频还没有笔记，先点「开始记笔记」看一会儿' });
  }
  const date = dayKey();
  const title = `视频笔记：${String(note.name || path.basename(rel)).replace(/\.[^.]+$/, '').slice(0, 50)}`;
  const blocks = [
    { type: 'title', text: title },
    { type: 'p', text: `视频：${note.name || rel}\n时长：${note.durationSec ? mmss(note.durationSec) : '未知'}　整理日期：${date}　笔记 ${note.notes.length} 条` }
  ];
  if (note.summary) {
    blocks.push({ type: 'h', text: '一句话总结' }, { type: 'p', text: note.summary });
  }
  if (note.segments?.length) {
    blocks.push({ type: 'h', text: '分段概览' });
    for (const seg of note.segments.slice(0, 40)) blocks.push({ type: 'li', text: `[${mmss(seg.from)}] ${seg.summary || ''}` });
  }
  const groups = [
    ['AI 重点', '重点笔记'],
    ['面试题', '这段能变成的面试题'],
    ['手记', '我自己记的']
  ];
  for (const [kind, heading] of groups) {
    const items = note.notes.filter((n) => n.kind === kind);
    if (!items.length) continue;
    blocks.push({ type: 'h', text: heading });
    for (const item of items.slice(0, 80)) blocks.push({ type: 'li', text: `[${mmss(item.t)}] ${item.text}` });
  }
  if (note.cues.length) {
    blocks.push({ type: 'h', text: '字幕整理（按时间）' });
    for (const cue of note.cues.slice(0, 400)) blocks.push({ type: 'quote', text: `[${mmss(cue.t)}] ${String(cue.text).slice(0, 200)}` });
  }

  try {
    await fsp.mkdir(cfg.outputDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const name = `视频笔记-${String(note.name || 'video').replace(/\.[^.]+$/, '').slice(0, 30)}-${date}-${stamp.slice(11)}`;
    const docxPath = path.join(cfg.outputDir, `${name}.docx`);
    await fsp.writeFile(docxPath, buildDocx(blocks));
    const md = [
      `# ${title}`,
      '',
      `- 视频：${note.name || rel}`,
      `- 时长：${note.durationSec ? mmss(note.durationSec) : '未知'}`,
      `- 整理日期：${date}`,
      note.summary ? `\n## 一句话总结\n\n${note.summary}` : '',
      note.notes.length ? `\n## 笔记\n\n${note.notes.map((n) => `- [${mmss(n.t)}]（${n.kind}）${n.text}`).join('\n')}` : '',
      note.cues.length ? `\n## 字幕\n\n${note.cues.map((c) => `- [${mmss(c.t)}] ${c.text}`).join('\n')}` : ''
    ].join('\n');
    const mdPath = path.join(cfg.outputDir, `${name}.md`);
    await fsp.writeFile(mdPath, md, 'utf8');
    const minutes = note.durationSec ? Math.max(1, Math.round(note.durationSec / 60)) : 0;
    if (minutes) {
      await addStudy({ minutes: Math.min(minutes, 180), questions: 0, chapter: '', note: `看视频：${note.name}` }).catch(() => {});
    }
    sendJSON(res, 200, {
      ok: true,
      name,
      file: docxPath,
      mdFile: mdPath,
      bytes: (await fsp.stat(docxPath)).size,
      download: `/api/output/file?name=${encodeURIComponent(path.basename(docxPath))}`,
      mdDownload: `/api/output/file?name=${encodeURIComponent(path.basename(mdPath))}`
    });
  } catch (error) {
    appendLog(`[video-docx] ${error.message}`);
    sendJSON(res, 500, { error: `生成 Word 失败：${error.message}` });
  }
}

/* ------------------------------------------------------ 题库月度更新 */

const UPDATES_FILE = path.join(DATA_DIR, 'bank-updates.json');
const UPDATE_SCRIPT = path.join(ROOT, 'scripts', 'update-bank.js');
let bankUpdating = false;

function bankMeta() {
  const data = bank();
  const history = readJSONSync(UPDATES_FILE, []);
  return {
    total: data.total,
    domainCount: data.domainCount,
    updatedAt: data.updatedAt || null,
    updating: bankUpdating,
    history: history.slice(0, 6).map((h) => ({
      at: h.at,
      added: h.added,
      total: h.total,
      byChapter: h.byChapter,
      model: h.model,
      items: (h.items || []).slice(0, 30)
    }))
  };
}

async function handleBankUpdate(req, res, body) {
  if (bankUpdating) return sendJSON(res, 429, { error: '正在更新中，等这次跑完' });
  bankUpdating = true;
  const limit = Math.max(1, Math.min(40, Number(body.limit) || 16));
  const trend = body.trend === undefined || body.trend === null ? 5 : Math.max(0, Math.min(10, Number(body.trend) || 0));
  const webCount = body.web === undefined || body.web === null ? 12 : Math.max(0, Math.min(30, Number(body.web) || 0));
  const useGithub = body.github !== false;
  const started = Date.now();
  try {
    const { spawn } = require('node:child_process');
    const scriptArgs = [UPDATE_SCRIPT, '--limit', String(limit), '--trend', String(trend), '--web', String(webCount)];
    if (!useGithub) scriptArgs.push('--nogithub');
    const result = await new Promise((resolve) => {
      const child = spawn(process.execPath, scriptArgs, {
        cwd: ROOT,
        windowsHide: true
      });
      let out = '';
      const timer = setTimeout(() => {
        child.kill();
        resolve({ ok: false, error: '更新超过 5 分钟，已中止', log: out });
      }, 300000);
      child.stdout.on('data', (d) => { out += d.toString(); });
      child.stderr.on('data', (d) => { out += d.toString(); });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({ ok: code === 0, code, log: out });
      });
      child.on('error', (error) => {
        clearTimeout(timer);
        resolve({ ok: false, error: error.message });
      });
    });
    const data = bank();
    const history = readJSONSync(UPDATES_FILE, []);
    const latest = history[0] || null;
    const tail = String(result.log || '').split('\n').filter(Boolean).slice(-12);
    sendJSON(res, result.ok ? 200 : 502, {
      ok: result.ok,
      error: result.error,
      total: data.total,
      added: latest ? latest.added : 0,
      latest,
      ms: Date.now() - started,
      log: tail
    });
  } catch (error) {
    sendJSON(res, 500, { error: error.message });
  } finally {
    bankUpdating = false;
  }
}

/* ------------------------------------------------------ 语音识别（通话用） */

const ASR_PRESETS = [
  { id: 'siliconflow', name: '硅基流动 SenseVoice（免费额度，中文强）', baseURL: 'https://api.siliconflow.cn/v1', model: 'FunAudioLLM/SenseVoiceSmall' },
  { id: 'openai', name: 'OpenAI Whisper', baseURL: 'https://api.openai.com/v1', model: 'whisper-1' },
  { id: 'dashscope', name: '阿里百炼 Paraformer', baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'paraformer-v2' },
  { id: 'custom', name: '自定义（OpenAI 兼容 /audio/transcriptions）', baseURL: '', model: '' }
];

function readRawBody(req, limit = 12 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('音频太大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function handleASR(req, res) {
  const cfg = getConfig();
  if (!cfg.asrKey) {
    return sendJSON(res, 400, { error: '还没绑定语音识别密钥：设置 → 语音通话 里填一个（硅基流动可免费申请）', code: 'NO_ASR_KEY' });
  }
  const started = Date.now();
  try {
    const audio = await readRawBody(req);
    if (!audio.length) return sendJSON(res, 400, { error: '没收到音频' });
    const base = normalizeBase(cfg.asrBaseURL || 'https://api.siliconflow.cn/v1');
    const boundary = `----opsagent${Date.now().toString(16)}`;
    const parts = [];
    const push = (text) => parts.push(Buffer.from(text, 'utf8'));
    push(`--${boundary}\r\nContent-Disposition: form-data; name="model"\r\n\r\n${cfg.asrModel}\r\n`);
    push(`--${boundary}\r\nContent-Disposition: form-data; name="language"\r\n\r\nzh\r\n`);
    push(`--${boundary}\r\nContent-Disposition: form-data; name="response_format"\r\n\r\njson\r\n`);
    push(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="answer.webm"\r\nContent-Type: audio/webm\r\n\r\n`);
    parts.push(audio);
    push(`\r\n--${boundary}--\r\n`);
    const bodyBuf = Buffer.concat(parts);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90000);
    const response = await netFetch(`${base}/audio/transcriptions`, {
      method: 'POST',
      timeout: 90000,
      headers: {
        'content-type': `multipart/form-data; boundary=${boundary}`,
        authorization: `Bearer ${cfg.asrKey}`
      },
      body: bodyBuf
    });
    clearTimeout(timer);
    const text = await response.text();
    if (!response.ok) {
      appendLog(`[asr] HTTP ${response.status} ${base}/audio/transcriptions :: ${text.slice(0, 300)}`);
      return sendJSON(res, 502, { error: `语音识别失败（${response.status}）：${text.slice(0, 200)}` });
    }
    let transcript = '';
    try {
      const data = JSON.parse(text);
      transcript = data.text || data.transcript || data.result?.text || '';
    } catch {
      transcript = text.trim();
    }
    sendJSON(res, 200, { ok: true, text: String(transcript || '').trim(), ms: Date.now() - started });
  } catch (error) {
    appendLog(`[asr] ${error.message}`);
    sendJSON(res, 500, { error: `语音识别出错：${error.message}` });
  }
}

/* ------------------------------------------------------ 外部题目导入（抖音/公众号/面试回忆） */

async function handleBankImport(req, res, body) {
  const text = String(body.text || '').trim();
  const source = String(body.source || 'douyin').slice(0, 20);
  const limit = Math.max(1, Math.min(12, Number(body.limit) || 6));
  if (text.length < 10) return sendJSON(res, 400, { error: '把看到的题目、视频字幕或面试回忆粘进来再导入' });

  const cfg = getConfig();
  if (!cfg.apiKey) return sendJSON(res, 400, { error: '还没绑定模型密钥，无法整理题目' });

  const chapters = (bank().domains || []).map((d) => d.name);
  const system = `你是运维面试题库编辑。把用户粘贴的素材（可能是视频字幕、口语转录、笔记）整理成规范的面试题。
只输出 JSON：{"items":[{"q":"规范的中文题干","a":"中文标准答案，先结论再给命令/参数，80-220 字","follow":"一句追问","level":"基础|进阶|高阶","title":"不超过8个字的考点","chapter":"章节名"}]}
要求：最多 ${limit} 条；合并重复；素材里没讲清的点不要编造，答案要给真实可用的命令；chapter 只能从这些里选：${chapters.join(' / ')}。`;
  const user = `素材来源：${source}\n\n${text.slice(0, 6000)}`;

  try {
    const raw = await chatOnce(
      [
        { role: 'system', content: system },
        { role: 'user', content: user }
      ],
      { json: true, temperature: 0.3, maxTokens: 3000 }
    );
    const parsed = safeParseObject(raw) || (() => { try { return JSON.parse(raw); } catch { return null; } })();
    const items = Array.isArray(parsed?.items) ? parsed.items : [];
    if (!items.length) return sendJSON(res, 502, { error: '模型没整理出可用题目，换个说法再试' });

    const data = bank();
    const existing = data.domains.flatMap((d) => d.items);
    let maxId = 0;
    for (const item of existing) {
      const m = /^Q(\d+)$/.exec(item.id || '');
      if (m) maxId = Math.max(maxId, Number(m[1]));
    }
    const added = [];
    for (const item of items) {
      const q = String(item.q || '').trim();
      const a = String(item.a || '').trim();
      if (q.length < 8 || a.length < 20) continue;
      if (existing.some((e) => String(e.q || '').includes(q.slice(0, 12)))) continue;
      const wanted = String(body.chapter || item.chapter || '').trim();
      const domainName = pickPart(data, wanted, `${q} ${a}`);
      const domain = data.domains.find((d) => d.name === domainName) || data.domains[0];
      const id = `Q${++maxId}`;
      const subName = Array.isArray(domain.subs) && domain.subs.length === 1 ? domain.subs[0] : '联网补充';
      if (Array.isArray(domain.subs) && !domain.subs.includes(subName)) domain.subs.push(subName);
      domain.items.push({
        id,
        level: ['基础', '进阶', '高阶'].includes(item.level) ? item.level : '进阶',
        hot: true,
        title: String(item.title || q.slice(0, 8)).slice(0, 12),
        q,
        a,
        follow: String(item.follow || '').trim(),
        sub: subName,
        source: `import/${source}`,
        addedAt: new Date().toISOString().slice(0, 10)
      });
      added.push({ id, q, chapter: domain.name, source });
    }
    if (!added.length) return sendJSON(res, 200, { ok: true, added: 0, total: data.total, items: [] });

    data.total = data.domains.reduce((sum, d) => sum + d.items.length, 0);
    data.domainCount = data.domains.length;
    data.updatedAt = new Date().toISOString();
    await writeJSON(BANK_FILE, data);
    const history = readJSONSync(UPDATES_FILE, []);
    history.unshift({
      at: new Date().toISOString(),
      added: added.length,
      total: data.total,
      byChapter: added.reduce((acc, x) => { acc[x.chapter] = (acc[x.chapter] || 0) + 1; return acc; }, {}),
      ids: added.map((x) => x.id),
      items: added,
      model: cfg.model,
      sources: [{ id: source, url: '手动导入', ok: true, from: 'paste', bytes: text.length, parsed: items.length }]
    });
    await writeJSON(UPDATES_FILE, history.slice(0, 24));
    sendJSON(res, 200, { ok: true, added: added.length, total: data.total, items: added });
  } catch (error) {
    sendJSON(res, 500, { error: error.message });
  }
}

async function handleTest(req, res) {
  const cfg = getConfig();
  const started = Date.now();
  try {
    const base = normalizeBase(cfg.baseURL);
    const { response, timer } = await callModel({
      messages: [
        { role: 'system', content: '你是连通性检测助手。只回复「连接正常」四个字。' },
        { role: 'user', content: '连通性测试' }
      ],
      stream: false,
      temperature: 0,
      maxTokens: 32
    });
    try {
      const data = await response.json();
      const msg = data.choices?.[0]?.message || {};
      const text = String(msg.content || '').trim();
      const reasoning = String(msg.reasoning_content || '');
      sendJSON(res, 200, {
        ok: true,
        message: text || '(模型返回空文本)',
        model: data.model || cfg.model,
        latency: Date.now() - started,
        reasoningChars: reasoning.length,
        base
      });
    } finally {
      clearTimeout(timer);
    }
  } catch (error) {
    sendJSON(res, 200, {
      ok: false,
      error: error.message,
      code: error.code || 'ERROR',
      latency: Date.now() - started
    });
  }
}

async function handleDiagnose(req, res) {
  const cfg = getConfig();
  const steps = [];
  const push = (name, ok, detail) => steps.push({ name, ok: Boolean(ok), detail: String(detail || '') });

  push('已保存的接口地址', Boolean(cfg.baseURL), cfg.baseURL || '(空)');
  push('已保存的模型名', Boolean(cfg.model), cfg.model || '(空)');
  push('思考模式', true, cfg.thinking === 'on' ? '已开启（会请求模型返回思考过程）' : '已关闭（只拿最终答案）');
  const extraCfg = safeParseObject(cfg.extraBody);
  if (String(cfg.extraBody || '').trim()) {
    push('额外请求参数', Boolean(extraCfg), extraCfg ? JSON.stringify(extraCfg).slice(0, 160) : '不是合法 JSON，会被忽略');
  }
  push('密钥是否已绑定', Boolean(cfg.apiKey), cfg.apiKey ? `已保存，尾号 ${cfg.apiKey.slice(-4)}，长度 ${cfg.apiKey.length}` : '没有密钥，先去填 API Key 并保存');

  let base;
  try {
    base = normalizeBase(cfg.baseURL);
    push('归一化后的接口地址', true, base);
  } catch (error) {
    push('归一化后的接口地址', false, error.message);
    return sendJSON(res, 200, { ok: false, steps });
  }

  let host = '';
  try {
    host = new URL(base).hostname;
    push('地址格式', true, `主机名 ${host}`);
  } catch (error) {
    push('地址格式', false, `不是合法 URL：${base}`);
    return sendJSON(res, 200, { ok: false, steps, base });
  }

  try {
    const ip = await resolveIPv4(host);
    push('DNS 解析', true, ip);
  } catch (error) {
    push('DNS 解析', false, `${host} 解析失败（${error.code || error.message}）：可能需要代理或 hosts`);
  }

  const t0 = Date.now();
  try {
    const r = await netFetch(`${base}/models`, {
      headers: { authorization: `Bearer ${cfg.apiKey}` },
      timeout: 15000
    });
    const text = await r.text();
    push('拉取模型列表', r.ok, `HTTP ${r.status} · ${Date.now() - t0}ms · ${text.slice(0, 200).replace(/\s+/g, ' ')}`);
  } catch (error) {
    push('拉取模型列表', false, `${error.cause?.code || error.name}：${error.cause?.message || error.message}`);
  }

  const t1 = Date.now();
  try {
    const r = await netFetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify({
        model: cfg.model,
        messages: [{ role: 'user', content: '只回复两个字：正常' }],
        max_tokens: 512,
        stream: false
      }),
      timeout: 30000
    });
    const text = await r.text();
    let content = '';
    let reasoningChars = 0;
    try {
      const json = JSON.parse(text);
      const msg = json.choices?.[0]?.message || {};
      content = String(msg.content || '').trim();
      reasoningChars = String(msg.reasoning_content || '').length;
    } catch (error) {
      /* 保留空内容 */
    }
    push(
      '真实对话测试',
      r.ok,
      r.ok
        ? `HTTP 200 · ${Date.now() - t1}ms · 回复「${content.slice(0, 40) || '(空文本)'}」· 思考 ${reasoningChars} 字`
        : `HTTP ${r.status} · ${text.slice(0, 220).replace(/\s+/g, ' ')}`
    );
    if (!r.ok) appendLog(`diagnose bad model=${cfg.model} base=${base} status=${r.status} body=${text.slice(0, 200).replace(/\s+/g, ' ')}`);
  } catch (error) {
    push('真实对话测试', false, `${error.cause?.code || error.name}：${error.cause?.message || error.message}`);
    appendLog(`diagnose fail base=${base} detail=${error.cause?.code || error.name} ${error.message}`);
  }

  const ok = steps.every((step) => step.ok);
  sendJSON(res, 200, { ok, steps, base, host, model: cfg.model });
}

/* ------------------------------------------------------------ 网络体检 */

function connectTime(host, port, timeout = 6000) {
  return new Promise((resolve) => {
    const started = Date.now();
    const socket = net.connect({ host, port, autoSelectFamily: true });
    const done = (ok, note) => {
      socket.destroy();
      resolve({ host, ok, ms: Date.now() - started, note: note || '' });
    };
    socket.setTimeout(timeout);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false, '超时'));
    socket.once('error', (error) => done(false, error.code || error.message));
  });
}

/** 逐个 IP 试连：能立刻看出是「整个网络不通」还是「某个 CDN 节点抽风」 */
async function handleNetTest(req, res, body) {
  const cfg = getConfig();
  let base;
  try {
    base = normalizeBase(cfg.baseURL);
  } catch (error) {
    return sendJSON(res, 400, { error: error.message });
  }
  const host = new URL(base).hostname;
  const port = Number(new URL(base).port) || (base.startsWith('https') ? 443 : 80);
  const result = { host, port, base, addresses: [], fetchMs: null, fetchOk: false, error: '' };

  try {
    result.addresses = await dns.promises.lookup(host, { all: true, family: 0 });
  } catch (error) {
    result.error = `DNS 解析失败：${error.code || error.message}`;
    return sendJSON(res, 200, result);
  }

  const probes = await Promise.all(result.addresses.map((item) => connectTime(item.address, port)));
  result.probes = probes;
  result.best = probes.filter((p) => p.ok).sort((a, b) => a.ms - b.ms)[0] || null;

  const t0 = Date.now();
  try {
    const r = await fetchRetry(
      `${base}/models`,
      { headers: { authorization: `Bearer ${cfg.apiKey}` }, signal: AbortSignal.timeout(20000) },
      { tries: 2, delays: [500], tag: 'nettest' }
    );
    result.fetchOk = true;
    result.fetchStatus = r.status;
    await r.text().catch(() => '');
    result.fetchMs = Date.now() - t0;
  } catch (error) {
    result.fetchMs = Date.now() - t0;
    result.error = `${error.cause?.code || error.name}：${error.cause?.message || error.message}`;
  }
  sendJSON(res, 200, result);
}

/* ------------------------------------------------------ 软件包与脚本库 */

const PKG_MIRRORS = [
  { id: 'aliyun', name: '阿里云', base: 'https://mirrors.aliyun.com' },
  { id: 'tencent', name: '腾讯云', base: 'https://mirrors.cloud.tencent.com' },
  { id: 'huawei', name: '华为云', base: 'https://mirrors.huaweicloud.com' },
  { id: 'tuna', name: '清华 TUNA', base: 'https://mirrors.tuna.tsinghua.edu.cn' },
  { id: 'ustc', name: '中科大', base: 'https://mirrors.ustc.edu.cn' }
];

// 2026-12 实测：每个镜像站到底有没有这个目录（GET 首字节）
// 200/206 有；401 有但要登录（浏览器能开）；404 没有；'ERR' 连不上/被限流；undefined 没测
const PKG_AVAIL = {
  aliyun: {
    mysql: 200, 'docker-ce': 200, kubernetes: 200, mariadb: 200, openresty: 200, mongodb: 200,
    postgresql: 200, pypi: 200, zabbix: 200, jenkins: 200, 'nodejs-release': 200, 'gitlab-ce': 200,
    grafana: 200, epel: 200, centos: 200, ubuntu: 200, debian: 200, rockylinux: 200, git: 200,
    alpine: 200, nginx: 404, redis: 404, helm: 404, prometheus: 404, elasticsearch: 404, kibana: 404,
    logstash: 404, beats: 404, rabbitmq: 404, maven: 'ERR'
  },
  tencent: {
    openresty: 200, mysql: 206, mariadb: 206, mongodb: 200, postgresql: 206, kubernetes: 206,
    'nodejs-release': 200, pypi: 200, 'gitlab-ce': 200, jenkins: 200, grafana: 200, zabbix: 200,
    epel: 200, centos: 206, ubuntu: 206, debian: 206, alpine: 206, maven: 206,
    nginx: 404, redis: 404, helm: 404, prometheus: 404, elasticsearch: 404, kibana: 404,
    logstash: 404, beats: 404, rabbitmq: 404, rockylinux: 404, git: 404, 'docker-ce': 'ERR'
  },
  huawei: {
    nginx: 200, openresty: 200, mysql: 200, mariadb: 200, redis: 200, mongodb: 200, postgresql: 200,
    'docker-ce': 200, kubernetes: 200, helm: 200, 'nodejs-release': 401, pypi: 200, 'gitlab-ce': 200,
    jenkins: 200, prometheus: 200, grafana: 200, zabbix: 200, elasticsearch: 200, kibana: 200,
    logstash: 200, beats: 200, rabbitmq: 200, epel: 200, centos: 200, ubuntu: 200, debian: 200,
    rockylinux: 200, alpine: 200, maven: 200, git: 200
  },
  tuna: {
    mysql: 200, mariadb: 200, mongodb: 200, 'docker-ce': 200, kubernetes: 200, 'nodejs-release': 200,
    pypi: 200, 'gitlab-ce': 200, jenkins: 200, grafana: 200, zabbix: 200, epel: 200, centos: 200,
    ubuntu: 200, debian: 200, alpine: 200, git: 200, nginx: 404, redis: 404, helm: 404,
    prometheus: 404, elasticsearch: 404, kibana: 404, logstash: 404, beats: 404, rabbitmq: 404,
    rockylinux: 404, maven: 404, openresty: 403
  }
};

// 有目录但浏览器打开会 401（要登录），照样给链接
const PKG_AVAIL_OK = new Set([200, 206, 401, 403]);

// 运维常用软件/脚本：path 是镜像站下的目录名，pkg 是包名，gh 是上游仓库
const PKG_CATALOG = [
  { name: 'Nginx', keys: ['nginx', '反向代理'], path: 'nginx', pkg: { yum: 'nginx', apt: 'nginx', docker: 'nginx' }, gh: 'nginx/nginx', desc: 'Web 服务器 / 反向代理 / 负载均衡' },
  { name: 'OpenResty', keys: ['openresty', 'lua'], path: 'openresty', pkg: { yum: 'openresty', docker: 'openresty/openresty' }, gh: 'openresty/openresty', desc: 'Nginx + Lua，做网关和限流' },
  { name: 'MySQL', keys: ['mysql', '数据库'], path: 'mysql', pkg: { yum: 'mysql-server', apt: 'mysql-server', docker: 'mysql' }, gh: 'mysql/mysql-server', desc: '关系型数据库' },
  { name: 'MariaDB', keys: ['mariadb'], path: 'mariadb', pkg: { yum: 'mariadb-server', apt: 'mariadb-server', docker: 'mariadb' }, gh: 'MariaDB/server', desc: 'MySQL 分支' },
  { name: 'Redis', keys: ['redis', '缓存'], path: 'redis', pkg: { yum: 'redis', apt: 'redis-server', docker: 'redis' }, gh: 'redis/redis', desc: '内存缓存 / 分布式锁' },
  { name: 'MongoDB', keys: ['mongodb', 'mongo'], path: 'mongodb', pkg: { yum: 'mongodb-org', docker: 'mongo' }, gh: 'mongodb/mongo', desc: '文档数据库' },
  { name: 'PostgreSQL', keys: ['postgres', 'pgsql'], path: 'postgresql', pkg: { yum: 'postgresql-server', apt: 'postgresql', docker: 'postgres' }, gh: 'postgres/postgres', desc: '关系型数据库' },
  { name: 'Docker CE', keys: ['docker', '容器'], path: 'docker-ce', pkg: { yum: 'docker-ce', apt: 'docker-ce' }, gh: 'moby/moby', desc: '容器引擎（离线包 / yum 源）' },
  { name: 'Kubernetes', keys: ['k8s', 'kubernetes', 'kubectl', 'kubeadm'], path: 'kubernetes', pkg: { yum: 'kubelet kubeadm kubectl', apt: 'kubelet kubeadm kubectl' }, gh: 'kubernetes/kubernetes', desc: '容器编排（rpm/deb 离线包）' },
  { name: 'Helm', keys: ['helm'], path: 'helm', gh: 'helm/helm', desc: 'K8s 包管理' },
  { name: 'containerd', keys: ['containerd'], path: 'docker-ce', pkg: { yum: 'containerd.io', apt: 'containerd.io' }, gh: 'containerd/containerd', desc: '容器运行时' },
  { name: 'Node.js', keys: ['node', 'nodejs', 'npm'], path: 'nodejs-release', pkg: { yum: 'nodejs', apt: 'nodejs', docker: 'node' }, gh: 'nodejs/node', desc: 'Node 运行时（含 npm）' },
  { name: 'Python / pip 源', keys: ['python', 'pip', 'pypi'], path: 'pypi', pkg: { yum: 'python3', apt: 'python3' }, gh: 'python/cpython', desc: 'pip 国内源，装 ansible 等' },
  { name: 'OpenJDK', keys: ['java', 'jdk', 'openjdk'], pkg: { yum: 'java-17-openjdk', apt: 'openjdk-17-jdk' }, gh: 'openjdk/jdk', desc: 'Java 运行时（跑 Jenkins / ES）' },
  { name: 'Git', keys: ['git'], pkg: { yum: 'git', apt: 'git' }, gh: 'git/git', desc: '版本控制' },
  { name: 'GitLab CE', keys: ['gitlab'], path: 'gitlab-ce', gh: 'gitlabhq/gitlabhq', desc: '自建代码托管' },
  { name: 'Jenkins', keys: ['jenkins', 'ci'], path: 'jenkins', pkg: { yum: 'jenkins', docker: 'jenkins/jenkins' }, gh: 'jenkinsci/jenkins', desc: 'CI/CD' },
  { name: 'Ansible', keys: ['ansible', '自动化'], path: 'pypi', pkg: { yum: 'ansible', apt: 'ansible' }, gh: 'ansible/ansible', desc: '批量配置管理' },
  { name: 'Terraform', keys: ['terraform'], gh: 'hashicorp/terraform', desc: '基础设施即代码' },
  { name: 'Prometheus', keys: ['prometheus', '监控'], path: 'prometheus', docker: 'prom/prometheus', gh: 'prometheus/prometheus', desc: '指标采集与告警' },
  { name: 'Grafana', keys: ['grafana', '看板'], path: 'grafana', pkg: { yum: 'grafana', docker: 'grafana/grafana' }, gh: 'grafana/grafana', desc: '监控大屏' },
  { name: 'Zabbix', keys: ['zabbix'], path: 'zabbix', pkg: { yum: 'zabbix-server-mysql' }, gh: 'zabbix/zabbix', desc: '传统监控（你简历里的那个）' },
  { name: 'Elasticsearch', keys: ['elasticsearch', 'es', 'elk'], path: 'elasticsearch', pkg: { yum: 'elasticsearch', docker: 'elasticsearch' }, gh: 'elastic/elasticsearch', desc: '日志检索' },
  { name: 'Kibana', keys: ['kibana'], path: 'kibana', gh: 'elastic/kibana', desc: 'ES 可视化' },
  { name: 'Logstash', keys: ['logstash'], path: 'logstash', gh: 'elastic/logstash', desc: '日志采集管道' },
  { name: 'Filebeat', keys: ['filebeat', 'beats'], path: 'beats', gh: 'elastic/beats', desc: '轻量日志采集' },
  { name: 'Keepalived', keys: ['keepalived', 'vip', '高可用'], pkg: { yum: 'keepalived', apt: 'keepalived' }, gh: 'acassen/keepalived', desc: 'VIP 漂移 / 高可用' },
  { name: 'HAProxy', keys: ['haproxy'], pkg: { yum: 'haproxy', apt: 'haproxy' }, gh: 'haproxy/haproxy', desc: '四层/七层负载均衡' },
  { name: 'LVS / ipvsadm', keys: ['lvs', 'ipvs', 'ipvsadm'], pkg: { yum: 'ipvsadm', apt: 'ipvsadm' }, desc: '四层负载均衡内核模块' },
  { name: 'tcpdump', keys: ['tcpdump', '抓包'], pkg: { yum: 'tcpdump', apt: 'tcpdump' }, gh: 'the-tcpdump-group/tcpdump', desc: '抓包排查网络' },
  { name: 'htop / iftop / iotop', keys: ['htop', 'iftop', 'iotop'], pkg: { yum: 'htop iftop iotop', apt: 'htop iftop iotop' }, desc: '进程 / 网络 / 磁盘实时观察' },
  { name: 'sysstat (sar/iostat)', keys: ['sysstat', 'sar', 'iostat', '性能'], pkg: { yum: 'sysstat', apt: 'sysstat' }, desc: '性能历史数据' },
  { name: 'nmap', keys: ['nmap', '端口扫描'], pkg: { yum: 'nmap', apt: 'nmap' }, gh: 'nmap/nmap', desc: '端口与主机探测' },
  { name: 'fail2ban', keys: ['fail2ban', '加固', '防爆破'], pkg: { yum: 'fail2ban', apt: 'fail2ban' }, gh: 'fail2ban/fail2ban', desc: '防 SSH 爆破' },
  { name: 'rsync', keys: ['rsync', '同步'], pkg: { yum: 'rsync', apt: 'rsync' }, gh: 'RsyncProject/rsync', desc: '增量同步 / 备份' },
  { name: 'NFS', keys: ['nfs', '共享存储'], pkg: { yum: 'nfs-utils', apt: 'nfs-kernel-server' }, desc: '网络文件系统' },
  { name: 'Samba', keys: ['samba', 'smb'], pkg: { yum: 'samba', apt: 'samba' }, desc: 'Windows 文件共享' },
  { name: 'vsftpd', keys: ['ftp', 'vsftpd'], pkg: { yum: 'vsftpd', apt: 'vsftpd' }, desc: 'FTP 服务' },
  { name: 'Squid', keys: ['squid', '代理'], pkg: { yum: 'squid', apt: 'squid' }, desc: '正向代理' },
  { name: 'OpenVPN', keys: ['openvpn'], pkg: { yum: 'openvpn', apt: 'openvpn' }, gh: 'OpenVPN/openvpn', desc: '远程接入' },
  { name: 'WireGuard', keys: ['wireguard', 'wg'], pkg: { yum: 'wireguard-tools', apt: 'wireguard' }, desc: '轻量 VPN' },
  { name: 'RabbitMQ', keys: ['rabbitmq', 'mq'], path: 'rabbitmq', docker: 'rabbitmq', gh: 'rabbitmq/rabbitmq-server', desc: '消息队列' },
  { name: 'Kafka', keys: ['kafka'], gh: 'apache/kafka', desc: '日志/消息流' },
  { name: 'ZooKeeper', keys: ['zookeeper', 'zk'], gh: 'apache/zookeeper', desc: '分布式协调' },
  { name: 'Harbor', keys: ['harbor', '镜像仓库'], gh: 'goharbor/harbor', desc: '私有镜像仓库' },
  { name: 'K3s', keys: ['k3s'], gh: 'k3s-io/k3s', desc: '轻量 K8s，单机练手' },
  { name: 'minikube', keys: ['minikube'], gh: 'kubernetes/minikube', desc: '本机起 K8s 环境' },
  { name: 'Consul', keys: ['consul', '服务发现'], gh: 'hashicorp/consul', desc: '服务发现 / 配置中心' },
  { name: 'Vault', keys: ['vault', '密钥'], gh: 'hashicorp/vault', desc: '密钥管理' },
  { name: 'JumpServer', keys: ['jumpserver', '堡垒机'], gh: 'jumpserver/jumpserver', desc: '开源堡垒机' },
  { name: 'Jq', keys: ['jq', 'json'], pkg: { yum: 'jq', apt: 'jq' }, gh: 'jqlang/jq', desc: '命令行处理 JSON' },
  { name: 'Vim', keys: ['vim'], pkg: { yum: 'vim', apt: 'vim' }, gh: 'vim/vim', desc: '编辑器' },
  { name: 'tmux', keys: ['tmux'], pkg: { yum: 'tmux', apt: 'tmux' }, gh: 'tmux/tmux', desc: '终端复用（断线不丢）' },
  { name: 'EPEL 源', keys: ['epel'], path: 'epel', desc: 'CentOS 扩展包源' },
  { name: 'CentOS 源', keys: ['centos'], path: 'centos', desc: 'CentOS 全版本仓库' },
  { name: 'Ubuntu 源', keys: ['ubuntu'], path: 'ubuntu', desc: 'Ubuntu 全版本仓库' },
  { name: 'Debian 源', keys: ['debian'], path: 'debian', desc: 'Debian 仓库' },
  { name: 'Rocky Linux 源', keys: ['rocky', 'rockylinux'], path: 'rockylinux', desc: 'CentOS 替代发行版' },
  { name: 'Alpine 源', keys: ['alpine'], path: 'alpine', desc: '容器常用基础镜像源' },
  { name: 'Maven 源', keys: ['maven'], path: 'maven', desc: 'Java 依赖仓库' },
  { name: 'Gradle 源', keys: ['gradle'], path: 'gradle', desc: 'Java 构建' }
];

const probeCache = new Map();

function pkgRoot() {
  const cfg = getConfig();
  return path.resolve(cfg.pkgDir || DEFAULT_CONFIG.pkgDir);
}

async function ensurePkgDir() {
  const dir = pkgRoot();
  await fsp.mkdir(dir, { recursive: true });
  return dir;
}

function pkgSafeName(raw) {
  return path.basename(String(raw || ''))
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .trim()
    .slice(0, 180);
}

async function uniquePkgPath(dir, name) {
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length);
  let target = path.join(dir, name);
  let index = 1;
  while (fs.existsSync(target)) {
    target = path.join(dir, `${base}(${index})${ext}`);
    index += 1;
  }
  return target;
}

async function scanPkgFiles(query = '') {
  const dir = pkgRoot();
  const q = String(query || '').toLowerCase().trim();
  const out = [];
  async function walk(current, depth) {
    let entries = [];
    try {
      entries = await fsp.readdir(current, { withFileTypes: true });
    } catch (error) {
      return;
    }
    for (const entry of entries) {
      if (out.length >= 600) return;
      const abs = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (depth < 3) await walk(abs, depth + 1);
        continue;
      }
      let stat;
      try {
        stat = await fsp.stat(abs);
      } catch (error) {
        continue;
      }
      if (q && !entry.name.toLowerCase().includes(q)) continue;
      out.push({
        name: entry.name,
        rel: path.relative(dir, abs).split(path.sep).join('/'),
        size: stat.size,
        mtime: stat.mtime.toISOString(),
        ext: path.extname(entry.name).toLowerCase().slice(1)
      });
    }
  }
  await walk(dir, 0);
  out.sort((a, b) => String(b.mtime).localeCompare(String(a.mtime)));
  return out;
}

async function probeUrl(url) {
  const cached = probeCache.get(url);
  if (cached && Date.now() - cached.at < 10 * 60 * 1000) return cached.ok;
  let ok = false;
  try {
    const res = await netFetch(url, {
      method: 'HEAD',
      timeout: 6000,
      headers: { 'user-agent': 'Mozilla/5.0 ops-interview-agent' }
    });
    ok = res.status < 400;
    if (!ok && res.status === 405) {
      const get = await netFetch(url, { timeout: 7000, headers: { 'user-agent': 'Mozilla/5.0 ops-interview-agent' } });
      ok = get.status < 400;
    }
  } catch (error) {
    ok = false;
  }
  probeCache.set(url, { ok, at: Date.now() });
  return ok;
}

function pkgMirrorLinks(entry) {
  const links = [];
  for (const mirror of PKG_MIRRORS) {
    const slug = (entry.paths && entry.paths[mirror.id]) || entry.path || '';
    if (!slug) continue;
    const table = PKG_AVAIL[mirror.id] || {};
    const status = table[slug];
    const ok = status === undefined ? null : PKG_AVAIL_OK.has(status);
    if (ok === false) {
      // 这个镜像站确实没这个目录：给首页，别给一个 404 的深链
      links.push({ id: mirror.id, site: `${mirror.name}·站内找`, url: `${mirror.base}/`, ok: false, home: true });
      continue;
    }
    links.push({ id: mirror.id, site: mirror.name, url: `${mirror.base}/${slug}/`, ok, status: status ?? null });
  }
  // 目录顺序：确认有的排前面，但保留 阿里云/腾讯云 这两个用户最常用的往前靠
  return links.sort((a, b) => {
    const rank = (link) => (link.ok ? 0 : link.ok === null ? 1 : 2) * 10 + (link.id === 'aliyun' ? 0 : link.id === 'tencent' ? 1 : 2);
    return rank(a) - rank(b);
  });
}

// 可以直接点进去下载的地方（官方下载页 / 二进制目录），按目录条目名索引
const PKG_DL = {
  Nginx: [{ name: '官方源码包', url: 'https://nginx.org/download/' }],
  OpenResty: [{ name: '官方下载页', url: 'https://openresty.org/cn/download.html' }],
  MySQL: [{ name: '官方下载页', url: 'https://dev.mysql.com/downloads/mysql/' }],
  Redis: [{ name: '源码 releases', url: 'https://download.redis.io/releases/' }],
  'Docker CE': [{ name: '静态二进制', url: 'https://download.docker.com/linux/static/stable/x86_64/' }],
  Kubernetes: [{ name: '官方二进制目录', url: 'https://dl.k8s.io/release/' }],
  Helm: [{ name: '官方二进制', url: 'https://get.helm.sh/' }],
  'Node.js': [{ name: '官方版本目录', url: 'https://nodejs.org/dist/' }],
  'Python / pip 源': [{ name: '阿里云 PyPI', url: 'https://mirrors.aliyun.com/pypi/simple/' }],
  Prometheus: [{ name: '官方下载页', url: 'https://prometheus.io/download/' }],
  Grafana: [{ name: '官方二进制', url: 'https://dl.grafana.com/oss/release/' }],
  Zabbix: [{ name: '官方下载页', url: 'https://www.zabbix.com/download' }],
  Elasticsearch: [{ name: '官方下载页', url: 'https://www.elastic.co/cn/downloads/elasticsearch' }],
  tcpdump: [{ name: '官方源码包', url: 'https://www.tcpdump.org/release/' }],
  Keepalived: [{ name: '官方下载页', url: 'https://www.keepalived.org/download.html' }],
  Harbor: [{ name: '离线安装包', url: 'https://github.com/goharbor/harbor/releases' }],
  K3s: [{ name: '安装脚本', url: 'https://get.k3s.io/' }],
  'LVS / ipvsadm': [{ name: 'ipvsadm 源码', url: 'https://mirrors.huaweicloud.com/ipvsadm/' }]
};

function pkgDownloads(entry) {
  const out = (PKG_DL[entry.name] || []).slice();
  if (entry.gh) out.push({ name: 'GitHub Releases', url: `https://github.com/${entry.gh}/releases` });
  return out;
}

function pkgCommands(entry) {
  const cmds = [];
  const pkg = entry.pkg || {};
  if (pkg.yum) cmds.push({ label: 'yum 安装', cmd: `yum install -y ${pkg.yum}` });
  if (pkg.apt) cmds.push({ label: 'apt 安装', cmd: `apt install -y ${pkg.apt}` });
  if (pkg.docker) cmds.push({ label: 'Docker 拉取', cmd: `docker pull ${pkg.docker}` });
  if (entry.gh) cmds.push({ label: '源码编译', cmd: `git clone https://github.com/${entry.gh}.git` });
  return cmds;
}

async function searchGithub(keyword) {
  try {
    const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(keyword)}&sort=stars&order=desc&per_page=6`;
    const res = await netFetch(url, {
      timeout: 9000,
      headers: { 'user-agent': 'ops-interview-agent', accept: 'application/vnd.github+json' }
    });
    if (!res.ok) return { items: [], error: `GitHub 返回 ${res.status}` };
    const data = await res.json();
    return {
      items: (data.items || []).map((repo) => ({
        name: repo.full_name,
        url: repo.html_url,
        stars: repo.stargazers_count,
        desc: String(repo.description || '').slice(0, 120),
        lang: repo.language || ''
      })),
      error: ''
    };
  } catch (error) {
    return { items: [], error: `GitHub 连不上：${error.message}` };
  }
}

async function handlePkgMeta(req, res, url) {
  const dir = pkgRoot();
  let exists = false;
  try {
    exists = fs.statSync(dir).isDirectory();
  } catch (error) {
    exists = false;
  }
  if (!exists) {
    // 第一次打开就把目录建好，拖文件进来不会扑空
    try {
      await ensurePkgDir();
      exists = true;
    } catch (error) {
      exists = false;
    }
  }
  const files = exists ? await scanPkgFiles(url.searchParams.get('q') || '') : [];
  sendJSON(res, 200, {
    dir,
    exists,
    count: files.length,
    bytes: files.reduce((sum, f) => sum + f.size, 0),
    files: files.slice(0, 300)
  });
}

async function handlePkgSearch(req, res, body) {
  const query = String(body.query || '').trim();
  if (!query) return sendJSON(res, 400, { error: '给个软件名或关键词，例如 nginx、redis、k8s、tcpdump' });
  const ql = query.toLowerCase();
  const matched = PKG_CATALOG.filter((entry) => {
    if (entry.name.toLowerCase().includes(ql)) return true;
    if ((entry.keys || []).some((key) => key.toLowerCase().includes(ql) || ql.includes(key.toLowerCase()))) return true;
    return false;
  }).slice(0, 6);

  const items = [];
  for (const entry of matched) {
    const links = pkgMirrorLinks(entry);
    const usable = links.filter((link) => link.ok);
    items.push({
      name: entry.name,
      desc: entry.desc,
      path: entry.path || '',
      gh: entry.gh ? `https://github.com/${entry.gh}` : '',
      links,
      downloads: pkgDownloads(entry),
      best: (usable[0] || links[0] || {}).url || '',
      commands: pkgCommands(entry)
    });
  }

  // 目录里没有现成条目时，直接按名字在三家云镜像试目录（华为云收录最全）
  if (!items.length) {
    const slug = ql.replace(/\s+/g, '-').replace(/[^a-z0-9._-]/g, '');
    if (slug) {
      const guess = ['huawei', 'aliyun', 'tencent']
        .map((id) => PKG_MIRRORS.find((mirror) => mirror.id === id))
        .filter(Boolean)
        .map((mirror) => {
          const status = (PKG_AVAIL[mirror.id] || {})[slug];
          return {
            id: mirror.id,
            site: mirror.name,
            url: `${mirror.base}/${slug}/`,
            ok: status === undefined ? null : PKG_AVAIL_OK.has(status),
            status: status ?? null
          };
        });
      const probed = [];
      for (const link of guess) {
        if (link.ok === true) probed.push(link);
      }
      if (!probed.length) {
        // 静态表里没这个目录，现场问一次华为云（最全、最快）
        const huawei = guess.find((link) => link.id === 'huawei');
        if (huawei) {
          const alive = await probeUrl(huawei.url).catch(() => false);
          probed.push({ ...huawei, ok: alive, status: alive ? 200 : 404 });
          if (!alive) {
            const aliyun = guess.find((link) => link.id === 'aliyun');
            if (aliyun) {
              const ok = await probeUrl(aliyun.url).catch(() => false);
              probed.push({ ...aliyun, ok, status: ok ? 200 : 404 });
            }
          }
        }
      }
      const list = (probed.length ? probed : guess).concat(
        guess.filter((link) => !probed.some((item2) => item2.id === link.id))
      );
      items.push({
        name: query,
        desc: probed.length ? '目录里没收录，但镜像站有这个目录' : '目录里没收录，下面是各镜像站同名目录的猜测地址',
        path: slug,
        gh: '',
        links: list,
        downloads: [],
        best: (list.find((link) => link.ok) || list[0]).url,
        commands: []
      });
    }
  }

  const local = await scanPkgFiles(query).catch(() => []);
  const gh = await searchGithub(query);
  const encoded = encodeURIComponent(query);
  sendJSON(res, 200, {
    ok: true,
    query,
    dir: pkgRoot(),
    items,
    local,
    github: gh.items,
    githubError: gh.error,
    links: [
      { name: '阿里云镜像站', url: 'https://developer.aliyun.com/mirror/' },
      { name: '腾讯云软件源', url: 'https://mirrors.cloud.tencent.com/' },
      { name: '华为云镜像', url: 'https://mirrors.huaweicloud.com/' },
      { name: '清华 TUNA', url: 'https://mirrors.tuna.tsinghua.edu.cn/' },
      { name: '中科大镜像', url: 'https://mirrors.ustc.edu.cn/' },
      { name: 'GitHub 仓库搜索', url: `https://github.com/search?q=${encoded}&type=repositories` },
      { name: 'GitHub 代码搜索', url: `https://github.com/search?q=${encoded}&type=code` },
      { name: 'Gitee 搜索', url: `https://search.gitee.com/?skin=rec&type=repository&q=${encoded}` },
      { name: '阿里云开发者社区搜脚本', url: `https://developer.aliyun.com/search?q=${encoded}` }
    ]
  });
}

async function handlePkgUpload(req, res, url) {
  let name = pkgSafeName(url.searchParams.get('name'));
  if (!name) return sendJSON(res, 400, { error: '缺少文件名' });
  const declared = Number(req.headers['content-length']) || 0;
  if (declared > 2 * 1024 * 1024 * 1024) return sendJSON(res, 413, { error: '单个文件别超过 2 GB' });
  const dir = await ensurePkgDir();
  const target = await uniquePkgPath(dir, name);
  const tmp = `${target}.part`;
  let size = 0;
  try {
    await new Promise((resolve, reject) => {
      const ws = fs.createWriteStream(tmp);
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size > 2 * 1024 * 1024 * 1024) {
          reject(new Error('文件超过 2 GB'));
          req.destroy();
        }
      });
      req.on('error', reject);
      ws.on('error', reject);
      ws.on('finish', resolve);
      req.pipe(ws);
    });
    if (!size) {
      await fsp.unlink(tmp).catch(() => {});
      return sendJSON(res, 400, { error: '空文件，没上传成功' });
    }
    await fsp.rename(tmp, target);
    const stat = await fsp.stat(target);
    sendJSON(res, 200, {
      ok: true,
      name: path.basename(target),
      rel: path.relative(dir, target).split(path.sep).join('/'),
      size: stat.size,
      dir
    });
  } catch (error) {
    await fsp.unlink(tmp).catch(() => {});
    appendLog(`[pkg-upload] ${error.message}`);
    sendJSON(res, 500, { error: `上传失败：${error.message}` });
  }
}

async function handlePkgDelete(req, res, body) {
  const dir = pkgRoot();
  const rel = String(body.rel || body.name || '');
  const target = path.resolve(dir, rel);
  if (!target.startsWith(dir + path.sep)) return sendJSON(res, 403, { error: '不允许的路径' });
  try {
    await fsp.unlink(target);
    sendJSON(res, 200, { ok: true });
  } catch (error) {
    sendJSON(res, 404, { error: '文件不在了' });
  }
}

async function handlePkgFile(req, res, url) {
  const dir = pkgRoot();
  const rel = String(url.searchParams.get('rel') || url.searchParams.get('name') || '');
  const target = path.resolve(dir, rel);
  if (!target.startsWith(dir + path.sep)) return sendJSON(res, 403, { error: '不允许的路径' });
  let stat;
  try {
    stat = await fsp.stat(target);
  } catch (error) {
    return sendJSON(res, 404, { error: '文件不在了' });
  }
  res.writeHead(200, {
    'content-type': 'application/octet-stream',
    'content-length': stat.size,
    'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(target))}`
  });
  fs.createReadStream(target).pipe(res);
}

/* ---------------------------------------------------------------- 投递简历 */

const jobHunt = createJobs({
  chatOnce,
  parseJSONLoose,
  buildDocx,
  getConfig,
  sendJSON,
  readBody,
  appendLog,
  dataDir: DATA_DIR,
  resumeText
});

const jobLive = createLive({
  appendLog,
  dataDir: DATA_DIR,
  sendJSON,
  readBody
});

/* ---------------------------------------------------------------- 路由 */

const handler = async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
  const pathname = decodeURIComponent(url.pathname);

  try {
    // 公网隧道进来的请求先过访问码；本机 127.0.0.1 和同一 Wi-Fi 直连不看
    if (isExternalRequest(req) && !authOk(req) && pathname !== '/api/auth') {
      if (pathname.startsWith('/api/')) return sendJSON(res, 401, { error: '需要访问口令', needAuth: true });
      if (pathname !== '/login.html') {
        res.writeHead(302, { location: '/login.html' });
        return res.end();
      }
    }

    if (pathname.startsWith('/api/')) {
      const method = req.method || 'GET';

      if (pathname === '/api/auth' && method === 'GET') {
        return sendJSON(res, 200, { ok: authOk(req), external: isExternalRequest(req) });
      }

      if (pathname === '/api/auth' && method === 'POST') {
        const payload = await readBody(req).catch(() => ({}));
        const auth = mobileAuth();
        if (String(payload.code || '').trim() === auth.code) {
          res.writeHead(200, {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'no-store',
            'set-cookie': `oa_auth=${auth.token}; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax`
          });
          return res.end(JSON.stringify({ ok: true }));
        }
        return sendJSON(res, 403, { error: '口令不对，看电脑上 data\\访问码.txt' });
      }

      if (pathname.startsWith('/api/jobs')) {
        if (await jobHunt.route(pathname, method, req, res)) return;
      }

      if (pathname.startsWith('/api/live')) {
        if (await jobLive.route(pathname, method, req, res)) return;
      }

      if (pathname === '/api/state' && method === 'GET') {
        const data = bank();
        const progress = getProgress();
        const answered = Object.keys(progress.questions || {}).length;
        return sendJSON(res, 200, {
          config: publicConfig(),
          summary: { total: data.total, domainCount: data.domainCount, chapters: data.domains.map((d) => ({ name: d.name, count: d.items.length })) },
          progress: { answered, questions: progress.questions, sessions: (progress.sessions || []).slice(0, 10), updatedAt: progress.updatedAt }
        });
      }

      if (pathname === '/api/config' && method === 'POST') {
        const body = await readBody(req);
        const cfg = getConfig();
        // 手机端设置页的表单如果没加载出来，提交上来的是一串空字符串。
        // 这里兜一层：空值不覆盖已经填好的地址/模型/目录，避免一次误保存把配置清空。
        const keepFilled = (val, old) => {
          const o = String(old ?? '').trim();
          const v = String(val === undefined || val === null ? o : val).trim();
          return (v === '' && o !== '') ? o : v;
        };
        const next = {
          baseURL: keepFilled(body.baseURL, cfg.baseURL),
          model: keepFilled(body.model, cfg.model),
          temperature: Math.max(0, Math.min(1.5, Number(body.temperature ?? cfg.temperature) || 0)),
          thinking: ['on', 'off'].includes(body.thinking) ? body.thinking : cfg.thinking,
          extraBody: String(body.extraBody ?? cfg.extraBody ?? ''),
          videoRoot: keepFilled(body.videoRoot, cfg.videoRoot),
          pkgDir: keepFilled(body.pkgDir, cfg.pkgDir) || cfg.pkgDir,
          notesRoot: keepFilled(body.notesRoot, cfg.notesRoot),
          outputDir: keepFilled(body.outputDir, cfg.outputDir),
          asrPreset: String(body.asrPreset ?? cfg.asrPreset).trim() || 'siliconflow',
          asrBaseURL: keepFilled(body.asrBaseURL, cfg.asrBaseURL),
          asrModel: keepFilled(body.asrModel, cfg.asrModel),
          ttsRate: String(body.ttsRate ?? cfg.ttsRate ?? '1'),
          ttsVoice: String(body.ttsVoice ?? cfg.ttsVoice ?? 'baidu').trim() || 'baidu',
          callAutoTurn: ['on', 'off'].includes(body.callAutoTurn) ? body.callAutoTurn : cfg.callAutoTurn,
          asrKey: body.asrKey === undefined || body.asrKey === '' ? cfg.asrKey : String(body.asrKey).trim(),
          apiKey: body.apiKey === undefined || body.apiKey === '' ? cfg.apiKey : String(body.apiKey).trim()
        };
        if (body.clearKey) next.apiKey = '';
        if (body.clearAsrKey) next.asrKey = '';
        // 真要清空路径/模型，走这个显式开关
        if (body.clearPaths) {
          if (body.baseURL === '') next.baseURL = '';
          if (body.model === '') next.model = '';
          if (body.videoRoot === '') next.videoRoot = '';
          if (body.notesRoot === '') next.notesRoot = '';
        }
        await writeJSON(CONFIG_FILE, next);
        return sendJSON(res, 200, { ok: true, config: publicConfig() });
      }

      if (pathname === '/api/config/test' && method === 'POST') return handleTest(req, res);
      if (pathname === '/api/diagnose' && method === 'POST') return handleDiagnose(req, res);

      if (pathname === '/api/logs' && method === 'GET') {
        let text = '';
        try {
          text = fs.readFileSync(path.join(DATA_DIR, 'error.log'), 'utf8');
        } catch (error) {
          text = '';
        }
        const lines = text.split('\n').map((line) => line.trim()).filter(Boolean).slice(-30);
        return sendJSON(res, 200, { lines });
      }
      if (pathname === '/api/bank' && method === 'GET') return sendJSON(res, 200, bank());

      // 我的笔记（《Linux笔记.pdf》按日期切好的段）：列表只给元数据，点开哪天再取正文
      if (pathname === '/api/notesbook' && method === 'GET') {
        const book = readNotesBook();
        if (!book) return sendJSON(res, 200, { ok: false, error: '还没导入笔记，先跑一次 scripts\\parse-notes.py' });
        return sendJSON(res, 200, {
          ok: true,
          source: book.source,
          totalPages: book.totalPages,
          dayCount: book.dayCount,
          generatedAt: book.generatedAt,
          days: (book.days || []).map((d, i) => ({
            i,
            date: d.date,
            title: d.title,
            pageFrom: d.pageFrom,
            pageTo: d.pageTo,
            chars: d.chars
          }))
        });
      }
      const noteDay = pathname.match(/^\/api\/notesbook\/(\d+)$/);
      if (noteDay && method === 'GET') {
        const book = readNotesBook();
        const d = book && (book.days || [])[Number(noteDay[1])];
        if (!d) return sendJSON(res, 404, { ok: false, error: '没有这一天' });
        return sendJSON(res, 200, {
          ok: true, i: Number(noteDay[1]), date: d.date, title: d.title,
          pageFrom: d.pageFrom, pageTo: d.pageTo, chars: d.chars, paras: d.paras || []
        });
      }
      if (pathname === '/api/bank/search' && method === 'GET') {
        return sendJSON(
          res,
          200,
          searchBank(
            url.searchParams.get('q') || '',
            url.searchParams.get('mode') === 'exact' ? 'exact' : 'fuzzy',
            url.searchParams.get('chapter') || '',
            Math.max(1, Math.min(50, Number(url.searchParams.get('limit')) || 20))
          )
        );
      }
      if (pathname === '/api/bank/search-web' && method === 'POST') {
        const body = await readBody(req);
        const keyword = String(body.query || '').trim();
        if (!keyword) return sendJSON(res, 400, { error: '给个关键词' });
        if (searchingWeb) return sendJSON(res, 429, { error: '上一个补题还在跑，稍等' });
        searchingWeb = true;
        try {
          const result = await searchWebAndAdd(keyword, String(body.chapter || ''));
          return sendJSON(res, 200, result);
        } catch (error) {
          appendLog(`[search-web] ${error.message}`);
          return sendJSON(res, 502, { error: error.message, code: error.code || 'ERROR' });
        } finally {
          searchingWeb = false;
        }
      }
      if (pathname === '/api/checkin' && method === 'GET') return sendJSON(res, 200, checkinSummary());
      if (pathname === '/api/checkin' && method === 'POST') {
        const body = await readBody(req);
        const data = getCheckin();
        const key = dayKey();
        const day = data.days[key] || emptyDay();
        day.checked = true;
        day.checkedAt = new Date().toISOString();
        if (Number(body.minutes) > 0) day.minutes = (Number(day.minutes) || 0) + Number(body.minutes);
        if (body.note !== undefined) day.note = String(body.note || '').slice(0, 200);
        day.lastAt = new Date().toISOString();
        data.days[key] = day;
        await writeJSON(CHECKIN_FILE, data);
        return sendJSON(res, 200, checkinSummary());
      }
      if (pathname === '/api/net/test' && method === 'POST') return handleNetTest(req, res, await readBody(req));
      if (pathname === '/api/voice/minutes' && method === 'POST') return handleVoiceMinutes(req, res, await readBody(req));
      if (pathname === '/api/output/file' && method === 'GET') return handleOutputFile(req, res, url);
      if (pathname === '/api/net/lan' && method === 'GET') return handleNetLan(req, res);
      if (pathname === '/api/bank/meta' && method === 'GET') return sendJSON(res, 200, bankMeta());
      if (pathname === '/api/bank/update' && method === 'POST') return handleBankUpdate(req, res, await readBody(req));
      if (pathname === '/api/bank/import' && method === 'POST') return handleBankImport(req, res, await readBody(req));
      if (pathname === '/api/voice/asr' && method === 'POST') return handleASR(req, res);
      if (pathname === '/api/voice/tts' && method === 'GET') return handleTTS(req, res, url);
      if (pathname === '/api/voice/preset' && method === 'GET') return sendJSON(res, 200, { presets: ASR_PRESETS });
      if (pathname === '/api/chat' && method === 'POST') return handleChat(req, res, await readBody(req));
      if (pathname === '/api/grade' && method === 'POST') return handleGrade(req, res, await readBody(req));
      if (pathname === '/api/report' && method === 'POST') return handleReport(req, res, await readBody(req));
      if (pathname === '/api/output' && method === 'POST') return handleSaveOutput(req, res, await readBody(req));

      if (pathname === '/api/progress' && method === 'GET') return sendJSON(res, 200, getProgress());
      if (pathname === '/api/progress' && method === 'POST') {
        const body = await readBody(req);
        const progress = getProgress();
        Object.assign(progress, body.patch || {});
        await saveProgress(progress);
        return sendJSON(res, 200, { ok: true });
      }

      if (pathname === '/api/videos/local' && method === 'GET') {
        const cfg = getConfig();
        const root = cfg.videoRoot;
        let exists = false;
        try {
          exists = fs.statSync(root).isDirectory();
        } catch (error) {
          exists = false;
        }
        const scanned = exists
          ? await scanVideos(root)
          : { items: [], tree: { name: '', rel: '', count: 0, dirs: [], files: [] }, count: 0 };
        return sendJSON(res, 200, {
          root,
          exists,
          items: scanned.items,
          tree: scanned.tree,
          count: scanned.count
        });
      }

      if (pathname === '/api/videos/hint' && method === 'GET') {
        return sendJSON(res, 200, { builtin: BUILTIN_VIDEOS });
      }

      if (pathname === '/api/videos/search' && method === 'GET') {
        const keyword = (url.searchParams.get('q') || '').trim();
        if (!keyword) return sendJSON(res, 400, { error: '给个关键词' });
        const bili = await searchBilibili(keyword);
        const encoded = encodeURIComponent(keyword);
        return sendJSON(res, 200, {
          keyword,
          items: bili.items,
          reason: bili.reason,
          builtin: BUILTIN_VIDEOS.filter((v) => v.title.includes(keyword) || v.tag.includes(keyword)),
          links: [
            { name: 'B站搜索', url: `https://search.bilibili.com/all?keyword=${encoded}` },
            { name: '抖音搜索', url: `https://www.douyin.com/search/${encoded}` },
            { name: 'YouTube 搜索', url: `https://www.youtube.com/results?search_query=${encoded}` },
            { name: '百度搜索', url: `https://www.baidu.com/s?wd=${encoded}%20%E8%A7%86%E9%A2%91` }
          ]
        });
      }

      if (pathname === '/api/media' && method === 'GET') {
        const rel = url.searchParams.get('rel') || '';
        return streamMedia(req, res, rel);
      }

      if (pathname === '/api/video/subtitle' && method === 'POST') return handleVideoSubtitle(req, res, await readBody(req));
      if (pathname === '/api/video/notes' && method === 'GET') return handleVideoNotesGet(req, res, url);
      if (pathname === '/api/video/notes/add' && method === 'POST') return handleVideoNoteAdd(req, res, await readBody(req));
      if (pathname === '/api/video/notes/highlight' && method === 'POST') return handleVideoHighlight(req, res, await readBody(req));
      if (pathname === '/api/video/notes/docx' && method === 'POST') return handleVideoNoteDocx(req, res, await readBody(req));

      if (pathname === '/api/pkg/meta' && method === 'GET') return handlePkgMeta(req, res, url);
      if (pathname === '/api/pkg/search' && method === 'POST') return handlePkgSearch(req, res, await readBody(req));
      if (pathname === '/api/pkg/upload' && method === 'POST') return handlePkgUpload(req, res, url);
      if (pathname === '/api/pkg/delete' && method === 'POST') return handlePkgDelete(req, res, await readBody(req));
      if (pathname === '/api/pkg/file' && method === 'GET') return handlePkgFile(req, res, url);

      return sendJSON(res, 404, { error: '接口不存在' });
    }

    return serveStatic(req, res, pathname);
  } catch (error) {
    console.error('[server]', error);
    if (!res.headersSent) sendJSON(res, 500, { error: error.message });
    else res.end();
  }
};

const server = http.createServer(handler);

/**
 * HTTPS 端口：浏览器只在「安全上下文」（https 或 localhost）里给麦克风，
 * 手机用 http://局域网IP 打开时 navigator.mediaDevices 直接不存在 → 实时通话没声。
 * 所以同一条路由再挂一个 https 监听，证书是自签的（data/certs），App 里放行即可。
 */
const CERT_DIR = path.join(DATA_DIR, 'certs');
const CERT_FILE = path.join(CERT_DIR, 'server.crt');
const KEY_FILE = path.join(CERT_DIR, 'server.key');
let secureServer = null;

function createSecureServer() {
  try {
    if (!fs.existsSync(CERT_FILE) || !fs.existsSync(KEY_FILE)) return null;
    const options = {
      key: fs.readFileSync(KEY_FILE),
      cert: fs.readFileSync(CERT_FILE)
    };
    return https.createServer(options, handler);
  } catch (error) {
    console.error('[https] 证书读取失败，跳过 https：', error.message);
    return null;
  }
}

function start(port, attempt = 0) {
  server.once('error', (error) => {
    if (error.code === 'EADDRINUSE' && attempt < 10) {
      start(port + 1, attempt + 1);
      return;
    }
    // 这台机器不支持 IPv6 双栈时退回只监听 IPv4，别直接退出
    if (error.code === 'EAFNOSUPPORT' || error.code === 'EADDRNOTAVAIL' || error.code === 'EPROTO') {
      server.removeAllListeners('error');
      server.once('error', (err2) => {
        console.error('启动失败：', err2.message);
        process.exit(1);
      });
      server.listen(port, '0.0.0.0', () => {
        console.log('  运维面试 Agent 已启动（IPv6 不可用，只监听 IPv4）');
        console.log(`  本机：http://127.0.0.1:${port}`);
      });
      return;
    }
    console.error('启动失败：', error.message);
    process.exit(1);
  });
  // '::' 是双栈：同时接 IPv4 和 IPv6，家里有公网 IPv6 时手机在外网也能直连
  server.listen(port, '::', () => {
    const auth = mobileAuth();
    console.log('');
    console.log('  运维面试 Agent 已启动');
    console.log(`  本机：http://127.0.0.1:${port}`);
    const lan = [];
    const nets = os.networkInterfaces();
    Object.keys(nets).forEach((name) => {
      (nets[name] || []).forEach((item) => {
        if (item && item.family === 'IPv4' && !item.internal) lan.push(item.address);
      });
    });
    if (lan.length) {
      lan.forEach((ip) => console.log(`  手机（同一 Wi-Fi）：http://${ip}:${port}`));
    }
    console.log(`  在外面用：双击「手机访问.bat」开隧道，会给你一个 https 地址`);
    console.log(`  外部访问口令：${auth.code}（也写在 data\\访问码.txt）`);
    console.log(`  数据目录：${DATA_DIR}`);

    // https 同时起：手机端实时通话要麦克风，浏览器只在 https 下给
    secureServer = createSecureServer();
    if (secureServer) {
      // 固定 8443（和 App 里默认地址、README 一致）；被占用就往后顺延一个
      const baseHttps = Number(process.env.HTTPS_PORT) || 8443;
      const listenHttps = (hp, tries) => {
        secureServer.removeAllListeners('error');
        secureServer.once('error', (error) => {
          if (error.code === 'EADDRINUSE' && tries < 6) return listenHttps(hp + 1, tries + 1);
          console.error('[https] 启动失败：', error.message);
        });
        secureServer.listen(hp, '::', () => {
          const nets6 = os.networkInterfaces();
          console.log(`  手机（同一 Wi-Fi，能用麦克风）：https://${lan[0] || '127.0.0.1'}:${hp}`);
          lan.forEach((ip) => console.log(`                https://${ip}:${hp}`));
          const lan6 = [];
          Object.keys(nets6).forEach((name) => {
            (nets6[name] || []).forEach((item) => {
              const fam = String(item.family).replace('IPv', '');
              // 只挑全球单播地址（2 开头），跳过 fe80 链路本地和 ::1
              if (item && fam === '6' && !item.internal && /^2/.test(item.address)) lan6.push(item.address);
            });
          });
          if (lan6.length) {
            const pick = lan6.find((ip) => !/^(.*:){3}[0-9a-f]{1,4}:0?/.test(ip)) || lan6[0];
            console.log('  手机（任意网络，不走隧道，靠公网 IPv6 直连）：');
            lan6.forEach((ip) => console.log(`                https://[${ip}]:${hp}`));
            try {
              fs.writeFileSync(path.join(DATA_DIR, 'ipv6.txt'), `https://[${pick}]:${hp}\n`, 'utf8');
            } catch (error) { /* 写不进去不影响使用 */ }
          }
          console.log('');
        });
      };
      listenHttps(baseHttps, 0);
    } else {
      console.log('  （没找到 data\\certs 自签证书，https 未启动；手机实时通话会拿不到麦克风）');
      console.log('');
    }
  });
}

const portArg = Number(process.argv[2]) || Number(process.env.PORT) || 7788;
start(portArg);
