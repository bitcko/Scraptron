import { join } from 'node:path'
import type { NextConfig } from 'next'

/**
 * The landing page reuses the 3D office's modules from the web app (`../web/src/features/office/scene`), so
 * the build may read files above this folder. `three` always comes from this app, so the page has one copy.
 */
const config: NextConfig = {
  // A static site (out/), published to S3 behind CloudFront (scripts/deploy.sh landing). Old addresses
  // (/board, /tools, /status) and www. are redirected by the CloudFront function (landing/cloudfront/site-function.js).
  output: 'export',
  poweredByHeader: false,
  turbopack: {
    root: join(import.meta.dirname, '..'),
    resolveAlias: {
      three: './node_modules/three',
      'three/addons/*': './node_modules/three/examples/jsm/*',
    },
  },
}

export default config
