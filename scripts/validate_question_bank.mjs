#!/usr/bin/env node


/*
  Validator for the question bank (DSP and Signals).
  Usage: npm run validate:bank
*/


import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, '..');
const defaultBankRoot = path.join(projectRoot, 'src/features/assessment/data/bank');
const SUBJECTS = [
  { folder: 'dsp', name: 'DSP' },
  { folder: 'signals', name: 'Signals' },
];
const ID_PATTERN = /^[a-z]+-l\d{2,}-\d{3}$/;

function printUsage() {
  console.log(`Usage: node scripts/validate_question_bank.mjs [--root <bank-directory>]

Validates JSON question files from the "dsp" and "signals" folders.
By default, the root is src/features/assessment/data/bank.
If --root is provided, it must be the parent bank directory containing dsp/ and/or signals/.`);
}

function parseArgs(args) {
  let bankRoot = defaultBankRoot;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--help' || args[i] === '-h') {
      printUsage();
      process.exit(0);
    }
    if (args[i] === '--root') {
      if (!args[i + 1]) throw new Error('--root requires a bank directory path.');
      bankRoot = path.resolve(args[i + 1]);
      i += 1;
      continue;
    }
    throw new Error(`Unknown argument: ${args[i]}`);
  }
  return bankRoot;
}

async function listJsonFiles(directory) {
  const files = [];
  async function visit(current) {
    const entries = await fs.readdir(current, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const entryPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        await visit(entryPath);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.json')) {
        files.push(entryPath);
      }
    }
  }
  await visit(directory);
  return files;
}

function displayPath(filePath, subjectRoot) {
  const relativeToProject = path.relative(projectRoot, filePath);
  if (!relativeToProject.startsWith(`..${path.sep}`) && relativeToProject !== '..') {
    return relativeToProject.split(path.sep).join('/');
  }
  return path.relative(subjectRoot, filePath).split(path.sep).join('/');
}

function issue(errors, location, message) {
  errors.push(`${location}: ${message}`);
}

function requireString(question, field, location, errors) {
  if (typeof question[field] !== 'string' || question[field].trim() === '') {
    issue(errors, location, `"${field}" must be a non-empty string.`);
  }
}

function validateQuestion(question, location, subject, lectureIds, seenIds, errors) {
  if (!question || typeof question !== 'object' || Array.isArray(question)) {
    issue(errors, location, 'question must be a JSON object.');
    return;
  }

  for (const field of ['id', 'subject', 'lectureId', 'type', 'prompt', 'explanation']) {
    requireString(question, field, location, errors);
  }

  if (!Number.isInteger(question.difficulty) || ![1, 2, 3].includes(question.difficulty)) {
    issue(errors, location, '"difficulty" must be an integer from 1 to 3.');
  }
  if (!Array.isArray(question.tags) || question.tags.some((tag) => typeof tag !== 'string' || tag.trim() === '')) {
    issue(errors, location, '"tags" must be an array of non-empty strings.');
  }

  if (typeof question.id === 'string' && question.id.trim() !== '') {
    const id = question.id.trim();
    if (seenIds.has(id)) {
      issue(errors, location, `duplicate question id "${id}" (first seen at ${seenIds.get(id)}).`);
    } else {
      seenIds.set(id, location);
    }
    if (!ID_PATTERN.test(id)) {
      issue(errors, location, `id "${id}" must look like "dsp-l01-001".`);
    }
  }

  if (typeof question.subject !== 'string' || question.subject.trim().toLowerCase() !== subject.name.toLowerCase()) {
    issue(errors, location, `"subject" must be "${subject.name}" for questions in the ${subject.folder}/ folder.`);
  }

  if (typeof question.lectureId === 'string' && question.lectureId.trim() !== ''
    && !lectureIds.has(question.lectureId)) {
    issue(errors, location, `lectureId "${question.lectureId}" is not listed for "${subject.folder}" in examBankData.js.`);
  }

  switch (question.type) {
    case 'mcq': {
      if (!Array.isArray(question.options) || question.options.length === 0
        || question.options.some((option) => typeof option !== 'string' || option.trim() === '')) {
        issue(errors, location, '"options" must be a non-empty array of non-empty strings for an mcq question.');
      }
      if (!Number.isInteger(question.correctIndex)) {
        issue(errors, location, '"correctIndex" must be an integer for an mcq question.');
      } else if (Array.isArray(question.options)
        && (question.correctIndex < 0 || question.correctIndex >= question.options.length)) {
        issue(errors, location, `"correctIndex" (${question.correctIndex}) must point to an existing option (0-${question.options.length - 1}).`);
      }
      break;
    }
    case 'true_false':
      if (typeof question.correct !== 'boolean') {
        issue(errors, location, '"correct" must be a boolean for a true_false question.');
      }
      break;
    case 'numeric':
      if (typeof question.correctValue !== 'number' || !Number.isFinite(question.correctValue)) {
        issue(errors, location, '"correctValue" must be a finite number for a numeric question.');
      }
      if (typeof question.tolerance !== 'number' || !Number.isFinite(question.tolerance) || question.tolerance < 0) {
        issue(errors, location, '"tolerance" must be a finite, non-negative number for a numeric question.');
      }
      if (question.unit !== undefined && typeof question.unit !== 'string') {
        issue(errors, location, '"unit" must be a string when provided.');
      }
      break;
    default:
      issue(errors, location, `unsupported question type "${question.type}" (expected mcq, true_false, or numeric).`);
  }

  if (question.sourceFileId !== undefined
    && (typeof question.sourceFileId !== 'string' || question.sourceFileId.trim() === '')) {
    issue(errors, location, '"sourceFileId" must be a non-empty string when provided.');
  }
}

