import { readFileSync } from 'node:fs';
import { analysisSchema, conforms, reportSchema } from '../schemas/analysis.mjs';
import { AnalysisError } from './github.mjs';

const prompt = name => readFileSync(new URL('../prompts/' + name + '.txt', import.meta.url), 'utf8');
const analysisPrompt = prompt('analysis');
const reviewPrompt = prompt('reviewer');
const schemaInstruction = 'Return JSON matching this schema: ' + JSON.stringify(analysisSchema);

export function geminiClient({ key, model = 'gemini-3.5-flash-lite', fetcher = fetch } = {}) {
  return async (instructions, data) => {
    if (!key) throw new AnalysisError('AI_CONFIGURATION', 'Set GEMINI_API_KEY in the server environment.', 503);
    if (!/^[a-z0-9.-]+$/i.test(model)) throw new AnalysisError('AI_CONFIGURATION', 'The Gemini model name is invalid.', 503);
    let response;
    try {
      response = await fetcher('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(55000),
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: instructions }] },
          contents: [{ role: 'user', parts: [{ text: JSON.stringify(data) }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.2, maxOutputTokens: 8192 },
        }),
      });
    } catch {
      throw new AnalysisError('AI_NETWORK', 'The AI provider could not be reached or timed out.', 502);
    }
    if (response.status === 429) throw new AnalysisError('AI_RATE_LIMIT', 'The AI provider quota was reached. Try again later.', 429);
    if ([400, 401, 403, 404].includes(response.status)) {
      throw new AnalysisError('AI_CONFIGURATION', 'Verify the Gemini API key and model configuration.', 503);
    }
    if (!response.ok) throw new AnalysisError('AI_FAILURE', 'The AI provider returned an error.', 502);
    try {
      const result = await response.json();
      return JSON.parse(result.candidates[0].content.parts.filter(part => !part.thought).map(part => part.text).join(''));
    } catch {
      return null;
    }
  };
}

function validAnalysis(job, result) {
  if (!conforms(analysisSchema, result)) return false;
  const paths = new Set(job.sources.map(file => file.path));
  return Object.values(result).filter(Array.isArray).every(entries =>
    entries.every(entry => entry.paths.length > 0 && entry.paths.every(path => paths.has(path))));
}

export async function analyze(job) {
  const context = { repository: {
    name: job.repository.name, primaryLanguage: job.repository.primaryLanguage, license: job.repository.license,
  }, sources: job.sources };
  job.context = context;
  for (let attempt = 0; attempt < 2; attempt++) {
    const instructions = analysisPrompt + '\n' + schemaInstruction +
      (attempt ? '\nThe previous response was invalid. Check each field and use exact supplied paths.' : '');
    const result = await job.model(instructions, context);
    if (validAnalysis(job, result)) {
      job.draft = result;
      job.coverage.analyzed = job.sources.length;
      return;
    }
  }
  throw new AnalysisError('AI_OUTPUT_INVALID', 'The AI output failed report validation after a retry.', 502);
}

export async function review(job) {
  try {
    const result = await job.model(reviewPrompt + '\n' + schemaInstruction, { ...job.context, draft: job.draft });
    if (!validAnalysis(job, result)) throw new Error('Invalid review');
    job.draft = result;
    job.review = 'ai';
  } catch {
    job.review = 'schema-only';
    job.limitations.push('The AI review was unavailable or invalid. The draft passed schema and path validation.');
  }
}

export function finalize(job) {
  const coverage = { ...job.coverage };
  coverage.partial = coverage.treeTruncated || coverage.analyzed < coverage.discovered;
  const report = {
    version: 1, repository: job.repository, analysis: job.draft, tree: job.tree,
    analyzedPaths: job.sources.map(file => file.path), coverage,
    limitations: job.limitations, review: job.review,
  };
  if (!conforms(reportSchema, report)) throw new AnalysisError('REPORT_INVALID', 'The final report failed validation.', 500);
  job.report = report;
}

