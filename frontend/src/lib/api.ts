import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios'
import {
  clearTabToken,
  getTabCsrfToken,
  getTabToken,
  setTabCsrfToken,
  setTabToken,
} from '@/utils/tabSession'
import type {
  AdminSummaryResponse,
  ApiErrorEnvelope,
  AuditChainVerifyResponse,
  AuditFeedResponse,
  DocumentAuditListResponse,
  DocumentItem,
  DocumentShareItem,
  DocumentSharesListResponse,
  LoginResponse,
  MeResponse,
  NotificationItem,
  NotificationListResponse,
  OwnedDocumentsResponse,
  RegisterResponse,
  SharedWithMeListResponse,
  SharePermission,
  UnreadCountResponse,
} from '@/types/api'

const configuredBase = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim() ?? ''
// Normalize away trailing /api or /api/v1 when using root-relative /api/* backend routes in dev proxy
const normalizedBase = configuredBase.endsWith('/api/v1')
  ? configuredBase.slice(0, -7)
  : configuredBase.endsWith('/api')
    ? configuredBase.slice(0, -4)
    : configuredBase

export const apiClient = axios.create({
  baseURL: normalizedBase,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
})

function readCookie(name: string): string | null {
  const cookies = document.cookie ? document.cookie.split('; ') : []
  for (const entry of cookies) {
    const idx = entry.indexOf('=')
    if (idx === -1) continue
    const key = decodeURIComponent(entry.slice(0, idx))
    if (key === name) {
      return decodeURIComponent(entry.slice(idx + 1))
    }
  }
  return null
}

const MUTATING_METHODS = new Set(['post', 'patch', 'put', 'delete'])

apiClient.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  const method = (config.method ?? 'get').toLowerCase()
  if (MUTATING_METHODS.has(method)) {
    const csrfToken = getTabCsrfToken() ?? readCookie('tv_csrf')
    if (csrfToken && !config.headers.has('X-CSRF-Token')) {
      config.headers.set('X-CSRF-Token', csrfToken)
    }
  }
  const tabToken = getTabToken()
  if (tabToken && !config.headers.has('X-Tab-Session')) {
    config.headers.set('X-Tab-Session', tabToken)
  }
  return config
})

type SessionExpiredListener = (message: string) => void
let sessionExpiredListener: SessionExpiredListener | null = null

export function registerSessionExpiredHandler(listener: SessionExpiredListener | null): void {
  sessionExpiredListener = listener
}

apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error instanceof AxiosError && error.response?.status === 401) {
      const reqUrl = String(error.config?.url ?? '')
      const isAuthMutation =
        reqUrl.includes('/api/auth/login') || reqUrl.includes('/api/auth/register')
      const hadTabSession = Boolean(getTabToken())
      if (!isAuthMutation && hadTabSession) {
        clearTabToken()
        const serverMsg = (error.response.data as Partial<ApiErrorEnvelope> | undefined)?.error
          ?.message
        const message =
          serverMsg && serverMsg.toLowerCase().includes('expired')
            ? 'Your session has expired. Please log in again.'
            : serverMsg || 'Your session has expired. Please log in again.'
        sessionExpiredListener?.(message)
      }
    }
    return Promise.reject(error)
  },
)

export interface ParsedApiError {
  status: number | null
  code: string
  message: string
  requestId: string | null
}

export function extractApiError(error: unknown): ParsedApiError {
  if (error instanceof AxiosError) {
    const status = error.response?.status ?? null
    const data = error.response?.data as Partial<ApiErrorEnvelope> | undefined
    if (data?.error) {
      return {
        status,
        code: data.error.code ?? 'API_ERROR',
        message: data.error.message ?? error.message,
        requestId: data.error.request_id ?? null,
      }
    }
    return {
      status,
      code: 'NETWORK_ERROR',
      message: error.message || 'Request failed.',
      requestId: null,
    }
  }
  if (error instanceof Error) {
    return { status: null, code: 'CLIENT_ERROR', message: error.message, requestId: null }
  }
  return { status: null, code: 'UNKNOWN_ERROR', message: 'An unexpected error occurred.', requestId: null }
}

export function buildApiUrl(path: string): string {
  return `${normalizedBase}${path}`
}

