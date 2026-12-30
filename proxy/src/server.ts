import { serve } from '@hono/node-server';
import { app } from './app';

const port = Number(process.env.PORT ?? 8787);

serve({ fetch: app.fetch, port }, () => {
  console.log(`StyleUp scoring proxy listening on http://localhost:${port}`);
  console.log(`Health check: http://localhost:${port}/health`);
  if (process.env.PROXY_TOKEN) {
    console.log('Access token required (PROXY_TOKEN is set).');
  } else if (process.env.PROXY_ALLOW_OPEN === '1') {
    console.warn('PROXY_ALLOW_OPEN=1: anyone who can reach this port can spend your Gemini quota.');
  } else {
    console.warn('No PROXY_TOKEN set: every request will be refused. See .env.example.');
  }
});
