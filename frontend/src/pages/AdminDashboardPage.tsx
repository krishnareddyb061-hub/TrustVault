import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  CheckCircle2,
  FolderLock,
  RefreshCw,
  ScrollText,
  Share2,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Users,
} from 'lucide-react'
import { AppLayout } from '@/components/AppLayout'
import { PendingApiNotice } from '@/components/common/PendingApiNotice'
import { StatusBadge } from '@/components/common/StatusBadge'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { ErrorState } from '@/components/ErrorState'
import { CardGridSkeleton, TableSkeleton } from '@/components/TableSkeleton'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { PillTabs } from '@/components/ui/tabs'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { useToast } from '@/context/ToastContext'
import { auditApi } from '@/lib/api'
import { formatDateTime } from '@/lib/format'

type AdminTab = 'overview' | 'users' | 'documents' | 'lockdown' | 'config'

export function AdminDashboardPage() {
  const { pushToast } = useToast()
  const [tab, setTab] = useState<AdminTab>('overview')
  const [lockdownModalOpen, setLockdownModalOpen] = useState(false)
  const [pauseExternalShares, setPauseExternalShares] = useState(true)
  const [revokeActiveShares, setRevokeActiveShares] = useState(false)

  const summaryQuery = useQuery({
    queryKey: ['admin', 'summary'],
    queryFn: auditApi.getAdminSummary,
    retry: false,
  })

  const recentQuery = useQuery({
    queryKey: ['admin', 'audit', 'recent'],
    queryFn: () => auditApi.getRecentGlobal(50, 0),
    retry: false,
  })

  const incidentsCount = useMemo(
    () => (recentQuery.data?.items ?? []).filter((e) => e.outcome !== 'SUCCESS').length,
    [recentQuery.data?.items],
  )

  const handleReverify = async () => {
    const res = await summaryQuery.refetch()
    await recentQuery.refetch()
    if (res.data?.chain_verification.valid) {
      pushToast({
        title: 'Audit hash chain intact',
        description: `Verified ${res.data.chain_verification.checked_count} entries.`,
        variant: 'success',
      })
    } else if (res.data) {
      pushToast({
        title: 'Audit chain integrity alert',
        description: res.data.chain_verification.reason ?? 'Tampering detected.',
        variant: 'error',
      })
    }
  }

  const anyError = summaryQuery.error || recentQuery.error
  const loading = summaryQuery.isLoading || recentQuery.isLoading
  const summary = summaryQuery.data
  const verification = summary?.chain_verification

  return (
    <AppLayout
      title="Admin Governance & Security Console"
      subtitle="System-wide telemetry, global HMAC chain verification, incident monitoring, and administrative controls."
      actions={
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={() => setTab('lockdown')}
            className="rounded-xl border-[#DC4555]/40 text-[#B42334] hover:bg-[#FEEBEE]"
          >
            <ShieldOff className="mr-2 size-4" />
            Emergency Lockdown
          </Button>
          <Button
            onClick={() => void handleReverify()}
            disabled={summaryQuery.isFetching}
            className="rounded-xl bg-[#3157D5] text-white hover:bg-[#2748B5]"
          >
            <RefreshCw className={`mr-2 size-4 ${summaryQuery.isFetching ? 'animate-spin' : ''}`} />
            Re-Verify Hash Chain
          </Button>
        </div>
      }
    >
      {anyError ? (
        <ErrorState error={anyError} onRetry={() => void handleReverify()} />
      ) : loading || !summary ? (
        <div className="space-y-6">
          <CardGridSkeleton count={5} />
          <TableSkeleton rows={6} columns={5} />
        </div>
      ) : (
        <div className="space-y-6">
          {/* Chain Verification Banner */}
          <Card
            className={`rounded-2xl border shadow-xs ${
              verification?.valid
                ? 'border-[#16A36A]/35 bg-[#ECFDF3]/70'
                : 'border-[#DC4555]/40 bg-[#FEEBEE]/80'
            }`}
          >
            <CardContent className="flex flex-col gap-4 py-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                {verification?.valid ? (
                  <CheckCircle2 className="mt-0.5 size-6 shrink-0 text-[#16A36A]" />
                ) : (
                  <ShieldAlert className="mt-0.5 size-6 shrink-0 text-[#DC4555]" />
                )}
                <div>
                  <p className="text-base font-semibold text-[#18243A]">
                    {verification?.valid
                      ? 'Global Audit Hash Chain Integrity Verified'
                      : `Audit Chain Broken at Sequence #${verification?.first_broken_sequence ?? '?'}`}
                  </p>
                  <p className="text-xs text-[#69758A]">
                    {verification?.valid
                      ? `All ${verification.checked_count} entries passed monotonic sequence, previous_hash linkage, and external HMAC-SHA256 verification.`
                      : verification?.reason}
                  </p>
                </div>
              </div>
              {verification?.latest_anchor ? (
                <div className="rounded-xl border border-[#DCE3F0] bg-white px-3.5 py-2 text-xs">
                  <p className="font-semibold text-[#18243A]">
                    Latest Anchor #{verification.latest_anchor.sequence_number}
                  </p>
                  <p className="font-mono text-[11px] text-[#69758A]">
                    {verification.latest_anchor.entry_hash.slice(0, 20)}…
                  </p>
                </div>
              ) : null}
            </CardContent>
          </Card>

          <PillTabs
            activeId={tab}
            onChange={(id) => setTab(id as AdminTab)}
            tabs={[
              { id: 'overview', label: 'Overview & Global Audit' },
              { id: 'users', label: 'User & Role Management' },
              { id: 'documents', label: 'Document Monitoring' },
              { id: 'lockdown', label: 'Emergency Lockdown' },
              { id: 'config', label: 'System Config' },
            ]}
          />

          {tab === 'overview' ? (
            <div className="space-y-6">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
                <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
                  <CardHeader className="flex flex-row items-center justify-between pb-2">
                    <CardDescription className="text-[11px] font-semibold uppercase tracking-wider text-[#69758A]">
                      Total Users
                    </CardDescription>
                    <Users className="size-4 text-[#101B35]" />
                  </CardHeader>
                  <CardContent>
                    <p className="text-3xl font-bold text-[#18243A]">{summary.total_users}</p>
                    <p className="mt-1 text-xs text-[#69758A]">{summary.active_users} active</p>
                  </CardContent>
                </Card>

                <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
                  <CardHeader className="flex flex-row items-center justify-between pb-2">
                    <CardDescription className="text-[11px] font-semibold uppercase tracking-wider text-[#69758A]">
                      Active Documents
                    </CardDescription>
                    <FolderLock className="size-4 text-[#3157D5]" />
                  </CardHeader>
                  <CardContent>
                    <p className="text-3xl font-bold text-[#18243A]">{summary.total_documents}</p>
                    <p className="mt-1 text-xs text-[#69758A]">Private R2 objects</p>
                  </CardContent>
                </Card>

                <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
                  <CardHeader className="flex flex-row items-center justify-between pb-2">
                    <CardDescription className="text-[11px] font-semibold uppercase tracking-wider text-[#69758A]">
                      Active Shares
                    </CardDescription>
                    <Share2 className="size-4 text-[#16A36A]" />
                  </CardHeader>
                  <CardContent>
                    <p className="text-3xl font-bold text-[#18243A]">{summary.active_shares}</p>
                    <p className="mt-1 text-xs text-[#69758A]">Non-revoked grants</p>
                  </CardContent>
                </Card>

                <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
                  <CardHeader className="flex flex-row items-center justify-between pb-2">
                    <CardDescription className="text-[11px] font-semibold uppercase tracking-wider text-[#69758A]">
                      Audit Events
                    </CardDescription>
                    <ShieldCheck className="size-4 text-[#36C5F0]" />
                  </CardHeader>
                  <CardContent>
                    <p className="text-3xl font-bold text-[#18243A]">{summary.total_audit_events}</p>
                    <p className="mt-1 text-xs text-[#69758A]">Hash-chained entries</p>
                  </CardContent>
                </Card>

                <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
                  <CardHeader className="flex flex-row items-center justify-between pb-2">
                    <CardDescription className="text-[11px] font-semibold uppercase tracking-wider text-[#69758A]">
                      Incidents (Last 50)
                    </CardDescription>
                    <ShieldAlert className="size-4 text-[#DC4555]" />
                  </CardHeader>
                  <CardContent>
                    <p className="text-3xl font-bold text-[#18243A]">{incidentsCount}</p>
                    <p className="mt-1 text-xs text-[#69758A]">Denied / failed outcomes</p>
                  </CardContent>
                </Card>
              </div>

              <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base font-semibold text-[#18243A]">
                    <ScrollText className="size-4 text-[#3157D5]" />
                    Global Audit Stream
                  </CardTitle>
                  <CardDescription>Most recent 50 events across all platform identities</CardDescription>
                </CardHeader>
                <CardContent className="p-0">
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader className="bg-[#F5F7FB]">
                        <TableRow>
                          <TableHead>Actor</TableHead>
                          <TableHead>Action</TableHead>
                          <TableHead>Document</TableHead>
                          <TableHead>Timestamp</TableHead>
                          <TableHead>Verification</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {(recentQuery.data?.items ?? []).map((entry) => (
                          <TableRow key={entry.id}>
                            <TableCell>
                              <p className="text-sm font-medium text-[#18243A]">
                                {entry.actor_email ?? 'Anonymous / System'}
                              </p>
                              <p className="font-mono text-[11px] text-[#69758A]">
                                seq #{entry.sequence_number}
                              </p>
                            </TableCell>
                            <TableCell>
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-xs font-semibold text-[#18243A]">
                                  {entry.action}
                                </span>
                                <StatusBadge tone={entry.outcome === 'SUCCESS' ? 'success' : 'danger'}>
                                  {entry.outcome}
                                </StatusBadge>
                              </div>
                            </TableCell>
                            <TableCell className="text-xs text-[#69758A]">
                              {entry.document_filename ?? '—'}
                            </TableCell>
                            <TableCell className="text-xs text-[#69758A]">
                              {formatDateTime(entry.timestamp)}
                            </TableCell>
                            <TableCell>
                              <StatusBadge tone={verification?.valid ? 'success' : 'danger'}>
                                {verification?.valid ? 'Verified' : 'Broken'}
                              </StatusBadge>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </CardContent>
              </Card>
            </div>
          ) : null}

          {tab === 'users' ? (
            <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
              <CardHeader>
                <CardTitle className="text-base font-semibold">User & Role Governance</CardTitle>
                <CardDescription>
                  Account activation, deactivation, and `user` / `admin` role updates. Live user count: {summary.total_users} ({summary.active_users} active).
                </CardDescription>
              </CardHeader>
              <CardContent>
                <PendingApiNotice
                  title="Admin User Directory & Role Mutation Endpoints Pending"
                  endpoint="GET /api/admin/users & PATCH /api/admin/users/{user_id}"
                  description="System user totals are live from /api/audit/admin/summary. Individual user listing, activation toggles, and role promotion await dedicated admin CRUD endpoints on FastAPI."
                />
              </CardContent>
            </Card>
          ) : null}

          {tab === 'documents' ? (
            <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
              <CardHeader>
                <CardTitle className="text-base font-semibold">Cross-Tenant Document Monitoring</CardTitle>
                <CardDescription>
                  Live platform count: {summary.total_documents} active documents, {summary.active_shares} active shares.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <PendingApiNotice
                  title="Global Document Inventory & Storage Quota Endpoint Pending"
                  endpoint="GET /api/admin/documents & GET /api/admin/storage/summary"
                  description="Global document metadata directory and byte-level tenant storage quotas await dedicated FastAPI admin routes; audit activity for all documents is live in the Overview & Global Audit tab."
                />
              </CardContent>
            </Card>
          ) : null}

          {tab === 'lockdown' ? (
            <Card className="rounded-2xl border-[#DC4555]/40 bg-white shadow-xs">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base font-semibold text-[#B42334]">
                  <ShieldOff className="size-5" />
                  Emergency Lockdown Controls
                </CardTitle>
                <CardDescription>
                  High-impact administrative circuit breaker for suspected breach response. Currently {summary.active_shares} active shares exist across {summary.total_documents} documents.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <PendingApiNotice
                  title="Organization-Wide Lockdown Execution Pending Backend Route"
                  endpoint="POST /api/admin/lockdown"
                  description="Review scope below before confirmation. Persisting tenant-wide share pauses and emitting an organization lockdown audit record requires adding POST /api/admin/lockdown on the backend."
                />

                <div className="space-y-3 rounded-2xl border border-[#DCE3F0] bg-[#F5F7FB] p-4">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <p className="text-sm font-medium text-[#18243A]">Pause New External Share Grants</p>
                      <p className="text-xs text-[#69758A]">Block creation of shares with external email domains.</p>
                    </div>
                    <Switch checked={pauseExternalShares} onCheckedChange={setPauseExternalShares} />
                  </div>
                  <div className="flex items-center justify-between gap-4 border-t border-[#DCE3F0] pt-3">
                    <div>
                      <p className="text-sm font-medium text-[#18243A]">Revoke All {summary.active_shares} Active Shares</p>
                      <p className="text-xs text-[#69758A]">Immediately cuts off all recipient access while preserving owner access.</p>
                    </div>
                    <Switch checked={revokeActiveShares} onCheckedChange={setRevokeActiveShares} />
                  </div>
                </div>

                <Button
                  variant="destructive"
                  onClick={() => setLockdownModalOpen(true)}
                  className="rounded-xl"
                >
                  <ShieldOff className="mr-2 size-4" />
                  Review & Confirm Emergency Lockdown
                </Button>
              </CardContent>
            </Card>
          ) : null}

          {tab === 'config' ? (
            <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
              <CardHeader>
                <CardTitle className="text-base font-semibold">Platform Security Configuration</CardTitle>
                <CardDescription>Session timeouts, max upload thresholds, and policy defaults.</CardDescription>
              </CardHeader>
              <CardContent>
                <PendingApiNotice
                  title="Runtime System Configuration Endpoint Pending"
                  endpoint="GET /api/admin/settings & PATCH /api/admin/settings"
                  description="Security defaults (60m session expiry, 25 MB upload cap, Argon2id hashing, private R2 bucket) are configured via FastAPI environment settings."
                />
              </CardContent>
            </Card>
          ) : null}
        </div>
      )}

      <ConfirmDialog
        open={lockdownModalOpen}
        onOpenChange={setLockdownModalOpen}
        title="Confirm Emergency Lockdown Policy?"
        description={`Scope selected: ${pauseExternalShares ? 'Pause external sharing' : 'Keep external sharing'}${revokeActiveShares ? ` + revoke ${summary?.active_shares ?? 0} active shares` : ''}. Execution awaits POST /api/admin/lockdown backend implementation.`}
        confirmLabel="Acknowledge Lockdown Spec"
        onConfirm={() => {
          setLockdownModalOpen(false)
          pushToast({
            title: 'Backend endpoint required for execution',
            description: 'Add POST /api/admin/lockdown in FastAPI to persist lockdown state.',
            variant: 'warning',
          })
        }}
      />
    </AppLayout>
  )
}
