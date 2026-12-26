import { isAbsolute } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { countExtensions } from './stats.mjs'

export const name = 'extension-counter'
export const inject = ['tools']

export function apply(ctx, { directory }) {
  if (!isAbsolute(directory)) throw new Error('请配置统计目录的绝对路径')

  ctx.tools.register(defineTool({
    name: 'count_extensions',
    description: '按格式统计资料库顶层的非隐藏普通文件，未列出的类型归为其他。',
    parameters: {},
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute() {
      try {
        const counts = await countExtensions(directory)
        return JSON.stringify(counts)
      } catch {
        throw new Error('资料库统计失败，请检查数据源。')
      }
    },
  }))
}
