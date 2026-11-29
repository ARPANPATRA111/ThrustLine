import { useEffect, useMemo, useState } from 'react';
import Particles, { initParticlesEngine } from '@tsparticles/react';
import type { ISourceOptions } from '@tsparticles/engine';
import { loadSlim } from '@tsparticles/slim';

/**
 * The night sky over the rigs, behind every page: slow stars, and a few cyan and gold embers
 * drifting up like sparks off the acid. Phones get fewer of both.
 */
export default function SkyBackground() {
  const [ready, setReady] = useState(false);
  const reduce = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const small = typeof window !== 'undefined' && window.innerWidth < 900;

  useEffect(() => {
    void initParticlesEngine(async (engine) => {
      await loadSlim(engine);
    }).then(() => setReady(true));
  }, []);

  const stars = useMemo<ISourceOptions>(() => ({
    fullScreen: { enable: true, zIndex: -2 },
    background: { color: '#070b18' },
    fpsLimit: 60,
    detectRetina: true,
    particles: {
      number: { value: small ? 70 : 160 },
      color: { value: ['#eef2ff', '#c3cbef', '#8d98c9'] },
      shape: { type: 'circle' },
      size: { value: { min: 0.4, max: 1.4 } },
      opacity: { value: { min: 0.15, max: 0.75 }, animation: { enable: !reduce, speed: 0.5, sync: false } },
      move: { enable: !reduce, direction: 'left', speed: 0.06, straight: true, outModes: { default: 'out' } },
    },
  }), [reduce, small]);

  const embers = useMemo<ISourceOptions>(() => ({
    fullScreen: { enable: true, zIndex: -1 },
    fpsLimit: 60,
    detectRetina: true,
    particles: {
      number: { value: small ? 10 : 24 },
      color: { value: ['#22d3ee', '#ffd54a'] },
      shape: { type: 'circle' },
      size: { value: { min: 1, max: 2.4 } },
      opacity: { value: { min: 0.2, max: 0.65 }, animation: { enable: !reduce, speed: 0.6, sync: false } },
      move: { enable: !reduce, direction: 'top', speed: { min: 0.2, max: 0.7 }, outModes: { default: 'out' } },
      shadow: { enable: true, blur: 8, color: { value: '#22d3ee' } },
    },
  }), [reduce, small]);

  if (!ready) return null;
  return (
    <>
      <Particles id="sky-stars" options={stars} />
      <Particles id="sky-embers" options={embers} />
    </>
  );
}
