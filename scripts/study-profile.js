'use strict';

/**
 * 学习画像（study profile）
 *
 * 目的：护栏。全网抓来的题不能「什么都收」，必须跟用户自己的学习资料像。
 * 画像由两部分组成：
 *   1) 用户题库（data/bank.json，《Linux笔记.pdf》《面试题.pdf》整理而来）里出现过的英文术语，按 IDF 加权；
 *   2) 一份运维/面试领域的中文术语表（磁盘、内核、镜像、探针…），命中即算贴题。
 * 一条外部线索命中越多高权重术语，越贴他的学习内容；命中太少就丢掉，不进候选。
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const BANK_FILE = path.join(ROOT, 'data', 'bank.json');

const ASCII_RE = /[a-z0-9][a-z0-9_.\-]{1,}/g;

/** 太泛、没有区分度的英文词 */
const STOP = new Set(
  (
    'the and for with that this from have has are was were you your what which how why when who not all any can could should would ' +
    'will just like about into than then them they there here more most some such only also very much many been being its it is of to in on at as by or an be do does did done if so no yes ' +
    'server servers service services system systems linux windows use used using new old one two three'
  ).split(/\s+/)
);

/** 运维 / SRE 面试常见中文技术词（命中就算跟他的学习内容相关） */
const ZH_LEXICON = (
  '负载 内核 内存 磁盘 分区 文件系统 进程 线程 信号 句柄 权限 用户组 定时任务 开机 启动 服务 端口 socket 连接 抓包 丢包 延迟 带宽 流量 路由 网关 ' +
  '防火墙 交换机 负载均衡 反向代理 正向代理 缓存 会话 证书 加密 密钥 加固 提权 漏洞 等保 审计 ' +
  '容器 镜像 仓库 编排 集群 节点 副本 探针 滚动 升级 回滚 命名空间 污点 亲和 调度 控制器 状态 重启 崩溃 资源 限额 ' +
  '数据库 表 索引 事务 锁 主从 复制 分片 集群 备份 恢复 慢查询 连接数 参数 调优 缓存 持久化 哨兵 集群 一致性 ' +
  '监控 采集 指标 告警 收敛 阈值 日志 检索 链路 追踪 面板 巡检 报表 ' +
  '脚本 变量 循环 函数 权限 管道 正则 定时 流水线 构建 发布 灰度 回滚 版本 制品 自动化 配置管理 ' +
  '虚拟化 云主机 对象存储 快照 迁移 容灾 双活 负载 弹性 伸缩 计费 成本 ' +
  '故障 排查 定位 分析 日志 复现 回滚 恢复 演练 预案 值班 复盘 应急 极限 压测 抖动 雪崩 穿透 击穿 热点 限流 熔断 降级 隔离 ' +
  '简历 项目 自我介绍 沟通 协作 反问 职业规划 学习 面试 招聘 岗位'
)
  .split(/\s+/)
  .filter(Boolean);

const ZH_SET = new Set(ZH_LEXICON);
const ZH_SORTED = [...ZH_SET].sort((a, b) => b.length - a.length);

/** 明显不在他的学习范围内（后端语言框架、前端、算法、AI 训练、产品/考研等） */
const OUT_OF_SCOPE = (
  'java spring springboot mybatis jvm react vue angular nodejs flutter android ios swift unity cocos ' +
  '大数据 数据分析 数据仓库 数据挖掘 机器学习 深度学习 神经网络 大模型训练 算法题 刷题 leetcode 前端 小程序 产品经理 需求文档 考研 论文 保研 ' +
  '测试开发 自动化测试 运营增长 电商运营 直播带货 短视频剪辑 平面设计 ui设计 游戏开发'
)
  .split(/\s+/)
  .filter(Boolean);
const OUT_SORTED = [...OUT_OF_SCOPE].sort((a, b) => b.length - a.length);

/** 他学习范围内常见的平台/组件名：出现任意一个，基本可以判定是运维方向的题 */
const PLATFORMS = (
  'linux nginx apache tomcat docker kubernetes k8s etcd harbor mysql mariadb redis mongodb postgresql oracle ' +
  'elasticsearch logstash kibana prometheus grafana zabbix ansible jenkins gitlab svn keepalived haproxy lvs iptables firewalld ' +
  'systemd systemctl lvm raid nfs ceph glusterfs openstack vmware kvm xen hyperv kafka rabbitmq zookeeper nacos skywalking ' +
  'coredns calico flannel ingress istio helm argocd terraform saltstack salt puppet awk sed grep crontab inode oom epoll ' +
  'tcp udp dns http https ssh ftp rsync tar vim bash shell python'
)
  .split(/\s+/)
  .filter(Boolean);

function platformHits(src) {
  const lower = String(src || '').toLowerCase();
  return PLATFORMS.filter((term) => lower.includes(term));
}

