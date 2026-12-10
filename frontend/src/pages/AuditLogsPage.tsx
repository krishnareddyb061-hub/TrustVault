import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  ScrollText,
  Search,
  ShieldAlert,
} from 'lucide-react'
import { AppLayout } from '@/components/AppLayout'
import { StatusBadge } from '@/components/common/StatusBadge'
import { EmptyState } from '@/components/EmptyState'
import { ErrorState } from '@/components/ErrorState'
import { AccessTimeline } from '@/components/security/AccessTimeline'
import { TableSkeleton } from '@/components/TableSkeleton'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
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
import { useAuth } from '@/context/AuthContext'
import { auditApi } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import { downloadAuditCsv, downloadAuditJson } from '@/utils/security'

type CategoryFilter = 'all' | 'auth' | 'documents' | 'sharing' | 'denied'

export function AuditLogsPage() {
  const { documentId } = useParams<{ documentId?: string }>()
  const { user } = useAuth()
  const isDocumentScoped = Boolean(documentId)

  const [viewMode, setViewMode] = useState<'table' | 'timeline'>('table')
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState<CategoryFilter>('all')
  const [outcomeFilter, setOutcomeFilter] = useState<'all' | 'SUCCESS' | 'DENIED' | 'FAILURE'>('all')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')

  const docAuditQuery = useQuery({
    queryKey: ['audit', 'document', documentId, 100],
    queryFn: () => auditApi.getDocumentAudit(documentId!, 100, 0),
    enabled: isDocumentScoped,
  })

  const myAuditQuery = useQuery({
    queryKey: ['audit', 'me', 100],
    queryFn: () => auditApi.getMyFeed(100, 0),
    enabled: !isDocumentScoped,
  })

  const verifyQuery = useQuery({
    queryKey: ['audit', 'verify'],
    queryFn: auditApi.verifyChain,
    enabled: user?.role === 'admin',
    retry: false,
  })

  const activeQuery = isDocumentScoped ? docAuditQuery : myAuditQuery

  const filteredItems = useMemo(() => {
    const raw = activeQuery.data?.items ?? []
    const needle = search.trim().toLowerCase()

    return raw.filter((entry) => {
      if (needle) {
        const hay = [
          entry.actor_email ?? '',
          entry.action,
          entry.document_filename ?? '',
          entry.document_id ?? '',
          entry.ip_address ?? '',
          entry.request_id ?? '',
        ]
          .join(' ')
          .toLowerCase()
        if (!hay.includes(needle)) return false
      }

      if (outcomeFilter !== 'all' && entry.outcome !== outcomeFilter) return false

      if (category === 'auth' && !['USER_REGISTERED', 'LOGIN_SUCCESS', 'LOGIN_FAILURE', 'LOGOUT'].includes(entry.action)) {
        return false
      }
      if (
        category === 'documents' &&
        !['DOCUMENT_UPLOADED', 'DOCUMENT_VIEWED', 'DOCUMENT_DOWNLOADED', 'DOCUMENT_DELETED', 'DOCUMENT_METADATA_READ'].includes(
          entry.action,
        )
      ) {
        return false
      }
      if (category === 'sharing' && !['DOCUMENT_SHARED', 'PERMISSION_CHANGED', 'ACCESS_REVOKED'].includes(entry.action)) {
        return false
      }
      if (category === 'denied' && entry.outcome === 'SUCCESS') return false

      if (fromDate && entry.timestamp.slice(0, 10) < fromDate) return false
      if (toDate && entry.timestamp.slice(0, 10) > toDate) return false

      return true
    })
  }, [activeQuery.data?.items, search, outcomeFilter, category, fromDate, toDate])

  return (
    <AppLayout
      title={isDocumentScoped ? 'Document Audit Trail' : 'Audit Logs & Activity'}
      subtitle={
        isDocumentScoped
          ? 'Immutable HMAC hash-chained audit events for this document.'
          : 'Tamper-evident security events across authentication, document streaming, and share changes.'
      }
      actions={
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={filteredItems.length === 0}
            onClick={() => downloadAuditCsv(filteredItems)}
            className="rounded-xl"
          >
            <Download className="mr-1.5 size-3.5" />
            Export CSV
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={filteredItems.length === 0}
            onClick={() => downloadAuditJson(filteredItems)}
            className="rounded-xl"
          >
            Export JSON
          </Button>
          {isDocumentScoped ? (
            <Link to={`/documents/${documentId}`}>
              <Button variant="outline" size="sm" className="rounded-xl">
                <ArrowLeft className="mr-1.5 size-3.5" />
                Back to Document
              </Button>
            </Link>
          ) : null}
        </div>
      }
    >
      {activeQuery.error ? (
        <ErrorState error={activeQuery.error} onRetry={() => void activeQuery.refetch()} />
      ) : activeQuery.isLoading ? (
        <TableSkeleton rows={6} columns={5} />
      ) : (activeQuery.data?.items.length ?? 0) === 0 ? (
        <EmptyState
          icon={ScrollText}
          title="No audit events found"
          description="Security-relevant actions such as logins, uploads, shares, views, and downloads appear here."
        />
      ) : (
        <div className="space-y-4">
          {user?.role === 'admin' && verifyQuery.data ? (
            <div
              className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-4 py-3 text-sm ${
                verifyQuery.data.valid
                  ? 'border-[#16A36A]/35 bg-[#ECFDF3] text-[#117A4F]'
                  : 'border-[#DC4555]/40 bg-[#FEEBEE] text-[#B42334]'
              }`}
            >
              <div className="flex items-center gap-2 font-medium">
                {verifyQuery.data.valid ? (
                  <CheckCircle2 className="size-4 text-[#16A36A]" />
                ) : (
                  <ShieldAlert className="size-4 text-[#DC4555]" />
                )}
                <span>
                  {verifyQuery.data.valid
                    ? `Global HMAC Hash Chain Verified (${verifyQuery.data.checked_count} entries)`
                    : `Chain Verification Failed at sequence #${verifyQuery.data.first_broken_sequence}`}
                </span>
              </div>
              <Link to="/admin" className="text-xs font-semibold underline">
                Admin Chain Inspector
              </Link>
            </div>
          ) : null}

          {/* Filter Bar */}
          <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
            <CardContent className="space-y-3 pt-4">
              <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[#69758A]" />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter by actor email, action, filename, IP, or request ID..."
                    aria-label="Filter audit logs"
                    className="pl-9"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Category filter"
                    value={category}
                    onChange={(e) => setCategory(e.target.value as CategoryFilter)}
                    className="h-9 rounded-lg border border-[#DCE3F0] bg-white px-3 text-xs font-medium text-[#18243A]"
                  >
                    <option value="all">All Categories</option>
                    <option value="auth">Authentication</option>
                    <option value="documents">Document Events</option>
                    <option value="sharing">Sharing & Revocation</option>
                    <option value="denied">Denied / Failed Only</option>
                  </select>

                  <select
                    aria-label="Outcome filter"
                    value={outcomeFilter}
                    onChange={(e) =>
                      setOutcomeFilter(e.target.value as 'all' | 'SUCCESS' | 'DENIED' | 'FAILURE')
                    }
                    className="h-9 rounded-lg border border-[#DCE3F0] bg-white px-3 text-xs font-medium text-[#18243A]"
                  >
                    <option value="all">All Outcomes</option>
                    <option value="SUCCESS">SUCCESS</option>
                    <option value="DENIED">DENIED</option>
                    <option value="FAILURE">FAILURE</option>
                  </select>

                  <Input
                    type="date"
                    aria-label="From date"
                    value={fromDate}
                    onChange={(e) => setFromDate(e.target.value)}
                    className="h-9 w-36 text-xs"
                  />
                  <Input
                    type="date"
                    aria-label="To date"
                    value={toDate}
                    onChange={(e) => setToDate(e.target.value)}
                    className="h-9 w-36 text-xs"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#EDF1F8] pt-3">
                <p className="text-xs text-[#69758A]">
                  Showing <strong className="text-[#18243A]">{filteredItems.length}</strong> matching event(s)
                </p>
                <PillTabs
                  activeId={viewMode}
                  onChange={(id) => setViewMode(id as 'table' | 'timeline')}
                  tabs={[
                    { id: 'table', label: 'Ledger Table' },
                    { id: 'timeline', label: 'Access Timeline' },
                  ]}
                />
              </div>
            </CardContent>
          </Card>

          {viewMode === 'timeline' ? (
            <Card className="rounded-2xl border-[#DCE3F0] bg-white p-6 shadow-xs">
              <AccessTimeline entries={filteredItems} emptyMessage="No events match current filters." />
            </Card>
          ) : (
            <div className="overflow-hidden rounded-2xl border border-[#DCE3F0] bg-white shadow-xs">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader className="bg-[#F5F7FB]">
                    <TableRow>
                      <TableHead>Actor & Seq</TableHead>
                      <TableHead>Action & Result</TableHead>
                      <TableHead>Document</TableHead>
                      <TableHead>Timestamp</TableHead>
                      <TableHead>Chain Proof</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredItems.map((entry) => (
                      <TableRow key={entry.id}>
                        <TableCell>
                          <p className="text-sm font-medium text-[#18243A]">
                            {entry.actor_email ?? 'Anonymous / System'}
                          </p>
                          <p className="font-mono text-[11px] text-[#69758A]">
                            #{entry.sequence_number} {entry.ip_address ? `• ${entry.ip_address}` : ''}
                          </p>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-semibold text-[#18243A]">
                              {entry.action}
                            </span>
                            <StatusBadge tone={entry.outcome === 'SUCCESS' ? 'success' : 'danger'}>
                              {entry.outcome}
                            </StatusBadge>
                          </div>
                        </TableCell>
                        <TableCell className="text-xs text-[#69758A]">
                          {entry.document_filename ?? entry.document_id ?? '—'}
                        </TableCell>
                        <TableCell className="text-xs text-[#69758A]">
                          {formatDateTime(entry.timestamp)}
                        </TableCell>
                        <TableCell>
                          <StatusBadge tone={user?.role === 'admin' && verifyQuery.data?.valid ? 'success' : 'royal'}>
                            {user?.role === 'admin' && verifyQuery.data?.valid ? 'HMAC Verified' : 'HMAC Chained'}
                          </StatusBadge>
                          <p className="mt-1 font-mono text-[11px] text-[#69758A]">
                            {entry.entry_hash.slice(0, 14)}…
                          </p>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}
        </div>
      )}
    </AppLayout>
  )
}
