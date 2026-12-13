import { test } from "node:test";
import assert from "node:assert/strict";
import { routeColor } from "../web/route-color.js";
test("bus colors are stable by route and distinct for representative lines",()=>{
  const routes=["1","9","10","26","26A","51-A","Red Line","Blue Line","HealthLine"];
  assert.equal(new Set(routes.map(routeColor)).size,routes.length);
  for(const route of routes) {
    assert.equal(routeColor(route),routeColor(" "+route+" "));
    assert.match(routeColor(route),/^hsl\(\d+\.\d{2} 76% 53%\)$/);
  }
  assert.equal(routeColor(null),"#76818e");
  assert.equal(routeColor(""),"#76818e");
  assert.match(routeColor("x);position:absolute"),/^hsl\(\d+\.\d{2} 76% 53%\)$/);
});
