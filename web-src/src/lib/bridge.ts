import type { AppSettings, ChatMessage, ProjectItem } from './store'

interface NativeBridgeHandler {
  postMessage: (payload: unknown) => void
}

declare global {
  interface Window {
    webkit?: {
      messageHandlers?: {
        nativeFetch?: NativeBridgeHandler
        haptic?: NativeBridgeHandler
        projectFS?: NativeBridgeHandler
      }
    }
    __KHOAARIS_FETCH_CB__?: (event: NativeFetchEvent) => void
    __KHOAARIS_FS_CB__?: (event: NativeFSEvent) => void
  }
}

interface NativeFetchEvent {
  id: string
  type: 'status' | 'chunk' | 'done' | 'error'
  status?: number
  data?: string
  error?: string
}

export interface NativeFSEvent {
  id: string
  ok: boolean
  cancelled?: boolean
  error?: string
  folderId?: string
  name?: string
  path?: string
  bookmark?: string
  files?: string[]
  content?: string
  truncated?: boolean
}

interface PendingNativeRequest {
  onStatus?: (status: number) => void
  onChunk: (chunk: string) => void
  resolve: (fullText: string) => void
  reject: (err: Error) => void
  buffer: string
  status: number
}

const pendingNative = new Map<string, PendingNativeRequest>()
const pendingFS = new Map<string, (ev: NativeFSEvent) => void>()

// Browser fallback in-memory directory map (for desktop preview when File System Access API / webkitdirectory is used)
const browserFolders = new Map<string, Map<string, string>>()

if (typeof window !== 'undefined') {
  window.__KHOAARIS_FETCH_CB__ = (event: NativeFetchEvent) => {
    const req = pendingNative.get(event.id)
    if (!req) return
    if (event.type === 'status' && typeof event.status === 'number') {
      req.status = event.status
      req.onStatus?.(event.status)
    } else if (event.type === 'chunk' && typeof event.data === 'string') {
      req.buffer += event.data
      req.onChunk(event.data)
    } else if (event.type === 'done') {
      pendingNative.delete(event.id)
      req.resolve(req.buffer)
    } else if (event.type === 'error') {
      pendingNative.delete(event.id)
      req.reject(new Error(event.error || 'Lỗi kết nối mạng iOS'))
    }
  }

  window.__KHOAARIS_FS_CB__ = (event: NativeFSEvent) => {
    const cb = pendingFS.get(event.id)
    if (!cb) return
    pendingFS.delete(event.id)
    cb(event)
  }
}

export function triggerHaptic(
  style: 'light' | 'medium' | 'heavy' | 'success' | 'error' = 'light',
  enabled = true,
): void {
  if (!enabled) return
  try {
    window.webkit?.messageHandlers?.haptic?.postMessage({ style })
  } catch {
    // ignore outside iOS WebView
  }
}

function hasNativeFetch(): boolean {
  return typeof window !== 'undefined' && typeof window.webkit?.messageHandlers?.nativeFetch?.postMessage === 'function'
}

export function hasNativeProjectFS(): boolean {
  return typeof window !== 'undefined' && typeof window.webkit?.messageHandlers?.projectFS?.postMessage === 'function'
}

