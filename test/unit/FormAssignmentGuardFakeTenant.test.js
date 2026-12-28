import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { readRequests } from '../utils/FakeAmLog.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

const require = createRequire(import.meta.url);
const {
  binaryPath,
  ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');

/**
 * The request form assignments that an import of workflows removes, the REAL CLI of this checkout against a fake tenant (no
 * terminal). The library ends an import with a cleanup that unassigns every form from a node that no workflow has any more,
 * so an import asks first
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md).
 * The command works the removals out before it writes anything (src/ops/cloud/iga/FormAssignmentGuard.ts), by the rules of
 * the cleanup. This test holds what it says against what the library then really unassigns: if a later library cleans up by
 * another rule, the two differ here.
 *
 * The fake answers the forms and the assignments through `answerRequests`; it keeps no write of a workflow, so the list of
 * workflows that the cleanup reads is given to it as its second answer. No tenant, no secrets, no master key, no terminal.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 120000;
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

const version = (id, status, steps, mutable = true) => ({
  id,
  name: id,
  status,
  mutable,
  staticNodes: { startNode: {}, endNode: {}, uiConfig: {} },
  steps: steps.map((name) => ({ name, type: 'emailTask' })),
});
const node = (workflow, step) => `workflow/${workflow}/node/${step}`;

/** The workflows of the tenant: `zion` with two nodes, `matrix` with one, and `oracle`, which cannot be changed. */
const HELD = [
  version('zion', 'published', ['one', 'two']),
  version('zion', 'draft', ['one', 'two']),
  version('matrix', 'published', ['one']),
  version('oracle', 'published', ['one'], false),
];
const ZION_WITH_ONE_NODE = {
  draft: version('zion', 'draft', ['one']),
  published: version('zion', 'published', ['one']),
};
/** The workflows after an import of the file that leaves `zion` with one node. */
const AFTER = [
  ZION_WITH_ONE_NODE.published,
  ZION_WITH_ONE_NODE.draft,
  ...HELD.slice(2),
];
const FORMS = [
  {
    id: 'f1',
    name: 'Morpheus form',
    assignments: [node('zion', 'one'), node('zion', 'two'), node('gone', 'x')],
  },
  {
    id: 'f2',
    name: 'Trinity form',
    assignments: [
      node('matrix', 'one'),
      node('oracle', 'one'),
      'application/zion',
    ],
  },
];
/**
 * What the cleanup removes after that import: the node that the file drops, a workflow that does not exist, and the node of a
 * workflow that cannot be changed, which the library does not count among the workflows.
 */
const REMOVED = [
  `f1 ${node('zion', 'two')}`,
  `f1 ${node('gone', 'x')}`,
  `f2 ${node('oracle', 'one')}`,
];

const page = (result) => ({
  result,
  resultCount: result.length,
  totalCount: result.length,
});
const assignmentsOf = (form) =>
  form.assignments.map((objectId) => ({ formId: form.id, objectId }));

suite(
  'an import of workflows asks before its cleanup removes form assignments (fake tenant, no terminal)',
  () => {
    let home;
    let work;
    let record;
    let fakeAm;

    beforeAll(() => ensureFrodoArtifact());

    beforeEach(() => {
      home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-forms-home-'));
      work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-forms-work-'));
      record = path.join(home, 'requests.jsonl');
    });

    afterEach(() => {
      fakeAm?.stop();
      fakeAm = undefined;
      fs.rmSync(home, { recursive: true, force: true });
      fs.rmSync(work, { recursive: true, force: true });
    });

    const put = (file, content) => {
      const target = path.join(work, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, JSON.stringify(content));
    };
    const workflowFile = () => ({
      workflow: { zion: structuredClone(ZION_WITH_ONE_NODE) },
    });

    /** Starts the tenant and runs `frodo <args>` against it. */
    async function run(args, { forms = FORMS } = {}) {
      fakeAm = await startFakeAm({
        journey: 'service-account',
        recordPath: record,
        acceptWrites: true,
        emptyCollections: true,
        igaWorkflows: structuredClone(HELD),
        answerRequests: [
          ...forms.flatMap((form) => [
            {
              method: 'GET',
              path: `formId%20eq%20%22${form.id}%22`,
              body: page(assignmentsOf(form)),
            },
            {
              method: 'GET',
              path: `/iga/governance/requestForms/${form.id}`,
              body: { id: form.id, name: form.name },
            },
          ]),
          {
            method: 'GET',
            path: '/iga/governance/requestForms?',
            body: page(forms.map(({ id, name }) => ({ id, name }))),
          },
          // the cleanup of the library asks for the assignments to workflows (`objectId sw "workflow"`), which the fake does not
          // filter by itself
          {
            method: 'GET',
            path: 'objectId%20sw%20%22workflow%22',
            body: page(
              forms
                .flatMap(assignmentsOf)
                .filter(({ objectId }) => objectId.startsWith('workflow'))
            ),
          },
          // the second read of the workflows is the one of the cleanup, which sees what the import wrote
          {
            method: 'GET',
            path: '/iga/governance/workflow?',
            nth: 2,
            body: page(AFTER),
          },
        ],
      });
      return new Promise((resolve, reject) => {
        const child = cp.spawn(
          binaryPath,
          [
            ...args,
            `http://127.0.0.1:${fakeAm.port}/am`,
            'alpha',
            '-m',
            'cloud',
          ],
          {
            cwd: work,
            env: {
              ...process.env,
              HOME: home,
              USERPROFILE: home,
              FRODO_REALM: '',
              FRODO_TEST: '',
              FRODO_NO_CACHE: 'true',
              FRODO_NO_PROMPT: '1',
              FRODO_NO_UPDATE_CHECK: '1',
              FRODO_SA_ID: 'test-account',
              FRODO_SA_JWK: serviceAccountJwk,
              NODE_OPTIONS: '',
              NO_COLOR: '1',
            },
            stdio: ['ignore', 'pipe', 'pipe'],
          }
        );
        let output = '';
        child.stdout.on('data', (chunk) => (output += chunk));
        child.stderr.on('data', (chunk) => (output += chunk));
        child.once('error', reject);
        child.once('close', (code) => resolve({ code, output }));
      });
    }

    const sent = () =>
      fs.existsSync(record)
        ? readRequests(record).filter(({ url }) => url.includes('/iga/'))
        : [];
    const writes = () => sent().filter(({ method }) => method !== 'GET');
    const unassigned = () =>
      sent()
        .filter(({ url }) => url.includes('_action=unassign'))
        .map(({ body }) => JSON.parse(body))
        .map(({ formId, objectId }) => `${formId} ${objectId}`);
    const listed = (output) =>
      FORMS.flatMap((form) =>
        form.assignments
          .filter((objectId) => output.includes(`${form.name} on ${objectId}`))
          .map((objectId) => `${form.id} ${objectId}`)
      );

    const importAll = (...more) => [
      'iga',
      'workflow',
      'import',
      '-a',
      '-f',
      'all.workflow.json',
      '--no-deps',
      ...more,
    ];

    it(
      'without -y refuses, names what the cleanup would remove and writes nothing, also with --allow-failures',
      async () => {
        put('all.workflow.json', workflowFile());

        const { code, output } = await run(importAll('--allow-failures'));

        expect(code).toBe(1);
        expect(output).toContain(
          'Refusing to delete 3 request form assignments whose workflow or node is gone after the import of the file all.workflow.json'
        );
        expect(listed(output)).toEqual(REMOVED);
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );

    it(
      '-y imports, and the library unassigns exactly what the command names without it',
      async () => {
        put('all.workflow.json', workflowFile());

        const { code } = await run(importAll('-y'));

        expect(code).toBe(0);
        expect(unassigned()).toEqual(REMOVED);
      },
      TIMEOUT
    );

    it(
      '-d says what would be imported and removed and writes nothing',
      async () => {
        put('all.workflow.json', workflowFile());

        const { code, output } = await run(importAll('-d'));

        expect(code).toBe(0);
        expect(listed(output)).toEqual(REMOVED);
        expect(output).toContain('The import would write these workflows: zion.');
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );

    it.each([
      ['-i', ['-i', 'zion', '-f', 'zion.workflow.json']],
      ['-f alone', ['-f', 'zion.workflow.json']],
    ])(
      '%s looks at the assignments of its workflow only',
      async (_, args) => {
        put('zion.workflow.json', workflowFile());

        const { code, output } = await run([
          'iga',
          'workflow',
          'import',
          ...args,
          '--no-deps',
        ]);

        expect(code).toBe(1);
        expect(listed(output)).toEqual([`f1 ${node('zion', 'two')}`]);
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );

    it(
      '-A reads every file before anything is written',
      async () => {
        put('zion.workflow.json', workflowFile());

        const { code, output } = await run([
          'iga',
          'workflow',
          'import',
          '-A',
          '-D',
          '.',
          '--no-deps',
        ]);

        expect(code).toBe(1);
        expect(listed(output)).toEqual(REMOVED);
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );

    it(
      'an import that removes nothing asks nothing',
      async () => {
        put('all.workflow.json', {
          workflow: {
            matrix: { published: version('matrix', 'published', ['one']) },
          },
        });
        const kept = [
          {
            id: 'f1',
            name: 'Morpheus form',
            assignments: [node('matrix', 'one'), node('zion', 'one')],
          },
        ];

        const { code, output } = await run(importAll(), { forms: kept });

        expect(output).not.toContain('Refusing');
        expect(code).toBe(0);
        expect(writes().length).toBeGreaterThan(0);
      },
      TIMEOUT
    );

    it(
      'config import asks the same before it writes anything, and -d shows it',
      async () => {
        put('everything.json', {
          meta: {},
          global: workflowFile(),
          realm: {},
        });
        const args = ['config', 'import', '-a', '-f', 'everything.json'];

        const refused = await run(args);
        expect(refused.code).toBe(1);
        expect(listed(refused.output)).toEqual(REMOVED);
        expect(writes()).toEqual([]);

        fakeAm.stop();
        const dry = await run([...args, '-d']);
        expect(dry.code).toBe(0);
        expect(listed(dry.output)).toEqual(REMOVED);
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );
  }
);
