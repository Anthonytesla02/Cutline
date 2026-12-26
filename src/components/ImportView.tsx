import { useRef, useState } from 'react';
import { Check, FileText, Film, Loader2, Trash2, Upload } from 'lucide-react';
import type {
  ProjectMeta,
  RecapStyle,
  TargetLengthOption,
  UploadProgressState,
} from '../types.ts';
import { RECAP_STYLE_OPTIONS, TARGET_LENGTH_OPTIONS } from '../utils/autopilot.ts';
import { formatBytes, formatEta, formatTimecode } from '../utils/timeline.ts';

interface ImportViewProps {
  savedProjects: ProjectMeta[];
  activeProjectId: string | null;
  aiConfigured: boolean | null;
  isUploading: boolean;
  uploadProgress: UploadProgressState | null;
  isLoadingDemo: boolean;
  uploadError: string | null;
  onUploadVideo: (
    file: File,
    options: {
      movieTitle: string;
      recapStyle: RecapStyle;
      targetLength: TargetLengthOption;
      transcriptText: string;
    }
  ) => void;
  onLoadDemo: (options: { recapStyle: RecapStyle; targetLength: TargetLengthOption }) => void;
  onOpenProject: (project: ProjectMeta) => void;
  onDeleteProject: (projectId: string) => void;
  onOpenAutopilot?: (draft: {
    file?: File | null;
    movieTitle?: string;
    recapStyle: RecapStyle;
    targetLength: TargetLengthOption;
    transcriptText: string;
  }) => void;
}