export const authApi = {
  async csrf(): Promise<string> {
    const res = await apiClient.get<{ csrf_token: string }>('/api/auth/csrf')
    return res.data.csrf_token
  },
  async register(payload: { name: string; email: string; password: string }): Promise<RegisterResponse> {
    const res = await apiClient.post<RegisterResponse>('/api/auth/register', payload)
    return res.data
  },
  async login(payload: { email: string; password: string }): Promise<LoginResponse> {
    const res = await apiClient.post<LoginResponse>('/api/auth/login', payload)
    setTabToken(res.data.tab_token)
    setTabCsrfToken(res.data.csrf_token)
    return res.data
  },
  async logout(): Promise<void> {
    try {
      if (!getTabCsrfToken() && !readCookie('tv_csrf')) {
        await authApi.csrf()
      }
      await apiClient.post('/api/auth/logout')
    } finally {
      clearTabToken()
    }
  },
  sendTabCloseKeepalive(): void {
    const tabToken = getTabToken()
    const csrfToken = getTabCsrfToken() ?? readCookie('tv_csrf')
    if (!tabToken || !csrfToken) return
    try {
      void fetch(buildApiUrl('/api/auth/tab-close'), {
        method: 'POST',
        keepalive: true,
        credentials: 'include',
        headers: {
          'X-Tab-Session': tabToken,
          'X-CSRF-Token': csrfToken,
        },
      })
    } catch {
      // Best-effort tab close signal; server TTL handles abrupt crashes.
    }
  },
  async me(): Promise<MeResponse> {
    const res = await apiClient.get<MeResponse>('/api/auth/me')
    return res.data
  },
  async changePassword(payload: {
    current_password: string
    new_password: string
  }): Promise<{ message: string; revoked_sessions: number }> {
    const res = await apiClient.post<{ message: string; revoked_sessions: number }>(
      '/api/auth/change-password',
      payload,
    )
    return res.data
  },
  async mfaEnroll(): Promise<{ secret: string; provisioning_uri: string }> {
    const res = await apiClient.post<{ secret: string; provisioning_uri: string }>(
      '/api/auth/mfa/enroll',
    )
    return res.data
  },
  async mfaVerify(code: string): Promise<{ message: string; mfa_enabled: boolean }> {
    const res = await apiClient.post<{ message: string; mfa_enabled: boolean }>(
      '/api/auth/mfa/verify',
      { code },
    )
    return res.data
  },
  async listSessions(): Promise<{
    items: import('@/types/api').AuthSession[]
    current_session_id: string
  }> {
    const res = await apiClient.get<{
      items: import('@/types/api').AuthSession[]
      current_session_id: string
    }>('/api/auth/sessions')
    return res.data
  },
  async revokeSession(sessionId: string): Promise<{ message: string }> {
    const res = await apiClient.delete<{ message: string }>(`/api/auth/sessions/${sessionId}`)
    return res.data
  },
  async getPreferences(): Promise<{
    security_alerts: boolean
    share_notifications: boolean
    hide_email_in_audits: boolean
    require_mfa_for_external_shares: boolean
  }> {
    const res = await apiClient.get<{
      security_alerts: boolean
      share_notifications: boolean
      hide_email_in_audits: boolean
      require_mfa_for_external_shares: boolean
    }>('/api/users/me/preferences')
    return res.data
  },
  async updatePreferences(payload: {
    security_alerts?: boolean
    share_notifications?: boolean
    hide_email_in_audits?: boolean
    require_mfa_for_external_shares?: boolean
  }): Promise<{
    security_alerts: boolean
    share_notifications: boolean
    hide_email_in_audits: boolean
    require_mfa_for_external_shares: boolean
  }> {
    const res = await apiClient.patch<{
      security_alerts: boolean
      share_notifications: boolean
      hide_email_in_audits: boolean
      require_mfa_for_external_shares: boolean
    }>('/api/users/me/preferences', payload)
    return res.data
  },
}

