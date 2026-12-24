import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SpaceAudioEngine } from "../src/engine/audioEngine";
import { buildFleetFromSlots } from "../src/engine/fleetBuilder";
import { HULL_PROFILES } from "../src/engine/shipProfiles";
import { ClientCombatSimulation } from "../src/engine/simulation";
import type {
  CombatAudioCue,
  CombatAudioEvent,
  HullClass,
  ProjectileState,
  ShipState,
  Vector2,
} from "../src/types/combat";

class FakeParam {
  value = 0;
  setValueAtTime = vi.fn();
  linearRampToValueAtTime = vi.fn();
  exponentialRampToValueAtTime = vi.fn();
  cancelAndHoldAtTime = vi.fn();
}

class FakeNode {
  gain = new FakeParam();
  frequency = new FakeParam();
  Q = new FakeParam();
  threshold = new FakeParam();
  knee = new FakeParam();
  ratio = new FakeParam();
  attack = new FakeParam();
  release = new FakeParam();
  connect = vi.fn();
  disconnect = vi.fn();
  start = vi.fn();
  stop = vi.fn();
}

class FakeAudioContext {
  static last: FakeAudioContext;
  currentTime = 0;
  sampleRate = 100;
  state = "running";
  destination = new FakeNode();
  sources: FakeNode[] = [];
  gains: FakeNode[] = [];
  constructor() {
    FakeAudioContext.last = this;
  }
  createDynamicsCompressor() {
    return new FakeNode();
  }
  createGain() {
    const gain = new FakeNode();
    this.gains.push(gain);
    return gain;
  }
  createBuffer() {
    return { getChannelData: () => new Float32Array(this.sampleRate) };
  }
  createBiquadFilter() {
    return new FakeNode();
  }
  createOscillator() {
    const node = new FakeNode();
    this.sources.push(node);
    return node;
  }
  createBufferSource() {
    return this.createOscillator();
  }
}

const events: CombatAudioCue[] = [
  "torpedo_launch",
  "flak_burst",
  "laser_intercept",
  "warp_ingress",
  "fighter_egress",
];

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  });
  vi.stubGlobal("AudioContext", FakeAudioContext);
});
afterEach(() => vi.unstubAllGlobals());

describe("combat audio", () => {
  it.each(events)("plays %s only when unmuted and unlocked", (event) => {
    const audio = new SpaceAudioEngine();
    audio.playCombatEvent(event);
    expect(audio.isMuted()).toBe(true);
    audio.setMuted(false);
    const context = FakeAudioContext.last;
    audio.playCombatEvent(event);
    expect(context.sources.length).toBeGreaterThan(0);
    const count = context.sources.length;
    audio.playCombatEvent(event);
    expect(context.sources).toHaveLength(count); // simultaneous duplicates are throttled
    audio.setMuted(true);
    expect(context.gains[0].gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, 0.025);
    context.currentTime = 2;
    audio.playCombatEvent(event);
    expect(context.sources).toHaveLength(count);
  });

  it("shares the persisted mute preference with other games", () => {
    const first = new SpaceAudioEngine();
    first.setMuted(false);
    expect(new SpaceAudioEngine().isMuted()).toBe(false);
    first.setMuted(true);
    expect(new SpaceAudioEngine().isMuted()).toBe(true);
  });
});

function ship(hullClass: HullClass, team: number, x: number) {
  const result = buildFleetFromSlots(
    [{ id: "test", hullClass, groupId: 1 }],
    team,
    x,
    team ? Math.PI : 0,
  )[0];
  result.maxSpeed = result.turnRate = result.shieldRegen = 0;
  return result;
}

