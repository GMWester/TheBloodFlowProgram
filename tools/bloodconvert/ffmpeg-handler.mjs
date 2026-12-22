// What BloodFlow adds to upstream's FFmpeg handler (src/handlers/FFmpeg.ts of p2r3/convert).
//
// Our methods go around upstream's: upstream's `doConvert` and `init` keep their code under another
// name, and ours, under the names the converter calls, use them. So whatever upstream does inside
// them may change. (On 2026-12-20 a new first line in doConvert, for splitting audiobooks into
// chapters, broke an edit that wanted to find one line right at its start: three daily builds
// failed.) What ours need from upstream's is their parameters, and those are checked.
//
// - Several files: upstream joins all files it is given into one output (made for turning a sequence
//   of pictures into a video). Several videos or sounds then came out as one joined file, and every
//   input sat in one FFmpeg's memory at once, which crashed BloodConvert with big files. Each file is
//   converted on its own instead, unless still pictures become a video or an animation.
// - DTS, TrueHD, MLP, and FLAC in MP4: FFmpeg calls these experimental and refuses them unless it
//   gets -strict -2. Not given from the start: it also loosens other rules (the colours of JPEG).
// - TrueHD and MLP: FFmpeg gives them no sound MIME type, so upstream lists them as video, and TrueHD
//   as .truehd. They are sound, and TrueHD files end in .thd (in players and in all of BloodFlow).

const FILE = 'src/handlers/FFmpeg.ts';
const FILES = String.raw`inputFiles: FileData\[\],\s*inputFormat: FileFormat,\s*outputFormat: FileFormat,\s*`;
const END = String.raw`ctx\?: ConvertContext,?\s*\): Promise<FileData\[\]> \{`;
const CONVERT = new RegExp(String.raw`\n  async doConvert\(\s*${FILES}${END}`, 'g');
const WITH_ARGS = new RegExp(String.raw`\n  async doConvertWithArgs\(\s*${FILES}args\?: string\[\],\s*${END}`, 'g');
const INIT = /\n  async init\(\) \{/g;
const OPTIONS_FOR = /\n  static optionsFor\(\s*format: FileFormat,\s*video: string\[\],\s*audio: string\[\],?\s*\)/g;

const DO_CONVERT = `
  // BloodFlow: goes around upstream's doConvert, see tools/bloodconvert/ffmpeg-handler.mjs in BloodFlow
  async doConvert(
    inputFiles: FileData[],
    inputFormat: FileFormat,
    outputFormat: FileFormat,
    ctx?: ConvertContext,
  ): Promise<FileData[]> {
    let args: string[] | undefined;
    const convert = async (files: FileData[]) => {
      if (!args) {
        try {
          return await this.upstreamDoConvert(files, inputFormat, outputFormat, ctx);
        } catch (e) {
          // "The encoder 'dca' is experimental ..., add '-strict -2' if you want to use it."
          if (!/ is experimental[^\\n]*-strict/.test(e instanceof Error ? e.message : String(e))) throw e;
          ctx?.log("FFmpeg calls this experimental: trying again with that allowed");
          args = ["-strict", "-2"];
        }
      }
      return this.doConvertWithArgs(files, inputFormat, outputFormat, args, ctx);
    };

    const stills = inputFormat.mime === "image/png" || inputFormat.mime === "image/jpeg";
    const outCategories = Array.isArray(outputFormat.category) ? outputFormat.category : [outputFormat.category];
    const moving = outCategories.includes(Category.VIDEO) || ["image/gif", "image/apng", "image/webp"].includes(outputFormat.mime);
    if (inputFiles.length < 2 || (stills && moving)) return convert(inputFiles);

    const out: FileData[] = [];
    for (const [i, file] of inputFiles.entries()) {
      ctx?.log(\`File \${i + 1} of \${inputFiles.length}: \${file.name}\`);
      out.push(...(await convert([file])));
    }
    return out;
  }
`;

const DO_INIT = `
  // BloodFlow: TrueHD and MLP are sound, and TrueHD files end in .thd
  async init() {
    await this.upstreamInit();
    for (const f of this.supportedFormats) {
      if (f.internal !== "truehd" && f.internal !== "mlp") continue;
      f.category = Category.AUDIO;
      if (f.internal === "truehd") f.extension = "thd";
      if (f.to) f.options = FFmpegHandler.optionsFor(f, [], []);
    }
  }
`;

/** Upstream's FFmpeg.ts with BloodFlow's additions. Throws when upstream changed what the essential ones need. */
export function patchFFmpegHandler(source, { warn = () => {} } = {}) {
  const once = (re) => (source.match(re) ?? []).length === 1;
  for (const [re, what] of [[CONVERT, 'doConvert'], [WITH_ARGS, 'doConvertWithArgs']]) {
    if (!once(re)) throw new Error(`${FILE}: upstream changed the parameters of ${what}, could not find ${re}`);
  }
  if (!/\bCategory\.VIDEO\b/.test(source)) throw new Error(`${FILE}: upstream changed its categories, no Category.VIDEO`);
  let out = source.replace(CONVERT, (m) => DO_CONVERT + m.replace('doConvert(', 'upstreamDoConvert('));
  if (once(INIT) && once(OPTIONS_FOR)) out = out.replace(INIT, (m) => DO_INIT + m.replace('init(', 'upstreamInit('));
  else warn(`${FILE}: init or optionsFor not found, TrueHD and MLP stay listed as video`);
  return out;
}
