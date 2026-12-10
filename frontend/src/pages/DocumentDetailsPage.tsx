import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  ArrowLeft,
  Download,
  Eye,
  FileText,
  Lock,
  ScrollText,
  Settings2,
  Share2,
  ShieldCheck,
  Trash2,
} from 'lucide-react'
import { AppLayout } from '@/components/AppLayout'
import { PdfDocumentViewer } from '@/components/documents/PdfDocumentViewer'
import { StatusBadge } from '@/components/common/StatusBadge'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { ErrorState } from '@/components/ErrorState'
import { AccessTimeline } from '@/components/security/AccessTimeline'
import { TableSkeleton } from '@/components/TableSkeleton'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { auditApi, documentsApi, extractApiError } from '@/lib/api'
import { formatBytes, formatDateTime, formatMimeLabel } from '@/lib/format'

export function DocumentDetailsPage() {
  const { documentId = '' } = useParams<{ documentId: string }>()
  const { user } = useAuth()
  const { pushToast } = useToast()
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const [previewBlob, setPreviewBlob] = useState<Blob | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [previewText, setPreviewText] = useState<string | null>(null)
  const [previewMime, setPreviewMime] = useState<string | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [loadingPreview, setLoadingPreview] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)

  // Client-side viewer controls
  const [showWatermark, setShowWatermark] = useState(true)
  const [watermarkLabel, setWatermarkLabel] = useState('CONFIDENTIAL — TRUSTVAULT')
  const [restrictCopyPrint, setRestrictCopyPrint] = useState(true)
  const [viewerTimestamp] = useState(() => `${new Date().toISOString().slice(0, 16)}Z`)

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl)
    }
  }, [previewUrl])

  const docQuery = useQuery({
    queryKey: ['documents', 'detail', documentId],
    queryFn: () => documentsApi.getMetadata(documentId),
    enabled: Boolean(documentId),
  })

  const permsQuery = useQuery({
    queryKey: ['documents', 'permissions', documentId],
    queryFn: () => documentsApi.getPermissions(documentId),
    enabled: Boolean(documentId),
  })

  const doc = docQuery.data
  const perms = permsQuery.data
  const canManage = Boolean(doc && (doc.access_level === 'owner' || user?.role === 'admin'))
  const canView = perms ? perms.can_view : Boolean(doc && doc.access_level !== 'download_only')
  // Download button is rendered only when authorized; FastAPI independently rejects /download with 403.
  const canDownload = perms
    ? perms.can_download
    : Boolean(doc && doc.access_level !== 'view')

  const docAuditQuery = useQuery({
    queryKey: ['audit', 'document', documentId],
    queryFn: () => auditApi.getDocumentAudit(documentId, 20, 0),
    enabled: Boolean(documentId && canManage),
  })

  const deleteMutation = useMutation({
    mutationFn: () => documentsApi.deleteDocument(documentId),
    onSuccess: () => {
      pushToast({ title: 'Document deleted', variant: 'success' })
      void queryClient.invalidateQueries({ queryKey: ['documents', 'owned'] })
      navigate('/documents', { replace: true })
    },
    onError: (err) => {
      pushToast({
        title: 'Delete failed',
        description: extractApiError(err).message,
        variant: 'error',
      })
    },
  })

  const handleLoadPreview = async () => {
    setLoadingPreview(true)
    setPreviewError(null)
    try {
      const { blob, contentType } = await documentsApi.fetchViewBlob(documentId)
      if (previewUrl) URL.revokeObjectURL(previewUrl)
      setPreviewMime(contentType)
      setPreviewBlob(blob)
      if (contentType.startsWith('text/plain')) {
        const text = await blob.text()
        setPreviewText(text)
        setPreviewUrl(null)
      } else {
        setPreviewText(null)
        setPreviewUrl(URL.createObjectURL(blob))
      }
      void queryClient.invalidateQueries({ queryKey: ['audit', 'document', documentId] })
    } catch (err) {
      const msg = extractApiError(err).message
      setPreviewError(msg)
      pushToast({
        title: 'View denied',
        description: msg,
        variant: 'error',
      })
    } finally {
      setLoadingPreview(false)
    }
  }

  useEffect(() => {
    if (
      documentId &&
      doc &&
      canView &&
      !previewBlob &&
      !loadingPreview &&
      !previewError
    ) {
      void handleLoadPreview()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentId, doc?.id, canView])

  const handleDownload = async () => {
    if (!doc) return
    setDownloading(true)
    try {
      await documentsApi.downloadDocument(doc.id, doc.original_filename)
      void queryClient.invalidateQueries({ queryKey: ['audit', 'document', documentId] })
      pushToast({ title: 'Download authorized & started', variant: 'success' })
    } catch (err) {
      pushToast({
        title: 'Download denied',
        description: extractApiError(err).message,
        variant: 'error',
      })
    } finally {
      setDownloading(false)
    }
  }

  const watermarkStamp = [watermarkLabel.trim() || 'TRUSTVAULT', user?.email ?? 'viewer', viewerTimestamp].join(' • ')

  return (
    <AppLayout
      title={doc?.title || doc?.original_filename || 'Secure Document Preview'}
      subtitle="Authenticated server-proxied document viewer with dynamic watermark overlay and Access Timeline."
      actions={
        <Link to="/documents">
          <Button variant="outline" className="rounded-xl">
            <ArrowLeft className="mr-2 size-4" />
            Back to Documents
          </Button>
        </Link>
      }
    >
      {docQuery.error ? (
        <ErrorState error={docQuery.error} onRetry={() => void docQuery.refetch()} />
      ) : docQuery.isLoading || !doc ? (
        <TableSkeleton rows={6} columns={3} />
      ) : (
        <div className="space-y-6">
          {/* Honest security boundary disclosure */}
          <div
            role="note"
            className="flex items-start gap-3 rounded-2xl border border-[#F2A93B]/45 bg-[#FEF6E7]/75 p-4 text-xs text-[#7C4A03]"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[#D9820B]" />
            <div>
              <p className="font-semibold text-[#18243A]">
                Browser Viewer Control Boundary
              </p>
              <p className="mt-0.5 leading-relaxed">
                Dynamic watermarks and print/copy deterrents reduce accidental leakage, but browser UI controls cannot prevent OS screenshots, screen recording, or external photography. TrustVault guarantees server-side authorization on `/view` vs `/download` and immediate cutoff upon revocation.
              </p>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-12">
            {/* Document Metadata & Viewer Controls */}
            <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs lg:col-span-8">
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <CardTitle className="text-lg font-semibold text-[#18243A]">
                      {doc.title || doc.original_filename}
                    </CardTitle>
                    <CardDescription>{doc.original_filename}</CardDescription>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge tone={canDownload ? 'success' : 'warning'}>
                      Access: {doc.access_level.toUpperCase()}
                    </StatusBadge>
                    {!canDownload ? (
                      <StatusBadge tone="danger">Download Blocked</StatusBadge>
                    ) : null}
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <dl className="grid gap-3 sm:grid-cols-4">
                  <div className="rounded-xl bg-[#F5F7FB] p-3">
                    <dt className="text-[11px] font-medium text-[#69758A]">Type</dt>
                    <dd className="mt-1 text-sm font-semibold text-[#18243A]">
                      {formatMimeLabel(doc.mime_type)}
                    </dd>
                  </div>
                  <div className="rounded-xl bg-[#F5F7FB] p-3">
                    <dt className="text-[11px] font-medium text-[#69758A]">Size</dt>
                    <dd className="mt-1 text-sm font-semibold text-[#18243A]">
                      {formatBytes(doc.file_size)}
                    </dd>
                  </div>
                  <div className="rounded-xl bg-[#F5F7FB] p-3">
                    <dt className="text-[11px] font-medium text-[#69758A]">Uploaded</dt>
                    <dd className="mt-1 text-xs font-semibold text-[#18243A]">
                      {formatDateTime(doc.created_at)}
                    </dd>
                  </div>
                  <div className="rounded-xl bg-[#F5F7FB] p-3">
                    <dt className="text-[11px] font-medium text-[#69758A]">Active Shares</dt>
                    <dd className="mt-1 text-sm font-semibold text-[#18243A]">
                      {doc.active_share_count}
                    </dd>
                  </div>
                </dl>

                <div className="rounded-xl border border-[#DCE3F0] bg-[#F5F7FB] p-3">
                  <div className="flex items-center gap-2 text-xs font-medium text-[#69758A]">
                    <ShieldCheck className="size-4 text-[#16A36A]" />
                    <span>SHA-256 Integrity Checksum</span>
                  </div>
                  <p className="mt-1 break-all font-mono text-xs text-[#18243A]">
                    {doc.checksum_sha256}
                  </p>
                </div>

                {/* Action Bar */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#EDF1F8] pt-3">
                  <div className="flex flex-wrap gap-2">
                    <Button
                      onClick={() => void handleLoadPreview()}
                      disabled={loadingPreview}
                      className="rounded-xl bg-[#3157D5] text-white hover:bg-[#2748B5]"
                    >
                      <Eye className="mr-2 size-4" />
                      {loadingPreview ? 'Streaming from R2...' : 'Load Watermarked Preview'}
                    </Button>

                    {canDownload ? (
                      <Button
                        onClick={() => void handleDownload()}
                        disabled={downloading}
                        variant="outline"
                        className="rounded-xl border-[#101B35] text-[#101B35]"
                      >
                        <Download className="mr-2 size-4" />
                        {downloading ? 'Downloading...' : 'Download File'}
                      </Button>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-xl border border-[#F2A93B]/40 bg-[#FEF6E7] px-3 py-2 text-xs font-medium text-[#9A5F0A]">
                        <Lock className="size-3.5" />
                        Downloading is disabled by the document owner.
                      </span>
                    )}
                  </div>
                </div>

                {/* Watermark & Deterrent Options */}
                <div className="grid gap-3 rounded-xl border border-[#DCE3F0] bg-[#F5F7FB]/70 p-3 sm:grid-cols-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[#18243A]">Dynamic Watermark</span>
                    <Switch checked={showWatermark} onCheckedChange={setShowWatermark} />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[#18243A]">Deter Copy/Print</span>
                    <Switch checked={restrictCopyPrint} onCheckedChange={setRestrictCopyPrint} />
                  </div>
                  <div className="flex items-center gap-2">
                    <Label htmlFor="viewer-wm" className="sr-only">Watermark text</Label>
                    <Input
                      id="viewer-wm"
                      value={watermarkLabel}
                      onChange={(e) => setWatermarkLabel(e.target.value)}
                      className="h-8 text-xs"
                      placeholder="Watermark text"
                    />
                  </div>
                </div>

                {/* Protected Inline Preview Frame */}
                <div
                  onContextMenu={(e) => {
                    if (restrictCopyPrint) e.preventDefault()
                  }}
                  className={`relative min-h-[380px] overflow-hidden rounded-2xl border border-[#DCE3F0] bg-white ${
                    restrictCopyPrint ? 'select-none tv-no-print' : ''
                  }`}
                >
                  {showWatermark && (previewText !== null || previewUrl) ? (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 z-10 grid grid-cols-2 items-center justify-items-center gap-10 overflow-hidden opacity-25"
                    >
                      {Array.from({ length: 6 }).map((_, idx) => (
                        <span
                          key={idx}
                          className="-rotate-24 text-center text-xs font-bold tracking-widest text-[#3157D5]"
                        >
                          {watermarkStamp}
                        </span>
                      ))}
                    </div>
                  ) : null}

                  {previewError ? (
                    <div className="flex min-h-[260px] flex-col items-center justify-center p-6 text-center">
                      <Lock className="mb-2 size-8 text-[#DC4555]" />
                      <p className="text-sm font-semibold text-[#18243A]">Preview unavailable</p>
                      <p className="mt-1 text-xs text-[#69758A]">{previewError}</p>
                    </div>
                  ) : previewText !== null ? (
                    <pre className="relative z-0 max-h-[540px] overflow-auto p-6 font-mono text-xs leading-relaxed text-[#18243A]">
                      {previewText}
                    </pre>
                  ) : previewBlob && previewMime?.includes('pdf') ? (
                    <PdfDocumentViewer
                      blob={previewBlob}
                      title={doc.title ?? doc.original_filename}
                    />
                  ) : previewUrl && previewMime?.startsWith('image/') ? (
                    <div className="relative z-0 flex justify-center bg-[#F5F7FB] p-4">
                      <img
                        src={previewUrl}
                        alt={doc.original_filename}
                        draggable={!restrictCopyPrint}
                        className="max-h-[560px] rounded-xl object-contain shadow-xs"
                      />
                    </div>
                  ) : previewUrl && previewMime === 'application/pdf' ? (
                    <iframe
                      title={doc.original_filename}
                      src={`${previewUrl}${canDownload ? '' : '#toolbar=0&navpanes=0'}`}
                      className="relative z-0 h-[620px] w-full"
                    />
                  ) : previewUrl ? (
                    <div className="relative z-0 flex h-[380px] flex-col items-center justify-center p-6 text-center">
                      <FileText className="mb-3 size-10 text-[#3157D5]" />
                      <p className="text-sm font-medium text-[#18243A]">
                        Inline browser rendering is not supported for {formatMimeLabel(doc.mime_type)} files.
                      </p>
                      <p className="mt-1 text-xs text-[#69758A]">
                        Use Download File above when authorized.
                      </p>
                    </div>
                  ) : (
                    <div className="flex h-[380px] flex-col items-center justify-center p-6 text-center">
                      <Eye className="mb-3 size-10 text-[#CFD8EA]" />
                      <p className="text-sm font-medium text-[#18243A]">
                        Click “Load Watermarked Preview” to stream via FastAPI
                      </p>
                      <p className="mt-1 text-xs text-[#69758A]">
                        Bytes remain in private Cloudflare R2 until an authorized view event is recorded.
                      </p>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>

            {/* Right Rail: Management & Access Timeline */}
            <div className="space-y-6 lg:col-span-4">
              {canManage ? (
                <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
                  <CardHeader>
                    <CardTitle className="text-base font-semibold text-[#18243A]">
                      Owner Governance
                    </CardTitle>
                    <CardDescription>
                      Manage active shares, revoke access, or inspect audit logs.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-2.5">
                    <Link to={`/documents/${doc.id}/share`} className="block">
                      <Button className="w-full justify-start rounded-xl bg-[#3157D5] text-white hover:bg-[#2748B5]">
                        <Share2 className="mr-2 size-4" />
                        Open 6-Step Share Wizard
                      </Button>
                    </Link>
                    <Link to={`/documents/${doc.id}/permissions`} className="block">
                      <Button variant="outline" className="w-full justify-start rounded-xl">
                        <Settings2 className="mr-2 size-4" />
                        Manage Permissions ({doc.active_share_count})
                      </Button>
                    </Link>
                    <Link to={`/documents/${doc.id}/audit`} className="block">
                      <Button variant="outline" className="w-full justify-start rounded-xl">
                        <ScrollText className="mr-2 size-4" />
                        Full Document Audit Trail
                      </Button>
                    </Link>
                    <Button
                      variant="outline"
                      className="w-full justify-start rounded-xl border-[#DC4555]/30 text-[#DC4555] hover:bg-[#FEEBEE]"
                      onClick={() => setDeleteOpen(true)}
                    >
                      <Trash2 className="mr-2 size-4" />
                      Delete Document
                    </Button>
                  </CardContent>
                </Card>
              ) : (
                <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
                  <CardHeader>
                    <CardTitle className="text-base font-semibold text-[#18243A]">
                      Recipient Grant Details
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2 text-xs text-[#69758A]">
                    <p>
                      Your current server-enforced permission:{' '}
                      <strong className="text-[#18243A] uppercase">{doc.access_level}</strong>
                    </p>
                    <p>
                      Owner-only sharing controls and full document audit logs remain hidden by least privilege.
                    </p>
                  </CardContent>
                </Card>
              )}

              {canManage ? (
                <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
                  <CardHeader>
                    <CardTitle className="text-base font-semibold text-[#18243A]">
                      Access Timeline
                    </CardTitle>
                    <CardDescription>
                      Chronological grant, view, download, and revocation ledger
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="max-h-[420px] overflow-y-auto">
                    <AccessTimeline entries={docAuditQuery.data?.items ?? []} />
                  </CardContent>
                </Card>
              ) : null}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete document permanently?"
        description="This deletes the object from private Cloudflare R2 and revokes all active shares immediately."
        confirmLabel="Delete Document"
        isPending={deleteMutation.isPending}
        onConfirm={() => deleteMutation.mutate()}
      />
    </AppLayout>
  )
}
