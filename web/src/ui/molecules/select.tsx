import { Children, forwardRef, isValidElement, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type SelectHTMLAttributes } from 'react'
import { Combobox, type ComboOption } from './combobox'

/** The text inside an `<option>`, however its children were written (`{t(...)}`, several parts, a number). */
function textOf(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children)
  return ''
}

/** The `<option>` elements among a select's children, flattened out of arrays and fragments. */
function optionsOf(children: ReactNode): ComboOption[] {
  const out: ComboOption[] = []
  Children.forEach(children, (c) => {
    if (!isValidElement<{ value?: string | number; children?: ReactNode; disabled?: boolean }>(c)) return
    if (c.type === 'option') {
      const label = textOf(c.props.children)
      out.push({ value: String(c.props.value ?? label), label, disabled: c.props.disabled })
    } else if (c.props.children) {
      out.push(...optionsOf(c.props.children))
    }
  })
  return out
}

/**
 * Every dropdown in the app: the searchable list of `Combobox`, written like a native `<select>` (`<option>` children,
 * `onChange(e)` with `e.target.value`, react-hook-form's `register`).
 *
 * A hidden native select underneath holds the value: `register` gets it as its ref and reads and sets it there, and a
 * pick sets it and sends a real `change` event, so every caller's `onChange` works as before.
 */
export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select(
  { className, children, value, defaultValue, onChange, onBlur, name, disabled, id, 'aria-label': ariaLabel, 'aria-invalid': ariaInvalid },
  ref,
) {
  const native = useRef<HTMLSelectElement>(null)
  useImperativeHandle(ref, () => native.current!)
  const options = useMemo(() => optionsOf(children), [children])
  const controlled = value !== undefined
  const [shown, setShown] = useState(() => String(value ?? defaultValue ?? options[0]?.value ?? ''))
  // A value set straight on the native select (react-hook-form's defaults and reset) shows on the next render.
  // It runs after every render on purpose: nothing tells React when the DOM's value changed. The guard stops the loop.
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const now = native.current?.value
    if (!controlled && now !== undefined && now !== shown) setShown(now)
  })

  return (
    <>
      <Combobox
        id={id}
        aria-label={ariaLabel}
        invalid={ariaInvalid === true || ariaInvalid === 'true'}
        disabled={disabled}
        // A compact dropdown (filters, toolbars) asks for it with h-8, as it did on the native select.
        size={/(^|\s)h-8(\s|$)/.test(className ?? '') ? 'sm' : 'md'}
        className={className?.replace(/(^|\s)(h-\d+|text-\[[^\]]+\])(?=\s|$)/g, ' ').trim()}
        value={controlled ? String(value) : shown}
        options={options}
        searchable
        onChange={(v) => {
          const el = native.current
          if (!el) return
          el.value = v
          if (!controlled) setShown(v)
          el.dispatchEvent(new Event('change', { bubbles: true }))
        }}
        onBlur={() => native.current && onBlur?.({ target: native.current, currentTarget: native.current, type: 'blur' } as unknown as React.FocusEvent<HTMLSelectElement>)}
      />
      <select ref={native} hidden aria-hidden tabIndex={-1} name={name} disabled={disabled} value={value} defaultValue={defaultValue} onChange={onChange ?? (() => undefined)}>
        {children}
      </select>
    </>
  )
})
