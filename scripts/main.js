// Tunnel Factory 15.0 by Bros2Man
var Cliff = Packages.mindustry.world.blocks.environment.Cliff;
var Reconstructor = Packages.mindustry.world.blocks.units.Reconstructor;
var StaticWall = Packages.mindustry.world.blocks.environment.StaticWall;
var PREFIX = "tunnel-digger-digger-t";
var profiles = {
  "1": {width: 1, rows: 1, time: 11},
  "2": {width: 1, rows: 2, time: 10},
  "3": {width: 2, rows: 3, time: 9},
  "4": {width: 4, rows: 4, time: 8},
  "5": {width: 4, rows: 6, time: 6}
};
var TAG = "tunnel-digger-roof";
var jobs = [];      // digging queues: several units, one path
var roof = [];      // dug tiles, drawn half transparent
var roofKeys = {};
var plan = null;    // path being drawn
var press = null;
var tracks = {};    // unit id -> how far its tracks have rolled
var wear = {};      // unit id -> rows already drilled (saved with the map)
var good = {};      // unit id -> last spot where the body fitted
var dmg = {};       // tier -> drill damage and radius
var WEAR = "tunnel-digger-wear";

function profileOf(u){
  if(u == null || u.type == null) return null;
  var n = String(u.type.name);
  return n.indexOf(PREFIX) == 0 ? profiles[n.substring(PREFIX.length)] || null : null;
}
function isRock(t){
  return t != null && t.build == null && (t.block() instanceof StaticWall || t.block() instanceof Cliff);
}
function leftOf(u){ return Math.max(0, profileOf(u).rows - (wear[u.id] || 0)); }
function saveWear(){
  var s = "";
  Groups.unit.each(function(u){ if(profileOf(u) != null && wear[u.id]) s += u.id + "," + u.type.name + "," + wear[u.id] + ";"; });
  Vars.state.rules.tags.put(WEAR, s);
}
function alive(u){ return u != null && !u.dead && u.isAdded(); }
function toast(s){ if(!Vars.headless) Vars.ui.showInfoToast(s, 3); }

function selectedDiggers(){
  var out = [];
  var sel = Vars.control.input.selectedUnits;
  for(var i = 0; i < sel.size; i++){
    if(alive(sel.get(i)) && profileOf(sel.get(i)) != null) out.push(sel.get(i));
  }
  var u = Vars.player.unit();
  if(out.length == 0 && alive(u) && profileOf(u) != null) out.push(u);
  return out;
}
function release(units){
  jobs.forEach(function(job){
    job.units = job.units.filter(function(u){
      if(units.indexOf(u) < 0) return true;
      if(u == job.current){
        job.current = null;
      }
      return false;
    });
  });
  jobs = jobs.filter(function(job){ return job.units.length > 0; });
}
function sendTo(u, x, y){
  var c = u.controller();
  if(c != null && c.commandPosition !== undefined) c.commandPosition(new Vec2(x * 8, y * 8));
}

function selectedDigger(){
  var sel = Vars.control.input.selectedUnits;
  for(var i = 0; i < sel.size; i++){
    if(profileOf(sel.get(i)) != null) return sel.get(i);
  }
  var u = Vars.player.unit();
  return profileOf(u) != null ? u : null;
}

// ---------- tunnel roof (saved with the map) ----------
function addRoof(x, y, name){
  var key = x + "," + y;
  if(roofKeys[key]) return false;
  var block = Vars.content.block(name);
  if(block == null) return false;
  roofKeys[key] = true;
  roof.push({x: x, y: y, block: block});
  return true;
}
Events.on(WorldLoadEvent, function(e){
  jobs = []; roof = []; roofKeys = {}; plan = null; tracks = {};
  wear = {}; good = {};
  String(Vars.state.rules.tags.get(WEAR, "")).split(";").forEach(function(s){
    var p = s.split(",");
    if(p.length == 3) wear[Number(p[0])] = Number(p[2]);
  });
  // the drill only bores rock: its weapon hurts nothing (stats are built first)
  for(var n = 1; n <= 5; n++){
    var type = Vars.content.unit(PREFIX + n);
    if(type == null) continue;
    type.checkStats();
    var b = type.weapons.get(0).bullet;
    if(!dmg[n]) dmg[n] = {damage: b.splashDamage, radius: b.splashDamageRadius};
    b.splashDamage = 0;
  }
  String(Vars.state.rules.tags.get(TAG, "")).split(";").forEach(function(s){
    var p = s.split(",");
    if(p.length == 3) addRoof(Number(p[0]), Number(p[1]), p[2]);
  });
});

