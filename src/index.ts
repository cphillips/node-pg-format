// reserved Postgres words
import reservedMap from './reserved'

export interface Pattern {
  ident?: string
  literal?: string
  string?: string
}
export interface Config {
  pattern?: Pattern
}

const defaultPattern = {
  ident: 'I',
  literal: 'L',
  string: 's',
}

const fmtPattern = { ...defaultPattern }

// convert to Postgres default ISO 8601 format
function formatDate(date: Date): string {
  if (Number.isNaN(date.getTime())) {
    throw new Error('Invalid date cannot be formatted')
  }
  return date.toISOString().replace('T', ' ').replace('Z', '+00')
}

// A negative number placed right after a minus sign (e.g. "10-%L") would
// otherwise produce "--", which starts a SQL comment and hides the rest of the
// line. Parentheses keep the value numeric and the expression intact.
function formatNumber(text: string): string {
  return text[0] === '-' ? '(' + text + ')' : text
}

function isReserved(value: string): boolean {
  return reservedMap[value.toUpperCase()] === true
}

function assertSupportedType(value: any, kind: string) {
  const type = typeof value
  if (type === 'function' || type === 'symbol') {
    throw new Error('SQL ' + kind + ' cannot be a ' + type)
  }
}

function assertNoNul(text: string, kind: string) {
  if (text.indexOf('\u0000') !== -1) {
    throw new Error('SQL ' + kind + ' cannot contain a NUL (\\u0000) character')
  }
}

function toJson(value: any, kind: string): string {
  const json = JSON.stringify(value)
  if (typeof json !== 'string') {
    throw new Error('SQL ' + kind + ' could not be converted to JSON')
  }
  return json
}

function arrayToList(useSpace: boolean, array: any[], formatter: (value: any) => string) {
  let sql = ''

  sql += useSpace ? ' (' : '('
  for (let i = 0; i < array.length; i++) {
    sql += (i === 0 ? '' : ', ') + formatter(array[i])
  }
  sql += ')'

  return sql
}

// Ported from PostgreSQL 9.2.4 source code in src/interfaces/libpq/fe-exec.c
export function quoteIdent(value: any): string {

  if (value === undefined || value === null) {
    throw new Error('SQL identifier cannot be null or undefined')
  } else if (value === false) {
    return '"f"'
  } else if (value === true) {
    return '"t"'
  } else if (value instanceof Date) {
    return '"' + formatDate(value) + '"'
  } else if (value instanceof Buffer) {
    throw new Error('SQL identifier cannot be a buffer')
  } else if (Array.isArray(value) === true) {
    if (value.length === 0) {
      throw new Error('SQL identifier cannot be an empty array')
    }
    const temp: string[] = []
    for (let i = 0; i < value.length; i++) {
      if (Array.isArray(value[i]) === true) {
        throw new Error('Nested array to grouped list conversion is not supported for SQL identifier')
      } else {
        temp.push(quoteIdent(value[i]))
      }
    }
    return temp.toString()
  }

  assertSupportedType(value, 'identifier')

  if (value === Object(value)) {
    throw new Error('SQL identifier cannot be an object')
  }

  const ident = value.toString().slice(0) // create copy
  assertNoNul(ident, 'identifier')

  // Leave an identifier unquoted only when PostgreSQL would read it back
  // unchanged: lower case (unquoted names are folded to lower case), no dots
  // (a dot would make it a qualified name such as schema.table), and not a
  // reserved word. Use "%I.%I" for qualified names.
  // https://www.postgresql.org/docs/current/sql-syntax-lexical.html#SQL-SYNTAX-IDENTIFIERS
  if (/^[a-z_][a-z0-9_$]*$/.test(ident) === true && isReserved(ident) === false) {
    return ident
  }

  let quoted = '"'

  for (let i = 0; i < ident.length; i++) {
    const c = ident[i]
    if (c === '"') {
      quoted += c + c
    } else {
      quoted += c
    }
  }

  quoted += '"'

  return quoted
}

