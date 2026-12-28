/**
 * What the help of the `frodo dcc session` commands says about the tenants they
 * work on. It is printed at every help level (a function, not a string, which
 * the help of a `FrodoCommand` keeps for `-hhh`).
 */

/** For init, apply and abort. */
export const changeNote = () => `
Direct Configuration Control (DCC) applies to an immutable environment that has
it enabled. On a tenant that takes direct changes, or without DCC, this command
sends nothing to the session and exits 1. Frodo reads the environment features
to tell, which needs the scope fr:idc:feature:read; without it the command is
tried anyway.

The command exits 1 when the tenant does not take it. With --wait it also exits
1 when the session does not get there, or when the wait times out. A wait that
times out only stops reading: the tenant goes on.
`;

/** For state, which changes nothing. */
export const stateNote = () => `
Direct Configuration Control (DCC) applies to an immutable environment that has
it enabled. On a tenant that takes direct changes, or without DCC, this command
says so and exits 0; with --json it prints editable (false), applicable (false),
reason (direct-changes or not-enabled) and message. Frodo reads the environment
features to tell, which needs the scope fr:idc:feature:read; without it the
command is tried anyway.

The statuses of a session, and what they mean:
  NO_SESSION          none is open; the last one was aborted
  SESSION_APPLIED     none is open; the last one was applied
  SESSION_INITIALISE_REQUESTED, SESSION_INITIALISING
                      one is being initialized
  SESSION_INITIALISED one is open and takes changes
  MUTABLE_COMMIT_*, MUTABLE_RESTART_*, USERSTORE_COMMIT_*,
  SESSION_APPLY_REQUESTED, SESSION_APPLYING
                      it is being applied
  SESSION_ABORT_REQUESTED, SESSION_ABORT_PROGRESSING, SESSION_ABORTING
                      it is being aborted
  MISSING_ESV         the apply failed for ESVs that the tenant lacks
  ERROR               the session failed; abort it and start a new one
The command exits 0 whatever the status is.
`;
