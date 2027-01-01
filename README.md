# 运维面试 Agent（本地版）

一个跑在你自己电脑上的面试训练 Agent：题库 512 题、按章节带学、随机刷题、40 分钟一对一模拟面试、简历与话术定制、本地课程 + 全网视频学习。
界面参考 `xioa-cheng/InterviewAI-Agent` 的思路（左侧模块导航 + 浅色靛蓝主色 + 流式输出 + 复盘报告），但把它做成了**零依赖、单文件服务、数据全在本机**的版本。

## 一、启动

1. 装 Node.js（18 以上，推荐 LTS）：https://nodejs.org
2. 双击 `启动.bat`，会自动打开浏览器到 `http://127.0.0.1:7788`
3. 关闭那个命令行窗口 = 停止服务

命令行启动也可以：

```bat
cd /d 本文件夹路径
node server.js 7788
```

端口被占用时会自动往后找可用端口（7788 → 7789 → …）。

桌面快捷方式「运维面试Agent」用的是本项目自带的图标 `assets\运维面试Agent.ico`（蓝底 `>_` + 对话气泡，含 16/32/48/64/128/256 六种尺寸）。想换图标：把新 `.ico` 放进 `assets`，右键快捷方式 → 属性 → 更改图标；或者直接让 Agent 改 `IconLocation`。

## 二、绑定大模型（必须做一次）

打开左侧「设置」：

| 项 | 填什么 |
| --- | --- |
| 服务商预设 | 选一家就自动填好地址和模型名（DeepSeek / 火山方舟豆包 / 通义千问 / 智谱 / Kimi / 硅基流动 / OpenAI / 本机 Ollama） |
| 接口地址 | OpenAI 兼容地址，例如 `https://api.deepseek.com/v1` |
| API 密钥 | 你平台上的 Key，只写进本机 `data/config.json` |
| 模型名 | DeepSeek 现在可选 `deepseek-flash`（快）或 `deepseek-v4-pro`（强）；方舟填推理接入点 ID 或模型 ID |

点「保存」→ 点「测试连接」，返回「连接正常」就成了。左下角状态会变成「模型已绑定」。连不上就点 **「一键诊断」**：它会从密钥、地址、DNS、模型列表一直到真实对话逐项打勾，并把失败原因写进 `data/error.log`，页面下方「最近失败记录」直接看得到。

### 思考模式（推理过程可见）

「设置 → 思考模式」默认 **开启**。开启后服务端会在请求里带 DeepSeek 的思考参数（`thinking: {type: "enabled"}`；通义千问/硅基流动自动换成 `enable_thinking: true`），模型先想再答：

- 页面上每条回复上方会出现一个 **「思考过程（N 字，点标题折叠）」** 的虚线框，思考文字实时流出来，回答另起一段；
- 评分、复盘这类结构化输出也会先思考，评分更细（能指出"top 没有 r/b 列，那是 vmstat"这种问题），代价是慢 2–5 秒；
- DeepSeek 的思考 token 按输出计费，想省钱可在设置里关掉，或把「额外请求参数」填成 `{"reasoning_effort":"low"}`；
- 想看更深的推理，换 `deepseek-v4-pro` 并把「额外请求参数」留空即可。

免费/便宜的选择：DeepSeek 最便宜；通义千问、硅基流动有免费额度；本机装了 Ollama 可以选它，完全不花钱。

## 三、九个模块

| 模块 | 干什么 |
| --- | --- |
| 概览 | 题库总量、已练题数、11 章掌握度、最近面试报告 |
| 章节带学 | 选一章，教练给知识地图 → 出题 → 你答 → 按「结论 / 缺什么 / 满分答法 / 追问」点评，难度递进 |
| 随机刷题 | 按章节 + 难度抽题，先自己写答案，提交后模型按 0–5 打分，记录写进 `data/progress.json` |
| 模拟面试 | 40 分钟计时 + 五个环节看板，面试官只问不教；点「结束并复盘」生成总分 + 五维评分 + 3 条问题 + 计划 |
| 视频学习 | 「我下载的课程」扫本地目录直接播放，**边看边记**：AI 抽重点、实时字幕、记下这一刻，一键整理成 Word（默认不下载，你自己点）| 
| 全网公开视频 | 搜 B 站 + 一键跳 B站/抖音/YouTube/百度 |
| 软件包与脚本 | 搜软件名 → 直接给阿里云 / 腾讯云 / 华为云 / 清华 TUNA / 中科大镜像站目录与 GitHub Releases，命令一键复制；本地安装包和脚本可拖进来存到 D:\运维\软件包 |
| 简历与话术 | 诊断 / 改写简历 / 60 秒自我介绍 / 项目 STAR / 反问清单 / 谈薪，生成内容可存成 Markdown |
| 设置 | 模型、课程目录、资料目录 |

## 四、数据都在哪

```
ops-interview-agent/
├─ data/
│  ├─ bank.json        512 道题（11 章，离线，不联网也能刷）
│  ├─ config.json      你的接口地址 / 模型 / 密钥
│  ├─ progress.json    答题记录（每题次数、最高分、是否稳了）
│  └─ sessions/        每场面试的完整记录 + 复盘报告
├─ public/             前端页面（index.html / app.js / style.css）
├─ server.js           零依赖 Node 服务
└─ 启动.bat
```

换电脑：复制整个文件夹过去即可，记录全在里面。
简历读取的是「设置 → 资料目录」下的 `resume.md`（默认 `C:\Users\你的用户名\Documents\Doubao面试工作台\resume.md`）。

## 五、视频

- **本地课程**：把网盘课程下载到 `D:\运维\网盘`（或在设置里改路径），点「扫描目录」，支持 mp4/mkv/avi/flv/mov/wmv/ts/webm，点名字直接在网页里播（服务端支持 Range 拖动进度）。
- **全网视频**：输入关键词搜 B 站（走公开搜索接口），搜不到时会给出跳转链接；另外内置了 6 条运维面试短视频。

## 六、常见问题

- **提示「还没绑定 API 密钥」**：去设置填 Key 再测试连接。
- **密钥被拒绝（HTTP 401/403）**：地址和 Key 不是同一家，或者 Key 复制时带了空格。
- **模型返回 404**：模型名写错；火山方舟要用「推理接入点 ID（ep-…）」。
- **方舟/部分模型不支持 response_format**：服务已经做了自动降级，评分会退回纯文本解析。
- **视频打不开**：mkv/avi 浏览器不一定能解码，用 mp4 最稳；大文件首次加载会稍慢。

## 七、开发者备注

- 零依赖：仅用 Node 内置 `http` / `fetch`，不需要 `npm install`。
- 接口：`/api/state` `/api/chat`（SSE 流式）`/api/grade` `/api/report` `/api/output` `/api/progress` `/api/videos/*` `/api/media`（Range 播放） `/api/config`。
- 自测：`test/mock-llm.js` 是假模型，配合 `test/e2e.js`（需 Chrome 开 9222 调试口）可跑通全流程，不消耗真实额度。

## 八、题库月更（每月 1 日自动）

题库不是写死的：`scripts/update-bank.js` 会从公开题库抓题，去重后让模型整理成中文问答，合并进 `data/bank.json`。

