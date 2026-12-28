import { readFileSync } from 'node:fs';
const read = path => JSON.parse(readFileSync(path,'utf8')).data;
const evaluation = read(process.argv[2]);
function wilson(k,n) {
  if (!n) return null;
  const z=1.95996398454,p=k/n,d=1+z*z/n,center=(p+z*z/(2*n))/d;
  const half=z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n))/d;
  return [Math.max(0,center-half),Math.min(1,center+half)];
}
const sums = (rows, key) => rows.reduce((n,row)=>n+(row[key]??0),0);
const success = row => row.status==='SUCCESS';
function aggregate(data) {
  return Object.fromEntries([...new Set(data.map(row=>row.arm))].map(arm=>{
    const plans=data.filter(row=>row.arm===arm), rows=plans.filter(row=>row.ticks), wins=rows.filter(success).length;
    const ticks=sums(rows,'ticks'), reference=new Map(data.filter(row=>row.arm==='teacher'&&row.ticks).map(row=>[row.fixtureId,row]));
    const paired=rows.filter(row=>reference.has(row.fixtureId));
    return [arm,{planned:plans.length,runnable:rows.length,wins,confidence95:wilson(wins,rows.length),
      betterThanTeacher:paired.filter(row=>success(row)&&!success(reference.get(row.fixtureId))).length,
      worseThanTeacher:paired.filter(row=>!success(row)&&success(reference.get(row.fixtureId))).length,
      ticks,moves:sums(rows,'moves'),blocked:sums(rows,'blocked'),metres:sums(rows,'metres'),
      energyPerEpisode:rows.length?sums(rows,'energy')/rows.length:null,
      inferenceUs:ticks?1000*sums(rows,'inferenceMs')/ticks:null,fixtureMs:sums(rows,'fixtureMs')}];
  }));
}
console.log(JSON.stringify({ r1:aggregate(evaluation.r1), r2:aggregate(evaluation.transfer.map(row=>({...row,status:row.r2}))),
  o3:aggregate(evaluation.transfer), gates:evaluation.gates, imitation:evaluation.imitation },null,2));
