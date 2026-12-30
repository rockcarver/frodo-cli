/**
 * What the command line does with the encrypted secrets of an export beside the library (`src/ops/ExportSecretsOps.ts`,
 * its callers and the search of `src/utils/Config.ts`): a part that is extracted to a file of its own, a description, and a search that reads an export. The
 * entries are made by the real library with a key of this file, so none of it is read or written with a real key.
 */
import { generateKeyPairSync, randomBytes } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';
import { frodo, state } from '@rockcarver/frodo-lib';

// the event that `describe` reads, in place of the tenant's
const exportEvent = jest.spyOn(frodo.cloud.iga.event, 'exportEvent');
// the export that a journey description reads, and what the import of a relationship reads and sends
const exportJourney = jest.spyOn(frodo.authn.journey, 'exportJourney');
const readRelationship = jest.spyOn(
  frodo.idm.managed.schema,
  'readManagedObjectSchemaRelationshipPropertyOrNull'
);
const updateProperty = jest.spyOn(
  frodo.idm.managed.schema,
  'updateManagedObjectSchemaProperty'
);

const { describeEvent } =
  await import('../../src/ops/cloud/iga/IgaEventOps.ts');
const { extractWorkflowScriptsToFiles } =
  await import('../../src/ops/cloud/iga/IgaWorkflowOps.ts');
const { getWithOpenedSecrets, isEncryptedSecret } =
  await import('../../src/ops/ExportSecretsOps.ts');
const { getFullExportConfigForSearch } =
  await import('../../src/utils/Config.ts');
const { readWithoutEncryptionNotice } =
  await import('../../src/utils/terminal/ExportNotice.ts');
const {
  extractIdmScriptsToDirectory,
  importManagedObjectSchemaRelationshipPropertyFromFile,
} = await import('../../src/ops/IdmOps.ts');
const { describeJourneys } = await import('../../src/ops/JourneyOps.ts');
const { extractMappingScriptsToDirectory } =
  await import('../../src/ops/MappingOps.ts');
const { extractCustomNodeScriptsToFiles } =
  await import('../../src/ops/NodeOps.ts');
const { extractScriptsToFiles } = await import('../../src/ops/ScriptOps.ts');

// a private key in the source of a script, made when the test process starts: a secret that no variable stands for
const PEM = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  .privateKey.export({ type: 'pkcs8', format: 'pem' })
  .toString();
const PEM_BODY = PEM.split('\n')[1];
const CLEAR = 'return 1;';

const VARIABLES = ['FRODO_EXPORT_KEY', 'FRODO_MASTER_KEY'];
let saved;
let work;
let directory;

beforeAll(() => {
  saved = VARIABLES.map((name) => [name, process.env[name]]);
  directory = state.getDirectory();
});

beforeEach(() => {
  process.env.FRODO_EXPORT_KEY = randomBytes(32).toString('base64');
  delete process.env.FRODO_MASTER_KEY;
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-export-secrets-'));
  state.setDirectory(work);
  exportEvent.mockReset();
  exportJourney.mockReset();
  readRelationship.mockReset();
  updateProperty.mockReset();
});

afterEach(() => {
  fs.rmSync(work, { recursive: true, force: true });
});

