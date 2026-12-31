'use strict'

const build = require('pino-abstract-transport')
const { pipeline, Transform } = require('node:stream')
module.exports = () => {
  return build(function (source) {
    const failingStream = new Transform({
      autoDestroy: true,
      objectMode: true,
      transform (chunk, enc, cb) {
        cb(new Error('transform failed'))
      }
    })
    pipeline(source, failingStream, () => {})
    return failingStream
  }, {
    enablePipelining: true
  })
}
