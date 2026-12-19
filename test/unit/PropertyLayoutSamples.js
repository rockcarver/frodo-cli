/**
 * The three samples of the UTILS1 research (a flat object with one long text, a
 * nested object, a finding-like record) and the text that `PropertyLayout`
 * prints for them at the widths 80 and 120 and with no width (a pipe).
 *
 * The expected texts were written from the mock outputs of that research and
 * checked against the code byte for byte. They differ in exactly one way: the
 * research broke the long `metadataUrl` inside the word at the column edge; the
 * layout keeps a word whole (a URL that someone copies) and lets it run past
 * the edge. The data is invented (no tenant names).
 */

export const FLAT = {
  id: '1b52a7e0-4019-40fa-958a-15a49870e901',
  name: 'Hovercraft',
  type: 'alpha_hovercraft',
  enabled: true,
  retries: 0,
  owner: '',
  description:
    'The hovercraft theme is used by the demo realm. It carries the logo of the partner, a dark header and the colours that the marketing group asked for in the spring review; the login page, the registration page and the password reset page all share it, and a change here shows on every one of them at once.',
};

export const NESTED = {
  name: 'iSPAzure',
  location: 'hosted',
  roles: ['SP', 'IDP'],
  metadataUrl:
    'https://openam-frodo-dev.forgeblocks.com/am/saml2/jsp/exportmetadata.jsp?entityid=iSPAzure&realm=%2Falpha',
  serviceProvider: {
    assertionContent: {
      assertionTimeSkew: 300,
      nameIdFormat: [
        'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent',
        'urn:oasis:names:tc:SAML:2.0:nameid-format:transient',
      ],
    },
    assertionProcessing: {
      attributeMap: [
        { key: 'mail', value: 'email' },
        { key: 'cn', value: 'displayName' },
      ],
      autoFederation: { enabled: false },
    },
  },
  signing: {},
  notes: null,
};

export const FINDING = {
  id: 'SEC-JRN-1CDA7C61',
  title: 'A journey ends without gating a session',
  check: 'journey.session-not-gated',
  family: 'journey',
  risk: 'high',
  subject: 'journey Login in realm alpha',
  evidence: {
    journey: 'Login',
    realm: 'alpha',
    ungatedEndings: 2,
    startNode: 'Page Node',
    gate: { sessionUpgrade: false, innerTreeOnly: true },
    nodes: ['Username Collector', 'Password Collector'],
    note: 'accountlockout.loginFailureLockoutMode is off',
  },
  explanation:
    'The journey can reach its success ending through two paths that never create or upgrade a session. A caller that follows the redirect then lands in an application with no gated session, and nothing in the tree says no to them. The check cannot tell whether the application behind the redirect enforces its own login.',
  mitigation: [
    {
      level: 1,
      name: 'inner tree only',
      summary:
        'Call the journey only as an inner tree of a parent journey that creates the session, and remove the direct entry from the realm.',
    },
    {
      level: 2,
      name: 'no session',
      summary:
        'Add a session upgrade node before each success ending so that a caller without a session is sent back to the login page.',
    },
    {
      level: 3,
      name: 'hard stop',
      summary:
        'Disable the journey for every caller until the two endings are fixed; callers that use it get an error, not a session.',
    },
  ],
};

/** The finding as the parts of a document: the eight lines a command writes. */
export const findingParts = (f = FINDING) => [
  { heading: `${f.id}: ${f.title}` },
  {
    block: {
      Check: f.check,
      Family: f.family,
      Risk: f.risk,
      Subject: f.subject,
    },
  },
  { section: 'Explanation', text: f.explanation },
  { section: 'Evidence', rows: f.evidence },
  ...f.mitigation.map((m) => ({
    section: `Mitigation (${m.name})`,
    rows: { Summary: m.summary },
  })),
];

