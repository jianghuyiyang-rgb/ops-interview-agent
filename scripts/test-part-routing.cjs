const { pickPartName, PARTS } = require('../scripts/update-bank.js');

const cases = [
  ['', 'Kubernetes 里 Pod 一直 CrashLoopBackOff，你按什么顺序排查？'],
  ['容器与 Kubernetes', 'Pod 频繁重启进入 CrashLoopBackOff，你的排查顺序是什么？'],
  ['数据库与存储', 'MySQL 主从延迟越来越大，你怎么定位原因？'],
  ['Shell、自动化与 CI/CD', 'Ansible 中 forks、serial 和 throttle 有什么区别？'],
  ['云平台、虚拟化与容灾', 'Terraform 里的 Module 是什么？实际项目中为什么要用模块？'],
  ['故障排查场景题', '一台服务器 load average 很高，但 CPU 使用率只有 10%，你怎么查？'],
  ['安全与合规', '发现服务器被暴力破解 SSH 并疑似登录成功，你怎么应急？'],
  ['Linux 系统与性能', '磁盘 df 显示 100% 满了，但 du 加起来没多少，怎么排查？'],
  ['软技能与行为面试', '请用 2 分钟介绍一下你自己。'],
  ['项目', '讲一个你主导的最有成就感的项目。'],
  ['监控、告警与日志', 'Prometheus 是怎么采集和存储指标的？告警风暴怎么避免？'],
  ['', '什么是 eBPF？用它做无侵入可观测要注意什么？'],
  ['', 'OpenStack 的 Neutron 里 OVN 实现的功能'],
  ['乱七八糟的名字', '解释一下 Linux 内核 OOM killer 的触发机制'],
];

let bad = 0;
for (const [chapter, q] of cases) {
  const part = pickPartName(`${chapter} ${q}`);
  const ok = PARTS.includes(part);
  if (!ok) bad += 1;
  console.log(`${ok ? 'ok  ' : 'BAD '} ${JSON.stringify(chapter).padEnd(22)} -> ${part}  ｜ ${q.slice(0, 30)}`);
}
console.log('\n四部分：', PARTS.join(' / '));
console.log(bad ? `有 ${bad} 条没落到四部分` : '全部落在四部分内');
