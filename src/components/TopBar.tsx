import type { StudioStep } from '../types.ts';

interface TopBarProps {
  activeStep: StudioStep;
  hasProject: boolean;
  hasKeptClips: boolean;
  isBusyDemo: boolean;
  onNavigate: (step: StudioStep) => void;
  onPrimaryAction: () => void;
}

const NAV_ITEMS: Array<{ id: StudioStep; label: string; mobileLabel: string }> = [
  { id: 'import', label: 'Import', mobileLabel: 'Import' },
  { id: 'autopilot', label: 'Autopilot', mobileLabel: 'Auto' },
  { id: 'beats', label: 'Story Beats', mobileLabel: 'Beats' },
  { id: 'voiceover', label: 'Voice-Over', mobileLabel: 'VO' },
  { id: 'export', label: 'Export', mobileLabel: 'Export' },
];

export function TopBar({
  activeStep,
  hasProject,
  hasKeptClips,
  isBusyDemo,
  onNavigate,
  onPrimaryAction,
}: TopBarProps) {
  const ctaLabel =
    activeStep === 'export'
      ? 'New Project'
      : hasProject && hasKeptClips
        ? 'Export MP4'
        : isBusyDemo
          ? 'Preparing...'
          : 'Load Sample';

  return (
    <header className="sticky top-0 z-30 w-full border-b border-white/[0.08] bg-[#0D0E11]/95 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-4 px-4 md:gap-8 md:px-6">
        <button
          type="button"
          onClick={() => onNavigate(hasProject ? 'beats' : 'import')}
          className="whitespace-nowrap shrink-0 text-lg font-bold tracking-tight text-[#F2F3F5] hover:text-white transition-colors"
        >
          Cutline
        </button>

        <nav aria-label="Studio stages" className="hidden items-center gap-6 md:flex">
          {NAV_ITEMS.map((item) => {
            const isActive = activeStep === item.id;
            const isDisabled = !hasProject && item.id !== 'import' && item.id !== 'autopilot';
            return (
              <button
                key={item.id}
                type="button"
                disabled={isDisabled}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => onNavigate(item.id)}
                className={`relative whitespace-nowrap shrink-0 px-1 py-2 text-sm font-medium transition-colors ${
                  isActive
                    ? 'text-[#F2F3F5]'
                    : isDisabled
                      ? 'cursor-not-allowed text-[#585E6B]'
                      : 'text-[#9BA2B0] hover:text-[#F2F3F5]'
                }`}
              >
                {item.label}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#E8922D]"
                  />
                )}
              </button>
            );
          })}
        </nav>

        <div className="flex shrink-0 items-center">
          <button
            type="button"
            disabled={isBusyDemo}
            onClick={onPrimaryAction}
            className="whitespace-nowrap shrink-0 rounded-md bg-[#E8922D] px-3.5 py-1.5 text-xs font-semibold text-[#0D0E11] transition-colors hover:bg-[#F3A343] disabled:opacity-60 md:px-4 md:py-2"
          >
            {ctaLabel}
          </button>
        </div>
      </div>

      {/* Compact mobile stage bar (total sticky height ~96px, under 12% of 844px viewport) */}
      <nav
        aria-label="Studio stages mobile"
        className="flex h-10 items-center justify-around border-t border-white/[0.06] px-2 md:hidden"
      >
        {NAV_ITEMS.map((item) => {
          const isActive = activeStep === item.id;
          const isDisabled = !hasProject && item.id !== 'import' && item.id !== 'autopilot';
          return (
            <button
              key={item.id}
              type="button"
              disabled={isDisabled}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => onNavigate(item.id)}
              className={`relative h-full whitespace-nowrap shrink-0 px-2.5 text-xs font-medium transition-colors ${
                isActive
                  ? 'text-[#F2F3F5]'
                  : isDisabled
                    ? 'cursor-not-allowed text-[#585E6B]'
                    : 'text-[#9BA2B0]'
              }`}
            >
              {item.mobileLabel}
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute bottom-0 left-2 right-2 h-[2px] bg-[#E8922D]"
                />
              )}
            </button>
          );
        })}
      </nav>
    </header>
  );
}
