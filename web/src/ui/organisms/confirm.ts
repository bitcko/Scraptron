import { createContext, useContext } from 'react'

export interface ConfirmOptions {
  title: string
  body?: string
  confirm: string
  cancel: string
  danger?: boolean
}

/** Filled by `ConfirmProvider`; kept apart from the components so fast refresh keeps working. */
export const ConfirmCtx = createContext<((o: ConfirmOptions) => Promise<boolean>) | null>(null)

/** `await confirm({ title, body, confirm, cancel, danger })`: true when the person agreed. */
export function useConfirm() {
  const c = useContext(ConfirmCtx)
  if (!c) throw new Error('useConfirm outside <ConfirmProvider>')
  return c
}
