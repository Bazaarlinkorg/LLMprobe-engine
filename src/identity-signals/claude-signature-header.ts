// src/identity-signals/claude-signature-header.ts — the UNENCRYPTED header of an Anthropic thinking signature (v0.12.0).
//
// A signature is base64 protobuf: [1 = envelope version (absent on the 4.5-generation signatures)] [2 = sealed body]. The sealed body's
// first field is a plain header; its field 6 is the model id for the 4.5 – 5.0 generations ("claude-opus-4-5-20251101", "claude-opus-4-6",
// … "claude-fable-5"). The newest generation (fable-5.1 / 5.2, opus-5.5, sonnet-5.5, haiku-5.5) uses a compact header with no model id.
// Measured on genuine endpoints and several relays: consistent per model.
//
// 🔒 Only three things ever leave this module: the envelope version, the model id (only when it looks like a Claude model id) and whether
// the header is compact. The header may also carry an account id and UUIDs — those are never returned, stored or logged.
// Pure, zero I/O, never throws.

import { headerModelToCanonical } from "./common.js";

export interface SignatureHeader {
  /** Field 1 of the outer message; null on the 4.5-generation signatures that start with the sealed body. */
  envelope: number | null;
  /** The model id from the header, or null (compact header, or a value that is not a Claude model id). */
  model: string | null;
  /** The header exists and carries no model id at all (the newest generation's format). */
  compact: boolean;
}

const MAX_SIG_CHARS = 64_000;
const MODEL_RE = /^claude-[a-z0-9]+(?:-[a-z0-9]+){1,6}$/;
const BASE64_RE = /^[A-Za-z0-9+/_-]+={0,2}$/;

interface Field { f: number; wt: number; v?: number; bytes?: Uint8Array }

function readVarint(b: Uint8Array, i: number): [number, number] | null {
  let x = 0;
  let shift = 0;
  for (let k = 0; k < 8; k++) {
    if (i >= b.length) return null;
    const c = b[i++];
    x += (c & 0x7f) * 2 ** shift;
    if ((c & 0x80) === 0) return [x, i];
    shift += 7;
  }
  return null;
}

/** Strict parse: any malformed field ends in null (a truncated or foreign blob is not a signature). */
function parse(b: Uint8Array): Field[] | null {
  const out: Field[] = [];
  let i = 0;
  while (i < b.length) {
    const t = readVarint(b, i);
    if (!t) return null;
    const [tag, j] = t;
    i = j;
    const f = Math.floor(tag / 8);
    const wt = tag & 7;
    if (f < 1) return null;
    if (wt === 0) {
      const v = readVarint(b, i);
      if (!v) return null;
      out.push({ f, wt, v: v[0] });
      i = v[1];
    } else if (wt === 2) {
      const n = readVarint(b, i);
      if (!n) return null;
      const end = n[1] + n[0];
      if (end > b.length) return null;
      out.push({ f, wt, bytes: b.subarray(n[1], end) });
      i = end;
    } else if (wt === 5) {
      if (i + 4 > b.length) return null;
      i += 4;
    } else if (wt === 1) {
      if (i + 8 > b.length) return null;
      i += 8;
    } else {
      return null;
    }
  }
  return out;
}

export function decodeSignatureHeader(sig: unknown): SignatureHeader | null {
  try {
    if (typeof sig !== "string" || sig.length < 16 || sig.length > MAX_SIG_CHARS || !BASE64_RE.test(sig)) return null;
    const buf = new Uint8Array(Buffer.from(sig.replace(/-/g, "+").replace(/_/g, "/"), "base64"));
    const top = parse(buf);
    if (!top) return null;
    const envField = top.find((x) => x.f === 1 && x.wt === 0);
    const sealed = top.find((x) => x.f === 2 && x.wt === 2);
    if (!sealed?.bytes) return null;
    const body = parse(sealed.bytes);
    if (!body) return null;
    const hdrField = body.find((x) => x.f === 1 && x.wt === 2);
    if (!hdrField?.bytes) return null;
    const hdr = parse(hdrField.bytes);
    if (!hdr) return null;
    // The header always carries the block kind as field 8; without it this is not a signature header.
    const kind = hdr.find((x) => x.f === 8 && x.wt === 2);
    if (!kind?.bytes) return null;
    const nameField = hdr.find((x) => x.f === 6 && x.wt === 2);
    let model: string | null = null;
    if (nameField?.bytes && nameField.bytes.length <= 64) {
      const s = Buffer.from(nameField.bytes).toString("latin1");
      if (MODEL_RE.test(s)) model = s;
    }
    return { envelope: envField?.v ?? null, model, compact: !nameField };
  } catch {
    return null;
  }
}

export const SIGNATURE_HEADER_VERSION = 1;

/** What the run's signatures say. Canonical model ids and counts only. */
export interface SignatureHeaderSummary {
  v: number;
  /** Signatures examined. */
  n: number;
  /** Signatures whose header could not be read. */
  unreadable: number;
  /** Distinct canonical model ids named by the headers, sorted. */
  models: string[];
  /** Headers in the newest generation's compact format. */
  compact: number;
}

/** `null` when there is no signature at all (nothing to say — never evidence). At most 20 signatures are read. */
export function summarizeSignatureHeaders(signatures: ReadonlyArray<string>): SignatureHeaderSummary | null {
  const list = signatures.filter((s) => typeof s === "string" && s.length > 0).slice(0, 20);
  if (list.length === 0) return null;
  const models = new Set<string>();
  let unreadable = 0;
  let compact = 0;
  for (const s of list) {
    const h = decodeSignatureHeader(s);
    if (!h) { unreadable++; continue; }
    if (h.compact) compact++;
    const c = headerModelToCanonical(h.model);
    if (c) models.add(c);
  }
  return { v: SIGNATURE_HEADER_VERSION, n: list.length, unreadable, models: [...models].sort(), compact };
}
