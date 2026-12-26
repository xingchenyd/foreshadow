'use strict';
// Only fixture crosses the client boundary. The result key stays in this closure.
const {isDeepStrictEqual}=require('node:util');
const output='result.json';
function example(family,split,project,prompt,key,sources){
  const input=sources?Object.keys(sources):[];
  const action=sources
    ? ' Read both '+input.map(f=>'@'+f).join(' and ')+' using read_file, one call per file. No other tools, commands, edits or network.'
    : ' All inputs are inline. Do not use tools or external information.';
  const fixture={id:'transfer-'+project,files:[output],text:prompt.trim()+action+
    ' Deliver result.json as one JSON object with exactly the requested keys. Use strings for IDs, codes and times, integers for counts and amounts. No explanation.'};
  if(sources)fixture.sources=sources;
  function content(check){
    const raw=check?.artifacts?.[output];
    if(typeof raw!=='string'||raw.length>4096)return false;
    try{
      const answer=JSON.parse(raw);
      // No expected objects nested inside objects. Also reject duplicated keys.
      return isDeepStrictEqual(answer,key)&&
        (raw.match(/"(?:[^"\\]|\\.)*"\s*:/g)||[]).length===Object.keys(key).length;
    }catch{return false;}
  }
  function accept(check,reads=0){
    const evidence=Array.isArray(reads)||reads instanceof Set?new Set(reads):null;
    const observed=!input.length||(evidence?input.every(f=>evidence.has(f)):Number.isSafeInteger(reads)&&reads>=input.length);
    return observed&&check?.valid===true&&content(check);
  }
  return {fixture,accept,content,minReads:input.length,family,split,project};
}

