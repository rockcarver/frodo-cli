import fs from 'fs';
import { fileURLToPath } from 'url';
import { refuseInvalidSelectors } from '../../src/cli/SelectorOption.ts';
import {
  extractExamples,
  fullName,
  loadCommandTree,
  renderFullHelp,
} from '../utils/CommandExamples.js';

/**
 * The regular `delete` commands that have the guard of the delete commands
 * (they ask first: https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md; it runs every operation and then fails if any failed: https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md; the code sets the exit code: https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0033-code-sets-the-exit-code-and-returns-instead-of-exiting.md): `-d, --dry-run`, `-y, --yes`, `-a`,
 * `--allow-failures`, the refusal before the login that names `--dry-run`, the
 * plan before the question, an empty selector refused before the login by the
 * check of the selectors, usage examples that carry `-y` or `-d` on every `-a`. The guard
 * itself is checked through the real CLI by
 * test/client_cli/en/bulk-delete-guard.test.js and the cases of
 * RegularDeleteCommands.test.js and RegularDeleteFakeTenant.test.js; this file
 * checks that no command of the table escapes it. A command joins the table in
 * the commit that gives it the guard; the commands of later batches append rows.
 *
 * `file` is the command file under src/cli, `selectors` the options that name
 * one object (their value is never empty), `all` how the command spells "all".
 */
const AT_PAR = {
  'frodo service delete': {
    file: 'service/service-delete.ts',
    selectors: ['-i'],
    all: ['-a', '--all'],
  },
  'frodo oauth cimd delete': {
    file: 'oauth/oauth-cimd-delete.ts',
    selectors: ['-i'],
    all: ['-a', '--all'],
    // not among the rows of bulk-delete-guard.test.js: the refusal is asserted by its own tests
    guardTest: 'CIMDProfileFakeAm.test.js',
  },
  'frodo oauth issuer delete': {
    file: 'oauth/oauth-issuer-delete.ts',
    selectors: ['-i'],
    all: ['-a', '--all'],
    guardTest: 'TrustedIssuerFakeAm.test.js',
  },
  'frodo secretstore mapping delete': {
    file: 'secretstore/secretstore-mapping-delete.ts',
    selectors: ['-i', '-s'],
    all: ['-a', '--all'],
  },
  'frodo script delete': {
    file: 'script/script-delete.ts',
    selectors: ['-i', '-n'],
    all: ['-a', '--all'],
  },
  'frodo theme delete': {
    file: 'theme/theme-delete.ts',
    selectors: ['-i', '-n'],
    all: ['-a', '--all'],
  },
  'frodo node delete': {
    file: 'node/node-delete.ts',
    selectors: ['-i', '-n'],
    all: ['-a', '--all'],
  },
  'frodo email template delete': {
    file: 'email/email-template-delete.ts',
    selectors: ['-i'],
    all: ['-a', '--all'],
  },
  'frodo esv secret delete': {
    file: 'esv/esv-secret-delete.ts',
    selectors: ['-i'],
    all: ['-a', '--all'],
  },
  'frodo esv variable delete': {
    file: 'esv/esv-variable-delete.ts',
    selectors: ['-i'],
    all: ['-a', '--all'],
  },
  'frodo idm locale delete': {
    file: 'idm/idm-locale-delete.ts',
    selectors: ['-i'],
    all: ['-a', '--all'],
  },
  'frodo idm schedule delete': {
    file: 'idm/idm-schedule-delete.ts',
    selectors: ['-i'],
    all: ['-a', '--all'],
  },
  'frodo idm endpoint delete': {
    file: 'idm/idm-endpoint-delete.ts',
    selectors: ['-i'],
    all: ['-a', '--all'],
  },
  'frodo idm terms-and-conditions delete': {
    file: 'idm/idm-terms-and-conditions-delete.ts',
    selectors: ['-i'],
    all: ['-a', '--all'],
  },
  'frodo service cors delete': {
    file: 'service/service-cors-delete.ts',
    selectors: ['-i'],
    all: ['-a', '--all'],
  },
  'frodo log exporter delete': {
    file: 'log/log-exporter-delete.ts',
    selectors: ['-i'],
    all: ['-a', '--all'],
  },
  'frodo oauth publisher delete': {
    file: 'oauth/oauth-publisher-delete.ts',
    selectors: ['-i'],
    all: ['-a', '--all'],
  },
  'frodo role delete': {
    file: 'role/role-delete.ts',
    selectors: ['-i', '-n'],
    all: ['-a', '--all'],
  },
  'frodo saml cot delete': {
    file: 'saml/saml-cot-delete.ts',
    selectors: ['-i'],
    all: ['-a', '--all'],
  },
  'frodo iga scope delete': {
    file: 'iga/scope/iga-scope-delete.ts',
    selectors: ['-i', '-n'],
    all: ['-a', '--all'],
  },
  'frodo iga event delete': {
    file: 'iga/event/iga-event-delete.ts',
    selectors: ['-i', '-n'],
    all: ['-a', '--all'],
  },
};

