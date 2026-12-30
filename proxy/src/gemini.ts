/**
 * The Gemini client every endpoint shares: one hedged race across the model
 * chain, structured output, and errors that are safe to show on a phone.
 */

/**
 * Primary model, then fallbacks. Newest Flash models are the best stylists but
 * also the most contested; when one is saturated (503), retired (404) or stalls,
 * stepping down keeps the app usable. Override with GEMINI_MODEL / GEMINI_FALLBACK_MODELS.
 */
export const PRIMARY_MODEL = process.env.GEMINI_MODEL ?? 'gemini-3.8-flash';
export const FALLBACK_MODELS = (
  process.env.GEMINI_FALLBACK_MODELS ??
  'gemini-3.7-flash,gemini-3.5-flash,gemini-3.1-flash-lite'
)
  .split(',')
  .map((m: string) => m.trim())
  .filter((m: string) => m.length > 0);

const ATTEMPT_TIMEOUT_MS = Number(process.env.GEMINI_TIMEOUT_MS ?? 20_000);
/** Start the next model this early if the current one hasn't answered. */
const HEDGE_DELAY_MS = Number(process.env.GEMINI_HEDGE_MS ?? 4_000);

/** 0 = the most repeatable answer a model can give for the same input. */
const TEMPERATURE = envNumber(process.env.GEMINI_TEMPERATURE, 0);

export function envNumber(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

/** `photo`: this photo can't be used, retrying won't help. */
export type ProxyErrorCode = 'photo' | 'setup' | 'busy';

/** The only error whose message leaves the server. Upstream detail is logged instead. */
export class ProxyError extends Error {
  constructor(
    message: string,
    readonly code: ProxyErrorCode,
  ) {
    super(message);
    this.name = 'ProxyError';
  }
}

/** The model answered, but not with something we can use. Never papered over. */
export class MalformedAnswerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MalformedAnswerError';
  }
}

/** An upstream failure. `fatal` = what to tell the user; null = another model may do better. */
class GeminiError extends Error {
  constructor(
    message: string,
    readonly fatal: ProxyError | null = null,
  ) {
    super(message);
    this.name = 'GeminiError';
  }
}

export interface GeminiCall<T> {
  /** Log prefix, e.g. "score". */
  label: string;
  prompt: string;
  image?: { base64: string; mimeType: string };
  /** Gemini responseSchema. Property order makes the model reason before it commits. */
  schema: object;
  /** Turn the parsed JSON into T. Throw MalformedAnswerError to retry, ProxyError to stop. */
  parse: (payload: unknown) => T;
  temperature?: number;
}

export interface GeminiAnswer<T> {
  value: T;
  /** Which model actually answered. */
  model: string;
  /** True when a fallback answered: its scale can differ from the primary's. */
  fallback: boolean;
}

/** The model *should* emit pure JSON, but sometimes wraps it in fences or prose. */
function extractJson(text: string): unknown {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/)?.[1];
  const braced = trimmed.slice(trimmed.indexOf('{'), trimmed.lastIndexOf('}') + 1);
  for (const candidate of [trimmed, fenced, braced]) {
    if (!candidate) continue;
    try {
      return JSON.parse(candidate);
    } catch {
      // try the next shape
    }
  }
  throw new MalformedAnswerError('response is not JSON');
}

/** What a failed HTTP answer means: worth another model, or broken for all of them? */
function httpError(model: string, status: number, body: string): GeminiError {
  const detail = `${model} → ${status}: ${body.slice(0, 200)}`;
  if (status === 401 || status === 403 || /API[ _]key/i.test(body)) {
    return new GeminiError(
      detail,
      new ProxyError("Google rejected the scoring server's Gemini key.", 'setup'),
    );
  }
  // Load problems (429, 5xx) and retired model names (404) are per model.
  if (status === 404 || status === 429 || status >= 500) return new GeminiError(detail);
  return new GeminiError(detail, new ProxyError("Gemini couldn't process this request.", 'busy'));
}

