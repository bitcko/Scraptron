/** Helpers for the install dialog: which systems the server has worker builds for, and how a build's platform reads. */

/** The install tabs: macOS and Linux share one, Windows has its own. */
export type Os = 'unix' | 'windows'

/** Whether the server has a Windows build (Windows tab) or a Linux one (the other tab: this Mac's own build
 *  always covers Macs), by the names `make worker-binaries` gives them (Linux-x86_64, …). */
export function hasBuild(platforms: string[], os: Os) {
  return platforms.some((p) => p.startsWith(os === 'windows' ? 'Windows-' : 'Linux-'))
}

/** "macOS (Apple silicon)", "Linux (x86_64)", "Windows (ARM)": how a build's platform reads to a person. */
export function platformName(p: string) {
  const [os, arch = ''] = p.split('-')
  const system = { Darwin: 'macOS', Linux: 'Linux', Windows: 'Windows' }[os] ?? os
  const chip = arch === 'arm64' || arch === 'aarch64' ? (os === 'Darwin' ? 'Apple silicon' : 'ARM') : arch === 'x86_64' ? (os === 'Darwin' ? 'Intel' : 'x86_64') : arch
  return chip ? `${system} (${chip})` : system
}
