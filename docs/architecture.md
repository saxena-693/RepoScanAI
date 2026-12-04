# RepoScan architecture

| Layer | Responsibilities |
| --- | --- |
| Browser on port 8788 | Landing form, workflow polling, scan views, audit inference from paths, local history, improvement checklist and exports |
| Node service | Repository URL validation, job state, GitHub metadata and source extraction, secret-pattern redaction, Gemini analysis and report validation |
| n8n on port 5678 | RepoScan production webhook and six ordered callbacks to the Node service |
| GitHub API and Gemini | Public source and repository metadata, then AI reasoning over a bounded text sample |

## Shared foundation

RepoScan was derived from the working CodeLens analysis engine. Both use the same staged processing model, report schema, selection logic and defensive review prompts. RepoScan has its own checkout, app port, workflow and browser storage keys. It can use the same local n8n instance because its webhook is /webhook/reposcan-analyze and all callback nodes target port 8788.

## Distinct contributions

The browser computes artifact flags by matching path patterns against the union of listed and analyzed paths. A reviewed artifact has at least one matched analyzed path. A located artifact appears in the file listing. A missing match in a truncated or capped listing is unknown. The checklist never infers documentation quality, license compliance, or test execution from filenames. AI documentation observations appear separately.

The issue explorer groups AI observations by category and evidence status. The improvement checklist orders recommendations by AI priority and stores user checkmarks in the current browser. This separates action tracking from the findings. GitHub language bytes drive the distribution chart. Dependency flow shows the model's evidence-linked relationships.

Markdown and the print view include audit states and evidence paths. The JSON export adds assessment and completed actions to the original report. The job API remains POST /api/analyses and GET /api/analyses/{id}.
