# Team contributions

Credits follow the commits reachable from `main`, with the name/account mapping confirmed by Assol on September 20, 2026. Git authorship identifies submitted work; it does not prove sole authorship of every imported line or erase earlier collaborators' contributions.

| Team member | Git identity | Workstream | Committed contribution |
|---|---|---|---|
| **Assol Abasova** | `lily1c` | **Person 1A / A1** | Host/recording-side integration, CommonThread UI integration, Meta/Spark pipeline, Supabase platform connection, concurrent-room fixes, Render deployment and cross-stack integration |
| **Beatriz Bronoski** | `Beatriz` / `Beatriz-Bronoski` | **Person 1B / A2** | Live spoken-translation relay, recorded OpenAI translation validation, optional Deepgram validation, A2 environment loading and early project architecture documentation |
| **Assol Abasova** | `lily1c` | **Person2 reporting integration** | Adapted post-meeting workflow, source JSON/Markdown exports, template upload/extraction, preview/download, Resend integration, integration tests and current documentation |

## Commit evidence

Assol: `c7008cb` (Spark service), `23b230e` (UI/Meta/Supabase integration), `6dabf85` (A1-to-A2 bridge), `6d7ec25` / `aa43144` (concurrent rooms), `e732fb7` (report workflow), `b21516d` (PDF/DOCX/text template preview).

Beatriz: `4671ce4` (A2 relay), `ba8c06c` (OpenAI validation), `67e34d3` (Deepgram validation), `65df5a4` (A2 environment loading), `506aeae` (architecture documentation), `e65d5e1` (initial repository).

The Person2 label names the after-meeting workstream. It does not imply a third named commit author: no separate third author appeared in the integrated history reviewed. The original contributor's supplied folder is not claimed as Assol's original authorship; this credit describes the adaptation and implementation committed in this repository. If that contributor's source is used or separately attributed later, retain that attribution.

## Architecture deliverables

Assol’s integration/documentation work also includes the current technical architecture diagram, judge-facing workflow graphics and their editable sources under `docs/visuals/`. The provider logos are third-party brand assets, not team-created artwork; source attribution is recorded alongside them.
