import { GlassActionButton, GlassBadge, GlassSlideToConfirm } from '@/components/liquid-glass'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { GlassSelect } from '@/components/liquid-glass/glass-select'
import { RangeSlider } from '@/components/liquid-glass/controls/RangeSlider'
import { Switch } from '@/components/liquid-glass/controls/Switch'
import { Checkbox } from '@/components/liquid-glass/controls/Checkbox'
import { toast } from '@/components/liquid-glass/glass-toast'
import { testApiConnection, triggerHaptic } from '@/lib/bridge'
import type { ApiFormat, AppSettings, GlassSurfaceChoice, ReasoningEffort } from '@/lib/store'

interface SettingsViewProps {
  settings: AppSettings
  sessionCount: number
  onUpdateSettings: (patch: Partial<AppSettings>) => void
  onClearAllSessions: () => Promise<void>
}

export function SettingsView({
  settings,
  sessionCount,
  onUpdateSettings,
  onClearAllSessions,
}: SettingsViewProps) {
  return (
    <div className="no-scrollbar h-full overflow-y-auto px-4 pt-2 pb-10">
      <div className="mx-auto flex w-full max-w-xl flex-col gap-5">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-[22px] font-semibold tracking-tight text-white">Cài đặt & Brain AI</h2>
            <p className="text-[13px] text-slate-400">Khoa Aris · Huấn luyện bởi AKhoaDev</p>
          </div>
          <GlassBadge>Liquid</GlassBadge>
        </div>

        {/* Profile & Model Connection Panel */}
        <section className="flex flex-col gap-3.5 rounded-3xl border border-white/10 bg-white/[0.04] p-4">
          <h3 className="text-[13px] font-semibold uppercase tracking-wider text-slate-400">
            Kết nối AI & Hồ sơ
          </h3>

          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-slate-300">Tên hiển thị</label>
            <GlassInput
              size="md"
              value={settings.userName}
              onValueChange={(v) => onUpdateSettings({ userName: v })}
              placeholder="Khoa"
              clearLabel="Xóa tên"
              className="w-full"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-slate-300">API Base URL</label>
            <GlassInput
              size="md"
              value={settings.baseUrl}
              onValueChange={(v) => onUpdateSettings({ baseUrl: v })}
              placeholder="https://ai.srimpz.com/v1"
              clearLabel="Xóa URL"
              className="w-full"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-slate-300">API Key</label>
            <GlassInput
              size="md"
              type="password"
              value={settings.apiKey}
              onValueChange={(v) => onUpdateSettings({ apiKey: v })}
              placeholder="sk-..."
              clearLabel="Xóa API Key"
              className="w-full"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-slate-300">Model ID</label>
            <GlassInput
              size="md"
              value={settings.model}
              onValueChange={(v) => onUpdateSettings({ model: v })}
              placeholder="deepseek-v4.1-flash-1214"
              clearLabel="Xóa model"
              className="w-full"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 pt-1">
            <GlassSelect
              label="Chuẩn giao thức API"
              value={settings.apiFormat}
              onValueChange={(v) => {
                if (v) onUpdateSettings({ apiFormat: v as ApiFormat })
              }}
              className="w-full"
              options={[
                { value: 'anthropic', label: 'Messages API (DeepSeek / Anthropic)' },
                { value: 'openai', label: 'OpenAI Chat Completions (/chat/completions)' },
              ]}
            />

            <GlassSelect
              label="Mức suy luận mặc định"
              value={settings.effort}
              onValueChange={(v) => {
                if (v) onUpdateSettings({ effort: v as ReasoningEffort })
              }}
              className="w-full"
              options={[
                { value: 'low', label: 'Low — Phản hồi siêu nhanh' },
                { value: 'medium', label: 'Medium — Cân bằng tốc độ & độ sâu' },
                { value: 'high', label: 'High — Suy luận chuyên sâu' },
              ]}
            />

            <GlassSelect
              label="Chất liệu Liquid Glass"
              value={settings.glassSurface}
              onValueChange={(v) => {
                if (v) onUpdateSettings({ glassSurface: v as GlassSurfaceChoice })
              }}
              className="w-full"
              options={[
                { value: 'hybrid', label: 'Hybrid — Viền sáng + mờ cân đối' },
                { value: 'liquid', label: 'Liquid — Kính trong suốt khúc xạ mạnh' },
                { value: 'frosted', label: 'Frosted — Kính mờ êm mắt' },
              ]}
            />
          </div>

          <div className="pt-1">
            <GlassActionButton
              size="md"
              material="tinted"
              className="w-full bg-sky-500 text-white"
              pendingLabel="Đang kiểm tra…"
              successLabel="Kết nối OK"
              resetAfter={2600}
              onAction={async () => {
                triggerHaptic('medium', settings.hapticsEnabled)
                try {
                  await testApiConnection(settings)
                  triggerHaptic('success', settings.hapticsEnabled)
                  toast.success('API hoạt động bình thường!')
                } catch (err) {
                  triggerHaptic('error', settings.hapticsEnabled)
                  toast.error(err instanceof Error ? err.message : 'Không kết nối được API')
                  throw err
                }
              }}
            >
              Kiểm tra kết nối API
            </GlassActionButton>
          </div>
        </section>

        {/* Liquid Glass Sliders Section */}
        <section className="flex flex-col gap-4 rounded-3xl border border-white/10 bg-white/[0.04] p-4">
          <h3 className="text-[13px] font-semibold uppercase tracking-wider text-slate-400">
            Tinh chỉnh mô hình & Giao diện
          </h3>

          <RangeSlider
            label="Độ sáng tạo (Temperature ×10)"
            min={0}
            max={10}
            step={1}
            value={Math.round(settings.temperature * 10)}
            onChange={(v) => onUpdateSettings({ temperature: Number((v / 10).toFixed(1)) })}
            size="md"
            theme="dark"
            color="#38bdf8"
          />

          <RangeSlider
            label="Độ dài phản hồi (Max Tokens)"
            min={1024}
            max={16384}
            step={1024}
            value={settings.maxTokens}
            onChange={(v) => onUpdateSettings({ maxTokens: v })}
            size="md"
            theme="dark"
            color="#818cf8"
          />

          <RangeSlider
            label="Cỡ chữ hội thoại (px)"
            min={13}
            max={19}
            step={1}
            value={settings.fontSize}
            onChange={(v) => onUpdateSettings({ fontSize: v })}
            size="md"
            theme="dark"
            color="#34d399"
          />
        </section>

        {/* Brain AI Section */}
        <section className="flex flex-col gap-3.5 rounded-3xl border border-white/10 bg-white/[0.04] p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-[13px] font-semibold uppercase tracking-wider text-slate-400">
              Brain AI (Não tuỳ chỉnh)
            </h3>
            <span className="text-[11px] font-medium text-sky-400">Tuân thủ tuyệt đối</span>
          </div>
          <textarea
            rows={4}
            value={settings.brainPrompt}
            onChange={(e) => onUpdateSettings({ brainPrompt: e.target.value })}
            placeholder="Nhập chỉ dẫn bắt buộc cho KhoaAris (ví dụ: luôn trả lời ngắn gọn, xưng hô thân thiện, ưu tiên code Swift/TypeScript)..."
            className="w-full resize-none rounded-2xl border border-white/12 bg-black/30 px-3.5 py-2.5 text-[14px] leading-relaxed text-white placeholder:text-slate-500 focus:border-sky-400/50 focus:outline-none"
          />

          <div className="flex flex-col gap-3 pt-1">
            <Switch
              label="Ép tuân thủ Brain AI tuyệt đối"
              description="Đưa chỉ dẫn Brain AI lên mức ưu tiên cao nhất"
              checked={settings.brainEnforced}
              onChange={(checked) => {
                onUpdateSettings({ brainEnforced: checked })
                triggerHaptic('light', settings.hapticsEnabled)
              }}
              size="md"
              theme="dark"
              color="#38bdf8"
            />
            <Switch
              label="Hiển thị trạng thái suy luận"
              description="Hiện vòng xoay xám nhẹ KhoaAris suy luận…"
              checked={settings.showReasoning}
              onChange={(checked) => {
                onUpdateSettings({ showReasoning: checked })
                triggerHaptic('light', settings.hapticsEnabled)
              }}
              size="md"
              theme="dark"
              color="#38bdf8"
            />
            <Switch
              label="Rung phản hồi iPhone (Haptics)"
              description="Taptic Engine khi bấm nút Liquid Glass"
              checked={settings.hapticsEnabled}
              onChange={(checked) => onUpdateSettings({ hapticsEnabled: checked })}
              size="md"
              theme="dark"
              color="#34d399"
            />
          </div>

          <div className="flex flex-col gap-2.5 border-t border-white/8 pt-3">
            <Checkbox
              label="Hỗ trợ gửi ảnh Vision"
              description="Đính kèm ảnh trực tiếp vào yêu cầu mô hình"
              checked={settings.visionEnabled}
              onChange={(checked) => onUpdateSettings({ visionEnabled: checked })}
              size="md"
              theme="dark"
              color="#38bdf8"
            />
            <Checkbox
              label="Tự động lưu lịch sử trên máy"
              description="Lưu toàn bộ phiên chat cục bộ trên iPhone"
              checked={settings.autoSave}
              onChange={(checked) => onUpdateSettings({ autoSave: checked })}
              size="md"
              theme="dark"
              color="#38bdf8"
            />
          </div>
        </section>

        {/* Deliberate Destructive Action: Liquid Glass Slide-to-Confirm */}
        <section className="flex flex-col gap-3 rounded-3xl border border-white/10 bg-white/[0.04] p-4">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-semibold text-slate-300">Quản lý dữ liệu</span>
            <span className="text-xs text-slate-400">{sessionCount} phiên đã lưu</span>
          </div>
          <GlassSlideToConfirm
            size="sm"
            pendingLabel="Đang xóa…"
            successLabel="Đã xóa sạch"
            errorLabel="Thất bại"
            fillClassName="bg-rose-500/80"
            onConfirm={async () => {
              triggerHaptic('heavy', settings.hapticsEnabled)
              await onClearAllSessions()
              toast.success('Đã xóa toàn bộ lịch sử trò chuyện')
            }}
          >
            Trượt để xóa toàn bộ lịch sử
          </GlassSlideToConfirm>
        </section>
      </div>
    </div>
  )
}
