#!/usr/bin/env node
/**
 * 题库月度更新：抓 GitHub 公开题库 + 全网检索（CSDN/掘金/头条·抖音/360·必应·百度/小红书…）→ 去重 → 大模型整理成中文标准问答题 → 合并进 data/bank.json
 *
 * 用法：
 *   node scripts/update-bank.js --probe        只看源站是否可用、能解析出多少题
 *   node scripts/update-bank.js               正常更新（每月 1 日计划任务用这个）
 *   node scripts/update-bank.js --limit 25    这次最多新增 25 题
 *   node scripts/update-bank.js --web 12      全网检索（默认开，--web 0 关掉）
 *   node scripts/update-bank.js --nogithub    只搜全网，不抓 GitHub
 *   node scripts/update-bank.js --dry         只演练，不写 bank.json
 *   node scripts/update-bank.js --force       忽略源文件哈希缓存，强制重跑
 */
const net = require('node:net');
// 和 server.js 一样：IPv6 不通时自动回落到 IPv4，避免「fetch failed」直接失败
if (typeof net.setDefaultAutoSelectFamily === 'function') net.setDefaultAutoSelectFamily(true);
if (typeof net.setDefaultAutoSelectFamilyAttemptTimeout === 'function') net.setDefaultAutoSelectFamilyAttemptTimeout(1500);
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { netFetch } = require('./net-resilient');
const studyProfile = require('./study-profile');

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'data');
const BANK_FILE = path.join(DATA, 'bank.json');
const CONFIG_FILE = path.join(DATA, 'config.json');
const CACHE_DIR = path.join(DATA, 'cache');
const BACKUP_DIR = path.join(DATA, 'backup');
const UPDATES_FILE = path.join(DATA, 'bank-updates.json');
const LOG_FILE = path.join(DATA, 'update.log');
const web = require('./web-sources');

/** 题库只有四部分（按《面试题.pdf》分），新搜的题必须落到这四个里，绝不再自造章节 */
const PARTS = [
  '第一部分 Linux 阶段',
  '第二部分 OpenStack',
  '第三部分 K8S',
  '第四部分 项目与模拟面试'
];

/** 任何章节名/题干文本 → 四部分之一；命中不了关键词的一律进第一部分（新题排在所属部分最后） */
const PART_RULES = [
  {
    part: '第四部分 项目与模拟面试',
    kws: ['自我介绍', '简历', '项目经历', '离职', '职业规划', '优点', '缺点', '团队协作', '沟通', '反问',
      '为什么选择', '成就感', '加班', '压力', 'offer', '行为面试', '软技能']
  },
  {
    part: '第三部分 K8S',
    kws: ['k8s', 'kubernetes', 'kubectl', 'kubelet', 'kube-apiserver', 'kubeadm', 'pod', 'deployment', 'statefulset',
      'daemonset', 'replicaset', 'ingress', 'helm', 'etcd', 'cri', 'cni', 'docker', 'containerd', 'harbor',
      'namespace', 'istio', 'pvc', 'pv', 'configmap', 'secret', 'rbac', '探针', '灰度', '容器', '镜像', '调度',
      'service mesh', 'sidecar', 'operator', 'crd', 'argocd', 'gitops', 'openshift', '容器与 kubernetes']
  },
  {
    part: '第二部分 OpenStack',
    kws: ['openstack', 'nova', 'neutron', 'keystone', 'glance', 'cinder', 'swift', 'horizon', 'heat', 'kvm',
      'vmware', 'esxi', '虚拟化', '私有云', '公有云', '混合云', '云平台', '云主机', 'vpc', '容灾', 'iaas',
      '资源池', '配额', 'terraform', 'aws', 'azure', 'gcp', 'ec2', 'rto', 'rpo']
  },
  {
    part: '第一部分 Linux 阶段',
    kws: ['linux', 'shell', 'bash', 'nginx', 'tomcat', 'apache', 'lvs', 'keepalived', 'mysql', 'redis', 'memcache',
      'zabbix', 'prometheus', 'grafana', 'elk', 'ceph', 'nfs', 'dns', 'dhcp', 'ftp', 'tcp', 'http', 'iptables',
      'systemd', '内核', '监控', '告警', '日志', '数据库', '存储', '网络', '故障', '排查', '安全', 'jenkins',
      'gitlab', 'ansible', 'ci/cd', '备份', '负载均衡', '性能', '中间件', '排障', '磁盘', '内存', 'inode',
      'ebpf', 'oob', 'raid', 'lvm', 'awk', 'sed', 'cron', '内核参数']
  }
];

