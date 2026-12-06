import { open, readFile } from 'node:fs/promises'

/** CS2 demo magic bytes: Source 2 demos start with "PBDEMS2" (Valve Demo 2)
 *  or the older "HL2DEMO" header. We only check the first bytes — the real
 *  validation happens when the worker parses the file. */
const DEMO_MAGICS = ['PBDEMS2', 'HL2DEMO']

export const DEFAULT_MAX_UPLOAD_MB = 300

/** Returns a user-facing (pt-BR) error message, or null if the upload is acceptable. */
export function validateUploadMeta(
  filename: string | undefined,
  sizeBytes: number,
  maxBytes: number,
): string | null {
  if (!filename) return 'Nenhum arquivo enviado.'
  if (!filename.toLowerCase().endsWith('.dem')) {
    return 'Formato inválido: envie um arquivo .dem do CS2.'
  }
  if (sizeBytes <= 0) return 'O arquivo está vazio.'
  if (sizeBytes > maxBytes) {
    const mb = Math.floor(maxBytes / (1024 * 1024))
    return `Arquivo grande demais: máximo de ${mb} MB.`
  }
  return null
}

/** Cheap sanity check that the file looks like a Source-engine demo. */
export async function isDemoFile(filePath: string): Promise<boolean> {
  const fh = await open(filePath, 'r')
  try {
    const buf = Buffer.alloc(16)
    const { bytesRead } = await fh.read(buf, 0, 16, 0)
    const head = buf.subarray(0, bytesRead).toString('latin1')
    return DEMO_MAGICS.some((m) => head.includes(m))
  } finally {
    await fh.close()
  }
}

/** Read the first bytes of a file (used by tests / quick inspection). */
export async function readHead(filePath: string, length = 64): Promise<Buffer> {
  const buf = Buffer.alloc(length)
  const fh = await open(filePath, 'r')
  try {
    const { bytesRead } = await fh.read(buf, 0, length, 0)
    return buf.subarray(0, bytesRead)
  } finally {
    await fh.close()
  }
}

// `readFile` re-exported so tests can use a single import surface if needed.
export { readFile }
