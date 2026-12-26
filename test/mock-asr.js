// 假语音识别服务：验证 /api/voice/asr 的 multipart 拼装与回包解析
const http = require('node:http');
http.createServer((req, res) => {
  if (!req.url.includes('/audio/transcriptions')) {
    res.writeHead(404); res.end('no'); return;
  }
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const buf = Buffer.concat(chunks);
    const hasModel = buf.includes(Buffer.from('name="model"'));
    const hasFile = buf.includes(Buffer.from('name="file"'));
    const hasAudio = buf.includes(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ text: `负载高的时候我先看 uptime 和 top，模型字段=${hasModel} 文件字段=${hasFile} 音频=${hasAudio}` }));
  });
}).listen(7799, () => console.log('mock asr on 7799'));
