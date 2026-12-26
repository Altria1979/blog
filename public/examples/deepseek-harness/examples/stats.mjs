import { readdir } from 'node:fs/promises'
import { extname } from 'node:path'

const formats = new Set(['.md', '.csv', '.py', '.pdf', '.docx', '.xlsx'])

export async function countExtensions(directory) {
  const files = await readdir(directory, { withFileTypes: true })
  const counts = Object.create(null)
  for (const file of files) {
    if (!file.isFile() || file.name.startsWith('.')) continue
    const ext = extname(file.name).toLowerCase()
    const type = formats.has(ext) ? ext : '其他'
    counts[type] = (counts[type] ?? 0) + 1
  }
  return counts
}

if (import.meta.main) {
  const directory = process.argv[2] ?? new URL('./sample/', import.meta.url)
  console.log(JSON.stringify(await countExtensions(directory)))
}
