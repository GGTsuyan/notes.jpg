import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp } from './helpers';

describe('About page', () => {
  it('is reachable at /about and says where notes go', async () => {
    renderApp('/about');
    expect(await screen.findByRole('heading', { name: /privacy and limits/i })).toBeTruthy();
    expect(screen.getByText(/sent to Google’s Gemini API/)).toBeTruthy();
    expect(screen.getByText(/Cloudflare’s Workers AI service/)).toBeTruthy();
    expect(screen.getByText(/kept only in this browser/)).toBeTruthy();
    expect(screen.queryByText(/asleep/)).toBeNull();
  });
  it('is linked from the footer', async () => {
    renderApp('/');
    expect(
      (await screen.findByRole('link', { name: /privacy and limits/i })).getAttribute('href'),
    ).toBe('/about');
  });
});
