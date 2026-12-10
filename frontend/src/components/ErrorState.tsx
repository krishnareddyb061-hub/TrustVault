import { AlertTriangle, FileQuestion, Lock, ShieldOff } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { extractApiError } from '@/lib/api'

interface ErrorStateProps {
  error: unknown
  fallbackTitle?: string
  onRetry?: () => void
}

export function ErrorState({ error, fallbackTitle = 'Unable to load data', onRetry }: ErrorStateProps) {
  const parsed = extractApiError(error)

  const is401 = parsed.status === 401
  const is403 = parsed.status === 403
  const is404 = parsed.status === 404

  const Icon = is401 ? Lock : is403 ? ShieldOff : is404 ? FileQuestion : AlertTriangle
  const title = is401
    ? 'Session Expired or Unauthorized'
    : is403
      ? 'Access Denied (403)'
      : is404
        ? 'Resource Not Found (404)'
        : fallbackTitle

  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-white px-6 py-12 text-center shadow-sm">
      <div className="mb-4 flex size-12 items-center justify-center rounded-full bg-slate-100 text-slate-700">
        <Icon className="size-6" />
      </div>
      <h2 className="text-lg font-semibold text-slate-900">{title}</h2>
      <p className="mt-1 max-w-md text-sm text-slate-600">{parsed.message}</p>
      {parsed.requestId ? (
        <p className="mt-2 font-mono text-xs text-slate-400">Request ID: {parsed.requestId}</p>
      ) : null}
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        {is401 ? (
          <Link to="/login">
            <Button>Sign In Again</Button>
          </Link>
        ) : null}
        {onRetry && !is401 && !is403 && !is404 ? (
          <Button variant="outline" onClick={onRetry}>
            Try Again
          </Button>
        ) : null}
        <Link to="/dashboard">
          <Button variant="outline">Back to Dashboard</Button>
        </Link>
      </div>
    </div>
  )
}
