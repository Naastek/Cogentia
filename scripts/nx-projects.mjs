import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { taskEnvName } from './verification-task-cache.mjs';
import { taskDefinitions } from './verification-tasks.mjs';

const markerName = 'nx-projects.json';
const markerProjects = Object.freeze({
  frontend: 'frontend',
  backend: 'backend',
  verification: 'scripts'
});

function fail(message) {
  throw new Error(`Nx project adapter: ${message}`);
}

function normalizeRoot(root) {
  return resolve(root);
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    fail(`cannot read ${markerName}: ${error.message}`);
  }
}

export function readNxProjectsMarker(root) {
  root = normalizeRoot(root);
  const path = join(root, markerName);
  if (!existsSync(path)) fail(`missing ${markerName}.`);
  const marker = readJson(path);
  if (!marker || marker.version !== 1 || !marker.projects || typeof marker.projects !== 'object' || Array.isArray(marker.projects)) {
    fail(`${markerName} must declare version 1 and its three projects.`);
  }
  const names = Object.keys(marker.projects).sort();
  const expected = Object.keys(markerProjects).sort();
  if (names.length !== expected.length || names.some((name, index) => name !== expected[index])) {
    fail(`${markerName} must declare exactly frontend, backend and verification.`);
  }
  for (const [name, expectedRoot] of Object.entries(markerProjects)) {
    const project = marker.projects[name];
    if (!project || Object.keys(project).some(key => key !== 'root') || project.root !== expectedRoot) {
      fail(`${markerName} project ${name} must use root ${expectedRoot}.`);
    }
  }
  return marker;
}

/** The canonical registry owns commands, input rules and dependency ordering. */
export function nxTasks(root) {
  const tasks = taskDefinitions(normalizeRoot(root)).filter(task => task.kind !== 'install');
  const byId = new Map(tasks.map(task => [task.id, task]));
  return tasks.map(task => ({ ...task, dependsOn: task.dependsOn.filter(id => !id.endsWith('-install')).map(id => {
    const dependency = byId.get(id);
    if (!dependency) fail(`unknown dependency ${id} for ${task.id}`);
    return `${dependency.project}:${dependency.target}`;
  }) }));
}

function shellQuote(value) {
  return "'" + value.replaceAll("'", "'\"'\"'") + "'";
}

function targetConfiguration(task, root) {
  return {
    executor: 'nx:run-commands',
    options: {
      command: `${shellQuote(process.execPath)} scripts/nx-task.mjs ${task.id}`,
      cwd: root,
      usePty: false
    },
    cache: !task.live,
    inputs: [{ env: taskEnvName(task.id) }, { externalDependencies: [] }],
    outputs: task.live ? [] : [...task.outputs, `output/verification/task-proofs/${task.id}.json`].map(path => `{workspaceRoot}/${path}`),
    dependsOn: task.dependsOn
  };
}

/**
 * A three-node local Nx graph. Every target delegates to the trusted runner,
 * whose registry is also exported above for the outer receipt validator.
 */
export function nxProjects(root) {
  root = normalizeRoot(root);
  readNxProjectsMarker(root);
  const projects = Object.fromEntries(Object.entries(markerProjects).map(([name, projectRoot]) => [name, {
    name,
    root: projectRoot,
    projectType: name === 'verification' ? 'library' : 'application',
    targets: {}
  }]));
  const tasks = nxTasks(root);
  for (const task of tasks) {
    const project = projects[task.project];
    if (!project) fail(`task ${task.id} targets unknown project ${task.project}`);
    if (project.targets[task.target]) fail(`duplicate target ${task.project}:${task.target}`);
    project.targets[task.target] = targetConfiguration(task, root);
  }
  const dependedOn = new Set(tasks.flatMap(task => task.dependsOn));
  const terminalTasks = tasks.filter(task => !dependedOn.has(`${task.project}:${task.target}`));
  projects.verification.targets.check = {
    executor: 'nx:run-commands',
    options: { command: `${shellQuote(process.execPath)} -e 'process.exit(0)'`, cwd: root, usePty: false },
    cache: false,
    dependsOn: terminalTasks.map(task => `${task.project}:${task.target}`)
  };
  return projects;
}
