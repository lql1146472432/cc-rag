const LAST_INDEX_RESULT_STORAGE_KEY = 'cc-haha-code-knowledge-last-index-result'

export type CodeKnowledgeLastIndexResult = {
  collection: string
  chunkCount: number
  sourceCount: number
  timestamp: number
}

export function readLastCodeKnowledgeIndexResult(): CodeKnowledgeLastIndexResult | null {
  if (typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(LAST_INDEX_RESULT_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<CodeKnowledgeLastIndexResult>
    if (
      typeof parsed.collection !== 'string' ||
      typeof parsed.chunkCount !== 'number' ||
      typeof parsed.sourceCount !== 'number' ||
      typeof parsed.timestamp !== 'number'
    ) {
      return null
    }
    return {
      collection: parsed.collection,
      chunkCount: parsed.chunkCount,
      sourceCount: parsed.sourceCount,
      timestamp: parsed.timestamp,
    }
  } catch {
    return null
  }
}

export function writeLastCodeKnowledgeIndexResult(result: Omit<CodeKnowledgeLastIndexResult, 'timestamp'>): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(LAST_INDEX_RESULT_STORAGE_KEY, JSON.stringify({
      ...result,
      timestamp: Date.now(),
    }))
  } catch {
    // Local-only UI hint; ignore storage failures.
  }
}
