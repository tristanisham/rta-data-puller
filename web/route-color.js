// GCRTA assigns the same navy to many routes. Use a stable app palette rather
// than implying those official colors distinguish individual lines.
export function routeColor(id) {
  if (typeof id!=="string"||!id.trim()) return "#76818e";
  const route=id.trim();
  const numbered=/^(\d{1,5})([a-z]?)$/i.exec(route);
  let key=0;
  if(numbered) key=Number(numbered[1])+((numbered[2].toUpperCase().charCodeAt(0)||64)-64)*0.379;
  else for(const ch of route) key=(Math.imul(key,31)+ch.codePointAt(0))>>>0;
  const hue=(key*137.50776405)%360;
  return `hsl(${hue.toFixed(2)} 76% 53%)`;
}