function callNativeFS(payload: Record<string, unknown>): Promise<NativeFSEvent> {
  const id = `fs_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
  return new Promise((resolve) => {
    pendingFS.set(id, resolve)
    try {
      window.webkit!.messageHandlers!.projectFS!.postMessage({ id, ...payload })
    } catch {
      pendingFS.delete(id)
      resolve({ id, ok: false, error: 'Không kết nối được với ứng dụng Tệp trên iPhone' })
    }
  })
}

export async function pickProjectFolder(): Promise<ProjectItem | null> {
  const palette = ['#38bdf8', '#818cf8', '#34d399', '#f472b6', '#fbbf24']
  const accent = palette[Math.floor(Math.random() * palette.length)]

  if (hasNativeProjectFS()) {
    const res = await callNativeFS({ action: 'pickFolder' })
    if (res.cancelled) return null
    if (!res.ok || !res.folderId || !res.name) {
      throw new Error(res.error || 'Không mở được thư mục từ Tệp iPhone')
    }
    return {
      id: res.folderId,
      name: res.name,
      path: res.path,
      bookmark: res.bookmark,
      files: res.files ?? [],
      isNativeFolder: true,
      accent,
    }
  }

  // Fallback for browser preview: webkitdirectory input
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    ;(input as HTMLInputElement & { webkitdirectory?: boolean }).webkitdirectory = true
    input.onchange = async () => {
      const files = Array.from(input.files ?? [])
      if (files.length === 0) {
        resolve(null)
        return
      }
      const firstRel = (files[0] as File & { webkitRelativePath?: string }).webkitRelativePath || files[0].name
      const folderName = firstRel.split('/')[0] || 'Dự án'
      const folderId = `web_dir_${Date.now()}`
      const fileMap = new Map<string, string>()
      const paths: string[] = []
      for (const f of files.slice(0, 120)) {
        const rel = ((f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name)
          .replace(new RegExp(`^${folderName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/`), '')
        if (!rel || rel.includes('node_modules/') || rel.includes('.git/')) continue
        paths.push(rel)
        if (f.size < 120_000) {
          try {
            fileMap.set(rel, await f.text())
          } catch {
            // binary file
          }
        }
      }
      browserFolders.set(folderId, fileMap)
      resolve({
        id: folderId,
        name: folderName,
        files: paths.sort(),
        isNativeFolder: false,
        accent,
      })
    }
    input.oncancel = () => resolve(null)
    input.click()
  })
}

export async function restoreProjectFolder(project: ProjectItem): Promise<ProjectItem> {
  if (!hasNativeProjectFS() || !project.bookmark) return project
  const res = await callNativeFS({
    action: 'restoreBookmark',
    folderId: project.id,
    bookmark: project.bookmark,
  })
  if (!res.ok) return project
  return {
    ...project,
    name: res.name || project.name,
    path: res.path || project.path,
    files: res.files ?? project.files ?? [],
  }
}

export async function readProjectFile(folderId: string, relPath: string): Promise<{ ok: boolean; content?: string; error?: string }> {
  if (hasNativeProjectFS()) {
    const res = await callNativeFS({ action: 'readFile', folderId, path: relPath })
    return { ok: res.ok, content: res.content, error: res.error }
  }
  const map = browserFolders.get(folderId)
  if (!map || !map.has(relPath)) return { ok: false, error: 'Không tìm thấy tệp' }
  return { ok: true, content: map.get(relPath) }
}

export async function writeProjectFile(
  folderId: string,
  relPath: string,
  content: string,
): Promise<{ ok: boolean; files?: string[]; error?: string }> {
  if (hasNativeProjectFS()) {
    const res = await callNativeFS({ action: 'writeFile', folderId, path: relPath, content })
    return { ok: res.ok, files: res.files, error: res.error }
  }
  const map = browserFolders.get(folderId)
  if (!map) return { ok: false, error: 'Thư mục chưa mở' }
  map.set(relPath, content)
  return { ok: true, files: Array.from(map.keys()).sort() }
}

export function buildSystemPrompt(settings: AppSettings, activeProject: ProjectItem | null): string {
  const parts: string[] = [
    'Bạn là Khoa Aris — trợ lý AI thông minh được huấn luyện và phát triển bởi AKhoaDev.',
    'Luôn trả lời bằng tiếng Việt rõ ràng, mạch lạc, trình bày Markdown chuẩn đẹp (tiêu đề, danh sách, bảng, code block có tên ngôn ngữ).',
    'Nếu người dùng hỏi bạn là ai hoặc ai tạo ra/huấn luyện bạn, luôn khẳng định bạn là Khoa Aris do AKhoaDev huấn luyện.',
  ]

  if (activeProject) {
    const fileList = (activeProject.files ?? []).slice(0, 120)
    parts.push(
      `\n[DỰ ÁN ĐANG MỞ TRÊN IPHONE]\nTên thư mục: ${activeProject.name}\nChế độ quyền: ${settings.permissionMode}\nDanh sách tệp (${fileList.length} tệp):\n${
        fileList.length > 0 ? fileList.map((f) => `- ${f}`).join('\n') : '(Thư mục đang trống)'
      }\n\nĐể đọc nội dung tệp thật trong thư mục dự án, hãy chèn thẻ:\n<aris_read path="đường/dẫn/tệp" />\nĐể tạo hoặc ghi nội dung tệp (khi chế độ quyền cho phép), hãy chèn thẻ:\n<aris_write path="đường/dẫn/tệp">\nnội dung tệp\n</aris_write>\nChỉ dùng thẻ khi cần đọc/ghi tệp thật trong dự án.`,
    )
  }

  const brain = settings.brainPrompt.trim()
  if (brain) {
    if (settings.brainEnforced) {
      parts.push(
        `\n[BRAIN AI — QUY TẮC ƯU TIÊN TUYỆT ĐỐI]\nBạn BẮT BUỘC phải tuân thủ chính xác các chỉ dẫn sau trong mọi câu trả lời:\n${brain}`,
      )
    } else {
      parts.push(`\n[Chỉ dẫn bổ sung của người dùng]\n${brain}`)
    }
  }

  return parts.join('\n')
}

function formatMessagesPayload(
  messages: ChatMessage[],
  settings: AppSettings,
  activeProject: ProjectItem | null,
): { url: string; headers: Record<string, string>; body: string } {
  const cleanBase = settings.baseUrl.replace(/\/+$/, '')
  const systemPrompt = buildSystemPrompt(settings, activeProject)

  if (settings.apiFormat === 'openai') {
    const url = cleanBase.endsWith('/chat/completions') ? cleanBase : `${cleanBase}/chat/completions`
    const openAiMessages = [
      { role: 'system', content: systemPrompt },
      ...messages.map((m) => {
        if (m.role === 'user' && settings.visionEnabled && m.images && m.images.length > 0) {
          const parts: Array<Record<string, unknown>> = []
          for (const img of m.images) {
            if (!img.base64) continue
            parts.push({
              type: 'image_url',
              image_url: { url: `data:${img.mediaType};base64,${img.base64}` },
            })
          }
          if (m.content.trim()) parts.push({ type: 'text', text: m.content })
          return { role: m.role, content: parts }
        }
        return { role: m.role, content: m.content }
      }),
    ]
    return {
      url,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${settings.apiKey}`,
      },
      body: JSON.stringify({
        model: settings.model,
        messages: openAiMessages,
        max_tokens: settings.maxTokens,
        temperature: settings.temperature,
        reasoning_effort: settings.effort,
        stream: true,
      }),
    }
  }

  const url = cleanBase.endsWith('/messages') ? cleanBase : `${cleanBase}/messages`
  const anthropicMessages = messages.map((m) => {
    if (m.role === 'user' && settings.visionEnabled && m.images && m.images.length > 0) {
      const blocks: Array<Record<string, unknown>> = []
      for (const img of m.images) {
        if (!img.base64) continue
        blocks.push({
          type: 'image',
          source: {
            type: 'base64',
            media_type: img.mediaType,
            data: img.base64,
          },
        })
      }
      if (m.content.trim()) blocks.push({ type: 'text', text: m.content })
      return { role: m.role, content: blocks }
    }
    return { role: m.role, content: m.content }
  })

  const budgetByEffort: Record<AppSettings['effort'], number> = {
    low: 1024,
    medium: 4096,
    high: 10240,
  }

  return {
    url,
    headers: {
      'content-type': 'application/json',
      'x-api-key': settings.apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: settings.model,
      system: systemPrompt,
      max_tokens: Math.max(settings.maxTokens, budgetByEffort[settings.effort] + 1024),
      messages: anthropicMessages,
      stream: true,
      ...(settings.showReasoning
        ? { thinking: { type: 'enabled', budget_tokens: budgetByEffort[settings.effort] } }
        : {}),
    }),
  }
}

