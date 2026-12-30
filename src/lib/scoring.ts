import { ApiError, postJson } from './api';
import type { Occasion } from './occasion';

export interface SubScores {
  fit_silhouette: number;
  color_harmony: number;
  occasion_appropriateness: number;
  style_coherence: number;
  styling_details: number;
}

export interface ScoreResult {
  score: number;
  subscores: SubScores;
  strengths: string[];
  improvements: string[];
  summary: string;
  /** Which model produced the score — matters when a fallback answered. */
  model?: string;
  /** True when a fallback model answered; its scale can differ from the primary's. */
  fallback?: boolean;
}

function assertResult(obj: Record<string, unknown>): ScoreResult {
  if (typeof obj.score !== 'number' || typeof obj.subscores !== 'object' || obj.subscores === null) {
    throw new ApiError('Server returned an unexpected response.', 'response');
  }
  return {
    score: obj.score,
    subscores: obj.subscores as SubScores,
    strengths: Array.isArray(obj.strengths) ? (obj.strengths as string[]) : [],
    improvements: Array.isArray(obj.improvements) ? (obj.improvements as string[]) : [],
    summary: typeof obj.summary === 'string' ? obj.summary : '',
    model: typeof obj.model === 'string' ? obj.model : undefined,
    fallback: obj.fallback === true,
  };
}

/** POST the photo to the proxy and return the validated score for that occasion. */
export async function requestScore(imageBase64: string, occasion: Occasion): Promise<ScoreResult> {
  return assertResult(
    await postJson('/score', { image: imageBase64, mimeType: 'image/jpeg', occasion }),
  );
}
