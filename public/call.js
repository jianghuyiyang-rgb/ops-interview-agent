/**
 * 实时一对一通话（免按住说话）
 * 麦克风常开 → 静音自动断句 → 识别 → 走页面原有对话流 → 边生成边朗读 → 挂断生成 Word 纪要
 * 依赖 app.js 暴露的全局：S / sendChapter / sendInterview / toast / md
 */
const Call = (() => {
  const state = {
    active: false,
    kind: 'chapter',
    phase: 'idle', // idle | listening | transcribing | thinking | speaking
    stream: null,
    audioCtx: null,
    analyser: null,
    recorder: null,
    chunks: [],
    vadTimer: null,
    silenceMs: 0,
    speechMs: 0,
    bargeMs: 0,
    startedAt: 0,
    timerId: null,
    muted: false,
    autoTurn: true,
    discard: false,
    lastSentLen: 0,
    speakQueue: [],
    speaking: false,
    voices: [],
    voice: null,
    rate: 1,
    transcript: [],
    lastUser: '',
    lastCoach: '',
    ttsPlaying: false,
    ttsAudio: null,
    ttsUrl: null,
    ttsFallback: false,
    ttsFails: 0,
    player: null,
    gestureArmed: false,
    ttsCache: new Map(),
    minutesBusy: false,
    canVoice: false
  };

  /* 一段 44 字节的静音 wav：在用户手势里播一次，把这个 <audio> 元素「解锁」，
     之后 WebView / iOS 才允许程序化播放 TTS 音频（否则会静默失败） */
  const SILENT_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAgD4AAAB9AAACABAAZGF0YQAAAAA=';

  function audioPlayer() {
    if (state.player) return state.player;
    let node = el('ttsPlayer');
    if (!node) {
      node = document.createElement('audio');
      node.id = 'ttsPlayer';
      node.setAttribute('playsinline', '');
      node.preload = 'auto';
      node.style.display = 'none';
      document.body.appendChild(node);
    }
    state.player = node;
    return node;
  }

  /** 必须在点击「一对一通话」那次手势里调用，否则后面每句都会被系统拦掉 */
  function unlockAudio() {
    try {
      const player = audioPlayer();
      player.muted = false;
      player.src = SILENT_WAV;
      const p = player.play();
      if (p && p.catch) p.catch(() => { /* 解锁失败就等下一次手势 */ });
      // iOS/部分 WebView 还要 AudioContext.resume
      if (state.audioCtx && state.audioCtx.state === 'suspended') state.audioCtx.resume().catch(() => {});
    } catch (error) { /* 忽略 */ }
  }

  function el(id) {
    return document.getElementById(id);
  }

  function setStatus(text) {
    const node = el('callStatus');
    if (node) node.textContent = text;
  }

  function setMood(mood) {
    const robot = el('callRobot');
    if (robot) robot.dataset.mood = mood;
  }

  function setLine(which, text, streaming = false) {
    const line = el(which === 'user' ? 'callLineUser' : 'callLineCoach');
    if (!line) return;
    const span = line.querySelector('span');
    if (!span) return;
    span.textContent = text ? plain(text) : '…';
    span.dataset.streaming = String(Boolean(streaming));
    line.dataset.on = String(Boolean(text));
  }

  /** 字幕只留人话：去掉 markdown 记号，代码块压成一句提示 */
  function plain(text) {
    return String(text || '')
      .replace(/```[\s\S]*?```/g, '（代码见屏幕）')
      .replace(/\[(.*?)\]\([^)]*\)/g, '$1')
      .replace(/[*_`>#|]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function phaseClass(phase) {
    const card = el('callOverlay');
    if (card) card.dataset.phase = phase;
    const pill = el('callState');
    if (pill) pill.textContent = phase === 'listening' ? '● 通话中' : phase === 'speaking' ? '● 教练在说' : '● 通话中';
  }

  function tickTimer() {
    const seconds = Math.floor((Date.now() - state.startedAt) / 1000);
    const node = el('callTimer');
    if (node) {
      node.textContent = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
    }
  }

  /* ------------------------------------------------------------ 波形 */
  function drawWave() {
    const canvas = el('callWave');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    if (!state.analyser) {
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#d9e2f2';
      ctx.beginPath();
      ctx.moveTo(0, h / 2);
      ctx.lineTo(w, h / 2);
      ctx.stroke();
      return;
    }
    const data = new Uint8Array(state.analyser.frequencyBinCount);
    state.analyser.getByteTimeDomainData(data);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = state.muted ? '#c3ccdd' : state.phase === 'speaking' ? '#2f6bff' : '#12b48a';
    ctx.beginPath();
    for (let i = 0; i < data.length; i += 1) {
      const x = (i / data.length) * w;
      const y = h / 2 + ((data[i] - 128) / 128) * (h / 2 - 4);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    if (state.active) requestAnimationFrame(drawWave);
  }

  function level() {
    if (!state.analyser) return 0;
    const data = new Uint8Array(state.analyser.frequencyBinCount);
    state.analyser.getByteTimeDomainData(data);
    let sum = 0;
    for (let i = 0; i < data.length; i += 1) {
      const v = (data[i] - 128) / 128;
      sum += v * v;
    }
    return Math.sqrt(sum / data.length);
  }

  /* ------------------------------------------------------------ 朗读（自然音色） */
  function loadVoices() {
    if (!window.speechSynthesis) return;
    state.voices = window.speechSynthesis.getVoices() || [];
    const zh = state.voices.filter((v) => /zh|Chinese|Xiaoxiao|Huihui|Kangkang|Yunxi|Yaoyao/i.test(v.lang + v.name));
    const want = String(S.config?.ttsVoice || '');
    state.voice =
      (want === 'system-male' && zh.find((v) => /Kangkang|Yunxi|male/i.test(v.name))) ||
      zh.find((v) => /Xiaoxiao|Huihui|Yaoyao/i.test(v.name)) ||
      zh[0] ||
      null;
  }

  /** 念出来之前先“洗”一遍：去掉 markdown、代码块、分隔线、表格 */
  function speakable(text) {
    return String(text || '')
      .replace(/```[\s\S]*?```/g, '。代码我放屏幕上了。')
      .replace(/`([^`]*)`/g, '$1')
      .replace(/^\s*\|.*\|\s*$/gm, '')
      .replace(/^\s*[-=*_]{3,}\s*$/gm, '')
      .replace(/^\s*#{1,6}\s*/gm, '')
      .replace(/^\s*[-*+]\s+/gm, '')
      .replace(/\*\*|__|~~|[|>]/g, '')
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
      .replace(/[ \t]+/g, ' ')
      .replace(/\s*\n\s*/g, '\n')
      .trim();
  }

  function splitSentences(text) {
    return speakable(text)
      .split(/\n+|(?<=[。！？!?；;])\s*/)
      .map((s) => s.trim())
      .filter((s) => s.length > 1 && /[\u4e00-\u9fa5A-Za-z0-9]/.test(s));
  }

  function ttsVoice() {
    return String(S.config?.ttsVoice || 'baidu');
  }

  function ttsRate() {
    return Number(S.config?.ttsRate || 1) || 1;
  }

  function clearAudio() {
    if (state.ttsAudio) {
      state.ttsAudio.onended = null;
      state.ttsAudio.onerror = null;
      try { state.ttsAudio.pause(); } catch (error) { /* 忽略 */ }
      state.ttsAudio = null;
    }
    // 不 revoke：这个 url 可能还在 ttsCache 里，revoke 了同一句再播就哑了
    state.ttsUrl = null;
  }

  /** 一路走完后：恢复听话，或者收尾 */
  function afterSpeech() {
    state.speaking = false;
    state.ttsPlaying = false;
    if (!state.active) return;
    resumeListening();
  }

  function speakSystem(text, done) {
    if (!window.speechSynthesis) {
      done?.();
      return;
    }
    const utter = new SpeechSynthesisUtterance(text);
    if (state.voice) utter.voice = state.voice;
    utter.lang = state.voice?.lang || 'zh-CN';
    utter.rate = ttsRate();
    utter.pitch = 1;
    let finished = false;
    const end = () => {
      if (finished) return;
      finished = true;
      done?.();
    };
    utter.onend = end;
    utter.onerror = end;
    window.speechSynthesis.speak(utter);
  }

  function saySentences(sentences) {
    if (!sentences || !sentences.length) return;
    for (const sentence of sentences) state.speakQueue.push(sentence);
    state.speaking = true;
    if (!state.ttsPlaying) playNext();
  }

  /** 取一句的音频地址；同一句只合成一次，播过的留在缓存里 */
  async function ttsUrlFor(text) {
    const key = `${ttsVoice()}|${ttsRate()}|${text}`;
    const ready = state.ttsCache.get(key);
    if (ready && ready !== 'pending') return ready;
    if (ready === 'pending') {
      for (let i = 0; i < 100 && state.ttsCache.get(key) === 'pending'; i += 1) {
        await new Promise((r) => setTimeout(r, 60));
      }
      const value = state.ttsCache.get(key);
      return value && value !== 'pending' ? value : null;
    }
    state.ttsCache.set(key, 'pending');
    try {
      const res = await fetch(
        `/api/voice/tts?text=${encodeURIComponent(text)}&voice=${encodeURIComponent(ttsVoice())}&rate=${ttsRate()}`,
        { signal: AbortSignal.timeout(25000) }
      );
      const type = res.headers.get('content-type') || '';
      if (!res.ok || !type.includes('audio')) throw new Error(`朗读服务不可用（HTTP ${res.status}）`);
      const blob = await res.blob();
      state.lastTtsBytes = blob.size;
      state.lastTtsError = '';
      const url = URL.createObjectURL(blob);
      // 缓存太旧就回收，避免长时间通话漏内存
      if (state.ttsCache.size > 24) {
        for (const [k, v] of state.ttsCache) {
          if (v !== 'pending' && v !== url) {
            try { URL.revokeObjectURL(v); } catch (error) { /* 忽略 */ }
            state.ttsCache.delete(k);
            break;
          }
        }
      }
      state.ttsCache.set(key, url);
      return url;
    } catch (error) {
      state.ttsCache.delete(key);
      throw error;
    }
  }

  /** 下一句提前合成，播放时几乎无缝衔接 */
  function prefetchNext() {
    if (state.ttsFallback || ttsVoice().startsWith('system')) return;
    const next = state.speakQueue[0];
    if (!next) return;
    ttsUrlFor(next).catch(() => { /* 失败就让播放时走兜底 */ });
  }

  async function playNext() {
    if (!state.speakQueue.length) {
      afterSpeech();
      return;
    }
    const text = state.speakQueue.shift();
    state.ttsPlaying = true;

    if (state.ttsFallback || ttsVoice().startsWith('system')) {
      speakSystem(text, () => playNext());
      return;
    }

    try {
      const url = await ttsUrlFor(text);
      if (!url) throw new Error('没拿到音频');
      const player = audioPlayer();
      state.ttsAudio = player;
      state.ttsUrl = url;
      player.onended = () => {
        state.ttsAudio = null;
        playNext();
      };
      player.onerror = () => {
        state.ttsAudio = null;
        state.ttsFails += 1;
        if (state.ttsFails >= 3) state.ttsFallback = true;
        speakSystem(text, () => playNext());
      };
      // 换 src 后要 load 一次，WebView 里不 load 偶尔不播
      player.src = url;
      try { player.load(); } catch (error) { /* 忽略 */ }
      await player.play();
      state.ttsFails = 0;
      prefetchNext();
    } catch (error) {
      state.lastTtsError = error.message;
      const name = error && error.name ? error.name : '';
      // 被系统的自动播放策略拦了：这句塞回队头，等用户点一下画面再播（安卓 WebView 没有系统语音可退）
      if (name === 'NotAllowedError' || /not allowed|gesture/i.test(String(error.message || ''))) {
        state.speakQueue.unshift(text);
        armGestureRetry();
        const tip = el('callTip');
        if (tip && state.active) tip.textContent = '点一下画面，教练就接着说（手机浏览器要求先点一下才允许出声）';
        return;
      }
      state.ttsFails += 1;
      // 单句失败先当偶发（网络抖一下），连续 3 句失败才彻底切到系统语音
      if (state.ttsFails >= 3) state.ttsFallback = true;
      const tip = el('callTip');
      if (tip && state.active) {
        tip.textContent = `朗读没出声（${error.message}），可以先看下面文字，我这边继续往下问。`;
      }
      speakSystem(text, () => playNext());
    }
  }

  /** 用户点一下通话画面就补播刚才被拦的那句 */
  function armGestureRetry() {
    if (state.gestureArmed) return;
    const box = el('callOverlay');
    if (!box) return;
    state.gestureArmed = true;
    const retry = () => {
      state.gestureArmed = false;
      if (!state.active) return;
      unlockAudio();
      if (!state.ttsPlaying && state.speakQueue.length) playNext();
    };
    box.addEventListener('click', retry, { once: true });
  }

  function stopSpeaking() {
    state.speakQueue = [];
    state.speaking = false;
    state.ttsPlaying = false;
    if (state.ttsAudio) {
      state.ttsAudio.onended = null;
      state.ttsAudio.onerror = null;
      try { state.ttsAudio.pause(); } catch (error) { /* 忽略 */ }
      state.ttsAudio = null;
    }
    state.ttsUrl = null;
    if (window.speechSynthesis) window.speechSynthesis.cancel();
  }

  /* ------------------------------------------------------------ 录音 */
  async function ensureMic() {
    if (state.stream) return true;
    // 浏览器只在「安全上下文」给麦克风：http://局域网IP 下 navigator.mediaDevices 根本不存在
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setStatus('这个地址不给麦克风');
      el('callTip').textContent = window.isSecureContext
        ? '这个浏览器不支持录音，换 Chrome / Edge / 系统相册里的浏览器试试，或者用下面输入框打字。'
        : '现在是 http 地址，浏览器不会给麦克风。把地址换成 https 那条（电脑上启动日志里的 https://…:8443，App 里点「设置服务器地址」改一次就好），麦克风就能用了。';
      return false;
    }
    try {
      state.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });
      state.audioCtx = state.audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const source = state.audioCtx.createMediaStreamSource(state.stream);
      state.analyser = state.audioCtx.createAnalyser();
      state.analyser.fftSize = 1024;
      source.connect(state.analyser);
      return true;
    } catch (error) {
      const name = error && error.name ? error.name : '';
      setStatus('拿不到麦克风权限');
      el('callTip').textContent = name === 'NotAllowedError'
        ? '麦克风被拒了。手机设置里给这个应用「使用期间允许」，或在浏览器地址栏的锁图标里把麦克风改成允许，再点一次通话。'
        : name === 'NotFoundError'
          ? '没找到麦克风设备，检查一下有没有插着/被别的应用占用。'
          : '麦克风没打开。可以直接用下面的输入框打字，功能一样。';
      return false;
    }
  }

  function setPhase(phase, text) {
    state.phase = phase;
    phaseClass(phase);
    if (text) setStatus(text);
    setMood(phase);
    drawWave();
  }

  function startListening() {
    if (!state.active || state.muted || !state.canVoice) return;
    if (!state.stream || state.recorder) return;
    if (state.phase === 'thinking' || state.phase === 'transcribing') return;
    state.chunks = [];
    let recorder;
    try {
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
      recorder = new MediaRecorder(state.stream, { mimeType: mime, audioBitsPerSecond: 64000 });
    } catch (error) {
      setStatus('这台浏览器不支持录音');
      return;
    }
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size) state.chunks.push(event.data);
    };
    recorder.onstop = () => {
      const blob = new Blob(state.chunks, { type: 'audio/webm' });
      state.chunks = [];
      state.recorder = null;
      if (state.discard) {
        state.discard = false;
        return;
      }
      if (blob.size < 1400) {
        if (state.active) setTimeout(() => startListening(), 120);
        return;
      }
      transcribe(blob);
    };
    state.recorder = recorder;
    recorder.start();
    setPhase('listening', '我在听，你停下来我就接话');
    setLine('user', '');
    state.silenceMs = 0;
    state.speechMs = 0;
    state.bargeMs = 0;

    clearInterval(state.vadTimer);
    state.vadTimer = setInterval(() => {
      if (!state.active) return;
      const lv = level();

      // 教练说话时你插话：直接打断，切回听你说
      if (state.phase === 'speaking') {
        if (lv > 0.13) {
          state.bargeMs += 120;
          if (state.bargeMs > 700) {
            state.bargeMs = 0;
            stopSpeaking();
            if (state.recorder && state.recorder.state === 'recording') {
              state.discard = true;
              try { state.recorder.stop(); } catch (error) { /* 忽略 */ }
            }
            setTimeout(() => startListening(), 60);
          }
        } else {
          state.bargeMs = 0;
        }
        return;
      }

      if (state.phase !== 'listening') return;
      if (lv > 0.02) {
        state.speechMs += 120;
        state.silenceMs = 0;
      } else if (state.speechMs > 260) {
        state.silenceMs += 120;
        if (state.silenceMs > 1200) stopListening();
      }
      if (state.speechMs > 30000) stopListening();
    }, 120);
  }

  function stopListening() {
    clearInterval(state.vadTimer);
    if (state.recorder && state.recorder.state === 'recording') {
      state.recorder.stop();
      setPhase('transcribing', '识别中…');
    }
  }

  async function transcribe(blob) {
    try {
      const res = await fetch('/api/voice/asr', {
        method: 'POST',
        headers: { 'content-type': 'audio/webm' },
        body: blob,
        signal: AbortSignal.timeout(30000)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) throw new Error(data.error || `HTTP ${res.status}`);
      const text = String(data.text || '').trim();
      if (!text) {
        if (state.active) startListening();
        return;
      }
      sendUserText(text);
    } catch (error) {
      const noKey = /密钥|NO_ASR_KEY/.test(error.message);
      setPhase('idle', noKey ? '还没配语音识别密钥，可以先打字' : `识别失败：${error.message.slice(0, 40)}`);
      el('callTip').textContent = noKey
        ? '想直接说话：设置 → 语音通话 → 填语音识别密钥（硅基流动有免费额度）。现在先用下面输入框打字，教练会读出来。'
        : '识别没成功，可以直接打字继续。';
      if (!noKey && state.active) setTimeout(() => startListening(), 800);
    }
  }

  function sendUserText(text) {
    const clean = String(text || '').trim();
    if (!clean) return;
    if (state.recorder && state.recorder.state === 'recording') {
      state.discard = true;
      clearInterval(state.vadTimer);
      try { state.recorder.stop(); } catch (error) { /* 忽略 */ }
    }
    state.lastUser = clean;
    state.transcript.push({ role: 'user', text: clean, at: Date.now() });
    setLine('user', clean);
    setLine('coach', '');
    state.lastSentLen = 0;
    state.lastCoach = '';
    setPhase('thinking', '教练在想…');
    if (state.kind === 'interview') sendInterview(clean);
    else sendChapter(clean);
  }

  function resumeListening() {
    if (!state.active || state.muted) return;
    if (state.phase === 'thinking' || state.phase === 'transcribing') return;
    if (!state.canVoice) {
      setPhase('idle', '接着打字就行；想直接说话，去设置填语音识别密钥');
      return;
    }
    if (!state.autoTurn && state.kind === 'interview') {
      setPhase('idle', '你说完我再答，接着说就行');
    }
    setTimeout(() => startListening(), 220);
  }

  /* ------------------------------------------------------------ 模型输出回调 */
  function onModelText(full) {
    if (!state.active) return;
    if (state.phase !== 'speaking') setPhase('speaking', '教练在说（你随时可以插话）');
    state.lastCoach = String(full || '');
    const tail = state.lastCoach.slice(-140);
    setLine('coach', tail, true);

    const fresh = state.lastCoach.slice(state.lastSentLen);
    if (!fresh) return;
    const complete = fresh.match(/[^。！？!?；;\n]*[。！？!?；;\n]/g) || [];
    if (complete.length) {
      state.lastSentLen += complete.join('').length;
      saySentences(splitSentences(complete.join('')));
    }
  }

  function onModelDone(full) {
    if (!state.active) return;
    const text = String(full || state.lastCoach || '');
    const rest = text.slice(state.lastSentLen).trim();
    state.lastSentLen = text.length;
    state.lastCoach = text;
    setLine('coach', text.slice(-160));
    state.transcript.push({ role: 'assistant', text, at: Date.now() });
    if (rest) saySentences(splitSentences(rest));
    if (!state.speaking && !state.speakQueue.length) resumeListening();
  }

  function onError(message) {
    if (!state.active) return;
    setPhase('idle', `出错了：${String(message).slice(0, 60)}`);
  }

  /* ------------------------------------------------------------ 开关 */
  async function start(kind = 'chapter') {
    state.kind = kind;
    state.active = true;
    state.phase = 'idle';
    state.startedAt = Date.now();
    state.lastSentLen = 0;
    state.speakQueue = [];
    state.transcript = [];
    state.muted = false;
    state.lastUser = '';
    state.lastCoach = '';
    state.ttsFallback = false;
    el('callOverlay').hidden = false;
    el('callKicker').textContent = kind === 'interview' ? '实时通话 · 模拟面试' : '实时通话 · 章节带学';
    el('callName').textContent = kind === 'interview' ? '面试官（只问不教）' : `运维面试教练 · ${S.chapter || 'Linux 系统与性能'}`;
    setLine('user', '');
    setLine('coach', '');
    el('callTip').textContent = '麦克风一直开着，你停下来教练就接话；挂断后会自动生成一份 Word 纪要，下不下载你决定。';
    const mute = el('callMute');
    if (mute) mute.dataset.on = 'false';
    clearInterval(state.timerId);
    state.timerId = setInterval(tickTimer, 500);
    tickTimer();
    loadVoices();
    state.rate = Number(S.config?.ttsRate || 1) || 1;
    state.autoTurn = (S.config?.callAutoTurn || 'on') !== 'off';
    state.canVoice = Boolean(S.config?.hasAsrKey);
    state.ttsFails = 0;
    state.ttsFallback = false;
    // 就在这次点击里先把播放通道解锁，否则手机上第一句就没声音
    unlockAudio();

    const ok = await ensureMic();
    if (!ok) {
      setPhase('idle', '没有麦克风权限，可以先打字');
      drawWave();
      return;
    }
    drawWave();

    if (!state.canVoice) {
      el('callTip').textContent = '先用下面输入框打字回答，教练会读出来；想直接开口说话，去「设置 → 语音通话」填语音识别密钥（硅基流动有免费额度）。';
    }

    const history = (S.chat && S.chat[kind]) || [];
    if (kind === 'interview' && !history.length) {
      setPhase('thinking', '面试官正在入场…');
      sendInterview('你好，我准备好了，我们开始吧。');
      return;
    }
    if (!history.length || !state.canVoice) {
      // 一进来教练先开口，避免"接通了没声音"
      setPhase('thinking', kind === 'interview' ? '面试官正在提问…' : '教练正在出题…');
      if (kind === 'interview') sendInterview('你好，我准备好了，我们开始吧。');
      else sendChapter('我们开始这一章的口头练习吧，先出一道题，只问不答。');
      return;
    }
    startListening();
  }

  async function hangup() {
    if (!state.active) return;
    const durationSec = Math.max(0, Math.round((Date.now() - state.startedAt) / 1000));
    state.active = false;
    clearInterval(state.vadTimer);
    clearInterval(state.timerId);
    stopSpeaking();
    if (state.recorder && state.recorder.state === 'recording') {
      try { state.recorder.stop(); } catch (error) { /* 忽略 */ }
    }
    if (state.stream) {
      state.stream.getTracks().forEach((track) => track.stop());
      state.stream = null;
      state.analyser = null;
    }
    el('callOverlay').hidden = true;
    setPhase('idle', '');
    if (state.transcript.filter((item) => item.role === 'user').length >= 1) {
      makeMinutes(durationSec).catch(() => {});
    }
  }

  function toggleMute() {
    state.muted = !state.muted;
    const btn = el('callMute');
    if (btn) {
      btn.dataset.on = String(state.muted);
      btn.textContent = state.muted ? '取消静音' : '静音';
    }
    if (state.muted) {
      if (state.recorder && state.recorder.state === 'recording') {
        state.discard = true;
        clearInterval(state.vadTimer);
        try { state.recorder.stop(); } catch (error) { /* 忽略 */ }
      }
      setPhase('idle', '麦克风已静音，可以打字');
    } else {
      setPhase('idle', '麦克风已开');
      startListening();
    }
  }

  /* ------------------------------------------------------------ 纪要 */
  async function makeMinutes(durationSec) {
    if (state.minutesBusy) return;
    state.minutesBusy = true;
    const card = el('minutesCard');
    const tip = el('callTip');
    try {
      const res = await fetch('/api/voice/minutes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          kind: state.kind,
          chapter: state.kind === 'chapter' ? S.chapter || '' : '',
          durationSec,
          transcript: state.transcript.map((item) => ({ role: item.role, text: item.text }))
        }),
        signal: AbortSignal.timeout(120000)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) throw new Error(data.error || `HTTP ${res.status}`);
      if (card) {
        card.hidden = false;
        el('minutesTitle').textContent = data.minutes?.title || data.name;
        el('minutesSummary').textContent = data.minutes?.summary || '';
        el('minutesDownload').href = data.download;
        el('minutesDownload').setAttribute('download', `${data.name}.docx`);
        el('minutesMd').href = data.mdDownload;
        el('minutesPath').textContent = `${Math.round((data.bytes || 0) / 1024)} KB · 存在资料目录`;
      }
      if (typeof toast === 'function') toast('通话纪要已生成，想下载再点');
    } catch (error) {
      appendTip(`纪要生成失败：${error.message.slice(0, 60)}`);
    } finally {
      state.minutesBusy = false;
    }

    function appendTip(text) {
      const node = el('callTip');
      if (node) node.textContent = text;
      if (typeof toast === 'function') toast(text);
    }
  }

  function selftest() {
    loadVoices();
    const sample = '面试官你好，我是杨攀，做运维的。先说一个我压测时遇到的故障：nginx 的连接数突然打满。';
    state.ttsFallback = false;
    state.ttsFails = 0;
    stopSpeaking();
    unlockAudio();
    saySentences(splitSentences(sample));
    const voice = ttsVoice();
    const label =
      voice === 'baidu'
        ? '度小美 · 自然女声（在线合成）'
        : voice === 'siliconflow'
          ? 'CosyVoice2 · 硅基流动（需密钥）'
          : voice === 'system-male'
            ? `系统男声 · ${state.voice?.name || 'Kangkang'}`
            : `系统女声 · ${state.voice?.name || 'Huihui'}`;
    el('voiceMsg').textContent = `正在试听：${label}`;
  }

  /* ------------------------------------------------------------ 事件 */
  function bind() {
    el('callHangup')?.addEventListener('click', hangup);
    el('callMute')?.addEventListener('click', toggleMute);
    el('minutesClose')?.addEventListener('click', () => {
      const card = el('minutesCard');
      if (card) card.hidden = true;
    });
    el('callSend')?.addEventListener('click', () => {
      const input = el('callInput');
      const text = (input?.value || '').trim();
      if (!text) return;
      input.value = '';
      stopSpeaking();
      sendUserText(text);
    });
    el('callInput')?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        el('callSend').click();
      }
    });
    if (window.speechSynthesis) window.speechSynthesis.onvoiceschanged = loadVoices;
  }

  document.addEventListener('DOMContentLoaded', bind);
  if (document.readyState !== 'loading') bind();

  return {
    start,
    hangup,
    selftest,
    onModelText,
    onModelDone,
    onError,
    makeMinutes,
    get active() {
      return state.active;
    },
    get phase() {
      return state.phase;
    },
    get transcript() {
      return state.transcript;
    },
    get tts() {
      return { playing: state.ttsPlaying, fallback: state.ttsFallback, bytes: state.lastTtsBytes || 0, error: state.lastTtsError || '' };
    }
  };
})();

window.Call = Call;
