/** Check decoded input before passing it to recursive schema parsers or serializers. */
export function checkInput(value: unknown, depth = 0, budget = { left: 500000 }): void {
  if (depth > 32 || --budget.left < 0) throw Error("JSON is too deeply nested or too large.");
  if (typeof value === "number" && !Number.isFinite(value)) throw Error("Expected a finite number.");
  if (typeof value === "string" && value.includes("\0")) throw Error("Unexpected null character.");
  if (value && typeof value === "object") {
    for (const key of Object.keys(value)) {
      if (key.includes("\0") || key === "__proto__" || key === "constructor" || key === "prototype")
        throw Error("Unsupported JSON key.");
      checkInput((value as Record<string, unknown>)[key], depth + 1, budget);
    }
  }
}
