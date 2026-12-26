import type {
  AutopilotConfig,
  AutopilotPreset,
  BeatCategory,
  RecapStyle,
  SceneClip,
  TargetLengthOption,
  TranscriptCue,
  YouTubePackaging,
} from '../types.ts';
import { parseTranscript } from './timeline.ts';

export const RECAP_STYLE_OPTIONS: Array<{ value: RecapStyle; label: string }> = [
  { value: 'ronaix_suspense', label: 'Play-by-Play (Ronaix style)' },
  { value: 'orakutv_fast', label: 'Ragebait (OrakuTV style)' },
  { value: 'chronological', label: 'Chronological Breakdown' },
  { value: 'ending_explained', label: 'Ending Explained' },
];

export const TARGET_LENGTH_OPTIONS: Array<{ value: TargetLengthOption; label: string }> = [
  { value: 'short_30', label: 'Under 30s (Quick Clip)' },
  { value: 'short_60', label: 'Under 60s (Short)' },
  { value: 'min_2', label: '2 minutes' },
  { value: 'min_3', label: '3 minutes' },
  { value: 'min_5', label: '5 minutes' },
  { value: 'min_8', label: '8 minutes' },
  { value: 'min_10', label: '10 minutes' },
  { value: 'min_12', label: '12 minutes' },
  { value: 'min_15', label: '15 minutes' },
  { value: 'min_20', label: '20 minutes' },
  { value: 'min_25', label: '25 minutes' },
  { value: 'min_30', label: '30 minutes' },
  { value: 'pct_15', label: '15% of runtime' },
  { value: 'pct_30', label: '30% of runtime' },
  { value: 'pct_50', label: '50% of runtime' },
];

export const DEFAULT_AUTOPILOT_CONFIG: AutopilotConfig = {
  recapStyle: 'ronaix_suspense',
  targetLength: 'min_3',
  analysisMode: 'auto',
  sceneThreshold: 0.28,
  exportSettings: {
    resolution: '1280x720',
    fps: 24,
    transition: 'fade_black',
    originalAudioVolume: 0.2,
    voiceoverVolume: 1.0,
    subtleZoom: false,
    mirrorHorizontal: false,
    cinemaGrade: true,
    burnSubtitles: false,
    includeVoiceover: false,
  },
  autoDownloadMp4: true,
  autoDownloadSrt: false,
  autoDownloadScript: false,
  keepScreenAwake: true,
};

export const BUILTIN_AUTOPILOT_PRESETS: AutopilotPreset[] = [
  {
    id: 'preset_ronaix_15m',
    name: 'Ronaix Full Movie (15-Min Cut)',
    description: 'Covers the full movie start to finish — action, twists, villain reveals, and finale — 1080p 30fps hard cuts.',
    builtIn: true,
    config: {
      ...DEFAULT_AUTOPILOT_CONFIG,
      recapStyle: 'ronaix_suspense',
      targetLength: 'min_15',
      sceneThreshold: 0.25,
      exportSettings: {
        ...DEFAULT_AUTOPILOT_CONFIG.exportSettings,
        resolution: '1920x1080',
        fps: 30,
        transition: 'hard_cut',
        originalAudioVolume: 0.22,
        subtleZoom: true,
        cinemaGrade: true,
        burnSubtitles: false,
      },
    },
  },
  {
    id: 'preset_oraku_15m',
    name: 'OrakuTV Ragebait (15-Min Cut)',
    description: 'Skips calm filler to stack infuriating decisions, red flags, and karma — 1080p 30fps hard cuts with crisp movie audio.',
    builtIn: true,
    config: {
      ...DEFAULT_AUTOPILOT_CONFIG,
      recapStyle: 'orakutv_fast',
      targetLength: 'min_15',
      sceneThreshold: 0.24,
      exportSettings: {
        ...DEFAULT_AUTOPILOT_CONFIG.exportSettings,
        resolution: '1920x1080',
        fps: 30,
        transition: 'hard_cut',
        originalAudioVolume: 0.25,
        subtleZoom: true,
        cinemaGrade: true,
        burnSubtitles: false,
      },
    },
  },
  {
    id: 'preset_oraku_short',
    name: 'OrakuTV Ragebait Short (60s)',
    description: 'Vertical 9:16 compilation of peak infuriating moments under 60 seconds, 30fps hard cuts for Shorts & Reels.',
    builtIn: true,
    config: {
      ...DEFAULT_AUTOPILOT_CONFIG,
      recapStyle: 'orakutv_fast',
      targetLength: 'short_60',
      sceneThreshold: 0.22,
      exportSettings: {
        ...DEFAULT_AUTOPILOT_CONFIG.exportSettings,
        resolution: '720x1280',
        fps: 30,
        transition: 'hard_cut',
        originalAudioVolume: 0.25,
        subtleZoom: true,
        cinemaGrade: true,
        burnSubtitles: false,
      },
    },
  },
  {
    id: 'preset_deep_12m',
    name: 'Deep Recap 12-Min HD',
    description: 'Chronological full plot breakdown targeting 12 minutes at 1080p 24fps with fade transitions.',
    builtIn: true,
    config: {
      ...DEFAULT_AUTOPILOT_CONFIG,
      recapStyle: 'chronological',
      targetLength: 'min_12',
      exportSettings: {
        ...DEFAULT_AUTOPILOT_CONFIG.exportSettings,
        resolution: '1920x1080',
        fps: 24,
        transition: 'fade_black',
        cinemaGrade: true,
        burnSubtitles: false,
      },
    },
  },
];

