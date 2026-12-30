import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import path from 'path';
import { binaryPath, ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { readRequests } from '../utils/FakeAmLog.js';
import { replayScreen } from '../utils/ScreenReplay.js';
import {
  createShellTestHome,
  removeShellTestHome,
  runShellScenario,
} from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * The yes/no question that guards a delete, an apply and a prune, on a real
 * terminal. It is the packaged `@inquirer/confirm` prompt, used as it comes
 * at eight places in seven files, all of which pass the message and
 * `default: false`. The unit tests of those places replace the package, so
 * none of them sees how the question looks, which answers it takes, or what a
 * key it does not know does. These tests record that, key by key, so that a
 * change below the callers, such as a new major version of the package or of
 * `@inquirer/core`, shows up here and not in front of a person who is about to
 * delete something.
 *
 * The question is not one of the framed prompts: a confirmation is a consent
 * check once the command is complete, which the record on framed prompts
 * leaves out of its rule
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0035-every-prompt-is-drawn-as-the-framed-prompt.md,
 * "A yes or no confirmation is not covered"). So today it has no Navigate
 * menu, no box and no footer, and ESC does nothing at it, not even a double
 * ESC. The tests say so, because it is what the package does.
 *
 * `role delete -a` stands for the callers of `BulkDeleteGuard`, with the
 * answers of the whole keyboard; `journey prune` and the `--clean` of
 * `config import` and `service import` are more of them and `feature install`
 * asks the package with a message of its own, each with the answers that
 * matter for them. The tenant is a fake one in a process of its own, and
 * its request log is the proof of what was deleted. The commands run `dist/`:
 * build with `npx tsdown` first.
 */
const hasPty =
  process.platform !== 'win32' &&
  cp.spawnSync('python3', ['-c', 'import pty']).status === 0;
const suite = hasPty ? describe : describe.skip;

const TIMEOUT = 120000;
const noCredentials = {
  FRODO_HOST: '',
  FRODO_REALM: '',
  FRODO_USERNAME: '',
  FRODO_PASSWORD: '',
  FRODO_SA_ID: '',
  FRODO_SA_JWK: '',
  FRODO_CREDENTIAL: '',
  FRODO_NO_PROMPT: '',
  NO_COLOR: '__FRODO_PTY_DELETE__',
};
const waitFor = (regex) => ({ type: 'wait_plain', regex, timeoutMs: 30000 });
const settle = { type: 'sleep', ms: 400 };
const finish = [
  { type: 'wait_exit', timeoutMs: 30000 },
  { type: 'sleep', ms: 300 },
];
const key = (name) => ({ type: 'key', name });
const type = (text) => ({ type: 'send', text });

/** The line the question of a delete of all internal roles is, as the plain text shows it. */
const QUESTION =
  '? Delete all internal roles except the internal system roles? This cannot be undone. Continue? (y/N)';
const ANSWERED = (answer) =>
  `✔ Delete all internal roles except the internal system roles? This cannot be undone. Continue? ${answer}`;
const DELETE_AUDITORS = 'DELETE /openidm/internal/role/a1';

