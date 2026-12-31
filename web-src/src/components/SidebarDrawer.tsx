import { useMemo, useState } from 'react'
import { GlassBadge, GlassButton, GlassTabs } from '@/components/liquid-glass'
import { GlassSearch, type GlassSearchLayer } from '@/components/liquid-glass/glass-search'
import {
  GlassDialog,
  GlassDialogClose,
  GlassDialogContent,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogTitle,
  createConfirm,
} from '@/components/liquid-glass/glass-dialog'
import { toast } from '@/components/liquid-glass/glass-toast'
import {
  ChatTabIcon,
  CloseIcon,
  CommandIcon,
  FolderIcon,
  PlusIcon,
  SettingsTabIcon,
  TrashIcon,
} from './Icons'
import { QUICK_COMMANDS, type ChatSession, type ProjectItem } from '@/lib/store'
import { triggerHaptic } from '@/lib/bridge'

interface SidebarDrawerProps {
  /** 0 = closed, 1 = fully open (updates 1:1 with finger drag!) */
  progress: number
  isDragging: boolean
  drawerWidth: number
  sessions: ChatSession[]
  activeSessionId: string | null
  projects: ProjectItem[]
  selectedProjectId: string | null
  hapticsEnabled: boolean
  onClose: () => void
  onNewChat: () => void
  onOpenSession: (sessionId: string) => void
  onDeleteSession: (sessionId: string) => void
  onPickFolderProject: () => Promise<void>
  onSelectProject: (projectId: string | null) => void
  onRemoveProject: (projectId: string) => void
  onRunCommand: (cmdText: string) => void
  onOpenSettings: () => void
}

