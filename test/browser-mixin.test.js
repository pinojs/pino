'use strict'
const test = require('tape')
const pino = require('../browser')

test('mixin object is included in asObject / write mode', ({ end, is }) => {
  const instance = pino({
    browser: {
      write (o) {
        is(o.test, '42')
        is(o.msg, 'hello')
        is(o.level, 30)
        end()
      }
    },
    level: 'trace',
    mixin () {
      return { test: '42' }
    }
  })

  instance.info('hello')
})

test('mixin object is new every time', ({ end, is, plan }) => {
  plan(6)
  let n = 0
  const instance = pino({
    browser: {
      write (o) {
        is(o.hello, n)
        is(o.msg, `test #${n}`)
      }
    },
    mixin () {
      return { hello: n }
    }
  })

  while (++n < 4) {
    instance.info(`test #${n}`)
  }
  end()
})

test('mixin is not called if below log level or disabled', ({ end, pass }) => {
  const instance = pino({
    level: 'error',
    browser: {
      write () {
        throw Error('should not write')
      }
    },
    mixin () {
      throw Error('should not call mixin function')
    }
  })
  instance.info('test')

  const disabled = pino({
    browser: {
      disabled: true,
      write () {
        throw Error('should not write')
      }
    },
    mixin () {
      throw Error('should not call mixin function')
    }
  })
  disabled.error('test')

  pass('mixin was not called')
  end()
})

test('mixin object + logged object uses default merge strategy (logged object wins)', ({ end, is }) => {
  const instance = pino({
    browser: {
      write (o) {
        is(o.foo, 1)
        is(o.bar, 3)
        is(o.baz, 4)
        is(o.msg, 'hello')
        end()
      }
    },
    mixin () {
      return { foo: 1, bar: 2 }
    }
  })

  instance.info({ bar: 3, baz: 4 }, 'hello')
})

test('custom mixinMergeStrategy with mixin priority', ({ end, is }) => {
  const instance = pino({
    browser: {
      write (o) {
        is(o.tag, 'k8s')
        is(o.extra, 'yes')
        is(o.msg, 'test')
        end()
      }
    },
    mixin () {
      return { tag: 'k8s' }
    },
    mixinMergeStrategy (mergeObject, mixinObject) {
      return Object.assign(mergeObject, mixinObject)
    }
  })

  instance.info({ tag: 'local', extra: 'yes' }, 'test')
})

test('mixin not a function throws', ({ end, throws }) => {
  throws(() => {
    pino({ mixin: 'not a function' })
  }, /Unknown mixin type "string" - expected "function"/)
  end()
})

test('mixin receives mergeObject context, level number, and logger', ({ end, is, same, plan }) => {
  plan(6)
  const instance = pino({
    browser: {
      write (o) {
        is(o.fromMixin, '123')
        is(o.level, 50)
        is(o.msg, 'test')
      }
    },
    mixin (context, num, logger) {
      same(context, { message: '123' })
      is(num, 50)
      is(logger, instance)
      return { fromMixin: context.message }
    }
  })

  instance.error({ message: '123' }, 'test')
  end()
})

test('mixin works without mergeObject context or with null', ({ end, same, is, plan }) => {
  plan(4)
  const contexts = []
  const instance = pino({
    browser: {
      write (o) {
        is(o.something, true)
      }
    },
    mixin (context) {
      contexts.push(context)
      return { something: true }
    }
  })

  instance.info('test')
  instance.info(null, 'after null')
  same(contexts[0], {})
  same(contexts[1], {})
  end()
})

test('mixin receives custom level number', ({ end, is, plan }) => {
  plan(2)
  const instance = pino({
    customLevels: { custom: 35 },
    browser: {
      write (o) {
        is(o.lvlNum, 35)
      }
    },
    mixin (_context, num) {
      is(num, 35)
      return { lvlNum: num }
    }
  })

  instance.custom('hello custom')
  end()
})

test('mixin receives child logger and root logger independently', ({ end, is, same, plan }) => {
  plan(9)
  let expectedLogger
  const instance = pino({
    browser: {
      write (o) {
        is(o.fromMixin, true)
        if (expectedLogger === child) {
          is(o.childBinding, 'abc')
        }
      }
    },
    mixin (context, num, logger) {
      is(logger, expectedLogger)
      is(num, 30)
      same(context, { userField: 1 })
      return { fromMixin: true }
    }
  })

  const child = instance.child({ childBinding: 'abc' })

  expectedLogger = child
  child.info({ userField: 1 }, 'from child')

  expectedLogger = instance
  instance.info({ userField: 1 }, 'from root')
  end()
})