async function main() {
  let bankRoot;
  try {
    bankRoot = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`Error: ${error.message}`);
    printUsage();
    process.exitCode = 2;
    return;
  }

  let lecturesByCourse;
  try {
    ({ lecturesByCourse } = await import(pathToFileURL(
      path.join(projectRoot, 'src/features/exams/pages/examBankData.js'),
    ).href));
  } catch (error) {
    console.error(`Could not load lecture list from examBankData.js: ${error.message}`);
    process.exitCode = 2;
    return;
  }

  const errors = [];
  const seenIds = new Map();
  let questionCount = 0;
  let fileCount = 0;

  for (const subject of SUBJECTS) {
    const lectureIds = new Set((lecturesByCourse[subject.folder] ?? []).map((lecture) => lecture.id));
    const subjectRoot = path.join(bankRoot, subject.folder);

    let files;
    try {
      const stats = await fs.stat(subjectRoot);
      if (!stats.isDirectory()) throw new Error('path is not a directory');
      files = await listJsonFiles(subjectRoot);
    } catch (error) {
      if (error.code === 'ENOENT') {
        console.log(`Note: no ${subject.name} folder at ${subjectRoot}, skipping.`);
        continue;
      }
      console.error(`Could not read ${subject.name} question-bank directory ${subjectRoot}: ${error.message}`);
      process.exitCode = 2;
      return;
    }

    for (const file of files) {
      fileCount += 1;
      const fileLocation = displayPath(file, subjectRoot);
      let questions;
      try {
        questions = JSON.parse(await fs.readFile(file, 'utf8'));
      } catch (error) {
        issue(errors, fileLocation, `invalid JSON (${error.message}).`);
        continue;
      }

      if (!Array.isArray(questions)) {
        issue(errors, fileLocation, 'file must contain a JSON array of questions.');
        continue;
      }
      if (questions.length === 0) {
        issue(errors, fileLocation, 'question array must not be empty.');
        continue;
      }

      questions.forEach((question, index) => {
        questionCount += 1;
        validateQuestion(question, `${fileLocation} [${index + 1}]`, subject, lectureIds, seenIds, errors);
      });
    }
  }

  if (fileCount === 0) {
    console.error(`No question-bank JSON files found under ${bankRoot} (expected dsp/ and/or signals/).`);
    process.exitCode = 1;
    return;
  }

  if (errors.length > 0) {
    console.error(`Question-bank validation failed: ${errors.length} issue(s) in ${fileCount} file(s).`);
    for (const message of errors) console.error(`- ${message}`);
    console.error(`Checked ${questionCount} question(s).`);
    process.exitCode = 1;
    return;
  }

  console.log(`Question-bank validation passed: ${questionCount} question(s) across ${fileCount} file(s).`);
}

await main();
