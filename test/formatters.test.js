'use strict'
/* eslint no-prototype-builtins: 0 */

const test = require('node:test')
const assert = require('node:assert')
const { hostname } = require('node:os')
const { join } = require('node:path')
const { readFile } = require('node:fs').promises
const tspl = require('@matteo.collina/tspl')

const { sink, match, once, watchFileCreated, file } = require('./helper')
const pino = require('../')

test('level formatter', async () => {
  const stream = sink()
  const logger = pino({
    formatters: {
      level (label, number) {
        return {
          log: {
            level: label
          }
        }
      }
    }
  }, stream)

  const o = once(stream, 'data')
  logger.info('hello world')
  match(await o, {
    log: {
      level: 'info'
    }
  })
})

test('bindings formatter', async () => {
  const stream = sink()
  const logger = pino({
    formatters: {
      bindings (bindings) {
        return {
          process: {
            pid: bindings.pid
          },
          host: {
            name: bindings.hostname
          }
        }
      }
    }
  }, stream)

  const o = once(stream, 'data')
  logger.info('hello world')
  match(await o, {
    process: {
      pid: process.pid
    },
    host: {
      name: hostname()
    }
  })
})

test('no bindings formatter', async () => {
  const stream = sink()
  const logger = pino({
    formatters: {
      bindings (bindings) {
        return null
      }
    }
  }, stream)

  const o = once(stream, 'data')
  logger.info('hello world')
  const log = await o
  assert.equal(log.hasOwnProperty('pid'), false)
  assert.equal(log.hasOwnProperty('hostname'), false)
  match(log, { msg: 'hello world' })
})

test('log formatter', async (t) => {
  const plan = tspl(t, { plan: 1 })
  const stream = sink()
  const logger = pino({
    formatters: {
      log (obj) {
        plan.equal(obj.hasOwnProperty('msg'), false)
        return { hello: 'world', ...obj }
      }
    }
  }, stream)

  const o = once(stream, 'data')
  logger.info({ foo: 'bar', nested: { object: true } }, 'hello world')
  match(await o, {
    hello: 'world',
    foo: 'bar',
    nested: { object: true }
  })

  await plan
})

test('Formatters combined', async () => {
  const stream = sink()
  const logger = pino({
    formatters: {
      level (label, number) {
        return {
          log: {
            level: label
          }
        }
      },
      bindings (bindings) {
        return {
          process: {
            pid: bindings.pid
          },
          host: {
            name: bindings.hostname
          }
        }
      },
      log (obj) {
        return { hello: 'world', ...obj }
      }
    }
  }, stream)

  const o = once(stream, 'data')
  logger.info({ foo: 'bar', nested: { object: true } }, 'hello world')
  match(await o, {
    log: {
      level: 'info'
    },
    process: {
      pid: process.pid
    },
    host: {
      name: hostname()
    },
    hello: 'world',
    foo: 'bar',
    nested: { object: true }
  })
})

test('Formatters in child logger', async () => {
  const stream = sink()
  const logger = pino({
    formatters: {
      level (label, number) {
        return {
          log: {
            level: label
          }
        }
      },
      bindings (bindings) {
        return {
          process: {
            pid: bindings.pid
          },
          host: {
            name: bindings.hostname
          }
        }
      },
      log (obj) {
        return { hello: 'world', ...obj }
      }
    }
  }, stream)

  const child = logger.child({
    foo: 'bar',
    nested: { object: true }
  }, {
    formatters: {
      bindings (bindings) {
        return { ...bindings, faz: 'baz' }
      }
    }
  })

  const o = once(stream, 'data')
  child.info('hello world')
  match(await o, {
    log: {
      level: 'info'
    },
    process: {
      pid: process.pid
    },
    host: {
      name: hostname()
    },
    hello: 'world',
    foo: 'bar',
    nested: { object: true },
    faz: 'baz'
  })
})

test('Formatters without bindings in child logger', async () => {
  const stream = sink()
  const logger = pino({
    formatters: {
      level (label, number) {
        return {
          log: {
            level: label
          }
        }
      },
      bindings (bindings) {
        return {
          process: {
            pid: bindings.pid
          },
          host: {
            name: bindings.hostname
          }
        }
      },
      log (obj) {
        return { hello: 'world', ...obj }
      }
    }
  }, stream)

  const child = logger.child({
    foo: 'bar',
    nested: { object: true }
  }, {
    formatters: {
      log (obj) {
        return { other: 'stuff', ...obj }
      }
    }
  })

  const o = once(stream, 'data')
  child.info('hello world')
  match(await o, {
    log: {
      level: 'info'
    },
    process: {
      pid: process.pid
    },
    host: {
      name: hostname()
    },
    foo: 'bar',
    other: 'stuff',
    nested: { object: true }
  })
})

