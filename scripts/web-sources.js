#!/usr/bin/env node
/**
 * 全网题库线索采集（不只是 GitHub）
 *
 * 通道（谁能用就用谁，全部失败才跳过）：
 *   1. CSDN 搜索接口      —— 中文面试题文章最多，摘要质量好
 *   2. 掘金搜索接口        —— 有「面试题库刷题日记」这类实时更新的系列
 *   3. 头条搜索            —— 索引了抖音视频与大量自媒体面试题，标题+摘要能直接当线索
 *   4. 360 / 必应 / 百度   —— 通用网页兜底，遇到风控自动跳过
 *   5. TikTok / Facebook   —— 国内网络直连不通，抓不到就记一条「需代理或手动导入」
 *
 * 单独调试：
 *   node scripts/web-sources.js --plan
 *   node scripts/web-sources.js --query "K8s Pod 重启 排查 面试"
 */
const net = require('node:net');
// 和 server.js 一样：IPv6 不通时自动回落到 IPv4，避免「fetch failed」直接失败
if (typeof net.setDefaultAutoSelectFamily === 'function') net.setDefaultAutoSelectFamily(true);
if (typeof net.setDefaultAutoSelectFamilyAttemptTimeout === 'function') net.setDefaultAutoSelectFamilyAttemptTimeout(1500);
const fs = require('node:fs');
const path = require('node:path');
// 本机 DNS 时常超时：统一走带公共 DNS 兜底的请求
const { netFetch } = require('./net-resilient');

const ROOT = path.resolve(__dirname, '..');
const CACHE = path.join(ROOT, 'data', 'cache', 'web');
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0';
const BASE_HEADERS = {
  'user-agent': UA,
  'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
  accept: 'application/json,text/html;q=0.9,*/*;q=0.8'
};

/** 章节 → 检索词（每章三条，按月轮换，避免每月都搜同一句） */
const CHAPTER_QUERIES = {
  'Linux 系统与性能': ['Linux 运维 面试题 2026', 'Linux 负载高 排查 面试题', 'OOM killer 内存 面试题'],
  '网络与协议排障': ['TCP 三次握手 面试题 2026', '网络丢包 排查 面试题', 'DNS 解析慢 排查 面试'],
  'Web 服务与中间件': ['Nginx 面试题 2026', 'Nginx 502 499 排查 面试', 'keepalived 高可用 面试题'],
  '容器与 Kubernetes': ['Kubernetes 面试题 2026', 'K8s Pod 一直重启 排查 面试', 'Docker 镜像 原理 面试题'],
  '监控、告警与日志': ['Prometheus 面试题 2026', 'Zabbix 告警收敛 面试题', 'ELK 日志平台 面试题'],
  '数据库与存储': ['MySQL 面试题 2026', 'Redis 缓存穿透 雪崩 面试题', 'MySQL 主从延迟 排查 面试'],
  'Shell、自动化与 CI/CD': ['Shell 脚本 面试题 运维', 'Jenkins 流水线 面试题 2026', 'Ansible 面试题 运维'],
  '云平台、虚拟化与容灾': ['阿里云 运维 面试题 2026', 'VMware 虚拟化 面试题', '容灾 备份方案 面试题'],
  '故障排查场景题': ['运维 线上故障 排查 面试 场景题', 'CPU 100% 排查 面试 实录', '磁盘满 inode 排查 面试'],
  '安全与合规': ['Linux 安全加固 面试题 2026', '等保 2.0 运维 面试题'],
  '软技能与行为面试': ['运维 面试 自我介绍 项目 深挖', 'SRE 面试 反问 技巧 2026']
};

/** 社交平台定向检索：能拿到标题/摘要就是线索，拿不到就记「不可达」 */
const PLATFORM_QUERIES = [
  { platform: 'douyin', label: '抖音', query: '抖音 运维面试 真题 合集' },
  { platform: 'douyin', label: '抖音', query: '抖音 K8s 面试 讲解 高频' },
  { platform: 'xiaohongshu', label: '小红书', query: '小红书 运维面试 笔记 八股' },
  { platform: 'xiaohongshu', label: '小红书', query: '小红书 运维 offer 面经' },
  { platform: 'tiktok', label: 'TikTok', query: 'tiktok devops interview questions 2026' },
  { platform: 'facebook', label: 'Facebook', query: 'facebook SRE linux interview questions' },
  { platform: 'bilibili', label: 'B站', query: 'B站 运维面试 视频 高频题' },
  { platform: 'zhihu', label: '知乎', query: '知乎 运维 面试 都问什么' }
];

