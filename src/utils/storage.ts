import type { AutopilotConfig, AutopilotPreset, ExportSettings, ProjectMeta } from '../types.ts';
import { BUILTIN_AUTOPILOT_PRESETS } from './autopilot.ts';

const STORAGE_KEY = 'cutline_projects_v1';
const ACTIVE_ID_KEY = 'cutline_active_project_v1';
const PRESETS_KEY = 'cutline_autopilot_presets_v1';
const ACTIVE_AUTOPILOT_JOB_KEY = 'cutline_active_autopilot_job_v1';

export interface ActiveAutopilotJobRef {
  jobId: string;
  projectId: string;
  movieTitle: string;
  config: AutopilotConfig;
  startedAtMs: number;
}

export const DEFAULT_EXPORT_SETTINGS: ExportSettings = {
  resolution: '1280x720',
  fps: 24,
  transition: 'fade_black',
  originalAudioVolume: 0.15,
  voiceoverVolume: 1.0,
  subtleZoom: false,
  mirrorHorizontal: false,
  cinemaGrade: true,
  burnSubtitles: false,
  includeVoiceover: true,
};

export function loadSavedProjects(): ProjectMeta[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveProjects(projects: ProjectMeta[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(projects.slice(0, 12)));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function loadActiveProjectId(): string | null {
  try {
    return window.localStorage.getItem(ACTIVE_ID_KEY);
  } catch {
    return null;
  }
}

export function saveActiveProjectId(id: string | null): void {
  try {
    if (id) {
      window.localStorage.setItem(ACTIVE_ID_KEY, id);
    } else {
      window.localStorage.removeItem(ACTIVE_ID_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function loadCustomAutopilotPresets(): AutopilotPreset[] {
  try {
    const raw = window.localStorage.getItem(PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((p) => p && p.id && p.name && p.config) : [];
  } catch {
    return [];
  }
}

export function saveCustomAutopilotPresets(presets: AutopilotPreset[]): void {
  try {
    window.localStorage.setItem(
      PRESETS_KEY,
      JSON.stringify(presets.filter((p) => !p.builtIn).slice(0, 20))
    );
  } catch {
    // Ignore storage errors
  }
}

export function getAllAutopilotPresets(custom: AutopilotPreset[]): AutopilotPreset[] {
  return [...BUILTIN_AUTOPILOT_PRESETS, ...custom];
}

export function loadActiveAutopilotJob(): ActiveAutopilotJobRef | null {
  try {
    const raw = window.localStorage.getItem(ACTIVE_AUTOPILOT_JOB_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ActiveAutopilotJobRef;
    return parsed && parsed.jobId && parsed.projectId ? parsed : null;
  } catch {
    return null;
  }
}

export function saveActiveAutopilotJob(job: ActiveAutopilotJobRef | null): void {
  try {
    if (job) {
      window.localStorage.setItem(ACTIVE_AUTOPILOT_JOB_KEY, JSON.stringify(job));
    } else {
      window.localStorage.removeItem(ACTIVE_AUTOPILOT_JOB_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

