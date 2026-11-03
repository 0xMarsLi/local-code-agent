// Kept apart from client.ts so tests that mock the client still get the real error class.

/** Non-2xx response from Ollama. Keeps the status and body so callers can decide to retry. */
export class OllamaHttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
  ) {
    super(`Ollama chat failed ${status}: ${body}`);
    this.name = "OllamaHttpError";
  }

  /**
   * Ollama returns 500 when it cannot parse the model's tool-call output
   * (e.g. "XML syntax error … element <function> closed by </parameter>"). The request is
   * fine; the sample was malformed, so asking again usually works.
   */
  get isMalformedModelOutput(): boolean {
    return this.status === 500 && /syntax error|failed to parse|error parsing|unmarshal|invalid character|tool call/i.test(this.body);
  }
}
