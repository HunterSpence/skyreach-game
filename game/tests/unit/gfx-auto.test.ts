// Auto graphics (src/app/gfx-bench.ts): the decision table, the play check and the store's step-down. QUALITY FIRST:
// iPhones and laptops start High, Pro-class iPhones and dGPU laptops Ultra; only measured slowness lowers anything, one notch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BENCH_SLOW_MS, classify, createPlayCheck } from '../../src/app/gfx-bench';
import type { BenchRun, DeviceInfo } from '../../src/app/gfx-bench';
import { createGfxStore } from '../../src/app/gfx-store';
import { DEFAULT_GFX, resolveGfx } from '../../src/core/gfx';

const iphone = (short: number, long: number, dpr = 3): DeviceInfo => ({ kind: 'iphone', short, long, dpr, cores: 4, renderer: 'Apple GPU' });
const laptop = (renderer: string, long = 1920, short = 1080, dpr = 1.25): DeviceInfo => ({ kind: 'desktop', short, long, dpr, cores: 16, renderer });
const run = (ms: number, hz = 60): BenchRun => ({ ms, hz, frames: 80 });

test('iPhone 15-18: every model starts High or Ultra at native 3x (the ST1 profiles included)', () => {
  const cases: [string, DeviceInfo, string][] = [
    ['15 / 15 Pro / 16 (393x852)', iphone(393, 852), 'high'],
    ['15 Plus / 15 Pro Max / 16 Plus (430x932)', iphone(430, 932), 'high'],
    ['16 Pro / 17 / 17 Pro / 18 Pro (402x874)', iphone(402, 874), 'ultra'],
    ['16 Pro Max / 17 Pro Max / 18 Pro Max (440x956)', iphone(440, 956), 'ultra'],
    ['Air (420x912)', iphone(420, 912), 'ultra'],
  ];
  for (const [name, d, tier] of cases) {
    for (const runs of [[], [run(6)], [run(9), run(10)]]) {
      const p = classify(d, runs);
      assert.equal(p.tier, tier, `${name} with ${runs.length} normal runs`);
      assert.equal(p.dprCap, 3, `${name}: native DPR`);
      assert.equal(resolveGfx(DEFAULT_GFX, false, p).resolution, 3, 'Auto renders at native resolution, no adaptive drop');
    }
  }
});

test('the ambiguous classes become Ultra on proof of a Pro chip: ProMotion measured, or a fast bench', () => {
  assert.equal(classify(iphone(393, 852), [run(8, 120)]).tier, 'ultra', '120 Hz rAF = ProMotion = 15 Pro');
  assert.equal(classify(iphone(430, 932), [run(3)]).tier, 'ultra', 'fast GPU');
  assert.equal(classify(iphone(430, 932), [run(5)]).tier, 'high');
  const p = classify(iphone(402, 874), [run(3, 120)]);
  assert.equal(resolveGfx(DEFAULT_GFX, false, p).frameCap, 120, 'Ultra + 120 Hz display: 120 fps');
  assert.equal(resolveGfx(DEFAULT_GFX, false, classify(iphone(402, 874), [run(3, 60)])).frameCap, 60, 'Home Screen default 60 Hz: 60');
});

test('never down on a guess: one slow run changes nothing; a slow re-test lowers ONE notch, however slow', () => {
  assert.equal(classify(iphone(440, 956), [run(BENCH_SLOW_MS + 30)]).tier, 'ultra', 'one slow run is not proof');
  assert.equal(classify(iphone(440, 956), [run(30), run(9)]).tier, 'ultra', 'the re-test passed');
  assert.equal(classify(iphone(440, 956), [run(30), run(25)]).tier, 'high', 'slow twice: one notch');
  assert.equal(classify(iphone(393, 852), [run(200), run(200)]).tier, 'balanced', 'never two notches from the bench');
  assert.ok(classify(iphone(393, 852), [run(30), run(25)]).why.includes('slow GPU measured twice'));
});

test('laptops: iGPU High, dGPU Ultra, software renderer Battery; the 4096 px canvas side caps DPR', () => {
  assert.equal(classify(laptop('ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x00009A49) Direct3D11 vs_5_0 ps_5_0, D3D11)'), []).tier, 'high');
  assert.equal(classify(laptop('ANGLE (AMD, AMD Radeon(TM) Graphics (0x000015BF) Direct3D11 vs_5_0 ps_5_0, D3D11)'), []).tier, 'high');
  assert.equal(classify(laptop('ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Laptop GPU (0x000028E0) Direct3D11 vs_5_0 ps_5_0, D3D11)'), []).tier, 'ultra');
  assert.equal(classify(laptop('ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, Unspecified Version)'), []).tier, 'ultra');
  assert.equal(classify(laptop('ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)'), []).tier, 'high');
  assert.equal(classify(laptop('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)'), []).tier, 'battery');
  assert.equal(classify({ ...laptop('x'), renderer: null }, []).tier, 'battery', 'no WebGL');
  assert.equal(classify(laptop('Intel Iris Xe', 1920, 1080, 1.25), []).dprCap, 1.25, 'never above the device ratio');
  assert.equal(classify(laptop('NVIDIA GeForce RTX 4090', 2560, 1440, 2), []).dprCap, 1.6, '2560 x 1.6 = 4096');
  assert.equal(classify(iphone(375, 667, 2), []).dprCap, 2, 'iPhone SE: its own 2x');
});

test('play check: 30 s windows; p95 over 20 ms is slow; a steady 30 Hz is throttling, not slowness; gaps are ignored', () => {
  const feed = (c: ReturnType<typeof createPlayCheck>, frames: number[]): string[] => frames.map((f) => c.push(f)).filter((r): r is NonNullable<typeof r> => r !== null);
  const smooth = Array.from({ length: 1900 }, () => 16.7);
  assert.deepEqual(feed(createPlayCheck(), smooth), ['ok']);
  const janky = Array.from({ length: 1700 }, (_, i) => (i % 10 === 0 ? 40 : 16.7)); // 10% of frames at 40 ms
  const c = createPlayCheck();
  assert.deepEqual(feed(c, janky), ['slow']);
  assert.ok(c.p95() > 20);
  assert.deepEqual(feed(createPlayCheck(), Array.from({ length: 950 }, () => 33.4)), ['throttled'], 'Low Power Mode');
  assert.deepEqual(feed(createPlayCheck(), [5000, 9000, ...Array.from({ length: 100 }, () => 16.7)]), [], 'resume gaps never count');
  assert.deepEqual(feed(createPlayCheck(), Array.from({ length: 3700 }, () => 8.3)), ['ok'], '120 Hz');
});

test('store: a measured step-down goes one notch per call, persists, and only on Auto', () => {
  const data: Record<string, string> = {};
  const st = { getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => { data[k] = v; } };
  const g = createGfxStore(st, () => false);
  assert.equal(g.stepDownAuto(), null, 'no profile yet');
  g.setAuto(classify(iphone(440, 956), []));
  assert.equal(g.get().tier, 'ultra');
  assert.equal(g.stepDownAuto(), 'high');
  assert.equal(createGfxStore(st, () => false).get().tier, 'high', 'persisted');
  assert.equal(g.stepDownAuto(), 'balanced');
  assert.equal(g.stepDownAuto(), 'battery');
  assert.equal(g.stepDownAuto(), null, 'already the lowest');
  g.setPreset('high');
  assert.equal(g.stepDownAuto(), null, 'a fixed preset is the player\'s choice: never stepped');
  g.reset();
  assert.ok(g.auto(), 'Reset keeps the measured profile');
});
