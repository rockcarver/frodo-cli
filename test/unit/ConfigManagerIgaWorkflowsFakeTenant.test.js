import { defineTypeTable } from '../utils/ConfigTypeTable.js';

/**
 * `config pull iga-workflows` and `config push iga-workflows`, driven as the real CLI of this checkout against a fake tenant (the
 * table runner is `test/utils/ConfigTypeTable.js`). `world` is the list of the workflows of the tenant (FAKE_AM_IGA_WORKFLOWS_FILE
 * of `test/utils/FakeAm.mjs`; `test/utils/FakeAmAuthzIga.mjs` takes the writes); a row without `world` is a tenant without IGA.
 *
 * The rows were first recorded on the CLI's own code, and the pull request that moved `iga-workflows` onto the library's file-set
 * functions of the workflows (`pullIgaWorkflowsConfig`, `pushIgaWorkflowsConfig`) recorded again the rows that changed. A comment
 * `changed with the library` says what a row did before and does now; the requests, the bodies and the files of a row without one
 * are the same, byte for byte, and its printed text moved only where the library says a thing in its own words. All names are
 * sample data.
 */

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

/** A version of a workflow as the tenant lists it, with its steps. */
const flow = (name, more = {}) => ({
  id: name,
  name,
  status: 'published',
  mutable: true,
  steps: [],
  ...more,
});
/** A script task and an approval task, as a workflow holds them. */
const scriptStep = (name, script) => ({
  name,
  displayName: 'Check',
  type: 'scriptTask',
  scriptTask: { script },
});
const approvalStep = (name) => ({
  name,
  displayName: 'Approve',
  type: 'approvalTask',
  approvalTask: { actors: [] },
});

/** The files of the tree of a push: a workflow (without its steps), a step and its script. */
const flowFile = (folder, content) => ({
  [`iga/workflows/${folder}/${folder}.json`]:
    typeof content === 'string' ? content : json(content),
});
const stepFile = (folder, step, content) => ({
  [`iga/workflows/${folder}/steps/${step}/${step}.json`]: json(content),
});
const scriptFile = (folder, step, text) => ({
  [`iga/workflows/${folder}/steps/${step}/${step}.js`]: text,
});
/** The file of a workflow as a pull writes it. */
const header = (name, more = {}) => ({
  id: name,
  name,
  status: 'published',
  mutable: true,
  ...more,
});
/** A script step as a pull writes it, with a reference to its file. */
const referencing = (name, file = `Check - ${name}.js`) => ({
  ...scriptStep(name, undefined),
  scriptTask: { script: { file } },
});
/** A workflow with one script step, ready to push. */
const scripted = (name, script = 'logger.info("zion");', more = {}) => ({
  ...flowFile(name, header(name, more)),
  ...stepFile(name, 'Check - s1', referencing('s1')),
  ...scriptFile(name, 'Check - s1', script),
});

const SCENARIOS = [];
const add = (...scenarios) => SCENARIOS.push(...scenarios);