const PLATFORM_LABEL = {
  douyin: '抖音',
  xiaohongshu: '小红书',
  tiktok: 'TikTok',
  facebook: 'Facebook',
  bilibili: 'B站',
  zhihu: '知乎',
  github: 'GitHub',
  csdn: 'CSDN',
  juejin: '掘金',
  cnblogs: '博客园',
  toutiao: '头条',
  wechat: '公众号',
  web: '全网'
};

const DISABLED = new Set();

function stripTags(text) {
  return String(text || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&ensp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\\u003cem\\u003e|\\u003c\/em\\u003e/g, '')
    .replace(/\\"/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

async function httpGet(url, { timeout = 15000, headers = {}, method = 'GET', body, tries = 3 } = {}) {
  let lastError;
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const res = await netFetch(url, {
        method,
        body,
        timeout,
        headers: { ...BASE_HEADERS, ...headers }
      });
      const text = await res.text();
      return { status: res.status, text };
    } catch (error) {
      lastError = error;
      await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
    }
  }
  throw lastError;
}

function saveCache(name, text) {
  try {
    fs.mkdirSync(CACHE, { recursive: true });
    fs.writeFileSync(path.join(CACHE, name), text, 'utf8');
  } catch {}
}

/* ------------------------------------------------------------ 各通道实现 */

/** CSDN 搜索接口：一次 20–30 条，标题+摘要+链接都有 */
async function csdnSearch(query) {
  const url = `https://so.csdn.net/api/v3/search?q=${encodeURIComponent(query)}&t=blog&p=1`;
  const { status, text } = await httpGet(url, { headers: { accept: 'application/json' } });
  if (status !== 200) throw new Error(`HTTP ${status}`);
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('返回不是 JSON');
  }
  const list = json.result_vos || json.data || [];
  return list.map((item) => ({
    title: stripTags(item.title || ''),
    snippet: stripTags(item.description || item.digest || '').slice(0, 320),
    url: item.url || ''
  }));
}

/** 掘金搜索接口：有「面试题库刷题日记」这类连载，时效性好 */
async function juejinSearch(query) {
  const body = JSON.stringify({
    key_word: query,
    id_type: 0,
    cursor: '0',
    limit: 15,
    search_type: 1,
    sort_type: 0,
    version: 1
  });
  const { status, text } = await httpGet('https://api.juejin.cn/search_api/v1/search', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://juejin.cn', referer: 'https://juejin.cn/' },
    body
  });
  if (status !== 200) throw new Error(`HTTP ${status}`);
  const json = JSON.parse(text);
  const list = json.data || [];
  return list
    .map((row) => {
      const info = row.result_model?.article_info || {};
      const title = stripTags(info.title || '');
      return {
        title,
        snippet: stripTags(info.brief_content || '').slice(0, 320),
        url: info.article_id ? `https://juejin.cn/post/${info.article_id}` : ''
      };
    })
    .filter((item) => item.title);
}

/** 头条搜索：索引了抖音视频和一堆自媒体面试题，标题本身就很像真题 */
async function toutiaoSearch(query) {
  const url = `https://so.toutiao.com/search?keyword=${encodeURIComponent(query)}&pd=information`;
  const { status, text } = await httpGet(url, { headers: { accept: 'text/html' } });
  if (status !== 200) throw new Error(`HTTP ${status}`);
  if (/验证码|安全验证/.test(text) && text.length < 20000) {
    DISABLED.add('toutiao');
    throw new Error('触发风控验证');
  }
  saveCache(`toutiao-${Buffer.from(query).toString('hex').slice(0, 32)}.html`, text);
  const items = [];
  const seen = new Set();
  const re = /"title":"((?:[^"\\]|\\.){6,160})"[\s\S]{0,1200}?"abstract":"((?:[^"\\]|\\.){0,500})"/g;
  let match;
  while ((match = re.exec(text)) && items.length < 20) {
    const title = stripTags(match[1]);
    const snippet = stripTags(match[2]).slice(0, 320);
    if (title.length < 6 || seen.has(title)) continue;
    seen.add(title);
    items.push({ title, snippet, url: '' });
  }
  if (!items.length) {
    for (const m of text.matchAll(/"title":"((?:[^"\\]|\\.){8,120})"/g)) {
      const title = stripTags(m[1]);
      if (title.length < 8 || seen.has(title)) continue;
      seen.add(title);
      items.push({ title, snippet: '', url: '' });
      if (items.length >= 15) break;
    }
  }
  return items;
}

