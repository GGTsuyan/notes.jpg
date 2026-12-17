import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp } from './helpers';

describe('About page', () => {
  it('opens on Good to know with three page links', async () => {
    renderApp('/about');
    expect(await screen.findByRole('heading', { name: 'About', level: 1 })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Good to know', level: 2 })).toBeTruthy();
    expect(screen.getByText(/kept only in this browser/)).toBeTruthy();
    const nav = screen.getByRole('navigation', { name: 'About' });
    const links = Array.from(nav.querySelectorAll('a')).map((a) => [
      a.textContent,
      a.getAttribute('href'),
    ]);
    expect(links).toEqual([
      ['Good to know', '/about'],
      ['Your privacy', '/about/privacy'],
      ['Who’s behind this', '/about/maker'],
    ]);
    expect(screen.getByRole('link', { name: 'Good to know' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(screen.queryByText(/asleep/)).toBeNull();
  });
  it('privacy page says where notes go', async () => {
    renderApp('/about/privacy');
    expect(await screen.findByRole('heading', { name: 'Where your notes go' })).toBeTruthy();
    expect(screen.getByText(/sent to Google’s Gemini API/)).toBeTruthy();
    expect(screen.getByText(/Cloudflare’s Workers AI service/)).toBeTruthy();
    expect(screen.queryByText(/kept only in this browser/)).toBeNull();
  });
  it('maker page introduces the owner with a photo and an Instagram link', async () => {
    renderApp('/about/maker');
    expect(await screen.findByText('Gabriel Suyan')).toBeTruthy();
    expect(screen.getByText(/fresh Computer Science graduate from the Philippines/)).toBeTruthy();
    const img = screen.getByAltText('Gabriel Suyan in a graduation cap and gown');
    expect(img.getAttribute('loading')).toBe('lazy');
    const link = screen.getByRole('link', { name: 'Instagram @gabsuyann (opens in a new tab)' });
    expect(link.getAttribute('href')).toBe('https://www.instagram.com/gabsuyann');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });
  it('switches pages from the tab links', async () => {
    renderApp('/about');
    await userEvent.click(await screen.findByRole('link', { name: 'Who’s behind this' }));
    expect(await screen.findByText('Gabriel Suyan')).toBeTruthy();
  });
  it('is linked from the footer', async () => {
    renderApp('/');
    expect((await screen.findByRole('link', { name: 'About' })).getAttribute('href')).toBe(
      '/about',
    );
  });
});
