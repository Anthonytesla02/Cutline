import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { ExportSettings, SceneClip } from '../src/types.ts';

export const DATA_ROOT = path.resolve(process.cwd(), '.cutline-data');
export const PROJECTS_DIR = path.join(DATA_ROOT, 'projects');
export const RENDERS_DIR = path.join(DATA_ROOT, 'renders');
export const DEMO_DIR = path.join(DATA_ROOT, 'demo');

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{3,80}$/;
const SAFE_FILE_REGEX = /^[a-zA-Z0-9_.-]{1,120}$/;

const FONT_BOLD = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';
const FONT_REG = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';

export function ensureDataDirs(): void {
  fs.mkdirSync(PROJECTS_DIR, { recursive: true });
  fs.mkdirSync(RENDERS_DIR, { recursive: true });
  fs.mkdirSync(DEMO_DIR, { recursive: true });
}

export function isValidId(id: string): boolean {
  return SAFE_ID_REGEX.test(id);
}

export function isValidFilename(name: string): boolean {
  return SAFE_FILE_REGEX.test(name) && !name.includes('..');
}

export function resolveSafePath(baseDir: string, ...segments: string[]): string {
  const resolvedBase = path.resolve(baseDir);
  const resolved = path.resolve(resolvedBase, ...segments);
  if (resolved !== resolvedBase && !resolved.startsWith(resolvedBase + path.sep)) {
    throw new Error('Invalid file path outside storage boundary.');
  }
  return resolved;
}

export interface ProcessResult {
  code: number;
  stdout: string;
  stderr: string;
}

export function runProcess(
  bin: string,
  args: string[],
  options?: { cwd?: string; onStderrLine?: (line: string) => void }
): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      cwd: options?.cwd,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let stderrBuf = '';

    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });

    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stderr += text;
      if (options?.onStderrLine) {
        stderrBuf += text;
        const lines = stderrBuf.split(/[\r\n]+/);
        stderrBuf = lines.pop() ?? '';
        for (const line of lines) {
          if (line.trim()) options.onStderrLine(line.trim());
        }
      }
    });

    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      if (options?.onStderrLine && stderrBuf.trim()) {
        options.onStderrLine(stderrBuf.trim());
      }
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

export interface MediaProbe {
  durationSec: number;
  width: number;
  height: number;
  hasAudio: boolean;
}

export async function probeMedia(filePath: string): Promise<MediaProbe> {
  const result = await runProcess('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration:stream=codec_type,width,height',
    '-of',
    'json',
    filePath,
  ]);

  if (result.code !== 0) {
    throw new Error(`Could not inspect media file: ${result.stderr.slice(0, 240)}`);
  }

  const parsed = JSON.parse(result.stdout) as {
    format?: { duration?: string };
    streams?: Array<{ codec_type?: string; width?: number; height?: number }>;
  };

  const durationSec = Number(Number.parseFloat(parsed.format?.duration ?? '0').toFixed(2));
  const videoStream = parsed.streams?.find((s) => s.codec_type === 'video');
  const hasAudio = Boolean(parsed.streams?.some((s) => s.codec_type === 'audio'));

  return {
    durationSec: Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0,
    width: videoStream?.width ?? 1280,
    height: videoStream?.height ?? 720,
    hasAudio,
  };
}

export async function extractThumbnail(
  sourcePath: string,
  timeSec: number,
  outputPath: string
): Promise<boolean> {
  const safeTime = Math.max(0, timeSec).toFixed(2);
  const res = await runProcess('ffmpeg', [
    '-y',
    '-ss',
    safeTime,
    '-i',
    sourcePath,
    '-frames:v',
    '1',
    '-vf',
    'scale=480:-2',
    '-q:v',
    '5',
    outputPath,
  ]);
  return res.code === 0 && fs.existsSync(outputPath);
}

export interface DetectedScene {
  index: number;
  startSec: number;
  endSec: number;
  thumbnailFile: string;
}

