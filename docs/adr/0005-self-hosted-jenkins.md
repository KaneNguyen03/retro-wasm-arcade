# 0005. Self-hosted Jenkins that polls GitHub and deploys main

- Status: Accepted; amended 2026-12-05 (pull requests are checked on GitHub Actions, below) and 2026-12-15 (a nightly fuzz on GitHub Actions, below)
- Date: 2026-11-27 (`00e9792`); commit statuses added in PR #20
- Source: `Jenkinsfile`, `docs/build-and-deploy.md` "CI/CD with Jenkins", `docs/project-notes.md`; inferred from the code where noted

## Context

The build needs Rust with the wasm target, Trunk, Node and a headless
Chromium for the browser check, which takes up to 30 minutes under software
rendering. The owner allows free services only, and the Cloudflare and GitHub
credentials must stay out of the repository.

## Decision

A self-hosted Jenkins runs the `Jenkinsfile`: it polls GitHub every five
minutes (no inbound webhook; Jenkins listens on localhost only), runs
`scripts/check.sh`'s steps, deploys `main` to Cloudflare Pages, checks the
live site serves the new wasm, and posts the result to GitHub as the commit
status `jenkins/retro-wasm-arcade`. Secrets are Jenkins credentials. Which
machine Jenkins runs on is not recorded in the repository.

## Consequences

- Pull requests were checked by the agents running `scripts/check.sh`; since
  2026-12-05 GitHub Actions does it (below). Jenkins is the gate on `main` and
  the only deploy path for the site. The Worker is
  deployed by the owner with `scripts/deploy-api.sh` until `DEPLOY_API=true`
  turns on the `Deploy API` stage.
- No secrets in GitHub. Until 2026-12-05 also no public CI service (inferred
  from the code: the repository had no GitHub Actions workflow).
- A five-minute polling delay before a merge is built.

## Amendment, 2026-12-05: pull requests on GitHub Actions

The owner decided that every pull request gets the full check on GitHub
Actions, free for a public repository. One shared machine running
`scripts/check.sh` for each pull request in turn took about 1.5 hours a
pull request, and its load made the browser step flaky (issue #47).

- `.github/workflows/check.yml` runs `scripts/check.sh` with every step on
  each pull request to `main` (and by hand, `workflow_dispatch`), and
  uploads `harness-out/` as the artifact `harness-out` for 7 days.
- No secrets: the workflow uses none, its token may only read the
  repository, and it runs on `pull_request` (never `pull_request_target`).
  Code in a pull request, a fork's included, can read the public repository
  and the caches of `main` (written only by a run started by hand there),
  and write only its own run's artifact and its own pull request's caches;
  the workflow does not deploy, publish, comment or push.
- What is pinned how: actions to a full commit SHA; Trunk by version and
  SHA-256 in the workflow; cargo-deny, gitleaks and Binaryen by version and
  SHA-256 in `scripts/install-security-tools.sh` and `scripts/wasm-opt.sh`;
  npm packages by `package-lock.json` and crates by `Cargo.lock`. Not pinned
  by checksum: Rust is rustup's `stable` channel, as on Jenkins (the
  repository pins no toolchain; rustup checks what it downloads against the
  channel manifest); Node.js is an exact version installed by
  `actions/setup-node`; Chromium is the build that the locked Playwright
  version names, downloaded by Playwright.
- Jenkins is unchanged: it builds `main`, is the gate there and the only
  deploy path. The workflow does not run on pushes to `main`.

## Amendment, 2026-12-15: the nightly fuzz on GitHub Actions

The owner asked for a squad of bots that tries to break the online card
games, run free on GitHub Actions (item 65; `docs/fuzz.md`).
`.github/workflows/fuzz-nightly.yml` runs the Rust and server fuzz every
night on `main`, and by hand.

It is held to the same rules as the PR check:
- triggers `schedule` and `workflow_dispatch` only;
- token `contents: read`;
- no secrets, and a checkout without credentials;
- actions pinned to a full commit;
- inputs only through `env`, checked as numbers;
- a 50-minute limit, with a limit of its own for each fuzz step.

It writes only its artifact of failures, its own cargo cache, and
setup-node's npm download cache (saved under `main`). It does not deploy,
publish, comment or push. It is not a gate: Jenkins still
gates and deploys `main`, and the PR check gates pull requests. A failed
night is read from its artifact and turned into a fixture.