- **自动**：Windows 计划任务「运维面试Agent-题库月更」每月 1 日 09:00 跑一次（`scripts/monthly-update.bat`），日志写 `data/update.log`。
- **手动**：概览页「题库订阅 → 立即全网更新」（GitHub + 全网）或「只搜全网」，或命令行 `node scripts/update-bank.js --limit 16 --trend 5 --web 12`。
- **源站**（17 个，全部实测可用）：bregman-arie/devops-exercises 的 linux / kubernetes / containers / openshift / ansible / cicd / shell / argo / terraform / aws / azure / gcp / grafana / security / dns 各章，加上 JavaGuide 的 MySQL、Redis 面试题。合计可解析约 1900 道原始题。
- **每次产出**：16 道源站新题 + 5 道当年趋势题（K8s 新特性、eBPF、AIOps、信创国产化、FinOps、SBOM 等），自动归到 11 个章节，题号续排。
- **只收和你资料相关的题（两道闸）**：① `scripts/study-profile.js` 用你自己题库（含 `Linux笔记.pdf` / `面试题.pdf` 整理进来的题）算「学习画像」，候选标题+摘要命中词汇或权重不够的直接丢掉，日志会打印「全网线索 99 条 → 贴合我的学习内容 94 条（过滤掉 5 条不相关/太泛的）」和丢掉示例；② `scripts/web-sources.js` 的 `inScope()` 再按运维技术栈白名单（linux/k8s/nginx/redis/mysql/监控/加固…约 90 词）过滤，撞上 Java、前端、算法、测试开发等跑偏词就淘汰。
- **每章限 3 题**：一次更新里同一章节最多进 3 道，避免某一章被灌满；收题量默认 6–12 题（`--limit`），宁可少也不硬凑 —— 实测可能只加 3–6 题，甚至 0 题。
- **去重**：题干做三元组相似度，>0.55 视为重复跳过；同一次更新的题之间也去重。
- **可回滚**：每次写入前备份到 `data/backup/bank-时间戳.json`（保留最近 8 份），变更明细在 `data/bank-updates.json`。
- **抖音 / 公众号 / 面试回忆**：概览页「粘贴抖音/面试回忆」，把视频字幕、面试官问过的题粘进去，模型整理成带标准答案的题直接入库（来源标记 `import/douyin`）。本次已从抖音 GPU 运维面试实录、CrashLoopBackOff 面试翻车视频里整理了 5 题。

常用参数：`--probe` 只看源站是否可用、能解析多少题；`--dry` 演练不写库；`--limit N` 改新增数量；`--trend N` 改趋势题数量（0 表示不要）；`--web N` 改全网线索条数（0 关掉全网）；`--nogithub` 只搜全网；`--noplat` 不做抖音/小红书定向检索。

### 8.1 全网搜（不只 GitHub）

`scripts/web-sources.js` 是独立的多通道采集器：按 11 个章节 × 每月轮换的检索词，加上抖音 / 小红书 / TikTok / Facebook / B站 / 知乎 的平台定向词，去各通道取「标题 + 摘要 + 链接」，过滤出和面试真题相关的线索，再交给模型整理成带答案的中文题。

| 通道 | 状态 | 说明 |
| --- | --- | --- |
| CSDN 搜索接口 | 可用（主力） | 中文面试题文章最多，摘要最准，一次 20–30 条 |
| 掘金搜索接口 | 可用 | 「面试题库刷题日记」这类连载，时效好；相关性弱，靠后面的相关性过滤兜住 |
| 头条搜索 | 可用 | 索引了抖音视频和自媒体面经，标题里直接是题目 |
| 360 搜索 | 可用（有风控） | 连续请求会弹验证码，命中后本轮自动跳过 |
| 百度 | 可用（风控快） | 抓几条就转验证码，只当最后一档 |
| 谷歌 / DuckDuckGo | 不可用 | 国内网络直连不通 |
| 必应 | 不可用 | 能返回 200，但不按关键词出结果，等于噪声 |
| TikTok / Facebook | 需代理或登录 | 自动抓不到；更新报告里会写一条「可在题库订阅里手动粘贴补充」 |

- **来源会写进题里**：`source` 记成 `web/csdn`、`web/douyin`、`web/xiaohongshu`…，题库订阅的历史列表每条题前面有个小标签（`csdn` / `douyin` / `GitHub` / `热点`），一眼看出这条从哪来。
- **配额**：一次更新里至少一半新题来自全网线索（`webQuota = max(2, limit/2)`），其余才是 GitHub 和趋势题。
- **实测**：2026-12-26 跑 `--limit 10 --trend 0 --web 14 --nogithub`，全网线索 19 步检索命中 CSDN 11 / 头条 3 / 360 3 / 百度 1，模型整理入库 10 题（CSDN 8 + 抖音 2），题库 598 → 608。
- **防重（2026-12-26 加强）**：全网文章最爱「同一考点换问法」，靠字符串相似度挡不住。现在两道关：① 整理时把题库已有题干整段交给模型，要求「考点已在里面的直接跳过，宁少勿重」；② 入库前再算一次「去掉问法套话后的骨架相似度」（>0.82 判重）。实测第二批 5 题与既有题库最高相似度只有 0.15，都是真题新考点（CGI/FastCGI、五种 IO 模型、D 状态进程、Informer List-Watch、Shell 并发 ping）。
- **月更计划任务**已改成带 `--web 12`，每月 1 日 09:00 自动跑「GitHub + 全网」。

## 九、章节带学：点主标题就地展开题目与答案

「章节带学」页现在是手风琴结构（`public/app.js` 的 `toggleChapter` / `placeChapterStage`）：

- 11 个章节各是一张卡片，**点主标题**就在标题正下方展开这一章的题目与答案，再点一次收起；
- 题目默认只显示题干，右侧每题一个「显示答案 / 隐藏答案」按钮；展开区顶部还有「全部显示答案 / 全部隐藏答案」；
- 展开区里带着「题目与答案 / 问教练」切换、☎ 一对一通话、讲本章主线、出 3 道题、生成速记卡 —— 这些按钮只作用于当前展开的这一章；
- 实现上：题目区是一块 `#chapterStage`，点哪章就把它搬进那章卡片的 `.ch-slot` 里；收起时停到隐藏的 `#chapterPark`，这样「问教练」的对话记录不会丢。

## 十、一对一通话（章节带学 / 模拟面试）

两页右上角都有「☎ 一对一通话」，点开是全屏通话层：你说话 → 识别成文字 → 走页面里同一套对话逻辑 → 电脑把回答读出来，读完自动接着听（可关）。

- **朗读**：用 Windows 自带语音（`speechSynthesis`），不花钱，设置里可调语速，还能「试听朗读」。
- **识别**：需要一家语音识别服务，在「设置 → 语音通话」里选预设、填密钥即可。默认硅基流动 SenseVoice（注册送免费额度，识别 1 小时音频约几分钱），也支持 OpenAI Whisper、阿里百炼、任意 OpenAI 兼容 `/audio/transcriptions`。
- **没配密钥也能用**：通话层底部有输入框，打字发送，教练照样用语音回你 —— 练习表达节奏不受影响。
- **通话时自动变快**：通话中的请求走「快速模式」，显式关掉 DeepSeek 的思考（`thinking:{type:"disabled"}`），首字 1–2 秒出来；退出通话后章节问答恢复思考模式。
- **两种说话方式**：默认「自动轮流」（静音 1.4 秒自动断句），也可在设置里改成「手动按住说话」。
- **隐私**：录音只在本机内存里转一圈就发给识别接口，不落盘；识别密钥同样只存在 `data/config.json`。
## 十一、学习打卡（周 / 月统计）

- 导航第二项「学习打卡」：今天几分钟、几题、连续多少天、本周/本月练了多少、都练了哪几章。
- **自动记账**：每题评分记 4 分钟 + 1 题 + 该章节一次；一场模拟面试复盘记 40 分钟；一通电话按实际时长记账。
- **手动补**：填分钟数 + 一句话，点「今日打卡」，连续天数从 0 变 1。
- 最近 12 周热力图（颜色按当天时长/题量分 4 档）；数据在 `data/checkin.json`，按北京时间切日。

## 十二、搜题目（模糊 / 精确 / 全网补题）