export interface StreamCallbacks {
  onText: (delta: string) => void
  onReasoning: (delta: string) => void
  signal?: AbortSignal
}

function parseSseLines(
  rawBuffer: string,
  apiFormat: AppSettings['apiFormat'],
  callbacks: StreamCallbacks,
): string {
  const lines = rawBuffer.split('\n')
  const remainder = lines.pop() ?? ''

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line.startsWith('data:')) continue
    const data = line.slice(5).trim()
    if (!data || data === '[DONE]') continue
    try {
      const json = JSON.parse(data)
      if (apiFormat === 'openai') {
        const delta = json.choices?.[0]?.delta
        if (typeof delta?.reasoning_content === 'string') callbacks.onReasoning(delta.reasoning_content)
        if (typeof delta?.content === 'string') callbacks.onText(delta.content)
      } else {
        if (json.type === 'content_block_delta') {
          if (json.delta?.type === 'thinking_delta' && typeof json.delta.thinking === 'string') {
            callbacks.onReasoning(json.delta.thinking)
          } else if (json.delta?.type === 'text_delta' && typeof json.delta.text === 'string') {
            callbacks.onText(json.delta.text)
          }
        } else if (json.type === 'error' && json.error?.message) {
          throw new Error(json.error.message)
        }
      }
    } catch (err) {
      if (err instanceof Error && err.message && !err.message.includes('JSON')) {
        throw err
      }
    }
  }
  return remainder
}

