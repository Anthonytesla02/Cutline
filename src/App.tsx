import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AutopilotConfig,
  AutopilotPreset,
  ProjectMeta,
  RecapStyle,
  RenderJobStatus,
  StudioStep,
  TargetLengthOption,
  UploadProgressState,
} from './types.ts';
import {
  analyzeWithGemini,
  deleteVoiceoverAudio,
  detectScenesLocal,
  downloadMediaInChunks,
  fetchHealth,
  fetchRenderJob,
  loadDemoMovie,
  startProjectAutopilot,
  startRenderJob,
  uploadAndStartAutopilot,
  uploadVideoChunked,
  uploadVoiceoverAudio,
  type DownloadProgressState,
} from './utils/api.ts';
import {
  DEFAULT_EXPORT_SETTINGS,
  getAllAutopilotPresets,
  loadActiveAutopilotJob,
  loadActiveProjectId,
  loadCustomAutopilotPresets,
  loadSavedProjects,
  saveActiveAutopilotJob,
  saveActiveProjectId,
  saveCustomAutopilotPresets,
  saveProjects,
} from './utils/storage.ts';
import { generateScriptText, generateSrtFromClips } from './utils/timeline.ts';
import { TopBar } from './components/TopBar.tsx';
import { ImportView } from './components/ImportView.tsx';
import { AutopilotView, type AutopilotLaunchPayload } from './components/AutopilotView.tsx';
import { StoryBeatsView } from './components/StoryBeatsView.tsx';
import { VoiceOverView } from './components/VoiceOverView.tsx';
import { ExportView } from './components/ExportView.tsx';