export function getTargetDurationSeconds(
  targetLength: TargetLengthOption,
  sourceDurationSec: number
): number {
  const safeSrc = Math.max(1, Number.isFinite(sourceDurationSec) ? sourceDurationSec : 1);
  switch (targetLength) {
    case 'short_30':
      return Math.min(safeSrc, 28);
    case 'short_60':
      return Math.min(safeSrc, 56);
    case 'min_2':
      return Math.min(safeSrc, 120);
    case 'min_3':
      return Math.min(safeSrc, 180);
    case 'min_5':
      return Math.min(safeSrc, 300);
    case 'min_8':
      return Math.min(safeSrc, 480);
    case 'min_10':
      return Math.min(safeSrc, 600);
    case 'min_12':
      return Math.min(safeSrc, 720);
    case 'min_15':
      return Math.min(safeSrc, 900);
    case 'min_20':
      return Math.min(safeSrc, 1200);
    case 'min_25':
      return Math.min(safeSrc, 1500);
    case 'min_30':
      return Math.min(safeSrc, 1800);
    case 'pct_15':
      return Math.min(safeSrc, Math.max(12, Math.round(safeSrc * 0.15)));
    case 'pct_30':
      return Math.min(safeSrc, Math.max(12, Math.round(safeSrc * 0.3)));
    case 'pct_50':
      return Math.min(safeSrc, Math.max(12, Math.round(safeSrc * 0.5)));
    default:
      return Math.min(safeSrc, 180);
  }
}

const RAGEBAIT_SIGNALS: Array<{ pattern: RegExp; weight: number; bucket: BeatCategory }> = [
  // Ignored red flags & horror/danger clues
  { pattern: /\b(basement|tunnel|secret door|locked|rope|dark|mirror|blood|dead|body|knife|gun|weapon|trap|warning|creepy|weird|strange|scratch|scream|monster|killer|cursed|danger|dangerous|alarm)\b/gi, weight: 0.32, bucket: 'Red Flag' },
  // Bad decisions & zero common sense
  { pattern: /\b(check it out|go down|go inside|go back|alone|without|don'?t go|don'?t open|don'?t touch|don'?t leave|mistake|bad idea|measure|square footage|why would|are you serious|are you crazy|stupid|idiot|fool|dumb|reckless|blind|ignore|ignored|refuse|refused|wait here|split up)\b/gi, weight: 0.42, bucket: 'Dumb Decision' },
  // Dismissive authority / ragebait conflict / selfish betrayal
  { pattern: /\b(police|cops|officer|support|manager|calm down|nobody cares|not my problem|leave me|leave her|leave him|betray|selfish|liar|lied|lie|stole|steal|money|greed|roof|threw|pushed|locked me|shut up|excuse me|audacity|nerve|blame|fault|crazy|insane|unbelievable|ridiculous|seriously|no way|stop|help|get out|run|escape|911|call)\b/gi, weight: 0.36, bucket: 'Ragebait' },
  // Instant karma / payoff
  { pattern: /\b(karma|deserve|deserved|caught|payback|justice|finally|got what|too late|trapped|regret|karma)\b/gi, weight: 0.38, bucket: 'Instant Karma' },
  // Urgent rhetorical words
  { pattern: /\b(why|wait|listen|please|wrong|stop it|come on|hell|damn)\b/gi, weight: 0.14, bucket: 'Ragebait' },
];

