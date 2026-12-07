import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterEach } from 'vitest'

afterEach(() => cleanup())

// findBy… and waitFor wait up to 3s (not 1s): a screen's data arrives later when the whole suite runs at once.
configure({ asyncUtilTimeout: 3000 })

// jsdom has no matchMedia (used by the theme and the toaster).
if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false }) as MediaQueryList
}
