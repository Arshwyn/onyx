import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import ToggleSwitch from './ToggleSwitch';

describe('ToggleSwitch', () => {
  it('uses the accent track when on and the subtle border track when off', () => {
    const { rerender } = render(<ToggleSwitch on onClick={() => {}} />);
    const sw = screen.getByRole('switch');
    expect(sw).toHaveAttribute('aria-checked', 'true');
    expect(sw).toHaveClass('bg-accent');
    expect(sw).not.toHaveClass('bg-border-subtle');
    rerender(<ToggleSwitch on={false} onClick={() => {}} />);
    expect(sw).toHaveAttribute('aria-checked', 'false');
    expect(sw).toHaveClass('bg-border-subtle');
    expect(sw).not.toHaveClass('bg-accent');
  });

  it('calls onClick when clicked', () => {
    const onClick = vi.fn();
    render(<ToggleSwitch on={false} onClick={onClick} />);
    fireEvent.click(screen.getByRole('switch'));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('draws only the visual when decorative: no switch role, no click handling', () => {
    const onClick = vi.fn();
    const { container } = render(<ToggleSwitch on decorative onClick={onClick} />);
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    const track = container.firstElementChild as HTMLElement;
    expect(track).not.toHaveAttribute('aria-checked');
    expect(track).toHaveClass('bg-accent');
    fireEvent.click(track);
    expect(onClick).not.toHaveBeenCalled();
  });
});
