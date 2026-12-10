import type { AuditLogEntry, DocumentShareItem, SharePermission } from '@/types/api'

export interface TrustScoreResult {
  score: number
  level: 'low' | 'medium' | 'high'
  label: 'Low Risk' | 'Medium Risk' | 'High Risk'
  reasons: string[]
}

/**
 * Compute an advisory sharing risk indicator (NOT a guarantee of security).
 */
export function evaluateShareTrustScore(input: {
  recipientEmail: string
  ownerEmail?: string
  permission: SharePermission
  expiresAt: string
  hasDeniedAuditHistory?: boolean
}): TrustScoreResult {
  let riskPoints = 0
  const reasons: string[] = []

  if (input.permission === 'download') {
    riskPoints += 35
    reasons.push('Download permission lets recipients store decrypted local copies.')
  } else {
    reasons.push('View-only mode restricts server download endpoint access.')
  }

  if (!input.expiresAt) {
    riskPoints += 30
    reasons.push('No automatic expiration date configured (remains active until manual revoke).')
  } else {
    const msLeft = new Date(input.expiresAt).getTime() - Date.now()
    const daysLeft = msLeft / (1000 * 60 * 60 * 24)
    if (daysLeft > 30) {
      riskPoints += 15
      reasons.push('Long expiration window (>30 days) increases exposure surface.')
    } else if (daysLeft > 0) {
      reasons.push('Time-bounded access expiration is configured.')
    }
  }

  const emailDomain = input.recipientEmail.split('@')[1]?.toLowerCase()
  const ownerDomain = input.ownerEmail?.split('@')[1]?.toLowerCase()
  if (emailDomain && ownerDomain && emailDomain !== ownerDomain) {
    riskPoints += 20
    reasons.push(`External recipient domain (@${emailDomain}) differs from owner domain.`)
  } else if (emailDomain) {
    reasons.push(`Same-domain recipient (@${emailDomain}).`)
  }

  if (input.hasDeniedAuditHistory) {
    riskPoints += 25
    reasons.push('Recent DENIED or FAILURE audit events detected in account telemetry.')
  }

  const boundedScore = Math.max(5, Math.min(100, 100 - riskPoints))
  if (riskPoints >= 55) {
    return { score: boundedScore, level: 'high', label: 'High Risk', reasons }
  }
  if (riskPoints >= 25) {
    return { score: boundedScore, level: 'medium', label: 'Medium Risk', reasons }
  }
  return { score: boundedScore, level: 'low', label: 'Low Risk', reasons }
}

export function formatCountdown(expiresAt: string | null): string {
  if (!expiresAt) return 'No expiry'
  const diffMs = new Date(expiresAt).getTime() - Date.now()
  if (Number.isNaN(diffMs)) return 'Invalid date'
  if (diffMs <= 0) return 'Expired'
  const minutes = Math.floor(diffMs / 60_000)
  if (minutes < 60) return `${minutes}m left`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours}h left`
  const days = Math.floor(hours / 24)
  return `${days}d left`
}

export function isExpiringSoon(expiresAt: string | null, withinHours = 72): boolean {
  if (!expiresAt) return false
  const diff = new Date(expiresAt).getTime() - Date.now()
  return diff > 0 && diff <= withinHours * 60 * 60 * 1000
}

export function isShareCurrentlyExpired(share: Pick<DocumentShareItem, 'expires_at' | 'is_active'>): boolean {
  if (!share.is_active || !share.expires_at) return false
  return new Date(share.expires_at).getTime() <= Date.now()
}

export function downloadAuditCsv(entries: AuditLogEntry[], filenamePrefix = 'trustvault-audit'): void {
  const headers = [
    'sequence_number',
    'timestamp',
    'action',
    'outcome',
    'actor_email',
    'document_filename',
    'document_id',
    'ip_address',
    'request_id',
    'entry_hash',
  ]
  const escape = (val: unknown) => {
    const str = String(val ?? '')
    return `"${str.replace(/"/g, '""')}"`
  }
  const rows = entries.map((entry) =>
    [
      entry.sequence_number,
      entry.timestamp,
      entry.action,
      entry.outcome,
      entry.actor_email ?? entry.actor_id ?? 'anonymous',
      entry.document_filename ?? '',
      entry.document_id ?? '',
      entry.ip_address ?? '',
      entry.request_id ?? '',
      entry.entry_hash,
    ]
      .map(escape)
      .join(','),
  )
  const csv = [headers.join(','), ...rows].join('\n')
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `${filenamePrefix}-${new Date().toISOString().slice(0, 10)}.csv`
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

export function downloadAuditJson(entries: AuditLogEntry[], filenamePrefix = 'trustvault-audit'): void {
  const blob = new Blob([JSON.stringify(entries, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `${filenamePrefix}-${new Date().toISOString().slice(0, 10)}.json`
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}