suite('the confirm of a delete, on a real terminal', () => {
  let home;
  let recordPath;
  let fakeAm;
  let jwk;

  beforeAll(() => {
    ensureFrodoArtifact();
    jwk = JSON.stringify(
      generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
        format: 'jwk',
      })
    );
  });

  beforeEach(async () => {
    home = createShellTestHome();
    recordPath = path.join(home, 'requests.jsonl');
    fakeAm = await startFakeAm({
      recordPath,
      journey: 'service-account',
      internalRoles: [
        { _id: 'openidm-admin', name: 'openidm-admin', privileges: [] },
        { _id: 'a1', name: 'zion-auditors', privileges: [] },
      ],
      journeys: { Login: { n1: 'UsernameCollectorNode' } },
      nodes: {
        orphan1: 'PasswordCollectorNode',
        orphan2: 'UsernameCollectorNode',
      },
      features: [
        {
          _id: 'widgets',
          installedVersion: null,
          availableVersions: ['1.0.0'],
        },
      ],
    });
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    removeShellTestHome(home);
  });

  /** Runs `frodo <command> <host> ...` on a terminal against the fake tenant with these actions. */
  const run = (command, actions, { env = {}, program, wrap } = {}) =>
    runShellScenario({
      homeDir: home,
      allowPrompting: true,
      env: {
        ...noCredentials,
        FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
        FRODO_SA_ID: 'test-account',
        FRODO_SA_JWK: jwk,
        ...env,
      },
      binary: program,
      args: [
        ...(wrap ?? []),
        ...command.flatMap((word) =>
          word === '<host>' ? [`http://127.0.0.1:${fakeAm.port}/am`] : [word]
        ),
      ],
      actions,
    });
  const writes = () =>
    readRequests(recordPath)
      .filter((request) => ['DELETE', 'PUT', 'PATCH'].includes(request.method))
      .map((request) => `${request.method} ${request.url}`);

  /** `role delete -a`: the plan is shown, then the question of `BulkDeleteGuard`. */
  const ROLE_DELETE = [
    'role',
    'delete',
    '-a',
    '<host>',
    'alpha',
    '--type',
    'cloud',
  ];
  const ask = (keys, options) =>
    run(
      ROLE_DELETE,
      [waitFor('Continue\\?'), settle, ...keys, ...finish],
      options
    );
  /** The lines of the screen that the run leaves, without the blank ones. */
  const screenOf = (result) =>
    replayScreen(result.rawOutput)
      .map((line) => line.trimEnd())
      .filter(Boolean);

  test(
    'is one plain line under the warning: the message, the answers with the capital on the default, and no frame around it',
    () => {
      const result = run(ROLE_DELETE, [
        waitFor('Continue\\?'),
        settle,
        { type: 'capture', label: 'asked' },
        key('enter'),
        ...finish,
      ]);
      const asked = result.captures.asked.plain;
      expect(asked).toContain(QUESTION);
      // the question is the last thing on the screen and the cursor waits after it
      expect(asked.trimEnd().endsWith('(y/N)')).toBe(true);
      // directly after it, with no blank in between: the last sequence places
      // the cursor in the column that follows the question (columns count from 1)
      expect(
        result.captures.asked.raw.endsWith(`\x1b[${QUESTION.length + 1}G`)
      ).toBe(true);
      // the warning is the line above it
      const lines = asked.split('\n');
      expect(lines[lines.findIndex((line) => line.startsWith('? ')) - 1]).toBe(
        `This permanently deletes all internal roles except the internal system roles from http://127.0.0.1:${fakeAm.port}/am.`
      );
      // not one of the frames of the pickers: no menu, no box, no footer
      for (const frame of ['Navigate', '┌', '└', '│', 'frodo role delete ']) {
        expect(asked).not.toContain(frame);
      }
    },
    TIMEOUT
  );

  test(
    'once answered the line is replaced by the answer, and what stays on the screen is that line and the output that follows',
    () => {
      const no = ask([key('enter')]);
      expect(screenOf(no).slice(-2)).toEqual([
        ANSWERED('No'),
        'Delete aborted.',
      ]);
      expect(screenOf(no).join('\n')).not.toContain('(y/N)');
      const yes = ask([type('y'), key('enter')]);
      expect(screenOf(yes)).toContain(ANSWERED('Yes'));
      expect(screenOf(yes).join('\n')).not.toContain('(y/N)');
      expect(screenOf(yes).at(-1)).toBe(
        'Deleting internal role: zion-auditors'
      );
    },
    TIMEOUT
  );

  // what is typed, what it answers; Enter is pressed after it
  const ANSWERS = [
    ['', 'No'],
    ['y', 'Yes'],
    ['Y', 'Yes'],
    ['yes', 'Yes'],
    ['YES', 'Yes'],
    ['ye', 'Yes'],
    [' y ', 'Yes'],
    ['n', 'No'],
    ['N', 'No'],
    ['no', 'No'],
    ['No', 'No'],
  ];
  test.each(ANSWERS)(
    'Enter after %j answers %s',
    (typed, answer) => {
      const result = ask([...(typed ? [type(typed)] : []), key('enter')]);
      expect(result.plainOutput).toContain(ANSWERED(answer));
      if (answer === 'Yes') {
        expect(result.exitCode).toBe(0);
        expect(writes()).toEqual([DELETE_AUDITORS]);
        expect(result.plainOutput).not.toContain('Delete aborted.');
      } else {
        // the default is no, and a no is not a failure that says anything but this
        expect(result.exitCode).toBe(1);
        expect(writes()).toEqual([]);
        expect(result.plainOutput).toContain('Delete aborted.');
      }
    },
    TIMEOUT
  );

  test(
    'an answer that is neither yes nor no is refused with a line under the question, the typed text stays, and the next Enter reads what is there',
    () => {
      const result = ask([
        type('x'),
        key('enter'),
        { type: 'sleep', ms: 400 },
        { type: 'capture', label: 'refused' },
        // the text stayed: a second letter would be added to it, so it is erased first
        key('backspace'),
        type('maybe'),
        key('enter'),
        { type: 'sleep', ms: 400 },
        { type: 'capture', label: 'refused again' },
        ...Array.from({ length: 5 }, () => key('backspace')),
        type('yes'),
        key('enter'),
      ]);
      const refused = result.captures.refused.plain;
      expect(refused).toContain(
        `${QUESTION} x\n> You must answer with "Yes" or "No"`
      );
      // nothing was decided
      expect(refused).not.toContain('✔');
      expect(result.captures['refused again'].plain).toContain(
        `${QUESTION} maybe\n> You must answer with "Yes" or "No"`
      );
      expect(result.plainOutput).toContain(ANSWERED('Yes'));
      expect(result.exitCode).toBe(0);
      expect(writes()).toEqual([DELETE_AUDITORS]);
    },
    TIMEOUT
  );

  test(
    'the typed text stays in the line that is read after a refusal: one Backspace takes a letter off it and Enter reads what is left',
    () => {
      // `yy` is neither yes nor no (it is not the start of either word). If the
      // refusal threw the text away, the Backspace would have nothing to take
      // off and Enter would read an empty line, which is the default, no.
      const result = ask([
        type('yy'),
        key('enter'),
        { type: 'wait_quiet' },
        { type: 'capture', label: 'refused' },
        key('backspace'),
        key('enter'),
      ]);
      expect(result.captures.refused.plain).toContain(
        `${QUESTION} yy\n> You must answer with "Yes" or "No"`
      );
      expect(result.plainOutput).toContain(ANSWERED('Yes'));
      expect(result.exitCode).toBe(0);
      expect(writes()).toEqual([DELETE_AUDITORS]);
    },
    TIMEOUT
  );

  test(
    'Tab writes the answer the text does not say: Yes for an empty line that defaults to no, then No, then Yes; Enter takes what is written',
    () => {
      const result = ask([
        key('tab'),
        { type: 'sleep', ms: 300 },
        { type: 'capture', label: 'once' },
        key('tab'),
        { type: 'sleep', ms: 300 },
        { type: 'capture', label: 'twice' },
        key('tab'),
        { type: 'sleep', ms: 300 },
        { type: 'capture', label: 'thrice' },
        key('tab'),
        { type: 'sleep', ms: 300 },
        key('enter'),
      ]);
      // the line is redrawn in place at each key: the screen has the last drawing
      const lastLine = (label) =>
        replayScreen(result.captures[label].raw)
          .map((line) => line.trimEnd())
          .filter(Boolean)
          .pop();
      expect(lastLine('once')).toBe(`${QUESTION} Yes`);
      expect(lastLine('twice')).toBe(`${QUESTION} No`);
      expect(lastLine('thrice')).toBe(`${QUESTION} Yes`);
      // the fourth Tab wrote No, and Enter took it
      expect(result.plainOutput).toContain(ANSWERED('No'));
      expect(result.exitCode).toBe(1);
      expect(writes()).toEqual([]);
    },
    TIMEOUT
  );

  test(
    'a Yes that Tab wrote is a Yes',
    () => {
      const result = ask([
        key('tab'),
        { type: 'sleep', ms: 300 },
        key('enter'),
      ]);
      expect(result.plainOutput).toContain(ANSWERED('Yes'));
      expect(result.exitCode).toBe(0);
      expect(writes()).toEqual([DELETE_AUDITORS]);
    },
    TIMEOUT
  );

  test(
    'ESC does nothing at the question, once or twice, and there is no exit all: the question stays open until it is answered',
    () => {
      const result = ask([
        key('escape'),
        { type: 'sleep', ms: 400 },
        key('escape'),
        key('escape'),
        { type: 'sleep', ms: 600 },
        { type: 'capture', label: 'after' },
        type('n'),
        key('enter'),
      ]);
      const after = result.captures.after.plain;
      // still asking: not answered, not cancelled, nothing said about it
      expect(after.trimEnd().endsWith('(y/N)')).toBe(true);
      expect(after).not.toContain('✔');
      expect(after).not.toContain('aborted');
      expect(after).not.toContain('cancelled');
      // it was answered with the keys after the ESCs
      expect(result.plainOutput).toContain(ANSWERED('No'));
      expect(result.plainOutput).toContain('Delete aborted.');
      expect(result.exitCode).toBe(1);
      expect(writes()).toEqual([]);
    },
    TIMEOUT
  );

  test(
    'ESC then Enter is the default answer, no',
    () => {
      const result = ask([
        key('escape'),
        { type: 'sleep', ms: 400 },
        key('enter'),
      ]);
      expect(result.plainOutput).toContain(ANSWERED('No'));
      expect(result.exitCode).toBe(1);
      expect(writes()).toEqual([]);
    },
    TIMEOUT
  );

  // what a key that leaves does to the command and to the terminal
  test.each([
    ['Ctrl+C', 'ctrl_c', 'SIGINT', 130],
    ['Ctrl+D', 'ctrl_d', 'EOF', 1],
  ])(
    '%s leaves: the command says the prompt was force closed, nothing is deleted, and the terminal is left with a cursor',
    (_name, keyName, reason, exitCode) => {
      const result = ask([key(keyName)]);
      // Ctrl+C is an interrupt (record 0074), the end of input is no answer
      expect(result.exitCode).toBe(exitCode);
      expect(result.exitSignal).toBeNull();
      expect(result.plainOutput).toContain(
        `${QUESTION}\nUser force closed the prompt with ${reason}`
      );
      expect(result.plainOutput).not.toContain('Delete aborted.');
      expect(result.plainOutput).not.toContain('✔');
      expect(writes()).toEqual([]);
      // the cursor was shown last: the prompt did not leave it hidden
      expect(result.rawOutput.lastIndexOf('\x1b[?25h')).toBeGreaterThan(
        result.rawOutput.lastIndexOf('\x1b[?25l')
      );
    },
    TIMEOUT
  );

  describe('without a terminal to ask on', () => {
    const REFUSAL =
      'Refusing to delete all internal roles except the internal system roles without confirmation: there is no interactive terminal to ask. Pass -y/--yes to delete without asking, or --dry-run to only show what would be deleted.';
    const expectRefused = (result) => {
      expect(result.exitCode).toBe(1);
      expect(result.plainOutput).toContain(REFUSAL);
      // the question is not asked: it would never be answered
      expect(result.plainOutput).not.toContain('Continue?');
      expect(result.plainOutput).not.toContain('(y/N)');
      expect(writes()).toEqual([]);
    };

    test(
      'standard input that is /dev/null: the guard refuses before the question is opened',
      () => {
        expectRefused(
          run(ROLE_DELETE, finish, {
            program: '/bin/sh',
            wrap: ['-c', 'exec "$0" "$@" < /dev/null', binaryPath],
          })
        );
      },
      TIMEOUT
    );

    test(
      'standard input that is a pipe with a y in it: the y is not an answer, the guard refuses',
      () => {
        expectRefused(
          run(ROLE_DELETE, finish, {
            program: '/bin/sh',
            wrap: ['-c', 'echo y | exec "$0" "$@"', binaryPath],
          })
        );
      },
      TIMEOUT
    );

    test(
      'on a terminal with prompting switched off (FRODO_NO_PROMPT): the same refusal',
      () => {
        expectRefused(
          run(ROLE_DELETE, finish, { env: { FRODO_NO_PROMPT: '1' } })
        );
      },
      TIMEOUT
    );
  });

  describe('the other callers of the package', () => {
    const PRUNE = ['journey', 'prune', '<host>', 'alpha', '--type', 'cloud'];
    const PRUNE_QUESTION =
      '? Delete 2 orphaned nodes? This cannot be undone. Continue? (y/N)';
    const prune = (keys) =>
      run(PRUNE, [waitFor('Continue\\?'), settle, ...keys, ...finish]);
    const pruned = () => writes().filter((write) => write.startsWith('DELETE'));

    test(
      'journey prune asks through the guard, after its plan: Enter and n delete nothing, y deletes the orphaned nodes',
      () => {
        const enter = prune([key('enter')]);
        expect(enter.plainOutput).toContain('Plan (nothing is deleted yet):');
        expect(enter.plainOutput).toContain('orphan1');
        expect(enter.plainOutput).toContain(PRUNE_QUESTION);
        expect(enter.plainOutput).toContain('Delete aborted.');
        // a no is exit code 1, as at every delete behind the guard
        expect(enter.exitCode).toBe(1);
        expect(pruned()).toEqual([]);
        // it has no frame either
        expect(enter.plainOutput).not.toContain('Navigate');

        const yes = prune([type('y'), key('enter')]);
        expect(yes.plainOutput).toContain('Removed 2 orphaned nodes.');
        expect(yes.exitCode).toBe(0);
        expect(pruned()).toHaveLength(2);
      },
      TIMEOUT
    );

    test(
      'journey prune: Ctrl+C leaves with the force closed message and deletes nothing',
      () => {
        const result = prune([key('ctrl_c')]);
        expect(result.plainOutput).toContain(
          `${PRUNE_QUESTION}\nUser force closed the prompt with SIGINT`
        );
        expect(result.exitCode).toBe(130);
        expect(pruned()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'feature install asks with a message of its own and a hint of its own in it: n and Enter abort, nothing is installed',
      () => {
        const install = (keys) =>
          run(
            [
              'feature',
              'install',
              '-i',
              'widgets',
              '<host>',
              '--type',
              'cloud',
            ],
            [waitFor('Continue\\?'), settle, ...keys, ...finish]
          );
        const question =
          '? Install feature "widgets"? This cannot be undone. Continue? (y|n): (y/N)';
        for (const keys of [[type('n'), key('enter')], [key('enter')]]) {
          const result = install(keys);
          expect(result.plainOutput).toContain(question);
          expect(result.plainOutput).toContain(
            '✔ Install feature "widgets"? This cannot be undone. Continue? (y|n): No'
          );
          expect(result.plainOutput).toContain('Install aborted.');
          expect(result.exitCode).toBe(1);
          expect(
            readRequests(recordPath).filter(({ url }) =>
              url.includes('_action=install')
            )
          ).toEqual([]);
        }
      },
      TIMEOUT
    );
  });

  describe('the --clean of an import', () => {
    const CLEAN_QUESTION =
      '? Delete the services of the import and write them again? Continue? (y/N)';
    const SERVICE = 'SocialIdentityProviders';
    let data;

    beforeEach(async () => {
      fakeAm.stop();
      fakeAm = await startFakeAm({
        recordPath,
        journey: 'service-account',
        acceptWrites: true,
        realmServices: { realms: { alpha: [{ _id: SERVICE }] } },
      });
      data = path.join(home, 'data');
      const file = JSON.stringify({
        service: {
          [SERVICE]: {
            _id: '',
            _type: { _id: SERVICE },
            // the library writes a service of a file only to the realm it names
            location: 'alpha',
            enabled: true,
            nextDescendents: [],
          },
        },
      });
      // `service import -A` reads the folder, `config import -A` its realm folders
      for (const folder of ['', 'realm/root-alpha/service']) {
        fs.mkdirSync(path.join(data, folder), { recursive: true });
        fs.writeFileSync(path.join(data, folder, 'x.service.json'), file);
      }
    });

    test.each([['config'], ['service']])(
      '%s import --clean asks first: Enter and n change nothing, y deletes the service and writes it again',
      (group) => {
        const importing = (keys) =>
          run(
            [
              group,
              'import',
              '-A',
              '-D',
              data,
              '--clean',
              '<host>',
              'alpha',
              '--type',
              'cloud',
            ],
            [waitFor('Continue\\?'), settle, ...keys, ...finish]
          );
        for (const keys of [[key('enter')], [type('n'), key('enter')]]) {
          const refused = importing(keys);
          expect(refused.plainOutput).toContain(
            '--clean deletes each service that the import holds and then writes it again.'
          );
          expect(refused.plainOutput).toContain(CLEAN_QUESTION);
          expect(refused.exitCode).toBe(1);
          expect(writes()).toEqual([]);
        }

        const agreed = importing([type('y'), key('enter')]);
        expect(agreed.exitCode).toBe(0);
        expect(writes()).toEqual(
          expect.arrayContaining([
            expect.stringMatching(new RegExp(`^DELETE .*${SERVICE}`)),
            expect.stringMatching(new RegExp(`^PUT .*${SERVICE}`)),
          ])
        );
      },
      TIMEOUT
    );
  });

  describe('standard input that is not a terminal', () => {
    const PRUNE = ['journey', 'prune', '<host>', 'alpha', '--type', 'cloud'];
    const pruned = () => writes().filter((write) => write.startsWith('DELETE'));

    test.each([
      ['a pipe with a y in it', 'echo y | exec "$0" "$@"'],
      ['standard input that is /dev/null', 'exec "$0" "$@" < /dev/null'],
    ])(
      '%s: journey prune is refused by the guard, nothing is read and nothing is deleted',
      (_name, script) => {
        const result = run(PRUNE, finish, {
          program: '/bin/sh',
          wrap: ['-c', script, binaryPath],
        });
        expect(result.plainOutput).toContain(
          'Refusing to delete all orphaned nodes without confirmation'
        );
        expect(result.plainOutput).not.toContain('(y/N)');
        expect(result.exitCode).toBe(1);
        expect(pruned()).toEqual([]);
        expect(readRequests(recordPath)).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'feature install has a guard of its own: without a terminal it refuses with its own text before it asks, and installs nothing',
      () => {
        const result = run(
          ['feature', 'install', '-i', 'widgets', '<host>', '--type', 'cloud'],
          finish,
          {
            program: '/bin/sh',
            wrap: ['-c', 'exec "$0" "$@" < /dev/null', binaryPath],
          }
        );
        expect(result.plainOutput).toContain(
          'Refusing to prompt for confirmation without an interactive terminal. Use -y/--yes to proceed non-interactively.'
        );
        expect(result.plainOutput).not.toContain('Continue?');
        expect(result.plainOutput).not.toContain('(y/N)');
        expect(result.exitCode).toBe(1);
        expect(
          readRequests(recordPath).filter(({ url }) =>
            url.includes('_action=install')
          )
        ).toEqual([]);
      },
      TIMEOUT
    );
  });
});
