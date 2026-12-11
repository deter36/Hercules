import { birdAttackIsLethal } from "./actions/placement.js";
import { GAME_DATA } from "../data/generated/game-data.js";
import { attackForLaborDie } from "./labor/attacks.js";
import { getLabor, getNode, getTracks } from "./labor/content.js";
import { canPlace } from "./dice/lifecycle.js";
import { satisfies, type Requirement } from "./requirements/evaluate.js";
import type { EngineCommand } from "./commands/types.js";
import type { GameState } from "./state/types.js";

type RecordValue = Record<string, unknown>;
export interface PlayAction { id: string; label: string; command: EngineCommand; group: "round" | "blue" | "placement" | "decision" | "utility"; }
export interface PlayControl { id: string; label: string; command?: EngineCommand; choices?: PlayControl[]; }
export interface PlayAbility { id: string; label: string; choices: PlayControl[]; }
export interface PlayActionCard {
  id: string;
  name: string;
  summary: string;
  disabled: boolean;
  temporary: boolean;
  slots: Array<{ id: string; color: "blue" | "gold" }>;
}
export interface PlayView {
  game: GameState["game"];
  player: GameState["player"];
  dice: GameState["herculesDice"];
  derivedContributions: Array<{ id: string; sourceDieId: string; face: number; allocated: boolean }>;
  bluePlacements: Array<{ abilityId: string; rewardName: string; dieIds: string[] }>;
  goldPlacements: Array<{ abilityId: string; rewardName: string; dieIds: string[]; contributionIds: string[] }>;
  labor: { id: string; name: string; dice: Array<{ id: string; label: string; health: number; startingHealth: number; trackId: string; nodeId: string; nodeEffect: unknown; upcomingEffects: string[]; status: string; attack: string }>; tracks: Array<{ id: string; label: string; attack: string | null; type: string; startId: string; nodes: Array<{ id: string; effect: unknown; next: string[] }> }> } | null;
  mood: { id: string | null; name: string | null; effect: string | null };
  rewards: Array<{ id: string; name: string; summary: string; color: "blue" | "gold" | "mixed" | "neutral" }>;
  actionCards: PlayActionCard[];
  pendingDecision: GameState["pendingDecision"];
  actions: PlayAction[];
  blueAbilities: PlayAbility[];
  transitions: GameState["transitions"];
}