/** 通用搜索引擎（HTML 解析），留作兜底 */
function parse360(html) {
  return html
    .split(/<li class="res-list/)
    .slice(1)
    .map((block) => {
      const link = /<h3[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(block);
      const desc = /<p class="res-desc[^"]*"[^>]*>([\s\S]*?)<\/p>/.exec(block);
      return { url: link?.[1] || '', title: stripTags(link?.[2] || ''), snippet: stripTags(desc?.[1] || block).slice(0, 320) };
    })
    .filter((item) => item.title.length > 4);
}

function parseBing(html) {
  return html
    .split(/<li class="b_algo"/)
    .slice(1)
    .map((block) => {
      const link = /<h2[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(block);
      const desc = /<p[^>]*>([\s\S]*?)<\/p>/.exec(block);
      return { url: link?.[1] || '', title: stripTags(link?.[2] || ''), snippet: stripTags(desc?.[1] || block).slice(0, 320) };
    })
    .filter((item) => item.title.length > 4);
}

function parseBaidu(html) {
  return html
    .split(/<div[^>]*class="result[^"]*"[^>]*>/)
    .slice(1)
    .map((block) => {
      const link = /<h3[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(block);
      const title = stripTags(link?.[2] || '');
      return { url: link?.[1] || '', title, snippet: stripTags(block).replace(title, '').slice(0, 320) };
    })
    .filter((item) => item.title.length > 4);
}

async function htmlEngineSearch(id, build, parse, query) {
  const { status, text } = await httpGet(build(query), { headers: { accept: 'text/html' } });
  if (status !== 200) throw new Error(`HTTP ${status}`);
  if (/请输入验证码|安全验证|Geetest|captcha/i.test(text) && text.length < 9000) {
    DISABLED.add(id);
    throw new Error('触发风控验证');
  }
  if (text.length < 2000) throw new Error('返回过短');
  saveCache(`${id}-${Buffer.from(query).toString('hex').slice(0, 32)}.html`, text);
  return parse(text);
}

const CHANNELS = [
  { id: 'csdn', label: 'CSDN', run: csdnSearch },
  { id: 'juejin', label: '掘金', run: juejinSearch },
  { id: 'toutiao', label: '头条/抖音', run: toutiaoSearch },
  { id: 'so360', label: '360搜索', run: (q) => htmlEngineSearch('so360', (x) => `https://www.so.com/s?q=${encodeURIComponent(x)}`, parse360, q) },
  { id: 'bing', label: '必应', run: (q) => htmlEngineSearch('bing', (x) => `https://cn.bing.com/search?q=${encodeURIComponent(x)}&setlang=zh-CN`, parseBing, q) },
  { id: 'baidu', label: '百度', run: (q) => htmlEngineSearch('baidu', (x) => `https://www.baidu.com/s?wd=${encodeURIComponent(x)}&rn=20`, parseBaidu, q) }
];

function guessPlatform(url, fallback) {
  const u = String(url || '').toLowerCase();
  if (u.includes('douyin.com')) return 'douyin';
  if (u.includes('xiaohongshu.com') || u.includes('xhslink')) return 'xiaohongshu';
  if (u.includes('tiktok.com')) return 'tiktok';
  if (u.includes('facebook.com') || u.includes('fb.com')) return 'facebook';
  if (u.includes('bilibili.com')) return 'bilibili';
  if (u.includes('github.com')) return 'github';
  if (u.includes('csdn.net')) return 'csdn';
  if (u.includes('juejin.cn')) return 'juejin';
  if (u.includes('zhihu.com')) return 'zhihu';
  if (u.includes('cnblogs.com')) return 'cnblogs';
  if (u.includes('toutiao.com') || u.includes('toutiaoimg')) return 'toutiao';
  return fallback || 'web';
}

/** 相关性过滤：必须像"面试题"，否则文档/教程一律丢掉 */
const RELEVANT = /面试|真题|八股|面经|考点|笔试题|题库|interview|question/i;

/**
 * 岗位范围：只收和「用户自己那份资料」对得上的运维 / SRE 题。
 * 关键词来自 Linux 笔记 + 面试题集覆盖的 11 章（Linux、网络、Nginx、K8s、监控、数据库、Shell、云、故障、安全、软技能）。
 */
const SCOPE_WORDS = [
  'linux', '内核', 'cpu', '内存', 'swap', '磁盘', '文件系统', 'inode', 'io ', 'io模型', '进程', '线程', '负载', 'systemd',
  '日志', '权限', 'awk', 'sed', 'grep', 'shell', 'bash', '脚本', 'cron', '定时任务',
  'tcp', 'udp', 'dns', 'http', 'https', '抓包', 'tcpdump', '路由', '网卡', '端口', 'iptables', 'firewalld', '防火墙',
  '负载均衡', 'lvs', 'keepalived', 'vip', 'cdn',
  'nginx', 'apache', 'tomcat', 'php-fpm', '反向代理', '静态资源', '连接数', '502', '504', '499',
  'kubernetes', 'k8s', 'docker', '容器', 'pod', 'deployment', 'statefulset', 'service', 'ingress', 'etcd', 'helm', '镜像',
  'prometheus', 'grafana', 'zabbix', '监控', '告警', 'elk', '日志平台', '采集', '指标', '可观测',
  'mysql', 'redis', '数据库', '主从', '慢查询', '索引', '备份', 'raid', 'nas', '存储',
  'jenkins', 'gitlab', 'ci/cd', 'ansible', '流水线', '发布', '部署', '灰度',
  '阿里云', '腾讯云', '华为云', 'aws', 'vmware', '虚拟化', 'kvm', '容灾', '迁移', '云主机', '对象存储',
  '故障', '排查', '定位', '应急', '雪崩', '抖动', '全链路',
  '安全', '加固', '等保', '漏洞', '基线', '审计', '入侵',
  '自我介绍', '项目经验', '复盘', '职业规划', '离职', '运维', 'sre', 'devops'
];

/** 明显不是运维岗的题，直接排除（除非同时命中足够多的运维关键词） */
const OFF_SCOPE =
  /java|jvm|spring|mybatis|hibernate|golang|go语言|rust语言|前端|vue|react|小程序|css|html5|算法题|leetcode|数据结构|大数据|hadoop|spark|flink|数仓|数据仓库|etl|机器学习|深度学习|android|ios开发|鸿蒙|嵌入式|单片机|测试开发|产品经理|用户运营|ui设计|平面设计|会计/i;

function scopeHits(text) {
  const t = String(text || '').toLowerCase();
  let hits = 0;
  for (const word of SCOPE_WORDS) if (t.includes(word)) hits++;
  return hits;
}

function inScope(text) {
  const t = String(text || '');
  const hits = scopeHits(t);
  if (OFF_SCOPE.test(t) && hits < 2) return false; // 别的岗位的题，别混进来
  return hits >= 1;
}

function keepRelevant(items) {
  return items.filter((item) => {
    const text = `${item.title} ${item.snippet}`;
    return RELEVANT.test(text) && inScope(text);
  });
}

/** 一条 query 依次问通道，凑够 min 条就停（省请求，也少触发风控） */
async function searchQuery(query, { min = 4, channels = CHANNELS } = {}) {
  const tried = [];
  for (const channel of channels) {
    if (DISABLED.has(channel.id)) {
      tried.push(`${channel.id}:跳过`);
      continue;
    }
    try {
      const raw = (await channel.run(query)) || [];
      const items = keepRelevant(raw);
      tried.push(`${channel.id}:${items.length}/${raw.length}`);
      if (items.length >= min) return { channel, items, tried };
    } catch (error) {
      tried.push(`${channel.id}:✗${error.message.slice(0, 18)}`);
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return { channel: null, items: [], tried };
}

function buildPlan({ chapters = Object.keys(CHAPTER_QUERIES), perChapter = 1, platforms = true, monthOffset = new Date().getMonth() } = {}) {
  const plan = [];
  chapters.forEach((chapter, index) => {
    const pool = CHAPTER_QUERIES[chapter] || [`${chapter} 面试题 2026`];
    for (let i = 0; i < perChapter; i++) {
      plan.push({ chapter, query: pool[(index + i + monthOffset) % pool.length], platform: 'web', kind: 'chapter' });
    }
  });
  if (platforms) for (const item of PLATFORM_QUERIES) plan.push({ ...item, chapter: '', kind: 'platform' });
  return plan;
}

/** 采集全网线索 → { items, report, channelHits } */
async function collectWeb({ chapters, perChapter = 1, platforms = true, log = () => {}, monthOffset } = {}) {
  const plan = buildPlan({ chapters, perChapter, platforms, monthOffset });
  const items = [];
  const report = [];
  const seen = new Set();
  const channelHits = {};

  // 平台定向检索只问能索引社交平台的入口（头条/360/必应/百度），别让 CSDN 顶掉
  const PLATFORM_CHANNELS = CHANNELS.filter((c) => ['toutiao', 'so360', 'bing', 'baidu'].includes(c.id));
  for (const step of plan) {
    const channels = step.kind === 'platform' ? PLATFORM_CHANNELS : CHANNELS;
    const { channel, items: hits, tried } = await searchQuery(step.query, { min: 3, channels });
    if (channel) channelHits[channel.id] = (channelHits[channel.id] || 0) + 1;
    let kept = 0;
    for (const hit of (hits || []).slice(0, 10)) {
      const key = hit.title.replace(/\s+/g, '').slice(0, 24);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      items.push({
        title: hit.title,
        snippet: hit.snippet,
        url: hit.url,
        channel: channel?.id || 'none',
        platform: guessPlatform(hit.url, step.platform),
        chapter: step.chapter,
        kind: step.kind
      });
      kept++;
    }
    report.push({
      id: `web:${step.platform}`,
      query: step.query,
      chapter: step.chapter,
      platform: step.platform,
      channel: channel?.id || 'none',
      tried,
      results: kept
    });
    log(`搜「${step.query}」→ ${channel ? channel.label : '全部失败'} ${kept} 条 ${tried.join(' ')}`);
    await new Promise((r) => setTimeout(r, 500));
  }

  // 直连不通的社交平台明确记一笔，不假装抓到了
  for (const id of ['tiktok', 'facebook']) {
    const got = items.filter((item) => item.platform === id).length;
    if (!got) {
      report.push({
        id: `web:${id}`,
        query: '',
        platform: id,
        channel: 'unreachable',
        tried: ['国内网络不可达/需登录'],
        results: 0,
        note: `${PLATFORM_LABEL[id]} 需要代理或账号，自动抓取不可用；可在「题库订阅」里手动粘贴补充`
      });
    }
  }

  return { items, report, channelHits };
}

/** 抓文章正文给模型当参考（失败返回空串） */
async function fetchPageText(url, limit = 2000) {
  if (!/^https?:\/\//i.test(url || '')) return '';
  try {
    const { status, text } = await httpGet(url, { timeout: 12000, headers: { accept: 'text/html' } });
    if (status !== 200) return '';
    const body =
      /<div[^>]*id="content_views"[^>]*>([\s\S]*?)<\/div>\s*<\/article>/.exec(text) ||
      /<article[^>]*>([\s\S]*?)<\/article>/.exec(text) ||
      /<div[^>]*class="[^"]*article-content[^"]*"[^>]*>([\s\S]*?)<\/div>/.exec(text) ||
      /<body[^>]*>([\s\S]*?)<\/body>/.exec(text);
    return stripTags(body?.[1] || '').slice(0, limit);
  } catch {
    return '';
  }
}

module.exports = {
  CHAPTER_QUERIES,
  PLATFORM_QUERIES,
  PLATFORM_LABEL,
  CHANNELS,
  buildPlan,
  collectWeb,
  searchQuery,
  fetchPageText,
  guessPlatform,
  inScope,
  scopeHits,
  SCOPE_WORDS,
  OFF_SCOPE
};

if (require.main === module) {
  const args = process.argv.slice(2);
  const opt = (name, fallback) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
  };
  (async () => {
    if (args.includes('--plan')) {
      const plan = buildPlan({ perChapter: 1 });
      console.log(`共 ${plan.length} 条检索：`);
      plan.forEach((p) => console.log(`  [${p.kind}] ${p.chapter || PLATFORM_LABEL[p.platform] || '-'} → ${p.query}`));
      return;
    }
    const query = opt('query', 'K8s Pod 重启 排查 面试');
    for (const channel of CHANNELS) {
      try {
        const items = await channel.run(query);
        console.log(`\n${channel.label} ${items.length} 条`);
        items.slice(0, 3).forEach((it) => console.log(' ·', it.title.slice(0, 56), '|', it.snippet.slice(0, 70)));
      } catch (error) {
        console.log(`\n${channel.label} 失败: ${error.message}`);
      }
    }
  })();
}
