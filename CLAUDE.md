## Model Routing
- **Haiku (`scout` subagent):** All initial file discovery, grep searches, log parsing, and simple boilerplate edits.
- **Sonnet (Main):** Core feature implementation, debugging, and test writing.
- **Advisor (Opus/Fable):** Consult ONLY before multi-file refactors (4+ files), schema/API changes, or after 2 failed fix attempts.
