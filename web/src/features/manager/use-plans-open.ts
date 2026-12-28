import { useSearchParams } from 'react-router-dom'

/** Whether the Plans panel is open: kept in the address (`?plans=1`), so a link can open it. */
export function usePlansOpen() {
  const [search, setSearch] = useSearchParams()
  const open = search.get('plans') === '1'
  const set = (on: boolean) =>
    setSearch((now) => {
      const next = new URLSearchParams(now)
      if (on) next.set('plans', '1')
      else next.delete('plans')
      return next
    }, { replace: true })
  return [open, set] as const
}
