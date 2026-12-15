// Tarayıcı yeteneklerini çalıştırmadan önce tespit eder.
import { isIOS } from './util.js';

const VIDEO_TYPES = [
  { fmt: 'mp4', mime: 'video/mp4;codecs=avc1.640028,mp4a.40.2' },
  { fmt: 'mp4', mime: 'video/mp4;codecs=avc1.42E01F,mp4a.40.2' },
  { fmt: 'mp4', mime: 'video/mp4;codecs=avc1,mp4a.40.2' },
  { fmt: 'mp4', mime: 'video/mp4;codecs=avc1,opus' },
  { fmt: 'mp4', mime: 'video/mp4' },
  { fmt: 'webm', mime: 'video/webm;codecs=vp9,opus' },
  { fmt: 'webm', mime: 'video/webm;codecs=vp8,opus' },
  { fmt: 'webm', mime: 'video/webm;codecs=h264,opus' },
  { fmt: 'webm', mime: 'video/webm' },
];
const AUDIO_TYPES = [
  { fmt: 'webm', mime: 'audio/webm;codecs=opus' },
  { fmt: 'mp4', mime: 'audio/mp4;codecs=mp4a.40.2' },
  { fmt: 'mp4', mime: 'audio/mp4' },
  { fmt: 'ogg', mime: 'audio/ogg;codecs=opus' },
];

function supported(mime) {
  try { return typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(mime); } catch { return false; }
}

export function detectCaps() {
  const md = navigator.mediaDevices;
  const c = {
    secure: window.isSecureContext,
    getUserMedia: !!(md && md.getUserMedia),
    getDisplayMedia: !!(md && md.getDisplayMedia),
    enumerateDevices: !!(md && md.enumerateDevices),
    mediaRecorder: typeof MediaRecorder !== 'undefined',
    canvasCapture: typeof HTMLCanvasElement !== 'undefined' && !!HTMLCanvasElement.prototype.captureStream,
    webAudio: !!(window.AudioContext || window.webkitAudioContext),
    audioWorklet: typeof AudioWorkletNode !== 'undefined',
    streamDestination: !!(window.AudioContext && AudioContext.prototype.createMediaStreamDestination),
    indexedDB: !!window.indexedDB,
    storageEstimate: !!(navigator.storage && navigator.storage.estimate),
    storagePersist: !!(navigator.storage && navigator.storage.persist),
    fullscreen: !!(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen),
    pointerEvents: !!window.PointerEvent,
    webCodecs: typeof VideoEncoder !== 'undefined',
    wakeLock: !!navigator.wakeLock,
    worker: typeof Worker !== 'undefined',
    serviceWorker: 'serviceWorker' in navigator,
    ios: isIOS(),
    standalone: window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true,
    // çalışma sırasında öğrenilir:
    concurrentCameras: null, // null = bilinmiyor
  };
  c.videoTypes = VIDEO_TYPES.filter((t) => supported(t.mime));
  c.audioTypes = AUDIO_TYPES.filter((t) => supported(t.mime));
  // isTypeSupported olmayan eski Safari: boş liste — kayıt sırasında varsayılan denenir.
  c.mp4 = c.videoTypes.some((t) => t.fmt === 'mp4');
  c.webm = c.videoTypes.some((t) => t.fmt === 'webm');
  c.canRecord = c.mediaRecorder && c.canvasCapture;
  return c;
}

export function pickVideoMime(caps, fmt) {
  const list = caps.videoTypes.filter((t) => !fmt || t.fmt === fmt);
  return (list[0] || caps.videoTypes[0] || { fmt: 'webm', mime: '' });
}
export function pickAudioMime(caps) {
  return caps.audioTypes[0] || { fmt: 'webm', mime: '' };
}
