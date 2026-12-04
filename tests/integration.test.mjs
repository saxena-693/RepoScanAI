import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { makeServer } from '../backend/server.mjs';
import { parseRepository, priority, defaultLimits } from '../backend/github.mjs';
import { reportSchema, conforms } from '../schemas/analysis.mjs';

const workflow = JSON.parse(await readFile(new URL('../workflows/repository-analyzer.json', import.meta.url)));
const entry = workflow.nodes[0];
const callbacks = workflow.nodes.slice(1);
const sha = character => character.repeat(40);
const blob = (path, character, size = 50) => ({ path, size, sha: sha(character), type: 'blob', mode: '100644' });
const json = (data, status = 200, headers) => Response.json(data, { status, headers });
const data = {
  private: false, owner: { login: 'example' }, name: 'project', description: 'Fixture repository',
  default_branch: 'feature/docs', stargazers_count: 7, forks_count: 2, open_issues_count: 3,
  size: 1, language: 'Python', license: { spdx_id: 'MIT' }, archived: false,
};
const analysis = {
  summary: 'A small public fixture.', architecture: 'A CLI defined in the source.',
  relationships: [], modules: [], quality: [], security: [], testing: [], documentation: [],
  maintainability: [], performance: [], recommendations: [],
  technologies: [{ name: 'Python', description: 'Python source file.', status: 'observed', paths: ['src/main.py'] }],
};

function fakeGitHub(log, variant) {
  return async url => {
    const endpoint = url.replace('https://api.github.com/repos/example/project', '');
    log.push(endpoint);
    if (!endpoint) {
      if (variant === 'missing') return json({}, 404);
      if (variant === 'limited') return json({}, 403, { 'x-ratelimit-remaining': '0' });
      return json({ ...data, private: variant === 'private' });
    }
    if (endpoint === '/languages') return variant === 'language-failure' ? json({}, 404) : json({ Python: 100 });
    if (endpoint === '/git/trees/feature%2Fdocs?recursive=1') {
      if (variant === 'empty') return json({}, 409);
      return json({ truncated: true, tree: [
        blob('README.md', 'a'), blob('src/main.py', 'b'), blob('.env', 'c'),
        blob('docs/large.md', 'd', defaultLimits.fileBytes + 1), blob('src/module.py', 'e'),
        { ...blob('links/link.py', 'f'), mode: '120000' },
      ] });
    }
    if (endpoint === '/git/blobs/' + sha('e')) return json({}, 404);
    const content = endpoint.endsWith(sha('a')) ? 'Example' : 'password = "fixture-secret-value"';
    return json({ encoding: 'base64', content: Buffer.from(content).toString('base64') });
  };
}

async function start(t, { variant, model, env = {}, unavailable = false } = {}) {
  const events = [];
  const modelInputs = [];
  const github = [];
  const server = makeServer({
    env,
    githubFetch: fakeGitHub(github, variant),
    model: async (instructions, payload) => {
      modelInputs.push(payload);
      return model ? model(instructions, payload, modelInputs.length) : analysis;
    },
    invoke: async payload => {
      if (unavailable) throw new Error('Webhook unavailable');
      assert.equal(entry.parameters.path, 'reposcan-analyze');
      for (const task of callbacks) {
        const endpoint = new URL(task.parameters.url).pathname;
        events.push(endpoint);
        const response = await fetch(base + endpoint, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
        });
        if (!response.ok) return;
        payload = await response.json();
      }
    },
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  function submit(repositoryUrl = 'https://github.com/example/project') {
    return fetch(base + '/api/analyses', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ repositoryUrl }),
    });
  }
  async function run() {
    const initial = await submit();
    assert.equal(initial.status, 202);
    const first = await initial.json();
    const states = new Set([first.stage]);
    for (let attempt = 0; attempt < 100; attempt++) {
      const result = await (await fetch(base + '/api/analyses/' + first.id)).json();
      states.add(result.stage);
      if (result.status !== 'running') return { ...result, states };
      await new Promise(resolve => setTimeout(resolve, 15));
    }
    assert.fail('Job did not finish');
  }
  return { base, events, modelInputs, github, run, submit };
}

