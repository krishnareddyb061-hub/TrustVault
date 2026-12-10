import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { authApi, extractApiError, registerSessionExpiredHandler } from '@/lib/api'
import type { AuthSession, AuthUser } from '@/types/api'
import {
  clearTabToken,
  getTabToken,
  isClonedTabTokenActiveElsewhere,
  startTabOwnershipResponder,
} from '@/utils/tabSession'

interface AuthContextValue {
  user: AuthUser | null
  session: AuthSession | null
  isLoading: boolean
  isAuthenticated: boolean
  expiredMessage: string | null
  clearExpiredMessage: () => void
  login: (payload: { email: string; password: string }) => Promise<AuthUser>
  register: (payload: { name: string; email: string; password: string }) => Promise<AuthUser>
  logout: () => Promise<void>
  refreshSession: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export const AUTH_ME_QUERY_KEY = ['auth', 'me'] as const

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const [expiredMessage, setExpiredMessage] = useState<string | null>(null)

  const handleSessionExpired = useCallback(
    (message: string) => {
      clearTabToken()
      setExpiredMessage(message)
      queryClient.setQueryData(AUTH_ME_QUERY_KEY, null)
      queryClient.clear()
    },
    [queryClient],
  )

  useEffect(() => {
    registerSessionExpiredHandler(handleSessionExpired)
    return () => registerSessionExpiredHandler(null)
  }, [handleSessionExpired])

  // Keep responding to duplicate-tab ownership probes while this tab holds a live token.
  useEffect(() => {
    return startTabOwnershipResponder()
  }, [])

  const { data, isLoading, refetch } = useQuery({
    queryKey: AUTH_ME_QUERY_KEY,
    queryFn: async () => {
      const tabToken = getTabToken()
      // Tab isolation: without a per-tab binding secret in sessionStorage, never auto-login from shared cookies.
      if (!tabToken) {
        return null
      }
      // Reject cloned sessionStorage tokens in newly duplicated tabs without disturbing the original tab.
      if (await isClonedTabTokenActiveElsewhere(tabToken)) {
        clearTabToken()
        return null
      }
      try {
        return await authApi.me()
      } catch (err) {
        const parsed = extractApiError(err)
        if (parsed.status === 401) {
          clearTabToken()
          setExpiredMessage('Your session has expired. Please log in again.')
          return null
        }
        throw err
      }
    },
    retry: false,
    staleTime: 30_000,
  })

  // Guard against BFCache restores AND signal best-effort soft tab close on pagehide (canceled automatically on F5 refresh).
  // Never logs out on visibilitychange, blur, focus, or tab switches.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (!getTabToken()) {
        queryClient.setQueryData(AUTH_ME_QUERY_KEY, null)
        queryClient.clear()
      } else if (event.persisted) {
        void refetch()
      }
    }
    const onPageHide = (event: PageTransitionEvent) => {
      if (!event.persisted && getTabToken()) {
        authApi.sendTabCloseKeepalive()
      }
    }
    window.addEventListener('pageshow', onPageShow)
    window.addEventListener('pagehide', onPageHide)
    return () => {
      window.removeEventListener('pageshow', onPageShow)
      window.removeEventListener('pagehide', onPageHide)
    }
  }, [queryClient, refetch])

  const clearExpiredMessage = useCallback(() => {
    setExpiredMessage(null)
  }, [])

  const login = useCallback(
    async (payload: { email: string; password: string }): Promise<AuthUser> => {
      const res = await authApi.login(payload)
      setExpiredMessage(null)
      queryClient.setQueryData(AUTH_ME_QUERY_KEY, { user: res.user, session: res.session })
      return res.user
    },
    [queryClient],
  )

  const register = useCallback(
    async (payload: { name: string; email: string; password: string }): Promise<AuthUser> => {
      const res = await authApi.register(payload)
      return res.user
    },
    [],
  )

  const logout = useCallback(async () => {
    try {
      await authApi.logout()
    } finally {
      clearTabToken()
      setExpiredMessage(null)
      queryClient.setQueryData(AUTH_ME_QUERY_KEY, null)
      queryClient.clear()
    }
  }, [queryClient])

  const refreshSession = useCallback(async () => {
    await refetch()
  }, [refetch])

  const tabBoundAuthenticated = Boolean(data?.user && getTabToken())

  return (
    <AuthContext.Provider
      value={{
        user: tabBoundAuthenticated ? data!.user : null,
        session: tabBoundAuthenticated ? data!.session : null,
        isLoading,
        isAuthenticated: tabBoundAuthenticated,
        expiredMessage,
        clearExpiredMessage,
        login,
        register,
        logout,
        refreshSession,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return ctx
}