const CALM_FILLER_PATTERN =
  /\b(weather|nice day|beautiful morning|cup of coffee|breakfast|dinner|traffic|groceries|nice to meet|how was your day|sleep well|relax|quiet evening|lovely weather|homework|laundry|vacation plans|pleasant|goodnight|good morning|enjoy the movie)\b/gi;

function analyzeRagebaitWindow(
  cues: TranscriptCue[],
  midRatio: number,
  durationSec: number
): { score: number; category: BeatCategory; hitCount: number; peakCue: boolean } {
  const combined = cues.map((c) => c.text.trim()).filter(Boolean).join(' ');
  if (!combined) {
    // Without transcript, prefer high-energy beats & late-act payoff over quiet mid-film filler
    const openerBoost = midRatio < 0.1 ? 0.25 : 0;
    const midTension = midRatio > 0.28 && midRatio < 0.7 ? 0.18 : 0;
    const climaxBoost = midRatio > 0.72 && midRatio < 0.96 ? 0.38 : 0;
    const category: BeatCategory =
      midRatio < 0.12
        ? 'Red Flag'
        : midRatio > 0.84
          ? 'Instant Karma'
          : midRatio > 0.65
            ? 'Ragebait'
            : 'Dumb Decision';
    return { score: openerBoost + midTension + climaxBoost, category, hitCount: 0, peakCue: false };
  }

  let signalScore = 0;
  let hitCount = 0;
  const bucketTotals: Partial<Record<BeatCategory, number>> = {};

  for (const sig of RAGEBAIT_SIGNALS) {
    const matches = combined.match(sig.pattern);
    if (matches && matches.length > 0) {
      // Dampen repeated identical hits so one shouted word doesn't dominate endlessly
      const effective = Math.min(4, matches.length);
      const pts = effective * sig.weight;
      signalScore += pts;
      hitCount += effective;
      bucketTotals[sig.bucket] = (bucketTotals[sig.bucket] ?? 0) + pts;
    }
  }

  // Punctuation and yelling cues indicate disbelief, arguments, panic, or confrontation
  const exclamations = Math.min(4, (combined.match(/!/g) ?? []).length);
  const questions = Math.min(4, (combined.match(/\?/g) ?? []).length);
  const allCapsWords = Math.min(4, (combined.match(/\b[A-Z]{3,}\b/g) ?? []).length);
  const energyBoost = exclamations * 0.14 + questions * 0.1 + allCapsWords * 0.16;

  // Penalize calm everyday small-talk filler
  const fillerHits = Math.min(4, (combined.match(CALM_FILLER_PATTERN) ?? []).length);
  const fillerPenalty = fillerHits * 0.38;

  // Slight density factor so dialogue-driven infuriating scenes beat silent walking shots
  const wordCount = combined.split(/\s+/).filter(Boolean).length;
  const speechDensity = durationSec > 0 ? Math.min(1, wordCount / (durationSec * 2.2)) : 0;

  // Subtle ending payoff bonus when karma/climax cues happen near the final quarter
  const payoffBoost =
    midRatio >= 0.78 && (bucketTotals['Instant Karma'] || hitCount > 0) ? 0.25 : 0;
  const hookBoost = midRatio <= 0.14 && hitCount > 0 ? 0.15 : 0;

  let category: BeatCategory = 'Ragebait';
  let topBucketScore = -1;
  for (const [cat, val] of Object.entries(bucketTotals) as Array<[BeatCategory, number]>) {
    if (val > topBucketScore) {
      topBucketScore = val;
      category = cat;
    }
  }
  if (topBucketScore <= 0) {
    category = midRatio < 0.2 ? 'Red Flag' : midRatio > 0.84 ? 'Instant Karma' : 'Dumb Decision';
  }

  const totalScore = Math.max(
    0,
    signalScore + energyBoost + speechDensity * 0.25 + payoffBoost + hookBoost - fillerPenalty
  );

  return {
    score: totalScore,
    category,
    hitCount,
    peakCue: totalScore >= 0.9 || (bucketTotals['Dumb Decision'] ?? 0) >= 0.42,
  };
}

