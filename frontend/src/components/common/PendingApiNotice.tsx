import { Clock3, ServerCrash } from 'lucide-react'
import { Badge } from '@/components/ui/badge'

export function PendingApiNotice({
  title,
  endpoint,
  description,
  compact = false,
}: {
  title: string
  endpoint: string
  description: string
  compact?: boolean
}) {
  if (compact) {
    return (
      <div
        role="note"
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#F2A93B]/40 bg-[#FEF6E7]/70 px-3 py-2 text-xs text-[#7C4A03]"
      >
        <span className="inline-flex items-center gap-1.5 font-medium">
          <Clock3 className="size-3.5 shrink-0 text-[#D9820B]" />
          {title}
        </span>
        <code className="rounded bg-white/80 px-1.5 py-0.5 font-mono text-[11px] text-[#18243A]">
          {endpoint}
        </code>
      </div>
    )
  }

  return (
    <div
      role="note"
      className="rounded-xl border border-[#F2A93B]/45 bg-[#FEF6E7]/65 p-4 text-sm text-[#18243A]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold text-[#7C4A03]">
          <ServerCrash className="size-4 text-[#D9820B]" />
          <span>{title}</span>
        </div>
        <Badge variant="outline" className="border-[#F2A93B]/50 bg-white text-[11px] text-[#9A5F0A]">
          Backend API Integration Pending
        </Badge>
      </div>
      <p className="mt-1.5 text-xs leading-relaxed text-[#69758A]">{description}</p>
      <p className="mt-2 text-xs text-[#18243A]">
        Required endpoint:{' '}
        <code className="rounded bg-white px-2 py-0.5 font-mono text-[11px] text-[#3157D5] ring-1 ring-[#DCE3F0]">
          {endpoint}
        </code>
      </p>
    </div>
  )
}
