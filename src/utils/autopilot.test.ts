import assert from 'node:assert/strict';
import test from 'node:test';
import type { SceneClip } from '../types.ts';
import {
  BUILTIN_AUTOPILOT_PRESETS,
  buildFallbackPackaging,
  getTargetDurationSeconds,
  selectAutopilotClipsLocally,
} from './autopilot.ts';

function makeScenes(count: number, eachSec: number): SceneClip[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `scene-${i + 1}`,
    title: `Scene ${i + 1}`,
    category: 'Scene',
    startSec: Number((i * eachSec).toFixed(2)),
    endSec: Number(((i + 1) * eachSec).toFixed(2)),
    summary: '',
    voiceoverLine: '',
    keep: true,
  }));
}

test('getTargetDurationSeconds clamps every preset to source duration', () => {
  assert.equal(getTargetDurationSeconds('short_30', 1800), 28);
  assert.equal(getTargetDurationSeconds('short_30', 15), 15);
  assert.equal(getTargetDurationSeconds('short_60', 1800), 56);
  assert.equal(getTargetDurationSeconds('short_60', 30), 30);
  assert.equal(getTargetDurationSeconds('min_2', 1800), 120);
  assert.equal(getTargetDurationSeconds('min_3', 1800), 180);
  assert.equal(getTargetDurationSeconds('min_5', 1800), 300);
  assert.equal(getTargetDurationSeconds('min_8', 240), 240);
  assert.equal(getTargetDurationSeconds('min_10', 1800), 600);
  assert.equal(getTargetDurationSeconds('min_12', 1800), 720);
  assert.equal(getTargetDurationSeconds('min_15', 1800), 900);
  assert.equal(getTargetDurationSeconds('min_20', 1800), 1200);
  assert.equal(getTargetDurationSeconds('min_25', 1800), 1500);
  assert.equal(getTargetDurationSeconds('min_30', 2400), 1800);
  assert.equal(getTargetDurationSeconds('pct_15', 600), 90);
  assert.equal(getTargetDurationSeconds('pct_30', 600), 180);
  assert.equal(getTargetDurationSeconds('pct_50', 600), 300);
});

test('selectAutopilotClipsLocally handles empty scenes without crashing', () => {
  const result = selectAutopilotClipsLocally([], 120, 'short_60', '', 'ronaix_suspense');
  assert.equal(result.length, 1);
  assert.equal(result[0].keep, true);
  assert.ok(result[0].endSec > result[0].startSec);
  assert.ok(result[0].endSec <= 120);
});

test('selectAutopilotClipsLocally trims a 30-minute film close to target duration', () => {
  const scenes = makeScenes(20, 90); // 1800s (30 minutes)
  const result = selectAutopilotClipsLocally(scenes, 1800, 'min_3', '', 'orakutv_fast');
  const kept = result.filter((c) => c.keep);
  const totalKept = kept.reduce((sum, c) => sum + (c.endSec - c.startSec), 0);

  assert.ok(kept.length >= 3, 'keeps multiple story beats across the movie');
  assert.ok(kept.length < scenes.length, 'skips filler scenes');
  assert.ok(totalKept <= 230 && totalKept >= 120, `expected ~180s total, got ${totalKept.toFixed(1)}s`);
  for (const clip of result) {
    assert.ok(clip.startSec >= 0 && clip.endSec <= 1800 && clip.endSec > clip.startSec);
  }
});

test('selectAutopilotClipsLocally scales long 15-min cuts properly on full movies', () => {
  const scenes = makeScenes(90, 60); // 5400s (90 minutes)
  const result = selectAutopilotClipsLocally(scenes, 5400, 'min_15', '', 'orakutv_fast');
  const kept = result.filter((c) => c.keep);
  const totalKept = kept.reduce((sum, c) => sum + (c.endSec - c.startSec), 0);

  assert.ok(kept.length > 30, `expected > 30 beats for 15-min cut, got ${kept.length}`);
  assert.ok(totalKept >= 750 && totalKept <= 1020, `expected ~900s total, got ${totalKept.toFixed(1)}s`);
});

