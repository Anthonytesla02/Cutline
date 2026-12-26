import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Film,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { BeatCategory, ProjectMeta, RenderJobStatus, SceneClip } from '../types.ts';
import {
  calculateTimelineLayout,
  clampClipBounds,
  formatEta,
  formatTimecode,
  moveClip,
  splitClipAt,
} from '../utils/timeline.ts';
import { VideoMonitor } from './VideoMonitor.tsx';

interface StoryBeatsViewProps {
  project: ProjectMeta;
  isAnalyzing: boolean;
  aiElapsedSec: number;
  isDetecting: boolean;
  detectJob: RenderJobStatus | null;
  actionError: string | null;
  actionNotice: string | null;
  onUpdateProject: (patch: Partial<ProjectMeta>) => void;
  onRunAiAnalysis: () => void;
  onRedetectScenes: (threshold: number) => void;
  onGoToVoiceover: () => void;
}

const CATEGORIES: BeatCategory[] = [
  'Hook',
  'Setup',
  'Inciting Incident',
  'Rising Tension',
  'Turning Point',
  'Climax',
  'Resolution',
  'Action Set-Piece',
  'Plot Twist',
  'Final Showdown',
  'Ragebait',
  'Dumb Decision',
  'Red Flag',
  'Instant Karma',
  'Scene',
];

