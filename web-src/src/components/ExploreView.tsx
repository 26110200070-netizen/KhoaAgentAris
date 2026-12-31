import { useMemo, useState } from 'react'
import { GlassBadge, GlassButton, GlassCard, GlassTabs } from '@/components/liquid-glass'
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
import { ChatTabIcon, CommandIcon, FolderIcon, TrashIcon } from './Icons'
import { QUICK_COMMANDS, type ChatSession, type ProjectItem } from '@/lib/store'
import { triggerHaptic } from '@/lib/bridge'

interface ExploreViewProps {
  sessions: ChatSession[]
  projects: ProjectItem[]
  hapticsEnabled: boolean
  onOpenSession: (sessionId: string) => void
  onDeleteSession: (sessionId: string) => void
  onRunCommand: (commandText: string) => void
  onSelectProject: (projectId: string) => void
}

export function ExploreView({
  sessions,
  projects,
  hapticsEnabled,
  onOpenSession,
  onDeleteSession,
  onRunCommand,
  onSelectProject,
}: ExploreViewProps) {
  const [filter, setFilter] = useState<'all' | 'projects' | 'commands'>('all')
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
        value: 'commands',
        label: 'Lệnh nhanh',
        icon: <CommandIcon className="size-4" />,
        items: QUICK_COMMANDS.map((c) => ({
          value: c.value,
          label: c.label,
          description: c.description,
        })),
      },
      {
        value: 'projects',
        label: 'Dự án',
        icon: <FolderIcon className="size-4" />,
        items: projects.map((p) => ({
          value: p.id,
          label: p.name,
          description: 'Không gian dự án KhoaAris',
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

  return (
    <div className="no-scrollbar h-full overflow-y-auto px-4 pt-2 pb-6">
      <div className="mx-auto flex w-full max-w-xl flex-col gap-5">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-[22px] font-semibold tracking-tight text-white">Khám phá & Lịch sử</h2>
            <p className="text-[13px] text-slate-400">Tìm phiên chat, dự án hoặc lệnh nhanh</p>
          </div>
          <GlassBadge>Aris</GlassBadge>
        </div>

        {/* Real Liquid Glass Multi-layer Search with budding droplets */}
        <GlassSearch
          label="Tìm kiếm trong KhoaAris"
          placeholder="Tìm phiên chat, /commands, dự án…"
          layers={layers}
          layersAfter={1200}
          tempo="quick"
          className="w-full"
          empty={<span className="text-sm text-slate-400">Không tìm thấy kết quả phù hợp</span>}
          onAction={(item, layer) => {
            triggerHaptic('light', hapticsEnabled)
            if (layer.value === 'sessions') onOpenSession(item.value)
            else if (layer.value === 'commands') onRunCommand(`${item.value} `)
            else if (layer.value === 'projects') onSelectProject(item.value)
          }}
        />

        {/* Liquid Glass Travelling-Lens Segmented Tabs */}
        <GlassTabs
          aria-label="Lọc mục khám phá"
          value={filter}
          onValueChange={(v) => {
            setFilter(v as 'all' | 'projects' | 'commands')
            triggerHaptic('light', hapticsEnabled)
          }}
          options={[
            { value: 'all', label: 'Phiên chat' },
            { value: 'projects', label: 'Dự án' },
            { value: 'commands', label: 'Lệnh nhanh' },
          ]}
        />

        {filter === 'all' && (
          <div className="flex flex-col gap-3">
            {sessions.length === 0 ? (
              <div className="rounded-3xl border border-white/10 bg-white/[0.03] px-5 py-8 text-center">
                <p className="text-sm font-medium text-slate-200">Chưa có phiên trò chuyện nào</p>
                <p className="mt-1 text-xs text-slate-400">
                  Bắt đầu hỏi KhoaAris ở tab Chat để lưu lịch sử tại đây.
                </p>
              </div>
            ) : (
              sessions.map((s) => (
                <GlassCard
                  key={s.id}
                  surface="frosted"
                  className="flex items-center justify-between gap-3 rounded-3xl px-4 py-3.5"
                >
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light', hapticsEnabled)
                      onOpenSession(s.id)
                    }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="truncate text-[15px] font-medium text-white">
                      {s.title || 'Cuộc trò chuyện mới'}
                    </div>
                    <div className="mt-0.5 text-[12px] text-slate-400">
                      {s.messages.length} tin nhắn ·{' '}
                      {new Date(s.updatedAt).toLocaleTimeString('vi-VN', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </div>
                  </button>
                  <GlassButton
                    size="sm"
                    aria-label="Xóa phiên"
                    className="w-9 !px-0 text-slate-300"
                    onClick={() => {
                      void askDelete(s)
                    }}
                  >
                    <TrashIcon className="size-4" />
                  </GlassButton>
                </GlassCard>
              ))
            )}
          </div>
        )}

        {filter === 'projects' && (
          <div className="grid grid-cols-1 gap-3">
            {projects.map((p) => {
              const count = sessions.filter((s) => s.projectId === p.id).length
              return (
                <GlassCard
                  key={p.id}
                  surface="frosted"
                  className="flex items-center justify-between rounded-3xl px-4 py-3.5"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className="size-3 shrink-0 rounded-full"
                      style={{ backgroundColor: p.accent }}
                    />
                    <div className="min-w-0">
                      <div className="truncate text-[15px] font-medium text-white">{p.name}</div>
                      <div className="text-[12px] text-slate-400">{count} phiên liên kết</div>
                    </div>
                  </div>
                  <GlassButton
                    size="sm"
                    onClick={() => {
                      triggerHaptic('light', hapticsEnabled)
                      onSelectProject(p.id)
                    }}
                  >
                    Mở
                  </GlassButton>
                </GlassCard>
              )
            })}
          </div>
        )}

        {filter === 'commands' && (
          <div className="flex flex-col gap-2.5">
            {QUICK_COMMANDS.map((cmd) => (
              <GlassCard
                key={cmd.value}
                surface="frosted"
                className="flex items-center justify-between gap-3 rounded-3xl px-4 py-3.5"
              >
                <div className="min-w-0">
                  <div className="font-mono text-[14px] font-semibold text-sky-300">{cmd.label}</div>
                  <div className="mt-0.5 text-[12.5px] text-slate-400">{cmd.description}</div>
                </div>
                <GlassButton
                  size="sm"
                  material="tinted"
                  className="bg-sky-500/90 text-white shrink-0"
                  onClick={() => {
                    triggerHaptic('light', hapticsEnabled)
                    onRunCommand(`${cmd.value} `)
                  }}
                >
                  Dùng
                </GlassButton>
              </GlassCard>
            ))}
          </div>
        )}
      </div>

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
    </div>
  )
}
