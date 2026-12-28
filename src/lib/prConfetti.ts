import confetti from 'canvas-confetti';

/** Fire the personal-record confetti unless the user turned it off. */
export function fireMaxConfetti(): void {
  if (localStorage.getItem('onyx_show_confetti') === 'false') return;
  confetti({
    particleCount: 150,
    spread: 70,
    origin: { y: 0.6 },
    colors: ['#22c55e', '#ffffff', '#fbbf24'],
  });
}
