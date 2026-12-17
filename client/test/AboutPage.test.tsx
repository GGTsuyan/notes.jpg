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
  it('puts Good to know first and Who’s behind this last', async () => {
    renderApp('/about');
    await screen.findByRole('heading', { name: /privacy and limits/i });
    const names = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(names).toEqual(['Good to know', 'Where your notes go', 'Who’s behind this']);
  });
  it('introduces the owner with a photo and an Instagram link', async () => {
    renderApp('/about');
    expect(await screen.findByText('Gabriel Suyan')).toBeTruthy();
    expect(screen.getByText(/fresh Computer Science graduate from the Philippines/)).toBeTruthy();
    const img = screen.getByAltText('Gabriel Suyan in a graduation cap and gown');
    expect(img.getAttribute('loading')).toBe('lazy');
    const link = screen.getByRole('link', { name: 'Instagram @gabsuyann (opens in a new tab)' });
    expect(link.getAttribute('href')).toBe('https://www.instagram.com/gabsuyann');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });
  it('is linked from the footer', async () => {
    renderApp('/');
    expect(
      (await screen.findByRole('link', { name: /privacy and limits/i })).getAttribute('href'),
    ).toBe('/about');
  });
});
