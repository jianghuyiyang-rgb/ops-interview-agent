const fs = require('fs');
const path = require('path');

const BASE = path.join(__dirname, '..');
const FILE = path.join(BASE, 'data', 'bank-updates.json');
const list = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const bank = JSON.parse(fs.readFileSync(path.join(BASE, 'data', 'bank.json'), 'utf8'));
const byId = {};
for (const d of bank.domains) for (const it of d.items) byId[it.id] = { it, part: d.name };

const ids = ['Q636', 'Q637', 'Q638', 'Q639'];
const entry = {
  at: new Date().toISOString(),
  added: 0,
  total: bank.total,
  byChapter: {
    '第一部分 Linux 阶段': 2,
    '第三部分 K8S': 2,
  },
  byPlatform: {
    原文补答: 28,
    散题归位: 4,
  },
  ids,
  items: ids.map((id) => ({
    id,
    q: byId[id] ? byId[id].it.q : '',
    chapter: byId[id] ? byId[id].part : '',
    source: '题库维护',
    origin: '',
  })),
};

list.unshift(entry);
fs.writeFileSync(FILE, JSON.stringify(list, null, 2), 'utf8');
console.log('更新记录已加一条，共', list.length, '条');
