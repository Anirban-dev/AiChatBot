import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronDown } from 'lucide-react'

export interface SelectOption<T extends string = string> {
  value: T
  label: ReactNode
  icon?: ReactNode
  disabled?: boolean
}

interface SelectProps<T extends string> {
  value: T
  options: SelectOption<T>[]
  onChange: (value: T) => void
  ariaLabel: string
  disabled?: boolean
  className?: string
  menuClassName?: string
  leadingIcon?: ReactNode
  placement?: 'top' | 'bottom'
  align?: 'left' | 'right'
  emptyLabel?: string
  hideChevron?: boolean
  renderValue?: (option: SelectOption<T> | undefined) => ReactNode
}

export const Select = <T extends string,>({
  value,
  options,
  onChange,
  ariaLabel,
  disabled = false,
  className,
  menuClassName = '',
  leadingIcon,
  placement = 'bottom',
  align = 'left',
  emptyLabel = 'Select an option',
  hideChevron = false,
  renderValue,
}: SelectProps<T>) => {
  const [isOpen, setIsOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([])
  const menuId = useId()
  const selectedIndex = options.findIndex(option => option.value === value)

  useEffect(() => {
    if (!isOpen) return
    const handlePointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setIsOpen(false)
    }
    document.addEventListener('pointerdown', handlePointerDown)
    return () => document.removeEventListener('pointerdown', handlePointerDown)
  }, [isOpen])

  useEffect(() => {
    if (isOpen) optionRefs.current[selectedIndex >= 0 ? selectedIndex : 0]?.focus()
  }, [isOpen, selectedIndex])

  const closeMenu = () => {
    setIsOpen(false)
    triggerRef.current?.focus()
  }

  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      closeMenu()
      return
    }

    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return
    const enabledOptions = options.map((option, index) => option.disabled ? -1 : index).filter(index => index >= 0)
    if (enabledOptions.length === 0) return
    event.preventDefault()
    const focusedIndex = optionRefs.current.findIndex(option => option === document.activeElement)
    let nextIndex: number
    if (event.key === 'Home') nextIndex = enabledOptions[0]
    else if (event.key === 'End') nextIndex = enabledOptions[enabledOptions.length - 1]
    else {
      const currentPosition = enabledOptions.indexOf(focusedIndex)
      const direction = event.key === 'ArrowDown' ? 1 : -1
      nextIndex = enabledOptions[(currentPosition + direction + enabledOptions.length) % enabledOptions.length]
    }
    optionRefs.current[nextIndex]?.focus()
  }

  const chooseOption = (option: SelectOption<T>) => {
    if (option.disabled) return
    onChange(option.value)
    closeMenu()
  }

  const selectedOption = options[selectedIndex]

  return (
    <div ref={rootRef} className="relative inline-flex min-w-0">
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={menuId}
        onClick={() => setIsOpen(open => !open)}
        onKeyDown={event => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            setIsOpen(true)
          }
        }}
        className={className ?? 'inline-flex w-full items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 shadow-xs transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/30 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2 truncate">
          {leadingIcon}
          {renderValue ? renderValue(selectedOption) : <>
            {selectedOption?.icon}
            <span className="truncate">{selectedOption?.label ?? emptyLabel}</span>
          </>}
        </span>
        {!hideChevron && <ChevronDown size={14} className={`shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`} />}
      </button>

      {isOpen && options.length > 0 && (
        <div
          id={menuId}
          role="listbox"
          aria-label={ariaLabel}
          onKeyDown={handleMenuKeyDown}
          className={`absolute ${placement === 'top' ? 'bottom-full mb-2' : 'top-full mt-2'} ${align === 'right' ? 'right-0' : 'left-0'} z-50 max-h-64 min-w-full w-max max-w-72 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl shadow-black/15 animate-in fade-in duration-150 dark:border-slate-700 dark:bg-slate-900 ${menuClassName}`}
        >
          {options.map((option, index) => {
            const selected = option.value === value
            return (
              <button
                key={option.value}
                ref={element => { optionRefs.current[index] = element }}
                type="button"
                role="option"
                aria-selected={selected}
                disabled={option.disabled}
                onClick={() => chooseOption(option)}
                className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                  selected
                    ? 'bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-white'
                    : 'text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800/70'
                }`}
              >
                {option.icon && <span className="shrink-0" aria-hidden="true">{option.icon}</span>}
                <span className="min-w-0 flex-1">{option.label}</span>
                {selected && <Check size={14} className="shrink-0 text-emerald-600 dark:text-emerald-400" />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}