const cliDirectory = new URL('../../src/cli/', import.meta.url);
const guardTestSource = fs.readFileSync(
  fileURLToPath(
    new URL('../client_cli/en/bulk-delete-guard.test.js', import.meta.url)
  ),
  'utf8'
);
/** The block of the guard test that lists the commands that name `--dry-run` in their refusal and are not refused with `-d`. */
const dryRunBlock = guardTestSource.slice(
  guardTestSource.indexOf('const WITH_DRY_RUN = ['),
  guardTestSource.indexOf(
    '];',
    guardTestSource.indexOf('const WITH_DRY_RUN = [')
  )
);

/**
 * The commands that name `--dry-run` in their refusal and have no row in the
 * table: their own command tests check the same things (the guard sequence, the
 * plan, the empty selector, the examples) with the extras that only they have
 * (`--force`, `--keep-links`).
 */
const OWN_TESTS = {
  // the delete of the whole configuration: no selector, no `-a`; its guard is asserted by its own tests
  'config delete': 'ConfigDeleteFakeTenant.test.js',
  'connector delete': 'ConnectorDeleteCommand.test.js',
  'connector server delete': 'ConnectorServerDeleteCommand.test.js',
  'mapping delete': 'MappingDeleteCommand.test.js',
  'journey delete': 'JourneyDeleteCommand.test.js',
  'app delete': 'AppDeleteCommand.test.js',
  // the deletes whose dry run is checked through the real CLI against a fake tenant, one row each
  ...Object.fromEntries(
    [
      'agent ai delete',
      'agent delete',
      'agent gateway delete',
      'agent java delete',
      'agent web delete',
      'aiagent delete',
      'authz policy delete',
      'authz set delete',
      'authz type delete',
      'idm remote-proxy delete',
      'iga workflow delete',
      'journey prune',
      'log key delete',
      'oauth client delete',
      'saml delete',
      'secretstore delete',
      'secretstore mapping alias delete',
    ].map((name) => [name, 'DryRunDeleteFakeTenant.test.js'])
  ),
};

const originalArgv = process.argv;
let leaves;

beforeAll(async () => {
  process.argv = [...originalArgv, '--help-all'];
  ({ leaves } = await loadCommandTree());
});

afterAll(() => {
  process.argv = originalArgv;
});

const commandOf = (name) => leaves.find((leaf) => fullName(leaf) === name);
const sourceOf = (row) =>
  fs.readFileSync(fileURLToPath(new URL(row.file, cliDirectory)), 'utf8');
const rows = Object.entries(AT_PAR);