章节带学顶部新增搜索框：

- **模糊**：关键词、半句话都行（题干 + 答案 + 标题一起匹配，字符二元组相似度打分）。
- **精确**：完整题干、或者题号 `Q192`。
- 点结果展开标准答案，可「让教练讲这题」或「拿这题考我」。
- **本地没有**：结果为空时出现「全网找题并补进题库」，模型按关键词出 1–3 道真面试题（章节自动归类、与现有题去重），写完直接进 `data/bank.json` 并记入更新记录。实测补了 Q547–Q549（K8s NotReady 排查三连问）。

## 十三、实时通话 + 纪要 Word

- 两页右上角「☎ 一对一通话」进入全屏通话：**麦克风常开**，说话停 1.2 秒自动断句；原来的「按住说话」按钮已去掉。
- 说话时有波形，教练说话时你直接开口**能插话打断**（阈值 700ms）。
- 动态机器人：听你说时呼吸光环、思考时歪头、说话时嘴动。
- **实时字幕**：上行「我」显示识别出的原话，下行「教」跟着模型逐字滚动（自动去掉 markdown 记号）。
- **挂断自动生成纪要**：模型整理成「一句话总结 / 知识要点 / 问答复盘 / 薄弱点 / 下一步」，存成 .docx（零依赖手写 OOXML，Word 可直接打开）和 .md，右下角弹出卡片，**你点「下载 Word」才下载**，不点就只留在资料目录。
- 还没配语音识别密钥时：通话层会自动提示，可以直接打字，教练照样朗读回答。

## 附：模型连不上怎么办（自动重试）

`api.deepseek.com` 这类域名一次解析出多个 CDN IP，偶尔某个节点握手超 10 秒就会报 `UND_ERR_CONNECT_TIMEOUT`。现在做了三件事：

1. 开 Node 的 Happy Eyeballs（`net.setDefaultAutoSelectFamily`），多个 IP 并发连接，谁先通用谁；
2. 网络类失败自动重试 3 次（700ms / 2000ms 退避），不再一次抖动就打断对话；
3. 设置页可点「一键诊断」，新增 `POST /api/net/test`：逐个 IP 试连并给延迟，能直接看出是整体断网还是某个 CDN 节点抽风。
4. **DNS 兜底（2026-12-26 新增）**：家里路由器的 DNS（`192.168.3.1`）偶尔整体超时，Node 的 getaddrinfo 一超时就抛 `ENOTFOUND`，而同时用公共 DNS 却能解析。新增 `scripts/net-resilient.js`：所有请求（模型对话、语音识别、B 站搜视频、题库采集、诊断）统一走它，系统解析失败时自动改用 `223.5.5.5 / 119.29.29.29 / 114.114.114.114 / 180.76.76.76`，只取 IPv4（本机 IPv6 常不通），解析结果缓存 10 分钟。
   - 顺带说明：出现这种 `ENOTFOUND` 时，先在本机跑一句 `ipconfig /flushdns` 往往立刻恢复（Windows DNS 客户端会把失败结果缓存住）。

## 十四、朗读音色：换成接近小爱的自然声

原来的问题是：Windows 自带中文语音只有 `Microsoft Huihui / Kangkang / Yaoyao` 三个，都是十几年前的拼接音库，念长句像机器人，断句也怪。

现在的做法（默认已生效，不需要配任何密钥）：

| 音色 | 值 | 说明 |
| --- | --- | --- |
| 自然女声 · 度小美 | `baidu` | **默认**。在线合成，普通话自然女声，最接近小爱；免密钥，需联网，每句 0.5–0.7 秒出音 |
| 系统女声 · Huihui | `system-female` | 离线兜底，机械感 |
| 系统男声 · Kangkang | `system-male` | 离线兜底 |
| CosyVoice2 | `siliconflow` | 用你已填的硅基流动密钥，真人感更强，长句更稳，按量计费 |

在「设置 → 语音通话 → 朗读音色」切换，右边「试听朗读」当场听效果。

工程上做了三件事：
1. 新增 `GET /api/voice/tts?text=&voice=&rate=&`，服务端合成并把音频缓存在 `data/cache/tts/`（同一句只合成一次，第二次 10 毫秒内返回）。
2. 通话页不再用浏览器 `speechSynthesis`，改成拉音频流用 `<audio>` 播；**下一句会提前合成**，所以连续说的时候几乎没有换句空档。
3. 在线合成一旦失败（断网、接口变动），自动降级到本地系统语音，通话不中断。

另外通话提示词也改了：语音模式下模型被要求「一句话说完就停、不列清单、不贴代码」，所以你听到的是口语提问，不再是念知识地图。

> 试听样音：工程根目录 `试听-自然女声.mp3`，就是默认音色念出来的效果。



## 十五、视频边看边记 → 整理成 Word

「视频学习 → 我下载的课程」选中一个视频，右下面板就是记笔记的地方：

