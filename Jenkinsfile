// Build, test and deploy the arcade to Cloudflare Pages.
// Setup is described in README.md, "CI/CD with Jenkins".
pipeline {
  agent any

  options {
    disableConcurrentBuilds()
    timeout(time: 30, unit: 'MINUTES')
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

    stage('Test') {
      steps {
        sh 'cargo test'
        // deploy.sh against a fake wrangler: no network, nothing is deployed.
        sh 'scripts/test-deploy.sh'
      }
    }

    stage('Build') {
      steps {
        sh 'trunk build --release'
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
  }
}
