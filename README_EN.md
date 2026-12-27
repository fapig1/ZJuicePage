[中文](./README.md) | English

# FolioTip · 叶笺

[![MIT](https://img.shields.io/badge/license-MIT-53795f)](./LICENSE) ![Local-first](https://img.shields.io/badge/local--first-IndexedDB-b5533c) ![PWA](https://img.shields.io/badge/PWA-offline-476b85)

A local-first Markdown PWA for writing and deep reading. Look up a term alongside your notes, hide an answer until you’re ready, and optionally sync through your own Supabase project.

**[Try it online ↗](https://fapig1.github.io/ZJuicePage/)** · Write locally in this browser without an account, `git clone`, or self-hosting.

![Paper workspace with a live definition, a folded answer and a dictionary entry alongside the lecture](./docs/screenshots/hero-paper-workbench.png)

## From one lecture to a whole course

- **Write and read** from the same Markdown source. Tiptap renders as you type. Search the `/` menu in Chinese or pinyin, add GFM callouts and KaTeX math, or edit a table with its floating toolbar. Smart paste strips hidden Office styles.
- **Annotate a passage.** Underline a term and hover for its definition, or tap for a bottom sheet on mobile. Leave comments and tuck reference answers into small buttons at the end of a line. Answers stay collapsed until opened.
- **Keep one note per term** in `词典/<subject>`. Leave the local annotation blank to follow dictionary updates across lectures. Drag a note, a tab or a block’s six-dot handle to the right edge to compare passages side by side.
- **Read a folder as a book.** Organize cards in a color-coded library, then open a focused canvas. Continuous reading keeps a sliding window of three chapters in read-only mode. Jump through the outline or follow `[[wiki links]]` and backlinks.

| Action | Shortcut |
| --- | --- |
| Move / duplicate a block | Alt + ↑ or ↓ / Ctrl or Cmd + Shift + D |
| Back or forward / global search | Alt + ← or → / Ctrl or Cmd + K |

![Nested folders and note cards in the library](./docs/screenshots/library-and-dictionary.png)

![Continuous reading in charcoal with a chapter outline](./docs/screenshots/glued-reading-dark.png)

## Where your notes live

<img align="right" width="180" alt="Mobile reading with a dictionary sheet" src="./docs/screenshots/mobile-reading.png" />

Notes live in your browser’s IndexedDB. Once the app is cached, you can write offline. Browse automatic history snapshots, import Typora or Obsidian folders, and restore full-library ZIP backups. Export before clearing site data, changing browsers or moving domains. **Backups are unencrypted.**

**Optional sync** · In Cloud Sync, follow the five-step guide with screenshots to connect your own free Supabase project, or paste a one-line configuration invite from a trusted friend. Verify the project domain and sign up with a unique password. Connect each device to the same project and sign in with the same account. Project administrators can manage cloud data. Free projects may pause after about seven days of inactivity. An administrator can select Restore in the dashboard to resume service. Sync conflicts keep a separate copy.

**Sharing and export** · For short notes, a cloud-free link carries the snapshot, replaces internal images with placeholders and cannot be revoked remotely. Cloud links support one-click sharing of individual notes or entire folders, whole-volume Forks and revocation. Both formats keep answers interactive and let readers Fork an independent copy in one click. **Anyone with the link can reveal answers.** Static Markdown, HTML and print-to-PDF exports use answer placeholders.

**Non-goals** include multidimensional databases, a plugin marketplace and scheduled quizzes. No mandatory first-launch dialog.

<br clear="right" />

## Deployment and development (optional)

Follow these steps only to host the app on your own domain or develop it locally.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Ffapig1%2FZJuicePage)

**Vercel** requires an account. Deploy without environment variables for local use. For sync, optionally connect the Supabase Integration. Run the full [supabase/schema.sql](./supabase/schema.sql) in a dedicated project’s SQL Editor, map the project URL and anon key to the variables below, then redeploy and sign up in the app. Back up existing projects first.

**GitHub Pages** · Fork the repository and select GitHub Actions in Settings → Pages. The workflow sets `VITE_BASE_PATH=/ZJuicePage/`. Use `/<repository>/` for a renamed fork or `/` for a root domain. Optionally add the two variables below as Actions secrets. Run the deployment workflow manually or push to your fork’s main branch.

**Local development** · Use Node.js 22 and npm. Run checks and builds in a second terminal while the dev server is running.

~~~sh
npm ci
npm run dev
npm run typecheck
npm test
npm run build
~~~

`.env.local`

~~~dotenv
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<anon-public-key>
~~~

Set both variables or leave both blank. A partial pair does not activate the environment configuration. The app may still use a saved browser connection. Restart the dev server or rebuild after changes. All `VITE_*` values are public. **Never supply a service_role key or database password.**

## Engineering notes

React 19 · TypeScript · Vite · Tiptap / ProseMirror · CodeMirror fallback · marked / DOMPurify · KaTeX · IndexedDB · Supabase

[Editor and UX](./docs/editor-and-ux-plan.md) · [Supabase onboarding](./docs/supabase-onboarding-design.md) · [Release checks and license audit](./docs/oss-release-checklist.md) (Chinese)

[MIT License](./LICENSE) © 2026 FolioTip Contributors
