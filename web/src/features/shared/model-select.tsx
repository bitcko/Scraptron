import { useState } from 'react'
import { useTranslations } from 'use-intl'
import { Input } from '@/ui/atoms'
import { Select } from '@/ui/molecules'

/** The choice that shows a text box for a model the list doesn't have. */
const OTHER = '__other__'

/**
 * A model picker: the tool's default, the models the workers list for it, and "Other model…" for one they don't.
 * A saved model that isn't listed shows in the text box, so nothing set before is lost.
 */
export function ModelSelect({ id, value, onChange, models, invalid, disabled, defaultLabel, placeholder }: {
  id?: string
  value: string
  onChange: (model: string) => void
  models: readonly string[]
  invalid?: boolean
  disabled?: boolean
  /** What the empty choice says (the tool's default, by default). */
  defaultLabel?: string
  placeholder?: string
}) {
  const t = useTranslations('Models')
  const [typing, setTyping] = useState(false)
  const other = typing || (value !== '' && !models.includes(value))
  return (
    <div className="flex flex-col gap-2">
      <Select
        id={id}
        aria-invalid={invalid && !other}
        disabled={disabled}
        value={other ? OTHER : value}
        onChange={(e) => {
          const v = e.target.value
          setTyping(v === OTHER)
          onChange(v === OTHER ? (models.includes(value) ? '' : value) : v)
        }}
      >
        <option value="">{defaultLabel ?? t('default')}</option>
        {models.map((m) => (<option key={m} value={m}>{m}</option>))}
        <option value={OTHER}>{t('other')}</option>
      </Select>
      {other && (
        <Input autoFocus={typing} aria-label={t('other')} placeholder={placeholder ?? t('otherPlaceholder')} aria-invalid={invalid} disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)} />
      )}
    </div>
  )
}
