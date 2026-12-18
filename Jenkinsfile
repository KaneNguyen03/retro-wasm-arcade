// Lint, test, build, browser-check and deploy the arcade to Cloudflare Pages.
// Setup: docs/build-and-deploy.md, "CI/CD with Jenkins".

// Report the build to GitHub as a commit status on the commit it built
// (context "jenkins/retro-wasm-arcade"), so a failed build shows on the
// commit and anything listening for GitHub's CI events hears of it. No
// target_url: Jenkins listens on localhost only, a link would lead nowhere.
// The token is the password of the credential "github-kanenguyen03" (it
// needs commit statuses: write on the repository). It reaches curl on
// stdin, never in the URL, the arguments or the log. A post that fails,
// times out, is refused by GitHub or finds no credential prints one WARNING
// line and the build goes on. An abort is not caught (catchInterruptions:
// false): an aborted build must stop here, not carry on to Deploy.
// state is one of pending, success, failure, error: pass literals only, it
// goes into the JSON as it is.
def githubStatus(String state, String description) {
  // Only plain characters, so the JSON below needs no escaping.
  def text = description.replaceAll('[^A-Za-z0-9 .,:#()_-]', '')
  def body = '{"state":"' + state + '","context":"jenkins/retro-wasm-arcade","description":"' + text + '"}'
  catchError(buildResult: 'SUCCESS', stageResult: 'SUCCESS', catchInterruptions: false, message: 'GitHub commit status not posted') {
    withCredentials([usernamePassword(credentialsId: 'github-kanenguyen03',
                                      usernameVariable: 'GH_USER', passwordVariable: 'GH_TOKEN')]) {
      withEnv(["GH_STATUS_BODY=${body}"]) {
        sh label: "GitHub commit status: ${state}", script: '''
          set +x
          set +e
          sha="${GIT_COMMIT:-}"
          case "$sha" in *[!0-9a-f]*) sha= ;; esac
          if [ "${#sha}" -ne 40 ]; then
            echo "GitHub commit status: skipped, GIT_COMMIT is not a commit id"
            exit 0
          fi
          code=$(curl --silent --show-error --config - --max-time 15 \
            --output /dev/null --write-out '%{http_code}' \
            --request POST \
            --header 'Accept: application/vnd.github+json' \
            --header 'Content-Type: application/json' \
            --data "$GH_STATUS_BODY" \
            "https://api.github.com/repos/KaneNguyen03/retro-wasm-arcade/statuses/$sha" <<EOF
header = "Authorization: Bearer $GH_TOKEN"
EOF
          )
          rc=$?
          case "$rc:$code" in
            0:2[0-9][0-9]) echo "GitHub commit status: posted (HTTP $code)" ;;
            *) echo "WARNING: GitHub commit status NOT posted (HTTP $code, curl exit $rc): check the token of credential github-kanenguyen03" ;;
          esac
          exit 0
        '''
      }
    }
  }
}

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
        script {
          env.CI_STAGE = env.STAGE_NAME
          githubStatus('pending', "Build #${env.BUILD_NUMBER} is running")
        }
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
        script { env.CI_STAGE = env.STAGE_NAME }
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
    // commit of main (a few seconds; not the other branches fetched as
    // origin/*), and one added and later removed is found.
    stage('Security') {
      environment {
        SECURITY_HISTORY = '1'
      }
      steps {
        script { env.CI_STAGE = env.STAGE_NAME }
        sh 'scripts/check.sh --only security --skip-missing'
      }
    }

    stage('Test') {
      steps {
        script { env.CI_STAGE = env.STAGE_NAME }
        sh 'scripts/check.sh --only test'
      }
    }

    // The arcade server's TypeScript check and tests (server/; local
    // Miniflare, no Cloudflare account). Skips with a message without Node.
    stage('Server tests') {
      steps {
        script { env.CI_STAGE = env.STAGE_NAME }
        sh 'scripts/check.sh --only server'
      }
    }

    stage('Build') {
      steps {
        script { env.CI_STAGE = env.STAGE_NAME }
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
        script { env.CI_STAGE = env.STAGE_NAME }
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
        script { env.CI_STAGE = env.STAGE_NAME }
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
        script { env.CI_STAGE = env.STAGE_NAME }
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
        script { env.CI_STAGE = env.STAGE_NAME }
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
        script { env.CI_STAGE = env.STAGE_NAME }
        // Applies new D1 migrations, then publishes the Worker; the script
        // refuses to run without the database id. Bound here and not in
        // `environment`, so a job with DEPLOY_API off needs no such credential.
        withCredentials([string(credentialsId: 'd1-database-id', variable: 'D1_DATABASE_ID')]) {
          sh 'scripts/deploy-api.sh'
        }
      }
    }
  }

  // The result, on the commit that was built. CI_STAGE is the last stage that
  // started (each stage sets it first), so on a failure it names the stage.
  post {
    always {
      script {
        def result = currentBuild.currentResult
        if (result == 'SUCCESS') {
          githubStatus('success', "Build #${env.BUILD_NUMBER} passed")
        } else {
          // Stopped rather than broken (aborted, timed out) is GitHub's "error".
          def state = (result == 'ABORTED' || result == 'NOT_BUILT') ? 'error' : 'failure'
          def where = env.CI_STAGE ? " in stage ${env.CI_STAGE}" : ''
          githubStatus(state, "Build #${env.BUILD_NUMBER} ${result.toLowerCase()}${where}")
        }
      }
    }
  }
}
