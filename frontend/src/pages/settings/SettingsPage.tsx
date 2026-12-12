import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Clock, KeyRound, Laptop, LogOut, ShieldCheck, Smartphone, UserCircle } from 'lucide-react'
import { AppLayout } from '@/components/AppLayout'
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
import { authApi, extractApiError } from '@/lib/api'
import { formatDateTime } from '@/lib/format'

type SettingsTab = 'profile' | 'security' | 'devices' | 'preferences'

export function SettingsPage() {
  const { user, session, logout } = useAuth()
  const { pushToast } = useToast()
  const navigate = useNavigate()
  const [tab, setTab] = useState<SettingsTab>('profile')
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [changingPassword, setChangingPassword] = useState(false)
  const [mfaSecret, setMfaSecret] = useState<string | null>(null)
  const [mfaUri, setMfaUri] = useState<string | null>(null)
  const [mfaCode, setMfaCode] = useState('')
  const [mfaBusy, setMfaBusy] = useState(false)
  const [mfaEnabledLocal, setMfaEnabledLocal] = useState<boolean | null>(null)
  const [revokingId, setRevokingId] = useState<string | null>(null)
  const [logoutOpen, setLogoutOpen] = useState(false)
  const queryClient = useQueryClient()

  const sessionsQuery = useQuery({
    queryKey: ['auth', 'sessions'],
    queryFn: () => authApi.listSessions(),
    enabled: tab === 'devices',
  })

  const prefsQuery = useQuery({
    queryKey: ['users', 'preferences'],
    queryFn: () => authApi.getPreferences(),
    enabled: tab === 'preferences',
  })

  const updatePref = (patch: {
    security_alerts?: boolean
    share_notifications?: boolean
    hide_email_in_audits?: boolean
  }) => {
    void authApi
      .updatePreferences(patch)
      .then((updated) => {
        queryClient.setQueryData(['users', 'preferences'], updated)
        pushToast({ title: 'Preferences saved', variant: 'success' })
      })
      .catch((err) => {
        pushToast({
          title: 'Failed to save preferences',
          description: extractApiError(err).message,
          variant: 'error',
        })
      })
  }
  const [loggingOut, setLoggingOut] = useState(false)

  // Local UI state for pending preference controls
  const [notifyRevocations, setNotifyRevocations] = useState(true)
  const [notifyDeniedAccess, setNotifyDeniedAccess] = useState(true)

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
                <form
                  className="space-y-3"
                  onSubmit={(e) => {
                    e.preventDefault()
                    if (newPassword.length < 12) {
                      pushToast({
                        title: 'Password too short',
                        description: 'New password must be at least 12 characters.',
                        variant: 'error',
                      })
                      return
                    }
                    if (newPassword !== confirmPassword) {
                      pushToast({
                        title: 'Passwords do not match',
                        description: 'Confirm password must match the new password.',
                        variant: 'error',
                      })
                      return
                    }
                    setChangingPassword(true)
                    void authApi
                      .changePassword({
                        current_password: currentPassword,
                        new_password: newPassword,
                      })
                      .then((res) => {
                        setCurrentPassword('')
                        setNewPassword('')
                        setConfirmPassword('')
                        pushToast({
                          title: 'Password rotated',
                          description: res.message,
                          variant: 'success',
                        })
                      })
                      .catch((err) => {
                        pushToast({
                          title: 'Password change failed',
                          description: extractApiError(err).message,
                          variant: 'error',
                        })
                      })
                      .finally(() => {
                        setChangingPassword(false)
                      })
                  }}
                >
                  <div className="space-y-1.5">
                    <Label htmlFor="cur-pw">Current Password</Label>
                    <Input
                      id="cur-pw"
                      type="password"
                      required
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      placeholder="••••••••••••"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="nxt-pw">New Password (12+ chars)</Label>
                    <Input
                      id="nxt-pw"
                      type="password"
                      required
                      minLength={12}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="••••••••••••"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="cfm-pw">Confirm New Password</Label>
                    <Input
                      id="cfm-pw"
                      type="password"
                      required
                      minLength={12}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="••••••••••••"
                    />
                  </div>
                  <Button
                    type="submit"
                    disabled={changingPassword}
                    className="w-full rounded-xl bg-[#101B35] text-white hover:bg-[#1A2B52]"
                  >
                    {changingPassword ? 'Rotating Password...' : 'Update Password'}
                  </Button>
                </form>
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
              <CardContent className="space-y-4">
                <div className="flex items-center justify-between rounded-xl border border-[#DCE3F0] bg-[#F5F7FB]/70 px-3 py-2 text-xs">
                  <span className="font-medium text-[#18243A]">Authenticator Status</span>
                  <StatusBadge tone={mfaEnabledLocal ?? user?.mfa_enabled ? 'success' : 'warning'}>
                    {mfaEnabledLocal ?? user?.mfa_enabled ? 'Enabled' : 'Not Enrolled'}
                  </StatusBadge>
                </div>

                {!mfaSecret ? (
                  <Button
                    type="button"
                    disabled={mfaBusy}
                    onClick={() => {
                      setMfaBusy(true)
                      void authApi
                        .mfaEnroll()
                        .then((res) => {
                          setMfaSecret(res.secret)
                          setMfaUri(res.provisioning_uri)
                          pushToast({
                            title: 'TOTP secret generated',
                            description: 'Add the secret to your authenticator app and verify with a 6-digit code.',
                            variant: 'info',
                          })
                        })
                        .catch((err) => {
                          pushToast({
                            title: 'MFA enrollment failed',
                            description: extractApiError(err).message,
                            variant: 'error',
                          })
                        })
                        .finally(() => setMfaBusy(false))
                    }}
                    className="w-full rounded-xl bg-[#3157D5] text-white hover:bg-[#2544AD]"
                  >
                    {mfaBusy
                      ? 'Generating Secret...'
                      : mfaEnabledLocal ?? user?.mfa_enabled
                        ? 'Re-enroll TOTP Authenticator'
                        : 'Enroll TOTP Authenticator'}
                  </Button>
                ) : (
                  <form
                    className="space-y-3"
                    onSubmit={(e) => {
                      e.preventDefault()
                      setMfaBusy(true)
                      void authApi
                        .mfaVerify(mfaCode)
                        .then((res) => {
                          setMfaEnabledLocal(res.mfa_enabled)
                          setMfaSecret(null)
                          setMfaUri(null)
                          setMfaCode('')
                          pushToast({
                            title: 'MFA Enabled',
                            description: res.message,
                            variant: 'success',
                          })
                        })
                        .catch((err) => {
                          pushToast({
                            title: 'Verification failed',
                            description: extractApiError(err).message,
                            variant: 'error',
                          })
                        })
                        .finally(() => setMfaBusy(false))
                    }}
                  >
                    <div className="rounded-xl border border-[#DCE3F0] bg-[#F5F7FB] p-3 text-xs">
                      <p className="font-semibold text-[#18243A]">Authenticator Secret (Base32)</p>
                      <code className="mt-1 block break-all font-mono text-[#3157D5]">{mfaSecret}</code>
                      {mfaUri ? (
                        <p className="mt-2 truncate text-[11px] text-[#69758A]" title={mfaUri}>
                          URI: {mfaUri}
                        </p>
                      ) : null}
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="mfa-code">6-Digit Authenticator Code</Label>
                      <Input
                        id="mfa-code"
                        value={mfaCode}
                        onChange={(e) => setMfaCode(e.target.value)}
                        placeholder="123456"
                        maxLength={8}
                        required
                      />
                    </div>
                    <div className="flex gap-2">
                      <Button
                        type="submit"
                        disabled={mfaBusy}
                        className="flex-1 rounded-xl bg-[#101B35] text-white hover:bg-[#1A2B52]"
                      >
                        {mfaBusy ? 'Verifying...' : 'Verify & Enable MFA'}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                          setMfaSecret(null)
                          setMfaUri(null)
                          setMfaCode('')
                        }}
                        className="rounded-xl"
                      >
                        Cancel
                      </Button>
                    </div>
                  </form>
                )}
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
              {sessionsQuery.isLoading ? (
                <p className="text-xs text-[#69758A]">Loading active sessions...</p>
              ) : sessionsQuery.isError ? (
                <p className="text-xs text-[#DC4555]">
                  {extractApiError(sessionsQuery.error).message}
                </p>
              ) : (
                <div className="space-y-2.5">
                  {(sessionsQuery.data?.items ?? []).map((item) => {
                    const isCurrent = item.id === (sessionsQuery.data?.current_session_id ?? session?.id)
                    return (
                      <div
                        key={item.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#DCE3F0] bg-[#F5F7FB]/70 px-4 py-3 text-xs"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2">
                            <code className="font-mono font-semibold text-[#18243A]">{item.id}</code>
                            {isCurrent ? (
                              <StatusBadge tone="success">Current Tab</StatusBadge>
                            ) : (
                              <StatusBadge tone="royal">Active</StatusBadge>
                            )}
                          </div>
                          <p className="text-[#69758A]">
                            Last activity: {formatDateTime(item.last_seen_at)} • Expires:{' '}
                            {formatDateTime(item.expires_at)}
                          </p>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={isCurrent || revokingId === item.id}
                          onClick={() => {
                            setRevokingId(item.id)
                            void authApi
                              .revokeSession(item.id)
                              .then(() => {
                                pushToast({ title: 'Session revoked', variant: 'success' })
                                void queryClient.invalidateQueries({ queryKey: ['auth', 'sessions'] })
                              })
                              .catch((err) => {
                                pushToast({
                                  title: 'Revocation failed',
                                  description: extractApiError(err).message,
                                  variant: 'error',
                                })
                              })
                              .finally(() => setRevokingId(null))
                          }}
                          className="rounded-lg"
                        >
                          {isCurrent ? 'Current' : revokingId === item.id ? 'Revoking...' : 'Revoke'}
                        </Button>
                      </div>
                    )
                  })}
                </div>
              )}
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
              {prefsQuery.isLoading ? (
                <p className="text-xs text-[#69758A]">Loading preferences...</p>
              ) : (
                <div className="space-y-3 rounded-2xl border border-[#DCE3F0] bg-[#F5F7FB] p-4">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <p className="text-sm font-medium text-[#18243A]">Share & Revocation Notifications</p>
                      <p className="text-xs text-[#69758A]">Receive alerts when documents are shared or revoked.</p>
                    </div>
                    <Switch
                      checked={prefsQuery.data?.share_notifications ?? notifyRevocations}
                      onCheckedChange={(val) => {
                        setNotifyRevocations(val)
                        updatePref({ share_notifications: val })
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-4 border-t border-[#DCE3F0] pt-3">
                    <div>
                      <p className="text-sm font-medium text-[#18243A]">Security & Denied Access Alerts</p>
                      <p className="text-xs text-[#69758A]">Notify owner when view-only recipients attempt /download.</p>
                    </div>
                    <Switch
                      checked={prefsQuery.data?.security_alerts ?? notifyDeniedAccess}
                      onCheckedChange={(val) => {
                        setNotifyDeniedAccess(val)
                        updatePref({ security_alerts: val })
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-4 border-t border-[#DCE3F0] pt-3">
                    <div>
                      <p className="text-sm font-medium text-[#18243A]">Minimize Audit Email Display</p>
                      <p className="text-xs text-[#69758A]">Mask secondary metadata fields in exports.</p>
                    </div>
                    <Switch
                      checked={prefsQuery.data?.hide_email_in_audits ?? false}
                      onCheckedChange={(val) => updatePref({ hide_email_in_audits: val })}
                    />
                  </div>
                </div>
              )}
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
