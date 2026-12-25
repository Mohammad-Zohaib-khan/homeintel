import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { parse } from 'yaml';

const dir = new URL('../.github/workflows/', import.meta.url);
const workflows = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));
assert.ok(workflows.includes('ci.yml'));
for (const file of workflows) {
  const workflow = parse(readFileSync(new URL(file, dir), 'utf8'));
  assert.ok(workflow.on && workflow.jobs, `${file} needs triggers and jobs`);
  assert.deepEqual(workflow.permissions, { contents: 'read' }, `${file} must default to read-only`);
  for (const [name, job] of Object.entries(workflow.jobs)) {
    assert.ok(job.uses || (job['runs-on'] && job.steps?.length), `Invalid job ${name}`);
    for (const step of job.steps ?? []) assert.ok(!!step.run !== !!step.uses, `Invalid step in ${name}`);
  }
  console.log(`${file} parsed and checked`);
}
