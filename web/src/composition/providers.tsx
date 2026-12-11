import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { IntlProvider, useTranslations } from 'use-intl'
import messages from '@/i18n/messages/en.json'
import { LiveEventsProvider } from "@/features/shared/live"
import { ConfirmProvider, Toaster } from "@/ui/organisms"
import { createContainer } from './container'
import { createRemoteContainer, type Container } from './container.remote'
import { ContainerCtx } from './repositories'

function UiProviders({ children }: { children: ReactNode }) {
  const t = useTranslations('Common')
  return (
    <ConfirmProvider closeLabel={t('close')}>
      {children}
      <Toaster />
    </ConfirmProvider>
  )
}

export function AppProviders({ children, container, queryClient }: { children: ReactNode; container?: Container; queryClient?: QueryClient }) {
  // A normal build keeps only the server's repositories: the in-memory ones drop out with the `local` branch.
  const [c] = useState(() => container ?? (import.meta.env.VITE_DATA_MODE === 'local' ? createContainer({ mode: 'local' }) : createRemoteContainer()))
  const [qc] = useState(() => queryClient ?? new QueryClient({ defaultOptions: { queries: { staleTime: 5_000, refetchOnWindowFocus: false, retry: 1 } } }))
  return (
    <ContainerCtx.Provider value={c}>
      <QueryClientProvider client={qc}>
        <IntlProvider locale="en" messages={messages} timeZone={Intl.DateTimeFormat().resolvedOptions().timeZone}>
          <UiProviders>
            <LiveEventsProvider>{children}</LiveEventsProvider>
          </UiProviders>
        </IntlProvider>
      </QueryClientProvider>
    </ContainerCtx.Provider>
  )
}
