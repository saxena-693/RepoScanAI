import { actionsFor, assess, categories, issuesFor } from './assessment.mjs';

const $ = id => document.getElementById(id);
const screen = $('screen');
const tabs = { summary: 'Scan summary', audit: 'Audit & docs', issues: 'Issue explorer', files: 'Files', actions: 'Improvement checklist', exports: 'Export' };
let report = null;
let tab = 'summary';
let storageWarning = '';
const safeRead = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem('reposcan-' + key)) ?? fallback; }
  catch { return fallback; }
};
function store(key, value) {
  try { localStorage.setItem('reposcan-' + key, JSON.stringify(value)); return true; }
  catch { storageWarning = 'Browser storage is unavailable. Changes in this tab may be lost when it closes.'; return false; }
}
const saved = safeRead('history', []);
let history = Array.isArray(saved) ? saved.filter(item => item?.report?.version === 1 && item.report.repository) : [];
const checked = safeRead('actions', {});
const completed = checked && typeof checked === 'object' && !Array.isArray(checked) ? checked : {};
const number = value => Number.isFinite(value) ? value.toLocaleString() : 'Unavailable';
const name = current => current.repository.owner + '/' + current.repository.name;
const byPriority = ['high', 'medium', 'low'];
const scope = current => current.coverage.analyzed + ' of ' + current.coverage.discovered + (current.coverage.treeTruncated ? '+' : '') + ' discovered files analyzed';

function el(parent, tag, value, className) {
  const node = document.createElement(tag);
  if (value != null) node.textContent = value;
  if (className) node.className = className;
  parent.append(node);
  return node;
}
function button(parent, text, click, className = 'quiet') {
  const node = el(parent, 'button', text, className);
  node.type = 'button';
  node.onclick = click;
  return node;
}
function panel(parent, title) {
  const node = el(parent, 'article', null, 'panel section');
  el(node, 'h3', title);
  return node;
}
function chip(parent, value) { return el(parent, 'span', value, 'chip'); }
function picker(parent, label, options, value = '') {
  const field = el(parent, 'label', label);
  const select = el(field, 'select');
  for (const [key, text] of options) el(select, 'option', text).value = key;
  select.value = value;
  return select;
}

function theme(mode) {
  document.documentElement.dataset.mode = mode === 'light' ? 'light' : 'dark';
  $('mode').textContent = mode === 'light' ? 'Dark mode' : 'Light mode';
}
theme(safeRead('theme', 'dark'));
$('mode').onclick = () => {
  const mode = document.documentElement.dataset.mode === 'light' ? 'dark' : 'light';
  theme(mode);
  store('theme', mode);
};

