// For a phone: which smoke it can keep up with, and where a picture's time goes. About a minute and a half.
import { middle, r1 } from "./clock.ts";
import { VIEWS, type SpeedTest } from "./test.ts";
import { startLayer, type Layer } from "../webgpu/layer.ts";
import { QUALITY, type Quality } from "../webgpu/smoke3d.ts";
type Any = any; // eslint-disable-line -- see clock.ts

/** What there is to compare. `now` is what phones had on the live site until this. */
export const KINDS: Record<string, Quality> = {
  now: { cell: 28, dim: [96, 40, 96], rounds: 9, steps: 34, scale: 0.4 },
  light: QUALITY.phone,
  finer: { ...QUALITY.phone, steps: 30, scale: 0.5 },
};

export class SmokeTest {
  constructor(private readonly t: SpeedTest) {}
  private readonly wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

  /** Put this kind of smoke in place of whatever is there, with its sky full. */
  async wear(kind: string): Promise<Layer | null> {
    const { v } = this.t;
    v.layer?.end();
    v.layer = null;
    if (kind === "simple" || kind === "none") {
      v.warm = true;
      for (let k = 0; k < 10; k++) await this.t.one();
      return null;
    }
    const layer = await startLayer({ ...v.stage(), cell: v.meta.grid.cell_m }, true, (why: string) => (this.t.out.gone = why), KINDS[kind]);
    v.layer = layer;
    layer.setWindow(v.at.features.buildings, v.where);
    if (v.frame) layer.setFrame(v.frame);
    if (v.lastWind) layer.setWind(v.lastWind);
    for (let k = 0; k < 45; k++) await this.t.one();
    return layer;
  }
  /** One picture's time with each kind at this moment of the fire. */
  async compare(name: string, kinds: string[]) {
    const { t } = this, { v } = t, res: Any = ((t.out.kinds ??= {})[name] = {});
    v.setMoment(t.s.now, 1);
    for (const kind of kinds) {
      t.say(`${name}, ${kind} smoke`);
      const layer = await this.wear(kind), shown = v.plume.group.visible;
      if (kind === "none") v.plume.group.visible = false;
      res[kind] = (await t.time(1500)).all;
      v.plume.group.visible = shown;
      if (layer) (t.out.parts ??= {})[`${name} ${kind}`] = await this.parts(layer as Any);
    }
  }
  /** Each part by itself, waiting for the card after each. */
  private async parts(layer: Any) {
    const { v } = this.t, { smoke, land, stage } = layer, thin = smoke.quality.thin, from = stage.renderer.domElement, q = layer.device.queue, gl = this.t.gl, px = new Uint8Array(4);
    const time = async (n: number, f: () => void) => {
      const all: number[] = [];
      for (let k = 0; k < n; k++) {
        const a = performance.now();
        f();
        await q.onSubmittedWorkDone();
        all.push(performance.now() - a);
      }
      return r1(middle(all));
    };
    const done = () => { v.renderer.setRenderTarget(null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
    const to = smoke.pictures(from.width, from.height), light = land.light(), eye = land.eye();
    const res: Any = {};
    if (thin) {
      let k = 0;
      const [w, h] = smoke.small(from.width, from.height);
      res.land = await time(16, () => { land.handOver(w, h, () => {}); done(); });
      res["land handed over"] = await time(16, () => { land.thin.was = `${k++}`; land.handOver(w, h, (b: Any) => smoke.land(b)); done(); });
    } else {
      const copy = (texture: GPUTexture) => q.copyExternalImageToTexture({ source: from }, { texture }, [from.width, from.height]);
      res.land = await time(16, () => { land.picture(0.016, () => {}); done(); });
      res["land handed over"] = await time(16, () => { land.picture(0.016, () => copy(to.colour)); copy(to.depth); done(); });
    }
    const out = layer.device.createTexture({ size: [layer.canvas.width, layer.canvas.height], format: navigator.gpu.getPreferredCanvasFormat(), usage: GPUTextureUsage.RENDER_ATTACHMENT }), view = out.createView();
    res["smoke and flames"] = await time(16, () => smoke.draw(view, light, eye, 5));
    res["a step of air"] = await time(9, () => smoke.step(2, smoke.at, light));
    out.destroy();
    return res;
  }
  /** Watch the fire for some seconds. */
  async watch(kind: string, seconds: number) {
    await this.wear(kind);
    const got = await this.t.play(kind, seconds, 60);
    (this.t.out.watched ??= {})[kind] = `${got.usual} / ${got.slowest5} / ${got.worst}`;
  }
  async stand() {
    await this.t.stand(VIEWS.opening);
  }
}