/** What each sample prints. Keys: the sample, then the width or `pipe` (no width). `bProps` is the object as one block, `bParts` is `partsOfObject`. */
export const EXPECTED = {
  a80: `id         │1b52a7e0-4019-40fa-958a-15a49870e901
name       │Hovercraft
type       │alpha_hovercraft
enabled    │true
retries    │0
owner      │
description│The hovercraft theme is used by the demo realm. It carries the logo
           │of the partner, a dark header and the colours that the marketing
           │group asked for in the spring review; the login page, the
           │registration page and the password reset page all share it, and a
           │change here shows on every one of them at once.`,
  bParts80: `name               │iSPAzure
location           │hosted
roles              │SP
                   │IDP
metadataUrl        │https://openam-frodo-dev.forgeblocks.com/am/saml2/jsp/exportmetadata.jsp?entityid=iSPAzure&realm=%2Falpha
notes              │

serviceProvider
assertionContent   │
  assertionTimeSkew│300
  nameIdFormat     │urn:oasis:names:tc:SAML:2.0:nameid-format:persistent
                   │urn:oasis:names:tc:SAML:2.0:nameid-format:transient

assertionProcessing│
  attributeMap 1   │
    key            │mail
    value          │email
  attributeMap 2   │
    key            │cn
    value          │displayName
  autoFederation   │
    enabled        │false`,
  bProps80: `name                 │iSPAzure
location             │hosted
roles                │SP
                     │IDP
metadataUrl          │https://openam-frodo-dev.forgeblocks.com/am/saml2/jsp/exportmetadata.jsp?entityid=iSPAzure&realm=%2Falpha
notes                │

serviceProvider      │
  assertionContent   │
    assertionTimeSkew│300
    nameIdFormat     │urn:oasis:names:tc:SAML:2.0:nameid-format:persistent
                     │urn:oasis:names:tc:SAML:2.0:nameid-format:transient
  assertionProcessing│
    attributeMap 1   │
      key            │mail
      value          │email
    attributeMap 2   │
      key            │cn
      value          │displayName
    autoFederation   │
      enabled        │false`,
  c80: `SEC-JRN-1CDA7C61: A journey ends without gating a session
Check           │journey.session-not-gated
Family          │journey
Risk            │high
Subject         │journey Login in realm alpha

Explanation
  The journey can reach its success ending through two paths that never create
  or upgrade a session. A caller that follows the redirect then lands in an
  application with no gated session, and nothing in the tree says no to them.
  The check cannot tell whether the application behind the redirect enforces
  its own login.

Evidence
journey         │Login
realm           │alpha
ungatedEndings  │2
startNode       │Page Node
nodes           │Username Collector
                │Password Collector
note            │accountlockout.loginFailureLockoutMode is off

gate            │
  sessionUpgrade│false
  innerTreeOnly │true

Mitigation (inner tree only)
Summary         │Call the journey only as an inner tree of a parent journey
                │that creates the session, and remove the direct entry from the
                │realm.

Mitigation (no session)
Summary         │Add a session upgrade node before each success ending so that
                │a caller without a session is sent back to the login page.

Mitigation (hard stop)
Summary         │Disable the journey for every caller until the two endings are
                │fixed; callers that use it get an error, not a session.`,
  a120: `id         │1b52a7e0-4019-40fa-958a-15a49870e901
name       │Hovercraft
type       │alpha_hovercraft
enabled    │true
retries    │0
owner      │
description│The hovercraft theme is used by the demo realm. It carries the logo of the partner, a dark header and the
           │colours that the marketing group asked for in the spring review; the login page, the registration page and
           │the password reset page all share it, and a change here shows on every one of them at once.`,
  bParts120: `name               │iSPAzure
location           │hosted
roles              │SP
                   │IDP
metadataUrl        │https://openam-frodo-dev.forgeblocks.com/am/saml2/jsp/exportmetadata.jsp?entityid=iSPAzure&realm=%2Falpha
notes              │

serviceProvider
assertionContent   │
  assertionTimeSkew│300
  nameIdFormat     │urn:oasis:names:tc:SAML:2.0:nameid-format:persistent
                   │urn:oasis:names:tc:SAML:2.0:nameid-format:transient

assertionProcessing│
  attributeMap 1   │
    key            │mail
    value          │email
  attributeMap 2   │
    key            │cn
    value          │displayName
  autoFederation   │
    enabled        │false`,
  bProps120: `name                 │iSPAzure
location             │hosted
roles                │SP
                     │IDP
metadataUrl          │https://openam-frodo-dev.forgeblocks.com/am/saml2/jsp/exportmetadata.jsp?entityid=iSPAzure&realm=%2Falpha
notes                │

serviceProvider      │
  assertionContent   │
    assertionTimeSkew│300
    nameIdFormat     │urn:oasis:names:tc:SAML:2.0:nameid-format:persistent
                     │urn:oasis:names:tc:SAML:2.0:nameid-format:transient
  assertionProcessing│
    attributeMap 1   │
      key            │mail
      value          │email
    attributeMap 2   │
      key            │cn
      value          │displayName
    autoFederation   │
      enabled        │false`,
  c120: `SEC-JRN-1CDA7C61: A journey ends without gating a session
Check           │journey.session-not-gated
Family          │journey
Risk            │high
Subject         │journey Login in realm alpha

Explanation
  The journey can reach its success ending through two paths that never create or upgrade a session. A caller that
  follows the redirect then lands in an application with no gated session, and nothing in the tree says no to them. The
  check cannot tell whether the application behind the redirect enforces its own login.

Evidence
journey         │Login
realm           │alpha
ungatedEndings  │2
startNode       │Page Node
nodes           │Username Collector
                │Password Collector
note            │accountlockout.loginFailureLockoutMode is off

gate            │
  sessionUpgrade│false
  innerTreeOnly │true

Mitigation (inner tree only)
Summary         │Call the journey only as an inner tree of a parent journey that creates the session, and remove the
                │direct entry from the realm.

Mitigation (no session)
Summary         │Add a session upgrade node before each success ending so that a caller without a session is sent back
                │to the login page.

Mitigation (hard stop)
Summary         │Disable the journey for every caller until the two endings are fixed; callers that use it get an
                │error, not a session.`,
  apipe: `id         │1b52a7e0-4019-40fa-958a-15a49870e901
name       │Hovercraft
type       │alpha_hovercraft
enabled    │true
retries    │0
owner      │
description│The hovercraft theme is used by the demo realm. It carries the logo of the partner, a dark header and the colours that the marketing group asked for in the spring review; the login page, the registration page and the password reset page all share it, and a change here shows on every one of them at once.`,
  bPartspipe: `name               │iSPAzure
location           │hosted
roles              │SP
                   │IDP
metadataUrl        │https://openam-frodo-dev.forgeblocks.com/am/saml2/jsp/exportmetadata.jsp?entityid=iSPAzure&realm=%2Falpha
notes              │

serviceProvider
assertionContent   │
  assertionTimeSkew│300
  nameIdFormat     │urn:oasis:names:tc:SAML:2.0:nameid-format:persistent
                   │urn:oasis:names:tc:SAML:2.0:nameid-format:transient

assertionProcessing│
  attributeMap 1   │
    key            │mail
    value          │email
  attributeMap 2   │
    key            │cn
    value          │displayName
  autoFederation   │
    enabled        │false`,
  bPropspipe: `name                 │iSPAzure
location             │hosted
roles                │SP
                     │IDP
metadataUrl          │https://openam-frodo-dev.forgeblocks.com/am/saml2/jsp/exportmetadata.jsp?entityid=iSPAzure&realm=%2Falpha
notes                │

serviceProvider      │
  assertionContent   │
    assertionTimeSkew│300
    nameIdFormat     │urn:oasis:names:tc:SAML:2.0:nameid-format:persistent
                     │urn:oasis:names:tc:SAML:2.0:nameid-format:transient
  assertionProcessing│
    attributeMap 1   │
      key            │mail
      value          │email
    attributeMap 2   │
      key            │cn
      value          │displayName
    autoFederation   │
      enabled        │false`,
  cpipe: `SEC-JRN-1CDA7C61: A journey ends without gating a session
Check           │journey.session-not-gated
Family          │journey
Risk            │high
Subject         │journey Login in realm alpha

Explanation
  The journey can reach its success ending through two paths that never create or upgrade a session. A caller that follows the redirect then lands in an application with no gated session, and nothing in the tree says no to them. The check cannot tell whether the application behind the redirect enforces its own login.

Evidence
journey         │Login
realm           │alpha
ungatedEndings  │2
startNode       │Page Node
nodes           │Username Collector
                │Password Collector
note            │accountlockout.loginFailureLockoutMode is off

gate            │
  sessionUpgrade│false
  innerTreeOnly │true

Mitigation (inner tree only)
Summary         │Call the journey only as an inner tree of a parent journey that creates the session, and remove the direct entry from the realm.

Mitigation (no session)
Summary         │Add a session upgrade node before each success ending so that a caller without a session is sent back to the login page.

Mitigation (hard stop)
Summary         │Disable the journey for every caller until the two endings are fixed; callers that use it get an error, not a session.`,
};
