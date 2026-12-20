/**
 * Typed event bus used to decouple entities, systems and UI.
 *
 * OWNER: lead. Workers must not edit this file.
 * Events are for discrete moments (pickups, hits, toasts). Per-frame data
 * (score, timers, hearts) is read from `GameState` / `RunSnapshot` instead.
 */
import type * as THREE from 'three';
import type {
  EquippedCosmetics,
  GamePhase,
  HitOutcome,
  ObstacleType,
  PowerUpType,
  RunResult,
  Settings,
  ToastKind,
} from '../types';

type Empty = Record<string, never>;

export interface GameEventMap {
  /** Phase changed. Emitted by `GameState.setPhase()`. */
  phase: { phase: GamePhase };
  /** A new run started (after reset). */
  'run-start': Empty;
  /** A run ended. Payload carries the computed `RunResult`. */
  'run-end': { result: RunResult };

  // --- Pickups (emitted by PickupManager / PowerUpManager) ---
  'orb-collected': { position: THREE.Vector3; points: number; combo: number };
  'ring-passed': { position: THREE.Vector3; points: number; combo: number };
  'ring-missed': { position: THREE.Vector3 };
  'shard-collected': { position: THREE.Vector3; points: number; combo: number };
  'powerup-collected': { type: PowerUpType; position: THREE.Vector3 };

  // --- Combat / hazards (emitted by ObstacleManager) ---
  /** outcome 'hit' or 'dead' = real hit, 'shielded' = shield absorbed it. Never emitted for 'ignored'. */
  hit: { obstacle: ObstacleType; outcome: HitOutcome; position: THREE.Vector3 };

  // --- Boost (emitted by GameState.tryActivateBoost / tick) ---
  'boost-start': Empty;
  'boost-end': Empty;

  // --- Systems / UI ---
  toast: { message: string; kind: ToastKind };
  'settings-changed': { settings: Settings };
  'cosmetics-changed': { equipped: EquippedCosmetics };
}

export type GameEventName = keyof GameEventMap;
export type GameEventHandler<K extends GameEventName> = (payload: GameEventMap[K]) => void;

export class EventBus {
  private readonly handlers = new Map<GameEventName, Set<(payload: unknown) => void>>();

  /** Subscribe. Returns an unsubscribe function. */
  on<K extends GameEventName>(name: K, handler: GameEventHandler<K>): () => void {
    let set = this.handlers.get(name);
    if (!set) {
      set = new Set();
      this.handlers.set(name, set);
    }
    set.add(handler as (payload: unknown) => void);
    return () => this.off(name, handler);
  }

  off<K extends GameEventName>(name: K, handler: GameEventHandler<K>): void {
    this.handlers.get(name)?.delete(handler as (payload: unknown) => void);
  }

  emit<K extends GameEventName>(name: K, payload: GameEventMap[K]): void {
    const set = this.handlers.get(name);
    if (!set || set.size === 0) return;
    // Copy so handlers can unsubscribe during emit.
    for (const handler of Array.from(set)) {
      try {
        (handler as GameEventHandler<K>)(payload);
      } catch (err) {
        console.error(`[events] handler for "${String(name)}" failed`, err);
      }
    }
  }

  clear(): void {
    this.handlers.clear();
  }
}
