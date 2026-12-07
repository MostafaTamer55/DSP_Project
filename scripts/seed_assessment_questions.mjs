

/*
  Uploads the question bank (DSP and Signals JSON files) to the Supabase table
  public.assessment_questions.

  Usage:
    node --env-file=.env scripts/seed_questions.mjs --dry-run   (check only, no upload)
    node --env-file=.env scripts/seed_questions.mjs             (upload)

  Needs these variables in .env (never commit .env):
    VITE_SUPABASE_URL           (or SUPABASE_URL)
    SUPABASE_SERVICE_ROLE_KEY   (secret: server side only, NEVER prefix it with VITE_)

  Safe to run many times: rows are upserted by id (no duplicates).
*/

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, '..');
const defaultBankRoot = path.join(projectRoot, 'src/features/assessment/data/bank');

// The folder name decides the subject, because the table only accepts 'DSP' or 'Signals'.
const SUBJECTS = [
  { folder: 'dsp', name: 'DSP' },
  { folder: 'signals', name: 'Signals' },
];

const BATCH_SIZE = 100;

function parseArgs(args) {
  const options = { bankRoot: defaultBankRoot, dryRun: false };
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--dry-run') {
      options.dryRun = true;
    } else if (args[i] === '--root') {
      if (!args[i + 1]) throw new Error('--root requires a bank directory path.');
      options.bankRoot = path.resolve(args[i + 1]);
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${args[i]}`);
    }
  }
  return options;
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

// Turns one question (from JSON) into one row of assessment_questions.
function toRow(question, subjectName) {
  return {
    id: question.id,
    subject: subjectName,
    lecture_id: question.lectureId,
    type: question.type,
    difficulty: question.difficulty ?? 2,
    tags: question.tags ?? [],
    source_file_id: question.sourceFileId ?? null,
    body: question, // the full question goes here
    is_published: true,
    updated_at: new Date().toISOString(),
  };
}

// Reads every JSON file and returns the rows. Stops with a clear message on bad data.
async function loadRows(bankRoot) {
  const rows = [];
  const seenIds = new Map();
  const problems = [];

  for (const subject of SUBJECTS) {
    const subjectRoot = path.join(bankRoot, subject.folder);
    let files;
    try {
      files = await listJsonFiles(subjectRoot);
    } catch (error) {
      if (error.code === 'ENOENT') {
        console.log(`Note: no ${subject.name} folder at ${subjectRoot}, skipping.`);
        continue;
      }
      throw error;
    }

    for (const file of files) {
      const where = path.relative(projectRoot, file).split(path.sep).join('/');
      let questions;
      try {
        questions = JSON.parse(await fs.readFile(file, 'utf8'));
      } catch (error) {
        problems.push(`${where}: invalid JSON (${error.message})`);
        continue;
      }
      if (!Array.isArray(questions)) {
        problems.push(`${where}: file must contain a JSON array of questions`);
        continue;
      }

      questions.forEach((question, index) => {
        const location = `${where} [${index + 1}]`;
        const missing = ['id', 'lectureId', 'type'].filter(
          (field) => typeof question?.[field] !== 'string' || question[field].trim() === '',
        );
        if (missing.length > 0) {
          problems.push(`${location}: missing ${missing.join(', ')}`);
          return;
        }
        if (seenIds.has(question.id)) {
          problems.push(`${location}: duplicate id "${question.id}" (first seen at ${seenIds.get(question.id)})`);
          return;
        }
        seenIds.set(question.id, location);
        rows.push(toRow(question, subject.name));
      });
    }
  }

  if (problems.length > 0) {
    console.error(`Found ${problems.length} problem(s). Nothing was uploaded:`);
    for (const message of problems) console.error(`- ${message}`);
    console.error('Tip: run "npm run validate:bank" for detailed checks.');
    process.exit(1);
  }
  return rows;
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`Error: ${error.message}`);
    process.exit(2);
  }

  const rows = await loadRows(options.bankRoot);
  if (rows.length === 0) {
    console.error(`No questions found under ${options.bankRoot}.`);
    process.exit(1);
  }

  const bySubject = rows.reduce((acc, row) => {
    acc[row.subject] = (acc[row.subject] ?? 0) + 1;
    return acc;
  }, {});
  console.log(`Ready: ${rows.length} question(s) ->`, bySubject);

  if (options.dryRun) {
    console.log('Dry run: nothing was uploaded.');
    return;
  }

  // The secret key is read from the environment only. Never write it in code.
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) {
    console.error('Missing SUPABASE_URL (or VITE_SUPABASE_URL) or SUPABASE_SERVICE_ROLE_KEY in the environment.');
    console.error('Run with: node --env-file=.env scripts/seed_questions.mjs');
    process.exit(2);
  }

  const supabase = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let uploaded = 0;
  for (let start = 0; start < rows.length; start += BATCH_SIZE) {
    const batch = rows.slice(start, start + BATCH_SIZE);
    const { error } = await supabase
      .from('assessment_questions')
      .upsert(batch, { onConflict: 'id' });
    if (error) {
      console.error(`Upload failed at batch starting at question ${start + 1}: ${error.message}`);
      process.exit(1);
    }
    uploaded += batch.length;
    console.log(`Uploaded ${uploaded}/${rows.length}`);
  }

  console.log('Done.');
}

await main();
