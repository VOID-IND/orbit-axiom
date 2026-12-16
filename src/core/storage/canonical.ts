/**
 * VOID Core measures a record as canonical JSON: keys sorted, no spaces, every non-ASCII character escaped as
 * \uXXXX (astral characters as two escapes). It rejects records above 16 KiB of that form, so size checks here
 * must use the same form, not UTF-8 length.
 */
const SHORT: Record<string, string> = { '"': '\\"', "\\": "\\\\", "\n": "\\n", "\r": "\\r", "\t": "\\t", "\b": "\\b", "\f": "\\f" };

function quote(text: string): string {
  let out = '"';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    const code = text.charCodeAt(i);
    if (SHORT[ch]) out += SHORT[ch];
    else if (code < 0x20 || code > 0x7e) out += `\\u${code.toString(16).padStart(4, "0")}`;
    else out += ch;
  }
  return `${out}"`;
}

export function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "string": return quote(value);
    case "number":
      if (!Number.isFinite(value)) throw new TypeError("Numbers must be finite.");
      return String(value);
    case "boolean": return value ? "true" : "false";
    case "object": {
      if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item === undefined ? null : item)).join(",")}]`;
      const entries = Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => `${quote(k)}:${canonicalJson(v)}`);
      return `{${entries.join(",")}}`;
    }
    default: throw new TypeError(`Cannot serialize a ${typeof value}.`);
  }
}

/** Bytes Core counts for a record. Canonical JSON is pure ASCII, so characters equal bytes. */
export function canonicalSize(value: unknown): number {
  return canonicalJson(value).length;
}

/**
 * Fast 64 bit non-cryptographic hash (cyrb53) for change detection between saves. Chunks are compared by this
 * value to decide which to rewrite. It is not a security boundary.
 */
export function contentHash(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
}