function digTile(x, y){
  var t = Vars.world.tile(x, y);
  if(!isRock(t)) return;
  var name = String(t.block().name);
  if(addRoof(x, y, name)){
    var tags = Vars.state.rules.tags;
    tags.put(TAG, String(tags.get(TAG, "")) + x + "," + y + "," + name + ";");
  }
  Fx.breakBlock.at(t.worldx(), t.worldy(), 1);
  if(t.overlay().wallOre) t.setOverlayNet(Blocks.air);
  t.setNet(Blocks.air);
}

// every tile removed at step i of a path (used by the preview and the digging)
function stepTiles(path, ex, ey, i, width){
  var out = [];
  var tile = path[i];
  var prev = i == 0 ? {x: ex, y: ey} : path[i - 1];
  var dx = tile.x - prev.x, dy = tile.y - prev.y;
  var first = -Math.floor((width - 1) / 2);
  function slice(p){
    for(var k = first; k < first + width; k++){
      out.push({x: p.x + (dy != 0 ? k : 0), y: p.y + (dx != 0 ? k : 0)});
    }
  }
  // at a turn, widen the corner too
  if(i > 0){
    var before = i == 1 ? {x: ex, y: ey} : path[i - 2];
    if(prev.x - before.x != dx || prev.y - before.y != dy) slice(prev);
  }
  slice(tile);
  return out;
}

// is there still rock to remove at step i?
function needsDig(path, ex, ey, i, width){
  return stepTiles(path, ex, ey, i, width).some(function(q){ return isRock(Vars.world.tile(q.x, q.y)); });
}
function onPath(path, x, y){
  return path.some(function(p){ return p.x == x && p.y == y; });
}
// the team already digging at this tile
function jobAt(x, y){
  for(var i = 0; i < jobs.length; i++){
    var j = jobs[i];
    if(onPath(j.path, x, y) || onPath(tunnelTiles(j.units, j.path, j.ex, j.ey, 0), x, y)) return j;
  }
  return null;
}
// same entrance or crossing paths: these teams must not work at the same time
function conflicts(a, b){
  return (a.ex == b.ex && a.ey == b.ey) || a.path.some(function(p){ return onPath(b.path, p.x, p.y); });
}
function capacity(job){
  var n = 0;
  job.units.forEach(function(u){ if(alive(u)) n += leftOf(u); });
  return job.step + n;
}
// who digs what: each unit starts where the tunnel is still too narrow for it
function tunnelTiles(units, path, ex, ey, step){
  var out = [], done = {};
  for(var k = 0; k < units.length; k++){
    var p = profileOf(units[k]), n = 0;
    for(var i = k == 0 ? step : 0; i < path.length && n < leftOf(units[k]); i++){
      var fresh = stepTiles(path, ex, ey, i, p.width).filter(function(q){
        return !done[q.x + "," + q.y] && isRock(Vars.world.tile(q.x, q.y));
      });
      if(fresh.length == 0) continue;
      fresh.forEach(function(q){ done[q.x + "," + q.y] = true; q.tier = tierNo(units[k]); out.push(q); });
      n++;
    }
  }
  return out;
}
function drawTunnel(tiles){
  var colors = [null, Color.orange, Color.sky, Color.pink, Color.green, Color.yellow];
  tiles.forEach(function(q){
    if(!isRock(Vars.world.tile(q.x, q.y))) return;
    Draw.color(colors[q.tier], 0.5); Fill.square(q.x * 8, q.y * 8, 4);
  });
  Draw.color();
}

