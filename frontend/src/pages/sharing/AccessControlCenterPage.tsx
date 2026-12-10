import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, KeyRound, Lock, ShieldCheck, Users } from 'lucide-react'
import { AppLayout } from '@/components/AppLayout'
import { PendingApiNotice } from '@/components/common/PendingApiNotice'
import { StatusBadge } from '@/components/common/StatusBadge'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { ErrorState } from '@/components/ErrorState'
import { TableSkeleton } from '@/components/TableSkeleton'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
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
import { documentsApi, extractApiError, sharesApi } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import type { DocumentItem, DocumentShareItem } from '@/types/api'
import { formatCountdown } from '@/utils/security'

type AcTab = 'matrix' | 'roles' | 'requests'

export function AccessControlCenterPage() {
  const { pushToast } = useToast()
  const queryClient = useQueryClient()
  const [tab, setTab] = useState<AcTab>('matrix')
  const [revokeItem, setRevokeItem] = useState<{ doc: DocumentItem; share: DocumentShareItem } | null>(
    null,
  )

  const ownedQuery = useQuery({
    queryKey: ['documents', 'owned'],
    queryFn: documentsApi.listOwned,
  })

  const sharedDocs = useMemo(
    () => (ownedQuery.data?.items ?? []).filter((d) => d.active_share_count > 0),
    [ownedQuery.data?.items],
  )

  const shareQueries = useQueries({
    queries: sharedDocs.map((doc) => ({
      queryKey: ['documents', 'shares', doc.id],
      queryFn: () => sharesApi.listForDocument(doc.id),
    })),
  })

  const matrixRows = useMemo(() => {
    const out: { doc: DocumentItem; share: DocumentShareItem }[] = []
    sharedDocs.forEach((doc, idx) => {
      const shares = shareQueries[idx]?.data?.items ?? []
      for (const share of shares) {
        out.push({ doc, share })
      }
    })
    return out
  }, [sharedDocs, shareQueries])

  const updatePermMutation = useMutation({
    mutationFn: ({ docId, shareId, next }: { docId: string; shareId: string; next: 'view' | 'download' }) =>
      sharesApi.updatePermission(docId, shareId, next),
    onSuccess: (updated) => {
      pushToast({
        title: 'Matrix permission updated',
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
      pushToast({ title: 'Share access revoked immediately', variant: 'success' })
      setRevokeItem(null)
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

  return (
    <AppLayout
      title="Access Control Center"
      subtitle="Unified permission matrix, RBAC guardrails, and recipient governance enforced on the backend."
      actions={
        <Link to="/share">
          <Button className="rounded-xl bg-[#3157D5] text-white hover:bg-[#2748B5]">
            <KeyRound className="mr-2 size-4" />
            Grant New Permission
          </Button>
        </Link>
      }
    >
      {ownedQuery.error ? (
        <ErrorState error={ownedQuery.error} onRetry={() => void ownedQuery.refetch()} />
      ) : ownedQuery.isLoading ? (
        <TableSkeleton rows={5} columns={5} />
      ) : (
        <div className="space-y-6">
          <PillTabs
            activeId={tab}
            onChange={(id) => setTab(id as AcTab)}
            tabs={[
              { id: 'matrix', label: 'Permission Matrix', badge: matrixRows.length },
              { id: 'roles', label: 'Role-Based Policies' },
              { id: 'requests', label: 'Access Requests' },
            ]}
          />

          {tab === 'matrix' ? (
            <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
              <CardHeader>
                <CardTitle className="text-base font-semibold text-[#18243A]">
                  Live Document-Recipient Permission Matrix
                </CardTitle>
                <CardDescription>
                  Every cell toggles or revokes real PostgreSQL `document_shares` grants immediately.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {matrixRows.length === 0 ? (
                  <p className="py-8 text-center text-sm text-[#69758A]">
                    No active share permissions across your owned documents.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader className="bg-[#F5F7FB]">
                        <TableRow>
                          <TableHead>Document</TableHead>
                          <TableHead>Recipient</TableHead>
                          <TableHead>Can View</TableHead>
                          <TableHead>Can Download</TableHead>
                          <TableHead>Can Reshare</TableHead>
                          <TableHead>Expiry</TableHead>
                          <TableHead className="text-right">Controls</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {matrixRows.map(({ doc, share }) => (
                          <TableRow key={share.id}>
                            <TableCell>
                              <Link
                                to={`/documents/${doc.id}`}
                                className="font-semibold text-[#18243A] hover:text-[#3157D5] hover:underline"
                              >
                                {doc.title || doc.original_filename}
                              </Link>
                              <p className="text-xs text-[#69758A]">{formatDateTime(share.created_at)}</p>
                            </TableCell>
                            <TableCell>
                              <p className="font-medium text-[#18243A]">{share.recipient.name}</p>
                              <p className="text-xs text-[#69758A]">{share.recipient.email}</p>
                            </TableCell>
                            <TableCell>
                              <StatusBadge tone="success">Allowed</StatusBadge>
                            </TableCell>
                            <TableCell>
                              {share.permission === 'download' ? (
                                <StatusBadge tone="success">Allowed</StatusBadge>
                              ) : (
                                <StatusBadge tone="danger">Blocked (403)</StatusBadge>
                              )}
                            </TableCell>
                            <TableCell>
                              <StatusBadge tone="neutral">Denied</StatusBadge>
                            </TableCell>
                            <TableCell className="text-xs text-[#69758A]">
                              {formatCountdown(share.expires_at)}
                            </TableCell>
                            <TableCell className="text-right">
                              <div className="flex justify-end gap-1.5">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() =>
                                    updatePermMutation.mutate({
                                      docId: doc.id,
                                      shareId: share.id,
                                      next: share.permission === 'view' ? 'download' : 'view',
                                    })
                                  }
                                >
                                  {share.permission === 'view' ? 'Upgrade to Download' : 'Restrict to View'}
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="text-[#B42334] hover:bg-[#FEEBEE]"
                                  onClick={() => setRevokeItem({ doc, share })}
                                >
                                  <Ban className="size-3.5" />
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardContent>
            </Card>
          ) : null}

          {tab === 'roles' ? (
            <div className="grid gap-4 md:grid-cols-3">
              {[
                {
                  icon: ShieldCheck,
                  role: 'Document Owner',
                  summary: 'Full view, download, share, permission change, revoke, delete, and document audit log rights.',
                },
                {
                  icon: Users,
                  role: 'Authorized Recipient',
                  summary: 'Strictly scoped to active grant (`view` or `download`). Cannot reshare, revoke, delete, or read owner audit trails.',
                },
                {
                  icon: Lock,
                  role: 'Platform Admin',
                  summary: 'Can inspect global audit summaries, verify HMAC chain integrity, and perform audited oversight per admin policy.',
                },
              ].map((item) => {
                const Icon = item.icon
                return (
                  <Card key={item.role} className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
                    <CardHeader>
                      <Icon className="mb-2 size-5 text-[#3157D5]" />
                      <CardTitle className="text-base font-semibold">{item.role}</CardTitle>
                    </CardHeader>
                    <CardContent className="text-xs leading-relaxed text-[#69758A]">
                      {item.summary}
                    </CardContent>
                  </Card>
                )
              })}
            </div>
          ) : null}

          {tab === 'requests' ? (
            <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
              <CardHeader>
                <CardTitle className="text-base font-semibold">Recipient Access Requests</CardTitle>
                <CardDescription>
                  Approval/rejection inbox for recipients requesting elevated download permissions or access extensions.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <PendingApiNotice
                  title="Access Request Approval Workflow Pending Backend Endpoint"
                  endpoint="GET/POST /api/access-requests & POST /api/access-requests/{id}/decision"
                  description="Currently, document owners proactively grant permissions via POST /api/documents/{id}/share. Inbound request submission and owner approval queue await backend implementation."
                />
              </CardContent>
            </Card>
          ) : null}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(revokeItem)}
        onOpenChange={(open) => !open && setRevokeItem(null)}
        title="Revoke access from Permission Matrix?"
        description={`${revokeItem?.share.recipient.email ?? ''} loses immediate access to ${revokeItem?.doc.original_filename ?? ''}.`}
        confirmLabel="Revoke Now"
        isPending={revokeMutation.isPending}
        onConfirm={() => {
          if (revokeItem) {
            revokeMutation.mutate({ docId: revokeItem.doc.id, shareId: revokeItem.share.id })
          }
        }}
      />
    </AppLayout>
  )
}
