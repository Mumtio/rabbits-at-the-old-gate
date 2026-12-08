// Bundling entry for the showcase generator: the rules, the solver and the
// campaign in one plain ES module node can run without a TypeScript loader.
export * from '../src/shared/rules.js';
export { solveLevel } from '../src/shared/solve.js';
export { CAMPAIGN } from '../src/shared/levels.js';
