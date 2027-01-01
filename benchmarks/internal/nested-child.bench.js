'use strict'

// Run with and without --flat in separate processes to isolate the call sites.
const bench = require('fastbench')
const pino = require('../../')
const root = pino({ flatChildren: process.argv.includes('--flat') }, { write () {} })

const run = bench([
  function benchSingleChild (cb) {
    for (let i = 0; i < 10; i++) {
      const request = root.child({ reqId: i })
      request.info('complete')
    }
    setImmediate(cb)
  },
  function benchNestedChild (cb) {
    for (let i = 0; i < 10; i++) {
      const request = root.child({ reqId: i })
      request.child({ opId: 2 }).info('operation')
      request.info('complete')
    }
    setImmediate(cb)
  }
], 10000)

run(run)