1. **开始记笔记**：有 `.srt/.ass/.vtt` 字幕的视频直接读字幕切段；没字幕就调语音识别（设置里的 ASR 密钥）按段转写，转完自动攒成「重点」。
2. **记下这一刻**：看到关键处点一下，把当前时间点 + 最近这段字幕 + 你自己补的那句话存成一条笔记。
3. **整理成 Word**：把整场笔记按时间线排成 `.docx`，存到 `文档\Doubao面试工作台\outputs\`，**不会自己下载**；你觉得要留就点「下载 Word」。
4. 笔记本身存在 `data/video-notes.json`（跟着视频相对路径），换电脑复制文件夹一起带走。

命令行也能手动触发：`POST /api/video/notes/docx {"rel":"课程/第10节.mp4"}`，返回 `file` 绝对路径和 `download` 下载链接。

## 十六、软件包与脚本

「软件包与脚本」模块分两块：

- **找软件包 / 脚本**：输入 `nginx`、`redis`、`k8s`、`tcpdump`、`监控脚本` 等关键词 →
  - 命中内置目录（约 40 个常用运维件）时，直接列出 阿里云 / 腾讯云 / 华为云 / 清华 TUNA / 中科大 的镜像目录、官方源码包、GitHub Releases；
  - 每个镜像会标状态：✓ 表示实测 200 可用；「·站内找」表示这个镜像站确实没有该目录（给首页，不给 404 深链）；
  - `yum install` / `apt install` / `docker pull` / `git clone` 四类命令一键复制；
  - 同时并发搜 GitHub 仓库（按 star 排序）和「搜索直达」（阿里云、腾讯云、华为云、清华、中科大、GitHub 仓库/代码搜索、Gitee、阿里云开发者社区）。
- **我本地的包和脚本**：把 rpm / deb / tar.gz / zip / sh / py / ps1 / exe / msi 拖进虚线框（或点「选文件上传」），存到 `D:\运维\软件包`（设置里可改），单个最大 2 GB，只落本机不上云。列表支持按文件名过滤、下载、删除。

## 十七、界面主题（MAC 风 · 浅紫/浅绿/浅红/天青/浅蓝）

`public/style.css` 末尾是一整块「MAC 主题层」，前面所有规则不动，只覆盖观感：

- 色板：`--violet / --mint / --rose / --sky / --blue` 五组主色 + 各自 weak 版；主按钮和标题竖线走 `--grad` 天青→紫渐变；
- 侧栏：半透明毛玻璃（ackdrop-filter）+ 左侧圆角 + 九个模块九种浅色底（另有「十八」节说明），选中项是随模块换色的胶囊滑块；
- 卡片/面板：18–20px 大圆角、1px 极浅描边、柔和双层阴影，hover 上浮 2px；
- 按钮全部胶囊形，输入框 focus 有淡蓝光环；滚动条改成 macOS 悬浮细条；
- 背景是四角彩色光斑（紫/绿/红/天青）叠浅色渐变，`background-attachment: fixed`。

想换色只改 `:root` 里那 10 个变量即可，不用动组件规则。

## 十八、v3：九模块九底色 + macOS 动效

- **九套浅色主题**（`body[data-theme]` 上的一组变量）：概览天青 `sky`、学习打卡浅绿 `mint`、章节带学浅紫 `violet`、随机刷题浅蓝 `blue`、模拟面试浅红 `rose`、视频学习杏橙 `peach`、软件包与脚本青碧 `teal`、简历与话术丁香紫 `lilac`、设置柠檬黄 `lemon`。切模块时整页四角光斑、顶部底色、标题竖线、主按钮渐变、标签色一起换。
- **侧栏九色 + 滑块**：九个模块各一块自己的浅色底（天青 #e2f3fd / 浅绿 #e0f8ec / 浅紫 #ece5ff / 浅蓝 #e4edfe / 浅红 #fde3ec / 杏橙 #fdeade / 青碧 #ddf6f2 / 丁香 #f4e7fd / 柠檬 #fdf2d2），文字与图标也染成同色深版，不点击就能一眼分开；hover 换深一档 --tint-2；选中项用会滑动的胶囊滑块（#navGlider，transform .44s cubic-bezier(.22,.61,.36,1)，位置按实测坐标算，resize 重新对齐）+ 左侧 3px 主色色条 + 加粗区分。注意 .nav 第一个子元素是滑块 span，配色规则必须用 :nth-of-type() 而不是 :nth-child()，否则九色整体错位一格。
- **动效统一**：视图切换 `viewIn`（淡入 + 上浮 12px + 轻微缩放）；题目列表 `qaIn` 逐条错落淡入（前 9 条 0–228ms 阶梯延迟）；答案展开/收起从「瞬切」改成 `grid-template-rows: 0fr → 1fr` 的真高度过渡（`toggleQaAnswer` 里下一帧加 `is-open`，收起时 360ms 后才 `hidden`）；手风琴搬入 `slotIn`；按钮按下 `scale(.97)`；所有交互曲线统一 `cubic-bezier(.22,.61,.36,1)`。
- **无障碍**：`prefers-reduced-motion: reduce` 时全部动画与过渡压到 0.001ms。
- 想改某个模块的颜色：改 `public/style.css` 里对应 `body[data-theme="xxx"]` 那一行的 9 个变量即可，无需动组件规则。

---

## 十九、服务守护（掉了自动拉起）

服务只监听 `127.0.0.1:7788`，之前出现过进程无声退出、页面打不开的情况。现在有一层守护：

| 文件 | 作用 |
| --- | --- |
| `scripts\keepalive.ps1` | 守护本体。每 15 秒探一次（先 TCP 连 `127.0.0.1:7788`，再 `GET /` 校验 200）；不通就清掉僵死的 node、用 `C:\Program Files\nodejs\node.exe` 重新拉起 `server.js 7788`，并把过程写进 `data\keepalive.log` |
| `scripts\ensure.ps1` | 确保「守护在跑」，最多等 25 秒端口就绪，然后打开页面 |
| `scripts\stop.ps1` | 先停守护、再停服务，确认 7788 释放 |
| `启动.bat` | 桌面快捷方式指向它：调 `ensure.ps1`，没有守护就起守护，服务没起就由守护拉起，最后打开浏览器 |
| `停止.bat` | 彻底停：守护 + 服务都结束 |
| `启动-仅服务.bat` | 旧的启动方式（前台跑 node，关窗口就停，没有守护），留作备用 |

**开机自启**：`%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\运维面试Agent守护.vbs` 登录后静默拉起守护（不弹窗）。删掉这个 vbs 就不再自启。

**单实例**：守护用命名 Mutex（`Global\OpsInterviewAgentKeepAlive`）互斥，重复双击只会有一个真正跑，其余记一行“已有守护在运行”就退出；PID 写在 `data\keepalive.pid`。

**日志与排查**：
- `data\keepalive.log`：守护自己的记录（探活失败、清残留、拉起成功/失败、服务报错尾巴）
- `data\server-run.log` / `data\server-run.err.log`：最近一次被守护拉起的服务进程的 stdout/stderr（每次重启覆盖）
- 拉起失败时守护会把 `server-run.err.log` 最后 5 行抄进 keepalive.log

**实测**（2026/12/27 02:1x）：`Stop-Process` 杀掉服务 PID 22792 → 15 秒内守护发现 → 拉起为新 PID 24276 → `GET /` 返回 200；`停止.bat` → 监听 0 / 守护 0；`启动.bat` → 监听 1 / 守护 1 / HTTP 200。

**已知边界**：守护只探 7788；如果 7788 被别的程序占用、`server.js` 自动漂到 7789，守护会反复尝试拉起 7788。遇到就打 `netstat -ano | findstr 7788` 看是谁占着。

---

## 二十、手机版（PWA，可添加到主屏幕）

不用装商店里的 App：手机浏览器打开一次，添加到主屏幕，就是全屏独立图标，体验跟原生 App 一样。

**怎么用（同一个 WiFi，最稳）**

1. 电脑上双击 `启动.bat`（服务和守护都起来）
2. 双击 `手机访问.bat`，它会打印类似 `http://192.168.3.7:7788` 的局域网地址
3. 手机连同一个 WiFi，浏览器打开这个地址
4. 浏览器菜单 →「添加到主屏幕」（iPhone Safari：分享 → 添加到主屏幕）

之后从桌面图标点开，没有地址栏，全屏。

**在外网/流量下用**

`手机访问.bat` 会用 `tools\cloudflared.exe` 申请一个 `https://xxx.trycloudflare.com` 临时地址，并把地址复制到剪贴板。公网进来的请求要输访问码（口令在 `data\mobile-auth.json`，脚本里也会打印）。快速隧道是临时的：Cloudflare 有频率限制（`status 429` 表示被限流，等几分钟再点），地址每次可能变。

**PWA 由这些文件组成**

| 文件 | 作用 |
| --- | --- |
| `public/manifest.webmanifest` | 应用名「面试Agent」、`display: standalone`、竖屏、主题色天青、192/512 图标 |
| `public/sw.js` | Service Worker：静态壳 network-first（有网取最新，断网回缓存），`/api` 一律不缓存（题目和通话数据必须实时） |
| `public/icons/icon-192.png`、`icon-512.png` | 主屏幕图标 |
| `public/login.html` | 公网访问的访问码页；本机和同一 WiFi 直连不校验 |
| `public/index.html` 第 5–12 行 | `viewport-fit=cover`、`apple-mobile-web-app-*` 一串 meta、`<link rel="manifest">` |
| `public/style.css` 第 1222–1346 行 | ≤900px：侧栏变**底部九色导航条**（横向滚动、`scroll-snap`、按下 `scale(.94)`、选中项描边+浅底），主区单列，`env(safe-area-inset-*)` 适配刘海/小白条，输入框 16px 防 iOS 聚焦放大，表格横向滚动 |
| `server.js` | `listen(port, '0.0.0.0')` 让局域网可达；公网请求过 `mobileAuth()` 口令校验 |

**已验证**（2026/12/27）：`/`、`/manifest.webmanifest`、`/sw.js`、`/login.html`、`/icons/icon-192.png` 全部 200；局域网 `http://192.168.3.7:7788/` 200；手机视口（390×844）下四个页面截图正常，底部九色导航可直接切换模块。

**注意**：手机能连上，前提是电脑上服务在跑、且手机和电脑在同一网段（公司/学校 WiFi 若开了「客户端隔离」会连不上，换手机热点给电脑连也行）。

