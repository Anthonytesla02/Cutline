import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  Scissors,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { SceneClip, TimelineItem } from '../types.ts';
import { calculateTimelineLayout, formatTimecode } from '../utils/timeline.ts';

interface VideoMonitorProps {
  sourceUrl: string;
  sourceDurationSec: number;
  clips: SceneClip[];
  selectedClipId: string | null;
  previewMode: 'source' | 'recap';
  showCaptions?: boolean;
  externalVolume?: number; // 0..1
  voiceoverAudioUrl?: string;
  voiceoverVolume?: number;
  onChangePreviewMode: (mode: 'source' | 'recap') => void;
  onSelectClip: (clipId: string) => void;
  onTimeUpdate?: (sourceTimeSec: number, stitchedTimeSec: number) => void;
  onSetIn?: (clipId: string, timeSec: number) => void;
  onSetOut?: (clipId: string, timeSec: number) => void;
  onSplitAtPlayhead?: (clipId: string, timeSec: number) => void;
  seekRequest?: { timeSec: number; token: number } | null;
  compact?: boolean;
}

export function VideoMonitor({
  sourceUrl,
  sourceDurationSec,
  clips,
  selectedClipId,
  previewMode,
  externalVolume = 1,
  voiceoverAudioUrl,
  voiceoverVolume = 1,
  onChangePreviewMode,
  onSelectClip,
  onTimeUpdate,
  onSetIn,
  onSetOut,
  onSplitAtPlayhead,
  seekRequest,
  compact = false,
}: VideoMonitorProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const voRef = useRef<HTMLAudioElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [sourceTime, setSourceTime] = useState(0);
  const [recapCursorIndex, setRecapCursorIndex] = useState(0);
  const [videoError, setVideoError] = useState<string | null>(null);

  const layout = useMemo(
    () => calculateTimelineLayout(clips, sourceDurationSec),
    [clips, sourceDurationSec]
  );

  const activeKeptItem: TimelineItem | null = useMemo(() => {
    if (previewMode === 'recap') {
      if (layout.keptItems.length === 0) return null;
      return layout.keptItems[Math.min(recapCursorIndex, layout.keptItems.length - 1)];
    }
    return layout.items.find((i) => i.clip.id === selectedClipId) ?? layout.keptItems[0] ?? null;
  }, [previewMode, layout, recapCursorIndex, selectedClipId]);

  const stitchedTimeSec = useMemo(() => {
    if (!activeKeptItem || activeKeptItem.keptIndex === -1) return 0;
    const offset = Math.max(
      0,
      Math.min(activeKeptItem.durationSec, sourceTime - activeKeptItem.clip.startSec)
    );
    return Number((activeKeptItem.outStartSec + offset).toFixed(2));
  }, [activeKeptItem, sourceTime]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.volume = Math.min(1, Math.max(0, externalVolume));
    }
  }, [externalVolume]);

  useEffect(() => {
    setVideoError(null);
  }, [sourceUrl]);

  useEffect(() => {
    if (voRef.current) {
      voRef.current.volume = Math.min(1, Math.max(0, voiceoverVolume));
    }
  }, [voiceoverVolume]);

  // Honor explicit seek requests from timeline or clip cards
  useEffect(() => {
    if (!seekRequest || !videoRef.current) return;
    const target = Math.max(0, Math.min(sourceDurationSec || 0, seekRequest.timeSec));
    videoRef.current.currentTime = target;
    setSourceTime(target);

    if (previewMode === 'recap') {
      const idx = layout.keptItems.findIndex(
        (i) => target >= i.clip.startSec - 0.1 && target <= i.clip.endSec + 0.1
      );
      if (idx !== -1) setRecapCursorIndex(idx);
    }
  }, [seekRequest, sourceDurationSec, previewMode, layout.keptItems]);

  // Reset recap cursor if kept clips shrink
  useEffect(() => {
    if (recapCursorIndex >= layout.keptItems.length && layout.keptItems.length > 0) {
      setRecapCursorIndex(0);
    }
  }, [layout.keptItems.length, recapCursorIndex]);

  const syncVoToStitched = (targetStitched: number) => {
    if (!voRef.current || !voiceoverAudioUrl || previewMode !== 'recap') return;
    const audioDur = voRef.current.duration;
    if (Number.isFinite(audioDur) && targetStitched <= audioDur) {
      voRef.current.currentTime = targetStitched;
    }
  };

  const handleTimeUpdate = () => {
    const el = videoRef.current;
    if (!el) return;
    const t = el.currentTime;
    setSourceTime(t);

    if (previewMode === 'recap' && layout.keptItems.length > 0) {
      const curItem = layout.keptItems[Math.min(recapCursorIndex, layout.keptItems.length - 1)];
      if (curItem && t >= curItem.clip.endSec - 0.08 && !el.paused) {
        const nextIdx = recapCursorIndex + 1;
        if (nextIdx < layout.keptItems.length) {
          const nextItem = layout.keptItems[nextIdx];
          setRecapCursorIndex(nextIdx);
          el.currentTime = nextItem.clip.startSec;
          onSelectClip(nextItem.clip.id);
          onTimeUpdate?.(nextItem.clip.startSec, nextItem.outStartSec);
          return;
        } else {
          // Reached end of stitched recap
          el.pause();
          voRef.current?.pause();
          setIsPlaying(false);
          setRecapCursorIndex(0);
          el.currentTime = layout.keptItems[0].clip.startSec;
          return;
        }
      }
      const curStitched = curItem
        ? curItem.outStartSec + Math.max(0, Math.min(curItem.durationSec, t - curItem.clip.startSec))
        : 0;
      onTimeUpdate?.(t, curStitched);
    } else {
      onTimeUpdate?.(t, stitchedTimeSec);
    }
  };

  const togglePlay = async () => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      if (previewMode === 'recap' && layout.keptItems.length > 0) {
        const curItem = layout.keptItems[Math.min(recapCursorIndex, layout.keptItems.length - 1)];
        if (curItem && (el.currentTime < curItem.clip.startSec || el.currentTime >= curItem.clip.endSec - 0.2)) {
          el.currentTime = curItem.clip.startSec;
          onSelectClip(curItem.clip.id);
        }
        syncVoToStitched(curItem ? curItem.outStartSec : 0);
        voRef.current?.play().catch(() => {});
      }
      try {
        await el.play();
        setIsPlaying(true);
      } catch {
        setIsPlaying(false);
      }
    } else {
      el.pause();
      voRef.current?.pause();
      setIsPlaying(false);
    }
  };

  const jumpClip = (delta: -1 | 1) => {
    const el = videoRef.current;
    if (!el || layout.keptItems.length === 0) return;
    const nextIdx = Math.max(0, Math.min(layout.keptItems.length - 1, recapCursorIndex + delta));
    const item = layout.keptItems[nextIdx];
    setRecapCursorIndex(nextIdx);
    el.currentTime = item.clip.startSec;
    setSourceTime(item.clip.startSec);
    onSelectClip(item.clip.id);
    if (previewMode === 'recap') {
      syncVoToStitched(item.outStartSec);
    }
  };

  const stepSeconds = (delta: number) => {
    const el = videoRef.current;
    if (!el) return;
    const target = Math.max(0, Math.min(sourceDurationSec || 0, el.currentTime + delta));
    el.currentTime = target;
    setSourceTime(target);
  };

  const handleScrub = (val: number) => {
    const el = videoRef.current;
    if (!el) return;
    if (previewMode === 'recap' && layout.keptItems.length > 0) {
      const targetItem =
        layout.keptItems.find((i) => val >= i.outStartSec && val <= i.outEndSec) ??
        layout.keptItems[layout.keptItems.length - 1];
      const idx = targetItem.keptIndex;
      const offset = Math.max(0, val - targetItem.outStartSec);
      const srcTarget = Math.min(targetItem.clip.endSec, targetItem.clip.startSec + offset);
      setRecapCursorIndex(idx);
      el.currentTime = srcTarget;
      setSourceTime(srcTarget);
      onSelectClip(targetItem.clip.id);
      syncVoToStitched(val);
    } else {
      el.currentTime = val;
      setSourceTime(val);
    }
  };

  const switchMode = (mode: 'source' | 'recap') => {
    onChangePreviewMode(mode);
    voRef.current?.pause();
    if (mode === 'recap' && layout.keptItems.length > 0 && videoRef.current) {
      const first = layout.keptItems[0];
      setRecapCursorIndex(0);
      videoRef.current.currentTime = first.clip.startSec;
      setSourceTime(first.clip.startSec);
      onSelectClip(first.clip.id);
    }
  };

  const maxScrub = previewMode === 'recap' ? Math.max(0.1, layout.stitchedDurationSec) : Math.max(0.1, sourceDurationSec);
  const currentScrub = previewMode === 'recap' ? stitchedTimeSec : sourceTime;

  return (
    <div className="flex flex-col overflow-hidden rounded-lg border border-white/[0.08] bg-[#14161B]">
      {/* Mode bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] px-3 py-2">
        <div role="tablist" aria-label="Preview mode" className="flex items-center gap-1 rounded-md bg-[#0D0E11] p-0.5">
          <button
            type="button"
            role="tab"
            aria-selected={previewMode === 'source'}
            onClick={() => switchMode('source')}
            className={`whitespace-nowrap rounded px-3 py-1 text-xs font-medium transition-colors ${
              previewMode === 'source'
                ? 'bg-[#1C1F26] text-[#F2F3F5]'
                : 'text-[#8B92A1] hover:text-[#F2F3F5]'
            }`}
          >
            Full Source
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={previewMode === 'recap'}
            onClick={() => switchMode('recap')}
            className={`whitespace-nowrap rounded px-3 py-1 text-xs font-medium transition-colors ${
              previewMode === 'recap'
                ? 'bg-[#E8922D] text-[#0D0E11]'
                : 'text-[#8B92A1] hover:text-[#F2F3F5]'
            }`}
          >
            Stitched Recap ({layout.keptItems.length})
          </button>
        </div>

        {activeKeptItem && (
          <span className="hidden min-w-0 flex-1 truncate px-2 text-center text-xs text-[#C8CDD6] sm:inline">
            <span className="font-mono text-[#E8922D] tabular-nums">
              {previewMode === 'recap'
                ? `${String(activeKeptItem.keptIndex + 1).padStart(2, '0')} · `
                : ''}
            </span>
            {activeKeptItem.clip.title}
          </span>
        )}

        <span className="whitespace-nowrap font-mono text-xs text-[#9BA2B0] tabular-nums">
          {formatTimecode(currentScrub)} / {formatTimecode(maxScrub)}
        </span>
      </div>

      {/* Video canvas */}
      <div className="relative aspect-video w-full bg-black">
        <video
          ref={videoRef}
          src={sourceUrl}
          muted={isMuted}
          playsInline
          preload="metadata"
          onTimeUpdate={handleTimeUpdate}
          onPlay={() => setIsPlaying(true)}
          onPause={() => {
            setIsPlaying(false);
            voRef.current?.pause();
          }}
          onError={() => setVideoError('Could not play source video in this browser.')}
          onClick={togglePlay}
          className="h-full w-full cursor-pointer object-contain"
        />

        {voiceoverAudioUrl && <audio ref={voRef} src={voiceoverAudioUrl} preload="metadata" />}

        {videoError && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#0D0E11]/90 p-6 text-center text-sm text-[#F87171]">
            {videoError}
          </div>
        )}
      </div>

      {/* Transport bar */}
      <div className="flex flex-col gap-2 border-t border-white/[0.08] px-3 py-2.5">
        <input
          type="range"
          aria-label="Timeline seek position"
          className="studio-slider w-full"
          min={0}
          max={maxScrub}
          step={0.1}
          value={Math.min(maxScrub, currentScrub)}
          onChange={(e) => handleScrub(Number.parseFloat(e.target.value))}
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => jumpClip(-1)}
              aria-label="Previous kept clip"
              className="flex h-8 w-8 items-center justify-center rounded text-[#9BA2B0] transition-colors hover:bg-white/[0.06] hover:text-white"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={togglePlay}
              aria-label={isPlaying ? 'Pause preview' : 'Play preview'}
              className="flex h-8 items-center gap-1.5 rounded bg-[#E8922D] px-3 text-xs font-semibold text-[#0D0E11] transition-colors hover:bg-[#F3A343]"
            >
              {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              <span>{isPlaying ? 'Pause' : 'Play'}</span>
            </button>
            <button
              type="button"
              onClick={() => jumpClip(1)}
              aria-label="Next kept clip"
              className="flex h-8 w-8 items-center justify-center rounded text-[#9BA2B0] transition-colors hover:bg-white/[0.06] hover:text-white"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => stepSeconds(-1)}
              aria-label="Step back 1 second"
              className="rounded px-2 py-1 font-mono text-xs text-[#9BA2B0] hover:bg-white/[0.06] hover:text-white"
            >
              -1s
            </button>
            <button
              type="button"
              onClick={() => stepSeconds(1)}
              aria-label="Step forward 1 second"
              className="rounded px-2 py-1 font-mono text-xs text-[#9BA2B0] hover:bg-white/[0.06] hover:text-white"
            >
              +1s
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {onSetIn && activeKeptItem && (
              <button
                type="button"
                onClick={() => onSetIn(activeKeptItem.clip.id, sourceTime)}
                className="whitespace-nowrap rounded border border-white/[0.1] px-2.5 py-1 text-xs text-[#C8CDD6] transition-colors hover:bg-white/[0.06]"
              >
                Set In
              </button>
            )}
            {onSetOut && activeKeptItem && (
              <button
                type="button"
                onClick={() => onSetOut(activeKeptItem.clip.id, sourceTime)}
                className="whitespace-nowrap rounded border border-white/[0.1] px-2.5 py-1 text-xs text-[#C8CDD6] transition-colors hover:bg-white/[0.06]"
              >
                Set Out
              </button>
            )}
            {onSplitAtPlayhead && activeKeptItem && (
              <button
                type="button"
                onClick={() => onSplitAtPlayhead(activeKeptItem.clip.id, sourceTime)}
                aria-label="Split active clip at playhead"
                className="flex items-center gap-1 whitespace-nowrap rounded border border-white/[0.1] px-2.5 py-1 text-xs text-[#C8CDD6] transition-colors hover:bg-white/[0.06]"
              >
                <Scissors className="h-3.5 w-3.5" />
                <span>Split</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setIsMuted((m) => !m)}
              aria-label={isMuted ? 'Unmute preview audio' : 'Mute preview audio'}
              className="flex h-8 w-8 items-center justify-center rounded text-[#9BA2B0] transition-colors hover:bg-white/[0.06] hover:text-white"
            >
              {isMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