const records = (value: unknown): RecordValue[] => Array.isArray(value) ? value as RecordValue[] : [];
const findReward = (id: string): RecordValue | undefined => GAME_DATA.labors.flatMap((labor) => records(labor.rewards)).find((reward) => reward.id === id);
const rewardName = (id: string): string => id === "component.bow" ? String(GAME_DATA.components.bow.name) : String(findReward(id)?.name ?? "Reward").replace(/\s+[A-D]$/, "");
const blueAbilityName = (abilityId: string): string => {
  if (abilityId === "ability.bow.blue") return rewardName("component.bow");
  if (abilityId === "ability.mood.ferocious.blue") return "Ferocious";
  for (const labor of GAME_DATA.labors) for (const reward of records(labor.rewards)) if (records(reward.blue).some(ability => ability.id === abilityId)) return rewardName(String(reward.id));
  return abilityId;
};
const rewardAbilitySummary: Record<string, string> = {
  "reward.L01": "Blue: swap a 3 and 6. Gold: block 1 Spirit.",
  "reward.L02": "Blue: reroll up to 2 dice.",
  "reward.L03": "Gold: two 4s gain 1 Divinity.",
  "reward.L04.A": "Gold: matching pair gains 2 Spirit.",
  "reward.L04.B": "Blue: one die counts as two; costs 2 Spirit.",
  "reward.L05.A": "Blue: sacrifice one die to set another die.",
  "reward.L05.B": "Blue: place one die to reroll any die.",
  "reward.L06.A": "Blue: change odd to even, or even to odd; costs 2 Spirit.",
  "reward.L06.B": "Blue: set any die; costs 2 Spirit.",
  "reward.L06.C": "Gold: any die gains 1 Spirit.",
  "reward.L06.D": "Gold: a 5 blocks 2 Spirit.",
  "reward.L07.A": "Blue: raise or lower a die by 1.",
  "reward.L07.B": "Blue: raise up to 2 dice by 1.",
  "reward.L08.A": "Blue: flip a die to its opposite face.",
  "reward.L08.B": "Mood: redraw the revealed Mood.",
  "reward.L09.A": "Blue: one die counts as two.",
  "reward.L09.B": "Gold: a 6 and 3 gain 2 Divinity.",
  "reward.L10.A": "Blue: raise or lower up to 2 dice by 1.",
  "reward.L10.B": "Gold: one even and one odd gain 1 Divinity.",
  "reward.L10.C": "Blue: flip up to 2 dice to opposite faces.",
  "reward.L11.A": "Gold: a 6 gains 2 Spirit.",
  "reward.L11.B": "Gold: a 5 gains 1 Divinity.",
  "reward.L11.C": "Gold: any die blocks 2 Spirit."
};
export const rewardSummary = (id: string): string => rewardAbilitySummary[id] ?? "No active ability.";
const rewardColor = (id: string): "blue" | "gold" | "mixed" | "neutral" => {
  const reward = findReward(id);
  const blue = records(reward?.blue).length > 0;
  const gold = records(reward?.gold).length > 0;
  return blue && gold ? "mixed" : blue ? "blue" : gold ? "gold" : "neutral";
};
const rewardBonusSummary = (id: string): string => {
  const bonus = records(findReward(id)?.bonus);
  const parts: string[] = [];
  for (const effect of bonus) {
    if (typeof effect.spirit_delta === "number") parts.push(`${effect.spirit_delta > 0 ? "+" : ""}${effect.spirit_delta} Spirit`);
    if (typeof effect.hercules_dice_delta === "number") parts.push(`${effect.hercules_dice_delta > 0 ? "+" : ""}${effect.hercules_dice_delta} Hercules ${Math.abs(effect.hercules_dice_delta) === 1 ? "die" : "dice"}`);
    if (typeof effect.divinity_delta === "number") parts.push(`${effect.divinity_delta > 0 ? "+" : ""}${effect.divinity_delta} Divinity`);
  }
  return parts.join(" · ");
};
const activeReward = (state: GameState, id: string): boolean => !state.player.removedRewardOrComponentIds.includes(id) && !state.player.temporaryEffects.some(effect => typeof effect === "object" && effect !== null && (effect as RecordValue).type === "disabled_reward" && (effect as RecordValue).rewardId === id);
const eligibleDice = (state: GameState) => Object.values(state.herculesDice).filter(die => canPlace(die) && die.face !== null);
const combinations = <T>(items: T[]): T[][] => items.flatMap((item, index) => [[item], ...combinations(items.slice(index + 1)).map(rest => [item, ...rest])]);
type PlacementPiece = { id: string; value: number; kind: "die" | "contribution" };
const eligiblePlacementPieces = (state: GameState): PlacementPiece[] => [
  ...eligibleDice(state).map(die => ({ id: die.id, value: die.face!, kind: "die" as const })),
  ...Object.values(state.round.derivedContributions).filter(contribution => !contribution.allocated).map(contribution => ({ id: contribution.id, value: contribution.face, kind: "contribution" as const }))
];
const validPlacementSets = (state: GameState, requirement: Requirement): Array<{ dieIds: string[]; contributionIds: string[] }> => combinations(eligiblePlacementPieces(state))
  .filter(pieces => satisfies(requirement, pieces.map(piece => piece.value)))
  .map(pieces => ({ dieIds: pieces.filter(piece => piece.kind === "die").map(piece => piece.id), contributionIds: pieces.filter(piece => piece.kind === "contribution").map(piece => piece.id) }));