function triggerTextDownload(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export default function App() {
  const [savedProjects, setSavedProjects] = useState<ProjectMeta[]>(() => loadSavedProjects());
  const [activeProjectId, setActiveProjectId] = useState<string | null>(() => loadActiveProjectId());
  const [activeStep, setActiveStep] = useState<StudioStep>(() => {
    const activeAuto = loadActiveAutopilotJob();
    if (activeAuto) return 'autopilot';
    const existing = loadSavedProjects();
    const id = loadActiveProjectId();
    return existing.some((p) => p.id === id) ? 'beats' : 'import';
  });

  const [customPresets, setCustomPresets] = useState<AutopilotPreset[]>(() => loadCustomAutopilotPresets());
  const allPresets = useMemo(() => getAllAutopilotPresets(customPresets), [customPresets]);

  const [aiConfigured, setAiConfigured] = useState<boolean | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgressState | null>(null);
  const [isLoadingDemo, setIsLoadingDemo] = useState(false);
  const [isDetecting, setIsDetecting] = useState(false);
  const [detectJob, setDetectJob] = useState<RenderJobStatus | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [aiElapsedSec, setAiElapsedSec] = useState(0);
  const [isUploadingVoiceover, setIsUploadingVoiceover] = useState(false);

  const [uploadError, setUploadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [renderJob, setRenderJob] = useState<RenderJobStatus | null>(null);

  // Autopilot state
  const [autopilotDraft, setAutopilotDraft] = useState<{
    file?: File | null;
    movieTitle?: string;
    recapStyle?: RecapStyle;
    targetLength?: TargetLengthOption;
    transcriptText?: string;
  } | null>(null);
  const [isAutopilotUploading, setIsAutopilotUploading] = useState(false);
  const [autopilotUploadProgress, setAutopilotUploadProgress] = useState<UploadProgressState | null>(null);
  const [autopilotJob, setAutopilotJob] = useState<RenderJobStatus | null>(null);
  const [autopilotConfigRef, setAutopilotConfigRef] = useState<AutopilotConfig | null>(() => {
    return loadActiveAutopilotJob()?.config ?? null;
  });
  const [autopilotDownloadState, setAutopilotDownloadState] = useState<DownloadProgressState | null>(null);
  const [autoDownloadStatus, setAutoDownloadStatus] = useState<
    'idle' | 'downloading' | 'completed' | 'error'
  >('idle');
  const [autopilotError, setAutopilotError] = useState<string | null>(null);

  const pollTimerRef = useRef<number | null>(null);
  const autopilotPollRef = useRef<number | null>(null);
  const aiTimerRef = useRef<number | null>(null);
  const autoDownloadedJobIdRef = useRef<string | null>(null);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);

  const activeProject = useMemo(
    () => savedProjects.find((p) => p.id === activeProjectId) ?? null,
    [savedProjects, activeProjectId]
  );

  // Persist projects, active id, and custom presets
  useEffect(() => {
    saveProjects(savedProjects);
  }, [savedProjects]);

  useEffect(() => {
    saveActiveProjectId(activeProjectId);
  }, [activeProjectId]);

  useEffect(() => {
    saveCustomAutopilotPresets(customPresets);
  }, [customPresets]);

  useEffect(() => {
    fetchHealth()
      .then((h) => setAiConfigured(h.aiConfigured))
      .catch(() => setAiConfigured(null));
  }, []);

  // Clean up polling timers and wake lock on unmount
  useEffect(() => {
    return () => {
      if (pollTimerRef.current !== null) window.clearInterval(pollTimerRef.current);
      if (autopilotPollRef.current !== null) window.clearInterval(autopilotPollRef.current);
      if (aiTimerRef.current !== null) window.clearInterval(aiTimerRef.current);
      wakeLockRef.current?.release().catch(() => {});
    };
  }, []);

  const releaseWakeLock = useCallback(() => {
    if (wakeLockRef.current) {
      wakeLockRef.current.release().catch(() => {});
      wakeLockRef.current = null;
    }
  }, []);

  const requestWakeLock = useCallback(async (enabled: boolean) => {
    if (!enabled) return;
    try {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
      };
      if (nav.wakeLock && !wakeLockRef.current) {
        wakeLockRef.current = await nav.wakeLock.request('screen');
      }
    } catch {
      // Unsupported or blocked by battery saver — ignore gracefully
    }
  }, []);

  const upsertProject = useCallback((project: ProjectMeta) => {
    setSavedProjects((prev) => {
      const idx = prev.findIndex((p) => p.id === project.id);
      if (idx === -1) return [project, ...prev];
      const next = [...prev];
      next[idx] = project;
      return next;
    });
    setActiveProjectId(project.id);
  }, []);

  const updateActiveProject = useCallback(
    (patch: Partial<ProjectMeta>) => {
      if (!activeProjectId) return;
      setSavedProjects((prev) =>
        prev.map((p) =>
          p.id === activeProjectId
            ? { ...p, ...patch, updatedAt: new Date().toISOString() }
            : p
        )
      );
    },
    [activeProjectId]
  );

  const runAutopilotDownload = useCallback(
    async (job: RenderJobStatus, cfg: AutopilotConfig | null, isAutoTrigger: boolean) => {
      const out = job.autopilotOutput;
      if (!out) return;
      const slug =
        out.movieTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'cutline-recap';

      setAutopilotError(null);
      setAutoDownloadStatus('downloading');
      setAutopilotDownloadState({
        progress: 0,
        loadedBytes: 0,
        totalBytes: out.output.fileSizeBytes,
        speedBytesPerSec: 0,
        etaSec: null,
      });

      try {
        await downloadMediaInChunks(
          out.output.outputUrl,
          `${slug}.mp4`,
          out.output.fileSizeBytes,
          (state) => setAutopilotDownloadState(state)
        );
        if (isAutoTrigger && cfg?.autoDownloadSrt) {
          triggerTextDownload(
            `${slug}.srt`,
            generateSrtFromClips(out.clips, out.sourceDurationSec)
          );
        }
        if (isAutoTrigger && cfg?.autoDownloadScript) {
          triggerTextDownload(
            `${slug}-script.txt`,
            generateScriptText(out.movieTitle, out.clips, out.sourceDurationSec)
          );
        }
        setAutoDownloadStatus('completed');
      } catch (err) {
        setAutoDownloadStatus('error');
        setAutopilotError(
          err instanceof Error
            ? `Render finished, but automatic download failed: ${err.message}`
            : 'Render finished, but download could not start automatically. Click Download MP4 below.'
        );
      } finally {
        setAutopilotDownloadState(null);
      }
    },
    []
  );

  const pollAutopilotJob = useCallback(
    (jobId: string, config: AutopilotConfig, isDemo: boolean, transcriptText: string) => {
      if (autopilotPollRef.current !== null) {
        window.clearInterval(autopilotPollRef.current);
        autopilotPollRef.current = null;
      }

      const tick = async () => {
        try {
          const status = await fetchRenderJob(jobId);
          setAutopilotJob(status);

          if (status.status === 'done' && status.autopilotOutput) {
            if (autopilotPollRef.current !== null) {
              window.clearInterval(autopilotPollRef.current);
              autopilotPollRef.current = null;
            }
            releaseWakeLock();

            const out = status.autopilotOutput;
            const builtProject: ProjectMeta = {
              id: out.projectId,
              movieTitle: out.movieTitle,
              sourceFilename: out.sourceFilename,
              sourceUrl: out.sourceUrl,
              sourceDurationSec: out.sourceDurationSec,
              sourceWidth: out.sourceWidth,
              sourceHeight: out.sourceHeight,
              hasSourceAudio: out.hasSourceAudio,
              isDemo,
              recapStyle: config.recapStyle,
              targetLength: config.targetLength,
              transcriptText,
              clips: out.clips,
              packaging: out.packaging,
              exportSettings: { ...config.exportSettings },
              lastRender: out.output,
              updatedAt: new Date().toISOString(),
            };
            upsertProject(builtProject);

            if (config.autoDownloadMp4 && autoDownloadedJobIdRef.current !== jobId) {
              autoDownloadedJobIdRef.current = jobId;
              runAutopilotDownload(status, config, true);
            }
          } else if (status.status === 'error') {
            if (autopilotPollRef.current !== null) {
              window.clearInterval(autopilotPollRef.current);
              autopilotPollRef.current = null;
            }
            releaseWakeLock();
          }
        } catch (err) {
          if (autopilotPollRef.current !== null) {
            window.clearInterval(autopilotPollRef.current);
            autopilotPollRef.current = null;
          }
          releaseWakeLock();
          saveActiveAutopilotJob(null);
          setAutopilotError(
            err instanceof Error ? err.message : 'Lost connection to Autopilot job.'
          );
        }
      };

      tick();
      autopilotPollRef.current = window.setInterval(tick, 900);
    },
    [releaseWakeLock, runAutopilotDownload, upsertProject]
  );

  // Resume an overnight/persisted Autopilot job automatically on page load
  useEffect(() => {
    const saved = loadActiveAutopilotJob();
    if (!saved) return;
    setAutopilotConfigRef(saved.config);
    // Avoid re-triggering auto-download on already finished jobs that were refreshed
    fetchRenderJob(saved.jobId)
      .then((status) => {
        setAutopilotJob(status);
        if (status.status === 'processing' || status.status === 'queued') {
          if (saved.config.keepScreenAwake) {
            requestWakeLock(true);
          }
          pollAutopilotJob(saved.jobId, saved.config, false, '');
        } else if (status.status === 'done') {
          autoDownloadedJobIdRef.current = saved.jobId;
        }
      })
      .catch(() => {
        saveActiveAutopilotJob(null);
      });
  }, [pollAutopilotJob, requestWakeLock]);

  const handleStartAutopilot = async (payload: AutopilotLaunchPayload) => {
    setAutopilotError(null);
    setAutoDownloadStatus('idle');
    setAutopilotDownloadState(null);
    setAutopilotJob(null);
    setAutopilotConfigRef(payload.config);
    autoDownloadedJobIdRef.current = null;

    if (payload.config.keepScreenAwake) {
      requestWakeLock(true);
    }

    try {
      let projectId = '';
      let jobId = '';
      let isDemo = false;
      let transcriptText = payload.transcriptText;

      if (payload.sourceMode === 'upload') {
        if (!payload.file) throw new Error('Select a video file first.');
        setIsAutopilotUploading(true);
        setAutopilotUploadProgress(null);
        const started = await uploadAndStartAutopilot({
          file: payload.file,
          movieTitle: payload.movieTitle,
          transcriptText: payload.transcriptText,
          voiceoverFile: payload.voiceoverFile,
          config: payload.config,
          onUploadProgress: (st) => setAutopilotUploadProgress(st),
        });
        projectId = started.projectId;
        jobId = started.jobId;
        setIsAutopilotUploading(false);
        setAutopilotUploadProgress(null);
      } else if (payload.sourceMode === 'demo') {
        setIsAutopilotUploading(true);
        setAutopilotUploadProgress({
          phase: 'init',
          filename: 'the_last_signal_sample.mp4',
          uploadedBytes: 0,
          totalBytes: 1,
          currentChunk: 0,
          totalChunks: 1,
          progress: 35,
          stage: 'Preparing built-in sample film...',
          speedBytesPerSec: 0,
          elapsedSec: 0,
          etaSec: null,
        });
        const demo = await loadDemoMovie();
        isDemo = true;
        transcriptText = payload.transcriptText.trim() || demo.transcriptText;
        const started = await startProjectAutopilot({
          projectId: demo.projectId,
          movieTitle: payload.movieTitle || demo.movieTitle,
          transcriptText,
          voiceoverFile: payload.voiceoverFile,
          config: payload.config,
        });
        projectId = started.projectId;
        jobId = started.jobId;
        setIsAutopilotUploading(false);
        setAutopilotUploadProgress(null);
      } else {
        if (!payload.existingProjectId) throw new Error('Select a project first.');
        const existing = savedProjects.find((p) => p.id === payload.existingProjectId);
        isDemo = Boolean(existing?.isDemo);
        const started = await startProjectAutopilot({
          projectId: payload.existingProjectId,
          movieTitle: payload.movieTitle,
          transcriptText: payload.transcriptText,
          voiceoverFile: payload.voiceoverFile,
          hasExistingVoiceover: Boolean(existing?.voiceoverUrl),
          config: payload.config,
        });
        projectId = started.projectId;
        jobId = started.jobId;
      }

      saveActiveAutopilotJob({
        jobId,
        projectId,
        movieTitle: payload.movieTitle,
        config: payload.config,
        startedAtMs: Date.now(),
      });

      setAutopilotJob({
        id: jobId,
        projectId,
        kind: 'autopilot',
        autopilotPhase: 'detecting',
        status: 'processing',
        progress: 2,
        stage: 'Starting autonomous pipeline...',
        startedAtMs: Date.now(),
        etaSec: null,
        stageLog: [],
      });

      pollAutopilotJob(jobId, payload.config, isDemo, transcriptText);
    } catch (err) {
      setIsAutopilotUploading(false);
      setAutopilotUploadProgress(null);
      releaseWakeLock();
      setAutopilotError(err instanceof Error ? err.message : 'Could not start Autopilot.');
    }
  };

  const handleSavePreset = (name: string, config: AutopilotConfig) => {
    const preset: AutopilotPreset = {
      id: `custom_${Date.now().toString(36)}`,
      name,
      description: `${config.exportSettings.resolution} · ${config.exportSettings.fps}fps · ${config.targetLength.replace('_', ' ')}`,
      config,
      builtIn: false,
    };
    setCustomPresets((prev) => [preset, ...prev]);
  };

  const handleDeletePreset = (presetId: string) => {
    setCustomPresets((prev) => prev.filter((p) => p.id !== presetId));
  };

  const handleUploadVideo = async (
    file: File,
    options: {
      movieTitle: string;
      recapStyle: RecapStyle;
      targetLength: TargetLengthOption;
      transcriptText: string;
    }
  ) => {
    setUploadError(null);
    setActionError(null);
    setActionNotice(null);
    setIsUploading(true);
    setUploadProgress(null);
    try {
      const res = await uploadVideoChunked(file, (state) => {
        setUploadProgress(state);
      });
      const newProject: ProjectMeta = {
        id: res.projectId,
        movieTitle: options.movieTitle,
        sourceFilename: res.sourceFilename,
        sourceUrl: res.sourceUrl,
        sourceDurationSec: res.sourceDurationSec,
        sourceWidth: res.sourceWidth,
        sourceHeight: res.sourceHeight,
        hasSourceAudio: res.hasSourceAudio,
        isDemo: false,
        recapStyle: options.recapStyle,
        targetLength: options.targetLength,
        transcriptText: options.transcriptText,
        clips: res.clips,
        packaging: {
          titleOptions: [
            `${options.movieTitle} — Full Movie Recap`,
            `How Everything Went Wrong in ${options.movieTitle}`,
          ],
          selectedTitle: `${options.movieTitle} — Full Movie Recap`,
          description: `A full summary and commentary recap of ${options.movieTitle}.`,
          disclaimer:
            'Commentary & Recap Notice: Selected excerpts are transformed with original voice-over narration for review and analysis under fair use.',
        },
        exportSettings: { ...DEFAULT_EXPORT_SETTINGS },
        updatedAt: new Date().toISOString(),
      };
      upsertProject(newProject);
      setRenderJob(null);
      setActiveStep('beats');
      setActionNotice(
        `Uploaded and detected ${res.clips.length} scenes using local FFmpeg. Click "AI Summarize & Script" or edit clips directly.`
      );
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setIsUploading(false);
      setUploadProgress(null);
    }
  };

  const handleLoadDemo = async (options?: {
    recapStyle: RecapStyle;
    targetLength: TargetLengthOption;
  }) => {
    setUploadError(null);
    setActionError(null);
    setActionNotice(null);
    setIsLoadingDemo(true);
    try {
      const res = await loadDemoMovie();
      const project: ProjectMeta = {
        id: res.projectId,
        movieTitle: res.movieTitle,
        sourceFilename: res.sourceFilename,
        sourceUrl: res.sourceUrl,
        sourceDurationSec: res.sourceDurationSec,
        sourceWidth: res.sourceWidth,
        sourceHeight: res.sourceHeight,
        hasSourceAudio: res.hasSourceAudio,
        isDemo: true,
        recapStyle: options?.recapStyle ?? 'ronaix_suspense',
        targetLength: options?.targetLength ?? 'short_60',
        transcriptText: res.transcriptText,
        clips: res.clips,
        packaging: {
          titleOptions: [
            'She Found a Tape Warning Herself From the Future | The Last Signal Recap',
            'Never Answer the Second Broadcast — The Last Signal Explained',
            'The Last Signal (Sample Film) — Full 1-Minute Recap',
          ],
          selectedTitle:
            'She Found a Tape Warning Herself From the Future | The Last Signal Recap',
          description:
            'When night-shift engineer Maya Brooks discovers an unlogged cassette inside radio tower K-9, she hears her own voice warning her not to answer the second broadcast.',
          disclaimer:
            'Commentary & Recap Notice: Selected excerpts are transformed with original voice-over narration for review and analysis under fair use.',
        },
        exportSettings: { ...DEFAULT_EXPORT_SETTINGS },
        updatedAt: new Date().toISOString(),
      };
      upsertProject(project);
      setRenderJob(null);
      setActiveStep('beats');
      setActionNotice(
        'Loaded sample film "The Last Signal" with 6 FFmpeg-detected scenes and draft narration ready to edit, voice over, and stitch.'
      );
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Could not load sample movie.');
    } finally {
      setIsLoadingDemo(false);
    }
  };

  const handleRedetectScenes = async (threshold: number) => {
    if (!activeProject) return;
    setActionError(null);
    setActionNotice(null);
    setIsDetecting(true);
    setDetectJob({
      id: 'starting',
      projectId: activeProject.id,
      kind: 'detect',
      status: 'processing',
      progress: 2,
      stage: 'Starting FFmpeg scene scan...',
      etaSec: null,
    });
    try {
      const res = await detectScenesLocal(activeProject.id, threshold, (job) => {
        setDetectJob(job);
      });
      updateActiveProject({
        clips: res.clips,
        sourceDurationSec: res.sourceDurationSec,
      });
      setActionNotice(
        `Detected ${res.clips.length} scenes locally with FFmpeg (threshold ${threshold.toFixed(2)}).`
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Scene detection failed.');
    } finally {
      setIsDetecting(false);
      setDetectJob(null);
    }
  };

  const handleRunAiAnalysis = async () => {
    if (!activeProject) return;
    setActionError(null);
    setActionNotice(null);
    setIsAnalyzing(true);
    setAiElapsedSec(0);
    const startedAt = Date.now();
    aiTimerRef.current = window.setInterval(() => {
      setAiElapsedSec((Date.now() - startedAt) / 1000);
    }, 250);
    try {
      const res = await analyzeWithGemini({
        projectId: activeProject.id,
        movieTitle: activeProject.movieTitle,
        sourceDurationSec: activeProject.sourceDurationSec,
        recapStyle: activeProject.recapStyle,
        targetLength: activeProject.targetLength,
        transcriptText: activeProject.transcriptText,
        clips: activeProject.clips,
      });
      updateActiveProject({
        clips: res.clips,
        packaging: res.packaging,
      });
      setActionNotice(
        `AI ordered ${res.clips.filter((c) => c.keep).length} key story beats and generated matching voice-over lines and YouTube titles.`
      );
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : 'AI analysis failed. You can still edit scenes manually for free.'
      );
    } finally {
      if (aiTimerRef.current !== null) {
        window.clearInterval(aiTimerRef.current);
        aiTimerRef.current = null;
      }
      setIsAnalyzing(false);
    }
  };

  const handleUploadVoiceover = async (fileOrBlob: File | Blob, filename: string) => {
    if (!activeProject) return;
    setActionError(null);
    setIsUploadingVoiceover(true);
    try {
      const res = await uploadVoiceoverAudio(activeProject.id, fileOrBlob, filename);
      updateActiveProject({
        voiceoverUrl: res.voiceoverUrl,
        voiceoverFilename: res.voiceoverFilename,
        voiceoverDurationSec: res.voiceoverDurationSec,
        exportSettings: { ...activeProject.exportSettings, includeVoiceover: true },
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not save voice-over track.');
    } finally {
      setIsUploadingVoiceover(false);
    }
  };

  const handleRemoveVoiceover = async () => {
    if (!activeProject) return;
    try {
      await deleteVoiceoverAudio(activeProject.id);
    } catch {
      // ignore if already removed on disk
    }
    updateActiveProject({
      voiceoverUrl: undefined,
      voiceoverFilename: undefined,
      voiceoverDurationSec: undefined,
      exportSettings: { ...activeProject.exportSettings, includeVoiceover: false },
    });
  };

  const handleStartRender = async () => {
    if (!activeProject) return;
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }

    const srtContent = generateSrtFromClips(activeProject.clips, activeProject.sourceDurationSec);
    setRenderJob({
      id: 'starting',
      projectId: activeProject.id,
      status: 'processing',
      progress: 1,
      stage: 'Starting FFmpeg stitch job...',
    });

    try {
      const { jobId } = await startRenderJob({
        projectId: activeProject.id,
        clips: activeProject.clips,
        settings: activeProject.exportSettings,
        srtContent,
      });

      const poll = async () => {
        try {
          const status = await fetchRenderJob(jobId);
          setRenderJob(status);
          if (status.status === 'done' && status.output) {
            if (pollTimerRef.current !== null) {
              window.clearInterval(pollTimerRef.current);
              pollTimerRef.current = null;
            }
            updateActiveProject({ lastRender: status.output });
          } else if (status.status === 'error') {
            if (pollTimerRef.current !== null) {
              window.clearInterval(pollTimerRef.current);
              pollTimerRef.current = null;
            }
          }
        } catch (err) {
          if (pollTimerRef.current !== null) {
            window.clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
          }
          setRenderJob({
            id: jobId,
            projectId: activeProject.id,
            status: 'error',
            progress: 0,
            stage: 'Render failed',
            error: err instanceof Error ? err.message : 'Lost connection to render job.',
          });
        }
      };

      await poll();
      pollTimerRef.current = window.setInterval(poll, 750);
    } catch (err) {
      setRenderJob({
        id: 'error',
        projectId: activeProject.id,
        status: 'error',
        progress: 0,
        stage: 'Render failed',
        error: err instanceof Error ? err.message : 'Could not start render.',
      });
    }
  };

  const handleDeleteProject = (projectId: string) => {
    setSavedProjects((prev) => prev.filter((p) => p.id !== projectId));
    if (activeProjectId === projectId) {
      setActiveProjectId(null);
      setActiveStep('import');
    }
  };

  const hasKeptClips = Boolean(activeProject?.clips.some((c) => c.keep));

  return (
    <div className="min-h-screen bg-[#0D0E11] text-[#F2F3F5]">
      <TopBar
        activeStep={activeStep}
        hasProject={Boolean(activeProject)}
        hasKeptClips={hasKeptClips}
        isBusyDemo={isLoadingDemo}
        onNavigate={(step) => {
          setActionError(null);
          setActiveStep(step);
        }}
        onPrimaryAction={() => {
          if (activeStep === 'export') {
            setActionError(null);
            setActiveStep('import');
          } else if (activeProject && hasKeptClips) {
            setActiveStep('export');
          } else {
            handleLoadDemo();
          }
        }}
      />

      {activeStep === 'import' && (
        <ImportView
          savedProjects={savedProjects}
          activeProjectId={activeProjectId}
          aiConfigured={aiConfigured}
          isUploading={isUploading}
          uploadProgress={uploadProgress}
          isLoadingDemo={isLoadingDemo}
          uploadError={uploadError}
          onUploadVideo={handleUploadVideo}
          onLoadDemo={(opts) => handleLoadDemo(opts)}
          onOpenProject={(proj) => {
            setActiveProjectId(proj.id);
            setRenderJob(null);
            setActionError(null);
            setActiveStep('beats');
          }}
          onDeleteProject={handleDeleteProject}
          onOpenAutopilot={(draft) => {
            setAutopilotDraft(draft);
            setActiveStep('autopilot');
          }}
        />
      )}

      {activeStep === 'autopilot' && (
        <AutopilotView
          savedProjects={savedProjects}
          presets={allPresets}
          aiConfigured={aiConfigured}
          initialDraft={autopilotDraft}
          isUploading={isAutopilotUploading}
          uploadProgress={autopilotUploadProgress}
          autopilotJob={autopilotJob}
          downloadState={autopilotDownloadState}
          autoDownloadStatus={autoDownloadStatus}
          autopilotError={autopilotError}
          onStartAutopilot={handleStartAutopilot}
          onSavePreset={handleSavePreset}
          onDeletePreset={handleDeletePreset}
          onTriggerManualDownload={() => {
            if (autopilotJob) runAutopilotDownload(autopilotJob, autopilotConfigRef, false);
          }}
          onOpenResultInEditor={() => {
            if (autopilotJob?.autopilotOutput) {
              setActiveProjectId(autopilotJob.autopilotOutput.projectId);
              setRenderJob(null);
              setActiveStep('beats');
            }
          }}
          onResetAutopilot={() => {
            saveActiveAutopilotJob(null);
            setAutopilotJob(null);
            setAutopilotError(null);
            setAutoDownloadStatus('idle');
            setAutopilotDownloadState(null);
            releaseWakeLock();
          }}
          onClearInitialDraft={() => setAutopilotDraft(null)}
        />
      )}

      {activeStep === 'beats' && activeProject && (
        <StoryBeatsView
          project={activeProject}
          isAnalyzing={isAnalyzing}
          aiElapsedSec={aiElapsedSec}
          isDetecting={isDetecting}
          detectJob={detectJob}
          actionError={actionError}
          actionNotice={actionNotice}
          onUpdateProject={updateActiveProject}
          onRunAiAnalysis={handleRunAiAnalysis}
          onRedetectScenes={handleRedetectScenes}
          onGoToVoiceover={() => setActiveStep('voiceover')}
        />
      )}

      {activeStep === 'voiceover' && activeProject && (
        <VoiceOverView
          project={activeProject}
          isUploadingVoiceover={isUploadingVoiceover}
          onUpdateProject={updateActiveProject}
          onUploadVoiceover={handleUploadVoiceover}
          onRemoveVoiceover={handleRemoveVoiceover}
          onGoToExport={() => setActiveStep('export')}
        />
      )}

      {activeStep === 'export' && activeProject && (
        <ExportView
          project={activeProject}
          renderJob={renderJob}
          onUpdateProject={updateActiveProject}
          onStartRender={handleStartRender}
        />
      )}
    </div>
  );
}
