import { useEffect, useRef, useState } from 'react'
import * as pdfjsLib from 'pdfjs-dist'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  Maximize2,
  Minimize2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { Button } from '@/components/ui/button'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl

interface PdfDocumentViewerProps {
  blob: Blob
  title: string
}

export function PdfDocumentViewer({ blob, title }: PdfDocumentViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null)
  const [pageNumber, setPageNumber] = useState(1)
  const [numPages, setNumPages] = useState(0)
  const [scale, setScale] = useState(1.15)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [isFullscreen, setIsFullscreen] = useState(false)

  useEffect(() => {
    let cancelled = false
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null
    setLoading(true)
    setError(null)
    setPageNumber(1)

    void (async () => {
      try {
        const buffer = await blob.arrayBuffer()
        loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) })
        const loadedDoc = await loadingTask.promise
        if (cancelled) {
          void loadingTask.destroy()
          return
        }
        setPdfDoc(loadedDoc)
        setNumPages(loadedDoc.numPages)
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to render PDF document.')
        }
      } finally {
        if (!cancelled) {
          setLoading(false)
        }
      }
    })()

    return () => {
      cancelled = true
      if (loadingTask) {
        void loadingTask.destroy()
      }
    }
  }, [blob])

  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return
    let cancelled = false
    let renderTask: pdfjsLib.RenderTask | null = null

    void (async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber)
        if (cancelled || !canvasRef.current) return
        const viewport = page.getViewport({ scale })
        const canvas = canvasRef.current
        const context = canvas.getContext('2d')
        if (!context) return
        canvas.height = viewport.height
        canvas.width = viewport.width
        renderTask = page.render({ canvasContext: context, viewport, canvas })
        await renderTask.promise
      } catch (err) {
        if (!cancelled && (err as { name?: string })?.name !== 'RenderingCancelledException') {
          setError('Failed to render PDF page.')
        }
      }
    })()

    return () => {
      cancelled = true
      renderTask?.cancel()
    }
  }, [pdfDoc, pageNumber, scale])

  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement))
    }
    document.addEventListener('fullscreenchange', onFullscreenChange)
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange)
  }, [])

  const toggleFullscreen = async () => {
    if (!containerRef.current) return
    if (!document.fullscreenElement) {
      await containerRef.current.requestFullscreen()
    } else {
      await document.exitFullscreen()
    }
  }

  return (
    <div
      ref={containerRef}
      className="flex flex-col overflow-hidden rounded-xl border border-[#E2E8F0] bg-[#101B35]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#101B35] px-4 py-2.5 text-white">
        <span className="truncate text-xs font-medium text-white/90">{title}</span>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-white hover:bg-white/10 hover:text-white"
            disabled={pageNumber <= 1 || loading}
            onClick={() => setPageNumber((p) => Math.max(1, p - 1))}
            aria-label="Previous page"
          >
            <ChevronLeft className="size-4" />
          </Button>
          <span className="min-w-[84px] text-center text-xs font-medium text-white/90">
            {numPages > 0 ? `Page ${pageNumber} of ${numPages}` : 'Loading...'}
          </span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-white hover:bg-white/10 hover:text-white"
            disabled={pageNumber >= numPages || loading}
            onClick={() => setPageNumber((p) => Math.min(numPages, p + 1))}
            aria-label="Next page"
          >
            <ChevronRight className="size-4" />
          </Button>
          <div className="mx-1 h-4 w-px bg-white/15" />
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-white hover:bg-white/10 hover:text-white"
            disabled={scale <= 0.6 || loading}
            onClick={() => setScale((s) => Math.max(0.5, Number((s - 0.25).toFixed(2))))}
            aria-label="Zoom out"
          >
            <ZoomOut className="size-4" />
          </Button>
          <span className="min-w-[44px] text-center text-xs text-white/85">
            {Math.round(scale * 100)}%
          </span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-white hover:bg-white/10 hover:text-white"
            disabled={scale >= 2.5 || loading}
            onClick={() => setScale((s) => Math.min(2.5, Number((s + 0.25).toFixed(2))))}
            aria-label="Zoom in"
          >
            <ZoomIn className="size-4" />
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-white hover:bg-white/10 hover:text-white"
            onClick={() => void toggleFullscreen()}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
          >
            {isFullscreen ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
          </Button>
        </div>
      </div>

      <div className="relative flex min-h-[520px] max-h-[75vh] items-start justify-center overflow-auto bg-[#1E293B] p-4">
        {loading && (
          <div className="flex flex-col items-center justify-center py-20 text-white/80">
            <Loader2 className="mb-2 size-6 animate-spin" />
            <p className="text-xs">Rendering PDF securely...</p>
          </div>
        )}
        {error && !loading && (
          <div className="rounded-lg border border-[#DC4555]/40 bg-[#DC4555]/10 px-4 py-3 text-xs text-white">
            {error}
          </div>
        )}
        {!loading && !error && (
          <canvas
            ref={canvasRef}
            className="max-w-full rounded shadow-lg"
            data-testid="pdf-viewer-canvas"
          />
        )}
      </div>
    </div>
  )
}
