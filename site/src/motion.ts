import { PathLayer, type PathLayerProps } from "@deck.gl/layers";
import type { At } from "./data";

/**
 * Everything that moves on the globe, and what the movement stands for.
 * One light on a line is a fixed amount of energy, and a day passes in DAY
 * seconds, so the lights that pass a point in that time add up to the day's
 * volume. They all move equally fast: the real speed isn't in the data.
 */
export const DAY = 12; // seconds on screen for one day
const PACE = 1.6; // degrees per second
const TAIL = 0.42; // seconds; how long a light trails behind its head
const LANE = 3.2; // pixels; wide lines carry their lights side by side

/** GWh (or million tonnes) per light: a round number that gives the chosen country a few hundred lights a day. */
export function perLight(gwh: number): number {
  const raw = Math.max(gwh, 1e-3) / 250;
  const size = 10 ** Math.floor(Math.log10(raw));
  return [5, 2, 1].map((m) => m * size).find((m) => m <= raw * 1.0001) ?? size;
}

export const ease = (t: number) => {
  const x = Math.min(Math.max(t, 0), 1);
  return x * x * (3 - 2 * x);
};

/** Motion stands still when the system asks for that, or when the reader pauses it. */
const system = matchMedia("(prefers-reduced-motion: reduce)");
const listeners: (() => void)[] = [];
let paused = false;
try {
  paused = localStorage.getItem("motion") === "off";
} catch { /* storage can be blocked; motion then starts switched on */ }
export const still = () => system.matches || paused;
export const systemStill = () => system.matches;
export function onStill(act: () => void): void {
  listeners.push(act);
}
function tell(): void {
  document.documentElement.classList.toggle("still", still());
  for (const act of listeners) act();
}
export function pauseMotion(off: boolean): void {
  paused = off;
  try {
    localStorage.setItem("motion", off ? "off" : "on");
  } catch { /* the choice then lasts until the page closes */ }
  tell();
}
system.addEventListener("change", tell);
document.documentElement.classList.toggle("still", still());

/** Degrees along a path, up to each of its points. */
export function along(path: readonly (readonly number[])[]): number[] {
  const out = [0];
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1], path[i]];
    out.push(out[i - 1] + Math.hypot((b[0] - a[0]) * Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180), b[1] - a[1]));
  }
  return out;
}

/** How far each place of a trail lies from the chosen country, following the shortest way back. */
export function distances(legs: { from: string; to: string; path: At[] }[], home: string): Map<string, number> {
  const out = new Map([[home, 0]]);
  for (let changed = true; changed; ) {
    changed = false;
    for (const leg of legs) {
      const end = out.get(leg.to);
      if (end === undefined) continue;
      const start = end + along(leg.path).at(-1)!;
      if (start < (out.get(leg.from) ?? Infinity) - 1e-9) {
        out.set(leg.from, start);
        changed = true;
      }
    }
  }
  return out;
}

export interface Strand {
  path: [number, number, number][];
  along: number[];
  color: [number, number, number];
  width: number;
  faint: boolean;
  /** Seconds between two lights, lanes side by side, a fixed offset, and degrees from the chosen country to the start. */
  stream: [number, number, number, number];
}

/** What the shader needs to know about a line of `gwh` a day. */
export function stream(gwh: number, light: number, width: number, seed: number, start: number): Strand["stream"] {
  const lanes = Math.max(1, Math.round(width / LANE));
  return [(DAY * light) / Math.max(gwh, 1e-6), lanes, (seed * 0.7548777) % 1, start];
}

type StreamUniforms = { time: number; front: number; lights: number };
const module = {
  name: "stream",
  vs: "layout(std140) uniform streamUniforms { float time; float front; float lights; } stream;",
  fs: "layout(std140) uniform streamUniforms { float time; float front; float lights; } stream;",
  uniformTypes: { time: "f32", front: "f32", lights: "f32" },
} as const;

