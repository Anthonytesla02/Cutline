import type {
  AutopilotConfig,
  ExportSettings,
  RecapStyle,
  RenderJobStatus,
  SceneClip,
  TargetLengthOption,
  UploadProgressState,
  YouTubePackaging,
} from '../types.ts';
import { computeChunkCount, computeEtaSeconds } from './timeline.ts';

async function readJsonOrThrow<T>(res: Response): Promise<T> {
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = (data as { error?: string }).error || `Request failed (${res.status})`;
      throw new Error(msg);
    }
    return data as T;
  }

  // Handle non-JSON proxy errors (e.g. HTML 413/502 pages) clearly
  const text = await res.text().catch(() => '');
  if (!res.ok) {
    if (res.status === 413) {
      throw new Error(
        'The server rejected the upload as too large (413). Please try again so the chunked uploader splits the file automatically.'
      );
    }
    throw new Error(text.slice(0, 160).trim() || `Request failed (${res.status})`);
  }
  return {} as T;
}

export interface HealthResponse {
  ok: boolean;
  ffmpegAvailable: boolean;
  aiConfigured: boolean;
  chunkSizeBytes?: number;
  maxVideoBytes?: number;
}

export interface UploadVideoResponse {
  projectId: string;
  sourceFilename: string;
  sourceUrl: string;
  sourceDurationSec: number;
  sourceWidth: number;
  sourceHeight: number;
  hasSourceAudio: boolean;
  clips: SceneClip[];
}

export interface DemoMovieResponse extends UploadVideoResponse {
  movieTitle: string;
  transcriptText: string;
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch('/api/health');
  return readJsonOrThrow<HealthResponse>(res);
}

const DEFAULT_CHUNK_SIZE = 8 * 1024 * 1024; // 8 MB per chunk