async function callModel<T>(
  model: string,
  call: GeminiCall<T>,
  controller: AbortController,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': process.env.GEMINI_API_KEY ?? '',
        },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: call.prompt },
                ...(call.image
                  ? [{ inline_data: { mime_type: call.image.mimeType, data: call.image.base64 } }]
                  : []),
              ],
            },
          ],
          generationConfig: {
            temperature: call.temperature ?? TEMPERATURE,
            responseMimeType: 'application/json',
            responseSchema: call.schema,
          },
        }),
        signal: controller.signal,
      },
    );
  } catch (err) {
    // Timeouts and socket errors are worth another model.
    const aborted = err instanceof Error && err.name === 'AbortError';
    throw new GeminiError(aborted ? `timed out after ${ATTEMPT_TIMEOUT_MS}ms` : String(err));
  }

  if (!response.ok) throw httpError(model, response.status, await response.text());

  const data = (await response.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
    promptFeedback?: { blockReason?: string };
  };
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
  if (!text) {
    const blocked = data.promptFeedback?.blockReason;
    if (!blocked) throw new GeminiError('empty response');
    // A blocked prompt is about the input, not the model: don't try others.
    throw new GeminiError(
      `blocked: ${blocked}`,
      new ProxyError(
        call.image
          ? 'Gemini declined to read this photo. Try a different one.'
          : 'Gemini declined this request.',
        'photo',
      ),
    );
  }

  return call.parse(extractJson(text));
}

/** One model, with a single retry if it answers with something unusable. */
async function callModelStrict<T>(
  model: string,
  call: GeminiCall<T>,
  controller: AbortController,
): Promise<T> {
  try {
    return await callModel(model, call, controller);
  } catch (err) {
    if (!(err instanceof MalformedAnswerError) || controller.signal.aborted) throw err;
    console.error(`[${call.label}] ${model} was unusable (${err.message}); retrying once`);
    return await callModel(model, call, controller);
  }
}

/**
 * Hedge across the model chain: launch the primary, and if it hasn't answered
 * within HEDGE_DELAY_MS (or fails outright) launch the next one alongside it.
 * First model to return a valid answer wins; the rest are aborted.
 *
 * Serial fallback was measured at 34-43s on a saturated primary — a hedged race
 * lands in ~5s in the same conditions, at the cost of an occasional extra call.
 */
export async function askGemini<T>(call: GeminiCall<T>): Promise<GeminiAnswer<T>> {
  if (!process.env.GEMINI_API_KEY) {
    throw new ProxyError('The scoring server has no Gemini key. Set GEMINI_API_KEY on it.', 'setup');
  }
  const models = [...new Set([PRIMARY_MODEL, ...FALLBACK_MODELS])];
  const startedAt = Date.now();

  return new Promise<GeminiAnswer<T>>((resolve, reject) => {
    const inFlight: { controller: AbortController; timer: ReturnType<typeof setTimeout> }[] = [];
    const hedgeTimers: ReturnType<typeof setTimeout>[] = [];
    let launched = 0;
    let failed = 0;
    let settled = false;

    const finish = (fn: () => void) => {
      settled = true;
      for (const timer of hedgeTimers) clearTimeout(timer);
      for (const { controller, timer } of inFlight) {
        clearTimeout(timer);
        controller.abort(); // don't pay for answers we no longer need
      }
      fn();
    };

    const launch = (index: number) => {
      // Models start in order, so a hedge timer for one already running is a no-op.
      if (settled || index !== launched || index >= models.length) return;
      launched += 1;
      const model = models[index];

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), ATTEMPT_TIMEOUT_MS);
      inFlight.push({ controller, timer });

      callModelStrict(model, call, controller)
        .then((value) => {
          if (settled) return;
          const fallback = model !== PRIMARY_MODEL;
          console.log(
            `[${call.label}] ${model} answered in ${Date.now() - startedAt}ms` +
              (fallback ? ' (fallback)' : ''),
          );
          finish(() => resolve({ value, model, fallback }));
        })
        .catch((err: unknown) => {
          if (settled) return;
          failed += 1;
          console.error(
            `[${call.label}] ${model} failed: ${err instanceof Error ? err.message : String(err)}`,
          );

          // A rejected photo or a bad key won't fare better elsewhere.
          const fatal =
            err instanceof ProxyError ? err : err instanceof GeminiError ? err.fatal : null;
          if (fatal) {
            finish(() => reject(fatal));
            return;
          }

          if (failed >= models.length) {
            finish(() =>
              reject(
                new ProxyError(
                  err instanceof MalformedAnswerError
                    ? "Couldn't get a usable answer this time. Try again."
                    : 'Gemini is busy or over its quota right now. Try again in a moment.',
                  'busy',
                ),
              ),
            );
            return;
          }

          // A failure is a useful signal: don't wait out the hedge timer.
          launch(launched);
        });

      // Start the next model early if this one stalls.
      if (index + 1 < models.length) {
        hedgeTimers.push(setTimeout(() => launch(index + 1), HEDGE_DELAY_MS));
      }
    };

    launch(0);
  });
}
