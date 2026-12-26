import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import {
  DATA_ROOT,
  DEMO_DEFAULT_CLIPS,
  DEMO_MOVIE_TITLE,
  DEMO_TRANSCRIPT_SRT,
  PROJECTS_DIR,
  RENDERS_DIR,
  detectScenesAndThumbnails,
  ensureDataDirs,
  ensureDemoMovie,
  isValidFilename,
  isValidId,
  probeMedia,
  renderStitchedVideo,
  resolveSafePath,
} from './server/media.ts';
import { analyzeMovieWithGemini } from './server/gemini.ts';
import { computeEtaSeconds, generateSrtFromClips } from './src/utils/timeline.ts';
import {
  TARGET_LENGTH_OPTIONS,
  buildFallbackPackaging,
  selectAutopilotClipsLocally,
} from './src/utils/autopilot.ts';
import type {
  AutopilotAnalysisMode,
  ExportSettings,
  RecapStyle,
  RenderJobStatus,
  SceneClip,
  TargetLengthOption,
  YouTubePackaging,
} from './src/types.ts';

ensureDataDirs();
const JOBS_DIR = path.join(DATA_ROOT, 'jobs');
fs.mkdirSync(JOBS_DIR, { recursive: true });

const app = express();
app.use(express.json({ limit: '10mb' }));

// Track async FFmpeg jobs (scene detection & MP4 rendering) in memory
const renderJobs = new Map<string, RenderJobStatus>();

// Track in-progress chunked uploads so large videos bypass proxy 32MB request caps
const CHUNK_SIZE_BYTES = 8 * 1024 * 1024; // 8 MB per chunk (well below Cloud Run's 32 MB limit)
const MAX_VIDEO_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB max video upload

interface PendingUpload {
  uploadId: string;
  projectId: string;
  filename: string;
  ext: string;
  totalBytes: number;
  totalChunks: number;
  receivedChunks: Set<number>;
  createdAtMs: number;
}

const pendingUploads = new Map<string, PendingUpload>();

// Clean up abandoned upload temp state older than 2 hours
setInterval(() => {
  const cutoff = Date.now() - 2 * 60 * 60 * 1000;
  for (const [id, session] of pendingUploads.entries()) {
    if (session.createdAtMs < cutoff) {
      try {
        const chunksDir = resolveSafePath(PROJECTS_DIR, session.projectId, 'chunks');
        fs.rmSync(chunksDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
      pendingUploads.delete(id);
    }
  }
}, 15 * 60 * 1000).unref();

// Safe extension allowlists
const ALLOWED_VIDEO_EXT = new Set(['.mp4', '.mov', '.webm', '.mkv', '.m4v']);
const ALLOWED_AUDIO_EXT = new Set(['.mp3', '.wav', '.m4a', '.webm', '.ogg', '.aac']);

const uploadStorage = multer.diskStorage({
  destination: (req, _file, cb) => {
    const projectId =
      (req as express.Request & { _uploadProjectId?: string })._uploadProjectId ??
      `proj_${crypto.randomUUID().slice(0, 12)}`;
    (req as express.Request & { _uploadProjectId?: string })._uploadProjectId = projectId;
    try {
      const dir = resolveSafePath(PROJECTS_DIR, projectId);
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    } catch (err) {
      cb(err as Error, PROJECTS_DIR);
    }
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `source${ALLOWED_VIDEO_EXT.has(ext) ? ext : '.mp4'}`);
  },
});

const videoUpload = multer({
  storage: uploadStorage,
  limits: { fileSize: MAX_VIDEO_BYTES },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (file.mimetype.startsWith('video/') || ALLOWED_VIDEO_EXT.has(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported video format. Please upload MP4, MOV, WebM, or MKV.'));
    }
  },
});

const voiceoverStorage = multer.diskStorage({
  destination: (req, _file, cb) => {
    const projectId = String(req.params.projectId || '');
    if (!isValidId(projectId)) {
      cb(new Error('Invalid project ID.'), PROJECTS_DIR);
      return;
    }
    try {
      const dir = resolveSafePath(PROJECTS_DIR, projectId);
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    } catch (err) {
      cb(err as Error, PROJECTS_DIR);
    }
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `voiceover${ALLOWED_AUDIO_EXT.has(ext) ? ext : '.webm'}`);
  },
});

const voiceoverUpload = multer({
  storage: voiceoverStorage,
  limits: { fileSize: 100 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (file.mimetype.startsWith('audio/') || file.mimetype === 'video/webm' || ALLOWED_AUDIO_EXT.has(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported audio format. Upload MP3, WAV, M4A, OGG, or WebM.'));
    }
  },
});

function updateJobProgress(jobId: string, progress: number, stage: string): void {
  const cur = renderJobs.get(jobId);
  if (!cur) return;
  const elapsedSec = cur.startedAtMs ? (Date.now() - cur.startedAtMs) / 1000 : 0;
  cur.progress = Math.min(100, Math.max(0, Math.round(progress)));
  cur.stage = stage;
  cur.etaSec = computeEtaSeconds(cur.progress, elapsedSec);
}

function appendJobLog(jobId: string, message: string): void {
  const cur = renderJobs.get(jobId);
  if (!cur) return;
  if (!cur.stageLog) cur.stageLog = [];
  cur.stageLog.push({ at: new Date().toISOString(), message });
  if (cur.stageLog.length > 40) {
    cur.stageLog = cur.stageLog.slice(-40);
  }
}

function persistJobSnapshot(job: RenderJobStatus): void {
  try {
    if (!isValidId(job.id)) return;
    const filePath = resolveSafePath(JOBS_DIR, `${job.id}.json`);
    fs.writeFileSync(filePath, JSON.stringify(job), 'utf8');
  } catch {
    // non-fatal
  }
}

function loadPersistedJobSnapshot(jobId: string): RenderJobStatus | null {
  try {
    if (!isValidId(jobId)) return null;
    const filePath = resolveSafePath(JOBS_DIR, `${jobId}.json`);
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw) as RenderJobStatus;
  } catch {
    return null;
  }
}