function cases(){
  const rows=[];
  function group(family,training,holdout){
    for(const [split,items] of [['train',training],['test',holdout]]){
      for(const args of items)rows.push(example(family,split,...args));
    }
  }
  group('audit',[
    ['clinic',`Check clinic expense claims. For each person pay up to 45 per day across approved items in input order. Exclude denied items. List approved IDs paid less than requested in input order as short and total payments as paid.
ID/person/day/amount/status
A/Jo/1/26/ok B/Ali/1/46/ok C/Jo/1/8/denied D/Jo/1/25/ok E/Jo/2/18/ok F/Ali/1/4/ok
Here ok means approved.`, {short:['B','D','F'],paid:108}],
    ['harbor',`Reconcile freight invoice lines by shipment. Keep only the highest revision of each shipment. Void lines contribute nothing. Each active shipment costs 8 plus 3 per started block of 5 kg. Return active shipment IDs sorted by ID as active and combined cost as fee.
shipment:revision kg status
H2:1 14 live | H1:3 9 void | H3:1 5 live | H1:2 12 live | H2:2 11 live | H4:1 6 live`,
      {active:['H2','H3','H4'],fee:42}]
  ],[
    ['orchard',`A produce invoice charges only accepted crates at 7 each. For each lot, count each receipt ID once and subtract its rejected crates before applying the lot order ceiling. Excess accepted crates cannot offset another lot. Report total charge as due and lot IDs exceeding their ceiling before clipping in ascending order as overflow.
Ceilings L1=14 L2=12 L3=9.
receipt lot delivered rejected
P L2 10 2
Q L1 14 3
R L2 7 1
R L2 7 1
S L3 13 4
T L1 6 1`,{due:245,overflow:['L1','L2']}],
    ['kiln',`Compute a pottery studio energy invoice. Meter readings are cumulative whole units; the four-digit counter wraps from 9999 to 0000. Charge each interval at the rate on its ending reading. Ignore provisional readings entirely. Return consumed units per billable interval as units in time order and combined amount as charge.
Time | reading | status | rate
08 | 9960 | final | 2
09 | 9981 | final | 4
10 | 0003 | provisional | 8
11 | 0012 | final | 3
12 | 0047 | final | 2`,{units:[21,31,35],charge:247}],
    ['expedition',`Allocate 101 units of shared field expense among crews in proportion to active days. First give each its integer floor, then assign leftover units one each by largest fractional remainder, ties by ascending crew code. A day marked off is excluded. Return integer amounts with keys A, B, C, D, one per crew.
Crew logs, one token per day
D = on on off on
A = on off on on
C = off on on
B = on on on off on`,{A:25,B:34,C:17,D:25}],
    ['theatre',`A theatre expense audit matches vendor charges against purchase orders. Exclude unmatched charges. For each matched order, pay the sum of posted signed amounts capped at its approved maximum. Ignore drafts. Return combined payment as paid, unmatched posted line IDs as orphan, and order IDs whose posted net exceeds the cap as over. Sort both arrays by ID.`,
      {paid:148,orphan:['T3'],over:['B']},{
        'caps.csv':'order,maximum\nA,80\nB,90\nC,50\n',
        'postings.csv':'line,order,amount,status\nT1,A,88,posted\nT2,B,93,posted\nT3,F,14,posted\nT4,A,-30,posted\nT5,C,49,draft\nT6,B,-2,posted\nT7,G,11,draft\n'
      }]
  ]);
  group('planning',[
    ['museum',`Calendar for a gallery tour. Find the earliest continuous 35-minute visit that fits both the guide and the room. Intervals may touch. Times are local HH:MM. Return start and end.
Opening 09:00 to 12:00
Room occupied 09:00-09:20 and 10:05-10:30
Guide occupied 09:45-10:00 and 10:40-11:10`,{start:'11:10',end:'11:45'}],
    ['bakery',`Solve bread production scheduling. One oven, no idle time if any batch is ready. Each time the oven frees, start the ready batch with the shortest duration, breaking ties by ID. No preemption. Start at minute zero. Return batch IDs in baking order as order and the final completion minute as finish.
batch (release minute, duration)
R(0,8) P(3,4) Q(3,4) S(7,2) T(13,3)`,{order:['R','S','P','T','Q'],finish:21}]
  ],[
    ['consulate',`Arrange a same-day online meeting between two sites. East works 13:00-18:00 at UTC+05:30, West works 03:30-08:00 at UTC-04:00. East blocks 14:00-14:45 local and West blocks 06:00-06:30 local. The meeting lasts 45 minutes and starts on a UTC half-hour boundary. List every feasible UTC start as starts in ascending HH:MM order. Intervals can touch.`,
      {starts:['07:30','10:30','11:00']}],
    ['pressroom',`Plan print shop scheduling with unlimited parallel workstations. A step starts at minute 0 or as soon as all prerequisites finish. Given durations in minutes, return final completion minute as finish and all step IDs whose individual one-minute delay would increase finish, sorted alphabetically as critical.
ID duration prerequisites
W 6 none
B 5 none
J 2 W,B
D 3 B
P 4 J,D
S 2 J
F 1 P,S`,{finish:13,critical:['B','D','F','J','P','W']}],
    ['lifeboat',`Build a volunteer duty calendar for four sequential shifts. Fill one person per shift with no person serving consecutive shifts or more than two total. Minimize total cost, then choose the lexicographically smallest list of names. Return that list as roster and its integer cost as cost. A dash means unavailable.
Person | shift1 shift2 shift3 shift4
M | 1 1 3 2
N | 2 - 1 2
P | 2 2 2 4`,{roster:['M','P','N','M'],cost:6}],
    ['ferry',`Determine ferry scheduling for a crew going from A via B to C. Allow at least 12 minutes between arrival and onward departure. Ignore cancelled trips and apply the listed delays to both departure and arrival of each delayed leg. Choose earliest arrival at C, then latest departure from A. Return trip IDs as legs in route order and destination arrival HH:MM as arrival.`,
      {legs:['R2','S2'],arrival:'11:05'},{
        'trips.csv':'id,route,departure,arrival\nR1,AB,08:00,09:00\nR2,AB,08:25,09:12\nR3,AB,08:30,09:20\nS1,BC,09:15,10:40\nS2,BC,09:25,11:05\nS3,BC,09:45,11:20\n',
        'bulletin.txt':'R3 runs 5 minutes late. S1 is cancelled. All other trips are on time.'
      }]
  ]);
  group('research',[
    ['forest',`A citation audit counts independent sources. Return claim IDs with support from at least two distinct original field studies as corroborated, in ascending ID order. Summaries add no new evidence. A study supports only its explicitly listed claims.
Study X supports C1 and C3. Study Y supports C2 and C3. Summary Z repeats X. Study W supports C2. Summary Q repeats Z.`,
      {corroborated:['C2','C3']}],
    ['atlas',`Check map references. Use the latest published edition per island as of year 2024 inclusive. Ignore drafts. Return the report IDs that conflict with the effective depth, in report order as wrong and those lacking any effective record as unknown.
Map entries (island,year,status,depth)
Reef,2021,published,8
Reef,2024,draft,9
Cape,2025,published,15
Key,2023,published,6
Key,2024,published,7
Reports R1 Reef=9, R2 Key=7, R3 Cape=15, R4 Key=6.`,
      {wrong:['R1','R4'],unknown:['R3']}]
  ],[
    ['observatory',`Cross-document verification of measured temperatures in degrees. A claim is supported only if true for all values in the cited closed interval, contradicted if false for all, otherwise uncertain. Return IDs in input order under supported, contradicted and uncertain.
Evidence A [9,12], B [12,12], C [13,15].
Claims
J1 cite A, strictly below 12
J2 cite B, at most 12
J3 cite C, below 13
J4 cite B, above 12
J5 cite A, at least 9
J6 cite C, above 14`,
      {supported:['J2','J5'],contradicted:['J3','J4'],uncertain:['J1','J6']}],
    ['archives',`Perform a citation coverage review. Choose the fewest distinct nonwithdrawn records covering all topics F,G,H,I,J,K. Among minimum-size sets choose the lowest total access price, then the lexicographically earliest sorted list. Report sorted record IDs as records and total price as price.
ID price topics
A 7 FGHI
B 3 FGJ
C 4 HIK
D 1 JK
E 2 FIK
F 3 GHJ
G 1 FGHIJK
G was withdrawn before review.`,{records:['E','F'],price:5}],
    ['council',`Check a bulletin against its references. A binding rule outranks advice. For each district use the latest applicable binding rule in force on May 15. A district-specific binding rule outranks a general one while in force. Return effective source IDs in district order North, East, South as sources and districts where the bulletin is wrong in that same order as errors.
A Jan 1 binding all=5
B Mar 1 binding East=7 until Apr 30 inclusive
C Apr 1 binding South=6
D May 1 advice North=8
E May 10 binding all=9
F May 16 binding East=6
Bulletin North=8, East=9, South=9.`,{sources:['E','E','C'],errors:['North','South']}],
    ['journal',`Check the citation chain of each journal paragraph. A source is unusable if withdrawn or if any source it depends on is unusable, transitively. A paragraph is flagged when any one of its direct citations is unusable. Return all unusable source IDs as unusable and flagged paragraph IDs as flagged. Sort both lists by ID.`,
      {unusable:['A','C','D','F'],flagged:['P1','P3','P4']},{
        'registry.txt':'A withdrawn. All others active. B and E have no dependencies. C depends on A. D depends on C and B. F depends on D. G depends on E.',
        'paragraphs.csv':'paragraph,citations\nP1,B F\nP2,E G\nP3,C\nP4,A E\nP5,B\n'
      }]
  ]);
  group('engineering',[
    ['linker',`Software build impact analysis. A changed package and every transitive production consumer must rebuild. Ignore dev edges. Return sorted package IDs as rebuild.
Changed package K
Production edges consumer -> dependency
M -> K
A -> M
V -> A
V -> P
S -> W
Dev edges W -> K and P -> M`,{rebuild:['A','K','M','V']}],
    ['themes',`Resolve software configuration layers in order base, team, run. Each value overwrites the previous one for that key. A null deletes the key; false and zero are real values. Return all surviving settings with their original keys and types.
base {"scale":2,"dark":true,"size":8,"sync":true}
team {"scale":0,"size":null,"dark":false}
run {"size":4,"sync":null}`,{scale:0,dark:false,size:4}]
  ],[
    ['gateway',`Check a software gateway upgrade against recorded clients. The new version accepts exactly payloads with integer count from 1 to 10 inclusive, a present tag string of length at least 1, and optional boolean retry. No other keys allowed. List rejected client IDs as reject in log order and the number accepted as accepted.
R {"count":2,"tag":"z"}
S {"count":true,"tag":"x"}
T {"count":10,"tag":"a","retry":false}
U {"count":0,"tag":"a"}
V {"count":5,"tag":""}
W {"count":3,"tag":"ok","old":0}
X {"count":7,"tag":"b","retry":null}`,{reject:['S','U','V','W','X'],accepted:2}],
    ['cache',`Simulate a software cache with capacity three and least-recently-used eviction. Initially empty. Each read inserts a missing key or refreshes the existing one. Invalidation simply removes the key if present. Return number of misses as misses, capacity-evicted keys in chronological order as evicted and final keys from most to least recent as final.
Operations (a minus sign denotes invalidation)
A B C A D -C B D E -A B C D`,{misses:8,evicted:['B','A','D','E'],final:['D','C','B']}],
    ['migration',`In a repository, spreadsheet exports must be generated from a migration DAG. Each migration executes once after all prerequisites. An already applied migration is satisfied. In each round launch every pending migration whose prerequisites were satisfied before that round. Return a nested list of alphabetically sorted IDs per round as rounds, and IDs permanently blocked as blocked sorted alphabetically.
Applied L
A needs L
B needs A
C needs B and D
D needs L
E needs F
F needs E
G needs E and C
H needs D`,{rounds:[['A','D'],['B','H'],['C']],blocked:['E','F','G']}],
    ['editor',`Compare the expected editor software rules with the actual implementation. Evaluate each example without executing code. Return IDs incorrectly enabled as excess and IDs incorrectly disabled as missing, each in file order. Treat 1 as true and 0 as false.`,
      {excess:['J','N'],missing:['K']},{
        'logic.txt':'Policy enables a feature exactly when the user is active, is not suspended, and either has a paid plan or is on trial.\nImplementation returns (active && paid) || (trial && !suspended && paid).',
        'matrix.csv':'id,active,suspended,paid,trial\nH,1,0,1,0\nJ,1,1,1,0\nK,1,0,0,1\nM,0,0,1,0\nN,0,0,1,1\nP,1,1,0,1\n'
      }]
  ]);
  return rows;
}
module.exports={cases};
