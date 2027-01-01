'use strict'
const test = require('tape')
const pino = require('../browser')

test('logMethod hook gets invoked with args, method, level and logger context', ({ end, is, same, plan }) => {
  plan(9)

  const logger = pino({
    hooks: {
      logMethod (args, method, level) {
        is(this, logger)
        is(Array.isArray(args), true)
        is(typeof level, 'number')
        is(args.length, 3)
        is(level, this.levels.values.info)
        same(args, ['a', 'b', 'c'])
        is(typeof method, 'function')
        is(method.name, 'LOG')

        method.apply(this, [args.join('-')])
      }
    },
    browser: {
      asObject: true,
      write (o) {
        is(o.msg, 'a-b-c')
      }
    }
  })

  logger.info('a', 'b', 'c')
  end()
})

test('logMethod hook works across standard levels including fatal and error', ({ end, is, plan }) => {
  plan(4)

  const seenLevels = []
  const seenMsgs = []
  const logger = pino({
    hooks: {
      logMethod (args, method, level) {
        seenLevels.push(level)
        method.apply(this, [args.join('-')])
      }
    },
    browser: {
      asObject: true,
      write (o) {
        seenMsgs.push(o.msg)
      }
    }
  })

  logger.fatal('f', '1')
  logger.error('e', '2')

  is(seenLevels[0], logger.levels.values.fatal)
  is(seenLevels[1], logger.levels.values.error)
  is(seenMsgs[0], 'f-1')
  is(seenMsgs[1], 'e-2')
  end()
})

test('logMethod hook works with custom levels including numeric level 0', ({ end, is, plan }) => {
  plan(4)

  const seen = []
  const logger = pino({
    level: 'verbose',
    customLevels: {
      verbose: 0,
      audit: 35
    },
    hooks: {
      logMethod (args, method, level) {
        seen.push(level)
        method.apply(this, [args.join(':')])
      }
    },
    browser: {
      asObject: true,
      write (o) {
        seen.push(o.msg)
      }
    }
  })

  logger.verbose('v', '0')
  logger.audit('a', '35')

  is(seen[0], 0)
  is(seen[1], 'v:0')
  is(seen[2], 35)
  is(seen[3], 'a:35')
  end()
})

test('children and grandchildren inherit logMethod hook without exposing bindings in args', ({ end, is, same, plan }) => {
  plan(12)

  const outputs = []
  const root = pino({
    hooks: {
      logMethod (args, method, level) {
        is(method.name, 'LOG')
        is(level, this.levels.values.info)
        if (this === child) {
          same(args, ['a', 'b'])
          same(this.bindings(), { child: 'one' })
        } else {
          same(args, ['c', 'd'])
          same(this.bindings(), { child: 'two' })
        }
        method.apply(this, [args.join('-')])
      }
    },
    browser: {
      asObject: true,
      write (o) {
        outputs.push(o)
      }
    }
  })

  const child = root.child({ child: 'one' })
  const grandchild = child.child({ child: 'two' })

  child.info('a', 'b')
  grandchild.info('c', 'd')

  is(outputs[0].child, 'one')
  is(outputs[0].msg, 'a-b')
  is(outputs[1].child, 'two')
  is(outputs[1].msg, 'c-d')
  end()
})

test('logMethod hook can flip arguments and concatenate printf-style params', ({ end, is, plan }) => {
  plan(4)

  const outputs = []
  const logger = pino({
    hooks: {
      logMethod (inputArgs, method) {
        if (inputArgs.length >= 2 && typeof inputArgs[0] === 'string' && typeof inputArgs[1] === 'object') {
          const arg1 = inputArgs.shift()
          const arg2 = inputArgs.shift()
          return method.apply(this, [arg2, arg1, ...inputArgs])
        }
        return method.apply(this, inputArgs)
      }
    },
    browser: {
      asObject: true,
      write (o) {
        outputs.push(o)
      }
    }
  })

  const child = logger.child({ component: 'ui' })
  logger.info('hello %s', { user: 'alice' }, 'world')
  child.info('clicked', { button: 'save' })

  is(outputs[0].user, 'alice')
  is(outputs[0].msg, 'hello world')
  is(outputs[1].component, 'ui')
  is(outputs[1].button, 'save')
  end()
})

test('logMethod hook works in default console mode', ({ end, same, plan }) => {
  plan(1)

  const originalInfo = console.info
  let received
  console.info = function (...args) {
    received = args
  }

  try {
    const logger = pino({
      hooks: {
        logMethod (args, method) {
          method.apply(this, ['%s %o', ...args])
        }
      }
    })
    logger.info('msg', { a: 1 })
  } finally {
    console.info = originalInfo
  }

  same(received, ['%s %o', 'msg', { a: 1 }])
  end()
})

test('logMethod hook stays active after setBindings', ({ end, is, plan }) => {
  plan(3)

  const logger = pino({
    hooks: {
      logMethod (args, method) {
        is(this.bindings().reqId, 42)
        method.apply(this, [args.join('-')])
      }
    },
    browser: {
      asObject: true,
      write (o) {
        is(o.reqId, 42)
        is(o.msg, 'hello-world')
      }
    }
  })

  logger.setBindings({ reqId: 42 })
  logger.info('hello', 'world')
  end()
})

test('logMethod hook transforms messages passed to transmit', ({ end, same, is, plan }) => {
  plan(3)

  const transmitted = []
  const logger = pino({
    level: 'error',
    hooks: {
      logMethod (args, method, level) {
        method.apply(this, [args.join('-')])
      }
    },
    browser: {
      write () {},
      transmit: {
        level: 'info',
        send (level, logEvent) {
          transmitted.push({ level, messages: logEvent.messages })
        }
      }
    }
  })

  logger.debug('ignored')
  logger.info('a', 'b')

  is(transmitted.length, 1)
  is(transmitted[0].level, 'info')
  same(transmitted[0].messages, ['a-b'])
  end()
})

test('logMethod hook is not called for disabled levels and respects level changes', ({ end, is, fail, plan }) => {
  plan(3)

  let hookCalls = 0
  const logger = pino({
    level: 'warn',
    hooks: {
      logMethod (args, method) {
        hookCalls++
        method.apply(this, [args.join('-')])
      }
    },
    browser: {
      asObject: true,
      write (o) {
        is(o.msg, 'now-enabled')
      }
    }
  })

  logger.info('should-not-run')
  is(hookCalls, 0)

  logger.level = 'info'
  logger.info('now', 'enabled')
  is(hookCalls, 1)

  const disabled = pino({
    browser: { disabled: true, write: fail },
    hooks: {
      logMethod () {
        fail('should not invoke hook when disabled')
      }
    }
  })
  disabled.error('nope')
  end()
})

test('logMethod hook can suppress log output by not invoking method', ({ end, fail, pass }) => {
  const logger = pino({
    hooks: {
      logMethod () {}
    },
    browser: {
      write: fail,
      transmit: {
        send: fail
      }
    }
  })

  logger.info('suppressed')
  pass('log was suppressed')
  end()
})

test('hooks option without logMethod function is ignored safely', ({ end, is, plan }) => {
  plan(1)

  const logger = pino({
    hooks: {},
    browser: {
      asObject: true,
      write (o) {
        is(o.msg, 'plain')
      }
    }
  })

  logger.info('plain')
  end()
})
