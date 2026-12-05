import { Brain } from 'lucide-react'

interface ThinkingIndicatorProps {
  label?: string
}

export const ThinkingIndicator = ({ label = 'Thinking...' }: ThinkingIndicatorProps) => (
  <div className="inline-flex items-center gap-2.5 py-0.5 select-none">
    <span className="relative flex items-center justify-center w-5 h-5 shrink-0">
      <span className="absolute inset-0 rounded-full bg-amber-500/20 dark:bg-amber-400/20 animate-ping" />
      <Brain size={15} className="relative text-amber-600 dark:text-amber-400 animate-brain-breathe" />
    </span>
    <span className="text-xs font-semibold tracking-wide animate-thinking-shimmer">
      {label}
    </span>
  </div>
)
