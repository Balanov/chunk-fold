import sax from './vendor/sax.cjs'

// Consume only test cases. A pytest collection error is a synthetic testcase/error,
// not an assertion failure. Never resolve DTDs, remote resources or custom entities.
export function readJUnit(text, add) {
  function invalid() {
    throw Error('Invalid or unsupported JUnit XML')
  }
  // Reject declarations via SAX, not by scanning literal diagnostic text in CDATA.
  const parser = sax.parser(true, { strictEntities: true })
  const stack = []
  let roots = 0,
    suites = 0,
    current,
    problem,
    cases = 0,
    failed = 0,
    errors = 0,
    split = 0,
    previous
  const counts = (attr, key, n) => {
    if (attr[key] !== undefined && (!/^\d+$/.test(attr[key]) || Number(attr[key]) !== n)) invalid()
  }
  parser.onerror = parser.ondoctype = parser.onsgmldeclaration = invalid
  parser.onopentag = ({ name, attributes }) => {
    const parent = stack.at(-1)?.name
    if (stack.length > 64) invalid()
    if (!parent && (++roots !== 1 || !['testsuites', 'testsuite'].includes(name))) invalid()
    if (name === 'testsuites' && parent) invalid()
    if (name === 'testsuite') {
      if (parent && !['testsuites', 'testsuite'].includes(parent)) invalid()
      previous = null
      suites++
    }
    if (name === 'testcase') {
      if (!['testsuite', 'testsuites'].includes(parent) || current) invalid()
      current = {
        name: attributes.name || 'case ' + (cases + 1),
        className: attributes.classname,
        source: 'testcase ' + ++cases,
        failure: [],
        error: [],
        teardown: false,
      }
    }
    if (name === 'failure' || name === 'error') {
      if (parent !== 'testcase' || !current || problem) invalid()
      if (name === 'error' && attributes.message?.startsWith('failed on teardown')) current.teardown = true
      problem = { type: attributes.type ?? '', message: attributes.message, body: [] }
    }
    stack.push({ name, attributes, failed, errors, cases, split })
  }
  parser.ontext = parser.oncdata = (s) => {
    if (problem) problem.body.push(s)
  }
  parser.onclosetag = (name) => {
    const opened = stack.pop()
    if (!opened || name !== opened.name) invalid()
    if (name === 'failure' || name === 'error') {
      current[name].push(problem.type, problem.message ?? '', problem.body.join(''))
      problem = null
    }
    if (name === 'testcase') {
      // pytest emits two adjacent XML testcases for one failed call + failed teardown.
      if (
        current.teardown &&
        previous?.failure.length &&
        previous.name === current.name &&
        previous.className === current.className
      )
        split++
      if (current.failure.length) {
        failed++
        add('test', current.name, current.source, current.failure)
      }
      if (current.error.length) {
        errors++
        add('error', current.name, current.source, current.error)
      }
      previous = current
      current = null
    }
    if (name === 'testsuite' || name === 'testsuites') {
      const seen = cases - opened.cases
      if (String(seen) !== opened.attributes.tests)
        counts(opened.attributes, 'tests', seen - (split - opened.split))
      counts(opened.attributes, 'failures', failed - opened.failed)
      counts(opened.attributes, 'errors', errors - opened.errors)
    }
  }
  for (let offset = 0; offset < text.length; offset += 32768) parser.write(text.slice(offset, offset + 32768))
  parser.close()
  if ((!suites && !cases) || stack.length || roots !== 1) invalid()
}
