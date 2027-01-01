const fs = require('fs');
const path = require('path');
const BASE = path.join(__dirname, '..');
const b = JSON.parse(fs.readFileSync(path.join(BASE, 'data', 'bank.json'), 'utf8'));
const PARTS = ['第一部分 Linux 阶段', '第二部分 OpenStack', '第三部分 K8S', '第四部分 项目与模拟面试'];
for (const d of b.domains) {
  if (!PARTS.includes(d.name)) continue;
  console.log('=== ' + d.name + ' (' + d.items.length + ')');
  const last = d.items.slice(-24);
  for (const it of last) {
    console.log('  ' + it.id + ' | ' + (it.source || '') + ' | ' + (it.addedAt || '') + ' | ' + (it.sub || '') + ' | ' + String(it.q).slice(0, 42));
  }
}
// 所有非 PDF 来源的题，看落在哪个部分
console.log('\n=== 非 PDF 来源（source 有值且不含 pdf）');
for (const d of b.domains) {
  for (const it of d.items) {
    const src = String(it.source || '');
    if (src && !/pdf|notes|manual|题库维护/i.test(src)) {
      console.log('  ' + d.name + ' | ' + it.id + ' | ' + src + ' | ' + String(it.q).slice(0, 40));
    }
  }
}
