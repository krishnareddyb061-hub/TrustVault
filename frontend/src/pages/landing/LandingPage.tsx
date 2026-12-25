import { useState } from 'react'
import { Link } from 'react-router-dom'
import { MotionConfig, motion } from 'motion/react'
import {
  Activity,
  ArrowRight,
  Ban,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Eye,
  FileCheck2,
  FileKey2,
  Fingerprint,
  Layers,
  Lock,
  Menu,
  Radar,
  ScrollText,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UploadCloud,
  X,
} from 'lucide-react'
import { HeroVaultIllustration } from '@/assets/SecurityIllustrations'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/context/AuthContext'

const TRUST_HIGHLIGHTS = [
  {
    icon: Lock,
    title: 'Private Cloudflare R2 Storage',
    description:
      'Every upload receives a random UUID object key in a locked private bucket. Zero public URLs or browser-held R2 credentials.',
  },
  {
    icon: FileKey2,
    title: 'Granular Server-Enforced Permissions',
    description:
      'Separate view-only inline streaming from attachment downloads at the API gateway—not by hiding frontend buttons.',
  },
  {
    icon: Ban,
    title: 'Real-Time Row-Locked Revocation',
    description:
      'Revoking a share sets revoked_at inside a transaction with FOR SHARE row locking so subsequent requests fail immediately.',
  },
  {
    icon: ScrollText,
    title: 'HMAC Hash-Chained Audit Ledger',
    description:
      'Append-only PostgreSQL audit logs guarded by DB triggers, advisory locks, and an external HMAC verification key.',
  },
]

const CORE_FEATURES = [
  {
    icon: UploadCloud,
    title: 'Validated Zero-Trust Uploads',
    description: 'Extension, MIME, magic-byte inspection, path-traversal neutralization, and SHA-256 verification on upload.',
  },
  {
    icon: Eye,
    title: 'View-Only vs. Download Split',
    description: 'View-only recipients stream through /view while /download enforces hard 403 rejection.',
  },
  {
    icon: Activity,
    title: 'Per-Document Access Tracking',
    description: 'Inspect sequence-ordered views, downloads, permission changes, and denied attempts in real time.',
  },
  {
    icon: Layers,
    title: 'Dynamic Viewer Watermarking',
    description: 'Project recipient email, timestamp, and custom confidentiality text directly across streamed previews.',
  },
  {
    icon: Clock,
    title: 'Automatic Expiry Enforcement',
    description: 'Configure share deadlines in PostgreSQL that automatically retire expired grants on the next request.',
  },
  {
    icon: Radar,
    title: 'Security Center Telemetry',
    description: 'Surface repeated login failures, post-revocation retries, and expiring shares from real audit events.',
  },
]

const WORKFLOW_STEPS = [
  { step: '01', title: 'Upload', detail: 'File verified via magic bytes & SHA-256, stored under an opaque R2 UUID.' },
  { step: '02', title: 'Configure', detail: 'Choose View Only or Download, set expiration date, and review Trust Score.' },
  { step: '03', title: 'Share', detail: 'Grant recipient-specific access recorded atomically in PostgreSQL.' },
  { step: '04', title: 'Monitor', detail: 'Watch live Access Timeline & HMAC-verified audit ledger updates.' },
  { step: '05', title: 'Revoke', detail: 'Terminate single or all shares in one click with immediate backend enforcement.' },
]

const INNOVATIONS = [
  { icon: Sparkles, title: 'Trust Score for Sharing', detail: 'Advisory risk scoring across permission sensitivity, expiry window, and recipient domain.' },
  { icon: Ban, title: 'Instant Revocation Center', detail: 'Bulk or per-recipient kill switch backed by immediate database checks.' },
  { icon: Activity, title: 'Access Timeline', detail: 'Chronological view of grants, views, downloads, permission edits, and revokes.' },
  { icon: Clock, title: 'Smart Expiry Countdowns', detail: 'Real-time remaining-time badges highlighting expiring shares before blind spots occur.' },
  { icon: Fingerprint, title: 'Recipient Verification Badges', detail: 'Registered identity binding with step-up verification design readiness.' },
  { icon: ShieldAlert, title: 'Access Anomaly Detection', detail: 'Highlights DENIED access attempts and auth failures straight from audit telemetry.' },
  { icon: Eye, title: 'Secure Share Preview', detail: 'See the exact recipient-facing capabilities and restrictions before sending.' },
  { icon: ShieldCheck, title: 'Emergency Lockdown Console', detail: 'Administrative response workflow documented for organization-wide share pauses.' },
]

