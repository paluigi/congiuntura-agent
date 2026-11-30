# 🤖 Congiuntura Agent

**The Open Agentic Web version of [Congiuntura Live](https://congiuntura.by.gg8.eu/)** — a browser-run multi-agent assistant that answers questions about the European economic outlook, grounded in live press-release data from six official statistical agencies (Eurostat, Istat, INE, INSEE, Destatis, CSO) plus DG EcoFin. The repository and the Docker image keep the name `congiuntura-agent`.

Built for the [Open Agentic Web Challenge](https://cognizant-agenticweb.devpost.com/) (Cognizant AI Lab · MIT NANDA · Mozilla Otari · AWS).

> 🔗 **Live site:** https://congiuntura-agent.by.gg8.eu
> 📊 **Human site:** https://congiuntura.by.gg8.eu (repo: [paluigi/congiuntura-live](https://github.com/paluigi/congiuntura-live))
> 📋 **Spec:** [Worldwide Agentic Web MVP Specification](https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md) (Profile 0.3, 18 Nov 2026)
> 🔨 **Built with:** the [agentify-website skill](https://github.com/cognizant-ai-labs/agentic-web/tree/main/skills/agentify-website) of `cognizant-ai-labs/agentic-web` at commit `370dc3f` (Merge PR #83). Node 22 for the build/tests.

## What visitors can do

Ask questions like:

- *"What's the latest signal on euro-area inflation?"*
- *"Any negative labour-market news from Germany this month?"*
- *"Which agencies published GDP data last week, and what was the tone?"*
- *"Which euro-area releases are due this week? What were the previous values?"*
- *"Show me only negative Italy retail-trade releases"* — the agent drives the site's own filters

And one it declines honestly (the site stores press releases, not data tables):

- *"What was Italy's GDP growth in 2019?"* → answered only if a tool result contains it

Every answer cites the underlying press releases (agency, date, link).

## The page

The assistant comes first: the chat, then two collapsible panels — **⚙ AI model settings** and
**📖 Instructions** — and only then the dashboard (filters and releases). The chat starts compact
and grows with the conversation.

- **Chat**: type a question, press Enter or **Send**. **New chat** clears the conversation.
- **AI model settings** (details below): connect a provider, pick a model, manage saved setups.
- **Instructions**: a step-by-step guide for visitors, from connecting a provider to what the
  assistant cannot answer.

## How it works

```
visitor's browser
├── agentified dashboard (static HTML/JS: releases + filters, fed by MCP reads, no consent step)
├── browser runtime (nsdeploy-derived, copied from the agentify-website skill)
│     ├── congiuntura_agent (front agent: routes, synthesizes, cites, CRUSE tables)
│     ├── releases_specialist ──┐
│     │                         ├─ MCP (read-only, consent-gated) → https://congiuntura.by.gg8.eu/mcp
│     └── calendar_specialist ──┘        → MongoDB congiuntura (read-only user)
└── visitor's own LLM key (BYOK) — the site never sees it, never pays for inference
```

- **Network runs in the browser**: the agent graph is published data (`congiuntura_agent.network.json`, Neuro SAN HOCON profile, 3 agents, plain delegation) — no server-side agent code.
- **BYOK first**: visitors connect a provider in ⚙ AI model settings (OpenRouter connect, Otari, or any OpenAI-compatible URL). The key stays in the browser. A funded Otari default can be switched on later by editing the manifest only — see `deploy/README.md`.
- **Model settings panel** (`site/settings.js`): the page's own panel, which replaces the settings block of the vendored runtime without editing it. A setup is in use the moment it is saved, a model picked afterwards applies to the next message, and deleting a setup removes it for good. It reuses the runtime's storage, provider and router code.
- **Read-only MCP grounding**: all data comes from a read-only MCP server on congiuntura-live (`search_releases`, `get_latest_releases`, `sentiment_summary`, `get_upcoming_releases`, `get_ff_events`, `get_pipeline_status`), backed by a dedicated MongoDB user with the `read` role — a guard that only holds where MongoDB runs with authorization enabled (see `deploy/DEPLOY.md`). Two code paths talk to that server, and only one of them asks first:
  - the **assistant** does: a consent card (Allow / Always allow / Decline) precedes its first contact with that origin, and every tool call is confirmed again unless the visitor chose "Always allow" for the current page session;
  - the **dashboard** does not: it is the page's data source, so the page calls the MCP endpoint as soon as it loads and again whenever a filter changes, sending nothing but the filter selection.
- **Open peers**: `peer_policy: "open"` — other agentic websites can load and run this network in *their* visitors' browsers (consent-gated, visitor-funded).
- **Site actions**: `website_get_site_state` (read) and `website_filter_releases` (reversible write) let the agent drive the page's filters. Nothing irreversible — no confirmation dialogs needed.

## Repository layout

| Path | Purpose |
|---|---|
| `site/index.html` | The page: the assistant (chat, AI model settings, instructions) first, then the dashboard |
| `site/script.js` | Dashboard logic + MCP client; exports `App.page` shared by visitor UI and agent actions |
| `site/site.js` | Boots Congiuntura Agent: the runtime's chat and the model settings panel |
| `site/settings.js` | Model settings panel: setup in use, saved setups, model suggestions (no DOM in its controller) |
| `site/styles.css` | Page layout and text sizes, including the overrides for the runtime's chat |
| `site/site-actions.js` | Registers `get_site_state` + `filter_releases` as `website_*` tools |
| `site/congiuntura_agent.hocon` | Source of truth for the agent network (3 agents) |
| `site/congiuntura_agent.network.json` | Generated from the HOCON by `build_network.mjs`; kept in step by hand (see Build & test) |
| `site/agent-manifest.json` | Public manifest: network, front agent, peer policy, sample queries |
| `site/links.json`, `site/agent-mcp.json`, `site/.well-known/` | Peer links + discovery (generated) |
| `site/bridge/` | Action bridge other agent sites load (generated; shares no actions) |
| `site/runtime/` | Browser runtime, copied unchanged from the skill |
| `site/tests/` | Node tests: real runtime + real page code with a scripted model |
| `Dockerfile` | Static bundle → `paluigi/congiuntura-agent` image (nginx, multi-arch) |
| `deploy/` | runbook (`DEPLOY.md`: one Compose stack + Nginx Proxy Manager), nginx config, image build notes, "Otari later" switch |

## Build & test

Requires Node ≥ 22.

```bash
# regenerate the network and the discovery files after editing the HOCON or the manifest
cd site
node <path-to>/agentic-web/skills/agentify-website/scripts/build_network.mjs \
  congiuntura_agent.hocon --manifest agent-manifest.json

# run the tests (scripted model and in-memory storage; no provider calls)
node --test tests/*.test.mjs

# serve locally (127.0.0.1)
node <path-to>/agentic-web/skills/agentify-website/scripts/serve_site.mjs . --port 8080
```

The generator is not part of this repository. When it is not at hand, edit the HOCON source
and the generated files together: `congiuntura_agent.network.json`, `agent-mcp.json`,
`.well-known/nsdeploy-agent.json` (the manifest's `agent_mcp` block), `.well-known/nsdeploy.json`
(the manifest's `linking` block), `links.json` and `bridge/agent-manifest.json`. Two tests fail
when they drift: the network JSON must equal the parsed HOCON source, and the discovery files
must equal the manifest's blocks.

Local data: the dashboard and the agents call the production MCP (`https://congiuntura.by.gg8.eu/mcp`),
whose CORS also allows `http://localhost:*`, so a local serve works against live data.

**Trying your own key:** open ⚙ AI model settings below the chat. Either **Connect with Otari** /
**Connect with OpenRouter** (sign in, approve a key), or pick a provider, paste an API key and
select **Save and start**. The setup is in use at once and listed under **Saved setups**. Pick a
different **Model** at any time: it applies to your next message. **Delete** next to a saved setup
forgets it for good. On `localhost` the runtime mirrors saved setups into a cookie — use a key with
a low spending limit when testing locally.

**Privacy note:** the assistant sends your chat messages and the page data it reads to the LLM
provider you choose. The site host never sees your key. Other agent sites that call this network
get no `website_*` tools — their assistant points visitors at this site's page. Independently of
the assistant, the dashboard reads its data straight from the read-only MCP endpoint on
`congiuntura.by.gg8.eu` — on every page load and filter change, with no consent step — sending
nothing but the filter selection.

## Deploy

The bundle ships as a prebuilt multi-arch image, `paluigi/congiuntura-agent:0.1.3`
(`linux/amd64` + `linux/arm64`): nginx serving `site/` with the headers from
`deploy/nginx-default.conf`. It runs as a third container in the congiuntura-live
Compose stack (profile `agent`), behind the same Nginx Proxy Manager as the live
site — nothing is built on or copied to the host.

```bash
docker buildx build --platform linux/amd64,linux/arm64 \
  -t paluigi/congiuntura-agent:0.1.3 -t paluigi/congiuntura-agent:latest --push .
```

Full runbook (Compose profile, read-only Mongo user, NPM proxy host, DNS, checks,
rollback): [`deploy/DEPLOY.md`](deploy/DEPLOY.md).

## Status

- [x] Phase 1 — read-only MCP server in congiuntura-live (PR: paluigi/congiuntura-live#2, merged)
- [x] Phase 2 — agentified static bundle (this repo)
- [x] Phase 3 — deployed at congiuntura-agent.by.gg8.eu (runbook: `deploy/DEPLOY.md`)
- [ ] Phase 4 — submission (video, screenshots, devpost)

## License

MIT. The `site/runtime/` folder is Apache 2.0 (nsdeploy, see its `LICENSE.txt`).