## 二十一、安卓 App（APK）：装到手机，任何网络都能用

### 1. 安装
- 安装包：项目根 `运维面试Agent.apk`（桌面上另有一份 `运维面试Agent-安装包.apk`，约 49 KB）
- 传到手机 → 点开安装 → 允许「安装未知来源应用」→ 桌面出现图标 **面试Agent**
- 包名 `com.ops.interview`，版本 1.0，最低 Android 7.0（API 24），targetSdk 33
- 签名方式 v2 + v3（自签）。keystore 在 `D:\androidbuild\ops-release.keystore`（storepass / keypass 均为 `opsagent2026`，alias `opsagent`）——**留好它**，以后升级重打包必须用同一个 keystore，否则手机要先卸载再装

### 2. 第一次打开
- App 里默认服务器地址是局域网 `http://192.168.3.7:7788`
- 手机和电脑同一个 WiFi：直接就能用
- 不在同一网络（或用流量）连不上时：点屏幕上的「服务器地址」→ 粘贴 `公网访问.bat` 给出的 https 地址 → 点「保存并打开」
- 第一次会跳到访问码页面，输入 `958923`，记住 30 天

### 3. 任意网络访问（公网隧道）
- 双击桌面「公网访问（手机任意网络）」，或项目根 `公网访问.bat`
- 脚本做的事：探活 7788 → 起 serveo.net 隧道 → 打印 https 地址和访问码 → 地址自动复制到剪贴板 → 写 `data\public-url.txt`，并打开守护开关 `data\public-tunnel.enabled`
- serveo 连不上会自动切到 localhost.run
- 守护：`scripts\keepalive.ps1` 每 15 秒看一眼，隧道进程掉了自动重连（服务本体也一样）
- 想关掉公网通道：`pwsh -File scripts\public-tunnel.ps1 -Off`
- 已知限制：免费隧道是随机地址，重启/掉线重连后会变。变了就重跑一次「公网访问.bat」，把新地址粘进 App 一次即可

### 4. 重新打包 APK
- APK 源码在 `mobile-apk/`（`build.ps1` + `app/`），构建机在 `D:\androidbuild`（JDK 17 + Android SDK 34 + build-tools 34.0.0）
- 打包：`pwsh -File D:\androidbuild\build.ps1` → 产出 `D:\androidbuild\运维面试Agent.apk`
- 两个坑：构建目录必须是纯英文路径（aapt2 不认中文路径）；Java 代码里不要用 lambda（用 `-bootclasspath android.jar` 编译时找不到 `LambdaMetafactory`，已改成匿名内部类）

---

## 二十二、投递简历（自动筛岗 + 定制简历 + 公司背调）

侧栏第 10 项「投递简历」，一条线走完：**档案 → 筛岗位 → 按 JD 定制简历 → 背调 → 记账**。

### 1. 六个子页

| 子页 | 干什么 | 用不用模型 |
| --- | --- | --- |
| ① 我的档案 | 姓名/城市/目标岗位/薪资/学历/证书/技能/经历/项目 + 简历原文；可「AI 拆成档案字段」「用我的 resume.md」 | 解析时用 |
| ② 岗位筛选 | 按经历给 4 个该投的方向（关键词、级别、济南市场薪资、为什么能投、还缺什么），每个方向配 16 个平台直达链接 | 方向用 |
| ③ JD 打分 | 粘一条 JD，出 0–100 匹配分、命中点、缺口、薪资判断、简历改法、BOSS 打招呼语、邮件正文（都能一键复制） | 用 |
| ④ 定制简历 | 按目标公司/岗位/JD 重写一版简历，输出 Markdown + 可下载 Word | 用 |
| ⑤ 公司背调 | 公司全名 → 公开网页摘要 + 归纳：性质/规模/主营/值得去/要警惕/风险/面试流程/该问 HR 什么/一句话结论/信息置信度 | 用 |
| ⑥ 投递台账 | 公司、岗位、渠道、状态（待投→已投→已回复→约面→…→Offer/已挂）、薪资、日期、备注；统计总投递、近 7 天、有回复、回复率 | 不用 |

### 2. 关于「一键投递」的真实边界（写清楚，别被忽悠）

BOSS 直聘、智联、51job、猎聘、拉勾、58 同城等全部有登录态校验、滑块/短信验证码和反爬风控，**任何第三方程序替用户自动点击投递都是无解的**（技术上会立刻被风控，合规上违反平台协议）。

所以本模块做的是「半自动」，把真正费时间的判断和写文案交给模型，把点击交给你：

1. 模型给关键词 → 每个平台生成**直达搜索链接**（职位名 + 城市已拼好，点开就是搜好的列表页）；
2. 你挑一条岗，把 JD 粘进「③ JD 打分」，模型告诉你值不值得投、差什么、打招呼说什么；
3. 复制打招呼语 → 在平台里粘贴发送（App 里点链接会用系统浏览器打开，登录态是你自己的）；
4. 用「④ 定制简历」生成这一岗专属版本，导出 Word 带上；
5. 记进「⑥ 投递台账」，状态随时改，回复率自动算。

平台参数会随改版变化，链接失效时在站内用同一个关键词重搜即可。济南城市码已内置（BOSS 101120100、智联 736、51job 120200、猎聘 050020）。

### 3. 接口

```
GET  /api/jobs/profile            读档案（含 resume.md 原文）
POST /api/jobs/profile            {profile} 或 {action:"reset"|"fromResume"}
POST /api/jobs/parse              {text} 简历原文 → 结构化档案（不落库，前端确认后再存）
POST /api/jobs/lanes              {profile?} → 4 个岗位方向 + 每个方向的平台矩阵
GET|POST /api/jobs/platforms      {keywords:[]} → 16 平台直达链接（纯本地拼 URL）
POST /api/jobs/match              {jd} → 分数/命中/缺口/薪资/改法/打招呼/邮件
POST /api/jobs/tailor             {company,role,jd,exportDocx} → markdown + docx
POST /api/jobs/backcheck          {company} → report + sources + disclaimer
GET|POST /api/jobs/apps           {item} / {action:"status",id,status} / {action:"delete",id}
```

### 4. 数据文件（都在 data/，不入库）

- `data/job-profile.json` 我的档案
- `data/job-applications.json` 投递台账
- 定制简历 Word 落在配置的 `outputDir`（默认 `C:\Users\15774\Documents\Doubao面试工作台\outputs`），下载走 `/api/output/file?name=...`

### 5. 已知取舍

- 背调来源是公开网页检索摘要 + 模型归纳，**不是工商原始档案**，页面底部有免责提示；重要决策再核企查查/天眼查/看准网原件。
- 模型偶尔会把数字写进打招呼语，prompt 里已加铁律「数字必须来自档案原文」，但仍建议发送前扫一眼。
- 手机端（App / 浏览器）投递简历与桌面同一套界面，窄屏自动单列、六个子页标签横向滑动。


---

## 二十三、求职端升级：真·岗位搜索 + 一键投递（v7）

「投递简历」从「给你平台链接自己找」改成「你输岗位，我抓真实在招岗位给你挑」。

### 1. 抓的是真数据，不是链接

后台跑一个独立的 Chrome（profile 在 `data/job-browser`，与日常浏览器互不干扰），用 CDP（端口 9223）打开平台搜索页，读渲染好的 DOM。不伪造请求、不破解接口、不碰验证码。

| 平台 | 能否抓列表 | 能否一键投 | 说明 |
|---|---|---|---|
| BOSS 直聘 | ✅ | ✅ | 不用登录就能看岗位名；登录后薪资、完整 JD、一键投递全开 |
| 前程无忧 51job | ✅ | 打开平台页投 | 卡片自带 sensorsdata JSON，标题/薪资/公司/地区/标签最全 |
| 猎聘 | ✅ | 打开平台页投 | 城市用 dqs（济南 250020，实测返回「济南-历下区/历城区」） |
| 智联 / 58 / 拉勾 | 只在浏览器里打开 | —— | 结构或反爬差异太大，不硬抓，别做出假数据 |