export async function detectScenesAndThumbnails(
  sourcePath: string,
  thumbsDir: string,
  durationSec: number,
  threshold = 0.28,
  maxScenes = 24,
  onProgress?: (progress: number, stage: string) => void
): Promise<DetectedScene[]> {
  fs.mkdirSync(thumbsDir, { recursive: true });
  for (const existing of fs.readdirSync(thumbsDir)) {
    if (existing.endsWith('.jpg')) {
      fs.rmSync(path.join(thumbsDir, existing), { force: true });
    }
  }

  const clampedThreshold = Math.min(0.85, Math.max(0.08, threshold));
  const cutTimes: number[] = [0];
  const isLongVideo = durationSec >= 420; // > 7 minutes: fast keyframe scan (~15x faster on CPU)

  onProgress?.(
    5,
    isLongVideo
      ? 'Scanning keyframes for scene changes (fast mode)...'
      : 'Scanning video for scene changes...'
  );

  let lastReportedPct = 5;
  const ptsRegex = /pts_time:([0-9]+(?:\.[0-9]+)?)/g;
  const timeRegex = /time=(\d{1,3}):(\d{2}):(\d{2}(?:\.\d+)?)/;

  const ffmpegArgs: string[] = ['-hide_banner', '-stats'];
  if (isLongVideo) {
    ffmpegArgs.push('-skip_frame', 'nokey');
  }
  ffmpegArgs.push(
    '-i',
    sourcePath,
    '-an',
    '-vf',
    `scale=320:-2,format=gray,select='gt(scene,${clampedThreshold.toFixed(2)})',showinfo`,
    '-vsync',
    'vfr',
    '-f',
    'null',
    '-'
  );

  const detect = await runProcess('ffmpeg', ffmpegArgs, {
    onStderrLine: (line) => {
      // Collect cut timestamps live
      ptsRegex.lastIndex = 0;
      let match: RegExpExecArray | null = null;
      while ((match = ptsRegex.exec(line)) !== null) {
        const t = Number.parseFloat(match[1]);
        if (Number.isFinite(t) && t > 1.2 && t < durationSec - 1.0) {
          if (t - cutTimes[cutTimes.length - 1] >= (isLongVideo ? 4.0 : 1.8)) {
            cutTimes.push(Number(t.toFixed(2)));
          }
        }
      }

      // Report live scan progress using FFmpeg's time= readout
      const timeMatch = line.match(timeRegex);
      if (timeMatch && durationSec > 0) {
        const currentSec =
          Number.parseInt(timeMatch[1], 10) * 3600 +
          Number.parseInt(timeMatch[2], 10) * 60 +
          Number.parseFloat(timeMatch[3]);
        const scanPct = Math.min(72, Math.max(6, Math.round(5 + (currentSec / durationSec) * 67)));
        if (scanPct >= lastReportedPct + 2) {
          lastReportedPct = scanPct;
          const minsCur = `${Math.floor(currentSec / 60)}:${String(Math.floor(currentSec % 60)).padStart(2, '0')}`;
          const minsTot = `${Math.floor(durationSec / 60)}:${String(Math.floor(durationSec % 60)).padStart(2, '0')}`;
          onProgress?.(scanPct, `Scanning scenes (${minsCur} / ${minsTot}) · ${cutTimes.length} cuts found`);
        }
      }
    },
  });

  // Fallback parsing in case stderr chunks weren't split cleanly
  if (cutTimes.length === 1 && detect.stderr) {
    ptsRegex.lastIndex = 0;
    let match: RegExpExecArray | null = null;
    while ((match = ptsRegex.exec(detect.stderr)) !== null) {
      const t = Number.parseFloat(match[1]);
      if (Number.isFinite(t) && t > 1.2 && t < durationSec - 1.0) {
        if (t - cutTimes[cutTimes.length - 1] >= (isLongVideo ? 4.0 : 1.8)) {
          cutTimes.push(Number(t.toFixed(2)));
        }
      }
    }
  }

  // If fewer than 3 scene cuts detected (e.g., slow single-take or steady footage),
  // divide into evenly paced editorial segments so user still gets a full storyboard.
  if (cutTimes.length < 3 && durationSec >= 6) {
    cutTimes.length = 0;
    const count = Math.min(maxScenes, Math.max(4, Math.min(18, Math.round(durationSec / (isLongVideo ? 90 : 9)))));
    const step = durationSec / count;
    for (let i = 0; i < count; i += 1) {
      cutTimes.push(Number((i * step).toFixed(2)));
    }
  }

  // Cap number of segments by keeping evenly spaced cuts
  let finalCuts = cutTimes;
  if (finalCuts.length > maxScenes) {
    const sampled: number[] = [0];
    for (let i = 1; i < maxScenes; i += 1) {
      const idx = Math.round((i / maxScenes) * finalCuts.length);
      sampled.push(finalCuts[Math.min(finalCuts.length - 1, idx)]);
    }
    finalCuts = sampled;
  }

  const scenes: DetectedScene[] = [];
  for (let i = 0; i < finalCuts.length; i += 1) {
    const startSec = finalCuts[i];
    const endSec = i + 1 < finalCuts.length ? finalCuts[i + 1] : Number(durationSec.toFixed(2));
    if (endSec - startSec < 0.6) continue;

    const thumbPct = Math.round(74 + ((i + 1) / finalCuts.length) * 25);
    onProgress?.(thumbPct, `Extracting thumbnail ${i + 1} of ${finalCuts.length}...`);

    const thumbName = `scene_${String(i + 1).padStart(3, '0')}.jpg`;
    const thumbPath = path.join(thumbsDir, thumbName);
    const sampleTime = Math.min(endSec - 0.15, startSec + Math.min(1.5, (endSec - startSec) * 0.3));
    await extractThumbnail(sourcePath, sampleTime, thumbPath);

    scenes.push({
      index: scenes.length,
      startSec,
      endSec,
      thumbnailFile: thumbName,
    });
  }

  onProgress?.(100, `Detected ${scenes.length} scenes`);
  return scenes;
}

