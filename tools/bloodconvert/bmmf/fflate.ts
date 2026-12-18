// BloodFlow: the zlib functions lib/bmmf.js reads from `fflate` when it loads (the converter's
// own fflate package). Imported before it by ../bmmf.ts.
import { zlibSync, unzlibSync } from "fflate";

(globalThis as unknown as { fflate: unknown }).fflate = { zlibSync, unzlibSync };