// ---------- path drawing ----------
function inPath(x, y){
  return plan.path.some(function(p){ return p.x == x && p.y == y; });
}
function open(x, y){ return roofKeys[x + "," + y] === true; }
function canPath(x, y){ return isRock(Vars.world.tile(x, y)) || open(x, y); }
function addPoint(x, y){
  var max = 0;
  plan.units.forEach(function(u){ if(profileOf(u) != null) max += leftOf(u); });
  if(plan.join != null) max += capacity(plan.join);
  if(plan.path.length == 0){
    var other = jobAt(x, y);
    if(other != null){
      plan.join = other; plan.ex = other.ex; plan.ey = other.ey;
      plan.path = other.path.slice();
      toast("Joined the other team. Extend the path or press DIG");
      return;
    }
    var sides = [[1,0],[-1,0],[0,1],[0,-1]];
    sides = sides.filter(function(s){
      var n = Vars.world.tile(x + s[0], y + s[1]);
      return n != null && !n.solid() && (isRock(Vars.world.tile(x, y)) || !open(x + s[0], y + s[1]));
    });
    if(!canPath(x, y) || sides.length == 0){
      toast("Start on a rock at the edge");
      return;
    }
    // prefer the side the unit is on
    sides.sort(function(a, b){
      return plan.unit.dst((x + a[0]) * 8, (y + a[1]) * 8) - plan.unit.dst((x + b[0]) * 8, (y + b[1]) * 8);
    });
    plan.ex = x + sides[0][0]; plan.ey = y + sides[0][1];
    plan.path.push({x: x, y: y});
    return;
  }
  // tap the last tile again to remove it
  var last = plan.path[plan.path.length - 1];
  if(last.x == x && last.y == y){
    if(plan.join == null || plan.path.length > plan.join.path.length) plan.path.pop();
    return;
  }
  var cx = last.x, cy = last.y;
  var xFirst = Math.abs(x - cx) >= Math.abs(y - cy);
  while(plan.path.length < max && (cx != x || cy != y)){
    if(cx != x && (xFirst || cy == y)) cx += x > cx ? 1 : -1;
    else cy += y > cy ? 1 : -1;
    if(!canPath(cx, cy) || inPath(cx, cy)) break;
    plan.path.push({x: cx, y: cy});
  }
}

function startPlan(){
  var units = selectedDiggers().sort(byTier);
  if(units.length == 0){ toast("Select diggers first"); return; }
  if(Vars.net.client()){ toast("Only the host can dig"); return; }
  release(units);
  var length = 0;
  units.forEach(function(u){ length += leftOf(u); });
  plan = {unit: units[0], units: units, path: []};
  press = null;
  Vars.control.input.commandMode = false;
  Vars.control.input.block = null;
  toast(units.length + " digger(s), path up to " + length + " tiles. Draw, then DIG");
}
function confirmPlan(){
  if(plan == null || plan.path.length == 0){ toast("Draw a path first"); return; }
  var units = plan.units.filter(alive);
  if(units.length > 0){
    var target = plan.join != null && jobs.indexOf(plan.join) >= 0 ? plan.join : null;
    var extra = [];
    if(target != null){
      extra = plan.path.slice(target.path.length);
    }else{
      // drawn path that runs into a team's path and only continues it
      for(var i = 0; i < jobs.length && target == null; i++){
        var j = jobs[i], end = j.path[j.path.length - 1];
        var rest = plan.path.filter(function(q){ return !onPath(j.path, q.x, q.y); });
        if(rest.length == plan.path.length) continue;
        if(rest.length == 0 || Math.abs(rest[0].x - end.x) + Math.abs(rest[0].y - end.y) == 1){
          target = j; extra = rest;
        }
      }
    }
    if(target != null){
      var head = target.current != null && target.units[0] == target.current ? 1 : 0;
      target.units = target.units.slice(0, head).concat(target.units.slice(head).concat(units).sort(byTier));
      target.path = target.path.concat(extra);
    }else{
      jobs.push({units: units, path: plan.path, ex: plan.ex, ey: plan.ey, step: 0, current: null});
    }
  }
  plan = null;
}

Events.on(ClientLoadEvent, function(e){
  Vars.ui.hudGroup.fill(cons(function(t){
    t.left();
    t.visibility = function(){ return Vars.state.isGame() && (plan != null || selectedDigger() != null); };
    t.button("PATH", run(startPlan)).size(120, 54).row();
    t.button("DIG", run(confirmPlan)).size(120, 54).disabled(boolf(function(b){ return plan == null; })).row();
    t.button("CANCEL", run(function(){
      release(plan != null ? plan.units : selectedDiggers());
      plan = null;
    })).size(120, 54).row();
    t.button("INFO", run(function(){
      var u = selectedDigger();
      if(u != null) Vars.ui.content.show(u.type);
    })).size(120, 54).row();
    t.button("DELETE", run(function(){
      var units = selectedDiggers();
      if(units.length == 0) return;
      if(Vars.net.client()){ toast("Only the host can delete"); return; }
      Vars.ui.showConfirm("Tunnel Factory", "Delete " + units.length + " selected digger(s)?", run(function(){
        release(units);
        plan = null;
        units.forEach(function(u){ if(alive(u)) Call.unitDespawn(u); });
      }));
    })).size(120, 54);
  }));
});

