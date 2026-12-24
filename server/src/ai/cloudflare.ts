import { redact } from './gemini.js';
import {
  AiProviderError,
  type AiProvider,
  type ExtractOptions,
  type ExtractionInput,
} from './provider.js';
import { partLabel, SYSTEM_INSTRUCTION } from './request.js';
import { WARNING_CODES } from './schema.js';

/**
 * Backup reader on Cloudflare Workers AI (an open-weight vision model, by default Mistral Small 3.1).
 * Used after the Gemini models and before the local OCR reader (D93). Cloudflare's free allowance
 * is 10,000 "neurons" a day, reset at 00:00 UTC, so the provider keeps its own daily request cap and
 * steps aside (kind `quota`) before the allowance runs out. Images only: a PDF in the upload makes
 * it step aside too, and the local reader reads the PDF's text layer.
 */
export const DEFAULT_CLOUDFLARE_MODEL = '@cf/mistralai/mistral-small-3.1-24b-instruct';
export const DEFAULT_CLOUDFLARE_DAILY_LIMIT = 20;
const DEFAULT_TIMEOUT_MS = 90_000;
const DEFAULT_MAX_TOKENS = 8_192;

/** Gemini gets the shape from a response schema; this model gets it spelled out in the prompt. */
export const JSON_SHAPE = `Return ONE JSON object with exactly these keys (example values show the types):
{"title":"…","subject":"…","language":["en"],
"pages":[{"pageNumber":1,"extractedText":"…","confidence":"high","unclearSegments":["…"]}],
"warnings":[{"code":"unclear_text","message":"…","pageNumber":1}],
"topics":[{"key":"t1","title":"…","summary":"…","keyPoints":["…"]}],
"definitions":[{"term":"…","definition":"…","topicKey":"t1"}],
"flashcards":[{"front":"…","back":"…","topicKey":"t1"}],
"quiz":[{"question":"…","choices":["…","…","…","…"],"answerIndex":0,"explanation":"…","topicKey":"t1"}],
"mindMap":[{"key":"m1","label":"…","parentKey":null}]}
- confidence is "high", "medium" or "low". warning code is one of: ${WARNING_CODES.join(', ')}.
- pageNumber in warnings may be null. topicKey may be null. Exactly one mindMap node has parentKey null.
- Keep the answer short enough to finish: at most 40 flashcards and 20 quiz questions.
- Use empty arrays when there is nothing to put in a list. No markdown, no code fences, no text outside the JSON.`;

export interface CloudflareProviderOptions {
  accountId: string;
  apiToken: string;
  model?: string;
  timeoutMs?: number;
  /** Requests per UTC day before stepping aside, so the free neuron allowance is never exhausted. */
  dailyLimit?: number;
  maxTokens?: number;
  /** For tests. */
  fetchImpl?: typeof fetch;
  now?: () => Date;
}

type ContentPart =
  { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };

/** Builds the OpenAI-compatible chat body. Pure function for tests. */
export function buildCloudflareBody(input: ExtractionInput, model: string, maxTokens: number) {
  const total = input.pages.length;
  const content: ContentPart[] = [
    {
      type: 'text',
      text: `The student uploaded ${total} page${total === 1 ? '' : 's'} in this order. Return exactly ${total} entr${total === 1 ? 'y' : 'ies'} in "pages" (pageNumber 1–${total}).`,
    },
  ];
  for (const file of input.files) {
    content.push({ type: 'text', text: partLabel(file) });
    content.push({
      type: 'image_url',
      image_url: { url: `data:${file.mimeType};base64,${file.data.toString('base64')}` },
    });
  }
  content.push({ type: 'text', text: 'Now return the JSON object for these pages.' });
  return {
    model,
    temperature: 0.2,
    max_tokens: maxTokens,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: `${SYSTEM_INSTRUCTION}\n\n${JSON_SHAPE}` },
      { role: 'user', content },
    ],
  };
}

