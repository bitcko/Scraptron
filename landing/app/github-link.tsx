import { Suspense } from 'react'
import { contributorCount } from '@/lib/github'
import { REPO_URL } from '@/lib/site'

/** "1 contributor", "12 contributors". */
export const contributorsLabel = (n: number) => `${n.toLocaleString('en')} contributor${n === 1 ? '' : 's'}`

/**
 * The header's link to the repository: the GitHub mark, "GitHub" (hidden on phones) and, once known, how many
 * people have contributed. With no count (GitHub unreachable, or still loading) it is the plain link.
 */
export function GitHubLink({ count }: { count?: number | null }) {
  const known = typeof count === 'number'
  return (
    <a
      className="gh-link"
      href={REPO_URL}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={known ? `Scraptron on GitHub, ${contributorsLabel(count)}` : 'Scraptron on GitHub'}
    >
      <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true">
        <path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8Z" />
      </svg>
      <span className="gh-name">GitHub</span>
      {known && (
        <span className="gh-count" title={contributorsLabel(count)}>
          <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
            <path fill="currentColor" d="M5.5 3.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM2 5.5a3.5 3.5 0 1 1 5.898 2.549 5.508 5.508 0 0 1 3.034 4.084.75.75 0 1 1-1.482.235 4 4 0 0 0-7.9 0 .75.75 0 0 1-1.482-.236A5.507 5.507 0 0 1 3.102 8.05 3.493 3.493 0 0 1 2 5.5ZM11 4a3.001 3.001 0 0 1 2.22 5.018 5.01 5.01 0 0 1 2.56 3.012.749.749 0 0 1-.885.954.752.752 0 0 1-.549-.514 3.507 3.507 0 0 0-2.522-2.372.75.75 0 0 1-.574-.73v-.352a.75.75 0 0 1 .416-.672A1.5 1.5 0 0 0 11 5.5.75.75 0 0 1 11 4Z" />
          </svg>
          {count.toLocaleString('en')}
        </span>
      )}
    </a>
  )
}

/** Asks GitHub for the count on the server (kept an hour), then draws the link with it. */
async function GitHubLinkWithCount() {
  return <GitHubLink count={await contributorCount()} />
}

/** The link straight away, with the count streamed in when GitHub answers, so a slow GitHub never holds the page. */
export function GitHubNavLink() {
  return (
    <Suspense fallback={<GitHubLink />}>
      <GitHubLinkWithCount />
    </Suspense>
  )
}