// --- pull: iga/workflows/<name>/<name>.json and steps/<display name> - <step name>/<same>.{json,js}
add(
  {
    id: 'iga pull: one list request, a folder for each mutable workflow and step, a script in a .js file, _rev kept and the modified properties not',
    args: ['pull', 'iga-workflows'],
    world: [
      flow('zion-grant', {
        _rev: 3,
        lastModifiedBy: 'zion-service-account',
        lastModifiedDate: '2025-01-15T10:30:00.000Z',
        steps: [scriptStep('s1', 'logger.info("zion");'), approvalStep('a1')],
      }),
      flow('matrix-old', { mutable: false }),
    ],
  },
  {
    id: 'iga pull: --include-immutable writes a read only workflow',
    args: ['pull', 'iga-workflows', '--include-immutable'],
    world: [flow('matrix-old', { mutable: false })],
  },
  {
    // changed with the library: the published version is written whatever the order, and the draft is a notice (the later entry of the list overwrote the files without a word)
    id: 'iga pull: of a published and a draft version of one id the published one is written, whatever their order and names, and the draft is a notice',
    args: ['pull', 'iga-workflows'],
    world: [
      flow('zion-grant', { description: 'published' }),
      flow('zion-grant', { status: 'draft', description: 'draft' }),
      flow('matrix-remove'),
      flow('matrix-next', { id: 'matrix-remove', status: 'draft' }),
    ],
  },
  {
    id: 'iga pull: -i writes the workflow of that id only',
    args: ['pull', 'iga-workflows', '-i', 'wf-2'],
    world: [flow('zion-grant', { id: 'wf-1' }), flow('matrix', { id: 'wf-2' })],
  },
  {
    id: 'iga pull: -n, also written --name, writes the workflow of that name only',
    args: ['pull', 'iga-workflows', '--name', 'matrix'],
    world: [flow('zion-grant'), flow('matrix')],
  },
  {
    id: 'iga pull: -n of a name that no workflow has is not found and fails',
    args: ['pull', 'iga-workflows', '-n', 'nobody'],
    world: [flow('zion-grant')],
  },
  {
    id: 'iga pull: -i of a read only workflow without --include-immutable is not found and fails',
    args: ['pull', 'iga-workflows', '-i', 'matrix-old'],
    world: [flow('matrix-old', { mutable: false })],
  },
  {
    // changed with the library: the name is compared with the version that is written, the published one, so it is not found (the draft was written)
    id: 'iga pull: -n of the name that only the draft of a workflow has is not found and fails',
    args: ['pull', 'iga-workflows', '-n', 'zion-next'],
    world: [
      flow('zion-grant'),
      flow('zion-next', { id: 'zion-grant', status: 'draft' }),
    ],
  },
  {
    id: 'iga pull: a tenant with only read only workflows says that there is nothing to export and succeeds',
    args: ['pull', 'iga-workflows'],
    world: [flow('matrix-old', { mutable: false })],
  },
  {
    // changed with the library: a workflow without steps is written (it failed), one without a name is refused (it was written as undefined)
    id: 'iga pull: a workflow without a list of steps is written, one without a name is refused',
    args: ['pull', 'iga-workflows'],
    world: [
      flow('zion-bare', { steps: undefined }),
      flow('nameless', { name: undefined }),
    ],
  },
  {
    // the words of the refusal of .. are the library's
    id: 'iga pull: a slash, a colon or a line break in a name is encoded in the folder name, the name .. fails its workflow',
    args: ['pull', 'iga-workflows'],
    world: ['..', 'a/b', 'C:zion', 'two\nlines'].map((name, at) =>
      flow(name, { id: `wf-${at}` })
    ),
  },
  {
    // changed with the library: the id that sorts first keeps the folder, here wf-1 (the later one of the list failed)
    id: 'iga pull: of two names that differ only in case the one whose id sorts first is written and the other fails; --allow-failures exits 0',
    args: ['pull', 'iga-workflows', '--allow-failures'],
    world: [flow('Zion', { id: 'wf-2' }), flow('zion', { id: 'wf-1' })],
  },
  {
    // changed with the library: such a workflow is refused and none of its files is written (the later step replaced the first without a word)
    id: 'iga pull: a workflow with two steps of one folder name is refused and none of its files is written',
    args: ['pull', 'iga-workflows'],
    world: [
      flow('zion-grant', {
        steps: [
          { ...approvalStep('a1'), description: 'first' },
          { ...approvalStep('a1'), description: 'second' },
        ],
      }),
    ],
  },
  {
    // changed with the library: an id that is not one name of a request path is refused, and the JSON files write ${ as \${ (a script stays as it is)
    id: 'iga pull: an id with a path or a query is refused, and ${ is escaped in a JSON file and left as it is in a script',
    args: ['pull', 'iga-workflows'],
    world: [
      flow('slash', { id: 'a/b' }),
      flow('query', { id: 'x?y' }),
      flow('script', {
        description: '${HOST}',
        steps: [scriptStep('s1', 'var h = "${HOST}";')],
      }),
    ],
  },
  {
    // the words are the library's
    id: 'iga pull: a list that cannot be read fails and writes nothing, also with --allow-failures',
    args: ['pull', 'iga-workflows', '--allow-failures'],
    world: [flow('zion-grant')],
    fake: {
      failRequests: [{ method: 'GET', path: '/iga/governance/workflow' }],
    },
  },
  {
    // the command keeps its own refusal
    id: 'iga pull: a tenant without IGA is refused before any request for workflows',
    args: ['pull', 'iga-workflows'],
  },
  {
    id: 'iga pull: a ForgeOps tenant is refused',
    args: ['pull', 'iga-workflows'],
    deploy: 'forgeops',
    world: [],
  },
  {
    id: 'iga pull: a login that fails fails the command before any request',
    args: ['pull', 'iga-workflows'],
    world: [],
    fake: { failRequests: [{ method: 'POST', path: '/oauth2/access_token' }] },
  }
);

