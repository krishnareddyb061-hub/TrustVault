import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft,
  ArrowRight,
  Ban,
  Check,
  CheckCircle2,
  Eye,
  FileText,
  Plus,
  Settings2,
  Share2,
  ShieldCheck,
  X,
} from 'lucide-react'
import { AppLayout } from '@/components/AppLayout'
import { PendingApiNotice } from '@/components/common/PendingApiNotice'
import { StatusBadge } from '@/components/common/StatusBadge'
import { ErrorState } from '@/components/ErrorState'
import { TrustScoreCard } from '@/components/sharing/TrustScoreCard'
import { TableSkeleton } from '@/components/TableSkeleton'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { documentsApi, extractApiError, sharesApi } from '@/lib/api'
import { formatBytes, formatMimeLabel } from '@/lib/format'
import type { SharePermission } from '@/types/api'
import { evaluateShareTrustScore } from '@/utils/security'

const STEPS = [
  'Document',
  'Recipients',
  'Permissions',
  'Access Policies',
  'Watermark',
  'Review & Share',
] as const

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function computePresetIso(hours: number): string {
  return new Date(Date.now() + hours * 3600_000).toISOString().slice(0, 16)
}

export function ShareDocumentPage() {
  const { documentId: routeDocId } = useParams<{ documentId?: string }>()
  const { user } = useAuth()
  const { pushToast } = useToast()
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const [step, setStep] = useState(routeDocId ? 2 : 1)
  const [pickedDocId, setPickedDocId] = useState(routeDocId ?? '')
  const selectedDocId = routeDocId ?? pickedDocId
  const [wmPreviewStamp] = useState(() => `${new Date().toISOString().slice(0, 16)}Z`)

  // Step 2: Recipients
  const [emailInput, setEmailInput] = useState('')
  const [recipients, setRecipients] = useState<string[]>([])
  const [recipientError, setRecipientError] = useState<string | null>(null)

  // Step 3: Permissions (View Only by default; independent view/download/print/copy flags)
  const [canView, setCanView] = useState(true)
  const [canDownload, setCanDownload] = useState(false)
  const [printRestriction, setPrintRestriction] = useState(true)
  const [copyRestriction, setCopyRestriction] = useState(true)
  const permission: SharePermission =
    canView && canDownload ? 'download' : canDownload ? 'download_only' : 'view'
  const setPermission = (next: SharePermission) => {
    if (next === 'download') {
      setCanView(true)
      setCanDownload(true)
    } else if (next === 'download_only') {
      setCanView(false)
      setCanDownload(true)
    } else {
      setCanView(true)
      setCanDownload(false)
    }
  }

  // Step 4: Access policies
  const [expiresLocal, setExpiresLocal] = useState('')
  const [maxViews, setMaxViews] = useState('')
  const [sharePassword, setSharePassword] = useState('')
  const [requireMfa, setRequireMfa] = useState(false)
  const [allowedDomains, setAllowedDomains] = useState('')

  // Step 5: Watermark preview settings
  const [wmEmail, setWmEmail] = useState(true)
  const [wmName, setWmName] = useState(true)
  const [wmTimestamp, setWmTimestamp] = useState(true)
  const [wmCustomText, setWmCustomText] = useState('CONFIDENTIAL — TRUSTVAULT')

  const [submitReport, setSubmitReport] = useState<{
    succeeded: string[]
    failed: { email: string; reason: string }[]
  } | null>(null)

  const ownedQuery = useQuery({
    queryKey: ['documents', 'owned'],
    queryFn: documentsApi.listOwned,
  })

  const docQuery = useQuery({
    queryKey: ['documents', 'detail', selectedDocId],
    queryFn: () => documentsApi.getMetadata(selectedDocId),
    enabled: Boolean(selectedDocId),
  })

  const sharesQuery = useQuery({
    queryKey: ['documents', 'shares', selectedDocId],
    queryFn: () => sharesApi.listForDocument(selectedDocId),
    enabled: Boolean(selectedDocId),
  })

  const addRecipientEmail = () => {
    const normalized = emailInput.trim().toLowerCase()
    if (!normalized) return
    if (!EMAIL_REGEX.test(normalized)) {
      setRecipientError('Enter a valid recipient email address.')
      return
    }
    if (user?.email.toLowerCase() === normalized) {
      setRecipientError('You cannot share a document with yourself.')
      return
    }
    if (recipients.includes(normalized)) {
      setRecipientError('Recipient already added to this invitation batch.')
      return
    }
    setRecipientError(null)
    setRecipients((prev) => [...prev, normalized])
    setEmailInput('')
  }

  const shareMutation = useMutation({
    mutationFn: async () => {
      if (!selectedDocId) throw new Error('Select a document first.')
      const candidateList =
        recipients.length > 0
          ? recipients
          : emailInput.trim()
            ? [emailInput.trim().toLowerCase()]
            : []

      if (candidateList.length === 0) {
        throw new Error('Add at least one registered recipient email.')
      }

      const isoExpiresAt = expiresLocal ? new Date(expiresLocal).toISOString() : null
      const succeeded: string[] = []
      const failed: { email: string; reason: string }[] = []

      for (const email of candidateList) {
        try {
          await sharesApi.createShare(selectedDocId, {
            recipient_email: email,
            permission,
            can_view: canView,
            can_download: canDownload,
            can_print: !printRestriction,
            can_copy: !copyRestriction,
            expires_at: isoExpiresAt,
          })
          succeeded.push(email)
        } catch (err) {
          failed.push({ email, reason: extractApiError(err).message })
        }
      }

      return { succeeded, failed }
    },
    onSuccess: (report) => {
      setSubmitReport(report)
      if (report.succeeded.length > 0) {
        pushToast({
          title: `Shared with ${report.succeeded.length} recipient(s)`,
          description: `Permission: ${permission.toUpperCase()}${expiresLocal ? ` • Expires ${new Date(expiresLocal).toLocaleString()}` : ''}`,
          variant: 'success',
        })
        void queryClient.invalidateQueries({ queryKey: ['documents', 'shares', selectedDocId] })
        void queryClient.invalidateQueries({ queryKey: ['documents', 'owned'] })
        void queryClient.invalidateQueries({ queryKey: ['audit', 'me'] })
      }
      if (report.failed.length > 0) {
        pushToast({
          title: `${report.failed.length} recipient(s) failed`,
          description: report.failed[0].reason,
          variant: 'error',
        })
      }
    },
    onError: (err) => {
      pushToast({
        title: 'Share creation failed',
        description: extractApiError(err).message,
        variant: 'error',
      })
    },
  })

  const trustEvaluation = evaluateShareTrustScore({
    recipientEmail: recipients[0] || emailInput || 'recipient@external.com',
    ownerEmail: user?.email,
    permission,
    expiresAt: expiresLocal ? new Date(expiresLocal).toISOString() : '',
  })

  const activeDoc = docQuery.data

  return (
    <AppLayout
      title="Secure Document Sharing Wizard"
      subtitle="Configure least-privilege access, expiry policies, watermark projection, and inspect Trust Score before sharing."
      actions={
        selectedDocId ? (
          <div className="flex gap-2">
            <Link to={`/documents/${selectedDocId}/permissions`}>
              <Button variant="outline" className="rounded-xl">
                <Settings2 className="mr-2 size-4" />
                Active Shares ({sharesQuery.data?.total ?? 0})
              </Button>
            </Link>
            <Link to={`/documents/${selectedDocId}`}>
              <Button variant="outline" className="rounded-xl">
                <ArrowLeft className="mr-2 size-4" />
                Back to Document
              </Button>
            </Link>
          </div>
        ) : undefined
      }
    >
      {ownedQuery.error ? (
        <ErrorState error={ownedQuery.error} />
      ) : ownedQuery.isLoading ? (
        <TableSkeleton rows={4} columns={2} />
      ) : (
        <div className="space-y-6">
          {/* Stepper Header */}
          <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
            <CardContent className="pt-4">
              <ol className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
                {STEPS.map((label, idx) => {
                  const num = idx + 1
                  const active = step === num
                  const done = step > num
                  return (
                    <li key={label}>
                      <button
                        type="button"
                        onClick={() => {
                          if (num === 1 || selectedDocId) setStep(num)
                        }}
                        className={`flex w-full items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition-all ${
                          active
                            ? 'border-[#3157D5] bg-[#EBF0FB] text-[#101B35]'
                            : done
                              ? 'border-[#16A36A]/30 bg-[#ECFDF3] text-[#117A4F]'
                              : 'border-[#DCE3F0] bg-white text-[#69758A]'
                        }`}
                      >
                        <span
                          className={`flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                            active
                              ? 'bg-[#3157D5] text-white'
                              : done
                                ? 'bg-[#16A36A] text-white'
                                : 'bg-[#EDF1F8] text-[#69758A]'
                          }`}
                        >
                          {done ? <Check className="size-3" /> : num}
                        </span>
                        <span className="truncate">{label}</span>
                      </button>
                    </li>
                  )
                })}
              </ol>
            </CardContent>
          </Card>

          <div className="grid gap-6 lg:grid-cols-12">
            {/* Wizard Main Step Card */}
            <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs lg:col-span-8">
              <CardHeader>
                <CardTitle className="text-lg font-semibold text-[#18243A]">
                  Step {step}: {STEPS[step - 1]}
                </CardTitle>
                <CardDescription>
                  {step === 1 && 'Choose which owned vault document to configure for sharing.'}
                  {step === 2 && 'Add one or more existing registered TrustVault user emails.'}
                  {step === 3 && 'Assign server-enforced View Only or Download access.'}
                  {step === 4 && 'Configure automatic expiration and inspect policy readiness.'}
                  {step === 5 && 'Customize client-side dynamic watermark overlays shown during inline view.'}
                  {step === 6 && 'Review recipient preview, Trust Score, and issue share grants.'}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                {step === 1 ? (
                  <div className="space-y-3">
                    {ownedQuery.data?.items.length ? (
                      <div className="grid gap-2 sm:grid-cols-2">
                        {ownedQuery.data.items.map((doc) => {
                          const chosen = selectedDocId === doc.id
                          return (
                            <button
                              key={doc.id}
                              type="button"
                              onClick={() => setPickedDocId(doc.id)}
                              className={`flex items-start gap-3 rounded-xl border p-3.5 text-left transition-all ${
                                chosen
                                  ? 'border-[#3157D5] bg-[#EBF0FB]/60 ring-1 ring-[#3157D5]'
                                  : 'border-[#DCE3F0] bg-white hover:border-[#3157D5]/40'
                              }`}
                            >
                              <FileText className="mt-0.5 size-5 shrink-0 text-[#3157D5]" />
                              <div className="min-w-0">
                                <p className="truncate text-sm font-semibold text-[#18243A]">
                                  {doc.title || doc.original_filename}
                                </p>
                                <p className="mt-0.5 text-xs text-[#69758A]">
                                  {formatMimeLabel(doc.mime_type)} • {formatBytes(doc.file_size)}
                                </p>
                              </div>
                            </button>
                          )
                        })}
                      </div>
                    ) : (
                      <p className="text-sm text-[#69758A]">
                        No owned documents available. Upload a document first.
                      </p>
                    )}
                  </div>
                ) : null}

                {step === 2 ? (
                  <div className="space-y-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="wizard-email">Registered User Email Address</Label>
                      <div className="flex gap-2">
                        <Input
                          id="wizard-email"
                          type="email"
                          value={emailInput}
                          onChange={(e) => setEmailInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              addRecipientEmail()
                            }
                          }}
                          placeholder="bob@company.com"
                        />
                        <Button
                          type="button"
                          variant="outline"
                          onClick={addRecipientEmail}
                          className="shrink-0 rounded-xl"
                        >
                          <Plus className="mr-1.5 size-4" />
                          Add
                        </Button>
                      </div>
                      {recipientError ? (
                        <p className="text-xs text-[#DC4555]">{recipientError}</p>
                      ) : null}
                      <p className="text-xs text-[#69758A]">
                        Recipients must already hold an active TrustVault account (verified server-side).
                      </p>
                    </div>

                    {recipients.length > 0 ? (
                      <div className="flex flex-wrap gap-2">
                        {recipients.map((email) => (
                          <span
                            key={email}
                            className="inline-flex items-center gap-1.5 rounded-full border border-[#3157D5]/30 bg-[#EBF0FB] px-3 py-1 text-xs font-medium text-[#101B35]"
                          >
                            {email}
                            <button
                              type="button"
                              onClick={() =>
                                setRecipients((prev) => prev.filter((item) => item !== email))
                              }
                              aria-label={`Remove ${email}`}
                              className="rounded-full p-0.5 hover:bg-white"
                            >
                              <X className="size-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {step === 3 ? (
                  <div className="space-y-4">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => setPermission('view')}
                        className={`rounded-2xl border p-4 text-left transition-all ${
                          permission === 'view'
                            ? 'border-[#3157D5] bg-[#EBF0FB]/60 ring-1 ring-[#3157D5]'
                            : 'border-[#DCE3F0] hover:border-[#3157D5]/40'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-[#18243A]">View Only</span>
                          <StatusBadge tone="warning">Least Privilege</StatusBadge>
                        </div>
                        <p className="mt-1.5 text-xs text-[#69758A]">
                          Permits authenticated streaming via `/view` only. `/download` returns 403 Forbidden.
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => setPermission('download')}
                        className={`rounded-2xl border p-4 text-left transition-all ${
                          permission === 'download'
                            ? 'border-[#3157D5] bg-[#EBF0FB]/60 ring-1 ring-[#3157D5]'
                            : 'border-[#DCE3F0] hover:border-[#3157D5]/40'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-[#18243A]">View + Download</span>
                          <StatusBadge tone="success">Full Read</StatusBadge>
                        </div>
                        <p className="mt-1.5 text-xs text-[#69758A]">
                          Authorizes both inline viewing and local file attachment download via `/download`.
                        </p>
                      </button>
                    </div>

                    <div className="space-y-3 rounded-2xl border border-[#DCE3F0] bg-[#F5F7FB] p-4">
                      <div className="flex items-center justify-between gap-4">
                        <div>
                          <p className="text-sm font-medium text-[#18243A]">UI Print Deterrent</p>
                          <p className="text-xs text-[#69758A]">
                            Applies `tv-no-print` CSS rules in the TrustVault Document Preview pane.
                          </p>
                        </div>
                        <Switch checked={printRestriction} onCheckedChange={setPrintRestriction} />
                      </div>
                      <div className="flex items-center justify-between gap-4 border-t border-[#DCE3F0] pt-3">
                        <div>
                          <p className="text-sm font-medium text-[#18243A]">UI Text-Selection Guardrail</p>
                          <p className="text-xs text-[#69758A]">
                            Disables drag-selection and context menus inside the preview container.
                          </p>
                        </div>
                        <Switch checked={copyRestriction} onCheckedChange={setCopyRestriction} />
                      </div>
                    </div>

                    <PendingApiNotice
                      compact
                      title="Edit permission not present in PostgreSQL CHECK constraint"
                      endpoint="DB ck_document_shares_permission_valid ('view' | 'download')"
                      description="Schema restricts permissions to view and download."
                    />
                  </div>
                ) : null}

                {step === 4 ? (
                  <div className="space-y-5">
                    <div className="space-y-2">
                      <Label htmlFor="expires-at">Expiration Timestamp (Server-Enforced in PostgreSQL)</Label>
                      <div className="flex flex-wrap gap-2 pb-1">
                        <Button type="button" size="sm" variant="outline" onClick={() => setExpiresLocal(computePresetIso(24))}>
                          24 Hours
                        </Button>
                        <Button type="button" size="sm" variant="outline" onClick={() => setExpiresLocal(computePresetIso(24 * 7))}>
                          7 Days
                        </Button>
                        <Button type="button" size="sm" variant="outline" onClick={() => setExpiresLocal(computePresetIso(24 * 30))}>
                          30 Days
                        </Button>
                        <Button type="button" size="sm" variant="ghost" onClick={() => setExpiresLocal('')}>
                          No Expiry
                        </Button>
                      </div>
                      <Input
                        id="expires-at"
                        type="datetime-local"
                        value={expiresLocal}
                        onChange={(e) => setExpiresLocal(e.target.value)}
                      />
                    </div>

                    <PendingApiNotice
                      title="Advanced Policy Attributes Pending Backend Support"
                      endpoint="POST /api/documents/{id}/share (max_views, password, require_mfa, allowed_domains)"
                      description="The FastAPI CreateShareRequest schema enforces recipient_email, permission, and expires_at strictly with extra='forbid'. Fields below capture policy design intent without silently pretending backend enforcement exists."
                    />

                    <div className="grid gap-3 opacity-80 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor="max-views">Maximum Views (Pending)</Label>
                        <Input
                          id="max-views"
                          type="number"
                          min={1}
                          value={maxViews}
                          onChange={(e) => setMaxViews(e.target.value)}
                          placeholder="e.g. 5"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="allowed-domains">Allowed Domains (Pending)</Label>
                        <Input
                          id="allowed-domains"
                          value={allowedDomains}
                          onChange={(e) => setAllowedDomains(e.target.value)}
                          placeholder="partner.com"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="share-password">Share Passcode (Pending)</Label>
                        <Input
                          id="share-password"
                          type="password"
                          value={sharePassword}
                          onChange={(e) => setSharePassword(e.target.value)}
                          placeholder="Optional extra lock"
                        />
                      </div>
                      <div className="flex items-center justify-between rounded-xl border border-[#DCE3F0] p-3">
                        <span className="text-xs font-medium text-[#18243A]">Require Recipient MFA (Pending)</span>
                        <Switch checked={requireMfa} onCheckedChange={setRequireMfa} />
                      </div>
                    </div>
                  </div>
                ) : null}

                {step === 5 ? (
                  <div className="space-y-4">
                    <div className="grid gap-3 rounded-2xl border border-[#DCE3F0] bg-[#F5F7FB] p-4 sm:grid-cols-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-[#18243A]">Recipient Email</span>
                        <Switch checked={wmEmail} onCheckedChange={setWmEmail} />
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-[#18243A]">Recipient Name</span>
                        <Switch checked={wmName} onCheckedChange={setWmName} />
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-[#18243A]">UTC Timestamp</span>
                        <Switch checked={wmTimestamp} onCheckedChange={setWmTimestamp} />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="wm-custom">Custom Watermark Text</Label>
                      <Input
                        id="wm-custom"
                        value={wmCustomText}
                        onChange={(e) => setWmCustomText(e.target.value)}
                      />
                    </div>

                    <div className="relative overflow-hidden rounded-2xl border border-[#DCE3F0] bg-white p-8 text-center">
                      <p className="text-xs font-semibold uppercase tracking-wider text-[#69758A]">
                        Live Watermark Preview Projection
                      </p>
                      <p className="mt-4 -rotate-6 text-sm font-bold tracking-widest text-[#3157D5]/30 select-none">
                        {[
                          wmCustomText,
                          wmEmail ? recipients[0] || 'recipient@company.com' : '',
                          wmName ? 'Authorized Recipient' : '',
                          wmTimestamp ? wmPreviewStamp : '',
                        ]
                          .filter(Boolean)
                          .join(' • ')}
                      </p>
                    </div>
                  </div>
                ) : null}

                {step === 6 ? (
                  <div className="space-y-5">
                    <div className="rounded-2xl border border-[#DCE3F0] bg-[#F5F7FB] p-4">
                      <p className="text-xs font-semibold uppercase tracking-wider text-[#3157D5]">
                        Secure Share Preview (Recipient-Facing Experience)
                      </p>
                      <dl className="mt-3 grid gap-3 text-xs sm:grid-cols-2">
                        <div>
                          <dt className="text-[#69758A]">Document</dt>
                          <dd className="mt-0.5 font-semibold text-[#18243A]">
                            {activeDoc?.title || activeDoc?.original_filename}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[#69758A]">Recipients</dt>
                          <dd className="mt-0.5 font-semibold text-[#18243A]">
                            {recipients.length > 0
                              ? recipients.join(', ')
                              : emailInput.trim() || 'None selected'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[#69758A]">Allowed Actions</dt>
                          <dd className="mt-0.5 font-semibold text-[#18243A]">
                            {permission === 'download'
                              ? 'Inline Preview + Attachment Download'
                              : 'Inline Preview Only (Download returns 403)'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[#69758A]">Expiration</dt>
                          <dd className="mt-0.5 font-semibold text-[#18243A]">
                            {expiresLocal ? new Date(expiresLocal).toLocaleString() : 'Manual revocation only'}
                          </dd>
                        </div>
                      </dl>
                    </div>

                    <TrustScoreCard result={trustEvaluation} />

                    {submitReport ? (
                      <div className="space-y-2 rounded-2xl border border-[#DCE3F0] bg-white p-4 text-xs">
                        {submitReport.succeeded.length > 0 ? (
                          <div className="flex items-center gap-2 text-[#117A4F]">
                            <CheckCircle2 className="size-4" />
                            <span>
                              Granted access to: {submitReport.succeeded.join(', ')}
                            </span>
                          </div>
                        ) : null}
                        {submitReport.failed.map((f) => (
                          <div key={f.email} className="flex items-center gap-2 text-[#B42334]">
                            <Ban className="size-4" />
                            <span>
                              {f.email}: {f.reason}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {/* Wizard Footer Navigation */}
                <div className="flex items-center justify-between border-t border-[#EDF1F8] pt-4">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={step === 1}
                    onClick={() => setStep((s) => Math.max(1, s - 1))}
                    className="rounded-xl"
                  >
                    <ArrowLeft className="mr-1.5 size-4" />
                    Previous
                  </Button>

                  {step < 6 ? (
                    <Button
                      type="button"
                      onClick={() => {
                        if (step === 1 && !selectedDocId) {
                          pushToast({ title: 'Select a document first', variant: 'warning' })
                          return
                        }
                        if (step === 2 && recipients.length === 0 && emailInput.trim()) {
                          addRecipientEmail()
                        }
                        setStep((s) => Math.min(6, s + 1))
                      }}
                      className="rounded-xl bg-[#3157D5] text-white hover:bg-[#2748B5]"
                    >
                      Continue
                      <ArrowRight className="ml-1.5 size-4" />
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      disabled={shareMutation.isPending}
                      onClick={() => shareMutation.mutate()}
                      className="rounded-xl bg-[#16A36A] text-white hover:bg-[#128757]"
                    >
                      <Share2 className="mr-2 size-4" />
                      {shareMutation.isPending ? 'Issuing Share...' : 'Confirm & Grant Access'}
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>

            {/* Right Summary Rail */}
            <div className="space-y-4 lg:col-span-4">
              <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-sm font-semibold text-[#18243A]">
                    <ShieldCheck className="size-4 text-[#3157D5]" />
                    Server-Enforced Policy Summary
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-xs text-[#69758A]">
                  <div className="flex justify-between">
                    <span>Selected Doc</span>
                    <span className="max-w-[160px] truncate font-semibold text-[#18243A]">
                      {activeDoc?.original_filename ?? 'Not selected'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Recipients Queued</span>
                    <span className="font-semibold text-[#18243A]">
                      {recipients.length || (emailInput.trim() ? 1 : 0)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Backend Permission</span>
                    <StatusBadge tone={permission === 'download' ? 'success' : 'warning'}>
                      {permission === 'download' ? 'download' : 'view'}
                    </StatusBadge>
                  </div>
                  <div className="flex justify-between">
                    <span>Expiration</span>
                    <span className="font-semibold text-[#18243A]">
                      {expiresLocal ? 'Scheduled' : 'Manual Revoke'}
                    </span>
                  </div>
                </CardContent>
              </Card>

              <TrustScoreCard result={trustEvaluation} />

              {selectedDocId ? (
                <Button
                  type="button"
                  variant="outline"
                  className="w-full rounded-xl"
                  onClick={() => navigate(`/documents/${selectedDocId}`)}
                >
                  <Eye className="mr-2 size-4" />
                  Inspect Document Viewer
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </AppLayout>
  )
}
