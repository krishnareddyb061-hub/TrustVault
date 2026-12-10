import { useState } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Eye, EyeOff, UserPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { extractApiError } from '@/lib/api'
import { AuthSplitLayout } from '@/pages/auth/AuthSplitLayout'

const registerSchema = z
  .object({
    name: z.string().trim().min(1, 'Full name is required.').max(150, 'Max 150 characters.'),
    email: z.string().trim().email('Enter a valid email address.'),
    password: z
      .string()
      .min(12, 'Password must be at least 12 characters.')
      .max(128, 'Password cannot exceed 128 characters.'),
    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match.',
    path: ['confirmPassword'],
  })

type RegisterFormValues = z.infer<typeof registerSchema>

function computePassphraseScore(pw: string): number {
  let score = 0
  if (pw.length >= 12) score += 40
  else score += Math.min(35, pw.length * 3)
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score += 20
  if (/\d/.test(pw)) score += 20
  if (/[^A-Za-z0-9]/.test(pw)) score += 20
  return Math.min(100, score)
}

export function RegisterPage() {
  const { isAuthenticated, isLoading, register: registerUser } = useAuth()
  const { pushToast } = useToast()
  const navigate = useNavigate()
  const [serverError, setServerError] = useState<string | null>(null)
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)

  const {
    register,
    watch,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RegisterFormValues>({
    resolver: zodResolver(registerSchema),
  })

  if (!isLoading && isAuthenticated) {
    return <Navigate to="/dashboard" replace />
  }

  const watchedPassword = watch('password') ?? ''
  const strength = computePassphraseScore(watchedPassword)

  const onSubmit = async (values: RegisterFormValues) => {
    setServerError(null)
    try {
      await registerUser({
        name: values.name,
        email: values.email,
        password: values.password,
      })
      pushToast({
        title: 'Account created',
        description: 'You can now sign in with your Argon2id-protected credentials.',
        variant: 'success',
      })
      navigate('/login', { replace: true })
    } catch (err) {
      setServerError(extractApiError(err).message)
    }
  }

  return (
    <AuthSplitLayout
      title="Create your TrustVault account"
      subtitle="Credentials are hashed with Argon2id; every registration is logged in the audit chain."
    >
      <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-sm">
        <CardContent className="pt-6">
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
            {serverError ? (
              <div
                role="alert"
                className="rounded-xl border border-[#DC4555]/30 bg-[#FEEBEE] px-3.5 py-2.5 text-sm text-[#B42334]"
              >
                {serverError}
              </div>
            ) : null}

            <div className="space-y-1.5">
              <Label htmlFor="name">Full name</Label>
              <Input id="name" placeholder="Alice Mercer" {...register('name')} />
              {errors.name ? <p className="text-xs text-[#DC4555]">{errors.name.message}</p> : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="email">Work email</Label>
              <Input id="email" type="email" placeholder="alice@company.com" {...register('email')} />
              {errors.email ? (
                <p className="text-xs text-[#DC4555]">{errors.email.message}</p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="password">Password (minimum 12 characters)</Label>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  placeholder="At least 12 characters"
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
              {watchedPassword.length > 0 ? (
                <div className="space-y-1 pt-1">
                  <Progress
                    value={strength}
                    aria-label="Password strength"
                    barClassName={
                      strength >= 80
                        ? 'bg-[#16A36A]'
                        : strength >= 50
                          ? 'bg-[#F2A93B]'
                          : 'bg-[#DC4555]'
                    }
                  />
                  <p className="text-[11px] text-[#69758A]">
                    Passphrase strength:{' '}
                    <span className="font-semibold text-[#18243A]">
                      {strength >= 80 ? 'Strong' : strength >= 50 ? 'Moderate' : 'Too Weak'}
                    </span>
                  </p>
                </div>
              ) : null}
              {errors.password ? (
                <p className="text-xs text-[#DC4555]">{errors.password.message}</p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="confirmPassword">Confirm password</Label>
              <div className="relative">
                <Input
                  id="confirmPassword"
                  type={showConfirm ? 'text' : 'password'}
                  autoComplete="new-password"
                  placeholder="Repeat password"
                  className="pr-10"
                  {...register('confirmPassword')}
                />
                <button
                  type="button"
                  onClick={() => setShowConfirm((prev) => !prev)}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-1 text-[#69758A] hover:text-[#18243A]"
                  aria-label={showConfirm ? 'Hide confirm password' : 'Show confirm password'}
                >
                  {showConfirm ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
              {errors.confirmPassword ? (
                <p className="text-xs text-[#DC4555]">{errors.confirmPassword.message}</p>
              ) : null}
            </div>

            <Button
              type="submit"
              disabled={isSubmitting}
              className="h-10 w-full rounded-xl bg-[#3157D5] text-white hover:bg-[#2748B5]"
            >
              <UserPlus className="mr-2 size-4" />
              {isSubmitting ? 'Creating Account...' : 'Create Account'}
            </Button>
          </form>

          <p className="mt-5 border-t border-[#EDF1F8] pt-4 text-center text-sm text-[#69758A]">
            Already registered?{' '}
            <Link to="/login" className="font-semibold text-[#3157D5] hover:underline">
              Sign in
            </Link>
          </p>
        </CardContent>
      </Card>
    </AuthSplitLayout>
  )
}
