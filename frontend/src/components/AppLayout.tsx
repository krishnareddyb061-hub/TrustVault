import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, NavLink, useNavigate } from 'react-router-dom'
import { MotionConfig, motion } from 'motion/react'
import {
  FolderLock,
  HelpCircle,
  Home,
  KeyRound,
  LayoutDashboard,
  LockKeyhole,
  LogOut,
  Menu,
  ScrollText,
  Search,
  Send,
  Settings,
  Share2,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react'
import { NotificationBell } from '@/components/layout/NotificationBell'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { useNotificationSocket } from '@/hooks/useNotificationSocket'
import type { AuthUser } from '@/types/api'

interface NavItem {
  to: string
  label: string
  icon: typeof LayoutDashboard
  adminOnly?: boolean
}

const PRIMARY_NAV: NavItem[] = [
  { to: '/dashboard', label: 'Overview', icon: LayoutDashboard },
  { to: '/documents', label: 'My Documents', icon: FolderLock },
  { to: '/shared-with-me', label: 'Shared With Me', icon: Share2 },
  { to: '/shared-by-me', label: 'Shared By Me', icon: Send },
  { to: '/access-control', label: 'Access Control', icon: KeyRound },
  { to: '/audit', label: 'Activity Logs', icon: ScrollText },
  { to: '/security', label: 'Security Center', icon: ShieldAlert },
  { to: '/settings', label: 'Settings', icon: Settings },
  { to: '/admin', label: 'Admin Dashboard', icon: ShieldCheck, adminOnly: true },
]

function SidebarContent({
  user,
  onNavigate,
  onOpenLogout,
}: {
  user: AuthUser | null
  onNavigate?: () => void
  onOpenLogout: () => void
}) {
  const visibleNav = PRIMARY_NAV.filter((item) => !item.adminOnly || user?.role === 'admin')

  return (
    <div className="flex h-full flex-col bg-[#101B35] text-slate-100">
      <div className="flex h-16 items-center gap-3 border-b border-[#1E315C] px-5">
        <div className="flex size-9 items-center justify-center rounded-xl bg-[#18284D] text-[#36C5F0] ring-1 ring-[#2B437A]">
          <Shield className="size-5" />
        </div>
        <div className="min-w-0">
          <Link to="/" className="block truncate text-base font-bold tracking-tight text-white">
            TrustVault
          </Link>
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#36C5F0]">
            Zero-Trust Vault
          </p>
        </div>
      </div>

      <div className="border-b border-[#1E315C] px-4 py-2">
        <Link
          to="/"
          onClick={onNavigate}
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-slate-300 transition-colors hover:bg-[#18284D] hover:text-white"
        >
          <Home className="size-3.5 text-[#36C5F0]" />
          <span>Home</span>
        </Link>
      </div>

      <nav aria-label="Workspace navigation" className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
        <p className="px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-400">
          Workspace
        </p>
        {visibleNav.map((item) => {
          const Icon = item.icon
          return (
            <NavLink
              key={item.to}
              to={item.to}
              onClick={onNavigate}
              className={({ isActive }) =>
                `group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all ${
                  isActive
                    ? 'bg-[#3157D5] text-white shadow-sm'
                    : 'text-slate-300 hover:bg-[#18284D] hover:text-white'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <Icon
                    className={`size-4 shrink-0 ${
                      isActive ? 'text-[#36C5F0]' : 'text-slate-400 group-hover:text-[#36C5F0]'
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </>
              )}
            </NavLink>
          )
        })}
      </nav>

      <div className="border-t border-[#1E315C] p-4">
        <Link
          to="/settings"
          onClick={onNavigate}
          className="mb-3 flex items-center gap-3 rounded-xl bg-[#162447] p-2.5 transition-colors hover:bg-[#1D2F5B]"
        >
          <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#3157D5]/30 text-xs font-bold uppercase text-[#36C5F0] ring-1 ring-[#36C5F0]/30">
            {user?.name?.slice(0, 2) ?? 'TV'}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-white">{user?.name}</p>
            <p className="truncate text-xs text-slate-400">{user?.email}</p>
          </div>
          <Badge variant="outline" className="border-[#2E467F] text-[10px] uppercase text-[#36C5F0]">
            {user?.role}
          </Badge>
        </Link>
        <Button
          type="button"
          variant="ghost"
          onClick={onOpenLogout}
          className="w-full justify-start gap-2 rounded-xl text-slate-300 hover:bg-[#18284D] hover:text-white"
        >
          <LogOut className="size-4 text-slate-400" />
          Sign Out
        </Button>
      </div>
    </div>
  )
}

export function AppLayout({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string
  subtitle?: string
  actions?: ReactNode
  children: ReactNode
}) {
  const { user, logout } = useAuth()
  const { pushToast } = useToast()
  const navigate = useNavigate()
  const [mobileOpen, setMobileOpen] = useState(false)
  const [logoutOpen, setLogoutOpen] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)
  const [searchTerm, setSearchTerm] = useState('')
  const [helpOpen, setHelpOpen] = useState(false)

  useNotificationSocket()

  const handleGlobalSearch = (e: FormEvent) => {
    e.preventDefault()
    const trimmed = searchTerm.trim()
    navigate(trimmed ? `/documents?q=${encodeURIComponent(trimmed)}` : '/documents')
  }

  const handleLogout = async () => {
    setLoggingOut(true)
    try {
      await logout()
      pushToast({
        title: 'Signed out safely',
        description: 'Your server-side session token has been revoked.',
        variant: 'info',
      })
      navigate('/login', { replace: true })
    } finally {
      setLoggingOut(false)
      setLogoutOpen(false)
    }
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex min-h-screen bg-[#F5F7FB] text-[#18243A]">
        {/* Desktop sidebar */}
        <aside className="hidden w-64 shrink-0 lg:block">
          <div className="sticky top-0 h-screen">
            <SidebarContent user={user} onOpenLogout={() => setLogoutOpen(true)} />
          </div>
        </aside>

        {/* Mobile drawer */}
        {mobileOpen ? (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <div
              className="fixed inset-0 bg-[#101B35]/65 backdrop-blur-xs"
              onClick={() => setMobileOpen(false)}
            />
            <div className="relative z-50 w-72 max-w-[85vw]">
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="absolute top-4 right-4 rounded-lg p-1.5 text-slate-300 hover:bg-[#18284D] hover:text-white"
                aria-label="Close navigation menu"
              >
                <X className="size-5" />
              </button>
              <SidebarContent
                user={user}
                onNavigate={() => setMobileOpen(false)}
                onOpenLogout={() => setLogoutOpen(true)}
              />
            </div>
          </div>
        ) : null}

        {/* Main workspace */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="tv-no-print sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-[#DCE3F0] bg-white/95 px-4 backdrop-blur-xs sm:px-6 lg:px-8">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => setMobileOpen(true)}
                className="lg:hidden"
                aria-label="Open navigation menu"
              >
                <Menu className="size-5 text-[#18243A]" />
              </Button>

              <form onSubmit={handleGlobalSearch} className="relative hidden max-w-md flex-1 sm:block">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[#69758A]" />
                <input
                  type="search"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search documents by title or filename..."
                  aria-label="Global document search"
                  className="h-9 w-full rounded-xl border border-[#DCE3F0] bg-[#F5F7FB] pr-3 pl-9 text-sm text-[#18243A] placeholder:text-[#69758A] focus:border-[#3157D5] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#3157D5]/20"
                />
              </form>

              <span className="hidden items-center gap-1.5 rounded-full border border-[#DCE3F0] bg-[#F5F7FB] px-3 py-1 text-[11px] font-medium text-[#69758A] xl:inline-flex">
                <LockKeyhole className="size-3.5 text-[#16A36A]" />
                Private R2 • Server AuthZ
              </span>
            </div>

            <div className="relative flex items-center gap-2">
              <NotificationBell />

              {/* Help */}
              <div className="relative">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Security architecture help"
                  onClick={() => setHelpOpen((prev) => !prev)}
                  className="rounded-xl text-[#69758A] hover:bg-[#F5F7FB] hover:text-[#18243A]"
                >
                  <HelpCircle className="size-4" />
                </Button>

                {helpOpen ? (
                  <div className="absolute right-0 mt-2 w-80 rounded-2xl border border-[#DCE3F0] bg-white p-4 text-xs shadow-xl">
                    <p className="font-semibold text-[#18243A]">How TrustVault Enforces Security</p>
                    <ul className="mt-2 space-y-1.5 text-[#69758A]">
                      <li>• Every view/download streams through FastAPI after real-time permission checks.</li>
                      <li>• Revocations take effect immediately with database row locking.</li>
                      <li>• All access events append to an HMAC-chained PostgreSQL audit ledger.</li>
                    </ul>
                    <div className="mt-3 flex justify-end">
                      <Button size="sm" variant="outline" onClick={() => setHelpOpen(false)}>
                        Got it
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>

              <Link to="/upload">
                <Button size="sm" className="rounded-xl bg-[#3157D5] text-white hover:bg-[#2748B5]">
                  <Upload className="mr-1.5 size-3.5" />
                  <span className="hidden sm:inline">Upload Document</span>
                  <span className="sm:hidden">Upload</span>
                </Button>
              </Link>
            </div>
          </header>

          <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
            <motion.div
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2 }}
            >
              <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h1 className="text-2xl font-bold tracking-tight text-[#18243A]">{title}</h1>
                  {subtitle ? <p className="mt-1 text-sm text-[#69758A]">{subtitle}</p> : null}
                </div>
                {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
              </div>
              {children}
            </motion.div>
          </main>
        </div>

        <ConfirmDialog
          open={logoutOpen}
          onOpenChange={setLogoutOpen}
          title="Sign out of TrustVault?"
          description="Signing out immediately revokes your current server-side session token in PostgreSQL."
          confirmLabel="Sign Out"
          destructive={false}
          isPending={loggingOut}
          onConfirm={handleLogout}
        />
      </div>
    </MotionConfig>
  )
}
