export class AnalysisError extends Error {
  constructor(code, message, status = 422) {
    super(message);
    Object.assign(this, { code, status });
  }
}

export function parseRepository(input) {
  const match = typeof input === 'string' && input.trim().match(
    /^https:\/\/github\.com\/([a-z0-9](?:[a-z0-9-]{0,38}))\/([a-z0-9_.-]{1,100})\/?$/i,
  );
  const name = match && match[2].replace(/\.git$/i, '');
  if (!name || /^\.+$/.test(name)) {
    throw new AnalysisError('INVALID_URL', 'Enter an HTTPS GitHub repository URL such as https://github.com/owner/repository.', 400);
  }
  return { owner: match[1], name, url: 'https://github.com/' + match[1] + '/' + name };
}

export function githubClient(repo, options = {}) {
  const fetcher = options.fetcher ?? fetch;
  const base = 'https://api.github.com/repos/' + repo.owner + '/' + repo.name;
  return async function get(path = '') {
    try {
      const headers = { accept: 'application/vnd.github+json', 'user-agent': 'RepoScan' };
      if (options.token) headers.authorization = 'Bearer ' + options.token;
      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await fetcher(base + path, {
          headers, redirect: 'error', signal: AbortSignal.timeout(12000),
        });
        if (response.ok) return await response.json();
        if (response.status === 429 || (response.status === 403 &&
            (response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after')))) {
          throw new AnalysisError('GITHUB_RATE_LIMIT', 'GitHub rate limit reached. Try again later.', 429);
        }
        if ([403, 404, 451].includes(response.status)) {
          throw new AnalysisError('REPOSITORY_UNAVAILABLE', 'Repository or file is unavailable. Only public repositories are supported.', 404);
        }
        if (response.status === 409) {
          throw new AnalysisError('EMPTY_REPOSITORY', 'GitHub reports that this repository is empty.');
        }
        if (response.status < 500 || attempt === 1) break;
        await new Promise(resolve => setTimeout(resolve, 350));
      }
      throw new AnalysisError('GITHUB_FAILURE', 'GitHub returned an unexpected response.', 502);
    } catch (error) {
      if (error instanceof AnalysisError) throw error;
      throw new AnalysisError('GITHUB_NETWORK', 'Could not reach GitHub or read its response.', 502);
    }
  };
}

export const defaultLimits = { files: 18, fileBytes: 18000, totalBytes: 75000, treeEntries: 350 };

export function priority(path, exclusions = []) {
  if (exclusions.some(prefix => path.startsWith(prefix))) return 0;
  if (/(^|\/)(?:vendor|node_modules|dist|build|coverage|target|__pycache__|\.cache|\.git)(\/|$)/i.test(path)) return 0;
  const filename = path.split('/').at(-1).toLowerCase();
  if (/^\.env|credential|secret|^id_(?:rsa|ed25519)|\.(?:pem|key|p12|pfx|lock|map)$/i.test(filename)) return 0;
  if (/package-lock|\.min\./.test(filename)) return 0;
  if (/^(readme(?:\.|$)|package\.json$|pyproject\.toml$|requirements.*\.txt$|dockerfile(?:\.|$)|cargo\.toml$|go\.mod$|pom\.xml$|makefile$|gemfile$)/.test(filename)) return 100;
  if (!/\.(?:[cm]?[jt]sx?|py|go|rs|java|kt|cs|c|h|cpp|hpp|rb|php|swift|vue|svelte|sql|graphql|md|rst|toml|ya?ml|json|xml|sh|ps1|html|css|scss|gradle|tf|ini)$/.test(filename)) return 0;
  if (/(^|[._/-])(main|index|app|server|routes|test|schema|config)([._/-]|$)/i.test(path)) return 80;
  return /\.(md|rst|css|scss)$/.test(filename) ? 30 : 60;
}

export async function metadata(job) {
  const data = await job.get();
  if (data.private !== false) throw new AnalysisError('REPOSITORY_UNAVAILABLE', 'Only public GitHub repositories are supported.', 404);
  const languages = await job.get('/languages').catch(() => {
    job.limitations.push('GitHub language statistics could not be retrieved.');
    return {};
  });
  job.repository = {
    ...job.target, owner: data.owner.login, name: data.name, description: data.description,
    defaultBranch: data.default_branch, stars: data.stargazers_count, forks: data.forks_count,
    openIssues: data.open_issues_count, license: data.license?.spdx_id ?? null,
    primaryLanguage: data.language, sizeKiB: data.size, createdAt: data.created_at,
    updatedAt: data.updated_at, archived: data.archived, languages,
  };
}

export async function discover(job) {
  const branch = encodeURIComponent(job.repository.defaultBranch);
  const result = await job.get('/git/trees/' + branch + '?recursive=1');
  if (result.truncated) job.limitations.push('GitHub truncated the recursive tree. Discovered counts are lower bounds.');
  const files = result.tree.filter(entry => entry.type === 'blob');
  if (!files.length) throw new AnalysisError('EMPTY_REPOSITORY', 'No files were found in the repository tree.');
  const ranked = files.map(file => ({ ...file, rank: priority(file.path, job.exclusions) }))
    .filter(file => file.rank && ['100644', '100755'].includes(file.mode) &&
      Number.isSafeInteger(file.size) && file.size <= job.limits.fileBytes &&
      /^[a-f0-9]{40,64}$/.test(file.sha))
    .sort((a, b) => b.rank - a.rank || a.path.split('/').length - b.path.split('/').length || a.path.localeCompare(b.path));
  job.selected = [];
  let bytes = 0;
  for (const file of ranked) {
    if (job.selected.length >= job.limits.files) break;
    if (bytes + file.size > job.limits.totalBytes) continue;
    job.selected.push(file);
    bytes += file.size;
  }
  const selectedPaths = new Set(job.selected.map(file => file.path));
  job.tree = [...job.selected, ...files.filter(file => !selectedPaths.has(file.path))]
    .slice(0, job.limits.treeEntries).map(file => file.path);
  job.coverage = { discovered: files.length, selected: job.selected.length,
    analyzed: 0, skipped: files.length - job.selected.length, failed: 0, treeTruncated: !!result.truncated };
  if (job.tree.length < files.length) job.limitations.push('The displayed file tree is capped.');
  if (job.coverage.skipped) job.limitations.push('Selection excludes unsupported formats, sensitive paths, and files outside the configured limits.');
}

function redact(text) {
  return text.replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, '[REDACTED PRIVATE KEY]')
    .replace(/\b(?:gh[pousr]_[a-z0-9]{20,}|github_pat_[a-z0-9_]{20,}|AIza[a-z0-9_-]{30,}|(?:AKIA|ASIA)[A-Z0-9]{16}|sk-[a-z0-9_-]{16,}|xox[baprs]-[a-z0-9-]{10,})\b/gi, '[REDACTED TOKEN]')
    .replace(/(\b(?:password|api[_-]?key|client[_-]?secret|access[_-]?token|authorization)\b["']?\s*[:=]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;]+)/gi, '$1[REDACTED]');
}

export async function extract(job) {
  job.sources = [];
  let bytes = 0;
  let rateLimited = false;
  for (const file of job.selected) {
    try {
      if (rateLimited) throw new Error('GitHub rate limit');
      const blob = await job.get('/git/blobs/' + file.sha);
      if (blob.encoding !== 'base64' || typeof blob.content !== 'string' ||
          blob.content.length > job.limits.fileBytes * 2 + 100) throw new Error('Unsupported blob');
      const buffer = Buffer.from(blob.content, 'base64');
      if (buffer.length > job.limits.fileBytes || bytes + buffer.length > job.limits.totalBytes ||
          buffer.includes(0)) throw new Error('Binary or oversized blob');
      const content = redact(new TextDecoder('utf-8', { fatal: true }).decode(buffer));
      job.sources.push({ path: file.path, content });
      bytes += buffer.length;
    } catch (error) {
      rateLimited ||= error.code === 'GITHUB_RATE_LIMIT';
      job.coverage.failed++;
    }
  }
  if (job.coverage.failed) job.limitations.push('Some selected files could not be retrieved or decoded.');
  if (rateLimited) job.limitations.push('GitHub rate limiting interrupted retrieval.');
  if (!job.sources.length) {
    if (rateLimited) throw new AnalysisError('GITHUB_RATE_LIMIT', 'GitHub rate limiting prevented file retrieval.', 429);
    throw new AnalysisError('NO_ANALYZABLE_FILES', 'No supported text files could be retrieved within the analysis limits.');
  }
}

