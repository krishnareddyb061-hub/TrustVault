import { Link } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Smartphone } from 'lucide-react'
import { PendingApiNotice } from '@/components/common/PendingApiNotice'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useToast } from '@/context/ToastContext'
import { AuthSplitLayout } from '@/pages/auth/AuthSplitLayout'

const mfaSchema = z.object({
  totpCode: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit authenticator code.'),
})

export function MfaVerifyPage() {
  const { pushToast } = useToast()
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<z.infer<typeof mfaSchema>>({ resolver: zodResolver(mfaSchema) })

  const onSubmit = () => {
    pushToast({
      title: 'MFA backend challenge pending',
      description: 'Requires POST /api/auth/mfa/verify on the FastAPI backend.',
      variant: 'warning',
    })
  }

  return (
    <AuthSplitLayout
      title="Multi-factor verification"
      subtitle="Step-up TOTP verification for high-sensitivity sharing policies and admin sessions."
    >
      <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-sm">
        <CardContent className="space-y-4 pt-6">
          <PendingApiNotice
            title="TOTP MFA Enforcement Pending"
            endpoint="POST /api/auth/mfa/verify"
            description="Authentication currently runs single-factor Argon2id + HttpOnly session cookies. MFA enrollment and challenge validation are ready on the UI side for backend wiring."
          />

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <div className="space-y-1.5">
              <Label htmlFor="mfa-code">Authenticator 6-digit code</Label>
              <Input
                id="mfa-code"
                inputMode="numeric"
                maxLength={6}
                placeholder="000000"
                className="text-center font-mono text-lg tracking-[0.4em]"
                {...register('totpCode')}
              />
              {errors.totpCode ? (
                <p className="text-xs text-[#DC4555]">{errors.totpCode.message}</p>
              ) : null}
            </div>
            <Button type="submit" className="h-10 w-full rounded-xl bg-[#3157D5] text-white hover:bg-[#2748B5]">
              <Smartphone className="mr-2 size-4" />
              Verify TOTP Code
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
