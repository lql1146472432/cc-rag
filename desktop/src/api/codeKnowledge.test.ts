import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { codeKnowledgeApi } from './codeKnowledge'
import { setBaseUrl } from './client'

describe('codeKnowledgeApi', () => {
  const originalXmlHttpRequest = globalThis.XMLHttpRequest

  beforeEach(() => {
    Object.defineProperty(globalThis, 'XMLHttpRequest', {
      configurable: true,
      value: undefined,
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    setBaseUrl('http://127.0.0.1:3456')
    Object.defineProperty(globalThis, 'XMLHttpRequest', {
      configurable: true,
      value: originalXmlHttpRequest,
    })
  })

  it('uploads files as multipart form data', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      ok: true,
      collection: 'repo',
      chunkCount: 8,
      sourceCount: 2,
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }))

    const file = new File(['const x = 1'], 'index.ts')
    await codeKnowledgeApi.uploadFiles([file])

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]!
    expect(String(url)).toContain('/api/code-knowledge/upload')
    expect(init?.method).toBe('POST')
    expect(init?.body).toBeInstanceOf(FormData)
  })

  it('reports upload progress through XMLHttpRequest when available', async () => {
    const uploadListeners = new Map<string, (event: ProgressEvent<EventTarget>) => void>()
    const requestListeners = new Map<string, () => void>()
    const send = vi.fn(function send(this: Record<string, unknown>) {
      this.status = 200
      this.response = {
        ok: true,
        collection: 'repo',
        chunkCount: 8,
        sourceCount: 2,
      }
      uploadListeners.get('progress')?.({ lengthComputable: true, loaded: 5, total: 10 } as ProgressEvent<EventTarget>)
      requestListeners.get('load')?.()
    })

    class MockXHR {
      status = 0
      response: unknown = null
      responseText = ''
      responseType = ''
      upload = {
        addEventListener: (type: string, listener: (event: ProgressEvent<EventTarget>) => void) => {
          uploadListeners.set(type, listener)
        },
      }

      open = vi.fn()

      addEventListener(type: string, listener: () => void) {
        requestListeners.set(type, listener)
      }

      send = send
    }

    Object.defineProperty(globalThis, 'XMLHttpRequest', {
      configurable: true,
      value: MockXHR,
    })

    const onProgress = vi.fn()
    const result = await codeKnowledgeApi.uploadFiles([new File(['const x = 1'], 'index.ts')], { onProgress })

    expect(onProgress).toHaveBeenCalledWith({ loaded: 5, total: 10, percent: 50 })
    expect(send).toHaveBeenCalledTimes(1)
    expect(result).toEqual({
      ok: true,
      collection: 'repo',
      chunkCount: 8,
      sourceCount: 2,
    })
  })
})
