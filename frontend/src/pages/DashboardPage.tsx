import { Link } from 'react-router-dom'
import { useQueries, useQuery } from '@tanstack/react-query'
import {
  Activity,
  ArrowUpRight,
  Clock,
  Eye,
  FolderLock,
  HardDrive,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Upload,
  Users,
} from 'lucide-react'
import { AppLayout } from '@/components/AppLayout'
import { AccessActivityChart, StorageBreakdownChart } from '@/components/charts/AccessActivityChart'
import { StatusBadge } from '@/components/common/StatusBadge'
import { ErrorState } from '@/components/ErrorState'
import { CardGridSkeleton, TableSkeleton } from '@/components/TableSkeleton'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { auditApi, documentsApi, sharesApi } from '@/lib/api'
import { formatBytes, formatDateTime, formatMimeLabel } from '@/lib/format'
import { formatCountdown, isExpiringSoon } from '@/utils/security'

export function DashboardPage() {
  const ownedQuery = useQuery({
    queryKey: ['documents', 'owned'],
    queryFn: documentsApi.listOwned,
  })
  const sharedQuery = useQuery({
    queryKey: ['documents', 'shared-with-me'],
    queryFn: () => documentsApi.listSharedWithMe(false),
  })
  const auditQuery = useQuery({
    queryKey: ['audit', 'me', 50],
    queryFn: () => auditApi.getMyFeed(50, 0),
  })

  const ownedItems = ownedQuery.data?.items ?? []
  const sharedDocs = ownedItems.filter((doc) => doc.active_share_count > 0)

  const shareDetailQueries = useQueries({
    queries: sharedDocs.slice(0, 10).map((doc) => ({
      queryKey: ['document', doc.id, 'shares'],
      queryFn: () => sharesApi.listForDocument(doc.id),
      staleTime: 30_000,
    })),
  })

  const anyError = ownedQuery.error || sharedQuery.error || auditQuery.error
  const loading = ownedQuery.isLoading || sharedQuery.isLoading || auditQuery.isLoading

  const sharedWithMeItems = sharedQuery.data?.items ?? []
  const auditItems = auditQuery.data?.items ?? []
  const totalBytes = ownedItems.reduce((acc, doc) => acc + doc.file_size, 0)
  const deniedOrFailedCount = auditItems.filter((e) => e.outcome !== 'SUCCESS').length

  const activeOutboundShares = shareDetailQueries.flatMap((q) => q.data?.items ?? [])
  const expiringSoonOutbound = activeOutboundShares.filter((s) => isExpiringSoon(s.expires_at))
  const expiringSoonInbound = sharedWithMeItems.filter((s) => isExpiringSoon(s.expires_at))
  const totalExpiringCount = expiringSoonOutbound.length + expiringSoonInbound.length

  return (
    <AppLayout
      title="Vault Overview"
      subtitle="Real-time view of private Cloudflare R2 storage, active permissions, expiring grants, and HMAC audit activity."
      actions={
        <div className="flex flex-wrap gap-2">
          <Link to="/access-control">
            <Button variant="outline" className="rounded-xl border-[#DCE3F0] bg-white">
              Access Control
            </Button>
          </Link>
          <Link to="/upload">
            <Button className="rounded-xl bg-[#3157D5] text-white hover:bg-[#2748B5]">
              <Upload className="mr-2 size-4" />
              Quick Upload
            </Button>
          </Link>
        </div>
      }
    >
      {anyError ? (
        <ErrorState
          error={anyError}
          onRetry={() => {
            void ownedQuery.refetch()
            void sharedQuery.refetch()
            void auditQuery.refetch()
          }}
        />
      ) : loading ? (
        <div className="space-y-6">
          <CardGridSkeleton count={5} />
          <TableSkeleton rows={5} columns={5} />
        </div>
      ) : (
        <div className="space-y-6">
          {/* Metric Widgets */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardDescription className="text-[11px] font-semibold uppercase tracking-wider text-[#69758A]">
                  Total Documents
                </CardDescription>
                <FolderLock className="size-4 text-[#101B35]" />
              </CardHeader>
              <CardContent>
                <p className="text-3xl font-bold text-[#18243A]">{ownedQuery.data?.total ?? 0}</p>
                <p className="mt-1 text-xs text-[#69758A]">Private R2 vault items</p>
              </CardContent>
            </Card>

            <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardDescription className="text-[11px] font-semibold uppercase tracking-wider text-[#69758A]">
                  Shared Documents
                </CardDescription>
                <Users className="size-4 text-[#3157D5]" />
              </CardHeader>
              <CardContent>
                <p className="text-3xl font-bold text-[#18243A]">{sharedDocs.length}</p>
                <p className="mt-1 text-xs text-[#69758A]">
                  {sharedWithMeItems.length} shared with you
                </p>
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
                <p className="text-3xl font-bold text-[#18243A]">
                  {ownedItems.reduce((sum, doc) => sum + doc.active_share_count, 0)}
                </p>
                <p className="mt-1 text-xs text-[#69758A]">Outbound grants live</p>
              </CardContent>
            </Card>

            <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardDescription className="text-[11px] font-semibold uppercase tracking-wider text-[#69758A]">
                  Expiring Soon
                </CardDescription>
                <Clock className="size-4 text-[#F2A93B]" />
              </CardHeader>
              <CardContent>
                <p className="text-3xl font-bold text-[#18243A]">{totalExpiringCount}</p>
                <p className="mt-1 text-xs text-[#69758A]">Expiring within 72 hours</p>
              </CardContent>
            </Card>

            <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardDescription className="text-[11px] font-semibold uppercase tracking-wider text-[#69758A]">
                  Security Alerts
                </CardDescription>
                <ShieldAlert className="size-4 text-[#DC4555]" />
              </CardHeader>
              <CardContent>
                <p className="text-3xl font-bold text-[#18243A]">{deniedOrFailedCount}</p>
                <p className="mt-1 text-xs text-[#69758A]">Denied/failed (last 50 events)</p>
              </CardContent>
            </Card>
          </div>

          {/* Analytics Row */}
          <div className="grid gap-6 lg:grid-cols-12">
            <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs lg:col-span-8">
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="flex items-center gap-2 text-base font-semibold text-[#18243A]">
                    <Activity className="size-4 text-[#3157D5]" />
                    7-Day Access & Enforcement Telemetry
                  </CardTitle>
                  <CardDescription>
                    Real audit events aggregated by UTC day (authorized vs denied/failed)
                  </CardDescription>
                </div>
                <Link to="/audit">
                  <Button variant="outline" size="sm" className="rounded-xl">
                    Audit Explorer
                    <ArrowUpRight className="ml-1 size-3.5" />
                  </Button>
                </Link>
              </CardHeader>
              <CardContent>
                <AccessActivityChart entries={auditItems} />
              </CardContent>
            </Card>

            <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs lg:col-span-4">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base font-semibold text-[#18243A]">
                  <HardDrive className="size-4 text-[#36C5F0]" />
                  Vault Storage Overview
                </CardTitle>
                <CardDescription>
                  Total stored: <strong className="text-[#18243A]">{formatBytes(totalBytes)}</strong> across {ownedItems.length} private object(s)
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <StorageBreakdownChart documents={ownedItems} />
                <div className="rounded-xl border border-[#DCE3F0] bg-[#F5F7FB] p-3 text-xs text-[#69758A]">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[#18243A]">
                    <ShieldCheck className="size-3.5 text-[#16A36A]" />
                    Zero Public Buckets
                  </span>
                  <p className="mt-1">All objects stay behind FastAPI authorization and random UUID R2 keys.</p>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Recent Documents & Activity */}
          <div className="grid gap-6 lg:grid-cols-12">
            <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs lg:col-span-7">
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="text-base font-semibold text-[#18243A]">
                    Recent Owned Documents
                  </CardTitle>
                  <CardDescription>Latest uploads in your private vault</CardDescription>
                </div>
                <Link to="/documents">
                  <Button variant="outline" size="sm" className="rounded-xl">
                    Manage All
                  </Button>
                </Link>
              </CardHeader>
              <CardContent>
                {ownedItems.length === 0 ? (
                  <p className="py-8 text-center text-sm text-[#69758A]">
                    No documents uploaded yet. Use Quick Upload to store your first file.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Document</TableHead>
                          <TableHead>Type</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead className="text-right">Preview</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {ownedItems.slice(0, 5).map((doc) => (
                          <TableRow key={doc.id}>
                            <TableCell>
                              <Link
                                to={`/documents/${doc.id}`}
                                className="font-medium text-[#18243A] hover:text-[#3157D5] hover:underline"
                              >
                                {doc.title || doc.original_filename}
                              </Link>
                              <p className="text-xs text-[#69758A]">
                                {formatBytes(doc.file_size)} • {formatDateTime(doc.created_at)}
                              </p>
                            </TableCell>
                            <TableCell className="text-xs text-[#69758A]">
                              {formatMimeLabel(doc.mime_type)}
                            </TableCell>
                            <TableCell>
                              {doc.active_share_count > 0 ? (
                                <StatusBadge tone="royal">
                                  Shared ({doc.active_share_count})
                                </StatusBadge>
                              ) : (
                                <StatusBadge tone="neutral">Private</StatusBadge>
                              )}
                            </TableCell>
                            <TableCell className="text-right">
                              <Link to={`/documents/${doc.id}`}>
                                <Button variant="outline" size="sm" className="rounded-lg">
                                  <Eye className="mr-1 size-3.5" />
                                  Open
                                </Button>
                              </Link>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardContent>
            </Card>

            <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs lg:col-span-5">
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="text-base font-semibold text-[#18243A]">
                    Recent Activity & Expirations
                  </CardTitle>
                  <CardDescription>Live audit feed & expiring share alerts</CardDescription>
                </div>
                <Link to="/security">
                  <Button variant="outline" size="sm" className="rounded-xl">
                    Security Center
                  </Button>
                </Link>
              </CardHeader>
              <CardContent className="space-y-4">
                {expiringSoonOutbound.length > 0 ? (
                  <div className="rounded-xl border border-[#F2A93B]/45 bg-[#FEF6E7]/70 p-3 text-xs">
                    <p className="font-semibold text-[#9A5F0A]">Expiring Outbound Shares</p>
                    <ul className="mt-1.5 space-y-1 text-[#7C4A03]">
                      {expiringSoonOutbound.slice(0, 3).map((s) => (
                        <li key={s.id} className="flex items-center justify-between gap-2">
                          <span className="truncate">{s.recipient.email}</span>
                          <span className="font-semibold">{formatCountdown(s.expires_at)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {auditItems.length === 0 ? (
                  <p className="py-6 text-center text-sm text-[#69758A]">No audit events yet.</p>
                ) : (
                  <div className="divide-y divide-[#EDF1F8]">
                    {auditItems.slice(0, 6).map((entry) => (
                      <div key={entry.id} className="flex items-start justify-between gap-3 py-2.5">
                        <div className="min-w-0">
                          <p className="truncate font-mono text-xs font-semibold text-[#18243A]">
                            {entry.action}
                          </p>
                          <p className="truncate text-xs text-[#69758A]">
                            {entry.document_filename ?? entry.resource_type} •{' '}
                            {formatDateTime(entry.timestamp)}
                          </p>
                        </div>
                        <StatusBadge tone={entry.outcome === 'SUCCESS' ? 'success' : 'danger'}>
                          {entry.outcome}
                        </StatusBadge>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </AppLayout>
  )
}
