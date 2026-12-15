'use strict'

const { pipeline, PassThrough, Writable } = require('node:stream')
const pino = require('../pino.js')
const build = require('pino-abstract-transport')
const loadTransportStreamBuilder = require('./transport-stream')

// This file is not checked by the code coverage tool,
// as it is not reliable.

/* istanbul ignore file */

/*
 * > Multiple targets & pipelines
 *
 *
 * ┌─────────────────────────────────────────────────┐    ┌─────┐
 * │                                                 │    │  p  │
 * │                                                 │    │  i  │
 * │                   target                        │    │  n  │
 * │               │ ────────────────────────────────┼────┤  o  │
 * │   targets     │   target                        │    │  .  │
 * │ ────────────► │ ────────────────────────────────┼────┤  m  │       source
 * │               │   target                        │    │  u  │         │
 * │               │ ────────────────────────────────┼────┤  l  │         │write
 * │               │                                 │    │  t  │         ▼
 * │               │  pipeline   ┌───────────────┐   │    │  i  │      ┌────────┐
 * │               │ ──────────► │  PassThrough  ├───┼────┤  s  ├──────┤        │
 * │               │             └───────────────┘   │    │  t  │ write│ Thread │
 * │               │                                 │    │  r  │◄─────┤ Stream │
 * │               │  pipeline   ┌───────────────┐   │    │  e  │      │        │
 * │               │ ──────────► │  PassThrough  ├───┼────┤  a  │      └────────┘
 * │                             └───────────────┘   │    │  m  │
 * │                                                 │    │     │
 * └─────────────────────────────────────────────────┘    └─────┘
 *
 *
 *
 *  > One single pipeline or target
 *
 *
 *                                                           source
 *                                                             │
 * ┌────────────────────────────────────────────────┐          │write
 * │                                                │          ▼
 * │                                                │      ┌────────┐
 * │   targets     │   target                       │      │        │
 * │ ────────────► │  ──────────────────────────────┤      │        │
 * │               │                                │      │        │
 * │                                                ├──────┤        │
 * │                                                │      │        │
 * │                                                │      │        │
 * │                     OR                         │      │        │
 * │                                                │      │        │
 * │                                                │      │        │
 * │                               ┌──────────────┐ │      │        │
 * │   targets     │   pipeline    │              │ │      │ Thread │
 * │ ────────────► │  ────────────►│ PassThrough  ├─┤      │ Stream │
 * │               │               │              │ │      │        │
 * │                               └──────────────┘ │      │        │
 * │                                                │      │        │
 * │                     OR                         │ write│        │
 * │                                                │◄─────┤        │
 * │                                                │      │        │
 * │                ┌──────────────┐                │      │        │
 * │    pipeline    │              │                │      │        │
 * │ ──────────────►│ PassThrough  ├────────────────┤      │        │
 * │                │              │                │      │        │
 * │                └──────────────┘                │      └────────┘
 * │                                                │
 * │                                                │
 * └────────────────────────────────────────────────┘
 */

