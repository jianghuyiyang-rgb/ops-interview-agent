// 一次性修复：把误建的「网络与协议栈」章节并回「网络与协议排障」，重算 range/total
const fs = require('node:fs');
const path = require('node:path');

const file = path.resolve(__dirname, '..', 'data', 'bank.json');
const bank = JSON.parse(fs.readFileSync(file, 'utf8'));
const target = bank.domains.find((d) => d.name === '网络与协议排障');
const stray = bank.domains.filter((d) => d.name === '网络与协议栈');
if (!target || !stray.length) {
  console.log('无需修复');
  process.exit(0);
}
for (const bad of stray) {
  for (const item of bad.items) target.items.push(item);
}
bank.domains = bank.domains.filter((d) => d.name !== '网络与协议栈');
for (const d of bank.domains) {
  const nums = d.items.map((i) => Number((/^Q(\d+)$/.exec(i.id) || [])[1] || 0)).filter(Boolean);
  if (!nums.length) continue;
  const min = `Q${String(Math.min(...nums)).padStart(2, '0')}`;
  const max = `Q${String(Math.max(...nums)).padStart(2, '0')}`;
  d.range = min === max ? min : `${min}–${max}`;
}
bank.total = bank.domains.reduce((s, d) => s + d.items.length, 0);
bank.domainCount = bank.domains.length;
bank.updatedAt = new Date().toISOString();
fs.writeFileSync(file, JSON.stringify(bank, null, 2), 'utf8');
console.log('修复完成：章节', bank.domainCount, '题量', bank.total);
