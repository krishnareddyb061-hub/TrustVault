import { createContext, useCallback, useContext, type ReactNode } from 'react'
import { Toaster, toast } from 'sonner'

export type ToastVariant = 'success' | 'error' | 'warning' | 'info'

export interface ToastMessage {
  id: string
  title: string
  description?: string
  variant: ToastVariant
}

interface ToastContextValue {
  pushToast: (toastItem: Omit<ToastMessage, 'id'>) => void
}

const ToastContext = createContext<ToastContextValue | null>(null)

export function ToastProvider({ children }: { children: ReactNode }) {
  const pushToast = useCallback((item: Omit<ToastMessage, 'id'>) => {
    const options = item.description ? { description: item.description } : undefined
    if (item.variant === 'success') {
      toast.success(item.title, options)
    } else if (item.variant === 'error') {
      toast.error(item.title, options)
    } else if (item.variant === 'warning') {
      toast.warning(item.title, options)
    } else {
      toast.info(item.title, options)
    }
  }, [])

  return (
    <ToastContext.Provider value={{ pushToast }}>
      {children}
      <Toaster position="bottom-right" richColors closeButton duration={4500} />
    </ToastContext.Provider>
  )
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext)
  if (!ctx) {
    throw new Error('useToast must be used within a ToastProvider')
  }
  return ctx
}
