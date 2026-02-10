// background.js - Service Worker
// 拡張アイコンクリック → tabCapture → offscreen → content script

let offscreenReady = false;
let recordingTabId = null;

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
      stopCapture().then(() => sendResponse({ ok: true }));
      return true;
    }
    if (message.action === 'getRecordingStatus') {
      sendResponse({ isRecording: recordingTabId !== null });
      return false;
    }
  }

  // offscreen からの認識結果 → content script に中継
  if (message.target === 'content' && recordingTabId) {
    chrome.tabs.sendMessage(recordingTabId, message).catch(() => {
      console.warn('[GMT] Failed to relay to content script');
    });
  }
});

// ===== タブキャプチャ開始 =====
async function startCapture(tabId) {
  try {
    recordingTabId = tabId;

    // Offscreen ドキュメント作成（同時に1つのみ）
    if (!offscreenReady) {
      await chrome.offscreen.createDocument({
        url: 'offscreen.html',
        reasons: ['USER_MEDIA'],
        justification: 'Tab audio capture and speech recognition'
      });
      offscreenReady = true;
    }

    // タブ音声のストリームID取得（action.onClicked 起点なのでユーザージェスチャーあり）
    const streamId = await chrome.tabCapture.getMediaStreamId({
      targetTabId: tabId
    });

    // offscreen にストリームIDを送信して認識開始
    chrome.runtime.sendMessage({
      target: 'offscreen',
      action: 'startRecognition',
      streamId: streamId
    });

    // アイコンのツールチップを更新
    chrome.action.setTitle({ title: '文字起こし停止' });

    // content script に開始を通知
    chrome.tabs.sendMessage(tabId, {
      target: 'content',
      type: 'started'
    }).catch(() => {});

  } catch (err) {
    console.error('[GMT] startCapture failed:', err);
    recordingTabId = null;
    chrome.action.setTitle({ title: '文字起こし開始' });
  }
}

// ===== キャプチャ停止 =====
async function stopCapture() {
  const tabId = recordingTabId;
  recordingTabId = null;

  try {
    chrome.runtime.sendMessage({
      target: 'offscreen',
      action: 'stopRecognition'
    });
  } catch (e) {
    // offscreen が既に閉じている場合
  }

  chrome.action.setTitle({ title: '文字起こし開始' });

  // content script に停止を通知
  if (tabId) {
    chrome.tabs.sendMessage(tabId, {
      target: 'content',
      type: 'stopped'
    }).catch(() => {});
  }
}

// ===== 拡張機能インストール時 =====
chrome.runtime.onInstalled.addListener(() => {
  console.log('[GMT] Google Meet 文字起こし v2.1 インストール完了');
});