function pickPartName(text) {
  const t = String(text || '').toLowerCase();
  const direct = PARTS.find((p) => t.includes(p.toLowerCase()));
  if (direct) return direct;
  let best = '';
  let bestScore = 0;
  for (const rule of PART_RULES) {
    const score = rule.kws.reduce((s, k) => s + (t.includes(k) ? 1 : 0), 0);
    if (score > bestScore) { best = rule.part; bestScore = score; }
  }
  return best || PARTS[0];
}


const BASE = 'https://raw.githubusercontent.com/bregman-arie/devops-exercises/master/topics';
const JG = 'https://raw.githubusercontent.com/Snailclimb/JavaGuide/main/docs';
const SOURCES = [
  { id: 'linux', url: `${BASE}/linux/README.md`, chapter: '第一部分 Linux 阶段' },
  { id: 'dns', url: `${BASE}/dns/README.md`, chapter: '第一部分 Linux 阶段' },
  { id: 'kubernetes', url: `${BASE}/kubernetes/README.md`, chapter: '第三部分 K8S' },
  { id: 'containers', url: `${BASE}/containers/README.md`, chapter: '第三部分 K8S' },
  { id: 'openshift', url: `${BASE}/openshift/README.md`, chapter: '第三部分 K8S' },
  { id: 'ansible', url: `${BASE}/ansible/README.md`, chapter: '第一部分 Linux 阶段' },
  { id: 'cicd', url: `${BASE}/cicd/README.md`, chapter: '第一部分 Linux 阶段' },
  { id: 'shell', url: `${BASE}/shell/README.md`, chapter: '第一部分 Linux 阶段' },
  { id: 'argo', url: `${BASE}/argo/README.md`, chapter: '第一部分 Linux 阶段' },
  { id: 'terraform', url: `${BASE}/terraform/README.md`, chapter: '第二部分 OpenStack' },
  { id: 'aws', url: `${BASE}/aws/README.md`, chapter: '第二部分 OpenStack' },
  { id: 'azure', url: `${BASE}/azure/README.md`, chapter: '第二部分 OpenStack' },
  { id: 'gcp', url: `${BASE}/gcp/README.md`, chapter: '第二部分 OpenStack' },
  { id: 'grafana', url: `${BASE}/grafana/README.md`, chapter: '第一部分 Linux 阶段' },
  { id: 'security', url: `${BASE}/security/README.md`, chapter: '第一部分 Linux 阶段' },
  { id: 'jg-mysql', url: `${JG}/database/mysql/mysql-questions-01.md`, chapter: '第一部分 Linux 阶段' },
  { id: 'jg-redis', url: `${JG}/database/redis/redis-questions-02.md`, chapter: '第一部分 Linux 阶段' }
];

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const LIMIT = Number(opt('limit', 16));
const TREND = Number(opt('trend', 5));
const WEB = Number(opt('web', 12));
const PROBE = flag('probe');
const DRY = flag('dry');
const FORCE = flag('force');
const NO_GITHUB = flag('nogithub');
const NO_PLAT = flag('noplat');

function log(...parts) {
  const line = `[${new Date().toLocaleString('zh-CN')}] ${parts.join(' ')}`;
  console.log(line);
  try {
    fs.appendFileSync(LOG_FILE, line + '\n');
  } catch {}
}

const readJSON = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};

const writeJSON = (file, data) => {
  fsp.mkdir(path.dirname(file), { recursive: true }).then(() => {});
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
};

