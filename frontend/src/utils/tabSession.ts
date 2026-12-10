const TAB_SESSION_STORAGE_KEY = 'tv_tab_session_token'
const TAB_CSRF_STORAGE_KEY = 'tv_tab_csrf_token'
const TAB_GUARD_CHANNEL = 'trustvault_tab_guard'

// Ephemeral in-memory ID unique to a live JS tab runtime (never persisted across closes/clones).
const TAB_INSTANCE_ID =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`

interface TabGuardMessage {
  type: 'PROBE_TOKEN' | 'TOKEN_ACTIVE'
  token: string
  senderId: string
  targetId?: string
}

/**
 * Store the per-tab session binding secret strictly in `window.sessionStorage`.
 * Security notes:
 * - Never use `localStorage` so logins never persist after tabs or browser windows close.
 * - Never expose session tokens in URL parameters.
 * - Paired with an `HttpOnly` browser-session cookie validated on every backend API request.
 */
export function getTabToken(): string | null {
  try {
    return window.sessionStorage.getItem(TAB_SESSION_STORAGE_KEY)
  } catch {
    return null
  }
}

export function setTabToken(token: string): void {
  try {
    window.sessionStorage.setItem(TAB_SESSION_STORAGE_KEY, token)
  } catch {
    // Fail closed if sessionStorage is unavailable.
  }
}

export function clearTabToken(): void {
  try {
    window.sessionStorage.removeItem(TAB_SESSION_STORAGE_KEY)
    window.sessionStorage.removeItem(TAB_CSRF_STORAGE_KEY)
  } catch {
    // Ignore storage access restrictions on teardown.
  }
}

export function getTabCsrfToken(): string | null {
  try {
    return window.sessionStorage.getItem(TAB_CSRF_STORAGE_KEY)
  } catch {
    return null
  }
}

export function setTabCsrfToken(token: string): void {
  try {
    window.sessionStorage.setItem(TAB_CSRF_STORAGE_KEY, token)
  } catch {
    // Ignore storage access restrictions.
  }
}

function getNavigationType(): string {
  try {
    const entries = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[]
    return entries[0]?.type ?? 'navigate'
  } catch {
    return 'navigate'
  }
}

/**
 * Respond to sibling-tab ownership probes while this tab owns `token`.
 */
export function startTabOwnershipResponder(): () => void {
  if (typeof BroadcastChannel === 'undefined') {
    return () => undefined
  }
  const channel = new BroadcastChannel(TAB_GUARD_CHANNEL)
  const handler = (event: MessageEvent<TabGuardMessage>) => {
    const msg = event.data
    if (!msg || msg.type !== 'PROBE_TOKEN' || msg.senderId === TAB_INSTANCE_ID) {
      return
    }
    const activeToken = getTabToken()
    if (activeToken && activeToken === msg.token) {
      channel.postMessage({
        type: 'TOKEN_ACTIVE',
        token: activeToken,
        senderId: TAB_INSTANCE_ID,
        targetId: msg.senderId,
      } satisfies TabGuardMessage)
    }
  }
  channel.addEventListener('message', handler)
  return () => {
    channel.removeEventListener('message', handler)
    channel.close()
  }
}

/**
 * Detect if a non-reload tab inherited a cloned `sessionStorage` token (e.g. "Duplicate Tab")
 * while the originating tab is still open. Does NOT run on page refresh (`reload`).
 */
export async function isClonedTabTokenActiveElsewhere(token: string): Promise<boolean> {
  if (!token || typeof BroadcastChannel === 'undefined') {
    return false
  }
  if (getNavigationType() === 'reload') {
    return false
  }

  return new Promise<boolean>((resolve) => {
    const channel = new BroadcastChannel(TAB_GUARD_CHANNEL)
    let settled = false

    const finish = (duplicated: boolean) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      channel.removeEventListener('message', onMessage)
      channel.close()
      resolve(duplicated)
    }

    const onMessage = (event: MessageEvent<TabGuardMessage>) => {
      const msg = event.data
      if (
        msg?.type === 'TOKEN_ACTIVE' &&
        msg.token === token &&
        msg.targetId === TAB_INSTANCE_ID
      ) {
        finish(true)
      }
    }

    channel.addEventListener('message', onMessage)
    channel.postMessage({
      type: 'PROBE_TOKEN',
      token,
      senderId: TAB_INSTANCE_ID,
    } satisfies TabGuardMessage)

    const timer = window.setTimeout(() => finish(false), 90)
  })
}
