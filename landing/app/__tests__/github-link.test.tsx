import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { GitHubLink, contributorsLabel } from '../github-link'
import { SiteHeader } from '../site-chrome'

const html = (node: React.ReactElement) => renderToStaticMarkup(node)

describe('GitHub link in the header', () => {
  it('links the repository in a new tab, with the count and what it means', () => {
    const h = html(<GitHubLink count={12} />)
    expect(h).toContain('href="https://github.com/bitcko/Scraptron"')
    expect(h).toContain('target="_blank"')
    expect(h).toContain('rel="noopener noreferrer"')
    expect(h).toContain('aria-label="Scraptron on GitHub, 12 contributors"')
    expect(h).toMatch(/class="gh-count" title="12 contributors">.*12<\/span>/)
  })

  it('says contributor for one', () => {
    expect(contributorsLabel(1)).toBe('1 contributor')
    expect(contributorsLabel(1200)).toBe('1,200 contributors')
  })

  it('is a plain link when the count is not known', () => {
    for (const count of [undefined, null]) {
      const h = html(<GitHubLink count={count} />)
      expect(h).toContain('aria-label="Scraptron on GitHub"')
      expect(h).not.toContain('gh-count')
    }
  })

  it('is in the header on every page, before the menu', () => {
    const h = html(<SiteHeader current="/docs" />)
    expect(h).toContain('class="gh-link"')
    expect(h.indexOf('class="gh-link"')).toBeLessThan(h.indexOf('class="menu"'))
  })
})
