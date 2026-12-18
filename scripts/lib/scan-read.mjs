// Reading a file a gate SCANS: only "it is not there" may skip it.
//
// THE DEFECT. The launch gates read each scanned file like this:
//
//     let body;
//     try { body = readFileSync(f, "utf8"); } catch { continue; }
//
// and so treated EVERY read failure as "nothing to scan". A file that exists but cannot be read (mode 000, a
// permission error, a path component that is a file) was therefore dropped from the scan without a word, and
// the gate reported green about text it never looked at. A missing file is a different matter: the scan roots
// are listings, a file can vanish between the listing and the read, and ENOENT is the one answer that really
// means "there is nothing here to scan".
//
// THE RULE. ENOENT returns null (skip it). Any other failure throws ScanReadError, which names the file and the
// error code, so the gate exits non-zero. An unknown is never an absence.
import { readFileSync } from "node:fs";

export class ScanReadError extends Error {
  constructor(path, code, cause) {
    super(
      `${path}: could not be read (${code ?? "unknown error"}). A scanned file that cannot be read is a failure, ` +
        "not a skip: only a missing file (ENOENT) may be skipped.",
    );
    this.name = "ScanReadError";
    this.path = path;
    this.code = code ?? null;
    this.cause = cause;
  }
}

/** The file's text, or null when it does not exist. Anything else that stops the read throws ScanReadError. */
export function readScanned(path, encoding = "utf8", read = readFileSync) {
  try {
    return read(path, encoding);
  } catch (e) {
    if (e && e.code === "ENOENT") return null;
    throw new ScanReadError(String(path), e && e.code, e);
  }
}
