const getCallers = require('../../lib/get-callers.js')

module.exports = function loop (count) {
  if (count <= 0) return getCallers()
  return loop(count - 1)
}
