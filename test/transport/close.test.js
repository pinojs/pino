'use strict'

const test = require('node:test')
const assert = require('node:assert')
const { join } = require('node:path')
const { readFile } = require('node:fs').promises
const { Writable } = require('node:stream')
const { once } = require('node:events')

const { watchFileCreated, file } = require('../helper')
const pino = require('../../')

const toFileTransport = join(__dirname, '..', 'fixtures', 'to-file-transport.js')

test('close() ends a transport created via the transport option and lets the worker exit', async (t) => {
  const destination = file()
  const logger = pino({
    transport: {
      target: toFileTransport,
      options: { destination }
    }
  })
  t.after(async () => { await logger.close() })

  logger.info('hello close')
  await watchFileCreated(destination)

  await logger.close()

  // The tracked stream is ended, which is what terminates the worker
  // thread behind the transport.
  const { transportStreamSym } = require('../../lib/symbols')
  assert.equal(logger[transportStreamSym].writableEnded, true)

  const result = JSON.parse(await readFile(destination))
  assert.equal(result.msg, 'hello close')
})

test('close() is idempotent and supports a callback', async () => {
  const destination = file()
  const logger = pino({
    transport: {
      target: toFileTransport,
      options: { destination }
    }
  })

  logger.info('hello again')
  await watchFileCreated(destination)

  await logger.close()
  await logger.close()
  await new Promise((resolve, reject) => {
    logger.close((err) => err ? reject(err) : resolve())
  })
})

test('close() on a child logger does not end the shared parent transport', async (t) => {
  const destination = file()
  const logger = pino({
    transport: {
      target: toFileTransport,
      options: { destination }
    }
  })
  const child = logger.child({ component: 'child' })
  t.after(async () => { await logger.close() })

  await child.close()

  logger.info('parent line')
  child.info('child line')
  await watchFileCreated(destination)

  const lines = (await readFile(destination, 'utf8')).trim().split('\n').map((line) => JSON.parse(line))
  assert.equal(lines.some((line) => line.msg === 'parent line'), true)
  assert.equal(lines.some((line) => line.msg === 'child line'), true)

  await logger.close()
})

test('close() does not end a caller-supplied transport stream', async () => {
  const destination = file()
  const transport = pino.transport({
    target: toFileTransport,
    options: { destination }
  })
  const logger = pino(transport)

  logger.info('hello caller owned')
  await watchFileCreated(destination)

  await logger.close()

  // Ownership stays with the caller: the stream is still open and must be
  // ended by whoever created it.
  assert.equal(transport.closed, false)
  assert.equal(transport.writableEnded, false)

  transport.end()
  await once(transport, 'close').catch(() => {})
})

test('close() ends a stream created from a string destination', async (t) => {
  const destination = file()
  const logger = pino({}, destination)
  t.after(async () => { await logger.close() })

  logger.info('hello file')
  await watchFileCreated(destination)

  await logger.close()
  // SonicBoom throws when ended after destroy; a second close must not.
  await logger.close()

  const result = JSON.parse(await readFile(destination))
  assert.equal(result.msg, 'hello file')
})

test('close() resolves for a logger without a tracked transport stream', async () => {
  const lines = []
  const stream = new Writable({
    write (chunk, _encoding, cb) {
      lines.push(chunk.toString())
      cb()
    }
  })
  const logger = pino({ level: 'silent' }, stream)

  await logger.close()
  await new Promise((resolve, reject) => {
    logger.close((err) => err ? reject(err) : resolve())
  })

  // The caller-supplied stream is left open.
  assert.equal(stream.writableEnded, false)
  stream.end()
})

test('close() throws when passed a non-function callback', async () => {
  const logger = pino({ level: 'silent' }, new Writable({
    write (_chunk, _encoding, cb) { cb() }
  }))

  assert.throws(() => logger.close('nope'), Error('callback must be a function'))
})
