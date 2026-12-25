import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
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
  fetchHealth,
  fetchRenderJob,
  loadDemoMovie,
  startRenderJob,
  uploadVideoChunked,
  uploadVoiceoverAudio,
} from './utils/api.ts';
import {
  DEFAULT_EXPORT_SETTINGS,
  loadActiveProjectId,
  loadSavedProjects,
  saveActiveProjectId,
  saveProjects,
} from './utils/storage.ts';
import { generateSrtFromClips } from './utils/timeline.ts';
import { TopBar } from './components/TopBar.tsx';
import { ImportView } from './components/ImportView.tsx';
import { StoryBeatsView } from './components/StoryBeatsView.tsx';
import { VoiceOverView } from './components/VoiceOverView.tsx';
import { ExportView } from './components/ExportView.tsx';

export default function App() {
  const [savedProjects, setSavedProjects] = useState<ProjectMeta[]>(() => loadSavedProjects());
  const [activeProjectId, setActiveProjectId] = useState<string | null>(() => loadActiveProjectId());
  const [activeStep, setActiveStep] = useState<StudioStep>(() => {
    const existing = loadSavedProjects();
    const id = loadActiveProjectId();
    return existing.some((p) => p.id === id) ? 'beats' : 'import';
  });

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

  const pollTimerRef = useRef<number | null>(null);
  const aiTimerRef = useRef<number | null>(null);

  const activeProject = useMemo(
    () => savedProjects.find((p) => p.id === activeProjectId) ?? null,
    [savedProjects, activeProjectId]
  );

  // Persist projects and active id
  useEffect(() => {
    saveProjects(savedProjects);
  }, [savedProjects]);

  useEffect(() => {
    saveActiveProjectId(activeProjectId);
  }, [activeProjectId]);

  useEffect(() => {
    fetchHealth()
      .then((h) => setAiConfigured(h.aiConfigured))
      .catch(() => setAiConfigured(null));
  }, []);

  // Clean up polling timers on unmount
  useEffect(() => {
    return () => {
      if (pollTimerRef.current !== null) window.clearInterval(pollTimerRef.current);
      if (aiTimerRef.current !== null) window.clearInterval(aiTimerRef.current);
    };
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
