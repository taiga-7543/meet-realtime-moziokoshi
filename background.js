// background.js - Service Worker
// 拡張アイコンクリック → tabCapture → offscreen → content script

let recordingTabId = null;
let isCapturing = false;

// ===== Offscreen ドキュメント存在確認 =====
async function hasOffscreen() {
  try {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT']
    });
    return contexts.length > 0;
  } catch (e) {
    console.warn('[GMT] getContexts failed:', e.message);
    return false;
  }
}

// ===== 安全なメッセージ送信 =====
function safeSendToTab(tabId, message) {
  try {
    chrome.tabs.sendMessage(tabId, message).catch(() => {
      console.warn('[GMT] Tab message delivery failed for tab:', tabId);
    });
  } catch (e) {
    console.warn('[GMT] sendMessage to tab failed:', e.message);
  }
}

function safeSendRuntime(message) {
  try {
    chrome.runtime.sendMessage(message).catch(() => {
      console.warn('[GMT] Runtime message delivery failed');
    });
  } catch (e) {
    console.warn('[GMT] sendMessage runtime failed:', e.message);
  }
}

// ===== 拡張アイコンクリックでトグル =====
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.url || !tab.url.includes('meet.google.com')) {
    console.warn('[GMT] Google Meet のページでのみ使用できます');
    return;
  }

  if (recordingTabId) {
    await stopCapture();
  } else {
    await startCapture(tab.id);
  }
});

// ===== メッセージハンドラ =====
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // content script からの停止リクエスト
  if (message.target === 'background') {
    if (message.action === 'stopCapture') {
      stopCapture().then(() => sendResponse({ ok: true })).catch(() => sendResponse({ ok: false }));
      return true;
    }
    if (message.action === 'getRecordingStatus') {
      sendResponse({ isRecording: recordingTabId !== null });
      return false;
    }
  }

  // offscreen からの認識結果 → content script に中継
  if (message.target === 'content' && recordingTabId) {
    safeSendToTab(recordingTabId, message);
  }
});

// ===== タブが閉じられた時のクリーンアップ =====
chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === recordingTabId) {
    console.warn('[GMT] Recording tab closed, stopping capture');
    stopCapture();
  }
});

// ===== タブキャプチャ開始 =====
async function startCapture(tabId) {
  // 再入防止
  if (isCapturing) {
    console.warn('[GMT] startCapture already in progress');
    return;
  }
  isCapturing = true;

  try {
    // 既にキャプチャ中なら先に停止
    if (recordingTabId) {
      await stopCaptureInternal();
    }

    recordingTabId = tabId;

    // Offscreen ドキュメント作成（実際の存在を毎回確認）
    const exists = await hasOffscreen();
    if (!exists) {
      await chrome.offscreen.createDocument({
        url: 'offscreen.html',
        reasons: ['USER_MEDIA'],
        justification: 'Tab audio capture and speech recognition'
      });
    }

    // タブ音声のストリームID取得（action.onClicked 起点なのでユーザージェスチャーあり）
    const streamId = await chrome.tabCapture.getMediaStreamId({
      targetTabId: tabId
    });

    // offscreen にストリームIDを送信して認識開始
    safeSendRuntime({
      target: 'offscreen',
      action: 'startRecognition',
      streamId: streamId
    });

    // アイコンのツールチップを更新
    try {
      chrome.action.setTitle({ title: '文字起こし停止' });
    } catch (e) {
      // non-critical
    }

    // content script に開始を通知
    safeSendToTab(tabId, {
      target: 'content',
      type: 'started'
    });

  } catch (err) {
    console.error('[GMT] startCapture failed:', err);
    recordingTabId = null;
    try {
      chrome.action.setTitle({ title: '文字起こし開始' });
    } catch (e) {
      // non-critical
    }
  } finally {
    isCapturing = false;
  }
}

// ===== キャプチャ停止（外部公開用） =====
async function stopCapture() {
  // 再入防止
  if (isCapturing) {
    console.warn('[GMT] stopCapture called while capturing');
    recordingTabId = null;
    return;
  }
  isCapturing = true;

  try {
    await stopCaptureInternal();
  } finally {
    isCapturing = false;
  }
}

// ===== キャプチャ停止（内部処理） =====
async function stopCaptureInternal() {
  const tabId = recordingTabId;
  recordingTabId = null;

  // offscreen に停止指示
  safeSendRuntime({
    target: 'offscreen',
    action: 'stopRecognition'
  });

  try {
    chrome.action.setTitle({ title: '文字起こし開始' });
  } catch (e) {
    // non-critical
  }

  // content script に停止を通知
  if (tabId) {
    safeSendToTab(tabId, {
      target: 'content',
      type: 'stopped'
    });
  }
}

// ===== 拡張機能インストール時 =====
chrome.runtime.onInstalled.addListener(() => {
  console.log('[GMT] Google Meet 文字起こし v2.2 インストール完了');
});
