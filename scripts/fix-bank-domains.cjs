const fs = require('fs');
const path = require('path');

const BASE = path.join(__dirname, '..');
const BANK = path.join(BASE, 'data', 'bank.json');
const BACKUP = path.join(BASE, 'data', 'bank.backup-before-domainfix.json');

const PARTS = ['第一部分 Linux 阶段', '第二部分 OpenStack', '第三部分 K8S', '第四部分 项目与模拟面试'];
// 月更任务把新题写到了这几个自造的部分名下，按内容归到四部分里
const ROUTE = {
  Q636: '第三部分 K8S',
  Q637: '第一部分 Linux 阶段',
  Q638: '第三部分 K8S',
  Q639: '第一部分 Linux 阶段',
};
const LEVEL = { 基础: '基础', 进阶: '进阶', 高阶: '高阶', 深入: '高阶', 高级: '高阶', 项目: '高阶' };

function balanceHl(text) {
  let t = String(text || '').replace(/\u0000/g, '').replace(/\r/g, '');
  // 逐 token 扫描，保证 [[hl:x]] 和 [[/hl]] 成对
  const re = /\[\[hl:([a-z])\]\]|\[\[\/hl\]\]/g;
  const out = [];
  let depth = 0;
  let last = 0;
  let m;
  while ((m = re.exec(t)) !== null) {
    out.push(t.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[0].startsWith('[[hl')) {
      out.push(m[0]);
      depth += 1;
    } else if (depth > 0) {
      out.push('[[/hl]]');
      depth -= 1;
    } // 多余的 [[/hl]] 直接丢掉
  }
  out.push(t.slice(last));
  let res = out.join('');
  if (depth > 0) res += '[[/hl]]'.repeat(depth);
  return res;
}

const bank = JSON.parse(fs.readFileSync(BANK, 'utf8'));
const extra = [];
const keep = [];
for (const d of bank.domains) {
  if (PARTS.includes(d.name)) keep.push(d);
  else for (const it of d.items) extra.push(it);
}
console.log('原 domains:', bank.domains.map((d) => d.name + ':' + d.items.length).join(' | '));
console.log('需要归位的散题:', extra.map((i) => i.id).join(' '));

for (const it of extra) {
  const target = ROUTE[it.id] || '第一部分 Linux 阶段';
  const d = keep.find((x) => x.name === target);
  it.level = LEVEL[it.level] || '进阶';
  if (!it.sub) it.sub = (d.subs && d.subs[0]) || '综合';
  d.items.push(it);
  console.log(`  ${it.id} -> ${target}（${it.level}）`);
}

// 难度归一 + 底色标记平衡 + 去脏字符
let levelFixed = 0;
let hlFixed = 0;
for (const d of keep) {
  for (const it of d.items) {
    const before = it.level;
    it.level = LEVEL[it.level] || '进阶';
    if (it.level !== before) levelFixed += 1;
    const a = String(it.a || '');
    const b = balanceHl(a);
    if (b !== a) {
      it.a = b;
      hlFixed += 1;
    }
  }
  const subs = [];
  for (const it of d.items) if (it.sub && !subs.includes(it.sub)) subs.push(it.sub);
  d.subs = subs;
}

bank.domains = keep;
bank.total = keep.reduce((s, d) => s + d.items.length, 0);
bank.domainCount = keep.length;
bank.updatedAt = new Date().toISOString().slice(0, 19).replace('T', ' ');
bank.structure = '按《面试题.pdf》四部分原顺序（含 PDF 原文补录题、月更新题）；新搜集题排在所属部分末尾';

if (!fs.existsSync(BACKUP)) {
  fs.copyFileSync(BANK, BACKUP);
  console.log('备份 ->', BACKUP);
}
fs.writeFileSync(BANK, JSON.stringify(bank, null, 1), 'utf8');

console.log('\n结果：');
for (const d of bank.domains) console.log('  ' + d.name + ' ' + d.items.length + ' 题');
console.log('合计 ' + bank.total + ' 题 | 难度改档 ' + levelFixed + ' 题 | 底色标记修复 ' + hlFixed + ' 题');
