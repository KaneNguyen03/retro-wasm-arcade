# Security

The arcade's security layer has two halves: automated checks that run on
every change, and an independent review for changes that can hurt players.
The owner decided that the online backend (`server/`, `docs/backend.md`)
must pass both before it goes live.

## The rule for pull requests

Every pull request that touches any of these needs an **independent security
review** with the skill `security-review`
(`.claude/skills/security-review/SKILL.md`), **in addition to** the usual
code review:

- `server/` (the Worker, its migrations, `wrangler.toml`);
- accounts, device keys, recovery codes, Google sign-in;
- points, run tickets, caps, the leaderboard;
- coins, the coin ledger, stakes and wagers, card tables that play for coins;
- the client side of these: `web/arcade_net.js`, `src/online.rs`, `src/points.rs`;
- `pages/choi/client/store.js`, the one file of the small games that keeps anything on the device: it shares
  the hub's origin, and so the storage that holds the player's device key;
- dependencies (`Cargo.toml`, any `package.json`), the `Jenkinsfile`,
  `.github/workflows/`, `scripts/deploy*.sh`, `.gitleaks.toml`, `deny.toml`.

"Independent" means someone other than the author: another agent session
started for the review alone, or a person. The reviewer posts the report on
the pull request. **A critical or high finding blocks the merge** until it is
fixed and the fix is reviewed again; medium and low findings may be merged
with a follow-up issue, which the report names.

## The automated half

`scripts/check.sh` runs `scripts/security.sh` as its `security` step. The
pull request check on GitHub Actions runs it on every pull request (no
secrets there; `docs/build-and-deploy.md`), and Jenkins runs that step
(stage `Security`) before anything is deployed:

| Check | Tool | Fails on |
| --- | --- | --- |
| Rust crates | `cargo deny check advisories` (RustSec database; `deny.toml`) | any advisory or yanked crate in `Cargo.lock` not listed in `deny.toml` with a reason |
| Node packages | `npm audit --omit=dev --audit-level=high` for every committed `package-lock.json` (`tools/harness`, `server/`, `pages/pho_nghe`, `pages/dac_nhiem`, `pages/choi`) | a high or critical advisory in production dependencies; dev-only advisories are printed |
| Lockfiles | git, grep | a `package.json` without its `package-lock.json`, no `Cargo.lock`, an npm lockfile that is not version 3, a `resolved` value outside `https://registry.npmjs.org/`, a `version` value that is a URL, a path or a git source, or a `.npmrc` that sets a registry. It reads the lockfiles as text and does not download or compare any package |
| Script origins | grep | a `<script>`/`<link>` in `web/` from another origin, or a host in `web/` code (outside comments) that is not one of the exact hosts listed in `scripts/security.sh`. No wildcards: when the Worker gets its address, that one host is added in a reviewed commit |
| Secrets | gitleaks (`.gitleaks.toml`) | a secret-looking string in the files git would commit, lockfiles included, or in the branch's commits since `origin/main`. With no branch commits (Jenkins builds `main` itself), or with `--history` / `SECURITY_HISTORY=1` (set in the Jenkinsfile), every commit of `HEAD` is scanned. Never other branches (Jenkins fetches them all as `origin/*`). A branch's own commits are scanned by its pull request's check when the PR targets `main`; a branch with no such PR is scanned only once it reaches `main` |

`scripts/guardrails.sh` (the lint step) also scans for secret-looking
strings with no extra tool: cloud and API keys, tokens, JSON Web Tokens and
private keys, arcade device keys, passwords in URLs, and files that hold
secrets by convention (`.env`, `.dev.vars`, `*.pem`, `*.key`).
`scripts/test-security.sh` and `scripts/test-guardrails.sh` plant fake
secrets, a script from a CDN, a missing lockfile and known vulnerable
packages in throwaway repositories and check they are caught.

The step needs the network (the advisory databases). When a tool is missing
it prints `SKIPPED` and why; `scripts/check.sh` then fails the step, or
reports it as skipped with `--skip-missing` (Jenkins until its agent has the
tools).

### Installing the tools

```sh
scripts/install-security-tools.sh          # cargo-deny and gitleaks into ~/.local/bin
scripts/install-security-tools.sh --print  # what is installed
```

Prebuilt release binaries at pinned versions (cargo-deny 0.22.2, gitleaks
8.30.1), each checked against a SHA-256 written in the script before it is
unpacked; no sudo, no compile. Linux x86_64 and arm64, macOS arm64.
`npm audit` comes with Node.js. On a Jenkins agent, run the script once as
the account Jenkins runs as (`~/.local/bin` is on the Jenkinsfile's PATH).
cargo-deny rather than cargo-audit: both read RustSec, but cargo-audit
publishes no checksums for its binaries.
`scripts/wasm-opt.sh` (the build's `post_build` hook) fetches Binaryen
version_123 the same way on the first build: a pinned SHA-256 per platform
(Linux x86_64 and arm64, macOS arm64 and x86_64), checked before it is
unpacked, and a cached copy is used only while its recorded checksum
equals the pinned one.

### Exceptions

- **An advisory with no fix** goes in `deny.toml` `ignore` with the reason it
  cannot be reached and a date to look again. Today: RUSTSEC-2025-0035,
  soundness issues in `macroquad` (the engine), no fixed version.
- **A test fixture that looks like a secret** gets `guardrails:allow` on
  its line, which both scanners honour. gitleaks also skips folders named
  `test/fixtures/` or `tests/fixtures/`; `scripts/guardrails.sh` does not,
  so a fixture there still needs the marker to pass the lint step.
- **Lockfiles are scanned.** gitleaks' built-in config skips every
  `Cargo.lock` and `package-lock.json` by name, so `scripts/security.sh`
  copies them in under other names for the tree scan and feeds their
  changes in history through `gitleaks stdin`. Only npm integrity hashes
  and Cargo checksums are exempt, by the exact shape of the line.
- **A real secret is never an exception.** If one reaches a commit, rotate
  it (it is public from the moment it is pushed), then remove it.

Every new exception is itself a finding the security review must accept.

## The device key and cross-site requests

The API trusts the device key alone, which the caller adds itself in the
body of a simple request, as the page sends it; an `Authorization` header is
not read (since plan 0.9b). It sets no cookie and reads none, and it never
grants access by address. That is why a form or a fetch from another site
cannot act for a player, and why the page's calls skip the CORS preflight
(`docs/backend.md`, "API").
Two rules keep it so, and a pull request that breaks either is a high
finding:

- no cookie, HTTP authentication or other credential the browser sends by
  itself, ever, on the API's origin;
- the Origin check stays the first thing `handle()` does, before routing,
  reading the body or touching D1 (`server/test/simple-requests.test.ts`).

## What this does not cover

The automated checks know nothing about logic: minting coins, replaying a
ticket, a missing rate limit or an `innerHTML` with a nickname are found by
the review and by the server's tests, not by a scanner. And scores from
games that run in the browser stay forgeable within the server's caps
(`docs/backend.md`, "What is and is not protected").
