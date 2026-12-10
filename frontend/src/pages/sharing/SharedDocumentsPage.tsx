import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Ban,
  Clock,
  Download,
  ExternalLink,
  ScrollText,
  Search,
  Send,
  ShieldAlert,
} from 'lucide-react'
import { ShareNetworkIllustration } from '@/assets/SecurityIllustrations'
import { AppLayout } from '@/components/AppLayout'
import { PendingApiNotice } from '@/components/common/PendingApiNotice'
import { StatusBadge } from '@/components/common/StatusBadge'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { ErrorState } from '@/components/ErrorState'
import { TableSkeleton } from '@/components/TableSkeleton'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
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
import { auditApi, documentsApi, extractApiError, notificationsApi, sharesApi } from '@/lib/api'
import { formatBytes, formatDateTime } from '@/lib/format'
import type { DocumentItem, DocumentShareItem, SharedWithMeItem } from '@/types/api'
import { formatCountdown, isExpiringSoon } from '@/utils/security'

type TabId = 'shared-by-me' | 'shared-with-me' | 'active' | 'expired' | 'revoked'

interface OutboundShareRow {
  doc: DocumentItem
  share: DocumentShareItem
}

export function SharedDocumentsPage({ defaultTab = 'shared-with-me' }: { defaultTab?: TabId }) {
  const { pushToast } = useToast()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [activeTab, setActiveTab] = useState<TabId>(defaultTab)
  const [downloadingId, setDownloadingId] = useState<string | null>(null)
  const [revokeTarget, setRevokeTarget] = useState<OutboundShareRow | null>(null)
  const [revokeAllOpen, setRevokeAllOpen] = useState(false)

  // Shared With Me controls
  const [sharedSearch, setSharedSearch] = useState('')
  const [sharedPermFilter, setSharedPermFilter] = useState<'all' | 'view' | 'download'>('all')
  const [sharedSenderFilter, setSharedSenderFilter] = useState<string>('all')
  const [sharedSort, setSharedSort] = useState<'newest' | 'oldest'>('newest')

  const ownedQuery = useQuery({
    queryKey: ['documents', 'owned'],
    queryFn: documentsApi.listOwned,
  })
  const sharedWithMeQuery = useQuery({
    queryKey: ['documents', 'shared-with-me', 'all'],
    queryFn: () => documentsApi.listSharedWithMe(true),
    refetchInterval: 15_000,
  })
  const auditFeedQuery = useQuery({
    queryKey: ['audit', 'me', 100],
    queryFn: () => auditApi.getMyFeed(100, 0),
  })

  const sharedOwnedDocs = useMemo(
    () => (ownedQuery.data?.items ?? []).filter((d) => d.active_share_count > 0),
    [ownedQuery.data?.items],
  )

  const outboundShareQueries = useQueries({
    queries: sharedOwnedDocs.map((doc) => ({
      queryKey: ['documents', 'shares', doc.id],
      queryFn: () => sharesApi.listForDocument(doc.id),
    })),
  })

  const outboundRows: OutboundShareRow[] = useMemo(() => {
    const rows: OutboundShareRow[] = []
    sharedOwnedDocs.forEach((doc, idx) => {
      const shares = outboundShareQueries[idx]?.data?.items ?? []
      for (const share of shares) {
        rows.push({ doc, share })
      }
    })
    return rows
  }, [sharedOwnedDocs, outboundShareQueries])

  const revokedAuditEvents = useMemo(
    () => (auditFeedQuery.data?.items ?? []).filter((e) => e.action === 'ACCESS_REVOKED'),
    [auditFeedQuery.data?.items],
  )

  const togglePermissionMutation = useMutation({
    mutationFn: ({ docId, shareId, next }: { docId: string; shareId: string; next: 'view' | 'download' }) =>
      sharesApi.updatePermission(docId, shareId, next),
    onSuccess: (updated) => {
      pushToast({
        title: 'Permission updated immediately',
        description: `${updated.recipient.email} -> ${updated.permission}`,
        variant: 'success',
      })
      void queryClient.invalidateQueries({ queryKey: ['documents', 'shares'] })
      void queryClient.invalidateQueries({ queryKey: ['audit', 'me'] })
    },
    onError: (err) => {
      pushToast({
        title: 'Permission update failed',
        description: extractApiError(err).message,
        variant: 'error',
      })
    },
  })

  const revokeMutation = useMutation({
    mutationFn: ({ docId, shareId }: { docId: string; shareId: string }) =>
      sharesApi.revokeShare(docId, shareId),
    onSuccess: () => {
      pushToast({
        title: 'Access revoked immediately',
        description: 'PostgreSQL updated and subsequent access blocked.',
        variant: 'success',
      })
      setRevokeTarget(null)
      void queryClient.invalidateQueries({ queryKey: ['documents'] })
      void queryClient.invalidateQueries({ queryKey: ['audit', 'me'] })
    },
    onError: (err) => {
      pushToast({
        title: 'Revocation failed',
        description: extractApiError(err).message,
        variant: 'error',
      })
    },
  })

  const revokeAllMutation = useMutation({
    mutationFn: async () => {
      for (const row of outboundRows) {
        await sharesApi.revokeShare(row.doc.id, row.share.id)
      }
    },
    onSuccess: () => {
      pushToast({
        title: 'All outbound shares revoked',
        description: `${outboundRows.length} active share grant(s) terminated.`,
        variant: 'success',
      })
      setRevokeAllOpen(false)
      void queryClient.invalidateQueries({ queryKey: ['documents'] })
      void queryClient.invalidateQueries({ queryKey: ['audit', 'me'] })
    },
    onError: (err) => {
      pushToast({
        title: 'Bulk revocation incomplete',
        description: extractApiError(err).message,
        variant: 'error',
      })
    },
  })

  const handleDownload = async (item: SharedWithMeItem) => {
    setDownloadingId(item.document_id)
    try {
      await documentsApi.downloadDocument(item.document_id, item.original_filename)
      pushToast({ title: 'Download started', description: item.original_filename, variant: 'success' })
    } catch (err) {
      pushToast({
        title: 'Download denied',
        description: extractApiError(err).message,
        variant: 'error',
      })
    } finally {
      setDownloadingId(null)
    }
  }

  const sharedWithMeItems = useMemo(
    () => sharedWithMeQuery.data?.items ?? [],
    [sharedWithMeQuery.data?.items],
  )
  const activeInboundItems = useMemo(
    () => sharedWithMeItems.filter((item) => item.status === 'active'),
    [sharedWithMeItems],
  )
  const uniqueSenders = useMemo(() => {
    const map = new Map<string, string>()
    for (const item of sharedWithMeItems) {
      map.set(item.owner_email, item.owner_name)
    }
    return Array.from(map.entries())
  }, [sharedWithMeItems])

  const filteredSharedWithMe = useMemo(() => {
    const needle = sharedSearch.trim().toLowerCase()
    const filtered = sharedWithMeItems.filter((item) => {
      if (needle) {
        const hay = `${item.title ?? ''} ${item.original_filename} ${item.owner_name} ${item.owner_email}`.toLowerCase()
        if (!hay.includes(needle)) return false
      }
      if (sharedPermFilter !== 'all' && item.permission !== sharedPermFilter) return false
      if (sharedSenderFilter !== 'all' && item.owner_email !== sharedSenderFilter) return false
      return true
    })
    return [...filtered].sort((a, b) => {
      const ta = new Date(a.shared_at).getTime()
      const tb = new Date(b.shared_at).getTime()
      return sharedSort === 'oldest' ? ta - tb : tb - ta
    })
  }, [sharedWithMeItems, sharedSearch, sharedPermFilter, sharedSenderFilter, sharedSort])

  const handleOpenSharedDocument = (item: SharedWithMeItem) => {
    if (item.is_unread && item.notification_id) {
      void notificationsApi.markRead(item.notification_id).then(() => {
        void queryClient.invalidateQueries({ queryKey: ['notifications'] })
        void queryClient.invalidateQueries({ queryKey: ['documents', 'shared-with-me'] })
      })
    }
    navigate(`/documents/${item.document_id}`)
  }

  const loading = ownedQuery.isLoading || sharedWithMeQuery.isLoading
  const error = ownedQuery.error || sharedWithMeQuery.error

  return (
    <AppLayout
      title="Shared Documents & Instant Revocation Center"
      subtitle="Inspect inbound & outbound document shares, adjust least-privilege permissions, or revoke access immediately."
      actions={
        <div className="flex flex-wrap gap-2">
          {outboundRows.length > 0 ? (
            <Button
              variant="outline"
              className="rounded-xl border-[#DC4555]/40 text-[#B42334] hover:bg-[#FEEBEE]"
              onClick={() => setRevokeAllOpen(true)}
            >
              <Ban className="mr-2 size-4" />
              Revoke All Active ({outboundRows.length})
            </Button>
          ) : null}
          <Link to="/share">
            <Button className="rounded-xl bg-[#3157D5] text-white hover:bg-[#2748B5]">
              <Send className="mr-2 size-4" />
              New Secure Share
            </Button>
          </Link>
        </div>
      }
    >
      {error ? (
        <ErrorState
          error={error}
          onRetry={() => {
            void ownedQuery.refetch()
            void sharedWithMeQuery.refetch()
          }}
        />
      ) : loading ? (
        <TableSkeleton rows={5} columns={6} />
      ) : (
        <div className="space-y-6">
          <PillTabs
            activeId={activeTab}
            onChange={(id) => setActiveTab(id as TabId)}
            tabs={[
              { id: 'shared-by-me', label: 'Shared by Me', badge: outboundRows.length },
              { id: 'shared-with-me', label: 'Shared With Me', badge: activeInboundItems.length },
              { id: 'active', label: 'Active Shares', badge: outboundRows.length + activeInboundItems.length },
              { id: 'expired', label: 'Expired Shares' },
              { id: 'revoked', label: 'Revoked Shares', badge: revokedAuditEvents.length },
            ]}
          />

          {/* Shared by Me */}
          {activeTab === 'shared-by-me' ? (
            outboundRows.length === 0 ? (
              <Card className="rounded-2xl border-[#DCE3F0] bg-white py-12 text-center">
                <CardContent className="flex flex-col items-center">
                  <ShareNetworkIllustration className="mb-4 w-40" />
                  <h2 className="text-lg font-semibold text-[#18243A]">No active outbound shares</h2>
                  <p className="mt-1 max-w-md text-sm text-[#69758A]">
                    All documents you own are currently private. Launch the 6-step Share Wizard when ready.
                  </p>
                  <Link to="/share" className="mt-4">
                    <Button className="rounded-xl bg-[#3157D5] text-white">Share a Document</Button>
                  </Link>
                </CardContent>
              </Card>
            ) : (
              <div className="overflow-hidden rounded-2xl border border-[#DCE3F0] bg-white shadow-xs">
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader className="bg-[#F5F7FB]">
                      <TableRow>
                        <TableHead>Document</TableHead>
                        <TableHead>Recipient</TableHead>
                        <TableHead>Permission</TableHead>
                        <TableHead>Shared Date</TableHead>
                        <TableHead>Expiry</TableHead>
                        <TableHead className="text-right">Instant Controls</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {outboundRows.map(({ doc, share }) => (
                        <TableRow key={share.id}>
                          <TableCell>
                            <Link
                              to={`/documents/${doc.id}`}
                              className="font-semibold text-[#18243A] hover:text-[#3157D5] hover:underline"
                            >
                              {doc.title || doc.original_filename}
                            </Link>
                          </TableCell>
                          <TableCell>
                            <p className="font-medium text-[#18243A]">{share.recipient.name}</p>
                            <p className="text-xs text-[#69758A]">{share.recipient.email}</p>
                          </TableCell>
                          <TableCell>
                            <StatusBadge tone={share.permission === 'download' ? 'success' : 'warning'}>
                              {share.permission === 'download' ? 'Download' : 'View Only'}
                            </StatusBadge>
                          </TableCell>
                          <TableCell className="text-xs text-[#69758A]">
                            {formatDateTime(share.created_at)}
                          </TableCell>
                          <TableCell className="text-xs">
                            {share.expires_at ? (
                              <span
                                className={`inline-flex items-center gap-1 font-medium ${
                                  isExpiringSoon(share.expires_at) ? 'text-[#9A5F0A]' : 'text-[#69758A]'
                                }`}
                              >
                                <Clock className="size-3.5" />
                                {formatCountdown(share.expires_at)}
                              </span>
                            ) : (
                              <span className="text-[#69758A]">No expiry</span>
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="flex flex-wrap justify-end gap-1.5">
                              <Button
                                size="sm"
                                variant="outline"
                                className="rounded-lg"
                                disabled={togglePermissionMutation.isPending}
                                onClick={() =>
                                  togglePermissionMutation.mutate({
                                    docId: doc.id,
                                    shareId: share.id,
                                    next: share.permission === 'view' ? 'download' : 'view',
                                  })
                                }
                              >
                                Switch to {share.permission === 'view' ? 'Download' : 'View'}
                              </Button>
                              <Link to={`/documents/${doc.id}/audit`}>
                                <Button size="sm" variant="outline" className="rounded-lg" title="View Activity">
                                  <ScrollText className="size-3.5" />
                                </Button>
                              </Link>
                              <Button
                                size="sm"
                                variant="outline"
                                className="rounded-lg border-[#DC4555]/40 text-[#B42334] hover:bg-[#FEEBEE]"
                                onClick={() => setRevokeTarget({ doc, share })}
                              >
                                <Ban className="mr-1 size-3.5" />
                                Revoke
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>
            )
          ) : null}

          {/* Shared With Me */}
          {activeTab === 'shared-with-me' ? (
            sharedWithMeItems.length === 0 ? (
              <Card className="rounded-2xl border-[#DCE3F0] bg-white py-12 text-center">
                <CardContent className="flex flex-col items-center">
                  <ShareNetworkIllustration className="mb-4 w-40" />
                  <h2 className="text-lg font-semibold text-[#18243A]">Nothing shared with you yet</h2>
                  <p className="mt-1 max-w-md text-sm text-[#69758A]">
                    Documents shared with your account by other TrustVault owners appear here automatically.
                  </p>
                </CardContent>
              </Card>
            ) : (
              <div className="space-y-4">
                <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
                  <CardContent className="flex flex-col gap-3 pt-4 lg:flex-row lg:items-center">
                    <div className="relative flex-1">
                      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[#69758A]" />
                      <Input
                        value={sharedSearch}
                        onChange={(e) => setSharedSearch(e.target.value)}
                        placeholder="Search shared documents or sender..."
                        aria-label="Search shared documents"
                        className="pl-9"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label="Filter by permission"
                        value={sharedPermFilter}
                        onChange={(e) =>
                          setSharedPermFilter(e.target.value as 'all' | 'view' | 'download')
                        }
                        className="h-9 rounded-lg border border-[#DCE3F0] bg-white px-3 text-xs font-medium text-[#18243A]"
                      >
                        <option value="all">All Permissions</option>
                        <option value="view">View Only</option>
                        <option value="download">Download</option>
                      </select>

                      <select
                        aria-label="Filter by sender"
                        value={sharedSenderFilter}
                        onChange={(e) => setSharedSenderFilter(e.target.value)}
                        className="h-9 rounded-lg border border-[#DCE3F0] bg-white px-3 text-xs font-medium text-[#18243A]"
                      >
                        <option value="all">All Senders</option>
                        {uniqueSenders.map(([email, name]) => (
                          <option key={email} value={email}>
                            {name} ({email})
                          </option>
                        ))}
                      </select>

                      <select
                        aria-label="Sort by shared date"
                        value={sharedSort}
                        onChange={(e) => setSharedSort(e.target.value as 'newest' | 'oldest')}
                        className="h-9 rounded-lg border border-[#DCE3F0] bg-white px-3 text-xs font-medium text-[#18243A]"
                      >
                        <option value="newest">Newest Shared</option>
                        <option value="oldest">Oldest Shared</option>
                      </select>
                    </div>
                  </CardContent>
                </Card>

                <div className="overflow-hidden rounded-2xl border border-[#DCE3F0] bg-white shadow-xs">
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader className="bg-[#F5F7FB]">
                        <TableRow>
                          <TableHead>Document Name</TableHead>
                          <TableHead>Shared By</TableHead>
                          <TableHead>Shared Date</TableHead>
                          <TableHead>View</TableHead>
                          <TableHead>Download</TableHead>
                          <TableHead>Expiry</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead className="text-right">Action</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {filteredSharedWithMe.map((item) => {
                          const isActive = item.status === 'active'
                          return (
                            <TableRow
                              key={item.share_id}
                              className={item.is_unread ? 'bg-[#FEF6E7]/35' : undefined}
                            >
                              <TableCell>
                                <div className="flex flex-wrap items-center gap-2">
                                  {item.is_unread ? (
                                    <span
                                      aria-label="Newly shared document"
                                      className="inline-flex items-center gap-1 rounded-full bg-amber-400/20 px-2 py-0.5 text-[10px] font-bold uppercase text-[#9A5F0A] ring-1 ring-amber-400/50"
                                    >
                                      <span className="size-1.5 rounded-full bg-amber-500" />
                                      New
                                    </span>
                                  ) : null}
                                  <button
                                    type="button"
                                    onClick={() => handleOpenSharedDocument(item)}
                                    className="font-semibold text-[#18243A] hover:text-[#3157D5] hover:underline"
                                  >
                                    {item.title || item.original_filename}
                                  </button>
                                </div>
                                <p className="text-xs text-[#69758A]">
                                  {item.original_filename} • {formatBytes(item.file_size)}
                                </p>
                              </TableCell>
                              <TableCell>
                                <p className="font-medium text-[#18243A]">{item.owner_name}</p>
                                <p className="text-xs text-[#69758A]">{item.owner_email}</p>
                              </TableCell>
                              <TableCell className="text-xs text-[#69758A]">
                                {formatDateTime(item.shared_at)}
                              </TableCell>
                              <TableCell>
                                <StatusBadge tone={item.can_view !== false ? 'success' : 'danger'}>
                                  {item.can_view !== false ? 'Allowed' : 'Denied'}
                                </StatusBadge>
                              </TableCell>
                              <TableCell>
                                <StatusBadge
                                  tone={
                                    item.can_download ?? item.permission === 'download'
                                      ? 'success'
                                      : 'danger'
                                  }
                                >
                                  {item.can_download ?? item.permission === 'download'
                                    ? 'Allowed'
                                    : 'Denied'}
                                </StatusBadge>
                              </TableCell>
                              <TableCell className="text-xs text-[#69758A]">
                                {item.expires_at ? (
                                  <span>
                                    {formatDateTime(item.expires_at)} ({formatCountdown(item.expires_at)})
                                  </span>
                                ) : (
                                  <span>No expiry</span>
                                )}
                              </TableCell>
                              <TableCell>
                                <StatusBadge
                                  tone={
                                    item.status === 'active'
                                      ? 'success'
                                      : item.status === 'expired'
                                        ? 'warning'
                                        : 'danger'
                                  }
                                >
                                  {item.status === 'active'
                                    ? 'Active'
                                    : item.status === 'expired'
                                      ? 'Expired'
                                      : 'Revoked'}
                                </StatusBadge>
                              </TableCell>
                              <TableCell className="text-right">
                                <div className="flex justify-end gap-2">
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    className="rounded-lg"
                                    onClick={() => handleOpenSharedDocument(item)}
                                  >
                                    <ExternalLink className="mr-1.5 size-3.5" />
                                    Open Document
                                  </Button>
                                  {isActive && item.permission === 'download' ? (
                                    <Button
                                      size="sm"
                                      className="rounded-lg bg-[#3157D5] text-white hover:bg-[#2748B5]"
                                      onClick={() => void handleDownload(item)}
                                      disabled={downloadingId === item.document_id}
                                    >
                                      <Download className="mr-1.5 size-3.5" />
                                      {downloadingId === item.document_id ? '...' : 'Download'}
                                    </Button>
                                  ) : null}
                                </div>
                              </TableCell>
                            </TableRow>
                          )
                        })}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              </div>
            )
          ) : null}

          {/* Active Consolidated View */}
          {activeTab === 'active' ? (
            <div className="grid gap-6 lg:grid-cols-2">
              <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
                <CardHeader>
                  <CardTitle className="text-base font-semibold">Outbound Grants ({outboundRows.length})</CardTitle>
                  <CardDescription>Documents you shared with colleagues or external partners</CardDescription>
                </CardHeader>
                <CardContent className="space-y-2.5 text-xs">
                  {outboundRows.length === 0 ? (
                    <p className="text-[#69758A]">No active outbound grants.</p>
                  ) : (
                    outboundRows.map(({ doc, share }) => (
                      <div key={share.id} className="flex items-center justify-between gap-2 rounded-xl border border-[#DCE3F0] p-3">
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-[#18243A]">{doc.original_filename}</p>
                          <p className="truncate text-[#69758A]">
                            → {share.recipient.email} ({share.permission})
                          </p>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          className="shrink-0 text-[#B42334]"
                          onClick={() => setRevokeTarget({ doc, share })}
                        >
                          Revoke
                        </Button>
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>

              <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
                <CardHeader>
                  <CardTitle className="text-base font-semibold">Inbound Grants ({sharedWithMeItems.length})</CardTitle>
                  <CardDescription>Documents shared with your identity</CardDescription>
                </CardHeader>
                <CardContent className="space-y-2.5 text-xs">
                  {sharedWithMeItems.length === 0 ? (
                    <p className="text-[#69758A]">No active inbound grants.</p>
                  ) : (
                    sharedWithMeItems.map((item) => (
                      <div key={item.share_id} className="flex items-center justify-between gap-2 rounded-xl border border-[#DCE3F0] p-3">
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-[#18243A]">{item.original_filename}</p>
                          <p className="truncate text-[#69758A]">
                            From {item.owner_email} • {item.permission}
                          </p>
                        </div>
                        <Link to={`/documents/${item.document_id}`}>
                          <Button size="sm" variant="outline">Open</Button>
                        </Link>
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>
            </div>
          ) : null}

          {/* Expired Shares */}
          {activeTab === 'expired' ? (
            <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
              <CardHeader>
                <CardTitle className="text-base font-semibold">Expired Share History</CardTitle>
                <CardDescription>
                  FastAPI automatically retires expired `document_shares` grants whenever access or re-sharing occurs.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <PendingApiNotice
                  title="Dedicated Expired Share Query Pending"
                  endpoint="GET /api/documents/{document_id}/shares?status=expired"
                  description="Current GET /shares returns active shares only (`is_active = TRUE`). Expired grants cannot access files and are rejected immediately by AuthorizationService."
                />
              </CardContent>
            </Card>
          ) : null}

          {/* Revoked Shares */}
          {activeTab === 'revoked' ? (
            <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base font-semibold">
                  <ShieldAlert className="size-4 text-[#DC4555]" />
                  Revoked Shares Ledger (From Immutable Audit Feed)
                </CardTitle>
                <CardDescription>
                  Every revocation emits an HMAC-chained `ACCESS_REVOKED` entry immediately.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <PendingApiNotice
                  compact
                  title="Inactive share table listing pending; displaying real ACCESS_REVOKED audit events"
                  endpoint="GET /api/documents/{document_id}/shares?status=revoked"
                  description="Revoked events from /api/audit/me."
                />
                {revokedAuditEvents.length === 0 ? (
                  <p className="py-6 text-center text-sm text-[#69758A]">
                    No revocation events in your recent audit feed.
                  </p>
                ) : (
                  <div className="divide-y divide-[#EDF1F8]">
                    {revokedAuditEvents.map((ev) => (
                      <div key={ev.id} className="flex items-center justify-between py-3 text-xs">
                        <div>
                          <p className="font-semibold text-[#18243A]">
                            {ev.document_filename ?? ev.document_id ?? 'Document Share'}
                          </p>
                          <p className="text-[#69758A]">
                            Revoked by {ev.actor_email ?? 'owner'} • Seq #{ev.sequence_number}
                          </p>
                        </div>
                        <span className="text-[#69758A]">{formatDateTime(ev.timestamp)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          ) : null}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        onOpenChange={(open) => !open && setRevokeTarget(null)}
        title="Revoke share access immediately?"
        description={`"${revokeTarget?.share.recipient.email ?? ''}" will lose view and download access to "${revokeTarget?.doc.original_filename ?? ''}" on their very next request.`}
        confirmLabel="Revoke Access"
        isPending={revokeMutation.isPending}
        onConfirm={() => {
          if (revokeTarget) {
            revokeMutation.mutate({ docId: revokeTarget.doc.id, shareId: revokeTarget.share.id })
          }
        }}
      />

      <ConfirmDialog
        open={revokeAllOpen}
        onOpenChange={setRevokeAllOpen}
        title={`Revoke all ${outboundRows.length} active outbound shares?`}
        description="Every recipient listed under Shared by Me will lose access immediately. Every revocation is written individually to the HMAC audit log."
        confirmLabel="Revoke All Shares"
        isPending={revokeAllMutation.isPending}
        onConfirm={() => revokeAllMutation.mutate()}
      />
    </AppLayout>
  )
}