const VALID_RECAP_STYLES = new Set<RecapStyle>([
  'ronaix_suspense',
  'orakutv_fast',
  'chronological',
  'ending_explained',
]);
const VALID_TARGET_LENGTHS = new Set<TargetLengthOption>(
  TARGET_LENGTH_OPTIONS.map((opt) => opt.value)
);
const VALID_ANALYSIS_MODES = new Set<AutopilotAnalysisMode>([
  'auto',
  'local_free',
  'gemini_strict',
]);

function normalizeExportSettings(
  raw: Partial<ExportSettings> | undefined,
  voiceoverPath?: string
): ExportSettings {
  return {
    resolution:
      raw?.resolution === '1920x1080' || raw?.resolution === '720x1280'
        ? raw.resolution
        : '1280x720',
    fps: raw?.fps === 30 ? 30 : 24,
    transition: raw?.transition === 'hard_cut' ? 'hard_cut' : 'fade_black',
    originalAudioVolume: Math.min(1, Math.max(0, Number(raw?.originalAudioVolume ?? 0.2))),
    voiceoverVolume: Math.min(1.5, Math.max(0, Number(raw?.voiceoverVolume ?? 1.0))),
    subtleZoom: Boolean(raw?.subtleZoom),
    mirrorHorizontal: Boolean(raw?.mirrorHorizontal),
    cinemaGrade: Boolean(raw?.cinemaGrade),
    burnSubtitles: Boolean(raw?.burnSubtitles),
    includeVoiceover: Boolean(raw?.includeVoiceover && voiceoverPath),
  };
}

function findFileByPrefix(dir: string, prefix: string): string | null {
  if (!fs.existsSync(dir)) return null;
  const match = fs.readdirSync(dir).find((name) => name.startsWith(prefix));
  return match ? resolveSafePath(dir, match) : null;
}

function getContentTypeForMedia(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.mp4' || ext === '.m4v') return 'video/mp4';
  if (ext === '.webm') return 'video/webm';
  if (ext === '.mov') return 'video/quicktime';
  if (ext === '.mkv') return 'video/x-matroska';
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.wav') return 'audio/wav';
  if (ext === '.m4a') return 'audio/mp4';
  if (ext === '.ogg') return 'audio/ogg';
  return 'application/octet-stream';
}

const MAX_STREAM_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MB cap so proxies (e.g. Cloud Run 32MB limit) never truncate video

function streamMediaWithRange(
  req: express.Request,
  res: express.Response,
  filePath: string,
  downloadName?: string
): void {
  if (!fs.existsSync(filePath)) {
    res.status(404).json({ error: 'Media file not found.' });
    return;
  }

  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const contentType = getContentTypeForMedia(filePath);

  const commonHeaders: Record<string, string | number> = {
    'Accept-Ranges': 'bytes',
    'Content-Type': contentType,
    'Cache-Control': 'no-transform',
    'X-Content-Type-Options': 'nosniff',
  };

  if (downloadName) {
    commonHeaders['Content-Disposition'] = `attachment; filename="${downloadName.replace(/[^a-zA-Z0-9._-]/g, '_')}"`;
  }

  const range = req.headers.range;

  if (req.method === 'HEAD') {
    res.writeHead(200, {
      ...commonHeaders,
      'Content-Length': fileSize,
    });
    res.end();
    return;
  }

  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (!match) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }

    const startStr = match[1];
    const endStr = match[2];
    let start: number;
    let end: number;

    if (startStr === '' && endStr !== '') {
      // Suffix range: bytes=-500
      const suffix = Number.parseInt(endStr, 10);
      if (!Number.isFinite(suffix) || suffix <= 0) {
        res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
        return;
      }
      start = Math.max(0, fileSize - suffix);
      end = fileSize - 1;
    } else if (startStr !== '') {
      start = Number.parseInt(startStr, 10);
      end = endStr !== '' ? Number.parseInt(endStr, 10) : fileSize - 1;
    } else {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }

    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < 0 ||
      start >= fileSize ||
      start > end
    ) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }

    // Clamp every Range chunk to MAX_STREAM_CHUNK_BYTES (4 MB) so browsers play & seek large MP4s cleanly
    const clampedEnd = Math.min(end, start + MAX_STREAM_CHUNK_BYTES - 1, fileSize - 1);
    const chunkSize = clampedEnd - start + 1;

    res.writeHead(206, {
      ...commonHeaders,
      'Content-Range': `bytes ${start}-${clampedEnd}/${fileSize}`,
      'Content-Length': chunkSize,
    });

    const stream = fs.createReadStream(filePath, { start, end: clampedEnd });
    res.on('close', () => {
      if (!stream.destroyed) stream.destroy();
    });
    stream.on('error', () => {
      if (!res.headersSent) {
        res.status(500).end();
      } else {
        res.end();
      }
    });
    stream.pipe(res);
    return;
  }

  // Non-Range GET fallback (kept simple for small files and direct downloads)
  res.writeHead(200, {
    ...commonHeaders,
    'Content-Length': fileSize,
  });
  const stream = fs.createReadStream(filePath);
  res.on('close', () => {
    if (!stream.destroyed) stream.destroy();
  });
  stream.on('error', () => {
    if (!res.headersSent) {
      res.status(500).end();
    } else {
      res.end();
    }
  });
  stream.pipe(res);
}