// --- push: published is POST ?_action=publish, --draft is PUT
add(
  {
    // the words for the read only workflow are the library's
    id: 'iga push: each mutable workflow is published in the order of the folders, its steps and scripts put back, the status of the file not used',
    args: ['push', 'iga-workflows'],
    world: [],
    files: {
      ...scripted('a-grant', 'logger.info("zion");\n', { status: 'draft' }),
      ...stepFile('a-grant', 'Approve - a1', approvalStep('a1')),
      ...flowFile('b-bare', header('b-bare')),
      ...flowFile('c-old', header('c-old', { mutable: false })),
      'iga/workflows/notes.txt': 'not a workflow',
    },
  },
  {
    id: 'iga push --draft: each workflow is put as a draft',
    args: ['push', 'iga-workflows', '--draft'],
    world: [],
    files: flowFile('zion-grant', header('zion-grant')),
  },
  {
    // changed with the library: the broken folder of another workflow is left alone and the command succeeds (it failed)
    id: 'iga push: -i pushes the workflow of that id, and a broken file of another workflow is left alone with a warning',
    args: ['push', 'iga-workflows', '-i', 'wf-2'],
    world: [],
    files: {
      ...flowFile('broken', '{ not json'),
      ...flowFile('matrix', header('matrix', { id: 'wf-2' })),
    },
  },
  {
    id: 'iga push: -n, also written --name, pushes the workflow of that name only',
    args: ['push', 'iga-workflows', '--name', 'matrix'],
    world: [],
    files: {
      ...flowFile('zion-grant', header('zion-grant')),
      ...flowFile('matrix', header('matrix')),
    },
  },
  {
    // the words of the skip are the library's
    id: 'iga push: -i of a read only workflow skips it and the command succeeds',
    args: ['push', 'iga-workflows', '-i', 'c-old'],
    world: [],
    files: flowFile('c-old', header('c-old', { mutable: false })),
  },
  {
    id: 'iga push: -i that no file holds fails',
    args: ['push', 'iga-workflows', '-i', 'nobody'],
    world: [],
    files: flowFile('zion-grant', header('zion-grant')),
  },
  {
    id: 'iga push: -n that no file holds fails',
    args: ['push', 'iga-workflows', '-n', 'nobody'],
    world: [],
    files: flowFile('zion-grant', header('zion-grant')),
  },
  {
    // the command keeps its own message
    id: 'iga push: without a folder iga/workflows the command fails',
    args: ['push', 'iga-workflows'],
    world: [],
  },
  {
    id: 'iga push: an empty folder iga/workflows has nothing to import and the command succeeds',
    args: ['push', 'iga-workflows'],
    world: [],
    dirs: ['iga/workflows'],
  },
  {
    // changed with the library: the workflow fails and nothing is sent for it (the reference was published in the place of the script)
    id: 'iga push: a script file that is missing fails its workflow and nothing is sent for it',
    args: ['push', 'iga-workflows'],
    world: [],
    files: {
      ...flowFile('zion-grant', header('zion-grant')),
      ...stepFile('zion-grant', 'Check - s1', referencing('s1')),
    },
  },
  {
    id: 'iga push: a script reference that leaves the folder of its step fails the workflow and nothing is sent',
    args: ['push', 'iga-workflows'],
    world: [],
    files: {
      ...flowFile('zion-grant', header('zion-grant')),
      ...stepFile(
        'zion-grant',
        'Check - s1',
        referencing('s1', '../../zion-grant.json')
      ),
    },
  },
  {
    id: 'iga push: a workflow file that is missing or not JSON and a placeholder without a value fail their workflows, the other one is published',
    args: ['push', 'iga-workflows'],
    world: [],
    dirs: ['iga/workflows/a-empty'],
    files: {
      ...flowFile('b-broken', '{ not json'),
      ...flowFile(
        'c-value',
        header('c-value', { description: '${NOBODY_HOST}' })
      ),
      ...flowFile('d-ok', header('d-ok')),
    },
  },
  {
    id: 'iga push: a publish that fails does not stop the other one; --allow-failures exits 0',
    args: ['push', 'iga-workflows', '--allow-failures'],
    world: [],
    files: {
      ...flowFile('a-grant', header('a-grant')),
      ...flowFile('b-grant', header('b-grant')),
    },
    fake: {
      failRequests: [
        { method: 'POST', path: '/iga/governance/workflow', nth: 1 },
      ],
    },
  },
  {
    id: 'iga push: placeholders of the JSON files are filled from -E and the environment of the process, a script is sent as it is',
    args: ['push', 'iga-workflows', '-E', 'ONE=from-option'],
    env: { TWO: 'from-process' },
    world: [],
    files: scripted('zion-grant', 'var h = "${ONE}";', {
      description: '${ONE} ${TWO}',
    }),
  },
  {
    // changed with the library: an id that is not one name of a request path, or no id, fails the workflow before any request
    id: 'iga push --draft: an id with a slash or a ?, the id .. and a file without an id each fail before any request',
    args: ['push', 'iga-workflows', '--draft'],
    world: [],
    files: {
      ...flowFile('a', header('a', { id: 'a/b' })),
      ...flowFile('b', header('b', { id: 'x?y' })),
      ...flowFile('c', header('c', { id: '..' })),
      ...flowFile('d', header('d', { id: undefined })),
    },
  },
  {
    // changed with the library: as the row before: refused before any request (it was published)
    id: 'iga push: a published workflow with a slash or .. in its id is refused before any request',
    args: ['push', 'iga-workflows'],
    world: [],
    files: {
      ...flowFile('a', header('a', { id: 'a/b' })),
      ...flowFile('c', header('c', { id: '..' })),
    },
  },
  {
    // changed with the library: the later folder of one id fails (all three were published). Changed again with frodo-lib
    // 5.0.0-90: a placeholder makes the id of a workflow (from the move to that version it failed the workflow)
    id: 'iga push: of two folders with one id the later one fails, and a placeholder makes an id',
    args: ['push', 'iga-workflows', '-E', 'WF_ID=from-option'],
    world: [],
    files: {
      ...flowFile('a', header('a', { id: 'wf-1' })),
      ...flowFile('b', header('b', { id: 'wf-1' })),
      ...flowFile('c', header('c', { id: '${WF_ID}' })),
    },
  },
  {
    // changed with the library: the ESVs of the tenant are read, and a workflow that names one that it does not hold is refused unless --allow-unresolved-esv is given (it was published)
    id: 'iga push: a script that names an ESV that the tenant does not hold is refused',
    args: ['push', 'iga-workflows'],
    world: [],
    files: scripted('zion-grant', 'var h = "&{esv.zion.host}";'),
  },
  {
    // the command keeps its own check of a name that is not one
    id: 'iga push: -n .. fails with the error of a name that names no object',
    args: ['push', 'iga-workflows', '-n', '..'],
    world: [],
    files: flowFile('zion-grant', header('zion-grant')),
  },
  {
    // the command keeps its own refusal
    id: 'iga push: a tenant without IGA is refused before any request for workflows',
    args: ['push', 'iga-workflows'],
    files: flowFile('zion-grant', header('zion-grant')),
  },
  {
    id: 'iga push: a ForgeOps tenant is refused',
    args: ['push', 'iga-workflows'],
    deploy: 'forgeops',
    world: [],
    files: flowFile('zion-grant', header('zion-grant')),
  },
  {
    id: 'iga push: a login that fails fails the command before any request',
    args: ['push', 'iga-workflows'],
    world: [],
    files: flowFile('zion-grant', header('zion-grant')),
    fake: { failRequests: [{ method: 'POST', path: '/oauth2/access_token' }] },
  }
);

