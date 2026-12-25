"""ES2019/2020 -> Tizen 5.0 (Chromium 63) JS & CSS transpilation helpers.

Pure Python stdlib transformations used by scripts/build_tizen.py:
- Bundles ES modules into one classic script (safe under file:// without CORS).
- Rewrites ES2019/2020 syntax: `catch {`, `globalThis`, `60_000`, `?.`, `??`
  including inside template literal `${...}` interpolations.
- Prepends Tizen 5.0-5.5 polyfills (replaceChildren, matchAll, AbortController,
  Blob.prototype.text) and optional-chaining/nullish runtime helpers.
- Injects physical CSS fallbacks before logical properties for Chromium 63-76.
"""

from __future__ import annotations

import re
import sys

sys.dont_write_bytecode = True

TIZEN_POLYFILLS = """/* Tizen 5.0 (Chromium 63) compatibility polyfills & helpers */
function __oc(obj, key) {
  return obj === null || obj === undefined ? undefined : obj[key];
}
function __of(obj, key) {
  if (obj === null || obj === undefined || typeof obj[key] !== "function") {
    return function () { return undefined; };
  }
  return obj[key].bind(obj);
}
function __oa(fn) {
  return typeof fn === "function" ? fn : function () { return undefined; };
}
function __nc(left, right) {
  return left !== null && left !== undefined ? left : right;
}
(function () {
  if (!Element.prototype.replaceChildren) {
    Element.prototype.replaceChildren = function () {
      while (this.firstChild) {
        this.removeChild(this.firstChild);
      }
      for (var i = 0; i < arguments.length; i += 1) {
        var node = arguments[i];
        if (typeof node === "string") {
          this.appendChild(document.createTextNode(node));
        } else if (node) {
          this.appendChild(node);
        }
      }
    };
  }
  if (!String.prototype.matchAll) {
    String.prototype.matchAll = function (regex) {
      var flags = regex.flags.indexOf("g") >= 0 ? regex.flags : regex.flags + "g";
      var clone = new RegExp(regex.source, flags);
      var out = [];
      var m;
      while ((m = clone.exec(this)) !== null) {
        out.push(m);
        if (m[0] === "") {
          clone.lastIndex += 1;
        }
      }
      return out;
    };
  }
  if (typeof window !== "undefined" && typeof window.AbortController === "undefined") {
    window.AbortController = function AbortController() {
      this.signal = { aborted: false, addEventListener: function () {}, removeEventListener: function () {} };
    };
    window.AbortController.prototype.abort = function () {
      this.signal.aborted = true;
    };
  }
  if (typeof Blob !== "undefined" && !Blob.prototype.text) {
    Blob.prototype.text = function () {
      var blob = this;
      return new Promise(function (resolve, reject) {
        var reader = new FileReader();
        reader.onload = function () { resolve(String(reader.result || "")); };
        reader.onerror = function () { reject(reader.error || new Error("Blob read error")); };
        reader.readAsText(blob);
      });
    };
  }
  if (typeof Object.fromEntries !== "function") {
    Object.fromEntries = function (entries) {
      var out = {};
      if (!entries) { return out; }
      for (var i = 0; i < entries.length; i += 1) {
        var pair = entries[i];
        if (pair && pair.length >= 2) { out[pair[0]] = pair[1]; }
      }
      return out;
    };
  }
})();
/* END_TIZEN_POLYFILLS */
"""

IMPORT_BLOCK_RE = re.compile(r"^\s*import\s+[\s\S]*?\s+from\s+['\"][^'\"]+['\"];?\s*$", re.MULTILINE)
EXPORT_DECL_RE = re.compile(r"^export\s+(?=(async\s+)?(function|class|const|let|var)\b)", re.MULTILINE)
NUM_SEP_RE = re.compile(r"\b(\d+)_(\d+)\b")
CATCH_EMPTY_RE = re.compile(r"\bcatch\s*\{")
GLOBAL_THIS_RE = re.compile(r"\bglobalThis\b")
IDENT_RE = re.compile(r"[A-Za-z_$][A-Za-z0-9_$]*")
IDENT_CHAR_SET = frozenset("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_$")
TAIL_PROP_RE = re.compile(r"^([\s\S]+)\.([A-Za-z_$][A-Za-z0-9_$]*)$")
UNARY_WORD_RE = re.compile(r"(typeof|void|await)\b")
REGEX_PRECEDERS = frozenset("([{:;,=!&|?~+-*%^<>")
MATCHING_CLOSE = {"(": ")", "[": "]", "{": "}"}

