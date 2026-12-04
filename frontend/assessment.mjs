const auditRules = [
  ['Project README', /(^|\/)readme(?:\.[^/]+)?$/i],
  ['License file', /(^|\/)(?:licen[cs]e|copying)(?:\.[^/]+)?$/i],
  ['Dependency manifest', /(^|\/)(?:package\.json|pyproject\.toml|requirements[^/]*\.txt|setup\.py|go\.mod|cargo\.toml|pom\.xml|gemfile|composer\.json)$/i],
  ['Test artifacts', /(^|\/)(?:tests?|spec|__tests__)(\/|$)|(?:^|\/)(?:test_[^/]+|[^/]+\.(?:test|spec)\.[^/]+|[^/]+_test\.[^/]+)$/i],
  ['CI workflow', /^\.github\/workflows\/[^/]+\.ya?ml$|(?:^|\/)(?:jenkinsfile|\.gitlab-ci\.yml)$/i],
];
const docsRules = [
  ['README', /(^|\/)readme(?:\.[^/]+)?$/i],
  ['Documentation pages', /(^|\/)docs?\/.+\.(?:md|rst|txt|adoc)$/i],
  ['Contribution guide', /(^|\/)contributing(?:\.[^/]+)?$/i],
  ['Changelog', /(^|\/)(?:changelog|changes|history|release-notes)(?:\.[^/]+)?$/i],
];

function signals(rules, report) {
  const reviewed = new Set(report.analyzedPaths);
  const available = [...new Set([...report.tree, ...reviewed])];
  const partial = report.coverage.treeTruncated || report.tree.length < report.coverage.discovered;
  return rules.map(([label, rule]) => {
    const paths = available.filter(path => rule.test(path));
    const analyzed = paths.filter(path => reviewed.has(path));
    return { label, paths, analyzed, status: analyzed.length ? 'Reviewed artifact' : paths.length
      ? 'Located artifact' : partial ? 'Unknown in partial listing' : 'No matching listed artifact' };
  });
}

export function assess(report) {
  return { audit: signals(auditRules, report), documentation: signals(docsRules, report) };
}

export const categories = {
  quality: 'Code quality', security: 'Security observations', testing: 'Testing',
  documentation: 'Documentation', maintainability: 'Maintainability', performance: 'Performance',
};
const rank = { high: 0, medium: 1, low: 2 };
export function actionsFor(report) {
  return report.analysis.recommendations.map(item => {
    const key = JSON.stringify([item.title, item.description, [...item.paths].sort()]);
    return { ...item, key };
  }).sort((a, b) => rank[a.priority] - rank[b.priority]);
}
export function issuesFor(report) {
  return Object.entries(categories).flatMap(([category]) =>
    report.analysis[category].map(item => ({ ...item, category })));
}

