import type { AiProvider, AiRequest, AiResponse } from './types.js';

/** For tests and CI: no network. Answers come from a list or a function, and every request is kept. */
export class FakeProvider implements AiProvider {
  readonly id = 'fake';
  readonly requests: AiRequest[] = [];
  constructor(private readonly answers: string[] | ((req: AiRequest) => string) = ['OK']) {}

  async complete(req: AiRequest): Promise<AiResponse> {
    this.requests.push(req);
    const text =
      typeof this.answers === 'function'
        ? this.answers(req)
        : (this.answers[Math.min(this.requests.length - 1, this.answers.length - 1)] ?? '');
    const size = (s: string) => Math.ceil(s.length / 4);
    return {
      text,
      model: 'fake-model',
      usage: {
        inputTokens: size(req.messages.map((m) => m.content).join('') + (req.system ?? '')),
        outputTokens: size(text),
      },
    };
  }
}