const placementSetLabel = (set: { dieIds: string[]; contributionIds: string[] }): string => [...set.dieIds, ...set.contributionIds].join(", ");
const requirementLabel = (r: Requirement): string => {
  switch (r.type) {
    case "any_die": return "any 1 die";
    case "exact_die": return `one ${r.value}`;
    case "die_in": return `one ${r.values.join(" or ")}`;
    case "matching_pair": return "2 matching dice";
    case "matching_triple": return "3 matching dice";
    case "matching_exact_pair": return `2 matching ${r.value}s`;
    case "exact_sum": return `dice totaling ${r.sum}`;
    case "variable_straight": return `${r.length}-die straight`;
    case "sum_equals_third": return "A + B = C";
    case "three_plus_x_lte_y": return "A + B ≤ C";
    case "fixed_straight": return `fixed ${r.values.join("-")} straight`;
    case "multiplication_equals_sum_of_others": return "A × B = C";
    case "one_even_one_odd": return "1 even and 1 odd die";
    case "exact_values": return r.values.join(", ");
  }
};
const attackLabel = (attack: ReturnType<typeof attackForLaborDie>): string => {
  if (attack.scope === "all_active_targets") return `${requirementLabel(attack.requirement)} · hits every active Labor die`;
  return requirementLabel(attack.requirement);
};
const moodEffectDescription = (mood: RecordValue | undefined): string | null => {
  if (!mood) return null;
  const effect = mood.effect as RecordValue | undefined;
  if (!effect) return null;
  switch (effect.type) {
    case "initial_roll_delta": return `Initial rolls are ${Number(effect.value) > 0 ? "increased" : "reduced"} by ${Math.abs(Number(effect.value))}${effect.min ? ` (minimum ${effect.min})` : ""}${effect.max ? ` (maximum ${effect.max})` : ""}.`;
    case "temporary_dice_delta": return `${Number(effect.value) > 0 ? "Gain" : "Lose"} ${Math.abs(Number(effect.value))} temporary Hercules ${Math.abs(Number(effect.value)) === 1 ? "die" : "dice"} for this Labor.`;
    case "grant_blue_any": return "Once this roll, a Hercules die may use a blue space to become any face.";
    case "spirit_delta": return `Lose ${Math.abs(Number(effect.value))} Spirit.`;
    case "player_choice": return "Choose: lose one temporary Hercules die, or lose 5 Spirit.";
    case "set_aside_roll_face": return `Set aside every ${effect.face} rolled, including rerolls.`;
    case "disable_owned_reward_choice": return "Choose an owned Reward to disable for this Labor.";
    default: return `Verified Mood effect: ${JSON.stringify(effect)}.`;
  }
};

/** Formats verified track content for read-only UI context; it never drives rules. */
export const laborEffectDescription = (effect: unknown): string => {
  if (!effect || typeof effect !== "object") return "No effect.";
  const value = effect as RecordValue;
  const parts: string[] = [];
  if (typeof value.spirit_delta === "number") parts.push(`${value.spirit_delta >= 0 ? "+" : ""}${value.spirit_delta} Spirit`);
  if (typeof value.divinity_delta === "number") parts.push(`${value.divinity_delta >= 0 ? "+" : ""}${value.divinity_delta} Divinity`);
  if (typeof value.heal === "number") parts.push(`Heal this die ${value.heal}`);
  if (typeof value.break_hercules_die === "number") parts.push(`Break ${value.break_hercules_die} Hercules ${value.break_hercules_die === 1 ? "die" : "dice"}`);
  if (typeof value.advance_all_other_active_labor_dice === "number") parts.push(`Advance all other Labor dice ${value.advance_all_other_active_labor_dice}`);
  if (value.cannot_block === true) parts.push("Cannot Block next round");
  if (value.failure !== undefined) parts.push("Defeat");
  return parts.length > 0 ? parts.join(" · ") : "No effect.";
};