function route() {
  const page = location.hash.slice(1);
  const current = page === 'history' || (page === 'results' && report) ? page : 'home';
  $('home').hidden = current !== 'home';
  screen.hidden = current === 'home';
  $('results-link').hidden = !report;
  for (const link of document.querySelectorAll('.bar nav a')) {
    if (link.hash === '#' + current) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  screen.replaceChildren();
  if (current === 'results') renderResults();
  if (current === 'history') renderHistory();
  if (current !== 'home') screen.focus();
}
window.addEventListener('hashchange', route);
function show(current) {
  report = current;
  tab = 'summary';
  if (location.hash === '#results') route();
  else location.hash = 'results';
}
function remember(current) {
  const url = current.repository.url.toLowerCase();
  history = [{ report: current, savedAt: new Date().toISOString() },
    ...history.filter(entry => entry.report.repository.url.toLowerCase() !== url)].slice(0, 12);
  const retained = new Set(history.map(entry => entry.report.repository.url.toLowerCase()));
  for (const key of Object.keys(completed)) if (!retained.has(key)) delete completed[key];
  store('history', history);
  store('actions', completed);
}
$('example').onclick = () => {
  $('repo').value = 'https://github.com/saxena-693/NovaCrypt';
  $('repo').focus();
};
async function api(path, options) {
  let response;
  try { response = await fetch(path, { ...options, signal: AbortSignal.timeout(15000) }); }
  catch { throw new Error('Could not reach the RepoScan service. Check that it is running.'); }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error?.message ?? 'The RepoScan service returned an unexpected response.');
  return data;
}
const workflowStages = [
  'Retrieving repository information', 'Discovering and selecting files', 'Extracting source code',
  'Analyzing repository', 'Reviewing findings', 'Generating report',
];
function showStage(stage) {
  const status = $('notice');
  status.hidden = false;
  status.replaceChildren();
  el(status, 'strong', stage);
  const progress = el(status, 'progress');
  progress.setAttribute('aria-label', 'Scan stages completed');
  const step = workflowStages.indexOf(stage);
  if (step >= 0) { progress.max = workflowStages.length; progress.value = step; }
}
$('scan-form').onsubmit = async event => {
  event.preventDefault();
  $('start').disabled = true;
  $('error').hidden = true;
  showStage('Submitting repository');
  try {
    let job = await api('/api/analyses', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ repositoryUrl: $('repo').value.trim() }),
    });
    const deadline = Date.now() + 380000;
    while (job.status === 'running' && Date.now() < deadline) {
      showStage(job.stage || 'Waiting for scan progress');
      await new Promise(resolve => setTimeout(resolve, 1100));
      job = await api('/api/analyses/' + encodeURIComponent(job.id));
    }
    if (job.status !== 'complete' || !job.report) throw new Error(job.error?.message || 'The scan timed out.');
    remember(job.report);
    show(job.report);
  } catch (error) {
    $('error').textContent = error.message;
    $('error').hidden = false;
  } finally {
    $('notice').hidden = true;
    $('start').disabled = false;
  }
};

function renderResults() {
  const header = el(screen, 'header', null, 'report-header');
  el(header, 'p', 'SCAN RESULTS', 'kicker');
  el(header, 'h1', name(report));
  el(header, 'p', report.repository.description || 'No repository description provided.');
  const url = report.repository.url;
  if (/^https:\/\/github\.com\/[a-z0-9-]+\/[a-z0-9_.-]+$/i.test(url)) el(header, 'a', 'View on GitHub').href = url;
  chip(header, report.coverage.partial ? 'Partial coverage' : 'Full discovered coverage');
  chip(header, report.review === 'ai' ? 'AI reviewed' : 'Schema validated');
  const nav = el(screen, 'div', null, 'switch');
  nav.setAttribute('aria-label', 'Result views');
  const content = el(screen, 'div');
  const controls = new Map();
  function draw(next) {
    tab = next;
    for (const [key, control] of controls) control.setAttribute('aria-pressed', String(key === tab));
    content.replaceChildren();
    const views = { summary, audit, issues, files, actions, exports: exportsPanel };
    views[tab](content, report);
  }
  for (const [key, label] of Object.entries(tabs)) controls.set(key, button(nav, label, () => draw(key)));
  draw(tab);
}