// --- what the lessons of the authz move ask for: entries that cannot be written, links, files that cannot be read, --allow-failures
add(
  {
    // changed with the library: the other workflows are written, and each entry that cannot be one is named (the null entry failed the whole pull and nothing was written)
    id: 'iga pull: an entry that is no object, one without an id, a step without a name and a script that is not a text fail, and the others are written',
    args: ['pull', 'iga-workflows'],
    world: [
      null,
      flow('no-id', { id: undefined }),
      flow('zion-nameless', { steps: [approvalStep(undefined)] }),
      flow('zion-object', { steps: [scriptStep('s1', { line: 1 })] }),
      flow('zion-ok'),
    ],
  },
  {
    id: 'iga pull: -i and -n that find nothing fail also with --allow-failures',
    args: ['pull', 'iga-workflows', '-i', 'nobody', '--allow-failures'],
    world: [flow('zion-grant')],
  },
  {
    id: 'iga pull: -n that finds nothing fails also with --allow-failures',
    args: ['pull', 'iga-workflows', '-n', 'nobody', '--allow-failures'],
    world: [flow('zion-grant')],
  },
  {
    // the words of the refusal are the library's
    id: 'iga pull: -n of a workflow that cannot be written fails although --allow-failures is given',
    exit: 1,
    args: ['pull', 'iga-workflows', '-n', '..', '--allow-failures'],
    world: [flow('..', { id: 'wf-dots' })],
  },
  {
    id: 'iga pull: -i of a workflow that cannot be written fails although --allow-failures is given, not as one that is not there',
    exit: 1,
    args: ['pull', 'iga-workflows', '-i', 'wf-dots', '--allow-failures'],
    world: [flow('..', { id: 'wf-dots' })],
  },
  {
    id: 'iga pull: a file that the pull does not write stays, and an empty tenant makes no folder',
    args: ['pull', 'iga-workflows'],
    world: [flow('zion-grant')],
    files: { 'iga/workflows/zion-old/zion-old.json': '{}\n' },
  },
  {
    id: 'iga pull: a tenant without any workflow writes and makes nothing',
    args: ['pull', 'iga-workflows'],
    world: [],
  },
  {
    // changed with the library: the writer replaces the file (the pull failed with EACCES)
    id: 'iga pull: a file of the tree that is read only is replaced',
    args: ['pull', 'iga-workflows'],
    world: [flow('zion-grant')],
    files: { 'iga/workflows/zion-grant/zion-grant.json': '{}\n' },
    chmod: { 'iga/workflows/zion-grant/zion-grant.json': 0o444 },
  },
  {
    // changed with the library: the link is replaced by the file and nothing outside is written (the pull wrote through the link)
    id: 'iga pull: a file that is a link out of the tree is replaced and nothing outside is written',
    args: ['pull', 'iga-workflows'],
    world: [flow('zion-grant')],
    outside: { 'outside/zion-grant.json': '{}\n' },
    links: {
      'iga/workflows/zion-grant/zion-grant.json': 'outside/zion-grant.json',
    },
  },
  {
    // changed with the library: the workflow fails and nothing outside is written (the pull wrote through the link and succeeded)
    id: 'iga pull: a workflow folder that is a link out of the tree fails its workflow and nothing outside is written',
    args: ['pull', 'iga-workflows'],
    world: [flow('zion-grant'), flow('zion-next')],
    outside: { 'outside/zion/zion-grant.json': '{}\n' },
    links: { 'iga/workflows/zion-grant': 'outside/zion' },
  },
  {
    id: 'iga push: -i that no file holds fails also with --allow-failures',
    args: ['push', 'iga-workflows', '-i', 'nobody', '--allow-failures'],
    world: [],
    files: flowFile('zion-grant', header('zion-grant')),
  },
  {
    id: 'iga push: -n that no file holds fails also with --allow-failures',
    args: ['push', 'iga-workflows', '-n', 'nobody', '--allow-failures'],
    world: [],
    files: flowFile('zion-grant', header('zion-grant')),
  },
  {
    // the command keeps its own words for a workflow that no file holds, beside a folder that cannot be used
    id: 'iga push: -n that no file holds, beside a folder that cannot be used, with --allow-failures',
    args: ['push', 'iga-workflows', '-n', 'nobody', '--allow-failures'],
    world: [],
    files: {
      ...flowFile('broken', '{ not json'),
      ...flowFile('zion-grant', header('zion-grant')),
    },
  },
  {
    id: 'iga push: -i of a workflow whose publish fails fails although --allow-failures is given',
    exit: 1,
    args: ['push', 'iga-workflows', '-i', 'zion-grant', '--allow-failures'],
    world: [],
    files: flowFile('zion-grant', header('zion-grant')),
    fake: {
      failRequests: [{ method: 'POST', path: '/iga/governance/workflow' }],
    },
  },
  {
    // changed with the library: it is pushed (a link was left out without a word)
    id: 'iga push: a workflow folder that is a link inside the tree, with the name of its target, is pushed',
    args: ['push', 'iga-workflows'],
    world: [],
    files: {
      'other/zion-link/zion-link.json': json(header('zion-link')),
    },
    innerLinks: { 'iga/workflows/zion-link': 'other/zion-link' },
  },
  {
    // changed with the library: it fails (it was left out without a word)
    id: 'iga push: a workflow folder that is a link out of the tree fails',
    args: ['push', 'iga-workflows'],
    world: [],
    files: flowFile('matrix', header('matrix')),
    outside: { 'outside/zion/zion-link.json': json(header('zion-link')) },
    links: { 'iga/workflows/zion-link': 'outside/zion' },
  },
  {
    // changed with the library: it fails (it was left out without a word)
    id: 'iga push: a workflow folder that is a link that leads nowhere fails',
    args: ['push', 'iga-workflows'],
    world: [],
    files: flowFile('matrix', header('matrix')),
    links: { 'iga/workflows/zion-link': 'outside/nowhere' },
  },
  {
    // changed with the library: it fails (it was left out without a word)
    id: 'iga push: a workflow folder that is a link that leads round in a loop fails',
    args: ['push', 'iga-workflows'],
    world: [],
    files: flowFile('matrix', header('matrix')),
    innerLinks: { 'iga/workflows/zion-link': 'iga/workflows/zion-link' },
  },
  {
    // changed with the library: the step is part of the workflow (it was left out, and the workflow was published without it)
    id: 'iga push: a step folder that is a link inside the tree, with the name of its target, is part of its workflow',
    args: ['push', 'iga-workflows'],
    world: [],
    files: {
      ...flowFile('zion-grant', header('zion-grant')),
      'other/Approve - a1/Approve - a1.json': json(approvalStep('a1')),
    },
    innerLinks: {
      'iga/workflows/zion-grant/steps/Approve - a1': 'other/Approve - a1',
    },
  },
  {
    // changed with the library: such a workflow fails (it was published without the step)
    id: 'iga push: a step folder that is a link out of the tree, or that leads nowhere, fails its workflow',
    args: ['push', 'iga-workflows'],
    world: [],
    files: {
      ...flowFile('a-grant', header('a-grant')),
      ...flowFile('b-grant', header('b-grant')),
      ...flowFile('c-grant', header('c-grant')),
    },
    outside: { 'outside/step/Approve - a1.json': json(approvalStep('a1')) },
    links: {
      'iga/workflows/a-grant/steps/Approve - a1': 'outside/step',
      'iga/workflows/b-grant/steps/Approve - a2': 'outside/nowhere',
    },
  },
  {
    // changed with the library: such a workflow fails (the link was followed and its file was published)
    id: 'iga push: a workflow file, a step file or a script that is a link out of the tree fails its workflow',
    args: ['push', 'iga-workflows'],
    world: [],
    files: {
      ...flowFile('b-grant', header('b-grant')),
      ...flowFile('c-grant', header('c-grant')),
      ...stepFile('c-grant', 'Check - s1', referencing('s1')),
      ...flowFile('d-grant', header('d-grant')),
    },
    outside: {
      'outside/a-grant.json': json(header('a-grant')),
      'outside/step.json': json(approvalStep('a1')),
      'outside/script.js': 'logger.info("matrix");\n',
    },
    links: {
      'iga/workflows/a-grant/a-grant.json': 'outside/a-grant.json',
      'iga/workflows/b-grant/steps/Approve - a1/Approve - a1.json':
        'outside/step.json',
      'iga/workflows/c-grant/steps/Check - s1/Check - s1.js':
        'outside/script.js',
    },
  },
  {
    // changed with the library: the command fails and nothing is sent (the link was followed)
    id: 'iga push: a folder iga/workflows that is a link out of the tree fails the command',
    args: ['push', 'iga-workflows'],
    world: [],
    outside: {
      'outside/workflows/zion-grant/zion-grant.json': json(
        header('zion-grant')
      ),
    },
    links: { 'iga/workflows': 'outside/workflows' },
  },
  {
    id: 'iga push: a folder iga/workflows that is a link inside the tree',
    args: ['push', 'iga-workflows'],
    world: [],
    files: {
      'other/zion-grant/zion-grant.json': json(header('zion-grant')),
    },
    innerLinks: { 'iga/workflows': 'other' },
  },
  {
    // changed with the library: the workflow fails (the link was followed)
    id: 'iga push: a folder of steps that is a link out of the tree fails its workflow',
    args: ['push', 'iga-workflows'],
    world: [],
    files: flowFile('zion-grant', header('zion-grant')),
    outside: {
      'outside/steps/Approve - a1/Approve - a1.json': json(approvalStep('a1')),
    },
    links: { 'iga/workflows/zion-grant/steps': 'outside/steps' },
  },
  {
    // changed with the library: the command fails and nothing outside is written (the pull wrote through the link)
    id: 'iga pull: a folder iga/workflows that is a link out of the tree fails and nothing outside is written',
    args: ['pull', 'iga-workflows'],
    world: [flow('zion-grant')],
    outside: { 'outside/workflows/keep.txt': 'kept\n' },
    links: { 'iga/workflows': 'outside/workflows' },
  },
  {
    // changed with the library: the later one fails (both were published)
    id: 'iga push: of two ids that differ only in case the later one fails',
    args: ['push', 'iga-workflows'],
    world: [],
    files: {
      ...flowFile('a', header('a', { id: 'Zion' })),
      ...flowFile('b', header('b', { id: 'zion' })),
    },
  },
  {
    // changed with the library: the file that is not UTF-8, the one with a byte order mark and the list each fail (the first was sent with other characters, the list was skipped as read only)
    id: 'iga push: a file that is not valid UTF-8, a file with a byte order mark and a workflow file that holds a list each fail',
    args: ['push', 'iga-workflows'],
    world: [],
    files: {
      'iga/workflows/a/a.json': Buffer.from(
        '{"id":"a","name":"\xff","mutable":true}',
        'latin1'
      ),
      'iga/workflows/b/b.json': `\ufeff${json(header('b'))}`,
      'iga/workflows/c/c.json': '[]',
      ...flowFile('d', header('d')),
    },
  },
  {
    // the words are the library's
    id: 'iga push: a script with a byte order mark and a step folder without its file',
    args: ['push', 'iga-workflows'],
    world: [],
    files: {
      ...scripted('a-grant', '\ufefflogger.info("zion");'),
      ...flowFile('b-grant', header('b-grant')),
    },
    dirs: ['iga/workflows/b-grant/steps/Approve - a1'],
  },
  {
    // the name is compared with its placeholders filled, as the push fills them
    id: 'iga push: -n of a name that a placeholder fills, a broken folder beside it',
    args: [
      'push',
      'iga-workflows',
      '-n',
      'zion-grant',
      '-E',
      'NAME=zion-grant',
    ],
    world: [],
    files: {
      ...flowFile('broken', '{ not json'),
      ...flowFile('zion-grant', header('zion-grant', { name: '${NAME}' })),
    },
  },
  {
    // a workflow that a file holds but that cannot be used is a failure, not one that is not there; the one that is named is
    // not forgiven
    id: 'iga push: -n of a workflow whose step cannot be used fails although --allow-failures is given',
    exit: 1,
    args: ['push', 'iga-workflows', '-n', 'zion-grant', '--allow-failures'],
    world: [],
    files: {
      ...flowFile('zion-grant', header('zion-grant')),
      ...stepFile('zion-grant', 'Check - s1', referencing('s1')),
    },
  },
  {
    // the option is new on this command with the library
    id: 'iga push: a script that names an ESV is written with --allow-unresolved-esv',
    args: ['push', 'iga-workflows', '--allow-unresolved-esv'],
    world: [],
    files: scripted('zion-grant', 'var h = "&{esv.zion.host}";'),
  },
  {
    id: 'iga push: a script that names an ESV that the tenant holds is written',
    args: ['push', 'iga-workflows'],
    world: [],
    files: scripted('zion-grant', 'var h = "&{esv.zion.host}";'),
    fake: { variables: ['esv-zion-host'], secrets: [] },
  },
  {
    // changed with the library: the value is the content of its string (a quote broke the JSON of the file and the workflow failed)
    id: 'iga push: a value with a quote and a backslash arrives as it is',
    args: ['push', 'iga-workflows', '-E', 'TEXT=a"b\\c'],
    world: [],
    files: flowFile(
      'zion-grant',
      header('zion-grant', { description: '${TEXT}' })
    ),
  },
  {
    // changed with the library: on a disk that ignores case the file was read all the same
    id: 'iga push: a file that is spelled in another case is not the file of its folder',
    args: ['push', 'iga-workflows'],
    world: [],
    files: { 'iga/workflows/zion/Zion.json': json(header('zion')) },
  },
  {
    // changed with the library: on a disk that ignores case the folder was read all the same
    id: 'iga push: a folder iga/Workflows is not the folder iga/workflows',
    args: ['push', 'iga-workflows'],
    world: [],
    files: { 'iga/Workflows/zion/zion.json': json(header('zion')) },
  },
  {
    // changed with the library: the workflow fails (the reference was published in the place of the script)
    id: 'iga push: a reference to a script that names no file fails its workflow',
    args: ['push', 'iga-workflows'],
    world: [],
    files: {
      ...flowFile('zion-grant', header('zion-grant')),
      ...stepFile('zion-grant', 'Check - s1', referencing('s1', '')),
    },
  }
);

