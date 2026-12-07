'use client'

import { useEffect } from 'react'

/**
 * Starts the 3D scene and the demos once the server-rendered page is in the browser. three.js is loaded only
 * here, so the server never runs it and the text shows before the scene is ready.
 */
export function LandingClient() {
  useEffect(() => {
    let stop: (() => void) | undefined
    let gone = false
    void import('@/lib/main').then((m) => {
      if (!gone) stop = m.start()
    })
    return () => {
      gone = true
      stop?.()
    }
  }, [])
  return null
}
