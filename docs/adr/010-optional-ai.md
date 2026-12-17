# ADR 010: Optional AI, off by default, bring your own key

Status: superseded by ADR 011. The in-app AI section was removed; Claude now connects through the connector.

## Context

FlowTest runs on the client's own servers and holds their test code, URLs and sometimes data. AI features (writing tests, explaining failures) need an outside service, so they must never send anything unless the client has chosen to.

## Decision

- **Two switches, both default off.** The install (Settings, then AI, Owner or Admin) and each project (project settings, Owner or Admin). A server setting `AI_DISABLED=true` overrides both for clients that forbid AI.
- **Bring your own key.** Each install uses its own account with the provider. FlowTest never proxies calls and charges nothing. The key is stored encrypted (SecretBox), is never returned by the API, and is covered by `rotate-key`.
- **Providers behind one interface** (`packages/ai`): Anthropic (default model `claude-sonnet-5-5`) and any OpenAI-compatible service, which includes local models (Ollama, vLLM, LM Studio). Both are plain `fetch`, so there is no vendor SDK to track. A new provider is one adapter plus an entry in `PROVIDER_IDS`.
- **One gate.** Features call `AiService.complete()` and nothing else. It refuses when AI is off, when the project has not allowed it, or when the monthly call or token limit is reached; redacts the request; calls the provider; and logs the call (`AiCall`: who, project, purpose, model, tokens, status). Refusals are logged as BLOCKED.
- **Redaction.** Callers replace known secret values with their `{{names}}`; `redact()` also masks token, password and connection-string shapes as a second line of defence. Screenshots are only ever sent when the admin allows it (`aiSendScreenshots`; used from M3 on).
- **History is opt-in.** Prompt and answer text are stored only when "keep AI questions and answers" is on, and then after redaction.
- **Structured output.** `completeJson()` validates every answer against a Zod schema and retries once with the problems listed. Nothing unvalidated reaches the editor, and AI results are always suggestions that a person reviews.
- **Connection test** sends one fixed message with no project data and works while AI is still off, so an admin can check settings before enabling.

## Consequences

- With the defaults, an install makes no outbound AI request at all, which a test covers.
- A client that wants no data to leave can point the OpenAI-compatible adapter at a model on its own network.
- The service address is set by an admin, so FlowTest does not block private addresses for AI; that restriction belongs to features that fetch user-supplied URLs (OpenAPI import, P3-M6).
