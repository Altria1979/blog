import { join } from 'node:path'
import { DeepSeekHarness } from '@deepseek-ai/dsh-sdk-client'

const root = import.meta.dirname
const workspace = join(root, 'workspace')

export async function ask(question, savedId, onProgress) {
  const harness = new DeepSeekHarness({
    profile: 'sdk-minimal',
    cwd: workspace,
    processCwd: workspace,
    dshHome: join(root, '.dsh-home'),
    patches: [join(root, 'cordis.yml')],
    model: process.env.DSH_MODEL || 'deepseek-flash',
  })
  function onNotification({ method, params }) {
    if (method !== 'session.event') return
    const type = params.event.type
    if (type === 'tool/call' || type === 'tool/result') onProgress?.(type)
  }

  try {
    const session = savedId == null
      ? harness.session()
      : await harness.resumeSession(savedId)
    const result = await session.run(question, { onNotification })
    if (result.finishReason !== 'completed') throw new Error(result.finishReason)
    return { sessionId: result.sessionId, answer: result.finalResponse }
  } finally {
    await harness.close()
  }
}

if (import.meta.main) {
  const first = await ask('请调用 count_extensions，按扩展名列出文件数。', null, console.log)
  console.log(first.answer)
  const second = await ask(
    '只看上次的结果，不要重新查询。哪种格式最多？占总数的多少？',
    first.sessionId,
    console.log,
  )
  console.log(second.answer)
}
