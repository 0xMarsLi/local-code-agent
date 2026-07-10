import { writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { getConfigDir } from "../config/store.js";

export interface ModelfileParams {
  baseModel: string;
  contextWindow: number;
  temperature: number;
  topP?: number;
}

export function buildModelfile(params: ModelfileParams): string {
  const topP = params.topP ?? 0.9;
  return [
    `FROM ${params.baseModel}`,
    `PARAMETER num_ctx ${params.contextWindow}`,
    `PARAMETER temperature ${params.temperature}`,
    `PARAMETER top_p ${topP}`,
  ].join("\n") + "\n";
}

export async function saveModelfile(alias: string, content: string): Promise<string> {
  const dir = join(getConfigDir(), "modelfiles");
  await mkdir(dir, { recursive: true });
  const path = join(dir, `${alias}.Modelfile`);
  await writeFile(path, content, "utf-8");
  return path;
}
