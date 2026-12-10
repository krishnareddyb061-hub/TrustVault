import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Download,
  Eye,
  FilePenLine,
  FileText,
  LayoutGrid,
  List,
  ScrollText,
  Search,
  Settings2,
  Share2,
  Trash2,
  Upload,
} from 'lucide-react'
import { DocumentVaultIllustration } from '@/assets/SecurityIllustrations'
import { AppLayout } from '@/components/AppLayout'
import { PendingApiNotice } from '@/components/common/PendingApiNotice'
import { StatusBadge } from '@/components/common/StatusBadge'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { ErrorState } from '@/components/ErrorState'
import { TableSkeleton } from '@/components/TableSkeleton'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { documentsApi, extractApiError } from '@/lib/api'
import { formatBytes, formatDateTime, formatMimeLabel } from '@/lib/format'
import type { DocumentItem } from '@/types/api'

type ViewMode = 'list' | 'grid'
type StatusFilter = 'all' | 'private' | 'shared'
type SortKey = 'newest' | 'oldest' | 'size_desc' | 'name_asc'

export function MyDocumentsPage() {
  const { user } = useAuth()
  const { pushToast } = useToast()
  const queryClient = useQueryClient()
  const [searchParams] = useSearchParams()

  const [viewMode, setViewMode] = useState<ViewMode>('list')
  const [search, setSearch] = useState(searchParams.get('q') ?? '')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [typeFilter, setTypeFilter] = useState<string>('all')
  const [sortBy, setSortBy] = useState<SortKey>('newest')

  const [deleteTarget, setDeleteTarget] = useState<DocumentItem | null>(null)
  const [renameTarget, setRenameTarget] = useState<DocumentItem | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [downloadingId, setDownloadingId] = useState<string | null>(null)

  const ownedQuery = useQuery({
    queryKey: ['documents', 'owned'],
    queryFn: documentsApi.listOwned,
  })

  const deleteMutation = useMutation({
    mutationFn: (docId: string) => documentsApi.deleteDocument(docId),
    onSuccess: () => {
      pushToast({
        title: 'Document deleted',
        description: 'Removed from private storage and active shares revoked.',
        variant: 'success',
      })
      setDeleteTarget(null)
      void queryClient.invalidateQueries({ queryKey: ['documents', 'owned'] })
      void queryClient.invalidateQueries({ queryKey: ['audit', 'me'] })
    },
    onError: (err) => {
      pushToast({
        title: 'Delete failed',
        description: extractApiError(err).message,
        variant: 'error',
      })
    },
  })

  const filteredDocs = useMemo(() => {
    const items = ownedQuery.data?.items ?? []
    const needle = search.trim().toLowerCase()
    const list = items.filter((doc) => {
      if (needle) {
        const titleMatch = (doc.title ?? '').toLowerCase().includes(needle)
        const fileMatch = doc.original_filename.toLowerCase().includes(needle)
        if (!titleMatch && !fileMatch) return false
      }
      if (statusFilter === 'private' && doc.active_share_count > 0) return false
      if (statusFilter === 'shared' && doc.active_share_count === 0) return false
      if (typeFilter !== 'all') {
        const mimeLabel = formatMimeLabel(doc.mime_type).toLowerCase()
        if (mimeLabel !== typeFilter.toLowerCase()) return false
      }
      return true
    })

    return [...list].sort((a, b) => {
      if (sortBy === 'oldest') {
        return new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
      }
      if (sortBy === 'size_desc') {
        return b.file_size - a.file_size
      }
      if (sortBy === 'name_asc') {
        return (a.title || a.original_filename).localeCompare(b.title || b.original_filename)
      }
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    })
  }, [ownedQuery.data?.items, search, statusFilter, typeFilter, sortBy])

  const handleDownload = async (doc: DocumentItem) => {
    setDownloadingId(doc.id)
    try {
      await documentsApi.downloadDocument(doc.id, doc.original_filename)
      pushToast({ title: 'Download started', description: doc.original_filename, variant: 'success' })
    } catch (err) {
      pushToast({
        title: 'Download failed',
        description: extractApiError(err).message,
        variant: 'error',
      })
    } finally {
      setDownloadingId(null)
    }
  }

  return (
    <AppLayout
      title="Document Management"
      subtitle="Browse, filter, preview, share, and govern documents owned by your account in private Cloudflare R2."
      actions={
        <Link to="/upload">
          <Button className="rounded-xl bg-[#3157D5] text-white hover:bg-[#2748B5]">
            <Upload className="mr-2 size-4" />
            Upload Document
          </Button>
        </Link>
      }
    >
      {ownedQuery.error ? (
        <ErrorState error={ownedQuery.error} onRetry={() => void ownedQuery.refetch()} />
      ) : ownedQuery.isLoading ? (
        <TableSkeleton rows={5} columns={5} />
      ) : !ownedQuery.data || ownedQuery.data.items.length === 0 ? (
        <Card className="rounded-2xl border-[#DCE3F0] bg-white py-12 text-center">
          <CardContent className="flex flex-col items-center">
            <DocumentVaultIllustration className="mb-4 w-44" />
            <h2 className="text-lg font-semibold text-[#18243A]">Your vault is empty</h2>
            <p className="mt-1 max-w-md text-sm text-[#69758A]">
              Upload confidential PDFs, spreadsheets, Word docs, or images into private R2 storage.
            </p>
            <Link to="/upload" className="mt-5">
              <Button className="rounded-xl bg-[#3157D5] text-white hover:bg-[#2748B5]">
                Upload First Document
              </Button>
            </Link>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {/* Toolbar */}
          <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
            <CardContent className="flex flex-col gap-3 pt-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[#69758A]" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter by title or filename..."
                  aria-label="Filter documents"
                  className="pl-9"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filter by sharing status"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                  className="h-9 rounded-lg border border-[#DCE3F0] bg-white px-3 text-xs font-medium text-[#18243A]"
                >
                  <option value="all">All Statuses</option>
                  <option value="private">Private Only</option>
                  <option value="shared">Shared Only</option>
                </select>

                <select
                  aria-label="Filter by file type"
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value)}
                  className="h-9 rounded-lg border border-[#DCE3F0] bg-white px-3 text-xs font-medium text-[#18243A]"
                >
                  <option value="all">All Types</option>
                  <option value="PDF">PDF</option>
                  <option value="PNG">PNG</option>
                  <option value="JPEG">JPEG</option>
                  <option value="TXT">TXT</option>
                  <option value="DOCX">DOCX</option>
                  <option value="XLSX">XLSX</option>
                </select>

                <select
                  aria-label="Sort documents"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortKey)}
                  className="h-9 rounded-lg border border-[#DCE3F0] bg-white px-3 text-xs font-medium text-[#18243A]"
                >
                  <option value="newest">Newest First</option>
                  <option value="oldest">Oldest First</option>
                  <option value="size_desc">Largest Size</option>
                  <option value="name_asc">Name (A-Z)</option>
                </select>

                <div className="inline-flex rounded-lg border border-[#DCE3F0] bg-[#F5F7FB] p-0.5">
                  <button
                    type="button"
                    onClick={() => setViewMode('list')}
                    aria-label="List view"
                    className={`rounded-md p-1.5 ${
                      viewMode === 'list' ? 'bg-white text-[#101B35] shadow-xs' : 'text-[#69758A]'
                    }`}
                  >
                    <List className="size-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('grid')}
                    aria-label="Grid view"
                    className={`rounded-md p-1.5 ${
                      viewMode === 'grid' ? 'bg-white text-[#101B35] shadow-xs' : 'text-[#69758A]'
                    }`}
                  >
                    <LayoutGrid className="size-4" />
                  </button>
                </div>
              </div>
            </CardContent>
          </Card>

          {filteredDocs.length === 0 ? (
            <Card className="rounded-2xl border-[#DCE3F0] bg-white py-10 text-center">
              <p className="text-sm font-medium text-[#18243A]">No documents match the current filters.</p>
              <Button
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={() => {
                  setSearch('')
                  setStatusFilter('all')
                  setTypeFilter('all')
                }}
              >
                Reset Filters
              </Button>
            </Card>
          ) : viewMode === 'grid' ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filteredDocs.map((doc) => (
                <Card key={doc.id} className="flex flex-col justify-between rounded-2xl border-[#DCE3F0] bg-white shadow-xs transition-shadow hover:shadow-md">
                  <CardContent className="space-y-4 pt-5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#EBF0FB] text-[#3157D5]">
                        <FileText className="size-5" />
                      </div>
                      {doc.active_share_count > 0 ? (
                        <StatusBadge tone="royal">Shared ({doc.active_share_count})</StatusBadge>
                      ) : (
                        <StatusBadge tone="neutral">Private</StatusBadge>
                      )}
                    </div>
                    <div>
                      <Link
                        to={`/documents/${doc.id}`}
                        className="line-clamp-1 font-semibold text-[#18243A] hover:text-[#3157D5] hover:underline"
                      >
                        {doc.title || doc.original_filename}
                      </Link>
                      <p className="mt-0.5 truncate text-xs text-[#69758A]">
                        {doc.original_filename} • {formatMimeLabel(doc.mime_type)} • {formatBytes(doc.file_size)}
                      </p>
                      <p className="mt-1 text-[11px] text-[#69758A]">
                        Owner: {user?.name ?? 'You'} • {formatDateTime(doc.created_at)}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5 border-t border-[#EDF1F8] pt-3">
                      <Link to={`/documents/${doc.id}`}>
                        <Button variant="outline" size="sm" className="rounded-lg">
                          <Eye className="mr-1 size-3.5" />
                          Preview
                        </Button>
                      </Link>
                      <Link to={`/documents/${doc.id}/share`}>
                        <Button variant="outline" size="sm" className="rounded-lg">
                          <Share2 className="mr-1 size-3.5" />
                          Share
                        </Button>
                      </Link>
                      <Button
                        variant="outline"
                        size="sm"
                        className="rounded-lg"
                        onClick={() => void handleDownload(doc)}
                        disabled={downloadingId === doc.id}
                      >
                        <Download className="size-3.5" />
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="rounded-lg text-[#DC4555] hover:bg-[#FEEBEE]"
                        onClick={() => setDeleteTarget(doc)}
                        aria-label={`Delete ${doc.original_filename}`}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : (
            <div className="overflow-hidden rounded-2xl border border-[#DCE3F0] bg-white shadow-xs">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader className="bg-[#F5F7FB]">
                    <TableRow>
                      <TableHead>Document</TableHead>
                      <TableHead>Owner</TableHead>
                      <TableHead>Upload Date</TableHead>
                      <TableHead>Type & Size</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredDocs.map((doc) => (
                      <TableRow key={doc.id}>
                        <TableCell>
                          <Link
                            to={`/documents/${doc.id}`}
                            className="font-semibold text-[#18243A] hover:text-[#3157D5] hover:underline"
                          >
                            {doc.title || doc.original_filename}
                          </Link>
                          <p className="text-xs text-[#69758A]">{doc.original_filename}</p>
                        </TableCell>
                        <TableCell className="text-xs text-[#69758A]">
                          {user?.name ?? 'You'}
                        </TableCell>
                        <TableCell className="text-xs text-[#69758A]">
                          {formatDateTime(doc.created_at)}
                        </TableCell>
                        <TableCell className="text-xs text-[#69758A]">
                          {formatMimeLabel(doc.mime_type)} • {formatBytes(doc.file_size)}
                        </TableCell>
                        <TableCell>
                          {doc.active_share_count > 0 ? (
                            <StatusBadge tone="royal">Shared ({doc.active_share_count})</StatusBadge>
                          ) : (
                            <StatusBadge tone="neutral">Private</StatusBadge>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex flex-wrap justify-end gap-1.5">
                            <Link to={`/documents/${doc.id}`}>
                              <Button variant="outline" size="sm" className="rounded-lg">
                                <Eye className="mr-1 size-3.5" />
                                Preview
                              </Button>
                            </Link>
                            <Button
                              variant="outline"
                              size="sm"
                              className="rounded-lg"
                              onClick={() => void handleDownload(doc)}
                              disabled={downloadingId === doc.id}
                            >
                              <Download className="mr-1 size-3.5" />
                              {downloadingId === doc.id ? '...' : 'Download'}
                            </Button>
                            <Link to={`/documents/${doc.id}/share`}>
                              <Button variant="outline" size="sm" className="rounded-lg">
                                <Share2 className="mr-1 size-3.5" />
                                Share
                              </Button>
                            </Link>
                            <Button
                              variant="outline"
                              size="sm"
                              className="rounded-lg"
                              title="Rename Document"
                              onClick={() => {
                                setRenameTarget(doc)
                                setRenameDraft(doc.title || doc.original_filename)
                              }}
                            >
                              <FilePenLine className="size-3.5" />
                            </Button>
                            <Link to={`/documents/${doc.id}/permissions`}>
                              <Button variant="outline" size="sm" className="rounded-lg" title="Permissions">
                                <Settings2 className="size-3.5" />
                              </Button>
                            </Link>
                            <Link to={`/documents/${doc.id}/audit`}>
                              <Button variant="outline" size="sm" className="rounded-lg" title="Audit Trail">
                                <ScrollText className="size-3.5" />
                              </Button>
                            </Link>
                            <Button
                              variant="outline"
                              size="sm"
                              className="rounded-lg border-[#DC4555]/30 text-[#DC4555] hover:bg-[#FEEBEE]"
                              onClick={() => setDeleteTarget(doc)}
                              aria-label={`Delete ${doc.original_filename}`}
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Rename Modal (honestly notes missing backend PATCH route) */}
      <Dialog open={Boolean(renameTarget)} onOpenChange={(open) => !open && setRenameTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rename Document Title</DialogTitle>
            <DialogDescription>
              Update the display title for {renameTarget?.original_filename}.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <PendingApiNotice
              compact
              title="Rename endpoint pending backend implementation"
              endpoint="PATCH /api/documents/{document_id}"
              description="FastAPI currently sets title at upload time only."
            />
            <div className="space-y-1.5">
              <Label htmlFor="rename-title">Proposed Document Title</Label>
              <Input
                id="rename-title"
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenameTarget(null)}>
              Close
            </Button>
            <Button
              disabled
              className="bg-[#3157D5] text-white"
              title="Pending backend PATCH /api/documents/{document_id}"
            >
              Save Pending Endpoint
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete document permanently from private vault?"
        description={`"${deleteTarget?.original_filename ?? ''}" will be removed from Cloudflare R2 and all active shares will be revoked immediately. Immutable audit records remain preserved.`}
        confirmLabel="Delete Document"
        isPending={deleteMutation.isPending}
        onConfirm={() => {
          if (deleteTarget) {
            deleteMutation.mutate(deleteTarget.id)
          }
        }}
      />
    </AppLayout>
  )
}
