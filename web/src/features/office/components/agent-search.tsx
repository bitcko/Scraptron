import { Search } from 'lucide-react'
import { useId, useMemo, useState, type Ref } from 'react'
import { useTranslations } from 'use-intl'
import type { Agent } from '@/domain/models'
import { displayName, matchesSearch, normalizeSearch, type AgentState } from '@/domain/services'
import { AgentAvatar, AgentStateDot } from '@/features/shared/status'
import { cn } from '@/lib/utils'
import { AgentName } from '@/features/shared/agent-name'

/**
 * Finds an agent of the office by name, person name or role, and flies there: type, then Enter or click. Each one
 * shows its state the way the Agents page does (working, active, inactive).
 */
export function AgentSearch({ agents, stateOf, onPick, inputRef }: { agents: Agent[]; stateOf: (id: string) => AgentState; onPick: (id: string) => void; inputRef?: Ref<HTMLInputElement> }) {
  const t = useTranslations('Office')
  const ts = useTranslations('AgentState')
  const list = useId()
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState(0)
  const found = useMemo(() => {
    const s = normalizeSearch(q)
    if (!s) return []
    const score = (a: Agent) => {
      const name = normalizeSearch(displayName(a))
      if (name.startsWith(s)) return 0
      if (matchesSearch(s, displayName(a), a.name)) return 1
      return matchesSearch(s, a.role, a.description) ? 2 : 9
    }
    return agents.map((a) => [a, score(a)] as const).filter(([, n]) => n < 9).sort((x, y) => x[1] - y[1]).slice(0, 8).map(([a]) => a)
  }, [agents, q])
  const pick = (a: Agent) => {
    onPick(a.id)
    setQ('')
    setOpen(false)
  }
  const shown = open && q.trim() !== ''

  return (
    <div className="relative">
      <Search size={14} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted" />
      <input
        ref={inputRef}
        type="search"
        role="combobox"
        aria-label={t('find')}
        aria-expanded={shown}
        aria-controls={list}
        aria-activedescendant={shown && found[at] ? `${list}-${found[at].id}` : undefined}
        placeholder={t('findPlaceholder')}
        value={q}
        onChange={(e) => {
          setQ(e.target.value)
          setAt(0)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            if (found.length) setAt((i) => (i + (e.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length)
          } else if (e.key === 'Enter' && found[at]) {
            e.preventDefault()
            pick(found[at])
          } else if (e.key === 'Escape') {
            setQ('')
            setOpen(false)
          }
        }}
        className="h-8 w-40 rounded-lg sm:w-56 border border-line bg-surface-2 pr-2 pl-8 text-[13px] text-fg placeholder:text-muted focus:border-accent focus:ring-3 focus:ring-accent/25 focus:outline-none"
      />
      {shown && (
        <ul id={list} role="listbox" aria-label={t('find')} className="absolute top-full left-0 z-20 mt-1 w-72 overflow-hidden rounded-xl border border-line bg-surface py-1 shadow-xl">
          {found.length === 0 && <li className="px-3 py-2 text-[13px] text-muted">{t('findNone', { q: q.trim() })}</li>}
          {found.map((a, i) => (
            <li key={a.id} id={`${list}-${a.id}`} role="option" aria-selected={i === at}
              // Picks before the input loses focus and closes the list.
              onMouseDown={(e) => {
                e.preventDefault()
                pick(a)
              }}
              onMouseEnter={() => setAt(i)}
              className={cn('flex cursor-pointer items-center gap-2.5 px-3 py-1.5', i === at && 'bg-surface-2')}>
              <AgentAvatar agent={a} size={26} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-semibold"><AgentName agent={a} /></span>
                {a.display_name && <span className="block truncate text-[11.5px] text-muted">{a.name}</span>}
              </span>
              <span className="flex shrink-0 items-center gap-1.5 text-[11px] font-medium text-muted">
                <AgentStateDot state={stateOf(a.id)} decorative className="h-1.5 w-1.5 ring-0" />
                {ts(stateOf(a.id))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
