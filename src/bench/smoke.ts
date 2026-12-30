import { Color, Group, OneMinusSrcAlphaFactor, Sprite, SpriteMaterial, type Vector3 } from "three";
import { inTheAir } from "./lens.ts";
import { CLEAR_LAYER } from "./light.ts";
import { draw, randomFrom } from "./textures.ts";

const PUFFS = 16;
/** Seconds between two puffs, and how long each one lasts. */
const EVERY = 0.11;
const LASTS = 2.1;

/** A wisp of smoke that rises from a burnt part and thins out. */
export class Smoke {
  readonly root = new Group();
  private age = 0;
  private readonly puffs: { sprite: Sprite; sway: number; turn: number }[];

  constructor(at: Vector3, seed: number) {
    const random = randomFrom(seed);
    const soft = draw(64, 64, (g) => {
      const fade = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      fade.addColorStop(0, "rgba(255,255,255,0.85)");
      fade.addColorStop(0.45, "rgba(255,255,255,0.32)");
      fade.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = fade;
      g.fillRect(0, 0, 64, 64);
    });
    this.root.position.copy(at);
    this.puffs = Array.from({ length: PUFFS }, () => {
      const grey = 0.55 + 0.2 * random();
      const sprite = new Sprite(inTheAir(new SpriteMaterial({ map: soft, color: new Color(grey, grey, grey * 1.03), transparent: true, depthWrite: false, opacity: 0 }), OneMinusSrcAlphaFactor));
      sprite.layers.set(CLEAR_LAYER);
      sprite.renderOrder = 4;
      this.root.add(sprite);
      return { sprite, sway: random() * 6, turn: random() - 0.5 };
    });
  }

  /** Move on by some seconds. False when the last of it is gone. */
  advance(seconds: number): boolean {
    this.age += seconds;
    this.puffs.forEach(({ sprite, sway, turn }, i) => {
      const age = (this.age - i * EVERY) / LASTS;
      sprite.visible = age > 0 && age < 1;
      if (!sprite.visible) return;
      // It leaves in a thin thread, then curls and spreads.
      sprite.position.set(Math.sin(sway * 0.3 + this.age * 1.7 + age * 4) * 5 * age * age, 38 * age ** 0.85, Math.cos(sway * 0.3 + this.age * 1.3 + age * 3) * 3.5 * age * age);
      sprite.scale.setScalar(1.6 + 11 * age);
      sprite.material.rotation = turn * age * 3;
      sprite.material.opacity = 0.34 * Math.min(1, age * 8) * (1 - age) ** 1.4;
    });
    return this.age < PUFFS * EVERY + LASTS;
  }
}
