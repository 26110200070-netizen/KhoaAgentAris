import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { GlassButton, GlassTabs } from '@/components/liquid-glass'
import {
  GlassPopover,
  GlassPopoverClose,
  GlassPopoverContent,
  GlassPopoverTitle,
  GlassPopoverTrigger,
} from '@/components/liquid-glass/glass-popover'
import {
  GlassDropdownMenu,
  GlassDropdownMenuContent,
  GlassDropdownMenuItem,
  GlassDropdownMenuSeparator,
  GlassDropdownMenuTrigger,
} from '@/components/liquid-glass/glass-dropdown-menu'
import { toast } from '@/components/liquid-glass/glass-toast'
import {
  ArrowUpIcon,
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  CopyIcon,
  FileCodeIcon,
  FolderIcon,
  MicIcon,
  PlusIcon,
  ProjectSquareIcon,
  ShieldAlertIcon,
  SparkleColorIcon,
  StopIcon,
} from './Icons'
import { triggerHaptic } from '@/lib/bridge'
import {
  getGreeting,
  type AppSettings,
  type ChatMessage,
  type FileActionLog,
  type ImageAttachment,
  type PermissionMode,
  type ProjectItem,
  type ReasoningEffort,
} from '@/lib/store'

interface ChatViewProps {
  messages: ChatMessage[]
  isStreaming: boolean
  streamStartedAt: number | null
  settings: AppSettings
  projects: ProjectItem[]
  selectedProjectId: string | null
  draft: string
  onDraftChange: (value: string) => void
  onSelectProject: (id: string | null) => void
  onPickFolderProject: () => Promise<void>
  onApproveFileWrite: (messageId: string, action: FileActionLog) => Promise<void>
  onUpdateSettings: (patch: Partial<AppSettings>) => void
  onSend: (text: string, images: ImageAttachment[]) => void
  onStop: () => void
}

const EFFORT_LABELS: Record<ReasoningEffort, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
}

const PERMISSION_LABELS: Record<PermissionMode, string> = {
  auto: 'Tự động thực thi',
  ask: 'Hỏi trước khi ghi',
  readonly: 'Chỉ đọc (An toàn)',
}

const QUICK_MODELS = [
  { id: 'deepseek-v4.1-flash-1214', short: 'V4.1' },
  { id: 'deepseek-reasoner', short: 'R1' },
  { id: 'gpt-4o', short: 'GPT-4o' },
  { id: 'claude-3-7-sonnet-20250219', short: 'Claude' },
]

function shortModelLabel(modelId: string): string {
  const known = QUICK_MODELS.find((m) => m.id === modelId)
  if (known) return known.short
  if (modelId.length <= 10) return modelId
  return modelId.slice(0, 9) + '…'
}

/** Strip internal file tool tags from visible markdown so chat stays ultra-clean. */
function cleanVisibleMarkdown(raw: string): string {
  return raw
    .replace(/<aris_read\s+path="[^"]+"\s*\/>/g, '')
    .replace(/<aris_write\s+path="[^"]+">[\s\S]*?<\/aris_write>/g, '')
    .trim()
}