afterAll(() => {
  state.setDirectory(directory);
  for (const [name, value] of saved) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

/** A document with its secrets encrypted, as an export of the library returns it. */
const encrypted = (document) =>
  frodo.utils.secrets.encryptSecrets({ meta: {}, ...document });

/** The files below the working folder, each with its text. */
function written() {
  return Object.fromEntries(
    fs
      .readdirSync(work, { recursive: true })
      .filter((name) => fs.statSync(path.join(work, name)).isFile())
      .map((name) => [name, fs.readFileSync(path.join(work, name), 'utf8')])
  );
}

const expectNoKeyIn = (files) => {
  for (const text of Object.values(files)) expect(text).not.toContain(PEM_BODY);
};

describe('an extraction writes no file of an encrypted value', () => {
  test('of a script', () => {
    const data = encrypted({
      script: {
        a: { _id: 'a', name: 'Secret', language: 'JAVASCRIPT', script: [PEM] },
        b: { _id: 'b', name: 'Clear', language: 'JAVASCRIPT', script: [CLEAR] },
      },
    });
    expect(isEncryptedSecret(data.script.a.script)).toBe(true);

    expect(extractScriptsToFiles(data)).toBe(true);

    expect(isEncryptedSecret(data.script.a.script)).toBe(true);
    expect(data.script.b.script).toBe('file://Clear.script.js');
    expect(Object.keys(written())).toEqual(['Clear.script.js']);
    expectNoKeyIn(written());
  });

  test('of a custom node', () => {
    const data = encrypted({
      nodeTypes: {
        a: { _id: 'a', displayName: 'Secret', serviceName: 'a', script: PEM },
        b: { _id: 'b', displayName: 'Clear', serviceName: 'b', script: CLEAR },
      },
    });

    expect(extractCustomNodeScriptsToFiles(data)).toBe(true);

    expect(isEncryptedSecret(data.nodeTypes.a.script)).toBe(true);
    expect(Object.keys(written())).toEqual(['Clear.nodeTypes.js']);
  });

  test('of a workflow', () => {
    const data = encrypted({
      workflow: {
        matrix: {
          draft: {
            id: 'matrix',
            status: 'draft',
            steps: [
              {
                type: 'scriptTask',
                name: 'Secret',
                scriptTask: { language: 'javascript', script: PEM },
              },
              {
                type: 'scriptTask',
                name: 'Clear',
                scriptTask: { language: 'javascript', script: CLEAR },
              },
              {
                type: 'approvalTask',
                name: 'Approval',
                approvalTask: { actors: { isExpression: true, value: PEM } },
              },
            ],
          },
        },
      },
    });

    expect(extractWorkflowScriptsToFiles(data)).toBe(true);

    const [secret, clear, approval] = data.workflow.matrix.draft.steps;
    expect(isEncryptedSecret(secret.scriptTask.script)).toBe(true);
    expect(isEncryptedSecret(approval.approvalTask.actors.value)).toBe(true);
    expect(clear.scriptTask.script).toMatch(/^file:\/\//);
    expect(Object.keys(written())).toHaveLength(1);
    expectNoKeyIn(written());
  });

  test.each([
    [
      'of an IDM configuration object',
      (object) => extractIdmScriptsToDirectory(object, '.'),
    ],
    [
      'of a mapping',
      (object) => extractMappingScriptsToDirectory(object, 'mapping'),
    ],
  ])('%s', (_case, extract) => {
    const { idm } = encrypted({
      idm: {
        'endpoint/matrix': {
          _id: 'endpoint/matrix',
          name: 'matrix',
          first: { type: 'text/javascript', source: PEM },
          second: { type: 'text/javascript', source: CLEAR },
        },
      },
    });
    const object = idm['endpoint/matrix'];
    expect(isEncryptedSecret(object.first.source)).toBe(true);

    expect(extract(object)).toBe(true);

    expect(isEncryptedSecret(object.first.source)).toBe(true);
    expect(object.second.source).toMatch(/^file:\/\//);
    expect(Object.values(written()).map((text) => text.trim())).toEqual([
      CLEAR,
    ]);
  });
});

describe('a description', () => {
  test('of an event shows no encrypted value, and says that there is one', async () => {
    exportEvent.mockResolvedValue({
      event: {
        matrix: {
          id: 'matrix',
          name: 'Matrix',
          action: {
            type: 'orchestration',
            name: 'matrixWorkflow',
            parameters: {
              plain: 'value',
              hidden: { $frodoSecret: { version: 1 } },
            },
          },
        },
      },
    });
    const lines = [];
    const spy = jest
      .spyOn(process.stdout, 'write')
      .mockImplementation((chunk) => {
        lines.push(String(chunk));
        return true;
      });
    const log = jest
      .spyOn(console, 'log')
      .mockImplementation((...args) => lines.push(args.join(' ')));

    try {
      await expect(describeEvent('matrix')).resolves.toBe(true);
    } finally {
      spy.mockRestore();
      log.mockRestore();
    }

    const text = lines.join('\n');
    expect(text).toContain('plain=value');
    expect(text).toContain('hidden=(encrypted secret)');
    expect(text).not.toContain('[object Object]');
  });
});

describe('an import of a relationship from a file', () => {
  test('sends the tenant the value that the file holds encrypted', async () => {
    // the export encrypts the property under its name, so the import opens it there
    const { properties } = frodo.utils.secrets.encryptSecrets({
      properties: {
        boss: {
          type: 'relationship',
          onRetrieve: { type: 'text/javascript', source: PEM },
        },
      },
    });
    expect(isEncryptedSecret(properties.boss.onRetrieve.source)).toBe(true);
    fs.writeFileSync(
      path.join(work, 'boss.json'),
      JSON.stringify(properties.boss)
    );
    readRelationship.mockResolvedValue(null);
    updateProperty.mockResolvedValue({});

    await expect(
      importManagedObjectSchemaRelationshipPropertyFromFile(
        'alpha_user',
        'boss',
        'boss.json'
      )
    ).resolves.toBe(true);

    expect(updateProperty.mock.calls).toEqual([
      [
        'alpha_user',
        'boss',
        {
          type: 'relationship',
          onRetrieve: { type: 'text/javascript', source: PEM },
        },
      ],
    ]);
  });
});

describe('a search that reads an export', () => {
  // the name of a file of the working folder, as the commands take it
  const file = () => {
    fs.writeFileSync(
      path.join(work, 'full.json'),
      JSON.stringify(
        encrypted({
          script: { a: { _id: 'a', name: 'Secret', script: PEM } },
        })
      )
    );
    return 'full.json';
  };
  const textOf = () => fs.readFileSync(path.join(work, 'full.json'), 'utf8');

  test('looks into the encrypted values, and writes nothing', async () => {
    const name = file();
    const before = textOf();

    const data = await getFullExportConfigForSearch(name);

    expect(data.script.a.script).toBe(PEM);
    expect(written()).toEqual({ 'full.json': before });
  });

  test('searches the rest without the key, and says what it did not look into', async () => {
    const name = file();
    process.env.FRODO_EXPORT_KEY = 'another key';
    const said = [];
    const spy = jest
      .spyOn(process.stderr, 'write')
      .mockImplementation((chunk) => {
        said.push(String(chunk));
        return true;
      });
    const error = jest
      .spyOn(console, 'error')
      .mockImplementation((...args) => said.push(args.join(' ')));

    let data;
    try {
      data = await getFullExportConfigForSearch(name);
    } finally {
      spy.mockRestore();
      error.mockRestore();
    }

    expect(isEncryptedSecret(data.script.a.script)).toBe(true);
    expect(said.join('\n')).toContain(
      'does not look into the encrypted secrets of the export'
    );
    expect(said.join('\n')).toContain('FRODO_EXPORT_KEY');
  });

  test('a write of the command line gets the opened values, and the entries where they cannot be opened', () => {
    const data = encrypted({
      script: { a: { _id: 'a', name: 'Secret', script: PEM } },
    });
    expect(getWithOpenedSecrets(data).script.a.script).toBe(PEM);

    process.env.FRODO_EXPORT_KEY = 'another key';
    const spy = jest
      .spyOn(process.stderr, 'write')
      .mockImplementation(() => true);
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(getWithOpenedSecrets(data)).toBe(data);
    } finally {
      spy.mockRestore();
      error.mockRestore();
    }
  });
});

describe('a read through an export of the library', () => {
  test('of a journey description says nothing of the encryption', async () => {
    const before = state.getPrintHandler();
    const said = [];
    state.setPrintHandler((message) => said.push(String(message)));
    exportJourney.mockImplementation(async () => {
      state.getPrintHandler()(
        'Encrypted 2 secrets of the export (2 in nodes) with the key.',
        'warn'
      );
      state.getPrintHandler()('Another thing to know.', 'warn');
      return { trees: {} };
    });
    const out = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await expect(describeJourneys({ journeyId: 'Matrix' })).resolves.toBe(
        false
      );
    } finally {
      out.mockRestore();
      state.setPrintHandler(before);
    }

    expect(exportJourney).toHaveBeenCalledTimes(1);
    expect(said).toContain('Another thing to know.');
    expect(said.join('\n')).not.toContain('Encrypted 2 secrets');
  });

  test('says nothing of the encryption, keeps every other message and puts the handler back', async () => {
    const before = state.getPrintHandler();
    const said = [];
    const handler = (message) => said.push(message);
    state.setPrintHandler(handler);
    const say = (message) => state.getPrintHandler()(message, 'warn');
    try {
      // two reads that overlap, as the log debugger makes them
      let release;
      const slow = readWithoutEncryptionNotice(
        () => new Promise((resolve) => (release = resolve))
      );
      const quick = readWithoutEncryptionNotice(async () => {
        say('Encrypted 2 secrets of the export (2 in nodes) with the key.');
        say('Only that key opens them: an import without it leaves them.');
        say('A new master key file was made at a path.');
        return 'quick';
      });
      await expect(quick).resolves.toBe('quick');
      say('Encrypted 1 secret of the export (1 in nodes) with the key.');
      release('slow');
      await expect(slow).resolves.toBe('slow');
      expect(said).toEqual(['A new master key file was made at a path.']);
      expect(state.getPrintHandler()).toBe(handler);
      say('Encrypted 1 secret of the export (1 in nodes) with the key.');
      expect(said).toHaveLength(2);
    } finally {
      state.setPrintHandler(before);
    }
  });
});
