'use strict'

const { Transform } = require('node:stream')

module.exports = () => new Transform({
  transform (chunk, enc, cb) {
    cb(new Error('transform failed'))
  }
})
