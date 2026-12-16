import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { sampleStudyData } from './fixtures/studyData';
import { makeItem, renderApp } from './helpers';

describe('App routing', () => {
  it('renders the home page with logo and headline', () => {
    renderApp('/');
    expect(screen.getByRole('link', { name: 'notes.jpg' })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Your notes, ready to study.' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Progress' })).not.toBeInTheDocument();
  });

  it.each(['/preview', '/review', '/export'])(
    'redirects %s to / when the session is empty',
    (path) => {
      renderApp(path);
      expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/);
    },
  );

  it('shows the step indicator with the current step on inner pages', () => {
    renderApp('/review', { initialState: { studyData: sampleStudyData } });
    const nav = screen.getByRole('navigation', { name: 'Progress' });
    for (const label of ['Upload', 'Preview', 'Review', 'Export']) {
      expect(within(nav).getByText(label)).toBeInTheDocument();
    }
    expect(within(nav).getByText('Review').closest('[aria-current]')).toHaveAttribute(
      'aria-current',
      'step',
    );
    // Finished steps that can still be opened are links; later steps are not.
    expect(within(nav).getByRole('link', { name: 'Upload' })).toHaveAttribute('href', '/');
    expect(within(nav).queryByRole('link', { name: 'Export' })).not.toBeInTheDocument();
  });

  it('renders preview when files exist', () => {
    renderApp('/preview', { initialState: { files: [makeItem('a.jpg')] } });
    expect(screen.getByRole('heading', { level: 1, name: 'Preview pages' })).toBeInTheDocument();
  });

  it('renders a 404 page for unknown routes', () => {
    renderApp('/nope');
    expect(screen.getByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /back to home/i })).toHaveAttribute('href', '/');
  });
});