export const DEMO_MOVIE_TITLE = 'The Last Signal';

export const DEMO_TRANSCRIPT_SRT = `1
00:00:00,000 --> 00:00:08,500
At 2:14 AM, radio station K-9 goes dead across the northern ridge.

2
00:00:09,000 --> 00:00:17,500
Engineer Maya Brooks climbs the tower and discovers an unlogged cassette taped inside the relay box.

3
00:00:18,000 --> 00:00:26,500
The recording matches her own voice warning everyone not to answer the second broadcast.

4
00:00:27,000 --> 00:00:35,500
Down in the bunker, Director Cole locks the heavy steel doors and demands the tape.

5
00:00:36,000 --> 00:00:44,500
With sixty seconds before dawn, Maya reroutes the emergency antenna through the city grid.

6
00:00:45,000 --> 00:00:53,500
Sunrise breaks over silent streets as a single reply flickers back onto her screen.`;

export const DEMO_DEFAULT_CLIPS: Omit<SceneClip, 'thumbnailUrl'>[] = [
  {
    id: 'demo-1',
    title: 'Dead Air at 2:14 AM',
    category: 'Hook',
    startSec: 0,
    endSec: 9,
    summary: 'Station K-9 loses power unexpectedly across the northern ridge.',
    voiceoverLine:
      'At exactly 2:14 in the morning, every radio tower on the northern ridge goes completely silent.',
    keep: true,
  },
  {
    id: 'demo-2',
    title: 'The Hidden Cassette',
    category: 'Setup',
    startSec: 9,
    endSec: 18,
    summary: 'Maya climbs the tower and finds a sealed tape inside the relay box.',
    voiceoverLine:
      'Night-shift engineer Maya climbs the storm tower and finds a sealed tape hidden inside the breaker box.',
    keep: true,
  },
  {
    id: 'demo-3',
    title: 'Her Own Voice',
    category: 'Inciting Incident',
    startSec: 18,
    endSec: 27,
    summary: 'Playing the tape reveals Maya warning her past self about a second signal.',
    voiceoverLine:
      'When she hits play, she freezes — it is her own voice warning her never to answer the second broadcast.',
    keep: true,
  },
  {
    id: 'demo-4',
    title: 'Lockdown in the Bunker',
    category: 'Turning Point',
    startSec: 27,
    endSec: 36,
    summary: 'Director Cole seals the steel blast doors and confronts Maya.',
    voiceoverLine:
      'Before she can run, the station director seals the steel doors and admits the tower was never built for weather.',
    keep: true,
  },
  {
    id: 'demo-5',
    title: 'Sixty Seconds to Broadcast',
    category: 'Climax',
    startSec: 36,
    endSec: 45,
    summary: 'Maya reroutes the emergency antenna right before the countdown hits zero.',
    voiceoverLine:
      'With less than a minute left before dawn, Maya hijacks the emergency grid and fires the warning across the city.',
    keep: true,
  },
  {
    id: 'demo-6',
    title: 'The Reply at Dawn',
    category: 'Resolution',
    startSec: 45,
    endSec: 54,
    summary: 'As sunrise breaks, one faint response appears on the monitor.',
    voiceoverLine:
      'Silence settles over the ridge at sunrise — until a single blinking reply proves someone out there heard her.',
    keep: true,
  },
];

