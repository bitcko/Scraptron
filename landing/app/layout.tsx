import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'
import { SHARE } from '@/lib/meta'
import { DESCRIPTION, TITLE, siteUrl } from '@/lib/site'
import { GoogleTag } from './google-tag'
import '../../web/src/ui/tokens.css'
import './landing.css'

/** Built per request, so the canonical address and share cards follow `SCRAPTRON_SITE_URL`. */
export async function generateMetadata(): Promise<Metadata> {
  const share = SHARE
  return {
    metadataBase: new URL(siteUrl()),
    title: { absolute: TITLE },
    description: DESCRIPTION,
    applicationName: 'Scraptron',
    keywords: ['AI agents', 'Claude Code', 'Codex', 'Gemini CLI', 'Ollama', 'MCP', 'self-hosted', 'coding agents', 'git worktrees', 'Kanban'],
    alternates: { canonical: '/' },
    robots: { index: true, follow: true },
    openGraph: {
      type: 'website',
      url: '/',
      siteName: 'Scraptron',
      title: TITLE,
      description: 'A manager agent plans, the crew builds in its own git worktrees, and you review every branch.',
      images: [share],
      locale: 'en',
    },
    twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION, images: [share.url] },
    icons: { icon: { url: '/favicon.svg', type: 'image/svg+xml' }, apple: '/apple-touch-icon.png' },
    other: { 'page-type': 'software', 'site-kind': 'software' },
  }
}

export const viewport: Viewport = { themeColor: '#171a2b', colorScheme: 'dark' }

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="dark" data-type="software">
      <body>
        {children}
        <GoogleTag />
      </body>
    </html>
  )
}
