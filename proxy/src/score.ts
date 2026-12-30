import {
  askGemini,
  envNumber,
  MalformedAnswerError,
  ProxyError,
  type GeminiAnswer,
} from './gemini';
import { buildRubricPrompt, type Occasion } from './rubric';

/**
 * Score each photo this many times and keep the median. 1 = a single call.
 * 3 smooths run-to-run noise at three times the quota.
 */
const SAMPLES = Math.max(1, Math.min(5, Math.round(envNumber(process.env.GEMINI_SAMPLES, 1))));

const SUBSCORE_KEYS = [
  'fit_silhouette',
  'color_harmony',
  'occasion_appropriateness',
  'style_coherence',
  'styling_details',
] as const;

interface ModelScore {
  score: number;
  subscores: Record<(typeof SUBSCORE_KEYS)[number], number>;
  strengths: string[];
  improvements: string[];
  summary: string;
}

export interface ScoreResult extends ModelScore {
  /** Which model actually produced this score. */
  model: string;
  /** True when a fallback answered: its scale can differ from the primary's. */
  fallback: boolean;
}

/**
 * A score the model actually gave, or an error. A missing, non-numeric or
 * out-of-range value is rejected rather than replaced: an invented number would
 * be indistinguishable from a real one once it is on screen and in history.
 */
function requireScore(value: unknown, field: string): number {
  const isNumeric =
    typeof value === 'number' || (typeof value === 'string' && value.trim() !== '');
  const n = isNumeric ? Math.round(Number(value)) : NaN;
  if (!Number.isFinite(n) || n < 0 || n > 100) {
    throw new MalformedAnswerError(`"${field}" is missing or not a 0-100 number`);
  }
  return n;
}

const SCORE_FIELD = { type: 'INTEGER', minimum: 0, maximum: 100 };
const TOP_LEVEL_KEYS = [
  'outfit_visible',
  'observations',
  'subscores',
  'strengths',
  'improvements',
  'summary',
  'score',
];
const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    outfit_visible: { type: 'BOOLEAN' },
    observations: { type: 'STRING' },
    subscores: {
      type: 'OBJECT',
      properties: Object.fromEntries(SUBSCORE_KEYS.map((key) => [key, SCORE_FIELD])),
      required: [...SUBSCORE_KEYS],
      propertyOrdering: [...SUBSCORE_KEYS],
    },
    strengths: { type: 'ARRAY', items: { type: 'STRING' } },
    improvements: { type: 'ARRAY', items: { type: 'STRING' } },
    summary: { type: 'STRING' },
    score: SCORE_FIELD,
  },
  required: TOP_LEVEL_KEYS,
  propertyOrdering: TOP_LEVEL_KEYS,
};

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((v) => String(v)).filter((s) => s.trim().length > 0);
}

/** Defensive normalization — never trust the model to return exactly what we asked. */
export function normalizeScore(raw: unknown): ModelScore {
  if (typeof raw !== 'object' || raw === null) {
    throw new MalformedAnswerError('Score payload is not an object');
  }
  const obj = raw as Record<string, unknown>;
  // Checked before the numbers: a "0" for a photo of a sofa is not a score.
  if (obj.outfit_visible === false) {
    throw new ProxyError(
      "Couldn't find an outfit in this photo. Retake it with the whole outfit in frame, head to toe.",
      'photo',
    );
  }

  const rawSubs =
    typeof obj.subscores === 'object' && obj.subscores !== null
      ? (obj.subscores as Record<string, unknown>)
      : {};
  const subscores = {} as ModelScore['subscores'];
  for (const key of SUBSCORE_KEYS) {
    subscores[key] = requireScore(rawSubs[key], `subscores.${key}`);
  }

  const strengths = toStringArray(obj.strengths).slice(0, 3);
  const improvements = toStringArray(obj.improvements).slice(0, 3);
  const summary = typeof obj.summary === 'string' ? obj.summary.trim() : '';
  if (strengths.length === 0 && improvements.length === 0 && !summary) {
    throw new MalformedAnswerError('Score payload has no usable content');
  }

  return {
    score: requireScore(obj.score, 'score'),
    subscores,
    strengths,
    improvements,
    summary,
  };
}

/**
 * Score one outfit for an occasion. With GEMINI_SAMPLES > 1 the photo is scored
 * several times and the median run is returned whole, so the feedback always
 * belongs to the number shown. Only runs from the same model are compared:
 * different models sit on different scales.
 */
export async function scoreOutfit(
  base64: string,
  mimeType: string,
  occasion: Occasion,
): Promise<ScoreResult> {
  const prompt = buildRubricPrompt(occasion);
  const run = async (): Promise<ScoreResult> => {
    const { value, model, fallback }: GeminiAnswer<ModelScore> = await askGemini({
      label: 'score',
      prompt,
      image: { base64, mimeType },
      schema: RESPONSE_SCHEMA,
      parse: normalizeScore,
    });
    return { ...value, model, fallback };
  };
  if (SAMPLES === 1) return run();

  const settled = await Promise.allSettled(Array.from({ length: SAMPLES }, run));
  const results = settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : []));
  if (results.length === 0) {
    throw (settled[0] as PromiseRejectedResult).reason;
  }

  // Keep the model that answered most often; on a tie, the primary over a fallback.
  const byModel = new Map<string, ScoreResult[]>();
  for (const result of results) {
    byModel.set(result.model, [...(byModel.get(result.model) ?? []), result]);
  }
  const group = [...byModel.values()].sort(
    (a, b) => b.length - a.length || Number(a[0].fallback) - Number(b[0].fallback),
  )[0];
  group.sort((a, b) => a.score - b.score);
  const median = group[Math.floor((group.length - 1) / 2)];
  console.log(
    `[score] median ${median.score} of [${group.map((r) => r.score).join(', ')}] from ${median.model}`,
  );
  return median;
}
