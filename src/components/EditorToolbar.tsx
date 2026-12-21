import {
  Bold,
  CheckSquare,
  Code,
  FileCode2,
  Heading1,
  Heading2,
  ImagePlus,
  Italic,
  Link as LinkIcon,
  Quote,
  Sigma,
  SquareSigma,
} from 'lucide-react'
import { useRef } from 'react'

export type FormatAction =
  | 'h1'
  | 'h2'
  | 'bold'
  | 'italic'
  | 'quote'
  | 'code'
  | 'codeblock'
  | 'math'
  | 'mathblock'
  | 'task'
  | 'link'

interface EditorToolbarProps {
  disabled?: boolean
  onFormat: (action: FormatAction) => void
  onPickImage: (file: File) => void
}

export function EditorToolbar({
  disabled = false,
  onFormat,
  onPickImage,
}: EditorToolbarProps) {
  const fileInputRef = useRef<HTMLInputElement>(null)

  const buttons: Array<{
    action: FormatAction
    title: string
    icon: React.ReactNode
  }> = [
    { action: 'h1', title: '一级标题', icon: <Heading1 className="w-3.5 h-3.5" /> },
    { action: 'h2', title: '二级标题', icon: <Heading2 className="w-3.5 h-3.5" /> },
    { action: 'bold', title: '加粗 (Ctrl/Cmd+B)', icon: <Bold className="w-3.5 h-3.5" /> },
    { action: 'italic', title: '斜体 (Ctrl/Cmd+I)', icon: <Italic className="w-3.5 h-3.5" /> },
    { action: 'quote', title: '引用块', icon: <Quote className="w-3.5 h-3.5" /> },
    { action: 'code', title: '行内代码', icon: <Code className="w-3.5 h-3.5" /> },
    { action: 'codeblock', title: '代码块', icon: <FileCode2 className="w-3.5 h-3.5" /> },
    { action: 'math', title: '行内公式 ($...$)', icon: <Sigma className="w-3.5 h-3.5" /> },
    { action: 'mathblock', title: '公式块 ($$...$$)', icon: <SquareSigma className="w-3.5 h-3.5" /> },
    { action: 'task', title: '任务清单', icon: <CheckSquare className="w-3.5 h-3.5" /> },
    { action: 'link', title: '插入链接 (Ctrl/Cmd+K)', icon: <LinkIcon className="w-3.5 h-3.5" /> },
  ]

  return (
    <div className="flex items-center gap-0.5 px-2 sm:px-3 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-app)] overflow-x-auto ink-no-scrollbar select-none shrink-0">
      {buttons.map((btn) => (
        <button
          key={btn.action}
          type="button"
          disabled={disabled}
          title={btn.title}
          onMouseDown={(e) => {
            // Keep textarea selection intact
            e.preventDefault()
          }}
          onClick={() => onFormat(btn.action)}
          className="p-2 sm:p-1.5 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 transition-colors cursor-pointer shrink-0"
        >
          {btn.icon}
        </button>
      ))}

      <div className="w-px h-4 bg-[var(--border-subtle)] mx-1 shrink-0" />

      <button
        type="button"
        disabled={disabled}
        title="插入图片（也可直接粘贴截图或拖入图片）"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => fileInputRef.current?.click()}
        className="inline-flex items-center gap-1 px-2 py-1.5 sm:py-1 rounded-md text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 transition-colors cursor-pointer shrink-0"
      >
        <ImagePlus className="w-3.5 h-3.5" />
        <span className="hidden sm:inline">插图</span>
      </button>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) {
            onPickImage(file)
          }
          e.target.value = ''
        }}
      />
    </div>
  )
}
