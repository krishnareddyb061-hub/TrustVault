export interface ApiErrorDetail {
  code: string
  message: string
  request_id?: string | null
}

export interface ApiErrorEnvelope {
  error: ApiErrorDetail
}

export interface AuthUser {
  id: string
  name: string
  email: string
  role: 'user' | 'admin'
  mfa_enabled?: boolean
  is_active: boolean
  created_at: string
}

export interface AuthSession {
  id: string
  created_at: string
  last_seen_at: string
  expires_at: string
}

export interface RegisterResponse {
  user: AuthUser
}

export interface LoginResponse {
  user: AuthUser
  session: AuthSession
  csrf_token: string
  tab_token: string
}

export interface MeResponse {
  user: AuthUser
  session: AuthSession
}

export type AccessLevel = 'owner' | 'download' | 'download_only' | 'view' | 'admin'
export type SharePermission = 'view' | 'download' | 'download_only'

export interface DocumentPermissions {
  document_id: string
  access_level: AccessLevel
  can_view: boolean
  can_download: boolean
  can_print: boolean
  can_copy: boolean
}

export interface DocumentItem {
  id: string
  owner_id: string
  title: string | null
  original_filename: string
  mime_type: string
  file_size: number
  checksum_sha256: string
  access_level: AccessLevel
  active_share_count: number
  created_at: string
  updated_at: string
}

export interface OwnedDocumentsResponse {
  items: DocumentItem[]
  total: number
}

export interface ShareRecipientInfo {
  id: string
  name: string
  email: string
}

export interface DocumentShareItem {
  id: string
  document_id: string
  owner_id: string
  recipient: ShareRecipientInfo
  permission: SharePermission
  can_view?: boolean
  can_download?: boolean
  can_print?: boolean
  can_copy?: boolean
  is_active: boolean
  expires_at: string | null
  created_at: string
  revoked_at: string | null
}

export interface DocumentSharesListResponse {
  items: DocumentShareItem[]
  total: number
}

export interface SharedWithMeItem {
  share_id: string
  document_id: string
  owner_id: string
  owner_name: string
  owner_email: string
  title: string | null
  original_filename: string
  mime_type: string
  file_size: number
  checksum_sha256: string
  permission: SharePermission
  can_view?: boolean
  can_download?: boolean
  can_print?: boolean
  can_copy?: boolean
  status: 'active' | 'expired' | 'revoked'
  is_unread: boolean
  notification_id: string | null
  shared_at: string
  expires_at: string | null
}

export interface NotificationItem {
  id: string
  recipient_id: string
  sender_id: string
  sender_name: string
  sender_email: string
  document_id: string
  document_title: string | null
  document_filename: string
  share_id: string
  notification_type: 'document_shared'
  title: string
  message: string
  permission: SharePermission
  share_status: 'active' | 'expired' | 'revoked' | 'deleted'
  is_read: boolean
  created_at: string
  read_at: string | null
}

export interface NotificationListResponse {
  items: NotificationItem[]
  total: number
  unread_count: number
  limit: number
  offset: number
}

export interface UnreadCountResponse {
  unread_count: number
}

export interface SharedWithMeListResponse {
  items: SharedWithMeItem[]
  total: number
}

export interface AuditLogEntry {
  id: string
  sequence_number: number
  actor_id: string | null
  actor_email: string | null
  action: string
  document_id: string | null
  document_filename: string | null
  resource_type: string
  resource_id: string | null
  outcome: 'SUCCESS' | 'DENIED' | 'FAILURE'
  ip_address: string | null
  request_id: string | null
  timestamp: string
  metadata: Record<string, unknown>
  previous_hash: string
  entry_hash: string
}

export interface DocumentAuditListResponse {
  document_id: string
  items: AuditLogEntry[]
  total: number
  limit: number
  offset: number
}

export interface AuditFeedResponse {
  items: AuditLogEntry[]
  total: number
  limit: number
  offset: number
}

export interface AuditAnchor {
  sequence_number: number
  entry_hash: string
  timestamp: string
}

export interface AuditChainVerifyResponse {
  valid: boolean
  checked_count: number
  first_broken_sequence: number | null
  reason: string | null
  latest_anchor: AuditAnchor | null
}

export interface AdminSummaryResponse {
  total_users: number
  active_users: number
  total_documents: number
  active_shares: number
  total_audit_events: number
  chain_verification: AuditChainVerifyResponse
}
