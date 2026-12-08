type Box={x:number;y:number;width:number;height:number;isDeleted?:boolean};
export function freeBoardPoint(origin:{x:number;y:number},elements:readonly Box[],width=300,height=116){
 const occupied=elements.filter(e=>!e.isDeleted);
 for(let i=0;i<200;i++){const x=origin.x+(i%4)*(width+32),y=origin.y+Math.floor(i/4)*(height+32);if(!occupied.some(e=>x<e.x+Math.abs(e.width)+20&&x+width+20>e.x&&y<e.y+Math.abs(e.height)+20&&y+height+20>e.y))return {x,y};}
 return {x:origin.x,y:Math.max(origin.y,...occupied.map(e=>e.y+Math.abs(e.height)))+32};
}
