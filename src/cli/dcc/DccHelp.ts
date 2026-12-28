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
`;

/** For state, which changes nothing. */
export const stateNote = () => `
Direct Configuration Control (DCC) applies to an immutable environment that has
it enabled. On a tenant that takes direct changes, or without DCC, this command
says so and exits 0; with --json it prints editable (false), applicable (false),
reason (direct-changes or not-enabled) and message. Frodo reads the environment
features to tell, which needs the scope fr:idc:feature:read; without it the
command is tried anyway.
`;
