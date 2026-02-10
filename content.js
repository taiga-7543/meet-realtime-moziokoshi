// content.js - Google Meet 文字起こし Content Script
// UI表示 + background.js からの認識結果受信
(function () {
  'use strict';

  // ===== State =====
  let isRecording = false;
  let transcripts = [];
  let interimTranscript = '';

  // ===== Extension Context Guard =====
  function isExtensionValid() {
    try {
      return !!(chrome.runtime && chrome.runtime.id);
    } catch (e) {
      return false;
    }
  }

  // ===== Overlay UI =====
  function createOverlay() {
    if (document.getElementById('gmt-container')) return;

    const container = document.createElement('div');
    container.id = 'gmt-container';

    container.innerHTML = `
      <div id="gmt-header">
        <span id="gmt-title">文字起こし</span>
        <div id="gmt-controls">
          <button id="gmt-copy" class="gmt-btn" title="コピー">&#128203;</button>
          <button id="gmt-download" class="gmt-btn" title="ダウンロード">&#128190;</button>
          <button id="gmt-clear" class="gmt-btn" title="クリア">&#128465;</button>
          <button id="gmt-minimize" class="gmt-btn" title="最小化">&#8211;</button>
        </div>
      </div>
      <div id="gmt-content">
        <div id="gmt-placeholder">拡張機能アイコンをクリックして文字起こしを開始</div>
      </div>
      <div id="gmt-status">停止中 - 拡張アイコンで開始</div>
    `;

    document.body.appendChild(container);
    makeDraggable(container, document.getElementById('gmt-header'));
    bindEvents();
  }

  function bindEvents() {
    const copyBtn = document.getElementById('gmt-copy');
    const dlBtn = document.getElementById('gmt-download');
    const clearBtn = document.getElementById('gmt-clear');
    const minBtn = document.getElementById('gmt-minimize');
    if (copyBtn) copyBtn.addEventListener('click', copyTranscripts);
    if (dlBtn) dlBtn.addEventListener('click', downloadTranscripts);
    if (clearBtn) clearBtn.addEventListener('click', clearTranscripts);
    if (minBtn) minBtn.addEventListener('click', toggleMinimize);
  }

  // ===== Drag =====
  function makeDraggable(el, handle) {
    if (!el || !handle) return;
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
      if (handle) handle.style.cursor = 'grab';
    });
  }

  function toggleMinimize() {
    const content = document.getElementById('gmt-content');
    const status = document.getElementById('gmt-status');
    const btn = document.getElementById('gmt-minimize');
    const container = document.getElementById('gmt-container');
    if (!content || !status || !btn || !container) return;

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

  // ===== background / offscreen からの認識結果受信 =====
  function setupMessageListener() {
    if (!isExtensionValid()) {
      console.warn('[GMT] Extension context invalid, skipping message listener setup');
      return;
    }

    try {
      chrome.runtime.onMessage.addListener((message, _sender, _sendResponse) => {
        // コンテキスト無効化チェック
        if (!isExtensionValid()) return;
        if (message.target !== 'content') return;

        switch (message.type) {
          case 'started':
            isRecording = true;
            setStatus('録音中...');
            renderContent();
            break;

          case 'stopped':
            isRecording = false;
            interimTranscript = '';
            setStatus('停止中 - 拡張アイコンで開始');
            renderContent();
            break;

          case 'final':
            if (message.text) {
              transcripts.push({
                time: message.timestamp,
                text: message.text
              });
              interimTranscript = '';
              renderContent();
            }
            break;

          case 'interim':
            interimTranscript = message.text || '';
            renderContent();
            break;

          case 'error':
            setStatus('エラー: ' + (message.error || '不明'));
            break;
        }
        return true;
      });
    } catch (e) {
      console.warn('[GMT] Failed to setup message listener:', e.message);
    }
  }

  // ===== UI Update =====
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
      content.innerHTML = isRecording
        ? '<div id="gmt-placeholder">音声を待っています...</div>'
        : '<div id="gmt-placeholder">拡張機能アイコンをクリックして文字起こしを開始</div>';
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
      setStatus(isRecording ? '録音中...' : '停止中 - 拡張アイコンで開始');
    }, 2000);
  }

  // ===== Init =====
  if (window.location.hostname === 'meet.google.com') {
    createOverlay();
    setupMessageListener();
  }
})();
