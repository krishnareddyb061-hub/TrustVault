import { useState } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Eye, EyeOff, Lock, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { extractApiError } from '@/lib/api'
import { AuthSplitLayout } from '@/pages/auth/AuthSplitLayout'

const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.'),
  password: z.string().min(1, 'Password is required.'),
})

type LoginFormValues = z.infer<typeof loginSchema>

export function LoginPage() {
  const { isAuthenticated, isLoading, login, expiredMessage, clearExpiredMessage } = useAuth()
  const { pushToast } = useToast()
  const navigate = useNavigate()
  const location = useLocation()
  const [serverError, setServerError] = useState<string | null>(null)
  const [showPassword, setShowPassword] = useState(false)

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
  })

  if (!isLoading && isAuthenticated) {
    return <Navigate to="/dashboard" replace />
  }

  const navState = location.state as { from?: string; expiredMessage?: string } | null
  const from = navState?.from || '/dashboard'
  const sessionBanner = expiredMessage ?? navState?.expiredMessage ?? null

  const onSubmit = async (values: LoginFormValues) => {
    setServerError(null)
    clearExpiredMessage()
    try {
      await login(values)
      pushToast({
        title: 'Authenticated',
        description: 'Secure server-side session established.',
        variant: 'success',
      })
      navigate(from, { replace: true })
    } catch (err) {
      const parsed = extractApiError(err)
      setServerError(parsed.message)
    }
  }

  return (
    <AuthSplitLayout
      title="Sign in to TrustVault"
      subtitle="Verify your identity to establish a server-validated session."
    >
      <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-sm">
        <CardContent className="pt-6">
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
            {sessionBanner && !serverError ? (
              <div
                role="status"
                className="rounded-xl border border-[#F2A93B]/45 bg-[#FEF6E7] px-3.5 py-2.5 text-sm font-medium text-[#7C4A03]"
              >
                {sessionBanner}
              </div>
            ) : null}

            {serverError ? (
              <div
                role="alert"
                className="rounded-xl border border-[#DC4555]/30 bg-[#FEEBEE] px-3.5 py-2.5 text-sm text-[#B42334]"
              >
                {serverError}
              </div>
            ) : null}

            <div className="space-y-1.5">
              <Label htmlFor="email">Work email</Label>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                placeholder="alice@company.com"
                {...register('email')}
              />
              {errors.email ? (
                <p className="text-xs text-[#DC4555]">{errors.email.message}</p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="password">Password</Label>
                <Link
                  to="/forgot-password"
                  className="text-xs font-medium text-[#3157D5] hover:underline"
                >
                  Forgot password?
                </Link>
              </div>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="••••••••••••"
                  className="pr-10"
                  {...register('password')}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-1 text-[#69758A] hover:text-[#18243A]"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
              {errors.password ? (
                <p className="text-xs text-[#DC4555]">{errors.password.message}</p>
              ) : null}
            </div>

            <Button
              type="submit"
              disabled={isSubmitting}
              className="h-10 w-full rounded-xl bg-[#3157D5] text-white hover:bg-[#2748B5]"
            >
              <Lock className="mr-2 size-4" />
              {isSubmitting ? 'Verifying Credentials...' : 'Sign In'}
            </Button>
          </form>

          <div className="mt-5 space-y-2 border-t border-[#EDF1F8] pt-4 text-center text-xs text-[#69758A]">
            <p className="text-sm">
              Need an account?{' '}
              <Link to="/register" className="font-semibold text-[#3157D5] hover:underline">
                Create account
              </Link>
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              <Link to="/verify-email" className="inline-flex items-center gap-1 hover:text-[#18243A]">
                <ShieldCheck className="size-3.5 text-[#36C5F0]" />
                Email verification
              </Link>
              <span>•</span>
              <Link to="/mfa" className="hover:text-[#18243A]">
                MFA checkpoint
              </Link>
            </div>
          </div>
        </CardContent>
      </Card>
    </AuthSplitLayout>
  )
}
