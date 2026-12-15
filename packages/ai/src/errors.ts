export type AiErrorCode =
  | 'not_configured'
  | 'auth'
  | 'rate_limited'
  | 'network'
  | 'timeout'
  | 'bad_response'
  | 'refused'
  | 'invalid_output';

/** Messages are written for the person using FlowTest and say how to fix the problem. */
export class AiError extends Error {
  constructor(
    readonly code: AiErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AiError';
  }
}

export function errorForStatus(status: number): AiError {
  if (status === 401 || status === 403)
    return new AiError(
      'auth',
      'The AI service did not accept the API key. Open Settings, then AI, and paste the key again.',
    );
  if (status === 429)
    return new AiError(
      'rate_limited',
      'The AI service is busy or your usage limit there is reached. Wait a minute and try again, or check the limits on your AI account.',
    );
  if (status === 404)
    return new AiError(
      'bad_response',
      'The AI service does not know that model or address. Check the model name and service address in Settings, then AI.',
    );
  if (status >= 500)
    return new AiError(
      'network',
      'The AI service is having trouble right now. Try again in a few minutes.',
    );
  return new AiError('bad_response', `The AI service rejected the request (code ${status}).`);
}

export function errorForException(e: unknown): AiError {
  if (e instanceof AiError) return e;
  if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError'))
    return new AiError(
      'timeout',
      'The AI service took too long to answer. Try again, or pick a faster model in Settings, then AI.',
    );
  return new AiError(
    'network',
    'FlowTest could not reach the AI service. Check the service address in Settings, then AI, and that this server can reach it.',
  );
}
