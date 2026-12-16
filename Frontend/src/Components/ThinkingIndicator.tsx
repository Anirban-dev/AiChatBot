import type { ReactNode } from 'react'

interface ThinkingIndicatorProps {
  label?: string
  trailing?: ReactNode
}

/**
 * Modern floating "Thinking..." pill (Gemini/ChatGPT style): soft grey glass
 * with a breathing orb and a shimmering label, theme-aware in light and dark.
 */
export const ThinkingIndicator = ({ label = 'Thinking...', trailing }: ThinkingIndicatorProps) => (
  <span className="thinking-pill" role="status" aria-live="polite">
    <span className="thinking-orb" aria-hidden="true" />
    <span className="thinking-label">{label}</span>
    {trailing}
  </span>
)

const TOOL_ACTIVITY: Record<string, string> = {
  web_search: 'Searching the web...',
  scrape_url: 'Reading the page...',
  vector_db_search: 'Searching your documents...',
  run_python: 'Running Python...',
  delegate_to_worker: 'Delegating to a worker...',
}

/** Same pill, used for the live tool-call state with a human-readable label. */
export const ToolActivity = ({ tool }: { tool: string }) => {
  const label = TOOL_ACTIVITY[tool]

  return (
    <span className="thinking-pill" role="status" aria-live="polite">
      <span className="thinking-orb" aria-hidden="true" />
      {label ? (
        <span className="thinking-label">{label}</span>
      ) : (
        <>
          <span className="thinking-label">Calling tool</span>
          <span className="thinking-chip">{tool}</span>
        </>
      )}
    </span>
  )
}
