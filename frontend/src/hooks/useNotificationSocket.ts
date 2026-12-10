import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import type { NotificationItem } from '@/types/api'
import { getTabToken } from '@/utils/tabSession'

function resolveNotificationWsUrl(): string {
  const configured = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim()
  if (configured && /^https?:\/\//i.test(configured)) {
    const url = new URL(configured)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    url.pathname = '/api/notifications/ws'
    url.search = ''
    return url.toString()
  }
  const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${wsProto}//${window.location.host}/api/notifications/ws`
}

/**
 * Maintain an authenticated per-user WebSocket connection while the tab is signed in.
 * Invalidation updates NotificationBell & SharedWithMe immediately without manual reload.
 */
export function useNotificationSocket(): void {
  const { isAuthenticated, user } = useAuth()
  const { pushToast } = useToast()
  const queryClient = useQueryClient()

  useEffect(() => {
    const tabToken = getTabToken()
    if (!isAuthenticated || !user || !tabToken || typeof WebSocket === 'undefined') {
      return
    }

    let disposed = false
    let ws: WebSocket | null = null
    let reconnectTimer: number | undefined

    const connect = () => {
      if (disposed) return
      const currentTabToken = getTabToken()
      if (!currentTabToken) return

      try {
        ws = new WebSocket(resolveNotificationWsUrl())
      } catch {
        return
      }

      ws.addEventListener('open', () => {
        ws?.send(JSON.stringify({ type: 'auth', tab_token: currentTabToken }))
      })

      ws.addEventListener('message', (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as {
            type?: string
            notification?: NotificationItem
          }
          if (msg.type === 'NOTIFICATION_CREATED' && msg.notification) {
            void queryClient.invalidateQueries({ queryKey: ['notifications'] })
            void queryClient.invalidateQueries({ queryKey: ['documents', 'shared-with-me'] })
            pushToast({
              title: msg.notification.title,
              description: `${msg.notification.sender_name} shared ${msg.notification.document_filename}`,
              variant: 'info',
            })
          }
        } catch {
          // Ignore malformed keepalive frames.
        }
      })

      ws.addEventListener('close', (event) => {
        if (disposed || event.code === 1008) return
        reconnectTimer = window.setTimeout(connect, 5000)
      })
    }

    connect()

    return () => {
      disposed = true
      if (reconnectTimer !== undefined) {
        window.clearTimeout(reconnectTimer)
      }
      ws?.close()
    }
  }, [isAuthenticated, user, queryClient, pushToast])
}