function escapeDrawtext(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/%/g, '\\%');
}

export async function ensureDemoMovie(): Promise<string> {
  ensureDataDirs();
  const demoVideoPath = path.join(DEMO_DIR, 'the_last_signal_sample.mp4');
  if (fs.existsSync(demoVideoPath) && fs.statSync(demoVideoPath).size > 50_000) {
    return demoVideoPath;
  }

  const scenes = [
    {
      label: 'SCENE 01',
      title: 'DEAD AIR AT 2\\:14 AM',
      subtitle: 'Station K-9 loses all power across the northern ridge',
      bg: '#101824',
      accent: '#E8922D',
      freq: 110,
    },
    {
      label: 'SCENE 02',
      title: 'THE HIDDEN CASSETTE',
      subtitle: 'Maya discovers an unlogged tape inside the relay box',
      bg: '#1E1612',
      accent: '#F0A84B',
      freq: 138,
    },
    {
      label: 'SCENE 03',
      title: 'HER OWN VOICE',
      subtitle: 'A warning recorded before the second broadcast arrives',
      bg: '#14201E',
      accent: '#49B69A',
      freq: 165,
    },
    {
      label: 'SCENE 04',
      title: 'BUNKER LOCKDOWN',
      subtitle: 'Director Cole seals the heavy doors and demands the tape',
      bg: '#261417',
      accent: '#DF5D5D',
      freq: 123,
    },
    {
      label: 'SCENE 05',
      title: 'SIXTY SECONDS LEFT',
      subtitle: 'Rerouting the emergency antenna through the city grid',
      bg: '#241B10',
      accent: '#F2A129',
      freq: 196,
    },
    {
      label: 'SCENE 06',
      title: 'THE REPLY AT DAWN',
      subtitle: 'Sunrise breaks as one faint signal flickers back online',
      bg: '#171C28',
      accent: '#8AB0E6',
      freq: 220,
    },
  ];

  const hasFont = fs.existsSync(FONT_BOLD) && fs.existsSync(FONT_REG);
  const segPaths: string[] = [];

  for (let i = 0; i < scenes.length; i += 1) {
    const s = scenes[i];
    const segPath = path.join(DEMO_DIR, `demo_seg_${i + 1}.mp4`);
    segPaths.push(segPath);

    const drawFilters = hasFont
      ? [
          `drawbox=x=0:y=0:w=iw:h=86:color=black@0.5:t=fill`,
          `drawbox=x=0:y=ih-86:w=iw:h=86:color=black@0.5:t=fill`,
          `drawbox=x=72:y=286:w=96:h=4:color=${s.accent}:t=fill`,
          `drawbox=x=72:y=560:w=1136:h=6:color=white@0.15:t=fill`,
          `drawbox=x=72:y=560:w=${Math.round((1136 * (i + 1)) / scenes.length)}:h=6:color=${s.accent}:t=fill`,
          `drawtext=fontfile=${FONT_BOLD}:text='${escapeDrawtext(s.label)}':x=72:y=242:fontsize=22:fontcolor=${s.accent}`,
          `drawtext=fontfile=${FONT_BOLD}:text='${s.title}':x=72:y=316:fontsize=54:fontcolor=white`,
          `drawtext=fontfile=${FONT_REG}:text='${escapeDrawtext(s.subtitle)}':x=72:y=394:fontsize=26:fontcolor=white@0.85`,
          `drawtext=fontfile=${FONT_REG}:text='THE LAST SIGNAL  |  SAMPLE FILM':x=72:y=34:fontsize=18:fontcolor=white@0.65`,
          `drawtext=fontfile=${FONT_REG}:text='%{pts\\:hms}':x=w-190:y=34:fontsize=18:fontcolor=${s.accent}`,
        ].join(',')
      : `drawbox=x=72:y=560:w=${Math.round((1136 * (i + 1)) / scenes.length)}:h=6:color=${s.accent}:t=fill`;

    const res = await runProcess('ffmpeg', [
      '-y',
      '-f',
      'lavfi',
      '-i',
      `color=c=${s.bg}:s=1280x720:r=24:d=9`,
      '-f',
      'lavfi',
      '-i',
      `sine=frequency=${s.freq}:sample_rate=48000:duration=9`,
      '-vf',
      `${drawFilters},format=yuv420p`,
      '-af',
      'volume=0.06,afade=t=in:st=0:d=0.6,afade=t=out:st=8.4:d=0.6',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '26',
      '-c:a',
      'aac',
      '-b:a',
      '96k',
      '-ac',
      '2',
      '-ar',
      '48000',
      '-shortest',
      segPath,
    ]);

    if (res.code !== 0) {
      throw new Error(`Failed to generate sample clip ${i + 1}: ${res.stderr.slice(-240)}`);
    }
  }

  const listPath = path.join(DEMO_DIR, 'demo_concat.txt');
  fs.writeFileSync(listPath, segPaths.map((p) => `file '${path.basename(p)}'`).join('\n'), 'utf8');

  const concatRes = await runProcess(
    'ffmpeg',
    ['-y', '-f', 'concat', '-safe', '0', '-i', 'demo_concat.txt', '-c', 'copy', '-movflags', '+faststart', demoVideoPath],
    { cwd: DEMO_DIR }
  );

  for (const p of segPaths) fs.rmSync(p, { force: true });
  fs.rmSync(listPath, { force: true });

  if (concatRes.code !== 0) {
    throw new Error(`Failed to assemble sample movie: ${concatRes.stderr.slice(-240)}`);
  }

  return demoVideoPath;
}

