import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { AnalysisError, defaultLimits, discover, extract, githubClient, metadata, parseRepository } from './github.mjs';
import { analyze, finalize, geminiClient, review } from './ai.mjs';

const stages = [
  ['metadata', 'Retrieving repository information', metadata],
  ['discover', 'Discovering and selecting files', discover],
  ['extract', 'Extracting source code', extract],
  ['analyze', 'Analyzing repository', analyze],
  ['review', 'Reviewing findings', review],
  ['finalize', 'Generating report', finalize],
];
const assets = {
  '/': ['index.html', 'text/html'], '/app.mjs': ['app.mjs', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'], '/assessment.mjs': ['assessment.mjs', 'text/javascript'],
};
const timeoutMs = 360000;
const retentionMs = 900000;
const safeError = error => error instanceof AnalysisError
  ? { code: error.code, message: error.message, status: error.status }
  : { code: 'INTERNAL_ERROR', message: 'An unexpected error interrupted this analysis.', status: 500 };

function send(response, status, value) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(JSON.stringify(value));
}

async function body(request) {
  let bytes = 0;
  const chunks = [];
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > 4096) throw new AnalysisError('REQUEST_TOO_LARGE', 'Request body exceeds 4 KiB.', 413);
    chunks.push(chunk);
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    return parsed;
  } catch {
    throw new AnalysisError('INVALID_REQUEST', 'Send a valid JSON object.', 400);
  }
}

function finish(job, status, error) {
  clearTimeout(job.timer);
  job.status = status;
  job.finishedAt = Date.now();
  job.error = error;
  job.sources = undefined;
  job.context = undefined;
  job.draft = undefined;
}

function publicJob(job) {
  return { id: job.id, repositoryUrl: job.target.url, status: job.status, stage: job.stage,
    ...(job.report && job.status === 'complete' ? { report: job.report } : {}),
    ...(job.error ? { error: job.error } : {}) };
}

export function makeServer(options = {}) {
  const env = options.env ?? process.env;
  const jobs = new Map();
  const numericLimit = (key, fallback, ceiling) => {
    const value = Number(env[key]);
    return Number.isSafeInteger(value) && value > 0 ? Math.min(value, ceiling) : fallback;
  };
  const limits = {
    files: numericLimit('REPOSCAN_MAX_FILES', defaultLimits.files, 100),
    fileBytes: numericLimit('REPOSCAN_MAX_FILE_BYTES', defaultLimits.fileBytes, 50000),
    totalBytes: numericLimit('REPOSCAN_MAX_TOTAL_BYTES', defaultLimits.totalBytes, 150000),
    treeEntries: numericLimit('REPOSCAN_MAX_TREE_ENTRIES', defaultLimits.treeEntries, 2000),
  };
  const exclusions = (env.REPOSCAN_EXCLUDE_PREFIXES ?? '').split(',').map(s => s.trim()).filter(Boolean);
  const webhook = env.N8N_WEBHOOK_URL || 'http://127.0.0.1:5678/webhook/reposcan-analyze';
  const invoke = options.invoke ?? (async payload => {
    const response = await fetch(webhook, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
    });
    if (!response.ok) throw new Error('Webhook unavailable');
  });
  const server = createServer(async (request, response) => {
    response.setHeader('x-content-type-options', 'nosniff');
    response.setHeader('referrer-policy', 'no-referrer');
    response.setHeader('content-security-policy', "default-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    const path = request.url?.split('?')[0];
    try {
      if (request.method === 'GET' && Object.hasOwn(assets, path)) {
        const [file, mime] = assets[path];
        const data = await readFile(new URL('../frontend/' + file, import.meta.url));
        response.writeHead(200, { 'content-type': mime + '; charset=utf-8' });
        return response.end(data);
      }
      if (path === '/api/analyses' && request.method === 'POST') {
        if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
          throw new AnalysisError('INVALID_REQUEST', 'Use application/json.', 415);
        }
        const target = parseRepository((await body(request)).repositoryUrl);
        for (const [id, job] of jobs) {
          if (job.finishedAt && Date.now() - job.finishedAt > retentionMs) jobs.delete(id);
          else if (job.target.url.toLowerCase() === target.url.toLowerCase() &&
              (job.status === 'running' || (job.status === 'complete' && Date.now() - job.finishedAt < 180000))) {
            return send(response, 202, publicJob(job));
          }
        }
        if ([...jobs.values()].filter(job => job.status === 'running').length >= 2 || jobs.size >= 60) {
          throw new AnalysisError('CAPACITY', 'Analysis capacity is currently full. Try again later.', 429);
        }
        if (!options.model && !env.GEMINI_API_KEY) throw new AnalysisError('AI_CONFIGURATION', 'Configure GEMINI_API_KEY on the RepoScan server.', 503);
        const job = {
          id: randomUUID(), token: randomUUID(), target, status: 'running', stage: 'Waiting for n8n',
          step: 0, limitations: [], limits, exclusions,
          get: githubClient(target, { token: env.GITHUB_TOKEN, fetcher: options.githubFetch }),
          model: options.model ?? geminiClient({ key: env.GEMINI_API_KEY, model: env.GEMINI_MODEL || undefined }),
        };
        job.timer = setTimeout(() => finish(job, 'failed', {
          code: 'ANALYSIS_TIMEOUT', message: 'Analysis exceeded the time limit.', status: 504,
        }), timeoutMs).unref();
        jobs.set(job.id, job);
        send(response, 202, publicJob(job));
        Promise.resolve().then(() => invoke({ id: job.id, token: job.token })).catch(() => {
          if (job.status === 'running' && job.step === 0 && !job.busy) finish(job, 'failed', {
            code: 'WORKFLOW_UNAVAILABLE', message: 'Could not start the n8n workflow. Check that the webhook is active.', status: 503,
          });
        });
        return;
      }
      const match = path?.match(/^\/api\/analyses\/([a-f0-9-]{36})$/);
      if (match && request.method === 'GET' && jobs.has(match[1])) {
        const job = jobs.get(match[1]);
        if (!job.finishedAt || Date.now() - job.finishedAt <= retentionMs) return send(response, 200, publicJob(job));
      }
      if (request.method === 'POST' && path?.startsWith('/internal/workflow/')) {
        const input = await body(request);
        const job = jobs.get(input.id);
        if (!job || job.token !== input.token) return send(response, 404, { accepted: false });
        const stage = stages[job.step];
        if (job.status !== 'running' || job.busy || !stage || path !== '/internal/workflow/' + stage[0]) {
          return send(response, 409, { accepted: false });
        }
        job.stage = stage[1];
        job.busy = true;
        try {
          await stage[2](job);
          if (job.status !== 'running') return send(response, 409, { accepted: false });
          job.step++;
          if (job.step === stages.length) finish(job, 'complete');
          return send(response, 200, { id: job.id, token: job.token });
        } catch (error) {
          if (job.status === 'running') finish(job, 'failed', safeError(error));
          return send(response, 422, { accepted: false });
        } finally {
          job.busy = false;
        }
      }
      send(response, 404, { error: { code: 'NOT_FOUND', message: 'This route or analysis does not exist or has expired.' } });
    } catch (error) {
      const detail = safeError(error);
      if (!response.headersSent) send(response, detail.status, { error: detail });
    }
  });
  server.on('close', () => { for (const job of jobs.values()) clearTimeout(job.timer); });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 8788);
  const host = process.env.REPOSCAN_HOST || '127.0.0.1';
  makeServer().listen(port, host, () => console.log('RepoScan listening on http://' + host + ':' + port));
}