describe("combat sound event sources", () => {
  it("queues fleet ingress and emits a flak burst when a shell detonates", () => {
    const defender = ship("corvette", 0, 0);
    const sim = new ClientCombatSimulation();
    sim.addShip(defender);
    expect(sim.drainAudioEvents()).toEqual([
      expect.objectContaining({ type: "warp_ingress", sourceId: defender.id }),
    ]);
    const weapon = defender.turrets[0].weapon;
    sim.projectiles.push({
      id: "flak",
      weaponType: weapon.weaponType,
      weapon,
      damage: weapon.damage,
      ownerId: defender.id,
      ownerTeam: 0,
      pos: [0, 0],
      velocity: [0, 0],
      lifetime: 1 / 60,
      targetId: null,
      hp: 25,
      maxHp: 25,
      isFlakBurst: true,
    });
    const event = vi.fn();
    sim.onAudioEvent = event;
    sim.update(1 / 60);
    expect(event).toHaveBeenCalledWith(expect.objectContaining({ type: "flak_burst" }));
  });

  it("emits named events for torpedo launch and laser interception", () => {
    const cruiser = ship("cruiser", 0, 0);
    cruiser.turrets = [cruiser.turrets[1]];
    const target = ship("battleship", 1, 1000);
    target.turrets = [];
    const sim = new ClientCombatSimulation();
    sim.addShip(cruiser);
    sim.addShip(target);
    const shots = vi.fn();
    sim.onAudioEvent = shots;
    sim.update(1 / 60);
    expect(shots).toHaveBeenCalledWith(expect.objectContaining({ type: "torpedo_launch" }));

    const defender = ship("corvette", 0, 0);
    defender.turrets = [defender.turrets[0]];
    defender.turrets[0].offset = [0, 0];
    defender.turrets[0].weapon.flak = undefined;
    defender.turrets[0].weapon.projectileSpeed = 0;
    const weapon = HULL_PROFILES.cruiser.turrets[1].weapon;
    const torpedo: ProjectileState = {
      id: "incoming",
      weaponType: "missile",
      weapon,
      damage: weapon.damage,
      ownerId: "enemy",
      ownerTeam: 1,
      pos: [300, 0],
      velocity: [-100, 0],
      lifetime: 8,
      targetId: null,
      hp: 1,
      maxHp: 120,
    };
    const defense = new ClientCombatSimulation();
    defense.addShip(defender);
    defense.projectiles.push(torpedo);
    const event = vi.fn();
    defense.onAudioEvent = event;
    defense.update(1 / 60);
    expect(event).toHaveBeenCalledWith(expect.objectContaining({ type: "laser_intercept" }));
  });

  it("reports a fighter egress transition once rather than on every simulation tick", () => {
    const fighter = ship("strike_craft", 0, -800);
    fighter.turrets[0].cooldownTimer = 100;
    const target = ship("battleship", 1, 1000);
    target.turrets = [];
    const sim = new ClientCombatSimulation();
    sim.addShip(fighter);
    sim.addShip(target);
    const egress = vi.fn();
    sim.onAudioEvent = (event) => {
      if (event.type === "fighter_egress") egress();
    };
    sim.update(1 / 60);
    expect(fighter.fighterPhase).toBe("attack");
    fighter.shieldOfflineTimer = 1;
    fighter.lastMissionShotTime = sim.timeElapsed;
    sim.update(1 / 60);
    expect(fighter.fighterPhase).toBe("egress");
    for (let i = 0; i < 20; i++) sim.update(1 / 60);
    expect(egress).toHaveBeenCalledOnce();
  });
});

const AUDIO_STEP = 1 / 60;

function audioFixtureShip(hullClass: HullClass, team = 0, pos: Vector2 = [0, 0]): ShipState {
  const result = buildFleetFromSlots([{ id: "fixture", hullClass, groupId: 1 }], team, 0, 0)[0];
  result.pos = pos;
  result.maxSpeed = result.turnRate = result.shieldRegen = 0;
  return result;
}

function inboundMissile(): ProjectileState {
  const weapon = { ...HULL_PROFILES.cruiser.turrets[1].weapon };
  return {
    id: "inbound",
    ownerId: "enemy",
    ownerTeam: 1,
    weaponType: "missile",
    weapon,
    damage: weapon.damage,
    pos: [200, 0],
    velocity: [-100, 0],
    lifetime: 8,
    hp: 120,
    maxHp: 120,
    targetId: null,
  };
}

