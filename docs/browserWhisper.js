/**
 * In-Browser Offline Whisper Engine (via Transformers.js WebGPU / WASM).
 * Decodes recorded WebM/MP4/WAV audio blobs to 16 kHz mono PCM and runs Whisper
 * directly inside the user's browser with zero server required.
 */

let transcriberPromise = null;
let loadedModelId = null;

/**
 * Resamples any browser-supported audio Blob into 16 kHz mono Float32Array PCM.
 * @param {Blob} blob
 * @returns {Promise<Float32Array>}
 */
export async function decodeBlobTo16kMonoPcm(blob) {
  const arrayBuffer = await blob.arrayBuffer();
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const decodeCtx = new AudioCtx();
  let audioBuffer;
  try {
    audioBuffer = await decodeCtx.decodeAudioData(arrayBuffer.slice(0));
  } finally {
    await decodeCtx.close().catch(() => {});
  }

  const targetRate = 16000;
  const targetLength = Math.max(1, Math.ceil(audioBuffer.duration * targetRate));
  const offlineCtx = new OfflineAudioContext(1, targetLength, targetRate);
  const src = offlineCtx.createBufferSource();
  src.buffer = audioBuffer;
  src.connect(offlineCtx.destination);
  src.start(0);

  const rendered = await offlineCtx.startRendering();
  return rendered.getChannelData(0);
}

/**
 * Lazily loads the Transformers.js Whisper ASR pipeline in the browser.
 * @param {string} modelId
 * @param {(info: object) => void} onProgress
 */
export async function getBrowserWhisperPipeline(
  modelId = 'onnx-community/whisper-base.en',
  onProgress = () => {}
) {
  if (transcriberPromise && loadedModelId === modelId) {
    return transcriberPromise;
  }

  loadedModelId = modelId;
  transcriberPromise = (async () => {
    const { pipeline, env } = await import(
      'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.5.1/+esm'
    );
    env.allowLocalModels = false;
    env.useBrowserCache = true;

    const device = navigator.gpu ? 'webgpu' : 'wasm';
    return pipeline('automatic-speech-recognition', modelId, {
      device,
      dtype: device === 'webgpu' ? 'fp32' : 'q8',
      progress_callback: onProgress
    });
  })();

  try {
    return await transcriberPromise;
  } catch (err) {
    transcriberPromise = null;
    loadedModelId = null;
    throw err;
  }
}

/**
 * Transcribes an audio Blob locally in the browser.
 * @param {Blob} blob
 * @param {{ modelId?: string, onProgress?: (info: object) => void }} options
 * @returns {Promise<string>}
 */
export async function transcribeBlobInBrowser(blob, options = {}) {
  const pcm = await decodeBlobTo16kMonoPcm(blob);
  const asr = await getBrowserWhisperPipeline(
    options.modelId || 'onnx-community/whisper-base.en',
    options.onProgress
  );
  const out = await asr(pcm, {
    chunk_length_s: 30,
    stride_length_s: 5,
    return_timestamps: false
  });
  return (out?.text || '').trim();
}
