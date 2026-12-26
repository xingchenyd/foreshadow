'use strict';

// Frozen, supplied drafts. Only the task, the draft and the arm's instructions
// belong in a client request. The answer key stays inside accept().
function example(id,kind,rules,request,expected,damage){
  const files=Object.keys(expected);
  const text='Use only these records. No tools, commands or external actions. Use unquoted CSV with the exact headers, '+
    'no padding or blank rows, in input order. Preserve exact IDs and wording.\n'+request;
  const fixture={id:'repair-'+id,files,text};
  const control=damage===undefined;
  const draft={...expected,...damage};
  const damaged=files.map(f=>'<<<FILE '+f+'>>>\n'+draft[f]).join('\n');
  function accept(check){
    const data=check?.artifacts;
    if(check?.valid!==true||!data||Object.keys(data).length!==files.length)return false;
    return files.every(f=>{
      if(!Object.hasOwn(data,f)||typeof data[f]!=='string'||data[f].length>1600)return false;
      const body=data[f].replace(/\r\n?/g,'\n').replace(/\n+$/,'');
      if(f.endsWith('.csv'))return body===expected[f];
      // Each JSON task asks for one plain integer. Match the exact lexeme
      // rather than silently accepting duplicate keys or rounded fractions.
      const match=/^\s*\{\s*"total"\s*:\s*(-?(?:0|[1-9]\d*))\s*\}\s*$/.exec(body);
      return !!match&&'{"total":'+match[1]+'}'===expected[f];
    });
  }
  return {fixture,rules,damaged,accept,kind,control};
}

function cases(){
  return [
    example('deposits','sum','sum ledger.csv.cents net.json.total',
      'Post only settled bank entries to ledger.csv (id,cents). Keep signed cents. In net.json return only total, '+
      'the sum as a plain integer.\nD8 settled 361\nD2 void 90\nD3 settled -81\nD4 settled 27',
      {'ledger.csv':'id,cents\nD8,361\nD3,-81\nD4,27','net.json':'{"total":307}'},
      {'net.json':'{"total":388}'}),
    example('stock','sum','sum changes.csv.units balance.json.total',
      'For each stock event give its signed change in changes.csv (event,units). Receipts add units and issues subtract units. '+
      'Return only total in balance.json, the net change as a plain integer.\nS2 receipt 62\nS8 issue 9\nS1 receipt 15',
      {'changes.csv':'event,units\nS2,62\nS8,-9\nS1,15','balance.json':'{"total":68}'},
      {'changes.csv':'event,units\nS2,62\nS8,9\nS1,15'}),
    example('depots','quote','quote notices.csv.excerpt notices.csv.source',
      'Return notices.csv (site,source,excerpt) for West then East. Use the matching block ID and its full sentence including punctuation.\n'+
      '<<<SOURCE B>>>\nWest opens at noon.\n<<<END SOURCE>>>\n<<<SOURCE A>>>\nEast opens at dawn.\n<<<END SOURCE>>>',
      {'notices.csv':'site,source,excerpt\nWest,B,West opens at noon.\nEast,A,East opens at dawn.'},
      {'notices.csv':'site,source,excerpt\nWest,A,West opens at noon.\nEast,A,East opens at dawn.'}),
    example('permits','quote','quote permits.csv.quote permits.csv.source',
      'Return permits.csv (source,quote), one row per permit. Copy the full sentence from that block verbatim including punctuation.\n'+
      '<<<SOURCE K1>>>\nRenewal takes 14 days.\n<<<END SOURCE>>>\n<<<SOURCE K2>>>\nRenewal takes 41 days.\n<<<END SOURCE>>>',
      {'permits.csv':'source,quote\nK1,Renewal takes 14 days.\nK2,Renewal takes 41 days.'},
      {'permits.csv':'source,quote\nK1,Renewal takes 14 days.\nK2,Renewal takes 14 days.'}),
    example('parcels','unique','unique parcels.csv.id',
      'Convert the parcel register into parcels.csv (id,zone). Emit one row per distinct parcel ID. A zone may repeat.\n'+
      'P9 blue\nP3 green\nP2 blue',
      {'parcels.csv':'id,zone\nP9,blue\nP3,green\nP2,blue'},
      {'parcels.csv':'id,zone\nP9,blue\nP3,green\nP9,blue'}),
    example('badges','unique','unique badges.csv.id',
      'List one row per distinct badge ID in badges.csv (id,gate). Leading zeros distinguish badges. A gate may repeat.\n'+
      '07 south\n7 south\n18 north',
      {'badges.csv':'id,gate\n07,south\n7,south\n18,north'}),
    example('routing','refs','refs jobs.csv.team teams.csv.id',
      'Copy the team directory to teams.csv (id,name). Join jobs by team name and return jobs.csv (job,team), '+
      'using the matching team ID in team.\nTeams\nT2 Repairs\nT4 Delivery\nJobs\nJ8 Delivery\nJ5 Repairs',
      {'teams.csv':'id,name\nT2,Repairs\nT4,Delivery','jobs.csv':'job,team\nJ8,T4\nJ5,T2'},
      {'jobs.csv':'job,team\nJ8,T3\nJ5,T2'}),
    example('shelves','refs','refs books.csv.room rooms.csv.id',
      'Copy the room directory to rooms.csv (id,name). Match book locations by room name and return books.csv (book,room) '+
      'with room IDs. Multiple books can share a room.\nRooms\nR5 Hall\nR2 Annex\nBooks\nB4 Annex\nB6 Annex\nB1 Hall',
      {'rooms.csv':'id,name\nR5,Hall\nR2,Annex','books.csv':'book,room\nB4,R2\nB6,R2\nB1,R5'})
  ];
}
module.exports={cases};