function startSceneDetectionJob(
  projectId: string,
  sourcePath: string,
  sourceFilename: string,
  threshold: number
): string {
  const jobId = `det_${crypto.randomBytes(6).toString('hex')}`;
  const job: RenderJobStatus = {
    id: jobId,
    projectId,
    kind: 'detect',
    status: 'processing',
    progress: 2,
    stage: 'Inspecting video stream...',
    startedAtMs: Date.now(),
    etaSec: null,
  };
  renderJobs.set(jobId, job);

  (async () => {
    try {
      const probe = await probeMedia(sourcePath);
      if (probe.durationSec <= 0) {
        throw new Error('Uploaded file does not contain a readable video stream.');
      }

      const projectDir = resolveSafePath(PROJECTS_DIR, projectId);
      const thumbsDir = resolveSafePath(projectDir, 'thumbs');
      const stamp = Date.now().toString(36);

      const scenes = await detectScenesAndThumbnails(
        sourcePath,
        thumbsDir,
        probe.durationSec,
        threshold,
        24,
        (progress, stage) => updateJobProgress(jobId, progress, stage)
      );

      const clips: SceneClip[] = scenes.map((s, idx) => ({
        id: `scene-${idx + 1}-${stamp}`,
        title: `Scene ${idx + 1}`,
        category: idx === 0 ? 'Hook' : idx === scenes.length - 1 ? 'Resolution' : 'Scene',
        startSec: s.startSec,
        endSec: s.endSec,
        summary: '',
        voiceoverLine: '',
        keep: true,
        thumbnailUrl: `/api/media/${projectId}/thumbs/${s.thumbnailFile}?v=${stamp}`,
      }));

      const cur = renderJobs.get(jobId);
      if (cur) {
        cur.status = 'done';
        cur.progress = 100;
        cur.etaSec = 0;
        cur.stage = `Detected ${clips.length} scenes`;
        cur.detectOutput = {
          clips,
          sourceDurationSec: probe.durationSec,
          sourceWidth: probe.width,
          sourceHeight: probe.height,
          hasSourceAudio: probe.hasAudio,
          sourceFilename,
          sourceUrl: `/api/media/${projectId}/source`,
        };
      }
    } catch (error) {
      const cur = renderJobs.get(jobId);
      if (cur) {
        cur.status = 'error';
        cur.stage = 'Scene detection failed';
        cur.error = error instanceof Error ? error.message : 'Failed to inspect video.';
      }
    }
  })();

  return jobId;
}

interface AutopilotJobParams {
  projectId: string;
  sourcePath: string;
  sourceFilename: string;
  movieTitle: string;
  recapStyle: RecapStyle;
  targetLength: TargetLengthOption;
  analysisMode: AutopilotAnalysisMode;
  sceneThreshold: number;
  transcriptText: string;
  exportSettings?: Partial<ExportSettings>;
}

function startAutopilotPipelineJob(params: AutopilotJobParams): string {
  const jobId = `auto_${crypto.randomBytes(6).toString('hex')}`;
  const job: RenderJobStatus = {
    id: jobId,
    projectId: params.projectId,
    kind: 'autopilot',
    autopilotPhase: 'detecting',
    status: 'processing',
    progress: 2,
    stage: 'Starting autonomous pipeline...',
    startedAtMs: Date.now(),
    etaSec: null,
    stageLog: [{ at: new Date().toISOString(), message: 'Autopilot pipeline initialized' }],
  };
  renderJobs.set(jobId, job);
  persistJobSnapshot(job);

  (async () => {
    try {
      const projectDir = resolveSafePath(PROJECTS_DIR, params.projectId);
      const thumbsDir = resolveSafePath(projectDir, 'thumbs');
      const voiceoverPath = findFileByPrefix(projectDir, 'voiceover.') ?? undefined;
      const settings = normalizeExportSettings(params.exportSettings, voiceoverPath);
      const clampedThreshold = Math.min(0.55, Math.max(0.12, Number(params.sceneThreshold) || 0.28));

      // ── Stage 1: Probe & Detect Scenes (2% -> 38%) ──
      updateJobProgress(jobId, 4, 'Inspecting video stream...');
      const probe = await probeMedia(params.sourcePath);
      if (probe.durationSec <= 0) {
        throw new Error('Uploaded file does not contain a readable video stream.');
      }

      const stamp = Date.now().toString(36);
      appendJobLog(
        jobId,
        `Detected ${probe.width}×${probe.height} video (${Math.round(probe.durationSec)}s). Scanning scenes...`
      );
      const scenes = await detectScenesAndThumbnails(
        params.sourcePath,
        thumbsDir,
        probe.durationSec,
        clampedThreshold,
        24,
        (pct, stage) => {
          const mapped = Math.min(38, Math.max(5, Math.round(5 + (pct / 100) * 33)));
          updateJobProgress(jobId, mapped, `Detecting scenes: ${stage}`);
        }
      );

      let clips: SceneClip[] = scenes.map((s, idx) => ({
        id: `scene-${idx + 1}-${stamp}`,
        title: `Scene ${idx + 1}`,
        category: idx === 0 ? 'Hook' : idx === scenes.length - 1 ? 'Resolution' : 'Scene',
        startSec: s.startSec,
        endSec: s.endSec,
        summary: '',
        voiceoverLine: '',
        keep: true,
        thumbnailUrl: `/api/media/${params.projectId}/thumbs/${s.thumbnailFile}?v=${stamp}`,
      }));

      appendJobLog(jobId, `Found ${clips.length} scenes using local FFmpeg scan`);

      // ── Stage 2: Analyze, Order & Cut (38% -> 50%) ──
      const curForAnalysis = renderJobs.get(jobId);
      if (curForAnalysis) curForAnalysis.autopilotPhase = 'analyzing';

      let packaging: YouTubePackaging;
      let usedAi = false;
      let analysisNote = '';

      if (params.analysisMode === 'local_free') {
        updateJobProgress(jobId, 42, 'Selecting best story beats locally (free mode)...');
        clips = selectAutopilotClipsLocally(
          clips,
          probe.durationSec,
          params.targetLength,
          params.transcriptText,
          params.recapStyle
        );
        packaging = buildFallbackPackaging(params.movieTitle, clips, params.recapStyle);
        analysisNote = 'Used free local smart-cut selection across the story arc.';
        appendJobLog(jobId, `Selected ${clips.filter((c) => c.keep).length} key beats locally (zero API cost)`);
      } else {
        const key = process.env.GEMINI_API_KEY;
        const hasKey = Boolean(key && key !== 'MY_GEMINI_API_KEY');
        if (!hasKey && params.analysisMode === 'gemini_strict') {
          throw new Error(
            'GEMINI_API_KEY is not configured. Add it in Secrets or switch Analysis Mode to Auto / Local Free.'
          );
        }

        if (hasKey) {
          updateJobProgress(jobId, 42, 'Analyzing story beats and pacing with AI...');
          try {
            const aiResult = await analyzeMovieWithGemini({
              movieTitle: params.movieTitle,
              sourceDurationSec: probe.durationSec,
              recapStyle: params.recapStyle,
              targetLength: params.targetLength,
              transcriptText: params.transcriptText,
              existingClips: clips,
              thumbsDir,
            });
            clips = aiResult.clips;
            packaging = aiResult.packaging;
            usedAi = true;
            analysisNote = 'Analyzed, ordered, and scripted with Gemini AI.';
            appendJobLog(
              jobId,
              `AI selected ${clips.filter((c) => c.keep).length} story beats and generated YouTube titles`
            );
          } catch (aiErr) {
            if (params.analysisMode === 'gemini_strict') {
              throw aiErr;
            }
            const reason = aiErr instanceof Error ? aiErr.message.slice(0, 120) : 'AI unavailable';
            appendJobLog(jobId, `AI unavailable (${reason}) — switching to local smart-cut automatically`);
            clips = selectAutopilotClipsLocally(
              clips,
              probe.durationSec,
              params.targetLength,
              params.transcriptText,
              params.recapStyle
            );
            packaging = buildFallbackPackaging(params.movieTitle, clips, params.recapStyle);
            analysisNote = 'Switched automatically to free local smart-cut after AI was unavailable.';
          }
        } else {
          updateJobProgress(jobId, 42, 'No API key set — running free local smart-cut...');
          clips = selectAutopilotClipsLocally(
            clips,
            probe.durationSec,
            params.targetLength,
            params.transcriptText,
            params.recapStyle
          );
          packaging = buildFallbackPackaging(params.movieTitle, clips, params.recapStyle);
          analysisNote = 'Completed with free local smart-cut (no Gemini API key configured).';
          appendJobLog(
            jobId,
            `No API key found — selected ${clips.filter((c) => c.keep).length} story beats locally`
          );
        }
      }

      const keptCount = clips.filter((c) => c.keep && c.endSec > c.startSec + 0.1).length;
      if (keptCount === 0) {
        throw new Error('Autonomous cut selected zero valid clips.');
      }

      updateJobProgress(jobId, 50, `Preparing FFmpeg render for ${keptCount} clips...`);

      // ── Stage 3: Stitch & Render MP4 (50% -> 99%) ──
      const curForRender = renderJobs.get(jobId);
      if (curForRender) curForRender.autopilotPhase = 'rendering';
      persistJobSnapshot(job);

      const renderJobId = `job_${crypto.randomBytes(6).toString('hex')}`;
      const jobDir = resolveSafePath(RENDERS_DIR, renderJobId);
      const srtContent = generateSrtFromClips(clips, probe.durationSec);

      const renderResult = await renderStitchedVideo({
        sourcePath: params.sourcePath,
        hasSourceAudio: probe.hasAudio,
        clips,
        settings,
        voiceoverPath,
        srtContent,
        jobDir,
        onProgress: (pct, stage) => {
          const mapped = Math.min(99, Math.max(51, Math.round(50 + (pct / 100) * 49)));
          updateJobProgress(jobId, mapped, stage);
        },
      });

      const output = {
        jobId: renderJobId,
        outputUrl: `/api/renders/${renderJobId}/output.mp4`,
        srtUrl: `/api/renders/${renderJobId}/captions.srt`,
        fileSizeBytes: renderResult.fileSizeBytes,
        durationSec: renderResult.durationSec,
        renderedAt: new Date().toISOString(),
      };

      const cur = renderJobs.get(jobId);
      if (cur) {
        cur.status = 'done';
        cur.autopilotPhase = 'done';
        cur.progress = 100;
        cur.etaSec = 0;
        cur.stage = 'Autopilot complete — ready to download';
        cur.output = output;
        cur.autopilotOutput = {
          projectId: params.projectId,
          movieTitle: params.movieTitle,
          sourceFilename: params.sourceFilename,
          sourceUrl: `/api/media/${params.projectId}/source`,
          sourceDurationSec: probe.durationSec,
          sourceWidth: probe.width,
          sourceHeight: probe.height,
          hasSourceAudio: probe.hasAudio,
          clips,
          packaging,
          output,
          usedAi,
          analysisNote,
        };
        appendJobLog(
          jobId,
          `Rendered MP4 (${Math.round(renderResult.durationSec)}s, ${(renderResult.fileSizeBytes / (1024 * 1024)).toFixed(1)} MB)`
        );
        persistJobSnapshot(cur);
      }
    } catch (error) {
      const cur = renderJobs.get(jobId);
      if (cur) {
        cur.status = 'error';
        cur.autopilotPhase = 'error';
        cur.stage = 'Autopilot failed';
        cur.error = error instanceof Error ? error.message : 'Autonomous pipeline failed.';
        appendJobLog(jobId, `Error: ${cur.error}`);
        persistJobSnapshot(cur);
      }
    }
  })();

  return jobId;
}