function decodeEntities(text) {
  return text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(b|i|strong|em|p|div|span|code|kbd|pre)[^>]*>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\r/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** 主解析：devops-exercises 的 <details><summary>问题</summary>答案</details> */
function parseDetails(markdown) {
  const out = [];
  const re = /<details>\s*<summary>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/gi;
  let m;
  while ((m = re.exec(markdown))) {
    const q = decodeEntities(m[1]).replace(/\s*\n\s*/g, ' ').trim();
    const a = decodeEntities(m[2]).replace(/^\s*<br>/i, '').trim();
    if (!q || q.length < 8) continue;
    out.push({ q, a });
  }
  return out;
}

/** 兜底解析：## 标题式问答（问题行以 ？ 结尾，下面段落是答案） */
function parseHeadings(markdown) {
  const lines = markdown.split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!/^#{3,4}\s+\S/.test(line)) continue;
    const q = line.replace(/^#+\s*/, '').trim();
    if (!/[?？]/.test(q) || q.length < 8) continue;
    const body = [];
    for (let j = i + 1; j < lines.length && j < i + 14; j++) {
      if (/^#{1,4}\s/.test(lines[j].trim())) break;
      body.push(lines[j]);
    }
    const a = decodeEntities(body.join('\n'));
    if (a.length > 20) out.push({ q, a });
  }
  return out;
}

function normalize(text) {
  return String(text)
    .toLowerCase()
    .replace(/[\s`'"“”‘’()（）[\]【】,，.。;；:：!！?？/\\|<>《》-]/g, '');
}

function trigrams(text) {
  const s = normalize(text);
  const set = new Set();
  if (s.length < 3) {
    set.add(s);
    return set;
  }
  for (let i = 0; i < s.length - 2; i++) set.add(s.slice(i, i + 3));
  return set;
}

function similarity(a, b) {
  const A = trigrams(a);
  const B = trigrams(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / (A.size + B.size - inter);
}

/** 去掉「你会怎么 / 排查思路 / 是什么 / 有什么区别」这类问法套话，只留考点骨架 */
const QA_FILLER =
  /(你会怎么|你会|你怎么|请问|简单说说|简单介绍|说说|介绍一下|谈谈|你按什么顺序|按什么顺序|怎么查|排查思路|排查|思路|分别|有什么区别|什么区别|有什么不同|各自|优缺点|是什么|为什么|怎么做|怎么|如何|一下|的|了|吗|呢|吧)/g;

function coreOf(text) {
  return normalize(String(text || '')).replace(QA_FILLER, '');
}

/** 考虑「换个问法」的相似度：骨架相同就算重复，用来抓 CSDN/抖音 上的改写题 */
function similarityCore(a, b) {
  return similarity(coreOf(a), coreOf(b));
}

function isDuplicate(q, list) {
  return list.some((e) => {
    const text = typeof e === 'string' ? e : e.q || e.title || '';
    if (!text) return false;
    return similarity(text, q) > 0.55 || similarityCore(text, q) > 0.82;
  });
}

/** 带重试的 fetch：网络类错误退避重试 3 次，避免一次抖动就让整轮更新白跑 */
async function fetchRetry(url, options = {}, { tries = 3, delays = [800, 2000, 4000] } = {}) {
  let lastError;
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const res = await netFetch(url, options);
      return res;
    } catch (error) {
      lastError = error;
      if (attempt < tries - 1) await new Promise((r) => setTimeout(r, delays[attempt] || 3000));
    }
  }
  throw lastError;
}
async function fetchText(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const res = await fetchRetry(url, {
      signal: controller.signal,
      headers: { 'user-agent': 'ops-interview-agent/1.0 (+local)', accept: 'text/plain,*/*' }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function loadSource(source) {
  const cacheFile = path.join(CACHE_DIR, `${source.id}.md`);
  try {
    const text = await fetchText(source.url);
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(cacheFile, text, 'utf8');
    const items = parseDetails(text);
    const extra = items.length ? [] : parseHeadings(text);
    return { ok: true, bytes: text.length, items: items.length ? items : extra, from: 'net' };
  } catch (error) {
    if (fs.existsSync(cacheFile)) {
      const text = fs.readFileSync(cacheFile, 'utf8');
      const items = parseDetails(text);
      const extra = items.length ? [] : parseHeadings(text);
      return { ok: false, error: error.message, bytes: text.length, items: items.length ? items : extra, from: 'cache' };
    }
    return { ok: false, error: error.message, bytes: 0, items: [], from: 'none' };
  }
}

function bankQuestions(bank) {
  const list = [];
  for (const domain of bank.domains || []) {
    for (const item of domain.items || []) {
      list.push({ q: item.q, title: item.title, chapter: domain.name });
    }
  }
  return list;
}

function maxIdNumber(bank) {
  let max = 0;
  for (const domain of bank.domains || []) {
    for (const item of domain.items || []) {
      const m = /^Q(\d+)$/.exec(item.id || '');
      if (m) max = Math.max(max, Number(m[1]));
    }
  }
  return max;
}

function thinkingParams(config) {
  if (config.thinking === 'off') return {};
  const host = String(config.baseURL || '');
  if (/deepseek|ark|bigmodel|volces/.test(host)) return { thinking: { type: 'enabled' } };
  if (/dashscope|siliconflow/.test(host)) return { enable_thinking: true };
  return {};
}

function normalizeBase(raw) {
  let url = String(raw || '').trim().replace(/\/+$/, '');
  if (!url) return '';
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  url = url.replace(/\/(chat\/completions|completions)$/i, '');
  if (!/\/v\d+$/.test(url)) url += '/v1';
  return url;
}

async function callModel(config, messages, { maxTokens = 6000, temperature = 0.3, think = false } = {}) {
  const base = normalizeBase(config.baseURL);
  const body = {
    model: config.model,
    messages,
    temperature,
    max_tokens: maxTokens,
    response_format: { type: 'json_object' },
    ...(think ? thinkingParams(config) : {})
  };
  let extra = {};
  if (config.extraBody) {
    try { extra = JSON.parse(config.extraBody); } catch {}
  }
  Object.assign(body, extra);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 180000);
  try {
    const res = await fetchRetry(`${base}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify(body)
    }, { tries: 3, delays: [1000, 2500, 5000] });
    const text = await res.text();
    if (!res.ok) throw new Error(`模型返回 ${res.status}: ${text.slice(0, 200)}`);
    const json = JSON.parse(text);
    const content = json.choices?.[0]?.message?.content || '';
    return content;
  } finally {
    clearTimeout(timer);
  }
}

function parseJSONLoose(text) {
  if (!text) return null;
  const cleaned = String(text).replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try { return JSON.parse(cleaned); } catch {}
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(cleaned.slice(start, end + 1)); } catch {}
  }
  // 输出被 max_tokens 截断时：把最后一个完整对象补成合法 JSON
  if (start >= 0) {
    const tail = cleaned.slice(start);
    const lastObj = tail.lastIndexOf('}');
    if (lastObj > 0) {
      const repaired = `${tail.slice(0, lastObj + 1)}]}`;
      try { return JSON.parse(repaired); } catch {}
    }
  }
  return null;
}

