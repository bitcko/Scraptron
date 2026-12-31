import { useState } from 'react'
import { useTranslations } from 'use-intl'
import { cn } from '@/lib/utils'
import { Input } from '@/ui/atoms'
import { Combobox } from '@/ui/molecules'

const OTHER = '__other__'

/** A chat's model: the agent's own, one the machine offers, or a name you type (Enter keeps it, Escape goes back). */
export function ModelPicker({ value, onChange, models, own, ownLabel, label, disabled, className }: {
  /** Empty: the agent's own. */
  value: string
  onChange: (model: string) => void
  models: readonly string[]
  /** The agent's own model, by name; empty when it is its tool's default. */
  own: string
  /** What the empty choice says instead (an agent's own page, where empty is its tool's default). */
  ownLabel?: string
  /** What the picker is called, when "Model" alone doesn't say whose. */
  label?: string
  disabled?: boolean
  className?: string
}) {
  const t = useTranslations('Chat')
  const [typing, setTyping] = useState<string | null>(null)
  if (typing !== null) {
    const done = () => {
      if (typing.trim() !== value) onChange(typing.trim())
      setTyping(null)
    }
    return (
      <Input
        autoFocus
        aria-label={t('otherModel')}
        placeholder={t('otherModelHint')}
        className={cn(className, 'max-sm:h-11')}
        value={typing}
        onChange={(e) => setTyping(e.target.value)}
        onBlur={done}
        onKeyDown={(e) => {
          // Not the message box's Enter, and not the dialog's or full screen's Escape.
          if (e.key !== 'Enter' && e.key !== 'Escape') return
          e.preventDefault()
          e.stopPropagation()
          if (e.key === 'Enter') done()
          else setTyping(null)
        }}
      />
    )
  }
  const listed = value && !models.includes(value) ? [value, ...models] : models
  return (
    <Combobox
      sheet
      aria-label={label ?? t('model')}
      size="sm"
      className={className}
      disabled={disabled}
      value={value}
      onChange={(v) => (v === OTHER ? setTyping(value) : onChange(v))}
      options={[{ value: '', label: ownLabel ?? (own ? t('ownModelNamed', { model: own }) : t('ownModel')) }, ...listed.map((m) => ({ value: m, label: m })), { value: OTHER, label: t('otherModelPick') }]}
    />
  )
}
