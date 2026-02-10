// content.js - Google Meet 文字起こし Content Script
(function () {
  'use strict';

  // ===== State =====
  let isRecording = false;
  let recognition = null;
  let transcripts = [];
  let interimTranscript = '';

  // ===== Overlay UI =====
  function createOverlay() {
    if (document.getElementById('gmt-container')) return;

    const container = document.createElement('div');
    container.id = 'gmt-container';

    container.innerHTML = `
      <div id="gmt-header">
        <span id="gmt-title">文字起こし</span>
        <div id="gmt-controls">
          <button id="gmt-toggle" class="gmt-btn" title="開始">&#9654;</button>
          <button id="gmt-copy" class="gmt-btn" title="コピー">&#128203;</button>
          <button id="gmt-download" class="gmt-btn" title="ダウンロード">&#128190;</button>
          <button id="gmt-clear" class="gmt-btn" title="クリア">&#128465;</button>
          <button id="gmt-minimize" class="gmt-btn" title="最小化">&#8211;</button>
        </div>
      </div>
      <div id="gmt-content">
        <div id="gmt-placeholder">「▶」を押して文字起こしを開始</div>
      </div>
      <div id="gmt-status">停止中</div>
    `;

    document.body.appendChild(container);
    makeDraggable(container, document.getElementById('gmt-header'));
    bindEvents();
  }

  function bindEvents() {
    document.getElementById('gmt-toggle').addEventListener('click', toggleRecording);
    document.getElementById('gmt-copy').addEventListener('click', copyTranscripts);
    document.getElementById('gmt-download').addEventListener('click', downloadTranscripts);
    document.getElementById('gmt-clear').addEventListener('click', clearTranscripts);
    document.getElementById('gmt-minimize').addEventListener('click', toggleMinimize);
  }

  // ===== Drag =====
  function makeDraggable(el, handle) {
    let dragging = false;
    let offsetX = 0;
    let offsetY = 0;

    handle.addEventListener('mousedown', (e) => {
      if (e.target.tagName === 'BUTTON') return;
      dragging = true;
      offsetX = e.clientX - el.offsetLeft;
      offsetY = e.clientY - el.offsetTop;
      handle.style.cursor = 'grabbing';
      e.preventDefault();
    });

    document.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      el.style.left = (e.clientX - offsetX) + 'px';
      el.style.top = (e.clientY - offsetY) + 'px';
      el.style.right = 'auto';
      el.style.bottom = 'auto';
    });

    document.addEventListener('mouseup', () => {
      dragging = false;
      handle.style.cursor = 'grab';
    });
  }

  function toggleMinimize() {
    const content = document.getElementById('gmt-content');
    const status = document.getElementById('gmt-status');
    const btn = document.getElementById('gmt-minimize');
    const container = document.getElementById('gmt-container');

    if (content.style.display === 'none') {
      content.style.display = 'block';
      status.style.display = 'block';
      btn.innerHTML = '&#8211;';
      btn.title = '最小化';
      container.classList.remove('gmt-minimized');
    } else {
      content.style.display = 'none';
      status.style.display = 'none';
      btn.innerHTML = '&#9633;';
      btn.title = '展開';
      container.classList.add('gmt-minimized');
    }
  }

  // ===== Speech Recognition =====
  function initRecognition() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      setStatus('お使いのブラウザはWeb Speech APIに対応していません');
      return null;
    }

    const rec = new SR();
    rec.lang = 'ja-JP';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) {
          const text = result[0].transcript.trim();
          if (text) {
            const now = new Date();
            transcripts.push({
              time: now.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
              text: text
            });
          }
        } else {
          interim += result[0].transcript;
        }
      }
      interimTranscript = interim;
      renderContent();
    };

    rec.onerror = (event) => {
      console.warn('[GMT] Speech recognition error:', event.error);
      switch (event.error) {
        case 'not-allowed':
          setStatus('マイクの使用が許可されていません');
          isRecording = false;
          updateToggleBtn();
          break;
        case 'no-speech':
          // 無音 → 自動再起動されるので何もしない
          break;
        case 'network':
          setStatus('ネットワークエラー。再試行中...');
          break;
        case 'aborted':
          break;
        default:
          setStatus('エラー: ' + event.error);
          break;
      }
    };

    rec.onend = () => {
      if (isRecording) {
        // 自動再起動
        try {
          setTimeout(() => {
            if (isRecording) rec.start();
          }, 300);
        } catch (e) {
          console.error('[GMT] Restart failed:', e);
          isRecording = false;
          updateToggleBtn();
          setStatus('停止中');
        }
      }
    };

    return rec;
  }

  function toggleRecording() {
    if (isRecording) {
      stopRecording();
    } else {
      startRecording();
    }
  }

  function startRecording() {
    if (!recognition) {
      recognition = initRecognition();
    }
    if (!recognition) return;

    try {
      recognition.start();
      isRecording = true;
      updateToggleBtn();
      setStatus('録音中...');
    } catch (e) {
      console.error('[GMT] Start failed:', e);
      // already started の場合はstop→start
      if (e.message && e.message.includes('already started')) {
        recognition.stop();
        setTimeout(() => {
          try {
            recognition.start();
            isRecording = true;
            updateToggleBtn();
            setStatus('録音中...');
          } catch (e2) {
            setStatus('開始できませんでした');
          }
        }, 500);
      } else {
        setStatus('開始できませんでした: ' + e.message);
      }
    }
  }

  function stopRecording() {
    isRecording = false;
    if (recognition) {
      recognition.stop();
    }
    interimTranscript = '';
    updateToggleBtn();
    setStatus('停止中');
    renderContent();
  }

  function updateToggleBtn() {
    const btn = document.getElementById('gmt-toggle');
    if (!btn) return;
    if (isRecording) {
      btn.innerHTML = '&#9632;'; // ■ stop
      btn.title = '停止';
      btn.classList.add('gmt-recording');
    } else {
      btn.innerHTML = '&#9654;'; // ▶ play
      btn.title = '開始';
      btn.classList.remove('gmt-recording');
    }
  }

  function setStatus(text) {
    const el = document.getElementById('gmt-status');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('gmt-status-active', isRecording);
  }

  // ===== Render =====
  function renderContent() {
    const content = document.getElementById('gmt-content');
    if (!content) return;

    if (transcripts.length === 0 && !interimTranscript) {
      content.innerHTML = '<div id="gmt-placeholder">「▶」を押して文字起こしを開始</div>';
      return;
    }

    let html = '';
    transcripts.forEach((t) => {
      html += '<div class="gmt-line"><span class="gmt-time">[' + t.time + ']</span> ' + escapeHtml(t.text) + '</div>';
    });

    if (interimTranscript) {
      html += '<div class="gmt-line gmt-interim"><span class="gmt-time">[...]</span> ' + escapeHtml(interimTranscript) + '</div>';
    }

    content.innerHTML = html;
    content.scrollTop = content.scrollHeight;
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  // ===== Copy / Download / Clear =====
  function getTranscriptText() {
    return transcripts.map((t) => '[' + t.time + '] ' + t.text).join('\n');
  }

  function copyTranscripts() {
    if (transcripts.length === 0) {
      flashStatus('コピーするテキストがありません');
      return;
    }
    const text = getTranscriptText();
    navigator.clipboard.writeText(text).then(() => {
      flashStatus('コピーしました');
    }).catch(() => {
      // フォールバック
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      flashStatus('コピーしました');
    });
  }

  function downloadTranscripts() {
    if (transcripts.length === 0) {
      flashStatus('ダウンロードするテキストがありません');
      return;
    }
    const text = getTranscriptText();
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const dateStr = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
    a.download = 'meet-transcript-' + dateStr + '.txt';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    flashStatus('ダウンロードしました');
  }

  function clearTranscripts() {
    transcripts = [];
    interimTranscript = '';
    renderContent();
    flashStatus('クリアしました');
  }

  function flashStatus(msg) {
    setStatus(msg);
    setTimeout(() => {
      setStatus(isRecording ? '録音中...' : '停止中');
    }, 2000);
  }

  // ===== Message Handling (from popup) =====
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    switch (message.action) {
      case 'getStatus':
        sendResponse({
          isRecording: isRecording,
          transcriptCount: transcripts.length
        });
        break;
      case 'toggle':
        toggleRecording();
        sendResponse({ isRecording: isRecording });
        break;
      case 'show':
        const c = document.getElementById('gmt-container');
        if (c) c.style.display = 'block';
        sendResponse({ ok: true });
        break;
      case 'copy':
        copyTranscripts();
        sendResponse({ ok: true });
        break;
      case 'download':
        downloadTranscripts();
        sendResponse({ ok: true });
        break;
    }
    return true;
  });

  // ===== Init =====
  if (window.location.hostname === 'meet.google.com') {
    createOverlay();
  }
})();
