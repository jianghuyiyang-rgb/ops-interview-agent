/**
 * 假模型服务，仅用于本机联调（不参与交付使用）。
 * 启动：node test/mock-llm.js 7799
 */
const http = require('node:http');

const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    let payload = {};
    try { payload = JSON.parse(body); } catch (e) { /* ignore */ }
    const wantsJson = payload.response_format?.type === 'json_object';
    const system = payload.messages?.find((m) => m.role === 'system')?.content || '';

    if (payload.stream) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const chunks = ['【mock】', '收到你的回答。', '\n\n1. 结论：方向对。', '\n2. 缺什么：没有给具体命令。', '\n3. 满分答法：`uptime` + `iostat -x 1`。', '\n4. 追问：如果是 D 状态卡住，你怎么确认？'];
      let i = 0;
      const timer = setInterval(() => {
        if (i >= chunks.length) {
          clearInterval(timer);
          res.write('data: [DONE]\n\n');
          res.end();
          return;
        }
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: chunks[i++] } }] })}\n\n`);
      }, 20);
      return;
    }

    let content;
    if (wantsJson || /评分官|复盘官|JSON/.test(system)) {
      if (/评分官/.test(system)) {
        content = JSON.stringify({ score: 4, verdict: '方向对，缺具体命令', good: ['说了看负载和核数'], gaps: ['没给命令'], model: '用 uptime 看 1/5/15 分钟负载，再除核数。', follow: 'D 状态怎么确认？' });
      } else if (/复盘官/.test(system)) {
        content = JSON.stringify({
          total: 72,
          verdict: '基础够用，项目经不起深挖',
          dims: [
            { name: '技术深度', score: 7, note: '命令熟，原理浅' },
            { name: '排障方法论', score: 7, note: '有四步意识' },
            { name: '工程与自动化', score: 6, note: '只会 Zabbix' },
            { name: '稳定性与风险意识', score: 7, note: '知道止血' },
            { name: '表达与协作', score: 8, note: '语速稳' }
          ],
          top3: ['没有数字', '项目讲成流水账', '追问就慌'],
          plan: ['补齐 Zabbix 量化', '每天 5 题', '练 3 场面试']
        });
      } else {
        content = '{"ok":true}';
      }
    } else {
      content = '连接正常';
    }

    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }));
  });
});

server.listen(7799, '127.0.0.1', () => console.log('mock llm on 7799'));