// Ported from PostgreSQL 9.2.4 source code in src/interfaces/libpq/fe-exec.c
export function quoteLiteral(value: any): string {

  let literal = ''
  let explicitCast: string | null = null

  if (value === undefined || value === null) {
    return 'NULL'
  } else if (typeof value === 'bigint') {
    return formatNumber(BigInt(value).toString())
  } else if (value === Number.POSITIVE_INFINITY) {
    return "'Infinity'"
  } else if (value === Number.NEGATIVE_INFINITY) {
    return "'-Infinity'"
  } else if (Number.isNaN(value)) {
    return "'NaN'"
  } else if (typeof value === 'number') {//Test must be AFTER other special case number tests
    return formatNumber(Number(value).toString())
  } else if (value === false) {
    return "'f'"
  } else if (value === true) {
    return "'t'"
  } else if (value instanceof Date) {
    return "'" + formatDate(value) + "'"
  } else if (value instanceof Buffer) {
    return "E'\\\\x" + value.toString('hex') + "'"
  } else if (Array.isArray(value) === true) {
    if (value.length === 0) {
      throw new Error('SQL literal cannot be an empty array')
    }
    const temp: string[] = []
    for (let i = 0; i < value.length; i++) {
      if (Array.isArray(value[i]) === true) {
        if (value[i].length === 0) {
          throw new Error('SQL literal cannot contain an empty nested array')
        }
        temp.push(arrayToList(i !== 0, value[i], quoteLiteral))
      } else {
        temp.push(quoteLiteral(value[i]))
      }
    }
    return temp.toString()
  }

  assertSupportedType(value, 'literal')

  if (value === Object(value)) {
    explicitCast = 'jsonb'
    literal = toJson(value, 'literal')
  } else {
    literal = value.toString().slice(0) // create copy
  }

  assertNoNul(literal, 'literal')

  let hasBackslash = false
  let quoted = '\''

  for (let i = 0; i < literal.length; i++) {
    const c = literal[i]
    if (c === '\'') {
      quoted += c + c
    } else if (c === '\\') {
      quoted += c + c
      hasBackslash = true
    } else {
      quoted += c
    }
  }

  quoted += '\''

  if (hasBackslash === true) {
    quoted = 'E' + quoted
  }

  if (explicitCast) {
    quoted += '::' + explicitCast
  }

  return quoted
}

export function quoteString(value: any): string {

  if (value === undefined || value === null) {
    return ''
  } else if (value === false) {
    return 'f'
  } else if (value === true) {
    return 't'
  } else if (value instanceof Date) {
    return formatDate(value)
  } else if (value instanceof Buffer) {
    return '\\x' + value.toString('hex')
  } else if (Array.isArray(value) === true) {
    const temp: string[] = []
    for (let i = 0; i < value.length; i++) {
      if (value[i] !== null && value[i] !== undefined) {
        if (Array.isArray(value[i]) === true) {
          temp.push(arrayToList(i !== 0, value[i], quoteString))
        } else {
          temp.push(quoteString(value[i]))
        }
      }
    }
    return temp.toString()
  }

  assertSupportedType(value, 'string')

  if (value === Object(value)) {
    return toJson(value, 'string')
  }

  return value.toString().slice(0) // return copy
}



export function config(cfg?: Config) {

  const next = { ...defaultPattern }

  if (cfg && cfg.pattern) {
    if (cfg.pattern.ident !== undefined) { next.ident = cfg.pattern.ident }
    if (cfg.pattern.literal !== undefined) { next.literal = cfg.pattern.literal }
    if (cfg.pattern.string !== undefined) { next.string = cfg.pattern.string }
  }

  // The patterns are placed in a regular expression, so allow only single
  // letters, and they must differ so every placeholder has one meaning.
  for (const key of ['ident', 'literal', 'string'] as const) {
    const value = next[key]
    if (typeof value !== 'string' || /^[A-Za-z]$/.test(value) === false) {
      throw new Error('config: pattern.' + key + ' must be a single letter (A-Z or a-z)')
    }
  }
  if (next.ident === next.literal || next.ident === next.string || next.literal === next.string) {
    throw new Error('config: pattern.ident, pattern.literal and pattern.string must be different letters')
  }

  fmtPattern.ident = next.ident
  fmtPattern.literal = next.literal
  fmtPattern.string = next.string
}

export function formatWithArray(fmt: string, parameters: any[]): string {

  let index = 0
  const params = parameters

  let reText = '%(%|(\\d+\\$)?['
  reText += fmtPattern.ident
  reText += fmtPattern.literal
  reText += fmtPattern.string
  reText += '])'
  const re = new RegExp(reText, 'g')

  return fmt.replace(re, (_, type) => {

    if (type === '%') {
      return '%'
    }

    let position = index
    const tokens = type.split('$')

    if (tokens.length > 1) {
      position = parseInt(tokens[0]) - 1
      type = tokens[1]
    }

    if (position < 0) {
      throw new Error('specified argument 0 but arguments start at 1')
    } else if (position > params.length - 1) {
      throw new Error('too few arguments')
    }

    index = position + 1

    if (type === fmtPattern.ident) {
      return quoteIdent(params[position])
    } else if (type === fmtPattern.literal) {
      return quoteLiteral(params[position])
    } else if (type === fmtPattern.string) {
      return quoteString(params[position])
    }
    throw new Error('unrecognized format specifier "%' + type + '"')
  })
}

export function format(fmt: string, ...args: any[]): string {
  return formatWithArray(fmt, args)
}
