import { useEffect, useMemo, useState } from 'react';
import { Copy, Download, Film, Link2, Loader2 } from 'lucide-react';
import type { ExportSettings, ProjectMeta, RenderJobStatus } from '../types.ts';
import { downloadMediaInChunks, type DownloadProgressState } from '../utils/api.ts';
import {
  calculateTimelineLayout,
  formatBytes,
  formatEta,
  formatTimecode,
  generateScriptText,
  generateSrtFromClips,
  generateYoutubeChapters,
} from '../utils/timeline.ts';

interface ExportViewProps {
  project: ProjectMeta;
  renderJob: RenderJobStatus | null;
  onUpdateProject: (patch: Partial<ProjectMeta>) => void;
  onStartRender: () => void;
}

export function ExportView({
  project,
  renderJob,
  onUpdateProject,
  onStartRender,
}: ExportViewProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [downloadState, setDownloadState] = useState<DownloadProgressState | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const layout = useMemo(
    () => calculateTimelineLayout(project.clips, project.sourceDurationSec),
    [project.clips, project.sourceDurationSec]
  );

  const chaptersText = useMemo(
    () => generateYoutubeChapters(project.clips, project.sourceDurationSec),
    [project.clips, project.sourceDurationSec]
  );

  const fullDescription = useMemo(() => {
    const parts = [project.packaging.description.trim()];
    if (chaptersText) {
      parts.push(`\nChapters:\n${chaptersText}`);
    }
    if (project.packaging.disclaimer.trim()) {
      parts.push(`\n${project.packaging.disclaimer.trim()}`);
    }
    return parts.filter(Boolean).join('\n');
  }, [project.packaging.description, project.packaging.disclaimer, chaptersText]);

  const updateSetting = <K extends keyof ExportSettings>(key: K, value: ExportSettings[K]) => {
    onUpdateProject({
      exportSettings: {
        ...project.exportSettings,
        [key]: value,
      },
    });
  };

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      setCopiedKey(null);
    }
  };

  const downloadClientFile = (filename: string, content: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const isRendering = renderJob?.status === 'processing' || renderJob?.status === 'queued';
  const completedOutput = renderJob?.output ?? project.lastRender ?? null;
  const safeSlug = project.movieTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'cutline-recap';
  const isDownloading = downloadState !== null;

  useEffect(() => {
    setPreviewError(null);
    setDownloadError(null);
  }, [completedOutput?.outputUrl]);

  const handleChunkedDownload = async () => {
    if (!completedOutput || isDownloading) return;
    setDownloadError(null);
    setDownloadState({
      progress: 0,
      loadedBytes: 0,
      totalBytes: completedOutput.fileSizeBytes,
      speedBytesPerSec: 0,
      etaSec: null,
    });
    try {
      await downloadMediaInChunks(
        completedOutput.outputUrl,
        `${safeSlug}.mp4`,
        completedOutput.fileSizeBytes,
        (state) => setDownloadState(state)
      );
    } catch (err) {
      setDownloadError(
        err instanceof Error ? err.message : 'Could not download rendered MP4. Try again or copy the link.'
      );
    } finally {
      setDownloadState(null);
    }
  };

  const absoluteVideoUrl = completedOutput
    ? `${window.location.origin}${completedOutput.outputUrl}`
    : '';

  return (
    <main className="mx-auto max-w-[1440px] px-4 py-6 md:px-6">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-[#F2F3F5] md:text-2xl">Stitch & Export MP4</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#8B92A1] tabular-nums">
            <span>{layout.keptItems.length} kept clips</span>
            <span aria-hidden="true">·</span>
            <span>{formatTimecode(layout.stitchedDurationSec, false)} output length</span>
            <span aria-hidden="true">·</span>
            <span>
              {project.voiceoverUrl && project.exportSettings.includeVoiceover
                ? 'Voice-over track included'
                : 'No voice-over audio mixed'}
            </span>
          </p>
        </div>

        <button
          type="button"
          disabled={isRendering || layout.keptItems.length === 0}
          onClick={onStartRender}
          className="rounded-md bg-[#E8922D] px-5 py-2.5 text-sm font-semibold text-[#0D0E11] transition-colors hover:bg-[#F3A343] disabled:opacity-50"
        >
          {isRendering ? 'Rendering MP4...' : completedOutput ? 'Re-Render MP4' : 'Render Stitched MP4'}
        </button>
      </div>

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
        {/* Left: Render output + settings */}
        <div className="flex flex-col gap-5 lg:col-span-7">
          {/* Output / Progress panel */}
          <section className="overflow-hidden rounded-lg border border-white/[0.08] bg-[#14161B]">
            <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-3">
              <h2 className="text-sm font-semibold text-[#F2F3F5]">Rendered Video Output</h2>
              {completedOutput && !isRendering && (
                <span className="font-mono text-xs text-[#6EE7B7] tabular-nums">
                  {formatTimecode(completedOutput.durationSec, false)} · {formatBytes(completedOutput.fileSizeBytes)}
                </span>
              )}
            </div>

            {isRendering && renderJob && (
              <div className="space-y-3 p-6">
                <div className="flex items-center justify-between gap-3 text-sm">
                  <span className="flex items-center gap-2 text-[#F2F3F5]">
                    <Loader2 className="h-4 w-4 animate-spin text-[#E8922D]" />
                    <span>{renderJob.stage}</span>
                  </span>
                  <span className="font-mono text-[#E8922D] tabular-nums">{renderJob.progress}%</span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#0D0E11]">
                  <div
                    className="h-full rounded-full bg-[#E8922D] transition-all duration-300"
                    style={{ width: `${Math.max(4, renderJob.progress)}%` }}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#9BA2B0]">
                  <span>FFmpeg is cutting, normalizing, stitching, and encoding locally on the server.</span>
                  <span className="font-mono text-[#C8CDD6] tabular-nums">
                    {formatEta(renderJob.etaSec)}
                  </span>
                </div>
              </div>
            )}

            {renderJob?.status === 'error' && (
              <div role="alert" className="m-4 rounded-md border border-[#F87171]/35 bg-[#F87171]/10 px-4 py-3 text-sm text-[#FCA5A5]">
                {renderJob.error || 'FFmpeg could not finish rendering.'}
              </div>
            )}

            {!isRendering && completedOutput ? (
              <div className="space-y-4 p-4">
                <div className="relative aspect-video w-full overflow-hidden rounded-md bg-black">
                  <video
                    key={completedOutput.outputUrl}
                    src={completedOutput.outputUrl}
                    controls
                    playsInline
                    preload="metadata"
                    onLoadedMetadata={() => setPreviewError(null)}
                    onError={() =>
                      setPreviewError(
                        'The browser could not play this rendered MP4 preview. You can still download it using the button below, or re-render the project.'
                      )
                    }
                    className="h-full w-full object-contain"
                  />
                  {previewError && (
                    <div
                      role="alert"
                      className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#0D0E11]/92 p-6 text-center text-sm text-[#FCA5A5]"
                    >
                      <p className="max-w-md">{previewError}</p>
                      <button
                        type="button"
                        onClick={handleChunkedDownload}
                        className="rounded-md bg-[#E8922D] px-4 py-2 text-xs font-semibold text-[#0D0E11] hover:bg-[#F3A343]"
                      >
                        Download MP4 Instead
                      </button>
                    </div>
                  )}
                </div>

                {downloadState && (
                  <div className="space-y-2 rounded-md border border-[#E8922D]/30 bg-[#0D0E11] p-3">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="flex items-center gap-2 text-[#F2F3F5]">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E8922D]" />
                        <span className="tabular-nums">
                          Downloading MP4: {downloadState.progress}% · {formatBytes(downloadState.loadedBytes)} / {formatBytes(downloadState.totalBytes)}
                        </span>
                      </span>
                      <span className="font-mono text-[#9BA2B0] tabular-nums">
                        {formatEta(downloadState.etaSec)}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                      <div
                        className="h-full rounded-full bg-[#E8922D] transition-all duration-200"
                        style={{ width: `${Math.max(3, downloadState.progress)}%` }}
                      />
                    </div>
                  </div>
                )}

                {downloadError && (
                  <div role="alert" className="rounded-md border border-[#F87171]/35 bg-[#F87171]/10 px-3.5 py-2.5 text-xs text-[#FCA5A5]">
                    {downloadError}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    disabled={isDownloading}
                    onClick={handleChunkedDownload}
                    className="flex items-center gap-2 rounded-md bg-[#E8922D] px-4 py-2 text-xs font-semibold text-[#0D0E11] transition-colors hover:bg-[#F3A343] disabled:opacity-60"
                  >
                    {isDownloading ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Download className="h-4 w-4" />
                    )}
                    <span>{isDownloading ? `Downloading ${downloadState?.progress ?? 0}%...` : 'Download MP4'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => copyText('video-url', absoluteVideoUrl)}
                    className="flex items-center gap-2 rounded-md border border-white/[0.12] px-3.5 py-2 text-xs font-medium text-[#E5E7EB] hover:bg-white/[0.06]"
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    <span>{copiedKey === 'video-url' ? 'Link Copied' : 'Copy Video URL'}</span>
                  </button>
                  <a
                    href={completedOutput.srtUrl}
                    download={`${safeSlug}.srt`}
                    className="flex items-center gap-2 rounded-md border border-white/[0.12] px-3.5 py-2 text-xs font-medium text-[#E5E7EB] hover:bg-white/[0.06]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Subtitles (.srt)</span>
                  </a>
                  <button
                    type="button"
                    onClick={() =>
                      downloadClientFile(
                        `${safeSlug}-script.txt`,
                        generateScriptText(project.movieTitle, project.clips, project.sourceDurationSec)
                      )
                    }
                    className="flex items-center gap-2 rounded-md border border-white/[0.12] px-3.5 py-2 text-xs font-medium text-[#E5E7EB] hover:bg-white/[0.06]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Script (.txt)</span>
                  </button>
                </div>
              </div>
            ) : !isRendering ? (
              <div className="flex flex-col items-center justify-center gap-3 px-6 py-14 text-center">
                <Film className="h-8 w-8 text-[#5E6573]" />
                <p className="max-w-sm text-sm text-[#9BA2B0]">
                  Configure your export settings below, then click &ldquo;Render Stitched MP4&rdquo; to build the final downloadable video file.
                </p>
              </div>
            ) : null}
          </section>

          {/* Export settings */}
          <section className="rounded-lg border border-white/[0.08] bg-[#14161B] p-5">
            <h2 className="mb-4 text-sm font-semibold text-[#F2F3F5]">Video & Transform Settings</h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="export-res" className="text-xs font-medium text-[#C8CDD6]">
                  Resolution & Format
                </label>
                <select
                  id="export-res"
                  value={project.exportSettings.resolution}
                  onChange={(e) =>
                    updateSetting('resolution', e.target.value as ExportSettings['resolution'])
                  }
                  className="rounded-md border border-white/[0.1] bg-[#0D0E11] px-3 py-2 text-xs text-[#F2F3F5] focus:border-[#E8922D] focus:outline-none"
                >
                  <option value="1280x720">1280×720 HD (16:9)</option>
                  <option value="1920x1080">1920×1080 Full HD (16:9)</option>
                  <option value="720x1280">720×1280 Vertical (9:16 Shorts)</option>
                </select>
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="export-fps" className="text-xs font-medium text-[#C8CDD6]">
                  Frame Rate
                </label>
                <select
                  id="export-fps"
                  value={project.exportSettings.fps}
                  onChange={(e) =>
                    updateSetting('fps', Number.parseInt(e.target.value, 10) === 30 ? 30 : 24)
                  }
                  className="rounded-md border border-white/[0.1] bg-[#0D0E11] px-3 py-2 text-xs text-[#F2F3F5] focus:border-[#E8922D] focus:outline-none"
                >
                  <option value={24}>24 fps (Cinema)</option>
                  <option value={30}>30 fps (YouTube)</option>
                </select>
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="export-trans" className="text-xs font-medium text-[#C8CDD6]">
                  Clip Transitions
                </label>
                <select
                  id="export-trans"
                  value={project.exportSettings.transition}
                  onChange={(e) =>
                    updateSetting('transition', e.target.value as ExportSettings['transition'])
                  }
                  className="rounded-md border border-white/[0.1] bg-[#0D0E11] px-3 py-2 text-xs text-[#F2F3F5] focus:border-[#E8922D] focus:outline-none"
                >
                  <option value="fade_black">Quick Fade to Black</option>
                  <option value="hard_cut">Hard Cut</option>
                </select>
              </div>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-3 border-t border-white/[0.08] pt-4 sm:grid-cols-2">
              <label className="flex cursor-pointer items-center gap-2.5 text-xs text-[#D1D5DB]">
                <input
                  type="checkbox"
                  checked={project.exportSettings.burnSubtitles}
                  onChange={(e) => updateSetting('burnSubtitles', e.target.checked)}
                  className="h-4 w-4 rounded accent-[#E8922D]"
                />
                <span>Burn-in narration subtitles onto MP4 (optional, off by default)</span>
              </label>

              <label className="flex cursor-pointer items-center gap-2.5 text-xs text-[#D1D5DB]">
                <input
                  type="checkbox"
                  disabled={!project.voiceoverUrl}
                  checked={Boolean(project.voiceoverUrl && project.exportSettings.includeVoiceover)}
                  onChange={(e) => updateSetting('includeVoiceover', e.target.checked)}
                  className="h-4 w-4 rounded accent-[#E8922D] disabled:opacity-40"
                />
                <span className={!project.voiceoverUrl ? 'text-[#6B7280]' : ''}>
                  Mix recorded/uploaded voice-over
                </span>
              </label>

              <label className="flex cursor-pointer items-center gap-2.5 text-xs text-[#D1D5DB]">
                <input
                  type="checkbox"
                  checked={project.exportSettings.cinemaGrade}
                  onChange={(e) => updateSetting('cinemaGrade', e.target.checked)}
                  className="h-4 w-4 rounded accent-[#E8922D]"
                />
                <span>Subtle cinema contrast grade</span>
              </label>

              <label className="flex cursor-pointer items-center gap-2.5 text-xs text-[#D1D5DB]">
                <input
                  type="checkbox"
                  checked={project.exportSettings.subtleZoom}
                  onChange={(e) => updateSetting('subtleZoom', e.target.checked)}
                  className="h-4 w-4 rounded accent-[#E8922D]"
                />
                <span>Subtle 6% crop zoom (transform)</span>
              </label>

              <label className="flex cursor-pointer items-center gap-2.5 text-xs text-[#D1D5DB]">
                <input
                  type="checkbox"
                  checked={project.exportSettings.mirrorHorizontal}
                  onChange={(e) => updateSetting('mirrorHorizontal', e.target.checked)}
                  className="h-4 w-4 rounded accent-[#E8922D]"
                />
                <span>Mirror horizontally (optional flip)</span>
              </label>
            </div>
          </section>
        </div>

        {/* Right: YouTube Packaging */}
        <aside className="flex flex-col gap-5 rounded-lg border border-white/[0.08] bg-[#14161B] p-5 lg:col-span-5">
          <h2 className="text-sm font-semibold text-[#F2F3F5]">YouTube Upload Packaging</h2>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label htmlFor="yt-title" className="text-xs font-medium text-[#C8CDD6]">
                Video Title
              </label>
              <button
                type="button"
                onClick={() => copyText('title', project.packaging.selectedTitle)}
                className="flex items-center gap-1 text-xs text-[#E8922D] hover:underline"
              >
                <Copy className="h-3 w-3" />
                <span>{copiedKey === 'title' ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <input
              id="yt-title"
              type="text"
              value={project.packaging.selectedTitle}
              onChange={(e) =>
                onUpdateProject({
                  packaging: { ...project.packaging, selectedTitle: e.target.value },
                })
              }
              className="w-full rounded-md border border-white/[0.1] bg-[#0D0E11] px-3 py-2 text-sm text-[#F2F3F5] focus:border-[#E8922D] focus:outline-none"
            />

            {project.packaging.titleOptions.length > 1 && (
              <div className="flex flex-col gap-1 pt-1">
                {project.packaging.titleOptions.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() =>
                      onUpdateProject({
                        packaging: { ...project.packaging, selectedTitle: opt },
                      })
                    }
                    className={`rounded border px-2.5 py-1.5 text-left text-xs transition-colors ${
                      project.packaging.selectedTitle === opt
                        ? 'border-[#E8922D]/60 bg-[#221A10] text-[#F2F3F5]'
                        : 'border-white/[0.06] bg-[#0D0E11] text-[#9BA2B0] hover:text-[#F2F3F5]'
                    }`}
                  >
                    {opt}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-2 border-t border-white/[0.08] pt-4">
            <div className="flex items-center justify-between">
              <label htmlFor="yt-desc" className="text-xs font-medium text-[#C8CDD6]">
                Description & Auto Chapters
              </label>
              <button
                type="button"
                onClick={() => copyText('desc', fullDescription)}
                className="flex items-center gap-1 text-xs text-[#E8922D] hover:underline"
              >
                <Copy className="h-3 w-3" />
                <span>{copiedKey === 'desc' ? 'Copied' : 'Copy All'}</span>
              </button>
            </div>
            <textarea
              id="yt-desc"
              rows={3}
              value={project.packaging.description}
              onChange={(e) =>
                onUpdateProject({
                  packaging: { ...project.packaging, description: e.target.value },
                })
              }
              className="w-full rounded-md border border-white/[0.1] bg-[#0D0E11] px-3 py-2 text-xs leading-relaxed text-[#E5E7EB] focus:border-[#E8922D] focus:outline-none"
            />
            {chaptersText && (
              <pre className="whitespace-pre-wrap rounded-md border border-white/[0.06] bg-[#0D0E11] p-3 font-mono text-xs leading-relaxed text-[#9BA2B0] tabular-nums">
                {chaptersText}
              </pre>
            )}
          </div>

          <div className="space-y-2 border-t border-white/[0.08] pt-4">
            <button
              type="button"
              onClick={() =>
                downloadClientFile(
                  `${safeSlug}-captions.srt`,
                  generateSrtFromClips(project.clips, project.sourceDurationSec)
                )
              }
              className="flex w-full items-center justify-center gap-2 rounded-md border border-white/[0.12] px-3 py-2 text-xs font-medium text-[#E5E7EB] hover:bg-white/[0.06]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export Stitched Subtitles (.srt)</span>
            </button>
          </div>
        </aside>
      </div>
    </main>
  );
}
