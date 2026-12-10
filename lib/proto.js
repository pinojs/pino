'use strict'

/* eslint no-prototype-builtins: 0 */

const { EventEmitter } = require('node:events')
const {
  lsCacheSym,
  levelValSym,
  setLevelSym,
  getLevelSym,
  chindingsSym,
  mixinSym,
  asJsonSym,
  writeSym,
  mixinMergeStrategySym,
  timeSym,
  timeSliceIndexSym,
  streamSym,
  serializersSym,
  formattersSym,
  errorKeySym,
  messageKeySym,
  useOnlyCustomLevelsSym,
  needsMetadataGsym,
  redactFmtSym,
  stringifySym,
  stringifySafeSym,
  formatOptsSym,
  stringifiersSym,
  msgPrefixSym,
  hooksSym,
  closeSym,
  transportStreamSym
} = require('./symbols')
const {
  getLevel,
  setLevel,
  isLevelEnabled,
  mappings,
  initialLsCache,
  genLsCache,
  assertNoLevelCollisions
} = require('./levels')
const {
  asChindings,
  asJson,
  buildFormatters,
  stringify,
  noop
} = require('./tools')
const {
  version
} = require('./meta')
const redaction = require('./redaction')

// note: use of class is satirical
// https://github.com/pinojs/pino/pull/433#pullrequestreview-127703127
const constructor = class Pino {}
const prototype = {
  constructor,
  child,
  bindings,
  setBindings,
  flush,
  close,
  isLevelEnabled,
  version,
  get level () { return this[getLevelSym]() },
  set level (lvl) { this[setLevelSym](lvl) },
  get levelVal () { return this[levelValSym] },
  set levelVal (n) { throw Error('levelVal is read-only') },
  get msgPrefix () { return this[msgPrefixSym] },
  get [Symbol.toStringTag] () { return 'Pino' },
  [lsCacheSym]: initialLsCache,
  [writeSym]: write,
  [asJsonSym]: asJson,
  [getLevelSym]: getLevel,
  [setLevelSym]: setLevel
}

Object.setPrototypeOf(prototype, EventEmitter.prototype)

// exporting and consuming the prototype object using factory pattern fixes scoping issues with getters when serializing
module.exports = function () {
  return Object.create(prototype)
}