function summary(parent, current) {
  const r = current.repository;
  const stats = el(parent, 'div', null, 'stat-grid');
  for (const [label, value] of [
    ['Stars', number(r.stars)], ['Forks', number(r.forks)], ['Open issues / PRs', number(r.openIssues)],
    ['Default branch', r.defaultBranch], ['License', r.license || 'Unspecified'], ['Files analyzed', number(current.coverage.analyzed)],
  ]) {
    const tile = el(stats, 'div', null, 'panel');
    el(tile, 'small', label);
    el(tile, 'strong', value);
  }
  const overview = panel(parent, 'Scan summary');
  el(overview, 'p', current.analysis.summary);
  el(overview, 'p', scope(current) + ' · ' + current.coverage.skipped + ' skipped · ' + current.coverage.failed + ' retrieval failures');
  for (const limitation of current.limitations) el(overview, 'p', limitation);
  const pair = el(parent, 'div', null, 'pair');
  const stack = panel(pair, 'Technology stack');
  const languages = Object.entries(r.languages ?? {}).sort((a, b) => b[1] - a[1]);
  const total = languages.reduce((sum, [, size]) => sum + size, 0);
  if (!total) el(stack, 'p', 'GitHub language data is unavailable.');
  for (const [language, size] of languages) {
    const percent = size / total * 100;
    el(stack, 'p', language + ' · ' + percent.toFixed(1) + '% of language bytes');
    const bar = el(stack, 'progress');
    bar.max = 100;
    bar.value = percent;
    bar.setAttribute('aria-label', language + ' share');
  }
  for (const technology of current.analysis.technologies) {
    const item = el(stack, 'div', null, 'check-row');
    el(item, 'strong', technology.name);
    chip(item, technology.status);
    el(item, 'p', technology.description);
    el(item, 'code', technology.paths.join(' · '));
  }
  const architecture = panel(pair, 'Dependency flow');
  el(architecture, 'p', current.analysis.architecture);
  el(architecture, 'p', 'Connections are AI assessments of the reviewed sample.');
  const flow = el(architecture, 'div', null, 'flow');
  if (!current.analysis.relationships.length) el(flow, 'p', 'The report contains no evidence-linked connections.');
  for (const edge of current.analysis.relationships) {
    const row = el(flow, 'details');
    el(row, 'summary', edge.from + ' → ' + edge.to);
    el(row, 'p', edge.label);
    el(row, 'code', edge.paths.join(' · '));
  }
  if (current.analysis.modules.length) {
    const modules = panel(parent, 'Important modules');
    const cards = el(modules, 'div', null, 'cards');
    for (const entry of current.analysis.modules) finding(el(cards, 'article', null, 'panel'), entry);
  }
}

function audit(parent, current) {
  const { audit: checks, documentation } = assess(current);
  const pair = el(parent, 'div', null, 'pair');
  for (const [title, rows] of [['Repository audit checklist', checks], ['Documentation completeness', documentation]]) {
    const block = panel(pair, title);
    el(block, 'p', 'Checks locate recognizable paths. A reviewed artifact was included in the scan sample.');
    for (const row of rows) {
      const entry = el(block, 'div', null, 'check-row');
      el(entry, 'strong', row.label);
      chip(entry, row.status);
      if (row.paths.length) el(entry, 'p', row.paths.join(' · '), 'path-text');
    }
  }
  const observations = panel(parent, 'Documentation content observations');
  if (!current.analysis.documentation.length) el(observations, 'p', 'The report contains no documentation content observations.');
  for (const item of current.analysis.documentation) finding(el(observations, 'article', null, 'issue'), item);
}
function finding(parent, item) {
  el(parent, 'strong', item.title);
  if (item.status) chip(parent, item.status);
  if (item.priority) chip(parent, item.priority + ' priority');
  if (item.confidence) chip(parent, item.confidence + ' confidence');
  el(parent, 'p', item.description);
  if (item.evidence) el(parent, 'p', 'Evidence · ' + item.evidence);
  if (item.improvement) el(parent, 'p', 'Action · ' + item.improvement);
  if (item.paths.length) el(parent, 'code', item.paths.join(' · '));
}
function issues(parent, current) {
  const block = panel(parent, 'Categorized issue explorer');
  el(block, 'p', 'AI observations describe the analyzed sample. Security observations are not a comprehensive security audit.');
  const controls = el(block, 'div', null, 'filters');
  const category = picker(controls, 'Category', [['', 'All categories'], ...Object.entries(categories)]);
  const evidence = picker(controls, 'Evidence status', [['', 'Any status'], ['observed', 'Observed'], ['inferred', 'Inferred']]);
  const list = el(block, 'div');
  const items = issuesFor(current);
  function draw() {
    list.replaceChildren();
    const visible = items.filter(item => (!category.value || item.category === category.value) &&
      (!evidence.value || item.status === evidence.value));
    if (!visible.length) el(list, 'p', 'No observations match these filters.');
    for (const item of visible) {
      const row = el(list, 'article', null, 'issue');
      chip(row, categories[item.category]);
      finding(row, item);
    }
  }
  category.onchange = evidence.onchange = draw;
  draw();
}

