// Ornith-specific prompt adjustments
export const ORNITH_SYSTEM_SUFFIX = `
You are running as ornith, a coding-specialized model. Use edit_file (exact old_text → new_text) to change existing files and write_file for new ones. Use concise action descriptions. Call one tool per response.`;

export function patchSystemPrompt(base: string): string {
  return base + ORNITH_SYSTEM_SUFFIX;
}