test('mixin works with root setBindings in asObject mode', ({ end, is }) => {
  const instance = pino({
    browser: {
      write (o) {
        is(o.bound, 'yes')
        is(o.mixed, 99)
        is(o.msg, 'hello')
        end()
      }
    },
    mixin () {
      return { mixed: 99 }
    }
  })

  instance.setBindings({ bound: 'yes' })
  instance.info('hello')
})

test('mixin works in default console mode (non-asObject)', ({ end, same }) => {
  const calls = []
  const origInfo = console.info
  console.info = function (...args) {
    calls.push(args)
  }

  try {
    const instance = pino({
      mixin () {
        return { reqId: 'r1' }
      }
    })

    instance.info('plain message')
    instance.info({ user: 'alice' }, 'with obj')

    const child = instance.child({ svc: 'web' })
    child.info('child msg')
    child.info({ user: 'bob' }, 'child with obj')

    same(calls[0], [{ reqId: 'r1' }, 'plain message'])
    same(calls[1], [{ reqId: 'r1', user: 'alice' }, 'with obj'])
    same(calls[2], [{ svc: 'web' }, { reqId: 'r1' }, 'child msg'])
    same(calls[3], [{ svc: 'web' }, { reqId: 'r1', user: 'bob' }, 'child with obj'])
  } finally {
    console.info = origInfo
  }
  end()
})

test('mixin works with asObjectBindingsOnly', ({ end, same, is }) => {
  const origInfo = console.info
  let captured
  console.info = function (...args) {
    captured = args
  }

  try {
    const instance = pino({
      browser: {
        asObject: true,
        asObjectBindingsOnly: true
      },
      mixin () {
        return { traceId: 't1' }
      }
    })

    instance.info('hello %s', 'world')
    is(captured.length, 3)
    is(captured[0].traceId, 't1')
    is(captured[0].level, 30)
    is(captured[0].msg, undefined)
    same(captured.slice(1), ['hello %s', 'world'])
  } finally {
    console.info = origInfo
  }
  end()
})

test('mixin works with Error object in serialized asObject mode and console mode', ({ end, is, ok }) => {
  const err = new Error('boom')
  const instance = pino({
    browser: {
      serialize: true,
      write (o) {
        is(o.hello, 'world')
        is(o.type, 'Error')
        is(o.msg, 'boom')
        ok(typeof o.stack === 'string')
      }
    },
    mixin (context) {
      is(Object.keys(context).length, 0)
      return { hello: 'world' }
    }
  })

  instance.error(err)

  const origError = console.error
  let consoleArgs
  console.error = function (...args) {
    consoleArgs = args
  }
  try {
    const consoleLogger = pino({
      mixin () {
        return { hello: 'console' }
      }
    })
    consoleLogger.error(err)
    is(consoleArgs.length, 2)
    is(consoleArgs[0].hello, 'console')
    is(consoleArgs[1], err)
  } finally {
    console.error = origError
  }
  end()
})

test('mixin output is processed by serializers, formatters.log, and redact', ({ end, is }) => {
  const instance = pino({
    serializers: {
      custom (v) {
        return `ser:${v}`
      }
    },
    redact: ['secret'],
    browser: {
      serialize: true,
      formatters: {
        log (obj) {
          return Object.assign({}, obj, { formatted: true })
        }
      },
      write (o) {
        is(o.custom, 'ser:val')
        is(o.secret, '[Redacted]')
        is(o.formatted, true)
        is(o.msg, 'hello')
        end()
      }
    },
    mixin () {
      return { custom: 'val', secret: 'top-secret' }
    }
  })

  instance.info('hello')
})

test('mixin works with browser.transmit', ({ end, same, is }) => {
  const origInfo = console.info
  console.info = function () {}
  const events = []

  try {
    const instance = pino({
      level: 'info',
      browser: {
        transmit: {
          level: 'info',
          send (level, logEvent) {
            events.push({ level, messages: logEvent.messages, bindings: logEvent.bindings })
          }
        }
      },
      mixin () {
        return { reqId: 'tx-1' }
      }
    })

    instance.debug('below transmit and logger level')
    instance.info('sent msg')
    instance.child({ c: 1 }).info({ extra: 2 }, 'child sent')

    is(events.length, 2)
    same(events[0], {
      level: 'info',
      messages: [{ reqId: 'tx-1' }, 'sent msg'],
      bindings: []
    })
    same(events[1], {
      level: 'info',
      messages: [{ reqId: 'tx-1', extra: 2 }, 'child sent'],
      bindings: [{ c: 1 }]
    })
  } finally {
    console.info = origInfo
  }
  end()
})