function readTaps(){
  if(plan == null) return;
  plan.units = plan.units.filter(alive);
  if(plan.units.length == 0){ plan = null; return; }
  plan.unit = plan.units[0];
  var mx = Core.input.mouseX(), my = Core.input.mouseY();
  if(Core.input.isTouched()){
    if(press == null) press = {x: mx, y: my, ui: Core.scene.hasMouse(), moved: false};
    else if(Mathf.dst(press.x, press.y, mx, my) > 20) press.moved = true; // camera drag
    press.lx = mx; press.ly = my;
  }else if(press != null){
    if(!press.ui && !press.moved){
      var v = Core.camera.unproject(press.lx, press.ly);
      addPoint(Math.round(v.x / 8), Math.round(v.y / 8));
    }
    press = null;
  }
}

// ---------- digging ----------
// units take turns: the others stay where they are until it is their turn
function lengthOf(u){ return [0, 16, 24, 32, 48, 72][Number(String(u.type.name).substring(PREFIX.length))]; }
function hold(u){
  var c = u.controller();
  if(c != null && c.targetPos !== undefined) c.targetPos = null;
  u.vel.setZero();
}
function breakUp(u){
  var x = u.x, y = u.y, size = u.type.hitSize;
  // small shock to nearby units: never kills
  Groups.unit.each(function(o){
    if(o == u || o.team != u.team || !o.within(x, y, size + 16)) return;
    var hurt = Math.min(o.maxHealth * 0.05, o.health - 1);
    if(hurt > 0) o.damagePierce(hurt);
  });
  Fx.dynamicExplosion.at(x, y, size / 16);
  Call.unitDespawn(u);
}
// true when a body of this half width can go straight without touching anything
function lineClear(x0, y0, x, y, w){
  var d = Mathf.dst(x0, y0, x, y), n = Math.ceil(d / 4);
  var nx = d > 0.01 ? -(y - y0) / d : 0, ny = d > 0.01 ? (x - x0) / d : 0;
  for(var i = 1; i <= n; i++){
    for(var k = -1; k <= 1; k++){
      var t = Vars.world.tileWorld(x0 + (x - x0) * i / n + nx * w * k, y0 + (y - y0) * i / n + ny * w * k);
      if(t == null || t.solid()) return false;
    }
  }
  return true;
}
// (x, y) is the lower-left tile of an n x n body
function search(sx, sy, gx, gy, n){
  var W = Vars.world.width();
  function free(x, y){
    var near = Math.abs(x - sx) + Math.abs(y - sy) <= n || Math.abs(x - gx) + Math.abs(y - gy) <= n;
    var size = near ? 1 : n;
    for(var a = 0; a < size; a++){
      for(var b = 0; b < size; b++){
        var t = Vars.world.tile(x + a, y + b);
        if(t == null || t.solid()) return false;
      }
    }
    return true;
  }
  var queue = [[sx, sy, null]], seen = {};
  seen[sx + sy * W] = true;
  var dirs = [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
  for(var h = 0; h < queue.length && h < 40000; h++){
    var c = queue[h];
    if(c[0] == gx && c[1] == gy){
      var out = [], off = (n - 1) * 4;
      while(c != null){ out.unshift({x: c[0] * 8 + off, y: c[1] * 8 + off}); c = c[2]; }
      return out;
    }
    for(var i = 0; i < 8; i++){
      var x = c[0] + dirs[i][0], y = c[1] + dirs[i][1], key = x + y * W;
      if(seen[key] || !free(x, y)) continue;
      if(i > 3 && (!free(x, c[1]) || !free(c[0], y))) continue;
      seen[key] = true;
      queue.push([x, y, c]);
    }
  }
  return null;
}
function findRoute(u, gx, gy){
  var n = profileOf(u).width, off = (n - 1) / 2;
  var pts = search(Math.round(u.x / 8 - off), Math.round(u.y / 8 - off), Math.round(gx - off), Math.round(gy - off), n);
  if(pts == null) return null;
  // straighten the grid path
  var out = [], x = u.x, y = u.y, at = 0, w = n * 4 - 2;
  while(at < pts.length){
    var far = pts.length - 1;
    while(far > at && !lineClear(x, y, pts[far].x, pts[far].y, w)) far--;
    out.push(pts[far]);
    x = pts[far].x; y = pts[far].y; at = far + 1;
  }
  return out;
}
// move towards a point, turning smoothly; true when there
function drive(u, x, y, reverse){
  if(u.dst(x, y) < 0.8){ u.set(x, y); return true; }
  var angle = Angles.angle(x - u.x, y - u.y);
  if(reverse) angle = (angle + 180) % 360;
  u.rotation = Angles.moveToward(u.rotation, angle, 4 * Time.delta);
  u.baseRotation = u.rotation;
  if(Angles.angleDist(u.rotation, angle) < 30){
    var step = Math.min(Math.max(0.8, u.type.speed) * Time.delta, u.dst(x, y)), d = u.dst(x, y);
    u.set(u.x + (x - u.x) / d * step, u.y + (y - u.y) / d * step);
  }
  return false;
}
// waypoints from the face of step i to the face of step i + 1
function advance(job, i, half, shift){
  var tile = job.path[i], next = job.path[i + 1];
  var prev = i == 0 ? {x: job.ex, y: job.ey} : job.path[i - 1];
  var nx = next.x - tile.x, ny = next.y - tile.y;
  // at a turn, go round through the corner tile
  if(nx != tile.x - prev.x || ny != tile.y - prev.y){
    job.route.push({x: tile.x * 8 + (ny != 0 ? shift : 0), y: tile.y * 8 + (nx != 0 ? shift : 0)});
  }
  job.route.push({x: (tile.x + next.x) * 4 - nx * (half - 1) + (ny != 0 ? shift : 0),
                  y: (tile.y + next.y) * 4 - ny * (half - 1) + (nx != 0 ? shift : 0)});
}
function updateJob(job){
  job.units = job.units.filter(alive);
  if(job.units.length == 0) return false;
  // a team on the same path waits for the earlier one
  var at = jobs.indexOf(job);
  for(var w = 0; w < at; w++){
    if(jobs[w].units.length > 0 && conflicts(jobs[w], job) && jobs[w].path.length > 0){
      job.units.forEach(hold);
      job.route = null; job.wait = 0; job.drilling = false;
      return true;
    }
  }
  for(var k = 1; k < job.units.length; k++) hold(job.units[k]);
  var u = job.units[0], p = profileOf(u);
  var half = lengthOf(u) / 2, shift = p.width % 2 == 0 ? 4 : 0;
  if(job.current != u){
    job.current = u; job.step = 0; job.timer = 0; job.route = null; job.wait = 0; job.drilling = false;
  }
  // move past tiles that are already open: no drill wear, no waiting
  while(job.step < job.path.length && !needsDig(job.path, job.ex, job.ey, job.step, p.width)){
    if(job.route != null && job.step + 1 < job.path.length) advance(job, job.step, half, shift);
    job.step++;
    job.timer = 0; job.drilling = false;
  }
  // nothing left for this size: it stays whole
  if(job.step >= job.path.length){
    job.units.shift(); job.current = null;
    return job.units.length > 0;
  }
  var tile = job.path[job.step];
  var prev = job.step == 0 ? {x: job.ex, y: job.ey} : job.path[job.step - 1];
  var dx = tile.x - prev.x, dy = tile.y - prev.y;
  // where the centre must be so that only the drill tip touches the rock
  var spot = {x: (prev.x + tile.x) * 4 - dx * (half - 1) + (dy != 0 ? shift : 0),
              y: (prev.y + tile.y) * 4 - dy * (half - 1) + (dx != 0 ? shift : 0)};
  if(job.route == null){
    var fx = job.path[0].x - job.ex, fy = job.path[0].y - job.ey;
    var sx = job.ex * 8 - fx * (half - 3) + (fy != 0 ? shift : 0);
    var sy = job.ey * 8 - fy * (half - 3) + (fx != 0 ? shift : 0);
    var back = Vars.world.tileWorld(sx, sy), behind = back != null && !back.solid();
    var found = findRoute(u, behind ? Math.round(sx / 8) : job.ex, behind ? Math.round(sy / 8) : job.ey);
    if(found == null){ toast("Passage too narrow for this digger"); return false; }
    if(behind) found.pop();
    found.push({x: sx, y: sy, rev: !behind});
    job.route = found;
    for(var i = 0; i < job.step - 1 && (job.step - 1 - i) * 8 > half + 4; i++){
      var a = job.path[i], b = i == 0 ? {x: job.ex, y: job.ey} : job.path[i - 1];
      job.route.push({x: a.x * 8 + (a.y != b.y ? shift : 0), y: a.y * 8 + (a.x != b.x ? shift : 0)});
    }
    if(job.step > 0) job.route.push(spot);
    job.at = 0;
  }
  hold(u);
  u.elevation = 0.3;
  if(job.at < job.route.length){
    if(drive(u, job.route[job.at].x, job.route[job.at].y, job.route[job.at].rev)) job.at++;
    return true;
  }
  var aim = Angles.angle(dx, dy);
  u.rotation = Angles.moveToward(u.rotation, aim, 4 * Time.delta);
  u.baseRotation = u.rotation;
  if(Angles.angleDist(u.rotation, aim) > 2) return true;

  job.drilling = true;
  var hitX = (prev.x + tile.x) * 4, hitY = (prev.y + tile.y) * 4;
  if(Mathf.chanceDelta(0.35)) Fx.mine.at(hitX + Mathf.range(3), hitY + Mathf.range(3), 0, Pal.accent);
  if(Mathf.chanceDelta(0.06)) Fx.mineBig.at(hitX, hitY, 0, Pal.lightishGray);
  job.timer += Time.delta / 60;
  if(job.timer < p.time) return true;
  job.timer = 0;
  job.drilling = false;

  stepTiles(job.path, job.ex, job.ey, job.step, p.width).forEach(function(q){ digTile(q.x, q.y); });
  job.step++;
  wear[u.id] = (wear[u.id] || 0) + 1;
  saveWear();
  if(leftOf(u) <= 0){
    // drill fully used up
    breakUp(u);
    job.units.shift();
    job.current = null;
  }else if(job.step >= job.path.length){
    // path ended: the digger survives and keeps the rest of its drill
    toast("Drill left: " + leftOf(u) + " / " + p.rows);
    job.units.shift();
    job.current = null;
  }else{
    // advance one tile
    job.route = []; job.at = 0;
    advance(job, job.step - 1, half, shift);
  }
  return job.units.length > 0;
}

// ---------- body collision: the game only knows a small circle ----------
function tierNo(u){ return Number(String(u.type.name).substring(PREFIX.length)); }
function byTier(a, b){ return tierNo(b) - tierNo(a); }
function widthOf(u){ return [0, 8, 12, 24, 32, 40][tierNo(u)]; }
function circles(u){
  var len = lengthOf(u), w = widthOf(u), n = Math.max(2, Math.ceil(len / w) + 1), out = [];
  for(var i = 0; i < n; i++){
    var o = -(len - w) / 2 + (len - w) * i / (n - 1);
    out.push({x: u.x + Mathf.cosDeg(u.rotation) * o, y: u.y + Mathf.sinDeg(u.rotation) * o, r: w * 0.48});
  }
  return out;
}
function working(u){ return jobs.some(function(q){ return q.current == u && q.route != null; }); }
function unstick(u){
  var cx = Math.round(u.x / 8), cy = Math.round(u.y / 8);
  var here = Vars.world.tile(cx, cy);
  if(here == null || !here.solid()) return;
  for(var r = 1; r <= 8; r++){
    for(var x = -r; x <= r; x++){
      for(var y = -r; y <= r; y++){
        var t = Vars.world.tile(cx + x, cy + y);
        if(t != null && !t.solid()){ u.set(t.worldx(), t.worldy()); return; }
      }
    }
  }
}
function separate(){
  var all = [];
  Groups.unit.each(function(u){ if(profileOf(u) != null && alive(u)) all.push(u); });
  all.forEach(function(u){ if(!working(u)){ u.elevation = 0; unstick(u); } });
  for(var i = 0; i < all.length; i++){
    for(var j = i + 1; j < all.length; j++){
      var a = all[i], b = all[j];
      if(!a.within(b, (lengthOf(a) + lengthOf(b)) / 2)) continue;
      var fa = working(a), fb = working(b);
      if(fa && fb) continue;
      var best = 0, px = 0, py = 0, cb = circles(b);
      circles(a).forEach(function(p){
        cb.forEach(function(q){
          var d = Mathf.dst(p.x, p.y, q.x, q.y), over = p.r + q.r - d;
          if(over > best){ best = over; px = d > 0.01 ? (q.x - p.x) / d : 1; py = d > 0.01 ? (q.y - p.y) / d : 0; }
        });
      });
      if(best <= 0) continue;
      var step = Math.min(best, 0.8 * Time.delta);
      if(!fa) a.move(-px * step * (fb ? 1 : 0.5), -py * step * (fb ? 1 : 0.5));
      if(!fb) b.move(px * step * (fa ? 1 : 0.5), py * step * (fa ? 1 : 0.5));
    }
  }
}

// a digger may not squeeze between mountain walls narrower than its tunnel
function fits(x, y, n){
  var fx = x / 8 - (n - 1) / 2, fy = y / 8 - (n - 1) / 2;
  var xs = [Math.floor(fx), Math.ceil(fx)], ys = [Math.floor(fy), Math.ceil(fy)];
  return xs.some(function(x0){ return ys.some(function(y0){
    for(var a = 0; a < n; a++){
      for(var b = 0; b < n; b++){
        var t = Vars.world.tile(x0 + a, y0 + b);
        if(t == null || isRock(t)) return false;
      }
    }
    return true;
  }); });
}
function keepOut(){
  Groups.unit.each(function(u){
    if(profileOf(u) == null || !alive(u)) return;
    if(working(u)){ delete good[u.id]; return; }
    var last = good[u.id];
    if(fits(u.x, u.y, profileOf(u).width)) good[u.id] = {x: u.x, y: u.y};
    else if(last != null && u.dst(last.x, last.y) < 12){
      u.set(last.x, last.y);
      u.vel.setZero();
    }
  });
}
var failed = false;
function safely(f){
  try{ f(); }catch(err){
    if(!failed){ failed = true; Log.err("[Tunnel Factory] " + err); toast("Tunnel Factory error, see log"); }
    Draw.reset();
  }
}

Events.run(Trigger.update, function(){ safely(function(){
  if(!Vars.state.isGame()) return;
  if(!Vars.headless) readTaps();
  if(Vars.state.isPaused() || Vars.net.client()) return;
  jobs = jobs.filter(updateJob);
  separate();
  keepOut();
  // diggers left hovering (after a reload) land again
  Groups.unit.each(function(d){
    if(profileOf(d) == null || d.elevation <= 0) return;
    if(jobs.some(function(q){ return q.current == d; })) return;
    var t = Vars.world.tileWorld(d.x, d.y);
    if(t != null && !t.solid()) d.elevation = 0;
  });
}); });

// ---------- drawing ----------
function box(x, y, color){
  Lines.stroke(1, color);
  Lines.square(x * 8, y * 8, 4);
}
function cross(x, y){
  Lines.stroke(1.2, Pal.remove);
  Lines.line(x * 8 - 3, y * 8 - 3, x * 8 + 3, y * 8 + 3);
  Lines.line(x * 8 - 3, y * 8 + 3, x * 8 + 3, y * 8 - 3);
}

Events.run(Trigger.draw, function(){ safely(function(){
  // half transparent rock above conveyors
  Draw.z(Layer.blockOver + 1);
  roof.forEach(function(r){
    var t = Vars.world.tile(r.x, r.y);
    if(t == null || isRock(t)) return;
    Draw.color(0.85, 0.85, 0.85, t.build != null ? 0.4 : 0.62);
    r.block.drawBase(t);
  });
  Draw.reset();

  Groups.unit.each(function(d){
    if(profileOf(d) == null) return;
    var drilling = d.isShooting || jobs.some(function(q){ return q.current == d && q.drilling; });
    // tracks roll with the distance really covered, backwards when reversing
    var t = tracks[d.id];
    if(t == null) t = tracks[d.id] = {x: d.x, y: d.y, rot: d.rotation, roll: 0, moving: 0};
    var mx = d.x - t.x, my = d.y - t.y;
    var moved = Mathf.len(mx, my), turned = Angles.angleDist(d.rotation, t.rot);
    var back = mx * Mathf.cosDeg(d.rotation) + my * Mathf.sinDeg(d.rotation) < 0;
    if(moved > 0.01 || turned > 0.1){
      t.roll += (back && moved > 0.01 ? -1 : 1) * (moved + turned * 0.03);
      t.moving = 8;
    }else if(!Vars.state.isPaused()) t.moving = Math.max(0, t.moving - Time.delta);
    t.x = d.x; t.y = d.y; t.rot = d.rotation;
    var driving = t.moving > 0;
    if(driving && !drilling){
      var step = Math.floor(t.roll / 0.6);
      Draw.z(Layer.groundUnit + 0.4);
      Draw.rect(Core.atlas.find(String(d.type.name) + "-track" + (((step % 4) + 4) % 4)), d.x, d.y, d.rotation - 90);
    }
    var frame = drilling ? Math.floor(Time.time / 3) % 8 : Math.floor(Time.time / 5) % 8;
    if(!drilling && !driving) return;
    if(drilling && tierNo(d) == 5){
      Draw.z(Layer.groundUnit + 0.6);
      Draw.rect(Core.atlas.find(String(d.type.name) + "-bolt" + Math.floor(Time.time / 4) % 4), d.x, d.y, d.rotation - 90);
    }
    var region = Core.atlas.find(String(d.type.name) + "-anim" + frame);
    Draw.z(Layer.groundUnit + 0.5);
    Draw.rect(region, d.x + (drilling ? Mathf.sin(Time.time, 1, 0.35) : 0), d.y, d.rotation - 90);
  });
  Draw.reset();

  // rock next to a working digger is drawn over it, so it never sits on top of the mountain
  Draw.z(Layer.groundUnit + 1);
  jobs.forEach(function(q){
    var d = q.current;
    if(d == null || q.route == null || !alive(d)) return;
    if(!q.drilling && !open(Math.round(d.x / 8), Math.round(d.y / 8))) return;
    var r = Math.ceil(lengthOf(d) / 16) + 2;
    var cx = Math.round(d.x / 8), cy = Math.round(d.y / 8);
    for(var x = cx - r; x <= cx + r; x++){
      for(var y = cy - r; y <= cy + r; y++){
        var t = Vars.world.tile(x, y);
        if(!isRock(t)) continue;
        t.block().drawBase(t);
        if(t.overlay().wallOre) t.overlay().drawBase(t);
      }
    }
  });
  Draw.reset();

  Draw.z(Layer.overlayUI);
  jobs.forEach(function(q){
    drawTunnel(tunnelTiles(q.units, q.path, q.ex, q.ey, q.current == null ? 0 : q.step));
    q.path.forEach(function(p, i){ if(i >= q.step) box(p.x, p.y, Pal.accent); });
  });
  Draw.reset();

  var u = plan != null ? plan.unit : selectedDigger();
  if(u == null) return;
  Draw.z(Layer.overlayUI);

  // what can be drilled
  var cx = Math.round(Core.camera.position.x / 8), cy = Math.round(Core.camera.position.y / 8);
  if(plan != null){
    for(var x = cx - 20; x <= cx + 20; x++){
      for(var y = cy - 14; y <= cy + 14; y++){
        if(isRock(Vars.world.tile(x, y))){ Draw.color(Pal.accent, 0.15); Fill.square(x * 8, y * 8, 3); }
      }
    }
    drawTunnel(tunnelTiles(plan.units, plan.path, plan.ex, plan.ey, 0));
    plan.path.forEach(function(p){ box(p.x, p.y, Color.white); });
    Draw.color();
  }
  // cursor: square on rock, red cross on anything else
  var m = Core.input.mouseWorld();
  var tx = Math.round(m.x / 8), ty = Math.round(m.y / 8);
  if(isRock(Vars.world.tile(tx, ty))) box(tx, ty, Pal.accent);
  else cross(tx, ty);

  Draw.reset();
}); });


// ---------- info pages, in the vanilla style ----------
Events.on(ClientLoadEvent, function(e){
  for(var n = 1; n <= 5; n++){
    try{
      var type = Vars.content.unit(PREFIX + n);
      var p = profiles[String(n)];
      type.checkStats();
      (function(n, p, type){
        type.stats.add(new Stat("td-drill"), function(t){ t.add(p.width + "x" + p.rows + " blocks"); });
        type.stats.add(new Stat("td-time"), function(t){ t.add(p.time + " seconds/row"); });
        type.stats.add(new Stat("td-group"), function(t){ t.add("Takes turns on a shared path"); });
        type.stats.remove(Stat.buildCost);
        type.stats.remove(Stat.weapons);
      })(n, p, type);
    }catch(err){ Log.err("[Tunnel Factory] info " + n + ": " + err); }
  }
});

Events.on(ClientLoadEvent, function(e){
  for(var n = 1; n <= 5; n++){
    var type = Vars.content.unit(PREFIX + n);
    if(type == null) continue;
    // tracked vehicles do not stomp
    try{ type.stepShake = 0; }catch(err){}
    try{ type.mechStepShake = 0; }catch(err){}
    [type.region, type.cellRegion, type.outlineRegion, type.fullIcon, type.shadowRegion,
     type.legRegion, type.baseRegion].forEach(function(r){ if(r) r.scale = 0.5; });
    for(var f = 0; f < 8; f++) Core.atlas.find(PREFIX + n + "-anim" + f).scale = 0.5;
    for(var g = 0; g < 4; g++) Core.atlas.find(PREFIX + n + "-track" + g).scale = 0.5;
    var bit = Core.atlas.find("tunnel-digger-drill-t" + n);
    bit.scale = 0.5;
    if(n == 5) for(var h = 0; h < 4; h++) Core.atlas.find(PREFIX + n + "-bolt" + h).scale = 0.5;
  }
});
