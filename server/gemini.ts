import { GoogleGenAI } from '@google/genai';
import fs from 'node:fs';
import path from 'node:path';
import type { BeatCategory, RecapStyle, SceneClip, TargetLengthOption, YouTubePackaging } from '../src/types.ts';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Open Settings > Secrets to set your Gemini API key, or continue editing scenes manually.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

const STYLE_INSTRUCTIONS: Record<RecapStyle, string> = {
  ronaix_suspense:
    'Ronaix-style suspenseful movie recap: open with an intriguing hook line, keep crisp present-tense narration, build mystery and emotional tension, and explain twists cleanly without filler.',
  orakutv_fast:
    'OrakuTV-style fast-paced summary: punchy energetic sentences, jump quickly from conflict to payoff, keep scenes tight (no slow transitions), engaging storytelling ideal for viewer retention.',
  chronological:
    'Clear chronological plot breakdown: walk through every major beat in order, clearly explain character motivations and cause-and-effect.',
  ending_explained:
    'Ending Explained style: summarize key setup clues, highlight foreshadowing, then spend extra weight explaining the climax and final twist.',
};

const TARGET_SECONDS_MAP: Record<TargetLengthOption, (src: number) => number> = {
  short_60: (src) => Math.min(src, 58),
  min_3: (src) => Math.min(src, 180),
  min_5: (src) => Math.min(src, 300),
  min_8: (src) => Math.min(src, 480),
  pct_30: (src) => Math.max(15, Math.round(src * 0.3)),
};

const ALLOWED_CATEGORIES: BeatCategory[] = [
  'Hook',
  'Setup',
  'Inciting Incident',
  'Rising Tension',
  'Turning Point',
  'Climax',
  'Resolution',
  'Scene',
];

export interface AnalyzeMovieInput {
  movieTitle: string;
  sourceDurationSec: number;
  recapStyle: RecapStyle;
  targetLength: TargetLengthOption;
  transcriptText: string;
  existingClips: SceneClip[];
  thumbsDir: string;
}

export interface AnalyzeMovieResult {
  clips: SceneClip[];
  packaging: YouTubePackaging;
}

function normalizeCategory(raw: string): BeatCategory {
  const match = ALLOWED_CATEGORIES.find((c) => c.toLowerCase() === raw.trim().toLowerCase());
  return match ?? 'Scene';
}

