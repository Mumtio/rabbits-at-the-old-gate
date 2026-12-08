// Bundling entry for the rule tests: pulls the shared rules and the campaign
// into one plain ES module that node can run without a TypeScript loader.
export * from '../src/shared/rules.js';
export { CAMPAIGN } from '../src/shared/levels.js';
export { SHOWCASE } from '../src/shared/showcase.js';
export { solveLevel } from '../src/shared/solve.js';
