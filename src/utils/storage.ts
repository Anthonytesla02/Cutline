import type { ExportSettings, ProjectMeta } from '../types.ts';

const STORAGE_KEY = 'cutline_projects_v1';
const ACTIVE_ID_KEY = 'cutline_active_project_v1';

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
