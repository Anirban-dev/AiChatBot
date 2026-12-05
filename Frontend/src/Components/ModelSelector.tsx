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
        inline-flex items-center justify-center gap-1.5 border bg-gray-50 dark:bg-gray-700
        border-gray-200 dark:border-gray-600 rounded-xl text-gray-700 dark:text-gray-200
        outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60
        cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed font-semibold transition-colors
        hover:bg-gray-100 dark:hover:bg-gray-600 shadow-xs
        ${vectorDBAvailable && value !== 'small' ? 'border-violet-300 dark:border-violet-700' : ''}
        ${isMobile ? 'w-8 h-8 min-w-8 p-0 text-base' : `${size === 'compact' ? 'px-2 py-1' : 'px-2.5 py-1.5'} text-xs sm:text-[10px]`}
      `}
    />
  )
}
