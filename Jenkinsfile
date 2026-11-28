// Lint, test, build, browser-check and deploy the arcade to Cloudflare Pages.
// Setup is described in README.md, "CI/CD with Jenkins".
pipeline {
  agent any

  options {
    disableConcurrentBuilds()
    // The browser check takes about 30 minutes under software rendering.
    timeout(time: 75, unit: 'MINUTES')
    buildDiscarder(logRotator(numToKeepStr: '20'))
  }

  // Poll GitHub every five minutes, so the job needs no webhook and Jenkins
  // can stay on localhost. Takes effect after the job's first run.
  triggers {
    pollSCM('H/5 * * * *')
  }

  environment {
    // Per-user tool locations of the account Jenkins runs as: rustup's
    // default (cargo, trunk) and ~/.local/bin (for example a Node.js tarball's
    // node and npx). Harmless when the tools are already on PATH.
    PATH = "${env.HOME}/.cargo/bin:${env.HOME}/.local/bin:${env.PATH}"
    CF_PAGES_PROJECT = 'neon-arcade'
  }

  stages {
    stage('Toolchain') {
      steps {
        sh '''
          set -eu
          rustup --version
          cargo --version
          rustup target list --installed | grep -qx wasm32-unknown-unknown || {
            echo "missing target: run 'rustup target add wasm32-unknown-unknown' on this agent" >&2
            exit 1
          }
          trunk --version
          node --version
          npx --version
        '''
      }
    }

    // The stages below are the steps of scripts/check.sh, the same command
    // people run before pushing. --skip-missing: a tool that is not on this
    // agent (clippy, Chromium) skips its checks with a message instead of
    // failing the build.
    stage('Lint') {
      steps {
        sh 'scripts/check.sh --only lint --skip-missing'
      }
    }

    // RustSec advisories, npm audit, lockfiles, script origins and gitleaks;
    // see scripts/security.sh. Its tools (cargo-deny, gitleaks) are installed
    // once per agent with scripts/install-security-tools.sh; until then those
    // checks print SKIPPED and the build goes on. A finding fails the build,
    // so nothing with a known high or critical advisory or a leaked secret
    // reaches Deploy. SECURITY_HISTORY=1: Jenkins builds main itself, where
    // a branch has no commits of its own, so the secret scan reads every
    // commit (a few seconds), and one added and later removed is found.
    stage('Security') {
      environment {
        SECURITY_HISTORY = '1'
      }
      steps {
        sh 'scripts/check.sh --only security --skip-missing'
      }
    }

    stage('Test') {
      steps {
        sh 'scripts/check.sh --only test'
      }
    }

    // The arcade server's TypeScript check and tests (server/; local
    // Miniflare, no Cloudflare account). Skips with a message without Node.
    stage('Server tests') {
      steps {
        sh 'scripts/check.sh --only server'
      }
    }

    stage('Build') {
      steps {
        sh 'scripts/check.sh --only build'
      }
    }

    // Menu and every game in headless Chromium; see tools/harness/README.md.
    // Needs Chromium for Playwright on the agent, installed once with
    //   (cd tools/harness && npm ci && npx playwright install chromium)
    // Until then this stage prints "browser SKIPPED" and the build goes on.
    stage('Browser check') {
      options {
        timeout(time: 50, unit: 'MINUTES')
      }
      steps {
        sh 'scripts/check.sh --only browser --skip-missing'
      }
      post {
        always {
          // The contact sheet: every screenshot of the run on one page.
          archiveArtifacts artifacts: 'harness-out/**', allowEmptyArchive: true
        }
      }
    }

    // The arcade against a local `wrangler dev` (online play, live ranking,
    // accounts, an unreachable server); see tools/harness/README.md.
    stage('Online check') {
      options {
        timeout(time: 30, unit: 'MINUTES')
      }
      steps {
        sh 'scripts/check.sh --only online --skip-missing'
      }
      post {
        always {
          archiveArtifacts artifacts: 'harness-out/online/**', allowEmptyArchive: true
        }
      }
    }

    stage('Deploy') {
      // BRANCH_NAME is set by multibranch jobs, GIT_BRANCH by plain Pipeline jobs.
      when {
        anyOf {
          branch 'main'
          expression { env.GIT_BRANCH == 'main' || env.GIT_BRANCH == 'origin/main' }
        }
      }
      environment {
        CLOUDFLARE_API_TOKEN = credentials('cloudflare-api-token')
        CLOUDFLARE_ACCOUNT_ID = credentials('cloudflare-account-id')
      }
      steps {
        // Runs: npx wrangler pages deploy dist --project-name neon-arcade --branch main
        sh 'scripts/deploy.sh --skip-build'
      }
    }

    // After a deploy, both production URLs must serve this build's wasm as
    // application/wasm. Read-only: a few GET requests.
    stage('Verify live') {
      when {
        anyOf {
          branch 'main'
          expression { env.GIT_BRANCH == 'main' || env.GIT_BRANCH == 'origin/main' }
        }
      }
      steps {
        sh 'scripts/check-live.sh --match-dist'
      }
    }

    // The arcade server (server/: a Worker and its D1 database), after the
    // site. OFF until the owner enables it: it runs only on main and only
    // when the job's environment has DEPLOY_API=true (Manage Jenkins, or the
    // job's configuration), which is set after the one-time provisioning in
    // docs/backend.md. Until then the stage is skipped and nothing about the
    // Worker is touched. The site does not depend on it: with no server, or
    // an unreachable one, the arcade keeps points on the device.
    stage('Deploy API') {
      when {
        allOf {
          anyOf {
            branch 'main'
            expression { env.GIT_BRANCH == 'main' || env.GIT_BRANCH == 'origin/main' }
          }
          environment name: 'DEPLOY_API', value: 'true'
        }
      }
      environment {
        // The same credentials as the Pages deploy; the token also needs
        // Workers Scripts: Edit and D1: Edit.
        CLOUDFLARE_API_TOKEN = credentials('cloudflare-api-token')
        CLOUDFLARE_ACCOUNT_ID = credentials('cloudflare-account-id')
      }
      steps {
        // Applies new D1 migrations, then publishes the Worker. Refuses to
        // run while server/wrangler.toml has the placeholder database id.
        sh 'scripts/deploy-api.sh'
      }
    }
  }
}
