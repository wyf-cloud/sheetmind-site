import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'npm:jose@6.3.1'

const issuer = 'https://token.actions.githubusercontent.com'
const keys = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks`))
const repo = 'wyf-cloud/sheetmind'
const ref = 'refs/heads/main'

export async function workflowIdentity(token: string, audience: string, getKey: JWTVerifyGetKey = keys) {
  const { payload: p } = await jwtVerify(token, getKey, {
    issuer, audience, algorithms: ['RS256'], maxTokenAge: '6m', requiredClaims: ['exp', 'iat']
  })
  if (p.repository !== repo || p.repository_owner_id !== '215113960' || p.ref !== ref ||
      p.workflow_ref !== `${repo}/.github/workflows/system-health.yml@${ref}` ||
      (p.job_workflow_ref !== undefined && p.job_workflow_ref !== p.workflow_ref) ||
      p.repository_visibility !== 'private' || p.runner_environment !== 'github-hosted' ||
      typeof p.event_name !== 'string' || !['schedule', 'push', 'workflow_dispatch'].includes(p.event_name) ||
      !/^\d+$/.test(String(p.run_id)) || !/^\d+$/.test(String(p.run_attempt))) {
    throw new Error('workflow_not_allowed')
  }
  return { source: p.event_name, run: `${p.run_id}:${p.run_attempt}` }
}
