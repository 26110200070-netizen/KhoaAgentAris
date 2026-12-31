import { useCallback, useEffect, useRef, useState } from 'react'
import { GlassBadge, GlassButton, GlassSurfaceProvider } from '@/components/liquid-glass'
import { GlassTabBar, GlassTabBarPanel } from '@/components/liquid-glass/glass-tab-bar'
import { GlassToaster, toast } from '@/components/liquid-glass/glass-toast'
import { ChatTabIcon, CloseIcon, SearchTabIcon, SettingsTabIcon } from './components/Icons'
import { ChatView } from './components/ChatView'
import { ExploreView } from './components/ExploreView'
import { SettingsView } from './components/SettingsView'
import { streamChatCompletion, triggerHaptic } from './lib/bridge'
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
  type ImageAttachment,
  type ProjectItem,
} from './lib/store'

type MainTab = 'chat' | 'explore' | 'settings'

export default function App() {
  // 2.0-second launch splash screen (matches native Swift splash seamlessly)
  const [showSplash, setShowSplash] = useState(() => {
    // When running inside native iOS shell, native SwiftUI owns the 2s splash screen
    // so there is zero double-splash; in browser preview, React renders the exact 2s splash.
    return typeof window === 'undefined' || !window.webkit?.messageHandlers?.nativeFetch
  })
  const [splashFading, setSplashFading] = useState(false)

  const [tab, setTab] = useState<MainTab>('chat')
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings())
  const [sessions, setSessions] = useState<ChatSession[]>(() => loadSessions())
  const [projects, setProjects] = useState<ProjectItem[]>(() => loadProjects())
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [isStreaming, setIsStreaming] = useState(false)
  const [streamStartedAt, setStreamStartedAt] = useState<number | null>(null)

  const abortRef = useRef<AbortController | null>(null)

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

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }))
  }, [])

  const createProject = useCallback((name: string) => {
    const palette = ['#38bdf8', '#818cf8', '#34d399', '#f472b6', '#fbbf24']
    const item: ProjectItem = {
      id: `proj_${Date.now()}`,
      name,
      accent: palette[Math.floor(Math.random() * palette.length)],
    }
    setProjects((prev) => [item, ...prev])
    setSelectedProjectId(item.id)
  }, [])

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
    setTab('chat')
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
        createdAt: now + 1,
      }

      let sessionId = activeSessionId
      let historyForRequest: ChatMessage[] = []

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
        historyForRequest = [userMsg]
        setSessions((prev) => [newSession, ...prev])
        setActiveSessionId(sessionId)
      } else {
        const existing = sessions.find((s) => s.id === sessionId)
        historyForRequest = [...(existing?.messages ?? []), userMsg]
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

      try {
        await streamChatCompletion(historyForRequest, settings, {
          signal: controller.signal,
          onText: (delta) => {
            setSessions((prev) =>
              prev.map((s) =>
                s.id === sessionId
                  ? {
                      ...s,
                      updatedAt: Date.now(),
                      messages: s.messages.map((m) =>
                        m.id === assistantId ? { ...m, content: m.content + delta } : m,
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
    [activeSessionId, selectedProjectId, sessions, settings],
  )

  return (
    <GlassSurfaceProvider surface={settings.glassSurface}>
      <div
        className="aris-canvas relative flex h-dvh w-full flex-col overflow-hidden"
        style={{
          paddingTop: 'max(var(--safe-top), 12px)',
          paddingBottom: 'max(var(--safe-bottom), 10px)',
        }}
      >
        {/* Subtle top floating chrome matching the reference screenshot */}
        <header className="z-20 flex shrink-0 items-center justify-between px-4 py-1.5">
          <div className="flex items-center gap-2">
            <img src="./logo.png" alt="" className="size-6 object-contain opacity-90" />
            <span className="text-[15px] font-semibold tracking-tight text-white/95">KhoaAris</span>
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

        {/* Main Content + Floating Liquid Glass Tab Bar */}
        <GlassTabBar
          aria-label="Điều hướng chính KhoaAgentAris"
          value={tab}
          onValueChange={(next) => {
            setTab(next as MainTab)
            triggerHaptic('light', settings.hapticsEnabled)
          }}
          className="mx-auto mt-1 shrink-0"
          items={[
            { value: 'chat', label: 'Chat', icon: <ChatTabIcon /> },
            { value: 'explore', label: 'Tìm kiếm', icon: <SearchTabIcon /> },
            { value: 'settings', label: 'Cài đặt', icon: <SettingsTabIcon /> },
          ]}
        >
          <GlassTabBarPanel value="chat" className="min-h-0 flex-1 overflow-hidden">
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
              onCreateProject={createProject}
              onUpdateSettings={updateSettings}
              onSend={handleSend}
              onStop={stopStreaming}
            />
          </GlassTabBarPanel>

          <GlassTabBarPanel value="explore" className="min-h-0 flex-1 overflow-hidden">
            <ExploreView
              sessions={sessions}
              projects={projects}
              hapticsEnabled={settings.hapticsEnabled}
              onOpenSession={(id) => {
                setActiveSessionId(id)
                const found = sessions.find((s) => s.id === id)
                if (found) setSelectedProjectId(found.projectId)
                setTab('chat')
              }}
              onDeleteSession={(id) => {
                setSessions((prev) => prev.filter((s) => s.id !== id))
                if (activeSessionId === id) setActiveSessionId(null)
              }}
              onRunCommand={(cmdText) => {
                setDraft(cmdText)
                setTab('chat')
              }}
              onSelectProject={(projectId) => {
                setSelectedProjectId(projectId)
                setTab('chat')
              }}
            />
          </GlassTabBarPanel>

          <GlassTabBarPanel value="settings" className="min-h-0 flex-1 overflow-hidden">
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
          </GlassTabBarPanel>
        </GlassTabBar>

        {/* Liquid Glass Toast Stack */}
        <GlassToaster
          side="top"
          align="center"
          offset={56}
          gather={false}
          labels={{ less: 'Thu gọn', clear: 'Xóa hết' }}
        />

        {/* 2-second Launch Splash Screen (Web preview; native iOS uses native SwiftUI splash) */}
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
                  className="relative size-24 object-contain drop-shadow-[0_12px_36px_rgba(56,189,248,0.4)]"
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
