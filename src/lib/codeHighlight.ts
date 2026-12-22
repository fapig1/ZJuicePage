import { escapeHtml } from './utils'

export type CodeLanguage = 'c' | 'python'

export type CodeTokenKind = 'keyword' | 'string' | 'comment' | 'number' | 'meta'

export interface CodeToken {
  from: number
  to: number
  kind: CodeTokenKind
}

const C_KEYWORDS = new Set([
  'auto',
  'break',
  'case',
  'char',
  'const',
  'continue',
  'default',
  'do',
  'double',
  'else',
  'enum',
  'extern',
  'float',
  'for',
  'goto',
  'if',
  'inline',
  'int',
  'long',
  'register',
  'restrict',
  'return',
  'short',
  'signed',
  'sizeof',
  'static',
  'struct',
  'switch',
  'typedef',
  'union',
  'unsigned',
  'void',
  'volatile',
  'while',
  '_Alignas',
  '_Alignof',
  '_Atomic',
  '_Bool',
  '_Complex',
  '_Generic',
  '_Imaginary',
  '_Noreturn',
  '_Static_assert',
  '_Thread_local',
])

const PYTHON_KEYWORDS = new Set([
  'False',
  'None',
  'True',
  'and',
  'as',
  'assert',
  'async',
  'await',
  'break',
  'class',
  'continue',
  'def',
  'del',
  'elif',
  'else',
  'except',
  'finally',
  'for',
  'from',
  'global',
  'if',
  'import',
  'in',
  'is',
  'lambda',
  'nonlocal',
  'not',
  'or',
  'pass',
  'raise',
  'return',
  'try',
  'while',
  'with',
  'yield',
])