function blueActions(state: GameState): { actions: PlayAction[]; abilities: PlayAbility[] } {
  if (state.game.phase !== "BLUE_ABILITY_WINDOW") return { actions: [], abilities: [] };
  const used = (state.round as GameState["round"] & { usedBlueAbilityIds?: string[] }).usedBlueAbilityIds ?? [];
  const entries: Array<{ id: string; name: string; definition: RecordValue }> = [];
  if (activeReward(state, "component.bow")) entries.push({ id: "ability.bow.blue", name: String(GAME_DATA.components.bow.name), definition: GAME_DATA.components.bow.blue_ability as unknown as RecordValue });
  if (state.mood.activeMoodId === "mood.ferocious") entries.push({ id: "ability.mood.ferocious.blue", name: "Ferocious", definition: { type: "set_any" } });
  for (const rewardId of state.player.ownedRewardIds.filter(id => activeReward(state, id))) for (const ability of records(findReward(rewardId)?.blue)) entries.push({ id: String(ability.id), name: rewardName(rewardId), definition: ability });
  const actions: PlayAction[] = [];
  for (const entry of entries.filter(entry => !used.includes(entry.id))) for (const source of eligibleDice(state).filter(die => !die.blueUsed)) {
    const type = String(entry.definition.type ?? entry.definition.operation ?? "");
    if (entry.id === "ability.reward.L05.A.blue") for (const target of eligibleDice(state).filter(die => die.id !== source.id)) for (let face = 1; face <= 6; face += 1) actions.push({ id: `${entry.id}:${source.id}:${target.id}:${face}`, label: `${entry.name}: ${source.id} sets ${target.id} to ${face}`, group: "blue", command: { type: "USE_COWS_A", sourceDieId: source.id, targetDieId: target.id, face } });
    else if (entry.id === "ability.reward.L05.B.blue") for (const target of eligibleDice(state).filter(die => die.id !== source.id)) actions.push({ id: `${entry.id}:${source.id}:${target.id}`, label: `${entry.name}: reroll ${target.id}`, group: "blue", command: { type: "USE_COWS_B", sourceDieId: source.id, rerollDieIds: [target.id] } });
    else if (type === "reroll_one") for (const target of eligibleDice(state).filter(die => !die.blueUsed)) actions.push({ id: `${entry.id}:${target.id}`, label: `${entry.name}: reroll ${target.id}`, group: "blue", command: { type: "REROLL_DIE", abilityId: entry.id, dieId: target.id } });
    else if (type === "set_any") for (let face = 1; face <= 6; face += 1) actions.push({ id: `${entry.id}:${source.id}:${face}`, label: `${entry.name}: set ${source.id} to ${face}`, group: "blue", command: { type: "USE_BLUE_ABILITY", abilityId: entry.id, sourceDieId: source.id, target: face } });
    else if (type === "modify_pip" && Array.isArray(entry.definition.delta)) for (const { delta, after } of entry.definition.delta.filter((value): value is number => typeof value === "number").map(delta => ({ delta, after: entry.definition.wrap === true ? ((source.face! - 1 + delta + 6) % 6) + 1 : Math.max(1, Math.min(6, source.face! + delta)) })).sort((left, right) => left.after - right.after)) actions.push({ id: `${entry.id}:${source.id}:${delta}`, label: `${entry.name}: ${source.id} ${source.face} → ${after}`, group: "blue", command: { type: "USE_BLUE_ABILITY", abilityId: entry.id, sourceDieId: source.id, target: delta } });
    else if (type === "map_value") { const mapping = entry.definition.mapping as Record<string, number> | undefined; if (mapping?.[String(source.face)] !== undefined) actions.push({ id: `${entry.id}:${source.id}`, label: `${entry.name}: use ${source.id}`, group: "blue", command: { type: "USE_BLUE_ABILITY", abilityId: entry.id, sourceDieId: source.id } }); }
    else if (!["sacrifice_source_set_other_any", "place_source_reroll_any", "mood_redraw_next_ordered_no_rng"].includes(type)) actions.push({ id: `${entry.id}:${source.id}`, label: `${entry.name}: use ${source.id}`, group: "blue", command: { type: "USE_BLUE_ABILITY", abilityId: entry.id, sourceDieId: source.id } });
  }
  const uniqueActions = [...new Map(actions.map(action => [action.id, action])).values()];
  const entryActions = (entry: { id: string }) => uniqueActions.filter((action) => {
    const command = action.command;
    return (command.type === "USE_BLUE_ABILITY" && command.abilityId === entry.id) ||
      (command.type === "REROLL_DIE" && command.abilityId === entry.id) ||
      (entry.id === "ability.reward.L05.A.blue" && command.type === "USE_COWS_A") ||
      (entry.id === "ability.reward.L05.B.blue" && command.type === "USE_COWS_B");
  });
  const pathFor = (action: PlayAction): string[] => {
    const command = action.command;
    if (command.type === "USE_BLUE_ABILITY") return [command.sourceDieId];
    if (command.type === "REROLL_DIE") return [command.dieId];
    if (command.type === "USE_COWS_A") return [command.sourceDieId, command.targetDieId];
    if (command.type === "USE_COWS_B") return [command.sourceDieId, command.rerollDieIds.join(", ")];
    return [];
  };
  const nestedControls = (group: PlayAction[], depth = 0): PlayControl[] => {
    const keyed = new Map<string, PlayAction[]>();
    for (const action of group) { const key = pathFor(action)[depth]; if (key) keyed.set(key, [...(keyed.get(key) ?? []), action]); }
    return [...keyed.entries()].map(([key, matches]) => matches.length === 1 ? { id: `${matches[0].id}:choice`, label: key, command: matches[0].command } : { id: `${matches[0].id}:step:${depth}`, label: key, choices: nestedControls(matches, depth + 1).length ? nestedControls(matches, depth + 1) : matches.map(action => ({ id: `${action.id}:leaf`, label: action.label, command: action.command })) });
  };
  const abilities = entries.map((entry) => ({ id: entry.id, label: entry.name, choices: nestedControls(entryActions(entry)) })).filter((ability) => ability.choices.length > 0);
  return { actions: uniqueActions, abilities };
}

