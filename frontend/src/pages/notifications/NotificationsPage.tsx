import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bell, Check, CheckCheck, ExternalLink, Trash2 } from 'lucide-react'
import { AppLayout } from '@/components/AppLayout'
import { StatusBadge } from '@/components/common/StatusBadge'
import { EmptyState } from '@/components/EmptyState'
import { ErrorState } from '@/components/ErrorState'
import { TableSkeleton } from '@/components/TableSkeleton'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { PillTabs } from '@/components/ui/tabs'
import { useToast } from '@/context/ToastContext'
import { extractApiError, notificationsApi } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import type { NotificationItem } from '@/types/api'

export function NotificationsPage() {
  const { pushToast } = useToast()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [filter, setFilter] = useState<'all' | 'unread'>('all')

  const listQuery = useQuery({
    queryKey: ['notifications', 'page', filter],
    queryFn: () => notificationsApi.list(100, 0, filter === 'unread'),
  })

  const markReadMutation = useMutation({
    mutationFn: (id: string) => notificationsApi.markRead(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] })
      void queryClient.invalidateQueries({ queryKey: ['documents', 'shared-with-me'] })
    },
    onError: (err) => {
      pushToast({
        title: 'Could not mark read',
        description: extractApiError(err).message,
        variant: 'error',
      })
    },
  })

  const markAllMutation = useMutation({
    mutationFn: () => notificationsApi.markAllRead(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] })
      void queryClient.invalidateQueries({ queryKey: ['documents', 'shared-with-me'] })
      pushToast({ title: 'All notifications marked as read', variant: 'success' })
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => notificationsApi.remove(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] })
      pushToast({ title: 'Notification removed', variant: 'info' })
    },
    onError: (err) => {
      pushToast({
        title: 'Delete failed',
        description: extractApiError(err).message,
        variant: 'error',
      })
    },
  })

  const items = listQuery.data?.items ?? []
  const unreadCount = listQuery.data?.unread_count ?? 0

  const handleOpen = (item: NotificationItem) => {
    if (!item.is_read) {
      markReadMutation.mutate(item.id)
    }
    navigate(`/documents/${item.document_id}`)
  }

  return (
    <AppLayout
      title="Notifications"
      subtitle="Document sharing alerts delivered only for documents explicitly shared with your account."
      actions={
        <Button
          type="button"
          variant="outline"
          disabled={unreadCount === 0 || markAllMutation.isPending}
          onClick={() => markAllMutation.mutate()}
          className="rounded-xl"
        >
          <CheckCheck className="mr-2 size-4" />
          Mark all as read ({unreadCount})
        </Button>
      }
    >
      {listQuery.error ? (
        <ErrorState error={listQuery.error} onRetry={() => void listQuery.refetch()} />
      ) : listQuery.isLoading ? (
        <TableSkeleton rows={5} columns={3} />
      ) : (
        <div className="space-y-4">
          <PillTabs
            activeId={filter}
            onChange={(id) => setFilter(id as 'all' | 'unread')}
            tabs={[
              { id: 'all', label: 'All Notifications', badge: listQuery.data?.total ?? 0 },
              { id: 'unread', label: 'Unread Only', badge: unreadCount },
            ]}
          />

          {items.length === 0 ? (
            <EmptyState
              icon={Bell}
              title={filter === 'unread' ? 'No unread notifications' : 'No notifications yet'}
              description="When another TrustVault user shares a document with you, a persistent notification appears here."
            />
          ) : (
            <div className="space-y-3">
              {items.map((item) => {
                const isUnread = !item.is_read
                return (
                  <Card
                    key={item.id}
                    className={`rounded-2xl border shadow-xs ${
                      isUnread
                        ? 'border-[#F2A93B]/60 bg-[#FEF6E7]/45'
                        : 'border-[#DCE3F0] bg-white'
                    }`}
                  >
                    <CardContent className="flex flex-col justify-between gap-4 pt-5 sm:flex-row sm:items-center">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {isUnread ? (
                            <span className="inline-block size-2.5 rounded-full bg-amber-400" />
                          ) : null}
                          <p className="text-sm font-semibold text-[#18243A]">{item.title}</p>
                          <StatusBadge tone={item.permission === 'download' ? 'success' : 'royal'}>
                            {item.permission === 'download' ? 'Download' : 'View Only'}
                          </StatusBadge>
                          <StatusBadge
                            tone={
                              item.share_status === 'active'
                                ? 'success'
                                : item.share_status === 'expired'
                                  ? 'warning'
                                  : 'danger'
                            }
                          >
                            {item.share_status}
                          </StatusBadge>
                        </div>

                        <p className="text-sm text-[#18243A]">
                          <span className="font-medium">{item.sender_name}</span> shared{' '}
                          <span className="font-semibold">{item.document_filename}</span> with you.
                        </p>
                        <p className="text-xs text-[#69758A]">
                          Shared on: {formatDateTime(item.created_at)}
                          {item.read_at ? ` • Read on: ${formatDateTime(item.read_at)}` : ''}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => handleOpen(item)}
                          className="rounded-xl bg-[#3157D5] text-white hover:bg-[#2748B5]"
                        >
                          <ExternalLink className="mr-1.5 size-3.5" />
                          Open Document
                        </Button>
                        {isUnread ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => markReadMutation.mutate(item.id)}
                            className="rounded-xl"
                          >
                            <Check className="mr-1.5 size-3.5" />
                            Mark as Read
                          </Button>
                        ) : null}
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          aria-label="Delete notification"
                          onClick={() => deleteMutation.mutate(item.id)}
                          className="rounded-xl border-[#DC4555]/30 text-[#DC4555] hover:bg-[#FEEBEE]"
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                )
              })}
            </div>
          )}
        </div>
      )}
    </AppLayout>
  )
}