const RONAIX_SIGNALS: Array<{ pattern: RegExp; weight: number; bucket: BeatCategory }> = [
  // Action & fight set-pieces
  { pattern: /\b(fight|fights|fighting|battle|attack|attacks|ambush|sword|blade|gun|guns|shoot|shot|shooting|explosion|explode|chase|escape|crash|punches|kick|kill|kills|killer|dead|slay|blood|war|raid|club|rooftop|arena|strike|weapon|bullets|blast)\b/gi, weight: 0.34, bucket: 'Action Set-Piece' },
  // Villain reveals, plot twists & lore drops
  { pattern: /\b(twist|reveal|revealed|secret|truth|actually|turns out|alive|mother|father|brother|sister|betray|betrayal|traitor|spy|prophecy|ritual|curse|ancient|god|monster|vampire|boss|leader|plan|trap|really|realize|realizes|identity|origin|serum|cure|infected)\b/gi, weight: 0.38, bucket: 'Plot Twist' },
  // Mentor / setup / inciting hooks
  { pattern: /\b(mentor|partner|recruit|mission|target|rule|warning|hospital|arrives|introduces|meets|first time|years ago|history|powers|gift|strength|weakness)\b/gi, weight: 0.24, bucket: 'Inciting Incident' },
  // Final showdown / climax cues
  { pattern: /\b(final|showdown|finale|last stand|ceremony|altar|eclipse|doom|save the world|endgame|defeat|destroyed|last chance|one last)\b/gi, weight: 0.42, bucket: 'Final Showdown' },
];

function analyzeRonaixWindow(
  cues: TranscriptCue[],
  midRatio: number,
  durationSec: number
): { score: number; category: BeatCategory | undefined; highEnergy: boolean } {
  const combined = cues.map((c) => c.text.trim()).filter(Boolean).join(' ');
  const openingBonus = midRatio <= 0.1 ? 0.24 : 0;
  const finaleBonus = midRatio >= 0.84 ? 0.28 : 0;

  if (!combined) {
    const category: BeatCategory | undefined =
      midRatio <= 0.1
        ? 'Hook'
        : midRatio >= 0.9
          ? 'Resolution'
          : midRatio >= 0.78
            ? 'Final Showdown'
            : undefined;
    return { score: 0.4 + openingBonus + finaleBonus, category, highEnergy: false };
  }

  let signalScore = 0;
  let topBucketScore = 0;
  let topBucket: BeatCategory | undefined;
  let hitCount = 0;

  for (const sig of RONAIX_SIGNALS) {
    const matches = combined.match(sig.pattern);
    if (matches && matches.length > 0) {
      const effective = Math.min(4, matches.length);
      const pts = effective * sig.weight;
      signalScore += pts;
      hitCount += effective;
      if (pts > topBucketScore) {
        topBucketScore = pts;
        topBucket = sig.bucket;
      }
    }
  }

  const exclamations = Math.min(4, (combined.match(/!/g) ?? []).length);
  const questions = Math.min(4, (combined.match(/\?/g) ?? []).length);
  const energyBoost = exclamations * 0.14 + questions * 0.08;

  const wordCount = combined.split(/\s+/).filter(Boolean).length;
  const speechDensity = durationSec > 0 ? Math.min(1, wordCount / (durationSec * 2.2)) : 0;

  // Promote late-film action/showdown hits directly to Final Showdown
  let category: BeatCategory | undefined = topBucket;
  if (midRatio >= 0.78 && (topBucket === 'Action Set-Piece' || topBucket === 'Final Showdown')) {
    category = 'Final Showdown';
  } else if (midRatio <= 0.1 && hitCount === 0) {
    category = 'Hook';
  } else if (midRatio >= 0.9 && topBucket !== 'Final Showdown') {
    category = 'Resolution';
  }

  // Keep a small baseline so early calm setup scenes are never starved out of their bucket
  const totalScore = 0.28 + signalScore + energyBoost + speechDensity * 0.34 + openingBonus + finaleBonus;
  const highEnergy = signalScore + energyBoost >= 0.52 || category === 'Final Showdown' || category === 'Plot Twist';

  return { score: totalScore, category, highEnergy };
}

