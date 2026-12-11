import api from '../Auth/AxiosHelper'
import type { FileInfo } from './Msg'

export interface UploadResponse {
  fileInfo: FileInfo
  file?: string
  indexed?: boolean
  indexWarning?: string
}

export const uploadFile = async (file: File, chatId: string, signal?: AbortSignal): Promise<UploadResponse> => {
  const formData = new FormData()
  formData.append('chatId', chatId)
  formData.append('file', file)

  const response = await api.post(`/files/upload`, formData, { signal })
  return response.data
}

export const deleteFileFromRAG = async (filename: string, chatId: string) => {
  const response = await api.post(`/files/delete`, { filename, chatId })
  return response.data
}