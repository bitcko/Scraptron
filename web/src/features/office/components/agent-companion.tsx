import { Bot, ExternalLink, MessageSquare, Pin, PinOff, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import { displayName } from '@/domain/services'
import { AgentAvatar, AgentStateBadge, AgentStateDot } from '@/features/shared/status'
import { cn } from '@/lib/utils'
import { robotHeadOf } from '@/ui/robot-avatars'
import { Button } from '@/ui/atoms'
import { buttonLook } from '@/ui/atoms/button-look'
import { timeAgo } from '@/ui/format'
import { AgentName } from '@/features/shared/agent-name'
import { agentShape } from '../scene/robot-shape'
import type { CompanionScene } from '../scene/companion'
import { useCompanion, type BusyAgent } from '../use-companion'

/** A text field or editor has the focus: the floating agent steps aside so it never covers what you type. */
const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit'].includes((el as HTMLInputElement).type)))

/**
 * The floating agent: a small 3D robot in the bottom-right corner of every page (the office has its own). It
 * shows the agent working now (or the one you pinned, or the CEO Manager), moves as that agent does (types while
 * working, looks around while a chat waits, dozes when idle), looks at your pointer and waves, and opens a card
 * with what it does and a link to its chat. Everyone else at work stands in a row beside it, each a link to its chat.
 * It can be minimised to a small button, which then says how many work.
 */
export function AgentCompanion() {
  const t = useTranslations('Companion')
  const vm = useCompanion()
  const navigate = useNavigate()
  const card = useId()
  const host = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const scene = useRef<CompanionScene | null>(null)
  const [three, setThree] = useState<'loading' | 'on' | 'off'>('loading')
  const [open, setOpen] = useState(false)
  const [tucked, setTucked] = useState(false)

  const agent = vm.agent
  const look = agent ? { shape: vm.isBoss ? ('hexagon' as const) : agentShape(agent.name, robotHeadOf(agent.avatar)), color: agent.color } : null

  // The 3D robot comes with three.js, loaded after the page so it never slows it down; without WebGL the
  // avatar stays instead.
  const shown = !vm.hidden && !!agent
  /* oxlint-disable react/set-state-in-effect -- the WebGL canvas is an outside system: made, then disposed */
  useEffect(() => {
    if (!shown || !host.current) return
    let gone = false
    const el = host.current
    void import('../scene/companion')
      .then(({ CompanionScene }) => {
        if (gone) return
        scene.current = new CompanionScene(el, { reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches })
        setThree('on')
      })
      .catch(() => !gone && setThree('off'))
    return () => {
      gone = true
      scene.current?.dispose()
      scene.current = null
      // A new scene comes next time: it gets its look and mood once it says it is on.
      setThree('loading')
    }
  }, [shown])
  /* oxlint-enable react/set-state-in-effect */

  // The scene follows the agent and its state.
  useEffect(() => {
    if (three !== 'on' || !scene.current || !look) return
    scene.current.setLook(look)
    scene.current.setMood(vm.status.state)
  }, [three, look?.shape, look?.color, vm.status.state]) // eslint-disable-line react-hooks/exhaustive-deps

  // Steps aside while you type somewhere else on the page.
  useEffect(() => {
    const on = (e: FocusEvent) => setTucked(typing(e.target) && !box.current?.contains(e.target as Node))
    const off = () => setTucked(false)
    document.addEventListener('focusin', on)
    document.addEventListener('focusout', off)
    return () => {
      document.removeEventListener('focusin', on)
      document.removeEventListener('focusout', off)
    }
  }, [])

  // The card closes on Escape and on a click elsewhere.
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', close)
    }
  }, [open])

  if (!agent) return null
  const name = displayName(agent)
  const st = vm.status

  /** Everyone at work, this one too. */
  const count = vm.working.length + (st.state === 'working' ? 1 : 0)

  if (vm.hidden)
    return (
      <div className="pointer-events-none fixed right-3 bottom-3 z-30 sm:right-5 sm:bottom-5">
        <button
          type="button"
          onClick={() => vm.setHidden(false)}
          aria-label={count > 1 ? `${t('show', { name })}. ${t('working', { count })}` : t('show', { name })}
          title={count > 1 ? t('working', { count }) : t('show', { name })}
          className={cn('pointer-events-auto relative grid h-10 w-10 cursor-pointer place-items-center rounded-full border border-line bg-surface shadow-lg transition hover:scale-105', tucked && 'pointer-events-none opacity-0')}
        >
          <AgentAvatar agent={agent} size={30} />
          <AgentStateDot decorative state={st.state} className="absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5" />
          {count > 1 && <span aria-hidden className="absolute -top-1.5 -right-1.5 grid h-5 min-w-5 place-items-center rounded-full border border-line bg-surface-3 px-1 text-[11px] font-semibold text-ok tabular-nums">{count}</span>}
        </button>
      </div>
    )

  return (
    <div
      ref={box}
      data-testid="agent-companion"
      className={cn(
        'pointer-events-none fixed right-3 bottom-3 z-30 flex flex-col items-end gap-2 transition-[opacity,transform] duration-200 sm:right-5 sm:bottom-5',
        // Out of the way (and not clickable) while you type in a field near the corner.
        tucked && !open && 'translate-y-2 scale-75 opacity-0',
      )}
    >
      {open && (
        <div
          id={card}
          role="dialog"
          aria-label={t('cardLabel', { name })}
          className="pointer-events-auto w-[min(20rem,calc(100vw-1.5rem))] overflow-hidden rounded-xl border border-line bg-surface shadow-xl"
        >
          <div className="flex items-start gap-3 border-b border-line p-3">
            <AgentAvatar agent={agent} size={36} />
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold">{name}</p>
              <p className="truncate text-[12px] text-muted">{vm.isBoss ? t('manager') : agent.role || agent.name}</p>
              <div className="mt-1.5"><AgentStateBadge status={st} /></div>
            </div>
            <Button size="icon" variant="ghost" aria-label={t('close')} title={t('close')} onClick={() => setOpen(false)}><X size={14} /></Button>
          </div>
          <div className="flex flex-col gap-1 px-3 py-2.5 text-[13px]">
            {st.state === 'working' && <p className="line-clamp-2 font-medium">{t('workingOn', { title: st.title || t('aChat') })}</p>}
            {st.state === 'active' && <p className="line-clamp-2">{t('waiting', { title: st.title || t('aChat') })}</p>}
            {st.state === 'inactive' && <p className="text-muted">{t('resting')}</p>}
            {st.state !== 'inactive' && (
              <p className="text-[12px] text-muted">{[st.project, st.since && timeAgo(st.since)].filter(Boolean).join(' · ')}</p>
            )}
            <p className="text-[12px] text-muted">{vm.pinned ? t('pinnedHint') : t('followHint')}</p>
          </div>
          <div className="flex flex-wrap gap-2 px-3 pb-3">
            {vm.chatLink && (
              <Button size="sm" variant="primary" onClick={() => { setOpen(false); navigate(vm.chatLink!) }}>
                <MessageSquare size={13} /> {t('openChat')}
              </Button>
            )}
            {vm.pageLink && !vm.isBoss && (
              <Link to={vm.pageLink} onClick={() => setOpen(false)} className={buttonLook({ variant: 'ghost', size: 'sm' })}>
                <ExternalLink size={13} /> {t('agentPage')}
              </Link>
            )}
            {vm.pinned ? (
              <Button size="sm" variant="ghost" onClick={() => vm.pick(null)}><PinOff size={13} /> {t('follow')}</Button>
            ) : (
              <Button size="sm" variant="ghost" onClick={() => vm.pick(agent.id)}><Pin size={13} /> {t('pin')}</Button>
            )}
          </div>
          {vm.busy.length > 0 && (
            <div className="border-t border-line">
              <p className="px-3 pt-2.5 text-[11px] font-semibold tracking-wide text-muted uppercase">{t('others', { count: vm.busy.length })}</p>
              {/* Every agent at work or with a chat open: the list scrolls rather than leaving anyone out. */}
              <ul className="max-h-60 overflow-y-auto p-1.5">
                {vm.busy.map((b) => (
                  <li key={b.agent.id}>
                    <button type="button" onClick={() => vm.pick(b.agent.id)} className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-1.5 py-1.5 text-left hover:bg-surface-2" aria-label={t('switchTo', { name: displayName(b.agent) })}>
                      <span className="relative shrink-0">
                        <AgentAvatar agent={b.agent} size={26} />
                        <AgentStateDot state={b.status.state} className="absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium"><AgentName agent={b.agent} /></span>
                        <span className="block truncate text-[11.5px] text-muted">{b.status.title}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      <div className="flex max-w-[calc(100vw-1.5rem)] items-end gap-3">
        {vm.working.length > 0 && <WorkingRow agents={vm.working} count={count} />}
        <div className="group pointer-events-auto relative shrink-0">
          <button
            type="button"
            aria-label={t('open', { name, state: t(`state.${st.state}`) })}
            aria-expanded={open}
            aria-controls={open ? card : undefined}
            title={st.state === 'working' && st.title ? `${name} · ${st.title}` : name}
            onClick={() => {
              scene.current?.poke()
              setOpen(!open)
            }}
            onPointerMove={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              scene.current?.setPointer({ x: ((e.clientX - r.left) / r.width) * 2 - 1, y: -(((e.clientY - r.top) / r.height) * 2 - 1) })
            }}
            onPointerLeave={() => scene.current?.setPointer(null)}
            onFocus={() => scene.current?.setPointer({ x: 0, y: 0 })}
            onBlur={() => scene.current?.setPointer(null)}
            className={cn(
              'relative block h-20 w-20 cursor-pointer rounded-full transition-transform focus-visible:ring-3 focus-visible:ring-accent/40 focus-visible:outline-none active:scale-95 sm:h-24 sm:w-24',
              // A soft halo in the state's colour behind the robot.
              st.state === 'working' ? 'bg-ok/10' : st.state === 'active' ? 'bg-accent/10' : 'bg-fg/[0.04]',
            )}
          >
            <div ref={host} aria-hidden className="absolute inset-0" />
            {three !== 'on' && (
              <span className="absolute inset-0 grid place-items-center">
                {three === 'loading' ? <Bot size={22} className="animate-pulse text-muted" /> : <AgentAvatar agent={agent} size={48} />}
              </span>
            )}
          </button>
          <span className="pointer-events-none absolute -bottom-1 left-1/2 flex max-w-36 -translate-x-1/2 items-center gap-1 rounded-full border border-line bg-surface px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap shadow-sm">
            <AgentStateDot decorative state={st.state} className="h-2 w-2 ring-0" />
            <span className="truncate">{name}</span>
          </span>
          <button
            type="button"
            onClick={() => {
              setOpen(false)
              vm.setHidden(true)
            }}
            aria-label={t('hide')}
            title={t('hide')}
            className="absolute -top-1 -left-1 grid h-6 w-6 cursor-pointer place-items-center rounded-full border border-line bg-surface text-muted opacity-0 shadow-sm transition group-hover:opacity-100 group-focus-within:opacity-100 hover:text-fg focus-visible:opacity-100 max-sm:opacity-100"
          >
            <X size={12} />
          </button>
        </div>
      </div>
    </div>
  )
}

/** Everyone else at work now, however many: the row scrolls sideways. A phone shows only the faces. */
function WorkingRow({ agents, count }: { agents: readonly BusyAgent[]; count: number }) {
  const t = useTranslations('Companion')
  return (
    <section aria-label={t('dock')} className="pointer-events-auto mb-1 flex min-w-0 items-center gap-2 rounded-full border border-line bg-surface-3 py-1 pr-1.5 pl-3 shadow-lg">
      <p className="flex shrink-0 items-center gap-1.5 text-[12px] font-medium whitespace-nowrap text-muted max-sm:hidden">
        <span aria-hidden className="scraptron-live h-1.5 w-1.5 rounded-full bg-ok" /> {t('working', { count })}
      </p>
      <ul className="flex min-w-0 gap-1 overflow-x-auto sm:max-w-[min(34rem,calc(100vw-20rem))]">
        {agents.map((b) => {
          const name = displayName(b.agent)
          const title = b.status.title || t('aChat')
          return (
            <li key={b.agent.id} className="shrink-0">
              <Link to={b.link} title={`${name} · ${title}`} aria-label={t('dockOpen', { name, title })} className="flex items-center gap-1.5 rounded-full p-1 text-[12.5px] font-medium hover:bg-fg/[0.06] focus-visible:outline-offset-[-2px] sm:pr-2.5">
                <span className="relative shrink-0">
                  <AgentAvatar agent={b.agent} size={26} />
                  <AgentStateDot decorative state="working" className="absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5" />
                </span>
                <AgentName agent={b.agent} className="max-w-44 max-sm:hidden" />
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
