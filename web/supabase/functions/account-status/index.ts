import { createAccountStatusHandler } from './handler.ts'
Deno.serve(createAccountStatusHandler({ env: name => Deno.env.get(name) }))
