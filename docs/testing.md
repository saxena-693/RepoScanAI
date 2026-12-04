# RepoScan testing

Run `node --test tests/*.test.mjs`. The standard suite passed 13 tests and subtests. It covers isolation of the workflow export, URL validation, extraction and coverage accounting, mock HTTP orchestration, report validation, audit states, category mapping and recommendation ordering. The frontend module also passed Node syntax validation.

## Checks on 27 November 2026

| Check | Result |
| --- | --- |
| CodeLens port 8787 | HTTP 200 with the CodeLens title. Source and local configuration hashes matched the pre-copy baseline. |
| RepoScan port 8788 | HTTP 200 with the RepoScan title. The launcher service check passed. |
| n8n shared server | Health endpoint returned HTTP 200. RepoScan webhook returned 404, pending publication. |
| Live NovaCrypt through existing CodeLens engine | Completed with AI review, 14 discovered, 6 analyzed, no retrieval failures. RepoScan assessment rules passed on the actual report. |
| Live pallets/itsdangerous through existing CodeLens engine | Completed with AI review, 50 discovered, 6 analyzed, 12 retrieval failures. RepoScan assessment rules passed on the actual partial report. |

A 14th check can optionally consume unexpired live job reports. Set `REPOSCAN_VERIFY_JOB_IDS` to a comma-separated list of job IDs. The origin defaults to http://127.0.0.1:8788/ and can be changed via `REPOSCAN_VERIFY_REPORT_ORIGIN`.

RepoScan's own live n8n execution, browser controls, actual export downloads, print preview and mobile visuals remain unverified. The terminal could not access the n8n installation cache or reach GitHub and npm directly. Browser control was unavailable in the session. After publishing RepoScan's workflow and configuring a local key, launch both applications, submit NovaCrypt to RepoScan, then check audit states, issue filters, file search, persistent checkmarks, history and all three export options.
