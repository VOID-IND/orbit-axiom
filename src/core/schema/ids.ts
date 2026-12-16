export const ID_PREFIXES = ["doc", "pag", "lay", "ent", "prt", "rel", "plc", "rte", "ann", "grp", "dts", "cht", "ref", "col"] as const;
export type IdPrefix = (typeof ID_PREFIXES)[number];

/** Stable ids look like `ent_k3j9x0a2b7qz`: a three letter kind, an underscore and 12 lowercase base36 characters. */
export const ID_PATTERN = /^[a-z]{3}_[a-z0-9]{12}$/;
const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

export interface IdGen {
  next(prefix: IdPrefix): string;
}

export function randomIdGen(): IdGen {
  return {
    next(prefix) {
      const bytes = new Uint8Array(12);
      globalThis.crypto.getRandomValues(bytes);
      let out = "";
      for (const byte of bytes) out += ALPHABET[byte % ALPHABET.length];
      return `${prefix}_${out}`;
    },
  };
}

/** Deterministic ids for tests and snapshots. */
export function sequentialIdGen(seed = 0): IdGen {
  let n = seed;
  return {
    next(prefix) {
      n += 1;
      return `${prefix}_${n.toString(36).padStart(12, "0")}`;
    },
  };
}

export function isId(value: unknown, prefix?: IdPrefix): value is string {
  return typeof value === "string" && ID_PATTERN.test(value) && (prefix === undefined || value.startsWith(`${prefix}_`));
}

/** Temporary names that agents and importers use inside one batch, such as `$web`. */
export const TEMP_REF_PATTERN = /^\$[A-Za-z][A-Za-z0-9_-]{0,31}$/;
