import { useEffect, useMemo, useState, useCallback } from 'react'
import {
  Wrench,
  Globe,
  Code2,
  FileText,
  Search,
  RefreshCw,
  ChevronDown,
  AlertCircle,
  Lock,
  Server,
} from 'lucide-react'
import {
  getAgentToolCatalog,
  updateToolSettings,
  type AgentTool,
  type ToolCatalogResponse,
  type ToolSettings,
} from '../../API/Admin/AdminTools'

interface Props {
  onExpired: () => void
}

const CATEGORY_ICONS: Record<string, typeof Globe> = {
  Web: Globe,
  Compute: Code2,
  Documents: FileText,
}

const CATEGORY_STYLES: Record<string, string> = {
  Web: 'bg-sky-50 dark:bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-200 dark:border-sky-500/20',
  Compute: 'bg-violet-50 dark:bg-violet-500/10 text-violet-600 dark:text-violet-400 border-violet-200 dark:border-violet-500/20',
  Documents: 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-200 dark:border-emerald-500/20',
  Other: 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700',
}

const SOURCE_STYLES: Record<string, string> = {
  native: 'bg-indigo-50 dark:bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-200 dark:border-indigo-500/20',
  mcp: 'bg-amber-50 dark:bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-200 dark:border-amber-500/20',
  openapi: 'bg-cyan-50 dark:bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 border-cyan-200 dark:border-cyan-500/20',
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Failed to load the tool catalog.'
}

function isAuthError(message: string): boolean {
  const m = message.toLowerCase()
  return m.includes('expired') || m.includes('unauthorized') || m.includes('denied') || m.includes('token')
}

interface ParameterRow {
  name: string
  type: string
  required: boolean
  description: string
  enum?: unknown[]
}

function parameterRows(tool: AgentTool): ParameterRow[] {
  const schema = tool.parameters || {}
  const required = new Set(schema.required || [])
  return Object.entries(schema.properties || {}).map(([name, prop]) => {
    let type = prop.type || ''
    if (!type && prop.anyOf) {
      type = prop.anyOf.map(p => p.type).filter(Boolean).join(' | ')
    }
    if (type === 'array' && prop.items?.type) type = `${prop.items.type}[]`
    return {
      name,
      type: type || 'any',
      required: required.has(name),
      description: prop.description || '',
      enum: prop.enum,
    }
  })
}

