import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { FALLBACK_MODELS, PRIMARY_MODEL, ProxyError } from './gemini';
import { DEFAULT_OCCASION, OCCASIONS, isOccasion, type Occasion } from './rubric';
import { scoreOutfit } from './score';
import { dress, MAX_ITEMS, parseItems, recommend, tagItem, type WardrobeItem } from './wardrobe';

type Body = Record<string, unknown>;

export const app = new Hono<{ Variables: { body: Body } }>();

app.use('/*', cors());

/**
 * Shared secret. Every endpoint that spends Gemini quota only answers requests
 * carrying `Authorization: Bearer <PROXY_TOKEN>`. With no token configured the
 * server refuses, unless PROXY_ALLOW_OPEN=1 says it is only reachable locally.
 */
function tokenState(
  header: string | undefined,
): 'open' | 'ok' | 'missing' | 'wrong' | 'unconfigured' {
  const expected = process.env.PROXY_TOKEN ?? '';
  if (!expected) return process.env.PROXY_ALLOW_OPEN === '1' ? 'open' : 'unconfigured';
  const given = header?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ?? '';
  if (!given) return 'missing';
  return constantTimeEqual(given, expected) ? 'ok' : 'wrong';
}

/** Comparison time depends only on the supplied value's length, never on where it differs. */
function constantTimeEqual(given: string, expected: string): boolean {
  let diff = given.length ^ expected.length;
  for (let i = 0; i < given.length; i++) {
    diff |= given.charCodeAt(i) ^ expected.charCodeAt(i % expected.length);
  }
  return diff === 0;
}

app.get('/health', (c) =>
  c.json({
    ok: true,
    // Lets the app's "Save & test" say whether its token will be accepted.
    auth: tokenState(c.req.header('Authorization')),
    model: PRIMARY_MODEL,
    fallbacks: FALLBACK_MODELS,
    keyConfigured: Boolean(process.env.GEMINI_API_KEY),
  }),
);

const AUTH_ERRORS = {
  missing: 'This scoring server needs an access token. Add it in Settings.',
  wrong: 'The access token was rejected. Check it in Settings.',
  unconfigured:
    'This scoring server has no access token set up. Set PROXY_TOKEN on it, then add the same value in Settings.',
};

/** Everything below spends quota: check the token, then parse the JSON body once. */
app.on('POST', ['/score', '/tag', '/recommend', '/dress'], async (c, next) => {
  const auth = tokenState(c.req.header('Authorization'));
  if (auth !== 'ok' && auth !== 'open') {
    return c.json({ error: AUTH_ERRORS[auth], code: 'auth' }, 401);
  }
  try {
    const body: unknown = await c.req.json();
    if (typeof body !== 'object' || body === null) throw new Error('not an object');
    c.set('body', body as Body);
  } catch {
    return c.json({ error: 'Request body must be JSON' }, 400);
  }
  await next();
});

/** A request the app should never send. Its message is for the developer. */
class BadRequest extends Error {
  constructor(
    message: string,
    readonly status: 400 | 413 = 400,
  ) {
    super(message);
  }
}

function readImage(body: Body): { base64: string; mimeType: string } {
  if (typeof body.image !== 'string' || body.image.length === 0) {
    throw new BadRequest('"image" (base64 string) is required');
  }
  if (body.image.length > 20_000_000) throw new BadRequest('Image too large', 413);
  return {
    base64: body.image,
    mimeType: typeof body.mimeType === 'string' ? body.mimeType : 'image/jpeg',
  };
}

function readOccasion(body: Body): Occasion {
  // Absent = the default lens (older clients); present but unknown = a client bug.
  const occasion = body.occasion ?? DEFAULT_OCCASION;
  if (!isOccasion(occasion)) {
    throw new BadRequest(`"occasion" must be one of: ${Object.keys(OCCASIONS).join(', ')}`);
  }
  return occasion;
}

function readItems(body: Body): WardrobeItem[] {
  const items = parseItems(body.items);
  if (!items) throw new BadRequest(`"items" must be a list of at most ${MAX_ITEMS} wardrobe items`);
  return items;
}

app.post('/score', async (c) => {
  const body = c.get('body');
  const { base64, mimeType } = readImage(body);
  return c.json(await scoreOutfit(base64, mimeType, readOccasion(body)));
});

app.post('/tag', async (c) => {
  const { base64, mimeType } = readImage(c.get('body'));
  return c.json(await tagItem(base64, mimeType));
});

app.post('/recommend', async (c) => {
  const body = c.get('body');
  const improvements = Array.isArray(body.improvements)
    ? body.improvements.filter((line) => typeof line === 'string').slice(0, 3)
    : [];
  return c.json(
    await recommend(readImage(body), readOccasion(body), readItems(body), improvements),
  );
});

app.post('/dress', async (c) => {
  const body = c.get('body');
  const items = readItems(body);
  if (items.length === 0) throw new BadRequest('"items" is empty');
  const avoid = Array.isArray(body.avoid)
    ? body.avoid
        .filter((ids): ids is number[] => Array.isArray(ids) && ids.every(Number.isSafeInteger))
        .slice(-5)
    : [];
  return c.json(await dress(readOccasion(body), items, avoid));
});

app.onError((err, c: Context) => {
  if (err instanceof BadRequest) return c.json({ error: err.message }, err.status);
  if (err instanceof ProxyError) {
    // 422: the request was fine but this photo can't be used; retrying won't help.
    return c.json({ error: err.message, code: err.code }, err.code === 'photo' ? 422 : 502);
  }
  console.error('[proxy]', err);
  return c.json({ error: 'The scoring server hit an unexpected problem.' }, 500);
});