const injections = {
  "glsl:vs:#decl": `
in float instanceAlong;
in float instanceNextAlong;
in vec4 instanceStream;
out float vAlong;
flat out vec4 vStream;
`,
  "glsl:vs:#main-end": `
vAlong = mix(instanceAlong, instanceNextAlong, vPathLength > 0.0 ? vPathPosition.y / vPathLength : 0.0);
vStream = instanceStream;
`,
  "glsl:fs:#decl": `
in float vAlong;
flat in vec4 vStream;
`,
  "glsl:fs:DECKGL_FILTER_COLOR": `
float ahead = stream.front - (vStream.w - vAlong);
if (ahead < 0.0) discard;
if (stream.lights > 0.5) {
  float lane = floor(clamp(geometry.uv.x * 0.5 + 0.5, 0.0, 0.999) * vStream.y);
  float period = vStream.x * vStream.y;
  float age = mod(stream.time - vAlong / ${PACE.toFixed(2)} + fract(vStream.z + lane * 0.618034) * period, period);
  float light = clamp(1.0 - age / min(${TAIL.toFixed(2)}, period * 0.8), 0.0, 1.0);
  color.rgb = mix(color.rgb, vec3(1.0), 0.6 * light * light * light);
  color.a *= light * light;
  if (stream.lights > 1.5) { // the shine around a light fades out to all sides
    float side = 1.0 - geometry.uv.x * geometry.uv.x;
    color.a *= max(side, 0.0) * smoothstep(0.0, 0.08, age);
  }
} else {
  // The front of a trail that is still being traced back.
  color.rgb = mix(color.rgb, vec3(1.0), 0.8 * exp(-2.0 * ahead));
}
`,
} as const;

type StreamProps = { time: number; front: number; /** 0 draws the line itself, 1 the lights on it, 2 the soft shine around them. */
  lights: 0 | 1 | 2; getAlong: (d: Strand) => number[]; getStream: (d: Strand) => Strand["stream"] };

/** Lines whose lights carry the day's volume, and that can be drawn back from their end. */
export class StreamLayer extends PathLayer<Strand, StreamProps> {
  static layerName = "StreamLayer";
  static defaultProps = {
    time: 0,
    front: 1e6,
    lights: 0,
    getAlong: { type: "accessor", value: (d: Strand) => d.along },
    getStream: { type: "accessor", value: (d: Strand) => d.stream },
  } as never;

  constructor(props: PathLayerProps<Strand> & Partial<StreamProps>) {
    super(props as never);
  }

  getShaders() {
    const shaders = super.getShaders();
    shaders.plugins = [...(shaders.plugins ?? []), { name: "stream", module, injections }];
    return shaders;
  }

  initializeState() {
    super.initializeState();
    this.getAttributeManager()!.addInstanced({
      along: {
        size: 1,
        accessor: "getAlong",
        shaderAttributes: { instanceAlong: { vertexOffset: 0 }, instanceNextAlong: { vertexOffset: 1 } },
      },
      instanceStream: { size: 4, accessor: "getStream" },
    });
  }

  draw(params: never) {
    const { time, front, lights } = this.props;
    const uniforms: StreamUniforms = { time, front, lights };
    this.state.model!.shaderInputs.setProps({ stream: uniforms });
    super.draw(params);
  }
}

export interface Spark { at: At; radius: number; ships: number }
const scatter = (n: number) => {
  const x = Math.sin(n * 127.1) * 43758.5453;
  return x - Math.floor(x);
};
/** One spark per passing ship. Which way it sailed isn't in the data, so a spark lights up on the spot. */
export function sparks(places: Spark[], time: number): { at: At; offset: [number, number]; alpha: number }[] {
  const LIFE = 1.4;
  const out: { at: At; offset: [number, number]; alpha: number }[] = [];
  places.forEach((p, i) => {
    if (p.ships <= 0) return;
    const gap = DAY / p.ships;
    const now = time / gap + scatter(i + 1);
    for (let k = Math.max(Math.ceil(now - LIFE / gap), 0); k <= now; k++) {
      const age = ((now - k) * gap) / LIFE;
      const turn = 2 * Math.PI * scatter(k * 3.7 + i);
      const reach = (p.radius - 1) * Math.sqrt(scatter(k * 1.3 + i * 7));
      out.push({ at: p.at, offset: [Math.cos(turn) * reach, Math.sin(turn) * reach], alpha: Math.sin(Math.PI * Math.min(age, 1)) });
    }
  });
  return out;
}
