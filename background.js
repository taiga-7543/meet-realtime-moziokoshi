// background.js - Service Worker
// Popup と Content Script 間のメッセージ中継

chrome.runtime.onInstalled.addListener(() => {
  console.log('Google Meet 文字起こし拡張機能がインストールされました');
});
