import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Clock, KeyRound, Laptop, LogOut, ShieldCheck, Smartphone, UserCircle } from 'lucide-react'
import { AppLayout } from '@/components/AppLayout'
import { PendingApiNotice } from '@/components/common/PendingApiNotice'
import { StatusBadge } from '@/components/common/StatusBadge'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { PillTabs } from '@/components/ui/tabs'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { formatDateTime } from '@/lib/format'

type SettingsTab = 'profile' | 'security' | 'devices' | 'preferences'

export function SettingsPage() {
  const { user, session, logout } = useAuth()
  const { pushToast } = useToast()
  const navigate = useNavigate()
  const [tab, setTab] = useState<SettingsTab>('profile')
  const [logoutOpen, setLogoutOpen] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)

  // Local UI state for pending preference controls
  const [notifyRevocations, setNotifyRevocations] = useState(true)
  const [notifyDeniedAccess, setNotifyDeniedAccess] = useState(true)
  const [privacyHideMetadata, setPrivacyHideMetadata] = useState(false)

  const handleLogout = async () => {
    setLoggingOut(true)
    try {
      await logout()
      pushToast({ title: 'Session revoked', variant: 'info' })
      navigate('/login', { replace: true })
    } finally {
      setLoggingOut(false)
      setLogoutOpen(false)
    }
  }

  return (
    <AppLayout
      title="Account & Security Settings"
      subtitle="Identity details, server-side session telemetry, password/MFA readiness, and privacy preferences."
    >
      <div className="space-y-6">
        <PillTabs
          activeId={tab}
          onChange={(id) => setTab(id as SettingsTab)}
          tabs={[
            { id: 'profile', label: 'Profile & Active Session' },
            { id: 'security', label: 'Password & MFA' },
            { id: 'devices', label: 'Sessions & Devices' },
            { id: 'preferences', label: 'Notifications & Privacy' },
          ]}
        />

        {tab === 'profile' ? (
          <div className="grid gap-6 lg:grid-cols-2">
            <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base font-semibold text-[#18243A]">
                  <UserCircle className="size-5 text-[#101B35]" />
                  Verified Account Identity
                </CardTitle>
                <CardDescription>Derived strictly from PostgreSQL `users` via `/api/auth/me`</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <div className="flex justify-between border-b border-[#EDF1F8] pb-2">
                  <span className="text-[#69758A]">Full Name</span>
                  <span className="font-semibold text-[#18243A]">{user?.name}</span>
                </div>
                <div className="flex justify-between border-b border-[#EDF1F8] pb-2">
                  <span className="text-[#69758A]">Email</span>
                  <span className="font-semibold text-[#18243A]">{user?.email}</span>
                </div>
                <div className="flex justify-between border-b border-[#EDF1F8] pb-2">
                  <span className="text-[#69758A]">Role</span>
                  <StatusBadge tone="navy">{user?.role?.toUpperCase()}</StatusBadge>
                </div>
                <div className="flex justify-between border-b border-[#EDF1F8] pb-2">
                  <span className="text-[#69758A]">Status</span>
                  <StatusBadge tone={user?.is_active ? 'success' : 'danger'}>
                    {user?.is_active ? 'Active' : 'Inactive'}
                  </StatusBadge>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#69758A]">User UUID</span>
                  <span className="font-mono text-xs text-[#18243A]">{user?.id}</span>
                </div>
              </CardContent>
            </Card>

            <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base font-semibold text-[#18243A]">
                  <KeyRound className="size-5 text-[#3157D5]" />
                  Active Server-Side Session
                </CardTitle>
                <CardDescription>Opaque token held in `HttpOnly` cookie; hashed in DB</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <div className="flex justify-between border-b border-[#EDF1F8] pb-2">
                  <span className="text-[#69758A]">Session ID</span>
                  <span className="font-mono text-xs text-[#18243A]">{session?.id}</span>
                </div>
                <div className="flex justify-between border-b border-[#EDF1F8] pb-2">
                  <span className="text-[#69758A]">Issued At</span>
                  <span className="text-[#18243A]">{formatDateTime(session?.created_at)}</span>
                </div>
                <div className="flex justify-between border-b border-[#EDF1F8] pb-2">
                  <span className="text-[#69758A]">Last Seen</span>
                  <span className="text-[#18243A]">{formatDateTime(session?.last_seen_at)}</span>
                </div>
                <div className="flex justify-between border-b border-[#EDF1F8] pb-2">
                  <span className="inline-flex items-center gap-1 text-[#69758A]">
                    <Clock className="size-3.5" />
                    Expires At
                  </span>
                  <span className="text-[#18243A]">{formatDateTime(session?.expires_at)}</span>
                </div>
                <div className="flex items-center gap-2 rounded-xl bg-[#F5F7FB] p-3 text-xs text-[#69758A]">
                  <ShieldCheck className="size-4 shrink-0 text-[#16A36A]" />
                  <span>Protected with HttpOnly, Secure, SameSite cookies and session-bound CSRF HMAC.</span>
                </div>
                <Button variant="destructive" onClick={() => setLogoutOpen(true)} className="w-full rounded-xl">
                  <LogOut className="mr-2 size-4" />
                  Revoke Current Session (Sign Out)
                </Button>
              </CardContent>
            </Card>
          </div>
        ) : null}

        {tab === 'security' ? (
          <div className="grid gap-6 lg:grid-cols-2">
            <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
              <CardHeader>
                <CardTitle className="text-base font-semibold">Change Password</CardTitle>
                <CardDescription>Rotate your Argon2id passphrase and invalidate older sessions.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <PendingApiNotice
                  title="Password Rotation Endpoint Pending"
                  endpoint="POST /api/auth/change-password"
                  description="Requires backend endpoint to verify current Argon2id hash, persist new passphrase, and revoke prior sessions."
                />
                <div className="space-y-3 opacity-80">
                  <div className="space-y-1.5">
                    <Label htmlFor="cur-pw">Current Password</Label>
                    <Input id="cur-pw" type="password" disabled placeholder="••••••••••••" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="nxt-pw">New Password (12+ chars)</Label>
                    <Input id="nxt-pw" type="password" disabled placeholder="••••••••••••" />
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base font-semibold">
                  <Smartphone className="size-4 text-[#3157D5]" />
                  Multi-Factor Authentication (TOTP)
                </CardTitle>
                <CardDescription>Require authenticator verification on login and high-risk sharing.</CardDescription>
              </CardHeader>
              <CardContent>
                <PendingApiNotice
                  title="TOTP Enrollment Endpoint Pending"
                  endpoint="POST /api/auth/mfa/enroll & POST /api/auth/mfa/verify"
                  description="UI checkpoint route exists at /mfa; server-side TOTP secret storage and challenge verification await backend implementation."
                />
              </CardContent>
            </Card>
          </div>
        ) : null}

        {tab === 'devices' ? (
          <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <Laptop className="size-4 text-[#3157D5]" />
                Active Sessions & Device Management
              </CardTitle>
              <CardDescription>
                Current browser session ID: <code className="font-mono">{session?.id}</code>
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <PendingApiNotice
                title="Multi-Device Session Listing & Remote Revocation Pending"
                endpoint="GET /api/auth/sessions & DELETE /api/auth/sessions/{session_id}"
                description="Current backend revokes the active session on /api/auth/logout and prior cookie on /api/auth/login. Listing all active sessions across devices awaits a sessions index endpoint."
              />
            </CardContent>
          </Card>
        ) : null}

        {tab === 'preferences' ? (
          <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
            <CardHeader>
              <CardTitle className="text-base font-semibold">Notification & Privacy Preferences</CardTitle>
              <CardDescription>Configure security alert delivery and metadata visibility options.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <PendingApiNotice
                compact
                title="Preference persistence awaits backend user-settings endpoint"
                endpoint="GET / PATCH /api/users/me/preferences"
                description="Toggles reflect planned notification preferences."
              />
              <div className="space-y-3 rounded-2xl border border-[#DCE3F0] bg-[#F5F7FB] p-4">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-medium text-[#18243A]">Email on Access Revocation</p>
                    <p className="text-xs text-[#69758A]">Receive confirmation whenever a share is revoked.</p>
                  </div>
                  <Switch checked={notifyRevocations} onCheckedChange={setNotifyRevocations} />
                </div>
                <div className="flex items-center justify-between gap-4 border-t border-[#DCE3F0] pt-3">
                  <div>
                    <p className="text-sm font-medium text-[#18243A]">Alert on Denied Download Attempts</p>
                    <p className="text-xs text-[#69758A]">Notify owner when view-only recipients attempt /download.</p>
                  </div>
                  <Switch checked={notifyDeniedAccess} onCheckedChange={setNotifyDeniedAccess} />
                </div>
                <div className="flex items-center justify-between gap-4 border-t border-[#DCE3F0] pt-3">
                  <div>
                    <p className="text-sm font-medium text-[#18243A]">Minimize Audit Email Display</p>
                    <p className="text-xs text-[#69758A]">Mask secondary metadata fields in exports.</p>
                  </div>
                  <Switch checked={privacyHideMetadata} onCheckedChange={setPrivacyHideMetadata} />
                </div>
              </div>
            </CardContent>
          </Card>
        ) : null}
      </div>

      <ConfirmDialog
        open={logoutOpen}
        onOpenChange={setLogoutOpen}
        title="Revoke server-side session?"
        description="You will be signed out immediately and your current session cookie will be invalidated."
        confirmLabel="Sign Out"
        isPending={loggingOut}
        onConfirm={handleLogout}
      />
    </AppLayout>
  )
}