/** A display-and-command projection. The UI only renders this projection and submits its commands. */
export function getPlayView(state: GameState): PlayView {
  const actions: PlayAction[] = [];
  let blueAbilities: PlayAbility[] = [];
  const command = (id: string, label: string, action: EngineCommand, group: PlayAction["group"]): void => { actions.push({ id, label, command: action, group }); };
  if (state.pendingDecision) for (const option of state.pendingDecision.legalOptions) {
    const isRewardChoice = state.pendingDecision.type === "CHOOSE_REWARD";
    const isOwnedRewardChoice = state.pendingDecision.type === "CHOOSE_REWARD_TO_REMOVE" || state.pendingDecision.type === "CHOOSE_PHOLUS_REWARD";
    const label = isRewardChoice
      ? `${rewardName(option.id)} — ${rewardBonusSummary(option.id)}. ${rewardSummary(option.id)}`
      : isOwnedRewardChoice ? rewardName(option.id) : state.pendingDecision.type === "CHOOSE_TRACK_BRANCH" && state.currentLabor
        ? `Route ${state.pendingDecision.legalOptions.indexOf(option)+1}: ${laborEffectDescription(getNode(state.currentLabor.laborId, String(state.pendingDecision.context.trackId ?? state.currentLabor.laborDice[String(state.pendingDecision.context.laborDieId)]?.trackId), option.id).effect)}`
        : option.label ?? option.id;
    command(`decision:${option.id}`, label, { type: "CHOOSE_OPTION", decisionId: state.pendingDecision.id, optionId: option.id }, "decision");
  }
  else if (state.game.phase === "READY_TO_ROLL") command("roll", "Roll Hercules dice", { type: "ROLL" }, "round");
  else if (state.game.phase === "BLUE_ABILITY_WINDOW") { const blue = blueActions(state); actions.push(...blue.actions); blueAbilities = blue.abilities; command("finish-blue", "Finish blue phase", { type: "FINISH_BLUE_PHASE" }, "round"); }
  else if (state.game.phase === "GOLD_AND_ATTACK_PLACEMENT") {
    const usedGold = new Set(state.round.goldPlacements.map(placement => placement.abilityId));
    for (const rewardId of state.player.ownedRewardIds.filter(id => activeReward(state, id))) for (const ability of records(findReward(rewardId)?.gold)) {
      const requirement = ability.requirement as Requirement;
      if (usedGold.has(String(ability.id)) || !requirement) continue;
      for (const set of validPlacementSets(state, requirement)) command(`gold:${ability.id}:${[...set.dieIds, ...set.contributionIds].join("-")}`, `${rewardName(rewardId)}: ${placementSetLabel(set)}`, { type: "PLACE_GOLD", abilityId: String(ability.id), ...set }, "placement");
    }
    const targets = Object.values(state.currentLabor?.laborDice ?? {}).filter(die => die.status === "active");
    for (const [index, target] of targets.entries()) {
      if (birdAttackIsLethal(state, target.id)) continue;
      const attack = attackForLaborDie(state.currentLabor!.laborId, target.id);
      if (attack.scope === "all_active_targets" && index > 0) continue;
      const targetLabel = target.id.replace(/^labor\.L\d+\./, "");
      const label = attack.scope === "all_active_targets" ? "Attack every active Labor die" : `Attack ${targetLabel}`;
      for (const set of validPlacementSets(state, attack.requirement)) command(`attack:${target.id}:${[...set.dieIds, ...set.contributionIds].join("-")}`, `${label} with ${placementSetLabel(set)}`, { type: "ALLOCATE_ATTACK", targetId: target.id, ...set }, "placement");
    }
    command("resolve", "Resolve assignments", { type: "RESOLVE_ASSIGNMENTS" }, "round");
  }
  if (state.undoStack.length > 0) command("undo", "Undo last deterministic action", { type: "UNDO_DETERMINISTIC" }, "utility");
  const labor = state.currentLabor ? (() => {
    const currentLabor = state.currentLabor!;
    const source = getLabor(currentLabor.laborId);
    const sourceTracks = Object.values(getTracks(currentLabor.laborId));
    const labelByTrackId = new Map(sourceTracks.map((track, index) => [track.id, sourceTracks.length > 1 ? `Track ${String.fromCharCode(65 + index)}` : "Labor Die"]));
    const dice = Object.values(currentLabor.laborDice).map(die => {
      const node = getNode(currentLabor.laborId, die.trackId, die.nodeId);
      return {
        ...die,
        label: labelByTrackId.get(die.trackId) ?? "Labor Die",
        nodeEffect: node.effect,
        upcomingEffects: node.next.map(nextId => laborEffectDescription(getNode(currentLabor.laborId, die.trackId, nextId).effect)),
        attack: attackLabel(attackForLaborDie(currentLabor.laborId, die.id))
      };
    });
    const tracks = sourceTracks.map((track, index) => ({ id: track.id, label: sourceTracks.length > 1 ? `Track ${String.fromCharCode(65 + index)}` : "Track", attack: dice.find(die => die.trackId === track.id)?.attack ?? null, type: track.type, startId: track.startId, nodes: Object.values(track.nodes).map(node => ({ id: node.id, effect: node.effect, next: node.next })) }));
    return { id: currentLabor.laborId, name: String(source.name ?? currentLabor.laborId), dice, tracks };
  })() : null;
  const mood = GAME_DATA.moods.find(entry => entry.id === state.mood.activeMoodId);
  const goldPlacements = state.round.goldPlacements.map((placement) => {
    const owner = state.player.ownedRewardIds.find((rewardId) => records(findReward(rewardId)?.gold).some((ability) => ability.id === placement.abilityId));
    return { ...placement, rewardName: owner ? rewardName(owner) : placement.abilityId };
  });
  const bluePlacements = Object.values(state.herculesDice).flatMap(die => {
    const placement = die.placement;
    if (typeof placement !== "object" || placement === null || (placement as RecordValue).kind !== "blue" || typeof (placement as RecordValue).abilityId !== "string") return [];
    const abilityId = (placement as RecordValue).abilityId as string;
    return [{ abilityId, rewardName: blueAbilityName(abilityId), dieIds: [die.id] }];
  });
  const actionCards: PlayActionCard[] = [];
  if (!state.player.removedRewardOrComponentIds.includes("component.bow")) actionCards.push({ id: "component.bow", name: rewardName("component.bow"), summary: "Blue: raise or lower a die by 1 (wraps); costs 1 Spirit.", disabled: !activeReward(state, "component.bow"), temporary: false, slots: [{ id: "ability.bow.blue", color: "blue" }] });
  for (const rewardId of state.player.ownedRewardIds.filter(id => !state.player.removedRewardOrComponentIds.includes(id))) {
    const reward = findReward(rewardId);
    if (!reward) continue;
    const slots = [
      ...records(reward.blue).filter(ability => typeof ability.id === "string").map(ability => ({ id: String(ability.id), color: "blue" as const })),
      ...records(reward.gold).filter(ability => typeof ability.id === "string").map(ability => ({ id: String(ability.id), color: "gold" as const }))
    ];
    if (slots.length) actionCards.push({ id: rewardId, name: rewardName(rewardId), summary: rewardSummary(rewardId), disabled: !activeReward(state, rewardId), temporary: false, slots });
  }
  if (state.mood.activeMoodId === "mood.ferocious") actionCards.push({ id: "mood.ferocious", name: "Ferocious", summary: "Blue: set any die.", disabled: false, temporary: true, slots: [{ id: "ability.mood.ferocious.blue", color: "blue" }] });
  return { game: state.game, player: state.player, dice: state.herculesDice, derivedContributions: Object.values(state.round.derivedContributions), bluePlacements, goldPlacements, labor, mood: { id: state.mood.activeMoodId, name: mood ? String(mood.name) : null, effect: moodEffectDescription(mood as unknown as RecordValue | undefined) }, rewards: state.player.ownedRewardIds.filter(id => activeReward(state, id)).map(id => ({ id, name: rewardName(id), summary: rewardSummary(id), color: rewardColor(id) })), actionCards, pendingDecision: state.pendingDecision, actions, blueAbilities, transitions: state.transitions };
}
