import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  Download,
  FileAudio,
  FileText,
  Film,
  Link2,
  Loader2,
  Play,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AutopilotAnalysisMode,
  AutopilotConfig,
  AutopilotPreset,
  ExportSettings,
  ProjectMeta,
  RecapStyle,
  RenderJobStatus,
  TargetLengthOption,
  UploadProgressState,
} from '../types.ts';
import type { DownloadProgressState } from '../utils/api.ts';
import {
  DEFAULT_AUTOPILOT_CONFIG,
  RECAP_STYLE_OPTIONS,
  TARGET_LENGTH_OPTIONS,
} from '../utils/autopilot.ts';
import { formatBytes, formatEta, formatTimecode } from '../utils/timeline.ts';

export interface AutopilotLaunchPayload {
  sourceMode: 'upload' | 'existing' | 'demo';
  file?: File | null;
  existingProjectId?: string;
  movieTitle: string;
  transcriptText: string;
  voiceoverFile?: File | null;
  config: AutopilotConfig;
}

interface AutopilotViewProps {
  savedProjects: ProjectMeta[];
  presets: AutopilotPreset[];
  aiConfigured: boolean | null;
  initialDraft?: {
    file?: File | null;
    movieTitle?: string;
    recapStyle?: RecapStyle;
    targetLength?: TargetLengthOption;
    transcriptText?: string;
  } | null;
  isUploading: boolean;
  uploadProgress: UploadProgressState | null;
  autopilotJob: RenderJobStatus | null;
  downloadState: DownloadProgressState | null;
  autoDownloadStatus: 'idle' | 'downloading' | 'completed' | 'error';
  autopilotError: string | null;
  onStartAutopilot: (payload: AutopilotLaunchPayload) => void;
  onSavePreset: (name: string, config: AutopilotConfig) => void;
  onDeletePreset: (presetId: string) => void;
  onTriggerManualDownload: () => void;
  onOpenResultInEditor: () => void;
  onResetAutopilot: () => void;
  onClearInitialDraft?: () => void;
}

const ANALYSIS_OPTIONS: Array<{ value: AutopilotAnalysisMode; label: string; hint: string }> = [
  {
    value: 'auto',
    label: 'Auto (AI if configured, local fallback)',
    hint: 'Uses Gemini AI when an API key is available and automatically falls back to free local smart-cut if not.',
  },
  {
    value: 'local_free',
    label: 'Local Smart-Cut Only (100% Free)',
    hint: 'Never calls external APIs. Selects and trims key story beats locally with FFmpeg.',
  },
  {
    value: 'gemini_strict',
    label: 'Require Gemini AI',
    hint: 'Stops with an error if GEMINI_API_KEY is missing or rate-limited.',
  },
];

