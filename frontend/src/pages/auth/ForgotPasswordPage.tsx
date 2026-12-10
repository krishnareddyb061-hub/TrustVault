import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { KeyRound, Mail } from 'lucide-react'
import { PendingApiNotice } from '@/components/common/PendingApiNotice'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useToast } from '@/context/ToastContext'
import { AuthSplitLayout } from '@/pages/auth/AuthSplitLayout'

const schema = z.object({
  email: z.string().trim().email('Enter a valid account email address.'),
})

export function ForgotPasswordPage() {
  const { pushToast } = useToast()
  const [checked, setChecked] = useState(false)
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) })

  const onSubmit = () => {
    setChecked(true)
    pushToast({
      title: 'Recovery endpoint not configured yet',
      description: 'Requires POST /api/auth/forgot-password on the FastAPI backend.',
      variant: 'warning',
    })
  }

  return (
    <AuthSplitLayout
      title="Reset your vault passphrase"
      subtitle="Zero-enumeration recovery workflow designed for time-limited signed reset tokens."
    >
      <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-sm">
        <CardContent className="space-y-4 pt-6">
          <PendingApiNotice
            title="Password Reset Mailer Pending"
            endpoint="POST /api/auth/forgot-password"
            description="The current FastAPI backend enforces Argon2id registration and login without an outbound SMTP password-reset endpoint. Form validation is active; submission displays status honestly without fabricating a reset email."
          />

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <div className="space-y-1.5">
              <Label htmlFor="recovery-email">Registered email address</Label>
              <Input
                id="recovery-email"
                type="email"
                placeholder="alice@company.com"
                {...register('email')}
              />
              {errors.email ? (
                <p className="text-xs text-[#DC4555]">{errors.email.message}</p>
              ) : null}
            </div>

            <Button type="submit" className="h-10 w-full rounded-xl bg-[#3157D5] text-white hover:bg-[#2748B5]">
              <Mail className="mr-2 size-4" />
              Request Recovery Link
            </Button>
          </form>

          {checked ? (
            <p className="rounded-xl bg-[#F5F7FB] p-3 text-xs text-[#69758A]">
              No fake token was generated. Administrators can inspect user state directly in PostgreSQL or wait until outbound recovery endpoints are deployed.
            </p>
          ) : null}

          <div className="flex items-center justify-between border-t border-[#EDF1F8] pt-4 text-xs text-[#69758A]">
            <Link to="/login" className="font-medium text-[#3157D5] hover:underline">
              Back to Sign In
            </Link>
            <Link to="/reset-password" className="inline-flex items-center gap-1 hover:text-[#18243A]">
              <KeyRound className="size-3.5" />
              Have a reset token?
            </Link>
          </div>
        </CardContent>
      </Card>
    </AuthSplitLayout>
  )
}
