import { api, getApiUrl } from './client'

export type CodeKnowledgeIndexResponse = {
  ok: boolean
  collection: string
  chunkCount: number
  sourceCount: number
}

type UploadFilesOptions = {
  onProgress?: (progress: { loaded: number; total: number; percent: number }) => void
}

export type CodeKnowledgeQueryItem = {
  id: string
  score: number
  content: string
  metadata: Record<string, unknown>
}

export const codeKnowledgeApi = {
  listCollections() {
    return api.get<{ collections: Array<{ name: string; chunkCount: number; sourceCount: number }> }>('/api/code-knowledge', {
      timeout: 15_000,
    })
  },

  indexPath(input: { collectionName: string; sourcePath: string }) {
    return api.post<CodeKnowledgeIndexResponse>('/api/code-knowledge/upload', input)
  },

  async uploadFiles(files: File[], options: UploadFilesOptions = {}) {
    const form = new FormData()
    const collectionName = inferCollectionName(files)

    form.append('collectionName', collectionName)
    form.append('manifest', JSON.stringify(files.map((file) => ({
      originalName: file.name,
      relativePath: relativeFilePath(file),
      storedPath: relativeFilePath(file),
    }))))

    for (const file of files) {
      form.append('files', file)
    }

    return uploadCodeKnowledgeForm(form, options)
  },

  query(input: { collectionName: string; query: string; topK?: number }) {
    return api.post<{ results: CodeKnowledgeQueryItem[] }>('/api/code-knowledge/query', input, {
      timeout: 45_000,
    })
  },

  deleteCollection(collectionName: string) {
    return api.delete<{ ok: boolean }>(`/api/code-knowledge/${encodeURIComponent(collectionName)}`)
  },

  getIndexProgress() {
    return api.get<{ progress: { collection: string; phase: string; current: number; total: number } | null }>('/api/code-knowledge/index-progress', {
      timeout: 5_000,
    })
  },
}

async function uploadCodeKnowledgeForm(form: FormData, options: UploadFilesOptions): Promise<CodeKnowledgeIndexResponse> {
  if (typeof XMLHttpRequest === 'undefined') {
    const response = await fetch(getApiUrl('/api/code-knowledge/upload'), {
      method: 'POST',
      body: form,
    })

    if (!response.ok) {
      const body = await response.json().catch(() => response.text())
      const message = typeof body === 'object' && body && 'message' in body
        ? String((body as Record<string, unknown>).message)
        : String(body)
      throw new Error(message || `Upload failed with status ${response.status}`)
    }

    return response.json() as Promise<CodeKnowledgeIndexResponse>
  }

  return new Promise<CodeKnowledgeIndexResponse>((resolve, reject) => {
    const request = new XMLHttpRequest()
    request.open('POST', getApiUrl('/api/code-knowledge/upload'))
    request.responseType = 'json'

    request.upload.addEventListener('progress', (event) => {
      if (!event.lengthComputable) return
      options.onProgress?.({
        loaded: event.loaded,
        total: event.total,
        percent: Math.min(100, Math.round((event.loaded / event.total) * 100)),
      })
    })

    request.addEventListener('load', () => {
      const responseObject = normalizeUploadResponse(request.response, request.responseText)
      if (request.status >= 200 && request.status < 300) {
        if (responseObject) {
          resolve(responseObject as CodeKnowledgeIndexResponse)
          return
        }
        reject(new Error('Upload succeeded but returned an invalid response body'))
        return
      }

      const message = typeof responseObject?.message === 'string'
        ? responseObject.message
        : request.responseText || `Upload failed with status ${request.status}`
      reject(new Error(message))
    })

    request.addEventListener('error', () => {
      reject(new Error('Upload failed due to a network error'))
    })

    request.send(form)
  })
}

function normalizeUploadResponse(response: unknown, responseText: string): Record<string, unknown> | null {
  if (response && typeof response === 'object') {
    return response as Record<string, unknown>
  }
  try {
    const parsed = JSON.parse(responseText) as unknown
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : null
  } catch {
    return null
  }
}

function relativeFilePath(file: File): string {
  const candidate = (file as File & { webkitRelativePath?: string }).webkitRelativePath
  return candidate && candidate.trim().length > 0 ? candidate : file.name
}

function inferCollectionName(files: File[]): string {
  const first = files[0]
  if (!first) return 'code-knowledge'
  const firstPath = relativeFilePath(first)
  return firstPath.split('/').filter(Boolean)[0] || 'code-knowledge'
}
