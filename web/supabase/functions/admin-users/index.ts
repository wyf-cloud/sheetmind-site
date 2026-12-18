import { createAdminUsersHandler } from './handler.ts'
Deno.serve(createAdminUsersHandler({ env: name => Deno.env.get(name) }))
