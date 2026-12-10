import { useState, type ChangeEvent, type DragEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useQueryClient } from '@tanstack/react-query'
import { FileCheck2, FileUp, ShieldCheck, Upload, X } from 'lucide-react'
import { AppLayout } from '@/components/AppLayout'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { useToast } from '@/context/ToastContext'
import { documentsApi, extractApiError } from '@/lib/api'
import { formatBytes } from '@/lib/format'

const uploadSchema = z.object({
  title: z.string().max(255, 'Title cannot exceed 255 characters.').optional(),
})

type UploadFormValues = z.infer<typeof uploadSchema>

const ALLOWED_EXTENSIONS = ['.pdf', '.png', '.jpg', '.jpeg', '.txt', '.docx', '.xlsx']
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024

export function UploadDocumentPage() {
  const { pushToast } = useToast()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [dragging, setDragging] = useState(false)
  const [fileError, setFileError] = useState<string | null>(null)
  const [serverError, setServerError] = useState<string | null>(null)

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<UploadFormValues>({
    resolver: zodResolver(uploadSchema),
  })

  const validateAndAcceptFile = (file: File | null) => {
    setFileError(null)
    setServerError(null)
    if (!file) {
      setSelectedFile(null)
      return
    }
    const lower = file.name.toLowerCase()
    const hasAllowedExt = ALLOWED_EXTENSIONS.some((ext) => lower.endsWith(ext))
    if (!hasAllowedExt) {
      setFileError(`Allowed extensions: ${ALLOWED_EXTENSIONS.join(', ')}`)
      setSelectedFile(null)
      return
    }
    if (file.size === 0) {
      setFileError('File cannot be empty.')
      setSelectedFile(null)
      return
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setFileError('File exceeds maximum allowed size of 25 MB.')
      setSelectedFile(null)
      return
    }
    setSelectedFile(file)
  }

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    validateAndAcceptFile(e.target.files?.[0] ?? null)
  }

  const handleDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault()
    e.stopPropagation()
    setDragging(false)
    validateAndAcceptFile(e.dataTransfer.files?.[0] ?? null)
  }

  const onSubmit = async (values: UploadFormValues) => {
    setServerError(null)
    if (!selectedFile) {
      setFileError('Please select or drop a file to upload.')
      return
    }
    try {
      const created = await documentsApi.upload(selectedFile, values.title)
      await queryClient.invalidateQueries({ queryKey: ['documents', 'owned'] })
      await queryClient.invalidateQueries({ queryKey: ['audit', 'me'] })
      pushToast({
        title: 'Document stored in private vault',
        description: `${created.original_filename} checksummed and written to Cloudflare R2.`,
        variant: 'success',
      })
      navigate(`/documents/${created.id}`)
    } catch (err) {
      setServerError(extractApiError(err).message)
    }
  }

  return (
    <AppLayout
      title="Upload Confidential Document"
      subtitle="Every upload is checked for file signature consistency, hashed with SHA-256, and stored privately in R2."
    >
      <div className="mx-auto max-w-2xl">
        <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-xs">
          <CardHeader>
            <CardTitle className="text-lg font-semibold text-[#18243A]">
              Zero-Trust Vault Ingestion
            </CardTitle>
            <CardDescription>
              Supported types: PDF, PNG, JPEG, TXT, DOCX, XLSX (up to 25 MB). Private by default.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-5" noValidate>
              {serverError ? (
                <div
                  role="alert"
                  className="rounded-xl border border-[#DC4555]/30 bg-[#FEEBEE] px-3.5 py-2.5 text-sm text-[#B42334]"
                >
                  {serverError}
                </div>
              ) : null}

              <div className="space-y-1.5">
                <Label htmlFor="title">Document Title (optional)</Label>
                <Input
                  id="title"
                  placeholder="e.g. Q4 Security Compliance Audit"
                  {...register('title')}
                />
                {errors.title ? (
                  <p className="text-xs text-[#DC4555]">{errors.title.message}</p>
                ) : null}
              </div>

              <div className="space-y-2">
                <Label htmlFor="file">Drop or Select File</Label>
                <label
                  htmlFor="file"
                  onDragOver={(e) => {
                    e.preventDefault()
                    setDragging(true)
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={handleDrop}
                  className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition-all ${
                    dragging
                      ? 'border-[#3157D5] bg-[#EBF0FB]/70'
                      : 'border-[#CFD8EA] bg-[#F5F7FB] hover:border-[#3157D5] hover:bg-[#EBF0FB]/40'
                  }`}
                >
                  <FileUp className="mb-3 size-9 text-[#3157D5]" />
                  <span className="text-sm font-semibold text-[#18243A]">
                    {selectedFile ? selectedFile.name : 'Drag & drop a document here, or click to browse'}
                  </span>
                  <span className="mt-1 text-xs text-[#69758A]">
                    {selectedFile
                      ? `${formatBytes(selectedFile.size)} • ${selectedFile.type || 'Binary signature verified by server'}`
                      : 'PDF, PNG, JPEG, TXT, DOCX, XLSX • Max 25 MB'}
                  </span>
                  <input
                    id="file"
                    type="file"
                    accept={ALLOWED_EXTENSIONS.join(',')}
                    onChange={handleFileChange}
                    className="sr-only"
                  />
                </label>

                {selectedFile ? (
                  <div className="flex items-center justify-between rounded-xl border border-[#DCE3F0] bg-[#F5F7FB] px-3.5 py-2.5 text-xs">
                    <span className="inline-flex items-center gap-2 font-medium text-[#18243A]">
                      <FileCheck2 className="size-4 text-[#16A36A]" />
                      Ready for upload ({formatBytes(selectedFile.size)})
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedFile(null)}
                      className="rounded p-1 text-[#69758A] hover:bg-white hover:text-[#18243A]"
                      aria-label="Remove selected file"
                    >
                      <X className="size-3.5" />
                    </button>
                  </div>
                ) : null}

                {isSubmitting ? (
                  <div className="space-y-1">
                    <Progress value={75} aria-label="Upload in progress" />
                    <p className="text-xs text-[#3157D5]">
                      Validating binary header, computing SHA-256, and uploading to private R2...
                    </p>
                  </div>
                ) : null}

                {fileError ? <p className="text-xs text-[#DC4555]">{fileError}</p> : null}
              </div>

              <div className="flex items-start gap-2.5 rounded-xl border border-[#DCE3F0] bg-[#F5F7FB] p-3.5 text-xs text-[#69758A]">
                <ShieldCheck className="mt-0.5 size-4 shrink-0 text-[#16A36A]" />
                <span>
                  Filenames are sanitized against path traversal and null bytes; storage objects use random UUID keys inside a private R2 bucket.
                </span>
              </div>

              <div className="flex justify-end gap-3">
                <Button type="button" variant="outline" onClick={() => navigate('/documents')}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={isSubmitting}
                  className="rounded-xl bg-[#3157D5] text-white hover:bg-[#2748B5]"
                >
                  <Upload className="mr-2 size-4" />
                  {isSubmitting ? 'Uploading...' : 'Upload to Private Vault'}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>
    </AppLayout>
  )
}
