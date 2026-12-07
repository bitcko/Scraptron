import { afterEach, describe, expect, it, vi } from 'vitest'
import { contributorCount, countFromAnswer, repoSlug } from '../github'

describe('repository slug', () => {
  it('takes owner and name from the address', () => {
    expect(repoSlug('https://github.com/bitcko/Scraptron')).toBe('bitcko/Scraptron')
    expect(repoSlug('https://github.com/bitcko/Scraptron/')).toBe('bitcko/Scraptron')
    expect(repoSlug()).toBe('bitcko/Scraptron')
  })
})

describe('contributor count from an answer', () => {
  it('reads the last page when there are several', () => {
    const link = '<https://api.github.com/repositories/1/contributors?per_page=1&anon=1&page=2>; rel="next", <https://api.github.com/repositories/1/contributors?per_page=1&anon=1&page=37>; rel="last"'
    expect(countFromAnswer(link, [{}])).toBe(37)
  })

  it('counts the list when there is one page', () => {
    expect(countFromAnswer(null, [{ login: 'a' }])).toBe(1)
    expect(countFromAnswer(null, [])).toBe(0)
  })

  it('gives up on anything else', () => {
    expect(countFromAnswer(null, { message: 'API rate limit exceeded' })).toBeNull()
  })
})

describe('asking GitHub', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('asks once per page, kept an hour, and reads the count', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response('[{}]', { status: 200, headers: { link: '<https://x/contributors?per_page=1&page=5>; rel="last"' } }))
    vi.stubGlobal('fetch', fetch)
    expect(await contributorCount('o/r')).toBe(5)
    expect(fetch).toHaveBeenCalledOnce()
    expect(fetch).toHaveBeenCalledWith(
      'https://api.github.com/repos/o/r/contributors?per_page=1&anon=1',
      expect.objectContaining({ next: { revalidate: 3600 } }),
    )
  })

  it('says nothing when GitHub refuses or is out of reach', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 403 })))
    expect(await contributorCount('o/r')).toBeNull()
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    expect(await contributorCount('o/r')).toBeNull()
  })

  it('counts an empty repository as none', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })))
    expect(await contributorCount('o/r')).toBe(0)
  })
})
