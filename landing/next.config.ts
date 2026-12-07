import { join } from 'node:path'
import type { NextConfig } from 'next'

/**
 * The landing page reuses the 3D office's modules from the web app (`../web/src/features/office/scene`), so
 * the build may read files above this folder. `three` always comes from this app, so the page has one copy.
 */
const config: NextConfig = {
  poweredByHeader: false,
  // The container image (landing/Dockerfile) runs the small standalone server.
  ...(process.env.NEXT_OUTPUT === 'standalone' ? { output: 'standalone' as const } : {}),
  // Board and Your tools are parts of How it works now; old links land on their section.
  async redirects() {
    return [
      { source: '/board', destination: '/how-it-works#board', permanent: true },
      { source: '/tools', destination: '/how-it-works#tools', permanent: true },
      // The status page is gone; old links land on the home page.
      { source: '/status', destination: '/', permanent: false },
    ]
  },
  turbopack: {
    root: join(import.meta.dirname, '..'),
    resolveAlias: {
      three: './node_modules/three',
      'three/addons/*': './node_modules/three/examples/jsm/*',
    },
  },
}

export default config
