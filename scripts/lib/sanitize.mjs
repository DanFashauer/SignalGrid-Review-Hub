// Blank comments and mask string-literal CONTENTS, in ONE left-to-right walk.
//
// Shared by scripts/check-nan-fail-open.mjs and scripts/check-posed-bounds.mjs.
// Both gates quote the defective shape they hunt for — in their own headers, in
// their self-test fixtures, and in the fix commits — so a gate that matched raw
// text would fire on the prose explaining the bug and punish writing the
// explanation down.
//
// ONE PASS, NOT TWO, and that is the whole design. A comment stripper that cuts at
// the first `//` slices its own `l.indexOf("//")` in half, leaving an unterminated
// quote that throws every subsequent literal out of phase; the masker then blanks
// the code and preserves the strings — exactly inverted. check-nan-fail-open did
// that on its first run and reported two false positives on itself.
//
// Newlines are preserved so reported line numbers stay true.
//
// One copy, not two: a broken helper here fails BOTH gates' self-tests loudly,
// which is a better failure than two copies drifting apart quietly.

/**
 * @param {string} text source text
 * @returns {string} same length in lines, comments blanked, literal contents masked
 */
export function sanitize(text) {
  let out = "";
  let i = 0;
  const keepNewlines = (chunk) => chunk.replace(/[^\n]/g, " ");

  // Walk a backtick template starting AFTER its opening backtick: prose is masked,
  // `${...}` expressions are walked as live code (recursively), `\${` is inert prose.
  // Reaching EOF inside the template or an expression emits nothing extra.
  const template = () => {
    out += "`";
    i += 1;
    while (i < text.length) {
      if (text[i] === "\\") {
        out += keepNewlines(text.slice(i, i + 2));
        i += 2;
        continue;
      }
      if (text[i] === "`") {
        out += "`";
        i += 1;
        return;
      }
      if (text[i] === "$" && text[i + 1] === "{") {
        out += "${";
        i += 2;
        code(true);
        if (i < text.length) {
          out += "}";
          i += 1;
        }
        continue;
      }
      out += text[i] === "\n" ? "\n" : " ";
      i += 1;
    }
  };

  // A `/` starts a regex literal (not division) when the last code token is an operator, an opening
  // bracket, nothing, or one of these keywords. Masked strings/templates end in their quote, so they
  // read as an operand (division), which is what they are.
  const REGEX_AFTER_WORD = /(?:^|[^\w$])(?:return|typeof|instanceof|in|of|new|delete|void|throw|case|do|else|yield|await)$/;
  // Scans backwards from the end of `out` (masked output is mostly spaces, so a trailing-whitespace
  // regex over all of it backtracks quadratically — it hung the NaN gate on the full tree).
  const regexAllowedHere = () => {
    let k = out.length - 1;
    while (k >= 0 && /\s/.test(out[k])) k -= 1;
    if (k < 0) return true;
    // Only unambiguous expression-start punctuation opens a regex. `}` `)` `]` and arithmetic
    // operators are left out on purpose: after them a `/` is far more often division (an object
    // literal, a postfix ++/--), and a regex misread as division only costs what mainline costs.
    if ("(,=:[!&|?{;".includes(out[k])) return true;
    if (!/[\w$]/.test(out[k])) return false;
    return REGEX_AFTER_WORD.test(out.slice(Math.max(0, k - 11), k + 1));
  };
  // End index (exclusive, flags included) of the regex literal opening at i, or -1 when the line ends
  // first (then it was not a regex). Braces, quotes and backticks inside it are pattern characters:
  // counting them as code is how `${/[{]/.test(v)}` used to unbalance the interpolation and mask
  // every line after it (#2599 review).
  const regexEnd = (start) => {
    let j = start + 1;
    let inClass = false;
    while (j < text.length) {
      const ch = text[j];
      if (ch === "\n") return -1;
      if (ch === "\\") { j += 2; continue; }
      if (inClass) { if (ch === "]") inClass = false; }
      else if (ch === "[") inClass = true;
      else if (ch === "/") {
        j += 1;
        while (j < text.length && /[a-z]/i.test(text[j])) j += 1;
        return j;
      }
      j += 1;
    }
    return -1;
  };

  // Walk code. With inExpr, stop (without consuming) at the `}` that closes the interpolation.
  const code = (inExpr) => {
    let depth = 0;
    while (i < text.length) {
      const c = text[i];
      const next = text[i + 1];
      if (c === "/" && next === "/") {
        const nl = text.indexOf("\n", i);
        const stop = nl === -1 ? text.length : nl;
        out += keepNewlines(text.slice(i, stop));
        i = stop;
        continue;
      }
      if (c === "/" && next === "*") {
        const close = text.indexOf("*/", i + 2);
        const stop = close === -1 ? text.length : close + 2;
        out += keepNewlines(text.slice(i, stop));
        i = stop;
        continue;
      }
      // Regex literals are recognised ONLY inside a `${...}` interpolation, the one place a
      // misread brace unbalances the walk (#2599 review). Code outside templates is walked exactly
      // as before this change, so no heuristic here can mask a line mainline would have shown.
      if (inExpr && c === "/" && regexAllowedHere()) {
        const end = regexEnd(i);
        if (end !== -1) {
          // Kept verbatim, as before: only its characters stop counting as braces/quotes.
          out += text.slice(i, end);
          i = end;
          continue;
        }
      }
      if (c === "`") {
        template();
        continue;
      }
      if (c === '"' || c === "'") {
        const quote = c;
        out += c;
        i += 1;
        while (i < text.length) {
          if (text[i] === "\\") {
            // Mask the escape but keep a newline it escapes (a line continuation), so line numbers stay true.
            out += keepNewlines(text.slice(i, i + 2));
            i += 2;
            continue;
          }
          if (text[i] === quote) {
            out += quote;
            i += 1;
            break;
          }
          out += text[i] === "\n" ? "\n" : " ";
          i += 1;
        }
        continue;
      }
      if (inExpr) {
        if (c === "{") depth += 1;
        else if (c === "}") {
          if (depth === 0) return;
          depth -= 1;
        }
      }
      out += c;
      i += 1;
    }
  };

  code(false);
  return out;
}