test('selectAutopilotClipsLocally prioritizes ragebait and skips calm filler for OrakuTV preset', () => {
  const scenes = makeScenes(8, 30); // 240s
  const srt = [
    '1',
    '00:00:05,000 --> 00:00:25,000',
    'What a lovely morning! Nice weather and a warm cup of coffee before breakfast.',
    '',
    '2',
    '00:00:35,000 --> 00:00:55,000',
    'There is a secret locked basement tunnel with blood on the door and a rope!',
    '',
    '3',
    '00:01:05,000 --> 00:01:25,000',
    'How was your day? Let us relax and enjoy a quiet evening dinner together.',
    '',
    '4',
    '00:01:35,000 --> 00:01:55,000',
    'Why would you go down there alone?! STOP! That is a stupid mistake and a trap!',
    '',
    '5',
    '00:02:05,000 --> 00:02:25,000',
    'The police told her to calm down and refused to check the creepy house. Unbelievable!',
    '',
    '6',
    '00:02:35,000 --> 00:02:55,000',
    'Laundry and groceries are done, traffic was pleasant and quiet tonight.',
    '',
    '7',
    '00:03:05,000 --> 00:03:25,000',
    'He threw her off the roof out of pure greed and selfish betrayal! RUN!',
    '',
    '8',
    '00:03:35,000 --> 00:03:55,000',
    'Too late! He got trapped inside and deserved every second of instant karma.',
  ].join('\n');

  const result = selectAutopilotClipsLocally(scenes, 240, 'min_2', srt, 'orakutv_fast');
  const kept = result.filter((c) => c.keep);

  assert.ok(kept.length >= 3, 'keeps ragebait highlights');
  // Chronological order preserved
  for (let i = 1; i < kept.length; i += 1) {
    assert.ok(kept[i].startSec >= kept[i - 1].startSec, 'kept clips stay chronological');
  }
  // Must keep ragebait/bad-decision scenes and drop calm coffee/dinner/laundry filler
  const keptIds = new Set(kept.map((c) => c.id));
  assert.ok(!keptIds.has('scene-1'), 'skips calm morning coffee filler');
  assert.ok(!keptIds.has('scene-3'), 'skips quiet dinner filler');
  assert.ok(!keptIds.has('scene-6'), 'skips laundry/traffic filler');
  assert.ok(keptIds.has('scene-4') || keptIds.has('scene-5') || keptIds.has('scene-7'), 'keeps core ragebait beats');

  const allowedRageCategories = new Set(['Red Flag', 'Dumb Decision', 'Ragebait', 'Instant Karma']);
  assert.ok(
    kept.every((c) => allowedRageCategories.has(c.category)),
    `expected ragebait categories, got ${kept.map((c) => c.category).join(', ')}`
  );
  assert.ok(
    kept.some((c) => c.voiceoverLine.includes('[Reaction pause]')),
    'marks peak infuriating beats with reaction pause cue'
  );
});

test('selectAutopilotClipsLocally grounds Ronaix summaries chronologically without a spoiler teaser', () => {
  const scenes = makeScenes(6, 30); // 180s
  const srt = [
    '1',
    '00:00:05,000 --> 00:00:12,000',
    'The power suddenly dies inside the desert station.',
    '',
    '2',
    '00:02:15,000 --> 00:02:28,000',
    'Maya unlocks the blast door as the final signal erupts.',
  ].join('\n');

  const result = selectAutopilotClipsLocally(scenes, 180, 'short_60', srt, 'ronaix_suspense');
  const kept = result.filter((c) => c.keep);
  assert.ok(kept.length >= 3);
  assert.ok(
    kept.some((c) => c.voiceoverLine.includes('power') || c.voiceoverLine.includes('blast door')),
    'attaches transcript excerpt to matching scene'
  );
  assert.equal(kept[0].id, 'scene-1', 'starts chronologically at opening scene instead of a jumped climax teaser');
  assert.ok(kept[0].startSec >= 0 && kept[0].endSec <= 30, 'opening beat stays inside the opening scene window');
  assert.equal(kept[0].category, 'Hook', 'labels opening scene as Hook');
});

