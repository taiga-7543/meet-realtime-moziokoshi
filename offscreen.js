// offscreen.js - タブ音声キャプチャ + 音声認識エンジン
// background.js からストリームIDを受け取り、タブ音声を認識する

let recognition = null;
let isRecording = false;
let audioContext = null;
let mediaStream = null;

// ===== メッセージ受信 =====
chrome.runtime.onMessage.addListener((message) => {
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

// ===== 音声キャプチャ＋認識開始 =====
async function startRecognition(streamId) {
  try {
    // 既存のセッションをクリーンアップ
    stopRecognition();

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
      sendToContent('error', { error: 'SpeechRecognition API が利用できません' });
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
          sendToContent('final', {
            text: text.trim(),
            timestamp: getTimestamp()
          });
        } else {
          sendToContent('interim', {
            text: text
          });
        }
      }
    };

    recognition.onerror = (event) => {
      console.warn('[GMT offscreen] Recognition error:', event.error);

      if (event.error === 'not-allowed') {
        sendToContent('error', { error: 'マイクの使用が許可されていません' });
        isRecording = false;
      } else if (event.error === 'no-speech') {
        // 無音 → onend で自動再起動
      } else if (event.error === 'aborted') {
        // 意図的な停止
      } else if (event.error === 'network') {
        sendToContent('error', { error: 'ネットワークエラー。再試行中...' });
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
              console.error('[GMT offscreen] Restart failed:', e);
              // 少し長めに待って再試行
              setTimeout(() => {
                if (isRecording && recognition) {
                  try {
                    recognition.start();
                  } catch (e2) {
                    sendToContent('error', { error: '音声認識の再起動に失敗しました' });
                    isRecording = false;
                    sendToContent('stopped', {});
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
    sendToContent('started', {});

  } catch (err) {
    console.error('[GMT offscreen] startRecognition failed:', err);
    sendToContent('error', { error: err.message });
    cleanup();
  }
}

// ===== 認識停止 =====
function stopRecognition() {
  isRecording = false;

  if (recognition) {
    try {
      recognition.stop();
    } catch (e) {
      // 既に停止済み
    }
    recognition = null;
  }

  cleanup();
  sendToContent('stopped', {});
}

// ===== リソースクリーンアップ =====
function cleanup() {
  if (audioContext) {
    audioContext.close().catch(() => {});
    audioContext = null;
  }

  if (mediaStream) {
    mediaStream.getTracks().forEach((track) => track.stop());
    mediaStream = null;
  }
}

// ===== Content Script へ結果送信 =====
function sendToContent(type, data) {
  chrome.runtime.sendMessage({
    target: 'content',
    type: type,
    ...data
  });
}

// ===== タイムスタンプ =====
function getTimestamp() {
  return new Date().toLocaleTimeString('ja-JP', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}
