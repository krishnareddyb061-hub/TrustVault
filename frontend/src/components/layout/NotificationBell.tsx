import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AnimatePresence, motion } from 'motion/react'
import { Bell, Check, CheckCheck, ChevronRight, ExternalLink, FileText } from 'lucide-react'
import { StatusBadge } from '@/components/common/StatusBadge'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { extractApiError, notificationsApi } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import type { NotificationItem } from '@/types/api'

export function NotificationBell() {
  const { isAuthenticated } = useAuth()
  const { pushToast } = useToast()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  const notificationsQuery = useQuery({
    queryKey: ['notifications', 'dropdown'],
    queryFn: () => notificationsApi.list(12, 0, false),
    enabled: isAuthenticated,
    refetchInterval: 15_000,
    staleTime: 5_000,
  })

  useEffect(() => {
    if (!open) return
    const handleOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    return () => document.removeEventListener('mousedown', handleOutside)
  }, [open])

  const markReadMutation = useMutation({
    mutationFn: (id: string) => notificationsApi.markRead(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] })
      void queryClient.invalidateQueries({ queryKey: ['documents', 'shared-with-me'] })
    },
    onError: (err) => {
      pushToast({
        title: 'Failed to update notification',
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
    onError: (err) => {
      pushToast({
        title: 'Action failed',
        description: extractApiError(err).message,
        variant: 'error',
      })
    },
  })

  const items = notificationsQuery.data?.items ?? []
  const unreadCount = notificationsQuery.data?.unread_count ?? 0

  const handleOpenDocument = (item: NotificationItem) => {
    if (!item.is_read) {
      markReadMutation.mutate(item.id)
    }
    setOpen(false)
    navigate(`/documents/${item.document_id}`)
  }

  return (
    <div ref={containerRef} className="relative">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="relative rounded-xl text-[#69758A] hover:bg-[#F5F7FB] hover:text-[#18243A]"
      >
        <Bell className="size-4" />
        {unreadCount > 0 ? (
          <span
            data-testid="notification-unread-dot"
            className="absolute top-1.5 right-1.5 size-2.5 rounded-full bg-amber-400 ring-2 ring-white"
          />
        ) : null}
        {unreadCount > 1 ? (
          <span
            data-testid="notification-unread-badge"
            className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#F2A93B] px-1 text-[10px] font-bold text-[#101B35]"
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        ) : null}
      </Button>

      <AnimatePresence>
        {open ? (
          <motion.div
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: 0.16 }}
            role="dialog"
            aria-label="Notifications panel"
            className="absolute right-0 z-50 mt-2 w-88 overflow-hidden rounded-2xl border border-[#DCE3F0] bg-white shadow-xl sm:w-96"
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-[#EDF1F8] bg-[#F5F7FB]/70 px-4 py-3">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-[#18243A]">Notifications</h3>
                {unreadCount > 0 ? (
                  <StatusBadge tone="warning">{unreadCount} unread</StatusBadge>
                ) : null}
              </div>
              <button
                type="button"
                disabled={unreadCount === 0 || markAllMutation.isPending}
                onClick={() => markAllMutation.mutate()}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#3157D5] transition-opacity hover:underline disabled:cursor-not-allowed disabled:opacity-40"
              >
                <CheckCheck className="size-3.5" />
                Mark all as read
              </button>
            </div>

            {/* Body */}
            <div className="max-h-96 overflow-y-auto p-3">
              {items.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-8 text-center">
                  <Bell className="mb-2 size-8 text-[#CFD8EA]" />
                  <p className="text-sm font-medium text-[#18243A]">No notifications yet</p>
                  <p className="mt-1 max-w-xs text-xs text-[#69758A]">
                    When someone shares a confidential document with you, alerts appear here in real time.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {items.map((item) => {
                    const isUnread = !item.is_read
                    return (
                      <div
                        key={item.id}
                        className={`rounded-xl border p-3 transition-colors ${
                          isUnread
                            ? 'border-[#F2A93B]/50 bg-[#FEF6E7]/50'
                            : 'border-[#DCE3F0] bg-[#F5F7FB]/40'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2">
                            {isUnread ? (
                              <span
                                aria-label="Unread"
                                className="size-2 shrink-0 rounded-full bg-amber-400"
                              />
                            ) : (
                              <FileText className="size-3.5 shrink-0 text-[#3157D5]" />
                            )}
                            <p className="text-xs font-semibold text-[#18243A]">{item.title}</p>
                          </div>
                          {item.share_status !== 'active' ? (
                            <StatusBadge tone="danger">{item.share_status}</StatusBadge>
                          ) : null}
                        </div>

                        <p className="mt-1 text-xs font-medium text-[#18243A]">
                          {item.document_filename}
                        </p>
                        <p className="mt-0.5 text-[11px] text-[#69758A]">
                          Shared by: <span className="font-medium text-[#18243A]">{item.sender_name}</span> •{' '}
                          Permission:{' '}
                          <span className="font-semibold text-[#3157D5]">
                            {item.permission === 'download' ? 'Download' : 'View Only'}
                          </span>
                        </p>
                        <p className="mt-0.5 text-[11px] text-[#69758A]">
                          Shared on: {formatDateTime(item.created_at)}
                        </p>

                        <div className="mt-2.5 flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => handleOpenDocument(item)}
                            className="h-7 rounded-lg bg-[#3157D5] px-2.5 text-[11px] text-white hover:bg-[#2748B5]"
                          >
                            <ExternalLink className="mr-1 size-3" />
                            Open Document
                          </Button>
                          {isUnread ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={markReadMutation.isPending}
                              onClick={() => markReadMutation.mutate(item.id)}
                              className="h-7 rounded-lg border-[#DCE3F0] px-2.5 text-[11px]"
                            >
                              <Check className="mr-1 size-3" />
                              Mark as Read
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="border-t border-[#EDF1F8] bg-[#F5F7FB]/50 px-4 py-2.5 text-center">
              <Link
                to="/notifications"
                onClick={() => setOpen(false)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#3157D5] hover:underline"
              >
                View all notifications
                <ChevronRight className="size-3.5" />
              </Link>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  )
}
