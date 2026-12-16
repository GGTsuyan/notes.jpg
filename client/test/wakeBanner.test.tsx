import { act, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { beginWake } from '../src/lib/wake';
import { renderApp } from './helpers';

describe('waking note', () => {
  it('shows under the header while the server wakes up, and goes away after', async () => {
    renderApp('/');
    expect(screen.queryByTestId('waking-note')).not.toBeInTheDocument();
    let end = () => {};
    act(() => {
      end = beginWake();
    });
    expect(screen.getByTestId('waking-note')).toHaveTextContent(/Waking up the free server/);
    act(() => end());
    expect(screen.queryByTestId('waking-note')).not.toBeInTheDocument();
  });
});