async function putChunkWithRetry(
  uploadId: string,
  index: number,
  blob: Blob,
  maxAttempts = 3
): Promise<void> {
  let lastError: Error | null = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const res = await fetch(
        `/api/media/upload/${encodeURIComponent(uploadId)}/chunk?index=${index}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: blob,
        }
      );
      await readJsonOrThrow(res);
      return;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error('Chunk upload failed.');
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 600 * attempt));
      }
    }
  }
  throw lastError ?? new Error('Chunk upload failed.');
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export async function uploadVideoChunked(
  file: File,
  onProgress: (state: UploadProgressState) => void,
  threshold = 0.28
): Promise<UploadVideoResponse> {
  const startedAt = Date.now();
  const totalBytes = file.size;

  onProgress({
    phase: 'init',
    filename: file.name,
    uploadedBytes: 0,
    totalBytes,
    currentChunk: 0,
    totalChunks: computeChunkCount(totalBytes, DEFAULT_CHUNK_SIZE),
    progress: 1,
    stage: 'Preparing chunked upload...',
    speedBytesPerSec: 0,
    elapsedSec: 0,
    etaSec: null,
  });

  // 1. Create upload session
  const initRes = await fetch('/api/media/upload/init', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filename: file.name,
      totalBytes,
      mimeType: file.type,
    }),
  });
  const init = await readJsonOrThrow<{
    uploadId: string;
    projectId: string;
    chunkSize: number;
    totalChunks: number;
  }>(initRes);

  const chunkSize = init.chunkSize || DEFAULT_CHUNK_SIZE;
  const totalChunks = init.totalChunks || computeChunkCount(totalBytes, chunkSize);

  // 2. Upload binary chunks sequentially (safe under 32MB proxy limits)
  let uploadedBytes = 0;
  for (let i = 0; i < totalChunks; i += 1) {
    const start = i * chunkSize;
    const end = Math.min(totalBytes, start + chunkSize);
    const slice = file.slice(start, end);

    await putChunkWithRetry(init.uploadId, i, slice);
    uploadedBytes = end;

    const elapsedSec = Math.max(0.1, (Date.now() - startedAt) / 1000);
    const speedBytesPerSec = uploadedBytes / elapsedSec;
    const uploadFraction = uploadedBytes / Math.max(1, totalBytes);
    // Reserve 0..55% for uploading, 55..60% for assembling, 60..100% for FFmpeg scene detection
    const overallProgress = Math.round(2 + uploadFraction * 53);
    const remainingUploadSec =
      speedBytesPerSec > 0 ? (totalBytes - uploadedBytes) / speedBytesPerSec : 0;

    onProgress({
      phase: 'uploading',
      filename: file.name,
      uploadedBytes,
      totalBytes,
      currentChunk: i + 1,
      totalChunks,
      progress: overallProgress,
      stage: `Uploading part ${i + 1} of ${totalChunks}...`,
      speedBytesPerSec,
      elapsedSec,
      etaSec: remainingUploadSec > 0 ? Math.round(remainingUploadSec + 8) : null,
    });
  }

  // 3. Assemble chunks on server & launch async FFmpeg scene detection
  onProgress({
    phase: 'assembling',
    filename: file.name,
    uploadedBytes: totalBytes,
    totalBytes,
    currentChunk: totalChunks,
    totalChunks,
    progress: 57,
    stage: 'Assembling video file on server...',
    speedBytesPerSec: 0,
    elapsedSec: (Date.now() - startedAt) / 1000,
    etaSec: null,
  });

  const completeRes = await fetch(
    `/api/media/upload/${encodeURIComponent(init.uploadId)}/complete`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ threshold }),
    }
  );
  const { jobId, projectId } = await readJsonOrThrow<{ jobId: string; projectId: string }>(
    completeRes
  );

  // 4. Poll real FFmpeg scene detection progress & ETA
  const detectStartedAt = Date.now();
  while (true) {
    await sleep(600);
    const job = await fetchRenderJob(jobId);
    const detectElapsed = (Date.now() - detectStartedAt) / 1000;
    const totalElapsed = (Date.now() - startedAt) / 1000;

    if (job.status === 'error') {
      throw new Error(job.error || 'Scene detection failed after upload.');
    }

    const overallProgress = Math.min(99, Math.round(60 + (job.progress / 100) * 40));
    const etaSec = job.etaSec ?? computeEtaSeconds(job.progress, detectElapsed);

    onProgress({
      phase: 'detecting',
      filename: file.name,
      uploadedBytes: totalBytes,
      totalBytes,
      currentChunk: totalChunks,
      totalChunks,
      progress: job.status === 'done' ? 100 : overallProgress,
      stage: job.stage || 'Detecting scenes with FFmpeg...',
      speedBytesPerSec: 0,
      elapsedSec: totalElapsed,
      etaSec: job.status === 'done' ? 0 : etaSec,
    });

    if (job.status === 'done' && job.detectOutput) {
      return {
        projectId,
        sourceFilename: job.detectOutput.sourceFilename ?? file.name,
        sourceUrl: job.detectOutput.sourceUrl ?? `/api/media/${projectId}/source`,
        sourceDurationSec: job.detectOutput.sourceDurationSec,
        sourceWidth: job.detectOutput.sourceWidth ?? 1280,
        sourceHeight: job.detectOutput.sourceHeight ?? 720,
        hasSourceAudio: Boolean(job.detectOutput.hasSourceAudio),
        clips: job.detectOutput.clips,
      };
    }
  }
}

export async function loadDemoMovie(): Promise<DemoMovieResponse> {
  const res = await fetch('/api/media/demo', { method: 'POST' });
  return readJsonOrThrow<DemoMovieResponse>(res);
}

export async function detectScenesLocal(
  projectId: string,
  threshold: number,
  onProgress?: (job: RenderJobStatus) => void
): Promise<{ clips: SceneClip[]; sourceDurationSec: number }> {
  const startRes = await fetch(`/api/projects/${encodeURIComponent(projectId)}/detect-scenes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ threshold }),
  });
  const { jobId } = await readJsonOrThrow<{ jobId: string }>(startRes);

  while (true) {
    await sleep(600);
    const job = await fetchRenderJob(jobId);
    onProgress?.(job);
    if (job.status === 'error') {
      throw new Error(job.error || 'Scene detection failed.');
    }
    if (job.status === 'done' && job.detectOutput) {
      return {
        clips: job.detectOutput.clips,
        sourceDurationSec: job.detectOutput.sourceDurationSec,
      };
    }
  }
}