test('elastic common schema format', async () => {
  const stream = sink()
  const ecs = {
    formatters: {
      level (label, number) {
        return {
          log: {
            level: label,
            logger: 'pino'
          }
        }
      },
      bindings (bindings) {
        return {
          process: {
            pid: bindings.pid
          },
          host: {
            name: bindings.hostname
          }
        }
      },
      log (obj) {
        return { ecs: { version: '1.4.0' }, ...obj }
      }
    },
    messageKey: 'message',
    timestamp: () => `,"@timestamp":"${new Date(Date.now()).toISOString()}"`
  }

  const logger = pino({ ...ecs }, stream)

  const o = once(stream, 'data')
  logger.info({ foo: 'bar' }, 'hello world')
  const log = await o
  assert.equal(typeof log['@timestamp'], 'string')
  match(log, {
    log: { level: 'info', logger: 'pino' },
    process: { pid: process.pid },
    host: { name: hostname() },
    ecs: { version: '1.4.0' },
    foo: 'bar',
    message: 'hello world'
  })
})

test('formatter with transport', async (t) => {
  const plan = tspl(t, { plan: 1 })
  const destination = file()
  const logger = pino({
    formatters: {
      log (obj) {
        plan.equal(obj.hasOwnProperty('msg'), false)
        return { hello: 'world', ...obj }
      }
    },
    transport: {
      targets: [
        {
          target: join(__dirname, 'fixtures', 'to-file-transport.js'),
          options: { destination }
        }
      ]
    }
  })

  logger.info({ foo: 'bar', nested: { object: true } }, 'hello world')
  await watchFileCreated(destination)
  const result = JSON.parse(await readFile(destination))
  delete result.time
  match(result, {
    hello: 'world',
    foo: 'bar',
    nested: { object: true }
  })
})

test('bindings formatter is kept in child loggers with keepParentBindings', async () => {
  const stream = sink()
  const shape = (bindings) => {
    if (typeof bindings.logger === 'string') bindings.logger = bindings.logger.toUpperCase()
    if (typeof bindings.partner === 'string') bindings.partner = bindings.partner.toUpperCase()
    if (typeof bindings.service === 'string') bindings.service = bindings.service.toUpperCase()
    return bindings
  }
  const logger = pino({
    formatters: {
      options: {
        keepParentBindings: true
      },
      bindings: shape
    }
  }, stream)
  logger.setBindings({ logger: 'parent' })

  const child = logger.child({ partner: 'Apple' })
  child.setBindings({ logger: 'child', service: 'foo' })

  const grandchild = child.child({ partner: ' pear ' })

  const o = once(stream, 'data')
  grandchild.info('hello world')
  match(await o, {
    logger: 'CHILD',
    partner: ' PEAR ',
    service: 'FOO',
    msg: 'hello world'
  })
})

test('bindings formatter kept via child options formatters', async () => {
  const stream = sink()
  const logger = pino({
    formatters: {
      options: {
        keepParentBindings: true
      },
      bindings (bindings) {
        return {
          ...bindings,
          faz: typeof bindings.faz === 'string' ? bindings.faz.toUpperCase() : bindings.faz
        }
      }
    }
  }, stream)

  const child = logger.child({ faz: 'baz' }, {
    formatters: {
      log (obj) {
        return { other: 'stuff', ...obj }
      }
    }
  })

  const o = once(stream, 'data')
  child.info('hello world')
  const log = await o
  assert.equal(log.faz, 'BAZ')
  assert.equal(log.other, 'stuff')
})

test('child bindings formatter overrides kept parent bindings formatter', async () => {
  const stream = sink()
  const logger = pino({
    formatters: {
      options: {
        keepParentBindings: true
      },
      bindings (bindings) {
        return { ...bindings, parent: true }
      }
    }
  }, stream)

  const child = logger.child({ faz: 'baz' }, {
    formatters: {
      bindings (bindings) {
        return { ...bindings, child: true }
      }
    }
  })

  const o = once(stream, 'data')
  child.info('hello world')
  const log = await o
  assert.equal(log.child, true)
  // `parent` is present once, from the base bindings formatted when the
  // parent logger was created; the child's own bindings must not be run
  // through the parent formatter again.
  assert.equal(log.parent, true)
  assert.equal(log.faz, 'baz')
})

test('throws when custom level formatter is used with transport.targets', async () => {
  assert.throws(
    () => {
      pino({
        formatters: {
          level (label) {
            return label
          }
        },
        transport: {
          targets: [
            {
              target: 'pino/file',
              options: { destination: 'foo.log' }
            }
          ]
        }
      }
      )
    },
    Error('option.transport.targets do not allow custom level formatters')
  )
})
