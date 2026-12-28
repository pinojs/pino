'use strict'

const util = require('node:util')

// getCallSite requires Node >=22.9.0
// getCallSite was renamed in Node 23.3.0 / 22.12.0
const hasGetCallSites = typeof util.getCallSites === 'function'
const getCallSites = util.getCallSites ?? util.getCallSite

function noOpPrepareStackTrace (_, stack) {
  return stack
}

/**
 * Used to get the paths to all scripts up to the point where this function
 * is invoked. It is used to determine the location of a transport script so
 * that it can be properly loaded as a worker thread.
 * 
 * @returns {string[]|undefined} Set of script paths.
 */
module.exports = function getCallers () {
  if (getCallSites) {
    const sites = hasGetCallSites
      ? getCallSites({ sourceMap: false })
      // Fallback to `getCallsite`; does not accept an options object.
      : getCallSites()
    const fileNames = sites.slice(2).map(callSite => callSite.scriptName)
    if (fileNames.some(Boolean)) {
      return fileNames
    }
  }

  const originalPrepare = Error.prepareStackTrace
  Error.prepareStackTrace = noOpPrepareStackTrace
  const stack = new Error().stack
  Error.prepareStackTrace = originalPrepare

  if (!Array.isArray(stack)) {
    return undefined
  }

  const entries = stack.slice(2)

  const fileNames = []

  for (const entry of entries) {
    if (!entry) {
      continue
    }

    fileNames.push(entry.getFileName())
  }

  return fileNames
}
