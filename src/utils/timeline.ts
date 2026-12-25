import type { SceneClip, TimelineItem, TimelineSummary, TranscriptCue } from '../types.ts';

export const WORDS_PER_SECOND = 2.5; // ~150 words per minute natural recap narration pace

export function formatTimecode(totalSeconds: number, showTenths = true): string {
  const safe = Number.isFinite(totalSeconds) ? Math.max(0, totalSeconds) : 0;
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);

  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  const base = hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
  return showTenths ? `${base}.${tenths}` : base;
}

export function formatChapterTime(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0;
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatSrtTime(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) ? Math.max(0, totalSeconds) : 0;
  const totalMs = Math.round(safe * 1000);
  const hrs = Math.floor(totalMs / 3600000);
  const mins = Math.floor((totalMs % 3600000) / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function parseTimecode(input: string): number | null {
  const cleaned = input.trim().replace(',', '.');
  if (!cleaned) return null;

  if (/^\d+(\.\d+)?$/.test(cleaned)) {
    const val = Number.parseFloat(cleaned);
    return Number.isFinite(val) && val >= 0 ? val : null;
  }

  const parts = cleaned.split(':').map((p) => p.trim());
  if (parts.length < 2 || parts.length > 3) return null;

  const nums = parts.map((p) => Number.parseFloat(p));
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null;

  if (nums.length === 2) {
    const [m, s] = nums;
    if (s >= 60) return null;
    return m * 60 + s;
  }
  const [h, m, s] = nums;
  if (m >= 60 || s >= 60) return null;
  return h * 3600 + m * 60 + s;
}

export function parseTranscript(raw: string): TranscriptCue[] {
  if (!raw || !raw.trim()) return [];
  const normalized = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  const blocks = normalized.split(/\n{2,}/);
  const cues: TranscriptCue[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;
    if (lines[0].toUpperCase() === 'WEBVTT') continue;

    // Locate timestamp range line (SRT / VTT)
    const timeLineIndex = lines.findIndex((line) => line.includes('-->'));
    if (timeLineIndex !== -1) {
      const [startRaw, endRawWithMeta] = lines[timeLineIndex].split('-->');
      const endRaw = endRawWithMeta?.trim().split(/\s+/)[0] ?? '';
      const startSec = parseTimecode(startRaw);
      const endSec = parseTimecode(endRaw);
      const text = lines
        .slice(timeLineIndex + 1)
        .join(' ')
        .replace(/<[^>]+>/g, '')
        .trim();
      if (startSec !== null && endSec !== null && endSec > startSec && text) {
        cues.push({ startSec, endSec, text });
      }
      continue;
    }

    // Fallback: lines starting with [00:12] or 00:12 text
    for (const line of lines) {
      const match = line.match(/^\[?(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)\]?\s+(.+)$/);
      if (match) {
        const startSec = parseTimecode(match[1]);
        if (startSec !== null) {
          cues.push({
            startSec,
            endSec: startSec + 5,
            text: match[2].trim(),
          });
        }
      }
    }
  }

  return cues.sort((a, b) => a.startSec - b.startSec);
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

export function estimateReadSeconds(text: string): number {
  const words = countWords(text);
  if (words === 0) return 0;
  return Number((words / WORDS_PER_SECOND).toFixed(1));
}

export function clampClipBounds(
  startSec: number,
  endSec: number,
  sourceDurationSec: number,
  minDurationSec = 0.5
): { startSec: number; endSec: number } {
  const maxDur = Math.max(minDurationSec, sourceDurationSec || minDurationSec);
  const s = Math.max(0, Math.min(startSec, maxDur - minDurationSec));
  const e = Math.max(s + minDurationSec, Math.min(endSec, maxDur));
  return {
    startSec: Number(s.toFixed(2)),
    endSec: Number(e.toFixed(2)),
  };
}

export function calculateTimelineLayout(
  clips: SceneClip[],
  sourceDurationSec: number
): TimelineSummary {
  let cursor = 0;
  let keptCounter = 0;
  let totalWords = 0;
  let estVoiceoverSec = 0;

  const items: TimelineItem[] = clips.map((clip, index) => {
    const durationSec = Number(Math.max(0.1, clip.endSec - clip.startSec).toFixed(2));
    const wordCount = countWords(clip.voiceoverLine);
    const estReadSec = estimateReadSeconds(clip.voiceoverLine);

    if (clip.keep) {
      const outStartSec = Number(cursor.toFixed(2));
      const outEndSec = Number((cursor + durationSec).toFixed(2));
      cursor = outEndSec;
      totalWords += wordCount;
      estVoiceoverSec += estReadSec;
      const item: TimelineItem = {
        clip,
        index,
        keptIndex: keptCounter,
        durationSec,
        outStartSec,
        outEndSec,
        wordCount,
        estReadSec,
      };
      keptCounter += 1;
      return item;
    }

    return {
      clip,
      index,
      keptIndex: -1,
      durationSec,
      outStartSec: -1,
      outEndSec: -1,
      wordCount,
      estReadSec,
    };
  });

  const keptItems = items.filter((i) => i.clip.keep);
  const stitchedDurationSec = Number(cursor.toFixed(2));
  const safeSource = Math.max(0, sourceDurationSec);
  const compressionRatio =
    safeSource > 0 ? Number(Math.min(1, stitchedDurationSec / safeSource).toFixed(3)) : 0;

  return {
    items,
    keptItems,
    sourceDurationSec: safeSource,
    stitchedDurationSec,
    compressionRatio,
    totalWords,
    estVoiceoverSec: Number(estVoiceoverSec.toFixed(1)),
  };
}

export function moveClip(clips: SceneClip[], fromIndex: number, toIndex: number): SceneClip[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= clips.length ||
    toIndex >= clips.length ||
    fromIndex === toIndex
  ) {
    return clips;
  }
  const next = [...clips];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export function splitClipAt(clips: SceneClip[], clipId: string, splitAtSec: number): SceneClip[] {
  const index = clips.findIndex((c) => c.id === clipId);
  if (index === -1) return clips;
  const clip = clips[index];
  if (splitAtSec <= clip.startSec + 0.6 || splitAtSec >= clip.endSec - 0.6) {
    return clips;
  }
  const cut = Number(splitAtSec.toFixed(2));
  const first: SceneClip = {
    ...clip,
    endSec: cut,
    title: `${clip.title} (A)`,
  };
  const second: SceneClip = {
    ...clip,
    id: `${clip.id}-b-${Date.now().toString(36)}`,
    startSec: cut,
    title: `${clip.title} (B)`,
    voiceoverLine: '',
  };
  const next = [...clips];
  next.splice(index, 1, first, second);
  return next;
}

export function findActiveStitchedClip(
  keptItems: TimelineItem[],
  stitchedTimeSec: number
): TimelineItem | null {
  if (keptItems.length === 0) return null;
  const t = Math.max(0, stitchedTimeSec);
  for (const item of keptItems) {
    if (t >= item.outStartSec && t < item.outEndSec) {
      return item;
    }
  }
  return keptItems[keptItems.length - 1];
}

function wrapSubtitleLine(text: string, maxChars = 44): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '';
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.join('\n');
}

export function generateSrtFromClips(clips: SceneClip[], sourceDurationSec: number): string {
  const layout = calculateTimelineLayout(clips, sourceDurationSec);
  const blocks: string[] = [];
  let seq = 1;

  for (const item of layout.keptItems) {
    const text = (item.clip.voiceoverLine || item.clip.summary || '').trim();
    if (!text) continue;

    // Split longer voice-over lines into ~2-line readable subtitle chunks proportional to length
    const sentences = text.match(/[^.!?]+[.!?]*/g)?.map((s) => s.trim()).filter(Boolean) ?? [text];
    const chunks: string[] = [];
    for (const s of sentences) {
      if (s.length <= 90) {
        chunks.push(s);
      } else {
        const words = s.split(/\s+/);
        let buf = '';
        for (const w of words) {
          if (buf && buf.length + 1 + w.length > 82) {
            chunks.push(buf);
            buf = w;
          } else {
            buf = buf ? `${buf} ${w}` : w;
          }
        }
        if (buf) chunks.push(buf);
      }
    }

    const totalChars = Math.max(1, chunks.reduce((sum, c) => sum + c.length, 0));
    let subCursor = item.outStartSec;
    for (let i = 0; i < chunks.length; i += 1) {
      const share = (chunks[i].length / totalChars) * item.durationSec;
      const start = subCursor;
      const end = i === chunks.length - 1 ? item.outEndSec : Math.min(item.outEndSec, subCursor + share);
      if (end - start >= 0.25) {
        blocks.push(
          `${seq}\n${formatSrtTime(start)} --> ${formatSrtTime(end)}\n${wrapSubtitleLine(chunks[i])}`
        );
        seq += 1;
      }
      subCursor = end;
    }
  }

  return blocks.join('\n\n') + (blocks.length > 0 ? '\n' : '');
}

export function generateYoutubeChapters(clips: SceneClip[], sourceDurationSec: number): string {
  const layout = calculateTimelineLayout(clips, sourceDurationSec);
  if (layout.keptItems.length === 0) return '';
  return layout.keptItems
    .map((item) => `${formatChapterTime(item.outStartSec)} ${item.clip.title}`)
    .join('\n');
}

export function generateScriptText(
  movieTitle: string,
  clips: SceneClip[],
  sourceDurationSec: number
): string {
  const layout = calculateTimelineLayout(clips, sourceDurationSec);
  const header = `${movieTitle || 'Movie Summary'} — Voice-Over Script\nTotal Stitched Runtime: ${formatTimecode(layout.stitchedDurationSec, false)} · Words: ${layout.totalWords} · Est. Read Time: ${formatTimecode(layout.estVoiceoverSec, false)}\n`;
  const body = layout.keptItems
    .map(
      (item, i) =>
        `\n[${String(i + 1).padStart(2, '0')} · ${formatTimecode(item.outStartSec, false)}–${formatTimecode(item.outEndSec, false)}] ${item.clip.title} (${item.clip.category})\n${item.clip.voiceoverLine.trim() || '(No voice-over line yet — add narration here.)'}`
    )
    .join('\n');
  return `${header}${body}\n`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function formatEta(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) {
    return 'Estimating time...';
  }
  const s = Math.max(0, Math.round(seconds));
  if (s <= 2) return 'Almost done';
  if (s < 60) return `~${s}s remaining`;
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return rem > 0 ? `~${mins}m ${rem}s remaining` : `~${mins}m remaining`;
}

export function computeEtaSeconds(progressPct: number, elapsedSec: number): number | null {
  if (!Number.isFinite(progressPct) || !Number.isFinite(elapsedSec)) return null;
  if (progressPct < 3 || elapsedSec < 0.8) return null;
  if (progressPct >= 99.5) return 0;
  const remaining = (elapsedSec * (100 - progressPct)) / progressPct;
  return Math.max(0, Math.round(remaining));
}

export function computeChunkCount(totalBytes: number, chunkSize: number): number {
  if (!Number.isFinite(totalBytes) || totalBytes <= 0 || chunkSize <= 0) return 0;
  return Math.ceil(totalBytes / chunkSize);
}

export function parseFfmpegTimeSeconds(stderrLine: string): number | null {
  const match = stderrLine.match(/time=(\d{1,3}):(\d{2}):(\d{2}(?:\.\d+)?)/);
  if (!match) return null;
  const h = Number.parseInt(match[1], 10);
  const m = Number.parseInt(match[2], 10);
  const s = Number.parseFloat(match[3]);
  if (!Number.isFinite(h) || !Number.isFinite(m) || !Number.isFinite(s)) return null;
  return h * 3600 + m * 60 + s;
}
