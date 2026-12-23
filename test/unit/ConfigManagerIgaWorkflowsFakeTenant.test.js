import { defineTypeTable } from '../utils/ConfigTypeTable.js';

/**
 * `config pull iga-workflows` and `config push iga-workflows`, driven as the real CLI of this checkout against a fake tenant (the
 * table runner is `test/utils/ConfigTypeTable.js`). `world` is the list of the workflows of the tenant (FAKE_AM_IGA_WORKFLOWS_FILE
 * of `test/utils/FakeAm.mjs`; `test/utils/FakeAmAuthzIga.mjs` takes the writes); a row without `world` is a tenant without IGA.
 *
 * The scenarios were recorded on the code that existed before the library's file-set functions of the workflows were used. The
 * pull request that moves `iga-workflows` onto the library re-records the rows that change and says why each does. A comment
 * `changes in the rewire` (or `may change in the rewire`) names those rows, with the reason; `stays in the rewire` names what
 * looks as if it should change and does not. The requests, the bodies and the files of the other rows must stay as they are,
 * byte for byte; their printed text moves only where the library says a thing in its own words. All names are sample data.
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
    // changes in the rewire: the published version of an id wins over its draft, whatever the order, and the draft is a notice
    id: 'iga pull: a published and a draft version of one id: the later entry of the list overwrites the files, a draft with another name gets its own folder',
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
    // may change in the rewire: the words for a workflow that the pull does not find
    id: 'iga pull: -n of a name that no workflow has is not found and fails',
    args: ['pull', 'iga-workflows', '-n', 'nobody'],
    world: [flow('zion-grant')],
  },
  {
    // may change in the rewire: the words for a workflow that the pull does not find
    id: 'iga pull: -i of a read only workflow without --include-immutable is not found and fails',
    args: ['pull', 'iga-workflows', '-i', 'matrix-old'],
    world: [flow('matrix-old', { mutable: false })],
  },
  {
    // changes in the rewire: the name is compared with the version that would be written, the published one, so it is not found
    id: 'iga pull: -n of the name that only the draft of a workflow has writes the draft',
    args: ['pull', 'iga-workflows', '-n', 'zion-next'],
    world: [
      flow('zion-grant'),
      flow('zion-next', { id: 'zion-grant', status: 'draft' }),
    ],
  },
  {
    // may change in the rewire: the library returns an empty set without a sentence
    id: 'iga pull: a tenant with only read only workflows says that there is nothing to export and succeeds',
    args: ['pull', 'iga-workflows'],
    world: [flow('matrix-old', { mutable: false })],
  },
  {
    // changes in the rewire: the library writes a workflow without steps, and refuses one without a name
    id: 'iga pull: a workflow without a list of steps fails, one without a name is written as undefined',
    args: ['pull', 'iga-workflows'],
    world: [
      flow('zion-bare', { steps: undefined }),
      flow('nameless', { name: undefined }),
    ],
  },
  {
    // may change in the rewire: the words of the refusal of ..
    id: 'iga pull: a slash, a colon or a line break in a name is encoded in the folder name, the name .. fails its workflow',
    args: ['pull', 'iga-workflows'],
    world: ['..', 'a/b', 'C:zion', 'two\nlines'].map((name, at) =>
      flow(name, { id: `wf-${at}` })
    ),
  },
  {
    // changes in the rewire: the id that sorts first keeps the folder, here wf-1, not the first of the list
    id: 'iga pull: of two names that differ only in case the later one of the list fails; --allow-failures exits 0',
    args: ['pull', 'iga-workflows', '--allow-failures'],
    world: [flow('Zion', { id: 'wf-2' }), flow('zion', { id: 'wf-1' })],
  },
  {
    // changes in the rewire: the library refuses such a workflow and writes none of its files
    id: 'iga pull: of two steps with one folder name the files of the later one replace the first without a word',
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
    // changes in the rewire: an id that is not one name of a request path is refused, and the JSON files escape ${ (a script stays as it is)
    id: 'iga pull: an id with a path or a query is written like any other, and ${ in a text or a script is written as it is',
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
    id: 'iga pull: a list that cannot be read fails and writes nothing, also with --allow-failures',
    args: ['pull', 'iga-workflows', '--allow-failures'],
    world: [flow('zion-grant')],
    fake: {
      failRequests: [{ method: 'GET', path: '/iga/governance/workflow' }],
    },
  },
  {
    // stays in the rewire: the command keeps its own refusal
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
    // may change in the rewire: the words for the read only workflow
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
    // changes in the rewire: the library leaves the broken folder of another workflow alone when it finds the selected one
    id: 'iga push: -i pushes the workflow of that id, and a broken file of another workflow still fails the command',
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
    // may change in the rewire: the words of the skip
    id: 'iga push: -i of a read only workflow skips it and the command succeeds',
    args: ['push', 'iga-workflows', '-i', 'c-old'],
    world: [],
    files: flowFile('c-old', header('c-old', { mutable: false })),
  },
  {
    // may change in the rewire: the words for a selection that no folder holds
    id: 'iga push: -i that no file holds fails',
    args: ['push', 'iga-workflows', '-i', 'nobody'],
    world: [],
    files: flowFile('zion-grant', header('zion-grant')),
  },
  {
    // may change in the rewire: the words for a selection that no folder holds
    id: 'iga push: -n that no file holds fails',
    args: ['push', 'iga-workflows', '-n', 'nobody'],
    world: [],
    files: flowFile('zion-grant', header('zion-grant')),
  },
  {
    // stays in the rewire: the command keeps its own message (the library gives no outcome for a folder that is not there)
    id: 'iga push: without a folder iga/workflows the command fails',
    args: ['push', 'iga-workflows'],
    world: [],
  },
  {
    // may change in the rewire: the library gives no outcome for it, so the sentence is left to the command
    id: 'iga push: an empty folder iga/workflows has nothing to import and the command succeeds',
    args: ['push', 'iga-workflows'],
    world: [],
    dirs: ['iga/workflows'],
  },
  {
    // changes in the rewire: the library fails a workflow whose script file is not there
    id: 'iga push: a script file that is missing leaves the reference in the place of the script, which is published',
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
    // changes in the rewire: an id that is not one name of a request path, or no id, fails the workflow before any request
    id: 'iga push --draft: a slash in an id goes into the path, a ? starts a query, .. is refused by the request guard, no id is put as undefined',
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
    // changes in the rewire: as the row before (refused before any request)
    id: 'iga push: a published workflow sends its id in the body only, a slash or .. included',
    args: ['push', 'iga-workflows'],
    world: [],
    files: {
      ...flowFile('a', header('a', { id: 'a/b' })),
      ...flowFile('c', header('c', { id: '..' })),
    },
  },
  {
    // changes in the rewire: the later folder of one id fails, and a placeholder may not write an id
    id: 'iga push: two folders with one id are both published, and an id that a placeholder writes is sent',
    args: ['push', 'iga-workflows', '-E', 'WF_ID=from-option'],
    world: [],
    files: {
      ...flowFile('a', header('a', { id: 'wf-1' })),
      ...flowFile('b', header('b', { id: 'wf-1' })),
      ...flowFile('c', header('c', { id: '${WF_ID}' })),
    },
  },
  {
    // changes in the rewire: the library reads the ESVs of the tenant and refuses a workflow that names one that it does not hold, unless --allow-unresolved-esv is given (the push gains the option)
    id: 'iga push: a script that names an ESV that the tenant does not hold is published',
    args: ['push', 'iga-workflows'],
    world: [],
    files: scripted('zion-grant', 'var h = "&{esv.zion.host}";'),
  },
  {
    // may change in the rewire: the library takes .. for a name that no folder holds
    id: 'iga push: -n .. fails with the error of a name that names no object',
    args: ['push', 'iga-workflows', '-n', '..'],
    world: [],
    files: flowFile('zion-grant', header('zion-grant')),
  },
  {
    // stays in the rewire: the command keeps its own refusal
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
    id: 'iga pull: an entry that is no object, one without an id, a step without a name and a script that is not a text',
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
    id: 'iga pull: -n of a workflow that cannot be written is a failure that --allow-failures allows',
    args: ['pull', 'iga-workflows', '-n', '..', '--allow-failures'],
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
    id: 'iga pull: a file of the tree that is read only',
    args: ['pull', 'iga-workflows'],
    world: [flow('zion-grant')],
    files: { 'iga/workflows/zion-grant/zion-grant.json': '{}\n' },
    chmod: { 'iga/workflows/zion-grant/zion-grant.json': 0o444 },
  },
  {
    id: 'iga pull: a file that is a link out of the tree',
    args: ['pull', 'iga-workflows'],
    world: [flow('zion-grant')],
    outside: { 'outside/zion-grant.json': '{}\n' },
    links: {
      'iga/workflows/zion-grant/zion-grant.json': 'outside/zion-grant.json',
    },
  },
  {
    id: 'iga pull: a workflow folder that is a link out of the tree',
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
    id: 'iga push: -n that no file holds, beside a folder that cannot be used, with --allow-failures',
    args: ['push', 'iga-workflows', '-n', 'nobody', '--allow-failures'],
    world: [],
    files: {
      ...flowFile('broken', '{ not json'),
      ...flowFile('zion-grant', header('zion-grant')),
    },
  },
  {
    id: 'iga push: -i of a workflow whose publish fails is a failure that --allow-failures allows',
    args: ['push', 'iga-workflows', '-i', 'zion-grant', '--allow-failures'],
    world: [],
    files: flowFile('zion-grant', header('zion-grant')),
    fake: {
      failRequests: [{ method: 'POST', path: '/iga/governance/workflow' }],
    },
  },
  {
    id: 'iga push: a workflow folder that is a link inside the tree',
    args: ['push', 'iga-workflows'],
    world: [],
    files: {
      'other/zion-link/zion-link.json': json(header('zion-link')),
    },
    innerLinks: { 'iga/workflows/zion-link': 'other/zion-link' },
  },
  {
    id: 'iga push: a workflow folder that is a link out of the tree',
    args: ['push', 'iga-workflows'],
    world: [],
    files: flowFile('matrix', header('matrix')),
    outside: { 'outside/zion/zion-link.json': json(header('zion-link')) },
    links: { 'iga/workflows/zion-link': 'outside/zion' },
  },
  {
    id: 'iga push: a workflow folder that is a link that leads nowhere',
    args: ['push', 'iga-workflows'],
    world: [],
    files: flowFile('matrix', header('matrix')),
    links: { 'iga/workflows/zion-link': 'outside/nowhere' },
  },
  {
    id: 'iga push: a workflow folder that is a link that leads round in a loop',
    args: ['push', 'iga-workflows'],
    world: [],
    files: flowFile('matrix', header('matrix')),
    innerLinks: { 'iga/workflows/zion-link': 'iga/workflows/zion-link' },
  },
  {
    id: 'iga push: a step folder that is a link inside the tree',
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
    id: 'iga push: a step folder that is a link out of the tree, and a link of one that leads nowhere',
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
    id: 'iga push: a workflow file, a step file and a script that are links out of the tree',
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
    id: 'iga push: a folder iga/workflows that is a link out of the tree',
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
    id: 'iga push: two ids that differ only in case',
    args: ['push', 'iga-workflows'],
    world: [],
    files: {
      ...flowFile('a', header('a', { id: 'Zion' })),
      ...flowFile('b', header('b', { id: 'zion' })),
    },
  },
  {
    id: 'iga push: a file that is not valid UTF-8, a file with a byte order mark and a workflow file that holds a list',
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
    id: 'iga push: a reference to a script that names no file',
    args: ['push', 'iga-workflows'],
    world: [],
    files: {
      ...flowFile('zion-grant', header('zion-grant')),
      ...stepFile('zion-grant', 'Check - s1', referencing('s1', '')),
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
