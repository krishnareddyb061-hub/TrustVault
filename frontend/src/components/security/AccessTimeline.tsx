import {
  Ban,
  Download,
  Eye,
  FileUp,
  Settings2,
  Share2,
  ShieldAlert,
  UserCheck,
} from 'lucide-react'
import { StatusBadge } from '@/components/common/StatusBadge'
import { formatDateTime } from '@/lib/format'
import type { AuditLogEntry } from '@/types/api'

function getTimelineIcon(action: string, outcome: AuditLogEntry['outcome']) {
  if (outcome !== 'SUCCESS') return ShieldAlert
  switch (action) {
    case 'DOCUMENT_UPLOADED':
      return FileUp
    case 'DOCUMENT_SHARED':
      return Share2
    case 'PERMISSION_CHANGED':
      return Settings2
    case 'ACCESS_REVOKED':
      return Ban
    case 'DOCUMENT_VIEWED':
      return Eye
    case 'DOCUMENT_DOWNLOADED':
      return Download
    default:
      return UserCheck
  }
}

export function AccessTimeline({
  entries,
  emptyMessage = 'No lifecycle events recorded for this document yet.',
}: {
  entries: AuditLogEntry[]
  emptyMessage?: string
}) {
  if (entries.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-[#DCE3F0] bg-[#F5F7FB] p-6 text-center text-xs text-[#69758A]">
        {emptyMessage}
      </div>
    )
  }

  return (
    <ol className="relative ml-3 space-y-5 border-l border-[#DCE3F0] pl-6">
      {entries.map((entry) => {
        const Icon = getTimelineIcon(entry.action, entry.outcome)
        const tone =
          entry.outcome === 'SUCCESS'
            ? entry.action === 'ACCESS_REVOKED'
              ? 'warning'
              : 'success'
            : 'danger'

        return (
          <li key={entry.id} className="relative">
            <span
              className={`absolute -left-[35px] flex size-6 items-center justify-center rounded-full border bg-white ${
                entry.outcome === 'SUCCESS'
                  ? 'border-[#3157D5]/30 text-[#3157D5]'
                  : 'border-[#DC4555]/40 text-[#DC4555]'
              }`}
            >
              <Icon className="size-3.5" />
            </span>

            <div className="rounded-xl border border-[#DCE3F0] bg-white p-3 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-[#18243A]">
                    #{entry.sequence_number} {entry.action}
                  </span>
                  <StatusBadge tone={tone}>{entry.outcome}</StatusBadge>
                </div>
                <time className="text-[11px] text-[#69758A]">
                  {formatDateTime(entry.timestamp)}
                </time>
              </div>
              <p className="mt-1 text-xs text-[#69758A]">
                Actor:{' '}
                <span className="font-medium text-[#18243A]">
                  {entry.actor_email ?? entry.actor_id ?? 'system'}
                </span>
                {entry.ip_address ? ` • IP ${entry.ip_address}` : ''}
              </p>
            </div>
          </li>
        )
      })}
    </ol>
  )
}