CSS_LOGICAL_FALLBACKS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"^(\s*)padding-block:\s*([^;]+);", re.MULTILINE), r"\1padding-top: \2;\n\1padding-bottom: \2;\n\1padding-block: \2;"),
    (re.compile(r"^(\s*)padding-inline:\s*([^;]+);", re.MULTILINE), r"\1padding-left: \2;\n\1padding-right: \2;\n\1padding-inline: \2;"),
    (re.compile(r"^(\s*)margin-inline:\s*([^;]+);", re.MULTILINE), r"\1margin-left: \2;\n\1margin-right: \2;\n\1margin-inline: \2;"),
    (re.compile(r"^(\s*)margin-block-start:\s*([^;]+);", re.MULTILINE), r"\1margin-top: \2;\n\1margin-block-start: \2;"),
    (re.compile(r"^(\s*)margin-block-end:\s*([^;]+);", re.MULTILINE), r"\1margin-bottom: \2;\n\1margin-block-end: \2;"),
    (re.compile(r"^(\s*)border-block-start:\s*([^;]+);", re.MULTILINE), r"\1border-top: \2;\n\1border-block-start: \2;"),
    (re.compile(r"^(\s*)border-block-end:\s*([^;]+);", re.MULTILINE), r"\1border-bottom: \2;\n\1border-block-end: \2;"),
    (re.compile(r"^(\s*)border-inline-start:\s*([^;]+);", re.MULTILINE), r"\1border-left: \2;\n\1border-inline-start: \2;"),
    (re.compile(r"^(\s*)border-inline-start-color:\s*([^;]+);", re.MULTILINE), r"\1border-left-color: \2;\n\1border-inline-start-color: \2;"),
    (re.compile(r"^(\s*)inset-block-start:\s*([^;]+);", re.MULTILINE), r"\1top: \2;\n\1inset-block-start: \2;"),
    (re.compile(r"^(\s*)inset-block-end:\s*([^;]+);", re.MULTILINE), r"\1bottom: \2;\n\1inset-block-end: \2;"),
    (re.compile(r"^(\s*)inset-inline:\s*([^;]+);", re.MULTILINE), r"\1left: \2;\n\1right: \2;\n\1inset-inline: \2;"),
)


def _skip_quoted(code: str, idx: int) -> int:
    """Advance past a single or double quoted string literal."""
    quote = code[idx]
    idx += 1
    n = len(code)
    while idx < n:
        ch = code[idx]
        if ch == "\\":
            idx += 2
            continue
        if ch == quote:
            return idx + 1
        idx += 1
    return n


def _skip_template_segment(code: str, idx: int) -> tuple[int, bool]:
    """Scan template text starting at idx; return (next_idx, entered_interpolation)."""
    n = len(code)
    while idx < n:
        ch = code[idx]
        if ch == "\\":
            idx += 2
            continue
        if ch == "`":
            return idx + 1, False
        if code.startswith("${", idx):
            return idx + 2, True
        idx += 1
    return n, False


def _skip_full_template(code: str, idx: int) -> int:
    """Advance past an entire backtick template literal including nested ${...}."""
    idx, entered = _skip_template_segment(code, idx + 1)
    while entered and idx < len(code):
        close = _find_matching_delim(code, idx - 1)
        idx, entered = _skip_template_segment(code, close + 1)
    return idx


def _skip_comment(code: str, idx: int) -> int | None:
    """Advance past // or /* */ comment if starting at idx, else None."""
    if code.startswith("//", idx):
        nl = code.find("\n", idx + 2)
        return len(code) if nl == -1 else nl + 1
    if code.startswith("/*", idx):
        end = code.find("*/", idx + 2)
        return len(code) if end == -1 else end + 2
    return None


