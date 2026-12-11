import api from '../../Auth/AxiosHelper'

export interface ToolParameterProperty {
  type?: string
  description?: string
  items?: ToolParameterProperty
  enum?: unknown[]
  default?: unknown
  anyOf?: ToolParameterProperty[]
}

export interface ToolParameterSchema {
  type?: string
  properties?: Record<string, ToolParameterProperty>
  required?: string[]
}

export interface AgentTool {
  name: string
  description: string
  source: 'native' | 'mcp' | 'openapi' | string
  category: string
  module: string
  requires: string[]
  notes: string
  modes: string[]
  mode_labels: string[]
  requires_documents: boolean
  parameters: ToolParameterSchema
}

export interface ToolSettings {
  maxToolIterations: number
  defaultMaxToolIterations: number
  minMaxToolIterations: number
  maxMaxToolIterationsLimit: number
}

export interface ToolCatalogResponse {
  tools: AgentTool[]
  total: number
  source: string
  dynamic_tools_supported: boolean
  settings?: ToolSettings
}

export const getAgentToolCatalog = async (): Promise<ToolCatalogResponse> => {
  const res = await api.get('/admin/tools')
  return res.data
}

export const getToolSettings = async (): Promise<ToolSettings> => {
  const res = await api.get('/admin/tools/settings')
  return res.data
}

export const updateToolSettings = async (maxToolIterations: number): Promise<ToolSettings> => {
  const res = await api.put('/admin/tools/settings', { maxToolIterations })
  return res.data
}
