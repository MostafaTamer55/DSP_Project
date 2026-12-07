#!/usr/bin/env node


/* 

validator for signals question bank 


*/


import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, '..');
const defaultBankRoot = path.join(projectRoot, 'src/features/assessment/data/bank');
const subjectFolder = 'signals';
const subjectName = 'Signals';

function printUsage() {
  console.log(`Usage: node scripts/validate_question_bank.mjs [--root <bank-directory>]

Validates JSON question files from the "signals" folder only.
By default, the folder is src/features/assessment/data/bank/signals.
If --root is provided, it must be the parent bank directory containing signals/.`);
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

function displayPath(filePath, signalsRoot) {
  const relativeToProject = path.relative(projectRoot, filePath);
  if (!relativeToProject.startsWith(`..${path.sep}`) && relativeToProject !== '..') {
    return relativeToProject.split(path.sep).join('/');
  }
  return path.relative(signalsRoot, filePath).split(path.sep).join('/');
}

function issue(errors, location, message) {
  errors.push(`${location}: ${message}`);
}

function requireString(question, field, location, errors) {
  if (typeof question[field] !== 'string' || question[field].trim() === '') {
    issue(errors, location, `"${field}" must be a non-empty string.`);
  }
}

function validateQuestion(question, location, lectureIds, seenIds, errors) {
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
      issue(errors, location, `duplicate Signals question id "${id}" (first seen at ${seenIds.get(id)}).`);
    } else {
      seenIds.set(id, location);
    }
  }

  if (typeof question.subject !== 'string' || question.subject.trim().toLowerCase() !== subjectName.toLowerCase()) {
    issue(errors, location, `"subject" must be "${subjectName}" for questions in the ${subjectFolder}/ folder.`);
  }

  if (typeof question.lectureId === 'string' && question.lectureId.trim() !== ''
    && !lectureIds.has(question.lectureId)) {
    issue(errors, location, `lectureId "${question.lectureId}" is not listed for "${subjectFolder}" in examBankData.js.`);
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

  const lectureIds = new Set((lecturesByCourse.signals ?? []).map((lecture) => lecture.id));
  const signalsRoot = path.join(bankRoot, subjectFolder);

  let files;
  try {
    const stats = await fs.stat(signalsRoot);
    if (!stats.isDirectory()) throw new Error('Signals bank path is not a directory');
    files = await listJsonFiles(signalsRoot);
  } catch (error) {
    if (error.code === 'ENOENT') {
      console.log(`No Signals question-bank directory found at ${signalsRoot}. Nothing to validate yet.`);
      return;
    }
    console.error(`Could not read Signals question-bank directory ${signalsRoot}: ${error.message}`);
    process.exitCode = 2;
    return;
  }

  if (files.length === 0) {
    console.log(`No Signals question-bank JSON files found under ${signalsRoot}. Nothing to validate yet.`);
    return;
  }

  const errors = [];
  const seenIds = new Map();
  let questionCount = 0;

  for (const file of files) {
    const fileLocation = displayPath(file, signalsRoot);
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
      validateQuestion(question, `${fileLocation} [${index + 1}]`, lectureIds, seenIds, errors);
    });
  }

  if (errors.length > 0) {
    console.error(`Signals question-bank validation failed: ${errors.length} issue(s) in ${files.length} file(s).`);
    for (const message of errors) console.error(`- ${message}`);
    console.error(`Checked ${questionCount} Signals question(s).`);
    process.exitCode = 1;
    return;
  }

  console.log(`Signals question-bank validation passed: ${questionCount} question(s) across ${files.length} file(s).`);
}

await main();
