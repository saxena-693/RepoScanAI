import assert from 'node:assert/strict';
import test from 'node:test';
import { assess, actionsFor, issuesFor } from '../frontend/assessment.mjs';
import { conforms, reportSchema } from '../schemas/analysis.mjs';

const evidence = {
  tree: ['README.md', 'CONTRIBUTING.md', '.github/workflows/ci.yml', 'src/main.py'],
  analyzedPaths: ['README.md'],
  coverage: { treeTruncated: false, discovered: 4, partial: true },
};
test('audit distinguishes reviewed artifacts, located artifacts and an incomplete listing', () => {
  const { audit, documentation } = assess(evidence);
  assert.equal(audit.find(item => item.label === 'CI workflow').status, 'Located artifact');
  assert.deepEqual(audit[0].analyzed, ['README.md']);
  assert.equal(audit[0].status, 'Reviewed artifact');
  assert.equal(documentation.find(item => item.label === 'Changelog').status, 'No matching listed artifact');
  assert.equal(assess({ ...evidence, coverage: { ...evidence.coverage, discovered: 8 } }).documentation.at(-1).status,
    'Unknown in partial listing');
});

test('category and priority preserve source evidence and sort recommendations', () => {
  const low = { title: 'Improve docs', description: 'Describe install', priority: 'low', paths: ['README.md'] };
  const high = { title: 'Validate input', description: 'Handle malformed data', priority: 'high', paths: ['src/main.py'] };
  const source = { analysis: {
    quality: [{ title: 'Input parsing', status: 'observed', paths: ['src/main.py'] }], security: [], testing: [],
    documentation: [], maintainability: [], performance: [], recommendations: [low, high],
  } };
  assert.deepEqual(actionsFor(source).map(action => action.title), [high.title, low.title]);
  assert.equal(issuesFor(source)[0].category, 'quality');
  assert.deepEqual(issuesFor(source)[0].paths, ['src/main.py']);
});

const ids = (process.env.REPOSCAN_VERIFY_JOB_IDS || '').split(',').filter(Boolean);
if (ids.length) test('RepoScan assessment rules process freshly generated public-repository reports', async () => {
  const base = process.env.REPOSCAN_VERIFY_REPORT_ORIGIN || 'http://127.0.0.1:8788';
  for (const id of ids) {
    assert.match(id, /^[a-f0-9-]{36}$/);
    const response = await fetch(base + '/api/analyses/' + id);
    assert.equal(response.status, 200);
    const job = await response.json();
    assert.equal(job.status, 'complete');
    assert.equal(conforms(reportSchema, job.report), true);
    const report = job.report;
    for (const signal of [...assess(report).audit, ...assess(report).documentation]) {
      assert.ok(signal.paths.every(path => report.tree.includes(path) || report.analyzedPaths.includes(path)));
      assert.ok(signal.analyzed.every(path => report.analyzedPaths.includes(path)));
    }
    assert.equal(actionsFor(report).length, report.analysis.recommendations.length);
    assert.ok(issuesFor(report).every(issue => issue.paths.every(path => report.analyzedPaths.includes(path))));
  }
});

