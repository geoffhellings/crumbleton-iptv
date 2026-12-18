# CRUMBELTON engineering standards

Given by the owner on 2026-12-15 (from the reviewer). Claude follows these in every session. Where one conflicts with an
earlier owner decision, the decision is noted under "Exceptions" and wins until the owner says otherwise.

## Architecture
- CRUMBELTON stays a lightweight, single-instance, modular monolith. No unnecessary frameworks, external services or
  distributed architecture.
- Keep frontend rendering, application state, authentication, authorization, upstream proxying, media processing,
  persistence and configuration separate.
- Don't add new functionality to an existing monolithic file when a dedicated module would be cleaner.

## Security
- Secure by default, least privilege. Authentication and authorization on the server.
- Playback sessions, recordings and timeshift resources are bound to their authorized owners.
- All browser input and upstream provider content is untrusted.
- Validate outbound destinations, resolved addresses and redirect targets.
- Never disclose provider credentials through logs, API responses or unauthorized browser storage.
- Server-managed opaque identifiers for sensitive resources. Recoverable credentials encrypted at rest.
- Preserve and strengthen the Content Security Policy.
- Fail closed when authorization or security validation can't be completed.
- Security regression tests for every change to authentication, authorization and proxy code.

## Code quality
- Descriptive names. No compressed multi-statement lines. Consistent formatting.
- Document architectural decisions and non-obvious behavior.
- Avoid unnecessary global state. Explicit module interfaces and data contracts; JSDoc for complex data structures.
- No empty catch blocks except documented best-effort cleanup.
- Prefer asynchronous filesystem and crypto operations at runtime.

## Reliability
- Bounded memory, disk, network and concurrency.
- Handle upstream failures and client disconnects. Report persistence failures accurately.
- Don't continue normal operation after an uncaught exception (see Exceptions).
- Clean up timers, streams, file handles and connections. Preserve recording integrity across shutdown and restart.

## Testing
Every security-sensitive change has regression tests. Test normal operation, malformed input, unauthorized access,
resource exhaustion, concurrent requests, provider failures and restarts. Passing a syntax check is not "done".

## Workflow
Before changing the application: (1) identify affected modules and security boundaries, (2) explain the proposed
implementation, (3) identify possible regressions, (4) make incremental, independently testable changes, (5) run the
relevant automated tests, (6) document configuration or behavior changes. Preserve existing functionality and visual
design unless asked. No broad rewrites, new dependencies or public API changes without explaining why and how to migrate.
Security, correctness, maintainability and reliability come before new features.

## Exceptions (owner decisions that stand)
- Uncaught exceptions: the owner agreed (review round v11) not to exit on every crash. The proxy logs it to
  crash.log and exits only on a crash loop (`logCrash`). Revisit only if the owner asks.
- Compressed lines in existing code: new and changed code follows the rule; old lines are not reformatted wholesale
  (that would be a broad rewrite).