export async function analyzeWithGemini(payload: {
  projectId: string;
  movieTitle: string;
  sourceDurationSec: number;
  recapStyle: RecapStyle;
  targetLength: TargetLengthOption;
  transcriptText: string;
  clips: SceneClip[];
}): Promise<{ clips: SceneClip[]; packaging: YouTubePackaging }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(payload.projectId)}/analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      movieTitle: payload.movieTitle,
      sourceDurationSec: payload.sourceDurationSec,
      recapStyle: payload.recapStyle,
      targetLength: payload.targetLength,
      transcriptText: payload.transcriptText,
      clips: payload.clips,
    }),
  });
  return readJsonOrThrow(res);
}

export async function uploadVoiceoverAudio(
  projectId: string,
  fileOrBlob: File | Blob,
  filename: string
): Promise<{ voiceoverUrl: string; voiceoverFilename: string; voiceoverDurationSec: number }> {
  const form = new FormData();
  form.append('voiceover', fileOrBlob, filename);
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/voiceover`, {
    method: 'POST',
    body: form,
  });
  return readJsonOrThrow(res);
}

export async function deleteVoiceoverAudio(projectId: string): Promise<void> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/voiceover`, {
    method: 'DELETE',
  });
  await readJsonOrThrow(res);
}

export async function startRenderJob(payload: {
  projectId: string;
  clips: SceneClip[];
  settings: ExportSettings;
  srtContent: string;
}): Promise<{ jobId: string }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(payload.projectId)}/render`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      clips: payload.clips,
      settings: payload.settings,
      srtContent: payload.srtContent,
    }),
  });
  return readJsonOrThrow(res);
}

export async function fetchRenderJob(jobId: string): Promise<RenderJobStatus> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`);
  return readJsonOrThrow<RenderJobStatus>(res);
}

export interface DownloadProgressState {
  progress: number;
  loadedBytes: number;
  totalBytes: number;
  speedBytesPerSec: number;
  etaSec: number | null;
}

const DOWNLOAD_CHUNK_SIZE = 4 * 1024 * 1024; // 4 MB chunks match server Range cap

async function fetchRangeChunkWithRetry(
  url: string,
  start: number,
  end: number,
  maxAttempts = 3
): Promise<Response> {
  let lastError: Error | null = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const res = await fetch(url, {
        headers: {
          Range: `bytes=${start}-${end}`,
        },
        cache: 'no-store',
      });
      if (res.status === 206 || res.status === 200) {
        return res;
      }
      if (res.status === 404) {
        throw new Error('Rendered video file is no longer available on the server. Please re-render it.');
      }
      throw new Error(`Download failed (${res.status}) while fetching bytes ${start}-${end}.`);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error('Failed to download video chunk.');
      if (lastError.message.includes('no longer available')) {
        throw lastError;
      }
      if (attempt < maxAttempts) {
        await sleep(500 * attempt);
      }
    }
  }
  throw lastError ?? new Error('Failed to download video chunk.');
}

function parseContentRangeTotal(header: string | null): number | null {
  if (!header) return null;
  const match = /\/(\d+)$/.exec(header.trim());
  if (!match) return null;
  const total = Number.parseInt(match[1], 10);
  return Number.isFinite(total) && total > 0 ? total : null;
}

