// ffmpeg-handler.mjs on a handler shaped like upstream's: `node --test tools/bloodconvert/ffmpeg-handler.test.mjs`
// (Node 22.18 or newer: the patched TypeScript is run as it is). `ONE_LINE` is upstream's doConvert up to
// 2026-12-17, `WITH_CHAPTERS` the one since p2r3/convert#834, which broke the edit this replaces.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { patchFFmpegHandler } from './ffmpeg-handler.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ffmpeg-handler-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));

const ONE_LINE = '    return this.doConvertWithArgs(inputFiles, inputFormat, outputFormat, undefined, ctx);';
const WITH_CHAPTERS = `    if (ctx?.options?.splitChapters && outputFormat.internal === "mp3")
      return this.#convertChapters(inputFiles, inputFormat, outputFormat, ctx);
${ONE_LINE}`;
const upstream = (body) => `import { Category } from "./Formats.mts";
type FileData = { name: string; bytes: Uint8Array };
type FileFormat = { internal: string; mime: string; extension: string; category: string | string[]; to: boolean; options?: object };
type ConvertContext = { options?: Record<string, unknown>; log(text: string, level?: string): void };

class FFmpegHandler {
  public supportedFormats: FileFormat[] = [];
  public calls: { files: string[]; args?: string[] }[] = [];
  public broken = "";

  static optionsFor(
    format: FileFormat,
    video: string[],
    audio: string[],
  ) {
    return format.category === Category.VIDEO ? { width: true, sampleRate: true } : { sampleRate: true };
  }

  async init() {
    const list = [["dts", "dts", "audio"], ["mlp", "mlp", "video"], ["truehd", "truehd", "video"], ["matroska", "mkv", "video"]];
    this.supportedFormats = list.map(([internal, extension, category]) => {
      const f: FileFormat = { internal, extension, category, mime: category + "/" + internal, to: true };
      f.options = FFmpegHandler.optionsFor(f, [], []);
      return f;
    });
  }

  async doConvert(
    inputFiles: FileData[],
    inputFormat: FileFormat,
    outputFormat: FileFormat,
    ctx?: ConvertContext,
  ): Promise<FileData[]> {
${body}
  }

  async #convertChapters(
    inputFiles: FileData[],
    inputFormat: FileFormat,
    outputFormat: FileFormat,
    ctx?: ConvertContext,
  ): Promise<FileData[]> {
    return inputFiles.flatMap((f) => [1, 2].map((n) => ({ name: f.name + " chapter " + n, bytes: f.bytes })));
  }

  async doConvertWithArgs(
    inputFiles: FileData[],
    inputFormat: FileFormat,
    outputFormat: FileFormat,
    args?: string[],
    ctx?: ConvertContext,
  ): Promise<FileData[]> {
    this.calls.push({ files: inputFiles.map((f) => f.name), args });
    if (this.broken) throw this.broken;
    if (outputFormat.internal === "dts" && !args?.includes("-strict"))
      throw "[dca @ 0x1] The encoder 'dca' is experimental but experimental codecs are not enabled, add '-strict -2' if you want to use it.\\nConversion failed!\\n";
    return [{ name: inputFiles.map((f) => f.name).join("+") + " as " + outputFormat.extension, bytes: new Uint8Array(1) }];
  }
}

export default FFmpegHandler;
`;
fs.writeFileSync(path.join(tmp, 'Formats.mts'), 'export const Category = { VIDEO: "video", AUDIO: "audio", IMAGE: "image" };\n');
let n = 0;
async function handler(body = WITH_CHAPTERS) {
  const file = path.join(tmp, `handler${++n}.mts`), warnings = [];
  fs.writeFileSync(file, patchFFmpegHandler(upstream(body), { warn: (w) => warnings.push(w) }));
  const h = new (await import(pathToFileURL(file))).default();
  await h.init();
  assert.deepEqual(warnings, []);
  return h;
}
const files = (...names) => names.map((name) => ({ name, bytes: new Uint8Array(1) }));
const f = (internal, category, mime = `${category}/${internal}`) => ({ internal, extension: internal, category, mime, to: true });
const WAV = f('wav', 'audio'), PNG = f('png', 'image', 'image/png'), MP4 = f('mp4', 'video'), MP3 = f('mp3', 'audio'), DTS = f('dts', 'audio'), GIF = f('gif', ['image', 'video'], 'image/gif');
const context = (options = {}) => { const log = []; return { options, log: (t) => log.push(t), lines: log }; };

