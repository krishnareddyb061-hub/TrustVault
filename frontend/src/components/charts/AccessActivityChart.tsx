import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { AuditLogEntry, DocumentItem } from '@/types/api'

interface ActivityBucket {
  day: string
  success: number
  denied: number
}

function buildDailyActivity(entries: AuditLogEntry[]): ActivityBucket[] {
  const buckets = new Map<string, ActivityBucket>()
  for (let offset = 6; offset >= 0; offset -= 1) {
    const dt = new Date(Date.now() - offset * 86_400_000)
    const key = dt.toISOString().slice(0, 10)
    const label = dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
    buckets.set(key, { day: label, success: 0, denied: 0 })
  }

  for (const entry of entries) {
    const key = entry.timestamp.slice(0, 10)
    const existing = buckets.get(key)
    if (!existing) continue
    if (entry.outcome === 'SUCCESS') {
      existing.success += 1
    } else {
      existing.denied += 1
    }
  }

  return Array.from(buckets.values())
}

export function AccessActivityChart({ entries }: { entries: AuditLogEntry[] }) {
  const data = buildDailyActivity(entries)

  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 10, right: 12, left: -18, bottom: 0 }}>
          <defs>
            <linearGradient id="tvActivityBlue" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#3157D5" stopOpacity={0.28} />
              <stop offset="95%" stopColor="#3157D5" stopOpacity={0} />
            </linearGradient>
            <linearGradient id="tvActivityRed" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#DC4555" stopOpacity={0.28} />
              <stop offset="95%" stopColor="#DC4555" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="#EDF1F8" />
          <XAxis dataKey="day" tick={{ fontSize: 11, fill: '#69758A' }} axisLine={false} tickLine={false} />
          <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#69758A' }} axisLine={false} tickLine={false} />
          <Tooltip
            contentStyle={{
              borderRadius: '12px',
              border: '1px solid #DCE3F0',
              fontSize: '12px',
            }}
          />
          <Area
            type="monotone"
            dataKey="success"
            name="Authorized Events"
            stroke="#3157D5"
            strokeWidth={2}
            fill="url(#tvActivityBlue)"
          />
          <Area
            type="monotone"
            dataKey="denied"
            name="Denied / Failed"
            stroke="#DC4555"
            strokeWidth={2}
            fill="url(#tvActivityRed)"
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}

export function StorageBreakdownChart({ documents }: { documents: DocumentItem[] }) {
  const counts = new Map<string, number>()
  for (const doc of documents) {
    const ext = doc.original_filename.split('.').pop()?.toUpperCase() || 'FILE'
    counts.set(ext, (counts.get(ext) ?? 0) + 1)
  }
  const data = Array.from(counts.entries()).map(([type, count]) => ({ type, count }))

  if (data.length === 0) {
    return (
      <div className="flex h-44 items-center justify-center rounded-xl border border-dashed border-[#DCE3F0] bg-[#F5F7FB] text-xs text-[#69758A]">
        Upload documents to view file-type distribution.
      </div>
    )
  }

  return (
    <div className="h-44 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, left: -22, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#EDF1F8" vertical={false} />
          <XAxis dataKey="type" tick={{ fontSize: 11, fill: '#69758A' }} axisLine={false} tickLine={false} />
          <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#69758A' }} axisLine={false} tickLine={false} />
          <Tooltip
            contentStyle={{
              borderRadius: '12px',
              border: '1px solid #DCE3F0',
              fontSize: '12px',
            }}
          />
          <Bar dataKey="count" name="Documents" fill="#36C5F0" radius={[8, 8, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}
