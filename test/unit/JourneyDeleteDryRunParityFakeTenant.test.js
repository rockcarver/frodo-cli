import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { readRequests } from '../utils/FakeAmLog.js';
import { createShellTestHome, removeShellTestHome } from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * `frodo journey delete -a` with listed journey ids that no delete request is
 * sent for: the REAL CLI of this checkout against a fake tenant
 * (test/utils/FakeAm.mjs, in a separate process) with the real library. A dry
 * run gives the exit code of the run it previews and reports the same failed
 * journeys
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0069-a-dry-run-gives-the-exit-code-of-the-run-it-previews-and-a-plan-never-asks-over-a-list-it-could-not-complete.md).
 *
 * No tenant, no secrets, no terminal; a temporary HOME keeps it away from real
 * profiles and files.
 */
const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const launch = path.join(ROOT, 'dist/launch.cjs');
const TIMEOUT = 120000;

let jwk;
beforeAll(() => {
  ensureFrodoArtifact();
  jwk = JSON.stringify(
    generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
      format: 'jwk',
    })
  );
});

/** Ids that a delete of all journeys sends no request for: the library refuses the first ones itself, its request layer the others. */
const NEVER_SENT = [
  'Zion;Login',
  'Zion?Login',
  '  ',
  'Zion#Login',
  'Zion\\Login',
  'Zion%2fLogin',
  'Zion%5cLogin',
  '..',
  '%2e%2e',
  'ZionLogin ',
  // control characters of the C0 block and DEL, raw and as an escape
  'Zion\tLogin',
  'Zion\u007fLogin',
  'Zion%00Login',
  'Zion%0aLogin',
  'Zion%7fLogin',
  // found once the escapes are decoded again
  'Zion%252fLogin',
  'Zion%255cLogin',
  '%252e%252e',
  // a dot segment behind a blank, a control character of the C1 block, a `;` or a slash
  '%20..',
  '..%3bx',
  '.\u00a0',
  '\u0085..',
  'Zion/..',
];
/**
 * Ids that are deleted, although `-i` would refuse them as no plain names: a
 * control character of the C1 block and a blank that is no space are part of a
 * name to the library.
 */
const DELETED = [
  'Plain',
  ' ZionLead',
  'Zion..Login',
  'Zion\u0085Login',
  'Zion\u009bLogin',
  'ZionLogin\u00a0',
];

/**
 * An id as a line of the run shows it: a control character (here the two of the
 * C1 block) is written out, so that it does nothing at a terminal.
 */
const shown = (id) =>
  id.replace(
    /[\u0080-\u009f]/g,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`
  );

/** A command line against a fresh tenant that holds the journeys. */
async function run(options, journeys) {
  const home = createShellTestHome();
  const record = path.join(home, 'requests.jsonl');
  const fake = await startFakeAm({
    recordPath: record,
    journey: 'service-account',
    realms: ['alpha'],
    journeys: Object.fromEntries(
      journeys.map((id, index) => [
        id,
        { [`node-${index}`]: 'ScriptedDecisionNode' },
      ])
    ),
    emptyCollections: true,
  });
  try {
    const result = cp.spawnSync(
      process.execPath,
      [
        launch,
        'journey',
        'delete',
        '-a',
        ...options,
        `http://127.0.0.1:${fake.port}/am`,
        'alpha',
        '--type',
        'cloud',
      ],
      {
        cwd: home,
        input: '',
        encoding: 'utf8',
        env: {
          ...process.env,
          HOME: home,
          FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
          FRODO_NO_CACHE: 'true',
          FRODO_NO_PROMPT: '1',
          FRODO_NO_UPDATE_CHECK: '1',
          NO_COLOR: '1',
          FRODO_HOST: '',
          FRODO_REALM: '',
          FRODO_USERNAME: '',
          FRODO_PASSWORD: '',
          FRODO_SA_ID: 'test-account',
          FRODO_SA_JWK: jwk,
          FRODO_CREDENTIAL: '',
        },
      }
    );
    const output = result.stdout + result.stderr;
    const writes = readRequests(record)
      .filter((request) => ['DELETE', 'PUT', 'PATCH'].includes(request.method))
      .map((request) => `${request.method} ${request.url.split('/trees/')[1]}`);
    return { status: result.status, output, writes };
  } finally {
    fake.stop();
    removeShellTestHome(home);
  }
}

/** The summary of the failed items: its count and the name of each item, sorted. */
function failedOf(output) {
  const lines = output.split('\n');
  const start = lines.findIndex((line) =>
    / of \d+ deletions? failed/.test(line)
  );
  if (start === -1) return { count: undefined, items: [] };
  return {
    count: lines[start],
    items: lines
      .slice(start + 1)
      .filter((line) => line.startsWith('  - '))
      .map((line) => line.slice(0, line.lastIndexOf(': ')))
      .sort(),
  };
}

describe('journey delete -a with ids that are never sent', () => {
  const journeys = [...DELETED, ...NEVER_SENT];

  test(
    'the dry run fails as the run does and names the same journeys',
    async () => {
      const dry = await run(['-d'], journeys);
      const real = await run(['-y'], journeys);

      expect(real.status).toBe(1);
      expect(dry.status).toBe(1);
      expect(dry.writes).toEqual([]);
      expect(real.writes).toHaveLength(DELETED.length);
      expect(failedOf(dry.output)).toEqual(failedOf(real.output));
      expect(failedOf(dry.output).items).toHaveLength(NEVER_SENT.length);
      for (const id of DELETED) {
        expect(dry.output).toContain(
          `Dry run: would delete journey '${shown(id)}' in realm 'alpha'.`
        );
        expect(real.output).toContain(
          `Deleted journey '${shown(id)}' in realm 'alpha'.`
        );
      }
      expect(dry.output).toContain(
        `Journeys that would be deleted: ${DELETED.length}`
      );
      expect(real.output).toContain(`Journeys deleted: ${DELETED.length}`);
      for (const id of DELETED) {
        expect(dry.output).not.toContain(
          `Journey '${shown(id)}' is listed in realm 'alpha'`
        );
      }
      expect(dry.output).not.toMatch(/would delete journey '(Zion[;?#]|\.\.')/);
    },
    TIMEOUT
  );

  test(
    'with --allow-failures both exit 0 and still name them',
    async () => {
      const dry = await run(['-d', '--allow-failures'], journeys);
      const real = await run(['-y', '--allow-failures'], journeys);

      expect([dry.status, real.status]).toEqual([0, 0]);
      expect(failedOf(dry.output)).toEqual(failedOf(real.output));
    },
    TIMEOUT
  );

  test(
    'without such an id the dry run and the run exit 0 and report no failure',
    async () => {
      const dry = await run(['-d'], DELETED);
      const real = await run(['-y'], DELETED);

      expect([dry.status, real.status]).toEqual([0, 0]);
      expect(dry.output).not.toContain('failed');
      expect(real.output).not.toContain('failed');
    },
    TIMEOUT
  );
});