test('selectAutopilotClipsLocally covers the entire movie chronologically for Ronaix preset', () => {
  const scenes = makeScenes(8, 30); // 240s
  const srt = [
    '1',
    '00:00:05,000 --> 00:00:25,000',
    'The mentor arrives to warn the hero about the ancient curse and first mission.',
    '',
    '2',
    '00:00:35,000 --> 00:00:55,000',
    'A huge ambush battle erupts inside the crowded underground club with sword fights!',
    '',
    '3',
    '00:01:05,000 --> 00:01:25,000',
    'The partner introduces the secret serum and explains the hidden origin.',
    '',
    '4',
    '00:01:35,000 --> 00:01:55,000',
    'Wait! Plot twist — the villain reveals the truth that his mother is still alive!',
    '',
    '5',
    '00:02:05,000 --> 00:02:25,000',
    'A rooftop chase and gun fight erupt as bullets blast through the glass.',
    '',
    '6',
    '00:02:35,000 --> 00:02:55,000',
    'Turns out the trusted spy was a traitor executing the ritual plan all along!',
    '',
    '7',
    '00:03:05,000 --> 00:03:25,000',
    'The final showdown begins on the altar with one last chance to save the world!',
    '',
    '8',
    '00:03:35,000 --> 00:03:55,000',
    'After the dust settles, the hero walks off ready for whatever comes next.',
  ].join('\n');

  const result = selectAutopilotClipsLocally(scenes, 240, 'min_2', srt, 'ronaix_suspense');
  const kept = result.filter((c) => c.keep);

  assert.ok(kept.length >= 6, 'covers beats across the whole movie');
  // Strictly chronological order
  for (let i = 1; i < kept.length; i += 1) {
    assert.ok(kept[i].startSec >= kept[i - 1].startSec, 'kept clips stay strictly chronological');
  }
  // Covers opening, middle, and ending
  assert.ok(kept[0].startSec < 60, 'covers Act 1 opening');
  assert.ok(kept.some((c) => c.startSec >= 60 && c.startSec < 180), 'covers Act 2 middle twists/action');
  assert.ok(kept[kept.length - 1].startSec >= 180, 'covers Act 3 finale/ending');

  const ronaixSpecials = new Set(['Action Set-Piece', 'Plot Twist', 'Final Showdown']);
  assert.ok(
    kept.some((c) => ronaixSpecials.has(c.category)),
    `expected Ronaix beat categories, got ${kept.map((c) => c.category).join(', ')}`
  );
  assert.ok(
    kept.some((c) => c.voiceoverLine.includes('[Comedy pause]')),
    'marks peak action/twist beats with comedy pause cue'
  );
});

test('built-in presets disable subtitle burn-in by default and packaging builds titles', () => {
  for (const preset of BUILTIN_AUTOPILOT_PRESETS) {
    assert.equal(preset.config.exportSettings.burnSubtitles, false);
    assert.equal(preset.config.autoDownloadMp4, true);
  }

  const ronaixPreset = BUILTIN_AUTOPILOT_PRESETS.find((p) => p.id === 'preset_ronaix_15m');
  assert.ok(ronaixPreset, 'includes upgraded 15-min Ronaix full-movie preset');
  assert.equal(ronaixPreset.config.targetLength, 'min_15');
  assert.equal(ronaixPreset.config.exportSettings.resolution, '1920x1080');
  assert.equal(ronaixPreset.config.exportSettings.fps, 30);
  assert.equal(ronaixPreset.config.exportSettings.transition, 'hard_cut');
  assert.equal(ronaixPreset.config.exportSettings.originalAudioVolume, 0.22);
  assert.equal(ronaixPreset.config.exportSettings.burnSubtitles, false);

  const ronaixPkg = buildFallbackPackaging('Night Signal', makeScenes(3, 10), 'ronaix_suspense');
  assert.equal(ronaixPkg.titleOptions.length, 3);
  assert.equal(ronaixPkg.selectedTitle, 'What Is Night Signal Even About? | Full Recap');

  const orakuPreset = BUILTIN_AUTOPILOT_PRESETS.find((p) => p.id === 'preset_oraku_15m');
  assert.ok(orakuPreset, 'includes upgraded 15-min OrakuTV preset');
  assert.equal(orakuPreset.config.targetLength, 'min_15');
  assert.equal(orakuPreset.config.exportSettings.transition, 'hard_cut');
  assert.equal(orakuPreset.config.exportSettings.originalAudioVolume, 0.25);

  const orakuPkg = buildFallbackPackaging('Night Signal', makeScenes(3, 10), 'orakutv_fast');
  assert.equal(orakuPkg.titleOptions.length, 3);
  assert.ok(orakuPkg.selectedTitle.includes('Night Signal'));
  assert.ok(orakuPkg.selectedTitle.toLowerCase().includes('idiot') || orakuPkg.selectedTitle.toLowerCase().includes('ragebait'));

  const pkg = buildFallbackPackaging('Night Signal', makeScenes(3, 10), 'ending_explained');
  assert.equal(pkg.titleOptions.length, 3);
  assert.ok(pkg.selectedTitle.includes('Night Signal'));
  assert.ok(pkg.selectedTitle.includes('Ending Explained'));
});