for (const [when, body] of [['before chapter splitting', ONE_LINE], ['with chapter splitting', WITH_CHAPTERS]]) {
  test(`${when}: several files are converted one by one`, async () => {
    const h = await handler(body), ctx = context();
    const out = await h.doConvert(files('a', 'b', 'c'), WAV, MP3, ctx);
    assert.deepEqual(out.map((o) => o.name), ['a as mp3', 'b as mp3', 'c as mp3']);
    assert.deepEqual(h.calls.map((c) => c.files), [['a'], ['b'], ['c']]);
    assert.deepEqual(ctx.lines, ['File 1 of 3: a', 'File 2 of 3: b', 'File 3 of 3: c']);
  });
  test(`${when}: still pictures that become a video or an animation stay together`, async () => {
    const h = await handler(body);
    await h.doConvert(files('1', '2'), PNG, MP4);
    await h.doConvert(files('1', '2'), PNG, GIF);
    await h.doConvert(files('1', '2'), PNG, f('bmp', 'image'));
    assert.deepEqual(h.calls.map((c) => c.files), [['1', '2'], ['1', '2'], ['1'], ['2']]);
  });
  test(`${when}: one file is one conversion, as upstream asks for it`, async () => {
    const h = await handler(body);
    assert.deepEqual((await h.doConvert(files('a'), WAV, MP3)).map((o) => o.name), ['a as mp3']);
    assert.deepEqual(h.calls, [{ files: ['a'], args: undefined }]);
  });
}

test('what FFmpeg calls experimental is allowed once FFmpeg asks for it, and at once for the files after', async () => {
  const h = await handler(), ctx = context();
  assert.deepEqual((await h.doConvert(files('a', 'b'), WAV, DTS, ctx)).map((o) => o.name), ['a as dts', 'b as dts']);
  assert.deepEqual(h.calls, [{ files: ['a'], args: undefined }, { files: ['a'], args: ['-strict', '-2'] }, { files: ['b'], args: ['-strict', '-2'] }]);
  assert.equal(ctx.lines.filter((l) => /experimental/.test(l)).length, 1);
});

test('any other failure is passed on as it is, without a second try', async () => {
  const h = await handler();
  for (const broken of ['Unknown encoder\nConversion failed!\n', new Error('stopped')]) {
    h.broken = broken; h.calls = [];
    await assert.rejects(async () => h.doConvert(files('a', 'b'), WAV, DTS), (e) => e === broken);
    assert.equal(h.calls.length, 1);
  }
});

test("upstream's chapter splitting still runs", async () => {
  const h = await handler();
  const out = await h.doConvert(files('book', 'other'), WAV, MP3, context({ splitChapters: true }));
  assert.deepEqual(out.map((o) => o.name), ['book chapter 1', 'book chapter 2', 'other chapter 1', 'other chapter 2']);
  assert.deepEqual(h.calls, []);
});

test('TrueHD and MLP are sound, and TrueHD files end in .thd', async () => {
  const h = await handler();
  assert.deepEqual(h.supportedFormats.map((x) => [x.internal, x.extension, x.category, x.options]), [
    ['dts', 'dts', 'audio', { sampleRate: true }], ['mlp', 'mlp', 'audio', { sampleRate: true }],
    ['truehd', 'thd', 'audio', { sampleRate: true }], ['matroska', 'mkv', 'video', { width: true, sampleRate: true }]]);
});

test('other parameters stop the build; an init that cannot be found only leaves the list as it is', () => {
  const source = upstream(WITH_CHAPTERS), warnings = [], warn = (w) => warnings.push(w);
  for (const [from, to] of [
    ['async doConvert(\n    inputFiles: FileData[],', 'async doConvert(\n    job: Job,\n    inputFiles: FileData[],'],
    ['    args?: string[],\n    ctx?', '    extra?: Extra,\n    ctx?'],
    ['async doConvert(', 'async convert('],
  ]) {
    assert.ok(source.includes(from));
    assert.throws(() => patchFFmpegHandler(source.replace(from, to), { warn }), /upstream changed/);
  }
  assert.deepEqual(warnings, []);
  const out = patchFFmpegHandler(source.replace('async init()', 'async setUp()'), { warn });
  assert.match(out, /upstreamDoConvert/);
  assert.doesNotMatch(out, /upstreamInit/);
  assert.equal(warnings.length, 1);
});