def _skip_regex(code: str, idx: int) -> int:
    """Advance past a JS regex literal starting at '/' (respecting [...] classes)."""
    idx += 1
    n = len(code)
    in_class = False
    while idx < n:
        ch = code[idx]
        if ch == "\\":
            idx += 2
            continue
        if ch == "[":
            in_class = True
        elif ch == "]":
            in_class = False
        elif ch == "/" and not in_class:
            return idx + 1
        elif ch == "\n":
            return idx
        idx += 1
    return n


def _is_regex_start(code: str, slash_idx: int) -> bool:
    """Return True if '/' at slash_idx begins a regex literal rather than division."""
    j = slash_idx - 1
    while j >= 0 and code[j].isspace():
        j -= 1
    if j < 0 or code[j] in REGEX_PRECEDERS:
        return True
    word_end = j + 1
    while j >= 0 and code[j] in IDENT_CHAR_SET:
        j -= 1
    return code[j + 1:word_end] in ("return", "case", "throw", "in", "of", "typeof", "void")


def _advance_non_code(code: str, idx: int, tpl_depths: list[int]) -> int | None:
    """If idx starts a quote, template segment, comment, or regex, return next idx."""
    ch = code[idx]
    if ch in ('"', "'"):
        return _skip_quoted(code, idx)
    if ch == "`":
        nxt, entered = _skip_template_segment(code, idx + 1)
        if entered:
            tpl_depths.append(1)
        return nxt
    comment_end = _skip_comment(code, idx)
    if comment_end is not None:
        return comment_end
    if ch == "/" and _is_regex_start(code, idx):
        return _skip_regex(code, idx)
    return None


def _update_template_brace(code: str, idx: int, tpl_depths: list[int]) -> int | None:
    """Track '{'/'}' nesting inside template `${...}` expressions; return new idx if resumed."""
    if not tpl_depths:
        return None
    ch = code[idx]
    if ch == "{":
        tpl_depths[-1] += 1
        return None
    if ch == "}":
        tpl_depths[-1] -= 1
        if tpl_depths[-1] == 0:
            tpl_depths.pop()
            nxt, entered = _skip_template_segment(code, idx + 1)
            if entered:
                tpl_depths.append(1)
            return nxt
    return None


def find_code_token(code: str, token: str, start: int = 0) -> int:
    """Find next occurrence of token in JS code (including inside template `${...}`)."""
    idx = start
    n = len(code)
    tpl_depths: list[int] = []
    while idx < n:
        skipped = _advance_non_code(code, idx, tpl_depths)
        if skipped is not None:
            idx = skipped
            continue
        resumed = _update_template_brace(code, idx, tpl_depths)
        if resumed is not None:
            idx = resumed
            continue
        if code.startswith(token, idx):
            if token == "?." and idx + 2 < n and code[idx + 2].isdigit():
                idx += 2
                continue
            return idx
        idx += 1
    return -1


def _skip_string_backwards(code: str, quote_idx: int) -> int:
    """Scan backwards from a closing quote to the index before its matching opening quote."""
    quote = code[quote_idx]
    idx = quote_idx - 1
    while idx >= 0:
        if code[idx] == quote:
            slashes = 0
            k = idx - 1
            while k >= 0 and code[k] == "\\":
                slashes += 1
                k -= 1
            if slashes % 2 == 0:
                return idx - 1
        idx -= 1
    return -1


def _scan_group_backwards(code: str, close_idx: int) -> int:
    """Scan backwards from closing ')' or ']' to the index before its matching opener."""
    close_ch = code[close_idx]
    open_ch = "(" if close_ch == ")" else "["
    depth = 1
    idx = close_idx - 1
    while idx >= 0 and depth > 0:
        ch = code[idx]
        if ch in ('"', "'", "`"):
            idx = _skip_string_backwards(code, idx)
            continue
        if ch == close_ch:
            depth += 1
        elif ch == open_ch:
            depth -= 1
        idx -= 1
    return idx


