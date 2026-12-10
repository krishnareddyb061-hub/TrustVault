import type { ReactNode } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { AccessDeniedIllustration } from '@/assets/SecurityIllustrations'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/context/AuthContext'
import { getTabToken } from '@/utils/tabSession'

export function ProtectedRoute({
  children,
  requireAdmin = false,
}: {
  children: ReactNode
  requireAdmin?: boolean
}) {
  const { user, isLoading, isAuthenticated, expiredMessage } = useAuth()
  const location = useLocation()
  const hasTabToken = Boolean(getTabToken())

  if (!hasTabToken) {
    return (
      <Navigate
        to="/login"
        state={{ from: location.pathname, expiredMessage }}
        replace
      />
    )
  }

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F5F7FB]">
        <div className="flex flex-col items-center gap-3">
          <div className="size-9 animate-spin rounded-full border-4 border-[#DCE3F0] border-t-[#3157D5]" />
          <p className="text-sm font-medium text-[#69758A]">Verifying TrustVault tab session...</p>
        </div>
      </div>
    )
  }

  if (!isAuthenticated || !user) {
    return (
      <Navigate
        to="/login"
        state={{ from: location.pathname, expiredMessage }}
        replace
      />
    )
  }

  if (requireAdmin && user.role !== 'admin') {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#F5F7FB] px-6 text-center">
        <AccessDeniedIllustration className="mb-3 w-44" />
        <h1 className="text-xl font-bold text-[#18243A]">Administrator Access Required</h1>
        <p className="mt-2 max-w-md text-sm text-[#69758A]">
          This area is restricted to authorized TrustVault administrators and is enforced independently by FastAPI backend policies.
        </p>
        <Link to="/dashboard" className="mt-5">
          <Button className="bg-[#3157D5] text-white hover:bg-[#2748B5]">Return to Dashboard</Button>
        </Link>
      </div>
    )
  }

  return <>{children}</>
}
