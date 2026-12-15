export type CiProvider = 'github' | 'gitlab' | 'jenkins';
export interface CiTarget {
  kind: 'test' | 'suite';
  id: string;
  name: string;
}

/**
 * The shell that starts a run and waits for it. Only curl, sed and grep are needed, so it works in
 * any CI image. The idempotency key makes a re-run of the same CI job return the same run.
 */
function script(target: CiTarget, keyExpr: string): string[] {
  const start =
    target.kind === 'test' ? `/api/v1/tests/${target.id}/runs` : `/api/v1/suites/${target.id}/runs`;
  const poll = target.kind === 'test' ? '/api/v1/runs/' : '/api/v1/suite-runs/';
  return [
    `RESPONSE=$(curl -fsS -X POST "$FLOWTEST_URL${start}" \\`,
    `  -H "Authorization: Bearer $FLOWTEST_TOKEN" -H "Content-Type: application/json" \\`,
    `  -d "{\\"idempotencyKey\\":\\"${keyExpr}\\"}")`,
    `RUN_ID=$(echo "$RESPONSE" | sed -n 's/^{"id":"\\([^"]*\\)".*/\\1/p')`,
    `echo "Started: $FLOWTEST_URL/projects/${'$'}{FLOWTEST_PROJECT:-}/runs/$RUN_ID"`,
    `for i in $(seq 1 240); do`,
    `  RESPONSE=$(curl -fsS "$FLOWTEST_URL${poll}$RUN_ID" -H "Authorization: Bearer $FLOWTEST_TOKEN")`,
    `  STATUS=$(echo "$RESPONSE" | grep -o '"status":"[A-Z_]*"' | head -1 | cut -d'"' -f4)`,
    `  case "$STATUS" in QUEUED|RUNNING) sleep 5 ;; *) break ;; esac`,
    `done`,
    `echo "Result: $STATUS"`,
    `[ "$STATUS" = "PASSED" ]`,
  ];
}

const indent = (lines: string[], n: number) => lines.map((l) => ' '.repeat(n) + l).join('\n');

export function ciTemplate(provider: CiProvider, target: CiTarget, appUrl: string): string {
  const what = `${target.kind === 'test' ? 'test' : 'suite'} "${target.name}"`;
  if (provider === 'github')
    return `# .github/workflows/flowtest.yml
# Add a repository secret named FLOWTEST_TOKEN (Settings > Secrets and variables > Actions).
name: FlowTest
on:
  push:
    branches: [main]
  pull_request:
jobs:
  flowtest:
    runs-on: ubuntu-latest
    steps:
      - name: Run ${what}
        env:
          FLOWTEST_URL: ${appUrl}
          FLOWTEST_TOKEN: \${{ secrets.FLOWTEST_TOKEN }}
        run: |
${indent(script(target, '${GITHUB_SHA}-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}'), 10)}
`;
  if (provider === 'gitlab')
    return `# .gitlab-ci.yml
# Add a masked CI/CD variable named FLOWTEST_TOKEN (Settings > CI/CD > Variables).
flowtest:
  image: alpine:3
  variables:
    FLOWTEST_URL: ${appUrl}
  before_script:
    - apk add --no-cache curl bash
  script:
    - |
${indent(script(target, '${CI_COMMIT_SHA}-${CI_JOB_ID}'), 6)}
`;
  return `// Jenkinsfile
// Add a "Secret text" credential with the id flowtest-token (Manage Jenkins > Credentials).
pipeline {
  agent any
  environment {
    FLOWTEST_URL = '${appUrl}'
    FLOWTEST_TOKEN = credentials('flowtest-token')
  }
  stages {
    stage('FlowTest') {
      steps {
        sh '''#!/usr/bin/env bash
set -euo pipefail
${script(target, '${GIT_COMMIT}-${BUILD_ID}').join('\n')}
'''
      }
    }
  }
}
`;
}