function files(parent, current) {
  const block = panel(parent, 'Repository file explorer');
  const label = el(block, 'label', 'Search paths ');
  const input = el(label, 'input');
  input.type = 'search';
  input.placeholder = 'src/ or README';
  const status = el(block, 'p');
  status.setAttribute('role', 'status');
  const tree = el(block, 'div', null, 'files');
  const analyzed = new Set(current.analyzedPaths);
  function draw() {
    tree.replaceChildren();
    const term = input.value.trim().toLowerCase();
    const paths = current.tree.filter(path => path.toLowerCase().includes(term));
    status.textContent = paths.length + ' of ' + current.tree.length + ' listed paths';
    const root = new Map();
    for (const path of paths) {
      let branch = root;
      const parts = path.split('/');
      for (const [index, part] of parts.entries()) {
        if (!branch.has(part)) branch.set(part, { children: new Map(), path: null });
        const entry = branch.get(part);
        if (index === parts.length - 1) entry.path = path;
        branch = entry.children;
      }
    }
    function drawBranch(container, branch) {
      const list = el(container, 'ul');
      for (const [name, entry] of [...branch].sort(([a], [b]) => a.localeCompare(b))) {
        const row = el(list, 'li');
        if (entry.children.size) {
          const folder = el(row, 'details');
          folder.open = Boolean(term);
          el(folder, 'summary', name + '/');
          drawBranch(folder, entry.children);
        } else {
          el(row, 'code', name);
          if (analyzed.has(entry.path)) chip(row, 'Reviewed');
        }
      }
    }
    if (paths.length) drawBranch(tree, root);
    else el(tree, 'p', 'No matching paths.');
  }
  input.oninput = draw;
  draw();
}

function actions(parent, current) {
  const block = panel(parent, 'Actionable improvement checklist');
  const url = current.repository.url.toLowerCase();
  const marked = new Set(Array.isArray(completed[url]) ? completed[url] : []);
  const items = actionsFor(current);
  el(block, 'p', 'Priority and confidence come from the AI report. Checkmarks track your work in this browser.');
  const controls = el(block, 'div', null, 'filters');
  const filter = picker(controls, 'Priority', [['', 'All priorities'], ...byPriority.map(level => [level, level])]);
  const status = el(block, 'p');
  status.setAttribute('role', 'status');
  const list = el(block, 'div');
  function showProgress() {
    status.textContent = items.filter(item => marked.has(item.key)).length + ' of ' + items.length + ' marked complete' +
      (storageWarning ? ' · ' + storageWarning : '');
  }
  function draw() {
    list.replaceChildren();
    const visible = items.filter(item => !filter.value || item.priority === filter.value);
    if (!visible.length) el(list, 'p', 'No recommendations match this priority.');
    for (const item of visible) {
      const row = el(list, 'article', null, 'check-row');
      const label = el(row, 'label');
      const box = el(label, 'input');
      box.type = 'checkbox';
      box.checked = marked.has(item.key);
      el(label, 'span', 'Mark complete: ' + item.title);
      box.onchange = () => {
        if (box.checked) marked.add(item.key);
        else marked.delete(item.key);
        completed[url] = items.filter(entry => marked.has(entry.key)).map(entry => entry.key);
        store('actions', completed);
        showProgress();
      };
      finding(row, item);
    }
    showProgress();
  }
  filter.onchange = draw;
  draw();
}

function renderHistory() {
  el(screen, 'h1', 'Scan history');
  el(screen, 'p', 'The latest scan for each repository is stored in this browser. Up to 12 repositories are retained.');
  const block = panel(screen, 'Saved scans');
  if (storageWarning) el(block, 'p', storageWarning);
  if (!history.length) el(block, 'p', 'Complete a scan to start your history.');
  for (const entry of history) {
    const row = el(block, 'div', null, 'history-row');
    el(row, 'strong', name(entry.report));
    el(row, 'p', new Date(entry.savedAt).toLocaleString() + ' · ' + scope(entry.report));
    button(row, 'Open scan', () => show(entry.report));
  }
}