function MessageMarkdown({ text, fontSize }: { text: string; fontSize: number }) {
  const cleaned = cleanVisibleMarkdown(text)
  if (!cleaned) return null
  return (
    <div className="aris-md text-slate-100/95" style={{ fontSize }}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          code({ className, children, ...rest }) {
            const match = /language-(\w+)/.exec(className || '')
            const codeText = String(children).replace(/\n$/, '')
            const isBlock = Boolean(match) || codeText.includes('\n')
            if (!isBlock) {
              return (
                <code
                  className="rounded-md border border-white/10 bg-white/[0.08] px-1.5 py-0.5 font-mono text-[0.88em] text-sky-200"
                  {...rest}
                >
                  {children}
                </code>
              )
            }
            const lang = match?.[1] || 'code'
            return (
              <div className="my-3 overflow-hidden rounded-2xl border border-white/10 bg-[#080d18]/95">
                <div className="flex items-center justify-between border-b border-white/8 bg-white/[0.03] px-3.5 py-2 text-[11px] font-medium text-slate-400">
                  <span className="uppercase tracking-wider">{lang}</span>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(codeText)
                      toast.success('Đã sao chép mã')
                    }}
                    className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-slate-300 active:bg-white/10"
                  >
                    <CopyIcon className="size-3.5" />
                    <span>Chép</span>
                  </button>
                </div>
                <pre className="overflow-x-auto p-3.5 font-mono text-[12.5px] leading-5 text-sky-100/90">
                  <code>{codeText}</code>
                </pre>
              </div>
            )
          },
          pre({ children }) {
            return <>{children}</>
          },
          a({ href, children }) {
            return (
              <a href={href} target="_blank" rel="noreferrer">
                {children}
              </a>
            )
          },
        }}
      >
        {cleaned}
      </ReactMarkdown>
    </div>
  )
}

