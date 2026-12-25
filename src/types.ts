export type StudioStep = 'import' | 'beats' | 'voiceover' | 'export';

export type BeatCategory =
  | 'Hook'
  | 'Setup'
  | 'Inciting Incident'
  | 'Rising Tension'
  | 'Turning Point'
  | 'Climax'
  | 'Resolution'
  | 'Scene';

export type RecapStyle =
  | 'ronaix_suspense'
  | 'orakutv_fast'
  | 'chronological'
  | 'ending_explained';

export type TargetLengthOption = 'short_60' | 'min_3' | 'min_5' | 'min_8' | 'pct_30';

export interface SceneClip {
  id: string;
  title: string;
  category: BeatCategory;
  startSec: number;
  endSec: number;
  summary: string;
  voiceoverLine: string;
  keep: boolean;
  thumbnailUrl?: string;
}

export interface TranscriptCue {
  startSec: number;
  endSec: number;
  text: string;
}

export interface YouTubePackaging {
  titleOptions: string[];
  selectedTitle: string;
  description: string;
  disclaimer: string;
}

export interface ExportSettings {
  resolution: '1280x720' | '1920x1080' | '720x1280';
  fps: 24 | 30;
  transition: 'hard_cut' | 'fade_black';
  originalAudioVolume: number; // 0 to 1
  voiceoverVolume: number; // 0 to 1.5
  subtleZoom: boolean;
  mirrorHorizontal: boolean;
  cinemaGrade: boolean;
  burnSubtitles: boolean;
  includeVoiceover: boolean;
}

export interface RenderOutput {
  jobId: string;
  outputUrl: string;
  srtUrl: string;
  fileSizeBytes: number;
  durationSec: number;
  renderedAt: string;
}

export interface ProjectMeta {
  id: string;
  movieTitle: string;
  sourceFilename: string;
  sourceUrl: string;
  sourceDurationSec: number;
  sourceWidth: number;
  sourceHeight: number;
  hasSourceAudio: boolean;
  isDemo: boolean;
  recapStyle: RecapStyle;
  targetLength: TargetLengthOption;
  transcriptText: string;
  clips: SceneClip[];
  packaging: YouTubePackaging;
  voiceoverUrl?: string;
  voiceoverFilename?: string;
  voiceoverDurationSec?: number;
  exportSettings: ExportSettings;
  lastRender?: RenderOutput;
  updatedAt: string;
}

export interface RenderJobStatus {
  id: string;
  projectId: string;
  kind?: 'render' | 'detect';
  status: 'queued' | 'processing' | 'done' | 'error';
  progress: number;
  stage: string;
  startedAtMs?: number;
  etaSec?: number | null;
  error?: string;
  output?: RenderOutput;
  detectOutput?: {
    clips: SceneClip[];
    sourceDurationSec: number;
    sourceWidth?: number;
    sourceHeight?: number;
    hasSourceAudio?: boolean;
    sourceFilename?: string;
    sourceUrl?: string;
  };
}

export interface UploadProgressState {
  phase: 'init' | 'uploading' | 'assembling' | 'detecting';
  filename: string;
  uploadedBytes: number;
  totalBytes: number;
  currentChunk: number;
  totalChunks: number;
  progress: number; // 0..100 overall
  stage: string;
  speedBytesPerSec: number;
  elapsedSec: number;
  etaSec: number | null;
}

export interface TimelineItem {
  clip: SceneClip;
  index: number; // index inside original clips array
  keptIndex: number; // 0-based index among kept clips (-1 if skipped)
  durationSec: number;
  outStartSec: number;
  outEndSec: number;
  wordCount: number;
  estReadSec: number;
}

export interface TimelineSummary {
  items: TimelineItem[];
  keptItems: TimelineItem[];
  sourceDurationSec: number;
  stitchedDurationSec: number;
  compressionRatio: number; // 0..1 of original kept
  totalWords: number;
  estVoiceoverSec: number;
}
