import { useState, useEffect } from 'react'
import api from '../Auth/AxiosHelper'
import { Select } from './Select'

export interface ModelOption {
  value: 'small' | 'large' | 'thinking' | 'critiq'
  label: string
  icon: string
  hasVectorDB?: boolean
}

interface ModelSelectorProps {
  value: string
  onChange: (value: 'small' | 'large' | 'thinking' | 'critiq') => void
  disabled?: boolean
  size?: 'regular' | 'compact'
  vectorDBAvailable?: boolean
}

const MODEL_OPTIONS: ModelOption[] = [
  { value: 'small', label: 'Chat (Small)', icon: '✦', hasVectorDB: false },
  { value: 'large', label: 'Tools (Large)', icon: '⚡', hasVectorDB: true },
  { value: 'thinking', label: 'Reason (Thinking)', icon: '🧠', hasVectorDB: true },
  { value: 'critiq', label: 'Critique (Review)', icon: '🧐', hasVectorDB: true },
]

export const ModelSelector = ({
  value,
  onChange,
  disabled = false,
  size = 'regular',
  vectorDBAvailable = false
}: ModelSelectorProps) => {
  const [isMobile, setIsMobile] = useState(false)
  const [configuredTiers, setConfiguredTiers] = useState<ModelOption['value'][]>([])
  const [modelsLoaded, setModelsLoaded] = useState(false)

  useEffect(() => {
    let cancelled = false
    api.get('/config-status')
      .then(({ data }) => {
        if (!cancelled) {
          setConfiguredTiers(Array.isArray(data?.configuredTiers) ? data.configuredTiers : [])
        }
      })
      .catch(() => {
        if (!cancelled) setConfiguredTiers([])
      })
      .finally(() => {
        if (!cancelled) setModelsLoaded(true)
      })
    return () => { cancelled = true }
  }, [])

  // Detect mobile screen for icon-only mode
  useEffect(() => {
    const checkMobile = () => {
      setIsMobile(window.innerWidth < 480)
    }
    checkMobile()
    window.addEventListener('resize', checkMobile)
    return () => window.removeEventListener('resize', checkMobile)
  }, [])

  const availableOptions = MODEL_OPTIONS.filter(option => configuredTiers.includes(option.value))

  useEffect(() => {
    if (modelsLoaded && availableOptions.length > 0 && !configuredTiers.includes(value as ModelOption['value'])) {
      onChange(availableOptions[0].value)
    }
  }, [availableOptions, configuredTiers, modelsLoaded, onChange, value])

  return (
    <Select
      value={value as ModelOption['value']}
      options={availableOptions}
      onChange={onChange}
      ariaLabel="Select model"
      disabled={disabled || !modelsLoaded || availableOptions.length === 0}
      placement="top"
      align="right"
      hideChevron={isMobile}
      emptyLabel={modelsLoaded ? 'No models configured' : 'Loading models…'}
      renderValue={option => isMobile
        ? option?.icon ?? '…'
        : option ? <><span>{option.icon}</span><span>{option.label}</span></> : (modelsLoaded ? 'No models' : 'Loading…')}
      className={`
        inline-flex items-center justify-center gap-1.5 border bg-slate-50 dark:bg-white/[0.05]
        border-slate-200/80 dark:border-white/10 rounded-xl text-slate-700 dark:text-slate-200
        outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40
        cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed font-medium transition-colors
        hover:bg-slate-100 dark:hover:bg-white/[0.09]
        ${vectorDBAvailable && value !== 'small' ? 'border-indigo-300 dark:border-indigo-500/50' : ''}
        ${isMobile ? 'w-8 h-8 min-w-8 p-0 text-base' : `${size === 'compact' ? 'px-2.5 py-1' : 'px-2.5 py-1.5'} text-xs sm:text-[11px]`}
      `}
    />
  )
}
