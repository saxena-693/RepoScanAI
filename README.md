# RepoScan

**RepoScan: Intelligent GitHub Repository Analysis Using AI and Workflow Automation**

*Scan. Understand. Improve.*

RepoScan analyzes a bounded sample of a public GitHub repository. It reports evidence-linked observations, categorizes them, and turns prioritized recommendations into an improvement checklist you can track in your browser.

## Start on Windows

Complete the one-time [setup](docs/setup-guide.md), then run `Start-RepoScan.cmd`. Open http://127.0.0.1:8788/. Use `Start-RepoScan.cmd --check` to check service availability.

RepoScan uses `gemini-3.5-flash-lite` by default and requires your own Gemini API key. It has a separate webhook and port, so the n8n instance can serve both applications.

## What RepoScan adds

- A dedicated scan landing page and horizontal navigation with separate results and history views.
- A path-backed repository audit and documentation completeness checklist with explicit evidence states.
- A categorized issue explorer, expandable dependency relationships, searchable file tree and repository statistics.
- AI-prioritized recommendations with browser-local completion tracking.
- Browser-local scan history, Markdown and JSON exports, and a print layout for saving as PDF.

Run `node --test tests/*.test.mjs` from the project folder.

[Setup](docs/setup-guide.md) · [Architecture](docs/architecture.md) · [Tests](docs/testing.md) · [Viva preparation](docs/demo-and-viva.md)
