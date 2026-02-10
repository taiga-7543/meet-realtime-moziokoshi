// popup.js - Extension Popup Controller

document.addEventListener('DOMContentLoaded', () => {
  const btnToggle = document.getElementById('btn-toggle');
  const btnCopy = document.getElementById('btn-copy');
  const btnDownload = document.getElementById('btn-download');
  const statusIndicator = document.getElementById('status-indicator');
  const statusText = document.getElementById('status-text');
  const transcriptCount = document.getElementById('transcript-count');
  const errorMsg = document.getElementById('error-msg');

  let currentIsRecording = false;

  // Send message to content script on active tab
  function sendToContent(message, callback) {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (!tabs[0]) {
        showError('アクティブなタブが見つかりません');
        return;
      }

      const url = tabs[0].url || '';
      if (!url.includes('meet.google.com')) {
        showError('Google Meet のページで使用してください');
        return;
      }

      chrome.tabs.sendMessage(tabs[0].id, message, (response) => {
        if (chrome.runtime.lastError) {
          showError('ページを再読み込みしてください');
          return;
        }
        hideError();
        if (callback) callback(response);
      });
    });
  }

  // Update UI based on status
  function updateUI(isRecording, count) {
    currentIsRecording = isRecording;

    if (isRecording) {
      btnToggle.textContent = '■ 停止';
      btnToggle.classList.add('recording');
      statusIndicator.className = 'status-on';
      statusText.textContent = '録音中';
    } else {
      btnToggle.textContent = '▶ 開始';
      btnToggle.classList.remove('recording');
      statusIndicator.className = 'status-off';
      statusText.textContent = '停止中';
    }

    if (count !== undefined) {
      transcriptCount.textContent = '文字起こし: ' + count + ' 件';
    }
  }

  function showError(msg) {
    errorMsg.textContent = msg;
    errorMsg.style.display = 'block';
  }

  function hideError() {
    errorMsg.style.display = 'none';
  }

  // Get initial status
  sendToContent({ action: 'getStatus' }, (res) => {
    if (res) {
      updateUI(res.isRecording, res.transcriptCount);
    }
  });

  // Toggle recording
  btnToggle.addEventListener('click', () => {
    sendToContent({ action: 'toggle' }, (res) => {
      if (res) {
        updateUI(res.isRecording);
      }
    });
  });

  // Copy
  btnCopy.addEventListener('click', () => {
    sendToContent({ action: 'copy' }, () => {
      btnCopy.textContent = '✓ コピー済';
      setTimeout(() => { btnCopy.textContent = 'コピー'; }, 1500);
    });
  });

  // Download
  btnDownload.addEventListener('click', () => {
    sendToContent({ action: 'download' }, () => {
      btnDownload.textContent = '✓ 保存済';
      setTimeout(() => { btnDownload.textContent = '保存'; }, 1500);
    });
  });
});
