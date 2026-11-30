# 0005. Self-hosted Jenkins that polls GitHub and deploys main

- Status: Accepted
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

- Pull requests are checked by the agents running `scripts/check.sh`; Jenkins
  is the gate on `main` and the only deploy path for the site. The Worker is
  deployed by the owner with `scripts/deploy-api.sh` until `DEPLOY_API=true`
  turns on the `Deploy API` stage.
- No public CI service and no secrets in GitHub (inferred from the code: the
  repository has no GitHub Actions workflow).
- A five-minute polling delay before a merge is built.
