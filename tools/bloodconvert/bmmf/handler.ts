// @ts-nocheck
// BloodFlow: Blood Media Multi Files (.bmmf), BloodFlow's own format for videos and sound (made by
// BloodExtractor, BloodMedia and BloodReEncoder; the format is described in FORMAT-bmmf.md on
// BloodExtractor's branch of https://github.com/GMWester/TheBloodFlowProgram). This handler turns a
// .bmmf into the Matroska stream it holds, and Matroska into a .bmmf, so .bmmf converts to and from
// everything the converter does with Matroska. Nothing is decoded: every packet stays as it is.
// Added by tools/bloodconvert/patch-upstream.mjs. GPL-2.0-only, like the scripts in ./bmmf/.
import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import type { ConvertContext } from "../ui/ProgressStore.ts";
import "./bmmf/fflate.ts";
import "./bmmf/ebml.js";
import "./bmmf/xz.js";
import "./bmmf/bmmf.js";

const BMMF_FORMAT = { name: "Blood Media Multi File", format: "bmmf", extension: "bmmf", mime: "application/x-bmmf", category: ["video", "audio"] };
const MATROSKA = { name: "Matroska / WebM", format: "matroska", extension: "mkv", mime: "video/x-matroska", category: "video" };

function reader(b: Uint8Array) {
  return {
    size: b.length,
    read: (from: number, to: number) => Promise.resolve(b.subarray(from, Math.min(to, b.length))),
    readSync: (from: number, to: number) => b.subarray(from, Math.min(to, b.length)),
  };
}

class bmmfHandler implements FormatHandler {
  public readonly name = "bmmf";
  public supportedFormats: FileFormat[] = [
    { ...BMMF_FORMAT, internal: "bmmf", from: true, to: true, lossless: true },
    { ...MATROSKA, internal: "matroska", from: true, to: true, lossless: true },
  ];
  public ready = false;

  async init() {
    this.ready = !!globalThis.BMMF;
  }

  async doConvert(inputFiles: FileData[], inputFormat: FileFormat, outputFormat: FileFormat, ctx?: ConvertContext): Promise<FileData[]> {
    const B = globalThis.BMMF;
    const out: FileData[] = [];
    for (const [i, file] of inputFiles.entries()) {
      if (inputFiles.length > 1) ctx?.log(`File ${i + 1} of ${inputFiles.length}: ${file.name}`);
      const base = file.name.replace(/\.[^.]+$/, "");
      if (outputFormat.internal === "bmmf") {
        // a .bmmf already: as it is
        if (B.sniff(file.bytes)) { out.push({ name: base + ".bmmf", bytes: file.bytes }); continue; }
        out.push({ name: base + ".bmmf", bytes: await B.fromMatroska(reader(file.bytes), { writer: "BloodConvert" }) });
      } else {
        const view = await B.matroskaView(reader(file.bytes));
        out.push({ name: base + ".mkv", bytes: view.readSync(0, view.size) });
      }
    }
    return out;
  }
}

export default bmmfHandler;
