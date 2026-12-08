import type { Level } from './rules.js';

export type { Level };

/**
 * The twelve hand-built levels. Lifted verbatim from the standalone build so
 * the campaign plays exactly as it was tuned.
 */
export const CAMPAIGN: Level[] = [
  {name:'the old gate',S:[5,3],B:[1,2],stones:[[3,3]],levers:[[0,3]],max:12,hint:'reach the sleeping rabbit. it retraces every step'},
  {name:'two locks',S:[4,3],B:[1,2],stones:[[2,3],[0,3]],levers:[[0,2],[6,3]],max:16,hint:'two levers, two stones. plan the whole route first'},
  {name:'the long walk',S:[0,2],B:[1,2],stones:[[1,3]],levers:[[2,3],[6,3]],max:15,hint:'the sleeper is right next to you, but the levers are not'},
  {name:'crowded lane',S:[6,3],B:[1,3],stones:[[1,2],[2,2],[3,3]],levers:[[0,3],[2,3]],max:14,hint:'three stones in a tiny garden. think before you push'},
  {name:'three keys',S:[6,3],B:[1,3],stones:[[2,2],[2,3]],levers:[[1,2],[0,3],[0,2]],max:14,hint:'three levers, only two stones, and no room to waste'},
  {name:'the bend',rows:['111~~~~','~~1~~~~','~~12221','~~~~~~1','~~~~~~1'],S:[6,8],B:[0,2],stones:[[3,6],[1,3],[6,7]],levers:[[0,3],[5,3],[2,2]],view:[4.4,4.3,1.25],max:22,hint:'a path through the pond. the middle is a little hill'},
  {name:'the grove',rows:['1111111','1t1t1t1','1111111','t1t1t1t'],S:[6,6],B:[6,4],stones:[[0,4],[1,6],[5,3]],levers:[[0,2],[0,5],[2,2]],view:[4.2,3.7,1.15],max:22,hint:'trees make lanes, and the little pockets hide things'},
  {name:'lily pond',rows:['1~1~1~1','1~1~1~1','1~1~1~1','1111111'],S:[1,7],B:[0,6],stones:[[5,7],[2,3],[0,5]],levers:[[1,2],[6,7],[1,3]],view:[4.2,3.7,1.15],max:22,hint:'four little docks. anything pushed sideways goes for a swim'},
  {name:'the terraces',rows:['1122211','1o232o1','1111111'],S:[6,4],B:[6,6],stones:[[2,3],[5,6],[0,5]],levers:[[0,6],[1,2],[1,3]],view:[4.2,3.3,1.1],max:22,hint:'steps are free, ledges are walls. boulders do not move'},
  {name:'frozen pond',theme:'snow',rows:['1~~~~~1','1~~~~~1','1~~~~~1','11m.o11'],S:[1,7],B:[1,3],stones:[[2,3],[1,2],[0,3]],levers:[[6,4],[2,2],[6,5]],view:[4.2,3.7,1.15],max:22,hint:'the ice is thin. anything pushed onto it is gone for good'},
  {name:'pine trail',theme:'snow',rows:['111t...','1o11...','11.11o.','t..m11.','...11t.'],S:[2,3],B:[6,3],stones:[[2,4],[1,4],[5,3]],levers:[[3,6],[0,6],[2,2]],view:[4.4,4.1,1.25],max:24,hint:'snowmen and pines stand their ground. you have to go around'},
  {name:'the long way round',S:[6,3],B:[2,3],stones:[[1,8],[5,6],[3,3]],levers:[[6,10],[0,7],[6,6]],rows:["1010001000","1010001000","1111111000","1000100000","1111100000","0010000010","0011111110","0000000010"],view:[5.5,7.1,1.45],max:40,hint:'a narrow maze under the gate. three levers, three stones. plan it all first'},
];

export const campaignLevel = (i: number): Level | undefined => CAMPAIGN[i];
