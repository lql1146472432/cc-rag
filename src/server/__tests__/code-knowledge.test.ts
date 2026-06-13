import { describe, it, expect, beforeEach, spyOn } from 'bun:test'
import * as fs from 'fs/promises'
import { handleCodeKnowledgeApi } from '../api/code-knowledge.js'
import { CodeKnowledgeBaseService, codeKnowledgeBaseService } from '../services/codeKnowledgeBaseService.js'

function makeRequest(method: string, pathname: string, body?: unknown) {
  const url = new URL(`http://localhost:3456${pathname}`)
  return {
    url,
    segments: url.pathname.split('/').filter(Boolean),
    req: new Request(url.toString(), {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),
  }
}

describe('code knowledge api', () => {
  beforeEach(() => {
    spyOn(codeKnowledgeBaseService, 'listCollections').mockResolvedValue([
      { name: 'repo-a', chunkCount: 10, sourceCount: 2 },
    ])
    spyOn(codeKnowledgeBaseService, 'indexProjectPath').mockResolvedValue({
      collection: 'repo-a',
      chunkCount: 12,
      sourceCount: 3,
    })
    spyOn(codeKnowledgeBaseService, 'query').mockResolvedValue([
      {
        id: 'repo-a-1',
        score: 0.9,
        content: 'def test(): pass',
        metadata: { path: '/repo/app.py', start_line: 1, end_line: 1 },
      },
    ])
  })

  it('lists indexed collections', async () => {
    const { req, url, segments } = makeRequest('GET', '/api/code-knowledge')
    const res = await handleCodeKnowledgeApi(req, url, segments)
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({
      collections: [{ name: 'repo-a', chunkCount: 10, sourceCount: 2 }],
    })
  })

  it('indexes a source path from json body', async () => {
    const { req, url, segments } = makeRequest('POST', '/api/code-knowledge/upload', {
      collectionName: 'repo-a',
      sourcePath: '/workspace/repo-a',
    })
    const res = await handleCodeKnowledgeApi(req, url, segments)
    expect(res.status).toBe(201)
    await expect(res.json()).resolves.toMatchObject({
      ok: true,
      collection: 'repo-a',
      chunkCount: 12,
      sourceCount: 3,
    })
  })

  it('queries indexed code snippets', async () => {
    const { req, url, segments } = makeRequest('POST', '/api/code-knowledge/query', {
      collectionName: 'repo-a',
      query: 'test helper',
      topK: 5,
    })
    const res = await handleCodeKnowledgeApi(req, url, segments)
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({
      results: [
        {
          id: 'repo-a-1',
          score: 0.9,
          content: 'def test(): pass',
          metadata: { path: '/repo/app.py', start_line: 1, end_line: 1 },
        },
      ],
    })
  })

  it('returns an empty collection list without starting python when no local db exists', async () => {
    const service = new CodeKnowledgeBaseService()
    spyOn(fs, 'stat').mockResolvedValueOnce(null as never)
    const runPythonSpy = spyOn(service as never, 'runPython')

    await expect(service.listCollections()).resolves.toEqual([])
    expect(runPythonSpy).not.toHaveBeenCalled()
  })

})
