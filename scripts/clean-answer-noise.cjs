const fs = require('fs');
const path = require('path');

const BASE = path.join(__dirname, '..');
const BANK = path.join(BASE, 'data', 'bank.json');
const PREV = path.join(BASE, 'data', 'bank.backup-before-answerfix.json');

const bank = JSON.parse(fs.readFileSync(BANK, 'utf8'));
const prev = JSON.parse(fs.readFileSync(PREV, 'utf8'));
const prevMap = {};
for (const d of prev.domains) for (const it of d.items) prevMap[it.id] = it;

let dropped = 0;
for (const d of bank.domains) {
  for (const it of d.items) {
    const a = String(it.a || '');
    const lines = a.split('\n');
    const kept = [];
    for (const ln of lines) {
      const m = ln.trim().match(/^\[\[hl:[a-z]\]\]([\s\S]{0,2})\[\[\/hl\]\]$/);
      // 整行只有一个被荧光笔包住的 1~2 个字符，是 PDF 批注作者/标记残留，丢掉
      if (m) { dropped += 1; continue; }
      kept.push(ln);
    }
    it.a = kept.join('\n').trim();
  }
}
console.log('丢掉批注残留行：', dropped);

// Q635 的 PDF 版被竖排拆成单字碎片，回滚成上一轮手写的通顺版
const all = bank.domains.flatMap((d) => d.items);
const q635 = all.find((i) => i.id === 'Q635');
const old = prevMap['Q635'];
if (q635 && old) {
  const frag = String(q635.a || '').split('\n').filter((ln) => ln.trim().length <= 2).length;
  if (frag >= 8) {
    console.log('Q635 碎片行', frag, '条 -> 回滚为', String(old.a || '').length, '字版本');
    q635.a = old.a;
    q635.answerSource = old.answerSource || 'manual';
  } else {
    console.log('Q635 碎片行', frag, '条，不需要回滚');
  }
}

bank.updatedAt = new Date().toISOString().slice(0, 19).replace('T', ' ');
fs.writeFileSync(BANK, JSON.stringify(bank, null, 1), 'utf8');
console.log('已写回 bank.json，合计', all.length, '题');
