import { describe, expect, it } from 'vitest'
import { NOTIFICATION_ICON, desktopOptions } from '@/features/notifications/desktop-options'
import icon from '../../../../public/notification-icon.png?inline'

describe('desktop notifications', () => {
  it('show the logo, the text and a tag', () => {
    expect(desktopOptions({ id: 'n1', body: 'Sara finished the login page.' })).toEqual({
      body: 'Sara finished the login page.',
      tag: 'n1',
      icon: '/notification-icon.png',
      badge: '/notification-icon.png',
    })
  })

  it('use a PNG logo that the app serves, since an SVG shows blank in Chrome', () => {
    expect(NOTIFICATION_ICON).toMatch(/\.png$/)
    expect(icon).toMatch(/^data:image\/png;base64,/)
    const png = Uint8Array.from(atob(icon.split(',')[1]!), (c) => c.charCodeAt(0))
    const view = new DataView(png.buffer)
    expect(String.fromCharCode(...png.subarray(1, 4))).toBe('PNG')
    expect(view.getUint32(16)).toBe(256) // width
    expect(view.getUint32(20)).toBe(256) // height
  })
})
