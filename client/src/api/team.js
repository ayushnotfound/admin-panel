import { apiFetch } from './client'

// Talks to our server's /team endpoint (see server/API.md, section 2).
//
// One request, and what comes back depends on who is asking — there is nothing to pass,
// because the server works it out from the login:
//   an employee → { manager, members: [] }      who they report to
//   a manager   → { manager: null, members: [...] }  their own team
//   an admin    → { manager: null, members: [...] }  the managers
export function getTeam() {
  return apiFetch('/team')
}
