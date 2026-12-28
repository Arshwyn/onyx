import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import ShowFormButton from './ShowFormButton';

describe('ShowFormButton', () => {
  it('is labelled with the exercise name and calls onOpen', () => {
    const onOpen = vi.fn();
    render(<ShowFormButton exerciseName="Bench Press" onOpen={onOpen} />);
    fireEvent.click(screen.getByRole('button', { name: 'Exercise Guide for Bench Press' }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('does not let the click reach a tappable parent', () => {
    const parent = vi.fn();
    render(<div onClick={parent}><ShowFormButton exerciseName="Bench Press" onOpen={() => {}} /></div>);
    fireEvent.click(screen.getByRole('button'));
    expect(parent).not.toHaveBeenCalled();
  });
});