export const documentsApi = {
  async listOwned(): Promise<OwnedDocumentsResponse> {
    const res = await apiClient.get<OwnedDocumentsResponse>('/api/documents/owned')
    return res.data
  },
  async listSharedWithMe(includeInactive = false): Promise<SharedWithMeListResponse> {
    const res = await apiClient.get<SharedWithMeListResponse>('/api/shared-with-me', {
      params: { include_inactive: includeInactive },
    })
    return res.data
  },
  async getMetadata(documentId: string): Promise<DocumentItem> {
    const res = await apiClient.get<DocumentItem>(`/api/documents/${documentId}/metadata`)
    return res.data
  },
  async getPermissions(documentId: string): Promise<import('@/types/api').DocumentPermissions> {
    const res = await apiClient.get<import('@/types/api').DocumentPermissions>(
      `/api/documents/${documentId}/permissions`,
    )
    return res.data
  },
  async upload(file: File, title?: string): Promise<DocumentItem> {
    const formData = new FormData()
    formData.append('file', file)
    if (title?.trim()) {
      formData.append('title', title.trim())
    }
    const res = await apiClient.post<DocumentItem>('/api/documents/upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
    return res.data
  },
  async deleteDocument(documentId: string): Promise<void> {
    await apiClient.delete(`/api/documents/${documentId}`)
  },
  async fetchViewBlob(documentId: string): Promise<{ blob: Blob; contentType: string }> {
    const res = await apiClient.get<Blob>(`/api/documents/${documentId}/preview`, {
      responseType: 'blob',
    })
    const rawContentType = res.headers['content-type']
    return {
      blob: res.data,
      contentType:
        typeof rawContentType === 'string'
          ? rawContentType
          : res.data.type || 'application/octet-stream',
    }
  },
  async downloadDocument(documentId: string, filename: string): Promise<void> {
    const res = await apiClient.get<Blob>(`/api/documents/${documentId}/download`, {
      responseType: 'blob',
    })
    const url = URL.createObjectURL(res.data)
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
  },
}

export const sharesApi = {
  async listForDocument(documentId: string): Promise<DocumentSharesListResponse> {
    const res = await apiClient.get<DocumentSharesListResponse>(`/api/documents/${documentId}/shares`)
    return res.data
  },
  async createShare(
    documentId: string,
    payload: {
      recipient_email: string
      permission?: SharePermission
      can_view?: boolean
      can_download?: boolean
      can_print?: boolean
      can_copy?: boolean
      expires_at?: string | null
    },
  ): Promise<DocumentShareItem> {
    const res = await apiClient.post<DocumentShareItem>(`/api/documents/${documentId}/share`, payload)
    return res.data
  },
  async updatePermission(
    documentId: string,
    shareId: string,
    permission: SharePermission,
  ): Promise<DocumentShareItem> {
    const res = await apiClient.patch<DocumentShareItem>(
      `/api/documents/${documentId}/shares/${shareId}`,
      { permission },
    )
    return res.data
  },
  async revokeShare(documentId: string, shareId: string): Promise<void> {
    await apiClient.delete(`/api/documents/${documentId}/shares/${shareId}`)
  },
}

export const auditApi = {
  async getMyFeed(limit = 50, offset = 0): Promise<AuditFeedResponse> {
    const res = await apiClient.get<AuditFeedResponse>('/api/audit/me', {
      params: { limit, offset },
    })
    return res.data
  },
  async getDocumentAudit(documentId: string, limit = 50, offset = 0): Promise<DocumentAuditListResponse> {
    const res = await apiClient.get<DocumentAuditListResponse>(`/api/audit/documents/${documentId}`, {
      params: { limit, offset },
    })
    return res.data
  },
  async getRecentGlobal(limit = 50, offset = 0): Promise<AuditFeedResponse> {
    const res = await apiClient.get<AuditFeedResponse>('/api/audit/recent', {
      params: { limit, offset },
    })
    return res.data
  },
  async verifyChain(): Promise<AuditChainVerifyResponse> {
    const res = await apiClient.get<AuditChainVerifyResponse>('/api/audit/verify')
    return res.data
  },
  async getAdminSummary(): Promise<AdminSummaryResponse> {
    const res = await apiClient.get<AdminSummaryResponse>('/api/audit/admin/summary')
    return res.data
  },
}

export const notificationsApi = {
  async list(limit = 20, offset = 0, unreadOnly = false): Promise<NotificationListResponse> {
    const res = await apiClient.get<NotificationListResponse>('/api/notifications', {
      params: { limit, offset, unread_only: unreadOnly },
    })
    return res.data
  },
  async getUnreadCount(): Promise<UnreadCountResponse> {
    const res = await apiClient.get<UnreadCountResponse>('/api/notifications/unread-count')
    return res.data
  },
  async markRead(notificationId: string): Promise<NotificationItem> {
    const res = await apiClient.patch<NotificationItem>(
      `/api/notifications/${notificationId}/read`,
    )
    return res.data
  },
  async markAllRead(): Promise<{ marked_read: number }> {
    const res = await apiClient.patch<{ marked_read: number }>('/api/notifications/read-all')
    return res.data
  },
  async remove(notificationId: string): Promise<void> {
    await apiClient.delete(`/api/notifications/${notificationId}`)
  },
}