export async function downloadMediaInChunks(
  url: string,
  filename: string,
  expectedBytes: number,
  onProgress?: (state: DownloadProgressState) => void
): Promise<void> {
  const startedAt = Date.now();
  const chunks: ArrayBuffer[] = [];
  let loadedBytes = 0;
  let totalBytes = Math.max(0, expectedBytes || 0);

  while (true) {
    const reqEnd =
      totalBytes > 0
        ? Math.min(totalBytes - 1, loadedBytes + DOWNLOAD_CHUNK_SIZE - 1)
        : loadedBytes + DOWNLOAD_CHUNK_SIZE - 1;

    const res = await fetchRangeChunkWithRetry(url, loadedBytes, reqEnd);
    const buffer = await res.arrayBuffer();

    if (res.status === 200) {
      // Server returned the full body (e.g. small file without Range slicing)
      chunks.push(buffer);
      loadedBytes = buffer.byteLength;
      totalBytes = buffer.byteLength;
      const elapsedSec = Math.max(0.05, (Date.now() - startedAt) / 1000);
      onProgress?.({
        progress: 100,
        loadedBytes,
        totalBytes,
        speedBytesPerSec: loadedBytes / elapsedSec,
        etaSec: 0,
      });
      break;
    }

    const headerTotal = parseContentRangeTotal(res.headers.get('content-range'));
    if (headerTotal && headerTotal > 0) {
      totalBytes = headerTotal;
    }

    if (buffer.byteLength === 0) {
      throw new Error('Server returned an empty video chunk during download.');
    }

    chunks.push(buffer);
    loadedBytes += buffer.byteLength;

    const elapsedSec = Math.max(0.05, (Date.now() - startedAt) / 1000);
    const speedBytesPerSec = loadedBytes / elapsedSec;
    const progress = totalBytes > 0 ? Math.min(100, Math.round((loadedBytes / totalBytes) * 100)) : 0;
    const remainingSec =
      totalBytes > 0 && speedBytesPerSec > 0
        ? Math.max(0, Math.round((totalBytes - loadedBytes) / speedBytesPerSec))
        : null;

    onProgress?.({
      progress,
      loadedBytes,
      totalBytes,
      speedBytesPerSec,
      etaSec: remainingSec,
    });

    if (totalBytes > 0 && loadedBytes >= totalBytes) {
      break;
    }
    if (!totalBytes && buffer.byteLength < DOWNLOAD_CHUNK_SIZE) {
      break;
    }
  }

  const blob = new Blob(chunks, { type: 'video/mp4' });
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = filename.endsWith('.mp4') ? filename : `${filename}.mp4`;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
}