export function AutopilotView({
  savedProjects,
  presets,
  aiConfigured,
  initialDraft,
  isUploading,
  uploadProgress,
  autopilotJob,
  downloadState,
  autoDownloadStatus,
  autopilotError,
  onStartAutopilot,
  onSavePreset,
  onDeletePreset,
  onTriggerManualDownload,
  onOpenResultInEditor,
  onResetAutopilot,
  onClearInitialDraft,
}: AutopilotViewProps) {
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const srtInputRef = useRef<HTMLInputElement | null>(null);
  const voInputRef = useRef<HTMLInputElement | null>(null);

  const [sourceMode, setSourceMode] = useState<'upload' | 'existing' | 'demo'>(
    savedProjects.length > 0 && !initialDraft?.file ? 'upload' : 'upload'
  );
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [existingProjectId, setExistingProjectId] = useState<string>(savedProjects[0]?.id ?? '');
  const [movieTitle, setMovieTitle] = useState('');
  const [transcriptText, setTranscriptText] = useState('');
  const [voiceoverFile, setVoiceoverFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [activePresetId, setActivePresetId] = useState<string>(presets[0]?.id ?? '');
  const [config, setConfig] = useState<AutopilotConfig>(() => ({
    ...DEFAULT_AUTOPILOT_CONFIG,
    exportSettings: { ...DEFAULT_AUTOPILOT_CONFIG.exportSettings },
  }));
  const [newPresetName, setNewPresetName] = useState('');
  const [showSavePreset, setShowSavePreset] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  useEffect(() => {
    if (!initialDraft) return;
    if (initialDraft.file) {
      setSourceMode('upload');
      setSelectedFile(initialDraft.file);
    }
    if (initialDraft.movieTitle) setMovieTitle(initialDraft.movieTitle);
    if (initialDraft.transcriptText) setTranscriptText(initialDraft.transcriptText);
    if (initialDraft.recapStyle || initialDraft.targetLength) {
      setConfig((prev) => ({
        ...prev,
        recapStyle: initialDraft.recapStyle ?? prev.recapStyle,
        targetLength: initialDraft.targetLength ?? prev.targetLength,
      }));
    }
    onClearInitialDraft?.();
  }, [initialDraft, onClearInitialDraft]);

  useEffect(() => {
    if (!existingProjectId && savedProjects.length > 0) {
      setExistingProjectId(savedProjects[0].id);
    }
  }, [savedProjects, existingProjectId]);

  const selectedExistingProject = useMemo(
    () => savedProjects.find((p) => p.id === existingProjectId) ?? null,
    [savedProjects, existingProjectId]
  );

  const applyPreset = (preset: AutopilotPreset) => {
    setActivePresetId(preset.id);
    setConfig({
      ...preset.config,
      exportSettings: { ...preset.config.exportSettings },
    });
  };

  const updateExport = <K extends keyof ExportSettings>(key: K, value: ExportSettings[K]) => {
    setActivePresetId('');
    setConfig((prev) => ({
      ...prev,
      exportSettings: { ...prev.exportSettings, [key]: value },
    }));
  };

  const pickVideoFile = (file: File) => {
    setSelectedFile(file);
    setSourceMode('upload');
    if (!movieTitle.trim()) {
      setMovieTitle(file.name.replace(/\.[^.]+$/, '').replace(/[._-]+/g, ' ').trim());
    }
  };

  const handleSavePreset = () => {
    const trimmed = newPresetName.trim();
    if (!trimmed) return;
    onSavePreset(trimmed, {
      ...config,
      exportSettings: { ...config.exportSettings },
    });
    setNewPresetName('');
    setShowSavePreset(false);
  };

  const handleLaunch = (e: React.FormEvent) => {
    e.preventDefault();
    if (sourceMode === 'upload' && !selectedFile) return;
    if (sourceMode === 'existing' && !existingProjectId) return;

    const resolvedTitle =
      sourceMode === 'demo'
        ? movieTitle.trim() || 'The Last Signal'
        : sourceMode === 'existing'
          ? movieTitle.trim() || selectedExistingProject?.movieTitle || 'Movie Recap'
          : movieTitle.trim() || selectedFile?.name.replace(/\.[^.]+$/, '') || 'Movie Recap';

    const resolvedTranscript =
      sourceMode === 'existing' && !transcriptText.trim()
        ? selectedExistingProject?.transcriptText || ''
        : transcriptText;

    onStartAutopilot({
      sourceMode,
      file: selectedFile,
      existingProjectId,
      movieTitle: resolvedTitle,
      transcriptText: resolvedTranscript,
      voiceoverFile,
      config: {
        ...config,
        exportSettings: {
          ...config.exportSettings,
          includeVoiceover: Boolean(
            voiceoverFile ||
              (sourceMode === 'existing' && selectedExistingProject?.voiceoverUrl && config.exportSettings.includeVoiceover)
          ),
        },
      },
    });
  };

  const isJobRunning =
    isUploading || autopilotJob?.status === 'processing' || autopilotJob?.status === 'queued';
  const isJobDone = autopilotJob?.status === 'done' && Boolean(autopilotJob.autopilotOutput);
  const isJobError = autopilotJob?.status === 'error';
  const showMonitor = isJobRunning || isJobDone || isJobError;

  const canLaunch =
    !isJobRunning &&
    ((sourceMode === 'upload' && Boolean(selectedFile)) ||
      (sourceMode === 'existing' && Boolean(existingProjectId)) ||
      sourceMode === 'demo');

  const overallPercent = isUploading
    ? Math.round((uploadProgress?.progress ?? 0) * 0.25)
    : autopilotJob
      ? Math.round(25 + (autopilotJob.progress / 100) * 75)
      : 0;

  const stages = [
    { key: 'upload', label: 'Upload' },
    { key: 'detecting', label: 'Detect Scenes' },
    { key: 'analyzing', label: 'Analyze & Cut' },
    { key: 'rendering', label: 'Stitch & Render' },
    { key: 'download', label: 'Download' },
  ] as const;

  const activeStageIdx = (() => {
    if (isUploading) return 0;
    if (isJobDone) {
      return autoDownloadStatus === 'completed' ? 5 : 4;
    }
    const phase = autopilotJob?.autopilotPhase;
    if (phase === 'detecting') return 1;
    if (phase === 'analyzing') return 2;
    if (phase === 'rendering') return 3;
    return 0;
  })();

  const resultOutput = autopilotJob?.autopilotOutput ?? null;

  const copyVideoUrl = async () => {
    if (!resultOutput) return;
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${resultOutput.output.outputUrl}`);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      setCopiedUrl(false);
    }
  };

  return (
    <main className="mx-auto max-w-[1360px] px-4 py-6 md:px-6 md:py-8">
      {/* Header */}
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-[#F2F3F5] md:text-2xl">Autopilot Studio</h1>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[#9BA2B0] md:text-sm">
            Pick your movie and presets once. Cutline detects scenes, selects story beats, stitches, renders the MP4 on the server, and downloads it automatically when finished.
          </p>
        </div>
        {showMonitor && !isJobRunning && (
          <button
            type="button"
            onClick={onResetAutopilot}
            className="flex items-center gap-2 rounded-md border border-white/[0.14] px-4 py-2 text-xs font-medium text-[#E5E7EB] hover:bg-white/[0.06]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Start Another Movie</span>
          </button>
        )}
      </div>

      {/* Live / Completed Autonomous Run Monitor */}
      {showMonitor && (
        <section
          role="status"
          aria-live="polite"
          className="mb-6 overflow-hidden rounded-lg border border-[#E8922D]/35 bg-[#14161B]"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] px-5 py-4">
            <div className="flex items-center gap-3">
              {isJobRunning ? (
                <Loader2 className="h-5 w-5 animate-spin text-[#E8922D]" />
              ) : isJobDone ? (
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#6EE7B7]/15 text-[#6EE7B7]">
                  <Check className="h-4 w-4" />
                </span>
              ) : (
                <span className="h-2.5 w-2.5 rounded-full bg-[#F87171]" />
              )}
              <div>
                <h2 className="text-sm font-semibold text-[#F2F3F5]">
                  {isUploading
                    ? uploadProgress?.stage || 'Uploading video in 8 MB chunks...'
                    : autopilotJob?.stage || 'Preparing pipeline...'}
                </h2>
                <p className="mt-0.5 text-xs text-[#9BA2B0] tabular-nums">
                  {isUploading && uploadProgress ? (
                    <>
                      {formatBytes(uploadProgress.uploadedBytes)} / {formatBytes(uploadProgress.totalBytes)}
                      {uploadProgress.speedBytesPerSec > 0 && ` · ${formatBytes(uploadProgress.speedBytesPerSec)}/s`}
                      {' · '}
                      {formatEta(uploadProgress.etaSec)}
                    </>
                  ) : isJobRunning ? (
                    <>
                      {formatEta(autopilotJob?.etaSec)} · Safe to leave this tab running unattended
                    </>
                  ) : isJobDone && resultOutput ? (
                    <>
                      {formatTimecode(resultOutput.output.durationSec, false)} ·{' '}
                      {formatBytes(resultOutput.output.fileSizeBytes)} · {resultOutput.analysisNote}
                    </>
                  ) : (
                    autopilotJob?.error || 'Pipeline stopped with an error.'
                  )}
                </p>
              </div>
            </div>
            <span className="font-mono text-lg font-bold text-[#E8922D] tabular-nums">
              {isJobDone ? '100%' : `${Math.max(2, Math.min(99, overallPercent))}%`}
            </span>
          </div>

          <div className="space-y-4 p-5">
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#0D0E11]">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  isJobError ? 'bg-[#F87171]' : isJobDone ? 'bg-[#6EE7B7]' : 'bg-[#E8922D]'
                }`}
                style={{ width: `${isJobDone ? 100 : Math.max(3, overallPercent)}%` }}
              />
            </div>

            {/* 5-stage progress stepper */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              {stages.map((st, idx) => {
                const done = idx < activeStageIdx || (isJobDone && idx < 4) || (idx === 4 && autoDownloadStatus === 'completed');
                const active = !isJobDone && idx === activeStageIdx && !isJobError;
                const downloading = idx === 4 && autoDownloadStatus === 'downloading';
                return (
                  <div
                    key={st.key}
                    className={`flex items-center gap-2 rounded-md border px-3 py-2 text-xs ${
                      idx === 4 ? 'col-span-2 sm:col-span-1' : ''
                    } ${
                      done
                        ? 'border-[#6EE7B7]/30 bg-[#6EE7B7]/10 text-[#6EE7B7]'
                        : active || downloading
                          ? 'border-[#E8922D]/60 bg-[#221A10] font-medium text-[#F2F3F5]'
                          : 'border-white/[0.06] bg-[#0D0E11] text-[#6B7280]'
                    }`}
                  >
                    {done ? (
                      <Check className="h-3.5 w-3.5 shrink-0" />
                    ) : active || downloading ? (
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#E8922D]" />
                    ) : (
                      <span className="font-mono text-[11px] opacity-70">{idx + 1}</span>
                    )}
                    <span className="truncate">{st.label}</span>
                  </div>
                );
              })}
            </div>

            {(autopilotError || isJobError) && (
              <div role="alert" className="rounded-md border border-[#F87171]/35 bg-[#F87171]/10 px-4 py-3 text-xs text-[#FCA5A5]">
                {autopilotError || autopilotJob?.error}
              </div>
            )}

            {/* Download progress bar if auto/manual download active */}
            {downloadState && (
              <div className="space-y-2 rounded-md border border-[#E8922D]/30 bg-[#0D0E11] p-3">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="flex items-center gap-2 text-[#F2F3F5]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E8922D]" />
                    <span className="tabular-nums">
                      Downloading MP4: {downloadState.progress}% · {formatBytes(downloadState.loadedBytes)} /{' '}
                      {formatBytes(downloadState.totalBytes)}
                    </span>
                  </span>
                  <span className="font-mono text-[#9BA2B0] tabular-nums">{formatEta(downloadState.etaSec)}</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                  <div
                    className="h-full rounded-full bg-[#E8922D] transition-all duration-200"
                    style={{ width: `${Math.max(3, downloadState.progress)}%` }}
                  />
                </div>
              </div>
            )}

            {/* Completed video output */}
            {isJobDone && resultOutput && (
              <div className="grid grid-cols-1 gap-5 pt-2 lg:grid-cols-12">
                <div className="space-y-3 lg:col-span-7">
                  <div className="relative aspect-video w-full overflow-hidden rounded-md bg-black">
                    <video
                      key={resultOutput.output.outputUrl}
                      src={resultOutput.output.outputUrl}
                      controls
                      playsInline
                      preload="metadata"
                      onLoadedMetadata={() => setPreviewError(null)}
                      onError={() =>
                        setPreviewError(
                          'Browser preview could not play this file. Use Download MP4 below to save it locally.'
                        )
                      }
                      className="h-full w-full object-contain"
                    />
                    {previewError && (
                      <div className="absolute inset-0 flex items-center justify-center bg-[#0D0E11]/90 p-6 text-center text-xs text-[#FCA5A5]">
                        {previewError}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      disabled={autoDownloadStatus === 'downloading'}
                      onClick={onTriggerManualDownload}
                      className="flex items-center gap-2 rounded-md bg-[#E8922D] px-4 py-2 text-xs font-semibold text-[#0D0E11] hover:bg-[#F3A343] disabled:opacity-60"
                    >
                      <Download className="h-4 w-4" />
                      <span>
                        {autoDownloadStatus === 'completed' ? 'Download MP4 Again' : 'Download MP4'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={onOpenResultInEditor}
                      className="flex items-center gap-2 rounded-md border border-white/[0.14] px-3.5 py-2 text-xs font-medium text-[#E5E7EB] hover:bg-white/[0.06]"
                    >
                      <Play className="h-3.5 w-3.5" />
                      <span>Open Cut in Editor</span>
                    </button>
                    <button
                      type="button"
                      onClick={copyVideoUrl}
                      className="flex items-center gap-2 rounded-md border border-white/[0.12] px-3.5 py-2 text-xs font-medium text-[#E5E7EB] hover:bg-white/[0.06]"
                    >
                      <Link2 className="h-3.5 w-3.5" />
                      <span>{copiedUrl ? 'Link Copied' : 'Copy Video URL'}</span>
                    </button>
                    <a
                      href={resultOutput.output.srtUrl}
                      download={`${resultOutput.movieTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'cutline'}.srt`}
                      className="flex items-center gap-2 rounded-md border border-white/[0.12] px-3.5 py-2 text-xs font-medium text-[#E5E7EB] hover:bg-white/[0.06]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Subtitles (.srt)</span>
                    </a>
                  </div>
                </div>

                <div className="space-y-3 rounded-md border border-white/[0.08] bg-[#0D0E11] p-4 lg:col-span-5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-[#F2F3F5]">Autonomous Run Summary</h3>
                    <span className="font-mono text-[11px] text-[#6EE7B7]">
                      {resultOutput.usedAi ? 'Gemini AI' : 'Local Smart-Cut'}
                    </span>
                  </div>
                  <p className="text-xs text-[#9BA2B0] tabular-nums">
                    {resultOutput.clips.filter((c) => c.keep).length} kept beats ·{' '}
                    {formatTimecode(resultOutput.output.durationSec, false)} stitched from{' '}
                    {formatTimecode(resultOutput.sourceDurationSec, false)} source
                  </p>
                  <p className="text-xs text-[#C8CDD6]">
                    <span className="text-[#7E8594]">Suggested Title: </span>
                    {resultOutput.packaging.selectedTitle}
                  </p>
                  {autoDownloadStatus === 'completed' && (
                    <p className="text-xs text-[#6EE7B7]">
                      Automatic download triggered. Check your browser&apos;s Downloads folder.
                    </p>
                  )}
                  {autopilotJob?.stageLog && autopilotJob.stageLog.length > 0 && (
                    <div className="max-h-36 space-y-1.5 overflow-y-auto border-t border-white/[0.08] pt-3">
                      {autopilotJob.stageLog.map((entry, i) => (
                        <div key={`${entry.at}-${i}`} className="flex gap-2 font-mono text-[11px] text-[#9BA2B0]">
                          <span className="shrink-0 text-[#5E6573]">
                            {new Date(entry.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                          <span>{entry.message}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Live milestone log while running */}
            {isJobRunning && autopilotJob?.stageLog && autopilotJob.stageLog.length > 0 && (
              <div className="max-h-32 space-y-1 overflow-y-auto rounded-md border border-white/[0.06] bg-[#0D0E11] p-3">
                {autopilotJob.stageLog.map((entry, i) => (
                  <div key={`${entry.at}-${i}`} className="flex gap-2 font-mono text-[11px] text-[#9BA2B0]">
                    <span className="shrink-0 text-[#5E6573]">
                      {new Date(entry.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                    </span>
                    <span>{entry.message}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Main Preset Studio Form (hidden only when a run completed? No, keep dimmed/editable for next run) */}
      <form onSubmit={handleLaunch} className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
        {/* Left: Saved Presets + Source Movie */}
        <div className="flex flex-col gap-5 lg:col-span-7">
          {/* Saved presets */}
          <section className="rounded-lg border border-white/[0.08] bg-[#14161B] p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[#F2F3F5]">Quick Channel Presets</h2>
              <button
                type="button"
                onClick={() => setShowSavePreset((v) => !v)}
                className="flex items-center gap-1.5 text-xs font-medium text-[#E8922D] hover:underline"
              >
                <BookmarkPlus className="h-3.5 w-3.5" />
                <span>Save Current as Preset</span>
              </button>
            </div>

            {showSavePreset && (
              <div className="mb-4 flex gap-2 rounded-md border border-white/[0.08] bg-[#0D0E11] p-2.5">
                <input
                  type="text"
                  value={newPresetName}
                  onChange={(e) => setNewPresetName(e.target.value)}
                  placeholder="Preset name (e.g. My 4-Min Thriller Cut)"
                  className="min-w-0 flex-1 bg-transparent px-2 text-xs text-[#F2F3F5] placeholder:text-[#5E6573] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={!newPresetName.trim()}
                  onClick={handleSavePreset}
                  className="rounded bg-[#E8922D] px-3 py-1.5 text-xs font-semibold text-[#0D0E11] disabled:opacity-40"
                >
                  Save
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {presets.map((preset) => {
                const active = activePresetId === preset.id;
                return (
                  <div
                    key={preset.id}
                    className={`flex items-start justify-between gap-2 rounded-md border p-3 transition-colors ${
                      active
                        ? 'border-[#E8922D]/60 bg-[#221A10]'
                        : 'border-white/[0.08] bg-[#0D0E11] hover:border-white/[0.2]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => applyPreset(preset)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="text-xs font-semibold text-[#F2F3F5]">{preset.name}</p>
                      <p className="mt-1 text-[11px] leading-relaxed text-[#9BA2B0]">{preset.description}</p>
                    </button>
                    {!preset.builtIn && (
                      <button
                        type="button"
                        aria-label={`Delete preset ${preset.name}`}
                        onClick={() => onDeletePreset(preset.id)}
                        className="shrink-0 rounded p-1 text-[#7E8594] hover:bg-[#F87171]/15 hover:text-[#F87171]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Source Movie */}
          <section className="space-y-4 rounded-lg border border-white/[0.08] bg-[#14161B] p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[#F2F3F5]">1. Movie Source</h2>
              <div role="tablist" aria-label="Source type" className="flex items-center gap-1 rounded-md bg-[#0D0E11] p-0.5">
                {(['upload', 'existing', 'demo'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    role="tab"
                    aria-selected={sourceMode === mode}
                    disabled={mode === 'existing' && savedProjects.length === 0}
                    onClick={() => setSourceMode(mode)}
                    className={`rounded px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-40 ${
                      sourceMode === mode ? 'bg-[#1C1F26] text-[#F2F3F5]' : 'text-[#8B92A1] hover:text-[#F2F3F5]'
                    }`}
                  >
                    {mode === 'upload' ? 'Upload File' : mode === 'existing' ? 'Existing Project' : 'Sample Film'}
                  </button>
                ))}
              </div>
            </div>

            {sourceMode === 'upload' && (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) pickVideoFile(file);
                }}
                className={`flex flex-col items-center justify-center rounded-md border border-dashed px-4 py-7 text-center transition-colors ${
                  isDragging
                    ? 'border-[#E8922D] bg-[#E8922D]/10'
                    : 'border-white/[0.16] bg-[#0D0E11]/60 hover:border-white/[0.28]'
                }`}
              >
                <input
                  ref={videoInputRef}
                  id="autopilot-video-input"
                  type="file"
                  accept="video/mp4,video/webm,video/quicktime,video/x-matroska,.mp4,.mov,.webm,.mkv,.m4v"
                  className="sr-only"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) pickVideoFile(file);
                  }}
                />
                {selectedFile ? (
                  <div className="flex flex-col items-center gap-1.5">
                    <Film className="h-6 w-6 text-[#E8922D]" />
                    <p className="text-sm font-medium text-[#F2F3F5]">{selectedFile.name}</p>
                    <p className="font-mono text-xs text-[#9BA2B0] tabular-nums">
                      {formatBytes(selectedFile.size)}
                    </p>
                    <button
                      type="button"
                      onClick={() => videoInputRef.current?.click()}
                      className="text-xs text-[#E8922D] hover:underline"
                    >
                      Change movie file
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-2">
                    <Upload className="h-6 w-6 text-[#8B92A1]" />
                    <p className="text-sm text-[#D1D5DB]">
                      Drop a full-length movie (up to 2 GB), or{' '}
                      <label htmlFor="autopilot-video-input" className="cursor-pointer font-medium text-[#E8922D] hover:underline">
                        browse your device
                      </label>
                    </p>
                  </div>
                )}
              </div>
            )}

            {sourceMode === 'existing' && (
              <div className="space-y-1.5">
                <label htmlFor="auto-existing-proj" className="text-xs font-medium text-[#C8CDD6]">
                  Choose Uploaded Project
                </label>
                <select
                  id="auto-existing-proj"
                  value={existingProjectId}
                  onChange={(e) => {
                    setExistingProjectId(e.target.value);
                    const p = savedProjects.find((x) => x.id === e.target.value);
                    if (p) setMovieTitle(p.movieTitle);
                  }}
                  className="w-full rounded-md border border-white/[0.1] bg-[#0D0E11] px-3 py-2 text-sm text-[#F2F3F5] focus:border-[#E8922D] focus:outline-none"
                >
                  {savedProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.movieTitle} ({formatTimecode(p.sourceDurationSec, false)})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {sourceMode === 'demo' && (
              <div className="rounded-md border border-white/[0.08] bg-[#0D0E11] px-4 py-3 text-xs text-[#C8CDD6]">
                Runs the complete autonomous pipeline end-to-end on the built-in 54-second sample film <strong className="text-[#F2F3F5]">The Last Signal</strong> — ideal for testing your presets before uploading a full movie.
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5 sm:col-span-2">
                <label htmlFor="auto-movie-title" className="text-xs font-medium text-[#C8CDD6]">
                  Movie or Episode Title
                </label>
                <input
                  id="auto-movie-title"
                  type="text"
                  value={movieTitle}
                  onChange={(e) => setMovieTitle(e.target.value)}
                  placeholder={sourceMode === 'demo' ? 'The Last Signal' : 'e.g. The Last Signal (2024)'}
                  className="rounded-md border border-white/[0.1] bg-[#0D0E11] px-3 py-2 text-sm text-[#F2F3F5] placeholder:text-[#5E6573] focus:border-[#E8922D] focus:outline-none"
                />
              </div>

              <div className="flex flex-col gap-1.5 sm:col-span-2">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="auto-transcript" className="text-xs font-medium text-[#C8CDD6]">
                    Optional Transcript / Subtitles (.srt, .vtt, .txt)
                  </label>
                  <button
                    type="button"
                    onClick={() => srtInputRef.current?.click()}
                    className="flex items-center gap-1 text-xs text-[#E8922D] hover:underline"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    <span>Load File</span>
                  </button>
                  <input
                    ref={srtInputRef}
                    type="file"
                    accept=".srt,.vtt,.txt"
                    hidden
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (f) setTranscriptText(await f.text());
                    }}
                  />
                </div>
                <textarea
                  id="auto-transcript"
                  rows={3}
                  value={transcriptText}
                  onChange={(e) => setTranscriptText(e.target.value)}
                  placeholder="Optional — dramatically improves story beat accuracy in both AI and free local smart-cut modes."
                  className="rounded-md border border-white/[0.1] bg-[#0D0E11] px-3 py-2 font-mono text-xs text-[#E5E7EB] placeholder:text-[#5E6573] focus:border-[#E8922D] focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-white/[0.08] bg-[#0D0E11] px-3 py-2.5 sm:col-span-2">
                <div className="flex items-center gap-2 text-xs text-[#C8CDD6]">
                  <FileAudio className="h-4 w-4 text-[#8B92A1]" />
                  <span>
                    {voiceoverFile
                      ? `Voice-over ready: ${voiceoverFile.name}`
                      : 'Optional pre-recorded voice-over track (MP3, WAV, M4A)'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => voInputRef.current?.click()}
                    className="text-xs font-medium text-[#E8922D] hover:underline"
                  >
                    {voiceoverFile ? 'Replace' : 'Attach Audio'}
                  </button>
                  {voiceoverFile && (
                    <button
                      type="button"
                      onClick={() => setVoiceoverFile(null)}
                      className="text-xs text-[#9BA2B0] hover:text-[#F87171]"
                    >
                      Remove
                    </button>
                  )}
                </div>
                <input
                  ref={voInputRef}
                  type="file"
                  accept="audio/*,.mp3,.wav,.m4a,.ogg,.aac,.webm"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      setVoiceoverFile(f);
                      updateExport('includeVoiceover', true);
                    }
                  }}
                />
              </div>
            </div>
          </section>
        </div>

        {/* Right: Story, Render & Autonomous Download Presets */}
        <aside className="flex flex-col gap-5 rounded-lg border border-white/[0.08] bg-[#14161B] p-5 lg:col-span-5">
          <h2 className="text-sm font-semibold text-[#F2F3F5]">2. Cut, Render & Download Presets</h2>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="auto-style" className="text-xs font-medium text-[#C8CDD6]">
                Recap Style
              </label>
              <select
                id="auto-style"
                value={config.recapStyle}
                onChange={(e) => {
                  setActivePresetId('');
                  setConfig((prev) => ({ ...prev, recapStyle: e.target.value as RecapStyle }));
                }}
                className="rounded-md border border-white/[0.1] bg-[#0D0E11] px-2.5 py-2 text-xs text-[#F2F3F5] focus:border-[#E8922D] focus:outline-none"
              >
                {RECAP_STYLE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="auto-length" className="text-xs font-medium text-[#C8CDD6]">
                Target Length
              </label>
              <select
                id="auto-length"
                value={config.targetLength}
                onChange={(e) => {
                  setActivePresetId('');
                  setConfig((prev) => ({ ...prev, targetLength: e.target.value as TargetLengthOption }));
                }}
                className="rounded-md border border-white/[0.1] bg-[#0D0E11] px-2.5 py-2 text-xs text-[#F2F3F5] focus:border-[#E8922D] focus:outline-none"
              >
                {TARGET_LENGTH_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>

            {config.recapStyle === 'ronaix_suspense' && (
              <p className="rounded-md border border-[#E8922D]/25 bg-[#221A10]/70 px-3 py-2 text-[11px] leading-relaxed text-[#E8C089] sm:col-span-2">
                Full-movie play-by-play active: covers the entire film from start to finish in
                order — setup, action set-pieces, villain reveals, twists, and final showdown — with
                30fps hard cuts ready for energetic commentary.
              </p>
            )}

            {config.recapStyle === 'orakutv_fast' && (
              <p className="rounded-md border border-[#E8922D]/25 bg-[#221A10]/70 px-3 py-2 text-[11px] leading-relaxed text-[#E8C089] sm:col-span-2">
                Ragebait focus active: skips calm exposition to prioritize red flags, dumb decisions,
                dismissive authority moments, and instant karma with hard cuts, 30fps pacing, and
                stronger movie audio underneath your voice-over.
              </p>
            )}

            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <label htmlFor="auto-analysis-mode" className="text-xs font-medium text-[#C8CDD6]">
                Analysis Engine
              </label>
              <select
                id="auto-analysis-mode"
                value={config.analysisMode}
                onChange={(e) => {
                  setActivePresetId('');
                  setConfig((prev) => ({
                    ...prev,
                    analysisMode: e.target.value as AutopilotAnalysisMode,
                  }));
                }}
                className="rounded-md border border-white/[0.1] bg-[#0D0E11] px-2.5 py-2 text-xs text-[#F2F3F5] focus:border-[#E8922D] focus:outline-none"
              >
                {ANALYSIS_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-[#7E8594]">
                {ANALYSIS_OPTIONS.find((o) => o.value === config.analysisMode)?.hint}
                {aiConfigured === false && config.analysisMode === 'auto' && ' (Currently no key — will run free local smart-cut automatically.)'}
              </p>
            </div>

            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="auto-threshold" className="font-medium text-[#C8CDD6]">
                  Scene Cut Sensitivity
                </label>
                <span className="font-mono text-[#E8922D] tabular-nums">
                  {config.sceneThreshold.toFixed(2)}
                </span>
              </div>
              <input
                id="auto-threshold"
                type="range"
                className="studio-slider w-full"
                min={0.14}
                max={0.5}
                step={0.02}
                value={config.sceneThreshold}
                onChange={(e) => {
                  setActivePresetId('');
                  setConfig((prev) => ({ ...prev, sceneThreshold: Number.parseFloat(e.target.value) }));
                }}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="auto-res" className="text-xs font-medium text-[#C8CDD6]">
                Resolution
              </label>
              <select
                id="auto-res"
                value={config.exportSettings.resolution}
                onChange={(e) => updateExport('resolution', e.target.value as ExportSettings['resolution'])}
                className="rounded-md border border-white/[0.1] bg-[#0D0E11] px-2.5 py-2 text-xs text-[#F2F3F5] focus:border-[#E8922D] focus:outline-none"
              >
                <option value="1280x720">1280×720 HD (16:9)</option>
                <option value="1920x1080">1920×1080 Full HD (16:9)</option>
                <option value="720x1280">720×1280 Vertical (9:16)</option>
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="auto-fps" className="text-xs font-medium text-[#C8CDD6]">
                Frame Rate
              </label>
              <select
                id="auto-fps"
                value={config.exportSettings.fps}
                onChange={(e) => updateExport('fps', Number.parseInt(e.target.value, 10) === 30 ? 30 : 24)}
                className="rounded-md border border-white/[0.1] bg-[#0D0E11] px-2.5 py-2 text-xs text-[#F2F3F5] focus:border-[#E8922D] focus:outline-none"
              >
                <option value={24}>24 fps (Cinema)</option>
                <option value={30}>30 fps (YouTube)</option>
              </select>
            </div>

            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <label htmlFor="auto-transition" className="text-xs font-medium text-[#C8CDD6]">
                Clip Transitions
              </label>
              <select
                id="auto-transition"
                value={config.exportSettings.transition}
                onChange={(e) => updateExport('transition', e.target.value as ExportSettings['transition'])}
                className="rounded-md border border-white/[0.1] bg-[#0D0E11] px-2.5 py-2 text-xs text-[#F2F3F5] focus:border-[#E8922D] focus:outline-none"
              >
                <option value="fade_black">Quick Fade to Black</option>
                <option value="hard_cut">Hard Cut</option>
              </select>
            </div>

            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="auto-orig-vol" className="font-medium text-[#C8CDD6]">
                  Movie Audio Volume
                </label>
                <span className="font-mono text-[#9BA2B0] tabular-nums">
                  {Math.round(config.exportSettings.originalAudioVolume * 100)}%
                </span>
              </div>
              <input
                id="auto-orig-vol"
                type="range"
                className="studio-slider w-full"
                min={0}
                max={1}
                step={0.01}
                value={config.exportSettings.originalAudioVolume}
                onChange={(e) => updateExport('originalAudioVolume', Number.parseFloat(e.target.value))}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 border-t border-white/[0.08] pt-4">
            <label className="flex cursor-pointer items-center gap-2.5 text-xs text-[#D1D5DB]">
              <input
                type="checkbox"
                checked={config.exportSettings.cinemaGrade}
                onChange={(e) => updateExport('cinemaGrade', e.target.checked)}
                className="h-4 w-4 rounded accent-[#E8922D]"
              />
              <span>Subtle cinema contrast grade</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2.5 text-xs text-[#D1D5DB]">
              <input
                type="checkbox"
                checked={config.exportSettings.subtleZoom}
                onChange={(e) => updateExport('subtleZoom', e.target.checked)}
                className="h-4 w-4 rounded accent-[#E8922D]"
              />
              <span>Subtle 6% crop zoom</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2.5 text-xs text-[#D1D5DB]">
              <input
                type="checkbox"
                checked={config.exportSettings.mirrorHorizontal}
                onChange={(e) => updateExport('mirrorHorizontal', e.target.checked)}
                className="h-4 w-4 rounded accent-[#E8922D]"
              />
              <span>Mirror horizontally</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2.5 text-xs text-[#D1D5DB]">
              <input
                type="checkbox"
                checked={config.exportSettings.burnSubtitles}
                onChange={(e) => updateExport('burnSubtitles', e.target.checked)}
                className="h-4 w-4 rounded accent-[#E8922D]"
              />
              <span>Burn-in subtitles onto MP4 (off by default)</span>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-2.5 border-t border-white/[0.08] pt-4">
            <p className="text-xs font-medium text-[#C8CDD6]">When Finished</p>
            <label className="flex cursor-pointer items-center gap-2.5 text-xs text-[#D1D5DB]">
              <input
                type="checkbox"
                checked={config.autoDownloadMp4}
                onChange={(e) => setConfig((prev) => ({ ...prev, autoDownloadMp4: e.target.checked }))}
                className="h-4 w-4 rounded accent-[#E8922D]"
              />
              <span>Automatically download final MP4</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2.5 text-xs text-[#D1D5DB]">
              <input
                type="checkbox"
                checked={config.autoDownloadSrt}
                onChange={(e) => setConfig((prev) => ({ ...prev, autoDownloadSrt: e.target.checked }))}
                className="h-4 w-4 rounded accent-[#E8922D]"
              />
              <span>Also auto-download subtitles (.srt)</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2.5 text-xs text-[#D1D5DB]">
              <input
                type="checkbox"
                checked={config.autoDownloadScript}
                onChange={(e) => setConfig((prev) => ({ ...prev, autoDownloadScript: e.target.checked }))}
                className="h-4 w-4 rounded accent-[#E8922D]"
              />
              <span>Also auto-download script (.txt)</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2.5 text-xs text-[#D1D5DB]">
              <input
                type="checkbox"
                checked={config.keepScreenAwake}
                onChange={(e) => setConfig((prev) => ({ ...prev, keepScreenAwake: e.target.checked }))}
                className="h-4 w-4 rounded accent-[#E8922D]"
              />
              <span>Keep screen awake during overnight run</span>
            </label>
          </div>

          <button
            type="submit"
            disabled={!canLaunch}
            className="mt-1 flex w-full items-center justify-center gap-2 rounded-md bg-[#E8922D] px-5 py-3 text-sm font-semibold text-[#0D0E11] transition-colors hover:bg-[#F3A343] disabled:cursor-not-allowed disabled:opacity-45"
          >
            {isJobRunning && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>
              {isJobRunning ? 'Autopilot Running...' : 'Start Autonomous Run'}
            </span>
          </button>

          <p className="text-[11px] leading-relaxed text-[#7E8594]">
            Keep this browser tab open so automatic downloading fires as soon as rendering finishes. Even if you close the tab, your server render completes and resumes here when you reopen Cutline.
          </p>
        </aside>
      </form>
    </main>
  );
}
