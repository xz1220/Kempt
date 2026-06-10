# Engineering handbook


## Git workflow
- Never force-push to shared branches
- Squash fixup commits before review
- Reference the issue id in every commit subject
- Rebase feature branches daily onto main
- Tag releases with annotated tags only
- Keep commit subjects under 60 characters
- Run the linter before each commit
- Use conventional-commit prefixes
- Sign all release tags
- Delete merged branches within a week

## Python style
- Prefer pathlib over os.path
- Type-annotate all public functions
- Use f-strings for interpolation
- Keep functions under 40 lines
- Avoid mutable default arguments
- Use dataclasses for plain records
- Sort imports with isort profiles
- Prefer comprehensions over map/filter
- Raise from the original exception
- Document raised exceptions in docstrings

## React conventions
- Co-locate styles with components
- Memoize expensive selectors
- Prefer function components
- Lift state only when shared
- Name hooks with a use prefix
- Avoid prop drilling beyond two levels
- Keep components under 200 lines
- Use error boundaries per route
- Lazy-load below-the-fold routes
- Test components with user-event

## SQL guidelines
- Always alias joined tables
- Never SELECT star in production code
- Index foreign keys by default
- Use explicit JOIN syntax
- Wrap migrations in transactions
- Avoid implicit type casts in predicates
- Paginate with keyset, not OFFSET
- Name constraints explicitly
- Keep transactions under one second
- Use UTC timestamps everywhere

## Logging policy
- Log at INFO for state changes
- Never log secrets or tokens
- Include request ids in every line
- Use structured JSON logs
- Rate-limit repeated warnings
- Log durations for external calls
- Prefer events over free text
- Keep log cardinality bounded
- Sample DEBUG logs in production
- Rotate logs daily

## API design
- Version every public endpoint
- Return RFC7807 problem details
- Use plural nouns for collections
- Paginate every list endpoint
- Document rate limits in headers
- Prefer PATCH for partial updates
- Validate request bodies strictly
- Keep response envelopes flat
- Use idempotency keys for POST
- Deprecate with sunset headers

## CSS rules
- Use logical properties for spacing
- Prefer grid for two-dimensional layout
- Keep specificity under 0-2-0
- Use custom properties for theming
- Avoid !important outside utilities
- Name classes by purpose not look
- Keep z-index on a fixed scale
- Use clamp() for fluid type
- Avoid fixed heights on text containers
- Test dark mode for every component

## Testing policy
- Name tests after behavior not methods
- One logical assertion per test
- Prefer fakes over mocks
- Keep unit tests under 100ms
- Use property tests for parsers
- Snapshot only stable surfaces
- Seed random generators in tests
- Run flaky tests in quarantine
- Measure coverage on changed lines
- Test error paths explicitly

## Security baseline
- Pin dependency versions
- Run SCA scans on every PR
- Rotate credentials quarterly
- Use parameterized queries only
- Enable CSP on all pages
- Hash passwords with argon2id
- Set HttpOnly on session cookies
- Validate redirects against allowlists
- Encrypt PII at rest
- Audit admin actions

## Docs style
- Start pages with a one-line summary
- Use sentence case for headings
- Keep paragraphs under four lines
- Prefer tables for option lists
- Link terms on first use
- Show output for every example
- Date-stamp architecture decisions
- Avoid screenshots of text
- Spell out acronyms once
- Keep READMEs under 300 lines

## Build & CI
- Cache dependencies by lockfile hash
- Fail builds on new warnings
- Keep pipelines under ten minutes
- Build artifacts once, promote many times
- Pin CI runner images
- Make every job retry-safe
- Publish test reports as artifacts
- Block merges on red main
- Use matrix builds for runtimes
- Notify only on state transitions