// --- names, references and selectors: what the suites of the commands pinned against a fake library before the move
/** Names that a tenant may hold, among them what is no name of a file, goes up or does not fit. */
const HOSTILE_NAMES = [
  '..',
  '.',
  '',
  '../x',
  '../../x',
  'a/b',
  'a\\b',
  '..\\..\\x',
  '/etc/x',
  'C:\\x',
  '..C:/x',
  'a\u0000b',
  'a\nb',
  'a\tb',
  'CON',
  'nul.txt',
  'a.',
  'a ',
  '%2e%2e',
  '..foo',
  'n'.repeat(300),
  `/${'*'.repeat(200)}${'n'.repeat(100)}`,
];
/** References to a script that leave the folder of its step, by `/`, by `\` and by a `..C:` that reads as `..`. */
const HOSTILE_REFERENCES = [
  '../decoy.js',
  '../../decoy.js',
  '..\\..\\decoy.js',
  '..C:/decoy.js',
  '.C:./decoy.js',
  '..C:\\decoy.js',
  'C:..\\decoy.js',
  'c:..\\decoy.js',
  'a:b.js',
  'ABC:x1.js',
  '/etc/hosts',
  '${REFERENCE}',
];
const DECOY = 'logger.info("decoy");\n';

add(
  {
    id: 'iga pull: hostile names of workflows are one folder each or are refused',
    args: ['pull', 'iga-workflows'],
    world: HOSTILE_NAMES.map((name, at) =>
      flow(name, { id: `wf-${String(at).padStart(2, '0')}` })
    ),
  },
  {
    id: 'iga pull: hostile names of steps are one folder each',
    args: ['pull', 'iga-workflows'],
    world: HOSTILE_NAMES.map((name, at) =>
      flow(`w${String(at).padStart(2, '0')}`, {
        steps: [{ ...approvalStep('s1'), displayName: name }],
      })
    ),
  },
  {
    id: 'iga pull: names that are one folder name once encoded, in another case, in another Unicode form or once cleaned: the id that sorts first keeps it',
    args: ['pull', 'iga-workflows'],
    world: [
      'A',
      'a',
      'b\\c',
      'b%5Cc',
      'd/e',
      'd%2Fe',
      '\u00e9',
      'e\u0301',
      'f*g',
      'fg',
      '\ud800',
      '\ud801',
    ].map((name, at) =>
      flow(name, { id: `wf-${String(at).padStart(2, '0')}` })
    ),
  },
  {
    id: 'iga pull: -i is the id and never the name',
    args: ['pull', 'iga-workflows', '-i', 'zion-grant'],
    world: [flow('zion-grant', { id: 'wf-1' })],
  },
  {
    id: 'iga pull: -i of a read only workflow with --include-immutable writes it',
    args: ['pull', 'iga-workflows', '-i', 'matrix-old', '--include-immutable'],
    world: [flow('matrix-old', { mutable: false }), flow('zion-grant')],
  },
  {
    id: 'iga push: the id and the name are those of the file, whatever the folder is called',
    args: ['push', 'iga-workflows', '-n', 'zion-grant'],
    world: [],
    files: {
      ...flowFile('neutral-1', header('zion-grant', { id: 'wf-zion' })),
      ...flowFile('zion-grant', header('matrix', { id: 'wf-matrix' })),
    },
  },
  {
    id: 'iga push: -i is the id and never the name',
    args: ['push', 'iga-workflows', '-i', 'wf-1'],
    world: [],
    files: {
      ...flowFile('a', header('zion-grant', { id: 'wf-1' })),
      ...flowFile('b', header('wf-1', { id: 'wf-9' })),
    },
  },
  {
    id: 'iga push: a reference to a script that leaves the folder of its step sends nothing of its workflow',
    args: ['push', 'iga-workflows', '-E', 'REFERENCE=Check - s1.js'],
    world: [],
    files: Object.assign(
      {},
      ...HOSTILE_REFERENCES.map((reference, at) => {
        const name = `w${String(at).padStart(2, '0')}`;
        return {
          ...flowFile(name, header(name)),
          ...stepFile(name, 'Check - s1', referencing('s1', reference)),
          ...scriptFile(name, 'Check - s1', DECOY),
          // where a reference that goes one or two levels up would land
          [`iga/workflows/${name}/steps/decoy.js`]: DECOY,
          [`iga/workflows/${name}/decoy.js`]: DECOY,
        };
      })
    ),
    never: ['_action=publish'],
  },
  {
    id: 'iga push: a reference with a colon that is no drive letter is a file like any other',
    args: ['push', 'iga-workflows'],
    world: [],
    files: {
      ...flowFile('zion-grant', header('zion-grant')),
      ...stepFile('zion-grant', 'Check - s1', referencing('s1', 'step:one.js')),
      'iga/workflows/zion-grant/steps/Check - s1/step:one.js':
        'logger.info("zion");\n',
    },
  },
  {
    id: 'iga push: a folder iga/workflows that is a file fails also with --allow-failures',
    args: ['push', 'iga-workflows', '--allow-failures'],
    world: [],
    files: { 'iga/workflows': 'not a folder' },
  },
  {
    id: 'iga push: when no file of a workflow can be parsed each one is named and nothing is sent',
    args: ['push', 'iga-workflows'],
    world: [],
    files: {
      ...flowFile('a-grant', '{ not json'),
      ...flowFile('b-grant', '{ not json'),
    },
  }
);

