// Google Analytics on Scraptron's own hosted app only (app.scraptron.com, demo.scraptron.com):
// the copies people install and run themselves send nothing. A file of its own, not an inline
// script, because the server's Content-Security-Policy allows scripts from 'self' only; the hosted
// server adds Google's hosts to that policy (src/web.rs).
;(function () {
  if (!/(^|\.)scraptron\.com$/.test(location.hostname)) return
  window.dataLayer = window.dataLayer || []
  window.gtag = function () {
    window.dataLayer.push(arguments)
  }
  window.gtag('js', new Date())
  window.gtag('config', 'G-3LQ39JH28V')
  var tag = document.createElement('script')
  tag.async = true
  tag.src = 'https://www.googletagmanager.com/gtag/js?id=G-3LQ39JH28V'
  document.head.appendChild(tag)
})()
