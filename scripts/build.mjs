import { cp, mkdir, rm } from "node:fs/promises";
await rm("public/vendor", { recursive:true, force:true });
await mkdir("public/vendor", { recursive:true });

for (const name of ["leaflet.js", "leaflet.css", "images"]) {
  await cp(`node_modules/leaflet/dist/${name}`, `public/vendor/${name}`,{recursive:true});
}
await cp("node_modules/leaflet/LICENSE", "public/vendor/LEAFLET-LICENSE.txt");
