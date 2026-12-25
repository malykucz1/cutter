import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { addRange, coversRange, getKeptSegments, subtractRange } from '../src/utils/ranges.ts';

const core = createRequire(import.meta.url)('../electron/ffmpegCore.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cutter-test-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const R = (start, end) => ({ start, end });

test('ranges merge, split and leave the kept parts', () => {
  assert.deepEqual(addRange([R(1, 2), R(5, 6)], R(1.5, 3)), [R(1, 3), R(5, 6)]);
  assert.deepEqual(subtractRange([R(1, 5)], R(2, 3)), [R(1, 2), R(3, 5)]);
  assert.equal(coversRange([R(1, 3)], R(1, 2)), true);
  assert.equal(coversRange([R(1, 3)], R(2, 4)), false);
  assert.deepEqual(getKeptSegments({ trimStart: 1, trimEnd: 7, cuts: [R(0, 2), R(3, 4)] }), [R(2, 3), R(4, 7)]);
  assert.deepEqual(getKeptSegments({ trimStart: 1, trimEnd: 2, cuts: [R(0, 3)] }), []);
});

async function exportClip(options, name = 'out.mp4', input) {
  const source = input ?? (await core.ensureSampleClip());
  const out = path.join(dir, name);
  await core.runExport(source, await core.probeMedia(source), options, out).promise;
  return out;
}

function streamDuration(file, type) {
  const args = ['-v', 'error', '-select_streams', type, '-show_entries', 'stream=duration', '-of', 'csv=p=0', file];
  return parseFloat(execFileSync('ffprobe', args).toString());
}

function meanVolume(file, start, length) {
  const r = execFileSync(
    'ffmpeg',
    ['-ss', `${start}`, '-t', `${length}`, '-i', file, '-af', 'astats=metadata=1,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=-', '-f', 'null', '-'],
    { stdio: ['ignore', 'pipe', 'ignore'] },
  ).toString();
  return Number(r.trim().split('RMS_level=').pop());
}

test('cuts the middle out and silences only the muted part, in sync', async () => {
  // Kept 0-2 and 4-8, muted 5-6 of the source, which is 3-4 of the result
  const out = await exportClip({ format: 'mp4', segments: [R(0, 2), R(4, 8)], mutes: [R(5, 6)] });
  assert.ok(Math.abs(streamDuration(out, 'v') - 6) < 0.1);
  assert.ok(Math.abs(streamDuration(out, 'a') - 6) < 0.1);
  assert.ok(!(meanVolume(out, 3.2, 0.6) > -80));
  assert.ok(meanVolume(out, 2.2, 0.6) > -50);
  assert.ok(meanVolume(out, 4.2, 0.6) > -50);
});

test('cuts combine with trim, speed, crop and GIF', async () => {
  const edit = { segments: [R(1, 2), R(3, 4), R(5, 7)], speed: 2, crop: { x: 0.25, y: 0, w: 0.5, h: 1 } };
  assert.ok(Math.abs(streamDuration(await exportClip({ ...edit, format: 'mp4' }, 'fast.mp4'), 'v') - 2) < 0.1);
  assert.ok(Math.abs(streamDuration(await exportClip({ ...edit, format: 'gif' }, 'a.gif'), 'v') - 2) < 0.2);
});

test('works on a video without sound', async () => {
  const silent = path.join(dir, 'silent.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-i', await core.ensureSampleClip(), '-an', '-c', 'copy', silent]);
  const out = await exportClip({ format: 'mp4', segments: [R(0, 1), R(2, 3)], mutes: [R(0, 1)] }, 's.mp4', silent);
  assert.ok(Math.abs(streamDuration(out, 'v') - 2) < 0.1);
});

test('refuses empty exports and replacing the original', async () => {
  const source = await core.ensureSampleClip();
  const probe = await core.probeMedia(source);
  assert.throws(() => core.runExport(source, probe, { segments: [] }, path.join(dir, 'x.mp4')), /Nothing left/);
  assert.throws(() => core.runExport(source, probe, { segments: [R(0, 1)] }, source.toUpperCase()), /different file name/);
});

test('canceling keeps an existing file and leaves nothing behind', async () => {
  const source = await core.ensureSampleClip();
  const out = path.join(dir, 'keep.mp4');
  fs.writeFileSync(out, 'old');
  const { child, promise } = core.runExport(source, await core.probeMedia(source), { segments: [R(0, 8)] }, out);
  child.kill();
  await assert.rejects(promise);
  assert.equal(fs.readFileSync(out, 'utf8'), 'old');
  assert.equal(fs.existsSync(path.join(dir, 'keep.part.mp4')), false);
});
