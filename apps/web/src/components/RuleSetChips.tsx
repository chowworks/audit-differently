import { useState } from 'react'
import { ruleSetOptions } from '@/components/RuleSetsField'
import { Button, inputClass } from '@/components/ui'

/**
 * A list of rule sets as chips, each with ✕, then a list of the rest and Add Rule Set: the same control as a tag's
 * values (owner's feedback on #245). Without `onAdd`/`onRemove` it only shows the chips.
 */
export function RuleSetChips({
  value,
  onAdd,
  onRemove,
  label,
  disabled,
}: {
  value: string[]
  onAdd?: (id: string) => void
  onRemove?: (id: string) => void
  /** What the list is, for screen readers ("Default rule sets"). */
  label: string
  disabled?: boolean
}) {
  const [pick, setPick] = useState('')
  const options = ruleSetOptions(value)
  const nameOf = (id: string) => options.find((o) => o.value === id)?.label ?? id
  const rest = options.filter((o) => !value.includes(o.value))
  const add = () => {
    if (!pick || !onAdd) return
    onAdd(pick)
    setPick('')
  }
  return (
    <div>
      <ul className="aud-taglist" aria-label={label}>
        {value.map((id) => (
          <li key={id} className={onRemove ? undefined : 'pr-3'}>
            <span className="px-1">{nameOf(id)}</span>
            {onRemove && (
              <button
                type="button"
                aria-label={`Remove ${nameOf(id)}`}
                onClick={() => onRemove(id)}
                disabled={disabled}
              >
                ✕
              </button>
            )}
          </li>
        ))}
        {value.length === 0 && <li className="pr-3 text-soft">None yet.</li>}
      </ul>
      {onAdd && rest.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          <select
            className={`${inputClass} aud-select max-w-md`}
            aria-label={`Choose a rule set to add to ${label}`}
            value={pick}
            onChange={(e) => setPick(e.target.value)}
            disabled={disabled}
          >
            <option value="">Choose a rule set to add</option>
            {rest.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <Button size="sm" kind="navy" onClick={add} disabled={disabled || !pick}>
            Add Rule Set
          </Button>
        </div>
      )}
    </div>
  )
}
