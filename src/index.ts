import { runCli } from './cli.js'
import { startStdio } from './server.js'

if (process.argv.length <= 2) await startStdio()
else process.exit(await runCli(process.argv))
