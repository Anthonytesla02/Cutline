import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateTimelineLayout,
  clampClipBounds,
  computeChunkCount,
  computeEtaSeconds,
  findActiveStitchedClip,
  formatChapterTime,
  formatEta,
  formatSrtTime,
  formatTimecode,
  generateScriptText,
  generateSrtFromClips,
  generateYoutubeChapters,
  moveClip,
  parseFfmpegTimeSeconds,
  parseTimecode,
  parseTranscript,
  splitClipAt,
} from './timeline.ts';
import type { SceneClip } from '../types.ts';

const sampleClips: SceneClip[] = [
  {
    id: 'c1',
    title: 'Cold Open',
    category: 'Hook',
    startSec: 0,
    endSec: 8,
    summary: 'Opening hook scene.',
    voiceoverLine: 'Five strangers wake up inside a locked observatory with no memory.',
    keep: true,
  },
  {
    id: 'c2',
    title: 'Slow Filler',
    category: 'Scene',
    startSec: 8,
    endSec: 20,
    summary: 'Long walking shot.',
    voiceoverLine: 'Skip this section.',
    keep: false,
  },
  {
    id: 'c3',
    title: 'The Discovery',
    category: 'Inciting Incident',
    startSec: 20,
    endSec: 32,
    summary: 'They uncover a hidden tape.',
    voiceoverLine: 'Hidden behind the telescope lens sits a single cassette labeled Do Not Play.',
    keep: true,
  },
];

test('formatTimecode and parseTimecode round-trip cleanly', () => {
  assert.equal(formatTimecode(0), '00:00.0');
  assert.equal(formatTimecode(75.4), '01:15.4');
  assert.equal(formatTimecode(3661, false), '1:01:01');
  assert.equal(parseTimecode('01:15.4'), 75.4);
  assert.equal(parseTimecode('1:01:01'), 3661);
  assert.equal(parseTimecode('42.5'), 42.5);
  assert.equal(parseTimecode('00:65'), null);
  assert.equal(parseTimecode('invalid'), null);
});

test('formatSrtTime and formatChapterTime format accurately', () => {
  assert.equal(formatSrtTime(62.345), '00:01:02,345');
  assert.equal(formatChapterTime(0), '0:00');
  assert.equal(formatChapterTime(125), '2:05');
  assert.equal(formatChapterTime(3725), '1:02:05');
});

test('parseTranscript parses SRT, VTT, and bracketed plain text', () => {
  const srt = `1
00:00:01,000 --> 00:00:04,500
<i>We have twelve minutes.</i>

2
00:00:05,200 --> 00:00:09,000
Lock every door.`;

  const cues = parseTranscript(srt);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].startSec, 1);
  assert.equal(cues[0].endSec, 4.5);
  assert.equal(cues[0].text, 'We have twelve minutes.');
  assert.equal(cues[1].text, 'Lock every door.');

  const plain = `[00:12] Alarm rings\n01:05 Lights go out`;
  const plainCues = parseTranscript(plain);
  assert.equal(plainCues.length, 2);
  assert.equal(plainCues[0].startSec, 12);
  assert.equal(plainCues[1].startSec, 65);
});

test('calculateTimelineLayout excludes skipped clips from stitched output', () => {
  const layout = calculateTimelineLayout(sampleClips, 60);
  assert.equal(layout.keptItems.length, 2);
  assert.equal(layout.stitchedDurationSec, 20);
  assert.equal(layout.compressionRatio, 0.333);
  assert.equal(layout.keptItems[0].outStartSec, 0);
  assert.equal(layout.keptItems[0].outEndSec, 8);
  assert.equal(layout.keptItems[1].outStartSec, 8);
  assert.equal(layout.keptItems[1].outEndSec, 20);
  assert.ok(layout.totalWords > 15);
});

test('moveClip and splitClipAt preserve immutable order and valid splits', () => {
  const moved = moveClip(sampleClips, 2, 0);
  assert.deepEqual(
    moved.map((c) => c.id),
    ['c3', 'c1', 'c2']
  );

  const split = splitClipAt(sampleClips, 'c3', 26);
  assert.equal(split.length, 4);
  assert.equal(split[2].startSec, 20);
  assert.equal(split[2].endSec, 26);
  assert.equal(split[3].startSec, 26);
  assert.equal(split[3].endSec, 32);

  // Split too close to boundary should be ignored
  assert.equal(splitClipAt(sampleClips, 'c1', 0.2).length, 3);
});

test('clampClipBounds prevents negative or inverted clip timestamps', () => {
  assert.deepEqual(clampClipBounds(-3, 5, 30), { startSec: 0, endSec: 5 });
  assert.deepEqual(clampClipBounds(20, 15, 30), { startSec: 20, endSec: 20.5 });
  assert.deepEqual(clampClipBounds(28, 40, 30), { startSec: 28, endSec: 30 });
});

test('findActiveStitchedClip resolves playhead across stitched timeline', () => {
  const layout = calculateTimelineLayout(sampleClips, 60);
  assert.equal(findActiveStitchedClip(layout.keptItems, 3)?.clip.id, 'c1');
  assert.equal(findActiveStitchedClip(layout.keptItems, 8)?.clip.id, 'c3');
  assert.equal(findActiveStitchedClip(layout.keptItems, 99)?.clip.id, 'c3');
});

test('generateSrtFromClips, generateYoutubeChapters, and generateScriptText match stitched order', () => {
  const reordered = moveClip(sampleClips, 2, 0);
  const chapters = generateYoutubeChapters(reordered, 60);
  assert.equal(chapters, '0:00 The Discovery\n0:12 Cold Open');

  const srt = generateSrtFromClips(reordered, 60);
  assert.match(srt, /00:00:00,000 --> 00:00:12,000/);
  assert.match(srt, /00:00:12,000 --> 00:00:20,000/);
  assert.doesNotMatch(srt, /Skip this section/);

  const script = generateScriptText('The Signal', reordered, 60);
  assert.match(script, /The Signal — Voice-Over Script/);
  assert.match(script, /\[01 · 00:00–00:12\] The Discovery/);
});

test('formatEta, computeEtaSeconds, computeChunkCount, and parseFfmpegTimeSeconds work accurately', () => {
  assert.equal(formatEta(null), 'Estimating time...');
  assert.equal(formatEta(1), 'Almost done');
  assert.equal(formatEta(18), '~18s remaining');
  assert.equal(formatEta(125), '~2m 5s remaining');
  assert.equal(computeEtaSeconds(2, 10), null);
  assert.equal(computeEtaSeconds(25, 10), 30);
  assert.equal(computeEtaSeconds(100, 12), 0);
  assert.equal(computeChunkCount(0, 8 * 1024 * 1024), 0);
  assert.equal(computeChunkCount(20 * 1024 * 1024, 8 * 1024 * 1024), 3);
  assert.equal(parseFfmpegTimeSeconds('frame= 120 fps=48 time=00:04:12.50 bitrate=N/A'), 252.5);
  assert.equal(parseFfmpegTimeSeconds('no timestamp here'), null);
});