// --- a folder of steps that a disk takes for `steps`: the library reads `steps` only, so the workflow would be written without them
/** The names that the default disks of macOS take for `steps`: case, the long s and the two ligatures of s and t. */
const OTHER_SPELLINGS_OF_STEPS = [
  'Steps',
  'STEPS',
  '\u017fteps',
  '\ufb06eps',
  '\ufb05eps',
  'STEP\u017f',
];
/** A workflow whose step is in a folder of steps of another name. */
const otherSpelling = (spelling) => ({
  ...flowFile('zion-grant', header('zion-grant')),
  [`iga/workflows/zion-grant/${spelling}/Approve - a1/Approve - a1.json`]: json(
    approvalStep('a1')
  ),
});

add(
  // changed with the library: the command refuses the folder (its steps were read on a disk that ignores case, and the workflow
  // was published without them on a disk that does not)
  ...OTHER_SPELLINGS_OF_STEPS.map((spelling) => ({
    id: `iga push: a folder of steps spelled ${spelling} fails its workflow, and nothing is sent for it`,
    args: ['push', 'iga-workflows'],
    world: [],
    files: otherSpelling(spelling),
    never: ['_action=publish'],
  })),
  {
    id: 'iga push --draft -n: a folder of steps in another spelling fails the named workflow, and nothing is sent for it',
    args: ['push', 'iga-workflows', '--draft', '-n', 'zion-grant'],
    world: [],
    files: otherSpelling('\u017fteps'),
    never: ['PUT '],
  }
);

