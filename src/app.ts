// Patch node:readline's createInterface (short escape-sequence horizon
// -- see EscapeSequenceTimeout.ts) BEFORE any prompt mounts: the apply
// call sits after the imports (prettier's import sort) but before
// parseAsync, and no createInterface call happens until a prompt mounts
// during parse -- import TIME is irrelevant, first CALL is what counts.
// (The eslint rule that wants imports first is disabled for the call's
// placement, not the imports.)
/* eslint-disable import-x/first */
import { isatty } from 'node:tty';
import { frodo, state } from '@rockcarver/frodo-lib';
// commands
import admin from './cli/admin/admin';
import agent from './cli/agent/agent';
import aiagent from './cli/aiagent/aiagent';
import app from './cli/app/app';
import authn from './cli/authn/authn';
import authz from './cli/authz/authz';
import config from './cli/config/config';
import conn from './cli/conn/conn';
import connector from './cli/connector/connector';
import directConfigSession from './cli/dcc/dcc';
import debug from './cli/debug/debug';
import email from './cli/email/email';
import esv from './cli/esv/esv';
import feature from './cli/feature/feature';
// enable sample command template.
// import something from './cli/_template/something';
import {
  formatGlobalEnvironmentVariables,
  FrodoStubCommand,
  isFullHelpRequested,
  normalizeExpandedHelpArgv,
} from './cli/FrodoCommand';
import idm from './cli/idm/idm';
import idp from './cli/idp/idp';
import iga from './cli/iga/iga';
import info from './cli/info/info';
import journey from './cli/journey/journey';
import log from './cli/log/log';
import login from './cli/login/login';
import mapping from './cli/mapping/mapping';
import mcp from './cli/mcp/mcp';
import node from './cli/node/node';
import oauth from './cli/oauth/oauth';
import realm from './cli/realm/realm';
import role from './cli/role/role';
import saml from './cli/saml/saml';
import script from './cli/script/script';
import secretstore from './cli/secretstore/secretstore';
import security from './cli/security/security';
import server from './cli/server/server';
import service from './cli/service/service';
import session from './cli/session/session';
import settings from './cli/settings/settings';
import shell from './cli/shell/shell';
import theme from './cli/theme/theme';
import { applyAirGapSwitchToState } from './ops/AirGapOps';
import { applyPqcSwitchToState } from './ops/PqcOps';
import { ENGINE_WORKER_ENV, startsAsEngine } from './ops/ShellWebServerOps';
import { enableTemplateCatalogCache } from './utils/domain/ApplicationTemplateSource';
import {
  liveSecrets,
  scrubKnownValues,
  sensitiveNames,
} from './utils/domain/McpResultScrub';
import { applyEscapeSequenceTimeout } from './utils/interactive/EscapeSequenceTimeout';
// The double-ESC exit-all unwind signal (consumers throw it; the
// top-level catch below ends the session on it).
import { EXIT_ALL_SIGNAL } from './utils/interactive/ExitAll';
import { reportNamesTakenFromEnvironment } from './utils/operation/EnvironmentNames';
import {
  asksForReleaseNotes,
  printReleaseNotes,
  registerReleaseNotes,
} from './utils/settings/ReleaseNotes';
import {
  activatePersistedTheme,
  ensureThemeDetectedIfNeeded,
} from './utils/settings/ThemeConfig';
import { getVersions } from './utils/settings/Version';
import {
  cleanupProgressIndicators,
  debugMessage,
  printError,
  printMessage,
  setDebugScrub,
  verboseMessage,
} from './utils/terminal/Console';

applyEscapeSequenceTimeout();

const { initConnectionProfiles } = frodo.conn;
const { initTokenCache } = frodo.cache;

// what a debug line says of the connection is taken out of it
setDebugScrub((text) =>
  scrubKnownValues(text, liveSecrets(state), sensitiveNames(state), {
    errorText: true,
  })
);

// Temporary mitigation: silence runtime deprecation warnings from transitive deps.
process.noDeprecation = true;
process.argv = normalizeExpandedHelpArgv(process.argv);

