// Deployment check for Issue Concierge.
//
// Deterministic: no LLM, no network. Verifies that the compiled workflows can
// do what .github/issue-concierge/related-repos.md promises: for every
// related repository that names a secret, the issue worker may create issues
// there and the related-repo closer may comment, label and close there, with
// that secret. Reads the compiled .lock.yml of the issue worker and the text of
// the entry workflow, which holds the closer as a job, because they are what runs.
// It cannot tell whether the secret exists or what the token may do; that is a
// manual check (docs/deployment.md).
//
// It also prints notices, never failures, when the repository gives coding
// agents no guidance file (AGENTS.md or .github/copilot-instructions.md) and
// when it keeps no decision records (docs/decisions/, or decisions/ at the
// repository root when docs/ is generated).
//
// It warns, and never fails, about a line of .github/issue-concierge/settings.yml that the Concierge cannot use
// (an unknown setting, a value out of range): the default stays, so nothing stops, but the setting does not do what
// the file says. It warns, and never fails, about an issue template or form that assigns every new issue
// (`assignees:`): an issue assigned to a person is handled by that person and gets `no-auto-processing`.
//
// It prints a notice, never a warning or a failure, when a workflow file of the repository declares `pull_request_target`: in a public
// repository GitHub blocks that event unless an Actions event policy allows it, and the run ends `startup_failure`. The check has no
// network and no token, so it cannot see the policy or whether the repository is public: the notice says "if".
import fs from 'node:fs';
import { parseSettings, readSettingsText } from './issue-concierge-settings.mjs';
import { parseRelatedRepos } from './dependency-watch.mjs';
import { CONFIG_DIR, LEGACY_DIR, configPath, plannedMoves, readConfig } from './issue-concierge-paths.mjs';
import { PULL_REQUEST_TARGET, declaredEvents, policyDocsUrl } from './issue-concierge-triggers.mjs';

/** Warnings about the lines of a settings file that cannot be used; `null` when there is no file. */
export function checkSettings(text) {
  return text == null ? [] : parseSettings(text).problems;
}

/**
 * What to tell a repository whose own files are still in the old folder (`.github/agentic-workflows/`). `exists(path)` says
 * whether a file is there. A file only in the old folder is read from there until the update has moved it, so this is a
 * notice; a file in both folders is read from the new one and the old one is ignored, so that is a warning. Neither fails
 * the check in the 2.x releases. In the next major release, which stops reading the old folder, both become errors: a
 * scope.md or guard.md left in the old place would silently stop applying.
 */
export function checkLegacyFolder(exists) {
  const { moves, both } = plannedMoves(exists);
  const name = (m) => m.from.slice(LEGACY_DIR.length + 1);
  return {
    notices: moves.length
      ? [`${moves.map(name).join(', ')} ${moves.length === 1 ? 'is' : 'are'} still in ${LEGACY_DIR}/. The update moves ${moves.length === 1 ? 'it' : 'them'} to ${CONFIG_DIR}/; until then ${moves.length === 1 ? 'it is' : 'they are'} read from there.`]
      : [],
    warnings: both.map((m) => `${name(m)} is in both ${LEGACY_DIR}/ and ${CONFIG_DIR}/. The one in ${CONFIG_DIR}/ is used and the one in ${LEGACY_DIR}/ is ignored: delete it.`),
  };
}

/** Where GitHub reads issue templates and issue forms from. */
export const TEMPLATE_DIR = '.github/ISSUE_TEMPLATE';

/**
 * Warnings (never errors) about an issue template or form that assigns every issue it creates. GitHub assigns the issue when it is
 * created, an issue assigned to a person is handled by that person, and the Concierge gives such an issue `no-auto-processing`
 * (docs/decisions/0043), so no gate would start for those issues. `files`: { name: text } of the folder. A markdown template has
 * `assignees:` in its front matter, a form at the top of the file; an empty value (`''`, `[]`, nothing) assigns nobody.
 */
