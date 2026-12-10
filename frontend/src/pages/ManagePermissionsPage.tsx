import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Ban, Share2, ShieldOff, Users } from 'lucide-react'
import { StatusBadge } from '@/components/common/StatusBadge'
import { formatCountdown } from '@/utils/security'
import { AppLayout } from '@/components/AppLayout'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { EmptyState } from '@/components/EmptyState'
import { ErrorState } from '@/components/ErrorState'
import { TableSkeleton } from '@/components/TableSkeleton'
import { Button } from '@/components/ui/button'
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
import type { DocumentShareItem, SharePermission } from '@/types/api'

export function ManagePermissionsPage() {
  const { documentId = '' } = useParams<{ documentId: string }>()
  const { pushToast } = useToast()
  const queryClient = useQueryClient()
  const [revokeTarget, setRevokeTarget] = useState<DocumentShareItem | null>(null)
  const [revokeAllOpen, setRevokeAllOpen] = useState(false)

  const docQuery = useQuery({
    queryKey: ['documents', 'detail', documentId],
    queryFn: () => documentsApi.getMetadata(documentId),
    enabled: Boolean(documentId),
  })

  const sharesQuery = useQuery({
    queryKey: ['documents', 'shares', documentId],
    queryFn: () => sharesApi.listForDocument(documentId),
    enabled: Boolean(documentId),
  })

  const updateMutation = useMutation({
    mutationFn: ({ shareId, permission }: { shareId: string; permission: SharePermission }) =>
      sharesApi.updatePermission(documentId, shareId, permission),
    onSuccess: (updated) => {
      pushToast({
        title: 'Permission updated',
        description: `${updated.recipient.email} now has ${updated.permission} access.`,
        variant: 'success',
      })
      void queryClient.invalidateQueries({ queryKey: ['documents', 'shares', documentId] })
    },
    onError: (err) => {
      pushToast({
        title: 'Update failed',
        description: extractApiError(err).message,
        variant: 'error',
      })
    },
  })

  const revokeMutation = useMutation({
    mutationFn: (shareId: string) => sharesApi.revokeShare(documentId, shareId),
    onSuccess: () => {
      pushToast({
        title: 'Access revoked immediately',
        description: 'Recipient can no longer view or download this document.',
        variant: 'success',
      })
      setRevokeTarget(null)
      void queryClient.invalidateQueries({ queryKey: ['documents', 'shares', documentId] })
      void queryClient.invalidateQueries({ queryKey: ['documents', 'owned'] })
    },
    onError: (err) => {
      pushToast({
        title: 'Revocation failed',
        description: extractApiError(err).message,
        variant: 'error',
      })
    },
  })

  const revokeAllDocMutation = useMutation({
    mutationFn: async () => {
      const items = sharesQuery.data?.items ?? []
      for (const s of items) {
        await sharesApi.revokeShare(documentId, s.id)
      }
    },
    onSuccess: () => {
      pushToast({
        title: 'All shares for document revoked',
        description: 'Document is private again immediately.',
        variant: 'success',
      })
      setRevokeAllOpen(false)
      void queryClient.invalidateQueries({ queryKey: ['documents', 'shares', documentId] })
      void queryClient.invalidateQueries({ queryKey: ['documents', 'owned'] })
    },
    onError: (err) => {
      pushToast({
        title: 'Bulk revoke failed',
        description: extractApiError(err).message,
        variant: 'error',
      })
    },
  })

  const anyError = docQuery.error || sharesQuery.error

  return (
    <AppLayout
      title="Instant Revocation & Permission Manager"
      subtitle={
        docQuery.data
          ? `Active access grants for "${docQuery.data.original_filename}".`
          : 'Review, modify, or immediately revoke recipient shares.'
      }
      actions={
        <div className="flex flex-wrap gap-2">
          {(sharesQuery.data?.items.length ?? 0) > 1 ? (
            <Button
              variant="outline"
              onClick={() => setRevokeAllOpen(true)}
              className="rounded-xl border-[#DC4555]/40 text-[#B42334] hover:bg-[#FEEBEE]"
            >
              <Ban className="mr-2 size-4" />
              Revoke All ({sharesQuery.data?.items.length})
            </Button>
          ) : null}
          <Link to={`/documents/${documentId}/share`}>
            <Button className="rounded-xl bg-[#3157D5] text-white hover:bg-[#2748B5]">
              <Share2 className="mr-2 size-4" />
              Add Recipient
            </Button>
          </Link>
          <Link to={`/documents/${documentId}`}>
            <Button variant="outline">
              <ArrowLeft className="mr-2 size-4" />
              Back
            </Button>
          </Link>
        </div>
      }
    >
      {anyError ? (
        <ErrorState error={anyError} />
      ) : docQuery.isLoading || sharesQuery.isLoading ? (
        <TableSkeleton rows={4} columns={4} />
      ) : !sharesQuery.data || sharesQuery.data.items.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No active shares"
          description="This document is currently private. Share it to grant view or download permissions."
          action={
            <Link to={`/documents/${documentId}/share`}>
              <Button className="bg-[#0B132B] text-white hover:bg-slate-800">Share Document</Button>
            </Link>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader className="bg-slate-50">
                <TableRow>
                  <TableHead>Recipient</TableHead>
                  <TableHead>Permission</TableHead>
                  <TableHead>Granted Date</TableHead>
                  <TableHead>Expiry</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sharesQuery.data.items.map((share) => {
                  const nextPermission: SharePermission =
                    share.permission === 'view' ? 'download' : 'view'
                  return (
                    <TableRow key={share.id}>
                      <TableCell>
                        <p className="font-medium text-slate-900">{share.recipient.name}</p>
                        <p className="text-xs text-slate-500">{share.recipient.email}</p>
                      </TableCell>
                      <TableCell>
                        <StatusBadge tone={share.permission === 'download' ? 'success' : 'warning'}>
                          {share.permission === 'download' ? 'Download' : 'View Only'}
                        </StatusBadge>
                      </TableCell>
                      <TableCell className="text-sm text-slate-600">
                        {formatDateTime(share.created_at)}
                      </TableCell>
                      <TableCell className="text-xs text-[#69758A]">
                        {formatCountdown(share.expires_at)}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={updateMutation.isPending}
                            onClick={() =>
                              updateMutation.mutate({
                                shareId: share.id,
                                permission: nextPermission,
                              })
                            }
                          >
                            Switch to {nextPermission === 'download' ? 'Download' : 'View Only'}
                          </Button>
                          <Button
                            variant="destructive"
                            size="sm"
                            onClick={() => setRevokeTarget(share)}
                          >
                            <ShieldOff className="mr-1.5 size-3.5" />
                            Revoke
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        onOpenChange={(open) => {
          if (!open) setRevokeTarget(null)
        }}
        title="Revoke document access?"
        description={`${revokeTarget?.recipient.email ?? ''} will immediately lose access to view or download this document, and any saved URLs will return 403 Forbidden.`}
        confirmLabel="Revoke Access"
        isPending={revokeMutation.isPending}
        onConfirm={() => {
          if (revokeTarget) revokeMutation.mutate(revokeTarget.id)
        }}
      />

      <ConfirmDialog
        open={revokeAllOpen}
        onOpenChange={setRevokeAllOpen}
        title="Revoke all active recipients for this document?"
        description="Every listed recipient loses access immediately, and an individual ACCESS_REVOKED audit record is logged for each share."
        confirmLabel="Revoke All Recipients"
        isPending={revokeAllDocMutation.isPending}
        onConfirm={() => revokeAllDocMutation.mutate()}
      />
    </AppLayout>
  )
}