function scoreSample(items, seeded) {
  // 用标题/问题文本的稳定哈希抽样，保证每次更新拿到不同题目，不总抓前几条
  return items
    .map((item) => ({ item, key: Math.sin((item.q.length + seeded) * 12.9898) * 43758.5453 % 1 }))
    .sort((a, b) => a.key - b.key)
    .map((x) => x.item);
}

async function main() {
  const config = readJSON(CONFIG_FILE, {});
  const bank = readJSON(BANK_FILE, { total: 0, domainCount: 0, domains: [] });
  const existing = bankQuestions(bank);
  const logEntries = {};

  if (PROBE) {
    let totalItems = 0;
    for (const source of SOURCES) {
      const started = Date.now();
      const result = await loadSource(source);
      totalItems += result.items.length;
      const status = result.ok ? '✓' : `✗ ${result.error}`;
      console.log(`${source.id.padEnd(11)} ${status.padEnd(22)} ${String(result.items.length).padStart(4)} 题  ${Math.round(result.bytes / 1024)}KB  ${Date.now() - started}ms`);
    }
    console.log(`\n合计可解析 ${totalItems} 条原始题目`);
    return;
  }

  log('=== 题库更新开始 ===', `上限 ${LIMIT} 题 + 趋势 ${TREND} 题`);
  if (!config.apiKey) {
    log('没有配置 API 密钥，只做源站抓取，不入库。');
  }

  // 1) 抓源 + 抽候选（GitHub 公开题库）
  const candidates = [];
  const sourcesReport = [];
  if (!NO_GITHUB) {
    for (const source of SOURCES) {
      const result = await loadSource(source);
      sourcesReport.push({
        id: source.id,
        url: source.url,
        ok: result.ok,
        from: result.from,
        bytes: result.bytes,
        parsed: result.items.length,
        error: result.error
      });
      if (!result.items.length) continue;
      const seeded = Number(String(Date.now()).slice(-4)) / 1000;
      const shuffled = scoreSample(result.items, seeded);
      for (const item of shuffled.slice(0, 6)) {
        candidates.push({ ...item, chapter: source.chapter, sourceId: source.id, kind: 'github' });
      }
      log(`源 ${source.id}: ${result.items.length} 题（${result.ok ? '在线' : '缓存'}）`);
    }
  } else {
    log('本次跳过 GitHub，只搜全网');
  }

  // 1b) 全网检索：CSDN / 掘金 / 头条（含抖音） / 360·必应·百度 / 小红书等平台线索
  let webReport = [];
  let webStats = {};
  let relevanceStats = null;
  if (WEB > 0) {
    try {
      const collected = await web.collectWeb({
        platforms: !NO_PLAT,
        log: (line) => log(line)
      });
      webReport = collected.report;
      webStats = collected.channelHits;
      // 先过「学习画像」护栏：跟他的题库/技术栈不沾边的、明显跑偏的，直接不进候选
      const profile = studyProfile.buildProfile();
      const keep = [];
      const dropped = [];
      for (const item of collected.items) {
        const verdict = studyProfile.relevance(profile, `${item.title} ${item.snippet || ''}`);
        if (verdict.ok) keep.push(item);
        else dropped.push({ title: item.title, hits: verdict.hits, weight: verdict.weight, out: verdict.outOfScope.join('/') });
      }
      log(
        `全网线索 ${collected.items.length} 条 → 贴合我的学习内容 ${keep.length} 条（过滤掉 ${dropped.length} 条不相关/太泛的）`
      );
      relevanceStats = {
        collected: collected.items.length,
        kept: keep.length,
        dropped: dropped.length,
        droppedSample: dropped.slice(0, 6)
      };
      if (dropped.length) {
        log(
          '  丢掉示例：' +
            dropped
              .slice(0, 5)
              .map((d) => `${d.title.slice(0, 18)}（命中${d.hits}${d.out ? '，跑偏:' + d.out : ''}）`)
              .join('；')
        );
      }
      // 平台线索按平台分组抽一批，别被 CSDN 一家占满
      const byPlatform = {};
      for (const item of keep) {
        (byPlatform[item.platform] = byPlatform[item.platform] || []).push(item);
      }
      const perPlatformCap = 14;
      let queued = 0;
      for (const [platform, list] of Object.entries(byPlatform)) {
        const seeded = Number(String(Date.now()).slice(-4)) / 1000;
        const mapped = list.map((item) => ({
          q: item.title,
          a: item.snippet || '',
          chapter: item.chapter || '',
          sourceId: item.channel,
          platform,
          kind: 'web'
        }));
        for (const cand of scoreSample(mapped, seeded).slice(0, perPlatformCap)) {
          candidates.push(cand);
          queued++;
        }
      }
      log(`全网线索 ${collected.items.length} 条，进候选 ${queued} 条`);
    } catch (error) {
      log('全网检索失败：', error.message);
    }
  }

  // 2) 去重
  const fresh = [];
  for (const item of candidates) {
    if (fresh.some((f) => similarity(f.q, item.q) > 0.6)) continue;
    if (isDuplicate(item.q, existing)) continue;
    fresh.push(item);
  }
  log(`候选 ${candidates.length} 条，去重后 ${fresh.length} 条`);

  if (!config.apiKey) {
    log('缺少密钥，退出（已抓取的源文件已缓存到 data/cache）。');
    return;
  }

  // 3) 大模型整理：全网线索和 GitHub 原题各占一半，别让 GitHub 挤掉全网
  const webFresh = fresh.filter((f) => f.kind === 'web');
  const githubFresh = fresh.filter((f) => f.kind !== 'web');
  const picked = [...webFresh.slice(0, 32), ...githubFresh.slice(0, 28)];
  const webQuota = webFresh.length ? Math.max(2, Math.round(LIMIT * 0.5)) : 0;
  const lines = picked
    .map((item, i) => {
      const answer = String(item.a || '').replace(/\n+/g, ' ').slice(0, 700);
      const chapterHint = item.chapter ? `章节建议 ${item.chapter}` : '章节自定';
      if (item.kind === 'web') {
        const label = web.PLATFORM_LABEL[item.platform] || item.platform || '全网';
        return `#${i} [来源 ${label}｜${chapterHint}] 线索标题：${item.q}\n摘要：${answer || '（无摘要，按标题判断考点）'}`;
      }
      return `#${i} [来源 GitHub｜${chapterHint}] 题：${item.q}\n原答案线索：${answer}`;
    })
    .join('\n\n');

  const system = `你是资深 Linux 运维 / SRE 面试官，负责把全网公开的题库线索（GitHub 原题、CSDN/掘金文章、抖音和头条的面试视频标题、小红书笔记标题等）整理成适合中国候选人练习的中文面试题。
严格要求：
1. 输出 JSON：{"items":[{"src":编号,"q":"中文题干","a":"中文标准答案","follow":"面试官追问","level":"基础|进阶|深入","title":"不超过8个字的知识点","chapter":"章节名"}]}
2. q 必须是一个像面试官当面问出来的问题，可以保留必要英文术语（如 inode、OOM、CrashLoopBackOff），但句子是中文；来源是「线索标题」时不要照抄标题，要提炼出真正会被问的那一问。
3. a 是标准答案：先给结论，再给关键命令或参数（反引号包命令），长度 80-220 字，不许编造不存在的命令。
4. follow 是追问一句，考察候选人是否真做过。
5. chapter 只能从这些里选：${PARTS.join(' / ')}。
6. 同一考点只留一题，别换皮重复。
7. 用户消息里给了「题库已有题目」：如果候选只是既有题的换个说法，跳过；但如果是同一章节里更具体、更贴近线上的一层（比如从「是什么」变成「线上怎么排查 / 命令级怎么验证 / 踩过什么坑」），可以收，题干里要把这个更具体的场景写出来。
7.1 如果这一轮候选里确实挖不出新考点，就老实少出（哪怕只 1–2 题），不要硬凑。
8. 只收「这个人正在学的东西」范围内的题：Linux 系统与性能、网络、Nginx/Tomcat 中间件、Docker/K8s、监控告警日志、MySQL/Redis、Shell 与 CI/CD、云与虚拟化、故障排查、安全合规、软技能。大数据、算法刷题、前端/小程序、Java 框架、AI 训练、测试开发、产品/考研这些方向一律不要，哪怕线索标题很热。
9. 每道题都要能对上用户自己的资料（D:\运维\Linux笔记.pdf 的目录、D:\运维\面试题.pdf 的题库范围）；对不上的、只是全网很热但和他学的东西没关系的，不要收。
10. 每个章节最多出 3 题，别把某一章塞满。
11. 只输出 JSON，不要解释。`;

  const quotaLine = webQuota
    ? `\n注意：上面标着「来源 CSDN/掘金/抖音/头条/小红书/B站/知乎… 线索标题」的是这一轮全网搜来的新线索，请至少挑 ${webQuota} 条，剩下的再从 GitHub 原题里补。`
    : '';
  // 把题库已有的题干交给模型：全网改写题最多，光靠字符串相似度挡不住「同一考点换问法」
  const bankLine = existing.length
    ? `\n\n【题库已有题目（这些绝对不要再出，考点相同就跳过，宁少勿重）】\n${existing
        .map((e) => String(e.q || '').slice(0, 60))
        .filter(Boolean)
        .join('；')}`
    : '';
  const user = `下面是候选题目，请挑出最有面试价值、彼此不重复、且题库里还没有的 ${LIMIT} 条整理：${quotaLine}${bankLine}\n\n${lines}`;

  let items = [];
  try {
    const raw = await callModel(config, [
      { role: 'system', content: system },
      { role: 'user', content: user }
    ]);
    const parsed = parseJSONLoose(raw);
    items = Array.isArray(parsed?.items) ? parsed.items : [];
    log(`模型整理了 ${items.length} 题`);
  } catch (error) {
    log('模型整理失败：', error.message);
  }

  // 4) 趋势题（补充行业新动向）
  if (TREND > 0) {
    try {
      const year = new Date().getFullYear();
      const raw = await callModel(config, [
        {
          role: 'system',
          content: `你是运维面试官。请围绕 ${year} 年一线运维/ SRE 面试里新出现的高频考点出题，主题方向可包括：Kubernetes 新版本特性（如 1.3x 的 sidecar 容器、in-place pod resize）、eBPF 可观测、AIOps / 大模型辅助运维、信创国产化替代（麒麟/统信/海光/鲲鹏）、FinOps 成本治理、SBOM 与供应链安全、可观测性三支柱。
只输出 JSON：{"items":[{"q":"中文题干","a":"中文标准答案，含关键参数或命令","follow":"追问","level":"基础|进阶|深入","title":"不超过8个字","chapter":"章节名"}]}
chapter 只能从这些里选：${PARTS.join(' / ')}。不要解释。`
        },
        { role: 'user', content: `请出 ${TREND} 道题，覆盖不同主题，不要重复。` }
      ], { maxTokens: 3000 });
      const parsed = parseJSONLoose(raw);
      const trendItems = (Array.isArray(parsed?.items) ? parsed.items : []).map((it) => ({
        ...it,
        trend: true,
        sourceId: 'trend'
      }));
      items = items.concat(trendItems);
      log(`趋势题 ${trendItems.length} 题`);
    } catch (error) {
      log('趋势题生成失败：', error.message);
    }
  }

  // 5) 清洗 + 合并
  const domains = bank.domains || [];
  let nextId = maxIdNumber(bank) + 1;
  const added = [];
  for (const item of items) {
    const q = String(item.q || '').trim();
    const a = String(item.a || '').trim();
    if (q.length < 8 || a.length < 20) continue;
    if (added.some((x) => similarity(x.q, q) > 0.6 || similarityCore(x.q, q) > 0.82)) continue;
    if (isDuplicate(q, existing)) continue;
    // 岗位范围：和用户自己的运维资料对不上的题，宁可不收
    if (!web.inScope(`${q} ${a}`)) {
      log(`跳过（不在学习范围）：${q.slice(0, 30)}`);
      continue;
    }
    const wanted = String(item.chapter || '').trim();
    // 章节一律按内容归到四部分，落库位置是该部分的最后一题之后
    const chapter = pickPartName(`${wanted} ${q} ${a}`);
    if (added.filter((x) => x.chapter === chapter).length >= 3) {
      log(`跳过（${chapter} 本次已满 3 题）：${q.slice(0, 26)}`);
      continue;
    }
    // 四部分必须已存在；万一题库结构异常也不新建章节，退回第一部分
    const domain = domains.find((d) => d.name === chapter) || domains[0];
    const id = `Q${nextId++}`;
    // 溯源：这条题是从哪来的（GitHub / 抖音 / 小红书 / CSDN / 头条 / 趋势）
    const origin = picked[Number(item.src)] || {};
    let sourceLabel;
    if (item.sourceId === 'trend') sourceLabel = '趋势';
    else if (origin.kind === 'web') sourceLabel = `web/${origin.platform || 'web'}`;
    else sourceLabel = `github/${origin.sourceId || item.sourceId || 'devops-exercises'}`;

    const LEVEL_MAP = { 基础: '基础', 进阶: '进阶', 高阶: '高阶', 深入: '高阶', 高级: '高阶' };
    domain.items.push({
      id,
      level: LEVEL_MAP[item.level] || '进阶',
      hot: Boolean(item.trend),
      title: String(item.title || q.slice(0, 8)).slice(0, 12),
      q,
      a,
      follow: String(item.follow || '').trim(),
      sub: (Array.isArray(domain.subs) && domain.subs[0]) || chapter,
      source: sourceLabel,
      addedAt: new Date().toISOString().slice(0, 10)
    });
    added.push({ id, q, chapter, source: sourceLabel, origin: origin.kind === 'web' ? origin.platform : origin.kind || '' });
  }

  // 6) 重算 range / total
  for (const domain of domains) {
    const ids = domain.items.map((i) => Number((/^Q(\d+)$/.exec(i.id) || [])[1] || 0)).filter(Boolean);
    if (ids.length) {
      const min = `Q${String(Math.min(...ids)).padStart(2, '0')}`;
      const max = `Q${String(Math.max(...ids)).padStart(2, '0')}`;
      domain.range = min === max ? min : `${min}–${max}`;
    }
  }
  const total = domains.reduce((sum, d) => sum + d.items.length, 0);
  const updated = { total, domainCount: domains.length, domains, updatedAt: new Date().toISOString() };

  log(`新增 ${added.length} 题，题库 ${bank.total} → ${total}`);

  if (DRY) {
    console.log(JSON.stringify({ dryRun: true, added, total }, null, 2));
    return;
  }
  if (!added.length) {
    log('本次没有新题，bank.json 不变。');
    return;
  }

  // 7) 备份 + 写入 + 变更记录
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  fs.writeFileSync(path.join(BACKUP_DIR, `bank-${stamp}.json`), JSON.stringify(bank, null, 2), 'utf8');
  const backups = fs.readdirSync(BACKUP_DIR).filter((f) => f.startsWith('bank-')).sort();
  while (backups.length > 8) fs.unlinkSync(path.join(BACKUP_DIR, backups.shift()));

  fs.writeFileSync(BANK_FILE, JSON.stringify(updated, null, 2), 'utf8');

  const history = readJSON(UPDATES_FILE, []);
  history.unshift({
    at: new Date().toISOString(),
    added: added.length,
    total,
    byChapter: added.reduce((acc, x) => {
      acc[x.chapter] = (acc[x.chapter] || 0) + 1;
      return acc;
    }, {}),
    byPlatform: added.reduce((acc, x) => {
      const label = web.PLATFORM_LABEL[x.origin] || (x.source === '趋势' ? '趋势' : x.origin || 'GitHub');
      acc[label] = (acc[label] || 0) + 1;
      return acc;
    }, {}),
    ids: added.map((x) => x.id),
    items: added,
    model: config.model,
    sources: sourcesReport,
    web: webReport,
    channelHits: webStats,
    relevance: relevanceStats
  });
  writeJSON(UPDATES_FILE, history.slice(0, 24));
  log('=== 完成 ===');
  console.log(JSON.stringify({ ok: true, added: added.length, total, items: added }, null, 2));
}

if (require.main === module) {
  main().catch((error) => {
    log('更新失败：', error.stack || error.message);
    process.exitCode = 1;
  });
}

// 供测试/其它脚本复用：新题按内容归四部分的那套规则
module.exports = { pickPartName, PARTS, PART_RULES };
