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

export interface ToolCatalogResponse {
  tools: AgentTool[]
  total: number
  source: string
  dynamic_tools_supported: boolean
}

export const getAgentToolCatalog = async (): Promise<ToolCatalogResponse> => {
  const res = await api.get('/admin/tools')
  return res.data
}