def _find_lhs_start(code: str, end_pos: int) -> int:
    """Scan backwards from end_pos to find the start of the preceding member/call expression."""
    idx = end_pos - 1
    while idx >= 0:
        ch = code[idx]
        if ch in (")", "]"):
            idx = _scan_group_backwards(code, idx)
            continue
        if ch in IDENT_CHAR_SET or ch == ".":
            idx -= 1
            continue
        break
    return idx + 1


def _find_matching_delim(code: str, open_pos: int) -> int:
    """Return index of matching closing ')', ']', or '}' for opener at open_pos."""
    open_ch = code[open_pos]
    close_ch = MATCHING_CLOSE[open_ch]
    depth = 1
    idx = open_pos + 1
    n = len(code)
    while idx < n and depth > 0:
        ch = code[idx]
        if ch in ('"', "'"):
            idx = _skip_quoted(code, idx)
            continue
        if ch == "`":
            idx = _skip_full_template(code, idx)
            continue
        comment_end = _skip_comment(code, idx)
        if comment_end is not None:
            idx = comment_end
            continue
        if ch == open_ch:
            depth += 1
        elif ch == close_ch:
            depth -= 1
        idx += 1
    return idx - 1


def _fold_optional_tail(code: str, expr: str, cursor: int) -> tuple[str, int]:
    """Fold trailing non-optional .prop / [key] / .method(...) into short-circuiting helpers."""
    n = len(code)
    while cursor < n:
        ch = code[cursor]
        if ch == "." and not code.startswith("..", cursor):
            ident_match = IDENT_RE.match(code, cursor + 1)
            if not ident_match:
                break
            prop = ident_match.group(0)
            end = ident_match.end()
            if end < n and code[end] == "(":
                close_p = _find_matching_delim(code, end)
                expr = f'__of({expr}, "{prop}"){code[end:close_p + 1]}'
                cursor = close_p + 1
            else:
                expr = f'__oc({expr}, "{prop}")'
                cursor = end
            continue
        if ch == "[":
            close_b = _find_matching_delim(code, cursor)
            expr = f"__oc({expr}, {code[cursor + 1:close_b]})"
            cursor = close_b + 1
            continue
        break
    return expr, cursor


def _lower_single_optional(code: str, pos: int) -> str:
    """Replace the optional chaining operator at pos with short-circuiting Tizen helpers."""
    lhs_start = _find_lhs_start(code, pos)
    lhs = code[lhs_start:pos]
    after = pos + 2
    n = len(code)

    if after < n and code[after] == "[":
        close_idx = _find_matching_delim(code, after)
        expr, cursor = f"__oc({lhs}, {code[after + 1:close_idx]})", close_idx + 1
    elif after < n and code[after] == "(":
        close_p = _find_matching_delim(code, after)
        tail = TAIL_PROP_RE.match(lhs)
        callee = f'__of({tail.group(1)}, "{tail.group(2)}")' if tail else f"__oa({lhs})"
        expr, cursor = f"{callee}{code[after:close_p + 1]}", close_p + 1
    else:
        ident_match = IDENT_RE.match(code, after)
        if not ident_match:
            return code
        prop = ident_match.group(0)
        prop_end = ident_match.end()
        if code.startswith("?.(", prop_end):
            close_p = _find_matching_delim(code, prop_end + 2)
            expr, cursor = f'__of({lhs}, "{prop}"){code[prop_end + 2:close_p + 1]}', close_p + 1
        elif prop_end < n and code[prop_end] == "(":
            close_p = _find_matching_delim(code, prop_end)
            expr, cursor = f'__of({lhs}, "{prop}"){code[prop_end:close_p + 1]}', close_p + 1
        else:
            expr, cursor = f'__oc({lhs}, "{prop}")', prop_end

    expr, cursor = _fold_optional_tail(code, expr, cursor)
    return f"{code[:lhs_start]}{expr}{code[cursor:]}"


def _rewrite_optional_chaining(code: str) -> str:
    """Lower all `?.` operators left-to-right into __oc/__of/__oa calls."""
    out = code
    for _ in range(500):
        pos = find_code_token(out, "?.")
        if pos == -1:
            break
        updated = _lower_single_optional(out, pos)
        if updated == out:
            break
        out = updated
    return out