function asciiTokens(text) {
  const out = new Set();
  for (const m of String(text || '').toLowerCase().match(ASCII_RE) || []) {
    if (m.length < 2) continue;
    if (STOP.has(m)) continue;
    out.add(m);
  }
  return out;
}

function buildProfile(bankFile = BANK_FILE) {
  const bank = JSON.parse(fs.readFileSync(bankFile, 'utf8'));
  const docs = [];
  for (const domain of bank.domains || []) {
    for (const item of domain.items || []) {
      docs.push(`${item.q || ''} ${item.a || ''} ${item.follow || ''}`);
    }
  }
  const N = docs.length || 1;
  const df = new Map();
  for (const doc of docs) {
    for (const term of asciiTokens(doc)) df.set(term, (df.get(term) || 0) + 1);
  }
  // 出现 ≥2 次说明是稳定考点；出现 >35% 太泛（linux、命令之类），权重压到很低但不剔除
  const vocab = new Map();
  for (const [term, count] of df) {
    if (count < 2) continue;
    const idf = Math.log(1 + N / count);
    const penalty = count > N * 0.35 ? 0.35 : 1;
    vocab.set(term, Number((idf * penalty).toFixed(3)));
  }
  return { N, vocab, docs };
}

function zhHits(text) {
  const found = new Set();
  const src = String(text || '');
  for (const term of ZH_SORTED) {
    if (term.length >= 2 && src.includes(term)) found.add(term);
  }
  return found;
}

/**
 * 相关性判定
 * @param {object} profile buildProfile() 的结果
 * @param {string} text 线索标题 + 摘要
 * @param {{minHits?:number, minWeight?:number}} opts 阈值
 */
function relevance(profile, text, { minHits = 3, minWeight = 4 } = {}) {
  const src = String(text || '');
  const scored = [];
  let weight = 0;
  for (const term of asciiTokens(src)) {
    if (!profile.vocab.has(term)) continue;
    const w = profile.vocab.get(term);
    weight += w;
    scored.push({ term, w });
  }
  const zh = [...zhHits(src)];
  for (const term of zh) {
    const w = 1.2; // 中文技术词是「确定相关」的强信号
    weight += w;
    scored.push({ term, w });
  }
  const outOfScope = OUT_SORTED.filter((term) => src.toLowerCase().includes(term));
  const platforms = platformHits(src);
  scored.sort((a, b) => b.w - a.w);
  const hits = scored.length;
  // 规则：
  // ① 提到他学的平台/组件（nginx、k8s、redis…）+ 跟题库有交集 → 收；
  // ② 没提到平台，但跟题库至少撞 2 个技术词 → 也收（比如「磁盘写不进去 / inode」）；
  // ③ 带明显跑偏标记（java、前端、算法、考研…）且交集不深 → 丢。
  const strong = platforms.length > 0;
  const overlapOk = hits >= 2 && weight >= 2.5;
  const ok = (strong && !(outOfScope.length && hits < 4)) || (!outOfScope.length && overlapOk);
  return {
    ok,
    hits,
    zhHits: zh.length,
    weight: Number(weight.toFixed(2)),
    platforms: platforms.slice(0, 4),
    topHits: scored.slice(0, 6).map((s) => s.term),
    outOfScope
  };
}

/** 给模型看的「我的学习范围」：题库里权重最高的英文术语 */
function topTerms(profile, limit = 60) {
  return [...profile.vocab.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([term]) => term);
}

module.exports = { buildProfile, relevance, topTerms, zhHits };

if (require.main === module) {
  const profile = buildProfile();
  console.log('题库文档数', profile.N, '| 英文术语', profile.vocab.size, '| 中文术语', ZH_SET.size);
  const good = [
    'Nginx 返回 502 Bad Gateway，排查思路',
    'Linux 五种 IO 模型，epoll 属于哪一种',
    'Docker 镜像分层和容器写时复制',
    'Kubernetes Informer List-Watch 机制',
    '磁盘显示还有空间但写不进文件，inode 耗尽怎么查',
    'MySQL 主从延迟越来越大怎么定位',
    'Shell 并发 ping 一个 /24 网段'
  ];
  const bad = [
    'Java 线程池的核心参数和拒绝策略',
    'React 组件生命周期和 hooks',
    'Python 数据分析学习路线推荐',
    '2026 年 AI 大模型训练要多少张卡',
    '前端 Vue3 响应式原理',
    '产品经理如何写需求文档',
    '考研数学复习计划'
  ];
  for (const text of good.concat(bad)) {
    const r = relevance(profile, text);
    console.log(`${r.ok ? '✓ 收' : '✗ 丢'}  权重 ${String(r.weight).padStart(5)}  命中 ${r.hits}  ${text.slice(0, 30)}  → ${r.topHits.join(', ')}`);
  }
  console.log('高频术语:', topTerms(profile, 40).join(' '));
}
