import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import AuthPage from './AuthPage';

vi.mock('../supabaseClient', () => ({
  supabase: { auth: { signInWithPassword: vi.fn(), signUp: vi.fn(), signInWithOtp: vi.fn() } },
}));

describe('AuthPage', () => {
  it('uses the display font for headings', () => {
    render(<AuthPage />);
    expect(screen.getByRole('heading', { name: 'Onyx' })).toHaveClass('font-display');
    expect(screen.getByRole('heading', { name: 'Welcome Back' })).toHaveClass('font-display');
  });

  it('uses the card radius on the card, inputs and button', () => {
    render(<AuthPage />);
    expect(screen.getByPlaceholderText('Email')).toHaveClass('rounded-card');
    expect(screen.getByPlaceholderText('Password')).toHaveClass('rounded-card');
    expect(screen.getByRole('button', { name: 'Sign In' })).toHaveClass('rounded-card');
    expect(screen.getByRole('heading', { name: 'Welcome Back' }).parentElement).toHaveClass('rounded-card');
  });
});