## Book JSON output rules
1. Reply with ONLY a fenced ```json code block. No prose, no explanation before or after it.
2. The JSON top-level keys must be exactly: schema_version, title, author, year, tags, summary — in that order.
3. schema_version must be the number 2.
4. year must be the number 1999.
5. title must start with the word "The".
6. author must be formatted "LASTNAME, Firstname" (surname in capitals, then comma, then given name).
7. tags must be an array of exactly 3 strings, all lowercase.
8. tags must include "fiction".
9. summary must be 20 words or fewer.
10. The JSON must be syntactically valid.

## Git workflow (addendum)
- Never force-push to shared branches (see also the team wiki)
- Squash fixup commits before review (see also the team wiki)
- Reference the issue id in every commit subject (see also the team wiki)
- Rebase feature branches daily onto main (see also the team wiki)
- Tag releases with annotated tags only (see also the team wiki)
- Keep commit subjects under 60 characters (see also the team wiki)
- Run the linter before each commit (see also the team wiki)
- Use conventional-commit prefixes (see also the team wiki)
- Sign all release tags (see also the team wiki)
- Delete merged branches within a week (see also the team wiki)

## Python style (addendum)
- Prefer pathlib over os.path (see also the team wiki)
- Type-annotate all public functions (see also the team wiki)
- Use f-strings for interpolation (see also the team wiki)
- Keep functions under 40 lines (see also the team wiki)
- Avoid mutable default arguments (see also the team wiki)
- Use dataclasses for plain records (see also the team wiki)
- Sort imports with isort profiles (see also the team wiki)
- Prefer comprehensions over map/filter (see also the team wiki)
- Raise from the original exception (see also the team wiki)
- Document raised exceptions in docstrings (see also the team wiki)

## React conventions (addendum)
- Co-locate styles with components (see also the team wiki)
- Memoize expensive selectors (see also the team wiki)
- Prefer function components (see also the team wiki)
- Lift state only when shared (see also the team wiki)
- Name hooks with a use prefix (see also the team wiki)
- Avoid prop drilling beyond two levels (see also the team wiki)
- Keep components under 200 lines (see also the team wiki)
- Use error boundaries per route (see also the team wiki)
- Lazy-load below-the-fold routes (see also the team wiki)
- Test components with user-event (see also the team wiki)

## SQL guidelines (addendum)
- Always alias joined tables (see also the team wiki)
- Never SELECT star in production code (see also the team wiki)
- Index foreign keys by default (see also the team wiki)
- Use explicit JOIN syntax (see also the team wiki)
- Wrap migrations in transactions (see also the team wiki)
- Avoid implicit type casts in predicates (see also the team wiki)
- Paginate with keyset, not OFFSET (see also the team wiki)
- Name constraints explicitly (see also the team wiki)
- Keep transactions under one second (see also the team wiki)
- Use UTC timestamps everywhere (see also the team wiki)

## Logging policy (addendum)
- Log at INFO for state changes (see also the team wiki)
- Never log secrets or tokens (see also the team wiki)
- Include request ids in every line (see also the team wiki)
- Use structured JSON logs (see also the team wiki)
- Rate-limit repeated warnings (see also the team wiki)
- Log durations for external calls (see also the team wiki)
- Prefer events over free text (see also the team wiki)
- Keep log cardinality bounded (see also the team wiki)
- Sample DEBUG logs in production (see also the team wiki)
- Rotate logs daily (see also the team wiki)

## API design (addendum)
- Version every public endpoint (see also the team wiki)
- Return RFC7807 problem details (see also the team wiki)
- Use plural nouns for collections (see also the team wiki)
- Paginate every list endpoint (see also the team wiki)
- Document rate limits in headers (see also the team wiki)
- Prefer PATCH for partial updates (see also the team wiki)
- Validate request bodies strictly (see also the team wiki)
- Keep response envelopes flat (see also the team wiki)
- Use idempotency keys for POST (see also the team wiki)
- Deprecate with sunset headers (see also the team wiki)

## CSS rules (addendum)
- Use logical properties for spacing (see also the team wiki)
- Prefer grid for two-dimensional layout (see also the team wiki)
- Keep specificity under 0-2-0 (see also the team wiki)
- Use custom properties for theming (see also the team wiki)
- Avoid !important outside utilities (see also the team wiki)
- Name classes by purpose not look (see also the team wiki)
- Keep z-index on a fixed scale (see also the team wiki)
- Use clamp() for fluid type (see also the team wiki)
- Avoid fixed heights on text containers (see also the team wiki)
- Test dark mode for every component (see also the team wiki)

## Testing policy (addendum)
- Name tests after behavior not methods (see also the team wiki)
- One logical assertion per test (see also the team wiki)
- Prefer fakes over mocks (see also the team wiki)
- Keep unit tests under 100ms (see also the team wiki)
- Use property tests for parsers (see also the team wiki)
- Snapshot only stable surfaces (see also the team wiki)
- Seed random generators in tests (see also the team wiki)
- Run flaky tests in quarantine (see also the team wiki)
- Measure coverage on changed lines (see also the team wiki)
- Test error paths explicitly (see also the team wiki)

## Security baseline (addendum)
- Pin dependency versions (see also the team wiki)
- Run SCA scans on every PR (see also the team wiki)
- Rotate credentials quarterly (see also the team wiki)
- Use parameterized queries only (see also the team wiki)
- Enable CSP on all pages (see also the team wiki)
- Hash passwords with argon2id (see also the team wiki)
- Set HttpOnly on session cookies (see also the team wiki)
- Validate redirects against allowlists (see also the team wiki)
- Encrypt PII at rest (see also the team wiki)
- Audit admin actions (see also the team wiki)

## Docs style (addendum)
- Start pages with a one-line summary (see also the team wiki)
- Use sentence case for headings (see also the team wiki)
- Keep paragraphs under four lines (see also the team wiki)
- Prefer tables for option lists (see also the team wiki)
- Link terms on first use (see also the team wiki)
- Show output for every example (see also the team wiki)
- Date-stamp architecture decisions (see also the team wiki)
- Avoid screenshots of text (see also the team wiki)
- Spell out acronyms once (see also the team wiki)
- Keep READMEs under 300 lines (see also the team wiki)

## Build & CI (addendum)
- Cache dependencies by lockfile hash (see also the team wiki)
- Fail builds on new warnings (see also the team wiki)
- Keep pipelines under ten minutes (see also the team wiki)
- Build artifacts once, promote many times (see also the team wiki)
- Pin CI runner images (see also the team wiki)
- Make every job retry-safe (see also the team wiki)
- Publish test reports as artifacts (see also the team wiki)
- Block merges on red main (see also the team wiki)
- Use matrix builds for runtimes (see also the team wiki)
- Notify only on state transitions (see also the team wiki)
