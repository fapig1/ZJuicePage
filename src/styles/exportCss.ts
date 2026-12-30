import imageRowCss from './imageRow.css?raw'
import katexCssRaw from 'katex/dist/katex.min.css?raw'
import type { FontMode, ThemeMode } from '../types/note'

import { declarations, type HighlightStyle } from './themes'
import paperCss from './paper.css?raw'

const KATEX_EXPORT_CSS = katexCssRaw.replace(/@font-face\s*\{[^}]*\}/g, '')

export function buildExportCss(
  theme: ThemeMode,
  font: FontMode,
  forPrint = false,
  highlight: HighlightStyle = 'theme',
): string {
  const fontFamily =
    font === 'serif'
      ? '"Source Han Serif SC", "Noto Serif SC", "Songti SC", Georgia, serif'
      : '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", Inter, system-ui, -apple-system, sans-serif'

  return `
    ${imageRowCss}
    :root {
      ${declarations(forPrint ? 'light' : theme, forPrint ? 'theme' : highlight)}
      ${forPrint ? '--bg-app: #ffffff; --text-primary: #18181b;' : ''}
    }
    ${forPrint ? '' : paperCss}
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: ${forPrint ? '0' : '40px 20px 64px'};
      background: var(--bg-app);
      color: var(--text-primary);
      font-family: ${fontFamily};
      line-height: 1.8;
      -webkit-font-smoothing: antialiased;
    }
    .doc-container {
      max-width: 760px;
      margin: 0 auto;
    }
    .doc-title {
      font-size: 2.1rem;
      font-weight: 750;
      line-height: 1.25;
      margin: 0 0 0.5rem;
      letter-spacing: -0.02em;
    }
    .doc-meta {
      font-size: 0.85rem;
      color: var(--text-muted);
      margin-bottom: 2rem;
      padding-bottom: 1rem;
      border-bottom: 1px solid var(--border-subtle);
    }
    .markdown-prose { font-size: 16px; line-height: 1.8; word-wrap: break-word; }
    .markdown-prose h1, .markdown-prose h2, .markdown-prose h3, .markdown-prose h4 {
      font-weight: 700; line-height: 1.35; margin: 1.5em 0 0.6em;
    }
    .markdown-prose h1 { font-size: 1.75em; padding-bottom: 0.25em; border-bottom: 1px solid var(--border-subtle); }
    .markdown-prose h2 { font-size: 1.4em; }
    .markdown-prose h3 { font-size: 1.2em; }
    .markdown-prose p { margin: 0.9em 0; }
    .markdown-prose a { color: var(--accent); text-decoration: underline; }
    .markdown-prose del { color: var(--text-muted); }
    .markdown-prose mark {
      --hl-bg: var(--hl-yellow-bg);
      --hl-line: var(--hl-yellow-line);
      color: inherit;
      background: linear-gradient(180deg, transparent 10%, var(--hl-bg) 14%, var(--hl-bg) 94%, transparent 98%);
      border-bottom: 1.5px solid var(--hl-line);
      border-radius: 3px 4px 3px 3px;
      padding: 0.04em 0.22em;
      box-decoration-break: clone;
      -webkit-box-decoration-break: clone;
    }
    .markdown-prose mark.ink-gloss {
      border: 0; border-radius: 0; padding: 0;
      text-decoration: underline dashed rgba(var(--accent-rgb),var(--gloss-opacity));
      text-underline-offset: .24em;
    }
    .markdown-prose mark.ink-gloss:hover { text-decoration-color: var(--accent); }
    .markdown-prose mark.ink-gloss:not([data-color]) { background: transparent; }
    .markdown-prose mark[data-color="yellow"] { --hl-bg: var(--hl-yellow-bg); --hl-line: var(--hl-yellow-line); }
    .markdown-prose mark[data-color="red"] { --hl-bg: var(--hl-red-bg); --hl-line: var(--hl-red-line); }
    .markdown-prose mark[data-color="blue"] { --hl-bg: var(--hl-blue-bg); --hl-line: var(--hl-blue-line); }
    .markdown-prose mark[data-color="green"] { --hl-bg: var(--hl-green-bg); --hl-line: var(--hl-green-line); }
    .markdown-prose mark[data-color="purple"] { --hl-bg: var(--hl-purple-bg); --hl-line: var(--hl-purple-line); }
    .markdown-prose mark[data-color="orange"] { --hl-bg: var(--hl-orange-bg); --hl-line: var(--hl-orange-line); }
    .markdown-prose blockquote {
      margin: 1.15em 0; padding: 0.25em 0 0.25em 1.05em;
      border-left: 3px solid var(--blockquote-border); color: var(--text-secondary);
      background: var(--blockquote-bg); border-radius: 0 6px 6px 0;
    }
    .markdown-prose ul, .markdown-prose ol { margin: 0.85em 0; padding-left: 1.65em; }
    .markdown-prose ul { list-style-type: disc; }
    .markdown-prose ul ul { list-style-type: circle; }
    .markdown-prose ul ul ul { list-style-type: square; }
    .markdown-prose li { margin: 0.3em 0; }
    .markdown-prose li:has(> ul:only-child) { list-style-type: none; }
    .markdown-prose li:has(> input[type="checkbox"]) { list-style-type: none; }
    .markdown-prose li > input[type="checkbox"] { margin: 0 0.5em 0 -1.3em; vertical-align: -1px; }
    .markdown-prose code {
      font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 0.88em; padding: 0.16em 0.42em; border-radius: 5px;
      background: var(--code-bg); color: var(--accent);
    }
    .markdown-prose pre {
      margin: 1.2em 0; padding: 1em 1.15em; border-radius: 10px;
      background: var(--code-bg); border: 1px solid var(--border-subtle);
      overflow-x: auto; line-height: 1.6;
      white-space: pre-wrap; word-break: break-word;
    }
    .markdown-prose pre code { padding: 0; background: transparent; color: var(--text-primary); }
    .markdown-prose pre code .ink-code-keyword { color: var(--code-keyword); font-weight: 600; }
    .markdown-prose pre code .ink-code-string { color: var(--code-string); }
    .markdown-prose pre code .ink-code-comment { color: var(--code-comment); font-style: italic; }
    .markdown-prose pre code .ink-code-number { color: var(--code-number); }
    .markdown-prose pre code .ink-code-meta { color: var(--code-meta); }
    .markdown-prose hr { border: none; border-top: 1px solid var(--border-subtle); margin: 1.8em 0; }
    .markdown-prose .ink-table-scroll { max-width: 100%; overflow-x: auto; margin: 1.25em 0; }
    .markdown-prose table { width: 100%; border-collapse: collapse; margin: 1.25em 0; font-size: 0.94em; }
    .markdown-prose .ink-table-scroll > table { margin: 0; }
    .markdown-prose th, .markdown-prose td { border: 1px solid var(--border-subtle); padding: 0.55em 0.85em; text-align: left; }
    .markdown-prose th { font-weight: 600; background: var(--table-header-bg); }
    .markdown-prose tr:nth-child(even) td { background: var(--table-stripe-bg); }
    .markdown-prose img { display: block; max-width: 100%; height: auto; margin: 1.3em auto; border-radius: 8px; }
    ${KATEX_EXPORT_CSS}
    .markdown-prose .ink-math-inline { display: inline; max-width: 100%; padding: 0 0.08em; }
    .markdown-prose .ink-math-inline .katex-display { display: inline; margin: 0; }
    .markdown-prose .ink-math-block { display: block; text-align: center; overflow-x: auto; overflow-y: hidden; max-width: 100%; margin: 1.15em 0; padding: 0.35em 0; }
    .markdown-prose .katex { font-size: 1.05em; color: inherit; }
    .markdown-prose .katex-display { margin: 0; }
    .markdown-prose .katex-display > .katex { display: inline-block; text-align: initial; }
    .markdown-prose .katex-error { color: var(--accent) !important; font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.9em; }
    ${
      forPrint
        ? `
    @page { size: auto; margin: 18mm 16mm; }
    .markdown-prose mark {
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .markdown-prose pre, .markdown-prose blockquote, .markdown-prose table, .markdown-prose img, .markdown-prose .ink-math-block {
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .markdown-prose h1, .markdown-prose h2, .markdown-prose h3 {
      break-after: avoid;
      page-break-after: avoid;
    }`
        : ''
    }
  `
}