function categoryForPosition(progress: number, isFirstKept: boolean): BeatCategory {
  if (isFirstKept) return 'Hook';
  if (progress <= 0.14) return 'Hook';
  if (progress <= 0.28) return 'Setup';
  if (progress <= 0.42) return 'Inciting Incident';
  if (progress <= 0.6) return 'Rising Tension';
  if (progress <= 0.76) return 'Turning Point';
  if (progress <= 0.9) return 'Climax';
  return 'Resolution';
}

function collectCuesForWindow(
  cues: TranscriptCue[],
  startSec: number,
  endSec: number
): TranscriptCue[] {
  if (cues.length === 0) return [];
  return cues.filter((c) => c.endSec > startSec && c.startSec < endSec);
}

function compactTranscriptExcerpt(cues: TranscriptCue[], maxWords: number): string {
  if (cues.length === 0) return '';
  const combined = cues
    .map((c) => c.text.trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ');
  if (!combined) return '';
  const words = combined.split(' ');
  if (words.length <= maxWords) return combined;
  return `${words.slice(0, maxWords).join(' ')}...`;
}

function buildOrakuStarterLine(excerpt: string, category: BeatCategory, peakCue: boolean): string {
  const base = excerpt.trim();
  const suffix = peakCue ? ' [Reaction pause]' : '';
  if (!base) {
    if (category === 'Red Flag') return `Every red flag was screaming right here.${suffix}`;
    if (category === 'Dumb Decision') return `Zero common sense on display in this moment.${suffix}`;
    if (category === 'Instant Karma') return `And just like that, instant karma hits.${suffix}`;
    return `Somehow, this decision gets even worse.${suffix}`;
  }
  return `${base}${suffix}`;
}

function buildRonaixStarterLine(
  excerpt: string,
  category: BeatCategory,
  highEnergy: boolean
): string {
  const base = excerpt.trim();
  const suffix = highEnergy ? ' [Comedy pause]' : '';
  if (!base) {
    if (category === 'Action Set-Piece') return `Everything immediately breaks into total chaos right here.${suffix}`;
    if (category === 'Plot Twist') return `And out of nowhere, the movie flips the entire story.${suffix}`;
    if (category === 'Final Showdown') return `Now we reach the final showdown with everything on the line.${suffix}`;
    if (category === 'Hook') return `So the movie kicks things off straight into the madness.${suffix}`;
    if (category === 'Resolution') return `And somehow, after all of that, this is how it ends.${suffix}`;
    return `Next, the story moves right along to this beat.${suffix}`;
  }
  return `${base}${suffix}`;
}

/**
 * Deterministic, free local smart-cut engine used when Gemini AI is disabled
 * or unavailable (missing API key / quota exhausted). Guarantees the autonomous
 * pipeline always produces a balanced, story-paced (or ragebait-focused) cut
 * matching target length.
 */
export function selectAutopilotClipsLocally(
  clips: SceneClip[],
  sourceDurationSec: number,
  targetLength: TargetLengthOption,
  transcriptText: string,
  recapStyle: RecapStyle
): SceneClip[] {
  const safeDuration = Math.max(1, Number.isFinite(sourceDurationSec) ? sourceDurationSec : 1);
  if (clips.length === 0) {
    return [
      {
        id: 'auto-1',
        title: recapStyle === 'orakutv_fast' ? 'Opening Red Flag' : 'Opening Cut',
        category: recapStyle === 'orakutv_fast' ? 'Red Flag' : 'Hook',
        startSec: 0,
        endSec: Number(Math.min(safeDuration, getTargetDurationSeconds(targetLength, safeDuration)).toFixed(2)),
        summary: 'Opening scene selected automatically.',
        voiceoverLine: '',
        keep: true,
      },
    ];
  }

  const targetSec = getTargetDurationSeconds(targetLength, safeDuration);
  const cues = parseTranscript(transcriptText);
  const isRagebait = recapStyle === 'orakutv_fast';
  const isRonaix = recapStyle === 'ronaix_suspense';

  // Normalize clips chronologically and clamp within source bounds
  const normalized = clips
    .map((clip, idx) => {
      const startSec = Math.max(0, Math.min(safeDuration - 0.8, Number(clip.startSec) || 0));
      const endSec = Math.max(startSec + 0.8, Math.min(safeDuration, Number(clip.endSec) || startSec + 2));
      return {
        ...clip,
        startSec: Number(startSec.toFixed(2)),
        endSec: Number(endSec.toFixed(2)),
        _origIndex: idx,
      };
    })
    .sort((a, b) => a.startSec - b.startSec);

  const totalRawDuration = normalized.reduce((sum, c) => sum + (c.endSec - c.startSec), 0);

  // Scale beat count with target runtime (up to 90 beats for 30-min deep/ragebait cuts)
  const idealBeatLen = isRagebait ? 11.5 : 13.5;
  const rawDesired = Math.round(targetSec / idealBeatLen);
  const desiredCap = Math.min(90, Math.max(18, Math.ceil(targetSec / 9)));
  const maxDesiredCount =
    totalRawDuration > targetSec * 1.4 && normalized.length > 4
      ? Math.max(3, Math.min(normalized.length - 1, Math.min(desiredCap, rawDesired)))
      : Math.max(1, Math.min(normalized.length, Math.max(3, Math.min(desiredCap, rawDesired))));

  // Story arc anchor points (0..1) for narrative recap styles
  const arcAnchors =
    recapStyle === 'ending_explained'
      ? [0.06, 0.22, 0.45, 0.65, 0.78, 0.88, 0.95]
      : [0.04, 0.16, 0.3, 0.46, 0.62, 0.78, 0.92];

  // Score every candidate clip
  const scored = normalized.map((clip, idx) => {
    const midRatio = (clip.startSec + clip.endSec) / 2 / safeDuration;
    const windowCues = collectCuesForWindow(cues, clip.startSec, clip.endSec);
    const cueWords = windowCues.reduce((sum, c) => sum + c.text.split(/\s+/).filter(Boolean).length, 0);
    const duration = clip.endSec - clip.startSec;
    const speechDensity = duration > 0 ? Math.min(1, cueWords / (duration * 2.4)) : 0;

    if (isRagebait) {
      const rage = analyzeRagebaitWindow(windowCues, midRatio, duration);
      return {
        clip,
        idx,
        score: rage.score,
        windowCues,
        midRatio,
        rageCategory: rage.category,
        ronaixCategory: undefined as BeatCategory | undefined,
        peakCue: rage.peakCue,
      };
    }

    if (isRonaix) {
      const rx = analyzeRonaixWindow(windowCues, midRatio, duration);
      return {
        clip,
        idx,
        score: rx.score,
        windowCues,
        midRatio,
        rageCategory: undefined as BeatCategory | undefined,
        ronaixCategory: rx.category,
        peakCue: rx.highEnergy,
      };
    }

    let minAnchorDist = 1;
    for (const anchor of arcAnchors) {
      const dist = Math.abs(midRatio - anchor);
      if (dist < minAnchorDist) minAnchorDist = dist;
    }
    const arcScore = 1 - Math.min(1, minAnchorDist * 3.5);
    const endBoost = midRatio < 0.08 || (midRatio > 0.72 && midRatio < 0.92) ? 0.18 : 0;
    const score = arcScore * 0.52 + speechDensity * 0.38 + endBoost;

    return {
      clip,
      idx,
      score,
      windowCues,
      midRatio,
      rageCategory: undefined as BeatCategory | undefined,
      ronaixCategory: undefined as BeatCategory | undefined,
      peakCue: false,
    };
  });

  const chosenIndices = new Set<number>();
  if (isRagebait && cues.length > 0) {
    // Filter out calm filler scenes when transcript cues give us real ragebait signals
    const ranked = [...scored].sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.clip.startSec - b.clip.startSec;
    });
    const strongRageCount = ranked.filter((item) => item.score > 0.25).length;
    const desiredCount =
      strongRageCount >= 3
        ? Math.min(maxDesiredCount, strongRageCount)
        : Math.min(maxDesiredCount, normalized.length);

    for (let i = 0; i < ranked.length && chosenIndices.size < desiredCount; i += 1) {
      chosenIndices.add(ranked[i].idx);
    }
  } else if (normalized.length <= maxDesiredCount || totalRawDuration <= targetSec * 1.05) {
    normalized.forEach((_, idx) => chosenIndices.add(idx));
  } else if (isRagebait) {
    // Without transcript cues, rank directly by ragebait tension score
    const ranked = [...scored].sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.clip.startSec - b.clip.startSec;
    });
    for (let i = 0; i < ranked.length && chosenIndices.size < maxDesiredCount; i += 1) {
      chosenIndices.add(ranked[i].idx);
    }
  } else {
    // Divide the scene list into buckets so narrative recaps cover the full film arc
    const bucketCount = Math.min(maxDesiredCount, normalized.length);
    for (let b = 0; b < bucketCount; b += 1) {
      const startIdx = Math.floor((b * normalized.length) / bucketCount);
      const endIdx = Math.max(startIdx + 1, Math.floor(((b + 1) * normalized.length) / bucketCount));
      let best = scored[startIdx];
      for (let i = startIdx + 1; i < endIdx && i < scored.length; i += 1) {
        if (scored[i].score > best.score) best = scored[i];
      }
      chosenIndices.add(best.idx);
    }
  }

  const keptRaw = scored.filter((item) => chosenIndices.has(item.idx));
  const keptRawDuration = keptRaw.reduce(
    (sum, item) => sum + (item.clip.endSec - item.clip.startSec),
    0
  );

  // If the selected scenes run longer than the target duration, trim each scene proportionally
  // centered around its midpoint so pacing stays crisp and hits target runtime.
  const needsTrim = keptRawDuration > targetSec * 1.08;
  const trimFactor = needsTrim ? Math.max(0.12, targetSec / Math.max(1, keptRawDuration)) : 1;
  const minClipSec = Math.min(2.2, targetSec / Math.max(1, keptRaw.length));
  const maxClipSec = isRagebait
    ? Math.max(minClipSec, Math.min(22, (targetSec / Math.max(1, keptRaw.length)) * 1.45))
    : Math.max(minClipSec, Math.min(35, (targetSec / Math.max(1, keptRaw.length)) * 1.6));

  let keptSeq = 0;
  // Chronological order preserved naturally since `scored` is already sorted by startSec
  const result: SceneClip[] = scored.map(({ clip, idx, windowCues, midRatio, rageCategory, ronaixCategory, peakCue }) => {
    const keep = chosenIndices.has(idx);
    const { _origIndex: _ignored, ...cleanClip } = clip;

    if (!keep) {
      return {
        ...cleanClip,
        keep: false,
        category:
          isRagebait && rageCategory
            ? rageCategory
            : isRonaix && ronaixCategory
              ? ronaixCategory
              : categoryForPosition(midRatio, false),
      };
    }

    const origDur = cleanClip.endSec - cleanClip.startSec;
    let startSec = cleanClip.startSec;
    let endSec = cleanClip.endSec;

    if (needsTrim) {
      const desiredDur = Math.max(minClipSec, Math.min(maxClipSec, origDur * trimFactor));
      if (desiredDur < origDur) {
        const mid = (cleanClip.startSec + cleanClip.endSec) / 2;
        startSec = Math.max(0, mid - desiredDur / 2);
        endSec = Math.min(safeDuration, startSec + desiredDur);
        startSec = Math.max(0, endSec - desiredDur);
      }
    }

    const finalDur = Math.max(0.8, endSec - startSec);
    const maxWords = Math.max(6, Math.round(finalDur * 2.2));
    const excerpt = compactTranscriptExcerpt(windowCues, maxWords);
    const category =
      isRagebait && rageCategory
        ? rageCategory
        : isRonaix
          ? keptSeq === 0
            ? 'Hook'
            : ronaixCategory ?? categoryForPosition(midRatio, false)
          : categoryForPosition(midRatio, keptSeq === 0);
    keptSeq += 1;

    const cleanTitle =
      cleanClip.title && !/^Scene \d+$/i.test(cleanClip.title.trim())
        ? cleanClip.title
        : `${category} · Beat ${keptSeq}`;

    const voiceoverLine = cleanClip.voiceoverLine
      ? cleanClip.voiceoverLine
      : isRagebait
        ? buildOrakuStarterLine(excerpt, category, peakCue)
        : isRonaix
          ? buildRonaixStarterLine(excerpt, category, peakCue)
          : excerpt;

    return {
      ...cleanClip,
      startSec: Number(startSec.toFixed(2)),
      endSec: Number(endSec.toFixed(2)),
      keep: true,
      title: cleanTitle,
      category,
      summary:
        cleanClip.summary ||
        excerpt ||
        (isRagebait
          ? `High-tension ${category.toLowerCase()} moment prioritized for ragebait commentary.`
          : isRonaix
            ? `Full-movie play-by-play ${category.toLowerCase()} beat selected in chronological order.`
            : `Key ${category.toLowerCase()} moment automatically selected from the source timeline.`),
      voiceoverLine,
    };
  });

  // Ronaix style walks straight through the entire movie chronologically from the opening scene —
  // never prepend a spoiler teaser from the climax.
  return result;
}

