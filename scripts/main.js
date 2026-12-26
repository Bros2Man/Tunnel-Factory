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
var roofChunks = {};
var viewBounds = null;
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
  var entry = {x: x, y: y, block: block};
  roof.push(entry);
  var chunk = Math.floor(x / 16) + "," + Math.floor(y / 16);
  if(roofChunks[chunk] == null) roofChunks[chunk] = [];
  roofChunks[chunk].push(entry);
  return true;
}
Events.on(WorldLoadEvent, function(e){
  jobs = []; roof = []; roofKeys = {}; roofChunks = {}; plan = null; tracks = {};
  wear = {};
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
  if(plan.edit != null){
    var ix = -1;
    for(var k = 0; k < plan.path.length; k++) if(plan.path[k].x == x && plan.path[k].y == y){ ix = k; break; }
    if(ix >= 0){
      if(ix < plan.edit.step + 1){ toast("Already drilled or in progress"); return; }
      plan.path = plan.path.slice(0, ix + 1);
      return;
    }
    max = capacity(plan.edit);
  }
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
    var nx = cx, ny = cy;
    if(cx != x && (xFirst || cy == y)) nx += x > cx ? 1 : -1;
    else ny += y > cy ? 1 : -1;
    cx = nx; cy = ny;
    if(!canPath(cx, cy) || inPath(cx, cy)) break;
    plan.path.push({x: cx, y: cy});
  }
}