实测数据量（关键词「linux运维」济南）：BOSS 15 条、51job 20 条、猎聘 41 条。

### 2. 一键投递到底做了什么

1. 打开岗位详情页，等「立即沟通」按钮渲染出来；
2. 如果文案已经是「继续沟通」，直接返回「这个岗位之前投过了」，不重复骚扰 HR；
3. 否则点「立即沟通」——BOSS 会立刻把默认招呼发给 HR（这一步就是「投递成功」）；
4. 接着等聊天页的 `#chat-input` 出现，用 CDP 的 `Input.insertText` 真实键入你写的招呼语，再点 `.btn-send`，把你自己的话补在后面；
5. 回读页面文本校验：招呼语出现在聊天区且输入框已清空，才算真发出。

未登录时点投递会返回 `NEED_LOGIN`，界面自动把登录窗口弹到屏幕中间，扫码/短信登录一次，登录态存进这个 profile 长期复用。

### 3. 界面（② 岗位搜索）

- 顶部：关键词 + 城市（济南/青岛/北京/上海/杭州/深圳）+ 平台下拉 + 「搜岗位」「登录 BOSS」；
- 状态条：后台浏览器是否就绪、BOSS 是否已登录（绿点=已登录）、重新检查、收起浏览器窗口；
- 筛选条：「结果里再筛」（k8s / 双休 / 驻场）+ 经验（1-3 / 3-5 / 不限），前端本地过滤，秒出；
- 结果卡：标题（点开原页）、薪资、公司、地区、经验学历标签；
  - BOSS 岗位：看 JD / 一键投递 / 在浏览器打开 / 记台账；
  - 51job、猎聘岗位：看 JD / 去平台投递 / 记台账（会自动在后台浏览器打开）；
- 底部：投递招呼语输入框，可点「按我的档案生成一句」（纯本地拼接，不调模型）。

### 4. 接口

```
GET  /api/live/status                        {ok,browser,bossLogin,cookies[]}
POST /api/live/search    {keyword,city,platform} → {ok,platform,total,items[{title,url,salary,company,area,tags[],companyUrl}]}
POST /api/live/detail    {url}               → {ok,title,salary,company,companyUrl,city,exp,degree,jd,tags[],hrName,chatBtn,chatting,needLogin}
POST /api/live/apply     {url,greeting}      → {ok,sent,already?,message} 或 {ok:false,code:"NEED_LOGIN"|"NO_BTN",error,loginUrl}
POST /api/live/login                         把登录窗口弹到屏幕中间
POST /api/live/open      {url}               在后台浏览器打开
POST /api/live/hide                          把后台窗口移出屏幕
```

### 5. 已知边界

- 薪资在未登录时不渲染（BOSS 服务端不下发）；登录后正常。
- 一键投递只在 BOSS 可用；其他平台点「去平台投递」由你确认提交。
- BOSS 偶尔弹安全验证：状态条会提示，点「在浏览器打开」手动过一次即可。
- 抓取浏览器窗口默认移出屏幕（-32000,-32000），需要时点「登录 BOSS」或「在浏览器打开」会拉回屏幕中间。

## 二十四、导航重构：十个模块收进四大模块（v8）

原来的十项平铺侧栏太长，尤其是手机上要横向滚动。现在改成**两级结构**，功能一个都没删，只是收进四个大类里。

### 1. 四大模块

| 大模块 | 展开后的功能页 | 拿到手做什么 |
| --- | --- | --- |
| 📘 打卡学习 | 概览 · 学习打卡 · 章节带学 · 视频学习 · 软件包与脚本 | 看总进度、每天打卡、按章学、边看视频边记、下软件包 |
| ✎ 刷题 | 随机刷题 · 模拟面试 | 抽题自测、40 分钟一对一（含实时通话） |
| ▦ 简历 | 简历与话术 · 投递简历 | 改简历、生成话术、实时搜岗 + 一键投递 + 背调 |
| ⚙ 设置 | 设置 | 模型密钥、课程目录、资料目录、日志、局域网 |

- 侧栏点组标题 = 手风琴展开/收起，只保留当前模块展开；子项各自保留原来的浅色底，**不点也能看出颜色差别**。
- 十个功能页的底色仍是原来那十套（天蓝 / 薄荷 / 浅紫 / 粉 / 蜜桃 / 湖绿 / 淡紫 / 柠檬 / 拿铁 / 蓝），只是改成按 `data-view` 精确绑定，不再依赖排列序号。
- 设置模块只有一个页面，所以组标题本身就是入口，不再重复一层。

### 2. 手机端：左上角标题切换

- 底部固定导航条**已移除**，不再把所有模块压在一行。
- 左上角标题区（汉堡 + 模块名 + 页名）点一下，从左侧滑出抽屉；抽屉里就是四大模块 + 子项，点任意子项即切页并自动收起。
- 点遮罩、按 Esc、切页都会关抽屉；抽屉打开时页面不滚动。
- 标题区上方那行小字就是当前所属模块（打卡学习 / 刷题 / 简历 / 设置）。

### 3. 动效

- 抽屉：`transform .32s cubic-bezier(.22,.61,.36,1)`，跟 macOS 侧边栏一个手感。
- 子项折叠用 `max-height + opacity` 过渡，展开/收起不跳。
- 子项 hover 右移 1px、按下缩到 0.985，选中项左侧 3px 竖条从 0 长到 60%。

### 4. 改动的文件

- `public/index.html`：侧栏 `nav` 改成 JS 渲染的容器，topbar 换成可点的标题区（`#titleSwitch` / `#viewGroup` / `#titleChevron`），新增 `#navMask` 遮罩。
- `public/app.js`：新增 `GROUPS`（四组定义）、`renderNav()`、`syncNav()`、`navOpen()`；`goView()` 同步组名与手风琴；`moveGlider()` 在没有选中的子项时自动隐藏滑块；`bind()` 里接管组标题点击、标题区开抽屉、遮罩/Esc 关闭。
- `public/style.css`：新增「四级导航层」段落（组容器、组标题、子项折叠、四组配色、十色 `[data-view]` 绑定），并把 ≤900px 的旧底部导航规则整体改写成左上角抽屉；顺带修掉手机端「章节掌握度」行溢出屏幕的老问题。

### 5. 自检

- 桌面 1440×1010：四组正常，默认展开「打卡学习」且「概览」选中，点「简历」组头会收起其它组、展开两个子项，点「投递简历」标题/组名/主题色同步。
- 手机 390×844：默认侧栏在屏幕外（left=-341），标题区可点；打开后抽屉 left=0、出现遮罩；点子项切页后抽屉自动关闭；横向无溢出（scrollWidth=clientWidth）。


## 二十五、更新记录收进弹层 + 手机实时通话拿到麦克风（v9）

### 1. 题库更新记录不再往下堆

以前每更新一次，概览页「题库订阅」下面就会多一段记录，越用越长。现在：

- 概览页只留一个按钮，文案直接带次数：**更新记录（6）**。
- 点开是一个独立弹层（桌面居中卡片，手机从底部滑上来），里面只列**最近 8 次**，标题下写明「共 N 次 · 下面只列最近 8 次」。
- 点右上角 ×、点遮罩、按 Esc 都能关；打开时背景不滚动。
- 概览页的 DOM 里已经没有任何记录节点（`#bankUpdateList` 整体挪进弹层），所以更新 100 次页面长度也不变。