export function StoryBeatsView({
  project,
  isAnalyzing,
  aiElapsedSec,
  isDetecting,
  detectJob,
  actionError,
  actionNotice,
  onUpdateProject,
  onRunAiAnalysis,
  onRedetectScenes,
  onGoToVoiceover,
}: StoryBeatsViewProps) {
  const [selectedClipId, setSelectedClipId] = useState<string | null>(
    project.clips[0]?.id ?? null
  );
  const [previewMode, setPreviewMode] = useState<'source' | 'recap'>('recap');
  const [filter, setFilter] = useState<'all' | 'kept' | 'skipped'>('all');
  const [threshold, setThreshold] = useState(0.28);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [seekRequest, setSeekRequest] = useState<{ timeSec: number; token: number } | null>(null);

  const layout = useMemo(
    () => calculateTimelineLayout(project.clips, project.sourceDurationSec),
    [project.clips, project.sourceDurationSec]
  );

  const visibleItems = useMemo(() => {
    if (filter === 'kept') return layout.items.filter((i) => i.clip.keep);
    if (filter === 'skipped') return layout.items.filter((i) => !i.clip.keep);
    return layout.items;
  }, [layout.items, filter]);

  const updateClip = (clipId: string, patch: Partial<SceneClip>) => {
    const next = project.clips.map((c) => {
      if (c.id !== clipId) return c;
      const merged = { ...c, ...patch };
      const bounded = clampClipBounds(
        merged.startSec,
        merged.endSec,
        project.sourceDurationSec
      );
      return { ...merged, ...bounded };
    });
    onUpdateProject({ clips: next });
  };

  const handleMove = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= project.clips.length) return;
    onUpdateProject({ clips: moveClip(project.clips, index, target) });
  };

  const handleDelete = (clipId: string) => {
    onUpdateProject({ clips: project.clips.filter((c) => c.id !== clipId) });
    if (selectedClipId === clipId) {
      setSelectedClipId(null);
    }
  };

  const handleAddClip = () => {
    const start = Math.max(0, Math.min(project.sourceDurationSec - 5, playheadSec));
    const end = Math.min(project.sourceDurationSec, start + 6);
    const id = `clip-${Date.now().toString(36)}`;
    const newClip: SceneClip = {
      id,
      title: `Custom Clip ${project.clips.length + 1}`,
      category: 'Scene',
      startSec: Number(start.toFixed(1)),
      endSec: Number(end.toFixed(1)),
      summary: '',
      voiceoverLine: '',
      keep: true,
    };
    onUpdateProject({ clips: [...project.clips, newClip] });
    setSelectedClipId(id);
    setSeekRequest({ timeSec: start, token: Date.now() });
  };

  const handleSplit = (clipId: string, timeSec: number) => {
    const updated = splitClipAt(project.clips, clipId, timeSec);
    if (updated !== project.clips) {
      onUpdateProject({ clips: updated });
    }
  };

  const jumpToClip = (clip: SceneClip) => {
    setSelectedClipId(clip.id);
    setSeekRequest({ timeSec: clip.startSec, token: Date.now() });
  };

  const pctKept = Math.round(layout.compressionRatio * 100);

  return (
    <main className="mx-auto max-w-[1440px] px-4 py-6 md:px-6">
      {/* Header row */}
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-[#F2F3F5] md:text-2xl">{project.movieTitle}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#8B92A1] tabular-nums">
            <span>{formatTimecode(project.sourceDurationSec, false)} source</span>
            <span aria-hidden="true">·</span>
            <span>
              {formatTimecode(layout.stitchedDurationSec, false)} stitched ({pctKept}%)
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {layout.keptItems.length} of {project.clips.length} clips kept
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {layout.totalWords} words (~{formatTimecode(layout.estVoiceoverSec, false)} read)
            </span>
          </p>
        </div>
        <button
          type="button"
          onClick={onGoToVoiceover}
          disabled={layout.keptItems.length === 0}
          className="rounded-md border border-white/[0.14] px-4 py-2 text-xs font-medium text-[#F2F3F5] transition-colors hover:bg-white/[0.06] disabled:opacity-40"
        >
          Continue to Voice-Over
        </button>
      </div>

      {actionError && (
        <div role="alert" className="mb-5 rounded-md border border-[#F87171]/35 bg-[#F87171]/10 px-4 py-3 text-sm text-[#FCA5A5]">
          {actionError}
        </div>
      )}
      {actionNotice && (
        <div role="status" className="mb-5 rounded-md border border-[#34D399]/35 bg-[#34D399]/10 px-4 py-3 text-sm text-[#6EE7B7]">
          {actionNotice}
        </div>
      )}

      {/* Main split: Video Monitor + Analyzer Control Rail */}
      <div className="grid grid-cols-1 items-stretch gap-5 lg:grid-cols-12">
        <div className="lg:col-span-8">
          <VideoMonitor
            sourceUrl={project.sourceUrl}
            sourceDurationSec={project.sourceDurationSec}
            clips={project.clips}
            selectedClipId={selectedClipId}
            previewMode={previewMode}
            showCaptions={false}
            onChangePreviewMode={setPreviewMode}
            onSelectClip={setSelectedClipId}
            onTimeUpdate={(srcTime) => setPlayheadSec(srcTime)}
            onSetIn={(clipId, t) => updateClip(clipId, { startSec: t })}
            onSetOut={(clipId, t) => updateClip(clipId, { endSec: t })}
            onSplitAtPlayhead={handleSplit}
            seekRequest={seekRequest}
          />
        </div>

        <aside className="flex flex-col justify-between gap-5 rounded-lg border border-white/[0.08] bg-[#14161B] p-5 lg:col-span-4">
          <div className="space-y-5">
            <div>
              <h2 className="text-sm font-semibold text-[#F2F3F5]">Analyze & Order Story Beats</h2>
              <p className="mt-1 text-xs leading-relaxed text-[#8B92A1]">
                Use Gemini AI to pick key plot moments, reorder the hook, and draft voice-over lines sized to each clip.
              </p>
              <button
                type="button"
                disabled={isAnalyzing || isDetecting}
                onClick={onRunAiAnalysis}
                className="mt-3 flex w-full items-center justify-center gap-2 rounded-md bg-[#E8922D] px-4 py-2.5 text-sm font-semibold text-[#0D0E11] transition-colors hover:bg-[#F3A343] disabled:opacity-60"
              >
                {isAnalyzing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                <span>{isAnalyzing ? `Analyzing (${formatTimecode(aiElapsedSec, false)})...` : 'AI Summarize & Script'}</span>
              </button>
              {isAnalyzing && (
                <p className="mt-1.5 text-center text-[11px] text-[#9BA2B0]">
                  Sending keyframes and transcript to Gemini · Usually 10–25 seconds
                </p>
              )}
            </div>

            <div className="border-t border-white/[0.08] pt-4">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="scene-threshold" className="text-xs font-medium text-[#C8CDD6]">
                  Local Scene Detection (Free)
                </label>
                <span className="font-mono text-xs text-[#9BA2B0] tabular-nums">
                  {threshold.toFixed(2)}
                </span>
              </div>
              <input
                id="scene-threshold"
                type="range"
                className="studio-slider mt-2 w-full"
                min={0.1}
                max={0.75}
                step={0.02}
                value={threshold}
                onChange={(e) => setThreshold(Number.parseFloat(e.target.value))}
              />
              <button
                type="button"
                disabled={isDetecting || isAnalyzing}
                onClick={() => onRedetectScenes(threshold)}
                className="mt-3 flex w-full items-center justify-center gap-2 rounded-md border border-white/[0.12] px-4 py-2 text-xs font-medium text-[#E5E7EB] transition-colors hover:bg-white/[0.06] disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isDetecting ? 'animate-spin' : ''}`} />
                <span>{isDetecting ? `Scanning (${detectJob?.progress ?? 0}%)...` : 'Re-Detect Scenes with FFmpeg'}</span>
              </button>
              {isDetecting && detectJob && (
                <div className="mt-2.5 space-y-1.5">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#0D0E11]">
                    <div
                      className="h-full rounded-full bg-[#E8922D] transition-all duration-300"
                      style={{ width: `${Math.max(4, detectJob.progress)}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[#9BA2B0]">
                    <span className="truncate">{detectJob.stage}</span>
                    <span className="whitespace-nowrap font-mono tabular-nums">
                      {formatEta(detectJob.etaSec)}
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div className="border-t border-white/[0.08] pt-4">
              <div className="flex items-center justify-between text-xs text-[#9BA2B0]">
                <span>Summary Compression</span>
                <span className="font-mono text-[#F2F3F5] tabular-nums">
                  {formatTimecode(layout.stitchedDurationSec, false)} / {formatTimecode(project.sourceDurationSec, false)}
                </span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#0D0E11]">
                <div
                  className="h-full rounded-full bg-[#E8922D] transition-all duration-200"
                  style={{ width: `${Math.min(100, pctKept)}%` }}
                />
              </div>
              <p className="mt-2 text-xs text-[#7E8594]">
                Narration pacing compares {layout.totalWords} words against {formatTimecode(layout.stitchedDurationSec, false)} of video.
                {layout.estVoiceoverSec > layout.stitchedDurationSec + 3 &&
                  ' Script is slightly longer than kept footage — trim lines or extend clips.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 border-t border-white/[0.08] pt-4">
            <button
              type="button"
              onClick={handleAddClip}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-md border border-white/[0.12] px-3 py-2 text-xs font-medium text-[#E5E7EB] hover:bg-white/[0.06]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Clip at {formatTimecode(playheadSec, false)}</span>
            </button>
          </div>
        </aside>
      </div>

      {/* Visual proportional stitched timeline strip */}
      <section className="mt-6 rounded-lg border border-white/[0.08] bg-[#14161B] p-4">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs font-semibold text-[#C8CDD6]">
            Stitched Sequence ({layout.keptItems.length} clips · {formatTimecode(layout.stitchedDurationSec, false)})
          </h2>
          <span className="text-xs text-[#7E8594]">Click any segment to jump to it</span>
        </div>

        {layout.keptItems.length === 0 ? (
          <div className="rounded-md bg-[#0D0E11] px-4 py-6 text-center text-xs text-[#8B92A1]">
            No clips are currently kept. Toggle &ldquo;Keep&rdquo; on at least one scene below to assemble your recap.
          </div>
        ) : (
          <div className="flex w-full gap-1 overflow-x-auto pb-1">
            {layout.keptItems.map((item) => {
              const weight = Math.max(8, (item.durationSec / Math.max(1, layout.stitchedDurationSec)) * 100);
              const isSelected = item.clip.id === selectedClipId;
              return (
                <button
                  key={item.clip.id}
                  type="button"
                  onClick={() => jumpToClip(item.clip)}
                  style={{ flex: `${weight} 0 84px` }}
                  className={`group flex min-w-[84px] flex-col overflow-hidden rounded border text-left transition-colors ${
                    isSelected
                      ? 'border-[#E8922D] bg-[#221A10]'
                      : 'border-white/[0.1] bg-[#0D0E11] hover:border-white/[0.25]'
                  }`}
                >
                  <div className="truncate px-2 py-1 text-xs font-medium text-[#F2F3F5]">
                    {String(item.keptIndex + 1).padStart(2, '0')}. {item.clip.title}
                  </div>
                  <div className="flex items-center justify-between border-t border-white/[0.06] px-2 py-1 font-mono text-[11px] text-[#8B92A1] tabular-nums">
                    <span>{formatTimecode(item.outStartSec, false)}</span>
                    <span>{item.durationSec.toFixed(1)}s</span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Ordered Story Beats List */}
      <section className="mt-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-[#F2F3F5]">Scene List & Narration</h2>
          <div role="tablist" aria-label="Filter story beats" className="flex items-center gap-1 rounded-md bg-[#14161B] p-0.5">
            {(['all', 'kept', 'skipped'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={filter === tab}
                onClick={() => setFilter(tab)}
                className={`rounded px-3 py-1 text-xs font-medium capitalize transition-colors ${
                  filter === tab
                    ? 'bg-[#252932] text-[#F2F3F5]'
                    : 'text-[#8B92A1] hover:text-[#F2F3F5]'
                }`}
              >
                {tab} (
                {tab === 'all'
                  ? layout.items.length
                  : tab === 'kept'
                    ? layout.keptItems.length
                    : layout.items.length - layout.keptItems.length}
                )
              </button>
            ))}
          </div>
        </div>

        {visibleItems.length === 0 ? (
          <div className="rounded-lg border border-white/[0.08] bg-[#14161B] px-6 py-10 text-center text-sm text-[#8B92A1]">
            No clips match this filter. Switch to &ldquo;All&rdquo; or run scene detection.
          </div>
        ) : (
          <div className="space-y-3">
            {visibleItems.map((item) => {
              const { clip, index, durationSec, estReadSec, wordCount } = item;
              const isSelected = clip.id === selectedClipId;
              const pacingWarning = clip.keep && estReadSec > durationSec + 1.5;

              return (
                <article
                  key={clip.id}
                  className={`grid grid-cols-1 gap-4 rounded-lg border p-4 transition-colors md:grid-cols-[176px_1fr] ${
                    isSelected
                      ? 'border-[#E8922D]/60 bg-[#17181E]'
                      : clip.keep
                        ? 'border-white/[0.08] bg-[#14161B]'
                        : 'border-white/[0.05] bg-[#111216] opacity-70'
                  }`}
                >
                  {/* Thumbnail */}
                  <button
                    type="button"
                    onClick={() => jumpToClip(clip)}
                    className="group relative aspect-video w-full overflow-hidden rounded-md bg-[#0D0E11] text-left"
                  >
                    {clip.thumbnailUrl ? (
                      <img
                        src={clip.thumbnailUrl}
                        alt={`Thumbnail for ${clip.title}`}
                        className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-[#5E6573]">
                        <Film className="h-6 w-6" />
                      </div>
                    )}
                    <span className="absolute bottom-1.5 right-1.5 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[11px] text-white tabular-nums">
                      {durationSec.toFixed(1)}s
                    </span>
                  </button>

                  {/* Editable beat details */}
                  <div className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-1 flex-wrap items-center gap-2">
                        <span className="font-mono text-xs text-[#E8922D] tabular-nums">
                          {clip.keep
                            ? String(item.keptIndex + 1).padStart(2, '0')
                            : '--'}
                        </span>
                        <input
                          type="text"
                          aria-label={`Title for scene ${index + 1}`}
                          value={clip.title}
                          onChange={(e) => updateClip(clip.id, { title: e.target.value })}
                          className="min-w-[160px] flex-1 rounded border border-transparent bg-transparent px-1.5 py-0.5 text-sm font-semibold text-[#F2F3F5] hover:border-white/[0.1] focus:border-[#E8922D] focus:bg-[#0D0E11] focus:outline-none"
                        />
                        <select
                          aria-label={`Story category for ${clip.title}`}
                          value={clip.category}
                          onChange={(e) =>
                            updateClip(clip.id, { category: e.target.value as BeatCategory })
                          }
                          className="rounded border border-white/[0.1] bg-[#0D0E11] px-2 py-1 text-xs text-[#C8CDD6] focus:border-[#E8922D] focus:outline-none"
                        >
                          {CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => updateClip(clip.id, { keep: !clip.keep })}
                          className={`flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                            clip.keep
                              ? 'bg-[#34D399]/15 text-[#6EE7B7] hover:bg-[#34D399]/25'
                              : 'bg-white/[0.06] text-[#9BA2B0] hover:bg-white/[0.12]'
                          }`}
                        >
                          <Check className="h-3.5 w-3.5" />
                          <span>{clip.keep ? 'Keep' : 'Skipped'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={index === 0}
                          aria-label={`Move ${clip.title} earlier`}
                          onClick={() => handleMove(index, -1)}
                          className="flex h-7 w-7 items-center justify-center rounded text-[#9BA2B0] hover:bg-white/[0.06] hover:text-white disabled:opacity-30"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={index === project.clips.length - 1}
                          aria-label={`Move ${clip.title} later`}
                          onClick={() => handleMove(index, 1)}
                          className="flex h-7 w-7 items-center justify-center rounded text-[#9BA2B0] hover:bg-white/[0.06] hover:text-white disabled:opacity-30"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${clip.title}`}
                          onClick={() => handleDelete(clip.id)}
                          className="flex h-7 w-7 items-center justify-center rounded text-[#9BA2B0] hover:bg-[#F87171]/15 hover:text-[#F87171]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Timing controls */}
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[#9BA2B0]">
                      <label className="flex items-center gap-1.5">
                        <span>Start</span>
                        <input
                          type="number"
                          step="0.5"
                          min={0}
                          max={project.sourceDurationSec}
                          value={clip.startSec}
                          onChange={(e) =>
                            updateClip(clip.id, {
                              startSec: Number.parseFloat(e.target.value) || 0,
                            })
                          }
                          className="w-20 rounded border border-white/[0.1] bg-[#0D0E11] px-2 py-1 font-mono text-xs text-[#F2F3F5] tabular-nums focus:border-[#E8922D] focus:outline-none"
                        />
                      </label>
                      <label className="flex items-center gap-1.5">
                        <span>End</span>
                        <input
                          type="number"
                          step="0.5"
                          min={0}
                          max={project.sourceDurationSec}
                          value={clip.endSec}
                          onChange={(e) =>
                            updateClip(clip.id, {
                              endSec: Number.parseFloat(e.target.value) || 0,
                            })
                          }
                          className="w-20 rounded border border-white/[0.1] bg-[#0D0E11] px-2 py-1 font-mono text-xs text-[#F2F3F5] tabular-nums focus:border-[#E8922D] focus:outline-none"
                        />
                      </label>
                      <span className="font-mono text-[#7E8594] tabular-nums">
                        {formatTimecode(clip.startSec)} – {formatTimecode(clip.endSec)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className={`tabular-nums ${pacingWarning ? 'text-[#F59E0B]' : 'text-[#7E8594]'}`}>
                        {wordCount} words · ~{estReadSec.toFixed(1)}s read
                      </span>
                    </div>

                    {/* Narration text */}
                    <textarea
                      rows={2}
                      aria-label={`Voice-over narration for ${clip.title}`}
                      value={clip.voiceoverLine}
                      onChange={(e) => updateClip(clip.id, { voiceoverLine: e.target.value })}
                      placeholder="Write the voice-over narration you will read over this clip..."
                      className="w-full rounded-md border border-white/[0.08] bg-[#0D0E11] px-3 py-2 text-sm leading-relaxed text-[#E5E7EB] placeholder:text-[#5E6573] focus:border-[#E8922D] focus:outline-none"
                    />
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </main>
  );
}
