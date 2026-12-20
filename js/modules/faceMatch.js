/**
 * faceMatch.js — on-device face matching for Staff Attendance.
 *
 * Uses the vendored @vladmandic/face-api (js/vendor/face-api, MIT) with three small models
 * (tiny face detector, 68-point tiny landmarks, 128-d face recognition; ≈ 6.7 MB). Nothing is
 * loaded until a face is actually needed (enroll / punch), then the files stay in the browser /
 * app cache. Matching runs on the phone, so it works offline. Only the 128 numbers describing a
 * face are stored (state.staffFaces) — never the camera stream.
 *
 *   loadFace()                     → face-api, models ready (throws if the device can't run it)
 *   openCamera(videoEl)            → { stream, stop() }   front camera; throws a friendly error
 *   readFace(source)               → { descriptor: number[], score } | null   (video / img / canvas)
 *   scanVideo(videoEl, {tries})    → best readFace over a few frames
 *   snapshot(videoEl, maxW)        → { dataUrl, blob } still frame for the punch photo
 */
let _fa = null, _loading = null;
const BASE = new URL('../vendor/face-api/', import.meta.url).href;

export async function loadFace() {
  if (_fa) return _fa;
  if (!_loading) _loading = (async () => {
    const fa = await import(BASE + 'face-api.esm.js');
    try { await fa.tf.setBackend('webgl'); } catch { try { await fa.tf.setBackend('cpu'); } catch {} }
    await fa.tf.ready();
    const m = BASE + 'model/';
    await Promise.all([fa.nets.tinyFaceDetector.loadFromUri(m), fa.nets.faceLandmark68TinyNet.loadFromUri(m), fa.nets.faceRecognitionNet.loadFromUri(m)]);
    _fa = fa; return fa;
  })().catch(e => { _loading = null; throw e; });
  return _loading;
}

/** Plain-language camera errors (permission, no camera, busy). */
export function cameraError(e) {
  const n = e && (e.name || e.code) || '';
  if (n === 'NotAllowedError' || n === 'PermissionDeniedError' || n === 'SecurityError') return { code: 'denied', msg: 'Camera permission is off. Allow the camera for True Site Sync in your phone settings, then try again.' };
  if (n === 'NotFoundError' || n === 'DevicesNotFoundError' || n === 'OverconstrainedError' || n === 'no_media') return { code: 'no_camera', msg: 'No camera found on this device.' };
  if (n === 'NotReadableError' || n === 'TrackStartError') return { code: 'busy', msg: 'The camera is in use by another app. Close it and try again.' };
  return { code: 'error', msg: 'Could not start the camera' + (e && e.message ? ': ' + e.message : '') };
}

export async function openCamera(video) {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) { const e = new Error('no media'); e.name = 'no_media'; throw e; }
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
  video.srcObject = stream; video.setAttribute('playsinline', ''); video.muted = true;
  await video.play().catch(() => {});
  await new Promise(r => (video.readyState >= 2 ? r() : video.addEventListener('loadeddata', r, { once: true })));
  return { stream, stop: () => { try { stream.getTracks().forEach(t => t.stop()); } catch {} video.srcObject = null; } };
}

export async function readFace(source) {
  const fa = await loadFace();
  const r = await fa.detectSingleFace(source, new fa.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 })).withFaceLandmarks(true).withFaceDescriptor();
  return r ? { descriptor: Array.from(r.descriptor, v => Math.round(v * 1e5) / 1e5), score: Math.round(r.detection.score * 100) / 100 } : null;
}

/** Try a few frames and keep the clearest face. onTick(i) lets the UI show progress. */
export async function scanVideo(video, { tries = 6, gapMs = 250, onTick } = {}) {
  let best = null;
  for (let i = 0; i < tries; i++) {
    if (!video.srcObject) break;
    onTick && onTick(i);
    const f = await readFace(video).catch(() => null);
    if (f && (!best || f.score > best.score)) best = f;
    if (best && best.score >= 0.85) break;
    await new Promise(r => setTimeout(r, gapMs));
  }
  return best;
}

/** A still frame (JPEG) of the video for the punch / enrollment photo. */
export async function snapshot(video, maxW = 480) {
  const w0 = video.videoWidth || 640, h0 = video.videoHeight || 480, sc = Math.min(1, maxW / w0);
  const c = document.createElement('canvas'); c.width = Math.round(w0 * sc); c.height = Math.round(h0 * sc);
  c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
  const dataUrl = c.toDataURL('image/jpeg', 0.6);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.7));
  return { dataUrl, blob };
}

/** Load an image File (camera-capture fallback) into an <img> for readFace. */
export function imageFromFile(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => res(img); img.onerror = rej; img.src = url;
  });
}
