import { mkdir, realpath, stat, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const plugin = fileURLToPath(new URL('./plugin.mjs', import.meta.url))
const directory = await realpath(process.argv[2] ?? new URL('./sample/', import.meta.url))
if (!(await stat(directory)).isDirectory()) throw new Error('统计对象必须是目录')
await mkdir(new URL('./workspace/', import.meta.url), { recursive: true })

const patch = `- id: persistent-bash
  disabled: true
- id: persistent-pwsh
  disabled: true
- id: tool-fs
  disabled: true
- id: sandbox-policy
  config:
    mode: read-only
- insert:
    - id: extension-counter
      name: ${JSON.stringify(plugin)}
      config:
        directory: ${JSON.stringify(directory)}
`

await writeFile(new URL('./cordis.yml', import.meta.url), patch)
