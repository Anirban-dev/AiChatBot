import { useState } from 'react'
import {
  Brain, ChevronDown, Search, Globe, Database, Code2, Users, Wrench, Check, X, Copy, ExternalLink,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ToolCall } from './MessageBubble'
import type { ThinkingStepItem } from '../Context/ChatContext'

function getWebSearchUrls(tc: ToolCall): string[] {
  if (tc.urls && tc.urls.length > 0) return tc.urls
  if (!tc.result) return []
  const found: string[] = []
  for (const m of tc.result.matchAll(/^\s*URL:\s*(https?:\/\/\S+)/gm)) found.push(m[1])
  return found
}

const TOOL_META: Record<string, { label: string; Icon: LucideIcon }> = {
  web_search: { label: 'Web search', Icon: Search },
  scrape_url: { label: 'Read page', Icon: Globe },
  vector_db_search: { label: 'Documents', Icon: Database },
  run_python: { label: 'Python', Icon: Code2 },
  delegate_to_worker: { label: 'Worker', Icon: Users },
}

interface ThinkingBlockProps {
  reasoning?: string
  toolCalls?: ToolCall[]
  steps?: ThinkingStepItem[]
  active?: boolean
}

interface ToolStepProps {
  tc: ToolCall
  expanded: boolean
  copied: boolean
  onToggle: () => void
  onCopyCode: (id: string, code: string) => void
}

const ToolStep = ({ tc, expanded, copied, onToggle, onCopyCode }: ToolStepProps) => {
  const meta = TOOL_META[tc.name]
  const Icon = meta?.Icon ?? Wrench
  const label = meta?.label ?? tc.name
  const isRunning = tc.status === 'running'
  const isCompleted = tc.status === 'completed'
  const urls = tc.name === 'web_search' ? getWebSearchUrls(tc) : []
  const hasCode = tc.name === 'run_python' && Boolean(tc.code)
  const hasUrls = urls.length > 0
  const expandable = hasCode || hasUrls

  const row = (
    <>
      <Icon size={13} className="thinking-tool-icon" aria-hidden="true" />
      <span className={`thinking-tool-name ${isRunning ? 'is-shimmer' : ''}`}>{label}</span>
      <span className="thinking-tool-state">
        {isRunning && <span className="tool-chip-dot" aria-hidden="true" />}
        {isCompleted && <Check size={12} className="text-emerald-500" aria-hidden="true" />}
        {tc.status === 'failed' && <X size={12} className="text-rose-500" aria-hidden="true" />}
      </span>
      {expandable && (
        <ChevronDown
          size={12}
          className={`thinking-tool-chevron ${expanded ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      )}
    </>
  )

  return (
    <div className={`thinking-tool is-${tc.status} ${expandable ? 'is-interactive' : ''}`}>
      {expandable ? (
        <button
          type="button"
          className="thinking-tool-row"
          onClick={onToggle}
          aria-expanded={expanded}
          title={hasCode ? 'View generated Python code' : 'View fetched sources'}
        >
          {row}
        </button>
      ) : (
        <div className="thinking-tool-row" title={tc.error || tc.result || tc.name}>
          {row}
        </div>
      )}

      {expandable && (
        <div
          className={`thinking-collapse thinking-tool-collapse ${expanded ? 'is-open' : ''}`}
          aria-hidden={!expanded}
          inert={!expanded}
        >
          <div className="thinking-collapse-inner">
            <div className="thinking-tool-detail">
          {hasCode ? (
            <>
              <div className="tool-panel-head">
                <span>run_python · code</span>
                <button
                  type="button"
                  className="tool-panel-action"
                  onClick={() => onCopyCode(tc.id, tc.code!)}
                  title="Copy code"
                >
                  {copied ? <Check size={12} className="text-emerald-500" /> : <Copy size={12} />}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <pre className="tool-panel-code"><code>{tc.code}</code></pre>
            </>
          ) : (
            <>
              <div className="tool-panel-head">
                <span>web_search · sources ({urls.length})</span>
              </div>
              <ul className="tool-panel-list">
                {urls.map((url) => (
                  <li key={url}>
                    <a href={url} target="_blank" rel="noopener noreferrer" className="tool-panel-link">
                      <ExternalLink size={11} className="shrink-0 mt-0.5" />
                      <span>{url}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </>
          )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * One enclosed "thinking" card. While the model is working it opens up and
 * lists each step as it happens (reasoning, tool calls, more reasoning, ...);
 * once the answer starts it folds down to a single "Thought process" header.
 * Live step order comes from `steps`; persisted messages fall back to
 * reasoning first, then tool calls in order.
 */
export const ThinkingBlock = ({ reasoning, toolCalls = [], steps, active = false }: ThinkingBlockProps) => {
  const [openOverride, setOpenOverride] = useState<boolean | null>(null)
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({})
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const isOpen = openOverride ?? active
  const toolsById = new Map(toolCalls.map((tc) => [tc.id, tc]))

  const items: ThinkingStepItem[] = steps?.length
    ? steps.filter((s) => (s.kind === 'reasoning' ? s.text.trim().length > 0 : toolsById.has(s.toolCallId)))
    : [
        ...(reasoning ? [{ kind: 'reasoning' as const, text: reasoning }] : []),
        ...toolCalls.map((tc) => ({ kind: 'tool' as const, toolCallId: tc.id })),
      ]

  const handleCopyCode = async (id: string, code: string) => {
    try {
      await navigator.clipboard.writeText(code)
      setCopiedId(id)
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500)
    } catch { /* ignore clipboard errors */ }
  }

  return (
    <section className={`thinking-block ${active ? 'is-active' : ''} ${isOpen ? 'is-open' : ''}`}>
      <button
        type="button"
        className="thinking-block-head"
        onClick={() => setOpenOverride(!isOpen)}
        aria-expanded={isOpen}
        title={isOpen ? 'Hide thinking' : 'Show thinking'}
      >
        {active ? (
          <>
            <span className="thinking-orb" aria-hidden="true" />
            <span className="thinking-label">Thinking...</span>
          </>
        ) : (
          <>
            <Brain size={14} className="thinking-head-icon" aria-hidden="true" />
            <span>Thought process</span>
          </>
        )}
        <span className="thinking-head-spacer" />
        {toolCalls.length > 0 && (
          <span className="thinking-head-meta">
            {toolCalls.length} tool{toolCalls.length === 1 ? '' : 's'}
          </span>
        )}
        <ChevronDown
          size={14}
          className={`thinking-head-chevron ${isOpen ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>

      <div
        className={`thinking-collapse thinking-block-collapse ${isOpen ? 'is-open' : ''}`}
        aria-hidden={!isOpen}
        inert={!isOpen}
      >
        <div className="thinking-collapse-inner">
          <div className="thinking-block-body">
            {items.map((item, idx) => {
            if (item.kind === 'reasoning') {
              return (
                <div key={`reasoning-${idx}`} className="thinking-step">
                  <span className="thinking-step-marker" aria-hidden="true" />
                  <p className="thinking-step-text">{item.text}</p>
                </div>
              )
            }
            const tc = toolsById.get(item.toolCallId)
            if (!tc) return null
            return (
              <ToolStep
                key={tc.id}
                tc={tc}
                expanded={Boolean(expandedTools[tc.id])}
                copied={copiedId === tc.id}
                onToggle={() => setExpandedTools((prev) => ({ ...prev, [tc.id]: !prev[tc.id] }))}
                onCopyCode={handleCopyCode}
              />
            )
          })}
          </div>
        </div>
      </div>
    </section>
  )
}