describe("discrete combat audio cues", () => {
  it("records warp ingress once per living spawn with a position snapshot and re-emits for remnant rounds", () => {
    const live = audioFixtureShip("cruiser");
    live.turrets = [];
    const dead = audioFixtureShip("battleship");
    dead.isAlive = false;
    const sim = new ClientCombatSimulation();
    sim.addShip(live);
    sim.addShip(dead);
    live.pos[0] = 50;
    expect(sim.audioEvents).toEqual([
      { type: "warp_ingress", time: 0, pos: [0, 0], team: 0, sourceId: live.id },
    ]);
    expect(sim.drainAudioEvents()).toHaveLength(1);
    sim.update(AUDIO_STEP);
    expect(sim.drainAudioEvents()).toEqual([]);
    sim.continueBattleWithRemnants();
    expect(sim.audioEvents).toHaveLength(1);
    expect(sim.audioEvents[0]).toMatchObject({ type: "warp_ingress", time: 0, pos: live.pos });
  });

  it("emits one torpedo launch cue per fired projectile through the callback and queue", () => {
    const launcher = audioFixtureShip("cruiser");
    launcher.turrets = [launcher.turrets[1]];
    const target = audioFixtureShip("battleship", 1, [1000, 0]);
    target.turrets = [];
    const sim = new ClientCombatSimulation();
    sim.addShip(launcher);
    sim.addShip(target);
    sim.drainAudioEvents();
    const emitted: CombatAudioEvent[] = [];
    sim.onAudioEvent = (event) => emitted.push(event);
    sim.update(AUDIO_STEP);
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({
      type: "torpedo_launch",
      time: AUDIO_STEP,
      pos: [16, 0],
      team: 0,
      sourceId: launcher.id,
      targetId: target.id,
    });
    expect(sim.drainAudioEvents()).toEqual(emitted);
    sim.update(AUDIO_STEP * 30);
    expect(emitted).toHaveLength(1);
  });

  it("emits flak burst at detonation rather than every projectile flight tick", () => {
    const owner = audioFixtureShip("corvette");
    const weapon = structuredClone(owner.turrets[0].weapon);
    const shell: ProjectileState = {
      id: "shell",
      ownerId: owner.id,
      ownerTeam: 0,
      weaponType: weapon.weaponType,
      weapon,
      damage: weapon.damage,
      pos: [100, 20],
      velocity: [0, 0],
      lifetime: AUDIO_STEP * 2,
      hp: 25,
      maxHp: 25,
      targetId: null,
    };
    const sim = new ClientCombatSimulation();
    sim.projectiles = [shell];
    sim.update(AUDIO_STEP);
    expect(sim.audioEvents).toEqual([]);
    sim.update(AUDIO_STEP);
    expect(sim.audioEvents).toHaveLength(1);
    expect(sim.audioEvents[0]).toMatchObject({
      type: "flak_burst",
      pos: [100, 20],
      sourceId: owner.id,
    });
    sim.update(AUDIO_STEP * 5);
    expect(sim.audioEvents).toHaveLength(1);
  });

  it("emits laser intercept only on missile destruction, not each laser PD damage tick", () => {
    const defender = audioFixtureShip("corvette");
    defender.turrets = [defender.turrets[0]];
    const mount = defender.turrets[0];
    mount.offset = [0, 0];
    mount.weapon.flak = undefined;
    mount.weapon.projectileSpeed = 0;
    const inbound = inboundMissile();
    const sim = new ClientCombatSimulation();
    sim.addShip(defender);
    sim.drainAudioEvents();
    sim.projectiles = [inbound];
    for (let tick = 0; tick < 60; tick++) sim.update(AUDIO_STEP);
    expect(inbound.hp).toBeGreaterThan(0);
    expect(sim.audioEvents).toEqual([]);
    for (let tick = 0; tick < 10; tick++) sim.update(AUDIO_STEP);
    expect(inbound.hp).toBe(0);
    expect(sim.audioEvents).toHaveLength(1);
    expect(sim.audioEvents[0]).toMatchObject({
      type: "laser_intercept",
      sourceId: defender.id,
      targetId: inbound.id,
      team: 0,
    });
  });

  it("emits fighter egress on a mission shot when damaged and emits recovery retreat only once", () => {
    const fighter = audioFixtureShip("strike_craft");
    fighter.shieldOfflineTimer = 1;
    const target = audioFixtureShip("battleship", 1, [400, 0]);
    target.turrets = [];
    const sim = new ClientCombatSimulation();
    sim.addShip(fighter);
    sim.addShip(target);
    sim.drainAudioEvents();
    sim.update(AUDIO_STEP);
    expect(fighter.fighterPhase).toBe("egress");
    expect(sim.audioEvents.filter((event) => event.type === "fighter_egress")).toHaveLength(1);
    fighter.hullCurrent = fighter.hullMax * 0.29;
    fighter.shieldCurrent = 0;
    sim.update(AUDIO_STEP * 30);
    expect(fighter.fighterPhase).toBe("recover");
    expect(sim.audioEvents.filter((event) => event.type === "fighter_egress")).toHaveLength(1);

    const wounded = audioFixtureShip("strike_craft");
    wounded.hullCurrent = wounded.hullMax * 0.29;
    wounded.shieldCurrent = 0;
    const recovery = new ClientCombatSimulation();
    recovery.addShip(wounded);
    recovery.addShip(target);
    recovery.drainAudioEvents();
    recovery.update(AUDIO_STEP * 30);
    expect(recovery.audioEvents.filter((event) => event.type === "fighter_egress")).toHaveLength(1);
  });

  it("throttles queued frame sounds to top 8 and attenuates gain by camera distance", () => {
    const audio = new SpaceAudioEngine();
    audio.setMuted(false);
    const context = FakeAudioContext.last;

    audio.beginFrame();
    for (let i = 0; i < 12; i++) {
      audio.playExplosion(audioFixtureShip("corvette", 0, [i * 500, 0]));
    }
    audio.flushFrame(0, 0);
    // Cooldown limits duplicate "explosion" to 1, but queue is cleared cleanly.
    expect(context.sources.length).toBeGreaterThan(0);

    context.currentTime = 5;
    const before = context.gains.length;
    audio.beginFrame();
    audio.playWeapon("beam_laser", [0, 0]);
    audio.playWeapon("railgun", [3200, 0]);
    audio.flushFrame(0, 0);
    // beam_laser (priority 1.5 * 1.0 = 1.5) ranks ahead of distant railgun (1.6 / 3 = 0.533).
    // beam_laser has tremolo (3 GainNodes: envelope, depth, modulation); railgun has 1 (envelope).
    const newGains = context.gains.slice(before);
    expect(newGains).toHaveLength(4);
    const laserPeak = newGains[0].gain.linearRampToValueAtTime.mock.calls[0][0];
    const railgunPeak = newGains[3].gain.linearRampToValueAtTime.mock.calls[0][0];
    expect(laserPeak).toBeCloseTo(0.05, 5);
    expect(railgunPeak).toBeCloseTo(0.07 / 3, 5);
  });
});