// --- what the reviews found to differ from the command before the move
add(
  {
    // changed with the library: the first of the two is written and the second is a failure (the later one was written)
    id: 'iga pull: two published versions of one id, and two drafts of another: the first of each is written and each is a failure',
    args: ['pull', 'iga-workflows'],
    world: [
      flow('zion-grant', { description: 'first' }),
      flow('zion-grant', { description: 'second' }),
      flow('matrix', { status: 'draft', description: 'first' }),
      flow('matrix', { status: 'draft', description: 'second' }),
    ],
  },
  {
    // changed with the library: the id that sorts first is written and the other fails (the later one of the list overwrote it)
    id: 'iga pull: two workflows of one name, one published and one draft: the one whose id sorts first is written and the other fails',
    args: ['pull', 'iga-workflows'],
    world: [
      flow('zion', { id: 'wf-1', description: 'one' }),
      flow('zion', { id: 'wf-2', status: 'draft', description: 'two' }),
    ],
  },
  {
    // changed with the library: the folder is that of the other workflow, so nothing is written (the named one was written)
    id: 'iga pull: -i of a workflow whose folder another one takes fails, also when the other one was not named',
    args: ['pull', 'iga-workflows', '-i', 'wf-2'],
    world: [flow('Zion', { id: 'wf-1' }), flow('zion', { id: 'wf-2' })],
  },
  {
    // changed with the library: as the row before (the named one was written)
    id: 'iga pull: -n of a workflow whose folder another one takes fails, also when the other one was not named',
    args: ['pull', 'iga-workflows', '-n', 'a%2Fb'],
    world: [flow('a/b', { id: 'wf-1' }), flow('a%2Fb', { id: 'wf-2' })],
  },
  {
    // changed with the library: such a step refuses its workflow (it was written under [object Object] or the list as a text)
    id: 'iga pull: a step whose display name is an object or a list fails its workflow',
    args: ['pull', 'iga-workflows'],
    world: [
      flow('zion-object', {
        steps: [{ ...approvalStep('a1'), displayName: { en: 'Approve' } }],
      }),
      flow('zion-list', {
        steps: [{ ...approvalStep('a1'), displayName: ['Approve'] }],
      }),
    ],
  },
  {
    // changed with the library: such an entry is not found by its name (it was written)
    id: 'iga pull: -n of an entry without an id is not found, also with --allow-failures',
    args: ['pull', 'iga-workflows', '-n', 'no-id', '--allow-failures'],
    world: [flow('no-id', { id: undefined })],
  },
  {
    // changed with the library: the folder is not one name of a file for the library (the workflow was published)
    id: 'iga push: a workflow folder or a step folder whose name holds a backslash, a control character or C: fails its workflow',
    args: ['push', 'iga-workflows'],
    world: [],
    files: {
      ...flowFile('a\\b', header('a')),
      ...flowFile('a\u0001b', header('b')),
      ...flowFile('xC:y', header('c')),
      ...flowFile('d-step', header('d')),
      ...stepFile('d-step', 'C:x', approvalStep('a1')),
      ...flowFile('e:ok', header('e')),
    },
  },
  {
    // changed with the library: the command fails and nothing is sent (the link was followed)
    id: 'iga push: a folder iga that is a link out of the tree fails the command',
    args: ['push', 'iga-workflows'],
    world: [],
    outside: {
      'outside/iga/workflows/zion-grant/zion-grant.json': json(
        header('zion-grant')
      ),
    },
    links: { iga: 'outside/iga' },
  },
  {
    // changed with the library: the file of a folder is looked for under the name of the link (both links were left out)
    id: 'iga push: a link inside the tree to a workflow or step folder of another name fails its workflow',
    args: ['push', 'iga-workflows'],
    world: [],
    files: {
      ...flowFile('matrix', header('matrix')),
      ...flowFile('zion-grant', header('zion-grant')),
      'other/real/real.json': json(approvalStep('a1')),
      'other/zion/zion.json': json(header('zion')),
    },
    innerLinks: {
      'iga/workflows/zion-copy': 'other/zion',
      'iga/workflows/matrix/steps/link': 'other/real',
    },
  },
  {
    // changed with frodo-lib 5.0.0-90: a value without quotes is filled in the file of a workflow too, as one JSON value (from
    // the move to that version the file of the workflow failed)
    id: 'iga push: a placeholder that stands for a whole value is filled in the file of a workflow and in the file of a step',
    args: ['push', 'iga-workflows', '-E', 'LEVEL=5'],
    world: [],
    files: {
      'iga/workflows/a-whole/a-whole.json':
        '{"id":"a-whole","name":"a-whole","mutable":true,"level":${LEVEL}}',
      ...flowFile('b-step', header('b-step')),
      'iga/workflows/b-step/steps/Approve - a1/Approve - a1.json':
        '{"name":"a1","type":"approvalTask","level":${LEVEL}}',
    },
  },
  {
    // changed with the library: the file that cannot be used is left alone with a warning (both files were published)
    id: 'iga push: -n with a second file of that name that cannot be used publishes the one that can and warns of the other',
    args: ['push', 'iga-workflows', '-n', 'zion'],
    world: [],
    files: {
      ...flowFile('a-bad', header('zion', { id: 'a/b' })),
      ...flowFile('b-good', header('zion', { id: 'good' })),
    },
  }
);

defineTypeTable(
  'config pull and push of IGA workflows against a fake tenant',
  SCENARIOS,
  (scenario) => {
    // the writes of the workflows are taken by test/utils/FakeAmAuthzIga.mjs, which reads this from the environment of the fake
    process.env.FAKE_AM_AUTHZ_IGA_TENANT = JSON.stringify({ iga: true });
    return scenario.world ? { igaWorkflows: scenario.world } : {};
  },
  { controls: true }
);