// Health check
app.get('/api/health', (_req, res) => {
  const key = process.env.GEMINI_API_KEY;
  res.json({
    ok: true,
    ffmpegAvailable: true,
    aiConfigured: Boolean(key && key !== 'MY_GEMINI_API_KEY'),
    chunkSizeBytes: CHUNK_SIZE_BYTES,
    maxVideoBytes: MAX_VIDEO_BYTES,
  });
});

// ── Chunked Resumable Video Upload (bypasses proxy 32MB request body limits) ──

app.post('/api/media/upload/init', (req, res) => {
  const rawName = String(req.body?.filename || '').trim();
  const totalBytes = Number(req.body?.totalBytes ?? 0);
  const mimeType = String(req.body?.mimeType || '');

  if (!rawName || !Number.isFinite(totalBytes) || totalBytes <= 0) {
    res.status(400).json({ error: 'Valid filename and file size are required.' });
    return;
  }
  if (totalBytes > MAX_VIDEO_BYTES) {
    res.status(413).json({
      error: `Video file exceeds the 2 GB limit (${(totalBytes / (1024 * 1024 * 1024)).toFixed(2)} GB selected).`,
    });
    return;
  }

  const ext = path.extname(rawName).toLowerCase();
  if (!mimeType.startsWith('video/') && !ALLOWED_VIDEO_EXT.has(ext)) {
    res.status(400).json({ error: 'Unsupported video format. Please upload MP4, MOV, WebM, or MKV.' });
    return;
  }

  const uploadId = `up_${crypto.randomBytes(8).toString('hex')}`;
  const projectId = `proj_${crypto.randomUUID().slice(0, 12)}`;
  const safeExt = ALLOWED_VIDEO_EXT.has(ext) ? ext : '.mp4';
  const totalChunks = Math.ceil(totalBytes / CHUNK_SIZE_BYTES);

  const chunksDir = resolveSafePath(PROJECTS_DIR, projectId, 'chunks');
  fs.mkdirSync(chunksDir, { recursive: true });

  pendingUploads.set(uploadId, {
    uploadId,
    projectId,
    filename: rawName.slice(0, 180),
    ext: safeExt,
    totalBytes,
    totalChunks,
    receivedChunks: new Set<number>(),
    createdAtMs: Date.now(),
  });

  res.json({
    uploadId,
    projectId,
    chunkSize: CHUNK_SIZE_BYTES,
    totalChunks,
  });
});

