import { REPO_URL } from './site'

/** The repository's owner/name, from its address (`https://github.com/bitcko/Scraptron` → `bitcko/Scraptron`). */
export const repoSlug = (url: string = REPO_URL) => url.replace(/^https:\/\/github\.com\//, '').replace(/\/+$/, '')

/**
 * How many contributors a GitHub contributors answer stands for. Asked for one per page, the `Link` header's
 * `rel="last"` page number is the count; with no `Link` header there is only one page, so the list itself is.
 */
export function countFromAnswer(link: string | null, body: unknown): number | null {
  const last = link?.match(/[?&]page=(\d+)[^>]*>;\s*rel="last"/)
  if (last) return Number(last[1])
  return Array.isArray(body) ? body.length : null
}

/**
 * The repository's contributor count from GitHub's public API, or `null` when GitHub can't be reached or says no
 * (rate limit, outage). Kept for an hour, so a busy page asks GitHub about once an hour, well under the 60
 * unauthenticated requests GitHub allows each hour. Anonymous contributors count too (`anon=1`).
 */
export async function contributorCount(slug: string = repoSlug()): Promise<number | null> {
  try {
    const res = await fetch(`https://api.github.com/repos/${slug}/contributors?per_page=1&anon=1`, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'scraptron-landing' },
      next: { revalidate: 3600 },
      signal: AbortSignal.timeout(3000),
    })
    if (res.status === 204) return 0
    if (!res.ok) return null
    return countFromAnswer(res.headers.get('link'), await res.json())
  } catch {
    return null
  }
}