export interface RenderOptions {
  sourcePath: string;
  hasSourceAudio: boolean;
  clips: SceneClip[];
  settings: ExportSettings;
  voiceoverPath?: string;
  srtContent: string;
  jobDir: string;
  onProgress: (progress: number, stage: string) => void;
}

export async function renderStitchedVideo(
  opts: RenderOptions
): Promise<{ outputPath: string; srtPath: string; durationSec: number; fileSizeBytes: number }> {
  fs.mkdirSync(opts.jobDir, { recursive: true });
  const keptClips = opts.clips.filter((c) => c.keep && c.endSec > c.startSec + 0.1);
  if (keptClips.length === 0) {
    throw new Error('Select at least one kept scene clip before rendering.');
  }

  const [targetWStr, targetHStr] = opts.settings.resolution.split('x');
  const targetW = Number.parseInt(targetWStr, 10) || 1280;
  const targetH = Number.parseInt(targetHStr, 10) || 720;
  const fps = opts.settings.fps === 30 ? 30 : 24;

  const srtPath = path.join(opts.jobDir, 'captions.srt');
  fs.writeFileSync(srtPath, opts.srtContent || '', 'utf8');

  const segmentFiles: string[] = [];

  for (let i = 0; i < keptClips.length; i += 1) {
    const clip = keptClips[i];
    const dur = Math.max(0.2, Number((clip.endSec - clip.startSec).toFixed(2)));
    const segName = `seg_${String(i).padStart(3, '0')}.mp4`;
    const segPath = path.join(opts.jobDir, segName);

    const pct = Math.round(5 + (i / keptClips.length) * 62);
    opts.onProgress(pct, `Cutting clip ${i + 1} of ${keptClips.length}: ${clip.title}`);

    const vfParts: string[] = [];
    if (opts.settings.subtleZoom) {
      // Subtle 6% center zoom crop before fit
      vfParts.push('scale=iw*1.06:ih*1.06', `crop=iw/1.06:ih/1.06`);
    }
    if (opts.settings.mirrorHorizontal) {
      vfParts.push('hflip');
    }
    // Normalize frame to target aspect ratio without distortion
    vfParts.push(
      `scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease`,
      `pad=${targetW}:${targetH}:(ow-iw)/2:(oh-ih)/2:color=#0D0E11`,
      `fps=${fps}`
    );
    if (opts.settings.cinemaGrade) {
      vfParts.push('eq=contrast=1.06:saturation=1.08:brightness=-0.01');
    }
    if (opts.settings.transition === 'fade_black' && dur >= 0.8) {
      const fadeDur = Math.min(0.25, dur * 0.2).toFixed(2);
      const fadeOutStart = Math.max(0.1, dur - Number(fadeDur)).toFixed(2);
      vfParts.push(`fade=t=in:st=0:d=${fadeDur}`, `fade=t=out:st=${fadeOutStart}:d=${fadeDur}`);
    }
    vfParts.push('format=yuv420p', 'setsar=1');

    const ffmpegArgs: string[] = [
      '-y',
      '-ss',
      Math.max(0, clip.startSec).toFixed(2),
      '-t',
      dur.toFixed(2),
      '-i',
      opts.sourcePath,
    ];

    if (!opts.hasSourceAudio) {
      ffmpegArgs.push('-f', 'lavfi', '-t', dur.toFixed(2), '-i', 'anullsrc=r=48000:cl=stereo');
    }

    ffmpegArgs.push('-vf', vfParts.join(','));

    if (opts.hasSourceAudio) {
      const afParts = ['aformat=sample_rates=48000:channel_layouts=stereo'];
      if (opts.settings.transition === 'fade_black' && dur >= 0.8) {
        const fadeDur = Math.min(0.25, dur * 0.2).toFixed(2);
        const fadeOutStart = Math.max(0.1, dur - Number(fadeDur)).toFixed(2);
        afParts.push(`afade=t=in:st=0:d=${fadeDur}`, `afade=t=out:st=${fadeOutStart}:d=${fadeDur}`);
      }
      ffmpegArgs.push('-map', '0:v:0', '-map', '0:a:0', '-af', afParts.join(','));
    } else {
      ffmpegArgs.push('-map', '0:v:0', '-map', '1:a:0');
    }

    ffmpegArgs.push(
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '23',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-ar',
      '48000',
      '-ac',
      '2',
      '-shortest',
      segPath
    );

    const res = await runProcess('ffmpeg', ffmpegArgs);
    if (res.code !== 0) {
      throw new Error(`Failed cutting clip "${clip.title}": ${res.stderr.slice(-260)}`);
    }
    segmentFiles.push(segName);
  }

  // Concatenate trimmed segments
  opts.onProgress(72, 'Stitching clips in story order...');
  const concatListPath = path.join(opts.jobDir, 'concat.txt');
  fs.writeFileSync(concatListPath, segmentFiles.map((f) => `file '${f}'`).join('\n'), 'utf8');

  const stitchedPath = path.join(opts.jobDir, 'stitched_raw.mp4');
  const concatRes = await runProcess(
    'ffmpeg',
    ['-y', '-f', 'concat', '-safe', '0', '-i', 'concat.txt', '-c', 'copy', stitchedPath],
    { cwd: opts.jobDir }
  );

  if (concatRes.code !== 0) {
    throw new Error(`Failed concatenating clips: ${concatRes.stderr.slice(-260)}`);
  }

  // Clean up individual segment files promptly
  for (const name of segmentFiles) {
    fs.rmSync(path.join(opts.jobDir, name), { force: true });
  }
  fs.rmSync(concatListPath, { force: true });

  // Final pass: audio mix (voice-over + original ducking) and optional burned-in subtitles
  const outputPath = path.join(opts.jobDir, 'output.mp4');
  const hasVoiceover =
    opts.settings.includeVoiceover &&
    Boolean(opts.voiceoverPath && fs.existsSync(opts.voiceoverPath));
  const shouldBurnSubs = opts.settings.burnSubtitles && opts.srtContent.trim().length > 0;
  const origVol = Math.min(1, Math.max(0, opts.settings.originalAudioVolume));
  const voVol = Math.min(1.5, Math.max(0, opts.settings.voiceoverVolume));

  opts.onProgress(84, hasVoiceover ? 'Mixing voice-over and encoding MP4...' : 'Encoding final MP4...');

  const finalArgs: string[] = ['-y', '-i', stitchedPath];
  if (hasVoiceover && opts.voiceoverPath) {
    finalArgs.push('-i', opts.voiceoverPath);
  }

  const filterComplexParts: string[] = [];
  if (shouldBurnSubs) {
    const fontSize = targetH > targetW ? 14 : 13;
    filterComplexParts.push(
      `[0:v]subtitles=captions.srt:force_style='FontName=DejaVu Sans,FontSize=${fontSize},Bold=1,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BackColour=&H66000000,BorderStyle=1,Outline=1.6,Shadow=0.8,MarginV=22,MarginL=28,MarginR=28'[vout]`
    );
  }

  if (hasVoiceover) {
    if (origVol <= 0.01) {
      filterComplexParts.push(
        `[1:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=${voVol.toFixed(2)},apad[aout]`
      );
    } else {
      filterComplexParts.push(
        `[0:a]volume=${origVol.toFixed(2)}[bg]`,
        `[1:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=${voVol.toFixed(2)}[vo]`,
        `[bg][vo]amix=inputs=2:duration=first:dropout_transition=2:normalize=0[aout]`
      );
    }
  } else {
    filterComplexParts.push(`[0:a]volume=${origVol.toFixed(2)}[aout]`);
  }

  if (filterComplexParts.length > 0) {
    finalArgs.push('-filter_complex', filterComplexParts.join(';'));
  }

  finalArgs.push('-map', shouldBurnSubs ? '[vout]' : '0:v:0');
  finalArgs.push('-map', '[aout]');

  if (shouldBurnSubs) {
    finalArgs.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22');
  } else {
    finalArgs.push('-c:v', 'copy');
  }

  finalArgs.push(
    '-c:a',
    'aac',
    '-b:a',
    '160k',
    '-ar',
    '48000',
    '-ac',
    '2',
    '-shortest',
    '-movflags',
    '+faststart',
    outputPath
  );

  const finalRes = await runProcess('ffmpeg', finalArgs, { cwd: opts.jobDir });
  fs.rmSync(stitchedPath, { force: true });

  if (finalRes.code !== 0) {
    throw new Error(`Final MP4 encoding failed: ${finalRes.stderr.slice(-280)}`);
  }

  const probe = await probeMedia(outputPath);
  const stat = fs.statSync(outputPath);

  opts.onProgress(100, 'Complete');
  return {
    outputPath,
    srtPath,
    durationSec: probe.durationSec,
    fileSizeBytes: stat.size,
  };
}