function startPlan(){
  var units = selectedDiggers().sort(byTier);
  if(units.length == 0){ toast("Select diggers first"); return; }
  if(Vars.net.client()){ toast("Only the host can dig"); return; }
  var length = 0;
  units.forEach(function(u){ length += leftOf(u); });
  plan = {unit: units[0], units: units, path: []};
  press = null;
  Vars.control.input.commandMode = false;
  Vars.control.input.block = null;
  toast(units.length + " digger(s), path up to " + length + " tiles. Draw, then DIG");
}
function checkPlan(){
  if(plan == null || plan.path.length == 0) return "Draw a path first";
  var u = plan.unit, p = profileOf(u);
  if(p == null || !alive(u)) return "Digger unavailable";
  if(plan.edit != null || plan.join != null) return null;
  var first = plan.path[0], dx = first.x - plan.ex, dy = first.y - plan.ey;
  var half = lengthOf(u) / 2, shift = p.width % 2 == 0 ? 4 : 0;
  var sx = plan.ex * 8 - dx * (half - 3) + (dy != 0 ? shift : 0);
  var sy = plan.ey * 8 - dy * (half - 3) + (dx != 0 ? shift : 0);
  var back = Vars.world.tileWorld(sx, sy), behind = back != null && !back.solid();
  if(findRoute(u, behind ? Math.round(sx / 8) : plan.ex, behind ? Math.round(sy / 8) : plan.ey) == null)
    return "Passage too narrow for this digger";
  return null;
}
function editPlan(){
  var units = selectedDiggers();
  var job = null;
  for(var i = 0; i < jobs.length && job == null; i++){
    if(jobs[i].units.some(function(u){ return units.indexOf(u) >= 0; })) job = jobs[i];
  }
  if(job == null){ toast("Select a working digger first"); return; }
  if(Vars.net.client()){ toast("Only the host can dig"); return; }
  var editor = job.units[0];
  plan = {unit: editor, units: [editor], path: job.path.slice(), ex: job.ex, ey: job.ey, edit: job};
  press = null;
  Vars.control.input.commandMode = false;
  Vars.control.input.block = null;
  toast("Tap a future tile to shorten the path, then extend and press DIG");
}
function confirmPlan(){
  if(plan == null || plan.path.length == 0){ toast("Draw a path first"); return; }
  var problem = checkPlan();
  if(problem != null){ toast(problem); return; }
  if(plan.edit != null){
    if(jobs.indexOf(plan.edit) < 0){ toast("That job has finished"); plan = null; return; }
    if(plan.path.length <= plan.edit.step){ toast("The drill has passed this edit"); return; }
    plan.edit.path = plan.path.slice();
    plan = null;
    return;
  }
  var units = plan.units.filter(alive);
  if(units.length > 0){
    release(units);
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

var hudScale = 100;
var hudX = 0, hudY = -1, hudPanel = null, hudCells = [];
var hudHeaderCell = null, hudGripCell = null, hudGripImage = null;
var hudCollapsed = false, hudReopen = null;
function updateReopen(){
  if(hudReopen == null || hudPanel == null) return;
  hudReopen.pack();
  var right = hudX + hudPanel.getWidth() / 2 > Core.scene.getWidth() / 2;
  var x = right ? hudX + hudPanel.getWidth() - hudReopen.getWidth() : hudX;
  var y = hudY + hudPanel.getHeight() - hudReopen.getHeight();
  hudReopen.setPosition(Math.max(0, Math.min(x, Core.scene.getWidth() - hudReopen.getWidth())),
    Math.max(0, Math.min(y, Core.scene.getHeight() - hudReopen.getHeight())));
}
function saveHud(){
  Core.settings.put("tunnel-factory-hud-scale", String(hudScale));
  Core.settings.put("tunnel-factory-hud-x", String(Math.round(hudX)));
  Core.settings.put("tunnel-factory-hud-y", String(Math.round(hudY)));
}
function placeHud(){
  if(hudPanel == null) return;
  hudPanel.pack();
  var w = Core.scene.getWidth(), h = Core.scene.getHeight();
  if(hudY < 0) hudY = Math.round((h - hudPanel.getHeight()) / 2);
  hudX = Math.max(0, Math.min(hudX, w - hudPanel.getWidth()));
  hudY = Math.max(0, Math.min(hudY, h - hudPanel.getHeight()));
  hudPanel.setPosition(hudX, hudY);
  updateReopen();
}
function rebuildHud(){
    var t = hudPanel, s = hudScale / 100;
    t.clearChildren();
    hudCells = [];
    t.left();
    t.background(Packages.mindustry.gen.Tex.pane);
    t.margin(4 * s);
    t.visibility = function(){ return !hudCollapsed && Vars.state.isGame() && (plan != null || selectedDigger() != null); };
    function size(cell){
      hudCells.push(cell);
      cell.get().getLabel().setFontScale(Math.min(1, s * 0.85));
      return cell.size(120 * s, 54 * s);
    }
    function handle(actor, resizing){
      var drag = null;
      actor.touchable = Packages.arc.scene.event.Touchable.enabled;
      actor.addListener(new JavaAdapter(Packages.arc.scene.event.InputListener, {
        touchDown: function(e, x, y, pointer, button){
          if(pointer != 0) return false;
          e.stop();
          drag = {x: e.stageX, y: e.stageY, px: hudX, py: hudY, scale: hudScale,
            right: Core.scene.getWidth() - hudX - t.getWidth() < 12,
            top: Core.scene.getHeight() - hudY - t.getHeight() < 12};
          return true;
        },
        touchDragged: function(e, x, y, pointer){
          if(drag == null || pointer != 0) return;
          var dx = e.stageX - drag.x, dy = e.stageY - drag.y;
          if(dx * dx + dy * dy >= 36) drag.moved = true;
          if(resizing){
            var delta = (drag.right ? -dx : dx) + (drag.top ? -dy : dy);
            hudScale = Math.max(60, Math.min(150, Math.round((drag.scale + delta * 0.3) / 5) * 5));
            hudCells.forEach(function(c){
              c.size(120 * hudScale / 100, 54 * hudScale / 100);
              c.get().getLabel().setFontScale(Math.min(1, hudScale / 100 * 0.85));
            });
            hudTitle.setFontScale(Math.min(1, hudScale / 100) * 0.75);
            hudHeaderCell.size(120 * hudScale / 100, 22 * hudScale / 100);
            hudTitleCell.size(98 * hudScale / 100, 22 * hudScale / 100);
            hudGripCell.size(22 * hudScale / 100, 22 * hudScale / 100);
            hudGripImage.size(12 * hudScale / 100);
            t.margin(4 * hudScale / 100);
            t.invalidateHierarchy(); t.pack();
            hudX = drag.right ? Core.scene.getWidth() - t.getWidth() : drag.px;
            hudY = drag.top ? Core.scene.getHeight() - t.getHeight() : drag.py;
          }else{
            hudX = Math.round(drag.px + dx); hudY = Math.max(0, Math.round(drag.py + dy));
          }
          placeHud();
        },
        touchUp: function(e, x, y, pointer, button){
          if(pointer == 0 && drag != null){
            if(resizing && !drag.moved && Math.abs(e.stageX - drag.x) < 6 && Math.abs(e.stageY - drag.y) < 6){
              hudCollapsed = true;
              updateReopen();
            }
            drag = null; saveHud();
          }
        }
      }));
    }
    var header = new Packages.arc.scene.ui.layout.Table();
    hudHeaderCell = t.add(header).size(120 * s, 22 * s);
    hudHeaderCell.row();
    var hudTitleCell = header.add("Tunnel Factory").size(98 * s, 22 * s).left();
    var hudTitle = hudTitleCell.get();
    hudTitle.setFontScale(Math.min(1, s) * 0.75);
    var grip = new Packages.arc.scene.ui.layout.Table();
    grip.background(Packages.mindustry.gen.Tex.button);
    hudGripImage = grip.image(Packages.mindustry.gen.Icon.cancelSmall).size(12 * s).fill();
    hudGripCell = header.add(grip).size(22 * s, 22 * s).fill();
    handle(header, false);
    handle(grip, true);
    size(t.button("PATH", run(startPlan))).row();
    size(t.button("EDIT", run(editPlan))).row();
    size(t.button("DIG", run(confirmPlan))).disabled(boolf(function(b){ return plan == null; })).row();
    size(t.button("CANCEL", run(function(){
      if(plan == null) release(selectedDiggers());
      plan = null;
    }))).row();
    size(t.button("INFO", run(function(){
      var u = selectedDigger();
      var status = null;
      for(var i = 0; i < jobs.length; i++) if(jobs[i].units.indexOf(u) >= 0) status = jobs[i].blocked;
      if(status) toast(status);
      else if(u != null) Vars.ui.content.show(u.type);
    }))).row();
    size(t.button("DELETE", run(function(){
      var units = selectedDiggers();
      if(units.length == 0) return;
      if(Vars.net.client()){ toast("Only the host can delete"); return; }
      Vars.ui.showConfirm("Tunnel Factory", "Delete " + units.length + " selected digger(s)?", run(function(){
        release(units);
        plan = null;
        units.forEach(function(u){ if(alive(u)) Call.unitDespawn(u); });
      }));
    }))).row();
    placeHud();
}
Events.on(ClientLoadEvent, function(e){
  hudScale = Math.max(60, Math.min(150, parseInt(Core.settings.getString("tunnel-factory-hud-scale", "100"), 10) || 100));
  hudX = parseInt(Core.settings.getString("tunnel-factory-hud-x", "0"), 10) || 0;
  hudY = parseInt(Core.settings.getString("tunnel-factory-hud-y", "-1"), 10);
  if(isNaN(hudY)) hudY = -1;
  hudPanel = new Packages.arc.scene.ui.layout.Table();
  Vars.ui.hudGroup.addChild(hudPanel);
  hudReopen = new Packages.arc.scene.ui.layout.Table();
  hudReopen.button(">", run(function(){ hudCollapsed = false; placeHud(); })).size(32, 32);
  hudReopen.visibility = function(){ return hudCollapsed && Vars.state.isGame() && (plan != null || selectedDigger() != null); };
  Vars.ui.hudGroup.addChild(hudReopen);
  rebuildHud();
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
      if(plan != null){
        plan.problem = plan.path.length > 0 ? checkPlan() : null;
        if(plan.problem != null) toast(plan.problem);
      }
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
  var H = Vars.world.height();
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
  // A* prioritizes tiles closest to the goal. The heap avoids scanning the frontier.
  var heap = [], best = {}, closed = {}, visited = 0;
  function heuristic(x, y){ return Math.max(Math.abs(gx - x), Math.abs(gy - y)); }
  function before(a, b){ return a.f < b.f || (a.f == b.f && a.h < b.h); }
  function push(node){
    var i = heap.length; heap.push(node);
    while(i > 0){
      var p = Math.floor((i - 1) / 2);
      if(!before(node, heap[p])) break;
      heap[i] = heap[p]; i = p;
    }
    heap[i] = node;
  }
  function pop(){
    var first = heap[0], last = heap.pop();
    if(heap.length == 0) return first;
    var i = 0;
    while(i * 2 + 1 < heap.length){
      var c = i * 2 + 1;
      if(c + 1 < heap.length && before(heap[c + 1], heap[c])) c++;
      if(!before(heap[c], last)) break;
      heap[i] = heap[c]; i = c;
    }
    heap[i] = last; return first;
  }
  if(sx < 0 || sy < 0 || gx < 0 || gy < 0 || sx >= W || gx >= W || sy >= H || gy >= H) return null;
  var h0 = heuristic(sx, sy);
  push({x: sx, y: sy, g: 0, h: h0, f: h0, parent: null});
  best[sx + sy * W] = 0;
  var dirs = [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
  while(heap.length > 0 && visited < 40000){
    var c = pop(), ck = c.x + c.y * W;
    if(closed[ck] || best[ck] != c.g) continue;
    closed[ck] = true; visited++;
    if(c.x == gx && c.y == gy){
      var out = [], off = (n - 1) * 4;
      while(c != null){ out.push({x: c.x * 8 + off, y: c.y * 8 + off}); c = c.parent; }
      out.reverse();
      return out;
    }
    for(var i = 0; i < 8; i++){
      var x = c.x + dirs[i][0], y = c.y + dirs[i][1], key = x + y * W, g = c.g + 1;
      if(x < 0 || y < 0 || x >= W || y >= H || closed[key] || (best[key] != null && best[key] <= g) || !free(x, y)) continue;
      if(i > 3 && (!free(x, c.y) || !free(c.x, y))) continue;
      best[key] = g;
      var h = heuristic(x, y);
      push({x: x, y: y, g: g, h: h, f: g + h, parent: c});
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
  // Keep the centre behind the next rock face even at a turn.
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
      job.blocked = "Waiting for the earlier team";
      return true;
    }
  }
  for(var k = 1; k < job.units.length; k++) hold(job.units[k]);
  var u = job.units[0], p = profileOf(u);
  if(job.retry > 0){ job.retry -= Time.delta; return true; }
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
    if(found == null){
      if(job.blocked == null) toast("Passage too narrow for this digger");
      job.blocked = "Passage too narrow for this digger"; job.retry = 120;
      return true;
    }
    job.blocked = null;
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
    var waypoint = job.route[job.at];
    if(drive(u, waypoint.x, waypoint.y, waypoint.rev)) job.at++;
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
  if(viewBounds == null) viewBounds = new Packages.arc.math.geom.Rect();
  Core.camera.bounds(viewBounds);
  var minX = Math.floor(viewBounds.x / 128), maxX = Math.floor((viewBounds.x + viewBounds.width) / 128);
  var minY = Math.floor(viewBounds.y / 128), maxY = Math.floor((viewBounds.y + viewBounds.height) / 128);
  function drawRoof(r){
    var t = Vars.world.tile(r.x, r.y);
    if(t == null || isRock(t)) return;
    Draw.color(0.85, 0.85, 0.85, t.build != null ? 0.4 : 0.62);
    r.block.drawBase(t);
  }
  for(var rx = minX; rx <= maxX; rx++) for(var ry = minY; ry <= maxY; ry++){
    var chunk = roofChunks[rx + "," + ry];
    if(chunk != null) chunk.forEach(drawRoof);
  }
  Draw.reset();

  Groups.unit.each(function(d){
    if(profileOf(d) == null) return;
    if(viewBounds != null && (d.x < viewBounds.x - 80 || d.x > viewBounds.x + viewBounds.width + 80 ||
      d.y < viewBounds.y - 80 || d.y > viewBounds.y + viewBounds.height + 80)){
      delete tracks[d.id];
      return;
    }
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
    var dxCam = d.x - Core.camera.position.x, dyCam = d.y - Core.camera.position.y;
    var distant = dxCam * dxCam + dyCam * dyCam > 400 * 400;
    var frame = distant ? Math.floor(Time.time / 12) % 8 :
      (drilling ? Math.floor(Time.time / 3) % 8 : Math.floor(Time.time / 5) % 8);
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
  // Draw the chassis above the rock, leaving the tracks under the rock mask.
  Draw.reset();
  Draw.z(Layer.groundUnit + 1.1);
  jobs.forEach(function(q){
    var d = q.current;
    if(q.route == null || !alive(d) || profileOf(d) == null) return;
    Draw.rect(Core.atlas.find(String(d.type.name) + "-body"), d.x, d.y, d.rotation - 90);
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
    plan.path.forEach(function(p){ box(p.x, p.y, plan.problem != null ? Pal.remove : Color.white); });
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
    Core.atlas.find(PREFIX + n + "-body").scale = 0.5;
    var bit = Core.atlas.find("tunnel-digger-drill-t" + n);
    bit.scale = 0.5;
    if(n == 5) for(var h = 0; h < 4; h++) Core.atlas.find(PREFIX + n + "-bolt" + h).scale = 0.5;
  }
});
