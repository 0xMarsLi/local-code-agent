export type ClientName = "claude" | "codex";

export interface IntegrationResult {
  client: ClientName;
  mcpRegistered: boolean;
  instructionsInstalled: boolean;
  errors: string[];
}
