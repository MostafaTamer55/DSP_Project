#!/usr/bin/env node
/**
 * scripts/validate_question_bank.mjs
 *
 * يفحص كل ملفات بنك الأسئلة اللي في:
 *   src/features/assessment/data/bank/**\/*.json
 *
 * الاستخدام:  npm run validate:bank
 * كود الخروج 1 لو فيه أخطاء، و0 لو كله تمام.
 */
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join, basename, relative, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = process.cwd()
const BANK_DIR = join(ROOT, 'src/features/assessment/data/bank')
const EXAM_BANK_DATA = join(ROOT, 'src/features/exams/pages/examBankData.js')

const TYPES = new Set(['mcq', 'true_false', 'numeric'])
const REQUIRED = ['id', 'subject', 'lectureId', 'type', 'difficulty', 'tags', 'prompt', 'explanation']
const ID_PATTERN = /^[a-z]+-l\d{2,}-\d{3}$/

function walkJson(dir) {
  const out = []
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walkJson(full))
    else if (entry.name.toLowerCase().endsWith('.json')) out.push(full)
  }
  return out
}

async function loadLectureIds() {
  if (!existsSync(EXAM_BANK_DATA)) {
    console.warn('! examBankData.js not found, skipping the lectureId existence check')
    return null
  }
  try {
    const mod = await import(pathToFileURL(EXAM_BANK_DATA).href)
    const ids = new Set()
    const collect = (value) => {
      if (!value || typeof value !== 'object') return
      if (Array.isArray(value)) return value.forEach(collect)
      for (const [key, val] of Object.entries(value)) {
        if (['id', 'lectureId', 'lecture', 'lectureNumber'].includes(key) && ['string', 'number'].includes(typeof val)) {
          ids.add(String(val))
        }
        collect(val)
      }
    }
    Object.values(mod).forEach(collect)
    return ids.size ? ids : null
  } catch (err) {
    console.warn(`! could not load examBankData.js (${err.message}), skipping the lectureId existence check`)
    return null
  }
}

function validateFile(file, seenIds, lectureIds) {
  const rel = relative(ROOT, file)
  const errors = []
  let data
  try {
    data = JSON.parse(readFileSync(file, 'utf8'))
  } catch (err) {
    return { rel, count: 0, errors: [`invalid JSON: ${err.message}`] }
  }

  const questions = Array.isArray(data) ? data : Array.isArray(data.questions) ? data.questions : null
  if (!questions) {
    return { rel, count: 0, errors: ['file must be an array of questions or { "questions": [...] }'] }
  }

  const parts = rel.split(sep)
  const folderSubject = parts.length >= 2 ? parts[parts.length - 2] : ''
  const fileLecture = basename(file, '.json')

  questions.forEach((q, index) => {
    const label = q && q.id ? q.id : `#${index + 1}`
    const where = `${rel} -> ${label}`
    const err = (message) => errors.push(`${where}: ${message}`)

    if (!q || typeof q !== 'object' || Array.isArray(q)) {
      err('question is not an object')
      return
    }

    for (const field of REQUIRED) {
      const value = q[field]
      const empty =
        value === undefined ||
        value === null ||
        (typeof value === 'string' && !value.trim()) ||
        (Array.isArray(value) && value.length === 0)
      if (empty) err(`missing required field "${field}"`)
    }

    if (q.id) {
      if (seenIds.has(q.id)) err(`duplicate id (already used in ${seenIds.get(q.id)})`)
      else seenIds.set(q.id, rel)
      if (!ID_PATTERN.test(String(q.id))) err(`id "${q.id}" should look like dsp-l06-001`)
    }

    if (q.subject && folderSubject && String(q.subject).toLowerCase() !== folderSubject.toLowerCase()) {
      err(`subject "${q.subject}" does not match its folder "${folderSubject}"`)
    }

    if (q.lectureId && String(q.lectureId) !== fileLecture) {
      err(`lectureId "${q.lectureId}" does not match the file name "${fileLecture}"`)
    }

    if (q.lectureId && lectureIds && !lectureIds.has(String(q.lectureId))) {
      err(`lectureId "${q.lectureId}" was not found in examBankData.js`)
    }

    if (q.type && !TYPES.has(q.type)) {
      err(`unknown type "${q.type}" (allowed: mcq, true_false, numeric)`)
      return
    }

    if (q.type === 'mcq') {
      const options = q.options
      if (!Array.isArray(options) || options.length < 2) {
        err('mcq needs at least 2 options')
      } else {
        if (options.some((option) => !String(option).trim())) err('mcq has an empty option')
        const correctIndex = q.correctIndex
        if (!Number.isInteger(correctIndex)) err('mcq needs an integer correctIndex')
        else if (correctIndex < 0 || correctIndex >= options.length) {
          err(`correctIndex ${correctIndex} is outside the options (0..${options.length - 1})`)
        }
      }
      if ('correct' in q) err('mcq should not also have "correct"')
    }

    if (q.type === 'true_false') {
      if (typeof q.correct !== 'boolean') err('true_false needs correct: true or false')
      if (q.options) err('true_false should not have options')
    }

    if (q.type === 'numeric') {
      if (typeof q.correctValue !== 'number' || Number.isNaN(q.correctValue)) {
        err('numeric needs a numeric correctValue')
      }
      if (q.tolerance !== undefined) {
        if (typeof q.tolerance !== 'number' || Number.isNaN(q.tolerance) || q.tolerance < 0) {
          err('numeric tolerance must be a non-negative number')
        }
      }
    }

    if (q.difficulty !== undefined && q.difficulty !== null) {
      if (!Number.isInteger(q.difficulty) || q.difficulty < 1 || q.difficulty > 5) {
        err('difficulty must be an integer from 1 to 5')
      }
    }

    if (q.tags !== undefined && q.tags !== null) {
      if (!Array.isArray(q.tags) || q.tags.some((tag) => typeof tag !== 'string')) {
        err('tags must be an array of strings')
      }
    }
  })

  return { rel, count: questions.length, errors }
}

async function main() {
  if (!existsSync(BANK_DIR)) {
    console.warn(`! bank folder not found yet: ${relative(ROOT, BANK_DIR)}`)
    console.warn('  nothing to validate, add question files first')
    process.exit(0)
  }

  const files = walkJson(BANK_DIR)
  if (files.length === 0) {
    console.warn(`! no question bank files yet under ${relative(ROOT, BANK_DIR)}`)
  }

  const lectureIds = await loadLectureIds()
  const seenIds = new Map()
  let totalQuestions = 0
  let totalErrors = 0

  for (const file of files) {
    const { rel, count, errors } = validateFile(file, seenIds, lectureIds)
    totalQuestions += count
    totalErrors += errors.length
    const status = errors.length === 0 ? 'OK  ' : 'FAIL'
    console.log(`${status} ${rel}  (${count} questions)`)
    for (const error of errors.slice(0, 50)) console.log(`     - ${error}`)
    if (errors.length > 50) console.log(`     ... and ${errors.length - 50} more`)
  }

  console.log('')
  console.log(`files: ${files.length}   questions: ${totalQuestions}   errors: ${totalErrors}`)
  if (totalErrors > 0) {
    console.log('validate:bank failed')
    process.exit(1)
  }
  console.log('validate:bank passed')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