const FAQ_ITEMS = [
  {
    q: 'Why does TrustVault proxy files instead of issuing long-lived presigned R2 URLs?',
    a: 'A presigned cloud URL cannot be un-minted cleanly once handed to a browser if you revoke access 10 seconds later. Streaming every /view and /download through FastAPI guarantees PostgreSQL ownership, share status, and expiry checks run immediately before bytes flow.',
  },
  {
    q: 'Can view-only mode completely prevent screenshots or camera photos?',
    a: 'No web platform can block operating-system screenshots, screen recorders, or external phone cameras. TrustVault is honest about that boundary: the backend guarantees view-only users never receive an authorized download endpoint and overlays dynamic recipient watermarks to deter leaks.',
  },
  {
    q: 'How does the append-only audit trail detect database tampering?',
    a: 'Each audit row computes a deterministic SHA-256 HMAC using an external server secret chained to the previous sequence entry hash. PostgreSQL BEFORE UPDATE/DELETE/TRUNCATE triggers block mutation, and GET /api/audit/verify validates every sequence link.',
  },
  {
    q: 'Does the UI enforce security or does the backend?',
    a: 'Every permission check lives in the FastAPI backend AuthorizationService. Hiding a download button in React is strictly for UX; direct HTTP requests to /download, /share, or /audit without server authorization always fail with 401 or 403.',
  },
]

const PLANS = [
  {
    name: 'Core Vault',
    price: '$0',
    period: 'Self-hosted open stack',
    highlight: false,
    description: 'Complete server-enforced secure sharing for engineering teams and evaluations.',
    features: [
      'Private Cloudflare R2 proxy streaming',
      'View-only & Download permissions',
      'Instant PostgreSQL revocation',
      'HMAC hash-chained audit logs',
    ],
  },
  {
    name: 'Enterprise Guard',
    price: '$39',
    period: 'per seat / month target',
    highlight: true,
    description: 'Built for security-conscious teams requiring strict sharing governance.',
    features: [
      'Everything in Core Vault',
      'Trust Score & anomaly telemetry',
      'Dynamic recipient watermark overlays',
      'Admin hash-chain verification & lockdown UI',
    ],
  },
  {
    name: 'Regulated Org',
    price: 'Custom',
    period: 'Dedicated deployment',
    highlight: false,
    description: 'Isolated single-tenant deployment with step-up MFA & SIEM anchoring roadmap.',
    features: [
      'External audit checkpoint anchoring',
      'Custom retention & DLP policy hooks',
      'Dedicated PostgreSQL restricted role hardening',
      'Zero-trust SSO / MFA extension ready',
    ],
  },
]