export function checkTemplates(files) {
  const warnings = [];
  for (const [name, text] of Object.entries(files || {})) {
    if (!/\.(md|ya?ml)$/i.test(name) || /^config\.ya?ml$/i.test(name)) continue;
    const head = /\.md$/i.test(name) ? String(text).match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? '' : String(text);
    const lines = head.split(/\r?\n/);
    const at = lines.findIndex((l) => /^assignees:/.test(l));
    if (at < 0) continue;
    const value = lines[at].replace(/^assignees:\s*/, '').replace(/\s+#.*$/, '').trim();
    const assigns = value ? !/^(\[\s*\]|''|"")$/.test(value) : /^\s*-\s*\S/.test(lines[at + 1] ?? '');
    if (assigns) {
      warnings.push(
        `${TEMPLATE_DIR}/${name} assigns every issue it creates (assignees:). An issue assigned to a person is handled by that person: the Concierge gives it no-auto-processing, so no gate starts for it. Remove the line unless that is what you want (a coding agent as the assignee does not count).`
      );
    }
  }
  return warnings;
}

/** Where GitHub reads workflows from. */
export const WORKFLOW_DIR = '.github/workflows';

/**
 * Notices (never warnings or errors) about workflow files that declare `pull_request_target`. `files`: { name: text } of the workflow
 * folder. Only the YAML files count, the files that run: a gh-aw definition (`.md`) runs as its `.lock.yml`, which is listed, so the
 * definition is not named twice. A file whose `on:` the reader does not read (a flow mapping, say) gets a notice of its own, because
 * it may declare the event. The notice is an "if": the check cannot see whether the repository is public or has a policy.
 */
export function checkPullRequestTarget(files) {
  const declaring = [];
  const unreadable = [];
  for (const name of Object.keys(files || {}).sort()) {
    if (!/\.ya?ml$/i.test(name)) continue;
    const events = declaredEvents(files[name], name);
    if (events === null) unreadable.push(`${WORKFLOW_DIR}/${name}`);
    else if (events.includes(PULL_REQUEST_TARGET)) declaring.push(`${WORKFLOW_DIR}/${name}`);
  }
  const notices = [];
  if (declaring.length) {
    notices.push(
      `${declaring.join(', ')} ${declaring.length === 1 ? 'declares' : 'declare'} ${PULL_REQUEST_TARGET}. If this repository is public, GitHub blocks that event unless an Actions event policy allows it: the run ends startup_failure and the workflow does nothing. A repository admin creates the policy (a private or internal repository needs none); what it has to say and how to check it: ${policyDocsUrl()}`
    );
  }
  if (unreadable.length) {
    notices.push(
      `The triggers of ${unreadable.join(', ')} could not be read, so ${unreadable.length === 1 ? 'it' : 'they'} may declare ${PULL_REQUEST_TARGET} (a public repository needs an Actions event policy for that event): ${policyDocsUrl()}`
    );
  }
  return notices;
}

/** Safe outputs a related repository must be reachable through, per compiled workflow. */
export const REQUIREMENTS = [{ file: 'issue-worker.lock.yml', outputs: ['create_issue'] }];

/**
 * The plain workflow that writes to a related repository with the environment the updater generates
 * (`CROSS_REPO` and `CROSS_REPO_TOKEN`, from the `# concierge:cross-repo-env` marker): the entry workflow, whose jobs `related-repo-closer`,
 * `route-back` and `spawn-work-items` carry the marker, and the updater writes the same lines into each.
 */
export const CLOSER = 'issue-concierge.yml';
// Both spellings. The delivered workflow keeps the older one until every deployment's updater reads both; a pull request that
// installed a closer with either line still in it came from an updater that does not know the marker.
const CLOSER_MARKERS = ['# issue-concierge:cross-repo-env', '# concierge:cross-repo-env'];

/** The files that tell coding agents how to work on the repository; either one is enough. */
export const GUIDANCE_FILES = ['AGENTS.md', '.github/copilot-instructions.md'];

/**
 * Notices (never errors) about optional files that make the harness work better.
 * `exists` answers whether a path, relative to the repository root, is a file.
 */
export function checkGuidance(exists) {
  if (GUIDANCE_FILES.some((f) => exists(f))) return [];
  return [
    'Coding agents get no repository guidance: neither AGENTS.md nor .github/copilot-instructions.md exists (template: shared/agents.md in the Issue Concierge repository; see docs/deployment.md)',
  ];
}

/**
 * Where a repository keeps its design decisions as records, in the order the gates look for the index:
 * docs/decisions/ first, then decisions/ at the repository root for a repository whose docs/ is generated
 * (docs/multi-phase-design.md, "Decision records").
 */
export const DECISIONS_DIRS = ['docs/decisions', 'decisions'];

/**
 * Notice (never an error) when the repository keeps no decision records.
 * `isDirectory` answers whether a path, relative to the repository root, is a directory.
 */
export function checkDecisions(isDirectory) {
  if (DECISIONS_DIRS.some((d) => isDirectory(d))) return [];
  return [
    'Design decisions are not preserved for contributors and agents: docs/decisions/ (or decisions/ at the repository root when docs/ is generated) does not exist (template: shared/decision-record.md in the Issue Concierge repository; see docs/deployment.md)',
  ];
}

/** The JSON that a compiled lock keeps as a quoted string in `NAME: "..."`, parsed; null when the line is absent or unreadable. */
function readLockJson(lockText, name) {
  const m = String(lockText || '').match(new RegExp(`${name}:\\s*("(?:\\\\.|[^"\\\\])*")`));
  if (!m) return null;
  try {
    return JSON.parse(JSON.parse(m[1]));
  } catch {
    return null;
  }
}

/** Extract the compiled safe-outputs configuration from a .lock.yml, or null. */
export function readSafeOutputsConfig(lockText) {
  return readLockJson(lockText, 'GH_AW_SAFE_OUTPUTS_CONFIG');
}

const HANDLER_CONFIG = 'GH_AW_SAFE_OUTPUTS_HANDLER_CONFIG';

/**
 * Extract the safe-output handler configuration from a .lock.yml, or null. The handlers are what run the safe outputs, and from
 * gh-aw v1.2 they are the only place that keeps a safe output's `github-token`, as `${{ secrets.NAME }}`; before v1.2 the
 * token was also in the safe-outputs configuration, as `${GH_AW_SECRET_NAME}`.
 */
export function readHandlerConfig(lockText) {
  return readLockJson(lockText, HANDLER_CONFIG);
}

/** Whether a .lock.yml has the handler configuration at all, readable or not. */
const hasHandlerConfig = (lockText) => new RegExp(`^\\s*${HANDLER_CONFIG}:`, 'm').test(String(lockText || ''));

/** The value of `NAME: value` in a workflow's text, or undefined. */
const envValue = (text, name) => text.match(new RegExp(`^\\s*${name}:\\s*(.+?)\\s*$`, 'm'))?.[1];

/**
 * Compare related-repos.md with the workflows that write to a related repository.
 * `locks` maps a file name (a compiled .lock.yml, or the closer's plain workflow) to its text
 * (missing files are absent).
 */
export function checkDeployment(relatedText, locks) {
  const errors = [];
  const warnings = [];
  const { related } = parseRelatedRepos(relatedText);
  const mentioned = new Set(related.map((r) => r.repo));
  const configs = {};
  const handlers = {}; // per lock: the handler configuration, or null when the lock has none (before gh-aw v1.2) or it is unreadable
  const unreadableHandlers = new Set();

  for (const { file } of REQUIREMENTS) {
    if (!(file in locks)) continue;
    configs[file] = readSafeOutputsConfig(locks[file]);
    if (!configs[file]) errors.push(`${file}: cannot read the compiled safe-outputs configuration; run gh aw compile`);
    handlers[file] = readHandlerConfig(locks[file]);
    if (!handlers[file] && hasHandlerConfig(locks[file])) {
      unreadableHandlers.add(file);
      errors.push(`${file}: cannot read the compiled safe-output handler configuration; run gh aw compile`);
    }
  }

  for (const rel of related) {
    if (!rel.secret) {
      warnings.push(
        `${rel.repo}: related-repos.md names no secret, so the issue worker cannot open issues there and the related-repo closer cannot update it`
      );
      continue;
    }
    if (!(CLOSER in locks)) {
      errors.push(`${CLOSER}: not found; ${rel.repo} needs it`);
    } else {
      const text = String(locks[CLOSER]);
      const leftover = CLOSER_MARKERS.find((m) => text.includes(m));
      if (leftover && envValue(text, 'CROSS_REPO') === undefined && envValue(text, 'CROSS_REPO_TOKEN') === undefined) {
        // The update that first installs the closer is made by the updater of the release before, which does not know
        // the marker yet. That is a state to finish, not a mistake: the next run of the updater writes the lines.
        warnings.push(
          `${CLOSER}: still has the ${leftover} marker, so CROSS_REPO and CROSS_REPO_TOKEN were not written: the updater that installed it predates the marker. Run the Concierge updater again (issue-concierge-updater.yml, with target set to the pinned release); until then the closer updates nothing in ${rel.repo}`
        );
      } else {
        if (envValue(text, 'CROSS_REPO') !== rel.repo) {
          errors.push(`${CLOSER}: CROSS_REPO is not ${rel.repo}, so the closer cannot update issues there; run the Concierge updater, which writes it from related-repos.md`);
        }
        if (envValue(text, 'CROSS_REPO_TOKEN') !== `\${{ secrets.${rel.secret} }}`) {
          errors.push(`${CLOSER}: CROSS_REPO_TOKEN does not use the secret ${rel.secret}; run the Concierge updater, which writes it from related-repos.md`);
        }
      }
    }
    for (const { file, outputs } of REQUIREMENTS) {
      if (!(file in locks)) {
        errors.push(`${file}: not found; ${rel.repo} needs it`);
        continue;
      }
      const config = configs[file];
      if (!config) continue;
      for (const output of outputs) {
        const out = config[output];
        const name = output.replace(/_/g, '-');
        if (!out) {
          errors.push(`${file}: safe output ${name} is not enabled, so it cannot act in ${rel.repo}`);
          continue;
        }
        if (!(out.allowed_repos || []).includes(rel.repo)) {
          errors.push(
            `${file}: ${name} does not allow ${rel.repo}; add allowed-repos: ["${rel.repo}"] and recompile (without it the safe output only targets this repository)`
          );
        }
        if (unreadableHandlers.has(file)) continue; // already reported: the token cannot be read
        // The token is where the handlers read it: their configuration when the lock has one (gh-aw v1.2 and later keep it nowhere
        // else), the safe-outputs configuration before that.
        const handler = handlers[file];
        const found = handler ? handler[output]?.['github-token'] : out['github-token'];
        const token = handler ? `\${{ secrets.${rel.secret} }}` : '${GH_AW_SECRET_' + rel.secret + '}';
        if (found !== token) {
          errors.push(
            `${file}: ${name} does not use the secret ${rel.secret}; set github-token: \${{ secrets.${rel.secret} }} and recompile`
          );
        }
      }
    }
  }

  for (const [file, config] of Object.entries(configs)) {
    for (const [output, out] of Object.entries(config || {})) {
      for (const repo of (out && out.allowed_repos) || []) {
        if (!mentioned.has(repo)) {
          warnings.push(`${file}: ${output.replace(/_/g, '-')} allows ${repo}, which related-repos.md does not list`);
        }
      }
    }
  }
  return { errors, warnings };
}

const isFile = (p) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

const isDirectory = (p) => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};

