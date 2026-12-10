import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Eye, EyeOff, KeyRound } from 'lucide-react'
import { PendingApiNotice } from '@/components/common/PendingApiNotice'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useToast } from '@/context/ToastContext'
import { AuthSplitLayout } from '@/pages/auth/AuthSplitLayout'

const resetSchema = z
  .object({
    token: z.string().trim().min(16, 'Enter the single-use recovery token.'),
    password: z.string().min(12, 'New password must be at least 12 characters.'),
    confirmPassword: z.string(),
  })
  .refine((v) => v.password === v.confirmPassword, {
    message: 'Passwords do not match.',
    path: ['confirmPassword'],
  })

export function ResetPasswordPage() {
  const { pushToast } = useToast()
  const [showPw, setShowPw] = useState(false)
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<z.infer<typeof resetSchema>>({ resolver: zodResolver(resetSchema) })

  const onSubmit = () => {
    pushToast({
      title: 'Reset endpoint pending backend support',
      description: 'Requires POST /api/auth/reset-password.',
      variant: 'warning',
    })
  }

  return (
    <AuthSplitLayout
      title="Set a new passphrase"
      subtitle="Password resets invalidate all active sessions and emit an audit log entry once connected."
    >
      <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-sm">
        <CardContent className="space-y-4 pt-6">
          <PendingApiNotice
            title="Password Reset Execution Pending"
            endpoint="POST /api/auth/reset-password"
            description="Validation enforces TrustVault's 12-character Argon2id policy; submitting requires backend token verification."
          />
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <div className="space-y-1.5">
              <Label htmlFor="reset-token">Recovery Token</Label>
              <Input id="reset-token" placeholder="Paste one-time token" {...register('token')} />
              {errors.token ? <p className="text-xs text-[#DC4555]">{errors.token.message}</p> : null}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-password">New Password</Label>
              <div className="relative">
                <Input
                  id="new-password"
                  type={showPw ? 'text' : 'password'}
                  placeholder="Minimum 12 characters"
                  className="pr-10"
                  {...register('password')}
                />
                <button
                  type="button"
                  onClick={() => setShowPw((p) => !p)}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 p-1 text-[#69758A]"
                  aria-label="Toggle password visibility"
                >
                  {showPw ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
              {errors.password ? <p className="text-xs text-[#DC4555]">{errors.password.message}</p> : null}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="confirm-new-password">Confirm New Password</Label>
              <Input id="confirm-new-password" type="password" {...register('confirmPassword')} />
              {errors.confirmPassword ? (
                <p className="text-xs text-[#DC4555]">{errors.confirmPassword.message}</p>
              ) : null}
            </div>
            <Button type="submit" className="h-10 w-full rounded-xl bg-[#3157D5] text-white hover:bg-[#2748B5]">
              <KeyRound className="mr-2 size-4" />
              Confirm Password Reset
            </Button>
          </form>
          <p className="border-t border-[#EDF1F8] pt-4 text-center text-xs text-[#69758A]">
            <Link to="/login" className="font-medium text-[#3157D5] hover:underline">
              Return to Sign In
            </Link>
          </p>
        </CardContent>
      </Card>
    </AuthSplitLayout>
  )
}