export function ImportView({
  savedProjects,
  activeProjectId,
  aiConfigured,
  isUploading,
  uploadProgress,
  isLoadingDemo,
  uploadError,
  onUploadVideo,
  onLoadDemo,
  onOpenProject,
  onDeleteProject,
  onOpenAutopilot,
}: ImportViewProps) {
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const srtInputRef = useRef<HTMLInputElement | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [movieTitle, setMovieTitle] = useState('');
  const [recapStyle, setRecapStyle] = useState<RecapStyle>('ronaix_suspense');
  const [targetLength, setTargetLength] = useState<TargetLengthOption>('min_3');
  const [transcriptText, setTranscriptText] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  const pickVideoFile = (file: File) => {
    setSelectedFile(file);
    if (!movieTitle.trim()) {
      const clean = file.name.replace(/\.[^.]+$/, '').replace(/[._-]+/g, ' ').trim();
      setMovieTitle(clean);
    }
  };

  const handleSubtitleFile = async (file: File) => {
    const text = await file.text();
    setTranscriptText(text);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) return;
    onUploadVideo(selectedFile, {
      movieTitle: movieTitle.trim() || selectedFile.name.replace(/\.[^.]+$/, ''),
      recapStyle,
      targetLength,
      transcriptText,
    });
  };

  const busy = isUploading || isLoadingDemo;

  return (
    <main className="mx-auto max-w-[1360px] px-4 py-8 md:px-6 md:py-10">
      {/* Split hero: editing suite visual + direct upload workbench */}
      <div className="grid grid-cols-1 items-stretch gap-8 lg:grid-cols-12">
        <div className="flex flex-col justify-between gap-6 lg:col-span-5">
          <div className="space-y-4">
            <h1 className="text-balance text-3xl font-bold leading-tight text-[#F2F3F5] md:text-4xl">
              Turn full movies into ready-to-narrate recap cuts.
            </h1>
            <p className="max-w-lg text-sm leading-relaxed text-[#9BA2B0] md:text-base">
              Detect scenes locally with FFmpeg for zero cost, optionally organize and script key story beats with AI, record your own voice over a synced teleprompter, and export a stitched MP4 ready for YouTube.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => onLoadDemo({ recapStyle, targetLength })}
                className="rounded-md bg-[#E8922D] px-5 py-2.5 text-sm font-semibold text-[#0D0E11] transition-colors hover:bg-[#F3A343] disabled:opacity-60"
              >
                {isLoadingDemo ? 'Building sample movie...' : 'Load Sample Film'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => videoInputRef.current?.click()}
                className="rounded-md border border-white/[0.14] px-5 py-2.5 text-sm font-medium text-[#E5E7EB] transition-colors hover:bg-white/[0.06] disabled:opacity-60"
              >
                Choose Video File
              </button>
            </div>
            <p className="text-xs text-[#7E8594]">
              Local FFmpeg rendering · Free-tier compatible
              {aiConfigured === false && ' · Add GEMINI_API_KEY in Secrets to enable AI scripting'}
            </p>
          </div>

          <div className="relative overflow-hidden rounded-lg border border-white/[0.08] bg-[#14161B]">
            <img
              src="/src/assets/images/cinema_editing_backdrop_1798220345085.jpg"
              alt="Dark cinema editing desk with warm amber timeline monitor and studio headphones"
              referrerPolicy="no-referrer"
              className="aspect-[16/9] h-full w-full object-cover opacity-90"
            />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/40 to-transparent p-4">
              <p className="text-xs text-[#D1D5DB]">
                Built for faceless movie recap workflows — clip order, narration timing, voice-over mix, and SRT captions in one workspace.
              </p>
            </div>
          </div>
        </div>

        {/* Upload & configuration form */}
        <form
          onSubmit={handleSubmit}
          className="flex flex-col gap-5 rounded-lg border border-white/[0.08] bg-[#14161B] p-6 lg:col-span-7"
        >
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-lg font-semibold text-[#F2F3F5]">Start a New Summary</h2>
            <span className="text-xs text-[#7E8594]">MP4 · MOV · WebM · MKV (up to 2 GB)</span>
          </div>

          {uploadError && (
            <div role="alert" className="rounded-md border border-[#F87171]/35 bg-[#F87171]/10 px-4 py-3 text-sm text-[#FCA5A5]">
              {uploadError}
            </div>
          )}

          {busy && (
            <div
              role="status"
              aria-live="polite"
              className="space-y-4 rounded-md border border-[#E8922D]/40 bg-[#1B1711] p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#E8922D]" />
                  <div>
                    <p className="text-sm font-semibold text-[#F2F3F5]">
                      {isLoadingDemo
                        ? 'Building sample film and detecting scenes...'
                        : uploadProgress?.stage || 'Uploading video...'}
                    </p>
                    <p className="mt-0.5 text-xs text-[#9BA2B0] tabular-nums">
                      {isLoadingDemo ? (
                        'Usually takes 6–12 seconds'
                      ) : uploadProgress ? (
                        <>
                          {formatBytes(uploadProgress.uploadedBytes)} / {formatBytes(uploadProgress.totalBytes)}
                          {uploadProgress.speedBytesPerSec > 0 && (
                            <> · {formatBytes(uploadProgress.speedBytesPerSec)}/s</>
                          )}
                          {' · '}
                          {formatTimecode(uploadProgress.elapsedSec, false)} elapsed
                        </>
                      ) : (
                        'Starting...'
                      )}
                    </p>
                  </div>
                </div>
                {uploadProgress && (
                  <span className="whitespace-nowrap font-mono text-sm font-semibold text-[#E8922D] tabular-nums">
                    {uploadProgress.progress}%
                  </span>
                )}
              </div>

              <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#0D0E11]">
                {uploadProgress ? (
                  <div
                    className="h-full rounded-full bg-[#E8922D] transition-all duration-300"
                    style={{ width: `${Math.max(4, uploadProgress.progress)}%` }}
                  />
                ) : (
                  <div className="h-full w-1/2 animate-pulse rounded-full bg-[#E8922D]" />
                )}
              </div>

              {uploadProgress && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#9BA2B0]">
                  <div className="flex flex-wrap items-center gap-3">
                    {(['uploading', 'assembling', 'detecting'] as const).map((stepKey, idx) => {
                      const order = ['init', 'uploading', 'assembling', 'detecting'];
                      const curIdx = order.indexOf(uploadProgress.phase);
                      const stepIdx = idx + 1;
                      const done = curIdx > stepIdx;
                      const active = curIdx === stepIdx;
                      const label =
                        stepKey === 'uploading'
                          ? 'Upload'
                          : stepKey === 'assembling'
                            ? 'Assemble'
                            : 'Detect Scenes';
                      return (
                        <span
                          key={stepKey}
                          className={`flex items-center gap-1 ${
                            done
                              ? 'text-[#6EE7B7]'
                              : active
                                ? 'font-medium text-[#F2F3F5]'
                                : 'text-[#6B7280]'
                          }`}
                        >
                          {done && <Check className="h-3 w-3" />}
                          <span>{stepIdx}. {label}</span>
                        </span>
                      );
                    })}
                  </div>
                  <span className="font-mono text-xs text-[#C8CDD6] tabular-nums">
                    {formatEta(uploadProgress.etaSec)}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Dropzone */}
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
              id="video-upload-input"
              type="file"
              accept="video/mp4,video/webm,video/quicktime,video/x-matroska,.mp4,.mov,.webm,.mkv,.m4v"
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) pickVideoFile(file);
              }}
            />
            {selectedFile ? (
              <div className="flex flex-col items-center gap-2">
                <Film className="h-6 w-6 text-[#E8922D]" />
                <p className="text-sm font-medium text-[#F2F3F5]">{selectedFile.name}</p>
                <p className="font-mono text-xs text-[#9BA2B0] tabular-nums">
                  {(selectedFile.size / (1024 * 1024)).toFixed(1)} MB
                </p>
                <button
                  type="button"
                  onClick={() => videoInputRef.current?.click()}
                  className="text-xs text-[#E8922D] underline-offset-2 hover:underline"
                >
                  Change video file
                </button>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2">
                <Upload className="h-6 w-6 text-[#8B92A1]" />
                <p className="text-sm text-[#D1D5DB]">
                  Drag a movie file here, or{' '}
                  <label htmlFor="video-upload-input" className="cursor-pointer font-medium text-[#E8922D] hover:underline">
                    browse your device
                  </label>
                </p>
                <p className="text-xs text-[#7E8594]">
                  No movie handy? Click &ldquo;Load Sample Film&rdquo; to try the full pipeline right away.
                </p>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <label htmlFor="movie-title" className="text-xs font-medium text-[#C8CDD6]">
                Movie or Episode Title
              </label>
              <input
                id="movie-title"
                type="text"
                value={movieTitle}
                onChange={(e) => setMovieTitle(e.target.value)}
                placeholder="e.g. The Last Signal (2024)"
                className="rounded-md border border-white/[0.1] bg-[#0D0E11] px-3 py-2 text-sm text-[#F2F3F5] placeholder:text-[#5E6573] focus:border-[#E8922D] focus:outline-none"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="recap-style" className="text-xs font-medium text-[#C8CDD6]">
                Recap Style
              </label>
              <select
                id="recap-style"
                value={recapStyle}
                onChange={(e) => setRecapStyle(e.target.value as RecapStyle)}
                className="rounded-md border border-white/[0.1] bg-[#0D0E11] px-3 py-2 text-sm text-[#F2F3F5] focus:border-[#E8922D] focus:outline-none"
              >
                {RECAP_STYLE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="target-length" className="text-xs font-medium text-[#C8CDD6]">
                Target Summary Length
              </label>
              <select
                id="target-length"
                value={targetLength}
                onChange={(e) => setTargetLength(e.target.value as TargetLengthOption)}
                className="rounded-md border border-white/[0.1] bg-[#0D0E11] px-3 py-2 text-sm text-[#F2F3F5] focus:border-[#E8922D] focus:outline-none"
              >
                {TARGET_LENGTH_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="transcript-input" className="text-xs font-medium text-[#C8CDD6]">
                Optional Transcript or Subtitles (.srt / .vtt / text)
              </label>
              <button
                type="button"
                onClick={() => srtInputRef.current?.click()}
                className="flex items-center gap-1 text-xs text-[#E8922D] hover:underline"
              >
                <FileText className="h-3.5 w-3.5" />
                <span>Load .srt / .vtt</span>
              </button>
              <input
                ref={srtInputRef}
                type="file"
                accept=".srt,.vtt,.txt"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleSubtitleFile(file);
                }}
              />
            </div>
            <textarea
              id="transcript-input"
              rows={5}
              value={transcriptText}
              onChange={(e) => setTranscriptText(e.target.value)}
              placeholder="Adding subtitles dramatically improves story accuracy while keeping AI token usage very low."
              className="rounded-md border border-white/[0.1] bg-[#0D0E11] px-3 py-2.5 font-mono text-xs leading-relaxed text-[#E5E7EB] placeholder:text-[#5E6573] focus:border-[#E8922D] focus:outline-none"
            />
          </div>

          <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] pt-4">
            {onOpenAutopilot ? (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  onOpenAutopilot({
                    file: selectedFile,
                    movieTitle: movieTitle.trim() || undefined,
                    recapStyle,
                    targetLength,
                    transcriptText,
                  })
                }
                className="rounded-md border border-white/[0.14] px-4 py-2.5 text-xs font-medium text-[#E5E7EB] transition-colors hover:bg-white/[0.06] disabled:opacity-40"
              >
                {selectedFile ? 'Send to Autopilot (Hands-Off)' : 'Open Autopilot Mode'}
              </button>
            ) : (
              <span />
            )}
            <button
              type="submit"
              disabled={!selectedFile || busy}
              className="flex items-center gap-2 rounded-md bg-[#E8922D] px-5 py-2.5 text-sm font-semibold text-[#0D0E11] transition-colors hover:bg-[#F3A343] disabled:cursor-not-allowed disabled:opacity-40"
            >
              {isUploading && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>
                {isUploading
                  ? uploadProgress?.phase === 'detecting'
                    ? `Detecting scenes (${uploadProgress.progress}%)...`
                    : `Uploading (${uploadProgress?.progress ?? 0}%)...`
                  : 'Upload & Detect Scenes'}
              </span>
            </button>
          </div>
        </form>
      </div>

      {/* Saved projects library */}
      {savedProjects.length > 0 && (
        <section className="mt-10 border-t border-white/[0.08] pt-8">
          <h2 className="mb-4 text-base font-semibold text-[#F2F3F5]">Recent Projects</h2>
          <div className="divide-y divide-white/[0.07] rounded-lg border border-white/[0.08] bg-[#14161B]">
            {savedProjects.map((proj) => {
              const keptCount = proj.clips.filter((c) => c.keep).length;
              const isCurrent = proj.id === activeProjectId;
              return (
                <div
                  key={proj.id}
                  className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5 transition-colors hover:bg-white/[0.02]"
                >
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => onOpenProject(proj)}
                      className="truncate text-left text-sm font-semibold text-[#F2F3F5] hover:text-[#E8922D]"
                    >
                      {proj.movieTitle}
                      {isCurrent && (
                        <span className="ml-2 text-xs font-normal text-[#E8922D]">Open</span>
                      )}
                    </button>
                    <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[#8B92A1] tabular-nums">
                      <span>{formatTimecode(proj.sourceDurationSec, false)} source</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {keptCount} of {proj.clips.length} clips kept
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{proj.voiceoverUrl ? 'Voice-over attached' : 'No voice-over yet'}</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenProject(proj)}
                      className="rounded-md border border-white/[0.12] px-3 py-1.5 text-xs font-medium text-[#E5E7EB] hover:bg-white/[0.06]"
                    >
                      Open
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete project ${proj.movieTitle}`}
                      onClick={() => onDeleteProject(proj.id)}
                      className="flex h-8 w-8 items-center justify-center rounded text-[#8B92A1] hover:bg-[#F87171]/15 hover:text-[#F87171]"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </main>
  );
}
