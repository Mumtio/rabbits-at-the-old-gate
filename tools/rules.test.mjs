/**
 * Rules tests.
 *
 * These guard the one thing that must not break: the publish gate. The server
 * accepts a community level only if the route its author claims to have walked
 * really does win, so these check that a genuine route passes and that every
 * flavour of bogus one does not.
 *
 * Run with `npm test`.
 */
import {
  isWinningRoute,
  decodeMoves,
  sanitizeLevel,
  validateLevel,
  solveLevel,
  CAMPAIGN,
  SHOWCASE,
} from '../dist/test/rules.mjs';

let pass = 0, fail = 0;
const t = (name, cond) => { if (cond) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name); } };

const lvl = { name:'the quiet ford', S:[5,3], B:[1,2], stones:[[3,3]], levers:[[0,3]], max:20, theme:'meadow' };

console.log('server-side gate:');
t('accepts the route the author actually walked', isWinningRoute(lvl, decodeMoves('WWWWWNE')));
t('rejects an empty route',                        !isWinningRoute(lvl, []));
t('rejects a route that never reaches the body',   !isWinningRoute(lvl, decodeMoves('WW')));
t('rejects a route that misses the lever',         !isWinningRoute(lvl, decodeMoves('WWWWNW')));
t('rejects a route past the step budget',          !isWinningRoute({...lvl, max:3}, decodeMoves('WWWWWNE')));
t('rejects a route walking off the island',        !isWinningRoute(lvl, decodeMoves('SSSS')));

console.log('campaign level 1 still solves the same way:');
t('WWWWWNE wins level 1', isWinningRoute(CAMPAIGN[0], decodeMoves('WWWWWNE')));

console.log('decodeMoves:');
t('rejects junk',        decodeMoves('WXYZ') === null);
t('rejects a long blob', decodeMoves('W'.repeat(500)) === null);
t('rejects a non-string', decodeMoves({}) === null);

console.log('sanitizeLevel:');
t('rejects a non-object',      sanitizeLevel('nope') === null);
t('rejects missing pieces',    sanitizeLevel({ name:'x' }) === null);
t('clamps a silly budget',     sanitizeLevel({...lvl, max: 9999}).max === 60);
t('caps piece counts at four', sanitizeLevel({...lvl, levers:[[0,3],[1,3],[2,3],[3,3],[4,3],[5,3]]}).levers.length === 4);
t('drops unknown fields',      !('evil' in sanitizeLevel({...lvl, evil: 1})));

console.log('validateLevel:');
t('a sound level has no problems',  validateLevel(lvl).length === 0);
t('a level with no lever complains', validateLevel({...lvl, levers:[]}).length > 0);
t('a piece in the gateway complains', validateLevel({...lvl, B:[4,2]}).length > 0);
t('ghost and body on one tile complains', validateLevel({...lvl, S:[1,2]}).length > 0);
t('a floating piece complains',     validateLevel({...lvl, S:[9,9]}).length > 0);

console.log('every campaign level is structurally sound:');
CAMPAIGN.forEach((L,i)=>{ const p = validateLevel(L); t(`level ${i+1} "${L.name}"`, p.length===0 || console.log('     ',p.map(x=>x.message).join('; '))); });


/* The title screen replays these behind itself. A stale one would be shown
   walking into a wall, so they are checked here rather than in the post. */
console.log('the highlight reel:');
t('there is a route for every campaign level', SHOWCASE.length === CAMPAIGN.length);
for (const r of SHOWCASE) {
  const level = CAMPAIGN[r.index];
  t(`${r.name} still solves with its stored route`,
    !!level && level.name === r.name && isWinningRoute(level, decodeMoves(r.moves)));
}

console.log('the solver:');
t('finds a route for level 1', isWinningRoute(CAMPAIGN[0], solveLevel(CAMPAIGN[0])));
t('finds the shortest one', solveLevel(CAMPAIGN[0]).length === 7);
t('gives up on a level with no lever', solveLevel({ ...CAMPAIGN[0], levers: [] }) === null);
t('respects the step budget', solveLevel(CAMPAIGN[0], 3) === null);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