### 2. 手机端麦克风：原因是 http，不是权限

之前手机点「一对一通话」提示拿不到麦克风。手机上系统权限已经给了，问题在浏览器规则：

> 浏览器/WebView 只在**安全上下文**（`https://` 或 `localhost`）里提供 `navigator.mediaDevices`。用 `http://192.168.3.6:7788` 打开时这个对象根本不存在，`getUserMedia` 连调用机会都没有。

所以不是「权限没给」，是「地址不对」。改法：

1. 服务端同一条路由再起一个 **HTTPS 监听，端口 8443**（`server.js` 里 `handler` 抽出来，`http.createServer(handler)` + `https.createServer(cert, handler)`）。
2. 证书是自签的，放在 `data/certs/server.crt|server.key`（SAN 含 localhost、127.0.0.1、192.168.3.6 及两个 VMware 网段），用 Git 自带 openssl 生成，有效期 10 年。换 Wi-Fi 后 IP 变了重跑一次 openssl 即可。
3. App 侧：`WebViewClient.onReceivedSslError` 直接 `proceed()`（自己的服务，自签放行）；默认地址改成 `https://192.168.3.6:8443`；连接失败页多给一个「先用 http 打开（没有麦克风）」的兜底按钮。
4. 前端 `call.js` 的 `ensureMic()` 现在会先判断 `navigator.mediaDevices` 是否存在，并把失败原因分开说：非 https → 提示换 https 地址；`NotAllowedError` → 提示去系统设置/地址栏放行；`NotFoundError` → 提示设备被占用。

启动日志现在会列出两条地址：

```
手机（同一 Wi-Fi）：http://192.168.3.6:7788          ← 只能看页面
手机（同一 Wi-Fi，能用麦克风）：https://192.168.3.6:8443  ← 通话用这条
```

### 3. APK v1.2

- `versionCode 3` / `versionName 1.2`，包名不变 `com.ops.interview`，签名不变（可直接覆盖安装）。
- 权限：INTERNET、ACCESS_NETWORK_STATE、**RECORD_AUDIO**、MODIFY_AUDIO_SETTINGS。
- 首次打开会申请麦克风；系统里已允许过的话不会再弹。
- 装好之后如果还是旧地址，进失败页点「设置服务器地址」，填 `https://192.168.3.6:8443` 即可（之后会记住）。

### 4. 自检

- https 8443：`curl -k https://192.168.3.6:8443/` → 200，`/api/state` → 200，内网直连不需要访问码。
- 弹层：概览 DOM 内 `#bankUpdateList` 已不存在于 `#view-home`；按钮文案「更新记录（6）」；打开后 `body.rec-open` 锁定滚动；手机 390×844 弹层底部贴齐 844、宽度 390。
- APK：`aapt2 dump badging` 确认 versionCode 3 / 1.2 / RECORD_AUDIO；`classes.dex` 内含 `8443`、`OpsInterviewApp/1.2`、`useHttp`、`onReceivedSslError`。
> 覆盖安装时，App 会把老版本记下的 `http://局域网IP:7788` 自动改写成 `https://局域网IP:8443`（`upgradeToHttps()`），所以升到 v1.2 后不用手动改地址就有麦克风；公网/域名地址不会被改。


---

## 二十六、手机端「听不到教练说话」修复（v10）

### 1. 真因：二进制接口缺失，TTS 从来没合成成功过

- `handleTTS()` 的百度分支写着 `Buffer.from(await r.arrayBuffer())`，但项目自带的 `scripts/net-resilient.js` 里
  `netFetch()` 返回的是一个**仿 fetch 对象**，只有 `text()` / `json()`，**没有 `arrayBuffer()`**。
- 结果每次请求都抛 `r.arrayBuffer is not a function` → 接口返回 `code: "TTS"` 400/500 → 前端拿不到音频 →
  退到 `window.speechSynthesis`（安卓 WebView 不支持）→ 通话全程静音。桌面 Chrome 有系统语音顶着，所以不容易发现。
- 修法：`netFetch()` 现在保留原始 `Buffer`，并补上 `arrayBuffer()` 与 `buffer()`；音频/图片这类二进制接口就能拿到真字节。

实测：
```
GET /api/voice/tts?text=…&voice=baidu&rate=1  → 200 audio/mpeg 31,104 字节 头 FF F3（MPEG）
GET /api/voice/tts?text=…&voice=siliconflow   → 200 audio/mpeg 12,960 字节（无密钥自动回落百度）
第二次同句                                    → 11ms（命中 data/tts-cache）
```

### 2. 音色回落 + 配置校正

- `voice=siliconflow` 但 `config.asrKey` 为空（或调用失败/欠费）时，服务端自动回落 `baidu`（度小美），
  不再返回 `NO_TTS_KEY` 让前端失声；`data/config.json` 的 `ttsVoice` 已改为 `baidu`。

### 3. 前端播放加固（`public/call.js`）

- `unlockAudio()`：点「一对一通话」那一次手势里，用一段 44 字节静音 wav 把 `<audio id="ttsPlayer">` 解锁，
  之后程序化播放才被允许（安卓 WebView / iOS 都要求）。
- `playNext()` 复用这一个 `<audio>`（`src → load() → play()`），不再每句 `new Audio()`。
- 被自动播放策略拦（`NotAllowedError`）时，这句塞回队头并提示「点一下画面，教练就接着说」，
  用户点一下通话画面即补播；不再一失败就整通哑掉。
- 连续 3 句合成失败才退系统语音；单句失败只提示不换轨。
- `clearAudio()` 不再 `revokeObjectURL`（缓存的 blob 被 revoke 会让同一句再播变哑）。
- 试听 `selftest()` 也会先解锁音频。

### 4. APK v1.3

- `versionCode 4` / `versionName 1.3`，签名不变可直接覆盖安装。
- `MainActivity.onCreate` 增加 `setVolumeControlStream(AudioManager.STREAM_MUSIC)`：
  音量键调的是媒体音量，朗读不会走通话音量导致偏小/无声。

### 5. 自检结论

- 无手势直接播 → `NotAllowedError`（符合预期，真机点按钮不会）。
- 在用户手势里调用 → `<audio>` `paused:false`，`currentTime` 1.5 → 4.0，`duration 4.2s`，`tts.error` 为空，
  即**服务端合成 → blob → 播放**整链真实出声。
- `sw.js` 缓存版本升到 `v2`，并把 `call.js` 纳入预缓存，避免手机上跑到旧脚本。

---

## 二十七、视频学习：按原文件夹层级展示（v11）

- 之前：`/api/videos/local` 只返回扁平列表，前端再按 `inferChapter()` 猜章节分组，猜错就乱、层级也丢了。
- 现在：`scanVideos()` 递归时顺手构建**真实目录树**，接口多返回一个 `tree` 字段（`{ name, rel, count, dirs[], files[] }`），
  `items` 仍然保留，老逻辑不受影响。
- 排序按资源管理器习惯：**文件夹在前**，同级用 `Intl.Collator('zh-Hans-CN', { numeric: true })` 自然序，
  所以「第2节」排在「第10节」前面、「01_ 02_」也按数字走。
- 前端 `videoTree()` 渲染成可折叠树：文件夹行带计数徽标、CSS 三角箭头（不依赖字体字形）、层级用 `--depth` 缩进；
  列表顶部加「全部收起 / 全部展开」按钮，554 个文件时也能一键收起来按课程浏览。
- 窄屏修了长文件名顶出卡片的问题（`.vt` 加 `min-width:0` + `overflow:hidden`）。
- 实测：`A:\BaiduNetdiskDownload` → 6 个顶层目录、9 个目录节点、**554 个视频**，与资源管理器一致；
  标题行顺序 `数据中心（IDC）服务器工程师课程_尚诚云IT课堂 → …RAID硬件故障维修BIOS → …机房IT建设交付运维实战课 → …`

