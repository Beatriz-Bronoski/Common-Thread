# UI redesign: change summary

**Not deployed. No API keys read, copied or committed.** Meta testing and hosting come next.

- **Design:** light theme is the default (dark is opt-in in Demo controls); refined equal-size bubbles with subtle depth; speaker halo instead of growth; the summary uses equal bubbles with a small talk-time label.
- **Landing:** "Sign in" / "Sign up" with the Google icon and Google in the accessible names; demo sign-in clearly tagged; "Your email" + "Enter your email"; join options enable on a valid email; typed values survive errors.
- **Motion and controls:** one shape morphs button -> circle -> recording bar -> circle; staggered entrance (~870 ms); honest connecting state; retryable start/end failures; no duplicate submissions; reduced motion respected; recording is never delayed for an animation.
- **Host stage:** elliptical orbit, mouse/touch drag, keyboard repositioning, overflow list, small-screen adaptation, "Live transcript", latest-caption preview, timer and join code.
- **Listener:** distinct waiting / listening / translation pending / muted / reconnecting states; "Original — translation pending."; optional original text; honest mute in demo; "Jump to live".
- **Shared plan:** collapsible panel (Proposed / Check together / Confirmed) fed by typed mock events through the service boundary, with evidence links and dismiss. Never inferred from silence.
- **Summary:** empty states, evidence links only for lines that exist, honest email states, summary retry/timeout.
- **Quality:** accessible dialogs (focus trap, Escape, focus restore); "Copied" only after real success; connection-lost recovery.
- **Backend (small):** summary carries validated evidence line ids and `openQuestions` are now `{text, evidence}`; a racy credentials test was made deterministic.

**Tests:** web 103 passed (1 skipped); backend 96 passed; cross-stack passed; demo and real-mode builds succeed. See `docs/UI_STATUS.md` for mocked vs connected and limitations.
