// The WORDING for integrations (API.md, section 18).
//
// Same split as the stock reasons, the return reasons and the customer sources: the server
// owns the LISTS (server/src/models/Integration.js, IntegrationEvent.js) and this file owns
// what they are called on screen. The server never sends a sentence, so changing a label here
// can never disagree with the data.

// What kind of thing is on the other end of the wire
export const integrationPlatformLabels = {
  website_form: 'Website contact form',
  wordpress: 'WordPress site',
  custom_html: 'Custom HTML site',
  react: 'React site',
  crm: 'CRM platform',
  other: 'Other application',
}

// How a delivery proves it is really from them. The third one says "none" out loud on purpose:
// a form posting from the visitor's own browser cannot keep a secret, and an admin choosing it
// should see that in the drop-down rather than discover it later.
export const authModeLabels = {
  hmac: 'Signed (HMAC) — most secure',
  token: 'Secret token in a header',
  public_form: 'Public form — no secret, origins only',
}

// What to do when the same person arrives twice
export const duplicatePolicyLabels = {
  ignore: 'Keep what we have',
  update: 'Update the existing lead',
  flag: 'Keep ours, flag it for review',
}

// Who picks a new lead up
export const assignmentModeLabels = {
  unassigned: 'Nobody — leave it for the admin',
  fixed: 'Always one person',
  round_robin: 'Share it around a team, in turn',
}

// What happened to one delivery, in the log
export const eventOutcomeLabels = {
  received: 'Received',
  created: 'New lead',
  updated: 'Lead updated',
  ignored: 'Already known',
  flagged: 'Flagged for review',
  rejected: 'Refused',
  failed: 'Failed',
}

// ...and the badge colour that goes with it, from the shared badge classes in index.css
export const eventOutcomeBadges = {
  received: 'badge-neutral',
  created: 'badge-up',
  updated: 'badge-info',
  ignored: 'badge-neutral',
  flagged: 'badge-warning',
  rejected: 'badge-warning',
  failed: 'badge-down',
}

// Our own field names, as a person would say them. The keys are the server's allow-list
// (MAPPABLE_FIELDS) — the only fields an external site is ever allowed to fill in.
export const mappableFieldLabels = {
  name: 'Name',
  email: 'Email',
  phone: 'Phone',
  company: 'Company',
  notes: 'Message / notes',
  externalId: 'Their own lead id',
}
