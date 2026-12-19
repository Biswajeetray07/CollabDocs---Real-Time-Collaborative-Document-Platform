import { createContext, useContext } from 'react'

export type ToastTone = 'info' | 'success' | 'error'

export interface ToastInput {
  title: string
  description?: string
  tone?: ToastTone
  /** How long it stays on screen; errors default to longer. */
  durationMs?: number
}

export interface ToastApi {
  show: (toast: ToastInput) => void
  success: (title: string, description?: string) => void
  error: (title: string, description?: string) => void
}

export const ToastContext = createContext<ToastApi | null>(null)

/** Short confirmation or error messages in the corner: toast.success('Workspace created'). */
export function useToast(): ToastApi {
  const toast = useContext(ToastContext)
  if (!toast) throw new Error('useToast() must be used inside <ToastProvider>')
  return toast
}
