// Qwen-specific prompt adjustments
export const QWEN_SYSTEM_SUFFIX = `
You are running as qwen2.5-coder. Use apply_patch for edits. Call one tool per turn. Keep explanations brief.`;

export function patchSystemPrompt(base: string): string {
  return base + QWEN_SYSTEM_SUFFIX;
}
