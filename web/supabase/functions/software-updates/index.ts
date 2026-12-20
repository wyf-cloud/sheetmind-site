import { createSoftwareUpdatesHandler } from './handler.ts'
Deno.serve(createSoftwareUpdatesHandler({ env: name => Deno.env.get(name) }))