const resetChildingsFormatter = bindings => bindings
function child (bindings, options) {
  if (!bindings) {
    throw Error('missing bindings for child Pino')
  }
  const serializers = this[serializersSym]
  const formatters = this[formattersSym]
  const instance = Object.create(this)

  // Children share the parent stream but never own it: shadow the tracked
  // transport stream and close flag so child.close() cannot end a stream
  // it does not own. Only the logger that created the stream (which holds
  // transportStreamSym as an own property) may close it.
  instance[transportStreamSym] = null
  instance[closeSym] = false

  // If an `options` object was not supplied, we can improve
  // the performance of child creation by skipping
  // the checks for set options and simply return
  // a baseline instance.
  if (options == null) {
    if (instance[formattersSym].bindings !== resetChildingsFormatter) {
      instance[formattersSym] = buildFormatters(
        formatters.level,
        resetChildingsFormatter,
        formatters.log
      )
    }

    instance[chindingsSym] = asChindings(instance, bindings)

    if (this.onChild !== noop) {
      this.onChild(instance)
    }

    return instance
  }

  if (Object.prototype.hasOwnProperty.call(options, 'serializers') === true) {
    instance[serializersSym] = Object.create(null)

    for (const k in serializers) {
      instance[serializersSym][k] = serializers[k]
    }
    const parentSymbols = Object.getOwnPropertySymbols(serializers)
    /* eslint no-var: off */
    for (var i = 0; i < parentSymbols.length; i++) {
      const ks = parentSymbols[i]
      instance[serializersSym][ks] = serializers[ks]
    }

    for (const bk in options.serializers) {
      instance[serializersSym][bk] = options.serializers[bk]
    }
    const bindingsSymbols = Object.getOwnPropertySymbols(options.serializers)
    for (var bi = 0; bi < bindingsSymbols.length; bi++) {
      const bks = bindingsSymbols[bi]
      instance[serializersSym][bks] = options.serializers[bks]
    }
  } else instance[serializersSym] = serializers
  if (Object.prototype.hasOwnProperty.call(options, 'formatters')) {
    const { level, bindings: chindings, log } = options.formatters
    instance[formattersSym] = buildFormatters(
      level || formatters.level,
      chindings || resetChildingsFormatter,
      log || formatters.log
    )
  } else {
    instance[formattersSym] = buildFormatters(
      formatters.level,
      resetChildingsFormatter,
      formatters.log
    )
  }
  if (Object.prototype.hasOwnProperty.call(options, 'customLevels') === true) {
    assertNoLevelCollisions(this.levels, options.customLevels)
    instance.levels = mappings(options.customLevels, instance[useOnlyCustomLevelsSym])
    genLsCache(instance)
  }

  // redact must place before asChindings and only replace if exist
  if ((typeof options.redact === 'object' && options.redact !== null) || Array.isArray(options.redact)) {
    instance.redact = options.redact // replace redact directly
    // redaction calls the serializer as a plain function, so it has to carry
    // the safe stringifier with it the way pino.js does. Without the bind the
    // fallback path throws and every value it touches turns into the
    // "unable to serialize" placeholder.
    const stringifiers = redaction(instance.redact, stringify.bind({
      [stringifySafeSym]: instance[stringifySafeSym]
    }))
    const formatOpts = { stringify: stringifiers[redactFmtSym] }
    instance[stringifySym] = stringify
    instance[stringifiersSym] = stringifiers
    instance[formatOptsSym] = formatOpts
  }

  if (typeof options.msgPrefix === 'string') {
    instance[msgPrefixSym] = (this[msgPrefixSym] || '') + options.msgPrefix
  }

  instance[chindingsSym] = asChindings(instance, bindings)
  if ((options.level !== undefined && options.level !== this.level) || Object.prototype.hasOwnProperty.call(options, 'customLevels')) {
    const childLevel = options.level !== undefined ? options.level : this.level
    instance[setLevelSym](childLevel)
  }
  this.onChild(instance)
  return instance
}

function bindings () {
  const chindings = this[chindingsSym]
  const chindingsJson = `{${chindings.substr(1)}}` // at least contains ,"pid":7068,"hostname":"myMac"
  const bindingsFromJson = JSON.parse(chindingsJson)
  delete bindingsFromJson.pid
  delete bindingsFromJson.hostname
  return bindingsFromJson
}

function setBindings (newBindings) {
  const chindings = asChindings(this, newBindings)
  this[chindingsSym] = chindings
}

/**
 * Default strategy for creating `mergeObject` from arguments and the result from `mixin()`.
 * Fields from `mergeObject` have higher priority in this strategy.
 *
 * @param {Object} mergeObject The object a user has supplied to the logging function.
 * @param {Object} mixinObject The result of the `mixin` method.
 * @return {Object}
 */
function defaultMixinMergeStrategy (mergeObject, mixinObject) {
  return Object.assign(mixinObject, mergeObject)
}

function write (_obj, msg, num) {
  const t = this[timeSym]()
  const mixin = this[mixinSym]
  const errorKey = this[errorKeySym]
  const messageKey = this[messageKeySym]
  const mixinMergeStrategy = this[mixinMergeStrategySym] || defaultMixinMergeStrategy
  let obj
  const streamWriteHook = this[hooksSym].streamWrite

  if (_obj === undefined || _obj === null) {
    obj = {}
  } else if (_obj instanceof Error) {
    obj = { [errorKey]: _obj }
    if (msg === undefined) {
      msg = _obj.message
    }
  } else {
    obj = _obj
    if (msg === undefined && _obj[messageKey] === undefined && _obj[errorKey]) {
      msg = _obj[errorKey].message
    }
  }

  if (mixin) {
    obj = mixinMergeStrategy(obj, mixin(obj, num, this))
  }

  const s = this[asJsonSym](obj, msg, num, t)

  const stream = this[streamSym]
  if (stream[needsMetadataGsym] === true) {
    stream.lastLevel = num
    stream.lastObj = obj
    stream.lastMsg = msg
    stream.lastTime = t.slice(this[timeSliceIndexSym])
    stream.lastLogger = this // for child loggers
  }
  stream.write(streamWriteHook ? streamWriteHook(s) : s)
}