def _skip_unary_prefixes(code: str, idx: int) -> int:
    """Advance past leading whitespace and unary prefix operators."""
    n = len(code)
    while idx < n:
        while idx < n and code[idx].isspace():
            idx += 1
        if idx < n and code[idx] in "!~+-":
            idx += 1
            continue
        word_match = UNARY_WORD_RE.match(code, idx)
        if word_match:
            idx = word_match.end()
            continue
        break
    return idx


def _skip_primary_expr(code: str, idx: int) -> int:
    """Advance past a primary expression (literal, grouped/array/object, or identifier)."""
    n = len(code)
    if idx >= n:
        return idx
    ch = code[idx]
    if ch in ('"', "'"):
        return _skip_quoted(code, idx)
    if ch == "`":
        return _skip_full_template(code, idx)
    if ch in MATCHING_CLOSE:
        return _find_matching_delim(code, idx) + 1
    while idx < n and (code[idx] in IDENT_CHAR_SET or code[idx] == "."):
        idx += 1
    return idx


def _find_rhs_end(code: str, start: int) -> int:
    """Scan forward from start to find the end of a full RHS expression for `??`."""
    idx = _skip_primary_expr(code, _skip_unary_prefixes(code, start))
    n = len(code)
    while idx < n:
        ch = code[idx]
        if ch in ("(", "["):
            idx = _find_matching_delim(code, idx) + 1
            continue
        if ch == "." and not code.startswith("..", idx):
            ident_match = IDENT_RE.match(code, idx + 1)
            if ident_match:
                idx = ident_match.end()
                continue
        break
    return idx


def _rewrite_nullish_coalescing(code: str) -> str:
    """Lower `a ?? b` expressions into __nc(a, b) calls."""
    out = code
    for _ in range(200):
        pos = find_code_token(out, "??")
        if pos == -1:
            break
        lhs_end = pos
        while lhs_end > 0 and out[lhs_end - 1].isspace():
            lhs_end -= 1
        lhs_start = _find_lhs_start(out, lhs_end)
        rhs_end = _find_rhs_end(out, pos + 2)
        lhs = out[lhs_start:lhs_end]
        rhs = out[pos + 2:rhs_end].strip()
        if not lhs or not rhs:
            break
        out = f"{out[:lhs_start]}__nc({lhs}, {rhs}){out[rhs_end:]}"
    return out


def transpile_js_for_tizen(js_source: str) -> str:
    """Strip ES module syntax and transpile ES2019/2020 features for Tizen 5.0."""
    code = IMPORT_BLOCK_RE.sub("", js_source)
    code = EXPORT_DECL_RE.sub("", code)
    code = GLOBAL_THIS_RE.sub("window", code)
    while NUM_SEP_RE.search(code):
        code = NUM_SEP_RE.sub(r"\1\2", code)
    code = CATCH_EMPTY_RE.sub("catch (_e) {", code)
    code = _rewrite_optional_chaining(code)
    code = _rewrite_nullish_coalescing(code)
    return code


def bundle_modules_for_tizen(module_sources: list[tuple[str, str]]) -> str:
    """Concatenate ordered web ES modules into one Tizen 5.0-compatible IIFE bundle."""
    chunks = [TIZEN_POLYFILLS, "(function () {\n\"use strict\";\n"]
    for name, src in module_sources:
        chunks.append(f"\n/* --- {name} --- */\n")
        chunks.append(transpile_js_for_tizen(src))
    chunks.append("\n})();\n")
    return "".join(chunks)


def add_physical_css_fallbacks(css_text: str) -> str:
    """Inject physical CSS properties before logical properties for Tizen 5.0-6.0."""
    out = css_text
    for pattern, repl in CSS_LOGICAL_FALLBACKS:
        out = pattern.sub(repl, out)
    if "height: 56.25vw" not in out:
        out = out.replace("aspect-ratio: 16 / 9;", "height: 56.25vw;\n  aspect-ratio: 16 / 9;")
    return out