const listFiles = (p) => {
  try {
    return fs.readdirSync(p);
  } catch {
    return [];
  }
};

export function main(cwd = process.cwd()) {
  for (const notice of checkGuidance((f) => isFile(`${cwd}/${f}`))) console.log(`::notice::${notice}`);
  for (const notice of checkDecisions((d) => isDirectory(`${cwd}/${d}`))) console.log(`::notice::${notice}`);
  const readFile = (p) => (isFile(`${cwd}/${p}`) ? fs.readFileSync(`${cwd}/${p}`, 'utf8') : null);
  const workflows = Object.fromEntries(listFiles(`${cwd}/${WORKFLOW_DIR}`).map((name) => [name, readFile(`${WORKFLOW_DIR}/${name}`) ?? '']));
  for (const notice of checkPullRequestTarget(workflows)) console.log(`::notice::${notice}`);
  const legacy = checkLegacyFolder((p) => isFile(`${cwd}/${p}`));
  for (const notice of legacy.notices) console.log(`::notice::${notice}`);
  for (const warning of legacy.warnings) console.log(`::warning::${warning}`);
  for (const problem of checkSettings(readSettingsText(readFile))) console.log(`::warning::${problem}`);
  const templates = Object.fromEntries(listFiles(`${cwd}/${TEMPLATE_DIR}`).map((name) => [name, readFile(`${TEMPLATE_DIR}/${name}`) ?? '']));
  for (const warning of checkTemplates(templates)) console.log(`::warning::${warning}`);
  const related = readConfig('related-repos.md', readFile);
  if (related.value === null) {
    console.log(`No ${configPath('related-repos.md')}: nothing to check.`);
    return 0;
  }
  const locks = {};
  for (const file of [...REQUIREMENTS.map((r) => r.file), CLOSER]) {
    const p = `${cwd}/.github/workflows/${file}`;
    if (fs.existsSync(p)) locks[file] = fs.readFileSync(p, 'utf8');
  }
  const { errors, warnings } = checkDeployment(related.value, locks);
  for (const w of warnings) console.log(`::warning::${w}`);
  for (const e of errors) console.log(`::error::${e}`);
  console.log(`${errors.length} error(s), ${warnings.length} warning(s)`);
  return errors.length ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(main());