function flush (cb) {
  if (cb != null && typeof cb !== 'function') {
    throw Error('callback must be a function')
  }

  const stream = this[streamSym]

  if (typeof stream.flush === 'function') {
    stream.flush(cb || noop)
  } else if (cb) cb()
}

/**
 * Ends the stream tracked on this logger, if any, so transport worker
 * threads can exit. Only the logger that created the stream owns it:
 * children shadow transportStreamSym with null, so child.close() never
 * ends the shared parent stream. Caller-supplied streams are not tracked
 * and are left untouched; ownership stays with the caller. Idempotent:
 * subsequent calls resolve without ending the stream again (some stream
 * implementations, such as SonicBoom, throw when ended after destroy).
 *
 * @param {Function} [cb] Optional callback invoked once the stream has
 *   finished. When omitted, a promise is returned instead.
 * @return {Promise<void>|undefined}
 */
function close (cb) {
  if (cb != null && typeof cb !== 'function') {
    throw Error('callback must be a function')
  }

  let resolvePromise
  let promise
  if (cb === undefined) {
    promise = new Promise((resolve) => {
      resolvePromise = resolve
    })
  }
  const done = () => {
    // Balance the ref() taken at the start of close(): the transport
    // worker runs unref'd once ready, so without this the event loop
    // could drain before the stream emits 'close'.
    if (streamToUnref !== null && typeof streamToUnref.unref === 'function') {
      streamToUnref.unref()
      streamToUnref = null
    }
    if (cb !== undefined) cb()
    else resolvePromise()
  }

  const isOwner = Object.prototype.hasOwnProperty.call(this, transportStreamSym)
  const stream = isOwner === true ? this[transportStreamSym] : null
  let streamToUnref = null

  if (stream === null || stream === undefined || this[closeSym] === true) {
    done()
    return promise
  }
  this[closeSym] = true

  if (typeof stream.end !== 'function') {
    done()
    return promise
  }

  // Transport workers are unref'd once ready (see lib/transport.js), so
  // an awaited close() promise must keep the event loop alive until the
  // stream finishes; unref again in done().
  if (typeof stream.ref === 'function') {
    stream.ref()
    streamToUnref = stream
  }

  const endStream = () => {
    if (stream.writableEnded === true || stream.closed === true) {
      done()
      return
    }
    try {
      stream.end()
    } catch {
      // e.g. SonicBoom throws when ended after destroy; close() stays
      // idempotent and treats an already-ended stream as closed.
      done()
      return
    }
    if (typeof stream.once === 'function') {
      stream.once('close', done)
    } else {
      done()
    }
  }

  // Best effort: flush pending lines before ending. Ending first could
  // drop buffered records; a flush failure must not prevent closing. The
  // flush can hang if the transport worker never became ready, so guard
  // it with a timeout and proceed to end the stream regardless.
  if (typeof stream.flush === 'function') {
    let flushSettled = false
    const onFlush = () => {
      if (flushSettled === true) return
      flushSettled = true
      clearTimeout(flushTimer)
      endStream()
    }
    const flushTimer = setTimeout(onFlush, 1000)
    if (typeof flushTimer.unref === 'function') flushTimer.unref()
    try {
      stream.flush(onFlush)
    } catch {
      onFlush()
    }
  } else {
    endStream()
  }

  return promise
}
