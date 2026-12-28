import type { Point } from "./config";

// India Post final DIGIPIN grid, read north to south. Each symbol appends
// two base-4 digits (one per axis). The returned point is the cell center.
// https://github.com/INDIAPOST-gov/digipin/blob/main/src/digipin.js
const alphabet = "FC98J327K456LMPT";
export function decodeDigipin(input: string): Point | null {
  const code = input.trim().toUpperCase();
  if (!/^[23456789CJKLMPFT]{10}$/.test(code)) return null;
  let x = 0,
    y = 0;
  for (const symbol of code) {
    const index = alphabet.indexOf(symbol);
    x = x * 4 + (index % 4);
    y = y * 4 + 3 - Math.floor(index / 4);
  }
  const width = 36 / 4 ** 10;
  return [Number((63.5 + (x + 0.5) * width).toFixed(6)), Number((2.5 + (y + 0.5) * width).toFixed(6))];
}

// Keep code-like input out of address autocomplete, including partial pastes.
// Older printed examples group symbols 3–3–4. Normalize only that layout.
export function digipinInput(text: string) {
  const value = text.trim().toUpperCase();
  const raw = value.replace(/^DIGI\s*PIN\s*[:#-]?\s*/, "");
  if (raw === value && /^\d{3}[ -]?\d{3}$/.test(raw)) return null;
  const code = raw.replace(/^([A-Z0-9]{3})([ -])([A-Z0-9]{3})\2([A-Z0-9]{4})$/, "$1$3$4");
  const point = decodeDigipin(code);
  if (point) return { code, point };
  if (
    value !== raw ||
    /^(?=.*\d)[A-Z0-9]{10}$/.test(code) ||
    /^(?=.*\d)[23456789CJKLMPFT]{8,}[^\s]{0,3}$/.test(raw) ||
    /^(?=.*\d)[23456789CJKLMPFT]{3}[- ][23456789CJKLMPFT -]{0,9}$/.test(raw) ||
    (/^[23456789CJKLMPFT]{3,9}$/.test(raw) && /[A-Z]/.test(raw) && /\d/.test(raw))
  )
    return { code, point: null };
  return null;
}
