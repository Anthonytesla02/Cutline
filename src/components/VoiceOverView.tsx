import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Copy,
  Download,
  Mic,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import type { ProjectMeta } from '../types.ts';
import {
  calculateTimelineLayout,
  findActiveStitchedClip,
  formatTimecode,
  generateScriptText,
  generateSrtFromClips,
} from '../utils/timeline.ts';
import { VideoMonitor } from './VideoMonitor.tsx';

interface VoiceOverViewProps {
  project: ProjectMeta;
  isUploadingVoiceover: boolean;
  onUpdateProject: (patch: Partial<ProjectMeta>) => void;
  onUploadVoiceover: (fileOrBlob: File | Blob, filename: string) => void;
  onRemoveVoiceover: () => void;
  onGoToExport: () => void;
}

function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function VoiceOverView({
  project,
  isUploadingVoiceover,
  onUpdateProject,
  onUploadVoiceover,
  onRemoveVoiceover,
  onGoToExport,
}: VoiceOverViewProps) {
  const [selectedClipId, setSelectedClipId] = useState<string | null>(
    project.clips.find((c) => c.keep)?.id ?? null
  );
  const [previewMode, setPreviewMode] = useState<'source' | 'recap'>('recap');
  const [stitchedTime, setStitchedTime] = useState(0);
  const [seekRequest, setSeekRequest] = useState<{ timeSec: number; token: number } | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);

  // Microphone recording state
  const [isRecording, setIsRecording] = useState(false);
  const [recordElapsed, setRecordElapsed] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const layout = useMemo(
    () => calculateTimelineLayout(project.clips, project.sourceDurationSec),
    [project.clips, project.sourceDurationSec]
  );

  const activeItem = useMemo(
    () =>
      findActiveStitchedClip(layout.keptItems, stitchedTime) ??
      layout.keptItems.find((i) => i.clip.id === selectedClipId) ??
      layout.keptItems[0] ??
      null,
    [layout.keptItems, stitchedTime, selectedClipId]
  );

  const cleanupRecording = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    audioCtxRef.current?.close().catch(() => {});
    audioCtxRef.current = null;
    setMicLevel(0);
  };

  useEffect(() => cleanupRecording, []);

  const startRecording = async () => {
    setMicError(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setMicError('Microphone recording is not available in this browser. You can upload an audio file instead.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];

      // Live level meter
      const audioCtx = new AudioContext();
      audioCtxRef.current = audioCtx;
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);

      const tickMeter = () => {
        analyser.getByteFrequencyData(data);
        const avg = data.reduce((sum, v) => sum + v, 0) / Math.max(1, data.length);
        setMicLevel(Math.min(1, avg / 110));
        rafRef.current = window.requestAnimationFrame(tickMeter);
      };
      tickMeter();

      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        cleanupRecording();
        setIsRecording(false);
        if (blob.size > 500) {
          onUploadVoiceover(blob, `voiceover-${Date.now()}.webm`);
        }
      };

      recorder.start(250);
      setRecordElapsed(0);
      setIsRecording(true);
      const startTs = Date.now();
      timerRef.current = window.setInterval(() => {
        setRecordElapsed((Date.now() - startTs) / 1000);
      }, 100);
    } catch (err) {
      cleanupRecording();
      const msg =
        err instanceof Error
          ? `Microphone permission denied or unavailable: ${err.message}`
          : 'Could not access microphone.';
      setMicError(msg);
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      cleanupRecording();
      setIsRecording(false);
    }
  };

  const handleCopyScript = async () => {
    const text = generateScriptText(project.movieTitle, project.clips, project.sourceDurationSec);
    try {
      await navigator.clipboard.writeText(text);
      setCopyFeedback('Script copied');
      setTimeout(() => setCopyFeedback(null), 2000);
    } catch {
      setCopyFeedback('Copy unavailable');
    }
  };

  const handleDownloadSrt = () => {
    const srt = generateSrtFromClips(project.clips, project.sourceDurationSec);
    downloadTextFile(`${project.movieTitle.replace(/\s+/g, '-').toLowerCase()}-captions.srt`, srt);
  };

  const handleDownloadScript = () => {
    const txt = generateScriptText(project.movieTitle, project.clips, project.sourceDurationSec);
    downloadTextFile(`${project.movieTitle.replace(/\s+/g, '-').toLowerCase()}-script.txt`, txt);
  };

  const updateVoLine = (clipId: string, voiceoverLine: string) => {
    const next = project.clips.map((c) => (c.id === clipId ? { ...c, voiceoverLine } : c));
    onUpdateProject({ clips: next });
  };

  return (
    <main className="mx-auto max-w-[1440px] px-4 py-6 md:px-6">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-[#F2F3F5] md:text-2xl">Voice-Over Studio</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#8B92A1] tabular-nums">
            <span>{project.movieTitle}</span>
            <span aria-hidden="true">·</span>
            <span>{formatTimecode(layout.stitchedDurationSec, false)} stitched video</span>
            <span aria-hidden="true">·</span>
            <span>
              {layout.totalWords} words (~{formatTimecode(layout.estVoiceoverSec, false)} read pace)
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCopyScript}
            className="flex items-center gap-1.5 rounded-md border border-white/[0.12] px-3 py-1.5 text-xs font-medium text-[#E5E7EB] hover:bg-white/[0.06]"
          >
            <Copy className="h-3.5 w-3.5" />
            <span>{copyFeedback ?? 'Copy Script'}</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadSrt}
            className="flex items-center gap-1.5 rounded-md border border-white/[0.12] px-3 py-1.5 text-xs font-medium text-[#E5E7EB] hover:bg-white/[0.06]"
          >
            <Download className="h-3.5 w-3.5" />
            <span>SRT</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadScript}
            className="flex items-center gap-1.5 rounded-md border border-white/[0.12] px-3 py-1.5 text-xs font-medium text-[#E5E7EB] hover:bg-white/[0.06]"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Script .txt</span>
          </button>
          <button
            type="button"
            onClick={onGoToExport}
            className="rounded-md bg-[#E8922D] px-4 py-1.5 text-xs font-semibold text-[#0D0E11] hover:bg-[#F3A343]"
          >
            Go to Export
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
        {/* Left: Synced recap monitor + live teleprompter */}
        <div className="flex flex-col gap-5 lg:col-span-7">
          <VideoMonitor
            sourceUrl={project.sourceUrl}
            sourceDurationSec={project.sourceDurationSec}
            clips={project.clips}
            selectedClipId={selectedClipId}
            previewMode={previewMode}
            showCaptions={false}
            compact
            externalVolume={project.exportSettings.originalAudioVolume}
            voiceoverAudioUrl={project.voiceoverUrl}
            voiceoverVolume={project.exportSettings.voiceoverVolume}
            onChangePreviewMode={setPreviewMode}
            onSelectClip={setSelectedClipId}
            onTimeUpdate={(_src, stitched) => setStitchedTime(stitched)}
            seekRequest={seekRequest}
          />

          {/* Teleprompter */}
          <section
            aria-label="Teleprompter script"
            className="rounded-lg border border-white/[0.08] bg-[#14161B] p-5"
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[#F2F3F5]">Synced Teleprompter</h2>
              <span className="text-xs text-[#7E8594]">
                Click any beat to jump the preview there
              </span>
            </div>

            {layout.keptItems.length === 0 ? (
              <p className="py-6 text-center text-sm text-[#8B92A1]">
                Keep at least one clip in Story Beats to load your teleprompter script.
              </p>
            ) : (
              <div className="max-h-[420px] space-y-3 overflow-y-auto pr-1">
                {layout.keptItems.map((item) => {
                  const isActive = activeItem?.clip.id === item.clip.id;
                  return (
                    <div
                      key={item.clip.id}
                      onClick={() => {
                        setSelectedClipId(item.clip.id);
                        setSeekRequest({ timeSec: item.clip.startSec, token: Date.now() });
                      }}
                      className={`cursor-pointer rounded-md border p-3.5 transition-colors ${
                        isActive
                          ? 'border-[#E8922D]/60 bg-[#201911]'
                          : 'border-white/[0.06] bg-[#0D0E11] hover:border-white/[0.16]'
                      }`}
                    >
                      <div className="mb-1.5 flex items-center justify-between text-xs text-[#8B92A1] tabular-nums">
                        <span className="font-medium text-[#C8CDD6]">
                          {String(item.keptIndex + 1).padStart(2, '0')}. {item.clip.title}
                        </span>
                        <span className="font-mono">
                          {formatTimecode(item.outStartSec, false)} – {formatTimecode(item.outEndSec, false)}
                        </span>
                      </div>
                      <textarea
                        rows={2}
                        aria-label={`Teleprompter line for ${item.clip.title}`}
                        value={item.clip.voiceoverLine}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => updateVoLine(item.clip.id, e.target.value)}
                        placeholder="Add your narration line for this scene..."
                        className={`w-full resize-none bg-transparent leading-relaxed focus:outline-none ${
                          isActive ? 'text-lg font-medium text-white' : 'text-sm text-[#B6BDC9]'
                        }`}
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Right: Record own voice, upload audio, mix sliders */}
        <aside className="flex flex-col gap-5 rounded-lg border border-white/[0.08] bg-[#14161B] p-5 lg:col-span-5">
          <div>
            <h2 className="text-sm font-semibold text-[#F2F3F5]">Record Your Own Voice</h2>
            <p className="mt-1 text-xs leading-relaxed text-[#8B92A1]">
              Record directly in your browser using your microphone, or import a voice-over track from Audacity or your phone.
            </p>
          </div>

          {micError && (
            <div role="alert" className="rounded-md border border-[#F87171]/35 bg-[#F87171]/10 px-3.5 py-2.5 text-xs text-[#FCA5A5]">
              {micError}
            </div>
          )}

          {/* Recording button & meter */}
          <div className="rounded-md border border-white/[0.08] bg-[#0D0E11] p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="font-mono text-lg font-medium text-[#F2F3F5] tabular-nums">
                  {formatTimecode(recordElapsed)}
                </p>
                <p className="text-xs text-[#7E8594]">
                  {isRecording
                    ? 'Recording from microphone...'
                    : isUploadingVoiceover
                      ? 'Saving audio track...'
                      : 'Ready to record'}
                </p>
              </div>
              {isRecording ? (
                <button
                  type="button"
                  onClick={stopRecording}
                  className="flex items-center gap-2 rounded-md bg-[#DC2626] px-4 py-2 text-sm font-semibold text-white hover:bg-[#EF4444]"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  <span>Stop</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isUploadingVoiceover}
                  onClick={startRecording}
                  className="flex items-center gap-2 rounded-md bg-[#E8922D] px-4 py-2 text-sm font-semibold text-[#0D0E11] hover:bg-[#F3A343] disabled:opacity-50"
                >
                  <Mic className="h-4 w-4" />
                  <span>Record</span>
                </button>
              )}
            </div>

            <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-[#1C1F26]">
              <div
                className={`h-full transition-all duration-75 ${
                  isRecording ? 'bg-[#E8922D]' : 'bg-[#3A404D]'
                }`}
                style={{ width: `${Math.round(micLevel * 100)}%` }}
              />
            </div>
          </div>

          {/* Upload external audio */}
          <div className="flex flex-col gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*,.mp3,.wav,.m4a,.webm,.ogg"
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onUploadVoiceover(file, file.name);
              }}
            />
            <button
              type="button"
              disabled={isUploadingVoiceover || isRecording}
              onClick={() => fileInputRef.current?.click()}
              className="flex w-full items-center justify-center gap-2 rounded-md border border-white/[0.12] px-4 py-2.5 text-xs font-medium text-[#E5E7EB] hover:bg-white/[0.06] disabled:opacity-50"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Upload Voice-Over File (.mp3 / .wav / .m4a)</span>
            </button>
          </div>

          {/* Attached audio preview */}
          {project.voiceoverUrl && (
            <div className="space-y-2 rounded-md border border-[#34D399]/30 bg-[#34D399]/5 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-xs font-medium text-[#6EE7B7]">
                    Attached: {project.voiceoverFilename || 'Voice-Over Take'}
                  </p>
                  <p className="font-mono text-[11px] text-[#9BA2B0] tabular-nums">
                    {formatTimecode(project.voiceoverDurationSec ?? 0)} duration
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Remove attached voice-over track"
                  onClick={onRemoveVoiceover}
                  className="flex h-7 w-7 items-center justify-center rounded text-[#9BA2B0] hover:bg-[#F87171]/15 hover:text-[#F87171]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
              <audio src={project.voiceoverUrl} controls className="h-9 w-full" />
            </div>
          )}

          {/* Audio mix controls */}
          <div className="space-y-4 border-t border-white/[0.08] pt-4">
            <h3 className="text-xs font-semibold text-[#C8CDD6]">Audio Mix Balance</h3>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-[#9BA2B0]">
                <label htmlFor="orig-vol">Original Movie Audio</label>
                <span className="font-mono tabular-nums">
                  {Math.round(project.exportSettings.originalAudioVolume * 100)}%
                  {project.exportSettings.originalAudioVolume === 0 ? ' (Muted)' : ''}
                </span>
              </div>
              <input
                id="orig-vol"
                type="range"
                className="studio-slider w-full"
                min={0}
                max={1}
                step={0.05}
                value={project.exportSettings.originalAudioVolume}
                onChange={(e) =>
                  onUpdateProject({
                    exportSettings: {
                      ...project.exportSettings,
                      originalAudioVolume: Number.parseFloat(e.target.value),
                    },
                  })
                }
              />
              <p className="text-[11px] text-[#7E8594]">
                Keep at 0–15% for clean narration clarity and safer YouTube Content ID compliance.
              </p>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-[#9BA2B0]">
                <label htmlFor="vo-vol">Your Voice-Over Volume</label>
                <span className="font-mono tabular-nums">
                  {Math.round(project.exportSettings.voiceoverVolume * 100)}%
                </span>
              </div>
              <input
                id="vo-vol"
                type="range"
                className="studio-slider w-full"
                min={0.5}
                max={1.5}
                step={0.05}
                value={project.exportSettings.voiceoverVolume}
                onChange={(e) =>
                  onUpdateProject({
                    exportSettings: {
                      ...project.exportSettings,
                      voiceoverVolume: Number.parseFloat(e.target.value),
                    },
                  })
                }
              />
            </div>
          </div>
        </aside>
      </div>
    </main>
  );
}
