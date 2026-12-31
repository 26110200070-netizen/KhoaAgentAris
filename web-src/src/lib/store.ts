export type ReasoningEffort = 'low' | 'medium' | 'high'
export type ApiFormat = 'anthropic' | 'openai'
export type PermissionMode = 'auto' | 'ask' | 'readonly'
export type GlassSurfaceChoice = 'hybrid' | 'liquid' | 'frosted'

export interface ImageAttachment {
  id: string
  name: string
  mediaType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'
  base64: string
  previewUrl: string
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  reasoning?: string
  images?: ImageAttachment[]
  createdAt: number
  durationMs?: number
  error?: string
}

export interface ChatSession {
  id: string
  title: string
  projectId: string | null
  messages: ChatMessage[]
  updatedAt: number
  pinned?: boolean
}

export interface ProjectItem {
  id: string
  name: string
  accent: string
}

export interface AppSettings {
  userName: string
  baseUrl: string
  apiKey: string
  apiFormat: ApiFormat
  model: string
  effort: ReasoningEffort
  permissionMode: PermissionMode
  temperature: number
  maxTokens: number
  fontSize: number
  brainPrompt: string
  brainEnforced: boolean
  showReasoning: boolean
  visionEnabled: boolean
  hapticsEnabled: boolean
  autoSave: boolean
  glassSurface: GlassSurfaceChoice
}

export const DEFAULT_SETTINGS: AppSettings = {
  userName: 'Khoa',
  baseUrl: 'https://ai.srimpz.com/v1',
  apiKey: 'sk-9e554fa2e29a713738b8f02a3e1128394bd18089f4d6dbf2d33f5c1117792f5d',
  apiFormat: 'anthropic',
  model: 'deepseek-v4.1-flash-1214',
  effort: 'low',
  permissionMode: 'auto',
  temperature: 0.7,
  maxTokens: 4096,
  fontSize: 15,
  brainPrompt: '',
  brainEnforced: true,
  showReasoning: true,
  visionEnabled: true,
  hapticsEnabled: true,
  autoSave: true,
  glassSurface: 'hybrid',
}

export const DEFAULT_PROJECTS: ProjectItem[] = [
  { id: 'proj-ios', name: 'KhoaAgentAris iOS', accent: '#38bdf8' },
  { id: 'proj-dev', name: 'Lập trình & Debug', accent: '#818cf8' },
  { id: 'proj-research', name: 'Nghiên cứu AI', accent: '#34d399' },
]

export const QUICK_COMMANDS = [
  { value: '/code', label: '/code', description: 'Viết mã sạch, tối ưu và có giải thích rõ ràng' },
  { value: '/debug', label: '/debug', description: 'Phân tích nguyên nhân gốc và sửa lỗi triệt để' },
  { value: '/tomtat', label: '/tomtat', description: 'Tóm tắt nhanh trọng tâm theo gạch đầu dòng' },
  { value: '/dich', label: '/dich', description: 'Dịch tự nhiên sang tiếng Việt hoặc tiếng Anh' },
  { value: '/plan', label: '/plan', description: 'Lập kế hoạch chi tiết từng bước thực hiện' },
]

const SETTINGS_KEY = 'khoaagentaris.settings.v1'
const SESSIONS_KEY = 'khoaagentaris.sessions.v1'
const PROJECTS_KEY = 'khoaagentaris.projects.v1'

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY)
    if (!raw) return DEFAULT_SETTINGS
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) }
  } catch {
    return DEFAULT_SETTINGS
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
  } catch {
    // ignore quota errors
  }
}

export function loadSessions(): ChatSession[] {
  try {
    const raw = localStorage.getItem(SESSIONS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function saveSessions(sessions: ChatSession[]): void {
  try {
    // Strip heavy base64 data when persisting to localStorage to stay well under quota
    const slim = sessions.slice(0, 40).map((s) => ({
      ...s,
      messages: s.messages.map((m) => ({
        ...m,
        images: m.images?.map((img) => ({
          ...img,
          base64: img.base64.length > 200_000 ? '' : img.base64,
        })),
      })),
    }))
    localStorage.setItem(SESSIONS_KEY, JSON.stringify(slim))
  } catch {
    // ignore quota errors
  }
}

export function loadProjects(): ProjectItem[] {
  try {
    const raw = localStorage.getItem(PROJECTS_KEY)
    if (!raw) return DEFAULT_PROJECTS
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_PROJECTS
  } catch {
    return DEFAULT_PROJECTS
  }
}

export function saveProjects(projects: ProjectItem[]): void {
  try {
    localStorage.setItem(PROJECTS_KEY, JSON.stringify(projects))
  } catch {
    // ignore quota errors
  }
}

export function getGreeting(name: string): string {
  const hour = new Date().getHours()
  const cleanName = name.trim() || 'Khoa'
  if (hour >= 5 && hour < 12) return `Chào buổi sáng, ${cleanName}`
  if (hour >= 12 && hour < 18) return `Chào buổi chiều, ${cleanName}`
  return `Chào buổi tối, ${cleanName}`
}