test('URL validation constrains repository owner, name and HTTPS host', () => {
  assert.equal(parseRepository('https://github.com/example/project.git/').name, 'project');
  for (const value of [
    'https://github.com.evil.test/x/y', 'https://github.com@evil.test/x/y', 'https://github.com/x/%2e%2e',
    'http://github.com/x/y', 'https://github.com/x/y?z', 'https://github.com/x/y/tree/main', 'https://github.com/x/..', null,
  ]) assert.throws(() => parseRepository(value), { code: 'INVALID_URL' });
  assert.equal(priority('src/.env.local'), 0);
  assert.equal(priority('vendor/child/index.js'), 0);
  assert.equal(priority('src/main.ts', ['src/']), 0);
  assert.ok(priority('README.md') > priority('static/app.css'));
});

test('workflow export connects every stage and disables execution data storage', () => {
  assert.equal(workflow.settings.saveDataSuccessExecution, 'none');
  assert.equal(workflow.settings.saveDataErrorExecution, 'none');
  assert.equal(entry.parameters.responseMode, 'onReceived');
  assert.equal(entry.parameters.path, 'reposcan-analyze');
  assert.ok(callbacks.every(node => new URL(node.parameters.url).origin === 'http://127.0.0.1:8788'));
  let current = entry.name;
  for (const callback of callbacks) {
    assert.equal(workflow.connections[current].main[0][0].node, callback.name);
    current = callback.name;
  }
});

test('HTTP app serves frontend and completes a mocked repository workflow with audited counts', async t => {
  const app = await start(t);
  const page = await fetch(app.base);
  assert.match(await page.text(), /<title>RepoScan:/);
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
  for (const asset of ['/app.mjs', '/style.css', '/assessment.mjs']) assert.equal((await fetch(app.base + asset)).status, 200);
  const result = await app.run();
  assert.equal(result.status, 'complete');
  assert.equal(result.report.review, 'ai');
  assert.equal(app.modelInputs.length, 2);
  assert.equal(app.events.length, 6);
  assert.equal(conforms(reportSchema, result.report), true);
  assert.deepEqual(result.report.coverage, { discovered: 6, selected: 3, analyzed: 2, skipped: 3, failed: 1, treeTruncated: true, partial: true });
  assert.ok(result.report.tree.includes('src/main.py'));
  assert.ok(!JSON.stringify(app.modelInputs).includes('fixture-secret-value'));
  assert.ok(!app.github.some(url => url.endsWith(sha('c'))));
  assert.equal((await (await app.submit()).json()).id, result.id);
});

test('analysis repairs invalid output and falls back when review invents a path', async t => {
  const app = await start(t, { model: (_prompt, payload, call) =>
    call === 1 ? { summary: 'incomplete' } : payload.draft
      ? { ...analysis, technologies: [{ ...analysis.technologies[0], paths: ['missing.py'] }] }
      : analysis });
  const result = await app.run();
  assert.equal(result.status, 'complete');
  assert.equal(result.report.review, 'schema-only');
  assert.equal(app.modelInputs.length, 3);
});

test('missing, inaccessible, empty and rate-limited repositories produce named errors', async t => {
  for (const [variant, code] of [
    ['missing', 'REPOSITORY_UNAVAILABLE'], ['private', 'REPOSITORY_UNAVAILABLE'],
    ['empty', 'EMPTY_REPOSITORY'], ['limited', 'GITHUB_RATE_LIMIT'],
  ]) {
    await t.test(variant, async child => {
      const app = await start(child, { variant });
      const result = await app.run();
      assert.equal(result.status, 'failed');
      assert.equal(result.error.code, code);
    });
  }
});

test('invalid input, unavailable workflow and unknown callback credentials fail safely', async t => {
  const app = await start(t, { unavailable: true });
  const invalid = await app.submit('https://127.0.0.1/example/project');
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).error.code, 'INVALID_URL');
  const callback = await fetch(app.base + '/internal/workflow/metadata', {
    method: 'POST', body: JSON.stringify({ id: 'foo', token: 'bar' }),
  });
  assert.equal(callback.status, 404);
  assert.equal((await app.run()).error.code, 'WORKFLOW_UNAVAILABLE');
});

test('configured file count limits selection', async t => {
  const app = await start(t, { env: { REPOSCAN_MAX_FILES: '1' },
    model: () => ({ ...analysis, technologies: [] }) });
  const result = await app.run();
  assert.equal(result.status, 'complete');
  assert.deepEqual(result.report.analyzedPaths, ['README.md']);
  assert.equal(result.report.coverage.skipped, 5);
});

