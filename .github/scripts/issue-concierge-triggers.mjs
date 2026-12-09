// Which events a workflow file declares, and where the Concierge explains GitHub's policy for `pull_request_target`.
//
// GitHub blocks `pull_request_target` in a public repository that has no Actions event policy that allows it, so a
// deployment has to know which of its workflow files declare that event: the updater names them in its pull request, and the
// deployment check names them in a notice. Both read the same text, and neither may be fooled by a comment or a string
// that happens to say `pull_request_target` (the `if:` of the dependency watch does, and so does a comment in its `on:`).
//
// No network, no YAML library. `declaredEvents` reads the one subset of YAML that the `on:` of a workflow uses, and returns
// `null` for a shape it does not understand instead of guessing, so that a caller can say "could not read" and never "does not
// declare it". The Concierge's own files are all readable: a test reads every one of them.
//
// Install: scripts/issue-concierge-updater.mjs, check-deployment.mjs and status-issue.mjs import it, so it is delivered with them.

/** The event GitHub restricts by default in a public repository. */
export const PULL_REQUEST_TARGET = 'pull_request_target';

/** The heading of the section of docs/deployment.md that says what to do. The links below end in its anchor. */
export const POLICY_HEADING = 'Actions event policy for public repositories';

/** GitHub's anchor of a heading: lower case, punctuation gone, spaces as hyphens. */
export const anchorOf = (heading) => heading.toLowerCase().replace(/[^\w\s-]/g, '').trim().replace(/\s/g, '-');

/** Where a maintainer reads what to do. `ref` is a branch or a release tag of the Concierge's repository, `source` its owner/name. */
export const policyDocsUrl = (ref = 'main', source = 'gearsnlevers/issue-concierge') =>
  `https://github.com/${source}/blob/${ref}/docs/deployment.md#${anchorOf(POLICY_HEADING)}`;

const NAME = /^[A-Za-z_][\w-]*$/;
const KEY = /^ *(?:(["'])([A-Za-z_][\w-]*)\1|([A-Za-z_][\w-]*)) *:(?:\s|$)/;
const ON = /^(?:on|"on"|'on') *:(.*)$/;
const blank = (line) => /^\s*(?:#.*)?$/.test(line);

/** A plain or quoted scalar on one line, without its comment: the event name it holds, or null. */
function name(text) {
  const quoted = /^(["'])([^"']*)\1\s*(?:#.*)?$/.exec(text);
  const value = quoted ? quoted[2] : text.replace(/\s+#.*$/, '').trim();
  return NAME.test(value) ? value : null;
}

/** The lines of the YAML: the file itself, or the frontmatter of a definition. null when the frontmatter never ends. */
function yamlLines(text, markdown) {
  const lines = String(text ?? '').replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  if (!markdown) return lines;
  if (lines[0].trimEnd() !== '---') return [];
  const end = lines.findIndex((line, i) => i > 0 && /^(?:---|\.\.\.)\s*$/.test(line));
  return end < 0 ? null : lines.slice(1, end);
}

/**
 * The keys under `on:` of a workflow, in order and without repeats: the events it declares (and, in a gh-aw definition, the options
 * of gh-aw that sit beside them, which no caller asks for). `file` decides the form: a name that ends in `.md` is a definition, whose
 * `on:` is in its frontmatter; any other is plain workflow YAML. An empty list means the file declares nothing. `null` means the
 * `on:` is written in a way this reader does not read (a flow mapping, a list over several lines in brackets, an alias, a tab):
 * it was not understood, which is not the same as "no event".
 *
 * Only the top-level `on:` counts. Inside it, only the keys at the indentation of the first one are events: a deeper line is a filter
 * or an input, a comment is a comment, and a string anywhere else in the file (an `if:`, a `run:`, a description) is never looked at.
 */
export function declaredEvents(text, file = '') {
  const lines = yamlLines(text, /\.md$/i.test(file));
  if (lines === null) return null;
  const at = lines.findIndex((line) => ON.test(line));
  if (at < 0) return [];
  const rest = ON.exec(lines[at])[1].trim();
  const events = [];
  const add = (event) => {
    if (!events.includes(event)) events.push(event);
  };

  if (rest && !rest.startsWith('#')) {
    // `on: push`, `on: "push"` or `on: [push, pull_request_target]`, all on the line of the key.
    if (rest.startsWith('[')) {
      const inner = /^\[([^\][{}]*)\]\s*(?:#.*)?$/.exec(rest);
      if (!inner) return null;
      for (const item of inner[1].split(',')) {
        if (!item.trim()) continue;
        const event = name(item.trim());
        if (event === null) return null;
        add(event);
      }
      return events;
    }
    const event = name(rest);
    return event === null ? null : [event];
  }

  // A block: the lines after the key that are indented, blank or comments (and, for a list, dashes at the margin).
  const block = [];
  const sequenceAtMargin = (line) => /^-(?:\s|$)/.test(line);
  const first = lines.slice(at + 1).find((line) => !blank(line));
  const margin = first !== undefined && sequenceAtMargin(first);
  for (let i = at + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (blank(line)) continue;
    if (/^\S/.test(line) && !(margin && sequenceAtMargin(line))) break;
    block.push(line);
  }
  if (block.length === 0) return [];

  const indent = block[0].search(/\S/);
  if (/^-(?:\s|$)/.test(block[0].trim())) {
    for (const line of block) {
      const here = line.search(/\S/);
      if (here > indent) return null;
      const item = /^ *-\s+(.*)$/.exec(line);
      const event = item ? name(item[1].trim()) : null;
      if (here < indent || event === null) return null;
      add(event);
    }
    return events;
  }
  for (const line of block) {
    const here = line.search(/\S/);
    if (here < indent) return null;
    if (here > indent) continue;
    const key = KEY.exec(line);
    if (!key) return null;
    add(key[2] ?? key[3]);
  }
  return events;
}

/** True when the file declares `pull_request_target`; null when its `on:` could not be read. */
export function declaresPullRequestTarget(text, file = '') {
  const events = declaredEvents(text, file);
  return events === null ? null : events.includes(PULL_REQUEST_TARGET);
}
