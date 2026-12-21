import { createHealthHandler } from './handler.ts'
Deno.serve(createHealthHandler({ env: name => Deno.env.get(name) }))
