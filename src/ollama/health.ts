import { OllamaClient } from "./client.js";

export interface OllamaHealthResult {
  serviceAvailable: boolean;
  modelAvailable: boolean;
  canCallTools: boolean;
  error?: string;
}

export async function checkOllamaHealth(
  client: OllamaClient,
  modelAlias: string
): Promise<OllamaHealthResult> {
  const serviceAvailable = await client.isAvailable();
  if (!serviceAvailable) {
    return { serviceAvailable: false, modelAvailable: false, canCallTools: false, error: "Ollama service not reachable at configured URL." };
  }

  const models = await client.listModels();
  const modelAvailable = models.some((m) => m.startsWith(modelAlias));

  if (!modelAvailable) {
    return { serviceAvailable: true, modelAvailable: false, canCallTools: false, error: `Model ${modelAlias} not found in Ollama.` };
  }

  // Minimal tool-calling smoke test
  try {
    const result = await client.chat({
      model: modelAlias,
      messages: [{ role: "user", content: "Reply with only the word: pong" }],
      tools: [
        {
          type: "function",
          function: {
            name: "echo",
            description: "Echo a value",
            parameters: {
              type: "object",
              properties: { value: { type: "string" } },
              required: ["value"],
            },
          },
        },
      ],
    });

    const hasResponse = !!result.message.content || !!result.message.tool_calls;
    return { serviceAvailable: true, modelAvailable: true, canCallTools: hasResponse };
  } catch (err) {
    return {
      serviceAvailable: true,
      modelAvailable: true,
      canCallTools: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