---

## 二十八、同名单层目录自动合并 + 手机端视频全屏（v12 / APK 1.4）

### 1. 同名单层目录合并
- 网盘下载常见 `XX课程/XX课程/第1节…` 这种套一层的结构，看起来像重复。
- `scanVideos()` 末尾加规则：**自己没文件 + 只有一个子目录 + 子目录名完全相同** → 就地把子目录内容提上来，只保留一层。
- 只合并「完全同名」的；像 `运维聚云高科/五月十五日 早晨 docker flannel 搭建成功.mp4等多个文件` 名字不同，保持原样。
- 实测：合并前 9 个目录节点 → 合并后 **7 个**，视频仍是 554 个，`同名嵌套剩余 0`。

### 2. 手机端视频全屏
之前手机端不能全屏有两个原因：
1. `AndroidManifest.xml` 里 activity 是 `screenOrientation="portrait"`，WebView 里的 video 全屏没有容器接管；
2. 页面没有全屏入口，`<video>` 自带的全屏按钮在 WebView 里回调 `onShowCustomView`，但 MainActivity 没实现。

改动：
- **网页**：播放条右侧加「全屏」按钮（双击视频也能全屏），逻辑 `requestFullscreen → webkitRequestFullscreen → webkitEnterFullscreen` 依次回退；
  进入全屏后尝试 `screen.orientation.lock('landscape')`，手机浏览器也能转横屏；`:fullscreen` 时铺满 100vw×100vh。
- **APK**：`WebChromeClient.onShowCustomView/onHideCustomView` 接管全屏 —— 盖一层黑底 `FrameLayout`、隐藏 WebView、
  `FLAG_FULLSCREEN + FLAG_KEEP_SCREEN_ON`、`setRequestedOrientation(SENSOR_LANDSCAPE)`；退出时恢复竖屏。
  `onKeyDown` 里返回键先退全屏再退页面；`configChanges` 增加 `smallestScreenSize|screenLayout|uiMode`，转屏不重建页面。
- **顺手修的手机体验**：手机是上下排布，554 个视频会把播放器推到很下面，点完以为没反应 —— 现在窄屏点视频会自动
  把播放器滚到视口中间（`scrollIntoView`），播放条只显示文件名（完整路径进 `title`），不再占四行。

### 3. 实测
- 桌面：`document.fullscreenElement.id === 'player'`，1440×1010 铺满。
- 手机 390×844：点视频后 `scrollY 0 → 466`、播放器 `top 329 / bottom 515` 在视口内、`paused:false / readyState:4`（真在播）；
  点「全屏」后 `fs:true`。
- APK v1.4：`versionCode 5 / versionName 1.4`，dex 内 `onShowCustomView`、`CustomViewCallback`、`setRequestedOrientation`、`OpsInterviewApp/1.4` 均命中。

## 答案补全 + PDF 底色标注还原 + 长答案不再被框住（v21）

1. **答案按《面试题.pdf》原文补全**：`scripts/pdf-answer-extract2.py` 以 PDF 目录 425 条当游标，按页面坐标把题干、答案、批注拉成一条线性流，抽出 425 道题的完整答案（含 PDF 里的荧光笔批注）；`scripts/merge-pdf-answers.py` 再做串题截断、长度上限、相邻重复行去重，只替换「PDF 明显更完整」的题。本轮实际补全 **28 道**（Q133 Zookeeper 551→2051 字、Q309 Docker 与虚拟机 46→573 字等）。
2. **底色标注原样显示**：PDF 上的粉/黄/红高亮批注被抽成 `[[hl:y]]…[[/hl]]` 标记写进答案，前端 `md()` 支持跨行转换，渲染成 `<mark class="qa-hl hl-y|p|r">` 荧光笔底纹；共 **26 道题**带底色。
3. **长答案不再被 62vh 小框框住**：`.chapter-qa` 与 `.note-body` 去掉 `max-height:62vh/overflow:auto`，改为自然高度整页下滑；答案里的 PDF 折行按段落合并（中文不留多余空格），不再一行一个 `<p>`。
4. **题库归位**：月更曾把 4 道新题写到「容器与 Kubernetes / 监控告警 / 安全合规 / Linux 性能」这些自造部分名下（Q636–Q639），已按内容并入四部分末尾，难度统一成基础/进阶/高阶；`scripts/fix-bank-domains.cjs` 可复现。当前 **638 题**：339（Linux）/110（OpenStack）/170（K8S）/19（项目与模拟面试）。
5. **清理批注噪声**：`scripts/clean-answer-noise.cjs` 删掉被荧光笔包住的单字母残留（PDF 批注作者标记）；Q635 的 PDF 版被竖排拆成单字碎片，回滚成上一轮手写的通顺版。
6. 静态资源版本 `?v=22`、`sw.js` 缓存 `ops-interview-agent-v11`；脚本备份 `data/bank.backup-before-answerfix.json`、`data/bank.backup-before-domainfix.json`。

## 视频学习：上一集 / 下一集 / 快进 / 倍速 / 连播（v23–v25）

播放器工具条（视频下方）现在是一整排按钮：

| 按钮 | 作用 |
|---|---|
| ⏮ 上一集 / 下一集 ⏭ | 按「列表显示顺序」换集，也就是你资源管理器里的文件夹顺序：文件在前、子目录在后；切完自动高亮并把列表滚到那一行 |
| ⏪ 10s / 10s ⏩ | 后退 / 快进 10 秒（按住 Shift 点 = 30 秒） |
| 1x | 点一下循环切换 1 → 1.25 → 1.5 → 2 倍速，换集后保持当前倍速 |
| 连播 · 开 | 播完自动播下一集，可关 |
| 全屏 | 和播放器右上角的「全屏」一样 |

- 实现：`playRel()` 统一负责换集（桌面、手机、上下集、连播都走它），`stepVideo(±1)` 在 `S.video.files` 扁平列表里找前后一条，`seekBy()` 做时间跳转；`scanVideos()` 扫描后按渲染顺序（先文件后子目录）把列表拍平成 `S.video.files`。
- 键盘：播放器获得焦点后，← → 快退/快进 10 秒（+Shift 30 秒），Alt+← → 上一集/下一集。
- 布局：工具条两行——第一行文件名，第二行按钮；桌面右对齐，手机左对齐换行，7 个按钮全部可见。
- 版本：`?v=25`、`sw.js` 缓存 `ops-interview-agent-v14`。

## 旋转全屏下的播放控制（v27–v29）

- 手机竖着看横视频（`body.vfull.rot`）时，浮层操作条 `#fsBar` 提供：`⏮ 上集 / −10s / 播放·暂停 / +10s / 下集 ⏭ / ↻ 翻转 / 退出`，按 4+3 两行排在屏幕底部。
- 右下角一个小三角 `#fsToggle`（`▾`）：点一下整套控制（操作条 + 三角）**一起消失**，画面全干净；再点一下画面（视频区域任意处）又全部回来 —— 和常见播放器一致。三角点击与画面点击都走 `setBarShown()`，状态记在 `#fsBar.dataset.open`。
- 手机已经转成横屏（非旋转全屏）时浮层全藏，只用播放器自带工具条（里面有上一集/快进/倍速/连播/退出全屏）。
- 单击画面切换控制条显隐（200ms 延迟判定），双击仍然退出全屏 —— dblclick 里会 `clearTimeout(tapTimer)`，不会连点两次误触。
- 每次进全屏默认显示控制条；窗口尺寸或方向变化后 `refitFullscreen` 会重新跑 `applyRotate + syncFullButtons`，按钮不会丢。
