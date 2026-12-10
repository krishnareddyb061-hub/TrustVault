import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useQueries, useQuery } from '@tanstack/react-query'
import {
  Activity,
  Ban,
  Clock,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react'
import { SecurityMonitorIllustration } from '@/assets/SecurityIllustrations'
import { AppLayout } from '@/components/AppLayout'
import { StatusBadge } from '@/components/common/StatusBadge'
import { ErrorState } from '@/components/ErrorState'
import { TableSkeleton } from '@/components/TableSkeleton'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useAuth } from '@/context/AuthContext'
import { auditApi, documentsApi, sharesApi } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import { formatCountdown, isExpiringSoon } from '@/utils/security'

export function SecurityCenterPage() {
  const { user, session } = useAuth()

  const feedQuery = useQuery({
    queryKey: ['security', 'feed', user?.role],
    queryFn: () =>
      user?.role === 'admin'
        ? auditApi.getRecentGlobal(100, 0)
        : auditApi.getMyFeed(100, 0),
  })

  const ownedQuery = useQuery({
    queryKey: ['documents', 'owned'],
    queryFn: documentsApi.listOwned,
  })

  const verifyQuery = useQuery({
    queryKey: ['audit', 'verify'],
    queryFn: auditApi.verifyChain,
    enabled: user?.role === 'admin',
    retry: false,
  })

  const sharedDocs = useMemo(
    () => (ownedQuery.data?.items ?? []).filter((d) => d.active_share_count > 0),
    [ownedQuery.data?.items],
  )

  const shareDetailQueries = useQueries({
    queries: sharedDocs.map((doc) => ({
      queryKey: ['documents', 'shares', doc.id],
      queryFn: () => sharesApi.listForDocument(doc.id),
    })),
  })

  const entries = useMemo(() => feedQuery.data?.items ?? [], [feedQuery.data?.items])

  const failedAndDenied = useMemo(
    () => entries.filter((e) => e.outcome === 'DENIED' || e.outcome === 'FAILURE'),
    [entries],
  )

  const loginFailures = useMemo(
    () => entries.filter((e) => e.action === 'LOGIN_FAILURE'),
    [entries],
  )

  const recentRevocations = useMemo(
    () => entries.filter((e) => e.action === 'ACCESS_REVOKED'),
    [entries],
  )

  const downloadSpikes = useMemo(() => {
    const counts = new Map<string, { name: string; count: number; docId: string }>()
    for (const e of entries) {
      if (e.action === 'DOCUMENT_DOWNLOADED' && e.outcome === 'SUCCESS' && e.document_id) {
        const cur = counts.get(e.document_id) ?? {
          name: e.document_filename ?? e.document_id,
          count: 0,
          docId: e.document_id,
        }
        cur.count += 1
        counts.set(e.document_id, cur)
      }
    }
    return Array.from(counts.values())
      .filter((d) => d.count >= 3)
      .sort((a, b) => b.count - a.count)
  }, [entries])

  const expiringShares = useMemo(() => {
    const rows: { filename: string; recipient: string; expiresAt: string; docId: string }[] = []
    sharedDocs.forEach((doc, idx) => {
      const shares = shareDetailQueries[idx]?.data?.items ?? []
      for (const s of shares) {
        if (s.expires_at && isExpiringSoon(s.expires_at)) {
          rows.push({
            filename: doc.original_filename,
            recipient: s.recipient.email,
            expiresAt: s.expires_at,
            docId: doc.id,
          })
        }
      }
    })
    return rows
  }, [sharedDocs, shareDetailQueries])

  return (
    <AppLayout
      title="Security Center"
      subtitle="Live threat signals derived strictly from backend audit events—never fabricated alerts."
      actions={
        <Link to="/audit">
          <Button variant="outline" className="rounded-xl">
            Full Audit Explorer
          </Button>
        </Link>
      }
    >
      {feedQuery.error ? (
        <ErrorState error={feedQuery.error} onRetry={() => void feedQuery.refetch()} />
      ) : feedQuery.isLoading ? (
        <TableSkeleton rows={6} columns={4} />
      ) : (
        <div className="space-y-6">
          {/* Posture Hero Card */}
          <Card className="rounded-2xl border-[#DCE3F0] bg-[#101B35] text-white shadow-sm">
            <CardContent className="grid items-center gap-6 py-6 md:grid-cols-12">
              <div className="space-y-2 md:col-span-8">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge tone={failedAndDenied.length > 0 ? 'warning' : 'success'}>
                    {failedAndDenied.length > 0
                      ? `${failedAndDenied.length} Denied / Failed Event(s)`
                      : 'Nominal Security Posture'}
                  </StatusBadge>
                  {user?.role === 'admin' && verifyQuery.data ? (
                    <StatusBadge tone={verifyQuery.data.valid ? 'cyan' : 'danger'}>
                      {verifyQuery.data.valid ? 'HMAC Chain Valid' : 'HMAC Chain Broken'}
                    </StatusBadge>
                  ) : null}
                </div>
                <h2 className="text-xl font-bold tracking-tight">
                  Active Session & Anomaly Monitoring
                </h2>
                <p className="text-xs leading-relaxed text-slate-300">
                  Signed in as <strong>{user?.email}</strong> ({user?.role}). Current session expires at{' '}
                  <strong>{formatDateTime(session?.expires_at)}</strong>. Telemetry reflects real events logged in `audit_logs`.
                </p>
              </div>
              <div className="flex justify-end md:col-span-4">
                <SecurityMonitorIllustration className="w-40" />
              </div>
            </CardContent>
          </Card>

          {/* Telemetry Counters */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardDescription className="text-xs font-semibold uppercase tracking-wider text-[#69758A]">
                  Denied Access Attempts
                </CardDescription>
                <ShieldAlert className="size-4 text-[#DC4555]" />
              </CardHeader>
              <CardContent>
                <p className="text-3xl font-bold text-[#18243A]">{failedAndDenied.length}</p>
                <p className="mt-1 text-xs text-[#69758A]">Last 100 audit records</p>
              </CardContent>
            </Card>

            <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardDescription className="text-xs font-semibold uppercase tracking-wider text-[#69758A]">
                  Failed Logins
                </CardDescription>
                <Activity className="size-4 text-[#F2A93B]" />
              </CardHeader>
              <CardContent>
                <p className="text-3xl font-bold text-[#18243A]">{loginFailures.length}</p>
                <p className="mt-1 text-xs text-[#69758A]">Rate-limit & lockout protected</p>
              </CardContent>
            </Card>

            <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardDescription className="text-xs font-semibold uppercase tracking-wider text-[#69758A]">
                  Recent Revocations
                </CardDescription>
                <Ban className="size-4 text-[#3157D5]" />
              </CardHeader>
              <CardContent>
                <p className="text-3xl font-bold text-[#18243A]">{recentRevocations.length}</p>
                <p className="mt-1 text-xs text-[#69758A]">ACCESS_REVOKED records</p>
              </CardContent>
            </Card>

            <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardDescription className="text-xs font-semibold uppercase tracking-wider text-[#69758A]">
                  Expiring Shares (&lt;72h)
                </CardDescription>
                <Clock className="size-4 text-[#36C5F0]" />
              </CardHeader>
              <CardContent>
                <p className="text-3xl font-bold text-[#18243A]">{expiringShares.length}</p>
                <p className="mt-1 text-xs text-[#69758A]">Active outbound grants</p>
              </CardContent>
            </Card>
          </div>

          {/* Detail Cards */}
          <div className="grid gap-6 lg:grid-cols-2">
            <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base font-semibold">
                  <ShieldAlert className="size-4 text-[#DC4555]" />
                  Suspicious / Denied Access Feed
                </CardTitle>
                <CardDescription>
                  Server-recorded `DENIED` and `FAILURE` events (e.g. post-revocation retries, 403 downloads)
                </CardDescription>
              </CardHeader>
              <CardContent>
                {failedAndDenied.length === 0 ? (
                  <div className="flex items-center gap-2 rounded-xl border border-[#16A36A]/30 bg-[#ECFDF3] p-4 text-xs text-[#117A4F]">
                    <ShieldCheck className="size-4 shrink-0" />
                    <span>Zero denied or failed security events detected in the latest 100 audit records.</span>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {failedAndDenied.slice(0, 8).map((ev) => (
                      <div key={ev.id} className="rounded-xl border border-[#DC4555]/25 bg-[#FEEBEE]/40 p-3 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-[#18243A]">{ev.action}</span>
                          <StatusBadge tone="danger">{ev.outcome}</StatusBadge>
                        </div>
                        <p className="mt-1 text-[#69758A]">
                          Actor: {ev.actor_email ?? 'anonymous'} • {ev.document_filename ?? ev.resource_type} •{' '}
                          {formatDateTime(ev.timestamp)}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base font-semibold">
                  <TrendingUp className="size-4 text-[#3157D5]" />
                  Download Frequency & Expiring Shares
                </CardTitle>
                <CardDescription>
                  Documents with 3+ recent downloads and upcoming share expirations
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-[#69758A]">
                    High-Frequency Downloads
                  </p>
                  {downloadSpikes.length === 0 ? (
                    <p className="text-xs text-[#69758A]">No unusual download clusters detected.</p>
                  ) : (
                    <ul className="space-y-2 text-xs">
                      {downloadSpikes.map((item) => (
                        <li
                          key={item.docId}
                          className="flex items-center justify-between rounded-xl border border-[#DCE3F0] p-2.5"
                        >
                          <Link to={`/documents/${item.docId}`} className="font-medium text-[#18243A] hover:underline">
                            {item.name}
                          </Link>
                          <StatusBadge tone="warning">{item.count} downloads</StatusBadge>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="border-t border-[#EDF1F8] pt-3">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-[#69758A]">
                    Expiring Document Shares
                  </p>
                  {expiringShares.length === 0 ? (
                    <p className="text-xs text-[#69758A]">No outbound shares expiring within 72 hours.</p>
                  ) : (
                    <ul className="space-y-2 text-xs">
                      {expiringShares.map((s) => (
                        <li
                          key={`${s.docId}-${s.recipient}`}
                          className="flex items-center justify-between rounded-xl border border-[#F2A93B]/40 bg-[#FEF6E7]/60 p-2.5"
                        >
                          <span className="truncate font-medium text-[#18243A]">
                            {s.filename} → {s.recipient}
                          </span>
                          <span className="shrink-0 font-semibold text-[#9A5F0A]">
                            {formatCountdown(s.expiresAt)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </AppLayout>
  )
}