export async function uploadAndStartAutopilot(params: {
  file: File;
  movieTitle: string;
  transcriptText: string;
  voiceoverFile?: File | null;
  config: AutopilotConfig;
  onUploadProgress: (state: UploadProgressState) => void;
}): Promise<{ projectId: string; jobId: string }> {
  const startedAt = Date.now();
  const totalBytes = params.file.size;

  params.onUploadProgress({
    phase: 'init',
    filename: params.file.name,
    uploadedBytes: 0,
    totalBytes,
    currentChunk: 0,
    totalChunks: computeChunkCount(totalBytes, DEFAULT_CHUNK_SIZE),
    progress: 1,
    stage: 'Preparing chunked upload for Autopilot...',
    speedBytesPerSec: 0,
    elapsedSec: 0,
    etaSec: null,
  });

  const initRes = await fetch('/api/media/upload/init', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filename: params.file.name,
      totalBytes,
      mimeType: params.file.type,
    }),
  });
  const init = await readJsonOrThrow<{
    uploadId: string;
    projectId: string;
    chunkSize: number;
    totalChunks: number;
  }>(initRes);

  const chunkSize = init.chunkSize || DEFAULT_CHUNK_SIZE;
  const totalChunks = init.totalChunks || computeChunkCount(totalBytes, chunkSize);

  let uploadedBytes = 0;
  for (let i = 0; i < totalChunks; i += 1) {
    const start = i * chunkSize;
    const end = Math.min(totalBytes, start + chunkSize);
    const slice = params.file.slice(start, end);

    await putChunkWithRetry(init.uploadId, i, slice);
    uploadedBytes = end;

    const elapsedSec = Math.max(0.1, (Date.now() - startedAt) / 1000);
    const speedBytesPerSec = uploadedBytes / elapsedSec;
    const progress = Math.round(2 + (uploadedBytes / Math.max(1, totalBytes)) * 90);
    const remainingUploadSec =
      speedBytesPerSec > 0 ? (totalBytes - uploadedBytes) / speedBytesPerSec : 0;

    params.onUploadProgress({
      phase: 'uploading',
      filename: params.file.name,
      uploadedBytes,
      totalBytes,
      currentChunk: i + 1,
      totalChunks,
      progress,
      stage: `Uploading part ${i + 1} of ${totalChunks}...`,
      speedBytesPerSec,
      elapsedSec,
      etaSec: remainingUploadSec > 0 ? Math.round(remainingUploadSec) : null,
    });
  }

  // If the user attached a pre-recorded voice-over track, upload it before starting render
  let hasVoiceover = false;
  if (params.voiceoverFile) {
    params.onUploadProgress({
      phase: 'assembling',
      filename: params.file.name,
      uploadedBytes: totalBytes,
      totalBytes,
      currentChunk: totalChunks,
      totalChunks,
      progress: 94,
      stage: 'Uploading voice-over track...',
      speedBytesPerSec: 0,
      elapsedSec: (Date.now() - startedAt) / 1000,
      etaSec: null,
    });
    await uploadVoiceoverAudio(init.projectId, params.voiceoverFile, params.voiceoverFile.name);
    hasVoiceover = true;
  }

  params.onUploadProgress({
    phase: 'assembling',
    filename: params.file.name,
    uploadedBytes: totalBytes,
    totalBytes,
    currentChunk: totalChunks,
    totalChunks,
    progress: 97,
    stage: 'Assembling video and launching Autopilot...',
    speedBytesPerSec: 0,
    elapsedSec: (Date.now() - startedAt) / 1000,
    etaSec: null,
  });

  const completeRes = await fetch(
    `/api/media/upload/${encodeURIComponent(init.uploadId)}/complete-autopilot`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        movieTitle: params.movieTitle,
        recapStyle: params.config.recapStyle,
        targetLength: params.config.targetLength,
        analysisMode: params.config.analysisMode,
        sceneThreshold: params.config.sceneThreshold,
        transcriptText: params.transcriptText,
        exportSettings: {
          ...params.config.exportSettings,
          includeVoiceover: hasVoiceover || params.config.exportSettings.includeVoiceover,
        },
      }),
    }
  );
  return readJsonOrThrow<{ projectId: string; jobId: string }>(completeRes);
}

export async function startProjectAutopilot(params: {
  projectId: string;
  movieTitle: string;
  transcriptText: string;
  voiceoverFile?: File | null;
  hasExistingVoiceover?: boolean;
  config: AutopilotConfig;
}): Promise<{ projectId: string; jobId: string }> {
  let hasVoiceover = Boolean(params.hasExistingVoiceover);
  if (params.voiceoverFile) {
    await uploadVoiceoverAudio(params.projectId, params.voiceoverFile, params.voiceoverFile.name);
    hasVoiceover = true;
  }

  const res = await fetch(`/api/projects/${encodeURIComponent(params.projectId)}/autopilot`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      movieTitle: params.movieTitle,
      recapStyle: params.config.recapStyle,
      targetLength: params.config.targetLength,
      analysisMode: params.config.analysisMode,
      sceneThreshold: params.config.sceneThreshold,
      transcriptText: params.transcriptText,
      exportSettings: {
        ...params.config.exportSettings,
        includeVoiceover: hasVoiceover && params.config.exportSettings.includeVoiceover,
      },
    }),
  });
  return readJsonOrThrow<{ projectId: string; jobId: string }>(res);
}


