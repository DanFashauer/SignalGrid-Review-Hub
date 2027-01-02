import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

// The small labels for a signal's state must be readable: WCAG AA asks for 4.5:1.
// The colours are read from the stylesheet and from Tailwind's own palette, so a
// change in either one is measured and not a copy of it.
const css = readFileSync(new URL("../index.css", import.meta.url), "utf8");
const palette = readFileSync(createRequire(import.meta.url).resolve("tailwindcss/theme.css"), "utf8");

type Rgb = [number, number, number];

const encode = (c: number): number => {
  const v = Math.min(1, Math.max(0, c));
  return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
};
const decode = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

function oklch(name: string): Rgb {
  const m = palette.match(new RegExp(`--color-${name}: oklch\\(([\\d.]+)% ([\\d.]+) ([\\d.]+)\\);`));
  assert.ok(m, `Tailwind has no oklch colour ${name}`);
  const [l, c, h] = [Number(m[1]) / 100, Number(m[2]), (Number(m[3]) * Math.PI) / 180];
  const [a, b] = [c * Math.cos(h), c * Math.sin(h)];
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    encode(4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S),
    encode(-1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S),
    encode(-0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S),
  ];
}

// Every value the stylesheet gives the token: the default block and the .dark block.
function grounds(token: string): Rgb[] {
  const found = [...css.matchAll(new RegExp(`^\\s*--${token}: ([\\d.]+) ([\\d.]+)% ([\\d.]+)%;`, "gm"))];
  assert.ok(found.length > 0, `no value for --${token}`);
  return found.map((m) => {
    const [h, s, l] = [Number(m[1]), Number(m[2]) / 100, Number(m[3]) / 100];
    const channel = (n: number): number => {
      const k = (n + h / 30) % 12;
      return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    };
    return [channel(0), channel(8), channel(4)];
  });
}

const luminance = ([r, g, b]: Rgb): number => 0.2126 * decode(r) + 0.7152 * decode(g) + 0.0722 * decode(b);

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

for (const state of ["nominal", "anomalous", "critical", "unknown"]) {
  test(`the ${state} signal label reaches 4.5:1 on the page and on a card`, () => {
    const rule = css.match(new RegExp(`\\.bg-signal-${state} \\{ @apply bg-([a-z]+-\\d+)/(\\d+) text-([a-z]+-\\d+) `));
    assert.ok(rule, `no rule .bg-signal-${state} in the expected form`);
    const [tint, alpha, text] = [oklch(rule[1]), Number(rule[2]) / 100, oklch(rule[3])];
    for (const token of ["background", "card"]) {
      for (const ground of grounds(token)) {
        const chip = tint.map((c, i) => c * alpha + ground[i] * (1 - alpha)) as Rgb;
        const ratio = contrast(text, chip);
        assert.ok(ratio >= 4.5, `${state} on ${token}: ${ratio.toFixed(2)}:1`);
      }
    }
  });
}