export function LandingPage() {
  const { isAuthenticated } = useAuth()
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [openFaq, setOpenFaq] = useState<number | null>(0)

  return (
    <MotionConfig reducedMotion="user">
      <div id="home" className="min-h-screen bg-[#F5F7FB] text-[#18243A]">
        {/* Navbar */}
        <header className="sticky top-0 z-40 border-b border-[#1E315C]/15 bg-[#101B35]/95 text-white backdrop-blur-md">
          <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
            <a href="#home" className="flex items-center gap-2.5">
              <div className="flex size-9 items-center justify-center rounded-xl bg-[#18284D] text-[#36C5F0] ring-1 ring-[#2B437A]">
                <Shield className="size-5" />
              </div>
              <span className="text-lg font-bold tracking-tight">TrustVault</span>
            </a>

            <nav className="hidden items-center gap-7 text-sm font-medium text-slate-300 md:flex">
              <a href="#home" className="transition-colors hover:text-white">Home</a>
              <a href="#features" className="transition-colors hover:text-white">Features</a>
              <a href="#security-arch" className="transition-colors hover:text-white">Security</a>
              <a href="#how-it-works" className="transition-colors hover:text-white">How It Works</a>
              <a href="#pricing" className="transition-colors hover:text-white">Pricing</a>
            </nav>

            <div className="hidden items-center gap-3 md:flex">
              {isAuthenticated ? (
                <Link to="/dashboard">
                  <Button className="rounded-xl bg-[#3157D5] text-white hover:bg-[#2748B5]">
                    Open Dashboard
                    <ArrowRight className="ml-1.5 size-4" />
                  </Button>
                </Link>
              ) : (
                <>
                  <Link to="/login">
                    <Button variant="ghost" className="text-slate-200 hover:bg-[#18284D] hover:text-white">
                      Login
                    </Button>
                  </Link>
                  <Link to="/register">
                    <Button className="rounded-xl bg-[#3157D5] text-white hover:bg-[#2748B5]">
                      Get Started
                    </Button>
                  </Link>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="rounded-lg p-2 text-slate-200 hover:bg-[#18284D] md:hidden"
              aria-label="Toggle navigation"
            >
              {mobileMenuOpen ? <X className="size-5" /> : <Menu className="size-5" />}
            </button>
          </div>

          {mobileMenuOpen ? (
            <div className="border-t border-[#1E315C] bg-[#101B35] px-4 py-4 md:hidden">
              <div className="flex flex-col space-y-3 text-sm text-slate-200">
                <a href="#home" onClick={() => setMobileMenuOpen(false)}>Home</a>
                <a href="#features" onClick={() => setMobileMenuOpen(false)}>Features</a>
                <a href="#security-arch" onClick={() => setMobileMenuOpen(false)}>Security</a>
                <a href="#how-it-works" onClick={() => setMobileMenuOpen(false)}>How It Works</a>
                <a href="#pricing" onClick={() => setMobileMenuOpen(false)}>Pricing</a>
                <div className="flex gap-2 pt-2">
                  <Link to="/login" className="flex-1">
                    <Button variant="outline" className="w-full border-[#2B437A] bg-transparent text-white">
                      Login
                    </Button>
                  </Link>
                  <Link to="/register" className="flex-1">
                    <Button className="w-full bg-[#3157D5] text-white">Get Started</Button>
                  </Link>
                </div>
              </div>
            </div>
          ) : null}
        </header>

        {/* Hero Section with subtle ambient network backdrop */}
        <section className="relative overflow-hidden bg-[#101B35] py-16 text-white sm:py-24">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 opacity-35"
            style={{
              backgroundImage:
                'radial-gradient(circle at 20% 25%, rgba(54, 197, 240, 0.25), transparent 42%), radial-gradient(circle at 80% 70%, rgba(49, 87, 213, 0.35), transparent 45%)',
            }}
          />
          <div className="relative mx-auto grid max-w-7xl items-center gap-12 px-4 sm:px-6 lg:grid-cols-12 lg:px-8">
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35 }}
              className="space-y-6 lg:col-span-6"
            >
              <div className="inline-flex max-w-full flex-wrap justify-center rounded-2xl border border-[#36C5F0]/40 bg-[#18284D] px-4 py-1.5 text-center text-xs font-semibold text-[#36C5F0] sm:rounded-full sm:text-sm">
                Share with confidence. Control with precision. Prove every action.
              </div>
              <h1 className="break-words text-3xl font-bold leading-tight tracking-tight sm:text-5xl lg:text-6xl">
                Your Documents. Your Rules.{' '}
                <span className="text-[#36C5F0]">Complete Control.</span>
              </h1>
              <p className="max-w-xl text-sm leading-relaxed text-slate-300 sm:text-base lg:text-lg">
                Share confidential documents securely, control every permission, monitor every interaction, and revoke access whenever you need.
              </p>

              <div className="flex w-full flex-col gap-3 pt-1 sm:w-auto sm:flex-row sm:items-center">
                <Link to={isAuthenticated ? '/dashboard' : '/register'} className="w-full sm:w-auto">
                  <Button
                    size="lg"
                    className="h-12 w-full rounded-xl bg-[#3157D5] px-6 text-sm font-semibold text-white shadow-lg shadow-[#3157D5]/30 hover:bg-[#2748B5] sm:w-auto"
                  >
                    {isAuthenticated ? 'Go to Vault Dashboard' : 'Get Started'}
                    <ArrowRight className="ml-2 size-4" />
                  </Button>
                </Link>
                <a href="#security-arch" className="w-full sm:w-auto">
                  <Button
                    size="lg"
                    variant="outline"
                    className="h-12 w-full rounded-xl border-[#334E88] bg-[#18284D]/70 px-6 text-sm font-semibold text-white hover:bg-[#1E315C] sm:w-auto"
                  >
                    Explore Security
                  </Button>
                </a>
              </div>

              <div className="grid w-full grid-cols-1 gap-4 border-t border-[#1E315C] pt-6 text-xs text-slate-300 sm:grid-cols-3">
                <div>
                  <p className="text-base font-bold text-white">Private R2</p>
                  <p>Zero public object URLs</p>
                </div>
                <div>
                  <p className="text-base font-bold text-[#36C5F0]">Argon2id</p>
                  <p>Hashed server sessions</p>
                </div>
                <div>
                  <p className="text-base font-bold text-[#16A36A]">HMAC Chain</p>
                  <p>Trigger-locked audit log</p>
                </div>
              </div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.4, delay: 0.08 }}
              className="lg:col-span-6"
            >
              <HeroVaultIllustration className="mx-auto max-w-xl drop-shadow-2xl" />
            </motion.div>
          </div>
        </section>

        {/* Trust & Security Highlights */}
        <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
          <div className="mb-10 max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#3157D5]">
              Zero-Trust Foundation
            </p>
            <h2 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">
              Security engineered into every request, not bolted onto the UI
            </h2>
          </div>
          <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-4">
            {TRUST_HIGHLIGHTS.map((item) => {
              const Icon = item.icon
              return (
                <div
                  key={item.title}
                  className="rounded-2xl border border-[#DCE3F0] bg-white p-6 shadow-xs transition-shadow hover:shadow-md"
                >
                  <div className="mb-4 flex size-11 items-center justify-center rounded-xl bg-[#EBF0FB] text-[#3157D5]">
                    <Icon className="size-5" />
                  </div>
                  <h3 className="text-base font-semibold text-[#18243A]">{item.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-[#69758A]">{item.description}</p>
                </div>
              )
            })}
          </div>
        </section>

        {/* Feature Showcase */}
        <section id="features" className="border-y border-[#DCE3F0] bg-white py-16">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="mb-10 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#3157D5]">
                  Core Capabilities
                </p>
                <h2 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">
                  Control documents from upload to revocation
                </h2>
              </div>
              <p className="max-w-md text-sm text-[#69758A]">
                Purpose-built workflows for sharing confidential PDFs, contracts, and internal reports safely.
              </p>
            </div>

            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {CORE_FEATURES.map((feat) => {
                const Icon = feat.icon
                return (
                  <div
                    key={feat.title}
                    className="rounded-2xl border border-[#DCE3F0] bg-[#F5F7FB]/55 p-6 transition-all hover:border-[#3157D5]/40 hover:bg-white"
                  >
                    <Icon className="mb-4 size-6 text-[#3157D5]" />
                    <h3 className="text-base font-semibold text-[#18243A]">{feat.title}</h3>
                    <p className="mt-2 text-sm text-[#69758A]">{feat.description}</p>
                  </div>
                )
              })}
            </div>
          </div>
        </section>

        {/* How It Works */}
        <section id="how-it-works" className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
          <div className="mb-10 text-center">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#3157D5]">
              Operational Workflow
            </p>
            <h2 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">
              How TrustVault works in five auditable stages
            </h2>
          </div>

          <div className="grid gap-4 md:grid-cols-5">
            {WORKFLOW_STEPS.map((item) => (
              <div key={item.step} className="rounded-2xl border border-[#DCE3F0] bg-white p-5">
                <span className="inline-flex size-8 items-center justify-center rounded-lg bg-[#101B35] text-xs font-bold text-[#36C5F0]">
                  {item.step}
                </span>
                <h3 className="mt-3 text-base font-semibold text-[#18243A]">{item.title}</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-[#69758A]">{item.detail}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Unique TrustVault Features */}
        <section className="bg-[#101B35] py-16 text-white">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="mb-10 max-w-2xl">
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#36C5F0]">
                Beyond Conventional Sharing
              </p>
              <h2 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">
                Eight differentiated controls built for security transparency
              </h2>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {INNOVATIONS.map((item) => {
                const Icon = item.icon
                return (
                  <div key={item.title} className="rounded-2xl border border-[#24396B] bg-[#16254A]/80 p-5">
                    <Icon className="mb-3 size-5 text-[#36C5F0]" />
                    <h3 className="text-sm font-semibold text-white">{item.title}</h3>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-300">{item.detail}</p>
                  </div>
                )
              })}
            </div>
          </div>
        </section>

        {/* Security Architecture Overview */}
        <section id="security-arch" className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
          <div className="grid gap-8 rounded-3xl border border-[#DCE3F0] bg-white p-8 shadow-xs lg:grid-cols-12 lg:p-10">
            <div className="space-y-4 lg:col-span-6">
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#3157D5]">
                Defense-in-Depth Architecture
              </p>
              <h2 className="text-2xl font-bold tracking-tight text-[#18243A] sm:text-3xl">
                Every security boundary verified end-to-end
              </h2>
              <p className="text-sm leading-relaxed text-[#69758A]">
                Your browser authenticates via an opaque `HttpOnly` cookie and session-bound CSRF token. FastAPI authorizes ownership or active `document_shares` under PostgreSQL row locking before streaming private Cloudflare R2 objects, and records every success or denial atomically in `audit_logs`.
              </p>
              <div className="rounded-xl border border-[#F2A93B]/40 bg-[#FEF6E7]/70 p-4 text-xs text-[#7C4A03]">
                <strong>Honest Security Boundary:</strong> Browser watermarks and print/selection controls deter casual leakage, but cannot prevent OS screenshots or external photography. TrustVault’s guarantee is server-side permission enforcement and instant post-revocation cutoffs.
              </div>
            </div>

            <div className="space-y-3 lg:col-span-6">
              {[
                {
                  label: '1. React + TypeScript Client',
                  detail: 'Strict DTO isolation, CSRF header injection, zero R2 secrets or storage keys.',
                },
                {
                  label: '2. FastAPI AuthZ & Streaming Proxy',
                  detail: 'Content-Security-Policy sandbox headers + inline vs attachment separation.',
                },
                {
                  label: '3. Hardened PostgreSQL 19',
                  detail: 'Trigger-protected append-only audit chain, CHECK constraints & FOR SHARE locks.',
                },
                {
                  label: '4. Private Cloudflare R2 Bucket',
                  detail: 'Random UUID storage keys, magic-byte validation, SHA-256 verification.',
                },
              ].map((layer) => (
                <div
                  key={layer.label}
                  className="flex items-start gap-3 rounded-xl border border-[#DCE3F0] bg-[#F5F7FB] p-4"
                >
                  <FileCheck2 className="mt-0.5 size-5 shrink-0 text-[#16A36A]" />
                  <div>
                    <p className="text-sm font-semibold text-[#18243A]">{layer.label}</p>
                    <p className="mt-0.5 text-xs text-[#69758A]">{layer.detail}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Pricing / Deployment Editions */}
        <section id="pricing" className="border-t border-[#DCE3F0] bg-white py-16">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="mb-10 text-center">
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#3157D5]">
                Deployment Editions
              </p>
              <h2 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">
                Built for security teams at every scale
              </h2>
            </div>

            <div className="grid gap-6 lg:grid-cols-3">
              {PLANS.map((plan) => (
                <div
                  key={plan.name}
                  className={`flex flex-col justify-between rounded-2xl border p-6 ${
                    plan.highlight
                      ? 'border-[#3157D5] bg-[#101B35] text-white shadow-xl'
                      : 'border-[#DCE3F0] bg-[#F5F7FB]/50 text-[#18243A]'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <h3 className="text-lg font-bold">{plan.name}</h3>
                      {plan.highlight ? (
                        <Badge className="bg-[#36C5F0] text-[#101B35]">Recommended</Badge>
                      ) : null}
                    </div>
                    <div className="mt-4 flex items-baseline gap-2">
                      <span className="text-3xl font-bold">{plan.price}</span>
                      <span className={`text-xs ${plan.highlight ? 'text-slate-300' : 'text-[#69758A]'}`}>
                        {plan.period}
                      </span>
                    </div>
                    <p className={`mt-2 text-sm ${plan.highlight ? 'text-slate-300' : 'text-[#69758A]'}`}>
                      {plan.description}
                    </p>
                    <ul className="mt-5 space-y-2.5 text-sm">
                      {plan.features.map((f) => (
                        <li key={f} className="flex items-center gap-2">
                          <Check className={`size-4 shrink-0 ${plan.highlight ? 'text-[#36C5F0]' : 'text-[#16A36A]'}`} />
                          <span>{f}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <Link to="/register" className="mt-6 block">
                    <Button
                      className={`w-full rounded-xl ${
                        plan.highlight
                          ? 'bg-[#3157D5] text-white hover:bg-[#2748B5]'
                          : 'bg-[#101B35] text-white hover:bg-[#18284D]'
                      }`}
                    >
                      Launch Workspace
                    </Button>
                  </Link>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section className="mx-auto max-w-4xl px-4 py-16 sm:px-6 lg:px-8">
          <div className="mb-8 text-center">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#3157D5]">FAQ</p>
            <h2 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">
              Security & Implementation Questions
            </h2>
          </div>

          <div className="space-y-3">
            {FAQ_ITEMS.map((item, idx) => {
              const isOpen = openFaq === idx
              return (
                <div
                  key={item.q}
                  className="overflow-hidden rounded-2xl border border-[#DCE3F0] bg-white"
                >
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenFaq(isOpen ? null : idx)}
                    className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-sm font-semibold text-[#18243A] hover:bg-[#F5F7FB]/70"
                  >
                    <span>{item.q}</span>
                    <ChevronDown
                      className={`size-4 shrink-0 text-[#69758A] transition-transform ${
                        isOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                  {isOpen ? (
                    <div className="border-t border-[#EDF1F8] px-5 py-4 text-sm leading-relaxed text-[#69758A]">
                      {item.a}
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
        </section>

        {/* Footer */}
        <footer className="border-t border-[#1E315C] bg-[#101B35] py-12 text-slate-300">
          <div className="mx-auto flex max-w-7xl flex-col justify-between gap-8 px-4 sm:px-6 md:flex-row lg:px-8">
            <div className="max-w-sm space-y-2">
              <div className="flex items-center gap-2.5 text-white">
                <CheckCircle2 className="size-5 text-[#36C5F0]" />
                <span className="text-lg font-bold">TrustVault</span>
              </div>
              <p className="text-xs leading-relaxed text-slate-400">
                Share with confidence. Control with precision. Prove every action. Zero-trust document sharing backed by FastAPI, PostgreSQL, and Cloudflare R2.
              </p>
            </div>
            <div className="flex flex-wrap gap-8 text-xs">
              <div className="space-y-2">
                <p className="font-semibold uppercase tracking-wider text-white">Platform</p>
                <div className="flex flex-col gap-1.5">
                  <a href="#features" className="hover:text-white">Features</a>
                  <a href="#how-it-works" className="hover:text-white">Workflow</a>
                  <a href="#pricing" className="hover:text-white">Editions</a>
                </div>
              </div>
              <div className="space-y-2">
                <p className="font-semibold uppercase tracking-wider text-white">Access</p>
                <div className="flex flex-col gap-1.5">
                  <Link to="/login" className="hover:text-white">Sign In</Link>
                  <Link to="/register" className="hover:text-white">Create Account</Link>
                  <Link to="/forgot-password" className="hover:text-white">Reset Passphrase</Link>
                </div>
              </div>
            </div>
          </div>
        </footer>
      </div>
    </MotionConfig>
  )
}
