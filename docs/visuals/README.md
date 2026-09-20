# CommonThread architecture graphics

## Primary technical diagram

Use [the technical PNG](commonthread-architecture-technical.png) for the architecture submission: 4400 × 3160 pixels, square blocks, deployment boundaries, bidirectional protocol links and a database symbol. [The editable SVG](commonthread-architecture-technical.svg) embeds the real provider logos. [Logo provenance](logos/README.md). Generated from `generate_technical.py` (Python standard library); render the SVG with any SVG renderer, or `render_technical.cjs` with the `sharp` package available.

![Technical architecture](commonthread-architecture-technical.png)

## Earlier overview and workflow graphics

Three 3200 × 1800 PNGs (16:9), suitable for slides and judge submissions. Based on the implemented application baseline `b21516d` and the audited architecture. Team credits: Assol Abasova (A1 and reporting integration), Beatriz Bronoski (A2); see [commit evidence](../CONTRIBUTORS.md).

1. [System architecture](commonthread-architecture.png) — devices, engine, AI paths, output and infrastructure.
2. [Meeting workflow](commonthread-workflow.png) — join, capture, listen, finalize, review and generate a template report.
3. [Report workflow](commonthread-report-flow.png) — uploaded sections + finalized transcript → facts, writing, evidence checks and preview.

Arrows represent logical processing, not direct browser connections to providers. Provider connections and credentials remain server-side. Report verification is fallible. Persistence is attempted for standard reports/audio; custom previews and live rooms remain ephemeral. The email integration currently uses a restricted test sender.

Edit and regenerate with `generate_visuals.py` (Pillow; default font is macOS Helvetica). This source preserves editable wording and layout. Change `FONT` to a compatible font path on other platforms. No image-generation or AI provider credits are needed.

![System architecture](commonthread-architecture.png)

![Meeting workflow](commonthread-workflow.png)

![Report workflow](commonthread-report-flow.png)