const clean = value => String(value ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]).replace(/\r?\n/g, ' ');
function markdown(current) {
  const assessment = assess(current);
  const lines = [
    '# RepoScan audit · ' + clean(name(current)), '', current.repository.url, '',
    '## Scan summary', '', clean(current.analysis.summary), '', scope(current),
    'Selected ' + current.coverage.selected + ' · Skipped ' + current.coverage.skipped + ' · Retrieval failures ' + current.coverage.failed,
    'Review: ' + current.review, ...current.limitations.map(value => '- ' + clean(value)),
    '', '## Repository statistics', '', ...Object.entries(current.repository)
      .filter(([key, value]) => key !== 'languages' && value != null).map(([key, value]) => '- ' + key + ': ' + clean(value)),
    ...Object.entries(current.repository.languages ?? {}).map(([key, value]) => '- ' + clean(key) + ': ' + value + ' bytes'),
    '', '## Dependency flow', '', clean(current.analysis.architecture),
    ...current.analysis.relationships.map(edge => '- ' + clean(edge.from + ' → ' + edge.to + ' · ' + edge.label + ' · ' + edge.paths.join(', '))),
  ];
  for (const [title, checks] of [['Repository audit', assessment.audit], ['Documentation completeness', assessment.documentation]]) {
    lines.push('', '## ' + title, '', ...checks.map(check => '- ' + check.label + ' · ' + check.status +
      (check.paths.length ? ' · ' + clean(check.paths.join(', ')) : '')));
  }
  const marked = completed[current.repository.url.toLowerCase()];
  for (const [title, items] of [['Technology', current.analysis.technologies], ['Important modules', current.analysis.modules],
    ...Object.entries(categories).map(([key, title]) => [title, current.analysis[key]]),
    ['Improvement checklist', actionsFor(current)]]) {
    lines.push('', '## ' + title, '');
    if (title === 'Security observations') lines.push('AI observations are not a comprehensive security audit.', '');
    for (const item of items) {
      const prefix = item.key ? '- [' + (Array.isArray(marked) && marked.includes(item.key) ? 'x' : ' ') + '] ' : '- ';
      lines.push(prefix + clean(item.title || item.name) + ' · ' + clean(item.status || item.priority + ' priority · ' + item.confidence + ' confidence'),
        '  ' + clean(item.description), '  Files: ' + clean(item.paths.join(', ')));
      if (item.evidence) lines.push('  Evidence: ' + clean(item.evidence));
      if (item.improvement) lines.push('  Action: ' + clean(item.improvement));
    }
  }
  lines.push('', '## Analyzed files', '', ...current.analyzedPaths.map(path => '- ' + clean(path)),
    '', '## Listed paths', '', ...current.tree.map(path => '- ' + clean(path)));
  return lines.join('\n') + '\n';
}
function download(filename, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function exportsPanel(parent, current) {
  const block = panel(parent, 'Share this scan');
  const controls = el(block, 'div', null, 'actions');
  const filename = 'RepoScan-' + current.repository.name.replace(/[^a-z0-9_.-]/gi, '_');
  button(controls, 'Download Markdown', () => download(filename + '.md', markdown(current), 'text/markdown'));
  button(controls, 'Download JSON', () => download(filename + '.json', JSON.stringify({
    ...current, assessment: assess(current), completedActions: actionsFor(current)
      .filter(item => Array.isArray(completed[current.repository.url.toLowerCase()]) &&
        completed[current.repository.url.toLowerCase()].includes(item.key))
      .map(({ key, ...item }) => item),
  }, null, 2), 'application/json'));
  button(controls, 'Print / Save PDF', () => {
    const print = $('print');
    print.replaceChildren();
    const lines = markdown(current).split('\n');
    el(print, 'h1', lines[0].slice(2));
    for (const line of lines.slice(1)) {
      if (line.startsWith('## ')) el(print, 'h2', line.slice(3));
      else if (line.trim()) el(print, 'div', line);
    }
    print.hidden = false;
    const previousTitle = document.title;
    document.title = filename;
    try { window.print(); }
    finally { print.hidden = true; document.title = previousTitle; }
  });
}

report = history[0]?.report ?? null;
route();