(async () => {
  // Post-quantum TLS (--require-pqc or FRODO_REQUIRE_PQC) is put in force before
  // anything can connect: the update check below runs before the command line is
  // parsed, and a tab engine of the web console starts here too.
  applyPqcSwitchToState();
  // The tab engine of `frodo shell --web`, run by the native binary itself: the
  // web console starts its own executable with this variable and no command
  // line (see ENGINE_WORKER_ENV). The engine takes the place of the command line
  // parser and never reaches it.
  if (startsAsEngine(process.env, isatty(0))) {
    try {
      await import('./cli/shell/engine-worker');
    } catch (e) {
      // The first line of this process's error output is the reason the web
      // console shows for an engine that did not come up.
      process.exitCode = 1;
      printError(e);
    }
    return;
  }
  // The variable on a terminal is a mistake of whoever set it, not a request of
  // the web console (which starts its engines over pipes): run the command, and
  // do not hand the variable on to what the command starts.
  delete process.env[ENGINE_WORKER_ENV];
  try {
    // override default library output handlers with our own
    state.setPrintHandler(printMessage);
    state.setErrorHandler(printError);
    state.setDebugHandler(debugMessage);
    state.setVerboseHandler(verboseMessage);
    // Air-gapped mode (FRODO_AIRGAPPED or `frodo settings airgap`): tell the
    // library before any command runs, `frodo mcp server start` included.
    applyAirGapSwitchToState();
    // keep the application template catalog between runs, so that a catalog
    // that did not change is not downloaded again
    enableTemplateCatalogCache();
    await ensureThemeDetectedIfNeeded();
    activatePersistedTheme();
    // `frodo --release-notes` needs no connection and no update check
    if (asksForReleaseNotes()) {
      printReleaseNotes();
      return;
    }

    const program = new FrodoStubCommand('frodo').version(
      await getVersions(false),
      '-v, --version'
    );
    registerReleaseNotes(program);
    const utilitiesCommandsHeading = 'Utilities:';
    const ciCommandsHeading = 'Continuous integration:';

    program.addHelpText('after', () =>
      isFullHelpRequested() ? formatGlobalEnvironmentVariables() : ''
    );

    printMessage(await getVersions(true), 'text', false);

    await initConnectionProfiles();
    await initTokenCache();

    program.addCommand(admin().helpGroup(utilitiesCommandsHeading));
    program.addCommand(agent());
    program.addCommand(aiagent());
    program.addCommand(authn());
    program.addCommand(authz());
    program.addCommand(app());
    program.addCommand(config().helpGroup(ciCommandsHeading));
    program.addCommand(conn().helpGroup(utilitiesCommandsHeading));
    program.addCommand(connector());
    program.addCommand(debug().helpGroup(utilitiesCommandsHeading));
    program.addCommand(directConfigSession().helpGroup(ciCommandsHeading));
    program.addCommand(email());
    program.addCommand(esv());
    program.addCommand(feature());
    program.addCommand(idm());
    program.addCommand(idp());
    program.addCommand(iga());
    program.addCommand(info().helpGroup(utilitiesCommandsHeading));
    program.addCommand(journey());
    program.addCommand(log().helpGroup(utilitiesCommandsHeading));
    program.addCommand(login().helpGroup(utilitiesCommandsHeading));
    program.addCommand(mapping());
    program.addCommand(mcp().helpGroup(utilitiesCommandsHeading));
    program.addCommand(node());
    program.addCommand(oauth());
    program.addCommand(realm());
    program.addCommand(role());
    program.addCommand(saml());
    program.addCommand(script());
    program.addCommand(secretstore());
    program.addCommand(security().helpGroup(utilitiesCommandsHeading));
    program.addCommand(server());
    program.addCommand(service());
    program.addCommand(session().helpGroup(utilitiesCommandsHeading));
    program.addCommand(settings().helpGroup(utilitiesCommandsHeading));
    program.addCommand(shell().helpGroup(utilitiesCommandsHeading));
    program.addCommand(theme());
    // enable sample command template.
    // program.addCommand(something());

    program.showHelpAfterError();
    program.enablePositionalOptions();

    // most or all frodo commands use async action handlers
    await program.parseAsync();
  } catch (e) {
    // An action that throws never reaches the postAction hook of FrodoCommand
    // (commander skips it), so an indicator the action left open would stay on
    // the screen and keep the render loop, and with it the process, alive.
    cleanupProgressIndicators();
    // nor the postAction hook's report of what was taken from the environment
    reportNamesTakenFromEnvironment();
    // The double-ESC exit-all unwind (docs/INTERACTIVE-COMMANDS.md): the
    // gesture's consumers throw EXIT_ALL_SIGNAL from any nesting depth;
    // reaching this handler IS the unwind -- the session simply ends
    // (nothing printed: every frame the gesture passed through erased
    // itself; a clean shell return is the whole point of the gesture).
    // The session was left before the command was done (the double Escape,
    // or Cancel at the Ready step), so the exit code is 1 (record 0074). A
    // live view, which the same keys quit, has set 0 before it threw.
    if (e === EXIT_ALL_SIGNAL) {
      process.exitCode ??= 1;
      return;
    }
    process.exitCode = 1;
    printError(e);
  }
})();
