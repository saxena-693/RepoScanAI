# RepoScan demo and viva

## Five-minute demonstration

1. Open RepoScan and enter a small public GitHub repository. Point out actual n8n stage updates.
2. Show the scan summary and explain the difference between discovered, analyzed, skipped and failed files.
3. Open Audit & docs. Explain why the presence of a README is a path-backed observation. Discuss how content observations depend on the files included in the sample.
4. Open Issue explorer and filter by evidence status. Then open Improvement checklist and mark an action complete. Reopen the scan from History to show the persisted checkmark.
5. Export Markdown, JSON or a printable report. Compare the scope statement with the evidence paths.

## Viva questions

**What is shared with CodeLens?** GitHub retrieval, bounded sampling, Gemini analysis and review, schema validation and n8n stage orchestration.

**What is distinctive in RepoScan?** A scan-oriented interface with an artifact audit, documentation assessment, categorized issue explorer and a persistent prioritized action checklist.

**What does an unknown artifact state mean?** The available file listing may omit paths because GitHub truncated it or the application capped its size. Missing evidence under those conditions cannot establish absence.

**How is analysis separated from user state?** The server analyzes the sampled source. The browser stores reports and checkmarks locally. Completing a checklist item has no effect on GitHub or on the report evidence.

**What protects the application from untrusted input?** GitHub URL allowlisting, known API endpoints, bounded file retrieval, secret-pattern redaction, isolated prompts and validated evidence paths. Downloaded code is not executed.

**What was actually tested?** Two public repositories completed using the existing shared engine in CodeLens, and their results were checked with RepoScan's assessment rules. RepoScan's own published webhook and live user flow are a separate acceptance test.