const ToolCard = ({ tool }: { tool: AgentTool }) => {
  const [open, setOpen] = useState(false)
  const Icon = CATEGORY_ICONS[tool.category] || Wrench
  const categoryStyle = CATEGORY_STYLES[tool.category] || CATEGORY_STYLES.Other
  const sourceStyle = SOURCE_STYLES[tool.source] || SOURCE_STYLES.native
  const rows = parameterRows(tool)

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm hover:border-indigo-300 dark:hover:border-indigo-500/40 transition overflow-hidden">
      <div className="p-5 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className={`shrink-0 p-2 rounded-xl border ${categoryStyle}`}>
              <Icon size={16} />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-mono text-sm font-bold text-slate-800 dark:text-slate-100 truncate">
                  {tool.name}
                </h3>
                <span className={`px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wider rounded border ${sourceStyle}`}>
                  {tool.source}
                </span>
                <span className={`px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wider rounded border ${categoryStyle}`}>
                  {tool.category}
                </span>
              </div>
              <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500 mt-0.5 truncate">
                {tool.module || 'built-in'}
              </p>
            </div>
          </div>

          <button
            onClick={() => setOpen(v => !v)}
            className="shrink-0 p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
            title={open ? 'Hide schema' : 'Show schema'}
          >
            {open ? <ChevronDown size={15} /> : <ChevronDown size={15} className="-rotate-90" />}
          </button>
        </div>

        <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
          {tool.description || 'No description provided.'}
        </p>

        <div className="flex flex-wrap items-center gap-1.5">
          {tool.mode_labels.map(mode => (
            <span
              key={mode}
              className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700"
            >
              {mode}
            </span>
          ))}
          {tool.requires_documents && (
            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-50 dark:bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-200 dark:border-amber-500/20">
              Needs uploaded docs
            </span>
          )}
          {tool.requires.length === 0 && (
            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/20">
              No external config
            </span>
          )}
        </div>
      </div>

      {open && (
        <div className="border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-5 space-y-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <Lock size={11} />
              Requirements
            </div>
            {tool.requires.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {tool.requires.map(req => (
                  <span
                    key={req}
                    className="px-1.5 py-0.5 rounded font-mono text-[10px] bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800"
                  >
                    {req}
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Runs without extra configuration.
              </p>
            )}
            {tool.notes && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">{tool.notes}</p>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <Server size={11} />
              Arguments
            </div>
            {rows.length > 0 ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                <table className="w-full text-left text-[11px]">
                  <thead>
                    <tr className="border-b border-slate-100 dark:border-slate-800 text-slate-400 dark:text-slate-500">
                      <th className="px-3 py-1.5 font-bold">Name</th>
                      <th className="px-3 py-1.5 font-bold">Type</th>
                      <th className="px-3 py-1.5 font-bold">Description</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                    {rows.map(row => (
                      <tr key={row.name}>
                        <td className="px-3 py-1.5 font-mono font-bold text-slate-700 dark:text-slate-200 whitespace-nowrap">
                          {row.name}
                          {row.required && <span className="text-rose-500 ml-0.5">*</span>}
                        </td>
                        <td className="px-3 py-1.5 font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {row.type}
                          {row.enum && row.enum.length > 0 && (
                            <span className="block text-[9px] text-slate-400">
                              {row.enum.map(String).join(' | ')}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-1.5 text-slate-500 dark:text-slate-400">
                          {row.description || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                This tool takes no arguments.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export const ToolsTab = ({ onExpired }: Props) => {
  const [catalog, setCatalog] = useState<ToolCatalogResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('All')
  const [settings, setSettings] = useState<ToolSettings | null>(null)
  const [maxToolIterations, setMaxToolIterations] = useState<number>(5)
  const [savingSettings, setSavingSettings] = useState(false)
  const [settingsMsg, setSettingsMsg] = useState('')

  const fetchCatalog = useCallback(async () => {
    setLoading(true)
    setError('')
    setSettingsMsg('')
    try {
      const data = await getAgentToolCatalog()
      setCatalog(data)
      if (data.settings) {
        setSettings(data.settings)
        setMaxToolIterations(data.settings.maxToolIterations)
      }
    } catch (err) {
      const message = errMessage(err)
      if (isAuthError(message)) onExpired()
      else setError(message)
    } finally {
      setLoading(false)
    }
  }, [onExpired])

  useEffect(() => {
    fetchCatalog()
  }, [fetchCatalog])

  const categories = useMemo(() => {
    const all = new Set((catalog?.tools || []).map(t => t.category))
    return ['All', ...Array.from(all).sort()]
  }, [catalog])

  const visibleTools = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (catalog?.tools || []).filter(tool => {
      if (category !== 'All' && tool.category !== category) return false
      if (!q) return true
      return (
        tool.name.toLowerCase().includes(q) ||
        tool.description.toLowerCase().includes(q) ||
        tool.category.toLowerCase().includes(q)
      )
    })
  }, [catalog, query, category])

  const saveSettings = async () => {
    setSavingSettings(true)
    setSettingsMsg('')
    try {
      const saved = await updateToolSettings(maxToolIterations)
      setSettings(saved)
      setMaxToolIterations(saved.maxToolIterations)
      setSettingsMsg('Saved.')
    } catch (err) {
      const message = errMessage(err)
      if (isAuthError(message)) onExpired()
      else setSettingsMsg(message || 'Failed to save settings.')
    } finally {
      setSavingSettings(false)
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <div className="p-1.5 rounded-lg bg-linear-to-tr from-indigo-600 to-violet-600 shadow-lg shadow-indigo-900/20">
              <Wrench size={15} className="text-white" />
            </div>
            <h2 className="font-bold text-lg text-slate-800 dark:text-slate-100">
              Agent Tools
            </h2>
            <span className="px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700">
              {catalog?.total ?? 0} native
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-2xl">
            Live catalog of tools compiled into the AI service. Names, descriptions and
            argument schemas are read directly from the running agent.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search size={12} className="absolute left-2.5 top-2.5 text-slate-400" />
            <input
              type="text"
              placeholder="Search tools…"
              value={query}
              onChange={e => setQuery(e.target.value)}
              className="pl-7 pr-3 py-1.5 w-44 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500/10 transition placeholder-slate-400"
            />
          </div>

          <button
            onClick={fetchCatalog}
            disabled={loading}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:border-indigo-300 dark:hover:border-indigo-500/40 transition cursor-pointer disabled:opacity-50"
            title="Reload tool catalog"
          >
            <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
            Refresh
          </button>
        </div>
      </div>

      {/* Category filter */}
      <div className="flex flex-wrap items-center gap-1.5">
        {categories.map(cat => (
          <button
            key={cat}
            onClick={() => setCategory(cat)}
            className={`px-3 py-1 text-[11px] font-bold rounded-lg border transition cursor-pointer ${
              category === cat
                ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                : 'bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-800 hover:border-indigo-300 dark:hover:border-indigo-500/40'
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      {/* Error */}
      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-950/20 p-3 text-xs text-rose-600 dark:text-rose-400">
          <AlertCircle size={14} className="shrink-0 mt-0.5" />
          <span className="flex-1">{error}</span>
          <button
            onClick={fetchCatalog}
            disabled={loading}
            className="shrink-0 flex items-center gap-1 px-2 py-1 rounded-lg font-bold border border-rose-300 dark:border-rose-500/40 hover:bg-rose-100 dark:hover:bg-rose-950/40 transition cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={11} className={loading ? 'animate-spin' : ''} />
            Retry
          </button>
        </div>
      )}

      {/* Tool runtime settings */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="text-xs font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200">
              Tool call limit
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 max-w-xl">
              Max tool-loop iterations per request. When reached, the agent stops calling tools and makes one final synthesis response.
              Default: {settings?.defaultMaxToolIterations ?? 5}.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={settings?.minMaxToolIterations ?? 1}
              max={settings?.maxMaxToolIterationsLimit ?? 20}
              value={maxToolIterations}
              onChange={e => setMaxToolIterations(Number(e.target.value))}
              className="w-24 px-3 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500/10"
            />
            <button
              onClick={saveSettings}
              disabled={savingSettings || !settings}
              className="px-3 py-1.5 text-xs font-bold rounded-xl bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-50 transition cursor-pointer"
            >
              {savingSettings ? 'Saving…' : 'Save'}
            </button>
            {settingsMsg && (
              <span className={`text-[11px] ${settingsMsg === 'Saved.' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'}`}>
                {settingsMsg}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Info banner */}
      {catalog && !catalog.dynamic_tools_supported && (
        <div className="flex items-start gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3 text-[11px] text-slate-500 dark:text-slate-400">
          <Lock size={13} className="shrink-0 mt-0.5" />
          <span>
            These tools are <strong className="text-slate-700 dark:text-slate-300">native</strong> —
            they ship with the AI service. Dynamic tools (MCP servers or OpenAPI endpoints) are
            not registered in this build yet.
          </span>
        </div>
      )}

      {/* Grid */}
      {loading && !catalog ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 animate-pulse"
            >
              <div className="h-4 bg-slate-100 dark:bg-slate-800 rounded w-1/3" />
              <div className="h-3 bg-slate-50 dark:bg-slate-800/60 rounded w-full" />
              <div className="h-3 bg-slate-50 dark:bg-slate-800/60 rounded w-2/3" />
            </div>
          ))}
        </div>
      ) : visibleTools.length > 0 ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {visibleTools.map(tool => (
            <ToolCard key={tool.name} tool={tool} />
          ))}
        </div>
      ) : (
        <div className="rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 bg-white/50 dark:bg-slate-900/40 py-16 text-center">
          <Wrench size={22} className="mx-auto text-slate-300 dark:text-slate-700" />
          <p className="mt-2 text-xs font-bold uppercase tracking-wider text-slate-400 dark:text-slate-600">
            {catalog ? 'No tools match this filter' : 'Tool catalog unavailable'}
          </p>
        </div>
      )}
    </div>
  )
}

export default ToolsTab
