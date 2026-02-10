// offscreen.js - タブ音声キャプチャ + 音声認識エンジン
// background.js からストリームIDを受け取り、タブ音声を認識する

let recognition = null;
let isRecording = false;
let isProcessing = false;
let audioContext = null;
let mediaStream = null;

// ===== Context Guard =====
function isContextValid() {
  try {
    return !!(chrome.runtime && chrome.runtime.id);
  } catch (e) {
    return false;
  }
}

function safeSend(data) {
  if (!isContextValid()) {
    console.warn('[GMT offscreen] Context invalidated, skipping send');
    return;
  }
  try {
    chrome.runtime.sendMessage(data).catch(() => {
      console.warn('[GMT offscreen] Runtime message delivery failed');
    });
  } catch (e) {
    console.warn('[GMT offscreen] sendMessage failed:', e.message);
  }
}

// ===== メッセージ受信 =====
try {
  chrome.runtime.onMessage.addListener((message) => {
    if (!isContextValid()) return;
    if (message.target !== 'offscreen') return;

    switch (message.action) {
      case 'startRecognition':
        startRecognition(message.streamId);
        break;
      case 'stopRecognition':
        stopRecognition();
        break;
    }
  });
} catch (e) {
  console.warn('[GMT offscreen] Failed to setup message listener:', e.message);
}

// ===== 音声キャプチャ＋認識開始 =====
async function startRecognition(streamId) {
  // 再入防止
  if (isProcessing) {
    console.warn('[GMT offscreen] startRecognition already in progress');
    return;
  }
  isProcessing = true;

  try {
    // 既存のセッションをクリーンアップ（safeSendでのstopped通知はスキップ）
    cleanupResources();

    // タブ音声の MediaStream を取得
    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        mandatory: {
          chromeMediaSource: 'tab',
          chromeMediaSourceId: streamId
        }
      }
    });

    // AudioContext でタブ音声を再生し続ける（音が途切れないように）
    audioContext = new AudioContext();
    const source = audioContext.createMediaStreamSource(mediaStream);
    source.connect(audioContext.destination);

    // SpeechRecognition 起動
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      safeSend({ target: 'content', type: 'error', error: 'SpeechRecognition API が利用できません' });
      isProcessing = false;
      return;
    }

    recognition = new SR();
    recognition.lang = 'ja-JP';
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    recognition.onresult = (event) => {
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const text = result[0].transcript;

        if (result.isFinal) {
          safeSend({
            target: 'content',
            type: 'final',
            text: text.trim(),
            timestamp: getTimestamp()
          });
        } else {
          safeSend({
            target: 'content',
            type: 'interim',
            text: text
          });
        }
      }
    };

    recognition.onerror = (event) => {
      console.warn('[GMT offscreen] Recognition error:', event.error);

      if (event.error === 'not-allowed') {
        safeSend({ target: 'content', type: 'error', error: 'マイクの使用が許可されていません' });
        isRecording = false;
      } else if (event.error === 'no-speech') {
        // 無音 → onend で自動再起動
      } else if (event.error === 'aborted') {
        // 意図的な停止
      } else if (event.error === 'network') {
        safeSend({ target: 'content', type: 'error', error: 'ネットワークエラー。再試行中...' });
      }
    };

    recognition.onend = () => {
      if (isRecording) {
        // 自動再起動（300ms待機で安定化）
        setTimeout(() => {
          if (isRecording && recognition) {
            try {
              recognition.start();
            } catch (e) {
              console.warn('[GMT offscreen] Restart failed:', e.message);
              // 少し長めに待って再試行
              setTimeout(() => {
                if (isRecording && recognition) {
                  try {
                    recognition.start();
                  } catch (e2) {
                    console.error('[GMT offscreen] Final restart failed:', e2.message);
                    safeSend({ target: 'content', type: 'error', error: '音声認識の再起動に失敗しました' });
                    isRecording = false;
                    safeSend({ target: 'content', type: 'stopped' });
                  }
                }
              }, 1000);
            }
          }
        }, 300);
      }
    };

    recognition.start();
    isRecording = true;
    safeSend({ target: 'content', type: 'started' });

  } catch (err) {
    console.error('[GMT offscreen] startRecognition failed:', err);
    safeSend({ target: 'content', type: 'error', error: err.message });
    cleanupResources();
  } finally {
    isProcessing = false;
  }
}

// ===== 認識停止 =====
function stopRecognition() {
  // 再入防止
  if (isProcessing) {
    console.warn('[GMT offscreen] stopRecognition called while processing');
    isRecording = false;
    return;
  }
  isProcessing = true;

  isRecording = false;

  if (recognition) {
    try {
      recognition.stop();
    } catch (e) {
      // 既に停止済み
    }
    recognition = null;
  }

  cleanupResources();
  safeSend({ target: 'content', type: 'stopped' });
  isProcessing = false;
}

// ===== リソースクリーンアップ =====
function cleanupResources() {
  if (audioContext) {
    try {
      audioContext.close();
    } catch (e) {
      console.warn('[GMT offscreen] AudioContext close failed:', e.message);
    }
    audioContext = null;
  }

  if (mediaStream) {
    try {
      mediaStream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch (e) {
          // トラック停止失敗は無視
        }
      });
    } catch (e) {
      console.warn('[GMT offscreen] MediaStream cleanup failed:', e.message);
    }
    mediaStream = null;
  }
}

// ===== タイムスタンプ =====
function getTimestamp() {
  return new Date().toLocaleTimeString('ja-JP', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}
