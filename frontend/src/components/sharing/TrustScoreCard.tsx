import { AlertTriangle, CheckCircle2, ShieldAlert } from 'lucide-react'
import { StatusBadge } from '@/components/common/StatusBadge'
import { Progress } from '@/components/ui/progress'
import type { TrustScoreResult } from '@/utils/security'

export function TrustScoreCard({ result }: { result: TrustScoreResult }) {
  const tone =
    result.level === 'low' ? 'success' : result.level === 'medium' ? 'warning' : 'danger'
  const barColor =
    result.level === 'low'
      ? 'bg-[#16A36A]'
      : result.level === 'medium'
        ? 'bg-[#F2A93B]'
        : 'bg-[#DC4555]'
  const Icon =
    result.level === 'low'
      ? CheckCircle2
      : result.level === 'medium'
        ? AlertTriangle
        : ShieldAlert

  return (
    <div className="rounded-2xl border border-[#DCE3F0] bg-[#F5F7FB] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Icon
            className={`size-4 ${
              result.level === 'low'
                ? 'text-[#16A36A]'
                : result.level === 'medium'
                  ? 'text-[#D9820B]'
                  : 'text-[#DC4555]'
            }`}
          />
          <span className="text-sm font-semibold text-[#18243A]">
            Share Trust Score: {result.score}/100
          </span>
        </div>
        <StatusBadge tone={tone}>{result.label}</StatusBadge>
      </div>

      <Progress
        value={result.score}
        barClassName={barColor}
        aria-label="Sharing trust score"
        className="mt-3"
      />

      <ul className="mt-3 space-y-1 text-xs text-[#69758A]">
        {result.reasons.map((reason) => (
          <li key={reason}>• {reason}</li>
        ))}
      </ul>

      <p className="mt-3 border-t border-[#DCE3F0] pt-2 text-[11px] text-[#69758A]">
        Advisory risk indicator based on configured sharing factors—not a guarantee against recipient capture.
      </p>
    </div>
  )
}
