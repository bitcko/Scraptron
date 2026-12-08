import Script from 'next/script'
import { analyticsId } from '@/lib/site'

/** Google Analytics (gtag.js), loaded after the page is interactive; nothing when no id applies (`analyticsId`). */
export function GoogleTag() {
  const id = analyticsId()
  if (!id) return null
  return (
    <>
      <Script src={`https://www.googletagmanager.com/gtag/js?id=${id}`} strategy="afterInteractive" />
      <Script id="google-tag" strategy="afterInteractive">
        {`window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());
gtag('config', '${id}');`}
      </Script>
    </>
  )
}
