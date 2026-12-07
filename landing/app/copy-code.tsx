'use client'

import { useState } from 'react'

/** A command or address with a Copy button. */
export function CopyCode({ code }: { code: string }) {
  const [label, setLabel] = useState('Copy')
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setLabel('Copied')
    } catch {
      setLabel('Select and copy')
    }
    setTimeout(() => setLabel('Copy'), 1600)
  }
  return (
    <div className="code copy-code">
      <pre>{code}</pre>
      <button type="button" className="btn btn-ghost btn-small copy-btn" onClick={copy}>{label}</button>
    </div>
  )
}