export async function analyzeMovieWithGemini(
  input: AnalyzeMovieInput
): Promise<AnalyzeMovieResult> {
  const ai = getGeminiClient();
  const targetSec = TARGET_SECONDS_MAP[input.targetLength](input.sourceDurationSec);

  // Build scene inventory text + attach up to 12 scene JPEG thumbnails (token-efficient for free tier)
  const sampleStep = Math.max(1, Math.ceil(input.existingClips.length / 12));
  const contentBlocks: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; mime_type: string; data: string }
  > = [];

  const sceneManifest = input.existingClips
    .map(
      (c, idx) =>
        `Scene ${idx + 1}: [${c.startSec.toFixed(1)}s - ${c.endSec.toFixed(1)}s] (${(c.endSec - c.startSec).toFixed(1)}s) currentTitle="${c.title}"`
    )
    .join('\n');

  const promptText = [
    `You are a senior editor for a faceless YouTube movie recap channel.`,
    `Analyze the provided movie "${input.movieTitle}" (${input.sourceDurationSec.toFixed(1)}s total).`,
    `Style direction: ${STYLE_INSTRUCTIONS[input.recapStyle]}`,
    `Target stitched recap runtime: approximately ${targetSec.toFixed(0)} seconds.`,
    ``,
    `Detected source scenes:`,
    sceneManifest || '(No pre-detected scenes yet; propose segments spanning 0 to total duration.)',
    ``,
    input.transcriptText.trim()
      ? `Transcript / Subtitles:\n${input.transcriptText.trim().slice(0, 14000)}`
      : `No transcript provided — rely closely on the attached keyframes and scene timing.`,
    ``,
    `Instructions:`,
    `- Select and order the most important story beats (you may reorder an intriguing hook first, then tell the story chronologically).`,
    `- Keep total duration of kept clips close to ${targetSec.toFixed(0)} seconds (skip filler/slow scenes by setting keep: false).`,
    `- Every clip startSec/endSec MUST stay within [0, ${input.sourceDurationSec.toFixed(1)}] and endSec > startSec + 0.8.`,
    `- Write natural, spoken voice-over lines paced at ~2.5 words per second so each line comfortably fits its clip duration when the creator records their own voice.`,
    `- Return valid JSON matching the schema strictly.`,
  ].join('\n');

  contentBlocks.push({ type: 'text', text: promptText });

  // Attach representative thumbnails for visual grounding
  let attached = 0;
  for (let i = 0; i < input.existingClips.length && attached < 12; i += sampleStep) {
    const clip = input.existingClips[i];
    if (!clip.thumbnailUrl) continue;
    const filename = path.basename(clip.thumbnailUrl.split('?')[0]);
    const fullPath = path.join(input.thumbsDir, filename);
    if (fs.existsSync(fullPath)) {
      const data = fs.readFileSync(fullPath).toString('base64');
      contentBlocks.push({
        type: 'text',
        text: `Keyframe for Scene ${i + 1} (${clip.startSec.toFixed(1)}s–${clip.endSec.toFixed(1)}s):`,
      });
      contentBlocks.push({
        type: 'image',
        mime_type: 'image/jpeg',
        data,
      });
      attached += 1;
    }
  }

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction:
      'You are a crisp YouTube movie recap editor and scriptwriter. Always produce accurate timestamps within the source duration, punchy human-sounding narration, and zero filler.',
    input: contentBlocks,
    store: false,
    generation_config: {
      thinking_level: 'low',
    },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          clips: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string', description: 'Short 2-5 word beat title' },
                category: {
                  type: 'string',
                  description:
                    'One of: Hook, Setup, Inciting Incident, Rising Tension, Turning Point, Climax, Resolution, Scene',
                },
                startSec: { type: 'number' },
                endSec: { type: 'number' },
                summary: { type: 'string', description: '1 concise sentence describing what happens on screen' },
                voiceoverLine: {
                  type: 'string',
                  description: 'Natural spoken narration line matching the clip duration (~2.5 words/sec)',
                },
                keep: { type: 'boolean' },
                sourceSceneIndex: {
                  type: 'integer',
                  description: '1-based index of the matching detected scene for thumbnail lookup, or 0',
                },
              },
              required: ['title', 'category', 'startSec', 'endSec', 'summary', 'voiceoverLine', 'keep'],
            },
          },
          titleOptions: {
            type: 'array',
            items: { type: 'string' },
            description: '3 catchy YouTube recap title ideas',
          },
          description: {
            type: 'string',
            description: 'Concise 2-3 sentence YouTube video description without fake links',
          },
        },
        required: ['clips', 'titleOptions', 'description'],
      },
    },
  });

  const rawText = interaction.output_text?.trim();
  if (!rawText) {
    throw new Error('The AI model returned an empty analysis response. Try again.');
  }

  const parsed = JSON.parse(rawText) as {
    clips?: Array<{
      title: string;
      category: string;
      startSec: number;
      endSec: number;
      summary: string;
      voiceoverLine: string;
      keep: boolean;
      sourceSceneIndex?: number;
    }>;
    titleOptions?: string[];
    description?: string;
  };

  if (!Array.isArray(parsed.clips) || parsed.clips.length === 0) {
    throw new Error('No story beats were returned from analysis. Try adjusting your transcript or scene count.');
  }

  const maxDur = Math.max(1, input.sourceDurationSec);
  const mappedClips: SceneClip[] = parsed.clips.map((c, idx) => {
    const startSec = Number(Math.max(0, Math.min(c.startSec, maxDur - 0.8)).toFixed(2));
    const endSec = Number(Math.max(startSec + 0.8, Math.min(c.endSec, maxDur)).toFixed(2));

    // Match thumbnail by declared scene index or nearest midpoint
    let thumbnailUrl: string | undefined;
    if (c.sourceSceneIndex && c.sourceSceneIndex >= 1 && c.sourceSceneIndex <= input.existingClips.length) {
      thumbnailUrl = input.existingClips[c.sourceSceneIndex - 1].thumbnailUrl;
    } else if (input.existingClips.length > 0) {
      const mid = (startSec + endSec) / 2;
      let best = input.existingClips[0];
      let bestDist = Infinity;
      for (const existing of input.existingClips) {
        const dist = Math.abs((existing.startSec + existing.endSec) / 2 - mid);
        if (dist < bestDist) {
          bestDist = dist;
          best = existing;
        }
      }
      thumbnailUrl = best.thumbnailUrl;
    }

    return {
      id: `beat-${idx + 1}-${Date.now().toString(36)}`,
      title: String(c.title || `Scene ${idx + 1}`).slice(0, 64),
      category: normalizeCategory(String(c.category || 'Scene')),
      startSec,
      endSec,
      summary: String(c.summary || '').slice(0, 240),
      voiceoverLine: String(c.voiceoverLine || '').trim(),
      keep: Boolean(c.keep),
      thumbnailUrl,
    };
  });

  const titleOptions =
    Array.isArray(parsed.titleOptions) && parsed.titleOptions.length > 0
      ? parsed.titleOptions.slice(0, 4).map((t) => String(t).trim())
      : [`${input.movieTitle} — Full Movie Recap`];

  return {
    clips: mappedClips,
    packaging: {
      titleOptions,
      selectedTitle: titleOptions[0],
      description: String(parsed.description || `A concise summary and commentary recap of ${input.movieTitle}.`),
      disclaimer:
        'Commentary & Recap Notice: Selected excerpts are transformed with original voice-over narration for review and analysis under fair use.',
    },
  };
}
