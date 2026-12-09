/**
 * Create a dated release tag on the current commit (SOP: tag every launch and content release).
 *
 *   npm run release:tag            → release/2026-11-25 (or -2, -3 if that day already has one)
 *
 * Refuses to run on a dirty tree or outside `main`, so every tag points at a reviewed commit.
 * It creates the tag locally and prints the push command. It does not push.
 */
import { execFileSync } from 'node:child_process';

const git = (...args: string[]): string => execFileSync('git', args, { encoding: 'utf8' }).trim();

function fail(message: string): never {
  console.error(`\n❌ ${message}\n`);
  process.exit(1);
}

const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
if (branch !== 'main') {
  fail(`You are on "${branch}". Release tags are cut from "main" only.`);
}

if (git('status', '--porcelain') !== '') {
  fail('Working tree has uncommitted changes. Commit or stash them first.');
}

const today = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD in local time
const existing = new Set(git('tag', '--list', `release/${today}*`).split('\n').filter(Boolean));

let tag = `release/${today}`;
for (let n = 2; existing.has(tag); n += 1) {
  tag = `release/${today}-${n}`;
}

const commit = git('rev-parse', '--short', 'HEAD');
git('tag', '-a', tag, '-m', `Release ${today} (${commit})`);

console.log(`\n✅ Created ${tag} on ${commit}\n`);
console.log('Push it when the release is approved:');
console.log(`  git push origin ${tag}\n`);
