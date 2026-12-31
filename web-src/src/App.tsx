import { useCallback, useEffect, useRef, useState, type TouchEvent } from 'react'
import { GlassBadge, GlassButton, GlassSurfaceProvider } from '@/components/liquid-glass'
import { GlassToaster, toast } from '@/components/liquid-glass/glass-toast'
import { CloseIcon, SidebarIcon } from './components/Icons'
import { ChatView } from './components/ChatView'
import { SidebarDrawer } from './components/SidebarDrawer'
import { SettingsView } from './components/SettingsView'
import {
  pickProjectFolder,
  readProjectFile,
  restoreProjectFolder,
  streamChatCompletion,
  triggerHaptic,
  writeProjectFile,
} from './lib/bridge'
import {
  loadProjects,
  loadSessions,
  loadSettings,
  saveProjects,
  saveSessions,
  saveSettings,
  type AppSettings,
  type ChatMessage,
  type ChatSession,
  type FileActionLog,
  type ImageAttachment,
  type ProjectItem,
} from './lib/store'

const DRAWER_WIDTH = 312

export default function App() {
  const [showSplash, setShowSplash] = useState(() => {
    return typeof window === 'undefined' || !window.webkit?.messageHandlers?.nativeFetch
  })
  const [splashFading, setSplashFading] = useState(false)

  // Interactive finger-draggable sidebar progress: 0 = closed, 1 = open
  const [drawerProgress, setDrawerProgress] = useState(0)
  const [isDraggingDrawer, setIsDraggingDrawer] = useState(false)
  const [showSettings, setShowSettings] = useState(false)

  const [settings, setSettings] = useState<AppSettings>(() => loadSettings())
  const [sessions, setSessions] = useState<ChatSession[]>(() => loadSessions())
  const [projects, setProjects] = useState<ProjectItem[]>(() => loadProjects())
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [isStreaming, setIsStreaming] = useState(false)
  const [streamStartedAt, setStreamStartedAt] = useState<number | null>(null)

  const abortRef = useRef<AbortController | null>(null)
  const dragStateRef = useRef<{
    active: boolean
    startX: number
    startY: number
    startProgress: number
    locked: 'horizontal' | 'vertical' | null
  }>({ active: false, startX: 0, startY: 0, startProgress: 0, locked: null })

  // Restore saved iOS security-scoped folder bookmarks on boot
  useEffect(() => {
    let mounted = true
    void (async () => {
      const current = loadProjects()
      if (current.length === 0) return
      const restored = await Promise.all(current.map((p) => restoreProjectFolder(p)))
      if (mounted) setProjects(restored)
    })()
    return () => {
      mounted = false
    }
  }, [])

  useEffect(() => {
    if (!showSplash) return
    const fadeTimer = window.setTimeout(() => setSplashFading(true), 1750)
    const hideTimer = window.setTimeout(() => setShowSplash(false), 2100)
    return () => {
      window.clearTimeout(fadeTimer)
      window.clearTimeout(hideTimer)
    }
  }, [showSplash])

  useEffect(() => {
    saveSettings(settings)
  }, [settings])

  useEffect(() => {
    if (settings.autoSave) saveSessions(sessions)
  }, [sessions, settings.autoSave])

  useEffect(() => {
    saveProjects(projects)
  }, [projects])

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null
  const activeMessages = activeSession?.messages ?? []
  const activeProject = projects.find((p) => p.id === selectedProjectId) ?? null

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }))
  }, [])

  const openDrawer = useCallback(() => {
    setIsDraggingDrawer(false)
    setDrawerProgress(1)
    triggerHaptic('light', settings.hapticsEnabled)
  }, [settings.hapticsEnabled])

  const closeDrawer = useCallback(() => {
    setIsDraggingDrawer(false)
    setDrawerProgress(0)
  }, [])

  // Smooth 1:1 touch drag gesture anywhere across the screen for Sidebar Drawer
  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (showSettings || e.touches.length !== 1) return
    const t = e.touches[0]
    // Open gesture starts anywhere on the left half or when drawer is already open
    if (drawerProgress < 0.05 && t.clientX > window.innerWidth * 0.55) return
    dragStateRef.current = {
      active: true,
      startX: t.clientX,
      startY: t.clientY,
      startProgress: drawerProgress,
      locked: null,
    }
  }

  const handleTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    const st = dragStateRef.current
    if (!st.active || e.touches.length !== 1) return
    const t = e.touches[0]
    const dx = t.clientX - st.startX
    const dy = t.clientY - st.startY

    if (!st.locked) {
      if (Math.hypot(dx, dy) < 8) return
      if (Math.abs(dx) > Math.abs(dy) * 1.15) {
        // Ignore right-to-left swipe when drawer is closed, or left-to-right when open
        if ((st.startProgress === 0 && dx < 0) || (st.startProgress === 1 && dx > 0)) {
          st.active = false
          return
        }
        st.locked = 'horizontal'
        setIsDraggingDrawer(true)
      } else {
        st.locked = 'vertical'
        st.active = false
        return
      }
    }

    if (st.locked === 'horizontal') {
      const next = Math.max(0, Math.min(1, st.startProgress + dx / DRAWER_WIDTH))
      setDrawerProgress(next)
    }
  }

  const handleTouchEnd = () => {
    const st = dragStateRef.current
    if (!st.active) return
    const wasHorizontal = st.locked === 'horizontal'
    st.active = false
    st.locked = null
    if (!wasHorizontal) return
    setIsDraggingDrawer(false)
    const shouldOpen = st.startProgress < 0.5 ? drawerProgress > 0.25 : drawerProgress > 0.72
    setDrawerProgress(shouldOpen ? 1 : 0)
    triggerHaptic('light', settings.hapticsEnabled)
  }

  const handlePickFolderProject = useCallback(async () => {
    try {
      const picked = await pickProjectFolder()
      if (!picked) return
      setProjects((prev) => {
        const filtered = prev.filter((p) => p.name !== picked.name || p.path !== picked.path)
        return [picked, ...filtered]
      })
      setSelectedProjectId(picked.id)
      triggerHaptic('success', settings.hapticsEnabled)
      toast.success(`Đã mở thư mục “${picked.name}” (${picked.files?.length ?? 0} tệp)`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không mở được thư mục')
    }
  }, [settings.hapticsEnabled])

  const handleRemoveProject = useCallback(
    (projectId: string) => {
      setProjects((prev) => prev.filter((p) => p.id !== projectId))
      if (selectedProjectId === projectId) setSelectedProjectId(null)
      toast('Đã gỡ thư mục khỏi danh sách')
    },
    [selectedProjectId],
  )

  const handleApproveFileWrite = useCallback(
    async (messageId: string, action: FileActionLog) => {
      if (!activeProject || action.pendingContent === undefined) return
      const res = await writeProjectFile(activeProject.id, action.path, action.pendingContent)
      if (res.ok && res.files) {
        setProjects((prev) =>
          prev.map((p) => (p.id === activeProject.id ? { ...p, files: res.files } : p)),
        )
      }
      setSessions((prev) =>
        prev.map((s) =>
          s.id === activeSessionId
            ? {
                ...s,
                messages: s.messages.map((m) =>
                  m.id === messageId
                    ? {
                        ...m,
                        fileActions: m.fileActions?.map((a) =>
                          a.id === action.id
                            ? {
                                ...a,
                                status: res.ok ? 'done' : 'error',
                                detail: res.ok ? 'Đã ghi vào thư mục iPhone' : res.error,
                                pendingContent: undefined,
                              }
                            : a,
                        ),
                      }
                    : m,
                ),
              }
            : s,
        ),
      )
      if (res.ok) {
        triggerHaptic('success', settings.hapticsEnabled)
        toast.success(`Đã ghi tệp ${action.path}`)
      } else {
        toast.error(res.error || 'Không ghi được tệp')
      }
    },
    [activeProject, activeSessionId, settings.hapticsEnabled],
  )

  const stopStreaming = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    setIsStreaming(false)
    setStreamStartedAt(null)
  }, [])

  const startNewChat = useCallback(() => {
    stopStreaming()
    setActiveSessionId(null)
    setDraft('')
    setShowSettings(false)
    triggerHaptic('light', settings.hapticsEnabled)
  }, [stopStreaming, settings.hapticsEnabled])

  const handleSend = useCallback(
    async (text: string, images: ImageAttachment[]) => {
      const now = Date.now()
      const userMsg: ChatMessage = {
        id: `u_${now}`,
        role: 'user',
        content: text,
        images: images.length > 0 ? images : undefined,
        createdAt: now,
      }
      const assistantId = `a_${now + 1}`
      const assistantPlaceholder: ChatMessage = {
        id: assistantId,
        role: 'assistant',
        content: '',
        reasoning: '',
        fileActions: [],
        createdAt: now + 1,
      }

      let sessionId = activeSessionId
      let conversationHistory: ChatMessage[] = []

      if (!sessionId) {
        sessionId = `sess_${now}`
        const title = (text || 'Phân tích hình ảnh').slice(0, 42)
        const newSession: ChatSession = {
          id: sessionId,
          title,
          projectId: selectedProjectId,
          messages: [userMsg, assistantPlaceholder],
          updatedAt: now,
        }
        conversationHistory = [userMsg]
        setSessions((prev) => [newSession, ...prev])
        setActiveSessionId(sessionId)
      } else {
        const existing = sessions.find((s) => s.id === sessionId)
        conversationHistory = [...(existing?.messages ?? []), userMsg]
        setSessions((prev) =>
          prev.map((s) =>
            s.id === sessionId
              ? {
                  ...s,
                  messages: [...s.messages, userMsg, assistantPlaceholder],
                  updatedAt: now,
                }
              : s,
          ),
        )
      }

      setDraft('')
      setIsStreaming(true)
      const started = Date.now()
      setStreamStartedAt(started)

      const controller = new AbortController()
      abortRef.current = controller

      const appendFileAction = (action: FileActionLog) => {
        setSessions((prev) =>
          prev.map((s) =>
            s.id === sessionId
              ? {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === assistantId
                      ? { ...m, fileActions: [...(m.fileActions ?? []), action] }
                      : m,
                  ),
                }
              : s,
          ),
        )
      }

      try {
        let currentHistory = [...conversationHistory]
        let projectSnapshot = activeProject

        for (let step = 0; step < 4; step++) {
          const replyText = await streamChatCompletion(currentHistory, settings, projectSnapshot, {
            signal: controller.signal,
            onText: (delta) => {
              setSessions((prev) =>
                prev.map((s) =>
                  s.id === sessionId
                    ? {
                        ...s,
                        updatedAt: Date.now(),
                        messages: s.messages.map((m) =>
                          m.id === assistantId
                            ? {
                                ...m,
                                content:
                                  step > 0 && !m.content.endsWith('\n\n') && m.content.length > 0 && delta
                                    ? m.content + delta
                                    : m.content + delta,
                              }
                            : m,
                        ),
                      }
                    : s,
                ),
              )
            },
            onReasoning: (delta) => {
              setSessions((prev) =>
                prev.map((s) =>
                  s.id === sessionId
                    ? {
                        ...s,
                        messages: s.messages.map((m) =>
                          m.id === assistantId
                            ? { ...m, reasoning: (m.reasoning ?? '') + delta }
                            : m,
                        ),
                      }
                    : s,
                ),
              )
            },
          })

          // Process any iPhone project folder <aris_read> / <aris_write> tool directives
          if (!projectSnapshot) break
          const readMatches = [...replyText.matchAll(/<aris_read\s+path="([^"]+)"\s*\/>/g)]
          const writeMatches = [...replyText.matchAll(/<aris_write\s+path="([^"]+)">([\s\S]*?)<\/aris_write>/g)]
          if (readMatches.length === 0 && writeMatches.length === 0) break

          const toolOutputs: string[] = []
          for (const rm of readMatches) {
            const relPath = rm[1]
            const readRes = await readProjectFile(projectSnapshot.id, relPath)
            appendFileAction({
              id: `fa_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
              kind: 'read',
              path: relPath,
              status: readRes.ok ? 'done' : 'error',
              detail: readRes.ok
                ? `${(readRes.content?.length ?? 0).toLocaleString()} ký tự`
                : readRes.error,
            })
            toolOutputs.push(
              readRes.ok
                ? `[NỘI DUNG TỆP ${relPath}]\n\`\`\`\n${readRes.content ?? ''}\n\`\`\``
                : `[LỖI ĐỌC TỆP ${relPath}]: ${readRes.error ?? 'Không đọc được'}`,
            )
          }

          for (const wm of writeMatches) {
            const relPath = wm[1]
            const fileBody = wm[2].replace(/^\n/, '')
            if (settings.permissionMode === 'readonly') {
              appendFileAction({
                id: `fa_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                kind: 'write',
                path: relPath,
                status: 'error',
                detail: 'Đang ở chế độ Chỉ đọc (An toàn)',
              })
              toolOutputs.push(`[TỪ CHỐI GHI ${relPath}]: Chế độ hiện tại là Chỉ đọc.`)
            } else if (settings.permissionMode === 'ask') {
              appendFileAction({
                id: `fa_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                kind: 'write',
                path: relPath,
                status: 'pending',
                detail: 'Đang chờ bạn bấm xác nhận ghi vào iPhone',
                pendingContent: fileBody,
              })
              toolOutputs.push(`[CHỜ XÁC NHẬN GHI ${relPath}]: Đã hiển thị nút phê duyệt cho người dùng.`)
            } else {
              const writeRes = await writeProjectFile(projectSnapshot.id, relPath, fileBody)
              if (writeRes.ok && writeRes.files) {
                projectSnapshot = { ...projectSnapshot, files: writeRes.files }
                setProjects((prev) =>
                  prev.map((p) => (p.id === projectSnapshot!.id ? projectSnapshot! : p)),
                )
              }
              appendFileAction({
                id: `fa_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                kind: 'write',
                path: relPath,
                status: writeRes.ok ? 'done' : 'error',
                detail: writeRes.ok ? 'Đã ghi trực tiếp vào thư mục iPhone' : writeRes.error,
              })
              toolOutputs.push(
                writeRes.ok
                  ? `[ĐÃ GHI THÀNH CÔNG ${relPath}]`
                  : `[LỖI GHI TỆP ${relPath}]: ${writeRes.error ?? 'Thất bại'}`,
              )
            }
          }

          // Only continue another turn automatically if AI read files and needs to answer based on them
          if (readMatches.length === 0) break

          currentHistory = [
            ...currentHistory,
            { id: `step_a_${step}`, role: 'assistant', content: replyText, createdAt: Date.now() },
            {
              id: `step_u_${step}`,
              role: 'user',
              content: `Kết quả thao tác tệp dự án:\n${toolOutputs.join('\n\n')}\n\nHãy tiếp tục trả lời người dùng dựa trên nội dung tệp vừa đọc.`,
              createdAt: Date.now(),
            },
          ]
          // Add paragraph break before next turn's text
          setSessions((prev) =>
            prev.map((s) =>
              s.id === sessionId
                ? {
                    ...s,
                    messages: s.messages.map((m) =>
                      m.id === assistantId && m.content.trim().length > 0
                        ? { ...m, content: m.content + '\n\n' }
                        : m,
                    ),
                  }
                : s,
            ),
          )
        }

        const durationMs = Date.now() - started
        setSessions((prev) =>
          prev.map((s) =>
            s.id === sessionId
              ? {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === assistantId ? { ...m, durationMs } : m,
                  ),
                }
              : s,
          ),
        )
        triggerHaptic('success', settings.hapticsEnabled)
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return
        const message = err instanceof Error ? err.message : 'Không thể kết nối máy chủ AI'
        setSessions((prev) =>
          prev.map((s) =>
            s.id === sessionId
              ? {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === assistantId ? { ...m, error: message } : m,
                  ),
                }
              : s,
          ),
        )
        triggerHaptic('error', settings.hapticsEnabled)
        toast.error(message)
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null
          setIsStreaming(false)
          setStreamStartedAt(null)
        }
      }
    },
    [activeProject, activeSessionId, selectedProjectId, sessions, settings],
  )

  return (
    <GlassSurfaceProvider surface={settings.glassSurface}>
      <div
        className="aris-canvas relative h-dvh w-full overflow-hidden"
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
      >
        {/* Main Full-Screen Edge-to-Edge Chat Layer (subtly blurs & scales as sidebar slides open!) */}
        <div
          className="flex h-full w-full flex-col overflow-hidden"
          style={{
            paddingTop: 'max(var(--safe-top), 12px)',
            paddingBottom: 'max(var(--safe-bottom), 10px)',
            transform: `scale(${1 - drawerProgress * 0.025}) translate3d(${drawerProgress * 18}px, 0, 0)`,
            filter: drawerProgress > 0.01 ? `blur(${(drawerProgress * 3.5).toFixed(1)}px)` : 'none',
            transition: isDraggingDrawer
              ? 'none'
              : 'transform 300ms cubic-bezier(0.22, 1, 0.36, 1), filter 300ms ease',
          }}
        >
          {/* Floating Top Header: Left [Sidebar Icon] KhoaAris [Aris] — Right [✕ New Chat] */}
          <header className="z-20 flex shrink-0 items-center justify-between px-4 py-1.5">
            <div className="flex items-center gap-2.5">
              <GlassButton
                size="md"
                aria-label="Mở thanh bên"
                className="w-10 !px-0 text-white"
                onClick={openDrawer}
              >
                <SidebarIcon className="size-[18px]" />
              </GlassButton>
              <span className="text-[16px] font-semibold tracking-tight text-white/95">KhoaAris</span>
              <GlassBadge>Aris</GlassBadge>
            </div>
            <GlassButton
              size="md"
              aria-label="Phiên mới"
              className="w-10 !px-0 text-white"
              onClick={startNewChat}
            >
              <CloseIcon className="size-4.5" />
            </GlassButton>
          </header>

          {/* Full-Height Chat Screen (NO bottom tab bar!) */}
          <main className="min-h-0 flex-1 overflow-hidden">
            <ChatView
              messages={activeMessages}
              isStreaming={isStreaming}
              streamStartedAt={streamStartedAt}
              settings={settings}
              projects={projects}
              selectedProjectId={selectedProjectId}
              draft={draft}
              onDraftChange={setDraft}
              onSelectProject={setSelectedProjectId}
              onPickFolderProject={handlePickFolderProject}
              onApproveFileWrite={handleApproveFileWrite}
              onUpdateSettings={updateSettings}
              onSend={handleSend}
              onStop={stopStreaming}
            />
          </main>
        </div>

        {/* Interactive Finger-Draggable Blurred Liquid Glass Sidebar Drawer */}
        <SidebarDrawer
          progress={drawerProgress}
          isDragging={isDraggingDrawer}
          drawerWidth={DRAWER_WIDTH}
          sessions={sessions}
          activeSessionId={activeSessionId}
          projects={projects}
          selectedProjectId={selectedProjectId}
          hapticsEnabled={settings.hapticsEnabled}
          onClose={closeDrawer}
          onNewChat={startNewChat}
          onOpenSession={(id) => {
            setActiveSessionId(id)
            const found = sessions.find((s) => s.id === id)
            if (found) setSelectedProjectId(found.projectId)
          }}
          onDeleteSession={(id) => {
            setSessions((prev) => prev.filter((s) => s.id !== id))
            if (activeSessionId === id) setActiveSessionId(null)
          }}
          onPickFolderProject={handlePickFolderProject}
          onSelectProject={setSelectedProjectId}
          onRemoveProject={handleRemoveProject}
          onRunCommand={(cmdText) => setDraft(cmdText)}
          onOpenSettings={() => setShowSettings(true)}
        />

        {/* Full-Screen Liquid Glass Settings & Brain AI Sheet */}
        {showSettings && (
          <div
            className="aris-canvas fixed inset-0 z-40 flex flex-col overflow-hidden"
            style={{
              paddingTop: 'max(var(--safe-top), 12px)',
              paddingBottom: 'max(var(--safe-bottom), 10px)',
            }}
          >
            <header className="flex shrink-0 items-center justify-between px-4 py-1.5">
              <span className="text-[16px] font-semibold tracking-tight text-white">Cài đặt</span>
              <GlassButton
                size="md"
                aria-label="Đóng cài đặt"
                className="w-10 !px-0 text-white"
                onClick={() => {
                  triggerHaptic('light', settings.hapticsEnabled)
                  setShowSettings(false)
                }}
              >
                <CloseIcon className="size-4.5" />
              </GlassButton>
            </header>
            <div className="min-h-0 flex-1 overflow-hidden">
              <SettingsView
                settings={settings}
                sessionCount={sessions.length}
                onUpdateSettings={updateSettings}
                onClearAllSessions={async () => {
                  setSessions([])
                  setActiveSessionId(null)
                  saveSessions([])
                }}
              />
            </div>
          </div>
        )}

        {/* Liquid Glass Toast Stack */}
        <GlassToaster
          side="top"
          align="center"
          offset={56}
          gather={false}
          labels={{ less: 'Thu gọn', clear: 'Xóa hết' }}
        />

        {/* 2-second Launch Splash Screen (Web preview; native iOS uses SwiftUI splash) */}
        {showSplash && (
          <div
            className={`aris-canvas fixed inset-0 z-50 flex flex-col items-center justify-center transition-opacity duration-300 ${
              splashFading ? 'opacity-0 pointer-events-none' : 'opacity-100'
            }`}
          >
            <div className="splash-logo-anim flex flex-col items-center gap-4">
              <div className="relative flex items-center justify-center">
                <div
                  aria-hidden
                  className="absolute size-36 rounded-full"
                  style={{
                    background:
                      'radial-gradient(circle, rgba(56,189,248,0.34) 0%, rgba(99,102,241,0.16) 46%, rgba(6,7,10,0) 75%)',
                  }}
                />
                <img
                  src="./logo.png"
                  alt="KhoaAgentAris"
                  className="relative size-24 rounded-full object-cover mix-blend-lighten"
                />
              </div>
              <span className="text-[20px] font-semibold tracking-tight text-white/95">
                KhoaAgentAris
              </span>
            </div>
          </div>
        )}
      </div>
    </GlassSurfaceProvider>
  )
}
