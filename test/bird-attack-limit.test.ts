import test from "node:test";
import assert from "node:assert/strict";
import { initializeGame } from "../src/engine/state/create.js";
import { startLabor, resolveMood } from "../src/engine/labor/setup.js";
import { allocateAttack, moveAttackAllocation, removeAttackAllocation } from "../src/engine/actions/placement.js";
import { getLegalTargets, getEditableAttackTargets } from "../src/engine/ui-projection.js";

function fixture(labor: string) {
  const state = resolveMood(startLabor(initializeGame("human","attack-cap"), labor), "mood.resolute");
  state.game.phase="GOLD_AND_ATTACK_PLACEMENT";
  const dice=Object.values(state.herculesDice).filter(die=>die.availableForLabor);
  for(const die of dice)die.face=6;
  return {state, dice:dice.map(die=>die.id), targets:Object.keys(state.currentLabor!.laborDice)};
}
test("Birds blocks overkill in execution and UI; removal restores only that target",()=>{
  const {state,dice,targets:[a,b]}=fixture("labor.L06");
  state.currentLabor!.laborDice[a]!.health=2;
  let placed=allocateAttack(allocateAttack(state,a,[dice[0]!]),a,[dice[1]!]);
  assert.throws(()=>allocateAttack(placed,a,[dice[2]!]),/lethal/);
  assert(!getLegalTargets(placed,[dice[2]!]).some(t=>t.id===`attack:${a}`));
  assert(getLegalTargets(placed,[dice[2]!]).some(t=>t.id===`attack:${b}`));
  placed=allocateAttack(placed,b,[dice[2]!]);
  assert.throws(()=>moveAttackAllocation(placed,2,"attack",a),/lethal/);
  assert(!getEditableAttackTargets(placed,2).some(t=>t.id===`attack:${a}`));
  placed=removeAttackAllocation(placed,0);
  assert(getLegalTargets(placed,[dice[0]!]).some(t=>t.id===`attack:${a}`));
  const moved=moveAttackAllocation(placed,1,"attack",a);
  assert.equal(moved.round.attackAllocations.filter(x=>x.targetId===a).length,2);
});
test("The lethal cap is not applied to other Labors",()=>{
  const {state,dice,targets:[a]}=fixture("labor.L01");
  state.currentLabor!.laborDice[a]!.health=1;
  const placed=allocateAttack(allocateAttack(state,a,[dice[0]!]),a,[dice[1]!]);
  assert.equal(placed.round.attackAllocations.length,2);
});