export function ChatView({
  messages,
  isStreaming,
  streamStartedAt,
  settings,
  projects,
  selectedProjectId,
  draft,
  onDraftChange,
  onSelectProject,
  onPickFolderProject,
  onApproveFileWrite,
  onUpdateSettings,
  onSend,
  onStop,
}: ChatViewProps) {
  const [attachments, setAttachments] = useState<ImageAttachment[]>([])
  const [expandedReasoning, setExpandedReasoning] = useState<Record<string, boolean>>({})
  const [elapsedSec, setElapsedSec] = useState(1)
  const [listening, setListening] = useState(false)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const activeProject = projects.find((p) => p.id === selectedProjectId) ?? null
  const isEmpty = messages.length === 0

  useEffect(() => {
    if (!isStreaming || !streamStartedAt) return
    setElapsedSec(1)
    const timer = window.setInterval(() => {
      setElapsedSec(Math.max(1, Math.floor((Date.now() - streamStartedAt) / 1000)))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [isStreaming, streamStartedAt])

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }, [messages, isStreaming])

  useEffect(() => {
    const ta = textareaRef.current
    if (!ta) return
    ta.style.height = 'auto'
    ta.style.height = `${Math.min(ta.scrollHeight, 128)}px`
  }, [draft])

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (!files.length) return
    for (const file of files.slice(0, 4)) {
      const reader = new FileReader()
      reader.onload = () => {
        const result = String(reader.result || '')
        const comma = result.indexOf(',')
        const base64 = comma >= 0 ? result.slice(comma + 1) : ''
        const mime = (file.type || 'image/png') as ImageAttachment['mediaType']
        const validMime: ImageAttachment['mediaType'] = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(mime)
          ? mime
          : 'image/png'
        setAttachments((prev) => [
          ...prev,
          {
            id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            name: file.name || 'image.png',
            mediaType: validMime,
            base64,
            previewUrl: result,
          },
        ])
      }
      reader.readAsDataURL(file)
    }
    triggerHaptic('light', settings.hapticsEnabled)
  }

  const submit = () => {
    if (isStreaming) {
      triggerHaptic('medium', settings.hapticsEnabled)
      onStop()
      return
    }
    const trimmed = draft.trim()
    if (!trimmed && attachments.length === 0) return
    triggerHaptic('medium', settings.hapticsEnabled)
    const imgs = [...attachments]
    setAttachments([])
    onSend(trimmed, imgs)
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      submit()
    }
  }

  const handleVoice = () => {
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition
    if (!SpeechRec) {
      toast('Dùng phím micro trên bàn phím iOS để nhập giọng nói nhanh')
      textareaRef.current?.focus()
      return
    }
    triggerHaptic('light', settings.hapticsEnabled)
    if (listening) {
      setListening(false)
      return
    }
    try {
      const rec = new SpeechRec() as {
        lang: string
        interimResults: boolean
        onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void
        onerror: () => void
        onend: () => void
        start: () => void
      }
      rec.lang = 'vi-VN'
      rec.interimResults = false
      setListening(true)
      rec.onresult = (ev) => {
        const spoken = ev.results?.[0]?.[0]?.transcript ?? ''
        if (spoken) onDraftChange(draft ? `${draft} ${spoken}` : spoken)
      }
      rec.onerror = () => setListening(false)
      rec.onend = () => setListening(false)
      rec.start()
    } catch {
      setListening(false)
    }
  }

  const canSend = isStreaming || draft.trim().length > 0 || attachments.length > 0

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Main Hero or Message Stream */}
      <div
        ref={scrollRef}
        className="no-scrollbar flex-1 min-h-0 overflow-y-auto px-4 pt-2 pb-3"
      >
        {isEmpty ? (
          <div className="flex h-full min-h-[280px] flex-col items-center justify-center text-center select-none pb-10">
            <div className="relative mb-5 flex items-center justify-center">
              <div
                aria-hidden
                className="absolute size-32 rounded-full"
                style={{
                  background:
                    'radial-gradient(circle, rgba(56,189,248,0.28) 0%, rgba(99,102,241,0.14) 48%, rgba(6,7,10,0) 75%)',
                }}
              />
              <img
                src="./logo.png"
                alt="KhoaAris"
                className="relative size-[82px] rounded-full object-cover mix-blend-lighten"
              />
            </div>
            <h1 className="text-[31px] font-semibold tracking-[-0.025em] text-white">
              {getGreeting(settings.userName)}
            </h1>
            <p className="mt-1.5 text-[16px] font-normal text-slate-400/90">
              {activeProject
                ? `Đang mở thư mục “${activeProject.name}” (${activeProject.files?.length ?? 0} tệp)`
                : 'Hôm nay chúng ta làm gì?'}
            </p>
          </div>
        ) : (
          <div className="mx-auto flex w-full max-w-xl flex-col gap-5 pt-2 pb-4">
            {messages.map((msg, i) => {
              const isLastAssistant = msg.role === 'assistant' && i === messages.length - 1
              const showLiveSpinner = isLastAssistant && isStreaming
              const reasoningOpen = expandedReasoning[msg.id] ?? false

              if (msg.role === 'user') {
                return (
                  <div key={msg.id} className="flex flex-col items-end gap-2">
                    {msg.images && msg.images.length > 0 && (
                      <div className="flex flex-wrap justify-end gap-2">
                        {msg.images.map((img) => (
                          <img
                            key={img.id}
                            src={img.previewUrl}
                            alt={img.name}
                            className="size-20 rounded-2xl border border-white/15 object-cover shadow-md"
                          />
                        ))}
                      </div>
                    )}
                    {msg.content && (
                      <div
                        className="max-w-[85%] rounded-[22px] rounded-br-[8px] border border-white/12 bg-white/10 px-4 py-2.5 text-white backdrop-blur-md"
                        style={{ fontSize: settings.fontSize }}
                      >
                        <span className="whitespace-pre-wrap break-words">{msg.content}</span>
                      </div>
                    )}
                  </div>
                )
              }

              return (
                <div key={msg.id} className="flex flex-col items-start gap-2.5">
                  {/* Subtle dark-gray spinner + KhoaAris suy luận ... */}
                  {(showLiveSpinner || (settings.showReasoning && msg.reasoning)) && (
                    <div className="w-full">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedReasoning((prev) => ({ ...prev, [msg.id]: !reasoningOpen }))
                        }
                        className="inline-flex items-center gap-2 text-[13px] font-medium text-slate-400 active:text-slate-200"
                      >
                        {showLiveSpinner ? (
                          <span className="aris-spinner" aria-hidden="true" />
                        ) : (
                          <span className="size-1.5 rounded-full bg-slate-500" aria-hidden="true" />
                        )}
                        <span>
                          {showLiveSpinner
                            ? `KhoaAris suy luận (${elapsedSec} giây)…`
                            : `KhoaAris đã suy luận${msg.durationMs ? ` (${Math.max(1, Math.round(msg.durationMs / 1000))} giây)` : ''}`}
                        </span>
                        {msg.reasoning && (
                          <ChevronDownIcon
                            className={`size-3.5 transition-transform ${reasoningOpen ? 'rotate-180' : ''}`}
                          />
                        )}
                      </button>
                      {reasoningOpen && msg.reasoning && (
                        <div className="mt-2 rounded-2xl border border-white/8 bg-white/[0.03] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-slate-400 whitespace-pre-wrap">
                          {msg.reasoning}
                        </div>
                      )}
                    </div>
                  )}

                  {/* iPhone Project Folder File Actions */}
                  {msg.fileActions && msg.fileActions.length > 0 && (
                    <div className="flex w-full flex-col gap-2">
                      {msg.fileActions.map((act) => (
                        <div
                          key={act.id}
                          className="flex items-center justify-between gap-2.5 rounded-2xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5 text-[13px]"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <FileCodeIcon className="size-4 shrink-0 text-sky-400" />
                            <div className="min-w-0">
                              <div className="truncate font-mono text-[12.5px] text-slate-100">
                                {act.kind === 'read' ? 'Đọc tệp: ' : 'Ghi tệp: '}
                                {act.path}
                              </div>
                              {act.detail && (
                                <div className="truncate text-[11.5px] text-slate-400">{act.detail}</div>
                              )}
                            </div>
                          </div>
                          {act.status === 'pending' ? (
                            <GlassButton
                              size="sm"
                              material="tinted"
                              className="bg-sky-500 text-white shrink-0"
                              onClick={() => {
                                void onApproveFileWrite(msg.id, act)
                              }}
                            >
                              Ghi tệp
                            </GlassButton>
                          ) : act.status === 'done' ? (
                            <span className="shrink-0 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                              Xong
                            </span>
                          ) : (
                            <span className="shrink-0 rounded-full bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-medium text-rose-300">
                              Lỗi
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {msg.error ? (
                    <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-[13.5px] text-rose-200">
                      {msg.error}
                    </div>
                  ) : msg.content ? (
                    <div className="w-full">
                      <MessageMarkdown text={msg.content} fontSize={settings.fontSize} />
                      {!showLiveSpinner && (
                        <div className="mt-2.5 flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard?.writeText(cleanVisibleMarkdown(msg.content))
                              triggerHaptic('light', settings.hapticsEnabled)
                              toast.success('Đã sao chép phản hồi')
                            }}
                            className="inline-flex items-center gap-1 rounded-full border border-white/8 bg-white/[0.04] px-2.5 py-1 text-[11.5px] text-slate-400 active:bg-white/10"
                          >
                            <CopyIcon className="size-3" />
                            <span>Sao chép</span>
                          </button>
                        </div>
                      )}
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Bottom Dock: ONLY Project Pill + Rounded Liquid Glass Composer (Exact Reference Screenshot!) */}
      <div className="mx-auto w-full max-w-xl px-3.5 pb-1.5">
        <div className="mb-2 flex items-center justify-between">
          <GlassPopover from="bottom" tempo="quick">
            <GlassPopoverTrigger className="h-9 max-w-[260px] !px-3 text-[13.5px] font-medium text-slate-200">
              <span className="inline-flex items-center gap-2 truncate">
                <ProjectSquareIcon className="size-4 shrink-0 text-slate-300" />
                <span className="truncate">
                  {activeProject ? activeProject.name : 'Không có dự án'}
                </span>
                <ChevronDownIcon className="size-3.5 shrink-0 text-slate-400" />
              </span>
            </GlassPopoverTrigger>
            <GlassPopoverContent over="edge" side="top" className="w-[300px] p-3.5">
              <GlassPopoverTitle className="mb-1 text-sm font-semibold text-white">
                Thư mục dự án trên iPhone
              </GlassPopoverTitle>
              <p className="mb-3 text-xs text-slate-400">
                Chọn thư mục từ ứng dụng Tệp (Files) để KhoaAris đọc và làm việc trực tiếp.
              </p>

              <GlassPopoverClose
                variant="solid"
                onClick={() => {
                  triggerHaptic('medium', settings.hapticsEnabled)
                  void onPickFolderProject()
                }}
                className="mb-2.5 flex w-full items-center justify-center gap-2"
              >
                <FolderIcon className="size-4" />
                <span>Mở thư mục từ Tệp iPhone</span>
              </GlassPopoverClose>

              <div className="flex max-h-48 flex-col gap-1 overflow-y-auto">
                <GlassPopoverClose
                  onClick={() => {
                    onSelectProject(null)
                    triggerHaptic('light', settings.hapticsEnabled)
                  }}
                  className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-sm"
                >
                  <span>Không dùng dự án</span>
                  {selectedProjectId === null && <CheckIcon className="size-4 text-sky-400" />}
                </GlassPopoverClose>
                {projects.map((p) => (
                  <GlassPopoverClose
                    key={p.id}
                    onClick={() => {
                      onSelectProject(p.id)
                      triggerHaptic('light', settings.hapticsEnabled)
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-sm"
                  >
                    <span className="inline-flex min-w-0 items-center gap-2">
                      <span
                        className="size-2 shrink-0 rounded-full"
                        style={{ backgroundColor: p.accent }}
                      />
                      <span className="truncate">{p.name}</span>
                      <span className="shrink-0 text-[11px] text-slate-400">
                        ({p.files?.length ?? 0} tệp)
                      </span>
                    </span>
                    {selectedProjectId === p.id && <CheckIcon className="size-4 shrink-0 text-sky-400" />}
                  </GlassPopoverClose>
                ))}
              </div>
            </GlassPopoverContent>
          </GlassPopover>
        </div>

        {/* Rounded Liquid Glass Input Card matching screenshot */}
        <div className="aris-composer-card rounded-[26px] px-3.5 pt-3 pb-2.5 transition-all">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={handleFileChange}
          />

          {attachments.length > 0 && (
            <div className="mb-2.5 flex flex-wrap gap-2">
              {attachments.map((img) => (
                <div key={img.id} className="relative">
                  <img
                    src={img.previewUrl}
                    alt={img.name}
                    className="size-14 rounded-xl border border-white/15 object-cover"
                  />
                  <button
                    type="button"
                    aria-label="Xóa ảnh"
                    onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== img.id))}
                    className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full bg-neutral-900/90 text-white ring-1 ring-white/25"
                  >
                    <CloseIcon className="size-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <textarea
            ref={textareaRef}
            rows={1}
            value={draft}
            onChange={(e) => onDraftChange(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Hỏi KhoaAris gì cũng được, hoặc bắt đầu..."
            className="w-full resize-none bg-transparent px-1 pb-2.5 text-[16px] leading-6 text-white placeholder:text-slate-400/75 focus:outline-none"
          />

          {/* Bottom Control Row */}
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <div className="flex items-center gap-2 min-w-0">
              <GlassButton
                size="sm"
                aria-label="Đính kèm ảnh"
                className="w-8 !px-0 shrink-0"
                onClick={() => {
                  triggerHaptic('light', settings.hapticsEnabled)
                  fileInputRef.current?.click()
                }}
              >
                <PlusIcon className="size-4" />
              </GlassButton>

              <GlassPopover from="bottom" tempo="quick">
                <GlassPopoverTrigger className="h-8 max-w-[144px] !px-2.5 text-[12.5px] font-medium">
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <SparkleColorIcon className="size-3.5 shrink-0" />
                    <span className="truncate text-white">{shortModelLabel(settings.model)}</span>
                    <span className="text-slate-400">{EFFORT_LABELS[settings.effort]}</span>
                  </span>
                </GlassPopoverTrigger>
                <GlassPopoverContent over="edge" side="top" className="w-[296px] p-3.5">
                  <GlassPopoverTitle className="mb-2.5 text-sm font-semibold text-white">
                    Mô hình & Mức suy luận
                  </GlassPopoverTitle>
                  <div className="mb-3">
                    <GlassTabs
                      aria-label="Mức suy luận"
                      size="sm"
                      value={settings.effort}
                      onValueChange={(v) => {
                        onUpdateSettings({ effort: v as ReasoningEffort })
                        triggerHaptic('light', settings.hapticsEnabled)
                      }}
                      options={[
                        { value: 'low', label: 'Low' },
                        { value: 'medium', label: 'Medium' },
                        { value: 'high', label: 'High' },
                      ]}
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    {QUICK_MODELS.map((m) => (
                      <GlassPopoverClose
                        key={m.id}
                        onClick={() => {
                          onUpdateSettings({ model: m.id })
                          triggerHaptic('light', settings.hapticsEnabled)
                        }}
                        className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-[13px]"
                      >
                        <span className="truncate">{m.id}</span>
                        {settings.model === m.id && <CheckIcon className="size-4 shrink-0 text-sky-400" />}
                      </GlassPopoverClose>
                    ))}
                  </div>
                </GlassPopoverContent>
              </GlassPopover>

              <GlassDropdownMenu over="edge" from="bottom" tempo="quick">
                <GlassDropdownMenuTrigger
                  aria-label="Quyền thực thi"
                  className="h-8 w-8 !px-0 shrink-0 text-slate-300"
                >
                  <ShieldAlertIcon className="size-4" />
                </GlassDropdownMenuTrigger>
                <GlassDropdownMenuContent>
                  <GlassDropdownMenuItem
                    onSelect={() => {
                      onUpdateSettings({ permissionMode: 'auto' })
                      triggerHaptic('light', settings.hapticsEnabled)
                      toast(`Chế độ: ${PERMISSION_LABELS.auto}`)
                    }}
                  >
                    Tự động đọc & ghi {settings.permissionMode === 'auto' ? '✓' : ''}
                  </GlassDropdownMenuItem>
                  <GlassDropdownMenuItem
                    onSelect={() => {
                      onUpdateSettings({ permissionMode: 'ask' })
                      triggerHaptic('light', settings.hapticsEnabled)
                      toast(`Chế độ: ${PERMISSION_LABELS.ask}`)
                    }}
                  >
                    Hỏi trước khi ghi {settings.permissionMode === 'ask' ? '✓' : ''}
                  </GlassDropdownMenuItem>
                  <GlassDropdownMenuSeparator />
                  <GlassDropdownMenuItem
                    onSelect={() => {
                      onUpdateSettings({ permissionMode: 'readonly' })
                      triggerHaptic('light', settings.hapticsEnabled)
                      toast(`Chế độ: ${PERMISSION_LABELS.readonly}`)
                    }}
                  >
                    Chỉ đọc (An toàn) {settings.permissionMode === 'readonly' ? '✓' : ''}
                  </GlassDropdownMenuItem>
                </GlassDropdownMenuContent>
              </GlassDropdownMenu>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <GlassButton
                size="sm"
                aria-label="Nhập giọng nói"
                material={listening ? 'tinted' : 'clear'}
                className={listening ? 'w-8 !px-0 bg-rose-500 text-white' : 'w-8 !px-0 text-slate-300'}
                onClick={handleVoice}
              >
                <MicIcon className="size-4" />
              </GlassButton>

              <GlassButton
                size="sm"
                aria-label={isStreaming ? 'Dừng phản hồi' : 'Gửi tin nhắn'}
                disabled={!canSend}
                material={canSend ? 'tinted' : 'clear'}
                className={
                  isStreaming
                    ? 'w-8 !px-0 bg-rose-500 text-white'
                    : canSend
                      ? 'w-8 !px-0 bg-sky-500 text-white'
                      : 'w-8 !px-0 text-slate-400'
                }
                onClick={submit}
              >
                {isStreaming ? (
                  <span className="inline-flex items-center justify-center text-white">
                    <StopIcon className="size-3.5 text-white" />
                  </span>
                ) : (
                  <ArrowUpIcon className="size-4" />
                )}
              </GlassButton>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