export function SidebarDrawer({
  progress,
  isDragging,
  drawerWidth,
  sessions,
  activeSessionId,
  projects,
  selectedProjectId,
  hapticsEnabled,
  onClose,
  onNewChat,
  onOpenSession,
  onDeleteSession,
  onPickFolderProject,
  onSelectProject,
  onRemoveProject,
  onRunCommand,
  onOpenSettings,
}: SidebarDrawerProps) {
  const [section, setSection] = useState<'sessions' | 'projects' | 'commands'>('sessions')
  const [pendingDelete, setPendingDelete] = useState<ChatSession | null>(null)
  const confirmDelete = useMemo(() => createConfirm(), [])

  const layers = useMemo<GlassSearchLayer[]>(
    () => [
      {
        value: 'sessions',
        label: 'Phiên chat',
        icon: <ChatTabIcon className="size-4" />,
        items: sessions.map((s) => ({
          value: s.id,
          label: s.title || 'Cuộc trò chuyện mới',
          description: `${s.messages.length} tin nhắn`,
        })),
      },
      {
        value: 'projects',
        label: 'Dự án',
        icon: <FolderIcon className="size-4" />,
        items: projects.map((p) => ({
          value: p.id,
          label: p.name,
          description: `${p.files?.length ?? 0} tệp trên iPhone`,
        })),
      },
      {
        value: 'commands',
        label: 'Lệnh',
        icon: <CommandIcon className="size-4" />,
        items: QUICK_COMMANDS.map((c) => ({
          value: c.value,
          label: c.label,
          description: c.description,
        })),
      },
    ],
    [sessions, projects],
  )

  const askDelete = async (session: ChatSession) => {
    setPendingDelete(session)
    const ok = await confirmDelete()
    if (ok) {
      onDeleteSession(session.id)
      triggerHaptic('medium', hapticsEnabled)
      toast.success('Đã xóa phiên trò chuyện')
    }
    setPendingDelete(null)
  }

  const visible = progress > 0.005
  const translateX = (progress - 1) * drawerWidth
  const blurPx = Math.round(progress * 20)

  return (
    <>
      {/* Blurred Dim Backdrop responding live to finger drag */}
      <div
        aria-hidden={!visible}
        onClick={onClose}
        className="fixed inset-0 z-30"
        style={{
          pointerEvents: visible ? 'auto' : 'none',
          opacity: progress,
          backgroundColor: 'rgba(3, 6, 14, 0.54)',
          backdropFilter: `blur(${blurPx}px)`,
          WebkitBackdropFilter: `blur(${blurPx}px)`,
          transition: isDragging ? 'none' : 'opacity 280ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      />

      {/* Full-Height Frosted Liquid Glass Slide-Out Sidebar */}
      <aside
        aria-label="Thanh bên KhoaAgentAris"
        className="aris-sidebar-surface fixed inset-y-0 left-0 z-40 flex flex-col"
        style={{
          width: drawerWidth,
          transform: `translate3d(${translateX}px, 0, 0)`,
          transition: isDragging ? 'none' : 'transform 300ms cubic-bezier(0.22, 1, 0.36, 1)',
          paddingTop: 'max(var(--safe-top), 14px)',
          paddingBottom: 'max(var(--safe-bottom), 14px)',
          pointerEvents: visible ? 'auto' : 'none',
        }}
      >
        {/* Sidebar Header */}
        <div className="flex items-center justify-between px-4 pb-3">
          <div className="flex items-center gap-2">
            <img src="./logo.png" alt="" className="size-7 rounded-full object-cover mix-blend-lighten" />
            <span className="text-[16px] font-semibold tracking-tight text-white">KhoaAris</span>
            <GlassBadge>Aris</GlassBadge>
          </div>
          <GlassButton
            size="sm"
            aria-label="Đóng thanh bên"
            className="w-8 !px-0 text-slate-200"
            onClick={onClose}
          >
            <CloseIcon className="size-4" />
          </GlassButton>
        </div>

        {/* Multi-layer Liquid Glass Search + New Chat */}
        <div className="flex flex-col gap-2.5 px-4 pb-3">
          <GlassSearch
            label="Tìm kiếm trong KhoaAris"
            placeholder="Tìm phiên, dự án, /lệnh…"
            layers={layers}
            layersAfter={1600}
            tempo="quick"
            className="w-full"
            empty={<span className="text-xs text-slate-400">Không có kết quả</span>}
            onAction={(item, layer) => {
              triggerHaptic('light', hapticsEnabled)
              if (layer.value === 'sessions') onOpenSession(item.value)
              else if (layer.value === 'projects') onSelectProject(item.value)
              else if (layer.value === 'commands') onRunCommand(`${item.value} `)
              onClose()
            }}
          />

          <GlassButton
            size="md"
            material="tinted"
            className="w-full bg-sky-500/90 text-white"
            icon={<PlusIcon className="size-4" />}
            iconPosition="start"
            onClick={() => {
              onNewChat()
              onClose()
            }}
          >
            Phiên trò chuyện mới
          </GlassButton>

          <GlassTabs
            aria-label="Mục thanh bên"
            size="sm"
            value={section}
            onValueChange={(v) => {
              setSection(v as 'sessions' | 'projects' | 'commands')
              triggerHaptic('light', hapticsEnabled)
            }}
            options={[
              { value: 'sessions', label: 'Lịch sử' },
              { value: 'projects', label: 'Dự án' },
              { value: 'commands', label: 'Lệnh' },
            ]}
          />
        </div>

        {/* Scrollable Content List */}
        <div className="no-scrollbar flex-1 min-h-0 overflow-y-auto px-4 pb-3">
          {section === 'sessions' && (
            <div className="flex flex-col gap-2">
              {sessions.length === 0 ? (
                <div className="rounded-2xl border border-white/8 bg-white/[0.03] px-4 py-6 text-center text-xs text-slate-400">
                  Chưa có phiên trò chuyện nào.
                </div>
              ) : (
                sessions.map((s) => {
                  const active = s.id === activeSessionId
                  return (
                    <div
                      key={s.id}
                      className={`flex items-center justify-between gap-2 rounded-2xl border px-3 py-2.5 transition-colors ${
                        active
                          ? 'border-sky-400/35 bg-sky-500/12'
                          : 'border-white/8 bg-white/[0.03]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light', hapticsEnabled)
                          onOpenSession(s.id)
                          onClose()
                        }}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="truncate text-[14px] font-medium text-white">
                          {s.title || 'Cuộc trò chuyện mới'}
                        </div>
                        <div className="mt-0.5 text-[11.5px] text-slate-400">
                          {s.messages.length} tin nhắn ·{' '}
                          {new Date(s.updatedAt).toLocaleTimeString('vi-VN', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </div>
                      </button>
                      <button
                        type="button"
                        aria-label="Xóa phiên"
                        onClick={() => {
                          void askDelete(s)
                        }}
                        className="flex size-8 shrink-0 items-center justify-center rounded-full text-slate-400 active:bg-white/10 active:text-rose-300"
                      >
                        <TrashIcon className="size-4" />
                      </button>
                    </div>
                  )
                })
              )}
            </div>
          )}

          {section === 'projects' && (
            <div className="flex flex-col gap-2.5">
              <GlassButton
                size="md"
                className="w-full"
                icon={<FolderIcon className="size-4" />}
                iconPosition="start"
                onClick={() => {
                  triggerHaptic('medium', hapticsEnabled)
                  void onPickFolderProject()
                }}
              >
                Mở thư mục từ Tệp iPhone
              </GlassButton>

              {projects.length === 0 ? (
                <div className="rounded-2xl border border-white/8 bg-white/[0.03] px-4 py-6 text-center text-xs text-slate-400">
                  Bấm nút trên để chọn thư mục từ ứng dụng Tệp (Files) trên iPhone cho AI làm việc trực tiếp.
                </div>
              ) : (
                projects.map((p) => {
                  const active = p.id === selectedProjectId
                  return (
                    <div
                      key={p.id}
                      className={`flex items-center justify-between gap-2 rounded-2xl border px-3 py-2.5 ${
                        active
                          ? 'border-sky-400/35 bg-sky-500/12'
                          : 'border-white/8 bg-white/[0.03]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light', hapticsEnabled)
                          onSelectProject(p.id)
                          onClose()
                        }}
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                      >
                        <span
                          className="size-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: p.accent }}
                        />
                        <div className="min-w-0">
                          <div className="truncate text-[14px] font-medium text-white">{p.name}</div>
                          <div className="truncate text-[11.5px] text-slate-400">
                            {p.files?.length ?? 0} tệp · Đã mở từ iPhone
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        aria-label="Gỡ thư mục"
                        onClick={() => onRemoveProject(p.id)}
                        className="flex size-8 shrink-0 items-center justify-center rounded-full text-slate-400 active:bg-white/10 active:text-rose-300"
                      >
                        <TrashIcon className="size-3.5" />
                      </button>
                    </div>
                  )
                })
              )}
            </div>
          )}

          {section === 'commands' && (
            <div className="flex flex-col gap-2">
              {QUICK_COMMANDS.map((cmd) => (
                <button
                  key={cmd.value}
                  type="button"
                  onClick={() => {
                    triggerHaptic('light', hapticsEnabled)
                    onRunCommand(`${cmd.value} `)
                    onClose()
                  }}
                  className="rounded-2xl border border-white/8 bg-white/[0.03] px-3.5 py-2.5 text-left active:bg-white/10"
                >
                  <div className="font-mono text-[13.5px] font-semibold text-sky-300">{cmd.label}</div>
                  <div className="mt-0.5 text-[12px] text-slate-400">{cmd.description}</div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Sidebar Pinned Footer: Settings & Brain AI */}
        <div className="border-t border-white/10 px-4 pt-3">
          <GlassButton
            size="md"
            className="w-full justify-start"
            icon={<SettingsTabIcon className="size-4.5" />}
            iconPosition="start"
            onClick={() => {
              triggerHaptic('light', hapticsEnabled)
              onClose()
              onOpenSettings()
            }}
          >
            Cài đặt & Brain AI
          </GlassButton>
        </div>
      </aside>

      {/* Apple HIG Liquid Glass Alert Dialog for Session Deletion */}
      <GlassDialog alert controller={confirmDelete.controller}>
        <GlassDialogContent>
          <GlassDialogTitle>Xóa phiên trò chuyện?</GlassDialogTitle>
          <GlassDialogDescription>
            Phiên “{pendingDelete?.title || 'này'}” sẽ bị xóa vĩnh viễn khỏi thiết bị.
          </GlassDialogDescription>
          <GlassDialogFooter>
            <GlassDialogClose>Hủy</GlassDialogClose>
            <GlassDialogClose variant="solid" value="confirm">
              Xóa phiên
            </GlassDialogClose>
          </GlassDialogFooter>
        </GlassDialogContent>
      </GlassDialog>
    </>
  )
}