app.put(
  '/api/media/upload/:uploadId/chunk',
  express.raw({ type: 'application/octet-stream', limit: '12mb' }),
  (req, res) => {
    const { uploadId } = req.params;
    const session = pendingUploads.get(uploadId);
    if (!session) {
      res.status(404).json({ error: 'Upload session expired or not found. Please try uploading again.' });
      return;
    }

    const index = Number.parseInt(String(req.query.index ?? ''), 10);
    if (!Number.isInteger(index) || index < 0 || index >= session.totalChunks) {
      res.status(400).json({ error: 'Invalid upload chunk index.' });
      return;
    }

    const body = req.body as Buffer;
    if (!Buffer.isBuffer(body) || body.length === 0) {
      res.status(400).json({ error: 'Empty chunk payload received.' });
      return;
    }

    try {
      const chunksDir = resolveSafePath(PROJECTS_DIR, session.projectId, 'chunks');
      const chunkPath = resolveSafePath(chunksDir, `chunk_${String(index).padStart(6, '0')}.bin`);
      fs.writeFileSync(chunkPath, body);
      session.receivedChunks.add(index);
      res.json({
        ok: true,
        index,
        receivedCount: session.receivedChunks.size,
        totalChunks: session.totalChunks,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to store uploaded chunk.';
      res.status(500).json({ error: msg });
    }
  }
);

app.post('/api/media/upload/:uploadId/complete', async (req, res) => {
  const { uploadId } = req.params;
  const session = pendingUploads.get(uploadId);
  if (!session) {
    res.status(404).json({ error: 'Upload session expired or not found.' });
    return;
  }

  if (session.receivedChunks.size !== session.totalChunks) {
    res.status(400).json({
      error: `Upload incomplete (${session.receivedChunks.size} of ${session.totalChunks} chunks received).`,
    });
    return;
  }

  try {
    const projectDir = resolveSafePath(PROJECTS_DIR, session.projectId);
    const chunksDir = resolveSafePath(projectDir, 'chunks');
    const destPath = resolveSafePath(projectDir, `source${session.ext}`);

    // Stream chunks sequentially into final video file without holding whole file in RAM
    await new Promise<void>((resolve, reject) => {
      const outStream = fs.createWriteStream(destPath);
      outStream.on('error', reject);

      let i = 0;
      const appendNext = () => {
        if (i >= session.totalChunks) {
          outStream.end(() => resolve());
          return;
        }
        const chunkPath = resolveSafePath(chunksDir, `chunk_${String(i).padStart(6, '0')}.bin`);
        const readStream = fs.createReadStream(chunkPath);
        readStream.on('error', (err) => {
          outStream.destroy();
          reject(err);
        });
        readStream.on('end', () => {
          fs.rmSync(chunkPath, { force: true });
          i += 1;
          appendNext();
        });
        readStream.pipe(outStream, { end: false });
      };
      appendNext();
    });

    fs.rmSync(chunksDir, { recursive: true, force: true });
    pendingUploads.delete(uploadId);

    const thresholdRaw = Number(req.body?.threshold ?? 0.28);
    const jobId = startSceneDetectionJob(session.projectId, destPath, session.filename, thresholdRaw);

    res.status(202).json({
      projectId: session.projectId,
      jobId,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to assemble uploaded video.';
    res.status(500).json({ error: msg });
  }
});

// Assemble chunked upload and immediately launch full autonomous Detect -> Analyze -> Cut -> Render job
app.post('/api/media/upload/:uploadId/complete-autopilot', async (req, res) => {
  const { uploadId } = req.params;
  const session = pendingUploads.get(uploadId);
  if (!session) {
    res.status(404).json({ error: 'Upload session expired or not found.' });
    return;
  }

  if (session.receivedChunks.size !== session.totalChunks) {
    res.status(400).json({
      error: `Upload incomplete (${session.receivedChunks.size} of ${session.totalChunks} chunks received).`,
    });
    return;
  }

  try {
    const projectDir = resolveSafePath(PROJECTS_DIR, session.projectId);
    const chunksDir = resolveSafePath(projectDir, 'chunks');
    const destPath = resolveSafePath(projectDir, `source${session.ext}`);

    await new Promise<void>((resolve, reject) => {
      const outStream = fs.createWriteStream(destPath);
      outStream.on('error', reject);

      let i = 0;
      const appendNext = () => {
        if (i >= session.totalChunks) {
          outStream.end(() => resolve());
          return;
        }
        const chunkPath = resolveSafePath(chunksDir, `chunk_${String(i).padStart(6, '0')}.bin`);
        const readStream = fs.createReadStream(chunkPath);
        readStream.on('error', (err) => {
          outStream.destroy();
          reject(err);
        });
        readStream.on('end', () => {
          fs.rmSync(chunkPath, { force: true });
          i += 1;
          appendNext();
        });
        readStream.pipe(outStream, { end: false });
      };
      appendNext();
    });

    fs.rmSync(chunksDir, { recursive: true, force: true });
    pendingUploads.delete(uploadId);

    const body = req.body as {
      movieTitle?: string;
      recapStyle?: string;
      targetLength?: string;
      analysisMode?: string;
      sceneThreshold?: number;
      transcriptText?: string;
      exportSettings?: Partial<ExportSettings>;
    };

    const recapStyle: RecapStyle = VALID_RECAP_STYLES.has(body.recapStyle as RecapStyle)
      ? (body.recapStyle as RecapStyle)
      : 'ronaix_suspense';
    const targetLength: TargetLengthOption = VALID_TARGET_LENGTHS.has(body.targetLength as TargetLengthOption)
      ? (body.targetLength as TargetLengthOption)
      : 'min_3';
    const analysisMode: AutopilotAnalysisMode = VALID_ANALYSIS_MODES.has(body.analysisMode as AutopilotAnalysisMode)
      ? (body.analysisMode as AutopilotAnalysisMode)
      : 'auto';

    const fallbackTitle = session.filename.replace(/\.[^.]+$/, '').replace(/[._-]+/g, ' ').trim();
    const movieTitle = String(body.movieTitle || fallbackTitle || 'Untitled Movie').slice(0, 120);

    const jobId = startAutopilotPipelineJob({
      projectId: session.projectId,
      sourcePath: destPath,
      sourceFilename: session.filename,
      movieTitle,
      recapStyle,
      targetLength,
      analysisMode,
      sceneThreshold: Number(body.sceneThreshold ?? 0.28),
      transcriptText: String(body.transcriptText || '').slice(0, 120000),
      exportSettings: body.exportSettings,
    });

    res.status(202).json({
      projectId: session.projectId,
      jobId,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to start autonomous pipeline.';
    res.status(500).json({ error: msg });
  }
});

// Launch full autonomous Detect -> Analyze -> Cut -> Render pipeline on an existing project
app.post('/api/projects/:projectId/autopilot', (req, res) => {
  const { projectId } = req.params;
  if (!isValidId(projectId)) {
    res.status(400).json({ error: 'Invalid project ID.' });
    return;
  }

  const projectDir = resolveSafePath(PROJECTS_DIR, projectId);
  const sourcePath = findFileByPrefix(projectDir, 'source.');
  if (!sourcePath) {
    res.status(404).json({ error: 'Source video not found on server. Please re-upload or choose the sample film.' });
    return;
  }

  const body = req.body as {
    movieTitle?: string;
    recapStyle?: string;
    targetLength?: string;
    analysisMode?: string;
    sceneThreshold?: number;
    transcriptText?: string;
    exportSettings?: Partial<ExportSettings>;
  };

  const recapStyle: RecapStyle = VALID_RECAP_STYLES.has(body.recapStyle as RecapStyle)
    ? (body.recapStyle as RecapStyle)
    : 'ronaix_suspense';
  const targetLength: TargetLengthOption = VALID_TARGET_LENGTHS.has(body.targetLength as TargetLengthOption)
    ? (body.targetLength as TargetLengthOption)
    : 'min_3';
  const analysisMode: AutopilotAnalysisMode = VALID_ANALYSIS_MODES.has(body.analysisMode as AutopilotAnalysisMode)
    ? (body.analysisMode as AutopilotAnalysisMode)
    : 'auto';

  const movieTitle = String(body.movieTitle || path.basename(sourcePath)).slice(0, 120);

  const jobId = startAutopilotPipelineJob({
    projectId,
    sourcePath,
    sourceFilename: path.basename(sourcePath),
    movieTitle,
    recapStyle,
    targetLength,
    analysisMode,
    sceneThreshold: Number(body.sceneThreshold ?? 0.28),
    transcriptText: String(body.transcriptText || '').slice(0, 120000),
    exportSettings: body.exportSettings,
  });

  res.status(202).json({
    projectId,
    jobId,
  });
});

// Legacy single-request upload route (for small files / backwards compatibility)
app.post('/api/media/upload', (req, res) => {
  videoUpload.single('video')(req, res, async (err) => {
    if (err) {
      res.status(err.message?.includes('File too large') ? 413 : 400).json({
        error: err.message || 'Video upload failed.',
      });
      return;
    }
    const file = req.file;
    const projectId = (req as express.Request & { _uploadProjectId?: string })._uploadProjectId;
    if (!file || !projectId) {
      res.status(400).json({ error: 'Please select a video file to upload.' });
      return;
    }

    try {
      const probe = await probeMedia(file.path);
      if (probe.durationSec <= 0) {
        throw new Error('Uploaded file does not contain a readable video stream.');
      }

      const projectDir = resolveSafePath(PROJECTS_DIR, projectId);
      const thumbsDir = resolveSafePath(projectDir, 'thumbs');
      const scenes = await detectScenesAndThumbnails(file.path, thumbsDir, probe.durationSec, 0.28);

      const clips: SceneClip[] = scenes.map((s, idx) => ({
        id: `scene-${idx + 1}-${crypto.randomBytes(3).toString('hex')}`,
        title: `Scene ${idx + 1}`,
        category: idx === 0 ? 'Hook' : idx === scenes.length - 1 ? 'Resolution' : 'Scene',
        startSec: s.startSec,
        endSec: s.endSec,
        summary: '',
        voiceoverLine: '',
        keep: true,
        thumbnailUrl: `/api/media/${projectId}/thumbs/${s.thumbnailFile}`,
      }));

      res.json({
        projectId,
        sourceFilename: file.originalname,
        sourceUrl: `/api/media/${projectId}/source`,
        sourceDurationSec: probe.durationSec,
        sourceWidth: probe.width,
        sourceHeight: probe.height,
        hasSourceAudio: probe.hasAudio,
        clips,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to process uploaded video.';
      res.status(500).json({ error: msg });
    }
  });
});

// Create/load real playable sample movie MP4 (zero downloads required)
app.post('/api/media/demo', async (_req, res) => {
  try {
    const demoVideoPath = await ensureDemoMovie();
    const projectId = `demo_${crypto.randomBytes(4).toString('hex')}`;
    const projectDir = resolveSafePath(PROJECTS_DIR, projectId);
    const thumbsDir = resolveSafePath(projectDir, 'thumbs');
    fs.mkdirSync(thumbsDir, { recursive: true });

    const destSource = resolveSafePath(projectDir, 'source.mp4');
    fs.copyFileSync(demoVideoPath, destSource);

    const probe = await probeMedia(destSource);
    const scenes = await detectScenesAndThumbnails(destSource, thumbsDir, probe.durationSec, 0.25);

    const clips: SceneClip[] = DEMO_DEFAULT_CLIPS.map((preset, idx) => {
      const matchedThumb = scenes[idx]?.thumbnailFile ?? scenes[scenes.length - 1]?.thumbnailFile;
      return {
        ...preset,
        thumbnailUrl: matchedThumb ? `/api/media/${projectId}/thumbs/${matchedThumb}` : undefined,
      };
    });

    res.json({
      projectId,
      movieTitle: DEMO_MOVIE_TITLE,
      sourceFilename: 'the_last_signal_sample.mp4',
      sourceUrl: `/api/media/${projectId}/source`,
      sourceDurationSec: probe.durationSec,
      sourceWidth: probe.width,
      sourceHeight: probe.height,
      hasSourceAudio: probe.hasAudio,
      transcriptText: DEMO_TRANSCRIPT_SRT,
      clips,
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Could not build sample movie.';
    res.status(500).json({ error: msg });
  }
});

// Stream source video with Range support
app.get('/api/media/:projectId/source', (req, res) => {
  const { projectId } = req.params;
  if (!isValidId(projectId)) {
    res.status(400).json({ error: 'Invalid project ID.' });
    return;
  }
  const dir = resolveSafePath(PROJECTS_DIR, projectId);
  const filePath = findFileByPrefix(dir, 'source.');
  if (!filePath) {
    res.status(404).json({ error: 'Source video not found on server.' });
    return;
  }
  streamMediaWithRange(req, res, filePath);
});

// Serve extracted scene thumbnail
app.get('/api/media/:projectId/thumbs/:thumbName', (req, res) => {
  const { projectId, thumbName } = req.params;
  if (!isValidId(projectId) || !isValidFilename(thumbName) || !thumbName.endsWith('.jpg')) {
    res.status(400).json({ error: 'Invalid thumbnail request.' });
    return;
  }
  const thumbPath = resolveSafePath(PROJECTS_DIR, projectId, 'thumbs', thumbName);
  if (!fs.existsSync(thumbPath)) {
    res.status(404).json({ error: 'Thumbnail not found.' });
    return;
  }
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.sendFile(thumbPath);
});

// Re-run free local FFmpeg scene detection as async job with live progress & ETA
app.post('/api/projects/:projectId/detect-scenes', async (req, res) => {
  const { projectId } = req.params;
  if (!isValidId(projectId)) {
    res.status(400).json({ error: 'Invalid project ID.' });
    return;
  }
  const dir = resolveSafePath(PROJECTS_DIR, projectId);
  const sourcePath = findFileByPrefix(dir, 'source.');
  if (!sourcePath) {
    res.status(404).json({ error: 'Source video not found. Please re-upload or load sample movie.' });
    return;
  }

  const thresholdRaw = Number(req.body?.threshold ?? 0.28);
  const jobId = startSceneDetectionJob(projectId, sourcePath, path.basename(sourcePath), thresholdRaw);
  res.status(202).json({ jobId });
});

// AI Story Analysis & Voice-Over Scripting (Gemini server-side)
app.post('/api/projects/:projectId/analyze', async (req, res) => {
  const { projectId } = req.params;
  if (!isValidId(projectId)) {
    res.status(400).json({ error: 'Invalid project ID.' });
    return;
  }

  try {
    const dir = resolveSafePath(PROJECTS_DIR, projectId);
    const thumbsDir = resolveSafePath(dir, 'thumbs');
    const body = req.body as {
      movieTitle?: string;
      sourceDurationSec?: number;
      recapStyle?: string;
      targetLength?: string;
      transcriptText?: string;
      clips?: SceneClip[];
    };

    const durationSec = Number(body.sourceDurationSec ?? 0);
    if (!Number.isFinite(durationSec) || durationSec <= 0) {
      res.status(400).json({ error: 'Valid source video duration is required before analyzing.' });
      return;
    }

    const result = await analyzeMovieWithGemini({
      movieTitle: String(body.movieTitle || 'Untitled Movie').slice(0, 120),
      sourceDurationSec: durationSec,
      recapStyle: (body.recapStyle as 'ronaix_suspense') || 'ronaix_suspense',
      targetLength: (body.targetLength as 'short_60') || 'min_3',
      transcriptText: String(body.transcriptText || ''),
      existingClips: Array.isArray(body.clips) ? body.clips : [],
      thumbsDir,
    });

    res.json(result);
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'AI analysis failed.';
    const status = msg.includes('GEMINI_API_KEY')
      ? 503
      : msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')
        ? 429
        : msg.includes('PERMISSION_DENIED') || msg.includes('API_KEY_INVALID')
          ? 403
          : 500;
    res.status(status).json({ error: msg });
  }
});

// Upload user-recorded or external voice-over audio track
app.post('/api/projects/:projectId/voiceover', (req, res) => {
  const { projectId } = req.params;
  if (!isValidId(projectId)) {
    res.status(400).json({ error: 'Invalid project ID.' });
    return;
  }

  voiceoverUpload.single('voiceover')(req, res, async (err) => {
    if (err) {
      res.status(err.message?.includes('File too large') ? 413 : 400).json({
        error: err.message || 'Voice-over upload failed.',
      });
      return;
    }
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'No audio file received.' });
      return;
    }

    try {
      const dir = resolveSafePath(PROJECTS_DIR, projectId);
      for (const name of fs.readdirSync(dir)) {
        if (name.startsWith('voiceover.') && path.join(dir, name) !== file.path) {
          fs.rmSync(path.join(dir, name), { force: true });
        }
      }

      const probe = await probeMedia(file.path);
      res.json({
        voiceoverUrl: `/api/media/${projectId}/voiceover?t=${Date.now()}`,
        voiceoverFilename: file.originalname,
        voiceoverDurationSec: probe.durationSec,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Could not read voice-over audio.';
      res.status(500).json({ error: msg });
    }
  });
});

// Stream voice-over track
app.get('/api/media/:projectId/voiceover', (req, res) => {
  const { projectId } = req.params;
  if (!isValidId(projectId)) {
    res.status(400).json({ error: 'Invalid project ID.' });
    return;
  }
  const dir = resolveSafePath(PROJECTS_DIR, projectId);
  const voPath = findFileByPrefix(dir, 'voiceover.');
  if (!voPath) {
    res.status(404).json({ error: 'Voice-over audio not found.' });
    return;
  }
  streamMediaWithRange(req, res, voPath);
});

// Remove voice-over track
app.delete('/api/projects/:projectId/voiceover', (req, res) => {
  const { projectId } = req.params;
  if (!isValidId(projectId)) {
    res.status(400).json({ error: 'Invalid project ID.' });
    return;
  }
  const dir = resolveSafePath(PROJECTS_DIR, projectId);
  if (fs.existsSync(dir)) {
    for (const name of fs.readdirSync(dir)) {
      if (name.startsWith('voiceover.')) {
        fs.rmSync(path.join(dir, name), { force: true });
      }
    }
  }
  res.json({ ok: true });
});

// Start real FFmpeg MP4 stitching job
app.post('/api/projects/:projectId/render', async (req, res) => {
  const { projectId } = req.params;
  if (!isValidId(projectId)) {
    res.status(400).json({ error: 'Invalid project ID.' });
    return;
  }

  const projectDir = resolveSafePath(PROJECTS_DIR, projectId);
  const sourcePath = findFileByPrefix(projectDir, 'source.');
  if (!sourcePath) {
    res.status(404).json({ error: 'Source video not found on server. Please re-upload or load the sample film.' });
    return;
  }

  const body = req.body as {
    clips?: SceneClip[];
    settings?: ExportSettings;
    srtContent?: string;
    hasSourceAudio?: boolean;
  };

  const clips = Array.isArray(body.clips) ? body.clips : [];
  const kept = clips.filter((c) => c.keep && c.endSec > c.startSec + 0.1);
  if (kept.length === 0) {
    res.status(400).json({ error: 'Keep at least one clip on the timeline before rendering.' });
    return;
  }

  const jobId = `job_${crypto.randomBytes(6).toString('hex')}`;
  const jobDir = resolveSafePath(RENDERS_DIR, jobId);
  const voiceoverPath = findFileByPrefix(projectDir, 'voiceover.') ?? undefined;

  const settings: ExportSettings = {
    resolution:
      body.settings?.resolution === '1920x1080' || body.settings?.resolution === '720x1280'
        ? body.settings.resolution
        : '1280x720',
    fps: body.settings?.fps === 30 ? 30 : 24,
    transition: body.settings?.transition === 'fade_black' ? 'fade_black' : 'hard_cut',
    originalAudioVolume: Number(body.settings?.originalAudioVolume ?? 0.15),
    voiceoverVolume: Number(body.settings?.voiceoverVolume ?? 1.0),
    subtleZoom: Boolean(body.settings?.subtleZoom),
    mirrorHorizontal: Boolean(body.settings?.mirrorHorizontal),
    cinemaGrade: Boolean(body.settings?.cinemaGrade),
    burnSubtitles: Boolean(body.settings?.burnSubtitles),
    includeVoiceover: Boolean(body.settings?.includeVoiceover && voiceoverPath),
  };

  const initialJob: RenderJobStatus = {
    id: jobId,
    projectId,
    kind: 'render',
    status: 'processing',
    progress: 2,
    stage: 'Preparing FFmpeg pipeline...',
    startedAtMs: Date.now(),
    etaSec: null,
  };
  renderJobs.set(jobId, initialJob);

  res.status(202).json({ jobId });

  (async () => {
    try {
      const probe = await probeMedia(sourcePath);
      const result = await renderStitchedVideo({
        sourcePath,
        hasSourceAudio: probe.hasAudio,
        clips,
        settings,
        voiceoverPath,
        srtContent: String(body.srtContent || ''),
        jobDir,
        onProgress: (progress, stage) => updateJobProgress(jobId, progress, stage),
      });

      const cur = renderJobs.get(jobId);
      if (cur) {
        cur.status = 'done';
        cur.progress = 100;
        cur.etaSec = 0;
        cur.stage = 'Render complete';
        cur.output = {
          jobId,
          outputUrl: `/api/renders/${jobId}/output.mp4`,
          srtUrl: `/api/renders/${jobId}/captions.srt`,
          fileSizeBytes: result.fileSizeBytes,
          durationSec: result.durationSec,
          renderedAt: new Date().toISOString(),
        };
      }
    } catch (error) {
      const cur = renderJobs.get(jobId);
      if (cur) {
        cur.status = 'error';
        cur.stage = 'Render failed';
        cur.error = error instanceof Error ? error.message : 'Unexpected FFmpeg error.';
      }
    }
  })();
});

// Poll async job status (render, scene detection, or autopilot — falls back to persisted snapshot)
app.get('/api/jobs/:jobId', (req, res) => {
  const { jobId } = req.params;
  if (!isValidId(jobId)) {
    res.status(400).json({ error: 'Invalid job ID.' });
    return;
  }
  const job = renderJobs.get(jobId) ?? loadPersistedJobSnapshot(jobId);
  if (!job) {
    res.status(404).json({ error: 'Job not found.' });
    return;
  }
  res.json(job);
});

// Stream or download final stitched MP4
app.get('/api/renders/:jobId/output.mp4', (req, res) => {
  const { jobId } = req.params;
  if (!isValidId(jobId)) {
    res.status(400).json({ error: 'Invalid job ID.' });
    return;
  }
  const mp4Path = resolveSafePath(RENDERS_DIR, jobId, 'output.mp4');
  const shouldDownload = req.query.download === '1';
  const rawName = typeof req.query.name === 'string' ? req.query.name : 'cutline-recap.mp4';
  const safeName = rawName.endsWith('.mp4') ? rawName : `${rawName}.mp4`;
  streamMediaWithRange(req, res, mp4Path, shouldDownload ? safeName : undefined);
});

// Download SRT captions
app.get('/api/renders/:jobId/captions.srt', (req, res) => {
  const { jobId } = req.params;
  if (!isValidId(jobId)) {
    res.status(400).json({ error: 'Invalid job ID.' });
    return;
  }
  const srtPath = resolveSafePath(RENDERS_DIR, jobId, 'captions.srt');
  if (!fs.existsSync(srtPath)) {
    res.status(404).json({ error: 'Subtitles file not found.' });
    return;
  }
  res.setHeader('Content-Type', 'application/x-subrip; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="cutline-captions.srt"');
  res.sendFile(srtPath);
});

// Ensure Express body-parser / payload errors return clear JSON instead of HTML 413 pages
app.use(
  (
    err: Error & { status?: number; type?: string },
    _req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    if (err && (err.type === 'entity.too.large' || err.status === 413)) {
      res.status(413).json({
        error: 'Upload payload was too large for a single request. Refresh the page so chunked upload can handle large videos.',
      });
      return;
    }
    if (err) {
      res.status(err.status || 400).json({ error: err.message || 'Invalid request.' });
      return;
    }
    next();
  }
);

// Mount Vite in dev, static dist in production
async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Cutline studio server listening on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Cutline server:', err);
  process.exit(1);
});
