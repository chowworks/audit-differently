/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: 'src',
  testRegex: '.*\\.spec\\.ts$',
  // Specs that start Postgres (PGlite) and replay every migration take a few seconds, more when CI runs
  // several at once.
  testTimeout: 60000,
  // By default Jest starts a worker for every processor but one, which can use up a 16 GB laptop's memory.
  // CI keeps the default. Elsewhere two run at a time, and one that grows past 1 GB is replaced.
  ...(process.env.CI ? {} : { maxWorkers: 2, workerIdleMemoryLimit: '1GB' }),
}