export function buildFallbackPackaging(
  movieTitle: string,
  clips: SceneClip[],
  recapStyle: RecapStyle
): YouTubePackaging {
  const title = movieTitle.trim() || 'Movie Recap';
  const keptCount = clips.filter((c) => c.keep).length;

  if (recapStyle === 'orakutv_fast') {
    const titleOptions = [
      `${title} Is FULL Of Idiots | Ragebait Cut`,
      `Every Infuriating Decision in ${title}`,
      `Why Nobody Has Common Sense in ${title} | Recap`,
    ];
    return {
      titleOptions,
      selectedTitle: titleOptions[0],
      description: `A ragebait commentary cut of ${title} spotlighting ${keptCount} infuriating moments, ignored red flags, and questionable decisions in sequence.`,
      disclaimer:
        'Commentary & Recap Notice: Selected excerpts are transformed with original voice-over narration for review and analysis under fair use.',
    };
  }

  if (recapStyle === 'ronaix_suspense') {
    const titleOptions = [
      `What Is ${title} Even About? | Full Recap`,
      `${title} Explained From Start to Finish`,
      `Every Wild Moment in ${title} | Full Movie Recap`,
    ];
    return {
      titleOptions,
      selectedTitle: titleOptions[0],
      description: `A full start-to-finish play-by-play recap of ${title} covering ${keptCount} key story beats, action set-pieces, reveals, and the final showdown.`,
      disclaimer:
        'Commentary & Recap Notice: Selected excerpts are transformed with original voice-over narration for review and analysis under fair use.',
    };
  }

  const styleLabel =
    recapStyle === 'ending_explained'
      ? 'Ending Explained'
      : recapStyle === 'chronological'
        ? 'Full Story Breakdown'
        : 'Full Movie Recap';
  const titleOptions = [
    `${title} — ${styleLabel}`,
    `Everything That Happened in ${title} (Explained)`,
    `How Everything Unraveled in ${title} | Recap`,
  ];

  return {
    titleOptions,
    selectedTitle: titleOptions[0],
    description: `An edited ${styleLabel.toLowerCase()} of ${title} covering ${keptCount} key story beats in sequence.`,
    disclaimer:
      'Commentary & Recap Notice: Selected excerpts are transformed with original voice-over narration for review and analysis under fair use.',
  };
}