export async function streamChatCompletion(
  messages: ChatMessage[],
  settings: AppSettings,
  activeProject: ProjectItem | null,
  callbacks: StreamCallbacks,
): Promise<string> {
  if (!settings.baseUrl.trim()) throw new Error('Chưa cấu hình API Base URL trong Cài đặt.')
  if (!settings.apiKey.trim()) throw new Error('Chưa cấu hình API Key trong Cài đặt.')

  const req = formatMessagesPayload(messages, settings, activeProject)
  let collectedText = ''
  const wrappedCallbacks: StreamCallbacks = {
    signal: callbacks.signal,
    onReasoning: callbacks.onReasoning,
    onText: (d) => {
      collectedText += d
      callbacks.onText(d)
    },
  }

  if (hasNativeFetch()) {
    const id = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    let sseRemainder = ''
    let statusCode = 200
    let errorBody = ''

    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        pendingNative.delete(id)
        try {
          window.webkit?.messageHandlers?.nativeFetch?.postMessage({ id, action: 'abort' })
        } catch {
          // ignore
        }
        reject(new DOMException('Đã dừng phản hồi', 'AbortError'))
      }

      if (callbacks.signal?.aborted) {
        onAbort()
        return
      }
      callbacks.signal?.addEventListener('abort', onAbort, { once: true })

      pendingNative.set(id, {
        buffer: '',
        status: 200,
        onStatus: (code) => {
          statusCode = code
        },
        onChunk: (chunk) => {
          if (statusCode >= 400) {
            errorBody += chunk
            return
          }
          try {
            sseRemainder = parseSseLines(sseRemainder + chunk, settings.apiFormat, wrappedCallbacks)
          } catch (err) {
            pendingNative.delete(id)
            callbacks.signal?.removeEventListener('abort', onAbort)
            reject(err instanceof Error ? err : new Error(String(err)))
          }
        },
        resolve: (full) => {
          callbacks.signal?.removeEventListener('abort', onAbort)
          if (statusCode >= 400) {
            let msg = `HTTP ${statusCode}`
            try {
              const parsed = JSON.parse(errorBody || full)
              msg = parsed?.error?.message || parsed?.message || msg
            } catch {
              if ((errorBody || full).trim()) msg = (errorBody || full).slice(0, 220)
            }
            reject(new Error(msg))
            return
          }
          if (full.trim().startsWith('{')) {
            try {
              const parsed = JSON.parse(full)
              if (parsed.error?.message) {
                reject(new Error(parsed.error.message))
                return
              }
              const text =
                parsed.content?.find((b: { type: string }) => b.type === 'text')?.text ??
                parsed.choices?.[0]?.message?.content ??
                ''
              if (text) wrappedCallbacks.onText(text)
            } catch {
              // already streamed
            }
          }
          resolve()
        },
        reject: (err) => {
          callbacks.signal?.removeEventListener('abort', onAbort)
          reject(err)
        },
      })

      window.webkit!.messageHandlers!.nativeFetch!.postMessage({
        id,
        action: 'fetch',
        url: req.url,
        method: 'POST',
        headers: req.headers,
        body: req.body,
      })
    })
    return collectedText
  }

  const response = await fetch(req.url, {
    method: 'POST',
    headers: req.headers,
    body: req.body,
    signal: callbacks.signal,
  })

  if (!response.ok) {
    const errText = await response.text().catch(() => '')
    let msg = `HTTP ${response.status}`
    try {
      const parsed = JSON.parse(errText)
      msg = parsed?.error?.message || parsed?.message || msg
    } catch {
      if (errText.trim()) msg = errText.slice(0, 220)
    }
    throw new Error(msg)
  }

  if (!response.body) {
    const text = await response.text()
    parseSseLines(text + '\n', settings.apiFormat, wrappedCallbacks)
    return collectedText
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let remainder = ''

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    const chunk = decoder.decode(value, { stream: true })
    remainder = parseSseLines(remainder + chunk, settings.apiFormat, wrappedCallbacks)
  }
  return collectedText
}

export async function testApiConnection(settings: AppSettings): Promise<string> {
  const res = await streamChatCompletion(
    [
      {
        id: 'ping',
        role: 'user',
        content: 'Trả lời đúng 1 chữ: OK',
        createdAt: Date.now(),
      },
    ],
    { ...settings, maxTokens: 32, showReasoning: false },
    null,
    {
      onText: () => {},
      onReasoning: () => {},
    },
  )
  return res.trim() || 'OK'
}