/** Parses the model's text into JSON, tolerating a code fence or text around the object. */
export function parseModelJson(text: string): unknown {
  const trimmed = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1));
      } catch {
        // fall through
      }
    }
    throw new AiProviderError('bad_output', 'Cloudflare answer was not valid JSON');
  }
}

interface ChatResponse {
  choices?: { message?: { content?: unknown }; finish_reason?: string }[];
  errors?: { code?: number; message?: string }[];
}

export class CloudflareProvider implements AiProvider {
  readonly name = 'cloudflare';
  private readonly url: string;
  private readonly apiToken: string;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly dailyLimit: number;
  private readonly maxTokens: number;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => Date;
  private day = '';
  private used = 0;

  constructor(options: CloudflareProviderOptions) {
    this.url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(options.accountId)}/ai/v1/chat/completions`;
    this.apiToken = options.apiToken;
    this.model = options.model ?? DEFAULT_CLOUDFLARE_MODEL;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.dailyLimit = options.dailyLimit ?? DEFAULT_CLOUDFLARE_DAILY_LIMIT;
    this.maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? (() => new Date());
  }

  /** Requests left today (UTC day, like Cloudflare's allowance). */
  remaining(): number {
    this.rollDay();
    return Math.max(0, this.dailyLimit - this.used);
  }

  private rollDay() {
    const today = this.now().toISOString().slice(0, 10);
    if (today !== this.day) {
      this.day = today;
      this.used = 0;
    }
  }

  async extract(input: ExtractionInput, options: ExtractOptions = {}): Promise<unknown> {
    if (input.files.some((f) => f.kind !== 'image')) {
      throw new AiProviderError(
        'upstream',
        'Cloudflare backup reads images only (upload has a PDF)',
      );
    }
    if (this.remaining() <= 0) {
      throw new AiProviderError('quota', `Cloudflare daily cap of ${this.dailyLimit} reached`);
    }
    this.used += 1; // counted before the call: a failed call can still spend neurons

    const timeout = AbortSignal.timeout(this.timeoutMs);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    let response: Response;
    try {
      response = await this.fetchImpl(this.url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.apiToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(buildCloudflareBody(input, this.model, this.maxTokens)),
        signal,
      });
    } catch (err) {
      if (options.signal?.aborted) throw new AiProviderError('aborted', 'Client disconnected');
      if (timeout.aborted) {
        throw new AiProviderError(
          'timeout',
          `Cloudflare did not answer within ${this.timeoutMs} ms`,
        );
      }
      const message = redact(err instanceof Error ? err.message : String(err), this.apiToken);
      throw new AiProviderError('busy', `Cloudflare request failed: ${message.slice(0, 300)}`);
    }

    let body: ChatResponse;
    try {
      body = (await response.json()) as ChatResponse;
    } catch {
      body = {};
    }
    if (!response.ok) {
      const detail = redact(
        (body.errors ?? []).map((e) => `${e.code ?? ''} ${e.message ?? ''}`.trim()).join('; '),
        this.apiToken,
      ).slice(0, 300);
      // 4006 = daily free neuron allowance used up.
      if (response.status === 429 || (body.errors ?? []).some((e) => e.code === 4006)) {
        throw new AiProviderError('quota', `Cloudflare quota: ${detail}`, response.status);
      }
      const kind = response.status >= 500 ? 'busy' : 'upstream';
      throw new AiProviderError(
        kind,
        `Cloudflare HTTP ${response.status}: ${detail}`,
        response.status,
      );
    }

    const choice = body.choices?.[0];
    const content = choice?.message?.content;
    if (choice?.finish_reason === 'length') {
      throw new AiProviderError('too_long', 'Cloudflare answer hit the token limit');
    }
    if (typeof content === 'object' && content !== null) return content; // already parsed JSON
    if (typeof content !== 'string' || content.trim() === '') {
      throw new AiProviderError('bad_output', 'Cloudflare answer was empty');
    }
    return parseModelJson(content);
  }
}
