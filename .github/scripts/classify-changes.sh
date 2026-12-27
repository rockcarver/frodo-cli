#!/usr/bin/env bash
#
# Classifies a pull request by the files it changes. Reads one file name per
# line on stdin (a renamed file contributes its new and its previous name) and
# prints two lines:
#
#   code=<true|false>      the long test matrix is needed
#   guidance=<true|false>  the fast `guidance` job is needed instead
#
# Called by the `Detect code changes` job in .github/workflows/pipeline.yml,
# which reads this file from the pull request's BASE commit, so a pull request
# never picks the rules that judge it. Rules: docs/PIPELINE.md, "Detect code
# changes", and the records 0012 and 0016 in
# https://github.com/rockcarver/frodo/tree/main/docs/decisions.
#
# Fail safe: the answer is code=true unless the input is a complete list in
# which EVERY file is on the non-code list below. An empty list, or one that
# may have been cut short (LIMIT lines or more), counts as code. A failure of
# this script is treated as code by the caller too.
#
# guidance=true only comes with code=false: when code=true the Test job runs
# the guidance tests as well.

set -eu

LIMIT=3000

# Files that cannot change what the test jobs build or test.
NON_CODE='^(docs/|[^/]+\.md$|LICENSE$|\.claude/(skills|rules)/|\.github/(ISSUE_TEMPLATE/|(PULL_REQUEST_TEMPLATE|pull_request_template)(/|\.md$)|issue-concierge/|aw/|instructions/|record-keeper/|record-keeper\.yml$|scripts/|workflows/[^/]+\.(ya?ml|md)$|issue-concierge\.yml$|CODEOWNERS$|dependabot\.yml$|copilot-instructions\.md$))'

# Files on that list that still count as code. The pipeline and this
# classifier decide what judges a pull request. MIGRATION.md and three guides
# in docs/ are read by tests of the Test job (list in docs/PIPELINE.md), so a
# pull request that changes one of them must run those tests. The guidance job
# runs without a build and cannot stand in for them. .github/README.md is read
# by test/unit/SecurityWorkflowHelp.test.js too; it is code already, because
# NON_CODE matches Markdown files of the root only.
ALWAYS_CODE='^(\.github/(workflows/pipeline\.yml$|scripts/classify-changes)|MIGRATION\.md$|docs/(BROWSER_LOGIN|ESV_PLACEHOLDER_RECOVERY|SECURITY_WORKFLOW)\.md$)'

# Files that a guidance test reads or checks (see
# tools/run-guidance-tests.mjs for the tests): decision records, the agent
# entry points, the contributor guide, skills and instruction files, the rule
# files of Claude Code that are generated from the instruction files
# (test/unit/ClaudeRules.test.js), the Record Keeper kit and its settings
# (test/unit/DecisionRecords.test.js runs the kit's validate), and the
# Dependabot policy (dependabot.yml and the workflow that calls the shared
# action, both read by test/unit/DependabotPolicy.test.js). The policy itself is
# decided by gearsnlevers/dependabot-auto-merge-action, pinned in that workflow;
# its code and tests are not in this repository.
GUIDANCE='^(docs/decisions/|AGENTS\.md$|CLAUDE\.md$|docs/CONTRIBUTE\.md$|\.claude/(skills|rules)/|\.github/(instructions/|record-keeper/|dependabot\.yml$|workflows/dependabot-auto-merge\.yml$))'

files=$(sed '/^[[:space:]]*$/d')
count=$(grep -c . <<<"${files}" || true)

if [ "${count}" -eq 0 ] || [ "${count}" -ge "${LIMIT}" ]; then
  printf 'code=true\nguidance=false\n'
  exit 0
fi

if grep -Eqv "${NON_CODE}" <<<"${files}" || grep -Eq "${ALWAYS_CODE}" <<<"${files}"; then
  printf 'code=true\nguidance=false\n'
elif grep -Eq "${GUIDANCE}" <<<"${files}"; then
  printf 'code=false\nguidance=true\n'
else
  printf 'code=false\nguidance=false\n'
fi
