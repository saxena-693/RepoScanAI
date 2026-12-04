# RepoScan setup on Windows

1. Extract the **RepoScan** folder. Open PowerShell in that folder. Use Node.js 22–24 with npm.
2. Start a local n8n instance on port 5678. If one is already running, reuse it. For a compatible npm installation, use `npx.cmd n8n`. See the [n8n setup documentation](https://docs.n8n.io/hosting/installation/npm/).
3. Open http://127.0.0.1:5678/. Import `workflows/repository-analyzer.json` as a new workflow called **RepoScan - Repository Analyzer**. Publish it. Confirm the production webhook is `http://127.0.0.1:5678/webhook/reposcan-analyze`. The six HTTP Request nodes call `127.0.0.1:8788`. Keep any existing workflow published.
4. Run `Copy-Item .env.example .env` once. Add your own Gemini API key to `GEMINI_API_KEY=` in the local .env file. Leave `GEMINI_MODEL=gemini-3.5-flash-lite` if that model is available to your project. The GitHub token is optional for public repositories. Treat .env as private and use only .env.example in archives.
5. Run `Start-RepoScan.cmd` and open http://127.0.0.1:8788/. Submit a public GitHub repository URL. The launcher can reuse an already-running backend and n8n instance. It can start a local or cached n8n via npm and logs to the RepoScan directory under the Windows temporary folder.

To start just the backend, run `node --env-file=.env backend/server.mjs`. Restart that process after editing .env. If you choose a different port, update all six callback nodes and use the manual start command. For containerized n8n, the callback host must resolve to the machine or container running RepoScan.

The launcher service probe checks the landing page and n8n health. Submit a scan after setup to verify workflow publication and credentials.