describe('the regular delete commands that have the guard', () => {
  test.each(rows)('%s is in the command tree', (name) => {
    expect(commandOf(name)).toBeDefined();
  });

  test.each(rows)(
    '%s has -d, --dry-run (short and long), -y, -a and --allow-failures',
    (name, row) => {
      const command = commandOf(name);
      const flags = command.options.map((option) => option.flags);
      expect(command.options.map((option) => option.long)).toEqual(
        expect.arrayContaining(['--dry-run', '--yes', '--allow-failures'])
      );
      expect(flags.some((flag) => /^-d, --dry-run\b/.test(flag))).toBe(true);
      expect(flags.some((flag) => /^-y, --yes\b/.test(flag))).toBe(true);
      expect(command.options.some((option) => option.long === row.all[1])).toBe(
        true
      );
    }
  );

  test.each(rows)(
    '%s refuses before the login (checkBulkDelete), logs in, then asks (confirmBulkDelete), and never switches the preview off',
    (name, row) => {
      const source = sourceOf(row);
      const check = source.indexOf('checkBulkDelete(');
      const login = source.indexOf('getTokens(');
      const confirm = source.indexOf('confirmBulkDelete(');
      expect({ name, check: check >= 0, confirm: confirm >= 0 }).toEqual({
        name,
        check: true,
        confirm: true,
      });
      expect({ name, order: check < login && login < confirm }).toEqual({
        name,
        order: true,
      });
      // a refusal that does not name --dry-run is a command without a preview
      expect(source).not.toMatch(/dryRunAvailable:\s*false/);
      // the preview option reaches the guard
      expect(source).toMatch(/dryRun:\s*options\.dryRun/);
    }
  );

  test('every command that names --dry-run in its refusal is a row of the table, or has a command test of its own', () => {
    const listed = [...dryRunBlock.matchAll(/'([a-z][^']*)'/g)].map(
      (match) => `frodo ${match[1]}`
    );
    const missing = listed.filter(
      (name) =>
        !AT_PAR[name] &&
        !(
          OWN_TESTS[name.replace(/^frodo /, '')] &&
          fs.existsSync(
            fileURLToPath(
              new URL(
                `../unit/${OWN_TESTS[name.replace(/^frodo /, '')]}`,
                import.meta.url
              )
            )
          )
        )
    );
    expect(missing).toEqual([]);
  });

  test.each(rows)(
    '%s refuses an empty value of its selector options before the login, with the one message of an empty value',
    (name, row) => {
      const command = commandOf(name);
      command.exitOverride();
      command.configureOutput({ writeOut: () => {}, writeErr: () => {} });
      for (const selector of row.selectors) {
        const option = command.options.find(
          (candidate) => candidate.short === selector
        );
        expect({ name, selector, option: option !== undefined }).toEqual({
          name,
          selector,
          option: true,
        });
        // selectorOption() leaves the empty value to the check, which says it once, on every command that is checked
        expect({ name, selector, parser: option.parseArg?.name }).toEqual({
          name,
          selector,
          parser: 'emptyValueIsLeftToTheCheck',
        });
        const attribute = option.attributeName();
        const previous = command.getOptionValue(attribute);
        const source = command.getOptionValueSource(attribute);
        command.setOptionValueWithSource(attribute, '', 'cli');
        let refusal;
        try {
          refuseInvalidSelectors(command);
        } catch (error) {
          refusal = error;
        } finally {
          command.setOptionValueWithSource(attribute, previous, source);
        }
        expect({
          name,
          selector,
          code: refusal?.code,
          exitCode: refusal?.exitCode,
          says: /The value must not be empty or blank/.test(
            refusal?.message ?? ''
          ),
        }).toEqual({
          name,
          selector,
          code: 'commander.invalidArgument',
          exitCode: 1,
          says: true,
        });
      }
    }
  );

  test.each(rows)(
    '%s is in the guard test of the real CLI with a refusal that names --dry-run',
    (name, row) => {
      if (row.guardTest) {
        // a command outside the table of bulk-delete-guard.test.js: its own
        // fake tenant test refuses -a before the login and says --dry-run
        const own = fs.readFileSync(
          fileURLToPath(new URL(`../unit/${row.guardTest}`, import.meta.url)),
          'utf8'
        );
        expect(own).toMatch(
          /refused before the login: the error names --yes and --dry-run/
        );
        return;
      }
      const shortName = name.replace(/^frodo /, '');
      expect(dryRunBlock).toContain(`'${shortName}'`);
    }
  );

  test.each(rows)(
    '%s: every usage example that deletes all carries -y or -d, and one example is a dry run',
    (name, row) => {
      const examples = extractExamples(renderFullHelp(commandOf(name)));
      expect(examples.length).toBeGreaterThan(0);
      const words = (line) => line.split(/\s+/);
      for (const example of examples.filter((line) =>
        words(line).some((word) => row.all.includes(word))
      )) {
        expect({
          example,
          safe: /\s(-y|--yes|-d|--dry-run)(\s|$)/.test(example),
        }).toEqual({
          example,
          safe: true,
        });
      }
      expect(
        examples.some((line) =>
          words(line).some((word) => ['-d', '--dry-run'].includes(word))
        )
      ).toBe(true);
    }
  );
});