module.exports = async function ({ targets, pipelines, levels, dedupe }) {
  const targetStreams = []

  // Process targets
  if (targets && targets.length) {
    targets = await Promise.all(targets.map(async (t) => {
      const fn = await loadTransportStreamBuilder(t.target)
      const stream = await fn(t.options)
      return {
        level: t.level,
        stream
      }
    }))

    targetStreams.push(...targets)
  }

  // Process pipelines
  if (pipelines && pipelines.length) {
    pipelines = await Promise.all(
      pipelines.map(async (p) => {
        let level
        const pipeDests = await Promise.all(
          p.map(async (t) => {
            // level assigned to pipeline is duplicated over all its targets, just store it
            level = t.level
            const fn = await loadTransportStreamBuilder(t.target)
            const stream = await fn(t.options)
            return stream
          }
          ))

        return {
          level,
          stream: createPipeline(pipeDests)
        }
      })
    )
    targetStreams.push(...pipelines)
  }

  // Skip building the multistream step if either one single pipeline or target is defined and
  // return directly the stream instance back to TreadStream.
  // This is equivalent to define either:
  //
  // pino.transport({ target: ... })
  //
  // OR
  //
  // pino.transport({ pipeline: ... })
  //
  // When a `level` is set on the single target/pipeline, fall through to the
  // multistream path so the per-target level filter is honored (#1996).
  if (targetStreams.length === 1 && targetStreams[0].level == null) {
    return targetStreams[0].stream
  } else {
    for (const transport of targetStreams) {
      transport.closed = false
      transport.stream.once('close', function () {
        transport.closed = true
      })
    }

    return build(process, {
      parse: 'lines',
      metadata: true,
      close (err, cb) {
        let expected = 0
        for (const transport of targetStreams) {
          if (transport.closed) {
            continue
          }
          expected++
          transport.stream.once('close', closeCb)
          transport.stream.end()
        }

        if (expected === 0) {
          cb(err)
        }

        function closeCb () {
          if (--expected === 0) {
            cb(err)
          }
        }
      }
    })
  }

  // TODO: Why split2 was not used for pipelines?
  function process (stream) {
    for (const transport of targetStreams) {
      transport.stream.on('error', function (err) {
        if (!stream.destroyed) {
          stream.destroy(err)
        }
      })
    }

    const multi = pino.multistream(targetStreams, { levels, dedupe })
    // TODO manage backpressure
    stream.on('data', function (chunk) {
      const { lastTime, lastMsg, lastObj, lastLevel } = this
      multi.lastLevel = lastLevel
      multi.lastTime = lastTime
      multi.lastMsg = lastMsg
      multi.lastObj = lastObj

      // TODO handle backpressure
      multi.write(chunk + '\n')
    })
  }

  /**
 * Creates a pipeline using the provided streams and return an instance of `Writable` stream
 * as a source for the pipeline.
 *
 * @param {(TransformStream|WritableStream)[]} streams An array of streams.
 *   All intermediate streams in the array *MUST* be `Transform` streams and only the last one `Writable`.
 * @returns A `Writable` stream instance representing the source stream of the pipeline
 */
  function createPipeline (streams) {
    let pipelineDone = false
    let pipelineErr = null
    let finishCb = null
    let drainCb = null

    const source = new PassThrough({ autoDestroy: true })
    const stream = new Writable({
      autoDestroy: true,
      write (chunk, encoding, cb) {
        if (pipelineDone) {
          cb(pipelineErr)
          return
        }
        if (!source.write(chunk, encoding)) {
          drainCb = cb
          source.once('drain', onDrain)
        } else {
          cb()
        }

        function onDrain () {
          drainCb = null
          cb()
        }
      },
      final (cb) {
        if (pipelineDone) {
          cb(pipelineErr)
          return
        }
        finishCb = cb
        source.end()
      },
      destroy (err, cb) {
        if (drainCb) {
          const pendingWriteCb = drainCb
          drainCb = null
          source.removeAllListeners('drain')
          pendingWriteCb(err)
        }
        if (pipelineDone) {
          cb(err || pipelineErr)
          return
        }
        finishCb = (pipeErr) => cb(err || pipeErr)
        source.destroy(err)
      }
    })

    pipeline(source, ...streams, function (err) {
      pipelineDone = true
      const reportedErr = err && err.code !== 'ERR_STREAM_PREMATURE_CLOSE' ? err : null
      pipelineErr = reportedErr

      if (drainCb) {
        const pendingWriteCb = drainCb
        drainCb = null
        source.removeAllListeners('drain')
        pendingWriteCb(reportedErr)
      }

      if (finishCb) {
        const cb = finishCb
        finishCb = null
        cb(reportedErr)
      } else if (reportedErr) {
        stream.destroy(reportedErr)
      } else {
        stream.destroy()
      }
    })

    return stream
  }
}
