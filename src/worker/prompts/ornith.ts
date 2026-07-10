// Ornith-specific prompt adjustments
export const ORNITH_SYSTEM_SUFFIX = `
You are running as ornith, a coding-specialized model. Prefer apply_patch for modifications. Use concise action descriptions. Call one tool per response.`;

export function patchSystemPrompt(base: string): string {
  return base + ORNITH_SYSTEM_SUFFIX;
}