const C_NUMBER_RE =
  /(?:0[xX][0-9a-fA-F]+|0[bB][01]+|(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?)(?:[uUlLfF]+)?/y

const PYTHON_NUMBER_RE =
  /(?:0[xX][0-9a-fA-F](?:_?[0-9a-fA-F])*|0[bB][01](?:_?[01])*|0[oO][0-7](?:_?[0-7])*|(?:(?:\d(?:_?\d)*)?\.\d(?:_?\d)*|\d(?:_?\d)*\.?)(?:[eE][+-]?\d(?:_?\d)*)?)(?:[jJ])?/y

const PYTHON_STRING_PREFIX_RE =
  /(?:[rR][bB]|[bB][rR]|[fF][rR]|[rR][fF]|[rRbBuUfF])(?=['"])/y

function isIdentStart(ch: string | undefined): boolean {
  if (!ch) return false
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_'
}

function isIdentPart(ch: string | undefined): boolean {
  if (!ch) return false
  return isIdentStart(ch) || (ch >= '0' && ch <= '9')
}

function isDigit(ch: string | undefined): boolean {
  if (!ch) return false
  return ch >= '0' && ch <= '9'
}

/**
 * Normalizes a fenced-code info string to a supported highlight language.
 * Only the first whitespace-delimited token is considered; matching is
 * case-insensitive. Returns null for unknown or empty languages.
 */
export function normalizeCodeLanguage(raw?: string | null): CodeLanguage | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  const first = trimmed.split(/\s+/)[0].toLowerCase()
  if (first === 'c' || first === 'h') return 'c'
  if (first === 'python' || first === 'py' || first === 'python3' || first === 'py3') {
    return 'python'
  }
  return null
}

function resolveLanguage(language: string | CodeLanguage | null | undefined): CodeLanguage | null {
  if (language === 'c' || language === 'python') return language
  return normalizeCodeLanguage(language)
}

function tokenizeC(code: string): CodeToken[] {
  const tokens: CodeToken[] = []
  const len = code.length
  let i = 0

  while (i < len) {
    const ch = code[i]

    // Line comment
    if (ch === '/' && code[i + 1] === '/') {
      let j = i + 2
      while (j < len && code[j] !== '\n') j += 1
      tokens.push({ from: i, to: j, kind: 'comment' })
      i = j
      continue
    }

    // Block comment (unclosed runs to end of input)
    if (ch === '/' && code[i + 1] === '*') {
      const close = code.indexOf('*/', i + 2)
      const j = close === -1 ? len : close + 2
      tokens.push({ from: i, to: j, kind: 'comment' })
      i = j
      continue
    }

    // String literal with backslash escapes; stops at unescaped newline if unterminated
    if (ch === '"' || ch === "'") {
      let j = i + 1
      while (j < len) {
        const c = code[j]
        if (c === '\\') {
          j += 2
          continue
        }
        if (c === ch) {
          j += 1
          break
        }
        if (c === '\n') break
        j += 1
      }
      if (j > len) j = len
      tokens.push({ from: i, to: j, kind: 'string' })
      i = j
      continue
    }

    // Preprocessor directive: '#' as first non-whitespace on a line
    if (ch === '#') {
      const lineStart = code.lastIndexOf('\n', i - 1) + 1
      if (code.slice(lineStart, i).trim() === '') {
        let j = i
        while (j < len) {
          const nl = code.indexOf('\n', j)
          if (nl === -1) {
            j = len
            break
          }
          let k = nl - 1
          if (k >= j && code[k] === '\r') k -= 1
          let backslashes = 0
          while (k >= j && code[k] === '\\') {
            backslashes += 1
            k -= 1
          }
          if (backslashes % 2 === 1) {
            j = nl + 1
            continue
          }
          j = nl
          break
        }
        if (j <= i) j = i + 1
        tokens.push({ from: i, to: j, kind: 'meta' })
        i = j
        continue
      }
    }

    // Identifier / keyword
    if (isIdentStart(ch)) {
      let j = i + 1
      while (j < len && isIdentPart(code[j])) j += 1
      const word = code.slice(i, j)
      if (C_KEYWORDS.has(word)) {
        tokens.push({ from: i, to: j, kind: 'keyword' })
      }
      i = j
      continue
    }

    // Number literal
    if (isDigit(ch) || (ch === '.' && isDigit(code[i + 1]))) {
      C_NUMBER_RE.lastIndex = i
      const match = C_NUMBER_RE.exec(code)
      if (match && match.index === i && match[0].length > 0) {
        const j = i + match[0].length
        tokens.push({ from: i, to: j, kind: 'number' })
        i = j
        continue
      }
    }

    i += 1
  }

  return tokens
}

function scanPythonString(code: string, start: number, quotePos: number): number {
  const len = code.length
  const quote = code[quotePos]
  const triple =
    code[quotePos + 1] === quote && code[quotePos + 2] === quote
  let j = quotePos + (triple ? 3 : 1)

  while (j < len) {
    const c = code[j]
    if (c === '\\') {
      j += 2
      continue
    }
    if (triple) {
      if (c === quote && code[j + 1] === quote && code[j + 2] === quote) {
        j += 3
        break
      }
      j += 1
    } else {
      if (c === quote) {
        j += 1
        break
      }
      if (c === '\n') break
      j += 1
    }
  }

  if (j > len) j = len
  return Math.max(j, start + 1)
}

function tokenizePython(code: string): CodeToken[] {
  const tokens: CodeToken[] = []
  const len = code.length
  let i = 0

  while (i < len) {
    const ch = code[i]

    // Comment
    if (ch === '#') {
      let j = i + 1
      while (j < len && code[j] !== '\n') j += 1
      tokens.push({ from: i, to: j, kind: 'comment' })
      i = j
      continue
    }

    // Plain string literal
    if (ch === '"' || ch === "'") {
      const j = scanPythonString(code, i, i)
      tokens.push({ from: i, to: j, kind: 'string' })
      i = j
      continue
    }

    // Prefixed string literal (r/b/f/u and legal two-letter combinations)
    if (isIdentStart(ch)) {
      PYTHON_STRING_PREFIX_RE.lastIndex = i
      const prefixMatch = PYTHON_STRING_PREFIX_RE.exec(code)
      if (prefixMatch && prefixMatch.index === i && prefixMatch[0].length > 0) {
        const quotePos = i + prefixMatch[0].length
        const j = scanPythonString(code, i, quotePos)
        tokens.push({ from: i, to: j, kind: 'string' })
        i = j
        continue
      }

      let j = i + 1
      while (j < len && isIdentPart(code[j])) j += 1
      const word = code.slice(i, j)
      if (PYTHON_KEYWORDS.has(word)) {
        tokens.push({ from: i, to: j, kind: 'keyword' })
      }
      i = j
      continue
    }

    // Number literal
    if (isDigit(ch) || (ch === '.' && isDigit(code[i + 1]))) {
      PYTHON_NUMBER_RE.lastIndex = i
      const match = PYTHON_NUMBER_RE.exec(code)
      if (match && match.index === i && match[0].length > 0) {
        const j = i + match[0].length
        tokens.push({ from: i, to: j, kind: 'number' })
        i = j
        continue
      }
    }

    i += 1
  }

  return tokens
}

/**
 * Tokenizes code into non-overlapping, sorted highlight tokens. Plain text
 * between tokens is not represented; concatenating all segments with gaps
 * always reproduces the original input exactly.
 */
export function tokenizeCode(
  code: string,
  language: string | CodeLanguage | null | undefined,
): CodeToken[] {
  const lang = resolveLanguage(language)
  if (!lang || !code) return []
  return lang === 'c' ? tokenizeC(code) : tokenizePython(code)
}

/**
 * Renders code as escaped HTML with `<span class="ink-code-KIND">` wrappers
 * around highlighted tokens. All text (including plain gaps) is HTML-escaped.
 */
export function renderHighlightedCode(
  code: string,
  language: string | CodeLanguage | null | undefined,
): string {
  const tokens = tokenizeCode(code, language)
  if (tokens.length === 0) return escapeHtml(code)

  let html = ''
  let last = 0
  for (const token of tokens) {
    if (token.from < last) continue
    if (token.from > last) {
      html += escapeHtml(code.slice(last, token.from))
    }
    html += `<span class="ink-code-${token.kind}">${escapeHtml(
      code.slice(token.from, token.to),
    )}</span>`
    last = token.to
  }
  if (last < code.length) {
    html += escapeHtml(code.slice(last))
  }
  return html
}
