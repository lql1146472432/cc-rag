import { ApiError, errorResponse } from '../middleware/errorHandler.js'
import { codeKnowledgeBaseService } from '../services/codeKnowledgeBaseService.js'

type UploadManifestEntry = {
  originalName: string
  relativePath: string
  storedPath: string
}

export async function handleCodeKnowledgeApi(
  req: Request,
  _url: URL,
  segments: string[],
): Promise<Response> {
  try {
    const sub = segments[2]

    if (!sub && req.method === 'GET') {
      return Response.json({
        collections: await codeKnowledgeBaseService.listCollections(),
      })
    }

    if (sub === 'index-progress' && req.method === 'GET') {
      const progress = await codeKnowledgeBaseService.getIndexProgress()
      return Response.json({ progress })
    }

    if (sub === 'upload' && req.method === 'POST') {
      const contentType = req.headers.get('Content-Type') || ''
      if (contentType.includes('multipart/form-data')) {
        const form = await req.formData()
        const collectionName = String(form.get('collectionName') || '').trim()
        const manifestRaw = String(form.get('manifest') || '[]')
        if (!collectionName) {
          throw ApiError.badRequest('Missing collectionName in upload form')
        }

        const files = form.getAll('files').filter((entry): entry is File => entry instanceof File)
        const manifest = parseManifest(manifestRaw)
        const result = await codeKnowledgeBaseService.indexUploadedFiles({
          collectionName,
          files,
          manifest,
        })
        return Response.json({ ok: true, ...result }, { status: 201 })
      }

      const body = await parseJsonBody(req)
      const collectionName = asNonEmptyString(body.collectionName, 'collectionName')
      const sourcePath = asNonEmptyString(body.sourcePath, 'sourcePath')
      const result = await codeKnowledgeBaseService.indexProjectPath({
        collectionName,
        sourcePath,
      })
      return Response.json({ ok: true, ...result }, { status: 201 })
    }

    if (sub === 'query' && req.method === 'POST') {
      const body = await parseJsonBody(req)
      const collectionName = asNonEmptyString(body.collectionName, 'collectionName')
      const query = asNonEmptyString(body.query, 'query')
      const topK = typeof body.topK === 'number' ? body.topK : undefined

      return Response.json({
        results: await codeKnowledgeBaseService.query({ collectionName, query, topK }),
      })
    }

    if (sub && req.method === 'DELETE') {
      const collectionName = sub.trim()
      if (!collectionName) {
        throw ApiError.badRequest('Missing collection name')
      }
      await codeKnowledgeBaseService.deleteCollection(collectionName)
      return Response.json({ ok: true })
    }

    throw ApiError.notFound(`Unknown code knowledge endpoint: ${sub ?? '(root)'}`)
  } catch (error) {
    return errorResponse(error)
  }
}

function parseManifest(raw: string): UploadManifestEntry[] {
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) {
      throw new Error('manifest is not an array')
    }
    return parsed.map((entry) => {
      if (!entry || typeof entry !== 'object') {
        throw new Error('manifest entry is not an object')
      }
      const originalName = typeof (entry as Record<string, unknown>).originalName === 'string'
        ? (entry as Record<string, unknown>).originalName as string
        : ''
      const relativePath = typeof (entry as Record<string, unknown>).relativePath === 'string'
        ? (entry as Record<string, unknown>).relativePath as string
        : ''
      const storedPath = typeof (entry as Record<string, unknown>).storedPath === 'string'
        ? (entry as Record<string, unknown>).storedPath as string
        : relativePath
      return { originalName, relativePath, storedPath }
    })
  } catch (error) {
    throw ApiError.badRequest(`Invalid upload manifest: ${error instanceof Error ? error.message : String(error)}`)
  }
}

function asNonEmptyString(value: unknown, fieldName: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw ApiError.badRequest(`Missing or invalid "${fieldName}"`)
  }
  return value.trim()
}

async function parseJsonBody(req: Request): Promise<Record<string, unknown>> {
  try {
    return (await req.json()) as Record<string, unknown>
  } catch {
    throw ApiError.badRequest('Invalid JSON body')
  }
}
