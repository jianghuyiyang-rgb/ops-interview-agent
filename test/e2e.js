/**
 * 本机联调脚本：用 CDP 驱动无头 Chrome 点一遍主要流程。
 * 前置：node server.js 7790、node test/mock-llm.js，Chrome 以 --remote-debugging-port=9222 启动。
 * 运行：node test/e2e.js
 */
const fs = require('node:fs');

const CDP = 'http://127.0.0.1:9222';
const APP = 'http://127.0.0.1:7790';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const targets = await (await fetch(`${CDP}/json/list`)).json();
  const page = targets.find((t) => t.type === 'page');
  if (!page) throw new Error('没有可用的标签页');

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let seq = 0;
  const pending = new Map();

  ws.addEventListener('message', (event) => {
    const data = JSON.parse(event.data);
    if (data.id && pending.has(data.id)) {
      pending.get(data.id)(data);
      pending.delete(data.id);
    }
  });

  await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }));

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, (data) => (data.error ? reject(new Error(data.error.message)) : resolve(data.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });

  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
    return result.result.value;
  };

  await send('Page.enable');
  await send('Runtime.enable');

  const shot = async (name) => {
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(`C:/Users/15774/AppData/Local/Temp/e2e-${name}.png`, Buffer.from(data, 'base64'));
  };

  const open = async (hash) => {
    await send('Page.navigate', { url: `${APP}/${hash}` });
    await sleep(1800);
  };

  const log = (label, value) => console.log(`${label}: ${JSON.stringify(value)}`);

  await open('#quiz');
  log('题面初始', await evaluate("document.querySelector('#quizQ').textContent.slice(0,40)"));
  await evaluate("document.querySelector('#quizDraw').click()");
  await sleep(300);
  log('抽题后', await evaluate("document.querySelector('#quizQ').textContent.slice(0,60)"));
  log('题号', await evaluate("document.querySelector('#quizId').textContent"));
  await shot('quiz');

  await evaluate(`(() => {
    const ta = document.querySelector('#quizAnswer');
    ta.value = '先看 uptime 的 1/5/15 分钟负载，再除以核数判断是否排队，负载高但 idle 高要看 D 状态。';
    document.querySelector('#quizSubmit').click();
    return true;
  })()`);
  await sleep(2500);
  log('评分结果', await evaluate("document.querySelector('#quizGrade').innerText.slice(0,160)"));
  await shot('quiz-graded');

  await open('#chapter');
  log('空状态', await evaluate("document.querySelector('#chapterChat').innerText.slice(0,30)"));
  await evaluate("document.querySelector('#btnExplain').click()");
  await sleep(3000);
  log('章节回复', await evaluate("document.querySelector('#chapterChat').innerText.slice(-160)"));
  await shot('chapter');

  await open('#interview');
  await evaluate("document.querySelector('#clockStart').click()");
  await sleep(3000);
  log('面试首轮', await evaluate("document.querySelector('#interviewChat').innerText.slice(0,120)"));
  log('计时器', await evaluate("document.querySelector('#clock').textContent"));
  await evaluate("document.querySelector('#btnFinish').click()");
  await sleep(2500);
  log('复盘', await evaluate("document.querySelector('#reportBody').innerText.slice(0,120)"));
  await shot('interview-report');

  await open('#videos');
  await sleep(1200);
  log('视频列表', await evaluate("document.querySelector('#videoList').innerText.slice(0,60)"));
  log('内置视频', await evaluate("document.querySelectorAll('#builtinVideos a').length"));

  await open('#settings');
  await shot('settings');

  await open('#resume');
  await evaluate("document.querySelector('[data-resume=\"intro\"]').click()");
  await sleep(2500);
  log('话术输出', await evaluate("document.querySelector('#resumeChat').innerText.slice(-100)"));
  await shot('resume');

  ws.close();
}

main().catch((error) => {
  console.error('E2E 失败：', error.message);
  process.exit(1);
});
