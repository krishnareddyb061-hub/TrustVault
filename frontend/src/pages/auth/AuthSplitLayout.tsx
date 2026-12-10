import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, CheckCircle2, Shield } from 'lucide-react'
import { AuthShieldIllustration } from '@/assets/SecurityIllustrations'

export function AuthSplitLayout({
  title,
  subtitle,
  children,
}: {
  title: string
  subtitle: string
  children: ReactNode
}) {
  return (
    <div className="grid min-h-screen bg-[#F5F7FB] lg:grid-cols-12">
      {/* Left Security Showcase */}
      <div className="relative hidden flex-col justify-between overflow-hidden bg-[#101B35] p-10 text-white lg:col-span-5 lg:flex">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-24 size-80 rounded-full bg-[#36C5F0]/15 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 -left-24 size-80 rounded-full bg-[#3157D5]/25 blur-3xl"
        />

        <div className="relative z-10 flex items-center justify-between">
          <Link to="/" className="inline-flex items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-xl bg-[#18284D] text-[#36C5F0] ring-1 ring-[#2B437A]">
              <Shield className="size-5" />
            </div>
            <div>
              <span className="text-lg font-bold tracking-tight">TrustVault</span>
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#36C5F0]">
                Zero-Trust Platform
              </p>
            </div>
          </Link>
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:bg-[#18284D] hover:text-white"
          >
            <ArrowLeft className="size-3.5" />
            Home
          </Link>
        </div>

        <div className="relative z-10 my-8 space-y-6">
          <AuthShieldIllustration className="mx-auto max-w-sm" />
          <div className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#36C5F0]">
              Share with confidence. Control with precision. Prove every action.
            </p>
            <h2 className="text-2xl font-bold leading-snug tracking-tight text-white">
              Server-enforced access control from upload to instant revocation.
            </h2>
            <ul className="space-y-2 text-sm text-slate-300">
              <li className="flex items-center gap-2">
                <CheckCircle2 className="size-4 shrink-0 text-[#16A36A]" />
                Argon2id password hashing & hashed CSPRNG sessions
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="size-4 shrink-0 text-[#16A36A]" />
                HttpOnly cookies & session-bound CSRF validation
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="size-4 shrink-0 text-[#16A36A]" />
                HMAC hash-chained PostgreSQL audit ledger
              </li>
            </ul>
          </div>
        </div>

        <p className="relative z-10 text-xs text-slate-400">
          Private Cloudflare R2 storage • Never exposed to browser clients
        </p>
      </div>

      {/* Right Auth Form Column */}
      <div className="flex flex-col justify-center px-4 py-10 sm:px-8 lg:col-span-7">
        <div className="mx-auto w-full max-w-md">
          <div className="mb-6 flex items-center justify-between lg:hidden">
            <Link to="/" className="inline-flex items-center gap-2.5">
              <div className="flex size-9 items-center justify-center rounded-xl bg-[#101B35] text-[#36C5F0]">
                <Shield className="size-5" />
              </div>
              <span className="text-lg font-bold text-[#101B35]">TrustVault</span>
            </Link>
            <Link to="/" className="text-xs font-medium text-[#3157D5] hover:underline">
              Back to Home
            </Link>
          </div>

          <div className="mb-6">
            <h1 className="text-2xl font-bold tracking-tight text-[#18243A]">{title}</h1>
            <p className="mt-1.5 text-sm text-[#69758A]">{subtitle}</p>
          </div>

          {children}
        </div>
      </div>
    </div>
  )
}
