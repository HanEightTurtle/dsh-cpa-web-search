import { applyWith } from './lib.js'

export const name = 'cpa-web-search'

export const inject = ['tools', 'systemPrompt', 'credentials', 'sessions', 'llm', 'agents']

export function apply(ctx, config) {
  return applyWith(ctx, config)
}
