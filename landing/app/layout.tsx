import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'
import { OG_LOCALE, SHARE } from '@/lib/meta'
import { DESCRIPTION, TITLE, siteUrl } from '@/lib/site'
import { GoogleTag } from './google-tag'
import '../../web/src/ui/tokens.css'
import './landing.css'

/**
 * Built with the site, so canonical addresses and share cards follow `SCRAPTRON_SITE_URL` at build time. These are the
 * site's defaults; every public page sets its own title, description, canonical address and share card
 * (`metadataFor`, from `PUBLIC_PAGES` in `lib/seo.ts`). No canonical here, so a page without one (the 404)
 * doesn't point at the home page.
 */
export async function generateMetadata(): Promise<Metadata> {
  return {
    metadataBase: new URL(siteUrl()),
    title: { absolute: TITLE },
    description: DESCRIPTION,
    applicationName: 'Scraptron',
    keywords: ['AI agents', 'Claude Code', 'Codex', 'Gemini CLI', 'Ollama', 'MCP', 'self-hosted', 'coding agents', 'git worktrees', 'Kanban'],
    openGraph: { type: 'website', siteName: 'Scraptron', title: TITLE, description: DESCRIPTION, images: [SHARE], locale: OG_LOCALE },
    twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION, images: [SHARE.url] },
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
