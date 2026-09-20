const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function loadProjects(workspaceRoot) {
  const moduleUrl = pathToFileURL(path.join(workspaceRoot, 'scripts', 'nx-projects.mjs')).href;
  const { nxProjects } = await import(moduleUrl);
  const projects = nxProjects(workspaceRoot);
  return Object.fromEntries(Object.values(projects).map(project => [project.root, project]));
}

exports.name = 'cogentia-nx-projects';
exports.createNodesV2 = [
  'nx-projects.json',
  async (configFiles, _options, context) => {
    const matches = configFiles.filter(file => file === 'nx-projects.json');
    if (!matches.length) return [];
    const projects = await loadProjects(context.workspaceRoot);
    return matches.map(file => [file, { projects }]);
  }
];
