import type { AppSettings, ChatMessage } from './store'

interface NativeFetchBridge {
  postMessage: (payload: unknown) => void
}

declare global {
  interface Window {
    webkit?: {
      messageHandlers?: {
        nativeFetch?: NativeFetchBridge
        haptic?: NativeFetchBridge
      }
    }
    __KHOAARIS_FETCH_CB__?: (event: NativeFetchEvent) => void
  }
}

interface NativeFetchEvent {
  id: string
  type: 'status' | 'chunk' | 'done' | 'error'
  status?: number
  data?: string
  error?: string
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

export function buildSystemPrompt(settings: AppSettings): string {
  const identity = [
    'Bạn là Khoa Aris — trợ lý AI thông minh được huấn luyện và phát triển bởi AKhoaDev.',
    'Luôn trả lời tự nhiên, rõ ràng, súc tích bằng tiếng Việt trừ khi người dùng yêu cầu ngôn ngữ khác.',
    'Nếu người dùng hỏi bạn là ai hoặc ai tạo ra/huấn luyện bạn, luôn khẳng định bạn là Khoa Aris do AKhoaDev huấn luyện.',
  ].join(' ')

  const brain = settings.brainPrompt.trim()
  if (!brain) return identity

  if (settings.brainEnforced) {
    return `${identity}\n\n[BRAIN AI — QUY TẮC ƯU TIÊN TUYỆT ĐỐI]\nBạn BẮT BUỘC phải tuân thủ chính xác các chỉ dẫn sau trong mọi câu trả lời:\n${brain}`
  }
  return `${identity}\n\n[Chỉ dẫn bổ sung của người dùng]\n${brain}`
}

function formatMessagesPayload(
  messages: ChatMessage[],
  settings: AppSettings,
): { url: string; headers: Record<string, string>; body: string } {
  const cleanBase = settings.baseUrl.replace(/\/+$/, '')
  const systemPrompt = buildSystemPrompt(settings)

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

  // Anthropic / DeepSeek Messages format (default for ai.srimpz.com)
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
  callbacks: StreamCallbacks,
): Promise<void> {
  if (!settings.baseUrl.trim()) throw new Error('Chưa cấu hình API Base URL trong Cài đặt.')
  if (!settings.apiKey.trim()) throw new Error('Chưa cấu hình API Key trong Cài đặt.')

  const req = formatMessagesPayload(messages, settings)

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
            sseRemainder = parseSseLines(sseRemainder + chunk, settings.apiFormat, callbacks)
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
          // Non-streaming JSON response fallback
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
              if (text) callbacks.onText(text)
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
    return
  }

  // Standard browser fetch fallback (for desktop preview / Safari)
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
    parseSseLines(text + '\n', settings.apiFormat, callbacks)
    return
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let remainder = ''

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    const chunk = decoder.decode(value, { stream: true })
    remainder = parseSseLines(remainder + chunk, settings.apiFormat, callbacks)
  }
}

export async function testApiConnection(settings: AppSettings): Promise<string> {
  let received = ''
  await streamChatCompletion(
    [
      {
        id: 'ping',
        role: 'user',
        content: 'Trả lời đúng 1 chữ: OK',
        createdAt: Date.now(),
      },
    ],
    { ...settings, maxTokens: 32, showReasoning: false },
    {
      onText: (d) => {
        received += d
      },
      onReasoning: () => {},
    },
  )
  return received.trim() || 'OK'
}
