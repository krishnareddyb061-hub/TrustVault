import { Link } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { MailCheck } from 'lucide-react'
import { PendingApiNotice } from '@/components/common/PendingApiNotice'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useToast } from '@/context/ToastContext'
import { AuthSplitLayout } from '@/pages/auth/AuthSplitLayout'

const verifySchema = z.object({
  email: z.string().trim().email('Enter a valid work email.'),
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit verification code.'),
})

export function VerifyEmailPage() {
  const { pushToast } = useToast()
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<z.infer<typeof verifySchema>>({ resolver: zodResolver(verifySchema) })

  const onSubmit = () => {
    pushToast({
      title: 'Verification endpoint pending',
      description: 'Requires POST /api/auth/verify-email on the FastAPI backend.',
      variant: 'warning',
    })
  }

  return (
    <AuthSplitLayout
      title="Email recipient verification"
      subtitle="Confirm domain ownership before receiving sensitive documents or elevated roles."
    >
      <Card className="rounded-2xl border-[#DCE3F0] bg-white shadow-sm">
        <CardContent className="space-y-4 pt-6">
          <PendingApiNotice
            title="Email Verification Workflow Pending"
            endpoint="POST /api/auth/verify-email"
            description="Existing registered TrustVault accounts can sign in immediately after /api/auth/register. Challenge-code email verification awaits outbound mailer integration."
          />

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <div className="space-y-1.5">
              <Label htmlFor="verify-email">Email address</Label>
              <Input id="verify-email" type="email" placeholder="recipient@company.com" {...register('email')} />
              {errors.email ? <p className="text-xs text-[#DC4555]">{errors.email.message}</p> : null}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="verify-code">6-digit code</Label>
              <Input id="verify-code" inputMode="numeric" maxLength={6} placeholder="123456" {...register('code')} />
              {errors.code ? <p className="text-xs text-[#DC4555]">{errors.code.message}</p> : null}
            </div>
            <Button type="submit" className="h-10 w-full rounded-xl bg-[#3157D5] text-white hover:bg-[#2748B5]">
              <MailCheck className="mr-2 size-4" />
              Verify Email Address
            </Button>
          </form>

          <p className="border-t border-[#EDF1F8] pt-4 text-center text-xs text-[#69758A]">
            <Link to="/login" className="font-medium text-[#3157D5] hover:underline">
              Back to Sign In
            </Link>
          </p>
        </CardContent>
      </Card>
    </AuthSplitLayout>
  )
}
