import confetti from 'canvas-confetti';
import { confettiColors } from './palette';

/** Fire the personal-record confetti unless the user turned it off or asked the OS for reduced motion. */
export function fireMaxConfetti(): void {
  if (localStorage.getItem('onyx_show_confetti') === 'false') return;
  if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  confetti({
    particleCount: 150,
    spread: 70,
    origin: { y: 0.6 },
    colors: confettiColors,
  });
}
